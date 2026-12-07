import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright';
import {emptyProject, applyOperations} from '../../scripts/lean/native/document.mjs';
import {playableHTML} from '../../scripts/lean/native/html.mjs';
import {builtInPlaythrough} from '../../scripts/lean/native/outcome-playthrough.mjs';

function makeOrbitProject() {
  const base = emptyProject({id: 'orbit-pick-test', name: 'Orbit Pick Test'});
  const {project} = applyOperations(base, [
    {kind: 'putVariable', variable: {id: 'front.tapped', label: 'Front Tapped', type: 'boolean', initial: false}},
    {kind: 'putVariable', variable: {id: 'back.tapped', label: 'Back Tapped', type: 'boolean', initial: false}},
    {
      kind: 'createComponent',
      component: {
        id: 'stage.3d',
        contract: 'native.stage3d.v1',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {
          width: 390, height: 700,
          skyColor: '#0e1726', hemiSkyColor: '#e2e8f0', hemiGroundColor: '#1e293b', hemiIntensity: 1.6,
          sunColor: '#ffffff', sunIntensity: 2.0, sunX: 4, sunY: 8, sunZ: 6,
          cameraX: 0, cameraY: 0, cameraZ: 6, cameraFov: 40,
          landscapeCameraX: 0, landscapeCameraY: 0, landscapeCameraZ: 6, landscapeCameraFov: 38,
          lookAtX: 0, lookAtY: 0, lookAtZ: 0, introLift: 0,
        },
      },
    },
    {
      kind: 'putBehavior',
      behavior: {
        id: 'stage.orbit',
        componentId: 'stage.3d',
        kind: 'orbit-3d',
        parameters: {
          targetX: 0, targetY: 0, targetZ: 0,
          yaw: 0, pitch: 0.05, distance: 6, landscapeDistance: 6,
          minPitch: -1.2, maxPitch: 1.2, minDistance: 3.5, maxDistance: 10,
          dragSensitivity: 0.015, zoomSensitivity: 0.01, damping: 0, dragThresholdPx: 7,
          autoRotateSpeed: 0, keyboardStep: 0.35,
        },
      },
    },
    // Solid center cube occluder
    {
      kind: 'createComponent',
      component: {
        id: 'cube.core',
        contract: 'native.mesh3d.v1',
        parentId: 'stage.3d',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 10, height: 10, primitive: 'box', x: 0, y: 0, z: 0, sx: 1.8, sy: 1.8, sz: 1.8, color: '#1e293b', useTexture: false},
      },
    },
    // Composite clickable arrow group on +Z face (front)
    {
      kind: 'createComponent',
      component: {
        id: 'arrow.front',
        contract: 'native.mesh3d.v1',
        parentId: 'stage.3d',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 10, height: 10, primitive: 'group', x: 0, y: 0, z: 1.05, sx: 1, sy: 1, sz: 1, color: '#ffffff', useTexture: false},
      },
    },
    {
      kind: 'createComponent',
      component: {
        id: 'arrow.front.body',
        contract: 'native.mesh3d.v1',
        parentId: 'arrow.front',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 10, height: 10, primitive: 'box', x: 0, y: 0, z: 0, sx: 0.7, sy: 0.4, sz: 0.25, color: '#2dd4bf', useTexture: false},
      },
    },
    // Clickable arrow on -Z face (occluded at yaw=0)
    {
      kind: 'createComponent',
      component: {
        id: 'arrow.back',
        contract: 'native.mesh3d.v1',
        parentId: 'stage.3d',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 10, height: 10, primitive: 'box', x: 0, y: 0, z: -1.05, sx: 0.7, sy: 0.4, sz: 0.25, color: '#fbbf24', useTexture: false},
      },
    },
    {
      kind: 'putBehavior',
      behavior: {
        id: 'arrow.front.slide',
        componentId: 'arrow.front',
        kind: 'animation',
        parameters: {property: 'x', from: 0, to: 2.4, seconds: 0.18, loop: false, fromCurrent: true, easing: 'ease-out'},
      },
    },
    {
      kind: 'putBinding',
      binding: {
        id: 'bind.front',
        event: {kind: 'click', componentId: 'arrow.front'},
        actions: [
          {kind: 'set', variableId: 'front.tapped', value: true},
          {kind: 'animate', behaviorId: 'arrow.front.slide'},
        ],
      },
    },
    {
      kind: 'putBinding',
      binding: {
        id: 'bind.back',
        event: {kind: 'click', componentId: 'arrow.back'},
        actions: [
          {kind: 'set', variableId: 'back.tapped', value: true},
        ],
      },
    },
  ]);
  return project;
}

