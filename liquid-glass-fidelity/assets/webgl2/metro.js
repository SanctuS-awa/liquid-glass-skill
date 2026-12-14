(() => {
  'use strict';
  const $=s=>document.querySelector(s),map=$('#map'),glass=$('#glass'),bubble=$('#bubble');
  const run=$('#run'),theme=$('#theme'),zoom=$('output');
  // The city is static until a pan, zoom, resize or palette change.
  // Trains and station names are composited into the visible map on demand.
  const cache=document.createElement('canvas'),base=cache.getContext('2d',{alpha:false});
  const ctx=map.getContext('2d',{alpha:false});
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const solids=['(prefers-reduced-transparency: reduce)','(prefers-contrast: more)','(forced-colors: active)'].map(q=>matchMedia(q));
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  let w=0,h=0,bw,bh,dpr,ppu,ratioX,ratioY,level=0,cx=0,cy=0;
  let bx=0,by=0,night=false,p=palette(false),selected,paused=motion.matches,elapsed=0;
  let gesture,touch,ignoreClick=false,focusPress=false,raf=0,last=0,renderer,lost=false,failed=false;
  let staleCity=true,staleScene=true,staleTexture=true;
  const spring={value:0,velocity:0};
  // City coordinates -> CSS pixels. Keep independent texture ratios for fractional DPR.
  const project=({x,y})=>[(x-cx)*ppu+w/2,(y-cy)*ppu+h/2];
  function invalidate(city=false,scene=false){
    staleCity ||= city;
    staleScene ||= scene;
    if(!raf&&!document.hidden)raf=requestAnimationFrame(draw);
  }
  function place(x,y){
    const left=bw*.55+3,top=bh*.55+4;
    bx=w<2*left?w/2:clamp(x,left,w-left);
    by=h<2*top?h/2:clamp(y,top,h-top);
    // Keep the label clear of the fixed zoom control.
    const z=$('.zoom').getBoundingClientRect(),r=map.getBoundingClientRect();
    if(bx+bw*.54>z.left-r.left-4&&by+bh*.54>z.top-r.top-4){
      const maxX=z.left-r.left-bw*.54-5,maxY=z.top-r.top-bh*.54-5;
      if(maxX>=left&&(bx-maxX<by-maxY||maxY<top))bx=maxX;
      else if(maxY>=top)by=maxY;
    }
    $('#tips').style.visibility=by+bh*.55>h-66&&bx-bw*.55<210?'hidden':'visible';
    invalidate();
  }
  function locate(){
    let nearest,dist=Infinity;
    for(const s of stations){
      const [x,y]=project(s);
      const delta=(x-bx)**2+(y-by)**2;
      if(delta<dist){dist=delta;nearest=s}
    }
    const skip=dist<=(bh*.52)**2?nearest:null;
    if(selected!==skip){selected=skip;staleScene=true}
    if(bubble.dataset.station!==nearest.name){
      bubble.dataset.station=nearest.name;
      bubble.querySelector('b').textContent=nearest.name;
      bubble.querySelector('small').textContent=nearest.en;
      bubble.setAttribute('aria-label','最近站，'+nearest.name+'。点按吸附，方向键移动');
    }
    return nearest;
  }
  function view(){
    ppu=Math.max(.76,Math.min(1.25,w/1290,h/660))*Math.pow(1.25,level);
    cx=clamp(cx,-950,950);cy=clamp(cy,-528,528);
    zoom.value=Math.round(Math.pow(1.25,level)*100)+'%';
    $('#plus').disabled=level>=4;$('#minus').disabled=level<=-2;
    invalidate(true);
  }
  function changeLevel(dir){
    if(gesture)return;
    const old=ppu;
    level=clamp(level+dir,-2,4);view();
    cx+=(bx-w/2)*(1/old-1/ppu);cy+=(by-h/2)*(1/old-1/ppu);
    view();
  }
  function reset(){
    end(null,false);level=0;cx=cy=0;view();place(w/2,h/2);
  }
  function layout(){
    const r=map.getBoundingClientRect(),newDpr=Math.min(devicePixelRatio,2);
    if(!r.width||!r.height)return;
    if(r.width===w&&r.height===h&&newDpr===dpr&&bw===bubble.offsetWidth&&bh===bubble.offsetHeight)return;
    end(null,false);
    const fx=w?bx/w:.5,fy=h?by/h:.5;
    w=r.width;h=r.height;dpr=newDpr;bw=bubble.offsetWidth;bh=bubble.offsetHeight;
    for(const node of [cache,map,glass]){
      node.width=Math.max(1,Math.round(w*dpr));node.height=Math.max(1,Math.round(h*dpr));
    }
    ratioX=map.width/w;ratioY=map.height/h;
    view();place(w*fx,h*fy);
  }
  function updateScene(){
    if(staleCity){
      base.setTransform(1,0,0,1,0,0);base.fillStyle=p.ground;
      base.fillRect(0,0,cache.width,cache.height);
      base.setTransform(ratioX*ppu,0,0,ratioY*ppu,ratioX*(w/2-cx*ppu),ratioY*(h/2-cy*ppu));
      paintCity(base,p,ppu);
      staleCity=false;staleScene=true;
    }
    if(staleScene){
      ctx.resetTransform();ctx.drawImage(cache,0,0);
      ctx.setTransform(ratioX,0,0,ratioY,0,0);
      paintTrains(ctx,project,elapsed,p);
      paintNames(ctx,p,project,ppu,selected,w,h);
      staleScene=false;staleTexture=true;
    }
  }
  function status(value){
    if(glass.dataset.glass===value)return;
    glass.dataset.glass=value;
    $('#tips').textContent=value==='ready'?'拖动气泡查站，点按吸附':'实色模式 · 拖动查站';
  }

  // Sample a guarded region of the same composited map, at native resolution.
  // Use a fixed allocation for the entire press range, including spring overshoot.
  const region=document.createElement('canvas'),regionCtx=region.getContext('2d',{alpha:false});
  let sourceX=-1,sourceY=-1;
  function syncTexture(){
    // Preserve the mip grid near the focus, even when a source side has odd pixels.
    const grid=128,border=2*bh;
    function axis(size,center,span,ratio){
      const wanted=(span+2*border)*1.1*ratio;
      const slack=Math.max(0,Math.floor((size-wanted)/(2*grid))*2*grid);
      const origin=clamp(Math.round((center*ratio-(size-slack)/2)/grid)*grid,0,slack);
      return [origin,size-slack];
    }
    const [x,tw]=axis(map.width,bx,bw,ratioX);
    const [y,th]=axis(map.height,by,bh,ratioY);
    if(!staleTexture&&x===sourceX&&y===sourceY)return;
    if(tw===map.width&&th===map.height)renderer.setBackdrop(map);
    else{
      if(region.width!==tw)region.width=tw;
      if(region.height!==th)region.height=th;
      regionCtx.drawImage(map,x,y,tw,th,0,0,tw,th);
      renderer.setBackdrop(region);
    }
    sourceX=x;sourceY=y;staleTexture=false;
  }
  function paintOverlay(shape){
    if(lost||failed)return;
    if(solids.some(q=>q.matches)){status('solid');return}
    try{
      if(!renderer){renderer=createGlassRenderer(glass);staleTexture=true}
      syncTexture();
      renderer.draw([shape],{variant:'clear'},[0,0,w,h],[ratioX,0,0,0,ratioY,0,-sourceX,-sourceY,1],{mesh:'compact'});
      if(!lost)status('ready');
    }catch(error){
      failed=true;status('fallback');
      console.warn('玻璃不可用，已改用实色站名',error.message);
    }
  }
  function draw(time){
    raf=0;
    if(document.hidden||!w||!h){last=0;return}
    const dt=last?Math.max(0,(time-last)/1000):0;
    if(!paused&&dt){elapsed+=dt;staleScene=true}
    locate();
    const held=Number(gesture?.target===bubble||focusPress);
    if(motion.matches)Object.assign(spring,{value:held,velocity:0});
    const moving=GlassMotion.step(spring,held,dt,22,.72);
    if(!held&&!moving)touch=null;
    const scale=motion.matches?1:1+.067*spring.value;
    const width=bw*scale,height=bh*scale;
    const contact=touch?.sample(time,map,w,h,motion.matches);
    bubble.style.transform='translate('+(bx-bw/2)+'px,'+(by-bh/2)+'px) scale('+scale+')';
    // Upload and draw in this RAF so moving trains cannot lag inside the glass.
    updateScene();
    paintOverlay({x:bx-width/2,y:by-height/2,width,height,radius:height/2,
      press:spring.value,restArea:bw*bh,contact});
    const animate=!paused||moving||(contact&&contact.progress<1);
    last=animate?time:0;
    if(animate)invalidate();
  }
  function start(e){
    if(!e.isPrimary||e.button!==0||gesture)return;
    gesture={id:e.pointerId,target:e.currentTarget,x:e.clientX,y:e.clientY,bx,by,cx,cy,moved:false};
    if(e.currentTarget===bubble){touch=new GlassContact(e);ignoreClick=false}
    e.currentTarget.setPointerCapture(e.pointerId);invalidate();
  }
  function move(e){
    const s=gesture;if(!s||e.pointerId!==s.id)return;
    const dx=e.clientX-s.x,dy=e.clientY-s.y;
    if(s.target===bubble){touch.move(e);invalidate()}
    if(!s.moved&&Math.hypot(dx,dy)<3)return;
    s.moved=true;
    if(s.target===bubble)place(s.bx+dx,s.by+dy);
    else{cx=s.cx-dx/ppu;cy=s.cy-dy/ppu;view()}
  }
  function end(e,commit){
    const s=gesture;
    if(!s||(e&&s.id!==e.pointerId))return;
    if(commit)move(e);
    gesture=null;
    if(s.target===bubble)ignoreClick=s.moved||!commit;
    if(s.target.hasPointerCapture(s.id))s.target.releasePointerCapture(s.id);
    // A cancelled gesture restores both the bubble position and the map view.
    if(!commit){
      cx=s.cx;cy=s.cy;view();place(s.bx,s.by);
    }
    invalidate();
  }
  for(const target of [map,bubble]){
    target.addEventListener('pointerdown',start);target.addEventListener('pointermove',move);
    for(const type of ['pointerup','pointercancel','lostpointercapture'])
      target.addEventListener(type,e=>end(e,type==='pointerup'));
  }
  bubble.addEventListener('click',e=>{
    if(e.detail&&ignoreClick){ignoreClick=false;return}
    const station=locate();
    place(...project(station));
    cx=station.x-(bx-w/2)/ppu;cy=station.y-(by-h/2)/ppu;
    view();
  });
  bubble.addEventListener('keydown',e=>{
    if(e.key==='Enter'||e.key===' '){focusPress=true;invalidate();return}
    if(e.key==='Home'){e.preventDefault();reset();return}
    if(e.key==='Escape'){cancel();return}
    const dir={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if(!dir||gesture)return;
    e.preventDefault();const step=e.shiftKey?48:12;
    place(bx+dir[0]*step,by+dir[1]*step);
  });
  function cancel(){focusPress=false;end(null,false);invalidate()}
  bubble.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter'){focusPress=false;invalidate()}});
  bubble.addEventListener('blur',()=>{if(gesture?.target!==map)cancel()});window.addEventListener('blur',cancel);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){cancelAnimationFrame(raf);raf=last=0;cancel()}else invalidate();
  });
  function setPaused(stop){
    paused=stop;last=0;
    run.querySelector('use').setAttribute('href',paused?'#play':'#pause');
    run.title=paused?'播放列车':'暂停列车';run.setAttribute('aria-label',run.title);
    invalidate();
  }
  run.onclick=()=>setPaused(!paused);
  theme.onclick=()=>{
    night=!night;document.body.classList.toggle('night',night);
    theme.setAttribute('aria-pressed',String(night));
    theme.title=night?'切换为日间':'切换为夜色';
    p=palette(night);invalidate(true);
  };
  $('#home').onclick=reset;$('#plus').onclick=()=>changeLevel(1);$('#minus').onclick=()=>changeLevel(-1);
  motion.onchange=()=>setPaused(motion.matches);
  for(const q of solids)q.onchange=()=>invalidate();
  glass.addEventListener('webglcontextlost',e=>{
    e.preventDefault();lost=true;renderer=null;status('lost');
  });
  glass.addEventListener('webglcontextrestored',()=>{
    failed=lost=false;invalidate();
  });
  const resize=new ResizeObserver(layout);resize.observe(map);resize.observe(bubble);
  function watchDpr(){
    matchMedia('(resolution: '+devicePixelRatio+'dppx)').addEventListener('change',watchDpr,{once:true});
    layout();
  }
  watchDpr();setPaused(paused);
  window.addEventListener('pagehide',e=>{
    if(!e.persisted){cancelAnimationFrame(raf);resize.disconnect();renderer?.dispose()}
  });
})();
