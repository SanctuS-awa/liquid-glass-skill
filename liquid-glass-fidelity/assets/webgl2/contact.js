// Map the primary pointer to the same stage space as the surface geometry.
// The wave starts once per press. Moving the contact never restarts its clock.
window.GlassContact = class {
  constructor(event) {
    this.began = event.timeStamp;
    this.move(event);
  }

  move(event) {
    this.clientX = event.clientX;
    this.clientY = event.clientY;
  }

  sample(now, stage, width, height, reduced = false) {
    const box = stage.getBoundingClientRect();
    if (!box.width || !box.height) return;
    return {
      x: (this.clientX - box.left) * width / box.width,
      y: (this.clientY - box.top) * height / box.height,
      progress: reduced ? 1 : Math.min(1, Math.max(0, (now - this.began) / 360)),
    };
  }
};
