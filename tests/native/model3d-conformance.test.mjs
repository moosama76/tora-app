import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Buffer} from 'node:buffer';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {deflateSync} from 'node:zlib';
import {Matrix3,Vector3} from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {parseGlb,cloneModelTemplate} from '../../scripts/lean/native/glb-loader.mjs';
import {requireNativeTool} from '../../scripts/lean/native/native-bin.mjs';

const run=promisify(execFile);

function crc32(buf){
 let c=0xffffffff;
 for(let i=0;i<buf.length;i++){
  c^=buf[i];
  for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&(-(c&1)));
 }
 return (c^0xffffffff)>>>0;
}

function pngChunk(type,data){
 const len=Buffer.alloc(4);len.writeUInt32BE(data.length,0);
 const tag=Buffer.from(type,'ascii');
 const crcBuf=Buffer.alloc(4);crcBuf.writeUInt32BE(crc32(Buffer.concat([tag,data])),0);
 return Buffer.concat([len,tag,data,crcBuf]);
}

function makeCheckerPng(width,height){
 const ihdr=Buffer.alloc(13);
 ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);
 ihdr[8]=8;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
 const stride=1+width*3;
 const raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++){
  const row=y*stride;raw[row]=0;
  for(let x=0;x<width;x++){
   const odd=((x>>3)^(y>>3))&1;
   raw[row+1+x*3]=odd?235:45;
   raw[row+1+x*3+1]=odd?140:175;
   raw[row+1+x*3+2]=odd?52:220;
  }
 }
 return Buffer.concat([
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
  pngChunk('IHDR',ihdr),
  pngChunk('IDAT',deflateSync(raw)),
  pngChunk('IEND',Buffer.alloc(0)),
 ]);
}

// Analytic ground truth: two named parts sharing one textured material, with non-axis-aligned unit normals
// so any 4-byte vertex stride/padding error corrupts decoded vertices and normals immediately.
const N_BASE=[0,0.6,0.8]; // 0^2 + 0.6^2 + 0.8^2 = 1.0
const N_BARREL=[-0.48,0.64,0.6]; // 0.2304 + 0.4096 + 0.36 = 1.0

const BASE_VERTS=[
 {p:[-1.25,0.0,-0.75],uv:[0.0,0.0],n:N_BASE},
 {p:[1.25,0.0,-0.75],uv:[1.0,0.0],n:N_BASE},
 {p:[1.25,1.2,0.75],uv:[1.0,1.0],n:N_BASE},
 {p:[-1.25,1.2,0.75],uv:[0.0,1.0],n:N_BASE},
];
const BARREL_VERTS=[
 {p:[-0.35,1.6,0.1],uv:[0.1,0.2],n:N_BARREL},
 {p:[0.35,1.6,0.1],uv:[0.9,0.2],n:N_BARREL},
 {p:[0.35,2.2,2.4],uv:[0.9,0.8],n:N_BARREL},
 {p:[-0.35,2.2,2.4],uv:[0.1,0.8],n:N_BARREL},
];

function buildAnalyticObj(){
 const lines=['mtllib kit.mtl','usemtl shared_alloy'];
 const emitPart=(name,verts,offset)=>{
  lines.push(`o ${name}`);
  for(const v of verts)lines.push(`v ${v.p[0]} ${v.p[1]} ${v.p[2]}`);
  for(const v of verts)lines.push(`vt ${v.uv[0]} ${v.uv[1]}`);
  lines.push(`vn ${verts[0].n[0]} ${verts[0].n[1]} ${verts[0].n[2]}`);
  const nIdx=offset/4+1;
  lines.push(`f ${offset+1}/${offset+1}/${nIdx} ${offset+2}/${offset+2}/${nIdx} ${offset+3}/${offset+3}/${nIdx}`);
  lines.push(`f ${offset+1}/${offset+1}/${nIdx} ${offset+3}/${offset+3}/${nIdx} ${offset+4}/${offset+4}/${nIdx}`);
 };
 emitPart('turret_base',BASE_VERTS,0);
 emitPart('turret_barrel',BARREL_VERTS,4);
 return lines.join('\n')+'\n';
}

