import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {makeSimpleGlb} from '../helpers/cc0-3d-fixtures.mjs';
import {resolveCc0SourceItem} from '../../scripts/lean/native/cc0-staging.mjs';
import {RemoteCc0Fetcher,assertRemoteUrl,readZipEntries} from '../../scripts/lean/native/remote-cc0-fetcher.mjs';

const publicDns=async()=>[{address:'93.184.216.34',family:4}];
const response=(body,init={})=>new globalThis.Response(body,{status:200,...init});
const table=Array.from({length:256},(_,n)=>{let value=n;for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=table[(crc^byte)&0xff]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function zip(entries){
 const locals=[],centrals=[];let offset=0;
 for(const [name,value] of entries){
  const path=Buffer.from(name),bytes=Buffer.from(value),crc=crc32(bytes),local=Buffer.alloc(30+path.length+bytes.length);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(path.length,26);path.copy(local,30);bytes.copy(local,30+path.length);locals.push(local);
  const central=Buffer.alloc(46+path.length);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt32LE(crc,16);central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(path.length,28);central.writeUInt32LE(offset,42);path.copy(central,46);centrals.push(central);offset+=local.length;
 }
 const central=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,central,end]);
}
async function fixture(t){
 const root=await mkdtemp(resolve('reports/remote-cc0-'));t.after(()=>rm(root,{recursive:true,force:true}));return {root,png:await readFile('fixtures/native/ding-dang-assets/cat_0.png')};
}
test('remote CC0 fetcher verifies Kenney archive license, decodes media, and reuses immutable cache',async t=>{
 const {root,png}=await fixture(t),archive=zip([['License.txt','CC0 1.0 Universal\nhttps://creativecommons.org/publicdomain/zero/1.0/'],['PNG/cat.png',png]]);let calls=0;
 const fetchImpl=async url=>{calls++;return url.endsWith('.zip')?response(archive):response('<html><title>Test cats</title><p>CC0 1.0 Universal</p><a href="https://kenney.nl/media/cats.zip">Download</a></html>');};
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl,lookup:publicDns}),first=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/cats'});
 assert.equal(first.provider,'kenney');assert.equal(first.author,'Kenney');assert.equal(first.license,'CC0-1.0');assert.equal(first.files.length,1);assert.equal(first.files[0].width>0,true);assert.match(first.files[0].sha256,/^sha256:/);assert.ok(first.archiveSha256);
 const second=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/cats'});assert.equal(second.cached,true);assert.equal(calls,2);assert.deepEqual(second.files[0].sha256,first.files[0].sha256);
});
test('OpenGameArt page license is machine verified before a single attachment download',async t=>{
 const {root,png}=await fixture(t);let downloaded=false;
 const fetchImpl=async url=>{if(url.endsWith('.png')){downloaded=true;return response(png);}return response('<title>CC0 cat</title><p>CC0 1.0</p><a href="https://opengameart.org/sites/default/files/cat.png">cat</a>');};
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl,lookup:publicDns}),receipt=await fetcher.fetchPack({sourceUrl:'https://opengameart.org/content/cc0-cat'});assert.equal(downloaded,true);assert.equal(receipt.provider,'opengameart');assert.equal(receipt.files[0].mime,'image/png');
});
test('remote origin, DNS, redirect, and streaming bounds reject unsafe sources',async t=>{
 const {root}=await fixture(t);assert.throws(()=>assertRemoteUrl('http://kenney.nl/assets/cats'),/E_REMOTE_ASSET_ORIGIN/);assert.throws(()=>assertRemoteUrl('https://localhost/asset'),/E_REMOTE_ASSET_ORIGIN/);assert.throws(()=>assertRemoteUrl('https://127.0.0.1/asset'),/E_REMOTE_ASSET_ORIGIN/);
 const redirect=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl:async()=>response(null,{status:302,headers:{location:'https://example.com/file'}}),lookup:publicDns});await assert.rejects(redirect.fetchPack({sourceUrl:'https://kenney.nl/assets/cats'}),/E_REMOTE_ASSET_ORIGIN/);
 const privateDns=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl:async()=>response(''),lookup:async()=>[{address:'127.0.0.1',family:4}]});await assert.rejects(privateDns.fetchPack({sourceUrl:'https://kenney.nl/assets/cats'}),/E_REMOTE_ASSET_ORIGIN/);
 const mappedDns=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl:async()=>assert.fail('must not reach private DNS records'),lookup:async()=>[...(await publicDns()),{address:'::ffff:c0a8:1',family:6}]});
 await assert.rejects(mappedDns.download('https://kenney.nl/asset.png'),/E_REMOTE_ASSET_ORIGIN/);
 assert.throws(()=>assertRemoteUrl('https://kenney.nl:8443/asset.png'),/E_REMOTE_ASSET_ORIGIN/);
 const bounded=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl:async()=>response(Buffer.alloc(11)),lookup:publicDns});await assert.rejects(bounded.download('https://kenney.nl/asset.png',{maxBytes:10}),/E_REMOTE_ASSET_SIZE/);
});
test('unverifiable licenses and hostile ZIP entries are rejected',async t=>{
 const {root,png}=await fixture(t);
 for(const license of ['CC BY-NC 4.0','CC BY-SA 4.0','GPL v3','All rights reserved']){
  const fetcher=new RemoteCc0Fetcher({cacheRoot:root,fetchImpl:async()=>response(`<p>${license}</p>`),lookup:publicDns});await assert.rejects(fetcher.fetchPack({sourceUrl:'https://opengameart.org/content/not-cc0'}),/E_ASSET_LICENSE_UNVERIFIED/);
 }
 assert.throws(()=>readZipEntries(zip([['../escape.png',png]])),/E_REMOTE_ASSET_ARCHIVE/);
 assert.throws(()=>readZipEntries(zip([['Art/cat.png',png],['ART/CAT.PNG',png]])),/E_REMOTE_ASSET_ARCHIVE/);
 const bomb=zip([['License.txt','CC0 1.0'],['small.png',png]]),signature=Buffer.from('small.png'),at=bomb.indexOf(signature),centralAt=bomb.indexOf(signature,at+signature.length),entry=centralAt-46;bomb.writeUInt32LE(64_000_001,entry+24);assert.throws(()=>readZipEntries(bomb),/E_REMOTE_ASSET_ARCHIVE_LIMIT/);
});
test('offline fetch returns local CC0 fallback matches without failing the build',async t=>{
 const {root}=await fixture(t),catalog={load:async()=>{},list:()=>[{id:'catalog-local',license:'CC0-1.0'}]},fetcher=new RemoteCc0Fetcher({cacheRoot:root,catalog,lookup:publicDns,fetchImpl:async()=>{throw Error('offline');}});
 const result=await fetcher.fetchPackWithFallback({sourceUrl:'https://kenney.nl/assets/cats',fileFilter:'cat'});assert.equal(result.online,false);assert.equal(result.fallbackLocalMatches[0].id,'catalog-local');assert.match(result.warning,/local CC0/);
});
test('cache keys isolate fileFilter subsets, ZIP skips directory entries, and search keeps surviving providers',async t=>{
 const {root,png}=await fixture(t),archive=zip([['PNG/',''],['License.txt','CC0 1.0 Universal'],['PNG/cat.png',png],['PNG/dog.png',png]]);
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  if(url.endsWith('.zip'))return response(archive);
  if(url.includes('kenney.nl/assets?'))return response('<a href="/assets/category:2D">Cat</a><a href="/assets/racing-pack">Racing</a><a href="/assets/racing-pack">Racing dup</a><a href="/assets/sports-pack">Sports</a>');
  if(url.includes('opengameart.org'))return response('',{status:503});
  return response('<title>Animals</title><p>CC0 1.0 Universal</p><a href="https://kenney.nl/media/animals.zip">Download</a>');
 }});
 const cats=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/animals',fileFilter:'cat'});
 const dogs=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/animals',fileFilter:'dog'});
 assert.deepEqual(cats.files.map(f=>f.name),['cat.png']);
 assert.deepEqual(dogs.files.map(f=>f.name),['dog.png']);
 const fresh=await fetcher.search({query:'racing',includeRemote:true});
 assert.deepEqual(fresh.remotePacks,[]);
 const searched=await fetcher.search({query:'racing',includeRemote:true,includeLegacyDemos:true});
 assert.equal(searched.online,true);
 assert.deepEqual(searched.remotePacks.map(p=>p.sourceUrl),['https://kenney.nl/assets/racing-pack','https://kenney.nl/assets/sports-pack']);
 assert.match(searched.warning,/opengameart/);
 assert.ok(searched.remotePacks.every(pack=>pack.legacyDemoPack));
 assert.match(searched.advisory,/Legacy/);
});

