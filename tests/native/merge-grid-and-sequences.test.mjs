import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject,applyOperations} from '../../scripts/lean/native/document.mjs';
import {createMergeGrid,createAnimationSequence} from '../../scripts/lean/native/merge-grid.mjs';

const behavior=(id,componentId,kind,parameters)=>({kind:'putBehavior',behavior:{id,componentId,kind,parameters}});
const gridParameters={rows:2,columns:2,cellWidth:60,cellHeight:50,gapPx:4,maxTier:2,tierPrototypeIds:['tier.one','tier.two'],scoreVariableId:'score',highestTierVariableId:'highest',occupiedCountVariableId:'occupied'};
function project(){
 return applyOperations(emptyProject({id:'grid-schema',name:'Grid schema'}),[
  {kind:'putVariable',variable:{id:'score',label:'Score',type:'number',initial:0}},
  {kind:'putVariable',variable:{id:'highest',label:'Highest',type:'number',initial:0}},
  {kind:'putVariable',variable:{id:'occupied',label:'Occupied',type:'number',initial:0}},
  {kind:'createComponent',component:{id:'board',contract:'native.group.v1'}},
  {kind:'createComponent',component:{id:'tier.one',contract:'native.image.v1',prototype:true}},
  {kind:'createComponent',component:{id:'tier.two',contract:'native.image.v1',prototype:true}},
  {kind:'createComponent',component:{id:'actor',contract:'native.rectangle.v1'}},
  behavior('board.grid','board','merge-grid',gridParameters),
  behavior('actor.sequence','actor','animation-sequence',{steps:[{property:'x',from:0,to:10,seconds:1,easing:'linear'},{property:'opacity',to:0,seconds:.5,fromCurrent:true}],loop:false}),
  {kind:'putBinding',binding:{id:'on.merge',event:{kind:'gridMerge',behaviorId:'board.grid'},actions:[{kind:'spawnInGrid',behaviorId:'board.grid',tier:1}]}},
  {kind:'putBinding',binding:{id:'on.max',event:{kind:'gridMaxTier',behaviorId:'board.grid'},actions:[{kind:'animate',behaviorId:'actor.sequence'}]}},
  {kind:'putBinding',binding:{id:'on.full',event:{kind:'gridFull',behaviorId:'board.grid'},actions:[{kind:'stopAnimation',behaviorId:'actor.sequence'}]}},
  {kind:'putBinding',binding:{id:'on.complete',event:{kind:'animationComplete',behaviorId:'actor.sequence'},actions:[{kind:'add',variableId:'score',value:1}]}},
 ]).project;
}

test('merge grid and animation sequence schema validate references, tiers, ownership and keyframes',()=>{
 const valid=project();assert.equal(valid.gameplay.length,2);
 assert.throws(()=>applyOperations(valid,[{kind:'setPrototype',id:'tier.two',value:false}]),/E_NATIVE_PROTOTYPE/);
 assert.throws(()=>applyOperations(valid,[behavior('board.grid','board','merge-grid',{...gridParameters,maxTier:3})]),/E_NATIVE_GRID/);
 assert.throws(()=>applyOperations(valid,[behavior('board.grid','actor','merge-grid',gridParameters)]),/E_NATIVE_GRID/);
 assert.throws(()=>applyOperations(valid,[behavior('actor.sequence','actor','animation-sequence',{steps:[{property:'x',from:2,fromCurrent:true,to:4,seconds:1}],loop:false})]),/E_NATIVE_PROPERTY/);
 assert.throws(()=>applyOperations(valid,[behavior('actor.sequence','actor','animation-sequence',{steps:[{property:'z',from:0,to:4,seconds:1}],loop:false})]),/E_NATIVE_PROPERTY/);
 assert.throws(()=>applyOperations(valid,[{kind:'putBinding',binding:{id:'bad.spawn',event:{kind:'gridMerge',behaviorId:'board.grid'},actions:[{kind:'spawnInGrid',behaviorId:'board.grid',tier:3}]}}]),/E_NATIVE_GRID/);
 assert.throws(()=>applyOperations(valid,[{kind:'putBinding',binding:{id:'bad.complete',event:{kind:'animationComplete',behaviorId:'board.grid'},actions:[{kind:'add',variableId:'score',value:1}]}}]),/E_NATIVE_REFERENCE/);
});

