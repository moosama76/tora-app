/* global ToraNative,document,variantProject,baseProject,sharedImages */
/* global rt:writable */
import test from 'node:test';
import process from 'node:process';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHarvestConcept} from '../../scripts/lean/native/author-harvest.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {NativeAgentTools} from '../../scripts/lean/native/agent-tools.mjs';
import {createLocaleVariant,createPresetOverlay,extractLocalizableStrings,materializeVariant,validateVariantStore} from '../../scripts/lean/native/variants.mjs';
import {exportProjectFile,importProjectFile} from '../../scripts/lean/native/local-bundle.mjs';
import {lowerAssets} from '../../scripts/lean/native/assets.mjs';
import {reviewRuntimeBundle} from '../../scripts/lean/native/compiler.mjs';
import {hash} from '../../scripts/lean/native/compiler.mjs';
import {closeSharedBrowser} from '../../scripts/lean/native/browser-pool.mjs';
import {strategicConcept} from '../helpers/native-concept.mjs';

const run=promisify(execFile);
const jaCopy=new Map([
 ['Tiny Harvest','タイニーハーベスト'],['Swipe to match','スワイプでそろえる'],['GROW YOUR FARM','ファームを育てる'],['Well done!','よくできました'],
 ['Try another swap','もう一度スワップ'],['Try again','もう一度'],['Orchard growing!',' orchardが育っています'],['Crops blooming!','作物が咲いています'],
 ['FARM RESTORED!','ファーム完成！'],['WELL DONE!','よくできました！'],['RESTORED!','完成！'],['TIME IS UP!','時間切れ！'],['MATCH 3 CROPS','作物を3つそろえる'],
]);
function translation(text,language,index){
 const value=String(text);if(/^\s*\{\{[a-z0-9_.-]+\}\}(?:\s*\/\s*\d+)?\s*$/.test(value))return value;
 if(/^\s*[\d\s/.,:%+\-x]+\s*$/i.test(value))return value;
 return jaCopy.get(value)??(language==='ja'?`日本語 ${index}`:`Sortiert ${index}`);
}
function locale(project,id,language){
 const extracted=extractLocalizableStrings(project),texts={},actionTexts={},variables={};let index=0;
 for(const [key,value]of Object.entries(extracted.texts))texts[key]=translation(value,language,index++);
 for(const [key,value]of Object.entries(extracted.actionTexts))actionTexts[key]=translation(value,language,index++);
 const visible=new Set(project.components.filter(component=>component.contract==='native.text.v1').flatMap(component=>[...component.parameters.text.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g)].map(match=>match[1])));
 for(const variable of project.variables)if(variable.type==='string'&&visible.has(variable.id))variables[variable.id]=translation(variable.initial,language,index++);
 return createLocaleVariant(project,{id,label:id==='ja'?'日本語 (ja)':'Deutsch (de)',language,texts,actionTexts,variables,storeUrl:'https://play.google.com/store/apps/details?id=com.tora.'+id});
}
async function harvestFixture(t){
 await mkdir('.tora',{recursive:true});const root=await mkdtemp(resolve('.tora/variant-acceptance-'));t.after(()=>rm(root,{recursive:true,force:true}));
 t.after(()=>closeSharedBrowser());const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store)),tools=new NativeAgentTools(service),concept=await createHarvestConcept();concept.product.storeUrl='https://play.google.com/store/apps/details?id=com.tora.harvest';
 const composed=await tools.run({command:'compose',id:'harvest-locales',name:'Tiny Harvest',concept}),current=await service.read('harvest-locales',composed.expected.revisionId);
 return {root,store,service,tools,current};
}

