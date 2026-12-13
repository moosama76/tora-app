import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';

const THREE_VERSION='0.186.1';
const RETAINED_SHADER_LIB=['basic','lambert','standard','depth','distance','shadow'];
const STUBBED_SHADER_LIB=['phong','toon','matcap','points','dashed','normal','sprite','background','backgroundCube','cube','equirect','physical'];
const SHADER_ROOTS=['meshbasic_vert','meshbasic_frag','meshlambert_vert','meshlambert_frag','meshphysical_vert','meshphysical_frag','depth_vert','depth_frag','distance_vert','distance_frag','shadow_vert','shadow_frag','tonemapping_pars_fragment','colorspace_pars_fragment'];
const PRUNED_FEATURE_CHUNKS=new Set([
 'transmission_pars_fragment','transmission_fragment',
 'iridescence_pars_fragment','iridescence_fragment',
 'clipping_planes_pars_vertex','clipping_planes_vertex','clipping_planes_pars_fragment','clipping_planes_fragment',
 'batching_pars_vertex','batching_vertex',
 'alphahash_pars_fragment','alphahash_fragment',
 'clearcoat_pars_fragment','clearcoat_normal_fragment_begin','clearcoat_normal_fragment_maps',
 'anisotropy_pars_fragment','anisotropy_fragment',
 'sheen_pars_fragment','sheen_fragment',
 'morphtarget_pars_vertex','morphtarget_vertex','morphnormal_vertex','morphcolor_vertex','morphinstance_vertex',
 'logdepthbuf_pars_vertex','logdepthbuf_vertex','logdepthbuf_pars_fragment','logdepthbuf_fragment',
 'bumpmap_pars_fragment','displacementmap_pars_vertex','displacementmap_vertex',
 'lightmap_pars_fragment','lightmap_fragment',
 'specularmap_pars_fragment','alphamap_pars_fragment','alphamap_fragment',
 'gradientmap_pars_fragment','dithering_pars_fragment','dithering_fragment',
]);

export const threePruneMetadata=Object.freeze({
 name:'three-prune',
 threeVersion:THREE_VERSION,
 retainedShaderLib:RETAINED_SHADER_LIB,
 stubbedShaderLib:STUBBED_SHADER_LIB,
 webXRStubbed:true,
 coreJsonSerializersPruned:true,
 clippingAndMorphsStubbed:true,
});

