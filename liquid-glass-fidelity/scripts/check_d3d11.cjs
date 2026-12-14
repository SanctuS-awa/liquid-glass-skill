// Compare the actual WebGL vertex outputs with a native D3D11 dispatch.
// Build the local probe first; see references/d3d11.md. No implicit fallback.
"use strict";
const {measure}=require("./check_rays.cjs");
const {createHash,randomInt}=require("node:crypto");
const {readFileSync}=require("node:fs");
const {basename,join,resolve}=require("node:path");
const {parseArgs}=require("node:util");
const {spawnSync}=require("node:child_process");
const {chromium}=require("playwright");
const hash=x=>createHash("sha256").update(x).digest("hex");

async function main(){
  const {values:v}=parseArgs({options:{probe:{type:"string"},channel:{type:"string",default:"chrome"},
    seed:{type:"string"},warp:{type:"boolean"},fault:{type:"string",default:"none"}}});
  if(!v.probe)throw Error("--probe requires the compiled probe executable");
  if(!["none","rotation","uv","pressure","exit"].includes(v.fault))throw Error("Expected --fault rotation, uv, pressure or exit");
  const seed=v.seed===undefined?randomInt(2**32):Number(v.seed);
  if(!Number.isInteger(seed)||seed<0||seed>=2**32)throw Error("Expected a uint32 seed");
  const web=join(__dirname,"../assets/webgl2"),native=join(__dirname,"../assets/d3d11");
  const sources=[join(web,"contour.js"),join(web,"optics.js")];
  const exe=resolve(v.probe),shader=join(native,"probe.hlsl");
  function manifest(){
    return Object.fromEntries([...sources,__filename,require.resolve("./check_rays.cjs"),
      shader,join(native,"glass.hlsli"),join(native,"probe.cpp"),exe]
      .map(file=>[basename(file),hash(readFileSync(file))]));
  }
  const hashes=manifest();
  const browser=await chromium.launch({channel:v.channel,headless:true});
  let reference;
  const version=browser.version();
  try{
    const page=await browser.newPage({offline:true});
    for(const path of sources)await page.addScriptTag({path});
    reference=await page.evaluate(measure,{seed,fault:"none",bridge:true});
  }finally{await browser.close()}
  if(!reference.pass)throw Error("WebGL oracle failed "+JSON.stringify(reference.firstFailure));
  const {cross,device,tolerance,uncertainty}=reference;
  if(cross.length<1000||cross.length>1_000_000)throw Error("Unexpected sample count");
  const bytes=Buffer.alloc(cross.length*112);
  for(const [i,row] of cross.entries()){
    const a=row.input;
    if(a.length!==28||row.target.length!==16||![...a,...row.target].every(Number.isFinite))
      throw Error("Invalid sample "+i);
    if(v.fault==="rotation")a[12]*=-1;
    if(v.fault==="uv")[a[21],a[24]]=[a[24],a[21]];
    if(v.fault==="pressure")a[16]=0;
    a.forEach((n,k)=>bytes.writeFloatLE(n,i*112+4*k));
  }
  const args=v.warp?[shader,"--warp"]:[shader];
  const run=spawnSync(exe,args,{input:bytes,shell:false,windowsHide:true,
    timeout:90000,maxBuffer:cross.length*64+1024*1024});
  if(run.error)throw run.error;
  const driver=run.stderr.toString("utf8").trim();
  if(run.status!==0)throw Error("Probe failed ("+run.status+"): "+driver);
  const out=run.stdout;
  if(out.length!==cross.length*64)throw Error("Unexpected output byte count "+out.length);
  const fields=["normal","normal","normal","path","direct","direct","return","return",
    "mirror","mirror","offset","offset","back","exitSine","touch","touch"];
  const errors={},groups={},failures={};
  let firstFailure,worst,critical=0,total=0,uncertain=0;
  for(const [i,row] of cross.entries()){
    const {shape,mode,id,energyAllowance,offsetExtra,target}=row;
    const location={shape,mode,id,rowIndex:i,ior:row.input[18],targetExitSine:target[13]};
    const key=shape+"/"+mode;
    groups[key]=(groups[key]||0)+1;
    if(mode==="critical")critical++;
    if(Math.abs(target[13]-1)<=uncertainty)uncertain++;
    // Fault the decoded value only. Keep the original output digest intact.
    const sample=k=>out.readFloatLE(i*64+4*k)+(v.fault==="exit"&&k===13 ? .00005:0);
    const verify=(name,actual,expected,limit)=>{
      const error=Math.abs(actual-expected);
      if(!Number.isFinite(error+limit))throw Error("Non-finite comparison "+name);
      errors[name]=Math.max(errors[name]||0,error);
      const ratio=limit?error/limit:error?Infinity:0;
      if(!worst||ratio>worst.ratio)worst={...location,name,error,limit,ratio};
      if(error>limit){
        failures[name]=(failures[name]||0)+1;
        firstFailure??={...location,name,actual,expected,error,limit};
      }
    };
    for(let k=0;k<fields.length;k++){
      const name=fields[k];
      // Both paths can differ from the analytical solution. Bound their
      // difference by the sum of independent per-implementation tolerances.
      let extra=0;
      if(name==="back")extra=energyAllowance;
      if(name==="offset")extra=offsetExtra;
      if(name==="direct"||name==="return"){
        const r=k%2===0?20:24;
        extra=offsetExtra*Math.hypot(row.input[r],row.input[r+1])*row.input[10]/row.input[r+3];
      }
      verify(name,sample(k),target[k],name==="exitSine"?uncertainty:2*(tolerance+extra));
    }
    verify("range",Math.max(0,-sample(12),sample(12)-1),0,0);
    if(sample(13)>1+uncertainty)verify("nativeTotalReflection",sample(12),1,0);
    if(target[13]>1+uncertainty){
      verify("totalReflection",sample(12),1,0);
      total++;
    }
    if(["unity","flat","zero"].includes(mode))verify("zero",Math.hypot(sample(10),sample(11)),0,2*tolerance);
  }
  if(!total||critical!==15||!uncertain||Object.keys(groups).length!==55)
    throw Error("Missing geometry or critical-angle controls");
  if(JSON.stringify(hashes)!==JSON.stringify(manifest()))throw Error("Sources changed during comparison");
  if(!Number.isFinite(worst.ratio))worst={...worst,ratio:"unbounded",exact:true};
  console.log(JSON.stringify({seed,channel:v.channel,version,device,backend:v.warp?"warp":"hardware",driver,
    hashes,probeInputSHA256:hash(bytes),probeOutputSHA256:hash(out),fault:v.fault,
    webSamples:reference.samples,paired:cross.length,groups,totalReflection:total,
    critical,uncertain,tolerance,uncertainty,errors,worst,failures,firstFailure,pass:!firstFailure},null,2));
  if(firstFailure)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1});
