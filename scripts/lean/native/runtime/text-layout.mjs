/* global atob */
export function measuredTextWidth(ctx,value){const width=ctx.measureText?.(value)?.width,size=/(\d+(?:\.\d+)?)px/.exec(ctx.font||'');return Number.isFinite(width)?width:[...value].length*(size?Number(size[1]):16)*.6;}
export function composeFontFamily(family,fontFaceName){return fontFaceName?`${JSON.stringify(fontFaceName)}, ${family}`:family;}
const resolvedFontFamily=p=>composeFontFamily(p.fontFamily,p.fontFaceName);
function standardTextLines(ctx,text,p,fontSize){
 ctx.font=p.fontWeight+' '+fontSize+'px '+resolvedFontFamily(p);
 const availableWidth=Math.max(0,p.width-2*(p.padding??4)),lines=[];
 for(const paragraph of String(text).split('\n')){
  if(p.wrap===false){lines.push(paragraph);continue;}
  const words=paragraph.trim()?paragraph.trim().split(/\s+/):[''];
  let line;
  for(const word of words){
   const candidate=line?line+' '+word:word;
   if(measuredTextWidth(ctx,candidate)<=availableWidth){line=candidate;continue;}
   if(line)lines.push(line);
   if(measuredTextWidth(ctx,word)<=availableWidth){line=word;continue;}
   let part='';
   for(const char of word){
    if(part&&measuredTextWidth(ctx,part+char)>availableWidth){lines.push(part);part=char;}
    else part+=char;
   }
   line=part;
  }
  lines.push(line);
 }
 return lines;
}
export function layoutStandardText(ctx,text,p){
 const padding=p.padding??4,availableWidth=Math.max(0,p.width-2*padding),availableHeight=Math.max(0,p.height-2*padding),minimum=Math.min(p.fontSize,p.minFontSize??12);
 let fontSize=p.fontSize,lines=standardTextLines(ctx,text,p,fontSize),measure;
 const calculate=()=>{
  ctx.font=p.fontWeight+' '+fontSize+'px '+resolvedFontFamily(p);
  const renderedWidth=Math.max(0,...lines.map(line=>measuredTextWidth(ctx,line))),lineBox=fontSize*(p.lineHeight??1.2),truncated=lines.length>16;
  if(truncated)lines=lines.slice(0,16);
  const renderedHeight=lines.length*lineBox;
  return {lines,fontSize,scale:fontSize/p.fontSize,renderedWidth,renderedHeight,availableWidth,availableHeight,padding,lineHeight:lineBox,overflowsWidth:renderedWidth>availableWidth+.01,overflowsHeight:truncated||renderedHeight>availableHeight+.01,unsupportedChars:[]};
 };
 measure=calculate();
 if(p.autoFit!==false)while((measure.overflowsWidth||measure.overflowsHeight)&&fontSize>minimum){fontSize=Math.max(minimum,fontSize-1);lines=standardTextLines(ctx,text,p,fontSize);measure=calculate();}
 return measure;
}
export function drawStandardText(ctx,text,p,language='en'){
 const metrics=layoutStandardText(ctx,text,p),padding=metrics.padding,rtl=p.direction==='rtl'||p.direction!=='ltr'&&/^(ar|fa|he|iw|ps|sd|ug|ur|yi)(?:-|$)/.test(language),align=rtl&&p.direction!=='rtl'?(p.align==='left'?'right':p.align==='right'?'left':p.align):p.align;
 ctx.save();
 ctx.fillStyle=p.color;ctx.font=p.fontWeight+' '+metrics.fontSize+'px '+resolvedFontFamily(p);ctx.direction=rtl?'rtl':'ltr';ctx.textAlign=align;ctx.textBaseline='middle';
 const x=align==='left'?padding:align==='right'?p.width-padding:p.width/2,top=(p.height-metrics.renderedHeight)/2;
 const hasStroke=Boolean(p.strokeColor&&(p.strokeWidth??0)>0);
 if(p.shadowColor){
  ctx.shadowColor=p.shadowColor;
  ctx.shadowOffsetX=p.shadowOffsetX??0;
  ctx.shadowOffsetY=p.shadowOffsetY??2;
  ctx.shadowBlur=p.shadowBlur??4;
 }
 if(hasStroke){
  ctx.strokeStyle=p.strokeColor;
  ctx.lineWidth=p.strokeWidth;
  ctx.lineJoin='round';
  ctx.miterLimit=2;
  metrics.lines.forEach((line,index)=>ctx.strokeText(line,x,top+(index+.5)*metrics.lineHeight));
  ctx.shadowColor='transparent';ctx.shadowBlur=0;ctx.shadowOffsetX=0;ctx.shadowOffsetY=0;
 }
 metrics.lines.forEach((line,index)=>ctx.fillText(line,x,top+(index+.5)*metrics.lineHeight));
 ctx.restore();
 return {...metrics,direction:rtl?'rtl':'ltr',resolvedAlign:align,clipped:metrics.overflowsHeight};
}

export function createEmbeddedFontRegistry(assets,{onRepaint=()=>{}}={}){
 const names=new Map(),usedNames=new Set(),faces=[];
 if(typeof globalThis.FontFace!=='function'||!globalThis.document?.fonts?.add)return {nameForAsset:id=>names.get(id),dispose(){}};
 for(const asset of assets.values()){
  if(asset.mime!=='font/woff2'||typeof asset.data!=='string')continue;
  try{
   const binary=atob(asset.data),bytes=new Uint8Array(binary.length);
   for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
   const base='tora-font-'+String(asset.id).replace(/[^a-zA-Z0-9_-]/g,'-');
   let name=base,suffix=2;
   while(usedNames.has(name))name=`${base}-${suffix++}`;
   usedNames.add(name);
   const face=new globalThis.FontFace(name,bytes.buffer);
   names.set(asset.id,name);
   faces.push(face);
   globalThis.document.fonts.add(face);
   void face.load().then(onRepaint,()=>{
    if(names.get(asset.id)===name)names.delete(asset.id);
    try{globalThis.document.fonts.delete?.(face);}catch{/* ignore */}
   });
  }catch{/* Invalid or unsupported fonts retain the authored fallback family. */}
 }
 return {
  nameForAsset:id=>names.get(id),
  dispose(){
   for(const face of faces){try{globalThis.document?.fonts?.delete?.(face);}catch{/* ignore */}}
   faces.length=0;names.clear();usedNames.clear();
  },
 };
}
