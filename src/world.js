// 맵 만들기: 비 오는 밤 컨테이너 야적장
import * as THREE from 'three';

// ---------- 절차적 텍스처 도구 ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function periodicNoise(P, seed) {
  const rnd = mulberry32(seed);
  const g = new Float32Array(P * P);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % P) + P) % P, y0 = ((yi % P) + P) % P;
    const x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = g[y0 * P + x0], b = g[y0 * P + x1], c = g[y1 * P + x0], d = g[y1 * P + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

// 이음매 없이 반복되는 fbm 노이즈
function fbm(size, octaves, baseP, seed) {
  const out = new Float32Array(size * size);
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push({ n: periodicNoise(baseP << o, seed + o * 101), p: baseP << o, a: Math.pow(0.5, o) });
  let norm = 0; for (const l of layers) norm += l.a;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let s = 0;
    for (const l of layers) s += l.n((x / size) * l.p, (y / size) * l.p) * l.a;
    out[y * size + x] = s / norm;
  }
  return out;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(c, { srgb = true, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

// 높이값 배열에서 노멀맵 만들기
function normalFromHeight(h, size, strength) {
  const c = canvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
    const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz);
    const i = (y * size + x) * 4;
    img.data[i] = (nx / len * 0.5 + 0.5) * 255;
    img.data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
    img.data[i + 2] = (nz / len * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function asphaltTextures() {
  const S = 512;
  const h = fbm(S, 6, 8, 11);
  const fine = fbm(S, 2, 128, 77);
  const rnd = mulberry32(5);
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const height = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    let v = 0.075 + h[i] * 0.07 + fine[i] * 0.03;
    const r = rnd();
    if (r > 0.985) v += 0.08 * rnd(); // 골재 알갱이
    if (r < 0.01) v *= 0.6;
    height[i] = fine[i] * 0.6 + (r > 0.985 ? 0.5 : 0);
    const k = Math.min(1, v);
    img.data[i * 4] = k * 255 * 0.98;
    img.data[i * 4 + 1] = k * 255;
    img.data[i * 4 + 2] = k * 255 * 1.04;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // 균열
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  for (let k = 0; k < 7; k++) {
    ctx.lineWidth = 0.8 + rnd() * 1.2;
    ctx.beginPath();
    let x = rnd() * S, y = rnd() * S;
    ctx.moveTo(x, y);
    for (let s = 0; s < 14; s++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  return {
    map: toTexture(c, { repeat: [20, 20] }),
    normal: toTexture(normalFromHeight(height, S, 2.2), { srgb: false, repeat: [20, 20] }),
  };
}

// 물웅덩이 모양 (반복 안 됨, 바닥 전체 한 장)
function puddleMask(size, seed) {
  const S = 512;
  const n = fbm(S, 5, 6, seed);
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    let a = (n[i] - 0.6) / 0.06;
    a = Math.max(0, Math.min(1, a));
    const v = a * 255;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = toTexture(c, { srgb: false });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function containerTextures(hex, seed) {
  const W = 512, H = 256;
  const rnd = mulberry32(seed);
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, W, H);
  // 골판 음영
  for (let x = 0; x < W; x += 16) {
    const g = ctx.createLinearGradient(x, 0, x + 16, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.28)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.06)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 16, H);
  }
  // 녹물 자국
  for (let i = 0; i < 60; i++) {
    const x = rnd() * W, y = rnd() * H * 0.4, len = 30 + rnd() * 160, w = 1 + rnd() * 4;
    const g = ctx.createLinearGradient(0, y, 0, y + len);
    g.addColorStop(0, `rgba(${90 + rnd() * 40},${40 + rnd() * 20},15,${0.25 + rnd() * 0.35})`);
    g.addColorStop(1, 'rgba(60,30,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, len);
  }
  // 아래쪽 흙때
  const dg = ctx.createLinearGradient(0, H * 0.7, 0, H);
  dg.addColorStop(0, 'rgba(20,15,10,0)');
  dg.addColorStop(1, 'rgba(20,15,10,0.7)');
  ctx.fillStyle = dg;
  ctx.fillRect(0, 0, W, H);
  // 위쪽 테두리 녹
  ctx.fillStyle = 'rgba(70,35,15,0.5)';
  ctx.fillRect(0, 0, W, 6);
  ctx.fillRect(0, H - 8, W, 8);
  // 스텐실 글씨
  ctx.save();
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = 'rgba(235,235,225,0.75)';
  const code = ['NYRD', 'KMTU', 'HLXU', 'SGCU'][Math.floor(rnd() * 4)];
  ctx.fillText(`${code} ${Math.floor(100000 + rnd() * 899999)}`, 30, 60);
  ctx.font = 'bold 16px Arial, sans-serif';
  ctx.fillText('MAX GROSS 30,480 KG', 30, 86);
  ctx.restore();
  // 긁힘
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  for (let i = 0; i < 40; i++) {
    ctx.beginPath();
    const x = rnd() * W, y = rnd() * H;
    ctx.moveTo(x, y); ctx.lineTo(x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 10);
    ctx.stroke();
  }
  // 골판 노멀
  const nc = canvas(64, 4);
  const nctx = nc.getContext('2d');
  for (let x = 0; x < 64; x++) {
    const s = Math.cos((x / 16) * Math.PI * 2);
    nctx.fillStyle = `rgb(${Math.round((s * 0.6 * 0.5 + 0.5) * 255)},128,${Math.round(0.8 * 255)})`;
    nctx.fillRect(x, 0, 1, 4);
  }
  const map = toTexture(c);
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  return { map, normal: toTexture(nc, { srgb: false, repeat: [8, 1] }) };
}

function concreteTexture(seed, tint = 1) {
  const S = 256;
  const n = fbm(S, 5, 4, seed);
  const f = fbm(S, 2, 64, seed + 9);
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = (0.33 + n[i] * 0.22 + f[i] * 0.08) * tint;
    img.data[i * 4] = v * 255; img.data[i * 4 + 1] = v * 252; img.data[i * 4 + 2] = v * 245; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c);
}

function woodTexture(seed) {
  const W = 256, H = 256;
  const rnd = mulberry32(seed);
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  const n = fbm(W, 4, 4, seed);
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const grain = Math.sin((x * 0.15) + n[y * W + x] * 12) * 0.5 + 0.5;
    const v = 0.32 + grain * 0.12 + n[y * W + x] * 0.1;
    const i = (y * W + x) * 4;
    img.data[i] = v * 255 * 1.05; img.data[i + 1] = v * 190; img.data[i + 2] = v * 120; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  for (let y = 0; y < H; y += 64) ctx.fillRect(0, y, W, 3);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 0; i < 12; i++) ctx.fillRect(rnd() * W, rnd() * H, 4, 4);
  // 테두리 각재
  ctx.strokeStyle = 'rgba(30,18,8,0.9)';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, W - 14, H - 14);
  return toTexture(c);
}

// ---------- 맵 ----------
export const MAP_HALF = 32;

export function buildWorld(scene, assets, quality) {
  const colliders = []; // {minX,maxX,minZ,maxZ}
  const updaters = [];
  const lamps = [];

  const addCollider = (cx, cz, sx, sz) => colliders.push({ minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2 });

  // 조명 환경
  scene.background = new THREE.Color(0x04060a);
  scene.fog = new THREE.FogExp2(0x070a10, 0.028);

  const hemi = new THREE.HemisphereLight(0x5d7398, 0x15171c, 0.9);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fa6d8, 0.55);
  moon.position.set(-20, 40, -10);
  scene.add(moon);
  scene.add(moon.target);

  // 바닥
  const asph = asphaltTextures();
  const groundMat = new THREE.MeshStandardMaterial({
    map: asph.map, normalMap: asph.normal, normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.68, metalness: 0.0, envMapIntensity: 0.6,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // 차선 페인트 (빛바랜 노란 선)
  const paintMat = new THREE.MeshStandardMaterial({ color: 0x8a7a3a, roughness: 0.5, transparent: true, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -2 });
  const addLine = (x, z, w, l) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), paintMat);
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.005, z); m.receiveShadow = true; scene.add(m);
  };
  for (let i = -3; i <= 3; i++) addLine(i * 7, 0, 0.18, 10);
  addLine(0, -6, 48, 0.18); addLine(0, 6, 48, 0.18);

  // 물웅덩이 레이어
  const water = assets.waterNormal;
  water.wrapS = water.wrapT = THREE.RepeatWrapping;
  water.repeat.set(16, 16);
  const puddleMat = new THREE.MeshStandardMaterial({
    color: 0x0c0f14, roughness: 0.12, metalness: 0.0, opacity: 0.6,
    normalMap: water, normalScale: new THREE.Vector2(0.07, 0.07),
    alphaMap: puddleMask(140, 31), transparent: true, depthWrite: false, envMapIntensity: 1.2,
    polygonOffset: true, polygonOffsetFactor: -4,
  });
  const puddles = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), puddleMat);
  puddles.rotation.x = -Math.PI / 2;
  puddles.position.y = 0.01;
  puddles.receiveShadow = true;
  puddles.renderOrder = 1;
  scene.add(puddles);
  updaters.push((t) => { water.offset.set(t * 0.013, t * 0.021); });

  // 담장 (벽돌)
  const bd = assets.brick;
  const wallMats = [];
  const brickMat = (len) => {
    const m = new THREE.MeshStandardMaterial({
      map: bd.diffuse.clone(), bumpMap: bd.bump.clone(), bumpScale: 3, roughnessMap: bd.rough.clone(),
      color: 0x8c8580, roughness: 1, envMapIntensity: 0.4,
    });
    for (const t of [m.map, m.bumpMap, m.roughnessMap]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(len / 2.2, 2.2); t.needsUpdate = true; }
    wallMats.push(m);
    return m;
  };
  const capMat = new THREE.MeshStandardMaterial({ map: concreteTexture(3, 0.8), roughness: 0.85 });
  const WALL_H = 4.2, WALL_T = 0.6, GATE = 5;
  const addWall = (x, z, len, alongX) => {
    const g = new THREE.BoxGeometry(alongX ? len : WALL_T, WALL_H, alongX ? WALL_T : len);
    const m = new THREE.Mesh(g, brickMat(len));
    m.position.set(x, WALL_H / 2, z);
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    const cap = new THREE.Mesh(new THREE.BoxGeometry((alongX ? len : WALL_T) + 0.15, 0.2, (alongX ? WALL_T : len) + 0.15), capMat);
    cap.position.set(x, WALL_H + 0.1, z);
    cap.castShadow = true;
    scene.add(cap);
    addCollider(x, z, alongX ? len : WALL_T, alongX ? WALL_T : len);
  };
  const H = MAP_HALF;
  const seg = (H * 2 - GATE) / 2;
  for (const s of [-1, 1]) {
    addWall(-H + seg / 2, s * H, seg, true);
    addWall(H - seg / 2, s * H, seg, true);
    addWall(s * H, -H + seg / 2, seg, false);
    addWall(s * H, H - seg / 2, seg, false);
  }
  // 문 기둥과 경고등
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.5, metalness: 0.7 });
  const warnMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2a10, emissiveIntensity: 3 });
  const gates = [[0, -H], [0, H], [-H, 0], [H, 0]];
  const warnLights = [];
  for (const [gx, gz] of gates) {
    for (const s of [-1, 1]) {
      const px = gx === 0 ? s * GATE / 2 : gx, pz = gz === 0 ? s * GATE / 2 : gz;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, 5, 0.7), postMat);
      post.position.set(px, 2.5, pz); post.castShadow = true; scene.add(post);
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), warnMat.clone());
      w.position.set(px, 5.15, pz); scene.add(w);
      warnLights.push(w);
    }
  }
  updaters.push((t) => {
    for (let i = 0; i < warnLights.length; i++) {
      const on = Math.sin(t * 4 + (i >> 1) * 1.3) > 0;
      warnLights[i].material.emissiveIntensity = on ? 4 : 0.2;
    }
  });

  // 컨테이너
  const contCols = ['#7a2a1e', '#1f4d5c', '#2b3550', '#6b5a2a', '#3d4a2c'];
  const contMats = contCols.map((c, i) => {
    const t = containerTextures(c, 100 + i);
    return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.62, metalness: 0.35, envMapIntensity: 0.8 });
  });
  const endMat = contMats.map((m) => { const e = m.clone(); e.normalMap = null; return e; });
  const CL = 6.1, CW = 2.44, CH = 2.6;
  const contGeo = new THREE.BoxGeometry(CL, CH, CW);
  const addContainer = (x, z, rotY, ci, stack = 1) => {
    for (let s = 0; s < stack; s++) {
      const mi = (ci + s) % contMats.length;
      const mats = [endMat[mi], endMat[mi], endMat[mi], endMat[mi], contMats[mi], contMats[mi]];
      const m = new THREE.Mesh(contGeo, mats);
      m.position.set(x + (s ? 0.12 : 0), CH / 2 + s * CH, z);
      m.rotation.y = rotY + (s ? 0.03 : 0);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
    const along = Math.abs(Math.sin(rotY)) < 0.5;
    addCollider(x, z, along ? CL : CW, along ? CW : CL);
  };
  addContainer(-14, -14, 0, 0, 2);
  addContainer(-14, -11.2, 0, 1, 1);
  addContainer(14, 14, 0, 2, 2);
  addContainer(14, 11.2, 0, 3);
  addContainer(-20, 12, Math.PI / 2, 4, 2);
  addContainer(21, -13, Math.PI / 2, 1, 1);
  addContainer(-4, -22, 0, 2, 1);
  addContainer(6, 22, 0, 0, 1);
  addContainer(-26, -4, Math.PI / 2, 3, 2);
  addContainer(26, 5, Math.PI / 2, 4, 1);

  // 콘크리트 방호벽
  const barrierMat = new THREE.MeshStandardMaterial({ map: concreteTexture(21, 1.1), roughness: 0.9, color: 0xbbbbbb });
  const bShape = new THREE.Shape();
  bShape.moveTo(-0.3, 0); bShape.lineTo(0.3, 0); bShape.lineTo(0.22, 0.25); bShape.lineTo(0.1, 0.85); bShape.lineTo(-0.1, 0.85); bShape.lineTo(-0.22, 0.25); bShape.closePath();
  const bGeo = new THREE.ExtrudeGeometry(bShape, { depth: 2.4, bevelEnabled: false });
  bGeo.translate(0, 0, -1.2);
  const addBarrier = (x, z, rot) => {
    const m = new THREE.Mesh(bGeo, barrierMat);
    m.position.set(x, 0, z); m.rotation.y = rot;
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    const along = Math.abs(Math.sin(rot)) > 0.5;
    addCollider(x, z, along ? 2.4 : 0.6, along ? 0.6 : 2.4);
  };
  addBarrier(-6, 3, Math.PI / 2); addBarrier(-3.4, 3.3, Math.PI / 2);
  addBarrier(7, -3, Math.PI / 2); addBarrier(9.6, -3.2, Math.PI / 2);
  addBarrier(3, 12, 0); addBarrier(-9, -8, 0);
  addBarrier(18, -2, 0); addBarrier(-18, 2, 0);

  // 드럼통
  const barrelMats = [0x1d3a66, 0x7a1d18, 0x2e3a24].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.55 }));
  const barrelGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 20);
  const ribGeo = new THREE.TorusGeometry(0.305, 0.018, 6, 24);
  const addBarrel = (x, z, ci, tipped = false) => {
    const g = new THREE.Group();
    const b = new THREE.Mesh(barrelGeo, barrelMats[ci]); b.castShadow = true; b.receiveShadow = true; g.add(b);
    for (const y of [-0.15, 0.15]) { const r = new THREE.Mesh(ribGeo, barrelMats[ci]); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
    if (tipped) { g.rotation.z = Math.PI / 2; g.rotation.y = x * 0.7; g.position.set(x, 0.3, z); }
    else g.position.set(x, 0.45, z);
    scene.add(g);
    addCollider(x, z, 0.62, 0.62);
  };
  [[-12, 5, 0], [-11.3, 5.5, 1], [-11.8, 6.2, 0], [10, 7, 2], [10.6, 7.4, 0], [-22, -18, 1], [23, 19, 2], [4, -14, 0], [4.6, -13.5, 1]].forEach(([x, z, c]) => addBarrel(x, z, c));
  addBarrel(-10.5, 6.8, 2, true);

  // 나무 상자
  const crateMat = new THREE.MeshStandardMaterial({ map: woodTexture(7), roughness: 0.85 });
  const addCrate = (x, z, s, rot, y = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), crateMat);
    m.position.set(x, y + s / 2, z); m.rotation.y = rot;
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    if (y === 0) addCollider(x, z, s * 1.1, s * 1.1);
  };
  addCrate(-2, -14, 1.2, 0.2); addCrate(-0.6, -14.3, 1.0, -0.1); addCrate(-1.4, -14.1, 0.9, 0.5, 1.2);
  addCrate(15, -6, 1.2, 0.3); addCrate(16.2, -5.6, 1.0, 0);
  addCrate(-16, 20, 1.3, 0.1); addCrate(20, 25, 1.1, -0.3);

  // 창고 건물 (북쪽 바깥 느낌으로 맵 안쪽 벽면에 붙임)
  const shedMat = new THREE.MeshStandardMaterial({ map: concreteTexture(44, 0.7), roughness: 0.9 });
  const shed = new THREE.Mesh(new THREE.BoxGeometry(14, 6.5, 6), shedMat);
  shed.position.set(-17, 3.25, -27.5); shed.castShadow = true; shed.receiveShadow = true;
  scene.add(shed);
  addCollider(-17, -27.5, 14, 6);
  const doorTex = containerTextures('#4a4d52', 9).normal; doorTex.repeat.set(1, 20); doorTex.rotation = Math.PI / 2;
  const door = new THREE.Mesh(new THREE.PlaneGeometry(5, 4.2), new THREE.MeshStandardMaterial({ color: 0x45484d, metalness: 0.7, roughness: 0.4, normalMap: doorTex }));
  door.position.set(-17, 2.1, -24.48); scene.add(door);
  // 형광등
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xcfe8ff, emissiveIntensity: 5 });
  const tube = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.12), tubeMat);
  tube.position.set(-17, 4.6, -24.4); scene.add(tube);
  const tubeLight = new THREE.PointLight(0xbfdcff, 18, 16, 2);
  tubeLight.position.set(-17, 4.4, -23.6); scene.add(tubeLight);
  updaters.push((t) => {
    const f = (Math.sin(t * 37) + Math.sin(t * 91)) > 1.6 || (t % 7 > 6.6 && Math.random() > 0.4);
    tubeMat.emissiveIntensity = f ? 0.3 : 5;
    tubeLight.intensity = f ? 1 : 18;
  });
  // 창문 불빛
  const winMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffc070, emissiveIntensity: 1.6 });
  for (const wx of [-22.5, -11.5]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9), winMat);
    w.position.set(wx, 4.5, -24.48); scene.add(w);
  }

  // 가로등 (나트륨 주황빛)
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.4, metalness: 0.8 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffb060, emissiveIntensity: 2.5 });
  const coneTex = (() => {
    const c = canvas(4, 128); const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 4, 128);
    return toTexture(c, { srgb: false });
  })();
  const addLamp = (x, z, dirX, dirZ, flicker = false) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 7, 10), poleMat);
    pole.position.set(x, 3.5, z); pole.castShadow = true; scene.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.08), poleMat);
    const ang = Math.atan2(dirZ, dirX);
    arm.position.set(x + dirX * 0.8, 6.95, z + dirZ * 0.8); arm.rotation.y = -ang; scene.add(arm);
    const hx = x + dirX * 1.6, hz = z + dirZ * 1.6;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 0.3), headMat.clone());
    head.position.set(hx, 6.88, hz); head.rotation.y = -ang; scene.add(head);
    const light = new THREE.PointLight(0xff9a48, 60, 20, 1.6);
    light.position.set(hx, 6.6, hz); scene.add(light);
    // 빗속 빛줄기
    const coneMat = new THREE.MeshBasicMaterial({ color: 0xff9a50, alphaMap: coneTex, transparent: true, opacity: 0.022, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 3.2, 6.8, 24, 1, true), coneMat);
    cone.position.set(hx, 3.45, hz); cone.visible = false;
    addCollider(x, z, 0.35, 0.35);
    const L = { light, head, cone, base: 60, flicker };
    lamps.push(L);
  };
  addLamp(-8, -2, 1, 0);
  addLamp(8, 2, -1, 0, true);
  addLamp(-6, 18, 0, -1);
  addLamp(9, -19, 0, 1);
  updaters.push((t) => {
    for (const L of lamps) {
      if (!L.flicker) continue;
      const k = Math.sin(t * 23) * Math.sin(t * 3.1) > 0.55 ? 0.15 : 1;
      L.light.intensity = L.base * k;
      L.head.material.emissiveIntensity = 2.5 * k;
      L.cone.material.opacity = 0.022 * k;
    }
  });

  // 타이어 더미
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0d0d0d, roughness: 0.75 });
  const tireGeo = new THREE.TorusGeometry(0.42, 0.18, 10, 20);
  for (const [x, z, n] of [[22, -22, 3], [-24, 22, 2]]) {
    for (let i = 0; i < n; i++) {
      const t = new THREE.Mesh(tireGeo, tireMat);
      t.rotation.x = Math.PI / 2; t.position.set(x + (i % 2) * 0.05, 0.18 + i * 0.34, z);
      t.castShadow = true; scene.add(t);
    }
    addCollider(x, z, 1.2, 1.2);
  }

  // 길찾기 격자 (적이 장애물을 돌아오게)
  const grid = makeGrid(colliders);

  const spawnPoints = [[0, -H - 5], [0, H + 5], [-H - 5, 0], [H + 5, 0]];

  return {
    colliders, grid, spawnPoints, hemi, moon, lamps,
    update(t) { for (const u of updaters) u(t); },
  };
}

