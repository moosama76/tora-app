const string={type:'string'},integer={type:'integer'},boolean={type:'boolean'};
const choices=(...values)=>({type:'string',enum:values});
const mode=choices('auto','lossless','none');
export const pivotMode=choices('origin','center','bottom-center');

export const fetchCc0Properties={
 sourceUrl:string,packId:string,fileFilter:string,fileFilters:{type:'array',items:string},
 kind:choices('sprite','audio','mesh'),mode,maxTextureSide:integer,targetTriangles:integer,
 targetBytes:integer,targetHeightMeters:{type:'number'},pivotMode,upAxis:choices('auto','y','z'),
 preserveGeometry:boolean,preserveResolution:boolean,preserveNamedNodes:boolean,maxFiles:integer,includeLegacyDemos:boolean,
};

export const stageCc0Properties={
 sourceId:string,assetId:string,optimize:mode,preserveResolution:boolean,
 maxTextureSide:integer,targetTriangles:integer,preserveGeometry:boolean,
};
export const stageCc0ItemSchema={type:'object',properties:stageCc0Properties,required:['sourceId'],additionalProperties:false};

export function validStageCc0Item(item){
 return item&&typeof item==='object'&&!Array.isArray(item)&&typeof item.sourceId==='string'&&Object.entries(item).every(([key,value])=>{
  const property=stageCc0Properties[key];
  return Object.hasOwn(stageCc0Properties,key)&&(property.type==='integer'?Number.isInteger(value):typeof value===property.type)&&(!property.enum||property.enum.includes(value));
 });
}
