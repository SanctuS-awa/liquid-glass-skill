// Run with Node, Playwright and a local Chromium browser. No server or network.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {parseArgs} = require('node:util');
const {values:{channel}} = parseArgs({options:{channel:{type:'string',default:'chrome'}}});
const url = pathToFileURL(join(__dirname,'../assets/webgl2/host.html')).href;

function observe() {
  const stats = window.stats = {uploads:0, draws:0, created:0, disposed:0};
  let factory;
  Object.defineProperty(window,'createGlassRenderer',{
    get() {return factory;},
    set(create) {
      factory = (...args) => {
        const renderer = create(...args);
        stats.created++;
        return {
          setBackdrop(image) {stats.uploads++; renderer.setBackdrop(image);},
          draw(shapes, prefs, world, matrix, opts) {
            renderer.draw(shapes,prefs,world,matrix,opts);
            Object.assign(stats,{world,matrix,press:shapes[0]?.press});
            stats.draws++;
          },
          dispose() {renderer.dispose(); stats.disposed++;}
        };
      };
    }
  });
}
const errors = [];
async function open(browser, blocked = false) {
  const page = await browser.newPage({viewport:{width:1280,height:740},deviceScaleFactor:2,offline:true});
  page.setDefaultTimeout(7000);
  page.on('request', req=>{if (/^https?:/.test(req.url())) errors.push(req.url());});
  page.on('pageerror', err=>errors.push(err.message));
  await page.addInitScript(observe);
  if (blocked) await page.addInitScript(()=>{
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type,...rest) {
      return type === 'webgl2' ? null : get.call(this,type,...rest);
    };
  });
  await page.goto(url);
  await page.waitForFunction(()=>host.status !== 'waiting');
  return page;
}
// A negative control queues the next picture inside frame(), after upload.
// The positive control updates the source before synchronous submission.
async function ordering(browser) {
  const probePage=await browser.newPage({offline:true,deviceScaleFactor:1});
  try {
    for(const src of ['contour.js','optics.js','renderer.js','host.js'])
      await probePage.addScriptTag({path:join(__dirname,'../assets/webgl2',src)});
    const summary=await probePage.evaluate(async()=>{
      document.body.innerHTML='<canvas id="source" width="120" height="72"></canvas><canvas id="overlay" style="width:120px;height:72px"></canvas>';
      const map=document.querySelector('#source'),ctx=map.getContext('2d'),glass=document.querySelector('#overlay');
      const paint=red=>{ctx.fillStyle='rgb('+red+',80,100)';ctx.fillRect(0,0,120,72)};
      const actual=()=>{const gl=glass.getContext('webgl2'),p=new Uint8Array(4);gl.readPixels(60,36,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return p[0]};
      const pass={mesh:'compact',shapes:[{x:12,y:10,width:96,height:52,radius:26}],prefs:{variant:'clear',ior:1,strength:0,roughness:0}};
      const stale=[],synced=[],colors=[24,206,36,181,45,225,68,204];
      let mode='callback',index=0;
      const create=window.createGlassRenderer;
      window.createGlassRenderer=(...args)=>{
        const r=create(...args);
        return {...r,draw(...params){
          r.draw(...params);
          const row={map:ctx.getImageData(60,36,1,1).data[0],glass:actual()};
          if(mode==='callback')stale.push(row);
          if(mode==='immediate')synced.push(row);
        }};
      };
      const h=GlassHost.create(glass,{frame(){
        if(mode==='callback'&&index<colors.length){paint(colors[index++]);h.setBackdrop(map)}
        return {passes:[pass]};
      }});
      paint(81);h.setBackdrop(map);
      const next=()=>new Promise(requestAnimationFrame);
      while(index<colors.length){await next();if(h.status==='fallback')throw Error('GPU unavailable')}
      mode='idle';await next();await next();
      for(const c of colors){
        const ts=await next();
        paint(c);h.setBackdrop(map);mode='immediate';h.renderNow(ts);mode='idle';
      }
      h.dispose();
      return {stale:stale.slice(0,colors.length),synced};
    });
    assert(summary.stale.length===8 && summary.stale.every(({map,glass})=>map!==glass));
    assert(summary.synced.length===8&&summary.synced.every(({map,glass})=>map===glass));
    return summary;
  } finally { await probePage.close(); }
}
async function stationary(page) {
  // Compare before and after 12 actual animation opportunities.
  const frames = await page.evaluate(async()=>{
    const before=stats.draws;
    for(let i=0;i<12;i++) await new Promise(requestAnimationFrame);
    return stats.draws-before;
  });
  assert.equal(frames,0,'unexpected idle work');
}
function placement({matrix,world:[x,y,w,h]}) {
  assert.equal(x+y,0);
  const [s,b,c,d,t,f,u,v,z] = matrix;
  assert.deepEqual([b,c,d,f,z],[0,0,0,0,1]);
  assert.equal(s,t);
  // Check against the forward CSS layout: 65% on x and 50% on y.
  assert.ok(Math.abs((w*.65*s+u)-1200*.65)<1e-6);
  assert.ok(Math.abs((h*.5*s+v)-760*.5)<1e-6);
  assert.ok(Math.min(Math.abs(w*s-1200),Math.abs(h*s-760))<1e-6);
  assert.ok(u>=-1e-6 && v>=-1e-6);
}
(async()=>{
  const browser = await chromium.launch({channel,headless:true});
  try {
    const order=await ordering(browser);
    const page = await open(browser);
    const read = () => page.evaluate(()=>({...stats,status:host.status}));
    const button = page.getByRole('button');
    const first = await read();
    assert.equal(first.status,'ready');
    assert.equal(first.uploads,1);
    placement(first);
    await stationary(page);
    await page.evaluate(()=>{for(let i=0;i<30;i++) host.invalidate();});
    await page.waitForFunction(n=>stats.draws>n,first.draws);
    assert.equal((await read()).draws,first.draws+1,'notifications should coalesce');
    await page.setViewportSize({width:340,height:780});
    await page.waitForFunction(()=>stats.world[2]<340);
    placement(await read());
    assert.equal((await read()).uploads,1);
    await button.focus();
    await page.keyboard.down('Space');
    await page.waitForFunction(()=>stats.press===1);
    await stationary(page);
    assert.equal((await read()).uploads,1);
    await page.keyboard.up('Space');
    await page.waitForFunction(()=>stats.uploads===2 && stats.press===0);
    await stationary(page);
    await page.emulateMedia({reducedMotion:'reduce'});
    await button.hover();
    await page.mouse.down();
    await page.waitForFunction(()=>stats.press===1);
    await stationary(page);
    await page.mouse.up();
    await page.waitForFunction(()=>stats.press===0 && stats.uploads===3);
    await page.emulateMedia({forcedColors:'active'});
    await page.waitForFunction(()=>host.status==='solid');
    await button.click();
    await stationary(page);
    assert.equal((await read()).uploads,3);
    await page.emulateMedia({forcedColors:'none'});
    await page.waitForFunction(()=>host.status==='ready' && stats.uploads===4);
    const canLose = await page.evaluate(()=>{
      window.lose = overlay.getContext('webgl2').getExtension('WEBGL_lose_context');
      lose?.loseContext();
      return !!lose;
    });
    if (canLose) {
      await page.waitForFunction(()=>host.status==='lost');
      await button.click();
      assert.equal((await read()).uploads,4);
      await page.evaluate(()=>lose.restoreContext());
      await page.waitForFunction(()=>host.status==='ready' && stats.uploads===5);
      assert.equal((await read()).created,2);
    }
    const sameFrame = await page.evaluate(()=>{
      const before={...stats};
      const brush=paper.getContext('2d');
      brush.fillStyle='#092743';
      brush.fillRect(0,0,40,40);
      host.setBackdrop(paper);
      host.renderNow();
      return [stats.uploads-before.uploads,stats.draws-before.draws];
    });
    assert.deepEqual(sameFrame,[1,1],'renderNow must draw before returning');
    await stationary(page);
    await page.evaluate(()=>host.setBackdrop(document.createElement('img')));
    await page.waitForFunction(()=>host.status==='fallback');
    await page.evaluate(()=>host.setBackdrop(paper));
    await page.waitForFunction(()=>host.status==='ready');
    await page.evaluate(()=>{host.dispose();host.dispose();host.invalidate();});
    await stationary(page);
    const final = await read();
    assert.equal(final.disposed,1);
    assert.equal(final.status,'disposed');
    const css = await open(browser,true);
    assert.equal(await css.evaluate(()=>host.status),'fallback');
    await css.getByRole('button').click();
    assert.match(await css.locator('output').innerText(),/暖色斜纹/);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({browser:browser.version(),dpr:2,cover:true,static:true,sameFrame:true,order,
      restore:canLose?'passed':'extension unavailable',cssFallback:true,errors},null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
