import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import process from 'node:process';
import {emptyProject, applyOperations} from '../lean/native/document.mjs';
import {registerSourceBytes} from '../lean/native/assets.mjs';
import {ProjectStore} from '../lean/project-store.mjs';
import {EditorState} from '../lean/editor-state.mjs';
import {NativeService} from '../lean/native/service.mjs';
import {exportProjectFile} from '../lean/native/local-bundle.mjs';

const root = resolve(import.meta.dirname, '../..');
const VAULT_DIR = resolve(root, 'assets/tora-vault');
const HALF_PI = Number((Math.PI / 2).toFixed(4));
const PI = Number(Math.PI.toFixed(4));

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
const image = (id, assetId, x, y, w, h, extra = {}) => create(id, 'native.image.v1', x, y, w, h, {...extra, assetSlots: [{slotId: 'source', assetId}], parameters: {fit: 'contain', ...(extra.parameters ?? {})}});
const text = (id, value, x, y, w, h, extra = {}) => create(id, 'native.text.v1', x, y, w, h, {...extra, parameters: {text: value, fontSize: 18, fontFamily: 'monospace', fontWeight: '700', align: 'center', color: '#f8fafc', wrap: false, autoFit: true, minFontSize: 12, padding: 2, ...(extra.parameters ?? {})}});
const button = (id, x, y, w, h, fill, extra = {}) => create(id, 'native.button.v1', x, y, w, h, {...extra, parameters: {fill, ...(extra.parameters ?? {})}});
const mesh3d = (id, parentId, parameters, extra = {}) => create(id, 'native.mesh3d.v1', 0, 0, 10, 10, {parentId, ...extra, parameters});
const behavior = (id, componentId, kind, parameters) => ({kind: 'putBehavior', behavior: {id, componentId, kind, parameters}});
const binding = (id, event, actions, condition) => ({kind: 'putBinding', binding: {id, event, actions, ...(condition ? {condition} : {})}});
const variable = (id, initial) => ({kind: 'putVariable', variable: {id, label: id, type: typeof initial === 'boolean' ? 'boolean' : 'number', initial}});
const layout = (componentId, x, y, scaleX = 1, scaleY = 1, extra = {}) => behavior(`${componentId}.layout`, componentId, 'responsive-layout', {x, y, scaleX, scaleY, ...extra});
const press = componentId => behavior(`${componentId}.press`, componentId, 'press-feedback', {scaleDown: .9, springBackSeconds: .14, liftShadow: true});

