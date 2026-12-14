// Generate with WebGL, then open just the resulting HTML without WebGL or a server.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {pathToFileURL}=require("node:url");
const {spawnSync}=require("node:child_process");
const {parseArgs}=require("node:util");
const {chromium}=require("playwright");
const {values:{channel}}=parseArgs({options:{channel:{type:"string",default:"chrome"}}});
const generator=join(__dirname,"capture_field.cjs");

function preset(pin){
  return {format:"liquid-glass-fidelity",version:1,
    shape:{id:"pill",path:null,x:.5,y:.5,width:82,height:42,rounding:50,rotation:-23,expansion:1},
    material:{variant:"regular",ior:1.46,strength:1.23,thickness:.4,sag:.115,roughness:.08,lightAngle:220},
    interaction:{enabled:true,pin},refraction:!pin};
}

// Reach controls solely through the tab order. A programmatic focus() would
// hide regressions such as a control being removed from keyboard navigation.
async function tab(page,selector){
  for(let i=0;i<24;i++){
    if(await page.evaluate(s=>document.activeElement.matches(s),selector))return;
    await page.keyboard.press("Tab");
  }
  throw Error("Unreachable by Tab: "+selector);
}
async function save(page,comparison){
  await tab(page,"#save");
  const [download]=await Promise.all([page.waitForEvent("download"),page.keyboard.press("Enter")]);
  try{
    assert.match(download.suggestedFilename(),/\.json$/i);
    const r=JSON.parse(await fs.promises.readFile(await download.path(),"utf8"));
    assert.equal(r.format,"liquid-glass-field");
    assert.equal(r.version,1);
    assert.equal(r.comparison,comparison);
    assert.ok(r.whole.pixels>=r.middle.pixels&&r.middle.pixels>0);
    for(const row of [r.whole,r.middle]){
      assert.ok(row.pixels>=row.escaping&&row.escaping>=row.nonzero&&row.nonzero>=0);
      assert.ok(row.changed<=row.pixels&&row.changed>=0&&row.rgbMAE>=0&&row.rgbMAE<=255);
    }
    if(comparison==="pressure"){
      assert.equal(r.reference.pressure,0);
      assert.equal(r.reference.contact,null);
      assert.equal(r.referenceStrength,r.currentStrength);
      assert.equal(r.reference.whole.pixels,r.whole.pixels);
    }else assert.equal(r.referenceStrength,0);
    return r;
  }finally{await download.delete()}
}

// Check which picture the slider actually reveals. Decode screenshots in a
// separate blank page, independent of the card's CSP and internal rendering.
async function checkSplit(browser,shots){
  const decoder=await browser.newPage({offline:true});
  try{
    const sides=await decoder.evaluate(async sources=>{
      const c=document.createElement("canvas"),g=c.getContext("2d",{willReadFrequently:true});
      const images=[];
      for(const src of sources){
        const image=new Image();image.src="data:image/png;base64,"+src;
        await image.decode();
        if(images.length&&(image.width!==c.width||image.height!==c.height))throw Error("View changed size");
        c.width=image.width;c.height=image.height;
        g.drawImage(image,0,0);
        images.push(g.getImageData(0,0,c.width,c.height).data);
      }
      const [split,left,right]=images;
      const sides=[{same:0,other:0},{same:0,other:0}];
      for(let y=Math.ceil(.15*c.height);y<.85*c.height;y++)for(let x=Math.ceil(.1*c.width);x<.9*c.width;x++){
        const dx=x/c.width-.5;
        if(Math.abs(dx)<.06)continue; // ignore the divider and thumb
        const i=(y*c.width+x)*4,row=sides[Number(dx>0)];
        for(let k=i;k<i+3;k++){
          row.same+=Math.abs(split[k]-(dx<0?left:right)[k]);
          row.other+=Math.abs(split[k]-(dx<0?right:left)[k]);
        }
      }
      return sides;
    },shots.map(s=>s.toString("base64")));
    for(const side of sides)assert.ok(side.other>side.same,"Wrong or empty half: "+JSON.stringify(sides));
  }finally{await decoder.close()}
}

