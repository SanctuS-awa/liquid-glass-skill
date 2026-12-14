// Generate browser entry points from the same shared files as the lab and host.
"use strict";
const {mkdirSync,readFileSync,writeFileSync}=require("node:fs");
const {join,resolve}=require("node:path");
const {parseArgs}=require("node:util");

const modules=[
  ["contour","GlassContour"],["optics","GlassOptics"],["renderer","createGlassRenderer"],
  ["contact","GlassContact"],["glass-motion","GlassMotion"],["svg-fit","fitGlassPath"],
  ["preset","GlassPreset"],["host","GlassHost"]
];

function bundle() {
  const names=modules.map(([,name])=>name);
  const body=modules.map(([file,name])=>{
    const source=readFileSync(join(__dirname,"../assets/webgl2",file+".js"),"utf8");
    // Only redirect library bindings. Keep the real Window for CSS, observers
    // and host event listeners. Bare references resolve in the same closure.
    const writes=[...source.matchAll(/\bwindow\.(\w+)\s*=(?!=)/g)];
    if(writes.length!==1 || writes[0][1]!==name) throw Error(file+".js 的全局接口已变化，请核对导出清单。");
    const local=source.replace(/\bwindow\.(Glass[A-Z]\w*|createGlassRenderer|fitGlassPath)\b/g,(_,id)=>{
      if(!names.includes(id)) throw Error("缺少导出依赖 "+id);
      return id;
    });
    return "// "+file+".js\n"+local+"\n;";
  }).join("\n");
  const license=readFileSync(join(__dirname,"../LICENSE"));
  const header="/*!\n"+license.toString("utf8")+"\n*/\n";
  const list=names.join(", ");
  const shared="let "+list+";\n"+body+"\n";
  return {
    "LICENSE":license,
    "liquid-glass.d.mts":header+types,
    "liquid-glass.mjs":header+shared+"export { "+list+" };\n",
    "liquid-glass.js":header+`(() => {
"use strict";
if ("LiquidGlassFidelity" in globalThis) throw Error("LiquidGlassFidelity 已存在，请勿重复加载。");
${shared}
Object.defineProperty(globalThis,"LiquidGlassFidelity",{
  value:Object.freeze({ ${list} }), configurable:true
});
})();
`,
    "index.html":html,"example.css":css,"example.js":example
  };
}

