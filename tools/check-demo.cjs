// node tools/check-demo.cjs [--channel msedge]  — exercise the shipped file, never rebuild it.
'use strict';
const assert=require('node:assert/strict');
const {existsSync}=require('node:fs');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {values:{channel}}=require('node:util').parseArgs({options:{channel:{type:'string',default:'chrome'}}});
const bundle=join(__dirname,'../Liquid-Glass.html');
const laboratory=join(__dirname,'../liquid-glass-fidelity/assets/webgl2/lab.html');
const demos=['lab','index','slider','segmented','metro','host'];
const errors=[],documents=[];

async function open(browser,file,mobile=false){
  const url=pathToFileURL(file).href;
  const context=await browser.newContext({offline:true,acceptDownloads:true,hasTouch:mobile,
    viewport:mobile?{width:390,height:844}:{width:1366,height:860},deviceScaleFactor:mobile?2:1});
  context.setDefaultTimeout(10000);
  context.on('request',r=>{
    const target=r.url().split('#')[0];
    // Edge may expose its own downloads panel through the browser context.
    if(/^(blob|data|about):/.test(target)||/^edge:\/\/(downloads-hub|resources|fileicon)\//.test(target))return;
    if(file===bundle?target!==url:!target.startsWith('file:'))errors.push('意外请求 '+target);
  });
  context.on('page',p=>{
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  });
  const page=await context.newPage();
  await page.goto(url);
  return page;
}

async function active(page,key){
  const node=page.locator('iframe[data-demo="'+key+'"]:not([inert])');
  await node.waitFor();
  const frame=await (await node.elementHandle()).contentFrame();
  await frame.waitForFunction(()=>typeof window.createGlassRenderer==='function');
  await frame.evaluate(()=>new Promise(requestAnimationFrame));
  assert.equal(await page.locator('nav [aria-current]').getAttribute('href'),'#'+key);
  assert.equal(await page.locator('iframe').count(),key==='lab'?1:2,'仅保留实验室及当前示例');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'合集横向溢出');
  assert(await frame.evaluate(()=>{
    const glass=document.querySelector('#glass,#lens');
    return glass?.width>0&&document.documentElement.scrollWidth<=innerWidth&&
      [...document.querySelectorAll('svg use')].every(el=>!el.getClientRects().length||el.getBBox().width>0);
  }),key+' 画布、图标或布局异常');
  return frame;
}

