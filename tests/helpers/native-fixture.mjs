import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {importProjectFile} from '../../scripts/lean/native/local-bundle.mjs';

export async function fixtureBundle(name){return JSON.parse(await readFile(resolve('source/fixtures',name+'.tora.json'),'utf8'));}
export async function fixtureProject(name,id){
 const bundle=await fixtureBundle(name),project=globalThis.structuredClone(bundle.project);
 if(id)project.projectId=id;
 return {project,assets:project.assets.map(asset=>({...asset,data:bundle.assets[asset.hash]}))};
}
export async function importFixture(service,name,{copy=false}={}){
 const text=await readFile(resolve('source/fixtures',name+'.tora.json'),'utf8');
 return importProjectFile(service,text,{copy});
}
