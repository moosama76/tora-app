import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {chmod,copyFile,mkdir,mkdtemp,readFile,rename,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import process from 'node:process';
import {clearTimeout,setTimeout} from 'node:timers';
import {pathToFileURL} from 'node:url';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {PACKAGE_ROOT} from '../../scripts/lean/runtime-paths.mjs';
import {ensureNativeBinary,packageVersion,platformTarget,resolveNativeTool} from '../../scripts/lean/native/native-bin.mjs';
import {buildMcpClientEntry,buildOpenCodeEntry,claudeDesktopConfigPath,dshConfigPath,hermesConfigPath,mergeDshPatchYaml,mergeHermesYamlConfig,mergeJsonMcpConfig,opencodeConfigPath} from '../../bin/tora.mjs';
import {buildCliPackage} from '../../scripts/build-cli-package.mjs';

const sha256=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');

async function setTreeWritable(dir,writable){
 const {readdir,lstat}=await import('node:fs/promises');
 const info=await lstat(dir);
 if(info.isSymbolicLink())return;
 if(info.isDirectory()){
  for(const entry of await readdir(dir))await setTreeWritable(resolve(dir,entry),writable);
 }
 const mode=info.mode&0o777;
 await chmod(dir,writable?mode|0o200:mode&~0o222);
}

function packForSmoke(packageDir,destination){
 const packed=spawnSync(process.platform==='win32'?'npm.cmd':'npm',[
  'pack','--json','--ignore-scripts','--pack-destination',destination,'--cache',resolve(destination,'.npm-cache'),
 ],{cwd:packageDir,encoding:'utf8'});
 assert.ifError(packed.error);
 assert.equal(packed.status,0,packed.stderr||packed.stdout);
 const [entry]=JSON.parse(packed.stdout);
 assert.ok(entry?.filename,`npm pack returned no filename for ${packageDir}`);
 return resolve(destination,entry.filename);
}

async function extractPackage(tarball,installedDir){
 const parent=dirname(installedDir);
 const extracted=spawnSync('tar',['-xzf',tarball,'-C',parent],{encoding:'utf8'});
 assert.ifError(extracted.error);
 assert.equal(extracted.status,0,extracted.stderr);
 await rename(resolve(parent,'package'),installedDir);
}

function startJsonRpcProcess(command,args,{cwd,env}){
 const child=spawn(command,args,{cwd,env,stdio:['pipe','pipe','pipe']});
 let pendingBuf=Buffer.alloc(0),stderr='',serial=0;
 const inflight=new Map();
 child.stderr.on('data',c=>{stderr+=c.toString('utf8');});
 child.once('exit',(code,signal)=>{
  for(const [id,entry]of inflight.entries()){
   clearTimeout(entry.timer);
   inflight.delete(id);
   entry.reject(Error(`MCP exited early (code=${code}, signal=${signal}): ${stderr}`));
  }
 });
 child.stdout.on('data',chunk=>{
  pendingBuf=Buffer.concat([pendingBuf,chunk]);
  let idx;
  while((idx=pendingBuf.indexOf(10))!==-1){
   const line=pendingBuf.subarray(0,idx).toString('utf8');
   pendingBuf=pendingBuf.subarray(idx+1);
   if(!line)continue;
   const msg=JSON.parse(line);
   const entry=inflight.get(msg.id);
   if(entry){clearTimeout(entry.timer);inflight.delete(msg.id);entry.resolve(msg);}
  }
 });
 const request=(method,params={})=>new Promise((res,rej)=>{
  const id=++serial;
  const timer=setTimeout(()=>{inflight.delete(id);rej(Error(`MCP timeout (${method}): ${stderr}`));},90_000);
  inflight.set(id,{resolve:res,reject:rej,timer});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
 });
 const notify=(method,params={})=>{child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params})+'\n');};
 const call=async(name,argumentsValue={})=>{
  const msg=await request('tools/call',{name,arguments:argumentsValue});
  return {isError:Boolean(msg.result?.isError),value:JSON.parse(msg.result.content[0].text)};
 };
 const close=async()=>{
  child.stdin.end();
  await new Promise(done=>{
   const t=setTimeout(()=>{child.kill('SIGTERM');done();},5000);
   child.once('exit',()=>{clearTimeout(t);done();});
  });
 };
 return {request,notify,call,close,stderr:()=>stderr};
}

