// Run from the skill directory. See references/renderer.md for scope and limits.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {parseArgs} = require("node:util");
const {createHash} = require("node:crypto");
const {chromium} = require("playwright");

async function run() {
  const {values} = parseArgs({options: {
    baseline: {type:"string"}, channel: {type:"string",default:"chrome"}, timing: {type:"boolean"}
  }});
  const browser = await chromium.launch({channel:values.channel,headless:true});
  try {
    const page = await browser.newPage({offline:true,deviceScaleFactor:1});
    const hashes = {};
    async function load(key, file) {
      const bytes = fs.readFileSync(file);
      hashes[key] = createHash("sha256").update(bytes).digest("hex");
      await page.addScriptTag({content:bytes.toString("utf8")});
    }
    const engine = path.resolve(__dirname,"../assets/webgl2");
    for (const file of ["contour","optics"]) await load(file,path.join(engine,file+".js"));
    if (values.baseline) {
      await load("baseline",values.baseline);
      await page.evaluate(() => {
        window.previousRenderer = window.createGlassRenderer;
        if (!window.previousRenderer) throw Error("基线缺少 createGlassRenderer");
        delete window.createGlassRenderer;
      });
    }
    await load("renderer",path.join(engine,"renderer.js"));
    if (values.timing) await load("timer",path.join(__dirname,"measure_webgl.js"));
    const results = await page.evaluate(check,Boolean(values.timing));
    console.log(JSON.stringify({browser:browser.version(),hashes,...results},null,2));
  } finally {
    await browser.close();
  }
}

