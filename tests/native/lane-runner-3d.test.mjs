import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,Group,Matrix4,Mesh,MeshBasicMaterial} from 'three';
import {emptyProject,applyOperations} from '../../scripts/lean/native/document.mjs';
import {createLaneRunner3d,createCrowdSwarm3d,createGate3d} from '../../scripts/lean/native/runner-3d.mjs';
import {createInstancedMesh3d,updateInstancedMesh3d,createStage3dManager} from '../../scripts/lean/native/stage-3d.mjs';

const behavior=(id,componentId,kind,parameters)=>({kind:'putBehavior',behavior:{id,componentId,kind,parameters}});
const runnerParameters={speed:10,trackLength:20,trackHalfWidth:3,controlMode:'swipe-lanes',laneCount:3,lateralSpeed:20,dragSensitivity:.01,cameraOffsetX:0,cameraOffsetY:6,cameraOffsetZ:9,lookAheadZ:-10,progressVariableId:'progress',laneVariableId:'lane',finishZ:-20};
function project(){
 const operations=[
  {kind:'putVariable',variable:{id:'count',label:'Count',type:'number',initial:1}},
  {kind:'putVariable',variable:{id:'progress',label:'Progress',type:'number',initial:0}},
  {kind:'putVariable',variable:{id:'lane',label:'Lane',type:'number',initial:1}},
  {kind:'createComponent',component:{id:'stage',contract:'native.stage3d.v1',parameters:{followTargetId:'player'}}},
  {kind:'createComponent',component:{id:'player',contract:'native.mesh3d.v1',parentId:'stage',parameters:{primitive:'box'}}},
  {kind:'createComponent',component:{id:'crowd',contract:'native.mesh3d.v1',parentId:'stage',parameters:{primitive:'box'}}},
  {kind:'createComponent',component:{id:'gate.add',contract:'native.mesh3d.v1',parentId:'stage',parameters:{primitive:'box',z:-5}}},
  {kind:'createComponent',component:{id:'gate.mul',contract:'native.mesh3d.v1',parentId:'stage',parameters:{primitive:'box',x:3,z:-5}}},
  behavior('stage.runner','stage','lane-runner-3d',runnerParameters),
  behavior('crowd.swarm','crowd','crowd-swarm-3d',{countVariableId:'count',maxVisualUnits:48,spacing:.65,bobAmplitude:.08,bobFrequency:8,formation:'spiral'}),
  behavior('gate.add.rules','gate.add','gate-3d',{op:'add',value:4,targetVariableId:'count',width:2,pairedGateId:'gate.mul',hideOnPass:true,minResult:0}),
  behavior('gate.mul.rules','gate.mul','gate-3d',{op:'mul',value:10,targetVariableId:'count',width:2,hideOnPass:true}),
  {kind:'putBinding',binding:{id:'on.lane',event:{kind:'runnerLaneChange',componentId:'stage'},actions:[{kind:'set',variableId:'lane',value:1}]}},
  {kind:'putBinding',binding:{id:'on.finish',event:{kind:'runnerFinish',componentId:'stage'},actions:[{kind:'set',variableId:'progress',value:1}]}},
  {kind:'putBinding',binding:{id:'on.gate',event:{kind:'gatePass',componentId:'gate.add'},actions:[{kind:'set',variableId:'count',value:5}]}},
 ];
 return applyOperations(emptyProject({id:'lane-schema',name:'Lane schema'}),operations).project;
}

