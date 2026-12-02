import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {canonical} from '../../../../packages/creative-project/src/canonical.ts';
import {validateAssetPolicy} from '../asset-policy.mjs';
import {isAudioMime} from '../media-validate.mjs';
import {assertValue,fieldLimits,record} from '../review-fields.mjs';

const crops=['carrot','corn','tomato'];
const cropId=crop=>'sort.crop.'+crop;
const zoneId=crop=>'sort.crate.'+crop;
const moments=[{id:'opening',label:'Opening'},{id:'first-sort',label:'First sorted crop'},{id:'end-card',label:'End card'},{id:'timeout',label:'Timeout'}];
const check=(value,code)=>{if(!value)throw Error(code);};
const property=(componentId,key,value)=>({kind:'setComponent',componentId,key,value});
const is=(variableId,value)=>({variableId,op:'eq',value});
const active={all:[{variableId:'sort.phase',op:'ne',value:'payoff'},{variableId:'sort.phase',op:'ne',value:'cta'}]};

function audioCue(index,binding){
 const actions=binding?.actions.filter(action=>action.kind==='playAudio')??[];
 if(actions.length!==1)return {unresolved:actions.length?'multiple-cues':'missing-cue'};
 const behavior=index.behavior(actions[0].behaviorId),component=behavior&&index.component(behavior.componentId);
 const assetId=component?.assetSlots[0]?.assetId,asset=assetId&&index.asset(assetId);
 if(behavior?.kind!=='audio'||!component||!isAudioMime(asset?.mime))return {unresolved:'invalid-cue'};
 return {behaviorId:behavior.id,componentId:component.id,assetId,assetHash:asset.hash};
}
function outcome(index,{bindingId,eventKind,eventKey,eventValue,phase}){
 const binding=index.binding(bindingId),event=binding&&index.event(binding.eventId);
 if(!binding||event?.kind!==eventKind||event[eventKey]!==eventValue||!binding.actions.some(action=>action.kind==='set'&&action.variableId==='sort.phase'&&action.value===phase))return {unresolved:'invalid-binding'};
 return {bindingId,eventId:event.id,cue:audioCue(index,binding)};
}
function resolveRoles(index){
 const rules=index.behavior('sort.rules');
 if(rules?.kind!=='drag'||rules.componentId!==cropId('carrot'))return {status:'unsupported',module:null,unresolved:['module']};
 const win=outcome(index,{bindingId:'sort.win',eventKind:'variableChange',eventKey:'variableId',eventValue:'sort.sorted',phase:'payoff'});
 if(!index.binding('sort.win')?.condition?.all?.some(part=>part.variableId==='sort.sorted'&&part.op==='eq'&&part.value===3))win.unresolved??='invalid-condition';
 const loss=outcome(index,{bindingId:'sort.timeout',eventKind:'timer',eventKey:'behaviorId',eventValue:'sort.deadline',phase:'cta'});
 const cta=index.component('sort.cta'),label=index.component('sort.cta.label'),click=index.binding('sort.cta.click'),event=click&&index.event(click.eventId);
 const primaryCta=cta?.contract==='native.button.v1'&&label?.contract==='native.text.v1'&&label.parentId===cta.id&&event?.kind==='click'&&event.componentId===cta.id&&click.actions.some(action=>action.kind==='store')
  ?{componentId:cta.id,labelId:label.id,bindingId:click.id}:{unresolved:'invalid-cta'};
 const panel=index.component('sort.win.panel'),hand=index.behavior('sort.hand'),deadline=index.behavior('sort.deadline');
 const outcomePanel=panel?.contract==='native.rectangle.v1'?{componentId:panel.id}:{unresolved:'missing-panel'};
 const hintTiming=hand?.kind==='tutorial-hand'?{behaviorId:hand.id}:{unresolved:'missing-hint'};
 const payoffTiming=index.binding('sort.win')?.actions.some(action=>action.kind==='changeScene'&&action.sceneId==='scene.win'&&action.delaySeconds>0)?{bindingId:'sort.win'}:{unresolved:'missing-payoff'};
 const timeoutCaption=index.component('sort.timeout.title')?.contract==='native.text.v1'?{componentId:'sort.timeout.title'}:{unresolved:'missing-caption'};
 const roles={winEvent:win,timeoutEvent:loss,primaryCta,outcomePanel,rewardCue:win.cue??{unresolved:win.unresolved??'invalid-cue'},hintTiming,payoffTiming,timeoutCaption};
 const unresolved=Object.entries(roles).filter(([,value])=>value.unresolved).map(([role,value])=>role+':'+value.unresolved);
 if(deadline?.kind!=='timer')unresolved.push('timeoutEvent:missing-deadline');
 return {status:unresolved.length?'unresolved':'resolved',module:'sort-puzzle',version:1,roles,unresolved};
}
function values(project){
 const first=record(project,'eventBindings','sort.drop.carrot'),win=record(project,'eventBindings','sort.win');
 return {
  instruction:record(project,'components','sort.instruction')?.parameters.text,
  'hint-delay':record(project,'gameplay','sort.hand')?.parameters.idleDelaySeconds,
  'reveal-duration':first?.actions.find(action=>action.kind==='moveToComponent')?.seconds,
  message:first?.actions.find(action=>action.kind==='floatingText')?.text,
  text:record(project,'components','sort.cta.label')?.parameters.text,
  'payoff-hold':win?.actions.find(action=>action.kind==='changeScene'&&action.sceneId==='scene.win')?.delaySeconds,
  'timeout-caption':record(project,'components','sort.timeout.title')?.parameters.text,
 };
}
function reviewTargets(project,resolution){
 if(resolution.status!=='resolved')return {module:'sort-puzzle',moments:[],targets:[]};
 const current=values(project);
 if(Object.values(current).some(value=>value===undefined))return {module:'sort-puzzle',moments:[],targets:[]};
 const field=(id,label)=>({id,label,value:current[id],...fieldLimits[id]});
 return {module:'sort-puzzle',moments,targets:[
  {id:'opening',label:'Opening instruction',moment:'opening',componentIds:['sort.instruction',cropId('carrot')],fields:[field('instruction','Instruction'),field('hint-delay','Time before opening hint (s)')]},
  {id:'first-sort',label:'First sorted crop',moment:'first-sort',componentIds:[cropId('carrot'),zoneId('carrot')],fields:[field('reveal-duration','Crate snap duration (s)'),field('message','Reward message')]},
  {id:'cta',label:'Install button',moment:'end-card',componentIds:['sort.cta'],fields:[field('text','Button wording'),field('payoff-hold','Time before the win end card (s)')]},
  {id:'ending',label:'Final payoff',moment:'end-card',componentIds:['sort.win.title','sort.win.detail'],fields:[field('payoff-hold','Time before the win end card (s)')]},
  {id:'timeout-card',label:'Timeout end card',moment:'timeout',componentIds:['sort.timeout.title','sort.timeout.cta'],fields:[field('timeout-caption','Timeout headline')]},
 ],momentRules:{phaseVariable:'sort.phase',progressVariable:'sort.sorted',goal:3,progressMoment:'first-sort'}};
}
function reviewOperations(project,targetId,fields,changes,baseline,resolution){
 if(!changes||typeof changes!=='object'||Array.isArray(changes))throw Error('E_REVIEW_ARGUMENT');
 const keys=Object.keys(changes);
 if(!keys.length||keys.some(key=>!fields.includes(key)))throw Error('E_REVIEW_SCOPE');
 const target=reviewTargets(baseline,resolution).targets.find(item=>item.id===targetId);
 if(!target||keys.some(key=>!target.fields.some(field=>field.id===key)))throw Error('E_REVIEW_SCOPE');
 const expected=globalThis.structuredClone(project),operations=[];
 const component=(id,key,value)=>{const item=record(expected,'components',id);if(!item)throw Error('E_REVIEW_ROLE_UNRESOLVED');item.parameters[key]=value;operations.push({kind:'setParameter',id,key,value});};
 const behavior=(id,key,value)=>{const item=record(expected,'gameplay',id);if(!item)throw Error('E_REVIEW_ROLE_UNRESOLVED');item.parameters[key]=value;operations.push({kind:'putBehavior',behavior:globalThis.structuredClone(item)});};
 const binding=(id,update)=>{const item=record(expected,'eventBindings',id);if(!item)throw Error('E_REVIEW_ROLE_UNRESOLVED');update(item);operations.push({kind:'putBinding',binding:globalThis.structuredClone(item)});};
 for(const field of keys){
  const value=changes[field];assertValue(field,value);
  if(field==='instruction')component('sort.instruction','text',value);
  else if(field==='text')component(resolution.roles.primaryCta.labelId,'text',value);
  else if(field==='timeout-caption')component('sort.timeout.title','text',value);
  else if(field==='hint-delay')behavior('sort.hand','idleDelaySeconds',value);
  else if(field==='reveal-duration')for(const crop of crops)binding('sort.drop.'+crop,item=>{item.actions.find(action=>action.kind==='moveToComponent').seconds=value;});
  else if(field==='message')binding('sort.drop.carrot',item=>{item.actions.find(action=>action.kind==='floatingText').text=value;});
  else if(field==='payoff-hold')binding('sort.win',item=>{item.actions.find(action=>action.kind==='changeScene'&&action.sceneId==='scene.win').delaySeconds=value;});
  else throw Error('E_REVIEW_SCOPE');
 }
 return {operations,expected};
}