test('orbit-3d and 3D animation properties enforce schema and semantic constraints', () => {
  const project = makeOrbitProject();
  assert.equal(project.gameplay.find(b => b.id === 'stage.orbit')?.kind, 'orbit-3d');

  // Mutually exclusive with fps-controller-3d on same stage
  assert.throws(() => applyOperations(project, [{
    kind: 'putBehavior',
    behavior: {
      id: 'stage.fps.conflict',
      componentId: 'stage.3d',
      kind: 'fps-controller-3d',
      parameters: {x: 0, y: 1.6, z: 6, yaw: 0, pitch: 0, moveSpeed: 0, lookSensitivity: 0.006},
    },
  }]), /E_NATIVE_PHYSICS/);

  // Rejects orbit-3d on non-stage3d component
  assert.throws(() => applyOperations(project, [{
    kind: 'putBehavior',
    behavior: {
      id: 'bad.orbit',
      componentId: 'cube.core',
      kind: 'orbit-3d',
      parameters: {targetX: 0, targetY: 0, targetZ: 0, yaw: 0, pitch: 0, distance: 5},
    },
  }]), /E_NATIVE_PHYSICS/);

  // Rejects inverted pitch bounds
  assert.throws(() => applyOperations(project, [{
    kind: 'putBehavior',
    behavior: {
      id: 'stage.orbit',
      componentId: 'stage.3d',
      kind: 'orbit-3d',
      parameters: {targetX: 0, targetY: 0, targetZ: 0, yaw: 0, pitch: 0, distance: 6, minPitch: 0.8, maxPitch: 0.2},
    },
  }]), /E_NATIVE_PROPERTY/);

  // Rejects 3D-only animation property on 2D rectangle
  assert.throws(() => applyOperations(project, [
    {kind: 'createComponent', component: {id: 'rect.2d', contract: 'native.rectangle.v1', sceneId: 'scene.play', transform: [1, 0, 0, 1, 0, 0], parameters: {width: 40, height: 40, fill: '#ffffff'}}},
    {kind: 'putBehavior', behavior: {id: 'rect.bad.anim', componentId: 'rect.2d', kind: 'animation', parameters: {property: 'ry', from: 0, to: 1, seconds: 0.3, loop: false}}},
  ]), /E_NATIVE_PROPERTY/);
});

