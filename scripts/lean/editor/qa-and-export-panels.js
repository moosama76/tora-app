/* global URL,Blob,URLSearchParams,setTimeout,clearTimeout */
import {reviewElement} from './preview-stage.js';

export function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 102.4) / 10 + ' KB';
  return Math.round(bytes / 104857.6) / 10 + ' MB';
}

export function budgetPresentation(budget) {
  if (!budget) return {label: 'Budget · checking', description: 'Checking the export budget.'};
  const measurement = budget.measurement === 'measured' ? 'Measured' : 'Estimated';
  const total = formatBytes(budget.totalBytes ?? 0);
  const limit = Number.isFinite(budget.targetLimitBytes) ? formatBytes(budget.targetLimitBytes) : '';
  const label = `${measurement} · ${total}${limit ? ' / ' + limit : ''}`;
  const status = budget.status === 'over' ? 'over the target limit' : budget.status === 'tight' ? 'near the target limit' : 'within the target limit';
  return {label, description: `${measurement} export size: ${total}${limit ? ' of ' + limit : ''}, ${status}.`};
}

export function variantTextDeltas(variant) {
  const rows = [];
  for (const [id, override] of Object.entries(variant?.texts ?? {})) {
    const text = typeof override?.text === 'string' ? override.text : '';
    const extras = Object.fromEntries(Object.entries(override ?? {}).filter(([key]) => key !== 'text'));
    rows.push({kind: 'Text', id, text, detail: Object.keys(extras).length ? JSON.stringify(extras) : ''});
  }
  for (const [id, text] of Object.entries(variant?.actionTexts ?? {})) rows.push({kind: 'Action text', id, text, detail: ''});
  for (const [id, override] of Object.entries(variant?.colors ?? {})) {
    rows.push({kind: 'Color', id, text: Object.entries(override ?? {}).map(([k, v]) => `${k}: ${v}`).join(', '), detail: ''});
  }
  for (const [id, override] of Object.entries(variant?.behaviors ?? {})) {
    rows.push({kind: 'Timing', id, text: Object.entries(override ?? {}).map(([k, v]) => `${k}: ${v}`).join(', '), detail: ''});
  }
  for (const [id, override] of Object.entries(variant?.assets ?? {})) {
    rows.push({kind: 'Asset', id, text: override?.assetId ?? '', detail: override?.slotId ? `slot: ${override.slotId}` : ''});
  }
  if (variant?.storeUrl) rows.push({kind: 'Store URL', id: '$project.base', text: variant.storeUrl, detail: ''});
  return rows;
}

