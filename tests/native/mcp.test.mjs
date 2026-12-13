import test from 'node:test';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import {setTimeout,clearTimeout} from 'node:timers';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {NativeReview} from '../../scripts/lean/native/review.mjs';
import {createMcpServer} from '../../scripts/lean/native/mcp-server.mjs';
import {AssetCatalog} from '../../scripts/lean/native/asset-catalog.mjs';
import {exportProjectFile,importProjectFile} from '../../scripts/lean/native/local-bundle.mjs';

async function client(t,{isolatedWorkspace=false}={}){
 await mkdir('reports',{recursive:true});const root=await mkdtemp(resolve('reports/tora-mcp-test-'));
 const brief=resolve(root,'playable.md');await writeFile(brief,'Playable test brief: preserve rewarding feedback.');
 const child=spawn(process.execPath,[resolve('scripts/lean/native/mcp-server.mjs')],{cwd:tmpdir(),env:{...process.env,TORA_PROJECT_STORE:isolatedWorkspace?resolve(root,'.tora','store'):resolve(root,'store'),...(isolatedWorkspace?{TORA_WORKSPACE_ROOT:root}:{}),TORA_PLAYABLE_BRIEF:brief},stdio:['pipe','pipe','pipe']});
 let serial=0,stderr='';const pending=new Map();child.stderr.on('data',chunk=>stderr+=chunk);
 const lines=createInterface({input:child.stdout});
 lines.on('line',line=>{let response;try{response=JSON.parse(line);}catch(error){for(const p of pending.values())p.reject(error);return;}const p=pending.get(response.id);if(p){pending.delete(response.id);clearTimeout(p.timer);p.resolve(response);}});
 child.on('exit',code=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('MCP exited '+code+': '+stderr));}pending.clear();});
 t.after(async()=>{child.kill();lines.close();await rm(root,{recursive:true,force:true});});
 const request=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('MCP timeout '+method+': '+stderr));},90000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 const init=await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'tora-test',version:'1.0'}});assert.equal(init.result.protocolVersion,'2025-11-25');
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const call=(name,args={})=>request('tools/call',{name,arguments:args});
 const value=response=>{assert.equal(response.error,undefined,JSON.stringify(response));assert.notEqual(response.result.isError,true,JSON.stringify(response));return response.result.structuredContent??JSON.parse(response.result.content.find(c=>c.type==='text').text);};
 const blocked=await call('tora_create',{id:'before-brief',name:'Must be rejected'});assert.equal(blocked.result.isError,true);assert.match(JSON.stringify(blocked.result),/E_MCP_READ_BRIEF_FIRST/);
 const removed=await call('tora_compose',{id:'compose-before-brief',concept:{}});assert.equal(removed.result.isError,true);assert.match(JSON.stringify(removed.result),/E_MCP_UNKNOWN_TOOL/);
 const loaded=await call('tora_brief');assert.notEqual(loaded.result.isError,true,JSON.stringify(loaded));
 return {root,brief,request,call,value,initialize:init};
}

async function directClient(t){
 await mkdir('reports',{recursive:true});const root=await mkdtemp(resolve('reports/tora-mcp-direct-'));
 const server=createMcpServer({workspaceRoot:root});t.after(async()=>{await server.close();await rm(root,{recursive:true,force:true});});
 let serial=0;
 const request=(method,params={})=>server.dispatch({jsonrpc:'2.0',id:++serial,method,params});
 const initialized=await request('initialize',{protocolVersion:'2025-11-25'});
 await server.dispatch({jsonrpc:'2.0',method:'notifications/initialized'});
 const call=(name,args={})=>request('tools/call',{name,arguments:args});
 const value=response=>{assert.equal(response.error,undefined,JSON.stringify(response));assert.notEqual(response.result?.isError,true,JSON.stringify(response));return JSON.parse(response.result.content.find(item=>item.type==='text').text);};
 value(await call('tora_brief'));
 return {root,server,request,call,value,initialized};
}