const types=`// Browser bindings for liquid-glass.mjs. Units are stage coordinates unless noted.
export type Backdrop = HTMLCanvasElement | OffscreenCanvas | HTMLImageElement |
  HTMLVideoElement | ImageBitmap | ImageData;
export type Mesh = "full" | "compact";
export type World = readonly [left:number, top:number, width:number, height:number] | Float32Array;
export type Matrix3 = [number,number,number,number,number,number,number,number,number];
/** Column-major, affine stage-to-texel transform. Float32Array must have 9 elements. */
export type SceneMatrix = Readonly<Matrix3> | Float32Array;
export interface Point { x:number; y:number }
export interface Shape extends Point {
  width:number; height:number; radius?:number; rotation?:number; path?:string|null;
  restArea?:number; lightOffset?:number; press?:number;
  contact?:(Point & {progress?:number}) | null | undefined;
}
export interface Material {
  variant:"regular"|"clear"; ior:number; strength:number; thickness:number;
  sag:number; roughness:number; lightAngle:number;
}
export interface Prefs extends Partial<Material> {
  interactive?:boolean; reducedTransparency?:boolean; increasedContrast?:boolean;
  tint?:string|null; view?:"glass"|"normals"|"rays"|"field";
}
export interface RendererOptions { outlineCacheSize?:number; dynamicCapsules?:boolean }
export interface DrawOptions { clear?:boolean; mesh?:Mesh }
export interface Renderer {
  setBackdrop(source:Backdrop):void;
  draw(shapes:readonly Shape[], prefs?:Prefs, world?:World, sceneFromStage?:SceneMatrix, options?:DrawOptions):void;
  dispose():void;
}
export declare function createGlassRenderer(canvas:HTMLCanvasElement|OffscreenCanvas, options?:RendererOptions):Renderer;

export interface FrameInfo {
  width:number; height:number; left:number; top:number; dpr:number; reducedMotion:boolean;
  /** Time in milliseconds. */ time:number;
  /** Elapsed time in seconds. */ dt:number;
}
export interface Pass { shapes:readonly Shape[]; prefs?:Prefs; matrix?:SceneMatrix; mesh?:Mesh }
export interface HostFrame { passes:readonly Pass[]; position?:readonly [number,number]; animate?:boolean }
export type HostStatus = "waiting"|"ready"|"solid"|"lost"|"fallback"|"disposed";
export interface HostOptions {
  frame:(info:FrameInfo)=>HostFrame;
  onStatus?:(status:HostStatus,error?:unknown)=>void;
  maxDpr?:number; outlineCacheSize?:number;
}
export type Host = Readonly<{
  readonly status:HostStatus;
  setBackdrop(source:Backdrop|null):void;
  invalidate():void;
  renderNow(time?:number):void;
  retry():void;
  dispose():void;
}>;
export declare const GlassHost:Readonly<{
  create(canvas:HTMLCanvasElement, options:HostOptions):Host;
  cover(sw:number,sh:number,width:number,height:number,x?:number,y?:number):Matrix3;
}>;

export type PresetShape = Readonly<Point & {
  width:number; height:number; rotation:number; expansion:number;
} & (
  {id:"box"|"circle"|"pill"; path:null; rounding:number} |
  {id:"diamond"|"star"|"heart"|"flower"|"ring"|"blob"|"clover"|"custom"; path:string; rounding:0}
)>;
export interface PresetInput {
  readonly shape:PresetShape;
  readonly material:Readonly<Material>;
  readonly interaction:Readonly<{enabled:boolean;pin:null} | {enabled:true;pin:Readonly<Point>}>;
  readonly refraction:boolean;
}
export interface PresetData extends PresetInput {
  readonly format:"liquid-glass-fidelity"; readonly version:1;
}
export interface Geometry extends Shape { radius:number; path:string|null; rotation:number; restArea:number }
export interface Preset {
  readonly data:PresetData;
  readonly frame:(width:number,height:number)=>{
    shapes:[Geometry & {press:number}]; prefs:Material & Prefs & {interactive:boolean}
  };
}
export declare const GlassPreset:Readonly<{
  parse(text:string):Preset;
  read(file:Blob):Promise<Preset>;
  stringify(input:PresetInput|PresetData):string;
  geometry(shape:PresetShape,width:number,height:number):Geometry;
  contact(box:Pick<Geometry,"width"|"height"|"rotation">,pin:Point,cx:number,cy:number):Point & {progress:1};
}>;

export declare class GlassContact {
  began:number; clientX:number; clientY:number;
  constructor(event:Pick<PointerEvent,"timeStamp"|"clientX"|"clientY">);
  move(event:Pick<PointerEvent,"clientX"|"clientY">):void;
  sample(now:number,stage:Pick<Element,"getBoundingClientRect">,width:number,height:number,reduced?:boolean):
    (Point & {progress:number}) | undefined;
}
export declare const GlassMotion:Readonly<{
  step(state:{value:number;velocity:number},target:number,seconds:number,omega?:number,damping?:number):boolean;
  follow(value:number,target:number,seconds:number,rate?:number):number;
}>;
export declare function fitGlassPath(value:string):string;

export interface ContourField {
  width:number; height:number; distances:Float32Array; padding:number;
  bounds:[number,number,number,number]; euler:number; frameWidth:number; frameHeight:number;
}
export interface Membrane {
  width:number; height:number; dx:number; dy:number; data:Float32Array;
  iterations:number; correction:number; tolerance:number; euler:number;
}
export declare const GlassContour:Readonly<{
  build(path:string,aspect:number):ContourField;
  membrane(width:number,height:number,radius:number,field?:ContourField|null,resolution?:number):Membrane;
}>;
type Finish = Readonly<{roughness:number;extinction:number}>;
export declare const GlassOptics:Readonly<{
  material:Readonly<{ior:number;thickness:number;sag:number;lightAngle:number;regular:Finish;clear:Finish}>;
  vertexSource:string; fragmentSource:string; meterVertex:string; meterFragment:string;
}>;
`;

