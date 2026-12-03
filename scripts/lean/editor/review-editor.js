/* global document,window,fetch,navigator,btoa,atob,crypto,ResizeObserver,Blob,URL,URLSearchParams,Image,OfflineAudioContext,setTimeout,clearTimeout,setInterval */
import {createQuickEditPanel} from './quick-edit-panel.js';


export const errorLabels = {
  E_NATIVE_STALE: 'This playable changed in another tab. Refresh before saving.',
  E_REVIEW_STALE: 'This playable changed after your message was written. Send a new message on the latest version.',
  E_REVIEW_LIMIT: 'This request reached its revision limit. Reuse the note to start a fresh request.',
  E_REVIEW_CONFLICT: 'Two notes ask for conflicting changes. Adjust one and retry.',
  E_REVIEW_SCOPE: 'That change is outside the allowed scope.',
  E_REVIEW_NO_CHANGE: 'No changes were detected compared to the current values.',
  E_REVIEW_TEXT_FIT: 'That wording is too wide for the space or uses unsupported characters.',
  E_REVIEW_VALUE: 'That value is outside the allowed range.',
  E_REVIEW_BUILD: 'Tora could not package this update.',
  E_REVIEW_MODEL_NOT_CONFIGURED: 'Connect an AI key (or use Quick Edit for free instant edits) to run open-ended chat revisions.',
  E_REVIEW_MODEL_BUSY: 'A revision is already running.',
  E_REVIEW_MODEL_RESPONSE: 'The AI returned a response Tora could not apply. Try rephrasing.',
  E_REVIEW_AGENT_LIMIT: 'This request reached its step limit. Try a smaller, focused edit.',
  E_MODEL_INPUT_LIMIT: 'This request is too large for the AI context limit. Try a smaller edit.',
  E_REVIEW_NOTE_COVERAGE: 'The AI could not complete every note in this batch.',
  E_REVIEW_OUTCOME_AUDIO_MISSING: 'The packaged preview did not play the requested win/loss sound.',
  E_REVIEW_OUTCOME_AUDIO_MISMATCH: 'The packaged preview played a different sound than requested.',
  E_REVIEW_WIN_AUDIO_MUST_BE_NEW: 'The chosen win sound is already used in this playable.',
  E_REVIEW_KEY_FORMAT: 'Enter a valid API key (8+ characters, no spaces or line breaks).',
  E_REVIEW_KEY_SAVE: 'Tora could not save the AI connection on this computer.',
  E_MODEL_UNSUPPORTED_CAPABILITY: 'This model does not support full playable-ad creation (tool calling + vision). Choose Gemini, OpenAI, or Claude.',
  E_MODEL_UNAVAILABLE: 'Your API key does not have access to that model. Pick another model or check your provider plan.',
  E_MODEL_AUTH: 'The provider rejected that API key. Double-check the key and try again.',
  E_MODEL_FORBIDDEN: 'This API key does not have permission for that model.',
  E_MODEL_QUOTA: 'That API account reached its billing quota. Check your provider balance and retry.',
  E_MODEL_FREE_ACCESS: 'This legacy free route requires an eligible GitHub account.',
  E_MODEL_FREE_PROMPT_LIMIT: 'These notes exceed the legacy free prompt limit.',
  E_MODEL_FREE_CAPACITY: 'The AI model is temporarily busy. Try again shortly.',
  E_MODEL_RATE_LIMIT: 'Rate limit reached. Wait a moment and try again.',
  E_MODEL_UPSTREAM: 'The AI provider is temporarily unavailable. Try again shortly.',
  E_MODEL_REQUEST: 'The AI provider rejected this request. Check your key and model access.',
  E_MODEL_HTTP: 'The AI provider rejected this request. Check your API key and account limits.',
  E_MODEL_TIMEOUT: 'The AI provider took too long to respond.',
  E_MODEL_TRANSPORT: 'Could not reach the AI provider. Check your internet connection.',
  E_MODEL_INCOMPLETE: 'The AI returned an incomplete answer. Try again.',
  E_CREATIVE_QA: 'Creative QA found a layout, audio, or interaction issue to fix before exporting.',
  E_INTAKE_HARVEST_MEDIA: 'Attach at least 5 distinct PNG/JPEG game sprites plus a WAV sound (or switch to Free assets).',
  E_INTAKE_SALVAGE_MEDIA: 'Attach at least 4 distinct PNG/JPEG game sprites plus a WAV sound (or switch to Free assets).',
  E_NATIVE_ASSET_DECODE: 'One of those files could not be read as a valid PNG, JPEG, or WAV.',
  E_NATIVE_ASSET_SIZE: 'Upload raw files up to 8 MB; optimized delivery assets must fit 700 KB.',
  E_INTAKE_ASSET_SIZE: 'Upload raw files up to 8 MB; Tora optimizes them automatically for ad delivery.',
  E_INTAKE_MEDIA_REQUIRED: 'Attach your game art or audio files first, or switch to Free assets only.',
  E_BYOK_NOT_CONFIGURED: 'Connect an AI key (Gemini, OpenAI, or Claude) to use AI generation or auto-translation.',
  E_BUILD_CANCELLED: 'Build cancelled.',
  E_BUILD_INTERRUPTED: 'The build was interrupted by a restart. Click Retry build to continue.',
  E_CREATOR_TURN_CAP: 'The build reached its 12-step limit. Click Retry to continue from the saved draft.',
  E_ASSET_SOURCE_DISALLOWED: 'That asset source is blocked by your current Asset & sound source setting.',
  E_ASSET_STYLE_FAMILY: 'Keep visual artwork within one consistent art style family.',
  E_NATIVE_UNSUPPORTED_TARGET: 'That ad-network export target is not supported yet.',
  E_NATIVE_SIZE: 'This playable exceeds the selected size limit. Turn on Auto-shrink in Budget or compress large assets.',
  E_UPLOAD_SIZE: 'This playable is larger than the selected ad network allows. Turn on Auto-shrink in Budget to shrink it automatically.',
  E_NATIVE_STORE: 'Enter a valid Google Play or App Store link before exporting for this ad network.',
  E_ARTIFACT_PLACEHOLDER: 'Replace the placeholder store link with your real Google Play or App Store URL before exporting.',
  E_PROJECT_EXISTS: 'A project with that ID already exists. Try a different name.',
  E_BUNDLE_INVALID: 'That file is not a valid .tora.json playable project.',
  E_BUNDLE_SIZE: 'This .tora.json file exceeds the 64 MB import limit.',
  E_QUICK_EDIT_ARGUMENT: 'Invalid Quick Edit value. Check your input and try again.',
  E_QUICK_EDIT_TARGET: 'That element could not be found in the current version. Refresh and retry.',
  E_CHROMIUM_MISSING: 'Playwright Chromium is not installed on this computer. Run `npx playwright install chromium` to enable 4-screen QA.',
};

export async function reviewRequest(path, body) {
  if (globalThis.toraHostedReview) return globalThis.toraHostedReview.request(path, body);
  const response = await fetch(path, body
    ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}
    : {cache: 'no-store'});
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? 'The request failed.');
  return result;
}

export function reviewElement(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function reviewShell(markup) {
  document.body.className = 'tora-review';
  document.body.innerHTML = markup;
  return id => document.getElementById(id);
}

export async function copyInstruction(field, status) {
  try {
    await navigator.clipboard.writeText(field.value);
    if (status) status.textContent = 'Agent instruction copied.';
  } catch {
    field.focus();
    field.select();
    if (status) status.textContent = 'Instruction selected — press Ctrl/Cmd+C to copy.';
  }
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192)
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(binary);
}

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
  return rows;
}

export function wireAutoGrowTextarea(textarea, {onSubmit, maxHeight = 160} = {}) {
  const resize = () => {
    textarea.style.height = '40px';
    const next = Math.min(maxHeight, Math.max(40, textarea.scrollHeight));
    textarea.style.height = next + 'px';
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
  };
  textarea.addEventListener('input', resize);
  textarea.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      onSubmit?.();
    }
  });
  return resize;
}

export function wirePopoverMenu(button, menu) {
  const close = () => {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  const toggle = () => {
    const next = menu.hidden;
    menu.hidden = !next;
    button.setAttribute('aria-expanded', String(next));
  };
  button.addEventListener('click', event => {
    event.stopPropagation();
    toggle();
  });
  document.addEventListener('click', event => {
    if (!menu.hidden && !menu.contains(event.target) && event.target !== button) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      close();
      button.focus();
    }
  });
  return {close, toggle};
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(Error('Could not decode image preview.'));
    image.src = src;
  });
}

async function encodeCanvasJpeg(source, maxDimension, quality = 0.78) {
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) throw Error('Image or video frame has empty dimensions.');
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return {mime: 'image/jpeg', data: dataUrl.split(',')[1], previewUrl: dataUrl};
}

