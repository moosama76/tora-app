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
   const stall=report.blockers.find(row=>row.defectKind==='end-card-unreachable');
   assert.equal(stall.metrics.phase,'scene.play');
   assert.ok(stall.metrics.elapsedMs>0);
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


function stagedFlow({passive=false}={}){
 const operations=[];
 const button=(id,sceneId,x,enabled=true)=>operations.push({kind:'createComponent',component:{
  id,sceneId,contract:'native.button.v1',transform:[1,0,0,1,x,310],parameters:{width:90,height:84,enabled},
 }});
 const binding=(id,event,actions,condition)=>operations.push({kind:'putBinding',binding:{id,event,actions,...(condition?{condition}:{})}});
 const timer=(id,seconds,autoplay)=>operations.push({kind:'putBehavior',behavior:{id,kind:'timer',componentId:'one',parameters:{seconds,repeat:false,autoplay}}});
 const change=sceneId=>({kind:'changeScene',sceneId});
 const enable=(componentId,value)=>({kind:'setComponent',componentId,key:'enabled',value});
 const start=behaviorId=>({kind:'startTimer',behaviorId});
 const phase=value=>({kind:'set',variableId:'play.phase',value});
 for(const ending of ['win','timeout','defeat']){
  const sceneId='scene.'+ending,componentId=ending+'.cta';
  operations.push({kind:'createScene',scene:{id:sceneId,role:'end-card',label:ending}});
  button(componentId,sceneId,150);
  binding(ending+'.store',{kind:'click',componentId},[{kind:'store'}]);
 }
 operations.push({kind:'putVariable',variable:{id:'play.phase',type:'string',label:'Phase',initial:'one'}});
 button('one','scene.play',40);
 button('two','scene.play',150,false);
 button('three','scene.play',260,false);
 timer('reload.one',1.6,false);
 timer('reload.two',1.6,false);
 timer('danger',8,false);
 timer('play.deadline',25,true);
 binding('one.tap',{kind:'click',componentId:'one'},[enable('one',false),phase('reload'),start('reload.one'),start('danger')]);
 binding('two.open',{kind:'timer',behaviorId:'reload.one'},[enable('two',true),phase('two')]);
 binding('two.tap',{kind:'click',componentId:'two'},[enable('two',false),phase('reload'),start('reload.two')]);
 binding('three.open',{kind:'timer',behaviorId:'reload.two'},[enable('three',true),phase('three')]);
 binding('three.tap',{kind:'click',componentId:'three'},[change('scene.win')]);
 binding('danger.expire',{kind:'timer',behaviorId:'danger'},[change('scene.defeat')],passive?{variableId:'play.phase',op:'eq',value:'never'}:undefined);
 binding('deadline.expire',{kind:'timer',behaviorId:'play.deadline'},[change('scene.timeout')]);
 return applyOperations(emptyProject({id:'staged-flow',name:'Staged flow',androidUrl:'https://play.google.com/store/apps/details?id=com.tora.staged'}),operations).project;
}

test('playthrough waits through two disabled gaps, tests defeat at 8 s and independently verifies the 25 s deadline',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tora-wave-qa-')),browser=await chromium.launch();
 t.after(()=>rm(root,{recursive:true,force:true}));
 t.after(()=>browser.close());
 for(const passive of [false,true]){
  const {html}=await compileNative(stagedFlow({passive}),{target:'standalone-browser-draft'});
  const report=await runBrowserQa({html,outputDir:join(root,passive?'passive':'active'),browser,motionFilmstrip:false});
  const outcome=name=>report.states.filter(row=>row.state===name&&row.status==='checked');
  assert.equal(outcome('end-card').length,4,JSON.stringify(report.blockers));
  assert.ok(outcome('end-card').every(row=>row.phase==='three'&&row.elapsedMs>=3000));
  assert.equal(outcome('timeout').length,4);
  assert.ok(outcome('timeout').every(row=>row.scene==='scene.timeout'&&row.runtimeMs>=24900));
  assert.ok(report.checks.storeCta.timeout.ok);
  if(passive){
   const miss=report.blockers.find(row=>row.defectKind==='defeat-unreachable');
   assert.equal(miss.metrics.scene,'scene.timeout');
   assert.equal(outcome('defeat').length,0);
  }else{
   assert.deepEqual(report.blockers,[]);
   assert.ok(report.interactions.every(row=>row.within150Ms&&row.stateCommitMs<=150&&row.visibleResponseMs<=150));
   assert.equal(outcome('defeat').length,4);
   assert.ok(outcome('defeat').every(row=>row.scene==='scene.defeat'&&row.runtimeMs>=7900&&row.runtimeMs<9000));
   assert.ok(report.checks.storeCta.defeat.ok);
  }
 }
});

test('pressing an inert target does not earn feedback credit from unrelated motion or startup',async t=>{
 const outputDir=await mkdtemp(join(tmpdir(),'tora-idle-qa-')),browser=await chromium.launch();
 t.after(()=>rm(outputDir,{recursive:true,force:true}));
 t.after(()=>browser.close());
 const fixture=burgerFlow(false);
 const binding=fixture.eventBindings.find(row=>row.id==='layer.tap');
 binding.actions=[{kind:'set',variableId:'stacked',value:0}];
 const {project}=applyOperations(fixture,[
  {kind:'createComponent',component:{id:'decoration',sceneId:'scene.play',contract:'native.ellipse.v1',transform:[1,0,0,1,180,170],parameters:{width:30,height:30}}},
  {kind:'putBehavior',behavior:{id:'ambient',kind:'oscillate',componentId:'decoration',parameters:{axis:'x',amplitude:80,periodSeconds:1,phase:0}}},
 ]);
 const {html}=await compileNative(project,{target:'standalone-browser-draft'});
 const report=await runBrowserQa({html,outputDir,browser,autoEndCard:false,motionFilmstrip:false});
 assert.equal(report.blockers.filter(row=>row.defectKind==='interaction-zero-delta').length,4,JSON.stringify(report.interactions));
 assert.ok(report.interactions.every(row=>!row.within150Ms));
});
