import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {emptyProject, applyOperations} from './document.mjs';
import {registerSourceBytes} from './assets.mjs';

const root = resolve(import.meta.dirname, '../../..');
const FPS_DIR = resolve(root, 'assets/tora-fps');

const create = (id, contract, x, y, width, height, extra = {}) => ({
  kind: 'createComponent',
  component: {
    id,
    contract,
    transform: [1, 0, 0, 1, x, y],
    parameters: {width, height, ...(extra.parameters ?? {})},
    ...(extra.sceneId ? {sceneId: extra.sceneId} : {}),
    ...(extra.parentId ? {parentId: extra.parentId} : {}),
    ...(extra.assetSlots ? {assetSlots: extra.assetSlots} : {}),
    ...(extra.prototype ? {prototype: true} : {}),
  },
});
const group = (id, x, y, w, h, extra = {}) => create(id, 'native.group.v1', x, y, w, h, extra);
const rectangle = (id, x, y, w, h, fill, extra = {}) => create(id, 'native.rectangle.v1', x, y, w, h, {...extra, parameters: {fill, ...(extra.parameters ?? {})}});
const ellipse = (id, x, y, w, h, fill, extra = {}) => create(id, 'native.ellipse.v1', x, y, w, h, {...extra, parameters: {fill, ...(extra.parameters ?? {})}});
const image = (id, assetId, x, y, w, h, extra = {}) => create(id, 'native.image.v1', x, y, w, h, {...extra, assetSlots: [{slotId: 'source', assetId}], parameters: {fit: 'contain', ...(extra.parameters ?? {})}});
const text = (id, value, x, y, w, h, extra = {}) => create(id, 'native.text.v1', x, y, w, h, {...extra, parameters: {text: value, fontSize: 18, fontFamily: 'monospace', fontWeight: '700', align: 'center', color: '#f8fafc', wrap: false, autoFit: true, minFontSize: 12, padding: 2, ...(extra.parameters ?? {})}});
const button = (id, x, y, w, h, fill, extra = {}) => create(id, 'native.button.v1', x, y, w, h, {...extra, parameters: {fill, ...(extra.parameters ?? {})}});
const mesh3d = (id, parentId, parameters, extra = {}) => create(id, 'native.mesh3d.v1', 0, 0, 10, 10, {parentId, ...extra, parameters});
const model3d = (id, parentId, assetId, parameters, extra = {}) => create(id, 'native.mesh3d.v1', 0, 0, 10, 10, {
  parentId,
  ...extra,
  assetSlots: [{slotId: 'source', assetId}],
  parameters: {primitive: 'model', materialMode: 'lambert', ...parameters},
});
const behavior = (id, componentId, kind, parameters) => ({kind: 'putBehavior', behavior: {id, componentId, kind, parameters}});
const binding = (id, event, actions, condition) => ({kind: 'putBinding', binding: {id, event, actions, ...(condition ? {condition} : {})}});
const variable = (id, initial) => ({kind: 'putVariable', variable: {id, label: id, type: typeof initial === 'boolean' ? 'boolean' : 'number', initial}});
const layout = (componentId, x, y, scaleX = 1, scaleY = 1) => behavior(`${componentId}.layout`, componentId, 'responsive-layout', {x, y, scaleX, scaleY});
const press = componentId => behavior(`${componentId}.press`, componentId, 'press-feedback', {scaleDown: .88, springBackSeconds: .14, liftShadow: true});

async function loadFpsAssets() {
  const [visualPlan, audioPlan] = await Promise.all([
    readFile(resolve(FPS_DIR, 'plan.json'), 'utf8').then(JSON.parse),
    readFile(resolve(FPS_DIR, 'audio-plan.json'), 'utf8').then(JSON.parse),
  ]);
  const packMap = Object.fromEntries(visualPlan.source.packs.map(p => [p.id, p]));
  const assets = [];
  for (const item of visualPlan.files) {
    const bytes = await readFile(resolve(root, item.file));
    const pack = packMap[item.sourcePack];
    assets.push({
      id: item.id,
      mime: item.mime,
      data: bytes,
      rights: `Kenney; CC0-1.0; ${item.sourceUrl}; attribution required: no`,
      provenance: {
        sourceId: item.sourcePack,
        sourceUrl: item.sourceUrl,
        license: 'CC0-1.0',
        licenseFile: pack?.licenseFile ?? 'assets/tora-fps/licenses/starter-kit-fps.txt',
        archiveSha256: item.archiveSha256,
        processing: item.processing,
      },
    });
  }
  for (const cue of audioPlan.files) {
    const bytes = await readFile(resolve(root, cue.file));
    assets.push({
      id: cue.id,
      mime: cue.mime,
      data: bytes,
      rights: cue.rights,
      provenance: cue.provenance,
    });
  }
  return assets;
}