test('MCP exposes current briefs and discoverable native tools from any working directory',async t=>{
 const c=await client(t),listed=await c.request('tools/list');assert.equal(listed.error,undefined);
 const names=listed.result.tools.map(x=>x.name);assert.equal(names.length,20);for(const name of ['tora_brief','tora_capabilities','tora_create','tora_inspect','tora_edit','tora_upload_assets','tora_render','tora_qa','tora_export','tora_history','tora_review_claim','tora_review_propose','tora_review_needs_scope'])assert.ok(names.includes(name),name);for(const removed of ['tora_compose','tora_upload_asset','tora_review_resolve','tora_intake_read','tora_intake_claim','tora_intake_build'])assert.ok(!names.includes(removed),removed);
 assert.deepEqual(c.initialize.result.capabilities,{tools:{},resources:{},prompts:{}});
 const qaSchema=listed.result.tools.find(tool=>tool.name==='tora_qa').inputSchema;
 assert.equal(qaSchema.properties.includeImages.type,'boolean');assert.ok(!qaSchema.required.includes('includeImages'));
 assert.equal(qaSchema.properties.preferWebp.type,'boolean');
 assert.equal(listed.result.tools.find(tool=>tool.name==='tora_export').inputSchema.properties.preferWebp.type,'boolean');
 const uploadSchema=listed.result.tools.find(tool=>tool.name==='tora_upload_assets').inputSchema;
 assert.equal(uploadSchema.properties.preferWebp.type,'boolean');
 assert.ok(uploadSchema.properties.items.items.properties.asset.properties.mime.enum.includes('image/webp'));
 assert.ok(uploadSchema.properties.items.items.properties.asset.properties.mime.enum.includes('font/woff2'));
 const brief=await c.call('tora_brief');assert.notEqual(brief.result.isError,true);const text=JSON.stringify(brief.result);assert.ok(text.includes('preserve rewarding feedback'));assert.ok(text.includes('Mandatory visual-method selection'));assert.ok(text.includes('generated/custom assets'));assert.ok(!text.includes('Asset creation and image generation are outside this authoring workflow'));
 const winGuidance=resolve('skills/tora-playables/references/win-effects-and-cta.md');
 assert.match(c.value(brief).documents.find(item=>item.name==='authoring').text,/Listen to the packaged mix/);
 assert.match(c.value(brief).instructions,/Start original themes with tora_create/);
 assert.deepEqual(c.value(brief).documents.find(document=>document.name==='winEffectsAndCta'),{
  name:'winEffectsAndCta',path:winGuidance,text:await readFile(winGuidance,'utf8'),
 });
 await writeFile(c.brief,'Updated live playable brief.');assert.ok(JSON.stringify((await c.call('tora_brief')).result).includes('Updated live playable brief.'));
 const cap=c.value(await c.call('tora_capabilities',{names:['native.image.v1']}));assert.ok(JSON.stringify(cap).includes('native.image.v1'));
});

test('MCP roundtrip preserves edits, revisions, preview and editable exports',async t=>{
 const c=await client(t,{isolatedWorkspace:true}),id='mcp-proof';const created=c.value(await c.call('tora_create',{id,name:'MCP proof'}));
 const operations=[
  {kind:'createScene',scene:{id:'scene.win',label:'Win',role:'end-card'}},
  {kind:'createScene',scene:{id:'scene.timeout',label:'Timeout',role:'end-card'}},
  {kind:'createComponent',component:{id:'label',contract:'native.text.v1',transform:[1,0,0,1,70,100],parameters:{text:'MCP roundtrip'}}},
  {kind:'createComponent',component:{id:'play',contract:'native.button.v1',transform:[1,0,0,1,80,250],parameters:{width:180,height:96}}},
  {kind:'putVariable',variable:{id:'score',label:'Score',type:'number',initial:0}},
  {kind:'putBehavior',behavior:{id:'play.deadline',componentId:'play',kind:'timer',parameters:{seconds:15,repeat:false}}},
  {kind:'putBinding',binding:{id:'play.tap',event:{kind:'click',componentId:'play'},actions:[{kind:'add',variableId:'score',value:1}]}},
  {kind:'putBinding',binding:{id:'play.win',event:{kind:'variableChange',variableId:'score'},condition:{variableId:'score',op:'gte',value:2},actions:[{kind:'changeScene',sceneId:'scene.win'}]}},
  {kind:'putBinding',binding:{id:'play.timeout',event:{kind:'timer',behaviorId:'play.deadline'},condition:{variableId:'score',op:'lt',value:2},actions:[{kind:'changeScene',sceneId:'scene.timeout'}]}},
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
 ];
 const preview=c.value(await c.call('tora_edit',{id,expected:created.expected,operations,scope:[],previewOnly:true}));assert.equal(preview.status,'PREVIEW');
 assert.deepEqual(c.value(await c.call('tora_inspect',{id})).expected,created.expected);
 const edited=c.value(await c.call('tora_edit',{id,expected:created.expected,operations,scope:[],scopeCreates:true}));assert.equal(edited.status,'COMMITTED');
 const inspected=c.value(await c.call('tora_inspect',{id,full:true}));assert.equal(inspected.project.components.find(x=>x.id==='label').parameters.text,'MCP roundtrip');
 const stale=await c.call('tora_edit',{id,expected:created.expected,operations,scope:['label']});assert.equal(stale.result.isError,true);assert.match(JSON.stringify(stale.result),/E_NATIVE_STALE/);
 const render=resolve(c.root,'preview.html');c.value(await c.call('tora_render',{id,output:render}));assert.match(await readFile(render,'utf8'),/MCP roundtrip/);
 const html=resolve(c.root,'playable.html');c.value(await c.call('tora_export',{id,output:'playable.html'}));assert.match(await readFile(html,'utf8'),/MCP roundtrip/);
 const bundle=resolve(c.root,'project.tora.json');c.value(await c.call('tora_export',{id,format:'project',output:bundle}));assert.ok(JSON.stringify(JSON.parse(await readFile(bundle,'utf8'))).includes('MCP roundtrip'));
 c.value(await c.call('tora_history',{id,expected:edited.expected,action:'undo'}));assert.equal(c.value(await c.call('tora_inspect',{id,full:true})).project.components.length,0);
});

