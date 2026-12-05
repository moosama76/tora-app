import {isDeepStrictEqual} from 'node:util';
import {Buffer} from 'node:buffer';
import {resolve} from 'node:path';
import {check,exact,identifier,references} from './document.mjs';
import {lowerAssets} from './assets.mjs';
import {exportProjectFile} from './local-bundle.mjs';
import {requireCreativeQa} from './service.mjs';
import {assertNativeScope,changedNativeRecords,nativeCollections} from './scope.mjs';
import {projectWinCueChoices} from './win-cues.mjs';
import {summarizeQuickEdit} from './quick-edit.mjs';

export const REVIEW_JOURNAL_FORMAT='tora-review-journal-2';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const identity=current=>({revisionId:current.revisionId,contentHash:current.contentHash});
const empty=()=>({format:REVIEW_JOURNAL_FORMAT,requests:[]});
const withoutFrame=({frame,...note})=>({...note,...(frame?{hasFrame:true}:{})});

function find(state,requestId){
 check(uuid(requestId),'E_REVIEW_ARGUMENT');
 const request=state.requests.find(item=>item.id===requestId);
 check(request,'E_REVIEW_NOT_FOUND');
 return request;
}
function publicRequest(request){
 const result={...request};
 delete result.operations;
 delete result.previewDigest;
 delete result.proposals;
 result.notes=request.notes.map(withoutFrame);
 return result;
}
function legacyRequest(request){
 const result={...request,readOnly:true};
 delete result.operations;
 delete result.previewDigest;
 delete result.proposals;
 delete result.modelRun;
 delete result.agentProgress;
 if(result.notes)result.notes=result.notes.map(withoutFrame);
 return result;
}
function scopeRecords(project){
 const records=nativeCollections.flatMap(collection=>project[collection].map(record=>({
  id:record.id,collection,label:record.label??record.kind??record.id,
  ...(record.sceneId?{sceneId:record.sceneId}:{}),...(record.componentId?{componentId:record.componentId}:{}),
  ...(record.parentId?{parentId:record.parentId}:{}),...(record.contract?{contract:record.contract}:{}),
  ...(record.kind?{kind:record.kind}:{}),
  references:[...new Set(references(record))],
 })));
 return [{id:'$project.base',collection:'base',label:'Project settings',references:[]},...records];
}
function validateFrame(frame){
 if(frame===undefined)return;
 check(typeof frame==='string'&&frame.length<=250000&&frame.length>=8,'E_REVIEW_FRAME');
 const bytes=Buffer.from(frame,'base64');
 check(bytes.toString('base64')===frame&&bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217,'E_REVIEW_FRAME');
}

function reviewMoments(project){
 const hasMatchBoard=project.gameplay.some(behavior=>behavior.kind==='match-board')&&project.variables.some(variable=>variable.id==='harvest.phase');
 if(hasMatchBoard){
  return {
   moments:[
    {id:'opening',label:'Opening'},
    {id:'first-harvest',label:'First harvest'},
    {id:'end-card',label:'End card'},
    ...(project.gameplay.some(behavior=>behavior.id==='harvest.deadline')?[{id:'timeout',label:'Timeout'}]:[]),
   ],
   momentRules:{phaseVariable:'harvest.phase',progressVariable:'harvest.moves',goal:3,progressMoment:'first-harvest'},
  };
 }
 const hasSalvage=project.components.some(component=>component.id==='salvage.ship')&&project.variables.some(variable=>variable.id==='salvage.phase');
 if(hasSalvage){
  return {
   moments:[
    {id:'opening',label:'Opening'},
    {id:'first-catch',label:'First catch'},
    {id:'end-card',label:'End card'},
    ...(project.gameplay.some(behavior=>behavior.id==='salvage.deadline')?[{id:'timeout',label:'Timeout'}]:[]),
   ],
   momentRules:{phaseVariable:'salvage.phase',progressVariable:'salvage.catches',goal:3,progressMoment:'first-catch'},
  };
 }
 const hasEndCard=project.scenes.some(scene=>scene.role==='end-card');
 const hasTimeout=hasEndCard&&(project.scenes.some(scene=>scene.role==='end-card'&&/fail|loss|timeout/i.test(scene.id))||project.gameplay.some(behavior=>behavior.kind==='timer'&&!behavior.parameters?.repeat));
 const hasPrimaryInput=project.gameplay.some(behavior=>behavior.kind==='aim-launch'||behavior.kind==='aim-launch-3d')||project.events.some(event=>event.kind==='click'&&project.eventBindings.some(binding=>binding.eventId===event.id));
 return {
  moments:[
   {id:'opening',label:'Opening'},
   ...(hasPrimaryInput?[{id:'first-input',label:'First input'}]:[]),
   ...(hasEndCard?[{id:'end-card',label:'End card'}]:[]),
   ...(hasTimeout?[{id:'timeout',label:'Timeout'}]:[]),
  ],
 };
}