test('orbit-3d drag, zoom, occlusion-safe 3D tap picking, and 3D animation work in Chromium', async () => {
  const project = makeOrbitProject();
  const runtime3d = await readFile(resolve('crates/packer/trusted/native-3d.js'), 'utf8');
  const html = playableHTML(project, runtime3d);
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    await page.setContent(html, {waitUntil: 'load'});
    await page.waitForFunction(() => globalThis.toraRuntime?.state?.()?.physics3d?.orbit?.['stage.3d']);
    await page.waitForTimeout(80);

    // 1. Initial pickable map exposes front arrow and excludes occluded back arrow
    const initial = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.ok(initial.physics3d.pickable['arrow.front'], 'front arrow should be pickable');
    assert.equal(initial.physics3d.pickable['arrow.back'], undefined, 'back arrow must be occluded by cube core');

    // 2. Tap front arrow -> bubbles from child mesh to group, runs 3D x-axis animation, never hits back arrow
    const frontScreen = await page.evaluate(() => {
      const st = globalThis.toraRuntime.state();
      const canvas = globalThis.document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / st.viewport.width, rect.height / st.viewport.height);
      const ox = (rect.width - st.viewport.width * scale) / 2;
      const oy = (rect.height - st.viewport.height * scale) / 2;
      const pt = st.physics3d.pickable['arrow.front'];
      return {x: rect.left + ox + pt.x * scale, y: rect.top + oy + pt.y * scale};
    });
    await page.mouse.click(frontScreen.x, frontScreen.y);
    await page.waitForTimeout(260);
    const afterFrontTap = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(afterFrontTap.variables['front.tapped'], true);
    assert.equal(afterFrontTap.variables['back.tapped'], false);
    assert.ok((afterFrontTap.components['arrow.front']?.parameters?.x ?? 0) > 2.0, '3D x animation should slide arrow out');

    // 3. Drag across canvas > dragThresholdPx -> orbits camera ~180deg without accidental tap
    await page.mouse.move(195, 422);
    await page.mouse.down();
    await page.mouse.move(195 - 210, 422, {steps: 8});
    await page.mouse.up();
    await page.waitForTimeout(80);
    const afterOrbit = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.ok(Math.abs(afterOrbit.physics3d.orbit['stage.3d'].yaw) > 2.2, `expected yaw orbit > 2.2 rad, got ${afterOrbit.physics3d.orbit['stage.3d'].yaw}`);
    assert.equal(afterOrbit.variables['back.tapped'], false, 'drag-to-orbit must not trigger click');
    assert.ok(afterOrbit.physics3d.pickable['arrow.back'], 'back arrow should now be front-facing and pickable');

    // 4. Tap exposed back arrow -> sets back.tapped
    const backScreen = await page.evaluate(() => {
      const st = globalThis.toraRuntime.state();
      const canvas = globalThis.document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / st.viewport.width, rect.height / st.viewport.height);
      const ox = (rect.width - st.viewport.width * scale) / 2;
      const oy = (rect.height - st.viewport.height * scale) / 2;
      const pt = st.physics3d.pickable['arrow.back'];
      return {x: rect.left + ox + pt.x * scale, y: rect.top + oy + pt.y * scale};
    });
    await page.mouse.click(backScreen.x, backScreen.y);
    await page.waitForTimeout(80);
    const afterBackTap = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(afterBackTap.variables['back.tapped'], true);

    // 5. Scroll wheel zoom
    const distBefore = afterBackTap.physics3d.orbit['stage.3d'].distance;
    await page.mouse.move(195, 422);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(60);
    const afterWheel = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.ok(afterWheel.physics3d.orbit['stage.3d'].distance > distBefore, 'wheel scroll should zoom camera distance');

    await page.keyboard.press('ArrowLeft');
    const afterKey = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.ok(afterKey.physics3d.orbit['stage.3d'].yaw > afterWheel.physics3d.orbit['stage.3d'].yaw + 0.2);

    // 6. restart() cleanly resets orbit pose and variables
    await page.evaluate(() => globalThis.toraRuntime.restart());
    await page.waitForTimeout(60);
    const afterRestart = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(afterRestart.variables['front.tapped'], false);
    assert.equal(afterRestart.variables['back.tapped'], false);
    assert.ok(Math.abs(afterRestart.physics3d.orbit['stage.3d'].yaw) < 0.01);
  } finally {
    await browser.close();
  }
});