test('locale overlays cover component, variable and runtime copy with deterministic pixel fallback',async()=>{
 const concept=await createHarvestConcept(),composition=(await import('../../scripts/lean/native/concept.mjs')).composeNativeConcept(concept),project=(await import('../../scripts/lean/native/document.mjs')).applyOperations((await import('../../scripts/lean/native/document.mjs')).emptyProject({id:'locale-unit',name:'Locale'}),composition.operations).project;
 const variant=locale(project,'ja','ja'),materialized=materializeVariant(project,variant),validation=validateVariantStore({format:'tora-variants-1',revision:0,variants:[variant]},project,{failOnOrphans:true});
 assert.equal(validation.valid,true,JSON.stringify(validation));assert.equal(materialized.creativeBrief.language,'ja');assert.equal(materialized.base.storeUrl,variant.storeUrl);
 for(const component of materialized.components.filter(component=>component.contract==='native.text.v1'))assert.notEqual(component.parameters.fontFamily,'pixel');
 assert.equal(materialized.eventBindings.find(binding=>binding.id==='harvest.deadline.cta').actions.find(action=>action.key==='text').value,'時間切れ！');
 const incomplete={...variant,actionTexts:{...variant.actionTexts}};delete incomplete.actionTexts[Object.keys(incomplete.actionTexts)[0]];assert.equal(validateVariantStore({format:'tora-variants-1',revision:0,variants:[incomplete]},project).valid,false);
});

test('Japanese Tiny Harvest survives v2 import and concurrent HTML/ZIP matrix QA with preview parity',async t=>{
 const {root,store,service,current}=await harvestFixture(t),ja=locale(current.project,'ja','ja'),de=locale(current.project,'de','de');
 await service.upsertVariant(current.project.projectId,ja,{expectedVariantRevision:0});await service.upsertVariant(current.project.projectId,de,{expectedVariantRevision:1});
 const bundleText=await exportProjectFile(service,current.project.projectId),bundle=JSON.parse(bundleText);assert.equal(bundle.version,2);assert.equal(bundle.variants.variants.length,2);
 const imported=await importProjectFile(service,bundleText,{copy:true}),reopened=await service.listVariants(imported.projectId);assert.deepEqual(reopened.variants,JSON.parse(bundleText).variants.variants);
 const matrix=await service.exportVariantMatrix(imported.projectId,{revisionId:'initial',variants:['ja','de'],targets:['unity-ads-ua-playable','mintegral-appgrowth-zip'],outputDir:resolve(root,'matrix')});
 assert.equal(matrix.status,'EXPORTED',JSON.stringify(matrix.failures));assert.equal(matrix.exports.length,4);assert.equal(matrix.variantStoreRevision,2);
 const evidence=new Set();for(const row of matrix.exports){
  assert.equal(row.artifactCheck.technicalStatus,'PASS');evidence.add(row.evidencePath);const report=JSON.parse(await readFile(resolve(row.evidencePath,'report.json'),'utf8'));for(const shot of report.screenshots)assert.equal(hash(await readFile(resolve(row.evidencePath,shot.path))),shot.sha256);
  assert.ok(report.states.some(state=>state.state==='end-card'&&state.status==='checked'));assert.ok(report.states.some(state=>state.state==='timeout'&&state.status==='checked'));
  if(row.target==='unity-ads-ua-playable'){const html=await readFile(row.output,'utf8');assert.ok(!html.includes('tora-variants-1'));assert.ok(!html.includes('variants.json'));}
 }
 assert.equal(evidence.size,4);
 const selected=await service.diffVariant(imported.projectId,'ja',{revisionId:'initial'}),base=await service.read(imported.projectId,'initial'),assets=await lowerAssets(resolve(store.root,imported.projectId),base.project.assets),runtime=await reviewRuntimeBundle();
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:844}});await page.setContent('<canvas id="c" style="width:390px;height:700px"></canvas><script>'+runtime+'</script>');
 const withAssets=project=>({...project,assets});
 await page.evaluate(({base,ja})=>{globalThis.sharedImages=new Map();globalThis.rt=ToraNative.mountNative(base,document.querySelector('canvas'),{review:true,sharedImageCache:sharedImages});globalThis.rt.freezeReview();globalThis.variantProject=ja;globalThis.baseProject=base;},{base:withAssets(base.project),ja:withAssets(selected.project)});
 await page.waitForTimeout(250);const originalPng=await page.locator('canvas').screenshot();
 const snapshot=()=>page.evaluate(()=>({state:rt.state(),audit:rt.auditSceneLayout({network:'standalone'})}));
 const original=await snapshot();assert.equal(original.audit.ok,true,JSON.stringify(original.audit.defects));
 await page.evaluate(()=>{if(!rt.canApplyVariantInPlace(variantProject)){rt.destroy();rt=ToraNative.mountNative(variantProject,document.querySelector('canvas'),{review:true,sharedImageCache:sharedImages});}else rt.applyVariantPreview(variantProject);rt.freezeReview();});
 const japanese=await snapshot();assert.equal(japanese.audit.ok,true,JSON.stringify(japanese.audit.defects));assert.ok(japanese.audit.texts.some(row=>row.id==='harvest.brand'&&row.text===ja.texts['harvest.brand'].text));
 await page.evaluate(()=>{document.querySelector('canvas').style.width='700px';document.querySelector('canvas').style.height='390px';});const japaneseLandscape=await snapshot();assert.equal(japaneseLandscape.audit.ok,true,JSON.stringify(japaneseLandscape.audit.defects));
 await page.evaluate(()=>{document.querySelector('canvas').style.width='390px';document.querySelector('canvas').style.height='700px';rt.seekReview('end-card');});const cta=await page.evaluate(()=>{const audit=rt.auditSceneLayout({interactiveIds:['harvest.cta']});const row=audit.interactive.find(item=>item.id==='harvest.cta'),rect=document.querySelector('canvas').getBoundingClientRect(),scale=audit.viewport.scale;return {x:rect.left+(row.bounds.left+row.bounds.right)/2*scale,y:rect.top+(row.bounds.top+row.bounds.bottom)/2*scale};});await page.evaluate(()=>rt.pause(false));await page.mouse.click(cta.x,cta.y);assert.deepEqual(await page.evaluate(()=>rt.storeInvocations()),[ja.storeUrl]);
 await page.evaluate(()=>{if(!rt.canApplyVariantInPlace(baseProject)){rt.destroy();rt=ToraNative.mountNative(baseProject,document.querySelector('canvas'),{review:true,sharedImageCache:sharedImages});}else rt.applyVariantPreview(baseProject);rt.freezeReview();});
 const restored=await snapshot();assert.deepEqual(restored,original);const restoredPng=await page.locator('canvas').screenshot();assert.equal(hash(restoredPng),hash(originalPng));
 await page.evaluate(()=>{rt.destroy();rt=ToraNative.mountNative(baseProject,document.querySelector('canvas'),{review:true,sharedImageCache:sharedImages});rt.freezeReview();});assert.deepEqual(await snapshot(),restored);const freshPng=await page.locator('canvas').screenshot();assert.equal(hash(freshPng),hash(restoredPng));
 await closeSharedBrowser();
});

