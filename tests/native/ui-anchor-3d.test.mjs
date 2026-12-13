import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {applyOperations, emptyProject} from '../../scripts/lean/native/document.mjs';
import {capabilitiesForPacks, compactCapabilities} from '../../scripts/lean/native/contracts.mjs';
import {compileNative} from '../../scripts/lean/native/compiler.mjs';
import {runCreativeQa} from '../../scripts/lean/native/creative-qa.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {AssetCatalog} from '../../scripts/lean/native/asset-catalog.mjs';
import {composeStarter} from '../../scripts/lean/native/starters.mjs';

function buildAnchoredScene({
  carrotX = 0.6,
  carrotY = 0,
  carrotZ = 0,
  groupOffsetX = 0,
  offsetY = 0,
  fitToProjectedBounds = true,
  blocker = false,
  includeBackdropLayout = true,
} = {}) {
  const base = emptyProject({id: 'anchor-3d-test', name: 'Anchor 3D Test'});
  const ops = [
    ...(includeBackdropLayout ? [
      {kind: 'createComponent', component: {id: 'stage.wrap', contract: 'native.group.v1', sceneId: 'scene.play', order: 0, transform: [1, 0, 0, 1, 0, 0], parameters: {width: 390, height: 700}}},
      {kind: 'putBehavior', behavior: {id: 'stage.wrap.layout', componentId: 'stage.wrap', kind: 'responsive-layout', parameters: {x: 0, y: 0, scaleX: 700 / 390, scaleY: 390 / 700}}},
    ] : []),
    {
      kind: 'createComponent',
      component: {
        id: 'scene.stage',
        contract: 'native.stage3d.v1',
        sceneId: 'scene.play',
        ...(includeBackdropLayout ? {parentId: 'stage.wrap'} : {}),
        order: 1,
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {
          width: 390, height: 700, skyColor: '#1b343c',
          cameraX: 0, cameraY: 4.2, cameraZ: 5.5, cameraFov: 38,
          landscapeCameraX: 0, landscapeCameraY: 4.0, landscapeCameraZ: 5.2, landscapeCameraFov: 35,
          lookAtX: 0, lookAtY: 0, lookAtZ: 0, introLift: 0.001,
        },
      },
    },
    {
      kind: 'createComponent',
      component: {
        id: 'carrot.group',
        contract: 'native.mesh3d.v1',
        sceneId: 'scene.play',
        parentId: 'scene.stage',
        order: 2,
        parameters: {primitive: 'group', x: groupOffsetX, y: 0, z: 0},
      },
    },
    {
      kind: 'createComponent',
      component: {
        id: 'carrot.body',
        contract: 'native.mesh3d.v1',
        sceneId: 'scene.play',
        parentId: 'carrot.group',
        order: 3,
        parameters: {primitive: 'box', x: carrotX, y: carrotY, z: carrotZ, sx: 0.75, sy: 0.75, sz: 0.75, color: '#ff7e36'},
      },
    },
    ...(blocker ? [{
      kind: 'createComponent',
      component: {
        id: 'mushroom.blocker',
        contract: 'native.mesh3d.v1',
        sceneId: 'scene.play',
        parentId: 'scene.stage',
        order: 4,
        parameters: {
          primitive: 'box',
          x: groupOffsetX + carrotX,
          y: carrotY + 1.15,
          z: carrotZ + 1.5,
          sx: 1.8, sy: 1.8, sz: 0.6,
          color: '#b84b4b',
        },
      },
    }] : []),
    {
      kind: 'createComponent',
      component: {
        id: 'carrot.tap',
        contract: 'native.button.v1',
        sceneId: 'scene.play',
        order: 10,
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 64, height: 64, radius: 32, fill: '#ffb84d22', hoverFill: '#ffb84d44', pressedFill: '#fff5e166', strokeWidth: 0},
      },
    },
    {
      kind: 'createComponent',
      component: {
        id: 'carrot.tap.label',
        contract: 'native.text.v1',
        sceneId: 'scene.play',
        parentId: 'carrot.tap',
        order: 11,
        transform: [1, 0, 0, 1, 0, 0],
        parameters: {width: 64, height: 64, text: 'TAP', fontSize: 16, fontWeight: '900', color: '#fff5e1', align: 'center', wrap: false, autoFit: true, minFontSize: 12},
      },
    },
    {
      kind: 'putBehavior',
      behavior: {
        id: 'carrot.anchor',
        componentId: 'carrot.tap',
        kind: 'ui-anchor-3d',
        parameters: {
          targetId: 'carrot.body',
          anchor: 'center',
          offsetY,
          fitToProjectedBounds,
          paddingPx: 10,
          minSizePx: 56,
          maxSizePx: 140,
          squareBounds: true,
          showHighlight: true,
          highlightStyle: 'pulse-ring',
          highlightColor: '#ffb84d',
          syncVisibility: true,
          offscreen: 'hide',
        },
      },
    },
    {kind: 'putVariable', variable: {id: 'taps', label: 'Taps', type: 'number', initial: 0}},
    {
      kind: 'putBinding',
      binding: {
        id: 'carrot.collect',
        event: {kind: 'click', componentId: 'carrot.tap'},
        actions: [
          {kind: 'add', variableId: 'taps', value: 1},
          {kind: 'setComponent', componentId: 'carrot.body', key: 'visible', value: false},
        ],
      },
    },
  ];
  return applyOperations(base, ops).project;
}

