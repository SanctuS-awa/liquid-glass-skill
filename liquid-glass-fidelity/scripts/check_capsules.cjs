// Compare intermediate, non-anchor shapes with the exact solver. Observe the
// production vertex program with transform feedback; no shader source rewrites.
"use strict";
const {chromium}=require("playwright");
const {parseArgs}=require("node:util");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {createHash}=require("node:crypto");
const {values:args}=parseArgs({options:{channel:{type:"string",default:"chrome"},
  seed:{type:"string",default:"170133"}}});
const seed=Number(args.seed);
if(!Number.isInteger(seed)||seed<0||seed>=2**32)throw Error("Expected a uint32 seed");

function compare(seed) {
  const check=(ok,label)=>{if(!ok)throw Error(label)};
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  const canvas=n=>Object.assign(document.createElement("canvas"),{width:n,height:n});
  const size=320;
  const image=canvas(size),ctx=image.getContext("2d"),raster=ctx.createImageData(size,size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const bright=(x+3*y)%43<16;
    raster.data.set([bright?241:12,(x+y)%251,(y+255-x)&255,255],4*(y*size+x));
  }
  ctx.putImageData(raster,0,0);

  function setup(dynamicCapsules,outlineCacheSize){
    const c=canvas(size),gl=c.getContext("webgl2",{antialias:false,depth:false,stencil:false});
    check(gl,"WebGL 2 unavailable");
    const ext=gl.getExtension("WEBGL_debug_renderer_info");
    const backend=gl.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
    let vertex,light;
    const link=gl.linkProgram.bind(gl);
    gl.linkProgram=p=>{
      if(gl.getAttachedShaders(p).some(shader=>gl.getShaderSource(shader)===GlassOptics.vertexSource)){
        vertex=p;
        gl.transformFeedbackVaryings(p,["surfaceNormal","pathLength","offset","depth","visibleLight"],gl.INTERLEAVED_ATTRIBS);
      } else light=p;
      link(p);
    };
    const vao=gl.createVertexArray(),positions=gl.createBuffer(),feedback=gl.createBuffer();
    const live={},peak={};
    for(const type of ["Texture","Program","Buffer","VertexArray","Framebuffer"]){
      live[type]=new Set();peak[type]=0;
      const create=gl["create"+type].bind(gl),release=gl["delete"+type].bind(gl);
      gl["create"+type]=()=>{
        const item=create();live[type].add(item);peak[type]=Math.max(peak[type],live[type].size);
        return item;
      };
      gl["delete"+type]=item=>{live[type].delete(item);release(item)};
    }
    const r=createGlassRenderer(c,{dynamicCapsules,outlineCacheSize});
    r.setBackdrop(image);
    const ok=()=>check(!gl.isContextLost()&&gl.getError()===gl.NO_ERROR,"WebGL error");
    function draw(shape,prefs={},points){
      r.draw([shape],prefs);
      const pixels=new Uint8Array(size*size*4);
      gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      const uniform=(p,key)=>gl.getUniform(p,gl.getUniformLocation(p,key));
      const anchors=uniform(vertex,"capsule"),aperture=uniform(light,"capsuleSize");
      if(!points){ok();return {pixels,anchors}}
      const output=new Float32Array(points.length/2*8);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,positions);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STREAM_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,feedback);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,output.byteLength,gl.STREAM_READ);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS,0,points.length/2);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,output);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);
      gl.bindVertexArray(null);
      ok();
      return {pixels,anchors,aperture,output};
    }
    function meterError(){
      // One texel at each point of the 16x16 metering lattice, LOD 0.
      // Red flags any outside samples, green checks the included end caps.
      const test=canvas(16),context=test.getContext("2d"),pixels=context.createImageData(16,16);
      let max=0;
      for(const ratio of [1.023,1.148,1.537,1.958,2.348,3.226])for(const vertical of [false,true]){
        let inside=0,ends=0;
        for(let j=0;j<16;j++)for(let i=0;i<16;i++){
          const u=Math.abs((i+.5)/16-.5),v=Math.abs((j+.5)/16-.5);
          const x=(vertical?v:u)*ratio,y=vertical?u:v;
          const cap=x>(ratio-1)/2;
          const valid=!cap||Math.hypot(x-(ratio-1)/2,y)<.5;
          pixels.data.set([valid?255:0,cap?255:0,0,255],4*(i+16*j));
          if(valid){inside++;if(cap)ends++}
        }
        context.putImageData(pixels,0,0);
        r.setBackdrop(test);
        const width=16*(vertical?1:ratio),height=16*(vertical?ratio:1);
        r.draw([{x:0,y:0,width,height,radius:8}],{},[0,0,width,height],[16/width,0,0,0,16/height,0,0,0,1]);
        const bytes=new Uint8Array(4);
        gl.bindFramebuffer(gl.FRAMEBUFFER,[...live.Framebuffer][0]);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        max=Math.max(max,255-bytes[0],Math.abs(bytes[1]-Math.round(255*ends/inside)));
      }
      r.setBackdrop(image);ok();
      return max;
    }
    function finish(){
      r.dispose();r.dispose();
      for(const type in live)check(live[type].size===0,"Live "+type+" after dispose");
      check(peak.Texture<=3+2*outlineCacheSize,"Exceeded outline texture budget");
      gl.deleteBuffer(positions);gl.deleteBuffer(feedback);gl.deleteVertexArray(vao);
      ok();
      return peak;
    }
    return {draw,finish,meterError,backend,peak};
  }

  // At rest and without contact, recover the potential differential in
  // stage axes from the unmodified vertex outputs. Snell gives the interior
  // angle, path length gives height, and the rise law is invertible.
  function gradient(out,i){
    const {ior,thickness,sag}=GlassOptics.material;
    const nz=out[i+2],eta=1/ior,cos=Math.sqrt(1-eta*eta*(1-nz*nz));
    // cos is relative to the surface normal; height uses the stage z axis.
    const rise=out[i+3]*(eta+(cos-eta*nz)*nz)-(thickness-sag),a=sag/thickness;
    const z=a*rise/(sag-(1-a)*rise);
    const k=-z*(a+(1-a)*z)**2/(2*nz*sag*a);
    return [k*out[i],k*out[i+1]];
  }
  const exact=setup(false,4),fast=setup(true,2);
  // Independently validate the inverse at exact, unrotated lattice nodes.
  const solution=GlassContour.membrane(2,1,.5);
  const nodes=[],coords=[];
  for(let y=-32;y<=32;y+=8)for(let x=-96;x<=96;x+=12){
    coords.push(.5+x*solution.dx/3,.5+y*solution.dy/2);
    nodes.push((solution.height-1)/2*solution.width+y*solution.width+(solution.width-1)/2+x);
  }
  const result=exact.draw({x:32,y:96,width:256,height:128,radius:64},{},coords);
  const inverseError=Math.max(...nodes.map((k,i)=>{
    const [x,y]=gradient(result.output,i*8);
    return Math.hypot(x-solution.data[k*4+1],y-solution.data[k*4+2]);
  }));
  check(inverseError<.0001,"Potential gradient reconstruction");
  const measured={depth:0,light:0,gradient:0,centralRay:0,normal:0,ray:0,edgePoints:0,centralPoints:0};
  const histogram=new Uint32Array(256);
  let samples=0,total=0,maximum=0;
  const ratios=[];
  for(let trial=0;trial<20;trial++){
    // Independent points across the whole domain, including nearly round
    // shapes. Never take a node used by the interpolation grid.
    const length=trial<4?1+(trial+random())/64:1+3*(trial-4+random())/16;
    check(!Number.isInteger(16*length),"Unexpected anchor");
    ratios.push(+length.toFixed(8));
    const vertical=trial%2===1,a=vertical?1:length,b=vertical?length:1;
    const span=260/length,width=a*span,height=b*span;
    const shape={x:(size-width)/2,y:(size-height)/2,width,height,radius:span/2,
      rotation:random()*100-50};
    const points=[];
    const add=(x,y)=>points.push(.5+(vertical?y:x)/(1+a),.5+(vertical?x:y)/(1+b));
    // Sample both semicircular ends and both straight sides, just inside
    // the true edge. Avoid estimating a derivative from the exterior.
    for(const depth of [.001,.004,.009,.016])for(let j=0;j<80;j++){
      const side=j%2?1:-1,angle=Math.PI*(random()-.5),r=.5-depth;
      add(side*((length-1)/2+r*Math.cos(angle)),r*Math.sin(angle));
      add((random()-.5)*(length-1),side*r);
    }
    const edge=points.length/2;
    for(let j=0;j<320;j++)add((random()-.5)*length/3,(random()-.5)/3);
    for(const press of [0,1]){
      const s={...shape,press,contact:press?{x:size*.62,y:size*.44,progress:1}:undefined};
      const prefs={variant:press?"clear":"regular"};
      const left=exact.draw(s,prefs,points),right=fast.draw(s,prefs,points);
      check(left.anchors[0]===0&&right.anchors[0]<length&&right.anchors[1]>length,"Anchor selection");
      if(!press)check(Math.hypot(right.aperture[0]-a,right.aperture[1]-b)<1e-5,"Metering an anchor");
      const x=left.output,y=right.output;
      for(let i=0;i<x.length;i+=8){
        measured.depth=Math.max(measured.depth,Math.abs(x[i+6]-y[i+6]));
        measured.light=Math.max(measured.light,Math.abs(x[i+7]-y[i+7]));
        measured.normal=Math.max(measured.normal,Math.hypot(x[i]-y[i],x[i+1]-y[i+1],x[i+2]-y[i+2]));
        const ray=Math.hypot(x[i+4]-y[i+4],x[i+5]-y[i+5]);
        measured.ray=Math.max(measured.ray,ray);
        if(i/8>=edge){
          measured.centralPoints++;measured.centralRay=Math.max(measured.centralRay,ray);
        }else if(!press){
          const l=gradient(x,i),r=gradient(y,i);
          measured.edgePoints++;
          measured.gradient=Math.max(measured.gradient,Math.hypot(l[0]-r[0],l[1]-r[1]));
        }
      }
      for(let i=0;i<left.pixels.length;i+=4){
        check(left.pixels[i+3]===right.pixels[i+3],"Coverage changed");
        if(left.pixels[i+3]!==255)continue;
        for(let k=0;k<3;k++){
          const d=Math.abs(left.pixels[i+k]-right.pixels[i+k]);
          histogram[d]++;samples++;total+=d;maximum=Math.max(maximum,d);
        }
      }
    }
  }
  const meterError=fast.meterError();
  check(meterError<=1,"Unexpected color from outside the physical aperture");
  check(fast.peak.Texture<=5,"Capsule LRU exceeded two fields");
  const limited=setup(true,1);
  function fallback(target,s){
    const a=exact.draw(s),b=target.draw(s);
    check(b.anchors[0]===0&&a.pixels.every((n,i)=>n===b.pixels[i]),"Inexact fallback");
  }
  const base={x:20,y:128,width:251,height:64,radius:32};
  fallback(limited,base);
  fallback(fast,{...base,radius:31.9});
  fallback(fast,{...base,width:261});
  fallback(fast,{...base,path:"M0 0H1000V1000H0Z M250 250H750V750H250Z"});
  const peak={exact:exact.finish(),dynamic:fast.finish(),limited:limited.finish()};
  let n=0;
  const rgb={samples,mean:total/samples,p99:histogram.findIndex(count=>(n+=count)>=samples*.99),maximum};
  const pass=measured.depth===0&&measured.light===0&&measured.gradient<.03&&measured.normal<.03&&
    measured.centralRay<.001&&Number.isFinite(measured.ray)&&samples>0&&rgb.mean<1&&rgb.p99<=5;
  return {pass,backend:fast.backend,ratios,inverseError,meterError,measured,rgb,peak};
}
(async()=>{
  const browser=await chromium.launch({channel:args.channel,headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage({offline:true});
    const hashes={};
    for(const file of ["contour.js","optics.js","renderer.js"]){
      const content=readFileSync(join(__dirname,"../assets/webgl2",file),"utf8");
      hashes[file]=createHash("sha256").update(content).digest("hex");
      await page.addScriptTag({content});
    }
    const result=await page.evaluate(compare,seed);
    console.log(JSON.stringify({seed,browser:browser.version(),hashes,...result},null,2));
    if(!result.pass)process.exitCode=1;
  } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
