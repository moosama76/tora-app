import {createHash} from 'node:crypto';
import {readFile,mkdir,rename,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {canonical} from '../../../packages/creative-project/src/canonical.ts';
import {parseAuthoringJson} from '../../../packages/creative-project/src/strict-json.ts';
import {check,exact,identifier,validateDocument} from './document.mjs';
import {contracts,behaviors,validateValue} from './contracts.mjs';
import {measurePixelText} from './pixel-text.mjs';
import {withProjectFileLock} from '../editor-state.mjs';
import {assertStorePath} from './store-path.mjs';

export const VARIANTS_FORMAT='tora-variants-1';
export const LANGUAGE_PATTERN=/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;
const RTL_LANGUAGE_PATTERN=/^(ar|fa|he|iw|ps|sd|ug|ur|yi)(?:-|$)/;
export const emptyVariantStore=()=>({format:VARIANTS_FORMAT,revision:0,variants:[]});
export const variantStoreHash=store=>'sha256:'+createHash('sha256').update(canonical(store)).digest('hex');
export const variantsPath=projectRoot=>resolve(projectRoot,'variants.json');
const overlayKeys=['id','label','preset','language','storeUrl','variables','texts','actionTexts','colors','behaviors','assets'];
const textKeys=['text','color','fontSize','fontFamily','direction'];
const colorKeys=['fill','stroke','hoverFill','pressedFill','skyColor','tintColor'];
const presets=['shorter-hook','easier-win','high-contrast-cta','locale','custom'];
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value);
const localizableAction=(action,visibleVariables)=>action?.kind==='floatingText'||action?.kind==='setComponent'&&action.key==='text'&&typeof action.value==='string'||action?.kind==='set'&&visibleVariables.has(action.variableId)&&typeof action.value==='string';
export function visibleStringVariables(project){
 const ids=new Set();for(const component of project?.components??[])if(component.contract==='native.text.v1')for(const match of component.parameters.text.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g))ids.add(match[1]);
 for(const binding of project?.eventBindings??[])for(const action of binding.actions)if(action.kind==='setComponent'&&action.key==='text'&&typeof action.value==='string')for(const match of action.value.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g))ids.add(match[1]);
 return ids;
}
const diagnostic=(code,variantId,recordId,reason)=>({code,variantId,...(recordId?{recordId}:{}),reason});

export function extractLocalizableStrings(project){
 const texts=Object.fromEntries(project.components.filter(component=>component.contract==='native.text.v1').map(component=>[component.id,component.parameters.text]));
 const actionTexts={},visibleVariables=visibleStringVariables(project);
 for(const binding of project.eventBindings)binding.actions.forEach((action,index)=>{if(localizableAction(action,visibleVariables))actionTexts[`${binding.id}:${index}`]=action.kind==='floatingText'?action.text:action.value;});
 return {texts,actionTexts};
}

function validateOverrideRecord(record,allowed,variantId,kind,diagnostics){
 if(!plain(record)){diagnostics.push(diagnostic('E_NATIVE_VARIANT',variantId,undefined,`${kind}_must_be_object`));return false;}
 let valid=true;
 for(const [key,value] of Object.entries(record)){
  if(!allowed.includes(key)){diagnostics.push(diagnostic('E_NATIVE_VARIANT',variantId,key,`unknown_${kind}_field`));valid=false;continue;}
  if(typeof value==='string'&&[...value].some(char=>{const code=char.codePointAt(0);return code<32||code===127;})&&!(kind==='text'&&key==='text')){diagnostics.push(diagnostic('E_NATIVE_VARIANT',variantId,key,'control_character'));valid=false;}
 }
 return valid;
}

