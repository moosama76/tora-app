import {resolve} from 'node:path';
import {lstat,mkdir,writeFile} from 'node:fs/promises';
import {registerSourceBytes} from './assets.mjs';
import {inspectMedia} from './asset-catalog.mjs';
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
const targets3d = ['target1', 'target2', 'target3', 'target4'];
const target3dSources = {
  target1: 'Models/GLB format/burger.glb',
  target2: 'Models/GLB format/frying-pan.glb',
  target3: 'Models/GLB format/pot.glb',
  target4: 'Models/GLB format/plate.glb',
};

const definitions = {
  'stack-and-serve': {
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
  durationSeconds: {type: 'integer', minimum: 10, maximum: 60},
  winHoldSeconds: {type: 'number', minimum: 0.25, maximum: 3},
  palette: strings(['background','surface','ink','accent']),
  art: strings([...Object.keys(definitions['stack-and-serve'].art), ...cars, ...targets3d]),
  audio: strings(['music','step','win','loss']),
};

export function listStarters(){
  return {
    starters: Object.entries(definitions).map(([id, definition]) => ({
      id, name: definition.name, mechanic: definition.mechanic,
      genre: definition.genre, tagline: definition.tagline,
      visualPack: definition.artPack, artRoles: Object.keys(definition.art),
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
  check(Object.keys(input.art??{}).every(role => Object.hasOwn(definition.art, role)), 'E_STARTER_ART_ROLE');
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
  const variable = id => append({kind:'putVariable',variable:{id,label:id,type:'number',initial:0}});
  return {operations,append,component,behavior,bind,landscape,placed,label,art,variable};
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

function audioRig(make){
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

function composition(input, settings){
  const make = builder();
  const {palette,durationSeconds} = settings;
  backdrop(make,gameplay,palette);
  make.variable(steps);
  audioRig(make);
  const count = (input.starter==='stack-and-serve'?stackAndServe:input.starter==='tap-targets-3d'?tapTargets3d:tapTargets)(make,settings);
  progress(make,count,palette,input.starter==='tap-targets-3d'?[296,22]:[475,106]);
  const deadline = 'starter.deadline';
  make.behavior(deadline,gameplay+'.backdrop','timer',{seconds:durationSeconds,repeat:false});
  make.bind(deadline+'.transition',timer(deadline),[
    {kind:'changeScene',sceneId:timeout},
  ],{all:[{variableId:steps,op:'lt',value:count}]});
  return make.operations;
}

async function starterSources(input, definition, catalog, remoteFetcher){
  await catalog.load();
  const roles = [...Object.entries(definition.art),...Object.entries(definition.audio)];
  const assets = await Promise.all(roles.map(async ([role,path])=>{
    const isArt = Object.hasOwn(definition.art,role);
    const requested = (isArt?input.art:input.audio)?.[role];
    const entry = [...catalog.entries.values()].find(row=>row.sourceFile===path&&(!isArt||row.sourceId===definition.artPack));
    const sourceId = requested ?? entry?.id;
    check(sourceId,'E_STARTER_ASSET_UNAVAILABLE',{role,path});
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
  const createInput = {id:input.id,name:input.name??options.definition.name,androidUrl:input.androidUrl};
  const blank = emptyProject(createInput);
  const outputDir=input.deliver?resolve(workspaceRoot,input.id+'-draft'):undefined;
  if(outputDir){
    const existing=await lstat(outputDir).catch(error=>{if(error.code!=='ENOENT')throw error;});
    check(!existing,'E_STARTER_OUTPUT_EXISTS',{outputDir});
  }
  const sources = await starterSources(input,options.definition,catalog,remoteFetcher);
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
  const result={status:'DRAFT',starter:input.starter,projectId:input.id,expected:{revisionId,contentHash},editorUrl};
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
