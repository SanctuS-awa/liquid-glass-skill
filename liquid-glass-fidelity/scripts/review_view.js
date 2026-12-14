// Viewer for verified report pairs. Only the generator supplies frame data.
(()=>{
  "use strict";
  const $=id=>document.getElementById(id);
  const labels={ref:"参考图",now:"当前",old:"上一版",clean:"无玻璃"};
  const names={interior:"内部",rim:"内沿",background:"远处背景",anchor:"锚点"};
  let index=0,mode="split",ticket=0;
  const menu=$("frame"),pair=$("pair"),slider=$("slider"),view=$("window");
  const options=()=>pair.value.split(",");
  const rect=(element,x,y,w,h)=>{
    element.style.left=x+"px";element.style.top=y+"px";
    element.style.width=w+"px";element.style.height=h+"px";
  };
  function layout(){
    const entry=frames[index];
    const [x,y,w,h]=entry.overlap;
    const [dx,dy]=entry.offset;
    let left=x,top=y,right=x+w,bottom=y+h;
    if(entry.rect&&$("zoom").checked){
      const [u,v,a,b]=entry.rect;
      const margin=.15*Math.min(a,b);
      left=Math.max(x,u-margin);top=Math.max(y,v-margin);
      right=Math.min(x+w,u+a+margin);bottom=Math.min(y+h,v+b+margin);
      if(right<=left||bottom<=top){left=x;top=y;right=x+w;bottom=y+h}
    }
    const scale=Math.min($("screen").clientWidth/(right-left),$("screen").clientHeight/(bottom-top));
    view.style.width=scale*(right-left)+"px";view.style.height=scale*(bottom-top)+"px";
    options().forEach((key,i)=>{
      const el=$(i?"b":"a");
      const ref=key==="ref";
      const [width,height]=(ref?entry.ref:entry.layers[key]).size;
      rect(el,-(left+(ref?0:dx))*scale,-(top+(ref?0:dy))*scale,width*scale,height*scale);
    });
    $("outline").hidden=!(entry.rect&&$("guide").checked);
    if(entry.rect){
      const [u,v,a,b,r]=entry.rect;
      rect($("outline"),(u-left)*scale,(v-top)*scale,a*scale,b*scale);
      $("outline").style.borderRadius=r*scale+"px";
    }
    clip();
  }
  function clip(){
    const a=$("a"),b=$("b"),v=slider.valueAsNumber;
    // The split is relative to the visible overlap, not the image's origin.
    const right=parseFloat(a.style.left)+parseFloat(a.style.width)-parseFloat(view.style.width)*v/100;
    a.style.clipPath=mode==="split"?"inset(0 "+Math.max(0,right)+"px 0 0)":"none";
    a.style.mixBlendMode=mode==="diff"?"difference":"normal";
    a.hidden=mode==="b";b.hidden=mode==="a";
    slider.hidden=mode!=="split";
    $("line").hidden=slider.hidden||v===0||v===100;
    $("line").style.left=v+"%";
    for(const btn of document.querySelectorAll("[data-mode]"))btn.setAttribute("aria-pressed",String(btn.dataset.mode===mode));
    $("caption").textContent=mode==="diff"?"差异模式用浏览器混合显示。缩放与显示色彩处理会改变预览，定量比较请看原图测量表。":
      "拖动对照线，先看中央图案的走向，再看轮廓与外侧投影。双击图像回到中分。";
  }
  const textNode=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el};
  function updateTable(entry){
    const keys=Object.keys(entry.layers);
    const header=document.createElement("tr");
    header.append(textNode("th","范围"),...keys.map(k=>textNode("th",labels[k])));
    $("head").replaceChildren(header);
    $("numbers").replaceChildren();
    let partial=false;
    for(const name of Object.keys(entry.layers.now.regions)){
      const row=document.createElement("tr");
      const custom=entry.custom.includes(name);
      const band=!custom&&Object.hasOwn(entry.bands,name)?entry.bands[name]:null;
      let label=custom?name:Object.hasOwn(names,name)?names[name]:name;
      if(band){
        if(["near","far","shadow_near","shadow_far"].includes(name))label="外 "+band.join("–");
        else if(name!=="background")label=name+" "+band.join("–");
      }
      const heading=textNode("th",label);
      if(band)heading.title=name+" · "+band.join("–")+" px";
      row.append(heading);
      for(const key of keys){
        const block=entry.layers[key].regions[name];
        const flagged=block.overlapFraction!==1||block.geometryBandClipped;
        if(flagged)partial=true;
        const cell=textNode("td",Number.isFinite(block.rgbMAE)?block.rgbMAE.toFixed(2)+(flagged?" *":""):"—");
        cell.title=String(block.pixels)+" 像素";row.append(cell);
      }
      $("numbers").append(row);
    }
    $("scope").textContent=partial?"* 区域不完整，比较前需核对重叠和裁切范围。":"分区按参考图定义，视图缩放不改变样本范围。";
    $("hashes").replaceChildren();
    for(const [k,item] of Object.entries({ref:entry.ref,...entry.layers})){
      const row=document.createElement("div");row.className="row";
      row.append(textNode("small",labels[k]),textNode("code",item.digest));$("hashes").append(row);
    }
  }
  async function load(){
    const run=++ticket,entry=frames[index],keys=options();
    const status=Object.values(entry.layers).map(layer=>layer.status);
    const ok=status.every(s=>s==="pass"),bad=status.includes("fail");
    $("status").textContent=ok?"锚点通过":bad?"锚点失败":"未独立验证";
    $("status").className=ok?"ok":"";
    $("alignment").textContent=ok?"参考锚点符合报告阈值，仍需检查玻璃附近的背景。":
      bad?"至少一组背景锚点超差。请先复核坐标与时间。":"缺少可验证的锚点结果。当前差异可能包含背景重建、取景与时间误差。";
    $("conditions").textContent=[Number.isFinite(entry.time)?(entry.time/1000).toFixed(3)+" 秒":"",
      entry.overlap.slice(2).join(" × ")+" 像素","偏移 ("+entry.offset.join(", ")+")"].filter(Boolean).join("  ·  ");
    $("labels").textContent="左侧 "+labels[keys[0]]+"　/　右侧 "+labels[keys[1]];
    $("notice").hidden=false;$("notice").textContent="正在加载本地图片";
    view.style.visibility="hidden";
    try{
      await Promise.all(keys.map(async(key,i)=>{
        const el=$(i?"b":"a"),item=key==="ref"?entry.ref:entry.layers[key];
        el.src=item.src;el.alt=entry.id+" "+labels[key];await el.decode();
        if(el.naturalWidth!==item.size[0]||el.naturalHeight!==item.size[1])throw Error("size");
      }));
      if(run!==ticket)return;
      layout();view.style.visibility="visible";$("notice").hidden=true;
    }catch{
      if(run===ticket)$("notice").textContent="图片缺失或尺寸有变。请保留原目录结构并重新生成。";
    }
  }
  function select(i){
    index=Math.max(0,Math.min(frames.length-1,i));menu.selectedIndex=index;
    $("back").disabled=!index;$("next").disabled=index===frames.length-1;
    const entry=frames[index],previous=pair.value;
    pair.replaceChildren();
    for(const [a,b] of [["ref","now"],["ref","old"],["old","now"],["ref","clean"],["clean","now"]]){
      if(entry.layers[b]&&(a==="ref"||entry.layers[a]))pair.add(new Option(labels[a]+" / "+labels[b],a+","+b));
    }
    if([...pair.options].some(el=>el.value===previous))pair.value=previous;
    for(const el of [$("zoom"),$("guide")])el.disabled=!entry.rect;
    updateTable(entry);load();
  }
  for(const [i,entry] of frames.entries())menu.add(new Option((i+1)+" / "+frames.length+"　"+entry.id,String(i)));
  menu.onchange=()=>select(menu.selectedIndex);
  pair.onchange=load;
  $("back").onclick=()=>select(index-1);$("next").onclick=()=>select(index+1);
  $("zoom").onchange=$("guide").onchange=layout;
  slider.oninput=clip;
  view.ondblclick=()=>{slider.value=50;mode="split";clip()};
  for(const btn of document.querySelectorAll("[data-mode]"))btn.onclick=()=>{mode=btn.dataset.mode;clip()};
  document.addEventListener("keydown",e=>{
    if(e.altKey||e.metaKey||e.ctrlKey||e.target.matches("select,input"))return;
    if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();select(index+(e.key==="ArrowRight"?1:-1))}
  });
  select(0);
  new ResizeObserver(layout).observe($("screen"));
})();
