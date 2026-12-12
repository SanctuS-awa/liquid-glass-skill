// Scale an SVG d value to the shared 1000-unit drawing space. Only the d
// attribute is accepted. No document, style or code is imported.
window.fitGlassPath=function(value) {
  "use strict";
  const d=value.replace(/\s+/g," ").trim();
  const invalid=()=>{throw Error("请输入合法的 SVG 路径 d 值，以 M 或 m 开头。")};
  if(!/^[Mm][\dEeMmZzLlHhVvCcSsQqTtAa ,.+-]+$/.test(d)) invalid();
  if(CSS.supports('d','path("M0 0")')&&!CSS.supports('d','path("'+d+'")')) invalid();

  const ns="http://www.w3.org/2000/svg";
  const canvas=document.createElementNS(ns,"svg");
  canvas.style.cssText="position:fixed;inset:0;width:0;height:0;visibility:hidden";
  const path=document.createElementNS(ns,"path");
  path.setAttribute("d",d);
  canvas.append(path);document.body.append(canvas);
  let bounds;
  try {bounds=path.getBBox()} finally {canvas.remove()}
  const {width,height,x,y}=bounds;
  if(!(width>0&&height>0)) invalid();
  const scale=1000/Math.max(width,height);
  const shift={x:500-scale*(x+width/2),y:500-scale*(y+height/2)};
  const parameters={M:"xy",L:"xy",H:"x",V:"y",C:"xyxyxy",S:"xyxy",Q:"xyxy",T:"xy",A:"rrdffxy",Z:""};
  const number=/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
  const output=[];
  let i=0,command;
  while(i<d.length) {
    if(/[ ,]/.test(d[i])) {i++;continue}
    if(/[a-z]/i.test(d[i])) command=d[i++];
    if(!command) invalid();
    const upper=command.toUpperCase();
    const args=parameters[upper];
    if(args===undefined) invalid();
    const absolute=upper===command||output.length===0;
    output.push(command);
    for(const key of args) {
      while(i<d.length&&/[ ,]/.test(d[i])) i++;
      if(key==="f") {
        if(d[i]!=="0"&&d[i]!=="1") invalid();
        output.push(d[i++]);continue;
      }
      number.lastIndex=i;
      const match=number.exec(d);
      if(!match) invalid();
      i=number.lastIndex;
      const value=Number(match[0]);
      const transformed=key==="d"?value:value*scale+(absolute?(shift[key]||0):0);
      if(!Number.isFinite(transformed)) invalid();
      output.push(+transformed.toFixed(5));
    }
    if(upper==="Z") command=null;
    if(upper==="M") command=command==="m"?"l":"L";
  }
  return output.join(" ");
};
