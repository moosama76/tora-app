/* global atob,document,Image */
import {parseGlb, cloneModelTemplate, createModelAnimator} from './glb-loader.mjs';
import {
  Scene, Color, Fog, PerspectiveCamera, WebGLRenderer, BufferGeometry, Float32BufferAttribute,
  Mesh, InstancedMesh, Matrix4, MeshLambertMaterial, MeshStandardMaterial, MeshBasicMaterial, DirectionalLight, HemisphereLight, Group,
  BoxGeometry, CylinderGeometry, SphereGeometry, RingGeometry, CircleGeometry, Shape, Path,
  ShapeGeometry, Texture, SRGBColorSpace, Vector3, Vector2, Plane, Raycaster, PCFSoftShadowMap, DoubleSide,
  NoColorSpace, NoToneMapping, ACESFilmicToneMapping, NeutralToneMapping, DataTexture,
  EquirectangularReflectionMapping, PMREMGenerator, RepeatWrapping, Euler, Object3D, Box3,
} from 'three';

/** Creates bounded instanced draw-call batch(es) from single-material meshes in a source hierarchy. */
export function createInstancedMesh3d(source,maxVisualUnits){
 if(!source||!Number.isInteger(maxVisualUnits)||maxVisualUnits<1||maxVisualUnits>128)throw Error('E_INSTANCED_SOURCE');
 source.updateMatrixWorld(true);
 const children=[];
 source.traverse(object=>{if(object.isMesh&&!object.isSkinnedMesh&&object.geometry&&object.material&&!Array.isArray(object.material))children.push(object);});
 if(!children.length)throw Error('E_INSTANCED_SOURCE');
 const invSource=new Matrix4().copy(source.matrixWorld).invert();
 const sourceId=source.userData?.toraNodeId??source.userData?.toraRootId;
 const baseScale=source.scale.toArray();
 const buildPart=child=>{
  const relative=new Matrix4().copy(invSource).multiply(child.matrixWorld);
  const geometry=child.geometry.clone().applyMatrix4(relative);
  const mesh=new InstancedMesh(geometry,child.material,maxVisualUnits);
  mesh.count=0;mesh.frustumCulled=false;mesh.castShadow=child.castShadow;mesh.receiveShadow=child.receiveShadow;
  mesh.name='tora-crowd-swarm-3d';
  mesh.userData={...source.userData,toraInstancedSourceId:sourceId,toraBaseScale:baseScale,toraSharedMaterial:true};
  return mesh;
 };
 if(children.length===1)return buildPart(children[0]);
 const group=new Group();
 group.name='tora-crowd-swarm-3d';
 const parts=children.map(child=>{const part=buildPart(child);group.add(part);return part;});
 group.userData={...source.userData,toraInstancedSourceId:sourceId,toraBaseScale:baseScale,toraInstancedParts:parts};
 Object.defineProperty(group,'count',{get(){return parts[0]?.count??0;}});
 return group;
}

/** Uploads runner-relative transforms to an existing InstancedMesh (or multi-mesh crowd group). */
export function updateInstancedMesh3d(target,poses){
 const parts=target?.isInstancedMesh?[target]:Array.isArray(target?.userData?.toraInstancedParts)?target.userData.toraInstancedParts:null;
 if(!parts?.length)throw Error('E_INSTANCED_TARGET');
 const pose=target.userData.toraPose??new Object3D();target.userData.toraPose=pose;
 const base=target.userData.toraBaseScale??[1,1,1],count=Math.min(poses.length,parts[0].instanceMatrix.count);
 for(let index=0;index<count;index++){
  const item=poses[index],scale=item.scale??1;
  pose.position.set(item.x??0,item.y??0,item.z??0);
  pose.rotation.set(item.rx??0,item.rotationY??item.ry??0,item.rz??0);
  if(typeof scale==='number')pose.scale.set(base[0]*scale,base[1]*scale,base[2]*scale);
  else pose.scale.set(base[0]*(scale.x??scale[0]??1),base[1]*(scale.y??scale[1]??1),base[2]*(scale.z??scale[2]??1));
  pose.updateMatrix();
  for(const mesh of parts)mesh.setMatrixAt(index,pose.matrix);
 }
 for(const mesh of parts){mesh.count=count;mesh.instanceMatrix.needsUpdate=true;}
 return count;
}

export function contactOrigin3d(component, object, props, bodies){
  const origin = new Vector3();
  const local = new Vector3();
  const rotation = new Euler();
  for(let mesh = component; mesh?.contract === 'native.mesh3d.v1'; mesh = object(mesh.parentId)){
    const p = props(mesh);
    const body = bodies.get(mesh.id);
    const dynamic = body?.mode === 'dynamic';
    const captured = dynamic && body.captured;
    const progress = captured ? Math.min(1, (body.captureElapsed ?? 0) / .55) : 0;
    const target = body?.captureTarget;
    const scale = 1 - progress * .65;
    local.set(p.sx * scale, p.sy * scale, p.sz * scale);
    rotation.set(
      dynamic ? -(body.spin ?? 0) : p.rx,
      body?.mode === 'kinematic' ? -(body.angle ?? p.ry) : p.ry,
      dynamic ? (body.spin ?? 0) * .22 : p.rz,
    );
    origin.multiply(local).applyEuler(rotation);
    local.set(
      (body?.x ?? p.x) + (captured && target ? (target.x - body.x) * progress : 0),
      (body?.y ?? p.y) - progress * .45,
      (body?.z ?? p.z) + (captured && target ? (target.z - body.z) * progress : 0),
    );
    origin.add(local);
  }
  return {x:origin.x,y:origin.y,z:origin.z};
}

