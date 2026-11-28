/* global btoa,Image,TextDecoder */
// Decodes the embedded, static glTF subset validated by the native packer.
import {
  Bone, Box3, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, Color, DoubleSide,
  FrontSide, Group, LinearFilter, LinearMipmapLinearFilter, LinearMipmapNearestFilter,
  Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, MirroredRepeatWrapping,
  NearestFilter, NearestMipmapLinearFilter, NearestMipmapNearestFilter, NoColorSpace,
  Quaternion, RepeatWrapping, Skeleton, SkinnedMesh, SRGBColorSpace, Texture, Vector2, Vector3,
} from 'three';

const arrays = {5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5126: Float32Array};
const sizes = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16};
const attributes = {POSITION: 'position', NORMAL: 'normal', COLOR_0: 'color', TEXCOORD_0: 'uv', JOINTS_0: 'skinIndex', WEIGHTS_0: 'skinWeight'};
const wrapping = {33071: ClampToEdgeWrapping, 33648: MirroredRepeatWrapping, 10497: RepeatWrapping};
const filters = {9728: NearestFilter, 9729: LinearFilter, 9984: NearestMipmapNearestFilter,
  9985: LinearMipmapNearestFilter, 9986: NearestMipmapLinearFilter, 9987: LinearMipmapLinearFilter};

function check(value) {
  if (!value) throw Error('E_MODEL_CORRUPT');
}

function attribute(bin, view, accessor) {
  const ArrayType = arrays[accessor.componentType], size = sizes[accessor.type];
  check(ArrayType && size && view && !accessor.sparse);
  const unit = ArrayType.BYTES_PER_ELEMENT, packed = size * unit;
  const stride = view.byteStride ?? packed, offset = accessor.byteOffset ?? 0;
  const start = (view.byteOffset ?? 0) + offset, count = accessor.count;
  check(Number.isSafeInteger(count) && count > 0 && offset >= 0 && start >= 0 &&
    stride >= packed && stride % unit === 0 && start % unit === 0 &&
    offset + (count - 1) * stride + packed <= view.byteLength &&
    start + (count - 1) * stride + packed <= bin.length);
  const scalars = new ArrayType(bin.buffer, bin.byteOffset + start, ((count - 1) * stride + packed) / unit);
  if (stride === packed) return new BufferAttribute(scalars, size, !!accessor.normalized);
  // Release padding and interleaved siblings without changing the integer GPU format.
  const out = new ArrayType(count * size);
  for (let i = 0; i < count; i++) {
    const at = i * stride / unit;
    out.set(scalars.subarray(at, at + size), i * size);
  }
  return new BufferAttribute(out, size, !!accessor.normalized);
}

function embeddedImage(bytes, mime, complete) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const image = new Image();
  image.onload = () => complete(true);
  image.onerror = () => complete(false);
  image.src = 'data:' + mime + ';base64,' + btoa(binary);
  return image;
}