test('audio discovery excludes demo packs and mirrors before paging, including cached and offline suggestions',async t=>{
 const {root,png}=await fixture(t),urls=[];
 const archive=zip([['License.txt','CC0 1.0 Universal'],['PNG/extra.png',png]]);
 const pack='https://kenney.nl/assets/interface-sounds';
 let offline=false;
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  urls.push(url);
  if(offline)throw Error('offline');
  if(url===pack)return response('<p>CC0 1.0 Universal</p><a href="/media/extra.zip">Download</a>');
  if(url.endsWith('.zip'))return response(archive);
  if(url.includes('kenney.nl'))return response('<a href="/assets/interface-sounds/">Demo</a><a href="/assets/music-jingles">Demo</a><a href="/assets/deck-sounds">Deck</a>');
  const row=name=>'<span class="art-preview-title"><a href="/content/'+name+'">'+name+'</a></span>';
  return response('<a href="/content/faq">FAQ</a>'+['interface-sounds','85-short-music-jingles','flowerbed-fields-loop','7-pop-punk-chiptune-tracks','cozy-puzzle-jingle-result','happy-ukelele-island-surfing-theme','tide'].map(row).join(''));
 }});
 const search=()=>fetcher.search({query:'deck bells',kind:'audio',includeRemote:true});
 const clean=await search();
 assert.ok(urls.includes('https://kenney.nl/assets/category:Audio?search=deck%20bells'));
 assert.ok(urls.some(url=>url.includes('field_art_type_tid%5B%5D=12&field_art_type_tid%5B%5D=13')));
 assert.deepEqual(clean.remotePacks.map(p=>p.sourceUrl),['https://kenney.nl/assets/deck-sounds','https://opengameart.org/content/tide']);
 assert.ok(clean.remotePacks.every(p=>p.kindHint==='audio'&&!p.licenseVerified));
 const demo=await fetcher.search({kind:'audio',includeRemote:true,includeLegacyDemos:true});
 assert.ok(demo.remotePacks.some(p=>p.sourceUrl.endsWith('/85-short-music-jingles')&&p.legacyDemoPack));
 assert.ok(!demo.remotePacks.some(p=>p.sourceUrl.endsWith('/faq')));
 const receipt=await fetcher.fetchPack({sourceUrl:pack});
 const file=receipt.files[0];
 assert.ok(!file.legacyDemo,'pack membership alone is not proof of file reuse');
 for(offline of [false,true]){
  const r=await fetcher.search({query:'extra',kind:'sprite',includeRemote:true});
  assert.equal(r.online,!offline);
  assert.ok(!r.assets.some(f=>f.id===file.id));
  assert.ok(!r.fallbackLocalMatches.some(f=>f.id===file.id));
  const explicit=await fetcher.search({query:'extra',kind:'sprite',includeLegacyDemos:true});
  assert.ok(explicit.cachedRemoteMatches.some(f=>f.id===file.id&&f.legacyDemoPack));
  assert.equal((await fetcher.getCachedFile(file.id)).file.sha256,file.sha256);
 }
});