test('native-bin resolves explicit env, cache, and verifies SHA-256 on prebuilt download',async t=>{
 await mkdir(resolve('reports'),{recursive:true});
 const tmp=await mkdtemp(resolve('reports/native-bin-'));
 t.after(()=>rm(tmp,{recursive:true,force:true}));
 const info=platformTarget();
 assert.ok(info,'supported CI platform target');

 // Explicit nonexistent TORA_NATIVE_BIN fails closed.
 assert.throws(()=>resolveNativeTool('cli',{env:{TORA_NATIVE_BIN:resolve(tmp,'missing')}}),/E_NATIVE_BIN_NOT_FOUND/);

 // Tampered download fails SHA-256 verification before writing.
 const goodBytes=Buffer.from(`#!/bin/sh\necho playable ${packageVersion(PACKAGE_ROOT)}\n`);
 const badManifest={targets:{[info.target]:{filename:`${info.target}-${info.bin}`,sha256:sha256(Buffer.from('different')),url:'https://example.invalid/playable'}}};
 await assert.rejects(
  ensureNativeBinary({
   allowDownload:true,
   manifest:badManifest,
   fetchImpl:async()=>new globalThis.Response(goodBytes,{status:200}),
   cacheDir:resolve(tmp,'cache'),
   env:{},
   packageRoot:resolve(tmp,'empty-pkg'),
  }),
  /E_NATIVE_BIN_CHECKSUM/,
 );

 // Matching SHA-256 downloads atomically to cache and resolves on next lookup.
 const goodManifest={targets:{[info.target]:{filename:`${info.target}-${info.bin}`,sha256:sha256(goodBytes),url:'https://example.invalid/playable'}}};
 const installed=await ensureNativeBinary({
  allowDownload:true,
  manifest:goodManifest,
  fetchImpl:async()=>new globalThis.Response(goodBytes,{status:200}),
  cacheDir:resolve(tmp,'cache'),
  env:{},
  packageRoot:resolve(tmp,'empty-pkg'),
 });
 assert.equal(installed.downloaded,true);
 assert.equal(installed.source,'cache');
 const cachedLookup=resolveNativeTool('inspect',{
  cacheDir:resolve(tmp,'cache'),
  env:{},
  packageRoot:resolve(tmp,'empty-pkg'),
  allowCheckoutFallback:false,
 });
 assert.equal(cachedLookup.source,'cache');
 assert.deepEqual(cachedLookup.prefixArgs,['assets','inspect']);
});

test('external workspace isolates store and symlink-checked journal from repository paths',async t=>{
 const ext=await mkdtemp(resolve('/tmp/tora-ext-ws-'));
 t.after(()=>rm(ext,{recursive:true,force:true}));

 // Default store under external workspace lives inside <ext>/.tora/native-projects.
 const store=new ProjectStore(undefined,{workspaceRoot:ext});
 assert.equal(store.root,resolve(ext,'.tora/native-projects'));
 assert.equal(store.workspaceRoot,ext);

 // Repository .tora store is rejected when an external workspace is active.
 assert.throws(
  ()=>new ProjectStore(resolve(PACKAGE_ROOT,'.tora/native-projects'),{workspaceRoot:ext}),
  /E_WORKSPACE_OUTSIDE_PROJECT/,
 );

 // EditorState derives journal inside <ext>/.tora/editor-state and rejects symlinked journal dir.
 await store.createNative({id:'ws-check',name:'Workspace Isolation'});
 const history=new EditorState(store);
 assert.equal(history.directory,resolve(ext,'.tora/editor-state'));
 const realOutside=await mkdtemp(resolve('/tmp/tora-symlink-target-'));
 t.after(()=>rm(realOutside,{recursive:true,force:true}));
 await mkdir(resolve(ext,'.tora'),{recursive:true});
 await symlink(realOutside,resolve(ext,'.tora/editor-state'));
 await assert.rejects(history.readRevisionJournal('ws-check'),/E_NATIVE_STORE_SYMLINK/);
});

test('tora init merges Cursor config non-destructively and supports --dry-run',async t=>{
 const ws=await mkdtemp(resolve('/tmp/tora-init-'));
 t.after(()=>rm(ws,{recursive:true,force:true}));
 const cursorCfg=resolve(ws,'.cursor/mcp.json');
 await mkdir(dirname(cursorCfg),{recursive:true});
 await writeFile(cursorCfg,JSON.stringify({mcpServers:{other:{command:'echo',args:['ok']}}},null,2)+'\n');

 const entry=buildMcpClientEntry({workspaceRoot:ws,localBin:false});
 assert.equal(entry.command,'npx');
 assert.deepEqual(entry.args,['-y','@tora-editor/tora','mcp','--workspace',ws]);

 // Dry-run leaves file untouched.
 const dry=await mergeJsonMcpConfig(cursorCfg,'tora',entry,{dryRun:true});
 assert.equal(dry.dryRun,true);
 assert.equal(JSON.parse(await readFile(cursorCfg,'utf8')).mcpServers.tora,undefined);

 // Real merge preserves existing servers and writes .bak backup.
 await mergeJsonMcpConfig(cursorCfg,'tora',entry,{dryRun:false});
 const merged=JSON.parse(await readFile(cursorCfg,'utf8'));
 assert.deepEqual(merged.mcpServers.other,{command:'echo',args:['ok']});
 assert.deepEqual(merged.mcpServers.tora,entry);
 const backup=JSON.parse(await readFile(cursorCfg+'.bak','utf8'));
 assert.equal(backup.mcpServers.tora,undefined);

 // Claude Desktop path resolution across platforms + --client claude-desktop --dry-run.
 assert.match(claudeDesktopConfigPath({platform:'darwin',home:'/Users/alex'}),/Library\/Application Support\/Claude\/claude_desktop_config\.json$/);
 assert.match(claudeDesktopConfigPath({platform:'win32',home:'C:\\Users\\alex',env:{APPDATA:'C:\\Users\\alex\\AppData\\Roaming'}}),/Claude[\\/]claude_desktop_config\.json$/);
 assert.match(claudeDesktopConfigPath({platform:'linux',home:'/home/alex'}),/\.config\/Claude\/claude_desktop_config\.json$/);
 const cdDry=spawnSync(process.execPath,[resolve(PACKAGE_ROOT,'bin/tora.mjs'),'init','--client','claude-desktop','--workspace',ws,'--skip-browsers','--no-download','--dry-run'],{cwd:ws,encoding:'utf8'});
 assert.equal(cdDry.status,0,cdDry.stderr);
 assert.match(cdDry.stdout,/\[claude-desktop\] dry-run:/);
});