export function parseGlb(bytes, onTextureReady) {
  check(bytes.byteLength >= 28 && bytes.byteLength <= 700000);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = offset => view.getUint32(offset, true);
  check(word(0) === 0x46546c67 && word(4) === 2 && word(8) === bytes.byteLength && word(16) === 0x4e4f534a);
  const binAt = 20 + word(12);
  check(binAt % 4 === 0 && binAt + 8 <= bytes.byteLength && word(binAt + 4) === 0x004e4942 &&
    word(binAt) === bytes.byteLength - binAt - 8);
  const gltf = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(20, binAt)));
  check(gltf.asset?.version === '2.0' && gltf.buffers?.length === 1 && gltf.buffers[0].uri === undefined &&
    (gltf.skins?.length ?? 0) <= 4 && (gltf.animations?.length ?? 0) <= 16);
  const bin = bytes.subarray(binAt + 8);
  const textureCache = new Map(), images = new Map(), accessors = new Map(), nodesByName = new Map();
  const geometries = new Set(), materials = new Set();
  function accessor(id) {
    if (!accessors.has(id)) {
      const a = gltf.accessors[id];
      accessors.set(id, attribute(bin, gltf.bufferViews[a.bufferView], a));
    }
    return accessors.get(id);
  }
  function texture(info, colorSpace) {
    if (!info) return null;
    const transform = info.extensions?.KHR_texture_transform ?? {};
    check((transform.texCoord ?? info.texCoord ?? 0) === 0);
    const key = JSON.stringify([info.index, colorSpace, transform]);
    if (textureCache.has(key)) return textureCache.get(key);
    const def = gltf.textures[info.index], source = gltf.images[def.source], sampler = gltf.samplers?.[def.sampler] ?? {};
    const tex = new Texture();
    tex.colorSpace = colorSpace;
    tex.flipY = false;
    tex.wrapS = wrapping[sampler.wrapS ?? 10497];
    tex.wrapT = wrapping[sampler.wrapT ?? 10497];
    tex.magFilter = filters[sampler.magFilter ?? 9729];
    tex.minFilter = filters[sampler.minFilter ?? 9987];
    if (transform.offset) tex.offset.fromArray(transform.offset);
    if (transform.scale) tex.repeat.fromArray(transform.scale);
    tex.rotation = transform.rotation ?? 0;
    textureCache.set(key, tex);
    if (!images.has(def.source)) {
      const imageView = gltf.bufferViews[source.bufferView], start = imageView?.byteOffset ?? 0;
      check(imageView && !source.uri && ['image/png', 'image/jpeg'].includes(source.mimeType) &&
        start + imageView.byteLength <= bin.length);
      const entry = {textures: [], ready: false, failed: false};
      images.set(def.source, entry);
      entry.image = embeddedImage(bin.subarray(start, start + imageView.byteLength), source.mimeType, ok => {
        entry.ready = true;
        entry.failed = !ok;
        if (ok) for (const t of entry.textures) t.needsUpdate = true;
        onTextureReady?.();
      });
    }
    const entry = images.get(def.source);
    tex.image = entry.image;
    entry.textures.push(tex);
    if (entry.ready && !entry.failed) tex.needsUpdate = true;
    return tex;
  }

  const materialCache = new Map();
  function material(index, vertexColors) {
    const key = String(index) + '/' + vertexColors;
    if (materialCache.has(key)) return materialCache.get(key);
    const def = gltf.materials?.[index] ?? {}, pbr = def.pbrMetallicRoughness ?? {};
    const base = pbr.baseColorFactor ?? [1, 1, 1, 1], alpha = def.alphaMode ?? 'OPAQUE';
    const params = {name: def.name ?? '', color: new Color().fromArray(base), vertexColors,
      map: texture(pbr.baseColorTexture, SRGBColorSpace), side: def.doubleSided ? DoubleSide : FrontSide,
      opacity: alpha === 'OPAQUE' ? 1 : base[3], transparent: alpha === 'BLEND',
      depthWrite: alpha !== 'BLEND', alphaTest: alpha === 'MASK' ? (def.alphaCutoff ?? 0.5) : 0};
    let mat;
    if (def.extensions?.KHR_materials_unlit) mat = new MeshBasicMaterial(params);
    else {
      const orm = texture(pbr.metallicRoughnessTexture, NoColorSpace);
      mat = new MeshStandardMaterial({...params, roughness: pbr.roughnessFactor ?? 1,
        metalness: pbr.metallicFactor ?? 1, roughnessMap: orm, metalnessMap: orm,
        normalMap: texture(def.normalTexture, NoColorSpace), normalScale: new Vector2().setScalar(def.normalTexture?.scale ?? 1),
        aoMap: texture(def.occlusionTexture, NoColorSpace), aoMapIntensity: def.occlusionTexture?.strength ?? 1,
        emissive: new Color().fromArray(def.emissiveFactor ?? [0, 0, 0]),
        emissiveMap: texture(def.emissiveTexture, SRGBColorSpace),
        emissiveIntensity: def.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1});
      // Without supplied tangents, Three derives a basis in its default (+Y) texture convention.
      mat.normalScale.y *= -1;
    }
    materials.add(mat);
    materialCache.set(key, mat);
    return mat;
  }

  const meshes = gltf.meshes.map(mesh => mesh.primitives.map(p => {
    check((p.mode ?? 4) === 4 && p.attributes.POSITION !== undefined && !p.targets);
    const geo = new BufferGeometry();
    for (const [semantic, id] of Object.entries(p.attributes)) {
      check(Object.hasOwn(attributes, semantic));
      geo.setAttribute(attributes[semantic], accessor(id));
    }
    if (p.indices !== undefined) geo.setIndex(accessor(p.indices));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    geometries.add(geo);
    return {geo, mat: material(p.material, !!geo.attributes.color)};
  }));
  const jointIndices = new Set();
  for (const s of gltf.skins ?? []) for (const j of s.joints ?? []) jointIndices.add(j);
  const root = new Group(), visited = new Set(), nodesByIndex = new Map(), skinnedMeshes = [];
  function node(index, parent) {
    check(!visited.has(index) && visited.size < 128);
    visited.add(index);
    const def = gltf.nodes[index], obj = jointIndices.has(index) ? new Bone() : new Group();
    obj.name = def.name ?? '';
    obj.userData.gltfNodeIndex = index;
    nodesByIndex.set(index, obj);
    if (obj.name && !nodesByName.has(obj.name)) nodesByName.set(obj.name, obj);
    if (def.matrix) obj.matrix.fromArray(def.matrix).decompose(obj.position, obj.quaternion, obj.scale);
    else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    parent.add(obj);
    if (def.mesh !== undefined) {
      for (const {geo, mat} of meshes[def.mesh]) {
        if (def.skin !== undefined) {
          const sm = new SkinnedMesh(geo, mat);
          sm.userData.gltfSkinIndex = def.skin;
          obj.add(sm);
          skinnedMeshes.push(sm);
        } else {
          obj.add(new Mesh(geo, mat));
        }
      }
    }
    for (const id of def.children ?? []) node(id, obj);
  }
  for (const index of gltf.scenes[gltf.scene ?? 0].nodes ?? []) node(index, root);
  root.updateMatrixWorld(true);
  const skins = (gltf.skins ?? []).map(skinDef => {
    const joints = skinDef.joints ?? [];
    check(joints.length > 0 && joints.length <= 64);
    let inverseBindMatrices;
    if (skinDef.inverseBindMatrices !== undefined) {
      const arr = accessor(skinDef.inverseBindMatrices).array;
      inverseBindMatrices = Array.from({length: joints.length}, (_, i) => new Matrix4().fromArray(arr, i * 16));
    } else {
      inverseBindMatrices = joints.map(() => new Matrix4());
    }
    return {joints, inverseBindMatrices};
  });
  for (const sm of skinnedMeshes) {
    const skin = skins[sm.userData.gltfSkinIndex];
    check(skin);
    const bones = skin.joints.map(j => nodesByIndex.get(j));
    check(bones.every(Boolean));
    sm.bind(new Skeleton(bones, skin.inverseBindMatrices.map(m => m.clone())), new Matrix4());
  }
  const animations = [], animationsByName = new Map();
  for (const [clipIdx, anim] of (gltf.animations ?? []).entries()) {
    const name = anim.name || ('clip_' + clipIdx);
    const tracks = [];
    let duration = 0;
    for (const ch of anim.channels ?? []) {
      const nodeIndex = ch.target?.node, path = ch.target?.path;
      if (nodeIndex === undefined || !['translation', 'rotation', 'scale'].includes(path)) continue;
      const sampler = anim.samplers?.[ch.sampler];
      check(sampler);
      const interp = sampler.interpolation ?? 'LINEAR';
      check(interp === 'LINEAR' || interp === 'STEP');
      const times = accessor(sampler.input).array;
      const values = accessor(sampler.output).array;
      if (times.length) duration = Math.max(duration, times[times.length - 1]);
      tracks.push({nodeIndex, path, interp, times, values});
    }
    const clip = {name, duration, tracks};
    animations.push(clip);
    if (!animationsByName.has(name)) animationsByName.set(name, clip);
  }
  return {root, nodesByName, skins, animations, animationsByName, geometries, materials, textures: textureCache,
    imageStatus() {
      let texturesPending = 0, textureErrors = 0;
      for (const image of images.values()) {
        if (!image.ready) texturesPending++;
        if (image.failed) textureErrors++;
      }
      return {texturesPending, textureErrors};
    }};
}

