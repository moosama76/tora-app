import process from 'node:process';
import {spawnSync} from 'node:child_process';

const checks=[
 ['cargo',['build','--locked','-p','asset-pipeline','--example','inspect_native']],
 ['cargo',['build','--locked','-p','asset-pipeline','--example','optimize_native']],
 ['cargo',['build','--locked','-p','playable-cli']],
 ['cargo',['test','-p','asset-pipeline']],
 ['cargo',['test','-p','playable-cli']],
 ['node',['scripts/m2/generate-project-v21.mjs','--check']],
 ['node',['node_modules/typescript/bin/tsc','--project','packages/creative-project/tsconfig.json','--noEmit']],
 ['cargo',['test','-p','creative-project-schema','--lib']],
 ...[
  'agent-tools','asset-policy','build-cache','parallel-qa-and-budget','variants-and-localization','sort-puzzle-module',
  'review','quick-edit-and-import','demos-and-hosted-editor','project-index','project-bundle','local-bundle','document',
  'runtime','drag-drop-gestures','instance-targeting','canvas-physics2d-primitives','fps-joystick-3d','orbit-3d','ui-anchor-3d',
  'model3d-conformance','model3d-pipeline','model3d-runtime','model3d-phase2','physics-primitives',
  'path-economy-primitives','stability','harvest-browser','star-salvage-browser','mcp','compact-discovery',
  'batch-assets-and-edit','qa-cache-and-sheets','distribution-cli','mcp-cc0-and-prep','motion-filmstrip-qa',
  'outcome-qa-browser','asset-optimization','network-packages','native-unity','native-applovin',
  'native-vendor-networks','remote-cc0-fetcher','remote-cc0-3d','browser',
  'bundle-budget','custom-fonts','lane-runner-3d','merge-grid-and-sequences','runtime-custom-fonts','runtime-deferred-features',
 ].map(name=>['node',[`tests/native/${name}.test.mjs`]]),
];
for(const [command,args] of checks){
 const result=spawnSync(command,args,{stdio:'inherit'});
 if(result.status!==0)process.exit(result.status??1);
}
