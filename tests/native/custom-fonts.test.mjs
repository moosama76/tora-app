import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {validateWoff2} from '../../scripts/lean/native/media-validate.mjs';
import {registerSource} from '../../scripts/lean/native/assets.mjs';
import {inspectMedia} from '../../scripts/lean/native/asset-catalog.mjs';
import {exportBudget} from '../../scripts/lean/native/export-budget.mjs';

function woff2Fixture() {
  const bytes = Buffer.alloc(52);
  bytes.write('wOF2', 0, 'ascii');
  bytes.writeUInt32BE(0x00010000, 4);
  bytes.writeUInt32BE(bytes.length, 8);
  bytes.writeUInt16BE(1, 12);
  bytes.writeUInt32BE(44, 16);
  bytes.writeUInt32BE(2, 20);
  bytes[48] = 1;
  bytes[49] = 16;
  bytes[50] = 1;
  return bytes;
}

test('bounded WOFF2 validation rejects malformed directories and decompression bombs', () => {
  const valid = woff2Fixture();
  assert.deepEqual(validateWoff2(valid), {numTables: 1, sfntBytes: 44, compressedBytes: 2, deliveryBytes: 52});
  const mutations = [
    bytes => bytes.write('NOPE', 0, 'ascii'),
    bytes => bytes.writeUInt32BE(bytes.length - 1, 8),
    bytes => bytes.writeUInt16BE(65, 12),
    bytes => bytes.writeUInt32BE(2 * 1024 * 1024 + 1, 16),
    bytes => bytes.writeUInt32BE(100, 20),
    bytes => { bytes[49] = 0x80; },
  ];
  for (const mutate of mutations) {
    const bytes = woff2Fixture(); mutate(bytes);
    assert.throws(() => validateWoff2(bytes), /E_FONT_WOFF2_MALFORMED/);
  }
  assert.throws(() => validateWoff2(valid.subarray(0, 47)), /E_FONT_WOFF2_MALFORMED/);
  assert.throws(() => validateWoff2(Buffer.alloc(256001)), /E_FONT_WOFF2_MALFORMED/);
});

test('WOFF2 upload preserves verified bytes and reports media and font budget facts', async t => {
  const root = await mkdtemp(resolve('reports/custom-fonts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const bytes = woff2Fixture();
  const record = await registerSource(root, {id: 'brand-font', mime: 'font/woff2', data: bytes.toString('base64'), rights: 'Deterministic structural fixture'});
  assert.equal(record.mime, 'font/woff2');
  assert.equal(record.bytes, bytes.length);
  assert.deepEqual(await readFile(resolve(root, 'sources/assets', record.hash.slice(7))), bytes);
  const media = inspectMedia(bytes, 'font/woff2');
  assert.equal(media.sfntBytes, 44);
  assert.equal(media.compressedBytes, 2);
  const budget = exportBudget(
    {components: [], gameplay: [], events: [], eventBindings: [], assets: []},
    [{...record, data: bytes.toString('base64')}],
    '',
    {maxBytes: 2000000},
    1000,
    1000,
  );
  assert.equal(budget.fontBytes, bytes.length);
  await assert.rejects(registerSource(root, {id:'bad-notice',mime:'font/woff2',data:bytes.toString('base64'),rights:'a'.repeat(6145)}), /E_NATIVE_ASSET/);
  await assert.rejects(registerSource(root, {id:'bad-notice',mime:'image/png',data:bytes.toString('base64'),rights:'a'.repeat(2049)}), /E_NATIVE_ASSET$/);
  await assert.rejects(registerSource(root, {id: 'bad-font', mime: 'font/woff2', data: bytes.subarray(0, 47).toString('base64'), rights: 'Bad fixture'}), /E_NATIVE_ASSET_DECODE/);
  await assert.rejects(registerSource(root, {id: 'large-font', mime: 'font/woff2', data: Buffer.alloc(256001).toString('base64'), rights: 'Oversize fixture'}), /E_NATIVE_ASSET_SIZE/);
});