function customMaterial(source, opts, external) {
  const mode = opts.materialMode ?? 'asset';
  const matches = !opts.overrideMaterialName || source.name === opts.overrideMaterialName;
  const override = matches && Object.keys(external).length > 0;
  if (mode === 'asset' && !override && (opts.opacity ?? 1) === 1 &&
      (!opts.tintColor || opts.tintColor === '#ffffff') && (opts.roughnessScale ?? 1) === 1 &&
      (opts.metalnessScale ?? 1) === 1) return source;
  const ctor = {lambert: MeshLambertMaterial, unlit: MeshBasicMaterial, standard: MeshStandardMaterial}[mode];
  let mat;
  if (!ctor || source.constructor === ctor) mat = source.clone();
  else {
    mat = new ctor();
    for (const key of ['name', 'map', 'alphaTest', 'transparent', 'opacity', 'side', 'depthWrite', 'vertexColors',
      'roughness', 'metalness', 'roughnessMap', 'metalnessMap', 'normalMap', 'aoMap', 'aoMapIntensity', 'emissiveMap', 'emissiveIntensity']) {
      if (key in mat && key in source) mat[key] = source[key];
    }
    for (const key of ['color', 'emissive', 'normalScale']) if (mat[key] && source[key]) mat[key].copy(source[key]);
  }
  if (opts.tintColor) mat.color.multiply(new Color(opts.tintColor));
  mat.opacity *= opts.opacity ?? 1;
  if (mat.opacity < 1 && (opts.opacity ?? 1) < 1) { mat.transparent = true; mat.depthWrite = false; }
  if (mat.isMeshStandardMaterial) {
    mat.roughness = Math.min(1, mat.roughness * (opts.roughnessScale ?? 1));
    mat.metalness = Math.min(1, mat.metalness * (opts.metalnessScale ?? 1));
  }
  if (override) {
    if (external.texture) mat.map = external.texture;
    if (external.normalMap && 'normalMap' in mat) mat.normalMap = external.normalMap;
    if (external.emissiveMap && 'emissiveMap' in mat) mat.emissiveMap = external.emissiveMap;
  }
  return mat;
}

