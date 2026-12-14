/* WebGL 2 binding. One material per draw, one wallpaper texture per stage.
   No reference images, pose metadata, screen captures or scene IDs enter here. */
(() => {
  "use strict";
  const {material,vertexSource,fragmentSource,meterVertex,meterFragment}=window.GlassOptics;
  const identity=[1,0,0,0,1,0,0,0,1];
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  function compile(gl,vertexSource,fragmentSource) {
    const program=gl.createProgram();
    if(!program) throw Error("无法创建 WebGL 程序");
    try {
      for(const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]) {
        const shader=gl.createShader(type);
        if(!shader) throw Error("无法创建着色器");
        try {
          gl.shaderSource(shader,source);
          gl.compileShader(shader);
          if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
          gl.attachShader(program,shader);
        } finally {
          gl.deleteShader(shader);
        }
      }
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
      return program;
    } catch(error) {
      gl.deleteProgram(program);
      throw error;
    }
  }

  // A reusable unit lattice. This tessellation is independent of screen DPI,
  // the background resolution and the number of curves in the silhouette.
  // Resolve the nonlinear angular projection on a uniformly subdivided
  // lattice. Doubling tessellation does not change the physical surface.
  function surface(gl,n) {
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
    const vertices=gl.createBuffer(),indices=gl.createBuffer();
    function dispose() {
      gl.deleteVertexArray(vao);gl.deleteBuffer(vertices);gl.deleteBuffer(indices);
    }
    if(!vao||!vertices||!indices) {
      dispose();
      throw Error("无法创建玻璃网格");
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,vertices);
    gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,strips,gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER,null);
    return {vao,count:strips.length,dispose};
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

  window.createGlassRenderer=function(canvas,{outlineCacheSize=4,dynamicCapsules=false}={}) {
    if(!Number.isInteger(outlineCacheSize)||outlineCacheSize<1||outlineCacheSize>64)
      throw RangeError("outlineCacheSize 应为 1 到 64 的整数");
    if(typeof dynamicCapsules!=="boolean") throw TypeError("dynamicCapsules 应为布尔值");
    const gl=canvas.getContext("webgl2",{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false});
    if(!gl) throw Error("浏览器未提供 WebGL 2");
    const maxTextureSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const u={}, outlines=new Map(), meshes=new Map();
    let width=0,height=0,disposed=false;
    let imageSource=false;
    let program,lightProgram,source,dummy,meter,target;
    function texture(smooth) {
      const t=gl.createTexture();
      if(!t) throw Error("无法创建 WebGL 纹理");
      gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,smooth?gl.LINEAR_MIPMAP_LINEAR:gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,smooth?gl.LINEAR:gl.NEAREST);
      return t;
    }
    try {
      program=compile(gl,vertexSource,fragmentSource);
      lightProgram=compile(gl,meterVertex,meterFragment);
      const count=gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);
      for(let i=0;i<count;i++){
        const {name}=gl.getActiveUniform(program,i);
        u[name]=gl.getUniformLocation(program,name);
      }
      source=texture(true);
      dummy=texture(false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,1,1,0,gl.RED,gl.FLOAT,new Float32Array(1));
      // A separate reduction computes one scene reading per object on the GPU.
      // The attachment is not bound as an input while being written.
      meter=texture(false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      target=gl.createFramebuffer();
      if(!target) throw Error("无法创建测光缓冲");
      gl.bindFramebuffer(gl.FRAMEBUFFER,target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,meter,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
        throw Error("无法初始化环境测光");
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    } catch(error) {
      dispose();
      throw error;
    }
    const boxToUV=gl.getUniformLocation(lightProgram,"boxToUV");
    const aperture=gl.getUniformLocation(lightProgram,"aperture");
    const lightSpan=gl.getUniformLocation(lightProgram,"span");
    const imageSpan=gl.getUniformLocation(lightProgram,"imageSpan");
    const capsuleSize=gl.getUniformLocation(lightProgram,"capsuleSize");
    function measure(x,y,w,h,c,s,m,span,capsule) {
      const [a,b,,d,e,,tx,ty]=m;
      gl.bindFramebuffer(gl.FRAMEBUFFER,target);
      gl.viewport(0,0,1,1);
      gl.disable(gl.BLEND);
      gl.useProgram(lightProgram);
      gl.uniform1i(aperture,3);
      gl.uniform2f(capsuleSize,capsule?w/Math.min(w,h):0,capsule?h/Math.min(w,h):0);
      gl.uniformMatrix3fv(boxToUV,false,[
        (a*c+d*s)*w/width,(b*c+e*s)*w/height,0,
        (d*c-a*s)*h/width,(e*c-b*s)*h/height,0,
        (a*x+d*y+tx)/width,(b*x+e*y+ty)/height,1
      ]);
      gl.uniform1f(lightSpan,span);
      // A density-corrected image has a logical size in page coordinates.
      // Keep both unrotated stage axes until the shader sees actual texels.
      if(imageSource) {
        const side=Math.min(w,h);
        gl.uniform4f(imageSpan,side*a/width,side*b/height,side*d/width,side*e/height);
      } else gl.uniform4f(imageSpan,0,0,0,0);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.enable(gl.BLEND);
      gl.useProgram(program);
    }
    // A mesh potential is a property of the normalized, unpressed shape.
    // Translation, angle, uniform zoom, contact, material and wallpaper are
    // deliberately absent from this cache key.
    function getOutline(path,aspect,rounded) {
      // Multiplying both dimensions by a spring scale can change their ratio
      // by a few double-precision ULPs. Canonicalize only the lookup key,
      // keeping considerably more precision than the single-precision field.
      const key=aspect.toPrecision(13)+"|"+(path?"path:"+path:rounded.toPrecision(13));
      const hit=outlines.get(key);
      if(hit) {
        // Map iteration order is insertion order. Move a hit to the MRU end.
        outlines.delete(key);
        outlines.set(key,hit);
        return hit;
      }
      const field=path ? GlassContour.build(path,aspect) : null;
      const bounds=field?.bounds??[0,0,Math.max(1,aspect),Math.max(1,1/aspect)];
      const span=Math.min(bounds[2],bounds[3]);
      const sheet=GlassContour.membrane(bounds[2]/span,bounds[3]/span,rounded,field);
      if(outlines.size===outlineCacheSize) {
        const first=outlines.keys().next().value;
        disposeOutline(outlines.get(first));
        outlines.delete(first);
      }
      const result={tex:dummy,surface:texture(false),padding:field?.padding??.5,bounds};
      try {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,sheet.width,sheet.height,0,
                      gl.RGBA,gl.FLOAT,sheet.data);
        if(field) {
          result.tex=texture(false);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,field.width,field.height,
                        0,gl.RED,gl.FLOAT,field.distances);
        }
      } catch(error) {
        disposeOutline(result);
        throw error;
      }
      outlines.set(key,result);
      return result;
    }
    function disposeOutline({tex,surface}) {
      if(tex!==dummy)gl.deleteTexture(tex);
      gl.deleteTexture(surface);
    }
    function setBackdrop(image) {
      if(disposed) throw Error("渲染器已释放");
      const w=image.videoWidth??image.naturalWidth??image.width;
      const h=image.videoHeight??image.naturalHeight??image.height;
      if(!(w>0 && h>0)) throw Error("背景尚无可用图像帧");
      if(Math.max(w,h)>maxTextureSize) throw Error("背景超过显卡纹理上限");
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,source);
      if(image.naturalWidth!==undefined) {
        // srcset, sizes and picture can change naturalWidth without changing
        // decoded pixels. Let WebGL allocate from the actual image instead.
        gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,image);
        imageSource=true;
        width=w; height=h;
        if(gl.getError()!==gl.NO_ERROR) throw Error("图片上传失败，请检查实际像素尺寸或改用已解码的位图。");
      } else {
        // Even an equal nominal size may now require a different allocation.
        if(imageSource||w!==width||h!==height) {
          gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        }
        width=w; height=h;
        imageSource=false;
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,image);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    function draw(shapes,prefs={},world=[0,0,width,height],sceneFromStage=identity,
                  {clear=true,mesh="full"}={}) {
      if(disposed) throw Error("渲染器已释放");
      if(typeof clear!=="boolean") throw TypeError("clear 应为布尔值");
      if(mesh!=="full"&&mesh!=="compact") throw RangeError("mesh 应为 full 或 compact");
      if(!width||gl.isContextLost()) return;
      gl.viewport(0,0,canvas.width,canvas.height);
      if(clear) {
        gl.clearColor(0,0,0,0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      if(shapes.length===0) return;
      // The caller chooses one lattice per batch, irrespective of scene or shape.
      if(!meshes.has(mesh)) meshes.set(mesh,surface(gl,mesh==="full"?640:192));
      try {
        renderBatch(shapes,prefs,world,sceneFromStage,meshes.get(mesh));
      } finally {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindVertexArray(null);
      }
    }
    function renderBatch(shapes,prefs,world,sceneFromStage,mesh) {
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
      const diagnostic=prefs.view==="normals"?1:prefs.view==="rays"?2:prefs.view==="field"?3:0;
      gl.uniform1i(u.diagnostic,diagnostic);
      gl.uniform4fv(u.pigment,tint(prefs.tint));
      const density=Math.max(Math.hypot(sceneFromStage[0],sceneFromStage[1]),
                             Math.hypot(sceneFromStage[3],sceneFromStage[4]));
      const interactive=prefs.interactive!==false;
      for(const s of shapes) {
        const frame=Math.min(s.width,s.height);
        if(!(frame>0)) continue;
        const rounded=clamp((s.radius??0)/frame,0,.5);
        const sw=s.width/frame,sh=s.height/frame;
        // The long side of a capsule can vary without changing its end
        // radius. Share horizontal solutions between both orientations.
        // The 1/16 step moves each end by four 1/128 grid cells.
        const length=Math.max(sw,sh);
        const capsule=dynamicCapsules && outlineCacheSize>=2 && !s.path && rounded===.5 && length<=4;
        let outline,adjacent;
        if(capsule) {
          const lower=Math.floor(length*16)/16,upper=Math.ceil(length*16)/16;
          outline=getOutline(null,lower,.5);
          // The lower entry is MRU and cannot be evicted by this lookup.
          if(upper!==lower) adjacent=getOutline(null,upper,.5);
          gl.uniform3f(u.capsule,lower,upper,(length-lower)*16);
        } else {
          outline=getOutline(s.path,s.width/s.height,rounded);
          gl.uniform3f(u.capsule,0,0,0);
        }
        gl.uniform1i(u.nextSheet,adjacent?4:3);
        if(adjacent) {
          gl.activeTexture(gl.TEXTURE4);
          gl.bindTexture(gl.TEXTURE_2D,adjacent.surface);
        }
        const [cx,cy,bw,bh]=capsule?[0,0,sw,sh]:outline.bounds;
        const spin=(s.rotation??0)*Math.PI/180, c=Math.cos(spin), sn=Math.sin(spin);
        const x=s.x+s.width/2+(cx*c-cy*sn)*frame;
        const y=s.y+s.height/2+(cx*sn+cy*c)*frame;
        const w=bw*frame,h=bh*frame,span=Math.min(w,h);
        const fx=sw+2*outline.padding,fy=sh+2*outline.padding;
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D,outline.surface);
        if(prefs.variant!=="clear" && !diagnostic)
          measure(x,y,w,h,c,sn,sceneFromStage,span*density,capsule);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,outline.tex);
        gl.uniform1i(u.custom,Boolean(s.path));
        gl.uniform4f(u.fieldFromBox,.5+cx/fx,.5+cy/fy,span/frame/fx,span/frame/fy);
        gl.uniform1f(u.fieldScale,frame/span);
        gl.uniform4f(u.shape,x-w/2,y-h/2,w,h);
        gl.uniform1f(u.radius,clamp((s.radius??0)/span,0,.5));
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
        // The field encodes a single 16-bit number across two bytes.
        const dither=diagnostic===3&&gl.isEnabled(gl.DITHER);
        if(dither)gl.disable(gl.DITHER);
        try {gl.drawElements(gl.TRIANGLE_STRIP,mesh.count,gl.UNSIGNED_INT,0)}
        finally {if(dither)gl.enable(gl.DITHER)}
      }
    }
    function dispose() {
      if(disposed) return;
      disposed=true;
      for(const outline of outlines.values()) disposeOutline(outline);
      for(const mesh of meshes.values()) mesh.dispose();
      outlines.clear();
      meshes.clear();
      if(target) gl.deleteFramebuffer(target);
      for(const t of [dummy,source,meter]) if(t) gl.deleteTexture(t);
      const current=gl.getParameter(gl.CURRENT_PROGRAM);
      if(current && (current===program||current===lightProgram)) gl.useProgram(null);
      if(program) gl.deleteProgram(program);
      if(lightProgram) gl.deleteProgram(lightProgram);
    }
    return {setBackdrop,draw,dispose};
  };
})();
