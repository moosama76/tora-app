import {behaviors,contracts,validateValue} from './contracts.mjs';
import {validateDocument} from './document.mjs';
import {measurePixelText} from './pixel-text.mjs';

const COLOR_KEYS=new Set(['fill','stroke','hoverFill','pressedFill','skyColor','tintColor','color','panelFill','panelStroke']);
const STORE_URL_RE=/^https:\/\/(play\.google\.com\/store\/apps\/details\?id=[a-zA-Z0-9._-]+|apps\.apple\.com\/[a-zA-Z0-9/._?=&-]+)$/;

function check(condition,code){
 if(!condition)throw Error(code);
}

function humanizeId(raw){
 const tail=String(raw??'').split('.').filter(part=>part&&!['starter','scene','harvest','salvage','sort','ui','hud','label','text','btn','button','bg','group','placement'].includes(part.toLowerCase()));
 const source=(tail.length?tail.slice(-2):String(raw??'item').split('.').slice(-2)).join(' ');
 const spaced=source.replace(/[-_]+/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\s+/g,' ').trim();
 return spaced?spaced[0].toUpperCase()+spaced.slice(1):'Element';
}

function sceneMoment(scene){
 if(!scene)return 'opening';
 if(scene.role==='end-card')return /fail|loss|timeout/i.test(scene.id)?'timeout':'end-card';
 return 'opening';
}

function sceneFriendlyLabel(scene){
 if(!scene)return 'Gameplay';
 if(scene.role==='end-card'){
  return /fail|loss|timeout/i.test(scene.id)?'Time\'s Up Screen':'Win Screen';
 }
 const label=typeof scene.label==='string'&&scene.label.trim()?scene.label.trim():'';
 return label&&!/^scene\./i.test(label)?label:'Gameplay';
}

function storeButtonComponentIds(project){
 const eventsById=new Map((project.events??[]).map(event=>[event.id,event]));
 const componentsById=new Map((project.components??[]).map(component=>[component.id,component]));
 const ids=new Set();
 for(const binding of project.eventBindings??[]){
  if(!binding.actions?.some(action=>action.kind==='store'))continue;
  const event=eventsById.get(binding.eventId);
  if(event?.kind==='click'&&event.componentId&&componentsById.get(event.componentId)?.contract==='native.button.v1')ids.add(event.componentId);
 }
 return ids;
}

function shiftHexColor(hex,delta){
 if(typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex))return hex;
 const clamp=v=>Math.max(0,Math.min(255,Math.round(v)));
 const r=clamp(parseInt(hex.slice(1,3),16)+delta);
 const g=clamp(parseInt(hex.slice(3,5),16)+delta);
 const b=clamp(parseInt(hex.slice(5,7),16)+delta);
 return '#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('');
}

function textRoleLabel(component,scene,storeButtons){
 const moment=sceneMoment(scene);
 const suffix=moment==='timeout'?' (Time\'s up)':moment==='end-card'?' (Win)':'';
 if(component.parentId&&storeButtons.has(component.parentId))return 'Install button'+suffix;
 const id=component.id||'';
 if(/cta/i.test(id))return 'Install button'+suffix;
 if(/hint|instruction|prompt/i.test(id))return 'Opening prompt';
 if(/title|headline|heading/i.test(id))return (moment==='timeout'?'Time\'s up headline':moment==='end-card'?'Win headline':'Title');
 if(/reward|message|caption|subtitle|sub/i.test(id))return (moment==='timeout'?'Time\'s up message':moment==='end-card'?'Win message':'Subtitle');
 if(component.label&&component.label!==component.id&&!/^[a-z0-9_.-]+\.[a-z0-9_.-]+$/i.test(component.label))return component.label;
 return humanizeId(id);
}