test('tora init connects Perch from a workspace and preserves other servers and rules',async t=>{
 const ws=await mkdtemp(resolve('/tmp/tora perch '));
 t.after(()=>rm(ws,{recursive:true,force:true}));
 const cfg=resolve(ws,'.perch/mcp.json');
 const rule=resolve(ws,'.perch/rules/tora.md');
 const existing={servers:{other:{type:'stdio',command:'echo',args:['ok']}},extra:true};
 await mkdir(dirname(cfg),{recursive:true});
 await writeFile(cfg,JSON.stringify(existing));

 const args=[resolve(PACKAGE_ROOT,'bin/tora.mjs'),'init','--client','perch','--workspace',ws,'--skip-browsers','--no-download'];
 const run=(...extra)=>spawnSync(process.execPath,[...args,...extra],{cwd:ws,encoding:'utf8'});
 const dry=run('--dry-run');
 assert.equal(dry.status,0,dry.stderr);
 assert.match(dry.stdout,/"servers"/);
 assert.deepEqual(JSON.parse(await readFile(cfg,'utf8')),existing);
 await assert.rejects(readFile(rule,'utf8'),{code:'ENOENT'});

 const initialized=run();
 assert.equal(initialized.status,0,initialized.stderr);
 assert.match(initialized.stdout,/Verified Tora brief and capabilities\. Reopen Perch/);
 const merged=JSON.parse(await readFile(cfg,'utf8'));
 assert.deepEqual(merged,{...existing,servers:{...existing.servers,tora:{type:'stdio',...buildMcpClientEntry({workspaceRoot:ws,localBin:true})}}});
 assert.deepEqual(JSON.parse(await readFile(cfg+'.bak','utf8')),existing);
 const guidance=await readFile(rule,'utf8');
 assert.match(guidance,/tora_brief/);
 assert.match(guidance,/Start original briefs with `tora_create`/);
 assert.match(guidance,/Listen to packaged playback/);
 assert.doesNotMatch(guidance,/stack-and-serve/);

 await writeFile(rule,'Custom authoring rules.\n');
 const repeated=run();
 assert.equal(repeated.status,0,repeated.stderr);
 assert.equal(await readFile(rule,'utf8'),'Custom authoring rules.\n');
 assert.deepEqual(JSON.parse(await readFile(cfg+'.bak','utf8')),existing);
});

