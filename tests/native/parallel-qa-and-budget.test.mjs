/* global fetch */
import test from 'node:test';
import process from 'node:process';
import {Buffer} from 'node:buffer';
import {URL} from 'node:url';
import assert from 'node:assert/strict';
import {readFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import {nativeApi} from '../../scripts/lean/native/api.mjs';
import {closeSharedBrowser} from '../../scripts/lean/native/browser-pool.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {NativeAgentTools} from '../../scripts/lean/native/agent-tools.mjs';
import {CREATIVE_QA_FORMAT} from '../../scripts/lean/native/creative-qa.mjs';
import {acceptsTargetBytes,getNetworkTarget} from '../../scripts/lean/native/network-targets.mjs';
import {hash} from '../../scripts/lean/native/compiler.mjs';

async function fixture(t){
 await mkdir('reports',{recursive:true});const root=await mkdtemp(resolve('reports/parallel-budget-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store)),tools=new NativeAgentTools(service),id='parallel-budget';
 let current=await tools.run({command:'create',id,name:'Parallel budget'});
 current=await tools.run({command:'edit',id,expected:current.expected,scope:['$project.base'],scopeCreates:true,operations:[
  {kind:'createScene',scene:{id:'scene.win',label:'Win',role:'end-card'}},
  {kind:'createScene',scene:{id:'scene.timeout',label:'Timeout',role:'end-card'}},
  {kind:'createComponent',component:{id:'go',contract:'native.button.v1',transform:[1,0,0,1,95,280],parameters:{width:200,height:84}}},
  {kind:'putVariable',variable:{id:'score',label:'Score',type:'number',initial:0}},
  {kind:'putBehavior',behavior:{id:'go.deadline',componentId:'go',kind:'timer',parameters:{seconds:15,repeat:false}}},
  {kind:'putBinding',binding:{id:'go.tap',event:{kind:'click',componentId:'go'},actions:[{kind:'add',variableId:'score',value:1}]}},
  {kind:'putBinding',binding:{id:'go.win',event:{kind:'variableChange',variableId:'score'},condition:{variableId:'score',op:'gte',value:2},actions:[{kind:'changeScene',sceneId:'scene.win'}]}},
  {kind:'putBinding',binding:{id:'go.timeout',event:{kind:'timer',behaviorId:'go.deadline'},condition:{variableId:'score',op:'lt',value:2},actions:[{kind:'changeScene',sceneId:'scene.timeout'}]}},
  {kind:'createComponent',component:{id:'win.badge',sceneId:'scene.win',contract:'native.ellipse.v1',transform:[1,0,0,1,145,150],parameters:{width:100,height:100,fill:'#ffb703'}}},
  {kind:'createComponent',component:{id:'win.cta',sceneId:'scene.win',contract:'native.button.v1',transform:[1,0,0,1,85,360],parameters:{width:220,height:84,fill:'#2a9d8f',presentation:'shiny-cta'}}},
  {kind:'putBehavior',behavior:{id:'win.badge.bob',componentId:'win.badge',kind:'animation',parameters:{property:'y',from:150,to:140,seconds:1,loop:true}}},
  {kind:'putBehavior',behavior:{id:'win.cta.pulse',componentId:'win.cta',kind:'animation',parameters:{property:'scale',from:1,to:1.04,seconds:1,loop:true}}},
  {kind:'putBehavior',behavior:{id:'win.confetti',componentId:'win.badge',kind:'emitter',parameters:{shape:'confetti',coverage:'screen',count:36,color:'#ffb703',speed:180,lifetime:1.2}}},
  {kind:'putBinding',binding:{id:'win.enter',event:{kind:'sceneEnter',sceneId:'scene.win'},actions:[{kind:'emit',behaviorId:'win.confetti'},{kind:'animate',behaviorId:'win.badge.bob'},{kind:'animate',behaviorId:'win.cta.pulse'}]}},
  {kind:'putBinding',binding:{id:'win.store',event:{kind:'click',componentId:'win.cta'},actions:[{kind:'store'}]}},
  {kind:'createComponent',component:{id:'timeout.badge',sceneId:'scene.timeout',contract:'native.ellipse.v1',transform:[1,0,0,1,145,150],parameters:{width:100,height:100,fill:'#e76f51'}}},
  {kind:'createComponent',component:{id:'timeout.cta',sceneId:'scene.timeout',contract:'native.button.v1',transform:[1,0,0,1,85,360],parameters:{width:220,height:84,fill:'#2a9d8f',presentation:'shiny-cta'}}},
  {kind:'putBehavior',behavior:{id:'timeout.cta.pulse',componentId:'timeout.cta',kind:'animation',parameters:{property:'scale',from:1,to:1.04,seconds:1,loop:true}}},
  {kind:'putBinding',binding:{id:'timeout.enter',event:{kind:'sceneEnter',sceneId:'scene.timeout'},actions:[{kind:'animate',behaviorId:'timeout.cta.pulse'}]}},
  {kind:'putBinding',binding:{id:'timeout.store',event:{kind:'click',componentId:'timeout.cta'},actions:[{kind:'store'}]}},
  {kind:'setStore',url:'https://play.google.com/store/apps/details?id=com.tora.parallel'},
 ]});
 return {root,store,service,tools,id,revisionId:current.expected.revisionId};
}

test('budget is estimated before a build and measured from the exact cached ZIP afterward',async t=>{
 const {service,id,revisionId}=await fixture(t),target='mintegral-appgrowth-zip';
 const cold=await service.estimateBudget(id,{target,revisionId});assert.equal(cold.measurement,'estimated');assert.equal(cold.estimateBasis,'uncompressed-html');assert.equal(cold.fitTargetBudget,false);
 const current=await service.read(id,revisionId),artifact=await service.build(id,current.project,target),warm=await service.estimateBudget(id,{target,revisionId});
 assert.equal(warm.measurement,'measured');assert.equal(warm.totalBytes,artifact.manifest.bytes);assert.equal(warm.totalBytes,artifact.archiveBytes.length);
 const unity=getNetworkTarget('unity-ads-ua-playable');assert.equal(acceptsTargetBytes(unity,4999999),true);assert.equal(acceptsTargetBytes(unity,5000000),false);
});

test('parallel batch verification publishes distinct hashed evidence and rule-compliant outputs',async t=>{
 const previous=process.env.TORA_QA_CONCURRENCY;process.env.TORA_QA_CONCURRENCY='2';t.after(()=>{if(previous===undefined)delete process.env.TORA_QA_CONCURRENCY;else process.env.TORA_QA_CONCURRENCY=previous;});
 await mkdir('reports',{recursive:true});const root=await mkdtemp(resolve('reports/parallel-qa-'));t.after(()=>rm(root,{recursive:true,force:true}));
 let active=0,maxActive=0,calls=0;
 const qaRunner=async({outputDir,network})=>{
  active++;maxActive=Math.max(maxActive,active);await delay(80);calls++;
  const bytes=Buffer.from('evidence-'+network+'-'+calls);await mkdir(resolve(outputDir,'screenshots'),{recursive:true});await writeFile(resolve(outputDir,'screenshots/opening.png'),bytes);
  const report={format:CREATIVE_QA_FORMAT,ok:true,blockers:[],warnings:[],screenshots:[{state:'opening',path:'screenshots/opening.png',sha256:hash(bytes)}]};await writeFile(resolve(outputDir,'report.json'),JSON.stringify(report));active--;return report;
 };
 const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store),{qaRunner,useVerifyCache:true}),tools=new NativeAgentTools(service),id='parallel-proof';
 let current=await tools.run({command:'create',id,name:'Parallel proof'});current=await tools.run({command:'edit',id,expected:current.expected,scope:['$project.base'],scopeCreates:true,operations:[
  {kind:'createComponent',component:{id:'go',contract:'native.button.v1',parameters:{width:100,height:80}}},
  {kind:'putVariable',variable:{id:'score',label:'Score',type:'number',initial:0}},
  {kind:'putBinding',binding:{id:'go.tap',event:{kind:'click',componentId:'go'},actions:[{kind:'add',variableId:'score',value:1}]}},
  {kind:'setStore',url:'https://play.google.com/store/apps/details?id=com.tora.parallel'},
 ]});
 const outputDir=resolve(root,'delivered'),result=await service.exportBatch(id,{revisionId:current.expected.revisionId,targets:['unity-ads-ua-playable','mintegral-appgrowth-zip'],outputDir});
 assert.equal(calls,2);assert.ok(maxActive>=2,'QA runs should overlap');assert.equal(result.exports.length,2);
 assert.ok(result.exports[0].output.endsWith('unity-ads-ua-playable/index.html'));assert.ok(result.exports[1].output.endsWith(`mintegral-appgrowth-zip/${id}.zip`));
 const evidence=new Set(result.exports.map(row=>row.evidencePath));assert.equal(evidence.size,2);
 for(const row of result.exports){assert.equal(row.artifactCheck.technicalStatus,'PASS');assert.equal(row.artifactCheck.ruleReviewStatus,'BLOCKED_UNVERIFIED_RULES');const report=JSON.parse(await readFile(resolve(row.evidencePath,'report.json'),'utf8'));for(const shot of report.screenshots)assert.equal(hash(await readFile(resolve(row.evidencePath,shot.path))),shot.sha256);}
});

test('Rust verification honors explicit review dates and fails closed on changed bytes',async t=>{
 const {service,id,revisionId}=await fixture(t),current=await service.read(id,revisionId),target='unity-ads-ua-playable',artifact=await service.build(id,current.project,target),profile=JSON.parse(await readFile('network-rules/unity-ads-ua-playable.json','utf8'));
 const checked=await service.verifyPackagedArtifact(id,artifact,target,{confirmReviewed:profile.reviewedAt});assert.equal(checked.report.technicalStatus,'PASS');assert.equal(checked.report.status,'STATIC_PASS');
 const changed=artifact.html+'\n';await assert.rejects(service.verifyPackagedArtifact(id,{...artifact,html:changed},target),/E_ARTIFACT_CHECK/);
 const tampered={...artifact,html:changed,manifest:{...artifact.manifest,artifactHash:hash(changed),bytes:Buffer.byteLength(changed)}};
 await assert.rejects(service.verifyPackagedArtifact(id,tampered,target),error=>{assert.equal(error.message,'E_ARTIFACT_CHECK');assert.equal(error.artifactCheck.technicalStatus,'FAIL');return true;});
});

test('HTTP budget, preset, materialization, and matrix polling use the same pinned service',async t=>{
 t.after(()=>closeSharedBrowser());const {service,id,revisionId}=await fixture(t),route=nativeApi(service),server=createServer((req,res)=>route(req,res,new URL(req.url,'http://localhost'),server.address().port));await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));});
 const origin=`http://127.0.0.1:${server.address().port}`,post=async(path,body)=>{const response=await fetch(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
 const upsert=await post(`/api/projects/${id}/variants`,{action:'upsert',variant:{id:'copy',label:'Copy',preset:'custom',variables:{score:1}},expectedVariantRevision:0});assert.equal(upsert.status,200,JSON.stringify(upsert));
 const budgetResponse=await fetch(`${origin}/api/projects/${id}/budget?target=standalone-browser-draft&variant=copy`),budget=await budgetResponse.json();assert.equal(budgetResponse.status,200);assert.equal(budget.measurement,'estimated');assert.equal(budget.variantId,'copy');
 const materialized=await (await fetch(`${origin}/api/projects/${id}/variants?variant=copy`)).json();assert.equal(materialized.variantId,'copy');assert.equal(materialized.project.projectId,id);
 const preset=await post(`/api/projects/${id}/variants`,{action:'preset',id:'bright',label:'Bright',preset:'high-contrast-cta',expectedVariantRevision:1});assert.equal(preset.status,201,JSON.stringify(preset));assert.equal(preset.body.variant.id,'bright');
 const started=await post(`/api/projects/${id}/export-matrix`,{revisionId,variants:['copy'],targets:['standalone-browser-draft']});assert.equal(started.status,202,JSON.stringify(started));
 let job;for(let attempt=0;attempt<100;attempt++){const response=await fetch(`${origin}/api/projects/${id}/export-matrix/${started.body.jobId}`);job=await response.json();if(job.status!=='RUNNING')break;await delay(100);}
 assert.equal(job.status,'EXPORTED',JSON.stringify(job));assert.equal(job.exports.length,1);assert.equal(job.baseRevisionId,revisionId);assert.ok(job.exports[0].output.endsWith('copy/standalone-browser-draft/parallel-budget-draft.html'));
});

