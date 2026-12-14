// A matched exposure with and without ray displacement. Measurements never
// return to the renderer. Capture is explicit: no readback during animation.
window.GlassField=(()=>{
  "use strict";
  const $=id=>document.getElementById(id);
  const canvas=(width,height)=>{
    const c=document.createElement("canvas");
    c.width=width;c.height=height;
    return c;
  };
  function region(shape) {
    const {x,y,width:w,height:h,path,rotation=0}=shape;
    const side=Math.min(w,h),angle=rotation*Math.PI/180;
    const [dx,dy,width,height]=path ? GlassContour.build(path,w/h).bounds : [0,0,w/side,h/side];
    const cos=Math.cos(angle),sin=Math.sin(angle);
    return {x:x+w/2+(dx*cos-dy*sin)*side,y:y+h/2+(dx*sin+dy*cos)*side,
      width:width*side,height:height*side,rotation};
  }
  const empty=()=>({pixels:0,escaping:0,nonzero:0,length:0,rgb:0,peak:0,changed:0});
  function add(row,length,rgb) {
    row.pixels++;row.rgb+=rgb;
    if(rgb)row.changed++;
    if(length===null)return;
    row.escaping++;
    if(length>0)row.nonzero++;
    row.length+=length;
    if(length>row.peak)row.peak=length;
  }
  function totals(row) {
    return {pixels:row.pixels,escaping:row.escaping,nonzero:row.nonzero,
      meanLength:row.escaping?row.length/row.escaping:null,
      peakLength:row.escaping?row.peak:null,
      rgbMAE:row.pixels?row.rgb/(3*row.pixels):null,changed:row.changed};
  }
  function unpack(code) {return code/(65535-code)}
  const MASK=65535;
  function collect(sample) {
    const {render,state,shape}=sample;
    const [w,h]=state.buffer,[W,H]=state.stage;
    const box=region(shape);
    const radians=box.rotation*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
    const wallpaper=render("wallpaper");
    function exposed(overrides,item=shape) {
      const ctx=canvas(w,h).getContext("2d",{alpha:false,willReadFrequently:true});
      // Compare each exposure only with itself, before inspecting any
      // difference between materials. Test the delivered composite, including
      // the complete background and shadow, in bounded strips.
      const paint=()=>{
        ctx.drawImage(wallpaper,0,0);
        ctx.drawImage(render("glass",overrides,item),0,0);
      };
      paint();
      const previous=ctx.getImageData(0,0,w,h).data;
      const deltas=[];
      for(let draws=2;draws<=4;draws++){
        paint();
        let changedChannels=0,peak=0;
        for(let y=0;y<h;y+=128){
          const strip=ctx.getImageData(0,y,w,Math.min(h-y,128)).data;
          for(let i=0,j=y*w*4;i<strip.length;i++,j++){
            if(previous[j]===strip[i])continue;
            changedChannels++;
            peak=Math.max(peak,Math.abs(previous[j]-strip[i]));
            previous[j]=strip[i];
          }
        }
        deltas.push({changedChannels,peak});
        if(!changedChannels)return {ctx,stability:{draws,deltas}};
      }
      throw Error("重复绘制的合成画面未稳定，未保存此次对照。");
    }
    // The same current view and 16-bit lengths serve both comparisons.
    // The optional rest view has its own absolute error and raw totals.
    const lengths=new Uint16Array(w*h).fill(MASK);
    let maxLength=0;
    function scan(A,B,item,rest) {
      const whole=empty(),middle=empty(),errors=new Uint16Array(w*h).fill(MASK);
      let maxError=0;
      const gl=render("field",undefined,item).getContext("webgl2");
      const rows=Math.min(128,h);
      const raw=new Uint8Array(w*rows*4);
      // The GPU origin is bottom left; the two composites and coordinates
      // below use top left. Limit the size of transient RGBA arrays.
      for(let top=0;top<h;top+=rows) {
        const count=Math.min(rows,h-top);
        gl.readPixels(0,h-top-count,w,count,gl.RGBA,gl.UNSIGNED_BYTE,raw);
        if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error("读取画面失败，请重试。");
        const a=A.getImageData(0,top,w,count).data,b=B.getImageData(0,top,w,count).data;
        for(let i=0;i<count;i++){
          const yy=(top+i+.5)*H/h-box.y;
          let dst=(top+i)*w,src=(count-1-i)*w*4,k=i*w*4;
          for(let j=0;j<w;j++,dst++,src+=4,k+=4){
            if(raw[src+3]!==255)continue;
            const xx=(j+.5)*W/w-box.x;
            const central=Math.abs(xx*c+yy*s)<=box.width/6&&Math.abs(yy*c-xx*s)<=box.height/6;
            const d=Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2]);
            errors[dst]=d;
            maxError=Math.max(maxError,d);
            let length=null;
            if(raw[src+2]===255) {
              const code=raw[src]*256+raw[src+1];
              length=unpack(code);
              if(!rest){lengths[dst]=code;maxLength=Math.max(maxLength,length)}
            }
            add(whole,length,d);
            if(central)add(middle,length,d);
          }
        }
      }
      if(!whole.pixels)throw Error("没有完整覆盖的玻璃像素，请放大玻璃或移回画布。");
      return {before:A.canvas,after:B.canvas,lengths,errors,maxLength,maxError,
        whole:totals(whole),middle:totals(middle)};
    }
    const exposure={format:"liquid-glass-field",version:1,time:new Date().toISOString(),
      state,wallpaper:sample.wallpaper,visibleBox:box,
      currentStrength:state.bypass||state.reducedTransparency?0:state.strength,
      units:{length:"visible short sides",rgbMAE:"sRGB 0–255",middle:"local central third on both axes"},
      encoding:"round(65535*m/(1+m)), capped at 65534"};
    let primary,B;
    try {
      const A=exposed({strength:0});
      B=exposed();
      primary=scan(A.ctx,B.ctx,shape,false);
      primary.report={...exposure,comparison:"refraction",referenceStrength:0,
        stability:{baseline:A.stability,current:B.stability},
        whole:primary.whole,middle:primary.middle};
    } finally {render("current")}
    // Render the extra control only on demand. A resized stage, context
    // reset or background edit invalidates the snapshot. Never pair frames
    // from different revisions or advance the spring to simulate a release.
    function againstRest(){
      if(!sample.valid())throw Error("画面已更新，请关闭并重新打开整面检查。");
      try{
        const idle={...shape,press:0,contact:null};
        const baseline=exposed(undefined,idle);
        const rest=scan(baseline.ctx,B.ctx,idle,true);
        const report={...exposure,comparison:"pressure",referenceStrength:exposure.currentStrength,
          stability:{baseline:baseline.stability,current:B.stability},
          reference:{pressure:0,contact:null}};
        for(const area of ["whole","middle"]){
          const {rgbMAE,changed,...metrics}=rest[area];
          if(metrics.pixels!==primary[area].pixels)throw Error("静置与按压的轮廓覆盖不一致，请重新检查。");
          report.reference[area]=metrics;
          report[area]={...primary[area],rgbMAE,changed};
        }
        rest.report=report;
        return rest;
      } finally {render("current")}
    }
    return {primary,againstRest};
  }

  const pct=n=>n==null?"—":(100*n).toFixed(2)+"%";
  const number=n=>n==null?"—":n.toFixed(2);
  function map(ctx,pair,mode) {
    const {width:w,height:h}=ctx.canvas;
    const rays=mode==="length",values=rays?pair.lengths:pair.errors;
    const limit=rays?pair.maxLength:pair.maxError;
    // Only the inspection panel uses these colours. Square-root scaling
    // preserves small signals. Labels report actual measurements.
    const ramp=[[28,26,51],[68,70,171],[29,180,207],[158,238,189],[255,226,115]];
    const palette=new Uint8Array(256*3);
    for(let i=0;i<=255;i++){
      const t=i*4/255,idx=Math.min(3,Math.floor(t));
      for(let j=0;j<3;j++)palette[3*i+j]=Math.round(ramp[idx][j]+(ramp[idx+1][j]-ramp[idx][j])*(t-idx));
    }
    for(let y=0;y<h;y+=128) {
      const tile=ctx.createImageData(w,Math.min(128,h-y)),data=tile.data;
      for(let k=0,i=w*y;k<data.length;i++,k+=4){
        const code=values[i];
        if(code===MASK) {
          const v=pair.errors[i]===MASK?14:108;
          data[k]=v;data[k+1]=v+2;data[k+2]=v+7;
        } else {
          const n=rays?unpack(code):code;
          const index=limit?3*Math.round(255*Math.sqrt(n/limit)):0;
          data[k]=palette[index];data[k+1]=palette[index+1];data[k+2]=palette[index+2];
        }
        data[k+3]=255;
      }
      ctx.putImageData(tile,0,y);
    }
  }
  function save(bytes,name) {
    const a=document.createElement("a");
    a.download=name;a.href=URL.createObjectURL(bytes);a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function connect(prepare,tell) {
    const open=document.createElement("button");
    open.id="fieldOpen";open.type="button";open.setAttribute("aria-haspopup","dialog");
    open.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M12 2v20M6 12h3m6 0h3"/></svg>整面检查';
    document.querySelector(".workspace footer").prepend(open);
    const panel=document.createElement("dialog");
    panel.id="fieldDialog";panel.setAttribute("aria-labelledby","fieldTitle");
    panel.innerHTML=`
      <div class="field-bar">
        <div><div class="field-heading"><h2 id="fieldTitle">整面检查</h2>
          <select id="fieldReference" aria-label="选择对照基准">
            <option value="refraction">对照关折射</option>
            <option value="pressure">对照静置</option>
          </select></div><div id="fieldFrame"></div></div>
        <div class="switch" aria-label="检查视图">
          <button data-field="pair" aria-pressed="true">同帧对照</button>
          <button data-field="length" aria-pressed="false">直达位移</button>
          <button data-field="difference" aria-pressed="false">成像差</button>
        </div>
        <button id="fieldClose" autofocus aria-label="关闭整面检查"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
      </div>
      <div id="fieldStage">
        <div id="fieldPair">
          <canvas id="fieldImage" aria-label="冻结画面"></canvas>
          <div id="fieldDivider" aria-hidden="true"></div>
          <input id="fieldSlider" type="range" min="0" max="100" step="1" value="50" aria-label="关闭折射画面占比">
          <div id="fieldBox" aria-hidden="true"></div>
        </div>
      </div>
      <div class="field-line">
        <div id="fieldLegends">
          <button id="fieldOff">关折射</button><span>拖动分界线</span><button id="fieldOn">当前材质</button>
        </div>
        <div id="fieldScale" hidden><span>0</span><i></i><span id="fieldMax"></span></div>
        <div class="field-switches">
          <label><input id="fieldZoom" type="checkbox" checked>放大轮廓</label>
          <label><input id="fieldGuide" type="checkbox" checked>中央框</label>
        </div>
      </div>
      <div class="field-results">
        <table aria-label="冻结帧实测结果">
          <thead><tr><th>范围</th><th>有效直达光</th><th id="fieldLengthTitle">平均位移</th><th>RGB 差</th></tr></thead>
          <tbody id="fieldStats"></tbody>
        </table>
        <div class="field-save">
          <button id="fieldJSON">保存数据</button><button id="fieldPNG">保存对照图</button>
        </div>
      </div>
      <p id="fieldNote" role="status"></p>
      <details><summary>读数与导出说明</summary>
        <p>右边保留当前设置。左边默认仅将直达与内回返的位移强度置零。按 P 固定触点后再打开，可改选「对照静置」，让左侧保持折射设置并解除按压。按钮可查看单侧，方向键微调分界。</p>
        <p>中央框取可见轮廓外接框宽高各自中间的三分之一，跟随轮廓旋转。只统计画布内完整覆盖的像素。孔洞与半透明边缘剔除。有效直达光按像素计，平均位移除以可见短边。灰色表示无直达透射。成像差取区内三通道绝对差的平均值，量程 0–255。</p>
        <p>色标按各自最大值开平方显示。两种热图的颜色不能直接比较。放大仅影响这块预览，统计和导出始终使用完整画布。对照图包含当前壁纸。数据文件不含像素、文件名或路径原文。</p>
      </details>`;
    document.body.append(panel);
    const image=$("fieldImage"),ctx=image.getContext("2d",{alpha:false});
    const box=$("fieldBox"),slider=$("fieldSlider"),area=$("fieldPair");
    let pair=null,session=null,mode="pair",task=0,range=[0,1];
    const reference=$("fieldReference");
    $("fieldZoom").onchange=layout;
    function layout(){
      if(!pair)return;
      const stage=$("fieldStage");
      const {state,visibleBox:b}=pair.report,[w,h]=state.stage;
      let l=0,r=w,t=0,d=h;
      if($("fieldZoom").checked) {
        const theta=b.rotation*Math.PI/180,C=Math.abs(Math.cos(theta)),S=Math.abs(Math.sin(theta));
        const dx=.6*(C*b.width+S*b.height),dy=.6*(S*b.width+C*b.height);
        l=Math.max(0,b.x-dx);r=Math.min(w,b.x+dx);
        t=Math.max(0,b.y-dy);d=Math.min(h,b.y+dy);
        // Include surroundings where possible to fit the available space.
        const aspect=stage.clientWidth/Math.max(stage.clientHeight,1);
        const ew=Math.min(w,Math.max(r-l,(d-t)*aspect));
        const eh=Math.min(h,Math.max(d-t,(r-l)/Math.max(aspect,.01)));
        l=Math.max(0,Math.min(w-ew,(l+r-ew)/2));r=l+ew;
        t=Math.max(0,Math.min(h-eh,(t+d-eh)/2));d=t+eh;
      }
      range=[l/w,r/w];
      const ratio=Math.min(stage.clientWidth/(r-l),stage.clientHeight/(d-t));
      area.style.width=(r-l)*ratio+"px";area.style.height=(d-t)*ratio+"px";
      image.style.width=w*ratio+"px";image.style.height=h*ratio+"px";
      image.style.left=-l*ratio+"px";image.style.top=-t*ratio+"px";
      box.style.width=b.width*ratio/3+"px";box.style.height=b.height*ratio/3+"px";
      box.style.left=(b.x-l)*ratio+"px";box.style.top=(b.y-t)*ratio+"px";
      box.style.transform="translate(-50%,-50%) rotate("+b.rotation+"deg)";
      split();
    }
    if(window.ResizeObserver)new ResizeObserver(layout).observe($("fieldStage"));
    else window.addEventListener("resize",layout);
    function split(){
      if(!pair||mode!=="pair")return;
      const v=slider.valueAsNumber;
      slider.setAttribute("aria-valuetext","左侧"+$("fieldOff").textContent+" "+v+"%，右侧"+$("fieldOn").textContent+" "+(100-v)+"%");
      const {width:w,height:h}=image,cut=v===0?0:v===100?w:Math.round(w*(range[0]+(range[1]-range[0])*v/100));
      if(cut)ctx.drawImage(pair.before,0,0,cut,h,0,0,cut,h);
      if(cut<w)ctx.drawImage(pair.after,cut,0,w-cut,h,cut,0,w-cut,h);
      area.style.setProperty("--split",v+"%");
      $("fieldDivider").hidden=v===0||v===100;
      $("fieldOff").setAttribute("aria-pressed",String(v===100));
      $("fieldOn").setAttribute("aria-pressed",String(v===0));
    }
    slider.oninput=split;
    $("fieldOff").onclick=()=>{slider.value=slider.valueAsNumber===100?50:100;split()};
    $("fieldOn").onclick=()=>{slider.value=slider.valueAsNumber===0?50:0;split()};
    $("fieldGuide").onchange=()=>{box.hidden=!$("fieldGuide").checked};
    const switches=[...panel.querySelectorAll("[data-field]")];
    function show(value) {
      mode=value;
      const compare=mode==="pair";
      for(const el of switches)el.setAttribute("aria-pressed",String(el.dataset.field===mode));
      $("fieldLegends").hidden=slider.hidden=$("fieldDivider").hidden=!compare;
      $("fieldScale").hidden=compare;
      if(compare)split();
      else {
        map(ctx,pair,mode);
        $("fieldMax").textContent=mode==="length"?pct(pair.maxLength):number(pair.maxError/3);
      }
    }
    for(const el of switches)el.onclick=()=>show(el.dataset.field);
    function describe(){
      const {state,whole,middle,currentStrength,reference:rest}=pair.report;
      reference.hidden=state.pressure!==1;
      $("fieldOff").textContent=rest?"静置":"关折射";
      $("fieldOn").textContent=rest?"按下":"当前材质";
      slider.setAttribute("aria-label",rest?"静置画面占比":"关闭折射画面占比");
      $("fieldLengthTitle").textContent=rest?"静置 → 按下":"平均位移";
      const label=document.querySelector('[data-shape="'+state.shape+'"]')?.title||"自定义";
      const press=state.pressure?(state.contact?"固定触点":"保持按压"):"静置";
      $("fieldFrame").textContent=label+" · "+(state.variant==="clear"?"清透":"常规")+" · "+press;
      $("fieldStats").replaceChildren();
      for(const [name,row] of [["整面",whole],["中央",middle]]) {
        const tr=document.createElement("tr");
        const baseline=rest?.[row===whole?"whole":"middle"];
        const unit=baseline?pct(baseline.meanLength)+" → "+pct(row.meanLength):pct(row.meanLength);
        for(const value of [name,row.escaping.toLocaleString("zh-CN"),unit,number(row.rgbMAE)]) {
          const node=document.createElement(tr.children.length?"td":"th");
          node.textContent=value;tr.append(node);
        }
        $("fieldStats").append(tr);
      }
      const note=[];
      if(rest)note.push("箭头两侧为静置和按下的平均位移。直达光计数和位移图取按下状态。成像差包含触点光等变化。");
      else if(!currentStrength)note.push("当前折射已关闭，两侧应一致。");
      else if(state.ior===1||state.sag===0)note.push("当前为等折射率或平板，直达位移应为零。");
      if(!middle.pixels)note.push("中央框没有完整覆盖的玻璃像素，可能是孔洞或画面裁切。");
      else if(!middle.escaping)note.push("中央没有可测直达光。");
      else if(!rest&&middle.nonzero&&!middle.changed)note.push("中央测到位移，但成像没变。可换斜纹网格复核。");
      if(!note.length)note.push("平均位移按轮廓短边计。RGB 差反映画面变化，不代表与参考图的相似度。");
      $("fieldNote").textContent=note.join("");
    }
    reference.onchange=()=>{
      if(!session)return;
      try{
        if(reference.value==="pressure") {
          session.rest??=session.againstRest();
          pair=session.rest;
        } else pair=session.primary;
        describe();show(mode);layout();
      }catch(error){
        reference.value=pair.report.comparison;
        $("fieldNote").textContent=error.message;
      }
    };
    $("fieldJSON").onclick=()=>save(new Blob([JSON.stringify(pair.report,null,2)+"\n"],
      {type:"application/json"}),"Glass-field.json");
    $("fieldPNG").onclick=()=>{
      if(!pair)return;
      const {before,after,report}=pair;
      const ratio=Math.min(1,2048/Math.max(before.width,before.height));
      const w=Math.max(1,Math.round(before.width*ratio)),h=Math.max(1,Math.round(before.height*ratio));
      // Stack wide stages. Portrait stages fit side by side.
      const column=w>=h*1.2;
      const size=Math.min(30,Math.max(12,Math.round(w/30)));
      const bar=size*2;
      const sheet=canvas(column?w:2*w,column?2*(bar+h):bar+h);
      const g=sheet.getContext("2d",{alpha:false});
      g.fillStyle="#141419";g.fillRect(0,0,sheet.width,sheet.height);
      g.fillStyle="white";g.font="500 "+size+"px sans-serif";g.textBaseline="middle";
      for(const [i,layer] of [before,after].entries()) {
        const x=column?0:i*w,y=column?i*(bar+h):0;
        const text=i?(report.reference?"按下":"当前材质")+"    中央位移 "+pct(report.middle.meanLength)
          :report.reference?"静置    中央位移 "+pct(report.reference.middle.meanLength):"关闭折射    其他参数不变";
        g.fillText(text,x+size*.5,y+bar/2,Math.max(1,w-size));
        g.drawImage(layer,x,y+bar,w,h);
      }
      sheet.toBlob(blob=>{
        if(blob)save(blob,report.reference?"Glass-pressure.png":"Glass-pair.png");
        else if(panel.open)$("fieldNote").textContent="导出失败，请缩小窗口再试。";
      },"image/png");
    };
    $("fieldClose").onclick=()=>panel.close();
    panel.addEventListener("close",()=>{
      if(panel.open)return;
      pair=session=null;image.width=image.height=1;task++;
      open.focus({preventScroll:true});
    });
    async function inspect(){
      if(panel.open||open.hasAttribute("aria-busy"))return;
      const ticket=++task;
      open.setAttribute("aria-busy","true");
      try{
        const frame=await prepare();
        if(ticket!==task||!frame.valid()||document.querySelector("dialog[open]"))return;
        session=collect(frame);pair=session.primary;reference.value="refraction";
        image.width=pair.before.width;image.height=pair.before.height;
        slider.value=50;
        describe();show("pair");panel.showModal();panel.scrollTop=0;layout();
      }catch(error){
        if(ticket!==task)return;
        pair=session=null;
        tell(error.message||"无法采集画面。");
      }finally{if(ticket===task)open.removeAttribute("aria-busy")}
    }
    open.onclick=inspect;
    // Escape also cancels the wait for a stable spring. An earlier request
    // must not clear the busy flag of a newer inspection, including in full view.
    document.addEventListener("keydown",e=>{
      if(e.key!=="Escape"||e.isComposing||!open.hasAttribute("aria-busy")||
         document.querySelector("dialog[open]"))return;
      e.preventDefault();task++;open.removeAttribute("aria-busy");
    },true);
    document.addEventListener("keydown",e=>{
      if(e.key?.toLowerCase()!=="d"||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||
         e.defaultPrevented||document.querySelector("dialog[open]")||
         e.target.matches?.("textarea,select,input:not([type=range],[type=checkbox])"))return;
      e.preventDefault();inspect();
    });
    open.title="冻结画面，对照关闭和开启折射的结果 (D)";
  }
  return Object.freeze({connect});
})();
