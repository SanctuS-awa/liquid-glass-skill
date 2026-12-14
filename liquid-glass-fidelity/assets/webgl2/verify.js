// Read-only inspection. Nothing measured here feeds back into rendering.
// PNG bytes and the user's SVG path are discarded after SHA-256 hashing.
window.GlassVerification = (() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const labels={wallpaper:"壁纸",normals:"法线",rays:"折射位移",glass:"玻璃层"};
  const conditions={
    context:"图形上下文",stage:"画布尺寸",buffer:"像素尺寸",dpr:"像素比",
    shape:"轮廓",pathSHA256:"轮廓路径",center:"位置",size:"大小",rounding:"圆角",
    rotation:"旋转",expansion:"展开倍率",interactive:"交互",pressure:"压力",contact:"触点",
    variant:"材质",ior:"折射率",strength:"强度",bypass:"关闭折射",sag:"拱高",
    thickness:"厚度",roughness:"粗糙度",lightAngle:"光向",reducedTransparency:"减少透明度",
    increasedContrast:"高对比度",crop:"壁纸缩放或平移"
  };

  async function hash(bytes) {
    const sha=await crypto.subtle.digest("SHA-256",bytes);
    return [...new Uint8Array(sha)].map(b=>b.toString(16).padStart(2,"0")).join("");
  }
  async function digest(canvas) {
    const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!png) throw Error("无法编码画面");
    return hash(await png.arrayBuffer());
  }
  function inspectRays(canvas) {
    // The diagnostic shader encodes displacement length in blue. Read the
    // actual 8-bit buffer, excluding all partially covered edge pixels.
    const gl=canvas.getContext("webgl2");
    const {width,height}=canvas;
    const mask=new Uint8Array(width*height),pixels=new Uint8Array(mask.length*4);
    function read() {
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR) throw Error("未能读取玻璃画面，请重试。");
    }
    read();
    let coveredPixels=0,nonzeroPixels=0;
    for(let i=3;i<pixels.length;i+=4) {
      if(pixels[i]!==255) continue;
      mask[i>>>2]=1;
      coveredPixels++;
      if(pixels[i-1]!==0) nonzeroPixels++;
    }
    if(!coveredPixels) throw Error("画面中没有完全覆盖的玻璃像素。请放大轮廓或移回画布。");
    // An isolated one-code change in the GPU result can change the entire
    // digest. Require two consecutive byte-identical draws of the SAME input.
    // This runs only on explicit capture. Do not compare against a preferred
    // hash or discard changes in any part of the image.
    function stableMaterial(redraw) {
      redraw();read();
      const rows=Math.min(128,height),tile=new Uint8Array(width*rows*4);
      const deltas=[];
      for(let attempt=2;attempt<=4;attempt++){
        redraw();
        let changedChannels=0,peak=0;
        for(let y=0;y<height;y+=rows){
          const h=Math.min(rows,height-y),begin=4*y*width;
          gl.readPixels(0,y,width,h,gl.RGBA,gl.UNSIGNED_BYTE,tile);
          if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error("未能读取玻璃画面，请重试。");
          for(let i=0;i<4*width*h;i++){
            if(pixels[begin+i]===tile[i])continue;
            changedChannels++;
            peak=Math.max(peak,Math.abs(pixels[begin+i]-tile[i]));
            pixels[begin+i]=tile[i];
          }
        }
        deltas.push({changedChannels,peak});
        if(!changedChannels)return {draws:attempt,deltas};
      }
      throw Error("重复绘制的玻璃层未稳定，未写入本次记录。");
    }
    // Reuse the last matched frame. Only pack interior RGB, so a shadow-only
    // change cannot pass the comparison.
    function interiorHash() {
      let k=0;
      for(let i=0;i<mask.length;i++) {
        if(!mask[i]) continue;
        const p=i*4;
        pixels[k++]=pixels[p];pixels[k++]=pixels[p+1];pixels[k++]=pixels[p+2];
      }
      return hash(pixels.subarray(0,k));
    }
    return {rays:{coveredPixels,nonzeroPixels},interiorHash,stableMaterial};
  }

  async function capture(prepare) {
    if(!crypto.subtle) throw Error("请在本机 Chrome 或安全上下文打开");
    const {render,state,path,wallpaper,valid}=await prepare();
    const time=new Date().toISOString();
    // toBlob snapshots synchronously. Enqueue all images in one event turn,
    // restoring the visible view before the browser can present a diagnostic.
    const pending=[];
    let rays,stability;
    function snapshot(view) {
      const canvas=render(view);
      pending.push(digest(canvas));
      return canvas;
    }
    try {
      snapshot("wallpaper");snapshot("normals");
      const inspection=inspectRays(snapshot("rays"));
      rays=inspection.rays;
      let glass;
      stability=inspection.stableMaterial(()=>{glass=render("glass")});
      pending.push(digest(glass));
      pending.push(inspection.interiorHash());
    } finally {
      // If rendering throws mid-capture, the earlier encodes can still finish.
      for(const p of pending) p.catch(()=>{});
      render("current");
    }
    const values=await Promise.all(pending);
    const interiorRGBSHA256=values.pop();
    const pngSHA256=Object.fromEntries(Object.keys(labels).map((view,i)=>[view,values[i]]));
    state.pathSHA256=path?await hash(new TextEncoder().encode(path)):null;
    if(!valid()) throw Error("采集期间画面已更新，请重新记录。");
    return {time,state,wallpaper,rays,stability,pngSHA256,interiorRGBSHA256};
  }

  function compare(reference,current) {
    const inputsChanged=Object.keys(conditions).filter(k=>
      JSON.stringify(value(reference,k))!==JSON.stringify(value(current,k)));
    const changed=Object.keys(labels).filter(k=>reference.pngSHA256[k]!==current.pngSHA256[k]);
    let result;
    if(inputsChanged.length) result="conditions-changed";
    else if(changed.includes("normals")||changed.includes("rays")) result="optics-changed";
    else if(!changed.includes("wallpaper")) result="same-wallpaper";
    else if(!current.rays.nonzeroPixels) result="no-displacement";
    else if(!changed.includes("glass")) result="same-glass";
    else if(reference.interiorRGBSHA256===current.interiorRGBSHA256) result="same-interior";
    else result="verified";
    return {result,inputsChanged,changed};
  }
  function value(sample,key) {
    return key==="crop"?sample.wallpaper.crop:sample.state[key];
  }
  function format(sample,key) {
    const v=value(sample,key);
    if(v==null) return "无";
    if(typeof v==="boolean") return v?"开":"关";
    if(key==="pathSHA256") return v.slice(0,8);
    if(key==="variant") return v==="regular"?"常规":"清透";
    if(key==="shape") return document.querySelector('[data-shape="'+v+'"]')?.title||"自定义";
    if(key==="contact") return [v.x,v.y].map(n=>n.toFixed(2)).join(", ")+" px";
    if(key==="center") return v.map(n=>(n*100).toFixed(2)+"%").join(", ");
    if(key==="crop") return v[0]+"% / "+v.slice(1).map(n=>(n*100).toFixed(2)+"%").join(", ");
    if(key==="size") return v.map(n=>+n.toFixed(2)+"%").join(" × ");
    if(Array.isArray(v)) return v.join(" × ");
    return String(v);
  }
  function describe({result,inputsChanged}) {
    switch(result) {
      case "baseline":return "已记录基准。只换一张壁纸，再点「核对当前」。";
      case "conditions-changed":
        return "核验条件已变（"+inputsChanged.map(k=>conditions[k]).join("、")+"）。请恢复设置或重新记录基准。";
      case "optics-changed":return "相同设置下，法线或折射位移发生变化。请复查光路。";
      case "same-wallpaper":return "壁纸画面未变，请换一张图案不同的壁纸。";
      case "no-displacement":return "位移图中未测到非零位移。请检查折射率、强度、拱高和透明度设置。";
      case "same-glass":return "壁纸已变，玻璃层未变。请在玻璃下方换用不同纹理，再核对成像。";
      case "same-interior":return "变化仅出现在边缘或阴影。请更换玻璃下方的图案。";
      case "verified":return "壁纸和玻璃内部已变。法线和折射位移两张图完全相同。";
    }
  }
  function save(report) {
    const a=document.createElement("a");
    const units={stage:"CSS px",buffer:"px",center:"fraction of stage width and height",
      size:"% of shorter stage side",rounding:"% of shorter shape side",contact:"CSS px",
      rotation:"degrees",lightAngle:"degrees",crop:"zoom %, pan x / width, pan y / height",
      rays:"RGBA8, covered: alpha = 255, nonzero: covered and blue > 0",
      interiorRGBSHA256:"RGB8 at covered pixels, WebGL readPixels order (bottom row first)"};
    const blob=new Blob([JSON.stringify({version:1,units,...report},null,2)+"\n"],{type:"application/json"});
    a.href=URL.createObjectURL(blob);a.download="Glass-verification.json";a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  }
  function connect(prepare) {
    let report,busy=false,enabled=false;
    const button=$("capture"), table=$("digests"), guide=$("guide");
    const initial=guide.textContent,detail=$("conditionDetail"),list=detail.querySelector("ul");
    function status(result,text) {
      $("audit").dataset.result=result;
      guide.textContent=text;
    }
    function show({reference,current,comparison}) {
      detail.hidden=!comparison.inputsChanged.length;
      list.replaceChildren();
      for(const key of comparison.inputsChanged) {
        const li=document.createElement("li");
        li.textContent=conditions[key]+"　"+format(reference,key)+" → "+format(current,key);
        list.append(li);
      }
      const body=table.tBodies[0];
      body.replaceChildren();
      for(const [view,label] of Object.entries(labels)) {
        const row=body.insertRow(),th=document.createElement("th");
        th.scope="row";th.textContent=label;row.append(th);
        for(const sample of [reference,current]) {
          const cell=row.insertCell(),value=sample?.pngSHA256[view];
          if(!value) {cell.textContent="—";continue}
          const code=document.createElement("code");
          code.textContent=value.slice(0,8);code.title=value;cell.append(code);
        }
        const diff=row.insertCell(),changed=comparison.changed.includes(view);
        diff.textContent=current?(changed?"变化":"相同"):"—";
        diff.classList.toggle("changed",changed);
      }
      const {coveredPixels,nonzeroPixels}=(current||reference).rays;
      $("coverage").textContent="完全覆盖 "+coveredPixels+" 像素 · 可测位移 "+nonzeroPixels;
      table.hidden=$("coverage").hidden=$("auditActions").hidden=false;
      button.textContent="核对当前";
      const draws=(current||reference).stability.draws;
      const extra=draws>2?" 本次第 "+draws+" 次绘制才连续一致，差异已记入报告。":"";
      status(comparison.result,describe(comparison)+extra);
    }
    $("clearAudit").onclick=()=>{
      report=null;status("idle",initial);
      detail.hidden=true;detail.open=false;list.replaceChildren();
      table.tBodies[0].replaceChildren();$("coverage").textContent="";
      table.hidden=$("coverage").hidden=$("auditActions").hidden=true;
      button.textContent="记录基准";button.focus({preventScroll:true});
    };
    $("exportAudit").onclick=()=>{if(report) save(report)};
    button.onclick=async()=>{
      if(busy||!enabled) return;
      const focused=document.activeElement===button;
      busy=button.disabled=$("clearAudit").disabled=$("exportAudit").disabled=true;
      status("pending","正在等待画面稳定并计算摘要…");
      try {
        const sample=await capture(prepare);
        const reference=report?.reference||sample;
        const current=report?sample:null;
        const comparison=current?compare(reference,current):{result:"baseline",inputsChanged:[],changed:[]};
        report={reference,current,comparison};
        show(report);
      } catch(error) {status("error",error.message+(report?" 下方保留上次记录。":""))}
      finally {
        busy=$("clearAudit").disabled=$("exportAudit").disabled=false;
        button.disabled=!enabled;
        if(focused&&enabled&&document.activeElement===document.body) {
          button.focus({preventScroll:true});
          $("audit").scrollIntoView({block:"nearest"});
        }
      }
    };
    return {
      enable(value) {enabled=value;button.disabled=busy||!value},
      changed() {
        if(!busy&&report?.current&&$("audit").dataset.result!=="previous")
          status("previous","下方是上次核验结果。画面调整后，请重新核对。");
      }
    };
  }
  return Object.freeze({connect});
})();