export function validateVariantStore(store,baseProject,{failOnOrphans=false,failOnIncomplete=true}={}){
 const diagnostics=[],orphans=[],incomplete=[];
 if(!plain(store)||!exact(store,['format','revision','variants'])||store.format!==VARIANTS_FORMAT||!Number.isSafeInteger(store.revision)||store.revision<0||!Array.isArray(store.variants)||store.variants.length>128){
  return {valid:false,orphans,incomplete,diagnostics:[diagnostic('E_NATIVE_VARIANT_STORE',undefined,undefined,'invalid_store')]};
 }
 const ids=new Set(),components=new Map((baseProject?.components??[]).map(component=>[component.id,component])),variables=new Map((baseProject?.variables??[]).map(variable=>[variable.id,variable])),behaviorMap=new Map((baseProject?.gameplay??[]).map(behavior=>[behavior.id,behavior])),bindings=new Map((baseProject?.eventBindings??[]).map(binding=>[binding.id,binding])),assets=new Map((baseProject?.assets??[]).map(asset=>[asset.id,asset])),visibleVariables=visibleStringVariables(baseProject??{});
 for(const variant of store.variants){
  const id=variant?.id;
  if(!plain(variant)||!exact(variant,overlayKeys)||typeof id!=='string'||id==='base'||!/^[a-z][a-z0-9-]{1,47}$/.test(id)||ids.has(id)||typeof variant.label!=='string'||!variant.label.trim()||variant.label.length>60){
   diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_identity'));continue;
  }
  ids.add(id);
  if(variant.preset!==undefined&&!presets.includes(variant.preset))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_preset'));
  if(variant.language!==undefined&&(typeof variant.language!=='string'||variant.language.length>16||!LANGUAGE_PATTERN.test(variant.language)))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_language'));
  if(variant.storeUrl!==undefined&&(typeof variant.storeUrl!=='string'||!/^https:\/\/(play\.google\.com\/store\/apps\/details\?id=[a-zA-Z0-9._-]+|apps\.apple\.com\/[a-zA-Z0-9/._?=&-]+)$/.test(variant.storeUrl)))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_store_url'));
  if(variant.variables!==undefined){
   if(!plain(variant.variables))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_variables'));
   else for(const [recordId,value] of Object.entries(variant.variables)){
    const variable=variables.get(recordId);
    if(!variable){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_variable'));continue;}
    if(typeof value!==variable.type||variable.type==='number'&&!Number.isFinite(value)||typeof value==='string'&&value.length>512)diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,'invalid_variable_value'));
   }
  }
  if(variant.texts!==undefined){
   if(!plain(variant.texts))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_texts'));
   else for(const [recordId,override] of Object.entries(variant.texts)){
    const component=components.get(recordId);
    if(component?.contract!=='native.text.v1'){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_text_component'));continue;}
    if(!validateOverrideRecord(override,textKeys,id,'text',diagnostics))continue;
    for(const [key,value] of Object.entries(override))if(!validateValue(contracts['native.text.v1'].properties[key],value))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,`invalid_${key}`));
   }
  }
  if(variant.actionTexts!==undefined){
   if(!plain(variant.actionTexts))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_action_texts'));
   else for(const [recordId,value] of Object.entries(variant.actionTexts)){
    const separator=recordId.lastIndexOf(':'),binding=bindings.get(recordId.slice(0,separator)),actionIndex=Number(recordId.slice(separator+1)),action=binding?.actions[actionIndex];
    if(separator<1||!Number.isInteger(actionIndex)||!localizableAction(action,visibleVariables)){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_text_action'));continue;}
    if(typeof value!=='string'||value.length>512)diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,'invalid_action_text'));
   }
  }
  if(variant.colors!==undefined){
   if(!plain(variant.colors))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_colors'));
   else for(const [recordId,override] of Object.entries(variant.colors)){
    const component=components.get(recordId);
    if(!component){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_color_component'));continue;}
    if(!validateOverrideRecord(override,colorKeys,id,'color',diagnostics))continue;
    for(const [key,value] of Object.entries(override))if(!component.contract||!contracts[component.contract].properties[key]||!validateValue(contracts[component.contract].properties[key],value))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,`invalid_${key}`));
   }
  }
  if(variant.behaviors!==undefined){
   if(!plain(variant.behaviors))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_behaviors'));
   else for(const [recordId,override] of Object.entries(variant.behaviors)){
    const behavior=behaviorMap.get(recordId);
    if(!behavior){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_behavior'));continue;}
    if(!plain(override)){diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,'invalid_behavior_override'));continue;}
    for(const [key,value] of Object.entries(override))if(!Object.hasOwn(behaviors[behavior.kind],key)||!validateValue(behaviors[behavior.kind][key],value))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,`invalid_${key}`));
   }
  }
  if(variant.assets!==undefined){
   if(!plain(variant.assets))diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,undefined,'invalid_assets'));
   else for(const [recordId,override] of Object.entries(variant.assets)){
    const component=components.get(recordId),asset=plain(override)?assets.get(override.assetId):undefined;
    if(!component){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_asset_component'));continue;}
    if(!asset){orphans.push(diagnostic('E_NATIVE_VARIANT_ORPHAN',id,recordId,'missing_asset'));continue;}
    if(!exact(override,['slotId','assetId'])||!identifier(override.assetId)||override.slotId!==undefined&&typeof override.slotId!=='string')diagnostics.push(diagnostic('E_NATIVE_VARIANT',id,recordId,'invalid_asset_override'));
   }
  }
  if(variant.preset==='locale'&&variant.language){
   const extracted=extractLocalizableStrings(baseProject);
   for(const recordId of Object.keys(extracted.texts))if(typeof variant.texts?.[recordId]?.text!=='string')incomplete.push(diagnostic('E_NATIVE_VARIANT_INCOMPLETE',id,recordId,'missing_text_translation'));
   for(const recordId of Object.keys(extracted.actionTexts))if(typeof variant.actionTexts?.[recordId]!=='string')incomplete.push(diagnostic('E_NATIVE_VARIANT_INCOMPLETE',id,recordId,'missing_action_translation'));
   for(const variableId of visibleVariables)if(variables.get(variableId)?.type==='string'&&typeof variant.variables?.[variableId]!=='string')incomplete.push(diagnostic('E_NATIVE_VARIANT_INCOMPLETE',id,variableId,'missing_variable_translation'));
  }
 }
 if(failOnIncomplete)diagnostics.push(...incomplete);
 if(failOnOrphans)diagnostics.push(...orphans);
 return {valid:diagnostics.length===0,orphans,incomplete,diagnostics};
}

