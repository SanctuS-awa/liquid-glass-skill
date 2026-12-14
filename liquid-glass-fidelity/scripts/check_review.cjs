// End-to-end review desk checks. Only creates synthetic files in a private temp directory.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {tmpdir}=require("node:os");
const {dirname,join}=require("node:path");
const {pathToFileURL}=require("node:url");
const {spawnSync}=require("node:child_process");
const {createHash}=require("node:crypto");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");

const {values:{channel,python}}=parseArgs({options:{
  channel:{type:"string",default:"chrome"},
  python:{type:"string",default:process.platform==="win32"?"python":"python3"}
}});
const script=join(__dirname,"review_frames.py");
const digest=data=>createHash("sha256").update(data).digest("hex");
const label='春潮 <A> & "B" / </script> 100%';
const band='近侧 < 4 & 远侧 > 2';
const special="__proto__";

async function exercise(dir,browser) {
  const page=await browser.newPage({offline:true,viewport:{width:1360,height:820}});
  page.setDefaultTimeout(5000);
  const errors=[],rejections=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("request",request=>{if(/^https?:/.test(request.url())) errors.push(request.url());});
  const put=(file,data)=>fs.writeFileSync(file,data,{flag:"wx"});
  const command=(...args)=>{
    const r=spawnSync(python,["-I","-B","-X","utf8",script,...args],{cwd:dir,encoding:"utf8",windowsHide:true});
    if(r.error) throw r.error;
    return r;
  };
  const now=join(dir,"本次 # 100%"),old=join(dir,"上一版");
  fs.mkdirSync(now);fs.mkdirSync(old);
  // Candidate (x+7,y-5) shows reference (x,y) with a known additive RGB delta.
  // The overlap is x=[0,160), y=[5,121), independent of the viewer layout.
  async function image(root,name,delta,ref=false) {
    const sizePx=ref?[160,128]:[173,116];
    const url=await page.evaluate(({sizePx:[w,h],delta,ref})=>{
      const c=document.createElement("canvas");c.width=w;c.height=h;
      const ctx=c.getContext("2d"),pixels=ctx.createImageData(w,h);
      for(let j=0;j<h;j++) for(let i=0;i<w;i++){
        const x=ref?i:i-7,y=ref?j:j+5;
        const value=x<16?0:delta;
        const k=4*(j*w+i);
        pixels.data[k]=30+x+value;pixels.data[k+1]=20+y+value;
        pixels.data[k+2]=((x>>3)^(y>>3))%2?128+value:60+value;
        pixels.data[k+3]=255;
      }
      ctx.putImageData(pixels,0,0);
      return c.toDataURL().split(",")[1];
    },{sizePx,delta,ref});
    const bytes=Buffer.from(url,"base64");
    put(join(root,name),bytes);
    return {path:name,sha256:digest(bytes),sizePx,iccProfileUsed:false};
  }
  const ref=await image(now,"参考 # 1%.png",0,true),candidate=await image(now,"当前.png",18);
  const previous=await image(old,"上一版.png",32),clean=await image(now,"无玻璃.png",48);
  put(join(old,ref.path),fs.readFileSync(join(now,ref.path)));
  // np.packbits uses row-major order, most significant bit first.
  function region(select) {
    const bytes=Buffer.alloc(160*128/8);
    let pixels=0,referencePixels=0;
    for(let y=0;y<128;y++) for(let x=0;x<160;x++) {
      if(!select(x,y)) continue;
      const k=y*160+x;
      bytes[k>>3]|=128>>(k&7);
      referencePixels++;
      if(y>=5&&y<121) pixels++;
    }
    return {maskSHA256:digest(bytes),pixels,referencePixels,
      overlapFraction:pixels/referencePixels,geometryBandClipped:false};
  }
  const bands={near:[1,4],[band]:[4,7],[special]:[7,9]};
  const distance=(x,y)=>{
    const a=Math.abs(x+.5-80)-32,b=Math.abs(y+.5-60)-24;
    return Math.hypot(Math.max(0,a),Math.max(0,b))+Math.min(0,Math.max(a,b));
  };
  const mask={interior:region((x,y)=>distance(x,y)<-4),rim:region((x,y)=>Math.abs(distance(x,y)+2)<=2),
    ...Object.fromEntries(Object.entries(bands).map(([name,[lo,hi]])=>[name,region((x,y)=>{
      const d=distance(x,y);return d>=lo && d<hi;
    })])),anchor:region((x,y)=>x<8&&y>=8&&y<16)};
  function frame(id,timeMs,candidate,delta,status="pass") {
    return {id,timeMs,reference:ref,candidate,overlapRectPx:[0,5,160,116],
      geometry:{rect:[48,36,64,48,0],rimPx:4,outerBandsPx:bands},
      regionMasks:{anchor:"anchor.png"},ssimWindowPx:7,
      alignment:{status,candidateOffsetPx:[7,-5],anchorMaxP95:4},
      regions:Object.fromEntries(Object.entries(mask).map(([name,m])=>[
        name,{...m,rgbMAE:name==="anchor"?0:delta,maxChannelErrorP95:name==="anchor"?0:delta}
      ]))};
  }
  const first=frame(label,1250,candidate,18);
  first.cleanComparison=frame(label,1250,clean,48);
  const second=frame("重复图",1520,candidate,18,"unverified");
  second.geometry=null;
  second.regionMasks=Object.fromEntries(Object.keys(mask).map((name,i)=>[name,"mask"+i+".png"]));
  second.regions[band]={...region((x,y)=>x>=64&&x<72&&y<16),rgbMAE:18,maxChannelErrorP95:18};
  delete second.alignment.anchorMaxP95;
  const current={version:1,frames:[first,second]};
  const baseline=structuredClone(current);
  for(const row of baseline.frames) {
    delete row.cleanComparison;row.candidate=previous;
    for(const block of Object.values(row.regions)) if(block.rgbMAE) block.rgbMAE=block.maxChannelErrorP95=32;
  }
  baseline.frames.reverse();
  baseline.frames[1].regionMasks.anchor="moved-anchor.png";
  const report=join(dir,"current.json"),base=join(dir,"baseline.json"),out=join(dir,"对照 # 100%.html");
  put(report,JSON.stringify(current));put(base,JSON.stringify(baseline));
  const args=[report,"--images",now,"--baseline",base,"--old-images",old,"--out",out];
  const run=command(...args);
  assert.equal(run.status,0,run.stderr);
  const html=fs.readFileSync(out),hash=digest(html);
  assert(!html.includes(Buffer.from(label)));
  assert.equal(command(...args).status,1,"must reject an existing output");
  assert.equal(digest(fs.readFileSync(out)),hash);
  const again=join(dir,"repeat.html");
  assert.equal(command(...args.slice(0,-1),again).status,0);
  assert.equal(digest(fs.readFileSync(again)),hash,"identical builds should reproduce");
  assert.equal(command("--help").status,0);
  assert.equal(command(report,"--out","wrong.txt").status,2);
  assert.equal(command(report,"--old-images",old,"--out","wrong.html").status,2);
  assert.equal(command(report,"--clean-images",now,"--out","wrong.html").status,2);

  function refused(name,call,dest) {
    const r=command(...call,"--out",dest);
    if(r.status!==1||!r.stderr.trim()||r.stderr.includes("Traceback")||fs.existsSync(dest))
      errors.push(name+" was not cleanly rejected ("+r.status+")");
    else rejections.push(name);
  }
  function reject(name,mutate,prior=false) {
    const obj=structuredClone(prior?baseline:current);
    mutate(obj.frames);
    const file=join(dir,name+".json"),dest=join(dir,name+".html");
    put(file,JSON.stringify(obj));
    const call=args.slice(0,-2);
    call[prior?4:0]=file;
    refused(name,call,dest);
  }
  reject("duplicate",f=>{f[1].id=f[0].id;});
  reject("no-frames",f=>{f.length=0;});
  reject("cached-hash",f=>{f[1].candidate={...candidate,sha256:"0".repeat(64)};});
  reject("dimensions",f=>{f[0].reference={...ref,sizePx:[160,127]};});
  reject("moved",f=>{f[0].candidate={...candidate,path:"missing.png"};});
  reject("outside",f=>{f[0].reference={...ref,path:join("..","上一版",ref.path)};});
  reject("overlap",f=>{f[0].overlapRectPx=[0,0,160,116];});
  reject("fractional",f=>{f[0].alignment.candidateOffsetPx=[7.5,-5];});
  reject("clean-mask",f=>{f[0].cleanComparison.regionMasks={};});
  reject("ids",f=>{f.pop();},true);
  reject("timestamp",f=>{f[0].timeMs++;},true);
  reject("geometry",f=>{f[1].geometry.rect[0]++;},true);
  reject("changed-reference",f=>{f[1].reference={...ref,sha256:clean.sha256};},true);
  reject("old-samples",f=>{f[1].regions.interior.pixels--;},true);
  reject("old-offset",f=>{f[0].alignment.candidateOffsetPx=[7,-4];},true);
  reject("old-window",f=>{f[0].ssimWindowPx=9;},true);
  reject("different-bits",f=>{f[1].regions.anchor.maskSHA256=digest("changed");},true);
  reject("no-mask-hash",f=>{delete f[1].regions.anchor.maskSHA256;},true);
  reject("threshold",f=>{f[1].alignment.anchorMaxP95++;},true);
  reject("sequence",f=>{f[1].sequence="other";},true);
  // Exercise individual damaged reports without letting baseline comparison
  // reject them first. The CLI should fail before writing any unusable HTML.
  const invalid={
    "blank-id":f=>{f.id=" ";},
    "bad-status":f=>{f.alignment.status="unknown";},
    "bad-geometry":f=>{f.geometry=12;},
    "bad-rect":f=>{f.geometry.rect=[0,0,100,-2,8];},
    "bad-band":f=>{f.geometry.outerBandsPx.near="oops";},
    "no-regions":f=>{f.regions=null;},
    "empty-regions":f=>{f.regions={};},
    "bad-region":f=>{f.regions.rim=null;},
    "negative-count":f=>{f.regions.rim.pixels=-1;},
    "bad-error":f=>{f.regions.rim.rgbMAE=256;},
    "empty-with-error":f=>{f.regions.rim.pixels=0;},
    "bad-overlap":f=>{f.regions.rim.overlapFraction=2;}
  };
  for(const [name,mutate] of Object.entries(invalid)) {
    const row=structuredClone(first);
    delete row.cleanComparison;
    mutate(row);
    const file=join(now,name+".json");
    put(file,JSON.stringify({version:1,frames:[row]}));
    refused(name,[file],join(dir,name+".html"));
  }
  // Identical missing hashes on both layers must not count as a match.
  const unsigned=structuredClone(first);
  delete unsigned.regions.anchor.maskSHA256;
  delete unsigned.cleanComparison.regions.anchor.maskSHA256;
  const unsignedFile=join(now,"unsigned.json");
  put(unsignedFile,JSON.stringify({version:1,frames:[unsigned]}));
  refused("unsigned",[unsignedFile],join(dir,"unsigned.html"));

  // Two unique clean images, in reverse ID order, in a third directory.
  // Bare reports and explicitly relocated reports must resolve the same PNGs.
  const cleanDir=join(dir,"无玻璃 #");
  fs.mkdirSync(cleanDir);
  for(const item of [ref,clean]) put(join(cleanDir,item.path),fs.readFileSync(join(now,item.path)));
  const cleanSecond=await image(cleanDir,"第二帧.png",60);
  const otherRef=await image(cleanDir,"另一张参考.png",12,true);
  const plain=structuredClone(current);
  delete plain.frames[0].cleanComparison;
  const external=structuredClone(plain);
  for(const [i,row] of external.frames.entries()) {
    row.candidate=i?cleanSecond:clean;
    for(const block of Object.values(row.regions)) if(block.rgbMAE) block.rgbMAE=block.maxChannelErrorP95=i?60:48;
  }
  external.frames.reverse();
  const bare=join(now,"plain.json"),separate=join(cleanDir,"report.json"),relocated=join(dir,"clean.json");
  const standalone=join(dir,"standalone.html"),combined=join(dir,"combined.html");
  put(bare,JSON.stringify(plain));put(separate,JSON.stringify(external));put(relocated,JSON.stringify(external));
  const two=command(bare,"--clean",separate,"--out",standalone);
  assert.equal(two.status,0,two.stderr);
  const three=command(bare,"--baseline",base,"--old-images",old,
    "--clean",relocated,"--clean-images",cleanDir,"--out",combined);
  assert.equal(three.status,0,three.stderr);
  refused("conflicting-clean",[report,"--images",now,"--clean",separate],join(dir,"conflict.html"));
  refused("wrong-clean-root",[bare,"--clean",relocated],join(dir,"root.html"));
  const incompatible={
    "clean-ids":f=>{f.pop();},
    "clean-duplicate":f=>{f[1].id=f[0].id;},
    "clean-reference":f=>{f[0].reference=otherRef;},
    "clean-time":f=>{f[0].timeMs++;},
    "clean-offset":f=>{f[0].alignment.candidateOffsetPx=[7,-4];},
    "clean-geometry":f=>{f[1].geometry.rect[0]++;},
    "clean-bits":f=>{f[0].regions.anchor.maskSHA256=digest("different");},
    "clean-count":f=>{f[0].regions.anchor.referencePixels++;},
    "clean-threshold":f=>{f[1].alignment.anchorMaxP95++;},
    "clean-candidate":f=>{f[1].candidate.sha256=cleanSecond.sha256;}
  };
  for(const [name,mutate] of Object.entries(incompatible)) {
    const obj=structuredClone(external),file=join(cleanDir,name+".json");
    mutate(obj.frames);
    put(file,JSON.stringify(obj));
    refused(name,[bare,"--clean",file],join(dir,name+".html"));
  }
  const badHash=join(now,"placeholder.json"),badClean=join(cleanDir,"placeholder.json");
  for(const [file,report] of [[badHash,plain],[badClean,external]]) {
    const data=structuredClone(report);
    for(const row of data.frames) row.regions.anchor.maskSHA256="unknown";
    put(file,JSON.stringify(data));
  }
  refused("placeholder-hash",[badHash,"--clean",badClean],join(dir,"placeholder.html"));

  const single=join(now,"single.json"),singleOut=join(dir,"single.html");
  put(single,JSON.stringify({version:1,frames:[second]}));
  const solo=command(single,"--out",singleOut);
  assert.equal(solo.status,0,solo.stderr);
  const ready=()=>page.waitForFunction(()=>document.querySelector("#notice").hidden);
  const text=id=>page.locator("#"+id).innerText();
  const pair=async value=>{await page.selectOption("#pair",value);await ready();};
  const mode=async key=>{
    const button=page.locator('[data-mode="'+key+'"]');
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"),"true");
  };
  await page.goto(pathToFileURL(singleOut).href);
  await ready();
  assert(await page.isDisabled("#back") && await page.isDisabled("#next"));
  assert.equal(await page.locator("#pair option").count(),1);
  await page.goto(pathToFileURL(out).href);
  await ready();
  assert.equal(await page.locator("#frame option").count(),2);
  assert((await page.locator("#frame option").first().textContent()).includes(label));
  assert.equal(await page.locator("#pair option").count(),5);
  assert.equal(await text("status"),"锚点通过");
  assert.match(await text("conditions"),/160 × 116.*\(7, -5\)/);
  const labels=await page.locator("#numbers th").allTextContents();
  assert(labels.some(s=>s.includes(band)) && labels.some(s=>s.includes(special)));
  assert(labels.some(s=>s.includes("1–4")) && labels.length===Object.keys(mask).length);
  assert.deepEqual(await page.locator("#numbers tr:first-child td").allTextContents(),["18.00","32.00","48.00"]);
  assert.deepEqual(await page.locator("#hashes code").allTextContents(),
    [ref,candidate,previous,clean].map(item=>item.sha256.slice(0,12)));

  // Sample actual composited pixels in the middle of flat blocks at each
  // side of the split. Check the two ramp channels as well as absolute delta.
  const reader=await browser.newPage({offline:true});
  const samples={};
  async function pixels(name,left,right,difference=false) {
    const png=await page.locator("#window").screenshot();
    const values=await reader.evaluate(async encoded=>{
      const img=new Image();img.src="data:image/png;base64,"+encoded;await img.decode();
      const c=document.createElement("canvas");c.width=img.width;c.height=img.height;
      const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
      return [.28,.72].map(x=>Array.from(ctx.getImageData(x*c.width,.41*c.height,1,1).data).slice(0,3));
    },png.toString("base64"));
    samples[name]=values;
    for(const [i,d] of [left,right].entries()) {
      const expected=difference?[d,d,d]:[30+[44,115][i]+d,20+52+d];
      assert(expected.every((v,j)=>Math.abs(v-values[i][j])<=2),name+" "+JSON.stringify(values));
    }
  }
  await pixels("split",0,18);
  const slider=page.locator("#slider");
  await slider.press("Home");await pixels("home",18,18);
  await slider.press("End");await pixels("end",0,0);
  await slider.press("ArrowLeft");assert.equal(await slider.inputValue(),"99");
  await slider.dblclick();assert.equal(await slider.inputValue(),"50");
  await mode("a");await pixels("left",0,0);
  await mode("b");await pixels("right",18,18);
  await mode("diff");await pixels("difference",18,18,true);
  await pair("old,now");await pixels("revision",14,14,true);
  await pair("clean,now");await pixels("clean",30,30,true);
  await mode("split");
  await page.check("#guide");
  async function guide() {
    const glass=await page.locator("#outline").boundingBox();
    const a=await page.locator("#a").boundingBox(),s=a.width/173;
    assert(Math.abs(glass.x-a.x-55*s)<.1 && Math.abs(glass.y-a.y-31*s)<.1);
    return glass.width;
  }
  const width=await guide();
  await page.check("#zoom");assert((await guide())>width);
  await page.setViewportSize({width:320,height:720});
  await page.click("#next");await ready();
  assert(await page.isDisabled("#next") && await page.isDisabled("#zoom"));
  assert.equal(await page.inputValue("#pair"),"ref,now");
  assert.equal(await text("status"),"未独立验证");
  assert((await text("numbers")).includes("18.00 *"));
  assert((await page.locator("#numbers th").allTextContents()).includes(band));
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.equal(overflow,0,"horizontal scroll on a small viewport");
  await pixels("mobile",0,18);
  await mode("split");await page.keyboard.press("ArrowLeft");await ready();
  assert.equal(await page.inputValue("#frame"),"0");
  assert(await page.isDisabled("#back"));
  await page.selectOption("#frame","1");await ready();
  assert.equal(await page.locator("#pair option").count(),3);

  await page.setViewportSize({width:1360,height:820});
  await page.goto(pathToFileURL(standalone).href);await ready();
  assert.equal(await page.locator("#pair option").count(),3);
  await page.goto(pathToFileURL(combined).href);await ready();
  assert.equal(await page.locator("#pair option").count(),5);
  await pair("clean,now");await mode("diff");await pixels("externalFirst",30,30,true);
  await page.selectOption("#frame","1");await ready();
  assert.equal(await page.inputValue("#pair"),"clean,now");
  assert.deepEqual(await page.locator("#numbers tr:first-child td").allTextContents(),["18.00","32.00","60.00"]);
  await pixels("externalSecond",42,42,true);

  // A fresh context must not display a stale image after a file replacement.
  fs.writeFileSync(join(now,candidate.path),fs.readFileSync(join(now,ref.path)));
  const changed=await browser.newPage({offline:true});
  await changed.goto(pathToFileURL(out).href);
  await changed.locator("#notice").filter({hasText:"尺寸"}).waitFor({timeout:5000});
  assert(!(await changed.isVisible("#window")));
  await changed.selectOption("#pair","ref,old");
  await changed.locator("#window").waitFor({timeout:5000});
  return {digest:hash,errors,rejections,samples,overflow};
}
async function main() {
  const root=fs.realpathSync(tmpdir());
  const browser=await chromium.launch({channel,headless:true});
  const dir=fs.mkdtempSync(join(root,"lg-review-"));
  try {
    const result=await exercise(dir,browser);
    console.log(JSON.stringify({channel,version:browser.version(),...result},null,2));
    if(result.errors.length) process.exitCode=1;
  } finally {
    await browser.close();
    assert.equal(fs.realpathSync(dir),dir);
    assert.equal(dirname(dir),root);
    fs.rmSync(dir,{recursive:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
