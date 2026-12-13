/* global document, location, URLSearchParams, window */
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {extname, resolve} from 'node:path';
import {createServer} from 'node:http';
import {URL} from 'node:url';
import {chromium} from 'playwright';
import {createEditorServer} from '../../scripts/lean/editor.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {lowerAssets} from '../../scripts/lean/native/assets.mjs';
import {DEMO_PROJECTS, materializeDemo} from '../../scripts/lean/native/demos.mjs';
import {analyzeAudio} from '../../scripts/lean/native/audio-analysis.mjs';
import {Buffer} from 'node:buffer';
import {networkTargets} from '../../scripts/lean/native/network-targets.mjs';
import {readZip} from '../../scripts/lean/native/zip.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
};

async function startStaticDir(dir, prefix = '') {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = url.pathname;
    if (prefix) {
      if (!rel.startsWith(prefix)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      rel = rel.slice(prefix.length);
    }
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const target = resolve(dir, rel.replace(/^\/+/, ''));
    if (!target.startsWith(resolve(dir))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const data = await readFile(target);
      res.writeHead(200, {'Content-Type': MIME[extname(target)] ?? 'application/octet-stream'});
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    },
  };
}

test('local editor exposes Tora demos from intake, header menu, and direct ?project URLs', async t => {
  const root = await mkdtemp(resolve('reports/demo-editor-local-'));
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
  const origin = `http://127.0.0.1:${server.address().port}`;

  const listed = await globalThis.fetch(`${origin}/api/demos`).then(r => r.json());
  assert.deepEqual(listed.demos.map(d => d.id), DEMO_PROJECTS.map(d => d.id));

  browser = await chromium.launch({headless: true});
  const errors = [];
  const page = await browser.newPage({viewport: {width: 1366, height: 860}});
  page.on('pageerror', err => errors.push(err.message));

  // 1. Open intake (/?view=new) and click Sky Blaster 3D demo card
  await page.goto(`${origin}/?view=new`, {waitUntil: 'networkidle'});
  await page.waitForSelector('.tora-demo-card[data-demo-id="sky-blaster"]');
  const demoCards = await page.locator('.tora-demo-card').count();
  assert.equal(demoCards, DEMO_PROJECTS.length);
  await page.click('.tora-demo-card[data-demo-id="sky-blaster"]');
  await page.waitForURL(/\?project=sky-blaster/);
  await page.waitForSelector('#review-before-toggle:not([disabled])');
  assert.match(await page.textContent('#review-title'), /Sky Blaster/i);

  // 2. Switch to Mini Golf from the header Demos menu
  await page.waitForSelector('#review-demos:not([hidden])');
  await page.click('#review-demos summary');
  await page.click('#review-demo-list button[data-demo-id="mini-golf"]');
  await page.waitForURL(/\?project=mini-golf/);
  await page.waitForSelector('#review-before-toggle:not([disabled])');
  assert.match(await page.textContent('#review-title'), /Mini Golf/i);

  // 3. Direct URL alias (?project=tiny-harvest-win-cta) auto-materializes Tiny Harvest
  await page.goto(`${origin}/?project=tiny-harvest-win-cta`, {waitUntil: 'load'});
  await page.waitForURL(/\?project=tiny-harvest$/);
  await page.waitForSelector('#review-before-toggle:not([disabled])');
  assert.match(await page.textContent('#review-title'), /Tiny Harvest/i);

  assert.deepEqual(errors, []);
});