/** Dramatic twilight-sky 3D island diorama for victory & timeout debrief screens. */
function twilightIslandDiorama(sceneId, prefix, {heroModel}) {
  const stageId = `${prefix}.stage`;
  const wrapId = `${prefix}.stage.wrap`;
  return [
    group(wrapId, 0, 0, 390, 700, {sceneId}),
    layout(wrapId, 0, 0, 700 / 390, 390 / 700),
    create(stageId, 'native.stage3d.v1', 0, 0, 390, 700, {
      sceneId,
      parentId: wrapId,
      parameters: {
        skyColor: '#241c4a',
        hemiSkyColor: '#ffe8c2',
        hemiGroundColor: '#5c3f8f',
        hemiIntensity: 1.7,
        sunColor: '#ffd485',
        sunIntensity: 2.35,
        sunX: -6, sunY: 14, sunZ: 10,
        toneMapping: 'neutral',
        shadowsEnabled: true,
        shadowMapSize: '512',
        renderMaxDim: 640,
        envIntensity: 0,
        cameraX: 0, cameraY: 3.1, cameraZ: 6.4, cameraFov: 44,
        landscapeCameraX: 2.4, landscapeCameraY: 2.9, landscapeCameraZ: 6.6, landscapeCameraFov: 34,
        lookAtX: 0, lookAtY: 1.45, lookAtZ: -1.4,
        introLift: 0,
      },
    }),
    // Conquered floating sky island deck (castShadow: false prevents flat-deck shadow acne!)
    model3d(`${prefix}.island`, stageId, 'fps.model.island', {x: 0, y: -.25, z: -1.6, sx: 1.15, sy: 1, sz: 1.15, receiveShadow: true, castShadow: false}, {sceneId}),
    model3d(`${prefix}.wall.l`, stageId, 'fps.model.wall.high', {x: -2.1, y: .28, z: -2.5, ry: .28, sx: .95, sy: .95, sz: .95, castShadow: true, receiveShadow: true}, {sceneId}),
    model3d(`${prefix}.wall.r`, stageId, 'fps.model.wall.low', {x: 1.9, y: .28, z: -2.1, ry: -.24, sx: 1, sy: 1, sz: 1, castShadow: true, receiveShadow: true}, {sceneId}),
    model3d(`${prefix}.grass.a`, stageId, 'fps.model.grass', {x: -1.5, y: .25, z: -.4, ry: .5, sx: 1.25, sy: 1.25, sz: 1.25, castShadow: true}, {sceneId}),
    model3d(`${prefix}.grass.b`, stageId, 'fps.model.grass.sm', {x: 1.6, y: .25, z: -.5, ry: -.7, sx: 1.25, sy: 1.25, sz: 1.25, castShadow: true}, {sceneId}),
    model3d(`${prefix}.cloud.1`, stageId, 'fps.model.cloud', {x: -3.2, y: 4.1, z: -5.8, rx: .2, ry: .4, rz: .18, sx: 1.35, sy: 1.35, sz: 1.35, castShadow: false}, {sceneId}),
    model3d(`${prefix}.cloud.2`, stageId, 'fps.model.cloud', {x: 3.1, y: 3.6, z: -6.4, rx: -.15, ry: -.5, rz: .22, sx: 1.5, sy: 1.5, sz: 1.5, castShadow: false}, {sceneId}),
    behavior(`${prefix}.cloud.osc`, `${prefix}.cloud.1`, 'oscillate-3d', {axis: 'y', amplitude: .18, angularSpeed: 1.1, phase: 0}),
    ...(heroModel === 'blaster' ? [
      // Hero floating twin-barrel sci-fi blaster cleanly framed inside 390x844 & landscape!
      model3d(`${prefix}.hero.gun`, stageId, 'fps.model.blaster', {x: -.18, y: 1.5, z: -1.45, rx: .08, ry: 1.12, rz: -.05, sx: 1.05, sy: 1.05, sz: 1.05, castShadow: true}, {sceneId}),
      behavior(`${prefix}.hero.gun.osc`, `${prefix}.hero.gun`, 'oscillate-3d', {axis: 'y', amplitude: .14, angularSpeed: 2.0, phase: 0}),
    ] : [
      // Hovering security bot close-up with clean clearance below the alert header
      model3d(`${prefix}.hero.bot`, stageId, 'fps.model.enemy', {x: 0, y: 1.38, z: -1.25, ry: .22, sx: 1.38, sy: 1.38, sz: 1.38, castShadow: true}, {sceneId}),
      behavior(`${prefix}.hero.bot.osc`, `${prefix}.hero.bot`, 'oscillate-3d', {axis: 'y', amplitude: .14, angularSpeed: 2.3, phase: 0}),
    ]),
  ];
}