test('tora init configures OpenCode, Hermes, and DeepSeek Harness while public help lists Cursor and OpenCode',async t=>{
 const ws=await mkdtemp(resolve('/tmp/tora-agents-'));
 t.after(()=>rm(ws,{recursive:true,force:true}));
 const hermesHome=resolve(ws,'hermes-home');
 const dshHome=resolve(ws,'dsh-home');
 const xdgConfig=resolve(ws,'xdg-config');
 const env={...process.env,HERMES_HOME:hermesHome,DSH_HOME:dshHome,XDG_CONFIG_HOME:xdgConfig};
 const toraBin=resolve(PACKAGE_ROOT,'bin/tora.mjs');
 const run=(args,extraEnv={})=>spawnSync(process.execPath,[toraBin,...args],{cwd:ws,env:{...env,...extraEnv},encoding:'utf8'});

 // Public setup highlights Cursor and OpenCode; other internal helpers stay available for compatibility.
 const help=run(['--help']);
 assert.equal(help.status,0,help.stderr);
 for(const listed of ['cursor','opencode'])assert.ok(help.stdout.includes(listed),listed);
 for(const hidden of ['claude-desktop','perch','hermes','deepseek'])assert.ok(!help.stdout.toLowerCase().includes(hidden),hidden);

 // 1. OpenCode (project opencode.json + global XDG path + preserves existing mcp entries)
 const ocPath=opencodeConfigPath({workspaceRoot:ws,global:false});
 assert.equal(ocPath,resolve(ws,'opencode.json'));
 assert.equal(opencodeConfigPath({workspaceRoot:ws,global:true,env}),resolve(xdgConfig,'opencode/opencode.json'));
 await writeFile(ocPath,JSON.stringify({mcp:{other:{type:'local',command:['echo','hi'],enabled:true}},theme:'dark'},null,2)+'\n');
 const ocDry=run(['init','--client','opencode','--workspace',ws,'--skip-browsers','--no-download','--dry-run']);
 assert.equal(ocDry.status,0,ocDry.stderr);
 assert.match(ocDry.stdout,/\[opencode\] dry-run:/);
 assert.equal(JSON.parse(await readFile(ocPath,'utf8')).mcp.tora,undefined);

 const ocWrite=run(['init','--client','opencode','--workspace',ws,'--skip-browsers','--no-download']);
 assert.equal(ocWrite.status,0,ocWrite.stderr);
 const ocMerged=JSON.parse(await readFile(ocPath,'utf8'));
 assert.equal(ocMerged.theme,'dark');
 assert.deepEqual(ocMerged.mcp.other,{type:'local',command:['echo','hi'],enabled:true});
 assert.deepEqual(ocMerged.mcp.tora,buildOpenCodeEntry(buildMcpClientEntry({workspaceRoot:ws,localBin:true})));
 assert.equal(JSON.parse(await readFile(ocPath+'.bak','utf8')).mcp.tora,undefined);

 // 2. Hermes ($HERMES_HOME/config.yaml — preserves sibling servers, comments, updates idempotently)
 const hermesPath=hermesConfigPath({env});
 assert.equal(hermesPath,resolve(hermesHome,'config.yaml'));
 await mkdir(hermesHome,{recursive:true});
 const initialHermes='model: "nous/hermes"\n# existing servers\nmcp_servers:\n  github:\n    command: "npx"\n    args:\n      - "-y"\n      - "mcp-github"\nother_section: true\n';
 await writeFile(hermesPath,initialHermes);
 const hermesDry=run(['init','--client','hermes','--workspace',ws,'--skip-browsers','--no-download','--dry-run']);
 assert.equal(hermesDry.status,0,hermesDry.stderr);
 assert.equal(await readFile(hermesPath,'utf8'),initialHermes);

 const hermesWrite=run(['init','--client','hermes','--workspace',ws,'--skip-browsers','--no-download']);
 assert.equal(hermesWrite.status,0,hermesWrite.stderr);
 const hermesText=await readFile(hermesPath,'utf8');
 assert.match(hermesText,/model: "nous\/hermes"/);
 assert.match(hermesText,/github:\n {4}command: "npx"/);
 assert.match(hermesText,/ {2}tora:\n {4}command:/);
 assert.match(hermesText,/other_section: true/);
 assert.equal(await readFile(hermesPath+'.bak','utf8'),initialHermes);
 // Re-running updates tora block in place without duplicating it
 const hermesRepeat=await mergeHermesYamlConfig(hermesPath,'tora',{command:'node',args:['custom.mjs']});
 assert.equal((hermesRepeat.text.match(/^\s+tora:/gm)??[]).length,1);
 assert.match(hermesRepeat.text,/command: "node"/);
 // Inline empty mcp_servers: {} expands cleanly
 const emptyMapYaml=resolve(ws,'hermes-empty.yaml');
 await writeFile(emptyMapYaml,'mcp_servers: {}\n');
 const expanded=await mergeHermesYamlConfig(emptyMapYaml,'tora',{command:'npx',args:['-y','@tora-editor/tora','mcp']});
 assert.match(expanded.text,/^mcp_servers:\n {2}tora:\n {4}command: "npx"/);

 // 3. DeepSeek Harness ($DSH_HOME/profiles/<profile>/cordis.patch.yml + dsh alias + profile guard)
 assert.throws(()=>dshConfigPath({profile:'../escape',env}),/Invalid --profile/);
 const dshPath=dshConfigPath({profile:'web',env});
 assert.equal(dshPath,resolve(dshHome,'profiles/web/cordis.patch.yml'));
 await mkdir(dirname(dshPath),{recursive:true});
 const initialDsh='- insert:\n    - id: mcp-other\n      name: "@deepseek-ai/dsh-mcp-client"\n      config:\n        serverName: other\n';
 await writeFile(dshPath,initialDsh);
 const dshDry=run(['init','--client','deepseek-harness','--workspace',ws,'--skip-browsers','--no-download','--dry-run']);
 assert.equal(dshDry.status,0,dshDry.stderr);
 assert.equal(await readFile(dshPath,'utf8'),initialDsh);

 const dshWrite=run(['init','--client','dsh','--workspace',ws,'--skip-browsers','--no-download']);
 assert.equal(dshWrite.status,0,dshWrite.stderr);
 const dshText=await readFile(dshPath,'utf8');
 assert.match(dshText,/id: mcp-other/);
 assert.match(dshText,/id: mcp-tora/);
 assert.match(dshText,/name: "@deepseek-ai\/dsh-mcp-client"/);
 assert.match(dshText,/transport: "stdio"/);
 assert.equal(await readFile(dshPath+'.bak','utf8'),initialDsh);
 // Idempotent update on existing mcp-tora entry
 const dshRepeat=await mergeDshPatchYaml(dshPath,{command:'node',args:['updated.mjs']});
 assert.equal((dshRepeat.text.match(/id:\s*mcp-tora/g)??[]).length,1);
 assert.match(dshRepeat.text,/command: "node"/);

 // Doctor detects configured clients and reports Cursor/OpenCode project paths.
 await mkdir(resolve(ws,'.cursor'),{recursive:true});
 await writeFile(resolve(ws,'.cursor/mcp.json'),'{}\n');
 const doctorText=run(['doctor','--workspace',ws]);
 assert.match(doctorText.stdout,/Cursor MCP:.*\.cursor[\\/]mcp\.json/);
 assert.match(doctorText.stdout,/OpenCode MCP:.*opencode\.json/);
 const doctor=run(['doctor','--workspace',ws,'--json']);
 const report=JSON.parse(doctor.stdout);
 assert.equal(report.clientConfigs.cursorProject,true);
 assert.equal(report.clientConfigs.opencodeProject,true);
 assert.equal(report.clientConfigs.hermes,true);
 assert.equal(report.clientConfigs.deepseekHarness,true);
});

