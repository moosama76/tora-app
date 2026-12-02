import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createSortPuzzleConcept} from '../../scripts/lean/native/author-sort-puzzle.mjs';
import {composeNativeConcept,validateCreativeConcept} from '../../scripts/lean/native/concept.mjs';
import {applyOperations,emptyProject} from '../../scripts/lean/native/document.mjs';
import {compileNative} from '../../scripts/lean/native/compiler.mjs';
import {runCreativeQa} from '../../scripts/lean/native/creative-qa.mjs';
import {createProjectIndex} from '../../scripts/lean/native/project-index.mjs';
import {sortPuzzleModule,variantPreset} from '../../scripts/lean/native/modules/sort-puzzle.mjs';
import {reviewOperations,reviewTargets} from '../../scripts/lean/native/review-targets.mjs';
import {materializeVariant,validateVariantStore} from '../../scripts/lean/native/variants.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';

const source=await createSortPuzzleConcept();
const concept=()=>globalThis.structuredClone(source);
function projectFor(input=concept()){
 const composition=composeNativeConcept(input),{project}=applyOperations(emptyProject({id:'crop-sort-test',name:'Crop Sort'}),composition.operations);
 return {composition,project};
}

test('Crop Sort composes verified media, real drop rules, requirement traces, and complete outcomes',()=>{
 const input=concept();assert.doesNotThrow(()=>validateCreativeConcept(input));
 const {composition,project}=projectFor(input);
 assert.ok(composition.operations.length<=256);
 assert.equal(composition.assetPolicy.length,10);
 assert.ok(composition.assetPolicy.every(receipt=>receipt.origin==='third-party-free'&&receipt.license==='CC0-1.0'));
 assert.equal(new Set(composition.assetPolicy.filter(receipt=>receipt.sourceId==='kenney-tiny-farm').map(receipt=>receipt.styleFamily)).size,1);
 assert.ok(composition.assetPolicy.some(receipt=>receipt.sourceFile==='Tiles/tile_0047.png'));
 assert.ok(composition.assetPolicy.some(receipt=>receipt.sourceFile?.startsWith('casual-warm/')&&receipt.sourceFile.endsWith('win.wav')));
 assert.notEqual(project.components.find(item=>item.id==='sort.audio.complete').assetSlots[0].assetId,project.components.find(item=>item.id==='sort.audio.loss').assetSlots[0].assetId);
 for(const crop of ['carrot','corn','tomato']){
  const zone=project.gameplay.find(item=>item.id==='sort.crate.'+crop+'.zone');
  assert.deepEqual(zone.parameters.acceptTags,['crop-'+crop]);
  assert.equal(zone.parameters.capacity,1);assert.equal(zone.parameters.onOccupied,'reject');
  const drop=project.eventBindings.find(item=>item.id==='sort.drop.'+crop);
  assert.ok(drop.actions.some(action=>action.kind==='moveToComponent'));
  assert.ok(project.eventBindings.find(item=>item.id==='sort.reject.'+crop).actions.some(action=>action.kind==='returnToOrigin'));
 }
 assert.equal(project.gameplay.find(item=>item.id==='sort.win.confetti').parameters.coverage,'screen');
 assert.equal(project.components.find(item=>item.id==='sort.cta').parameters.presentation,'pixel-cta');
 assert.equal(project.components.some(item=>/replay|play-again|try-again/.test(item.id)),false);
 assert.ok(project.scenes.some(scene=>scene.id==='scene.win'&&scene.role==='end-card'));
 assert.ok(project.scenes.some(scene=>scene.id==='scene.timeout'&&scene.role==='end-card'));
 const records=[...project.components,...project.gameplay,...project.eventBindings];
 assert.equal(composition.requirements.length,8);
 for(const requirement of composition.requirements){
  assert.ok(requirement.records.length>0,requirement.source);
  for(const id of requirement.records)assert.ok(records.some(record=>record.id===id),id);
 }
 const invalid=concept();invalid.sort.assets[0].provenance.sourceHash='sha256:'+'0'.repeat(64);
 assert.throws(()=>composeNativeConcept(invalid),/E_ASSET_POLICY_BYTES/);
 const wrongGoal=concept();wrongGoal.experience.goal=4;
 assert.throws(()=>validateCreativeConcept(wrongGoal),/E_CONCEPT_SORT_GOAL/);
});

