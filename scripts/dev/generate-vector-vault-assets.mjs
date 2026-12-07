/* global document, Image */
import {Buffer} from 'node:buffer';
import {readFile, writeFile, mkdir, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const SPRITE_DIR = resolve('assets/tora-vault/sprites');
await mkdir(SPRITE_DIR, {recursive: true});

const coreAtlasB64 = (await readFile(resolve(SPRITE_DIR, 'core-atlas.png'))).toString('base64');

const browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 1280}});
  const outputs = await page.evaluate(async coreB64 => {
    const mk = (w, h) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return {c, ctx: c.getContext('2d')};
    };
    const toPngB64 = c => c.toDataURL('image/png').split(',')[1];
    const toJpgB64 = (c, q = 0.92) => c.toDataURL('image/jpeg', q).split(',')[1];
    const results = {};

    // 1. Velvet midnight-indigo radial glow backdrops (exact 390:700 aspect so fit:cover has zero edge crop)
    for (const [name, glow] of [
      ['bg-play.jpg', '#202449'],
      ['bg-win.jpg', '#31264e'],
      ['bg-loss.jpg', '#351d36'],
    ]) {
      const {c, ctx} = mk(195, 350);
      ctx.fillStyle = '#0a0e20';
      ctx.fillRect(0, 0, 195, 350);
      ctx.save();
      ctx.translate(97.5, 168);
      ctx.scale(92, 155);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      grad.addColorStop(0, glow);
      grad.addColorStop(0.66, glow + '55');
      grad.addColorStop(1, '#0a0e2000');
      ctx.fillStyle = grad;
      ctx.fillRect(-1.2, -1.2, 2.4, 2.4);
      ctx.restore();
      results[name] = toJpgB64(c, 0.92);
    }

    // 2. Smooth translucent radial halos (256x256 full-alpha RGBA, zero banding)
    //    + crisp 72-tick concentric orbital dial rings (720x720 sharp lines only)
    for (const [haloName, dialName, isLoss] of [
      ['halo-win.png', 'dial-win.png', false],
      ['halo-loss.png', 'dial-loss.png', true],
    ]) {
      {
        const size = 256;
        const {c, ctx} = mk(size, size);
        const cx = size / 2, cy = size / 2, radius = size * 0.455;
        const halo = ctx.createRadialGradient(cx, cy, radius * 0.32, cx, cy, radius * 1.11);
        halo.addColorStop(0, isLoss ? '#9146605c' : '#6462ab69');
        halo.addColorStop(0.66, isLoss ? '#612f4824' : '#4a48a227');
        halo.addColorStop(1, '#4a48a200');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, size, size);
        results[haloName] = toPngB64(c);
      }
      {
        const {c, ctx} = mk(720, 720);
        const w = 720, h = 720, cx = w / 2, cy = h / 2;
        const radius = Math.min(w, h) * 0.455;
        ctx.lineWidth = 1.8;
        const rings = isLoss
          ? [[0.91, '#d4839434'], [1, '#d4839448'], [1.045, '#c99aa829']]
          : [[0.91, '#a49ee731'], [1, '#a49ee744'], [1.045, '#bbb4f127']];
        for (const [factor, color] of rings) {
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.arc(cx, cy, radius * factor, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.strokeStyle = isLoss ? '#e093a24a' : '#b7adf04e';
        ctx.beginPath();
        for (let i = 0; i < 72; i++) {
          const a = (i * Math.PI) / 36;
          const outer = radius * 1.028;
          const inner = radius * (i % 6 === 0 ? 0.946 : 0.985);
          ctx.moveTo(cx + inner * Math.cos(a), cy + inner * Math.sin(a));
          ctx.lineTo(cx + outer * Math.cos(a), cy + outer * Math.sin(a));
        }
        ctx.stroke();
        results[dialName] = toPngB64(c);
      }
    }

    // 3. Top minimalist divider rules (play/win lavender & timeout rose)
    for (const [name, mid] of [
      ['divider-play.png', '#8c83ba'],
      ['divider-loss.png', '#d47b8c'],
    ]) {
      const {c, ctx} = mk(144, 4);
      const grad = ctx.createLinearGradient(0, 0, 144, 0);
      grad.addColorStop(0, 'rgba(140,131,186,0)');
      grad.addColorStop(0.5, mid);
      grad.addColorStop(1, 'rgba(140,131,186,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 144, 4);
      results[name] = toPngB64(c);
    }

    // 4. 36-segment pill progress meter (track & glowing gold fill)
    {
      const count = 36, segW = 10, gap = 4, padY = 8;
      const totalW = count * segW + (count - 1) * gap; // 500px @ 2x -> 250px @ 1x
      const totalH = 10 + padY * 2; // 26px @ 2x -> 13px @ 1x
      const drawBar = (fill, glow) => {
        const {c, ctx} = mk(totalW, totalH);
        ctx.fillStyle = fill;
        if (glow) {
          ctx.shadowColor = glow;
          ctx.shadowBlur = 10;
        }
        for (let i = 0; i < count; i++) {
          const x = i * (segW + gap);
          ctx.beginPath();
          ctx.roundRect(x, padY, segW, 10, 5);
          ctx.fill();
        }
        return toPngB64(c);
      };
      results['meter-track-36.png'] = drawBar('#394165', null);
      results['meter-fill-36.png'] = drawBar('#ffd18c', '#ffc17499');
    }

    // 5. Sleek gradient countdown timer bars (normal lavender->cyan & urgent coral->peach)
    for (const [name, c1, c2] of [
      ['timer-bar-normal.png', '#9b8ff5', '#8eeaf3'],
      ['timer-bar-urgent.png', '#f67b89', '#ffb284'],
    ]) {
      const {c, ctx} = mk(452, 8);
      const grad = ctx.createLinearGradient(0, 0, 452, 0);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(0, 0, 452, 8, 4);
      ctx.fill();
      results[name] = toPngB64(c);
    }

    // 6. Desaturated / dimmed sealed core atlas (exact saturate(0.72) brightness(0.86) from game.js)
    {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = 'data:image/png;base64,' + coreB64;
      });
      const {c, ctx} = mk(896, 896);
      ctx.filter = 'saturate(0.72) brightness(0.86)';
      ctx.drawImage(img, 0, 0, 896, 896);
      results['core-atlas-sealed.png'] = toPngB64(c);
    }

    return results;
  }, coreAtlasB64);

  for (const [name, b64] of Object.entries(outputs)) {
    await writeFile(resolve(SPRITE_DIR, name), Buffer.from(b64, 'base64'));
  }
} finally {
  await browser.close();
}

