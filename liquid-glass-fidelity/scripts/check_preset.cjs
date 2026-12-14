#!/usr/bin/env node
// node scripts/check_preset.cjs [--out new-directory] [--channel chrome|msedge]
// Uses local Playwright, the file:// lab, and a synthetic wallpaper only.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");
const {values:{channel,out}}=parseArgs({options:{
  channel:{type:"string",default:"chrome"},out:{type:"string"}
}});
const url=pathToFileURL(path.resolve(__dirname,"../assets/webgl2/lab.html")).href;
const checks=[],errors=[];
function pass(name) {checks.push(name);console.log("PASS",name)}
function save(name,data) {
  if(out) fs.writeFileSync(path.join(out,name),JSON.stringify(data,null,2)+"\n");
}

async function open(browser,mobile=false) {
  const page=await browser.newPage({offline:true,...(mobile?
    {viewport:{width:320,height:640},hasTouch:true,isMobile:true,deviceScaleFactor:2}:
    {viewport:{width:1080,height:820}})});
  page.setDefaultTimeout(10000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push("Unexpected network request")});
  page.on("dialog",d=>{errors.push("Unexpected modal");d.dismiss()});
  await page.addInitScript(()=>{
    window.storageAccess=0;
    for(const name of ["localStorage","sessionStorage","indexedDB"]) {
      Object.defineProperty(window,name,{get(){window.storageAccess++;throw Error("Storage unavailable")}});
    }
  });
  await page.goto(url);
  const click=sel=>mobile?page.locator(sel).tap():page.locator(sel).click();
  const download=async id=>{
    const [result]=await Promise.all([page.waitForEvent("download"),click(id)]);
    assert.equal(result.suggestedFilename(),id==="#savePreset"?"Glass-preset.json":"Glass-verification.json");
    const chunks=[];
    for await(const part of await result.createReadStream())chunks.push(part);
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  };
  const input=(id,value)=>page.evaluate(([id,value])=>{
    const node=document.getElementById(id);
    node.value=value;node.dispatchEvent(new Event("input",{bubbles:true}));
  },[id,value]);
  const load=async(value,success=true)=>{
    const buffer=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value));
    const file={name:"PRIVATE-preset.json",mimeType:"application/json",buffer};
    if(success) {
      const [chooser]=await Promise.all([page.waitForEvent("filechooser"),click("#loadPreset")]);
      await chooser.setFiles(file);
    } else await page.locator("#presetFile").setInputFiles(file);
    await page.waitForFunction(()=>!document.querySelector("#savePreset").disabled);
    const status=page.locator("#presetStatus");
    assert.match(await status.innerText(),success?/^已导入/:/^导入失败/);
    assert.doesNotMatch(await status.innerText(),/PRIVATE/);
  };
  const capture=async result=>{
    await click("#capture");
    await page.waitForFunction(()=>!document.querySelector("#capture").disabled);
    assert.equal(await page.locator("#audit").getAttribute("data-result"),result,await page.locator("#guide").innerText());
    return download("#exportAudit");
  };
  const screenshot=async name=>{
    if(!out) return;
    await page.locator("#preset").scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(out,name+".png")});
  };
  return {page,click,input,download,load,capture,screenshot};
}

