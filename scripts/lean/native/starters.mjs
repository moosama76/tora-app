import {resolve} from 'node:path';
import {lstat,mkdir,writeFile} from 'node:fs/promises';
import {registerSourceBytes} from './assets.mjs';
import {catalogAssetId,inspectMedia} from './asset-catalog.mjs';
import {assertSingleVisualStyleFamily, compactAssetProvenance, resolveCc0SourceItem} from './cc0-staging.mjs';
import {hash} from './compiler.mjs';
import {applyOperations, check, emptyProject} from './document.mjs';
import {exportProjectFile} from './local-bundle.mjs';

const gameplay = 'scene.play';
const win = 'scene.win';
const timeout = 'scene.timeout';
const steps = 'starter.steps';
const dropFrame = 'starter.drop-frame';
const layers = ['patty', 'cheese', 'salad', 'tomato', 'bun-top'];
const cars = ['blue', 'red', 'yellow', 'green'];
const carSources = Object.fromEntries(cars.map(color => [
  color, `assets/kenney-racing/source/racing-pack/extracted/PNG/Cars/car_${color}_1.png`,
]));
const target3dSources = {
  target1: 'Models/GLB format/burger.glb',
  target2: 'Models/GLB format/frying-pan.glb',
  target3: 'Models/GLB format/pot.glb',
  target4: 'Models/GLB format/plate.glb',
};
const farmSources = {
  crate: 'Tiles/tile_0047.png',
  carrot: 'Tiles/tile_0008.png',
  corn: 'Tiles/tile_0032.png',
  tomato: 'Tiles/tile_0044.png',
  eggplant: 'Tiles/tile_0020.png',
  pumpkin: 'Tiles/tile_0055.png',
};
const sortCrops = ['carrot', 'corn', 'tomato'];
const matchCrops = ['carrot', 'corn', 'tomato', 'eggplant', 'pumpkin'];

const definitions = {
  'stack-and-serve': {
    ui: {input:'Ingredient drop button',outcomes:'Perforated order ticket',cta:'Flat ticket button'},
    name: 'Stack & Serve',
    genre: '3D Cooking',
    tagline: 'Stack five 3D burger ingredients to complete an order with a celebratory end card.',
    mechanic: 'Stack five 3D ingredients to finish an order.',
    palette: {background: '#382322', surface: '#fff2d7', ink: '#321b1a', accent: '#ffc15e'},
    winTitle: 'Order up!',
    timeoutTitle: 'So close',
    art: Object.fromEntries(['burger', 'plate', 'frying-pan', 'pot'].map(model => [model, `Models/GLB format/${model}.glb`])),
    artPack: 'kenney-food-kit',
    artMime: 'model/gltf-binary',
    audio: {music: 'arcade-pop/ambient.wav', step: 'arcade-pop/reward.wav', win: 'arcade-pop/win.wav', loss: 'arcade-pop/loss.wav'},
  },
  'tap-targets': {
    ui: {input:'Pit boxes',outcomes:'Finish track and waiting bay',cta:'Flat track button'},
    name: 'Pit Stop Dash',
    genre: '2D Racing',
    tagline: 'Tap cars arriving in pit boxes with crisp arcade feedback and a Store CTA.',
    mechanic: 'Tap each car as it arrives at a pit box to finish the round.',
    palette: {background: '#132635', surface: '#dbeaf2', ink: '#10232c', accent: '#ffc750'},
    winTitle: 'Grid ready!',
    timeoutTitle: 'Race awaits',
    art: carSources,
    artPack: 'kenney-racing-pack',
    artMime: 'image/',
    audio: {music: 'arcade-pop/ambient.wav', step: 'arcade-pop/reward.wav', win: 'audio/victory.wav', loss: 'arcade-pop/loss.wav'},
  },
  'tap-targets-3d': {
    ui: {input:'Projected dish rings',outcomes:'Served or waiting counter',cta:'Rounded flat button'},
    name: 'Bistro Rush',
    genre: '3D Tap & Collect',
    tagline: 'Tap four 3D dishes directly on the counter using projected 3D touch rings across portrait and landscape.',
    mechanic: 'Tap all four 3D kitchen items on the counter to finish service.',
    palette: {background: '#17323a', surface: '#fff5e1', ink: '#1f1a17', accent: '#ffb84d'},
    winTitle: 'Table served!',
    timeoutTitle: 'Orders waiting',
    art: target3dSources,
    artPack: 'kenney-food-kit',
    artMime: 'model/gltf-binary',
    audio: {music: 'arcade-pop/ambient.wav', step: 'arcade-pop/reward.wav', win: 'casual-warm/win.wav', loss: 'arcade-pop/loss.wav'},
  },
  'drag-sort': {
    ui: {input:'Pixel stalls',outcomes:'Crate shelf',cta:'Pixel button'},
    name: 'Crate Sort',
    genre: '2D Drag & Drop',
    tagline: 'Sort tiny-farm produce crates into matching stalls with snapping, pixel bursts, and a stacked harvest payoff.',
    mechanic: 'Drag three produce crates into their matching stalls.',
    palette: {background: '#233b2b', surface: '#fff0bd', ink: '#2c2530', accent: '#f6c453'},
    winTitle: 'Crates sorted!',
    timeoutTitle: 'Still sorting',
    art: Object.fromEntries(['crate', ...sortCrops].map(role => [role, farmSources[role]])),
    artPack: 'kenney-tiny-farm',
    artMime: 'image/',
    audio: {music: 'arcade-pop/ambient.wav', step: 'arcade-pop/reward.wav', win: 'audio/victory.wav', loss: 'arcade-pop/loss.wav'},
  },
  'match-three': {
    ui: {input:'Pixel tile grid',outcomes:'Harvest display',cta:'Pixel button'},
    name: 'Harvest Match',
    genre: '2D Match-3',
    tagline: 'Swap crisp pixel crops, trigger cascading harvest bursts, and fill the produce crate before time runs out.',
    mechanic: 'Complete three match-three moves with escalating audiovisual rewards.',
    palette: {background: '#263b35', surface: '#fff0bd', ink: '#332539', accent: '#f2b84b'},
    winTitle: 'Harvest home!',
    timeoutTitle: 'Crops waiting',
    art: Object.fromEntries(['crate', ...matchCrops].map(role => [role, farmSources[role]])),
    artPack: 'kenney-tiny-farm',
    artMime: 'image/',
    audio: {music: 'arcade-pop/ambient.wav', step: 'arcade-pop/reward.wav', win: 'audio/victory.wav', loss: 'arcade-pop/loss.wav'},
  },
  'lane-rush-3d': {
    ui: {input:'Lane gate labels and crowd counter',outcomes:'Finish gantry',cta:'Shiny button'},
    name: 'Squad Gate 3D',
    genre: '3D Crowd Runner',
    tagline: 'Steer a toy snack squad through arithmetic gates and reach the finish with twenty runners.',
    mechanic: 'Drag across three lanes, choose squad gates, and finish with at least twenty runners.',
    palette: {background: '#17323a', surface: '#fff5e1', ink: '#1f1a17', accent: '#ffb84d'},
    winTitle: 'Squad assembled!',
    timeoutTitle: 'Regroup now',
    art: {runner: 'Models/GLB format/burger.glb'},
    artPack: 'kenney-food-kit',
    artMime: 'model/gltf-binary',
    audio: {music: 'arcade-pop/ambient.wav', step: 'arcade-pop/reward.wav', win: 'casual-warm/win.wav', loss: 'arcade-pop/loss.wav'},
  },
};

const starterNames = Object.keys(definitions);
const strings = keys => ({
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries(keys.map(key => [key, {type: 'string'}])),
});
export const starterInputProperties = {
  ...strings(['id','name','androidUrl','ctaLabel','winTitle','timeoutTitle']).properties,
  starter: {type: 'string', enum: starterNames},
  deliver: {type:'boolean',description:'Save a browser draft, editable bundle, and packaged-playback QA to a new folder in this workspace.'},
  includeLegacyDemos: {type:'boolean',description:'Keep omitted demo art and audio roles when supplying partial source overrides.'},
  durationSeconds: {type: 'integer', minimum: 10, maximum: 60},
  winHoldSeconds: {type: 'number', minimum: 0.25, maximum: 3},
  palette: strings(['background','surface','ink','accent']),
  art: strings([...new Set(Object.values(definitions).flatMap(definition=>Object.keys(definition.art)))]),
  audio: strings(['music','step','win','loss']),
};

function starterRoles(starter,overrides={}){
  const definition=definitions[starter];
  const roles={ui:{source:starter,hud:'Progress pips',...definition.ui},art:{},audio:{}};
  for(const kind of ['art','audio'])for(const [role,sourceFile] of Object.entries(definition[kind])){
    const requested=overrides[kind]?.[role];
    const pack=kind==='art'?definition.artPack:role==='music'?'3xblast-pop-punk-chiptune':'kenney-music-jingles';
    roles[kind][role]=requested===undefined
      ? {sourceId:catalogAssetId(pack,sourceFile),sourceFile,inherited:true}
      : {sourceId:requested,inherited:false};
  }
  return roles;
}

