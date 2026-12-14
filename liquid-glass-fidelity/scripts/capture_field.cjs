#!/usr/bin/env node
// Create a portable offline inspection from the actual lab. Only the lab
// decodes presets, solves the surface, measures pixels and draws the maps.
"use strict";
const {parseArgs}=require("node:util");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {createHash}=require("node:crypto");
const {documentFor}=require("./field_view.js");
const usage="node scripts/capture_field.cjs --out NEW.html [--preset Glass-preset.json] [--wall grid|type|split|poster|silk|aurora] [--channel chrome|msedge|chromium]";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
async function capture(browser,options,preset) {
  const page=await browser.newPage({viewport:{width:1400,height:910},deviceScaleFactor:1,
    offline:true,acceptDownloads:true});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("unexpected resource")});
  await page.goto(pathToFileURL(path.resolve(__dirname,"../assets/webgl2/lab.html")).href);
  const at=selector=>page.locator(selector);
  const click=selector=>at(selector).click();
  await click("[data-wall="+options.wall+"]");
  if(preset) {
    await at("#presetFile").setInputFiles({name:"preset.json",mimeType:"application/json",buffer:preset});
    await page.waitForFunction(()=>!document.querySelector("#savePreset").disabled);
    const status=await at("#presetStatus").textContent();
    if(!status.startsWith("已导入"))throw Error(status||"预设未载入");
  } else {
    await click("[data-variant=clear]");
    await click("#pin");
  }
  await click("#fieldOpen");
  try {await at("#fieldDialog[open]").waitFor()}
  catch {throw Error(errors[0]||await at("#warning").textContent()||"无法采集，请检查 WebGL 2 和轮廓位置。")}
  async function readReport(key) {
    const [file]=await Promise.all([page.waitForEvent("download"),click("#fieldJSON")]);
    const report=JSON.parse(fs.readFileSync(await file.path(),"utf8"));
    await file.delete();
    if(report.format!=="liquid-glass-field"||report.version!==1||report.comparison!==key||
       report.wallpaper.source!==options.wall||!report.whole.pixels)throw Error("对照数据与画面不匹配");
    return report;
  }
  const reports={refraction:await readReport("refraction")};
  const primary=reports.refraction;
  const images={},scales={};
  async function saveImage(key) {
    const url=await at("#fieldImage").evaluate(c=>c.toDataURL("image/png"));
    if(!url.startsWith("data:image/png;base64,"))throw Error("PNG 编码失败");
    if(images[key] && images[key]!==url)throw Error("切换基准时当前画面改变");
    images[key]=url;
  }
  async function record(key) {
    const slider=at("#fieldSlider");
    await slider.press("End");
    await saveImage(key);
    await slider.press("Home");
    await saveImage("current");
    for(const mode of ["length","difference"]) {
      await click("[data-field="+mode+"]");
      const name=mode==="length"?"length":key+"Diff";
      await saveImage(name);
      scales[name]=await at("#fieldMax").textContent();
    }
    await click("[data-field=pair]");
  }
  await record("refraction");
  if(primary.state.pressure===1) {
    await at("#fieldReference").selectOption("pressure");
    reports.pressure=await readReport("pressure");
    const p=reports.pressure;
    if(p.time!==primary.time||p.reference.pressure!==0||p.reference.contact!==null||
       JSON.stringify(p.state)!==JSON.stringify(primary.state))throw Error("静置与按下来自不同记录");
    await record("pressure");
  }
  if(errors.length)throw Error(errors.join("\n"));
  return {reports,images,scales,channel:options.channel,browser:browser.version(),
    presetSHA256:preset?sha(preset):null};
}
async function main(){
  const {values:v}=parseArgs({options:{out:{type:"string"},preset:{type:"string"},
    channel:{type:"string",default:"chrome"},wall:{type:"string",default:"grid"},help:{type:"boolean"}}});
  if(v.help){console.log(usage);return}
  if(!v.out?.trim()||!v.out.toLowerCase().endsWith(".html")||
     !["grid","type","split","poster","silk","aurora"].includes(v.wall)||
     !["chrome","msedge","chromium"].includes(v.channel))throw Error(usage);
  const dest=path.resolve(v.out);
  if(fs.existsSync(dest))throw Error("目标已存在，请指定新的 .html 文件。");
  let preset;
  if(v.preset!==undefined) {
    const stat=fs.statSync(v.preset);
    if(!stat.isFile()||stat.size>65536)throw Error("预设须为不超过 64 KiB 的 JSON 文件");
    preset=fs.readFileSync(v.preset);
  }
  const {chromium}=require("playwright");
  const browser=await chromium.launch({channel:v.channel,headless:true});
  let result;
  try{result=await capture(browser,v,preset)}
  finally{await browser.close()}
  const html=documentFor(result);
  fs.writeFileSync(dest,html,{flag:"wx"});
  console.log("已保存",dest,"\nSHA-256",sha(html));
  console.log("包含内置底图和玻璃外观。分享前请确认可以公开轮廓与读数。");
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
