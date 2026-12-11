/* global document, URL */
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createEditorServer} from '../../scripts/lean/editor.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';

test('non-technical APIs: starters, .tora.json import, quick-edit with pixel fallback, QA readiness & security checks', async t => {
  const root = await mkdtemp(resolve('reports/non-tech-api-'));
  t.after(() => rm(root, {recursive: true, force: true}));

  const store = new ProjectStore(root);
  const server = await createEditorServer({store, port: 0});
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  });

  const get = path => globalThis.fetch(origin + path);
  const post = (path, body) => globalThis.fetch(origin + path, {
    method: 'POST',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });

  // 1. GET /api/starters returns offline starters & available templates
  const startersRes = await get('/api/starters');
  assert.equal(startersRes.status, 200);
  const startersData = await startersRes.json();
  assert.ok(startersData.templates.some(item => item.id === 'tap-targets' && item.kind === 'starter'));
  assert.ok(startersData.templates.some(item => item.id === 'stack-and-serve' && item.kind === 'starter'));
  assert.ok(startersData.templates.some(item => item.id === 'tap-targets-3d' && item.kind === 'starter'));

  // 2. POST /api/starters/compose creates an editable 2D playable with zero AI keys and exposes moments + quickEdit
  const composedRes = await post('/api/starters/compose', {starter: 'tap-targets', name: 'Turbo Pit'});
  assert.equal(composedRes.status, 201);
  const composed = await composedRes.json();
  assert.match(composed.projectId, /^turbo-pit/);

  const reviewRes = await get(`/api/projects/${composed.projectId}/review`);
  assert.equal(reviewRes.status, 200);
  const review = await reviewRes.json();
  assert.ok(review.moments.some(m => m.id === 'end-card'), 'starter must expose end-card moment');
  assert.ok(review.scopes.some(item => item.id === 'scene.win.cta'), 'starter must expose the Install button record scope');
  assert.ok(review.quickEdit.texts.length >= 3);
  assert.ok(review.quickEdit.colors.length >= 2);
  assert.ok(review.quickEdit.timings.length >= 1);
  assert.ok(review.quickEdit.media.some(item => item.kind === 'image'));
  assert.ok(review.quickEdit.media.some(item => item.kind === 'audio'));

  // 3. GET /api/projects/:id/assets/:assetId/raw streams asset bytes cleanly (and rejects bare /assets/raw)
  const firstImg = review.quickEdit.media.find(item => item.kind === 'image');
  const rawImgRes = await get(`/api/projects/${composed.projectId}/assets/${firstImg.assetId}/raw`);
  assert.equal(rawImgRes.status, 200);
  assert.match(rawImgRes.headers.get('content-type'), /^image\//);
  const badRawRes = await get(`/api/projects/${composed.projectId}/assets/raw`);
  assert.equal(badRawRes.status, 404);

  // 4. POST /api/projects/:id/quick-edit updates copy, button color (syncing hover/pressed), and timer atomically + supports Undo/Redo
  const ctaText = review.quickEdit.texts.find(item => item.isCta);
  const ctaColor = review.quickEdit.colors.find(item => item.isCta);
  const timer = review.quickEdit.timings[0];
  const qeRes = await post(`/api/projects/${composed.projectId}/quick-edit`, {
    expected: review.expected,
    edits: [
      {kind: 'text', componentId: ctaText.id, text: 'RACE NOW!'},
      {kind: 'color', componentId: ctaColor.componentId, key: ctaColor.key, value: '#22c55e', syncButtonStates: true},
      {kind: 'timing', behaviorId: timer.behaviorId, seconds: 35},
    ],
  });
  assert.equal(qeRes.status, 200);
  const qeBody = await qeRes.json();
  assert.equal(qeBody.quickEdit.texts.find(item => item.id === ctaText.id).text, 'RACE NOW!');
  assert.equal(qeBody.quickEdit.colors.find(item => item.componentId === ctaColor.componentId && item.key === 'fill').value, '#22c55e');
  assert.equal(qeBody.quickEdit.timings[0].seconds, 35);

  // Stale expected revision is rejected
  const staleRes = await post(`/api/projects/${composed.projectId}/quick-edit`, {
    expected: review.expected,
    edits: [{kind: 'text', componentId: ctaText.id, text: 'STALE'}],
  });
  assert.equal(staleRes.status, 409);

  // Unknown {{placeholder}} variable is rejected by validateDocument without corrupting state
  const badVarRes = await post(`/api/projects/${composed.projectId}/quick-edit`, {
    expected: {revisionId: qeBody.revisionId, contentHash: qeBody.contentHash},
    edits: [{kind: 'text', componentId: ctaText.id, text: 'Score: {{does_not_exist}}'}],
  });
  assert.equal(badVarRes.status, 422);

  // Undo & Redo work cleanly
  const afterEditReview = await (await get(`/api/projects/${composed.projectId}/review`)).json();
  assert.equal(afterEditReview.canUndo, true);
  assert.equal(afterEditReview.canRedo, false);
  const undoRes = await post(`/api/projects/${composed.projectId}/history`, {expected: afterEditReview.expected, action: 'undo'});
  assert.equal(undoRes.status, 200);
  const afterUndoReview = await (await get(`/api/projects/${composed.projectId}/review`)).json();
  assert.equal(afterUndoReview.canRedo, true);
  assert.equal(afterUndoReview.quickEdit.texts.find(item => item.id === ctaText.id).text, ctaText.text);
  const redoRes = await post(`/api/projects/${composed.projectId}/history`, {expected: afterUndoReview.expected, action: 'redo'});
  assert.equal(redoRes.status, 200);

  // 5. Export editable .tora.json and re-import via POST /api/projects/import (handling ID collision cleanly)
  const bundle = await (await get(`/api/projects/${composed.projectId}/review?bundle=1`)).json();
  const importRes = await post('/api/projects/import', {bundleText: JSON.stringify(bundle), copy: true});
  assert.equal(importRes.status, 201);
  const imported = await importRes.json();
  assert.notEqual(imported.projectId, composed.projectId);
  assert.match(imported.editorUrl, /^\/\?project=/);

  const badImport = await post('/api/projects/import', {bundleText: '{"not":"a-bundle"}', copy: true});
  assert.equal(badImport.status, 422);
  assert.equal((await badImport.json()).error, 'E_BUNDLE_INVALID');

  // 6. POST /api/projects/:id/qa runs 4-viewport QA and serves validated contact sheet PNG while blocking path traversal
  const latest = await (await get(`/api/projects/${composed.projectId}/review`)).json();
  const qaRes = await post(`/api/projects/${composed.projectId}/qa`, {
    revisionId: latest.expected.revisionId,
    target: 'standalone-browser-draft',
    fitTargetBudget: false,
  });
  assert.equal(qaRes.status, 200);
  const qa = await qaRes.json();
  assert.equal(qa.ok, true, JSON.stringify(qa.blockers));
  assert.ok(qa.bytes > 10000, `expected positive packaged QA bytes, got ${qa.bytes}`);
  assert.ok(qa.contactSheetUrl);
  const sheetRes = await get(qa.contactSheetUrl);
  assert.equal(sheetRes.status, 200);
  assert.equal(sheetRes.headers.get('content-type'), 'image/png');

  const traversalRes = await get(`/api/projects/${composed.projectId}/qa-asset?file=../../project.json`);
  assert.equal(traversalRes.status, 400);
  const nestedTraversalRes = await get(`/api/projects/${composed.projectId}/qa-asset?file=nested/../shot.png`);
  assert.equal(nestedTraversalRes.status, 400);
});

