import {Buffer} from 'node:buffer';
import {deflateSync} from 'node:zlib';

const crcTable=Array.from({length:256},(_,n)=>{let value=n;for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
export function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=crcTable[(crc^byte)&0xff]^(crc>>>8);return (crc^0xffffffff)>>>0;}
export function zip(entries){
 const locals=[],centrals=[];let offset=0;
 for(const [name,value] of entries){
  const path=Buffer.from(name),bytes=Buffer.from(value),crc=crc32(bytes),local=Buffer.alloc(30+path.length+bytes.length);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(path.length,26);path.copy(local,30);bytes.copy(local,30+path.length);locals.push(local);
  const central=Buffer.alloc(46+path.length);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt32LE(crc,16);central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(path.length,28);central.writeUInt32LE(offset,42);path.copy(central,46);centrals.push(central);offset+=local.length;
 }
 const central=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,central,end]);
}
function pngChunk(type,data){
 const length=Buffer.alloc(4);length.writeUInt32BE(data.length,0);const tag=Buffer.from(type,'ascii'),crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([tag,data])),0);return Buffer.concat([length,tag,data,crc]);
}
export function makePatternPng(width=64,height=64){
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
 const stride=1+width*3,raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++){
  const row=y*stride;
  for(let x=0;x<width;x++){
   const stripe=((x>>3)^(y>>3))&1,upper=y<height/2;
   raw[row+1+x*3]=upper?(stripe?245:220):(stripe?48:64);
   raw[row+1+x*3+1]=upper?(stripe?140:90):(stripe?155:195);
   raw[row+1+x*3+2]=upper?(stripe?42:32):(stripe?230:245);
  }
 }
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}
export function packGlb(gltf,binChunks){
 const pad4=buffer=>{const remainder=buffer.length%4;return remainder?Buffer.concat([buffer,Buffer.alloc(4-remainder)]):buffer;},bin=Buffer.concat(binChunks.map(pad4));
 gltf.buffers=[{byteLength:bin.length}];const rawJson=Buffer.from(JSON.stringify(gltf),'utf8'),jsonChunk=Buffer.concat([rawJson,Buffer.alloc((4-(rawJson.length%4))%4,0x20)]),total=20+jsonChunk.length+8+bin.length,header=Buffer.alloc(20);
 header.write('glTF',0,'ascii');header.writeUInt32LE(2,4);header.writeUInt32LE(total,8);header.writeUInt32LE(jsonChunk.length,12);header.write('JSON',16,'ascii');const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(bin.length,0);binHeader.write('BIN\0',4,'ascii');return Buffer.concat([header,jsonChunk,binHeader,bin]);
}
export function makeSimpleGlb(texture=null,{cameras=false}={}){
 const chunks=[],bufferViews=[];let offset=0;
 const push=value=>{const bytes=Buffer.isBuffer(value)?value:Buffer.from(value.buffer,value.byteOffset,value.byteLength),pad=(4-(bytes.length%4))%4;bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length});chunks.push(bytes);offset+=bytes.length+pad;return bufferViews.length-1;};
 const position=push(new Float32Array([0,0,0,1,0,0,0,1,0])),uv=push(new Float32Array([0,0,1,0,0,1])),indices=push(new Uint16Array([0,1,2])),image=texture?push(texture):null;
 bufferViews[position].byteStride=12;bufferViews[uv].byteStride=8;
 const gltf={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'panel',mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1},indices:2,...(texture?{material:0}:{})}]}],bufferViews,accessors:[{bufferView:position,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},{bufferView:uv,componentType:5126,count:3,type:'VEC2'},{bufferView:indices,componentType:5123,count:3,type:'SCALAR'}]};
 if(texture){gltf.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}];gltf.textures=[{source:0}];gltf.images=[{bufferView:image,mimeType:'image/png'}];}
 if(cameras){gltf.cameras=[{type:'perspective',perspective:{yfov:1,znear:.1}}];gltf.nodes[0].camera=0;}
 return packGlb(gltf,chunks);
}
export function makeRiggedArmGlb({detailedNames=false}={}){
 const positions=[],normals=[],uvs=[],joints=[],weights=[],indices=[];
 const addBox=(y0,y1,halfWidth,jointIndex,vBase)=>{
  const faces=[{n:[0,0,1],v:[[-halfWidth,y0,halfWidth],[halfWidth,y0,halfWidth],[halfWidth,y1,halfWidth],[-halfWidth,y1,halfWidth]]},{n:[0,0,-1],v:[[halfWidth,y0,-halfWidth],[-halfWidth,y0,-halfWidth],[-halfWidth,y1,-halfWidth],[halfWidth,y1,-halfWidth]]},{n:[1,0,0],v:[[halfWidth,y0,halfWidth],[halfWidth,y0,-halfWidth],[halfWidth,y1,-halfWidth],[halfWidth,y1,halfWidth]]},{n:[-1,0,0],v:[[-halfWidth,y0,-halfWidth],[-halfWidth,y0,halfWidth],[-halfWidth,y1,halfWidth],[-halfWidth,y1,-halfWidth]]},{n:[0,1,0],v:[[-halfWidth,y1,halfWidth],[halfWidth,y1,halfWidth],[halfWidth,y1,-halfWidth],[-halfWidth,y1,-halfWidth]]},{n:[0,-1,0],v:[[-halfWidth,y0,-halfWidth],[halfWidth,y0,-halfWidth],[halfWidth,y0,halfWidth],[-halfWidth,y0,halfWidth]]}],faceUvs=[[0,vBase],[1,vBase],[1,vBase+.5],[0,vBase+.5]];
  for(const face of faces){const base=positions.length/3;for(let i=0;i<4;i++){positions.push(...face.v[i]);normals.push(...face.n);uvs.push(...faceUvs[i]);joints.push(jointIndex,0,0,0);weights.push(1,0,0,0);}indices.push(base,base+1,base+2,base,base+2,base+3);}
 };
 addBox(0,1,.28,0,.5);addBox(1,2.2,.22,1,0);
 const quatZ=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)],idleTimes=new Float32Array([0,.1,.2,.3,.4,.5,.6]),idleRotations=new Float32Array(Array.from(idleTimes).flatMap(time=>quatZ(time/.6*.25))),swingTimes=new Float32Array([0,.2,.4]),swingRotations=new Float32Array([...quatZ(0),...quatZ(Math.PI/4),...quatZ(Math.PI/2)]),inverseBind=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1,1,0,0,0,0,1,0,0,0,0,1,0,0,-1,0,1]);
 const chunks=[],bufferViews=[];let byteOffset=0;
 const push=(value,stride)=>{const bytes=Buffer.isBuffer(value)?value:Buffer.from(value.buffer,value.byteOffset,value.byteLength),pad=(4-(bytes.length%4))%4;bufferViews.push({buffer:0,byteOffset,byteLength:bytes.length,...(stride?{byteStride:stride}:{})});chunks.push(bytes);byteOffset+=bytes.length+pad;return bufferViews.length-1;};
 const position=push(new Float32Array(positions),12),normal=push(new Float32Array(normals),12),uv=push(new Float32Array(uvs),8),joint=push(new Uint8Array(joints),4),weight=push(new Float32Array(weights),16),index=push(new Uint16Array(indices)),ibm=push(inverseBind),idleT=push(idleTimes),idleQ=push(idleRotations),swingT=push(swingTimes),swingQ=push(swingRotations),image=push(makePatternPng()),count=positions.length/3;
 const nodes=[
  {name:'arm_mesh',mesh:0,skin:0},{name:'bone_root',children:[2]},
  {name:'bone_upper',translation:[0,1,0]},{name:'rig_root',children:[0,1]},
 ];
 const clip=(name,input,output)=>({
  name,samplers:[{input,output,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:2,path:'rotation'}}],
 });
 const animations=[clip('idle',idleT,idleQ),clip('swing',swingT,swingQ)];
 if(detailedNames){
  for(let index=0;index<16;index++){
   nodes[3].children.push(nodes.length);
   nodes.push({name:`anchor_${index}_preserved_part_of_the_rigged_model_in_the_cached_archive`});
  }
  for(let index=0;index<4;index++){
   animations.push(clip(`gesture_${index}_named_pose_transition_for_the_rigged_model_in_the_cached_archive`,swingT,swingQ));
  }
 }
 return packGlb({asset:{version:'2.0'},scene:0,scenes:[{nodes:[3]}],nodes,skins:[{name:'arm_skin',joints:[1,2],skeleton:1,inverseBindMatrices:ibm}],meshes:[{name:'arm_geo',primitives:[{attributes:{POSITION:position,NORMAL:normal,TEXCOORD_0:uv,JOINTS_0:joint,WEIGHTS_0:weight},indices:index,material:0}]}],materials:[{name:'arm_mat',pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:.15,roughnessFactor:.55}}],textures:[{source:0}],images:[{bufferView:image,mimeType:'image/png'}],animations,bufferViews,accessors:[{bufferView:position,componentType:5126,count,type:'VEC3',min:[-.28,0,-.28],max:[.28,2.2,.28]},{bufferView:normal,componentType:5126,count,type:'VEC3'},{bufferView:uv,componentType:5126,count,type:'VEC2'},{bufferView:joint,componentType:5121,count,type:'VEC4'},{bufferView:weight,componentType:5126,count,type:'VEC4'},{bufferView:index,componentType:5123,count:indices.length,type:'SCALAR'},{bufferView:ibm,componentType:5126,count:2,type:'MAT4'},{bufferView:idleT,componentType:5126,count:idleTimes.length,type:'SCALAR',min:[0],max:[.6]},{bufferView:idleQ,componentType:5126,count:idleTimes.length,type:'VEC4'},{bufferView:swingT,componentType:5126,count:swingTimes.length,type:'SCALAR',min:[0],max:[.4]},{bufferView:swingQ,componentType:5126,count:swingTimes.length,type:'VEC4'}]},chunks);
}
export function makeObj({mtl='prop.mtl',material='prop',texture='prop.png'}={}){return {obj:`mtllib ${mtl}\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\no prop\nusemtl ${material}\nf 1/1 2/2 3/3\n`,mtl:`newmtl ${material}\nKd 1 1 1\nmap_Kd ${texture}\n`};}
