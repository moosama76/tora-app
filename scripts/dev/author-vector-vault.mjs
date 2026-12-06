import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname, resolve} from 'node:path';
import {component, emptyProject, validateDocument} from '../lean/native/document.mjs';
import {projectBundle} from '../lean/native/project-bundle.mjs';
import {analyzeAudio} from '../lean/native/audio-analysis.mjs';

const PROJECT_ID = 'vector-vault';
const STORE_URL = 'https://apps.apple.com/us/app/cube-arrow-arrow-cube-escape/id6812476616';
const OUTPUT_FILE = resolve('source/showcase/vector-vault.tora.json');
const ASSET_PLAN_FILE = resolve('assets/tora-vault/plan.json');
const AUDIO_PLAN_FILE = resolve('assets/tora-vault/audio-plan.json');

const tx = (x = 0, y = 0, sx = 1, sy = 1) => [sx, 0, 0, sy, x, y];
const behavior = (id, componentId, kind, parameters) => ({id, componentId, kind, parameters});

// Exact 36 winding routes across 6 faces from Vector Vault • Cube Maze (game.js)
const ROUTE_COLORS = ['#c1b7ff', '#8eeaf3', '#ffcb86', '#dccaff', '#f6a8bb', '#a5b7ff'];
const FACE_SPEC = [
  {id: 'front', turn: 0},
  {id: 'right', turn: 1},
  {id: 'back', turn: 2},
  {id: 'left', turn: 3},
  {id: 'top', turn: 2},
  {id: 'bottom', turn: 3},
];
const FRONT_ROUTES = [
  [[0, 8], [0, 2], [2, 2], [2, 5], [4, 5], [4, 4], [5, 4]],
  [[2, 0], [8, 0], [8, 2], [7, 2], [7, 5], [9, 5], [9, 3]],
  [[2, 8], [4, 8], [4, 7], [8, 7], [8, 8], [10, 8], [10, 10], [6, 10], [6, 9], [3, 9]],
  [[1, 4], [1, 7], [2, 7]],
  [[1, 0], [1, 1], [4, 1], [4, 2], [6, 2], [6, 3]],
  [[5, 6], [10, 6], [10, 2], [9, 2], [9, 1], [10, 1]],
];
const ALTERNATE_ROUTES = [
  [[1, 9], [1, 1], [3, 1], [3, 3], [5, 3], [5, 1], [7, 1]],
  [[2, 8], [2, 5], [4, 5], [4, 7], [7, 7], [7, 5], [9, 5], [9, 0]],
  [[3, 9], [5, 9], [5, 10], [9, 10], [9, 8], [10, 8], [10, 6]],
  [[0, 9], [0, 0], [7, 0]],
  [[3, 8], [6, 8], [6, 9], [8, 9], [8, 8], [8, 6], [9, 6]],
  [[2, 2], [2, 4], [8, 4], [8, 2], [7, 2]],
];
const HALF_TURN_ROUTES = [
  [[0, 6], [0, 2], [4, 2], [4, 0], [7, 0], [7, 2]],
  [[2, 8], [2, 4], [5, 4], [5, 6], [8, 6], [8, 4], [10, 4]],
  [[0, 10], [6, 10], [6, 8], [10, 8], [10, 10]],
  [[0, 0], [3, 0], [3, 1], [1, 1]],
  [[8, 0], [10, 0], [10, 2], [8, 2], [8, 3], [10, 3]],
  [[3, 9], [5, 9], [5, 8], [4, 8], [4, 7], [7, 7]],
];
const FACE_LAYOUTS = [FRONT_ROUTES, ALTERNATE_ROUTES, HALF_TURN_ROUTES, ALTERNATE_ROUTES, FRONT_ROUTES, HALF_TURN_ROUTES];

function rotateGridPoint([x, y], turn) {
  let rx = x, ry = y;
  for (let i = 0; i < turn; i++) [rx, ry] = [10 - ry, rx];
  return [rx, ry];
}

const CUBE_PATHS = FACE_SPEC.flatMap((face, faceIndex) =>
  FACE_LAYOUTS[faceIndex].map((route, routeIndex) => ({
    id: `${face.id}-${routeIndex}`,
    face: face.id,
    color: ROUTE_COLORS[routeIndex],
    points: route.map(pt => rotateGridPoint(pt, face.turn)),
  })),
);

const SPRITE_SPECS = [
  {id: 'asset.bg.play', file: 'assets/tora-vault/sprites/bg-play.jpg', mime: 'image/jpeg', kind: 'generated-ui'},
  {id: 'asset.bg.win', file: 'assets/tora-vault/sprites/bg-win.jpg', mime: 'image/jpeg', kind: 'generated-ui'},
  {id: 'asset.bg.loss', file: 'assets/tora-vault/sprites/bg-loss.jpg', mime: 'image/jpeg', kind: 'generated-ui'},
  {id: 'asset.halo.win', file: 'assets/tora-vault/sprites/halo-win.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.halo.loss', file: 'assets/tora-vault/sprites/halo-loss.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.dial.win', file: 'assets/tora-vault/sprites/dial-win.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.dial.loss', file: 'assets/tora-vault/sprites/dial-loss.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.core.atlas', file: 'assets/tora-vault/sprites/core-atlas.png', mime: 'image/png', kind: 'original-art'},
  {id: 'asset.core.sealed', file: 'assets/tora-vault/sprites/core-atlas-sealed.png', mime: 'image/png', kind: 'original-art-derived'},
  {id: 'asset.divider.play', file: 'assets/tora-vault/sprites/divider-play.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.divider.loss', file: 'assets/tora-vault/sprites/divider-loss.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.meter.track', file: 'assets/tora-vault/sprites/meter-track-36.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.meter.fill', file: 'assets/tora-vault/sprites/meter-fill-36.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.timer.normal', file: 'assets/tora-vault/sprites/timer-bar-normal.png', mime: 'image/png', kind: 'generated-ui'},
  {id: 'asset.timer.urgent', file: 'assets/tora-vault/sprites/timer-bar-urgent.png', mime: 'image/png', kind: 'generated-ui'},
];

