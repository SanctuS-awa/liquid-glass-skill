// Optional. Uses an existing TypeScript CLI only. No package installation.
"use strict";
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const {mkdtempSync,writeFileSync,lstatSync,rmdirSync,unlinkSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {resolve,join}=require("node:path");
const {pathToFileURL}=require("node:url");
const {parseArgs}=require("node:util");
const {bundle}=require("./export_web.cjs");

function compiler() {
  const {values:{tsc}}=parseArgs({options:{tsc:{type:"string"}}});
  if(tsc) return resolve(tsc);
  for(const file of ["typescript/lib/tsc.js","typescript/lib/_tsc.js","typescript/bin/tsc"]) {
    try { return require.resolve(file,{paths:[process.cwd(),__dirname]}); } catch {}
  }
  throw Error("未找到本地 TypeScript。用 --tsc 指定已有的 typescript/lib/tsc.js 或 lib/_tsc.js。");
}

const valid=`
import * as api from "./liquid-glass.mjs";
import {GlassHost,GlassPreset,GlassOptics,GlassContour,GlassMotion,GlassContact,
  createGlassRenderer,fitGlassPath,type Shape,type Backdrop,type PresetInput} from "./liquid-glass.mjs";

declare const overlay:HTMLCanvasElement, file:File, event:PointerEvent, bitmap:ImageBitmap;
const input:PresetInput={
  shape:{id:"pill",path:null,rounding:50,x:.5,y:.5,width:80,height:32,rotation:0,expansion:1},
  material:{variant:"regular",ior:GlassOptics.material.ior,strength:1,thickness:.4,sag:.125,roughness:.09,lightAngle:235},
  interaction:{enabled:true,pin:{x:.4,y:.6}},refraction:true
};
const preset=GlassPreset.parse(GlassPreset.stringify(input));
const fromFile=await GlassPreset.read(file);
const data=fromFile.data;
const geometry=GlassPreset.geometry(data.shape,320,160);
if(data.interaction.pin) geometry.contact=GlassPreset.contact(geometry,data.interaction.pin,160,80);
const path=fitGlassPath("M0 0H100V80H0Z");
const field=GlassContour.build(path,1.25);
const heights:Float32Array=GlassContour.membrane(1.25,1,0,field).data;
const touch=new GlassContact(event);
touch.move(event);
const spring={value:0,velocity:0};
const host=GlassHost.create(overlay,{
  maxDpr:2,outlineCacheSize:4,
  onStatus(status,error) { if(status==="fallback" && error instanceof Error) console.log(error.message); },
  frame({left,top,width,height,time,dt,dpr,reducedMotion}) {
    const pass=preset.frame(width,height);
    pass.shapes[0].contact=touch.sample(time,overlay,width,height,reducedMotion);
    pass.shapes[0].press=GlassMotion.follow(spring.value,1,dt);
    pass.prefs.view="glass";
    const animate=GlassMotion.step(spring,1,dt);
    return {passes:[pass,{shapes:[geometry],mesh:"compact"}],position:[.5,.5],animate};
  }
});
const renderer=createGlassRenderer(overlay,{outlineCacheSize:8,dynamicCapsules:true});
const sources:Backdrop[]=[overlay,bitmap,new Image(),new ImageData(2,2),
  document.createElement("video"),new OffscreenCanvas(8,8)];
for(const source of sources) { host.setBackdrop(source); renderer.setBackdrop(source); }
const shape:Shape={x:1,y:1,width:60,height:30,radius:15,press:1,contact:{x:20,y:21}};
const transform=GlassHost.cover(800,400,320,160);
renderer.draw([shape],{tint:"#eeeeff",interactive:true},[0,0,320,160],transform,{clear:false,mesh:"full"});
renderer.draw([],undefined,undefined,[1,0,0,0,1,0,5,6,1]);
host.setBackdrop(null); host.invalidate(); host.renderNow(100); host.retry(); host.dispose(); renderer.dispose();
`;

// Unused @ts-expect-error directives make the compile fail if a misuse becomes accepted.
const invalid=[
  "host.status='ready';",
  "host.setBackdrop('wallpaper.jpg');",
  "renderer.setBackdrop(null);",
  "renderer.setBackdrop({width:1,height:1});",
  "renderer.draw([{width:10,height:20}]);",
  "renderer.draw([],{view:'unknown'});",
  "renderer.draw([],{},[1,2,3]);",
  "renderer.draw([],{},undefined,[1,0,0,1,0,0]);",
  "renderer.draw([],{},undefined,undefined,{mesh:'fast'});",
  "createGlassRenderer(overlay,{dynamicCapsules:1});",
  "GlassHost.create(overlay,{frame:()=>({shapes:[]})});",
  "GlassHost.create(overlay,{frame:async()=>({passes:[]})});",
  "GlassPreset.parse(file);",
  "preset.data.material.ior=1;",
  "GlassPreset.stringify({...input,interaction:{enabled:false,pin:{x:0,y:0}}});",
  "GlassPreset.stringify({...input,shape:{...input.shape,id:'custom',path:null}});",
  "GlassMotion.step({value:0},1,.01);",
  "new GlassContact({clientX:0,clientY:0});"
];

async function main() {
  const tsc=compiler();
  const root=mkdtempSync(join(tmpdir(),"glass-types-"));
  const directory=lstatSync(root),owned=new Map();
  function create(name,text) {
    const path=join(root,name);
    writeFileSync(path,text,{flag:"wx"});
    owned.set(path,lstatSync(path));
    return path;
  }
  function compile(...args) {
    const result=spawnSync(process.execPath,[tsc,...args],{cwd:root,encoding:"utf8"});
    if(result.error) throw result.error;
    if(result.status!==0) throw Error(result.stdout+result.stderr || "TypeScript exited "+result.status);
    return result.stdout.trim();
  }
  try {
    const version=compile("--version"),sources=bundle();
    const entry=create("liquid-glass.mjs",sources["liquid-glass.mjs"]);
    create("liquid-glass.d.mts",sources["liquid-glass.d.mts"]);
    const keys=Object.keys(await import(pathToFileURL(entry).href));
    const names=keys.map(name=>JSON.stringify(name)).join(" | ");
    const exact=`type Runtime = ${names};
type Difference = Exclude<Runtime,keyof typeof api> | Exclude<keyof typeof api,Runtime>;
const noMissingOrExtra: [Difference] extends [never] ? true : false = true;
`;
    create("test.mts",valid+exact+invalid.map(line=>"// @ts-expect-error\n"+line+"\n").join(""));
    create("tsconfig.json",JSON.stringify({files:["test.mts"],compilerOptions:{
      strict:true,noUncheckedIndexedAccess:true,exactOptionalPropertyTypes:true,verbatimModuleSyntax:true,
      module:"NodeNext",moduleResolution:"NodeNext",target:"ES2022",types:[],lib:["DOM","ES2022"]
    }}));
    compile("--noEmit","--project","tsconfig.json","--pretty","false");
    return {pass:true,version,keys,expectedErrors:invalid.length};
  } finally {
    const current=lstatSync(root);
    assert.ok(current.isDirectory() && current.ino===directory.ino && current.dev===directory.dev);
    for(const [path,stat] of owned) {
      const now=lstatSync(path);
      assert.ok(now.isFile() && now.ino===stat.ino && now.dev===stat.dev &&
        now.mtimeMs===stat.mtimeMs && now.size===stat.size);
      unlinkSync(path);
    }
    rmdirSync(root);
  }
}
main().then(report=>console.log(JSON.stringify(report,null,2))).catch(error=>{
  console.error(error.message);
  process.exitCode=1;
});