async function main() {
  if(out) fs.mkdirSync(out);
  const browser=await chromium.launch({channel,headless:true});
  try {
    const {page,click,input,download,load,capture,screenshot}=await open(browser);
    const draft=()=>download("#savePreset");
    const initial=await draft();
    assert.equal(initial.shape.id,"box");
    assert.equal(initial.shape.path,null);
    assert.equal(initial.interaction.pin,null);
    const image=await page.evaluate(()=>{
      const canvas=document.createElement("canvas");canvas.width=420;canvas.height=240;
      const ctx=canvas.getContext("2d");ctx.fillStyle="#f3e3b2";ctx.fillRect(0,0,420,240);
      ctx.fillStyle="#a42344";ctx.rotate(.3);
      for(let x=0;x<520;x+=24)ctx.fillRect(x,-240,12,500);
      return canvas.toDataURL().split(",")[1];
    });
    await page.locator("#file").setInputFiles({name:"PRIVATE-wall.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
    await page.waitForSelector('[data-wall=photo][aria-pressed=true]');
    await input("zoom",160);
    assert.deepEqual(await draft(),initial);
    pass("preset excludes the private file and wallpaper transform");

    const d="M10 50H990V930H780V615H530V930H10Z M110 165H310V365H110Z";
    await click("#path");await page.locator("#pathData").fill(d);await click("#fitPath");
    await click("#pathForm button[type=submit]");
    await click("[data-variant=clear]");
    const params={width:82,height:59,ior:1.61,strength:1.26,thickness:.52,sag:.135,
      roughness:.031,lightAngle:129,rotation:30,expansion:1.55};
    for(const [key,value] of Object.entries(params)) await input(key,value);
    await page.locator("#stage").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await click("#pin");
    const box=await page.locator("#stage").boundingBox();
    await page.mouse.click(box.x+box.width/2+57,box.y+box.height/2-32);
    const preset=await draft();
    assert.equal(preset.version,1);
    assert.equal(preset.shape.path,d);
    assert.ok(preset.shape.x>.5&&preset.interaction.pin.y<.45);
    assert.equal(preset.material.variant,"clear");
    for(const [key,value] of Object.entries(params)) assert.equal(preset.shape[key]??preset.material[key],value);
    assert.doesNotMatch(JSON.stringify(preset),/PRIVATE|data:|blob:|file:|https?:|wallpaper|filename/i);
    save("example.json",preset);
    const first=await capture("baseline");
    assert.ok(!JSON.stringify(first).includes(d));
    assert.equal(first.reference.state.pressure,1);
    await click("#reset");
    await capture("conditions-changed");
    await load(preset);
    assert.equal(await page.locator("#audit").getAttribute("data-result"),"previous");
    assert.deepEqual(await draft(),preset);
    const replay=await capture("same-wallpaper");
    assert.deepEqual(replay.current.pngSHA256,first.reference.pngSHA256);
    assert.deepEqual(replay.current.state,first.reference.state);
    assert.deepEqual(replay.current.wallpaper,first.reference.wallpaper);
    pass("rotated cutout, off-center pin, material and crop replay exactly");

    await click("[data-wall=grid]");await input("zoom",160);
    const swap=await capture("verified");
    assert.deepEqual(swap.comparison.changed,["wallpaper","glass"]);
    save("verification.json",swap);
    await screenshot("preset");
    pass("baseline retained across import and real wallpaper verification");

    // Render outside the lab's normal scene loop with only the public adapter.
    const standalone=await page.evaluate(async text=>{
      const preset=GlassPreset.parse(text),back=document.querySelector("#backdrop");
      const stage=document.querySelector("#stage"),canvas=document.createElement("canvas");
      const w=stage.clientWidth,h=stage.clientHeight;
      canvas.width=back.width;canvas.height=back.height;
      const {shapes,prefs}=preset.frame(w,h);
      const renderer=createGlassRenderer(canvas);
      try {
        renderer.setBackdrop(back);
        renderer.draw(shapes,prefs,[0,0,w,h],[back.width/w,0,0,0,back.height/h,0,0,0,1]);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve));
        const digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
        return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,"0")).join("");
      } finally {renderer.dispose()}
    },JSON.stringify(preset));
    assert.equal(standalone,swap.current.pngSHA256.glass);
    pass("public frame adapter reproduces the glass PNG on a second canvas");

    await click("#reset");await click("#draw");
    const points=[[.17,.24],[.53,.17],[.82,.36],[.67,.6],[.43,.44],[.36,.72],[.16,.56],[.17,.24]];
    for(const [i,[u,v]] of points.entries()){
      await page.mouse.move(box.x+box.width*u,box.y+box.height*v);
      if(!i) await page.mouse.down();
    }
    await page.mouse.up();
    await click("#noRefraction");await click("aside details:not(#conditionDetail) summary");await click("#interactive");
    const hand=await draft();
    assert.match(hand.shape.path,/^M.*Q.*Z$/);
    assert.equal(hand.refraction,false);assert.deepEqual(hand.interaction,{enabled:false,pin:null});
    await click("#reset");await load(hand);
    assert.deepEqual(await draft(),hand);
    assert.ok(Math.abs(await page.locator("#width").evaluate(n=>n.valueAsNumber)-hand.shape.width)<1e-9);
    assert.ok(await page.locator("#pin").isDisabled());
    assert.equal(await page.locator("#noRefraction").getAttribute("aria-pressed"),"true");
    pass("freehand path, disabled interaction and refraction replay");

    const bad=[
      Buffer.alloc(0),Buffer.alloc(65537,32),Buffer.from([0xff,0xfe]),Buffer.from("{"),
      Buffer.from(JSON.stringify(preset).replace('"ior":1.61','"ior":1e999')),
      Buffer.from(JSON.stringify(preset).replace('"ior":1.61','"ior":0,"ior":1.61')),
      Buffer.from(JSON.stringify(preset).replace('"x":','"__proto__":{},"x":')),
      first,{},null,{...preset,version:2},{...preset,url:"about:blank"},
      {...preset,material:{...preset.material,script:"noop"}},
      {...preset,interaction:{enabled:false,pin:{x:0,y:0}}},
      {...preset,interaction:{enabled:true,pin:{x:1.1,y:0}}},
      {...preset,refraction:"true"},
      ...[{x:1.1},{y:-.1},{width:0},{height:3000},{rotation:181},{rounding:10},{expansion:7},
        {id:"bogus"},{id:"ring"},{path:"M0 0H30"},{path:d+" L"},{path:"<svg/>"},
        {path:d+" M1e308 0Z"},{path:d+" ".repeat(49152)}].map(fields=>({...preset,shape:{...preset.shape,...fields}})),
      ...[{ior:null},{strength:"1"},{sag:.75},{thickness:.13},{variant:"other"},
        {roughness:.401},{lightAngle:20.5}].map(fields=>({...preset,material:{...preset.material,...fields}}))
    ];
    for(const value of bad) await load(value,false);
    assert.deepEqual(await draft(),hand);
    pass(bad.length+" invalid files rejected without applying partial settings");
    // Simulate a slow file read without changing the browser's file picker.
    await page.evaluate(async text=>{
      const picker=document.querySelector("#presetFile");
      const transfer=new DataTransfer();
      transfer.items.add(new File([text],"old.json"));
      picker.files=transfer.files;
      const read=File.prototype.arrayBuffer;
      let finish;
      File.prototype.arrayBuffer=function() {
        return new Promise(resolve=>{finish=()=>resolve(read.call(this))});
      };
      try {
        const pending=picker.onchange({target:picker});
        document.querySelector("#reset").click();
        finish();await pending;
      } finally {File.prototype.arrayBuffer=read}
    },JSON.stringify(preset));
    assert.match(await page.locator("#presetStatus").innerText(),/^导入失败/);
    assert.deepEqual(await draft(),initial);
    pass("a delayed file cannot replace newer edits");
    await click("#reset");
    for(const id of await page.locator("[data-shape]").evaluateAll(nodes=>nodes.map(n=>n.dataset.shape))) {
      await click('[data-shape="'+id+'"]');
      const shape=await draft();await click("#reset");await load(shape);
      assert.deepEqual(await draft(),shape);
    }
    pass("all ten built-in contours round-trip");
    assert.equal(await page.evaluate(()=>window.storageAccess),0);

    const phone=await open(browser,true);
    await phone.load(preset);
    assert.deepEqual(await phone.download("#savePreset"),preset);
    assert.ok(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await phone.screenshot("touch");
    assert.equal(await phone.page.evaluate(()=>window.storageAccess),0);
    pass("touch emulation at 320 CSS px, DPR 2, no browser storage or remote requests");
    assert.deepEqual(errors,[]);
    const results={browser:browser.version(),checks,errors};
    save("results.json",results);
    console.log(browser.version(),checks.length+" checks passed");
  } finally {await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
