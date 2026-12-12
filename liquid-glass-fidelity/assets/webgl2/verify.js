// Read-only inspection. The rendering code never receives these hashes or
// the encoded frames. Only the chosen reference digests live in this tab.
window.GlassVerification = (() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const views=["wallpaper","normals","rays"];
  const labels=["壁纸","法线","折射位移"];
  async function digest(canvas) {
    const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!png) throw Error("无法编码画面");
    const bytes=await png.arrayBuffer();
    const sha=await crypto.subtle.digest("SHA-256",bytes);
    return [...new Uint8Array(sha)].map(b=>b.toString(16).padStart(2,"0")).join("");
  }
  function connect(render) {
    let reference;
    const button=$("capture"), table=$("digests"), guide=$("guide");
    const initial=guide.textContent;
    $("clearAudit").onclick=()=>{
      reference=null;guide.textContent=initial;table.hidden=true;
      button.textContent="记录基准";$("clearAudit").hidden=true;
    };
    button.onclick=async()=>{
      button.disabled=true;$("clearAudit").disabled=true;
      try {
        if(!crypto.subtle) throw Error("请在本机 Chrome 或安全上下文打开");
        // Encode in the same event turn. Restore the visible view before paint.
        const frames=views.map(view=>digest(render(view)));
        render("current");
        const result=await Promise.all(frames);
        const first=!reference;
        if(first) reference=result;
        table.replaceChildren();table.hidden=false;
        for(let i=0;i<3;i++) {
          const row=document.createElement("div");
          const label=document.createElement("span");
          label.textContent=labels[i];row.append(label);
          for(const value of [reference[i],first?"":result[i]]) {
            const code=document.createElement("code");
            code.textContent=value.slice(0,8);code.title=value;row.append(code);
          }
          table.append(row);
        }
        guide.textContent=first?"已记录 SHA-256。只换壁纸，再点核对。":
          reference[1]!==result[1]||reference[2]!==result[2]?
            "光学输出有变化。请确认画幅、轮廓、手势和材质参数不变。":
          reference[0]===result[0]?"壁纸和光学输出都相同，请换一张壁纸。":
            "壁纸已变。法线和折射位移两张图完全相同。";
        guide.textContent+=first?"":" 左为基准，右为本次。";
        button.textContent="核对当前";$("clearAudit").hidden=false;
      } catch(error) {guide.textContent=error.message}
      finally {button.disabled=false;$("clearAudit").disabled=false}
    };
  }
  return Object.freeze({connect});
})();
