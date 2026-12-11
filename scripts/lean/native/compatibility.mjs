import {readFile} from 'node:fs/promises';
import ts from 'typescript';

export const nativeCompatibilityMetadata={name:'typescript',version:ts.version,target:'es5',module:'esnext',downlevelIteration:true,importHelpers:true};
export const native3dCompatibilityMetadata={...nativeCompatibilityMetadata,target:'es2020',downlevelIteration:false,importHelpers:false,transpile:false};

const TSLIB_NAMES=['__assign','__awaiter','__extends','__generator','__read','__rest','__spreadArray','__values'];
let cachedTslib=null;
function buildVirtualTslib(){
 if(cachedTslib)return cachedTslib;
 const probe=[
  'class Base{}',
  'class Sub extends Base{}',
  'const a={...{x:1}};',
  'const {x,...r}=a;',
  'const arr=[1,2];',
  'const [p,q]=arr;',
  'const c=[...arr,3];',
  'async function run(){for(const v of c)await v;return [Sub,x,r,p,q];}',
  'var __toraTslibEnd=run;',
 ].join('\n');
 const output=ts.transpileModule(probe,{
  fileName:'tora-tslib-probe.ts',
  compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext,downlevelIteration:true,removeComments:true},
 }).outputText;
 const cut=output.indexOf('var Base');
 if(cut<0)throw new Error('E_TSLIB_GENERATION');
 const helpers=output.slice(0,cut);
 for(const name of TSLIB_NAMES){
  if(!helpers.includes(`var ${name}`))throw new Error(`E_TSLIB_MISSING_${name}`);
 }
 cachedTslib=`${helpers}\nexport {${TSLIB_NAMES.join(',')}};\n`;
 return cachedTslib;
}

/** Lower binding patterns before esbuild's Safari 13 pass, including shared imports. */
export function nativeCompatibilityPlugin({includeReview=false,include3d=false}={}){
 return {
  name:'native-safari13-compatibility',
  setup(build){
   if(!include3d){
    build.onResolve({filter:/^tslib$/},()=>({path:'tslib',namespace:'tora-tslib'}));
    build.onLoad({filter:/^tslib$/,namespace:'tora-tslib'},()=>({contents:buildVirtualTslib(),loader:'js'}));
   }
   build.onLoad({filter:/\.[cm]?[jt]s$/},async({path})=>{
    if(/[\\/]node_modules[\\/]/.test(path))return undefined;
    let source=await readFile(path,'utf8');
    if(!includeReview&&/[\\/]native[\\/]runtime\.mjs$/.test(path)) {
     source=source.replace(/\/\* review:start \*\/[\s\S]*?\/\* review:end \*\//g,'');
    }
    if(!include3d&&/[\\/]native[\\/]runtime\.mjs$/.test(path)) {
     source=source.replace(/\/\* 3d:start \*\/[\s\S]*?\/\* 3d:end \*\//g,'');
    }
    if(include3d)return {contents:source,loader:/\.[cm]?ts$/.test(path)?'ts':'js'};
    const result=ts.transpileModule(source,{
     fileName:path,
     compilerOptions:{
      target:ts.ScriptTarget.ES5,
      module:ts.ModuleKind.ESNext,
      downlevelIteration:true,
      importHelpers:true,
      allowJs:true,
      removeComments:true,
     },
    });
    return {contents:result.outputText,loader:'js'};
   });
  },
 };
}