export function summarizeQuickEdit(project){
 const scenesById=new Map((project.scenes??[]).map(scene=>[scene.id,scene]));
 const storeButtons=storeButtonComponentIds(project);
 const componentsById=new Map((project.components??[]).map(component=>[component.id,component]));
 const assetsById=new Map((project.assets??[]).map(asset=>[asset.id,asset]));
 const scenes=(project.scenes??[]).map(scene=>({
  id:scene.id,
  label:sceneFriendlyLabel(scene),
  role:scene.role,
  moment:sceneMoment(scene),
 }));

 const texts=[];
 const colors=[];
 const seenColorKeys=new Set();

 const pushColor=entry=>{
  const key=`${entry.componentId}:${entry.key}`;
  if(seenColorKeys.has(key))return;
  seenColorKeys.add(key);
  colors.push(entry);
 };

 for(const component of project.components??[]){
  const scene=scenesById.get(component.sceneId);
  const moment=sceneMoment(scene);
  if(component.contract==='native.text.v1'){
   const text=String(component.parameters?.text??'');
   const isCta=Boolean(component.parentId&&storeButtons.has(component.parentId))||/cta/i.test(component.id);
   texts.push({
    id:component.id,
    sceneId:component.sceneId,
    sceneLabel:sceneFriendlyLabel(scene),
    moment,
    parentId:component.parentId??null,
    componentIds:component.parentId&&storeButtons.has(component.parentId)?[component.parentId,component.id]:[component.id],
    roleLabel:textRoleLabel(component,scene,storeButtons),
    isCta,
    text,
    color:component.parameters?.color??'#ffffff',
    fontSize:component.parameters?.fontSize??24,
    fontFamily:component.parameters?.fontFamily??'sans-serif',
    fontAssetId:component.assetSlots?.find(slot=>slot.slotId==='font')?.assetId
     ?? (component.parentId?componentsById.get(component.parentId)?.assetSlots?.find(slot=>slot.slotId==='font')?.assetId:undefined)
     ?? null,
    isPixelFont:component.parameters?.fontFamily==='pixel',
    hasPlaceholder:/\{\{[^}]+\}\}/.test(text),
    maxLength:isCta?24:120,
   });
  }else if(component.contract==='native.button.v1'){
   const isCta=storeButtons.has(component.id);
   const suffix=moment==='timeout'?' (Time\'s up)':moment==='end-card'?' (Win)':'';
   if(typeof component.parameters?.fill==='string'){
    pushColor({
     componentId:component.id,
     sceneId:component.sceneId,
     sceneLabel:sceneFriendlyLabel(scene),
     moment,
     key:'fill',
     value:component.parameters.fill,
     roleLabel:isCta?`Install button color${suffix}`:`${humanizeId(component.id)} button color`,
     isCta,
     syncButtonStates:true,
    });
   }
  }else if(component.contract==='native.stage3d.v1'){
   if(typeof component.parameters?.skyColor==='string'){
    pushColor({
     componentId:component.id,
     sceneId:component.sceneId,
     sceneLabel:sceneFriendlyLabel(scene),
     moment,
     key:'skyColor',
     value:component.parameters.skyColor,
     roleLabel:`3D Sky color (${sceneFriendlyLabel(scene)})`,
     isCta:false,
     syncButtonStates:false,
    });
   }
  }else if(component.contract==='native.rectangle.v1'){
   const w=Number(component.parameters?.width??0),h=Number(component.parameters?.height??0);
   const isBackdrop=(w>=300&&h>=400)||/(?:backdrop|background|^bg$|\.bg$)/i.test(component.id);
   if(isBackdrop&&typeof component.parameters?.fill==='string'){
    pushColor({
     componentId:component.id,
     sceneId:component.sceneId,
     sceneLabel:sceneFriendlyLabel(scene),
     moment,
     key:'fill',
     value:component.parameters.fill,
     roleLabel:`Background color (${sceneFriendlyLabel(scene)})`,
     isCta:false,
     syncButtonStates:false,
    });
   }
  }
 }

 // Sort CTA texts & colors near the top of their sections for fast UA editing.
 texts.sort((a,b)=>Number(b.isCta)-Number(a.isCta));
 colors.sort((a,b)=>Number(b.isCta)-Number(a.isCta));

 const timings=[];
 for(const behavior of project.gameplay??[]){
  if(behavior.kind==='timer'&&!behavior.parameters?.repeat&&Number(behavior.parameters?.seconds)>=3){
   const isDeadline=/deadline|timeout|round|countdown/i.test(behavior.id);
   const secs=Number(behavior.parameters.seconds);
   timings.push({
    behaviorId:behavior.id,
    componentId:behavior.componentId,
    roleLabel:isDeadline?'Round duration (seconds)':`${humanizeId(behavior.id)} (seconds)`,
    seconds:secs,
    min:Math.min(5,Math.max(1,Math.floor(secs))),
    max:120,
    step:1,
   });
  }
 }

 const audioBehaviorByComponent=new Map();
 for(const behavior of project.gameplay??[]){
  if(behavior.kind==='audio')audioBehaviorByComponent.set(behavior.componentId,behavior);
 }

 const mediaByAsset=new Map();
 for(const component of project.components??[]){
  for(const slot of component.assetSlots??[]){
   const asset=assetsById.get(slot.assetId);
   if(!asset||slot.slotId==='font'||asset.mime.startsWith('font/'))continue;
   const kind=asset.mime.startsWith('image/')?'image':asset.mime.startsWith('audio/')?'audio':'model3d';
   const audioBehavior=audioBehaviorByComponent.get(component.id);
   const mapKey=`${asset.id}:${slot.slotId}`;
   let entry=mediaByAsset.get(mapKey);
   if(!entry){
    const roleHint=audioBehavior?.parameters?.role;
    const roleLabel=kind==='audio'&&roleHint
     ? `${roleHint[0].toUpperCase()+roleHint.slice(1)} sound`
     : humanizeId(asset.id);
    entry={
     assetId:asset.id,
     slotId:slot.slotId,
     kind,
     mime:asset.mime,
     bytes:asset.bytes,
     roleLabel,
     componentIds:[],
     behaviorId:audioBehavior?.id??null,
     volume:audioBehavior?Number(audioBehavior.parameters?.volume??0.5):null,
    };
    mediaByAsset.set(mapKey,entry);
   }
   if(!entry.componentIds.includes(component.id))entry.componentIds.push(component.id);
  }
 }

 return {
  storeUrl:project.base?.storeUrl??'',
  scenes,
  texts,
  colors,
  timings,
  media:[...mediaByAsset.values()],
  fonts:(project.assets??[]).filter(asset=>asset.mime==='font/woff2').map(asset=>({id:asset.id,bytes:asset.bytes,label:humanizeId(asset.id)})),
 };
}

