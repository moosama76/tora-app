/* global document,window,URL,Image,OfflineAudioContext,setTimeout,clearTimeout,btoa */
export function bytesToBase64(bytes) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192)
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(binary);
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


