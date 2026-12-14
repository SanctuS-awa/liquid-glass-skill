// Black-box checks of frozen pairs and reports. Requires Node 18+ and Playwright.
"use strict";
const {chromium}=require("playwright");
const {readFile,mkdir,writeFile}=require("node:fs/promises");
const {parseArgs}=require("node:util");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {values:{channel,out,html}}=parseArgs({options:{
  channel:{type:"string",default:"chrome"},out:{type:"string"},html:{type:"string"}
}});
const url=pathToFileURL(path.resolve(html||path.join(__dirname,"../assets/webgl2/lab.html"))).href;
const errors=[];
async function pageFor(browser,phone=false,disabled=false) {
  const page=await browser.newPage({offline:true,acceptDownloads:true,
    viewport:phone?{width:320,height:600}:{width:1400,height:910},
    deviceScaleFactor:phone?2:1,isMobile:phone,hasTouch:phone,reducedMotion:phone?"reduce":"no-preference"});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/i.test(r.url()))errors.push(r.url())});
  await page.addInitScript(disabled=>{
    if(disabled){
      const native=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...rest){
        if(type==="webgl2")return null;
        return native.call(this,type,...rest);
      };
    }
    window.counters={draws:0,reads:0};
    for(const [key,prop] of [["drawElements","draws"],["readPixels","reads"]]){
      const proto=WebGL2RenderingContext.prototype,fn=proto[key];
      proto[key]=function(...args){window.counters[prop]++;return fn.apply(this,args)};
    }
  },disabled);
  await page.goto(url);
  const p=html?page.frameLocator('iframe[data-demo="lab"]'):page;
  await p.locator("#fieldOpen").waitFor();
  if(!disabled)await p.locator("#glass").evaluate(async el=>{
    for(let i=0;i<3;i++)await new Promise(requestAnimationFrame);
    if(!window.counters.draws)throw Error(document.querySelector("#warning").textContent||"No WebGL draws");
  });
  return {p,page};
}
const click=(p,id)=>p.locator(id).click();
const set=(p,id,n)=>p.locator("#"+id).evaluate((input,n)=>{
  input.valueAsNumber=n;
  input.dispatchEvent(new Event("input",{bubbles:true}));
},n);
async function file(ctx,id,name) {
  const [d]=await Promise.all([ctx.page.waitForEvent("download"),click(ctx.p,id)]);
  assert.equal(d.suggestedFilename(),name);
  const data=await readFile(await d.path());
  await d.delete();
  return data;
}
const report=async ctx=>JSON.parse(await file(ctx,"#fieldJSON","Glass-field.json"));
async function capture(ctx,key=false) {
  if(key)await ctx.page.keyboard.press("d");
  else await click(ctx.p,"#fieldOpen");
  await ctx.p.locator("#fieldDialog[open]").waitFor();
  const r=await report(ctx);
  assert.equal(r.format,"liquid-glass-field");
  assert.equal(r.version,1);
  for(const record of [r.stability.current,r.stability.baseline]){
    assert.ok(record.draws>=2&&record.draws<=4);
    assert.equal(record.deltas.length,record.draws-1);
    assert.deepEqual(record.deltas.at(-1),{changedChannels:0,peak:0});
  }
  assert.ok(r.whole.pixels>0&&r.whole.escaping<=r.whole.pixels&&r.whole.nonzero<=r.whole.escaping);
  return r;
}
async function close({p,page},key=false) {
  if(key)await page.keyboard.press("Escape");
  else await click(p,"#fieldClose");
  await p.locator("#fieldOpen:focus").waitFor();
  await p.locator('#fieldImage[width="1"][height="1"]').waitFor({state:"attached"});
}
async function inspectPair(ctx,r,phone) {
  const {p,page}=ctx;
  assert.ok(r.middle.meanLength>0&&r.middle.changed>0);
  const pair=p.locator("#fieldImage");
  const counters=()=>pair.evaluate(()=>({...window.counters}));
  const start=await counters();
  const size=()=>pair.evaluate(el=>el.getBoundingClientRect().width);
  await p.locator("#fieldZoom").check();
  await p.locator("#fieldGuide").check();
  const large=await size();
  await click(p,"#fieldZoom");
  assert.ok(large>=await size());
  await click(p,"#fieldGuide");
  assert.equal(await p.locator("#fieldBox").isVisible(),false);
  const slider=p.locator("#fieldSlider");
  await slider.press("End");
  const remember=im=>{
    const a=im.getContext("2d").getImageData(0,0,im.width,im.height).data;
    window.endpoints=[a];return document.querySelector("#fieldDivider").hidden;
  };
  assert.equal(await pair.evaluate(remember),true);
  await slider.press("Home");
  assert.equal(await slider.inputValue(),"0");
  await pair.evaluate(im=>window.endpoints.push(im.getContext("2d").getImageData(0,0,im.width,im.height).data));
  await click(p,"#fieldOn");
  assert.equal(await slider.inputValue(),"50");
  const split=await slider.boundingBox();
  await page.mouse.click(split.x+split.width*.27,split.y+split.height*.5);
  assert.ok(Math.abs(+await slider.inputValue()-27)<=2);
  for(const mode of ["length","difference","pair"]){
    await click(p,"[data-field="+mode+"]");
    assert.equal(await slider.isVisible(),mode==="pair");
    if(mode!=="pair")assert.ok(parseFloat(await p.locator("#fieldMax").innerText())>0);
  }
  const sheet=await file(ctx,"#fieldPNG","Glass-pair.png");
  assert.ok(sheet.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")));
  if(out)await writeFile(path.join(out,phone?"phone-pair.png":r.visibleBox.rotation?"rotated.png":"Glass-pair.png"),sheet);
  // Decode the downloaded PNG independently of the app. Verify both panels,
  // then recount EVERY central pixel for a rotated solid rounded rectangle.
  const stats=await pair.evaluate(async (im,{r,src})=>{
    const png=new Image();png.src="data:image/png;base64,"+src;
    await png.decode();
    const temp=document.createElement("canvas");
    const w=im.width,h=im.height;
    temp.width=png.width;temp.height=png.height;
    const col=png.width===w,bar=(col?png.height/2:png.height)-h;
    if(bar<=0||(!col&&png.width!==w*2))throw Error("wrong PNG dimensions");
    const g=temp.getContext("2d",{willReadFrequently:true});
    g.drawImage(png,0,0);
    const layers=[0,1].map(i=>g.getImageData(col?0:i*w,bar+(col?i*(h+bar):0),w,h).data);
    for(const i of [0,1])if(!layers[i].every((v,j)=>v===window.endpoints[i][j]))throw Error("mismatched panel "+i);
    const {x,y,width,height,rotation}=r.visibleBox;
    const angle=-rotation*Math.PI/180,[W,H]=r.state.stage;
    let pixels=0,changed=0,rgb=0;
    for(let v=0;v<h;v++)for(let u=0;u<w;u++){
      const a=W*((u+.5)/w)-x,b=H*((v+.5)/h)-y;
      if(Math.abs(Math.cos(angle)*a-Math.sin(angle)*b)>width/6||
         Math.abs(Math.sin(angle)*a+Math.cos(angle)*b)>height/6)continue;
      const pos=(v*w+u)*4;
      let err=0;
      for(let j=pos;j<pos+3;j++)err+=Math.abs(layers[0][j]-layers[1][j]);
      pixels++;if(err)changed++;rgb+=err;
    }
    delete window.endpoints;
    return {pixels,changed,rgbMAE:rgb/(3*pixels)};
  },{r,src:sheet.toString("base64")});
  for(const k of Object.keys(stats))assert.equal(r.middle[k],stats[k],k);
  assert.deepEqual(await report(ctx),r);
  assert.deepEqual(await counters(),start,"Preview interaction must not redraw or read WebGL");
  if(r.comparison==="refraction"&&r.state.pressure===1){
    const choice=p.locator("#fieldReference");
    await choice.selectOption("pressure");
    const replay=await report(ctx);
    assert.equal(replay.comparison,"pressure");
    assert.equal(replay.reference.pressure,0);
    assert.equal(replay.reference.contact,null);
    assert.equal(replay.middle.meanLength,r.middle.meanLength);
    assert.notEqual(replay.reference.middle.meanLength,r.middle.meanLength);
    assert.equal(replay.referenceStrength,r.currentStrength);
    assert.ok(replay.middle.changed>0);
    assert.equal(await p.locator("#fieldDialog").evaluate(d=>d.scrollWidth<=d.clientWidth),true);
    if(out&&!r.visibleBox.rotation){
      await p.locator("#fieldZoom").check();
      await p.locator("#fieldGuide").check();
      await slider.evaluate(el=>{el.value=50;el.dispatchEvent(new Event("input"))});
      await p.locator("#fieldTitle").click();
      await page.screenshot({path:path.join(out,phone?"mobile-press.png":"pressure.png")});
    }
    const pressed=await file(ctx,"#fieldPNG","Glass-pressure.png");
    assert.ok(!pressed.equals(sheet));
    const stable=await counters();
    await choice.selectOption("refraction");
    assert.deepEqual(await report(ctx),r);
    await choice.selectOption("pressure");
    assert.deepEqual(await report(ctx),replay);
    assert.deepEqual(await counters(),stable);
    ctx.replay=replay;
    console.log("PASS","rest and held",replay.reference.middle.meanLength,replay.middle.meanLength);
  }
  await close(ctx,true);
  console.log("PASS",phone?"mobile DPR2":"desktop","frozen pair and PNG",stats);
}
async function verify(browser,phone=false) {
  const ctx=await pageFor(browser,phone);
  const {p,page}=ctx;
  try {
    await click(p,"[data-wall=grid]");
    await click(p,"[data-variant=clear]");
    if(!phone){
      // Issue all three inputs before another animation frame can settle.
      await p.locator("#fieldOpen").evaluate(btn=>{
        document.querySelector("#pin").click();btn.click();
        if(!btn.hasAttribute("aria-busy"))throw Error("No pending inspection");
        document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
        if(btn.hasAttribute("aria-busy"))throw Error("Escape did not cancel capture");
        document.querySelector("#pin").click();
      });
      await p.locator("#fieldOpen").evaluate(async()=>{
        for(let i=0;i<5;i++)await new Promise(requestAnimationFrame);
      });
      assert.equal(await p.locator("#fieldDialog").isVisible(),false);
    }
    await click(p,"#pin");
    const a=await capture(ctx);
    assert.equal(a.state.pressure,1);
    assert.equal(a.wallpaper.source,"grid");
    assert.equal(await p.locator("#fieldDialog").evaluate(d=>d.scrollWidth<=d.clientWidth),true);
    if(out)await page.screenshot({path:path.join(out,phone?"mobile.png":"pair.png")});
    await inspectPair(ctx,a,phone);
    if(phone)return;
    await click(p,"#pin");
    const idle=await capture(ctx);
    assert.equal(idle.state.pressure,0);
    for(const key of ["whole","middle"])for(const [k,v] of Object.entries(ctx.replay.reference[key]))assert.equal(idle[key][k],v,k);
    assert.equal(await p.locator("#fieldReference").isVisible(),false);
    await close(ctx);await click(p,"#pin");
    await click(p,"[data-wall=type]");
    const b=await capture(ctx,true);
    for(const area of ["whole","middle"]){
      for(const k of ["pixels","escaping","nonzero","meanLength","peakLength"])assert.equal(b[area][k],a[area][k],k);
      assert.notEqual(b[area].rgbMAE,a[area].rgbMAE);
    }
    console.log("PASS","wallpaper change, identical transmitted geometry",a.middle.meanLength);
    await close(ctx);
    await set(p,"rotation",23);
    const stage=p.locator("#stage");
    const rect=await stage.boundingBox();
    await stage.click({position:{x:rect.width*.56,y:rect.height*.47}});
    await click(p,"[data-view=rays]");
    const c=await capture(ctx);
    assert.equal(c.visibleBox.rotation,23);
    assert.notDeepEqual(c.state.contact,a.state.contact);
    await inspectPair(ctx,c,false);
    assert.equal(await p.locator("[data-view=rays]").getAttribute("aria-pressed"),"true");
    await click(p,"[data-view=glass]");
    for(const [id,n] of [["noRefraction"],["strength",0],["ior",1],["sag",0]]) {
      const was=id==="noRefraction"?null:+await p.locator("#"+id).inputValue();
      if(was===null)await click(p,"#noRefraction");else await set(p,id,n);
      const r=await capture(ctx);
      assert.equal(r.whole.nonzero,0,id);
      assert.equal(r.whole.meanLength,0,id);
      if(id==="noRefraction"||id==="strength"){
        assert.equal(r.currentStrength,0);
        assert.equal(r.whole.changed,0,id);
      }
      console.log("PASS","zero direct displacement",id,"RGB MAE",r.whole.rgbMAE);
      await close(ctx);
      if(was===null)await click(p,"#noRefraction");else await set(p,id,was);
    }
    await click(p,"[data-shape=ring]");
    const ring=await capture(ctx);
    assert.equal(ring.middle.pixels,0);
    assert.equal(ring.middle.meanLength,null);
    assert.equal(ring.middle.rgbMAE,null);
    assert.match(await p.locator("#fieldNote").innerText(),/孔洞/);
    await close(ctx);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="100%" height="100%" fill="#666"/></svg>';
    await p.locator("#file").setInputFiles({name:"secret-source-412.svg",mimeType:"image/svg+xml",buffer:Buffer.from(svg)});
    await p.locator('[data-wall=photo][aria-pressed=true]').waitFor();
    await click(p,"#path");
    await p.locator("#fitPath").uncheck();
    const d="M343 140H943V670H343Z";
    await p.locator("#pathData").fill(d);
    await click(p,"#editor [type=submit]");
    await set(p,"rotation",0);
    const custom=await capture(ctx);
    assert.equal(custom.wallpaper.source,"photo");
    assert.ok(custom.visibleBox.x>custom.state.stage[0]*custom.state.center[0]);
    assert.ok(custom.middle.pixels>0&&custom.middle.nonzero>0);
    assert.equal(custom.middle.changed,0,"uniform texture");
    assert.ok(!JSON.stringify(custom).includes(d));
    assert.doesNotMatch(JSON.stringify(custom),/secret-source|base64|blob:|file:|\.svg/);
    console.log("PASS","center gap, padded SVG, uniform input and local file privacy");
    await close(ctx);

    // Perturb one channel in the exported composite, independent of the
    // diagnostic shader. A permanently alternating frame must not be saved.
    await p.locator("#glass").evaluate(canvas=>{
      const proto=CanvasRenderingContext2D.prototype,draw=proto.drawImage;
      window.glassNoise={count:0,repeat:false,restore(){proto.drawImage=draw}};
      proto.drawImage=function(src,...args){
        const result=draw.call(this,src,...args);
        if(src===canvas&&!this.canvas.isConnected){
          const test=window.glassNoise;
          test.count++;
          if(test.repeat?test.count%2===1:test.count===1){
            const pixel=this.getImageData(0,0,1,1);
            pixel.data[0]^=1;
            this.putImageData(pixel,0,0);
          }
        }
        return result;
      };
    });
    const stable=await capture(ctx);
    assert.ok(stable.stability.baseline.draws>=3);
    assert.ok(stable.stability.baseline.deltas[0].changedChannels>=1);
    await close(ctx);
    await p.locator("#glass").evaluate(()=>Object.assign(window.glassNoise,{repeat:true,count:0})&&true);
    await click(p,"#fieldOpen");
    await p.locator("#notice").filter({hasText:"未稳定"}).waitFor();
    assert.equal(await p.locator("#fieldDialog").isVisible(),false);
    assert.equal(await p.locator("#glass").evaluate(()=>{
      window.glassNoise.restore();return window.glassNoise.count;
    }),4);
    console.log("PASS transient composite recorded, unstable composite rejected");
  }finally{await page.close()}
}
(async()=>{
  if(out)await mkdir(out);
  const browser=await chromium.launch({channel,headless:true});
  try{
    console.log(channel,browser.version());
    await verify(browser);
    await verify(browser,true);
    const {p,page}=await pageFor(browser,false,true);
    await click(p,"#fieldOpen");
    assert.match(await p.locator("#notice").textContent(),/WebGL 2/);
    assert.equal(await p.locator("#fieldDialog").isVisible(),false);
    await page.close();
    assert.deepEqual(errors,[]);
    console.log("PASS","missing context, offline and no page errors");
  }finally{await browser.close()}
})().catch(e=>{console.error(e,errors);process.exitCode=1});