test('new work excludes demos, preserves direct IDs and recognizes renamed or prepared samples',async t=>{
 const c=await directClient(t);
 const listed=params=>c.call('tora_list_assets',params).then(c.value);
 const fresh=await listed({kind:'audio',query:'arcade'});
 assert.deepEqual(fresh.assets,[]);
 assert.match(fresh.advisory,/original|studio|theme/i);
 const samples=await listed({kind:'audio',query:'arcade',includeLegacyDemos:true});
 assert.ok(samples.assets.length);
 assert.ok(samples.assets.every(item=>item.legacyDemo&&item.usageScope==='legacy-demo'));
 assert.ok(samples.advisory);
 const [cue]=samples.assets;
 const catalog=new AssetCatalog();
 await Promise.all([catalog.load(),catalog.load()]);
 assert.equal(catalog.get([cue.id])[0].sha256,cue.sha256);
 assert.equal(catalog.legacyDemoSource({id:'renamed',hash:cue.sha256}),cue.sourceId);
 assert.equal(catalog.legacyDemoSource({provenance:JSON.stringify({preparedFrom:cue.sha256})}),cue.sourceId);
 assert.equal(catalog.legacyDemoSource({deliveryHash:cue.sha256}),cue.sourceId);
 assert.equal(catalog.legacyDemoSource({processing:{sourceSha256:cue.sha256}}),cue.sourceId);
 assert.equal(catalog.isLegacyDemo({author:cue.author,styleFamily:cue.styleFamily}),false);
 const lean=await new AssetCatalog({root:c.root,catalogPath:resolve('assets/free-assets/catalog.json'),packNames:[]}).load();
 assert.equal(lean.legacyDemoSource({hash:cue.sha256}),cue.sourceId);
 assert.throws(()=>lean.get([cue.id]),/E_ASSET_NOT_FOUND/);
 assert.ok(catalog.list({kind:'sprite'}).every(item=>!item.legacyDemo));
 assert.ok(catalog.list({kind:'mesh'}).every(item=>!item.legacyDemo));
 const id='clean-example';
 c.value(await c.call('tora_create',{id,name:'New original theme'}));
 const {project}=await c.server.service.read(id);
 assert.deepEqual(project.assets,[]);
 assert.deepEqual(project.components,[]);
});

