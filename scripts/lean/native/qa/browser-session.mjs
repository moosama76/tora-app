import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {pathToFileURL,URL} from 'node:url';
import {resolve} from 'node:path';
import {getNetworkTarget} from '../network-targets.mjs';
import {IS_SOURCE_CHECKOUT} from '../../runtime-paths.mjs';
import {qaAdapterForProject} from '../qa-adapters.mjs';
import {playToWin,playbackProgress} from '../outcome-playthrough.mjs';
import {endingScenes,detectPhaseOutcomes} from './static-preflight.mjs';
import {DEFAULT_VIEWPORTS,hash} from './report.mjs';
import {createMediaCapture} from './media-capture.mjs';

let cachedBrowserVersionPromise=null;
export function getPlaywrightBrowserVersion(){
 if(!cachedBrowserVersionPromise){
  cachedBrowserVersionPromise=(async()=>{
   let pwVersion='unknown',execId='unknown';
   try{pwVersion=createRequire(import.meta.url)('playwright/package.json').version??'unknown';}catch{/* ignore */}
   try{
    const {chromium}=await import('playwright');
    const execPath=chromium.executablePath?.()??'';
    execId=execPath.match(/chromium-\d+/)?.[0]??(execPath?hash(execPath):'unknown');
   }catch{/* ignore */}
   return `playwright@${pwVersion}:${execId}`;
  })();
 }
 return cachedBrowserVersionPromise;
}
const hostInitCache=new Map();
async function readVerifiedHostBundle(filename){
 const [script,metaRaw]=await Promise.all([
  readFile(new URL(`../../../../crates/packer/trusted/${filename}`,import.meta.url),'utf8'),
  readFile(new URL('../../../../crates/packer/trusted/host-bundles-meta.json',import.meta.url),'utf8'),
 ]);
 const meta=JSON.parse(metaRaw);
 const expected=meta?.bundles?.[filename]?.sha256;
 if(typeof expected!=='string'||hash(script)!==expected)throw Error('E_NATIVE_HOST_CORRUPT');
 return script;
}
export async function getHostInit(networkTarget){
 const key=`${networkTarget.hostKind}:${networkTarget.mraidVersion??''}`;
 if(hostInitCache.has(key))return hostInitCache.get(key);
 let script;
 if(networkTarget.hostKind==='mraid'){
  const base=IS_SOURCE_CHECKOUT
   ?(await (await import('esbuild')).build({entryPoints:[new URL('../../../../packages/test-harness/src/mraid-host.ts',import.meta.url).pathname],bundle:true,format:'iife',globalName:'MraidHost',write:false,platform:'browser'})).outputFiles[0].text
   :await readVerifiedHostBundle('mraid-host.iife.js');
  script=base+`;MraidHost.installMraidHost({version:${JSON.stringify(networkTarget.mraidVersion)},state:"default",visible:true});`;
 }else{
  const installer={dapi:'installIronSourceHost',meta:'installMetaHost','google-exitapi':'installGoogleExitApiHost',mintegral:'installMintegralHost',tiktok:'installTikTokHost'}[networkTarget.hostKind];
  if(!installer)throw Error('E_NATIVE_UNSUPPORTED_TARGET');
  const base=IS_SOURCE_CHECKOUT
   ?(await (await import('esbuild')).build({entryPoints:[new URL('../../../../packages/test-harness/src/vendor-hosts.ts',import.meta.url).pathname],bundle:true,format:'iife',globalName:'VendorHost',write:false,platform:'browser'})).outputFiles[0].text
   :await readVerifiedHostBundle('vendor-hosts.iife.js');
  script=base+`;VendorHost.${installer}();`;
 }
 hostInitCache.set(key,script);
 return script;
}

export async function settleFrame(targetPage){
 await targetPage.waitForFunction(()=>(globalThis.toraRuntime?.state?.()?.model3d?.texturesPending??0)===0,undefined,{timeout:5000}).catch(()=>{});
 await targetPage.evaluate(async()=>{
  const fontReady=Promise.resolve(globalThis.document.fonts?.ready).catch(()=>{});
  await Promise.race([fontReady,new Promise(resolveTimeout=>globalThis.setTimeout(resolveTimeout,2000))]);
  await new Promise(resolveFrame=>globalThis.requestAnimationFrame(()=>globalThis.requestAnimationFrame(resolveFrame)));
 });
}

function captureBrowserStore(){
 globalThis.__toraQaStoreCalls=[];
 globalThis.open=url=>{globalThis.__toraQaStoreCalls.push(String(url));return null;};
}