export async function prepareImageFile(file, {asReference = false, maxBytes = 8000000} = {}) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const directMime = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg'}[ext];
  if (file.size > maxBytes) throw Error(file.name + ' exceeds the 8 MB raw-upload limit.');
  if (!asReference) {
    if (!directMime && ext !== 'webp') throw Error(file.name + ': supply PNG, JPEG, or WebP files for game sprites.');
    if (ext === 'webp') {
      const url = URL.createObjectURL(file);
      try {
        const image = await loadImageElement(url), canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        canvas.getContext('2d').drawImage(image, 0, 0);
        const previewUrl = canvas.toDataURL('image/png'), data = previewUrl.split(',')[1];
        return {kind: 'asset', name: file.name.replace(/\.[^.]+$/, '') + '.png', mime: 'image/png', data, bytes: Math.floor(data.length * 0.75), previewUrl};
      } finally { URL.revokeObjectURL(url); }
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = bytesToBase64(bytes);
    return {
      kind: 'asset',
      name: file.name,
      mime: directMime,
      data,
      bytes: bytes.length,
      previewUrl: `data:${directMime};base64,${data}`,
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(url);
    const encoded = await encodeCanvasJpeg(image, 768, 0.76);
    const baseName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    const byteLength = Math.floor(encoded.data.length * 0.75);
    return {
      kind: 'reference',
      name: baseName,
      mime: encoded.mime,
      data: encoded.data,
      bytes: byteLength,
      previewUrl: encoded.previewUrl,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encodeMonoPcmWav(samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

export async function prepareAudioFile(file, {maxBytes = 8000000} = {}) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  if (rawBytes.length > maxBytes) throw Error(file.name + ' exceeds the 8 MB raw-upload limit.');
  if (['wav', 'mp3'].includes(ext) && rawBytes.length > 0) {
    return {
      kind: 'asset',
      name: file.name,
      mime: ext === 'wav' ? 'audio/wav' : 'audio/mpeg',
      data: bytesToBase64(rawBytes),
      bytes: rawBytes.length,
      converted: false,
    };
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx || !window.OfflineAudioContext) {
    throw Error(file.name + ': supply WAV, MP3, OGG, M4A, or AAC audio up to 8 MB.');
  }
  const ctx = new AudioCtx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(rawBytes.buffer.slice(0));
  } catch {
    throw Error(file.name + ' could not be decoded as audio.');
  } finally {
    await ctx.close().catch(() => {});
  }
  const targetRate = 22050;
  const maxSeconds = Math.min(decoded.duration, 120);
  const frameCount = Math.max(1, Math.floor(maxSeconds * targetRate));
  const offline = new OfflineAudioContext(1, frameCount, targetRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  const wav = encodeMonoPcmWav(rendered.getChannelData(0), targetRate);
  if (wav.length > maxBytes) throw Error(file.name + ' is too long to fit the 700 KB playable audio limit.');
  const baseName = file.name.replace(/\.[^.]+$/, '') + '.wav';
  return {
    kind: 'asset',
    name: baseName,
    mime: 'audio/wav',
    data: bytesToBase64(wav),
    bytes: wav.length,
    converted: true,
    durationSec: Math.round(rendered.duration * 10) / 10,
  };
}

export async function extractVideoKeyframes(file, {frameCount = 3} = {}) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  const waitFor = (eventName, timeoutMs = 8000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Timed out reading video frames from ' + file.name)), timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(eventName, onOk);
      video.removeEventListener('error', onErr);
    };
    const onOk = () => { cleanup(); resolve(); };
    const onErr = () => { cleanup(); reject(Error('Could not read video ' + file.name)); };
    video.addEventListener(eventName, onOk, {once: true});
    video.addEventListener('error', onErr, {once: true});
  });
  try {
    await waitFor('loadedmetadata');
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const fractions = frameCount === 1 ? [0.2] : [0.15, 0.5, 0.85].slice(0, frameCount);
    const frames = [];
    const baseName = file.name.replace(/\.[^.]+$/, '');
    for (let i = 0; i < fractions.length; i++) {
      const targetTime = Math.min(Math.max(0, duration * fractions[i]), Math.max(0, duration - 0.05));
      const seeked = waitFor('seeked');
      video.currentTime = targetTime;
      await seeked;
      const encoded = await encodeCanvasJpeg(video, 520, 0.72);
      frames.push({
        kind: 'reference',
        name: `${baseName}-frame-${i + 1}.jpg`,
        mime: encoded.mime,
        data: encoded.data,
        bytes: Math.floor(encoded.data.length * 0.75),
        previewUrl: encoded.previewUrl,
        timestampSec: Math.round(targetTime * 10) / 10,
        note: `Keyframe ${i + 1} (${Math.round(targetTime * 10) / 10}s) from ${file.name}`,
      });
    }
    return {
      name: file.name,
      durationSec: Math.round(duration * 10) / 10,
      frames,
    };
  } finally {
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

const FALLBACK_VERIFIED_PROVIDERS = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: 'AIza...',
    defaultModel: 'gemini-4-hydrogen',
    audioSummary: 'Native audio + Tora acoustic QA',
    videoSummary: 'Native video + keyframes',
    summary: 'Handles everything natively: vision, audio, video frames, and multi-turn playable tools.',
    models: [
      {id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', badge: 'Recommended', contextTokens: 1_000_000},
      {id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', badge: 'Flagship', contextTokens: 1_000_000},
      {id: 'gemini-4-neon', label: 'Gemini 4 Neon', badge: 'Frontier', contextTokens: 1_000_000},
      {id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', badge: 'Fast', contextTokens: 1_000_000},
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-...',
    defaultModel: 'gpt-6.2-sol',
    audioSummary: 'Tora acoustic QA + WAV catalog',
    videoSummary: 'Extracted video keyframes',
    summary: 'Strong tool calling and vision for scenes and video frames; sounds verified via Tora acoustic analysis.',
    models: [
      {id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', badge: 'Recommended', contextTokens: 1_000_000},
      {id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', badge: 'Flagship', contextTokens: 1_050_000},
      {id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', badge: 'Fast', contextTokens: 1_000_000},
    ],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyPlaceholder: 'sk-ant-...',
    defaultModel: 'claude-opus-5-5',
    audioSummary: 'Tora acoustic QA + WAV catalog',
    videoSummary: 'Extracted video keyframes',
    summary: 'Precise multi-turn scene editing and vision for visuals and video frames; sounds verified via Tora acoustic analysis.',
    models: [
      {id: 'claude-opus-5-5', label: 'Claude Opus 5.5', badge: 'Recommended', contextTokens: 1_000_000},
      {id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', badge: 'Fast', contextTokens: 1_000_000},
      {id: 'claude-fable-5-2', label: 'Claude Fable 5.2', badge: 'Deep reasoning', contextTokens: 1_000_000},
    ],
  },
  {
    id: 'openai-compatible',
    label: 'Custom / OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
    keyPlaceholder: 'sk-or-v1-...',
    defaultModel: 'qwen/qwen3.8-max',
    audioSummary: 'Tora acoustic QA + WAV catalog',
    videoSummary: 'Extracted video keyframes (when vision enabled)',
    summary: 'Connect OpenRouter, DeepSeek, Kimi, Qwen, GLM, or any custom/local OpenAI-compatible API.',
    customEndpoint: true,
    presets: [
      {id: 'openrouter', label: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', keyPlaceholder: 'sk-or-v1-...', defaultModel: 'qwen/qwen3.8-max', vision: true, models: [{id: 'qwen/qwen3.8-max', label: 'Qwen 3.8 Max (OpenRouter)', badge: 'Recommended', contextTokens: 1_000_000, vision: true}, {id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro (OpenRouter)', badge: 'Flagship', contextTokens: 1_000_000, vision: true}, {id: 'z-ai/glm-5.3-flash', label: 'GLM-5.3 Flash (OpenRouter)', badge: 'Fast', contextTokens: 1_000_000, vision: true}, {id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro (OpenRouter)', badge: 'Coding', contextTokens: 128_000, vision: false}]},
      {id: 'deepseek', label: 'DeepSeek', endpoint: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys', keyPlaceholder: 'sk-...', defaultModel: 'deepseek-chat', vision: false, models: [{id: 'deepseek-chat', label: 'DeepSeek Chat', badge: 'Recommended', contextTokens: 128_000, vision: false}, {id: 'deepseek-reasoner', label: 'DeepSeek Reasoner', badge: 'Reasoning', contextTokens: 128_000, vision: false}]},
      {id: 'kimi', label: 'Kimi (Moonshot)', endpoint: 'https://api.moonshot.ai/v1', keyUrl: 'https://platform.moonshot.ai/console/api-keys', keyPlaceholder: 'sk-...', defaultModel: 'kimi-k3.1-pro', vision: true, models: [{id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro', badge: 'Recommended', contextTokens: 1_000_000, vision: true}, {id: 'kimi-k3', label: 'Kimi K3', badge: 'Balanced', contextTokens: 1_000_000, vision: true}, {id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', badge: 'Coding', contextTokens: 256_000, vision: true}]},
      {id: 'qwen', label: 'Qwen (Alibaba)', endpoint: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://modelstudio.console.alibabacloud.com/', keyPlaceholder: 'sk-...', defaultModel: 'qwen3.8-max', vision: true, models: [{id: 'qwen3.8-max', label: 'Qwen 3.8 Max', badge: 'Recommended', contextTokens: 1_000_000, vision: true}, {id: 'qwen3.7-plus', label: 'Qwen 3.7 Plus', badge: 'Balanced', contextTokens: 1_000_000, vision: true}, {id: 'qwen3.8-flash', label: 'Qwen 3.8 Flash', badge: 'Fast', contextTokens: 1_000_000, vision: true}]},
      {id: 'glm', label: 'GLM (Z.ai)', endpoint: 'https://api.z.ai/api/paas/v4', keyUrl: 'https://z.ai/manage-apikey/apikey-list', keyPlaceholder: 'Paste Z.ai / BigModel key', defaultModel: 'glm-5.3-flash', vision: true, models: [{id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', badge: 'Recommended', contextTokens: 1_000_000, vision: true}, {id: 'glm-5.3', label: 'GLM-5.3', badge: 'Flagship', contextTokens: 1_000_000, vision: false}, {id: 'glm-5v-turbo', label: 'GLM-5V Turbo', badge: 'Vision', contextTokens: 256_000, vision: true}]},
      {id: 'custom', label: 'Custom / Local', endpoint: '', keyUrl: '', keyPlaceholder: 'API key (or "local" for Ollama/vLLM)', defaultModel: '', vision: true, models: []},
    ],
    models: [{id: 'qwen/qwen3.8-max', label: 'Qwen 3.8 Max (OpenRouter)', badge: 'Recommended', contextTokens: 1_000_000, vision: true}],
  },
];

export function createApiConnectionController({pillButton, onStatusChange} = {}) {
  let status = {configured: false, supportedProviders: FALLBACK_VERIFIED_PROVIDERS};
  let selectedProviderId = 'gemini';
  let selectedModelId = 'gemini-4-hydrogen';
  let selectedPresetId = 'openrouter';
  let customEndpoint = 'https://openrouter.ai/api/v1';
  let customVision = true;
  let discoveredModels = {};
  let busy = false;

  const dialog = document.createElement('dialog');
  dialog.className = 'tora-modal';
  dialog.setAttribute('aria-labelledby', 'tora-api-modal-title');
  dialog.innerHTML = `
    <div class="tora-modal-card">
      <div class="tora-modal-head">
        <div>
          <h2 id="tora-api-modal-title">Connect AI for custom builds &amp; chat edits</h2>
          <p class="tora-modal-sub">Templates, Quick Edit, localization variants, and all 7 ad-network exports work free without a key. Add a Gemini, OpenAI, Claude, or compatible key to build custom playables or auto-translate.</p>
        </div>
        <button type="button" class="tora-modal-close" id="tora-api-close" aria-label="Close">×</button>
      </div>
      <div class="tora-api-current" id="tora-api-current" hidden></div>
      <div class="tora-provider-grid" id="tora-provider-grid" role="radiogroup" aria-label="Verified AI providers"></div>
      <form class="tora-api-form" id="tora-api-form">
        <div class="tora-compat-fields" id="tora-compat-fields" hidden>
          <div class="tora-preset-row" id="tora-preset-row" role="group" aria-label="OpenAI-compatible presets"></div>
          <label>API Base URL
            <input id="tora-api-endpoint" type="text" inputmode="url" maxlength="512" autocomplete="off" spellcheck="false" placeholder="https://openrouter.ai/api/v1 or http://127.0.0.1:11434/v1">
          </label>
        </div>
        <div class="tora-api-row">
          <label id="tora-api-model-wrap">Model
            <select id="tora-api-model"></select>
          </label>
          <a id="tora-api-get-key" class="tora-key-link" target="_blank" rel="noopener noreferrer">Get API key ↗</a>
        </div>
        <label id="tora-api-custom-model-wrap" hidden>Model ID (or pick above)
          <input id="tora-api-custom-model" type="text" maxlength="128" autocomplete="off" spellcheck="false" placeholder="e.g. qwen/qwen3.8-max, deepseek-chat, kimi-k3.1-pro">
        </label>
        <label class="tora-vision-check" id="tora-api-vision-wrap" hidden>
          <input id="tora-api-vision" type="checkbox" checked>
          <span>Model supports vision (inspects Creative QA screenshots)</span>
        </label>
        <div class="tora-cap-row" id="tora-cap-row" aria-label="Verified capabilities"></div>
        <p class="tora-api-note" id="tora-api-media-note"></p>
        <label>Your API key
          <input id="tora-api-key" type="password" required maxlength="4096" autocomplete="off" spellcheck="false" placeholder="Paste your API key">
        </label>
        <div class="tora-modal-actions">
          <button type="submit" class="review-primary" id="tora-api-save">Verify &amp; connect</button>
          <button type="button" id="tora-api-fetch-models">Load models from key</button>
          <button type="button" id="tora-api-disconnect" hidden>Disconnect</button>
        </div>
        <p class="review-error" id="tora-api-error" role="alert"></p>
        <p class="tora-api-footnote">Your key is verified directly with the provider, saved privately on this computer, and never included in exported ads. Already use an MCP-compatible AI app (Cursor, Gemini CLI, Codex, Claude, Perch, etc.)? Connect Tora via local MCP at $0 extra API cost.</p>
      </form>
    </div>
  `;
  document.body.append(dialog);

  const $ = id => dialog.querySelector('#' + id);
  const providersList = () => status.supportedProviders?.length ? status.supportedProviders : FALLBACK_VERIFIED_PROVIDERS;
  const activePresetFor = provider => {
    const presets = provider?.presets ?? [];
    return presets.find(item => item.id === selectedPresetId) ?? presets[0] ?? null;
  };
  const cacheKeyFor = provider => provider.id === 'openai-compatible'
    ? `openai-compatible:${selectedPresetId}:${customEndpoint}`
    : provider.id;
  const modelsForProvider = provider => {
    const preset = provider.id === 'openai-compatible' ? activePresetFor(provider) : null;
    const baseModels = preset ? [...(preset.models ?? [])] : [...(provider.models ?? [])];
    const cached = discoveredModels[cacheKeyFor(provider)];
    const list = cached?.length ? [...cached] : baseModels;
    if (status.verified && status.provider === provider.id && status.model && !list.some(item => item.id === status.model)) {
      if (provider.id !== 'openai-compatible' || status.endpoint === customEndpoint) {
        list.unshift({
          id: status.model,
          label: status.modelLabel || status.model,
          badge: 'Connected',
          contextTokens: null,
          vision: status.capabilities?.vision,
        });
      }
    }
    return list;
  };

  function formatContext(tokens) {
    if (!tokens) return '';
    return tokens >= 1_000_000 ? (tokens / 1_000_000) + 'M context' : Math.round(tokens / 1000) + 'K context';
  }

  function updatePill() {
    if (!pillButton) return;
    if (status.configured) {
      pillButton.dataset.connected = 'true';
      pillButton.textContent = status.verified ? (status.modelLabel || status.model || 'API connected') + ' ✓' : (status.modelLabel || 'Legacy API');
      pillButton.title = status.verified
        ? `Connected to ${status.providerLabel} (${status.modelLabel})`
        : 'Legacy text-only connection. Click to switch to a verified playable-ready API.';
    } else {
      pillButton.dataset.connected = 'false';
      pillButton.textContent = 'Connect AI';
      pillButton.title = 'Optional: connect Gemini, OpenAI, Claude, or another AI key for custom builds and auto-translation';
    }
  }

  function renderCapabilities() {
    const provider = providersList().find(item => item.id === selectedProviderId) ?? providersList()[0];
    if (!provider) return;
    const isCompat = provider.id === 'openai-compatible';
    const preset = isCompat ? activePresetFor(provider) : null;
    const list = modelsForProvider(provider);
    const model = list.find(item => item.id === selectedModelId) ?? list[0] ?? null;
    selectedProviderId = provider.id;

    const keyUrl = isCompat ? (preset?.keyUrl || '') : provider.keyUrl;
    const keyLink = $('tora-api-get-key');
    keyLink.hidden = !keyUrl;
    if (keyUrl) keyLink.href = keyUrl;
    $('tora-api-key').placeholder = (isCompat && preset?.keyPlaceholder) || provider.keyPlaceholder || 'Paste your API key';
    $('tora-api-media-note').textContent = provider.summary;

    const visionEnabled = isCompat ? customVision : true;
    const caps = [
      {text: '✓ Scene tools & JSON'},
      visionEnabled ? {text: '✓ Vision'} : {text: '⚠ Text-only (no screenshot review)', warn: true},
      {text: '✓ Audio: ' + provider.audioSummary},
      {text: '✓ Video: ' + (visionEnabled ? 'Extracted video keyframes' : 'Disabled (text-only)')},
      ...(model?.contextTokens ? [{text: '✓ ' + formatContext(model.contextTokens)}] : []),
    ];
    $('tora-cap-row').replaceChildren(...caps.map(item => reviewElement('span', item.text, item.warn ? 'tora-cap-pill tora-cap-pill-warn' : 'tora-cap-pill')));
  }

  function renderPresets(provider) {
    const isCompat = provider.id === 'openai-compatible';
    $('tora-compat-fields').hidden = !isCompat;
    $('tora-api-custom-model-wrap').hidden = !isCompat;
    $('tora-api-vision-wrap').hidden = !isCompat;
    $('tora-api-endpoint').required = isCompat;
    $('tora-api-custom-model').required = isCompat;
    if (!isCompat) return;

    const presets = provider.presets ?? [];
    if (!presets.some(item => item.id === selectedPresetId)) selectedPresetId = presets[0]?.id ?? 'openrouter';
    $('tora-preset-row').replaceChildren(...presets.map(preset => {
      const btn = reviewElement('button', preset.label, 'tora-preset-btn');
      btn.type = 'button';
      const active = preset.id === selectedPresetId;
      btn.dataset.active = String(active);
      btn.setAttribute('aria-pressed', String(active));
      btn.onclick = () => {
        selectedPresetId = preset.id;
        customEndpoint = preset.endpoint;
        selectedModelId = preset.defaultModel;
        customVision = preset.vision !== false;
        $('tora-api-endpoint').value = customEndpoint;
        $('tora-api-custom-model').value = selectedModelId;
        $('tora-api-vision').checked = customVision;
        renderPresets(provider);
        renderModels();
      };
      return btn;
    }));
    $('tora-api-endpoint').value = customEndpoint;
    $('tora-api-vision').checked = customVision;
  }

  function renderModels() {
    const provider = providersList().find(item => item.id === selectedProviderId) ?? providersList()[0];
    if (!provider) return;
    const isCompat = provider.id === 'openai-compatible';
    const list = modelsForProvider(provider);
    const select = $('tora-api-model');
    const selectWrap = $('tora-api-model-wrap');
    if (list.length) {
      selectWrap.hidden = false;
      select.required = !isCompat;
      if (!isCompat && !list.some(item => item.id === selectedModelId)) {
        selectedModelId = list.some(item => item.id === provider.defaultModel) ? provider.defaultModel : (list[0]?.id || '');
      }
      select.replaceChildren(...list.map(model => {
        const option = reviewElement('option', model.label + (model.badge ? ' · ' + model.badge : ''));
        option.value = model.id;
        return option;
      }));
      if (list.some(item => item.id === selectedModelId)) select.value = selectedModelId;
    } else {
      selectWrap.hidden = true;
      select.required = false;
      select.replaceChildren();
    }
    if (isCompat) {
      $('tora-api-custom-model').value = selectedModelId || '';
    }
    renderCapabilities();
  }

  function renderModal() {
    const providers = providersList();
    if (!providers.some(item => item.id === selectedProviderId)) {
      selectedProviderId = status.verified && status.provider ? status.provider : (providers[0]?.id ?? 'gemini');
      selectedModelId = status.verified && status.model ? status.model : '';
    }
    const currentBox = $('tora-api-current');
    if (status.configured) {
      currentBox.hidden = false;
      currentBox.replaceChildren(
        reviewElement('strong', status.verified ? 'Connected: ' + status.providerLabel + ' · ' + status.modelLabel : 'Legacy connection active'),
        reviewElement('span', status.keyHint ? 'Key ' + status.keyHint : ''),
      );
      $('tora-api-disconnect').hidden = false;
    } else {
      currentBox.hidden = true;
      $('tora-api-disconnect').hidden = true;
    }

    $('tora-provider-grid').replaceChildren(...providers.map(provider => {
      const card = reviewElement('button', '', 'tora-provider-card');
      card.type = 'button';
      card.setAttribute('role', 'radio');
      const active = provider.id === selectedProviderId;
      card.setAttribute('aria-checked', String(active));
      card.dataset.active = String(active);
      const tag = provider.id === 'gemini'
        ? 'Native audio & video'
        : provider.id === 'openai-compatible'
          ? 'OpenRouter, DeepSeek, Kimi, Qwen, GLM'
          : 'Vision + Tora audio QA';
      card.append(
        reviewElement('strong', provider.label),
        reviewElement('span', tag, 'tora-provider-tag'),
      );
      card.onclick = () => {
        selectedProviderId = provider.id;
        if (provider.id === 'openai-compatible') {
          const preset = activePresetFor(provider);
          if (preset && !customEndpoint) customEndpoint = preset.endpoint;
          selectedModelId = preset?.defaultModel ?? provider.defaultModel;
          customVision = preset?.vision !== false;
        } else {
          selectedModelId = provider.defaultModel;
        }
        renderModal();
      };
      return card;
    }));
    const activeProvider = providers.find(item => item.id === selectedProviderId) ?? providers[0];
    renderPresets(activeProvider);
    renderModels();
  }

  async function refresh() {
    try {
      status = await reviewRequest('/api/review/connection');
      if (status.verified && status.provider) {
        selectedProviderId = status.provider;
        selectedModelId = status.model;
        if (status.provider === 'openai-compatible') {
          if (status.preset) selectedPresetId = status.preset;
          if (status.endpoint) customEndpoint = status.endpoint;
          customVision = status.capabilities?.vision !== false;
        }
      }
      updatePill();
      onStatusChange?.(status);
    } catch {
      updatePill();
    }
    return status;
  }

  function open(prefillMessage = '') {
    $('tora-api-error').textContent = prefillMessage;
    renderModal();
    if (!dialog.open) dialog.showModal();
    $('tora-api-key').focus();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  $('tora-api-close').onclick = close;
  dialog.addEventListener('click', event => {
    if (event.target === dialog) close();
  });
  $('tora-api-model').onchange = event => {
    selectedModelId = event.target.value;
    if (selectedProviderId === 'openai-compatible') {
      $('tora-api-custom-model').value = selectedModelId;
      const provider = providersList().find(item => item.id === 'openai-compatible');
      const match = modelsForProvider(provider).find(item => item.id === selectedModelId);
      if (typeof match?.vision === 'boolean') {
        customVision = match.vision;
        $('tora-api-vision').checked = customVision;
      }
    }
    renderCapabilities();
  };
  $('tora-api-endpoint').oninput = event => {
    customEndpoint = event.target.value.trim();
  };
  $('tora-api-custom-model').oninput = event => {
    selectedModelId = event.target.value.trim();
  };
  $('tora-api-vision').onchange = event => {
    customVision = event.target.checked;
    renderCapabilities();
  };

  $('tora-api-form').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const key = $('tora-api-key').value.trim();
    if (!key) return;
    const isCompat = selectedProviderId === 'openai-compatible';
    const modelToSave = isCompat ? ($('tora-api-custom-model').value.trim() || selectedModelId) : selectedModelId;
    const endpointToSave = isCompat ? $('tora-api-endpoint').value.trim() : undefined;
    if (isCompat && (!endpointToSave || !modelToSave)) {
      $('tora-api-error').textContent = 'Enter both an API Base URL and Model ID.';
      return;
    }
    busy = true;
    $('tora-api-error').textContent = '';
    const saveBtn = $('tora-api-save');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Verifying model access…';
    try {
      await reviewRequest('/api/review/connection', {
        provider: selectedProviderId,
        model: modelToSave,
        apiKey: key,
        ...(isCompat ? {endpoint: endpointToSave, preset: selectedPresetId, vision: customVision} : {}),
      });
      $('tora-api-key').value = '';
      await refresh();
      close();
    } catch (error) {
      $('tora-api-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      busy = false;
      saveBtn.disabled = false;
      saveBtn.textContent = 'Verify & connect';
    }
  };

  $('tora-api-fetch-models').onclick = async () => {
    if (busy) return;
    const key = $('tora-api-key').value.trim();
    if (!key) {
      $('tora-api-error').textContent = 'Paste your API key first to load your live account models.';
      $('tora-api-key').focus();
      return;
    }
    const isCompat = selectedProviderId === 'openai-compatible';
    const endpointToQuery = isCompat ? $('tora-api-endpoint').value.trim() : undefined;
    if (isCompat && !endpointToQuery) {
      $('tora-api-error').textContent = 'Enter an API Base URL first.';
      $('tora-api-endpoint').focus();
      return;
    }
    busy = true;
    $('tora-api-error').textContent = '';
    const fetchBtn = $('tora-api-fetch-models');
    fetchBtn.disabled = true;
    fetchBtn.textContent = 'Loading models…';
    try {
      const result = await reviewRequest('/api/review/connection', {
        action: 'models',
        provider: selectedProviderId,
        apiKey: key,
        ...(isCompat ? {endpoint: endpointToQuery, preset: selectedPresetId} : {}),
      });
      if (!result.models?.length) {
        $('tora-api-error').textContent = 'No playable-ready models were returned for this API key.';
      } else {
        const provider = providersList().find(item => item.id === selectedProviderId);
        discoveredModels[cacheKeyFor(provider)] = result.models;
        selectedModelId = result.models[0].id;
        renderModels();
      }
    } catch (error) {
      $('tora-api-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      busy = false;
      fetchBtn.disabled = false;
      fetchBtn.textContent = 'Load models from key';
    }
  };

  $('tora-api-disconnect').onclick = async () => {
    if (busy) return;
    busy = true;
    $('tora-api-error').textContent = '';
    try {
      await reviewRequest('/api/review/connection', {action: 'disconnect'});
      await refresh();
      renderModal();
    } catch (error) {
      $('tora-api-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      busy = false;
    }
  };

  if (pillButton) pillButton.onclick = () => open();

  return {
    refresh,
    open,
    close,
    getStatus: () => status,
  };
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

function download(name, contents, mime) {
  const anchor = reviewElement('a');
  anchor.href = URL.createObjectURL(new Blob([contents], {type: mime}));
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

const statusLabels = {
  waiting: 'Saved in chat',
  claimed: 'Agent reviewing your message',
  building: 'Building revision',
  resolving: 'Working on your revision…',
  'model-error': 'Could not complete automatically',
  candidate: 'Revision ready to compare',
  promoted: 'Applied ✓',
  discarded: 'Discarded',
  rejected: 'Revision blocked',
  'needs-scope': 'Needs more scope',
  'needs-clarification': 'Quick question for you',
};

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
    state: () => runtime.state(),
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

export function populateDemosMenu(menuEl, listEl, currentProjectId = '') {
  if (!menuEl || !listEl) return Promise.resolve([]);
  return reviewRequest('/api/demos').then(({demos}) => {
    if (!Array.isArray(demos) || !demos.length) return [];
    listEl.replaceChildren(...demos.map(demo => {
      const btn = reviewElement('button', '', 'tora-demo-item');
      btn.type = 'button';
      btn.dataset.demoId = demo.id;
      const active = demo.id === currentProjectId;
      btn.dataset.active = String(active);
      const top = reviewElement('span', '', 'tora-demo-item-top');
      top.append(
        reviewElement('strong', demo.name),
        reviewElement('span', active ? 'Open' : demo.genre, active ? 'tora-pill tora-pill-mint' : 'tora-pill'),
      );
      btn.append(top, reviewElement('span', demo.tagline, 'tora-demo-item-desc'));
      btn.onclick = async () => {
        if (active) {
          menuEl.open = false;
          return;
        }
        btn.disabled = true;
        top.lastChild.textContent = 'Opening…';
        try {
          const opened = await reviewRequest('/api/demos/open', {id: demo.id});
          window.location.href = '?project=' + encodeURIComponent(opened.projectId ?? demo.id);
        } catch {
          btn.disabled = false;
          top.lastChild.textContent = demo.genre;
        }
      };
      return btn;
    }));
    menuEl.hidden = false;
    return demos;
  }).catch(() => []);
}

export async function openReview(projectId, initialMetadata) {
  const $ = reviewShell(`
    <div class="tora-sandbox-banner" id="tora-sandbox-banner" hidden role="region" aria-label="Online Sandbox Notice">
      <span><strong>Online Sandbox:</strong> Edit text, colors, and variants live in your browser, or import/download <code>.tora.json</code>.</span>
      <span class="tora-sandbox-sub">Run <code>npx @tora-editor/tora editor</code> locally for AI builds, asset compression, and verified ad-network packaging.</span>
    </div>
    <header class="review-header">
      <img class="review-wordmark" src="./brand/tora-wordmark.svg" alt="Tora">
      <h1 id="review-title"></h1>
      <nav aria-label="Project actions" class="review-actions">
        <a class="review-button" id="review-new-link" href="?view=new&amp;from=${encodeURIComponent(projectId)}">+ New</a>
        <button type="button" id="review-import-btn" title="Open an editable .tora.json playable file">Import .tora.json</button>
        <input type="file" id="review-import-picker" accept=".json,.tora.json,application/json" hidden>
        <details class="review-menu tora-demo-menu" id="review-demos" hidden>
          <summary>Demos</summary>
          <div class="tora-demo-list" id="review-demo-list"></div>
        </details>
        <button type="button" class="tora-api-pill" id="review-api-pill" data-connected="false">Connect AI</button>
        <button type="button" id="review-undo" hidden title="Undo last edit (Ctrl/Cmd+Z)">Undo</button>
        <button type="button" id="review-redo" hidden title="Redo edit (Ctrl/Cmd+Shift+Z)">Redo</button>
        <details class="review-menu review-qa-menu" id="review-qa-menu">
          <summary id="review-qa-summary">Check QA</summary>
          <div class="tora-qa-panel">
            <p class="tora-budget-intro" id="review-qa-intro">Test this playable across 4 mobile/tablet screen sizes, audio unlock, and ad-network limits.</p>
            <button type="button" id="review-qa-run" class="review-primary">Run 4-Screen QA Check</button>
            <div id="review-qa-results" class="tora-qa-results" hidden></div>
            <p class="review-error" id="review-qa-error" role="alert"></p>
            <p class="tora-export-hint">Automated checks verify layout, audio, and rules only — always inspect visuals and test on real phones before launch.</p>
          </div>
        </details>
        <details class="review-menu review-budget" id="review-budget">
          <summary id="review-budget-summary">Budget · checking</summary>
          <div class="tora-budget-panel">
            <p class="tora-budget-intro" id="review-budget-intro">Estimated until this exact export has been packaged.</p>
            <dl class="tora-budget-breakdown" aria-label="Asset budget breakdown">
              <div><dt>Images</dt><dd id="review-budget-images">—</dd></div>
              <div><dt>3D</dt><dd id="review-budget-models">—</dd></div>
              <div><dt>Audio</dt><dd id="review-budget-audio">—</dd></div>
            </dl>
            <div class="tora-budget-assets">
              <strong>Largest assets</strong>
              <ol id="review-budget-top"></ol>
            </div>
            <p class="tora-export-hint" id="review-budget-unused"></p>
            <label class="tora-fit-toggle"><input type="checkbox" id="review-auto-fit">Auto-shrink to fit this ad network's limit</label>
            <p class="tora-export-hint">Auto-shrink optimizes delivery images and audio for export while keeping your original editable project unchanged.</p>
            <p class="review-error" id="review-budget-error" role="alert"></p>
            <button type="button" id="review-budget-refresh">Refresh budget</button>
          </div>
        </details>
        <details class="review-menu" id="review-export-menu">
          <summary>Export</summary>
          <div class="tora-export-panel">
            <label class="tora-export-target-label">Ad network
              <select id="review-export-target" aria-label="Network target"></select>
            </label>
            <form class="review-store" id="review-store">
              <label><span>App Store / Google Play link <span class="tora-optional-tag">(optional)</span></span>
                <input id="review-store-url" type="url" placeholder="https://play.google.com/store/... or App Store">
              </label>
              <span class="tora-export-hint">Optional for browser previews; required when exporting for Unity Ads or AppLovin.</span>
            </form>
            <button type="button" id="review-export" class="review-primary" disabled>Approve &amp; export (Unity Ads)</button>
            <button type="button" id="review-export-draft" disabled>Download browser draft (no store URL)</button>
            <button type="button" id="review-export-matrix" disabled>Export variant matrix</button>
            <section class="tora-matrix-job" id="review-matrix-job" aria-label="Variant matrix export" role="status" aria-live="polite" hidden></section>
            <button type="button" id="review-bundle" disabled>Download editable project (.tora.json)</button>
            <p class="tora-export-hint" id="review-export-verification">Export checks cover static structure and mock-host lifecycle only. Verify the exact file in the selected network's official preview tool and on physical iOS/Android devices before launch. This is not official network acceptance.</p>
          </div>
        </details>
      </nav>
    </header>
    <main class="review-workspace">
      <section class="review-stage" aria-label="Playable">
        <div class="review-toolbar">
          <div id="review-moments" class="review-actions" role="group" aria-label="Review moments"></div>
          <button type="button" id="review-replay-change" hidden>Replay change</button>
          <select id="review-device" aria-label="Preview device size" disabled>
            <option value="modern-phone">Modern Phone (390×700)</option>
            <option value="small-phone">Small Phone (320×568)</option>
            <option value="tablet">Tablet (768×1024)</option>
            <option value="landscape-phone">Landscape (844×390)</option>
          </select>
          <select id="review-orientation" aria-label="Screen orientation" disabled>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select>
          <button type="button" id="review-safe-areas" aria-pressed="false" title="Show where ad networks place Close X, Mute, and Privacy icons">Safe areas</button>
        </div>
        <section class="review-variants" aria-label="Creative variants">
          <div class="review-variant-strip" id="review-variant-strip" role="group" aria-label="Preview variant"></div>
          <details class="review-variant-delta" id="review-variant-delta" hidden>
            <summary id="review-variant-delta-summary">Variant changes</summary>
            <div class="review-variant-delta-body">
              <div class="review-variant-delta-list" id="review-variant-delta-list"></div>
              <p class="review-variant-diagnostics" id="review-variant-diagnostics"></p>
              <div class="review-actions">
                <button type="button" id="review-variant-edit">Edit variant</button>
                <button type="button" id="review-variant-compare">Compare vs Base</button>
                <button type="button" id="review-variant-reset">Reset to Base</button>
                <button type="button" id="review-variant-delete" class="tora-danger-btn">Delete</button>
              </div>
            </div>
          </details>
          <p class="review-variant-status" id="review-variant-status" role="status"></p>
        </section>
        <div id="review-previews" class="review-previews" data-compare="false" data-orientation="portrait">
          <figure id="review-before" class="review-preview" data-orientation="portrait" data-device="modern-phone">
            <div class="review-preview-bar">
              <figcaption hidden>Before</figcaption>
              <div class="review-preview-controls">
                <button type="button" id="review-before-toggle" class="review-icon-btn" data-role="toggle-play" aria-label="Play Before" aria-pressed="false" disabled></button>
                <button type="button" id="review-before-restart" class="review-icon-btn review-icon-secondary" data-role="restart-play" aria-label="Restart Before" title="Restart" disabled></button>
              </div>
            </div>
            <div class="review-screen"></div>
          </figure>
          <figure id="review-after" class="review-preview" data-orientation="portrait" data-device="modern-phone" hidden>
            <div class="review-preview-bar">
              <figcaption>After</figcaption>
              <div class="review-preview-controls">
                <button type="button" id="review-after-toggle" class="review-icon-btn" data-role="toggle-play" aria-label="Play After" aria-pressed="false" disabled></button>
                <button type="button" id="review-after-restart" class="review-icon-btn review-icon-secondary" data-role="restart-play" aria-label="Restart After" title="Restart" disabled></button>
              </div>
            </div>
            <div class="review-screen"></div>
          </figure>
        </div>
      </section>
      <aside class="review-side tora-chat-side" aria-label="Studio controls">
        <div class="tora-chat-head">
          <div class="tora-side-tabs" role="tablist" aria-label="Editor mode">
            <button type="button" role="tab" id="review-tab-chat" aria-selected="true" aria-controls="review-chat-pane" class="tora-side-tab">AI Chat</button>
            <button type="button" role="tab" id="review-tab-quick" aria-selected="false" aria-controls="review-quick-edit-pane" class="tora-side-tab">Quick Edit</button>
          </div>
          <button type="button" class="tora-target-btn" id="review-note-toggle" aria-expanded="false" aria-controls="review-attachment" disabled>🎯 Target</button>
        </div>

        <div id="review-quick-edit-pane" class="tora-qe-scroll" role="tabpanel" aria-labelledby="review-tab-quick" hidden></div>

        <div id="review-chat-pane" class="tora-chat-pane" role="tabpanel" aria-labelledby="review-tab-chat">
          <div class="tora-chat-scroll" id="review-thread" aria-live="polite">
            <div class="tora-bubble tora-bubble-assistant" id="review-welcome">
              <div class="tora-bubble-meta"><strong>Tora</strong><span>Ready</span></div>
              <p>Use <strong>Quick Edit</strong> above to change text, colors, timing, or files at $0 with zero AI setup — or describe any edit right here in chat.</p>
              <div class="tora-starter-row" id="review-quick-chips"></div>
              <details id="review-win-sound" hidden>
                <summary>Win sound</summary>
                <div class="review-win-sound-controls">
                  <select id="review-win-sound-option" aria-label="Win sound"></select>
                  <button type="button" id="review-win-sound-preview">Listen</button>
                  <button type="button" id="review-win-sound-apply">Use sound</button>
                </div>
                <p id="review-win-sound-status" aria-live="polite"></p>
              </details>
            </div>
            <div id="review-requests" class="tora-chat-turns"></div>
            <div id="review-active" class="tora-chat-turns"></div>
            <div id="review-local-log" class="tora-chat-turns"></div>
          </div>

          <div class="tora-chat-dock">
            <div class="tora-candidate-banner" id="review-candidate-banner" hidden>
              Compare Before &amp; After on the left, then choose <strong>Use this version</strong> or <strong>Discard</strong> above to keep chatting.
            </div>
            <form class="tora-composer" id="review-note">
              <div class="review-attachment" id="review-attachment" hidden>
                <div class="tora-attachment-head">
                  <strong id="review-pick-help">Click the paused preview or pick a part</strong>
                  <button type="button" class="tora-attach-remove" id="review-clear-target" aria-label="Clear target">×</button>
                </div>
                <select id="review-target" aria-label="Feedback target"></select>
                <details id="review-fields" hidden>
                  <summary>Instant controls &amp; allowed fields</summary>
                  <div id="review-field-options"></div>
                </details>
              </div>

              <div class="tora-attach-strip" id="review-ref-strip" hidden></div>

              <details class="review-note-list" id="review-queued" hidden>
                <summary id="review-queued-label">Notes in this message</summary>
                <ul id="review-queued-notes"></ul>
              </details>

              <div class="tora-composer-bar">
                <div class="tora-plus-wrap">
                  <button type="button" class="tora-plus-btn" id="review-plus-btn" aria-label="Add target, asset, or photo" aria-expanded="false" aria-controls="review-plus-menu">+</button>
                  <div class="tora-plus-menu" id="review-plus-menu" hidden role="menu">
                    <button type="button" role="menuitem" id="rev-menu-target"><strong>Target a part on screen</strong><span>Highlight an element &amp; unlock instant $0 controls</span></button>
                    <button type="button" role="menuitem" id="rev-menu-asset"><strong>Upload game asset</strong><span>Add PNG, JPEG, or WAV/MP3 directly to this playable</span></button>
                    <button type="button" role="menuitem" id="rev-menu-ref"><strong>Attach reference photo or video</strong><span>Share visual context with your verified AI model</span></button>
                    <button type="button" role="menuitem" id="rev-menu-queue"><strong>Queue multiple notes</strong><span>Bundle current message and write another</span></button>
                  </div>
                </div>
                <textarea id="review-note-text" aria-label="Revision note" rows="1" maxlength="2000" placeholder="Tell Tora what to change…" disabled></textarea>
                <button type="submit" class="review-primary tora-send-btn" id="review-submit" disabled aria-label="Send">Send ↑</button>
              </div>

              <div class="tora-composer-foot">
                <span id="review-route-hint"></span>
                <label id="review-model-choice" class="tora-inline-model" hidden>
                  <select id="review-model" aria-label="Legacy model tier"><option value="free">DeepSeek Flash (free)</option><option value="paid">DeepSeek Pro (paid)</option></select>
                </label>
              </div>
              <input type="file" id="review-asset-picker" accept=".png,.jpg,.jpeg,.wav,.mp3,.ogg,.m4a" hidden>
              <input type="file" id="review-ref-picker" accept=".png,.jpg,.jpeg,.webp,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" hidden>
            </form>
          </div>
        </div>
        <div class="tora-side-foot">
          <p id="review-status" role="status"></p>
          <p class="review-error" id="review-error" role="alert"></p>
        </div>
      </aside>
    </main>
    <dialog class="tora-modal" id="review-variant-dialog" aria-labelledby="review-variant-dialog-title">
      <form class="tora-modal-card tora-variant-form" id="review-variant-form">
        <div class="tora-modal-head">
          <div><h2 id="review-variant-dialog-title">Create a variant</h2><p class="tora-modal-sub">Test a new hook, easier timer, standout CTA, or translation without changing your Base playable.</p></div>
          <button type="button" class="tora-modal-close" id="review-variant-close" aria-label="Close">×</button>
        </div>
        <div class="tora-variant-id-row">
          <label><span>Variant name</span>
            <input id="review-variant-label" type="text" required maxlength="60" autocomplete="off" placeholder="Spanish (LATAM) or Short Hook">
          </label>
          <label><span>Short ID <span class="tora-optional-tag">(auto)</span></span>
            <input id="review-variant-id" type="text" required pattern="[a-z][a-z0-9\\-]{1,47}" maxlength="48" autocomplete="off" placeholder="short-hook">
          </label>
        </div>
        <label>What do you want to test?
          <select id="review-variant-preset">
            <option value="shorter-hook">Shorter opening hook</option>
            <option value="easier-win">Easier win (longer timer)</option>
            <option value="high-contrast-cta">High-contrast Install button</option>
            <option value="locale">Language / Localization</option>
            <option value="custom">Custom (blank override)</option>
          </select>
        </label>
        <label id="review-variant-hook-wrap">Opening hook text <span class="tora-optional-tag">(optional)</span>
          <input id="review-variant-hook-text" type="text" maxlength="40" autocomplete="off" placeholder="PLAY NOW">
        </label>
        <div id="review-variant-language-wrap" class="tora-variant-lang-row" hidden>
          <label><span>Language</span>
            <select id="review-variant-language-select" aria-label="Pick language">
              <option value="es-419">Spanish (LATAM) · es-419</option>
              <option value="es-ES">Spanish (Spain) · es-ES</option>
              <option value="fr-FR">French · fr-FR</option>
              <option value="de-DE">German · de-DE</option>
              <option value="pt-BR">Portuguese (Brazil) · pt-BR</option>
              <option value="ja-JP">Japanese · ja-JP</option>
              <option value="ko-KR">Korean · ko-KR</option>
              <option value="zh-Hans">Chinese (Simplified) · zh-Hans</option>
              <option value="zh-Hant">Chinese (Traditional) · zh-Hant</option>
              <option value="ar">Arabic (RTL) · ar</option>
              <option value="he">Hebrew (RTL) · he</option>
              <option value="tr-TR">Turkish · tr-TR</option>
              <option value="it-IT">Italian · it-IT</option>
              <option value="hi-IN">Hindi · hi-IN</option>
              <option value="en-US">English (US) · en-US</option>
              <option value="custom">Other language code…</option>
            </select>
          </label>
          <label><span class="tora-lang-code-head">Language code <span id="review-variant-rtl-badge" class="tora-pill tora-pill-mint" hidden>RTL auto-layout</span></span>
            <input id="review-variant-language" type="text" maxlength="16" autocomplete="off" placeholder="es-419">
          </label>
        </div>
        <div id="review-variant-localization-fields" class="tora-variant-localization" hidden>
          <div class="tora-loc-toolbar">
            <span id="review-variant-loc-progress" class="tora-export-hint">Translate each line below:</span>
            <button type="button" id="review-variant-ai-translate">✨ Auto-translate with AI</button>
          </div>
          <div id="review-variant-translation-rows" class="tora-loc-table"></div>
          <details class="tora-optional-details" id="review-variant-raw-json">
            <summary>Advanced: Edit raw JSON maps</summary>
            <div class="tora-loc-json-fields">
              <label>Component text map (JSON)<textarea id="review-variant-texts" rows="3" spellcheck="false">{}</textarea></label>
              <label>Runtime action text map (JSON)<textarea id="review-variant-action-texts" rows="3" spellcheck="false">{}</textarea></label>
              <label>String variable map (JSON)<textarea id="review-variant-variables" rows="3" spellcheck="false">{}</textarea></label>
            </div>
          </details>
        </div>
        <p class="review-error" id="review-variant-error" role="alert"></p>
        <div class="tora-modal-actions"><button type="submit" class="review-primary" id="review-variant-create">Create &amp; preview</button></div>
      </form>
    </dialog>
    <dialog class="tora-modal" id="review-matrix-dialog" aria-labelledby="review-matrix-dialog-title">
      <form class="tora-modal-card tora-matrix-form" id="review-matrix-form">
        <div class="tora-modal-head">
          <div><h2 id="review-matrix-dialog-title">Export variant matrix</h2><p class="tora-modal-sub">Runs in the background against this revision. Failures are shown first; successful exports are still written.</p></div>
          <button type="button" class="tora-modal-close" id="review-matrix-close" aria-label="Close">×</button>
        </div>
        <fieldset><legend>Variants</legend><div class="tora-matrix-choices" id="review-matrix-variants"></div></fieldset>
        <fieldset><legend>Network targets</legend><div class="tora-matrix-choices" id="review-matrix-targets"></div></fieldset>
        <p class="tora-export-hint" id="review-matrix-fit"></p>
        <p class="review-error" id="review-matrix-error" role="alert"></p>
        <div class="tora-modal-actions"><button type="submit" class="review-primary" id="review-matrix-start">Start matrix export</button></div>
      </form>
    </dialog>
  `);

  const orientation = $('review-orientation');
  $('review-title').textContent = initialMetadata?.name ?? projectId;
  const sharedImageCache = new Map();
  const before = makePreview($('review-before'), orientation, 'Before', sharedImageCache);
  const after = makePreview($('review-after'), orientation, 'After', sharedImageCache);
  const prefix = '/api/projects/' + encodeURIComponent(projectId);
  const api = (route, body) => reviewRequest(prefix + route, body);
  let metadata = initialMetadata;
  metadata.variants ??= {format: 'tora-variants-1', revision: 0, variants: []};
  let displayedRevision;
  let displayedVariantId;
  let displayedVariantHash;
  let activeVariantId = 'base';
  let variantCompare = false;
  let variantDrawSignature;
  let variantSwitchVersion = 0;
  let budgetRequestVersion = 0;
  let budgetKey;
  let budgetData;
  let budgetError;
  let qaResultKey = null;
  let matrixJob;
  let matrixPollVersion = 0;
  let matrixPollTimer;
  let matrixPollError;
  let matrixExpected = 0;
  let matrixRevisionId;
  let candidateId;
  let comparisonVersion;
  let moment;
  let draftExpected;
  let pendingRequest;
  let queuedNotes = [];
  let queuedExpected;
  let queuedSignature;
  let editingRequestId;
  let resolvingId;
  let pendingRetryRequestId;
  let attachedRefFrame = null;
  let initialized = false;
  let busy = false;
  let actions = Promise.resolve();
  let requestSignature;
  const targetMenu = $('review-target');
  const notePanel = $('review-note');
  const draftText = $('review-note-text');
  const attachment = $('review-attachment');
  const feedbackStatus = $('review-status');
  const threadEl = $('review-thread');
  const winSoundPanel = $('review-win-sound');
  const winSoundSelect = $('review-win-sound-option');
  const winSoundApply = $('review-win-sound-apply');
  const winSoundStatus = $('review-win-sound-status');
  let previewAudio;
  let exportTargets = [
    {id:'unity-ads-ua-playable',label:'Unity Ads',mraidVersion:'3.0',filenameSuffix:'unity',hostKind:'mraid',requiresStoreUrl:true,officialPreviewLabel:'Unity Ads Creative Testing tool'},
    {id:'applovin-growth-playable',label:'AppLovin',mraidVersion:'2.0',filenameSuffix:'applovin',hostKind:'mraid',requiresStoreUrl:true,officialPreviewLabel:'AppLovin Playable Preview',officialPreviewUrl:'https://p.applov.in/playablePreview?create=1'},
  ];
  const exportTargetSelect = $('review-export-target');
  const selectedExportTarget = () => exportTargets.find(target => target.id === exportTargetSelect.value) ?? exportTargets[0];
  const renderExportTargets = () => {
    const previous = exportTargetSelect.value;
    exportTargetSelect.replaceChildren(...exportTargets.map(target => {
      const packageLabel = target.packaging === 'zip' ? 'ZIP' : 'HTML', limit = target.maxBytes ? ` · ${target.sizeComparator === '<' ? '<' : '≤'} ${target.maxBytes / 1000000} MB` : '';
      const option = reviewElement('option', `${target.label}${target.mraidVersion ? ` (MRAID ${target.mraidVersion})` : ''} · ${packageLabel}${limit}`);
      option.value = target.id;
      return option;
    }));
    if (exportTargets.some(target => target.id === previous)) exportTargetSelect.value = previous;
  };
  const currentQaKey = () => JSON.stringify([
    metadata.expected?.revisionId,
    activeVariantId,
    selectedExportTarget()?.id,
    $('review-auto-fit').checked,
  ]);
  function invalidateQaIfStale() {
    if (!qaResultKey || qaResultKey === currentQaKey()) return;
    qaResultKey = null;
    $('review-qa-summary').textContent = 'Check QA';
    delete $('review-qa-menu').dataset.status;
    $('review-qa-results').hidden = true;
    $('review-qa-error').textContent = '';
  }

  const updateExportButton = () => {
    const target = selectedExportTarget();
    const variant = activeVariant();
    const variantSuffix = variant ? ` · ${variant.label}` : '';
    $('review-export').textContent = (metadata.accepted ? `Export for ${target.label}` : `Approve & export for ${target.label}`) + variantSuffix;
    $('review-export-matrix').disabled = !metadata.variants.variants.length || Boolean(candidateId);
    $('review-store-url').required = Boolean(target.requiresStoreUrl && !variant?.storeUrl);
    const requirement = document.querySelector('#review-store .tora-optional-tag'); if (requirement) requirement.textContent = target.requiresStoreUrl ? (variant?.storeUrl ? '(variant configured)' : '(required)') : '(dashboard configured)';
    const note = $('review-export-verification');
    if (note) {
      note.replaceChildren();
      note.append(document.createTextNode(`Static structure & mock-host checks only — not official network acceptance. Test this exact ${target.packaging === 'zip' ? 'ZIP' : 'HTML'} in `));
      if (target.officialPreviewUrl) {
        const link = reviewElement('a', target.officialPreviewLabel ?? `${target.label} preview tool`);
        link.href = target.officialPreviewUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        note.append(link);
      } else {
        note.append(document.createTextNode(target.officialPreviewLabel ?? `${target.label}'s official preview tool`));
      }
      note.append(document.createTextNode(' and on physical iOS/Android devices before launch.'));
    }
    invalidateQaIfStale();
    void refreshBudget();
  };
  renderExportTargets();
  exportTargetSelect.onchange = updateExportButton;
  void reviewRequest('/api/creation/capabilities').then(result => {
    const available = result.networkTargets?.filter(target => target.hostKind !== 'browser');
    if (!available?.length) return;
    exportTargets = available;
    renderExportTargets();
    updateExportButton();
  }).catch(() => {});

  document.title = metadata.name + ' | Tora chat';

  const scrollThread = () => { threadEl.scrollTop = threadEl.scrollHeight; };
  const popover = wirePopoverMenu($('review-plus-btn'), $('review-plus-menu'));
  const resizeDraft = wireAutoGrowTextarea(draftText, {
    onSubmit: () => notePanel.requestSubmit(),
    maxHeight: 132,
  });

  const connectionCtrl = createApiConnectionController({
    pillButton: $('review-api-pill'),
    onStatusChange: async nextStatus => {
      updateRouteHint(nextStatus);
      if (!initialized) return;
      if (nextStatus?.configured && pendingRetryRequestId) {
        const retryId = pendingRetryRequestId;
        pendingRetryRequestId = undefined;
        await updateMetadata();
        resolveRequest(retryId);
      } else if (nextStatus) {
        await updateMetadata();
      }
    },
  });
  void populateDemosMenu($('review-demos'), $('review-demo-list'), projectId);

  function updateRouteHint(connStatus = connectionCtrl.getStatus()) {
    const hint = $('review-route-hint');
    if (connStatus?.configured) {
      hint.textContent = connStatus.verified
        ? `${connStatus.modelLabel} · Vision + Tora audio QA`
        : `${connStatus.modelLabel || 'Legacy API'} · Click API pill to upgrade`;
    } else if (metadata.feedbackModel) {
      hint.textContent = `${metadata.connection?.modelLabel ?? metadata.feedbackModel} connected`;
    } else {
      hint.textContent = 'Instant $0 edits active · Connect a verified API for open-ended chat';
    }
  }

  function showError(error) {
    $('review-error').textContent = errorLabels[error.message] ?? error.message;
  }

  function handle(task, clearError = true) {
    return event => {
      event?.preventDefault();
      const result = actions.then(async () => {
        busy = true;
        if (clearError) $('review-error').textContent = '';
        try { await task(); } catch (error) { showError(error); }
        finally { busy = false; }
      });
      actions = result;
      return result;
    };
  }

  function renderBudget() {
    const summary = $('review-budget-summary');
    const presentation = budgetPresentation(budgetData);
    summary.textContent = budgetError ? 'Budget · unavailable' : presentation.label;
    summary.setAttribute('aria-label', budgetError ? 'Export budget unavailable. Open for details.' : presentation.description);
    $('review-budget').dataset.status = budgetError ? 'unavailable' : budgetData?.status ?? 'loading';
    $('review-budget-images').textContent = budgetData ? formatBytes(budgetData.images2dBytes ?? 0) : '—';
    $('review-budget-models').textContent = budgetData ? formatBytes(budgetData.models3dBytes ?? 0) : '—';
    $('review-budget-audio').textContent = budgetData ? formatBytes(budgetData.audioBytes ?? 0) : '—';
    $('review-budget-intro').textContent = budgetData?.measurement === 'measured'
      ? 'Measured from the cached package for this exact revision, variant, target, and fit setting.'
      : 'Estimated before final packaging; measured after this exact export is packaged.';
    $('review-budget-top').replaceChildren(...(budgetData?.topAssets ?? []).map(asset => {
      const item = reviewElement('li');
      item.append(reviewElement('strong', asset.id), reviewElement('span', formatBytes(asset.rawBytes ?? asset.bytes ?? 0) + (asset.unused ? ' · unused' : '')));
      return item;
    }));
    $('review-budget-unused').textContent = budgetData
      ? budgetData.unusedAssetCount ? `${budgetData.unusedAssetCount} unused asset${budgetData.unusedAssetCount === 1 ? '' : 's'} can be dropped by Auto-shrink.` : 'No unused assets detected.'
      : '';
    $('review-budget-error').textContent = budgetError ?? '';
  }

  async function refreshBudget(force = false) {
    const target = selectedExportTarget();
    if (!target || !metadata.expected) return;
    const revisionId = metadata.expected.revisionId;
    const fit = $('review-auto-fit').checked;
    const key = JSON.stringify([revisionId, target.id, activeVariantId, fit]);
    if (!force && key === budgetKey) return;
    const version = ++budgetRequestVersion;
    budgetKey = key;
    budgetData = undefined;
    budgetError = undefined;
    renderBudget();
    const query = new URLSearchParams({target: target.id, variant: activeVariantId, fit: String(fit), revision: revisionId});
    try {
      const result = await api('/budget?' + query);
      if (version !== budgetRequestVersion) return;
      budgetData = result;
      budgetError = undefined;
    } catch (error) {
      if (version !== budgetRequestVersion) return;
      budgetError = errorLabels[error.message] ?? error.message;
    }
    renderBudget();
  }

  $('review-auto-fit').onchange = () => {
    invalidateQaIfStale();
    void refreshBudget(true);
  };
  $('review-budget-refresh').onclick = () => { void refreshBudget(true); };

  function stopWinSoundPreview() {
    const running = previewAudio;
    previewAudio = undefined;
    if (running && running.state !== 'closed') void running.close().catch(() => {});
  }

  function updateWinSoundApply() {
    const choice = metadata.winCue?.choices.find(item => item.key === winSoundSelect.value);
    winSoundApply.disabled = !choice || choice.current || Boolean(candidateId);
  }

  function drawWinSoundControls() {
    winSoundPanel.hidden = !metadata.winCue;
    if (!metadata.winCue) return;
    const {choices} = metadata.winCue;
    const selected = winSoundSelect.value || choices.find(choice => choice.current)?.key || 'current';
    const options = choices.map(choice => {
      const option = reviewElement('option', choice.label + (choice.current ? ' (Current)' : ''));
      option.value = choice.key;
      return option;
    });
    if (!choices.some(choice => choice.current)) {
      const current = reviewElement('option', 'Current win sound');
      current.value = 'current';
      options.unshift(current);
    }
    winSoundSelect.replaceChildren(...options);
    if (options.some(option => option.value === selected)) winSoundSelect.value = selected;
    updateWinSoundApply();
  }

  winSoundSelect.onchange = () => {
    stopWinSoundPreview();
    winSoundStatus.textContent = '';
    updateWinSoundApply();
  };
  $('review-win-sound-preview').onclick = async () => {
    const cue = metadata.winCue;
    if (!cue) return;
    stopWinSoundPreview();
    const key = winSoundSelect.value;
    const current = key === 'current' || cue.choices.some(choice => choice.key === key && choice.current);
    const url = current ? prefix + '/win-cue?track=current' : '/api/catalog/win-cues/' + encodeURIComponent(key);
    let context;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      context = previewAudio = new AudioContext();
      const decode = async path => {
        const response = await fetch(path);
        if (!response.ok) throw Error('Could not load the sound.');
        return context.decodeAudioData(await response.arrayBuffer());
      };
      await context.resume();
      const [sound, music] = await Promise.all([
        decode(url),
        cue.musicVolume > 0 ? decode(prefix + '/win-cue?track=music') : undefined,
      ]);
      if (previewAudio !== context) return;
      const start = context.currentTime + .04, impact = start + (music ? .24 : 0);
      const gain = context.createGain();
      gain.gain.value = cue.volume;
      gain.connect(context.destination);
      const source = context.createBufferSource();
      source.buffer = sound;
      source.connect(gain);
      if (music) {
        const backing = context.createBufferSource();
        const mix = context.createGain();
        backing.buffer = music;
        backing.loop = true;
        mix.gain.setValueAtTime(cue.musicVolume, start);
        if (cue.duckMusic) mix.gain.setTargetAtTime(cue.musicVolume * .2, impact, .04);
        backing.connect(mix);
        mix.connect(context.destination);
        backing.start(start);
        backing.stop(impact + sound.duration);
      }
      source.onended = () => { if (previewAudio === context) stopWinSoundPreview(); };
      source.start(impact);
      winSoundStatus.textContent = music ? 'Preview with gameplay music' : 'Win sound preview';
    } catch {
      if (previewAudio === context) {
        stopWinSoundPreview();
        winSoundStatus.textContent = 'Could not preview the sound.';
      }
    }
  };
  winSoundApply.onclick = handle(async () => {
    if (candidateId) throw Error('Choose Use this version or Discard before editing the win sound.');
    stopWinSoundPreview();
    await api('/win-cue', {expected: metadata.expected, key: winSoundSelect.value});
    await updateMetadata();
    winSoundStatus.textContent = 'Win sound saved.';
  });

  function syncComparisonChoice() {
    const comparing = Boolean(candidateId) || variantCompare;
    $('review-before').dataset.selected = String(comparing && comparisonVersion === 'before');
    $('review-after').dataset.selected = String(comparing && comparisonVersion === 'after');
    $('review-replay-change').disabled = false;
    updateWinSoundApply();
    drawVariants();
  }

  function paintOutline() {
    const target = metadata.targets.find(item => item.id === targetMenu.value);
    before.outlines(attachment.hidden ? [] : target?.componentIds);
  }

  function drawQuickChips() {
    const row = $('review-quick-chips');
    const chips = [];
    if (metadata.targets.some(t => t.id === 'cta')) {
      chips.push({
        label: 'Edit install button',
        run: () => {
          selectMoment('end-card');
          toggleAttachment(true);
          targetMenu.value = 'cta';
          drawFields();
          $('review-fields').open = true;
          $('review-direct-text')?.focus();
        },
      });
    }
    if (metadata.targets.some(t => t.id === 'opening')) {
      chips.push({
        label: 'Adjust opening hint',
        run: () => {
          selectMoment('opening');
          toggleAttachment(true);
          targetMenu.value = 'opening';
          drawFields();
          $('review-fields').open = true;
          draftText.focus();
        },
      });
    }
    if (metadata.winCue || metadata.targets.some(t => t.id === 'ending')) {
      chips.push({
        label: 'Change win sound',
        run: () => {
          if (metadata.winCue) {
            winSoundPanel.open = true;
            winSoundSelect.focus();
            return;
          }
          selectMoment('end-card');
          toggleAttachment(true);
          targetMenu.value = 'ending';
          drawFields();
          $('review-fields').open = true;
          ($('review-win-cue-replacement') || draftText).focus();
        },
      });
    }
    chips.push({
      label: 'Quick Edit copy & colors',
      run: () => setSideTab('quick'),
    });
    row.replaceChildren(...chips.map(chip => {
      const btn = reviewElement('button', chip.label, 'tora-starter-chip');
      btn.type = 'button';
      btn.onclick = handle(chip.run);
      return btn;
    }));
  }

  function drawFields() {
    const target = metadata.targets.find(item => item.id === targetMenu.value);
    $('review-fields').hidden = !target?.fields.length;
    $('review-fields').open = Boolean(target?.fields.some(field => field.confirm || field.id === 'text'));
    $('review-field-options').replaceChildren(...(target?.fields ?? []).map(field => {
      const label = reviewElement('label', field.label);
      const input = reviewElement('input');
      input.type = 'checkbox';
      input.value = field.id;
      input.checked = !field.confirm;
      label.prepend(input);
      if (metadata.deterministicAuthoring && (field.id === 'text' && target.id === 'cta' ||
          ['hint-delay','reveal-duration','payoff-hold','feedback-duration'].includes(field.id))) {
        const direct = reviewElement('input');
        const timing = field.id !== 'text';
        if (timing) {
          direct.dataset.directTimingField = field.id;
          if (!$('review-direct-timing')) direct.id = 'review-direct-timing';
        } else {
          direct.id = 'review-direct-text';
        }
        direct.placeholder = String(field.value ?? '');
        direct.setAttribute('aria-label', timing ? 'New ' + field.label : 'New install button wording');
        if (timing) {
          direct.type = 'number';
          direct.min = field.min;
          direct.max = field.max;
          direct.step = '0.1';
        } else {
          direct.type = 'text';
          direct.maxLength = field.maxLength;
        }
        direct.oninput = () => {
          if (!direct.value) return;
          for (const fieldInput of $('review-field-options').querySelectorAll('input[type="checkbox"]'))
            fieldInput.checked = fieldInput === input;
          drawQueued();
        };
        const apply = reviewElement('button', 'Apply instant ($0)', 'review-direct-apply');
        apply.type = 'button';
        apply.onclick = handle(() => notePanel.requestSubmit());
        label.append(direct, apply);
      }
      if (field.id === 'win-cue' && metadata.deterministicAuthoring?.outcomeCueChoices.length) {
        const select = reviewElement('select');
        select.id = 'review-win-cue-replacement';
        select.setAttribute('aria-label', 'Explicit replacement win cue');
        const prompt = reviewElement('option', 'Pick a new CC0 win cue (moves old cue to loss)');
        prompt.value = '';
        select.append(prompt, ...metadata.deterministicAuthoring.outcomeCueChoices.map(choice => {
          const option = reviewElement('option', choice.label);
          option.value = choice.catalogId;
          return option;
        }));
        select.onchange = () => {
          if (!select.value) return;
          for (const fieldInput of $('review-field-options').querySelectorAll('input[type="checkbox"]'))
            fieldInput.checked = fieldInput === input;
          drawQueued();
        };
        label.append(select);
      }
      return label;
    }));
    paintOutline();
  }

  function setTargetOptions() {
    const activeId = targetMenu.value;
    const targets = metadata.targets.filter(item => item.moment === moment);
    const entireMoment = reviewElement('option', 'Whole moment');
    entireMoment.value = '';
    targetMenu.replaceChildren(entireMoment, ...targets.map(target => {
      const option = reviewElement('option', target.label);
      option.value = target.id;
      return option;
    }));
    targetMenu.value = targets.some(target => target.id === activeId) ? activeId : '';
    drawFields();
  }

  function selectMoment(next) {
    moment = next;
    before.seek(moment);
    if (candidateId || variantCompare) after.seek(moment);
    before.picker.dataset.active = (!attachment.hidden || activeSideTab === 'quick') ? 'true' : 'false';
    for (const button of $('review-moments').children)
      button.setAttribute('aria-pressed', String(button.dataset.moment === moment));
    setTargetOptions();
    if (candidateId) $('review-replay-change').hidden = !metadata.moments.some(item => item.id === moment);
  }

  function visibleMoment() {
    const variables = before.state().variables;
    if (moment) return moment;
    const rules = metadata.momentRules;
    if (rules) {
      const progress = Number(variables[rules.progressVariable] ?? 0);
      if (variables[rules.phaseVariable] === 'cta') return progress < rules.goal &&
        metadata.moments.some(item => item.id === 'timeout') ? 'timeout' : 'end-card';
      if (progress > 0 && metadata.moments.some(item => item.id === rules.progressMoment)) return rules.progressMoment;
    }
    return metadata.moments[0]?.id ?? 'live';
  }

  function toggleAttachment(open) {
    attachment.hidden = !open;
    $('review-note-toggle').setAttribute('aria-expanded', String(open));
    $('review-note-toggle').dataset.active = String(open);
    before.picker.dataset.active = open ? 'true' : 'false';
    if (open) {
      before.freeze();
      moment = visibleMoment();
      setTargetOptions();
    } else {
      targetMenu.value = '';
      drawFields();
    }
  }

  function renderRefStrip() {
    const strip = $('review-ref-strip');
    if (!attachedRefFrame) {
      strip.hidden = true;
      strip.replaceChildren();
      return;
    }
    strip.hidden = false;
    const chip = reviewElement('div', '', 'tora-attach-chip');
    const img = reviewElement('img');
    img.src = attachedRefFrame.previewUrl;
    img.alt = '';
    const info = reviewElement('div', '', 'tora-attach-info');
    info.append(reviewElement('strong', attachedRefFrame.name), reviewElement('span', 'Reference visual attached to next message'));
    const remove = reviewElement('button', '×', 'tora-attach-remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove reference photo');
    remove.onclick = () => {
      attachedRefFrame = null;
      renderRefStrip();
    };
    chip.append(img, info, remove);
    strip.replaceChildren(chip);
  }

  function activeVariant() {
    return metadata.variants?.variants.find(variant => variant.id === activeVariantId);
  }

  function clearVariantComparison() {
    if (!variantCompare) return;
    variantCompare = false;
    comparisonVersion = undefined;
    after.hide();
    $('review-previews').dataset.compare = 'false';
    $('review-before').querySelector('figcaption').hidden = true;
    $('review-after').querySelector('figcaption').textContent = 'After';
    syncComparisonChoice();
  }

  const RTL_LANG_RE = /^(ar|fa|he|iw|ps|sd|ug|ur|yi)(?:-|$)/i;
  let editingVariantId = null;
  let variantIdManuallyEdited = false;
  let variantLabelAutoFilled = false;
  let deleteConfirmVariantId = null;
  let deleteConfirmTimer = null;

  function resetVariantDeleteConfirm() {
    clearTimeout(deleteConfirmTimer);
    deleteConfirmTimer = null;
    deleteConfirmVariantId = null;
    const btn = $('review-variant-delete');
    if (btn) btn.textContent = 'Delete';
  }

  function slugifyVariantId(label) {
    const slug = String(label ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').replace(/-+$/, '').slice(0, 44);
    return slug.length >= 2 ? slug : '';
  }

  function friendlyLocalizableRole(kind, key) {
    const qeMatch = metadata.quickEdit?.texts?.find(item => item.id === key);
    if (qeMatch?.roleLabel) return qeMatch.roleLabel;
    if (kind === 'actionTexts') return 'In-game popup';
    if (kind === 'variables') return 'Dynamic text';
    const tail = String(key).split('.').slice(-2).join(' ').replace(/[-_]+/g, ' ');
    return tail ? tail[0].toUpperCase() + tail.slice(1) : 'Text';
  }

  function syncRtlBadge() {
    const code = $('review-variant-language').value.trim();
    const isRtl = RTL_LANG_RE.test(code);
    $('review-variant-rtl-badge').hidden = !isRtl;
    const select = $('review-variant-language-select');
    const hasOpt = [...select.options].some(opt => opt.value === code);
    select.value = hasOpt ? code : 'custom';
  }

  function renderTranslationTable(values) {
    const container = $('review-variant-translation-rows');
    const localizable = metadata.variants.localizable ?? {texts: {}, actionTexts: {}, variables: {}};
    const buckets = [
      {key: 'texts', textareaId: 'review-variant-texts', entries: Object.entries(localizable.texts ?? {})},
      {key: 'actionTexts', textareaId: 'review-variant-action-texts', entries: Object.entries(localizable.actionTexts ?? {})},
      {key: 'variables', textareaId: 'review-variant-variables', entries: Object.entries(localizable.variables ?? {})},
    ];
    const currentMaps = {
      texts: {...(localizable.texts ?? {}), ...(values?.texts ?? {})},
      actionTexts: {...(localizable.actionTexts ?? {}), ...(values?.actionTexts ?? {})},
      variables: {...(localizable.variables ?? {}), ...(values?.variables ?? {})},
    };
    const syncTextareas = () => {
      $('review-variant-texts').value = JSON.stringify(currentMaps.texts, null, 2);
      $('review-variant-action-texts').value = JSON.stringify(currentMaps.actionTexts, null, 2);
      $('review-variant-variables').value = JSON.stringify(currentMaps.variables, null, 2);
      const pairs = buckets.flatMap(bucket => bucket.entries.map(([k, orig]) => [String(orig), String(currentMaps[bucket.key][k] ?? '')]));
      const translated = pairs.filter(([orig, val]) => val.trim().length > 0 && val.trim() !== orig.trim()).length;
      const filled = pairs.filter(([, val]) => val.trim().length > 0).length;
      $('review-variant-loc-progress').textContent = pairs.length
        ? `${translated} / ${pairs.length} translated (${filled} filled)`
        : 'No visible text strings found to translate.';
    };

    const rows = [];
    for (const bucket of buckets) {
      for (const [recordId, original] of bucket.entries) {
        const row = reviewElement('div', '', 'tora-loc-row');
        const origWrap = reviewElement('div', '', 'tora-loc-orig');
        origWrap.append(
          reviewElement('span', friendlyLocalizableRole(bucket.key, recordId), 'tora-pill'),
          reviewElement('strong', String(original)),
        );
        const input = reviewElement('input');
        input.type = 'text';
        input.maxLength = 512;
        input.value = currentMaps[bucket.key][recordId] ?? original;
        input.placeholder = String(original);
        input.dataset.locBucket = bucket.key;
        input.dataset.locKey = recordId;
        input.setAttribute('aria-label', `Translation for ${original}`);
        if (RTL_LANG_RE.test($('review-variant-language').value.trim())) input.dir = 'rtl';
        input.oninput = () => {
          currentMaps[bucket.key][recordId] = input.value;
          syncTextareas();
        };
        row.append(origWrap, input);
        rows.push(row);
      }
    }
    container.replaceChildren(...(rows.length ? rows : [reviewElement('p', 'No localizable text strings in this project.', 'tora-export-hint')]));
    syncTextareas();
    const canAiTranslate = Boolean(connectionCtrl.getStatus()?.configured && connectionCtrl.getStatus()?.verified && !globalThis.toraHostedReview);
    const aiBtn = $('review-variant-ai-translate');
    aiBtn.disabled = !canAiTranslate || !rows.length;
    aiBtn.title = canAiTranslate ? 'Auto-fill translations using your connected AI model' : 'Connect an AI key in the header to enable 1-click AI translation';
  }

  function syncVariantDialogVisibility() {
    const preset = $('review-variant-preset').value;
    const locale = preset === 'locale';
    const hook = preset === 'shorter-hook' && !editingVariantId;
    $('review-variant-hook-wrap').hidden = !hook;
    $('review-variant-language-wrap').hidden = !locale;
    $('review-variant-localization-fields').hidden = !locale;
    $('review-variant-language').required = locale;
    if (locale) syncRtlBadge();
  }

  function openVariantDialog(existingVariant = null) {
    editingVariantId = existingVariant ? existingVariant.id : null;
    variantIdManuallyEdited = Boolean(existingVariant);
    variantLabelAutoFilled = false;
    $('review-variant-error').textContent = '';
    $('review-variant-form').reset();
    $('review-variant-dialog-title').textContent = existingVariant ? `Edit variant · ${existingVariant.label}` : 'Create a variant';
    $('review-variant-create').textContent = existingVariant ? 'Save changes' : 'Create & preview';
    $('review-variant-id').readOnly = Boolean(existingVariant);
    $('review-variant-preset').disabled = Boolean(existingVariant);
    if (existingVariant) {
      $('review-variant-id').value = existingVariant.id;
      $('review-variant-label').value = existingVariant.label;
      $('review-variant-preset').value = existingVariant.preset ?? 'custom';
      $('review-variant-language').value = existingVariant.language ?? '';
      const existingTexts = Object.fromEntries(Object.entries(existingVariant.texts ?? {}).map(([k, v]) => [k, typeof v?.text === 'string' ? v.text : '']));
      renderTranslationTable({
        texts: existingTexts,
        actionTexts: existingVariant.actionTexts ?? {},
        variables: existingVariant.variables ?? {},
      });
    } else {
      $('review-variant-language').value = '';
      renderTranslationTable(null);
    }
    syncVariantDialogVisibility();
    $('review-variant-dialog').showModal();
    ($('review-variant-label') || $('review-variant-id')).focus();
  }

  function drawVariants() {
    const variants = metadata.variants?.variants ?? [];
    const signature = JSON.stringify([variants, metadata.variants?.diagnostics, activeVariantId, candidateId, variantCompare]);
    if (signature === variantDrawSignature) return;
    variantDrawSignature = signature;
    const strip = $('review-variant-strip');
    const choices = [];
    const choice = (id, label) => {
      const button = reviewElement('button', label, 'review-variant-pill');
      button.type = 'button';
      button.id = 'review-variant-' + id;
      button.disabled = Boolean(candidateId);
      button.setAttribute('aria-pressed', String(activeVariantId === id));
      button.onclick = handle(() => selectVariant(id));
      return button;
    };
    if (variants.length) {
      choices.push(choice('base', 'Base'));
      for (const variant of variants) choices.push(choice(variant.id, variant.label));
    }
    const add = reviewElement('button', '+ Variant', 'review-variant-add');
    add.type = 'button';
    add.id = 'review-variant-add';
    add.disabled = Boolean(candidateId);
    add.setAttribute('aria-haspopup', 'dialog');
    add.onclick = () => openVariantDialog(null);
    choices.push(add);
    strip.replaceChildren(...choices);

    const variant = activeVariant();
    $('review-variant-delta').hidden = !variant;
    if (variant) {
      $('review-variant-delta-summary').textContent = `Changes · ${variant.label}${variant.language ? ' (' + variant.language + ')' : ''}`;
      const rows = variantTextDeltas(variant);
      const list = $('review-variant-delta-list');
      if (rows.length) {
        list.replaceChildren(...rows.map(row => {
          const item = reviewElement('div', '', 'review-variant-delta-row');
          item.append(reviewElement('span', row.kind, 'tora-pill'), reviewElement('code', row.id), reviewElement('p', row.text || '(no text override)'));
          if (row.detail) item.append(reviewElement('code', row.detail));
          return item;
        }));
      } else {
        list.replaceChildren(reviewElement('p', 'No text or action-text overrides. Other preset changes still apply in the preview.'));
      }
      const diagnostics = (metadata.variants?.diagnostics ?? []).filter(item => item.variantId === variant.id);
      $('review-variant-diagnostics').textContent = diagnostics.map(item => `${item.recordId ? item.recordId + ': ' : ''}${item.reason ?? item.code}`).join('\n');
      $('review-variant-edit').disabled = Boolean(candidateId);
      $('review-variant-compare').textContent = variantCompare ? 'Close comparison' : 'Compare vs Base';
      $('review-variant-compare').disabled = Boolean(candidateId);
      $('review-variant-reset').disabled = Boolean(candidateId);
      $('review-variant-delete').disabled = Boolean(candidateId);
    }
    updateExportButton();
  }

  const assetsByRevision = new Map();
  async function revisionAssets(revision) {
    if (assetsByRevision.has(revision)) return assetsByRevision.get(revision);
    const render = await api('/render?revision=' + encodeURIComponent(revision));
    assetsByRevision.set(revision, render.assets);
    while (assetsByRevision.size > 4) assetsByRevision.delete(assetsByRevision.keys().next().value);
    return render.assets;
  }

  async function projectData(revision) {
    const encoded = encodeURIComponent(revision);
    const [document, assets] = await Promise.all([api('?revision=' + encoded), revisionAssets(revision)]);
    return {project: document.project, assets};
  }

  async function previewData(revision, variantId) {
    if (variantId === 'base') return projectData(revision);
    const query = new URLSearchParams({variant: variantId, revision});
    const [materialized, assets] = await Promise.all([api('/variants?' + query), revisionAssets(revision)]);
    return {project: {...materialized.project, assets}, assets, variant: materialized.variant};
  }

  async function mountCurrent() {
    const revision = metadata.expected.revisionId;
    const variantId = activeVariantId;
    const variantHash = metadata.variants?.hash;
    const data = await previewData(revision, variantId);
    if (variantId !== activeVariantId || revision !== metadata.expected.revisionId) return;
    before.mount(data);
    displayedRevision = revision;
    displayedVariantId = variantId;
    displayedVariantHash = variantHash;
    if (moment && metadata.moments.some(item => item.id === moment)) selectMoment(moment);
    else before.playback();
  }

  async function selectVariant(id, {force = false} = {}) {
    if (candidateId) throw Error('Choose Use this version or Discard before switching variants.');
    if (!force && id === activeVariantId && !variantCompare) return;
    if (id !== 'base' && !metadata.variants.variants.some(variant => variant.id === id)) throw Error('That variant is no longer available.');
    const version = ++variantSwitchVersion;
    const revision = metadata.expected.revisionId;
    clearVariantComparison();
    resetVariantDeleteConfirm();
    activeVariantId = id;
    drawVariants();
    updateExportButton();
    quickEditCtrl.render();
    invalidateQaIfStale();
    $('review-variant-status').textContent = 'Loading ' + (activeVariant()?.label ?? 'Base') + '…';
    try {
      const data = await previewData(revision, id);
      if (version !== variantSwitchVersion || id !== activeVariantId || revision !== metadata.expected.revisionId) return;
      before.applyVariant(data);
      displayedRevision = revision;
      displayedVariantId = id;
      displayedVariantHash = metadata.variants?.hash;
      if (moment && metadata.moments.some(item => item.id === moment)) selectMoment(moment);
      else before.playback();
      $('review-variant-status').textContent = 'Previewing ' + (activeVariant()?.label ?? 'Base') + '.';
    } catch (error) {
      if (version === variantSwitchVersion) $('review-variant-status').textContent = '';
      throw error;
    }
  }

  async function compareActiveVariant() {
    if (candidateId) throw Error('Choose Use this version or Discard before comparing a variant.');
    if (variantCompare) {
      clearVariantComparison();
      await mountCurrent();
      drawVariants();
      return;
    }
    const variant = activeVariant();
    if (!variant) return;
    const version = ++variantSwitchVersion;
    const revision = metadata.expected.revisionId;
    $('review-variant-status').textContent = 'Loading Base comparison…';
    const [baseline, selected] = await Promise.all([projectData(revision), previewData(revision, variant.id)]);
    if (version !== variantSwitchVersion || variant.id !== activeVariantId || revision !== metadata.expected.revisionId) return;
    before.mount(baseline);
    after.show();
    after.mount(selected);
    displayedRevision = revision;
    displayedVariantId = 'base';
    displayedVariantHash = metadata.variants?.hash;
    variantCompare = true;
    comparisonVersion = undefined;
    toggleAttachment(false);
    $('review-previews').dataset.compare = 'true';
    $('review-before').querySelector('figcaption').textContent = 'Base';
    $('review-before').querySelector('figcaption').hidden = false;
    $('review-after').querySelector('figcaption').textContent = variant.label;
    const checkpoint = moment && metadata.moments.some(item => item.id === moment) ? moment : metadata.moments[0]?.id;
    if (checkpoint) selectMoment(checkpoint);
    else { before.playback(); after.playback(); }
    $('review-variant-status').textContent = '';
    syncComparisonChoice();
    drawVariants();
  }

  $('review-variant-edit').onclick = () => {
    const variant = activeVariant();
    if (variant) openVariantDialog(variant);
  };
  $('review-variant-delete').onclick = handle(async () => {
    const variant = activeVariant();
    if (!variant) return;
    if (deleteConfirmVariantId !== variant.id) {
      resetVariantDeleteConfirm();
      deleteConfirmVariantId = variant.id;
      $('review-variant-delete').textContent = 'Confirm delete?';
      deleteConfirmTimer = setTimeout(resetVariantDeleteConfirm, 4000);
      return;
    }
    resetVariantDeleteConfirm();
    const deleted = await api('/variants', {
      action: 'delete',
      variantId: variant.id,
      expectedVariantRevision: metadata.variants.revision,
    });
    metadata.variants = {...metadata.variants, ...deleted};
    variantDrawSignature = undefined;
    await selectVariant('base', {force: true});
    $('review-variant-status').textContent = `Deleted variant "${variant.label}".`;
  });
  $('review-variant-compare').onclick = handle(compareActiveVariant);
  $('review-variant-reset').onclick = handle(() => selectVariant('base'));
  $('review-variant-close').onclick = () => $('review-variant-dialog').close();
  $('review-variant-dialog').addEventListener('click', event => {
    if (event.target === $('review-variant-dialog')) $('review-variant-dialog').close();
  });
  $('review-variant-id').addEventListener('input', () => {
    variantIdManuallyEdited = Boolean($('review-variant-id').value.trim());
  });
  $('review-variant-label').addEventListener('input', () => {
    variantLabelAutoFilled = false;
    if (!variantIdManuallyEdited && !editingVariantId) {
      $('review-variant-id').value = slugifyVariantId($('review-variant-label').value);
    }
  });
  function applySelectedLanguageDefaults(selectEl) {
    const optLabel = selectEl.selectedOptions[0]?.textContent?.split(' · ')[0] ?? '';
    if (!editingVariantId && optLabel && (!$('review-variant-label').value.trim() || variantLabelAutoFilled)) {
      $('review-variant-label').value = optLabel.replace(/\s*\(RTL\)\s*/i, '').trim();
      variantLabelAutoFilled = true;
      if (!variantIdManuallyEdited) $('review-variant-id').value = slugifyVariantId($('review-variant-label').value);
    }
  }
  $('review-variant-language-select').onchange = event => {
    const code = event.target.value;
    if (code !== 'custom') {
      $('review-variant-language').value = code;
      applySelectedLanguageDefaults(event.target);
    } else {
      $('review-variant-language').focus();
    }
    syncRtlBadge();
    const isRtl = RTL_LANG_RE.test($('review-variant-language').value.trim());
    for (const input of $('review-variant-translation-rows').querySelectorAll('input[data-loc-key]')) {
      input.dir = isRtl ? 'rtl' : 'ltr';
    }
  };
  $('review-variant-language').addEventListener('input', () => {
    syncRtlBadge();
    const isRtl = RTL_LANG_RE.test($('review-variant-language').value.trim());
    for (const input of $('review-variant-translation-rows').querySelectorAll('input[data-loc-key]')) {
      input.dir = isRtl ? 'rtl' : 'ltr';
    }
  });
  $('review-variant-preset').onchange = () => {
    syncVariantDialogVisibility();
    if ($('review-variant-preset').value === 'locale') {
      const select = $('review-variant-language-select');
      if (!$('review-variant-language').value.trim()) {
        const picked = select.value;
        if (picked && picked !== 'custom') {
          $('review-variant-language').value = picked;
          applySelectedLanguageDefaults(select);
        }
      }
      syncRtlBadge();
      renderTranslationTable(null);
    }
  };
  $('review-variant-ai-translate').onclick = async () => {
    const btn = $('review-variant-ai-translate');
    const language = $('review-variant-language').value.trim();
    if (!language) {
      $('review-variant-error').textContent = 'Pick a language first before translating.';
      return;
    }
    $('review-variant-error').textContent = '';
    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = 'Translating…';
    try {
      const translated = await api('/variants/translate', {language, label: $('review-variant-label').value.trim()});
      renderTranslationTable({
        texts: translated.texts ?? {},
        actionTexts: translated.actionTexts ?? {},
        variables: translated.variables ?? {},
      });
      $('review-variant-loc-progress').textContent = `Translated with ${translated.model ?? 'AI'} — review & tweak any line below.`;
    } catch (error) {
      $('review-variant-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      btn.textContent = prevText;
      btn.disabled = false;
    }
  };
  $('review-variant-form').onsubmit = handle(async () => {
    const submit = $('review-variant-create');
    submit.disabled = true;
    $('review-variant-error').textContent = '';
    try {
      const preset = $('review-variant-preset').value, locale = preset === 'locale', readMap = id => {
        const value = JSON.parse($(id).value || '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some(entry => typeof entry !== 'string')) throw Error('Translation maps must contain string values.');
        return value;
      };
      const label = $('review-variant-label').value.trim();
      const id = $('review-variant-id').value.trim() || slugifyVariantId(label);
      if (!id) throw Error('Enter a valid short ID (lowercase letters, numbers, and hyphens).');
      const localization = locale ? {texts: readMap('review-variant-texts'), actionTexts: readMap('review-variant-action-texts'), variables: readMap('review-variant-variables')} : {};
      let result;
      if (editingVariantId) {
        const existing = metadata.variants.variants.find(item => item.id === editingVariantId);
        const lang = locale ? $('review-variant-language').value.trim() : existing?.language;
        const rtlDir = lang && RTL_LANG_RE.test(lang) ? 'rtl' : undefined;
        const updatedVariant = {
          ...(existing ?? {id, preset}),
          id: editingVariantId,
          label,
          ...(locale ? {
            preset: 'locale',
            language: lang,
            texts: Object.fromEntries(Object.entries(localization.texts).map(([k, text]) => [k, {text, ...(rtlDir ? {direction: rtlDir} : {})}])),
            actionTexts: localization.actionTexts,
            variables: localization.variables,
          } : {}),
        };
        result = await api('/variants', {
          action: 'upsert',
          variant: updatedVariant,
          expectedVariantRevision: metadata.variants.revision,
        });
      } else {
        const hookText = preset === 'shorter-hook' ? $('review-variant-hook-text').value.trim() : '';
        result = await api('/variants', {
          action: 'preset',
          id,
          label,
          preset,
          ...(hookText ? {text: hookText} : {}),
          ...(locale ? {language: $('review-variant-language').value.trim(), ...localization} : {}),
          expectedVariantRevision: metadata.variants.revision,
        });
      }
      metadata.variants = {...metadata.variants, ...result};
      variantDrawSignature = undefined;
      editingVariantId = null;
      $('review-variant-dialog').close();
      $('review-variant-form').reset();
      await selectVariant(result.variant.id, {force: true});
    } catch (error) {
      $('review-variant-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      submit.disabled = false;
    }
  });

  async function closeCandidate() {
    candidateId = undefined;
    comparisonVersion = undefined;
    after.hide();
    $('review-previews').dataset.compare = 'false';
    $('review-replay-change').hidden = true;
    $('review-before').querySelector('figcaption').textContent = 'Before';
    $('review-before').querySelector('figcaption').hidden = true;
    $('review-after').querySelector('figcaption').textContent = 'After';
    syncComparisonChoice();
    await mountCurrent();
    requestSignature = undefined;
  }

  let pendingComparison;
  async function compare(request) {
    if (candidateId === request.id) return;
    if (pendingComparison?.id === request.id) return pendingComparison.ready;
    const ready = mountComparison(request);
    pendingComparison = {id: request.id, ready};
    try {
      await ready;
    } finally {
      if (pendingComparison?.ready === ready) pendingComparison = undefined;
    }
  }

  async function mountComparison(request) {
    clearVariantComparison();
    const [baseline, candidate] = await Promise.all([
      displayedRevision === request.expected.revisionId && displayedVariantId === 'base' ? undefined : projectData(request.expected.revisionId),
      api('/review?candidate=' + encodeURIComponent(request.id)),
    ]);
    if (baseline) {
      before.mount(baseline);
      displayedRevision = request.expected.revisionId;
      displayedVariantId = 'base';
      displayedVariantHash = metadata.variants?.hash;
    }
    comparisonVersion = undefined;
    toggleAttachment(false);
    $('review-previews').dataset.compare = 'true';
    $('review-before').querySelector('figcaption').textContent = 'Before';
    $('review-before').querySelector('figcaption').hidden = false;
    $('review-after').querySelector('figcaption').textContent = 'After';
    after.show();
    after.mount(candidate);
    candidateId = request.id;
    const requestedMoment = request.notes?.find(note => note.target)?.moment ?? request.notes?.[0]?.moment ?? request.moment;
    const checkpoint = metadata.moments.some(item => item.id === requestedMoment)
      ? requestedMoment : metadata.moments[0]?.id;
    if (checkpoint) selectMoment(checkpoint);
    syncComparisonChoice();
    drawRequests();
  }

  const unresolved = ['waiting', 'claimed', 'needs-scope', 'needs-clarification', 'model-error', 'rejected', 'resolving', 'building'];
  const onCurrentVersion = request => request.expected.revisionId === metadata.expected.revisionId;
  const notesOf = request => request.notes ?? [request];

  function editSavedNotes(request) {
    if (draftText.value.trim() || queuedNotes.length) throw Error('Send or clear your current message before reusing a past one.');
    editingRequestId = request.id;
    const notes = notesOf(request);
    const draft = notes.at(-1);
    const supported = note => metadata.targets.some(target => target.id === note.target && target.moment === note.moment &&
      note.fields.every(id => target.fields.some(field => field.id === id)));
    const normalized = ({target, fields, moment, note, intent}) => ({
      target: target && supported({target, fields, moment}) ? target : null,
      fields: target && supported({target, fields, moment}) ? fields : [],
      moment: metadata.moments.some(item => item.id === moment) ? moment : 'live',
      note,
      ...(intent && metadata.deterministicAuthoring ? {intent} : {}),
    });
    queuedNotes = notes.slice(0, -1).map(normalized);
    draftExpected = metadata.expected;
    queuedExpected = queuedNotes.length ? metadata.expected : undefined;
    draftText.value = draft.note;
    resizeDraft();
    if (metadata.moments.some(item => item.id === draft.moment)) selectMoment(draft.moment);
    if (draft.target && supported(draft)) {
      toggleAttachment(true);
      targetMenu.value = draft.target;
      drawFields();
      for (const input of $('review-field-options').querySelectorAll('input')) input.checked = draft.fields.includes(input.value);
      if (draft.intent?.arguments?.replacementCatalogId && $('review-win-cue-replacement'))
        $('review-win-cue-replacement').value = draft.intent.arguments.replacementCatalogId;
    }
    drawRequests();
    drawQueued();
    $('review-queued').open = true;
    draftText.focus();
  }

  function needsConnection(request) {
    if (request?.receipt?.route === 'deterministic' || request?.intent || request?.notes?.some(note => note.intent)) return false;
    return !metadata.feedbackModel || ['E_MODEL_AUTH', 'E_MODEL_FORBIDDEN'].includes(request?.reason);
  }

  function composeChatTurn(request) {
    const turn = reviewElement('div', '', 'tora-chat-turn');
    const current = onCurrentVersion(request);
    const status = resolvingId === request.id ? 'resolving' : request.status;

    // 1. User message bubble
    const userBubble = reviewElement('div', '', 'tora-bubble tora-bubble-user');
    const userMeta = reviewElement('div', '', 'tora-bubble-meta');
    userMeta.append(reviewElement('strong', 'You'));
    const notes = notesOf(request);
    if (notes.length === 1 && notes[0].target) {
      userMeta.append(reviewElement('span', '🎯 ' + noteLabel(notes[0]), 'tora-pill'));
    }
    userBubble.append(userMeta);
    if (notes.length === 1) {
      userBubble.append(reviewElement('p', notes[0].note));
    } else {
      const list = reviewElement('ul', '', 'review-note-items');
      for (const note of notes) {
        const row = reviewElement('li');
        row.append(reviewElement('strong', noteLabel(note)), reviewElement('p', note.note));
        list.append(row);
      }
      userBubble.append(list);
    }
    turn.append(userBubble);

    // 2. Assistant response bubble
    const botBubble = reviewElement('div', '', 'tora-bubble tora-bubble-assistant');
    botBubble.dataset.status = status;
    const botMeta = reviewElement('div', '', 'tora-bubble-meta');
    botMeta.append(reviewElement('strong', 'Tora'));
    botMeta.append(reviewElement('span', !current && unresolved.includes(status) ? 'Earlier version' : (statusLabels[status] ?? status), 'tora-status-badge'));
    if (request.receipt?.route === 'deterministic') {
      botMeta.append(reviewElement('span', 'Instant · $0', 'review-route'));
    } else if (request.receipt?.route === 'interpretation') {
      const calls = request.receipt.providerCalls?.filter(call => call.phase === 'interpretation').length ?? 0;
      botMeta.append(reviewElement('span', `Interpreted · ${calls} call${calls === 1 ? '' : 's'}`, 'review-route'));
    } else if (['general-agent', 'agent'].includes(request.receipt?.route)) {
      const modelLabel = metadata.connection?.modelLabel || 'Agent';
      botMeta.append(reviewElement('span', modelLabel, 'review-route'));
    }
    botBubble.append(botMeta);

    if (status === 'resolving' || status === 'building') {
      botBubble.append(reviewElement('p', 'Applying your edit, packaging the playable, and running Creative QA…', 'tora-working-copy'));
    }
    if (request.candidate) {
      botBubble.append(reviewElement('p', request.candidate.summary));
    }

    const evidence = request.candidate?.evidence?.filter(item => !request.candidate.summary.includes(item)) ?? [];
    if (evidence.length) {
      const details = reviewElement('details', '', 'tora-diff-details');
      details.append(reviewElement('summary', `Changed records (${evidence.length})`));
      const list = reviewElement('ul');
      for (const item of evidence) list.append(reviewElement('li', item));
      details.append(list);
      botBubble.append(details);
    }

    if (current && status === 'needs-clarification') {
      const form = reviewElement('form', '', 'tora-clarify-form');
      form.append(reviewElement('p', request.question));
      const row = reviewElement('div', '', 'tora-clarify-row');
      const input = reviewElement('input');
      input.type = 'text';
      input.required = true;
      input.maxLength = 2000;
      input.placeholder = 'Reply to Tora…';
      const submit = reviewElement('button', 'Reply ↑', 'review-primary');
      row.append(input, submit);
      form.append(row);
      form.onsubmit = event => {
        event.preventDefault();
        if (input.value.trim()) resolveRequest(request.id, input.value.trim());
      };
      botBubble.append(form);
    }

    if (current && request.reason && status !== 'resolving') {
      const message = errorLabels[request.reason] ?? request.reason;
      const retry = request.retryAt > Date.now() ? ' Available after ' + new Date(request.retryAt).toLocaleTimeString() + '.' : '';
      botBubble.append(reviewElement('p', message + retry));
    }

    const controls = reviewElement('div', '', 'review-actions');
    const action = (label, callback, primary = false, parent = controls) => {
      const button = reviewElement('button', label, primary ? 'review-primary' : '');
      button.type = 'button';
      button.onclick = handle(callback);
      parent.append(button);
      return button;
    };

    if (status === 'candidate' && current) {
      const seenLabels = new Set();
      for (const note of notes) {
        if (!metadata.moments.some(item => item.id === note.moment)) continue;
        const label = noteLabel(note);
        if (seenLabels.has(label)) continue;
        seenLabels.add(label);
        if (notes.length > 1 || candidateId !== request.id) {
          action('Compare ' + label, async () => { await compare(request); selectMoment(note.moment); });
        }
      }
      if (!seenLabels.size && candidateId !== request.id) {
        action('Compare preview', async () => { await compare(request); });
      }
      for (const [checkpoint, label] of [['end-card', 'Replay win'], ['timeout', 'Replay loss']]) {
        if (!request.candidate.audioMoments?.includes(checkpoint) || !metadata.moments.some(item => item.id === checkpoint)) continue;
        const replay = reviewElement('button', label);
        replay.type = 'button';
        replay.onclick = event => {
          if (candidateId !== request.id || !event.isTrusted) return;
          try {
            comparisonVersion = 'after';
            selectMoment(checkpoint);
            syncComparisonChoice();
            after.seek(checkpoint, {motion: true, trustedEvent: event});
          } catch (error) { showError(error); }
        };
        controls.append(replay);
      }
      action('Use this version', async () => {
        await api('/review', {action: 'promote', requestId: request.id});
        metadata = await api('/review');
        await closeCandidate();
        await updateMetadata(false);
        feedbackStatus.textContent = 'Version applied.';
      }, true);
      action('Discard', async () => {
        await api('/review', {action: 'discard', requestId: request.id});
        metadata = await api('/review');
        if (candidateId === request.id) await closeCandidate();
        await updateMetadata(false);
      });
    } else if (status === 'resolving' && request.canResume && !resolvingId) {
      action('Resume', () => resolveRequest(request.id), true);
    } else if (unresolved.includes(status) && !['resolving', 'building'].includes(status)) {
      if (current && needsConnection(request)) {
        const connectBtn = reviewElement('button', 'Connect verified API', 'review-primary');
        connectBtn.type = 'button';
        connectBtn.onclick = () => {
          pendingRetryRequestId = request.id;
          connectionCtrl.open();
        };
        controls.append(connectBtn);
      } else if (current && status !== 'needs-clarification' && metadata.feedbackModel
          && (!request.retryAt || request.retryAt <= Date.now()) && request.reason !== 'E_REVIEW_AGENT_LIMIT') {
        action(status === 'waiting' || status === 'claimed' ? 'Run with AI' : 'Try again', () => resolveRequest(request.id), true);
      }
      action(current ? 'Edit in chat' : 'Reuse', () => editSavedNotes(request));
      if (current && ['waiting', 'claimed', 'rejected'].includes(status)) {
        const manual = reviewElement('details', '', 'review-manual');
        manual.append(reviewElement('summary', 'Use MCP agent ($0)'));
        const instruction = reviewElement('input');
        instruction.setAttribute('aria-label', 'Agent instruction');
        instruction.readOnly = true;
        instruction.value = 'Open Tora review request ' + request.id + ' for project ' + projectId + ' and prepare the requested revision.';
        action('Copy MCP instruction', () => copyInstruction(instruction, feedbackStatus), false, manual);
        manual.append(instruction);
        controls.append(manual);
      }
    } else if (status === 'discarded') {
      action('Reuse', () => editSavedNotes(request));
    }

    if (controls.childElementCount) botBubble.append(controls);
    turn.append(botBubble);
    return turn;
  }

  function drawRequests() {
    const chronological = metadata.requests.filter(request => request.status !== 'superseded');
    const activeCandidate = [...chronological].reverse().find(request => onCurrentVersion(request) && request.status === 'candidate');
    const activeResolving = [...chronological].reverse().find(request => onCurrentVersion(request) && (resolvingId === request.id || ['resolving', 'building'].includes(request.status)));
    $('review-candidate-banner').hidden = !activeCandidate;

    const signature = JSON.stringify([chronological, metadata.expected.revisionId, metadata.feedbackModel, resolvingId, candidateId,
      chronological.map(request => !request.retryAt || request.retryAt <= Date.now())]);
    if (signature === requestSignature) return;
    requestSignature = signature;

    const historyItems = chronological.filter(item => item !== activeCandidate && item !== activeResolving);
    const activeItems = [activeResolving, activeCandidate].filter(Boolean);
    $('review-requests').replaceChildren(...historyItems.map(request => composeChatTurn(request)));
    $('review-active').replaceChildren(...activeItems.map(request => composeChatTurn(request)));
    scrollThread();
  }

  const isHosted = Boolean(globalThis.toraHostedReview);
  let activeSideTab = 'chat';
  let safeAreasVisible = false;

  const quickEditCtrl = createQuickEditPanel({
    container: $('review-quick-edit-pane'),
    projectId,
    api,
    getMetadata: () => metadata,
    getAssetDataUrl: assetId => {
      const list = assetsByRevision.get(displayedRevision);
      const match = Array.isArray(list) ? list.find(item => item.id === assetId) : null;
      return match?.data ? `data:${match.mime};base64,${match.data}` : '';
    },
    isCandidateActive: () => Boolean(candidateId),
    getActiveVariantLabel: () => activeVariant()?.label ?? '',
    onUpdated: async () => {
      await updateMetadata(true, false);
      await refreshBudget(true);
    },
    onSelectMoment: nextMoment => {
      if (metadata.moments.some(item => item.id === nextMoment)) selectMoment(nextMoment);
    },
    onHighlight: ids => {
      before.outlines(ids ?? []);
    },
    onStatus: msg => { feedbackStatus.textContent = msg; },
    onError: err => {
      if (!err) $('review-error').textContent = '';
      else showError(typeof err === 'string' ? Error(err) : err);
    },
    prepareImageFile,
    prepareAudioFile,
    formatBytes,
    reviewElement,
    isHosted,
  });

  function setSideTab(tab) {
    activeSideTab = tab === 'quick' ? 'quick' : 'chat';
    const isQuick = activeSideTab === 'quick';
    $('review-tab-chat').setAttribute('aria-selected', String(!isQuick));
    $('review-tab-quick').setAttribute('aria-selected', String(isQuick));
    $('review-chat-pane').hidden = isQuick;
    $('review-quick-edit-pane').hidden = !isQuick;
    $('review-note-toggle').hidden = isQuick || !metadata.targets.length;
    if (isQuick) {
      toggleAttachment(false);
      quickEditCtrl.render();
      before.picker.dataset.active = before.isPlaying() ? 'false' : 'true';
    } else {
      before.outlines([]);
      before.picker.dataset.active = attachment.hidden ? 'false' : 'true';
    }
  }

  $('review-tab-chat').onclick = () => setSideTab('chat');
  $('review-tab-quick').onclick = () => setSideTab('quick');

  async function updateMetadata(fetchLatest = true, automaticCompare = false) {
    if (fetchLatest) metadata = await api('/review');
    metadata.variants ??= {format: 'tora-variants-1', revision: 0, variants: []};
    if (activeVariantId !== 'base' && !metadata.variants.variants.some(variant => variant.id === activeVariantId)) {
      activeVariantId = 'base';
      variantSwitchVersion++;
      clearVariantComparison();
    }
    const variantContextChanged = displayedVariantHash !== metadata.variants.hash;
    if (variantCompare && (displayedRevision !== metadata.expected.revisionId || variantContextChanged)) clearVariantComparison();
    $('review-title').textContent = metadata.name;
    $('review-model-choice').hidden = !metadata.paidFeedbackModel;
    updateRouteHint();
    const staleNote = draftExpected && draftExpected.revisionId !== metadata.expected.revisionId;
    if (staleNote) feedbackStatus.textContent = 'The playable changed. Press play to sync the preview.';
    const activeCandidate = metadata.requests.find(request => request.id === candidateId);
    if (candidateId && (activeCandidate?.status !== 'candidate' || !onCurrentVersion(activeCandidate))) {
      toggleAttachment(false);
      await closeCandidate();
      feedbackStatus.textContent = 'Reopened the latest playable version.';
    }
    drawQueued();
    drawQuickChips();
    drawWinSoundControls();
    $('review-undo').hidden = !metadata.canUndo;
    $('review-redo').hidden = !metadata.canRedo;
    drawVariants();
    updateExportButton();
    quickEditCtrl.render();
    invalidateQaIfStale();
    const isDraftStore = url => !url || url === 'https://play.google.com/store/apps/details?id=com.playablelab.draft' || /id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(url);
    if (document.activeElement !== $('review-store-url')) $('review-store-url').value = isDraftStore(metadata.storeUrl) ? '' : (metadata.storeUrl ?? '');
    if (!candidateId && !variantCompare && !staleNote && (displayedRevision !== metadata.expected.revisionId || displayedVariantId !== activeVariantId || variantContextChanged)) await mountCurrent();
    drawRequests();
    const candidate = metadata.requests.findLast(request => request.status === 'candidate' && onCurrentVersion(request));
    if (automaticCompare && candidate && !candidateId && !draftText.value.trim() && !queuedNotes.length) await compare(candidate);
  }

  for (const item of metadata.moments) {
    const button = reviewElement('button', item.label);
    button.type = 'button';
    button.dataset.moment = item.id;
    button.disabled = true;
    button.setAttribute('aria-pressed', 'false');
    button.onclick = handle(() => selectMoment(item.id));
    $('review-moments').append(button);
  }
  $('review-replay-change').onclick = handle(() => {
    const version = comparisonVersion ?? 'after';
    comparisonVersion = version;
    syncComparisonChoice();
    before.seek(moment);
    after.seek(moment);
    (version === 'after' ? after : before).seek(moment, {motion: true});
  });

  async function toggleVersionPlay(version, restart = false) {
    const target = version === 'after' ? after : before;
    const other = version === 'after' ? before : after;
    if (!restart && target.isPlaying()) {
      target.freeze();
      if (version === 'before' && activeSideTab === 'quick') before.picker.dataset.active = 'true';
      return;
    }
    if (candidateId || variantCompare) {
      comparisonVersion = version;
      other.freeze();
      syncComparisonChoice();
    }
    if (draftText.value.trim()) draftExpected = metadata.expected;
    drawQueued();
    toggleAttachment(false);
    moment = undefined;
    for (const button of $('review-moments').children) button.setAttribute('aria-pressed', 'false');
    if (version === 'before' && !candidateId && displayedRevision !== metadata.expected.revisionId) {
      await mountCurrent();
    } else if (restart) {
      target.playback();
    } else {
      target.resume();
    }
    if (version === 'before') before.picker.dataset.active = 'false';
    feedbackStatus.textContent = '';
  }

  $('review-before-toggle').onclick = handle(() => toggleVersionPlay('before', false));
  $('review-before-restart').onclick = handle(() => toggleVersionPlay('before', true));
  $('review-after-toggle').onclick = handle(() => toggleVersionPlay('after', false));
  $('review-after-restart').onclick = handle(() => toggleVersionPlay('after', true));
  const deviceSelect = $('review-device');
  function applyDevicePreset(deviceId) {
    const isLand = deviceId === 'landscape-phone';
    orientation.value = isLand ? 'landscape' : 'portrait';
    deviceSelect.value = deviceId;
    $('review-previews').dataset.orientation = orientation.value;
    before.orient();
    after.orient();
    before.setDevice(deviceId);
    after.setDevice(deviceId);
    before.freeze();
    if (candidateId || variantCompare) after.freeze();
    if (moment && metadata.moments.some(item => item.id === moment)) selectMoment(moment);
  }

  deviceSelect.onchange = handle(() => applyDevicePreset(deviceSelect.value));
  orientation.onchange = handle(() => {
    const nextDevice = orientation.value === 'landscape'
      ? 'landscape-phone'
      : (deviceSelect.value === 'landscape-phone' ? 'modern-phone' : deviceSelect.value);
    applyDevicePreset(nextDevice);
  });
  $('review-safe-areas').onclick = () => {
    safeAreasVisible = !safeAreasVisible;
    $('review-safe-areas').setAttribute('aria-pressed', String(safeAreasVisible));
    before.setSafeAreas(safeAreasVisible);
    after.setSafeAreas(safeAreasVisible);
  };

  $('review-note-toggle').onclick = handle(() => toggleAttachment(attachment.hidden));
  $('review-clear-target').onclick = handle(() => toggleAttachment(false));
  targetMenu.onchange = drawFields;

  $('rev-menu-target').onclick = () => {
    popover.close();
    toggleAttachment(true);
    targetMenu.focus();
  };
  $('rev-menu-asset').onclick = () => {
    popover.close();
    $('review-asset-picker').click();
  };
  $('rev-menu-ref').onclick = () => {
    popover.close();
    $('review-ref-picker').click();
  };
  $('rev-menu-queue').onclick = handle(() => {
    popover.close();
    if (!draftText.value.trim()) throw Error('Write a message first, then click Queue to add another note to the same turn.');
    queuedExpected ??= draftExpected ?? metadata.expected;
    queuedNotes.push(readDraft());
    draftExpected = undefined;
    draftText.value = '';
    resizeDraft();
    toggleAttachment(false);
    drawQueued();
    $('review-queued').open = true;
    draftText.focus();
  });

  $('review-asset-picker').onchange = handle(async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (candidateId) throw Error('Apply or discard the active candidate before uploading a new asset.');
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    feedbackStatus.textContent = `Preparing ${file.name}…`;
    const prepared = ['wav', 'mp3', 'ogg', 'm4a', 'aac'].includes(ext)
      ? await prepareAudioFile(file)
      : await prepareImageFile(file, {asReference: false});
    const baseId = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z]+/, 'asset-').slice(0, 60);
    const assetId = `${baseId || 'asset'}-${Date.now().toString(36).slice(-4)}`;
    feedbackStatus.textContent = `Uploading ${prepared.name}…`;
    const uploaded = await api('/assets', {
      expected: metadata.expected,
      asset: {
        id: assetId,
        mime: prepared.mime,
        data: prepared.data,
        rights: 'Creator uploaded directly in Tora Studio chat and confirmed commercial rights.',
      },
    });
    feedbackStatus.textContent = '';
    const log = reviewElement('div', '', 'tora-bubble tora-bubble-assistant');
    const meta = reviewElement('div', '', 'tora-bubble-meta'), receipt = uploaded.asset.optimization;
    meta.append(reviewElement('strong', 'Tora'), reviewElement('span', 'Asset added', 'tora-status-badge'));
    const savings = receipt ? ` · ${receipt.mode}-optimized from ${formatBytes(receipt.originalBytes)} (${receipt.savedPercent >= 0 ? '-' : '+'}${Math.abs(receipt.savedPercent)}%)` : '';
    log.append(meta, reviewElement('p', `Added "${prepared.name}" (${formatBytes(uploaded.asset.bytes)}${savings}) as asset "${assetId}". Tell me in chat where you'd like to use it!`));
    if (receipt && receipt.originalBytes <= 700000 && receipt.originalHash !== uploaded.asset.hash) {
      const lossless = reviewElement('button', 'Use lossless', 'review-button'); lossless.type = 'button';
      lossless.onclick = handle(async () => {
        lossless.disabled = true;
        try {
          const restored = await api('/assets', {expected: metadata.expected, asset: {id: assetId, mime: receipt.originalMime, sourceHash: receipt.originalHash, optimize: 'lossless', rights: uploaded.asset.rights}});
          log.append(reviewElement('p', `Lossless delivery restored (${formatBytes(restored.asset.bytes)}).`));
          await updateMetadata();
        } catch (error) {
          lossless.disabled = false;
          throw error;
        }
      });
      log.append(lossless);
    }
    $('review-local-log').append(log);
    await updateMetadata();
    scrollThread();
  });

  $('review-ref-picker').onchange = handle(async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (file.type.startsWith('video/') || ['mp4', 'webm', 'mov'].includes(ext)) {
      feedbackStatus.textContent = `Grabbing visual keyframe from ${file.name}…`;
      const extracted = await extractVideoKeyframes(file, {frameCount: 1});
      attachedRefFrame = extracted.frames[0];
    } else {
      feedbackStatus.textContent = `Preparing reference photo ${file.name}…`;
      attachedRefFrame = await prepareImageFile(file, {asReference: true});
    }
    feedbackStatus.textContent = '';
    renderRefStrip();
    draftText.focus();
  });

  before.picker.onclick = event => {
    const hit = before.pick(event);
    if (activeSideTab === 'quick') {
      if (quickEditCtrl.focusFromHit(hit)) {
        before.outlines(hit.slice(0, 1));
      }
      return;
    }
    const cell = metadata.module === 'harvest-restore' && moment === 'opening' && hit.map(id => /^harvest\.tile\.(\d+)\.(\d+)$/.exec(id)).find(Boolean);
    const cropGroup = cell && before.state().match.boards['harvest.board']?.groups[Number(cell[1]) * 5 + Number(cell[2])];
    const target = metadata.targets.find(item => item.moment === moment && (item.cropGroup
      ? item.cropGroup === cropGroup
      : item.componentIds.some(id => hit.includes(id))));
    targetMenu.value = target?.id ?? '';
    drawFields();
  };
  new ResizeObserver(paintOutline).observe(before.picker);

  function noteLabel(note) {
    return metadata.targets.find(item => item.id === note.target)?.label
      ?? metadata.moments.find(item => item.id === note.moment)?.label
      ?? 'Whole playable';
  }

  function drawQueued() {
    const stale = [queuedExpected, draftExpected].some(expected => expected && expected.revisionId !== metadata.expected.revisionId);
    const hasText = Boolean(draftText.value.trim());
    const hasDirect = !attachment.hidden && Boolean(
      $('review-direct-text')?.value ||
      [...$('review-field-options').querySelectorAll('input[data-direct-timing-field]')].some(input => input.value) ||
      $('review-win-cue-replacement')?.value);
    const unavailable = Boolean(candidateId);
    $('review-note-toggle').hidden = activeSideTab === 'quick' || !metadata.targets.length;
    $('review-note-toggle').disabled = unavailable;
    draftText.disabled = unavailable;
    $('review-queued').hidden = queuedNotes.length === 0;
    $('review-queued-label').textContent = queuedNotes.length + (queuedNotes.length === 1 ? ' note queued' : ' notes queued');
    $('review-submit').disabled = stale || unavailable || (!hasText && !hasDirect && !queuedNotes.length);
    const signature = JSON.stringify([stale, queuedNotes.map(note => [note.target, note.moment, note.note, note.intent])]);
    if (signature === queuedSignature) return;
    queuedSignature = signature;
    const items = queuedNotes.map((note, index) => {
      const item = reviewElement('li');
      item.append(reviewElement('strong', noteLabel(note)), reviewElement('p', note.note));
      const remove = reviewElement('button', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove note ' + (index + 1));
      remove.onclick = handle(() => {
        queuedNotes.splice(index, 1);
        if (!queuedNotes.length) queuedExpected = undefined;
        drawQueued();
      });
      item.append(remove);
      return item;
    });
    if (queuedNotes.length && stale) items.push(reviewElement('li', 'Remove these notes to revise the current version.'));
    $('review-queued-notes').replaceChildren(...items);
  }

  function readDraft() {
    const text = draftText.value.trim();
    const target = attachment.hidden ? null : targetMenu.value || null;
    const fields = target ? [...$('review-field-options').querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value) : [];
    if (target && !fields.length) throw Error('Choose at least one allowed field for the selected part.');
    const frame = attachedRefFrame?.data && attachedRefFrame.data.length < 250000
      ? attachedRefFrame.data
      : before.capture();
    const replacementCatalogId = target === 'ending' && fields.includes('win-cue')
      ? $('review-win-cue-replacement')?.value : '';
    const directText = target === 'cta' && fields.includes('text') ? $('review-direct-text')?.value : '';
    const timingField = fields.find(field => ['hint-delay', 'reveal-duration', 'payoff-hold', 'feedback-duration'].includes(field));
    const timingInput = timingField && $('review-field-options').querySelector(`input[data-direct-timing-field="${timingField}"]`);
    const directSeconds = timingInput ? timingInput.valueAsNumber : undefined;
    if ((replacementCatalogId || directText || Number.isFinite(directSeconds)) && fields.length !== 1)
      throw Error('Send an instant edit with only its selected field checked.');
    let intent;
    let note = text;
    if (replacementCatalogId) {
      intent = {
        format: 'tora-authoring-intent-1', noteId: '1', action: 'transferOutcomeCue', targetRole: 'outcomeCues',
        arguments: {sourceOutcome: 'win', destinationOutcome: 'loss', replacementCatalogId},
        constraints: {replacementMustBeNew: true, preserveOrdinaryCues: true}, requiredChecks: ['win-audio', 'loss-audio'],
      };
      note ||= 'Move the current win cue to loss and use the selected new win cue.';
    } else if (directText) {
      if (directText.trim() !== directText) throw Error('Remove leading or trailing spaces in the button wording.');
      intent = {
        format: 'tora-authoring-intent-1', noteId: '1', action: 'replaceText', targetRole: 'primaryCta',
        arguments: {text: directText}, constraints: {literal: true}, requiredChecks: ['package', 'diff-1'],
      };
      note ||= `Change the selected CTA to "${directText}"`;
    } else if (Number.isFinite(directSeconds)) {
      intent = {
        format: 'tora-authoring-intent-1', noteId: '1', action: 'setTiming', targetRole: 'reviewTiming',
        arguments: {field: timingField, seconds: directSeconds}, constraints: {absolute: true}, requiredChecks: ['package', 'diff-1'],
      };
      note ||= `Set the selected timing to ${directSeconds} seconds.`;
    }
    return {target, fields, moment: moment ?? visibleMoment(), note, ...(frame && frame.length < 250000 ? {frame} : {}), ...(intent ? {intent} : {})};
  }

  draftText.oninput = () => {
    if (draftText.value.trim()) draftExpected ??= metadata.expected;
    else draftExpected = undefined;
    drawQueued();
  };

  function resolveRequest(requestId, answer) {
    if (resolvingId) return;
    resolvingId = requestId;
    drawRequests();
    void api('/review', answer ? {action: 'answer', requestId, answer} : {action: 'resolve', requestId}).then(() =>
      handle(async () => {
        resolvingId = undefined;
        await updateMetadata(true, true);
      }, false)(),
    error => handle(async () => {
      resolvingId = undefined;
      await updateMetadata();
      throw error;
    }, false)());
  }

  notePanel.onsubmit = handle(async () => {
    const hasDirect = !attachment.hidden && Boolean(
      $('review-direct-text')?.value ||
      [...$('review-field-options').querySelectorAll('input[data-direct-timing-field]')].some(input => input.value) ||
      $('review-win-cue-replacement')?.value);
    if (!queuedNotes.length && !draftText.value.trim() && !hasDirect) return;
    const expected = queuedExpected ?? draftExpected ?? metadata.expected;
    if (expected.revisionId !== metadata.expected.revisionId ||
      (draftExpected && draftExpected.revisionId !== metadata.expected.revisionId)) throw Error(errorLabels.E_REVIEW_STALE);
    const notes = draftText.value.trim() || hasDirect ? [...queuedNotes, readDraft()] : queuedNotes;
    if (notes.length !== 1 && notes.some(note => note.intent)) throw Error('Send each instant edit on its own.');
    const paid = Boolean(metadata.paidFeedbackModel) && $('review-model').value === 'paid';
    const replaced = metadata.requests.find(request => request.id === editingRequestId && onCurrentVersion(request) && unresolved.includes(request.status));
    const input = {action: 'request', expected, notes, ...(paid ? {paid} : {}), ...(replaced ? {replacesRequestId: replaced.id} : {})};
    const fingerprint = JSON.stringify({...input, notes: notes.map(({target, fields, moment, note, intent}) => ({target, fields, moment, note, intent}))});
    if (new Blob([JSON.stringify(input)]).size > 1048400) throw Error('These notes are too large together. Remove one and retry.');
    if (pendingRequest?.fingerprint !== fingerprint) pendingRequest = {fingerprint, input, id: crypto.randomUUID()};
    $('review-submit').disabled = true;
    $('review-submit').textContent = 'Working…';
    let result;
    try {
      result = await api('/review', {...pendingRequest.input, requestId: pendingRequest.id});
    } finally {
      $('review-submit').textContent = 'Send ↑';
      drawQueued();
    }
    pendingRequest = undefined;
    $('review-model').value = 'free';
    draftText.value = '';
    resizeDraft();
    draftExpected = undefined;
    queuedNotes = [];
    queuedExpected = undefined;
    editingRequestId = undefined;
    attachedRefFrame = null;
    renderRefStrip();
    toggleAttachment(false);
    await updateMetadata(true, true);
    if (result?.status === 'waiting' && needsConnection(result)) {
      pendingRetryRequestId = result.id;
    }
  });

  function updateMatrixStart() {
    const variants = [...$('review-matrix-variants').querySelectorAll('input:checked')].length;
    const targets = [...$('review-matrix-targets').querySelectorAll('input:checked')].length;
    $('review-matrix-start').disabled = !variants || !targets;
  }

  function renderMatrixChoices() {
    $('review-matrix-variants').replaceChildren(...metadata.variants.variants.map(variant => {
      const label = reviewElement('label');
      const input = reviewElement('input');
      input.type = 'checkbox';
      input.value = variant.id;
      input.checked = true;
      input.onchange = updateMatrixStart;
      label.append(input, reviewElement('span', variant.label));
      return label;
    }));
    $('review-matrix-targets').replaceChildren(...exportTargets.map(target => {
      const label = reviewElement('label');
      const input = reviewElement('input');
      input.type = 'checkbox';
      input.value = target.id;
      input.checked = target.id === selectedExportTarget().id;
      input.onchange = updateMatrixStart;
      label.append(input, reviewElement('span', target.label));
      return label;
    }));
    $('review-matrix-fit').textContent = $('review-auto-fit').checked ? 'Auto-shrink is on for every export in this matrix.' : 'Auto-shrink is off. Over-budget entries may fail independently.';
    $('review-matrix-error').textContent = '';
    updateMatrixStart();
  }

  function drawMatrixJob() {
    const panel = $('review-matrix-job');
    if (!matrixJob) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    panel.hidden = false;
    const failures = matrixJob.failures ?? [];
    const exports = matrixJob.exports ?? [];
    const terminal = new Set((matrixJob.progress ?? []).filter(item => ['passed', 'failed'].includes(item.status)).map(item => `${item.variantId}:${item.target}`));
    const heading = reviewElement('div', '', 'tora-matrix-heading');
    const status = matrixPollError ? 'Polling paused' : matrixJob.status === 'RUNNING' ? 'Running' : failures.length || matrixJob.status === 'FAILED' ? 'Needs attention' : 'Exported';
    heading.append(reviewElement('strong', 'Matrix export'), reviewElement('span', status, 'tora-status-badge'));
    const nodes = [heading];
    if (matrixRevisionId) nodes.push(reviewElement('p', `Snapshot saved (${matrixRevisionId.slice(0, 8)}…) · you can keep editing while exports finish.`, 'tora-export-hint'));
    if (matrixJob.status === 'RUNNING') {
      const progress = reviewElement('progress');
      progress.max = Math.max(1, matrixExpected);
      progress.value = Math.min(terminal.size, matrixExpected);
      progress.setAttribute('aria-label', `Matrix export progress: ${terminal.size} of ${matrixExpected} complete`);
      nodes.push(progress, reviewElement('p', `${terminal.size} of ${matrixExpected} combinations finished. You can keep working.`, 'tora-export-hint'));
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
    if (matrixJob.error) nodes.push(reviewElement('p', errorLabels[matrixJob.error] ?? matrixJob.error, 'review-error'));
    if (matrixPollError) {
      nodes.push(reviewElement('p', matrixPollError, 'review-error'));
      const retry = reviewElement('button', 'Retry status');
      retry.type = 'button';
      retry.onclick = () => {
        matrixPollError = undefined;
        drawMatrixJob();
        void pollMatrixJob(matrixJob.jobId, matrixPollVersion);
      };
      nodes.push(retry);
    }
    if (exports.length) {
      const details = reviewElement('details', '', 'tora-matrix-successes');
      details.append(reviewElement('summary', `${exports.length} successful export${exports.length === 1 ? '' : 's'}`));
      const list = reviewElement('ul');
      for (const item of exports) {
        const variant = metadata.variants.variants.find(variant => variant.id === item.variantId);
        const target = exportTargets.find(target => target.id === item.target);
        const row = reviewElement('li', `${variant?.label ?? item.variantId} · ${target?.label ?? item.target}`);
        if (item.output) row.append(reviewElement('code', item.output));
        list.append(row);
      }
      details.append(list);
      nodes.push(details);
    }
    if (matrixJob.outputDir) nodes.push(reviewElement('p', 'Output: ' + matrixJob.outputDir + ' · matrix-summary.json', 'tora-export-hint'));
    if (matrixJob.status !== 'RUNNING') nodes.push(reviewElement('p', 'Static and mock-host checks are not official network acceptance. Verify successful artifacts in official preview tools and on physical devices.', 'tora-export-hint'));
    panel.replaceChildren(...nodes);
  }

  async function pollMatrixJob(jobId, version) {
    try {
      const result = await api('/export-matrix/' + encodeURIComponent(jobId));
      if (version !== matrixPollVersion || matrixJob?.jobId !== jobId) return;
      matrixJob = result;
      matrixPollError = undefined;
      drawMatrixJob();
      if (result.status === 'RUNNING') matrixPollTimer = setTimeout(() => { void pollMatrixJob(jobId, version); }, 900);
    } catch (error) {
      if (version !== matrixPollVersion || matrixJob?.jobId !== jobId) return;
      matrixPollError = errorLabels[error.message] ?? error.message;
      drawMatrixJob();
    }
  }

  $('review-export-matrix').onclick = handle(() => {
    if (candidateId) throw Error('Choose Use this version or Discard before exporting a variant matrix.');
    if (!metadata.variants.variants.length) throw Error('Create a variant before exporting a matrix.');
    renderMatrixChoices();
    $('review-matrix-dialog').showModal();
  });
  $('review-matrix-close').onclick = () => $('review-matrix-dialog').close();
  $('review-matrix-dialog').addEventListener('click', event => {
    if (event.target === $('review-matrix-dialog')) $('review-matrix-dialog').close();
  });
  $('review-matrix-form').onsubmit = handle(async () => {
    const variants = [...$('review-matrix-variants').querySelectorAll('input:checked')].map(input => input.value);
    const targets = [...$('review-matrix-targets').querySelectorAll('input:checked')].map(input => input.value);
    if (!variants.length || !targets.length) return;
    const submit = $('review-matrix-start');
    submit.disabled = true;
    $('review-matrix-error').textContent = '';
    try {
      const revisionId = metadata.expected.revisionId;
      const started = await api('/export-matrix', {
        revisionId,
        variants,
        targets,
        fitTargetBudget: $('review-auto-fit').checked,
      });
      clearTimeout(matrixPollTimer);
      const version = ++matrixPollVersion;
      matrixJob = {jobId: started.jobId, status: 'RUNNING', progress: []};
      matrixExpected = variants.length * targets.length;
      matrixRevisionId = revisionId;
      matrixPollError = undefined;
      $('review-matrix-dialog').close();
      drawMatrixJob();
      void pollMatrixJob(started.jobId, version);
    } catch (error) {
      $('review-matrix-error').textContent = errorLabels[error.message] ?? error.message;
    } finally {
      submit.disabled = false;
    }
  });

  async function syncOptionalStoreUrl() {
    const entered = $('review-store-url').value.trim();
    if (entered === metadata.storeUrl || (!entered && selectedExportTarget().requiresStoreUrl)) return;
    await api('/review', {action: 'store', expected: metadata.expected, url: entered});
    metadata = await api('/review');
    if (candidateId) await closeCandidate();
  }

  $('review-store').onsubmit = handle(async () => {
    const entered = $('review-store-url').value.trim();
    if (!entered) return;
    await syncOptionalStoreUrl();
    feedbackStatus.textContent = 'Store destination saved.';
    await updateMetadata(false);
  });
  $('review-import-btn').onclick = () => $('review-import-picker').click();
  $('review-import-picker').onchange = handle(async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) throw Error('E_BUNDLE_SIZE');
    feedbackStatus.textContent = `Importing ${file.name}…`;
    const bundleText = await file.text();
    const imported = await reviewRequest('/api/projects/import', {bundleText, copy: true});
    window.location.href = imported.editorUrl ?? ('?project=' + encodeURIComponent(imported.projectId));
  });

  $('review-qa-run').onclick = handle(async () => {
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
      const target = selectedExportTarget();
      const variant = activeVariant();
      const activeStoreUrl = variant?.storeUrl ?? metadata.storeUrl ?? '';
      const hasRealStoreUrl = Boolean(activeStoreUrl) && activeStoreUrl !== 'https://play.google.com/store/apps/details?id=com.playablelab.draft' && !/id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(activeStoreUrl);
      const needsStoreFirst = Boolean(target?.requiresStoreUrl && !hasRealStoreUrl);
      const qaTarget = needsStoreFirst ? 'standalone-browser-draft' : (target?.id ?? 'standalone-browser-draft');
      const report = await api('/qa', {
        revisionId: metadata.expected.revisionId,
        target: qaTarget,
        fitTargetBudget: $('review-auto-fit').checked,
        ...(variant ? {variantId: variant.id} : {}),
      });
      qaResultKey = currentQaKey();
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
  });

  $('review-undo').onclick = handle(async () => {
    await api('/history', {expected: metadata.expected, action: 'undo'});
    metadata = await api('/review');
    if (candidateId) await closeCandidate();
    await updateMetadata(false);
  });
  $('review-redo').onclick = handle(async () => {
    await api('/history', {expected: metadata.expected, action: 'redo'});
    metadata = await api('/review');
    if (candidateId) await closeCandidate();
    await updateMetadata(false);
  });
  document.addEventListener('keydown', event => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (event.key.toLowerCase() === 'z' && !event.shiftKey && metadata.canUndo && !busy) {
      event.preventDefault();
      $('review-undo').click();
    } else if (((event.key.toLowerCase() === 'z' && event.shiftKey) || event.key.toLowerCase() === 'y') && metadata.canRedo && !busy) {
      event.preventDefault();
      $('review-redo').click();
    }
  });
  $('review-export').onclick = handle(async () => {
    if (candidateId) throw Error('Choose Use this version or Discard before exporting.');
    const target = selectedExportTarget();
    const variant = activeVariant();
    await syncOptionalStoreUrl();
    const storeUrl = variant?.storeUrl ?? metadata.storeUrl;
    if (target.requiresStoreUrl && (!storeUrl || /id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(storeUrl))) {
      $('review-store-url').focus();
      throw Error(storeUrl ? 'E_ARTIFACT_PLACEHOLDER' : 'E_NATIVE_STORE');
    }
    const {revisionId, contentHash} = metadata.expected;
    const artifact = await api('/export', {
      revisionId,
      target: target.id,
      fitTargetBudget: $('review-auto-fit').checked,
      ...(variant ? {variantId: variant.id} : {}),
    });
    if (!metadata.accepted) await api('/accept', {revisionId, contentHash});
    const variantSuffix = variant ? '-' + variant.id : '';
    if (artifact.archiveBase64) {
      const bytes = Uint8Array.from(atob(artifact.archiveBase64), character => character.charCodeAt(0));
      download(artifact.archiveFilename ?? projectId + variantSuffix + '-' + target.filenameSuffix + '.zip', bytes, 'application/zip');
    } else download(target.id === 'standalone-browser-draft' ? projectId + variantSuffix + '-draft.html' : 'index.html', artifact.html, 'text/html');
    const draftHint = storeUrl === 'https://play.google.com/store/apps/details?id=com.playablelab.draft' ? ' Replace the draft Store URL before uploading to a live campaign.' : '';
    feedbackStatus.textContent = `Approved ${variant?.label ?? 'Base'} revision downloaded for ${target.label}. Static and mock-host checks passed; official preview and device verification are still required.${draftHint}`;
    await updateMetadata();
    await refreshBudget(true);
  });
  $('review-export-draft').onclick = handle(async () => {
    if (candidateId) throw Error('Choose Use this version or Discard before exporting.');
    await syncOptionalStoreUrl();
    const {revisionId} = metadata.expected;
    const variant = activeVariant();
    const {html} = await api('/export', {
      revisionId,
      target: 'standalone-browser-draft',
      fitTargetBudget: $('review-auto-fit').checked,
      ...(variant ? {variantId: variant.id} : {}),
    });
    download(projectId + (variant ? '-' + variant.id : '') + '-draft.html', html, 'text/html');
    feedbackStatus.textContent = `Standalone ${variant?.label ?? 'Base'} browser draft downloaded.`;
    await refreshBudget(true);
  });
  $('review-bundle').onclick = handle(async () => {
    const bundle = await api('/review?bundle=1');
    download(projectId + '.tora.json', bundle.text ?? JSON.stringify(bundle), 'application/json');
    feedbackStatus.textContent = 'Editable project downloaded.';
  });

  const refresh = handle(() => updateMetadata(true, true), false);
  try {
    await loadRuntime();
    await connectionCtrl.refresh();
    await mountCurrent();
    initialized = true;
    await updateMetadata(false, true);
    for (const name of ['review-before-toggle', 'review-before-restart', 'review-after-toggle', 'review-after-restart', 'review-orientation', 'review-device', 'review-export', 'review-export-draft', 'review-bundle']) $(name).disabled = false;
    for (const button of $('review-moments').children) button.disabled = false;
    if (isHosted) {
      $('tora-sandbox-banner').hidden = false;
      $('review-qa-menu').hidden = true;
      setSideTab('quick');
    } else if (new URLSearchParams(window.location.search).get('tab') === 'quick-edit') {
      setSideTab('quick');
    }
    setInterval(() => { if (!document.hidden && !busy) void refresh(); }, 1800);
  } catch (error) {
    showError(error);
  }
}
