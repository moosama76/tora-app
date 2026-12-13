import {createHash} from 'node:crypto';
import {URL} from 'node:url';
import {createZip} from './zip.mjs';
import {mapWithConcurrency} from './concurrency.mjs';

// Only KayKit's published free editions. Do not accept arbitrary GitHub URLs,
// other branches, forks, or the paid EXTRA and SOURCE collections.
const kayKitPacks = new Map([
 ['Character-Pack-Adventures', 'fantasy adventurers heroes knight mage rogue barbarian'],
 ['Character-Pack-Skeletons', 'fantasy enemy undead warrior'],
 ['City-Builder-Bits', 'buildings houses roads urban town'],
 ['Dungeon-Remastered', 'fantasy castle stone walls floor door treasure chest'],
 ['Furniture-Bits', 'house interior wooden chair table bed sofa shelf'],
 ['Halloween-Bits', 'cemetery haunted graveyard pumpkin spooky horror'],
 ['Medieval-Hexagon-Pack', 'fantasy tiles terrain map island water ship hex'],
 ['Prototype-Bits', 'platformer obstacle blocks coins'],
 ['Restaurant-Bits', 'food kitchen dining cafe chair table'],
 ['Space-Base-Bits', 'science fiction sci-fi astronaut station rocket'],
].map(([name, tags]) => ['KayKit-' + name + '-1.0', tags]));
const kaySource = repo => 'https://github.com/KayKit-Game-Assets/' + repo;
const kayZip = repo => 'https://codeload.github.com/KayKit-Game-Assets/' + repo + '/zip/refs/heads/main';
const metaSource = 'https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/';
const metaRaw = 'https://raw.githubusercontent.com/facebookincubator/Meta-open-sound/main/systems/instruments/';
const metaInstruments = new Map([
 ['meta-piano', 'piano keyboard upright'],
 ['meta-steel-guitar', 'steel guitar acoustic strings plucked'],
 ['meta-nylon-guitar', 'nylon guitar classical acoustic strings plucked'],
]);
const phSource = 'https://polyhaven.com/a/';
const phApi = 'https://api.polyhaven.com/';
const phPolicy = 'https://polyhaven.com/llms.txt';
const phCdn = 'https://dl.polyhaven.org/file/ph-assets/';
const phSlug = /^[A-Za-z0-9_-]{1,100}$/;
export const polyHavenCredit = 'Powered by Poly Haven';
export const polyHavenLicenseEvidence = 'policy:' + phPolicy + ' (https://polyhaven.com/license)';

export function providerForSource(url) {
 if (url.href.startsWith(phSource) && phSlug.test(url.href.slice(phSource.length))) return 'polyhaven';
 const repo = url.pathname.split('/').pop();
 if (metaInstruments.has(repo) && url.href === metaSource + repo) return 'meta-open-sound';
 if (kayKitPacks.has(repo) && url.href === kaySource(repo)) return 'kaykit';
}