async function check(timing) {
  const assert = (ok,message) => { if (!ok) throw Error(message); };
  function rejects(fn,pattern) {
    try { fn(); } catch (error) {
      if (pattern.test(error.message)) return;
      throw error;
    }
    throw Error("应拒绝无效调用 " + pattern);
  }
  function canvas() {
    return Object.assign(document.createElement("canvas"),{width:320,height:144});
  }
  function wallpaper(phase) {
    const c = canvas(), ctx = c.getContext("2d");
    const data = ctx.createImageData(c.width,c.height);
    for (let y=0; y<c.height; y++) for (let x=0; x<c.width; x++) {
      const band = ((x+2*y+phase)%31)<9;
      data.data.set([(x+phase)%256,band?228:48,(3*y+phase)%256,255],4*(y*c.width+x));
    }
    ctx.putImageData(data,0,0);
    return c;
  }
  const output = canvas(), background = wallpaper(0);
  const gl = output.getContext("webgl2",{antialias:false,depth:false});
  assert(gl,"需要 WebGL 2");
  function read() {
    const {width,height} = output;
    const bytes = new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    assert(!gl.isContextLost() && gl.getError()===gl.NO_ERROR,"WebGL 读回或绘制失败");
    return bytes;
  }
  const same = (a,b,label) => {
    const i = a.findIndex((v,i) => v!==b[i]);
    assert(i===-1,label+" 首处差异在字节 "+i);
  };
  const frame = (r,...args) => { r.draw(...args); return read(); };
  const a = {x:30,y:49,width:42,height:42,radius:21,press:1,contact:{x:39,y:65}};
  const b = {x:199,y:48,width:94,height:36,radius:18,rotation:8};
  const c = {x:97,y:40,width:64,height:58,rotation:-17,press:0.6,
    path:"M0 0H1000V1000H0Z M320 320H680V680H320Z"};
  const group = [a,b,c];
  const shifted = [1,0,0,0,1,0,-113,8,1];
  const world = [0,0,320,144];
  const compact = {mesh:"compact"};
  const cases = [
    [group], [group,{variant:"clear"}], [group,{view:"rays"}], [group,{view:"normals"}],
    [[b],{tint:"#90b8ff80"},[10,-4,310,150],shifted],
    [group,{reducedTransparency:true,increasedContrast:true}]
  ];
  const report = {buffer:[output.width,output.height],dpr:devicePixelRatio};
  const reference = (window.previousRenderer || createGlassRenderer)(output);
  reference.setBackdrop(background);
  const expected = cases.map(args => frame(reference,...args));
  reference.dispose();
  gl.useProgram(null);

  // Track real WebGL allocations in a disposable test context, without engine hooks.
  const live = {}, counts = {}, peaks = {};
  let indexCount = 0;
  const drawElements = gl.drawElements.bind(gl);
  gl.drawElements = (...args) => {
    indexCount = args[1];
    drawElements(...args);
  };
  for (const kind of ["Program","Shader","Texture","Framebuffer","Buffer","VertexArray"]) {
    const make = gl["create"+kind].bind(gl), free = gl["delete"+kind].bind(gl);
    const set = live[kind] = new Set();
    peaks[kind] = counts[kind] = 0;
    gl["create"+kind] = (...args) => {
      const obj = make(...args);
      assert(obj,kind+" 创建失败");
      set.add(obj);
      counts[kind]++;
      peaks[kind] = Math.max(peaks[kind],set.size);
      return obj;
    };
    gl["delete"+kind] = obj => {
      assert(set.delete(obj),kind+" 未登记或重复删除");
      free(obj);
    };
  }
  function released() {
    for (const [kind,set] of Object.entries(live)) assert(!set.size,kind+" 尚未释放");
    assert(!gl.getParameter(gl.CURRENT_PROGRAM) && gl.getError()===gl.NO_ERROR,"WebGL 状态异常");
  }
  const status = gl.checkFramebufferStatus;
  gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_UNSUPPORTED;
  rejects(() => createGlassRenderer(output),/测光/);
  gl.checkFramebufferStatus = status;
  released();
  for (const outlineCacheSize of [0,1.5,65,NaN])
    rejects(() => createGlassRenderer(output,{outlineCacheSize}),/outlineCacheSize/);
  const single = createGlassRenderer(output,{outlineCacheSize:1});
  single.setBackdrop(background);
  same(frame(single,group),expected[0],"单项缓存逐个替换");
  assert(live.Texture.size===5,"单项缓存应只保留最后的 SVG 与三个共享纹理");
  single.dispose();
  released();
  const r = createGlassRenderer(output,{outlineCacheSize:2});
  r.setBackdrop(background);
  rejects(() => r.draw(group,{},world,undefined,{mesh:"unknown"}),/mesh/);
  rejects(() => r.draw(group,{},world,undefined,{clear:0}),/clear/);
  assert(!live.VertexArray.size,"不应预分配网格");
  const start = counts.Texture;
  const allocations = [], resident = [];
  // A, C, A', B, A, C. A' refreshes A despite changes to pose and mesh.
  for (const [i,item] of [a,c,{...a,x:40,width:52,height:52,radius:26,rotation:13},b,a,c].entries()) {
    r.draw([item],{},world,undefined,i<2?compact:{});
    allocations.push(counts.Texture-start);
    resident.push(live.Texture.size);
    const n = i<2 ? 192 : 640;
    assert(indexCount===n*(2*n+3),"网格分辨率异常");
    assert(live.VertexArray.size===(i<2?1:2),"网格未按需复用");
  }
  assert(allocations.join()==="1,3,3,4,4,6","LRU 命中或淘汰顺序异常");
  assert(resident.join()==="4,6,6,5,5,6","轮廓纹理未及时释放");
  report.lru = {limit:2,allocations,resident};
  r.dispose();
  r.dispose();
  rejects(() => r.draw(group),/已释放/);
  rejects(() => r.setBackdrop(background),/已释放/);
  released();

  const zoom = createGlassRenderer(output, {outlineCacheSize:1});
  zoom.setBackdrop(background);
  const layouts = [1,1.015,1.048,1.071,1.092,1.105,1.11,1.094,1.067,1.026,1];
  const ratios = new Set();
  const begin = counts.Texture;
  for(const k of layouts) {
    const item={x:10,y:4,width:218*k,height:86*k,radius:23*k};
    ratios.add(item.width / item.height);
    zoom.draw([item],{},world,undefined,compact);
  }
  assert(ratios.size>1,"缩放样本未触发浮点尾差");
  assert(counts.Texture===begin+1,"等比缩放不应重复构建轮廓");
  zoom.draw([{x:10,y:4,width:218.001,height:86,radius:23}],{},world,undefined,compact);
  zoom.draw([{x:10,y:4,width:218.001,height:86,radius:23.001}],{},world,undefined,compact);
  assert(counts.Texture===begin+3,"真实比例或圆角变化未刷新轮廓");
  report.zoom = {frames:layouts.length,rawRatios:ratios.size,uniformBuilds:1,distinctBuilds:2};
  zoom.dispose();
  released();

  const glass = createGlassRenderer(output);
  glass.setBackdrop(background);
  cases.forEach(([shapes,prefs,view,matrix],i) => {
    const actual = frame(glass,shapes,prefs,view,matrix);
    assert(actual.some(v => v!==0),"基线为空");
    same(actual,expected[i],"默认画质 "+i);
    same(actual,frame(glass,shapes,prefs,view,matrix,{mesh:"full",clear:true}),"显式 full "+i);
  });
  report.compatibility = {baseline:Boolean(window.previousRenderer),frames:cases.length,
    rgbaBytes:expected.length*expected[0].length,differentBytes:0};

  // Build the expected image from two disjoint footprints rendered independently.
  const left = frame(glass,[a]);
  const right = frame(glass,[b],{},world,shifted,compact);
  const wrong = frame(glass,[b],{},world,undefined,compact);
  assert(right.some((v,i) => v!==wrong[i]),"反例未检出矩阵变化");
  assert(left.some(Boolean) && right.some(Boolean) && !left.some((v,i) => v && right[i]),"分区样本无效");
  glass.draw([a]);
  const split = frame(glass,[b],{},world,shifted,{...compact,clear:false});
  same(split,left.map((v,i) => v+right[i]),"不同矩阵与网格分批绘制");
  same(split,frame(glass,[],{},world,undefined,{clear:false}),"空批应保留画面");
  assert(!frame(glass,[]).some(Boolean),"新一帧必须清空");
  const overlapping = {...b,x:46};
  const joined = frame(glass,[a,overlapping]);
  glass.draw([a]);
  same(joined,frame(glass,[overlapping],{},world,undefined,{clear:false}),"重叠区域的混合顺序");
  report.batches = {differentMatrices:true,overlap:true,emptyBatch:true};

  report.compact = [];
  for (const variant of ["regular","clear"]) for (const press of [0,1]) {
    const shapes = group.map(s => ({...s,press}));
    const full = frame(glass,shapes,{variant});
    const low = frame(glass,shapes,{variant},world,undefined,compact);
    const delta = [];
    let coverage = 0, changed = 0;
    for (let i=0;i<full.length;i+=4) {
      const p = full[i+3]>=128, q = low[i+3]>=128;
      if (!p && !q) continue;
      coverage++;
      if (p!==q) changed++;
      for (let k=i;k<i+3;k++) delta.push(Math.abs(full[k]-low[k]));
    }
    delta.sort((a,b) => a-b);
    const mae = delta.reduce((a,b) => a+b,0)/delta.length;
    report.compact.push({variant,press,coverage,changed,mae,p95:delta[Math.ceil(.95*delta.length)-1],max:delta.at(-1)});
    assert(coverage>0 && changed/coverage<.01 && mae<=8,"小控件画质偏差过大 "+JSON.stringify(report.compact.at(-1)));
  }
  for (const view of ["glass","normals","rays"]) {
    const diagnostic = () => frame(glass,group,{view},world,undefined,compact);
    const original = diagnostic();
    glass.setBackdrop(wallpaper(77));
    const changed = diagnostic();
    if (view==="glass") assert(changed.some((v,i) => v!==original[i]),"换壁纸未改变材质图");
    else same(original,changed,"仅换壁纸 "+view);
    glass.setBackdrop(background);
  }
  glass.draw([a,b,c,{...a,radius:0},{...a,radius:10}]);
  assert(live.Texture.size===8,"默认应只保留四组轮廓，其中一组含距离场");
  glass.dispose();
  released();
  report.resources = {created:counts,peakLive:peaks,unreleased:0};

  // Time a fresh, uninstrumented context. No uploads or pixel readbacks in the loop.
  if (timing) {
    const target = canvas(), bench = createGlassRenderer(target);
    const gpu = target.getContext("webgl2");
    try {
      bench.setBackdrop(background);
      if (!gpu.getExtension("EXT_disjoint_timer_query_webgl2")) report.gpu = "计时扩展不可用";
      else {
        report.gpu = [];
        for (const mesh of ["full","compact","compact","full"]) {
          const stats = await measureGlassGPU(gpu,i => {
            for (const shape of group) shape.press = .5-.5*Math.cos(i/12);
            bench.draw(group,{},world,undefined,{mesh});
          },{warmup:20,samples:60});
          report.gpu.push({mesh,...stats});
        }
        assert(!gpu.isContextLost() && gpu.getError()===gpu.NO_ERROR,"GPU 计时无效");
      }
    } finally {
      bench.dispose();
    }
  }
  return report;
}

run().catch(error => { console.error(error); process.exitCode = 1; });