function decodeToraMesh(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertexCount = view.getUint32(8, true);
  const indexCount = view.getUint32(12, true);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  let off = 16;
  for (let i = 0; i < vertexCount; i++) {
    positions[i * 3] = view.getFloat32(off, true);
    positions[i * 3 + 1] = view.getFloat32(off + 4, true);
    positions[i * 3 + 2] = view.getFloat32(off + 8, true);
    normals[i * 3] = view.getFloat32(off + 12, true);
    normals[i * 3 + 1] = view.getFloat32(off + 16, true);
    normals[i * 3 + 2] = view.getFloat32(off + 20, true);
    uvs[i * 2] = view.getFloat32(off + 24, true);
    uvs[i * 2 + 1] = view.getFloat32(off + 28, true);
    off += 32;
  }
  const indices = new Uint16Array(indexCount);
  for (let i = 0; i < indexCount; i++) {
    indices[i] = view.getUint16(off + i * 2, true);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(Array.from(indices));
  return geo;
}

function fairwayGround(ramp, x, z) {
  if (!ramp) return 0;
  if (z >= 1) return 0;
  if (z <= -1) return 1.1;
  return (1 - z) * 0.55;
}

function buildFairwayGroup(params, sharedTexture, openGeo) {
  const group = new Group();
  const ramp = Boolean(params.fairwayRamp);
  const cupX = params.cupX ?? 0;
  const cupZ = params.cupZ ?? -4.8;
  const cupR = params.cupRadius ?? 0.23;
  // Plinth & cream border framing (matching original scene.ts verbatim)
  const unitBox = new BoxGeometry(1, 1, 1);
  const boxMats = new Map();
  const addBox = (x, y, z, w, h, d, color) => {
    let mat = boxMats.get(color);
    if (!mat) { mat = new MeshLambertMaterial({color}); boxMats.set(color, mat); }
    const mesh = new Mesh(unitBox, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    group.add(mesh);
  };
  for (const x of [-3.2, 3.2]) {
    addBox(x, -0.65, 0, 0.2, 1.1, 14.6, '#a1b8b1');
    addBox(x - Math.sign(x) * 0.1, -0.18, 0, 0.2, 0.25, 14.4, '#e9cea5');
  }
  for (const z of [-7.2, 7.2]) {
    addBox(0, -0.65, z, 6.4, 1.1, 0.2, '#a1b8b1');
    addBox(0, -0.18, z - Math.sign(z) * 0.1, 6.2, 0.25, 0.2, '#e9cea5');
  }
  let grassU = 0.5, grassV = 0.5;
  if (openGeo) {
    const uvAttr = openGeo.getAttribute('uv');
    const nAttr = openGeo.getAttribute('normal');
    if (uvAttr && nAttr) {
      let idx = 0;
      while (idx < nAttr.count && nAttr.getY(idx) < 0.9) idx++;
      if (idx < uvAttr.count) {
        grassU = uvAttr.getX(idx);
        grassV = uvAttr.getY(idx);
      }
    }
  }
  const texReady = Boolean(sharedTexture && sharedTexture.image?.complete && sharedTexture.image?.naturalWidth > 0);
  const baseMat = texReady ? new MeshLambertMaterial({map: sharedTexture}) : new MeshLambertMaterial({color: '#6ec458'});
  const slopeMat = texReady ? new MeshLambertMaterial({map: sharedTexture, color: '#779263'}) : new MeshLambertMaterial({color: '#5a9949'});
  if (sharedTexture && !texReady) {
    baseMat.userData.pendingTex = {tex: sharedTexture, color: '#ffffff'};
    slopeMat.userData.pendingTex = {tex: sharedTexture, color: '#779263'};
  }
  const bands = ramp ? [[-7, -1], [-1, 1], [1, 7]] : [[-7, 7]];
  for (const [near, far] of bands) {
    const shape = new Shape();
    shape.moveTo(-3, near);
    shape.lineTo(3, near);
    shape.lineTo(3, far);
    shape.lineTo(-3, far);
    shape.closePath();
    if (cupZ > near && cupZ < far) {
      const hole = new Path();
      hole.absarc(cupX, cupZ, cupR, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
    const geo = new ShapeGeometry(shape, 32);
    const pos = geo.getAttribute('position');
    let hasZero = false, hasPos = false;
    for (let i = 0; i < pos.count; i++) {
      const gx = pos.getX(i), gz = pos.getY(i);
      const gy = fairwayGround(ramp, gx, gz);
      if (gy === 0) hasZero = true;
      if (gy > 0) hasPos = true;
      pos.setXYZ(i, gx, gy, gz);
    }
    const index = geo.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        const b = index.getX(i + 1);
        index.setX(i + 1, index.getX(i + 2));
        index.setX(i + 2, b);
      }
    }
    geo.computeVertexNormals();
    const uv = geo.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, grassU, grassV);
    const surface = new Mesh(geo, ramp && hasZero && hasPos ? slopeMat : baseMat);
    surface.name = 'continuous-fairway';
    group.add(surface);
  }
  // Cedar wooden perimeter rails & top bevel
  const rail = '#d69260', top = '#f1bd87';
  for (const x of [-3.1, 3.1]) {
    addBox(x, 0.12, 0, 0.2, 0.3, 14.2, rail);
    addBox(x, 0.29, 0, 0.22, 0.04, 14.2, top);
  }
  for (const z of [-7.1, 7.1]) {
    addBox(0, fairwayGround(ramp, 0, z > 0 ? 6 : -6) + 0.12, z, 6.4, 0.3, 0.2, rail);
  }
  if (ramp) {
    for (const x of [-3.1, 3.1]) addBox(x, 0.7, -4.5, 0.2, 1.1, 5.2, rail);
  }
  return group;
}

function buildCupGroup(params) {
  const group = new Group();
  const r = params.cupRadius ?? 0.23;
  const cup = new Mesh(new CylinderGeometry(r, r * 0.89, 0.48, 24, 1, true), new MeshLambertMaterial({color: '#244640', side: DoubleSide}));
  cup.position.y = -0.24;
  group.add(cup);
  const bottom = new Mesh(new CircleGeometry(r * 0.91, 24), new MeshBasicMaterial({color: '#082c2b'}));
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = -0.475;
  group.add(bottom);
  const lining = new Mesh(new CylinderGeometry(r, r * 0.978, 0.09, 24, 1, true), new MeshLambertMaterial({color: '#eee9cf', side: DoubleSide}));
  lining.position.y = -0.045;
  group.add(lining);
  const rim = new Mesh(new RingGeometry(r, r + 0.06, 24), new MeshLambertMaterial({color: '#fff7d1'}));
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.004;
  group.add(rim);
  return group;
}

function buildGardenGroup() {
  const group = new Group();
  const trunkGeo = new BoxGeometry(0.18, 1, 0.18);
  const trunkMat = new MeshLambertMaterial({color: '#b27b59'});
  const padGeo = new BoxGeometry(1.5, 0.2, 1.6);
  const padMat = new MeshLambertMaterial({color: '#82b88b'});
  const leafGeo0 = new SphereGeometry(0.62, 7, 5);
  const leafGeo1 = new SphereGeometry(0.49, 7, 5);
  const leafMatA = new MeshLambertMaterial({color: '#77b86b'});
  const leafMatB = new MeshLambertMaterial({color: '#3e9d79'});
  const trunks = new InstancedMesh(trunkGeo, trunkMat, 14);
  const pads = new InstancedMesh(padGeo, padMat, 14);
  const countA = 5; // i = 0, 3, 6, 9, 12
  const countB = 9;
  const leavesA0 = new InstancedMesh(leafGeo0, leafMatA, countA);
  const leavesA1 = new InstancedMesh(leafGeo1, leafMatA, countA);
  const leavesB0 = new InstancedMesh(leafGeo0, leafMatB, countB);
  const leavesB1 = new InstancedMesh(leafGeo1, leafMatB, countB);
  const mat4 = new Matrix4();
  let ia = 0, ib = 0;
  for (let i = 0; i < 14; i++) {
    const side = i % 2 ? -1 : 1;
    const x = side * (3.8 + (i % 3) * 0.35);
    const z = -6.5 + Math.floor(i / 2) * 2;
    mat4.makeTranslation(x, -0.02, z);
    trunks.setMatrixAt(i, mat4);
    mat4.makeTranslation(x, -0.48, z);
    pads.setMatrixAt(i, mat4);
    if (i % 3 === 0) {
      mat4.makeTranslation(x, 0.5, z);
      leavesA0.setMatrixAt(ia, mat4);
      mat4.makeTranslation(x, 1.0, z);
      leavesA1.setMatrixAt(ia, mat4);
      ia++;
    } else {
      mat4.makeTranslation(x, 0.5, z);
      leavesB0.setMatrixAt(ib, mat4);
      mat4.makeTranslation(x, 1.0, z);
      leavesB1.setMatrixAt(ib, mat4);
      ib++;
    }
  }
  for (const inst of [trunks, pads, leavesA0, leavesA1, leavesB0, leavesB1]) {
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }
  return group;
}

function waveFlagGeometry(geometry, rest, time) {
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2];
    const weight = y > 0.7 ? Math.max(0, Math.min(1, (-x - 0.035) / 0.32)) : 0;
    p.setXYZ(i, x, y + Math.sin(time * 3.2 + x * 10) * 0.018 * weight, z + Math.sin(time * 3.2 + x * 10 + y * 2) * 0.07 * weight);
  }
  p.needsUpdate = true;
  geometry.computeVertexNormals();
}

function studioEnvironment(renderer) {
  const w = 64, h = 32, pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const elevation = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w, i = (y * w + x) * 4;
      const key = Math.exp(-((u - 0.35) ** 2 / 0.012 + (elevation - 0.7) ** 2 / 0.018));
      const rim = Math.exp(-((u - 0.79) ** 2 / 0.004 + (elevation - 0.58) ** 2 / 0.055));
      pixels[i] = Math.min(255, 21 + elevation * 90 + key * 180 + rim * 125);
      pixels[i + 1] = Math.min(255, 22 + elevation * 105 + key * 158 + rim * 145);
      pixels[i + 2] = Math.min(255, 24 + elevation * 127 + key * 128 + rim * 180);
      pixels[i + 3] = 255;
    }
  }
  const texture = new DataTexture(pixels, w, h);
  texture.mapping = EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  const generator = new PMREMGenerator(renderer);
  try { return generator.fromEquirectangular(texture); }
  finally { generator.dispose(); texture.dispose(); }
}

