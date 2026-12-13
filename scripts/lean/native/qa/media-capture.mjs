import {randomUUID} from 'node:crypto';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {Buffer} from 'node:buffer';
import {DEFAULT_VIEWPORTS,stateOrder,delay,hash,normalizeViewport,viewportKey,sortedViewport} from './report.mjs';

const DEFAULT_MOTION_OFFSETS_MS=Object.freeze([0,80,180,320,500,750,1050,1350]);
const DEFAULT_ENDCARD_OFFSETS_MS=Object.freeze([0,150,350,650]);

export function createMediaCapture({context,browser,networkTarget,hostInit,url,html,playEnding,settleFrame}){
 return {
  async composeContactSheets({screenshotDir,screenshots}){
   const byState=new Map();
   for(const state of stateOrder){
    const rows=screenshots.filter(row=>row.state===state);
    if(rows.length)byState.set(state,rows);
   }
   if(!byState.size)return [];
   const sheetPage=await context.newPage();
   try{
    await sheetPage.goto('about:blank');
    const strips=[],results=[];
    for(const [state,rows]of byState.entries()){
     const ordered=[...rows].sort((a,b)=>{
      const ai=DEFAULT_VIEWPORTS.findIndex(v=>v.width===a.viewport.width&&v.height===a.viewport.height);
      const bi=DEFAULT_VIEWPORTS.findIndex(v=>v.width===b.viewport.width&&v.height===b.viewport.height);
      return (ai<0?99:ai)-(bi<0?99:bi);
     });
     const tiles=await Promise.all(ordered.map(async row=>{
      const bytes=await readFile(resolve(screenshotDir,row.path.replace(/^screenshots\//,'')));
      return {label:`${row.viewport.width}×${row.viewport.height}`,viewport:row.viewport,dataUrl:`data:image/png;base64,${bytes.toString('base64')}`};
     }));
     const rendered=await sheetPage.evaluate(async({stateName,tileInputs})=>{
      const loadImg=src=>new Promise((res,rej)=>{const img=new globalThis.Image();img.onload=()=>res(img);img.onerror=rej;img.src=src;});
      const loaded=await Promise.all(tileInputs.map(async t=>({...t,img:await loadImg(t.dataUrl)})));
      const pad=14,gap=12,headerH=36,cardPad=8,labelH=22,maxTileH=420,maxTileW=560;
      const sized=loaded.map(t=>{
       const scale=Math.min(maxTileH/t.img.naturalHeight,maxTileW/t.img.naturalWidth,1);
       const drawW=Math.max(1,Math.round(t.img.naturalWidth*scale)),drawH=Math.max(1,Math.round(t.img.naturalHeight*scale));
       return {...t,drawW,drawH,cardW:drawW+cardPad*2,cardH:maxTileH+labelH+cardPad*2};
      });
      const totalW=Math.max(640,pad*2+sized.reduce((s,t)=>s+t.cardW,0)+gap*Math.max(0,sized.length-1));
      const totalH=pad+headerH+maxTileH+labelH+cardPad*2+pad;
      const canvas=globalThis.document.createElement('canvas');
      canvas.width=totalW;canvas.height=totalH;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#12151c';ctx.fillRect(0,0,totalW,totalH);
      ctx.fillStyle='#eef2f7';ctx.font='700 15px system-ui, -apple-system, sans-serif';ctx.textBaseline='middle';
      ctx.fillText(stateName.toUpperCase(),pad,pad+headerH/2-2);
      const badge='TRIAGE ONLY — INSPECT FULL PNGS BEFORE DELIVERY';
      ctx.font='600 11px system-ui, -apple-system, sans-serif';
      const badgeW=ctx.measureText(badge).width+16;
      ctx.fillStyle='#2a2417';ctx.fillRect(totalW-pad-badgeW,pad+5,badgeW,22);
      ctx.strokeStyle='#8c6a27';ctx.lineWidth=1;ctx.strokeRect(totalW-pad-badgeW+.5,pad+5.5,badgeW-1,21);
      ctx.fillStyle='#f6d482';ctx.fillText(badge,totalW-pad-badgeW+8,pad+16);
      let x=pad;const top=pad+headerH;
      for(const t of sized){
       ctx.fillStyle='#1b202b';ctx.fillRect(x,top,t.cardW,t.cardH);
       ctx.strokeStyle='#2f384a';ctx.lineWidth=1;ctx.strokeRect(x+.5,top+.5,t.cardW-1,t.cardH-1);
       ctx.fillStyle='#cbd5e1';ctx.font='700 12px system-ui, -apple-system, sans-serif';
       ctx.fillText(t.label,x+cardPad,top+cardPad+labelH/2-1);
       const imgX=x+cardPad,imgY=top+cardPad+labelH+Math.floor((maxTileH-t.drawH)/2);
       ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
       ctx.drawImage(t.img,imgX,imgY,t.drawW,t.drawH);
       x+=t.cardW+gap;
      }
      return {width:totalW,height:totalH,dataUrl:canvas.toDataURL('image/png')};
     },{stateName:state,tileInputs:tiles});
     const png=Buffer.from(rendered.dataUrl.slice('data:image/png;base64,'.length),'base64');
     const filename=`sheet-${state}.png`;
     await writeFile(resolve(screenshotDir,filename),png);
     strips.push({state,width:rendered.width,height:rendered.height,dataUrl:rendered.dataUrl});
     results.push({state,path:`screenshots/${filename}`,width:rendered.width,height:rendered.height,sha256:hash(png),viewports:ordered.map(r=>normalizeViewport(r.viewport)),triageOnly:true});
    }
    if(strips.length){
     const combined=await sheetPage.evaluate(async stripInputs=>{
      const loadImg=src=>new Promise((res,rej)=>{const img=new globalThis.Image();img.onload=()=>res(img);img.onerror=rej;img.src=src;});
      const imgs=await Promise.all(stripInputs.map(async s=>({...s,img:await loadImg(s.dataUrl)})));
      const gap=10,width=Math.max(...imgs.map(s=>s.width)),height=imgs.reduce((sum,s)=>sum+s.height,0)+gap*Math.max(0,imgs.length-1);
      const canvas=globalThis.document.createElement('canvas');
      canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#0c0f14';ctx.fillRect(0,0,width,height);
      let y=0;
      for(const s of imgs){ctx.drawImage(s.img,0,y);y+=s.height+gap;}
      return {width,height,dataUrl:canvas.toDataURL('image/png')};
     },strips);
     const allPng=Buffer.from(combined.dataUrl.slice('data:image/png;base64,'.length),'base64');
     await writeFile(resolve(screenshotDir,'contact-sheet.png'),allPng);
     const allViewports=[...new Map(screenshots.map(r=>[viewportKey(r.viewport),normalizeViewport(r.viewport)])).values()].sort(sortedViewport);
     results.push({state:'all',path:'screenshots/contact-sheet.png',width:combined.width,height:combined.height,sha256:hash(allPng),viewports:allViewports,triageOnly:true});
    }
    return results;
   }finally{await sheetPage.close().catch(()=>{});}
  },
  async captureMotionFilmstrip({screenshotDir,viewport=DEFAULT_VIEWPORTS[1],offsetsMs,kind='interaction',target,alreadyInState=false}){
   const offsets=Array.isArray(offsetsMs)&&offsetsMs.length>=2&&offsetsMs.length<=12
    ?offsetsMs.map(n=>Math.max(0,Math.min(2500,Math.round(Number(n)||0))))
    :(kind==='end-card'?[...DEFAULT_ENDCARD_OFFSETS_MS]:[...DEFAULT_MOTION_OFFSETS_MS]);
   const frames=[];
   if(!alreadyInState){
    await this.setViewport(viewport);
    await this.load();
   }else{
    await this.setViewport(viewport);
   }
   const activeTarget=kind==='interaction'?(target??await this.getPrimaryTarget()):null;
   if(kind==='interaction'&&!activeTarget)return null;

   const firstBytes=await this.screenshot();
   frames.push({elapsedMs:0,bytes:firstBytes,sha256:hash(firstBytes),changed:false,isStart:true});

   const startedAt=Date.now();
   if(kind==='interaction'){
    await this.prepareClick(activeTarget);
    await this.click(activeTarget);
   }
   for(let i=1;i<offsets.length;i++){
    const waitMs=Math.max(0,offsets[i]-(Date.now()-startedAt));
    if(waitMs>0)await delay(waitMs);
    const bytes=await this.screenshot();
    const digest=hash(bytes);
    const elapsedMs=Date.now()-startedAt;
    const changed=digest!==frames[frames.length-1].sha256;
    frames.push({elapsedMs,bytes,sha256:digest,changed,isStart:false});
   }

   const uniqueFrames=new Set(frames.map(f=>f.sha256)).size;
   const changedTransitions=frames.slice(1).filter(f=>f.changed).length;
   const postInputTransitions=frames.slice(2).filter(f=>f.changed).length;

   const sheetPage=await context.newPage();
   try{
    await sheetPage.goto('about:blank');
    const tileInputs=frames.map(f=>({
     label:`+${f.elapsedMs}ms`,
     badge:f.isStart?'START':f.changed?'Δ':'=',
     changed:f.changed,
     isStart:f.isStart,
     dataUrl:`data:image/png;base64,${f.bytes.toString('base64')}`,
    }));
    const title=`${kind.toUpperCase()} MOTION FILMSTRIP (${viewport.width}×${viewport.height}) · ${uniqueFrames}/${frames.length} UNIQUE · ${changedTransitions}Δ`;
    const rendered=await sheetPage.evaluate(async({titleText,tiles})=>{
     const loadImg=src=>new Promise((res,rej)=>{const img=new globalThis.Image();img.onload=()=>res(img);img.onerror=rej;img.src=src;});
     const loaded=await Promise.all(tiles.map(async t=>({...t,img:await loadImg(t.dataUrl)})));
     const cols=Math.min(4,loaded.length),rows=Math.ceil(loaded.length/cols);
     const pad=14,gap=10,headerH=40,cardPad=6,labelH=22,maxTileW=240,maxTileH=380;
     const sample=loaded[0].img;
     const scale=Math.min(maxTileW/sample.naturalWidth,maxTileH/sample.naturalHeight,1);
     const drawW=Math.max(1,Math.round(sample.naturalWidth*scale));
     const drawH=Math.max(1,Math.round(sample.naturalHeight*scale));
     const cardW=drawW+cardPad*2,cardH=drawH+labelH+cardPad*2;
     const totalW=Math.max(680,pad*2+cols*cardW+(cols-1)*gap);
     const totalH=pad+headerH+rows*cardH+(rows-1)*gap+pad;
     const canvas=globalThis.document.createElement('canvas');
     canvas.width=totalW;canvas.height=totalH;
     const ctx=canvas.getContext('2d');
     ctx.fillStyle='#12151c';ctx.fillRect(0,0,totalW,totalH);
     ctx.fillStyle='#eef2f7';ctx.font='700 13px system-ui, -apple-system, sans-serif';ctx.textBaseline='middle';
     ctx.fillText(titleText,pad,pad+headerH/2-1);
     const badge='MOTION FILMSTRIP — NOT REAL-DEVICE FOOTAGE';
     ctx.font='600 10px system-ui, -apple-system, sans-serif';
     const badgeW=ctx.measureText(badge).width+14;
     ctx.fillStyle='#2a2417';ctx.fillRect(totalW-pad-badgeW,pad+8,badgeW,22);
     ctx.strokeStyle='#8c6a27';ctx.lineWidth=1;ctx.strokeRect(totalW-pad-badgeW+.5,pad+8.5,badgeW-1,21);
     ctx.fillStyle='#f6d482';ctx.fillText(badge,totalW-pad-badgeW+7,pad+19);
     for(let idx=0;idx<loaded.length;idx++){
      const t=loaded[idx],col=idx%cols,row=Math.floor(idx/cols);
      const x=pad+col*(cardW+gap),y=pad+headerH+row*(cardH+gap);
      ctx.fillStyle='#1b202b';ctx.fillRect(x,y,cardW,cardH);
      ctx.strokeStyle=t.changed?'#3b7a57':'#2f384a';ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,cardW-1,cardH-1);
      ctx.fillStyle='#cbd5e1';ctx.font='700 11px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.label,x+cardPad,y+cardPad+labelH/2-1);
      ctx.font='700 10px system-ui, -apple-system, sans-serif';
      const pillW=ctx.measureText(t.badge).width+10;
      ctx.fillStyle=t.isStart?'#26344a':t.changed?'#1b3c2a':'#282c36';
      ctx.fillRect(x+cardW-cardPad-pillW,y+cardPad+3,pillW,16);
      ctx.fillStyle=t.isStart?'#93c5fd':t.changed?'#86efac':'#94a3b8';
      ctx.fillText(t.badge,x+cardW-cardPad-pillW+5,y+cardPad+11);
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      ctx.drawImage(t.img,x+cardPad,y+cardPad+labelH,drawW,drawH);
     }
     return {width:totalW,height:totalH,dataUrl:canvas.toDataURL('image/png')};
    },{titleText:title,tiles:tileInputs});
    const png=Buffer.from(rendered.dataUrl.slice('data:image/png;base64,'.length),'base64');
    const filename=kind==='end-card'?'filmstrip-end-card.png':'filmstrip-interaction.png';
    await writeFile(resolve(screenshotDir,filename),png);
    return {
     kind,
     path:`screenshots/${filename}`,
     width:rendered.width,
     height:rendered.height,
     sha256:hash(png),
     viewport:normalizeViewport(viewport),
     timestampsMs:frames.map(f=>f.elapsedMs),
     uniqueFrames,
     changedTransitions,
     postInputTransitions,
     motionDetected:changedTransitions>=1,
     triageOnly:true,
    };
   }finally{await sheetPage.close().catch(()=>{});}
  },
  async recordGameplayVideo({screenshotDir,viewport=DEFAULT_VIEWPORTS[1],target}){
   const tmpDir=await mkdtemp(resolve(screenshotDir,'.video-'+randomUUID().slice(0,8)+'-'));
   let videoContext=null;
   try{
    videoContext=await browser.newContext({viewport,recordVideo:{dir:tmpDir,size:viewport}});
    if(networkTarget?.hostKind==='google-exitapi'||networkTarget?.hostKind==='tiktok'){
     const scriptUrl=networkTarget.hostKind==='google-exitapi'?'https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js':'https://sf16-muse-va.ibytedtos.com/obj/union-fe-nc-i18n/Playable/sdk/Playable-sdk.js';
     await videoContext.route(scriptUrl,route=>route.fulfill({status:200,contentType:'application/javascript',body:'/* declared vendor host supplied by the QA mock */'}));
    }
    const vPage=await videoContext.newPage();
    if(hostInit)await vPage.addInitScript(hostInit);
    if(url)await vPage.goto(url,{waitUntil:'load'});
    else{if(hostInit)await vPage.evaluate(hostInit);await vPage.setContent(html,{waitUntil:'load'});}
    await vPage.waitForFunction(()=>globalThis.toraRuntime);
    await settleFrame(vPage);
    await delay(250);
    const ending=await playEnding(vPage,this);
    if(!ending.required&&target){
     if(target.interaction==='aim-launch'){await vPage.mouse.move(target.x,target.y);await vPage.mouse.down();await vPage.mouse.move(target.x-64,target.y+28);await vPage.mouse.up();}
     else if(target.interaction==='drag-drop'||target.interaction==='swipe'||target.interaction==='draw'||target.interaction==='erase'){await vPage.mouse.move(target.x,target.y);await vPage.mouse.down();await vPage.mouse.move(target.endX,target.endY,{steps:5});await vPage.mouse.up();}
     else if(target.interaction==='hold'){await vPage.mouse.move(target.x,target.y);await vPage.mouse.down();await vPage.waitForTimeout(80);await vPage.mouse.up();}
     else await vPage.mouse.click(target.x,target.y);
    }
    await delay(1100);
    const videoHandle=vPage.video();
    await videoContext.close();
    videoContext=null;
    if(!videoHandle)throw Error('Playwright video handle unavailable');
    const rawPath=await videoHandle.path();
    const bytes=await readFile(rawPath);
    if(!bytes.length||bytes.length>5*1024*1024)throw Error('Recorded gameplay video exceeds 5 MiB limit or is empty');
    await writeFile(resolve(screenshotDir,'gameplay.webm'),bytes);
    return {
     path:'screenshots/gameplay.webm',
     sha256:hash(bytes),
     bytes:bytes.length,
     viewport:normalizeViewport(viewport),
     triageOnly:true,
     audioCaptured:false,
     reachedEndCard:ending.available,
    };
   }finally{
    if(videoContext)await videoContext.close().catch(()=>{});
    await rm(tmpDir,{recursive:true,force:true}).catch(()=>{});
   }
  },
 };
}
