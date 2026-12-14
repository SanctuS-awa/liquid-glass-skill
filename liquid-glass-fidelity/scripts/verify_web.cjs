#!/usr/bin/env node
// One command per task. Never download dependencies, install browsers or
// parallelize the timing-sensitive checks. Run from any working directory.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {parseArgs}=require("node:util");
const {spawnSync}=require("node:child_process");
const suites={
  smoke:["renderer","host","field"],
  optics:["contour","rays","sampling","temporal"],
  lab:["lab","lab_inputs","field","preset","field_card"],
  ui:["renderer","host","images","video","controls","capsules","gesture_cost","metro","export"]
};
suites.all=[...new Set(Object.values(suites).flat())];
const seeded=["rays","sampling","contour","capsules"];
const evidence=["lab","field","metro","preset","gesture_cost"];
const script=name=>"check_"+name+".cjs";
const digest=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
function manifest(names){
  const hashes={};
  for(const [sub,files] of [
    ["scripts",["verify_web.cjs",...names.map(script),
      ...(names.includes("export")?["export_web.cjs"]:[]),
      ...(names.includes("field_card")?["capture_field.cjs","field_view.js"]:[])]],
    ["references",names.includes("video")?["video.md"]:[]],
    ["assets/webgl2",fs.readdirSync(path.join(__dirname,"../assets/webgl2"))
      .filter(f=>/\.(?:html|css|js|mjs|svg)$/.test(f)).sort()]
  ])for(const file of files){
    const key=sub+"/"+file;
    hashes[key]=digest(fs.readFileSync(path.join(__dirname,"..",key)));
  }
  return hashes;
}
function main(){
  const {values:v}=parseArgs({options:{
    suite:{type:"string",default:"smoke"},channel:{type:"string",default:"chrome"},
    seed:{type:"string"},out:{type:"string"},list:{type:"boolean"},help:{type:"boolean"}
  }});
  if(v.list||v.help){
    console.log("node scripts/verify_web.cjs [--suite smoke|optics|lab|ui|all] [--channel chrome|msedge|chromium] [--seed uint32] [--out NEW_DIRECTORY]");
    for(const [k,names] of Object.entries(suites))console.log(k.padEnd(7),names.join(" "));
    return;
  }
  if(!Object.hasOwn(suites,v.suite))throw Error("未知测试组，请用 --list 列出选项");
  if(!["chrome","msedge","chromium"].includes(v.channel))throw Error("不支持此浏览器渠道");
  if(v.seed!==undefined&&(!/^\d+$/.test(v.seed)||Number(v.seed)>=2**32))throw Error("--seed 需要无符号 32 位整数");
  const seed=v.seed===undefined?crypto.randomBytes(4).readUInt32LE():Number(v.seed);
  const names=suites[v.suite];
  const before=manifest(names);
  let playwright;
  try{playwright=require("playwright/package.json").version}
  catch{throw Error("找不到 Playwright。请使用能加载 playwright 的 Node 环境。")}
  const dir=v.out===undefined?null:path.resolve(v.out);
  if(dir)fs.mkdirSync(dir);
  const report={format:"liquid-glass-verification",version:1,started:new Date().toISOString(),
    platform:process.platform,arch:process.arch,node:process.version,playwright,
    channel:v.channel,suite:v.suite,seed,planned:names,sha256:before,results:[],complete:false};
  function save(){
    if(dir)fs.writeFileSync(path.join(dir,"summary.json"),JSON.stringify(report,null,2)+"\n");
  }
  save();
  console.log(v.suite,v.channel,"seed",seed);
  for(const name of names){
    const flags=["--channel",v.channel];
    if(seeded.includes(name))flags.push("--seed",String(seed));
    if(dir&&evidence.includes(name))flags.push("--out",path.join(dir,name));
    const start=performance.now();
    const child=spawnSync(process.execPath,[path.join(__dirname,script(name)),...flags],
      {encoding:"utf8",windowsHide:true,maxBuffer:16*1024*1024,timeout:300000,shell:false});
    const durationMs=Math.round(performance.now()-start);
    const ok=child.status===0&&!child.error;
    const log=[child.stdout,child.stderr,child.error?.message].filter(Boolean).join("\n");
    const result={name,ok,status:child.status,signal:child.signal,durationMs,logSHA256:digest(log)};
    if(dir){
      result.log=name+".log";
      fs.writeFileSync(path.join(dir,result.log),log,{flag:"wx"});
    }
    report.results.push(result);
    save();
    console.log((ok?"PASS":"FAIL").padEnd(5),name,durationMs+" ms");
    if(!ok)console.error(log.slice(-1800));
  }
  const after=manifest(names);
  report.changed=[...new Set([...Object.keys(before),...Object.keys(after)])]
    .filter(k=>before[k]!==after[k]);
  report.complete=true;
  report.finished=new Date().toISOString();
  report.passed=report.results.every(r=>r.ok)&&!report.changed.length;
  save();
  if(report.changed.length)console.error("运行期间源文件发生变化",report.changed);
  console.log(report.results.filter(r=>r.ok).length+"/"+names.length,
    report.passed?"通过":"未通过",dir?path.join(dir,"summary.json"):"");
  if(!report.passed)process.exitCode=1;
}
try{main()}catch(error){console.error(error.message);process.exitCode=1}
