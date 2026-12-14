/* All geography, stations and schedules are fictional. Units are CSS pixels at 100%. */
const routes = [
  [[-1020,188],[-510,188],[-322,0],[260,0],[404,144],[686,144],[848,-18],[1060,-18]],
  [[-660,544],[-376,260],[-260,260],[216,-216],[216,-660]],
  [[-1080,-162],[-280,-162],[-180,-62],[-180,84],[-92,172],[150,172],[310,332],[310,620]],
  [[-184,-616],[216,-216],[390,-216],[488,-118],[488,144],[360,272],[220,272],[-70,562]]
];
const stations = [
  [-864,188,'水湾','Shuiwan'],[-698,188,'西港','West Harbor'],[-555,188,'望潮','Tide View'],
  [-424,102,'松涛路','Songtao Rd','l'],[-286,0,'石桥','Stone Bridge'],[-180,0,'花市','Flower Market','tl',1],
  [0,0,'明珠广场','Mingzhu Square','br',1],[160,0,'玉兰路','Yulan Rd'],[318,58,'滨海公园','Bay Park','tr'],
  [488,144,'东码头','East Pier','tr',1],[638,144,'金沙滩','Sands'],[780,50,'海角','Cape'],[950,-18,'沙洲','Sandbar'],
  [-548,432,'竹林','Bamboo Grove'],[-434,318,'南山','South Hill','r'],[-318,260,'星湖','Star Lake','b'],
  [-208,208,'文津路','Wenjin Rd','l'],[-132,132,'美术馆','Art Center','r',1],
  [112,-112,'大学城','University','r'],[216,-216,'青山站','Qingshan','tl',1],[216,-340,'云岭','Yunling','r'],
  [216,-476,'北林','North Wood','r'],[-846,-162,'渔港','Fishing Port'],[-668,-162,'云栖','Yunqi'],
  [-502,-162,'银杏街','Ginkgo St'],[-322,-162,'西花园','West Garden'],[-203,-85,'白塔','White Pagoda','r'],
  [62,172,'大剧院','Opera House','b'],[250,272,'会展中心','Convention Ctr','tr',1],
  [310,394,'南苑','Nanyuan','r'],[310,528,'书院','Academy','r'],
  [14,-418,'林场','Forest'],[120,-312,'双溪','Shuangxi','l'],[348,-216,'中山路','Zhongshan Rd'],[462,-144,'天文台','Observatory','tr'],
  [488,-44,'灯塔','Lighthouse','r'],[488,48,'海洋馆','Aquarium','r'],[416,216,'海湾大桥','Bay Bridge','r'],
  [128,364,'临空路','Airport Rd','l'],[26,466,'汐港机场','Airport','l']
].map(([x,y,name,en,side='t',hub])=>({x,y,name,en,side,hub}));
function roundedPath(points,round=24){
  let d='M'+points[0].join(' ');
  for(let i=1;i<points.length-1;i++){
    const [x,y]=points[i];
    const cut=([a,b])=>{
      const t=Math.min(.4,round/Math.hypot(a-x,b-y));
      return [x+(a-x)*t,y+(b-y)*t].join(' ');
    };
    d+=' L'+cut(points[i-1])+' Q'+x+' '+y+' '+cut(points[i+1]);
  }
  return d+' L'+points.at(-1).join(' ');
}
// The same rounded path is used by the track painter and the train sampler.
const railway=routes.map(points=>{
  const d=roundedPath(points),svg=document.createElementNS('http://www.w3.org/2000/svg','path');
  svg.setAttribute('d',d);
  return {path:new Path2D(d),svg,length:svg.getTotalLength()};
});
function palette(night){
  const css=getComputedStyle(document.body);
  return {
    routes:railway.map((_,i)=>css.getPropertyValue('--line'+(i+1)).trim()),
    ground:night?'#1f3147':'#f9f9f4',block:night?'#253a51':'#e9e9e3',
    parcel:night?'#20354b':'#efefea',street:night?'#344860':'#fffefb',
    park:night?'#184343':'#cee6c8',tree:night?'#23534d':'#b7dcb5',
    water:night?'#103451':'#aed8f0',coast:night?'#2a5474':'#9bcbea',
    ink:night?'#f1f7ff':'#283747',halo:night?'#14243c':'#fdfdfb',
    waterInk:night?'#6199bc':'#5a95b8',district:night?'#607793':'#acb2ad',
    lineEdge:night?'#152a3c':'#fff',mark:night?'#132238':'#fff'
  };
}
function stroke(g,path,color,width){
  g.lineWidth=width;g.strokeStyle=color;g.stroke(path);
}
function dot(g,x,y,r,color){
  g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fillStyle=color;g.fill();
}
function paintCity(g,p,scale){
  const hash=(i,j)=>Math.abs(Math.sin(i*317.1+j*147.8)*32)%1;
  // Street grids from different periods, separated by two arterial roads.
  for(let quarter=0;quarter<4;quarter++){
    g.save();g.beginPath();g.rect(-76,-38,quarter%2?2350:-2350,quarter<2?-1900:1900);g.clip();
    g.translate(-76,-38);g.rotate([-.23,.19,-.53,.06][quarter]);
    for(let i=-39;i<=39;i++)for(let j=-39;j<=39;j++){
      let x=i*59,y=j*43,w=i%4?54:47,h=j%5?38:31;
      g.fillStyle=hash(i,j)>.43?p.block:p.parcel;
      g.fillRect(x+2,y+2,w,h);
      if(hash(i,j)>.65){
        g.fillStyle=p.ground;g.fillRect(x+15,y+13,18,10);
      }
    }
    g.restore();
  }
  g.lineCap='round';g.lineJoin='round';
  for(const d of ['M-1620 -860L-592 -275Q-524 -230 -460 -250L-62 -310Q-6 -318 47 -288L1610 774',
    'M-1300 788L-630 228Q-578 178 -530 160L612 -396L1403 -990',
    'M-732 -1270L-432 -44Q-409 33 -341 65L823 592',
    'M-760 1000L-227 329Q-188 284 -178 214L-20 -720','M-280 -1200L83 12Q109 87 165 120L1060 623']){
    stroke(g,new Path2D(d),p.street,11);
  }
  for(const [x,y,w,h,r] of [[-587,-258,196,154,-.23],[-415,61,113,73,-.53],[-58,-248,116,87,.19],
      [295,-31,121,178,.06],[96,241,159,88,.06],[-94,356,148,211,-.53],[334,-350,143,94,.19],[-785,-45,163,168,-.23]]){
    g.save();g.translate(x,y);g.rotate(r);
    g.beginPath();g.roundRect(0,0,w,h,15);g.fillStyle=p.park;g.fill();
    for(let i=0;i<48;i++)dot(g,10+hash(x,i)*(w-20),10+hash(i,y)*(h-20),2+hash(y,i)*4,p.tree);
    stroke(g,new Path2D('M0 '+h*.8+' Q'+w*.6+' '+h*.86+' '+w*.56+' 0'),p.ground,3);g.restore();
  }
  const bay=new Path2D('M790 -1640L775 -500C821 -370 648 -343 681 -256Q702 -184 647 -127L596 -68Q583 -44 602 -12L703 44Q737 63 700 103L537 276Q508 316 516 368L552 506L567 1590L2390 1600L2390 -1610Z');
  stroke(g,bay,p.coast,7);g.fillStyle=p.water;g.fill(bay);
  const river=new Path2D('M-1670 -820C-1042 -758 -943 -20 -596 -34S-252 -367 -52 -61S391 66 480 -78S636 -65 686 -28');
  stroke(g,river,p.ground,55);stroke(g,river,p.coast,43);stroke(g,river,p.water,40);
  const creek=new Path2D('M-737 1100L-638 453Q-617 354 -520 323C-315 259 -243 219 -276 66Q-285 12 -243 -148');
  stroke(g,creek,p.coast,23);stroke(g,creek,p.water,20);
  for(const d of ['M-690 -97L-650 28','M-252 -73L-219 -204','M-110 -70L-42 -115','M173 118L192 42','M410 -85L470 -12','M-316 190L-231 209']){
    stroke(g,new Path2D(d),p.block,16);stroke(g,new Path2D(d),p.street,11);
  }
  g.textAlign='center';g.textBaseline='middle';g.font='600 21px "Microsoft YaHei"';
  g.fillStyle=p.district;
  for(const [x,y,s] of [[-492,-278,'西  林  区'],[-478,44,'旧  港  区'],[16,-187,'北  城  区'],[40,109,'中  央  区'],[-150,340,'湖  南  区'],[357,-79,'东  港  区']])g.fillText(s,x,y);
  g.fillStyle=p.waterInk;g.font='600 15px "Microsoft YaHei"';g.fillText('汐   港   湾',666,251);
  g.save();g.translate(-369,-102);g.rotate(-.43);g.fillText('月  河',0,0);g.restore();
  const k=Math.max(.8,Math.min(1.25,1/scale));
  railway.forEach(({path},i)=>{stroke(g,path,p.lineEdge,13*k);stroke(g,path,p.routes[i],8.5*k)});
  stations.forEach(({x,y,hub})=>{
    dot(g,x,y,(hub?10.8:7.2)*k,p.ink);dot(g,x,y,(hub?8.1:4.9)*k,p.mark);
    if(hub)dot(g,x,y,3.8*k,p.ink);
  });
}
function paintNames(g,p,project,scale,selected,w,h){
  g.lineJoin='round';g.lineWidth=3.5;g.strokeStyle=p.halo;g.fillStyle=p.ink;
  g.textBaseline='middle';
  for(const s of stations){
    if(s===selected||scale<.65&&!s.hub)continue;
    const [sx,sy]=project(s),d=s.side;
    g.font=(s.hub?'700 15':'600 13')+'px "Microsoft YaHei UI",sans-serif';
    g.textAlign=d.includes('l')?'right':d.includes('r')?'left':'center';
    const x=sx+(d.includes('l')?-15:d.includes('r')?15:0),y=sy+(d.includes('t')?-22:d.includes('b')?22:0);
    const textWidth=g.measureText(s.name).width;
    const left=x-(g.textAlign==='right'?textWidth:g.textAlign==='center'?textWidth/2:0);
    if(left<4||left+textWidth>w-4||y<9||y>h-9)continue;
    g.strokeText(s.name,x,y);g.fillText(s.name,x,y);
  }
}
function paintTrains(g,project,time,p){
  railway.forEach(({svg,length},i)=>{
    for(let j=0;j<3;j++){
      const phase=(time*(42+i*3)/length+[.38,.52,.61,.30][i]+j*2/3)%2;
      const d=length*(1-Math.abs(phase-1));
      const a=svg.getPointAtLength(d),b=svg.getPointAtLength(d+.75);
      g.save();g.translate(...project(a));g.rotate(Math.atan2(b.y-a.y,b.x-a.x));
      g.beginPath();g.roundRect(-14,-5.8,28,11.6,5.8);
      g.fillStyle='#fff';g.strokeStyle=p.routes[i];g.lineWidth=2.5;g.fill();g.stroke();
      g.fillStyle=p.routes[i];
      for(let k=-1;k<=1;k++){g.beginPath();g.roundRect(6*k-2.1,-2.2,4.2,4.4,1.2);g.fill()}
      g.restore();
    }
  });
}
