import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {Buffer} from 'node:buffer';
import {analyzeAudio} from '../lean/native/audio-analysis.mjs';

const root = resolve(import.meta.dirname, '../..');
const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const RATE = 22050;

function decodeToPcmFloat(filePath) {
  const raw = execFileSync('gst-launch-1.0', [
    '-q', 'filesrc', `location=${resolve(root, filePath)}`,
    '!', 'decodebin', '!', 'audioconvert', '!', 'audioresample',
    '!', `audio/x-raw,channels=1,rate=${RATE},format=S16LE`,
    '!', 'fdsink', 'fd=1',
  ], {maxBuffer: 40 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']});
  const samples = new Float64Array(raw.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = raw.readInt16LE(i * 2) / 32768;
  return samples;
}

function trimSilence(samples, threshold = 0.004, padSamples = Math.round(RATE * 0.012)) {
  let first = 0, last = samples.length - 1;
  while (first < samples.length && Math.abs(samples[first]) < threshold) first++;
  while (last > first && Math.abs(samples[last]) < threshold) last--;
  first = Math.max(0, first - padSamples);
  last = Math.min(samples.length - 1, last + padSamples);
  return samples.subarray(first, last + 1);
}

function crossfadeJoin(clips, overlapSec = 0.04) {
  if (clips.length === 1) return Float64Array.from(clips[0]);
  const overlap = Math.max(1, Math.round(RATE * overlapSec));
  let total = clips[0].length;
  for (let i = 1; i < clips.length; i++) total += clips[i].length - Math.min(overlap, clips[i - 1].length, clips[i].length);
  const out = new Float64Array(total);
  out.set(clips[0], 0);
  let cursor = clips[0].length;
  for (let i = 1; i < clips.length; i++) {
    const prevLen = clips[i - 1].length, next = clips[i], ov = Math.min(overlap, prevLen, next.length);
    const start = cursor - ov;
    for (let j = 0; j < ov; j++) {
      const t = j / ov;
      out[start + j] = out[start + j] * Math.cos(t * Math.PI * 0.5) + next[j] * Math.sin(t * Math.PI * 0.5);
    }
    out.set(next.subarray(ov), cursor);
    cursor = start + next.length;
  }
  return out;
}

function masterPcm(samples, {startSec = 0, maxDurationSec, fadeSec = 0.015, ceiling = 0.85, loopFadeSec = 0} = {}) {
  let data = startSec > 0 ? samples.subarray(Math.min(samples.length, Math.round(startSec * RATE))) : samples;
  if (maxDurationSec && data.length > Math.ceil(maxDurationSec * RATE)) {
    data = data.subarray(0, Math.ceil(maxDurationSec * RATE));
  }
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const gain = peak > 0 ? Math.min(4.0, ceiling / peak) : 1;
  const fadeIn = Math.round(RATE * (loopFadeSec || fadeSec));
  const fadeOut = Math.round(RATE * (loopFadeSec || fadeSec));
  const pcm16 = Buffer.alloc(data.length * 2);
  for (let i = 0; i < data.length; i++) {
    let env = 1;
    if (fadeIn > 0 && i < fadeIn) env *= i / fadeIn;
    if (fadeOut > 0 && i >= data.length - fadeOut) env *= (data.length - 1 - i) / fadeOut;
    const v = Math.max(-0.92, Math.min(0.92, data[i] * gain * env));
    pcm16.writeInt16LE(Math.round(v * (v < 0 ? 32768 : 32767)), i * 2);
  }
  return pcm16;
}

function encodeMp3(pcm16, bitrateKbps) {
  const wav = Buffer.alloc(44 + pcm16.length);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + pcm16.length, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(pcm16.length, 40);
  pcm16.copy(wav, 44);
  return execFileSync('gst-launch-1.0', [
    '-q', 'fdsrc', 'fd=0', '!', 'wavparse', '!', 'audioconvert',
    '!', 'lamemp3enc', 'target=bitrate', 'cbr=true', `bitrate=${bitrateKbps}`,
    '!', 'fdsink', 'fd=1',
  ], {input: wav, maxBuffer: 20 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe']});
}

const specs = [
  {
    id: 'vault.audio.ambient',
    role: 'ambient',
    out: 'assets/tora-vault/audio/ambient.mp3',
    bitrateKbps: 32,
    sources: ['assets/free-audio/arcade-pop/source/3xBlast - A Band of Jellyfish (Looped).ogg'],
    opts: {startSec: 0, maxDurationSec: 16.0, loopFadeSec: 0.08, ceiling: 0.78},
    sourceId: '3xblast-pop-punk-chiptune',
    rights: '3xBlast; CC0-1.0; https://opengameart.org/content/7-pop-punk-chiptune-tracks; attribution required: no',
  },
  {
    id: 'vault.audio.release',
    role: 'reward',
    out: 'assets/tora-vault/audio/release.mp3',
    bitrateKbps: 48,
    sources: ['assets/kenney-harvest/source/interface-sounds/Audio/confirmation_003.ogg'],
    opts: {fadeSec: 0.008, ceiling: 0.84},
    sourceId: 'kenney-interface-sounds',
    rights: 'Kenney; CC0-1.0; https://kenney.nl/assets/interface-sounds; attribution required: no',
  },
  {
    id: 'vault.audio.blocked',
    role: 'reject',
    out: 'assets/tora-vault/audio/blocked.mp3',
    bitrateKbps: 48,
    sources: ['assets/kenney-harvest/source/interface-sounds/Audio/error_008.ogg'],
    opts: {fadeSec: 0.008, ceiling: 0.84},
    sourceId: 'kenney-interface-sounds',
    rights: 'Kenney; CC0-1.0; https://kenney.nl/assets/interface-sounds; attribution required: no',
  },
  {
    id: 'vault.audio.win',
    role: 'win',
    out: 'assets/tora-vault/audio/win.mp3',
    bitrateKbps: 48,
    sources: [
      'assets/kenney-harvest/source/music-jingles/OGG/jingles_STEEL/jingles_STEEL00.ogg',
      'assets/kenney-harvest/source/music-jingles/OGG/jingles_STEEL/jingles_STEEL16.ogg',
    ],
    opts: {fadeSec: 0.015, ceiling: 0.85},
    sourceId: 'kenney-music-jingles',
    rights: 'Kenney; CC0-1.0; https://kenney.nl/assets/music-jingles; attribution required: no',
  },
  {
    id: 'vault.audio.loss',
    role: 'loss',
    out: 'assets/tora-vault/audio/loss.mp3',
    bitrateKbps: 48,
    sources: ['assets/kenney-harvest/source/music-jingles/OGG/jingles_STEEL/jingles_STEEL07.ogg'],
    opts: {fadeSec: 0.015, ceiling: 0.84},
    sourceId: 'kenney-music-jingles',
    rights: 'Kenney; CC0-1.0; https://kenney.nl/assets/music-jingles; attribution required: no',
  },
];

await mkdir(resolve(root, 'assets/tora-vault/audio'), {recursive: true});
const files = [];
for (const spec of specs) {
  const clips = spec.sources.map(src => spec.role === 'ambient' ? decodeToPcmFloat(src) : trimSilence(decodeToPcmFloat(src)));
  const joined = crossfadeJoin(clips, 0.035);
  const pcm = masterPcm(joined, spec.opts);
  const mp3 = encodeMp3(pcm, spec.bitrateKbps);
  await writeFile(resolve(root, spec.out), mp3);
  const analysis = await analyzeAudio(new Uint8Array(mp3), 'audio/mpeg');
  const sourceHashes = await Promise.all(spec.sources.map(async src => hash(await readFile(resolve(root, src)))));
  files.push({
    id: spec.id,
    role: spec.role,
    file: spec.out,
    mime: 'audio/mpeg',
    bytes: mp3.length,
    sha256: hash(mp3),
    durationSec: analysis.durationSec,
    trimmedDurationSec: analysis.trimmedDurationSec,
    pitchContour: analysis.pitchContour,
    peakDbfs: analysis.peakDbfs,
    rights: spec.rights,
    provenance: {
      sourceId: spec.sourceId,
      sourceFiles: spec.sources,
      sourceHashes,
      license: 'CC0-1.0',
      tool: 'GStreamer lamemp3enc',
      bitrateKbps: spec.bitrateKbps,
    },
  });
  globalThis.console.log(`${spec.id}: ${mp3.length}B dur=${analysis.trimmedDurationSec.toFixed(2)}s contour=${analysis.pitchContour} peak=${analysis.peakDbfs.toFixed(2)}dBFS`);
}

await writeFile(resolve(root, 'assets/tora-vault/audio-plan.json'), JSON.stringify({format: 'tora-game-audio-plan-1', files}, null, 2) + '\n');