test('unscoped searches flag cross-project cache results and prioritize live options without hiding a targeted cache hit',async t=>{
 const {root,png}=await fixture(t);
 const archive=zip([['License.txt','CC0 1.0 Universal'],['PNG/pastry.png',png]]);
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  if(url.endsWith('.zip'))return response(archive);
  if(url.includes('/category:2D?search='))return response('<a href="/assets/tropical-harbor">Harbor</a>');
  if(url.includes('kenney.nl'))return response('<p>CC0 1.0 Universal</p><a href="/media/pastries.zip">Download</a>');
  return response('',{status:503});
 }});
 const {files:[pastry]}=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/pastries'});
 const browse=await fetcher.search({kind:'sprite',includeRemote:true});
 assert.match(browse.advisory,/different project/);
 assert.ok(browse.assets[0].isRemotePack);
 assert.equal(browse.assets[1].id,pastry.id);
 assert.match((await fetcher.search({kind:'sprite'})).advisory,/different project/);
 const specific=await fetcher.search({kind:'sprite',query:'pastry',includeRemote:true});
 assert.equal(specific.assets[0].id,pastry.id);
 assert.equal(specific.advisory,undefined);
 assert.deepEqual((await fetcher.search({kind:'sprite',query:'pirate'})).assets,[]);
});

