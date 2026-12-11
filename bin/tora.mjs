#!/usr/bin/env node
/** Unified Tora CLI: init, mcp, editor, doctor, check. */
import {execFile,spawn,spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,realpathSync} from 'node:fs';
import {access,constants as fsConstants,mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname,resolve} from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {IS_SOURCE_CHECKOUT,PACKAGE_ROOT,defaultStoreRoot,resolveEditorStateDir,resolveWorkspaceRoot} from '../scripts/lean/runtime-paths.mjs';
import {ensureNativeBinary,packageVersion,platformTarget,resolveNativeTool} from '../scripts/lean/native/native-bin.mjs';
import {assertStorePath} from '../scripts/lean/native/store-path.mjs';

const HELP=`Usage: tora <command> [options]

Commands:
  tora init [--client gemini|codex|claude-code|cursor|opencode|all|print] [--global]
            [--workspace <dir>] [--install-browsers|--skip-browsers] [--no-download] [--dry-run]
  tora mcp [--workspace <dir>] [--store <dir>]
  tora editor [--port 8001] [--no-open] [--workspace <dir>] [--store <dir>]
  tora doctor [--workspace <dir>] [--json]
  tora check <artifact|rules|assets> ...
  tora --version | --help
`;

function parseFlags(argv){
 const flags={},positional=[];
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];
  if(arg==='--help'||arg==='-h'){flags.help=true;continue;}
  if(arg==='--version'||arg==='-V'){flags.version=true;continue;}
  if(arg.startsWith('--')){
   const eq=arg.indexOf('=');
   if(eq!==-1){
    flags[arg.slice(2,eq)]=arg.slice(eq+1);
    continue;
   }
   const key=arg.slice(2);
   if(['global','dry-run','skip-browsers','install-browsers','no-download','no-open','json','local-bin'].includes(key)){
    flags[key]=true;
   }else{
    const next=argv[i+1];
    if(next===undefined||next.startsWith('--'))throw Error(`Missing value for --${key}`);
    flags[key]=next;
    i++;
   }
  }else{
   positional.push(arg);
  }
 }
 return {flags,positional};
}

function commandExists(cmd){
 const probe=spawnSync(process.platform==='win32'?'where':'which',[cmd],{stdio:'ignore'});
 return probe.status===0;
}

async function detectChromiumPath(){
 try{
  const {chromium}=await import('playwright');
  const execPath=chromium.executablePath();
  return {path:execPath,installed:Boolean(execPath&&existsSync(execPath))};
 }catch{
  return {path:'',installed:false};
 }
}

export function claudeDesktopConfigPath({platform=process.platform,home=homedir(),env=process.env}={}){
 if(platform==='darwin')return resolve(home,'Library','Application Support','Claude','claude_desktop_config.json');
 if(platform==='win32'){
  const appData=env.APPDATA||resolve(home,'AppData','Roaming');
  return resolve(appData,'Claude','claude_desktop_config.json');
 }
 return resolve(home,'.config','Claude','claude_desktop_config.json');
}

export function openBrowser(url){
 if(typeof url!=='string'||!/^http:\/\/127\.0\.0\.1:\d+\/[a-zA-Z0-9/?=._-]*$/.test(url))return false;
 try{
  const [cmd,args]=process.platform==='darwin'
   ?['open',[url]]
   :process.platform==='win32'
    ?['cmd',['/c','start','',url]]
    :['xdg-open',[url]];
  const child=spawn(cmd,args,{detached:true,stdio:'ignore',windowsHide:true});
  child.on('error',()=>{});
  child.unref();
  return true;
 }catch{
  return false;
 }
}

export function buildMcpClientEntry({workspaceRoot,localBin=IS_SOURCE_CHECKOUT}={}){
 const ws=resolveWorkspaceRoot(workspaceRoot);
 if(localBin){
  return {
   command:process.execPath,
   args:[resolve(PACKAGE_ROOT,'bin/tora.mjs'),'mcp','--workspace',ws],
  };
 }
 return {
  command:'npx',
  args:['-y','@tora-editor/tora','mcp','--workspace',ws],
 };
}

