import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {runtime3dBundle,runtimeBundle,reviewRuntimeBundle} from '../../scripts/lean/native/compiler.mjs';
import {pruneThreeCore,pruneThreeModule,threePruneMetadata,threePrunePlugin} from '../../scripts/lean/native/three-prune-plugin.mjs';

const trusted=name=>resolve('crates/packer/trusted',name);
const readJson=async name=>JSON.parse(await readFile(trusted(name),'utf8'));

test('native 3D trusted bundle stays within 760000 bytes and exports pruning metadata',async()=>{
 const [script,reviewScript,meta,reviewMeta,nativeMeta]=await Promise.all([
  readFile(trusted('native-3d.js'),'utf8'),
  readFile(trusted('review-runtime.js'),'utf8'),
  readJson('native-3d-meta.json'),
  readJson('review-runtime-meta.json'),
  readJson('native-meta.json'),
 ]);
 assert.ok(Buffer.byteLength(script)<=760000,`native-3d.js is ${Buffer.byteLength(script)} bytes`);
 assert.equal(meta.javascriptBytes,Buffer.byteLength(script));
 assert.equal(reviewMeta.javascriptBytes,Buffer.byteLength(reviewScript));
 assert.equal(meta.threePrune.threeVersion,'0.186.1');
 assert.deepEqual(meta.threePrune,reviewMeta.threePrune);
 assert.equal(nativeMeta.threePrune,undefined);
 assert.equal(nativeMeta.preprocessor.target,'es5');
 assert.equal(meta.preprocessor.target,'es2020');
 assert.equal(meta.preprocessor.transpile,false);
 for(const bundle of [script,reviewScript])assert.doesNotMatch(bundle,/\beval\s*\(|\bnew\s+Function\b|\bblob\s*:|WebAssembly/);
});

test('pinned Three core strips only serialization methods and rejects source drift',async()=>{
 const source=await readFile(resolve('node_modules/three/build/three.core.js'),'utf8');
 const stripped=pruneThreeCore(source);
 assert.doesNotMatch(stripped,/^\t(?:static )?(?:toJSON|fromJSON)\(/m);
 for(const method of ['clone','copy','raycast','updateMatrixWorld','dispose']){
  const pattern=new RegExp('^\\t'+method+'\\(','gm');
  assert.ok(stripped.match(pattern)?.length);
  assert.equal(stripped.match(pattern).length,source.match(pattern).length);
 }
 assert.throws(()=>pruneThreeCore(source+' '),/E_THREE_PRUNE_ANCHOR/);
});

test('Three.js pruning is deterministic and preserves retained shader roots',async()=>{
 const source=await readFile(resolve('node_modules/three/build/three.module.js'),'utf8');
 const first=pruneThreeModule(source),second=pruneThreeModule(source);
 assert.equal(first.contents,second.contents);
 assert.deepEqual(first.metadata,second.metadata);
 assert.equal(first.metadata.name,threePruneMetadata.name);
 assert.ok(first.metadata.outputBytes<first.metadata.inputBytes);
 for(const name of ['meshbasic_vert','meshlambert_frag','meshphysical_vert','depth_frag','distance_vert','shadow_frag','tonemapping_pars_fragment','colorspace_pars_fragment']){
  assert.ok(first.metadata.reachableChunks.includes(name),name);
 }
 for(const name of ['meshphong_vert','meshtoon_frag','meshmatcap_vert','points_frag','linedashed_vert','meshnormal_frag','sprite_vert','background_frag','backgroundCube_vert','cube_frag','equirect_vert']){
  assert.ok(first.metadata.prunedChunks.includes(name),name);
  assert.ok(first.contents.includes(`\t${name}: '',`),name);
 }
 assert.ok(first.contents.includes('ShaderLib.physical = ShaderLib.standard;'));
 assert.ok(!first.contents.includes('XRWebGLBinding'));
 assert.ok(!first.contents.includes('new WebXRDepthSensing'));
});

test('Three.js pruning fails closed on version and structural anchor mismatches',async()=>{
 const source=await readFile(resolve('node_modules/three/build/three.module.js'),'utf8');
 assert.throws(()=>pruneThreeModule(source,{version:'0.186.0'}),/E_THREE_PRUNE_VERSION/);
 assert.throws(()=>pruneThreeModule(source.replace('const ShaderChunk = {','const ShaderChunkRemoved = {')),/E_THREE_PRUNE_ANCHOR/);
 assert.throws(()=>pruneThreeModule(source.replace("\talphahash_fragment: alphahash_fragment,","\talphahash_fragment,")),/E_THREE_PRUNE_ANCHOR/);
 assert.throws(()=>pruneThreeModule(source.replace('class WebXRManager extends EventDispatcher','class WebXRManagerChanged extends EventDispatcher')),/E_THREE_PRUNE_ANCHOR/);
});

test('live native compilation exactly matches all trusted runtime bundles',async()=>{
 const [native2d,native3d,review,trusted2d,trusted3d,trustedReview]=await Promise.all([
  runtimeBundle(),runtime3dBundle(),reviewRuntimeBundle(),
  readFile(trusted('native.js'),'utf8'),readFile(trusted('native-3d.js'),'utf8'),readFile(trusted('review-runtime.js'),'utf8'),
 ]);
 assert.equal(native2d,trusted2d);
 assert.equal(native3d,trusted3d);
 assert.equal(review,trustedReview);
});


test('pruned Three.js renders retained materials with real WebGL2 lighting and shadows',async()=>{
 const result=await build({
  absWorkingDir:resolve('.'),
  stdin:{contents:`
   import {ACESFilmicToneMapping,BoxGeometry,Color,DirectionalLight,HemisphereLight,Mesh,MeshBasicMaterial,MeshLambertMaterial,MeshStandardMaterial,PCFSoftShadowMap,PerspectiveCamera,PlaneGeometry,Scene,WebGLRenderer} from 'three';
   const renderer=new WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true});
   renderer.setSize(100,100,false);renderer.shadowMap.enabled=true;renderer.shadowMap.type=PCFSoftShadowMap;renderer.toneMapping=ACESFilmicToneMapping;
   const scene=new Scene();scene.background=new Color('#203040');
   const camera=new PerspectiveCamera(45,1,.1,100);camera.position.set(0,1,5);camera.lookAt(0,0,0);
   const center=new Mesh(new BoxGeometry(1.3,1.3,1.3),new MeshStandardMaterial({color:'#dd8844',roughness:.35,metalness:.2}));center.castShadow=true;scene.add(center);
   const left=new Mesh(new BoxGeometry(.7,.7,.7),new MeshLambertMaterial({color:'#44aa66'}));left.position.x=-1.4;left.castShadow=true;scene.add(left);
   const right=new Mesh(new BoxGeometry(.7,.7,.7),new MeshBasicMaterial({color:'#4488cc'}));right.position.x=1.4;scene.add(right);
   const ground=new Mesh(new PlaneGeometry(20,20),new MeshLambertMaterial({color:'#667788'}));ground.rotation.x=-Math.PI/2;ground.position.y=-1;ground.receiveShadow=true;scene.add(ground);
   scene.add(new HemisphereLight('#ffffff','#303040',1.5));
   const sun=new DirectionalLight('#ffffff',3);sun.position.set(2,4,3);sun.castShadow=true;scene.add(sun);
   renderer.render(scene,camera);
   const gl=renderer.getContext(),pixel=new Uint8Array(4);gl.readPixels(50,50,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
   globalThis.smokeResult={calls:renderer.info.render.calls,programs:renderer.info.programs.length,glError:gl.getError(),pixel:[...pixel]};
  `,resolveDir:resolve('.'),loader:'js',sourcefile:'three-smoke.mjs'},
  bundle:true,platform:'browser',target:'es2020',format:'iife',minify:true,write:false,
  plugins:[threePrunePlugin()],
 });
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.stack));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.setContent('<canvas width="100" height="100"></canvas><script>'+result.outputFiles[0].text+'</script>');
  const smoke=await page.evaluate(()=>globalThis.smokeResult);
  assert.deepEqual(errors,[]);
  assert.ok(smoke.calls>=4,JSON.stringify(smoke));
  assert.ok(smoke.programs>=3,JSON.stringify(smoke));
  assert.equal(smoke.glError,0);
  assert.notDeepEqual(smoke.pixel.slice(0,3),[32,48,64]);
 }finally{await browser.close();}
});
