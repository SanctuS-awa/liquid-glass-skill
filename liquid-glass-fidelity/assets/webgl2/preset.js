// Portable glass settings. The only free-form input is a bounded SVG d value.
// No wallpaper, file metadata, browser settings or diagnostics belong here.
window.GlassPreset=(()=>{
  "use strict";
  const maxBytes=64*1024;
  const format="liquid-glass-fidelity",version=1;
  const pathShapes=["diamond","star","heart","flower","ring","blob","clover","custom"];
  const plainShapes=["box","circle","pill"];

  function fields(item,keys) {
    if(!item||typeof item!=="object"||Array.isArray(item)||
       Object.keys(item).length!==keys.length||keys.some(k=>!Object.hasOwn(item,k)))
      throw Error("预设字段缺失或包含不支持的内容。");
  }
  function number(value,lo,hi,name,step) {
    if(!Number.isFinite(value)||value<lo||value>hi||
       (step&&Math.abs(value/step-Math.round(value/step))>1e-8))
      throw Error(name+"应在 "+lo+" 至 "+hi+" 之间"+(step?"，步长 "+step:"")+"。");
  }
  function validPath(d,aspect) {
    if(typeof d!=="string"||d.length>48*1024||!/^[ \t\r\n]*[Mm][ \t\r\n\d.,+EeAaCcHhLlMmQqSsTtVvZz-]+$/.test(d))
      throw Error("仅支持 48 KiB 以内的 SVG 路径 d 值。");
    // Path2D alone can silently draw an incomplete prefix. Require the whole
    // path to parse before rasterizing and checking the even-odd filled area.
    const property=["d","clip-path"].find(name=>window.CSS?.supports?.(name,'path("M0 0")'));
    if(!property) throw Error("此浏览器无法完整验证 SVG 路径。");
    if(!CSS.supports(property,'path("'+d.replace(/\s+/g," ")+'")'))
      throw Error("SVG 路径不完整或语法有误。");
    for(const [token] of d.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][-+]?\d+)?/g))
      number(Number(token),-100000,100000,"路径参数");
    GlassContour.build(d,aspect);
  }
  function validate(data) {
    fields(data,["format","version","shape","material","interaction","refraction"]);
    if(data.format!==format||data.version!==version)
      throw Error("仅支持 Liquid Glass 第 1 版预设。");
    const {shape:s,material:m,interaction:i}=data;
    fields(s,["id","path","x","y","width","height","rounding","rotation","expansion"]);
    fields(m,["variant","ior","strength","thickness","sag","roughness","lightAngle"]);
    fields(i,["enabled","pin"]);
    if(!plainShapes.includes(s.id)&&!pathShapes.includes(s.id)) throw Error("未知的玻璃轮廓。");
    number(s.x,0,1,"中心横坐标");number(s.y,0,1,"中心纵坐标");
    // Freehand sizes retain sub-percent precision and may span a wide stage.
    for(const key of ["width","height"]) {
      if(s.id==="custom") number(s[key],.125,1000,"自定义尺寸");
      else number(s[key],4,160,"轮廓尺寸",1);
    }
    number(s.rounding,0,50,"圆角",1);number(s.rotation,-180,180,"旋转",1);
    number(s.expansion,1,6,"展开倍率",.001);
    if(!["regular","clear"].includes(m.variant)) throw Error("未知的材质。");
    number(m.ior,1,2,"折射率",.01);number(m.strength,0,2,"强度",.01);
    number(m.thickness,.2,.8,"厚度",.01);number(m.sag,0,m.thickness,"整面拱高",.005);
    number(m.roughness,0,.4,"粗糙度",.001);number(m.lightAngle,0,360,"光向",1);
    if(typeof i.enabled!=="boolean"||typeof data.refraction!=="boolean")
      throw Error("交互与折射必须是布尔值。");
    if(i.pin!==null) {
      if(!i.enabled) throw Error("关闭交互时不能保持按压。");
      fields(i.pin,["x","y"]);
      number(i.pin.x,0,1,"触点横坐标");number(i.pin.y,0,1,"触点纵坐标");
    }
    if(pathShapes.includes(s.id)) {
      if(s.rounding!==0) throw Error("路径轮廓的圆角应为 0。");
      validPath(s.path,s.width/s.height);
    } else if(s.path!==null) throw Error("此轮廓不应包含路径。");
  }

  // Shared by the live laboratory and other hosts using a saved preset.
  function geometry(s,w,h) {
    const span=Math.min(w,h)/100;
    const width=s.width*span,height=s.height*span;
    return {x:s.x*w-width/2,y:s.y*h-height/2,width,height,
      restArea:width*height/(s.expansion*s.expansion),
      radius:Math.min(width,height)*s.rounding/100,rotation:s.rotation,path:s.path};
  }
  function contact(b,pin,cx,cy) {
    const a=b.rotation*Math.PI/180;
    const x=(pin.x-.5)*b.width,y=(pin.y-.5)*b.height;
    return {x:cx+x*Math.cos(a)-y*Math.sin(a),y:cy+x*Math.sin(a)+y*Math.cos(a),progress:1};
  }
  function parse(text) {
    if(typeof text!=="string"||text.length>maxBytes||new TextEncoder().encode(text).length>maxBytes)
      throw Error("请选择不超过 64 KiB 的 JSON 预设。");
    let data;
    try {data=JSON.parse(text)} catch {throw Error("无法解析预设，请选择 UTF-8 JSON 文件。")}
    validate(data);
    const {shape,material,interaction}=data;
    // JSON.parse keeps only the last occurrence of a key. Count the original
    // object members (excluding quoted strings) against the validated schema.
    const keys=[data,shape,material,interaction,interaction.pin].reduce(
      (n,item)=>n+(item?Object.keys(item).length:0),0);
    const members=text.match(/"(?:\\.|[^"\\])*"|:/g).filter(token=>token===":").length;
    if(members!==keys) throw Error("预设不能包含重复字段。");
    if(interaction.pin) Object.freeze(interaction.pin);
    Object.freeze(shape);Object.freeze(material);Object.freeze(interaction);Object.freeze(data);
    function frame(width,height) {
      if(![width,height].every(n=>Number.isFinite(n)&&n>0))
        throw Error("画布尺寸应为有限的正数。");
      const b=geometry(shape,width,height);
      b.press=interaction.pin?1:0;
      if(interaction.pin) b.contact=contact(b,interaction.pin,shape.x*width,shape.y*height);
      return {shapes:[b],prefs:{...material,interactive:interaction.enabled,
        strength:data.refraction?material.strength:0}};
    }
    return Object.freeze({data,frame});
  }
  async function read(file) {
    if(!file||!file.size||file.size>maxBytes) throw Error("请选择 1 字节至 64 KiB 的 JSON 预设。");
    let text;
    try {text=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer())}
    catch {throw Error("无法读取文件，请使用 UTF-8 编码。")}
    return parse(text);
  }
  function stringify({shape,material,interaction,refraction}) {
    const text=JSON.stringify({format,version,shape,material,interaction,refraction},null,2)+"\n";
    // A saved file must satisfy the same limits as an incoming preset.
    parse(text);
    return text;
  }
  return Object.freeze({parse,read,stringify,geometry,contact});
})();