export function listStarters(){
  return {
    guidance:'These are editable examples. Start a new theme with tora_create. Adapt the objective, HUD, endings, music and cues together.',
    starters: Object.entries(definitions).map(([id, definition]) => ({
      id, name: definition.name, mechanic: definition.mechanic,
      genre: definition.genre, tagline: definition.tagline,
      visualPack: definition.artPack, artRoles: Object.keys(definition.art),roles:starterRoles(id),
    })),
    defaults: {durationSeconds: 25, winHoldSeconds: 0.9, ctaLabel: 'Play now'},
    outputs: 'Use deliver:true for a browser draft, editable bundle, and packaged-playback evidence in a new folder.',
  };
}

function contrast(a,b){
  const luminance = color=>{
    const channels = color.slice(1).match(/../g).map(hex=>parseInt(hex,16)/255);
    const [red,green,blue] = channels.map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4);
    return .2126*red+.7152*green+.0722*blue;
  };
  const colors = [luminance(a),luminance(b)];
  return (Math.max(...colors)+.05)/(Math.min(...colors)+.05);
}

function settings(input){
  check(Object.hasOwn(definitions, input.starter), 'E_STARTER_KIND');
  const definition = definitions[input.starter];
  const {durationSeconds=25, winHoldSeconds=0.9, ctaLabel='Play now',
    winTitle=definition.winTitle, timeoutTitle=definition.timeoutTitle} = input;
  for(const label of [ctaLabel, winTitle, timeoutTitle]){
    check(typeof label === 'string' && label.trim().length && label.length <= 24 && label.trim().split(/\s+/).length <= 3,
      'E_STARTER_COPY');
  }
  check(Number.isInteger(durationSeconds) && durationSeconds >= 10 && durationSeconds <= 60, 'E_STARTER_TIMING');
  check(Number.isFinite(winHoldSeconds) && winHoldSeconds >= 0.25 && winHoldSeconds <= 3, 'E_STARTER_TIMING');
  const palette = {...definition.palette, ...input.palette};
  check(Object.values(palette).every(color => /^#[0-9a-f]{6}$/i.test(color)), 'E_STARTER_PALETTE');
  for(const [foreground,background] of [['surface','background'],['ink','accent']]){
    check(contrast(palette[foreground],palette[background])>=4.5,'E_STARTER_CONTRAST',
      {foreground,background,minimumRatio:4.5});
  }
  for(const kind of ['art','audio']){
    const selected=input[kind];
    check(selected===undefined||selected&&typeof selected==='object'&&!Array.isArray(selected)&&
      Object.entries(selected).every(([role,id])=>Object.hasOwn(definition[kind],role)&&typeof id==='string'&&id.length>0),
      kind==='art'?'E_STARTER_ART_ROLE':'E_STARTER_AUDIO_ROLE');
  }
  check(input.includeLegacyDemos===undefined||typeof input.includeLegacyDemos==='boolean','E_NATIVE_ARGUMENT');
  return {definition, palette, durationSeconds, winHoldSeconds, ctaLabel, winTitle, timeoutTitle};
}

function builder(){
  const operations = [];
  const append = operation => operations.push(operation);
  const component = (id, sceneId, kind, x, y, width, height, parameters={}, options={}) =>
    append({kind:'createComponent',component:{
      id, sceneId, contract:`native.${kind}.v1`, transform:[1,0,0,1,x,y],
      parameters:{width,height,...parameters}, ...options,
    }});
  const behavior = (id, componentId, kind, parameters) =>
    append({kind:'putBehavior',behavior:{id,componentId,kind,parameters}});
  const bind = (id, event, actions, condition) =>
    append({kind:'putBinding',binding:{id,event,actions,...(condition?{condition}:{})}});
  const landscape = (componentId,x,y,scaleX=1,scaleY=scaleX) =>
    behavior(componentId+'.layout',componentId,'responsive-layout',{x,y,scaleX,scaleY});
  const placed = (id,scene,x,y,w,h,alternate,order=0) => {
    const groupId = id+'.placement';
    component(groupId,scene,'group',x,y,w,h,{}, {order});
    landscape(groupId,...alternate);
    return groupId;
  };
  const label = (id,scene,x,y,w,h,text,fontSize,color,parentId) =>
    component(id,scene,'text',x,y,w,h,{text,fontSize,color,fontWeight:'900',align:'center',wrap:false,autoFit:true,minFontSize:14},
      parentId?{parentId}:{});
  const art = (id,scene,x,y,w,h,assetId,parentId) =>
    component(id,scene,'image',x,y,w,h,{fit:'contain'},{parentId,assetSlots:[{slotId:'source',assetId}]});
  const pixelArt = (id,scene,x,y,w,h,assetId,parentId) =>
    component(id,scene,'image',x,y,w,h,{fit:'contain',smoothing:false},{parentId,assetSlots:[{slotId:'source',assetId}]});
  const variable = (id,initial=0) => append({kind:'putVariable',variable:{id,label:id,type:'number',initial}});
  return {operations,append,component,behavior,bind,landscape,placed,label,art,pixelArt,variable};
}

const set = (componentId,key,value) => ({kind:'setComponent',componentId,key,value});
const play = name => ({kind:'playAudio',behaviorId:`starter.audio.${name}`});
const eq = (variableId,value) => ({variableId,op:'eq',value});
const timer = behaviorId => ({kind:'timer',behaviorId});

function button(make,id,scene,x,y,w,h,copy,palette,{landscapeX,landscapeY,radius=18,presentation='flat'}){
  const parentId = make.placed(id,scene,x,y,w,h,[landscapeX,landscapeY],30);
  make.component(id,scene,'button',0,0,w,h,{
    radius, fill:palette.accent, hoverFill:palette.accent, pressedFill:palette.surface,
    stroke:palette.ink, strokeWidth:2, presentation,
  }, {parentId});
  make.label(id+'.label',scene,0,0,w,h,copy,26,palette.ink,id);
  make.behavior(id+'.press',id,'press-feedback',{scaleDown:.94,springBackSeconds:.17,liftShadow:true});
}

function backdrop(make,scene,palette){
  const id = scene+'.backdrop';
  const parentId = make.placed(id,scene,0,0,390,700,[0,0,700/390,390/700]);
  make.component(id,scene,'rectangle',0,0,390,700,{fill:palette.background},{parentId});
}

function progress(make,count,palette,landscapePos=[475,106]){
  const totalWidth = Math.max(23, (count - 1) * 28 + 23);
  const portraitX = Math.round((390 - totalWidth) / 2);
  make.component('starter.progress',gameplay,'group',portraitX,62,totalWidth,20,{}, {order:15});
  make.landscape('starter.progress',landscapePos[0],landscapePos[1]);
  for(let i=0;i<count;i++){
    make.component(`starter.pip.${i}`,gameplay,'rectangle',i*28,2,23,10,{
      fill:palette.surface+'32',radius:5,
    },{parentId:'starter.progress'});
  }
}

function audioRig(make,{pitchVariableId}={}){
  for(const [name,scene,bus,volume,role] of [
    ['music',gameplay,'music',.12,'ambient'],
    ['step',gameplay,'sfx',.22,'reward'],
    ['win',win,'stinger',.40,'win'],
    ['loss',timeout,'stinger',.27,'loss'],
  ]){
    const id = `starter.sound.${name}`;
    make.component(id,scene,'group',0,0,0,0,{visible:false},
      {assetSlots:[{slotId:'source',assetId:`starter.asset.${name}`}]});
    make.behavior(`starter.audio.${name}`,id,'audio',{
      bus,volume,role,loop:name==='music',frequency:440,seconds:.4,cooldownMs:55,allowSynthFallback:false,
      ...(name==='step'&&pitchVariableId?{pitchVariableId,pitchStep:2}:{}),
    });
  }
}

function completeStep(index,count,palette,winHoldSeconds){
  return [
    ...(index===0?[play('music')]:[]),
    play('step'),
    set(`starter.pip.${index}`,'fill',palette.accent),
    {kind:'add',variableId:steps,value:1},
    ...(index===count-1?[{kind:'changeScene',sceneId:win,delaySeconds:winHoldSeconds}]:[]),
  ];
}

function beginOutcome(make,scene,palette){
  make.append({kind:'createScene',scene:{id:scene,label:scene===win?'Win':'Timeout',role:'end-card'}});
  backdrop(make,scene,palette);
  make.bind(scene+'.enter',{kind:'sceneEnter',sceneId:scene},[play(scene===win?'win':'loss')]);
}

function outcomeCta(make,scene,copy,palette,{x,y,width,height,landscapeX,landscapeY,radius,presentation}){
  const cta = scene+'.cta';
  button(make,cta,scene,x,y,width,height,copy,palette,{landscapeX,landscapeY,radius,presentation});
  make.bind(scene+'.store',{kind:'click',componentId:cta},[{kind:'store'}]);
}

function kitchen(make,scene,palette,{completed=false,plan}={}){
  const stage = scene+'.kitchen';
  const parentId = scene===gameplay
    ? make.placed(stage,scene,0,128,390,402,[34,13,.9],1)
    : make.placed(stage,scene,0,44,390,430,[10,1,.89],1);
  make.component(stage,scene,'stage3d',0,0,390,402,{
    skyColor:palette.background, hemiSkyColor:'#fff0d6', hemiGroundColor:'#624032',
    hemiIntensity:1.25,sunColor:'#fff1d2',sunIntensity:3.0,sunX:-4,sunY:8,sunZ:5,
    shadowsEnabled:true,shadowMapSize:'1024',toneMapping:'aces',renderMaxDim:600,
    cameraX:0,cameraY:1.85,cameraZ:3.25,cameraFov:completed?26:32,
    landscapeCameraX:0,landscapeCameraY:1.6,landscapeCameraZ:3.05,landscapeCameraFov:completed?27:34,
    lookAtY:completed?.38:.31,introLift:scene===timeout?.001:0,
  },{parentId});
  const mesh = (id, asset, parameters) =>
    make.component(id,scene,'mesh3d',0,0,0,0,{
      primitive:'model',materialMode:'lambert',castShadow:true,receiveShadow:true,...parameters,
    },{parentId:stage,assetSlots:[{slotId:'source',assetId:`starter.asset.${asset}`}]});
  mesh(stage+'.plate','plate',{x:0,y:0,z:0,sx:1.65,sy:1.25,sz:1.65});
  if(scene===gameplay){
    mesh(stage+'.pan','frying-pan',{x:-.72,y:.03,z:-.72,ry:.4,sx:.52,sy:.52,sz:.52});
    mesh(stage+'.pot','pot',{x:.73,y:.04,z:-.92,ry:-.25,sx:.5,sy:.5,sz:.5});
  }
  if(completed){
    const hero = stage+'.burger';
    mesh(hero,'burger',{y:.115,ry:.12,sx:1.35,sy:1.35,sz:1.35});
    make.behavior(hero+'.settle',hero,'animation',{property:'y',from:.225,to:.115,seconds:.43,loop:false,easing:'ease-out'});
    make.bind(hero+'.present',{kind:'sceneEnter',sceneId:scene},[{kind:'animate',behaviorId:hero+'.settle'}]);
  }else{
    const burgerSize = 1.2;
    const base = stage+'.base';
    mesh(base,'burger',{subNode:'bun-bottom',y:.1,sx:burgerSize,sy:burgerSize,sz:burgerSize,visible:scene!==timeout});
    if(scene===timeout){
      make.bind(base+'.reveal',{kind:'sceneEnter',sceneId:scene},[set(base,'visible',true)],
        {all:[{variableId:steps,op:'gt',value:0}]});
    }
    plan?.(mesh);
  }
}

function orderTicket(make,scene,copy,ctaLabel,palette){
  const ticket = scene+'.ticket';
  const parentId = make.placed(ticket,scene,62,440,266,83,[393,109],20);
  make.component(ticket,scene,'rectangle',0,0,266,83,{fill:palette.surface,radius:7},{parentId});
  for(let x=12;x<256;x+=16){
    make.component(ticket+'.perforation.'+x,scene,'rectangle',x,69,8,2,{fill:palette.background+'55'},{parentId,order:1});
  }
  make.label(scene+'.title.text',scene,16,7,234,60,copy,38,palette.background,parentId);
  outcomeCta(make,scene,ctaLabel,palette,{x:62,y:532,width:266,height:65,landscapeX:393,landscapeY:201,radius:7});
}

function stackAndServe(make,{palette,winHoldSeconds,ctaLabel,winTitle,timeoutTitle}){
  const control = 'starter.drop';
  button(make,control,gameplay,65,556,260,68,'Drop ingredient',palette,{landscapeX:414,landscapeY:185});
  const fallTimer = 'starter.drop-step';
  make.variable(dropFrame);
  make.behavior(fallTimer,control,'timer',{seconds:.055,repeat:true});
  const part = index => `starter.layer.${index}`;
  const hoverY = .7;
  kitchen(make,gameplay,palette,{plan:mesh=>{
    layers.forEach((subNode,index)=>{
      mesh(part(index),'burger',{subNode,y:hoverY,visible:index===0,sx:1.2,sy:1.2,sz:1.2});
    });
  }});
  layers.forEach((_,index)=>{
    const id = part(index), landedY = .1+index*.035;
    const burst = id+'.burst';
    make.behavior(burst,id,'emitter',{
      origin:'contact-3d',coverage:'local',shape:'circle',color:palette.accent,color2:palette.surface,color3:'#ff7045',
      count:13,speed:115,lifetime:.42,gravity:240,spread:230,
    });
    make.bind(id+'.drop',{kind:'click',componentId:control},[
      set(id,'y',hoverY*0.87),{kind:'set',variableId:dropFrame,value:1},
    ],{all:[eq(steps,index),eq(dropFrame,0)]});
    make.bind(id+'.land',timer(fallTimer),[
      set(id,'y',landedY),{kind:'emit',behaviorId:burst},
      {kind:'set',variableId:dropFrame,value:0},
      ...(index<layers.length-1?[set(part(index+1),'visible',true)]:[]),
      ...completeStep(index,layers.length,palette,winHoldSeconds),
    ],{all:[eq(steps,index),eq(dropFrame,3)]});
    for(const [frame, fraction] of [[2,.24],[1,.51]]){
      make.bind(id+'.advance-'+frame,timer(fallTimer),[
        set(id,'y',landedY+(hoverY-landedY)*fraction),
        {kind:'set',variableId:dropFrame,value:frame+1},
      ],{all:[eq(steps,index),eq(dropFrame,frame)]});
    }
  });
  beginOutcome(make,win,palette);
  kitchen(make,win,palette,{completed:true});
  orderTicket(make,win,winTitle,ctaLabel,palette);
  beginOutcome(make,timeout,palette);
  kitchen(make,timeout,palette,{
    plan:mesh=>layers.forEach((subNode,index)=>{
      const id = `scene.timeout.layer.${index}`;
      mesh(id,'burger',{subNode,y:.1+index*.035,visible:false,sx:1.2,sy:1.2,sz:1.2});
      make.bind(id+'.reveal',{kind:'sceneEnter',sceneId:timeout},[set(id,'visible',true)],
        {all:[{variableId:steps,op:'gt',value:index}]});
    }),
  });
  orderTicket(make,timeout,timeoutTitle,ctaLabel,palette);
  return layers.length;
}

function pitScene(make,scene,palette){
  const panel = scene+'.pit';
  const parentId = make.placed(panel,scene,23,141,344,370,[26,27,.9],1);
  for(const [index,color] of cars.entries()){
    make.component(panel+'.'+color,scene,'rectangle',index%2?188:20,index<2?11:181,136,165,{
      fill:palette.ink,stroke:palette.surface+'45',strokeWidth:2,radius:20,
    },{parentId,order:-1});
  }
  return parentId;
}

function pitOutcome(make,scene,title,ctaLabel,palette){
  beginOutcome(make,scene,palette);
  const won = scene===win;
  const track = scene+'.track';
  const parentId = make.placed(track,scene,28,42,334,468,[42,24,.72],1);
  make.component(track,scene,'rectangle',0,0,334,468,{
    fill:palette.ink,stroke:palette.surface+'66',strokeWidth:2,radius:8,
  },{parentId,order:-2});
  for(const x of [18,310]){
    make.component(track+'.edge.'+x,scene,'rectangle',x,10,6,448,{
      fill:palette.accent,
    },{parentId,order:-1});
  }
  for(let i=0;i<6;i++){
    make.component(track+'.stripe.'+i,scene,'rectangle',164,18+76*i,6,37,{
      fill:palette.surface+'60',
    },{parentId,order:-1});
  }
  if(won){
    for(let i=0;i<14;i++){
      make.component(track+'.check.'+i,scene,'rectangle',27+i*20,98,20,12,{
        fill:i%2?palette.surface+'30':palette.surface,
      },{parentId,order:-1});
    }
    const launches = cars.map((color,index)=>{
      const x = index%2?202:69, y = index<2?27:171;
      const id = scene+'.hero.'+color;
      make.art(id,scene,x,y,65,123,`starter.asset.${color}`,parentId);
      make.behavior(id+'.launch',id,'animation',{
        property:'y',from:y+132,to:y,seconds:.55+index*.055,easing:'ease-in',loop:false,
      });
      return {kind:'animate',behaviorId:id+'.launch'};
    });
    make.bind(track+'.release',{kind:'sceneEnter',sceneId:scene},launches);
  }else{
    make.component(track+'.waiting-bay',scene,'rectangle',96,141,142,198,{
      fill:palette.background,stroke:palette.accent,strokeWidth:3,radius:6,
    },{parentId,order:-1});
    for(const [index,color] of cars.entries()){
      const id = scene+'.hero.'+color;
      make.component(id,scene,'image',128,165,78,149,{fit:'contain',visible:index===0},{
        parentId,assetSlots:[{slotId:'source',assetId:`starter.asset.${color}`}],
      });
      if(index>0){
        make.bind(id+'.waiting',{kind:'sceneEnter',sceneId:scene},[
          set(scene+'.hero.'+cars[0],'visible',false),set(id,'visible',true),
        ],{all:[eq(steps,index)]});
      }
    }
  }
  const titleId = scene+'.title';
  const titleGroup = make.placed(titleId,scene,28,516,334,58,[345,115],20);
  make.label(titleId+'.text',scene,0,0,334,58,title,38,palette.surface,titleGroup);
  outcomeCta(make,scene,ctaLabel,palette,{x:56,y:590,width:278,height:66,
    landscapeX:373,landscapeY:196,radius:4});
}

function tapTargets(make,{palette,winHoldSeconds,ctaLabel,winTitle,timeoutTitle}){
  const panel = pitScene(make,gameplay,palette);
  const w = 108, h = 139;
  const targets = cars.map((color,index)=>{
    const id = 'starter.car.'+color;
    const x = index%2?202:34, y = index<2?24:194;
    make.component(id,gameplay,'button',x,y,w,h,{
      radius:18,fill:palette.accent,hoverFill:palette.accent,pressedFill:palette.surface,visible:index===0,
    },{order:10,parentId:panel});
    make.art(id+'.art',gameplay,23,10,62,119,`starter.asset.${color}`,id);
    make.behavior(id+'.press',id,'press-feedback',{scaleDown:.88,springBackSeconds:.15,liftShadow:true});
    make.behavior(id+'.spark',id,'emitter',{
      count:12,origin:'center',coverage:'local',shape:'circle',color:palette.accent,
      speed:125,lifetime:.45,gravity:180,spread:170,
    });
    return id;
  });
  targets.forEach((id,index)=>{
    make.bind(id+'.collect',{kind:'click',componentId:id},[
      set(id,'visible',false),{kind:'emit',behaviorId:id+'.spark'},
      ...(targets[index+1]?[set(targets[index+1],'visible',true)]:[]),
      ...completeStep(index,targets.length,palette,winHoldSeconds),
    ],{all:[eq(steps,index)]});
  });
  const instruction = 'starter.hint';
  make.component(instruction,gameplay,'group',65,542,260,65,{}, {order:22});
  make.landscape(instruction,410,183);
  make.label(instruction+'.text',gameplay,0,0,260,65,'Tap the cars',28,palette.surface,instruction);
  make.bind(instruction+'.hide',{kind:'variableChange',variableId:steps},[set(instruction,'visible',false)]);
  pitOutcome(make,win,winTitle,ctaLabel,palette);
  pitOutcome(make,timeout,timeoutTitle,ctaLabel,palette);
  return targets.length;
}

function bistroStage(make,scene,palette,{fullBleed=false,plan}={}){
  const stage = scene+'.counter';
  const served = scene===win;
  const height = fullBleed?700:served?480:402;
  const parentId = fullBleed
    ? make.placed(stage,scene,0,0,390,height,[0,0,700/390,390/700],1)
    : make.placed(stage,scene,0,served?20:142,390,height,served?[14,12,.75]:[25,28,.88],1);
  make.component(stage,scene,'stage3d',0,0,390,height,{
    skyColor:palette.background,hemiSkyColor:'#fff3dc',hemiGroundColor:'#355259',
    hemiIntensity:1.35,sunColor:'#fff0cf',sunIntensity:3.0,sunX:-4,sunY:9,sunZ:5,
    shadowsEnabled:true,shadowMapSize:'1024',toneMapping:'aces',renderMaxDim:600,
    cameraX:served?.4:0,cameraY:fullBleed?5.35:served?4.8:4.5,cameraZ:fullBleed?5.25:served?5.45:5.2,cameraFov:36,
    landscapeCameraX:served?.4:0,landscapeCameraY:fullBleed?5.5:4.3,landscapeCameraZ:fullBleed?3.9:4.9,landscapeCameraFov:fullBleed?36:34,
    lookAtX:0,lookAtY:fullBleed?.04:.06,lookAtZ:fullBleed?.08:0,introLift:.001,
  },{parentId});
  const prop = (id,parameters) =>
    make.component(id,scene,'mesh3d',0,0,0,0,{
      primitive:'box',castShadow:false,receiveShadow:true,...parameters,
    },{parentId:stage});
  prop(stage+'.top',{x:0,y:-.14,z:0,sx:2.58,sy:.24,sz:2.54,color:'#734b36'});
  prop(stage+'.trim',{x:0,y:-.28,z:0,sx:2.72,sy:.08,sz:2.68,color:'#d9b892'});
  prop(stage+'.runner',{x:0,y:-.015,z:0,sx:2.26,sy:.02,sz:2.2,color:served?'#733b42':'#244852'});
  const item = (id,role,parameters) =>
    make.component(id,scene,'mesh3d',0,0,0,0,{
      primitive:'model',materialMode:'lambert',pivotMode:'bottom-center',normalizeSize:.54,
      castShadow:true,receiveShadow:true,...parameters,
    },{parentId:stage,assetSlots:[{slotId:'source',assetId:`starter.asset.${role}`}]});
  plan?.(item,stage);
  if(served){
    const pullback = [
      ['scale',1.22,1],
      ['x',-43,0],
      ['y',-53,0],
    ];
    for(const [property,from,to] of pullback){
      make.behavior(stage+'.pullback.'+property,stage,'animation',{property,from,to,seconds:.72,loop:false,easing:'ease-out'});
    }
    make.bind(stage+'.serve',{kind:'sceneEnter',sceneId:scene},
      pullback.map(([property])=>({kind:'animate',behaviorId:stage+'.pullback.'+property})));
  }
  return stage;
}

const bistroSpots = [
  {role:'target1',x:-.68,y:.02,z:.71,ry:.35,phase:0},
  {role:'target2',x:.68,y:.02,z:.71,ry:-.55,phase:1.5},
  {role:'target3',x:-.68,y:.02,z:-.71,ry:.45,phase:3.0},
  {role:'target4',x:.68,y:.02,z:-.71,ry:-.3,phase:4.5},
];

function tapTargets3d(make,{palette,winHoldSeconds,ctaLabel,winTitle,timeoutTitle}){
  const servedItem = role => 'starter.served.'+role;
  bistroStage(make,gameplay,palette,{fullBleed:true,plan:item=>{
    for(const spot of bistroSpots){
      const meshId = `starter.item.${spot.role}`;
      item(meshId,spot.role,{x:spot.x,y:spot.y,z:spot.z,ry:spot.ry});
      make.behavior(meshId+'.bob',meshId,'oscillate-3d',{axis:'y',amplitude:.02,angularSpeed:1.75,phase:spot.phase});
      make.behavior(meshId+'.burst',meshId,'emitter',{
        origin:'contact-3d',coverage:'local',shape:'confetti',color:palette.accent,color2:palette.surface,color3:'#ff7a59',
        count:14,speed:130,lifetime:.48,gravity:240,spread:260,
      });
    }
  }});
  for(const spot of bistroSpots){
    const meshId = `starter.item.${spot.role}`;
    const btnId = `starter.target.${spot.role}`;
    make.variable(servedItem(spot.role));
    make.component(btnId,gameplay,'button',0,0,64,64,{
      radius:48,fill:'#00000000',hoverFill:palette.accent+'22',pressedFill:palette.surface+'44',
      stroke:palette.accent,strokeWidth:0,
    },{order:12});
    make.behavior(btnId+'.anchor',btnId,'ui-anchor-3d',{
      targetId:meshId,anchor:'center',fitToProjectedBounds:true,paddingPx:6,minSizePx:54,maxSizePx:92,
      squareBounds:true,showHighlight:true,highlightStyle:'pulse-ring',highlightColor:palette.accent,
      syncVisibility:true,offscreen:'hide',
    });
    make.behavior(btnId+'.press',btnId,'press-feedback',{scaleDown:.9,springBackSeconds:.15,liftShadow:false});
    make.bind(btnId+'.collect',{kind:'click',componentId:btnId},[
      set(meshId,'visible',false),
      set(btnId,'enabled',false),
      {kind:'emit',behaviorId:meshId+'.burst'},
      play('step'),
      {kind:'set',variableId:servedItem(spot.role),value:1},
      {kind:'add',variableId:steps,value:1},
    ]);
  }
  make.behavior('starter.guide','starter.target.target1','tutorial-hand',{
    targetId:'starter.item.target1',mode:'tap',idleDelaySeconds:.85,hideOnFirstInput:true,
  });
  const instruction = 'starter.hint';
  make.component(instruction,gameplay,'group',65,596,260,54,{}, {order:22});
  make.landscape(instruction,220,330);
  make.label(instruction+'.text',gameplay,0,0,260,54,'Tap every dish',28,palette.surface,instruction);
  for(let index=0;index<bistroSpots.length;index++){
    make.bind(`starter.step.${index+1}`,{kind:'variableChange',variableId:steps},[
      ...(index===0?[play('music'),set(instruction,'visible',false)]:[]),
      set(`starter.pip.${index}`,'fill',palette.accent),
      ...(index===bistroSpots.length-1?[{kind:'changeScene',sceneId:win,delaySeconds:winHoldSeconds}]:[]),
    ],{all:[eq(steps,index+1)]});
  }
  beginOutcome(make,win,palette);
  bistroStage(make,win,palette,{
    plan:item=>bistroSpots.forEach(spot=>{
      item(`${win}.hero.${spot.role}`,spot.role,{x:spot.x,y:spot.y,z:spot.z,ry:spot.ry,sx:1.11,sy:1.11,sz:1.11});
    }),
  });
  const servedTitle = make.placed(win+'.title',win,30,447,330,68,[341,99],20);
  make.label(win+'.title.text',win,0,0,330,68,winTitle,46,palette.surface,servedTitle);
  outcomeCta(make,win,ctaLabel,palette,{x:77,y:526,width:236,height:64,landscapeX:388,landscapeY:179,radius:32});

  beginOutcome(make,timeout,palette);
  bistroStage(make,timeout,palette,{
    plan:item=>bistroSpots.forEach(spot=>{
      const id = `${timeout}.hero.${spot.role}`;
      item(id,spot.role,{x:spot.x,y:spot.y,z:spot.z,ry:spot.ry});
      make.bind(id+'.service',{kind:'sceneEnter',sceneId:timeout},[set(id,'visible',false)],
        {all:[eq(servedItem(spot.role),1)]});
    }),
  });
  const waitingTitle = make.placed(timeout+'.title',timeout,30,89,330,62,[342,119],20);
  make.label(timeout+'.title.text',timeout,0,0,330,62,timeoutTitle,34,palette.surface,waitingTitle);
  outcomeCta(make,timeout,ctaLabel,palette,{x:85,y:531,width:220,height:62,landscapeX:397,landscapeY:201,radius:31});
  return bistroSpots.length;
}

function trackSteps(make,count,palette,winHoldSeconds,{hideId,winOnLast=true}={}){
  for(let index=0;index<count;index++){
    make.bind(`starter.step.${index+1}`,{kind:'variableChange',variableId:steps},[
      ...(index===0?[play('music'),...(hideId?[set(hideId,'visible',false)]:[])]:[]),
      set(`starter.pip.${index}`,'fill',palette.accent),
      ...(winOnLast&&index===count-1?[{kind:'changeScene',sceneId:win,delaySeconds:winHoldSeconds}]:[]),
    ],{all:[eq(steps,index+1)]});
  }
}

function crateArt(make,id,scene,x,y,size,crop,parentId,{visible=true}={}){
  const group=id+'.art';
  make.component(group,scene,'group',x,y,size,size,{visible},{parentId});
  make.pixelArt(group+'.crate',scene,0,0,size,size,'starter.asset.crate',group);
  make.pixelArt(group+'.crop',scene,size*.27,size*.22,size*.46,size*.46,`starter.asset.${crop}`,group);
  return group;
}

function pixelTitle(make,scene,title,palette,{x=35,y=468,width=320,height=66,landscapeX=370,landscapeY=95}={}){
  const parentId=make.placed(scene+'.title',scene,x,y,width,height,[landscapeX,landscapeY],20);
  make.component(scene+'.title.panel',scene,'rectangle',0,0,width,height,{
    fill:palette.surface,stroke:palette.ink,strokeWidth:3,radius:4,pixelFrame:true,
  },{parentId});
  make.label(scene+'.title.text',scene,12,6,width-24,height-12,title,34,palette.background,parentId);
}

function dragSortOutcome(make,scene,title,ctaLabel,palette){
  beginOutcome(make,scene,palette);
  const won=scene===win;
  const hero=scene+'.sort-hero';
  const width=won?300:334,height=won?376:250;
  const placement=make.placed(hero,scene,won?45:28,won?54:166,width,height,won?[25,18,.9]:[30,48,.82],1);
  make.component(hero,scene,'group',0,0,width,height,{}, {parentId:placement});
  const parentId=hero;
  make.component(hero+'.shelf',scene,'rectangle',0,won?326:194,won?300:334,18,{
    fill:palette.surface,stroke:palette.ink,strokeWidth:3,radius:3,pixelFrame:true,
  },{parentId});
  if(won){
    const stack=[['carrot',8,205,105],['corn',91,116,116],['tomato',181,22,112]];
    for(const [crop,x,y,size] of stack)crateArt(make,`${hero}.${crop}`,scene,x,y,size,crop,parentId);
    make.behavior(hero+'.settle',hero,'animation-sequence',{loop:false,steps:[
      {property:'y',from:28,to:0,seconds:.42,easing:'back-out'},
      {property:'scale',from:.94,to:1.035,seconds:.16,easing:'ease-out'},
      {property:'scale',from:1.035,to:1,seconds:.18,easing:'ease-in-out'},
    ]});
    make.behavior(hero+'.confetti',hero,'emitter',{
      origin:'center',coverage:'screen',shape:'pixel-confetti',color:palette.accent,color2:palette.surface,color3:'#e77545',
      count:42,speed:185,lifetime:.9,gravity:260,spread:300,
    });
    make.bind(hero+'.celebrate',{kind:'sceneEnter',sceneId:scene},[
      {kind:'animate',behaviorId:hero+'.settle'},{kind:'emit',behaviorId:hero+'.confetti'},
    ]);
    pixelTitle(make,scene,title,palette);
  }else{
    sortCrops.forEach((crop,index)=>{
      const id=crateArt(make,`${hero}.${crop}`,scene,18+index*108,74,94,crop,parentId);
      make.bind(id+'.remaining',{kind:'sceneEnter',sceneId:scene},[set(id,'visible',false)],
        {all:[eq(`starter.sorted.${crop}`,1)]});
    });
    make.component(hero+'.waiting',scene,'rectangle',18,24,298,34,{
      fill:palette.surface+'20',stroke:palette.surface+'55',strokeWidth:2,radius:3,pixelFrame:true,
    },{parentId});
    make.label(hero+'.waiting.text',scene,18,24,298,34,'CRATES LEFT',16,palette.surface,parentId);
    pixelTitle(make,scene,title,palette,{x:45,y:62,width:300,height:66,landscapeX:375,landscapeY:82});
  }
  outcomeCta(make,scene,ctaLabel,palette,{x:62,y:won?552:556,width:266,height:66,
    landscapeX:387,landscapeY:202,radius:4,presentation:'pixel-cta'});
}

function dragSort(make,{palette,winHoldSeconds,ctaLabel,winTitle,timeoutTitle}){
  const board='starter.sort-board';
  const parentId=make.placed(board,gameplay,20,137,350,425,[22,43,.78],1);
  make.component(board,gameplay,'group',0,0,350,425,{}, {parentId});
  sortCrops.forEach((crop,index)=>{
    const x=10+index*115;
    const zone=`starter.sort-zone.${crop}`;
    const crate=`starter.sort-crate.${crop}`;
    const sorted=`starter.sorted.${crop}`;
    make.variable(sorted);
    make.component(zone,gameplay,'rectangle',x,12,100,124,{
      fill:palette.surface+'18',stroke:palette.surface,strokeWidth:3,radius:5,pixelFrame:true,
    },{parentId:board});
    make.pixelArt(zone+'.icon',gameplay,x+22,26,56,56,`starter.asset.${crop}`,board);
    make.behavior(zone+'.drop',zone,'drop-zone',{
      acceptTags:[crop],snapMode:'center',capacity:1,onOccupied:'reject',highlightColor:palette.accent,
    });
    make.behavior(zone+'.settle',zone,'animation-sequence',{loop:false,steps:[
      {property:'scale',from:1,to:1.08,seconds:.1,easing:'ease-out'},
      {property:'scale',from:1.08,to:1,seconds:.18,easing:'back-out'},
    ]});
    make.behavior(zone+'.burst',zone,'emitter',{
      origin:'center',coverage:'local',shape:'pixel-confetti',color:palette.accent,color2:palette.surface,color3:'#e77545',
      count:18,speed:135,lifetime:.55,gravity:230,spread:240,
    });
    make.component(crate,gameplay,'button',x+6,230,88,88,{
      fill:palette.surface,stroke:palette.ink,strokeWidth:3,radius:5,pixelFrame:true,
      hoverFill:palette.accent,pressedFill:palette.accent,
    },{parentId:board,order:5});
    crateArt(make,crate,gameplay,8,8,72,crop,crate);
    make.behavior(crate+'.drag',crate,'drag',{
      axis:'both',snapBack:true,snapBackSeconds:.18,bringToFront:true,tag:crop,
    });
    make.behavior(crate+'.press',crate,'press-feedback',{scaleDown:.94,springBackSeconds:.15,liftShadow:true});
    make.bind(crate+'.sorted',{kind:'dragDrop',componentId:crate,otherId:zone},[
      set(crate,'visible',false),{kind:'set',variableId:sorted,value:1},
      {kind:'emit',behaviorId:zone+'.burst'},{kind:'animate',behaviorId:zone+'.settle'},
      play('step'),{kind:'add',variableId:steps,value:1},
    ]);
    make.bind(crate+'.engage',{kind:'dragStart',componentId:crate},[set('starter.hint','visible',false)]);
  });
  make.behavior('starter.sort.guide',`starter.sort-crate.${sortCrops[0]}`,'tutorial-hand',{
    targetId:`starter.sort-crate.${sortCrops[0]}`,destinationId:`starter.sort-zone.${sortCrops[0]}`,
    mode:'drag',idleDelaySeconds:.65,hideOnFirstInput:true,
  });
  const hint='starter.hint';
  make.component(hint,gameplay,'group',65,586,260,48,{}, {order:22});
  make.landscape(hint,405,178);
  make.label(hint+'.text',gameplay,0,0,260,48,'DRAG TO SORT',27,palette.surface,hint);
  trackSteps(make,sortCrops.length,palette,winHoldSeconds,{hideId:hint});
  dragSortOutcome(make,win,winTitle,ctaLabel,palette);
  dragSortOutcome(make,timeout,timeoutTitle,ctaLabel,palette);
  return sortCrops.length;
}

function matchOutcome(make,scene,title,ctaLabel,palette){
  beginOutcome(make,scene,palette);
  const won=scene===win;
  const hero=scene+'.harvest-hero';
  const width=won?300:326,height=won?382:300;
  const placement=make.placed(hero,scene,won?45:32,won?52:142,width,height,won?[28,18,.88]:[30,42,.84],1);
  make.component(hero,scene,'group',0,0,width,height,{}, {parentId:placement});
  const parentId=hero;
  if(won){
    make.pixelArt(hero+'.crate',scene,73,148,154,154,'starter.asset.crate',parentId);
    const fan=[[12,72,'eggplant'],[57,18,'tomato'],[116,0,'carrot'],[177,22,'corn'],[225,78,'pumpkin']];
    fan.forEach(([x,y,crop],index)=>{
      const id=hero+'.crop.'+crop;
      make.pixelArt(id,scene,x,y,68,68,`starter.asset.${crop}`,parentId);
      make.behavior(id+'.arrive',id,'animation-sequence',{loop:false,steps:[
        {property:'y',from:y+80,to:y-8,seconds:.34,delay:index*.045,easing:'back-out'},
        {property:'y',from:y-8,to:y,seconds:.16,easing:'ease-out'},
      ]});
      make.bind(id+'.present',{kind:'sceneEnter',sceneId:scene},[{kind:'animate',behaviorId:id+'.arrive'}]);
    });
    make.behavior(hero+'.confetti',hero,'emitter',{
      origin:'center',coverage:'screen',shape:'pixel-confetti',color:palette.accent,color2:'#95bf48',color3:palette.surface,
      count:48,speed:195,lifetime:1,gravity:250,spread:310,
    });
    make.bind(hero+'.celebrate',{kind:'sceneEnter',sceneId:scene},[{kind:'emit',behaviorId:hero+'.confetti'}]);
    pixelTitle(make,scene,title,palette);
  }else{
    make.pixelArt(hero+'.crate',scene,105,118,116,116,'starter.asset.crate',parentId);
    matchCrops.forEach((crop,index)=>{
      const id=hero+'.crop.'+crop;
      make.component(id,scene,'image',12+index*61,28,54,54,{fit:'contain',smoothing:false,opacity:.48},{
        parentId,assetSlots:[{slotId:'source',assetId:`starter.asset.${crop}`}],
      });
      make.behavior(id+'.waiting',id,'animation-sequence',{loop:false,steps:[
        {property:'y',from:42,to:28,seconds:.4,delay:index*.05,easing:'ease-out'},
      ]});
      make.bind(id+'.present',{kind:'sceneEnter',sceneId:scene},[{kind:'animate',behaviorId:id+'.waiting'}]);
    });
    make.component(hero+'.soil',scene,'rectangle',8,230,310,18,{
      fill:palette.surface+'55',stroke:palette.ink,strokeWidth:2,radius:3,pixelFrame:true,
    },{parentId});
    pixelTitle(make,scene,title,palette,{x:45,y:60,width:300,height:66,landscapeX:375,landscapeY:78});
  }
  outcomeCta(make,scene,ctaLabel,palette,{x:62,y:won?552:556,width:266,height:66,
    landscapeX:387,landscapeY:202,radius:4,presentation:'pixel-cta'});
}

function matchThree(make,{palette,winHoldSeconds,ctaLabel,winTitle,timeoutTitle}){
  const board='starter.match-board';
  const parentId=make.placed(board,gameplay,30,155,330,340,[62,50,.86],1);
  make.component(board,gameplay,'group',0,0,330,340,{}, {parentId});
  make.component(board+'.frame',gameplay,'rectangle',-8,-8,346,356,{
    fill:palette.surface+'16',stroke:palette.surface+'88',strokeWidth:3,radius:5,pixelFrame:true,
  },{parentId:board,order:-2});
  make.behavior(board+'.rules',board,'match-board',{rows:5,columns:5,seed:1873});
  const pitch='starter.match.pitch';
  make.variable(pitch);
  const cells=[];
  for(let row=0;row<5;row++)for(let column=0;column<5;column++){
    let crop=matchCrops[(row*2+column)%matchCrops.length];
    if(row===0&&column===2||row===1&&column===1)crop='carrot';
    const id=`starter.match-tile.${row}.${column}`;
    cells.push(id);
    make.component(id,gameplay,'button',column*69,row*69,54,54,{
      fill:palette.surface,stroke:palette.ink,strokeWidth:2,radius:4,pixelFrame:true,
      hoverFill:palette.accent,pressedFill:palette.accent,
    },{parentId:board,order:2});
    make.pixelArt(id+'.art',gameplay,5,5,44,44,`starter.asset.${crop}`,id);
    make.behavior(id+'.tile',id,'match-tile',{row,column,group:crop});
    make.behavior(id+'.press',id,'press-feedback',{scaleDown:.9,springBackSeconds:.14,liftShadow:false});
    make.bind(id+'.engage',{kind:'click',componentId:id},[set('starter.hint','visible',false)]);
  }
  make.behavior(board+'.burst',board,'emitter',{
    origin:'center',coverage:'local',shape:'pixel-confetti',color:palette.accent,color2:'#95bf48',color3:palette.surface,
    count:26,speed:150,lifetime:.62,gravity:240,spread:290,
  });
  const reward=board+'.reward';
  make.component(reward,gameplay,'image',143,140,44,44,{fit:'contain',smoothing:false,visible:false},{
    parentId:board,order:8,assetSlots:[{slotId:'source',assetId:'starter.asset.carrot'}],
  });
  make.behavior(reward+'.flight',reward,'animation-sequence',{loop:false,steps:[
    {property:'scale',from:.65,to:1.22,seconds:.1,easing:'back-out'},
    {property:'y',from:140,to:82,seconds:.18,easing:'ease-out'},
    {property:'opacity',from:1,to:0,seconds:.1,easing:'ease-in'},
  ]});
  make.bind(reward+'.clear',{kind:'animationComplete',behaviorId:reward+'.flight'},[set(reward,'visible',false)]);
  make.bind(board+'.clear',{kind:'matchClear',componentId:board},[
    {kind:'copyMatchAsset',componentId:reward,boardId:board},
    set(reward,'opacity',1),set(reward,'visible',true),
    {kind:'animate',behaviorId:reward+'.flight'},{kind:'emit',behaviorId:board+'.burst'},play('step'),
  ]);
  make.bind(board+'.valid',{kind:'validMatch',componentId:board},[
    {kind:'add',variableId:steps,value:1},{kind:'add',variableId:pitch,value:1},
  ]);
  const hint='starter.hint';
  make.component(hint,gameplay,'group',65,568,260,48,{}, {order:22});
  make.landscape(hint,405,184);
  make.label(hint+'.text',gameplay,0,0,260,48,'SWAP TO MATCH',27,palette.surface,hint);
  make.bind(board+'.invalid',{kind:'invalidMatch',componentId:board},[set(hint,'visible',false)]);
  make.behavior('starter.match.guide',cells[1],'tutorial-hand',{
    targetId:cells[1],destinationId:cells[6],mode:'drag',idleDelaySeconds:.8,hideOnFirstInput:true,
  });
  trackSteps(make,3,palette,winHoldSeconds,{hideId:hint});
  matchOutcome(make,win,winTitle,ctaLabel,palette);
  matchOutcome(make,timeout,timeoutTitle,ctaLabel,palette);
  return 3;
}

function laneStage(make,scene,palette,{outcome=false,followTargetId}={}){
  const stage=scene+'.lane-stage';
  const parentId=make.placed(stage,scene,0,0,390,700,[0,0,700/390,390/700],1);
  make.component(stage,scene,'stage3d',0,0,390,700,{
    skyColor:palette.background,hemiSkyColor:'#fff3dc',hemiGroundColor:'#355259',
    hemiIntensity:1.4,sunColor:'#fff0cf',sunIntensity:3.1,sunX:-4,sunY:9,sunZ:5,
    shadowsEnabled:true,shadowMapSize:'1024',toneMapping:'aces',renderMaxDim:600,
    cameraX:outcome?3.8:0,cameraY:outcome?4.3:4.8,cameraZ:outcome?7.4:7.2,cameraFov:outcome?35:38,
    landscapeCameraX:outcome?3.4:0,landscapeCameraY:outcome?4.1:4.6,landscapeCameraZ:outcome?6.8:7,landscapeCameraFov:outcome?34:36,
    lookAtX:0,lookAtY:.25,lookAtZ:outcome?-.3:-5,introLift:.001,
    ...(followTargetId?{followTargetId}:{}),
  },{parentId});
  const prop=(id,parameters,parent=stage)=>make.component(id,scene,'mesh3d',0,0,0,0,{
    primitive:'box',materialMode:'lambert',castShadow:false,receiveShadow:true,...parameters,
  },{parentId:parent});
  const item=(id,parameters,parent=stage)=>make.component(id,scene,'mesh3d',0,0,0,0,{
    primitive:'model',materialMode:'lambert',pivotMode:'bottom-center',normalizeSize:.54,
    castShadow:true,receiveShadow:true,...parameters,
  },{parentId:parent,assetSlots:[{slotId:'source',assetId:'starter.asset.runner'}]});
  prop(stage+'.track',{x:0,y:-.12,z:outcome?0:-20,sx:4.1,sy:.2,sz:outcome?10:44,color:'#31515a'});
  for(const x of [-2.08,2.08])prop(stage+`.rail.${x}`,{x,y:.02,z:outcome?0:-20,sx:.09,sy:.16,sz:outcome?10:44,color:palette.accent});
  for(let index=0;index<9;index++)prop(stage+`.stripe.${index}`,{x:0,y:.005,z:outcome?3-index:-2-index*4.6,sx:.07,sy:.025,sz:1.8,color:palette.surface});
  prop(stage+'.finish',{x:0,y:.015,z:outcome?-2.4:-41,sx:4,sy:.03,sz:.32,color:palette.surface});
  return {stage,prop,item};
}

function laneGateLabel(make,gate,text,palette){
  const id=gate+'.label';
  make.component(id,gameplay,'group',0,0,82,46,{}, {order:18});
  make.component(id+'.panel',gameplay,'rectangle',0,0,82,46,{
    fill:palette.surface,stroke:palette.ink,strokeWidth:2,radius:12,
  },{parentId:id});
  make.label(id+'.text',gameplay,4,2,74,40,text,27,palette.background,id);
  make.behavior(id+'.anchor',id,'ui-anchor-3d',{
    targetId:gate,anchor:'top',offsetY:-12,syncVisibility:true,offscreen:'hide',
  });
}

function laneOutcome(make,scene,title,ctaLabel,palette){
  beginOutcome(make,scene,palette);
  const won=scene===win;
  const {stage,prop,item}=laneStage(make,scene,palette,{outcome:true});
  if(won){
    const formation=[[0,0,0],[-.7,0,.45],[.7,0,.45],[-1.25,0,1],[0,0,.95],[1.25,0,1],[-.55,0,1.65],[.55,0,1.65]];
    formation.forEach(([x,y,z],index)=>item(`${stage}.hero.${index}`,{x,y,z,ry:(index-3)*.13,sx:1.05,sy:1.05,sz:1.05}));
    for(const x of [-1.75,1.75])prop(`${stage}.arch.${x}`,{x,y:1,z:-2.25,sx:.16,sy:2,sz:.16,color:palette.accent});
    prop(stage+'.arch.top',{x:0,y:1.95,z:-2.25,sx:3.65,sy:.16,sz:.16,color:palette.accent});
    make.behavior(stage+'.hero.0.confetti',stage+'.hero.0','emitter',{
      origin:'contact-3d',coverage:'local',shape:'confetti',color:palette.accent,color2:palette.surface,color3:'#ff7a59',
      count:54,speed:210,lifetime:1.05,gravity:250,spread:310,
    });
    make.bind(stage+'.celebrate',{kind:'sceneEnter',sceneId:scene},[{kind:'emit',behaviorId:stage+'.hero.0.confetti'}]);
  }else{
    [[0,0,0],[-.72,0,.7],[.72,0,.7]].forEach(([x,y,z],index)=>{
      const id=`${stage}.remaining.${index}`;
      item(id,{x,y,z,ry:index*.4-.4});
      if(index>0)make.bind(id+'.remaining',{kind:'sceneEnter',sceneId:scene},[set(id,'visible',false)],
        {all:[{variableId:'starter.crowd',op:'lt',value:index*7}]});
    });
    prop(stage+'.waiting-gate',{x:0,y:.65,z:-2,sx:2.7,sy:1.3,sz:.08,color:'#8d5b59'});
  }
  const titleGroup=make.placed(scene+'.lane-title',scene,30,won?477:70,330,66,[355,won?92:78],20);
  make.component(scene+'.lane-title.panel',scene,'rectangle',0,0,330,66,{
    fill:palette.surface,stroke:palette.ink,strokeWidth:2,radius:18,
  },{parentId:titleGroup});
  make.label(scene+'.lane-title.text',scene,12,6,306,54,title,34,palette.background,titleGroup);
  outcomeCta(make,scene,ctaLabel,palette,{x:70,y:won?556:552,width:250,height:66,
    landscapeX:392,landscapeY:200,radius:22,presentation:'shiny-cta'});
}

function laneRush3d(make,{palette,durationSeconds,winHoldSeconds,ctaLabel,winTitle,timeoutTitle}){
  const crowd='starter.crowd';
  const runnerProgress='starter.runner.progress';
  const runnerLane='starter.runner.lane';
  make.variable(crowd,8);
  make.variable(runnerProgress);
  make.variable(runnerLane);
  const runner='starter.runner';
  const {stage,prop,item}=laneStage(make,gameplay,palette,{followTargetId:runner});
  const runnerSpeed=Math.max(3.2,Math.round((42/Math.max(5.5,(durationSeconds??18)-2.5))*10)/10);
  make.behavior(stage+'.runner',stage,'lane-runner-3d',{
    speed:runnerSpeed,trackLength:42,trackHalfWidth:1.72,controlMode:'drag-x',laneCount:3,
    lateralSpeed:7.5,dragSensitivity:.012,cameraOffsetX:0,cameraOffsetY:4.8,cameraOffsetZ:7.2,
    lookAheadZ:-6,progressVariableId:runnerProgress,laneVariableId:runnerLane,finishZ:-42,
  });
  item(runner,{x:0,y:0,z:0});
  make.behavior(runner+'.crowd',runner,'crowd-swarm-3d',{
    countVariableId:crowd,maxVisualUnits:48,spacing:.24,bobAmplitude:.045,bobFrequency:8,formation:'spiral',
  });
  const squad='starter.squad-hud';
  make.component(squad,gameplay,'group',0,0,104,44,{}, {order:20});
  make.component(squad+'.panel',gameplay,'rectangle',0,0,104,44,{
    fill:palette.surface,stroke:palette.ink,strokeWidth:2,radius:16,
  },{parentId:squad});
  make.label(squad+'.text',gameplay,4,2,96,38,'{{starter.crowd}} / 20',23,palette.background,squad);
  make.behavior(squad+'.anchor',squad,'ui-anchor-3d',{
    targetId:runner,anchor:'top',offsetY:-20,syncVisibility:true,offscreen:'clamp',
  });
  const gates=[
    {z:-10,left:{op:'add',value:6,label:'+6'},right:{op:'sub',value:4,label:'−4'}},
    {z:-22,left:{op:'div',value:2,label:'÷2'},right:{op:'mul',value:2,label:'×2'}},
    {z:-34,left:{op:'add',value:10,label:'+10'},right:{op:'sub',value:8,label:'−8'}},
  ];
  gates.forEach((pair,index)=>{
    const ids={};
    for(const [side,x] of [['left',-.92],['right',.92]]){
      const id=`starter.gate.${index}.${side}`;
      ids[side]=id;
      make.component(id,gameplay,'mesh3d',0,0,0,0,{primitive:'group',x,y:0,z:pair.z},{parentId:stage});
      const choice=pair[side];
      const color=choice.op==='add'||choice.op==='mul'?palette.accent:'#b96864';
      prop(id+'.post.left',{x:-.72,y:.72,z:0,sx:.12,sy:1.45,sz:.16,color},id);
      prop(id+'.post.right',{x:.72,y:.72,z:0,sx:.12,sy:1.45,sz:.16,color},id);
      prop(id+'.top',{x:0,y:1.42,z:0,sx:1.55,sy:.12,sz:.16,color},id);
      prop(id+'.panel',{x:0,y:.72,z:0,sx:1.32,sy:1.25,sz:.025,color,opacity:.55},id);
      make.behavior(id+'.burst',id,'emitter',{
        origin:'contact-3d',coverage:'local',shape:'confetti',color:palette.accent,color2:palette.surface,
        count:20,speed:150,lifetime:.58,gravity:220,spread:240,
      });
      laneGateLabel(make,id,choice.label,palette);
    }
    for(const side of ['left','right']){
      const id=ids[side],other=ids[side==='left'?'right':'left'],choice=pair[side];
      make.behavior(id+'.gate',id,'gate-3d',{
        op:choice.op,value:choice.value,targetVariableId:crowd,width:1.88,pairedGateId:other,hideOnPass:true,minResult:1,
      });
      make.bind(id+'.pass',{kind:'gatePass',componentId:id},[
        set(id,'visible',false),set(other,'visible',false),{kind:'emit',behaviorId:id+'.burst'},
        play('step'),{kind:'add',variableId:steps,value:1},
      ]);
    }
  });
  const hint='starter.hint';
  make.component(hint,gameplay,'group',77,12,236,42,{}, {order:22});
  make.landscape(hint,456,174);
  make.label(hint+'.text',gameplay,0,0,236,42,'DRAG TO STEER',25,palette.surface,hint);
  make.behavior(runner+'.guide',runner,'tutorial-hand',{
    targetId:runner,destinationId:'starter.gate.0.left',mode:'drag',idleDelaySeconds:.65,hideOnFirstInput:true,
  });
  make.bind(stage+'.steer',{kind:'runnerLaneChange',componentId:stage},[set(hint,'visible',false)]);
  trackSteps(make,gates.length,palette,winHoldSeconds,{hideId:hint,winOnLast:false});
  make.bind(stage+'.finish.win',{kind:'runnerFinish',componentId:stage},[
    {kind:'changeScene',sceneId:win,delaySeconds:winHoldSeconds},
  ],{all:[{variableId:crowd,op:'gte',value:20}]});
  make.bind(stage+'.finish.timeout',{kind:'runnerFinish',componentId:stage},[
    {kind:'changeScene',sceneId:timeout},
  ],{all:[{variableId:crowd,op:'lt',value:20}]});
  laneOutcome(make,win,winTitle,ctaLabel,palette);
  laneOutcome(make,timeout,timeoutTitle,ctaLabel,palette);
  return gates.length;
}

function composition(input, settings){
  const make = builder();
  const {palette,durationSeconds} = settings;
  backdrop(make,gameplay,palette);
  make.variable(steps);
  audioRig(make,input.starter==='match-three'?{pitchVariableId:'starter.match.pitch'}:{});
  const composers={
    'stack-and-serve':stackAndServe,
    'tap-targets':tapTargets,
    'tap-targets-3d':tapTargets3d,
    'drag-sort':dragSort,
    'match-three':matchThree,
    'lane-rush-3d':laneRush3d,
  };
  const count = composers[input.starter](make,settings);
  progress(make,count,palette,input.starter==='tap-targets-3d'?[296,22]:input.starter==='lane-rush-3d'?[475,34]:[475,106]);
  const deadline = 'starter.deadline';
  make.behavior(deadline,gameplay+'.backdrop','timer',{seconds:durationSeconds,repeat:false});
  make.bind(deadline+'.transition',timer(deadline),[
    {kind:'changeScene',sceneId:timeout},
  ],{all:[{variableId:steps,op:'lt',value:count}]});
  return make.operations;
}

async function starterSources(input, definition, roles, catalog, remoteFetcher){
  await catalog.load();
  const sources = [...Object.entries(roles.art),...Object.entries(roles.audio)];
  const assets = await Promise.all(sources.map(async ([role,{sourceId,sourceFile,inherited}])=>{
    const isArt = Object.hasOwn(definition.art,role);
    check(!inherited||catalog.entries.has(sourceId),'E_STARTER_ASSET_UNAVAILABLE',{role,path:sourceFile});
    const source = await resolveCc0SourceItem(sourceId,{catalog,remoteFetcher});
    const expectedType = isArt?definition.artMime:'audio/';
    check(source.mime.startsWith(expectedType),'E_STARTER_ASSET_TYPE',{role,expectedType});
    if(input.starter==='stack-and-serve'&&role==='burger'){
      const {subNodes=[]} = inspectMedia(source.bytes,source.mime);
      check(['bun-bottom',...layers].every(layer=>subNodes.includes(layer)),'E_STARTER_BURGER_NODES',{role});
    }
    return {...source,id:`starter.asset.${role}`,provenance:compactAssetProvenance(source.provenance)};
  }));
  assertSingleVisualStyleFamily([],assets);
  return assets;
}

export async function composeStarter(input,{service,catalog,remoteFetcher,workspaceRoot}){
  const options = settings(input);
  const roles=starterRoles(input.starter,input);
  const inheritedRoles=['art','audio'].flatMap(kind=>Object.entries(roles[kind])
    .filter(([,source])=>source.inherited).map(([role])=>kind+'.'+role));
  const adapting=input.art!==undefined||input.audio!==undefined;
  check(!adapting||!inheritedRoles.length||input.includeLegacyDemos===true,'E_STARTER_INHERITED_ROLES',{
    inheritedRoles,roles,
    next:'Supply the omitted roles or use tora_create for a new theme. Set includeLegacyDemos:true only to keep the listed sample roles.',
  });
  const createInput = {id:input.id,name:input.name??options.definition.name,androidUrl:input.androidUrl};
  const blank = emptyProject(createInput);
  const outputDir=input.deliver?resolve(workspaceRoot,input.id+'-draft'):undefined;
  if(outputDir){
    const existing=await lstat(outputDir).catch(error=>{if(error.code!=='ENOENT')throw error;});
    check(!existing,'E_STARTER_OUTPUT_EXISTS',{outputDir});
  }
  const sources = await starterSources(input,options.definition,roles,catalog,remoteFetcher);
  const operations = composition(input,options);
  const register = asset => ({kind:'registerAsset',asset});
  // Resolve and validate the whole recipe before claiming a new project ID.
  applyOperations(blank,[
    ...sources.map(({id,mime,rights,provenance,bytes})=>register({id,mime,rights,provenance,bytes:bytes.length,hash:hash(bytes)})),
    ...operations,
  ]);
  const created = await service.create(createInput);
  const projectRoot = resolve(service.store.root,input.id);
  const assets = await Promise.all(sources.map(({id,mime,rights,bytes,provenance,master})=>
    registerSourceBytes(projectRoot,{id,mime,rights,...(!master?{optimize:'none'}:{})},bytes,{provenance,master})));
  const envelope = {
    format:'tora-transaction-1',
    expected:{revisionId:created.revisionId,contentHash:created.contentHash},
    operations:[...assets.map(({optimization,...asset})=>{void optimization;return register(asset);}),...operations],
  };
  const preview = await service.preview(input.id,envelope);
  const {revisionId, contentHash, editorUrl} = await service.transact(input.id,{
    ...envelope,previewDigest:preview.previewDigest,
  },{registeredAssets:assets});
  const result={status:'DRAFT',starter:input.starter,projectId:input.id,expected:{revisionId,contentHash},editorUrl,
    roles,inheritedRoles:[...Object.keys(roles.ui).filter(key=>key!=='source').map(role=>'ui.'+role),...inheritedRoles],
    advisory:'This draft uses the example UI and objective. Review inherited roles before adapting it to a new brief.'};
  if(!outputDir)return {...result,next:'Run tora_qa with recordVideo:true and inspect the packaged playthrough and audio.'};
  const {project}=await service.read(input.id,revisionId);
  const [artifact,bundle]=await Promise.all([service.build(input.id,project),exportProjectFile(service,input.id,revisionId)]);
  await mkdir(outputDir);
  const outputs={html:resolve(outputDir,input.id+'.html'),project:resolve(outputDir,input.id+'.tora.json')};
  await Promise.all([writeFile(outputs.html,artifact.html,{flag:'wx'}),writeFile(outputs.project,bundle,{flag:'wx'})]);
  const evidenceDir=resolve(outputDir,'qa');
  let report;
  try{report=await service.runQa(input.id,{revisionId,outputDir:evidenceDir,artifact,recordVideo:true});}
  catch(error){
    return {...result,outputs,qa:{status:'UNAVAILABLE',code:error.code??'E_STARTER_QA',outputDir:evidenceDir}};
  }
  const {ok,blockers,warnings,summary,video}=report;
  const contactSheet=report.contactSheets?.find(sheet=>sheet.state==='all');
  return {...result,outputs,qa:{
    ok,blockers,warnings,checkedStates:summary.checkedStates,storeCta:report.checks.browser?.storeCta,
    report:resolve(evidenceDir,'report.json'),
    ...(contactSheet?{contactSheet:resolve(evidenceDir,contactSheet.path)}:{}),
    ...(video?{video:resolve(evidenceDir,video.path),videoReachedEndCard:video.reachedEndCard}:{}),
  }};
}
