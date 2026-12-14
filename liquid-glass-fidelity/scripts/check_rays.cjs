// Offline WebGL 2 transform feedback. See references/rays.md for the oracle.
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
  const files = ["contour.js","optics.js"].map(name => join(__dirname,"../assets/webgl2",name));
  const hashes = {};
  const contents = [...files,__filename].map(file => {
    const data = readFileSync(file);
    hashes[basename(file)] = createHash("sha256").update(data).digest("hex");
    return data.toString("utf8");
  });
  const seed = values.seed===undefined ? randomInt(2**32) : Number(values.seed);
  if (!Number.isInteger(seed) || seed<0 || seed>=2**32) throw Error("--seed 需要无符号 32 位整数");
  if (!["none","swap","contact","energy"].includes(values.fault)) throw Error("--fault 可选 swap、contact、energy");
  const browser = await chromium.launch({channel:values.channel,headless:true});
  try {
    const page = await browser.newPage({offline:true});
    for (const content of contents.slice(0,2)) await page.addScriptTag({content});
    const result = await page.evaluate(measure,{seed,fault:values.fault});
    console.log(JSON.stringify({browser:browser.version(),hashes,seed,fault:values.fault,...result},null,2));
    if (!result.pass) process.exitCode=1;
  } catch (error) {
    console.error(JSON.stringify({seed,hashes}));
    throw error;
  } finally {
    await browser.close();
  }
}

