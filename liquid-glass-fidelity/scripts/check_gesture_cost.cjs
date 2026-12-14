// Native pointer input, page RAF and the shipped renderer. Timings are synchronous
// main-thread wall times. They include scheduling noise, not GPU or display latency.
// node scripts/check_gesture_cost.cjs [--exact] [--channel msedge] [--dpr 2] [--out new-directory]
"use strict";
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const {parseArgs}=require("node:util");
const {join}=require("node:path");
const {pathToFileURL}=require("node:url");
const {mkdirSync,writeFileSync,readFileSync}=require("node:fs");
const {createHash}=require("node:crypto");
const {values:args}=parseArgs({options:{channel:{type:"string",default:"chrome"},exact:{type:"boolean"},
  dpr:{type:"string",default:"1"},runs:{type:"string",default:"2"},
  moves:{type:"string",default:"36"},out:{type:"string"}}});
const runs=Number(args.runs),moves=Number(args.moves),dpr=Number(args.dpr);
if(!Number.isInteger(runs)||runs<1||!Number.isInteger(moves)||moves<6||!(dpr>=1&&dpr<=2))
  throw Error("Use --runs >= 1, --moves >= 6, --dpr 1 to 2");
const root=join(__dirname,"../assets/webgl2");
const sources=["contour.js","renderer.js","optics.js","rail-scene.js","slider.js","segmented.js"];
const hashes=()=>Object.fromEntries(sources.map(name=>[name,
  createHash("sha256").update(readFileSync(join(root,name))).digest("hex")]));
const viewport={width:960,height:760};
const report={channel:args.channel,exact:!!args.exact,dpr,viewport,runs,moves,sha256:hashes(),errors:[],demos:{}};

function observe(exact){
  const now=()=>performance.now();
  const data=window.probe={log:[],ticks:0,step(name){
    this.current={name,start:now(),ticks:0,inputs:0,uploads:0,draws:[],membrane:[],build:[]};
    this.log.push(this.current);
  }};
  data.step("load");
  const raf=window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame=fn=>fn.name!=="draw"?raf(fn):raf(time=>{
    data.ticks++;data.current.ticks++;
    fn(time);
  });
  addEventListener("pointermove",e=>{if(e.buttons&1)data.current.inputs++});
  function wrap(name,decorate){
    let value;
    Object.defineProperty(window,name,{get(){return value},set(raw){value=decorate(raw)}});
  }
  // Count public calls. Internal refinements, when present, are included
  // in their enclosing call's time rather than counted twice.
  wrap("GlassContour",raw=>{
    const instrumented={...raw};
    for(const key of ["membrane","build"])instrumented[key]=(...params)=>{
      const start=now();
      const result=raw[key](...params);
      const ms=now()-start;
      data.current[key].push({ms,aspect:key==="membrane"?params[0]/params[1]:params[1],
        width:result.width,height:result.height,iterations:result.iterations});
      return result;
    };
    return Object.freeze(instrumented);
  });
  wrap("createGlassRenderer",create=>(canvas,options)=>{
    // Isolate interpolation without changing the LRU budget, gesture or mesh.
    data.options=exact?{...options,dynamicCapsules:false}:options;
    const r=create(canvas,data.options),gl=canvas.getContext("webgl2");
    const ext=gl.getExtension("WEBGL_debug_renderer_info");
    data.backend=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
    return {...r,setBackdrop(...a){data.current.uploads++;return r.setBackdrop(...a)},
      draw(shapes,...a){
        const {x,width,height,radius,press}=shapes[0];
        const start=now();
        const result=r.draw(shapes,...a);
        const ms=now()-start;
        data.current.draws.push({ms,x:x+width/2,width,height,aspect:width/height,radius,press});
        return result;
      }};
  });
}

const step=(page,name)=>page.evaluate(name=>probe.step(name),name);
const frames=(page,n)=>page.evaluate(async n=>{
  for(let i=0;i<n;i++)await new Promise(requestAnimationFrame);
},n);
async function settle(page){
  await page.evaluate(async()=>{
    // Observe real animation callbacks until six consecutive RAFs are quiet.
    const start=performance.now();
    let quiet=0;
    while(quiet<6){
      const ticks=probe.ticks;
      await new Promise(requestAnimationFrame);
      quiet=probe.ticks===ticks?quiet+1:0;
      if(performance.now()-start>15000)throw Error("Gesture did not settle");
    }
  });
}
function rounded(x){return +x.toFixed(4)}
function stats(calls) {
  if(!calls.length)return {count:0,totalMs:0};
  const times=calls.map(c=>c.ms).sort((x,y)=>x-y);
  return {count:calls.length,totalMs:rounded(times.reduce((x,y)=>x+y,0)),
    p50:rounded(times[Math.ceil(times.length*.5)-1]),p95:rounded(times[Math.ceil(times.length*.95)-1])};
}
function summarize({name,ticks,inputs,uploads,draws,membrane,build}){
  const range=key=>draws.length?[Math.min(...draws.map(d=>d[key])),Math.max(...draws.map(d=>d[key]))].map(rounded):null;
  return {name,ticks,inputs,uploads,draw:stats(draws),membrane:stats(membrane),build:stats(build),
    distinctAspects:new Set(draws.map(s=>s.aspect.toPrecision(13))).size,
    aspect:range("aspect"),width:range("width"),height:range("height"),centerX:range("x")};
}

