/* global document,ToraNative,requestAnimationFrame,console */
import {mkdtemp,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {chromium} from 'playwright';
import {ProjectStore} from './lean/project-store.mjs';
import {EditorState} from './lean/editor-state.mjs';
import {NativeService} from './lean/native/service.mjs';
import {NativeAgentTools} from './lean/native/agent-tools.mjs';
import {createHarvestConcept} from './lean/native/author-harvest.mjs';
import {authorSkyBlasterThroughService} from './lean/native/author-fps.mjs';
import {lowerAssets} from './lean/native/assets.mjs';
import {materializeVariant} from './lean/native/variants.mjs';
import {reviewRuntimeBundle} from './lean/native/compiler.mjs';
import {acceptsTargetBytes,getNetworkTarget} from './lean/native/network-targets.mjs';
import {closeSharedBrowser} from './lean/native/browser-pool.mjs';

const root=await mkdtemp(resolve('reports/ua-workflow-bench-'));
const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store)),tools=new NativeAgentTools(service),report={format:'tora-ua-workflow-bench-1',fixtures:{},boundary:{}};
const time=async fn=>{const start=performance.now(),value=await fn();return {ms:Number((performance.now()-start).toFixed(2)),value};};
try{
 const concept=await createHarvestConcept();concept.product.storeUrl='https://play.google.com/store/apps/details?id=com.tora.benchmark';
 await tools.run({command:'compose',id:'bench-harvest',name:'Tiny Harvest',concept});await authorSkyBlasterThroughService(service,'bench-sky-blaster');
 const runtime=await reviewRuntimeBundle(),browser=await chromium.launch({headless:true});
 for(const [fixture,id]of [['Tiny Harvest (2D)','bench-harvest'],['Sky Blaster 3D (3D)','bench-sky-blaster']]){
  const current=await service.read(id),assets=await lowerAssets(resolve(root,id),current.project.assets),entry={budget:{},preview:{}};
  entry.budget.cold=await time(()=>service.estimateBudget(id,{target:'unity-ads-ua-playable'}));
  await service.build(id,current.project,'unity-ads-ua-playable');entry.budget.warm=await time(()=>service.estimateBudget(id,{target:'unity-ads-ua-playable'}));
  const localized=materializeVariant(current.project,{id:'bench-locale',label:'Benchmark locale',language:'ja',texts:Object.fromEntries(current.project.components.filter(component=>component.contract==='native.text.v1').slice(0,1).map(component=>[component.id,{text:'日本語'}]))});
  const gameplay=materializeVariant(current.project,{id:'bench-gameplay',label:'Benchmark gameplay',behaviors:Object.fromEntries(current.project.gameplay.filter(behavior=>behavior.kind==='timer').slice(0,1).map(behavior=>[behavior.id,{seconds:Math.min(120,behavior.parameters.seconds+1)}]))});
  const page=await browser.newPage({viewport:{width:390,height:844}});await page.setContent('<canvas style="width:390px;height:700px"></canvas><script>'+runtime+'</script>');
  const measure=async project=>page.evaluate(async({base,next})=>{
   const images=new Map(),canvas=document.querySelector('canvas');let rt=ToraNative.mountNative({...base,assets:base.lowered},canvas,{review:true,sharedImageCache:images});rt.freezeReview();const start=performance.now();
   const inPlace=rt.canApplyVariantInPlace({...next,assets:next.lowered});
   if(inPlace)rt.applyVariantPreview({...next,assets:next.lowered});else{rt.destroy();rt=ToraNative.mountNative({...next,assets:next.lowered},canvas,{review:true,sharedImageCache:images});}
   rt.freezeReview();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const elapsed=performance.now()-start;rt.destroy();return {ms:Number(elapsed.toFixed(2)),inPlace};
  },{base:{...current.project,lowered:assets},next:{...project,lowered:assets}});
  entry.preview.locale=await measure(localized);entry.preview.gameplayDelta=await measure(gameplay);await page.close();report.fixtures[fixture]=entry;
 }
 await browser.close();
 const targets=['unity-ads-ua-playable','mintegral-appgrowth-zip'],current=await service.read('bench-harvest');
 const parallelService=new NativeService(store,new EditorState(store),{useVerifyCache:false}),parallel=await time(()=>parallelService.exportBatch('bench-harvest',{revisionId:current.revisionId,targets,outputDir:resolve(root,'parallel')}));
 const serialService=new NativeService(store,new EditorState(store),{useVerifyCache:false});let serialMs=0;const serialStart=performance.now();for(const target of targets)await serialService.export('bench-harvest',{revisionId:current.revisionId,target});serialMs=performance.now()-serialStart;
 report.fixtures['Tiny Harvest (2D)'].exports={parallelMs:parallel.ms,serialMs:Number(serialMs.toFixed(2)),speedup:Number((serialMs/parallel.ms).toFixed(2)),outputs:parallel.value.exports.map(row=>row.output)};
 report.boundary={unity4999999:acceptsTargetBytes(getNetworkTarget('unity-ads-ua-playable'),4999999),unity5000000:acceptsTargetBytes(getNetworkTarget('unity-ads-ua-playable'),5000000)};
 await writeFile(resolve(root,'benchmark.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,report:resolve(root,'benchmark.json')},null,2));
}finally{await closeSharedBrowser();}