test('audio selection reads only matching media and validates cancellation and argument failures',async t=>{
 const {root,png}=await fixture(t),wav=await readFile('assets/free-audio/casual-warm/audio/tap.wav');
 const archive=zip([['License.txt','CC0 1.0 Universal'],['Texture.png',png],['Audio/tap.wav',wav],['Audio/reward.wav',wav]]);
 const path=Buffer.from('Texture.png'),centralPath=archive.lastIndexOf(path);
 archive.writeUInt32LE(64_000_001,centralPath-46+24);
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async()=>response(archive)});
 const sourceUrl='https://kenney.nl/media/mixed.zip';
 const receipt=await fetcher.fetchPack({sourceUrl,kind:'audio',fileFilters:['tap']});
 assert.deepEqual(receipt.files.map(file=>[file.path,file.kind]),[['Audio/tap.wav','audio']]);
 await assert.rejects(fetcher.fetchPackWithFallback({sourceUrl,pivotMode:'preserve'}),/E_NATIVE_ARGUMENT/);
 const controller=new globalThis.AbortController();controller.abort();
 await assert.rejects(fetcher.download(sourceUrl,{signal:controller.signal}),/E_BUILD_CANCELLED/);
});

test('mesh discovery uses the live CC0 term and Quaternius card titles',async t=>{
 const {root}=await fixture(t),urls=[];
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  urls.push(url);
  if(url==='https://quaternius.com/')return response('<a href="/packs/modulardungeon.html"><img alt=""></a><div class="PackText">Modular Dungeons Pack</div>');
  return response('');
 }});
 const result=await fetcher.search({query:'dungeons pack',kind:'mesh',includeRemote:true});
 assert.ok(urls.includes('https://opengameart.org/art-search-advanced?keys=dungeons%20pack&field_art_type_tid%5B%5D=10&field_art_licenses_tid%5B%5D=4'));
 assert.deepEqual(result.remotePacks.map(pack=>[pack.provider,pack.kindHint]),[['quaternius','mesh']]);
});

test('verified download redirects return manual guidance and do not visit the external host',async t=>{
 const {root}=await fixture(t),urls=[];
 const sourceUrl='https://quaternius.com/packs/example.html',zipUrl='https://quaternius.com/example.zip',external='https://drive.google.com/drive/folders/example';
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  urls.push(url);
  if(url===sourceUrl)return response(`<p>CC0 1.0</p><a href="${zipUrl}">Download</a>`);
  return response(null,{status:302,headers:{location:external}});
 }});
 await assert.rejects(fetcher.fetchPack({sourceUrl,kind:'mesh'}),error=>error.message==='E_REMOTE_ASSET_ORIGIN'&&error.detail.externalDownloadUrl===external&&error.detail.downloadMode==='manual-workspace-import');
 assert.deepEqual(urls,[sourceUrl,zipUrl]);
});

test('cache reads recheck nearest licenses and fail if an immutable receipt cannot be reused',async t=>{
 const {root,png}=await fixture(t),sourceUrl='https://kenney.nl/media/cats.zip';
 const license='CC0 1.0 Universal\nYou are free to:\nCommercial and non-commercial use.\n',files=[['License.txt',license],['Cats/cat.png',png]],archive=zip(files);
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async()=>response(archive)});
 const result=await fetcher.fetchPack({sourceUrl,kind:'sprite'});
 const folder=resolve(root,result.cacheKey),changed=zip([...files,['Cats/License.txt','CC BY-NC 4.0']]);
 await writeFile(resolve(folder,'archive.bin'),changed);
 await writeFile(resolve(folder,'receipt.json'),JSON.stringify({...result,archiveSha256:'sha256:'+createHash('sha256').update(changed).digest('hex')}));
 assert.equal(await fetcher.getCachedFile(result.files[0].id),null);
 await assert.rejects(fetcher.fetchPackWithFallback({sourceUrl,kind:'sprite'}),/E_REMOTE_ASSET_CACHE/);
});