function compose(concept,studioAssets){
 const plan=concept.sort,operations=[],assets=[],assetPolicy=[],palette=concept.presentation.palette;
 const add=(id,kind,x,y,width,height,parameters={},extra={})=>operations.push({kind:'createComponent',component:{id,label:id,order:operations.length,contract:'native.'+kind+'.v1',transform:[1,0,0,1,x,y],parameters:{width,height,...parameters},...extra}});
 const behavior=(id,componentId,kind,parameters)=>operations.push({kind:'putBehavior',behavior:{id,componentId,kind,parameters}});
 const bind=(id,event,actions,condition)=>operations.push({kind:'putBinding',binding:{id,event,actions,...(condition?{condition}:{})}});
 const variable=(id,type,initial)=>operations.push({kind:'putVariable',variable:{id,label:id,type,initial}});
 const layout=(id,x,y,scaleX,scaleY=scaleX)=>behavior(id+'.responsive',id,'responsive-layout',{x,y,scaleX,scaleY});
 const image=(id,assetId,x,y,width,height,extra={})=>add(id,'image',x,y,width,height,{fit:'contain',smoothing:false},{assetSlots:[{slotId:'source',assetId}],...extra});
 const assetById=new Map(plan.assets.map(asset=>[asset.id,asset]));
 check(assetById.size===plan.assets.length,'E_CONCEPT_ASSET_DUPLICATE');
 const styleFamily=plan.assets.find(asset=>asset.mime.startsWith('image/'))?.provenance.styleFamily;
 for(const source of plan.assets){
  let receipt;
  if(source.provenance.origin==='studio-original'){
   const original=studioAssets?.get(source.id);check(original&&canonical(original)===canonical(source),'E_ASSET_POLICY_STUDIO_SOURCE');
   check(source.provenance.styleFamily===styleFamily||isAudioMime(source.mime),'E_ASSET_POLICY_STYLE');receipt=source.provenance;
  }else receipt=validateAssetPolicy(source,{role:isAudioMime(source.mime)?'audio':'visual',styleFamily});
  assetPolicy.push({id:source.id,...receipt});
  const bytes=Buffer.from(source.data,'base64');check(bytes.length<=700000,'E_CONCEPT_ASSET_SIZE');
  const rights=source.rights+(receipt.attribution?'\n'+receipt.attribution:'');check(rights.length<=2048,'E_CONCEPT_ASSET_RIGHTS');
  assets.push({id:source.id,mime:source.mime,data:source.data,rights});
  operations.push({kind:'registerAsset',asset:{id:source.id,hash:'sha256:'+createHash('sha256').update(bytes).digest('hex'),mime:source.mime,bytes:bytes.length,rights,provenance:JSON.stringify(receipt)}});
 }
 for(const id of [...Object.values(plan.crops),plan.crate])check(assetById.get(id)?.mime.startsWith('image/'),'E_CONCEPT_VISUAL_REFERENCE');
 for(const id of Object.values(plan.audio))check(isAudioMime(assetById.get(id)?.mime),'E_CONCEPT_AUDIO_REFERENCE');
 check(plan.audio.complete!==plan.audio.loss,'E_CONCEPT_AUDIO_REFERENCE');
 const arc=Object.fromEntries(concept.experience.arc.map(step=>[step.phase,step]));
 const duration=arc['first-seconds'].seconds+arc.agency.seconds+arc.escalation.seconds;
 operations.push({kind:'createScene',scene:{id:'scene.win',label:'Crates full',role:'end-card'}},{kind:'createScene',scene:{id:'scene.timeout',label:'Time is up',role:'end-card'}});
 variable('sort.sorted','number',0);variable('sort.phase','string','playing');variable('sort.time','number',duration);
 add('sort.background','rectangle',0,0,700,700,{fill:palette.background,stroke:palette.background,strokeWidth:0,radius:0});
 add('sort.header','group',0,0,390,112);layout('sort.header',340,4,.86);
 add('sort.title','text',70,22,250,38,{text:concept.presentation.title,fontFamily:'pixel',fontSize:28,color:palette.text,wrap:false,padding:0},{parentId:'sort.header'});
 add('sort.progress','text',70,70,100,28,{text:'{{sort.sorted}} / 3',fontFamily:'pixel',fontSize:20,color:palette.primary,wrap:false,padding:0},{parentId:'sort.header'});
 add('sort.time.track','rectangle',190,78,128,14,{fill:'#6f8f55',stroke:palette.primary,strokeWidth:2,pixelFrame:true,radius:0},{parentId:'sort.header'});
 add('sort.time.fill','rectangle',190,78,128,14,{fill:palette.accent,stroke:palette.accent,strokeWidth:0,radius:0},{parentId:'sort.header'});
 behavior('sort.time.meter','sort.time.fill','value-meter',{variableId:'sort.time',min:0,max:duration,axis:'x',direction:'positive',smoothingSeconds:.12});
 add('sort.board','group',0,122,390,488);layout('sort.board',28,0,.78);
 add('sort.instruction','text',45,0,300,34,{text:concept.experience.instruction,fontFamily:'pixel',fontSize:20,color:palette.text,wrap:false,padding:0},{parentId:'sort.board'});
 const xs=[43,153,263];
 crops.forEach((crop,index)=>{
  const x=xs[index],item=cropId(crop),zone=zoneId(crop);
  add(item,'button',x+6,62,72,72,{fill:'#ffffff00',hoverFill:'#ffffff00',pressedFill:'#ffffff00',disabledFill:'#ffffff00',stroke:'#ffffff00',strokeWidth:0,radius:0},{parentId:'sort.board'});
  image(item+'.image',plan.crops[crop],0,0,72,72,{parentId:item});
  behavior(crop==='carrot'?'sort.rules':item+'.drag',item,'drag',{axis:'both',snapBack:true,snapBackSeconds:.18,bringToFront:true,tag:'crop-'+crop});
  behavior(item+'.press',item,'press-feedback',{scaleDown:.92,springBackSeconds:.16,liftShadow:false});
  behavior(item+'.burst',item,'emitter',{count:18,color:palette.accent,color2:'#f28c45',color3:'#fff0bd',speed:130,lifetime:.65,gravity:90,shape:'pixel-confetti'});
  image(zone,plan.crate,x-6,274,96,96,{parentId:'sort.board'});
  behavior(zone+'.zone',zone,'drop-zone',{acceptTags:['crop-'+crop],snapMode:'center',capacity:1,onOccupied:'reject',radiusPx:0,highlightColor:palette.accent});
  add(zone+'.sign.back','rectangle',x+18,294,48,48,{fill:'#fff0bd',stroke:palette.primary,strokeWidth:3,pixelFrame:true,radius:0},{parentId:'sort.board'});
  image(zone+'.sign',plan.crops[crop],x+22,298,40,40,{parentId:'sort.board'});
  add(zone+'.feedback','group',x+6,210,72,40,{},{parentId:'sort.board'});
  variable('sort.'+crop+'.done','boolean',false);
  bind('sort.input.'+crop,{kind:'dragStart',componentId:item},[{kind:'playAudio',behaviorId:'sort.audio.tap.play'},{kind:'playAudio',behaviorId:'sort.audio.ambient.play'},property('sort.instruction','visible',false)],active);
  bind('sort.drop.'+crop,{kind:'dragDrop',componentId:item,otherId:zone},[
   {kind:'add',variableId:'sort.sorted',value:1},{kind:'set',variableId:'sort.'+crop+'.done',value:true},property('sort.instruction','visible',false),
   {kind:'moveToComponent',componentId:item,targetComponentId:zone,seconds:.18,target:'self'},
   {kind:'playAudio',behaviorId:'sort.audio.match.play'},{kind:'emit',behaviorId:item+'.burst'},
   {kind:'floatingText',text:'SORTED!',componentId:zone+'.feedback',color:palette.primary,fontSize:22,risePx:42,seconds:.75},
   {kind:'screenFlash',color:palette.accent,opacity:.12,seconds:.14},
  ],{all:[...active.all,{variableId:'sort.sorted',op:'lt',value:3},is('sort.'+crop+'.done',false)]});
  bind('sort.reject.'+crop,{kind:'dragReject',componentId:item},[
   {kind:'returnToOrigin',componentId:item,seconds:.18},{kind:'playAudio',behaviorId:'sort.audio.reject.play'},
   {kind:'floatingText',text:'TRY ANOTHER',componentId:item,color:'#fff0bd',fontSize:18,risePx:28,seconds:.6},
   {kind:'screenFlash',color:'#b94a48',opacity:.1,seconds:.14},
  ],active);
 });
 add('sort.director','group',0,0,0,0);behavior('sort.hand','sort.director','tutorial-hand',{targetId:cropId('carrot'),destinationId:zoneId('carrot'),mode:'drag',idleDelaySeconds:plan.firstHintSeconds??.8,hideOnFirstInput:true});
 behavior('sort.clock','sort.director','timer',{seconds:.1,repeat:true});behavior('sort.deadline','sort.director','timer',{seconds:duration,repeat:false});
 bind('sort.clock.tick',{kind:'timer',behaviorId:'sort.clock'},[{kind:'add',variableId:'sort.time',value:-.1}],{all:[...active.all,{variableId:'sort.time',op:'gt',value:0}]});
 for(const [cue,assetId] of Object.entries(plan.audio)){
  const target='sort.audio.'+cue;add(target,'group',0,0,0,0,{},{assetSlots:[{slotId:'source',assetId}]});
  const role={complete:'win',loss:'loss',reject:'reject',ambient:'ambient'}[cue];
  behavior(target+'.play',target,'audio',{loop:cue==='ambient',volume:{ambient:.07,tap:.12,match:.25,reject:.16,complete:.42,loss:.32}[cue]??.2,frequency:660,seconds:.2,bus:cue==='ambient'?'music':['complete','loss'].includes(cue)?'stinger':'sfx',allowSynthFallback:false,...(cue==='match'?{pitchVariableId:'sort.sorted',pitchStep:1.5}:{}),...(role?{role}:{})});
 }
 const sound=cue=>({kind:'playAudio',behaviorId:'sort.audio.'+cue+'.play'});
 behavior('sort.payoff.confetti','sort.background','emitter',{shape:'pixel-confetti',coverage:'screen',count:64,color:palette.accent,color2:'#f28c45',color3:'#7aa54f',speed:170,lifetime:1.5,gravity:100,spread:360});
 bind('sort.win',{kind:'variableChange',variableId:'sort.sorted'},[
  {kind:'set',variableId:'sort.phase',value:'payoff'},sound('complete'),{kind:'emit',behaviorId:'sort.payoff.confetti'},
  {kind:'screenFlash',color:palette.accent,opacity:.2,seconds:.22},{kind:'changeScene',sceneId:'scene.win',delaySeconds:arc.payoff.seconds},
 ],{all:[is('sort.sorted',3),{variableId:'sort.phase',op:'ne',value:'cta'}]});
 bind('sort.timeout',{kind:'timer',behaviorId:'sort.deadline'},[{kind:'set',variableId:'sort.phase',value:'cta'},sound('loss'),{kind:'changeScene',sceneId:'scene.timeout'}],active);
 function outcomeScene(prefix,sceneId,won){
  add(prefix+'.background','rectangle',0,0,700,700,{fill:won?palette.background:'#94ad72',stroke:palette.background,strokeWidth:0,radius:0},{sceneId});
  add(prefix+'.title.layout','group',0,64,390,100,{},{sceneId});layout(prefix+'.title.layout',355,18,.82);
  add(prefix+'.title','text',55,0,280,48,{text:won?concept.presentation.rewardCopy:'TIME IS UP!',fontFamily:'pixel',fontSize:32,color:palette.text,wrap:false,padding:0},{sceneId,parentId:prefix+'.title.layout'});
  add(prefix+'.detail','text',45,52,300,28,{text:won?'EVERY CROP HOME':'SORT 3 TO WIN',fontFamily:'pixel',fontSize:17,color:palette.primary,wrap:false,padding:0},{sceneId,parentId:prefix+'.title.layout'});
  add(prefix+'.hero','group',0,190,390,190,{},{sceneId});layout(prefix+'.hero',28,78,.82);
  add(prefix+'.hero.motion','group',0,0,390,190,{},{sceneId,parentId:prefix+'.hero'});
  crops.forEach((crop,index)=>{
   const x=55+index*110;
   image(prefix+'.hero.crate.'+crop,plan.crate,x,58,80,80,{sceneId,parentId:prefix+'.hero.motion'});
   image(prefix+'.hero.crop.'+crop,plan.crops[crop],x+12,won?18:28+index*8,56,56,{sceneId,parentId:prefix+'.hero.motion'});
  });
  behavior(prefix+'.hero.bob',prefix+'.hero.motion','animation',{property:'y',from:-5,to:5,seconds:1.1,loop:true,easing:'ease-in-out'});
  add(prefix+'.panel.layout','group',0,426,390,186,{},{sceneId});layout(prefix+'.panel.layout',355,190,.86);
  add(prefix+'.panel','rectangle',30,0,330,186,{fill:'#fff0bd',stroke:palette.primary,strokeWidth:4,pixelFrame:true,radius:0},{sceneId,parentId:prefix+'.panel.layout'});
  const ctaId=won?'sort.cta':'sort.timeout.cta',ctaLayoutId=ctaId+'.layout';
  add(ctaLayoutId,'group',0,500,390,86,{},{sceneId});layout(ctaLayoutId,355,254,.86);
  add(ctaId,'button',55,0,280,68,{presentation:'pixel-cta',fill:won?palette.accent:'#f2b84b',hoverFill:'#ffe29a',pressedFill:'#d99235',stroke:palette.primary,strokeWidth:4,pixelFrame:true,radius:0},{sceneId,parentId:ctaLayoutId});
  add(ctaId+'.label','text',0,0,280,68,{text:concept.experience.ctaLabel,fontFamily:'pixel',fontSize:22,color:palette.primary,wrap:false,padding:0},{sceneId,parentId:ctaId});
  behavior(ctaId+'.pulse',ctaId,'animation',{property:'scale',from:1,to:1.035,seconds:.9,loop:true,easing:'ease-in-out'});
  behavior(ctaId+'.press',ctaId,'press-feedback',{scaleDown:.94,springBackSeconds:.16,liftShadow:true});
  bind(won?'sort.cta.click':'sort.timeout.cta.click',{kind:'click',componentId:ctaId},[{kind:'store'}]);
 }
 outcomeScene('sort.win','scene.win',true);outcomeScene('sort.timeout','scene.timeout',false);
 behavior('sort.win.confetti','sort.win.background','emitter',{shape:'pixel-confetti',coverage:'screen',count:96,color:palette.accent,color2:'#f28c45',color3:'#7aa54f',speed:180,lifetime:2.2,gravity:80,spread:360});
 bind('sort.win.enter',{kind:'sceneEnter',sceneId:'scene.win'},[{kind:'emit',behaviorId:'sort.win.confetti'}]);
 operations.push({kind:'setStore',url:concept.product.storeUrl});
 check(operations.length<=256,'E_CONCEPT_OPERATION_LIMIT');
 const effects={
  'sort-rule':['sort.rules','sort.drop.carrot','sort.drop.corn','sort.drop.tomato'],
  'world-transformation':['sort.win','sort.win.hero.motion','sort.win.confetti'],
  recovery:['sort.reject.carrot','sort.hand'],continuity:['sort.cta','sort.cta.click','sort.timeout.cta'],
 };
 return {operations,assets,assetPolicy,requirements:concept.requirements.map(requirement=>({...requirement,records:effects[requirement.effect]}))};
}

