import {drawPixelConfetti,drawVectorConfetti} from '../presentation.mjs';

export function drawComponentPath(ctx,c,p){
 ctx.beginPath();
 if(c.contract==='native.ellipse.v1')ctx.ellipse(p.width/2,p.height/2,p.width/2,p.height/2,0,0,Math.PI*2);
 else if(c.contract==='native.path.v1'){for(const [command,...v]of p.commands)({M:()=>ctx.moveTo(...v),L:()=>ctx.lineTo(...v),C:()=>ctx.bezierCurveTo(...v),Q:()=>ctx.quadraticCurveTo(...v),Z:()=>ctx.closePath()})[command]();}
 else{
  const radius=Math.min(p.radius??0,p.width/2,p.height/2);
  if(typeof ctx.roundRect==='function')ctx.roundRect(0,0,p.width,p.height,radius);
  else{
   ctx.moveTo(radius,0);
   ctx.arcTo(p.width,0,p.width,p.height,radius);
   ctx.arcTo(p.width,p.height,0,p.height,radius);
   ctx.arcTo(0,p.height,0,0,radius);
   ctx.arcTo(0,0,p.width,0,radius);
   ctx.closePath();
  }
 }
}

export function drawTutorialHand(ctx,x,y,mode,phase){
 ctx.save();ctx.translate(x,y);ctx.globalAlpha=.92;ctx.lineWidth=2;ctx.lineJoin='round';
 if(mode==='tap'){ctx.strokeStyle='#fff0bd';ctx.globalAlpha=.7*(1-phase);ctx.beginPath();ctx.arc(0,0,12+phase*12,0,Math.PI*2);ctx.stroke();ctx.globalAlpha=.92;}
 ctx.fillStyle='#fff0bd';ctx.strokeStyle='#193b46';ctx.beginPath();ctx.moveTo(-7,10);ctx.lineTo(-9,-1);ctx.quadraticCurveTo(-9,-5,-5,-5);ctx.lineTo(-3,-3);ctx.lineTo(-3,-17);ctx.quadraticCurveTo(-3,-22,1,-22);ctx.quadraticCurveTo(5,-22,5,-17);ctx.lineTo(5,-6);ctx.quadraticCurveTo(9,-9,11,-5);ctx.quadraticCurveTo(15,-7,16,-2);ctx.lineTo(14,9);ctx.quadraticCurveTo(12,18,3,18);ctx.lineTo(-1,18);ctx.quadraticCurveTo(-5,17,-7,10);ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
}

export function drawConfetti(ctx,particles,reducedMotion,clipId,screen){
 if(reducedMotion?.matches)return;
 for(const particle of particles){
  if((particle.shape!=='pixel-confetti'&&particle.shape!=='confetti')||particle.clipId!==clipId||Boolean(particle.screen)!==Boolean(screen))continue;
  ctx.save();
  if(particle.shape==='confetti')drawVectorConfetti(ctx,particle,screen);
  else drawPixelConfetti(ctx,particle,screen);
  ctx.restore();
 }
}

export function drawImageSlice9(ctx,img,sx,sy,sw,sh,dx,dy,dw,dh,left=0,right=0,top=0,bottom=0){
 const sl=Math.max(0,Math.min(Math.floor(left),Math.floor(sw/2)));
 const sr=Math.max(0,Math.min(Math.floor(right),Math.floor(sw-sl)));
 const st=Math.max(0,Math.min(Math.floor(top),Math.floor(sh/2)));
 const sb=Math.max(0,Math.min(Math.floor(bottom),Math.floor(sh-st)));
 const scaleX=sl+sr>dw&&sl+sr>0?dw/(sl+sr):1;
 const scaleY=st+sb>dh&&st+sb>0?dh/(st+sb):1;
 const dl=sl*scaleX,dr=sr*scaleX,dt=st*scaleY,db=sb*scaleY;
 const smw=Math.max(0,sw-sl-sr),smh=Math.max(0,sh-st-sb),dmw=Math.max(0,dw-dl-dr),dmh=Math.max(0,dh-dt-db);
 const xs=[[sx,sl,dx,dl],[sx+sl,smw,dx+dl,dmw],[sx+sw-sr,sr,dx+dw-dr,dr]];
 const ys=[[sy,st,dy,dt],[sy+st,smh,dy+dt,dmh],[sy+sh-sb,sb,dy+dh-db,db]];
 for(const [sY,sH,dY,dH]of ys){
  if(sH<=0||dH<=0)continue;
  for(const [sX,sW,dX,dW]of xs){
   if(sW<=0||dW<=0)continue;
   ctx.drawImage(img,sX,sY,sW,sH,dX,dY,dW,dH);
  }
 }
}

export function drawStyledFill(ctx,c,p,fill){
 if(p.gradientTo&&typeof ctx.createLinearGradient==='function'){
  const grad=ctx.createLinearGradient(0,0,0,Math.max(1,p.height));
  grad.addColorStop(0,fill);
  grad.addColorStop(1,p.gradientTo);
  ctx.fillStyle=grad;
 }else ctx.fillStyle=fill;
 if(p.shadowColor){
  ctx.save();
  ctx.shadowColor=p.shadowColor;
  ctx.shadowBlur=p.shadowBlur??8;
  ctx.shadowOffsetX=0;
  ctx.shadowOffsetY=p.shadowOffsetY??3;
  drawComponentPath(ctx,c,p);
  ctx.fill();
  ctx.restore();
 }else{
  ctx.fill();
 }
 if(c.contract!=='native.path.v1'&&c.contract!=='native.ellipse.v1'&&p.innerStroke&&(p.innerStrokeWidth??1.5)>0&&p.width>6&&p.height>6){
  const inset=Math.max(1.5,(p.strokeWidth??0)*.5+2);
  const iw=Math.max(1,p.width-inset*2),ih=Math.max(1,p.height-inset*2);
  const ir=Math.max(0,Math.min((p.radius??0)-inset,iw/2,ih/2));
  ctx.save();
  ctx.strokeStyle=p.innerStroke;
  ctx.lineWidth=p.innerStrokeWidth??1.5;
  ctx.beginPath();
  if(typeof ctx.roundRect==='function')ctx.roundRect(inset,inset,iw,ih,ir);
  else ctx.rect(inset,inset,iw,ih);
  ctx.stroke();
  ctx.restore();
  drawComponentPath(ctx,c,p);
 }
}

export function createRenderer2d({ctx,getParticles,getReducedMotion}){
 return {
  path:(c,p)=>drawComponentPath(ctx,c,p),
  drawImageSlice9:(img,sx,sy,sw,sh,dx,dy,dw,dh,l,r,t,b)=>drawImageSlice9(ctx,img,sx,sy,sw,sh,dx,dy,dw,dh,l,r,t,b),
  drawStyledFill:(c,p,fill)=>drawStyledFill(ctx,c,p,fill),
  drawTutorialHand:(x,y,mode,phase)=>drawTutorialHand(ctx,x,y,mode,phase),
  drawConfetti:(clipId,screen)=>drawConfetti(ctx,getParticles(),getReducedMotion(),clipId,screen),
 };
}
