import {readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {DEFAULT_VIEWPORTS,INTERACTION_LIMIT_MS,MIN_TOUCH_PX,canonical,stateOrder,delay,hash,normalizeViewport,issue,formatCreativeQaReport,writeCreativeQaReport,projectFromHtml} from './report.mjs';
import {createSession} from './browser-session.mjs';

const MOTION_BEHAVIOR_KINDS=new Set(['emitter','animation','animate-3d','motion','physics-body','physics-3d','camera-follow','path-agent','oscillate','oscillate-3d']);
const layoutBlockers=new Set(['stage-overflow','parent-clip-crop','text-overflow','text-clipped','rtl-alignment','text-illegible','touch-target-small','interactive-overlap','sdk-safe-area-collision','panel-off-center','panel-edge-cramped','backdrop-incomplete','panel-content-overlap','duplicate-visible-copy','header-off-center','anchor-3d-target-offscreen','anchor-3d-misaligned','anchor-3d-occluded']);
function meaningfulState(state){
 if(!state||typeof state!=='object')return state;
 const copy={...state};delete copy.time;delete copy.input;
 return copy;
}
function stateChanged(before,after){return JSON.stringify(canonical(meaningfulState(before)))!==JSON.stringify(canonical(meaningfulState(after)));}


function layoutRemediation(kind){
 return ({
  'stage-overflow':'Move or resize the component so its transformed bounds remain inside the stage.',
  'parent-clip-crop':'Resize the child or clipping parent so no visible content is cut off.',
  'text-overflow':'Enable wrapping or auto-fit and enlarge the text container without reducing legibility.',
  'text-clipped':'Increase the text container height or reduce copy so no rendered lines are clipped.',
  'rtl-alignment':'Use right or center alignment for right-to-left copy and verify the rendered direction.',
  'text-illegible':'Increase the effective text size and contrast to a readable phone presentation.',
  'touch-target-small':'Provide at least a 44 by 44 CSS-pixel interactive hit area.',
  'interactive-overlap':'Separate interactive hit areas or change stacking so each target is unambiguous.',
  'sdk-safe-area-collision':'Move the component clear of the network close, mute, timer, and ad-info zones.',
  'panel-off-center':'Align the element horizontally to the center of its enclosing panel across all viewports.',
  'panel-edge-cramped':'Increase inner margin between the element and its enclosing panel borders across all viewports.',
  'backdrop-incomplete':'Size the backdrop image to cover the entire active stage in both portrait and landscape with no visible seam.',
  'panel-content-overlap':'Separate overlapping text, images, or controls so no visible UI content collides.',
  'duplicate-visible-copy':'Hide redundant banners or remove repeated text so the same message never appears twice on screen.',
  'text-clutter-heavy':'Cut narration and tutorial prose; playable ads are an experience, not a tutorial. Keep screens to concise visual cues and short punchy labels.',
  'particle-style-clash':'Match particle shape to the playable art direction (use circle/square for vector art; reserve pixel-confetti for pixel art).',
  'header-off-center':'Align centered banner or instruction text horizontally with the panel directly below it in both portrait and landscape.',
  'anchor-3d-target-offscreen':'Adjust the 3D camera, landscapeCamera settings, or 3D mesh position so every anchored 3D target remains clearly inside all portrait and landscape viewports.',
  'anchor-3d-misaligned':'Keep each anchored 2D UI overlay aligned with its projected 3D target bounds (reduce offsetX/offsetY or enable fitToProjectedBounds).',
  'anchor-3d-occluded':'Reposition the 3D camera, target mesh, or blocking foreground 3D mesh so the anchored target is unobstructed across portrait and landscape viewports.',
 })[kind]??'Repair the reported layout defect and rerun the viewport audit.';
}
function addLayoutReport(audit,viewport,state,blockers,warnings,expectedCopy){
 if(expectedCopy){
  const expected=Array.isArray(expectedCopy)?expectedCopy:expectedCopy.include??[];
  for(const text of expected)if(typeof text!=='string'||!text.trim()||!audit?.texts?.some(row=>row.text.trim()===text.trim()))blockers.push(issue('blocker','localized-copy-missing',null,'Ensure every required localized string is visibly rendered in its intended state.',{viewport,detail:`Required copy was not rendered during ${state}: ${text}`,metrics:{state,expected:text}}));
  for(const text of Array.isArray(expectedCopy)?[]:expectedCopy.exclude??[])if(audit?.texts?.some(row=>row.text.trim()===String(text).trim()))blockers.push(issue('blocker','localized-copy-leaked',null,'Remove stale source-language copy from the localized state.',{viewport,detail:`Excluded copy was rendered during ${state}: ${text}`,metrics:{state,excluded:text}}));
 }
 if(expectedCopy&&(!audit||!Array.isArray(audit.texts)))return;
 if(!audit){
  warnings.push(issue('warning','layout-audit-unavailable',null,'Expose toraRuntime.auditSceneLayout() so clipping, text, hit-area, overlap, and safe-zone checks can run.',{viewport,detail:`No layout audit API was available for ${state}.`}));
  return;
 }
 for(const defect of audit.defects??[]){
  const severity=defect.severity==='blocker'||layoutBlockers.has(defect.kind)?'blocker':'warning';
  const target=severity==='blocker'?blockers:warnings;
  target.push(issue(severity,defect.kind,defect.id??defect.componentId,layoutRemediation(defect.kind),{viewport,detail:defect.detail??`${defect.kind} reported during ${state}.`,metrics:{...(defect.metrics??{}),state,otherId:defect.otherId}}));
 }
 for(const id of audit.missing??[])blockers.push(issue('blocker','layout-component-missing',id,'Ensure the audited component is visible and present in the current scene.',{viewport,detail:`${id} was missing during ${state}.`,metrics:{state}}));
}
async function interact(session,viewport,target,openingState,blockers){
 const renderer=await session.getWebglInfo?.()??{};
 const result={viewport:normalizeViewport(viewport),componentId:target.componentId,within150Ms:false,deltaType:null,maxResponseMs:INTERACTION_LIMIT_MS,...renderer};
 const fail=(kind,detail)=>{
  const remediation=kind==='interaction-zero-delta'?'Provide immediate, visible gameplay feedback for the primary action.':'Keep the trusted input path working and display the response within 150 ms.';
  const metrics={limitMs:INTERACTION_LIMIT_MS,stateCommitMs:result.stateCommitMs,frameMs:result.frameMs,visibleResponseMs:result.visibleResponseMs,...renderer};
  blockers.push(issue('blocker',kind,target.componentId,remediation,{viewport,detail,metrics}));
  result.error=kind;return result;
 };
 const measured=typeof session.readResponseMeasurement==='function';
 const beforeState=openingState??await session.getState(),beforeScreenshot=measured?null:hash(await session.screenshot());
 const animated=!measured&&(hash(await session.screenshot())!==beforeScreenshot||stateChanged(beforeState,await session.getState()));
 await session.prepareClick?.(target);
 await session.armResponseMeasurement?.();
 const started=Date.now();
 try{
  await session.click(target);
  if(measured){
   const timing=await session.readResponseMeasurement();
   const {stateCommitMs,frameMs,visibleResponseMs}=timing??{};
   for(const [key,value]of Object.entries({stateCommitMs,frameMs,visibleResponseMs}))result[key]=Number.isFinite(value)?Math.ceil(value):null;
   if([stateCommitMs,frameMs,visibleResponseMs].some(ms=>ms>INTERACTION_LIMIT_MS))return fail('interaction-timeout','The gameplay change or rendered feedback exceeded 150 ms.');
   if(![stateCommitMs,frameMs,visibleResponseMs].every(ms=>Number.isFinite(ms)&&ms>=0))return fail('interaction-zero-delta','No input-driven state change with a visible frame was observed.');
   result.within150Ms=true;result.deltaType='state';return result;
  }
  // External adapters without in-page probes can supply controlled static
  // screenshots. Spontaneous changes invalidate a screenshot-only result.
  if(Date.now()-started>INTERACTION_LIMIT_MS)return fail('interaction-timeout','The primary pointer action exceeded 150 ms.');
  while(Date.now()-started<=INTERACTION_LIMIT_MS){
   const stateDelta=stateChanged(beforeState,await session.getState());
   if(stateDelta&&result.stateCommitMs===undefined)result.stateCommitMs=Date.now()-started;
   if(!animated&&hash(await session.screenshot())!==beforeScreenshot){
    const elapsed=Date.now()-started;
    if(elapsed>INTERACTION_LIMIT_MS)return fail('interaction-timeout','The first observed response exceeded 150 ms.');
    result.within150Ms=true;result.deltaType=stateDelta?'state':'screenshot';
    result.visibleResponseMs=elapsed;
    return result;
   }
   await delay(16);
  }
  return fail('interaction-zero-delta','No response to the primary action was observed within 150 ms.');
 }catch(error){
  const timedOut=error?.name==='TimeoutError'||error?.code==='ETIMEDOUT'||error?.timedOut===true;
  return fail(timedOut?'interaction-timeout':'interaction-error',error.message);
 }
}

export async function runBrowserQa(options={}){
 const {outputDir,htmlPath,stateHook,browserAdapter,network='standalone',primaryComponentId}=options;
 const wantFilmstrip=options.motionFilmstrip!==false;
 const wantVideo=options.recordVideo===true;
 if(!outputDir)throw Error('A deterministic output directory is required');
 if(!htmlPath&&typeof options.html!=='string'&&typeof options.htmlString!=='string')throw Error('Supply an HTML artifact path or HTML string');
 const html=typeof options.html==='string'?options.html:typeof options.htmlString==='string'?options.htmlString:await readFile(htmlPath,'utf8');
 const project=options.project??projectFromHtml(html),blockers=[],warnings=[],interactions=[],states=[],screenshots=[],storeChecks={},anchors3dChecks=[];
 const compactRect=rect=>rect?{left:Math.round(rect.left*10)/10,top:Math.round(rect.top*10)/10,right:Math.round(rect.right*10)/10,bottom:Math.round(rect.bottom*10)/10}:null;
 const recordAnchors3d=(result,viewport,state)=>{
  if(!Array.isArray(result?.anchors3d)||!result.anchors3d.length)return;
  anchors3dChecks.push({
   viewport:normalizeViewport(viewport),state,
   anchors:result.anchors3d.map(row=>({
    id:row.id,targetId:row.targetId,visible:Boolean(row.visible),
    behindCamera:Boolean(row.behindCamera),offscreen:Boolean(row.offscreen),
    clippedFraction:row.clippedFraction,occluded:Boolean(row.occluded),
    ...(row.occluderId?{occluderId:row.occluderId}:{}),
    targetBounds:compactRect(row.targetBounds),overlayBounds:compactRect(row.overlayBounds),
   })),
  });
 };
 let contactSheets=[],motionFilmstrips=[],video=null;
 const screenshotDir=resolve(outputDir,'screenshots');await mkdir(screenshotDir,{recursive:true});
 const staleCleanup=[
  ...DEFAULT_VIEWPORTS.flatMap(viewport=>stateOrder.map(state=>rm(resolve(screenshotDir,`${viewport.width}x${viewport.height}-${state}.png`),{force:true}))),
  ...stateOrder.map(state=>rm(resolve(screenshotDir,`sheet-${state}.png`),{force:true})),
  rm(resolve(screenshotDir,'contact-sheet.png'),{force:true}),
  rm(resolve(screenshotDir,'filmstrip-interaction.png'),{force:true}),
  rm(resolve(screenshotDir,'filmstrip-end-card.png'),{force:true}),
  ...(wantVideo?[rm(resolve(screenshotDir,'gameplay.webm'),{force:true})]:[]),
 ];
 await Promise.all(staleCleanup);
 const session=await createSession(browserAdapter,{html,htmlPath,project,network,primaryComponentId,stateHook,browser:options.browser});
 let primaryMotionTarget=null;
 const motionViewport=options.motionViewport??DEFAULT_VIEWPORTS[1];
 const capture=async(viewport,state,targetSession=session)=>{
  const bytes=await targetSession.screenshot(),filename=`${viewport.width}x${viewport.height}-${state}.png`;
  await writeFile(resolve(screenshotDir,filename),bytes);
  const entry={viewport:normalizeViewport(viewport),state,path:`screenshots/${filename}`,sha256:hash(bytes)};
  screenshots.push(entry);return entry;
 };
 const audit=async(viewport,state,targetSession=session)=>{
  let result;
  try{
   const sceneId=(await targetSession.getState())?.scene??project?.base?.startScene;
   const components=project?.components??[],byId=new Map(components.map(component=>[component.id,component]));
   const active=new Set(components.filter(component=>{
    if(component.sceneId!==sceneId)return false;
    for(let current=component;current;current=byId.get(current.parentId))if(current.prototype)return false;
    return true;
   }).map(component=>component.id));
   result=await targetSession.auditLayout({ids:[...active],interactiveIds:[...new Set([...(project?.events??[]).filter(event=>event.kind==='click'&&active.has(event.componentId)).map(event=>event.componentId),...(project?.gameplay??[]).filter(behavior=>['aim-launch','drag','swipe-input','hold-charge','virtual-joystick','draw-stroke','erase-mask'].includes(behavior.kind)&&active.has(behavior.componentId)).map(behavior=>behavior.componentId)])],network,minTouchPx:MIN_TOUCH_PX});
  }catch(error){
   blockers.push(issue('blocker','layout-audit-failed',null,'Repair the runtime layout audit so every key state can be inspected.',{viewport,detail:`${state}: ${error.message}`,metrics:{state}}));return;
  }
  addLayoutReport(result,viewport,state,blockers,warnings,options.expectedCopyChecks?.[state]);
  recordAnchors3d(result,viewport,state);
 };
 const checkStore=async(targetSession,state)=>{
  const result=await targetSession.verifyStore();
  storeChecks[state]=result;
  if(result.ok)return;
  blockers.push(issue('blocker',result.reason,result.componentId??null,
   'Make the visible Store CTA open the configured destination through one deliberate tap.',
   {viewport:DEFAULT_VIEWPORTS[1],metrics:{state}}));
 };
 try{
  const useAutoEndCard=!stateHook&&options.autoEndCard!==false&&!browserAdapter&&typeof session.enterEndCard==='function';
  for(const viewport of DEFAULT_VIEWPORTS){
   await session.setViewport(viewport);await session.load();
   await capture(viewport,'opening');states.push({viewport:normalizeViewport(viewport),state:'opening',status:'checked'});await audit(viewport,'opening');
   const openingState=await session.getState(),target=await session.getPrimaryTarget();
   if((openingState?.model3d?.textureErrors??0)>0){
    blockers.push(issue('blocker','model-texture-decode-failed',null,'Re-export or re-optimize the 3D GLB asset with valid PNG/JPEG embedded textures.',{viewport,detail:`${openingState.model3d.textureErrors} embedded GLB texture(s) failed to decode at runtime.`,metrics:{textureErrors:openingState.model3d.textureErrors}}));
   }
   if(!target){
    blockers.push(issue('blocker','primary-interaction-missing',primaryComponentId??null,'Declare a click event on an enabled component in the start scene and bind meaningful feedback to it.',{viewport,detail:'No generic primary target could be derived from project click events.'}));
    states.push({viewport:normalizeViewport(viewport),state:'after-first-input',status:'unavailable',reason:'primary-interaction-missing'});
   }else{
    if(viewport.width===motionViewport.width&&viewport.height===motionViewport.height)primaryMotionTarget=target;
    const interaction=await interact(session,viewport,target,openingState,blockers);
    interactions.push(interaction);
    const settleUntil=Date.now()+1200;
    while(Date.now()<settleUntil){
     const state=await session.getState();
     if(!Object.values(state?.match?.boards??{}).some(board=>board?.busy))break;
     await delay(32);
    }
    states.push({viewport:normalizeViewport(viewport),state:'after-first-input',status:'checked',componentId:target.componentId});
    await capture(viewport,'after-first-input');await audit(viewport,'after-first-input');
    const duration=await session.readPointerDuration?.();
    if(Number.isFinite(duration))interaction.pointerEventDurationMs=duration;
   }
   for(const state of ['end-card','timeout']){
    if(!stateHook){
     if(useAutoEndCard)continue;
     states.push({viewport:normalizeViewport(viewport),state,status:'skipped',reason:'state-hook-not-supplied'});continue;
    }
    await session.load();
    let available;
    try{available=await session.enterState(state,stateHook);}catch(error){
     states.push({viewport:normalizeViewport(viewport),state,status:'failed',reason:'state-hook-error'});
     blockers.push(issue('blocker','state-hook-failed',null,'Repair the supplied generic state hook or declare the state unavailable.',{viewport,detail:`${state}: ${error.message}`,metrics:{state}}));continue;
    }
    if(!available){states.push({viewport:normalizeViewport(viewport),state,status:'unavailable',reason:'state-hook-unsupported'});continue;}
    states.push({viewport:normalizeViewport(viewport),state,status:'checked',mode:'state-hook'});await capture(viewport,state);await audit(viewport,state);
   }
  }
  if(useAutoEndCard){
   await session.setViewport(DEFAULT_VIEWPORTS[1]);await session.load();
   let discovered;
   try{discovered=await session.enterEndCard();}catch(error){
    for(const viewport of DEFAULT_VIEWPORTS){
     states.push({viewport:normalizeViewport(viewport),state:'end-card',status:'failed',reason:'auto-end-card-error'});
     blockers.push(issue('blocker','state-hook-failed',null,'Repair the playable end-card progression or layout.',{viewport,detail:`end-card: ${error.message}`,metrics:{state:'end-card'}}));
    }
    discovered=null;
   }
   if(discovered&&!discovered.available){
    const reason=discovered.reason??(discovered.required?'end-card-unreachable':'end-card-not-declared');
    for(const viewport of DEFAULT_VIEWPORTS)states.push({viewport:normalizeViewport(viewport),state:'end-card',status:'unavailable',reason});
    if(discovered.required)blockers.push(issue('blocker',reason,null,
     reason==='end-card-win-missing'
      ?'Add a win end-card scene (role: "end-card", e.g. scene.win) reachable from gameplay with an artwork showcase, a visible payoff, and a clear Store CTA.'
      :'Make the winning action reach the end card in the packaged playable. Start any reveal delay on the winning action.',
     {viewport:DEFAULT_VIEWPORTS[1],metrics:{state:'end-card',...discovered.progress}}));
   }else if(discovered?.available){
    if(wantFilmstrip&&discovered.mode==='real-play'&&typeof session.captureMotionFilmstrip==='function'){
     try{
      const endStrip=await session.captureMotionFilmstrip({screenshotDir,viewport:motionViewport,kind:'end-card',alreadyInState:true});
      if(endStrip)motionFilmstrips.push(endStrip);
     }catch(error){
      warnings.push(issue('warning','motion-filmstrip-failed',null,'Inspect end-card animation directly in a browser; end-card motion filmstrip capture failed.',{viewport:motionViewport,detail:error?.message??String(error),metrics:{kind:'end-card'}}));
     }
    }
    for(const viewport of DEFAULT_VIEWPORTS){
     await session.setViewport(viewport);
     states.push({viewport:normalizeViewport(viewport),state:'end-card',status:'checked',mode:discovered.mode,...discovered.progress});
     await capture(viewport,'end-card');await audit(viewport,'end-card');
    }
    await session.setViewport(DEFAULT_VIEWPORTS[1]);
    await checkStore(session,'end-card');
   }
   if(typeof session.enterTimeout==='function')for(const state of ['timeout','defeat']){
    let outcome;
    try{outcome=await session.enterTimeout(state);}catch(error){
     for(const viewport of DEFAULT_VIEWPORTS)states.push({viewport:normalizeViewport(viewport),state,status:'failed',reason:'auto-'+state+'-error'});
     blockers.push(issue('blocker','state-hook-failed',null,'Repair the playable loss progression or layout.',{viewport:DEFAULT_VIEWPORTS[1],detail:state+': '+error.message,metrics:{state}}));
     continue;
    }
    if(!outcome)continue;
    if(!outcome.available){
     const reason=outcome.reason??(state+(outcome.required?'-unreachable':'-not-declared'));
     for(const viewport of DEFAULT_VIEWPORTS)states.push({viewport:normalizeViewport(viewport),state,status:'unavailable',reason,...outcome.progress});
     if(outcome.required)blockers.push(issue('blocker',reason,null,
      reason==='end-card-loss-missing'
       ?'Add a loss end card reachable via a deadline or loss condition, with artwork, recovery copy and a clear Store CTA.'
       :state==='defeat'?'Verify the defeat path after a first play action followed by inactivity.':'Make the idle deadline reach its own loss state in the packaged playable.',
      {viewport:DEFAULT_VIEWPORTS[1],metrics:{state,...outcome.progress}}));
     continue;
    }
    try{
     for(const viewport of DEFAULT_VIEWPORTS){
      await outcome.setViewport(viewport);
      states.push({viewport:normalizeViewport(viewport),state,status:'checked',mode:outcome.mode,...outcome.progress});
      await capture(viewport,state,outcome);
      await audit(viewport,state,outcome);
     }
     await outcome.setViewport(DEFAULT_VIEWPORTS[1]);
     await checkStore(outcome,state);
    }finally{await outcome.close();}
   }
  }
  if(wantFilmstrip&&typeof session.captureMotionFilmstrip==='function'){
   try{
    const strip=await session.captureMotionFilmstrip({screenshotDir,viewport:motionViewport,offsetsMs:options.motionTimestampsMs,kind:'interaction',target:primaryMotionTarget});
    if(strip){
     motionFilmstrips.push(strip);
     const hasMotionBehaviors=Boolean(project?.gameplay?.some(b=>MOTION_BEHAVIOR_KINDS.has(b.kind)));
     if(hasMotionBehaviors&&strip.postInputTransitions===0){
      warnings.push(issue('warning','motion-static-after-input',primaryMotionTarget?.componentId??null,'Verify post-input animations, particles, and physics motion play visibly across frames after interaction.',{viewport:motionViewport,detail:'All post-input motion filmstrip frames were byte-identical despite motion/VFX behaviors declared in the project.',metrics:{uniqueFrames:strip.uniqueFrames,changedTransitions:strip.changedTransitions}}));
     }
    }
   }catch(error){
    warnings.push(issue('warning','motion-filmstrip-failed',null,'Inspect animation directly in a browser; interaction motion filmstrip capture failed.',{viewport:motionViewport,detail:error?.message??String(error),metrics:{kind:'interaction'}}));
   }
  }
  if(wantVideo&&typeof session.recordGameplayVideo==='function'){
   try{
    video=await session.recordGameplayVideo({screenshotDir,viewport:motionViewport,target:primaryMotionTarget});
   }catch(error){
    video=null;
    warnings.push(issue('warning','video-capture-failed',null,'Open the exported HTML in a browser or retry recordVideo:true; gameplay WebM recording failed.',{viewport:motionViewport,detail:error?.message??String(error)}));
   }
  }
  if(screenshots.length&&typeof session.composeContactSheets==='function'){
   try{
    contactSheets=await session.composeContactSheets({screenshotDir,screenshots});
   }catch(error){
    contactSheets=[];
    warnings.push(issue('warning','contact-sheet-failed',null,'Inspect individual full-size viewport PNGs directly; triage contact-sheet generation failed.',{detail:error?.message??String(error)}));
   }
  }
 }finally{await session.close?.();}
 for(const state of Object.keys(options.expectedCopyChecks??{}))if(!states.some(row=>row.state===state&&row.status==='checked'))blockers.push(issue('blocker','localized-copy-state-unavailable',null,'Make every state containing localized copy reachable and auditable.',{detail:`Required localized state was not checked: ${state}`,metrics:{state}}));
 const report=formatCreativeQaReport({scope:'browser',blockers,warnings,interactions,states,screenshots,contactSheets,motionFilmstrips,video,checks:{viewports:DEFAULT_VIEWPORTS,browserContexts:wantVideo?2:1,primaryInteraction:'project-click-events',storeCta:storeChecks,interactionLimitMs:INTERACTION_LIMIT_MS,minTouchPx:MIN_TOUCH_PX,stateHook:stateHook?typeof stateHook:'not-supplied',expectedCopyStates:Object.keys(options.expectedCopyChecks??{}),...(anchors3dChecks.length?{anchors3d:anchors3dChecks}:{})}});
 await writeCreativeQaReport(report,outputDir);return report;
}

export const runBrowserAudit=runBrowserQa;
export const browserRunner=runBrowserQa;
