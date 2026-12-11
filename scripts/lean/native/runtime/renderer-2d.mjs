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

export function createRenderer2d({ctx,getParticles,getReducedMotion}){
 return {
  path:(c,p)=>drawComponentPath(ctx,c,p),
  drawTutorialHand:(x,y,mode,phase)=>drawTutorialHand(ctx,x,y,mode,phase),
  drawConfetti:(clipId,screen)=>drawConfetti(ctx,getParticles(),getReducedMotion(),clipId,screen),
 };
}