function makeCubeMazeProject() {
  const base = emptyProject({id: 'cube-maze-test', name: 'Cube Maze Test'});
  const {project} = applyOperations(base, [
    {kind: 'putVariable', variable: {id: 'maze.cleared', label: 'Cleared', type: 'number', initial: 0}},
    {kind: 'putVariable', variable: {id: 'maze.blocked', label: 'Blocked', type: 'number', initial: 0}},
    {kind: 'putVariable', variable: {id: 'maze.orbited', label: 'Orbited', type: 'boolean', initial: false}},
    {kind: 'putVariable', variable: {id: 'maze.won', label: 'Won', type: 'boolean', initial: false}},
    {
      kind: 'createComponent',
      component: {
        id: 'maze.stage',
        contract: 'native.stage3d.v1',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 100],
        parameters: {
          width: 390, height: 420,
          skyColor: '#0a0e20', hemiSkyColor: '#d0d4ff', hemiGroundColor: '#11162c', hemiIntensity: 1,
          sunColor: '#ffffff', sunIntensity: 1, sunX: -4, sunY: 8, sunZ: 8,
          cameraX: 0, cameraY: 0, cameraZ: 6.8, cameraFov: 36,
          landscapeCameraX: 0, landscapeCameraY: 0, landscapeCameraZ: 6.8, landscapeCameraFov: 36,
          lookAtX: 0, lookAtY: 0, lookAtZ: 0,
        },
      },
    },
    {
      kind: 'createComponent',
      component: {
        id: 'maze.bar.clip',
        contract: 'native.group.v1',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 45, 560],
        parameters: {width: 300, height: 10, clip: true},
      },
    },
    {
      kind: 'createComponent',
      component: {
        id: 'maze.bar.fill',
        contract: 'native.rectangle.v1',
        parentId: 'maze.bar.clip',
        sceneId: 'scene.play',
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 300, height: 10, fill: '#ffd18c'},
      },
    },
    {
      kind: 'putBehavior',
      behavior: {
        id: 'maze.orbit',
        componentId: 'maze.stage',
        kind: 'orbit-3d',
        parameters: {
          targetX: 0, targetY: 0, targetZ: 0,
          yaw: 0, pitch: 0.1, distance: 6.8, landscapeDistance: 6.8,
          minPitch: -1.45, maxPitch: 1.45, minDistance: 5.5, maxDistance: 9,
          dragSensitivity: 0.011, zoomSensitivity: 0.008, damping: 0, dragThresholdPx: 6,
          autoRotateSpeed: 0,
        },
      },
    },
    {
      kind: 'putBehavior',
      behavior: {
        id: 'maze.puzzle',
        componentId: 'maze.stage',
        kind: 'cube-maze-3d',
        parameters: {
          gridSize: 10,
          clearedVariableId: 'maze.cleared',
          highlightPathId: 'front-clear',
          paths: [
            // Points right toward x=10, blocked by front-clear occupying column x=7
            {id: 'front-blocked', face: 'front', color: '#c1b7ff', points: [[1, 5], [4, 5]]},
            // Points down toward y=10, clear exit
            {id: 'front-clear', face: 'front', color: '#8eeaf3', points: [[7, 2], [7, 8]]},
          ],
        },
      },
    },
    {
      kind: 'putBehavior',
      behavior: {
        id: 'maze.bar.meter',
        componentId: 'maze.bar.clip',
        kind: 'value-meter',
        parameters: {variableId: 'maze.cleared', min: 0, max: 2, axis: 'x', direction: 'positive', smoothingSeconds: 0, mode: 'clip'},
      },
    },
    {
      kind: 'putBinding',
      binding: {
        id: 'bind.orbit',
        event: {kind: 'orbitStart', componentId: 'maze.stage'},
        actions: [{kind: 'set', variableId: 'maze.orbited', value: true}],
      },
    },
    {
      kind: 'putBinding',
      binding: {
        id: 'bind.blocked',
        event: {kind: 'cubePathBlocked', componentId: 'maze.stage'},
        actions: [{kind: 'add', variableId: 'maze.blocked', value: 1}],
      },
    },
    {
      kind: 'putBinding',
      binding: {
        id: 'bind.complete',
        event: {kind: 'cubeMazeComplete', componentId: 'maze.stage'},
        actions: [{kind: 'set', variableId: 'maze.won', value: true}],
      },
    },
  ]);
  return project;
}

test('cube-maze-3d rejects crossing, diagonal, and deadlocked paths', () => {
  const project = makeCubeMazeProject();
  // Crossing paths on same face
  assert.throws(() => applyOperations(project, [{
    kind: 'putBehavior',
    behavior: {
      id: 'maze.puzzle',
      componentId: 'maze.stage',
      kind: 'cube-maze-3d',
      parameters: {
        gridSize: 10,
        paths: [
          {id: 'p1', face: 'front', color: '#c1b7ff', points: [[2, 5], [8, 5]]},
          {id: 'p2', face: 'front', color: '#8eeaf3', points: [[5, 2], [5, 8]]},
        ],
      },
    },
  }]), /E_NATIVE_PROPERTY/);

  // Diagonal segment
  assert.throws(() => applyOperations(project, [{
    kind: 'putBehavior',
    behavior: {
      id: 'maze.puzzle',
      componentId: 'maze.stage',
      kind: 'cube-maze-3d',
      parameters: {
        gridSize: 10,
        paths: [{id: 'diag', face: 'front', color: '#c1b7ff', points: [[1, 1], [3, 3]]}],
      },
    },
  }]), /E_NATIVE_PROPERTY/);

  // Mutual deadlock (pointing into each other)
  assert.throws(() => applyOperations(project, [{
    kind: 'putBehavior',
    behavior: {
      id: 'maze.puzzle',
      componentId: 'maze.stage',
      kind: 'cube-maze-3d',
      parameters: {
        gridSize: 10,
        paths: [
          {id: 'a', face: 'front', color: '#c1b7ff', points: [[1, 5], [3, 5]]},
          {id: 'b', face: 'front', color: '#8eeaf3', points: [[8, 5], [6, 5]]},
        ],
      },
    },
  }]), /E_NATIVE_PROPERTY/);
});

