// Deterministic samples of a motion path, not display timings. See references/temporal.md.
"use strict";
const {readFileSync}=require("node:fs");
const {basename,join}=require("node:path");
const {createHash}=require("node:crypto");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");

async function main() {
  const {values}=parseArgs({options:{
    channel:{type:"string",default:"chrome"},mesh:{type:"string",default:"full"},
    fault:{type:"string",default:"none"}
  }});
  if(!["none","delay","snap","stale"].includes(values.fault)) throw Error("--fault delay | snap | stale");
  if(!["full","compact"].includes(values.mesh)) throw Error("--mesh full | compact");
  const files=["contour.js","optics.js","renderer.js"].map(name=>join(__dirname,"../assets/webgl2",name));
  const hashes={};
  const sources=[...files,__filename].map(file=>{
    const bytes=readFileSync(file);
    hashes[basename(file)]=createHash("sha256").update(bytes).digest("hex");
    return bytes.toString("utf8");
  });
  const browser=await chromium.launch({channel:values.channel,headless:true});
  try {
    const page=await browser.newPage({offline:true});
    for(const content of sources.slice(0,files.length)) await page.addScriptTag({content});
    const result=await page.evaluate(measure,values);
    console.log(JSON.stringify({browser:browser.version(),hashes,...values,...result},null,2));
    if(!result.pass) process.exitCode=1;
  } finally { await browser.close(); }
}

