import {build} from 'esbuild';
import {mkdir, writeFile, cp, rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import process from 'node:process';
import {reviewRuntimeBundle} from './lean/native/compiler.mjs';
import {DEMO_PROJECTS, DEMO_ALIASES, buildDemoSeed} from './lean/native/demos.mjs';
import {networkTargets} from './lean/native/network-targets.mjs';

const root = resolve(import.meta.dirname, '..');

async function buildSandboxCoreBundle(outfile) {
  await build({
    stdin: {
      contents: `
        export {summarizeQuickEdit, applyQuickEditInMemory} from './scripts/lean/native/quick-edit.mjs';
        export {
          VARIANTS_FORMAT,
          emptyVariantStore,
          extractLocalizableStrings,
          visibleStringVariables,
          validateVariantStore,
          materializeVariant,
          createPresetOverlay,
        } from './scripts/lean/native/variants-core.mjs';
        export {projectBundle, readProjectBundle} from './scripts/lean/native/project-bundle.mjs';
        export {networkTargets, acceptsTargetBytes} from './scripts/lean/native/network-targets.mjs';
        export {references} from './scripts/lean/native/document.mjs';
      `,
      resolveDir: root,
      sourcefile: 'sandbox-core-entry.mjs',
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    outfile,
  });
}

export async function buildPagesEditor(out = resolve(root, 'dist/pages-editor'), {seeds: suppliedSeeds} = {}) {
  await rm(out, {recursive: true, force: true});
  await mkdir(resolve(out, 'seeds'), {recursive: true});

  const seeds = [];
  for (const demo of DEMO_PROJECTS) {
    const seed = suppliedSeeds?.find(item => item.id === demo.id) ?? await buildDemoSeed(demo.id, root);
    seeds.push(seed);
    await writeFile(resolve(out, 'seeds', `${demo.id}.json`), JSON.stringify({
      id: seed.id,
      meta: seed.meta,
      doc: seed.doc,
      render: seed.render,
      metadata: seed.metadata,
      exportedHtml: seed.unityHtml,
      applovinHtml: seed.applovinHtml,
      standaloneHtml: seed.standaloneHtml,
      networkArtifacts: seed.networkArtifacts,
      bundleText: seed.bundleText,
    }));
  }

  const demosManifest = {
    defaultProject: DEMO_PROJECTS[0].id,
    aliases: DEMO_ALIASES,
    demos: seeds.map(seed => ({
      ...seed.meta,
      revisionId: seed.doc.revisionId,
      installed: true,
      seedFile: `seeds/${seed.id}.json`,
    })),
  };

  await cp(resolve(root, 'scripts/lean/editor/brand'), resolve(out, 'brand'), {recursive: true});
  await cp(resolve(root, 'scripts/lean/editor/review-editor.css'), resolve(out, 'review-editor.css'));
  await cp(resolve(root, 'scripts/lean/editor/review-editor.js'), resolve(out, 'review-editor.js'));
  await cp(resolve(root, 'scripts/lean/editor/quick-edit-panel.js'), resolve(out, 'quick-edit-panel.js'));
  await buildSandboxCoreBundle(resolve(out, 'sandbox-core.js'));
  await writeFile(resolve(out, 'review-runtime.js'), await reviewRuntimeBundle());
  await writeFile(resolve(out, 'demos.json'), JSON.stringify(demosManifest, null, 2) + '\n');

  const cacheBust = encodeURIComponent(seeds.map(s => s.doc.revisionId.slice(0, 8)).join('-'));
  const hostedEntry = `/* global document,location,URL,URLSearchParams,fetch,localStorage,indexedDB,crypto */
import {
  summarizeQuickEdit,
  applyQuickEditInMemory,
  emptyVariantStore,
  extractLocalizableStrings,
  visibleStringVariables,
  validateVariantStore,
  materializeVariant,
  createPresetOverlay,
  projectBundle,
  readProjectBundle,
  networkTargets,
  acceptsTargetBytes,
  references,
} from './sandbox-core.js?v=${cacheBust}';

const base = new URL('./', import.meta.url);
const manifest = await fetch(new URL('demos.json?v=${cacheBust}', base), {cache: 'no-store'}).then(r => {
  if (!r.ok) throw Error('Could not load Tora demo catalog.');
  return r.json();
});

function openSandboxDb() {
  return new Promise((resolveDb, rejectDb) => {
    if (typeof indexedDB === 'undefined') { resolveDb(null); return; }
    const req = indexedDB.open('tora-hosted-sandbox', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('imports')) req.result.createObjectStore('imports');
    };
    req.onsuccess = () => resolveDb(req.result);
    req.onerror = () => rejectDb(req.error);
  }).catch(() => null);
}

async function saveImportedBundle(id, payload) {
  const db = await openSandboxDb();
  if (!db) throw Error('Browser storage is unavailable for large project imports.');
  await new Promise((res, rej) => {
    const tx = db.transaction('imports', 'readwrite');
    tx.objectStore('imports').put(payload, id);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

async function loadImportedBundle(id) {
  const db = await openSandboxDb();
  if (!db) return null;
  return new Promise(res => {
    const tx = db.transaction('imports', 'readonly');
    const get = tx.objectStore('imports').get(id);
    get.onsuccess = () => res(get.result ?? null);
    get.onerror = () => res(null);
  });
}

const query = new URLSearchParams(location.search);
const requested = query.get('project') || manifest.defaultProject;
const isImported = query.get('imported') === '1';
const resolvedId = manifest.aliases?.[requested] || requested;

let seed = null;
if (isImported && requested) {
  const saved = await loadImportedBundle(requested);
  if (saved) {
    const assetsList = saved.project.assets.map(a => ({...a, data: saved.assets[a.hash]}));
    seed = {
      id: saved.project.projectId,
      meta: {id: saved.project.projectId, name: saved.project.creativeBrief?.goal ?? saved.project.projectId},
      doc: {project: saved.project, revisionId: saved.project.revisionId},
      render: {assets: assetsList},
      metadata: {
        expected: {revisionId: saved.project.revisionId, contentHash: 'sha256:imported'},
        accepted: false,
        canUndo: false,
        canRedo: false,
        name: saved.project.creativeBrief?.goal ?? saved.project.projectId,
        storeUrl: saved.project.base?.storeUrl ?? '',
        moments: [
          {id: 'opening', label: 'Opening'},
          {id: 'first-input', label: 'First input'},
          ...(saved.project.scenes?.some(s => s.role === 'end-card') ? [{id: 'end-card', label: 'End card'}, {id: 'timeout', label: 'Timeout'}] : []),
        ],
        targets: [],
        requests: [],
        variants: saved.variants ?? emptyVariantStore(),
      },
      imported: true,
      importToken: saved.importToken ?? null,
    };
  }
}

if (!seed) {
  const activeDemo = manifest.demos.find(d => d.id === resolvedId) || manifest.demos[0];
  seed = await fetch(new URL(activeDemo.seedFile + '?v=' + encodeURIComponent(activeDemo.revisionId), base), {cache: 'no-store'}).then(r => {
    if (!r.ok) throw Error('Could not load ' + activeDemo.name + '.');
    return r.json();
  });
}

const storageKey = 'tora.hosted.sandbox.v2:' + seed.id;
const seedVersionKey = seed.importToken ?? seed.metadata.expected.revisionId;
let savedState = null;
try {
  savedState = JSON.parse(localStorage.getItem(storageKey) || 'null');
} catch {
  savedState = null;
}

const initialProject = structuredClone(seed.doc.project);
const history = [initialProject];
const revisionIds = [seed.metadata.expected.revisionId];
let historyIndex = 0;
let variantsStore = structuredClone(seed.metadata.variants?.variants ? {
  format: seed.metadata.variants.format || 'tora-variants-1',
  revision: seed.metadata.variants.revision || 0,
  variants: seed.metadata.variants.variants,
} : emptyVariantStore());
let accepted = Boolean(seed.metadata.accepted);
let requests = [];

if (savedState && savedState.seedRevisionId === seedVersionKey) {
  if (savedState.project) {
    const revId = /^rev-[a-f0-9-]{36}$/.test(savedState.project.revisionId) ? savedState.project.revisionId : 'rev-' + crypto.randomUUID();
    savedState.project.revisionId = revId;
    history.push(savedState.project);
    revisionIds.push(revId);
    historyIndex = history.length - 1;
  }
  if (savedState.variantsStore) variantsStore = savedState.variantsStore;
  accepted = Boolean(savedState.accepted);
  requests = Array.isArray(savedState.requests) ? savedState.requests : [];
}

const currentProject = () => history[historyIndex];
const revisionIdFor = index => revisionIds[index] ?? seed.metadata.expected.revisionId;
const pushRevision = nextProject => {
  history.splice(historyIndex + 1);
  revisionIds.splice(historyIndex + 1);
  const nextRev = 'rev-' + crypto.randomUUID();
  nextProject.revisionId = nextRev;
  history.push(nextProject);
  revisionIds.push(nextRev);
  historyIndex = history.length - 1;
};
const contentHashFor = proj => 'sha256:sandbox-' + JSON.stringify(proj).length + '-' + historyIndex;
const variantHashFor = store => 'sha256:variants-' + store.revision + '-' + JSON.stringify(store.variants).length;

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      seedRevisionId: seedVersionKey,
      project: historyIndex > 0 ? currentProject() : null,
      variantsStore,
      accepted,
      requests,
    }));
  } catch { /* ignore quota errors */ }
}

function listVariantsPayload() {
  const proj = currentProject();
  const validation = validateVariantStore(variantsStore, proj, {failOnOrphans: false, failOnIncomplete: false});
  const localizable = extractLocalizableStrings(proj);
  const visible = visibleStringVariables(proj);
  localizable.variables = Object.fromEntries(
    (proj.variables ?? []).filter(v => v.type === 'string' && visible.has(v.id)).map(v => [v.id, v.initial]),
  );
  return {
    ...variantsStore,
    hash: variantHashFor(variantsStore),
    diagnostics: [...validation.diagnostics, ...validation.orphans, ...validation.incomplete],
    localizable,
    baseRevisionId: revisionIdFor(historyIndex),
    baseContentHash: contentHashFor(proj),
  };
}

function estimateHostedBudget(targetId, variantId) {
  const target = networkTargets.find(item => item.id === targetId) ?? networkTargets[0];
  let proj = currentProject();
  if (variantId && variantId !== 'base') {
    const found = variantsStore.variants.find(item => item.id === variantId);
    if (found) proj = materializeVariant(proj, found);
  }
  const used = new Set(references([proj.components, proj.gameplay, proj.events, proj.eventBindings]));
  let images2dBytes = 0, models3dBytes = 0, audioBytes = 0;
  const perAsset = (proj.assets ?? []).map(asset => {
    const b = Number(asset.bytes ?? 0);
    if (asset.mime?.startsWith('image/')) images2dBytes += b;
    else if (asset.mime?.startsWith('audio/')) audioBytes += b;
    else models3dBytes += b;
    return {id: asset.id, rawBytes: b, bytes: b, unused: !used.has(asset.id)};
  });
  const baseOverhead = proj.components.some(c => c.contract === 'native.stage3d.v1') ? 480000 : 120000;
  const totalBytes = Math.round((images2dBytes + models3dBytes + audioBytes) * 1.34 + baseOverhead);
  const status = !acceptsTargetBytes(target, totalBytes) ? 'over' : target.maxBytes !== null && totalBytes >= target.maxBytes * 0.95 ? 'tight' : 'ok';
  return {
    target: target.id,
    variantId: variantId ?? 'base',
    measurement: 'estimated',
    status,
    totalBytes,
    targetLimitBytes: target.maxBytes,
    images2dBytes,
    models3dBytes,
    audioBytes,
    unusedAssetCount: perAsset.filter(a => a.unused).length,
    topAssets: [...perAsset].sort((a, b) => b.rawBytes - a.rawBytes).slice(0, 3),
  };
}

const currentMetadata = () => {
  const proj = currentProject();
  return {
    ...seed.metadata,
    expected: {revisionId: revisionIdFor(historyIndex), contentHash: contentHashFor(proj)},
    name: proj.creativeBrief?.goal ?? seed.metadata.name,
    storeUrl: proj.base?.storeUrl ?? '',
    accepted,
    canUndo: historyIndex > 0,
    canRedo: historyIndex < history.length - 1,
    quickEdit: summarizeQuickEdit(proj),
    variants: listVariantsPayload(),
    requests,
  };
};

globalThis.toraHostedReview = {
  async request(path, body) {
    const url = new URL(path, location.origin);
    const p = url.pathname;
    if (!body) {
      if (p.endsWith('/api/creation/capabilities')) return {networkTargets: ${JSON.stringify(networkTargets)}};
      if (p.endsWith('/api/demos')) return {demos: manifest.demos};
      if (p.endsWith('/review/connection')) return {configured: false, supportedProviders: []};
      if (p.endsWith('/budget')) {
        return estimateHostedBudget(url.searchParams.get('target') || 'unity-ads-ua-playable', url.searchParams.get('variant') || 'base');
      }
      if (p.endsWith('/variants')) {
        const variantId = url.searchParams.get('variant');
        if (!variantId) return listVariantsPayload();
        const variant = variantsStore.variants.find(item => item.id === variantId);
        if (!variant) throw Error('E_NATIVE_NOT_FOUND');
        return {project: materializeVariant(currentProject(), variant), variant};
      }
      if (p.endsWith('/review')) {
        if (url.searchParams.get('bundle') === '1') {
          const assetsMap = Object.fromEntries((seed.render?.assets ?? []).map(a => [a.hash, a.data]));
          return {text: projectBundle(currentProject(), assetsMap, variantsStore.variants.length ? variantsStore : undefined)};
        }
        return currentMetadata();
      }
      if (p.endsWith('/render')) return structuredClone(seed.render);
      return {project: structuredClone(currentProject()), revisionId: revisionIdFor(historyIndex), contentHash: contentHashFor(currentProject())};
    }
    if (p.endsWith('/api/demos/open')) {
      const id = manifest.aliases?.[body.id] || body.id;
      const demo = manifest.demos.find(d => d.id === id);
      if (!demo) throw Error('E_NATIVE_NOT_FOUND');
      return {projectId: demo.id, name: demo.name, created: false, editorUrl: '?project=' + encodeURIComponent(demo.id)};
    }
    if (p.endsWith('/api/projects/import')) {
      const parsed = await readProjectBundle(body.bundleText);
      const id = parsed.project.projectId;
      const importToken = crypto.randomUUID();
      await saveImportedBundle(id, {...parsed, importToken});
      try { localStorage.removeItem('tora.hosted.sandbox.v2:' + id); } catch { /* ignore storage errors */ }
      return {projectId: id, name: parsed.project.creativeBrief?.goal ?? id, editorUrl: '?project=' + encodeURIComponent(id) + '&imported=1'};
    }
    if (p.endsWith('/quick-edit')) {
      const {project: next} = applyQuickEditInMemory(currentProject(), body.edits);
      pushRevision(next);
      persist();
      return {revisionId: revisionIdFor(historyIndex), contentHash: contentHashFor(next), quickEdit: summarizeQuickEdit(next)};
    }
    if (p.endsWith('/history')) {
      if (body.action === 'undo' && historyIndex > 0) historyIndex--;
      else if (body.action === 'redo' && historyIndex < history.length - 1) historyIndex++;
      persist();
      return {project: structuredClone(currentProject()), revisionId: revisionIdFor(historyIndex), contentHash: contentHashFor(currentProject())};
    }
    if (p.endsWith('/variants')) {
      const proj = currentProject();
      if (body.action === 'delete') {
        variantsStore = {...variantsStore, revision: variantsStore.revision + 1, variants: variantsStore.variants.filter(v => v.id !== body.variantId)};
        persist();
        return listVariantsPayload();
      }
      let nextVariant;
      if (body.action === 'upsert') {
        nextVariant = body.variant;
      } else {
        const {action, expectedVariantRevision, ...presetInput} = body;
        void action; void expectedVariantRevision;
        nextVariant = createPresetOverlay(proj, presetInput);
      }
      const nextList = variantsStore.variants.filter(v => v.id !== nextVariant.id);
      nextList.push(nextVariant);
      const candidateStore = {...variantsStore, revision: variantsStore.revision + 1, variants: nextList};
      const checkReport = validateVariantStore(candidateStore, proj, {failOnOrphans: false, failOnIncomplete: true});
      if (!checkReport.valid) throw Error(checkReport.diagnostics[0]?.reason ?? 'E_NATIVE_VARIANT');
      variantsStore = candidateStore;
      persist();
      return {...listVariantsPayload(), variant: nextVariant};
    }
    if (p.endsWith('/review')) {
      if (body.action === 'store') {
        const {project: next} = applyQuickEditInMemory(currentProject(), [{kind: 'storeUrl', url: body.url}]);
        pushRevision(next);
        persist();
        return currentMetadata();
      }
      if (body.action === 'request') {
        const req = {
          id: body.requestId || crypto.randomUUID(),
          expected: currentMetadata().expected,
          notes: body.notes || [],
          status: 'waiting',
          createdAt: Date.now(),
        };
        requests = [...requests.filter(r => r.id !== body.replacesRequestId), req];
        persist();
        return req;
      }
      if (body.action === 'discard') {
        requests = requests.map(r => r.id === body.requestId ? {...r, status: 'discarded'} : r);
        persist();
        return currentMetadata();
      }
      return currentMetadata();
    }
    if (p.endsWith('/export')) {
      if (seed.imported || historyIndex > 0 || (body.variantId && body.variantId !== 'base')) {
        throw Error('Your edited playable or variant requires local Tora Studio to package verified ad-network builds. Click "Download editable project (.tora.json)" below and run npx @tora-editor/tora editor locally.');
      }
      if (body.target === 'standalone-browser-draft') return {html: seed.standaloneHtml || seed.exportedHtml};
      if (body.target === 'unity-ads-ua-playable') return {html: seed.unityHtml || seed.exportedHtml};
      if (body.target === 'applovin-growth-playable') return {html: seed.applovinHtml || seed.exportedHtml};
      const artifact = seed.networkArtifacts?.[body.target];
      if (!artifact) throw Error('E_NATIVE_UNSUPPORTED_TARGET');
      return artifact;
    }
    if (p.endsWith('/accept')) {
      accepted = true;
      persist();
      return {accepted: true};
    }
    throw Error('This action requires local Tora Studio. Download your .tora.json and run npx @tora-editor/tora editor.');
  },
};

if (query.get('project') !== seed.id) {
  query.set('project', seed.id);
  globalThis.history.replaceState(null, '', '?' + query);
}

const {openReview} = await import('./review-editor.js?v=${cacheBust}');
await openReview(seed.id, currentMetadata());

const newLink = document.getElementById('review-new-link');
if (newLink) newLink.hidden = true;

const apiPill = document.getElementById('review-api-pill');
if (apiPill) {
  apiPill.textContent = 'Install Local Studio';
  apiPill.title = 'Run Tora Studio locally for AI builds, asset optimization, QA, and all 7 ad-network exporters';
  apiPill.onclick = () => {
    const existing = document.getElementById('tora-install-local-dialog');
    if (existing) { existing.showModal(); return; }
    const dlg = document.createElement('dialog');
    dlg.id = 'tora-install-local-dialog';
    dlg.className = 'tora-modal';
    dlg.innerHTML = \`
      <div class="tora-modal-card">
        <div class="tora-modal-head">
          <div>
            <h2>Install Tora Studio locally</h2>
            <p class="tora-modal-sub">Unlock custom AI builds, image/audio/3D optimization, 4-screen Creative QA, and verified exports for all 7 ad networks — 100% free &amp; private on your computer.</p>
          </div>
          <button type="button" class="tora-modal-close" id="tora-local-close" aria-label="Close">×</button>
        </div>
        <p><strong>Step 1:</strong> Install Node.js 22+ from <a href="https://nodejs.org/" target="_blank" rel="noopener noreferrer">nodejs.org ↗</a> (skip if installed).</p>
        <p><strong>Step 2:</strong> Open Terminal (Mac) or PowerShell (Windows) and run:</p>
        <pre style="margin:0;padding:10px 12px;background:#fff;border:2px solid #141a29;border-radius:10px;overflow-x:auto"><code>mkdir my-playable &amp;&amp; cd my-playable
npx @tora-editor/tora editor</code></pre>
        <p class="tora-api-footnote">Any <code>.tora.json</code> you download here opens straight in local Studio. Optional: connect Gemini, OpenAI, Claude, OpenRouter, or a local model inside Studio — or attach any MCP client with <code>npx @tora-editor/tora init</code>.</p>
      </div>
    \`;
    document.body.append(dlg);
    dlg.querySelector('#tora-local-close').onclick = () => dlg.close();
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    dlg.showModal();
  };
}

const nav = document.querySelector('.review-header nav');
if (nav) {
  const back = document.createElement('a');
  back.className = 'review-button';
  back.href = '../';
  back.textContent = '← Tora';
  nav.prepend(back);
  const sponsor = document.createElement('a');
  sponsor.className = 'review-button';
  sponsor.href = 'https://github.com/sponsors/moosama76';
  sponsor.target = '_blank';
  sponsor.rel = 'noopener noreferrer';
  sponsor.textContent = 'Apache 2.0 · Sponsor Tora';
  nav.append(sponsor);
}
`;

  await writeFile(resolve(out, 'hosted-entry.js'), hostedEntry);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0068E6">
<title>Tora Editor — Live Playable Studio</title>
<link rel="icon" href="./brand/mark.svg?v=orig-1" type="image/svg+xml">
<link rel="stylesheet" href="./review-editor.css?v=${cacheBust}">
</head>
<body class="tora-review">
<script type="module" src="./hosted-entry.js?v=${cacheBust}"></script>
</body>
</html>
`;
  await writeFile(resolve(out, 'index.html'), html);
  return {out, demos: seeds.map(s => s.id)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const out = resolve(process.argv[2] ?? resolve(root, 'dist/pages-editor'));
  const built = await buildPagesEditor(out);
  globalThis.console.log(`Built multi-demo Tora review editor (${built.demos.join(', ')}) for static hosting: ${built.out}`);
}
