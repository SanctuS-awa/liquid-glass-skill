// Offline regression for slider.html and segmented.html. Requires Playwright and Chrome.
// node scripts/check_controls.cjs [--channel msedge]
"use strict";
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const {join} = require("node:path");
const {pathToFileURL} = require("node:url");
const {parseArgs} = require("node:util");
const {values:{channel}} = parseArgs({options:{channel:{type:"string",default:"chrome"}}});
const report = {context:{}, history:{}, errors:[]};
const frames = (page, count = 3) => page.evaluate(async n => {
  for (let i=0; i<n; i++) await new Promise(requestAnimationFrame);
}, count);

async function open(browser, demo, fallback = false) {
  const page = await browser.newPage({offline:true, viewport:{width:960,height:760}, hasTouch:true});
  page.setDefaultTimeout(8000);
  page.on("pageerror", err=>report.errors.push(err.message));
  page.on("request", req=>{ if (/^https?:/.test(req.url())) report.errors.push(req.url()); });
  await page.addInitScript(blocked => {
    window.commits = [];
    window.draws = 0;
    window.cancels = 0;
    document.addEventListener("pointercancel",()=>cancels++);
    document.addEventListener("change", e => commits.push(e.target.value));
    const proto = WebGL2RenderingContext.prototype, draw = proto.drawElements;
    proto.drawElements = function(...args) { draws++; return draw.apply(this,args); };
    if (blocked) {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type === "webgl2" ? null : get.call(this,type,...args);
      };
    }
  }, fallback);
  await page.goto(pathToFileURL(join(__dirname,"../assets/webgl2",demo+".html")).href);
  await frames(page);
  return page;
}

async function center(locator) {
  const {x,y,width,height} = await locator.boundingBox();
  return [x + width/2, y + height/2];
}
async function hold(page, xy) {
  await page.mouse.move(...xy);
  await page.mouse.down();
}
async function idle(page) {
  const before = await page.evaluate(()=>draws);
  await frames(page,12);
  assert.equal(await page.evaluate(()=>draws),before,"Unexpected idle WebGL draws");
}
async function touchCancel(page, start, end, verticalPan = false) {
  const cdp = await page.context().newCDPSession(page);
  const previous = await page.evaluate(()=>cancels);
  const send = (type, point) => cdp.send("Input.dispatchTouchEvent",
    {type,touchPoints:point ? [{x:point[0],y:point[1]}] : []});
  try {
    await send("touchStart",start);
    await send("touchMove",end);
    // A vertical pan already gives the pointer to the browser. Lift the finger normally.
    await send(verticalPan ? "touchEnd" : "touchCancel");
    await frames(page);
    assert.equal(await page.evaluate(()=>cancels),previous+1);
  } finally { await cdp.detach(); }
}

async function history(page, demo) {
  await page.locator("a[data-glass-link]").first().click();
  await page.goBack();
  await frames(page);
  const [value, display] = await page.evaluate(() => {
    const range = document.querySelector("#brightness");
    if (range) return [range.value,document.querySelector("#reading").value];
    return [document.querySelector("input:checked + span").textContent,document.querySelector("#title").textContent];
  });
  assert.equal(display,value,"Displayed state stale after history traversal");
  report.history[demo] = value;
}

