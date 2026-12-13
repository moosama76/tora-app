import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL,URL} from 'node:url';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import {IS_SOURCE_CHECKOUT} from '../runtime-paths.mjs';
import {
 CREATIVE_QA_FORMAT,INTERACTION_LIMIT_MS,MIN_TOUCH_PX,DEFAULT_VIEWPORTS,
 formatCreativeQaReport,formatQaReport,formatCreativeQaReportJson,writeCreativeQaReport,projectFromHtml,issue,
} from './qa/report.mjs';
import {runStaticPreflight,staticPreflight,preflight} from './qa/static-preflight.mjs';
import {runBrowserQa,runBrowserAudit,browserRunner} from './qa/layout-audit.mjs';
import {getPlaywrightBrowserVersion,getHostInit} from './qa/browser-session.mjs';

export {
 CREATIVE_QA_FORMAT,INTERACTION_LIMIT_MS,MIN_TOUCH_PX,DEFAULT_VIEWPORTS,
 formatCreativeQaReport,formatQaReport,formatCreativeQaReportJson,writeCreativeQaReport,projectFromHtml,
 runStaticPreflight,staticPreflight,preflight,runBrowserQa,runBrowserAudit,browserRunner,
 getPlaywrightBrowserVersion,getHostInit,
};

const hash=value=>'sha256:'+createHash('sha256').update(value).digest('hex');
const checkerSources=await Promise.all([
 readFile(new URL(import.meta.url)),
 readFile(new URL('./qa/report.mjs',import.meta.url)),
 readFile(new URL('./qa/static-preflight.mjs',import.meta.url)),
 readFile(new URL('./qa/layout-audit.mjs',import.meta.url)),
 readFile(new URL('./qa/browser-session.mjs',import.meta.url)),
 readFile(new URL('./qa/media-capture.mjs',import.meta.url)),
 readFile(new URL('./outcome-playthrough.mjs',import.meta.url)),
 readFile(new URL('./asset-catalog.mjs',import.meta.url)),
 readFile(new URL('./audio-analysis.mjs',import.meta.url)),
 readFile(new URL(IS_SOURCE_CHECKOUT?'../../../packages/test-harness/src/mraid-host.ts':'../../../crates/packer/trusted/mraid-host.iife.js',import.meta.url)),
 readFile(new URL(IS_SOURCE_CHECKOUT?'../../../packages/test-harness/src/vendor-hosts.ts':'../../../crates/packer/trusted/vendor-hosts.iife.js',import.meta.url)),
]);
export const CREATIVE_QA_CHECKER_VERSION='tora-creative-qa-1:'+hash(Buffer.concat(checkerSources));

// Fitting can remove unused assets or change the codec, size and digest under
// the same ID. Only use author records for provenance, never for playback data.
function qaInputs(html,options){
 const embedded=html?projectFromHtml(html):undefined;
 if(!embedded)return {project:options.project,options};
 return {project:embedded,options:{...options,authoredAssets:options.project?.assets,packaged:true,assetBytes:undefined}};
}

export async function runCreativeQa(options={}){
 if(!options.outputDir)throw Error('A deterministic output directory is required');
 const html=typeof options.html==='string'?options.html:typeof options.htmlString==='string'?options.htmlString:options.htmlPath?await readFile(options.htmlPath,'utf8'):undefined;
 const {project,options:preflight}=qaInputs(html,options);
 const staticReport=project?await runStaticPreflight(project,{...preflight,requireEndCards:options.requireEndCards??(options.autoEndCard!==false)}):formatCreativeQaReport({scope:'static',warnings:[issue('warning','static-preflight-unavailable',null,'Supply the native project or embed it in the HTML artifact to enable static preflight.')],checks:{project:false}});
 const browserReport=await runBrowserQa({...options,html,project});
 const staticMissing=new Set(staticReport.blockers.map(b=>b.defectKind).filter(k=>k==='end-card-win-missing'||k==='end-card-loss-missing'));
 const browserBlockers=browserReport.blockers.filter(b=>!staticMissing.has(b.defectKind));
 const report=formatCreativeQaReport({scope:'static+browser',blockers:[...staticReport.blockers,...browserBlockers],warnings:[...staticReport.warnings,...browserReport.warnings],interactions:browserReport.interactions,states:browserReport.states,screenshots:browserReport.screenshots,contactSheets:browserReport.contactSheets??[],motionFilmstrips:browserReport.motionFilmstrips??[],video:browserReport.video??null,checks:{static:staticReport.checks,browser:browserReport.checks}});
 await writeCreativeQaReport(report,options.outputDir);return report;
}

const usage='Usage: node scripts/lean/native/creative-qa.mjs <artifact.html> --output <directory> [--project <project.json>] [--catalog <catalog.json>] [--state-hook <globalFunction>] [--network <standalone|seven-network-profile-id>] [--static]';
function parseCli(argv){
 const result={};
 for(let index=0;index<argv.length;index++){
  const argument=argv[index];
  if(argument==='--static'){result.static=true;continue;}
  if(argument==='--help'||argument==='-h'){result.help=true;continue;}
  const names={'--html':'htmlPath','--project':'projectPath','--catalog':'catalogPath','--output':'outputDir','--state-hook':'stateHook','--network':'network'};
  const key=names[argument];
  if(!key){if(!argument.startsWith('-')&&!result.htmlPath){result.htmlPath=argument;continue;}throw Error(`Unknown argument: ${argument}`);}
  if(!argv[index+1])throw Error(`Missing value for ${argument}`);
  result[key]=argv[++index];
 }
 return result;
}
export async function runCli(argv=process.argv.slice(2),{log=globalThis.console.log,error=globalThis.console.error}={}){
 try{
  const args=parseCli(argv);
  if(args.help){log(usage);return 0;}
  if(!args.outputDir)throw Error(usage);
  if(!args.htmlPath&&!args.projectPath)throw Error(usage);
  const html=args.htmlPath?await readFile(args.htmlPath,'utf8'):undefined;
  const project=args.projectPath?JSON.parse(await readFile(args.projectPath,'utf8')):undefined;
  const catalog=args.catalogPath?JSON.parse(await readFile(args.catalogPath,'utf8')):undefined;
  let report;
  if(args.static){
   const inputs=qaInputs(html,{project,catalog});
   if(!inputs.project)throw Error('Static preflight requires a native project or embedded project JSON');
   report=await runStaticPreflight(inputs.project,inputs.options);await writeCreativeQaReport(report,args.outputDir);
  }else report=await runCreativeQa({htmlPath:args.htmlPath,html,project,...(catalog!==undefined?{catalog}:{}),outputDir:args.outputDir,stateHook:args.stateHook,network:args.network??'standalone'});
  log(formatCreativeQaReportJson(report));return report.ok?0:1;
 }catch(failure){error(failure.message);return 2;}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)process.exitCode=await runCli();