const kaySource='https://github.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0';
const kayArchive='https://codeload.github.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0/zip/refs/heads/main';
const kayLicense='KayKit by Kay Lousberg\nLicense: (Creative Commons Zero, CC0)\nhttp://creativecommons.org/publicdomain/zero/1.0/';
const grant='- [License](https://polyhaven.com/license): every asset is CC0. Use it for anything, commercial included, with no attribution required.';
const phSource='https://polyhaven.com/a/wood_table_001';
const phImage='https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_table_001/wood_table_001_diff_1k.jpg';
const phEntry=(url,bytes)=>({url,size:bytes.length,md5:createHash('md5').update(bytes).digest('hex')});
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');

test('remote discovery distinguishes KayKit and Poly Haven suggestions from verified files and keeps fonts local',async t=>{
 const {root}=await fixture(t),urls=[];
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async (url,{headers})=>{
  urls.push(url);
  if(url.startsWith('https://api.polyhaven.com/')){
   assert.match(headers['User-Agent'],/^Tora-CC0/);
   if(url.endsWith('t=models'))return response(JSON.stringify({type:'models',results:[{slug:'furniture_01'},{slug:'../escape'}]}));
   return response(JSON.stringify({type:'textures',results:[{slug:'wood_table_001'}]}));
  }
  return response('');
 }});
 const {remotePacks,credit}=await fetcher.search({query:'furniture',kind:'mesh',includeRemote:true});
 assert.equal(credit,'Powered by Poly Haven');
 assert.deepEqual(remotePacks.map(pack=>pack.sourceUrl),['https://polyhaven.com/a/furniture_01',kaySource]);
 assert.ok(remotePacks.every(pack=>pack.kindHint==='mesh'&&pack.isRemotePack&&!pack.licenseVerified));
 assert.ok(urls.includes('https://api.polyhaven.com/search?q=furniture&t=models'));
 assert.ok(!urls.some(url=>url.includes('poly.pizza')||url.startsWith('https://polyhaven.com/')));
 const images=await fetcher.search({query:'wood & metal',kind:'sprite',includeRemote:true});
 assert.deepEqual(images.remotePacks.map(pack=>pack.sourceUrl),[phSource]);
 assert.ok(urls.includes('https://api.polyhaven.com/search?q=wood%20%26%20metal&t=textures'));
 urls.length=0;
 await fetcher.search({query:'font',kind:'font',includeRemote:true});
 await fetcher.search({query:'wood'});
 assert.deepEqual(urls,[]);
});

test('only official KayKit repositories can resolve to archives with scoped CC0 evidence',async t=>{
 const {root}=await fixture(t),urls=[],model=makeSimpleGlb(),file='pack/addons/Assets/gltf/armchair.glb';
 const load=license=>new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  urls.push(url);return response(zip([['pack/addons/Assets/LICENSE.txt',license],[file,model]]));
 }});
 await assert.rejects(load('CC BY-NC 4.0').fetchPackWithFallback({sourceUrl:kaySource,kind:'mesh'}),/E_ASSET_LICENSE_UNVERIFIED/);
 const fetcher=load(kayLicense),options={sourceUrl:kaySource,kind:'mesh',fileFilters:['armchair.glb']};
 const receipt=await fetcher.fetchPack(options),again=await fetcher.fetchPack(options);
 assert.equal(receipt.author,'Kay Lousberg');
 assert.equal(receipt.provider,'kaykit');
 assert.equal(receipt.files[0].licenseEntry,'pack/addons/Assets/LICENSE.txt');
 assert.equal(receipt.files[0].sourceHash,sha(model));
 assert.equal(again.files[0].masterSha256,receipt.files[0].masterSha256);
 assert.deepEqual(urls,[kayArchive,kayArchive]);
 const asset=await resolveCc0SourceItem(receipt.files[0].id,{remoteFetcher:fetcher});
 assert.equal(asset.master.sha256,receipt.files[0].masterSha256);
 assert.equal(asset.provenance.sourceHash,sha(model));
 assert.equal(asset.provenance.licenseEvidence,'archive:pack/addons/Assets/LICENSE.txt');
});

