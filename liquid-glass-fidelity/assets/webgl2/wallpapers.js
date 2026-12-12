// Offline background generator. Every composition fills the whole canvas.
// There are no controls, lenses or scene measurements in this module.
(() => {
  "use strict";

  const items = [
    ["silk", "绸缎"], ["aurora", "极光"], ["grid", "斜纹网格"],
    ["type", "黑白排版"], ["split", "明暗分界"], ["poster", "几何海报"]
  ].map(([id, label]) => Object.freeze({id, label}));
  Object.freeze(items);

  function random(seed) {
    // Mix neighbouring seeds so a "next" action changes the first draw too.
    const value = Math.abs(seed) < 1 ? seed * 4294967296 : seed;
    let state = Math.imul(value ^ (value >>> 16), 0x9e3779b1);
    state = Math.imul(state ^ (state >>> 16), 0x85ebca6b) >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function stops(gradient, colors) {
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }

  let grain;
  function texture(ctx) {
    if (!grain) {
      const rand = random(1234);
      grain = document.createElement("canvas");
      grain.width = grain.height = 180;
      const paper = grain.getContext("2d");
      for (const color of ["#fff", "#000"]) {
        paper.fillStyle = color;
        paper.beginPath();
        for (let n = 0; n < 12000; n++)
          paper.rect(Math.floor(rand()*180), Math.floor(rand()*180), 1, 1);
        paper.fill();
      }
    }
    ctx.save();
    ctx.resetTransform();
    ctx.globalAlpha = .019;
    ctx.fillStyle = ctx.createPattern(grain, "repeat");
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  // The fabric is made from overlapping, lit Bézier folds on a square artboard.
  // Long asymmetric colour stops give each fold a lit face and a cool underside.
  function silk(ctx, seed, rand) {
    const curve = (d, a, b, colors, glows, edge) => {
      const shape = new Path2D(d);
      ctx.save();
      ctx.clip(shape);
      ctx.fillStyle = stops(ctx.createLinearGradient(...a, ...b), colors);
      ctx.fillRect(-500, -500, 2000, 2000);
      for (const [x,y,radius,color] of glows) {
        ctx.fillStyle = stops(ctx.createRadialGradient(x,y,0,x,y,radius), [color, color.slice(0,7)+"00"]);
        ctx.fillRect(x-radius,y-radius,radius*2,radius*2);
      }
      if (edge) {
        ctx.strokeStyle = stops(ctx.createLinearGradient(0,0,1000,0),edge);
        ctx.lineWidth = 2.3;
        ctx.stroke(shape);
      }
      ctx.restore();
    };
    if (seed) {
      ctx.translate(500,500);
      ctx.rotate(rand()*.9-.45);
      ctx.scale(rand()>.5?1:-1,1);
      ctx.translate(-500+(rand()-.5)*260,-500+(rand()-.5)*200);
    }
    const warm = seed && rand()>.55;
    const sun = warm ? "#ffdf7f" : "#ffb075";
    const pink = warm ? "#ff6646" : "#ef437e";
    const sea = warm ? "#00c2fa" : "#428bff";
    const mid = warm ? "#1194d6" : "#583ed9";
    curve("M-500 -500 H1500 V1500 H-500Z", [60,580], [1020,220],
      ["#132084","#28166e",mid,pink,sun], [
        [810,40,500,"#ff95ba"], [1050,18,410,"#ffe295"], [15,130,560,"#0a6cff"],
        [575,600,520,"#130344"]
      ]);
    curve("M-420 30 C75 200 235 707 475 344 S550 -115 1110 -450 H-420Z", [75,410], [455,-40],
      ["#527dff","#2048f9","#0a146e","#4433c9"], [
        [0,70,500,sea],[480,465,340,"#97dcff"],[420,158,260,"#29158dc2"]
      ], ["#ffffff00","#a3efff","#fff2f500"]);
    curve("M-380 -120 C90 -35 156 547 358 414 C610 243 545 -390 1380 -260 L1380 -400 H-380Z", [380,450],[195,40],
      ["#080946","#2616af",sea], [
        [530,0,320,"#9a74ff"], [60,195,330,"#005cf9"], [278,492,270,"#080535"]
      ]);
    curve("M-430 490 C80 105 263 670 444 475 C645 258 671 92 1440 244 V1420 H-430Z", [615,180], [474,730],
      ["#ff9e98","#cd3d92","#4525c6","#0b1465","#1429b0"], [
        [-10,360,540,"#0054ff"],[120,415,310,sea+"ad"], [525,390,260,"#a675ffad"],
        [905,300,375,"#ff674c"], [660,624,402,"#1b0645"]
      ], ["#9cdfff00","#ead8ffb9","#ffdd8300"]);
    curve("M-400 1290 C210 1210 334 1060 559 496 C674 207 801 192 1400 355 V1470 H-400Z",
      [525,398], [830,805], ["#ffaba2",pink,"#a10e57","#29084c"], [
        [660,302,235,"#ffbf83"],[1027,378,475,"#ff6c40"],[463,770,274,"#972ad6"],
        [240,911,350,"#260a76"]
      ], ["#ffffff00","#ffd1d5","#ffd78e36"]);
    curve("M-405 1240 C60 949 389 1030 530 645 C621 393 612 197 862 257 C762 247 725 342 702 505 C650 887 533 1232 -95 1380 H-405Z",
      [565,380],[736,587], ["#ffcdbd","#ff707a",pink,"#951556","#391056"], [
        [627,432,165,"#fffbc5bc"],[445,735,365,"#ff208c"],[346,919,270,"#4f05a6"]
      ], ["#ff47ff00","#fff8cdad","#ffebbc00"]);
    curve("M-460 480 C-42 830 170 960 376 757 C552 584 532 327 844 213 C679 301 652 535 583 743 C463 1103 230 1210 -400 1320Z",
      [466,418],[645,628], [mid,"#ed68d6","#ff91a3","#fe5955"], [
        [710,306,237,"#ffdfcc"],[160,822,500,"#182df6"],[464,973,460,"#531386"],
        [25,781,440,"#047ffe"]
      ], ["#fff3ed00","#fee7ff","#ffe7ad00"]);
    curve("M-400 1320 C292 1190 607 913 705 658 C815 371 908 343 1430 493 V1430 H-400Z",
      [869,422],[1010,879], ["#fff1ab",sun,"#ff5637","#e81955"], [
        [730,628,270,"#ffd572"],[490,900,365,"#ef3183"], [885,1151,470,"#660e70"]
      ], ["#ffe5d500","#fff8cd","#ffefc480"]);
    curve("M-480 1210 C45 1030 297 1191 604 892 S789 416 1440 430 V1400 H-480Z",
      [666,662],[935,1058], ["#ffcb73","#ff7a21","#ff4a3a","#ac0c64"], [
        [277,960,502,"#4417a9"],[650,1040,270,"#f3256d"],[1000,390,336,"#fff6c5"]
      ], ["#de337400","#ffcea7","#fff6cc"]);
  }

  function aurora(ctx, seed, rand) {
    ctx.fillStyle = "#052657";
    ctx.fillRect(0,0,1000,1000);
    for (const [x,y,radius,hue] of [[140,125,710,222],[980,180,830,276],[460,250,455,191],
      [120,1050,820,22],[380,790,470,348],[990,1060,800,218],[610,730,360,155],[810,440,330,192]]) {
      const u=x+(seed?420*(rand()-.5):0), v=y+(seed?420*(rand()-.5):0);
      const h = hue+(seed?120*(rand()-.5):0);
      ctx.fillStyle = stops(ctx.createRadialGradient(u,v,0,u,v,radius),
        [`hsl(${h} 100% 70%)`,`hsl(${h+15} 97% 56% / .75)`,`hsl(${h+25} 84% 48% / 0)`]);
      ctx.fillRect(0,0,1000,1000);
    }
  }

  function split(ctx, seed, rand) {
    ctx.fillStyle="#fafafa";
    ctx.fillRect(0,0,1000,1000);
    ctx.translate(500,500);
    if (seed) ctx.rotate(rand()*Math.PI*2);
    ctx.fillStyle="#101010";
    ctx.fillRect(-1000,0,2000,1000);
  }

  function grid(ctx, seed, rand) {
    ctx.fillStyle = "#f6f6f8";
    ctx.fillRect(-1400,-1400,2800,2800);
    ctx.rotate((seed?rand()-.5:-.35)*Math.PI/2);
    const inks = ["#1853f3","#ff531e","#211c28","#14b174","#ffab21"];
    for (let i=-9;i<=9;i++) {
      ctx.fillStyle=inks[(i+10)%5];
      ctx.fillRect(i*156-31,-1400,62,2800);
    }
    ctx.fillStyle = "#12141f50";
    for (let i=-28;i<=28;i++) {
      ctx.fillRect(i*52,-1400,1.3,2800);
      ctx.fillRect(-1400,i*52,2800,1.3);
    }
  }

  function type(ctx, seed, rand) {
    ctx.fillStyle="#fcfaf5";
    ctx.fillRect(-1400,-1400,2800,2800);
    ctx.fillStyle="#191919";
    ctx.textAlign="center";
    ctx.textBaseline="middle";
    const letters="ABCDEFGHKLMNPRSTWXYZ0123456789";
    const n = seed ? Math.floor(rand()*letters.length) : 0;
    for (let x=-11;x<=11;x++) for (let y=-11;y<=11;y++) {
      const i=(x+11)+(y+11)*23+n;
      const u=x*112, v=y*112;
      if (i%4===0) {
        for (let k=0;k<16;k++) if ((k+Math.floor(k/4))%2)
          ctx.fillRect(u-56+28*(k%4),v-56+28*Math.floor(k/4),28,28);
      } else {
        ctx.font=(i%3?"700 82px Arial":"italic 90px Georgia");
        ctx.fillText(letters[i%letters.length],u,v+6);
      }
    }
  }

  function poster(ctx, seed, rand) {
    const hue=seed?Math.floor(rand()*360):18;
    const colors = ["#14132a","#fff5de",`hsl(${hue} 96% 55%)`,`hsl(${hue+211} 91% 53%)`,`hsl(${hue+34} 100% 67%)`];
    const ink = () => colors[Math.floor(rand()*colors.length)];
    const step = 220;
    // Keep antialiased tile joints opaque at fractional canvas scales.
    ctx.fillStyle = colors[1];
    ctx.fillRect(-1400,-1400,2800,2800);
    for(let i=-6;i<6;i++) for(let j=-6;j<6;j++) {
      ctx.save();
      ctx.translate((i+.5)*step,(j+.5)*step);
      ctx.rotate(Math.floor(rand()*4)*Math.PI/2);
      ctx.fillStyle=ink();
      ctx.fillRect(-111,-111,222,222);
      ctx.beginPath(); ctx.rect(-110,-110,220,220); ctx.clip();
      const motif=Math.floor(rand()*4);
      ctx.fillStyle=ink();
      for(let ring=0;ring<(motif%2?3:1);ring++) {
        if (ring) ctx.fillStyle=ink();
        ctx.beginPath();
        if(motif===0) {
          ctx.moveTo(-110,-110); ctx.lineTo(110,110); ctx.lineTo(-110,110);
        } else if(motif===1) {
          ctx.arc(0,0,110-ring*35,0,Math.PI*2);
        } else {
          ctx.arc(-110,-110,220-ring*65,0,Math.PI*2);
        }
        ctx.fill();
      }
      ctx.restore();
    }
  }

  const art = {silk, aurora, grid, type, split, poster};
  function paint(ctx, id, seed=0) {
    const {width,height} = ctx.canvas;
    if (!width || !height) return;
    const kind = Object.hasOwn(art,id) ? id : "silk";
    ctx.save();
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    ctx.shadowColor = "transparent";
    if (kind==="silk" || kind==="aurora" || kind==="split") {
      ctx.scale(width/1000,height/1000);
    } else {
      const unit = Math.max(width,height)/1920;
      ctx.translate(width/2,height/2);
      ctx.scale(unit,unit);
    }
    art[kind](ctx,seed,random(seed));
    if (kind==="silk" || kind==="aurora" || kind==="poster") texture(ctx);
    ctx.restore();
  }
  window.Wallpapers = Object.freeze({items,paint});
})();