/** Bespoke Sci-Fi Tactical Debrief End Card (Kenney ui-pack-sci-fi + additive plasma starbursts — zero template reuse!). */
function sciFiEndScene({sceneId, prefix, header, subtitle, cta, win, panelAsset, emblemAsset, accentColor, ctaFill, ctaHover, ctaPressed}) {
  return [
    {kind: 'createScene', scene: {id: sceneId, label: header, role: 'end-card'}},
    ...twilightIslandDiorama(sceneId, prefix, {heroModel: win ? 'blaster' : 'bot'}),

    // Top Sci-Fi Blade-Header Debrief Panel (Kenney ui-pack-sci-fi, clear of ad-SDK corners in portrait & landscape)
    group(`${prefix}.header`, 36, 48, 318, 108, {sceneId}),
    layout(`${prefix}.header`, 58, 52, .88, .88),
    image(`${prefix}.header.panel`, panelAsset, 0, 0, 318, 108, {sceneId, parentId: `${prefix}.header`, parameters: {fit: 'stretch'}}),
    text(`${prefix}.header.tag`, header, 16, 7, 178, 22, {sceneId, parentId: `${prefix}.header`, parameters: {align: 'left', fontSize: 13, color: '#ffffff'}}),
    rectangle(`${prefix}.header.screen`, 18, 42, 282, 48, '#0f172ae8', {sceneId, parentId: `${prefix}.header`, parameters: {stroke: accentColor, strokeWidth: 2, radius: 6}}),
    text(`${prefix}.header.sub`, subtitle, 24, 46, 270, 40, {sceneId, parentId: `${prefix}.header`, parameters: {fontSize: 16, color: accentColor}}),

    // Bottom Sci-Fi Octagonal Rank Badge + Metallic Beveled Store CTA (Store CTA ONLY!)
    group(`${prefix}.action`, 42, 470, 306, 174, {sceneId}),
    layout(`${prefix}.action`, 62, 186, .88, .88),
    image(`${prefix}.badge.frame`, 'fps.ui.badge', 113, 0, 80, 80, {sceneId, parentId: `${prefix}.action`, parameters: {fit: 'contain'}}),
    rectangle(`${prefix}.badge.core`, 125, 12, 56, 56, win ? '#064e3be0' : '#7f1d1de0', {sceneId, parentId: `${prefix}.action`, parameters: {stroke: accentColor, strokeWidth: 2, radius: 10}}),
    image(`${prefix}.badge.icon`, emblemAsset, 134, 21, 38, 38, {sceneId, parentId: `${prefix}.action`}),
    behavior(`${prefix}.badge.bob`, `${prefix}.badge.icon`, 'animation', {property: 'y', from: 24, to: 18, seconds: .9, loop: true, easing: 'ease-in-out'}),

    rectangle(`${prefix}.cta.bezel`, 14, 96, 278, 72, '#0f172ae6', {sceneId, parentId: `${prefix}.action`, parameters: {stroke: accentColor, strokeWidth: 2.5, radius: 12}}),
    button(`${prefix}.cta`, 22, 104, 262, 56, ctaFill, {sceneId, parentId: `${prefix}.action`, parameters: {presentation: 'shiny-cta', hoverFill: ctaHover, pressedFill: ctaPressed, stroke: '#f8fafc', strokeWidth: 2.5, radius: 8}}),
    text(`${prefix}.cta.label`, cta, 0, 0, 262, 56, {sceneId, parentId: `${prefix}.cta`, parameters: {fontSize: 22, color: '#081020'}}),
    press(`${prefix}.cta`),
    behavior(`${prefix}.cta.pulse`, `${prefix}.cta`, 'animation', {property: 'scale', from: 1, to: 1.035, seconds: .85, loop: true, easing: 'ease-in-out'}),

    ...(win ? [
      // Additive glowing cyan & gold plasma starbursts + full-screen neon cyber shards!
      group(`${prefix}.burst.l`, 72, 230, 12, 12, {sceneId}),
      layout(`${prefix}.burst.l`, 460, 120, 1, 1),
      group(`${prefix}.burst.r`, 318, 230, 12, 12, {sceneId}),
      layout(`${prefix}.burst.r`, 620, 140, 1, 1),
      group(`${prefix}.burst.c`, 195, 180, 12, 12, {sceneId}),
      layout(`${prefix}.burst.c`, 540, 90, 1, 1),
      behavior(`${prefix}.sparks.l`, `${prefix}.burst.l`, 'emitter', {shape: 'circle', coverage: 'local', count: 22, color: '#38bdf8', speed: 210, lifetime: 1.05, gravity: 110, spread: 360}),
      behavior(`${prefix}.sparks.r`, `${prefix}.burst.r`, 'emitter', {shape: 'circle', coverage: 'local', count: 22, color: '#fde047', speed: 210, lifetime: 1.05, gravity: 110, spread: 360}),
      behavior(`${prefix}.sparks.c`, `${prefix}.burst.c`, 'emitter', {shape: 'circle', coverage: 'local', count: 18, color: '#34d399', speed: 175, lifetime: .95, gravity: 95, spread: 360}),
      behavior(`${prefix}.sparks.screen`, `${prefix}.burst.c`, 'emitter', {shape: 'confetti', coverage: 'screen', count: 28, color: '#38bdf8', color2: '#fde047', color3: '#34d399', speed: 175, lifetime: 2.2, gravity: 150, spread: 360}),
    ] : []),

    binding(`${prefix}.enter`, {kind: 'sceneEnter', sceneId}, [
      {kind: 'animate', behaviorId: `${prefix}.badge.bob`},
      {kind: 'animate', behaviorId: `${prefix}.cta.pulse`},
      ...(win ? [
        {kind: 'emit', behaviorId: `${prefix}.sparks.l`},
        {kind: 'emit', behaviorId: `${prefix}.sparks.r`},
        {kind: 'emit', behaviorId: `${prefix}.sparks.c`},
        {kind: 'emit', behaviorId: `${prefix}.sparks.screen`},
      ] : []),
      {kind: 'playAudio', behaviorId: win ? 'fps.sfx.win' : 'fps.sfx.loss'},
    ]),
    binding(`${prefix}.store`, {kind: 'click', componentId: `${prefix}.cta`}, [{kind: 'store'}]),
  ];
}