test('hosted static editor serves Tora demos via ?project and Demos menu with exports', async t => {
  const pagesDir = resolve('dist/pages-editor');
  const exists = await stat(resolve(pagesDir, 'demos.json')).then(() => true, () => false);
  if (!exists) {
    t.skip('Run node scripts/build-pages-editor.mjs first to build dist/pages-editor');
    return;
  }
  let host, browser;
  t.after(async () => {
    await browser?.close();
    await host?.close();
  });
  host = await startStaticDir(pagesDir, '/tora/editor');

  browser = await chromium.launch({headless: true});
  const errors = [];
  const page = await browser.newPage({viewport: {width: 1366, height: 860}});
  page.on('pageerror', err => errors.push(err.message));

  for (const [queryId, expectedId, expectedTitle] of [
    ['tiny-harvest', 'tiny-harvest', /Tiny Harvest/i],
    ['traffic-tycoon', 'traffic-tycoon', /Traffic Tycoon/i],
    ['mini-golf', 'mini-golf', /Mini Golf/i],
    ['sky-blaster', 'sky-blaster', /Sky Blaster/i],
    ['vector-vault', 'vector-vault', /Vector Vault/i],
    ['cannon-keep-signal', 'cannon-keep-signal', /Cannon Keep/i],
    ['cube-arrow', 'vector-vault', /Vector Vault/i],
    ['tiny-harvest-win-cta', 'tiny-harvest', /Tiny Harvest/i],
  ]) {
    await page.goto(`${host.origin}/tora/editor/?project=${queryId}`, {waitUntil: 'networkidle'});
    await page.waitForSelector('.review-header nav a[href="../"]');
    await page.waitForSelector('#review-before-toggle:not([disabled])');
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('project')), expectedId);
    assert.match(await page.textContent('#review-title'), expectedTitle);
    const hasBack = await page.locator('.review-header nav a[href="../"]').count();
    assert.equal(hasBack, 1);
    const newHidden = await page.locator('#review-new-link').isHidden();
    assert.equal(newHidden, true);
  }

  // Switch from Tiny Harvest to Traffic Tycoon inside the hosted Demos menu
  await page.click('#review-demos summary');
  await page.click('#review-demo-list button[data-demo-id="traffic-tycoon"]');
  await page.waitForURL(/\/tora\/editor\/\?project=traffic-tycoon/);
  await page.waitForSelector('#review-before canvas');
  assert.match(await page.textContent('#review-title'), /Traffic Tycoon/i);

  // Verify review moments work in hosted mode (End card + Timeout)
  await page.click('#review-moments button[data-moment="end-card"]');
  await page.click('#review-moments button[data-moment="timeout"]');
  await page.click('#review-moments button[data-moment="opening"]');

  // Verify unmodified Base demo pre-baked exports work across all non-browser ad-network targets
  const hostedArtifacts = await page.evaluate(async targets => {
    const output = {};
    for (const target of targets) output[target] = await globalThis.toraHostedReview.request('/api/projects/traffic-tycoon/export', {revisionId: 'seed', target});
    return output;
  }, networkTargets.filter(target => target.hostKind !== 'browser').map(target => target.id));
  for (const target of networkTargets.filter(target => target.hostKind !== 'browser')) {
    const artifact = hostedArtifacts[target.id]; assert.ok(artifact.html, target.id);
    if (target.packaging === 'zip') {
      assert.ok(artifact.archiveBase64, target.id); const entries = readZip(Buffer.from(artifact.archiveBase64, 'base64'));
      assert.ok(entries.some(entry => entry.name.endsWith('.html')), target.id);
      if (target.id === 'tiktok-ads-playable') assert.ok(entries.some(entry => entry.name === 'config.json'));
    }
  }

  // Verify hosted interactive sandbox: Banner visible, Quick Edit active by default, live Budget works, Quick Edit + Undo/Redo, and visual Variants work 100% client-side!
  assert.equal(await page.locator('#tora-sandbox-banner').isVisible(), true);
  assert.equal(await page.locator('#review-tab-quick').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#review-tab-chat').isVisible(), true);
  assert.equal(await page.locator('#review-note').isHidden(), true);
  await page.click('#review-tab-chat');
  assert.equal(await page.locator('#review-tab-chat').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#review-chat-pane').isVisible(), true);
  assert.equal(await page.locator('#review-note').isVisible(), true);
  await page.click('#review-tab-quick');
  assert.equal(await page.locator('#review-tab-quick').getAttribute('aria-selected'), 'true');
  await page.waitForFunction(() => /Estimated ·/.test(document.getElementById('review-budget-summary')?.textContent ?? ''));

  const firstTextInput = page.locator('#review-quick-edit-pane .tora-qe-card input[type="text"]').first();
  await firstTextInput.waitFor();
  const originalCopy = await firstTextInput.inputValue();
  await firstTextInput.fill('PLAY FREE');
  await page.locator('#review-quick-edit-pane .tora-qe-card .tora-qe-apply').first().click();
  await page.waitForSelector('#review-undo:not([hidden])');
  assert.equal(await firstTextInput.inputValue(), 'PLAY FREE');
  await page.click('#review-undo');
  await page.waitForSelector('#review-redo:not([hidden])');
  assert.equal(await firstTextInput.inputValue(), originalCopy);
  await page.click('#review-redo');
  assert.equal(await firstTextInput.inputValue(), 'PLAY FREE');

  // Create a visual variant directly in the hosted browser sandbox
  await page.click('#review-variant-add');
  await page.fill('#review-variant-label', 'Bold CTA');
  assert.equal(await page.locator('#review-variant-id').inputValue(), 'bold-cta');
  await page.selectOption('#review-variant-preset', 'high-contrast-cta');
  await page.click('#review-variant-create');
  await page.locator('#review-variant-bold-cta[aria-pressed="true"]').waitFor();
  await page.waitForFunction(() => /Estimated ·/.test(document.getElementById('review-budget-summary')?.textContent ?? ''));
  assert.match(await page.locator('.tora-qe-variant-notice').textContent(), /Editing variant: Bold CTA/);
  // Quick Edit changes while a variant is active must save to that variant only and leave Base untouched.
  await firstTextInput.fill('BOLD ONLY');
  await page.locator('#review-quick-edit-pane .tora-qe-card .tora-qe-apply').first().click();
  await page.waitForFunction(() => document.querySelector('#review-quick-edit-pane .tora-qe-card input[type="text"]')?.value === 'BOLD ONLY');
  await page.click('#review-variant-delta-summary');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path: resolve('reports/non-tech-visual/05-hosted-sandbox.png')});
  const exportedBundle = await page.evaluate(() => globalThis.toraHostedReview.request('/api/projects/traffic-tycoon/review?bundle=1'));
  assert.ok(exportedBundle.text && exportedBundle.text.includes('PLAY FREE') && exportedBundle.text.includes('bold-cta') && exportedBundle.text.includes('BOLD ONLY'));

  // Switching back to Base must show Base's original 'PLAY FREE' untouched by the variant edit.
  await page.click('#review-variant-base');
  await page.locator('#review-variant-base[aria-pressed="true"]').waitFor();
  assert.equal(await firstTextInput.inputValue(), 'PLAY FREE');
  await page.click('#review-variant-bold-cta');
  await page.locator('#review-variant-bold-cta[aria-pressed="true"]').waitFor();
  assert.equal(await firstTextInput.inputValue(), 'BOLD ONLY');

  // Edited playables & variants honestly direct users to .tora.json + local Tora Studio instead of returning stale pre-baked HTML
  const editedExportErr = await page.evaluate(async () => {
    try {
      await globalThis.toraHostedReview.request('/api/projects/traffic-tycoon/export', {revisionId: 'seed', target: 'unity-ads-ua-playable', variantId: 'bold-cta'});
      return null;
    } catch (err) {
      return err.message;
    }
  });
  assert.match(editedExportErr ?? '', /\.tora\.json.*npx @tora-editor\/tora editor/);

  await page.click('#review-variant-reset');
  await page.locator('#review-variant-base[aria-pressed="true"]').waitFor();
  const modifiedBaseExportErr = await page.evaluate(async () => {
    try {
      await globalThis.toraHostedReview.request('/api/projects/traffic-tycoon/export', {revisionId: 'seed', target: 'unity-ads-ua-playable'});
      return null;
    } catch (err) {
      return err.message;
    }
  });
  assert.match(modifiedBaseExportErr ?? '', /\.tora\.json.*npx @tora-editor\/tora editor/);

  assert.deepEqual(errors, []);
});

