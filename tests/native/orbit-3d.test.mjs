import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright';
import {emptyProject, applyOperations} from '../../scripts/lean/native/document.mjs';
import {playableHTML} from '../../scripts/lean/native/html.mjs';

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

test('orbit-3d drag, zoom, keyboard orbit, occlusion-safe 3D tap picking, and 3D animation work in Chromium', async () => {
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

    // 5. Scroll wheel zoom & keyboard arrow orbit
    const distBefore = afterBackTap.physics3d.orbit['stage.3d'].distance;
    await page.mouse.move(195, 422);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(60);
    const afterWheel = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.ok(afterWheel.physics3d.orbit['stage.3d'].distance > distBefore, 'wheel scroll should zoom camera distance');

    const yawBeforeKey = afterWheel.physics3d.orbit['stage.3d'].yaw;
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(60);
    const afterKey = await page.evaluate(() => globalThis.toraRuntime.state());
    assert.ok(afterKey.physics3d.orbit['stage.3d'].yaw > yawBeforeKey + 0.2, 'ArrowLeft should orbit camera yaw');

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
