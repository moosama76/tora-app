export function locateStagePoint(canvas,viewport,event){
 const stage=viewport(),rect=canvas.getBoundingClientRect(),scale=Math.min(rect.width/stage.width,rect.height/stage.height);
 return {x:(event.clientX-rect.left-(rect.width-stage.width*scale)/2)/scale,y:(event.clientY-rect.top-(rect.height-stage.height*scale)/2)/scale};
}

export function createInputRouter({canvas,down,move,up,cancel,unlock,wheel,keyDown}){
 canvas.addEventListener('pointerdown',down);
 canvas.addEventListener('pointermove',move);
 canvas.addEventListener('pointerup',up);
 canvas.addEventListener('pointercancel',cancel);
 canvas.addEventListener('lostpointercapture',cancel);
 canvas.addEventListener('click',unlock);
 if(wheel)canvas.addEventListener('wheel',wheel,{passive:false});
 if(keyDown)globalThis.addEventListener?.('keydown',keyDown);
 return ()=>{
  canvas.removeEventListener('pointerdown',down);
  canvas.removeEventListener('pointermove',move);
  canvas.removeEventListener('pointerup',up);
  canvas.removeEventListener('pointercancel',cancel);
  canvas.removeEventListener('lostpointercapture',cancel);
  canvas.removeEventListener('click',unlock);
  if(wheel)canvas.removeEventListener('wheel',wheel);
  if(keyDown)globalThis.removeEventListener?.('keydown',keyDown);
 };
}
