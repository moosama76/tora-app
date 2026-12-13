import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout} from 'node:timers';

export const CREATIVE_QA_FORMAT='tora-creative-qa-1';
export const INTERACTION_LIMIT_MS=150;
export const MIN_TOUCH_PX=44;
export const DEFAULT_VIEWPORTS=Object.freeze([
 Object.freeze({width:320,height:568}),
 Object.freeze({width:390,height:844}),
 Object.freeze({width:768,height:1024}),
 Object.freeze({width:844,height:390}),
]);
export const stateOrder=['opening','after-first-input','end-card','timeout','defeat'];
export const canonical=value=>{
 if(typeof value==='number'&&!Number.isFinite(value))return null;
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>[key,canonical(value[key])]));
 return value;
};
export const hash=value=>'sha256:'+createHash('sha256').update(value).digest('hex');

export const delay=ms=>new Promise(resolveDelay=>setTimeout(resolveDelay,ms));
export const sortedViewport=(a,b)=>a.width-b.width||a.height-b.height;
export const viewportKey=viewport=>viewport?`${viewport.width}x${viewport.height}`:'';
const issueSort=(a,b)=>a.defectKind.localeCompare(b.defectKind)||(a.componentId??'').localeCompare(b.componentId??'')||viewportKey(a.viewport).localeCompare(viewportKey(b.viewport))||(a.detail??'').localeCompare(b.detail??'');
const artifactSort=(a,b)=>a.state.localeCompare(b.state)||viewportKey(a.viewport).localeCompare(viewportKey(b.viewport));


export function normalizeViewport(viewport){
 if(!viewport)return null;
 return {width:viewport.width,height:viewport.height};
}
export function issue(severity,defectKind,componentId,remediation,{viewport=null,detail,metrics,relatedComponentIds}={}){
 return {
  severity,defectKind,componentId:componentId??null,viewport:normalizeViewport(viewport),remediation,
  ...(detail?{detail}:{}),...(metrics?{metrics}:{}),...(relatedComponentIds?.length?{relatedComponentIds:[...relatedComponentIds].sort()}:{}),
 };
}
function summarize(states,screenshots,blockers,warnings){
 const viewports=[...new Map([...states,...screenshots].map(row=>[viewportKey(row.viewport),row.viewport]).filter(([,viewport])=>viewport)).values()].sort(sortedViewport);
 const checkedStates=[...new Set(states.filter(row=>row.status==='checked').map(row=>row.state))].sort((a,b)=>stateOrder.indexOf(a)-stateOrder.indexOf(b));
 const skippedStates=[...new Set(states.filter(row=>row.status!=='checked').map(row=>row.state))].sort((a,b)=>stateOrder.indexOf(a)-stateOrder.indexOf(b));
 return {blockers:blockers.length,warnings:warnings.length,viewports,checkedStates,skippedStates};
}
export function formatCreativeQaReport({scope='static',blockers=[],warnings=[],checks={},interactions=[],states=[],screenshots=[],contactSheets=[],motionFilmstrips=[],video=null}={}){
 const normalizedBlockers=blockers.map(row=>({...row,componentId:row.componentId??null,viewport:normalizeViewport(row.viewport)})).sort(issueSort);
 const normalizedWarnings=warnings.map(row=>({...row,componentId:row.componentId??null,viewport:normalizeViewport(row.viewport)})).sort(issueSort);
 const normalizedStates=states.map(row=>({...row,viewport:normalizeViewport(row.viewport)})).sort((a,b)=>viewportKey(a.viewport).localeCompare(viewportKey(b.viewport))||stateOrder.indexOf(a.state)-stateOrder.indexOf(b.state));
 const normalizedScreenshots=screenshots.map(row=>({...row,viewport:normalizeViewport(row.viewport)})).sort(artifactSort);
 const normalizedSheets=contactSheets.map(row=>({...row,viewports:(row.viewports??[]).map(normalizeViewport),triageOnly:true}));
 const normalizedFilmstrips=motionFilmstrips.map(row=>({...row,viewport:normalizeViewport(row.viewport),triageOnly:true})).sort((a,b)=>String(a.kind??'').localeCompare(String(b.kind??'')));
 const normalizedVideo=video?{...video,viewport:normalizeViewport(video.viewport),triageOnly:true}:null;
 return canonical({
  format:CREATIVE_QA_FORMAT,ok:normalizedBlockers.length===0,scope,
  summary:summarize(normalizedStates,normalizedScreenshots,normalizedBlockers,normalizedWarnings),
  blockers:normalizedBlockers,warnings:normalizedWarnings,checks,
  interactions:[...interactions].sort((a,b)=>viewportKey(a.viewport).localeCompare(viewportKey(b.viewport))),
  states:normalizedStates,screenshots:normalizedScreenshots,
  ...(normalizedSheets.length?{contactSheets:normalizedSheets}:{}),
  ...(normalizedFilmstrips.length?{motionFilmstrips:normalizedFilmstrips}:{}),
  ...(normalizedVideo?{video:normalizedVideo}:{}),
 });
}
export const formatQaReport=formatCreativeQaReport;
export function formatCreativeQaReportJson(report){return JSON.stringify(canonical(report),null,2)+'\n';}
export async function writeCreativeQaReport(report,outputDir){
 if(!outputDir)throw Error('A deterministic output directory is required');
 await mkdir(outputDir,{recursive:true});
 const path=resolve(outputDir,'report.json');
 await writeFile(path,formatCreativeQaReportJson(report));
 return path;
}


export function projectFromHtml(html){
 const match=String(html).match(/<script\b[^>]*\bid=["']project["'][^>]*>([\s\S]*?)<\/script>/i);
 if(!match)return undefined;
 return JSON.parse(match[1]);
}
