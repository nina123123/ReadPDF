// Small ink landscape, drawn locally with a repeatable seed.
export function landscape(canvas) {
  const ctx=canvas.getContext('2d');
  let seed=53;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  ctx.scale(3,3);
  function shape(points,color,weight=0) {
    ctx.beginPath();
    for(const [x,y] of points) ctx.lineTo(x,y);
    if(weight) {ctx.lineWidth=weight;ctx.strokeStyle=color;ctx.stroke()}
    else {ctx.fillStyle=color;ctx.fill()}
  }
  function ridge(points,rough=.18) {
    const out=[];
    function split(x,y,u,v) {
      if(u-x<1) {out.push([x,y]);return}
      const mid=(x+u)/2, height=(y+v)/2+(random()-.5)*Math.pow(u-x,.78)*rough*3;
      split(x,y,mid,height);split(mid,height,u,v);
    }
    for(let i=1;i<points.length;i++) split(...points[i-1],...points[i]);
    return out.concat([points.at(-1)]);
  }
  function fir(x,y,h,color) {
    shape([[x-.02*h,y],[x,y-h],[x+.02*h,y]],color);
    for(let i=0;i<16;i++) {
      const k=i/18,cy=y-h*(1-k),w=h*(.018+k*.16);
      for(const sign of [-1,1]) {
        const dx=sign*w*(.6+random()*.55),dy=h*(.07+random()*.1);
        shape([[x,cy],[x+dx*.45,cy+dy*.55],[x+dx,cy+dy],[x+dx*.4,cy+dy*.84],[x+dx*.62,cy+dy*1.12],[x,cy+dy*.9]],color);
      }
    }
  }
  ctx.fillStyle='#deb16a';ctx.beginPath();ctx.arc(284,43,32,0,7);ctx.fill();
  for(let i=0;i<23;i++) {
    let x=195+random()*145,y=28+random()*38;
    shape([[x,y],[x+random()*85,y]],'#fffcdf77',.3+random());
  }
  const base=[[480,135],[0,135]];
  shape(ridge([[0,94],[72,63],[106,69],[142,43],[181,56],[237,36],[270,60],[329,39],[362,65],[395,56],[480,94]]).concat(base),'#cbd0ba');
  const top=ridge([[0,100],[86,80],[133,58],[150,62],[183,38],[193,40],[222,17],[229,26],[236,28],[265,55],[276,54],[294,68],[330,56],[343,62],[374,49],[430,89],[480,110]],.24);
  shape(top.concat(base),'#83978a');
  ctx.save();ctx.clip();
  for(const [x,y,w] of [[222,17,68],[183,38,29],[133,58,40],[276,54,19],[374,49,47],[330,56,35]]) {
    const lip=ridge([[x-w*1.6,y+w*.6],[x,y-9],[x+w*.15,y+w*.4],[x+w*.38,y+w*.53],[x+w*.58,y+w*.9]],.4);
    shape(lip.concat([[x-w*.3,y+w*.6],[x-w*.4,y+w*.77],[x-w*1.3,y+w]]),'#abb5a2');
    for(let j=0;j<125;j++){
      const a=random(),b=random(),u=x-a*w*1.38,v=y+a*w*.8+b*w*.21;
      const dx=w*(random()*.32+.06);
      shape(ridge([[u-dx,v+dx*(.45+random())],[u-.35*dx,v+.38*dx],[u,v]],.24),b<.55?'#f8f0d9ab':'#f7f3d84f',.3+random()*1.3);
      shape(ridge([[x+a*w*.97,y+a*w*.68+b*w*.27],[x+a*w*.97+dx,y+a*w*.68+b*w*.27+dx*1.2]]),'#4b6b6055',.45);
    }
  }
  ctx.restore();
  function forest(points,color,h) {
    const path=ridge(points,.105);
    shape(path.concat(base),color);
    path.forEach(([x,y])=>{if(random()<.65) fir(x,y+1,h*(.25+random()),color)});
  }
  forest([[0,84],[74,65],[135,81],[184,68],[250,90],[298,78],[371,73],[419,63],[480,89]],'#677f71',5);
  forest([[0,99],[95,94],[165,84],[240,98],[310,84],[387,69],[480,88]],'#4d695d',7);
  const mist=ctx.createLinearGradient(0,69,0,109);
  mist.addColorStop(0,'#faf5e900');mist.addColorStop(1,'#faf5e9ed');
  ctx.fillStyle=mist;ctx.fillRect(0,69,480,66);
  forest([[0,90],[74,85],[122,91],[155,98],[205,101],[255,113],[314,100],[385,84],[480,96]],'#385748',11);
  for(const [x,y,h] of [[70,96,37],[78,96,21],[90,99,50],[104,100,34],[117,103,44],[130,104,27],[142,104,23],[173,110,25],[339,109,22],[358,104,34],[369,99,22],[380,102,45],[392,98,32],[402,102,55],[420,104,42]]) fir(x,y,h,'#294b3e');
  forest([[0,93],[80,92],[142,105],[201,111],[240,119],[303,113],[386,97],[480,92]],'#284839',7);
  for(const [x,y,w] of [[116,28,11],[137,23,9],[143,32,6],[346,19,8],[360,24,6]]) {
    shape([[x-w/2,y-2],[x-w*.14,y-1.4],[x,y],[x+w*.15,y-2],[x+w/2,y-3],[x+w*.12,y-.9],[x,y+1]],'#465748');
  }
  const pixels=ctx.getImageData(0,0,1440,372),p=pixels.data;
  for(let i=0;i<p.length;i+=4){
    const x=(i/4%1440)/3,y=Math.floor(i/5760)/3;
    const noise=(random()+random()-1)*41;
    p[i]+=noise;p[i+1]+=noise;p[i+2]+=noise;
    const edge=Math.abs(x-240)/240;
    const opacity=Math.min(1,(1-edge)*3.4,(121-y-17*edge**2+noise*.12+Math.sin(x*.15)*1.4)/17);
    p[i+3]*=Math.max(0,opacity);
  }
  ctx.putImageData(pixels,0,0);
}

const shapes={
  close:'M6 6l12 12M6 18L18 6', list:'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  note:'M5 3h13q2 0 2 2v14q0 2-2 2H5zM9 3v18M3 7h3M3 12h3M3 17h3M12 8h5',
  saved:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  help:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.3 9a2.8 2.8 0 1 1 4.6 2c-1.4 1-1.9 1-1.9 2.5M12 17h.01',
  sidebar:'M4.5 4h15q2 0 2 2v12q0 2-2 2h-15q-2 0-2-2V6q0-2 2-2M9 4v16',
  search:'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5',
  bookmark:'M6 21V5q0-2 2-2h8q2 0 2 2v16l-6-4z',
  expand:'M4 9V4h5M15 4h5v5M4 15v5h5M15 20h5v-5',
  shrink:'M4 9h5V4M15 4v5h5M4 15h5v5M15 20v-5h5',
  left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',down:'M6 9l6 6 6-6',
  pen:'M5 14l12-12 5 5-12 12-5-5zM6 15l-3 4h6M3 22h16',
  edit:'M12 4H5q-2 0-2 2v13q0 2 2 2h13q2 0 2-2v-7M17 4l3 3M10 11l9-9 3 3-9 9-4 1z'
};
export function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',shapes[name]);svg.append(path);return svg;
}
