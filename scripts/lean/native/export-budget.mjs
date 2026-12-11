import {Buffer} from 'node:buffer';
import {references} from './document.mjs';

export function glbBudgetInfo(bytes) {
 const length=bytes.readUInt32LE(12);
 const json=JSON.parse(bytes.toString('utf8',20,20+length));
 const imageViews=new Set((json.images??[]).map(image=>image.bufferView));
 let geometryBytes=0,textureBytes=0,decodedTextureBytes=0;
 const binOffset=28+length;
 for(const [index,view] of (json.bufferViews??[]).entries()){
  if(!imageViews.has(index)){geometryBytes+=view.byteLength;continue;}
  textureBytes+=view.byteLength;
  const start=binOffset+(view.byteOffset??0);
  if(bytes.toString('ascii',start+1,start+4)==='PNG'){
   decodedTextureBytes+=4*bytes.readUInt32BE(start+16)*bytes.readUInt32BE(start+20);
  }else if(bytes.readUInt16BE(start)===0xffd8){
   const end=start+view.byteLength;
   for(let offset=start+2;offset+4<end;){
    if(bytes[offset++]!==255)break;
    while(offset<end&&bytes[offset]===255)offset++;
    const marker=bytes[offset++];
    if(marker===192||marker===193||marker===194){
     if(offset+7<=end)decodedTextureBytes+=4*bytes.readUInt16BE(offset+3)*bytes.readUInt16BE(offset+5);
     break;
    }
    if(marker===217||marker===218||offset+2>end)break;
    const size=bytes.readUInt16BE(offset);
    if(size<2)break;
    offset+=size;
   }
  }
 }
 const subNodes=[...new Set((json.nodes??[]).map(node=>node?.name).filter(name=>typeof name==='string'&&name.length>0))].sort();
 const animations=(json.animations??[]).map((anim,idx)=>typeof anim?.name==='string'&&anim.name.length>0?anim.name:`clip_${idx}`);
 const meshStats=meshIndex=>{
  const mesh=json.meshes?.[meshIndex];
  if(!mesh)return {triangles:0,drawCalls:0};
  let triangles=0,drawCalls=0;
  for(const prim of mesh.primitives??[]){
   drawCalls++;
   const mode=prim.mode??4;
   const count=prim.indices!==undefined?(json.accessors?.[prim.indices]?.count??0):(json.accessors?.[prim.attributes?.POSITION]?.count??0);
   if(mode===4)triangles+=Math.floor(count/3);
   else if(mode===5||mode===6)triangles+=Math.max(0,count-2);
  }
  return {triangles,drawCalls};
 };
 const meshNodes=(json.nodes??[]).filter(node=>Number.isInteger(node?.mesh));
 let triangles=0,drawCalls=0;
 if(meshNodes.length){
  for(const node of meshNodes){const s=meshStats(node.mesh);triangles+=s.triangles;drawCalls+=s.drawCalls;}
 }else{
  for(let i=0;i<(json.meshes??[]).length;i++){const s=meshStats(i);triangles+=s.triangles;drawCalls+=s.drawCalls;}
 }
 return {json,geometryBytes,textureBytes,decodedTextureBytes,subNodes,animations,triangles,drawCalls};
}

export function exportBudget(project,assets,runtime,networkTarget,htmlBytes,totalBytes) {
 const used=new Set(references([project.components,project.gameplay,project.events,project.eventBindings]));
 const perAsset=assets.map(asset=>{
  const row={id:asset.id,mime:asset.mime,rawBytes:asset.bytes,encodedBytes:asset.data?.length??0,unused:!used.has(asset.id)};
  if(asset.mime==='model/gltf-binary'&&asset.data){
   const {geometryBytes,textureBytes}=glbBudgetInfo(Buffer.from(asset.data,'base64'));
   Object.assign(row,{geometryBytes,textureBytes});
  }
  return row;
 });
 const rawFor=prefix=>perAsset.reduce((sum,row)=>sum+(row.mime.startsWith(prefix)?row.rawBytes:0),0);
 const encodedBytes=perAsset.reduce((sum,row)=>sum+row.encodedBytes,0);
 const runtimeJsBytes=Buffer.byteLength(runtime);
 const perDocument={...project,assets:assets.map(asset=>({...asset,...(asset.data!==undefined?{data:''}:{})}))};
 const projectJsonBytes=Buffer.byteLength(JSON.stringify(perDocument).replaceAll('<','\\u003c'));
 const base64OverheadBytes=perAsset.reduce((sum,row)=>sum+row.encodedBytes-row.rawBytes,0);
 return {runtimeJsBytes,projectJsonBytes,base64OverheadBytes,images2dBytes:rawFor('image/'),models3dBytes:rawFor('model/'),audioBytes:rawFor('audio/'),fontBytes:rawFor('font/'),htmlBytes,wrapperBytes:htmlBytes-encodedBytes-projectJsonBytes-runtimeJsBytes,totalBytes,targetLimitBytes:networkTarget.maxBytes,headroomBytes:networkTarget.maxBytes===null?null:networkTarget.maxBytes-totalBytes,perAsset};
}