export async function createSkyBlasterProject(projectId = 'sky-blaster') {
  const assets = await loadFpsAssets();
  const audioRig = [
    group('fps.sfx', 0, 0, 4, 4, {parameters: {visible: false}}),
    {kind: 'replaceAsset', id: 'fps.sfx', assetId: 'fps.audio.ambient'},
    behavior('fps.sfx.ambient', 'fps.sfx', 'audio', {bus: 'music', role: 'ambient', loop: true, volume: .09, frequency: 220, seconds: 1}),
    ...['blaster', 'hit', 'kill', 'win', 'loss'].flatMap(name => {
      const cfg = {
        blaster: {bus: 'sfx', role: 'tap', volume: .17, cooldownMs: 55, pitchJitter: .04},
        hit: {bus: 'sfx', role: 'match', volume: .19, cooldownMs: 45, pitchJitter: .06},
        kill: {bus: 'stinger', role: 'reward', volume: .25, cooldownMs: 70, pitchJitter: .03},
        win: {bus: 'stinger', role: 'win', volume: .28, cooldownMs: 250, pitchJitter: 0},
        loss: {bus: 'stinger', role: 'loss', volume: .22, cooldownMs: 250, pitchJitter: 0},
      }[name];
      const holderId = `fps.sfx.${name}.host`;
      return [
        group(holderId, 0, 0, 4, 4, {parameters: {visible: false}}),
        {kind: 'replaceAsset', id: holderId, assetId: `fps.audio.${name}`},
        behavior(`fps.sfx.${name}`, holderId, 'audio', {loop: false, frequency: 440, seconds: .4, ...cfg}),
      ];
    }),
  ];

  const assetOps = assets.map(a => ({
    kind: 'registerAsset',
    asset: {
      id: a.id,
      mime: a.mime,
      bytes: a.data.length,
      hash: 'sha256:' + '0'.repeat(64),
      rights: a.rights,
      provenance: 'imported',
    },
  }));
  const ops = [
    ...assetOps,
    ...audioRig,
    variable('fps.kills', 0),
    variable('fps.shots', 0),
    variable('fps.hp', 100),
    variable('fps.wave', 1),
    variable('fps.won', false),
    variable('fps.win.hold', 0),

    // Full-bleed responsive 3D WebGL2 stage (Twilight Synth-Sky floating island arena!)
    group('fps.stage.wrap', 0, 0, 390, 700),
    layout('fps.stage.wrap', 0, 0, 700 / 390, 390 / 700),
    create('fps.stage', 'native.stage3d.v1', 0, 0, 390, 700, {
      parentId: 'fps.stage.wrap',
      parameters: {
        skyColor: '#241c4a',
        hemiSkyColor: '#ffe8c2',
        hemiGroundColor: '#5c3f8f',
        hemiIntensity: 1.65,
        sunColor: '#ffd485',
        sunIntensity: 2.25,
        sunX: -7, sunY: 16, sunZ: 9,
        toneMapping: 'none',
        shadowsEnabled: false,
        renderMaxDim: 512,
        envIntensity: 0,
        cameraX: 0, cameraY: 1.95, cameraZ: 5.2, cameraFov: 70,
        landscapeCameraX: 0, landscapeCameraY: 1.95, landscapeCameraZ: 5.2, landscapeCameraFov: 50,
        lookAtX: 0, lookAtY: 1.95, lookAtZ: -4.0,
        introLift: 0,
      },
    }),

    // Home floating mint-grass island beneath the player
    model3d('fps.island.home', 'fps.stage', 'fps.model.island', {x: 0, y: -.35, z: 4.5, sx: 1.25, sy: 1.0, sz: 1.25, castShadow: false}),

    // Mid-left floating mint island + tall coral cover wall
    model3d('fps.island.left', 'fps.stage', 'fps.model.island', {x: -4.5, y: .45, z: -4.6, ry: .24, sx: 1.08, sy: 1.0, sz: 1.08, castShadow: false}),
    model3d('fps.wall.left', 'fps.stage', 'fps.model.wall.high', {x: -5.8, y: .95, z: -4.3, ry: .24, sx: 1.0, sy: 1.0, sz: 1.0}),
    behavior('fps.wall.left.phys', 'fps.wall.left', 'physics-3d', {mode: 'static', fitColliderFromModel: true, radius: .6, hx: .75, hz: .35, angle: .24, friction: 1, restitution: .5, maxSpeed: 1, boundsX: 12, boundsZ: 12, ramp: false, restSpeed: .1, restDelaySeconds: .25}),
    model3d('fps.grass.left.a', 'fps.stage', 'fps.model.grass', {x: -2.8, y: .95, z: -3.1, ry: .2, sx: 1.1, sy: 1.1, sz: 1.1}),

    // Mid-right floating mint island + low coral barrier
    model3d('fps.island.right', 'fps.stage', 'fps.model.island', {x: 4.5, y: .35, z: -4.8, ry: -.22, sx: 1.08, sy: 1.0, sz: 1.08, castShadow: false}),
    model3d('fps.wall.right', 'fps.stage', 'fps.model.wall.low', {x: 4.65, y: .85, z: -4.2, ry: -.22, sx: 1.0, sy: 1.0, sz: 1.0}),
    behavior('fps.wall.right.phys', 'fps.wall.right', 'physics-3d', {mode: 'static', fitColliderFromModel: true, radius: .6, hx: 1.1, hz: .35, angle: -.22, friction: 1, restitution: .5, maxSpeed: 1, boundsX: 12, boundsZ: 12, ramp: false, restSpeed: .1, restDelaySeconds: .25}),
    model3d('fps.grass.right.a', 'fps.stage', 'fps.model.grass.sm', {x: 2.75, y: .85, z: -3.4, ry: -.5, sx: 1.15, sy: 1.15, sz: 1.15}),

    // Far center floating island + coral battlements
    model3d('fps.island.far', 'fps.stage', 'fps.model.island', {x: 0, y: .6, z: -9.8, ry: .06, sx: 1.18, sy: 1.0, sz: 1.08, castShadow: false}),
    model3d('fps.wall.far.l', 'fps.stage', 'fps.model.wall.high', {x: -2.0, y: 1.1, z: -10.5, ry: .16, sx: 1.05, sy: 1.05, sz: 1.05}),

    // Floating coral jump pads
    model3d('fps.pad.center', 'fps.stage', 'fps.model.pad', {x: 0, y: 1.35, z: -6.2, ry: .05, sx: 1.0, sy: 1.0, sz: 1.0, castShadow: false}),
    behavior('fps.pad.center.osc', 'fps.pad.center', 'oscillate-3d', {axis: 'y', amplitude: .14, angularSpeed: 1.5, phase: 0}),
    model3d('fps.pad.high.r', 'fps.stage', 'fps.model.pad', {x: 3.7, y: 2.6, z: -.9, ry: -.35, sx: .95, sy: .95, sz: .95, castShadow: false}),
    model3d('fps.pad.high.l', 'fps.stage', 'fps.model.pad', {x: -3.9, y: 2.75, z: -1.1, ry: .32, sx: .92, sy: .92, sz: .92, castShadow: false}),

    // Stylized floating twilight clouds
    model3d('fps.cloud.1', 'fps.stage', 'fps.model.cloud', {x: -4.2, y: 5.4, z: -10.5, rx: .32, ry: .55, rz: .22, sx: 1.6, sy: 1.6, sz: 1.6, castShadow: false}),
    model3d('fps.cloud.2', 'fps.stage', 'fps.model.cloud', {x: 1.1, y: 4.9, z: -12.8, rx: -.22, ry: .45, rz: .3, sx: 1.45, sy: 1.45, sz: 1.45, castShadow: false}),
    model3d('fps.cloud.3', 'fps.stage', 'fps.model.cloud', {x: 5.8, y: 4.5, z: -9.2, rx: .2, ry: -.6, rz: -.18, sx: 1.75, sy: 1.75, sz: 1.75, castShadow: false}),
    behavior('fps.cloud.1.osc', 'fps.cloud.1', 'oscillate-3d', {axis: 'y', amplitude: .22, angularSpeed: 1.0, phase: 0}),
    behavior('fps.cloud.2.osc', 'fps.cloud.2', 'oscillate-3d', {axis: 'y', amplitude: .18, angularSpeed: 1.2, phase: 1.4}),
    behavior('fps.cloud.3.osc', 'fps.cloud.3', 'oscillate-3d', {axis: 'y', amplitude: .24, angularSpeed: .9, phase: 2.6}),

    // Authentic First-Person Shooter viewmodel (lower-right hip/shoulder stance angled inward toward the crosshair!)
    mesh3d('fps.gun', 'fps.stage', {primitive: 'group', x: .44, y: -.49, z: -1.32, rx: .07, ry: .31, rz: -.05, attachToCamera: true}),
    model3d('fps.gun.model', 'fps.gun', 'fps.model.blaster', {x: 0, y: 0, z: 0, ry: 3.14159, sx: .48, sy: .48, sz: .48, castShadow: false, receiveShadow: false}),
    behavior('fps.gun.idle', 'fps.gun.model', 'oscillate-3d', {axis: 'y', amplitude: .012, angularSpeed: 2.1, phase: 0}),

    // 2-Wave Assault (6 Flying 3D Security Bots × 4 HP = 24 shots!): Wave 1 visible on Frame 0, Wave 2 arrives at 3 kills!
    ...[
      {idx: 1, x: 0, y: 1.95, z: -3.8, phase: 0, wave: 1},
      {idx: 2, x: -3.1, y: 2.35, z: -4.8, phase: 1.8, wave: 1},
      {idx: 3, x: 2.55, y: 2.65, z: -5.2, phase: 3.5, wave: 1},
      {idx: 4, x: -2.25, y: 2.85, z: -4.4, phase: .8, wave: 2},
      {idx: 5, x: 2.8, y: 2.15, z: -4.2, phase: 2.4, wave: 2},
      {idx: 6, x: .15, y: 3.05, z: -7.1, phase: 4.3, wave: 2},
    ].flatMap(({idx, x, y, z, phase, wave}) => {
      const id = `fps.drone.${idx}`;
      return [
        mesh3d(id, 'fps.stage', {primitive: 'group', x, y, z, ...(wave === 2 ? {visible: false} : {})}),
        model3d(`${id}.model`, id, 'fps.model.enemy', {x: 0, y: -.36, z: 0, sx: 1.15, sy: 1.15, sz: 1.15}),
        behavior(`${id}.state`, id, 'instance-state', {hp: 4, maxHp: 4, value: 1, tag: 'drone', team: 'enemy'}),
        behavior(`${id}.steer`, id, 'steer-3d', {mode: 'chase-camera', speed: .28, stopDistance: 5.2, faceCamera: true, boundsX: 10.5, boundsZ: 10.5}),
        behavior(`${id}.bob`, `${id}.model`, 'oscillate-3d', {axis: 'y', amplitude: .16, angularSpeed: 2.6, phase}),
      ];
    }),

    // Visible 3D Enemy Plasma Projectile prototype (sleek blazing white-gold laser core inside translucent crimson plasma aura!)
    mesh3d('fps.bolt', 'fps.stage', {primitive: 'group', x: 0, y: 1.85, z: -4.4}, {prototype: true}),
    mesh3d('fps.bolt.core', 'fps.bolt', {primitive: 'sphere', x: 0, y: 0, z: 0, sx: .13, sy: .13, sz: .46, color: '#fffbeb', unlit: true}),
    mesh3d('fps.bolt.glow', 'fps.bolt', {primitive: 'sphere', x: 0, y: 0, z: 0, sx: .21, sy: .21, sz: .72, color: '#ff2e63', unlit: true, opacity: .42}),
    behavior('fps.bolt.steer', 'fps.bolt', 'steer-3d', {mode: 'chase-camera', speed: 8.6, stopDistance: .2, faceCamera: true, boundsX: 14, boundsZ: 14}),
    behavior('fps.bolt.impact', 'fps.bolt', 'timer', {seconds: 1.08, repeat: false}),

    // Bespoke Sci-Fi Blade-Header Visor HUD with Target Progress + Player Shield HP bar
    group('fps.hud', 61, 10, 268, 90),
    layout('fps.hud', 216, 8, .88, .88),
    image('fps.hud.panel', 'fps.ui.hud', 0, 0, 268, 90, {parentId: 'fps.hud', parameters: {fit: 'stretch'}}),
    text('fps.title', 'SKY BLASTER', 12, 5, 146, 22, {parentId: 'fps.hud', parameters: {align: 'left', fontSize: 12, color: '#ffffff'}}),
    text('fps.kills.label', '{{fps.kills}}/6', 190, 5, 66, 22, {parentId: 'fps.hud', parameters: {align: 'right', fontSize: 13, color: '#0f172a'}}),
    image('fps.progress.track', 'fps.ui.bar.track', 14, 31, 240, 20, {parentId: 'fps.hud', parameters: {fit: 'stretch'}}),
    image('fps.progress.fill', 'fps.ui.bar.fill', 18, 34, 232, 14, {parentId: 'fps.hud', parameters: {fit: 'stretch'}}),
    behavior('fps.progress.meter', 'fps.progress.fill', 'value-meter', {variableId: 'fps.kills', min: 0, max: 6, axis: 'x', direction: 'positive', smoothingSeconds: .08}),
    text('fps.hp.tag', 'HP', 14, 57, 26, 22, {parentId: 'fps.hud', parameters: {align: 'left', fontSize: 12, color: '#0f172a'}}),
    rectangle('fps.hp.track', 42, 62, 152, 12, '#0f172a', {parentId: 'fps.hud', parameters: {stroke: '#38bdf8', strokeWidth: 1.5, radius: 6}}),
    rectangle('fps.hp.fill', 44, 64, 148, 8, '#10b981', {parentId: 'fps.hud', parameters: {radius: 4}}),
    behavior('fps.hp.meter', 'fps.hp.fill', 'value-meter', {variableId: 'fps.hp', min: 0, max: 100, axis: 'x', direction: 'positive', smoothingSeconds: .1}),
    text('fps.hp.label', '{{fps.hp}}%', 198, 57, 56, 22, {parentId: 'fps.hud', parameters: {align: 'right', fontSize: 12, color: '#047857'}}),
    behavior('fps.hold.timer', 'fps.hud', 'timer', {seconds: .1, repeat: true}),
    behavior('fps.enemy.fire.timer', 'fps.hud', 'timer', {seconds: 2.2, repeat: true}),
    behavior('fps.deadline', 'fps.hud', 'timer', {seconds: 55, repeat: false}),

    // Short sci-fi micro-prompt (auto-hides on first input!)
    group('fps.prompt.wrap', 110, 108, 170, 28),
    layout('fps.prompt.wrap', 265, 96, .88, .88),
    rectangle('fps.prompt.bg', 0, 0, 170, 28, '#0f172ae0', {parentId: 'fps.prompt.wrap', parameters: {stroke: '#38bdf8', strokeWidth: 2, radius: 6}}),
    text('fps.prompt.text', 'AIM & SHOOT', 0, 0, 170, 28, {parentId: 'fps.prompt.wrap', parameters: {fontSize: 12, color: '#38bdf8'}}),

    // Center tactical sci-fi reticle + red lock-on flash + additive plasma spark trails + incoming enemy fire sparks
    group('fps.reticle', 169, 324, 52, 52),
    layout('fps.reticle', 324, 169, 1, 1),
    image('fps.reticle.img', 'fps.icon.crosshair', 4, 4, 44, 44, {parentId: 'fps.reticle'}),
    image('fps.hit.spark', 'fps.icon.hit', 0, 0, 52, 52, {parentId: 'fps.reticle', parameters: {opacity: 0}}),
    behavior('fps.hit.spark.flash', 'fps.hit.spark', 'animation', {property: 'opacity', from: 1, to: 0, seconds: .22, loop: false, easing: 'ease-out'}),
    behavior('fps.reticle.burst', 'fps.reticle', 'emitter', {shape: 'circle', coverage: 'local', count: 18, color: '#38bdf8', speed: 170, lifetime: .36, gravity: 90, spread: 360}),
    behavior('fps.kill.burst.gold', 'fps.reticle', 'emitter', {shape: 'circle', coverage: 'local', count: 22, color: '#fde047', speed: 230, lifetime: .6, gravity: 130, spread: 360}),
    behavior('fps.kill.burst.rose', 'fps.reticle', 'emitter', {shape: 'circle', coverage: 'local', count: 18, color: '#fb7185', speed: 195, lifetime: .55, gravity: 110, spread: 360}),
    behavior('fps.incoming.burst', 'fps.reticle', 'emitter', {shape: 'circle', coverage: 'local', count: 18, color: '#fb7185', speed: 250, lifetime: .35, gravity: 40, spread: 360}),

    // Muzzle flash flare positioned right at the twin-barrel tip
    group('fps.muzzle.wrap', 214, 412, 60, 60),
    layout('fps.muzzle.wrap', 442, 224, .9, .9),
    image('fps.muzzle.img', 'fps.icon.burst', 0, 0, 60, 60, {parentId: 'fps.muzzle.wrap', parameters: {opacity: 0}}),
    behavior('fps.muzzle.flash', 'fps.muzzle.img', 'animation', {property: 'opacity', from: .95, to: 0, seconds: .12, loop: false, easing: 'ease-out'}),

    // Bottom-left sci-fi cyan aim pad (1:1 direct delta aim + drag anywhere on sky)
    group('fps.joy.wrap', 22, 514, 138, 138),
    layout('fps.joy.wrap', 48, 214, .92, .92),
    create('fps.joy', 'native.group.v1', 0, 0, 138, 138, {parentId: 'fps.joy.wrap'}),
    behavior('fps.joy.stick', 'fps.joy', 'virtual-joystick', {mode: 'fixed', radiusPx: 48, deadZone: 0, drawControl: true, baseColor: '#0f172a7a', knobColor: '#38bdf8f0'}),
    behavior('fps.controller', 'fps.stage', 'fps-controller-3d', {
      x: 0, y: 1.95, z: 5.2, yaw: 0, pitch: 0,
      minYaw: -.95, maxYaw: .95, minPitch: -.42, maxPitch: .48,
      moveSpeed: 0, lookSensitivity: .0055, playerRadius: .5, boundsX: 11, boundsZ: 11,
      aimJoystickBehaviorId: 'fps.joy.stick', aimMode: 'delta', lookMode: 'drag', bobAmplitude: 0,
    }),

    // Bottom-right pure ICON-ONLY circular sci-fi trigger button (ZERO text!)
    group('fps.controls.wrap', 270, 540, 92, 92),
    layout('fps.controls.wrap', 558, 236, .94, .94),
    ellipse('fps.fire.halo', 0, 0, 92, 92, '#0f172a99', {parentId: 'fps.controls.wrap', parameters: {stroke: '#38bdf8', strokeWidth: 2.5}}),
    button('fps.fire', 6, 6, 80, 80, '#f43f5e', {parentId: 'fps.controls.wrap', parameters: {presentation: 'flat', hoverFill: '#fb7185', pressedFill: '#be123c', stroke: '#fde047', strokeWidth: 3, radius: 40}}),
    image('fps.fire.icon', 'fps.icon.fire', 17, 17, 46, 46, {parentId: 'fps.fire'}),
    press('fps.fire'),

    // Gentle beckoning tutorial hand on icon-only trigger (auto-hides on first input)
    behavior('fps.tutorial', 'fps.hud', 'tutorial-hand', {targetId: 'fps.fire', mode: 'tap', idleDelaySeconds: .35, hideOnFirstInput: true}),

    // Gameplay bindings
    binding('fps.start', {kind: 'sceneEnter', sceneId: 'scene.play'}, [
      {kind: 'set', variableId: 'fps.kills', value: 0},
      {kind: 'set', variableId: 'fps.shots', value: 0},
      {kind: 'set', variableId: 'fps.hp', value: 100},
      {kind: 'set', variableId: 'fps.wave', value: 1},
      {kind: 'set', variableId: 'fps.won', value: false},
      {kind: 'set', variableId: 'fps.win.hold', value: 0},
      {kind: 'playAudio', behaviorId: 'fps.sfx.ambient'},
    ]),
    binding('fps.joy.start', {kind: 'joystickStart', componentId: 'fps.joy'}, [
      {kind: 'setComponent', componentId: 'fps.prompt.wrap', key: 'visible', value: false},
      {kind: 'playAudio', behaviorId: 'fps.sfx.ambient'},
    ]),

    // Single signature twin-barrel plasma cannon fire binding
    binding('fps.shoot', {kind: 'click', componentId: 'fps.fire'}, [
      {kind: 'add', variableId: 'fps.shots', value: 1},
      {kind: 'setComponent', componentId: 'fps.prompt.wrap', key: 'visible', value: false},
      {kind: 'raycast3d', stageId: 'fps.stage', mode: 'crosshair', maxDistance: 60, targetTeam: 'enemy'},
      {kind: 'animate', behaviorId: 'fps.muzzle.flash'},
      {kind: 'cameraShake', intensity: 3.5, seconds: .08},
      {kind: 'screenFlash', color: '#38bdf8', opacity: .09, seconds: .06},
      {kind: 'playAudio', behaviorId: 'fps.sfx.blaster'},
      {kind: 'playAudio', behaviorId: 'fps.sfx.ambient'},
    ]),

    // Weak enemy return fire: every 2.2s an alive, visible bot fires a glowing 3D crimson plasma bolt straight from its blaster barrel!
    binding('fps.enemy.launch', {kind: 'timer', behaviorId: 'fps.enemy.fire.timer'}, [
      {kind: 'spawnAt3d', prototypeId: 'fps.bolt', fromTeam: 'enemy', offsetX: .52, offsetY: -.02, offsetZ: .42, count: 1},
    ], {all: [{variableId: 'fps.won', op: 'eq', value: false}, {variableId: 'fps.hp', op: 'gt', value: 0}]}),

    // When the visible 3D enemy bolt arrives at the player's visor (~1.08s flight), despawn it & deal a gentle -6 HP glance!
    binding('fps.bolt.hit', {kind: 'timer', behaviorId: 'fps.bolt.impact'}, [
      {kind: 'despawn', target: 'self'},
      {kind: 'compute', variableId: 'fps.hp', op: 'sub', value: 6},
      {kind: 'compute', variableId: 'fps.hp', op: 'clamp', min: 0, max: 100},
      {kind: 'emit', behaviorId: 'fps.incoming.burst'},
      {kind: 'screenFlash', color: '#fb7185', opacity: .15, seconds: .14},
      {kind: 'cameraShake', intensity: 3.5, seconds: .1},
      {kind: 'floatingText', componentId: 'fps.hud', text: '-6 HP', color: '#fb7185', fontSize: 18, risePx: 26, seconds: .55},
      {kind: 'playAudio', behaviorId: 'fps.sfx.hit'},
    ], {all: [{variableId: 'fps.won', op: 'eq', value: false}, {variableId: 'fps.hp', op: 'gt', value: 0}]}),

    // Per-bot Hit & Elimination rewards across both waves (6 bots × 4 HP = 24 shots!)
    ...[1, 2, 3, 4, 5, 6].flatMap(idx => {
      const id = `fps.drone.${idx}`;
      return [
        binding(`fps.hit.${idx}`, {kind: 'raycastHit3d', componentId: id}, [
          {kind: 'modifyInstanceState', target: 'self', componentId: id, field: 'hp', op: 'sub', value: 1},
          {kind: 'animate', behaviorId: 'fps.hit.spark.flash'},
          {kind: 'emit', behaviorId: 'fps.reticle.burst'},
          {kind: 'floatingText', componentId: id, text: 'HIT!', color: '#38bdf8', fontSize: 24, risePx: 40, seconds: .42},
          {kind: 'playAudio', behaviorId: 'fps.sfx.hit'},
        ]),
        binding(`fps.kill.${idx}`, {kind: 'instanceDepleted', componentId: id}, [
          {kind: 'add', variableId: 'fps.kills', value: 1},
          {kind: 'emit', behaviorId: 'fps.kill.burst.gold'},
          {kind: 'emit', behaviorId: 'fps.kill.burst.rose'},
          {kind: 'floatingText', componentId: id, text: 'BOT DOWN!', color: '#fde047', fontSize: 26, risePx: 54, seconds: .68},
          {kind: 'screenFlash', color: '#fde047', opacity: .12, seconds: .1},
          {kind: 'playAudio', behaviorId: 'fps.sfx.kill'},
          {kind: 'setComponent', componentId: id, key: 'visible', value: false},
        ]),
      ];
    }),

    // Wave 2 reinforcements arrive after clearing the first 3 bots!
    binding('fps.wave2.spawn', {kind: 'variableChange', variableId: 'fps.kills'}, [
      {kind: 'set', variableId: 'fps.wave', value: 2},
      {kind: 'setComponent', componentId: 'fps.drone.4', key: 'visible', value: true},
      {kind: 'setComponent', componentId: 'fps.drone.5', key: 'visible', value: true},
      {kind: 'setComponent', componentId: 'fps.drone.6', key: 'visible', value: true},
      {kind: 'emit', behaviorId: 'fps.reticle.burst'},
      {kind: 'screenFlash', color: '#38bdf8', opacity: .14, seconds: .16},
      {kind: 'floatingText', componentId: 'fps.reticle', text: 'WAVE 2!', color: '#38bdf8', fontSize: 28, risePx: 48, seconds: .9},
    ], {all: [{variableId: 'fps.kills', op: 'eq', value: 3}, {variableId: 'fps.wave', op: 'eq', value: 1}]}),

    binding('fps.win.trigger', {kind: 'variableChange', variableId: 'fps.kills'}, [
      {kind: 'set', variableId: 'fps.won', value: true},
      {kind: 'set', variableId: 'fps.win.hold', value: 0},
    ], {variableId: 'fps.kills', op: 'gte', value: 6}),
    binding('fps.win.tick', {kind: 'timer', behaviorId: 'fps.hold.timer'}, [
      {kind: 'add', variableId: 'fps.win.hold', value: .1},
    ], {variableId: 'fps.won', op: 'eq', value: true}),
    binding('fps.win.go', {kind: 'variableChange', variableId: 'fps.win.hold'}, [
      {kind: 'changeScene', sceneId: 'scene.win'},
    ], {all: [{variableId: 'fps.won', op: 'eq', value: true}, {variableId: 'fps.win.hold', op: 'gte', value: .8}]}),
    binding('fps.hp.zero', {kind: 'variableChange', variableId: 'fps.hp'}, [
      {kind: 'changeScene', sceneId: 'scene.timeout'},
    ], {all: [{variableId: 'fps.hp', op: 'lte', value: 0}, {variableId: 'fps.won', op: 'eq', value: false}]}),
    binding('fps.timeout.go', {kind: 'timer', behaviorId: 'fps.deadline'}, [
      {kind: 'changeScene', sceneId: 'scene.timeout'},
    ], {variableId: 'fps.won', op: 'eq', value: false}),

    // Unique Sci-Fi Tactical Debrief Victory & Timeout End Cards
    ...sciFiEndScene({
      sceneId: 'scene.win',
      prefix: 'win',
      header: 'MISSION CLEAR',
      subtitle: '6 / 6 BOTS CLEARED',
      cta: 'PLAY NOW',
      win: true,
      panelAsset: 'fps.ui.win',
      emblemAsset: 'fps.icon.medal',
      accentColor: '#34d399',
      ctaFill: '#38bdf8',
      ctaHover: '#7dd3fc',
      ctaPressed: '#0284c7',
    }),
    ...sciFiEndScene({
      sceneId: 'scene.timeout',
      prefix: 'to',
      header: 'SECTOR ALERT',
      subtitle: '{{fps.kills}} / 6 BOTS CLEARED',
      cta: 'PLAY NOW',
      win: false,
      panelAsset: 'fps.ui.timeout',
      emblemAsset: 'fps.icon.warning',
      accentColor: '#fb7185',
      ctaFill: '#fde047',
      ctaHover: '#fef08a',
      ctaPressed: '#eab308',
    }),
  ];

  ops.forEach((op, idx) => { if (op.kind === 'createComponent') op.component.order = idx; });
  const base = emptyProject({id: projectId, name: 'Sky Blaster 3D', androidUrl: 'https://play.google.com/store/apps/details?id=com.tora.skyblaster'});
  base.base.storeUrl = 'https://play.google.com/store/apps/details?id=com.tora.skyblaster';
  let project = base;
  for (let start = 0; start < ops.length; start += 240) {
    project = applyOperations(project, ops.slice(start, start + 240)).project;
  }
  project.creativeBrief.goal = 'Sky Blaster 3D — Twilight-sky WebGL2 first-person shooter with Kenney Starter-Kit-FPS 3D GLB models, authentic twin-barrel FPS viewmodel, icon-only circular trigger, Kenney UI Pack Sci-Fi HUD, additive plasma spark VFX, and unique Juhani Junkala & Kenney Sci-Fi audio.';
  return {project, assets};
}