test('ui-anchor-3d schema validation, cascades, and 3d capability discovery', () => {
  const pack3d = capabilitiesForPacks(['3d']);
  assert.ok(Object.hasOwn(pack3d.behaviors, 'ui-anchor-3d'));
  const compact3d = compactCapabilities({packs: ['3d']});
  assert.ok(Object.hasOwn(compact3d.behaviors, 'ui-anchor-3d'));

  const valid = buildAnchoredScene();
  assert.ok(valid.gameplay.some(b => b.kind === 'ui-anchor-3d' && b.parameters.targetId === 'carrot.body'));

  // Deleting target 3D mesh cascades to remove ui-anchor-3d behavior
  const afterDelete = applyOperations(valid, [{kind: 'deleteComponent', ids: ['carrot.body'], mode: 'subtree'}]);
  assert.ok(!afterDelete.project.gameplay.some(b => b.id === 'carrot.anchor'));
  assert.ok(afterDelete.effects.dependencies.includes('carrot.anchor'));

  // Invalid target (non-mesh3d) is rejected
  assert.throws(() => applyOperations(valid, [{
    kind: 'putBehavior',
    behavior: {id: 'carrot.anchor', componentId: 'carrot.tap', kind: 'ui-anchor-3d', parameters: {targetId: 'scene.stage'}},
  }]), /E_NATIVE_REFERENCE/);

  // Invalid owner (mesh3d) is rejected
  assert.throws(() => applyOperations(valid, [{
    kind: 'putBehavior',
    behavior: {id: 'bad.owner', componentId: 'carrot.body', kind: 'ui-anchor-3d', parameters: {targetId: 'carrot.body'}},
  }]), /E_NATIVE_LAYOUT/);

  // Combining ui-anchor-3d with responsive-layout on a group is rejected
  assert.throws(() => applyOperations(valid, [
    {kind: 'createComponent', component: {id: 'conflict.grp', contract: 'native.group.v1', sceneId: 'scene.play', parameters: {width: 80, height: 80}}},
    {kind: 'putBehavior', behavior: {id: 'conflict.resp', componentId: 'conflict.grp', kind: 'responsive-layout', parameters: {x: 10, y: 10, scaleX: 1, scaleY: 1}}},
    {kind: 'putBehavior', behavior: {id: 'conflict.anchor', componentId: 'conflict.grp', kind: 'ui-anchor-3d', parameters: {targetId: 'carrot.body'}}},
  ]), /E_NATIVE_LAYOUT/);

  // Invalid minSizePx > maxSizePx is rejected
  assert.throws(() => applyOperations(valid, [{
    kind: 'putBehavior',
    behavior: {id: 'carrot.anchor', componentId: 'carrot.tap', kind: 'ui-anchor-3d', parameters: {targetId: 'carrot.body', minSizePx: 160, maxSizePx: 80}},
  }]), /E_NATIVE_PROPERTY/);
});

