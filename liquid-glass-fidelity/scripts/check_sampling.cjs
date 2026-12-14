// Offline image-space probes via the public renderer. See references/sampling.md.
"use strict";
const {readFileSync} = require("node:fs");
const {join,basename} = require("node:path");
const {createHash,randomInt} = require("node:crypto");
const {parseArgs} = require("node:util");
const {chromium} = require("playwright");

async function main() {
  const {values} = parseArgs({options:{
    channel:{type:"string",default:"chrome"},seed:{type:"string"},fault:{type:"string",default:"none"}
  }});
  const files = ["contour.js","optics.js","renderer.js"].map(name=>join(__dirname,"../assets/webgl2",name));
  const hashes = {};
  const contents = [...files,__filename].map(file=>{
    const bytes = readFileSync(file);
    hashes[basename(file)] = createHash("sha256").update(bytes).digest("hex");
    return bytes.toString("utf8");
  });
  const seed = values.seed===undefined ? randomInt(2**32) : Number(values.seed);
  if (!Number.isInteger(seed) || seed<0 || seed>=2**32) throw Error("--seed 需要无符号 32 位整数");
  if (!["none","shift","isotropic"].includes(values.fault)) throw Error("--fault 可选 shift、isotropic");
  const browser = await chromium.launch({channel:values.channel,headless:true});
  try {
    const page = await browser.newPage({offline:true});
    for (const content of contents.slice(0,files.length)) await page.addScriptTag({content});
    const result = await page.evaluate(measure,{seed,fault:values.fault});
    console.log(JSON.stringify({browser:browser.version(),hashes,seed,fault:values.fault,...result},null,2));
    if (!result.pass) process.exitCode=1;
  } catch (error) {
    console.error(JSON.stringify({seed,hashes}));
    throw error;
  } finally { await browser.close(); }
}