export function download(name, contents, mime) {
  const anchor = reviewElement('a');
  anchor.href = URL.createObjectURL(new Blob([contents], {type: mime}));
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

export function createBudgetPanel({$, api, getTarget, getVariantId, getExpected, errorLabels}) {
  let requestVersion = 0;
  let key;
  let data;
  let error;

  function render() {
    const summary = $('review-budget-summary');
    const presentation = budgetPresentation(data);
    summary.textContent = error ? 'Budget · unavailable' : presentation.label;
    summary.setAttribute('aria-label', error ? 'Export budget unavailable. Open for details.' : presentation.description);
    $('review-budget').dataset.status = error ? 'unavailable' : data?.status ?? 'loading';
    $('review-budget-images').textContent = data ? formatBytes(data.images2dBytes ?? 0) : '—';
    $('review-budget-models').textContent = data ? formatBytes(data.models3dBytes ?? 0) : '—';
    $('review-budget-audio').textContent = data ? formatBytes(data.audioBytes ?? 0) : '—';
    $('review-budget-intro').textContent = data?.measurement === 'measured'
      ? 'Measured from the cached package for this exact revision, variant, target, and fit setting.'
      : 'Estimated before final packaging; measured after this exact export is packaged.';
    $('review-budget-top').replaceChildren(...(data?.topAssets ?? []).map(asset => {
      const item = reviewElement('li');
      item.append(reviewElement('strong', asset.id), reviewElement('span', formatBytes(asset.rawBytes ?? asset.bytes ?? 0) + (asset.unused ? ' · unused' : '')));
      return item;
    }));
    $('review-budget-unused').textContent = data
      ? data.unusedAssetCount ? `${data.unusedAssetCount} unused asset${data.unusedAssetCount === 1 ? '' : 's'} can be dropped by Auto-shrink.` : 'No unused assets detected.'
      : '';
    $('review-budget-error').textContent = error ?? '';
  }

  async function refresh(force = false) {
    const target = getTarget();
    const expected = getExpected();
    if (!target || !expected) return;
    const revisionId = expected.revisionId;
    const fit = $('review-auto-fit').checked;
    const nextKey = JSON.stringify([revisionId, target.id, getVariantId(), fit]);
    if (!force && nextKey === key) return;
    const version = ++requestVersion;
    key = nextKey;
    data = undefined;
    error = undefined;
    render();
    const query = new URLSearchParams({target: target.id, variant: getVariantId(), fit: String(fit), revision: revisionId});
    try {
      const result = await api('/budget?' + query);
      if (version !== requestVersion) return;
      data = result;
      error = undefined;
    } catch (failure) {
      if (version !== requestVersion) return;
      error = errorLabels[failure.message] ?? failure.message;
    }
    render();
  }

  return {render, refresh};
}

export function createQaPanel({$, api, isHosted, errorLabels, getMetadata, getTarget, getVariant, getAutoFit}) {
  let resultKey = null;
  const currentKey = () => JSON.stringify([
    getMetadata().expected?.revisionId,
    getVariant()?.id ?? 'base',
    getTarget()?.id,
    getAutoFit(),
  ]);

  function invalidateIfStale() {
    if (!resultKey || resultKey === currentKey()) return;
    resultKey = null;
    $('review-qa-summary').textContent = 'Check QA';
    delete $('review-qa-menu').dataset.status;
    $('review-qa-results').hidden = true;
    $('review-qa-error').textContent = '';
  }

  async function run() {
    if (isHosted) {
      $('review-qa-error').textContent = 'Full 4-screen Playwright QA runs inside local Tora Studio. Run `npx @tora-editor/tora editor` locally to run QA and package ad-network builds.';
      return;
    }
    const btn = $('review-qa-run');
    const results = $('review-qa-results');
    $('review-qa-error').textContent = '';
    btn.disabled = true;
    btn.textContent = 'Checking 4 screens & audio…';
    try {
      const metadata = getMetadata();
      const target = getTarget();
      const variant = getVariant();
      const activeStoreUrl = variant?.storeUrl ?? metadata.storeUrl ?? '';
      const hasRealStoreUrl = Boolean(activeStoreUrl) && activeStoreUrl !== 'https://play.google.com/store/apps/details?id=com.playablelab.draft' && !/id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(activeStoreUrl);
      const needsStoreFirst = Boolean(target?.requiresStoreUrl && !hasRealStoreUrl);
      const qaTarget = needsStoreFirst ? 'standalone-browser-draft' : (target?.id ?? 'standalone-browser-draft');
      const report = await api('/qa', {
        revisionId: metadata.expected.revisionId,
        target: qaTarget,
        fitTargetBudget: getAutoFit(),
        ...(variant ? {variantId: variant.id} : {}),
      });
      resultKey = currentKey();
      $('review-qa-summary').textContent = report.ok ? 'QA · Passed ✓' : `QA · ${report.blockers.length} to fix`;
      $('review-qa-menu').dataset.status = report.ok ? 'ok' : 'fail';
      results.hidden = false;
      const nodes = [];
      const badge = reviewElement('div', '', 'tora-qa-summary-row');
      badge.append(
        reviewElement('span', report.ok ? (needsStoreFirst ? '✓ Draft ready for review' : '✓ Ready for review') : `⚠ ${report.blockers.length} blocker${report.blockers.length === 1 ? '' : 's'} found`, report.ok ? 'tora-pill tora-pill-mint' : 'tora-status-badge'),
        reviewElement('span', `${formatBytes(report.bytes)} · ${report.warnings.length} warning${report.warnings.length === 1 ? '' : 's'}`, 'tora-export-hint'),
      );
      nodes.push(badge);
      const list = reviewElement('ul', '', 'tora-qa-checklist');
      const addCheck = (ok, text) => {
        const li = reviewElement('li', (ok ? '✓ ' : '✗ ') + text);
        li.dataset.ok = String(ok);
        list.append(li);
      };
      addCheck(report.blockers.length === 0, report.blockers.length === 0 ? '4-viewport layout & audio checks passed' : `${report.blockers.length} blocker(s) need attention`);
      const ctaEntries = Object.values(report.storeCta ?? {});
      if (ctaEntries.length) {
        const ctaOk = ctaEntries.every(entry => entry?.ok === true);
        addCheck(ctaOk, ctaOk ? 'Store install button responds on click' : 'Store install button did not respond on click');
      }
      if (needsStoreFirst && target) {
        const reminder = reviewElement('li', `⚠ Checked as Browser Draft — add your App Store / Google Play link in Export before shipping to ${target.label}.`);
        reminder.dataset.ok = 'warn';
        list.append(reminder);
      }
      const fitsAll = report.bytes <= 2_000_000;
      const fitsFiveMb = report.bytes < 5_000_000;
      const sizePrefix = needsStoreFirst ? 'Browser draft size' : 'Packaged size';
      addCheck(fitsFiveMb, fitsAll ? `${sizePrefix} fits all 7 ad-network limits (≤ 2 MB)` : fitsFiveMb ? `${sizePrefix} fits 5 MB networks (turn on Auto-shrink in Budget for Meta ≤ 2 MB)` : `${sizePrefix} exceeds 5 MB limit — turn on Auto-shrink in Budget`);
      nodes.push(list);
      if (report.blockers.length) {
        const box = reviewElement('div', '', 'tora-matrix-failures');
        box.append(reviewElement('h3', 'Items to fix'));
        const ul = reviewElement('ul');
        for (const blocker of report.blockers.slice(0, 6)) {
          ul.append(reviewElement('li', blocker.message ?? blocker.detail ?? blocker.defectKind ?? 'Check failed'));
        }
        box.append(ul);
        nodes.push(box);
      }
      if (report.contactSheetUrl) {
        const link = reviewElement('a', '', 'tora-qa-sheet-link');
        link.href = report.contactSheetUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const img = reviewElement('img', '', 'tora-qa-sheet-img');
        img.src = report.contactSheetUrl;
        img.alt = '4-viewport Creative QA contact sheet';
        link.append(img, reviewElement('span', 'Open full 4-screen contact sheet ↗'));
        nodes.push(link);
      }
      results.replaceChildren(...nodes);
    } catch (error) {
      $('review-qa-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Run 4-Screen QA Check';
    }
  }

  return {invalidateIfStale, run};
}

export function createMatrixPanel({$, api, handle, errorLabels, getMetadata, getExportTargets, getSelectedTarget, getAutoFit, selectVariant}) {
  let job;
  let pollVersion = 0;
  let pollTimer;
  let pollError;
  let expected = 0;
  let revisionId;

  function updateStart() {
    const variants = [...$('review-matrix-variants').querySelectorAll('input:checked')].length;
    const targets = [...$('review-matrix-targets').querySelectorAll('input:checked')].length;
    $('review-matrix-start').disabled = !variants || !targets;
  }

  function renderChoices() {
    const metadata = getMetadata(), exportTargets = getExportTargets();
    $('review-matrix-variants').replaceChildren(...metadata.variants.variants.map(variant => {
      const label = reviewElement('label');
      const input = reviewElement('input');
      input.type = 'checkbox';
      input.value = variant.id;
      input.checked = true;
      input.onchange = updateStart;
      label.append(input, reviewElement('span', variant.label));
      return label;
    }));
    $('review-matrix-targets').replaceChildren(...exportTargets.map(target => {
      const label = reviewElement('label');
      const input = reviewElement('input');
      input.type = 'checkbox';
      input.value = target.id;
      input.checked = target.id === getSelectedTarget().id;
      input.onchange = updateStart;
      label.append(input, reviewElement('span', target.label));
      return label;
    }));
    $('review-matrix-fit').textContent = getAutoFit() ? 'Auto-shrink is on for every export in this matrix.' : 'Auto-shrink is off. Over-budget entries may fail independently.';
    $('review-matrix-error').textContent = '';
    updateStart();
  }

  function draw() {
    const metadata = getMetadata(), exportTargets = getExportTargets();
    const panel = $('review-matrix-job');
    if (!job) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    panel.hidden = false;
    const failures = job.failures ?? [];
    const exports = job.exports ?? [];
    const terminal = new Set((job.progress ?? []).filter(item => ['passed', 'failed'].includes(item.status)).map(item => `${item.variantId}:${item.target}`));
    const heading = reviewElement('div', '', 'tora-matrix-heading');
    const status = pollError ? 'Polling paused' : job.status === 'RUNNING' ? 'Running' : failures.length || job.status === 'FAILED' ? 'Needs attention' : 'Exported';
    heading.append(reviewElement('strong', 'Matrix export'), reviewElement('span', status, 'tora-status-badge'));
    const nodes = [heading];
    if (revisionId) nodes.push(reviewElement('p', `Snapshot saved (${revisionId.slice(0, 8)}…) · you can keep editing while exports finish.`, 'tora-export-hint'));
    if (job.status === 'RUNNING') {
      const progress = reviewElement('progress');
      progress.max = Math.max(1, expected);
      progress.value = Math.min(terminal.size, expected);
      progress.setAttribute('aria-label', `Matrix export progress: ${terminal.size} of ${expected} complete`);
      nodes.push(progress, reviewElement('p', `${terminal.size} of ${expected} combinations finished. You can keep working.`, 'tora-export-hint'));
    }
    if (failures.length) {
      const box = reviewElement('div', '', 'tora-matrix-failures');
      box.append(reviewElement('h3', `Failed combinations (${failures.length})`));
      const list = reviewElement('ul');
      for (const failure of failures) {
        const item = reviewElement('li');
        const variant = metadata.variants.variants.find(item => item.id === failure.variantId);
        const target = exportTargets.find(item => item.id === failure.target);
        const link = reviewElement('a', `${variant?.label ?? failure.variantId} · ${target?.label ?? failure.target}`);
        link.href = '#review-variant-' + failure.variantId;
        link.onclick = handle(async () => {
          $('review-export-menu').open = false;
          await selectVariant(failure.variantId);
        });
        item.append(link, reviewElement('p', errorLabels[failure.error] ?? failure.error ?? 'Export failed.'));
        const blockers = Array.isArray(failure.blockers) ? failure.blockers : [];
        if (blockers.length) {
          const reasons = reviewElement('ul');
          for (const blocker of blockers) reasons.append(reviewElement('li', blocker.message ?? blocker.detail ?? blocker.defectKind ?? blocker.code ?? 'Export check failed.'));
          item.append(reasons);
        }
        list.append(item);
      }
      box.append(list);
      nodes.push(box);
    }
    if (job.error) nodes.push(reviewElement('p', errorLabels[job.error] ?? job.error, 'review-error'));
    if (pollError) {
      nodes.push(reviewElement('p', pollError, 'review-error'));
      const retry = reviewElement('button', 'Retry status');
      retry.type = 'button';
      retry.onclick = () => {
        pollError = undefined;
        draw();
        void poll(job.jobId, pollVersion);
      };
      nodes.push(retry);
    }
    if (exports.length) {
      const details = reviewElement('details', '', 'tora-matrix-successes');
      details.append(reviewElement('summary', `${exports.length} successful export${exports.length === 1 ? '' : 's'}`));
      const list = reviewElement('ul');
      for (const item of exports) {
        const variant = metadata.variants.variants.find(entry => entry.id === item.variantId);
        const target = exportTargets.find(entry => entry.id === item.target);
        const row = reviewElement('li', `${variant?.label ?? item.variantId} · ${target?.label ?? item.target}`);
        if (item.output) row.append(reviewElement('code', item.output));
        list.append(row);
      }
      details.append(list);
      nodes.push(details);
    }
    if (job.outputDir) nodes.push(reviewElement('p', 'Output: ' + job.outputDir + ' · matrix-summary.json', 'tora-export-hint'));
    if (job.status !== 'RUNNING') nodes.push(reviewElement('p', 'Static and mock-host checks are not official network acceptance. Verify successful artifacts in official preview tools and on physical devices.', 'tora-export-hint'));
    panel.replaceChildren(...nodes);
  }

  async function poll(jobId, version) {
    try {
      const result = await api('/export-matrix/' + encodeURIComponent(jobId));
      if (version !== pollVersion || job?.jobId !== jobId) return;
      job = result;
      pollError = undefined;
      draw();
      if (result.status === 'RUNNING') pollTimer = setTimeout(() => { void poll(jobId, version); }, 900);
    } catch (error) {
      if (version !== pollVersion || job?.jobId !== jobId) return;
      pollError = errorLabels[error.message] ?? error.message;
      draw();
    }
  }

  async function start({variants, targets, revision, fitTargetBudget, onStarted}) {
    const started = await api('/export-matrix', {revisionId: revision, variants, targets, fitTargetBudget});
    clearTimeout(pollTimer);
    const version = ++pollVersion;
    job = {jobId: started.jobId, status: 'RUNNING', progress: []};
    expected = variants.length * targets.length;
    revisionId = revision;
    pollError = undefined;
    onStarted?.();
    draw();
    void poll(started.jobId, version);
  }

  return {updateStart, renderChoices, draw, poll, start};
}
