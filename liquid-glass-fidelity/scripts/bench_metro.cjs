// Offline ABBA benchmark of the actual metro page. No files are rewritten.
'use strict';
const {chromium}=require('playwright');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {values:args}=require('node:util').parseArgs({options:{
  channel:{type:'string',default:'chrome'},dpr:{type:'string',default:'2'},
  warmup:{type:'string',default:'20'},samples:{type:'string',default:'96'},
  split:{type:'boolean'},'cpu-only':{type:'boolean'}
}});
const warmup=Number(args.warmup),samples=Number(args.samples),dpr=Number(args.dpr);
if(![warmup,samples].every(n=>Number.isInteger(n)&&n>0)||!(dpr>=1&&dpr<=2))
  throw Error('warmup 和 samples 应为正整数，dpr 在 1 到 2 之间');
const root=join(__dirname,'../assets/webgl2'),url=pathToFileURL(join(root,'metro.html')).href;
const source=readFileSync(join(root,'metro.js'),'utf8');
// Zero slack selects the existing uncropped path on both axes, with an origin of (0,0).
const baseline=source.replace(/const slack=Math\.max\(0,Math\.floor\(\(size-wanted\)[^;]+;/,'const slack=0;');
if(source===baseline)throw Error('地图裁切逻辑已改变，请更新全图对照');

function instrument({warmup,samples,split,cpuOnly}){
  const result=window.metroBench={frames:[]},next=window.requestAnimationFrame.bind(window);
  const now=()=>performance.now(),pending=[];
  let gl,timer,current,index=0,drain=0;

  function wrap(obj,key,label,gpu=false){
    const call=obj[key];
    obj[key]=function(...args){
      if(!current)return call.apply(this,args);
      if(current[label+'CPU']!=null)throw Error('同一帧重复调用 '+key);
      if(key==='setBackdrop'){
        const {width,height}=args[0];
        result.source=[width,height];
        current.beforeUploadCPU=now()-current.start;
      }
      const query=gpu&&timer&&gl.createQuery();
      if(gpu&&timer&&!query)throw Error('GPU 查询创建失败');
      if(query){
        pending.push({query,frame:current,label});
        gl.beginQuery(timer.TIME_ELAPSED_EXT,query);
      }
      const t=now();
      try{return call.apply(this,args)}
      finally{
        current[label+'CPU']=now()-t;
        if(query)gl.endQuery(timer.TIME_ELAPSED_EXT);
      }
    };
  }
  function install(){
    wrap(window,'paintTrains','trains');
    wrap(window,'paintNames','names');
    const factory=window.createGlassRenderer;
    window.createGlassRenderer=(canvas,...args)=>{
      const renderer=factory(canvas,...args);
      gl=canvas.getContext('webgl2');
      const info=gl.getExtension('WEBGL_debug_renderer_info');
      result.gpu=gl.getParameter(info?info.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
      result.map=[canvas.width,canvas.height];
      timer=!cpuOnly&&gl.getExtension('EXT_disjoint_timer_query_webgl2');
      result.timer=cpuOnly?'CPU only':timer?'EXT_disjoint_timer_query_webgl2':'GPU 计时扩展不可用，仅记录 CPU';
      if(timer)gl.getParameter(timer.GPU_DISJOINT_EXT);
      wrap(renderer,'setBackdrop','upload',!split);
      wrap(renderer,'draw','draw',true);
      if(split){
        wrap(gl,'texSubImage2D','tex',true);
        wrap(gl,'generateMipmap','mip',true);
      }
      return renderer;
    };
  }
  function collect(){
    if(!gl)return;
    if(gl.isContextLost()||(timer&&gl.getParameter(timer.GPU_DISJOINT_EXT)))
      throw Error('图形上下文丢失或 GPU 计时中断，请重新运行');
    while(pending.length&&gl.getQueryParameter(pending[0].query,gl.QUERY_RESULT_AVAILABLE)){
      const {query,frame,label}=pending.shift();
      frame[label+'GPU']=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
      gl.deleteQuery(query);
    }
  }
  function sample(draw){
    try{
      if(!index)install();
      collect();
      if(index<warmup+samples){
        current=index<warmup?null:{start:now()};
        draw(1000+index*1000/60); // Identical train positions on native animation callbacks.
        if(!gl||document.querySelector('#glass').dataset.glass!=='ready')
          throw Error('玻璃未就绪，请检查 WebGL 2 和辅助显示设置');
        if(current){
          current.totalCPU=now()-current.start;
          delete current.start;
          result.frames.push(current);
          current=null;
        }
        index++;
        return;
      }
      if(pending.length){
        if(++drain>300)throw Error('GPU 查询未返回');
        return next(()=>sample(draw));
      }
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL 出错，舍弃本轮结果');
      result.done=true;
    }catch(e){
      for(const {query} of pending)gl.deleteQuery(query);
      result.error=e.message;
      result.done=true;
    }
  }
  window.requestAnimationFrame=fn=>fn.name==='draw'?next(()=>sample(fn)):next(fn);
}

function summarize(frames){
  const stats={};
  for(const key of Object.keys(frames[0])){
    const a=frames.map(f=>f[key]).sort((x,y)=>x-y);
    if(!a.every(Number.isFinite))throw Error('缺少计时样本 '+key);
    const at=p=>+a[Math.ceil(a.length*p)-1].toFixed(4);
    stats[key]={mean:+(a.reduce((x,y)=>x+y,0)/a.length).toFixed(4),p50:at(.5),p95:at(.95)};
  }
  return stats;
}

async function run(){
  const browser=await chromium.launch({channel:args.channel,headless:true,args:['--mute-audio']});
  const options={warmup,samples,split:!!args.split,cpuOnly:!!args['cpu-only']};
  const report={browser:browser.version(),dpr,...options,units:'ms',tests:[]};
  try{
    for(const [width,height] of [[1440,890],[390,844]]){
      const test={viewport:[width,height],runs:[]},pool={full:[],crop:[]};
      for(const mode of ['full','crop','crop','full']){
        const page=await browser.newPage({offline:true,viewport:{width,height},deviceScaleFactor:dpr,reducedMotion:'no-preference'});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())});
        await page.addInitScript(instrument,options);
        await page.route('**/metro.js',r=>r.fulfill({contentType:'application/javascript',body:mode==='full'?baseline:source}));
        await page.goto(url);
        await page.waitForFunction(()=>metroBench.done,null,{polling:50,timeout:60000+200*(samples+warmup)});
        const data=await page.evaluate(()=>metroBench);
        await page.close();
        if(data.error||errors.length)throw Error(data.error||errors.join(', '));
        if(data.frames.length!==samples||data.frames.some(f=>f.uploadCPU==null||f.drawCPU==null))
          throw Error('预期每个动画帧各上传、绘制一次');
        const texels=data.source[0]*data.source[1],full=data.map[0]*data.map[1];
        if(mode==='full'?texels!==full:texels>=full)throw Error('对照未分别走全图和裁切路径');
        if(report.gpu&&(report.gpu!==data.gpu||report.timer!==data.timer))throw Error('计时条件发生变化');
        report.gpu=data.gpu;report.timer=data.timer;
        test.runs.push({mode,source:data.source,texels,ms:summarize(data.frames)});
        pool[mode].push(...data.frames);
      }
      test.pooled={full:summarize(pool.full),crop:summarize(pool.crop)};
      report.tests.push(test);
    }
    console.log(JSON.stringify(report,null,2));
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
