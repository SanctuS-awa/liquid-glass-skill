// Offline responsive image uploads and optical consistency. See references/host.md.
"use strict";
const {join}=require("node:path");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");

async function main() {
  const {values:{channel}}=parseArgs({options:{channel:{type:"string",default:"chrome"}}});
  const browser=await chromium.launch({channel,headless:true});
  try {
    const page=await browser.newPage({offline:true,deviceScaleFactor:2});
    for(const name of ["contour","optics","renderer","host"])
      await page.addScriptTag({path:join(__dirname,"../assets/webgl2",name+".js")});
    const report=await page.evaluate(probe);
    console.log(JSON.stringify({channel,version:browser.version(),...report},null,2));
    if(report.failures.length) process.exitCode=1;
  } finally {await browser.close();}
}

async function probe() {
  document.body.innerHTML='<img style="width:272px;height:136px;object-fit:cover"><canvas style="width:272px;height:136px"></canvas>';
  const overlay=document.querySelector("canvas");
  const failures=[],checks={},images=[],bitmaps=[];
  let prefs={},matrix;
  const host=GlassHost.create(overlay,{
    frame({width,height}) {
      const shape={x:width*.13,y:height*.27,width:width*.72,height:height*.5,radius:26,rotation:-6};
      return {position:[.65,.5],passes:[{mesh:"compact",matrix,shapes:[shape],prefs}]};
    },
    onStatus(state,error) {if(error) failures.push(state+": "+error.message);}
  });
  // Sharp detail and a colour ramp exercise both the scattering footprint
  // and the adaptive meter. A constant swatch alone cannot detect wrong LOD.
  function pattern(w,h) {
    const c=document.createElement("canvas");
    c.width=w; c.height=h;
    const ctx=c.getContext("2d"), pixels=ctx.createImageData(w,h);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const n=(y*w+x)*4;
      const v=((x+y*2)%13<5 ? 160:8);
      pixels.data[n]=v+80*x/w; pixels.data[n+1]=v+80*y/h;
      pixels.data[n+2]=205-v; pixels.data[n+3]=255;
    }
    ctx.putImageData(pixels,0,0);
    return c;
  }
  async function decode(c,density) {
    const image=new Image(),url=c.toDataURL();
    image.srcset=url+" "+density+"x";
    image.src=url;
    await image.decode();
    images.push({size:[c.width,c.height],density,natural:[image.naturalWidth,image.naturalHeight]});
    if(Math.abs(image.naturalWidth-c.width/density)>1) failures.push("srcset density ignored");
    return image;
  }
  async function bitmap(image) {
    const result=await createImageBitmap(image);
    bitmaps.push(result);
    return result;
  }
  function read(source) {
    host.setBackdrop(source);
    host.renderNow();
    const gl=overlay.getContext("webgl2");
    const pixels=new Uint8Array(4*overlay.width*overlay.height);
    gl.readPixels(0,0,overlay.width,overlay.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const error=gl.getError();
    if(error || host.status!=="ready") failures.push({error,status:host.status});
    return pixels;
  }
  function compare(name,a,b,limit=0) {
    let count=0,total=0,max=0;
    for(let k=0;k<a.length;k+=4) {
      if(a[k+3]<128 && b[k+3]<128) continue;
      if(a[k]+a[k+1]+a[k+2]>0) count++;
      for(let i=k;i<k+4;i++) {
        const d=Math.abs(a[i]-b[i]);
        total+=d;max=Math.max(d,max);
      }
    }
    const mean=total/(4*count);
    checks[name]={count,mean,max};
    if(count<20000 || !(mean<=limit)) failures.push(name);
  }
  try {
    const large=pattern(960,600), small=pattern(480,300);
    const one=await decode(large,1),two=await decode(large,2);
    const native=await bitmap(two),ref=await bitmap(small);
    if(native.width!==large.width || native.height!==large.height) failures.push("decoded dimensions");
    // The smaller canvas has exactly the same nominal dimensions as the 2x
    // image. A stale allocation would leave three quarters of it untouched.
    // Capture the reference before the transition. Uploading it afterwards
    // could reuse the same broken allocation and mask the regression.
    const smallReference=read(ref);
    const first=read(one),second=read(two),third=read(small);
    compare("one-to-two",first,second);
    compare("two-to-canvas",third,smallReference);
    compare("bitmap",second,read(native));
    prefs={roughness:0};
    compare("meter",read(two),read(native));
    prefs={variant:"clear",roughness:.14};
    compare("scatter",read(two),read(native));
    prefs={};
    // Fractional density may round width and height differently. Give both
    // sources exactly the same UV transform including the off-axis terms.
    const odd=await decode(pattern(721,991),1.5);
    const mapped=await bitmap(odd);
    const m=[1.8,-.16,0,.24,1.5,0,84,330,1];
    matrix=m;
    const physical=read(mapped);
    const scale=[odd.naturalWidth/mapped.width,odd.naturalHeight/mapped.height,1];
    matrix=m.map((v,i)=>v*scale[i%3]);
    compare("fractional",read(odd),physical,.1);
    matrix=undefined;

    // Rasterize an explicitly sized SVG for a predictable fallback when
    // CSS layout and the artwork have different dimensions.
    const svg=document.querySelector("img");
    svg.src="data:image/svg+xml,"+encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">'+
      '<rect width="640" height="400" fill="#124992"/><rect x="255" width="385" height="400" fill="#ee9933"/></svg>');
    await svg.decode();
    const raster=document.createElement("canvas");
    raster.width=640;raster.height=400;
    raster.getContext("2d").drawImage(svg,0,0,640,400);
    const expected=read(raster);
    compare("svg-raster",expected,read(await bitmap(svg)));
  } finally {
    host.dispose();
    for(const b of bitmaps) b.close();
  }
  return {dpr:devicePixelRatio,images,checks,failures};
}
main().catch(error=>{console.error(error);process.exitCode=1;});
