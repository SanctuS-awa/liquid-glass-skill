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
  let frame=0,previous=0,dirty=true,needsPaper=true,noticeTimer,uploadID=0;
  let W=1,H=1;
  const rnd=()=>crypto.getRandomValues(new Uint32Array(1))[0];

  function tell(text) {
    clearTimeout(noticeTimer);
    $("notice").textContent=text;
    $("notice").hidden=false;
    noticeTimer=setTimeout(()=>$("notice").hidden=true,2800);
  }
  function request() {
    if(!frame && !document.hidden) frame=requestAnimationFrame(draw);
  }
  function initGL() {
    try {
      renderer=createGlassRenderer(glass);
      $("warning").hidden=true; dirty=true; request();
    } catch(e) {fail(e.message)}
  }
  function fail(message) {
    $("warning").textContent=message;
    $("warning").hidden=false;
  }
  glass.addEventListener("webglcontextlost",e=>{
    e.preventDefault(); renderer=null; fail("图形上下文已中断，正在等待浏览器恢复。");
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
      input.value=source[id];
      out.value=input.valueAsNumber.toFixed(decimals)+unit;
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
      $(key).min= Math.max(1,Math.min(4,Math.floor(obj[key])));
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
    setHint(); request();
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
    W=Math.max(1,stage.clientWidth); H=Math.max(1,stage.clientHeight);
    const density=Math.min(window.devicePixelRatio||1,2,4096/Math.max(W,H));
    for(const c of [back,glass,ink]) {
      c.width=Math.round(W*density); c.height=Math.round(H*density);
    }
    pen.setTransform(ink.width/W,0,0,ink.height/H,0,0);
    needsPaper=dirty=true;request();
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
    const mx=(dw-w)*.5,my=(dh-h)*.5;
    wallX=clamp(wallX,-mx/w,mx/w);wallY=clamp(wallY,-my/h,my/h);
    paint.fillStyle="#25252b";paint.fillRect(0,0,w,h);
    paint.drawImage(image,wallX*w-mx,wallY*h-my,dw,dh);
    renderer?.setBackdrop(back);dirty=false;
  }
  function zoom(reset=false) {
    if(reset) {wallX=wallY=0;$("zoom").value=100}
    $("zoomReset").textContent=$("zoom").value+"%";
    track($("zoom"));dirty=true;request();
  }
  function setWall(id) {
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
    if(!file) return;
    const turn=++uploadID,url=URL.createObjectURL(file);
    const img=new Image();
    try {
      img.src=url; await img.decode();
      if(!img.naturalWidth||!img.naturalHeight) throw Error("empty");
      if(turn!==uploadID) return;
      photo=img;
      const ctx=imported.getContext("2d");
      ctx.clearRect(0,0,160,100);ctx.drawImage(img,0,0,160,100);
      imported.parentElement.hidden=false;
      $("walls").scrollLeft=0;
      setWall("photo");tell("已载入 "+file.name);
    } catch {tell("无法解码图片，请使用浏览器支持的图片文件")}
    finally {URL.revokeObjectURL(url)}
  }
  function geometry() {
    const span=Math.min(W,H)/100;
    const width=obj.width*span,height=obj.height*span;
    return {x:obj.x*W-width/2,y:obj.y*H-height/2,width,height,
      restArea:width*height/(obj.expansion*obj.expansion),
      radius:Math.min(width,height)*obj.rounding/100,rotation:obj.rotation,path:obj.path};
  }
  function draw(now) {
    frame=0;
    if(dirty) background();
    if(!renderer) return;
    const b=geometry();
    const target=Number(prefs.interactive&&(active?.kind==="glass"||!!pinPoint));
    if(reduced.matches||!prefs.interactive) Object.assign(press,{value:target,velocity:0});
    else if(GlassMotion.step(press,target,Math.min(.05,(now-previous)/1000),24,.82)) request();
    previous=now;b.press=clamp(press.value,0,1);
    if(!active&&!pinPoint&&!b.press) contact=null;
    if(contact&&prefs.interactive) {
      b.contact=contact.sample(now,stage,W,H,reduced.matches);
      if(b.contact?.progress<1) request();
    }
    if(pinPoint&&active?.kind!=="glass") {
      b.contact={x:b.x+b.width*pinPoint.x,y:b.y+b.height*pinPoint.y,progress:1};
    }
    prefs.reducedTransparency=opaque.matches;
    prefs.increasedContrast=contrast.matches;
    const transform=[back.width/W,0,0,0,back.height/H,0,0,0,1];
    renderer.draw([b],bypass()?{...prefs,strength:0}:prefs,[0,0,W,H],transform);
  }

  function relative(e) {
    const rect=stage.getBoundingClientRect();
    return [clamp(e.clientX-rect.left,0,W),clamp(e.clientY-rect.top,0,H)];
  }
  function hit(x,y) {
    const b=geometry(),a=-obj.rotation*Math.PI/180;
    const rx=x-obj.x*W,ry=y-obj.y*H;
    const localX=rx*Math.cos(a)-ry*Math.sin(a)+b.width/2;
    const localY=rx*Math.sin(a)+ry*Math.cos(a)+b.height/2;
    if(!b.path) {
      const dx=Math.max(0,Math.abs(localX-b.width/2)-b.width/2+b.radius);
      const dy=Math.max(0,Math.abs(localY-b.height/2)-b.height/2+b.radius);
      return dx*dx+dy*dy<=b.radius*b.radius;
    }
    return paint.isPointInPath(new Path2D(b.path),localX*1000/b.width,localY*1000/b.height,"evenodd");
  }
  function pin(e) {
    const b=geometry();
    const [x,y]=e?relative(e):[obj.x*W,obj.y*H];
    pinPoint={x:(x-b.x)/b.width,y:(y-b.y)/b.height};
    refresh();
  }
  function start(e) {
    if(e.button!==0||!e.isPrimary||active||e.target.closest("button,.bar")) return;
    e.preventDefault();
    const [x,y]=relative(e);
    const kind=sketch?"draw":!e.shiftKey&&hit(x,y)?"glass":"wall";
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
      obj.x=a.ox;obj.y=a.oy;wallX=a.wx;wallY=a.wy;dirty=true;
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
  $("full").onclick=()=>{pressed($("full"),stage.classList.toggle("max"));resize()};
  $("eye").onclick=()=>{original=!original;setHint()};
  $("draw").onclick=()=>{if(sketch) stopSketch();else {sketch=true;original=false;setHint();stage.scrollIntoView({block:"nearest"})}};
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
  all("[data-view]").forEach(el=>el.onclick=()=>setView(el.dataset.view));
  all("[data-variant]").forEach(el=>el.onclick=()=>chooseFinish(el.dataset.variant));
  $("import").onclick=()=>$("file").click();
  $("file").onchange=e=>{loadFile(e.target.files[0]);e.target.value=""};
  document.addEventListener("dragover",e=>{e.preventDefault();stage.classList.add("drop")});
  document.addEventListener("dragleave",e=>{if(!e.relatedTarget) stage.classList.remove("drop")});
  document.addEventListener("drop",e=>{
    e.preventDefault();stage.classList.remove("drop");loadFile(e.dataTransfer.files[0]);
  });
  document.addEventListener("paste",e=>{
    if($("editor").open)return;
    const file=[...e.clipboardData.files].find(file=>file.type.startsWith("image/"));
    if(file){e.preventDefault();loadFile(file)}
  });
  $("export").onclick=()=>{
    if(!renderer) return;
    if(frame) cancelAnimationFrame(frame);
    draw(performance.now());
    const out=document.createElement("canvas");
    out.width=back.width;out.height=back.height;
    const ctx=out.getContext("2d");
    if(prefs.view==="glass"||original) ctx.drawImage(back,0,0);
    else {ctx.fillStyle="#24242a";ctx.fillRect(0,0,out.width,out.height)}
    if(!original) ctx.drawImage(glass,0,0);
    out.toBlob(blob=>{
      if(!blob) return tell("图片导出失败");
      const a=document.createElement("a");
      a.href=URL.createObjectURL(blob);a.download="Glass-"+prefs.view+".png";a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    });
  };
  document.addEventListener("keydown",e=>{
    if($("editor").open||e.ctrlKey||e.altKey||e.metaKey) return;
    if(e.key==="Escape"){
      finish(null,true);
      if(sketch) stopSketch();
      else if(stage.classList.contains("max")) $("full").click();
    }
    if(e.key.startsWith("Arrow")&&!e.target.matches("input")) {
      e.preventDefault();
      const step=e.shiftKey?18:4;
      obj.x=clamp(obj.x+((e.key==="ArrowRight")-(e.key==="ArrowLeft"))*step/W,0,1);
      obj.y=clamp(obj.y+((e.key==="ArrowDown")-(e.key==="ArrowUp"))*step/H,0,1);request();
    }
    if(e.repeat)return;
    if(e.key.toLowerCase()==="q"){heldQ=true;setHint();request()}
    if(e.key.toLowerCase()==="b"){heldB=true;setHint()}
    if(e.key.toLowerCase()==="f")$("full").click();
    if(e.key.toLowerCase()==="p")$("pin").click();
    if(e.key.toLowerCase()==="r")reset();
  });
  document.addEventListener("keyup",e=>{
    if(e.key.toLowerCase()==="q"){heldQ=false;setHint();request()}
    if(e.key.toLowerCase()==="b"){heldB=false;setHint()}
  });
  window.addEventListener("blur",()=>{heldQ=heldB=false;finish(null,true);setHint();request()});
  document.onvisibilitychange=()=>{if(document.hidden) finish(null,true);else request()};
  for(const media of [reduced,opaque,contrast]) media.onchange=request;
  GlassVerification.connect((view)=>{
    if(!renderer) throw Error("请先启用 WebGL 2");
    if(frame) cancelAnimationFrame(frame);
    const previousView=prefs.view;
    try {
      if(view==="normals"||view==="rays") prefs.view=view;
      draw(performance.now());
      return view==="wallpaper"?back:glass;
    } finally {prefs.view=previousView;request()}
  });
  new ResizeObserver(resize).observe(stage);
  window.addEventListener("resize",resize);
  initGL();resize();setWall(wall);reset();
})();
