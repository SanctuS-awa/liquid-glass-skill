// Use local synthetic frames only. Exercise the actual adapter from video.md.
"use strict";
const {chromium}=require("playwright");
const {parseArgs}=require("node:util");
const {join}=require("node:path");
const {readFileSync}=require("node:fs");
const {values:{channel}}=parseArgs({options:{channel:{type:"string",default:"chrome"}}});

async function probe() {
  const check=(ok,label)=>{if(!ok)throw Error(label)};
  const canvas=(width,height)=>Object.assign(document.createElement("canvas"),{width,height});
  const tick=()=>new Promise(requestAnimationFrame);
  const wait=async(ok,label)=>{
    const start=performance.now();
    while(!ok()){
      if(errors.length || performance.now()-start>7000)
        throw Error(label+" "+JSON.stringify({time:v.currentTime,ready:v.readyState,error:v.error?.message,
          size:[v.videoWidth,v.videoHeight],status:host.status,callbacks,pending:pending.size,last:frames.at(-1),errors}));
      await tick();
    }
  };
  const width=192,height=128;
  const v=Object.assign(document.createElement("video"),{muted:true,playsInline:true,width,height});
  v.style.cssText="object-fit:cover;object-position:25% 60%";
  const glass=canvas(width,height),test=canvas(width,height),copy=canvas(1,1);
  const brush=copy.getContext("2d",{willReadFrequently:true});
  const style=document.createElement("style");
  style.textContent="video,canvas{position:absolute;inset:0}canvas:not([data-glass=ready]){visibility:hidden}";
  document.body.append(style,v,glass);
  check(typeof v.requestVideoFrameCallback==="function","Video frame callbacks unavailable");
  const pending=new Set(),frames=[],errors=[],idle={},states=[];
  let callbacks=0,uploads=0,created=0,disposed=0,phase="start";
  const ask=v.requestVideoFrameCallback.bind(v),cancel=v.cancelVideoFrameCallback.bind(v);
  v.requestVideoFrameCallback=fn=>{
    const id=ask((now,info)=>{pending.delete(id);callbacks++;fn(now,info)});
    pending.add(id);
    if(pending.size>1)errors.push("More than one pending video callback");
    return id;
  };
  v.cancelVideoFrameCallback=id=>{pending.delete(id);cancel(id)};
  const pass={mesh:"compact",shapes:[{x:12,y:16,width:168,height:96,radius:30}],prefs:{}};
  const position=[.25,.6];
  const create=window.createGlassRenderer,reference=create(test);
  function read(c) {
    const gl=c.getContext("webgl2"),pixels=new Uint8Array(4*width*height);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    check(gl.getError()===gl.NO_ERROR&&!gl.isContextLost(),"WebGL readback");
    return pixels;
  }
  function compare() {
    // Read the production framebuffer before compositing discards it.
    // Build a separate, frozen reference from the same decoded video.
    const actual=read(glass),w=v.videoWidth,h=v.videoHeight;
    check(w&&h&&!v.seeking,"Invalid frame uploaded");
    if(copy.width!==w||copy.height!==h){copy.width=w;copy.height=h}
    brush.drawImage(v,0,0,w,h);
    const marker=brush.getImageData(w/2,h/2,1,1).data[0];
    const s=1/Math.max(width/w,height/h);
    const matrix=[s,0,0,0,s,0,w*.25-width*.25*s,h*.6-height*.6*s,1];
    reference.setBackdrop(copy);
    reference.draw(pass.shapes,pass.prefs,[0,0,width,height],matrix,{mesh:pass.mesh});
    const expected=read(test);
    let total=0,peak=0,count=0;
    for(let i=0;i<actual.length;i+=4){
      check(actual[i+3]===expected[i+3],"Coverage changed");
      if(actual[i+3]!==255)continue;
      for(let k=0;k<3;k++){
        const d=Math.abs(actual[i+k]-expected[i+k]);
        total+=d;peak=Math.max(peak,d);count++;
      }
    }
    check(count>3*10000,"Empty glass");
    frames.push({phase,w,h,marker,mean:total/count,peak});
    check(total/count<2&&peak<=12,"Glass differs from decoded video "+JSON.stringify(frames.at(-1)));
  }
  window.createGlassRenderer=(...args)=>{
    const r=create(...args);created++;
    return {
      setBackdrop(source){check(source===v,"Expected direct video upload");r.setBackdrop(source);uploads++},
      draw(...params){r.draw(...params);compare()},
      dispose(){disposed++;r.dispose()}
    };
  };
  const host=GlassHost.create(glass,{frame:()=>({passes:[pass],position}),
    onStatus(state,error){states.push(state);if(error)errors.push(error.message)}});
  const binding=bindGlassVideo(v,host);
  const hidden=()=>check(getComputedStyle(glass).visibility==="hidden","Old glass still visible");
  hidden();
  function pattern(c,red) {
    const ctx=c.getContext("2d");
    for(let y=0;y<8;y++)for(let x=0;x<8;x++){
      ctx.fillStyle="rgb("+red+","+(24+x*28)+","+(32+y*26)+")";
      ctx.fillRect(x*c.width/8,y*c.height/8,c.width/8,c.height/8);
    }
  }
  const sources=[];
  function source(w,h) {
    const c=canvas(w,h),stream=c.captureStream(0);
    const [track]=stream.getVideoTracks();
    sources.push(track);
    check(!stream.getAudioTracks().length&&typeof track.requestFrame==="function","Manual video only");
    function send(red) {
      pattern(c,red);
      track.requestFrame();
    }
    return {stream,send,get w(){return c.width},get h(){return c.height},
      resize(w,h){c.width=w;c.height=h}};
  }
  const close=(a,b)=>Math.abs(a-b)<8;
  async function start(input,marker) {
    phase="load "+input.w;
    binding.clear();hidden();
    v.srcObject=input.stream;
    const playing=v.play();
    let index=0;
    await wait(()=>{
      if(index++%4===0)input.send(marker);
      const last=frames.at(-1);
      return host.status==="ready"&&last?.w===input.w&&last.h===input.h&&close(last.marker,marker);
    },"New stream");
    await playing;
    await tick();await tick();
  }
  async function push(input,marker) {
    phase="step "+marker;
    const before=callbacks;
    input.send(marker);
    await wait(()=>callbacks>before&&close(frames.at(-1).marker,marker),"Single video frame");
    check(pending.size===1,"Inactive frame subscription");
  }
  async function stationary(label) {
    if(label!=="disposed")for(let i=0;i<3;i++)await tick();
    const before=[frames.length,uploads,callbacks];
    for(let i=0;i<16;i++)await tick();
    idle[label]=[frames.length,uploads,callbacks].map((n,i)=>n-before[i]);
    check(idle[label].every(n=>n===0)&&pending.size===0,label+" idle activity");
  }
  const wide=source(256,144),tall=source(128,224);
  await start(wide,36);
  for(const marker of [212,71,174,28])await push(wide,marker);
  v.pause();
  wide.send(141);
  await stationary("pausedStream");
  const beforeMove=uploads,nPaused=frames.length;
  host.invalidate();
  await wait(()=>frames.length>nPaused,"Control redraw while paused");
  check(uploads===beforeMove,"Redundant video upload on invalidation");
  const resumed=v.play();
  wide.send(198);
  await resumed;
  await wait(()=>pending.size===1,"Resubscribe on play");
  await push(wide,86);
  const loss=glass.getContext("webgl2").getExtension("WEBGL_lose_context");
  if(loss){
    phase="loss";
    loss.loseContext();
    await wait(()=>host.status==="lost","Context loss");hidden();
    const before=callbacks,n=frames.length;
    wide.send(225);
    await wait(()=>callbacks>before,"Update during loss");
    check(frames.length===n,"Drawing on lost context");
    loss.restoreContext();
    await wait(()=>host.status==="ready"&&frames.length>n,"Context restore");
    check(close(frames.at(-1).marker,225)&&created===2,"Old texture after restore");
  }
  await start(tall,44);
  await push(tall,189);
  wide.send(33);
  await tick();await tick();
  check(close(frames.at(-1).marker,189),"Detached stream revived");
  tall.resize(288,160);
  await push(tall,53);
  check(frames.at(-1).w===288&&frames.at(-1).h===160,"Live resolution change missed");
  await push(tall,159);
  const seeks=[];
  let url,recordedBytes=0;
  // A two-second all-keyframe fixture. Fixed timing avoids depending on
  // MediaRecorder availability, encoder latency or platform clock speed.
  async function clip() {
    function uint(n) {
      const bytes=[];
      do {bytes.unshift(n&255);n>>>=8} while(n);
      return new Uint8Array(bytes);
    }
    function element(id,...parts) {
      const payload=new Blob(parts.map(p=>typeof p==="number"?uint(p):p));
      // A four-byte EBML length for every element in this small fixture.
      return new Blob([uint(id),uint(0x10000000+payload.size),payload]);
    }
    const c=canvas(240,160),blocks=[];
    for(const red of [32,210,78,150]){
      pattern(c,red);
      const webp=await new Promise(resolve=>c.toBlob(resolve,"image/webp",.92));
      const h=new DataView(await webp.arrayBuffer());
      let keyframe;
      for(let p=12;p+8<=h.byteLength;){
        const size=h.getUint32(p+4,true);
        if(h.getUint32(p)===0x56503820)keyframe=webp.slice(p+8,p+8+size); // 'VP8 '
        p+=8+size+(size&1);
      }
      check(keyframe,"Expected a lossy VP8 WebP");
      for(let i=0;i<5;i++){
        const ms=blocks.length*100;
        // SimpleBlock: track 1, signed relative milliseconds, keyframe.
        blocks.push(element(0xa3,new Uint8Array([0x81,ms>>8,ms&255,0x80]),keyframe));
      }
    }
    const duration=new DataView(new ArrayBuffer(8));
    duration.setFloat64(0,2000);
    const header=element(0x1a45dfa3,element(0x4282,"webm"),element(0x4287,2),element(0x4285,2));
    const info=element(0x1549a966,element(0x2ad7b1,1000000),element(0x4489,duration),
      element(0x4d80,"local"),element(0x5741,"local"));
    const tracks=element(0x1654ae6b,element(0xae,element(0xd7,1),element(0x73c5,1),
      element(0x83,1),element(0x86,"V_VP8"),element(0x23e383,100000000),
      element(0xe0,element(0xb0,c.width),element(0xba,c.height))));
    const cluster=element(0x1f43b675,element(0xe7,0),...blocks);
    return new Blob([header,element(0x18538067,info,tracks,cluster)],{type:"video/webm"});
  }
  const mimeType="video/webm;codecs=vp8";
  if(v.canPlayType(mimeType)){
    phase="file";
    binding.clear();hidden();
    v.pause();v.srcObject=null;
    const blob=await clip();
    recordedBytes=blob.size;
    check(recordedBytes>0,"Empty local WebM");
    url=URL.createObjectURL(blob);
    v.src=url;
    await wait(()=>v.error||host.status==="ready"&&frames.at(-1).w===240,"Local WebM");
    check(!v.error,"Local WebM "+recordedBytes+" bytes "+v.error?.message);
    for(const [time,red] of [[.62,210],[.10,32],[.58,210],[1.22,78]]){
      phase="seek";
      binding.clear();hidden();
      const n=frames.length;
      if(time>1)v.currentTime=.2; // superseded before the browser can decode it
      v.currentTime=time;
      await wait(()=>!v.seeking&&frames.length>n&&host.status==="ready","Paused seek");
      const result=frames.slice(n).map(f=>f.marker);
      check(result.every(m=>close(m,red)),"Wrong seek frame "+JSON.stringify({time,result}));
      seeks.push({time,result});
    }
    await stationary("pausedSeek");
    phase="play";
    const before=callbacks;
    await v.play();
    await wait(()=>callbacks>before,"Playback after seek");
  }
  check(pending.size===1,"Expected active video before dispose");
  binding.dispose();binding.dispose();hidden();
  tall.send(84);v.pause();
  await stationary("disposed");
  check(disposed===1&&host.status==="disposed"&&!errors.length,"Dispose or drawing failed "+errors);
  v.removeAttribute("src");v.srcObject=null;v.load();
  if(url)URL.revokeObjectURL(url);
  sources.forEach(track=>track.stop());
  reference.dispose();
  return {callbacks,uploads,draws:frames.length,states,idle,recordedBytes,seeks:seeks.length?seeks:"VP8 unavailable",
    restore:loss?"passed":"extension unavailable",created,disposed,
    sizes:[...new Set(frames.map(f=>f.w+"x"+f.h))],
    maxFrameMean:Math.max(...frames.map(f=>f.mean)),maxChannel:Math.max(...frames.map(f=>f.peak))};
}

(async()=>{
  const doc=readFileSync(join(__dirname,"../references/video.md"),"utf8");
  const example=doc.match(/```js\r?\n(function bindGlassVideo\([\s\S]+?)\r?\n```/);
  if(!example)throw Error("Missing bindGlassVideo example");
  const browser=await chromium.launch({channel,headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage({offline:true,permissions:[],deviceScaleFactor:1});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
    for(const src of ["contour","optics","renderer","host"])
      await page.addScriptTag({path:join(__dirname,"../assets/webgl2",src+".js")});
    await page.addScriptTag({content:example[1]});
    const report=await page.evaluate(probe);
    console.log(JSON.stringify({channel,version:browser.version(),...report,errors},null,2));
    if(errors.length)process.exitCode=1;
  } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