export function buildQuickEditOperations(project,edits){
 check(Array.isArray(edits)&&edits.length>=1&&edits.length<=32,'E_QUICK_EDIT_ARGUMENT');
 const componentsById=new Map((project.components??[]).map(component=>[component.id,component]));
 const behaviorsById=new Map((project.gameplay??[]).map(behavior=>[behavior.id,behavior]));
 const assetsById=new Map((project.assets??[]).map(asset=>[asset.id,asset]));
 const operations=[];

 for(const edit of edits){
  check(edit&&typeof edit==='object'&&!Array.isArray(edit),'E_QUICK_EDIT_ARGUMENT');
  if(edit.kind==='text'){
   const component=componentsById.get(edit.componentId);
   check(component?.contract==='native.text.v1','E_QUICK_EDIT_TARGET');
   const props=contracts['native.text.v1'].properties;
   if(edit.text!==undefined){
    check(typeof edit.text==='string'&&validateValue(props.text,edit.text),'E_REVIEW_VALUE');
    operations.push({kind:'setParameter',id:component.id,key:'text',value:edit.text});
    if(component.parameters?.fontFamily==='pixel'&&edit.autoFallbackFont!==false){
     const measured=measurePixelText(edit.text,component.parameters);
     if(measured.unsupportedChars.length>0){
      operations.push({kind:'setParameter',id:component.id,key:'fontFamily',value:'sans-serif'});
     }
    }
   }
   if(edit.color!==undefined){
    check(validateValue(props.color,edit.color),'E_REVIEW_VALUE');
    operations.push({kind:'setParameter',id:component.id,key:'color',value:edit.color});
   }
   if(edit.fontSize!==undefined){
    check(validateValue(props.fontSize,edit.fontSize),'E_REVIEW_VALUE');
    operations.push({kind:'setParameter',id:component.id,key:'fontSize',value:edit.fontSize});
   }
  }else if(edit.kind==='color'){
   const component=componentsById.get(edit.componentId);
   check(component,'E_QUICK_EDIT_TARGET');
   check(COLOR_KEYS.has(edit.key),'E_QUICK_EDIT_ARGUMENT');
   const spec=contracts[component.contract]?.properties?.[edit.key];
   check(spec&&validateValue(spec,edit.value),'E_REVIEW_VALUE');
   operations.push({kind:'setParameter',id:component.id,key:edit.key,value:edit.value});
   if(component.contract==='native.button.v1'&&edit.key==='fill'&&edit.syncButtonStates!==false&&/^#[0-9a-f]{6}$/i.test(edit.value)){
    operations.push({kind:'setParameter',id:component.id,key:'hoverFill',value:shiftHexColor(edit.value,18)});
    operations.push({kind:'setParameter',id:component.id,key:'pressedFill',value:shiftHexColor(edit.value,-20)});
   }
  }else if(edit.kind==='timing'){
   const behavior=behaviorsById.get(edit.behaviorId);
   check(behavior?.kind==='timer','E_QUICK_EDIT_TARGET');
   check(validateValue(behaviors.timer.seconds,edit.seconds),'E_REVIEW_VALUE');
   operations.push({
    kind:'putBehavior',
    behavior:{...globalThis.structuredClone(behavior),parameters:{...behavior.parameters,seconds:edit.seconds}},
   });
  }else if(edit.kind==='audioVolume'){
   const behavior=behaviorsById.get(edit.behaviorId);
   check(behavior?.kind==='audio','E_QUICK_EDIT_TARGET');
   check(validateValue(behaviors.audio.volume,edit.volume),'E_REVIEW_VALUE');
   operations.push({
    kind:'putBehavior',
    behavior:{...globalThis.structuredClone(behavior),parameters:{...behavior.parameters,volume:edit.volume}},
   });
  }else if(edit.kind==='replaceAsset'){
   check(assetsById.has(edit.assetId),'E_QUICK_EDIT_TARGET');
   const ids=Array.isArray(edit.componentIds)?edit.componentIds:[edit.componentId];
   check(ids.length>=1&&ids.length<=64,'E_QUICK_EDIT_ARGUMENT');
   const slotId=edit.slotId??'source';
   check(typeof slotId==='string'&&slotId.length>0&&slotId.length<=64,'E_QUICK_EDIT_ARGUMENT');
   for(const componentId of ids){
    check(componentsById.has(componentId),'E_QUICK_EDIT_TARGET');
    operations.push({kind:'replaceAsset',id:componentId,slotId,assetId:edit.assetId});
   }
  }else if(edit.kind==='storeUrl'){
   check(typeof edit.url==='string'&&(edit.url===''||STORE_URL_RE.test(edit.url)),'E_NATIVE_STORE');
   operations.push({kind:'setStore',url:edit.url});
  }else{
   check(false,'E_QUICK_EDIT_ARGUMENT');
  }
 }
 check(operations.length>0,'E_REVIEW_NO_CHANGE');
 return operations;
}

export function applyQuickEditInMemory(project,edits){
 const operations=buildQuickEditOperations(project,edits);
 const next=globalThis.structuredClone(project);
 const components=new Map((next.components??[]).map(c=>[c.id,c]));
 const behaviorsMap=new Map((next.gameplay??[]).map(b=>[b.id,b]));
 for(const op of operations){
  if(op.kind==='setParameter'){
   components.get(op.id).parameters[op.key]=globalThis.structuredClone(op.value);
  }else if(op.kind==='putBehavior'){
   const index=next.gameplay.findIndex(b=>b.id===op.behavior.id);
   if(index>=0)next.gameplay[index]=globalThis.structuredClone(op.behavior);
   else next.gameplay.push(globalThis.structuredClone(op.behavior));
   behaviorsMap.set(op.behavior.id,op.behavior);
  }else if(op.kind==='replaceAsset'){
   const c=components.get(op.id);
   c.assetSlots=[...(c.assetSlots??[]).filter(slot=>slot.slotId!==op.slotId),{slotId:op.slotId,assetId:op.assetId}];
  }else if(op.kind==='setStore'){
   next.base.storeUrl=op.url;
  }
 }
 return {project:validateDocument(next),operations};
}
