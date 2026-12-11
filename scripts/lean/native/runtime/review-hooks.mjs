export function canApplyVariantInPlace(project,nextProject){
 const same=key=>JSON.stringify(project[key])===JSON.stringify(nextProject[key]);
 if(!nextProject||!['scenes','variables','gameplay','events','tombstones'].every(same))return false;
 if(!Array.isArray(nextProject.assets)||project.assets.length!==nextProject.assets.length)return false;
 for(let index=0;index<project.assets.length;index++){
  const current=project.assets[index],next=nextProject.assets[index];
  if(current.id!==next.id||current.hash!==next.hash||current.mime!==next.mime||current.bytes!==next.bytes)return false;
 }
 const base={...project.base};delete base.storeUrl;const nextBase={...nextProject.base};delete nextBase.storeUrl;
 if(JSON.stringify(base)!==JSON.stringify(nextBase)||project.creativeBrief.goal!==nextProject.creativeBrief.goal||project.components.length!==nextProject.components.length||project.eventBindings.length!==nextProject.eventBindings.length)return false;
 const textFields=new Set(['text','color','fontSize','fontFamily','fontWeight','align','direction','wrap','autoFit','minFontSize','padding','lineHeight','pixelPanel','panelFill','panelStroke']),paintFields=new Set(['fill','stroke','hoverFill','pressedFill','skyColor','tintColor']);
 for(let index=0;index<project.components.length;index++){
  const current=project.components[index],next=nextProject.components[index],allowed=current.contract==='native.text.v1'?textFields:paintFields;
  if(current.id!==next.id||JSON.stringify({...current,parameters:undefined})!==JSON.stringify({...next,parameters:undefined}))return false;
  const keys=new Set([...Object.keys(current.parameters),...Object.keys(next.parameters)]);
  for(const key of keys)if(!allowed.has(key)&&JSON.stringify(current.parameters[key])!==JSON.stringify(next.parameters[key]))return false;
 }
 for(let index=0;index<project.eventBindings.length;index++){
  const current=project.eventBindings[index],next=nextProject.eventBindings[index];
  if(current.id!==next.id||current.eventId!==next.eventId||JSON.stringify(current.condition)!==JSON.stringify(next.condition)||current.actions.length!==next.actions.length)return false;
  for(let actionIndex=0;actionIndex<current.actions.length;actionIndex++){
   const action=current.actions[actionIndex],changed=next.actions[actionIndex],copy={...action},nextCopy={...changed};
   if(action.kind==='setComponent'&&action.key==='text'){delete copy.value;delete nextCopy.value;}
   else if(action.kind==='floatingText'){delete copy.text;delete nextCopy.text;}
   if(JSON.stringify(copy)!==JSON.stringify(nextCopy))return false;
  }
 }
 return true;
}

export function applyVariantPreview(project,nextProject,byId,reset,render){
 if(!canApplyVariantInPlace(project,nextProject))throw Error('E_NATIVE_VARIANT_REMOUNT');
 project.creativeBrief.language=nextProject.creativeBrief.language;project.base.storeUrl=nextProject.base.storeUrl;
 for(const next of nextProject.components)byId.get(next.id).parameters=globalThis.structuredClone(next.parameters);
 project.eventBindings=globalThis.structuredClone(nextProject.eventBindings);reset();render();return true;
}