async function loadVaultAssets() {
  const [visualPlan, audioPlan] = await Promise.all([
    readFile(resolve(VAULT_DIR, 'plan.json'), 'utf8').then(JSON.parse),
    readFile(resolve(VAULT_DIR, 'audio-plan.json'), 'utf8').then(JSON.parse),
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
        licenseFile: pack?.licenseFile ?? 'assets/tora-fps/licenses/ui-pack-sci-fi.txt',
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

/** 12 deadlock-free directional 3D arrow lock plates across all 6 faces (2 per face). */
export const VAULT_ARROWS = [
  // Front (+Z): vertical split, slides +X
  {id: 'arrow.f.r', varId: 'vault.c.fr', blockerVarId: null, x: 0.41, y: 0, z: 1.03, rx: 0, ry: 0, rz: 0, axis: 'x', dir: 1, color: '#06b6d4', spark: '#2dd4bf'},
  {id: 'arrow.f.l', varId: 'vault.c.fl', blockerVarId: 'vault.c.fr', x: -0.41, y: 0, z: 1.03, rx: 0, ry: 0, rz: 0, axis: 'x', dir: 1, color: '#f59e0b', spark: '#fbbf24'},
  // Right (+X): horizontal split, slides +Y
  {id: 'arrow.r.t', varId: 'vault.c.rt', blockerVarId: null, x: 1.03, y: 0.41, z: 0, rx: 0, ry: HALF_PI, rz: HALF_PI, axis: 'y', dir: 1, color: '#8b5cf6', spark: '#c4b5fd'},
  {id: 'arrow.r.b', varId: 'vault.c.rb', blockerVarId: 'vault.c.rt', x: 1.03, y: -0.41, z: 0, rx: 0, ry: HALF_PI, rz: HALF_PI, axis: 'y', dir: 1, color: '#38bdf8', spark: '#7dd3fc'},
  // Top (+Y): depth split, slides -Z
  {id: 'arrow.t.b', varId: 'vault.c.tb', blockerVarId: null, x: 0, y: 1.03, z: -0.41, rx: -HALF_PI, ry: 0, rz: HALF_PI, axis: 'z', dir: -1, color: '#10b981', spark: '#34d399'},
  {id: 'arrow.t.f', varId: 'vault.c.tf', blockerVarId: 'vault.c.tb', x: 0, y: 1.03, z: 0.41, rx: -HALF_PI, ry: 0, rz: HALF_PI, axis: 'z', dir: -1, color: '#fbbf24', spark: '#fde68a'},
  // Left (-X): horizontal split, slides -Y
  {id: 'arrow.l.b', varId: 'vault.c.lb', blockerVarId: null, x: -1.03, y: -0.41, z: 0, rx: 0, ry: -HALF_PI, rz: -HALF_PI, axis: 'y', dir: -1, color: '#14b8a6', spark: '#5eead4'},
  {id: 'arrow.l.t', varId: 'vault.c.lt', blockerVarId: 'vault.c.lb', x: -1.03, y: 0.41, z: 0, rx: 0, ry: -HALF_PI, rz: -HALF_PI, axis: 'y', dir: -1, color: '#fb923c', spark: '#fdba74'},
  // Back (-Z): vertical split, slides -X
  {id: 'arrow.b.l', varId: 'vault.c.bl', blockerVarId: null, x: -0.41, y: 0, z: -1.03, rx: 0, ry: PI, rz: 0, axis: 'x', dir: -1, color: '#0ea5e9', spark: '#7dd3fc'},
  {id: 'arrow.b.r', varId: 'vault.c.br', blockerVarId: 'vault.c.bl', x: 0.41, y: 0, z: -1.03, rx: 0, ry: PI, rz: 0, axis: 'x', dir: -1, color: '#a78bfa', spark: '#ddd6fe'},
  // Bottom (-Y): vertical split, slides +X
  {id: 'arrow.d.r', varId: 'vault.c.dr', blockerVarId: null, x: 0.41, y: -1.03, z: 0, rx: HALF_PI, ry: 0, rz: 0, axis: 'x', dir: 1, color: '#34d399', spark: '#6ee7b7'},
  {id: 'arrow.d.l', varId: 'vault.c.dl', blockerVarId: 'vault.c.dr', x: -0.41, y: -1.03, z: 0, rx: HALF_PI, ry: 0, rz: 0, axis: 'x', dir: 1, color: '#f59e0b', spark: '#fde047'},
];

function buildVaultCoreMeshes(stageId, prefix, sceneId, {veinColor = '#10b981', bodyColor = '#0f172a', cornerColor = '#334155', scale = 1} = {}) {
  const s = v => Number((v * scale).toFixed(4));
  const corners = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const tag = `${sx > 0 ? 'p' : 'n'}${sy > 0 ? 'p' : 'n'}${sz > 0 ? 'p' : 'n'}`;
        corners.push(mesh3d(`${prefix}.corner.${tag}`, `${prefix}.core`, {
          primitive: 'box',
          x: s(sx * 0.85), y: s(sy * 0.85), z: s(sz * 0.85),
          sx: s(0.24), sy: s(0.24), sz: s(0.24),
          color: cornerColor, materialMode: 'standard', roughnessScale: 0.45, metalnessScale: 1.8, castShadow: true, receiveShadow: true,
        }, {sceneId}));
      }
    }
  }
  return [
    mesh3d(`${prefix}.core`, stageId, {primitive: 'group', x: 0, y: 0, z: 0}, {sceneId}),
    mesh3d(`${prefix}.core.body`, `${prefix}.core`, {
      primitive: 'box', sx: s(1.84), sy: s(1.84), sz: s(1.84),
      color: bodyColor, materialMode: 'standard', roughnessScale: 0.65, metalnessScale: 1.4, castShadow: true, receiveShadow: true,
    }, {sceneId}),
    mesh3d(`${prefix}.vein.x`, `${prefix}.core`, {primitive: 'box', sx: s(1.87), sy: s(0.075), sz: s(1.87), color: veinColor, unlit: true}, {sceneId}),
    mesh3d(`${prefix}.vein.y`, `${prefix}.core`, {primitive: 'box', sx: s(0.075), sy: s(1.87), sz: s(1.87), color: veinColor, unlit: true}, {sceneId}),
    mesh3d(`${prefix}.vein.z`, `${prefix}.core`, {primitive: 'box', sx: s(1.87), sy: s(1.87), sz: s(0.075), color: veinColor, unlit: true}, {sceneId}),
    ...corners,
  ];
}

