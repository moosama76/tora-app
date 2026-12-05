import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import process from 'node:process';
import {resolve} from 'node:path';
import {NativeAgentTools} from '../../scripts/lean/native/agent-tools.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
async function tools(t){await mkdir('reports',{recursive:true});const root=await mkdtemp(resolve('reports/agent-tools-'));t.after(()=>rm(root,{recursive:true,force:true}));const store=new ProjectStore(root);return new NativeAgentTools(new NativeService(store,new EditorState(store)));}
test('compact edits retain stale checks, dependency scope and usable exports',async t=>{const tool=await tools(t),id='compact-proof';let r=await tool.run({command:'create',id,name:'Compact proof'});assert.equal(r.capabilities,undefined);const operations=[{kind:'createComponent',component:{id:'button',contract:'native.button.v1',transform:[1,0,0,1,80,250],parameters:{width:180,height:64}}},{kind:'putVariable',variable:{id:'score',label:'Score',type:'number',initial:0}},{kind:'putBinding',binding:{id:'click',event:{kind:'click',componentId:'button'},actions:[{kind:'add',variableId:'score',value:1}]}}];r=await tool.run({command:'edit',id,expected:r.expected,operations,scope:['button','score','click','click.event']});assert.equal(r.status,'COMMITTED');const before=r.expected;const preview=await tool.run({command:'edit',id,expected:before,operations:[{kind:'deleteComponent',ids:['button'],mode:'subtree'}],scope:['button']});assert.equal(preview.status,'PREVIEW');assert.ok(preview.outsideScope.includes('click'));assert.deepEqual((await tool.run({command:'inspect',id})).expected,before);const changed=await tool.run({command:'edit',id,expected:before,operations:[{kind:'setParameter',id:'button',key:'width',value:180}],scope:['button']});await assert.rejects(tool.run({command:'edit',id,expected:before,operations:[{kind:'setParameter',id:'button',key:'width',value:190}],scope:['button']}),/E_NATIVE_STALE/);const context=await tool.run({command:'inspect',id,ids:['button'],fields:['parameters']});assert.ok(context.records.some(r=>r.id==='scene.play'));assert.ok(context.records.some(r=>r.id==='click.event'));assert.equal(context.records.find(r=>r.id==='button').parameters.width,180);await assert.rejects(tool.run({command:'edit',id,expected:changed.expected,operations:[{kind:'setParameter',id:'button',key:'width',value:-1}],scope:['button']}));assert.deepEqual((await tool.run({command:'inspect',id})).expected,changed.expected);const out=resolve(tool.service.store.root,'export.html');tool.service.qaRunner=async()=>({ok:true,blockers:[],warnings:[]});await tool.run({command:'export',id,output:out});assert.match(await readFile(out,'utf8'),/button/);});
test('context refuses oversized output rather than truncating and contracts are selective',async t=>{const tool=await tools(t),id='bounded-proof';let r=await tool.run({command:'create',id,name:'Bounded'});const operations=Array.from({length:50},(_,i)=>({kind:'createComponent',component:{id:'text.'+i,contract:'native.text.v1',parameters:{text:'x'.repeat(500)}}}));r=await tool.run({command:'edit',id,expected:r.expected,operations,scope:operations.map(o=>o.component.id)});assert.equal(r.status,'COMMITTED');await assert.rejects(tool.run({command:'inspect',id,ids:operations.map(o=>o.component.id)}),/E_AGENT_NARROW_SCOPE/);const selected=await tool.run({command:'contracts',names:['native.text.v1']});assert.deepEqual(Object.keys(selected),['native.text.v1']);});