test('provider lookup is canonical and transfer endpoints cannot be supplied as pack URLs or followed across redirects',async t=>{
 const {root}=await fixture(t),urls=[];
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  urls.push(url);return response(null,{status:302,headers:{location:'https://kenney.nl/file.zip'}});
 }});
 for(const sourceUrl of [kaySource+'-Extra',kaySource+'?ref=mine',kaySource.replace('KayKit-Game-Assets','example'),kayArchive,phSource+'/file',phImage,'https://poly.pizza/m/cat','https://api.polyhaven.com/files/wood_table_001','https://polyhaven.com/llms.txt']){
  await assert.rejects(fetcher.fetchPack({sourceUrl}),/E_REMOTE_ASSET_ORIGIN/);
 }
 await assert.rejects(fetcher.fetchPack({sourceUrl:kaySource}),/E_REMOTE_ASSET_ORIGIN/);
 await assert.rejects(fetcher.fetchPack({sourceUrl:phSource}),/E_REMOTE_ASSET_ORIGIN/);
 assert.deepEqual(urls,[kayArchive,'https://polyhaven.com/llms.txt']);
});

function polyFixture(root,options){
 const urls=[];
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async (url,{headers})=>{
  urls.push(url);
  assert.match(headers['User-Agent'],/^Tora-CC0/);
  if(url==='https://polyhaven.com/llms.txt')return response(options.policy??grant);
  if(url.startsWith('https://api.polyhaven.com/info/'))return response(JSON.stringify({type:1,name:'Wood Table',authors:{'Artist One':'All'},...options.info}));
  if(url.startsWith('https://api.polyhaven.com/files/'))return response(JSON.stringify(options.files));
  if(options.media?.has(url))return response(options.media.get(url));
  throw Error('unexpected download');
 }});
 return {fetcher,urls};
}

test('Poly Haven texture verification binds the policy and author to the cached asset and staged source',async t=>{
 const {root}=await fixture(t),jpg=await readFile('assets/tora-vault/sprites/bg-play.jpg');
 const files={Diffuse:{'1k':{jpg:phEntry(phImage,jpg)}}},media=new Map([[phImage,jpg]]);
 const {fetcher,urls}=polyFixture(root,{files,media});
 const options={sourceUrl:phSource,kind:'sprite'},receipt=await fetcher.fetchPack(options),file=receipt.files[0];
 assert.equal(receipt.author,'Artist One');assert.equal(receipt.credit,'Powered by Poly Haven');
 assert.equal(file.name,'wood_table_001_diff_1k.jpg');assert.equal(file.sourceHash,sha(jpg));
 const asset=await resolveCc0SourceItem(file.id,{remoteFetcher:fetcher});
 assert.match(asset.provenance.licenseEvidence,/polyhaven\.com\/llms\.txt/);
 assert.equal(asset.provenance.sourceHash,sha(jpg));
 assert.equal((await fetcher.fetchPack(options)).archiveSha256,receipt.archiveSha256);
 assert.deepEqual(urls,['https://polyhaven.com/llms.txt','https://api.polyhaven.com/info/wood_table_001','https://api.polyhaven.com/files/wood_table_001',phImage]);
 const folder=resolve(root,receipt.cacheKey),evidence=JSON.parse(await readFile(resolve(folder,'page.html'),'utf8'));
 evidence.grant='CC BY-NC 4.0';const forged=JSON.stringify(evidence);
 await writeFile(resolve(folder,'page.html'),forged);
 await writeFile(resolve(folder,'receipt.json'),JSON.stringify({...receipt,pageSha256:sha(forged)}));
 assert.equal(await fetcher.getCachedFile(file.id),null);
});