test('ui-anchor-3d projects nested 3D meshes across portrait and landscape, handles clicks, and syncs visibility', async () => {
  const project = buildAnchoredScene({groupOffsetX: 0.7, carrotX: -0.2, carrotZ: 0.25});
  const compiled = await compileNative(project, {target: 'standalone-browser-draft'});
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    await page.setContent(compiled.html, {waitUntil: 'load'});
    await page.waitForFunction(() => Boolean(globalThis.toraRuntime));

    const portraitAudit = await page.evaluate(() => globalThis.toraRuntime.auditSceneLayout());
    assert.equal(portraitAudit.ok, true, JSON.stringify(portraitAudit.defects));
    assert.equal(portraitAudit.anchors3d?.length, 1);
    const pAnchor = portraitAudit.anchors3d[0];
    assert.equal(pAnchor.id, 'carrot.tap');
    assert.equal(pAnchor.targetId, 'carrot.body');
    assert.equal(pAnchor.visible, true);
    assert.equal(pAnchor.occluded, false);
    // Nested world X = +0.5 should project right of screen center (x > 195) in portrait
    const pCenterX = (pAnchor.overlayBounds.left + pAnchor.overlayBounds.right) / 2;
    assert.ok(pCenterX > 205, `Expected nested mesh at world x=+0.5 to project right of center, got ${pCenterX}`);

    // Switch to landscape 844x390 and confirm re-projection without responsive-layout on carrot.tap
    await page.setViewportSize({width: 844, height: 390});
    await page.evaluate(() => new Promise(res => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(res))));
    const landscapeAudit = await page.evaluate(() => globalThis.toraRuntime.auditSceneLayout());
    assert.equal(landscapeAudit.ok, true, JSON.stringify(landscapeAudit.defects));
    const lAnchor = landscapeAudit.anchors3d[0];
    const lCenterX = (lAnchor.overlayBounds.left + lAnchor.overlayBounds.right) / 2;
    const lCenterY = (lAnchor.overlayBounds.top + lAnchor.overlayBounds.bottom) / 2;
    assert.ok(lCenterX > 360, `Expected landscape projected X > 360 (half of 700), got ${lCenterX}`);

    // Click the projected center of carrot.tap in landscape -> increments taps and hides carrot.body + carrot.tap
    const clickPoint = await page.evaluate(() => {
      const canvas = globalThis.document.querySelector('canvas');
      const audit = globalThis.toraRuntime.auditSceneLayout();
      const row = audit.interactive.find(r => r.id === 'carrot.tap');
      const rect = canvas.getBoundingClientRect();
      const {width, height, scale} = audit.viewport;
      return {
        x: rect.left + (rect.width - width * scale) / 2 + ((row.bounds.left + row.bounds.right) / 2) * scale,
        y: rect.top + (rect.height - height * scale) / 2 + ((row.bounds.top + row.bounds.bottom) / 2) * scale,
      };
    });
    assert.ok(Number.isFinite(clickPoint.x) && Number.isFinite(clickPoint.y));
    assert.ok(Math.abs(lCenterY - 195) < 120);
    await page.mouse.click(clickPoint.x, clickPoint.y);

    const afterState = await page.evaluate(() => ({
      state: globalThis.toraRuntime.state(),
      audit: globalThis.toraRuntime.auditSceneLayout(),
    }));
    assert.equal(afterState.state.variables.taps, 1);
    assert.equal(afterState.audit.interactive.some(r => r.id === 'carrot.tap'), false, 'syncVisibility must hide anchored button when 3D mesh is hidden');
  } finally {
    await browser.close();
  }
});