test('non-technical Playwright E2E: 1-click template, Quick Edit, device/safe-area preview, Visual RTL Localization & QA drawer', async t => {
  const root = await mkdtemp(resolve('reports/non-tech-e2e-'));
  const shotDir = resolve('reports/non-tech-visual');
  await mkdir(shotDir, {recursive: true});
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
    await rm(root, {recursive: true, force: true});
  });

  const store = new ProjectStore(root);
  server = await createEditorServer({store, port: 0});
  const origin = 'http://127.0.0.1:' + server.address().port;

  browser = await chromium.launch({headless: true});
  const errors = [];
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));

  // 1. Visit Studio Home (/?view=new) — verify Templates strip & Import .tora.json button are visible with zero API key!
  await page.goto(origin + '/?view=new', {waitUntil: 'networkidle'});
  await page.waitForSelector('.tora-template-card[data-starter-id="tap-targets"]');
  assert.equal(await page.locator('#launcher-import').isVisible(), true);
  await page.screenshot({path: resolve(shotDir, '01-studio-home-templates.png'), fullPage: true});

  // 2. Click 1-click template "Pit Stop Dash" (tap-targets) — lands directly in live Studio Editor!
  await page.click('.tora-template-card[data-starter-id="tap-targets"]');
  await page.waitForURL(/\?project=pit-stop-dash/);
  await page.waitForSelector('#review-before canvas');
  await page.waitForSelector('#review-device:not([disabled])');

  // 3. Switch to Quick Edit tab, update CTA text & color, verify Undo/Redo
  await page.click('#review-tab-quick');
  await page.waitForSelector('#review-quick-edit-pane .tora-qe-card');
  const firstInput = page.locator('#review-quick-edit-pane .tora-qe-card input[type="text"]').first();
  await firstInput.fill('RACE FREE');
  await page.locator('#review-quick-edit-pane .tora-qe-card .tora-qe-apply').first().click();
  await page.waitForSelector('#review-undo:not([hidden])');
  assert.equal(await firstInput.inputValue(), 'RACE FREE');

  // Toggle Ad Safe-Area Overlay & preview Small Phone (320x568)
  await page.selectOption('#review-device', 'small-phone');
  await page.click('#review-safe-areas');
  assert.equal(await page.locator('#review-safe-areas').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#review-before .tora-safe-overlay').isVisible(), true);
  await page.waitForTimeout(200);
  await page.screenshot({path: resolve(shotDir, '02-quick-edit-safe-areas.png')});

  // Switch back to Modern Phone and turn off safe areas
  await page.selectOption('#review-device', 'modern-phone');
  await page.click('#review-safe-areas');

  // 4. Open + Variant -> Language / Localization -> pick Arabic (RTL) -> fill Visual Translation Table (ZERO raw JSON!)
  await page.click('#review-variant-add');
  await page.selectOption('#review-variant-preset', 'locale');
  await page.selectOption('#review-variant-language-select', 'ar');
  assert.equal(await page.locator('#review-variant-language').inputValue(), 'ar');
  assert.equal(await page.locator('#review-variant-rtl-badge').isVisible(), true);
  assert.equal(await page.locator('#review-variant-label').inputValue(), 'Arabic');
  assert.equal(await page.locator('#review-variant-id').inputValue(), 'arabic');
  const locInputs = page.locator('#review-variant-translation-rows input[data-loc-key]');
  const locCount = await locInputs.count();
  assert.ok(locCount >= 3, 'visual translation table should render one input per visible string');
  await locInputs.first().fill('العب الآن');
  await page.screenshot({path: resolve(shotDir, '03-visual-localization-rtl.png')});
  await page.click('#review-variant-create');
  await page.locator('#review-variant-arabic[aria-pressed="true"]').waitFor();

  // Quick Edit while Arabic variant is active updates only the variant, leaving Base ('RACE FREE') untouched!
  await firstInput.fill('العب مجانا');
  const firstApply = page.locator('#review-quick-edit-pane .tora-qe-card .tora-qe-apply').first();
  await firstApply.click();
  await page.waitForFunction(() => {
    const input = document.querySelector('#review-quick-edit-pane .tora-qe-card input[type="text"]');
    const btn = document.querySelector('#review-quick-edit-pane .tora-qe-card .tora-qe-apply');
    return input?.value === 'العب مجانا' && btn?.disabled === true && /Updated .* in Arabic/i.test(document.querySelector('#review-status')?.textContent ?? '');
  });
  await page.click('#review-variant-base');
  await page.locator('#review-variant-base[aria-pressed="true"]').waitFor();
  assert.equal(await firstInput.inputValue(), 'RACE FREE');
  await page.click('#review-variant-arabic');
  await page.locator('#review-variant-arabic[aria-pressed="true"]').waitFor();
  assert.equal(await firstInput.inputValue(), 'العب مجانا');

  // Edit existing Arabic variant, then delete it cleanly with 2-click safety confirmation
  await page.click('#review-variant-delta-summary');
  await page.click('#review-variant-edit');
  assert.equal(await page.locator('#review-variant-id').getAttribute('readonly'), '');
  await page.fill('#review-variant-label', 'Arabic (GCC)');
  await page.locator('#review-variant-translation-rows input[data-loc-key]').first().fill('ابدأ السباق');
  await page.click('#review-variant-create');
  await page.locator('#review-variant-arabic', {hasText: 'Arabic (GCC)'}).waitFor();
  assert.match(await page.locator('#review-variant-delta-list').textContent(), /ابدأ السباق/);
  await page.click('#review-variant-delete');
  assert.equal(await page.locator('#review-variant-delete').textContent(), 'Confirm delete?');
  await page.click('#review-variant-delete');
  await page.locator('#review-variant-arabic').waitFor({state: 'detached'});

  // 5. Run 1-Click QA Readiness Check drawer and capture screenshot with rendered 4-viewport contact sheet!
  await page.click('#review-qa-summary');
  await page.click('#review-qa-run');
  await page.waitForSelector('.tora-qa-sheet-img', {timeout: 30000});
  assert.match(await page.locator('#review-qa-summary').textContent(), /Passed/);
  await page.waitForTimeout(200);
  await page.screenshot({path: resolve(shotDir, '04-qa-readiness-drawer.png')});

  // 6. Editing after QA resets the stale QA badge back to "Check QA"
  await firstInput.fill('RACE TODAY');
  await page.locator('#review-quick-edit-pane .tora-qe-card .tora-qe-apply').first().click();
  await page.waitForFunction(() => document.getElementById('review-qa-summary')?.textContent === 'Check QA');

  await context.close();
  assert.deepEqual(errors, []);
});