export function assertVariantStore(store,baseProject,options){
 const report=validateVariantStore(store,baseProject,options);
 check(report.valid,'E_NATIVE_VARIANT',report);
 return store;
}

export function materializeVariant(baseProject,variant){
 validateDocument(baseProject);
 assertVariantStore({format:VARIANTS_FORMAT,revision:0,variants:[variant]},baseProject,{failOnOrphans:true,failOnIncomplete:true});
 const project=globalThis.structuredClone(baseProject),components=new Map(project.components.map(component=>[component.id,component]));
 if(variant.language)project.creativeBrief.language=variant.language;
 if(variant.storeUrl!==undefined)project.base.storeUrl=variant.storeUrl;
 for(const [id,value] of Object.entries(variant.variables??{}))project.variables.find(variable=>variable.id===id).initial=value;
 for(const [id,override] of Object.entries(variant.texts??{}))Object.assign(components.get(id).parameters,globalThis.structuredClone(override));
 for(const [key,text] of Object.entries(variant.actionTexts??{})){
  const separator=key.lastIndexOf(':'),binding=project.eventBindings.find(item=>item.id===key.slice(0,separator)),action=binding.actions[Number(key.slice(separator+1))];
  if(action.kind==='floatingText')action.text=text;else action.value=text;
 }
 for(const [id,override] of Object.entries(variant.colors??{}))Object.assign(components.get(id).parameters,globalThis.structuredClone(override));
 for(const [id,override] of Object.entries(variant.behaviors??{}))Object.assign(project.gameplay.find(behavior=>behavior.id===id).parameters,globalThis.structuredClone(override));
 for(const [id,override] of Object.entries(variant.assets??{})){
  const component=components.get(id),slotId=override.slotId??'source',slot=component.assetSlots.find(item=>item.slotId===slotId);
  if(slot)slot.assetId=override.assetId;else component.assetSlots.push({slotId,assetId:override.assetId});
 }
 const variableValues=new Map();
 for(const variable of project.variables)variableValues.set(variable.id,[String(variable.initial??'')]);
 for(const binding of project.eventBindings)for(const action of binding.actions)if(action.kind==='set'&&typeof action.value==='string'&&variableValues.has(action.variableId))variableValues.get(action.variableId).push(action.value);
 const expandedTexts=raw=>{
  const text=String(raw??''),refs=[...text.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g)].map(match=>match[1]);
  const staticOnly=text.replace(/\{\{[a-z0-9_.-]+\}\}/g,'');
  return [staticOnly,...refs.flatMap(ref=>variableValues.get(ref)??[])];
 };
 const pixelComponents=project.components.filter(component=>component.contract==='native.text.v1'&&component.parameters.fontFamily==='pixel');
 let anyPixelFallback=false;
 for(const component of pixelComponents){
  const dynamic=project.eventBindings.flatMap(binding=>binding.actions).filter(action=>action.kind==='setComponent'&&action.componentId===component.id&&action.key==='text'&&typeof action.value==='string').map(action=>action.value);
  if([component.parameters.text,...dynamic].flatMap(expandedTexts).some(text=>measurePixelText(text,component.parameters).unsupportedChars.length>0)){component.parameters.fontFamily='sans-serif';anyPixelFallback=true;}
 }
 if(anyPixelFallback&&(variant.preset==='locale'||Boolean(variant.language)))for(const component of pixelComponents)component.parameters.fontFamily='sans-serif';
 return validateDocument(project);
}

