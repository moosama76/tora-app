import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {compileNative} from '../../scripts/lean/native/compiler.mjs';
import {runBrowserQa} from '../../scripts/lean/native/creative-qa.mjs';
import {applyOperations, emptyProject} from '../../scripts/lean/native/document.mjs';

function burgerFlow(broken){
 const button=(id,sceneId)=>({kind:'createComponent',component:{
  id,sceneId,contract:'native.button.v1',transform:[1,0,0,1,95,300],parameters:{width:200,height:90},
 }});
 const binding=(id,event,actions,condition)=>({kind:'putBinding',binding:{id,event,actions,...(condition?{condition}:{})}});
 const timer=(id,seconds)=>({kind:'putBehavior',behavior:{id,kind:'timer',componentId:'ingredient',parameters:{repeat:false,seconds}}});
 const stacked={variableId:'stacked',op:'eq',value:5};
 const operations=[
  ...['win','timeout'].map(kind=>({kind:'createScene',scene:{id:'scene.'+kind,label:kind,role:'end-card'}})),
  button('ingredient','scene.play'),button('win.cta','scene.win'),button('timeout.cta','scene.timeout'),
  {kind:'putVariable',variable:{id:'stacked',label:'Stacked',type:'number',initial:0}},
  binding('layer.tap',{kind:'click',componentId:'ingredient'},[{kind:'add',variableId:'stacked',value:1}],
   {variableId:'stacked',op:'lt',value:5}),
  timer('deadline',9),
  binding('deadline.timeout',{kind:'timer',behaviorId:'deadline'},[{kind:'changeScene',sceneId:'scene.timeout'}],
   {variableId:'stacked',op:'lt',value:5}),
  binding('win.store',{kind:'click',componentId:'win.cta'},[{kind:'store'}]),
  binding('timeout.store',{kind:'click',componentId:'timeout.cta'},[{kind:'store'}]),
 ];
 if(broken){
  operations.push(timer('serve.timer',.1),
   binding('serve.expired',{kind:'timer',behaviorId:'serve.timer'},[{kind:'changeScene',sceneId:'scene.win'}],stacked));
 }else{
  operations.push(binding('serve.win',{kind:'variableChange',variableId:'stacked'},
   [{kind:'changeScene',sceneId:'scene.win',delaySeconds:.25}],stacked));
 }
 return applyOperations(emptyProject({
  id:'burger-flow',name:'Burger flow',androidUrl:'https://play.google.com/store/apps/details?id=com.playablelab.burgerstack',
 }),operations).project;
}

test('packaged QA requires real play to the winning CTA and separately exercises the timeout',async t=>{
 const output=await mkdtemp(join(tmpdir(),'tora-outcome-qa-'));
 t.after(()=>rm(output,{recursive:true,force:true}));
 const browser=await chromium.launch();
 t.after(()=>browser.close());
 for(const [broken,target]of [[true,'standalone-browser-draft'],[false,'unity-ads-ua-playable']]){
  const {html}=await compileNative(burgerFlow(broken),{target});
  const report=await runBrowserQa({
   html,network:target,outputDir:join(output,target),browser,motionFilmstrip:false,
  });
  const timeoutStates=report.states.filter(row=>row.state==='timeout');
  assert.equal(timeoutStates.length,4);
  assert.ok(timeoutStates.every(row=>row.mode==='real-timeout'));
  assert.equal(report.checks.storeCta.timeout.ok,true);
  const winStates=report.states.filter(row=>row.state==='end-card');
  assert.equal(winStates.length,4);
  if(broken){
   assert.ok(winStates.every(row=>row.reason==='end-card-unreachable'));
   assert.ok(report.blockers.some(row=>row.defectKind==='end-card-unreachable'));
   assert.equal(report.screenshots.filter(row=>row.state==='end-card').length,0);
  }else{
   assert.deepEqual(report.blockers,[]);
   assert.ok(winStates.every(row=>row.mode==='real-play'));
   assert.equal(report.checks.storeCta['end-card'].ok,true);
  }
 }
});

test('packaged Creative QA blocks playables missing a lose or timeout end scene',async t=>{
 const output=await mkdtemp(join(tmpdir(),'tora-missing-loss-qa-'));
 t.after(()=>rm(output,{recursive:true,force:true}));
 const browser=await chromium.launch();
 t.after(()=>browser.close());
 const winOnly=burgerFlow(false);
 winOnly.scenes=winOnly.scenes.filter(scene=>scene.id!=='scene.timeout');
 winOnly.components=winOnly.components.filter(component=>component.sceneId!=='scene.timeout');
 winOnly.gameplay=winOnly.gameplay.filter(behavior=>behavior.id!=='deadline');
 winOnly.events=winOnly.events.filter(event=>event.behaviorId!=='deadline'&&event.componentId!=='timeout.cta');
 winOnly.eventBindings=winOnly.eventBindings.filter(binding=>binding.id!=='deadline.timeout'&&binding.id!=='timeout.store');
 const {html}=await compileNative(winOnly,{target:'standalone-browser-draft'});
 const report=await runBrowserQa({html,outputDir:output,browser,motionFilmstrip:false});
 assert.equal(report.ok,false);
 assert.ok(report.blockers.some(blocker=>blocker.defectKind==='end-card-loss-missing'),JSON.stringify(report.blockers));
 assert.ok(report.states.filter(row=>row.state==='timeout').every(row=>row.reason==='end-card-loss-missing'));
});