export function cloneModelTemplate(template, opts = {}, externalTextures = {}) {
  const source = opts.subNode ? template.nodesByName.get(opts.subNode) : template.root;
  if (!source) throw Error('E_MODEL_SUBNODE ' + opts.subNode);
  const model = source.clone(true), root = new Group(), remapped = new Map();
  if (opts.subNode) {
    // Keep the authored orientation and inherited scale while placing the selected part at its own pivot.
    model.position.set(0, 0, 0);
    if (source.parent) {
      const parentBasis = source.parent.matrixWorld.clone().setPosition(0, 0, 0);
      model.updateMatrix();
      model.matrix.premultiply(parentBasis);
      model.matrixAutoUpdate = false;
    }
  }
  root.add(model);
  const clonedByIndex = new Map(), clonedSkinned = [];
  model.traverse(obj => {
    if (obj.userData?.gltfNodeIndex !== undefined) clonedByIndex.set(obj.userData.gltfNodeIndex, obj);
    if (!obj.isMesh) return;
    const original = obj.material;
    if (!remapped.has(original)) remapped.set(original, customMaterial(original, opts, externalTextures));
    obj.material = remapped.get(original);
    obj.castShadow = !!opts.castShadow;
    obj.receiveShadow = !!opts.receiveShadow;
    if (obj.isSkinnedMesh && obj.userData?.gltfSkinIndex !== undefined) clonedSkinned.push(obj);
  });
  if (clonedSkinned.length) {
    root.updateMatrixWorld(true);
    for (const sm of clonedSkinned) {
      const skin = template.skins?.[sm.userData.gltfSkinIndex];
      if (!skin) continue;
      const bones = skin.joints.map(j => clonedByIndex.get(j)).filter(Boolean);
      if (bones.length === skin.joints.length) {
        sm.bind(new Skeleton(bones, skin.inverseBindMatrices.map(m => m.clone())), new Matrix4());
      }
    }
  }
  root.userData.clonedByIndex = clonedByIndex;
  root.userData.template = template;
  const box = new Box3().setFromObject(root, true);
  if (!box.isEmpty()) {
    const size = box.getSize(new Vector3()), pivot = new Vector3();
    const maxSide = Math.max(size.x, size.y, size.z);
    if (opts.pivotMode === 'center' || opts.pivotMode === 'bottom-center') {
      box.getCenter(pivot);
      if (opts.pivotMode === 'bottom-center') pivot.y = box.min.y;
    }
    if (opts.normalizeSize > 0 && maxSide > 0) root.scale.setScalar(opts.normalizeSize / maxSide);
    root.position.copy(pivot).multiplyScalar(-root.scale.x);
    root.userData.modelBounds = {width: size.x * root.scale.x, height: size.y * root.scale.y, depth: size.z * root.scale.z};
  }
  return root;
}