// Internal API and archive routes are never accepted as user-facing sources.
export function isProviderTransfer(url) {
 const href = url.href;
 if (href.startsWith(metaRaw)) {
  const [id, ...path] = href.slice(metaRaw.length).split('/');
  return metaInstruments.has(id) && /^(?:LICENSE|SHA256SUMS|manifest\.json|ogg\/INS[A-Za-z0-9_]{1,100}\.ogg)$/.test(path.join('/'));
 }
 if (href === phPolicy) return true;
 if (href.startsWith(phApi)) return /^(?:(?:info|files)\/[A-Za-z0-9_-]{1,100}|assets\?type=(?:models|textures)|search\?q=[^&#]+&t=(?:models|textures))$/.test(href.slice(phApi.length));
 if (href.startsWith(phCdn)) return /^(?:Models|Textures)\/(?:gltf|jpg|png)\/[1248]k\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(?:gltf|bin|jpg|png)$/.test(href.slice(phCdn.length));
 const repo = url.pathname.split('/')[2];
 return kayKitPacks.has(repo) && href === kayZip(repo);
}

export function searchKayKit(words) {
 return [...kayKitPacks].filter(([repo, tags]) => words.every(word => (repo.toLowerCase() + ' ' + tags).includes(word)))
  .slice(0, 6).map(([repo]) => ({provider:'kaykit', kindHint:'mesh', sourceUrl:kaySource(repo)}));
}

export function searchInstruments(words) {
 return [...metaInstruments].filter(([, tags]) => words.every(word => ('meta open sound music audio instrument sample note ' + tags).includes(word)))
  .map(([id]) => ({provider:'meta-open-sound', kindHint:'audio', sourceUrl:metaSource + id}));
}

function parseJson(bytes) {
 try { return JSON.parse(bytes.toString('utf8')); }
 catch (error) { throw Error('E_REMOTE_ASSET_FETCH', {cause:error}); }
}

async function fetchJson(download, url) {
 return parseJson((await download(url)).bytes);
}

export async function searchPolyHaven(download, query, type) {
 const suffix = query ? 'search?q=' + encodeURIComponent(query) + '&t=' + type : 'assets?type=' + type;
 const data = await fetchJson(download, phApi + suffix);
 if (!data || typeof data !== 'object' || Array.isArray(data) || query && (!Array.isArray(data.results) || data.type !== type)) throw Error('E_REMOTE_ASSET_FETCH');
 const slugs = query ? data.results.map(entry => entry?.slug) : Object.keys(data);
 return slugs.filter(slug => typeof slug === 'string' && phSlug.test(slug)).slice(0, 6)
  .map(slug => ({provider:'polyhaven', kindHint:type === 'models' ? 'mesh' : 'sprite', sourceUrl:phSource + slug, credit:polyHavenCredit}));
}

// Snapshot the explicit grant in the provider's machine-readable policy. Fail
// closed if terms change, the asset has its own conflicting terms or authors
// are missing. The same check runs on every cache read.
const cc0Grant = '- [License](https://polyhaven.com/license): every asset is CC0. Use it for anything, commercial included, with no attribution required.';
export function verifyPolyHavenEvidence(source, evidence) {
 const {sourceUrl, policyUrl, grant, info} = JSON.parse(evidence);
 if (sourceUrl !== source.href || policyUrl !== phPolicy || grant !== cc0Grant ||
     ![1, 2].includes(info?.type) || typeof info.name !== 'string' || !info.name ||
     info.license !== undefined && !['CC0', 'CC0-1.0'].includes(info.license) ||
     !info.authors || typeof info.authors !== 'object' || Array.isArray(info.authors)) throw Error('E_ASSET_LICENSE_UNVERIFIED');
 const author = Object.keys(info.authors).join(', ');
 if (!author.trim() || author.length > 256 || [...author].some(char => char.charCodeAt(0) < 32)) throw Error('E_ASSET_LICENSE_UNVERIFIED');
 return {author, title:info.name};
}

function selectParts(slug, type, manifest, matches, filtered, maxFiles) {
 const model = type === 2;
 let parts;
 if (model) {
  const root = manifest?.gltf?.['1k']?.gltf, name = slug + '_1k.gltf';
  if (!root || !matches(name)) throw Error('E_REMOTE_ASSET_NOT_FOUND');
  parts = [[name, root], ...Object.entries(root.include ?? {})];
 } else {
  // Default to the albedo. Explicit filename filters can target other maps.
  const maps = filtered ? Object.values(manifest ?? {}) : [manifest?.Diffuse];
  parts = maps.map(map => map?.['1k']?.jpg).filter(file => typeof file?.url === 'string')
   .map(file => [file.url.split('/').pop(), file]).filter(([name]) => matches(name)).slice(0, maxFiles);
 }
 if (!parts.length) throw Error('E_REMOTE_ASSET_NOT_FOUND');
 if (parts.length > 16) throw Error('E_REMOTE_ASSET_SIZE');
 const names = new Set();
 let size = 0;
 for (const [name, file] of parts) {
  if (name.length > 240 || !/^(?:textures\/)?[A-Za-z0-9_-]+\.(?:bin|gltf|jpg|png)$/.test(name) || names.has(name.toLowerCase())) throw Error('E_REMOTE_ASSET_ARCHIVE');
  names.add(name.toLowerCase());
  let url;
  try { url = new URL(file?.url); } catch { throw Error('E_REMOTE_ASSET_ORIGIN'); }
  if (!isProviderTransfer(url) || !url.href.startsWith(phCdn + (model ? 'Models/' : 'Textures/')) ||
      !url.href.endsWith('/' + slug + '/' + name.split('/').pop())) throw Error('E_REMOTE_ASSET_ORIGIN');
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || (size += file.size) > 12 * 1024 * 1024) throw Error('E_REMOTE_ASSET_SIZE');
  if (!/^[a-f0-9]{32}$/.test(file.md5)) throw Error('E_REMOTE_ASSET_ARCHIVE');
 }
 return parts;
}

// Meta Open Sound is a mixed-license repository. Restrict raw files to
// specific instrument collections and require collection-level CC0 evidence.
function instrumentHashes(sums) {
 const hashes = new Map();
 for (const line of sums.toString('utf8').split(/\r?\n/)) {
  if (!line) continue;
  const pair = /^([a-f0-9]{64}) {2}(.+)$/.exec(line);
  if (!pair || hashes.has(pair[2])) throw Error('E_REMOTE_ASSET_ARCHIVE');
  hashes.set(pair[2], pair[1]);
 }
 return hashes;
}

function instrumentManifest(source, bytes) {
 const manifest = parseJson(bytes), id = source.pathname.split('/').pop();
 if (manifest?.id !== id || manifest.category !== 'instruments' || manifest.license !== 'CC0-1.0' ||
     manifest.ogg_dir !== 'ogg' || !Array.isArray(manifest.samples)) throw Error('E_ASSET_LICENSE_UNVERIFIED');
 const paths = manifest.samples.map(item => item?.file)
  .filter(name => typeof name === 'string' && /^INS[A-Za-z0-9_]{1,100}\.wav$/.test(name))
  .map(name => 'ogg/' + name.slice(0, -4) + '.ogg');
 return {paths, title:manifest.name};
}

export function verifyInstrumentArchive(source, entries) {
 const byName = new Map(entries.map(({name, bytes}) => [name, bytes]));
 const hashes = instrumentHashes(byName.get('SHA256SUMS'));
 const {paths} = instrumentManifest(source, byName.get('manifest.json'));
 for (const {name, bytes} of entries) {
  if (name === 'SHA256SUMS') continue;
  if (name !== 'LICENSE' && name !== 'manifest.json' && !paths.includes(name)) throw Error('E_ASSET_LICENSE_UNVERIFIED');
  if (createHash('sha256').update(bytes).digest('hex') !== hashes.get(name)) throw Error('E_REMOTE_ASSET_ARCHIVE');
 }
}

async function fetchInstrument(source, {download, kind, matches, filtered, maxFiles, verifyCc0Evidence}) {
 if (kind && kind !== 'audio') throw Error('E_REMOTE_ASSET_NOT_FOUND');
 const id = source.pathname.split('/').pop(), base = metaRaw + id + '/';
 const sums = (await download(base + 'SHA256SUMS')).bytes, hashes = instrumentHashes(sums);
 const checked = async name => {
  if (!hashes.has(name)) throw Error('E_REMOTE_ASSET_ARCHIVE');
  const {bytes} = await download(base + name, {maxBytes:1_000_000});
  if (createHash('sha256').update(bytes).digest('hex') !== hashes.get(name)) throw Error('E_REMOTE_ASSET_ARCHIVE');
  return {name, bytes};
 };
 const [license, metadata] = await Promise.all([checked('LICENSE'), checked('manifest.json')]);
 verifyCc0Evidence(license.bytes.toString('utf8'));
 const {paths, title} = instrumentManifest(source, metadata.bytes);
 const selected = paths.filter(name => filtered ? matches(name) : name.includes('_C4_'))
  .slice(0, filtered ? Math.min(maxFiles, 8) : 1);
 if (!selected.length) throw Error('E_REMOTE_ASSET_NOT_FOUND');
 const samples = await mapWithConcurrency(selected, 3, checked);
 return {archive:createZip([license, metadata, {name:'SHA256SUMS', bytes:sums}, ...samples]), pageHtml:'', title};
}

export async function fetchProviderPack(source, options) {
 const {download, kind, matches, filtered, maxFiles, maxZipBytes} = options;
 if (providerForSource(source) === 'meta-open-sound') return fetchInstrument(source, options);
 if (providerForSource(source) === 'kaykit') {
  const repo = source.pathname.split('/').pop(), downloadUrl = kayZip(repo);
  const {bytes} = await download(downloadUrl, {maxBytes:maxZipBytes});
  return {archive:bytes, downloadUrl, pageHtml:'', title:repo};
 }
 if (providerForSource(source) !== 'polyhaven') throw Error('E_REMOTE_ASSET_ORIGIN');
 const slug = source.href.slice(phSource.length);
 const policy = (await download(phPolicy)).bytes.toString('utf8');
 const grants = policy.split(/\r?\n/).filter(line => line.startsWith('- [License]'));
 if (grants.length !== 1 || grants[0] !== cc0Grant) throw Error('E_ASSET_LICENSE_UNVERIFIED');
 const info = await fetchJson(download, phApi + 'info/' + slug);
 const pageHtml = JSON.stringify({sourceUrl:source.href, policyUrl:phPolicy, grant:grants[0], info});
 const {title} = verifyPolyHavenEvidence(source, pageHtml);
 if (kind && kind !== (info.type === 2 ? 'mesh' : 'sprite')) throw Error('E_REMOTE_ASSET_NOT_FOUND');
 const manifest = await fetchJson(download, phApi + 'files/' + slug);
 const parts = selectParts(slug, info.type, manifest, matches, filtered, maxFiles);
 const files = await mapWithConcurrency(parts, 3, async ([name, file]) => {
  const {bytes} = await download(file.url, {maxBytes:file.size});
  // MD5 is the provider's transport checksum. Tora also hashes the full
  // source archive, original inputs, masters, and delivery files with SHA-256.
  if (bytes.length !== file.size || createHash('md5').update(bytes).digest('hex') !== file.md5) throw Error('E_REMOTE_ASSET_ARCHIVE');
  return {name, bytes};
 });
 return {archive:createZip(files), pageHtml, title};
}