test('bundled fonts carry the complete license through staging, HTML, upload and project import',async t=>{
 const c=await directClient(t),id='font-evidence';
 const {assets}=c.value(await c.call('tora_list_assets',{kind:'font'}));
 assert.equal(assets.length,4);
 assert.ok(assets.every(item=>item.kind==='font'&&item.usageScope==='reusable-font'&&!item.legacyDemo&&item.license==='OFL-1.1'));
 const notice=await readFile('assets/free-fonts/OFL-1.1.txt','utf8');
 const {expected}=c.value(await c.call('tora_create',{id,name:'Font evidence'}));
 const sources=assets.map(({id:sourceId},index)=>({sourceId,assetId:'display-'+index}));
 const staged=c.value(await c.call('tora_stage_cc0_assets',{id,expected,items:sources}));
 for(const asset of staged.assets){
  assert.equal(asset.rights,notice);
  const source=JSON.parse(asset.provenance);
  assert.equal(source.origin,'local-ofl');
  assert.equal(source.sourceHash,asset.hash);
  assert.ok(source.sourceUrl.endsWith('.woff2')&&source.licenseUrl.endsWith('/OFL.txt'));
 }
 const {project}=await c.server.service.read(id);
 const html=(await c.server.service.build(id,project)).html;
 assert.match(html,/Reserved Font Name 'Pirata'/);
 assert.match(html,/OTHER DEALINGS IN THE FONT SOFTWARE/);
 const bundle=await exportProjectFile(c.server.service,id);
 const imported=await importProjectFile(c.server.service,bundle,{copy:true});
 assert.equal((await c.server.service.read(imported.projectId)).project.assets[0].rights,notice);
 const data=JSON.parse(bundle).assets[staged.assets[0].hash];
 const uploaded=c.value(await c.call('tora_upload_assets',{id,expected:staged.expected,items:[{asset:{id:'font-upload',mime:'font/woff2',data,rights:notice}}]}));
 assert.equal(uploaded.assets[0].rights,notice);
});

test('starter media overrides identify omitted sources and require deliberate sample reuse',async t=>{
 const c=await directClient(t);
 const starter=c.value(await c.call('tora_starters')).starters.find(item=>item.id==='tap-targets-3d');
 assert.match(starter.roles.ui.input,/rings/);
 const partial={id:'partial-example',starter:starter.id,audio:{music:starter.roles.audio.music.sourceId}};
 const response=await c.call('tora_compose_starter',partial);
 assert.equal(response.result.isError,true);
 const {code,detail}=JSON.parse(response.result.content[0].text);
 assert.equal(code,'E_STARTER_INHERITED_ROLES');
 assert.ok(detail.inheritedRoles.includes('art.target1')&&detail.inheritedRoles.includes('audio.loss'));
 assert.ok(!detail.inheritedRoles.includes('audio.music'));
 assert.equal(detail.roles.audio.loss.sourceFile,'arcade-pop/loss.wav');
 const demo=c.value(await c.call('tora_compose_starter',{...partial,includeLegacyDemos:true}));
 assert.equal(demo.roles.audio.music.inherited,false);
 assert.ok(demo.inheritedRoles.includes('audio.loss')&&demo.inheritedRoles.includes('ui.hud'));
 const overrides=kind=>Object.fromEntries(Object.entries(starter.roles[kind]).map(([role,item])=>[role,item.sourceId]));
 const complete=c.value(await c.call('tora_compose_starter',{id:'all-roles',starter:starter.id,art:overrides('art'),audio:overrides('audio')}));
 assert.ok(complete.inheritedRoles.every(role=>role.startsWith('ui.')));
});

test('MCP composes complete editable drafts with verified starter assets and payout transitions',async t=>{
 const c=await client(t,{isolatedWorkspace:true});
 const discover=c.value(await c.call('tora_starters'));
 assert.deepEqual(discover.starters.map(starter=>starter.id),['stack-and-serve','tap-targets','tap-targets-3d','drag-sort','match-three','lane-rush-3d']);
 const rejected=await c.call('tora_compose_starter',{id:'stack-and-serve',starter:'stack-and-serve',art:{blue:'wrong-role'}});
 assert.equal(rejected.result.isError,true);
 assert.match(rejected.result.content[0].text,/E_STARTER_ART_ROLE/);
 const lowContrast=await c.call('tora_compose_starter',{
  id:'stack-and-serve',starter:'stack-and-serve',palette:{surface:'#392323'},
 });
 assert.equal(lowContrast.result.isError,true);
 assert.match(lowContrast.result.content[0].text,/E_STARTER_CONTRAST/);
 for(const {id:starter} of discover.starters){
  const deliver=starter==='stack-and-serve';
  const created=c.value(await c.call('tora_compose_starter',{id:starter,starter,ctaLabel:'Play today',winHoldSeconds:1.25,deliver}));
  if(deliver){
   assert.equal(created.qa.ok,true,JSON.stringify(created.qa));
   assert.equal(created.qa.storeCta['end-card'].ok,true);
   assert.equal(created.qa.storeCta.timeout.ok,true);
   assert.equal(created.qa.videoReachedEndCard,true);
   assert.match(await readFile(created.outputs.html,'utf8'),/Play today/);
   const bundle=JSON.parse(await readFile(created.outputs.project,'utf8'));
   assert.equal(bundle.project.revisionId,created.expected.revisionId);
  }
  assert.equal(created.status,'DRAFT');
  const inspected=c.value(await c.call('tora_inspect',{id:starter,full:true}));
  assert.deepEqual(inspected.expected,created.expected);
  const {components,assets,scenes,eventBindings}=inspected.project;
  assert.equal(components.find(component=>component.id==='scene.win.cta.label').parameters.text,'Play today');
  assert.deepEqual(scenes.filter(scene=>scene.role==='end-card').map(scene=>scene.id),['scene.win','scene.timeout']);
  assert.ok(eventBindings.some(binding=>binding.actions.some(action=>action.kind==='changeScene'&&action.sceneId==='scene.win'&&action.delaySeconds===1.25)));
  assert.ok(assets.every(asset=>JSON.parse(asset.provenance).license==='CC0-1.0'));
  const output=resolve(c.root,starter+'.html');
  c.value(await c.call('tora_export',{id:starter,output}));
  assert.match(await readFile(output,'utf8'),/Play today/);
  const duplicate=await c.call('tora_compose_starter',{id:starter,starter,name:'Duplicate'});
  assert.equal(duplicate.result.isError,true);
  assert.deepEqual(c.value(await c.call('tora_inspect',{id:starter})).expected,created.expected);
 }
});