async function measure({mesh,fault}) {
  const tau=2*Math.PI,frames=32,failures=[];
  const check=(ok,name)=>{ if(!ok) failures.push(name); };
  const series=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
  const lin=series(256,i=>i<=10 ? i/255/12.92 : ((i/255+.055)/1.055)**2.4);
  const enc=x=>Math.round(255*(1.055*x**(1/2.4)-.055)); // source >= .14 linear
  const wave=phase=>.42+.28*Math.cos(tau*phase);
  const same=(a,b)=>a.every((v,i)=>v===b[i]);
  const worst=values=>{
    const value=Math.max(...values);
    return {value,frame:values.indexOf(value)};
  };
  // Leave the drawing buffer untouched for a complete animation callback.
  const idle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const time=t=>fault==="delay" && t===13 ? t-1 : t;
  const out=document.createElement("canvas"),source=document.createElement("canvas");
  out.width=out.height=128;
  source.width=1024; source.height=192;
  const ctx=source.getContext("2d"), image=ctx.createImageData(source.width,source.height);
  const renderer=createGlassRenderer(out), gl=out.getContext("webgl2");
  const ext=gl.getExtension("WEBGL_debug_renderer_info");
  const device=gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const shape={x:16,y:16,width:96,height:96,radius:48};
  const scroll=(x,y=0,k=1)=>[k,0,0,0,1,0,512-64*k+x,32+y,1];
  function upload(ink,commit=true) {
    let i=0;
    for(let y=-95.5;y<96;y++) for(let x=-511.5;x<512;x++) {
      const [r,g,b]=ink(x,y);
      image.data[i++]=enc(r); image.data[i++]=enc(g); image.data[i++]=enc(b); image.data[i++]=255;
    }
    ctx.putImageData(image,0,0);
    if(commit) renderer.setBackdrop(source);
  }
  // The same fixed, fully covered 64x64 patch in every frame. Stage y increases down.
  const pixel=(x,y)=>4*(x+64*(63-y));
  function read(matrix,prefs={},obj=shape) {
    renderer.draw([obj],prefs,[0,0,128,128],matrix,{mesh});
    const rgba=new Uint8Array(64*64*4);
    gl.readPixels(32,32,64,64,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR) throw Error("WebGL 2 readback failed");
    for(let i=3;i<rgba.length;i+=4) if(rgba[i]!==255) throw Error("Incomplete patch");
    return rgba;
  }

  // Integrate a moving, unit-cell source over one screen pixel. This reference
  // uses neither GPU derivatives nor the shader's sample locations.
  function integrate(start,width,frequency,phase) {
    let sum=0;
    for(let i=Math.floor(start);i<start+width;i++) {
      const area=Math.min(i+1,start+width)-Math.max(i,start);
      sum+=area*wave((i+.5)*frequency+phase);
    }
    return sum/width;
  }
  function flatMotion() {
    const bands=[
      {name:"reject",freq:3/8,phase:.113,width:8},
      {name:"transverse",freq:1/4,phase:.091,width:1},
      {name:"pass",freq:1/32,phase:.301,width:8}
    ];
    upload((x,y)=>bands.map(({freq,phase},q)=>wave((q===1 ? y : x)*freq+phase)));
    const flat={variant:"clear",ior:1,sag:0,roughness:0};
    const images=series(frames,t=>read(scroll(time(t)/4,-time(t)/4,8),flat));
    return bands.map(({name,freq,phase,width},q)=>{
      const errors=[],steps=[],angles=[],phaseSteps=[],gain=[];
      const previous=new Float64Array(64*64);
      for(let t=0;t<frames;t++) {
        const shift=(q===1 ? -t : t)/4;
        const target=series(64,i=>integrate((i-32)*width+shift,width,freq,phase));
        let power=0,jump=0,ar=0,ai=0,br=0,bi=0;
        for(let y=0;y<64;y++) for(let x=0;x<64;x++) {
          const i=q===1 ? y : x,k=64*y+x;
          const a=lin[images[t][pixel(x,y)+q]], b=target[i];
          const error=(a-b)/.28;
          power+=error**2;
          if(t) jump+=(error-previous[k])**2;
          previous[k]=error;
          if(q===0) continue;
          const angle=tau*width*freq*(i-31.5), c=Math.cos(angle), s=Math.sin(angle);
          ar+=(a-.42)*c; ai-=(a-.42)*s;
          br+=(b-.42)*c; bi-=(b-.42)*s;
        }
        errors.push(Math.sqrt(power/4096));
        steps.push(Math.sqrt(jump/4096));
        if(q!==0) {
          gain.push(Math.hypot(ar,ai)/Math.hypot(br,bi));
          const error=Math.atan2(ai*br-ar*bi,ar*br+ai*bi);
          const delta=t ? error-angles[t-1] : 0;
          phaseSteps.push(Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta))));
          angles.push(error);
        }
      }
      const error=worst(errors),step=worst(steps);
      const phaseError=angles.length ? worst(angles.map(Math.abs)) : null;
      const phaseStep=angles.length ? worst(phaseSteps) : null, minGain=gain.length ? Math.min(...gain) : null;
      check(error.value<.15 && step.value<.15,name+" moving box");
      if(q!==0) check(phaseError.value<.15 && phaseStep.value<.15 && minGain>.8,name+" moving phase");
      return {name,freq,phase,width,error,step,phaseError,phaseStep,minGain};
    });
  }

  // Project the default material onto the known fundamental of the moving input.
  // Higher harmonics may also contain real shading and exposure responses.
  const stripePhase=.213;
  function stripe(x) {
    const value=wave(x/8+stripePhase);
    return [value,value,value];
  }
  async function curvedMotion() {
    upload(stripe);
    const rays=read(scroll(0),{view:"rays"});
    const images=series(frames,t=>read(scroll(time(t)/4)));
    const cs=series(frames,t=>Math.cos(tau*t/frames)), sn=series(frames,t=>Math.sin(tau*t/frames));
    const jumps=series(frames,()=>0);
    let count=0,power=0,total=0,dot=0,weight=0;
    for(let y=0;y<64;y++) for(let x=0;x<64;x++) {
      const i=pixel(x,y);
      if(rays[i]===0 || rays[i]===255) continue;
      const dx=rays[i+2] ? 96*(rays[i]/255-.5) : 0;
      const expected=tau*((x-31.5+dx)/8+stripePhase);
      let mean=0,second=0,c=0,s=0;
      for(let t=0;t<frames;t++) {
        const sample=lin[images[t][i]];
        mean+=sample; second+=sample*sample;
        c+=sample*cs[t]; s-=sample*sn[t];
      }
      c*=2/frames; s*=2/frames;
      power+=(c*c+s*s)/2;
      total+=second/frames-(mean/frames)**2;
      dot+=c*Math.cos(expected)+s*Math.sin(expected);
      weight+=Math.hypot(c,s);
      count++;
      for(let t=1;t<frames;t++) {
        const step=lin[images[t][i]]-lin[images[t-1][i]];
        jumps[t]+=(step-c*(cs[t]-cs[t-1])+s*(sn[t]-sn[t-1]))**2;
      }
    }
    const rms=Math.sqrt(power/count),fraction=power/total,alignment=dot/weight;
    const step=worst(jumps.map(sum=>Math.sqrt(sum/power)));
    await idle();
    const revisits=[31,7,21,0].map(t=>same(images[t],read(scroll(t/4))));
    const stable=same(rays,read(scroll(31/4),{view:"rays"}));
    check(count>4000 && rms>.01 && fraction>.90 && alignment>.90,"curved signal");
    check(step.value<.15,"curved step");
    check(stable && revisits.every(Boolean),"curved revisits");
    return {count,rms,fraction,alignment,step,stable,revisits};
  }

  async function pressure() {
    const matrix=scroll(0);
    const pose=t=>({...shape,press:fault==="snap" ? Math.round(t/4)/4 : t/16,contact:{x:87,y:51}});
    const sample=t=>[read(matrix,{},pose(t)),read(matrix,{view:"rays"},pose(t))];
    upload(stripe);
    const other=sample(8);
    function wallpaper() {
      upload((x,y)=>[wave((x+y)/24),wave(y/16+.12),wave(x/20+.41)]);
    }
    wallpaper();
    const forward=series(17,sample);
    function changes(q) {
      const channels=q===0 ? 3 : 2;
      function distance(a,b) {
        const start=forward[a][q],end=forward[b][q];
        let sum=0;
        for(let i=0;i<start.length;i+=4) for(let j=0;j<channels;j++) sum+=Math.abs(start[i+j]-end[i+j]);
        return sum/(channels*4096);
      }
      const peak=stride=>worst(series(17,t=>t && !(t%stride) ? distance(t-stride,t) : 0));
      const coarse=peak(2), fine=peak(1), span=distance(0,16), ratio=fine.value/coarse.value;
      check(span>1 && ratio<.80,(q===0 ? "glass" : "rays")+" pressure continuity");
      return {span,coarse,fine,ratio};
    }
    const equal=(a,b)=>same(a[0],b[0]) && same(a[1],b[1]);
    await idle();
    const afterIdle=equal(sample(16),forward[16]);
    const reverseMismatches=series(17,t=>16-t).filter(t=>!equal(sample(t),forward[t]));
    check(afterIdle && !reverseMismatches.length,"pressure revisits");
    const distinct=!same(other[0],forward[8][0]) && same(other[1],forward[8][1]);
    upload(stripe,fault!=="stale");
    const immediate=equal(sample(8),other);
    wallpaper();
    const restored=equal(sample(8),forward[8]);
    check(distinct && immediate && restored,"first frame after backdrop swap");
    return {glass:changes(0),rays:changes(1),afterIdle,reverseMismatches,distinct,immediate,restored};
  }
  try {
    const motion=flatMotion(),curve=await curvedMotion(),press=await pressure();
    return {pass:!failures.length,device,failures,motion,curve,press};
  } finally { renderer.dispose(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