async function switchBasis(page,value){
  await tab(page,"#basis");
  const select=page.locator("#basis");
  const first=await select.evaluate(el=>el.options[0].value);
  await page.keyboard.press(first===value?"Home":"End");
  assert.equal(await select.inputValue(),value);
}
async function decode(page){
  // Heat maps can be lazy. A currently visible image must already have a source.
  await page.evaluate(()=>Promise.all([...document.images].filter(img=>img.getClientRects().length)
    .map(img=>img.decode())));
}
async function interact(page){
  const shot=()=>page.locator("#view").screenshot({animations:"disabled"});
  const cut=page.locator("#cut"),guide=page.locator("#showGuide");
  assert.ok(await guide.isChecked());
  await tab(page,"#showGuide");
  await page.keyboard.press("Space");
  assert.ok(!await guide.isChecked());
  await page.waitForFunction(()=>{
    const el=document.querySelector("#guide");
    return !el.getClientRects().length||getComputedStyle(el).visibility==="hidden"||getComputedStyle(el).opacity==="0";
  });
  await tab(page,"#cut");
  assert.equal(await cut.inputValue(),"50");
  const split=await shot();
  await page.keyboard.press("End");assert.equal(await cut.inputValue(),"100");
  const left=await shot();
  await page.keyboard.press("Home");assert.equal(await cut.inputValue(),"0");
  const right=await shot();
  await page.keyboard.press("ArrowRight");assert.ok(+await cut.inputValue()>0);
  await checkSplit(page.context().browser(),[split,left,right]);
  const images=[];
  for(const mode of ["length","difference","pair"]){
    await tab(page,"button[data-mode="+mode+"]");
    await page.keyboard.press("Enter");
    await decode(page);
    images.push(await shot());
  }
  assert.ok(!images[0].equals(images[1])&&!images[0].equals(images[2])&&!images[1].equals(images[2]),
    "Heat maps and pair must be distinct");
}

async function inspect(browser,path,kind,width){
  const url=pathToFileURL(path).href;
  const page=await browser.newPage({offline:true,acceptDownloads:true,viewport:{width,height:820}});
  const errors=[];
  page.setDefaultTimeout(9000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if(m.type()==="error")errors.push(m.text())});
  page.on("request",req=>{
    if(req.url()!==url&&!/^(data|blob):/.test(req.url()))errors.push(req.url().slice(0,160));
  });
  await page.addInitScript(()=>{
    for(const type of [HTMLCanvasElement,window.OffscreenCanvas].filter(Boolean)){
      const get=type.prototype.getContext;
      type.prototype.getContext=function(name,...args){
        return /webgl/i.test(name)?null:get.call(this,name,...args);
      };
    }
  });
  try{
    await page.goto(url);
    await page.locator("#view").waitFor();
    await page.waitForFunction(()=>document.querySelectorAll("#stats tr").length>=2);
    await decode(page);
    assert.match(await page.locator("#stats").innerText(),/\d/);
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),
      "Horizontal overflow at "+width+" px");
    await fits();
    const select=page.locator("#basis"),held=kind!=="idle";
    assert.equal(await page.locator("#cut").inputValue(),"50");
    assert.ok(await page.locator("#guide").isVisible());
    if(held)assert.equal(await select.inputValue(),"pressure");
    else assert.ok(!await select.isVisible()||await select.isDisabled(),"Impossible pressure comparison offered");
    const r=await save(page,held?"pressure":"refraction");
    assert.equal(r.state.pressure,Number(held));
    if(kind==="default"){
      assert.equal(r.wallpaper.source,"grid");
      assert.equal(r.state.variant,"clear");
      assert.ok(r.currentStrength>0&&r.middle.nonzero>0&&r.whole.changed>0);
      await interact(page);
    }else{
      assert.equal(r.state.shape,"pill");
      assert.equal(r.visibleBox.rotation,-23);
      assert.equal(r.state.variant,"regular");
      assert.equal(r.currentStrength,held?0:1.23);
      if(held){
        const [w,h]=r.state.stage,span=Math.min(w,h),a=-23*Math.PI/180;
        const x=.82*span*.16,y=-.42*span*.12;
        assert.ok(Math.hypot(r.state.contact.x-w/2-x*Math.cos(a)+y*Math.sin(a),
          r.state.contact.y-h/2-x*Math.sin(a)-y*Math.cos(a))<1e-5,"Pinned contact changed");
      }else{
        assert.equal(r.state.contact,null);
        assert.ok(r.whole.nonzero>0&&r.whole.changed>0);
      }
    }
    if(held){
      await switchBasis(page,"refraction");
      const off=await save(page,"refraction");
      assert.deepEqual(off.state,r.state);
      assert.equal(off.whole.meanLength,r.whole.meanLength);
      if(kind==="disabled"){
        assert.equal(off.whole.changed,0);
        assert.equal(off.whole.nonzero,0);
      }else assert.ok(off.whole.changed>0);
      await fits();
      await switchBasis(page,"pressure");
      assert.deepEqual(await save(page,"pressure"),r);
    }
    assert.deepEqual(errors,[]);
    return {kind,width,comparison:r.comparison,pixels:r.whole.pixels,changed:r.whole.changed};
  }finally{await page.close()}
}