function buildArrowTile(arrow, stageId, sceneId) {
  const baseVal = arrow[arrow.axis];
  const slideTarget = Number((baseVal + arrow.dir * 3.8).toFixed(3));
  const nudgeFrom = Number((baseVal + arrow.dir * 0.14).toFixed(3));
  const freeCondition = arrow.blockerVarId
    ? {all: [{variableId: arrow.varId, op: 'eq', value: false}, {variableId: arrow.blockerVarId, op: 'eq', value: true}]}
    : {variableId: arrow.varId, op: 'eq', value: false};
  const blockedCondition = arrow.blockerVarId
    ? {all: [{variableId: arrow.varId, op: 'eq', value: false}, {variableId: arrow.blockerVarId, op: 'eq', value: false}]}
    : null;

  return [
    variable(arrow.varId, false),
    mesh3d(arrow.id, stageId, {
      primitive: 'group',
      x: arrow.x, y: arrow.y, z: arrow.z,
      rx: arrow.rx, ry: arrow.ry, rz: arrow.rz,
    }, {sceneId}),
    // Machined titanium outer frame bezel
    mesh3d(`${arrow.id}.rim`, arrow.id, {
      primitive: 'box', x: 0, y: 0, z: -0.02, sx: 0.76, sy: 1.50, sz: 0.16,
      color: '#1e293b', materialMode: 'standard', roughnessScale: 0.5, metalnessScale: 1.6, castShadow: true, receiveShadow: true,
    }, {sceneId}),
    // Satin PBR jewel plate
    mesh3d(`${arrow.id}.plate`, arrow.id, {
      primitive: 'box', x: 0, y: 0, z: 0.015, sx: 0.68, sy: 1.42, sz: 0.19,
      color: arrow.color, materialMode: 'standard', roughnessScale: 0.38, metalnessScale: 0.65, castShadow: true, receiveShadow: true,
    }, {sceneId}),
    // Crisp glowing white directional 3D arrow shaft (points +X in local space)
    mesh3d(`${arrow.id}.shaft`, arrow.id, {
      primitive: 'box', x: -0.10, y: 0, z: 0.135, sx: 0.28, sy: 0.20, sz: 0.065,
      color: '#f8fafc', unlit: true,
    }, {sceneId}),
    // Crisp sculpted 3D arrowhead cone (points strictly +X via rz: -HALF_PI)
    mesh3d(`${arrow.id}.head`, arrow.id, {
      primitive: 'cylinder', radiusTop: 0, radiusBottom: 0.25, openEnded: false,
      x: 0.14, y: 0, z: 0.135, rx: 0, ry: 0, rz: -HALF_PI, sx: 0.96, sy: 0.28, sz: 0.19,
      color: '#ffffff', unlit: true,
    }, {sceneId}),

    // Slide-out & opacity fade animations + 3D contact spark emitter
    behavior(`${arrow.id}.slide`, arrow.id, 'animation', {property: arrow.axis, from: baseVal, to: slideTarget, seconds: 0.26, loop: false, fromCurrent: true, easing: 'ease-in'}),
    behavior(`${arrow.id}.fade`, arrow.id, 'animation', {property: 'opacity', from: 1, to: 0, seconds: 0.26, loop: false, easing: 'ease-in'}),
    behavior(`${arrow.id}.spark`, arrow.id, 'emitter', {
      origin: 'contact-3d', coverage: 'local', shape: 'circle', count: 14,
      color: arrow.spark, color2: '#ffffff', color3: '#fde047',
      speed: 170, lifetime: 0.45, gravity: 240, spread: 360,
    }),
    ...(blockedCondition ? [
      behavior(`${arrow.id}.nudge`, arrow.id, 'animation', {property: arrow.axis, from: nudgeFrom, to: baseVal, seconds: 0.18, loop: false, easing: 'back-out'}),
    ] : []),

    // Release binding (clear arrow)
    binding(`${arrow.id}.release`, {kind: 'click', componentId: arrow.id}, [
      {kind: 'set', variableId: arrow.varId, value: true},
      {kind: 'add', variableId: 'vault.cleared', value: 1},
      {kind: 'animate', behaviorId: `${arrow.id}.slide`},
      {kind: 'animate', behaviorId: `${arrow.id}.fade`},
      {kind: 'emit', behaviorId: `${arrow.id}.spark`},
      {kind: 'playAudio', behaviorId: 'vault.sfx.release'},
      {kind: 'floatingText', componentId: arrow.id, text: 'UNLOCKED', color: '#6ee7b7', fontSize: 18, risePx: 42, seconds: 0.55},
    ], freeCondition),

    // Blocked binding (unlimited tries — NEVER causes a loss!)
    ...(blockedCondition ? [
      binding(`${arrow.id}.blocked`, {kind: 'click', componentId: arrow.id}, [
        {kind: 'animate', behaviorId: `${arrow.id}.nudge`},
        {kind: 'cameraShake', intensity: 4, seconds: 0.14},
        {kind: 'screenFlash', color: '#f43f5e', opacity: 0.14, seconds: 0.14},
        {kind: 'playAudio', behaviorId: 'vault.sfx.blocked'},
        {kind: 'floatingText', componentId: arrow.id, text: 'BLOCKED', color: '#fda4af', fontSize: 16, risePx: 34, seconds: 0.55},
      ], blockedCondition),
    ] : []),
  ];
}