const AUDIO_SPECS = [
  {id: 'vault.audio.ambient', role: 'ambient', file: 'assets/tora-vault/audio/ambient.mp3', sourceFile: 'vault-loop.mp3'},
  {id: 'vault.audio.release', role: 'reward', file: 'assets/tora-vault/audio/release.mp3', sourceFile: 'release.wav'},
  {id: 'vault.audio.blocked', role: 'reject', file: 'assets/tora-vault/audio/blocked.mp3', sourceFile: 'blocked.wav'},
  {id: 'vault.audio.win', role: 'win', file: 'assets/tora-vault/audio/win.mp3', sourceFile: 'victory.wav'},
  {id: 'vault.audio.loss', role: 'loss', file: 'assets/tora-vault/audio/loss.mp3', sourceFile: 'timeout.wav'},
];

const ORIGINAL_RIGHTS = 'Vector Vault Cube Maze original project artwork and audio; licensed for Tora showcase and playable distribution.';

async function writeAssetPlans() {
  const spriteFiles = [];
  for (const spec of SPRITE_SPECS) {
    const bytes = await readFile(resolve(spec.file));
    const hash = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
    spriteFiles.push({
      id: spec.id,
      mime: spec.mime,
      file: spec.file,
      bytes: bytes.length,
      sha256: hash,
      sourcePack: 'vector-vault-original',
      processing: {kind: spec.kind},
    });
  }
  await writeFile(
    ASSET_PLAN_FILE,
    JSON.stringify({
      format: 'tora-native-3d-asset-plan-1',
      source: {
        id: 'vector-vault-original',
        author: 'Vector Vault • Cube Maze',
        license: 'Project-Original',
        attributionRequired: false,
      },
      visualDirection: 'Original Vector Vault Cube Maze aesthetic: deep midnight-indigo radial glow, precision 72-tick orbital dial rings, dark slate-indigo chamfered 3D cube with 36 pastel-neon winding multi-segment arrow paths, 4x4 octagonal gold/violet vault core sprite sheet, and warm gold PLAY NOW CTA.',
      files: spriteFiles,
    }, null, 2) + '\n',
  );

  const audioFiles = [];
  for (const spec of AUDIO_SPECS) {
    const bytes = await readFile(resolve(spec.file));
    const hash = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
    const analysis = await analyzeAudio(new Uint8Array(bytes), 'audio/mpeg');
    audioFiles.push({
      id: spec.id,
      role: spec.role,
      file: spec.file,
      mime: 'audio/mpeg',
      bytes: bytes.length,
      sha256: hash,
      durationSec: analysis.durationSec,
      trimmedDurationSec: analysis.trimmedDurationSec,
      pitchContour: analysis.pitchContour,
      peakDbfs: analysis.peakDbfs,
      rights: ORIGINAL_RIGHTS,
      provenance: {
        sourceId: 'vector-vault-original-audio',
        sourceFiles: [spec.sourceFile],
        license: 'Project-Original',
        tool: spec.sourceFile.endsWith('.mp3') ? 'Original MP3' : 'GStreamer lamemp3enc',
      },
    });
  }
  await writeFile(
    AUDIO_PLAN_FILE,
    JSON.stringify({format: 'tora-game-audio-plan-1', files: audioFiles}, null, 2) + '\n',
  );
  return {spriteFiles, audioFiles};
}