/** Manages one Three.js WebGL2 offscreen canvas per active native.stage3d.v1 component. */
export function createStage3dManager(project, assetsMap, onTextureReady, overrides = new Map()) {
  const meshCache = new Map();
  const textureCache = new Map(), modelCache = new Map();
  const sharedGeometry = new Set(), sharedMaterials = new Set();
  let environment;

  function dirtyTextures() {
    for (const stage of stages.values()) stage.textureDirty = true;
    onTextureReady?.();
  }

  function getModel(asset) {
    if (!modelCache.has(asset.hash ?? asset.id)) {
      const bytes = Uint8Array.from(atob(asset.data), char => char.charCodeAt(0));
      const model = parseGlb(bytes, dirtyTextures);
      for (const geometry of model.geometries) sharedGeometry.add(geometry);
      for (const material of model.materials) sharedMaterials.add(material);
      modelCache.set(asset.hash ?? asset.id, model);
    }
    return modelCache.get(asset.hash ?? asset.id);
  }

  function disposeTree(root) {
    const geometry = new Set(), materials = new Set();
    root.traverse(obj => {
      if (obj.isInstancedMesh) obj.dispose();
      if (obj.geometry && !sharedGeometry.has(obj.geometry)) geometry.add(obj.geometry);
      if (obj.material && !obj.userData?.toraSharedMaterial) for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (!sharedMaterials.has(mat)) materials.add(mat);
      }
    });
    for (const geo of geometry) geo.dispose();
    for (const mat of materials) mat.dispose();
  }

  const stages = new Map();
  let sharedGlCanvas, sharedRenderer, sharedCacheCanvas, sharedCacheCtx, sharedStageId;

  function ensureRenderer() {
    if (sharedRenderer !== undefined) return sharedRenderer;
    try {
      sharedGlCanvas = document.createElement('canvas');
      sharedGlCanvas.addEventListener?.('webglcontextrestored', () => {
        sharedStageId = undefined;
        for (const entry of stages.values()) {
          entry.compiled = false;
          entry.textureDirty = true;
          entry.lastRenderedTime = -1;
          entry.lastFlagStep = -1;
        }
        onTextureReady?.();
      });
      sharedCacheCanvas = document.createElement('canvas');
      sharedCacheCtx = sharedCacheCanvas.getContext?.('2d');
      sharedRenderer = new WebGLRenderer({
        canvas: sharedGlCanvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: false,
        powerPreference: 'default',
      });
      sharedRenderer.shadowMap.type = PCFSoftShadowMap;
      sharedRenderer.shadowMap.autoUpdate = false;
      return sharedRenderer;
    } catch {
      sharedRenderer = null;
      return null;
    }
  }

  function getMeshGeometry(assetId) {
    if (!assetId) return undefined;
    if (meshCache.has(assetId)) return meshCache.get(assetId);
    const asset = assetsMap.get(assetId);
    if (!asset || asset.mime !== 'model/tora-mesh' || !asset.data) return undefined;
    const geo = decodeToraMesh(asset.data);
    meshCache.set(assetId, geo);
    sharedGeometry.add(geo);
    return geo;
  }

  function getTexture(assetId, usage) {
    if (!assetId) return undefined;
    const key = (usage ?? 'stage') + ':' + assetId;
    if (textureCache.has(key)) return textureCache.get(key);
    const asset = assetsMap.get(assetId);
    if (!asset || !asset.mime.startsWith('image/') || !asset.data) return undefined;
    const img = new Image();
    const tex = new Texture(img);
    tex.colorSpace = usage === 'normalMap' ? NoColorSpace : SRGBColorSpace;
    if (usage) {
      tex.flipY = false;
      tex.wrapS = tex.wrapT = RepeatWrapping;
    }
    const markLoaded = notify => {
      tex.needsUpdate = true;
      for (const entry of stages.values()) {
        entry.scene.traverse(obj => {
          const mats = obj.isMesh && obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : [];
          for (const m of mats) {
            if (m.userData?.pendingTex && m.userData.pendingTex.tex === tex) {
              m.map = tex;
              m.color.set(m.userData.pendingTex.color || '#ffffff');
              delete m.userData.pendingTex;
              m.needsUpdate = true;
            }
          }
        });
        entry.textureDirty = true;
      }
      if (notify) onTextureReady?.();
    };
    textureCache.set(key, tex);
    img.onload = () => markLoaded(true);
    img.src = 'data:' + asset.mime + ';base64,' + asset.data;
    if (img.complete && img.naturalWidth) markLoaded(false);
    return tex;
  }

  function buildStage(stageComp) {
    const p = stageComp.parameters;
    const scene = new Scene();
    scene.background = new Color(p.skyColor || '#b8e2ed');
    const camera = new PerspectiveCamera(p.cameraFov ?? 39, 1, 0.1, 160);
    camera.position.set(p.cameraX ?? 10, p.cameraY ?? 18, p.cameraZ ?? 21);
    camera.lookAt(p.lookAtX ?? 0, p.lookAtY ?? 0.15, p.lookAtZ ?? 0);
    scene.add(camera);
    scene.add(new HemisphereLight(p.hemiSkyColor || '#fff9dd', p.hemiGroundColor || '#527b75', p.hemiIntensity ?? 1.8));
    const sun = new DirectionalLight(p.sunColor || '#fff0cf', p.sunIntensity ?? 2.1);
    sun.position.set(p.sunX ?? -9, p.sunY ?? 18, p.sunZ ?? 8);
    scene.add(sun);

    sun.shadow.camera.left = sun.shadow.camera.bottom = -16;
    sun.shadow.camera.right = sun.shadow.camera.top = 16;
    sun.shadow.camera.far = 100;
    sun.shadow.camera.updateProjectionMatrix();

    const sharedTex = getTexture(stageComp.assetSlots?.[0]?.assetId);
    const nodes = new Map();
    const dynamicNodes = new Map();
    const wavingFlags = [];
    const confettiSystems = [];
    const modelBindings = new Map();

    function tagSubtree(rootObj, rootId, sourceId, cameraAttached, nodeId, dropShadow = false) {
      rootObj.traverse(node => {
        node.userData.toraRootId = rootId;
        node.userData.toraSourceId = sourceId;
        if (nodeId) node.userData.toraNodeId = nodeId;
        if (cameraAttached) node.userData.cameraAttached = true;
        if (dropShadow) node.userData.isDropShadow = true;
      });
    }

    function createMeshObject(comp, parentObj, rootId, sourceId, cameraAttached) {
      const mp = comp.parameters;
      let obj;
      const makeMat = () => {
        const opts = {};
        const texReady = Boolean(sharedTex && sharedTex.image?.complete && sharedTex.image?.naturalWidth > 0);
        if (mp.useTexture && sharedTex && texReady) opts.map = sharedTex;
        else opts.color = mp.useTexture ? (mp.waveFlag ? '#e85d56' : '#d89b6a') : (mp.color || '#ffffff');
        if (mp.doubleSide) opts.side = DoubleSide;
        if (mp.opacity < 1) { opts.transparent = true; opts.opacity = mp.opacity; opts.depthWrite = false; }
        const mat = mp.unlit || mp.materialMode === 'unlit'
          ? new MeshBasicMaterial(opts)
          : mp.materialMode === 'standard'
            ? new MeshStandardMaterial({...opts, roughness: Math.max(0.04, Math.min(1, 0.35 * (mp.roughnessScale ?? 1))), metalness: Math.max(0, Math.min(1, 0.35 * (mp.metalnessScale ?? 1)))})
            : new MeshLambertMaterial(opts);
        if (mp.useTexture && sharedTex && !texReady) mat.userData.pendingTex = {tex: sharedTex, color: '#ffffff'};
        return mat;
      };
      if (mp.primitive === 'model' || (mp.primitive === 'mesh' && !mp.waveFlag)) {
        obj = new Group();
        let child, cachedSlots, cachedParams;
        const animBehavior = (project.gameplay ?? []).find(b => b.kind === 'animate-3d' && b.componentId === (comp.prototypeId ?? comp.id));
        const binding = {
          sourceId,
          animator: null,
          modelBounds: null,
          startDefaultAnimation() {
            if (!binding.animator || !animBehavior) return;
            const ap = animBehavior.parameters;
            if (ap.autoplay !== false) {
              binding.animator.play(ap.clipName || '', {loop: ap.loop ?? 'repeat', speed: ap.speed ?? 1, fadeSeconds: 0, restart: true, startTime: ap.startTime ?? 0});
            }
          },
          update(params) {
            const runtime = overrides.get(comp.id)?.slots, prototype = overrides.get(comp.prototypeId)?.slots;
            const slot = id => runtime?.[id] ?? prototype?.[id] ?? comp.assetSlots?.find(s => s.slotId === id)?.assetId;
            const slots = ['source', 'texture', 'normalMap', 'emissiveMap'].map(slot);
            const fields = ['subNode','materialMode','overrideMaterialName','opacity','tintColor','roughnessScale',
              'metalnessScale','castShadow','receiveShadow','normalizeSize','pivotMode','color','useTexture'];
            if (cachedSlots && slots.every((id, i) => id === cachedSlots[i]) &&
                fields.every(key => params[key] === cachedParams[key])) return false;
            const asset = assetsMap.get(slots[0]);
            if (child) { obj.remove(child); disposeTree(child); }
            binding.animator = null;
            binding.modelBounds = null;
            if (asset?.mime === 'model/gltf-binary') {
              const external = {};
              for (const [i, key] of ['texture','normalMap','emissiveMap'].entries()) {
                if (slots[i + 1]) external[key] = getTexture(slots[i + 1], key);
              }
              child = cloneModelTemplate(getModel(asset), params, external);
              binding.modelBounds = child.userData?.modelBounds ?? null;
              binding.animator = createModelAnimator(child);
              binding.startDefaultAnimation();
            } else {
              child = new Mesh(getMeshGeometry(slots[0]) ?? new BoxGeometry(1, 1, 1), makeMat());
              child.castShadow = !!params.castShadow;
              child.receiveShadow = !!params.receiveShadow;
              if (slots[1]) child.material.map = getTexture(slots[1]);
              else if (params.color && !params.useTexture) child.material.color.set(params.color);
            }
            obj.add(child);
            tagSubtree(child, rootId, sourceId, cameraAttached, comp.id, Boolean(mp.dropShadowOf));
            cachedSlots = slots;
            cachedParams = {...params};
            return true;
          },
        };
        binding.update(mp);
        modelBindings.set(comp.id, binding);
      } else if (mp.primitive === 'group') {
        obj = new Group();
      } else if (mp.primitive === 'fairway') {
        obj = buildFairwayGroup(mp, sharedTex, getMeshGeometry(comp.assetSlots?.[0]?.assetId));
      } else if (mp.primitive === 'cup') {
        obj = buildCupGroup(mp);
      } else if (mp.primitive === 'garden') {
        obj = buildGardenGroup();
      } else if (mp.primitive === 'mesh') {
        const baseGeo = getMeshGeometry(comp.assetSlots?.[0]?.assetId);
        const geo = mp.waveFlag && baseGeo ? baseGeo.clone() : (baseGeo ?? new BoxGeometry(1, 1, 1));
        obj = new Mesh(geo, makeMat());
        if (mp.waveFlag && baseGeo) {
          wavingFlags.push({geo, rest: new Float32Array(geo.getAttribute('position').array)});
        }
      } else if (mp.primitive === 'sphere') {
        obj = new Mesh(new SphereGeometry(mp.radiusTop ?? 0.5, 16, 12), makeMat());
      } else if (mp.primitive === 'cylinder') {
        obj = new Mesh(new CylinderGeometry(mp.radiusTop ?? 0.23, mp.radiusBottom ?? 0.21, 1, 32, 1, Boolean(mp.openEnded)), makeMat());
      } else if (mp.primitive === 'ring') {
        obj = new Mesh(new RingGeometry(mp.innerRadius ?? 0, mp.radiusTop ?? 0.15, 24), makeMat());
      } else if (mp.primitive === 'circle') {
        obj = new Mesh(new CircleGeometry(mp.radiusTop ?? 0.21, 32), makeMat());
      } else {
        obj = new Mesh(new BoxGeometry(1, 1, 1), makeMat());
      }
      if (obj.isMesh) {
        obj.castShadow = !!mp.castShadow;
        obj.receiveShadow = !!mp.receiveShadow;
      }
      obj.position.set(mp.x ?? 0, mp.y ?? 0, mp.z ?? 0);
      obj.rotation.set(mp.rx ?? 0, mp.ry ?? 0, mp.rz ?? 0);
      obj.scale.set(mp.sx ?? 1, mp.sy ?? 1, mp.sz ?? 1);
      obj.visible = mp.visible !== false && (mp.opacity ?? 1) > 0.001;
      tagSubtree(obj, rootId, sourceId, cameraAttached, comp.id, Boolean(mp.dropShadowOf));
      parentObj.add(obj);
      return obj;
    }

    // Build all descendant native.mesh3d.v1 nodes in parent-first order
    const descendants = [];
    const rootByComp = new Map();
    const collect = (parentId, rootComp, camAttached) => {
      for (const comp of project.components) {
        if (comp.parentId === parentId && comp.contract === 'native.mesh3d.v1' && !comp.prototype) {
          const ownRoot = rootComp ?? comp;
          const attached = camAttached || Boolean(comp.parameters.attachToCamera);
          rootByComp.set(comp.id, {rootId: ownRoot.id, sourceId: ownRoot.id, cameraAttached: attached});
          descendants.push(comp);
          collect(comp.id, ownRoot, attached);
        }
      }
    };
    collect(stageComp.id, null, false);

    for (const comp of descendants) {
      const mp = comp.parameters;
      const meta = rootByComp.get(comp.id);
      const parentObj = mp.attachToCamera && comp.parentId === stageComp.id
        ? camera
        : (comp.parentId === stageComp.id ? scene : (nodes.get(comp.parentId) ?? scene));
      const obj = createMeshObject(comp, parentObj, meta.rootId, meta.sourceId, meta.cameraAttached);
      nodes.set(comp.id, obj);

      if (mp.confetti) {
        const cGroup = new Group();
        cGroup.userData.isConfetti = true;
        const cGeo = new BoxGeometry(0.08, 0.025, 0.12);
        const cMats = ['#ffda69', '#fff6c9', '#ef8774', '#7cc6bf'].map(c => new MeshBasicMaterial({color: c}));
        const pieces = Array.from({length: 28}, (_, i) => {
          const m = new Mesh(cGeo, cMats[i % 4]);
          m.visible = false;
          cGroup.add(m);
          return m;
        });
        scene.add(cGroup);
        confettiSystems.push({id: comp.id, origin: {x: mp.x ?? 0, y: mp.y ?? 0, z: mp.z ?? 0}, pieces});
      }
    }

    const guideGroup = new Group();
    scene.add(guideGroup);
    const guideDotGeo = new SphereGeometry(1, 8, 5);
    const guideDotMat = new MeshBasicMaterial({color: '#fff1a2', transparent: true, opacity: 0.85});
    const guidePool = Array.from({length: 24}, () => {
      const dot = new Mesh(guideDotGeo, guideDotMat);
      dot.visible = false;
      guideGroup.add(dot);
      return dot;
    });
    const raycaster = new Raycaster();
    const ndc = new Vector2();
    const projVec = new Vector3();
    const plane = new Plane(new Vector3(0, 1, 0), 0);
    const hitVec = new Vector3();
    let lastGuideKey = '';

    const nodeEntries = Array.from(nodes, ([id, obj]) => ({
      id,
      obj,
      comp: project.components.find(c => c.id === id),
    })).filter(item => item.comp);

    const entry = {
      id: stageComp.id,
      scene,
      camera,
      nodes,
      dynamicNodes,
      nodeEntries,
      createMeshObject,
      modelBindings,
      crowdBatches: new Map(),
      sun,
      wavingFlags,
      confettiSystems,
      guideGroup,
      guidePool,
      compiled: false,
      lastRenderMs: 0,
      textureDirty: true,
      animDirty: false,
      skyColor: p.skyColor || '#b8e2ed',
      lastWaveAt: -1,
      lastRenderedTime: -1,
      lastRenderedW: 0,
      lastRenderedH: 0,
      lastPoseSig: '',
      guideDirty: true,
      focusZ: 0,
      lastTime: -1,
      lastWidth: 0,
      lastHeight: 0,
      setGuide(points) {
        const count = points ? Math.min(points.length, guidePool.length) : 0;
        const key = count ? points.slice(0, count).map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`).join('|') : '';
        if (key === lastGuideKey) return;
        lastGuideKey = key;
        entry.guideDirty = true;
        for (let i = 0; i < guidePool.length; i++) {
          const dot = guidePool[i];
          if (i < count) {
            const pt = points[i];
            const r = 0.055 * (1 - (i / count) * 0.5);
            dot.visible = true;
            dot.scale.setScalar(r);
            dot.position.set(pt.x, pt.y + 0.03, pt.z);
          } else {
            dot.visible = false;
          }
        }
      },
      project(pos, width, height) {
        projVec.set(pos.x, pos.y, pos.z).project(camera);
        return {x: (projVec.x + 1) * width / 2, y: (1 - projVec.y) * height / 2};
      },
      projectNodeBounds(nodeId, width, height) {
        const obj = entry.nodes.get(nodeId) ?? entry.dynamicNodes.get(nodeId);
        if (!obj || width <= 0 || height <= 0) return null;
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        let nodeVisible = true;
        for (let cur = obj; cur; cur = cur.parent) {
          if (!cur.visible) { nodeVisible = false; break; }
        }
        const box = new Box3().setFromObject(obj);
        const worldCenter = new Vector3();
        if (box.isEmpty()) {
          obj.getWorldPosition(worldCenter);
          box.set(worldCenter, worldCenter);
        } else {
          box.getCenter(worldCenter);
        }
        const projectPoint = pt => {
          const view = pt.clone().applyMatrix4(camera.matrixWorldInverse);
          if (view.z >= -camera.near) return {x: 0, y: 0, behind: true};
          const projected = pt.clone().project(camera);
          return {x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2, behind: false};
        };
        const xs = [box.min.x, box.max.x], ys = [box.min.y, box.max.y], zs = [box.min.z, box.max.z];
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, inFrontCount = 0;
        for (const x of xs) for (const y of ys) for (const z of zs) {
          const pt = new Vector3(x, y, z);
          const view = pt.clone().applyMatrix4(camera.matrixWorldInverse);
          if (view.z < -camera.near) {
            inFrontCount++;
            pt.project(camera);
            const sx = (pt.x + 1) * width / 2, sy = (1 - pt.y) * height / 2;
            if (sx < minX) minX = sx;
            if (sx > maxX) maxX = sx;
            if (sy < minY) minY = sy;
            if (sy > maxY) maxY = sy;
          }
        }
        if (inFrontCount === 0) {
          return {
            id: nodeId,
            visible: nodeVisible,
            behindCamera: true,
            left: 0, right: 0, top: 0, bottom: 0,
            width: 0, height: 0, centerX: 0, centerY: 0,
            anchors: {center: {x: 0, y: 0}, top: {x: 0, y: 0}, bottom: {x: 0, y: 0}},
            worldCenter: {x: worldCenter.x, y: worldCenter.y, z: worldCenter.z},
          };
        }
        if (inFrontCount < 8) {
          for (const x of xs) for (const y of ys) for (const z of zs) {
            const view = new Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse);
            if (view.z >= -camera.near) {
              view.z = -(camera.near + 0.01);
              view.applyMatrix4(camera.projectionMatrix);
              const sx = (view.x + 1) * width / 2, sy = (1 - view.y) * height / 2;
              if (sx < minX) minX = sx;
              if (sx > maxX) maxX = sx;
              if (sy < minY) minY = sy;
              if (sy > maxY) maxY = sy;
            }
          }
        }
        const pCenter = projectPoint(worldCenter);
        const pTop = projectPoint(new Vector3(worldCenter.x, box.max.y, worldCenter.z));
        const pBottom = projectPoint(new Vector3(worldCenter.x, box.min.y, worldCenter.z));
        const fallback = {x: (minX + maxX) / 2, y: (minY + maxY) / 2};
        return {
          id: nodeId,
          visible: nodeVisible,
          behindCamera: false,
          left: minX,
          right: maxX,
          top: minY,
          bottom: maxY,
          width: Math.max(0, maxX - minX),
          height: Math.max(0, maxY - minY),
          centerX: fallback.x,
          centerY: fallback.y,
          anchors: {
            center: pCenter.behind ? fallback : {x: pCenter.x, y: pCenter.y},
            top: pTop.behind ? {x: fallback.x, y: minY} : {x: pTop.x, y: pTop.y},
            bottom: pBottom.behind ? {x: fallback.x, y: maxY} : {x: pBottom.x, y: pBottom.y},
          },
          worldCenter: {x: worldCenter.x, y: worldCenter.y, z: worldCenter.z},
        };
      },
      checkNodeOcclusion(nodeId, localBounds, width, height) {
        const targetObj = entry.nodes.get(nodeId) ?? entry.dynamicNodes.get(nodeId);
        if (!targetObj || !localBounds || localBounds.behindCamera || width <= 0 || height <= 0) {
          return {occluded: false, occluderId: null, targetHitSamples: 0, occludedSamples: 0, occludedRatio: 0};
        }
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        const isInTarget = obj => {
          for (let cur = obj; cur; cur = cur.parent) if (cur === targetObj) return true;
          return false;
        };
        const isRenderableHit = obj => {
          for (let cur = obj; cur; cur = cur.parent) {
            if (!cur.visible || cur === guideGroup || cur.userData?.cameraAttached || cur.userData?.isConfetti || cur.userData?.isDropShadow) return false;
          }
          const mat = obj.material;
          if (mat && !Array.isArray(mat) && mat.transparent && (mat.opacity ?? 1) < 0.25) return false;
          return Boolean(obj.userData?.toraNodeId || obj.userData?.toraRootId);
        };
        const cx = localBounds.centerX, cy = localBounds.centerY;
        const dx = Math.max(1, localBounds.width * 0.22), dy = Math.max(1, localBounds.height * 0.22);
        const samples = [
          {x: cx, y: cy, center: true},
          {x: cx - dx, y: cy - dy, center: false},
          {x: cx + dx, y: cy - dy, center: false},
          {x: cx - dx, y: cy + dy, center: false},
          {x: cx + dx, y: cy + dy, center: false},
        ];
        let targetHitSamples = 0, occludedSamples = 0, centerOccluded = false;
        const blockerCounts = new Map();
        for (const sample of samples) {
          if (sample.x < 0 || sample.x > width || sample.y < 0 || sample.y > height) continue;
          ndc.set((sample.x / width) * 2 - 1, 1 - (sample.y / height) * 2);
          raycaster.near = 0.05;
          raycaster.far = 200;
          raycaster.setFromCamera(ndc, camera);
          const targetHits = raycaster.intersectObject(targetObj, true).filter(hit => isRenderableHit(hit.object));
          if (!targetHits.length) continue;
          targetHitSamples++;
          const targetDist = targetHits[0].distance;
          const sceneHits = raycaster.intersectObjects(scene.children, true);
          for (const hit of sceneHits) {
            if (!isRenderableHit(hit.object)) continue;
            if (hit.distance >= targetDist - 0.02) break;
            if (isInTarget(hit.object)) break;
            const blockerId = hit.object.userData?.toraNodeId ?? hit.object.userData?.toraRootId ?? null;
            if (blockerId && blockerId !== nodeId) {
              occludedSamples++;
              if (sample.center) centerOccluded = true;
              blockerCounts.set(blockerId, (blockerCounts.get(blockerId) ?? 0) + 1);
            }
            break;
          }
        }
        const occludedRatio = targetHitSamples > 0 ? occludedSamples / targetHitSamples : 0;
        let occluderId = null, bestCount = 0;
        for (const [id, count] of blockerCounts) {
          if (count > bestCount) { bestCount = count; occluderId = id; }
        }
        const occluded = targetHitSamples > 0 && (occludedRatio >= 0.6 || (centerOccluded && occludedRatio >= 0.5));
        return {occluded, occluderId: occluded ? occluderId : null, targetHitSamples, occludedSamples, occludedRatio};
      },
      unproject(x, y, width, height, elevation) {
        ndc.set((x / width) * 2 - 1, 1 - (y / height) * 2);
        raycaster.setFromCamera(ndc, camera);
        plane.constant = -elevation;
        return raycaster.ray.intersectPlane(plane, hitVec)
          ? {x: hitVec.x, y: hitVec.y, z: hitVec.z}
          : null;
      },
      raycast(ndcX, ndcY, maxDistance = 80, {isTarget = () => true, isOccluder = () => false} = {}) {
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        ndc.set(ndcX, ndcY);
        raycaster.near = 0.05;
        raycaster.far = maxDistance;
        raycaster.setFromCamera(ndc, camera);
        const candidates = [];
        for (const obj of entry.nodes.values()) {
          if (!obj.visible || obj.userData?.cameraAttached) continue;
          const rid = obj.userData?.toraRootId, sid = obj.userData?.toraSourceId;
          if (rid && (isTarget(rid, sid) || isOccluder(rid, sid))) candidates.push(obj);
        }
        for (const obj of entry.dynamicNodes.values()) {
          if (!obj.visible || obj.userData?.cameraAttached) continue;
          const rid = obj.userData?.toraRootId, sid = obj.userData?.toraSourceId;
          if (rid && (isTarget(rid, sid) || isOccluder(rid, sid))) candidates.push(obj);
        }
        const hits = raycaster.intersectObjects(candidates.length ? candidates : scene.children, true);
        const seen = new Set();
        for (const hit of hits) {
          let hidden = false;
          for (let cur = hit.object; cur; cur = cur.parent) {
            if (!cur.visible || cur === guideGroup || cur.userData?.cameraAttached || cur.userData?.isConfetti) {
              hidden = true;
              break;
            }
          }
          if (hidden) continue;
          const rootId = hit.object.userData?.toraRootId;
          const sourceId = hit.object.userData?.toraSourceId;
          if (!rootId || seen.has(rootId)) continue;
          seen.add(rootId);
          if (isTarget(rootId, sourceId)) {
            return {
              id: rootId,
              sourceId,
              distance: hit.distance,
              point: {x: hit.point.x, y: hit.point.y, z: hit.point.z},
            };
          }
          if (isOccluder(rootId, sourceId)) return null;
        }
        return null;
      },
      pickNode(ndcX, ndcY, maxDistance = 200, skipMatrixUpdate = false) {
        if (!skipMatrixUpdate) {
          scene.updateMatrixWorld(true);
          camera.updateMatrixWorld(true);
        }
        ndc.set(ndcX, ndcY);
        raycaster.near = 0.05;
        raycaster.far = maxDistance;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(scene.children, true);
        for (const hit of hits) {
          let hidden = false;
          for (let cur = hit.object; cur; cur = cur.parent) {
            if (!cur.visible || cur === guideGroup || cur.userData?.cameraAttached || cur.userData?.isConfetti || cur.userData?.isDropShadow) {
              hidden = true;
              break;
            }
          }
          if (hidden) continue;
          const mat = hit.object.material;
          if (mat && !Array.isArray(mat) && mat.transparent && (mat.opacity ?? 1) < 0.05) continue;
          const nodeId = hit.object.userData?.toraNodeId ?? hit.object.userData?.toraRootId;
          const rootId = hit.object.userData?.toraRootId ?? nodeId;
          const sourceId = hit.object.userData?.toraSourceId ?? rootId;
          if (!nodeId) continue;
          return {
            nodeId,
            rootId,
            sourceId,
            distance: hit.distance,
            point: {x: hit.point.x, y: hit.point.y, z: hit.point.z},
          };
        }
        return null;
      },
    };
    stages.set(stageComp.id, entry);
    return entry;
  }

  function getStage(stageComp) {
    return stages.get(stageComp.id) ?? buildStage(stageComp);
  }

  function syncContactParticles(entry, particles) {
    if (!particles.length && !entry.contactBatches) return false;
    if (!entry.contactBatches) {
      entry.contactBatches = [new SphereGeometry(1, 6, 4), new BoxGeometry(1, 0.2, 1.6)].map(geometry => {
        const mesh = new InstancedMesh(geometry, new MeshBasicMaterial({toneMapped: false}), 256);
        mesh.userData.isConfetti = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        entry.scene.add(mesh);
        return mesh;
      });
      entry.contactPose = new Object3D();
      entry.contactColor = new Color();
    }
    const prior = entry.contactBatches.some(mesh => mesh.count > 0);
    for (const mesh of entry.contactBatches) mesh.count = 0;
    const {contactBatches, contactPose, contactColor} = entry;
    for (const p of particles) {
      const mesh = contactBatches[Number(p.confetti)], age = p.age;
      contactPose.position.set(p.x + p.vx * age, p.y + p.vy * age - p.gravity * age * age / 2, p.z + p.vz * age);
      contactPose.rotation.set(p.spinX * age, p.spinZ * age / 2, p.spinZ * age);
      contactPose.scale.setScalar(p.size * Math.min(1, (p.life - age) * 7));
      contactPose.updateMatrix();
      mesh.setMatrixAt(mesh.count, contactPose.matrix);
      mesh.setColorAt(mesh.count, contactColor.set(p.color));
      mesh.count++;
    }
    for (const mesh of contactBatches) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return prior || particles.length > 0;
  }

  function syncStage(stageComp, options = {}) {
    const {time = 0, ambientTime, propsOf, bodies3d, fpsPose, orbitPose, instances3d = [], aimLocked = false, groundFn, worldWidth = 390, worldHeight = 700, designHeight} = options;
    const entry = getStage(stageComp);
    const waveTime = ambientTime ?? time;
    const p = propsOf(stageComp);
    const nextSky = p.skyColor || '#b8e2ed';
    if (entry.skyColor !== nextSky) {
      entry.skyColor = nextSky;
      entry.scene.background = new Color(nextSky);
    }

    // Sync dynamically spawned mesh3d prototype instances (add missing, remove despawned)
    const liveIds = new Set(instances3d.map(item => item.id));
    for (const [dynId, dynObj] of entry.dynamicNodes) {
      if (!liveIds.has(dynId)) {
        if (entry.crowdBatches.has(dynId)) removeCrowdSwarm3d(entry.id, dynId);
        dynObj.parent?.remove(dynObj);
        disposeTree(dynObj);
        entry.modelBindings.delete(dynId);
        entry.dynamicNodes.delete(dynId);
      }
    }
    for (const comp of instances3d) {
      if (entry.dynamicNodes.has(comp.id)) continue;
      const parentObj = comp.parentId === stageComp.id
        ? entry.scene
        : (entry.dynamicNodes.get(comp.parentId) ?? entry.nodes.get(comp.parentId) ?? entry.scene);
      const rootId = comp.instanceId ?? comp.id;
      const rootComp = instances3d.find(node => node.id === rootId) ?? comp;
      const sourceId = rootComp.prototypeId ?? rootComp.id;
      const obj = entry.createMeshObject(comp, parentObj, rootId, sourceId, Boolean(comp.parameters.attachToCamera));
      entry.dynamicNodes.set(comp.id, obj);
    }

    const portrait = worldHeight >= worldWidth;
    const dt = entry.lastTime < 0 || waveTime < entry.lastTime ? 0 : Math.min(0.05, waveTime - entry.lastTime);
    const heightExpand = Math.max(1, worldHeight / Math.max(1, designHeight ?? worldHeight));
    const expandFov = baseFov => heightExpand > 1.001
      ? Math.min(135, 2 * Math.atan(Math.tan((baseFov * Math.PI) / 360) * heightExpand) * (180 / Math.PI))
      : baseFov;
    const camAspect = worldWidth / Math.max(1, worldHeight);
    const camFov = fpsPose
      ? expandFov(portrait ? (p.cameraFov ?? 68) : (p.landscapeCameraFov ?? 54))
      : orbitPose
        ? expandFov(portrait ? (p.cameraFov ?? 39) : (p.landscapeCameraFov ?? p.cameraFov ?? 39))
        : expandFov(portrait ? (p.cameraFov ?? 39) : (p.landscapeCameraFov ?? 22.6199));
    if (entry.recoil > 0) {
      entry.recoil = dt > 0 ? (entry.recoil * Math.exp(-10 * dt)) : entry.recoil;
      if (entry.recoil < 0.002) entry.recoil = 0;
    }

    // Sync mesh3d node transforms, visibility & colors from live parameters + 3D physics + drop shadows
    const allNodes = [
      ...entry.nodeEntries,
      ...instances3d.map(comp => ({id: comp.id, obj: entry.dynamicNodes.get(comp.id), comp})).filter(row => row.obj),
    ];
    let poseParts = '';
    for (const {id, obj, comp} of allNodes) {
      const mp = propsOf(comp);
      obj.visible = mp.visible !== false && (mp.opacity ?? 1) > 0.001 && !entry.crowdBatches.has(id);
      if (entry.modelBindings.get(id)?.update(mp)) {
        entry.textureDirty = true;
        entry.compiled = false;
      }
      if (obj.isMesh && obj.material && !sharedMaterials.has(obj.material)) {
        if (!mp.useTexture && obj.material.color && mp.color) obj.material.color.set(mp.color);
        const op = mp.opacity ?? 1;
        if (obj.material.opacity !== op || obj.material.transparent !== (op < 1)) {
          obj.material.opacity = op;
          obj.material.transparent = op < 1;
          obj.material.depthWrite = op >= 1;
          obj.material.needsUpdate = true;
        }
      }
      const body = bodies3d?.get(id);
      const runnerTargetId = options.runnerPose?.runnerComponentId ?? options.runnerPose?.componentId;
      if (runnerTargetId === id) {
        obj.position.set(options.runnerPose.x ?? mp.x ?? 0, options.runnerPose.y ?? mp.y ?? 0, options.runnerPose.z ?? mp.z ?? 0);
        obj.rotation.set(mp.rx ?? 0, options.runnerPose.rotationY ?? mp.ry ?? 0, mp.rz ?? 0);
        obj.scale.set(mp.sx ?? 1, mp.sy ?? 1, mp.sz ?? 1);
      } else if (body && body.mode === 'dynamic') {
        const cap = body.captured ? Math.min(1, (body.captureElapsed ?? 0) / 0.55) : 0;
        const tx = body.captured && body.captureTarget ? body.x + (body.captureTarget.x - body.x) * cap : body.x;
        const ty = body.y - cap * 0.45;
        const tz = body.captured && body.captureTarget ? body.z + (body.captureTarget.z - body.z) * cap : body.z;
        obj.position.set(tx, ty, tz);
        const s = 1 - cap * 0.65;
        obj.scale.set((mp.sx ?? 1) * s, (mp.sy ?? 1) * s, (mp.sz ?? 1) * s);
        obj.rotation.set(-(body.spin ?? 0), mp.ry ?? 0, (body.spin ?? 0) * 0.22);
      } else if (body && body.mode === 'kinematic') {
        obj.position.set(body.x, body.y ?? mp.y ?? 0, body.z);
        obj.rotation.set(mp.rx ?? 0, -(body.angle ?? mp.ry ?? 0), mp.rz ?? 0);
      } else if (mp.dropShadowOf && bodies3d?.has(mp.dropShadowOf)) {
        const target = bodies3d.get(mp.dropShadowOf);
        const floor = groundFn ? (groundFn(target, target.x, target.z) ?? -1) : 0;
        obj.position.set(target.x, floor + 0.008, target.z);
        const lift = Math.max(0, target.y - floor - target.radius);
        if (obj.material) obj.material.opacity = 0.22 / (1 + lift * 2);
        const s = 1 + lift * 0.4;
        obj.scale.set(s, s, s);
        obj.visible = !target.captured && mp.visible !== false;
      } else if (mp.attachToCamera) {
        const refTan = Math.tan(((p.cameraFov ?? 68) * Math.PI) / 360), curTan = Math.tan((camFov * Math.PI) / 360);
        const r = curTan / Math.max(0.05, refTan), s = Math.min(1, r), sy = Math.min(1.15, r) * (camAspect > 1.3 ? 1.12 : 1);
        const sx = sy * Math.min(3.55, camAspect / (390 / 700)), rec = entry.recoil ?? 0;
        obj.position.set((mp.x ?? 0) * sx, (mp.y ?? 0) * sy + rec * 0.085 * s, (mp.z ?? 0) + rec * 0.3 * s);
        obj.rotation.set((mp.rx ?? 0) + rec * 0.34, (mp.ry ?? 0) + (camAspect > 1.1 ? 0.1 : 0), (mp.rz ?? 0) - rec * 0.09);
        obj.scale.set((mp.sx ?? 1) * s, (mp.sy ?? 1) * s, (mp.sz ?? 1) * s);
      } else {
        obj.position.set(mp.x ?? 0, mp.y ?? 0, mp.z ?? 0);
        obj.rotation.set(mp.rx ?? 0, mp.ry ?? 0, mp.rz ?? 0);
        obj.scale.set(mp.sx ?? 1, mp.sy ?? 1, mp.sz ?? 1);
      }
      if ((mp.uvScrollX || mp.uvScrollY) && waveTime >= 0) {
        const scrollU = (mp.uvScrollX ?? 0) * waveTime;
        const scrollV = (mp.uvScrollY ?? 0) * waveTime;
        obj.traverse(child => {
          const mats = child.isMesh && child.material ? (Array.isArray(child.material) ? child.material : [child.material]) : [];
          for (const mat of mats) {
            for (const mapKey of ['map', 'normalMap', 'roughnessMap']) {
              if (mat[mapKey]) {
                mat[mapKey].wrapS = mat[mapKey].wrapT = RepeatWrapping;
                mat[mapKey].offset.set(scrollU % 1, scrollV % 1);
              }
            }
          }
        });
        poseParts += `uv:${(scrollU * 60) | 0},${(scrollV * 60) | 0}|`;
      }
      poseParts += `${id}:${+obj.visible},${obj.position.x * 1e2 | 0},${obj.position.y * 1e2 | 0},${obj.position.z * 1e2 | 0},${obj.rotation.x * 1e2 | 0},${obj.rotation.y * 1e2 | 0},${obj.rotation.z * 1e2 | 0},${obj.scale.x * 1e2 | 0},${(mp.opacity ?? 1) * 1e2 | 0},${mp.color ?? ''},${mp.tintColor ?? ''}|`;
    }

    // Animate 3D confetti bursts when a dynamic ball in this stage is captured
    let capturedBody;
    if (bodies3d) {
      for (const body of bodies3d.values()) {
        if (body.stageId === stageComp.id && body.captured) { capturedBody = body; break; }
      }
    }
    for (const sys of entry.confettiSystems) {
      const active = Boolean(capturedBody);
      const t = capturedBody ? (capturedBody.captureElapsed ?? 0) : 0;
      sys.pieces.forEach((m, i) => {
        m.visible = active;
        if (!active) return;
        const a = i * 2.399;
        const ox = capturedBody.captureTarget?.x ?? sys.origin.x;
        const oy = capturedBody.captureTarget?.y ?? sys.origin.y;
        const oz = capturedBody.captureTarget?.z ?? sys.origin.z;
        m.position.set(
          ox + Math.cos(a) * t * (0.5 + (i % 4) * 0.17),
          oy + 0.3 + Math.sin(Math.min(1, t / 2) * Math.PI) * (1 + (i % 5) * 0.15),
          oz + Math.sin(a) * t * (0.5 + (i % 4) * 0.17),
        );
        m.rotation.set(t * 3 + i, t * 2 + i, Math.sin(t + i));
      });
    }

    // Camera pose: first-person FPS controller or smooth tracking / golf framing
    entry.camera.aspect = camAspect;
    let victorySway = false;
    if (options.runnerPose?.camera) {
      entry.lastTime = waveTime;
      const pose = options.runnerPose.camera;
      entry.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      entry.camera.fov = camFov;
      entry.camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
      poseParts += `r:${entry.camera.position.x * 1e2 | 0},${entry.camera.position.y * 1e2 | 0},${entry.camera.position.z * 1e2 | 0},${camFov * 1e2 | 0},${camAspect * 1e3 | 0}`;
    } else if (fpsPose) {
      entry.lastTime = waveTime;
      entry.camera.rotation.order = 'YXZ';
      entry.camera.position.set(fpsPose.x, fpsPose.y + (fpsPose.bob ?? 0), fpsPose.z);
      entry.camera.rotation.set(fpsPose.pitch, fpsPose.yaw, 0);
      entry.camera.fov = camFov;
      poseParts += `c:${entry.camera.position.x * 1e2 | 0},${entry.camera.position.y * 1e2 | 0},${entry.camera.position.z * 1e2 | 0},${fpsPose.yaw * 1e3 | 0},${fpsPose.pitch * 1e3 | 0},${camFov * 1e2 | 0},${camAspect * 1e3 | 0},${(entry.recoil ?? 0) * 1e3 | 0}`;
    } else if (orbitPose) {
      entry.lastTime = waveTime;
      const dist = orbitPose.distance;
      const cp = Math.cos(orbitPose.pitch), sp = Math.sin(orbitPose.pitch);
      const cy = Math.cos(orbitPose.yaw), sy = Math.sin(orbitPose.yaw);
      entry.camera.position.set(
        orbitPose.targetX + dist * cp * sy,
        orbitPose.targetY + dist * sp,
        orbitPose.targetZ + dist * cp * cy,
      );
      entry.camera.fov = camFov;
      entry.camera.lookAt(orbitPose.targetX, orbitPose.targetY, orbitPose.targetZ);
      poseParts += `o:${entry.camera.position.x * 1e2 | 0},${entry.camera.position.y * 1e2 | 0},${entry.camera.position.z * 1e2 | 0},${camFov * 1e2 | 0},${camAspect * 1e3 | 0}`;
    } else {
      const followBody = p.followTargetId ? bodies3d?.get(p.followTargetId) : undefined;
      const targetZ = followBody ? followBody.z * (p.followZFactor ?? 0.12) : (p.lookAtZ ?? 0);
      const firstSync = entry.lastTime < 0 || waveTime < entry.lastTime;
      if (firstSync) entry.focusZ = targetZ;
      else if (!aimLocked && dt > 0) entry.focusZ += (targetZ - entry.focusZ) * (1 - Math.exp(-6 * dt));
      entry.lastTime = waveTime;
      const intro = Math.max(0, 1 - waveTime / 1.5);
      victorySway = !p.followTargetId && (p.introLift ?? 2) === 0;
      if (!aimLocked) {
        const swayX = victorySway ? Math.sin(waveTime * 0.42) * 1.15 : 0;
        const swayZ = victorySway ? (Math.cos(waveTime * 0.42) - 1) * 0.55 : 0;
        const baseX = (portrait ? (p.cameraX ?? 10) : (p.landscapeCameraX ?? 13)) + swayX;
        const baseY = portrait ? (p.cameraY ?? 18) + intro * (p.introLift ?? 2) : (p.landscapeCameraY ?? 15);
        const baseZ = (portrait ? (p.cameraZ ?? 21) : (p.landscapeCameraZ ?? 18)) + swayZ;
        const y = firstSync ? baseY : (dt === 0 ? entry.camera.position.y : entry.camera.position.y + (baseY - entry.camera.position.y) * (1 - Math.exp(-6 * dt)));
        entry.camera.position.set(baseX, y, baseZ + entry.focusZ);
        entry.camera.fov = camFov;
        entry.camera.lookAt((portrait ? p.lookAtX : p.landscapeLookAtX ?? p.lookAtX) ?? 0, p.lookAtY ?? 0.15, entry.focusZ);
      }
      poseParts += `a:${camAspect * 1e3 | 0},${camFov * 1e2 | 0}`;
    }
    entry.camera.updateProjectionMatrix();
    entry.camera.updateMatrixWorld(true);
    entry.scene.updateMatrixWorld(true);
    return {entry, waveTime, victorySway, poseParts};
  }

  function renderStage(stageComp, ctx2d, pixelWidth, pixelHeight, stageWidth, stageHeight, options) {
    const {entry, waveTime, victorySway, poseParts} = syncStage(stageComp, {
      ...options,
      worldWidth: options.worldWidth ?? stageWidth,
      worldHeight: options.worldHeight ?? stageHeight,
    });
    const {bodies3d} = options, drawX = options.drawX ?? 0, drawY = options.drawY ?? 0;
    const contactDirty = syncContactParticles(entry, options.contactParticles ?? []);
    Object.assign(entry, {lastX: drawX, lastY: drawY, lastWidth: stageWidth, lastHeight: stageHeight, lastDesignH: options.designHeight ?? stageHeight, isFullBleed: Boolean(options.fullBleed)});
    const renderer = pixelWidth >= 2 && pixelHeight >= 2 ? ensureRenderer() : null;
    if (!renderer || renderer.getContext?.()?.isContextLost?.()) {
      ctx2d.fillStyle = entry.skyColor;
      ctx2d.fillRect(drawX, drawY, stageWidth, stageHeight);
      return entry;
    }
    const maxDim = Math.max(pixelWidth, pixelHeight, 1);
    const p = options.propsOf(stageComp);
    const hasHorizon = typeof p.skyHorizonColor === 'string' && p.skyHorizonColor.length > 0;
    const toneMapping = {none: NoToneMapping, neutral: NeutralToneMapping, aces: ACESFilmicToneMapping}[p.toneMapping] ?? NoToneMapping;
    renderer.toneMapping = toneMapping;
    const shadows = !!p.shadowsEnabled, size = Number(p.shadowMapSize ?? 512);
    renderer.shadowMap.enabled = shadows;
    entry.sun.castShadow = shadows;
    if (entry.sun.shadow.mapSize.x !== size) {
      entry.sun.shadow.mapSize.set(size, size);
      entry.sun.shadow.map?.dispose();
      entry.sun.shadow.map = null;
    }
    if (typeof p.fogColor === 'string' && p.fogColor.length > 0) {
      const fNear = p.fogNear ?? 18, fFar = Math.max(fNear + 1, p.fogFar ?? 95);
      if (!entry.scene.fog || entry.fogKey !== `${p.fogColor}/${fNear}/${fFar}`) {
        entry.scene.fog = new Fog(p.fogColor, fNear, fFar);
        entry.fogKey = `${p.fogColor}/${fNear}/${fFar}`;
        entry.textureDirty = true;
      }
    } else if (entry.scene.fog) {
      entry.scene.fog = null;
      entry.fogKey = '';
      entry.textureDirty = true;
    }
    const intensity = p.envIntensity ?? 0.8;
    if (entry.textureDirty || !entry.compiled) {
      entry.usesPbr = false;
      entry.scene.traverse(o => { if (o.material?.isMeshStandardMaterial) entry.usesPbr = true; });
    }
    if (entry.usesPbr && intensity > 0) environment ??= studioEnvironment(renderer);
    entry.scene.environment = entry.usesPbr && intensity > 0 ? environment?.texture : null;
    entry.scene.environmentIntensity = intensity;
    const lightingKey = [toneMapping, shadows, size, intensity, hasHorizon, p.skyColor, p.skyHorizonColor ?? '', entry.fogKey ?? ''].join('/');
    if (entry.lightingKey !== lightingKey) { entry.textureDirty = true; entry.lightingKey = lightingKey; }
    const maxTarget = p.renderMaxDim ?? 520;
    const cap = maxDim > maxTarget ? maxTarget / maxDim : 1;
    const rw = Math.max(2, Math.round(pixelWidth * cap));
    const rh = Math.max(2, Math.round(pixelHeight * cap));
    const resized = sharedGlCanvas.width !== rw || sharedGlCanvas.height !== rh;
    if (resized) {
      renderer.setPixelRatio(1);
      renderer.setSize(rw, rh, false);
      sharedCacheCanvas.width = rw;
      sharedCacheCanvas.height = rh;
      sharedStageId = undefined;
    }
    if (!entry.compiled) {
      entry.compiled = true;
      const hiddenPrewarm = [];
      if (entry.guidePool[0] && !entry.guidePool[0].visible) {
        entry.guidePool[0].visible = true;
        entry.guidePool[0].position.set(0, -99, 0);
        hiddenPrewarm.push(entry.guidePool[0]);
      }
      for (const sys of entry.confettiSystems) {
        if (sys.pieces[0] && !sys.pieces[0].visible) {
          sys.pieces[0].visible = true;
          sys.pieces[0].position.set(0, -99, 0);
          hiddenPrewarm.push(sys.pieces[0]);
        }
      }
      renderer.compile(entry.scene, entry.camera);
      for (const m of hiddenPrewarm) m.visible = false;
    }
    let hasMovingBody = false;
    if (bodies3d) {
      for (const body of bodies3d.values()) {
        if (body.stageId !== stageComp.id) continue;
        if (body.mode === 'kinematic' || (body.mode === 'dynamic' && (!body.atRest || body.captured))) {
          hasMovingBody = true;
          break;
        }
      }
    }
    // Keep waving flag animation at an exact invariant 20Hz phase whether idle, pulling the ball, or rolling.
    const flagStep = Math.floor(waveTime * 20);
    const flagDirty = entry.wavingFlags.length > 0 && entry.lastFlagStep !== flagStep;
    const swayDirty = victorySway && Math.abs(waveTime - entry.lastRenderedTime) >= 0.032;
    const bodyDirty = hasMovingBody && entry.lastRenderedTime !== waveTime;
    const poseDirty = poseParts !== entry.lastPoseSig;
    const didRender = resized || sharedStageId !== stageComp.id || entry.guideDirty || entry.textureDirty || entry.animDirty || entry.lastRenderedTime < 0 || entry.lastRenderedW !== rw || entry.lastRenderedH !== rh || flagDirty || swayDirty || bodyDirty || poseDirty || contactDirty;
    if (didRender) {
      if (entry.wavingFlags.length > 0 && entry.lastFlagStep !== flagStep) {
        for (const flag of entry.wavingFlags) waveFlagGeometry(flag.geo, flag.rest, flagStep / 20);
        entry.lastFlagStep = flagStep;
      }
      if (shadows) renderer.shadowMap.needsUpdate = true;
      if (hasHorizon) {
        entry.scene.background = null;
        renderer.setClearColor(0x000000, 0);
      } else {
        entry.scene.background = new Color(p.skyColor || entry.skyColor || '#b8e2ed');
        renderer.setClearColor(p.skyColor || entry.skyColor || '#b8e2ed', 1);
      }
      renderer.render(entry.scene, entry.camera);
      if (sharedGlCanvas.width > 0 && sharedGlCanvas.height > 0) {
        sharedCacheCtx.clearRect(0, 0, rw, rh);
        sharedCacheCtx.drawImage(sharedGlCanvas, 0, 0, rw, rh);
        sharedStageId = stageComp.id;
      }
      entry.lastRenderedTime = waveTime;
      entry.lastRenderedW = rw;
      entry.lastRenderedH = rh;
      entry.lastPoseSig = poseParts;
      entry.guideDirty = false;
      entry.textureDirty = false;
      entry.animDirty = false;
    }
    if (hasHorizon) {
      const grad = ctx2d.createLinearGradient(drawX, drawY, drawX, drawY + stageHeight);
      grad.addColorStop(0, p.skyColor || entry.skyColor || '#b8e2ed');
      grad.addColorStop(0.62, p.skyHorizonColor);
      grad.addColorStop(1, p.skyHorizonColor);
      ctx2d.fillStyle = grad;
      ctx2d.fillRect(drawX, drawY, stageWidth, stageHeight);
    }
    if (sharedCacheCanvas.width > 0 && sharedCacheCanvas.height > 0) {
      ctx2d.drawImage(sharedCacheCanvas, drawX, drawY, stageWidth, stageHeight);
    }
    return entry;
  }

  function reset() {
    for (const entry of stages.values()) {
      for (const componentId of [...entry.crowdBatches.keys()]) removeCrowdSwarm3d(entry.id, componentId);
      for (const [id, dynObj] of entry.dynamicNodes) {
        dynObj.parent?.remove(dynObj);
        disposeTree(dynObj);
        entry.modelBindings.delete(id);
      }
      entry.dynamicNodes.clear();
      for (const binding of entry.modelBindings.values()) {
        binding.animator?.reset();
        binding.startDefaultAnimation();
      }
      entry.animDirty = true;
      entry.focusZ = 0;
      entry.lastTime = -1;
      entry.lastRenderedTime = -1;
      entry.lastFlagStep = -1;
      entry.lastPoseSig = '';
      entry.guideDirty = true;
      entry.setGuide([]);
    }
  }

  function dispose() {
    for (const entry of stages.values()) {
      for (const mesh of entry.contactBatches ?? []) mesh.dispose();
      disposeTree(entry.scene);
      entry.sun.shadow.dispose();
    }
    for (const geo of sharedGeometry) geo.dispose();
    for (const mat of sharedMaterials) mat.dispose();
    for (const tex of textureCache.values()) tex.dispose();
    for (const model of modelCache.values()) for (const tex of model.textures.values()) tex.dispose();
    sharedMaterials.clear();
    sharedGeometry.clear();
    modelCache.clear();
    environment?.dispose();
    environment = undefined;
    stages.clear();
    meshCache.clear();
    textureCache.clear();
    sharedRenderer?.forceContextLoss?.();
    sharedRenderer?.dispose();
    sharedRenderer = undefined;
    sharedGlCanvas = undefined;
    sharedCacheCanvas = undefined;
    sharedCacheCtx = undefined;
    sharedStageId = undefined;
  }

  function stepAnimations(dt, onAnimEnd) {
    for (const entry of stages.values()) {
      for (const [id, binding] of entry.modelBindings) {
        if (!binding.animator) continue;
        if (binding.animator.step(dt, clipName => onAnimEnd?.(id, binding.sourceId ?? id, clipName))) {
          entry.animDirty = true;
        }
      }
    }
  }

  function playModelAnimation(componentId, opts = {}) {
    let matched = false;
    for (const entry of stages.values()) {
      for (const [id, binding] of entry.modelBindings) {
        if (id !== componentId && binding.sourceId !== componentId) continue;
        if (binding.animator?.play(opts.clipName || '', opts)) {
          entry.animDirty = true;
          matched = true;
        }
      }
    }
    return matched;
  }

  function modelBoundsFor(componentId) {
    for (const entry of stages.values()) {
      const binding = entry.modelBindings.get(componentId);
      if (binding?.modelBounds) return binding.modelBounds;
    }
    return null;
  }

  function modelStatus() {
    const total = {texturesPending: 0, textureErrors: 0, animations: {}};
    for (const model of modelCache.values()) {
      const status = model.imageStatus();
      total.texturesPending += status.texturesPending;
      total.textureErrors += status.textureErrors;
    }
    for (const entry of stages.values()) {
      for (const [id, binding] of entry.modelBindings) {
        if (binding.animator) total.animations[id] = binding.animator.snapshot();
      }
    }
    return total;
  }
  function syncCrowdSwarm3d(stageId, componentId, poses, maxVisualUnits = 128) {
    const entry = stages.get(stageId);
    if (!entry) throw Error('E_STAGE_NOT_FOUND');
    let mesh = entry.crowdBatches.get(componentId);
    if (!mesh) {
      const source = entry.nodes.get(componentId) ?? entry.dynamicNodes.get(componentId);
      if (!source) throw Error('E_INSTANCED_SOURCE');
      mesh = createInstancedMesh3d(source, maxVisualUnits);
      source.visible = false;
      entry.scene.add(mesh);
      entry.crowdBatches.set(componentId, mesh);
    }
    updateInstancedMesh3d(mesh, poses);
    entry.lastPoseSig = '';
    return mesh;
  }
  function removeCrowdSwarm3d(stageId, componentId) {
    const entry = stages.get(stageId), mesh = entry?.crowdBatches.get(componentId);
    if (!entry || !mesh) return false;
    mesh.parent?.remove(mesh);disposeTree(mesh);entry.crowdBatches.delete(componentId);
    const source = entry.nodes.get(componentId) ?? entry.dynamicNodes.get(componentId);
    if (source) source.visible = true;
    entry.lastPoseSig = '';
    return true;
  }
  function triggerRecoil(stageId) {
    const entry = stages.get(stageId);
    if (entry) entry.recoil = 1;
  }
  return {getStage, syncStage, renderStage, reset, dispose, stepAnimations, playModelAnimation, modelBoundsFor, modelStatus, syncCrowdSwarm3d, removeCrowdSwarm3d, triggerRecoil};
}