const _vA = new Vector3(), _vB = new Vector3(), _qA = new Quaternion(), _qB = new Quaternion();

function sampleTrack(track, t, outVec, outQuat) {
  const times = track.times, vals = track.values, n = times.length;
  const stride = track.path === 'rotation' ? 4 : 3;
  if (n === 0) return;
  let i0 = 0, i1 = 0, u = 0;
  if (n > 1 && t > times[0]) {
    if (t >= times[n - 1]) { i0 = i1 = n - 1; }
    else {
      let lo = 0, hi = n - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= t) lo = mid; else hi = mid;
      }
      i0 = lo; i1 = hi;
      u = track.interp === 'STEP' ? 0 : (t - times[i0]) / Math.max(1e-8, times[i1] - times[i0]);
    }
  }
  const o0 = i0 * stride, o1 = i1 * stride;
  if (track.path === 'rotation') {
    _qA.set(vals[o0], vals[o0 + 1], vals[o0 + 2], vals[o0 + 3]);
    if (i0 === i1 || u === 0) { outQuat.copy(_qA); return; }
    _qB.set(vals[o1], vals[o1 + 1], vals[o1 + 2], vals[o1 + 3]);
    outQuat.copy(_qA).slerp(_qB, u);
  } else {
    _vA.set(vals[o0], vals[o0 + 1], vals[o0 + 2]);
    if (i0 === i1 || u === 0) { outVec.copy(_vA); return; }
    _vB.set(vals[o1], vals[o1 + 1], vals[o1 + 2]);
    outVec.copy(_vA).lerp(_vB, u);
  }
}

function foldedTime(rawTime, duration, loop) {
  if (duration <= 0) return 0;
  if (loop === 'once') return Math.min(duration, Math.max(0, rawTime));
  if (loop === 'pingpong') {
    const cycle = duration * 2;
    const m = ((rawTime % cycle) + cycle) % cycle;
    return m <= duration ? m : cycle - m;
  }
  return ((rawTime % duration) + duration) % duration;
}

