import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import {analyzeAudio} from '../lean/native/audio-analysis.mjs';

/**
 * Prepare verified CC0 3D (.glb), 2D (.png), and compressed MP3 audio assets for
 * Sky Blaster 3D (Tora website FPS demo):
 *  - 3D Models: KenneyNL/Starter-Kit-FPS (CC0-1.0)
 *  - 2D Sci-Fi UI & Icons: Kenney UI Pack Sci-Fi + Game Icons + Starter-Kit-FPS muzzle burst (CC0-1.0)
 *  - Audio: Juhani Junkala (SubspaceAudio) "5 Chiptunes (Action)" + Kenney Sci-Fi Sounds (CC0-1.0)
 * Zero asset, audio pack, or UI template reuse with any other Tora showcase demo.
 */

const root = resolve(import.meta.dirname, '../..');
const tmpPacks = '/tmp/tora-fps-revamp';
const outRoot = resolve(root, 'assets/tora-fps');
const playableBin = resolve(root, 'target/debug/playable');
const sha256 = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const RATE = 22050;

function unzipEntry(zipPath, entryPath) {
  return execFileSync('unzip', ['-p', zipPath, entryPath], {maxBuffer: 40 * 1024 * 1024});
}

function decodeToPcmFloat(filePath) {
  const raw = execFileSync(
    'gst-launch-1.0',
    ['-q', 'filesrc', `location=${filePath}`, '!', 'decodebin', '!', 'audioconvert', '!', 'audioresample', '!', `audio/x-raw,channels=1,rate=${RATE},format=S16LE`, '!', 'fdsink', 'fd=1'],
    {maxBuffer: 40 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']},
  );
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

function masterPcm(samples, {startSec = 0, maxDurationSec, fadeInSec, fadeOutSec, fadeSec = 0.012, ceiling = 0.78, loopFadeSec = 0} = {}) {
  const startIdx = Math.max(0, Math.floor(startSec * RATE));
  let data = startIdx > 0 ? samples.subarray(startIdx) : samples;
  if (maxDurationSec && data.length > Math.ceil(maxDurationSec * RATE)) {
    data = data.subarray(0, Math.ceil(maxDurationSec * RATE));
  }
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const gain = peak > 0 ? Math.min(4.0, ceiling / peak) : 1;
  const fadeIn = Math.round(RATE * (loopFadeSec || fadeInSec || fadeSec));
  const fadeOut = Math.round(RATE * (loopFadeSec || fadeOutSec || fadeSec));
  const pcm16 = Buffer.alloc(data.length * 2);
  for (let i = 0; i < data.length; i++) {
    let env = 1;
    if (fadeIn > 0 && i < fadeIn) env *= i / fadeIn;
    if (fadeOut > 0 && i >= data.length - fadeOut) env *= (data.length - 1 - i) / fadeOut;
    const v = Math.max(-0.95, Math.min(0.95, data[i] * gain * env));
    pcm16.writeInt16LE(Math.round(v * (v < 0 ? 32768 : 32767)), i * 2);
  }
  return pcm16;
}

function encodeMp3(pcm16, bitrateKbps) {
  const wav = Buffer.alloc(44 + pcm16.length);
  wav.write('RIFF', 0, 'ascii'); wav.writeUInt32LE(36 + pcm16.length, 4); wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii'); wav.writeUInt32LE(pcm16.length, 40); pcm16.copy(wav, 44);
  return execFileSync(
    'gst-launch-1.0',
    ['-q', 'fdsrc', 'fd=0', '!', 'wavparse', '!', 'audioconvert', '!', 'lamemp3enc', 'target=bitrate', 'cbr=true', `bitrate=${bitrateKbps}`, '!', 'fdsink', 'fd=1'],
    {input: wav, maxBuffer: 20 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe']},
  );
}

const temp = await mkdtemp(resolve(root, 'reports/fps-prep-'));
try {
  // Preserve existing prepared Starter-Kit-FPS 3D GLBs and starter-kit-fps license receipt
  const prevPlan = JSON.parse(await readFile(resolve(outRoot, 'plan.json'), 'utf8'));
  const prevStarterPack = prevPlan.source.packs.find(p => p.id === 'kenney-starter-kit-fps');
  const starterLicense = await readFile(resolve(outRoot, 'licenses/starter-kit-fps.txt'));

  const receipts = JSON.parse(await readFile(resolve(tmpPacks, 'receipts.json'), 'utf8'));
  const rcBySlug = Object.fromEntries(receipts.map(r => [r.slug, r]));

  // Remove unused second weapon GLB (weapon switching cancelled — single signature twin-barrel blaster-repeater.glb!)
  await rm(resolve(outRoot, '3d/blaster.glb'), {force: true});
  await rm(resolve(outRoot, '2d'), {recursive: true, force: true});
  await rm(resolve(outRoot, 'audio'), {recursive: true, force: true});
  await rm(resolve(outRoot, 'licenses'), {recursive: true, force: true});
  await mkdir(resolve(outRoot, '2d'), {recursive: true});
  await mkdir(resolve(outRoot, 'audio'), {recursive: true});
  await mkdir(resolve(outRoot, 'licenses'), {recursive: true});

  // Write verified CC0 license receipts
  await writeFile(resolve(outRoot, 'licenses/starter-kit-fps.txt'), starterLicense);
  await writeFile(resolve(outRoot, 'licenses/ui-pack-sci-fi.txt'), unzipEntry(resolve(tmpPacks, 'ui-pack-sci-fi.zip'), 'License.txt'));
  await writeFile(resolve(outRoot, 'licenses/sci-fi-sounds.txt'), unzipEntry(resolve(tmpPacks, 'sci-fi-sounds.zip'), 'License.txt'));
  await writeFile(resolve(outRoot, 'licenses/game-icons.txt'), unzipEntry(resolve(tmpPacks, 'game-icons.zip'), 'license.txt'));
  await writeFile(resolve(outRoot, 'licenses/5-chiptunes-action.txt'), await readFile(resolve(tmpPacks, 'chiptunes/INFO.txt')));

  // Save updated downloads manifest
  await writeFile(resolve(outRoot, 'source/downloads.json'), JSON.stringify([
    {slug: 'starter-kit-fps', pageUrl: 'https://github.com/KenneyNL/Starter-Kit-FPS', license: 'CC0-1.0', author: 'Kenney', sha256: prevStarterPack.sha256},
    rcBySlug['ui-pack-sci-fi'],
    rcBySlug['sci-fi-sounds'],
    rcBySlug['game-icons'],
    rcBySlug['5-chiptunes-action'],
  ], null, 2) + '\n');

  // Re-inspect the 9 kept 3D GLB models from Starter-Kit-FPS
  const keptModels = [
    {id: 'fps.model.blaster', file: 'blaster-repeater.glb', prevId: 'fps.model.repeater'},
    {id: 'fps.model.enemy', file: 'enemy-flying.glb', prevId: 'fps.model.enemy'},
    {id: 'fps.model.island', file: 'platform-large-grass.glb', prevId: 'fps.model.island'},
    {id: 'fps.model.pad', file: 'platform.glb', prevId: 'fps.model.pad'},
    {id: 'fps.model.wall.high', file: 'wall-high.glb', prevId: 'fps.model.wall.high'},
    {id: 'fps.model.wall.low', file: 'wall-low.glb', prevId: 'fps.model.wall.low'},
    {id: 'fps.model.cloud', file: 'cloud.glb', prevId: 'fps.model.cloud'},
    {id: 'fps.model.grass', file: 'grass.glb', prevId: 'fps.model.grass'},
    {id: 'fps.model.grass.sm', file: 'grass-small.glb', prevId: 'fps.model.grass.sm'},
  ];

  const visualFiles = [];
  for (const spec of keptModels) {
    const relPath = `assets/tora-fps/3d/${spec.file}`;
    const glbBytes = await readFile(resolve(root, relPath));
    const prev = prevPlan.files.find(f => f.id === spec.id || f.id === spec.prevId);
    const info = JSON.parse(execFileSync(playableBin, ['assets', 'inspect-3d', resolve(outRoot, '3d'), spec.file], {encoding: 'utf8'}));
    visualFiles.push({
      id: spec.id,
      mime: 'model/gltf-binary',
      file: relPath,
      bytes: glbBytes.length,
      sha256: sha256(glbBytes),
      triangles: info.triangles,
      subNodes: info.subNodes ?? info.sub_nodes ?? [],
      sourcePack: 'kenney-starter-kit-fps',
      sourceUrl: 'https://github.com/KenneyNL/Starter-Kit-FPS',
      archiveSha256: prevStarterPack.sha256,
      processing: prev.processing,
    });
  }

  // Extract & ICC-strip bespoke Kenney UI Pack Sci-Fi + Game Icons sprites
  const uiZip = resolve(tmpPacks, 'ui-pack-sci-fi.zip');
  const iconZip = resolve(tmpPacks, 'game-icons.zip');
  const iconSpecs = [
    {id: 'fps.ui.hud', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Blue/Double/button_square_header_blade_rectangle_screws.png', out: 'hud-panel.png'},
    {id: 'fps.ui.win', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Green/Double/button_square_header_blade_rectangle_screws.png', out: 'win-panel.png'},
    {id: 'fps.ui.timeout', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Red/Double/button_square_header_blade_rectangle_screws.png', out: 'timeout-panel.png'},
    {id: 'fps.ui.bar.track', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Extra/Double/bar_shadow_round_outline_large.png', out: 'bar-track.png'},
    {id: 'fps.ui.bar.fill', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Blue/Double/bar_round_gloss_large.png', out: 'bar-cyan.png'},
    {id: 'fps.ui.badge', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Extra/Double/panel_glass_notches.png', out: 'badge-frame.png'},
    {id: 'fps.icon.crosshair', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Blue/Double/crosshair_color_a.png', out: 'crosshair.png'},
    {id: 'fps.icon.hit', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Red/Double/crosshair_color_b.png', out: 'hit-lock.png'},
    {id: 'fps.icon.burst', zip: uiZip, pack: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, archiveSha: rcBySlug['ui-pack-sci-fi'].sha256, entry: 'PNG/Yellow/Double/crosshair_color_c.png', out: 'muzzle-burst.png'},
    {id: 'fps.icon.fire', zip: iconZip, pack: 'game-icons', url: rcBySlug['game-icons'].pageUrl, archiveSha: rcBySlug['game-icons'].sha256, entry: 'PNG/White/2x/target.png', out: 'icon-fire.png'},
    {id: 'fps.icon.medal', zip: iconZip, pack: 'game-icons', url: rcBySlug['game-icons'].pageUrl, archiveSha: rcBySlug['game-icons'].sha256, entry: 'PNG/White/2x/medal1.png', out: 'icon-medal.png'},
    {id: 'fps.icon.warning', zip: iconZip, pack: 'game-icons', url: rcBySlug['game-icons'].pageUrl, archiveSha: rcBySlug['game-icons'].sha256, entry: 'PNG/White/2x/warning.png', out: 'icon-warning.png'},
  ];

  for (const spec of iconSpecs) {
    const raw = unzipEntry(spec.zip, spec.entry);
    const tmpIn = resolve(temp, spec.out);
    await writeFile(tmpIn, raw);
    const relPath = `assets/tora-fps/2d/${spec.out}`;
    const outAbs = resolve(root, relPath);
    execFileSync('python3', ['-c', `
from PIL import Image
im = Image.open(${JSON.stringify(tmpIn)}).convert('RGBA')
im.save(${JSON.stringify(outAbs)}, optimize=True)
`]);
    const clean = await readFile(outAbs);
    visualFiles.push({
      id: spec.id,
      mime: 'image/png',
      file: relPath,
      bytes: clean.length,
      sha256: sha256(clean),
      sourcePack: spec.pack,
      sourceUrl: spec.url,
      archiveSha256: spec.archiveSha,
      processing: {kind: 'png-strip-metadata', sourceFile: `${spec.pack}/${spec.entry}`, sourceSha256: sha256(raw)},
    });
  }

  const visualPlan = {
    format: 'tora-native-3d-asset-plan-1',
    source: {
      id: 'kenney-starter-kit-fps',
      author: 'Kenney',
      sourceUrl: 'https://github.com/KenneyNL/Starter-Kit-FPS',
      license: 'CC0-1.0',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      styleFamily: 'kenney-starter-kit-fps-scifi',
      attributionRequired: false,
      packs: [
        {id: 'kenney-starter-kit-fps', url: 'https://github.com/KenneyNL/Starter-Kit-FPS', sha256: prevStarterPack.sha256, licenseFile: 'assets/tora-fps/licenses/starter-kit-fps.txt'},
        {id: 'ui-pack-sci-fi', url: rcBySlug['ui-pack-sci-fi'].pageUrl, sha256: rcBySlug['ui-pack-sci-fi'].sha256, licenseFile: 'assets/tora-fps/licenses/ui-pack-sci-fi.txt'},
        {id: 'game-icons', url: rcBySlug['game-icons'].pageUrl, sha256: rcBySlug['game-icons'].sha256, licenseFile: 'assets/tora-fps/licenses/game-icons.txt'},
      ],
    },
    visualDirection: 'Twilight-violet cyber-sky floating arena from Kenney Starter-Kit-FPS (CC0) paired with Kenney UI Pack Sci-Fi blade-header HUD panels, cyan/red sci-fi reticles, an icon-only circular fire trigger, twin-barrel FPS blaster viewmodel, and additive plasma spark VFX.',
    files: visualFiles,
  };
  await writeFile(resolve(outRoot, 'plan.json'), JSON.stringify(visualPlan, null, 2) + '\n');

  // Unique Audio Pack (6 compressed MP3 cues — ZERO reuse from any other Tora demo!)
  const scifiZip = resolve(tmpPacks, 'sci-fi-sounds.zip');
  const sfxTemp = {};
  for (const [k, entry] of [
    ['blaster', 'Audio/laserLarge_000.ogg'],
    ['hit', 'Audio/impactMetal_002.ogg'],
    ['kill', 'Audio/explosionCrunch_000.ogg'],
    ['loss', 'Audio/forceField_000.ogg'],
  ]) {
    const p = resolve(temp, `${k}.ogg`);
    const b = unzipEntry(scifiZip, entry);
    await writeFile(p, b);
    sfxTemp[k] = {path: p, entry, sha: sha256(b)};
  }

  const level2Path = resolve(tmpPacks, 'chiptunes/Juhani Junkala [Retro Game Music Pack] Level 2.wav');
  const endingPath = resolve(tmpPacks, 'chiptunes/Juhani Junkala [Retro Game Music Pack] Ending.wav');
  const level2Sha = sha256(await readFile(level2Path));
  const endingSha = sha256(await readFile(endingPath));

  const audioSpecs = [
    {
      id: 'fps.audio.ambient', role: 'ambient', out: 'ambient.mp3', bitrate: 32,
      author: 'Juhani Junkala (SubspaceAudio)', sourceId: 'juhani-junkala-5-chiptunes-action', sourceUrl: 'https://opengameart.org/content/5-chiptunes-action',
      input: {path: level2Path, rel: '5 Action Chiptunes By Juhani Junkala.zip#Juhani Junkala [Retro Game Music Pack] Level 2.wav', sha: level2Sha},
      master: {maxDurationSec: 16, loopFadeSec: 0.035},
    },
    {
      id: 'fps.audio.blaster', role: 'tap', out: 'blaster.mp3', bitrate: 48,
      author: 'Kenney', sourceId: 'kenney-sci-fi-sounds', sourceUrl: 'https://kenney.nl/assets/sci-fi-sounds',
      input: {path: sfxTemp.blaster.path, rel: `sci-fi-sounds/${sfxTemp.blaster.entry}`, sha: sfxTemp.blaster.sha},
      trim: true,
      master: {fadeSec: 0.004},
    },
    {
      id: 'fps.audio.hit', role: 'match', out: 'hit.mp3', bitrate: 48,
      author: 'Kenney', sourceId: 'kenney-sci-fi-sounds', sourceUrl: 'https://kenney.nl/assets/sci-fi-sounds',
      input: {path: sfxTemp.hit.path, rel: `sci-fi-sounds/${sfxTemp.hit.entry}`, sha: sfxTemp.hit.sha},
      trim: true,
      master: {fadeSec: 0.004},
    },
    {
      id: 'fps.audio.kill', role: 'reward', out: 'kill.mp3', bitrate: 48,
      author: 'Kenney', sourceId: 'kenney-sci-fi-sounds', sourceUrl: 'https://kenney.nl/assets/sci-fi-sounds',
      input: {path: sfxTemp.kill.path, rel: `sci-fi-sounds/${sfxTemp.kill.entry}`, sha: sfxTemp.kill.sha},
      trim: true,
      master: {fadeSec: 0.006},
    },
    {
      id: 'fps.audio.win', role: 'win', out: 'win.mp3', bitrate: 48,
      author: 'Juhani Junkala (SubspaceAudio)', sourceId: 'juhani-junkala-5-chiptunes-action', sourceUrl: 'https://opengameart.org/content/5-chiptunes-action',
      input: {path: endingPath, rel: '5 Action Chiptunes By Juhani Junkala.zip#Juhani Junkala [Retro Game Music Pack] Ending.wav', sha: endingSha},
      master: {maxDurationSec: 2.8, fadeInSec: 0.01, fadeOutSec: 0.25},
    },
    {
      id: 'fps.audio.loss', role: 'loss', out: 'loss.mp3', bitrate: 48,
      author: 'Kenney', sourceId: 'kenney-sci-fi-sounds', sourceUrl: 'https://kenney.nl/assets/sci-fi-sounds',
      input: {path: sfxTemp.loss.path, rel: `sci-fi-sounds/${sfxTemp.loss.entry}`, sha: sfxTemp.loss.sha},
      trim: true,
      master: {fadeInSec: 0.008, fadeOutSec: 0.14},
    },
  ];

  const audioPlanFiles = [];
  for (const spec of audioSpecs) {
    let pcm = decodeToPcmFloat(spec.input.path);
    if (spec.trim) pcm = trimSilence(pcm);
    const pcm16 = masterPcm(pcm, spec.master);
    const mp3 = encodeMp3(pcm16, spec.bitrate);
    const relPath = `assets/tora-fps/audio/${spec.out}`;
    await writeFile(resolve(root, relPath), mp3);
    const analysis = analyzeAudio(new Uint8Array(mp3), 'audio/mpeg');
    if (analysis.clipping || analysis.peakDbfs > -0.4) throw Error(`Clipping in ${spec.id}: ${analysis.peakDbfs}`);
    if (spec.role === 'win') {
      if (analysis.trimmedDurationSec < 1.6) throw Error(`Win fanfare too short: ${analysis.trimmedDurationSec}s`);
      if (analysis.pitchContour === 'falling') throw Error('Win fanfare falling contour');
    }
    audioPlanFiles.push({
      id: spec.id,
      role: spec.role,
      file: relPath,
      mime: 'audio/mpeg',
      bytes: mp3.length,
      sha256: sha256(mp3),
      durationSec: analysis.durationSec,
      trimmedDurationSec: analysis.trimmedDurationSec,
      pitchContour: analysis.pitchContour,
      peakDbfs: analysis.peakDbfs,
      rights: `${spec.author}; CC0-1.0; ${spec.sourceUrl}; attribution required: no`,
      provenance: {
        sourceId: spec.sourceId,
        sourceFiles: [spec.input.rel],
        sourceHashes: [spec.input.sha],
        license: 'CC0-1.0',
        tool: 'GStreamer lamemp3enc',
        bitrateKbps: spec.bitrate,
      },
    });
  }

  await writeFile(resolve(outRoot, 'audio-plan.json'), JSON.stringify({format: 'tora-game-audio-plan-1', files: audioPlanFiles}, null, 2) + '\n');

  const total3d = visualFiles.filter(f => f.mime === 'model/gltf-binary').reduce((s, f) => s + f.bytes, 0);
  const total2d = visualFiles.filter(f => f.mime === 'image/png').reduce((s, f) => s + f.bytes, 0);
  const totalAudio = audioPlanFiles.reduce((s, f) => s + f.bytes, 0);
  process.stdout.write(JSON.stringify({
    models: visualFiles.filter(f => f.mime === 'model/gltf-binary').map(f => ({id: f.id, bytes: f.bytes, tris: f.triangles})),
    icons: visualFiles.filter(f => f.mime === 'image/png').map(f => ({id: f.id, bytes: f.bytes})),
    audio: audioPlanFiles.map(f => ({id: f.id, bytes: f.bytes, dur: +f.trimmedDurationSec.toFixed(2), contour: f.pitchContour, peak: +f.peakDbfs.toFixed(1)})),
    totals: {modelsBytes: total3d, iconsBytes: total2d, audioBytes: totalAudio, combinedBytes: total3d + total2d + totalAudio},
  }, null, 2) + '\n');
} finally {
  await rm(temp, {recursive: true, force: true});
}
