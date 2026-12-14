// Offline input regressions for lab.html. No external pictures or image libraries.
"use strict";
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const {parseArgs}=require("node:util");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const {values:{channel}}=parseArgs({options:{channel:{type:"string",default:"chrome"}}});
const url=pathToFileURL(path.join(__dirname,"../assets/webgl2/lab.html")).href;
const errors=[];
const frames=(p,n=3)=>p.evaluate(async count=>{
  for(let i=0;i<count;i++) await new Promise(requestAnimationFrame);
},n);

async function open(browser,phone=false) {
  const p=await browser.newPage({offline:true,reducedMotion:"reduce",
    viewport:phone?{width:320,height:640}:{width:1170,height:740},
    isMobile:phone,hasTouch:phone,deviceScaleFactor:phone?2:1});
  p.setDefaultTimeout(12000);
  p.on("request",r=>{if(/^https?:/i.test(r.url())) errors.push(r.url())});
  p.on("pageerror",e=>errors.push(e.message));
  // Observe the normal renderer's input without starting a diagnostic render.
  await p.addInitScript(()=>{
    let factory;
    Object.defineProperty(window,"createGlassRenderer",{
      get(){return factory},
      set(fn){factory=(...args)=>{
        const renderer=fn(...args);
        return {...renderer,draw(...drawArgs){
          const {x,y,width,height,press,contact}=drawArgs[0][0];
          window.sample={x:x+width/2,y:y+height/2,press,contact};
          renderer.draw(...drawArgs);
        }};
      }}
    });
  });
  await p.goto(url);
  await p.waitForFunction(()=>!!window.sample);
  await p.evaluate(()=>document.fonts.ready);
  return p;
}

// The red channel gives the horizontal position in a wide synthetic image.
async function send(p,kind="ramp",method="paste") {
  await p.evaluate(async({kind,method})=>{
    const svg=kind==="restricted"||kind==="vector";
    let contents;
    if(svg) {
      const inner=kind==="restricted"
        ?'<foreignObject width="64" height="64"><div xmlns="http://www.w3.org/1999/xhtml">test</div></foreignObject>'
        :'<rect width="64" height="64" fill="#1a2b3c"/>';
      contents='<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">'+inner+'</svg>';
    } else if(kind==="ramp") {
      const c=document.createElement("canvas");c.width=256;c.height=32;
      const ctx=c.getContext("2d");
      for(let x=0;x<256;x++) {ctx.fillStyle="rgb("+x+",90,200)";ctx.fillRect(x,0,1,32)}
      contents=await new Promise(resolve=>c.toBlob(resolve));
    } else contents=kind==="empty"?"":"not a PNG";
    const dt=new DataTransfer();
    dt.items.add(new File([contents],svg?"private.svg":"private.png",{type:svg?"image/svg+xml":"image/png"}));
    const opts={bubbles:true,cancelable:true};
    document.dispatchEvent(method==="paste"?new ClipboardEvent("paste",{...opts,clipboardData:dt}):
      new DragEvent("drop",{...opts,dataTransfer:dt}));
  },{kind,method});
}
async function settled(p) {
  await p.waitForFunction(()=>!document.querySelector("#import").hasAttribute("aria-busy"));
  await frames(p);
}
const pixel=p=>p.locator("#backdrop").evaluate(c=>[
  ...c.getContext("2d").getImageData(c.width/2,c.height/2,1,1).data
]);
const sample=p=>p.evaluate(()=>window.sample);

async function files(p) {
  await send(p,"vector","drop");await settled(p);
  assert.deepEqual(await pixel(p),[26,43,60,255]);
  await p.locator("#zoom").press("End");await frames(p);
  for(const kind of ["empty","broken","restricted"]) {
    await send(p,kind);await settled(p);
    assert.deepEqual(await pixel(p),[26,43,60,255],kind);
    assert.equal(await p.inputValue("#zoom"),"400");
    const message=await p.textContent("#notice");
    assert.match(message,/为空|无法|不允许/);
    assert.doesNotMatch(message,/private/);
  }
  await p.click("#path");
  assert.equal(await p.getByRole("dialog",{name:"自定义轮廓"}).count(),1);
  await send(p,"ramp","drop");await settled(p);
  assert.deepEqual(await pixel(p),[26,43,60,255]);
  await p.keyboard.press("Escape");
  await p.click("#fieldOpen");await p.waitForSelector("#fieldDialog[open]");
  await send(p);await send(p,"ramp","drop");await settled(p);
  await p.keyboard.press("p");await p.keyboard.press("f");
  assert.deepEqual(await pixel(p),[26,43,60,255]);
  assert.equal(await p.getAttribute("#pin","aria-pressed"),"false");
  assert.equal(await p.getAttribute("#full","aria-pressed"),"false");
  await p.keyboard.press("Escape");await p.waitForSelector("#fieldDialog",{state:"hidden"});
  console.log("PASS Readable SVG; empty, corrupt and unreadable images leave the current crop intact; modal isolation");

  // Hold a successful decode. A newer, invalid choice must win, release both
  // URLs, clear busy state and leave the previous valid thumbnail usable.
  await p.evaluate(()=>{
    const decode=Image.prototype.decode,create=URL.createObjectURL,revoke=URL.revokeObjectURL;
    window.live=new Set();
    URL.createObjectURL=blob=>{const u=create(blob);live.add(u);return u};
    URL.revokeObjectURL=u=>{live.delete(u);revoke(u)};
    Image.prototype.decode=async function(){
      Image.prototype.decode=decode;
      await decode.call(this);
      await new Promise(resolve=>window.releasePhoto=resolve);
    };
  });
  await send(p);await p.waitForFunction(()=>!!window.releasePhoto);
  assert.equal(await p.getAttribute("#import","aria-busy"),"true");
  await send(p,"broken","drop");await settled(p);
  assert.equal(await p.evaluate(()=>live.size),0);
  await p.evaluate(()=>releasePhoto());await frames(p);
  await p.click("[data-wall=silk]");await p.click("[data-wall=photo]");await frames(p);
  assert.deepEqual(await pixel(p),[26,43,60,255]);
  console.log("PASS Superseded photo releases its URL immediately, even if the newer choice fails");
}