test('merge grid performs atomic upgrades, score/max events, swaps and invalid-drop snapback',()=>{
 const variables={score:0,highest:0,occupied:0},events=[];
 const grid=createMergeGrid({id:'board.grid',parameters:gridParameters},{getVariable:id=>variables[id],setVariable:(id,value)=>{variables[id]=value;},onEvent:(kind,event)=>events.push(event)});
 const first=grid.spawnInGrid(),second=grid.spawnInGrid();
 assert.deepEqual([first.row,first.column],[0,0]);assert.deepEqual([second.row,second.column],[0,1]);
 const merged=grid.drop(first.id,0,1);assert.equal(merged.type,'merge');assert.equal(merged.tier,2);assert.equal(grid.snapshot().occupiedCount,1);
 assert.equal(variables.score,2);assert.equal(variables.highest,2);assert.equal(events.filter(event=>event.kind==='gridMerge').length,1);assert.equal(events.filter(event=>event.kind==='gridMaxTier').length,1);
 const lower=grid.spawnInGrid(1),mismatched=grid.drop(lower.id,0,1);assert.equal(mismatched.type,'swap');
 assert.equal(grid.snapshot().cells[0].tier,2);assert.equal(grid.snapshot().cells[1].tier,1);
 const rejected=grid.dropAt(lower.id,61,10);assert.equal(rejected.type,'reject');assert.deepEqual(rejected.snapBack,{x:94,y:25});
 grid.spawnInGrid(1);grid.spawnInGrid(1);assert.equal(grid.snapshot().occupiedCount,4);assert.equal(events.filter(event=>event.kind==='gridFull').length,1);
 assert.equal(grid.spawnInGrid(1),null);assert.equal(events.filter(event=>event.kind==='gridFull').length,1);
 assert.equal(grid.remove(lower.id),true);assert.equal(grid.snapshot().occupiedCount,3);
 grid.reset();assert.equal(grid.snapshot().occupiedCount,0);assert.equal(variables.score,0);assert.deepEqual(grid.drainEvents(),[]);
});

test('max-tier pairs do not merge and deterministic IDs restart after reset',()=>{
 const grid=createMergeGrid({id:'grid',parameters:{...gridParameters,scoreVariableId:undefined,highestTierVariableId:undefined,occupiedCountVariableId:undefined}});
 const a=grid.spawn(2);grid.spawn(2);const result=grid.drop(a.id,0,1);assert.equal(result.type,'reject');assert.equal(grid.snapshot().occupiedCount,2);
 grid.reset();assert.equal(grid.spawn(1).id,'grid.1');
});

test('animation sequences honor easing, delays, fromCurrent, completion, looping and stop',()=>{
 const values={x:2,y:5},completed=[];
 const sequence=createAnimationSequence({id:'actor.sequence',parameters:{steps:[{property:'x',from:0,to:10,seconds:1,easing:'linear'},{property:'y',fromCurrent:true,to:15,seconds:1,delay:.5,easing:'linear'}],loop:false}},{read:key=>values[key],write:(key,value)=>{values[key]=value;},onComplete:event=>completed.push(event)});
 sequence.start();sequence.step(.5);assert.equal(values.x,5);sequence.step(.5);assert.equal(values.x,10);assert.equal(completed.length,0);
 sequence.step(.25);assert.equal(values.y,5);sequence.step(.75);assert.equal(values.y,10);sequence.step(.5);assert.equal(values.y,15);assert.equal(completed.length,1);assert.equal(sequence.active,false);
 const loop=createAnimationSequence({steps:[{property:'x',to:1,seconds:.2,easing:'linear'}],loop:true},{onComplete:event=>completed.push(event)});
 loop.start();loop.step(.45);assert.equal(loop.snapshot().completed,2);assert.equal(loop.active,true);loop.stop();const count=completed.length;loop.step(1);assert.equal(completed.length,count);
});
