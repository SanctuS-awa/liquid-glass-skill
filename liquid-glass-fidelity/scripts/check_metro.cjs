'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const path=require('node:path');
// node scripts/check_metro.cjs [--html one-file.html] [--out new-directory] [--channel msedge]
const {values:{channel,out,html}}=require('node:util').parseArgs({options:{
  channel:{type:'string',default:'chrome'},out:{type:'string'},html:{type:'string'}}});
const entry=html?path.resolve(html):path.join(__dirname,'../assets/webgl2/metro.html');
const destination=out && path.resolve(out);
if(destination)fs.mkdirSync(destination);
const url=pathToFileURL(entry).href;
const output=name=>path.join(destination,name);
const report={entry:path.basename(entry),cases:[],errors:[],external:[]};
function install(blocked){
  const stats=window.stats={uploads:0,draws:0,aspects:[],positionError:0,sourceError:0,maxRegionOverflow:0};
  if(blocked){
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return type==='webgl2'?null:get.call(this,type,...args)};
    return;
  }
  let create,contour;
  Object.defineProperty(window,'GlassContour',{get(){return contour},set(c){
    contour={...c,membrane(...args){stats.aspects.push(args.slice(0,3));return c.membrane(...args)}};
  }});
  Object.defineProperty(window,'createGlassRenderer',{get(){return create},set(factory){
    create=(overlay,...args)=>{
      const renderer=factory(overlay,...args);
      let image,latest;
      window.probe=()=>{
        const [shapes,prefs,world,matrix,opts]=latest;
        // Derive the reference from the visible map, never from the renderer's crop.
        const map=document.querySelector('#map'),rect=map.getBoundingClientRect();
        const s=shapes[0],rx=map.width/rect.width,ry=map.height/rect.height;
        const x=Math.floor(s.x*rx),y=Math.floor(s.y*ry),w=Math.floor(s.width*rx),h=Math.floor(s.height*ry);
        const gl=overlay.getContext('webgl2');
        const source=map.getContext('2d').getImageData(x,y,w,h).data;
        const full=[rx,0,0,0,ry,0,0,0,1];
        function render(extra,transform=matrix){
          renderer.draw(shapes,{...prefs,...extra},world,transform,opts);
          const a=new Uint8Array(w*h*4);
          gl.readPixels(x,overlay.height-y-h,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
          return a;
        }
        const original=render({}),rays=render({view:'rays'});
        const straight=render({ior:1,strength:0,roughness:0});
        const noOffset=render({view:'rays',strength:0});
        // Replay the identical shape, press and touch on the full map. Only the
        // backdrop and texture origin change. Restore the application upload.
        renderer.setBackdrop(map);
        const reference=render({},full);
        const flatReference=render({ior:1,strength:0,roughness:0},full);
        const fullRays=render({view:'rays'},full);
        renderer.setBackdrop(image);
        renderer.draw(...latest);
        const hash=a=>a.reduce((v,n)=>Math.imul(v^n,16777619),2166136261)>>>0;
        let flatSum=0,flatMax=0,flatAboveOne=0,fullSum=0,fullMax=0,inside=0,alphaDiff=0;
        for(let n=0;n<original.length;n+=4){
          if(original[n+3]!==reference[n+3])alphaDiff++;
          if(Math.max(original[n+3],reference[n+3])<128)continue;
          inside++;
          for(let c=0;c<3;c++){
            const flat=Math.abs(straight[n+c]-flatReference[n+c]);
            const rgb=Math.abs(original[n+c]-reference[n+c]);
            flatSum+=flat;flatMax=Math.max(flatMax,flat);if(flat>1)flatAboveOne++;
            fullSum+=rgb;fullMax=Math.max(fullMax,rgb);
          }
        }
        let count=0,moved=0,changed=0,difference=0,rayMax=0,zeroMax=0;
        let shiftError=Array(25).fill(0),matches=0;
        // A flat, non-refracting replay should match decoded map pixels at zero translation.
        for(let j=4;j<h-4;j++)for(let i=4;i<w-4;i++){
          const k=((h-j-1)*w+i)*4;
          if(rays[k+3]!==255)continue;
          count++;
          zeroMax=Math.max(zeroMax,noOffset[k+2]);
          const displacement=rays[k+2]*s.height/255;
          if(displacement>2)moved++;
          rayMax=Math.max(rayMax,displacement);
          let diff=0;
          for(let c=0;c<3;c++)diff+=Math.abs(original[k+c]-straight[k+c]);
          if(diff>60)changed++;
          difference+=diff;
          if(i<w*.14||i>w*.86||j<h*.1||j>h*.9)continue;
          matches++;
          for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
            const l=((j+dy)*w+i+dx)*4,index=5*(dy+2)+dx+2;
            for(let c=0;c<3;c++)shiftError[index]+=Math.abs(straight[k+c]-source[l+c]);
          }
        }
        shiftError=shiftError.map(v=>v/(matches*3));
        const best=shiftError.indexOf(Math.min(...shiftError));
        return {dpr:devicePixelRatio,ratio:[rx,ry],viewport:[innerWidth,innerHeight],world:world.slice(2),
          zoom:document.querySelector('output').value,station:document.querySelector('#bubble').dataset.station,
          map:[map.width,map.height],upload:[image.width,image.height],origin:[-matrix[6],-matrix[7]],
          fullRayHash:hash(fullRays),flatMax,flatAboveOneRatio:flatAboveOne/(inside*3),flatMAE:flatSum/(inside*3),fullMax,fullMAE:fullSum/(inside*3),alphaDiff,
          sourceHash:hash(source),glassHash:hash(original),rayHash:hash(rays),press:s.press,
          samples:count,nonzeroGt2px:moved,changedRgbSumGt60:changed,meanRgbDelta:+(difference/count/3).toFixed(3),
          maxRayCssPx:+rayMax.toFixed(2),zeroMax,registrationSamples:matches,
          bestTextureTranslation:[best%5-2,Math.floor(best/5)-2],zeroShiftMAE:+shiftError[12].toFixed(3),
          nextBestMAE:+shiftError.filter((_,i)=>i!==best).sort((a,b)=>a-b)[0].toFixed(3),glError:gl.getError()};
      };
      return {...renderer,
        setBackdrop(src){stats.uploads++;image=src;renderer.setBackdrop(src)},
        draw(shapes,prefs,world,m,opts){
          latest=[shapes,prefs,world,m,opts];
          renderer.draw(...latest);stats.draws++;
          const r=overlay.getBoundingClientRect(),b=document.querySelector('#bubble').getBoundingClientRect(),s=shapes[0];
          stats.press=s.press;
          stats.positionError=Math.max(stats.positionError,Math.abs(s.x-b.left+r.left),Math.abs(s.y-b.top+r.top),Math.abs(s.width-b.width),Math.abs(s.height-b.height));
          const map=document.querySelector('#map');
          const x=-m[6],y=-m[7];
          stats.sourceError=Math.max(stats.sourceError,Math.abs(m[0]*r.width-map.width),Math.abs(m[4]*r.height-map.height),
            Math.abs(x-Math.round(x)),Math.abs(y-Math.round(y)));
          stats.maxRegionOverflow=Math.max(stats.maxRegionOverflow,-x,-y,
            x+image.width-map.width,y+image.height-map.height,
            x-s.x*m[0],y-s.y*m[4],
            (s.x+s.width)*m[0]-x-image.width,(s.y+s.height)*m[4]-y-image.height);
        }
      };
    };
  }});
}
const settle=(page,n=3)=>page.evaluate(async n=>{for(let i=0;i<n;i++)await new Promise(requestAnimationFrame)},n);
async function open(browser,blocked=false,dpr=1,width=1440,height=890,reduce=false){
  const page=await browser.newPage({offline:true,viewport:{width,height},deviceScaleFactor:dpr,hasTouch:true,reducedMotion:reduce?'reduce':'no-preference'});
  page.setDefaultTimeout(6500);
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('request',r=>{if(!r.url().startsWith('file:'))report.external.push(r.url())});
  await page.addInitScript(install,blocked);
  await page.goto(url);
  await page.waitForSelector('#glass[data-glass='+(blocked?'fallback':'ready')+']',{state:'attached'});
  await settle(page);
  return page;
}
async function probe(page,name,cdp){
  await settle(page);
  const result=await page.evaluate(()=>probe());
  report.cases.push({name,...result});
  if(destination && cdp){
    // Playwright's screenshot helper can clear an existing emulated device scale.
    const {data}=await cdp.send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(output(name+'.png'),Buffer.from(data,'base64'));
  }else if(destination)await page.screenshot({path:output(name+'.png')});
  console.log(name,JSON.stringify(result));
  return result;
}
const box=async p=>p.locator('#bubble').boundingBox();
const move=async(p,dx,dy)=>{
  const b=await box(p);
  const x=b.x+b.width*.4,y=b.y+b.height*.46;
  await p.mouse.move(x,y);await p.mouse.down();
  await p.mouse.move(x+dx,y+dy,{steps:8});
};
const release=async p=>{await p.mouse.up();await p.waitForFunction(()=>stats.press===0);await settle(p)};
(async()=>{
  const browser=await chromium.launch({channel,headless:true});
  report.browser=browser.version();
  try{
    const page=await open(browser);
    report.gpu=await page.evaluate(()=>{
      const gl=document.getElementById('glass').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
      return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown';
    });
    const a=await page.evaluate(()=>stats.uploads);
    await settle(page,6);
    const b=await page.evaluate(()=>stats.uploads);
    assert(b>a);report.movingUploads=b-a;
    await page.click('#run');await settle(page);
    const idle=await page.evaluate(()=>stats.draws);await settle(page,7);
    report.idleDraws=await page.evaluate(()=>stats.draws)-idle;
    assert.equal(report.idleDraws,0);
    const day=await probe(page,'day');
    await page.focus('#theme');await page.keyboard.press('Enter');
    const night=await probe(page,'night');
    assert.equal(day.rayHash,night.rayHash);
    assert.notEqual(day.sourceHash,night.sourceHash);assert.notEqual(day.glassHash,night.glassHash);
    await page.click('#theme');
    const start=await box(page);
    await move(page,-96,66);
    await page.waitForFunction(()=>stats.press===1);
    const drag=await probe(page,'drag');
    assert.equal(drag.station,'美术馆');
    await release(page);
    const end=await box(page);
    assert(Math.abs(end.x-start.x+96)<.15&&Math.abs(end.y-start.y-66)<.15);
    await page.mouse.move(150,200);await page.mouse.down();
    report.mapCapture=await page.evaluate(()=>document.getElementById('map').hasPointerCapture(1));
    assert(report.mapCapture);
    await page.mouse.move(190,215);await page.mouse.up();
    await probe(page,'panned');
    await page.click('#home');
    const beforeCancel=await box(page);
    await move(page,104,-65);
    await page.dispatchEvent('#bubble','pointercancel',{pointerId:1});
    await release(page);
    assert.deepEqual(await box(page),beforeCancel);report.cancel='rollback';
    await page.focus('#bubble');await page.keyboard.press('ArrowRight');await settle(page);
    assert.equal((await box(page)).x-beforeCancel.x,12);
    await page.keyboard.press('Enter');await settle(page);
    assert.equal((await box(page)).x,beforeCancel.x);
    report.keyboard='arrow + snap';
    await page.click('#plus');await page.click('#plus');
    await probe(page,'zoom156');
    await page.click('#minus');await page.click('#minus');await page.click('#minus');
    await probe(page,'zoom80');
    await page.setViewportSize({width:1013,height:737});
    await probe(page,'resized');
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:991,height:711,deviceScaleFactor:1.25,mobile:false});
    await page.waitForFunction(()=>document.getElementById('map').width===1239);
    await probe(page,'fractional-dpr',cdp);
    await move(page,160,-78);
    await page.waitForFunction(()=>stats.press===1);
    await probe(page,'fractional-drag',cdp);
    await release(page);
    await page.click('#home');
    await page.evaluate(()=>{window.lose=document.querySelector('#glass').getContext('webgl2').getExtension('WEBGL_lose_context');lose.loseContext()});
    await page.waitForFunction(()=>document.getElementById('glass').dataset.glass==='lost');
    await page.click('#theme');
    await page.evaluate(()=>lose.restoreContext());
    await page.waitForFunction(()=>document.getElementById('glass').dataset.glass==='ready');
    report.restore='restored';await probe(page,'restored',cdp);
    report.desktop=await page.evaluate(()=>stats);
    assert.equal(report.desktop.aspects.length,2,'One shape per renderer, including context recovery');
    await page.close();
    const mobile=await open(browser,false,2,390,844,true);
    assert.equal(await mobile.locator('#run').getAttribute('aria-label'),'播放列车');
    const mobileDay=await probe(mobile,'phone-day');
    await mobile.tap('#theme');
    const mobileNight=await probe(mobile,'phone-night');
    assert.equal(mobileDay.rayHash,mobileNight.rayHash);
    assert.notEqual(mobileDay.glassHash,mobileNight.glassHash);
    const touch=await mobile.context().newCDPSession(mobile);
    const touchPoint=(type,x=0,y=0)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y,id:1}]});
    let initial=await box(mobile);
    await touchPoint('touchStart',190,430);await touchPoint('touchMove',142,497);await settle(mobile);await touchPoint('touchEnd');await settle(mobile);
    const moved=await box(mobile);
    assert(Math.abs((moved.x-initial.x)+48)<1&&Math.abs((moved.y-initial.y)-67)<1);
    report.touch='moved';
    await probe(mobile,'phone-moved');
    report.mobile=await mobile.evaluate(()=>stats);
    await mobile.emulateMedia({forcedColors:'active'});
    await mobile.waitForFunction(()=>document.getElementById('glass').dataset.glass==='solid');
    report.forcedColors='solid';
    await mobile.close();
    const dense=await open(browser,false,2,1440,890);
    await dense.click('#run');
    const denseDay=await probe(dense,'dense-day');
    await move(dense,-584,-310);
    await dense.waitForFunction(()=>stats.press===1);
    const left=await probe(dense,'dense-left');
    await dense.mouse.move(1320,747);
    const right=await probe(dense,'dense-right');
    await release(dense);
    assert(denseDay.upload[0]*denseDay.upload[1]<denseDay.map[0]*denseDay.map[1]);
    assert(left.origin[0]<right.origin[0]&&left.origin[1]<right.origin[1]);
    report.dense=await dense.evaluate(()=>stats);
    await dense.close();
    const fallback=await open(browser,true,1,800,610,true);
    await fallback.click('#theme');assert.equal(await fallback.locator('#theme').getAttribute('aria-pressed'),'true');
    initial=await box(fallback);await move(fallback,-60,30);await fallback.mouse.up();await settle(fallback);
    assert.equal((await box(fallback)).x-initial.x,-60);
    if(destination)await fallback.screenshot({path:output('fallback.png')});
    report.noWebGL='toggle + drag';
    for(const s of [report.desktop,report.mobile,report.dense]){
      assert(s.positionError<.02);assert(s.sourceError<.0001);assert(s.maxRegionOverflow<.0001);
    }
    for(const r of report.cases){
      assert.equal(r.glError,0);
      assert.equal(r.fullRayHash,r.rayHash,r.name);
      assert.equal(r.alphaDiff,0,r.name);
      // Rounded mip coordinates can differ at individual antialiased texels. Keep the peak in the report.
      assert(r.flatMAE<.01&&r.flatAboveOneRatio<.001,r.name+' zero-refraction mismatch');
      assert(r.fullMAE<.15,r.name+' full-map mismatch');
      assert.equal(r.zeroMax,0);assert(r.changedRgbSumGt60>50);assert(r.nonzeroGt2px>100);
      assert.deepEqual(r.bestTextureTranslation,[0,0],r.name);
    }
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
    report.result='passed';console.log('Passed',report.cases.length,'scenes');
  }catch(error){report.result='failed';report.failure=error.stack;throw error}
  finally{if(destination)fs.writeFileSync(output('results.json'),JSON.stringify(report,null,2));await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