test('packed CLI and native optional dependency run zero-Rust MCP and editor from read-only node_modules',async t=>{
 const sandbox=await mkdtemp(resolve('/tmp/tora-pack-smoke-'));
 const stagedOut=resolve(sandbox,'staged');
 const pkgHost=resolve(sandbox,'host');
 const userWs=resolve(sandbox,'user-game');
 const binDir=resolve(sandbox,'native-bin');
 const installedPkg=resolve(pkgHost,'node_modules/@tora-editor/tora');
 const hostInfo=platformTarget();
 assert.ok(hostInfo,'supported host native package target');
 const installedNativePkg=resolve(pkgHost,'node_modules/@tora-editor',hostInfo.pkg.split('/')[1]);
 t.after(async()=>{
  await setTreeWritable(installedPkg,true).catch(()=>{});
  await setTreeWritable(installedNativePkg,true).catch(()=>{});
  await rm(sandbox,{recursive:true,force:true});
 });

 // 1. Stage both publishable packages with the real host native binary and verify starter CC0 size budget.
 await mkdir(binDir,{recursive:true});
 let sourceBin;
 if(process.env.TORA_SMOKE_BIN_DIR){
  const candidates=[resolve(process.env.TORA_SMOKE_BIN_DIR,hostInfo.target,hostInfo.bin),resolve(process.env.TORA_SMOKE_BIN_DIR,`${hostInfo.target}-${hostInfo.bin}`)];
  for(const candidate of candidates){
   if(await stat(candidate).then(info=>info.isFile()).catch(()=>false)){
    sourceBin=candidate;
    break;
   }
  }
 }else sourceBin=resolveNativeTool('cli')?.command;
 assert.ok(sourceBin,'TORA_SMOKE_BIN_DIR or a locally compiled playable binary is required');
 const stagedBin=resolve(binDir,`${hostInfo.target}-${hostInfo.bin}`);
 await copyFile(sourceBin,stagedBin);
 const built=await buildCliPackage({outRoot:stagedOut,binDir});
 assert.ok(built.starterBytes<=1_500_000,`starter CC0 should be <= 1.5 MB, got ${built.starterBytes}`);
 const stagedPkgJson=JSON.parse(await readFile(resolve(built.cliDir,'package.json'),'utf8'));
 assert.equal(stagedPkgJson.name,'@tora-editor/tora');
 assert.deepEqual(Object.keys(stagedPkgJson.bin),['tora']);
 assert.deepEqual(Object.keys(stagedPkgJson.dependencies).sort(),['ajv','playwright']);
 const version=packageVersion(PACKAGE_ROOT);
 assert.equal(stagedPkgJson.optionalDependencies[hostInfo.pkg],version);
 const nativePlatform=built.platformDirs.find(entry=>entry.target===hostInfo.target);
 assert.ok(nativePlatform);
 const nativePackage=JSON.parse(await readFile(resolve(nativePlatform.dir,'package.json'),'utf8'));
 assert.equal(nativePackage.name,hostInfo.pkg);
 assert.equal(nativePackage.version,version);

 // 2. Pack via npm pack and extract into an isolated host node_modules with ONLY ajv + playwright (no esbuild/typescript/three!).
 const cliTarball=packForSmoke(built.cliDir,sandbox);
 const nativeTarball=packForSmoke(nativePlatform.dir,sandbox);
 await mkdir(resolve(pkgHost,'node_modules/@tora-editor'),{recursive:true});
 await mkdir(resolve(pkgHost,'node_modules/.bin'),{recursive:true});
 await mkdir(userWs,{recursive:true});
 await extractPackage(cliTarball,installedPkg);
 await extractPackage(nativeTarball,installedNativePkg);

 // Link only declared runtime deps (ajv@8 + transitive deps, playwright, playwright-core) — explicitly NOT esbuild, typescript, or three.
 await symlink(resolve(PACKAGE_ROOT,'packages/creative-project/node_modules/ajv'),resolve(pkgHost,'node_modules/ajv'));
 await symlink(resolve(PACKAGE_ROOT,'packages/creative-project/node_modules/json-schema-traverse'),resolve(pkgHost,'node_modules/json-schema-traverse'));
 for(const dep of ['fast-deep-equal','fast-uri','require-from-string','uri-js','playwright','playwright-core']){
  const src=resolve(PACKAGE_ROOT,'node_modules',dep);
  const exists=await readFile(resolve(src,'package.json')).then(()=>true).catch(()=>false);
  if(exists)await symlink(src,resolve(pkgHost,'node_modules',dep));
 }
 const binLink=resolve(pkgHost,'node_modules/.bin/tora');
 await symlink(resolve(installedPkg,'bin/tora.mjs'),binLink);

 const qaAdapters=await import(pathToFileURL(resolve(installedPkg,'scripts/lean/native/qa-adapters.mjs')).href);
 const variantAdapters=await import(pathToFileURL(resolve(installedPkg,'scripts/lean/native/variant-adapters.mjs')).href);
 assert.equal(typeof qaAdapters.qaAdapterForProject,'function');
 assert.equal(typeof variantAdapters.variantAdapterForProject,'function');

 // Make both installed packages read-only to prove zero writes into node_modules/.
 await setTreeWritable(installedPkg,false);
 await setTreeWritable(installedNativePkg,false);
 const emptyCache=resolve(sandbox,'empty-native-cache');
 await mkdir(emptyCache,{recursive:true});

 const noRustEnv={
  ...process.env,
  PATH:`${dirname(process.execPath)}:/usr/bin:/bin`,
  TORA_CACHE_DIR:emptyCache,
  PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH??resolve(process.env.HOME??'','.cache/ms-playwright'),
  HOME:sandbox,
  USERPROFILE:sandbox,
 };
 delete noRustEnv.TORA_NATIVE_BIN;
 delete noRustEnv.TORA_NATIVE_BIN_DIR;
 delete noRustEnv.TORA_SMOKE_BIN_DIR;
 delete noRustEnv.TORA_PROJECT_STORE;
 delete noRustEnv.TORA_WORKSPACE_ROOT;
 delete noRustEnv.TORA_PLAYABLE_BRIEF;

 // Verify npm executable bin runs --version cleanly without Rust.
 const ver=spawnSync(binLink,['--version'],{cwd:userWs,env:noRustEnv,encoding:'utf8'});
 assert.equal(ver.status,0,ver.stderr);
 assert.equal(ver.stdout.trim(),`tora ${version}`);

 const doctor=spawnSync(binLink,['doctor','--json','--workspace',userWs],{cwd:userWs,env:noRustEnv,encoding:'utf8'});
 assert.equal(doctor.status,0,doctor.stderr);
 const doctorJson=JSON.parse(doctor.stdout);
 assert.equal(doctorJson.mode,'packaged');
 assert.equal(doctorJson.nativeBinary.source,'optional-dep');
 assert.equal(doctorJson.nativeBinary.command,resolve(installedNativePkg,'bin',hostInfo.bin));
 assert.equal(doctorJson.nativeBinary.version.trim(),`playable ${version}`);
 assert.equal(doctorJson.nativeBinary.ok,true);

 // 3. Launch the exact MCP entry generated for Perch from the installed package.
 const setup=spawnSync(binLink,['init','--client','perch','--skip-browsers','--no-download'],{cwd:userWs,env:noRustEnv,encoding:'utf8'});
 assert.equal(setup.status,0,setup.stderr);
 assert.match(setup.stdout,/Verified Tora brief and capabilities/);
 const {servers:{tora:entry}}=JSON.parse(await readFile(resolve(userWs,'.perch/mcp.json'),'utf8'));
 assert.equal(entry.type,'stdio');
 assert.deepEqual(entry.args,[resolve(installedPkg,'bin/tora.mjs'),'mcp','--workspace',userWs]);
 const mcp=startJsonRpcProcess(entry.command,entry.args,{cwd:userWs,env:noRustEnv});
 t.after(()=>mcp.close());
 const initRes=await mcp.request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'smoke',version:'1'}});
 assert.equal(initRes.result?.serverInfo?.name,'tora',mcp.stderr());
 assert.equal(initRes.result?.serverInfo?.version,version);
 mcp.notify('notifications/initialized');

 const brief=await mcp.call('tora_brief',{});
 assert.equal(brief.isError,false,JSON.stringify(brief.value));
 assert.equal(brief.value.workspace,userWs);
 assert.equal(brief.value.store,resolve(userWs,'.tora/native-projects'));

 await mkdir(resolve(userWs,'model'),{recursive:true});
 await copyFile(resolve(PACKAGE_ROOT,'fixtures/native/ding-dang-assets/cat_0.png'),resolve(userWs,'model/albedo.png'));
 await writeFile(resolve(userWs,'model/crate.mtl'),'newmtl crate\nKd 1 1 1\nmap_Kd albedo.png\n');
 await writeFile(resolve(userWs,'model/crate.obj'),'mtllib crate.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\no crate\nusemtl crate\nf 1/1 2/2 3/3\n');
 const prepped=await mcp.call('tora_prep_assets',{items:[{filePath:'model/crate.obj',outputPrefix:'crate',maxTextureSide:64,rights:'Smoke test fixture'}]});
 assert.equal(prepped.isError,false,JSON.stringify(prepped.value));
 assert.equal(prepped.value.outputs[0].mime,'model/gltf-binary');
 assert.ok(prepped.value.outputs[0].dependencies.length>=3);

 // Offline starter CC0 catalog must return real verified sprites without network!
 const fonts=await mcp.call('tora_list_assets',{kind:'font'});
 assert.equal(fonts.value.assets.length,4);
 assert.ok(fonts.value.assets.every(item=>item.license==='OFL-1.1'));
 const clean=await mcp.call('tora_list_assets',{kind:'audio'});
 assert.deepEqual(clean.value.assets,[]);
 const listed=await mcp.call('tora_list_assets',{kind:'sprite',includeLegacyDemos:true});
 assert.equal(listed.isError,false,JSON.stringify(listed.value));
 assert.ok(listed.value.assets.length>=5,`expected >=5 offline starter sprites, got ${listed.value.assets.length}`);
 const carAsset=listed.value.assets.find(a=>a.name.includes('car_blue')||a.name.includes('car.blue'));
 assert.ok(carAsset,'starter kenney-racing sprite available offline');

 const created=await mcp.call('tora_create',{id:'smoke-pack',name:'Smoke Pack',androidUrl:'https://play.google.com/store/apps/details?id=com.tora.smoke'});
 assert.equal(created.isError,false,JSON.stringify(created.value));
 const modelUploaded=await mcp.call('tora_upload_assets',{id:'smoke-pack',expected:created.value.expected,items:[{filePath:prepped.value.outputs[0].filePath,asset:{id:'crate-model',mime:'model/gltf-binary',rights:'Smoke test fixture'}}]});
 assert.equal(modelUploaded.isError,false,JSON.stringify(modelUploaded.value));
 assert.equal(modelUploaded.value.assets[0].mime,'model/gltf-binary');
 assert.equal(modelUploaded.value.assets[0].optimization.originalMime,'model/gltf-binary');

 const staged=await mcp.call('tora_stage_cc0_assets',{
  id:'smoke-pack',
  expected:modelUploaded.value.expected,
  items:[{sourceId:carAsset.id,assetId:'hero-car'}],
 });
 assert.equal(staged.isError,false,JSON.stringify(staged.value));
 assert.equal(staged.value.status,'STAGED');

 const edited=await mcp.call('tora_edit',{
  id:'smoke-pack',
  expected:staged.value.expected,
  scope:[],
  scopeCreates:true,
  operations:[
   {kind:'createScene',scene:{id:'play',label:'Play',role:'interactive'}},
   {kind:'createScene',scene:{id:'win',label:'Win',role:'end-card'}},
   {kind:'createScene',scene:{id:'timeout',label:'Timeout',role:'end-card'}},
   {kind:'setStartScene',id:'play'},
   {kind:'createComponent',component:{id:'bg',label:'Backdrop',contract:'native.rectangle.v1',sceneId:'play',order:0,transform:[1,0,0,1,0,0],parameters:{width:390,height:700,fill:'#182235',stroke:'#182235',strokeWidth:0,radius:0,opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'hero',label:'Hero Car',contract:'native.image.v1',sceneId:'play',order:1,transform:[1,0,0,1,155,280],parameters:{width:80,height:120,fit:'contain',opacity:1,visible:true},assetSlots:[{slotId:'source',assetId:'hero-car'}]}},
   {kind:'createComponent',component:{id:'go',label:'Boost Button',contract:'native.button.v1',sceneId:'play',order:2,transform:[1,0,0,1,95,460],parameters:{width:200,height:84,enabled:true,fill:'#2563eb',stroke:'#1d4ed8',strokeWidth:2,radius:16,hoverFill:'#3b82f6',pressedFill:'#1e40af',disabledFill:'#64748b',opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'go-label',label:'Boost Text',contract:'native.text.v1',sceneId:'play',parentId:'go',order:0,transform:[1,0,0,1,0,24],parameters:{width:200,height:36,text:'BOOST',fontSize:22,fontFamily:'sans-serif',fontWeight:'700',align:'center',color:'#ffffff',opacity:1,visible:true},assetSlots:[]}},
   {kind:'putVariable',variable:{id:'taps',label:'Taps',type:'number',initial:0}},
   {kind:'putBehavior',behavior:{id:'play-deadline',componentId:'go',kind:'timer',parameters:{seconds:15,repeat:false}}},
   {kind:'putEvent',event:{id:'ev-go',kind:'click',componentId:'go'}},
   {kind:'putEvent',event:{id:'ev-deadline',kind:'timer',behaviorId:'play-deadline'}},
   {kind:'putBinding',binding:{id:'b-go',eventId:'ev-go',actions:[{kind:'add',variableId:'taps',value:1},{kind:'setComponent',componentId:'go-label',key:'text',value:'BOOSTED!'}]}},
   {kind:'putBinding',binding:{id:'b-win',eventId:'ev-go',condition:{variableId:'taps',op:'gte',value:2},actions:[{kind:'changeScene',sceneId:'win'}]}},
   {kind:'putBinding',binding:{id:'b-timeout',eventId:'ev-deadline',condition:{variableId:'taps',op:'lt',value:2},actions:[{kind:'changeScene',sceneId:'timeout'}]}},
   {kind:'createComponent',component:{id:'win-bg',label:'Win BG',contract:'native.rectangle.v1',sceneId:'win',order:0,transform:[1,0,0,1,0,0],parameters:{width:390,height:700,fill:'#182235',stroke:'#182235',strokeWidth:0,radius:0,opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'win-badge',label:'Win Badge',contract:'native.ellipse.v1',sceneId:'win',order:1,transform:[1,0,0,1,145,160],parameters:{width:100,height:100,fill:'#facc15',stroke:'#fef08a',strokeWidth:3,opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'win-cta',label:'Win Install',contract:'native.button.v1',sceneId:'win',order:2,transform:[1,0,0,1,85,360],parameters:{width:220,height:84,enabled:true,fill:'#16a34a',stroke:'#86efac',strokeWidth:2,radius:18,presentation:'shiny-cta',opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'win-cta-label',label:'Win Install Label',contract:'native.text.v1',sceneId:'win',parentId:'win-cta',order:0,transform:[1,0,0,1,0,24],parameters:{width:220,height:36,text:'INSTALL',fontSize:24,fontFamily:'sans-serif',fontWeight:'900',align:'center',color:'#ffffff',opacity:1,visible:true},assetSlots:[]}},
   {kind:'putBehavior',behavior:{id:'win-badge-bob',componentId:'win-badge',kind:'animation',parameters:{property:'y',from:160,to:150,seconds:1,loop:true}}},
   {kind:'putBehavior',behavior:{id:'win-cta-pulse',componentId:'win-cta',kind:'animation',parameters:{property:'scale',from:1,to:1.04,seconds:1,loop:true}}},
   {kind:'putBehavior',behavior:{id:'win-confetti',componentId:'win-bg',kind:'emitter',parameters:{shape:'confetti',coverage:'screen',count:36,color:'#fde047',color2:'#38bdf8',speed:180,lifetime:1.2}}},
   {kind:'putEvent',event:{id:'ev-win-enter',kind:'sceneEnter',sceneId:'win'}},
   {kind:'putBinding',binding:{id:'b-win-enter',eventId:'ev-win-enter',actions:[{kind:'emit',behaviorId:'win-confetti'},{kind:'animate',behaviorId:'win-badge-bob'},{kind:'animate',behaviorId:'win-cta-pulse'}]}},
   {kind:'putEvent',event:{id:'ev-win-store',kind:'click',componentId:'win-cta'}},
   {kind:'putBinding',binding:{id:'b-win-store',eventId:'ev-win-store',actions:[{kind:'store'}]}},
   {kind:'createComponent',component:{id:'timeout-bg',label:'Timeout BG',contract:'native.rectangle.v1',sceneId:'timeout',order:0,transform:[1,0,0,1,0,0],parameters:{width:390,height:700,fill:'#182235',stroke:'#182235',strokeWidth:0,radius:0,opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'timeout-badge',label:'Timeout Badge',contract:'native.ellipse.v1',sceneId:'timeout',order:1,transform:[1,0,0,1,145,160],parameters:{width:100,height:100,fill:'#f97316',stroke:'#fed7aa',strokeWidth:3,opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'timeout-cta',label:'Timeout Install',contract:'native.button.v1',sceneId:'timeout',order:2,transform:[1,0,0,1,85,360],parameters:{width:220,height:84,enabled:true,fill:'#16a34a',stroke:'#86efac',strokeWidth:2,radius:18,presentation:'shiny-cta',opacity:1,visible:true},assetSlots:[]}},
   {kind:'createComponent',component:{id:'timeout-cta-label',label:'Timeout Install Label',contract:'native.text.v1',sceneId:'timeout',parentId:'timeout-cta',order:0,transform:[1,0,0,1,0,24],parameters:{width:220,height:36,text:'INSTALL',fontSize:24,fontFamily:'sans-serif',fontWeight:'900',align:'center',color:'#ffffff',opacity:1,visible:true},assetSlots:[]}},
   {kind:'putBehavior',behavior:{id:'timeout-cta-pulse',componentId:'timeout-cta',kind:'animation',parameters:{property:'scale',from:1,to:1.04,seconds:1,loop:true}}},
   {kind:'putEvent',event:{id:'ev-timeout-enter',kind:'sceneEnter',sceneId:'timeout'}},
   {kind:'putBinding',binding:{id:'b-timeout-enter',eventId:'ev-timeout-enter',actions:[{kind:'animate',behaviorId:'timeout-cta-pulse'}]}},
   {kind:'putEvent',event:{id:'ev-timeout-store',kind:'click',componentId:'timeout-cta'}},
   {kind:'putBinding',binding:{id:'b-timeout-store',eventId:'ev-timeout-store',actions:[{kind:'store'}]}},
  ],
 });
 assert.equal(edited.isError,false,JSON.stringify(edited.value));
 // $project.base was changed by setStartScene -> confirm via commitPreviewDigest.
 const committed=edited.value.status==='PREVIEW'
  ?await mcp.call('tora_edit',{id:'smoke-pack',expected:staged.value.expected,scope:['$project.base'],scopeCreates:true,commitPreviewDigest:edited.value.previewDigest})
  :edited;
 assert.equal(committed.isError,false,JSON.stringify(committed.value));
 assert.equal(committed.value.status,'COMMITTED');

 // QA runs offline using bundled catalog.json + prebuilt host bundles + zero esbuild!
 const qa=await mcp.call('tora_qa',{id:'smoke-pack',target:'unity-ads-ua-playable',motionFilmstrip:false});
 assert.equal(qa.isError,false,JSON.stringify(qa.value));
 assert.equal(qa.value.ok,true,JSON.stringify(qa.value.blockers));

 // Export Unity HTML using SHA-verified prebuilt native.js (zero esbuild/three/typescript!).
 const outHtml=resolve(userWs,'index.html');
 const exp=await mcp.call('tora_export',{id:'smoke-pack',target:'unity-ads-ua-playable',output:outHtml});
 assert.equal(exp.isError,false,JSON.stringify(exp.value));
 assert.equal(exp.value.status,'EXPORTED');
 const htmlText=await readFile(outHtml,'utf8');
 assert.ok(htmlText.includes('ToraNative')&&htmlText.includes('mraid'));

 // 4. Launch packaged `tora editor --port 0 --workspace <userWs>` and verify live review runtime serving!
 const editorProc=spawn(binLink,['editor','--port','0','--workspace',userWs],{cwd:userWs,env:noRustEnv,stdio:['ignore','pipe','pipe']});
 let editorErr='';
 editorProc.stderr.on('data',c=>{editorErr+=c.toString('utf8');});
 const editorUrl=await new Promise((res,rej)=>{
  let out='';
  const timer=setTimeout(()=>rej(Error(`Editor startup timeout: ${out}\n${editorErr}`)),20_000);
  editorProc.stdout.on('data',c=>{
   out+=c.toString('utf8');
   const m=out.match(/http:\/\/127\.0\.0\.1:\d+/);
   if(m){clearTimeout(timer);res(m[0]);}
  });
  editorProc.once('exit',code=>{clearTimeout(timer);rej(Error(`Editor exited ${code}: ${editorErr}`));});
 });
 t.after(()=>{editorProc.kill('SIGTERM');});

 const homeRes=await globalThis.fetch(editorUrl+'/');
 assert.equal(homeRes.status,200);
 const reviewRtRes=await globalThis.fetch(editorUrl+'/review-runtime.js');
 assert.equal(reviewRtRes.status,200,`review-runtime.js failed: ${editorErr}`);
 const reviewJs=await reviewRtRes.text();
 assert.ok(reviewJs.includes('ToraNative')&&reviewJs.length>100_000);
 const projectsRes=await globalThis.fetch(editorUrl+'/api/projects');
 assert.equal(projectsRes.status,200);
 const projectsJson=await projectsRes.json();
 assert.ok(projectsJson.projects.some(p=>p.id==='smoke-pack'),'editor sees MCP-created workspace project');
 const demosRes=await globalThis.fetch(editorUrl+'/api/demos');
 assert.equal(demosRes.status,200);
 assert.deepEqual(await demosRes.json(),{demos:[]});
 const missingDemo=await globalThis.fetch(editorUrl+'/api/demos/open',{method:'POST',headers:{'Content-Type':'application/json',Origin:editorUrl},body:JSON.stringify({id:'tiny-harvest'})});
 assert.equal(missingDemo.status,422);
 assert.deepEqual(await missingDemo.json(),{error:'E_DEMO_ASSETS_UNAVAILABLE'});
});