test('Sort Puzzle roles, review edits, and variant presets stay overlay-compatible',()=>{
 const {project}=projectFor(),resolution=sortPuzzleModule.resolveRoles(createProjectIndex(project));
 assert.equal(resolution.status,'resolved',JSON.stringify(resolution));
 assert.equal(resolution.roles.primaryCta.componentId,'sort.cta');
 const targets=reviewTargets(project);assert.equal(targets.module,'sort-puzzle');
 assert.deepEqual(targets.moments.map(moment=>moment.id),['opening','first-sort','end-card','timeout']);
 assert.equal(reviewOperations(project,'cta',['text'],{text:'SORT MORE'}).expected.components.find(item=>item.id==='sort.cta.label').parameters.text,'SORT MORE');
 assert.equal(reviewOperations(project,'opening',['hint-delay'],{'hint-delay':1.2}).expected.gameplay.find(item=>item.id==='sort.hand').parameters.idleDelaySeconds,1.2);
 const snapped=reviewOperations(project,'first-sort',['reveal-duration','message'],{'reveal-duration':.3,message:'NICE SORT'}).expected;
 for(const crop of ['carrot','corn','tomato'])assert.equal(snapped.eventBindings.find(item=>item.id==='sort.drop.'+crop).actions.find(action=>action.kind==='moveToComponent').seconds,.3);
 assert.equal(snapped.eventBindings.find(item=>item.id==='sort.drop.carrot').actions.find(action=>action.kind==='floatingText').text,'NICE SORT');
 assert.equal(reviewOperations(project,'ending',['payoff-hold'],{'payoff-hold':2.8}).expected.eventBindings.find(item=>item.id==='sort.win').actions.find(action=>action.kind==='changeScene').delaySeconds,2.8);
 assert.equal(reviewOperations(project,'timeout-card',['timeout-caption'],{'timeout-caption':'HARVEST LATER'}).expected.components.find(item=>item.id==='sort.timeout.title').parameters.text,'HARVEST LATER');
 assert.throws(()=>reviewOperations(project,'opening',['text'],{text:'NOPE'}),/E_REVIEW_SCOPE/);
 const short=variantPreset('shorter-hook'),easy=variantPreset('easier-win'),contrast=variantPreset('high-contrast-cta');
 for(const overlay of [short,easy,contrast])assert.equal(validateVariantStore({format:'tora-variants-1',revision:0,variants:[overlay]},project).valid,true,JSON.stringify(overlay));
 assert.equal(materializeVariant(project,short).components.find(item=>item.id==='sort.instruction').parameters.text,'SORT THE CROPS');
 const easier=materializeVariant(project,easy);
 assert.equal(easier.variables.find(item=>item.id==='sort.time').initial,30);
 assert.equal(easier.gameplay.find(item=>item.id==='sort.deadline').parameters.seconds,30);
 assert.equal(easier.gameplay.find(item=>item.id==='sort.time.meter').parameters.max,30);
 const bright=materializeVariant(project,contrast);
 assert.equal(bright.components.find(item=>item.id==='sort.cta').parameters.fill,'#ffd23f');
 assert.equal(bright.components.find(item=>item.id==='sort.timeout.cta').parameters.fill,'#ffd23f');
 assert.throws(()=>variantPreset('missing'),/E_VARIANT_PRESET/);
 const removed=applyOperations(project,[{kind:'deleteBinding',id:'sort.win'}]).project;
 assert.equal(sortPuzzleModule.resolveRoles(createProjectIndex(removed)).status,'unresolved');
});

test('service module presets replace generic overlays without contaminating clocks or crop colors',async()=>{
 const {project}=projectFor(),service=Object.create(NativeService.prototype);service.read=async()=>({project});service.upsertVariant=async(id,variant)=>variant;
 const easy=await service.createPresetVariant('crop-sort-test',{action:'preset',id:'easy',label:'Easy',preset:'easier-win'}),materialized=materializeVariant(project,easy);
 assert.equal(easy.id,'easy');assert.equal(materialized.gameplay.find(item=>item.id==='sort.clock').parameters.seconds,.1);assert.equal(materialized.gameplay.find(item=>item.id==='sort.deadline').parameters.seconds,30);
 const contrast=await service.createPresetVariant('crop-sort-test',{action:'preset',id:'contrast',label:'Contrast',preset:'high-contrast-cta'});
 assert.deepEqual(Object.keys(contrast.colors).sort(),['sort.cta','sort.timeout.cta']);assert.equal(contrast.colors['sort.crop.carrot'],undefined);
 const localized=await service.createPresetVariant('crop-sort-test',{action:'preset',id:'locale-ja',label:'Japanese',preset:'locale',language:'ja'});assert.equal(localized.preset,'locale');
});

test('packaged Crop Sort reaches win and timeout through real drags across four viewports',async t=>{
 const root=await mkdtemp(resolve('reports/sort-puzzle-module-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {composition,project}=projectFor(),assets=project.assets.map(asset=>({...asset,data:composition.assets.find(source=>source.id===asset.id).data}));
 const standalone=await compileNative(project,{assets}),file=resolve(root,'playable.html');await writeFile(file,standalone.html);
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const qa=await runCreativeQa({html:standalone.html,project,outputDir:resolve(root,'qa'),browser});
 assert.equal(qa.ok,true,JSON.stringify(qa.blockers));
 for(const viewport of qa.checks.browser.viewports)for(const state of ['opening','after-first-input','end-card','timeout'])
  assert.ok(qa.states.some(row=>row.status==='checked'&&row.state===state&&row.viewport.width===viewport.width&&row.viewport.height===viewport.height),JSON.stringify(viewport)+' '+state);
 assert.ok(qa.states.some(row=>row.state==='end-card'&&row.mode==='real-play'));
 assert.ok(qa.states.some(row=>row.state==='timeout'&&row.mode==='real-timeout'));
 assert.ok(qa.interactions.every(interaction=>interaction.within150Ms));
 assert.equal(qa.screenshots.filter(row=>row.state==='end-card').length,4);
 assert.equal(qa.screenshots.filter(row=>row.state==='timeout').length,4);
});