export function createReviewTools(host){
 const {project,byId,matchBoards,audioEngine,overrides,body3dState,physicsState,behaviorOn,targetsFor,props,point,world,emit,process,tick,reset,render,cancelAim,cancelDrag,cancelInput,viewport,canvas,geometry,hit,locate,ancestors,reviewStoreCalls}=host;
 const state={
  get reviewStop(){return host.getReviewStop();},set reviewStop(value){host.setReviewStop(value);},
  get reviewTick(){return host.getReviewTick();},set reviewTick(value){host.setReviewTick(value);},
  get paused(){return host.getPaused();},set paused(value){host.setPaused(value);},
  get acc(){return host.getAcc();},set acc(value){host.setAcc(value);},
  get last(){return host.getLast();},set last(value){host.setLast(value);},
  get scene(){return host.getScene();},set scene(value){host.setScene(value);},
  get aiming(){return host.getAiming();},set aiming(value){host.setAiming(value);},
  get matchGesture(){return host.getMatchGesture();},set matchGesture(value){host.setMatchGesture(value);},
  get frameEvents(){return host.getFrameEvents();},set frameEvents(value){host.setFrameEvents(value);},
  get frameActions(){return host.getFrameActions();},set frameActions(value){host.setFrameActions(value);},
  get halted(){return host.getHalted();},set halted(value){host.setHalted(value);},
 };
 return {
  freezeReview(){
   state.paused=true;state.reviewStop=undefined;state.reviewTick=undefined;state.acc=0;state.last=0;cancelAim();cancelDrag();state.matchGesture=undefined;void audioEngine.context?.suspend().catch(()=>{});render();
  },
  seekReview(moment,{motion=false,trustedEvent}={}){
   state.paused=true;state.reviewStop=undefined;state.reviewTick=undefined;reset();
   const board=matchBoards.get('harvest.board');
   const audition=motion&&trustedEvent instanceof globalThis.Event&&trustedEvent.isTrusted;
   const step=()=>{
    const context=audioEngine.context;
    audioEngine.context=undefined;
    try{state.frameEvents=state.frameActions=0;state.halted=false;tick(1/60);process();}finally{audioEngine.context=context;}
   };
   const play=()=>{
    if(audition){
     try{
      const Audio=globalThis.AudioContext??globalThis.webkitAudioContext;
      if(Audio)audioEngine.context??=new Audio();
      void audioEngine.unlock();
     }catch{/* The review can still play when audio is unavailable. */}
    }
    state.acc=0;state.last=0;state.paused=false;render();
   };
   if(byId.has('salvage.ship')&&Object.hasOwn(host.getVariables(),'salvage.phase')){
    if(!['opening','first-catch','end-card','timeout'].includes(moment))throw Error('Review moment unavailable');
    const ship=byId.get('salvage.ship');
    const align=visible=>{
     const core=host.getInstances().filter(instance=>instance.prototypeId.startsWith('salvage.core')).sort((a,b)=>b.transform[5]-a.transform[5])[0];
     const previous=overrides.get(ship.id),matrix=[...(previous?.transform??ship.transform)];
     matrix[4]=visible&&core?Math.max(20,Math.min(306,core.transform[4]-8)):20;
     overrides.set(ship.id,{...previous,transform:matrix,parameters:{...previous?.parameters,visible}});
    };
    let salvageCtaAt,caughtAt;
    const salvageCtaSettled=()=>{
     if(host.getVariables()['salvage.phase']!=='cta')return false;
     salvageCtaAt??=host.getTime();return host.getTime()-salvageCtaAt>=.65;
    };
    if(moment==='opening'){
     if(motion){state.reviewStop=()=>host.getTime()>=4;play();return;}
     render();return;
    }
    if(moment==='timeout'){
     const deadline=project.gameplay.find(behavior=>behavior.id==='salvage.deadline')?.parameters.seconds;
     if(!Number.isFinite(deadline))throw Error('Timeout replay unavailable');
     align(false);
     if(motion){
      while(host.getTime()<deadline-.25&&host.getVariables()['salvage.phase']!=='cta'){align(false);step();}
      if(host.getVariables()['salvage.phase']==='cta')throw Error('Timeout replay unavailable');
      state.reviewTick=()=>{if(host.getVariables()['salvage.phase']!=='cta')align(false);};
      state.reviewStop=()=>salvageCtaSettled()||host.getTime()>=deadline+1;play();return;
     }
     for(let n=0;host.getVariables()['salvage.phase']!=='cta'&&n<3600;n++){align(false);step();}
     if(host.getVariables()['salvage.phase']!=='cta')throw Error('Timeout card unavailable');
     render();return;
    }
    const target=moment==='first-catch'?1:3;
    if(motion){
     for(let n=0;host.getVariables()['salvage.catches']<target-1&&n<3600;n++){align(true);step();}
     if(host.getVariables()['salvage.catches']!==target-1)throw Error('Review replay unavailable');
     state.reviewTick=()=>{if(host.getVariables()['salvage.catches']<target)align(true);};
     state.reviewStop=()=>{
      if(target===1&&host.getVariables()['salvage.catches']>=1){caughtAt??=host.getTime();return host.getTime()-caughtAt>=1;}
      return target===3&&salvageCtaSettled()||host.getTime()>=20;
     };
     play();return;
    }
    for(let n=0;host.getVariables()['salvage.catches']<target&&n<3600;n++){align(true);step();}
    if(host.getVariables()['salvage.catches']!==target)throw Error('Review catch unavailable');
    if(target===1)for(let n=0;n<84;n++)step();
    else{
     for(let n=0;host.getVariables()['salvage.phase']!=='cta'&&n<300;n++)step();
     if(host.getVariables()['salvage.phase']!=='cta')throw Error('End card unavailable');
    }
    render();return;
   }
   if(!board){
    if(!['opening','first-input','end-card','timeout'].includes(moment))throw Error('Review moment unavailable');
    if(moment==='opening'){if(motion){state.reviewStop=()=>host.getTime()>=4;play();}else render();return;}
    const aim=project.gameplay.find(behavior=>behavior.kind==='aim-launch'&&byId.get(behavior.componentId).sceneId===state.scene);
    /* 3d:start */
    const aim3dReview=project.gameplay.find(behavior=>behavior.kind==='aim-launch-3d'&&byId.get(behavior.componentId).sceneId===state.scene);
    /* 3d:end */
    const primary=project.events.find(event=>event.kind==='click'&&byId.get(event.componentId)?.sceneId===state.scene&&project.eventBindings.some(binding=>binding.eventId===event.id));
    const firstInput=()=>{
     /* 3d:start */
     if(aim3dReview){
      const source=byId.get(aim3dReview.componentId),phys=behaviorOn('physics-3d',source.id),body=body3dState(source,phys),zone=project.gameplay.find(b=>b.kind==='capture-zone-3d'&&byId.get(b.componentId).sceneId===state.scene);
      let vx=0,vz=-aim3dReview.parameters.maxSpeed*.45;
      if(zone){const zc=byId.get(zone.componentId),zp=props(zc),dx=(zp.x??0)-body.x,dz=(zp.z??0)-body.z,len=Math.hypot(dx,dz)||1;vx=dx/len*aim3dReview.parameters.maxSpeed*.55;vz=dz/len*aim3dReview.parameters.maxSpeed*.55;}
      body.vx=vx;body.vy=0;body.vz=vz;body.atRest=false;body.restElapsed=0;body.movingTime=0;body.lastSafe={x:body.x,y:body.y,z:body.z};emit({kind:'launch',componentId:source.id});
      process();return;
     }
     /* 3d:end */
     if(aim){
      const source=byId.get(aim.componentId),target=targetsFor(source)[0],body=physicsState(target,behaviorOn('physics-body',source.id)),zone=project.gameplay.find(b=>b.kind==='capture-zone'&&byId.get(b.componentId).sceneId===state.scene);
      let vx=aim.parameters.maxSpeed*.45,vy=0;
      if(zone){const zc=byId.get(zone.componentId),center=point(world(zc),props(zc).width/2,props(zc).height/2),dx=center.x-body.x,dy=center.y-body.y,length=Math.hypot(dx,dy)||1;vx=dx/length*aim.parameters.maxSpeed*.45;vy=dy/length*aim.parameters.maxSpeed*.45;}
      body.vx=vx;body.vy=vy;body.atRest=false;body.restElapsed=0;emit({kind:'launch',componentId:source.id,instanceId:target.instanceId});
     }else if(primary)emit({kind:'click',componentId:primary.componentId,targetId:primary.componentId});
     else throw Error('Review primary input unavailable');
     process();
    };
    if(moment==='first-input'){firstInput();if(motion){state.reviewStop=()=>host.getTime()>=2;play();}else{for(let n=0;n<60;n++)step();render();}return;}
    if(moment==='end-card')firstInput();
    const deadline=moment==='timeout'?Math.min(60,Math.max(1,project.gameplay.find(b=>b.kind==='timer')?.parameters.seconds??10)):60;
    const endScene=()=>project.scenes.find(item=>item.id===state.scene)?.role==='end-card';
    const preferredEnd=()=>moment==='timeout'
     ?(project.scenes.find(item=>item.role==='end-card'&&/fail|loss|timeout/i.test(item.id))??project.scenes.find(item=>item.role==='end-card'))
     :(project.scenes.find(item=>item.role==='end-card'&&!/fail|loss|timeout/i.test(item.id))??project.scenes.find(item=>item.role==='end-card'));
    if(motion){
     state.reviewStop=()=>endScene()&&host.getTime()>=1||host.getTime()>=deadline+1;play();return;
    }
    for(let n=0;n<deadline*60&&!endScene();n++)step();
    if(!endScene()||(moment==='timeout'&&!/fail|loss|timeout/i.test(state.scene))||(moment==='end-card'&&/fail|loss|timeout/i.test(state.scene))){
     const fallback=preferredEnd();if(!fallback)throw Error('End card unavailable');state.scene=fallback.id;state.aiming=undefined;cancelInput();emit({kind:'sceneEnter',sceneId:state.scene});process();
    }
    for(let n=0;n<45;n++)step();render();return;
   }
   let ctaAt;
   const ctaRevealSettled=()=>{
    if(host.getVariables()['harvest.phase']!=='cta')return false;
    ctaAt??=host.getTime();
    return host.getTime()-ctaAt>=.65;
   };
   if(moment==='opening'&&motion){
    state.reviewStop=()=>host.getTime()>=7;
    state.acc=0;state.last=0;state.paused=false;
   }
   if(moment==='timeout'){
    if(!board)throw Error('Review moment unavailable');
    if(motion){
     const deadline=project.gameplay.find(behavior=>behavior.id==='harvest.deadline')?.parameters.seconds;
     if(!Number.isFinite(deadline))throw Error('Timeout replay unavailable');
     while(host.getTime()<deadline-.25&&host.getVariables()['harvest.phase']!=='cta')step();
     if(host.getVariables()['harvest.phase']==='cta')throw Error('Timeout replay unavailable');
     state.reviewStop=()=>ctaRevealSettled()||host.getTime()>=deadline+1;
     play();return;
    }
    for(let n=0;host.getVariables()['harvest.phase']!=='cta'&&n<3600;n++)step();
    if(host.getVariables()['harvest.phase']!=='cta')throw Error('Timeout card unavailable');
   }else if(moment!=='opening'){
    if(!board||!['first-harvest','end-card'].includes(moment))throw Error('Review moment unavailable');
    const count=moment==='first-harvest'?1:3;
    for(let match=0;match<count;match++){
     const move=board.snapshot().legalMoves[0];
     if(!move||!board.swap(move.from,move.to))throw Error('Review move unavailable');
     if(motion&&match===count-1){
      const until=host.getTime()+(count===1?3:8);
      state.reviewStop=()=>host.getTime()>=until||(count===3&&ctaRevealSettled());
      play();return;
     }
     for(let frames=0;board.snapshot().busy&&frames<240;frames++)step();
     if(board.snapshot().busy)throw Error('Review replay did not settle');
    }
    if(count===1){for(let n=0;n<84;n++)step();}
    else{
     for(let n=0;host.getVariables()['harvest.phase']!=='cta'&&n<300;n++)step();
     if(host.getVariables()['harvest.phase']!=='cta')throw Error('End card unavailable');
    }
   }
   render();
  },
  storeInvocations(){return [...reviewStoreCalls];},
  canApplyVariantInPlace(nextProject){return canApplyVariantInPlace(project,nextProject);},
  applyVariantPreview(nextProject){return applyVariantPreview(project,nextProject,byId,reset,render);},
  pickReview(clientX,clientY){
   const row=hit(locate({clientX,clientY}));
   return row?ancestors(row.c).map(c=>c.prototypeId??c.id):[];
  },
  reviewBounds(ids){
   const stage=viewport(),w=canvas.clientWidth,h=canvas.clientHeight;
   const scale=Math.min(w/stage.width,h/stage.height);
   return host.getPaint().filter(row=>ids.includes(row.c.id)).map(row=>{
    const b=geometry(row.c,row.m);
    return {left:(w-stage.width*scale)/2+b.left*scale,top:(h-stage.height*scale)/2+b.top*scale,width:(b.right-b.left)*scale,height:(b.bottom-b.top)*scale};
   });
  },
 };
}