test('creation chat saves an external MCP handoff without BYOK or model calls', async t => {
  const root = await mkdtemp(resolve('reports/creation-chat-'));
  const shotDir = resolve('reports/creation-chat-visual');
  await mkdir(shotDir, {recursive: true});
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
    await rm(root, {recursive: true, force: true});
  });

  server = await createEditorServer({store: new ProjectStore(root), port: 0});
  const origin = 'http://127.0.0.1:' + server.address().port;

  browser = await chromium.launch({headless: true});
  const errors = [];
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}});
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));

  const brief = 'Build a 15-second burger stacking playable with sunny kitchen art, a clear win card, and a Store CTA.';
  await page.goto(origin + '/?view=new', {waitUntil: 'networkidle'});
  await page.waitForSelector('#launcher-chat-form');
  assert.equal(await page.locator('#launcher-chat-welcome').isVisible(), true);
  await page.fill('#launcher-chat-text', brief);
  await page.screenshot({path: resolve(shotDir, '01-creation-chat.png'), fullPage: true});
  await page.click('#launcher-chat-submit');
  await page.waitForSelector('#launcher-chat-thread .tora-copy-mcp-prompt');
  await page.getByRole('button', {name: 'Open editable project'}).click();
  await page.waitForURL(/\?project=chat-/);

  const projectId = new URL(page.url()).searchParams.get('project');
  const review = await globalThis.fetch(`${origin}/api/projects/${projectId}/review`).then(r => r.json());
  assert.equal(review.requests.length, 1);
  assert.equal(review.requests[0].status, 'waiting');
  assert.equal(review.requests[0].notes[0].text, brief);
  assert.deepEqual(review.requests[0].notes[0].scope, ['$project.base']);
  assert.equal(review.requests[0].notes[0].allowCreates, true);

  await page.waitForSelector('#review-chat-pane');
  assert.equal(await page.locator('#review-tab-chat').isVisible(), true);
  assert.equal(await page.locator('#review-chat-pane').isVisible(), true);
  await page.waitForFunction(text => document.querySelector('#review-thread')?.textContent.includes(text), brief);
  assert.match(await page.locator('#review-thread').textContent(), /Build a 15-second burger stacking/);
  assert.equal(await page.locator('#review-route-hint').textContent(), 'Chat messages are handed to your external MCP client; no model runs in Tora.');
  await page.screenshot({path: resolve(shotDir, '02-chat-handoff.png'), fullPage: true});

  const connection = await globalThis.fetch(`${origin}/api/review/connection`);
  assert.equal(connection.status, 404);

  await context.close();
  assert.deepEqual(errors, []);
});