function buildEndScene({sceneId, prefix, header, subtitle, cta, win, panelAsset, emblemAsset, accentColor, ctaFill, ctaHover, ctaPressed}) {
  const stageId = `${prefix}.stage`;
  const wrapId = `${prefix}.stage.wrap`;
  const diorama = win ? [
    // Radiant unlocked emerald Vault Core levitating and spinning inside holographic gyro rings
    mesh3d(`${prefix}.hero`, stageId, {primitive: 'group', x: 0, y: 0.12, z: 0}, {sceneId}),
    mesh3d(`${prefix}.gem.outer`, `${prefix}.hero`, {
      primitive: 'box', sx: 0.96, sy: 0.96, sz: 0.96, rx: 0.62, ry: 0.78, rz: 0.45,
      color: '#10b981', materialMode: 'standard', roughnessScale: 0.22, metalnessScale: 1.5, castShadow: true,
    }, {sceneId}),
    mesh3d(`${prefix}.gem.core`, `${prefix}.hero`, {
      primitive: 'box', sx: 0.92, sy: 0.92, sz: 0.92, rx: -0.52, ry: 0.18, rz: -0.68,
      color: '#34d399', materialMode: 'standard', roughnessScale: 0.15, metalnessScale: 1.2, castShadow: true,
    }, {sceneId}),
    mesh3d(`${prefix}.gyro.a`, `${prefix}.hero`, {
      primitive: 'ring', innerRadius: 0.98, radiusTop: 1.12, rx: 0.45, ry: 0.25, color: '#2dd4bf', doubleSide: true, unlit: true,
    }, {sceneId}),
    mesh3d(`${prefix}.gyro.b`, `${prefix}.hero`, {
      primitive: 'ring', innerRadius: 1.18, radiusTop: 1.28, rx: -0.78, ry: 0.9, color: '#fbbf24', doubleSide: true, unlit: true,
    }, {sceneId}),
    mesh3d(`${prefix}.pedestal`, stageId, {
      primitive: 'ring', innerRadius: 1.05, radiusTop: 1.4, y: -1.35, rx: -HALF_PI, color: '#34d399', opacity: 0.42, doubleSide: true, unlit: true,
    }, {sceneId}),
    behavior(`${prefix}.hero.spin`, `${prefix}.hero`, 'animation', {property: 'ry', from: 0, to: 6.2832, seconds: 4.4, loop: true, easing: 'linear'}),
    behavior(`${prefix}.hero.bob`, `${prefix}.hero`, 'oscillate-3d', {axis: 'y', amplitude: 0.14, angularSpeed: 2.1, phase: 0}),
  ] : [
    // Moody crimson sealed vault cube slowly turning in lockdown lighting
    ...buildVaultCoreMeshes(stageId, prefix, sceneId, {veinColor: '#f43f5e', bodyColor: '#1a1020', cornerColor: '#4c1d32', scale: 0.82}),
    mesh3d(`${prefix}.lock.front`, `${prefix}.core`, {
      primitive: 'box', x: 0, y: 0, z: 0.84, sx: 1.25, sy: 0.42, sz: 0.16,
      color: '#e11d48', materialMode: 'standard', roughnessScale: 0.35, metalnessScale: 0.9,
    }, {sceneId}),
    mesh3d(`${prefix}.lock.right`, `${prefix}.core`, {
      primitive: 'box', x: 0.84, y: 0, z: 0, sx: 0.16, sy: 0.42, sz: 1.25,
      color: '#fb7185', materialMode: 'standard', roughnessScale: 0.35, metalnessScale: 0.9,
    }, {sceneId}),
    mesh3d(`${prefix}.alert.ring`, stageId, {
      primitive: 'ring', innerRadius: 1.28, radiusTop: 1.54, y: -1.35, rx: -HALF_PI, color: '#f43f5e', opacity: 0.46, doubleSide: true, unlit: true,
    }, {sceneId}),
    behavior(`${prefix}.cube.spin`, `${prefix}.core`, 'animation', {property: 'ry', from: 0.45, to: 6.7332, seconds: 7.5, loop: true, easing: 'linear'}),
    behavior(`${prefix}.cube.bob`, `${prefix}.core`, 'oscillate-3d', {axis: 'y', amplitude: 0.1, angularSpeed: 1.6, phase: 0}),
  ];

  return [
    {kind: 'createScene', scene: {id: sceneId, label: header, role: 'end-card'}},
    group(wrapId, 0, 0, 390, 700, {sceneId}),
    layout(wrapId, 0, 0, 700 / 390, 390 / 700),
    create(stageId, 'native.stage3d.v1', 0, 0, 390, 700, {
      sceneId,
      parentId: wrapId,
      parameters: {
        skyColor: win ? '#071b20' : '#190b16',
        hemiSkyColor: win ? '#ccfbf1' : '#fecdd3',
        hemiGroundColor: win ? '#0f172a' : '#2a0d1c',
        hemiIntensity: 1.75,
        sunColor: win ? '#fef3c7' : '#fda4af',
        sunIntensity: 2.35,
        sunX: 6, sunY: 11, sunZ: 9,
        toneMapping: 'aces',
        shadowsEnabled: true,
        shadowMapSize: '512',
        renderMaxDim: 640,
        envIntensity: 1.0,
        cameraX: 0, cameraY: 1.6, cameraZ: 5.8, cameraFov: 42,
        landscapeCameraX: 0.8, landscapeCameraY: 1.35, landscapeCameraZ: 7.0, landscapeCameraFov: 36,
        lookAtX: 0, lookAtY: 0.05, lookAtZ: 0,
        introLift: 0,
      },
    }),
    ...diorama,

    // Top Sci-Fi Debrief Header Panel (clear of ad-SDK corners in both portrait & landscape)
    group(`${prefix}.header`, 36, 48, 318, 108, {sceneId}),
    layout(`${prefix}.header`, 4, 24, 0.80, 0.80),
    image(`${prefix}.header.panel`, panelAsset, 0, 0, 318, 108, {sceneId, parentId: `${prefix}.header`, parameters: {fit: 'stretch'}}),
    text(`${prefix}.header.tag`, header, 16, 7, 196, 22, {sceneId, parentId: `${prefix}.header`, parameters: {align: 'left', fontSize: 13, color: '#ffffff'}}),
    rectangle(`${prefix}.header.screen`, 18, 42, 282, 48, '#0b1220ea', {sceneId, parentId: `${prefix}.header`, parameters: {stroke: accentColor, strokeWidth: 2, radius: 6}}),
    text(`${prefix}.header.sub`, subtitle, 24, 46, 270, 40, {sceneId, parentId: `${prefix}.header`, parameters: {fontSize: 15, color: accentColor}}),

    // Bottom Emblem + Shiny Pulsing Store CTA (Store CTA ONLY, zero replay buttons)
    group(`${prefix}.action`, 42, 470, 306, 174, {sceneId}),
    layout(`${prefix}.action`, 8, 160, 0.80, 0.80),
    image(`${prefix}.badge.frame`, 'vault.ui.badge', 113, 0, 80, 80, {sceneId, parentId: `${prefix}.action`, parameters: {fit: 'contain'}}),
    rectangle(`${prefix}.badge.core`, 125, 12, 56, 56, win ? '#064e3be6' : '#7f1d1de6', {sceneId, parentId: `${prefix}.action`, parameters: {stroke: accentColor, strokeWidth: 2, radius: 10}}),
    image(`${prefix}.badge.icon`, emblemAsset, 134, 21, 38, 38, {sceneId, parentId: `${prefix}.action`}),
    behavior(`${prefix}.badge.bob`, `${prefix}.badge.icon`, 'animation', {property: 'y', from: 24, to: 18, seconds: 0.9, loop: true, easing: 'ease-in-out'}),

    rectangle(`${prefix}.cta.bezel`, 14, 96, 278, 72, '#0b1220ea', {sceneId, parentId: `${prefix}.action`, parameters: {stroke: accentColor, strokeWidth: 2.5, radius: 12}}),
    button(`${prefix}.cta`, 22, 104, 262, 56, ctaFill, {sceneId, parentId: `${prefix}.action`, parameters: {presentation: 'shiny-cta', hoverFill: ctaHover, pressedFill: ctaPressed, stroke: '#f8fafc', strokeWidth: 2.5, radius: 8}}),
    text(`${prefix}.cta.label`, cta, 0, 0, 262, 56, {sceneId, parentId: `${prefix}.cta`, parameters: {fontSize: 22, color: '#081020'}}),
    press(`${prefix}.cta`),
    behavior(`${prefix}.cta.pulse`, `${prefix}.cta`, 'animation', {property: 'scale', from: 1, to: 1.035, seconds: 0.85, loop: true, easing: 'ease-in-out'}),

    ...(win ? [
      group(`${prefix}.burst.l`, 72, 230, 12, 12, {sceneId}),
      layout(`${prefix}.burst.l`, 460, 120, 1, 1),
      group(`${prefix}.burst.r`, 318, 230, 12, 12, {sceneId}),
      layout(`${prefix}.burst.r`, 620, 140, 1, 1),
      group(`${prefix}.burst.c`, 195, 180, 12, 12, {sceneId}),
      layout(`${prefix}.burst.c`, 540, 90, 1, 1),
      behavior(`${prefix}.sparks.l`, `${prefix}.burst.l`, 'emitter', {shape: 'circle', coverage: 'local', count: 22, color: '#2dd4bf', speed: 210, lifetime: 1.05, gravity: 110, spread: 360}),
      behavior(`${prefix}.sparks.r`, `${prefix}.burst.r`, 'emitter', {shape: 'circle', coverage: 'local', count: 22, color: '#fde047', speed: 210, lifetime: 1.05, gravity: 110, spread: 360}),
      behavior(`${prefix}.sparks.c`, `${prefix}.burst.c`, 'emitter', {shape: 'circle', coverage: 'local', count: 18, color: '#34d399', speed: 175, lifetime: 0.95, gravity: 95, spread: 360}),
      behavior(`${prefix}.sparks.screen`, `${prefix}.burst.c`, 'emitter', {shape: 'confetti', coverage: 'screen', count: 32, color: '#2dd4bf', color2: '#fde047', color3: '#34d399', speed: 185, lifetime: 2.2, gravity: 145, spread: 360}),
    ] : []),

    binding(`${prefix}.enter`, {kind: 'sceneEnter', sceneId}, [
      {kind: 'animate', behaviorId: win ? `${prefix}.hero.spin` : `${prefix}.cube.spin`},
      {kind: 'animate', behaviorId: `${prefix}.badge.bob`},
      {kind: 'animate', behaviorId: `${prefix}.cta.pulse`},
      ...(win ? [
        {kind: 'emit', behaviorId: `${prefix}.sparks.l`},
        {kind: 'emit', behaviorId: `${prefix}.sparks.r`},
        {kind: 'emit', behaviorId: `${prefix}.sparks.c`},
        {kind: 'emit', behaviorId: `${prefix}.sparks.screen`},
      ] : []),
      {kind: 'playAudio', behaviorId: win ? 'vault.sfx.win' : 'vault.sfx.loss'},
    ]),
    binding(`${prefix}.store`, {kind: 'click', componentId: `${prefix}.cta`}, [{kind: 'store'}]),
  ];
}