// ---------- 길찾기 ----------
export const GRID = { min: -42, size: 84, cell: 1 };

function makeGrid(colliders) {
  const N = GRID.size;
  const blocked = new Uint8Array(N * N);
  const pad = 0.45;
  for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) {
    const x = GRID.min + gx + 0.5, z = GRID.min + gz + 0.5;
    for (const c of colliders) {
      if (x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad) { blocked[gz * N + gx] = 1; break; }
    }
  }
  return { blocked, dist: new Float32Array(N * N).fill(1e9) };
}

export function cellOf(x, z) {
  const gx = Math.floor(x - GRID.min), gz = Math.floor(z - GRID.min);
  if (gx < 0 || gz < 0 || gx >= GRID.size || gz >= GRID.size) return -1;
  return gz * GRID.size + gx;
}

// 플레이어들 위치에서 퍼져나가는 거리장 계산
export function updateFlowField(grid, targets) {
  const N = GRID.size;
  const { blocked, dist } = grid;
  dist.fill(1e9);
  const queue = new Int32Array(N * N);
  let head = 0, tail = 0;
  for (const t of targets) {
    const c = cellOf(t.x, t.z);
    if (c >= 0) { dist[c] = 0; queue[tail++] = c; }
  }
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  // 대각선 가중치가 있어서 단순 BFS 대신 몇 번 완화 반복
  while (head < tail) {
    const c = queue[head++];
    const cx = c % N, cz = (c / N) | 0;
    for (const [dx, dz, w] of DIRS) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const n = nz * N + nx;
      if (blocked[n]) continue;
      if (dx && dz && (blocked[cz * N + nx] || blocked[nz * N + cx])) continue;
      const d = dist[c] + w;
      if (d < dist[n] - 0.01) {
        dist[n] = d;
        if (tail < queue.length) queue[tail++] = n;
        else { queue.copyWithin(0, head, tail); tail -= head; head = 0; queue[tail++] = n; }
      }
    }
  }
}

