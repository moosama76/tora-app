import {nativeStructural as structural} from '../../../packages/creative-project/src/native-structural.mjs';
import {mesh3dSlots,fontSlots,assetMimes,contracts,behaviors,events,actions,limits,defaults,validateValue} from './contracts.mjs';
import {validateCubeMazePaths} from './cube-maze.mjs';
import {identityMatrix,multiplyMatrix,inverseMatrix,validateMatrix} from '../matrix.mjs';
export const check=(v,code='E_NATIVE_DOCUMENT',detail)=>{if(!v){const error=Error(code);if(detail)error.detail=detail;throw error;}};
export const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
export const identifier=v=>typeof v==='string'&&/^[a-z][a-z0-9_.-]{0,95}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
export function emptyProject({id,name,androidUrl='https://play.google.com/store/apps/details?id=com.example.game'}){check(identifier(id)&&typeof name==='string'&&name.length>0&&name.length<=80,'E_NATIVE_CREATE',{id,reason:'invalid_project_id_or_name'});return validateDocument({schemaVersion:'2.1.0',projectId:id,revisionId:'initial',generationOrigin:'human-authored',creativeBrief:{goal:name,language:'en'},base:{kind:'native-scene',runtimeId:'tora-native',runtimeVersion:'1.0.0',width:390,height:700,startScene:'scene.play',storeUrl:androidUrl},scenes:[{id:'scene.play',label:'Gameplay',role:'interactive'}],components:[],assets:[],gameplay:[],variables:[],events:[],eventBindings:[],tombstones:[]});}
export function component(input){const c=contracts[input.contract];check(c,'E_NATIVE_CONTRACT',{componentId:input?.id,contract:input?.contract,reason:'unknown_contract'});return {label:input.id,sceneId:'scene.play',order:0,transform:identityMatrix(),assetSlots:[],prototype:false,...globalThis.structuredClone(input),parameters:{...defaults(c.properties),...input.parameters}};}
export function graph(p){const byId=new Map(p.components.map(c=>[c.id,c]));for(const c of p.components){const seen=new Set();let a=c;while(a){check(!seen.has(a.id)&&seen.size<64,'E_NATIVE_CYCLE',{componentId:c.id,parentId:a.parentId,reason:'parent_cycle'});seen.add(a.id);a=byId.get(a.parentId);}}const children=id=>p.components.filter(c=>(c.parentId??c.sceneId)===id).sort((a,b)=>a.order-b.order||(a.id<b.id?-1:a.id>b.id?1:0));const world=(id,seen=new Set())=>{check(!seen.has(id)&&seen.size<64,'E_NATIVE_CYCLE',{componentId:id,reason:'parent_cycle'});seen.add(id);const c=byId.get(id);return c?multiplyMatrix(c.parentId?world(c.parentId,seen):identityMatrix(),c.transform):identityMatrix();};const subtree=(id,seen=new Set())=>{check(!seen.has(id)&&seen.size<64,'E_NATIVE_CYCLE',{componentId:id,reason:'parent_cycle'});const next=new Set([...seen,id]);return [id,...children(id).flatMap(c=>subtree(c.id,next))];};return {byId,children,world,subtree};}
function previewVal(v){if(typeof v==='string')return v.length>80?v.slice(0,80)+'…':v;if(v===null||typeof v!=='object')return v;return Array.isArray(v)?`Array(${v.length})`:'Object';}
function properties(spec,values,context={}){
 const allowedKeys=Object.keys(spec);
 check(values&&typeof values==='object'&&!Array.isArray(values),'E_NATIVE_PROPERTY',{...context,reason:'parameters_must_be_object',allowedKeys});
 const unknown=Object.keys(values).find(k=>!Object.hasOwn(spec,k));
 check(!unknown,'E_NATIVE_PROPERTY',{...context,key:unknown,reason:'unknown_property',allowedKeys});
 for(const k of allowedKeys){
  if(!Object.hasOwn(values,k)){
   check(spec[k].optional,'E_NATIVE_PROPERTY',{...context,key:k,reason:'missing_required_property'});
   continue;
  }
  check(validateValue(spec[k],values[k]),'E_NATIVE_PROPERTY',{...context,key:k,value:previewVal(values[k]),expectedType:spec[k].type,reason:'invalid_property_value'});
 }
}
export function references(value){const refs=[];function visit(v){if(!v||typeof v!=='object')return;for(const [k,x]of Object.entries(v)){if(k==='tierPrototypeIds'&&Array.isArray(x))refs.push(...x.filter(id=>typeof id==='string'&&id.length>0));else if(['componentId','otherId','prototypeId','behaviorId','eventId','variableId','sceneId','assetId','boardId','targetId','destinationId','pitchVariableId','networkBehaviorId','powerVariableId','speedMultiplierVariableId','compareVariableId','operandVariableId','targetComponentId','fromComponentId','stageId','followTargetId','dropShadowOf','anchorComponentId','inkVariableId','progressVariableId','followComponentId','angleVariableId','speedVariableId','countVariableId','valueVariableId','vxVariableId','vyVariableId','xVariableId','yVariableId','axisXVariableId','axisYVariableId','magnitudeVariableId','moveComponentId','joystickBehaviorId','aimJoystickBehaviorId','moveXVariableId','moveYVariableId','clearedVariableId','totalVariableId','laneVariableId','targetVariableId','scoreVariableId','highestTierVariableId','occupiedCountVariableId','pairedGateId'].includes(k)&&typeof x==='string'&&x.length>0)refs.push(x);else visit(x);}}visit(value);return refs;}
export function validateDocument(p){
 check(exact(p,['schemaVersion','projectId','revisionId','generationOrigin','creativeBrief','base','scenes','components','assets','variables','gameplay','events','eventBindings','tombstones']));
 check(p.schemaVersion==='2.1.0'&&identifier(p.projectId)&&typeof p.revisionId==='string'&&p.revisionId.length<=128);
 check(p.generationOrigin==='human-authored'&&exact(p.creativeBrief,['goal','language'])&&typeof p.creativeBrief.goal==='string'&&p.creativeBrief.goal.length<=2048&&typeof p.creativeBrief.language==='string'&&p.creativeBrief.language.length<=16&&/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/.test(p.creativeBrief.language));
 let nodes=0;function bounded(v,d){check(++nodes<=limits.nodes&&d<=limits.depth,'E_NATIVE_LIMIT');if(v&&typeof v==='object')for(const x of Object.values(v))bounded(x,d+1);else {check(v!==null&&(typeof v!=='number'||Number.isFinite(v)));if(typeof v==='string')for(const c of v){const code=c.codePointAt(0);check(code<0xd800||code>0xdfff,'E_NATIVE_UNICODE');}}}bounded(p,0);check(new globalThis.TextEncoder().encode(JSON.stringify(p)).length<=limits.documentBytes,'E_NATIVE_LIMIT');
 check(exact(p.base,['kind','runtimeId','runtimeVersion','width','height','startScene','storeUrl'])&&p.base.kind==='native-scene'&&p.base.runtimeId==='tora-native'&&p.base.runtimeVersion==='1.0.0','E_NATIVE_RUNTIME');
 check([p.base.width,p.base.height].every(n=>Number.isFinite(n)&&n>=240&&n<=2048));check(typeof p.base.storeUrl==='string'&&(p.base.storeUrl===''||/^https:\/\/(play\.google\.com\/store\/apps\/details\?id=[a-zA-Z0-9._-]+|apps\.apple\.com\/[a-zA-Z0-9/._?=&-]+)$/.test(p.base.storeUrl)),'E_NATIVE_STORE');
 for(const [key,max]of Object.entries({scenes:16,components:limits.components,assets:256,variables:limits.variables,gameplay:limits.gameplay,events:384,eventBindings:limits.eventBindings,tombstones:4096}))check(Array.isArray(p[key])&&p[key].length<=max,'E_NATIVE_LIMIT');check(p.scenes.length>0&&p.gameplay.length+p.eventBindings.length<=512,'E_NATIVE_LIMIT');check(p.gameplay.filter(b=>b?.kind==='physics-body').length<=limits.physicsBodies&&p.gameplay.filter(b=>b?.kind==='path-agent').length<=limits.pathAgents,'E_NATIVE_LIMIT');
 const ids=new Set();for(const key of ['scenes','components','assets','variables','gameplay','events','eventBindings'])for(const x of p[key]){check(x&&typeof x==='object'&&!Array.isArray(x)&&identifier(x.id)&&!ids.has(x.id),'E_NATIVE_DUPLICATE',{collection:key,recordId:x?.id,reason:identifier(x?.id)?'duplicate_id':'invalid_id'});ids.add(x.id);}check(new Set(p.tombstones).size===p.tombstones.length&&p.tombstones.every(id=>identifier(id)&&!ids.has(id)),'E_NATIVE_TOMBSTONE',{reason:'invalid_or_reused_tombstone'});
 const scenes=new Set(p.scenes.map(s=>s.id)),g=graph(p),vars=new Map(p.variables.map(v=>[v.id,v])),bs=new Map(p.gameplay.map(b=>[b.id,b]));check(scenes.has(p.base.startScene),'E_NATIVE_REFERENCE',{field:'base.startScene',sceneId:p.base.startScene,reason:'missing_start_scene'});
 for(const s of p.scenes)check(exact(s,['id','label','role'])&&typeof s.label==='string'&&s.label.length<=80&&['interactive','end-card'].includes(s.role),'E_NATIVE_DOCUMENT',{sceneId:s.id,reason:'invalid_scene'});
 for(const c of p.components){const ctx={componentId:c.id,contract:c.contract};check(exact(c,['id','label','contract','sceneId','parentId','order','transform','parameters','assetSlots','prototype']),'E_NATIVE_DOCUMENT',{...ctx,reason:'invalid_component_fields'});const spec=contracts[c.contract];check(spec,'E_NATIVE_CONTRACT',{...ctx,reason:'unknown_contract'});check(typeof c.label==='string'&&c.label.length<=80&&Number.isFinite(c.order)&&typeof c.prototype==='boolean','E_NATIVE_DOCUMENT',{...ctx,reason:'invalid_component_meta'});properties(spec.properties,c.parameters,ctx);validateMatrix(c.transform);check(scenes.has(c.sceneId),'E_NATIVE_REFERENCE',{...ctx,sceneId:c.sceneId,reason:'missing_scene'});if(c.contract==='native.mesh3d.v1')check(typeof c.parentId==='string','E_NATIVE_PARENT',{...ctx,reason:'mesh3d_requires_stage3d_parent'});let ancestor=c,seen=new Set();while(ancestor.parentId){check(!seen.has(ancestor.id)&&seen.size<63,'E_NATIVE_CYCLE',{...ctx,parentId:ancestor.parentId,reason:'parent_cycle'});seen.add(ancestor.id);const childSpec=contracts[ancestor.contract];const parentId=ancestor.parentId;ancestor=g.byId.get(parentId);check(ancestor&&ancestor.sceneId===c.sceneId,'E_NATIVE_REFERENCE',{...ctx,parentId,reason:'missing_or_cross_scene_parent'});check(childSpec.parents.includes(ancestor.contract),'E_NATIVE_PARENT',{...ctx,parentId:ancestor.id,parentContract:ancestor.contract,allowedParents:childSpec.parents,reason:'disallowed_parent_contract'});}const isMesh=c.contract==='native.mesh3d.v1',slots=isMesh?mesh3dSlots:['native.text.v1','native.button.v1'].includes(c.contract)?fontSlots:['source'];
 check(Array.isArray(c.assetSlots)&&c.assetSlots.length<=slots.length&&new Set(c.assetSlots.map(a=>a?.slotId)).size===c.assetSlots.length&&c.assetSlots.every(a=>exact(a,['slotId','assetId'])&&slots.includes(a.slotId)&&p.assets.some(x=>x.id===a.assetId)),'E_NATIVE_ASSET',{...ctx,reason:'missing_or_invalid_asset_slot'});
 for(const slot of c.assetSlots)if(isMesh||['native.image.v1','native.sprite.v1','native.walk-sprite.v1','native.stage3d.v1','native.text.v1','native.button.v1'].includes(c.contract))check(validSlotMime(c,slot.slotId,p.assets.find(a=>a.id===slot.assetId).mime),'E_NATIVE_ASSET_MIME',ctx);
 if(isMesh){if(['mesh','model'].includes(c.parameters.primitive))check(c.assetSlots.some(a=>a.slotId==='source'),'E_NATIVE_ASSET',{...ctx,reason:'mesh_primitive_requires_asset_slot'});if(c.parameters.dropShadowOf){const target=g.byId.get(c.parameters.dropShadowOf);check(target?.contract==='native.mesh3d.v1'&&target.sceneId===c.sceneId,'E_NATIVE_REFERENCE',{...ctx,dropShadowOf:c.parameters.dropShadowOf,reason:'invalid_drop_shadow_target'});}}if(c.contract==='native.stage3d.v1'&&c.parameters.followTargetId){const target=g.byId.get(c.parameters.followTargetId);check(target?.contract==='native.mesh3d.v1'&&target.sceneId===c.sceneId,'E_NATIVE_REFERENCE',{...ctx,followTargetId:c.parameters.followTargetId,reason:'invalid_follow_target'});}if(c.contract==='native.text.v1')for(const m of c.parameters.text.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g))check(vars.has(m[1]),'E_NATIVE_REFERENCE',{...ctx,variableId:m[1],reason:'missing_interpolated_variable'});}
 for(const v of p.variables)check(exact(v,['id','label','type','initial'])&&typeof v.label==='string'&&v.label.length<=80&&['number','boolean','string'].includes(v.type)&&typeof v.initial===v.type&&(v.type!=='number'||Number.isFinite(v.initial))&&(v.type!=='string'||v.initial.length<=512),'E_NATIVE_VARIABLE',{variableId:v.id,type:v.type,reason:'invalid_variable'});
 const stageAncestor=component=>{let current=component,seen=new Set();while(current){if(current.contract==='native.stage3d.v1')return current;check(!seen.has(current.id),'E_NATIVE_CYCLE');seen.add(current.id);current=g.byId.get(current.parentId);}return undefined;};
 const noPrototypeLineage=component=>{for(let current=component;current;current=g.byId.get(current.parentId))if(current.prototype)return false;return true;};
 const validateAnimation=(behavior,step,ctx)=>{const owner=g.byId.get(behavior.componentId),isMesh3d=owner.contract==='native.mesh3d.v1';if(['z','rx','ry','rz','scaleZ'].includes(step.property))check(isMesh3d,'E_NATIVE_PROPERTY',{...ctx,key:'property',value:step.property,reason:'mesh3d_only_animation_property'});if(step.fromCurrent)check((isMesh3d?['x','y','z','rx','ry','rz','opacity']:['x','y','opacity']).includes(step.property),'E_NATIVE_PROPERTY',{...ctx,key:'property',value:step.property,reason:'fromCurrent_requires_x_y_or_opacity'});if(behavior.kind==='animation-sequence')check(!(step.fromCurrent&&step.from!==undefined),'E_NATIVE_PROPERTY',{...ctx,key:'fromCurrent',reason:'from_and_fromCurrent_are_mutually_exclusive'});};
 for(const b of p.gameplay){const bctx={behaviorId:b.id,componentId:b.componentId,kind:b.kind};check(exact(b,['id','componentId','kind','parameters'])&&g.byId.has(b.componentId)&&behaviors[b.kind],'E_NATIVE_BEHAVIOR',{...bctx,reason:!behaviors[b.kind]?'unknown_behavior_kind':!g.byId.has(b.componentId)?'missing_behavior_component':'invalid_behavior_fields'});properties(behaviors[b.kind],b.parameters,bctx);if(b.kind==='animation')validateAnimation(b,b.parameters,bctx);if(b.kind==='animation-sequence')for(const [stepIndex,step]of b.parameters.steps.entries())validateAnimation(b,step,{...bctx,stepIndex});
  if(b.kind==='emitter'&&b.parameters.origin==='contact-3d'){
   const owner=g.byId.get(b.componentId);
   check(owner.contract==='native.mesh3d.v1'&&b.parameters.coverage!=='screen'&&[undefined,'circle','confetti'].includes(b.parameters.shape),'E_NATIVE_PROPERTY',
    {...bctx,key:'origin',reason:'contact_3d_requires_a_mesh_and_a_local_circle_or_confetti_shape'});
  }
  if(b.kind==='audio'&&b.parameters.pitchVariableId!==undefined)check(vars.get(b.parameters.pitchVariableId)?.type==='number','E_NATIVE_REFERENCE');
  if(b.kind==='tutorial-hand'){check(identifier(b.parameters.targetId)&&g.byId.has(b.parameters.targetId),'E_NATIVE_REFERENCE');check(b.parameters.destinationId===undefined||identifier(b.parameters.destinationId)&&g.byId.has(b.parameters.destinationId),'E_NATIVE_REFERENCE');}
  if(b.kind==='physics-body'){
   check(!p.gameplay.some(other=>other.id!==b.id&&other.componentId===b.componentId&&['motion','physics-body'].includes(other.kind)),'E_NATIVE_PHYSICS');
  }
  if(['physics-3d','animate-3d','oscillate-3d','aim-launch-3d','capture-zone-3d','steer-3d'].includes(b.kind)){
   const owner=g.byId.get(b.componentId);
   check(owner.contract==='native.mesh3d.v1','E_NATIVE_PHYSICS');
   if(b.kind==='aim-launch-3d'){
    const body=p.gameplay.find(other=>other.componentId===b.componentId&&other.kind==='physics-3d');
    const stage=g.byId.get(b.parameters.stageId);
    check(body?.parameters.mode==='dynamic'&&stage?.contract==='native.stage3d.v1'&&stage.sceneId===owner.sceneId,'E_NATIVE_PHYSICS');
    check(b.parameters.maxSpeed>=b.parameters.minSpeed,'E_NATIVE_PHYSICS');
    if(b.parameters.powerVariableId)check(vars.get(b.parameters.powerVariableId)?.type==='number','E_NATIVE_REFERENCE');
   }
  }
  if(b.kind==='fps-controller-3d'){
   const owner=g.byId.get(b.componentId);
   check(owner.contract==='native.stage3d.v1'&&p.gameplay.filter(other=>other.kind==='fps-controller-3d'&&other.componentId===owner.id).length===1&&!p.gameplay.some(other=>['orbit-3d','lane-runner-3d'].includes(other.kind)&&other.componentId===owner.id),'E_NATIVE_PHYSICS');
   check((b.parameters.minPitch??-.75)<=(b.parameters.maxPitch??.75),'E_NATIVE_PROPERTY');
   check(b.parameters.minYaw===undefined||b.parameters.maxYaw===undefined||b.parameters.minYaw<=b.parameters.maxYaw,'E_NATIVE_PROPERTY');
   for(const key of ['joystickBehaviorId','aimJoystickBehaviorId'])if(b.parameters[key]){const joy=bs.get(b.parameters[key]);check(joy?.kind==='virtual-joystick'&&g.byId.get(joy.componentId)?.sceneId===owner.sceneId,'E_NATIVE_REFERENCE');}
   for(const key of ['moveXVariableId','moveYVariableId'])if(b.parameters[key]!==undefined)check(vars.get(b.parameters[key])?.type==='number','E_NATIVE_REFERENCE');
  }
  if(b.kind==='orbit-3d'){
   const owner=g.byId.get(b.componentId);
   check(owner.contract==='native.stage3d.v1'&&p.gameplay.filter(other=>other.kind==='orbit-3d'&&other.componentId===owner.id).length===1&&!p.gameplay.some(other=>['fps-controller-3d','lane-runner-3d'].includes(other.kind)&&other.componentId===owner.id),'E_NATIVE_PHYSICS');
   check((b.parameters.minPitch??-1.35)<=(b.parameters.maxPitch??1.35),'E_NATIVE_PROPERTY');
   check((b.parameters.minDistance??3)<=(b.parameters.maxDistance??16),'E_NATIVE_PROPERTY');
  }
  if(b.kind==='lane-runner-3d'){
   const owner=g.byId.get(b.componentId),target=g.byId.get(owner.parameters.followTargetId);
   check(owner.contract==='native.stage3d.v1'&&p.gameplay.filter(other=>other.kind==='lane-runner-3d'&&other.componentId===owner.id).length===1&&!p.gameplay.some(other=>['fps-controller-3d','orbit-3d'].includes(other.kind)&&other.componentId===owner.id),'E_NATIVE_PHYSICS',{...bctx,reason:'lane_runner_requires_unique_exclusive_stage3d'});
   check(target?.contract==='native.mesh3d.v1'&&target.sceneId===owner.sceneId&&stageAncestor(target)?.id===owner.id&&noPrototypeLineage(target),'E_NATIVE_REFERENCE',{...bctx,targetId:owner.parameters.followTargetId,reason:'lane_runner_requires_live_descendant_follow_target'});
   for(const key of ['progressVariableId','laneVariableId'])if(b.parameters[key]!==undefined)check(vars.get(b.parameters[key])?.type==='number','E_NATIVE_REFERENCE',{...bctx,variableId:b.parameters[key]});
   if(b.parameters.finishZ!==undefined)check(b.parameters.finishZ<target.parameters.z,'E_NATIVE_PROPERTY',{...bctx,key:'finishZ',reason:'finish_must_be_negative_z_from_runner_start'});
  }
  if(['crowd-swarm-3d','gate-3d'].includes(b.kind)){
   const owner=g.byId.get(b.componentId),stage=stageAncestor(owner);
   check(owner.contract==='native.mesh3d.v1'&&noPrototypeLineage(owner)&&stage&&p.gameplay.some(other=>other.kind==='lane-runner-3d'&&other.componentId===stage.id),'E_NATIVE_PHYSICS',{...bctx,reason:'behavior_requires_live_mesh_under_lane_runner_stage'});
   check(p.gameplay.filter(other=>other.kind===b.kind&&other.componentId===owner.id).length===1,'E_NATIVE_PHYSICS',{...bctx,reason:'duplicate_behavior_on_mesh'});
  }
  if(b.kind==='crowd-swarm-3d')check(vars.get(b.parameters.countVariableId)?.type==='number','E_NATIVE_REFERENCE',{...bctx,variableId:b.parameters.countVariableId});
  if(b.kind==='gate-3d'){
   check(vars.get(b.parameters.targetVariableId)?.type==='number','E_NATIVE_REFERENCE',{...bctx,variableId:b.parameters.targetVariableId});
   check(b.parameters.op!=='div'||b.parameters.value!==0,'E_NATIVE_PROPERTY',{...bctx,key:'value',reason:'division_by_zero'});
   if(b.parameters.pairedGateId!==undefined){const paired=g.byId.get(b.parameters.pairedGateId),pairedBehavior=p.gameplay.find(other=>other.kind==='gate-3d'&&other.componentId===paired?.id);check(paired?.id!==b.componentId&&pairedBehavior&&paired.sceneId===g.byId.get(b.componentId).sceneId&&stageAncestor(paired)?.id===stageAncestor(g.byId.get(b.componentId))?.id,'E_NATIVE_REFERENCE',{...bctx,pairedGateId:b.parameters.pairedGateId,reason:'paired_gate_must_be_gate_on_same_runner_stage'});}
  }
  if(b.kind==='merge-grid'){
   const owner=g.byId.get(b.componentId),params=b.parameters;
   check(owner.contract==='native.group.v1'&&noPrototypeLineage(owner)&&p.gameplay.filter(other=>other.kind==='merge-grid'&&other.componentId===owner.id).length===1&&!p.gameplay.some(other=>other.componentId===owner.id&&['drag','motion'].includes(other.kind)),'E_NATIVE_GRID',{...bctx,reason:'merge_grid_requires_unique_live_group'});
   check(params.tierPrototypeIds.length===params.maxTier&&new Set(params.tierPrototypeIds).size===params.tierPrototypeIds.length,'E_NATIVE_GRID',{...bctx,key:'tierPrototypeIds',reason:'one_distinct_prototype_per_tier'});
   for(const prototypeId of params.tierPrototypeIds){const prototype=g.byId.get(prototypeId);check(prototype?.prototype&&prototype.sceneId===owner.sceneId&&!['native.stage3d.v1','native.mesh3d.v1'].includes(prototype.contract),'E_NATIVE_PROTOTYPE',{...bctx,prototypeId,reason:'tier_requires_same_scene_2d_prototype'});}
   for(const key of ['scoreVariableId','highestTierVariableId','occupiedCountVariableId'])if(params[key]!==undefined)check(vars.get(params[key])?.type==='number','E_NATIVE_REFERENCE',{...bctx,variableId:params[key]});
  }
  if(b.kind==='cube-maze-3d'){
   const owner=g.byId.get(b.componentId);
   check(owner.contract==='native.stage3d.v1'&&p.gameplay.filter(other=>other.kind==='cube-maze-3d'&&other.componentId===owner.id).length===1,'E_NATIVE_PHYSICS',{...bctx,reason:'cube_maze_requires_unique_stage3d'});
   check(validateCubeMazePaths(b.parameters.paths,b.parameters.gridSize,b.parameters),'E_NATIVE_PROPERTY',{...bctx,key:'paths',reason:'invalid_or_deadlocked_cube_maze_paths'});
   for(const key of ['clearedVariableId','totalVariableId'])if(b.parameters[key])check(vars.get(b.parameters[key])?.type==='number','E_NATIVE_REFERENCE',{...bctx,variableId:b.parameters[key]});
   if(b.parameters.highlightPathId)check(b.parameters.paths.some(path=>path.id===b.parameters.highlightPathId),'E_NATIVE_REFERENCE',{...bctx,highlightPathId:b.parameters.highlightPathId});
  }
  if(b.kind==='virtual-joystick'){
   const owner=g.byId.get(b.componentId);
   check(!['native.stage3d.v1','native.mesh3d.v1'].includes(owner.contract),'E_NATIVE_PROPERTY');
   for(const key of ['axisXVariableId','axisYVariableId','angleVariableId','magnitudeVariableId'])if(b.parameters[key]!==undefined)check(vars.get(b.parameters[key])?.type==='number','E_NATIVE_REFERENCE');
   if(b.parameters.moveComponentId){const target=g.byId.get(b.parameters.moveComponentId);check(target&&target.sceneId===owner.sceneId&&!['native.stage3d.v1','native.mesh3d.v1'].includes(target.contract),'E_NATIVE_REFERENCE');}
  }
  if(b.kind==='aim-launch'){
   const body=p.gameplay.find(other=>other.componentId===b.componentId&&other.kind==='physics-body');
   check(body?.parameters.mode==='dynamic','E_NATIVE_PHYSICS');
   check(b.parameters.maxPullPx>=b.parameters.minPullPx&&b.parameters.maxSpeed>=b.parameters.minSpeed,'E_NATIVE_PHYSICS');
   if(b.parameters.powerVariableId!==undefined)check(vars.get(b.parameters.powerVariableId)?.type==='number','E_NATIVE_REFERENCE');
  }
  if(b.kind==='path-network'){
   check(g.byId.get(b.componentId).contract==='native.group.v1','E_NATIVE_PATH');
   const nodes=b.parameters.nodes,edges=b.parameters.edges,nodeIds=new Set(nodes.map(node=>node.id)),edgeIds=new Set(edges.map(edge=>edge.id));
   check(nodeIds.size===nodes.length&&edgeIds.size===edges.length,'E_NATIVE_PATH');
   check(edges.every(edge=>nodeIds.has(edge.from)&&nodeIds.has(edge.to)&&edge.from!==edge.to),'E_NATIVE_PATH');
  }
  if(['path-agent','path-gate'].includes(b.kind)){
   const network=bs.get(b.parameters.networkBehaviorId),nodes=network?.kind==='path-network'?new Set(network.parameters.nodes.map(node=>node.id)):undefined;
   check(nodes,'E_NATIVE_PATH');
   if(b.kind==='path-agent')check(nodes.has(b.parameters.startNode)&&nodes.has(b.parameters.targetNode),'E_NATIVE_PATH');
   else check(nodes.has(b.parameters.nodeId),'E_NATIVE_PATH');
   if(b.parameters.speedMultiplierVariableId!==undefined)check(vars.get(b.parameters.speedMultiplierVariableId)?.type==='number','E_NATIVE_REFERENCE');
  }
  if(b.kind==='value-meter')check((b.parameters.instanceField?b.parameters.variableId===undefined:vars.get(b.parameters.variableId)?.type==='number')&&b.parameters.max>b.parameters.min,'E_NATIVE_REFERENCE');
  if(b.kind==='erase-mask'){check(['native.image.v1','native.rectangle.v1'].includes(g.byId.get(b.componentId).contract),'E_NATIVE_PROPERTY');if(b.parameters.progressVariableId)check(vars.get(b.parameters.progressVariableId)?.type==='number','E_NATIVE_REFERENCE');}
  if(b.kind==='draw-stroke'){check(g.byId.get(b.componentId).contract==='native.group.v1','E_NATIVE_PROPERTY');check(b.parameters.mode!=='path-trace'||(g.byId.has(b.parameters.followComponentId)&&b.parameters.followSpeed!==undefined),'E_NATIVE_REFERENCE');if(b.parameters.inkVariableId)check(vars.get(b.parameters.inkVariableId)?.type==='number','E_NATIVE_REFERENCE');}
  if(b.kind==='physics-joint'){const owner=g.byId.get(b.componentId),anchor=g.byId.get(b.parameters.anchorComponentId);check(p.gameplay.some(other=>other.kind==='physics-body'&&other.componentId===b.componentId&&other.parameters.mode==='dynamic')&&anchor&&anchor.id!==owner.id&&anchor.sceneId===owner.sceneId,'E_NATIVE_PHYSICS');}
  if(b.kind==='instance-state')check(b.parameters.hp<=b.parameters.maxHp,'E_NATIVE_PROPERTY');
  if(b.kind==='steer')check((b.parameters.targetMode!=='component'||g.byId.has(b.parameters.targetComponentId))&&(b.parameters.targetMode!=='nearest-team'||Boolean(b.parameters.team)),'E_NATIVE_REFERENCE');
  if(b.kind==='steer-3d'){check(g.byId.get(b.componentId).contract==='native.mesh3d.v1','E_NATIVE_PHYSICS');if(b.parameters.targetComponentId)check(g.byId.get(b.parameters.targetComponentId)?.contract==='native.mesh3d.v1','E_NATIVE_REFERENCE');}
  if(b.kind==='projectile-3d')check(g.byId.get(b.componentId).contract==='native.mesh3d.v1','E_NATIVE_PHYSICS');
  if(b.kind==='hold-charge')check(vars.get(b.parameters.variableId)?.type==='number'&&b.parameters.max>b.parameters.min,'E_NATIVE_REFERENCE');
  if(b.kind==='camera-follow'){
   const owner=g.byId.get(b.componentId),target=g.byId.get(b.parameters.targetId);
   check(owner.contract==='native.group.v1'&&!owner.parentId&&target?.sceneId===owner.sceneId,'E_NATIVE_REFERENCE');
   check(b.parameters.maxX>=b.parameters.minX&&b.parameters.maxY>=b.parameters.minY,'E_NATIVE_PROPERTY');
  }
  if(b.kind==='match-board'){
   const c=g.byId.get(b.componentId),tiles=p.gameplay.filter(tile=>tile.kind==='match-tile'&&g.byId.get(tile.componentId).parentId===c.id);
   check(c.contract==='native.group.v1'&&!c.prototype&&tiles.length===b.parameters.rows*b.parameters.columns&&!p.gameplay.some(other=>other.componentId===c.id&&['drag','motion'].includes(other.kind)),'E_NATIVE_MATCH_BOARD');
   check(p.gameplay.filter(other=>other.kind==='match-board'&&other.componentId===c.id).length===1,'E_NATIVE_MATCH_BOARD');
   check(new Set(tiles.map(tile=>tile.componentId)).size===tiles.length&&new Set(tiles.map(tile=>tile.parameters.row+','+tile.parameters.column)).size===tiles.length&&new Set(tiles.map(tile=>tile.parameters.group)).size>=3,'E_NATIVE_MATCH_BOARD');
   for(const tile of tiles){const target=g.byId.get(tile.componentId);check(tile.parameters.row<b.parameters.rows&&tile.parameters.column<b.parameters.columns&&target.contract==='native.button.v1'&&!target.prototype&&!p.gameplay.some(other=>other.componentId===target.id&&['drag','motion'].includes(other.kind)),'E_NATIVE_MATCH_BOARD');}
   let ancestor=g.byId.get(c.parentId);while(ancestor){check(!ancestor.prototype,'E_NATIVE_MATCH_BOARD');ancestor=g.byId.get(ancestor.parentId);}
  }
  if(b.kind==='responsive-layout'){
   const c=g.byId.get(b.componentId);
   check(c.contract==='native.group.v1'&&(c.prototype||!p.gameplay.some(other=>other.componentId===c.id&&['drag','motion'].includes(other.kind))),'E_NATIVE_LAYOUT');
   check(!b.parameters.anchor||b.parameters.anchor==='none'||!c.parentId,'E_NATIVE_LAYOUT');
   let ancestor=c.parentId?g.byId.get(c.parentId):undefined;
   while(ancestor){check(!ancestor.prototype,'E_NATIVE_LAYOUT');ancestor=g.byId.get(ancestor.parentId);}
   check(p.gameplay.filter(other=>other.componentId===c.id&&other.kind==='responsive-layout').length===1,'E_NATIVE_LAYOUT');
  }
  if(b.kind==='ui-anchor-3d'){
   const owner=g.byId.get(b.componentId),target=g.byId.get(b.parameters.targetId);
   check(!['native.stage3d.v1','native.mesh3d.v1'].includes(owner.contract)&&!owner.prototype,'E_NATIVE_LAYOUT',{...bctx,reason:'ui_anchor_3d_requires_2d_component'});
   let ancestor=owner.parentId?g.byId.get(owner.parentId):undefined;
   while(ancestor){check(!ancestor.prototype,'E_NATIVE_LAYOUT',{...bctx,reason:'ui_anchor_3d_cannot_be_under_prototype'});ancestor=g.byId.get(ancestor.parentId);}
   check(p.gameplay.filter(other=>other.componentId===owner.id&&other.kind==='ui-anchor-3d').length===1,'E_NATIVE_LAYOUT',{...bctx,reason:'duplicate_ui_anchor_3d'});
   check(!p.gameplay.some(other=>other.componentId===owner.id&&['responsive-layout','drag','motion'].includes(other.kind)),'E_NATIVE_LAYOUT',{...bctx,reason:'conflicting_layout_or_motion_behavior'});
   check(identifier(b.parameters.targetId)&&target?.contract==='native.mesh3d.v1'&&target.sceneId===owner.sceneId,'E_NATIVE_REFERENCE',{...bctx,targetId:b.parameters.targetId,reason:'ui_anchor_3d_requires_scene_mesh3d_target'});
   let targetAnc=target;
   while(targetAnc){check(!targetAnc.prototype,'E_NATIVE_REFERENCE',{...bctx,targetId:b.parameters.targetId,reason:'ui_anchor_3d_target_cannot_be_prototype'});targetAnc=targetAnc.parentId?g.byId.get(targetAnc.parentId):undefined;}
   check((b.parameters.minSizePx??48)<=(b.parameters.maxSizePx??260),'E_NATIVE_PROPERTY',{...bctx,key:'minSizePx',reason:'min_size_exceeds_max_size'});
  }
 }
 function condition(c,depth=0){
  check(depth<8,'E_NATIVE_LIMIT');if(c.all||c.any){check(exact(c,[c.all?'all':'any']));const a=c.all??c.any;check(Array.isArray(a)&&a.length>0&&a.length<=8);a.forEach(x=>condition(x,depth+1));return;}
  check(['eq','ne','lt','lte','gt','gte'].includes(c.op),'E_NATIVE_CONDITION');
  if(c.instanceField){
   check(['self','other'].includes(c.instanceTarget)&&['hp','value','tag'].includes(c.instanceField),'E_NATIVE_CONDITION');
   const type=c.instanceField==='tag'?'string':'number';
   if(Object.hasOwn(c,'compareVariableId'))check(exact(c,['instanceTarget','instanceField','op','compareVariableId'])&&vars.get(c.compareVariableId)?.type===type,'E_NATIVE_CONDITION');
   else check(exact(c,['instanceTarget','instanceField','op','value'])&&typeof c.value===type,'E_NATIVE_CONDITION');
   if(type==='string')check(['eq','ne'].includes(c.op),'E_NATIVE_CONDITION');return;
  }
  check(vars.has(c.variableId),'E_NATIVE_CONDITION');if(Object.hasOwn(c,'compareVariableId')){check(exact(c,['variableId','op','compareVariableId'])&&vars.get(c.compareVariableId)?.type===vars.get(c.variableId).type,'E_NATIVE_CONDITION');}else check(exact(c,['variableId','op','value'])&&typeof c.value===vars.get(c.variableId).type,'E_NATIVE_CONDITION');
 }
 for(const e of p.events){const ectx={eventId:e.id,kind:e.kind};check(exact(e,['id','kind','componentId','otherId','variableId','sceneId','behaviorId','nodeId','direction','clipName'])&&events.includes(e.kind),'E_NATIVE_EVENT',{...ectx,reason:'invalid_event'});for(const ref of references(e))check(ids.has(ref),'E_NATIVE_REFERENCE',{...ectx,referenceId:ref,reason:'missing_event_reference'});if(['click','contactBegin','contactEnd','boundaryExit','validMatch','invalidMatch','matchClear','launch','bodyBounce','bodyRest','bodyJump','zoneCapture','pathArrive','pathBlocked','instanceDepleted','strokeStart','strokeEnd','sliceHit','maskProgress','maskComplete','pointerUp','dragStart','dragDrop','dragReject','swipe','holdStart','holdRelease','joystickStart','joystickEnd','raycastHit3d','raycastMiss3d','modelAnimationEnd','orbitStart','runnerLaneChange','runnerFinish','gatePass','cubePathRelease','cubePathBlocked','cubeMazeComplete','projectileHit3d','arrive3d'].includes(e.kind))check(g.byId.has(e.componentId),'E_NATIVE_REFERENCE',{...ectx,componentId:e.componentId,reason:'missing_event_component'});if(e.kind==='orbitStart')check(p.gameplay.some(b=>b.kind==='orbit-3d'&&b.componentId===e.componentId),'E_NATIVE_REFERENCE',{...ectx,componentId:e.componentId,reason:'orbitStart_requires_orbit_3d'});if(['cubePathRelease','cubePathBlocked','cubeMazeComplete'].includes(e.kind))check(p.gameplay.some(b=>b.kind==='cube-maze-3d'&&b.componentId===e.componentId),'E_NATIVE_REFERENCE',{...ectx,componentId:e.componentId,reason:'cube_maze_event_requires_cube_maze_3d'});if(e.kind==='modelAnimationEnd')check(e.clipName===undefined||typeof e.clipName==='string'&&e.clipName.length<=96,'E_NATIVE_EVENT',{...ectx,reason:'invalid_clip_name'});if(['runnerLaneChange','runnerFinish'].includes(e.kind))check(p.gameplay.some(b=>b.kind==='lane-runner-3d'&&b.componentId===e.componentId),'E_NATIVE_REFERENCE',{...ectx,componentId:e.componentId,reason:'runner_event_requires_lane_runner'});if(e.kind==='gatePass')check(p.gameplay.some(b=>b.kind==='gate-3d'&&b.componentId===e.componentId),'E_NATIVE_REFERENCE',{...ectx,componentId:e.componentId,reason:'gate_event_requires_gate_3d'});if(['gridMerge','gridMaxTier','gridFull'].includes(e.kind))check(bs.get(e.behaviorId)?.kind==='merge-grid','E_NATIVE_REFERENCE',{...ectx,behaviorId:e.behaviorId,reason:'grid_event_requires_merge_grid'});if(e.kind==='animationComplete')check(bs.get(e.behaviorId)?.kind==='animation-sequence','E_NATIVE_REFERENCE',{...ectx,behaviorId:e.behaviorId,reason:'animation_event_requires_sequence'});if(e.kind==='jointBreak')check(bs.get(e.behaviorId)?.kind==='physics-joint'&&g.byId.has(e.componentId),'E_NATIVE_REFERENCE',{...ectx,behaviorId:e.behaviorId,reason:'missing_joint_behavior'});if(e.kind==='timer')check(bs.get(e.behaviorId)?.kind==='timer','E_NATIVE_REFERENCE',{...ectx,behaviorId:e.behaviorId,reason:'missing_timer_behavior'});if(e.kind==='variableChange')check(vars.has(e.variableId),'E_NATIVE_REFERENCE',{...ectx,variableId:e.variableId,reason:'missing_event_variable'});if(['sceneEnter','sceneExit'].includes(e.kind))check(scenes.has(e.sceneId),'E_NATIVE_REFERENCE',{...ectx,sceneId:e.sceneId,reason:'missing_event_scene'});if(e.otherId)check(g.byId.has(e.otherId),'E_NATIVE_REFERENCE',{...ectx,otherId:e.otherId,reason:'missing_other_component'});}
 for(const b of p.eventBindings){const bindCtx={bindingId:b.id,eventId:b.eventId};check(exact(b,['id','eventId','condition','actions'])&&p.events.some(e=>e.id===b.eventId),'E_NATIVE_EVENT',{...bindCtx,reason:'invalid_binding_or_missing_event'});if(b.condition)condition(b.condition);check(Array.isArray(b.actions)&&b.actions.length>0&&b.actions.length<=32,'E_NATIVE_ACTION',{...bindCtx,reason:'actions_must_be_nonempty_array'});for(let actionIndex=0;actionIndex<b.actions.length;actionIndex++){const a=b.actions[actionIndex],actx={...bindCtx,actionIndex,actionKind:a?.kind};const optional={changeScene:['delaySeconds'],setAsset:['slotId'],setPathEdge:['cost'],compute:['value','operandVariableId','round','min','max'],despawn:['target'],spawnAt:['at','jitterX','jitterY','count','countVariableId'],moveToComponent:['target'],setComponent:['value','valueVariableId'],setVelocity:['vx','vy','vxVariableId','vyVariableId'],applyImpulse:['ix','iy','vxVariableId','vyVariableId'],setPosition:['x','y','xVariableId','yVariableId'],random:['integer'],modifyInstanceState:['componentId','value','variableId'],launchToward:['targetComponentId','team','angleVariableId','speed','speedVariableId','orientToVelocity'],floatingText:['strokeColor','fontFamily','fontAssetId'],raycast3d:['mode','maxDistance','targetTeam'],spawnAt3d:['fromComponentId','fromTeam','x','y','z','offsetX','offsetY','offsetZ','jitterX','jitterZ','count'],launch3d:['fromMode','fromComponentId','offsetX','offsetY','offsetZ','targetMode','targetComponentId','targetTeam','x','y','z','targetX','targetY','targetZ','speed','arcHeight'],playModelAnimation:['loop','speed','fadeSeconds','restart'],spawnInGrid:['tier']}[a.kind]??[];check(actions[a.kind]&&exact(a,['kind',...actions[a.kind]])&&actions[a.kind].every(k=>optional.includes(k)||Object.hasOwn(a,k)),'E_NATIVE_ACTION',{...actx,allowedKeys:actions[a.kind]?['kind',...actions[a.kind]]:undefined,reason:actions[a.kind]?'invalid_action_fields':'unknown_action_kind'});if(['set','add'].includes(a.kind)){check(vars.has(a.variableId)&&typeof a.value===vars.get(a.variableId).type,'E_NATIVE_VARIABLE',{...actx,variableId:a.variableId,reason:'invalid_variable_or_value_type'});if(a.kind==='add')check(typeof a.value==='number','E_NATIVE_VARIABLE',{...actx,variableId:a.variableId,reason:'add_requires_number'});}if(a.kind==='setComponent'){const c=g.byId.get(a.componentId),d=c&&contracts[c.contract].properties[a.key],variableType=d&&({number:'number',boolean:'boolean',text:'string',color:'string',enum:'string'})[d.type];check(d&&(a.valueVariableId?vars.get(a.valueVariableId)?.type===variableType&&a.value===undefined:validateValue(d,a.value)),'E_NATIVE_PROPERTY',{...actx,componentId:a.componentId,key:a.key,value:previewVal(a.value),reason:c?d?'invalid_property_value':'unknown_property':'missing_component'});if(a.key==='text'&&typeof a.value==='string')for(const m of a.value.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g))check(vars.has(m[1]),'E_NATIVE_REFERENCE',{...actx,variableId:m[1],reason:'missing_interpolated_variable'});}if(a.kind==='setAsset'){
 const target=g.byId.get(a.componentId),slot=a.slotId??'source',asset=p.assets.find(asset=>asset.id===a.assetId);
 check(target&&asset&&['native.image.v1','native.sprite.v1','native.walk-sprite.v1','native.mesh3d.v1','native.text.v1','native.button.v1'].includes(target.contract)&&validSlotMime(target,slot,asset.mime),'E_NATIVE_ASSET',{...actx,componentId:a.componentId,assetId:a.assetId,reason:'invalid_asset_target'});
 }if(a.kind==='resetMatch')check(g.byId.has(a.componentId),'E_NATIVE_REFERENCE',{...actx,componentId:a.componentId});if(a.kind==='copyMatchAsset')check(g.byId.get(a.componentId)?.contract==='native.image.v1'&&p.gameplay.some(behavior=>behavior.kind==='match-board'&&behavior.componentId===a.boardId),'E_NATIVE_REFERENCE',{...actx,componentId:a.componentId,boardId:a.boardId});if(a.kind==='hintMatch')check(p.gameplay.some(behavior=>behavior.kind==='match-board'&&behavior.componentId===a.componentId),'E_NATIVE_REFERENCE',{...actx,componentId:a.componentId});if(a.kind==='spawn')check(g.byId.get(a.prototypeId)?.prototype&&[a.x,a.y].every(Number.isFinite),'E_NATIVE_PROTOTYPE',{...actx,prototypeId:a.prototypeId});if(a.kind==='spawnInGrid'){const grid=bs.get(a.behaviorId);check(grid?.kind==='merge-grid'&&(a.tier===undefined||Number.isInteger(a.tier)&&a.tier>=1&&a.tier<=grid.parameters.maxTier),'E_NATIVE_GRID',{...actx,behaviorId:a.behaviorId,reason:'invalid_grid_or_tier'});}if(a.kind==='changeScene'){
  check(scenes.has(a.sceneId),'E_NATIVE_REFERENCE',{...actx,sceneId:a.sceneId,reason:'missing_target_scene'});
  if(a.delaySeconds!==undefined)check(Number.isFinite(a.delaySeconds)&&a.delaySeconds>=0&&a.delaySeconds<=limits.sceneChangeDelaySeconds,'E_NATIVE_ACTION',{...actx,reason:'scene_delay_out_of_range'});
 }if(a.kind==='cameraShake')check(a.intensity>=1&&a.intensity<=16&&a.seconds>=.05&&a.seconds<=.6,'E_NATIVE_ACTION',{...actx,reason:'camera_shake_out_of_range'});if(a.kind==='screenFlash')check(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(a.color)&&a.opacity>=.05&&a.opacity<=.5&&a.seconds>=.05&&a.seconds<=.4,'E_NATIVE_ACTION',{...actx,reason:'screen_flash_out_of_range'});if(a.kind==='floatingText')check(g.byId.has(a.componentId)&&typeof a.text==='string'&&a.text.length>0&&a.text.length<=64&&/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(a.color)&&a.fontSize>=8&&a.fontSize<=120&&a.risePx>=0&&a.risePx<=256&&a.seconds>=.05&&a.seconds<=5&&(a.strokeColor===undefined||/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(a.strokeColor))&&(a.fontFamily===undefined||['sans-serif','serif','monospace','pixel'].includes(a.fontFamily))&&(a.fontAssetId===undefined||p.assets.some(asset=>asset.id===a.fontAssetId&&asset.mime==='font/woff2')),'E_NATIVE_ACTION',{...actx,componentId:a.componentId,reason:'invalid_floating_text'});
   if(['setVelocity','applyImpulse','setPosition','stopBody'].includes(a.kind))check(p.gameplay.some(behavior=>behavior.componentId===a.componentId&&['physics-body','physics-3d'].includes(behavior.kind)),'E_NATIVE_PHYSICS',{...actx,componentId:a.componentId,reason:'component_missing_physics_behavior'});
   if(['setVelocity','applyImpulse','setPosition'].includes(a.kind)){
    check(Object.values(a).filter(value=>typeof value==='number').every(Number.isFinite),'E_NATIVE_ACTION',{...actx,reason:'non_finite_numeric_argument'});
    const pairs=a.kind==='setVelocity'?[['vx','vxVariableId'],['vy','vyVariableId']]:a.kind==='applyImpulse'?[['ix','vxVariableId'],['iy','vyVariableId']]:[['x','xVariableId'],['y','yVariableId']];
    for(const [lit,vid]of pairs)check((a[lit]!==undefined)!==(a[vid]!==undefined),'E_NATIVE_ACTION',{...actx,reason:'expected_literal_or_variable_per_axis'});
   }
   if(a.kind==='clearStrokes')check(p.gameplay.some(behavior=>behavior.kind==='draw-stroke'&&behavior.componentId===a.componentId),'E_NATIVE_REFERENCE',{...actx});
   if(a.kind==='resetMask')check(p.gameplay.some(behavior=>behavior.kind==='erase-mask'&&behavior.componentId===a.componentId),'E_NATIVE_REFERENCE',{...actx});
   if(a.kind==='raycast3d')check(g.byId.get(a.stageId)?.contract==='native.stage3d.v1'&&(a.mode===undefined||['crosshair','pointer'].includes(a.mode))&&(a.maxDistance===undefined||Number.isFinite(a.maxDistance)&&a.maxDistance>=1&&a.maxDistance<=500)&&(a.targetTeam===undefined||['any','neutral','player','enemy','hazard','pickup'].includes(a.targetTeam)),'E_NATIVE_PHYSICS',{...actx,stageId:a.stageId});
   if(a.kind==='spawnAt3d'){
    const hasEmitter=a.fromComponentId!==undefined||a.fromTeam!==undefined;
    const hasCoords=a.x!==undefined||a.y!==undefined||a.z!==undefined;
    check(g.byId.get(a.prototypeId)?.prototype&&g.byId.get(a.prototypeId)?.contract==='native.mesh3d.v1'&&(hasEmitter||hasCoords)&&(a.fromComponentId===undefined||g.byId.get(a.fromComponentId)?.contract==='native.mesh3d.v1')&&(a.fromTeam===undefined||['any','neutral','player','enemy','hazard','pickup'].includes(a.fromTeam))&&(!hasCoords||[a.x,a.y,a.z].every(v=>Number.isFinite(v)&&Math.abs(v)<=500))&&['offsetX','offsetY','offsetZ'].every(k=>a[k]===undefined||Number.isFinite(a[k])&&Math.abs(a[k])<=50)&&(a.jitterX===undefined||Number.isFinite(a.jitterX)&&a.jitterX>=0&&a.jitterX<=100)&&(a.jitterZ===undefined||Number.isFinite(a.jitterZ)&&a.jitterZ>=0&&a.jitterZ<=100)&&(a.count===undefined||Number.isInteger(a.count)&&a.count>=1&&a.count<=16),'E_NATIVE_PROTOTYPE',{...actx,prototypeId:a.prototypeId});
   }
   if(a.kind==='launch3d'){
    check(g.byId.get(a.prototypeId)?.prototype&&g.byId.get(a.prototypeId)?.contract==='native.mesh3d.v1'&&(a.fromMode===undefined||['component','self','other','point'].includes(a.fromMode))&&(a.fromComponentId===undefined||g.byId.get(a.fromComponentId)?.contract==='native.mesh3d.v1')&&(a.targetMode===undefined||['component','self','other','nearest-team','point'].includes(a.targetMode))&&(a.targetComponentId===undefined||g.byId.get(a.targetComponentId)?.contract==='native.mesh3d.v1')&&(a.targetTeam===undefined||['any','neutral','player','enemy','hazard','pickup'].includes(a.targetTeam))&&['offsetX','offsetY','offsetZ'].every(k=>a[k]===undefined||Number.isFinite(a[k])&&Math.abs(a[k])<=50)&&['x','y','z','targetX','targetY','targetZ'].every(k=>a[k]===undefined||Number.isFinite(a[k])&&Math.abs(a[k])<=500)&&(a.speed===undefined||Number.isFinite(a.speed)&&a.speed>=.5&&a.speed<=200)&&(a.arcHeight===undefined||Number.isFinite(a.arcHeight)&&a.arcHeight>=0&&a.arcHeight<=50),'E_NATIVE_PROTOTYPE',{...actx,prototypeId:a.prototypeId});
   }
   if(a.kind==='playModelAnimation')check(g.byId.get(a.componentId)?.contract==='native.mesh3d.v1'&&typeof a.clipName==='string'&&a.clipName.length<=96&&(a.loop===undefined||['repeat','once','pingpong'].includes(a.loop))&&(a.speed===undefined||Number.isFinite(a.speed)&&a.speed>=0&&a.speed<=4)&&(a.fadeSeconds===undefined||Number.isFinite(a.fadeSeconds)&&a.fadeSeconds>=0&&a.fadeSeconds<=2)&&(a.restart===undefined||typeof a.restart==='boolean'),'E_NATIVE_ACTION',{...actx,componentId:a.componentId});
   if(a.kind==='spawnAt')check(g.byId.get(a.prototypeId)?.prototype&&g.byId.has(a.targetComponentId)&&[a.offsetX,a.offsetY].every(Number.isFinite)&&(a.at===undefined||['target','self','other','midpoint','pointer'].includes(a.at))&&(a.count===undefined||Number.isInteger(a.count)&&a.count>=1&&a.count<=16)&&(a.countVariableId===undefined||vars.get(a.countVariableId)?.type==='number')&&['jitterX','jitterY'].every(key=>a[key]===undefined||Number.isFinite(a[key])&&a[key]>=0&&a[key]<=1024),'E_NATIVE_PROTOTYPE',{...actx,prototypeId:a.prototypeId,targetComponentId:a.targetComponentId});
   if(a.kind==='random')check(vars.get(a.variableId)?.type==='number'&&Number.isFinite(a.min)&&Number.isFinite(a.max)&&a.max>=a.min&&(a.integer===undefined||typeof a.integer==='boolean'),'E_NATIVE_VARIABLE',{...actx});
   if(a.kind==='modifyInstanceState'){
    check(['self','other','component'].includes(a.target)&&['hp','value','tag'].includes(a.field)&&['add','sub','set'].includes(a.op)&&(a.target!=='component'||p.gameplay.some(behavior=>behavior.kind==='instance-state'&&behavior.componentId===a.componentId))&&((a.value!==undefined)!==(a.variableId!==undefined))&&(a.value===undefined||(typeof a.value===(a.field==='tag'?'string':'number')&&(a.field!=='tag'||a.value.length<=32)))&&(a.variableId===undefined||vars.get(a.variableId)?.type===(a.field==='tag'?'string':'number'))&&(a.field==='tag'?a.op==='set':true),'E_NATIVE_ACTION',{...actx});
   }
   if(a.kind==='launchToward'){
    check(p.gameplay.some(behavior=>behavior.kind==='physics-body'&&behavior.componentId===a.componentId&&behavior.parameters.mode==='dynamic')&&['pointer','component','nearest-team','angle-variable'].includes(a.targetMode)&&(a.targetMode!=='component'||g.byId.has(a.targetComponentId))&&(a.targetMode!=='nearest-team'||['neutral','player','enemy','hazard','pickup'].includes(a.team))&&(a.targetMode!=='angle-variable'||vars.get(a.angleVariableId)?.type==='number')&&((a.speed!==undefined)!==(a.speedVariableId!==undefined))&&(a.speed===undefined||Number.isFinite(a.speed)&&a.speed>=1&&a.speed<=4000)&&(a.speedVariableId===undefined||vars.get(a.speedVariableId)?.type==='number'),'E_NATIVE_PHYSICS',{...actx});
   }
   if(a.kind==='despawn')check(a.target===undefined||['self','other','both'].includes(a.target),'E_NATIVE_ACTION',{...actx});
   if(['moveToComponent','returnToOrigin'].includes(a.kind))check(g.byId.has(a.componentId)&&Number.isFinite(a.seconds)&&a.seconds>=.02&&a.seconds<=2&&(a.kind!=='moveToComponent'||g.byId.has(a.targetComponentId)&&(!a.target||['self','other'].includes(a.target))),'E_NATIVE_REFERENCE',{...actx,componentId:a.componentId,targetComponentId:a.targetComponentId});
   if(a.kind==='spawnOnPath'){
    const network=bs.get(a.networkBehaviorId),nodes=network?.kind==='path-network'?new Set(network.parameters.nodes.map(node=>node.id)):undefined;
    check(g.byId.get(a.prototypeId)?.prototype&&nodes?.has(a.startNode)&&nodes.has(a.targetNode),'E_NATIVE_PATH',{...actx,prototypeId:a.prototypeId,networkBehaviorId:a.networkBehaviorId});
    check(p.gameplay.some(behavior=>behavior.componentId===a.prototypeId&&behavior.kind==='path-agent'&&behavior.parameters.networkBehaviorId===a.networkBehaviorId),'E_NATIVE_PATH',{...actx,prototypeId:a.prototypeId,networkBehaviorId:a.networkBehaviorId});
   }
   if(a.kind==='setPathTarget')check(p.gameplay.some(behavior=>behavior.componentId===a.componentId&&behavior.kind==='path-agent'&&p.gameplay.find(network=>network.id===behavior.parameters.networkBehaviorId)?.parameters.nodes.some(node=>node.id===a.targetNode)),'E_NATIVE_PATH',{...actx,componentId:a.componentId,targetNode:a.targetNode});
   if(a.kind==='setPathEdge'){const network=bs.get(a.behaviorId);check(network?.kind==='path-network'&&network.parameters.edges.some(edge=>edge.id===a.edgeId)&&typeof a.enabled==='boolean'&&(a.cost===undefined||Number.isFinite(a.cost)&&a.cost>=0&&a.cost<=1e6),'E_NATIVE_PATH',{...actx,behaviorId:a.behaviorId,edgeId:a.edgeId});}
   if(a.kind==='setPathGate'){const gate=bs.get(a.behaviorId);check(gate?.kind==='path-gate'&&['open','closed','cycle'].includes(a.mode)&&Number.isFinite(a.holdSeconds)&&a.holdSeconds>=0&&a.holdSeconds<=10,'E_NATIVE_PATH',{...actx,behaviorId:a.behaviorId});}
   if(['setVelocity','applyImpulse','setPosition'].includes(a.kind))for(const key of ['vxVariableId','vyVariableId','xVariableId','yVariableId'])if(a[key]!==undefined)check(vars.get(a[key])?.type==='number','E_NATIVE_VARIABLE',{...actx,variableId:a[key]});
   if(a.kind==='compute'){check(vars.get(a.variableId)?.type==='number'&&['add','sub','mul','div','min','max','set','mod','floor','ceil','abs','clamp'].includes(a.op)&&(['floor','ceil','abs','clamp'].includes(a.op)||a.value!==undefined||a.operandVariableId!==undefined)&&(a.value===undefined||Number.isFinite(a.value))&&(!['div','mod'].includes(a.op)||a.operandVariableId!==undefined||a.value!==0)&&(a.operandVariableId===undefined||vars.get(a.operandVariableId)?.type==='number')&&(a.round===undefined||typeof a.round==='boolean')&&(a.op!=='clamp'||Number.isFinite(a.min)&&Number.isFinite(a.max)&&a.max>=a.min),'E_NATIVE_VARIABLE',{...actx,variableId:a.variableId});}
   if(a.behaviorId)check(a.kind==='spawnInGrid'?bs.get(a.behaviorId)?.kind==='merge-grid':['animate','stopAnimation'].includes(a.kind)?['animation','animation-sequence'].includes(bs.get(a.behaviorId)?.kind):bs.get(a.behaviorId)?.kind===({emit:'emitter',playAudio:'audio',setPathEdge:'path-network',setPathGate:'path-gate',startTimer:'timer',stopTimer:'timer',resetTimer:'timer'})[a.kind],'E_NATIVE_REFERENCE',{...actx,behaviorId:a.behaviorId,reason:'behavior_kind_mismatch'});}}
 for(const a of p.assets)check(exact(a,['id','hash','mime','bytes','rights','provenance'])&&/^sha256:[a-f0-9]{64}$/.test(a.hash)&&assetMimes.includes(a.mime)&&Number.isInteger(a.bytes)&&a.bytes>0&&a.bytes<=(a.mime==='font/woff2'?256000:1048576)&&typeof a.rights==='string'&&a.rights.length>0&&a.rights.length<=(a.mime==='font/woff2'?6144:2048),'E_NATIVE_ASSET',{assetId:a.id,mime:a.mime,reason:'invalid_asset_record'});
 if(!structural(p)){
  const issues=(structural.errors??[]).slice(0,3).map(e=>({path:e.instancePath,keyword:e.keyword,message:e.message}));
  check(false,'E_NATIVE_SCHEMA',{reason:'schema_mismatch',issues});
 }
 return p;
}
export function applyOperations(project,ops){
 check(Array.isArray(ops)&&ops.length>0&&ops.length<=limits.operations,'E_NATIVE_OPERATIONS',{count:Array.isArray(ops)?ops.length:null,max:limits.operations});const p=globalThis.structuredClone(project),effects={removed:[],dependencies:[],externalReferences:[],warnings:[]};
 const find=id=>{const c=p.components.find(c=>c.id===id);check(c,'E_NATIVE_REFERENCE',{componentId:id,reason:'component_not_found'});return c;};
 const move=(id,parentId,sceneId)=>{const g=graph(p),c=find(id),parent=g.byId.get(parentId);check(parentId===undefined||parent,'E_NATIVE_REFERENCE');if(parent)check(!g.subtree(id).includes(parentId),'E_NATIVE_CYCLE');c.transform=multiplyMatrix(parent?inverseMatrix(g.world(parentId)):identityMatrix(),g.world(id));if(parentId)c.parentId=parentId;else delete c.parentId;const destinationScene=parent?.sceneId??sceneId??c.sceneId;if(destinationScene!==c.sceneId){for(const childId of g.subtree(id))find(childId).sceneId=destinationScene;effects.warnings.push('Scene membership and lifecycle changed for the moved subtree.');}effects.warnings.push('World placement preserved; inherited clipping and opacity may change.');};
 const remove=ids=>{
  const deleted=new Set(ids),depends=value=>references(value).some(id=>deleted.has(id));
  const dependent=p.gameplay.filter(b=>deleted.has(b.id)||depends(b));dependent.forEach(b=>deleted.add(b.id));
  const eventDefs=p.events.filter(e=>deleted.has(e.id)||depends(e));eventDefs.forEach(e=>deleted.add(e.id));
  const bindings=[];
  for(const binding of p.eventBindings){
   // Losing an optional effect must not erase scoring, despawn or scene actions.
   // A deleted event or condition still invalidates the whole binding.
   if(deleted.has(binding.id)||deleted.has(binding.eventId)||depends(binding.condition)){bindings.push(binding);continue;}
   const remaining=binding.actions.filter(action=>!depends(action)),count=binding.actions.length-remaining.length;
   if(!remaining.length){bindings.push(binding);continue;}
   if(count){binding.actions=remaining;effects.warnings.push('Removed '+count+' dependent action(s) from '+binding.id+'; remaining actions retained.');}
  }
  const dependencies=[...dependent.map(b=>b.id),...eventDefs.map(e=>e.id),...bindings.map(b=>b.id)].filter(id=>!ids.includes(id));effects.dependencies.push(...dependencies);
  p.gameplay=p.gameplay.filter(b=>!deleted.has(b.id));p.events=p.events.filter(e=>!deleted.has(e.id));p.eventBindings=p.eventBindings.filter(b=>!bindings.includes(b));p.variables=p.variables.filter(v=>!deleted.has(v.id));p.components=p.components.filter(c=>!deleted.has(c.id));effects.removed.push(...ids);p.tombstones.push(...ids,...dependencies);
 };
 for(let opIndex=0;opIndex<ops.length;opIndex++){const op=ops[opIndex];try{const allowed={createScene:['scene'],renameScene:['id','label'],deleteScene:['id'],createComponent:['component'],renameComponent:['id','label'],setParameter:['id','key','value'],setTransform:['id','transform'],setPrototype:['id','value'],replaceAsset:['id','assetId','slotId'],registerAsset:['asset'],updateAsset:['asset'],deleteComponent:['ids','mode'],duplicateComponent:['id','newId'],reorderComponent:['id','order'],reparentComponent:['id','parentId','sceneId','order'],group:['ids','id','label'],ungroup:['id'],putVariable:['variable'],deleteVariable:['id'],putBehavior:['behavior'],deleteBehavior:['id'],putBinding:['binding'],deleteBinding:['id'],putEvent:['event'],deleteEvent:['id'],setStartScene:['id'],setStore:['url']}[op?.kind];check(allowed&&exact(op,['kind',...allowed]),'E_NATIVE_OPERATION',{opIndex,opKind:op?.kind,allowedKeys:allowed?['kind',...allowed]:undefined,reason:allowed?'invalid_operation_fields':'unknown_operation_kind'});
  if(op.kind==='deleteScene')check(p.scenes.some(s=>s.id===op.id),'E_NATIVE_REFERENCE',{sceneId:op.id,reason:'scene_not_found'});
  if(op.kind==='createScene')p.scenes.push(globalThis.structuredClone(op.scene));
  else if(op.kind==='renameScene'){const s=p.scenes.find(s=>s.id===op.id);check(s,'E_NATIVE_REFERENCE',{sceneId:op.id,reason:'scene_not_found'});s.label=op.label;}
  else if(op.kind==='deleteScene'){remove([op.id,...p.components.filter(c=>c.sceneId===op.id).map(c=>c.id)]);p.scenes=p.scenes.filter(s=>s.id!==op.id);}
  else if(op.kind==='createComponent'){const created=component(op.component);properties(contracts[created.contract].properties,created.parameters,{componentId:created.id,contract:created.contract});p.components.push(created);}
  else if(op.kind==='renameComponent')find(op.id).label=op.label;
  else if(op.kind==='setParameter'){const target=find(op.id);const spec=contracts[target.contract].properties;check(Object.hasOwn(spec,op.key),'E_NATIVE_PROPERTY',{componentId:op.id,contract:target.contract,key:op.key,allowedKeys:Object.keys(spec),reason:'unknown_property'});check(validateValue(spec[op.key],op.value),'E_NATIVE_PROPERTY',{componentId:op.id,contract:target.contract,key:op.key,value:previewVal(op.value),expectedType:spec[op.key].type,reason:'invalid_property_value'});target.parameters[op.key]=globalThis.structuredClone(op.value);}
  else if(op.kind==='registerAsset')p.assets.push(globalThis.structuredClone(op.asset));
  else if(op.kind==='updateAsset'){const index=p.assets.findIndex(asset=>asset.id===op.asset.id);check(index>=0,'E_NATIVE_REFERENCE',{assetId:op.asset.id,reason:'asset_not_found'});p.assets[index]=globalThis.structuredClone(op.asset);}
  else if(op.kind==='replaceAsset'){const c=find(op.id),slotId=op.slotId??'source';c.assetSlots=[...c.assetSlots.filter(slot=>slot.slotId!==slotId),{slotId,assetId:op.assetId}];}
  else if(op.kind==='setPrototype')find(op.id).prototype=op.value;
  else if(op.kind==='setTransform')find(op.id).transform=globalThis.structuredClone(op.transform);
  else if(op.kind==='reorderComponent')find(op.id).order=op.order;
  else if(op.kind==='reparentComponent'){move(op.id,op.parentId,op.sceneId);if(Object.hasOwn(op,'order'))find(op.id).order=op.order;}
  else if(op.kind==='group'){graph(p);check(Array.isArray(op.ids)&&op.ids.length>0,'E_NATIVE_SELECTION');const chosen=new Set(op.ids),selected=op.ids.map(find).filter(c=>{let a=c;while(a.parentId){if(chosen.has(a.parentId))return false;a=find(a.parentId);}return true;}),sceneId=selected[0].sceneId;check(selected.every(c=>c.sceneId===sceneId),'E_NATIVE_REFERENCE');const lineage=c=>{const result=[];while(c.parentId){result.push(c.parentId);c=find(c.parentId);}return result;},parentId=lineage(selected[0]).find(id=>selected.every(c=>lineage(c).includes(id)));p.components.push(component({id:op.id,label:op.label??'Group',contract:'native.group.v1',sceneId,...(parentId?{parentId}:{}),order:Math.max(...selected.map(c=>c.order))}));for(const c of selected)move(c.id,op.id);}
  else if(op.kind==='ungroup'){const c=find(op.id);check(c.contract==='native.group.v1','E_NATIVE_CONTRACT',{componentId:op.id,contract:c.contract,reason:'ungroup_requires_group'});for(const child of graph(p).children(c.id))move(child.id,c.parentId);remove([c.id]);}
  else if(op.kind==='deleteComponent'){check(['subtree','retainChildren'].includes(op.mode)&&Array.isArray(op.ids)&&op.ids.length,'E_NATIVE_DELETE');const g=graph(p),selected=new Set(op.ids);op.ids.forEach(find);const roots=[...new Set(op.ids)].filter(id=>{let c=find(id);while(c.parentId){if(selected.has(c.parentId))return false;c=find(c.parentId);}return true;});if(op.mode==='retainChildren')for(const id of roots)for(const child of g.children(id))move(child.id,find(id).parentId);remove(op.mode==='subtree'?roots.flatMap(id=>g.subtree(id)):roots);}
  else if(op.kind==='duplicateComponent'){const g=graph(p),ids=g.subtree(op.id);find(op.id);const remap=new Map(ids.map((id,i)=>[id,i?op.newId+'.'+i:op.newId]));const copied=p.gameplay.filter(b=>ids.includes(b.componentId));copied.forEach((b,i)=>remap.set(b.id,op.newId+'.behavior.'+i));const eventDefs=p.events.filter(e=>references(e).some(id=>remap.has(id)));eventDefs.forEach((e,i)=>remap.set(e.id,op.newId+'.event.'+i));const bindings=p.eventBindings.filter(b=>remap.has(b.eventId));bindings.forEach((b,i)=>remap.set(b.id,op.newId+'.binding.'+i));const remapValue=v=>Array.isArray(v)?v.map(remapValue):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,k==='tierPrototypeIds'&&Array.isArray(x)?x.map(id=>remap.get(id)??id):['id','parentId','componentId','otherId','prototypeId','behaviorId','eventId','boardId','networkBehaviorId','targetComponentId','anchorComponentId','followComponentId','followTargetId','targetId','destinationId','moveComponentId','joystickBehaviorId','aimJoystickBehaviorId','pairedGateId'].includes(k)&&remap.has(x)?remap.get(x):remapValue(x)])):v;p.components.push(...ids.map(id=>remapValue(find(id))));p.gameplay.push(...copied.map(remapValue));p.events.push(...eventDefs.map(remapValue));p.eventBindings.push(...bindings.map(remapValue));effects.externalReferences.push(...new Set([...ids.map(find),...copied,...eventDefs,...bindings].flatMap(references).filter(id=>!remap.has(id))));effects.warnings.push('Duplicate preserves the listed external references.');}
  else if(op.kind.startsWith('put')){const [collection,key]={putVariable:['variables','variable'],putBehavior:['gameplay','behavior'],putEvent:['events','event'],putBinding:['eventBindings','binding']}[op.kind],v=globalThis.structuredClone(op[key]);if(op.kind==='putBinding'&&v.event){check(exact(v,['id','event','condition','actions']),'E_NATIVE_BINDING',{bindingId:v.id});const eventId=v.id+'.event',event={...v.event,id:eventId},index=p.events.findIndex(e=>e.id===eventId);if(index<0)p.events.push(event);else p.events[index]=event;delete v.event;v.eventId=eventId;}const i=p[collection].findIndex(x=>x.id===v.id);if(i<0)p[collection].push(v);else p[collection][i]=v;}
  else if(['deleteVariable','deleteBehavior','deleteEvent','deleteBinding'].includes(op.kind)){const key={deleteVariable:'variables',deleteBehavior:'gameplay',deleteEvent:'events',deleteBinding:'eventBindings'}[op.kind];check(p[key].some(x=>x.id===op.id),'E_NATIVE_REFERENCE',{recordId:op.id,collection:key,reason:'record_not_found'});remove([op.id]);}
  else if(op.kind==='setStartScene')p.base.startScene=op.id;
  else if(op.kind==='setStore')p.base.storeUrl=op.url;
  }catch(error){
   if(error&&typeof error==='object'){
    const targetId=op?.id??op?.component?.id??op?.behavior?.id??op?.variable?.id??op?.event?.id??op?.binding?.id??op?.scene?.id;
    error.detail={opIndex,opKind:op?.kind,...(targetId?{targetId}:{}),...(error.detail??{})};
   }
   throw error;
  }
 }
 validateDocument(p);return {project:p,effects};
}

function validSlotMime(component,slot,mime){
 if(component.contract!=='native.mesh3d.v1'){
  if(slot==='font')return ['native.text.v1','native.button.v1'].includes(component.contract)&&mime==='font/woff2';
  if(slot==='source'&&['native.text.v1','native.button.v1'].includes(component.contract))return mime.startsWith('image/')||mime.startsWith('audio/');
  return slot==='source'&&mime.startsWith('image/');
 }
 if(!mesh3dSlots.includes(slot))return false;
 if(slot!=='source')return mime.startsWith('image/');
 return mime==='model/gltf-binary'||mime==='model/tora-mesh'&&component.parameters.primitive!=='model';
}