export async function createVectorVaultProject(projectId = 'vector-vault') {
  const assets = await loadVaultAssets();
  const assetOps = assets.map(a => ({
    kind: 'registerAsset',
    asset: {
      id: a.id,
      hash: `sha256:${'0'.repeat(64)}`,
      mime: a.mime,
      bytes: a.data.length,
      rights: a.rights,
    },
  }));

  const ops = [
    ...assetOps,
    variable('vault.cleared', 0),
    variable('vault.time_left', 45),

    // Hidden audio hosts (one unique asset per role)
    group('vault.sfx.ambient.host', 0, 0, 4, 4, {assetSlots: [{slotId: 'source', assetId: 'vault.audio.ambient'}], parameters: {visible: false}}),
    behavior('vault.sfx.ambient', 'vault.sfx.ambient.host', 'audio', {bus: 'music', loop: true, volume: 0.14, frequency: 440, seconds: 0.2, role: 'ambient'}),
    group('vault.sfx.release.host', 0, 0, 4, 4, {assetSlots: [{slotId: 'source', assetId: 'vault.audio.release'}], parameters: {visible: false}}),
    behavior('vault.sfx.release', 'vault.sfx.release.host', 'audio', {bus: 'sfx', loop: false, volume: 0.32, frequency: 660, seconds: 0.2, cooldownMs: 40, pitchVariableId: 'vault.cleared', pitchStep: 0.8, role: 'reward'}),
    group('vault.sfx.blocked.host', 0, 0, 4, 4, {assetSlots: [{slotId: 'source', assetId: 'vault.audio.blocked'}], parameters: {visible: false}}),
    behavior('vault.sfx.blocked', 'vault.sfx.blocked.host', 'audio', {bus: 'sfx', loop: false, volume: 0.28, frequency: 220, seconds: 0.15, cooldownMs: 80, role: 'reject'}),
    group('vault.sfx.win.host', 0, 0, 4, 4, {assetSlots: [{slotId: 'source', assetId: 'vault.audio.win'}], parameters: {visible: false}}),
    behavior('vault.sfx.win', 'vault.sfx.win.host', 'audio', {bus: 'stinger', loop: false, volume: 0.36, frequency: 880, seconds: 0.5, role: 'win'}),
    group('vault.sfx.loss.host', 0, 0, 4, 4, {assetSlots: [{slotId: 'source', assetId: 'vault.audio.loss'}], parameters: {visible: false}}),
    behavior('vault.sfx.loss', 'vault.sfx.loss.host', 'audio', {bus: 'stinger', loop: false, volume: 0.34, frequency: 260, seconds: 0.5, role: 'loss'}),

    // Full-bleed 3D WebGL2 Orbit Stage
    group('vault.stage.wrap', 0, 0, 390, 700),
    layout('vault.stage.wrap', 0, 0, 700 / 390, 390 / 700),
    create('vault.stage', 'native.stage3d.v1', 0, 0, 390, 700, {
      parentId: 'vault.stage.wrap',
      parameters: {
        skyColor: '#0c1424',
        hemiSkyColor: '#dbeafe',
        hemiGroundColor: '#1e293b',
        hemiIntensity: 1.65,
        sunColor: '#fff6e0',
        sunIntensity: 2.35,
        sunX: 7, sunY: 11, sunZ: 9,
        toneMapping: 'aces',
        shadowsEnabled: false,
        shadowMapSize: '512',
        renderMaxDim: 512,
        envIntensity: 1.0,
        cameraX: 4.0, cameraY: 3.1, cameraZ: 5.5, cameraFov: 40,
        landscapeCameraX: 3.6, landscapeCameraY: 2.8, landscapeCameraZ: 4.9, landscapeCameraFov: 38,
        lookAtX: 0, lookAtY: 0, lookAtZ: 0,
        introLift: 0,
      },
    }),
    behavior('vault.orbit', 'vault.stage', 'orbit-3d', {
      targetX: 0, targetY: 0, targetZ: 0,
      yaw: 0.62, pitch: 0.42,
      distance: 7.8, landscapeDistance: 8.2,
      minPitch: -1.32, maxPitch: 1.32,
      minDistance: 4.5, maxDistance: 12.0,
      dragSensitivity: 0.0095, zoomSensitivity: 0.008, damping: 14, dragThresholdPx: 7,
      autoRotateSpeed: 0, keyboardStep: 0.30,
    }),

    // Holographic pedestal rings beneath the floating cube
    mesh3d('vault.ring.inner', 'vault.stage', {
      primitive: 'ring', innerRadius: 1.68, radiusTop: 1.94, y: -1.92, rx: -HALF_PI,
      color: '#10b981', opacity: 0.42, doubleSide: true, unlit: true,
    }),
    mesh3d('vault.ring.outer', 'vault.stage', {
      primitive: 'ring', innerRadius: 2.12, radiusTop: 2.20, y: -1.92, rx: -HALF_PI,
      color: '#38bdf8', opacity: 0.28, doubleSide: true, unlit: true,
    }),

    // Central Obsidian & Emerald Vault Core + 12 Directional Arrow Lock Plates
    ...buildVaultCoreMeshes('vault.stage', 'vault', 'scene.play'),
    ...VAULT_ARROWS.flatMap(arrow => buildArrowTile(arrow, 'vault.stage', 'scene.play')),

    // Opening tap hint on the immediately clear front-right arrow
    behavior('vault.tutorial', 'vault.stage', 'tutorial-hand', {
      targetId: 'arrow.f.r', mode: 'tap', idleDelaySeconds: 0.75, hideOnFirstInput: true,
    }),

    // Countdown tick (every 1s) & Timeout-only deadline timer (45s -> scene.timeout)
    behavior('vault.tick', 'vault.stage', 'timer', {seconds: 1, repeat: true}),
    behavior('vault.deadline', 'vault.stage', 'timer', {seconds: 45, repeat: false}),

    // Top Sci-Fi HUD (centered clear of ad-SDK corners in both portrait & landscape)
    group('vault.hud', 61, 12, 268, 86),
    layout('vault.hud', 221, 8, 0.96, 0.96),
    image('vault.hud.panel', 'vault.ui.hud', 0, 0, 268, 86, {parentId: 'vault.hud', parameters: {fit: 'stretch'}}),
    text('vault.hud.title', 'VECTOR VAULT', 12, 5, 152, 22, {parentId: 'vault.hud', parameters: {align: 'left', fontSize: 12, color: '#ffffff'}}),
    text('vault.hud.timer', '{{vault.time_left}}s', 180, 5, 64, 22, {parentId: 'vault.hud', parameters: {align: 'right', fontSize: 13, color: '#0f172a'}}),
    image('vault.hud.bar.track', 'vault.ui.bar.track', 14, 32, 240, 20, {parentId: 'vault.hud', parameters: {fit: 'stretch'}}),
    image('vault.hud.bar.fill', 'vault.ui.bar.fill', 18, 35, 232, 14, {parentId: 'vault.hud', parameters: {fit: 'stretch'}}),
    behavior('vault.hud.meter', 'vault.hud.bar.fill', 'value-meter', {variableId: 'vault.cleared', min: 0, max: 12, axis: 'x', direction: 'positive', smoothingSeconds: 0.12}),
    text('vault.hud.progress', 'LOCKS {{vault.cleared}} / 12', 14, 57, 240, 22, {parentId: 'vault.hud', parameters: {align: 'center', fontSize: 12, color: '#0f172a'}}),

    // Sleek Bottom Instruction Pill (clear of bottom corners)
    group('vault.hint', 45, 636, 300, 34),
    layout('vault.hint', 200, 344, 1, 1),
    rectangle('vault.hint.bg', 0, 0, 300, 34, '#0f172ae0', {parentId: 'vault.hint', parameters: {stroke: '#2dd4bf', strokeWidth: 2, radius: 10}}),
    text('vault.hint.text', 'DRAG TO ORBIT • TAP CLEAR ARROWS', 6, 0, 288, 34, {parentId: 'vault.hint', parameters: {fontSize: 12, color: '#e2e8f0'}}),

    // Scene lifecycle & outcome bindings
    binding('vault.play.enter', {kind: 'sceneEnter', sceneId: 'scene.play'}, [
      {kind: 'playAudio', behaviorId: 'vault.sfx.ambient'},
    ]),
    binding('vault.countdown.step', {kind: 'timer', behaviorId: 'vault.tick'}, [
      {kind: 'compute', variableId: 'vault.time_left', op: 'sub', value: 1},
      {kind: 'compute', variableId: 'vault.time_left', op: 'clamp', min: 0, max: 45},
    ], {variableId: 'vault.time_left', op: 'gt', value: 0}),
    binding('vault.timeout.enter', {kind: 'timer', behaviorId: 'vault.deadline'}, [
      {kind: 'changeScene', sceneId: 'scene.timeout'},
    ], {variableId: 'vault.cleared', op: 'lt', value: 12}),
    binding('vault.win.trigger', {kind: 'variableChange', variableId: 'vault.cleared'}, [
      {kind: 'changeScene', sceneId: 'scene.win', delaySeconds: 0.45},
    ], {variableId: 'vault.cleared', op: 'gte', value: 12}),

    // Win End Card ("VAULT OPEN")
    ...buildEndScene({
      sceneId: 'scene.win',
      prefix: 'win',
      header: 'VAULT OPEN',
      subtitle: 'ALL 12 LOCKS CLEARED',
      cta: 'PLAY NOW',
      win: true,
      panelAsset: 'vault.ui.win',
      emblemAsset: 'vault.icon.medal',
      accentColor: '#34d399',
      ctaFill: '#34d399',
      ctaHover: '#6ee7b7',
      ctaPressed: '#10b981',
    }),

    // Timeout-Only Lose End Card ("VAULT SEALED")
    ...buildEndScene({
      sceneId: 'scene.timeout',
      prefix: 'timeout',
      header: 'VAULT SEALED',
      subtitle: "TIME'S UP • {{vault.cleared}} / 12 CLEARED",
      cta: 'PLAY NOW',
      win: false,
      panelAsset: 'vault.ui.timeout',
      emblemAsset: 'vault.icon.warning',
      accentColor: '#fb7185',
      ctaFill: '#fde047',
      ctaHover: '#fef08a',
      ctaPressed: '#eab308',
    }),
  ];

  ops.forEach((op, idx) => { if (op.kind === 'createComponent') op.component.order = idx; });
  const base = emptyProject({id: projectId, name: 'Vector Vault 3D', androidUrl: 'https://play.google.com/store/apps/details?id=com.tora.vectorvault'});
  base.base.storeUrl = 'https://play.google.com/store/apps/details?id=com.tora.vectorvault';
  let project = base;
  for (let start = 0; start < ops.length; start += 240) {
    project = applyOperations(project, ops.slice(start, start + 240)).project;
  }
  project.creativeBrief.goal = 'Vector Vault 3D — Interactive 3D WebGL2 6-face cube arrow puzzle built natively on tora-native with orbit-3d drag/zoom camera, depth-aware 3D tap picking, unlimited tries with timeout-only vault seal loss, celebratory emerald core win scene, and CC0 sci-fi UI & audio.';
  return {project, assets};
}

export async function authorVectorVaultThroughService(service, projectId = 'vector-vault') {
  const {project: original, assets} = await createVectorVaultProject(projectId);
  const created = await service.create({id: projectId, name: 'Vector Vault 3D', androidUrl: original.base.storeUrl});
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

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const tmpDir = await mkdtemp(resolve(root, 'reports/author-vault-'));
  try {
    const store = new ProjectStore(tmpDir);
    const service = new NativeService(store, new EditorState(store));
    await authorVectorVaultThroughService(service, 'vector-vault');
    const bundle = await exportProjectFile(service, 'vector-vault');
    const serialized = typeof bundle === 'string' ? bundle : JSON.stringify(bundle);
    const outPath = resolve(root, 'source/showcase/vector-vault.tora.json');
    await writeFile(outPath, serialized, 'utf8');
    globalThis.console.log(`Wrote ${outPath} (${serialized.length} bytes)`);
  } finally {
    await rm(tmpDir, {recursive: true, force: true});
  }
}