const html=`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>玻璃预设预览</title>
<link rel="stylesheet" href="./example.css">
<script defer src="./liquid-glass.js"></script>
<script defer src="./example.js"></script>
</head>
<body>
<main>
  <h1>玻璃预设预览</h1>
  <p>选择在自由实验页保存的 JSON 预设，切换底图观察折射。</p>
  <div>
    <canvas id="paper" width="960" height="640" aria-hidden="true"></canvas>
    <canvas id="overlay" aria-hidden="true"></canvas>
  </div>
  <footer>
    <button type="button">切换底图</button>
    <label>导入预设 <input type="file" accept=".json,application/json"></label>
  </footer>
  <p><output id="state">准备中</output> · <output id="result">示例胶囊</output></p>
</main>
</body>
</html>
`;
const css=`body {margin:0;background:#0d1724;color:#f6f9ff;font:16px/1.5 system-ui,sans-serif}
main {width:min(92%,790px);margin:6vh auto}
h1 {font-size:1.7rem;margin:0}
p {color:#c7d6ec}
div {position:relative;height:clamp(240px,52vh,510px);overflow:hidden;border-radius:20px}
canvas {position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#paper {object-fit:cover}
#overlay:not([data-glass=ready]) {visibility:hidden}
footer,label {display:flex;flex-wrap:wrap;gap:12px;align-items:center;max-width:100%}
footer {margin-top:20px;justify-content:space-between}
button,input::file-selector-button {background:#d9ebff;color:#102234;font:inherit;border:0;border-radius:8px;padding:9px 16px;cursor:pointer}
input {max-width:100%;font:inherit}
`;
const example=`(() => {
  "use strict";
  const {GlassHost,GlassPreset}=globalThis.LiquidGlassFidelity;
  const paper=document.querySelector("#paper"), overlay=document.querySelector("#overlay");
  const input=document.querySelector("input"), result=document.querySelector("#result");
  let preset=GlassPreset.parse(JSON.stringify({
    format:"liquid-glass-fidelity",version:1,
    shape:{id:"pill",path:null,x:.5,y:.5,width:94,height:38,rounding:50,rotation:-12,expansion:1},
    material:{variant:"clear",ior:1.5,strength:1,thickness:.4,sag:.125,roughness:.012,lightAngle:235},
    interaction:{enabled:true,pin:null},refraction:true
  }));
  const host=GlassHost.create(overlay,{
    frame({width,height}) { return {passes:[preset.frame(width,height)]}; },
    onStatus(state) {
      document.querySelector("#state").textContent={
        waiting:"准备中",ready:"玻璃已就绪",solid:"已按系统偏好隐藏玻璃",
        lost:"等待图形恢复",fallback:"当前仅显示底图",disposed:"已释放"
      }[state];
    }
  });
  let warm=false;
  function paint() {
    const ctx=paper.getContext("2d"), sky=ctx.createLinearGradient(0,0,960,640);
    sky.addColorStop(0,warm?"#601e48":"#0a1956");
    sky.addColorStop(1,warm?"#fd8f4e":"#21aeaa");
    ctx.fillStyle=sky;
    ctx.fillRect(0,0,960,640);
    ctx.strokeStyle=warm?"#ffd279":"#b0f8ee";
    for(let i=-480;i<1440;i+=48) {
      ctx.lineWidth=i%192 ? 3 : 12;
      ctx.beginPath(); ctx.moveTo(i,0); ctx.lineTo(i+(warm?-430:430),640); ctx.stroke();
    }
    host.setBackdrop(paper);
  }
  document.querySelector("button").addEventListener("click",()=>{ warm=!warm; paint(); });
  input.addEventListener("change",async()=>{
    const file=input.files[0];
    if(!file) return;
    input.disabled=true;
    try {
      preset=await GlassPreset.read(file);
      host.invalidate();
      result.textContent="已导入预设";
    } catch(error) { result.textContent=error.message; }
    finally { input.value=""; input.disabled=false; }
  });
  window.addEventListener("pagehide",event=>{ if(!event.persisted) host.dispose(); });
  paint();
})();
`;

function main() {
  const {values}=parseArgs({options:{out:{type:"string"},help:{type:"boolean"}}});
  const usage="node scripts/export_web.cjs --out <新目录>";
  if(values.help) { console.log(usage); return; }
  if(!values.out?.trim()) throw Error(usage);
  const destination=resolve(values.out);
  const files=bundle();
  try { mkdirSync(destination); }
  catch(error) {
    if(error.code==="EEXIST") throw Error("目标已存在，请指定新目录。 "+destination);
    throw error;
  }
  for(const [name,bytes] of Object.entries(files)) writeFileSync(join(destination,name),bytes,{flag:"wx"});
  console.log(join(destination,"index.html"));
}
module.exports={bundle};
if(require.main===module) {
  try { main(); } catch(error) { console.error(error.message); process.exitCode=1; }
}
