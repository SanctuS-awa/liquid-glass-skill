// Offline analytic checks of the actual browser solver. See references/contour.md.
"use strict";
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {createHash, randomInt} = require("node:crypto");
const {parseArgs} = require("node:util");
const {chromium} = require("playwright");

async function main() {
  const {values} = parseArgs({options:{
    channel:{type:"string",default:"chrome"}, seed:{type:"string"},
    source:{type:"string"}, timing:{type:"boolean"}
  }});
  const source = readFileSync(values.source || join(__dirname,"../assets/webgl2/contour.js"));
  const sha256 = createHash("sha256").update(source).digest("hex");
  const seed = values.seed===undefined ? randomInt(2**32) : Number(values.seed);
  if (!Number.isInteger(seed) || seed<0 || seed>=2**32) throw Error("--seed 需要无符号 32 位整数");
  const browser = await chromium.launch({channel:values.channel,headless:true});
  try {
    const page = await browser.newPage({offline:true});
    await page.addScriptTag({content:source.toString("utf8")});
    const result = await page.evaluate(check,{seed,timing:values.timing});
    console.log(JSON.stringify({channel:values.channel,version:browser.version(),seed,sha256,...result},null,2));
    if (result.failures.length) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

function check({seed,timing}) {
  const {build,membrane} = GlassContour;
  const cases = {}, failures = [], medianMs = {};
  const random = () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0)/2**32;
  const circle = (x,y,r) => [
    "M",x-r,y,"a",r,r,0,1,0,2*r,0,"a",r,r,0,1,0,-2*r,0,"Z"
  ].join(" ");
  const square = "M0 0H1000V1000H0Z ";
  const perforated = square+circle(516,500,12);
  const separated = "M0 0H501V1000H0Z M507 0H1000V1000H507Z";
  function record(name,ok,details) {
    if (!ok) failures.push(name);
    cases[name] = {ok,...details};
  }
  function solve(field,resolution) {
    const [,,w,h] = field.bounds, s = Math.min(w,h);
    return membrane(w/s,h/s,0,field,resolution);
  }
  function at(g,x,y) {
    const i = (g.width>>1)+Math.round(x/g.dx), j = (g.height>>1)+Math.round(y/g.dy);
    return g.data[4*(j*g.width+i)];
  }
  function inspect(name,g,ok,extra) {
    const ratio = g.correction/g.tolerance;
    record(name,ok && ratio<=1 && g.data.every(Number.isFinite),{
      cells:[g.width-3,g.height-3],iterations:g.iterations,ratio,...extra
    });
  }

  // Closed-form Poisson solutions. Exclude the interpolation ghost layer.
  function analytic(name,g,a,b,hole=0) {
    const C = 2/(1/a**2+1/b**2), B = hole ? (a*a-hole*hole)/Math.log(a/hole) : 0;
    const margin = 2*Math.max(g.dx,g.dy);
    let count=0, du=0, dg=0, uu=0, gg=0;
    for (let j=1; j<g.height-1; j++) for (let i=1; i<g.width-1; i++) {
      const x=(i-(g.width>>1))*g.dx, y=(j-(g.height>>1))*g.dy;
      const r=Math.hypot(x,y), d=1-(x/a)**2-(y/b)**2;
      if (Math.hypot(x/(a-margin),y/(b-margin))>=1 || (hole && r<hole+margin)) continue;
      const u=hole ? a*a-r*r+B*Math.log(r/a) : C*d;
      const gx=hole ? (B/(r*r)-2)*x : -2*C*x/(a*a);
      const gy=hole ? (B/(r*r)-2)*y : -2*C*y/(b*b);
      const k=4*(j*g.width+i);
      du+=(g.data[k]-u)**2;
      dg+=(g.data[k+1]-gx)**2+(g.data[k+2]-gy)**2;
      uu+=u*u; gg+=gx*gx+gy*gy; count++;
    }
    const relativeU=Math.sqrt(du/uu), relativeG=Math.sqrt(dg/gg);
    inspect(name,g,count>100 && relativeU<.02 && relativeG<.05,{count,relativeU,relativeG});
    return relativeU;
  }
  const errors = [32,64,128].map(n => analytic("disk-"+n,membrane(1,1,.5,null,n),.5,.5));
  record("disk-refinement",errors[2]<errors[1] && errors[1]<errors[0],{errors});
  const aspect = 1.5+random();
  for (const ratio of [aspect,1/aspect]) {
    const g=solve(build(circle(500,500,500),ratio));
    analytic("ellipse-"+(ratio>1?"wide":"tall"),g,Math.max(1,ratio)/2,Math.max(1,1/ratio)/2);
  }
  for (const [x,y,r] of [[500,500,500],[412,596,340]]) {
    const field=build(circle(x,y,r)+circle(x,y,.4*r),1);
    const expected=[x/1000-.5,y/1000-.5,r/500,r/500];
    const maxError=Math.max(...expected.map((v,i)=>Math.abs(v-field.bounds[i])));
    record("bounds-"+r,maxError<=2/320,{maxError});
    const {width,height,frameWidth,frameHeight,distances}=field;
    let largest=0, wrongSign=0;
    for (let j=0; j<height; j+=7) for (let i=0; i<width; i+=7) {
      const a=((i+.5)/width-.5)*frameWidth-expected[0];
      const b=((j+.5)/height-.5)*frameHeight-expected[1];
      const radial=Math.hypot(a,b), d=Math.min(r/1000-radial,radial-.4*r/1000);
      const value=distances[j*width+i];
      largest=Math.max(largest,Math.abs(value-d));
      if (Math.abs(d)>1/320 && d*value<=0) wrongSign++;
    }
    record("distance-"+r,largest<=2/320 && !wrongSign,{largest,wrongSign});
    analytic("annulus-"+r,solve(field),.5,.5,.2);
  }

  // A disk inside a domain gives a lower bound. A strip containing it gives
  // an upper bound. Neither depends on the solver's own convergence flag.
  const neck=solve(build("M0 0H375V437.5H625V0H1000V1000H625V562.5H375V1000H0Z",2));
  const middle=at(neck,0,0), left=at(neck,-.625,0), right=at(neck,.625,0);
  inspect("neck",neck,middle>=.06**2 && middle<left && left>=.37**2 &&
    Math.abs(left-right)<.001,{middle,left,right});

  const radii=[8,9,10,11,13,14];
  for (const radius of [12,radii[Math.floor(radii.length*random())]]) {
    const path=radius===12 ? perforated : square+circle(516,500,radius);
    const g=solve(build(path,1));
    // The inscribed disk is centred on the hole. Allow one texel outward
    // uncertainty on its radius and stay clear of both annulus boundaries.
    const outer=.48, inner=radius/1000+1/320, B=(outer**2-inner**2)/Math.log(outer/inner);
    let minSlack=Infinity,peak=0;
    for (let j=1; j<g.height-1; j++) for (let i=1; i<g.width-1; i++) {
      const r=Math.hypot((i-(g.width>>1))*g.dx-.016,(j-(g.height>>1))*g.dy);
      if (r<inner+2*g.dx || r>outer) continue;
      const u=g.data[4*(j*g.width+i)], lower=outer**2-r*r+B*Math.log(r/outer);
      minSlack=Math.min(minSlack,u-lower);
      peak=Math.max(peak,u);
    }
    // The enclosing annulus supplies a separate upper bound at (0,0).
    const R=Math.hypot(.516,.5), a=radius/1000-1/320, d=.016;
    const upper=R*R-d*d+(R*R-a*a)*Math.log(d/R)/Math.log(R/a);
    const center=at(g,0,0);
    inspect("eccentric-"+radius,g,minSlack>=-.002 && peak<=.5 &&
      center>0 && center<=upper+.002,{minSlack,peak,center,upper,radius});
  }
  for (const [name,path] of [["gap",separated],["gap-rotated","M0 0H1000V501H0Z M0 507H1000V1000H0Z"]]) {
    const g=solve(build(path,1));
    let peak=0;
    for (let k=0; k<g.data.length; k+=4) peak=Math.max(peak,g.data[k]);
    inspect(name,g,peak>=.24**2 && peak<=(.501+1/320)**2/2,{peak});
  }

  // Separation of variables on a rectangle of length L and unit height.
  // Evaluate the odd cosine series at the centre of the short axis.
  function strip(L,d) {
    let u=.5;
    for (let m=1; m<81; m+=2) {
      const k=m*Math.PI;
      u-=16*Math.sin(k/2)*(Math.exp(-k*d)+Math.exp(-k*(L-d)))/((1+Math.exp(-k*L))*k**3);
    }
    return u;
  }
  for (const L of [20,32]) for (const vertical of [false,true]) {
    const g=vertical ? membrane(1,L,0) : membrane(L,1,0);
    const step=vertical ? g.dy : g.dx;
    let maxError=0;
    for (const distance of [.25,.5,1,2,L/2]) {
      const d=step*Math.round(distance/step), x=L/2-d;
      const value=vertical ? at(g,0,x) : at(g,x,0);
      maxError=Math.max(maxError,Math.abs(value-strip(L,d)));
    }
    inspect("strip-"+L+(vertical?"y":"x"),g,maxError<.002,{maxError});
  }

  for (const [name,run] of [
    ["cancelled",()=>build(square+square,1)],
    ["line",()=>build("M0 0L1000 1000",1)],
    ["empty-grid",()=>solve(build("M0 0H8V1000H0Z M992 0H1000V1000H992Z",1),8)]
  ]) {
    let message="";
    try { run(); } catch (error) { message=error.message; }
    record(name,/填充区域|有效轮廓/.test(message),{message});
  }
  if (timing) {
    for (const [name,path] of [["annulus",circle(500,500,500)+circle(500,500,200)],
                              ["eccentric",perforated],["gap",separated],["strip",null]]) {
      const raster=[], solver=[];
      for (let n=0; n<9; n++) {
        const a=performance.now(), field=path && build(path,1), b=performance.now();
        if (field) solve(field); else membrane(32,1,0);
        const c=performance.now();
        if (n>=2) { raster.push(b-a); solver.push(c-b); }
      }
      const median = list=>+list.sort((a,b)=>a-b)[3].toFixed(2);
      medianMs[name]={build:median(raster),solve:median(solver)};
    }
  }
  return {cases,failures,medianMs};
}

main().catch(error=>{ console.error(error); process.exitCode=1; });
