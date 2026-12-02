import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,URL} from 'node:url';
import process from 'node:process';
import {NativeAgentTools} from './agent-tools.mjs';
import {loadCatalog} from './catalog-cache.mjs';
import {composeNativeConcept} from './concept.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));

export async function createSortPuzzleConcept(){
 const catalog=await loadCatalog(),collection=catalog.audioCollections.find(item=>item.id==='casual-warm');
 if(!collection)throw Error('E_ASSET_POLICY_CATALOG');
 async function sourceAsset(id,fileId){
  const matches=file=>file.id===fileId||file.path===fileId;
  const source=catalog.sources.find(item=>item.files.some(matches)),file=source?.files.find(matches);
  if(!source||!file)throw Error('E_ASSET_POLICY_CATALOG');
  return {id,mime:file.mime,data:(await readFile(resolve(root,file.file))).toString('base64'),rights:`${source.author}, ${source.license}. ${source.sourceUrl}`,provenance:{origin:'third-party-free',sourceId:source.id,sourceFile:file.path,sourceHash:file.sha256,author:source.author,license:source.license,sourceUrl:source.sourceUrl,styleFamily:source.styleFamily}};
 }
 const visualPaths={carrot:'Tiles/tile_0008.png',corn:'Tiles/tile_0032.png',tomato:'Tiles/tile_0044.png',crate:'Tiles/tile_0047.png'};
 const visual=Object.fromEntries(await Promise.all(Object.entries(visualPaths).map(async([crop,id])=>[crop,await sourceAsset('sort-'+crop,id)])));
 const audio=Object.fromEntries(await Promise.all(['ambient','tap','match','reject','complete','loss'].map(async cue=>{
  const role=cue==='complete'?'win':cue;
  return [cue,await sourceAsset('sort-audio-'+cue,collection.cues[role])];
 })));
 const concept={
  format:'tora-creative-concept-2',id:'crop-sort',
  product:{
   name:'Crop Sort',storeUrl:'https://play.google.com/store/apps/details?id=com.playablelab.cropsort',
   gameplayTruth:'Drag each carrot, corn, and tomato into its matching crate before the harvest timer expires.',
   differentiator:'Every correct drag visibly fills a persistent crate and builds toward a complete three-crop harvest.',
  },
  audience:{segment:'Players who enjoy cozy farming and quick visual sorting puzzles.',motivation:'Turn three simple crop choices into a tidy, rewarding harvest with immediate progress.'},
  experience:{
   fantasy:'Finish a tiny farm harvest by putting every crop in its proper crate.',mechanic:'sort-puzzle',
   interactionRationale:'Dragging each crop to its matching picture and crate gives direct agency, clear feedback, and visible sorting progress.',
   instruction:'Drag to sort',goal:3,
   arc:[
    {phase:'first-seconds',seconds:2,description:'Three crops and three picture-marked crates make the goal immediately readable.'},
    {phase:'agency',seconds:6,description:'Sort the first crop with a snap, particles, and a warm confirmation cue.'},
    {phase:'escalation',seconds:12,description:'Fill the remaining crates before the harvest timer runs out.'},
    {phase:'payoff',seconds:2,description:'Celebrate the three completed crates and the finished harvest.'},
    {phase:'cta',seconds:3,description:'Continue the crop-sorting fantasy through the store action.'},
   ],
   ctaLabel:'HARVEST MORE',storeContinuity:'Continue sorting crops and completing farm harvests in the advertised product.',
  },
  hypothesis:{statement:'Readable crop matching and a crate that stays filled after every drag make three actions feel like a complete harvest.',risk:'An incorrect crate needs an immediate return, gentle rejection feedback, and a clear drag hint without blocking recovery.'},
  presentation:{title:'CROP SORT',subtitle:'Every crop has a home',rewardCopy:'CRATES FULL!',palette:{background:'#a8c98a',primary:'#3c2933',accent:'#ffe06b',text:'#3c2933'}},
  sort:{
   assets:[...Object.values(visual),...Object.values(audio)],
   crops:{carrot:visual.carrot.id,corn:visual.corn.id,tomato:visual.tomato.id},crate:visual.crate.id,
   audio:Object.fromEntries(Object.entries(audio).map(([cue,asset])=>[cue,asset.id])),
  },
 };
 const effects={
  'product.gameplayTruth':'sort-rule','product.differentiator':'world-transformation',
  'audience.motivation':'world-transformation','experience.fantasy':'world-transformation',
  'experience.interactionRationale':'sort-rule','hypothesis.statement':'world-transformation',
  'hypothesis.risk':'recovery','experience.storeContinuity':'continuity',
 };
 concept.requirements=Object.entries(effects).map(([source,effect])=>({source,effect,claim:source.split('.').reduce((value,key)=>value[key],concept)}));
 return concept;
}

async function main(){
 const output=resolve(process.argv[2]??'reports/crop-sort'),projectId=process.argv[3]??'crop-sort-v2';
 const concept=await createSortPuzzleConcept(),composition=composeNativeConcept(concept),tools=new NativeAgentTools();
 const created=await tools.run({command:'compose',id:projectId,concept});
 await mkdir(output,{recursive:true});
 await writeFile(resolve(output,'concept.json'),JSON.stringify(concept,null,2)+'\n');
 await tools.run({command:'export',id:projectId,output:resolve(output,'playable.html')});
 await tools.run({command:'export',id:projectId,format:'project',output:resolve(output,'editable-project.tora.json')});
 const standalone=await tools.service.export(projectId,{revisionId:created.expected.revisionId,target:'standalone-browser-draft'});
 await writeFile(resolve(output,'manifest.json'),JSON.stringify(standalone.manifest,null,2)+'\n');
 const unity=await tools.service.export(projectId,{revisionId:created.expected.revisionId,target:'unity-ads-ua-playable'});
 await writeFile(resolve(output,'index.html'),unity.html);
 await writeFile(resolve(output,'unity-manifest.json'),JSON.stringify(unity.manifest,null,2)+'\n');
 await writeFile(resolve(output,'composition.json'),JSON.stringify({...created,assetPolicy:composition.assetPolicy,assetPlan:'Kenney Tiny Farm carrot, corn, tomato, and tile_0047 crate sprites share one pixel-art style; Casual Warm supplies licensed ambient, interaction, reject, win, and loss cues.',destinationStatus:'Demonstration destination. Product ownership and store continuity require owner validation.'},null,2)+'\n');
 process.stdout.write(JSON.stringify({projectId,output,status:created.status})+'\n');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