test('scoped inspection returns only requested parameter descriptors and render honors an explicit scene',async t=>{const tool=await tools(t),id='preview-proof';const r=await tool.run({command:'create',id,name:'Preview proof'});await tool.run({command:'edit',id,expected:r.expected,scope:['scene.end','label'],operations:[{kind:'createScene',scene:{id:'scene.end',label:'End',role:'end-card'}},{kind:'createComponent',component:{id:'label',contract:'native.text.v1',sceneId:'scene.end',parameters:{text:'Final'}}}]});const context=await tool.run({command:'inspect',id,ids:['label'],fields:['parameters.text']});assert.deepEqual(Object.keys(context.contracts['native.text.v1'].properties),['text']);assert.deepEqual(context.records.find(r=>r.id==='label').parameters,{text:'Final'});const output=resolve(tool.service.store.root,'preview.html'),render=await tool.run({command:'render',id,sceneId:'scene.end',output});assert.equal(render.sceneId,'scene.end');assert.match(await readFile(output,'utf8'),/"edit":true,"sceneId":"scene.end"/);await assert.rejects(tool.run({command:'render',id,sceneId:'missing',output}),/E_AGENT_UNKNOWN_SCENE/);});

test('project-level changes require explicit base scope even without changed records',async t=>{const tool=await tools(t),id='base-scope-proof';let r=await tool.run({command:'create',id,name:'Base scope'});r=await tool.run({command:'edit',id,expected:r.expected,scope:['scene.end'],operations:[{kind:'createScene',scene:{id:'scene.end',label:'End',role:'end-card'}}]});for(const operation of [{kind:'setStore',url:'https://play.google.com/store/apps/details?id=com.example.changed'},{kind:'setStartScene',id:'scene.end'}]){const before=r.expected,preview=await tool.run({command:'edit',id,expected:before,scope:[],operations:[operation]});assert.equal(preview.status,'PREVIEW');assert.deepEqual(preview.changedIds,['$project.base']);assert.deepEqual(preview.outsideScope,['$project.base']);assert.deepEqual((await tool.run({command:'inspect',id})).expected,before);r=await tool.run({command:'edit',id,expected:before,scope:['$project.base'],operations:[operation],previewDigest:preview.previewDigest});assert.equal(r.status,'COMMITTED');assert.deepEqual(r.changedIds,['$project.base']);}const doc=(await tool.run({command:'inspect',id,full:true})).project;assert.equal(doc.base.startScene,'scene.end');assert.match(doc.base.storeUrl,/com.example.changed$/);});

test('variants command supports list, preset, diff, upsert, and delete through NativeAgentTools and agent-cli',async t=>{
 const tool=await tools(t),id='variants-cli-proof';
 const r=await tool.run({command:'create',id,name:'Variants CLI'});
 await tool.run({command:'edit',id,expected:r.expected,scope:['title','cta','cta.click','cta.click.event'],operations:[
  {kind:'createComponent',component:{id:'title',contract:'native.text.v1',parameters:{text:'Play Now'}}},
  {kind:'createComponent',component:{id:'cta',contract:'native.button.v1',parameters:{fill:'#2563eb'}}},
  {kind:'putBinding',binding:{id:'cta.click',event:{kind:'click',componentId:'cta'},actions:[{kind:'store'}]}},
 ]});
 assert.equal((await tool.run({command:'variants',id,action:'list'})).variants.length,0);
 const upserted=await tool.run({command:'variants',id,action:'upsert',variant:{id:'es-latam',label:'Spanish',language:'es',texts:{title:{text:'¡Juega ya!'}}}});
 assert.equal(upserted.variants.length,1);
 const diffed=await tool.run({command:'variants',id,action:'diff',variantId:'es-latam'});
 assert.equal(diffed.project.components.find(c=>c.id==='title').parameters.text,'¡Juega ya!');
 const cli=spawnSync(process.execPath,[resolve('scripts/lean/native/agent-cli.mjs')],{
  input:JSON.stringify({command:'variants',id,action:'list'}),
  env:{...process.env,TORA_PROJECT_STORE:tool.service.store.root},
  encoding:'utf8',
 });
 assert.equal(cli.status,0,cli.stderr);
 assert.equal(JSON.parse(cli.stdout).variants[0].id,'es-latam');
 const afterDelete=await tool.run({command:'variants',id,action:'delete',variantId:'es-latam'});
 assert.equal(afterDelete.variants.length,0);
});
