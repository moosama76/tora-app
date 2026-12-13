/** Build lean, Node-22-safe publishable npm packages (@tora-editor/tora + 5 platform binary wrappers). */
import {build} from 'esbuild';
import {existsSync} from 'node:fs';
import {chmod,cp,mkdir,readdir,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {dirname,relative,resolve} from 'node:path';
import process from 'node:process';
import {pathToFileURL} from 'node:url';
import {ROOT} from './workspace.mjs';
import {PLATFORM_TARGETS} from './lean/native/native-bin.mjs';

const MAX_STARTER_ASSET_BYTES=1_500_000;
const RUNTIME_TS_SOURCES=[
 'packages/creative-project/src/canonical.ts',
 'packages/creative-project/src/strict-json.ts',
 'packages/adapters/src/index.ts',
];
const STATIC_COPY_PATHS=[
 'bin/tora.mjs',
 'scripts/serve-editor.mjs',
 'scripts/lean/editor.mjs',
 'scripts/lean/editor',
 'scripts/lean/editor-state.mjs',
 'scripts/lean/project-store.mjs',
 'scripts/lean/runtime-paths.mjs',
 'scripts/lean/matrix.mjs',
 ...[
  'agent-cli','agent-tools','api','asset-catalog','asset-lineage','asset-policy','asset-prep','assets','audio-analysis','audio-assets','audio-optimize',
  'browser-pool','build-cache','catalog-cache','cc0-inputs','cc0-providers','cc0-staging','compiler','concurrency','contracts','creative-qa','cube-maze','demos','document',
  'export-budget','html','local-bundle','mcp-server','media-validate','native-bin','network-targets','outcome-playthrough','pixel-text',
  'project-bundle','project-index','qa-adapters','quick-edit','remote-cc0-fetcher','review','schema','schema-vocabulary','service','scope',
  'starters','store-path','three-prune-plugin','variant-adapters','variants-core','variants','win-cues','zip',
 ].map(name=>`scripts/lean/native/${name}.mjs`),
 'scripts/lean/native/document.d.mts',
 'scripts/lean/native/modules',
 'scripts/lean/native/qa',
 'packages/creative-project/src/native-structural.mjs',
 'packages/creative-project/project-v21.schema.json',
 'crates/packer/trusted',
 'network-rules',
 'PRODUCTION_MASTER.md',
 'LICENSE',
 'NOTICE',
 'README.md',
 'docs/PLAYABLE_BRIEF.md',
 'docs/TORA_CREATION_API.md',
 'docs/TORA_AGENT_SETUP.md',
 'docs/NATIVE_AGENT_TOOLS.md',
 'docs/MIGRATION_0_3.md',
 'docs/reference',
 'skills',
 'assets/free-assets/catalog.json',
];
const STARTER_FILES=[
 'assets/free-fonts/OFL-1.1.txt',
 'assets/free-fonts/fredoka-bold-latin.woff2',
 'assets/free-fonts/lilita-one-latin.woff2',
 'assets/free-fonts/orbitron-bold-latin.woff2',
 'assets/free-fonts/pirata-one-latin.woff2',
 'assets/kenney-food-starter',
 'assets/kenney-racing/plan.json',
 'assets/kenney-racing/imported',
 'assets/kenney-racing/source/racing-pack/extracted/License.txt',
 'assets/kenney-harvest/source/interface-sounds/License.txt',
 'assets/kenney-harvest/source/music-jingles/license.txt',
 'assets/kenney-harvest/audio/victory.wav',
 'assets/kenney-harvest/source/music-jingles/OGG/jingles_NES/jingles_NES03.ogg',
 'assets/kenney-harvest/source/music-jingles/OGG/jingles_PIZZA/jingles_PIZZA03.ogg',
 'assets/kenney-harvest/source/tiny-farm/License.txt',
 'assets/kenney-harvest/imported/Tiles/tile_0047.png',
 'assets/kenney-harvest/imported/Tiles/tile_0008.png',
 'assets/kenney-harvest/imported/Tiles/tile_0032.png',
 'assets/kenney-harvest/imported/Tiles/tile_0044.png',
 'assets/kenney-harvest/imported/Tiles/tile_0020.png',
 'assets/kenney-harvest/imported/Tiles/tile_0055.png',
 'assets/free-audio/arcade-pop/source/INFO.txt',
 'assets/free-audio/arcade-pop/audio/ambient.wav',
 'assets/free-audio/arcade-pop/audio/reward.wav',
 'assets/free-audio/arcade-pop/audio/win.wav',
 'assets/free-audio/arcade-pop/audio/loss.wav',
 'assets/free-audio/casual-warm/audio/win.wav',
];

async function dirSize(path){
 const info=await stat(path);
 if(info.isFile())return info.size;
 let total=0;
 for(const entry of await readdir(path,{withFileTypes:true})){
  total+=await dirSize(resolve(path,entry.name));
 }
 return total;
}

async function rewriteRuntimeTsSpecifiers(dir){
 for(const entry of await readdir(dir,{withFileTypes:true})){
  const full=resolve(dir,entry.name);
  if(entry.isDirectory()){
   await rewriteRuntimeTsSpecifiers(full);
   continue;
  }
  if(!entry.name.endsWith('.mjs'))continue;
  const original=await readFile(full,'utf8');
  const updated=original
   .replaceAll('packages/creative-project/src/canonical.ts','packages/creative-project/src/canonical.mjs')
   .replaceAll('packages/creative-project/src/strict-json.ts','packages/creative-project/src/strict-json.mjs')
   .replaceAll('packages/adapters/src/index.ts','packages/adapters/src/index.mjs');
  if(updated!==original)await writeFile(full,updated,'utf8');
 }
}

async function copyStarterAssets(cliDir){
 let totalBytes=0;
 const copyOne=async rel=>{
  const src=resolve(ROOT,rel);
  if(!existsSync(src))throw Error(`Missing starter asset path: ${rel}`);
  const dst=resolve(cliDir,rel);
  await mkdir(dirname(dst),{recursive:true});
  await cp(src,dst,{recursive:true});
  totalBytes+=await dirSize(dst);
 };
 for(const rel of STARTER_FILES)await copyOne(rel);

 // Include compact CC0 UI SFX clips from kenney-interface-sounds while staying <= 1.5 MB total.
 const catalog=JSON.parse(await readFile(resolve(ROOT,'assets/free-assets/catalog.json'),'utf8'));
 const sfxSource=catalog.sources?.find(s=>s.id==='kenney-interface-sounds');
 for(const file of sfxSource?.files??[]){
  const src=resolve(ROOT,file.file);
  if(!existsSync(src))continue;
  const size=(await stat(src)).size;
  if(totalBytes+size>MAX_STARTER_ASSET_BYTES)continue;
  await copyOne(file.file);
 }
 if(totalBytes>MAX_STARTER_ASSET_BYTES){
  throw Error(`Starter asset bundle exceeds ${MAX_STARTER_ASSET_BYTES} bytes (${totalBytes})`);
 }
 return totalBytes;
}

async function verifyRuntimeManifest(cliDir){
 const forbidden=[
  /(?:^|\/)scripts\/dev\//,/(?:^|\/)scripts\/lean\/native\/(?:prepare-|author-|check-|verify\.mjs|concept\.mjs|model-client\.mjs|chat-compose\.mjs|intake-creator-|review-(?:agent-tools|connection|fields|intake|intents|provider|resolver|targets|receipts)\.mjs)/,
  /(?:^|\/)scripts\/lean\/model-client\.mjs$/,/(?:^|\/)scripts\/lean\/editor\/review-intake\.js$/,/(?:^|\/)source\/(?:showcase|fixtures)\//,/(?:^|\/)(?:tests|reports|fixtures|benchmarks)\//,
 ];
 const files=[];
 async function collect(dir){
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const full=resolve(dir,entry.name),rel=relative(cliDir,full).replaceAll('\\','/');
   if(forbidden.some(pattern=>pattern.test(rel)))throw Error(`Excluded development file in CLI package: ${rel}`);
   if(entry.isDirectory())await collect(full);
   else files.push(full);
  }
 }
 await collect(cliDir);
 const seen=new Set(),missing=[];
 async function resolveImports(file){
  if(seen.has(file)||!existsSync(file))return;seen.add(file);
  const source=await readFile(file,'utf8'),specifiers=[...source.matchAll(/(?:from\s*|import\()\s*['"]([^'"]+)['"]/g)].map(match=>match[1]);
  for(const specifier of specifiers){
   if(!specifier.startsWith('.'))continue;
   if(specifier==='./compatibility.mjs')continue;
   let target=resolve(dirname(file),specifier).replace(/\.ts$/,'.mjs');
   if(!existsSync(target)){missing.push(`${relative(cliDir,file)} -> ${specifier}`);continue;}
   if((await stat(target)).isFile())await resolveImports(target);
  }
 }
 for(const entry of ['bin/tora.mjs','scripts/serve-editor.mjs','scripts/lean/native/mcp-server.mjs','scripts/lean/native/agent-cli.mjs','scripts/lean/editor/entry.js'])
  await resolveImports(resolve(cliDir,entry));
 const requiredResources=[
  'PRODUCTION_MASTER.md',
  'docs/PLAYABLE_BRIEF.md',
  'docs/reference/CORE_AUTHORING.md',
  'docs/reference/CC0_PROVIDERS.md',
  'docs/reference/packs/3d.md',
  'docs/reference/packs/canvas-physics.md',
  'docs/reference/packs/drag-gestures.md',
  'docs/reference/packs/entities-targeting.md',
  'docs/reference/packs/match-board.md',
  'docs/reference/packs/path-network.md',
  'skills/tora-playables/SKILL.md',
  'skills/tora-playables/references/win-effects-and-cta.md',
  'skills/tora-ui-fundamentals/SKILL.md',
  'packages/creative-project/project-v21.schema.json',
  'crates/packer/trusted/native.js',
  'crates/packer/trusted/native-meta.json',
  'crates/packer/trusted/native-3d.js',
  'crates/packer/trusted/native-3d-meta.json',
  'crates/packer/trusted/review-runtime.js',
  'crates/packer/trusted/review-runtime-meta.json',
  'crates/packer/trusted/mraid-host.iife.js',
  'crates/packer/trusted/vendor-hosts.iife.js',
  'crates/packer/trusted/host-bundles-meta.json',
  'network-rules/unity-ads-ua-playable.json',
  'network-rules/applovin-growth-playable.json',
  'network-rules/ironsource-levelplay-playable.json',
  'network-rules/meta-audience-playable.json',
  'network-rules/google-ads-app-playable.json',
  'network-rules/mintegral-appgrowth-single-html.json',
  'network-rules/mintegral-appgrowth-zip.json',
  'network-rules/tiktok-ads-playable.json',
  'assets/free-assets/catalog.json',
  'assets/free-fonts/OFL-1.1.txt',
  'assets/kenney-food-starter/burger.glb',
  'assets/kenney-food-starter/plate.glb',
  'assets/kenney-food-starter/frying-pan.glb',
  'assets/kenney-food-starter/pot.glb',
  'assets/kenney-racing/plan.json',
 ];
 for(const rel of requiredResources){
  if(!existsSync(resolve(cliDir,rel)))missing.push(`required resource -> ${rel}`);
 }
 if(missing.length)throw Error(`Unresolved CLI runtime dependencies:\n${missing.join('\n')}`);
 return {files:seen.size,packageFiles:files.length};
}

export async function buildCliPackage({
 outRoot=resolve(ROOT,'dist/packages'),
 binDir,
 requireAllNative=false,
 version,
}={}){
 const rootPkg=JSON.parse(await readFile(resolve(ROOT,'package.json'),'utf8'));
 const pkgVersion=version??rootPkg.version??'0.4.1';
 const cliDir=resolve(outRoot,'tora');
 await rm(outRoot,{recursive:true,force:true});
 await mkdir(cliDir,{recursive:true});

 for(const rel of STATIC_COPY_PATHS){
  const src=resolve(ROOT,rel);
  if(!existsSync(src))throw Error(`Missing required CLI package file: ${rel}`);
  const dst=resolve(cliDir,rel);
  await mkdir(dirname(dst),{recursive:true});
  await cp(src,dst,{recursive:true});
 }

 const starterBytes=await copyStarterAssets(cliDir);

 // Compile the 3 runtime TS helper files to plain .mjs so Node 22+ works inside node_modules/.
 for(const tsRel of RUNTIME_TS_SOURCES){
  const outRel=tsRel.replace(/\.ts$/,'.mjs');
  const outPath=resolve(cliDir,outRel);
  await mkdir(dirname(outPath),{recursive:true});
  await build({
   absWorkingDir:ROOT,
   entryPoints:[tsRel],
   bundle:true,
   format:'esm',
   platform:'node',
   target:'node22',
   outfile:outPath,
  });
 }
 await rewriteRuntimeTsSpecifiers(resolve(cliDir,'scripts/lean'));
 await chmod(resolve(cliDir,'bin/tora.mjs'),0o755);

 const optionalDependencies=Object.fromEntries(
  Object.values(PLATFORM_TARGETS).map(t=>[t.pkg,pkgVersion]),
 );
 const ajvVersion=JSON.parse(await readFile(resolve(ROOT,'packages/creative-project/package.json'),'utf8')).dependencies.ajv;
 const playwrightVersion=rootPkg.devDependencies.playwright;

 const cliPackageJson={
  name:'@tora-editor/tora',
  version:pkgVersion,
  description:'Local MCP-first 2D & 3D HTML5 playable ad engine with Creative QA and 7 ad-network exporters.',
  license:rootPkg.license??'Apache-2.0',
  repository:rootPkg.repository,
  funding:rootPkg.funding,
  type:'module',
  bin:{tora:'./bin/tora.mjs'},
  files:[
   'bin',
   'scripts',
   'packages',
   'crates/packer/trusted',
   'network-rules',
   'docs',
   'skills',
   'assets',
   'PRODUCTION_MASTER.md',
   'LICENSE',
   'NOTICE',
   'README.md',
  ],
  dependencies:{
   ajv:ajvVersion,
   playwright:playwrightVersion,
  },
  optionalDependencies,
  engines:{node:'>=22.0.0'},
 };
 await writeFile(resolve(cliDir,'package.json'),JSON.stringify(cliPackageJson,null,2)+'\n','utf8');

 const platformDirs=[];
 for(const [pair,info]of Object.entries(PLATFORM_TARGETS)){
  const [osName,cpuName]=pair.split(':');
  const dir=resolve(outRoot,`native-${info.target}`);
  await mkdir(resolve(dir,'bin'),{recursive:true});
  const platPkg={
   name:info.pkg,
   version:pkgVersion,
   description:`Prebuilt Tora native Rust binary for ${info.target}.`,
   license:rootPkg.license??'Apache-2.0',
   repository:rootPkg.repository,
   os:[osName],
   cpu:[cpuName],
   ...(info.target.endsWith('-gnu')?{libc:['glibc']}:{}),
   files:['bin'],
  };
  await writeFile(resolve(dir,'package.json'),JSON.stringify(platPkg,null,2)+'\n','utf8');
  await cp(resolve(ROOT,'LICENSE'),resolve(dir,'LICENSE'));
  const binary=binDir&&[
    resolve(binDir,info.target,info.bin),
    resolve(binDir,`${info.target}-${info.bin}`),
  ].find(p=>existsSync(p));
  if(binary){
   const dst=resolve(dir,'bin',info.bin);
   await cp(binary,dst);
   if(osName!=='win32')await chmod(dst,0o755);
  }else if(requireAllNative){
   throw Error(`Missing native binary for ${info.target} in ${binDir??'--bin-dir'}`);
  }
  platformDirs.push({target:info.target,pkg:info.pkg,dir});
 }

 const totalCliBytes=await dirSize(cliDir);
 const verification=await verifyRuntimeManifest(cliDir);
 return {cliDir,platformDirs,version:pkgVersion,starterBytes,totalCliBytes,verification};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const args=process.argv.slice(2);
 const binDirIdx=args.indexOf('--bin-dir');
 const binDir=binDirIdx!==-1?args[binDirIdx+1]:undefined;
 const outIdx=args.indexOf('--out');
 const outRoot=outIdx!==-1?resolve(args[outIdx+1]):resolve(ROOT,'dist/packages');
 const res=await buildCliPackage({outRoot,binDir,requireAllNative:args.includes('--require-all-native')});
 globalThis.console.log(`Built @tora-editor/tora v${res.version} in ${relative(ROOT,res.cliDir)} (${(res.totalCliBytes/1024/1024).toFixed(2)} MiB total, ${(res.starterBytes/1024).toFixed(1)} KiB offline starter CC0).`);
}