export function flowDir(grid, x, z, out) {
  const N = GRID.size;
  const c = cellOf(x, z);
  out.x = 0; out.z = 0;
  if (c < 0) return false;
  const cx = c % N, cz = (c / N) | 0;
  let best = grid.dist[c], bx = 0, bz = 0;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dz) continue;
    const nx = cx + dx, nz = cz + dz;
    if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
    const n = nz * N + nx;
    if (grid.blocked[n]) continue;
    if (dx && dz && (grid.blocked[cz * N + nx] || grid.blocked[nz * N + cx])) continue;
    if (grid.dist[n] < best) { best = grid.dist[n]; bx = dx; bz = dz; }
  }
  if (!bx && !bz) return false;
  // 다음 칸 중심 쪽으로
  const tx = GRID.min + cx + bx + 0.5, tz = GRID.min + cz + bz + 0.5;
  const dx = tx - x, dz = tz - z, l = Math.hypot(dx, dz) || 1;
  out.x = dx / l; out.z = dz / l;
  return true;
}

// 원과 상자 충돌 밀어내기
export function resolveCircle(pos, r, colliders) {
  for (const c of colliders) {
    const qx = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const qz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - qx, dz = pos.z - qz;
    const d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        pos.x = qx + (dx / d) * r; pos.z = qz + (dz / d) * r;
      } else {
        // 중심이 상자 안: 가장 가까운 면으로
        const l = pos.x - c.minX, rr = c.maxX - pos.x, u = pos.z - c.minZ, dd = c.maxZ - pos.z;
        const m = Math.min(l, rr, u, dd);
        if (m === l) pos.x = c.minX - r; else if (m === rr) pos.x = c.maxX + r; else if (m === u) pos.z = c.minZ - r; else pos.z = c.maxZ + r;
      }
    }
  }
}

// 선분(총알)과 상자: 처음 맞는 t (0~1), 없으면 1
export function segmentVsBoxes(x0, z0, x1, z1, colliders) {
  let best = 1;
  const dx = x1 - x0, dz = z1 - z0;
  for (const c of colliders) {
    let tmin = 0, tmax = best;
    if (Math.abs(dx) < 1e-9) { if (x0 < c.minX || x0 > c.maxX) continue; }
    else {
      let t1 = (c.minX - x0) / dx, t2 = (c.maxX - x0) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(dz) < 1e-9) { if (z0 < c.minZ || z0 > c.maxZ) continue; }
    else {
      let t1 = (c.minZ - z0) / dz, t2 = (c.maxZ - z0) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin < best) best = tmin;
  }
  return best;
}