function collectWorldVertices(root){
 root.updateMatrixWorld(true);
 const pts=[];
 const pos=new Vector3(),nrm=new Vector3(),normalMat=new Matrix3();
 root.traverse(obj=>{
  if(!obj.isMesh)return;
  const g=obj.geometry,pAttr=g.getAttribute('position'),nAttr=g.getAttribute('normal'),uvAttr=g.getAttribute('uv');
  normalMat.getNormalMatrix(obj.matrixWorld);
  for(let i=0;i<pAttr.count;i++){
   pos.fromBufferAttribute(pAttr,i).applyMatrix4(obj.matrixWorld);
   nrm.fromBufferAttribute(nAttr,i).applyMatrix3(normalMat).normalize();
   pts.push({
    p:[pos.x,pos.y,pos.z],
    n:[nrm.x,nrm.y,nrm.z],
    uv:uvAttr?[uvAttr.getX(i),uvAttr.getY(i)]:[0,0],
   });
  }
 });
 return pts;
}

function assertMatchesGroundTruth(decoded,expected,{posTol,normalDotMin,uvTol,label}){
 assert.equal(decoded.length,expected.length,`${label}: vertex count mismatch`);
 for(const exp of expected){
  const gltfUv=[exp.uv[0],1-exp.uv[1]];
  const match=decoded.find(v=>Math.hypot(v.p[0]-exp.p[0],v.p[1]-exp.p[1],v.p[2]-exp.p[2])<=posTol);
  assert.ok(match,`${label}: missing expected vertex ${JSON.stringify(exp.p)} in ${JSON.stringify(decoded.map(d=>d.p))}`);
  const dot=match.n[0]*exp.n[0]+match.n[1]*exp.n[1]+match.n[2]*exp.n[2];
  assert.ok(dot>=normalDotMin,`${label}: normal mismatch got=${JSON.stringify(match.n)} expected=${JSON.stringify(exp.n)} dot=${dot}`);
  const uvErr=Math.hypot(match.uv[0]-gltfUv[0],match.uv[1]-gltfUv[1]);
  assert.ok(uvErr<=uvTol,`${label}: uv mismatch got=${JSON.stringify(match.uv)} expected=${JSON.stringify(gltfUv)} err=${uvErr}`);
 }
}

async function parseWithStockThreeGltfLoader(glbBytes){
 const saved={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap,URL_create:globalThis.URL.createObjectURL,URL_revoke:globalThis.URL.revokeObjectURL};
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:16,height:16,close(){}});
 globalThis.URL.createObjectURL=()=>'blob:mock';
 globalThis.URL.revokeObjectURL=()=>{};
 try{
  const loader=new GLTFLoader();
  const ab=glbBytes.buffer.slice(glbBytes.byteOffset,glbBytes.byteOffset+glbBytes.byteLength);
  return await new Promise((resolveDone,reject)=>loader.parse(ab,'',resolveDone,reject));
 }finally{
  if(saved.self===undefined)delete globalThis.self;else globalThis.self=saved.self;
  if(saved.createImageBitmap===undefined)delete globalThis.createImageBitmap;else globalThis.createImageBitmap=saved.createImageBitmap;
  globalThis.URL.createObjectURL=saved.URL_create;
  globalThis.URL.revokeObjectURL=saved.URL_revoke;
 }
}

function parseWithToraLoader(glbBytes){
 const savedImage=globalThis.Image;
 globalThis.Image=class MockImage{
  set src(v){this._src=v;this.complete=true;this.naturalWidth=16;this.naturalHeight=16;this.onload?.();}
  get src(){return this._src;}
 };
 try{
  return parseGlb(new Uint8Array(glbBytes.buffer,glbBytes.byteOffset,glbBytes.byteLength));
 }finally{
  if(savedImage===undefined)delete globalThis.Image;else globalThis.Image=savedImage;
 }
}