async function drag(p) {
  const box=await p.locator("#stage").boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  const begin=async shift=>{
    if(shift) await p.keyboard.down("Shift");
    await p.mouse.move(x,y);await p.mouse.down();
    await p.mouse.move(x+94,y+20,{steps:3});await frames(p);
  };
  const end=async()=>{await p.mouse.up();await p.keyboard.up("Shift");await frames(p)};
  const origin=await sample(p);
  await p.locator("#zoom").press("End");
  await begin(true);await end();
  await begin(false);
  const held=await sample(p);
  assert.equal(held.press,1);
  await send(p);await settled(p);
  assert.deepEqual(await sample(p),held);
  const centered=await pixel(p);
  assert.ok(Math.abs(centered[0]-128)<=1);
  await p.keyboard.press("Escape");await end();
  assert.deepEqual(await sample(p),origin);
  assert.deepEqual(await pixel(p),centered,"Cancelling a glass drag restored the old wallpaper position");
  await p.locator("#zoom").press("End");
  await begin(true);await send(p);await settled(p);await end();
  assert.deepEqual(await pixel(p),centered,"Previous wallpaper drag leaked into the new wallpaper");
  await p.focus("#stage");await p.keyboard.down("b");
  for(let i=0;i<5;i++) await p.keyboard.press("Shift+ArrowRight");
  await p.keyboard.up("b");await frames(p);
  assert.ok((await pixel(p))[0]<centered[0]-2);
  assert.deepEqual(await sample(p),origin);
  console.log("PASS Wallpaper replacement during a press or pan; B + arrows pans without moving hidden glass");
}

async function phone(browser) {
  const p=await open(browser,true);
  await p.focus("#stage");await p.keyboard.press("f");await frames(p);
  const cdp=await p.context().newCDPSession(p);
  const touch=(type,...points)=>cdp.send("Input.dispatchTouchEvent",{
    type,touchPoints:points.map(([x,y],i)=>({x,y,id:i+1}))
  });
  const initial=await sample(p);
  await touch("touchStart",[160,320]);
  await touch("touchMove",[190,306]);await frames(p);
  const held=await sample(p);
  assert.equal(held.press,1);
  await touch("touchStart",[190,306],[20,200]);
  await touch("touchMove",[190,306],[80,250]);await frames(p);
  assert.deepEqual(await sample(p),held);
  await touch("touchCancel");await frames(p);
  assert.deepEqual(await sample(p),initial);
  await touch("touchStart",[160,320]);await touch("touchMove",[214,254]);
  await touch("touchEnd");await frames(p);
  await p.tap("#pin");
  assert.equal(await p.getAttribute("#pin","aria-pressed"),"true");
  await p.keyboard.press("Escape");await frames(p);
  assert.equal(await p.getAttribute("#full","aria-pressed"),"false");
  await p.emulateMedia({forcedColors:"active"});await frames(p);
  assert.ok(await p.locator("#zoom").evaluate(e=>getComputedStyle(e).appearance!=="none"));
  await p.locator("#zoom").press("End");
  assert.equal(await p.getAttribute("#zoom","aria-valuetext"),"400%");
  assert.equal(await p.getByRole("button",{name:/还原壁纸.*400%/}).count(),1);
  await p.close();
  console.log("PASS 320px DPR 2 fullscreen, multi-touch cancellation, immediate tap, forced colors and zoom semantics");
}

async function recovery(p) {
  if(!await p.evaluate(()=>{
    const gl=document.querySelector("#glass").getContext("webgl2");
    window.loss=gl.getExtension("WEBGL_lose_context");return !!loss;
  })) return console.log("SKIP WEBGL_lose_context unavailable");
  await p.evaluate(()=>loss.loseContext());await p.waitForSelector("#warning");
  await send(p,"vector");await settled(p);
  assert.deepEqual(await pixel(p),[26,43,60,255]);
  await p.evaluate(()=>loss.restoreContext());
  await p.waitForSelector("#warning",{state:"hidden"});await frames(p);
  assert.deepEqual(await pixel(p),[26,43,60,255]);
  assert.ok(await p.isEnabled("#export"));
  assert.equal(await p.evaluate(()=>live.size),0);
  console.log("PASS A photo chosen during context loss survives restoration");
}

(async()=>{
  const browser=await chromium.launch({channel,headless:true,args:["--mute-audio"]});
  try {
    console.log(channel,browser.version());
    const p=await open(browser);
    await files(p);await drag(p);await recovery(p);await p.close();
    await phone(browser);
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
