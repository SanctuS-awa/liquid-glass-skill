// Exercise exported files in a fresh directory. No server or network access.
"use strict";
const assert=require("node:assert/strict");
const {mkdtempSync,readFileSync,readdirSync,lstatSync,rmdirSync,unlinkSync}=require("node:fs");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {pathToFileURL}=require("node:url");
const {spawnSync}=require("node:child_process");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");
const {values:{channel}}=parseArgs({options:{channel:{type:"string",default:"chrome"}}});
const files=["LICENSE","example.css","example.js","index.html","liquid-glass.d.mts","liquid-glass.js","liquid-glass.mjs"];
const sources=["contour","optics","renderer","contact","glass-motion","svg-fit","preset","host"];
const names=["GlassContour","GlassOptics","createGlassRenderer","GlassContact","GlassMotion","fitGlassPath","GlassPreset","GlassHost"];
const preset={
  format:"liquid-glass-fidelity",version:1,
  shape:{id:"custom",path:"M0 0H1000V1000H0Z M310 310H690V690H310Z",x:.5,y:.5,width:78,height:64,
    rounding:0,rotation:13,expansion:1.1},
  material:{variant:"clear",ior:1.5,strength:1,thickness:.4,sag:.125,roughness:.012,lightAngle:235},
  interaction:{enabled:true,pin:{x:.32,y:.65}},refraction:true
};

// Executed by a same-origin external script under the fixture's CSP.
async function exercise(api,data) {
  const {GlassPreset,GlassHost,GlassContact,GlassMotion,fitGlassPath}=api;
  const stage=document.querySelector("canvas"), source=document.createElement("canvas");
  source.width=192; source.height=144;
  const ctx=source.getContext("2d");
  ctx.fillStyle="#205491"; ctx.fillRect(0,0,192,144);
  ctx.fillStyle="#ffca4c";
  for(let x=0;x<192;x+=12) ctx.fillRect(x,0,4,144);
  const saved=GlassPreset.parse(GlassPreset.stringify(data));
  const states=[];
  let draws=0;
  const host=GlassHost.create(stage,{
    maxDpr:1,
    frame({width,height}) { draws++; return {passes:[saved.frame(width,height)]}; },
    onStatus(status,error) { if(error) throw error; states.push(status); }
  });
  host.setBackdrop(source);
  host.renderNow(100);
  if(host.status!=="ready") throw Error("Host "+host.status);
  const gl=stage.getContext("webgl2"), bytes=new Uint8Array(128*96*4);
  gl.readPixels(0,0,128,96,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
  if(gl.getError() || gl.isContextLost()) throw Error("GL readback");
  host.dispose(); host.dispose(); host.invalidate(); host.renderNow(101);
  const contact=new GlassContact({clientX:24,clientY:20,timeStamp:100});
  const point=contact.sample(280,stage,128,96);
  const channel={value:0,velocity:0};
  GlassMotion.step(channel,1,.016);
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return {
    digest:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join(""),
    covered:bytes.filter((v,i)=>i%4===3 && v===255).length,
    states,draws,point,channel,path:fitGlassPath("M10 20H50V80H10Z"),
    preset:saved.frame(128,96),keys:Object.keys(api).sort()
  };
}

async function verifyFormat(browser,kind,output) {
  const page=await browser.newPage({offline:true});
  const errors=[];
  const origin="https://glass.invalid/";
  const entry=kind==="module" ? 'import * as api from "./liquid-glass.mjs";'
    : kind==="classic" ? "const api=globalThis.LiquidGlassFidelity;" : "const api={"+names.join(",")+"};";
  const guarded=kind==="module" ? [...names,"LiquidGlassFidelity"] : names;
  const resources={
    "guard.js":kind==="source" ? "" : `
      for(const name of ${JSON.stringify(guarded)}) Object.defineProperty(globalThis,name,{
        get(){throw Error("Read host global "+name);},set(){throw Error("Wrote host global "+name);}
      });
      globalThis.ResizeObserver=undefined;`,
    "test.mjs":entry+"\nglobalThis.result=("+exercise.toString()+")(api,"+JSON.stringify(preset)+");",
    "liquid-glass.js":output["liquid-glass.js"],
    "liquid-glass.mjs":output["liquid-glass.mjs"]
  };
  const scripts=["guard.js"];
  if(kind==="source") for(const name of sources) {
    const file=name+".js";
    scripts.push(file);
    resources[file]=readFileSync(join(__dirname,"../assets/webgl2",file));
  }
  if(kind==="classic") scripts.push("liquid-glass.js");
  const html='<!doctype html><meta charset="utf-8"><canvas width="128" height="96"></canvas>'+
    scripts.map(src=>'<script src="'+src+'"></script>').join("")+'<script type="module" src="test.mjs"></script>';
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",msg=>{if(msg.type()==="error") errors.push(msg.text());});
  // An intercepted origin lets Chromium apply module MIME, origin and CSP checks.
  await page.route("**/*",route=>{
    const url=route.request().url();
    if(url===origin) return route.fulfill({contentType:"text/html",body:html,headers:{
      "Content-Security-Policy":"default-src 'none'; script-src 'self'; base-uri 'none'"
    }});
    const file=url.slice(origin.length);
    if(url.startsWith(origin) && Object.hasOwn(resources,file))
      return route.fulfill({contentType:"text/javascript; charset=utf-8",body:resources[file]});
    errors.push("Unexpected request "+url);
    return route.abort();
  });
  await page.goto(origin);
  const result=await page.evaluate(()=>globalThis.result);
  assert.deepEqual(errors,[],kind+" runtime");
  assert.ok(result,kind+" did not load");
  if(kind==="classic") {
    await page.evaluate(()=>{globalThis.first=globalThis.LiquidGlassFidelity;});
    await page.addScriptTag({url:origin+"liquid-glass.js"});
    assert.equal(errors.length,1);
    assert.match(errors[0],/LiquidGlassFidelity 已存在/);
    assert.ok(await page.evaluate(()=>globalThis.first===globalThis.LiquidGlassFidelity));
  }
  await page.close();
  return result;
}

async function verifyFile(browser,folder) {
  const page=await browser.newPage({offline:true,viewport:{width:390,height:844}});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",msg=>{if(msg.type()==="error") errors.push(msg.text());});
  page.on("request",request=>{if(!request.url().startsWith("file:")) errors.push(request.url());});
  await page.goto(pathToFileURL(join(folder,"index.html")).href);
  await page.waitForSelector("#overlay[data-glass=ready]",{timeout:8000});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(await page.evaluate(keys=>keys.every(key=>!(key in globalThis)),names));
  const image=async()=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    return page.locator("#overlay").screenshot();
  };
  const before=await image();
  const pick=buffer=>page.locator("input").setInputFiles({name:"example.json",mimeType:"application/json",buffer});
  await pick(Buffer.from(JSON.stringify(preset)));
  await page.waitForFunction(()=>document.querySelector("#result").textContent==="已导入预设");
  const imported=await image();
  assert.ok(!imported.equals(before),"preset was not drawn");
  await pick(Buffer.from("{}"));
  await page.waitForFunction(()=>document.querySelector("#result").textContent.includes("字段"));
  assert.ok(imported.equals(await image()),"invalid preset changed the glass");
  await page.locator("button").click();
  const updated=await image();
  assert.ok(!imported.equals(updated),"backdrop did not change");
  await page.locator("#result").evaluate(el=>{el.textContent=""});
  await pick(Buffer.from(JSON.stringify({...preset,refraction:false})));
  await page.waitForFunction(()=>document.querySelector("#result").textContent==="已导入预设");
  assert.equal(await page.locator("#state").textContent(),"玻璃已就绪");
  assert.ok(!updated.equals(await image()),"turning refraction off did not change the rendered surface");
  assert.deepEqual(errors,[]);
  await page.close();
}