// Headless tabs may all remain visible. Simulate hiding during a gesture,
// changing the native state without input, then returning and releasing.
async function visibility(page, point) {
  await hold(page,point);
  await frames(page);
  await page.evaluate(() => {
    Object.defineProperty(document,"hidden",{value:true,configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
    const range = document.querySelector("#brightness");
    if (range) range.value = "18";
    else document.querySelector("input[value=night]").checked = true;
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.mouse.up();
  await frames(page);
  const range = await page.locator("#brightness").count();
  assert.equal(await page.locator(range ? "#reading" : "#title").textContent(),range ? "18" : "夜幕");
  assert.equal(await page.locator("[data-glass],[data-preview]").count(),0);
  if (range) assert.equal(await page.locator("#glass").evaluate(el=>el.style.opacity),"0");
}

async function contextCycle(page, demo, point) {
  const active = () => page.waitForFunction(() => {
    const glass = document.querySelector("#glass");
    return draws > 0 && (glass ? Number(glass.style.opacity) > .8 : !!document.querySelector("[data-glass]"));
  });
  await hold(page,point);
  await active();
  const supported = await page.evaluate(() => {
    const canvas = document.querySelector("#glass,#lens");
    window.ext = canvas.getContext("webgl2").getExtension("WEBGL_lose_context");
    canvas.addEventListener("webglcontextlost",()=>window.lost=true,{once:true});
    canvas.addEventListener("webglcontextrestored",()=>window.restored=true,{once:true});
    ext?.loseContext();
    return !!ext;
  });
  if (supported) await page.waitForFunction(()=>window.lost);
  await page.mouse.up();
  if (!supported) {
    report.context[demo] = "extension unavailable";
    return;
  }
  await frames(page);
  if (demo === "segmented") {
    assert.equal(await page.locator("#choices input:checked").inputValue(),"sea","Canceled label click committed");
    assert.deepEqual(await page.evaluate(()=>commits),[]);
    assert.equal(await page.evaluate(()=>document.activeElement.value),"sea");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#title").textContent(),"沙丘");
  } else {
    assert.equal(await page.locator("#glass").evaluate(el=>el.style.opacity),"0");
    await page.keyboard.press("End");
    assert.equal(await page.locator("#reading").textContent(),"100");
  }
  await page.evaluate(()=>{draws=0;ext.restoreContext();});
  await page.waitForFunction(()=>window.restored);
  await hold(page,point);
  await active();
  await page.mouse.up();
  report.context[demo] = "restored";
}

async function segments(browser) {
  const page = await open(browser,"segmented");
  const group = page.locator("#choices");
  const label = i => group.locator("label").nth(i);
  const points = await Promise.all([0,1,2,3].map(i=>center(label(i))));
  const check = async (value,changes) => {
    assert.equal(await group.locator("input:checked").inputValue(),value);
    assert.deepEqual(await page.evaluate(()=>commits),changes);
  };
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await check("sand",["sand"]);
  assert.equal(await label(1).evaluate(el=>getComputedStyle(el).outlineStyle),"solid");
  await frames(page);
  await page.waitForFunction(()=>!document.querySelector("[data-glass]"));
  await idle(page);
  const [x,y] = points[1];
  await hold(page,[x+40,y]);
  await page.mouse.move(x+62,y);
  await page.mouse.up();
  await check("sand",["sand"]); // 22 px of travel from a grab near the right edge.
  await hold(page,points[2]);
  await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await check("sand",["sand"]);
  await touchCancel(page,points[1],points[3]);
  await check("sand",["sand"]);
  await label(2).locator("input").evaluate(el=>el.disabled=true);
  await page.mouse.click(...points[2]);
  await check("sand",["sand"]);
  await label(2).locator("input").evaluate(el=>el.disabled=false);
  await hold(page,points[1]);
  await page.mouse.move(...points[3]);
  await group.evaluate(el=>el.disabled=true);
  await page.mouse.up();
  await page.mouse.click(...points[3]);
  await check("sand",["sand"]);
  await group.evaluate(el=>el.disabled=false);
  await hold(page,points[1]);
  await page.mouse.move(...points[2]);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.waitForSelector("input[data-preview][value=clay]",{state:"attached"});
  assert.equal(await group.getAttribute("data-glass"),null);
  await idle(page);
  await check("sand",["sand"]);
  await page.mouse.up();
  await check("clay",["sand","clay"]);
  await history(page,"segmented");
  await page.close();

  const original = await open(browser,"segmented");
  await original.locator("input:checked").focus();
  await contextCycle(original,"segmented",points[2]);
  await visibility(original,points[1]);
  await original.close();
  const basic = await open(browser,"segmented",true);
  await hold(basic,points[0]);
  await basic.mouse.move(...points[3]);
  await basic.waitForSelector("input[data-preview][value=night]",{state:"attached"});
  await basic.mouse.up();
  await basic.keyboard.press("ArrowLeft");
  assert.deepEqual(await basic.evaluate(()=>commits),["night","clay"]);
  assert.equal(await basic.locator("#title").textContent(),"赤陶");
  await basic.close();
}

async function slider(browser) {
  const page = await open(browser,"slider");
  const range = page.getByRole("slider",{name:"亮度"});
  const [x,y] = await center(range);
  for (let i=0; i<3; i++) await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await frames(page);
  assert.equal(await page.locator("#reading").textContent(),"100");
  assert.ok(await page.locator("#focus").isVisible());
  await history(page,"slider");
  await range.evaluate(el=>el.disabled=true);
  await hold(page,[x,y]);
  await frames(page,10);
  assert.equal(await page.evaluate(()=>draws),0,"Disabled slider animated");
  await page.mouse.up();
  await range.evaluate(el=>el.disabled=false);
  await hold(page,[x,y]);
  await page.waitForFunction(()=>draws>0);
  await range.evaluate(el=>el.disabled=true);
  await page.waitForFunction(()=>document.querySelector("#glass").style.opacity==="0");
  await idle(page);
  await page.mouse.up();
  await range.evaluate(el=>el.disabled=false);
  await page.emulateMedia({reducedMotion:"reduce"});
  const before = await range.inputValue();
  await touchCancel(page,[x+130,y],[x+130,y+60],true);
  assert.equal(await range.inputValue(),before,"Vertical pan altered the slider");
  await touchCancel(page,[x,y],[x+100,y]);
  assert.ok(Number(await range.inputValue())>50,"Canceled horizontal drag lost accepted value");
  assert.equal(await page.locator("#reading").textContent(),await range.inputValue());
  await idle(page);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await contextCycle(page,"slider",[x,y]);
  await visibility(page,[x,y]);
  await page.locator("summary").click();
  await page.locator("#interactive").uncheck();
  await hold(page,[x,y]);
  await frames(page);
  assert.equal(await page.locator("#glass").evaluate(el=>el.style.opacity),"0");
  await page.mouse.up();
  assert.equal(await range.inputValue(),"50","Disabling material interaction must not disable the control");
  await page.locator('a[href*="segmented.html"]').click();
  await frames(page);
  await hold(page,await center(page.locator("#choices label").nth(1)));
  await page.waitForSelector("input[data-preview][value=sand]",{state:"attached"});
  await page.mouse.up();
  assert.equal(await page.locator("#title").textContent(),"沙丘");
  assert.equal(await page.evaluate(()=>draws),0);
  await page.close();
  const basic = await open(browser,"slider",true);
  await basic.mouse.click(x,y);
  await basic.keyboard.press("ArrowRight");
  assert.equal(await basic.locator("#reading").textContent(),"51");
  assert.ok(await basic.locator("#focus").isVisible());
  await basic.close();
}

(async()=>{
  const browser = await chromium.launch({channel,headless:true});
  try {
    await segments(browser);
    await slider(browser);
    assert.deepEqual(report.errors,[]);
    console.log(JSON.stringify({browser:browser.version(),visibility:"simulated",...report},null,2));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