test('two processes cannot lose a sidecar update with the same expected revision',async t=>{
 const {root,service,current}=await harvestFixture(t),projectId=current.project.projectId;
 const script=`import {ProjectStore} from './scripts/lean/project-store.mjs';import {EditorState} from './scripts/lean/editor-state.mjs';import {NativeService} from './scripts/lean/native/service.mjs';const store=new ProjectStore(process.argv[1]);const service=new NativeService(store,new EditorState(store));try{await service.upsertVariant(process.argv[2],{id:process.argv[3],label:process.argv[3],preset:'custom'},{expectedVariantRevision:0});console.log('OK');}catch(error){console.log(error.message);}`;
 const call=id=>run(process.execPath,['--input-type=module','-e',script,root,projectId,id],{cwd:resolve('.')});
 const results=await Promise.all([call('process-a'),call('process-b')]);assert.deepEqual(results.map(result=>result.stdout.trim()).sort(),['E_NATIVE_STALE','OK']);
 const stored=await service.listVariants(projectId);assert.equal(stored.revision,1);assert.equal(stored.variants.length,1);
});

test('orphans fail only their own variant and failed deletes leave the store revision unchanged',async t=>{
 const {root,service,current}=await harvestFixture(t),id=current.project.projectId,store={format:'tora-variants-1',revision:3,variants:[{id:'healthy',label:'Healthy',preset:'custom'},{id:'broken',label:'Broken',preset:'custom',texts:{missing:{text:'Stale'}}}]};
 await writeFile(resolve(root,id,'variants.json'),JSON.stringify(store));
 const healthy=await service.selectVariant(id,current,'healthy');assert.equal(healthy.variant.id,'healthy');await assert.rejects(service.selectVariant(id,current,'broken'),/E_NATIVE_VARIANT/);
 await assert.rejects(service.deleteVariant(id,'missing',{expectedVariantRevision:3}),/E_NATIVE_NOT_FOUND/);assert.equal((await service.listVariants(id)).revision,3);
});