async function storeCalls(page,hostKind){
 const entries={
  mraid:['__mraidTest','open'],dapi:['__ironsourceTest','openStoreUrl'],meta:['__metaTest','onCTAClick'],
  'google-exitapi':['__googleTest','exit'],mintegral:['__mintegralTest','install'],tiktok:['__tiktokTest','openAppStore'],
 };
 return page.evaluate(entry=>{
  if(!entry)return globalThis.__toraQaStoreCalls??[];
  const snapshot=globalThis[entry[0]]?.snapshot?.();
  return (Array.isArray(snapshot)?snapshot:snapshot?.calls??[]).filter(call=>call.name===entry[1]);
 },entries[hostKind]??null);
}

async function storeTarget(page,current){
 const ids=(current.events??[]).filter(event=>event.kind==='click'&&current.eventBindings.some(
  binding=>binding.eventId===event.id&&binding.actions.some(action=>action.kind==='store'),
 )).map(event=>event.componentId);
 return page.evaluate(ids=>{
  const canvas=globalThis.document.querySelector('canvas');
  const audit=globalThis.toraRuntime?.auditSceneLayout?.({ids,interactiveIds:ids});
  const target=audit?.interactive?.find(row=>ids.includes(row.id));
  if(!canvas||!target)return null;
  const {bounds}=target,{width,height,scale}=audit.viewport,rect=canvas.getBoundingClientRect();
  const x=rect.left+(rect.width-width*scale)/2+(bounds.left+bounds.right)/2*scale;
  const y=rect.top+(rect.height-height*scale)/2+(bounds.top+bounds.bottom)/2*scale;
  return x>=rect.left&&x<rect.right&&y>=rect.top&&y<rect.bottom?{componentId:target.id,x,y}:null;
 },ids);
}

function lossPlan(current,descriptor,outcome){
 const {win,timeout:loss}=endingScenes(current),phase=detectPhaseOutcomes(current);
 const deadlineName=value=>/deadline|timeout/i.test(value);
 const timerEvents=new Map(current.events.filter(event=>event.kind==='timer').map(event=>[event.id,event.behaviorId]));
 const routes=current.eventBindings.flatMap(binding=>binding.actions
  .filter(action=>action.kind==='changeScene'&&loss.includes(action.sceneId))
  .map(action=>({scene:action.sceneId,timer:timerEvents.get(binding.eventId)})));
 const timers=current.gameplay.filter(behavior=>behavior.kind==='timer');
 const deadline=timers.find(b=>b.id===descriptor?.qa?.deadlineBehaviorId)??
  timers.find(b=>deadlineName(b.id))??
  timers.find(b=>routes.some(route=>deadlineName(route.scene)&&route.timer===b.id))??
  timers.find(b=>b.id===phase.phaseDeadlineBehaviorId)??
  timers.find(b=>routes.some(route=>route.timer===b.id));
 const named=loss.filter(deadlineName);
 const timed=named.length?named:routes.filter(route=>route.timer&&route.timer===deadline?.id).map(route=>route.scene);
 const timeout=timed.length?timed:loss;
 const defeat=loss.filter(id=>!timeout.includes(id));
 const phases=phase.lossPhases.length?phase.lossPhases:['cta'];
 const timedPhases=phases.filter(deadlineName);
 const defeatPhases=timedPhases.length?phases.filter(id=>!deadlineName(id)&&id!=='cta'):[];
 if(outcome==='defeat'&&!defeat.length&&(loss.length||!defeatPhases.length))return null;
 if(!loss.length&&!phase.phaseTimeoutBinding&&!descriptor?.qa?.deadlineBehaviorId)return {reason:'end-card-loss-missing'};
 if(!deadline)return {reason:outcome+'-unreachable'};
 return {
  seconds:deadline.parameters.seconds,scenes:[...win,...loss],
  expectedScenes:outcome==='defeat'?defeat:timeout,
  phase:loss.length?null:descriptor?.qa?.phaseVariable??phase.phaseVariable,phases,
  expectedPhases:outcome==='defeat'?defeatPhases:timedPhases.length?timedPhases:phases,
 };
}