async function dragPoints(page,from,to){
 return page.evaluate(({from,to})=>{
  const runtime=globalThis.toraRuntime,canvas=globalThis.document.querySelector('canvas');
  if(!runtime||!canvas)return null;
  const audit=runtime.auditSceneLayout({ids:[from,to],interactiveIds:[from,to],minTouchPx:1}),rect=canvas.getBoundingClientRect(),stage=audit.viewport,scale=stage.scale;
  const point=id=>{const row=audit.interactive.find(item=>item.id===id);if(!row)return null;const b=row.bounds;return {x:rect.left+(rect.width-stage.width*scale)/2+(b.left+b.right)/2*scale,y:rect.top+(rect.height-stage.height*scale)/2+(b.top+b.bottom)/2*scale};};
  return {from:point(from),to:point(to)};
 },{from,to});
}
async function realDrag(page,from,to){
 const points=await dragPoints(page,from,to);if(!points?.from||!points?.to)throw Error('E_SORT_QA_TARGET');
 await page.mouse.move(points.from.x,points.from.y);await page.mouse.down();await page.mouse.move(points.to.x,points.to.y,{steps:8});await page.mouse.up();
}
async function playToEndCard(page){
 for(const [index,crop] of crops.entries()){
  const phase=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.variables?.['sort.phase']);
  if(phase==='payoff')break;
  await realDrag(page,cropId(crop),zoneId(crop));
  await page.waitForFunction(value=>globalThis.toraRuntime?.state?.()?.variables?.['sort.sorted']>=value,index+1,{timeout:2500});
 }
 try{await page.waitForFunction(()=>globalThis.toraRuntime?.state?.()?.scene==='scene.win',undefined,{timeout:6000});}catch{return {available:false};}
 return {available:true,mode:'real-play'};
}
async function prepareTimeout(page){
 await realDrag(page,cropId('carrot'),zoneId('corn'));
 const sorted=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.variables?.['sort.sorted']);
 if(sorted!==0)throw Error('E_SORT_TIMEOUT_INPUT');
}
function validateTimeout(state){
 return state?.scene==='scene.timeout'&&state.variables?.['sort.phase']==='cta'&&state.variables['sort.sorted']<3;
}