async function main(){
  const root=fs.mkdtempSync(join(tmpdir(),"glass-card-")),base=fs.lstatSync(root),owned=new Map();
  function remember(path){
    const stat=fs.lstatSync(path);
    assert.ok(stat.isFile());owned.set(path,stat);
    return path;
  }
  function write(name,content){
    const path=join(root,name);
    fs.writeFileSync(path,content,{flag:"wx"});
    return remember(path);
  }
  function run(output,input,ok=true){
    const args=[generator,"--channel",channel,"--out",output];
    if(input)args.push("--preset",input);
    const job=spawnSync(process.execPath,args,{cwd:root,encoding:"utf8",windowsHide:true,timeout:60000});
    assert.ifError(job.error);
    if(!ok){
      assert.ok(job.status>0,"Expected a rejected invocation");
      return;
    }
    assert.equal(job.status,0,job.stderr||job.stdout);
    return remember(output);
  }
  try{
    const marker=write("existing.html","keep me");
    run(marker,null,false);
    assert.equal(fs.readFileSync(marker,"utf8"),"keep me");
    const invalid=join(root,"invalid.html");
    run(invalid,write("bad.json",JSON.stringify({...preset(null),version:99})),false);
    assert.ok(!fs.existsSync(invalid),"Invalid preset left an output");
    const paths={
      default:run(join(root,"默认 #1.html")),
      disabled:run(join(root,"held.html"),write("held.json",JSON.stringify(preset({x:.66,y:.38})))),
      idle:run(join(root,"idle.html"),write("idle.json",JSON.stringify(preset(null))))
    };
    const browser=await chromium.launch({channel,headless:true});
    try{
      const results=[];
      for(const [kind,path] of Object.entries(paths))for(const width of [320,1280])
        results.push(await inspect(browser,path,kind,width));
      return {pass:true,browser:browser.version(),channel,results};
    }finally{await browser.close()}
  }finally{
    // Never recurse or remove a path that was replaced during the check.
    const current=fs.lstatSync(root);
    assert.ok(current.isDirectory()&&current.dev===base.dev&&current.ino===base.ino);
    for(const [path,stat] of owned){
      const now=fs.lstatSync(path);
      assert.ok(now.isFile()&&now.dev===stat.dev&&now.ino===stat.ino&&
        now.size===stat.size&&now.mtimeMs===stat.mtimeMs,"Changed test file "+path);
      fs.unlinkSync(path);
    }
    fs.rmdirSync(root);
  }
}
main().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e);process.exitCode=1});