async function measure(browser,demo) {
  const p=await browser.newPage({offline:true,viewport,deviceScaleFactor:dpr,reducedMotion:"no-preference"});
  p.on("pageerror",error=>report.errors.push(error.message));
  p.on("request",r=>{if(/^https?:/i.test(r.url()))report.errors.push(r.url())});
  await p.addInitScript(observe,!!args.exact);
  await p.goto(pathToFileURL(join(root,demo+".html")).href);
  await p.evaluate(()=>document.fonts.ready);
  await settle(p);
  const slider=demo==="slider";
  for(let run=0;run<runs;run++){
    const label=phase=>step(p,(run+1)+"/"+phase);
    const {start,y,targets}=await p.evaluate(slider=>{
      const center=e=>{const r=e.getBoundingClientRect();return r.x+r.width/2};
      if(slider){
        const thumb=document.querySelector("#thumb"),box=thumb.getBoundingClientRect();
        const track=document.querySelector("#brightness").getBoundingClientRect();
        const at=t=>track.x+box.width/2+(track.width-box.width)*t;
        const right=+document.querySelector("#brightness").value<50;
        return {start:center(thumb),y:box.y+box.height/2,targets:(right?[.86,.17,.6]:[.14,.83,.4]).map(at)};
      }
      const selected=document.querySelector("#choices input:checked").parentElement;
      const box=selected.getBoundingClientRect(),points=[...document.querySelectorAll("#choices label")].map(center);
      if(center(selected)===points.at(-1))points.reverse();
      return {start:center(selected),y:box.y+box.height/2,targets:[points[3],points[1],points[3]]};
    },slider);
    await p.mouse.move(start,y);
    await label("press");await p.mouse.down();await settle(p);
    await label("hold");await frames(p,12);
    await label("drag");
    for(let i=0;i<targets.length;i++)await p.mouse.move(targets[i],y,
      {steps:Math.floor(moves/3)+Number(i<moves%3)});
    await label("settle");await settle(p);
    await label("release");await p.mouse.up();await settle(p);
    await label("idle");await frames(p,12);
  }
  const {backend,options,log}=await p.evaluate(()=>({backend:probe.backend,options:probe.options,log:probe.log}));
  await p.close();
  assert.ok(backend,"Renderer unavailable");
  const phases=log.map(summarize);
  assert.equal(options.dynamicCapsules,!args.exact);
  for(const phase of phases){
    if(/\/(hold|idle)$/.test(phase.name))assert.equal(phase.draw.count,0,"Unexpected idle render");
    if(phase.name.endsWith("/drag"))assert.ok(phase.inputs&&phase.centerX&&phase.centerX[1]-phase.centerX[0]>10,"Gesture missed control");
    assert.equal(phase.build.count,0,"Capsules should not rasterize SVG paths");
  }
  const totals=Array.from({length:runs},(_,i)=>{
    const rows=log.filter(row=>row.name.startsWith((i+1)+"/"));
    const solves=rows.flatMap(row=>row.membrane);
    if(!args.exact)assert.ok(solves.length<=options.outlineCacheSize,"Unexpected repeated membrane solves");
    return {run:i+1,draw:stats(rows.flatMap(row=>row.draws)),membrane:stats(solves),
      sheetBytes:solves.reduce((sum,s)=>sum+s.width*s.height*16,0)};
  });
  if(args.out)writeFileSync(join(args.out,demo+".json"),JSON.stringify(log,null,2)+"\n");
  report.demos[demo]={backend,options,totals,phases};
}

(async()=>{
  if(args.out)mkdirSync(args.out);
  const b=await chromium.launch({channel:args.channel,headless:true,args:["--mute-audio"]});
  try {
    report.browser=b.version();
    for(const demo of ["slider","segmented"])await measure(b,demo);
    assert.deepEqual(report.errors,[]);
    assert.deepEqual(hashes(),report.sha256,"Sources changed while measuring");
    const json=JSON.stringify(report,null,2);
    if(args.out)writeFileSync(join(args.out,"report.json"),json+"\n");
    console.log(json);
  } finally {await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