export function opencodeConfigPath({workspaceRoot,global=false,env=process.env,home=homedir()}={}){
 if(global)return resolve(env.XDG_CONFIG_HOME||resolve(home,'.config'),'opencode','opencode.json');
 return resolve(resolveWorkspaceRoot(workspaceRoot),'opencode.json');
}

export function hermesConfigPath({env=process.env,home=homedir()}={}){
 return resolve(env.HERMES_HOME||resolve(home,'.hermes'),'config.yaml');
}

export function dshConfigPath({profile='web',env=process.env,home=homedir()}={}){
 const name=String(profile||'web').trim();
 if(!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name))throw Error(`Invalid --profile "${profile}".`);
 return resolve(env.DSH_HOME||resolve(home,'.dsh'),'profiles',name,'cordis.patch.yml');
}

export function buildOpenCodeEntry(entry){
 return {
  type:'local',
  command:[entry.command,...(entry.args??[])],
  ...(entry.env&&Object.keys(entry.env).length?{environment:entry.env}:{}),
  enabled:true,
 };
}

async function writeAtomicWithBackup(filePath,serialized,{existed,dryRun}){
 if(dryRun)return;
 await mkdir(dirname(filePath),{recursive:true});
 const backupPath=filePath+'.bak';
 if(existed&&!existsSync(backupPath))copyFileSync(filePath,backupPath);
 const tmp=`${filePath}.${process.pid}.tmp`;
 try{
  await writeFile(tmp,serialized,'utf8');
  await rename(tmp,filePath);
 }finally{
  await rm(tmp,{force:true});
 }
}

export async function mergeJsonMcpConfig(filePath,serverName,entry,{dryRun=false,serverKey='mcpServers',defaultRoot}={}){
 let existing=defaultRoot?{...defaultRoot}:{};
 const existed=existsSync(filePath);
 if(existed){
  const raw=await readFile(filePath,'utf8');
  existing=raw.trim()?JSON.parse(raw):(defaultRoot?{...defaultRoot}:{});
  if(!existing||typeof existing!=='object'||Array.isArray(existing)){
   throw Error(`Config file is not a JSON object: ${filePath}`);
  }
 }
 const servers=existing[serverKey];
 if((serverKey==='servers'||serverKey==='mcp')&&servers!==undefined&&(!servers||typeof servers!=='object'||Array.isArray(servers))){
  throw Error(`Config field "${serverKey}" is not a JSON object: ${filePath}`);
 }
 const next={
  ...existing,
  [serverKey]:{
   ...(servers&&typeof servers==='object'&&!Array.isArray(servers)?servers:{}),
   [serverName]:entry,
  },
 };
 const serialized=JSON.stringify(next,null,2)+'\n';
 await writeAtomicWithBackup(filePath,serialized,{existed,dryRun});
 return {path:filePath,existed,dryRun,config:next};
}

function renderHermesServerYaml(serverName,entry,indent=2){
 const pad=n=>' '.repeat(indent+n);
 const lines=[
  `${pad(0)}${serverName}:`,
  `${pad(2)}command: ${JSON.stringify(entry.command)}`,
  `${pad(2)}args:`,
  ...(entry.args??[]).map(arg=>`${pad(4)}- ${JSON.stringify(arg)}`),
 ];
 if(entry.env&&Object.keys(entry.env).length){
  lines.push(`${pad(2)}env:`);
  for(const [k,v] of Object.entries(entry.env))lines.push(`${pad(4)}${k}: ${JSON.stringify(v)}`);
 }
 lines.push(`${pad(2)}timeout: 120`);
 return lines.join('\n');
}

