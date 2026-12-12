/* WebGL 2 binding. One material per draw, one wallpaper texture per stage.
   No reference images, pose metadata, screen captures or scene IDs enter here. */
(() => {
  "use strict";
  const {material,vertexSource,fragmentSource,meterVertex,meterFragment}=window.GlassOptics;
  const identity=[1,0,0,0,1,0,0,0,1];
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  function compile(gl,vertexSource,fragmentSource) {
    const program=gl.createProgram();
    for(const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]) {
      const shader=gl.createShader(type);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    return program;
  }

  // A reusable unit lattice. This tessellation is independent of screen DPI,
  // the background resolution and the number of curves in the silhouette.
  // Resolve the nonlinear angular projection on a uniformly subdivided
  // lattice. Doubling tessellation does not change the physical surface.
  function surface(gl,n=640) {
    const points=new Float32Array((n+1)*(n+1)*2);
    const strips=new Uint32Array(n*(2*(n+1)+1));
    let i=0,j=0;
    for(let row=0;row<=n;row++) {
      for(let col=0;col<=n;col++) {
        points[i++]=col/n;
        points[i++]=row/n;
        if(row<n) {
          const k=row*(n+1)+col;
          strips[j++]=k;
          strips[j++]=k+n+1;
        }
      }
      if(row<n) strips[j++]=0xffffffff; // WebGL 2 fixed-index primitive restart
    }
    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vertices=gl.createBuffer(),indices=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,vertices);
    gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,strips,gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return {vao,count:strips.length,dispose() {
      gl.deleteVertexArray(vao);gl.deleteBuffer(vertices);gl.deleteBuffer(indices);
    }};
  }

  function tint(color) {
    if(!color) return [1,1,1,0];
    let hex=color.replace("#","");
    if(hex.length<=4) hex=[...hex].map(c=>c+c).join("");
    return [0,2,4,6].map(i=>{
      const v=parseInt(hex.slice(i,i+2)||"ff",16)/255;
      return i===6?v*.4:Math.pow(v,2.2);
    });
  }

  window.createGlassRenderer=function(canvas) {
    const gl=canvas.getContext("webgl2",{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false});
    if(!gl) throw Error("浏览器未提供 WebGL 2");
    const program=compile(gl,vertexSource,fragmentSource), mesh=surface(gl);
    const u={};
    for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
      const {name}=gl.getActiveUniform(program,i);
      u[name]=gl.getUniformLocation(program,name);
    }
    function texture(smooth) {
      const t=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,smooth?gl.LINEAR_MIPMAP_LINEAR:gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,smooth?gl.LINEAR:gl.NEAREST);
      return t;
    }
    const source=texture(true);
    const dummy=texture(false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,1,1,0,gl.RED,gl.FLOAT,new Float32Array(1));
    // A separate reduction computes one scene reading per object on the GPU.
    // The attachment is not bound as an input while being written.
    const lightProgram=compile(gl,meterVertex,meterFragment);
    const meter=texture(false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    const target=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,meter,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
      throw Error("无法初始化环境测光");
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const boxToUV=gl.getUniformLocation(lightProgram,"boxToUV");
    const aperture=gl.getUniformLocation(lightProgram,"aperture");
    const lightSpan=gl.getUniformLocation(lightProgram,"span");
    function measure(x,y,w,h,c,s,m,span) {
      const [a,b,,d,e,,tx,ty]=m;
      gl.bindFramebuffer(gl.FRAMEBUFFER,target);
      gl.viewport(0,0,1,1);
      gl.disable(gl.BLEND);
      gl.useProgram(lightProgram);
      gl.uniform1i(aperture,3);
      gl.uniformMatrix3fv(boxToUV,false,[
        (a*c+d*s)*w/width,(b*c+e*s)*w/height,0,
        (d*c-a*s)*h/width,(e*c-b*s)*h/height,0,
        (a*x+d*y+tx)/width,(b*x+e*y+ty)/height,1
      ]);
      gl.uniform1f(lightSpan,span);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.enable(gl.BLEND);
      gl.useProgram(program);
    }
    const outlines=new Map();
    let width=0,height=0;
    // A mesh potential is a property of the normalized, unpressed shape.
    // Translation, angle, uniform zoom, contact, material and wallpaper are
    // deliberately absent from this cache key.
    function getOutline(path,aspect,rounded) {
      const key=aspect+"|"+(path||rounded);
      if(outlines.has(key)) return outlines.get(key);
      const field=path ? GlassContour.build(path,aspect) : null;
      const bounds=field?.bounds??[0,0,Math.max(1,aspect),Math.max(1,1/aspect)];
      const span=Math.min(bounds[2],bounds[3]);
      const sheet=GlassContour.membrane(bounds[2]/span,bounds[3]/span,rounded,field);
      const surface=texture(false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,sheet.width,sheet.height,0,
                    gl.RGBA,gl.FLOAT,sheet.data);
      const tex=field ? texture(false) : dummy;
      if(field) gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,field.width,field.height,
                             0,gl.RED,gl.FLOAT,field.distances);
      const result={tex,surface,padding:field?.padding??.5,bounds};
      outlines.set(key,result);
      if(outlines.size>4) {
        const first=outlines.keys().next().value;
        disposeOutline(outlines.get(first));
        outlines.delete(first);
      }
      return result;
    }
    function disposeOutline({tex,surface}) {
      if(tex!==dummy)gl.deleteTexture(tex);
      gl.deleteTexture(surface);
    }
    function setBackdrop(image) {
      const w=image.videoWidth??image.naturalWidth??image.width;
      const h=image.videoHeight??image.naturalHeight??image.height;
      if(!(w>0 && h>0)) throw Error("背景尚无可用图像帧");
      if(Math.max(w,h)>gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw Error("背景超过显卡纹理上限");
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,source);
      if(w!==width||h!==height) {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        width=w; height=h;
      }
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    function draw(shapes,prefs={},world=[0,0,width,height],sceneFromStage=identity) {
      if(!width||gl.isContextLost()) return;
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindVertexArray(mesh.vao);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,source);
      gl.uniform1i(u.wallpaper,0);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,meter);
      gl.uniform1i(u.meter,2);
      gl.uniform1i(u.adaptive,prefs.variant!=="clear");
      gl.activeTexture(gl.TEXTURE1); gl.uniform1i(u.contour,1);
      gl.uniform4fv(u.viewport,world);
      gl.uniform2f(u.sceneSize,width,height);
      gl.uniformMatrix3fv(u.sceneFromStage,false,sceneFromStage);
      const finish=prefs.variant==="clear"?material.clear:material.regular;
      const thickness=clamp(prefs.thickness??material.thickness,.2,.8);
      gl.uniform1f(u.thickness,thickness);
      gl.uniform1f(u.sag,clamp(prefs.sag??material.sag,0,thickness));
      gl.uniform1i(u.sheet,3);
      gl.uniform1f(u.ior,clamp(prefs.ior??material.ior,1,2));
      gl.uniform1f(u.strength,prefs.reducedTransparency?0:clamp(prefs.strength??1,0,2));
      gl.uniform1f(u.roughness,clamp(prefs.roughness??finish.roughness,0,.4));
      gl.uniform1f(u.extinction,finish.extinction);
      gl.uniform1i(u.opaque,Boolean(prefs.reducedTransparency));
      gl.uniform1i(u.highContrast,Boolean(prefs.increasedContrast));
      gl.uniform1i(u.diagnostic,prefs.view==="normals"?1:prefs.view==="rays"?2:0);
      gl.uniform4fv(u.pigment,tint(prefs.tint));
      const density=Math.max(Math.hypot(sceneFromStage[0],sceneFromStage[1]),
                             Math.hypot(sceneFromStage[3],sceneFromStage[4]));
      const interactive=prefs.interactive!==false;
      for(const s of shapes) {
        const frame=Math.min(s.width,s.height);
        if(!(frame>0)) continue;
        const rounded=clamp((s.radius??0)/frame,0,.5);
        const outline=getOutline(s.path,s.width/s.height,rounded);
        const sw=s.width/frame,sh=s.height/frame;
        const [cx,cy,bw,bh]=outline.bounds??[0,0,sw,sh];
        const spin=(s.rotation??0)*Math.PI/180, c=Math.cos(spin), sn=Math.sin(spin);
        const x=s.x+s.width/2+(cx*c-cy*sn)*frame;
        const y=s.y+s.height/2+(cx*sn+cy*c)*frame;
        const w=bw*frame,h=bh*frame,span=Math.min(w,h);
        const fx=sw+2*outline.padding,fy=sh+2*outline.padding;
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D,outline.surface);
        if(prefs.variant!=="clear" && prefs.view!=="rays" && prefs.view!=="normals")
          measure(x,y,w,h,c,sn,sceneFromStage,span*density);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,outline.tex);
        gl.uniform1i(u.custom,Boolean(s.path));
        gl.uniform4f(u.fieldFromBox,.5+cx/fx,.5+cy/fy,span/frame/fx,span/frame/fy);
        gl.uniform1f(u.fieldScale,frame/span);
        gl.uniform4f(u.shape,x-w/2,y-h/2,w,h);
        gl.uniform1f(u.radius,clamp((s.radius??0)/span,0,.5));
        gl.uniform1f(u.sourceSpan,span*density);
        gl.uniformMatrix2fv(u.turn,false,[c,sn,-sn,c]);
        const angle=((prefs.lightAngle??material.lightAngle)+(interactive?s.lightOffset??0:0))*Math.PI/180;
        gl.uniform2f(u.light,Math.cos(angle),Math.sin(angle));
        const press=interactive?clamp(s.press??0,0,1):0;
        gl.uniform1f(u.pressure,press);
        // restArea is the unexpanded bounding box area in the same stage.
        // A newly drawn shape has no expansion history. It starts at unity.
        const area=s.width*s.height;
        const ratio=s.restArea>0 ? area/s.restArea : 1;
        gl.uniform1f(u.expansion,clamp(Math.sqrt(ratio),1,6));
        const touch=s.contact;
        if(press&&Number.isFinite(touch?.x)&&Number.isFinite(touch?.y)) {
          gl.uniform4f(u.contact,touch.x,touch.y,clamp(touch.progress??1,0,1),press);
        } else gl.uniform4f(u.contact,0,0,1,0);
        gl.drawElements(gl.TRIANGLE_STRIP,mesh.count,gl.UNSIGNED_INT,0);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(null);
    }
    function dispose() {
      for(const outline of outlines.values()) disposeOutline(outline);
      outlines.clear();gl.deleteTexture(dummy);gl.deleteTexture(source);
      mesh.dispose(); gl.deleteProgram(program);
      gl.deleteTexture(meter);gl.deleteFramebuffer(target);gl.deleteProgram(lightProgram);
    }
    return {setBackdrop,draw,dispose};
  };
})();