function fail(message){throw Error('E_THREE_PRUNE_ANCHOR: '+message);}
function escapeRegExp(value){return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function replaceOnce(source,pattern,replacement,label){
 const matches=[...source.matchAll(pattern)];
 if(matches.length!==1)fail(`${label} (${matches.length} matches)`);
 return source.replace(pattern,()=>replacement);
}
function uniqueIndex(source,anchor,label,fromIndex=0){
 const index=source.indexOf(anchor,fromIndex);
 if(index<0||source.indexOf(anchor,index+1)>=0)fail(label);
 return index;
}
function shaderDeclaration(source,identifier){
 const pattern=new RegExp(`^(const|var) ${escapeRegExp(identifier)} = (".*");$`,'gm');
 const matches=[...source.matchAll(pattern)];
 if(matches.length!==1)fail(`shader declaration ${identifier} (${matches.length} matches)`);
 return {pattern,kind:matches[0][1],literal:matches[0][2]};
}
function compactGlsl(source){
 return source.replace(/\/\*[\s\S]*?\*\//g,'').split('\n').map(line=>{
  const trimmed=line.replace(/\/\/.*$/,'').trim().replace(/[ \t]+/g,' ');
  if(!trimmed||trimmed.startsWith('#'))return trimmed;
  return trimmed.replace(/\s*([{}()[\];,=<>])\s*/g,'$1');
 }).filter(Boolean).join('\n');
}
function shaderChunks(source){
 const start=uniqueIndex(source,'const ShaderChunk = {','ShaderChunk start');
 const endAnchor='\n};\n\n// Uniforms library for shared webgl shaders';
 const end=source.indexOf(endAnchor,start);
 if(end<0)fail('ShaderChunk end');
 const block=source.slice(start,end+3),entries=new Map();
 for(const line of block.split('\n').slice(1,-1)){
  if(!line.trim())continue;
  const match=/^\t([A-Za-z0-9_]+): ([A-Za-z0-9_$]+),?$/.exec(line);
  if(!match)fail(`ShaderChunk entry ${JSON.stringify(line)}`);
  if(entries.has(match[1]))fail(`duplicate ShaderChunk entry ${match[1]}`);
  entries.set(match[1],match[2]);
 }
 return {block,entries};
}
function reachableChunks(source,entries){
 const reachable=new Set(),pending=[...SHADER_ROOTS];
 while(pending.length){
  const name=pending.pop();
  if(reachable.has(name)||PRUNED_FEATURE_CHUNKS.has(name))continue;
  const identifier=entries.get(name);
  if(!identifier)fail(`missing shader root or include ${name}`);
  reachable.add(name);
  const {literal}=shaderDeclaration(source,identifier);
  const glsl=JSON.parse(literal);
  for(const match of glsl.matchAll(/#include <([A-Za-z0-9_]+)>/g))pending.push(match[1]);
 }
 return reachable;
}

export function pruneThreeModule(source,{version=THREE_VERSION}={}){
 if(version!==THREE_VERSION)throw Error(`E_THREE_PRUNE_VERSION: expected ${THREE_VERSION}, received ${version}`);
 const inputBytes=Buffer.byteLength(source,'utf8');
 const {entries}=shaderChunks(source),reachable=reachableChunks(source,entries);

 const libStart=uniqueIndex(source,'const ShaderLib = {','ShaderLib start');
 const libEnd=source.indexOf('\n\nconst _rgb =',libStart);
 if(libEnd<0)fail('ShaderLib end');
 let shaderLib=source.slice(libStart,libEnd);
 for(const name of STUBBED_SHADER_LIB){
  if(name==='physical'){
   shaderLib=replaceOnce(shaderLib,/^ShaderLib\.physical = \{[\s\S]*?^\};$/gm,'ShaderLib.physical = ShaderLib.standard;','ShaderLib.physical');
  }else{
   shaderLib=replaceOnce(shaderLib,new RegExp(`^\\t${name}: \\{[\\s\\S]*?^\\t\\},$`,'gm'),`\t${name}: { uniforms: {}, vertexShader: '', fragmentShader: '' },`,`ShaderLib.${name}`);
  }
 }
 source=source.slice(0,libStart)+shaderLib+source.slice(libEnd);

 const retainedIdentifiers=new Set();
 for(const name of reachable)retainedIdentifiers.add(entries.get(name));
 for(const identifier of [...retainedIdentifiers].sort()){
  const {pattern,kind,literal}=shaderDeclaration(source,identifier);
  source=replaceOnce(source,pattern,`${kind} ${identifier} = ${JSON.stringify(compactGlsl(JSON.parse(literal)))};`,`retained shader ${identifier}`);
 }

 const {block,entries:updatedEntries}=shaderChunks(source);
 const prunedChunks=[...updatedEntries.keys()].filter(name=>!reachable.has(name)).sort();
 const prunedBlock=block.split('\n').map(line=>{
  const match=/^\t([A-Za-z0-9_]+): [A-Za-z0-9_$]+,?$/.exec(line);
  return match&&!reachable.has(match[1])?`\t${match[1]}: '',`:line;
 }).join('\n');
 source=replaceOnce(source,new RegExp(escapeRegExp(block),'g'),prunedBlock,'ShaderChunk block');

 const xrStub=`class WebXRManager extends EventDispatcher {\n\tconstructor() {\n\t\tsuper();\n\t\tthis.cameraAutoUpdate = true;\n\t\tthis.enabled = false;\n\t\tthis.isPresenting = false;\n\t}\n\tgetEnvironmentBlendMode() {}\n\thasDepthSensing() { return false; }\n\tsetAnimationLoop() {}\n\tdispose() {}\n}`;
 source=replaceOnce(source,/^class WebXRManager extends EventDispatcher \{[\s\S]*?^\}$/gm,xrStub,'WebXRManager');
 if(source.includes('XRWebGLBinding')||source.includes('new WebXRDepthSensing'))fail('WebXR implementation remains after stubbing');

 const clippingStub=`function WebGLClipping() {\n\tthis.uniform = { value: null, needsUpdate: false };\n\tthis.numPlanes = 0;\n\tthis.numIntersection = 0;\n\tthis.init = function () { return false; };\n\tthis.beginShadows = function () {};\n\tthis.endShadows = function () {};\n\tthis.setGlobalState = function () {};\n\tthis.setState = function () {};\n}`;
 source=replaceOnce(source,/^function WebGLClipping\( properties \) \{[\s\S]*?^\}$/gm,clippingStub,'WebGLClipping');

 const morphStub=`function WebGLMorphtargets() {\n\treturn { update: function () {} };\n}`;
 source=replaceOnce(source,/^function WebGLMorphtargets\( gl, capabilities, textures \) \{[\s\S]*?^\}$/gm,morphStub,'WebGLMorphtargets');

 const uboStub=`function WebGLUniformsGroups() {\n\treturn { bind: function () {}, update: function () {}, dispose: function () {} };\n}`;
 source=replaceOnce(source,/^function WebGLUniformsGroups\( gl, info, capabilities, state \) \{[\s\S]*?^\}$/gm,uboStub,'WebGLUniformsGroups');

 const bgStub=`function WebGLBackground( renderer, environments, state, objects, alpha, premultipliedAlpha ) {\n\tconst clearColor = new Color( 0x000000 );\n\tlet clearAlpha = alpha === true ? 0 : 1;\n\tfunction setClear( color, a ) {\n\t\tcolor.getRGB( _rgb, getUnlitUniformColorSpace( renderer ) );\n\t\tstate.buffers.color.setClear( _rgb.r, _rgb.g, _rgb.b, a, premultipliedAlpha );\n\t}\n\treturn {\n\t\tgetClearColor: function () { return clearColor; },\n\t\tsetClearColor: function ( color, a = 1 ) { clearColor.set( color ); clearAlpha = a; setClear( clearColor, clearAlpha ); },\n\t\tgetClearAlpha: function () { return clearAlpha; },\n\t\tsetClearAlpha: function ( a ) { clearAlpha = a; setClear( clearColor, clearAlpha ); },\n\t\trender: function ( scene ) {\n\t\t\tlet forceClear = false;\n\t\t\tconst background = scene.isScene === true ? scene.background : null;\n\t\t\tif ( background === null ) { setClear( clearColor, clearAlpha ); }\n\t\t\telse if ( background && background.isColor ) { setClear( background, 1 ); forceClear = true; }\n\t\t\tif ( renderer.autoClear || forceClear ) {\n\t\t\t\tstate.buffers.depth.setTest( true ); state.buffers.depth.setMask( true ); state.buffers.color.setMask( true );\n\t\t\t\trenderer.clear( renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil );\n\t\t\t}\n\t\t},\n\t\taddToRenderList: function () {},\n\t\tdispose: function () {}\n\t};\n}`;
 source=replaceOnce(source,/^function WebGLBackground\( renderer, environments, state, objects, alpha, premultipliedAlpha \) \{[\s\S]*?^\}$/gm,bgStub,'WebGLBackground');

 return {contents:source,metadata:{
  ...threePruneMetadata,
  reachableChunks:[...reachable].sort(),
  prunedChunks,
  inputBytes,
  outputBytes:Buffer.byteLength(source,'utf8'),
 }};
}

// Tora loads GLB and saves declarative projects. It never imports or exports
// Three scene JSON. Keeping Object3D and Material serialization also retains
// their texture conversion and scene export dependencies in every playable.
export function pruneThreeCore(source){
 const digest=createHash('sha256').update(source).digest('hex');
 if(digest!=='9edde002b066a9a05676a6127f67735b62baf399bdea529f2f7e31657da769e6')fail('three.core.js source mismatch');
 const serializers=/^\t(?:static )?(?:toJSON|fromJSON)\([^\n]*\) \{\n[\s\S]*?^\t\}$/gm;
 if(source.match(serializers)?.length!==91)fail('three.core.js serialization methods');
 return source.replace(serializers,'');
}

export function threePrunePlugin({onMetadata}={}){
 return {
  name:'three-0.186.1-prune',
  setup(build){
   build.onLoad({filter:/[\\/]node_modules[\\/]three[\\/]build[\\/]three\.core\.js$/},async({path})=>({
    contents:pruneThreeCore(await readFile(path,'utf8')),loader:'js',
   }));
   build.onLoad({filter:/[\\/]node_modules[\\/]three[\\/]build[\\/]three\.module\.js$/},async({path})=>{
    const packageJson=JSON.parse(await readFile(resolve(dirname(path),'../package.json'),'utf8'));
    if(packageJson.name!=='three'||packageJson.version!==THREE_VERSION)throw Error(`E_THREE_PRUNE_VERSION: expected three@${THREE_VERSION}`);
    const result=pruneThreeModule(await readFile(path,'utf8'),{version:packageJson.version});
    onMetadata?.(result.metadata);
    return {contents:result.contents,loader:'js'};
   });
  },
 };
}