function measure({seed,fault}) {
  let state=seed;
  const random=()=> (state=(Math.imul(1664525,state)+1013904223)>>>0)/2**32;
  const tau=2*Math.PI, failures=[];
  function check(ok,what) { if(!ok) failures.push(what); }
  function canvas(n) {
    const c=document.createElement("canvas");
    c.width=c.height=n;
    return c;
  }
  const out=canvas(128), renderer=createGlassRenderer(out), gl=out.getContext("webgl2");
  const debug=gl.getExtension("WEBGL_debug_renderer_info");
  const device=gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const shape={x:16,y:16,width:96,height:96,radius:18};
  const flat={variant:"clear",sag:0,ior:1,roughness:0};
  const off=(x,y)=>4*((127-y)*128+x); // stage origin top left
  const eq=(a,b)=>a.every((v,i)=>v===b[i]);
  const enc=x=>Math.round(255*(1.055*x**(1/2.4)-.055)); // input >= .14
  const lin=Array.from({length:256},(_,i)=>i<=10 ? i/255/12.92 : ((i/255+.055)/1.055)**2.4);
  // Column-major affine maps stage (64,64) to the centre of a 2*h texture + (tx,ty).
  const map=(h,a=1,b=0,c=0,d=1,tx=0,ty=0)=>[a,b,0,c,d,0,h+tx-64*(a+c),h+ty-64*(b+d),1];
  function read(object,prefs,matrix) {
    renderer.draw([object],prefs,[0,0,128,128],matrix);
    const pixels=new Uint8Array(128*128*4);
    gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR) throw Error("WebGL 2 readback failed");
    return pixels;
  }
  function upload(n) {
    const c=canvas(n), ctx=c.getContext("2d"), img=ctx.createImageData(n,n);
    return fill=>{
      let i=0;
      for(let y=.5;y<n;y++) for(let x=.5;x<n;x++,i+=4) {
        fill(img.data,i,x-n/2,y-n/2);
        img.data[i+3]=255;
      }
      ctx.putImageData(img,0,0);
      renderer.setBackdrop(c);
    };
  }
  const small=upload(256);
  const mono=f=>small((p,i,x,y)=>{p[i]=p[i+1]=p[i+2]=f(x,y);});

  // Quadrature removes blind spots where one phase lands on identical samples.
  function modulation([a,b,c,d]) {
    return [0,1,2].map(channel=>{
      let power=0;
      for(let y=32;y<96;y++) for(let x=32;x<96;x++) {
        const i=off(x,y)+channel;
        const alpha=i-channel+3;
        if(a[alpha]!==255 || b[alpha]!==255 || c[alpha]!==255 || d[alpha]!==255) throw Error("Incomplete grating patch");
        power+=(lin[a[i]]-lin[c[i]])**2+(lin[b[i]]-lin[d[i]])**2;
      }
      return Math.sqrt(power/4096)/.56;
    });
  }
  // Signed correlation on the uncompressed axis also rejects phase or orientation drift.
  function greenPhase([a,b,c,d],angle,phase) {
    const s=Math.cos(angle*tau/360),w=Math.sin(angle*tau/360);
    let dot=0,power=0;
    for(let y=32;y<96;y++) for(let x=32;x<96;x++) {
      const i=off(x,y)+1, f=lin[a[i]]-lin[c[i]], g=lin[d[i]]-lin[b[i]];
      const t=tau*(.25*((y-63.5)*s-(x-63.5)*w)+phase);
      dot+=f*Math.cos(t)+g*Math.sin(t);
      power+=f*f+g*g;
    }
    return power>0 ? dot/Math.sqrt(4096*power) : null;
  }
  function gratings() {
    const put=upload(1024), rows=[];
    const sinc=x=>Math.abs(x)<1e-12 ? 1 : Math.sin(Math.PI*x)/(Math.PI*x);
    for(const angle of [0,90,20+50*random()]) {
      const held=angle!==0 && angle!==90;
      const u=Math.cos(angle*tau/360),v=Math.sin(angle*tau/360);
      const frequencies=held ? [.24+.02*random(),.25,.34+.04*random()] : [.25,.25,.375];
      const phase=held ? random() : .077;
      const tests=[], angles=held ? [angle,-10-30*random()] : [angle];
      for(const roughness of [0,.012]) for(const k of [1,4,8]) for(const stageAngle of k===1 ? [angle] : angles) {
        // Distinct left and right singular vectors expose a transposed filter footprint.
        const s=Math.cos(stageAngle*tau/360),w=Math.sin(stageAngle*tau/360);
        const t=fault==="isotropic" ? k : 1, h=k===1 ? 0 : .5;
        const a=k*u*s+t*v*w, b=k*v*s-t*u*w, c=k*u*w-t*v*s, d=k*v*w+t*u*s;
        tests.push({roughness,k,stageAngle,matrix:map(512,a,b,c,d,h*u,h*v),frames:[]});
      }
      for(let j=0;j<4;j++) {
        const wave=f=>enc(.42+.28*Math.cos(tau*(f+.25*j+phase)));
        put((p,i,x,y)=>{
          const major=x*u+y*v;
          p[i]=wave(major*frequencies[0]);
          p[i+1]=wave((y*u-x*v)*frequencies[1]);
          p[i+2]=wave(major*frequencies[2]);
        });
        for(const row of tests) row.frames.push(read(shape,{...flat,roughness:row.roughness},row.matrix));
      }
      for(const row of tests) {
        const {k,roughness,stageAngle}=row, [red,green,blue]=modulation(row.frames);
        const transverse=green/modulation(tests.find(r=>r.roughness===roughness && r.k===1).frames)[1];
        const alignment=greenPhase(row.frames,stageAngle,phase);
        const s=Math.cos(stageAngle*tau/360),w=Math.sin(stageAngle*tau/360);
        const box=[frequencies[0],frequencies[2]].map(f=>Math.abs(sinc(k*f*s)*sinc(k*f*w)));
        const id=["grating",angle,stageAngle,k,roughness].join("/");
        check(alignment>.95,id+" phase");
        if(k===1 && !roughness) check([red,green,blue].every(a=>Math.abs(a-1)<.05),id+" identity");
        if(k>1) {
          check(red<=.20 && blue<=(k===4 ? .35 : .20),id+" alias");
          check(transverse>=.60 && green>=.55,id+" transverse");
        }
        rows.push({angle,stageAngle,frequencies,phase,k,roughness,box,red,blue,green,transverse,alignment});
      }
    }
    return rows;
  }

  // Decode the public diagnostic only on fully covered, unsaturated pixels.
  const valid=(r,i)=>r[i+3]===255 && r[i]>0 && r[i]<255 && r[i+1]>0 && r[i+1]<255;
  const delta=(r,i,q)=>r[i+2]===0 ? 0 : 96*(r[i+q]/255-.5);
  function edgeStats(samples) {
    if(!samples.length) return {count:0};
    const q=(key,p)=>samples.map(row=>row[key]).sort((a,b)=>a-b)[Math.ceil(p*samples.length)-1];
    return {count:samples.length,p50:q(0,.5),p95:q(0,.95),noRayP50:q(1,.5),reversedP50:q(2,.5)};
  }
  function edges() {
    const rows=[];
    const rest={...shape,radius:48};
    const hold={...rest,press:1}, center={...hold,contact:{x:64,y:64}};
    const tilt={...hold,contact:{x:89,y:52}};
    const cases=[
      ["rest",rest,{}],["hold",hold,{}],["center",center,{}],["tilt",tilt,{}],
      ["clear",rest,{variant:"clear"}],["off",rest,{strength:0}],
      ["plane",tilt,{sag:0}],["matched",tilt,{ior:1}]
    ];
    for(const [kind,theta,offset,matrix] of [
      ["fixed",.63,9,map(128)],
      ["held",1.85+.78*random(),6+5*random(),map(128,-1.15,.34,.25,.92,2.4,-1.7)]
    ]) {
      const nx=Math.cos(theta),ny=Math.sin(theta);
      // Evaluate n · (A(p + ray) + translation - textureCentre) - offset.
      const gx=nx*matrix[0]+ny*matrix[1], gy=nx*matrix[3]+ny*matrix[4];
      const bias=nx*(matrix[6]-128)+ny*(matrix[7]-128)-offset;
      const imageMatrix=matrix.slice();
      if(fault==="shift") { imageMatrix[6]+=7*nx; imageMatrix[7]+=7*ny; }
      function image(sign) {
        mono((x,y)=>enc(.42+sign*.28*Math.max(-1,Math.min(1,(nx*x+ny*y-offset)/1.5))));
        return cases.map(([,obj,prefs])=>read(obj,prefs,imageMatrix));
      }
      const a=image(1),b=image(-1);
      cases.forEach(([name,obj,prefs],index)=>{
        const r=read(obj,{...prefs,view:"rays"},matrix);
        const shiftedRaysEqual=fault==="shift" ? eq(r,read(obj,{...prefs,view:"rays"},imageMatrix)) : undefined;
        if(fault==="shift") check(shiftedRaysEqual,name+" shift ray invariance");
        const id=kind+"/"+name, zero=["off","plane","matched"].includes(name);
        const all=[], central=[], directed=[];
        let skipped=0, maxRay=0, covered=0;
        const contrast=i=>lin[a[index][i]]-lin[b[index][i]];
        for(let y=0;y<128;y++) for(let x=0;x<128;x++) {
          const i=off(x,y);
          if(r[i+3]===255) { covered++; maxRay=Math.max(maxRay,r[i+2]); }
          if(Math.hypot(x-63.5,y-63.5)>42) continue;
          for(const [dx,dy] of [[1,0],[0,1]]) {
            const j=off(x+dx,y+dy), f=contrast(i),g=contrast(j);
            if((f>0)===(g>0)) continue;
            if(!valid(r,i)||!valid(r,j)||Math.abs(f-g)<.03) { skipped++; continue; }
            const t=f/(f-g), px=x+.5+t*dx, py=y+.5+t*dy;
            const ray=q=>(1-t)*delta(r,i,q)+t*delta(r,j,q);
            const dist=gx*px+gy*py+bias, shift=gx*ray(0)+gy*ray(1);
            const sample=[Math.abs(dist+shift),Math.abs(dist),Math.abs(dist-shift)];
            if(Math.abs(shift)>=.5) directed.push(sample);
            all.push(sample);
            if(Math.max(Math.abs(px-64),Math.abs(py-64))<16) central.push(sample);
          }
        }
        const full=edgeStats(all), middle=edgeStats(central), resolved=edgeStats(directed);
        rows.push({id,theta,offset,matrix,covered,maxRay,skipped,full,middle,resolved,shiftedRaysEqual});
        check(covered>6500 && (zero ? maxRay===0 : maxRay>5),id+" displacement");
        check(full.count>=32 && middle.count>=8,id+" crossings");
        for(const [key,s] of Object.entries({full,middle})) {
          check(s.p50<=.6 && s.p95<=1.5,id+" "+key+" registration");
        }
        // Direction is observable only along the line normal. A tangential
        // shift can be arbitrarily large and still produce the same line.
        if(!zero && (kind==="fixed" || name==="rest" || name==="clear")) check(resolved.count>=8,id+" resolved samples");
        if(resolved.count>=8) check(resolved.p50<resolved.noRayP50 && resolved.noRayP50<resolved.reversedP50,id+" direction");
      });
    }
    return rows;
  }

  function roughnessProbe() {
    const matrix=map(128), smooth=[], rough=[];
    for(let j=0;j<4;j++) {
      small((p,i,x)=>{
        const wave=f=>enc(.42+.28*Math.cos(tau*(x*f+.25*j)));
        p[i]=wave(.25); p[i+1]=wave(1/32); p[i+2]=wave(.375);
      });
      smooth.push(read(shape,flat,matrix));
      rough.push(read(shape,{...flat,roughness:.18},matrix));
    }
    const base=modulation(smooth), filtered=modulation(rough);
    const ratios=filtered.map((a,i)=>a/base[i]);
    check(base.every(a=>Math.abs(a-1)<.05) && ratios[0]<.5 && ratios[2]<.5 && ratios[1]>.55,"roughness bands");
    const rays=prefs=>read(shape,{...prefs,view:"rays"},matrix);
    const original=rays({}), still=read(shape,{},matrix);
    const sameRays=eq(original,rays({roughness:.18})) && eq(original,rays({variant:"clear"}));
    const changes=!eq(still,read(shape,{roughness:.18},matrix));
    const restored=eq(still,read(shape,{},matrix));
    check(sameRays && changes && restored,"roughness invariance and recovery");
    return {base,filtered,ratios,sameRays,changes,restored};
  }

  function dark() {
    const phase=random(),theta=.25+.8*random(),matrix=map(128), c=Math.cos(theta),s=Math.sin(theta);
    const expected=(x,y)=>Math.cos(tau*((x*c+y*s)/20+phase));
    const pair=[1,-1].map(sign=>{
      mono((x,y)=>Math.round(26+sign*6*expected(x,y)));
      return ["glass","rays","normals"].map(view=>read(shape,{view},matrix));
    });
    const [[a,r,n],[b,r2,n2]]=pair;
    let dot=0,signal=0,truth=0,count=0;
    for(let y=0;y<128;y++) for(let x=0;x<128;x++) {
      const i=off(x,y);
      if(Math.hypot(x-63.5,y-63.5)>38 || !valid(r,i)) continue;
      const f=a[i]-b[i],g=expected(x-63.5+delta(r,i,0),y-63.5+delta(r,i,1));
      dot+=f*g; signal+=f*f; truth+=g*g; count++;
    }
    const alignment=signal*truth>0 ? dot/Math.sqrt(signal*truth) : null;
    const rms=count>0 ? Math.sqrt(signal/count) : null;
    const sameRays=eq(r,r2),sameNormals=eq(n,n2);
    check(count>4000 && rms>1 && alignment>.65,"dark detail");
    check(sameRays && sameNormals,"dark swap geometry");
    return {theta,phase,count,rms,alignment,sameRays,sameNormals};
  }

  function locality() {
    const ring={...shape,path:"M0 0H1000V1000H0Z M375 375H625V625H375Z"};
    // Source coordinates below are stage-relative at identity scale and offset.
    const patch=(cx,tx=0)=>{
      mono((x,y)=>Math.abs(x+64-cx)<6 && Math.abs(y)<6 ? 220 : 50);
      return read(ring,flat,map(128,1,0,0,1,tx));
    };
    const blank=patch(-200), mask=read(ring,{...flat,view:"rays"},map(128));
    const inside=patch(38), hole=patch(64), outside=patch(8), offstage=patch(166), moved=patch(166,128);
    let count=0;
    const changed=frame=>{
      let sum=0;
      for(let i=0;i<mask.length;i+=4) if(mask[i+3]===255 && Math.abs(frame[i]-blank[i])>4) sum++;
      return sum;
    };
    for(let i=3;i<mask.length;i+=4) if(mask[i]===255) count++;
    const stats={count,inside:changed(inside),hole:changed(hole),outside:changed(outside),offstage:changed(offstage),moved:changed(moved)};
    check(count>7500 && !mask[off(64,64)+3] && !mask[off(8,8)+3],"locality mask");
    check(stats.inside>=120 && stats.hole===0 && stats.outside===0 && stats.offstage===0 && stats.moved===stats.inside,"locality");
    check(eq(inside,moved),"locality registration");
    return stats;
  }

  function artboards() {
    const matrix=map(128),rows=[];
    mono((x,y)=>Math.round(128+86*Math.cos(.24*x+.39*y)));
    for(const [name,loops] of [
      ["ring",[[[0,0],[1000,0],[1000,1000],[0,1000]],[[375,375],[625,375],[625,625],[375,625]]]],
      ["notch",[[[0,0],[800,25],[1000,1000],[400,800],[350,380],[0,850]]]]
    ]) {
      // Scale the SVG viewBox contents inversely to its stage rectangle.
      function frames(k) {
        const xy=pt=>pt.map(a=>500+(a-500)/k).join(" ");
        const path=loops.map(loop=>"M"+loop.map(xy).join("L")+"Z").join(" ");
        const obj={x:64-48*k,y:64-48*k,width:96*k,height:96*k,path,rotation:9,press:1,contact:{x:41,y:37}};
        return [read(obj,{},matrix),read(obj,{view:"rays"},matrix)];
      }
      const [a,r]=frames(1);
      for(const k of [2,4]) {
        const [b,s]=frames(k);
        let union=0,common=0,diff=0,base=0,padded=0,peak=0,peakXY=null;
        for(let i=0;i<r.length;i+=4) {
          if(r[i+3]===255 || s[i+3]===255) union++;
          if(r[i+3]!==255 || s[i+3]!==255) continue;
          common++;
          for(let j=i;j<i+3;j++) diff+=Math.abs(a[j]-b[j]);
          base+=r[i+2]; padded+=s[i+2];
          const change=Math.abs(r[i+2]-s[i+2]);
          if(change>peak) { peak=change; peakXY=[(i/4)%128,127-Math.floor(i/512)]; }
        }
        const iou=common/union, rgbMAE=diff/(3*common), rayRatio=padded/base;
        rows.push({name,k,union,common,iou,rgbMAE,rayRatio,peak,peakXY});
        check(common>5000 && iou>.98 && rgbMAE<3 && Math.abs(rayRatio-1)<.05,name+" artboard "+k);
      }
    }
    return rows;
  }
  try {
    const registration=edges(), frequency=gratings(), coating=roughnessProbe(), detail=dark(), scene=locality();
    const padding=artboards();
    return {pass:!failures.length,device,failures,frequency,registration,coating,detail,scene,padding};
  } finally { renderer.dispose(); }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
