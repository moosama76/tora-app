/* global document,Audio */

function toSixDigitHex(color) {
  if (typeof color !== 'string') return '#ffffff';
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color.trim());
  return match ? '#' + match[1].toLowerCase() : '#ffffff';
}

function alphaSuffix(color) {
  if (typeof color !== 'string') return '';
  const match = /^#[0-9a-f]{6}([0-9a-f]{2})$/i.exec(color.trim());
  return match ? match[1].toLowerCase() : '';
}

export function createQuickEditPanel({
  container,
  projectId,
  api,
  getMetadata,
  getAssetDataUrl,
  isCandidateActive,
  getActiveVariantLabel,
  onUpdated,
  onSelectMoment,
  onHighlight,
  onStatus,
  onError,
  prepareImageFile,
  prepareAudioFile,
  formatBytes,
  reviewElement,
  isHosted = false,
}) {
  let activeAudio = null;
  let activeAudioBtn = null;
  let lastSignature = '';
  let focusedComponentId = null;

  function stopAudio() {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio = null;
    }
    if (activeAudioBtn) {
      activeAudioBtn.textContent = '▶ Play';
      activeAudioBtn = null;
    }
  }

  async function commitQuickEdit(edits, successMessage) {
    if (isCandidateActive?.()) {
      onError('Choose Use this version or Discard before making Quick Edit changes.');
      return false;
    }
    const metadata = getMetadata();
    onError('');
    onStatus('Saving change…');
    try {
      await api('/quick-edit', {expected: metadata.expected, edits});
      await onUpdated();
      onStatus(successMessage || 'Change saved.');
      return true;
    } catch (error) {
      onStatus('');
      onError(error);
      return false;
    }
  }

  function makeSection(title, subtitle) {
    const section = reviewElement('section', '', 'tora-qe-section');
    const head = reviewElement('div', '', 'tora-qe-section-head');
    head.append(reviewElement('h3', title));
    if (subtitle) head.append(reviewElement('span', subtitle));
    section.append(head);
    return section;
  }

  function render(force = false) {
    const metadata = getMetadata();
    const qe = metadata?.quickEdit;
    const activeVariantLabel = getActiveVariantLabel?.() ?? '';
    const signature = JSON.stringify([metadata?.expected?.revisionId, qe, isHosted, activeVariantLabel]);
    if (!force && signature === lastSignature) return;
    lastSignature = signature;
    stopAudio();

    if (!qe) {
      container.replaceChildren(reviewElement('p', 'Loading Quick Edit controls…', 'tora-qe-empty'));
      return;
    }

    const fragment = document.createDocumentFragment();

    const tip = reviewElement('p', 'Click any element in the preview or edit directly below — changes apply instantly at $0 AI cost and support Undo.', 'tora-qe-intro');
    fragment.append(tip);

    if (activeVariantLabel) {
      const notice = reviewElement('div', '', 'tora-qe-variant-notice');
      notice.append(
        reviewElement('strong', `Previewing variant: ${activeVariantLabel}`),
        reviewElement('span', 'Quick Edit saves to your Base playable. Use Edit variant under the preview to change this variant’s text overrides.'),
      );
      fragment.append(notice);
    }

    // 1. Copy & Buttons
    if (qe.texts?.length) {
      const section = makeSection('Copy & Buttons', `${qe.texts.length} text ${qe.texts.length === 1 ? 'field' : 'fields'}`);
      for (const item of qe.texts) {
        const card = reviewElement('div', '', 'tora-qe-card');
        card.dataset.componentId = item.id;
        if (item.parentId) card.dataset.parentId = item.parentId;
        if (focusedComponentId && (focusedComponentId === item.id || focusedComponentId === item.parentId)) {
          card.dataset.focused = 'true';
        }
        const top = reviewElement('div', '', 'tora-qe-card-top');
        top.append(reviewElement('strong', item.roleLabel));
        const sceneBtn = reviewElement('button', item.sceneLabel, 'tora-qe-scene-pill');
        sceneBtn.type = 'button';
        sceneBtn.title = `Jump preview to ${item.sceneLabel}`;
        sceneBtn.onclick = () => {
          onSelectMoment?.(item.moment);
          onHighlight?.(item.componentIds);
        };
        top.append(sceneBtn);

        const row = reviewElement('div', '', 'tora-qe-input-row');
        const input = reviewElement('input');
        input.type = 'text';
        input.value = item.text;
        input.maxLength = item.maxLength ?? 120;
        input.setAttribute('aria-label', item.roleLabel);
        input.onfocus = () => onHighlight?.(item.componentIds);

        const colorInput = reviewElement('input');
        colorInput.type = 'color';
        colorInput.className = 'tora-qe-color-swatch';
        colorInput.value = toSixDigitHex(item.color);
        colorInput.title = `${item.roleLabel} text color`;
        colorInput.setAttribute('aria-label', `${item.roleLabel} text color`);

        const applyBtn = reviewElement('button', 'Apply', 'tora-qe-apply');
        applyBtn.type = 'button';
        applyBtn.disabled = true;

        const syncDirty = () => {
          const textChanged = input.value !== item.text;
          const colorChanged = colorInput.value.toLowerCase() !== toSixDigitHex(item.color).toLowerCase();
          applyBtn.disabled = !textChanged && !colorChanged;
        };
        input.oninput = syncDirty;
        colorInput.oninput = syncDirty;

        const submitItem = async () => {
          const edit = {kind: 'text', componentId: item.id, autoFallbackFont: true};
          if (input.value !== item.text) edit.text = input.value;
          if (colorInput.value.toLowerCase() !== toSixDigitHex(item.color).toLowerCase()) {
            edit.color = colorInput.value + alphaSuffix(item.color);
          }
          if (edit.text === undefined && edit.color === undefined) return;
          applyBtn.disabled = true;
          const ok = await commitQuickEdit([edit], `Updated ${item.roleLabel}.`);
          if (!ok) syncDirty();
        };
        applyBtn.onclick = submitItem;
        input.addEventListener('keydown', event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void submitItem();
          }
        });

        row.append(input, colorInput, applyBtn);
        card.append(top, row);
        if (item.hasPlaceholder) {
          card.append(reviewElement('span', 'Tip: Keep {{...}} placeholders so live counters keep updating.', 'tora-qe-hint'));
        }
        section.append(card);
      }
      fragment.append(section);
    }

    // 2. Colors & Theme
    if (qe.colors?.length) {
      const section = makeSection('Colors & Theme', 'Buttons & background');
      for (const item of qe.colors) {
        const card = reviewElement('div', '', 'tora-qe-card tora-qe-color-card');
        card.dataset.componentId = item.componentId;
        const left = reviewElement('div', '', 'tora-qe-color-info');
        left.append(reviewElement('strong', item.roleLabel), reviewElement('span', item.value.toUpperCase(), 'tora-qe-hex'));
        const right = reviewElement('div', '', 'tora-qe-color-actions');
        const picker = reviewElement('input');
        picker.type = 'color';
        picker.className = 'tora-qe-color-swatch';
        picker.value = toSixDigitHex(item.value);
        picker.setAttribute('aria-label', item.roleLabel);
        const applyBtn = reviewElement('button', 'Apply', 'tora-qe-apply');
        applyBtn.type = 'button';
        applyBtn.disabled = true;
        picker.oninput = () => {
          left.lastChild.textContent = picker.value.toUpperCase();
          applyBtn.disabled = picker.value.toLowerCase() === toSixDigitHex(item.value).toLowerCase();
          onHighlight?.([item.componentId]);
        };
        applyBtn.onclick = async () => {
          applyBtn.disabled = true;
          const nextValue = picker.value + alphaSuffix(item.value);
          const ok = await commitQuickEdit([{
            kind: 'color',
            componentId: item.componentId,
            key: item.key,
            value: nextValue,
            syncButtonStates: Boolean(item.syncButtonStates),
          }], `Updated ${item.roleLabel}.`);
          if (!ok) applyBtn.disabled = picker.value.toLowerCase() === toSixDigitHex(item.value).toLowerCase();
        };
        right.append(picker, applyBtn);
        card.append(left, right);
        section.append(card);
      }
      fragment.append(section);
    }

    // 3. Timing & Pacing
    if (qe.timings?.length) {
      const section = makeSection('Timing & Pacing', 'Round length');
      for (const item of qe.timings) {
        const card = reviewElement('div', '', 'tora-qe-card');
        const top = reviewElement('div', '', 'tora-qe-card-top');
        const readout = reviewElement('span', `${item.seconds}s`, 'tora-pill');
        top.append(reviewElement('strong', item.roleLabel), readout);
        const row = reviewElement('div', '', 'tora-qe-input-row');
        const range = reviewElement('input');
        range.type = 'range';
        range.min = String(item.min);
        range.max = String(item.max);
        range.step = String(item.step);
        range.value = String(item.seconds);
        range.setAttribute('aria-label', item.roleLabel);
        const applyBtn = reviewElement('button', 'Apply', 'tora-qe-apply');
        applyBtn.type = 'button';
        applyBtn.disabled = true;
        range.oninput = () => {
          readout.textContent = `${range.value}s`;
          applyBtn.disabled = Number(range.value) === Number(item.seconds);
        };
        applyBtn.onclick = async () => {
          applyBtn.disabled = true;
          const ok = await commitQuickEdit([{kind: 'timing', behaviorId: item.behaviorId, seconds: Number(range.value)}], `Set ${item.roleLabel} to ${range.value}s.`);
          if (!ok) applyBtn.disabled = Number(range.value) === Number(item.seconds);
        };
        row.append(range, applyBtn);
        card.append(top, row);
        section.append(card);
      }
      fragment.append(section);
    }

    // 4. Images & Audio
    const swappableMedia = (qe.media ?? []).filter(item => item.kind === 'image' || item.kind === 'audio');
    if (swappableMedia.length) {
      const section = makeSection('Images & Audio', isHosted ? 'Preview assets' : 'Click Replace to swap files');
      for (const item of swappableMedia) {
        const card = reviewElement('div', '', 'tora-qe-card tora-qe-media-card');
        if (item.componentIds?.length) card.dataset.componentId = item.componentIds[0];
        const rawUrl = isHosted
          ? getAssetDataUrl?.(item.assetId)
          : `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(item.assetId)}/raw`;

        if (item.kind === 'image' && rawUrl) {
          const thumb = reviewElement('img', '', 'tora-qe-thumb');
          thumb.src = rawUrl;
          thumb.alt = item.roleLabel;
          card.append(thumb);
        } else {
          card.append(reviewElement('span', item.kind === 'audio' ? '🔊' : '🖼️', 'tora-qe-media-icon'));
        }

        const info = reviewElement('div', '', 'tora-qe-media-info');
        info.append(
          reviewElement('strong', item.roleLabel),
          reviewElement('span', `${item.kind === 'audio' ? 'Audio' : 'Image'} · ${formatBytes(item.bytes)}`),
        );
        card.append(info);

        const actions = reviewElement('div', '', 'tora-qe-media-actions');
        if (item.kind === 'audio' && rawUrl) {
          const playBtn = reviewElement('button', '▶ Play', 'tora-qe-apply');
          playBtn.type = 'button';
          playBtn.onclick = () => {
            if (activeAudioBtn === playBtn) {
              stopAudio();
              return;
            }
            stopAudio();
            const player = new Audio(rawUrl);
            activeAudio = player;
            activeAudioBtn = playBtn;
            playBtn.textContent = '■ Stop';
            player.onended = () => stopAudio();
            player.onerror = () => {
              stopAudio();
              onStatus('Could not preview this audio file.');
            };
            void player.play().catch(() => stopAudio());
          };
          actions.append(playBtn);
        }
        if (!isHosted) {
          const picker = reviewElement('input');
          picker.type = 'file';
          picker.hidden = true;
          picker.accept = item.kind === 'audio' ? '.wav,.mp3,.ogg,.m4a,.aac' : '.png,.jpg,.jpeg,.webp';
          const replaceBtn = reviewElement('button', 'Replace', 'tora-qe-apply');
          replaceBtn.type = 'button';
          replaceBtn.onclick = () => picker.click();
          picker.onchange = async event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (isCandidateActive?.()) {
              onError('Choose Use this version or Discard before replacing files.');
              return;
            }
            replaceBtn.disabled = true;
            onError('');
            let assetUploaded = false;
            try {
              onStatus(`Preparing ${file.name}…`);
              const prepared = item.kind === 'audio'
                ? await prepareAudioFile(file)
                : await prepareImageFile(file, {asReference: false});
              const baseId = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z]+/, 'asset-').slice(0, 48);
              const newAssetId = `${baseId || 'asset'}-${Date.now().toString(36).slice(-4)}`;
              onStatus(`Uploading & optimizing ${prepared.name}…`);
              const uploaded = await api('/assets', {
                expected: getMetadata().expected,
                asset: {
                  id: newAssetId,
                  mime: prepared.mime,
                  data: prepared.data,
                  rights: 'Creator replaced asset directly in Tora Studio Quick Edit and confirmed commercial rights.',
                },
              });
              assetUploaded = true;
              onStatus(`Swapping ${item.roleLabel}…`);
              await api('/quick-edit', {
                expected: {revisionId: uploaded.revisionId, contentHash: uploaded.contentHash},
                edits: [{kind: 'replaceAsset', componentIds: item.componentIds, slotId: item.slotId, assetId: newAssetId}],
              });
              await onUpdated();
              onStatus(`Replaced ${item.roleLabel} with "${prepared.name}".`);
            } catch (error) {
              if (assetUploaded) await onUpdated().catch(() => {});
              onStatus('');
              onError(error);
            } finally {
              replaceBtn.disabled = false;
            }
          };
          actions.append(replaceBtn, picker);
        }
        card.append(actions);
        section.append(card);
      }
      fragment.append(section);
    }

    if (!qe.texts?.length && !qe.colors?.length && !qe.timings?.length && !swappableMedia.length) {
      fragment.append(reviewElement('p', 'This project has no editable elements yet. Switch to AI Chat or open a template to add gameplay.', 'tora-qe-empty'));
    }

    container.replaceChildren(fragment);
  }

  function focusFromHit(hitIds = []) {
    if (!hitIds.length) return false;
    const cards = [...container.querySelectorAll('.tora-qe-card')];
    for (const id of hitIds) {
      const card = cards.find(el => el.dataset.componentId === id || el.dataset.parentId === id);
      if (card) {
        for (const el of container.querySelectorAll('.tora-qe-card[data-focused="true"]')) {
          el.dataset.focused = 'false';
        }
        focusedComponentId = id;
        card.dataset.focused = 'true';
        card.scrollIntoView({behavior: 'smooth', block: 'nearest'});
        const field = card.querySelector('input[type="text"], input[type="color"], input[type="range"]');
        field?.focus();
        return true;
      }
    }
    return false;
  }

  return {
    render,
    focusFromHit,
    destroy: stopAudio,
  };
}