test('cuboid maze projects and picks rectangular grids on the front, right, and top faces in Chromium', async () => {
  const base = makeCubeMazeProject();
  const maze = base.gameplay.find(behavior => behavior.id === 'maze.puzzle');
  const orbit = base.gameplay.find(behavior => behavior.id === 'maze.orbit');
  const runtime = await readFile(resolve('crates/packer/trusted/native-3d.js'), 'utf8');
  const dimensions = {boxWidth: 1.5, boxHeight: 0.75, boxDepth: 0.5};
  const grid = {gridSize: 4, gridSizeX: 12, gridSizeY: 8, gridSizeZ: 14};
  const faces = [
    {face: 'front', cols: 12, rows: 8, aspect: 2, yaw: 0, pitch: 0},
    {face: 'right', cols: 14, rows: 8, aspect: 2 / 3, yaw: Math.PI / 2, pitch: 0},
    {face: 'top', cols: 12, rows: 14, aspect: 3, yaw: 0, pitch: 1.45},
  ];
  const browser = await chromium.launch({headless: true});
  try {
    for (const {face, cols, rows, aspect, yaw, pitch} of faces) {
      const paths = [
        {id: 'upper-left', face, color: '#99ddff', points: [[1, 0], [0, 0]]},
        {id: 'lower-right', face, color: '#ffaa99', points: [[cols - 1, rows], [cols, rows]]},
      ];
      const {project} = applyOperations(base, [
        {kind: 'putBehavior', behavior: {...maze, parameters: {...grid, ...dimensions, paths, clearedVariableId: 'maze.cleared'}}},
        {kind: 'putBehavior', behavior: {...orbit, parameters: {...orbit.parameters, yaw, pitch}}},
      ]);
      // Match the design size so the reported hit coordinates are CSS pixels.
      const page = await browser.newPage({viewport: {width: project.base.width, height: project.base.height}});
      await page.setContent(playableHTML(project, runtime));
      await page.waitForFunction(() => globalThis.toraRuntime?.state().physics3d.cubeMaze['maze.stage']?.arrows.length === 2);
      const arrows = await page.evaluate(() => globalThis.toraRuntime.state().physics3d.cubeMaze['maze.stage'].arrows);
      const upper = arrows.find(arrow => arrow.id === 'upper-left');
      const lower = arrows.find(arrow => arrow.id === 'lower-right');
      assert.ok(lower.x > upper.x && lower.y > upper.y, `${face} grid axes point right and down`);
      const projectedAspect = (lower.x - upper.x) / (lower.y - upper.y);
      // The top camera is tilted slightly because orbit pitch stops short of a pole.
      assert.ok(Math.abs(projectedAspect / aspect - 1) < 0.06, `${face} projected aspect ${projectedAspect}, expected near ${aspect}`);
      await page.mouse.click(upper.x, upper.y);
      await page.mouse.click(lower.x, lower.y);
      await page.waitForFunction(() => globalThis.toraRuntime.state().variables['maze.won']);
      assert.equal(await page.evaluate(() => globalThis.toraRuntime.state().variables['maze.cleared']), 2);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('cube maze QA orbits to an authored face and reaches a custom win scene', async () => {
  const base = makeCubeMazeProject();
  const gameScene = 'scene.puzzle';
  const winScene = 'scene.reward';
  base.base.startScene = gameScene;
  base.scenes.find(scene => scene.id === 'scene.play').id = gameScene;
  for (const component of base.components) component.sceneId = gameScene;
  const maze = base.gameplay.find(behavior => behavior.id === 'maze.puzzle');
  const {project} = applyOperations(base, [
    {kind: 'createScene', scene: {id: winScene, label: 'Reward', role: 'end-card'}},
    {kind: 'putBehavior', behavior: {...maze, parameters: {
      gridSize: 4, gridSizeX: 12, gridSizeY: 8, gridSizeZ: 14, boxDepth: 0.65,
      paths: [{id: 'rear-exit', face: 'back', color: '#99ddff', points: [[10, 7], [12, 7]]}],
    }}},
    {kind: 'putBinding', binding: {
      id: 'bind.reward',
      event: {kind: 'cubeMazeComplete', componentId: 'maze.stage'},
      actions: [{kind: 'changeScene', sceneId: winScene, delaySeconds: 0.1}],
    }},
  ]);
  const play = builtInPlaythrough(project, {sceneId: gameScene, winScenes: [winScene]});
  assert.equal(typeof play, 'function');
  const runtime = await readFile(resolve('crates/packer/trusted/native-3d.js'), 'utf8');
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 844, height: 390}});
    await page.setContent(playableHTML(project, runtime));
    assert.equal(await play(page), true);
    assert.equal(await page.evaluate(() => globalThis.toraRuntime.state().scene), winScene);
  } finally {
    await browser.close();
  }
});