test('lane runner, crowd and gates accept valid references and reject ownership/type/exclusivity errors',()=>{
 const valid=project();assert.equal(valid.gameplay.filter(item=>item.kind==='gate-3d').length,2);
 assert.throws(()=>applyOperations(valid,[behavior('gate.add.rules','gate.add','gate-3d',{op:'div',value:0,targetVariableId:'count',width:2})]),/E_NATIVE_PROPERTY/);
 assert.throws(()=>applyOperations(valid,[{kind:'putVariable',variable:{id:'count',label:'Count',type:'string',initial:'many'}}]),/E_NATIVE_REFERENCE/);
 assert.throws(()=>applyOperations(valid,[behavior('crowd.swarm','stage','crowd-swarm-3d',{countVariableId:'count',maxVisualUnits:48,spacing:.65,bobAmplitude:.08,bobFrequency:8,formation:'grid'})]),/E_NATIVE_PHYSICS/);
 assert.throws(()=>applyOperations(valid,[behavior('stage.fps','stage','fps-controller-3d',{x:0,y:1.6,z:4,yaw:0,pitch:0,moveSpeed:0,lookSensitivity:.006})]),/E_NATIVE_PHYSICS/);
 assert.throws(()=>applyOperations(valid,[behavior('gate.add.rules','gate.add','gate-3d',{op:'add',value:1,targetVariableId:'count',width:2,pairedGateId:'player'})]),/E_NATIVE_REFERENCE/);
 assert.throws(()=>applyOperations(valid,[{kind:'setParameter',id:'stage',key:'followTargetId',value:'stage'}]),/E_NATIVE_REFERENCE/);
});

test('runner processes one-shot gates, pairs, lane/finish events, progress and chase camera deterministically',()=>{
 const variables={count:1,progress:0,lane:1},events=[];
 const options={target:{id:'player',x:0,z:0},getVariable:id=>variables[id]??0,setVariable:(id,value)=>{variables[id]=value;},onEvent:(kind,event)=>events.push(event)};
 const add=createGate3d({id:'add.rules',componentId:'add',parameters:{op:'add',value:4,targetVariableId:'count',width:2,pairedGateId:'mul',hideOnPass:true}},{id:'add',x:0,z:-2},options);
 const mul=createGate3d({id:'mul.rules',componentId:'mul',parameters:{op:'mul',value:10,targetVariableId:'count',width:2}},{id:'mul',x:3,z:-2},options);
 const runner=createLaneRunner3d({id:'stage.runner',componentId:'stage',parameters:{...runnerParameters,controlMode:'drag-x'}},{...options,gates:[add,mul]});
 runner.dragBy(20);runner.step(.3);
 assert.equal(variables.count,5);assert.equal(add.state.passed,true);assert.equal(add.state.hidden,true);assert.equal(mul.state.enabled,false);
 assert.equal(events.filter(event=>event.kind==='gatePass').length,1);assert.ok(Math.abs(runner.state.x-.2)<1e-9);
 runner.step(10);assert.equal(runner.state.finished,true);assert.equal(runner.state.z,-20);assert.equal(variables.progress,1);
 assert.equal(events.filter(event=>event.kind==='runnerFinish').length,1);
 assert.deepEqual(runner.camera(),{position:{x:.2,y:6,z:-11},lookAt:{x:.2,y:0,z:-30}});
 const crowd=createCrowdSwarm3d({id:'crowd.swarm',parameters:{countVariableId:'count',maxVisualUnits:4,spacing:1,bobAmplitude:.1,bobFrequency:2,formation:'grid'}},options);
 variables.count=99;const poses=crowd.update(runner.state,.25);assert.equal(poses.length,4);assert.deepEqual(poses[0],{index:0,x:-.3,y:Math.sin(.5)*.1,z:-20,rotationY:0});
 runner.reset();assert.equal(runner.state.z,0);assert.equal(add.state.enabled,true);assert.equal(mul.state.enabled,true);
});

test('swipe lanes emit once per accepted lane change and clamp at the track edges',()=>{
 const events=[],runner=createLaneRunner3d({id:'runner',componentId:'stage',parameters:{...runnerParameters,laneCount:3}},{target:{id:'player',x:0,z:0},onEvent:(kind,event)=>events.push(event)});
 assert.equal(runner.swipe('left'),true);assert.equal(runner.swipe('left'),false);assert.equal(runner.state.lane,0);
 runner.step(.1);assert.ok(runner.state.x<0);assert.equal(events.filter(event=>event.kind==='runnerLaneChange').length,1);
 assert.equal(runner.swipe('right'),true);assert.equal(runner.swipe('right'),true);assert.equal(runner.swipe('right'),false);assert.equal(runner.state.lane,2);
});