test('MCP rejects unknown tools and invalid arguments without losing the session',async t=>{
 const c=await client(t);for(const [name,args]of [['tora_does_not_exist',{}],['tora_create',{}],['tora_create',{id:'bad/id',name:'Invalid'}]]){const response=await c.call(name,args);assert.ok(response.error||response.result?.isError,JSON.stringify(response));}
 const created=c.value(await c.call('tora_create',{id:'valid-after-errors',name:'Still healthy'}));assert.equal(created.status,'CREATED');
 const badEdit=await c.call('tora_edit',{id:'valid-after-errors',expected:created.expected,scope:['box'],operations:[{kind:'createComponent',component:{id:'box',contract:'native.rectangle.v1',parameters:{width:-10}}}]});
 assert.equal(badEdit.result.isError,true);
 const payload=JSON.parse(badEdit.result.content[0].text);
 assert.equal(payload.code,'E_NATIVE_PROPERTY');
 assert.equal(payload.detail.componentId,'box');
 assert.equal(payload.detail.key,'width');
});

test('MCP tora_brief falls back to in-repo docs/PLAYABLE_BRIEF.md on fresh machines with empty HOME',async t=>{
 await mkdir('reports',{recursive:true});const root=await mkdtemp(resolve('reports/tora-mcp-portable-'));
 const emptyHome=resolve(root,'empty-home');await mkdir(emptyHome,{recursive:true});
 const env={...process.env,HOME:emptyHome,USERPROFILE:emptyHome,TORA_PROJECT_STORE:resolve(root,'store')};
 delete env.TORA_PLAYABLE_BRIEF;
 const child=spawn(process.execPath,[resolve('scripts/lean/native/mcp-server.mjs')],{cwd:tmpdir(),env,stdio:['pipe','pipe','pipe']});
 let serial=0;const pending=new Map();const lines=createInterface({input:child.stdout});
 lines.on('line',line=>{const response=JSON.parse(line);const p=pending.get(response.id);if(p){pending.delete(response.id);p.resolve(response);}});
 t.after(async()=>{child.kill();lines.close();await rm(root,{recursive:true,force:true});});
 const req=(method,params={})=>new Promise(done=>{const id=++serial;pending.set(id,{resolve:done});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 await req('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'portable',version:'1.0'}});
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const briefRes=await req('tools/call',{name:'tora_brief',arguments:{}});
 assert.notEqual(briefRes.result.isError,true,JSON.stringify(briefRes));
 const data=JSON.parse(briefRes.result.content[0].text);
 const playable=data.documents.find(doc=>doc.name==='playable');
 assert.equal(playable.path,resolve('docs/PLAYABLE_BRIEF.md'));
 assert.match(playable.text,/Cohesive Art Direction/);
});


test('MCP uploads and attaches real PNG artwork to an editable image object',async t=>{
 const c=await client(t),id='mcp-image';const created=c.value(await c.call('tora_create',{id,name:'Image proof'}));
 const data=(await readFile('fixtures/native/ding-dang-assets/cat_0.png')).toString('base64');
 const uploaded=c.value(await c.call('tora_upload_assets',{id,expected:created.expected,items:[{asset:{id:'asset.hero',mime:'image/png',data,rights:'Repository fixture used only for integration verification; see fixture provenance.'}}]}));
 assert.equal(uploaded.status,'UPLOADED');
 const edited=c.value(await c.call('tora_edit',{id,expected:uploaded.expected,scope:['hero'],operations:[{kind:'createComponent',component:{id:'hero',contract:'native.image.v1',assetSlots:[{slotId:'source',assetId:'asset.hero'}],parameters:{width:100,height:100}}}]}));
 assert.equal(edited.status,'COMMITTED');
 const output=resolve(c.root,'image.tora.json');c.value(await c.call('tora_export',{id,format:'project',output}));
 const text=await readFile(output,'utf8'),bundle=JSON.parse(text);assert.ok(bundle.assets[uploaded.assets[0].hash]);assert.ok(text.includes('asset.hero'));
});


test('MCP uploads a bounded workspace file and reuses its retained original',async t=>{
 const c=await client(t),id='mcp-file-upload';const created=c.value(await c.call('tora_create',{id,name:'Workspace upload'}));
 const source=resolve(c.root,'source.png'),original=await readFile('fixtures/native/ding-dang-assets/cat_0.png');await writeFile(source,original);
 const uploaded=c.value(await c.call('tora_upload_assets',{id,expected:created.expected,items:[{filePath:source,asset:{id:'asset.hero',mime:'image/png',rights:'Repository fixture',optimize:'auto'}}]}));
 assert.equal(uploaded.status,'UPLOADED');assert.equal(uploaded.assets[0].optimization.originalBytes,original.length);
 const restored=c.value(await c.call('tora_upload_assets',{id,expected:uploaded.expected,items:[{asset:{id:'asset.hero',mime:'image/png',sourceHash:uploaded.assets[0].optimization.originalHash,rights:'Repository fixture',optimize:'lossless'}}]}));
 assert.equal(restored.status,'UPLOADED');assert.ok(restored.assets[0].bytes<=700000);
 const rejected=await c.call('tora_upload_assets',{id,expected:restored.expected,items:[{filePath:'/etc/passwd',asset:{id:'asset.bad',mime:'image/png',rights:'Invalid'}}]});
 assert.equal(rejected.result.isError,true);assert.match(JSON.stringify(rejected.result),/E_NATIVE_ASSET_PATH/);
});

test('MCP review tools (inspect includeReview, claim, propose, needs_scope) and tora_variants work end-to-end',async t=>{
 const c=await client(t,{isolatedWorkspace:true}),id='mcp-review-starter';
 const created=c.value(await c.call('tora_compose_starter',{id,starter:'tap-targets',name:'MCP Review Starter'}));
 const store=new ProjectStore(resolve(c.root,'.tora','store'),{workspaceRoot:c.root});
 const review=new NativeReview(new NativeService(store,new EditorState(store)));
 const req1=await review.request(id,{
  requestId:randomUUID(),baseline:created.expected,
  notes:[{noteId:randomUUID(),text:'Update opening hint copy',scope:['starter.hint.text'],allowCreates:false}],
 });
 const inspected=c.value(await c.call('tora_inspect',{id,includeReview:true}));
 assert.equal(inspected.review.length,1);
 assert.equal(inspected.review[0].requestId,req1.id);
 assert.equal(inspected.review[0].status,'waiting');

 const claimed=c.value(await c.call('tora_review_claim',{id,requestId:req1.id}));
 assert.equal(claimed.status,'claimed');
 assert.deepEqual(claimed.authorizedScopes,['starter.hint.text']);

 const proposed=c.value(await c.call('tora_review_propose',{
  id,requestId:req1.id,proposalId:randomUUID(),
  operations:[{kind:'setParameter',id:'starter.hint.text',key:'text',value:'TAP FAST!'}],
  addressedNoteIds:req1.notes.map(n=>n.noteId),
  summary:'Shortened opening hint.',
 }));
 assert.equal(proposed.status,'candidate',JSON.stringify(proposed));
 assert.equal(proposed.candidate.qa.ok,true);
 // Baseline remains unchanged until explicit acceptance.
 assert.notEqual(c.value(await c.call('tora_inspect',{id,ids:['starter.hint.text']})).records.find(r=>r.id==='starter.hint.text').parameters.text,'TAP FAST!');

 const req2=await review.request(id,{
  requestId:randomUUID(),baseline:created.expected,
  notes:[{noteId:randomUUID(),text:'Change CTA button too',scope:['starter.hint.text'],allowCreates:false}],
 });
 c.value(await c.call('tora_review_claim',{id,requestId:req2.id}));
 const needs=c.value(await c.call('tora_review_needs_scope',{id,requestId:req2.id,reason:'Need scene.win.cta.label scope'}));
 assert.equal(needs.status,'needs-scope');

 // Shared variants dispatch through MCP
 const listed0=c.value(await c.call('tora_variants',{id,action:'list'}));
 assert.equal(listed0.variants.length,0);
 const preset=c.value(await c.call('tora_variants',{id,action:'preset',preset:'high-contrast-cta',variantId:'bold-cta',label:'Bold CTA'}));
 assert.equal(preset.variants.length,1);
 const diffed=c.value(await c.call('tora_variants',{id,action:'diff',variantId:'bold-cta'}));
 assert.equal(diffed.variant.id,'bold-cta');
 const deleted=c.value(await c.call('tora_variants',{id,action:'delete',variantId:'bold-cta'}));
 assert.equal(deleted.variants.length,0);
});


test('MCP prompts, resources, strict IDs, and upload preference schemas work end-to-end',async t=>{
 const c=await directClient(t);
 assert.deepEqual(c.initialized.result.capabilities,{tools:{},resources:{},prompts:{}});
 const prompts=await c.request('prompts/list');
 assert.deepEqual(prompts.result.prompts.map(prompt=>prompt.name),['create-playable','review-and-repair','localize-and-export-matrix']);
 const createPrompt=await c.request('prompts/get',{name:'create-playable',arguments:{brief:'A sunny sorting game'}});
 assert.match(createPrompt.result.messages[0].content.text,/A sunny sorting game/);
 assert.match(createPrompt.result.messages[0].content.text,/tora_qa/);
 assert.match(createPrompt.result.messages[0].content.text,/Listen to the packaged mix/);
 const reviewPrompt=await c.request('prompts/get',{name:'review-and-repair',arguments:{id:'mcp-resources',requestId:randomUUID()}});
 assert.match(reviewPrompt.result.messages[0].content.text,/tora_review_claim/);
 assert.match(reviewPrompt.result.messages[0].content.text,/Listen to the packaged mix/);
 const matrixPrompt=await c.request('prompts/get',{name:'localize-and-export-matrix',arguments:{id:'mcp-resources',locales:'es,fr',targets:'unity-ads-ua-playable'}});
 assert.match(matrixPrompt.result.messages[0].content.text,/es,fr/);
 for(const params of [
  {name:'review-and-repair',arguments:{id:'Bad_ID'}},
  {name:'localize-and-export-matrix',arguments:{id:'a',locales:'es'}},
  {name:'unknown',arguments:{}},
 ]){
  const rejected=await c.request('prompts/get',params);assert.equal(rejected.error.code,-32602,JSON.stringify(rejected));
 }
 const resources=await c.request('resources/list');
 assert.deepEqual(resources.result.resources.map(resource=>resource.uri),['tora://projects']);
 const templates=await c.request('resources/templates/list');
 assert.deepEqual(templates.result.resourceTemplates.map(resource=>resource.uriTemplate),[
  'tora://projects/{id}/tree','tora://projects/{id}/review','tora://projects/{id}/qa/latest',
 ]);
 const id='mcp-resources';c.value(await c.call('tora_create',{id,name:'Resource proof'}));
 const read=async uri=>{
  const response=await c.request('resources/read',{uri});assert.equal(response.error,undefined,JSON.stringify(response));
  assert.equal(response.result.contents[0].uri,uri);assert.equal(response.result.contents[0].mimeType,'application/json');
  return JSON.parse(response.result.contents[0].text);
 };
 assert.ok((await read('tora://projects')).projects.some(project=>project.id===id));
 assert.equal((await read(`tora://projects/${id}/tree`)).projectId,id);
 assert.equal((await read(`tora://projects/${id}/review`)).expected.revisionId,'initial');
 const reportDir=resolve(c.root,'.tora','native-projects',id,'qa','by-artifact','latest');await mkdir(reportDir,{recursive:true});
 await writeFile(resolve(reportDir,'report.json'),JSON.stringify({ok:true,format:'tora-creative-qa-1',warnings:[],blockers:[]}));
 assert.equal((await read(`tora://projects/${id}/qa/latest`)).ok,true);
 for(const uri of [
  'tora://projects/Bad_ID/tree','tora://projects/a/tree','tora://projects/mcp-resources/unknown',
  'tora://projects/mcp-resources/qa/latest/extra','https://example.com/projects/mcp-resources/tree',
 ]){
  const rejected=await c.request('resources/read',{uri});assert.equal(rejected.error.code,-32602,uri);assert.equal(rejected.error.message,'E_MCP_URI');
 }
 let forwarded;
 c.server.service.uploadBatch=async(projectId,input)=>{forwarded={projectId,input};return {assets:[],revisionId:'rev-'+randomUUID(),contentHash:'sha256:test'};};
 const uploaded=c.value(await c.call('tora_upload_assets',{id,expected:{revisionId:'initial',contentHash:'sha256:test'},preferWebp:true,items:[{asset:{id:'asset.image',mime:'image/webp',useOriginal:true,rights:'Schema forwarding test'}}]}));
 assert.equal(uploaded.status,'UPLOADED');assert.equal(forwarded.projectId,id);assert.equal(forwarded.input.assets[0].preferWebp,true);
 c.value(await c.call('tora_upload_assets',{id,expected:{revisionId:'initial',contentHash:'sha256:test'},preferWebp:true,items:[{asset:{id:'asset.font',mime:'font/woff2',useOriginal:true,rights:'Schema forwarding test'}}]}));
 assert.equal(Object.hasOwn(forwarded.input.assets[0],'preferWebp'),false);
 c.value(await c.call('tora_upload_assets',{id,expected:{revisionId:'initial',contentHash:'sha256:test'},preferWebp:false,items:[{asset:{id:'asset.image',mime:'image/png',useOriginal:true,rights:'Schema forwarding test'}}]}));
 assert.equal(Object.hasOwn(forwarded.input.assets[0],'preferWebp'),false);
});

test('MCP tora_qa omits inline PNG blocks by default, opts in with includeImages:true, and caps total base64 at 1.5 MB',async t=>{
 const c=await directClient(t),id='mcp-qa-images';
 c.value(await c.call('tora_create',{id,name:'QA image proof'}));
 const outputDir=resolve(c.root,'qa-output'),screenshots=resolve(outputDir,'screenshots');await mkdir(screenshots,{recursive:true});
 await writeFile(resolve(screenshots,'contact-sheet.png'),Buffer.alloc(32,1));
 await writeFile(resolve(screenshots,'filmstrip-interaction.png'),Buffer.alloc(1_100_000,2));
 await writeFile(resolve(screenshots,'filmstrip-end-card.png'),Buffer.alloc(40_000,3));
 c.server.service.runQa=async()=>({ok:true,format:'tora-creative-qa-1',outputDir,warnings:[],blockers:[],summary:{checkedStates:['opening']}});
 const defaultResponse=await c.call('tora_qa',{id});assert.notEqual(defaultResponse.result.isError,true,JSON.stringify(defaultResponse));
 assert.equal(defaultResponse.result.content.filter(item=>item.type==='image').length,0);
 assert.equal(defaultResponse.result.content.filter(item=>item.type==='text').length,1);
 const response=await c.call('tora_qa',{id,includeImages:true});assert.notEqual(response.result.isError,true,JSON.stringify(response));
 const images=response.result.content.filter(item=>item.type==='image');
 assert.equal(images.length,2);assert.ok(images.every(image=>image.mimeType==='image/png'));
 assert.ok(images.reduce((sum,image)=>sum+image.data.length,0)<=1_500_000);
 assert.ok(response.result.content.some(item=>item.type==='text'&&item.text==='Creative QA contact sheet'));
 assert.ok(response.result.content.some(item=>item.type==='text'&&item.text==='Creative QA interaction filmstrip'));
 assert.ok(!response.result.content.some(item=>item.type==='text'&&item.text==='Creative QA end-card filmstrip'));
 await writeFile(resolve(screenshots,'filmstrip-end-card.png'),Buffer.alloc(10,3));
 const all=await c.call('tora_qa',{id,includeImages:true});
 assert.equal(all.result.content.filter(item=>item.type==='image').length,3);
 assert.ok(all.result.content.some(item=>item.type==='text'&&item.text==='Creative QA end-card filmstrip'));
 const without=await c.call('tora_qa',{id,includeImages:false});
 assert.equal(without.result.content.filter(item=>item.type==='image').length,0);
 assert.equal(without.result.content.filter(item=>item.type==='text').length,1);
});
