// The report displays frozen pixels only. No WebGL, fonts or external scripts.
"use strict";
const {createHash}=require("node:crypto");
function viewer(){
  "use strict";
  const $=id=>document.getElementById(id);
  const data=JSON.parse($("data").textContent);
  $("data").remove();
  const {images,reports,scales}=data;
  const {state,visibleBox:b}=reports.refraction;
  const [W,H]=state.stage;
  const cut=$("cut"), basis=$("basis"),view=$("view"),guide=$("guide");
  const pct=n=>n==null?"—":(100*n).toFixed(2)+"%";
  const number=n=>n==null?"—":n.toFixed(2);
  const modes=[...document.querySelectorAll("[data-mode]")];
  let mode="pair";
  const left=()=>basis.value==="pressure"?"静置":"关折射";
  const right=()=>basis.value==="pressure"?"按下":"当前";
  $("context").textContent=[state.variant==="clear"?"清透":"常规",state.pressure?"固定按压":"静置",
    state.rotation+"°",state.buffer.join(" × ")].join("  /  ");
  $("device").textContent=data.channel+" "+data.browser+"  ·  "+reports.refraction.time;
  $("preset").textContent=data.presetSHA256?"预设 SHA-256  "+data.presetSHA256:"使用实验室默认轮廓";
  basis.value=reports.pressure?"pressure":"refraction";
  if(!reports.pressure){
    basis.querySelector('[value="pressure"]').remove();basis.disabled=true;
  }
  $("current").src=images.current;
  // Use the same CSS stage as the lab. Pixel counts are never inferred
  // from resized previews. A CSS transform rotates the local centre box.
  function layout() {
    let x=0,y=0,w=W,h=H;
    if($("zoom").checked){
      const r=b.rotation*Math.PI/180,c=Math.abs(Math.cos(r)),s=Math.abs(Math.sin(r));
      const dx=.62*(c*b.width+s*b.height),dy=.62*(c*b.height+s*b.width);
      x=Math.max(0,b.x-dx);y=Math.max(0,b.y-dy);
      w=Math.min(W,b.x+dx)-x;h=Math.min(H,b.y+dy)-y;
      const ratio=innerWidth<700?1.26:1.58;
      const ww=Math.min(W,Math.max(w,h*ratio)),hh=Math.min(H,Math.max(h,w/ratio));
      x=Math.max(0,Math.min(W-ww,x+(w-ww)/2));y=Math.max(0,Math.min(H-hh,y+(h-hh)/2));
      w=ww;h=hh;
    }
    view.style.aspectRatio=w+" / "+h;
    view.style.maxWidth=Math.floor(.78*innerHeight*w/h)+"px";
    for(const image of view.querySelectorAll("img")){
      image.style.width=100*W/w+"%";image.style.height=100*H/h+"%";
      image.style.left=-100*x/w+"%";image.style.top=-100*y/h+"%";
    }
    guide.style.left=100*(b.x-x)/w+"%";guide.style.top=100*(b.y-y)/h+"%";
    guide.style.width=100*b.width/(3*w)+"%";guide.style.height=100*b.height/(3*h)+"%";
    guide.style.transform="translate(-50%,-50%) rotate("+b.rotation+"deg)";
    guide.hidden=!$("showGuide").checked;
  }
  function split(){
    const v=cut.valueAsNumber;
    view.style.setProperty("--cut",v+"%");
    $("line").hidden=v===0||v===100||mode!=="pair";
    cut.setAttribute("aria-valuetext",left()+" "+v+"%，"+right()+" "+(100-v)+"%");
    $("left").setAttribute("aria-pressed",String(v===100));
    $("right").setAttribute("aria-pressed",String(v===0));
  }
  function show(){
    const key=basis.value, pair=mode==="pair";
    const current=reports[key];
    $("before").src=images[key];
    $("beforePane").hidden=cut.hidden=$("labels").hidden=!pair;
    $("scale").hidden=$("heat").hidden=pair;
    $("left").textContent=left();$("right").textContent=right();
    cut.setAttribute("aria-label",left()+"画面占比");
    for(const btn of modes)btn.setAttribute("aria-pressed",String(btn.dataset.mode===mode));
    if(!pair) {
      const field=mode==="length"?"length":key+"Diff";
      $("heat").src=images[field];$("maximum").textContent=scales[field];
      $("heat").alt=mode==="length"?"当前直达位移热图":"两侧成像差热图";
    }
    $("before").alt=left()+"画面";$("current").alt=right()+"画面";
    const tips=[];
    if(mode==="length")tips.push("直达位移取当前画面，灰色区域没有有效直达光。");
    if(mode==="difference")tips.push("色标表示单像素 RGB 平均绝对差，包含反光与阴影变化。");
    if(current.reference)tips.push("左侧解除压力与触点，保留折射设置。箭头两侧分别统计静置与按下的位移。");
    else tips.push("左侧仅关闭位移，保留接触、散射与反光。");
    if(!current.currentStrength)tips.push("当前已关闭折射。");
    if(!current.middle.pixels)tips.push("中央没有完整覆盖的像素，可能是孔洞或裁切。");
    else if(!current.middle.escaping)tips.push("中央没有有效直达光。");
    $("note").textContent=tips.join("");
    $("stats").replaceChildren();
    const chart=$("chart");
    chart.replaceChildren();
    const maximum=Math.max(...[current,current.reference].filter(Boolean)
      .flatMap(o=>[o.whole.meanLength||0,o.middle.meanLength||0]),1e-10);
    for(const [label,id] of [["中央","middle"],["整面","whole"]]){
      const row=current[id],r=current.reference?.[id];
      const tr=document.createElement("tr");
      const length=(r?pct(r.meanLength)+" → ":"")+pct(row.meanLength);
      for(const txt of [label,length,row.escaping.toLocaleString("zh-CN"),number(row.rgbMAE)]){
        const cell=document.createElement(tr.childElementCount?"td":"th");
        cell.textContent=txt;tr.append(cell);
      }
      $("stats").append(tr);
      const group=document.createElement("div"),title=document.createElement("strong");
      title.textContent=label+"平均位移";
      group.append(title);
      for(const [name,item] of [[left(),r],[right(),row]])if(item){
        const label=document.createElement("span"),bar=document.createElement("i"),n=document.createElement("b");
        label.textContent=name;
        bar.style.setProperty("--amount",100*(item.meanLength||0)/maximum+"%");
        n.textContent=pct(item.meanLength);
        group.append(label,bar,n);
      }
      chart.append(group);
    }
    $("raw").textContent=JSON.stringify(current,null,2);
    split();layout();
  }
  for(const btn of modes)btn.onclick=()=>{mode=btn.dataset.mode;show()};
  basis.onchange=show;
  cut.oninput=split;
  for(const [id,value] of [["left",100],["right",0]]){
    $(id).onclick=()=>{cut.value=cut.valueAsNumber===value?50:value;split()};
  }
  $("zoom").onchange=$("showGuide").onchange=layout;
  addEventListener("resize",layout);
  $("save").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([$("raw").textContent+"\n"],{type:"application/json"}));
    a.download="Glass-field.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),20000);
  };
  show();
}
function documentFor(data){
  const payload=JSON.stringify(data).replace(/</g,"\\u003c");
  // HTML parsers normalize Windows newlines before checking a script hash.
  const js="("+viewer.toString().replace(/\r\n?/g,"\n")+")()";
  const hash=createHash("sha256").update(js).digest("base64");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>整面检查 · Liquid Glass</title>
<style>
:root{font:16px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;color:#171c28;background:#f4f5f8;--accent:#284fc6;--edge:#dce0e9;--mute:#596378}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0}
main{width:min(1130px,94%);margin:auto;padding:32px 0}
header,footer,.row,.line,#labels,#scale,.modes,.options{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header,footer,.line,.row{justify-content:space-between}
header{margin-bottom:24px}
h1{font-size:clamp(27px,4.5vw,43px);line-height:1.35;letter-spacing:-.045em;margin:5px 0}
h2{font-size:20px;margin:0 0 14px}
p{margin:0}
small,.micro{font:600 11px/1.4 Consolas,monospace;letter-spacing:.12em;color:var(--accent)}
#context,footer,.note,summary,#scale,#labels,.options{font-size:14px;color:var(--mute)}
button,input,select{font:inherit;color:inherit;accent-color:var(--accent)}
button,select{border:1px solid var(--edge);background:white;border-radius:24px;padding:8px 15px;font-size:14px;font-weight:600;cursor:pointer}
select:disabled{opacity:1;cursor:default}
button:hover,select:hover{border-color:#8592bd}
button[aria-pressed=true],#save{background:#212a40;border-color:#212a40;color:white}
:focus-visible{outline:3px solid #175ded;outline-offset:3px}
.card{background:white;border:1px solid var(--edge);border-radius:22px;overflow:hidden}
.row,.line{padding:15px 18px}
.modes{gap:5px}
.modes button{border-color:transparent}
.modes button:hover{border-color:#8592bd}
.frame{background:#0e1015}
#view{position:relative;width:100%;margin:auto;overflow:hidden;isolation:isolate;user-select:none}
#view img,#beforePane,#cut,#line,#guide{position:absolute;pointer-events:none}
#beforePane{inset:0;clip-path:inset(0 calc(100% - var(--cut)) 0 0)}
#line{top:0;bottom:0;width:2px;left:var(--cut);transform:translateX(-1px);background:white;box-shadow:0 0 0 1px #0008}
#line::after{content:"‹  ›";white-space:pre;text-align:center;line-height:35px;font:600 19px/35px "Segoe UI",sans-serif;position:absolute;left:1px;top:50%;transform:translate(-50%,-50%);width:36px;height:36px;border-radius:50%;background:#fff;color:#21273c;box-shadow:0 2px 9px #0005}
#guide{border:1px dashed #fff;outline:1px solid #12182696;box-shadow:inset 0 0 0 1px #12182696}
#cut{inset:0;margin:0;opacity:0;cursor:ew-resize;pointer-events:auto;width:100%;height:100%;touch-action:pan-y}
#view:has(#cut:focus-visible)::after{content:"";position:absolute;inset:0;border:4px solid #1c5bfa;box-shadow:inset 0 0 0 2px white;pointer-events:none}
#labels span{font-size:13px}
.options label{display:flex;align-items:center;gap:4px;min-height:36px}
#scale i{width:min(25vw,150px);height:9px;background:linear-gradient(90deg,#1c1a33,#4446ab,#1db4cf,#9eeebd,#ffe273);border-radius:6px}
.metrics{padding:20px;border-top:1px solid var(--edge);display:grid;grid-template-columns:1.65fr 1fr;gap:28px;align-items:center}
table{border-collapse:collapse;width:100%;font-size:15px;text-align:right;font-variant-numeric:tabular-nums}
th,td{padding:9px 0}
th:first-child{text-align:left}
thead th{font-weight:500;color:var(--mute);font-size:14px}
tbody tr{border-top:1px solid var(--edge)}
td:nth-child(2){color:var(--accent);font-weight:650}
.note{line-height:1.85}
details{margin-top:20px;padding:15px 0;border-block:1px solid var(--edge)}
summary{cursor:pointer;font-weight:600}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}
footer{margin-top:18px;overflow-wrap:anywhere}
footer span{max-width:100%}
#chart{display:none}
@media(min-width:1040px){
  main{width:min(1340px,94%);padding-top:22px}
  header{margin-bottom:18px}
  h1{font-size:34px}
  .card{display:grid;grid-template-columns:minmax(0,1fr) 365px;grid-template-rows:auto 1fr auto}
  .row,.line{grid-column:1}
  .frame{grid-column:1;display:flex;align-items:center;background:#edeff3}
  #view{flex:none}
  .metrics{grid-column:2;grid-row:1/4;grid-template-columns:minmax(0,1fr);align-content:center;border:none;border-left:1px solid var(--edge);gap:24px;padding:24px 20px}
  table,thead th{font-size:13px}
  #chart{display:grid;gap:20px}
  #chart div{display:grid;grid-template-columns:44px 1fr 76px;align-items:center;column-gap:10px;row-gap:6px;color:var(--mute);font-size:13px}
  #chart strong{display:block;color:#171c28;font-size:16px;margin-bottom:6px;grid-column:1/-1}
  #chart b{font:600 16px/1.2 "Segoe UI",sans-serif;font-variant-numeric:tabular-nums;text-align:right}
  #chart b:last-child{color:var(--accent)}
  #chart i{background:#eceef6;height:9px;border-radius:5px;overflow:hidden}
  #chart i::after{content:"";display:block;height:100%;width:var(--amount);background:#929eb9;border-radius:5px}
  #chart i:last-of-type::after{background:var(--accent)}
}
@media(max-width:820px){.metrics{grid-template-columns:1fr;gap:14px}.line,.row{gap:9px}}
@media(max-width:560px){main{padding:16px 0}.row,.line,.metrics{padding:12px}.modes{width:100%;justify-content:space-between}.modes button{flex:1;padding:8px 1px}table,thead th,button,select,.options,.note{font-size:13px}#labels{justify-content:space-between;width:100%}#save{padding:7px 13px}header{gap:10px;margin-bottom:16px}.card{border-radius:15px}#labels{gap:5px}}
@media(max-width:350px){table,thead th{font-size:12px}.modes button{font-size:12px}.row,.line,.metrics{padding:9px}}
@media(forced-colors:active){button[aria-pressed=true]{outline:2px solid Highlight}#guide{outline:2px dashed CanvasText}}
</style>
</head>
<body><main>
<header><div><small>LIQUID GLASS  /  FIELD STUDY</small><h1>整面检查</h1><p id="context"></p></div>
<button id="save">保存当前数据 ↓</button></header>
<noscript>请允许本地脚本，以便显示冻结画面和读数。</noscript>
<section class="card" aria-label="冻结画面与测量结果">
<div class="row"><select id="basis" aria-label="选择对照基准"><option value="pressure">对照静置</option><option value="refraction">对照关折射</option></select>
<div class="modes" role="group" aria-label="检查方式">
<button data-mode="pair">同帧对照</button><button data-mode="length">直达位移</button><button data-mode="difference">成像差</button></div></div>
<div class="frame"><div id="view">
<img id="current" alt="当前画面"><div id="beforePane"><img id="before" alt="基准画面"></div>
<img id="heat" alt="热图" hidden><div id="guide"></div><div id="line"></div>
<input aria-label="分界线位置" id="cut" type="range" min="0" max="100" step="1" value="50">
</div></div>
<div class="line"><div id="labels"><button id="left">静置</button><span>拖动或按方向键</span><button id="right">按下</button></div>
<div id="scale" hidden>0<i></i><span id="maximum"></span> 平方根色标</div>
<div class="options"><label><input type="checkbox" id="zoom" checked>放大轮廓</label><label><input type="checkbox" id="showGuide" checked>中央框</label></div></div>
<div class="metrics"><div id="chart" aria-hidden="true"></div><table aria-label="当前冻结记录"><thead><tr><th>范围</th><th>平均位移</th><th>有效直达光</th><th>RGB 差</th></tr></thead>
<tbody id="stats"></tbody></table><p class="note" id="note" role="status"></p></div></section>
<div class="note" style="padding:19px 3px 0">中央框取轮廓局部宽高各自中间的三分之一。两区只统计完整覆盖的像素。平均位移以可见短边为单位，排除没有直达光的像素。直达光计数取当前画面，RGB 差取两侧颜色的平均绝对差，范围 0–255。横线表示没有可用样本。</div>
<details><summary>查看当前对照的原始数据</summary><pre id="raw"></pre></details>
<footer><span id="device"></span><span id="preset"></span></footer>
</main><script type="application/json" id="data">${payload}</script><script>${js}</script></body></html>`;
}
module.exports={documentFor};