test('Poly Haven model preparation bundles exactly the glTF and declared binary dependencies',async t=>{
 const {root}=await fixture(t),glb=makeSimpleGlb(),end=20+glb.readUInt32LE(12);
 const gltf=JSON.parse(glb.toString('utf8',20,end)),bin=glb.subarray(end+8);
 gltf.buffers[0].uri='wood_table_001.bin';
 const data=Buffer.from(JSON.stringify(gltf)),cdn='https://dl.polyhaven.org/file/ph-assets/Models/gltf/';
 const file=phEntry(cdn+'1k/wood_table_001/wood_table_001_1k.gltf',data),dep=phEntry(cdn+'8k/wood_table_001/wood_table_001.bin',bin);
 file.include={'wood_table_001.bin':dep};
 const files={gltf:{'1k':{gltf:file}}},media=new Map([[file.url,data],[dep.url,bin]]),info={type:2};
 const {fetcher}=polyFixture(root,{files,media,info});
 const receipt=await fetcher.fetchPack({sourceUrl:phSource,kind:'mesh'}),model=receipt.files[0];
 assert.equal(model.triangles,1);assert.equal(model.kind,'mesh');
 assert.deepEqual(model.dependencies.map(dep=>dep.sha256).sort(),[sha(data),sha(bin)].sort());
 assert.equal((await fetcher.getCachedFile(model.id)).master.sha256,model.masterSha256);
 file.include={'../wood_table_001.bin':dep};
 const bad=polyFixture(root,{files,media,info});
 await assert.rejects(bad.fetcher.fetchPack({sourceUrl:phSource,kind:'mesh',packId:'bad'}),/E_REMOTE_ASSET_ARCHIVE/);
 assert.ok(!bad.urls.some(url=>url.startsWith(cdn)));
});

test('Poly Haven rejects changed grants, mixed licenses, untrusted media, oversize files and checksum mismatches',async t=>{
 const {root}=await fixture(t),body=Buffer.from('texture'),media=new Map([[phImage,body]]);
 for(const [overrides,file,error] of [
  [{policy:'All rights reserved'},{},/E_ASSET_LICENSE_UNVERIFIED/],
  [{info:{license:'CC-BY'}},{},/E_ASSET_LICENSE_UNVERIFIED/],
  [{info:{authors:{}}},{},/E_ASSET_LICENSE_UNVERIFIED/],
  [{},{url:phImage.replace('dl.polyhaven.org','kenney.nl')},/E_REMOTE_ASSET_ORIGIN/],
  [{},{url:phImage.replace('/wood_table_001/','/other/')},/E_REMOTE_ASSET_ORIGIN/],
  [{},{size:13*1024*1024},/E_REMOTE_ASSET_SIZE/],
  [{},{md5:'a'.repeat(32)},/E_REMOTE_ASSET_ARCHIVE/],
 ]){
  const files={Diffuse:{'1k':{jpg:{...phEntry(phImage,body),...file}}}},fixture=polyFixture(root,{...overrides,files,media});
  await assert.rejects(fixture.fetcher.fetchPackWithFallback({sourceUrl:phSource}),error);
  if(!file.md5)assert.ok(!fixture.urls.some(url=>url.endsWith('.jpg')));
 }
});

test('default remote cache, search and failed downloads suppress legacy aliases without breaking existing IDs',async t=>{
 const {root,png}=await fixture(t),original=sha(png),sourceUrl='https://kenney.nl/alias.zip';
 const catalog={load:async()=>{},isLegacyDemo:file=>file.sourceHash===original,list:()=>[{legacyDemo:true,id:'sample'}]};
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,catalog,lookup:publicDns,fetchImpl:async url=>{
  if(url===sourceUrl)return response(zip([['License.txt','CC0 1.0'],['renamed.png',png]]));
  throw Error('offline');
 }});
 const receipt=await fetcher.fetchPack({sourceUrl});
 assert.ok(receipt.files[0].legacyDemo);assert.ok(receipt.advisory);
 assert.deepEqual(await fetcher.listCached(),[]);
 assert.deepEqual((await fetcher.search()).assets,[]);
 const optIn=await fetcher.search({excludeLegacyDemos:false});
 assert.equal(optIn.assets.length,2);assert.equal(optIn.cachedRemoteMatches[0].usageScope,'legacy-demo');
 assert.ok((await fetcher.getCachedFile(receipt.files[0].id)).file.legacyDemo);
 const options={sourceUrl:'https://kenney.nl/missing.zip'};
 const fallback=await fetcher.fetchPackWithFallback(options);
 assert.deepEqual(fallback.fallbackLocalMatches,[]);assert.match(fallback.advisory,/original/);
 const explicit=await fetcher.fetchPackWithFallback({...options,includeLegacyDemos:true});
 assert.equal(explicit.fallbackLocalMatches.length,2);assert.match(explicit.advisory,/samples/);
 await assert.rejects(fetcher.fetchPackWithFallback({...options,includeLegacyDemos:'false'}),/E_NATIVE_ARGUMENT/);
});