export function variantPreset(id){
 const overlay={id,label:id,preset:id};
 if(id==='shorter-hook')return {...overlay,texts:{'sort.instruction':{text:'SORT THE CROPS'}}};
 if(id==='easier-win')return {...overlay,variables:{'sort.time':30},behaviors:{'sort.deadline':{seconds:30},'sort.time.meter':{max:30}}};
 if(id==='high-contrast-cta')return {...overlay,colors:Object.fromEntries(['sort.cta','sort.timeout.cta'].map(componentId=>[componentId,{fill:'#ffd23f',hoverFill:'#ffe784',pressedFill:'#d99a2b',stroke:'#3c2933'}]))};
 if(id==='custom')return overlay;
 throw Error('E_VARIANT_PRESET');
}

export const sortPuzzleModule=Object.freeze({
 id:'sort-puzzle',version:1,supportsIntake:true,supportsLandscapeReview:true,
 matches:index=>Boolean(index.behavior('sort.rules')),
 resolveRoles,reviewTargets,reviewOperations,compose,variantPreset,canTransferOutcomeCue:()=>false,
 timingFields:()=>({
  'hint-delay':{target:'opening',targets:['opening'],moment:'opening',label:'opening hint delay'},
  'reveal-duration':{target:'first-sort',targets:['first-sort'],moment:'first-sort',label:'crate snap duration'},
  'payoff-hold':{target:'ending',targets:['ending','cta'],moment:'end-card',label:'payoff hold'},
 }),
 intake:{
  validateMedia(assets,concept){
   const images=new Set(assets.filter(asset=>asset.mime.startsWith('image/')).map(asset=>asset.hash));
   if(images.size<4||!assets.some(asset=>isAudioMime(asset.mime)))throw Error('E_INTAKE_SORT_MEDIA');
   if(concept){
    const sprites=[...Object.values(concept.sort.crops),concept.sort.crate].map(id=>assets.find(asset=>asset.id===id));
    if(sprites.some(asset=>!asset?.mime.startsWith('image/'))||new Set(sprites.map(asset=>asset.hash)).size!==4)throw Error('E_INTAKE_SORT_MEDIA');
   }
  },
  validateConcept(concept){
   const audio=concept?.sort?.audio,keys=Object.keys(concept?.sort??{}).sort();
   if(concept?.experience?.mechanic!=='sort-puzzle'||!concept.sort||keys.some(key=>!['assets','audio','crate','crops','firstHintSeconds'].includes(key))||
    !['audio','crate','crops'].every(key=>keys.includes(key))||JSON.stringify(Object.keys(concept.sort.crops??{}).sort())!==JSON.stringify([...crops].sort())||
    JSON.stringify(Object.keys(audio??{}).sort())!==JSON.stringify(['ambient','complete','loss','match','reject','tap']))throw Error('E_INTAKE_ARGUMENT');
   return [...Object.values(concept.sort.crops),concept.sort.crate,...Object.values(audio)];
  },
  hydrateConcept(concept,assets){return {...concept,sort:{...concept.sort,assets}};},
 },
 qa:{phaseVariable:'sort.phase',progressVariable:'sort.sorted',goalValue:3,deadlineBehaviorId:'sort.deadline',playToEndCard,prepareTimeout,validateTimeout},
});