function measure({seed,fault,bridge=false}) {
  const cross=bridge?[]:undefined;
  const {material,vertexSource} = GlassOptics;
  const eps = 2**-23, tolerance = 256*eps, uncertainty = 64*eps;
  const random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) throw Error("需要 WebGL 2");
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const device = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const program = gl.createProgram();
  const stub = "#version 300 es\nprecision highp float;out vec4 c;void main(){c=vec4(0.);}";
  for (const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,stub]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  // Fault controls change feedback wiring or host input only. No shader rewrite.
  const fields = ["surfaceNormal","transmittedUV","returnUV","mirrorUV","offset",
    "pathLength",fault==="energy" ? "visibleLight" : "backReflectance","depth"];
  if (fault==="swap") [fields[1],fields[2]] = [fields[2],fields[1]];
  if(bridge)fields.push("touch");
  const stride = bridge?16:14;
  gl.transformFeedbackVaryings(program,fields,gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.RASTERIZER_DISCARD);
  const u = name => gl.getUniformLocation(program,name);
  const feedback = gl.TRANSFORM_FEEDBACK_BUFFER;
  gl.bindBufferBase(feedback,0,gl.createBuffer());
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  for (const [slot,name] of ["sheet","contour"].entries()) {
    gl.uniform1i(u(name),slot);
    gl.activeTexture(gl.TEXTURE0+slot);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    for (const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D,filter,gl.NEAREST);
  }
  gl.uniform2f(u("light"),1,0);
  const identity = [1,0,0,0,1,0,0,0,1];
  const affine = [1+random()*.4,.2+random()*.3,0,-.36,.7+random()*.5,0,.5+random(),-.3,1];
  const reports = [], errors = {}, failures = {};
  let location, firstFailure, worst, samples=0;
  function verify(name,actual,expected,limit=tolerance) {
    const error = Math.abs(actual-expected);
    if (!Number.isFinite(error+limit)) throw Error("非有限结果 "+name);
    errors[name] = Math.max(errors[name]||0,error);
    const ratio = limit ? error/limit : 0;
    if (!worst || ratio>worst.ratio) worst = {...location,name,error,limit,ratio};
    if (error>limit) {
      failures[name] = (failures[name]||0)+1;
      firstFailure ??= {...location,name,actual,expected,error,limit};
    }
  }

  // Fresnel power using angle sums/differences instead of the shader's
  // cosine ratios. s is the sine of the exit angle before saturation.
  function fresnel(s,index) {
    if (index===1) return 0;
    if (s>=1) return 1;
    if (s<=0) return ((index-1)/(index+1))**2;
    const inside = Math.asin(s/index), outside = Math.asin(s);
    const a = inside-outside, b = inside+outside;
    return .5*((Math.sin(a)/Math.sin(b))**2 + (Math.tan(a)/Math.tan(b))**2);
  }
  function run(name,w,radius,index,path,hole,extra={}) {
    const thickness=extra.thickness??material.thickness;
    gl.uniform1f(u("thickness"),thickness);
    const field = path ? GlassContour.build(path,1) : null;
    const {width,height,data,dx,dy} = GlassContour.membrane(w,1,radius,field);
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,width,height,0,gl.RGBA,gl.FLOAT,data);
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,field?.width??1,field?.height??1,0,gl.RED,gl.FLOAT,
      field?.distances??new Float32Array(1));
    gl.uniform1i(u("custom"),Boolean(path));
    gl.uniform1f(u("fieldScale"),1);
    gl.uniform4f(u("fieldFromBox"),.5,.5,.5,.5);
    gl.uniform1f(u("radius"),radius);
    const angle = extra.angle??(random()-.5)*Math.PI;
    const c = Math.cos(angle), s = Math.sin(angle);
    gl.uniformMatrix2fv(u("turn"),false,[c,s,-s,c]);
    const finger = extra.finger??[.14+.17*random(),-.11-.14*random()];
    const positions = [], nodes = [];
    // Use exactly representable node coordinates. For the 3:1 shape, step
    // by three columns to keep the normalized texture coordinate dyadic.
    for (let j=1;j<height-1;j++) for (let i=1;i<width-1;i+=w) {
      const k=4*(j*width+i), potential=data[k];
      if (potential<=0) continue;
      const x=(i-1)*dx-w/2, y=(j-1)*dy-.5;
      if (name==="disk") {
        location = {shape:name,x,y,mode:"geometry"};
        verify("diskPotential",potential,.25-x*x-y*y,2*dx*dx);
        verify("diskGradient",Math.hypot(data[k+1]+2*x,data[k+2]+2*y),0,2*dx);
      }
      positions.push(.5+x/(w+1),.5+y/2);
      nodes.push({x:c*x-s*y,y:s*x+c*y,potential,k,
        gx:c*data[k+1]-s*data[k+2],gy:s*data[k+1]+c*data[k+2]});
    }
    if (hole) positions.push(.5+hole[0]/2,.5+hole[1]/2);
    if (nodes.length<1000) throw Error("有效内部节点过少 "+name);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(positions),gl.STATIC_DRAW);
    gl.bufferData(feedback,positions.length/2*stride*4,gl.STREAM_READ);
    const stats = {name,angle,finger,index,path,thickness,nodes:nodes.length,tir:0,criticalBand:0,
      minEnergy:1,maxEnergy:0,maxTravel:[0,0,0],boundary:[]};
    const arm = Math.hypot(w,1)/2;
    // Differentiate the scalar height numerically. The world-space contact
    // slope is applied after rotation, independently of the GPU's local tilt.
    function geometry(node,p,sag,touch) {
      const {x,y,potential:v,gx,gy} = node;
      const tilt = touch ? sag*p/(arm*Math.max(arm,Math.hypot(...finger))) : 0;
      const tx=finger[0]*tilt, ty=finger[1]*tilt;
      const base = Math.max(thickness-sag,arm*Math.hypot(tx,ty));
      const rise = q => sag*(Math.sqrt(1+p)/(1+sag/thickness*(.5/Math.sqrt(q)-1))-2*p*q);
      const delta=v/8192, derivative=(rise(v+delta)-rise(v-delta))/(2*delta);
      const sx=tx-derivative*gx, sy=ty-derivative*gy, length=Math.hypot(sx,sy,1);
      return {h:base-x*tx-y*ty+rise(v),nx:sx/length,ny:sy/length,nz:1/length,
        theta:Math.atan(Math.hypot(sx,sy)),tx,ty};
    }
    let centered,original,mapped;
    function capture(mode,{p=1,touch=true,ior=index,strength=1,sag=material.sag,
      m=identity,scale=1,one}={}) {
      const useTouch = touch && fault!=="contact";
      gl.uniform4f(u("shape"),(3-w/2)*scale,1.5*scale,w*scale,scale);
      const pointer = mode==="centered" ? [0,0] : finger;
      gl.uniform4f(u("contact"),(3+pointer[0])*scale,(2+pointer[1])*scale,1,useTouch?p:0);
      gl.uniform4f(u("viewport"),0,0,8*scale,6*scale);
      gl.uniform2f(u("sceneSize"),8*scale,6*scale);
      gl.uniformMatrix3fv(u("sceneFromStage"),false,m.map((v,i) => i===6||i===7 ? v*scale : v));
      for (const [key,value] of Object.entries({pressure:p,ior,strength,sag})) gl.uniform1f(u(key),value);
      const count = one===undefined ? positions.length/2 : 1;
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS,one??0,count);
      gl.endTransformFeedback();
      const out = new Float32Array(count*stride);
      gl.getBufferSubData(feedback,0,out);
      if (gl.isContextLost() || gl.getError()!==gl.NO_ERROR || !out.every(Number.isFinite))
        throw Error("变换反馈失败 "+name+" "+mode);
      if (mode==="centered") centered=out;
      if (mode==="touch") original=out;
      if (mode==="affine") mapped=out;
      if (hole && one===undefined && !(out[nodes.length*stride+13]<0)) throw Error("孔中心被误判为玻璃");
      for (let i=0;i<(one===undefined?nodes.length:1);i++) {
        samples++;
        const id=one??i, a=nodes[id], k=i*stride;
        location = {shape:name,mode,id,x:a.x,y:a.y,ior};
        const {nx,ny,nz,h,theta,tx,ty} = geometry(a,p,sag,touch && mode!=="centered");
        verify("normal",Math.hypot(out[k]-nx,out[k+1]-ny,out[k+2]-nz),0);
        verify("inside",Number(out[k+13]>0),1,0);
        if (mode==="touch") {
          const lx=out[k]/out[k+2], ly=out[k+1]/out[k+2];
          const ox=centered[k]/centered[k+2], oy=centered[k+1]/centered[k+2];
          verify("tilt",Math.hypot(lx-ox-tx,ly-oy-ty)/Math.max(1,Math.hypot(lx,ly),Math.hypot(ox,oy)),0);
        }
        const beta = ior===1 ? 0 : theta-Math.asin(Math.sin(theta)/ior);
        const exit = ior*Math.sin(beta), f=.5/Math.sqrt(1+p);
        const slab = h*Math.tan(beta), length=h/Math.cos(beta);
        const projection = v => 2*f*Math.tan(.5*Math.asin(Math.max(0,Math.min(1,v))));
        const angular = projection(exit);
        const energy = fresnel(exit,ior), measured=out[k+12];
        const bounds = [exit-uncertainty,exit+uncertainty];
        const allowance = Math.max(...bounds.map(v => Math.abs(projection(v)-angular)));
        const energyAllowance = Math.max(...bounds.map(v => Math.abs(fresnel(v,ior)-energy)));
        // Use dyadic solver nodes, not interpolated display pixels. A native
        // backend gets the local potential, never WebGL normals or colours.
        if(bridge&&(id%32===0||one!==undefined)){
          const j=a.k/4,localX=(j%width-1)*dx-w/2,localY=(Math.floor(j/width)-1)*dy-.5;
          const x=(3+pointer[0])*scale,y=(2+pointer[1])*scale;
          const input=[a.potential,data[a.k+1],data[a.k+2],sag,
            localX,localY,w,1,3*scale,2*scale,scale,c,
            s,x,y,useTouch?p:0,p,thickness,ior,strength,
            m[0],m[3],m[6]*scale,8*scale,m[1],m[4],m[7]*scale,6*scale];
          const target=[...out.subarray(k,k+3),out[k+11],...out.subarray(k+3,k+11),
            measured,exit,out[k+14],out[k+15]];
          cross.push({shape:name,mode,id,input,target,offsetExtra:strength*allowance,energyAllowance});
        }
        verify("pathLength",out[k+11],length);
        verify("energyRange",Math.max(0,-measured,measured-1),0,0);
        verify("fresnel",measured,energy,tolerance+energyAllowance);
        stats.minEnergy=Math.min(stats.minEnergy,measured);
        stats.maxEnergy=Math.max(stats.maxEnergy,measured);
        if (exit>1+uncertainty) {
          stats.tir++;
          verify("totalReflection",measured,1,0);
        } else if (exit>=1-uncertainty) stats.criticalBand++;
        if (one!==undefined) stats.boundary.push({id,ior,exit,measured,energy,energyAllowance});
        const horizontal=Math.hypot(nx,ny)||1, ux=nx/horizontal, uy=ny/horizontal;
        const travel = [-strength*(slab+angular),-strength*(3*slab+angular),
          2*(h+f)*Math.tan(Math.min(theta,Math.PI/2-theta))];
        const x=3+a.x, y=2+a.y;
        for (let ray=0;ray<3;ray++) {
          const dx=x+ux*travel[ray], dy=y+uy*travel[ray], base=k+3+ray*2;
          if (m===identity) stats.maxTravel[ray]=Math.max(stats.maxTravel[ray],Math.hypot(out[base]*8-x,out[base+1]*6-y));
          for (let axis=0;axis<2;axis++) {
            const dim=axis?6:8, predicted=(m[axis]*dx+m[axis+3]*dy+m[axis+6])/dim;
            const scaleUV=Math.abs(m[axis]*ux+m[axis+3]*uy)/dim;
            const actual=out[base+axis];
            verify(["directUV","returnUV","mirrorUV"][ray],actual,predicted,
              tolerance+(ray===2 ? 0 : strength*scaleUV*allowance));
            if (mode==="affine") verify("affine",actual,
              (m[axis]*original[base]*8+m[axis+3]*original[base+1]*6+m[axis+6])/dim);
            if (mode==="scale4") verify("scale4",actual,mapped[base+axis]);
            if (mode==="zero" || mode==="unity" || mode==="flat") {
              const baseUV=(m[axis]*x+m[axis+3]*y+m[axis+6])/dim;
              if (ray===2 && mode!=="flat") verify("retainedMirror",actual,mapped[base+axis]);
              else verify(mode,actual,baseUV);
            }
          }
        }
        verify("offset",Math.hypot(out[k+9]-travel[0]*ux,out[k+10]-travel[0]*uy),0,
          tolerance+strength*allowance);
        if (m===identity && strength===1) {
          const d=Math.hypot(out[k+3]*8-x,out[k+4]*6-y);
          const measuredSlab=Math.hypot((out[k+5]-out[k+3])*8,(out[k+6]-out[k+4])*6)/2;
          verify("slab",measuredSlab,slab);
          const inverted=Math.sin(2*Math.atan((d-measuredSlab)/(2*f)));
          verify("snell",inverted,Math.min(exit,1));
        }
      }
    }
    capture("rest",{p:0,touch:false});
    capture("held",{touch:false});
    capture("centered");
    capture("touch");
    capture("affine",{m:affine});
    capture("scale4",{m:affine,scale:4});
    capture("unity",{m:affine,ior:1});
    capture("zero",{m:affine,strength:0});
    capture("flat",{m:affine,sag:0});
    capture("partial",{m:affine,p:.5,strength:1.5,sag:.2});
    // Choose a steep vertex and solve for the refractive index at which
    // the exit sine would cross one. Probe both sides and the boundary.
    for (let id=0;id<nodes.length;id++) {
      const {theta} = geometry(nodes[id],1,material.sag,true);
      const a=Math.sin(theta), b=Math.cos(theta);
      const n = v => Math.hypot(a,b+v/a);
      if (!(n(1)>1.45 && n(1)<1.95)) continue;
      for (const diff of [-1/8192,0,1/8192]) capture("critical",{one:id,ior:n(1+diff)});
      break;
    }
    if (!stats.tir || !stats.criticalBand || !stats.maxTravel.every(x=>x>0) || stats.boundary.length!==3)
      throw Error("缺少全反射、临界角或三路非零位移样本 "+name);
    reports.push(stats);
  }
  run("disk",1,.5,material.ior);
  run("capsule",3,.5,2);
  const x=(8+Math.floor(random()*14))/64, y=(34+Math.floor(random()*8))/64;
  const path="M0 0H1000V1000H0Z M"+x*1000+" "+y*1000+"h250v250h-250Z";
  run("hole",1,0,1.5+.44*random(),path,[x-.375,y-.375]);
  if(bridge){
    // A captured pointer may leave the shape. The first case saturates the
    // lever and raises the supporting plane. The second keeps its base flat.
    run("thin",3,.5,1.83,null,null,{thickness:.2,angle:2.54,finger:[1.9,-.9]});
    run("thick",1,.5,1.66,null,null,{thickness:.8,angle:-2.23,finger:[-.28,.17]});
  }
  return {device,tolerance,uncertainty,affine,samples,reports,errors,worst,failures,firstFailure,cross,
    pass:!firstFailure};
}

module.exports={measure};
if(require.main===module)main().catch(error => { console.error(error); process.exitCode=1; });
