/* One WebGL context and one scene pyramid shared by every surface on the stage. */
(() => {
  "use strict";
  const optics = window.GlassOptics;
  const identity = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  function createRenderer(canvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false,
    });
    if (!gl) throw Error("浏览器未提供 WebGL 2");
    const face = optics.program(gl, optics.vertexSource, optics.fragmentSource);
    const prepare = optics.program(gl, optics.screenVertex, optics.fieldFragment);
    const mesh = optics.rimMesh();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vertices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    [2, 2, 1].forEach((size, index) => {
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 20, 8 * index);
    });
    const indices = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const source = optics.texture(gl);
    const field = optics.texture(gl);
    const target = gl.createFramebuffer();
    const uniform = Object.fromEntries([
      "shape", "viewport", "sceneSize", "sceneFromStage", "radius", "pressure", "lens", "angle",
      "shadowReach", "regularFinish", "broadLod", "localLod", "accessible", "contrast", "pigment",
    ].map(name => [name, gl.getUniformLocation(face, name)]));
    let width = 0, height = 0;

    // Supply an opaque, fully composited scene in top-left-origin stage coordinates.
    // Call only when its contents change. A moving glass surface reuses these textures.
    function setBackdrop(image) {
      const sourceWidth = image.videoWidth ?? image.naturalWidth ?? image.width;
      const sourceHeight = image.videoHeight ?? image.naturalHeight ?? image.height;
      if (!sourceWidth || !sourceHeight) throw Error("背景尚无可用图像帧");
      const resized = sourceWidth !== width || sourceHeight !== height;
      width = sourceWidth;
      height = sourceHeight;
      gl.bindTexture(gl.TEXTURE_2D, source);
      if (resized) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindTexture(gl.TEXTURE_2D, field);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, field, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error("无法创建背景纹理目标");
        gl.bindTexture(gl.TEXTURE_2D, source);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, width, height);
      gl.useProgram(prepare);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    // world = [left, top, width, height]. The default pairs one scene texel with one stage unit.
    function draw(shapes, prefs = {}, world = [0, 0, width, height], sceneFromStage = identity) {
      if (!width || !height || gl.isContextLost()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(face);
      gl.bindVertexArray(vao);
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const u = uniform;
      gl.uniform4fv(u.viewport, world);
      gl.uniform2f(u.sceneSize, width, height);
      gl.uniformMatrix3fv(u.sceneFromStage, false, sceneFromStage);
      gl.uniform1f(u.lens, prefs.reducedTransparency ? 0 : Math.min(2, Math.max(0, prefs.strength ?? 1)));
      gl.uniform1f(u.regularFinish, prefs.variant === "clear" ? 0.12 : 1);
      gl.uniform1f(u.accessible, Number(Boolean(prefs.reducedTransparency)));
      gl.uniform1f(u.contrast, Number(Boolean(prefs.increasedContrast)));
      gl.uniform4fv(u.pigment, optics.pigment(prefs.tint));
      const density = Math.max(Math.hypot(sceneFromStage[0], sceneFromStage[1]),
        Math.hypot(sceneFromStage[3], sceneFromStage[4]));
      for (const s of shapes) {
        const span = Math.min(s.width, s.height);
        if (span <= 0) continue;
        const pressure = prefs.interactive === false ? 0 : Math.max(0, Math.min(1, s.press ?? 0));
        const angle = 251 + (prefs.interactive === false ? 0 : s.lightOffset ?? 0);
        gl.uniform4f(u.shape, s.x, s.y, s.width, s.height);
        gl.uniform1f(u.radius, Math.max(0, Math.min(span / 2, s.radius)));
        gl.uniform1f(u.angle, angle * Math.PI / 180);
        gl.uniform1f(u.pressure, pressure);
        gl.uniform1f(u.shadowReach, 0.36 * span * Math.pow(pressure, 0.65));
        gl.uniform1f(u.broadLod, Math.log2(density * Math.max(4, 0.28 * span)));
        gl.uniform1f(u.localLod, Math.log2(density * Math.max(2, 0.065 * span)));
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      }
    }
    function dispose() {
      gl.deleteFramebuffer(target);
      gl.deleteTexture(field);
      gl.deleteTexture(source);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(indices);
      gl.deleteBuffer(vertices);
      gl.deleteProgram(prepare);
      gl.deleteProgram(face);
    }
    return { setBackdrop, draw, dispose };
  }
  window.createGlassRenderer = createRenderer;
})();
