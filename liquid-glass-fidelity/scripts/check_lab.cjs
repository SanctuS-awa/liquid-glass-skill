#!/usr/bin/env node
// Run from the skill directory: node scripts/check_lab.cjs [--out new-directory]
// Requires Playwright and local Chrome. --channel msedge or chromium is optional.
// This test uses only file:// assets and synthetic PNGs. It never uploads files.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");
const {values:{out,channel}}=parseArgs({options:{
  out:{type:"string"},channel:{type:"string",default:"chrome"}
}});
const url=pathToFileURL(path.resolve(__dirname,"../assets/webgl2/lab.html")).href;
const checks=[],errors=[];
function pass(name) {checks.push(name);console.log("PASS",name)}
function save(name,data) {
  if(out) fs.writeFileSync(path.join(out,name),JSON.stringify(data,null,2)+"\n");
}

async function main() {
  if(out) fs.mkdirSync(out);
  const browser=await chromium.launch({channel,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1080,height:820},offline:true});
    page.setDefaultTimeout(12000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("unexpected remote request")});
    await page.addInitScript(()=>{
      const proto=WebGL2RenderingContext.prototype,draw=proto.drawElements;
      window.drawCalls=0;
      proto.drawElements=function(...args){window.drawCalls++;return draw.apply(this,args)};
    });
    await page.goto(url);
    const device=await page.evaluate(()=>{
      const gl=document.querySelector("#glass").getContext("webgl2");
      if(!gl) throw Error("WebGL 2 unavailable");
      const info=gl.getExtension("WEBGL_debug_renderer_info");
      return {browser:navigator.userAgent,renderer:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):null,
        viewport:[innerWidth,innerHeight],dpr:devicePixelRatio};
    });
    const click=sel=>page.locator(sel).click();
    const read=sel=>page.locator(sel).innerText();
    const input=(id,value)=>page.evaluate(([id,value])=>{
      const el=document.getElementById(id);
      el.value=value;el.dispatchEvent(new Event("input",{bubbles:true}));
    },[id,value]);
    async function capture(result,...actions) {
      if(!actions.length) await click("#capture");
      else await page.evaluate(selectors=>{
        // Deliberately capture in the same turn, before any animation tick.
        for(const sel of selectors) document.querySelector(sel).click();
        document.querySelector("#capture").click();
      },actions);
      await page.waitForFunction(()=>!document.querySelector("#capture").disabled);
      const actual=await page.locator("#audit").getAttribute("data-result");
      assert.equal(actual,result,actual+" / "+await read("#guide"));
    }
    async function download(sel) {
      const [file]=await Promise.all([page.waitForEvent("download"),click(sel)]);
      const chunks=[];
      for await (const part of await file.createReadStream()) chunks.push(part);
      return {name:file.suggestedFilename(),data:Buffer.concat(chunks)};
    }
    async function report() {
      const {name,data}=await download("#exportAudit");
      assert.equal(name,"Glass-verification.json");
      const parsed=JSON.parse(data.toString("utf8"));
      assert.equal(parsed.version,1);
      for(const sample of [parsed.reference,parsed.current].filter(Boolean)) {
        assert.deepEqual(Object.keys(sample.pngSHA256),["wallpaper","normals","rays","glass"]);
        for(const value of Object.values(sample.pngSHA256)) assert.match(value,/^[a-f0-9]{64}$/);
        assert.match(sample.interiorRGBSHA256,/^[a-f0-9]{64}$/);
        assert.ok(sample.rays.coveredPixels>0);
        assert.ok(sample.stability.draws>=2&&sample.stability.draws<=4);
        assert.equal(sample.stability.deltas.length,sample.stability.draws-1);
        assert.deepEqual(sample.stability.deltas.at(-1),{changedChannels:0,peak:0});
      }
      if(parsed.comparison.result==="verified")
        assert.notEqual(parsed.reference.interiorRGBSHA256,parsed.current.interiorRGBSHA256);
      return parsed;
    }
    const screenshot=async name=>{
      if(out) await page.screenshot({path:path.join(out,name+".png")});
    };

    await capture("baseline");
    await capture("same-wallpaper");
    const initial=await report();
    assert.equal(initial.comparison.changed.length,0);
    // Inject a one-code change in a single channel of a transparent corner.
    // First inject one transient, then make every second draw disagree.
    await page.evaluate(()=>{
      const gl=document.querySelector("#glass").getContext("webgl2");
      const draw=gl.drawElements;
      window.glitch={once:true,n:0};
      gl.drawElements=function(...args){
        draw.apply(gl,args);
        const program=gl.getParameter(gl.CURRENT_PROGRAM);
        const view=gl.getUniform(program,gl.getUniformLocation(program,"diagnostic"));
        if(view!==0)return;
        const n=window.glitch.n++;
        if(window.glitch.once?n!==0:n%2===1)return;
        gl.enable(gl.SCISSOR_TEST);gl.scissor(0,0,1,1);
        gl.clearColor(0,0,0,1/255);gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.SCISSOR_TEST);gl.clearColor(0,0,0,0);
      };
    });
    await capture("same-wallpaper");
    const stable=await report();
    assert.ok(stable.current.stability.draws>=3);
    assert.ok(stable.current.stability.deltas[0].changedChannels>0);
    assert.deepEqual(stable.current.pngSHA256,initial.reference.pngSHA256);
    await page.evaluate(()=>{window.glitch={once:false,n:0}});
    await capture("error");
    assert.match(await read("#guide"),/未稳定/);
    assert.deepEqual(await report(),stable);
    await page.evaluate(()=>{
      delete document.querySelector("#glass").getContext("webgl2").drawElements;
      delete window.glitch;
    });
    pass("one-code transient recorded, oscillating capture cannot replace prior evidence");
    await capture("verified","[data-wall=grid]");
    const rest=await report();
    assert.deepEqual(rest.comparison.changed,["wallpaper","glass"]);
    assert.ok(rest.current.rays.nonzeroPixels>0);
    save("rest.json",rest);
    await screenshot("rest");
    pass("wallpaper and glass change, diagnostic PNGs match");
    await capture("conditions-changed","[data-variant=clear]");
    assert.match(await read("#guide"),/材质/);
    await click("#conditionDetail summary");
    assert.match(await read("#conditionDetail"),/常规 → 清透/);
    await screenshot("conditions");
    await input("zoom",150);
    await capture("conditions-changed");
    assert.ok((await report()).comparison.inputsChanged.includes("crop"));
    await click("#zoomReset");
    await input("ior","1");
    await capture("conditions-changed","[data-variant=regular]");
    const negative=await report();
    assert.deepEqual(negative.comparison.inputsChanged,["ior"]);
    assert.deepEqual(negative.comparison.changed,["wallpaper","rays","glass"]);
    assert.equal(negative.current.rays.nonzeroPixels,0);
    save("ior-one.json",negative);
    await capture("baseline","#clearAudit");
    await capture("no-displacement","[data-wall=aurora]");
    pass("material changes and zero-displacement negative control");
    // Invalidate a capture after the synchronous snapshot but before PNG
    // encoding completes. The previous pair must remain exportable.
    await page.evaluate(()=>{
      document.querySelector("#capture").click();
      queueMicrotask(()=>document.querySelector("[data-wall=silk]").click());
    });
    await page.waitForFunction(()=>!document.querySelector("#capture").disabled);
    assert.equal(await page.locator("#audit").getAttribute("data-result"),"error");
    assert.equal((await report()).comparison.result,"no-displacement");
    pass("stale async capture never replaces the previous pair");
    await capture("baseline","#clearAudit","#reset","#pin");
    await capture("verified","[data-wall=type]");
    const pin=await report();
    assert.equal(pin.reference.state.pressure,1);
    assert.equal(pin.current.state.pressure,1);
    assert.deepEqual(pin.comparison.changed,["wallpaper","glass"]);
    save("pin.json",pin);
    await capture("baseline","#clearAudit","#pin");
    assert.equal((await report()).reference.state.pressure,0);
    const draws=await page.evaluate(()=>window.drawCalls);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(()=>window.drawCalls),draws);
    pass("immediate pin and release wait for settling, drawing stops");

    await click("#pin");
    const stage=await page.locator("#stage").boundingBox();
    await page.mouse.click(stage.x+stage.width/2+54,stage.y+stage.height/2-21);
    await capture("baseline","#clearAudit");
    await capture("verified","[data-wall=grid]");
    const offset=await report();
    save("offset.json",offset);
    const a=offset.reference.state.contact,[w,h]=offset.reference.state.stage;
    assert.ok(a.x>w/2+50&&a.y<h/2-16);
    await input("rotation",90);
    await capture("conditions-changed");
    const rotated=(await report()).current.state.contact;
    assert.ok(Math.abs(rotated.x-w/2+(a.y-h/2))<.01);
    assert.ok(Math.abs(rotated.y-h/2-(a.x-w/2))<.01);
    pass("off-center pin follows the material through rotation");
    await capture("baseline","#clearAudit","#reset");

    await page.locator("#capture").focus();
    await page.keyboard.press("ArrowRight");
    await capture("same-wallpaper");
    await page.locator("#stage").focus();
    await page.keyboard.press("ArrowRight");
    await capture("conditions-changed");
    assert.match(await read("#guide"),/位置/);
    await click("#center");
    await page.locator("#width").focus();
    await page.keyboard.press("ArrowRight");
    await capture("conditions-changed");
    assert.deepEqual((await report()).comparison.inputsChanged,["size"]);
    await page.locator("#width").focus();
    await page.keyboard.press("f");
    assert.ok(await page.evaluate(()=>document.activeElement.id==="stage"&&document.querySelector("aside").inert));
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"width");
    pass("arrows respect stage and slider focus, fullscreen restores focus");

    await capture("baseline","#clearAudit","#reset","#interactive");
    const b=await page.locator("#stage").boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+43,y+16);await page.mouse.up();
    await page.keyboard.press("ArrowRight");
    await capture("same-wallpaper");
    await click("#reset");
    await page.keyboard.down("b");
    const original=await download("#export");
    await page.keyboard.up("b");
    assert.equal(original.name,"Glass-wallpaper.png");
    assert.equal(original.data.subarray(1,4).toString(),"PNG");
    pass("disabled interaction blocks glass drag, held B exports the wallpaper");

    // Keep the decode pending while a newer preset is selected.
    await page.evaluate(async()=>{
      const decode=Image.prototype.decode;
      let release,photoURL;
      const gate=new Promise(resolve=>release=resolve);
      Image.prototype.decode=async function(){photoURL=this.src;await decode.call(this);await gate};
      const blob=await new Promise(resolve=>document.querySelector("#backdrop").toBlob(resolve));
      const dt=new DataTransfer(),file=document.querySelector("#file");
      dt.items.add(new File([blob],"late.png",{type:"image/png"}));file.files=dt.files;
      const revoke=URL.revokeObjectURL;
      const finished=new Promise(resolve=>URL.revokeObjectURL=url=>{revoke.call(URL,url);if(url===photoURL) resolve()});
      file.dispatchEvent(new Event("change"));
      document.querySelector("[data-wall=poster]").click();
      release();await finished;
      Image.prototype.decode=decode;URL.revokeObjectURL=revoke;
    });
    assert.equal(await page.locator("[data-wall][aria-pressed=true]").getAttribute("data-wall"),"poster");
    pass("a delayed local decode cannot overwrite a newer wallpaper");

    const svg="M51 76H936V895H632V567H331V895H51Z M140 200H360V355H140Z";
    await click("#path");
    await page.locator("#pathData").fill(svg);
    await click("#pathForm button[type=submit]");
    await page.locator("#editor").waitFor({state:"hidden"});
    await input("rotation",17);
    await capture("baseline","#clearAudit");
    const image=await page.evaluate(()=>{
      const c=document.createElement("canvas");c.width=454;c.height=257;
      const ctx=c.getContext("2d");ctx.fillStyle="#edac4b";ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle="#23365c";ctx.rotate(.4);
      for(let x=-16;x<550;x+=23) ctx.fillRect(x,-210,11,500);
      return c.toDataURL().split(",")[1];
    });
    await page.locator("#file").setInputFiles({name:"PRIVATE-test.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
    await page.waitForSelector("[data-wall=photo][aria-pressed=true]");
    await capture("verified","[data-view=rays]");
    const local=await report();
    assert.equal(local.current.wallpaper.source,"photo");
    assert.match(local.current.state.pathSHA256,/^[a-f0-9]{64}$/);
    assert.doesNotMatch(JSON.stringify(local),/PRIVATE|data:image|blob:|file:|M51 76/);
    assert.equal(await page.locator("[data-view=rays]").getAttribute("aria-pressed"),"true");
    save("local.json",local);
    pass("rotated cutout, synthetic file, private JSON and restored view");

    const lose=await page.evaluate(()=>{
      const gl=document.querySelector("#glass").getContext("webgl2");
      window.loss=gl.getExtension("WEBGL_lose_context");
      window.loss?.loseContext();return !!window.loss;
    });
    if(lose) {
      await page.locator("#warning").waitFor();
      assert.ok(await page.locator("#capture").isDisabled());
      assert.ok(await page.locator("#backdrop").isVisible());
      await page.evaluate(()=>window.loss.restoreContext());
      await page.locator("#warning").waitFor({state:"hidden"});
      await capture("conditions-changed");
      const restored=await report();
      assert.deepEqual(restored.comparison.inputsChanged,["context"]);
      assert.deepEqual(restored.current.pngSHA256,local.current.pngSHA256);
      assert.equal(restored.current.interiorRGBSHA256,local.current.interiorRGBSHA256);
      pass("context loss exposes backdrop and restore redraws the same images");
    } else console.log("SKIP WEBGL_lose_context unsupported");

    await page.emulateMedia({reducedMotion:"reduce"});
    await page.setViewportSize({width:320,height:640});
    // Allow the synthetic media-change and resize events to arrive before
    // the baseline. The following controls still fire in a single task.
    await page.waitForFunction(()=>{
      const stage=document.querySelector("#stage"),canvas=document.querySelector("#backdrop");
      return innerWidth===320&&matchMedia("(prefers-reduced-motion: reduce)").matches&&
        canvas.width===Math.round(stage.clientWidth*devicePixelRatio)&&
        canvas.height===Math.round(stage.clientHeight*devicePixelRatio);
    });
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    await capture("baseline","#clearAudit","#reset","#pin");
    await capture("verified","[data-wall=grid]");
    assert.equal((await report()).current.state.pressure,1);
    assert.ok(await page.evaluate(()=>{
      const aside=document.querySelector("aside");
      return document.documentElement.scrollWidth<=innerWidth&&aside.scrollWidth<=aside.clientWidth;
    }));
    await screenshot("narrow");
    await click("#clearAudit");
    assert.equal(await page.locator("#digests code").count(),0);
    assert.ok(await page.locator("#exportAudit").isHidden());
    pass("320 px narrow viewport, reduced motion and clear report");
    await page.addInitScript(()=>{
      const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args) {
        return type==="webgl2"?null:get.call(this,type,...args);
      };
    });
    await page.reload();
    await page.locator("#warning").waitFor();
    await click("[data-view=normals]");
    await click("[data-wall=grid]");
    assert.ok(await page.locator("#backdrop").isVisible());
    assert.ok(await page.locator("#capture").isDisabled());
    assert.ok(await page.locator("#export").isDisabled());
    pass("WebGL unavailable exposes backdrop, disables invalid output");

    // Chromium touch emulation, not a measurement on a physical phone.
    const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      deviceScaleFactor:2,offline:true});
    phone.on("pageerror",e=>errors.push(e.message));
    await phone.goto(url);
    await phone.locator("#pin").tap();
    const box=await phone.locator("#stage").boundingBox();
    await phone.touchscreen.tap(box.x+box.width*.6,box.y+box.height*.45);
    assert.ok(await phone.evaluate(()=>{
      const canvas=document.querySelector("#glass"),stage=document.querySelector("#stage");
      return document.activeElement===stage&&canvas.width===2*stage.clientWidth&&
        canvas.height===2*stage.clientHeight;
    }));
    await phone.locator("#capture").tap();
    await phone.waitForSelector('#audit[data-result="baseline"]');
    await phone.locator("[data-wall=grid]").tap();
    await phone.locator("#capture").tap();
    await phone.waitForSelector('#audit[data-result="verified"]');
    if(out) await phone.screenshot({path:path.join(out,"touch.png")});
    pass("390 px emulated touch, DPR 2, tap to pin and swap");
    assert.deepEqual(errors,[]);
    save("results.json",{device,checks,contextLossSupported:lose,errors});
    console.log(JSON.stringify({device,passed:checks.length}));
  } finally {await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