test('Creative QA detects off-screen, misaligned, and foreground-occluded 3D anchored targets', async t => {
  await mkdir('reports', {recursive: true});
  const root = await mkdtemp(resolve('reports/ui-anchor-3d-qa-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const browser = await chromium.launch({headless: true});
  t.after(() => browser.close());

  // 1. Clean anchored scene passes QA and exports anchors3d diagnostics
  const cleanProject = buildAnchoredScene({carrotX: 0, carrotZ: 0});
  const cleanHtml = (await compileNative(cleanProject, {target: 'standalone-browser-draft'})).html;
  const cleanReport = await runCreativeQa({
    html: cleanHtml, project: cleanProject, outputDir: resolve(root, 'clean'),
    motionFilmstrip: false, autoEndCard: false, browser,
  });
  assert.equal(cleanReport.ok, true, JSON.stringify(cleanReport.blockers));
  assert.ok(cleanReport.checks.browser.anchors3d?.length >= 4, 'QA should record anchors3d diagnostics across viewports');

  // 2. Off-screen 3D target triggers anchor-3d-target-offscreen
  const offscreenProject = buildAnchoredScene({carrotX: 4.5, carrotZ: 0});
  const offscreenHtml = (await compileNative(offscreenProject, {target: 'standalone-browser-draft'})).html;
  const offscreenReport = await runCreativeQa({
    html: offscreenHtml, project: offscreenProject, outputDir: resolve(root, 'offscreen'),
    motionFilmstrip: false, autoEndCard: false, browser,
  });
  assert.equal(offscreenReport.ok, false);
  assert.ok(offscreenReport.blockers.some(b => b.defectKind === 'anchor-3d-target-offscreen' && b.componentId === 'carrot.tap'), JSON.stringify(offscreenReport.blockers));

  // 3. Misaligned interactive overlay triggers anchor-3d-misaligned
  const misalignedProject = buildAnchoredScene({carrotX: 0, carrotZ: 0, offsetY: 200});
  const misalignedHtml = (await compileNative(misalignedProject, {target: 'standalone-browser-draft'})).html;
  const misalignedReport = await runCreativeQa({
    html: misalignedHtml, project: misalignedProject, outputDir: resolve(root, 'misaligned'),
    motionFilmstrip: false, autoEndCard: false, browser,
  });
  assert.equal(misalignedReport.ok, false);
  assert.ok(misalignedReport.blockers.some(b => b.defectKind === 'anchor-3d-misaligned' && b.componentId === 'carrot.tap'), JSON.stringify(misalignedReport.blockers));

  // 4. Foreground 3D blocker mesh (mushroom in front of carrot) triggers anchor-3d-occluded
  const occludedProject = buildAnchoredScene({carrotX: 0, carrotZ: 0, blocker: true});
  const occludedHtml = (await compileNative(occludedProject, {target: 'standalone-browser-draft'})).html;
  const occludedReport = await runCreativeQa({
    html: occludedHtml, project: occludedProject, outputDir: resolve(root, 'occluded'),
    motionFilmstrip: false, autoEndCard: false, browser,
  });
  assert.equal(occludedReport.ok, false);
  assert.ok(occludedReport.blockers.some(b => b.defectKind === 'anchor-3d-occluded' && b.componentId === 'carrot.tap' && b.metrics?.occluderId === 'mushroom.blocker'), JSON.stringify(occludedReport.blockers));
});

test('tap-targets-3d starter delivers a QA-passing 3D multi-target playable and supports custom GLB target swaps', async t => {
  await mkdir('reports', {recursive: true});
  const root = await mkdtemp(resolve('reports/starter-tap-targets-3d-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const store = new ProjectStore(resolve(root, 'store'));
  const service = new NativeService(store, new EditorState(store, {directory: resolve(root, 'state')}));
  const catalog = new AssetCatalog();

  const delivered = await composeStarter({
    id: 'bistro-starter',
    starter: 'tap-targets-3d',
    name: 'Bistro Rush',
    deliver: true,
  }, {service, catalog, workspaceRoot: root});
  assert.equal(delivered.status, 'DRAFT');
  assert.equal(delivered.qa.ok, true, JSON.stringify(delivered.qa.blockers));
  assert.equal(delivered.qa.storeCta['end-card'].ok, true);
  assert.equal(delivered.qa.storeCta.timeout.ok, true);
  assert.equal(delivered.qa.videoReachedEndCard, true);

  // Swapping another GLB into target1 succeeds without stack-and-serve burger subNode checks
  await catalog.load();
  const plateEntry = [...catalog.entries.values()].find(row => row.sourceId === 'kenney-food-kit' && row.sourceFile === 'Models/GLB format/plate.glb');
  assert.ok(plateEntry, 'expected plate.glb in kenney-food-kit catalog');
  const swapped = await composeStarter({
    id: 'bistro-custom-art',
    starter: 'tap-targets-3d',
    name: 'Custom Counter',
    includeLegacyDemos: true,
    art: {target1: plateEntry.id},
  }, {service, catalog, workspaceRoot: root});
  assert.equal(swapped.status, 'DRAFT');
});