export function createLocaleVariant(baseProject,{id,label,language,texts={},actionTexts={},variables={},storeUrl,direction}={}){
 const resolvedDirection=direction??(typeof language==='string'&&RTL_LANGUAGE_PATTERN.test(language)?'rtl':undefined);
 const overrides={};for(const [componentId,text] of Object.entries(texts))overrides[componentId]={text,...(resolvedDirection?{direction:resolvedDirection}:{})};
 return {id,label:label??id,preset:'locale',language,...(storeUrl!==undefined?{storeUrl}:{}),variables:{...variables},texts:overrides,actionTexts:{...actionTexts}};
}

export function createPresetOverlay(baseProject,{id,label,preset='custom',...options}={}){
 if(preset==='locale')return createLocaleVariant(baseProject,{id,label,...options});
 const variant={id,label:label??id,preset};
 if(preset==='high-contrast-cta'){
  const eventsById=new Map((baseProject.events??[]).map(event=>[event.id,event]));
  const storeButtons=new Set((baseProject.eventBindings??[]).filter(binding=>binding.actions.some(action=>action.kind==='store')).map(binding=>eventsById.get(binding.eventId)).filter(event=>event?.kind==='click').map(event=>event.componentId));
  const targets=baseProject.components.filter(component=>component.contract==='native.button.v1'&&(storeButtons.size?storeButtons.has(component.id):true));
  if(targets.length)variant.colors=Object.fromEntries(targets.map(component=>[component.id,{fill:'#ffc857',hoverFill:'#ffdf88',pressedFill:'#e6a93d',stroke:'#193b46'}]));
 }
 if(preset==='shorter-hook'){
  const hintTexts=baseProject.components.filter(component=>component.contract==='native.text.v1'&&/hint|instruction|prompt/i.test(component.id));
  if(hintTexts.length)variant.texts=Object.fromEntries(hintTexts.map(component=>[component.id,{text:options.text??'PLAY NOW'}]));
 }
 if(preset==='easier-win'){
  const deadlines=baseProject.gameplay.filter(behavior=>behavior.kind==='timer'&&!behavior.parameters.repeat);
  if(deadlines.length)variant.behaviors=Object.fromEntries(deadlines.map(behavior=>[behavior.id,{seconds:Math.min(120,behavior.parameters.seconds*1.5)}]));
 }
 const extras=Object.fromEntries(Object.entries(options).filter(([key,value])=>value!==undefined&&overlayKeys.includes(key)&&!['id','label','preset'].includes(key)));
 return {...variant,...extras};
}

export async function readVariants(projectRoot,baseProject){
 await assertStorePath(projectRoot);
 const path=variantsPath(projectRoot);
 await assertStorePath(path);
 let store;
 try{store=parseAuthoringJson(await readFile(path,'utf8'));}catch(error){if(error.code==='ENOENT')return emptyVariantStore();throw error;}
 assertVariantStore(store,baseProject,{failOnOrphans:false,failOnIncomplete:false});
 return store;
}

export async function updateVariants(projectRoot,baseProject,expectedRevision,update){
 await assertStorePath(projectRoot);
 const path=variantsPath(projectRoot);
 await assertStorePath(path);
 return withProjectFileLock(path+'.lock',async()=>{
  const current=await readVariants(projectRoot,baseProject);
  check(expectedRevision===undefined||current.revision===expectedRevision,'E_NATIVE_STALE');
  const variants=update(globalThis.structuredClone(current))??current;
  const next={format:VARIANTS_FORMAT,revision:current.revision+1,variants:variants.variants??variants};
  assertVariantStore(next,baseProject,{failOnOrphans:false,failOnIncomplete:true});
  await mkdir(projectRoot,{recursive:true});
  const temporary=path+'.'+createHash('sha256').update(JSON.stringify(next)+Math.random()).digest('hex').slice(0,16)+'.tmp';
  try{await writeFile(temporary,JSON.stringify(next),{flag:'wx'});await rename(temporary,path);}finally{await rm(temporary,{force:true});}
  return next;
 });
}