test('showcase playables use compressed unique MP3 audio and celebratory win fanfares', async t => {
  const root = await mkdtemp(resolve('reports/demo-audio-audit-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const store = new ProjectStore(root);
  const service = new NativeService(store, new EditorState(store));
  const seenAudioHashes = new Map();
  for (const demo of DEMO_PROJECTS) {
    await materializeDemo(service, demo.id, {overwrite: true});
    const {project} = await service.read(demo.id);
    const audioAssets = project.assets.filter(a => a.mime.startsWith('audio/'));
    assert.ok(audioAssets.length >= 5, `${demo.id} must have >=5 audio assets`);
    for (const asset of audioAssets) {
      assert.equal(asset.mime, 'audio/mpeg', `${demo.id}:${asset.id} must be compressed MP3`);
      assert.ok(!seenAudioHashes.has(asset.hash), `Duplicate audio hash between ${demo.id}:${asset.id} and ${seenAudioHashes.get(asset.hash)}`);
      seenAudioHashes.set(asset.hash, `${demo.id}:${asset.id}`);
    }
    const winAudio = project.gameplay.find(behavior => behavior.kind === 'audio' && behavior.parameters.role === 'win');
    const winComponent = project.components.find(component => component.id === winAudio?.componentId);
    const winAssetId = winComponent?.assetSlots.find(slot => slot.slotId === 'source')?.assetId;
    const winMeta = audioAssets.find(a => a.id === winAssetId)
      ?? audioAssets.find(a => /(?:win|victory)/i.test(a.id));
    assert.ok(winMeta, `${demo.id} must define a win/victory audio asset`);
    const [lowered] = await lowerAssets(resolve(root, demo.id), [winMeta]);
    const bytes = Buffer.from(lowered.data, 'base64');
    const analysis = await analyzeAudio(new Uint8Array(bytes), 'audio/mpeg');
    assert.ok(analysis.trimmedDurationSec >= 1.6, `${demo.id} win fanfare must be >= 1.6s, got ${analysis.trimmedDurationSec}`);
    assert.notEqual(analysis.pitchContour, 'falling', `${demo.id} win fanfare must not have a falling contour`);
    assert.ok(analysis.peakDbfs <= -0.4, `${demo.id} win fanfare must not clip`);
  }
});
