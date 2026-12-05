import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {URL} from 'node:url';
import {chromium} from 'playwright';
import {createEditorServer} from '../../scripts/lean/editor.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {NativeReview,REVIEW_JOURNAL_FORMAT} from '../../scripts/lean/native/review.mjs';
import {NativeAgentTools} from '../../scripts/lean/native/agent-tools.mjs';
import {composeStarter} from '../../scripts/lean/native/starters.mjs';
import {AssetCatalog} from '../../scripts/lean/native/asset-catalog.mjs';
import {RemoteCc0Fetcher} from '../../scripts/lean/native/remote-cc0-fetcher.mjs';
import {PACKAGE_ROOT} from '../../scripts/lean/runtime-paths.mjs';
import {importFixture} from '../helpers/native-fixture.mjs';
import {nativeApi} from '../../scripts/lean/native/api.mjs';

const passingQa=async()=>({ok:true,format:'tora-creative-qa-1',warnings:[],blockers:[],screenshots:[],summary:{checkedStates:['opening']},checks:{browser:{}}});
const identity=current=>({revisionId:current.revisionId,contentHash:current.contentHash});
async function fixture(t,{qaRunner=passingQa}={}){
 const root=await mkdtemp(resolve('reports/review-v2-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store),{qaRunner}),review=new NativeReview(service);
 const id='generic-review';
 await service.create({id,name:'Generic review'});
 let current=await service.read(id);
 const envelope={format:'tora-transaction-1',expected:identity(current),operations:[
  {kind:'createComponent',component:{id:'caption',contract:'native.text.v1',sceneId:'scene.play',parameters:{text:'Before'}}},
  {kind:'createComponent',component:{id:'other',contract:'native.text.v1',sceneId:'scene.play',parameters:{text:'Other'}}},
  {kind:'putBehavior',behavior:{id:'caption.timer',componentId:'caption',kind:'timer',parameters:{seconds:30,repeat:false}}},
 ]};
 const preview=await service.preview(id,envelope);
 await service.transact(id,{...envelope,previewDigest:preview.previewDigest});
 current=await service.read(id);
 return {root,store,service,review,id,current};
}
async function request(review,id,current,overrides={}){
 return review.request(id,{requestId:randomUUID(),baseline:identity(current),notes:[{
  noteId:randomUUID(),text:'Update the selected caption.',scope:['caption'],allowCreates:false,...overrides,
 }]});
}
function textOperation(text='After'){return {kind:'setParameter',id:'caption',key:'text',value:text};}

test('scoped native proposals build isolated candidates and accept one undoable revision',async t=>{
 const {service,review,id,current}=await fixture(t),baseline=current.project;
 const saved=await request(review,id,current);
 assert.equal(saved.status,'waiting');
 const claimed=await review.claim(id,saved.id);
 assert.deepEqual(claimed.baseline,identity(current));
 assert.deepEqual(claimed.authorizedScopes,['caption']);
 const proposal={requestId:saved.id,proposalId:randomUUID(),operations:[textOperation()],addressedNoteIds:saved.notes.map(note=>note.noteId),summary:'Updated caption.'};
 const candidate=await review.propose(id,proposal);
 assert.equal(candidate.status,'candidate',JSON.stringify(candidate));
 assert.equal(candidate.candidate.artifactHash.startsWith('sha256:'),true);
 assert.equal(candidate.candidate.qa.ok,true);
 assert.deepEqual((await service.read(id)).project,baseline);
 assert.deepEqual(await review.propose(id,proposal),candidate);
 await assert.rejects(review.propose(id,{...proposal,summary:'Different payload'}),/E_REVIEW_EXISTS/);
 assert.equal((await review.candidate(id,saved.id)).project.components.find(record=>record.id==='caption').parameters.text,'After');
 const inspection=await new NativeAgentTools(service).run({command:'inspect',id,includeReview:true});
 assert.equal(inspection.review[0].requestId,saved.id);
 const promoted=await review.promote(id,saved.id);
 assert.equal((await service.read(id)).project.components.find(record=>record.id==='caption').parameters.text,'After');
 assert.deepEqual(await review.promote(id,saved.id),promoted);
 await service.navigate(id,{expected:promoted,action:'undo'});
 assert.deepEqual((await service.read(id)).project,baseline);
});

test('computed diffs reject out-of-scope edits, cascades, and unsafe creates',async t=>{
 const {service,review,id,current}=await fixture(t);
 const outside=await request(review,id,current);
 await review.claim(id,outside.id);
 const outsideResult=await review.propose(id,{requestId:outside.id,proposalId:randomUUID(),operations:[{kind:'setParameter',id:'other',key:'text',value:'Nope'}],addressedNoteIds:outside.notes.map(note=>note.noteId),summary:'Out of scope.'});
 assert.equal(outsideResult.reason,'E_REVIEW_OUTSIDE_SCOPE');
 const cascade=await request(review,id,current);
 await review.claim(id,cascade.id);
 const cascadeResult=await review.propose(id,{requestId:cascade.id,proposalId:randomUUID(),operations:[{kind:'deleteComponent',ids:['caption'],mode:'subtree'}],addressedNoteIds:cascade.notes.map(note=>note.noteId),summary:'Delete caption.'});
 assert.equal(cascadeResult.reason,'E_REVIEW_OUTSIDE_SCOPE');
 const unsafe=await request(review,id,current,{scope:['$project.base'],allowCreates:true});
 await review.claim(id,unsafe.id);
 const unsafeResult=await review.propose(id,{requestId:unsafe.id,proposalId:randomUUID(),operations:[{kind:'putBehavior',behavior:{id:'new.timer',componentId:'caption',kind:'timer',parameters:{seconds:2,repeat:false}}}],addressedNoteIds:unsafe.notes.map(note=>note.noteId),summary:'Unsafe create.'});
 assert.equal(unsafeResult.reason,'E_REVIEW_OUTSIDE_SCOPE');
 assert.deepEqual((await service.read(id)).project,current.project);
});

test('authorized creates follow shared reference rules and proposals cover every note',async t=>{
 const {review,id,current}=await fixture(t);
 const saved=await request(review,id,current,{allowCreates:true});
 await review.claim(id,saved.id);
 const proposal={requestId:saved.id,proposalId:randomUUID(),operations:[{kind:'putBehavior',behavior:{id:'caption.pulse',componentId:'caption',kind:'animation',parameters:{property:'opacity',from:1,to:.5,seconds:1,loop:false}}}],addressedNoteIds:saved.notes.map(note=>note.noteId),summary:'Add caption animation.'};
 assert.equal((await review.propose(id,proposal)).status,'candidate');
 const second=await request(review,id,current);
 await review.claim(id,second.id);
 await assert.rejects(review.propose(id,{...proposal,requestId:second.id,proposalId:randomUUID(),addressedNoteIds:[]}),/E_REVIEW_NOTE_COVERAGE/);
});

test('stale candidates cannot be read or promoted and discard preserves baseline',async t=>{
 const {service,review,id,current}=await fixture(t);
 const saved=await request(review,id,current);
 await review.claim(id,saved.id);
 await review.propose(id,{requestId:saved.id,proposalId:randomUUID(),operations:[textOperation()],addressedNoteIds:saved.notes.map(note=>note.noteId),summary:'Update.'});
 const storeEnvelope={format:'tora-transaction-1',expected:identity(current),operations:[{kind:'setStore',url:'https://play.google.com/store/apps/details?id=com.example.changed'}]};
 const preview=await service.preview(id,storeEnvelope);
 await service.transact(id,{...storeEnvelope,previewDigest:preview.previewDigest});
 await assert.rejects(review.candidate(id,saved.id),/E_NATIVE_STALE/);
 await assert.rejects(review.promote(id,saved.id),/E_NATIVE_STALE/);
 const latest=await service.read(id),fresh=await request(review,id,latest);
 await review.discard(id,fresh.id);
 assert.deepEqual((await service.read(id)).project,latest.project);
});

test('failed candidate QA remains diagnostic and cannot be promoted',async t=>{
 const failingQa=async()=>({ok:false,format:'tora-creative-qa-1',warnings:[],blockers:[{defectKind:'layout',message:'Clipped'}],screenshots:[],summary:{checkedStates:[]},checks:{browser:{}}});
 const {review,id,current}=await fixture(t,{qaRunner:failingQa});
 const saved=await request(review,id,current);
 await review.claim(id,saved.id);
 const result=await review.propose(id,{requestId:saved.id,proposalId:randomUUID(),operations:[textOperation()],addressedNoteIds:saved.notes.map(note=>note.noteId),summary:'Broken layout.'});
 assert.equal(result.status,'rejected');
 assert.equal(result.reason,'E_CREATIVE_QA');
 assert.equal(result.creativeQa.blockers[0].defectKind,'layout');
 await assert.rejects(review.promote(id,saved.id),/E_REVIEW_STATUS/);
});

test('legacy review entries stay visible but cannot use the new execution protocol',async t=>{
 const {service,review,id,current}=await fixture(t);
 const legacyId=randomUUID();
 await service.history.commitRevision(id,current.revisionId,async journal=>{
  journal.review={passesUsed:1,requests:[{id:legacyId,expected:identity(current),target:'cta',fields:['text'],moment:'end-card',note:'Historical note',status:'candidate'}]};
  return {state:journal,value:true};
 });
 const read=await review.read(id);
 assert.equal(read.format,REVIEW_JOURNAL_FORMAT);
 assert.equal(read.requests[0].id,legacyId);
 assert.equal(read.requests[0].readOnly,true);
 await assert.rejects(review.claim(id,legacyId),/E_REVIEW_NOT_FOUND/);
 await assert.rejects(review.promote(id,legacyId),/E_REVIEW_NOT_FOUND/);
});

test('review proposals work on both starters and a preserved legacy project',async t=>{
 const root=await mkdtemp(resolve('reports/review-starters-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new ProjectStore(root),service=new NativeService(store,new EditorState(store),{qaRunner:passingQa}),review=new NativeReview(service);
 const catalog=new AssetCatalog({root:PACKAGE_ROOT}),remoteFetcher=new RemoteCc0Fetcher({workspaceRoot:root,catalog});
 await composeStarter({id:'stack-and-serve',starter:'stack-and-serve',name:'Burger'},{service,catalog,remoteFetcher,workspaceRoot:root});
 await composeStarter({id:'tap-targets',starter:'tap-targets',name:'Racing'},{service,catalog,remoteFetcher,workspaceRoot:root});
 await importFixture(service,'tiny-harvest');
 for(const [id,recordId] of [['stack-and-serve','scene.win.title.text'],['tap-targets','starter.hint.text'],['tiny-harvest','harvest.cta.label']]){
  const current=await service.read(id),saved=await request(review,id,current,{scope:[recordId]});
  await review.claim(id,saved.id);
  const result=await review.propose(id,{requestId:saved.id,proposalId:randomUUID(),operations:[{kind:'setParameter',id:recordId,key:'text',value:'Play now'}],addressedNoteIds:saved.notes.map(note=>note.noteId),summary:'Updated call to action.'});
  assert.equal(result.status,'candidate',id+': '+JSON.stringify(result));
  assert.equal((await review.candidate(id,saved.id)).project.components.find(record=>record.id===recordId).parameters.text,'Play now');
  assert.equal((await service.read(id)).project.components.find(record=>record.id===recordId).parameters.text=== 'Play now',false);
 }
});

test('removed provider, intake, composition, and translation routes are unknown',async t=>{
 const {service}=await fixture(t),route=nativeApi(service);
 for(const path of ['/api/review/connection','/api/review-intakes','/api/review-intakes/abc/submit','/api/projects/from-chat','/api/projects/compose','/api/projects/example/variants/translate','/api/catalog/packs']){
  const handled=await route({method:'GET',headers:{host:'127.0.0.1:8001'}},{},new URL('http://127.0.0.1:8001'+path),8001);
  assert.equal(handled,false,path);
 }
});

test('HTTP review actions, per-note allowCreates isolation, asset ingest rejection, and needsScope after rejection',async t=>{
 const {store,review,id,current}=await fixture(t);
 const server=await createEditorServer({store,port:0});
 t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));});
 const origin=`http://127.0.0.1:${server.address().port}`;
 const reqId=randomUUID(),noteA=randomUUID(),noteB=randomUUID();
 const createdRes=await globalThis.fetch(`${origin}/api/projects/${id}/review`,{
  method:'POST',headers:{'Content-Type':'application/json',Origin:origin},
  body:JSON.stringify({
   action:'request',requestId:reqId,baseline:identity(current),
   notes:[
    {noteId:noteA,text:'Edit caption only without creating records on caption.',scope:['caption'],allowCreates:false,sceneId:'scene.play'},
    {noteId:noteB,text:'Allow base changes with creates enabled.',scope:['$project.base'],allowCreates:true},
   ],
  }),
 });
 assert.equal(createdRes.status,200,await createdRes.clone().text());
 const created=await createdRes.json();
 assert.equal(created.id,reqId);
 assert.equal(created.notes[0].sceneId,'scene.play');

 // Asset byte ingestion is rejected inside review proposals.
 await review.claim(id,reqId);
 const assetIngest=await review.propose(id,{
  requestId:reqId,proposalId:randomUUID(),
  operations:[{kind:'registerAsset',asset:{id:'asset.bad',hash:'sha256:'+'a'.repeat(64),mime:'image/png',bytes:4,rights:'test'}}],
  addressedNoteIds:[noteA,noteB],summary:'Try asset ingest',
 });
 assert.equal(assetIngest.status,'rejected');
 assert.equal(assetIngest.reason,'E_REVIEW_ASSET_INGEST');

 // Per-note allowCreates isolation: Note B allows creates on $project.base, NOT on caption (Note A has allowCreates:false).
 const rejected=await review.propose(id,{
  requestId:reqId,proposalId:randomUUID(),
  operations:[{kind:'putBehavior',behavior:{id:'caption.extra',componentId:'caption',kind:'timer',parameters:{seconds:3,repeat:false}}}],
  addressedNoteIds:[noteA,noteB],summary:'Try creating on non-create-authorized scope',
 });
 assert.equal(rejected.status,'rejected');
 assert.equal(rejected.reason,'E_REVIEW_OUTSIDE_SCOPE');
 assert.ok(rejected.detail?.outsideScope?.includes('caption.extra'),JSON.stringify(rejected));

 // External agent can call needsScope directly after a rejected proposal.
 const needs=await review.needsScope(id,reqId,'Need allowCreates on caption');
 assert.equal(needs.status,'needs-scope');

 // HTTP discard works cleanly.
 const discardRes=await globalThis.fetch(`${origin}/api/projects/${id}/review`,{
  method:'POST',headers:{'Content-Type':'application/json',Origin:origin},
  body:JSON.stringify({action:'discard',requestId:reqId}),
 });
 assert.equal(discardRes.status,200);
 const metaAfter=await globalThis.fetch(`${origin}/api/projects/${id}/review`).then(r=>r.json());
 assert.equal(metaAfter.requests.find(r=>r.id===reqId).status,'discarded');
});

