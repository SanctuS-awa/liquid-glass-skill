/* Offline host. The wallpaper and the transparent glass are separate canvases.
   Only setBackdrop() gets an image. Shape editing never reads background colours. */
(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const all=selector=>[...document.querySelectorAll(selector)];
  for(const svg of all("svg:not(.icons)")) {
    svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
  }
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
  const pressed=(el,on)=>el.setAttribute("aria-pressed",String(on));
  const modalOpen=()=>!!document.querySelector("dialog[open]");
  const stage=$("stage"), back=$("backdrop"), glass=$("glass"), ink=$("ink");
  const paint=back.getContext("2d",{alpha:false}), pen=ink.getContext("2d");
  const paper=document.createElement("canvas");
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const opaque=matchMedia("(prefers-reduced-transparency: reduce)");
  const contrast=matchMedia("(prefers-contrast: more)");
  const prefs={interactive:true,view:"glass"};
  const defaults=GlassOptics.material;
  const obj={};
  const channels=new Map();
  const press={value:0,velocity:0};
  let renderer,selected="box",wall="silk",seed=0,photo,wallX=0,wallY=0;
  let heldQ=false, disableRefraction=false;
  const bypass=()=>heldQ||disableRefraction;
  let active,contact,pinPoint,sketch=false,original=false,heldB=false;
  let frame=0,previous=0,dirty=true,needsPaper=true,noticeTimer;
  let W=1,H=1,loading=null,revision=0,contextRevision=0;
  let presetRequest=0,readingPreset=false;
  const rnd=()=>crypto.getRandomValues(new Uint32Array(1))[0];

  function tell(text) {
    clearTimeout(noticeTimer);
    $("notice").textContent=text;
    noticeTimer=setTimeout(()=>$("notice").textContent="",2800);
  }
  function request(changed=true) {
    if(changed) {revision++;audit.changed()}
    if(!frame && !document.hidden) frame=requestAnimationFrame(draw);
  }
  function initGL() {
    try {
      renderer=createGlassRenderer(glass);
      contextRevision++;
      stage.classList.remove("unavailable");
      audit.enable(true);$("export").disabled=false;
      $("warning").hidden=true; dirty=true; request();
    } catch(e) {fail(e.message)}
  }
  function fail(message) {
    renderer=null;stage.classList.add("unavailable");
    audit.enable(false);$("export").disabled=true;
    $("warning").textContent=message;
    $("warning").hidden=false;
    request();
  }
  glass.addEventListener("webglcontextlost",e=>{
    e.preventDefault();finish(null,true);
    fail("图形上下文已中断，正在等待浏览器恢复。");
  });
  glass.addEventListener("webglcontextrestored",initGL);

  // Path data is in a square drawing space. Resizing, rotating, and moving are
  // separate operations. Compound subpaths use the even-odd fill rule.
  const circle="M500 0A500 500 0 1 1 499.99 0Z";
  const ring=circle+"M500 255A245 245 0 1 0 500.01 255Z";
  function spline(points) {
    const n=points.length, midpoint=(a,b)=>a.map((v,i)=>Math.round((v+b[i])/2));
    let d="M"+midpoint(points[n-1],points[0]);
    points.forEach((p,i)=>d+="Q"+p+" "+midpoint(p,points[(i+1)%n]));
    return d+"Z";
  }
  function radial(count,radius,rounded=false) {
    const pts=Array.from({length:count},(_,i)=>{
      const a=i*2*Math.PI/count-Math.PI/2,r=radius(i);
      return [Math.round(500+Math.cos(a)*r),Math.round(500+Math.sin(a)*r)];
    });
    return rounded?spline(pts):"M"+pts.join("L")+"Z";
  }
  const presets=[
    ["box","圆角矩形",null,72,51,26,"M210 120H790Q960 120 960 290V710Q960 880 790 880H210Q40 880 40 710V290Q40 120 210 120Z"],
    ["circle","圆形",null,55,55,50,circle],
    ["pill","胶囊",null,83,37,50,"M270 255H730A245 245 0 0 1 730 745H270A245 245 0 0 1 270 255Z"],
    ["diamond","菱形","M500 0L1000 500 500 1000 0 500Z",57,57],
    ["star","五角星",radial(10,i=>i%2?245:500),66,66],
    ["heart","心形","M500 970C470 930 0 590 0 305 C0 25 310 -55 500 178 C690 -55 1000 25 1000 305 C1000 590 530 930 500 970Z",62,61],
    ["flower","花朵",radial(16,i=>i%2?312:555,true),64,64],
    ["ring","圆环",ring,59,59],
    ["blob","水滴","M500 4 C775 272 920 493 920 646 C920 1090 80 1090 80 646 C80 493 225 272 500 4Z",52,62],
    ["clover","四叶草","M500 90C235 -150 -150 235 90 500C-150 765 235 1150 500 910C765 1150 1150 765 910 500C1150 235 765 -150 500 90Z",58,58]
  ];
  for(const [id,label,path,,,,icon] of presets) {
    const button=document.createElement("button");
    button.dataset.shape=id; button.title=label; button.setAttribute("aria-label",label);
    button.innerHTML='<svg viewBox="-40 -40 1080 1080" aria-hidden="true"><path fill-rule="evenodd" d="'+(icon||path)+'"/></svg>';
    button.onclick=()=>selectShape(id);
    $("shapes").append(button);
  }

  function track(input) {
    input.style.setProperty("--v",100*(input.valueAsNumber-input.min)/(input.max-input.min)+"%");
  }
  function bind(group,source,id,label,min,max,step,unit,decimals=0) {
    const row=document.createElement("label");
    row.className="control";row.textContent=label;
    const input=document.createElement("input");
    Object.assign(input,{type:"range",min,max,step,id});
    const out=document.createElement("output");
    input.setAttribute("aria-label",label);
    row.append(input,out);$(group).append(row);
    function refresh() {
      row.hidden=id==="rounding" && !!obj.path;
      const customSize=selected==="custom"&&(id==="width"||id==="height");
      if(id==="width"||id==="height") input.step=customSize?"any":"1";
      input.value=source[id];
      out.value=(customSize?String(+input.valueAsNumber.toFixed(2)):input.valueAsNumber.toFixed(decimals))+unit;
      input.setAttribute("aria-valuetext",out.value);
      track(input);
    }
    channels.set(id,refresh);
    input.oninput=()=>{
      source[id]=input.valueAsNumber;
      if(id==="thickness"||id==="sag") {
        $("sag").max=prefs.thickness;
        prefs.sag=Math.min(prefs.sag,prefs.thickness);
        channels.get("sag")();
      }
      refresh();request();
    };
  }
  bind("geometry",obj,"width","宽度",4,160,1,"%");
  bind("geometry",obj,"height","高度",4,160,1,"%");
  bind("geometry",obj,"rounding","圆角",0,50,1,"%");
  bind("geometry",obj,"rotation","旋转",-180,180,1,"°");
  bind("optical",prefs,"ior","折射率",1,2,.01,"",2);
  bind("optical",prefs,"strength","强度",0,2,.01,"×",2);
  bind("optical",prefs,"thickness","厚度",.20,.80,.01,"",2);
  bind("extra",obj,"expansion","展开倍率",1,6,.001,"×",3);
  $("expansion").title="当前与初态的边界框面积比开平方。控制散射层，不改变折射落点。";
  bind("optical",prefs,"sag","整面拱高",0,prefs.thickness??defaults.thickness,.005,"",3);
  $("sag").title="以圆片静置时的拱高为基准，单位为玻璃短边。设为零可查看平面。";
  bind("extra",prefs,"roughness","粗糙度",0,.40,.001,"",3);
  bind("extra",prefs,"lightAngle","光向",0,360,1,"°");
  function refresh() {
    for(const key of ["width","height"]) {
      $(key).min=Math.max(.125,Math.min(4,Math.floor(obj[key])));
      $(key).max=Math.max(160,Math.ceil(obj[key]));
    }
    channels.forEach(fn=>fn());
    all("[data-shape]").forEach(el=>pressed(el,selected===el.dataset.shape));
    all("[data-variant]").forEach(el=>pressed(el,prefs.variant===el.dataset.variant));
    pressed($("pin"),!!pinPoint);
    $("pin").disabled=!prefs.interactive;
    $("interactive").checked=prefs.interactive;
    request();
  }
  function setHint() {
    const hints={normals:"表面法线 · 红、绿、蓝分别表示 X、Y、Z 方向",
      rays:"折射位移 · 红绿表示方向，蓝色表示距离。将折射率调为 1 可归零。"};
    $("hint").textContent=sketch?"在画布上画一圈，松开自动闭合。按 Esc 取消。":bypass()?"折射已关闭 · 保留原曲面、散射和光照":hints[prefs.view]||"";
    $("hint").hidden=!$("hint").textContent||heldB||original;
    stage.classList.toggle("diagnostic",prefs.view!=="glass");
    stage.classList.toggle("drawing",sketch);
    stage.classList.toggle("showOriginal",heldB||original);
    pressed($("noRefraction"),bypass());
    pressed($("eye"),heldB||original);
    pressed($("draw"),sketch);
  }
  function setView(view) {
    prefs.view=view;original=false;
    all("[data-view]").forEach(el=>pressed(el,view===el.dataset.view));
    setHint(); request(false);
  }
  function chooseFinish(value) {
    prefs.variant=value;
    prefs.roughness=defaults[value].roughness;
    refresh();
  }
  function selectShape(id) {
    const [, ,path,width,height,rounding]=presets.find(p=>p[0]===id);
    selected=id;
    Object.assign(obj,{width,height,rounding:rounding??0,rotation:0,path});
    stopSketch(); refresh();
  }
  function usePath(d,width=60,height=60,x=obj.x,y=obj.y) {
    if(!d) throw Error("路径为空");
    // Validate without executing or inserting any markup from the user.
    GlassContour.build(d,width/height);
    selected="custom";
    Object.assign(obj,{width,height,path:d,rotation:0,x,y,rounding:0});
    stopSketch();refresh();
  }
  function reset() {
    finish(null,true); pinPoint=contact=null;
    heldQ=disableRefraction=false;
    Object.assign(press,{value:0,velocity:0});
    Object.assign(prefs,{ior:defaults.ior,thickness:defaults.thickness,sag:defaults.sag,
      strength:1,interactive:true,lightAngle:defaults.lightAngle});
    obj.x=obj.y=.5;obj.expansion=1;
    $("sag").max=prefs.thickness;
    chooseFinish("regular");selectShape("box");setView("glass");
  }
  function resize() {
    const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight);
    const density=Math.min(window.devicePixelRatio||1,2,4096/Math.max(w,h));
    const width=Math.max(1,Math.round(w*density)),height=Math.max(1,Math.round(h*density));
    if(w===W&&h===H&&back.width===width&&back.height===height) return;
    finish(null,true);
    W=w;H=h;
    for(const c of [back,glass,ink]) {
      c.width=width; c.height=height;
    }
    pen.setTransform(ink.width/W,0,0,ink.height/H,0,0);
    needsPaper=dirty=true;request();
  }
  function watchDensity() {
    const density=matchMedia("(resolution: "+window.devicePixelRatio+"dppx)");
    density.addEventListener("change",()=>{watchDensity();resize()},{once:true});
  }
  function background() {
    const w=back.width,h=back.height;
    if(wall!=="photo"&&needsPaper) {
      paper.width=w;paper.height=h;
      Wallpapers.paint(paper.getContext("2d"),wall,seed);needsPaper=false;
    }
    const image=wall==="photo"?photo:paper;
    const scale=Math.max(w/image.width,h/image.height)*$("zoom").valueAsNumber/100;
    const dw=image.width*scale,dh=image.height*scale;
    const mx=Math.max(0,dw-w)*.5,my=Math.max(0,dh-h)*.5;
    wallX=clamp(wallX,-mx/w,mx/w);wallY=clamp(wallY,-my/h,my/h);
    paint.fillStyle="#25252b";paint.fillRect(0,0,w,h);
    paint.drawImage(image,wallX*w-mx,wallY*h-my,dw,dh);
    renderer?.setBackdrop(back);dirty=false;
  }
  function zoom(reset=false) {
    if(reset) {
      // Cancel only a pan of the previous crop. Glass presses, pins and
      // sketches are independent of the wallpaper.
      if(active?.kind==="wall") finish(null,true);
      wallX=wallY=0;$("zoom").value=100;
    }
    const text=$("zoom").value+"%";
    $("zoom").setAttribute("aria-valuetext",text);
    $("zoomReset").textContent=text;
    $("zoomReset").setAttribute("aria-label","还原壁纸缩放和位置，当前 "+text);
    track($("zoom"));dirty=true;request();
  }
  // Only one local decode owns the busy state and blob URL. A superseded
  // image is detached even when the browser has not settled decode() yet.
  function endLoad(keep=false) {
    if(!loading) return;
    const {img,url}=loading;
    loading=null;
    $("import").removeAttribute("aria-busy");
    if(!keep) img.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
  function setWall(id) {
    endLoad();
    wall=id;
    needsPaper=true;
    all("[data-wall]").forEach(el=>pressed(el,id===el.dataset.wall));
    zoom(true);
  }
  function thumbnail(id,label) {
    const el=document.createElement("button"), canvas=document.createElement("canvas");
    el.title=label;el.setAttribute("aria-label",label);el.dataset.wall=id;
    canvas.width=160;canvas.height=100;
    el.append(canvas);el.onclick=()=>setWall(id);
    $("walls").append(el);return canvas;
  }
  const imported=thumbnail("photo","本地壁纸");
  imported.parentElement.hidden=true;
  for(const {id,label} of Wallpapers.items) Wallpapers.paint(thumbnail(id,label).getContext("2d"),id,0);
  async function loadFile(file) {
    if(!file||modalOpen()) return;
    endLoad();
    if(!file.size) return tell("图片文件为空，请重新选择。");
    const img=new Image();
    let url;
    try {
      url=URL.createObjectURL(file);
      loading={img,url};$("import").setAttribute("aria-busy","true");
      img.src=url; await img.decode();
      if(loading?.img!==img||modalOpen()) return;
      if(!img.naturalWidth||!img.naturalHeight) throw Error("empty");
      // A decoded SVG containing foreignObject can still taint a canvas.
      // Check read access on a disposable thumbnail before touching either
      // live canvas. No sampled colors are used in the material.
      const test=document.createElement("canvas");
      test.width=imported.width;test.height=imported.height;
      const candidate=test.getContext("2d");
      candidate.drawImage(img,0,0,test.width,test.height);
      candidate.getImageData(0,0,1,1);
      const ctx=imported.getContext("2d");
      ctx.clearRect(0,0,test.width,test.height);ctx.drawImage(test,0,0);
      endLoad(true);
      photo=img;
      imported.parentElement.hidden=false;
      $("walls").scrollLeft=0;
      setWall("photo");tell("已载入本地壁纸");
    } catch(error) {
      if(!url||loading?.img===img) tell(error.name==="SecurityError"
        ?"浏览器不允许读取这张图片，请先将它另存为 PNG。"
        :"无法载入图片，请选择浏览器支持的完整图片文件。");
    } finally {
      if(loading?.img===img) endLoad();
    }
  }
  function geometry() {
    return GlassPreset.geometry(obj,W,H);
  }
  function sample(now) {
    const b=geometry();
    const target=Number(prefs.interactive&&(active?.kind==="glass"||!!pinPoint));
    if(reduced.matches||!prefs.interactive) Object.assign(press,{value:target,velocity:0});
    else if(GlassMotion.step(press,target,Math.min(.05,(now-previous)/1000),24,.82)) request(false);
    previous=now;b.press=clamp(press.value,0,1);
    if(!active&&!pinPoint&&!b.press) contact=null;
    if(pinPoint&&active?.kind!=="glass") {
      // The stored contact is in unrotated shape coordinates. Keep it on
      // the same material point as the user rotates or resizes the glass.
      b.contact=GlassPreset.contact(b,pinPoint,obj.x*W,obj.y*H);
    } else if(contact&&prefs.interactive) {
      b.contact=contact.sample(now,stage,W,H,reduced.matches);
      if(b.contact?.progress<1) request(false);
    }
    prefs.reducedTransparency=opaque.matches;
    prefs.increasedContrast=contrast.matches;
    return b;
  }
  function render(b,view=prefs.view,override) {
    const transform=[back.width/W,0,0,0,back.height/H,0,0,0,1];
    renderer.draw([b],{...prefs,view,strength:bypass()?0:prefs.strength,...override},[0,0,W,H],transform);
  }
  function draw(now) {
    frame=0;
    if(dirty) background();
    if(renderer) render(sample(now));
  }
  async function prepareAudit() {
    // Wait for the same spring used by the live view. All diagnostic passes
    // then share one geometry and contact sample, without advancing time.
    const deadline=performance.now()+4000;
    const version=revision;
    for(;;) {
      if(!renderer) throw Error("请先启用 WebGL 2。");
      if(loading) throw Error("正在载入壁纸，请稍后核对。");
      if(readingPreset) throw Error("正在读取预设，请稍后核对。");
      if(active||sketch) throw Error("请先完成手绘或拖动。需要持续按压时，请开启保持按压。");
      if(version!==revision) throw Error("等待期间画面已更新，请重新记录。");
      if(document.hidden||performance.now()>deadline) throw Error("画面尚未稳定，请稍后重试。");
      if(reduced.matches||!prefs.interactive||(!press.velocity&&press.value===Number(!!pinPoint))) break;
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }
    if(dirty) background();
    const b=sample(performance.now());
    const state={
      context:contextRevision,stage:[W,H],buffer:[back.width,back.height],dpr:devicePixelRatio,
      shape:selected,center:[obj.x,obj.y],size:[obj.width,obj.height],rounding:obj.rounding,
      rotation:obj.rotation,expansion:obj.expansion,pressure:b.press,contact:b.contact||null,
      interactive:prefs.interactive,variant:prefs.variant,ior:prefs.ior,strength:prefs.strength,
      bypass:bypass(),thickness:prefs.thickness,sag:prefs.sag,roughness:prefs.roughness,
      lightAngle:prefs.lightAngle,reducedTransparency:prefs.reducedTransparency,
      increasedContrast:prefs.increasedContrast
    };
    return {
      state,shape:b,path:b.path,wallpaper:{source:wall,seed:wall==="photo"?null:seed,
        crop:[$("zoom").valueAsNumber,wallX,wallY]},
      valid:()=>revision===version&&!!renderer&&!loading&&!readingPreset,
      render(view,override,shape=b) {
        if(view==="wallpaper") return back;
        render(shape,view==="current"?prefs.view:view,override);
        return glass;
      }
    };
  }

  function relative(e) {
    const rect=stage.getBoundingClientRect();
    return [clamp((e.clientX-rect.left)*W/rect.width,0,W),clamp((e.clientY-rect.top)*H/rect.height,0,H)];
  }
  function localPoint(b,x,y) {
    const a=-obj.rotation*Math.PI/180;
    const rx=x-obj.x*W,ry=y-obj.y*H;
    return [rx*Math.cos(a)-ry*Math.sin(a)+b.width/2,rx*Math.sin(a)+ry*Math.cos(a)+b.height/2];
  }
  function hit(x,y) {
    const b=geometry(),[localX,localY]=localPoint(b,x,y);
    if(!b.path) {
      const dx=Math.max(0,Math.abs(localX-b.width/2)-b.width/2+b.radius);
      const dy=Math.max(0,Math.abs(localY-b.height/2)-b.height/2+b.radius);
      return dx*dx+dy*dy<=b.radius*b.radius;
    }
    return paint.isPointInPath(new Path2D(b.path),localX*1000/b.width,localY*1000/b.height,"evenodd");
  }
  function pin(e) {
    const b=geometry();
    const [x,y]=e?localPoint(b,...relative(e)):[b.width/2,b.height/2];
    pinPoint={x:clamp(x/b.width,0,1),y:clamp(y/b.height,0,1)};
    refresh();
  }
  function start(e) {
    if(e.button!==0||!e.isPrimary||active||e.target.closest("button,.bar")) return;
    e.preventDefault();
    stage.focus({preventScroll:true});
    const [x,y]=relative(e);
    const canGrab=prefs.interactive&&renderer&&!heldB&&!original&&!e.shiftKey;
    const kind=sketch?"draw":canGrab&&hit(x,y)?"glass":"wall";
    stage.setPointerCapture(e.pointerId);
    active={kind,id:e.pointerId,x,y,ox:obj.x,oy:obj.y,wx:wallX,wy:wallY,points:[[x,y]]};
    if(kind==="glass") contact=new GlassContact(e);
    request();
  }
  function move(e) {
    if(active?.id!==e.pointerId) return;
    const [x,y]=relative(e);
    const dx=(x-active.x)/W,dy=(y-active.y)/H;
    if(active.kind==="draw") {
      const pts=active.points;
      const last=pts.at(-1);
      if(Math.hypot(x-last[0],y-last[1])<2)return;
      pts.push([x,y]);
      pen.clearRect(0,0,W,H);
      pen.beginPath();for(const p of pts) pen.lineTo(...p);
      pen.lineJoin="round";pen.strokeStyle="#14141c88";pen.lineWidth=4;pen.stroke();
      pen.strokeStyle="white";pen.lineWidth=2;pen.stroke();
      pen.fillStyle="#ffffff30";pen.fill("evenodd");return;
    }
    if(active.kind==="glass") {
      obj.x=clamp(active.ox+dx,0,1);obj.y=clamp(active.oy+dy,0,1);
      contact.move(e);
    } else {
      wallX=active.wx+dx;wallY=active.wy+dy;dirty=true;
    }
    request();
  }
  function finish(e,cancelled=false) {
    if(!active||e&&e.pointerId!==active.id) return;
    if(!cancelled) move(e);
    const a=active;active=null;
    if(stage.hasPointerCapture(a.id)) stage.releasePointerCapture(a.id);
    if(cancelled) {
      if(a.kind==="glass") {obj.x=a.ox;obj.y=a.oy}
      if(a.kind==="wall") {wallX=a.wx;wallY=a.wy;dirty=true}
      pen.clearRect(0,0,W,H);
    } else if(a.kind==="draw") {
      pen.clearRect(0,0,W,H);
      const xs=a.points.map(p=>p[0]),ys=a.points.map(p=>p[1]);
      const x=Math.min(...xs),y=Math.min(...ys);
      const w=Math.max(...xs)-x,h=Math.max(...ys)-y;
      if(w<12||h<12||a.points.length<4) return tell("请画出足够大的闭合轮廓");
      const d=spline(a.points.map(([u,v])=>[Math.round((u-x)/w*1000),Math.round((v-y)/h*1000)]));
      const scale=100/Math.min(W,H);
      try {usePath(d,w*scale,h*scale,(x+w/2)/W,(y+h/2)/H)} catch(err) {tell(err.message)}
    } else if(a.kind==="glass"&&pinPoint) pin(e);
    request();
  }
  function stopSketch() {
    sketch=false;
    pen.clearRect(0,0,W,H);
    setHint();
  }
  stage.onpointerdown=start;
  stage.onpointermove=move;
  // A fast pan can suppress the next toolbar tap as a stop-scroll gesture.
  // Only the captured stage gesture owns touch movement.
  stage.addEventListener("touchmove",e=>{
    if(active&&e.cancelable) e.preventDefault();
  },{passive:false});
  stage.onpointerup=e=>finish(e);
  stage.onpointercancel=stage.onlostpointercapture=e=>finish(e,true);
  stage.onwheel=e=>{
    if(e.ctrlKey||e.metaKey||sketch) return;
    e.preventDefault();
    $("zoom").valueAsNumber=clamp($("zoom").valueAsNumber-Math.sign(e.deltaY)*10,100,400);
    zoom();
  };
  $("zoom").oninput=()=>zoom();
  $("zoomReset").onclick=()=>zoom(true);
  $("pin").onclick=()=>{if(pinPoint) {pinPoint=null;contact=null;refresh()} else pin()};
  $("center").onclick=()=>{obj.x=obj.y=.5;request()};
  $("noRefraction").onclick=()=>{
    disableRefraction=!disableRefraction; original=false;
    setHint();request();
  };
  let returnFocus;
  $("full").onclick=()=>{
    const full=stage.classList.toggle("max");
    pressed($("full"),full);
    if(full) returnFocus=document.activeElement;
    for(const el of all("header,aside,#wallRow,footer")) el.inert=full;
    if(full) stage.focus({preventScroll:true});
    else (returnFocus&&returnFocus!==document.body?returnFocus:$("full")).focus({preventScroll:true});
    resize();
  };
  $("eye").onclick=()=>{original=!original;setHint()};
  $("draw").onclick=()=>{
    if(sketch) {finish(null,true);stopSketch();return}
    sketch=true;original=false;setHint();
    stage.focus({preventScroll:true});stage.scrollIntoView({block:"nearest"});
  };
  $("path").onclick=()=>{
    $("pathData").value=obj.path||ring;$("error").textContent="";$("editor").showModal();
  };
  $("sample").onclick=()=>$("pathData").value=ring;
  $("cancel").onclick=()=>$("editor").close();
  $("pathForm").onsubmit=e=>{
    e.preventDefault();
    try {
      const d=$("pathData").value.trim();
      usePath($("fitPath").checked ? fitGlassPath(d) : d);
      $("editor").close();
    }
    catch(err) {$("error").textContent=err.message}
  };
  $("randomShape").onclick=()=>{
    const count=7+rnd()%11;
    usePath(radial(count,()=>220+rnd()%281,true),72,72);
  };
  $("shuffle").onclick=()=>{
    seed=rnd();
    const id=wall==="photo"?"silk":wall;
    setWall(id);tell("壁纸种子 "+seed);
  };
  $("interactive").oninput=e=>{finish(null,true);prefs.interactive=e.target.checked;pinPoint=contact=null;refresh()};
  $("reset").onclick=reset;
  function presetStatus(text,error=false) {
    const message=$("presetStatus");
    message.classList.toggle("error",error);message.textContent=text;
  }
  $("savePreset").onclick=()=>{
    if(active||sketch||heldB||heldQ) return presetStatus("请先完成操作或松开预览键。",true);
    try {
      const {variant,ior,strength,thickness,sag,roughness,lightAngle}=prefs;
      const {path,x,y,width,height,rounding,rotation,expansion}=obj;
      const text=GlassPreset.stringify({
        shape:{id:selected,path,x,y,width,height,rounding,rotation,expansion},
        material:{variant,ior,strength,thickness,sag,roughness,lightAngle},
        interaction:{enabled:prefs.interactive,pin:pinPoint||null},refraction:!disableRefraction
      });
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([text],{type:"application/json"}));
      a.download="Glass-preset.json";a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),5000);
      presetStatus("已生成预设。分享前请确认可以公开轮廓。");
    } catch(error) {presetStatus(error.message,true)}
  };
  $("loadPreset").onclick=()=>$("presetFile").click();
  $("presetFile").onchange=async e=>{
    const file=e.target.files[0];e.target.value="";
    if(!file) return;
    const ticket=++presetRequest,before=revision;
    readingPreset=$("savePreset").disabled=true;
    presetStatus("正在验证预设…");
    try {
      const {data}=await GlassPreset.read(file);
      if(ticket!==presetRequest) return;
      if(active||sketch||before!==revision) throw Error("画面正在调整，请完成后重新导入。");
      const {id,...shape}=data.shape;
      if(id!=="custom"&&presets.find(p=>p[0]===id)?.[2]!==shape.path)
        throw Error("预设中的内置轮廓与当前版本不一致。");
      // Commit only after the entire file has passed validation. Keep both
      // the current wallpaper transform and the user's audit reference.
      selected=id;
      Object.assign(obj,shape);
      Object.assign(prefs,data.material,{interactive:data.interaction.enabled});
      pinPoint=data.interaction.pin;contact=null;
      heldQ=heldB=original=false;disableRefraction=!data.refraction;
      Object.assign(press,{value:pinPoint?1:0,velocity:0});
      $("sag").max=prefs.thickness;
      setView("glass");refresh();
      presetStatus("已导入玻璃预设，当前壁纸和取景保持不变。");
    } catch(error) {
      if(ticket===presetRequest) presetStatus("导入失败。"+error.message,true);
    } finally {
      if(ticket===presetRequest) readingPreset=$("savePreset").disabled=false;
    }
  };
  all("[data-view]").forEach(el=>el.onclick=()=>setView(el.dataset.view));
  all("[data-variant]").forEach(el=>el.onclick=()=>chooseFinish(el.dataset.variant));
  $("import").onclick=()=>$("file").click();
  $("file").onchange=e=>{loadFile(e.target.files[0]);e.target.value=""};
  document.addEventListener("dragover",e=>{
    if(!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    const blocked=modalOpen();
    if(blocked) e.dataTransfer.dropEffect="none";
    stage.classList.toggle("drop",!blocked);
  });
  document.addEventListener("dragleave",e=>{if(!e.relatedTarget) stage.classList.remove("drop")});
  document.addEventListener("drop",e=>{
    stage.classList.remove("drop");
    if(!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();loadFile(e.dataTransfer.files[0]);
  });
  document.addEventListener("paste",e=>{
    if(modalOpen()||!e.clipboardData)return;
    const file=[...e.clipboardData.files].find(file=>file.type.startsWith("image/"));
    if(file){e.preventDefault();loadFile(file)}
  });
  $("export").onclick=()=>{
    if(!renderer) return;
    if(loading) return tell("正在载入壁纸，请稍后导出。");
    if(sketch) return tell("请先完成手绘或按 Esc 取消。");
    if(frame) cancelAnimationFrame(frame);
    draw(performance.now());
    const view=original||heldB?"wallpaper":prefs.view;
    const out=document.createElement("canvas");
    out.width=back.width;out.height=back.height;
    const ctx=out.getContext("2d");
    if(view==="glass"||view==="wallpaper") ctx.drawImage(back,0,0);
    else {ctx.fillStyle="#24242a";ctx.fillRect(0,0,out.width,out.height)}
    if(view!=="wallpaper") ctx.drawImage(glass,0,0);
    out.toBlob(blob=>{
      if(!blob) return tell("图片导出失败");
      const a=document.createElement("a");
      a.href=URL.createObjectURL(blob);a.download="Glass-"+view+".png";a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    });
  };
  document.addEventListener("keydown",e=>{
    if(modalOpen()||e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey) return;
    if(e.key==="Escape"){
      finish(null,true);
      if(sketch) stopSketch();
      else if(stage.classList.contains("max")) $("full").click();
    }
    if(e.key.startsWith("Arrow")&&e.target===stage&&!sketch&&!active) {
      e.preventDefault();
      const step=e.shiftKey?18:4;
      const dx=((e.key==="ArrowRight")-(e.key==="ArrowLeft"))*step/W;
      const dy=((e.key==="ArrowDown")-(e.key==="ArrowUp"))*step/H;
      if(heldB||original||!renderer) {
        wallX+=dx;wallY+=dy;dirty=true;request();
      } else if(prefs.interactive) {
        obj.x=clamp(obj.x+dx,0,1);obj.y=clamp(obj.y+dy,0,1);request();
      }
    }
    if(e.repeat||e.target.isContentEditable||e.target.matches?.("textarea,select,input:not([type=range],[type=checkbox])"))return;
    if(e.key.toLowerCase()==="q"){heldQ=true;setHint();request()}
    if(e.key.toLowerCase()==="b"){heldB=true;setHint()}
    if(e.key.toLowerCase()==="f")$("full").click();
    if(e.key.toLowerCase()==="p")$("pin").click();
    if(e.key.toLowerCase()==="r")reset();
  });
  document.addEventListener("keyup",e=>{
    if(heldQ&&e.key.toLowerCase()==="q"){heldQ=false;setHint();request()}
    if(heldB&&e.key.toLowerCase()==="b"){heldB=false;setHint()}
  });
  function releaseInput() {
    const wasHeld=heldQ;
    stage.classList.remove("drop");
    heldQ=heldB=false;finish(null,true);setHint();
    if(wasHeld) request();
  }
  window.addEventListener("blur",releaseInput);
  window.addEventListener("pagehide",()=>{releaseInput();endLoad()});
  document.onvisibilitychange=()=>{if(document.hidden) releaseInput();else request(false)};
  for(const media of [reduced,opaque,contrast]) media.onchange=request;
  const audit=GlassVerification.connect(prepareAudit);
  window.GlassField?.connect(prepareAudit,tell);
  new ResizeObserver(resize).observe(stage);
  window.addEventListener("resize",resize);
  watchDensity();initGL();resize();setWall(wall);reset();
})();