const pianoSource='https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/meta-piano';
const pianoRaw='https://raw.githubusercontent.com/facebookincubator/Meta-open-sound/main/systems/instruments/meta-piano/';
const c4='ogg/INSPiano_Vel02_C4_01.ogg',d4='ogg/INSPiano_Vel03_D4_01.ogg';

async function instrumentFixture(root,{license='CC0 1.0 Universal',declaration='CC0-1.0',corrupt}={}){
 const urls=[],files={
  'manifest.json':JSON.stringify({id:'meta-piano',name:'Meta Piano',category:'instruments',ogg_dir:'ogg',license:declaration,
   samples:[{file:'INSPiano_Vel02_C4_01.wav'},{file:'INSPiano_Vel03_D4_01.wav'}]}),
  LICENSE:license,[c4]:Buffer.from('test C4'),[d4]:Buffer.from('test D4'),
 };
 files.SHA256SUMS=Object.entries(files).map(([name,bytes])=>sha(bytes).slice(7)+'  '+name).join('\n');
 if(corrupt)files[corrupt]='changed';
 const fetcher=new RemoteCc0Fetcher({cacheRoot:root,lookup:publicDns,fetchImpl:async url=>{
  urls.push(url);
  return response(url.startsWith(pianoRaw)?files[url.slice(pianoRaw.length)]:'');
 }});
 // Keep this fixture independent of workstation audio encoders.
 const wav=await readFile('assets/free-audio/casual-warm/audio/tap.wav');
 fetcher.normalize=async()=>({mime:'audio/wav',bytes:wav});
 return {fetcher,urls};
}

test('Meta Open Sound restricts discovery and fetch to licensed instruments and verifies each original note',async t=>{
 const {root}=await fixture(t),{fetcher,urls}=await instrumentFixture(root);
 const {remotePacks}=await fetcher.search({query:'piano',kind:'audio',includeRemote:true});
 assert.deepEqual(remotePacks.map(item=>item.sourceUrl),[pianoSource]);assert.equal(remotePacks[0].kindHint,'audio');
 assert.ok(!urls.some(url=>url.includes('polyhaven')));
 const options={sourceUrl:pianoSource,kind:'audio',fileFilters:['Vel03_D4']},receipt=await fetcher.fetchPack(options);
 assert.equal(receipt.provider,'meta-open-sound');assert.equal(receipt.author,'Meta');
 assert.equal(receipt.files[0].sourceHash,sha('test D4'));assert.equal(receipt.files[0].path,d4);
 assert.equal(receipt.files[0].licenseEntry,'LICENSE');
 assert.ok(urls.includes(pianoRaw+d4));assert.ok(!urls.includes(pianoRaw+c4));
 const cached=await fetcher.getCachedFile(receipt.files[0].id);
 assert.equal(cached.receipt.archiveSha256,receipt.archiveSha256);
 assert.equal((await fetcher.fetchPack({sourceUrl:pianoSource})).files[0].path,c4);
 await assert.rejects(fetcher.fetchPack({sourceUrl:pianoSource.replace('systems/instruments/meta-piano','corpora/oculus-audio-pack')}),/E_REMOTE_ASSET_ORIGIN/);
 await assert.rejects(fetcher.fetchPack({sourceUrl:pianoRaw+c4}),/E_REMOTE_ASSET_ORIGIN/);
});

test('Meta instrument licenses and checksums fail closed before normalization',async t=>{
 const {root}=await fixture(t);
 for(const [options,error] of [
  [{license:'CC BY 4.0'},/E_ASSET_LICENSE_UNVERIFIED/],
  [{declaration:'CC-BY-4.0'},/E_ASSET_LICENSE_UNVERIFIED/],
  [{corrupt:'manifest.json'},/E_REMOTE_ASSET_ARCHIVE/],
  [{corrupt:'LICENSE'},/E_REMOTE_ASSET_ARCHIVE/],
  [{corrupt:c4},/E_REMOTE_ASSET_ARCHIVE/],
 ]){
  const {fetcher,urls}=await instrumentFixture(root,options);
  await assert.rejects(fetcher.fetchPackWithFallback({sourceUrl:pianoSource,kind:'audio'}),error);
  if(options.corrupt!==c4)assert.ok(!urls.some(url=>url.endsWith('.ogg')));
 }
});
