// Shape geometry only. Each sample stores a signed length in units of the
// short side. The field is independent of the background, display and optics.
(() => {
  "use strict";

  // Find intersections with the 50% coverage contour along each scanline.
  // A row's nearest intersection gives the horizontal term of d² = x² + y².
  // For the vertical term, take the lower envelope of equal-curvature
  // parabolas (Felzenszwalb–Huttenlocher). Repeat with the axes transposed.
  function sweep(alpha, squared, rows, n, m, step, stride, dx, dy) {
    const crossings = new Float64Array(n);
    const starts = new Float64Array(m);
    const sites = new Int32Array(m);
    const active = new Int32Array(m);
    let used = 0;
    // Use the same sub-cell contour for the visible bounds and the distance
    // field. Empty margins, interior holes and canceled paths add no extent.
    let first = Infinity, last = -Infinity;
    for (let row = 0; row < m; row++) {
      const base = row * stride;
      let count = 0, a = alpha[4 * base + 3];
      if (a >= 128) first = -0.5;
      for (let i = 1; i < n; i++) {
        const b = alpha[4 * (base + i * step) + 3];
        if ((a >= 128) !== (b >= 128)) {
          // A sharp crossing lies in these two cells. Their total coverage
          // locates it by area. For a shallower ramp interpolate the midpoint.
          const slope = Math.max(-1, Math.min(1, 2 * (b - a) / 255));
          crossings[count++] = i - 0.5 + (1 - (a + b) / 255) / slope;
        }
        a = b;
      }
      if (a >= 128) last = n - 0.5;
      // Rows without crossings have infinite cost everywhere. Leave their
      // storage untouched and omit them from the parabola envelope.
      if (!count) continue;
      active[used++] = row;
      first = Math.min(first, crossings[0]);
      last = Math.max(last, crossings[count - 1]);
      let nearest = 0;
      for (let i = 0; i < n; i++) {
        while (nearest + 1 < count && crossings[nearest] + crossings[nearest + 1] < 2 * i) nearest++;
        const x = (i - crossings[nearest]) * dx;
        rows[base + i * step] = x * x;
      }
    }

    for (let i = 0; i < n; i++) {
      const base = i * step;
      let count = 0;
      for (let a = 0; a < used; a++) {
        const j = active[a];
        const cost = rows[base + j * stride];
        let start = -Infinity;
        while (count) {
          const k = sites[count - 1];
          const delta = cost - rows[base + k * stride];
          start = (j + k) / 2 + delta / (2 * dy * dy * (j - k));
          if (start > starts[count - 1]) break;
          count--;
        }
        starts[count] = start;
        sites[count++] = j;
      }
      if (!count) continue;
      let nearest = 0;
      for (let j = 0; j < m; j++) {
        while (nearest + 1 < count && starts[nearest + 1] < j) nearest++;
        const y = (j - sites[nearest]) * dy;
        const cost = rows[base + sites[nearest] * stride] + y * y;
        const index = base + j * stride;
        squared[index] = Math.min(squared[index], cost);
      }
    }
    // Sample i lies at i + 1/2 in the padded design frame.
    const origin = (n - 1) / 2;
    return [(first - origin) * dx, (last - origin) * dx];
  }

  // Euler characteristic of a 4-connected mask: vertices - edges + filled
  // squares. Count each once, at its bottom-right foreground sample.
  function contribution(mask, k, sx, sy) {
    const left = mask[k-sx] > 0, up = mask[k-sy] > 0;
    if (!left && !up) return 1;
    return left && up && mask[k-sx-sy] <= 0 ? -1 : 0;
  }

  // SVG path in a 1000 × 1000 viewBox. Apply the requested aspect before
  // measuring distance so a stretched shape keeps a uniform geometric scale.
  function build(path, aspect) {
    if (typeof path !== "string" || !/^\s*[Mm][\s\d.,+EeAaCcHhLlMmQqSsTtVvZz-]+$/.test(path)) {
      throw new Error("请输入以 M 或 m 开头的 SVG 路径数据。");
    }
    // Path2D may silently keep the valid prefix of a malformed path.
    if (window.CSS?.supports?.("d", 'path("M0 0")') &&
        !CSS.supports("d", 'path("' + path.replace(/\s+/g, " ") + '")')) {
      throw new Error("SVG 路径语法有误，请检查指令和参数是否完整。");
    }
    if (!Number.isFinite(aspect) || aspect <= 0 || !Number.isFinite(1 / aspect)) {
      throw new Error("轮廓的宽高比必须是有限的正数。");
    }
    const padding = 0.5;
    const w = Math.max(aspect, 1) + 2 * padding;
    const h = Math.max(1 / aspect, 1) + 2 * padding;
    // Sampling budget affects only the precision of the silhouette.
    const density = 320, maxAxis = 2048;
    const width = Math.min(maxAxis, Math.round(w * density));
    const height = Math.min(maxAxis, Math.round(h * density));
    const dx = w / width, dy = h / height;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", {willReadFrequently: true});
    // Clip outward on cell boundaries to avoid antialiasing the path twice.
    const left = Math.floor(padding / dx), top = Math.floor(padding / dy);
    ctx.rect(left, top, width - 2 * left, height - 2 * top);
    ctx.clip();
    ctx.setTransform((w - 2 * padding) / (1000 * dx), 0, 0,
                     (h - 2 * padding) / (1000 * dy), padding / dx, padding / dy);
    ctx.fill(new Path2D(path), "evenodd");
    const alpha = ctx.getImageData(0, 0, width, height).data;
    canvas.width = 0;
    const distances = new Float32Array(width * height).fill(Infinity);
    const rows = new Float32Array(width * height);
    const [x0, x1] = sweep(alpha, distances, rows, width, height, 1, width, dx, dy);
    const [y0, y1] = sweep(alpha, distances, rows, height, width, width, 1, dy, dx);
    if (!Number.isFinite(distances[0]) || x1 <= x0 || y1 <= y0) {
      throw new Error("未检测到有效轮廓，请在画布内围成足够大的填充区域，避免重叠路径按奇偶规则抵消。");
    }
    let euler = 0;
    for (let i = 0; i < distances.length; i++) {
      const sign = alpha[4 * i + 3] >= 128 ? 1 : -1;
      distances[i] = sign * Math.sqrt(distances[i]);
      if (sign > 0) {
        // At extreme aspect ratios the padding may round to zero.
        if (i%width) euler += contribution(distances, i, 1, width);
        else if (i<width || distances[i-width]<=0) euler++;
      }
    }
    // Centre relative to the original frame centre, then visible size. All
    // four values retain the same short-side units as the distance field.
    const bounds = [(x0+x1)/2, (y0+y1)/2, x1-x0, y1-y0];
    return {width, height, distances, padding, bounds, euler, frameWidth:w, frameHeight:h};
  }

  // The same Dirichlet problem for every silhouette. No material, pointer,
  // screen or source image enters the solver. Geometry is in visible short
  // sides. -Laplacian(u) = 4 gives u = R^2 - |q|^2 on a disk of radius R.
  function membrane(w, h, radius, field = null, resolution) {
    const adaptive = resolution === undefined;
    if (adaptive) resolution = 128;
    const r = Math.max(0, Math.min(radius, w/2, h/2));
    const distance = field ? sampleField(field) : (x,y) => {
      const a = Math.abs(x)-w/2+r, b = Math.abs(y)-h/2+r;
      return r-Math.hypot(Math.max(a,0),Math.max(b,0))-Math.min(0,Math.max(a,b));
    };
    // Nested grids share all boundary samples. Precision and storage limits
    // only govern discretisation. Neither enters the optical calculation.
    const levels = Math.max(0, Math.floor(Math.log2(resolution/8)));
    const multiple = 2**levels;
    const cells = size => multiple*Math.ceil(Math.min(4,size)*resolution/multiple);
    const nx = cells(w), ny = cells(h);
    const width = nx+3, height = ny+3, dx = w/nx, dy = h/ny;
    const size = width*height;
    const phi = new Float64Array(size);
    let euler = 0;
    for(let j=0;j<height;j++) for(let i=0;i<width;i++){
      const d = distance((i-1)*dx-w/2,(j-1)*dy-h/2);
      // The tight bounding rectangle can intersect the contour but cannot
      // contain an interior point on its sides. Two interpolations of an SVG
      // mask can disagree on the sign there. Enforce the Dirichlet boundary
      // before restriction so even coarse stencils stay inside the lattice.
      const interior = i>1 && i<width-2 && j>1 && j<height-2;
      const k = j*width+i;
      phi[k] = interior ? d : Math.min(0,d);
      if (phi[k]>0) euler += contribution(phi,k,1,width);
    }
    // A small hole or gap can disappear between grid lines. Retry once at
    // double density before allocating the V-cycle. Honour explicit sizes.
    if (adaptive && field?.euler !== undefined && field.euler !== euler) {
      return membrane(w,h,radius,field,resolution*2);
    }

    function gridEuler(step) {
      let result = 0;
      for (let j=step; j<ny; j+=step) for (let i=step; i<nx; i+=step) {
        const k = (j+1)*width+i+1;
        if (phi[k]>0) result += contribution(phi,k,step,width*step);
      }
      return result;
    }
    // If coarsening changes the characteristic, constrain corrections on
    // cells that touch the exterior. Otherwise prolongation can bridge a
    // Dirichlet boundary that exists only on the finer mesh.
    function touchesExterior(p,step) {
      const half = step/2;
      for (let j=-half; j<=half; j++) for (let i=-half; i<=half; i++) {
        if (phi[p+j*width+i]<=0) return true;
      }
      return false;
    }
    // A grid line may end between two nodes. Use the exact fraction up to
    // the zero crossing in the second derivative (Shortley-Weller stencil).
    const fraction = (d,neighbor) => neighbor>=0 ? 1 : d/(d-neighbor);
    function grid(step) {
      const stride = nx/step+3, rows = ny/step+3, count = stride*rows;
      const array = () => new Float64Array(count);
      const u=array(), rhs=array(), inv=array(), residual=array();
      const left=array(),right=array(),up=array(),down=array();
      const indices=new Int32Array(count);
      const sx=dx*step, sy=dy*step;
      const guard = step>1 && field && gridEuler(step)!==euler;
      let used=0;
      for(let j=1;j<rows-1;j++) for(let i=1;i<stride-1;i++){
        const p = (1+(j-1)*step)*width + 1+(i-1)*step;
        const d = phi[p];
        if (d<=0 || (guard && touchesExterior(p,step))) continue;
        const k=j*stride+i;
        indices[used++]=k;
        const a=fraction(d,phi[p-step])*sx, b=fraction(d,phi[p+step])*sx;
        const c=fraction(d,phi[p-width*step])*sy, e=fraction(d,phi[p+width*step])*sy;
        left[k]=2/(a*(a+b)); right[k]=2/(b*(a+b));
        up[k]=2/(c*(c+e)); down[k]=2/(e*(c+e));
        inv[k]=1/(left[k]+right[k]+up[k]+down[k]);
      }
      const coarser = step<multiple ? grid(step*2) : null;

      // Beyond one level of anisotropy point relaxation damps errors poorly.
      // Solve each line along the stronger coupling with a Thomas sweep.
      // Inactive entries stay zero and separate disjoint line segments.
      const vertical = sx>sy;
      const along = vertical ? stride : 1, across = vertical ? 1 : stride;
      const before = vertical ? up : left, after = vertical ? down : right;
      const minus = vertical ? left : up, plus = vertical ? right : down;
      const lines = vertical ? stride : rows, length = vertical ? rows : stride;
      const pivot = Math.max(sx,sy)>=2*Math.min(sx,sy) ? array() : null;
      if (pivot) for (let a=0; a<used; a++) {
        const k = indices[a], prev = k-along;
        pivot[k] = 1/(1/inv[k]-before[k]*after[prev]*pivot[prev]);
      }
      function smoothLines(reverse) {
        for (let i=1; i<lines-1; i++) {
          const base = (reverse ? lines-1-i : i)*across;
          for (let j=1; j<length-1; j++) {
            const k = base+j*along;
            if (pivot[k]) u[k] = (rhs[k]+minus[k]*u[k-across]+plus[k]*u[k+across]+
                                   before[k]*u[k-along])*pivot[k];
          }
          for (let j=length-2; j>0; j--) {
            const k = base+j*along;
            if (pivot[k]) u[k] += after[k]*pivot[k]*u[k+along];
          }
        }
      }
      function smooth(reverse) {
        if (pivot) return smoothLines(reverse);
        for(let a=0;a<used;a++){
          const k=indices[reverse ? used-1-a : a];
          u[k]=(rhs[k]+left[k]*u[k-1]+right[k]*u[k+1]+
                up[k]*u[k-stride]+down[k]*u[k+stride])*inv[k];
        }
      }
      function error() {
        let largest=0;
        for(let a=0;a<used;a++){
          const k=indices[a];
          residual[k]=rhs[k]+left[k]*u[k-1]+right[k]*u[k+1]+
                      up[k]*u[k-stride]+down[k]*u[k+stride]-u[k]/inv[k];
          largest=Math.max(largest,Math.abs(residual[k]*inv[k]));
        }
        return largest;
      }
      // Geometric multigrid V-cycle. Restrict the equation residual, solve
      // for its coarse correction and prolong it back by bilinear interpolation.
      function cycle(){
        if(!coarser){
          for(let t=0;t<stride+rows;t++) smooth(t%2);
          return;
        }
        smooth(false);smooth(true);
        error();
        const m=coarser.stride, v=coarser.u, f=residual;
        v.fill(0);
        for(const q of coarser.active){
          const k=(2*Math.floor(q/m)-1)*stride+2*(q%m)-1;
          coarser.rhs[q]=(4*f[k]+2*(f[k-1]+f[k+1]+f[k-stride]+f[k+stride])+
                           f[k-stride-1]+f[k-stride+1]+f[k+stride-1]+f[k+stride+1])/16;
        }
        coarser.cycle();
        for(let a=0;a<used;a++){
          const k=indices[a], i=k%stride+1, j=Math.floor(k/stride)+1;
          const q=(j>>1)*m+(i>>1), ex=i&1, ey=(j&1)*m;
          u[k]+=(v[q]+v[q+ex]+v[q+ey]+v[q+ex+ey])/4;
        }
        smooth(true);smooth(false);
      }
      return {stride,u,rhs,active:indices.subarray(0,used),cycle,error};
    }
    const fine=grid(1);
    if (!fine.active.length) throw new Error("填充区域内没有可求解的网格点，请放大轮廓细节或减少留白。");
    fine.rhs.fill(4);
    // Reduce the local correction below the third power of the mesh spacing.
    const tolerance=Math.min(dx,dy)**3;
    let iterations=0, correction;
    do {
      fine.cycle();
      correction=fine.error();
      iterations++;
    } while(correction>tolerance && iterations<(levels+1)*(levels+2));
    if (!(correction<=tolerance)) throw new Error("轮廓曲面求解未收敛，请检查狭缝、小孔和细线的宽度。");
    const u=fine.u, data=new Float32Array(4*size);
    function derivative(k,stride,delta){
      const a=fraction(phi[k],phi[k-stride]), b=fraction(phi[k],phi[k+stride]);
      const left=(u[k]-u[k-stride])/a, right=(u[k+stride]-u[k])/b;
      return (b*left+a*right)/((a+b)*delta);
    }
    for(const k of fine.active){
      data[4*k]=u[k];
      data[4*k+1]=derivative(k,1,dx);
      data[4*k+2]=derivative(k,width,dy);
    }
    // One ghost layer for interpolation across the boundary. Continue the
    // interior differential and enforce zero potential on the silhouette.
    for(let j=1;j<height-1;j++) for(let i=1;i<width-1;i++){
      const k=j*width+i;
      if(phi[k]>0)continue;
      let x=0,y=0,n=0;
      for(let b=-1;b<=1;b++) for(let a=-1;a<=1;a++){
        const l=k+b*width+a;
        if(phi[l]>0){x+=data[4*l+1];y+=data[4*l+2];n++}
      }
      if(n){
        data[4*k]=phi[k]*Math.hypot(x,y)/n;
        data[4*k+1]=x/n; data[4*k+2]=y/n;
      }
    }
    return {width,height,dx,dy,data,iterations,correction,tolerance,euler};
  }

  // Read only the geometric distances. Remove SVG artboard margins and
  // convert from design-frame units to visible-frame units before solving.
  function sampleField(field){
    const {width,height,distances,bounds}=field;
    const [cx,cy,w,h]=bounds, scale=Math.min(w,h);
    const sx=width/field.frameWidth, sy=height/field.frameHeight;
    return (x,y)=>{
      const a=Math.max(0,Math.min(width-1,(cx+x*scale)*sx+(width-1)/2));
      const b=Math.max(0,Math.min(height-1,(cy+y*scale)*sy+(height-1)/2));
      const i=Math.floor(a),j=Math.floor(b),f=a-i,g=b-j;
      const p=j*width+i,q=Math.min(j+1,height-1)*width+i,ex=i+1<width?1:0;
      return ((1-g)*((1-f)*distances[p]+f*distances[p+ex])+
                   g*((1-f)*distances[q]+f*distances[q+ex]))/scale;
    };
  }

  window.GlassContour = Object.freeze({build,membrane});
})();