test('browser E2E scoped review handoff, Before/After candidate comparison, accept/undo, and legacy journal reuse',async t=>{
 const root=await mkdtemp(resolve('reports/review-e2e-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new ProjectStore(root);
 const qaService=new NativeService(store,new EditorState(store),{qaRunner:passingQa});
 const review=new NativeReview(qaService);
 await importFixture(qaService,'tiny-harvest');
 const id='tiny-harvest';
 const baselineDoc=await qaService.read(id);
 const baselineCta=baselineDoc.project.components.find(c=>c.id==='harvest.cta.label').parameters.text;

 const server=await createEditorServer({store,port:0});
 t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));});
 const origin=`http://127.0.0.1:${server.address().port}`;

 const browser=await chromium.launch({headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1366,height:860}});
 const errors=[];page.on('pageerror',err=>errors.push(err.message));

 await page.goto(`${origin}/?project=${id}`,{waitUntil:'networkidle'});
 await page.waitForSelector('#review-before-toggle:not([disabled])');

 // 1. Open scope picker, verify preset chips & compact tray, pick harvest.cta.label, submit a review note
 await page.click('#review-note-toggle');
 await page.waitForSelector('.tora-scope-chip');
 await page.selectOption('#review-target','harvest.cta.label');
 assert.equal(await page.locator('#review-fields').getAttribute('open'),null,'Advanced exact records should stay collapsed by default');
 await mkdir(resolve('reports/non-tech-visual'),{recursive:true});
 await page.screenshot({path:resolve('reports/non-tech-visual/07-simplified-target-picker.png')});
 await page.fill('#review-note-text','Make the install button say PLAY FREE NOW');
 await page.click('#review-submit');
 await page.waitForSelector('details.review-manual summary');
 await page.click('details.review-manual summary');
 await page.waitForSelector('textarea[aria-label="Agent handoff"]');
 const handoff=await page.locator('textarea[aria-label="Agent handoff"]').inputValue();
 assert.match(handoff,/Project: tiny-harvest/);
 assert.match(handoff,/tora_review_claim/);
 const reqMatch=/Review request: ([0-9a-f-]+)/i.exec(handoff);
 assert.ok(reqMatch,'Handoff must contain request UUID');
 const requestId=reqMatch[1];

 // 2. External agent claims & proposes candidate targeting the scoped CTA label
 const claimed=await review.claim(id,requestId);
 assert.ok(claimed.authorizedScopes.includes('harvest.cta.label'));
 assert.ok(claimed.notes[0].sceneId,'Browser review note should record active sceneId');
 const proposed=await review.propose(id,{
  requestId,proposalId:randomUUID(),
  operations:[{kind:'setParameter',id:'harvest.cta.label',key:'text',value:'PLAY FREE NOW'}],
  addressedNoteIds:claimed.notes.map(n=>n.noteId),
  summary:'Updated install CTA label to PLAY FREE NOW.',
 });
 assert.equal(proposed.status,'candidate',JSON.stringify(proposed));

 // 3. Reload editor and inspect Before/After side-by-side comparison
 await page.reload({waitUntil:'networkidle'});
 await page.waitForSelector('#review-after:not([hidden])');
 await page.click('#review-moments button[data-moment="end-card"]');
 await page.waitForTimeout(150);
 await mkdir(resolve('reports/non-tech-visual'),{recursive:true});
 await page.screenshot({path:resolve('reports/non-tech-visual/06-review-before-after.png')});

 // 4. Accept candidate via "Use this version" button, then Undo back to baseline
 await page.click('#review-active button:has-text("Use this version")');
 await page.waitForSelector('#review-undo:not([hidden])');
 assert.equal((await qaService.read(id)).project.components.find(c=>c.id==='harvest.cta.label').parameters.text,'PLAY FREE NOW');
 await page.click('#review-undo');
 await page.waitForSelector('#review-redo:not([hidden])');
 assert.equal((await qaService.read(id)).project.components.find(c=>c.id==='harvest.cta.label').parameters.text,baselineCta);

 // 5. Legacy v1 review entry shows read-only notice and "Create new review from these notes" opens scope picker
 const latest=await qaService.read(id);
 const legacyId=randomUUID();
 await qaService.history.commitRevision(id,latest.revisionId,async journal=>{
  journal.review={passesUsed:1,requests:[{id:legacyId,expected:identity(latest),target:'cta',fields:['text'],moment:'end-card',note:'Legacy note text',status:'candidate'}]};
  return {state:journal,value:true};
 });
 await page.reload({waitUntil:'networkidle'});
 await page.waitForSelector('button:has-text("Create new review from these notes")');
 await page.click('button:has-text("Create new review from these notes")');
 assert.equal(await page.locator('#review-note-text').inputValue(),'Legacy note text');
 assert.equal(await page.locator('#review-fields').getAttribute('open'),'');

 assert.deepEqual(errors,[]);
});
