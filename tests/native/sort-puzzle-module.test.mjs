import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {applyOperations} from '../../scripts/lean/native/document.mjs';
import {compileNative} from '../../scripts/lean/native/compiler.mjs';
import {runCreativeQa} from '../../scripts/lean/native/creative-qa.mjs';
import {sortPuzzleCompatibility,variantPreset} from '../../scripts/lean/native/modules/sort-puzzle.mjs';
import {materializeVariant,validateVariantStore} from '../../scripts/lean/native/variants.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {fixtureProject} from '../helpers/native-fixture.mjs';

const projectFor=()=>fixtureProject('crop-sort','crop-sort-test');

test('preserved Crop Sort keeps licensed media, real drop rules, and complete outcomes',async()=>{
 const {project}=await projectFor();
 assert.equal(project.assets.length,10);
 assert.ok(project.assets.every(asset=>JSON.parse(asset.provenance).origin==='third-party-free'));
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
 assert.ok(project.scenes.some(scene=>scene.id==='scene.win'&&scene.role==='end-card'));
 assert.ok(project.scenes.some(scene=>scene.id==='scene.timeout'&&scene.role==='end-card'));
 assert.ok(sortPuzzleCompatibility.qa.playToEndCard);
});

test('Crop Sort variant presets stay overlay-compatible',async()=>{
 const {project}=await projectFor(),short=variantPreset('shorter-hook'),easy=variantPreset('easier-win'),contrast=variantPreset('high-contrast-cta');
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
 assert.ok(removed.eventBindings.every(binding=>binding.id!=='sort.win'));
});

test('service module presets replace generic overlays without contaminating clocks or crop colors',async()=>{
 const {project}=await projectFor(),service=Object.create(NativeService.prototype);service.read=async()=>({project});service.upsertVariant=async(id,variant)=>variant;
 const easy=await service.createPresetVariant('crop-sort-test',{action:'preset',id:'easy',label:'Easy',preset:'easier-win'}),materialized=materializeVariant(project,easy);
 assert.equal(easy.id,'easy');assert.equal(materialized.gameplay.find(item=>item.id==='sort.clock').parameters.seconds,.1);assert.equal(materialized.gameplay.find(item=>item.id==='sort.deadline').parameters.seconds,30);
 const contrast=await service.createPresetVariant('crop-sort-test',{action:'preset',id:'contrast',label:'Contrast',preset:'high-contrast-cta'});
 assert.deepEqual(Object.keys(contrast.colors).sort(),['sort.cta','sort.timeout.cta']);assert.equal(contrast.colors['sort.crop.carrot'],undefined);
 const localized=await service.createPresetVariant('crop-sort-test',{action:'preset',id:'locale-ja',label:'Japanese',preset:'locale',language:'ja'});assert.equal(localized.preset,'locale');
});

test('packaged Crop Sort reaches win and timeout through real drags across four viewports',async t=>{
 const root=await mkdtemp(resolve('reports/sort-puzzle-module-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {project,assets}=await projectFor(),standalone=await compileNative(project,{assets}),file=resolve(root,'playable.html');await writeFile(file,standalone.html);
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