export class NativeReview{
 constructor(service){this.service=service;}

 async journal(id){return this.service.history.readRevisionJournal(id);}
 async read(id){
  const [current,journal]=await Promise.all([this.service.read(id),this.journal(id)]);
  const review=journal.reviewV2??empty();
  const scopes=scopeRecords(current.project);
  const [variants,winCue]=await Promise.all([this.service.listVariants(id),projectWinCueChoices(current.project)]);
  const {moments,momentRules}=reviewMoments(current.project);
  return {
   format:REVIEW_JOURNAL_FORMAT,expected:identity(current),baseline:identity(current),accepted:current.accepted,
   canUndo:journal.index>0,canRedo:journal.index<journal.history.length-1,
   name:current.project.creativeBrief?.goal??id,storeUrl:current.project.base.storeUrl,scopes,moments,
   ...(momentRules?{momentRules}:{}),variants,quickEdit:summarizeQuickEdit(current.project),
   ...(winCue?{winCue}:{}),
   requests:[...(journal.review?.requests??[]).map(legacyRequest),...review.requests.map(publicRequest)],
   handoff:{projectId:id,pendingRequestIds:review.requests.filter(request=>['waiting','claimed','building','candidate'].includes(request.status)).map(request=>request.id)},
  };
 }
 async summaries(id){
  const journal=await this.journal(id),review=journal.reviewV2??empty();
  return review.requests.filter(request=>['waiting','claimed','building','candidate','needs-scope','rejected'].includes(request.status)).map(request=>({
   requestId:request.id,status:request.status,baseline:request.baseline,noteCount:request.notes.length,
   ...(request.candidate?{candidate:{summary:request.candidate.summary,artifactHash:request.candidate.artifactHash,qaOk:request.candidate.qa?.ok===true}}:{}),
  }));
 }
 async update(id,fn){
  const current=await this.service.read(id);
  return this.service.history.commitRevision(id,current.revisionId,async journal=>{
   journal.reviewV2??=empty();
   check(journal.reviewV2.format===REVIEW_JOURNAL_FORMAT,'E_REVIEW_JOURNAL');
   return {state:journal,value:await fn(journal.reviewV2,current)};
  });
 }
 async request(id,input){
  check(exact(input,['requestId','baseline','notes','replacesRequestId'])&&uuid(input.requestId)&&Array.isArray(input.notes)&&input.notes.length>=1&&input.notes.length<=8,'E_REVIEW_ARGUMENT');
  const notes=input.notes.map(note=>{
   check(exact(note,['noteId','text','frame','moment','sceneId','scope','allowCreates'])&&uuid(note.noteId)&&typeof note.text==='string'&&note.text.trim()&&note.text.length<=2000,'E_REVIEW_ARGUMENT');
   check(Array.isArray(note.scope)&&note.scope.length>=1&&note.scope.length<=64&&new Set(note.scope).size===note.scope.length&&note.scope.every(scope=>scope==='$project.base'||identifier(scope)),'E_REVIEW_SCOPE');
   check(note.allowCreates===undefined||typeof note.allowCreates==='boolean','E_REVIEW_ARGUMENT');
   check(note.moment===undefined||typeof note.moment==='string'&&note.moment.length<=64,'E_REVIEW_ARGUMENT');
   check(note.sceneId===undefined||identifier(note.sceneId),'E_REVIEW_ARGUMENT');
   validateFrame(note.frame);
   return {noteId:note.noteId,text:note.text.trim(),scope:[...note.scope],allowCreates:note.allowCreates===true,
    ...(note.frame?{frame:note.frame}:{}),...(note.moment?{moment:note.moment}:{}),...(note.sceneId?{sceneId:note.sceneId}:{})};
  });
  check(new Set(notes.map(note=>note.noteId)).size===notes.length,'E_REVIEW_ARGUMENT');
  return this.update(id,(state,current)=>{
   const prior=state.requests.find(request=>request.id===input.requestId);
   if(prior){
    check(isDeepStrictEqual([prior.baseline,prior.notes,prior.replacesRequestId],[input.baseline,notes,input.replacesRequestId]),'E_REVIEW_EXISTS');
    return publicRequest(prior);
   }
   check(isDeepStrictEqual(input.baseline,identity(current)),'E_NATIVE_STALE');
   const available=new Set(scopeRecords(current.project).map(record=>record.id));
   for(const note of notes){
    check(note.scope.every(scope=>available.has(scope)),'E_REVIEW_SCOPE');
    if(note.sceneId)check(current.project.scenes.some(scene=>scene.id===note.sceneId),'E_REVIEW_ARGUMENT');
   }
   if(input.replacesRequestId!==undefined){
    const replaced=find(state,input.replacesRequestId);
    check(isDeepStrictEqual(replaced.baseline,input.baseline),'E_NATIVE_STALE');
    check(['waiting','claimed','rejected','needs-scope','discarded'].includes(replaced.status),'E_REVIEW_STATUS');
    replaced.status='superseded';
   }
   const request={id:input.requestId,baseline:input.baseline,notes,status:'waiting',proposals:[],
    ...(input.replacesRequestId?{replacesRequestId:input.replacesRequestId}:{})};
   state.requests.push(request);
   return publicRequest(request);
  });
 }
 async claim(id,requestId){
  return this.update(id,(state,current)=>{
   const request=find(state,requestId);
   check(isDeepStrictEqual(request.baseline,identity(current)),'E_NATIVE_STALE');
   if(request.status==='candidate')return {...publicRequest(request),authorizedScopes:[...new Set(request.notes.flatMap(note=>note.scope))],allowCreates:request.notes.some(note=>note.allowCreates),notes:request.notes.map(withoutFrame),frames:request.notes.flatMap(note=>note.frame?[{noteId:note.noteId,data:note.frame}]:[])};
   if(request.status==='building'){
    const proposal=request.proposals.at(-1);
    return {...publicRequest(request),authorizedScopes:[...new Set(request.notes.flatMap(note=>note.scope))],allowCreates:request.notes.some(note=>note.allowCreates),pendingProposal:{proposalId:proposal.id,operations:proposal.operations,addressedNoteIds:proposal.addressedNoteIds,summary:proposal.summary},frames:request.notes.flatMap(note=>note.frame?[{noteId:note.noteId,data:note.frame}]:[])};
   }
   check(['waiting','claimed','rejected','needs-scope'].includes(request.status),'E_REVIEW_STATUS');
   request.status='claimed';
   return {...publicRequest(request),authorizedScopes:[...new Set(request.notes.flatMap(note=>note.scope))],allowCreates:request.notes.some(note=>note.allowCreates),
    frames:request.notes.flatMap(note=>note.frame?[{noteId:note.noteId,data:note.frame}]:[])};
  });
 }
 async needsScope(id,requestId,reason){
  check(typeof reason==='string'&&reason.trim()&&reason.length<=500,'E_REVIEW_ARGUMENT');
  return this.update(id,(state,current)=>{
   const request=find(state,requestId);
   check(isDeepStrictEqual(request.baseline,identity(current)),'E_NATIVE_STALE');
   check(['claimed','rejected'].includes(request.status),'E_REVIEW_STATUS');
   request.status='needs-scope';request.reason=reason.trim();
   return publicRequest(request);
  });
 }
 async propose(id,input){
  check(exact(input,['requestId','proposalId','operations','addressedNoteIds','summary'])&&uuid(input.proposalId)&&Array.isArray(input.operations)&&input.operations.length>0&&
   Array.isArray(input.addressedNoteIds)&&input.addressedNoteIds.every(uuid)&&typeof input.summary==='string'&&input.summary.trim()&&input.summary.length<=500,'E_REVIEW_ARGUMENT');
  const payload={operations:input.operations,addressedNoteIds:[...input.addressedNoteIds].sort(),summary:input.summary.trim()};
  const pending=await this.update(id,(state,current)=>{
   const request=find(state,input.requestId),prior=request.proposals.find(proposal=>proposal.id===input.proposalId);
   if(prior){
    check(isDeepStrictEqual({operations:prior.operations,addressedNoteIds:[...prior.addressedNoteIds].sort(),summary:prior.summary},payload),'E_REVIEW_EXISTS');
    if(request.status==='building'&&request.proposals.at(-1)===prior){
     check(isDeepStrictEqual(request.baseline,identity(current)),'E_NATIVE_STALE');
     return {resume:true,request:globalThis.structuredClone(request),project:current.project};
    }
    return {duplicate:true,request:publicRequest(request)};
   }
   check(isDeepStrictEqual(request.baseline,identity(current)),'E_NATIVE_STALE');
   check(['claimed','rejected','needs-scope'].includes(request.status),'E_REVIEW_STATUS');
   check(isDeepStrictEqual([...new Set(input.addressedNoteIds)].sort(),request.notes.map(note=>note.noteId).sort())&&new Set(input.addressedNoteIds).size===input.addressedNoteIds.length,'E_REVIEW_NOTE_COVERAGE');
   request.status='building';delete request.reason;delete request.detail;delete request.creativeQa;
   request.proposals.push({id:input.proposalId,...payload});
   return {request:globalThis.structuredClone(request),project:current.project};
  });
  if(pending.duplicate)return pending.request;
  let outcome;
  try{outcome=await this.buildCandidate(id,pending.request,input.proposalId,pending.project);}
  catch(error){
   const qa=error.creativeQa?{ok:false,blockers:error.creativeQa.blockers??[],warnings:error.creativeQa.warnings??[],...(error.creativeQa.outputDir?{outputDir:error.creativeQa.outputDir}:{})}:undefined;
   outcome={status:'rejected',reason:/^E_[A-Z0-9_]+$/.test(error.message)?error.message:'E_REVIEW_BUILD',...(error.detail?{detail:error.detail}:{}),...(qa?{creativeQa:qa}:{})};
  }
  return this.update(id,(state,current)=>{
   const request=find(state,input.requestId);
   if(request.status==='building'&&request.proposals.at(-1)?.id===input.proposalId){
    const result=isDeepStrictEqual(request.baseline,identity(current))?outcome:{status:'rejected',reason:'E_NATIVE_STALE'};
    Object.assign(request,result);
   }
   return publicRequest(request);
  });
 }
 async buildCandidate(id,request,proposalId,baselineProject){
  check(request.operations===undefined,'E_REVIEW_JOURNAL');
  const proposal=request.proposals.find(item=>item.id===proposalId);
  check(proposal&&proposal.operations.every(operation=>!['registerAsset','updateAsset'].includes(operation.kind)),'E_REVIEW_ASSET_INGEST');
  const preview=await this.service.preview(id,{format:'tora-transaction-1',expected:request.baseline,operations:proposal.operations});
  const changed=changedNativeRecords(baselineProject,preview.project);
  check(changed.length>0,'E_REVIEW_NO_CHANGE');
  const scope=[...new Set(request.notes.flatMap(note=>note.scope))];
  const allowCreates=request.notes.some(note=>note.allowCreates);
  const createScope=[...new Set(request.notes.filter(note=>note.allowCreates).flatMap(note=>note.scope))];
  assertNativeScope(baselineProject,preview.project,changed,scope,allowCreates,createScope);
  const candidateProject={...preview.project,revisionId:'rev-'+proposalId};
  const artifact=await this.service.build(id,candidateProject,'standalone-browser-draft');
  const outputDir=resolve(this.service.store.root,id,'qa','reviews',proposalId);
  const report=await this.service.runQa(id,{revisionId:request.baseline.revisionId,target:'standalone-browser-draft',project: candidateProject,artifact,outputDir,motionFilmstrip:true,recordVideo:false});
  requireCreativeQa(report);
  return {status:'candidate',operations:proposal.operations,previewDigest:preview.previewDigest,candidate:{
   id:proposalId,summary:proposal.summary,addressedNoteIds:proposal.addressedNoteIds,bytes:artifact.manifest.bytes,
   artifactHash:artifact.manifest.artifactHash,changedIds:changed,
   qa:{ok:true,format:report.format,artifactHash:report.artifactHash,outputDir:report.immutableOutputDir??report.outputDir,warnings:report.warnings??[],blockers:[]},
  }};
 }
 envelope(request){return {format:'tora-transaction-1',expected:request.baseline,operations:request.operations,previewDigest:request.previewDigest};}
 async candidate(id,requestId){
  const journal=await this.journal(id),request=find(journal.reviewV2??empty(),requestId);
  check(request.status==='candidate','E_REVIEW_STATUS');
  const current=await this.service.read(id);
  check(isDeepStrictEqual(request.baseline,identity(current)),'E_NATIVE_STALE');
  const {project,previewDigest}=await this.service.preview(id,this.envelope(request));
  check(previewDigest===request.previewDigest,'E_NATIVE_PREVIEW_STALE');
  const assets=await lowerAssets(resolve(this.service.store.root,id),project.assets);
  return {project,assets,artifactHash:request.candidate.artifactHash,qa:request.candidate.qa};
 }
 async promote(id,requestId){
  const journal=await this.journal(id),request=find(journal.reviewV2??empty(),requestId);
  if(request.status==='promoted')return request.revision;
  check(request.status==='candidate'&&request.candidate.qa?.ok===true,'E_REVIEW_STATUS');
  const committed=await this.service.transact(id,this.envelope(request),{
   guard:state=>check(find(state.reviewV2,requestId).status==='candidate','E_REVIEW_STATUS'),
   record:(state,revision)=>{Object.assign(find(state.reviewV2,requestId),{status:'promoted',revision});},
  });
  return {revisionId:committed.revisionId,contentHash:committed.contentHash};
 }
 async discard(id,requestId){
  return this.update(id,state=>{
   const request=find(state,requestId);
   check(request.status!=='promoted','E_REVIEW_STATUS');
   if(request.status!=='discarded')request.status='discarded';
   return publicRequest(request);
  });
 }
 async bundle(id){return JSON.parse(await exportProjectFile(this.service,id));}
 async post(id,input){
  const fields={request:['requestId','baseline','notes'],promote:['requestId'],discard:['requestId']}[input?.action];
  check(Array.isArray(fields)&&exact(input,['action',...fields,...(input.action==='request'?['replacesRequestId']:[])])&&fields.every(field=>Object.hasOwn(input,field)),'E_REVIEW_ARGUMENT');
  if(input.action==='request'){const {action,...rest}=input;void action;return this.request(id,rest);}
  return this[input.action](id,input.requestId);
 }
}
