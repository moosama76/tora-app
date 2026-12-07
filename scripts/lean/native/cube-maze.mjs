/** 3D chamfered box renderer and grid puzzle rules for `cube-maze-3d`. */

export const CUBE_FACES = Object.freeze([
 {id:'front',n:[0,0,1],u:[1,0,0],v:[0,-1,0]},
 {id:'right',n:[1,0,0],u:[0,0,-1],v:[0,-1,0]},
 {id:'back',n:[0,0,-1],u:[-1,0,0],v:[0,-1,0]},
 {id:'left',n:[-1,0,0],u:[0,0,1],v:[0,-1,0]},
 {id:'top',n:[0,1,0],u:[1,0,0],v:[0,0,1]},
 {id:'bottom',n:[0,-1,0],u:[1,0,0],v:[0,0,-1]},
]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const avg = points => {
 let x = 0, y = 0, z = 0;
 for (let i = 0; i < points.length; i++) {
  x += points[i][0];
  y += points[i][1];
  z += points[i][2];
 }
 return [x / points.length, y / points.length, z / points.length];
};
const cellKey = (x, y) => x + ',' + y;

function boxGrids(gridSize, {gridSizeX = gridSize, gridSizeY = gridSize, gridSizeZ = gridSize}) {
 const sizes = [gridSizeX, gridSizeY, gridSizeZ];
 return new Map(CUBE_FACES.map(({id, u, v}) => [id, {
  id, width: sizes[u.findIndex(Boolean)], height: sizes[v.findIndex(Boolean)],
 }]));
}

function buildPathRecord(spec, surface) {
 if (!surface) return null;
 const grid = spec.points;
 if (!Array.isArray(grid) || grid.length < 2 || grid.length > 24) return null;
 const occupied = new Set();
 const lengths = [0];
 for (let i = 0; i < grid.length; i++) {
  const pt = grid[i];
  if (!Array.isArray(pt) || pt.length !== 2 || !Number.isInteger(pt[0]) || !Number.isInteger(pt[1])) return null;
  if (pt[0] < 0 || pt[0] > surface.width || pt[1] < 0 || pt[1] > surface.height) return null;
 }
 for (let i = 0; i < grid.length - 1; i++) {
  const x = grid[i][0], y = grid[i][1], tx = grid[i + 1][0], ty = grid[i + 1][1];
  const dx = Math.sign(tx - x), dy = Math.sign(ty - y);
  if ((dx === 0) === (dy === 0)) return null;
  const steps = Math.abs(tx - x) + Math.abs(ty - y);
  const startStep = i === 0 ? 0 : 1;
  for (let step = startStep; step <= steps; step++) {
   const key = cellKey(x + dx * step, y + dy * step);
   if (occupied.has(key)) return null;
   occupied.add(key);
  }
  lengths.push(lengths[lengths.length - 1] + steps);
 }
 const head = grid[grid.length - 1], neck = grid[grid.length - 2];
 const direction = [Math.sign(head[0] - neck[0]), Math.sign(head[1] - neck[1])];
 return {
  id: spec.id,
  surface,
  grid: grid.map(pt => [pt[0], pt[1]]),
  occupied,
  lengths,
  direction,
  color: spec.color,
  state: 'ready',
  started: 0,
  hit: -1,
 };
}

function pathBlocked(path, active) {
 const {width, height} = path.surface;
 const head = path.grid[path.grid.length - 1];
 const dx = path.direction[0], dy = path.direction[1];
 for (let x = head[0] + dx, y = head[1] + dy; x >= 0 && x <= width && y >= 0 && y <= height; x += dx, y += dy) {
  const key = cellKey(x, y);
  for (let i = 0; i < active.length; i++) {
   const other = active[i];
   if (other !== path && other.surface === path.surface && other.state === 'ready' && other.occupied.has(key)) {
    return true;
   }
  }
 }
 return false;
}

/** Validates cube-maze-3d paths for orthogonal geometry, non-crossing faces, and deadlock-free solvability. */
export function validateCubeMazePaths(rawPaths, gridSize, parameters = {}) {
 if (!Array.isArray(rawPaths) || rawPaths.length < 1 || rawPaths.length > 48) return false;
 const validSize = size => Number.isInteger(size) && size >= 4 && size <= 16;
 if (!validSize(gridSize)) return false;
 const grids = boxGrids(gridSize, parameters);
 if ([...grids.values()].some(({width, height}) => !validSize(width) || !validSize(height))) return false;
 const ids = new Set();
 const built = [];
 const byFace = new Map();
 for (let i = 0; i < rawPaths.length; i++) {
  const spec = rawPaths[i];
  if (!spec || typeof spec !== 'object' || ids.has(spec.id)) return false;
  ids.add(spec.id);
  const record = buildPathRecord(spec, grids.get(spec.face));
  if (!record) return false;
  let faceCells = byFace.get(spec.face);
  if (!faceCells) {
   faceCells = new Set();
   byFace.set(spec.face, faceCells);
  }
  for (const cell of record.occupied) {
   if (faceCells.has(cell)) return false;
   faceCells.add(cell);
  }
  built.push(record);
 }
 const remaining = built.slice();
 while (remaining.length) {
  const next = remaining.findIndex(path => !pathBlocked(path, remaining));
  if (next < 0) return false;
  remaining.splice(next, 1);
 }
 return true;
}

function onFace(face, x, y, depth) {
 const d = depth === undefined ? 1 : depth;
 return add(mul(face.n, d), add(mul(face.u, x), mul(face.v, y)));
}

function buildPanels(chamfer) {
 const S = chamfer;
 const panels = CUBE_FACES.map(face => ({
  face,
  n: face.n,
  points: [[-S, -S], [S, -S], [S, S], [-S, S]].map(([x, y]) => onFace(face, x, y, 1)),
 }));
 for (let a = 0; a < 3; a++) {
  const signs = [-1, 1];
  for (let b = a + 1; b < 3; b++) {
   const c = 3 - a - b;
   for (let si = 0; si < signs.length; si++) {
    for (let sj = 0; sj < signs.length; sj++) {
     const sa = signs[si], sb = signs[sj];
     const n = [0, 0, 0];
     n[a] = sa;
     n[b] = sb;
     const quad = [[1, S, -S], [S, 1, -S], [S, 1, S], [1, S, S]].map(([x, y, z]) => {
      const v = [0, 0, 0];
      v[a] = x * sa;
      v[b] = y * sb;
      v[c] = z;
      return v;
     });
     panels.push({points: quad, n});
    }
   }
  }
 }
 for (const x of [-1, 1]) {
  for (const y of [-1, 1]) {
   for (const z of [-1, 1]) {
    panels.push({n: [x, y, z], points: [[x, S * y, S * z], [S * x, y, S * z], [S * x, S * y, z]]});
   }
  }
 }
 return panels;
}

function samplePath(path, distance) {
 const total = path.lengths[path.lengths.length - 1];
 if (distance >= total) {
  const head = path.grid[path.grid.length - 1];
  return [head[0] + path.direction[0] * (distance - total), head[1] + path.direction[1] * (distance - total)];
 }
 let i = 1;
 while (i < path.lengths.length - 1 && path.lengths[i] < distance) i++;
 const a = path.grid[i - 1], b = path.grid[i];
 const span = path.lengths[i] - path.lengths[i - 1] || 1;
 const t = (distance - path.lengths[i - 1]) / span;
 return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function pathCoordinates(path, shift) {
 if (!shift) return path.grid;
 const total = path.lengths[path.lengths.length - 1];
 const end = total + shift;
 const out = [samplePath(path, shift)];
 for (let i = 0; i < path.lengths.length; i++) {
  const d = path.lengths[i];
  if (d > shift && d < end) out.push(samplePath(path, d));
 }
 out.push(samplePath(path, end));
 return out;
}

function segmentDistance(px, py, a, b) {
 const dx = b[0] - a[0], dy = b[1] - a[1];
 const t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
 return Math.hypot(px - a[0] - dx * t, py - a[1] - dy * t);
}

function insidePolygon(x, y, points) {
 let sign = 0;
 for (let i = 0; i < points.length; i++) {
  const a = points[i], b = points[(i + 1) % points.length];
  const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
  if (Math.abs(cross) < 0.01) continue;
  const s = Math.sign(cross);
  if (sign && s !== sign) return false;
  sign = s;
 }
 return true;
}

function drawPolygon(ctx, points) {
 ctx.beginPath();
 for (let i = 0; i < points.length; i++) {
  if (i) ctx.lineTo(points[i][0], points[i][1]);
  else ctx.moveTo(points[i][0], points[i][1]);
 }
 ctx.closePath();
}

function drawPolyline(ctx, points) {
 ctx.beginPath();
 for (let i = 0; i < points.length; i++) {
  if (i) ctx.lineTo(points[i][0], points[i][1]);
  else ctx.moveTo(points[i][0], points[i][1]);
 }
}

/** Creates runtime state for a `cube-maze-3d` behavior on a `native.stage3d.v1` component. */
export function createCubeMazeState(behavior) {
 const params = behavior.parameters;
 const grids = boxGrids(params.gridSize ?? 10, params);
 const dimensions = [params.boxWidth ?? 1, params.boxHeight ?? 1, params.boxDepth ?? 1];
 const fitScale = Math.max(1, ...dimensions);
 const scale = dimensions.map(size => size / fitScale);
 const boxPoint = ([x, y, z]) => [x * scale[0], y * scale[1], z * scale[2]];
 const chamfer = params.chamfer ?? 0.915;
 const domain = params.domain ?? 0.778;
 const travelSeconds = params.travelSeconds ?? 0.54;
 const flashSeconds = params.flashSeconds ?? 0.43;
 const highlightPathId = params.highlightPathId || '';
 const outlineColor = params.outlineColor ?? '#0e142e';
 const blockedColor = params.blockedColor ?? '#ff9a9d';
 const dotColor = params.dotColor ?? '#adb7e225';
 const haloColor = params.haloColor ?? '#6462ab69';
 const ringColor = params.ringColor ?? '#a49ee744';
 const showDialRings = params.showDialRings !== false;
 const panels = buildPanels(chamfer).map(panel => {
  // Scale the panel normals by the inverse of the vertex transform.
  const normal = panel.n.map((value, axis) => value / dimensions[axis]);
  return {...panel, n: mul(normal, Math.hypot(...panel.n) / Math.hypot(...normal)), center: boxPoint(avg(panel.points))};
 });
 const paths = params.paths.map(spec => buildPathRecord(spec, grids.get(spec.face))).filter(Boolean);

 let removed = 0;
 let interacted = false;
 let frameFaces = [];
 let hitRects = [];
 let sparks = [];
 let lastWorldScale = 100;
 let lastNow = 0;
 let sparkSeed = 1;

 const nextRand = () => {
  sparkSeed = (Math.imul(sparkSeed, 1664525) + 1013904223) >>> 0;
  return sparkSeed / 4294967296;
 };

 function burst(x, y, color, count, now, reducedMotion) {
  if (reducedMotion) return;
  for (let i = 0; i < count; i++) {
   const angle = nextRand() * Math.PI * 2;
   const speed = 45 + nextRand() * 140;
   sparks.push({
    x,
    y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    born: now,
    life: 0.28 + nextRand() * 0.31,
    color,
    size: 1.4 + nextRand() * 1.8,
   });
  }
 }

 function step(now, reducedMotion) {
  lastNow = now;
  const dur = reducedMotion ? Math.min(0.22, travelSeconds) : travelSeconds;
  for (let i = 0; i < paths.length; i++) {
   const path = paths[i];
   if (path.state === 'travel' && now - path.started >= dur + 0.06) {
    path.state = 'gone';
   }
  }
  if (sparks.length) {
   sparks = sparks.filter(item => now - item.born < item.life);
  }
 }

 function pick(x, y) {
  let best = null;
  let score = Infinity;
  let visibleFace = null;
  for (let i = frameFaces.length - 1; i >= 0; i--) {
   const entry = frameFaces[i];
   if (entry.panel.face && insidePolygon(x, y, entry.points)) {
    visibleFace = entry.panel.face;
    break;
   }
  }
  const threshold = clamp(lastWorldScale * 0.15, 9, 18);
  for (let i = 0; i < hitRects.length; i++) {
   const hit = hitRects[i];
   if (visibleFace && hit.path.surface.id !== visibleFace.id) continue;
   const headDist = Math.hypot(x - hit.x, y - hit.y);
   let trailDist = Infinity;
   for (let j = 1; j < hit.points.length; j++) {
    const seg = segmentDistance(x, y, hit.points[j - 1], hit.points[j]);
    if (seg < trailDist) trailDist = seg;
   }
   const d = Math.min(headDist * 0.77, trailDist + 2.1);
   if (d < score && d < threshold) {
    score = d;
    best = hit;
   }
  }
  return best;
 }

 function releasePath(path, x, y, now, reducedMotion) {
  if (!path || path.state !== 'ready') return null;
  interacted = true;
  if (pathBlocked(path, paths)) {
   path.hit = now;
   burst(x, y, '#fa8c96', 9, now, reducedMotion);
   return {kind: 'blocked', pathId: path.id, removed, total: paths.length, complete: false};
  }
  path.state = 'travel';
  path.started = now;
  removed++;
  burst(x, y, path.color, 13, now, reducedMotion);
  return {kind: 'release', pathId: path.id, removed, total: paths.length, complete: removed === paths.length};
 }

 function tap(x, y, now, reducedMotion) {
  const hit = pick(x, y);
  if (!hit) return null;
  return releasePath(hit.path, x, y, now, reducedMotion);
 }

 function render(ctx, w, h, pose, opts) {
  const now = opts.now ?? lastNow;
  const reducedMotion = Boolean(opts.reducedMotion);
  const edit = Boolean(opts.edit);
  const yaw = pose.yaw;
  const pitch = pose.pitch;
  const zoom = clamp(pose.zoom ?? 1, 0.5, 2.2);
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const worldScale = Math.min(w * 0.294, h * 0.295) * zoom;
  lastWorldScale = worldScale;

  const rotate = point => {
   const x = point[0], y = point[1], z = point[2];
   const nx = cy * x + sy * z;
   const nz = cy * z - sy * x;
   return [nx, cp * y - sp * nz, sp * y + cp * nz];
  };
  const project = point => {
   const r = rotate(boxPoint(point));
   const perspective = 6.8 / (6.8 - r[2]);
   return [w / 2 + r[0] * worldScale * perspective, h / 2 - r[1] * worldScale * perspective, r[2]];
  };
  const projectGrid = (face, surface, gx, gy, depth) => project(onFace(face,
   -domain + gx * (2 * domain / surface.width), -domain + gy * (2 * domain / surface.height), depth));

  // Optional radial halo and 72-tick concentric orbital dial rings
  if (showDialRings) {
   const radius = Math.min(w, h) * 0.46;
   const cx = w / 2, cyMid = h / 2;
   const halo = ctx.createRadialGradient?.(cx, cyMid, radius * 0.32, cx, cyMid, radius * 1.11);
   if (halo?.addColorStop) {
    halo.addColorStop(0, haloColor);
    halo.addColorStop(0.66, '#4a48a227');
    halo.addColorStop(1, '#4a48a200');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
   }
   ctx.lineWidth = 1;
   const rings = [[0.91, '#a49ee731'], [1, ringColor], [1.045, '#bbb4f127']];
   for (let i = 0; i < rings.length; i++) {
    ctx.strokeStyle = rings[i][1];
    ctx.beginPath();
    ctx.arc(cx, cyMid, radius * rings[i][0], 0, Math.PI * 2);
    ctx.stroke();
   }
   ctx.strokeStyle = '#b7adf04e';
   ctx.beginPath();
   for (let i = 0; i < 72; i++) {
    const a = (i * Math.PI) / 36;
    const outer = radius * 1.028;
    const inner = radius * (i % 6 === 0 ? 0.946 : 0.985);
    ctx.moveTo(cx + inner * Math.cos(a), cyMid + inner * Math.sin(a));
    ctx.lineTo(cx + outer * Math.cos(a), cyMid + outer * Math.sin(a));
   }
   ctx.stroke();
  }

  frameFaces = [];
  hitRects = [];
  for (let i = 0; i < panels.length; i++) {
   const panel = panels[i];
   const normal = rotate(panel.n);
   const center = rotate(panel.center);
   if (dot(normal, [-center[0], -center[1], 6.8 - center[2]]) <= 0) continue;
   frameFaces.push({panel, normal, center, points: panel.points.map(project)});
  }
  frameFaces.sort((a, b) => a.center[2] - b.center[2]);

  // Soft cube drop shadow
  const shadow = ctx.createRadialGradient?.(w / 2, h / 2 + worldScale * 0.94, worldScale * 0.34, w / 2, h / 2 + worldScale * 0.94, worldScale * 1.68);
  if (shadow?.addColorStop) {
   shadow.addColorStop(0, '#020410ee');
   shadow.addColorStop(1, '#02041000');
   ctx.fillStyle = shadow;
   ctx.save();
   ctx.translate(0, h * 0.15);
   ctx.scale(1, 0.72);
   ctx.fillRect(0, 0, w, h * 1.3);
   ctx.restore();
  }

  const drawFaceMaterial = (face, normal) => {
   const surface = grids.get(face.id);
   const lighting = clamp(dot(normal, [-0.31, 0.67, 0.65]), -0.36, 0.95);
   const d = Math.round(10 * lighting);
   const grad = ctx.createLinearGradient?.(0, h * 0.12, w * 0.88, h * 0.92);
   if (grad?.addColorStop) {
    grad.addColorStop(0, `rgb(${45 + d},${51 + d},${87 + d})`);
    grad.addColorStop(0.52, `rgb(${35 + d},${41 + d},${71 + d})`);
    grad.addColorStop(1, `rgb(${23 + d},${27 + d},${51 + d})`);
    ctx.fillStyle = grad;
   } else {
    ctx.fillStyle = `rgb(${35 + d},${41 + d},${71 + d})`;
   }
   ctx.fill();
   ctx.strokeStyle = '#9fa4d581';
   ctx.lineWidth = 0.85;
   ctx.stroke();
   const frames = [[0.872, '#797ebd79', 1], [0.843, '#131a36', 1.65]];
   for (let fi = 0; fi < frames.length; fi++) {
    const r = frames[fi][0];
    drawPolygon(ctx, [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => project(onFace(face, x, y, 1.001))));
    ctx.strokeStyle = frames[fi][1];
    ctx.lineWidth = frames[fi][2];
    ctx.stroke();
   }
   const rivetR = Math.max(1.1, worldScale * 0.016);
   ctx.fillStyle = '#c9beefbb';
   for (const rx of [-0.843, 0.843]) {
    for (const ry of [-0.843, 0.843]) {
     const p = project(onFace(face, rx, ry, 1.004));
     ctx.beginPath();
     ctx.arc(p[0], p[1], rivetR, 0, Math.PI * 2);
     ctx.fill();
    }
   }
   ctx.fillStyle = dotColor;
   for (let i = 0; i <= surface.width; i++) {
    for (let j = 0; j <= surface.height; j++) {
     const p = projectGrid(face, surface, i, j, 1.004);
     ctx.beginPath();
     ctx.arc(p[0], p[1], 0.7, 0, Math.PI * 2);
     ctx.fill();
    }
   }
  };

  const drawPath = (path, face, normal) => {
   const traveling = path.state === 'travel';
   const elapsed = Math.max(0, now - path.started);
   const duration = reducedMotion ? Math.min(0.22, travelSeconds) : travelSeconds;
   const t = clamp(elapsed / duration, 0, 1);
   if (traveling && t >= 1) {
    path.state = 'gone';
    return;
   }
   const totalLen = path.lengths[path.lengths.length - 1];
   const shift = traveling ? (totalLen + 2.5) * t * t : 0;
   const hitAge = path.hit >= 0 ? now - path.hit : Infinity;
   const flashing = hitAge >= 0 && hitAge < flashSeconds;
   const nudge = flashing && !reducedMotion ? Math.sin(hitAge * 30) * 0.22 * (1 - hitAge / flashSeconds) : 0;
   const dx = path.direction[0], dy = path.direction[1];
   const grid = pathCoordinates(path, shift);
   const depth = traveling ? 1.009 + Math.min(0.15, t * t * 0.16) : 1.006;
   const map = (gx, gy) => projectGrid(face, path.surface, gx + nudge * dx, gy + nudge * dy, depth);
   const points = grid.map(pt => map(pt[0], pt[1]));
   const width = clamp(worldScale * 0.047 * Math.sqrt(clamp(normal[2], 0.15, 1)), 1.5, 5.8);
   const tip = points[points.length - 1], previous = points[points.length - 2];
   const length = Math.hypot(tip[0] - previous[0], tip[1] - previous[1]);
   const ux = (tip[0] - previous[0]) / (length || 1), uy = (tip[1] - previous[1]) / (length || 1);
   // Match the head to the projected shaft width, including on foreshortened faces.
   const endPoint = (along, across = 0) => [tip[0] + ux * along - uy * across, tip[1] + uy * along + ux * across];
   const base = -Math.min(length / 2, width);
   const halfHead = width * 0.72 + 1.3;
   const arrow = [endPoint(width * 0.72), endPoint(base, halfHead), endPoint(base, -halfHead)];
   const shaft = [...points.slice(0, -1), endPoint(base + 1)];
   const color = flashing ? blockedColor : path.color;
   const focus = !edit && !interacted && highlightPathId && path.id === highlightPathId;
   const pulse = reducedMotion ? 0 : (Math.sin(now * 5) + 1) / 2;

   ctx.save();
   ctx.globalAlpha *= traveling ? 1 - clamp((t - 0.52) / 0.48, 0, 1) : 1;
   ctx.lineCap = 'butt';
   ctx.lineJoin = 'round';
   drawPolyline(ctx, shaft);
   ctx.lineWidth = width + 2.6;
   ctx.strokeStyle = outlineColor;
   ctx.stroke();
   drawPolygon(ctx, arrow);
   ctx.lineWidth = 1.8;
   ctx.stroke();

   // Paint the color over the join so the arrow reads as one shape.
   drawPolyline(ctx, shaft);
   ctx.strokeStyle = color;
   ctx.lineWidth = width;
   if (focus || flashing || traveling) {
    ctx.shadowColor = color;
    ctx.shadowBlur = focus ? 5 + 7 * pulse : 8;
   }
   ctx.stroke();
   drawPolygon(ctx, arrow);
   ctx.fillStyle = color;
   ctx.fill();
   ctx.restore();

   if (!traveling && normal[2] > 0.16) {
    hitRects.push({path, points, x: tip[0], y: tip[1], z: tip[2]});
   }
  };

  for (let i = 0; i < frameFaces.length; i++) {
   const entry = frameFaces[i];
   drawPolygon(ctx, entry.points);
   if (entry.panel.face) {
    drawFaceMaterial(entry.panel.face, entry.normal);
    for (let j = 0; j < paths.length; j++) {
     const path = paths[j];
     if (path.surface.id === entry.panel.face.id && path.state === 'ready') drawPath(path, entry.panel.face, entry.normal);
    }
   } else {
    const light = clamp(Math.round(38 + 18 * entry.normal[1] + 23 * entry.normal[2] - 8 * entry.normal[0]), 19, 95);
    ctx.fillStyle = `rgb(${light},${light + 5},${light + 30})`;
    ctx.fill();
    ctx.strokeStyle = '#9b9cc66c';
    ctx.lineWidth = 0.7;
    ctx.stroke();
   }
  }
  for (let i = 0; i < frameFaces.length; i++) {
   const entry = frameFaces[i];
   if (!entry.panel.face) continue;
   for (let j = 0; j < paths.length; j++) {
    const path = paths[j];
    if (path.surface.id === entry.panel.face.id && path.state === 'travel') drawPath(path, entry.panel.face, entry.normal);
   }
  }

  // Local release/blocked sparks
  for (let i = 0; i < sparks.length; i++) {
   const item = sparks[i];
   const age = now - item.born;
   if (age < 0 || age >= item.life) continue;
   const sx = item.x + item.vx * age;
   const syPos = item.y + item.vy * age + 155 * age * age;
   ctx.save();
   ctx.globalAlpha *= clamp((item.life - age) / 0.18, 0, 1);
   ctx.fillStyle = item.color;
   ctx.fillRect(sx - item.size / 2, syPos - item.size / 2, item.size, item.size);
   ctx.restore();
  }
 }

 function snapshot(toStagePoint) {
  const arrows = [];
  for (let i = 0; i < hitRects.length; i++) {
   const hit = hitRects[i];
   if (pick(hit.x, hit.y) !== hit) continue;
   const stagePt = toStagePoint ? toStagePoint(hit.x, hit.y) : {x: hit.x, y: hit.y};
   arrows.push({
    id: hit.path.id,
    face: hit.path.surface.id,
    blocked: pathBlocked(hit.path, paths),
    x: stagePt.x,
    y: stagePt.y,
   });
  }
  return {removed, total: paths.length, interacted, arrows};
 }

 function reset() {
  removed = 0;
  interacted = false;
  frameFaces = [];
  hitRects = [];
  sparks = [];
  sparkSeed = 1;
  for (let i = 0; i < paths.length; i++) {
   paths[i].state = 'ready';
   paths[i].started = 0;
   paths[i].hit = -1;
  }
 }

 return {
  behavior,
  get removed() { return removed; },
  get total() { return paths.length; },
  markInteracted() { interacted = true; },
  step,
  render,
  pick,
  tap,
  snapshot,
  reset,
 };
}