test('stage instancing uploads bounded transforms to one InstancedMesh',()=>{
 const source=new Group(),child=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial());child.position.x=2;source.add(child);
 const batch=createInstancedMesh3d(source,4);assert.equal(batch.isInstancedMesh,true);assert.equal(batch.count,0);
 const count=updateInstancedMesh3d(batch,[{x:1,y:2,z:3,scale:2},{x:4,y:5,z:6,rotationY:1}]);
 assert.equal(count,2);assert.equal(batch.count,2);assert.ok(batch.instanceMatrix.version>0);
 const matrix=new Matrix4();batch.getMatrixAt(1,matrix);assert.equal(matrix.elements[12],4);
 batch.geometry.dispose();child.geometry.dispose();child.material.dispose();
});

test('stage manager applies runner poses and manages a crowd batch without a WebGL renderer',()=>{
 const authored=project(),manager=createStage3dManager(authored,new Map());
 const stage=authored.components.find(component=>component.id==='stage');
 const {entry}=manager.syncStage(stage,{propsOf:component=>component.parameters,runnerPose:{runnerComponentId:'player',x:1,z:-2,camera:{position:{x:1,y:6,z:7},lookAt:{x:1,y:0,z:-12}}}});
 assert.equal(entry.nodes.get('player').position.x,1);assert.equal(entry.nodes.get('player').position.z,-2);assert.equal(entry.camera.position.z,7);
 const batch=manager.syncCrowdSwarm3d('stage','crowd',[{x:1,y:0,z:-2}],4);assert.equal(batch.count,1);assert.equal(entry.nodes.get('crowd').visible,false);
 manager.syncStage(stage,{propsOf:component=>component.parameters,runnerPose:{runnerComponentId:'player',x:1,z:-2,camera:{position:{x:1,y:6,z:7},lookAt:{x:1,y:0,z:-12}}}});
 assert.equal(entry.nodes.get('crowd').visible,false);assert.equal(manager.removeCrowdSwarm3d('stage','crowd'),true);assert.equal(entry.nodes.get('crowd').visible,true);
 manager.dispose();
});

test('custom font and WebP slots enforce MIME compatibility',()=>{
 const hash='sha256:'+'a'.repeat(64);
 const operations=[
  {kind:'registerAsset',asset:{id:'font.brand',hash,mime:'font/woff2',bytes:1024,rights:'Test font'}},
  {kind:'registerAsset',asset:{id:'image.webp',hash:'sha256:'+'b'.repeat(64),mime:'image/webp',bytes:1024,rights:'Test image'}},
  {kind:'registerAsset',asset:{id:'audio.click',hash:'sha256:'+'c'.repeat(64),mime:'audio/wav',bytes:1024,rights:'Test audio'}},
  {kind:'createComponent',component:{id:'copy',contract:'native.text.v1',assetSlots:[{slotId:'font',assetId:'font.brand'}]}},
  {kind:'createComponent',component:{id:'cta',contract:'native.button.v1',assetSlots:[{slotId:'source',assetId:'audio.click'}]}},
  {kind:'putBinding',binding:{id:'font.action',event:{kind:'sceneEnter',sceneId:'scene.play'},actions:[{kind:'setAsset',componentId:'cta',slotId:'font',assetId:'font.brand'}]}},
  {kind:'createComponent',component:{id:'picture',contract:'native.image.v1',assetSlots:[{slotId:'source',assetId:'image.webp'}]}},
 ];
 const valid=applyOperations(emptyProject({id:'font-schema',name:'Font schema'}),operations).project;assert.equal(valid.assets.length,3);
 assert.throws(()=>applyOperations(valid,[{kind:'replaceAsset',id:'copy',slotId:'font',assetId:'image.webp'}]),/E_NATIVE_ASSET_MIME/);
 assert.throws(()=>applyOperations(valid,[{kind:'replaceAsset',id:'picture',slotId:'source',assetId:'font.brand'}]),/E_NATIVE_ASSET_MIME/);
 assert.throws(()=>applyOperations(valid,[{kind:'updateAsset',asset:{...valid.assets.find(asset=>asset.id==='font.brand'),bytes:256001}}]),/E_NATIVE_ASSET/);
});