test('Match Restore localization distinguishes gameplay hints from the final CTA by default',async t=>{
 await mkdir('.tora',{recursive:true});const root=await mkdtemp(resolve('.tora/match-locale-'));t.after(()=>rm(root,{recursive:true,force:true}));t.after(()=>closeSharedBrowser());
 const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store)),tools=new NativeAgentTools(service),concept=strategicConcept(),id='match-locale';
 await tools.run({command:'compose',id,name:'Match Restore',concept});const current=await service.read(id),variant=locale(current.project,'ja','ja');await service.upsertVariant(id,variant,{expectedVariantRevision:0});
 const exported=await service.export(id,{revisionId:current.revisionId,target:'standalone-browser-draft',variantId:'ja'}).catch(error=>{assert.fail(JSON.stringify({blockers:error.creativeQa?.blockers,states:error.creativeQa?.states,error}));});assert.equal(exported.creativeQa.ok,true,JSON.stringify(exported.creativeQa.blockers));
});

test('in-place hot-swap, RTL alignment, pixel-font interpolation, generic presets, base/all matrix, and non-bricking incomplete locales all behave cleanly',async t=>{
 const {root,store,service,tools,current}=await harvestFixture(t),id=current.project.projectId;
 // 1. Generic presets: shorter-hook with text option does not leak unknown keys; high-contrast-cta skips match tiles; easier-win skips repeating timers
 const shortHook=createPresetOverlay(current.project,{id:'short-hook',label:'Short hook',preset:'shorter-hook',text:'MATCH NOW'});
 assert.equal(shortHook.text,undefined);
 assert.equal(validateVariantStore({format:'tora-variants-1',revision:0,variants:[shortHook]},current.project,{failOnOrphans:true}).valid,true);
 const brightCta=createPresetOverlay(current.project,{id:'bright-cta',label:'Bright CTA',preset:'high-contrast-cta'});
 assert.equal(Object.keys(brightCta.colors).includes('harvest.cta'),true);
 assert.equal(Object.keys(brightCta.colors).some(key=>key.startsWith('harvest.tile.')),false);
 const easyWin=createPresetOverlay(current.project,{id:'easy-win',label:'Easy win',preset:'easier-win'});
 const repeatingTimers=new Set(current.project.gameplay.filter(b=>b.kind==='timer'&&b.parameters.repeat).map(b=>b.id));
 for(const timerId of Object.keys(easyWin.behaviors??{}))assert.equal(repeatingTimers.has(timerId),false);

 // 2. Pixel-font preservation on ASCII {{var}} interpolation
 const matShort=materializeVariant(current.project,shortHook);
 assert.equal(matShort.components.find(c=>c.id==='harvest.progress')?.parameters.fontFamily,'pixel');

 // 3. Presentation-only variant triggers true in-place hot-swap (canApplyVariantInPlace === true) with full parity + RTL explicit right alignment
 const promo={id:'promo-cta',label:'Promo CTA',preset:'custom',storeUrl:'https://play.google.com/store/apps/details?id=com.tora.promo',texts:{'harvest.cta.label':{text:'PLAY FREE'}}};
 await service.upsertVariant(id,promo,{expectedVariantRevision:0});
 const ar={id:'ar-rtl',label:'Arabic',preset:'custom',language:'ar',texts:{'harvest.brand':{text:'المزرعة',direction:'rtl'},'harvest.instruction':{text:'طابق المحاصيل',direction:'auto'}}};
 const arMat=materializeVariant(current.project,ar);
 const promoSelected=await service.diffVariant(id,'promo-cta'),assets=await lowerAssets(resolve(store.root,id),current.project.assets),runtime=await reviewRuntimeBundle();
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}});await page.setContent('<canvas id="c" style="width:390px;height:700px"></canvas><script>'+runtime+'</script>');
 const withAssets=project=>({...project,assets});
 const checkHotSwap=await page.evaluate(({base,promoProject,arProject})=>{
  const images=new Map(),canvas=document.querySelector('canvas');
  const rt=ToraNative.mountNative(base,canvas,{review:true,sharedImageCache:images});rt.freezeReview();
  const canInPlace=rt.canApplyVariantInPlace(promoProject);
  if(canInPlace)rt.applyVariantPreview(promoProject);
  rt.freezeReview();
  const promoAudit=rt.auditSceneLayout({network:'standalone'});
  const canRestore=rt.canApplyVariantInPlace(base);
  if(canRestore)rt.applyVariantPreview(base);
  rt.destroy();
  // Verify RTL with explicit direction:'rtl' + align:'right' does not emit false rtl-alignment blocker
  const rtlProject=globalThis.structuredClone(arProject);
  const brand=rtlProject.components.find(c=>c.id==='harvest.brand');brand.parameters.align='right';
  const inst=rtlProject.components.find(c=>c.id==='harvest.instruction');inst.parameters.align='left';
  const rtlRt=ToraNative.mountNative(rtlProject,canvas,{review:true,sharedImageCache:images});rtlRt.freezeReview();
  const rtlAudit=rtlRt.auditSceneLayout({network:'standalone'});rtlRt.destroy();
  return {canInPlace,canRestore,promoOk:promoAudit.ok,rtlBlockers:rtlAudit.defects.filter(d=>d.kind==='rtl-alignment'),brandText:rtlAudit.texts.find(x=>x.id==='harvest.brand'),instText:rtlAudit.texts.find(x=>x.id==='harvest.instruction')};
 },{base:withAssets(current.project),promoProject:withAssets(promoSelected.project),arProject:withAssets(arMat)});
 assert.equal(checkHotSwap.canInPlace,true);
 assert.equal(checkHotSwap.canRestore,true);
 assert.equal(checkHotSwap.promoOk,true);
 assert.deepEqual(checkHotSwap.rtlBlockers,[]);
 assert.equal(checkHotSwap.brandText.direction,'rtl');
 assert.equal(checkHotSwap.brandText.align,'right');
 assert.equal(checkHotSwap.instText.direction,'rtl');
 assert.equal(checkHotSwap.instText.align,'right');

 // 4. Matrix export supports 'base' and 'all' and ignores unrelated broken variants when exporting valid ones
 const matrix=await service.exportVariantMatrix(id,{revisionId:current.revisionId,variants:['base','all'],targets:['standalone-browser-draft'],outputDir:resolve(root,'matrix-base-all')});
 assert.equal(matrix.status,'EXPORTED',JSON.stringify(matrix.failures));
 assert.deepEqual(matrix.exports.map(row=>row.variantId).sort(),['base','promo-cta']);

 // 5. Adding a new text component to Base does NOT brick readVariants/listVariants for an existing locale variant
 const ja=locale(current.project,'ja','ja');
 await service.upsertVariant(id,ja,{expectedVariantRevision:1});
 const edited=await tools.run({command:'edit',id,expected:{revisionId:current.revisionId,contentHash:current.contentHash},scope:['scene.play'],scopeCreates:true,operations:[{kind:'createComponent',component:{id:'harvest.extra.note',contract:'native.text.v1',sceneId:'scene.play',transform:[1,0,0,1,20,660],parameters:{width:120,height:24,text:'BONUS',visible:false}}}]});
 const listed=await service.listVariants(id);
 assert.equal(listed.variants.some(v=>v.id==='ja'),true);
 assert.ok(listed.diagnostics.some(d=>d.code==='E_NATIVE_VARIANT_INCOMPLETE'&&d.variantId==='ja'&&d.recordId==='harvest.extra.note'));
 // Selecting the incomplete locale variant still fails closed, while promo-cta remains usable
 const latest=await service.read(id,edited.expected.revisionId);
 await assert.rejects(service.selectVariant(id,latest,'ja'),/E_NATIVE_VARIANT/);
 const healthyPromo=await service.selectVariant(id,latest,'promo-cta');
 assert.equal(healthyPromo.variant.id,'promo-cta');
});