// Never walk or remove a directory tree. Refuse cleanup after a replacement.
function unchanged(path,original) {
  const now=lstatSync(path);
  assert.ok(now.dev===original.dev && now.ino===original.ino &&
    (original.isDirectory() ? now.isDirectory() : now.isFile() &&
      now.size===original.size && now.mtimeMs===original.mtimeMs),"Replaced test path "+path);
}

async function main() {
  const tmp=mkdtempSync(join(tmpdir(),"glass-export-"));
  const folder=join(tmp,"预览 #1");
  const run=out=>spawnSync(process.execPath,[join(__dirname,"export_web.cjs"),"--out",out],{encoding:"utf8"});
  const owned=new Map(),root=lstatSync(tmp);
  let directory;
  try {
    const first=run(folder);
    assert.equal(first.status,0,first.stderr);
    directory=lstatSync(folder);
    assert.ok(directory.isDirectory());
    assert.deepEqual(readdirSync(folder).sort(),files);
    const output={};
    for(const name of files) {
      const path=join(folder,name),stat=lstatSync(path);
      assert.ok(stat.isFile());
      owned.set(path,stat);
      output[name]=readFileSync(path);
    }
    assert.ok(output.LICENSE.equals(readFileSync(join(__dirname,"../LICENSE"))));
    const types=output["liquid-glass.d.mts"].toString("utf8");
    const symbols=[...types.matchAll(/^export declare (?:function|class|const) (\w+)/gm)];
    assert.deepEqual(symbols.map(match=>match[1]).sort(),[...names].sort());
    for(const existing of [folder,join(folder,"LICENSE")]) {
      const again=run(existing);
      assert.equal(again.status,1);
      assert.match(again.stderr,/已存在/);
    }
    for(const name of files) assert.ok(readFileSync(join(folder,name)).equals(output[name]));
    const browser=await chromium.launch({channel,headless:true});
    try {
      await verifyFile(browser,folder);
      const expected=await verifyFormat(browser,"source",output);
      assert.deepEqual(expected.keys,[...names].sort());
      assert.deepEqual(expected.states,["waiting","ready","disposed"]);
      assert.ok(expected.covered>2000 && expected.draws===1 && expected.preset.shapes[0].press===1);
      for(const kind of ["module","classic"]) assert.deepEqual(await verifyFormat(browser,kind,output),expected);
      return {pass:true,browser:browser.version(),files,api:expected.keys,
        rgbaSHA256:expected.digest,covered:expected.covered,states:expected.states};
    } finally { await browser.close(); }
  } finally {
    unchanged(tmp,root);
    if(directory) {
      unchanged(folder,directory);
      for(const [path,stat] of owned) unchanged(path,stat);
      for(const path of owned.keys()) unlinkSync(path);
      rmdirSync(folder);
    }
    rmdirSync(tmp);
  }
}
main().then(report=>console.log(JSON.stringify(report,null,2))).catch(error=>{
  console.error(error);
  process.exitCode=1;
});
