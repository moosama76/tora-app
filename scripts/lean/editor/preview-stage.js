/* global document */
export function reviewElement(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}


function loadRuntime() {
  return new Promise((resolve, reject) => {
    const script = reviewElement('script');
    script.src = './review-runtime.js';
    script.onload = resolve;
    script.onerror = () => reject(Error('The preview could not load.'));
    document.head.append(script);
  });
}

const playIcon = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5.5 3.6 16.2 10 5.5 16.4Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const pauseIcon = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><rect x="4.5" y="3.5" width="3.8" height="13" rx="1" fill="currentColor"/><rect x="11.7" y="3.5" width="3.8" height="13" rx="1" fill="currentColor"/></svg>';
const restartIcon = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M15.8 10a5.8 5.8 0 1 1-1.6-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M14.4 2.8v3.6h-3.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function makePreview(figure, orientation, labelText, sharedImageCache) {
  const screen = figure.querySelector('.review-screen');
  const toggleBtn = figure.querySelector('[data-role="toggle-play"]');
  const restartBtn = figure.querySelector('[data-role="restart-play"]');
  const canvas = reviewElement('canvas');
  canvas.setAttribute('aria-label', 'Playable preview');
  const picker = reviewElement('div', '', 'review-picker');
  picker.dataset.active = 'false';
  picker.setAttribute('aria-hidden', 'true');
  const safeOverlay = reviewElement('div', '', 'tora-safe-overlay');
  safeOverlay.hidden = true;
  safeOverlay.setAttribute('aria-hidden', 'true');
  safeOverlay.innerHTML = `
    <span class="tora-safe-zone tora-safe-tl" title="Top-left ad overlay (mute / countdown)">Mute</span>
    <span class="tora-safe-zone tora-safe-tr" title="Top-right ad overlay (Close X)">✕ Close</span>
    <span class="tora-safe-zone tora-safe-bl" title="Bottom-left ad info / privacy badge">Ad Info</span>
  `;
  screen.append(canvas, safeOverlay, picker);
  let runtime;
  let playing = false;
  let freshStart = true;

  function syncButton() {
    figure.dataset.playing = String(playing);
    if (!toggleBtn) return;
    toggleBtn.innerHTML = playing ? pauseIcon : playIcon;
    toggleBtn.setAttribute('aria-pressed', String(playing));
    const action = playing ? 'Pause' : 'Play';
    const text = labelText ? action + ' ' + labelText : action;
    toggleBtn.setAttribute('aria-label', text);
    toggleBtn.title = text;
  }
  syncButton();
  if (restartBtn) restartBtn.innerHTML = restartIcon;

  const mount = ({project, assets}) => {
    runtime?.destroy();
    runtime = globalThis.ToraNative.mountNative({...project, assets}, canvas, {review: true, sharedImageCache});
    playing = false;
    freshStart = true;
    syncButton();
  };

  return {
    picker,
    safeOverlay,
    toggleBtn,
    restartBtn,
    isPlaying: () => playing,
    orient: () => { figure.dataset.orientation = orientation.value; },
    setDevice: device => { figure.dataset.device = device; },
    setSafeAreas: visible => { safeOverlay.hidden = !visible; },
    mount,
    applyVariant: data => {
      const next = {...data.project, assets: data.assets};
      if (runtime?.canApplyVariantInPlace?.(next)) {
        try {
          runtime.applyVariantPreview(next);
          playing = false;
          freshStart = true;
          syncButton();
          return;
        } catch (error) {
          if (error.message !== 'E_NATIVE_VARIANT_REMOUNT') throw error;
        }
      }
      mount(data);
    },
    playback: () => {
      runtime.restart();
      runtime.pause(false);
      playing = true;
      freshStart = false;
      syncButton();
    },
    resume: () => {
      if (freshStart) {
        runtime.restart();
        freshStart = false;
      }
      runtime.pause(false);
      playing = true;
      syncButton();
    },
    seek: (moment, options) => {
      runtime.seekReview(moment, options);
      playing = Boolean(options?.motion);
      freshStart = !playing;
      syncButton();
    },
    freeze: () => {
      runtime?.freezeReview();
      playing = false;
      syncButton();
    },
    state: () => runtime?.state?.(),
    capture: () => canvas.toDataURL('image/jpeg', .7).split(',')[1],
    pick: event => runtime.pickReview(event.clientX, event.clientY),
    outlines: (ids = []) => {
      picker.replaceChildren(...(runtime?.reviewBounds(ids) ?? []).map(bounds => {
        const outline = reviewElement('div', '', 'review-outline');
        for (const dimension of ['left', 'top', 'width', 'height']) outline.style[dimension] = bounds[dimension] + 'px';
        return outline;
      }));
    },
    hide: () => {
      figure.hidden = true;
      playing = false;
      freshStart = true;
      syncButton();
      runtime?.destroy();
      runtime = undefined;
    },
    show: () => { figure.hidden = false; },
  };
}


export {makePreview,loadRuntime};