// Clean up any stale bg-*.png files
for (const old of ['bg-play.png', 'bg-win.png', 'bg-loss.png']) {
  await rm(resolve(SPRITE_DIR, old), {force: true});
}

// Quantize & strip ICC/ancillary metadata cleanly with Pillow (strict sRGB for playable-cli)
execFileSync('python3', ['-c', `
from PIL import Image
from pathlib import Path
root = Path(${JSON.stringify(SPRITE_DIR)})
for name, colors in [
    ('dial-win.png', 32),
    ('dial-loss.png', 32),
    ('core-atlas-sealed.png', 256),
]:
    p = root / name
    im = Image.open(p).convert('RGBA')
    q = im.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    q.save(p, optimize=True, icc_profile=None)
for p in sorted(root.iterdir()):
    if p.suffix.lower() == '.png' and p.name not in ('dial-win.png', 'dial-loss.png', 'core-atlas-sealed.png'):
        im = Image.open(p)
        im.info.pop('icc_profile', None)
        im.save(p, optimize=True, icc_profile=None)
    elif p.suffix.lower() in ('.jpg', '.jpeg'):
        im = Image.open(p).convert('RGB')
        im.save(p, quality=92, optimize=True, icc_profile=None)
`]);

globalThis.console.log('Generated optimized Vector Vault sprite/UI assets in', SPRITE_DIR);