export async function authorSkyBlasterThroughService(service, projectId = 'sky-blaster') {
  const {project: original, assets} = await createSkyBlasterProject(projectId);
  const created = await service.create({id: projectId, name: 'Sky Blaster 3D', androidUrl: original.base.storeUrl});
  const operations = [];
  for (const asset of assets) {
    const metadata = await registerSourceBytes(resolve(service.store.root, projectId), {
      id: asset.id,
      mime: asset.mime,
      rights: asset.rights,
      optimize: 'none',
    }, asset.data, {provenance: JSON.stringify(asset.provenance)});
    const record = {...metadata};
    delete record.optimization;
    operations.push({kind: 'registerAsset', asset: {...record, rights: asset.rights}});
  }
  const seen = new Set();
  for (const key of ['scenes', 'components', 'variables', 'gameplay', 'events', 'eventBindings']) {
    for (const record of original[key]) {
      if (key === 'scenes' && record.id === 'scene.play') continue;
      if (seen.has(record.id)) continue;
      seen.add(record.id);
      if (key === 'scenes') operations.push({kind: 'createScene', scene: record});
      else if (key === 'components') operations.push({kind: 'createComponent', component: record});
      else if (key === 'variables') operations.push({kind: 'putVariable', variable: record});
      else if (key === 'gameplay') operations.push({kind: 'putBehavior', behavior: record});
      else if (key === 'events') operations.push({kind: 'putEvent', event: record});
      else {
        const {eventId, ...bindingRecord} = record;
        operations.push({kind: 'putBinding', binding: {...bindingRecord, event: original.events.find(ev => ev.id === eventId)}});
      }
    }
  }
  let expected = {revisionId: created.revisionId, contentHash: created.contentHash};
  for (let start = 0; start < operations.length; start += 240) {
    const slice = operations.slice(start, start + 240);
    const envelope = {format: 'tora-transaction-1', expected, operations: slice};
    const preview = await service.preview(projectId, envelope);
    const committed = await service.transact(projectId, {...envelope, previewDigest: preview.previewDigest});
    expected = {revisionId: committed.revisionId, contentHash: committed.contentHash};
  }
  return service.read(projectId);
}