test('emitted quantized GLB satisfies glTF 4-byte vertex alignment and matches analytic ground truth in BOTH stock Three.js GLTFLoader and Tora parseGlb',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-conform-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 await writeFile(resolve(root,'albedo.png'),makeCheckerPng(64,64));
 await writeFile(resolve(root,'kit.mtl'),'newmtl shared_alloy\nKd 1.0 1.0 1.0\nmap_Kd albedo.png\n');
 await writeFile(resolve(root,'kit.obj'),buildAnalyticObj());

 const tool=requireNativeTool('prep-3d');
 const {stdout}=await run(tool.command,[...tool.prefixArgs,root,'kit.obj','out',JSON.stringify({outputPrefix:'kit',emitLosslessMaster:true,preserveNamedNodes:true,maxTextureSide:64})]);
 const report=JSON.parse(stdout);
 assert.deepEqual(report.outputs[0].subNodes,['turret_base','turret_barrel']);

 const quantizedBytes=await readFile(resolve(root,'out',report.outputs[0].file));
 const masterBytes=await readFile(resolve(root,'out',report.master.file));

 // 1. Inspect raw binary GLB layout against Khronos glTF 2.0 + KHR_mesh_quantization §3.6.2.4 rules
 const jsonLen=quantizedBytes.readUInt32LE(12);
 const gltf=JSON.parse(quantizedBytes.toString('utf8',20,20+jsonLen));
 const bin=quantizedBytes.subarray(28+jsonLen);
 assert.ok(gltf.extensionsUsed.includes('KHR_mesh_quantization'));
 assert.ok(gltf.extensionsRequired.includes('KHR_mesh_quantization'));
 for(const mesh of gltf.meshes){
  for(const prim of mesh.primitives){
   const posAcc=gltf.accessors[prim.attributes.POSITION];
   const posView=gltf.bufferViews[posAcc.bufferView];
   assert.equal(posAcc.componentType,5122,'POSITION should be INT16');
   assert.equal(posAcc.type,'VEC3');
   assert.equal(posView.byteStride,8,'VEC3 INT16 MUST use 4-byte-aligned byteStride=8');
   assert.equal((posView.byteOffset??0)%4,0);
   let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
   for(let i=0;i<posAcc.count;i++){
    const off=(posView.byteOffset??0)+(posAcc.byteOffset??0)+i*posView.byteStride;
    const x=bin.readInt16LE(off),y=bin.readInt16LE(off+2),z=bin.readInt16LE(off+4);
    assert.equal(bin.readUInt16LE(off+6),0,'INT16 VEC3 padding bytes must be zeroed');
    minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
    maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
   }
   assert.deepEqual(posAcc.min,[minX,minY,minZ],'accessor.min must be exact raw INT16 bounds');
   assert.deepEqual(posAcc.max,[maxX,maxY,maxZ],'accessor.max must be exact raw INT16 bounds');

   const nrmAcc=gltf.accessors[prim.attributes.NORMAL];
   const nrmView=gltf.bufferViews[nrmAcc.bufferView];
   assert.equal(nrmAcc.componentType,5120,'NORMAL should be INT8');
   assert.equal(nrmAcc.normalized,true);
   assert.equal(nrmView.byteStride,4,'VEC3 INT8 MUST use 4-byte-aligned byteStride=4');
   assert.equal((nrmView.byteOffset??0)%4,0);
   for(let i=0;i<nrmAcc.count;i++){
    const off=(nrmView.byteOffset??0)+(nrmAcc.byteOffset??0)+i*nrmView.byteStride;
    assert.equal(bin[off+3],0,'INT8 VEC3 padding byte must be zeroed');
   }
  }
 }

 // 2. Independent decode via stock Three.js GLTFLoader — eliminates shared writer/reader circularity!
 const stockGltf=await parseWithStockThreeGltfLoader(quantizedBytes);
 const stockBase=stockGltf.scene.getObjectByName('turret_base');
 const stockBarrel=stockGltf.scene.getObjectByName('turret_barrel');
 assert.ok(stockBase&&stockBarrel,'stock GLTFLoader must find both named nodes');
 assertMatchesGroundTruth(collectWorldVertices(stockBase),BASE_VERTS,{posTol:2e-3,normalDotMin:0.998,uvTol:2e-3,label:'stock GLTFLoader turret_base'});
 assertMatchesGroundTruth(collectWorldVertices(stockBarrel),BARREL_VERTS,{posTol:2e-3,normalDotMin:0.998,uvTol:2e-3,label:'stock GLTFLoader turret_barrel'});

 // 3. Decode via Tora parseGlb + cloneModelTemplate(subNode) — must match ground truth & preserve shared material
 const toraTemplate=parseWithToraLoader(quantizedBytes);
 assert.equal(toraTemplate.imageStatus().textureErrors,0);
 assert.equal(toraTemplate.imageStatus().texturesPending,0);
 const toraBaseNode=toraTemplate.nodesByName.get('turret_base');
 const toraBarrelNode=toraTemplate.nodesByName.get('turret_barrel');
 assert.ok(toraBaseNode&&toraBarrelNode);
 assertMatchesGroundTruth(collectWorldVertices(toraBaseNode),BASE_VERTS,{posTol:2e-3,normalDotMin:0.998,uvTol:2e-3,label:'Tora parseGlb turret_base'});
 assertMatchesGroundTruth(collectWorldVertices(toraBarrelNode),BARREL_VERTS,{posTol:2e-3,normalDotMin:0.998,uvTol:2e-3,label:'Tora parseGlb turret_barrel'});

 // Verify shared material identity on template, and non-mutating subNode clone + tint isolation
 const firstMesh=obj=>{let found=null;obj.traverse(c=>{if(!found&&c.isMesh)found=c;});return found;};
 const matBase=firstMesh(toraBaseNode).material,matBarrel=firstMesh(toraBarrelNode).material;
 assert.equal(matBase,matBarrel,'both named parts must share the same material instance');

 const clonedBase=cloneModelTemplate(toraTemplate,{subNode:'turret_base'});
 const clonedBarrel=cloneModelTemplate(toraTemplate,{subNode:'turret_barrel',tintColor:'#ff8844'});
 assertMatchesGroundTruth(collectWorldVertices(clonedBase),BASE_VERTS,{posTol:2e-3,normalDotMin:0.998,uvTol:2e-3,label:'cloneModelTemplate(subNode=turret_base)'});
 assertMatchesGroundTruth(collectWorldVertices(clonedBarrel),BARREL_VERTS,{posTol:2e-3,normalDotMin:0.998,uvTol:2e-3,label:'cloneModelTemplate(subNode=turret_barrel)'});
 assert.notEqual(firstMesh(clonedBarrel).material,matBarrel,'tinted clone must not mutate shared template material');
 assert.equal(firstMesh(clonedBase).material,matBase,'untinted asset clone reuses shared template material');

 // 4. Lossless master GLB matches ground truth to float precision (< 1e-5)
 const stockMaster=await parseWithStockThreeGltfLoader(masterBytes);
 assertMatchesGroundTruth(collectWorldVertices(stockMaster.scene.getObjectByName('turret_base')),BASE_VERTS,{posTol:1e-5,normalDotMin:0.99999,uvTol:1e-5,label:'lossless master turret_base'});
 assertMatchesGroundTruth(collectWorldVertices(stockMaster.scene.getObjectByName('turret_barrel')),BARREL_VERTS,{posTol:1e-5,normalDotMin:0.99999,uvTol:1e-5,label:'lossless master turret_barrel'});
});