export async function mergeHermesYamlConfig(filePath,serverName,entry,{dryRun=false}={}){
 const existed=existsSync(filePath);
 const raw=existed?(await readFile(filePath,'utf8')).replace(/\r\n/g,'\n'):'';
 let serialized;
 if(!raw.trim()){
  serialized=`mcp_servers:\n${renderHermesServerYaml(serverName,entry,2)}\n`;
 }else{
  const lines=raw.split('\n');
  if(lines.at(-1)==='')lines.pop();
  const sectionStart=lines.findIndex(line=>/^mcp_servers\s*:/.test(line));
  if(sectionStart===-1){
   serialized=[...lines,'','mcp_servers:',renderHermesServerYaml(serverName,entry,2)].join('\n')+'\n';
  }else{
   let sectionEnd=lines.length;
   for(let i=sectionStart+1;i<lines.length;i++){
    if(/^[^#\s]/.test(lines[i])){sectionEnd=i;break;}
   }
   const inlineRest=lines[sectionStart].replace(/^mcp_servers\s*:/,'').trim();
   if(inlineRest==='{}'||inlineRest==='null'||inlineRest==='~'){
    lines[sectionStart]='mcp_servers:';
    lines.splice(sectionStart+1,0,...renderHermesServerYaml(serverName,entry,2).split('\n'));
   }else{
    const escaped=serverName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const entryRe=new RegExp(`^(\\s+)${escaped}\\s*:`);
    let entryStart=-1,indent=2;
    for(let i=sectionStart+1;i<sectionEnd;i++){
     const match=entryRe.exec(lines[i]);
     if(match){entryStart=i;indent=match[1].length;break;}
    }
    if(entryStart!==-1){
     let entryEnd=sectionEnd;
     for(let i=entryStart+1;i<sectionEnd;i++){
      if(!lines[i].trim()||/^\s*#/.test(lines[i]))continue;
      const spaces=lines[i].match(/^(\s*)/)[1].length;
      if(spaces<=indent){entryEnd=i;break;}
     }
     while(entryEnd>entryStart+1&&!lines[entryEnd-1].trim())entryEnd--;
     lines.splice(entryStart,entryEnd-entryStart,...renderHermesServerYaml(serverName,entry,indent).split('\n'));
    }else{
     let insertAt=sectionEnd;
     while(insertAt>sectionStart+1&&(!lines[insertAt-1].trim()||/^\s*#/.test(lines[insertAt-1])))insertAt--;
     lines.splice(insertAt,0,...renderHermesServerYaml(serverName,entry,2).split('\n'));
    }
   }
   serialized=lines.join('\n')+'\n';
  }
 }
 await writeAtomicWithBackup(filePath,serialized,{existed,dryRun});
 return {path:filePath,existed,dryRun,text:serialized};
}

function renderDshPluginItem(entry,serverName='tora',baseIndent=4){
 const pad=n=>' '.repeat(baseIndent+n);
 const lines=[
  `${pad(0)}- id: mcp-${serverName}`,
  `${pad(2)}name: "@deepseek-ai/dsh-mcp-client"`,
  `${pad(2)}config:`,
  `${pad(4)}serverName: ${JSON.stringify(serverName)}`,
  `${pad(4)}transport: "stdio"`,
  `${pad(4)}command: ${JSON.stringify(entry.command)}`,
  `${pad(4)}args:`,
  ...(entry.args??[]).map(arg=>`${pad(6)}- ${JSON.stringify(arg)}`),
 ];
 if(entry.env&&Object.keys(entry.env).length){
  lines.push(`${pad(4)}env:`);
  for(const [k,v] of Object.entries(entry.env))lines.push(`${pad(6)}${k}: ${JSON.stringify(v)}`);
 }
 return lines.join('\n');
}

export async function mergeDshPatchYaml(filePath,entry,{dryRun=false,serverName='tora'}={}){
 const existed=existsSync(filePath);
 const raw=existed?(await readFile(filePath,'utf8')).replace(/\r\n/g,'\n'):'';
 let serialized;
 if(!raw.trim()){
  serialized=`- insert:\n${renderDshPluginItem(entry,serverName,4)}\n`;
 }else{
  const lines=raw.split('\n');
  if(lines.at(-1)==='')lines.pop();
  const escaped=serverName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const itemRe=new RegExp(`^(\\s*)-\\s+id\\s*:\\s*['"]?mcp-${escaped}['"]?\\s*$`);
  let entryStart=-1,indent=4;
  for(let i=0;i<lines.length;i++){
   const match=itemRe.exec(lines[i]);
   if(match){entryStart=i;indent=match[1].length;break;}
  }
  if(entryStart!==-1){
   let entryEnd=lines.length;
   for(let i=entryStart+1;i<lines.length;i++){
    if(!lines[i].trim()||/^\s*#/.test(lines[i]))continue;
    const spaces=lines[i].match(/^(\s*)/)[1].length;
    if(spaces<=indent){entryEnd=i;break;}
   }
   while(entryEnd>entryStart+1&&!lines[entryEnd-1].trim())entryEnd--;
   lines.splice(entryStart,entryEnd-entryStart,...renderDshPluginItem(entry,serverName,indent).split('\n'));
   serialized=lines.join('\n')+'\n';
  }else{
   serialized=[...lines,'','- insert:',renderDshPluginItem(entry,serverName,4)].join('\n')+'\n';
  }
 }
 await writeAtomicWithBackup(filePath,serialized,{existed,dryRun});
 return {path:filePath,existed,dryRun,text:serialized};
}

async function verifyPerchMcp(entry,workspace){
 const request=(id,method,params={})=>({jsonrpc:'2.0',id,method,params});
 const messages=[
  request(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'tora-init',version:'1'}}),
  {jsonrpc:'2.0',method:'notifications/initialized'},
  request(2,'tools/call',{name:'tora_brief'}),
  request(3,'tools/call',{name:'tora_capabilities',arguments:{summary:true}}),
 ];
 const output=await new Promise((resolveOutput,reject)=>{
  const child=execFile(entry.command,entry.args,{
   cwd:workspace,encoding:'utf8',timeout:20_000,maxBuffer:12*1024*1024,windowsHide:true,
  },(error,stdout)=>{
   if(error)reject(Error(`Could not start the Tora server for Perch (${error.code??'startup failed'}). Run \`npx @tora-editor/tora doctor\` in this folder.`));
   else resolveOutput(stdout);
  });
  child.stdin.on('error',()=>{});
  child.stdin.end(messages.map(message=>JSON.stringify(message)).join('\n')+'\n');
 });
 try{
  const responses=new Map(output.trim().split('\n').map(line=>{
   const response=JSON.parse(line);
   return [response.id,response.result];
  }));
  const brief=responses.get(2),capabilities=responses.get(3);
  if(responses.get(1)?.serverInfo?.name==='tora'&&!brief?.isError&&!capabilities?.isError){
   const documents=JSON.parse(brief.content[0].text).documents;
   const packs=JSON.parse(capabilities.content[0].text).packs;
   if(documents.some(doc=>doc.name==='authoring')&&packs.some(pack=>pack.id==='core'))return;
  }
 }catch{
  // Report only the failing handshake. Brief contents may be private.
 }
 throw Error('The Tora server did not return its brief and capabilities. Check the installation and any TORA_PLAYABLE_BRIEF setting, then rerun init.');
}

async function writePerchProjectRule(configPath){
 const rulesDir=resolve(dirname(configPath),'rules');
 await mkdir(rulesDir,{recursive:true});
 const path=resolve(rulesDir,'tora.md');
 const content=`# Authoring with Tora

When asked to create a playable with Tora, call \`tora_brief\` and \`tora_starters\` first. Author every playable strictly inside Tora as an editable \`tora-native\` project using \`tora_compose_starter\` or \`tora_create\`/\`tora_edit\`/\`tora_qa\`/\`tora_export\`; NEVER bypass Tora by hand-writing standalone HTML/JS/Canvas/WebGL runtimes, and if a requested mechanic is not supported by \`tora_capabilities\`, stop and report the exact engine gap instead. For a cooking brief, call \`tora_compose_starter\` with \`starter: "stack-and-serve"\` and \`deliver: true\`. This gives you the browser ad, editable source, and a QA report and recording in one call. For custom mechanics or edits, discover the matching contracts with \`tora_capabilities\` and use the supported Tora tools. Inspect the packaged playthrough with an available preview tool. If this model or client cannot view stills or footage, give the creator the resulting file paths and report the QA and the missing creative review. After QA passes, share the draft and editable project before optional refinements. If the Tora tools are missing, ask the user to run \`npx @tora-editor/tora init --client perch\` in this folder and reopen Perch here. The installed tools provide the authoring contracts and assets, so a source checkout is unnecessary.
`;
 try{await writeFile(path,content,{encoding:'utf8',flag:'wx'});}
 catch(error){if(error.code!=='EEXIST')throw error;}
}

async function runDoctor(flags){
 const ws=resolveWorkspaceRoot(flags.workspace);
 const nodeMajor=Number(process.versions.node.split('.')[0]);
 const nodeOk=Number.isInteger(nodeMajor)&&nodeMajor>=22;
 let nativeInfo=null,nativeError=null,nativeVersion=null;
 try{
  nativeInfo=resolveNativeTool('cli');
  if(nativeInfo){
   const probe=spawnSync(nativeInfo.command,['--version'],{encoding:'utf8'});
   if(probe.status===0)nativeVersion=probe.stdout.trim();
   else nativeError=probe.stderr?.trim()||`exit ${probe.status}`;
  }
 }catch(error){
  nativeError=error.message;
 }
 const chromiumInfo=await detectChromiumPath();
 const storePath=defaultStoreRoot(ws);
 const journalPath=resolveEditorStateDir(ws);
 let storeSafe=true,journalSafe=true,workspaceWritable=true;
 try{await assertStorePath(storePath);}catch{storeSafe=false;}
 try{await assertStorePath(journalPath);}catch{journalSafe=false;}
 try{await access(ws,fsConstants.W_OK);}catch{workspaceWritable=false;}
 const ffmpeg=commandExists('ffmpeg');
 const gstreamer=commandExists('gst-launch-1.0');
 const clientConfigs={
  claudeDesktop:existsSync(claudeDesktopConfigPath()),
  cursorProject:existsSync(resolve(ws,'.cursor/mcp.json')),
  cursorGlobal:existsSync(resolve(homedir(),'.cursor/mcp.json')),
  geminiGlobal:existsSync(resolve(homedir(),'.gemini/settings.json')),
  claudeProject:existsSync(resolve(ws,'.mcp.json')),
  perchProject:existsSync(resolve(ws,'.perch/mcp.json')),
  perchGlobal:existsSync(resolve(homedir(),'.perch/mcp.json')),
  opencodeProject:existsSync(opencodeConfigPath({workspaceRoot:ws,global:false})),
  opencodeGlobal:existsSync(opencodeConfigPath({workspaceRoot:ws,global:true})),
  hermes:existsSync(hermesConfigPath()),
  deepseekHarness:existsSync(dshConfigPath({profile:flags.profile??'web'})),
 };
 const ok=nodeOk&&Boolean(nativeInfo)&&!nativeError&&storeSafe&&journalSafe;
 const report={
  ok,
  version:packageVersion(PACKAGE_ROOT),
  mode:IS_SOURCE_CHECKOUT?'source-checkout':'packaged',
  packageRoot:PACKAGE_ROOT,
  workspaceRoot:ws,
  node:{version:process.versions.node,ok:nodeOk},
  platform:platformTarget(),
  nativeBinary:nativeInfo?{...nativeInfo,version:nativeVersion,ok:!nativeError}:{ok:false,error:nativeError??'missing'},
  chromium:chromiumInfo,
  audioTranscode:{ffmpeg,gstreamer},
  paths:{storeRoot:storePath,storeSafe,journalDir:journalPath,journalSafe,workspaceWritable},
  clientConfigs,
 };
 if(flags.json){
  globalThis.console.log(JSON.stringify(report,null,2));
 }else{
  globalThis.console.log(`Tora v${report.version} (${report.mode})`);
  globalThis.console.log(`  Node:           ${report.node.version} (${nodeOk?'ok':'requires >=22'})`);
  globalThis.console.log(`  Workspace:      ${ws}`);
  globalThis.console.log(`  Native binary:  ${nativeInfo?`${nativeInfo.command} (${nativeInfo.source}, ${nativeVersion??'unverified'})`:`MISSING (${nativeError??'run tora init'})`}`);
  globalThis.console.log(`  Chromium:       ${chromiumInfo.installed?`ready (${chromiumInfo.path})`:'missing (run: npx playwright install chromium)'}`);
  globalThis.console.log(`  Audio tools:    ffmpeg=${ffmpeg?'yes':'no'}, gstreamer=${gstreamer?'yes':'no'} (optional)`);
  globalThis.console.log(`  Store/Journal:  store=${storeSafe?'safe':'UNSAFE'}, journal=${journalSafe?'safe':'UNSAFE'}`);
  const cursorPath=clientConfigs.cursorProject?resolve(ws,'.cursor/mcp.json'):clientConfigs.cursorGlobal?resolve(homedir(),'.cursor/mcp.json'):resolve(ws,'.cursor/mcp.json');
  const opencodePath=clientConfigs.opencodeProject?opencodeConfigPath({workspaceRoot:ws,global:false}):clientConfigs.opencodeGlobal?opencodeConfigPath({workspaceRoot:ws,global:true}):opencodeConfigPath({workspaceRoot:ws,global:false});
  globalThis.console.log(`  Cursor MCP:     ${clientConfigs.cursorProject||clientConfigs.cursorGlobal?'found':'not found'} (${cursorPath})`);
  globalThis.console.log(`  OpenCode MCP:   ${clientConfigs.opencodeProject||clientConfigs.opencodeGlobal?'found':'not found'} (${opencodePath})`);
 }
 return ok?0:1;
}

async function runInit(flags){
 const ws=resolveWorkspaceRoot(flags.workspace);
 const dryRun=Boolean(flags['dry-run']);
 const rawClient=String(flags.client??'print').toLowerCase();
 const client=rawClient==='dsh'?'deepseek-harness':rawClient;
 const validClients=new Set(['claude-desktop','claude-code','cursor','codex','gemini','perch','opencode','hermes','deepseek-harness','all','print']);
 if(!validClients.has(client))throw Error(`Unsupported --client "${rawClient}". Choose gemini, codex, claude-code, cursor, opencode, all, or print.`);

 const nodeMajor=Number(process.versions.node.split('.')[0]);
 if(!Number.isInteger(nodeMajor)||nodeMajor<22)throw Error(`Node >= 22 is required (found ${process.versions.node})`);

 let native=resolveNativeTool('cli');
 if(!native&&!dryRun&&!flags['no-download']){
  try{
   native=await ensureNativeBinary({allowDownload:true});
   globalThis.console.log(`Native binary ready (${native.source}): ${native.command}`);
  }catch(error){
   globalThis.console.warn(`Warning: native binary unavailable (${error.message}).`);
  }
 }else if(native){
  globalThis.console.log(`Native binary ready (${native.source}): ${native.command}`);
 }else{
  globalThis.console.log('Native binary: not found locally (skipped download in dry-run/no-download mode).');
 }

 const chromiumInfo=await detectChromiumPath();
 if(chromiumInfo.installed){
  globalThis.console.log(`Playwright Chromium ready: ${chromiumInfo.path}`);
 }else if(!flags['skip-browsers']&&!dryRun&&(flags['install-browsers']||client!=='print')){
  const npxCmd=process.platform==='win32'?'npx.cmd':'npx';
  const installed=spawnSync(npxCmd,['playwright','install','chromium'],{stdio:'inherit'});
  if(installed.status!==0){
   globalThis.console.warn('Warning: Playwright Chromium install failed. Run `npx playwright install chromium` before Creative QA.');
  }
 }else{
  globalThis.console.log('Playwright Chromium: not installed (run `npx playwright install chromium` before Creative QA).');
 }

 const entry=buildMcpClientEntry({workspaceRoot:ws,localBin:Boolean(flags['local-bin']||IS_SOURCE_CHECKOUT)});
 const targets=client==='all'?['cursor','opencode','gemini','claude-code','codex']:client==='print'?[]:[client];
 // GUI apps (Perch, Claude Desktop) often launch without shell PATH shims for npx, so bind the verified Node path directly.
 const directEntry=buildMcpClientEntry({workspaceRoot:ws,localBin:true});
 const perchEntry={type:'stdio',...directEntry};
 if(targets.includes('perch')&&!dryRun)await verifyPerchMcp(perchEntry,ws);
 const results=[];

 for(const target of targets){
  if(target==='claude-desktop'){
   const cfgPath=claudeDesktopConfigPath();
   const merged=await mergeJsonMcpConfig(cfgPath,'tora',directEntry,{dryRun});
   results.push({client:'claude-desktop',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='cursor'){
   const cfgPath=flags.global?resolve(homedir(),'.cursor/mcp.json'):resolve(ws,'.cursor/mcp.json');
   const merged=await mergeJsonMcpConfig(cfgPath,'tora',entry,{dryRun});
   results.push({client:'cursor',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='perch'){
   const cfgPath=resolve(flags.global?homedir():ws,'.perch/mcp.json');
   const merged=await mergeJsonMcpConfig(cfgPath,'tora',perchEntry,{dryRun,serverKey:'servers'});
   if(!dryRun&&!flags.global)await writePerchProjectRule(cfgPath);
   results.push({client:'perch',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='gemini'){
   const cfgPath=resolve(homedir(),'.gemini/settings.json');
   const merged=await mergeJsonMcpConfig(cfgPath,'tora',entry,{dryRun});
   results.push({client:'gemini',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='claude-code'){
   if(!dryRun&&commandExists('claude')){
    const res=spawnSync('claude',['mcp','add','tora','--',entry.command,...entry.args],{cwd:ws,stdio:'inherit'});
    if(res.status===0){results.push({client:'claude-code',action:'cli-added'});continue;}
   }
   const cfgPath=flags.global?resolve(homedir(),'.claude.json'):resolve(ws,'.mcp.json');
   const merged=await mergeJsonMcpConfig(cfgPath,'tora',entry,{dryRun});
   results.push({client:'claude-code',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='opencode'){
   const cfgPath=opencodeConfigPath({workspaceRoot:ws,global:Boolean(flags.global)});
   const merged=await mergeJsonMcpConfig(cfgPath,'tora',buildOpenCodeEntry(entry),{dryRun,serverKey:'mcp',defaultRoot:{$schema:'https://opencode.ai/config.json'}});
   results.push({client:'opencode',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='hermes'){
   const cfgPath=hermesConfigPath();
   const merged=await mergeHermesYamlConfig(cfgPath,'tora',entry,{dryRun});
   results.push({client:'hermes',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='deepseek-harness'){
   const cfgPath=dshConfigPath({profile:flags.profile??'web'});
   const merged=await mergeDshPatchYaml(cfgPath,entry,{dryRun,serverName:'tora'});
   results.push({client:'deepseek-harness',action:dryRun?'dry-run':'written',path:merged.path});
  }else if(target==='codex'){
   if(!dryRun&&commandExists('codex')){
    const res=spawnSync('codex',['mcp','add','tora','--',entry.command,...entry.args],{cwd:ws,stdio:'inherit'});
    if(res.status===0){results.push({client:'codex',action:'cli-added'});continue;}
   }
   const cmd=`codex mcp add tora -- ${entry.command} ${entry.args.map(a=>JSON.stringify(a)).join(' ')}`;
   results.push({client:'codex',action:'print-command',command:cmd});
  }
 }

 if(client==='print'||(dryRun&&!['perch','opencode','hermes','deepseek-harness'].includes(client))){
  const previewEntry=client==='claude-desktop'?directEntry:entry;
  globalThis.console.log('\nMCP server entry:');
  globalThis.console.log(JSON.stringify({mcpServers:{tora:previewEntry}},null,2));
 }
 if(dryRun&&targets.includes('perch')){
  globalThis.console.log('\nPerch server entry:');
  globalThis.console.log(JSON.stringify({servers:{tora:perchEntry}},null,2));
 }
 if(dryRun&&targets.includes('opencode')){
  globalThis.console.log('\nOpenCode MCP entry:');
  globalThis.console.log(JSON.stringify({mcp:{tora:buildOpenCodeEntry(entry)}},null,2));
 }
 if(dryRun&&targets.includes('hermes')){
  globalThis.console.log('\nHermes config.yaml entry:');
  globalThis.console.log(`mcp_servers:\n${renderHermesServerYaml('tora',entry,2)}`);
 }
 if(dryRun&&targets.includes('deepseek-harness')){
  globalThis.console.log('\nDeepSeek Harness cordis.patch.yml entry:');
  globalThis.console.log(`- insert:\n${renderDshPluginItem(entry,'tora',4)}`);
 }
 for(const r of results){
  if(r.command)globalThis.console.log(`[${r.client}] Run: ${r.command}`);
  else globalThis.console.log(`[${r.client}] ${r.action}${r.path?`: ${r.path}`:''}`);
 }
 if(!dryRun&&targets.includes('perch')){
  globalThis.console.log('Verified Tora brief and capabilities. Reopen Perch in this folder, then describe the playable you want.');
 }
 if(!dryRun&&targets.includes('claude-desktop')){
  globalThis.console.log('Claude Desktop configured. Quit and reopen Claude Desktop, then type: "Create a cooking playable ad with Tora."');
 }
 if(!dryRun&&targets.includes('opencode')){
  globalThis.console.log('OpenCode configured. Restart OpenCode (or run `opencode mcp`) to verify Tora tools.');
 }
 if(!dryRun&&targets.includes('hermes')){
  globalThis.console.log('Hermes configured. Restart Hermes (or run `/reload-mcp`), then check `hermes tools list`.');
 }
 if(!dryRun&&targets.includes('deepseek-harness')){
  globalThis.console.log('DeepSeek Harness configured. Restart DeepSeek Harness (e.g. `npx @deepseek-ai/dsh web`) to load Tora MCP tools.');
 }
 return 0;
}

export async function runCli(argv=process.argv.slice(2)){
 const [sub,...rest]=argv;
 if(!sub||sub==='--help'||sub==='-h'){
  globalThis.console.log(HELP);
  return 0;
 }
 if(sub==='--version'||sub==='-V'){
  globalThis.console.log(`tora ${packageVersion(PACKAGE_ROOT)}`);
  return 0;
 }
 if(sub==='check'){
  const tool=resolveNativeTool('cli');
  if(!tool){
   globalThis.console.error('Native playable binary not found. Run `tora init` or `npm run setup`.');
   return 1;
  }
  const args=rest.length&&!['artifact','rules','assets','--help','-h','--version','-V'].includes(rest[0])
   ?['artifact','check',...rest]
   :rest;
  const res=spawnSync(tool.command,args,{stdio:'inherit'});
  return res.status??1;
 }
 const {flags}=parseFlags(rest);
 if(flags.help){globalThis.console.log(HELP);return 0;}
 if(sub==='mcp'){
  const {startMcpServer}=await import('../scripts/lean/native/mcp-server.mjs');
  await startMcpServer({workspaceRoot:flags.workspace,storeRoot:flags.store});
  return 0;
 }
 if(sub==='editor'){
  const {startEditor}=await import('../scripts/serve-editor.mjs');
  const port=flags.port!==undefined?Number(flags.port):Number(process.env.EDITOR_PORT??8001);
  const {url}=await startEditor({port,workspaceRoot:flags.workspace,storeRoot:flags.store});
  const studioUrl=url+'/?view=new';
  globalThis.console.log('Tora editor: '+studioUrl);
  const shouldOpen=!flags['no-open']&&!process.env.CI&&Boolean(process.stdout.isTTY);
  if(shouldOpen&&openBrowser(studioUrl)){
   globalThis.console.log('Opening Tora Studio in your browser… (Press Ctrl+C here to stop Studio)');
  }
  return 0;
 }
 if(sub==='doctor')return runDoctor(flags);
 if(sub==='init')return runInit(flags);
 globalThis.console.error(`Unknown command: ${sub}\n\n${HELP}`);
 return 2;
}

const isDirectExecution=(()=>{
 if(!process.argv[1])return false;
 try{return realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url));}
 catch{return resolve(process.argv[1])===fileURLToPath(import.meta.url);}
})();
if(isDirectExecution){
 runCli().then(code=>{if(code&&code!==0)process.exitCode=code;}).catch(error=>{
  globalThis.console.error(error?.message??String(error));
  process.exitCode=1;
 });
}