test('failed QA preserves requested failure evidence without creating a passing receipt',async t=>{
 const {store,id,revisionId}=await fixture(t),qaRunner=async({outputDir})=>{
  const bytes=Buffer.from('failed-opening');await mkdir(resolve(outputDir,'screenshots'),{recursive:true});await writeFile(resolve(outputDir,'screenshots/opening.png'),bytes);
  return {format:CREATIVE_QA_FORMAT,ok:false,blockers:[{severity:'blocker',defectKind:'simulated-failure'}],warnings:[],screenshots:[{state:'opening',path:'screenshots/opening.png',sha256:hash(bytes)}]};
 },service=new NativeService(store,new EditorState(store),{qaRunner,useVerifyCache:true}),outputDir=resolve(store.root,'failed-evidence');
 const report=await service.runQa(id,{revisionId,outputDir});assert.equal(report.ok,false);assert.equal(report.outputDir,outputDir);assert.equal(report.immutableOutputDir,undefined);
 assert.equal(hash(await readFile(resolve(outputDir,'screenshots/opening.png'))),hash(Buffer.from('failed-opening')));assert.equal(JSON.parse(await readFile(resolve(outputDir,'report.json'),'utf8')).blockers[0].defectKind,'simulated-failure');
});

test('oversized MCP matrix responses point to the complete summary instead of failing after export',async t=>{
 const {store,service,tools,id,revisionId}=await fixture(t),entries=Array.from({length:45},(_,index)=>({variantId:'v'+index,target:'standalone-browser-draft',status:'PASS'})),summary={format:'tora-variant-matrix-1',status:'EXPORTED',projectId:id,outputDir:resolve(store.root,'matrix'),exports:entries.map(entry=>({...entry,output:'/tmp/'+entry.variantId})),failures:[],entries};
 service.exportVariantMatrix=async()=>summary;
 const result=await tools.run({command:'export',id,revisionId,targets:['standalone-browser-draft'],variants:['v'],outputDir:summary.outputDir});
 assert.equal(result.truncated,true);assert.equal(result.exportCount,45);assert.equal(result.summaryPath,resolve(summary.outputDir,'matrix-summary.json'));assert.equal(result.exports,undefined);assert.equal(result.entries,undefined);
});