async function authorVectorVault() {
  const {spriteFiles, audioFiles} = await writeAssetPlans();
  const project = emptyProject({id: PROJECT_ID, name: 'Vector Vault • Cube Maze', androidUrl: STORE_URL});
  const assetRecords = [];
  const assetData = {};
  for (const item of spriteFiles) {
    const bytes = await readFile(resolve(item.file));
    assetData[item.sha256] = bytes.toString('base64');
    assetRecords.push({
      id: item.id,
      hash: item.sha256,
      mime: item.mime,
      bytes: item.bytes,
      rights: ORIGINAL_RIGHTS,
      provenance: `${item.file} (${item.processing.kind})`,
    });
  }
  for (const item of audioFiles) {
    const bytes = await readFile(resolve(item.file));
    assetData[item.sha256] = bytes.toString('base64');
    assetRecords.push({
      id: item.id,
      hash: item.sha256,
      mime: item.mime,
      bytes: item.bytes,
      rights: item.rights,
      provenance: `${item.file} (${item.provenance.sourceFiles[0]})`,
    });
  }

  project.revisionId = 'rev-vector-vault-cube-maze';
  project.creativeBrief.goal = 'Vector Vault';
  project.base.storeUrl = STORE_URL;
  project.base.startScene = 'scene.play';
  project.assets = assetRecords;

  project.scenes = [
    {id: 'scene.play', label: 'Vector Vault', role: 'interactive'},
    {id: 'scene.win', label: 'Vault Open', role: 'end-card'},
    {id: 'scene.timeout', label: 'Vault Sealed', role: 'end-card'},
  ];

  project.variables = [
    {id: 'vault.cleared', label: 'Paths Cleared', type: 'number', initial: 0},
    {id: 'vault.total', label: 'Total Paths', type: 'number', initial: CUBE_PATHS.length},
    {id: 'vault.time_left', label: 'Seconds Left', type: 'number', initial: 60},
    {id: 'vault.warn_ticks', label: 'Blocked Hint Ticks', type: 'number', initial: 0},
  ];

  const components = [];
  const gameplay = [];
  const events = [];
  const eventBindings = [];

  const addBackdrop = (sceneId, prefix, bgAssetId) => {
    components.push(
      component({
        id: `${prefix}.bg`,
        label: 'Backdrop Group',
        contract: 'native.group.v1',
        sceneId,
        order: 0,
        transform: tx(0, 0),
        parameters: {width: 390, height: 700},
      }),
      component({
        id: `${prefix}.bg.fill`,
        label: 'Night Base',
        contract: 'native.rectangle.v1',
        sceneId,
        parentId: `${prefix}.bg`,
        order: 0,
        transform: tx(0, 0),
        parameters: {width: 390, height: 700, fill: '#0a0e20', stroke: '#0a0e20', strokeWidth: 0, radius: 0},
      }),
      component({
        id: `${prefix}.bg.glow`,
        label: 'Radial Glow',
        contract: 'native.image.v1',
        sceneId,
        parentId: `${prefix}.bg`,
        order: 1,
        transform: tx(0, 0),
        parameters: {width: 390, height: 700, fit: 'cover'},
        assetSlots: [{slotId: 'source', assetId: bgAssetId}],
      }),
    );
    gameplay.push(
      behavior(`${prefix}.bg.resp`, `${prefix}.bg`, 'responsive-layout', {
        x: 0,
        y: 0,
        scaleX: 700 / 390,
        scaleY: 390 / 700,
        respectSafeArea: false,
      }),
    );
  };

  // =========================================================================
  // SCENE 1: PLAY — 36-path chamfered 3D cube maze + clean Vector Vault HUD
  // =========================================================================
  addBackdrop('scene.play', 'play', 'asset.bg.play');

  // Cube Arena (portrait centered between title & HUD; landscape left column)
  components.push(
    component({
      id: 'vault.arena',
      label: 'Cube Arena',
      contract: 'native.group.v1',
      sceneId: 'scene.play',
      order: 2,
      transform: tx(0, 114),
      parameters: {width: 390, height: 426},
    }),
    component({
      id: 'vault.stage',
      label: '3D Cube Maze',
      contract: 'native.stage3d.v1',
      sceneId: 'scene.play',
      parentId: 'vault.arena',
      order: 0,
      transform: tx(0, 0),
      parameters: {
        width: 390,
        height: 426,
        skyColor: '#0a0e20',
        hemiSkyColor: '#d0d4ff',
        hemiGroundColor: '#11162c',
        hemiIntensity: 1.0,
        sunColor: '#ffffff',
        sunIntensity: 1.0,
        sunX: -4,
        sunY: 8,
        sunZ: 8,
        cameraX: 0,
        cameraY: 0,
        cameraZ: 6.8,
        cameraFov: 36,
        landscapeCameraX: 0,
        landscapeCameraY: 0,
        landscapeCameraZ: 6.8,
        landscapeCameraFov: 36,
        lookAtX: 0,
        lookAtY: 0,
        lookAtZ: 0,
      },
    }),
  );
  gameplay.push(
    behavior('vault.arena.resp', 'vault.arena', 'responsive-layout', {
      x: 16,
      y: 2,
      scaleX: 0.9,
      scaleY: 0.9,
      respectSafeArea: false,
    }),
    behavior('vault.orbit', 'vault.stage', 'orbit-3d', {
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      yaw: 0.57,
      pitch: 0.40,
      distance: 6.8,
      landscapeDistance: 6.8,
      minPitch: -1.45,
      maxPitch: 1.45,
      minDistance: 5.76,
      maxDistance: 8.72,
      dragSensitivity: 0.011,
      zoomSensitivity: 0.008,
      damping: 18,
      dragThresholdPx: 6,
      autoRotateSpeed: 0,
      keyboardStep: 0.32,
    }),
    behavior('vault.maze', 'vault.stage', 'cube-maze-3d', {
      gridSize: 10,
      chamfer: 0.915,
      domain: 0.778,
      paths: CUBE_PATHS,
      highlightPathId: 'front-2',
      clearedVariableId: 'vault.cleared',
      totalVariableId: 'vault.total',
      travelSeconds: 0.54,
      flashSeconds: 0.43,
      haloColor: '#6462ab69',
      ringColor: '#a49ee744',
      outlineColor: '#0e142e',
      blockedColor: '#ff9a9d',
      dotColor: '#adb7e225',
      showDialRings: true,
    }),
  );

  // Header: thin lavender rule + VECTOR VAULT (no heavy box!)
  components.push(
    component({
      id: 'vault.header',
      label: 'Header',
      contract: 'native.group.v1',
      sceneId: 'scene.play',
      order: 10,
      transform: tx(25, 58),
      parameters: {width: 340, height: 54},
    }),
    component({
      id: 'vault.rule',
      label: 'Header Rule',
      contract: 'native.image.v1',
      sceneId: 'scene.play',
      parentId: 'vault.header',
      order: 0,
      transform: tx(134, 0),
      parameters: {width: 72, height: 2, fit: 'stretch'},
      assetSlots: [{slotId: 'source', assetId: 'asset.divider.play'}],
    }),
    component({
      id: 'vault.title',
      label: 'Title',
      contract: 'native.text.v1',
      sceneId: 'scene.play',
      parentId: 'vault.header',
      order: 1,
      transform: tx(0, 12),
      parameters: {
        width: 340,
        height: 42,
        text: 'VECTOR VAULT',
        fontSize: 38,
        fontFamily: 'sans-serif',
        fontWeight: '900',
        align: 'center',
        color: '#f5f0ff',
        wrap: false,
        autoFit: true,
        minFontSize: 24,
        padding: 2,
      },
    }),
  );
  gameplay.push(
    behavior('vault.header.resp', 'vault.header', 'responsive-layout', {
      x: 386,
      y: 104,
      scaleX: 0.88,
      scaleY: 0.88,
      respectSafeArea: false,
    }),
  );

  // Bottom Status HUD: Hint + 36-segment progress bar + 60s countdown bar
  components.push(
    component({
      id: 'vault.hud',
      label: 'Puzzle Status',
      contract: 'native.group.v1',
      sceneId: 'scene.play',
      order: 11,
      transform: tx(25, 548),
      parameters: {width: 340, height: 86},
    }),
    component({
      id: 'vault.hint',
      label: 'Hint Copy',
      contract: 'native.text.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 0,
      transform: tx(0, 0),
      parameters: {
        width: 340,
        height: 24,
        text: 'DRAG TO ROTATE',
        fontSize: 15,
        fontFamily: 'sans-serif',
        fontWeight: '700',
        align: 'center',
        color: '#cfd1ec',
        wrap: false,
        autoFit: true,
        minFontSize: 12,
        padding: 2,
      },
    }),
    component({
      id: 'vault.meter.track',
      label: 'Progress Track (36)',
      contract: 'native.image.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 1,
      transform: tx(12, 32),
      parameters: {width: 250, height: 13, fit: 'stretch'},
      assetSlots: [{slotId: 'source', assetId: 'asset.meter.track'}],
    }),
    component({
      id: 'vault.meter.clip',
      label: 'Progress Fill Mask',
      contract: 'native.group.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 2,
      transform: tx(12, 32),
      parameters: {width: 250, height: 13, clip: true},
    }),
    component({
      id: 'vault.meter.fill',
      label: 'Progress Fill (36)',
      contract: 'native.image.v1',
      sceneId: 'scene.play',
      parentId: 'vault.meter.clip',
      order: 0,
      transform: tx(0, 0),
      parameters: {width: 250, height: 13, fit: 'stretch'},
      assetSlots: [{slotId: 'source', assetId: 'asset.meter.fill'}],
    }),
    component({
      id: 'vault.count',
      label: 'Progress Readout',
      contract: 'native.text.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 3,
      transform: tx(268, 28),
      parameters: {
        width: 60,
        height: 20,
        text: '{{vault.cleared}} / 36',
        fontSize: 14,
        fontFamily: 'sans-serif',
        fontWeight: '700',
        align: 'right',
        color: '#a6a9ce',
        wrap: false,
        autoFit: true,
        minFontSize: 12,
        padding: 1,
      },
    }),
    component({
      id: 'vault.timer.track',
      label: 'Countdown Track',
      contract: 'native.rectangle.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 4,
      transform: tx(34, 62),
      parameters: {width: 226, height: 4, fill: '#1c2341', stroke: '#1c2341', strokeWidth: 0, radius: 2},
    }),
    component({
      id: 'vault.timer.clip',
      label: 'Countdown Fill Mask',
      contract: 'native.group.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 5,
      transform: tx(34, 62),
      parameters: {width: 226, height: 4, clip: true},
    }),
    component({
      id: 'vault.timer.fill',
      label: 'Countdown Fill',
      contract: 'native.image.v1',
      sceneId: 'scene.play',
      parentId: 'vault.timer.clip',
      order: 0,
      transform: tx(0, 0),
      parameters: {width: 226, height: 4, fit: 'stretch'},
      assetSlots: [{slotId: 'source', assetId: 'asset.timer.normal'}],
    }),
    component({
      id: 'vault.timer.text',
      label: 'Countdown Text',
      contract: 'native.text.v1',
      sceneId: 'scene.play',
      parentId: 'vault.hud',
      order: 6,
      transform: tx(268, 54),
      parameters: {
        width: 44,
        height: 20,
        text: '{{vault.time_left}}s',
        fontSize: 14,
        fontFamily: 'sans-serif',
        fontWeight: '700',
        align: 'right',
        color: '#b8bde0',
        wrap: false,
        autoFit: true,
        minFontSize: 12,
        padding: 1,
      },
    }),
  );
  gameplay.push(
    behavior('vault.hud.resp', 'vault.hud', 'responsive-layout', {
      x: 386,
      y: 184,
      scaleX: 0.88,
      scaleY: 0.88,
      respectSafeArea: false,
    }),
    behavior('vault.meter.beh', 'vault.meter.clip', 'value-meter', {
      variableId: 'vault.cleared',
      min: 0,
      max: CUBE_PATHS.length,
      axis: 'x',
      direction: 'positive',
      smoothingSeconds: 0.06,
      mode: 'clip',
    }),
    behavior('vault.timer.beh', 'vault.timer.clip', 'value-meter', {
      variableId: 'vault.time_left',
      min: 0,
      max: 60,
      axis: 'x',
      direction: 'positive',
      smoothingSeconds: 0.14,
      mode: 'clip',
    }),
    behavior('vault.clock', 'vault.hud', 'timer', {seconds: 1, repeat: true}),
    behavior('vault.deadline', 'vault.hud', 'timer', {seconds: 60, repeat: false}),
    behavior('vault.warn.clock', 'vault.hud', 'timer', {seconds: 0.45, repeat: true}),
  );

  // Audio hosts on scene.play
  components.push(
    component({id: 'vault.audio.ambient.host', label: 'Ambient Music', contract: 'native.group.v1', sceneId: 'scene.play', order: 20, transform: tx(0, 0), parameters: {width: 0, height: 0, visible: false}, assetSlots: [{slotId: 'source', assetId: 'vault.audio.ambient'}]}),
    component({id: 'vault.audio.release.host', label: 'Release SFX', contract: 'native.group.v1', sceneId: 'scene.play', order: 21, transform: tx(0, 0), parameters: {width: 0, height: 0, visible: false}, assetSlots: [{slotId: 'source', assetId: 'vault.audio.release'}]}),
    component({id: 'vault.audio.blocked.host', label: 'Blocked SFX', contract: 'native.group.v1', sceneId: 'scene.play', order: 22, transform: tx(0, 0), parameters: {width: 0, height: 0, visible: false}, assetSlots: [{slotId: 'source', assetId: 'vault.audio.blocked'}]}),
  );
  gameplay.push(
    behavior('vault.sfx.ambient', 'vault.audio.ambient.host', 'audio', {bus: 'music', loop: true, volume: 0.18, frequency: 440, seconds: 0.2, cooldownMs: 0, role: 'ambient'}),
    behavior('vault.sfx.release', 'vault.audio.release.host', 'audio', {bus: 'sfx', loop: false, volume: 0.34, frequency: 660, seconds: 0.2, cooldownMs: 35, pitchJitter: 0.03, role: 'reward'}),
    behavior('vault.sfx.blocked', 'vault.audio.blocked.host', 'audio', {bus: 'sfx', loop: false, volume: 0.34, frequency: 220, seconds: 0.2, cooldownMs: 80, role: 'reject'}),
  );

  // Events & Bindings for scene.play
  events.push(
    {id: 'ev.play.enter', kind: 'sceneEnter', sceneId: 'scene.play'},
    {id: 'ev.play.orbit', kind: 'orbitStart', componentId: 'vault.stage'},
    {id: 'ev.play.release', kind: 'cubePathRelease', componentId: 'vault.stage'},
    {id: 'ev.play.blocked', kind: 'cubePathBlocked', componentId: 'vault.stage'},
    {id: 'ev.play.complete', kind: 'cubeMazeComplete', componentId: 'vault.stage'},
    {id: 'ev.play.clock', kind: 'timer', behaviorId: 'vault.clock'},
    {id: 'ev.play.deadline', kind: 'timer', behaviorId: 'vault.deadline'},
    {id: 'ev.play.warn.clock', kind: 'timer', behaviorId: 'vault.warn.clock'},
    {id: 'ev.play.time.change', kind: 'variableChange', variableId: 'vault.time_left'},
    {id: 'ev.play.warn.change', kind: 'variableChange', variableId: 'vault.warn_ticks'},
  );
  eventBindings.push(
    {
      id: 'bind.play.music',
      eventId: 'ev.play.enter',
      actions: [{kind: 'playAudio', behaviorId: 'vault.sfx.ambient'}],
    },
    {
      id: 'bind.play.orbit.hint',
      eventId: 'ev.play.orbit',
      condition: {all: [{variableId: 'vault.cleared', op: 'eq', value: 0}, {variableId: 'vault.warn_ticks', op: 'eq', value: 0}]},
      actions: [
        {kind: 'setComponent', componentId: 'vault.hint', key: 'text', value: 'TAP CLEAR ARROWS'},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'color', value: '#cfd1ec'},
      ],
    },
    {
      id: 'bind.play.release',
      eventId: 'ev.play.release',
      actions: [
        {kind: 'set', variableId: 'vault.warn_ticks', value: 0},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'text', value: ''},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'color', value: '#cfd1ec'},
        {kind: 'playAudio', behaviorId: 'vault.sfx.release'},
      ],
    },
    {
      id: 'bind.play.blocked',
      eventId: 'ev.play.blocked',
      actions: [
        {kind: 'set', variableId: 'vault.warn_ticks', value: 2},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'text', value: 'EXIT BLOCKED'},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'color', value: '#ff9d9c'},
        {kind: 'playAudio', behaviorId: 'vault.sfx.blocked'},
      ],
    },
    {
      id: 'bind.play.warn.tick',
      eventId: 'ev.play.warn.clock',
      condition: {variableId: 'vault.warn_ticks', op: 'gt', value: 0},
      actions: [{kind: 'add', variableId: 'vault.warn_ticks', value: -1}],
    },
    {
      id: 'bind.play.warn.clear',
      eventId: 'ev.play.warn.change',
      condition: {all: [{variableId: 'vault.warn_ticks', op: 'eq', value: 0}, {variableId: 'vault.cleared', op: 'lt', value: CUBE_PATHS.length}]},
      actions: [
        {kind: 'setComponent', componentId: 'vault.hint', key: 'text', value: ''},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'color', value: '#cfd1ec'},
      ],
    },
    {
      id: 'bind.play.complete',
      eventId: 'ev.play.complete',
      actions: [
        {kind: 'setComponent', componentId: 'vault.hint', key: 'text', value: 'CUBE CLEAR'},
        {kind: 'setComponent', componentId: 'vault.hint', key: 'color', value: '#cfd1ec'},
        {kind: 'changeScene', sceneId: 'scene.win', delaySeconds: 0.71},
      ],
    },
    {
      id: 'bind.play.clock.tick',
      eventId: 'ev.play.clock',
      condition: {all: [{variableId: 'vault.time_left', op: 'gt', value: 0}, {variableId: 'vault.cleared', op: 'lt', value: CUBE_PATHS.length}]},
      actions: [{kind: 'add', variableId: 'vault.time_left', value: -1}],
    },
    {
      id: 'bind.play.timer.urgent',
      eventId: 'ev.play.time.change',
      condition: {variableId: 'vault.time_left', op: 'eq', value: 10},
      actions: [
        {kind: 'setAsset', componentId: 'vault.timer.fill', assetId: 'asset.timer.urgent'},
        {kind: 'setComponent', componentId: 'vault.timer.text', key: 'color', value: '#ff9d9c'},
      ],
    },
    {
      id: 'bind.play.timeout',
      eventId: 'ev.play.time.change',
      condition: {all: [{variableId: 'vault.time_left', op: 'lte', value: 0}, {variableId: 'vault.cleared', op: 'lt', value: CUBE_PATHS.length}]},
      actions: [{kind: 'changeScene', sceneId: 'scene.timeout'}],
    },
    {
      id: 'bind.play.deadline',
      eventId: 'ev.play.deadline',
      condition: {variableId: 'vault.cleared', op: 'lt', value: CUBE_PATHS.length},
      actions: [{kind: 'changeScene', sceneId: 'scene.timeout'}],
    },
  );

  // =========================================================================
  // SCENE 2: WIN — VAULT OPEN + animated 4x4 vault core + confetti + PLAY NOW
  // =========================================================================
  addBackdrop('scene.win', 'win', 'asset.bg.win');

  components.push(
    component({
      id: 'win.hero',
      label: 'Vault Core Hero',
      contract: 'native.group.v1',
      sceneId: 'scene.win',
      order: 2,
      transform: tx(15, 148),
      parameters: {width: 360, height: 360},
    }),
    component({
      id: 'win.halo',
      label: 'Core Halo',
      contract: 'native.image.v1',
      sceneId: 'scene.win',
      parentId: 'win.hero',
      order: 0,
      transform: tx(0, 0),
      parameters: {width: 360, height: 360, fit: 'contain'},
      assetSlots: [{slotId: 'source', assetId: 'asset.halo.win'}],
    }),
    component({
      id: 'win.dial',
      label: 'Orbital Dial Rings',
      contract: 'native.image.v1',
      sceneId: 'scene.win',
      parentId: 'win.hero',
      order: 1,
      transform: tx(0, 0),
      parameters: {width: 360, height: 360, fit: 'contain'},
      assetSlots: [{slotId: 'source', assetId: 'asset.dial.win'}],
    }),
    component({
      id: 'win.core',
      label: 'Vault Core Sprite',
      contract: 'native.sprite.v1',
      sceneId: 'scene.win',
      parentId: 'win.hero',
      order: 2,
      transform: tx(24, 24),
      parameters: {width: 312, height: 312, fit: 'contain', frameCount: 16, frameColumns: 4, frameRate: 7.4},
      assetSlots: [{slotId: 'source', assetId: 'asset.core.atlas'}],
    }),
    component({
      id: 'win.header',
      label: 'Win Header',
      contract: 'native.group.v1',
      sceneId: 'scene.win',
      order: 10,
      transform: tx(25, 58),
      parameters: {width: 340, height: 54},
    }),
    component({
      id: 'win.rule',
      label: 'Win Rule',
      contract: 'native.image.v1',
      sceneId: 'scene.win',
      parentId: 'win.header',
      order: 0,
      transform: tx(134, 0),
      parameters: {width: 72, height: 2, fit: 'stretch'},
      assetSlots: [{slotId: 'source', assetId: 'asset.divider.play'}],
    }),
    component({
      id: 'win.title',
      label: 'Win Title',
      contract: 'native.text.v1',
      sceneId: 'scene.win',
      parentId: 'win.header',
      order: 1,
      transform: tx(0, 12),
      parameters: {
        width: 340,
        height: 42,
        text: 'VAULT OPEN',
        fontSize: 38,
        fontFamily: 'sans-serif',
        fontWeight: '900',
        align: 'center',
        color: '#f5f0ff',
        wrap: false,
        autoFit: true,
        minFontSize: 24,
        padding: 2,
      },
    }),
    component({
      id: 'win.cta.group',
      label: 'Win CTA Group',
      contract: 'native.group.v1',
      sceneId: 'scene.win',
      order: 11,
      transform: tx(55, 554),
      parameters: {width: 280, height: 62},
    }),
    component({
      id: 'win.cta',
      label: 'Play Now CTA',
      contract: 'native.button.v1',
      sceneId: 'scene.win',
      parentId: 'win.cta.group',
      order: 0,
      transform: tx(0, 0),
      parameters: {
        width: 280,
        height: 62,
        enabled: true,
        fill: '#ffd18c',
        hoverFill: '#ffe3b3',
        pressedFill: '#eeb46d',
        disabledFill: '#7a758c',
        stroke: '#ffe5b5',
        strokeWidth: 1.5,
        radius: 19,
        presentation: 'shiny-cta',
      },
    }),
    component({
      id: 'win.cta.label',
      label: 'CTA Label',
      contract: 'native.text.v1',
      sceneId: 'scene.win',
      parentId: 'win.cta',
      order: 0,
      transform: tx(0, 0),
      parameters: {
        width: 280,
        height: 58,
        text: 'PLAY NOW',
        fontSize: 22,
        fontFamily: 'sans-serif',
        fontWeight: '900',
        align: 'center',
        color: '#23182e',
        wrap: false,
        autoFit: true,
        minFontSize: 16,
        padding: 4,
      },
    }),
    component({id: 'win.audio.host', label: 'Win Fanfare', contract: 'native.group.v1', sceneId: 'scene.win', order: 20, transform: tx(0, 0), parameters: {width: 0, height: 0, visible: false}, assetSlots: [{slotId: 'source', assetId: 'vault.audio.win'}]}),
  );

  gameplay.push(
    behavior('win.hero.resp', 'win.hero', 'responsive-layout', {x: 16, y: 15, scaleX: 1, scaleY: 1, respectSafeArea: false}),
    behavior('win.header.resp', 'win.header', 'responsive-layout', {x: 386, y: 112, scaleX: 0.88, scaleY: 0.88, respectSafeArea: false}),
    behavior('win.cta.resp', 'win.cta.group', 'responsive-layout', {x: 410, y: 196, scaleX: 0.9, scaleY: 0.9, respectSafeArea: false}),
    behavior('win.core.bob', 'win.core', 'oscillate', {axis: 'y', amplitude: 6, periodSeconds: 3.14, phase: 0}),
    behavior('win.halo.glow', 'win.halo', 'animation', {property: 'opacity', from: 0.72, to: 1, seconds: 1.8, loop: true, easing: 'ease-in-out'}),
    behavior('win.cta.pulse', 'win.cta', 'animation', {property: 'scale', from: 1, to: 1.03, seconds: 1.15, loop: true, easing: 'ease-in-out'}),
    behavior('win.confetti', 'win.hero', 'emitter', {
      count: 56,
      color: '#c1b7ff',
      color2: '#8eeaf3',
      color3: '#ffcb86',
      speed: 120,
      lifetime: 2.4,
      gravity: 90,
      spread: 360,
      shape: 'confetti',
      coverage: 'screen',
      direction: -90,
    }),
    behavior('win.confetti.timer', 'win.hero', 'timer', {seconds: 2.2, repeat: true}),
    behavior('win.cta.press', 'win.cta', 'press-feedback', {scaleDown: 0.96, springBackSeconds: 0.16, liftShadow: true}),
    behavior('win.sfx', 'win.audio.host', 'audio', {bus: 'stinger', loop: false, volume: 0.55, frequency: 880, seconds: 0.3, cooldownMs: 0, role: 'win'}),
  );

  events.push(
    {id: 'ev.win.enter', kind: 'sceneEnter', sceneId: 'scene.win'},
    {id: 'ev.win.confetti.loop', kind: 'timer', behaviorId: 'win.confetti.timer'},
    {id: 'ev.win.cta', kind: 'click', componentId: 'win.cta'},
  );
  eventBindings.push(
    {
      id: 'bind.win.enter',
      eventId: 'ev.win.enter',
      actions: [
        {kind: 'animate', behaviorId: 'win.halo.glow'},
        {kind: 'animate', behaviorId: 'win.cta.pulse'},
        {kind: 'emit', behaviorId: 'win.confetti'},
        {kind: 'playAudio', behaviorId: 'win.sfx'},
      ],
    },
    {
      id: 'bind.win.confetti.loop',
      eventId: 'ev.win.confetti.loop',
      actions: [{kind: 'emit', behaviorId: 'win.confetti'}],
    },
    {
      id: 'bind.win.store',
      eventId: 'ev.win.cta',
      actions: [{kind: 'store'}],
    },
  );

  // =========================================================================
  // SCENE 3: TIMEOUT — VAULT SEALED + dimmed core + TIME'S UP + PLAY NOW
  // =========================================================================
  addBackdrop('scene.timeout', 'loss', 'asset.bg.loss');

  components.push(
    component({
      id: 'loss.hero',
      label: 'Sealed Core Hero',
      contract: 'native.group.v1',
      sceneId: 'scene.timeout',
      order: 2,
      transform: tx(15, 142),
      parameters: {width: 360, height: 360},
    }),
    component({
      id: 'loss.halo',
      label: 'Rose Halo',
      contract: 'native.image.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.hero',
      order: 0,
      transform: tx(0, 0),
      parameters: {width: 360, height: 360, fit: 'contain'},
      assetSlots: [{slotId: 'source', assetId: 'asset.halo.loss'}],
    }),
    component({
      id: 'loss.dial',
      label: 'Rose Dial Rings',
      contract: 'native.image.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.hero',
      order: 1,
      transform: tx(0, 0),
      parameters: {width: 360, height: 360, fit: 'contain'},
      assetSlots: [{slotId: 'source', assetId: 'asset.dial.loss'}],
    }),
    component({
      id: 'loss.core',
      label: 'Sealed Vault Core',
      contract: 'native.sprite.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.hero',
      order: 2,
      transform: tx(34, 34),
      parameters: {width: 292, height: 292, fit: 'contain', frameCount: 16, frameColumns: 4, frameRate: 4.2},
      assetSlots: [{slotId: 'source', assetId: 'asset.core.sealed'}],
    }),
    component({
      id: 'loss.header',
      label: 'Timeout Header',
      contract: 'native.group.v1',
      sceneId: 'scene.timeout',
      order: 10,
      transform: tx(25, 58),
      parameters: {width: 340, height: 54},
    }),
    component({
      id: 'loss.rule',
      label: 'Rose Rule',
      contract: 'native.image.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.header',
      order: 0,
      transform: tx(134, 0),
      parameters: {width: 72, height: 2, fit: 'stretch'},
      assetSlots: [{slotId: 'source', assetId: 'asset.divider.loss'}],
    }),
    component({
      id: 'loss.title',
      label: 'Timeout Title',
      contract: 'native.text.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.header',
      order: 1,
      transform: tx(0, 12),
      parameters: {
        width: 340,
        height: 42,
        text: 'VAULT SEALED',
        fontSize: 38,
        fontFamily: 'sans-serif',
        fontWeight: '900',
        align: 'center',
        color: '#f5f0ff',
        wrap: false,
        autoFit: true,
        minFontSize: 24,
        padding: 2,
      },
    }),
    component({
      id: 'loss.cta.group',
      label: 'Timeout Status & CTA',
      contract: 'native.group.v1',
      sceneId: 'scene.timeout',
      order: 11,
      transform: tx(24, 522),
      parameters: {width: 342, height: 96},
    }),
    component({
      id: 'loss.copy',
      label: 'Timeout Copy',
      contract: 'native.text.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.cta.group',
      order: 0,
      transform: tx(0, 0),
      parameters: {
        width: 342,
        height: 24,
        text: "TIME'S UP — TRY THE FULL GAME",
        fontSize: 14,
        fontFamily: 'sans-serif',
        fontWeight: '700',
        align: 'center',
        color: '#ffb3b6',
        wrap: false,
        autoFit: true,
        minFontSize: 12,
        padding: 2,
      },
    }),
    component({
      id: 'loss.cta',
      label: 'Play Now CTA (Timeout)',
      contract: 'native.button.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.cta.group',
      order: 1,
      transform: tx(31, 34),
      parameters: {
        width: 280,
        height: 62,
        enabled: true,
        fill: '#ffd18c',
        hoverFill: '#ffe3b3',
        pressedFill: '#eeb46d',
        disabledFill: '#7a758c',
        stroke: '#ffe5b5',
        strokeWidth: 1.5,
        radius: 19,
        presentation: 'shiny-cta',
      },
    }),
    component({
      id: 'loss.cta.label',
      label: 'CTA Label (Timeout)',
      contract: 'native.text.v1',
      sceneId: 'scene.timeout',
      parentId: 'loss.cta',
      order: 0,
      transform: tx(0, 0),
      parameters: {
        width: 280,
        height: 58,
        text: 'PLAY NOW',
        fontSize: 22,
        fontFamily: 'sans-serif',
        fontWeight: '900',
        align: 'center',
        color: '#23182e',
        wrap: false,
        autoFit: true,
        minFontSize: 16,
        padding: 4,
      },
    }),
    component({id: 'loss.audio.host', label: 'Timeout Audio', contract: 'native.group.v1', sceneId: 'scene.timeout', order: 20, transform: tx(0, 0), parameters: {width: 0, height: 0, visible: false}, assetSlots: [{slotId: 'source', assetId: 'vault.audio.loss'}]}),
  );

  gameplay.push(
    behavior('loss.hero.resp', 'loss.hero', 'responsive-layout', {x: 16, y: 15, scaleX: 1, scaleY: 1, respectSafeArea: false}),
    behavior('loss.header.resp', 'loss.header', 'responsive-layout', {x: 386, y: 92, scaleX: 0.88, scaleY: 0.88, respectSafeArea: false}),
    behavior('loss.cta.resp', 'loss.cta.group', 'responsive-layout', {x: 386, y: 170, scaleX: 0.88, scaleY: 0.88, respectSafeArea: false}),
    behavior('loss.core.bob', 'loss.core', 'oscillate', {axis: 'y', amplitude: 3.5, periodSeconds: 4.49, phase: 0}),
    behavior('loss.halo.glow', 'loss.halo', 'animation', {property: 'opacity', from: 0.76, to: 1, seconds: 2.2, loop: true, easing: 'ease-in-out'}),
    behavior('loss.cta.pulse', 'loss.cta', 'animation', {property: 'scale', from: 1, to: 1.03, seconds: 1.15, loop: true, easing: 'ease-in-out'}),
    behavior('loss.cta.press', 'loss.cta', 'press-feedback', {scaleDown: 0.96, springBackSeconds: 0.16, liftShadow: true}),
    behavior('loss.sfx', 'loss.audio.host', 'audio', {bus: 'stinger', loop: false, volume: 0.45, frequency: 240, seconds: 0.4, cooldownMs: 0, role: 'loss'}),
  );

  events.push(
    {id: 'ev.loss.enter', kind: 'sceneEnter', sceneId: 'scene.timeout'},
    {id: 'ev.loss.cta', kind: 'click', componentId: 'loss.cta'},
  );
  eventBindings.push(
    {
      id: 'bind.loss.enter',
      eventId: 'ev.loss.enter',
      actions: [
        {kind: 'animate', behaviorId: 'loss.halo.glow'},
        {kind: 'animate', behaviorId: 'loss.cta.pulse'},
        {kind: 'playAudio', behaviorId: 'loss.sfx'},
      ],
    },
    {
      id: 'bind.loss.store',
      eventId: 'ev.loss.cta',
      actions: [{kind: 'store'}],
    },
  );

  project.components = components;
  project.gameplay = gameplay;
  project.events = events;
  project.eventBindings = eventBindings;

  validateDocument(project);
  await mkdir(dirname(OUTPUT_FILE), {recursive: true});
  const bundle = projectBundle(project, assetData);
  await writeFile(OUTPUT_FILE, bundle + '\n');
  globalThis.console.log(`Authored ${OUTPUT_FILE} (${project.components.length} components, ${project.gameplay.length} behaviors, ${project.events.length} events, ${project.eventBindings.length} bindings, ${project.assets.length} assets, ${CUBE_PATHS.length} cube paths).`);
}

await authorVectorVault();