export async function openPlaywrightSession({html,htmlPath,project,primaryComponentId,network,browser:sharedBrowser}){
 const {chromium}=await import('playwright');
 const browser=sharedBrowser??await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:DEFAULT_VIEWPORTS[0]});
 const page=await context.newPage();
 let hostInit;
 const networkTarget=getNetworkTarget(network);
 if(networkTarget&&networkTarget.hostKind!=='browser'){
  hostInit=await getHostInit(networkTarget);
  await page.addInitScript(hostInit);
 }
 if(networkTarget?.hostKind==='google-exitapi'||networkTarget?.hostKind==='tiktok'){
  const scriptUrl=networkTarget.hostKind==='google-exitapi'?'https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js':'https://sf16-muse-va.ibytedtos.com/obj/union-fe-nc-i18n/Playable/sdk/Playable-sdk.js';
  await context.route(scriptUrl,route=>route.fulfill({status:200,contentType:'application/javascript',body:'/* declared vendor host supplied by the QA mock */'}));
 }
 const mockBrowserStore=!networkTarget||networkTarget.hostKind==='browser';
 if(mockBrowserStore)await page.addInitScript(captureBrowserStore);
 const url=htmlPath?pathToFileURL(resolve(htmlPath)).href:undefined;
 const readProject=async targetPage=>project??await targetPage.evaluate(()=>{
  const embedded=globalThis.document.getElementById('project');
  return embedded?JSON.parse(embedded.textContent):null;
 });
 const playEnding=async(targetPage,session)=>{
  const current=await readProject(targetPage);
  if(!current)return {available:false,required:false};
  const {win,timeout}=endingScenes(current),descriptor=qaAdapterForProject(current),phaseInfo=detectPhaseOutcomes(current);
  if(descriptor?.qa?.playToEndCard)return {...await descriptor.qa.playToEndCard(targetPage,current),required:true};
  if(!win.length){
   if(phaseInfo.hasPhaseWin)return {available:false,required:false};
   return {available:false,required:true,reason:'end-card-win-missing'};
  }
  return playToWin(targetPage,current,session,{win,timeout});
 };
 const verifyStore=async targetPage=>{
  const current=await readProject(targetPage);
  const before=await storeCalls(targetPage,networkTarget?.hostKind);
  if(before.length)return {ok:false,reason:'early-store-open'};
  const until=Date.now()+1400;
  let target;
  do{
   target=await storeTarget(targetPage,current);
   if(target)break;
   await targetPage.waitForTimeout(50);
  }while(Date.now()<until);
  if(!target)return {ok:false,reason:'store-cta-missing'};
  await targetPage.mouse.click(target.x,target.y);
  const after=await storeCalls(targetPage,networkTarget?.hostKind);
  const actualUrl=typeof after[0]==='string'?after[0]:after[0]?.args?.[0];
  const ok=after.length===1&&(actualUrl===undefined||actualUrl===current.base.storeUrl);
  return {ok,componentId:target.componentId,...(!ok?{reason:'store-cta-did-not-open'}:{})};
 };
 let closed=false,webglInfo;
 return {
  async setViewport(viewport){await page.setViewportSize(viewport);},
  async load(){
   await page.evaluate(()=>globalThis.toraRuntime?.destroy?.()).catch(()=>{});
   if(url)await page.goto(url,{waitUntil:'load'});else{await page.goto('about:blank');if(hostInit)await page.evaluate(hostInit);await page.setContent(html,{waitUntil:'load'});}
   await page.waitForFunction(()=>globalThis.toraRuntime);
   await settleFrame(page);
  },
  async screenshot(){return page.screenshot({type:'png'});},
  async auditLayout(args){
   return page.evaluate(options=>{
    if(typeof globalThis.toraRuntime?.auditSceneLayout!=='function')return null;
    return globalThis.toraRuntime.auditSceneLayout(options);
   },args);
  },
  async getState(){return page.evaluate(()=>globalThis.toraRuntime?.state?.()??null);},
  async getWebglInfo(){
   if(!project?.components?.some(c=>c.contract==='native.stage3d.v1'))return {renderer:'Canvas2D',softwareWebgl:false};
   webglInfo??=await page.evaluate(()=>{
    let renderer='',softwareWebgl=false;
    try{
     const probe=globalThis.document.createElement('canvas');
     const gl=probe.getContext('webgl2')||probe.getContext('webgl');
     if(gl){
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      renderer=String(ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)||'');
      softwareWebgl=/swiftshader|llvmpipe|software|mesa offscreen|basic render/i.test(renderer);
      gl.getExtension('WEBGL_lose_context')?.loseContext?.();
     }
    }catch{/* WebGL unavailable */}
    return {renderer,softwareWebgl};
   });
   return webglInfo;
  },
  async armResponseMeasurement(){
   await page.evaluate(()=>{
    const canvas=globalThis.document.querySelector('canvas');
    const sample=globalThis.document.createElement('canvas');
    sample.width=sample.height=128;
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    const pixels=()=>{
     ctx.drawImage(canvas,0,0,sample.width,sample.height);
     return ctx.getImageData(0,0,sample.width,sample.height).data;
    };
    const snapshot=()=>{
     const state=globalThis.toraRuntime?.state?.();
     if(!state)return null;
     const observable={...state,feedback:{...state.feedback}};
     // Audio unlock, network startup, tutorial dismissal and a transient pointer
     // ID occur even on a miss. They cannot establish gameplay feedback.
     for(const key of ['time','audio','network','input','model3d','diagnostics'])delete observable[key];
     delete observable.feedback.tutorialHands;
     return JSON.stringify(observable);
    };
    const timing={stateCommitMs:null,frameMs:null,visibleResponseMs:null};
    // Keep GPU readback out of the timed event handler.
    const baseline=pixels();
    let started,before,done;
    // Event Timing is quantized and can include unrelated browser work. Read it
    // after capture as a diagnostic, never as a substitute for a changed frame.
    if(globalThis.PerformanceObserver?.supportedEntryTypes?.includes('event')){
     const observer=new globalThis.PerformanceObserver(list=>{
      const down=list.getEntries().find(entry=>entry.name==='pointerdown'&&Math.abs(entry.startTime-started)<1);
      if(down){globalThis.__toraQaPointerDuration=down.duration;observer.disconnect();}
     });
     observer.observe({type:'event',durationThreshold:16});
    }
    globalThis.__toraQaInputResponse=new Promise(resolve=>{done=resolve;});
    const elapsed=()=>globalThis.performance.now()-started;
    const frame=()=>{
     // Timestamp the rendered sample before the QA-only pixel readback.
     const sampledAt=elapsed();
     if(timing.frameMs===null)timing.frameMs=sampledAt;
     if(pixels().some((value,index)=>value!==baseline[index])){
      timing.visibleResponseMs=sampledAt;
      done(timing);
     }else if(elapsed()<500)globalThis.requestAnimationFrame(frame);
     else done(timing);
    };
    // Compare the two sides of the same trusted event. Autonomous movement
    // between dispatches cannot pass this test. Then inspect a rendered frame.
    const capture=event=>{
     if(!event.isTrusted||timing.stateCommitMs!==null)return;
     if(event.type==='pointerdown')started=event.timeStamp;
     if(started===undefined)return;
     before=snapshot();
    };
    const bubble=event=>{
     if(!event.isTrusted||started===undefined||timing.stateCommitMs!==null)return;
     if(before!==snapshot()){
      timing.stateCommitMs=elapsed();
      globalThis.requestAnimationFrame(frame);
     }else if(event.type==='pointerup')done(timing);
    };
    for(const type of ['pointerdown','pointermove','pointerup']){
     globalThis.document.addEventListener(type,capture,true);
     globalThis.document.addEventListener(type,bubble);
    }
   });
  },
  async readPointerDuration(){return page.evaluate(()=>globalThis.__toraQaPointerDuration);},
  async readResponseMeasurement(){
   return page.evaluate(()=>Promise.race([globalThis.__toraQaInputResponse,new Promise(resolve=>globalThis.setTimeout(()=>resolve(null),750))]));
  },
  async getPrimaryTarget(targetPage=page,activeScene=false){
   return targetPage.evaluate(({authored,preferred,activeScene})=>{
    const embedded=globalThis.document.getElementById('project');
    const current=authored??(embedded?JSON.parse(embedded.textContent):undefined);
    const canvas=globalThis.document.querySelector('canvas');
    if(!current||!canvas)return null;
    const byId=new Map(current.components.map(component=>[component.id,component]));
    const bindings=new Map(current.eventBindings.map(binding=>[binding.eventId,binding]));
    const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
    const clickEvents=current.events.filter(event=>event.kind==='click'&&byId.has(event.componentId));
    const liveState=globalThis.toraRuntime?.state?.()??null;
    const liveAudit=globalThis.toraRuntime?.auditSceneLayout?.()??null;
    const anchor3dByComp=new Map((current.gameplay??[]).filter(behavior=>behavior.kind==='ui-anchor-3d').map(behavior=>[behavior.componentId,behavior.parameters]));
    const liveAnchorByComp=new Map((liveAudit?.anchors3d??[]).map(row=>[row.id,row]));
    const liveInteractiveById=new Map((liveAudit?.interactive??[]).map(row=>[row.id,row]));
    const scene=(activeScene?liveState?.scene:undefined)??current.base.startScene;
    const parameters=component=>({...component.parameters,...liveState?.components?.[component.id]?.parameters});
    const nodeChainVisible=startNode=>{
     for(let node=startNode;node;node=byId.get(node.parentId)){
      const params=parameters(node);
      if(params.visible===false||params.opacity===0)return false;
     }
     return true;
    };
    const eligible=event=>{
     const component=byId.get(event.componentId);
     if(component.sceneId!==scene||component.prototype||parameters(component).enabled===false)return false;
     if(event.kind==='click'&&component.contract==='native.mesh3d.v1'&&!liveState?.physics3d?.pickable?.[component.id])return false;
     for(let node=component;node;node=byId.get(node.parentId)){
      const params=parameters(node);
      if(params.visible===false||params.opacity===0)return false;
      const anchorCfg=anchor3dByComp.get(node.id);
      if(anchorCfg){
       if(anchorCfg.syncVisibility!==false){
        const targetNode=byId.get(anchorCfg.targetId);
        if(!targetNode||!nodeChainVisible(targetNode))return false;
       }
       const liveAnchor=liveAnchorByComp.get(node.id);
       if(liveAnchor&&!liveAnchor.visible)return false;
      }
     }
     return true;
    };
    let candidates=clickEvents.filter(event=>!preferred||event.componentId===preferred).filter(eligible).filter(event=>{
     const component=byId.get(event.componentId);
     if(activeScene&&current.eventBindings.filter(binding=>binding.eventId===event.id).every(
      binding=>binding.actions.every(action=>action.kind==='store'||action.kind==='restart'),
     ))return false;
     return component.contract!=='native.group.v1'||component.parameters?.width>0&&component.parameters?.height>0;
    });
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='match-tile'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id+'.primary',kind:'match-tile',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='aim-launch'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'aim-launch',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='aim-launch-3d'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'aim-launch-3d',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='cube-maze-3d'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'cube-maze-3d',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='orbit-3d'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'orbit-3d',componentId:behavior.componentId})).filter(eligible);
    const liveInstances=globalThis.toraRuntime?.state?.()?.instances??[];
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='lane-runner-3d'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'lane-runner-3d',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='drag'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'drag',componentId:behavior.componentId,parameters:behavior.parameters})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='drag'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'drag',componentId:behavior.componentId,parameters:behavior.parameters,fromInstance:true})).filter(entry=>{const c=byId.get(entry.componentId);return c.sceneId===scene&&c.prototype&&c.parameters?.visible!==false&&liveInstances.some(instance=>instance.prototypeId===c.id);});
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='swipe-input'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'swipe',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='virtual-joystick'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'joystick',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='hold-charge'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'hold',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='draw-stroke'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'draw',componentId:behavior.componentId})).filter(eligible);
    if(!candidates.length&&!preferred)candidates=current.gameplay.filter(behavior=>behavior.kind==='erase-mask'&&byId.has(behavior.componentId)).map(behavior=>({id:behavior.id,kind:'erase',componentId:behavior.componentId})).filter(eligible);
    candidates=candidates.sort((a,b)=>{
     const first=byId.get(a.componentId),second=byId.get(b.componentId);
     const aBinding=bindings.get(a.id),bBinding=bindings.get(b.id),aStore=aBinding?(aBinding.actions??[]).every(action=>['store','restart'].includes(action.kind)):false;
     const bStore=bBinding?(bBinding.actions??[]).every(action=>['store','restart'].includes(action.kind)):false;
     const buttonRank=activeScene?0:Number(second.contract==='native.button.v1')-Number(first.contract==='native.button.v1');
     return Number(aStore)-Number(bStore)||buttonRank||current.components.indexOf(first)-current.components.indexOf(second)||a.id.localeCompare(b.id);
    });
    const matchBehavior=current.gameplay.find(behavior=>behavior.kind==='match-tile'&&behavior.componentId===candidates[0]?.componentId),matchMove=matchBehavior?Object.values(liveState?.match?.boards??{})[0]?.legalMoves?.[0]:null;
    if(matchMove){candidates[0].componentId=matchMove.from;candidates[0].kind='match-tile';}
    // A drag surface may also have a click binding just to start the music.
    // Exercise the actual gesture instead of testing audio unlock as a tap.
    const first=candidates[0];
    if(first?.kind==='click'&&current.eventBindings.filter(binding=>binding.eventId===first.id).every(binding=>binding.actions.every(action=>action.kind==='playAudio'))){
     const drag=current.gameplay.find(behavior=>behavior.componentId===first.componentId&&behavior.kind==='drag');
     if(drag)candidates[0]=drag;
    }
    const component=byId.get(candidates[0]?.componentId);
    if(!component)return null;
    const responsive=new Map(current.gameplay.filter(behavior=>behavior.kind==='responsive-layout').map(behavior=>[behavior.componentId,behavior.parameters]));
    const rect=canvas.getBoundingClientRect(),landscape=responsive.size>0&&rect.width>rect.height;
    const stage={width:landscape?Math.max(current.base.width,current.base.height):current.base.width,height:landscape?Math.min(current.base.width,current.base.height):current.base.height};
    const scale=Math.min(rect.width/stage.width,rect.height/stage.height),offsetX=(rect.width-stage.width*scale)/2,offsetY=(rect.height-stage.height*scale)/2;
    if(candidates[0]?.kind==='aim-launch-3d'){
     const projected=globalThis.toraRuntime?.state?.()?.physics3d?.projected?.[component.id];
     const pt=projected??{x:stage.width*.5,y:stage.height*.62};
     return {componentId:component.id,interaction:'aim-launch',x:rect.left+offsetX+pt.x*scale,y:rect.top+offsetY+pt.y*scale};
    }
    if(candidates[0]?.kind==='lane-runner-3d'){
     const x=rect.left+offsetX+stage.width*.5*scale,y=rect.top+offsetY+stage.height*.68*scale;
     return {componentId:component.id,interaction:'drag-drop',x,y,endX:x+64*scale,endY:y};
    }
    if(component.contract==='native.mesh3d.v1'){
     const pickable=liveState?.physics3d?.pickable?.[component.id];
     if(pickable)return {componentId:component.id,interaction:'click',x:rect.left+offsetX+pickable.x*scale,y:rect.top+offsetY+pickable.y*scale};
    }
    if(candidates[0]?.kind==='cube-maze-3d'){
     const arrows=liveState?.physics3d?.cubeMaze?.[component.id]?.arrows??[];
     const clear=arrows.find(arrow=>!arrow.blocked)??arrows[0];
     if(clear)return {componentId:component.id,interaction:'click',x:rect.left+offsetX+clear.x*scale,y:rect.top+offsetY+clear.y*scale};
    }
    if(candidates[0]?.kind==='orbit-3d'){
     const cx=rect.left+offsetX+stage.width*.5*scale,cy=rect.top+offsetY+stage.height*.5*scale;
     return {componentId:component.id,interaction:'drag-drop',x:cx,y:cy,endX:cx+64*scale,endY:cy-24*scale};
    }
    const local=target=>{
     const authoredTransform=liveState?.components?.[target.id]?.transform??target.transform??[1,0,0,1,0,0],layout=responsive.get(target.id);
     if(!layout||!landscape)return authoredTransform;
     const result=[...authoredTransform];result[4]+=layout.x-authoredTransform[4];result[5]+=layout.y-authoredTransform[5];result[0]*=layout.scaleX;result[1]*=layout.scaleX;result[2]*=layout.scaleY;result[3]*=layout.scaleY;return result;
    };
    const world=target=>target.parentId?multiply(world(byId.get(target.parentId)),local(target)):local(target);
    const matrix=world(component),{width,height}=parameters(component);
    const screen=pt=>({x:rect.left+offsetX+pt.x*scale,y:rect.top+offsetY+pt.y*scale});
    const liveMatches=candidates[0]?.fromInstance?liveInstances.filter(instance=>instance.prototypeId===component.id):[];
    const liveRow=!liveMatches.length?liveInteractiveById.get(component.id):undefined;
    const liveAnchorBounds=!liveMatches.length?liveAnchorByComp.get(component.id)?.overlayBounds:undefined;
    const liveBounds=liveRow?.bounds??liveAnchorBounds;
    const center=liveMatches.length
     ?{x:liveMatches[0].x+width/2,y:liveMatches[0].y+height/2}
     :liveBounds
      ?{x:(liveBounds.left+liveBounds.right)/2,y:(liveBounds.top+liveBounds.bottom)/2}
      :{x:matrix[0]*width/2+matrix[2]*height/2+matrix[4],y:matrix[1]*width/2+matrix[3]*height/2+matrix[5]};
    const kind=candidates[0]?.kind;
    let start=screen(center);
    // Groups have no hit surface. Their midpoint can fall into the empty
    // space between painted children, especially on narrow viewports.
    if(kind==='drag'&&component.contract==='native.group.v1'&&!liveMatches.length){
     let largest=0;
     for(const child of current.components){
      if(child.contract==='native.group.v1'||child.prototype||child.sceneId!==scene)continue;
      let ancestor=byId.get(child.parentId);
      while(ancestor&&ancestor!==component)ancestor=byId.get(ancestor.parentId);
      if(!ancestor||!nodeChainVisible(child))continue;
      const m=world(child),{width:w,height:h}=parameters(child);
      const area=Math.abs(m[0]*m[3]-m[1]*m[2])*w*h;
      if(!(area>largest))continue;
      const pt=screen({x:m[0]*w/2+m[2]*h/2+m[4],y:m[1]*w/2+m[3]*h/2+m[5]});
      if(pt.x<rect.left||pt.x>=rect.right||pt.y<rect.top||pt.y>=rect.bottom)continue;
      start=pt;largest=area;
     }
    }
    if(kind==='match-tile'&&matchMove){
     const destination=byId.get(matchMove.to),matrix=world(destination),{width,height}=parameters(destination),end=screen({x:matrix[0]*width/2+matrix[2]*height/2+matrix[4],y:matrix[1]*width/2+matrix[3]*height/2+matrix[5]});
     return {componentId:component.id,interaction:'drag-drop',...start,endX:end.x,endY:end.y};
    }
    if(kind==='drag'){
     if(liveMatches.length>1&&current.gameplay.some(behavior=>behavior.kind==='drop-zone'&&behavior.componentId===component.id)){
      const end=screen({x:liveMatches[1].x+width/2,y:liveMatches[1].y+height/2});
      return {componentId:component.id,interaction:'drag-drop',...start,endX:end.x,endY:end.y};
     }
     const zones=current.gameplay.filter(behavior=>behavior.kind==='drop-zone'&&byId.has(behavior.componentId)&&behavior.componentId!==component.id).filter(eligible).filter(behavior=>(behavior.parameters.acceptTags?.length??0)===0||behavior.parameters.acceptTags.includes(candidates[0].parameters.tag??''));
     zones.sort((a,b)=>Number(current.gameplay.some(item=>item.kind==='drag'&&item.componentId===b.componentId))-Number(current.gameplay.some(item=>item.kind==='drag'&&item.componentId===a.componentId)));
     const destination=byId.get(zones[0]?.componentId);
     if(destination){
      const m=world(destination),w=destination.parameters.width,h=destination.parameters.height,end=screen({x:m[0]*w/2+m[2]*h/2+m[4],y:m[1]*w/2+m[3]*h/2+m[5]});
      return {componentId:component.id,interaction:'drag-drop',...start,endX:end.x,endY:end.y};
     }
     const axis=candidates[0].parameters?.axis??'both';
     return {componentId:component.id,interaction:'drag-drop',...start,endX:axis==='y'?start.x:start.x+60*scale,endY:axis==='y'?start.y+60*scale:start.y};
    }
    if(kind==='swipe')return {componentId:component.id,interaction:'swipe',...start,endX:start.x+60*scale,endY:start.y};
    if(kind==='joystick')return {componentId:component.id,interaction:'drag-drop',...start,endX:start.x+42*scale,endY:start.y-24*scale};
    if(kind==='hold')return {componentId:component.id,interaction:'hold',...start};
    if(kind==='draw'||kind==='erase'){
     const from=screen({x:matrix[0]*width*.25+matrix[2]*height*.5+matrix[4],y:matrix[1]*width*.25+matrix[3]*height*.5+matrix[5]});
     const to=screen({x:matrix[0]*width*.75+matrix[2]*height*.5+matrix[4],y:matrix[1]*width*.75+matrix[3]*height*.5+matrix[5]});
     return {componentId:component.id,interaction:kind,x:from.x,y:from.y,endX:to.x,endY:to.y};
    }
    return {componentId:component.id,interaction:kind==='aim-launch'?'aim-launch':'click',...start};
   },{authored:project?{base:project.base,components:project.components,gameplay:project.gameplay,events:project.events,eventBindings:project.eventBindings}:null,preferred:activeScene?null:primaryComponentId??null,activeScene});
  },
  async prepareClick(target,targetPage=page){if(target.interaction==='aim-launch')await targetPage.mouse.move(target.x,target.y);},
  async click(target,targetPage=page){
   if(target.interaction==='aim-launch'){await targetPage.mouse.down();await targetPage.mouse.move(target.x-64,target.y+28);await targetPage.mouse.up();}
   else if(target.interaction==='drag-drop'){await targetPage.mouse.move(target.x,target.y);await targetPage.mouse.down();await targetPage.mouse.move(target.endX,target.endY,{steps:3});await targetPage.mouse.up();}
   else if(target.interaction==='swipe'){await targetPage.mouse.move(target.x,target.y);await targetPage.mouse.down();await targetPage.mouse.move(target.endX,target.endY,{steps:3});await targetPage.mouse.up();}
   else if(target.interaction==='hold'){await targetPage.mouse.move(target.x,target.y);await targetPage.mouse.down();await targetPage.waitForTimeout(55);await targetPage.mouse.up();}
   else if(target.interaction==='draw'||target.interaction==='erase'){await targetPage.mouse.move(target.x,target.y);await targetPage.mouse.down();await targetPage.mouse.move(target.endX,target.endY,{steps:3});await targetPage.mouse.up();}
   else await targetPage.mouse.click(target.x,target.y);
  },
  async enterEndCard(){return playEnding(page,this);},
  async verifyStore(){return verifyStore(page);},
  async enterTimeout(outcome='timeout'){
   const current=await readProject(page);
   if(!current)return {available:false,required:false};
   const required=true,descriptor=qaAdapterForProject(current),plan=lossPlan(current,descriptor,outcome);
   if(!plan)return;
   if(plan.reason)return {available:false,required,reason:plan.reason};
   const started=Date.now();
   const timeoutPage=await context.newPage();
   try{
    await timeoutPage.setViewportSize(DEFAULT_VIEWPORTS[1]);
    if(hostInit)await timeoutPage.addInitScript(hostInit);
    else await timeoutPage.addInitScript(captureBrowserStore);
    await timeoutPage.addInitScript(({phase,scenes,phases})=>{
     const original=globalThis.requestAnimationFrame.bind(globalThis);
     let frame,now=0,manual=true;
     globalThis.requestAnimationFrame=callback=>{if(!manual)return original(callback);frame=callback;return 1;};
     globalThis.__pumpTimeout=steps=>{
      const reached=()=>{const state=globalThis.toraRuntime?.state?.();return scenes.includes(state?.scene)||Boolean(phase&&phases.includes(String(state?.variables?.[phase]??'').toLowerCase()));};
      for(let i=0;i<steps&&frame&&!reached();i++){
       const callback=frame;frame=undefined;now+=80;callback(now);
      }
      manual=false;if(frame)original(frame);
      return reached();
     };
    },plan);
    if(url)await timeoutPage.goto(url,{waitUntil:'load'});
    else{await timeoutPage.goto('about:blank');await timeoutPage.setContent(html,{waitUntil:'load'});}
    await timeoutPage.waitForFunction(()=>globalThis.toraRuntime&&typeof globalThis.__pumpTimeout==='function',undefined,{polling:25,timeout:5000});
    if(outcome==='defeat'){
     const target=await this.getPrimaryTarget(timeoutPage,true);
     if(!target){await timeoutPage.close();return {available:false,required};}
     await this.prepareClick(target,timeoutPage);
     await this.click(target,timeoutPage);
    }else if(descriptor?.qa?.prepareTimeout)await descriptor.qa.prepareTimeout(timeoutPage,current);
    else{
     const state=await timeoutPage.evaluate(()=>globalThis.toraRuntime.state());
     if(!state.network?.started)await timeoutPage.mouse.click(1,1);
    }
    // Advance the real runtime on a small canvas, then restore the capture size.
    await timeoutPage.setViewportSize({width:32,height:32});
    const reached=await timeoutPage.evaluate(steps=>globalThis.__pumpTimeout(steps),Math.ceil((plan.seconds+11)/.08));
    const state=await timeoutPage.evaluate(()=>globalThis.toraRuntime?.state?.());
    const progress={...playbackProgress(state,Date.now()-started),accelerated:true};
    const expected=plan.expectedScenes.includes(state?.scene)||Boolean(plan.phase&&plan.expectedPhases.includes(String(state?.variables?.[plan.phase]).toLowerCase()));
    if(!reached||!expected){await timeoutPage.close();return {available:false,required,progress};}
    if(outcome==='timeout'&&descriptor?.qa?.validateTimeout&&!descriptor.qa.validateTimeout(state))throw Error('E_CREATIVE_TIMEOUT_OUTCOME');
    await timeoutPage.setViewportSize(DEFAULT_VIEWPORTS[1]);
    await settleFrame(timeoutPage);
    return {available:true,required,mode:'real-'+outcome,progress,
     async setViewport(vp){await timeoutPage.setViewportSize(vp);await settleFrame(timeoutPage);},
     async screenshot(){return timeoutPage.screenshot({type:'png'});},
     async getState(){return timeoutPage.evaluate(()=>globalThis.toraRuntime?.state?.()??null);},
     async auditLayout(args){return timeoutPage.evaluate(opts=>globalThis.toraRuntime?.auditSceneLayout?.(opts)??null,args);},
     async verifyStore(){return verifyStore(timeoutPage);},
     async close(){await timeoutPage.close();},
    };
   }catch(error){await timeoutPage.close().catch(()=>{});throw error;}
  },
  async enterState(state,stateHook){
   if(typeof stateHook!=='string')throw Error('The Playwright state hook must be a global function name');
   return page.evaluate(async({name,moment})=>{
    const path=name.replace(/^globalThis\./,'').split('.');
    let owner=globalThis;
    for(const key of path)owner=owner?.[key];
    if(typeof owner!=='function')return false;
    const result=await Reflect.apply(owner,undefined,[moment,globalThis.toraRuntime]);
    return result!==false&&result?.available!==false&&result?.supported!==false;
   },{name:stateHook,moment:state});
  },
  ...createMediaCapture({context,browser,networkTarget,hostInit,url,html,playEnding,settleFrame}),
  async close(){if(closed)return;closed=true;await context.close();if(!sharedBrowser)await browser.close();},
 };
}
export async function createSession(adapter,options){
 if(!adapter)return openPlaywrightSession(options);
 if(typeof adapter==='function')return adapter(options);
 if(typeof adapter.createSession==='function')return adapter.createSession(options);
 if(typeof adapter.setViewport==='function')return adapter;
 throw Error('browserAdapter must be a session, factory, or createSession provider');
}