async function download(page,lab,button){
  const [file]=await Promise.all([page.waitForEvent('download'),lab.click(button)]);
  const chunks=[];
  for await(const chunk of await file.createReadStream())chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function importAndSave(page,lab,data){
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),lab.click('#loadPreset')]);
  await picker.setFiles({name:'Glass-preset.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await lab.getByText('已导入玻璃预设',{exact:false}).waitFor();
  return download(page,lab,'#savePreset');
}

async function audit(page,lab){
  await lab.click('[data-shape=heart]');
  await lab.click('[data-variant=clear]');
  await lab.focus('#stage');
  await page.keyboard.press('p');
  const box=await lab.locator('#stage').boundingBox();
  await page.mouse.click(box.x+box.width*.54,box.y+box.height*.47);
  const preset=await download(page,lab,'#savePreset');
  assert.equal(preset.shape.id,'heart');
  assert.equal(preset.material.variant,'clear');
  assert(preset.shape.path&&preset.interaction.pin?.x>.5,'未保存轮廓和偏心触点');

  const png=await lab.evaluate(()=>{
    const c=document.createElement('canvas'),g=c.getContext('2d');
    for(let i=0;i<30;i++){g.fillStyle=i%2?'#017aff':'#ffc727';g.fillRect(i*10,0,10,c.height)}
    return c.toDataURL().split(',')[1];
  });
  const name='离线试验.png';
  await lab.setInputFiles('#file',{name,mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await lab.waitForSelector('[data-wall=photo][aria-pressed=true]');
  await lab.click('#capture');
  await lab.waitForSelector('#audit[data-result=baseline]');
  await lab.click('[data-wall=grid]');
  await lab.click('#capture');
  await lab.waitForSelector('#audit[data-result=verified]');
  const report=await download(page,lab,'#exportAudit');
  const {reference:a,current:b,comparison}=report;
  assert.equal(comparison.result,'verified');
  assert.notEqual(a.pngSHA256.wallpaper,b.pngSHA256.wallpaper);
  assert.notEqual(a.interiorRGBSHA256,b.interiorRGBSHA256);
  for(const key of ['normals','rays']){
    assert.match(a.pngSHA256[key],/^[a-f0-9]{64}$/);
    assert.equal(a.pngSHA256[key],b.pngSHA256[key]);
  }
  const text=JSON.stringify(report);
  assert(!text.includes(name)&&!text.includes(preset.shape.path),'核验报告泄露了文件名或轮廓');
  return preset;
}

async function desktop(browser){
  const page=await open(browser,bundle);
  let lab=await active(page,'lab');
  const preset=await audit(page,lab);
  for(const link of await lab.locator('a[data-doc]').all()){
    const [popup]=await Promise.all([page.context().waitForEvent('page'),link.click()]);
    await popup.waitForLoadState();
    assert.match(popup.url(),/^blob:/);
    const text=await popup.locator('body').textContent();
    assert(text.length>500&&!text.includes('�'),'内嵌文档损坏');
    documents.push((await link.getAttribute('data-doc')).split('/').pop());
    await popup.close();
  }
  assert.deepEqual(documents.sort(),['acceptance.md','optics.js','presets.md']);
  await lab.click('#back');
  let frame=await active(page,'index');
  await frame.click('a[href="#slider"]');
  frame=await active(page,'slider');
  await frame.click('summary');
  await frame.uncheck('#interactive');
  await frame.click('a[href="#segmented"]');
  frame=await active(page,'segmented');
  assert.equal(await frame.evaluate(()=>GlassPreferences.initial.interactive),false,'控件偏好未传递');
  await frame.click('a[href="#index"]');
  frame=await active(page,'index');
  await frame.click('a[href="#metro"]');
  frame=await active(page,'metro');
  await frame.click('#theme');
  assert.equal(await frame.locator('#theme').getAttribute('aria-pressed'),'true');
  await page.click('nav a[href="#host"]');
  frame=await active(page,'host');
  await frame.click('a[href="#lab"]');
  lab=await active(page,'lab');
  assert.equal(await lab.locator('#audit').getAttribute('data-result'),'verified');
  assert(await lab.locator('[data-wall=photo]').isVisible());
  assert.deepEqual(await download(page,lab,'#savePreset'),preset);

  // Use a separate context for the source lab. Reload the bundle before returning
  // the preset so the comparison cannot succeed merely by retaining the old state.
  const source=await open(browser,laboratory);
  const returned=await importAndSave(source,source,preset);
  assert.deepEqual(returned,preset);
  await source.context().close();
  await page.reload();
  lab=await active(page,'lab');
  assert.deepEqual(await importAndSave(page,lab,returned),preset);
  await page.context().close();
}

async function run(){
  if(!existsSync(bundle))throw Error('缺少仓库根目录的 Liquid-Glass.html，请先运行 python -B tools/pack-fidelity.py --build');
  if(!existsSync(laboratory))throw Error('预设往返需要源实验室 '+laboratory);
  const browser=await require('playwright').chromium.launch({channel,headless:true});
  try{
    await desktop(browser);
    const phone=await open(browser,bundle,true);
    for(const key of demos){
      if(key!=='lab')await phone.tap('nav a[href="#'+key+'"]');
      await active(phone,key);
    }
    await phone.context().close();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({browser:browser.version(),offline:true,demos,documents,
      mobile:'390×844 DPR 2',audit:'verified',preset:'bundle → source → bundle',errors},null,2));
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error.message);process.exitCode=1});