export function createModelAnimator(modelRoot) {
  const template = modelRoot?.userData?.template;
  const nodes = modelRoot?.userData?.clonedByIndex;
  if (!template?.animations?.length || !nodes) return null;
  const restPose = new Map();
  for (const clip of template.animations) {
    for (const tr of clip.tracks) {
      const obj = nodes.get(tr.nodeIndex);
      if (obj && !restPose.has(tr.nodeIndex)) {
        restPose.set(tr.nodeIndex, {pos: obj.position.clone(), quat: obj.quaternion.clone(), scl: obj.scale.clone()});
      }
    }
  }
  const restoreRest = () => {
    for (const [idx, rest] of restPose) {
      const obj = nodes.get(idx);
      if (!obj) continue;
      obj.position.copy(rest.pos);
      obj.quaternion.copy(rest.quat);
      obj.scale.copy(rest.scl);
    }
  };
  let active = null, prev = null, fadeElapsed = 0, fadeDuration = 0;
  const scratchV = new Vector3(), scratchQ = new Quaternion();
  const applyPose = () => {
    restoreRest();
    const alpha = prev && fadeDuration > 0 ? Math.min(1, fadeElapsed / fadeDuration) : 1;
    if (prev && alpha < 1) {
      const pt = foldedTime(prev.time, prev.clip.duration, prev.loop);
      for (const tr of prev.clip.tracks) {
        const obj = nodes.get(tr.nodeIndex);
        if (!obj) continue;
        sampleTrack(tr, pt, scratchV, scratchQ);
        if (tr.path === 'translation') obj.position.copy(scratchV);
        else if (tr.path === 'rotation') obj.quaternion.copy(scratchQ);
        else if (tr.path === 'scale') obj.scale.copy(scratchV);
      }
    }
    if (active) {
      const ct = foldedTime(active.time, active.clip.duration, active.loop);
      for (const tr of active.clip.tracks) {
        const obj = nodes.get(tr.nodeIndex);
        if (!obj) continue;
        sampleTrack(tr, ct, scratchV, scratchQ);
        if (tr.path === 'translation') { if (alpha < 1) obj.position.lerp(scratchV, alpha); else obj.position.copy(scratchV); }
        else if (tr.path === 'rotation') { if (alpha < 1) obj.quaternion.slerp(scratchQ, alpha); else obj.quaternion.copy(scratchQ); }
        else if (tr.path === 'scale') { if (alpha < 1) obj.scale.lerp(scratchV, alpha); else obj.scale.copy(scratchV); }
      }
    }
  };
  return {
    play(clipName, {loop = 'repeat', speed = 1, fadeSeconds = 0.15, restart = false, startTime = 0} = {}) {
      const clip = clipName ? template.animationsByName.get(clipName) : template.animations[0];
      if (!clip) return false;
      if (active?.clip === clip && !restart && active.playing) {
        active.loop = loop;
        active.speed = speed;
        return true;
      }
      prev = active && fadeSeconds > 0 ? {...active} : null;
      fadeDuration = prev ? fadeSeconds : 0;
      fadeElapsed = 0;
      active = {clip, loop, speed, time: startTime, playing: true, ended: false};
      applyPose();
      return true;
    },
    step(dt, onEnd) {
      if (!active || !active.playing) return false;
      const stepDt = Math.max(0, dt);
      if (prev && fadeDuration > 0) {
        prev.time += stepDt * prev.speed;
        fadeElapsed += stepDt;
        if (fadeElapsed >= fadeDuration) { prev = null; fadeDuration = 0; }
      }
      active.time += stepDt * active.speed;
      let finishedClip = null;
      if (active.loop === 'once' && active.clip.duration > 0 && active.time >= active.clip.duration) {
        active.time = active.clip.duration;
        active.playing = false;
        if (!active.ended) { active.ended = true; finishedClip = active.clip.name; }
      }
      applyPose();
      if (finishedClip) onEnd?.(finishedClip);
      return true;
    },
    reset() {
      active = null; prev = null; fadeElapsed = 0; fadeDuration = 0;
      restoreRest();
    },
    snapshot() {
      return {
        clip: active?.clip?.name ?? null,
        time: active ? Number(active.time.toFixed(4)) : 0,
        playing: Boolean(active?.playing),
        loop: active?.loop ?? 'repeat',
        clips: template.animations.map(c => c.name),
      };
    },
  };
}