test('cube-maze-3d handles blocked flash, clear release, clip meter, orbitStart, and completion in Chromium', async () => {
  const project = makeCubeMazeProject();
  const runtime3d = await readFile(resolve('crates/packer/trusted/native-3d.js'), 'utf8');
  const html = playableHTML(project, runtime3d);
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    await page.setContent(html, {waitUntil: 'load'});
    await page.waitForFunction(() => (globalThis.toraRuntime?.state?.()?.physics3d?.cubeMaze?.['maze.stage']?.arrows?.length ?? 0) === 2);

    const arrowScreen = async id => page.evaluate(targetId => {
      const st = globalThis.toraRuntime.state();
      const arrow = st.physics3d.cubeMaze['maze.stage'].arrows.find(a => a.id === targetId);
      const canvas = globalThis.document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / st.viewport.width, rect.height / st.viewport.height);
      const ox = (rect.width - st.viewport.width * scale) / 2;
      const oy = (rect.height - st.viewport.height * scale) / 2;
      return {x: rect.left + ox + arrow.x * scale, y: rect.top + oy + arrow.y * scale, blocked: arrow.blocked};
    }, id);

    // 1. Tap blocked path -> increments maze.blocked, keeps maze.cleared at 0
    const blk = await arrowScreen('front-blocked');
    assert.equal(blk.blocked, true);
    await page.mouse.click(blk.x, blk.y);
    await page.waitForTimeout(80);
    let st = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(st.variables['maze.blocked'], 1);
    assert.equal(st.variables['maze.cleared'], 0);
    assert.equal(st.components['maze.bar.clip']?.parameters?.width, 0);

    // 2. Drag slightly -> fires orbitStart
    await page.mouse.move(195, 360);
    await page.mouse.down();
    await page.mouse.move(225, 360, {steps: 4});
    await page.mouse.up();
    await page.waitForTimeout(60);
    st = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(st.variables['maze.orbited'], true);

    // 3. Tap clear path -> releases, updates clearedVariableId & clip meter width to 150
    const clr = await arrowScreen('front-clear');
    assert.equal(clr.blocked, false);
    await page.mouse.click(clr.x, clr.y);
    await page.waitForTimeout(100);
    st = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(st.variables['maze.cleared'], 1);
    assert.equal(st.components['maze.bar.clip']?.parameters?.width, 150);

    // 4. Tap the now-unblocked second path -> completes the maze
    const second = await arrowScreen('front-blocked');
    assert.equal(second.blocked, false);
    await page.mouse.click(second.x, second.y);
    await page.waitForTimeout(100);
    st = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(st.variables['maze.cleared'], 2);
    assert.equal(st.variables['maze.won'], true);
    assert.equal(st.components['maze.bar.clip']?.parameters?.width, 300);

    // 5. restart() cleanly restores both paths and variables
    await page.evaluate(() => globalThis.toraRuntime.restart());
    await page.waitForTimeout(80);
    st = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.equal(st.variables['maze.cleared'], 0);
    assert.equal(st.variables['maze.won'], false);
    assert.equal(st.physics3d.cubeMaze['maze.stage'].removed, 0);
  } finally {
    await browser.close();
  }
});
