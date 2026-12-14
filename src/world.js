// 맵 만들기: 비 오는 밤, 세 구역 (컨테이너 야적장, 부두, 주유소 거리)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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


function panelTexture(seed) {
  // 프리캐스트 콘크리트 담장: 텍스처 한 장 = 3m
  const S = 256;
  const n = fbm(S, 5, 4, seed), f = fbm(S, 2, 64, seed + 5);
  const rnd = mulberry32(seed);
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = 0.3 + n[i] * 0.2 + f[i] * 0.07;
    img.data[i * 4] = v * 250; img.data[i * 4 + 1] = v * 250; img.data[i * 4 + 2] = v * 246; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // 빗물 자국
  for (let i = 0; i < 26; i++) {
    const x = rnd() * S, len = 40 + rnd() * 200;
    const g = ctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, `rgba(10,12,14,${0.25 + rnd() * 0.3})`);
    g.addColorStop(1, 'rgba(10,12,14,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 2 + rnd() * 5, len);
  }
  // 판 이음새와 고정 구멍
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(0, 0, 3, S);
  for (const y of [40, 128, 216]) for (const x of [40, 216]) { ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); }
  return toTexture(c);
}

function slabTexture(seed) {
  // 부두 바닥 콘크리트 판: 한 장 = 8m (4m 판 2x2)
  const S = 512;
  const n = fbm(S, 5, 4, seed), f = fbm(S, 2, 96, seed + 3);
  const rnd = mulberry32(seed);
  const tints = [1, 0.9, 1.07, 0.95];
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const t = tints[(x >> 8) + (y >> 8) * 2];
    const v = (0.13 + n[i] * 0.1 + f[i] * 0.04) * t;
    img.data[i * 4] = v * 255; img.data[i * 4 + 1] = v * 255; img.data[i * 4 + 2] = v * 258; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // 기름 얼룩
  for (let i = 0; i < 9; i++) {
    const x = rnd() * S, y = rnd() * S, r = 10 + rnd() * 40;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.7)';
  for (const p of [0, 256]) { ctx.fillRect(p, 0, 3, S); ctx.fillRect(0, p, S, 3); }
  return toTexture(c);
}

function sidingTexture(seed, base) {
  // 창고 골함석 벽: 한 장 = 4m
  const S = 256;
  const rnd = mulberry32(seed);
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = base; ctx.fillRect(0, 0, S, S);
  for (let x = 0; x < S; x += 16) {
    const g = ctx.createLinearGradient(x, 0, x + 16, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.3)'); g.addColorStop(0.4, 'rgba(255,255,255,0.07)'); g.addColorStop(1, 'rgba(0,0,0,0.3)');
    ctx.fillStyle = g; ctx.fillRect(x, 0, 16, S);
  }
  for (let i = 0; i < 30; i++) {
    const x = rnd() * S, y = rnd() * S * 0.5, len = 30 + rnd() * 120;
    const g = ctx.createLinearGradient(0, y, 0, y + len);
    g.addColorStop(0, `rgba(${80 + rnd() * 40},40,15,${0.2 + rnd() * 0.3})`); g.addColorStop(1, 'rgba(60,30,10,0)');
    ctx.fillStyle = g; ctx.fillRect(x, y, 1 + rnd() * 3, len);
  }
  return toTexture(c);
}

function shutterTexture() {
  const W = 128, H = 256;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#5e6266'; ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 8) {
    const g = ctx.createLinearGradient(0, y, 0, y + 8);
    g.addColorStop(0, 'rgba(255,255,255,0.12)'); g.addColorStop(0.5, 'rgba(0,0,0,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = g; ctx.fillRect(0, y, W, 8);
  }
  // 아래 경고 띠
  ctx.save();
  ctx.beginPath(); ctx.rect(0, H - 22, W, 22); ctx.clip();
  ctx.fillStyle = '#151515'; ctx.fillRect(0, H - 22, W, 22);
  ctx.fillStyle = '#c9a21c';
  for (let x = -30; x < W + 30; x += 22) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 11, H); ctx.lineTo(x + 33, H - 22); ctx.lineTo(x + 22, H - 22); ctx.fill(); }
  ctx.restore();
  const rnd = mulberry32(77);
  for (let i = 0; i < 18; i++) {
    const x = rnd() * W, len = 20 + rnd() * 80, y = rnd() * H * 0.6;
    ctx.fillStyle = `rgba(90,45,18,${0.15 + rnd() * 0.25})`; ctx.fillRect(x, y, 2, len);
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function stripeTexture() {
  const S = 128;
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#161616'; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#b8921a';
  for (let x = -S; x < S * 2; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 32, 0); ctx.lineTo(x + 32 + S, S); ctx.lineTo(x + S, S); ctx.fill(); }
  const rnd = mulberry32(3);
  for (let i = 0; i < 90; i++) { ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.35})`; ctx.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 6, 2 + rnd() * 6); }
  return toTexture(c);
}

function chainTexture(hole) {
  const W = 256, H = 128;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(160,168,176,1)';
  ctx.lineWidth = 1.5;
  for (let k = -H; k < W + H; k += 11) {
    ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k + H, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(k, H); ctx.lineTo(k + H, 0); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(120,126,132,1)';
  ctx.fillRect(0, 0, W, 4); ctx.fillRect(0, H - 3, W, 3);
  if (hole) {
    const rnd = mulberry32(19);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    const cx = W * 0.5, cy = H * 0.66;
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = 1 + (rnd() - 0.5) * 0.35;
      const x = cx + Math.cos(a) * 62 * r, y = cy + Math.sin(a) * 48 * r;
      i ? ctx.lineTo(x, Math.min(H + 4, y)) : ctx.moveTo(x, y);
    }
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function glowDecalTexture() {
  const c = canvas(128, 128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function arrowTexture() {
  const W = 256, H = 128;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(214,176,40,0.9)';
  for (const x of [20, 95, 170]) {
    ctx.beginPath(); ctx.moveTo(x, 14); ctx.lineTo(x + 34, 14); ctx.lineTo(x + 70, 64); ctx.lineTo(x + 34, 114); ctx.lineTo(x, 114); ctx.lineTo(x + 36, 64); ctx.closePath(); ctx.fill();
  }
  // 닳은 페인트
  const rnd = mulberry32(8);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 700; i++) { ctx.fillStyle = `rgba(0,0,0,${0.3 + rnd() * 0.7})`; ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 4, 1 + rnd() * 3); }
  ctx.globalCompositeOperation = 'source-over';
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function helipadTexture() {
  const S = 512;
  const c = canvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(40,44,48,0.85)'; ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(230,230,225,0.95)'; ctx.lineWidth = 10;
  ctx.setLineDash([36, 22]); ctx.strokeRect(14, 14, S - 28, S - 28); ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(232,190,40,0.95)'; ctx.lineWidth = 18;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, 190, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(240,240,235,0.95)';
  ctx.fillRect(170, 130, 44, 252); ctx.fillRect(298, 130, 44, 252); ctx.fillRect(170, 234, 172, 44);
  const rnd = mulberry32(31);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 1400; i++) { ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.6})`; ctx.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 5, 1 + rnd() * 4); }
  ctx.globalCompositeOperation = 'source-over';
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

const KO_FONT = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR","Noto Sans CJK KR","WenQuanYi Zen Hei",sans-serif';

function signTexture(text, { w = 512, h = 128, size = 80, weight = 'bold', font = KO_FONT, vertical = false, color = '#fff' } = {}) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  const draw = () => {
    if (vertical) {
      const chars = [...text];
      const step = h / chars.length;
      chars.forEach((ch, i) => ctx.fillText(ch, w / 2, step * (i + 0.5)));
    } else ctx.fillText(text, w / 2, h / 2 + 2);
  };
  ctx.shadowColor = color; ctx.shadowBlur = 16;
  draw(); draw();
  ctx.shadowBlur = 0;
  draw();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function facadeTexture(seed, { base = [62, 58, 55], cols = 2, shop = true, lit = 0.5, cool = 0.35 } = {}) {
  // 건물 외벽: 한 장 = 가로 8m, 세로 16m (4층)
  const W = 256, H = 512, FH = 128;
  const rnd = mulberry32(seed);
  const n = fbm(256, 4, 4, seed);
  const c = canvas(W, H), e = canvas(W, H);
  const ctx = c.getContext('2d'), ex = e.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = 0.75 + n[(y & 255) * 256 + x] * 0.5;
    const i = (y * W + x) * 4;
    img.data[i] = base[0] * v; img.data[i + 1] = base[1] * v; img.data[i + 2] = base[2] * v; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
  const warm = ['#ffcf8a', '#ffd9a0', '#ffb870', '#ffe2b8'];
  const coolC = ['#bcd6ff', '#9fc4ff', '#d8e8ff'];
  for (let f = 0; f < 4; f++) {
    const y0 = H - (f + 1) * FH;
    // 층 사이 띠
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, y0, W, 6);
    if (f === 0 && shop) {
      const sx = 14, sy = y0 + 30, sw = W - 28, sh = FH - 34;
      ctx.fillStyle = '#0b0d10'; ctx.fillRect(sx, sy, sw, sh);
      if (rnd() < 0.7) {
        const col = rnd() < 0.5 ? warm[(rnd() * 4) | 0] : coolC[(rnd() * 3) | 0];
        const g = ex.createLinearGradient(0, sy, 0, sy + sh);
        g.addColorStop(0, col); g.addColorStop(1, '#3a3020');
        ex.fillStyle = g; ex.fillRect(sx + 3, sy + 3, sw - 6, sh - 6);
        // 진열대 그림자
        ex.fillStyle = 'rgba(0,0,0,0.55)';
        for (let k = 0; k < 4; k++) ex.fillRect(sx + 12 + k * 58, sy + sh * 0.45, 40, sh * 0.55);
      } else {
        // 셔터 내려감
        ctx.fillStyle = '#4a4d50'; ctx.fillRect(sx, sy, sw, sh);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        for (let yy = sy; yy < sy + sh; yy += 6) ctx.fillRect(sx, yy, sw, 2);
      }
      ctx.strokeStyle = '#1a1c1e'; ctx.lineWidth = 6; ctx.strokeRect(sx, sy, sw, sh);
      continue;
    }
    for (let k = 0; k < cols; k++) {
      const cw = W / cols;
      const ww = cw * 0.56, wh = FH * 0.46;
      const wx = k * cw + (cw - ww) / 2, wy = y0 + FH * 0.28;
      ctx.fillStyle = '#16191d'; ctx.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
      ctx.fillStyle = '#090b0e'; ctx.fillRect(wx, wy, ww, wh);
      if (rnd() < lit) {
        const col = rnd() < cool ? coolC[(rnd() * 3) | 0] : warm[(rnd() * 4) | 0];
        ex.fillStyle = col; ex.globalAlpha = 0.45 + rnd() * 0.55;
        ex.fillRect(wx, wy, ww, wh);
        ex.globalAlpha = 1;
        // 커튼, 블라인드
        ex.fillStyle = 'rgba(0,0,0,0.6)';
        if (rnd() < 0.5) ex.fillRect(wx, wy, ww * (0.2 + rnd() * 0.3), wh);
        else for (let yy = wy; yy < wy + wh; yy += 7) ex.fillRect(wx, yy, ww, 2);
      }
      ctx.fillStyle = '#16191d'; ctx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      // 창 아래 물자국
      const g = ctx.createLinearGradient(0, wy + wh, 0, wy + wh + 60);
      g.addColorStop(0, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(wx, wy + wh + 5, ww, 60);
    }
  }
  return { map: toTexture(c), emissive: toTexture(e) };
}

function storefrontTexture() {
  const W = 512, H = 196;
  const c = canvas(W, H), e = canvas(W, H);
  const ctx = c.getContext('2d'), ex = e.getContext('2d');
  ctx.fillStyle = '#d8dcd8'; ctx.fillRect(0, 0, W, H);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
  // 위쪽 브랜드 띠
  ctx.fillStyle = '#1f7a4a'; ctx.fillRect(0, 0, W, 40);
  ctx.fillStyle = '#e65a1e'; ctx.fillRect(0, 40, W, 8);
  ex.fillStyle = '#0d3a22'; ex.fillRect(0, 0, W, 40);
  // 유리창
  const gy = 60, gh = 120;
  ctx.fillStyle = '#0a0c0e'; ctx.fillRect(10, gy, W - 20, gh);
  const g = ex.createLinearGradient(0, gy, 0, gy + gh);
  g.addColorStop(0, '#f4fbff'); g.addColorStop(1, '#9fb8c4');
  ex.fillStyle = g; ex.fillRect(14, gy + 4, W - 28, gh - 8);
  ex.fillStyle = 'rgba(20,30,35,0.7)';
  for (let k = 0; k < 7; k++) ex.fillRect(30 + k * 68, gy + 40, 46, gh - 44);
  ex.fillStyle = 'rgba(255,90,60,0.8)'; ex.fillRect(40, gy + 16, 120, 14);
  ctx.fillStyle = '#2a2d30';
  for (let x = 10; x <= W - 10; x += 100) ctx.fillRect(x - 3, gy, 6, gh);
  // 문
  ex.fillStyle = 'rgba(0,0,0,0.4)'; ex.fillRect(W / 2 - 40, gy + 10, 80, gh - 10);
  const map = toTexture(c), em = toTexture(e);
  map.wrapS = map.wrapT = em.wrapS = em.wrapT = THREE.ClampToEdgeWrapping;
  return { map, emissive: em };
}

function fasciaTexture() {
  const W = 2048, H = 52;
  const c = canvas(W, H), e = canvas(W, H);
  const ctx = c.getContext('2d'), ex = e.getContext('2d');
  ctx.fillStyle = '#e8e8e4'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c4221c'; ctx.fillRect(0, 30, W, 14);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
  ex.fillStyle = '#3a0a08'; ex.fillRect(0, 30, W, 14);
  for (const x of [520, 1530]) {
    ctx.fillStyle = '#c4221c'; ctx.fillRect(x - 150, 0, 300, H);
    ex.font = 'bold 30px Arial, sans-serif'; ex.textAlign = 'center'; ex.textBaseline = 'middle';
    ex.fillStyle = '#ffffff'; ex.fillText('NIGHT OIL', x, H / 2 + 1);
    ctx.font = 'bold 30px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff'; ctx.fillText('NIGHT OIL', x, H / 2 + 1);
  }
  const map = toTexture(c), em = toTexture(e);
  map.wrapS = map.wrapT = em.wrapS = em.wrapT = THREE.ClampToEdgeWrapping;
  return { map, emissive: em };
}

function priceTexture() {
  const W = 256, H = 352;
  const c = canvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#101214'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c4221c'; ctx.fillRect(0, 0, W, 86);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 44px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('NIGHT', W / 2, 30); ctx.fillText('OIL', W / 2, 66);
  const rows = [['휘발유', '1,689', '#ffd04a'], ['경유', '1,559', '#7dff8c'], ['LPG', '1,042', '#8cc8ff']];
  rows.forEach(([a, b, col], i) => {
    const y = 130 + i * 76;
    ctx.fillStyle = '#e8e8e8'; ctx.font = `bold 30px ${KO_FONT}`; ctx.textAlign = 'left'; ctx.fillText(a, 16, y);
    ctx.fillStyle = col; ctx.font = 'bold 42px "Courier New", monospace'; ctx.textAlign = 'right'; ctx.fillText(b, W - 14, y);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 기하 도구
function worldUV(geo, su, sv = su) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, p.getX(i) / su, -p.getZ(i) / su);
    else if (ax >= az) uv.setXY(i, p.getZ(i) / su, p.getY(i) / sv);
    else uv.setXY(i, p.getX(i) / su, p.getY(i) / sv);
  }
  uv.needsUpdate = true;
  return geo;
}

function boxGeo(cx, cy, cz, sx, sy, sz) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.translate(cx, cy, cz);
  return g;
}

function groundPlane(x0, x1, z0, z1, y = 0) {
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
  g.rotateX(-Math.PI / 2);
  g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  return g;
}

// 정적 물체를 재질별로 한 덩어리로 합쳐서 그리기 호출을 줄임
function batchGroup(group, parent) {
  group.updateMatrixWorld(true);
  const buckets = new Map();
  group.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    const total = g.attributes.position.count;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const gr of groups) {
      const mat = Array.isArray(o.material) ? mats[gr.materialIndex || 0] : o.material;
      if (!mat) continue;
      const start = gr.start, count = Math.min(gr.count, total - start);
      if (count <= 0) continue;
      const sub = new THREE.BufferGeometry();
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
        const a = g.attributes[name];
        const arr = a ? new Float32Array(a.array.slice(start * size, (start + count) * size)) : new Float32Array(count * size);
        sub.setAttribute(name, new THREE.BufferAttribute(arr, size));
      }
      let list = buckets.get(mat);
      if (!list) buckets.set(mat, (list = []));
      list.push(sub);
    }
    g.dispose();
  });
  const out = [];
  for (const [mat, list] of buckets) {
    const merged = mergeGeometries(list, false);
    for (const s of list) s.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = !mat.transparent && !mat.userData.noShadow;
    m.receiveShadow = !mat.userData.noReceive;
    if (mat.userData.renderOrder) m.renderOrder = mat.userData.renderOrder;
    parent.add(m);
    out.push(m);
  }
  return out;
}

// ---------- 구역 ----------
export const ZONES = [
  { key: 'A', name: '컨테이너 야적장', minX: -32, maxX: 32, minZ: -32, maxZ: 32, start: [0, 6] },
  { key: 'B', name: '부두', minX: 32, maxX: 86, minZ: -32, maxZ: 32, start: [37, 0] },
  { key: 'C', name: '주유소 거리', minX: 32, maxX: 96, minZ: -96, maxZ: -32, start: [60, -36.5] },
];
export function zoneAt(x, z) {
  for (let i = 0; i < ZONES.length; i++) {
    const Z = ZONES[i];
    if (x >= Z.minX && x < Z.maxX && z >= Z.minZ && z < Z.maxZ) return i;
  }
  return -1;
}
export const HELIPAD = { x: 86, z: -84, r: 5.5 };
export const MAP_HALF = 32;
const CAM_SLOPE = 17.5 / 10.5;

export function buildWorld(scene, assets, quality) {
  const colliders = [];
  const fences = [];
  const updaters = [];
  const lamps = [];
  const occluders = [];
  const gates = [];
  const S = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  const spawns = [[], [], []];

  const box = (minX, maxX, minZ, maxZ, o = {}) => {
    const c = { minX, maxX, minZ, maxZ, nb: !!o.nb, off: false };
    (o.player ? fences : colliders).push(c);
    return c;
  };
  const col = (cx, cz, sx, sz, o) => box(cx - sx / 2, cx + sx / 2, cz - sz / 2, cz + sz / 2, o);
  const colRot = (cx, cz, l, w, rot, o) => {
    const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
    const ex = (l * c + w * s) / 2, ez = (l * s + w * c) / 2;
    return box(cx - ex, cx + ex, cz - ez, cz + ez, o);
  };
  const put = (parent, geo, mat, x = 0, y = 0, z = 0, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    parent.add(m);
    return m;
  };
  const addOcc = (meshes, minX, maxX, minZ, maxZ, y0, y1, minOp = 0.2) => {
    occluders.push({ meshes, minX, maxX, minZ, maxZ, y0, y1, minOp, f: 1, faded: false });
  };

  // 조명 환경
  scene.background = new THREE.Color(0x04060a);
  scene.fog = new THREE.FogExp2(0x070a10, 0.028);
  const hemi = new THREE.HemisphereLight(0x5d7398, 0x15171c, 0.9);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fa6d8, 0.55);
  moon.position.set(-20, 40, -10);
  scene.add(moon);
  scene.add(moon.target);

  // ---------- 공용 재질 ----------
  const asph = asphaltTextures();
  for (const t of [asph.map, asph.normal]) t.repeat.set(1, 1);
  const groundMat = new THREE.MeshStandardMaterial({
    map: asph.map, normalMap: asph.normal, normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.68, metalness: 0.0, envMapIntensity: 0.6,
  });
  const roadMat = new THREE.MeshStandardMaterial({
    map: asph.map, normalMap: asph.normal, normalScale: new THREE.Vector2(0.15, 0.15), color: 0x8a8a8a,
    roughness: 0.55, envMapIntensity: 0.7, polygonOffset: true, polygonOffsetFactor: -1,
  });
  const slabMat = new THREE.MeshStandardMaterial({ map: slabTexture(71), roughness: 0.78, envMapIntensity: 0.6, polygonOffset: true, polygonOffsetFactor: -1 });
  const padMat = new THREE.MeshStandardMaterial({ map: concreteTexture(91, 0.95), roughness: 0.6, envMapIntensity: 0.7, polygonOffset: true, polygonOffsetFactor: -1 });
  const paintMat = new THREE.MeshStandardMaterial({ color: 0x8a7a3a, roughness: 0.5, transparent: true, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
  const whitePaint = new THREE.MeshStandardMaterial({ color: 0xa8a8a2, roughness: 0.5, transparent: true, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
  for (const m of [paintMat, whitePaint]) { m.userData.noShadow = true; m.userData.renderOrder = 1; }
  const concreteMat = new THREE.MeshStandardMaterial({ map: concreteTexture(3, 0.8), roughness: 0.85 });
  const curbMat = new THREE.MeshStandardMaterial({ map: concreteTexture(13, 1.0), roughness: 0.8, color: 0xb0b0b0 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.4, metalness: 0.8 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.45, metalness: 0.7 });
  const hazardMat = new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6, metalness: 0.2 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x0d0d0d, roughness: 0.75 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0a0e12, roughness: 0.05, metalness: 0.9, envMapIntensity: 1.6 });
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTexture(7), roughness: 0.85 });
  const paletteMat = new THREE.MeshStandardMaterial({ map: woodTexture(17), roughness: 0.9, color: 0xb09070 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xc99a1a, roughness: 0.5, metalness: 0.3 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffb060, emissiveIntensity: 2.5 });
  const coldHeadMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xdfe9ff, emissiveIntensity: 3.2 });
  const redLightMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a10, emissiveIntensity: 3 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.7, metalness: 0.4 });

  // ---------- 바닥 ----------
  const g1 = worldUV(groundPlane(-70, 86.6, -32, 70), 7);
  const g2 = worldUV(groundPlane(-70, 112, -124, -32), 7);
  for (const g of [g1, g2]) {
    const m = new THREE.Mesh(g, groundMat);
    m.receiveShadow = true;
    scene.add(m);
  }

  const water = assets.waterNormal;
  water.wrapS = water.wrapT = THREE.RepeatWrapping;
  const waterTexes = [];
  const puddleLayer = (x0, x1, z0, z1, seed) => {
    const wn = water.clone();
    wn.repeat.set((x1 - x0) / 8.5, (z1 - z0) / 8.5);
    wn.needsUpdate = true;
    waterTexes.push(wn);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x0c0f14, roughness: 0.12, metalness: 0.0, opacity: 0.6,
      normalMap: wn, normalScale: new THREE.Vector2(0.07, 0.07),
      alphaMap: puddleMask(140, seed), transparent: true, depthWrite: false, envMapIntensity: 1.2,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    const m = new THREE.Mesh(groundPlane(x0, x1, z0, z1, 0.01), mat);
    m.receiveShadow = true;
    m.renderOrder = 1;
    scene.add(m);
  };
  puddleLayer(-34, 32, -34, 34, 31);
  puddleLayer(32, 86, -32, 32, 47);
  puddleLayer(32, 98, -98, -32, 59);

  // 바다
  const seaN = water.clone();
  seaN.repeat.set(14, 18);
  seaN.needsUpdate = true;
  waterTexes.push(seaN);
  const seaMat = new THREE.MeshStandardMaterial({
    color: 0x05080c, roughness: 0.07, metalness: 0.15, normalMap: seaN, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.6,
  });
  const sea = new THREE.Mesh(groundPlane(86.6, 175, -32, 80, -1.0), seaMat);
  sea.receiveShadow = true;
  scene.add(sea);
  updaters.push((t) => {
    for (let i = 0; i < waterTexes.length - 1; i++) waterTexes[i].offset.set(t * 0.013, t * 0.021);
    seaN.offset.set(t * 0.006, t * 0.011);
  });

  // ---------- 가로등, 빛 웅덩이 ----------
  const glowTex = glowDecalTexture();
  const decalMats = new Map();
  const poolDecal = (zi, x, z, color, size, op) => {
    const key = color + ':' + op;
    let mat = decalMats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color, map: glowTex, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false });
      mat.userData.noShadow = true; mat.userData.noReceive = true; mat.userData.renderOrder = 2;
      decalMats.set(key, mat);
    }
    put(S[zi], groundPlane(x - size / 2, x + size / 2, z - size / 2, z + size / 2, 0.03), mat);
  };
  const addLamp = (L) => {
    L.k = 1;
    L.color = new THREE.Color(L.color);
    L.decay = L.decay ?? 1.6;
    lamps.push(L);
    return L;
  };
  const streetLamp = (zi, x, z, dx, dz, flicker = false) => {
    const g = S[zi];
    put(g, new THREE.CylinderGeometry(0.09, 0.13, 7, 10), steelMat, x, 3.5, z);
    put(g, new THREE.CylinderGeometry(0.22, 0.26, 0.4, 10), concreteMat, x, 0.2, z);
    const ang = Math.atan2(dz, dx);
    put(g, new THREE.BoxGeometry(1.6, 0.08, 0.08), steelMat, x + dx * 0.8, 6.95, z + dz * 0.8, -ang);
    const hx = x + dx * 1.6, hz = z + dz * 1.6;
    let mat = headMat;
    if (flicker) { mat = headMat.clone(); put(scene, new THREE.BoxGeometry(0.7, 0.12, 0.3), mat, hx, 6.88, hz, -ang); }
    else put(g, new THREE.BoxGeometry(0.7, 0.12, 0.3), mat, hx, 6.88, hz, -ang);
    col(x, z, 0.4, 0.4);
    poolDecal(zi, hx, hz, 0xff9a48, 12, 0.07);
    addLamp({
      x: hx, y: 6.6, z: hz, color: 0xff9a48, int: 60, dist: 20, decay: 1.6,
      fn: flicker ? (t, L) => { const k = Math.sin(t * 23) * Math.sin(t * 3.1) > 0.55 ? 0.15 : 1; L.k = k; mat.emissiveIntensity = 2.5 * k; } : null,
    });
  };
  const floodMast = (zi, x, z) => {
    const g = S[zi];
    put(g, new THREE.CylinderGeometry(0.14, 0.24, 11, 10), steelMat, x, 5.5, z);
    put(g, new THREE.CylinderGeometry(0.4, 0.45, 0.5, 10), concreteMat, x, 0.25, z);
    put(g, new THREE.BoxGeometry(1.8, 0.1, 0.5), steelMat, x, 11, z);
    for (const s of [-0.55, 0.55]) put(g, new THREE.BoxGeometry(0.5, 0.35, 0.4), coldHeadMat, x + s, 10.85, z);
    col(x, z, 0.6, 0.6);
    poolDecal(zi, x, z, 0xc8dcff, 20, 0.06);
    addLamp({ x, y: 10.4, z, color: 0xd6e4ff, int: 150, dist: 30, decay: 1.5 });
  };

  // ---------- 담장 ----------
  const bd = assets.brick;
  for (const t of [bd.diffuse, bd.bump, bd.rough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 1); t.needsUpdate = true; }
  const brickMat = new THREE.MeshStandardMaterial({
    map: bd.diffuse, bumpMap: bd.bump, bumpScale: 3, roughnessMap: bd.rough, color: 0x8c8580, roughness: 1, envMapIntensity: 0.4,
  });
  const panelMat = new THREE.MeshStandardMaterial({ map: panelTexture(57), roughness: 0.92, color: 0xa4a4a4, envMapIntensity: 0.4 });
  const BRICK = { mat: brickMat, h: 4.2, uv: 2.2 };
  const PANEL = { mat: panelMat, h: 3.8, uv: 3.0 };
  const WALL_T = 0.6;
  const addWall = (x0, z0, x1, z1, st) => {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    if (len < 0.1) return;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const sx = alongX ? len : WALL_T, sz = alongX ? WALL_T : len;
    const wall = new THREE.Mesh(worldUV(boxGeo(cx, st.h / 2, cz, sx, st.h, sz), st.uv), st.mat);
    const cap = new THREE.Mesh(boxGeo(cx, st.h + 0.1, cz, sx + 0.15, 0.2, sz + 0.15), concreteMat);
    for (const m of [wall, cap]) { m.castShadow = true; m.receiveShadow = true; scene.add(m); }
    addOcc([wall, cap], cx - sx / 2, cx + sx / 2, cz - sz / 2, cz + sz / 2, 0, st.h + 0.2, 0.25);
    col(cx, cz, sx, sz);
  };
  // 직선 담장 (구멍 위치 [중심, 폭])
  const wallLine = (alongX, fixed, a0, a1, gaps, st) => {
    let cur = a0 - WALL_T / 2;
    for (const [c, w] of gaps) {
      const e = c - w / 2;
      if (alongX) addWall(cur, fixed, e, fixed, st); else addWall(fixed, cur, fixed, e, st);
      cur = c + w / 2;
    }
    if (alongX) addWall(cur, fixed, a1 + WALL_T / 2, fixed, st); else addWall(fixed, cur, fixed, a1 + WALL_T / 2, st);
  };

  // 적이 넘어오는 구멍: 찢어진 철망, 사람만 막힘
  const chainHole = new THREE.MeshStandardMaterial({ map: chainTexture(true), alphaTest: 0.4, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 });
  const fence = (zi, x, z, alongX, W, inward) => {
    const g = S[zi];
    if (alongX) box(x - W / 2, x + W / 2, z - 0.3, z + 0.3, { player: true });
    else box(x - 0.3, x + 0.3, z - W / 2, z + W / 2, { player: true });
    const pg = new THREE.PlaneGeometry(W, 2.8);
    const p = put(g, pg, chainHole, x, 1.4, z, alongX ? 0 : Math.PI / 2);
    p.rotation.z = alongX ? 0.04 : 0;
    for (const s of [-1, 1]) {
      const px = alongX ? x + s * W / 2 : x, pz = alongX ? z : z + s * W / 2;
      put(g, new THREE.BoxGeometry(0.7, 5, 0.7), hazardMat, px, 2.5, pz);
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), redLightMat);
      w.position.set(px, 5.15, pz);
      scene.add(w);
      warnLights.push(w);
    }
    // 바닥 경고 띠
    const sg = alongX ? groundPlane(x - W / 2, x + W / 2, z + inward * 0.4 - 0.35, z + inward * 0.4 + 0.35, 0.02) : groundPlane(x + inward * 0.4 - 0.35, x + inward * 0.4 + 0.35, z - W / 2, z + W / 2, 0.02);
    const stripe = new THREE.Mesh(worldUV(sg, 1.2), hazardDecal);
    g.add(stripe);
    const sx = alongX ? x : x - inward * 5, sz = alongX ? z - inward * 5 : z;
    spawns[zi].push({ x: sx, z: sz, kind: 'gate' });
  };
  const warnLights = [];
  const hazardDecal = new THREE.MeshStandardMaterial({ map: hazardMat.map, roughness: 0.6, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  hazardDecal.userData.noShadow = true; hazardDecal.userData.renderOrder = 1;
  updaters.push((t) => {
    const on = Math.sin(t * 4) > 0;
    redLightMat.emissiveIntensity = on ? 4 : 0.2;
  });

  // 구역 사이 셔터 문
  const shutterMat = new THREE.MeshStandardMaterial({ map: shutterTexture(), roughness: 0.45, metalness: 0.6 });
  const buildGate = (zi, x, z, alongX) => {
    const W = 6, H = 4.2;
    const gte = { x, z, alongX, open: false, t: 0, cells: [] };
    gte.col = alongX ? box(x - W / 2, x + W / 2, z - 0.35, z + 0.35) : box(x - 0.35, x + 0.35, z - W / 2, z + W / 2);
    gte.col.gate = true;
    const geo = new THREE.BoxGeometry(alongX ? W : 0.22, H, alongX ? 0.22 : W);
    geo.translate(0, -H / 2, 0);
    const door = new THREE.Mesh(geo, shutterMat);
    door.position.set(x, H, z);
    door.castShadow = true; door.receiveShadow = true;
    scene.add(door);
    gte.door = door;
    put(S[zi], new THREE.BoxGeometry(alongX ? W + 0.6 : 0.9, 0.8, alongX ? 0.9 : W + 0.6), darkMetal, x, H + 0.4, z);
    gte.lightMats = [];
    for (const s of [-1, 1]) {
      const px = alongX ? x + s * (W / 2 + 0.35) : x, pz = alongX ? z : z + s * (W / 2 + 0.35);
      put(S[zi], new THREE.BoxGeometry(0.7, 5.2, 0.7), hazardMat, px, 2.6, pz);
      const lm = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xff2a10, emissiveIntensity: 3 });
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), lm);
      l.position.set(px, 5.4, pz);
      scene.add(l);
      gte.lightMats.push(lm);
    }
    addOcc([door], alongX ? x - W / 2 : x - 0.2, alongX ? x + W / 2 : x + 0.2, alongX ? z - 0.2 : z - W / 2, alongX ? z + 0.2 : z + W / 2, 0, H, 0.25);
    gates.push(gte);
    return gte;
  };
  const arrowMat = new THREE.MeshStandardMaterial({ map: arrowTexture(), transparent: true, roughness: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  arrowMat.userData.noShadow = true; arrowMat.userData.renderOrder = 1;
  const floorArrow = (zi, x, z, ang) => {
    const g = new THREE.PlaneGeometry(4.2, 2.1);
    g.rotateX(-Math.PI / 2);
    g.rotateY(ang);
    g.translate(x, 0.02, z);
    S[zi].add(new THREE.Mesh(g, arrowMat));
  };

  // ---------- 컨테이너 ----------
  const contCols = ['#7a2a1e', '#1f4d5c', '#2b3550', '#6b5a2a', '#3d4a2c', '#5c5f63'];
  const contMats = contCols.map((c, i) => {
    const t = containerTextures(c, 100 + i);
    return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.62, metalness: 0.35, envMapIntensity: 0.8 });
  });
  const endMat = contMats.map((m) => { const e = m.clone(); e.normalMap = null; return e; });
  const CL = 6.1, CW = 2.44, CH = 2.6;
  const contGeo = new THREE.BoxGeometry(CL, CH, CW);
  contGeo.clearGroups();
  contGeo.addGroup(0, 24, 0);
  contGeo.addGroup(24, 12, 1);
  const addContainer = (zi, x, z, rotY, ci, stack = 1, y0 = 0, noCol = false) => {
    const meshes = [];
    for (let s = 0; s < stack; s++) {
      const mi = (ci + s) % contMats.length;
      const m = new THREE.Mesh(contGeo, [endMat[mi], contMats[mi]]);
      m.position.set(x + (s ? 0.12 : 0), y0 + CH / 2 + s * CH, z);
      m.rotation.y = rotY + (s ? 0.03 : 0);
      meshes.push(m);
    }
    const along = Math.abs(Math.sin(rotY)) < 0.5;
    const sx = along ? CL : CW, sz = along ? CW : CL;
    if (stack >= 2) {
      for (const m of meshes) { m.castShadow = true; m.receiveShadow = true; scene.add(m); }
      addOcc(meshes, x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, y0, y0 + CH * stack, 0.22);
    } else for (const m of meshes) S[zi].add(m);
    if (!noCol) col(x, z, sx, sz);
  };

  // ---------- 작은 소품 ----------
  const barrierMat = new THREE.MeshStandardMaterial({ map: concreteTexture(21, 1.1), roughness: 0.9, color: 0xbbbbbb });
  const bShape = new THREE.Shape();
  bShape.moveTo(-0.3, 0); bShape.lineTo(0.3, 0); bShape.lineTo(0.22, 0.25); bShape.lineTo(0.1, 0.85); bShape.lineTo(-0.1, 0.85); bShape.lineTo(-0.22, 0.25); bShape.closePath();
  const bGeo = new THREE.ExtrudeGeometry(bShape, { depth: 2.4, bevelEnabled: false });
  bGeo.translate(0, 0, -1.2);
  const addBarrier = (zi, x, z, rot) => {
    put(S[zi], bGeo, barrierMat, x, 0, z, rot);
    const along = Math.abs(Math.sin(rot)) > 0.5;
    col(x, z, along ? 2.4 : 0.6, along ? 0.6 : 2.4);
  };
  const barrelMats = [0x1d3a66, 0x7a1d18, 0x2e3a24].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.55 }));
  const barrelGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 20);
  const ribGeo = new THREE.TorusGeometry(0.305, 0.018, 6, 24);
  const addBarrel = (zi, x, z, ci, tipped = false) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(barrelGeo, barrelMats[ci]));
    for (const y of [-0.15, 0.15]) { const r = new THREE.Mesh(ribGeo, barrelMats[ci]); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
    if (tipped) { g.rotation.z = Math.PI / 2; g.rotation.y = x * 0.7; g.position.set(x, 0.3, z); }
    else g.position.set(x, 0.45, z);
    S[zi].add(g);
    col(x, z, 0.62, 0.62);
  };
  const addCrate = (zi, x, z, s, rot, y = 0) => {
    put(S[zi], new THREE.BoxGeometry(s, s, s), woodMat, x, y + s / 2, z, rot);
    if (y === 0) col(x, z, s * 1.1, s * 1.1);
  };
  const tireGeo = new THREE.TorusGeometry(0.42, 0.18, 10, 20);
  const addTires = (zi, x, z, n) => {
    for (let i = 0; i < n; i++) {
      const t = put(S[zi], tireGeo, rubberMat, x + (i % 2) * 0.05, 0.18 + i * 0.34, z);
      t.rotation.x = Math.PI / 2;
    }
    col(x, z, 1.2, 1.2);
  };
  const fireTex = (() => {
    const c = canvas(64, 128);
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 96, 2, 32, 80, 60);
    g.addColorStop(0, 'rgba(255,240,200,1)'); g.addColorStop(0.25, 'rgba(255,160,50,0.9)'); g.addColorStop(0.6, 'rgba(200,60,10,0.35)'); g.addColorStop(1, 'rgba(120,20,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(32, 4); ctx.quadraticCurveTo(58, 70, 50, 112); ctx.quadraticCurveTo(32, 126, 14, 112); ctx.quadraticCurveTo(6, 70, 32, 4); ctx.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const addFireBarrel = (zi, x, z) => {
    addBarrel(zi, x, z, 1);
    const flames = [];
    for (let i = 0; i < 3; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: fireTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(1.6, 1.2, 1) }));
      sp.position.set(x + (i - 1) * 0.12, 1.25, z);
      sp.scale.set(0.8, 1.5, 1);
      scene.add(sp);
      flames.push(sp);
    }
    put(S[zi], new THREE.CircleGeometry(0.28, 16).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x110500, emissive: 0xff6a10, emissiveIntensity: 3 }), x, 0.92, z);
    poolDecal(zi, x, z, 0xff7a28, 9, 0.12);
    addLamp({ x, y: 1.8, z, color: 0xff8a30, int: 22, dist: 11, decay: 1.5, fn: (t, L) => {
      L.k = 0.75 + Math.sin(t * 13 + x) * 0.12 + Math.sin(t * 29 + z) * 0.1;
      flames.forEach((sp, i) => {
        const w = Math.sin(t * (9 + i * 3) + i * 2);
        sp.scale.set(0.75 + w * 0.1, 1.35 + Math.sin(t * (14 + i * 5)) * 0.25, 1);
        sp.position.y = 1.45 + w * 0.06;
      });
    } });
  };
  const addPallet = (zi, x, z, rot, load = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z); g.rotation.y = rot;
    for (const zz of [-0.45, 0, 0.45]) g.add(new THREE.Mesh(boxGeo(0, 0.06, zz, 1.2, 0.12, 0.1), paletteMat));
    g.add(new THREE.Mesh(boxGeo(0, 0.14, 0, 1.2, 0.04, 1.0), paletteMat));
    for (let i = 0; i < load; i++) g.add(new THREE.Mesh(boxGeo(((i % 2) - 0.5) * 0.55, 0.16 + 0.25 + Math.floor(i / 2) * 0.5, 0, 0.5, 0.5, 0.9), woodMat));
    S[zi].add(g);
    colRot(x, z, 1.25, 1.05, rot);
  };

  // 자동차
  const makeCar = (paint, { wreck = false, police = false } = {}) => {
    const g = new THREE.Group();
    const body = new THREE.Shape();
    body.moveTo(-2.15, 0.28); body.lineTo(2.1, 0.28); body.lineTo(2.2, 0.55); body.lineTo(2.12, 0.86);
    body.lineTo(0.9, 0.98); body.lineTo(-1.6, 0.98); body.lineTo(-2.18, 0.9); body.closePath();
    const bg = new THREE.ExtrudeGeometry(body, { depth: 1.8, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2 });
    bg.translate(0, 0, -0.9);
    const pm = new THREE.MeshStandardMaterial({ color: paint, roughness: wreck ? 0.75 : 0.28, metalness: wreck ? 0.3 : 0.6, envMapIntensity: 1.1 });
    g.add(new THREE.Mesh(bg, pm));
    const cabin = new THREE.Shape();
    cabin.moveTo(-1.55, 0.98); cabin.lineTo(0.82, 0.98); cabin.lineTo(0.25, 1.42); cabin.lineTo(-1.15, 1.44); cabin.closePath();
    const cg = new THREE.ExtrudeGeometry(cabin, { depth: 1.56, bevelEnabled: false });
    cg.translate(0, 0, -0.78);
    g.add(new THREE.Mesh(cg, glassMat));
    g.add(new THREE.Mesh(boxGeo(-0.45, 1.46, 0, 1.3, 0.06, 1.5), pm));
    const wheelG = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16);
    wheelG.rotateX(Math.PI / 2);
    for (const wx of [-1.35, 1.35]) for (const wz of [-0.82, 0.82]) {
      const w = new THREE.Mesh(wheelG, rubberMat);
      w.position.set(wx, 0.34 - (wreck && wx > 0 && wz > 0 ? 0.12 : 0), wz);
      g.add(w);
    }
    const hl = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff2d8, emissiveIntensity: wreck ? 0 : 0.6 });
    const tl = new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff1a10, emissiveIntensity: wreck ? 0 : 0.8 });
    for (const s of [-0.62, 0.62]) {
      g.add(new THREE.Mesh(boxGeo(2.2, 0.68, s, 0.06, 0.14, 0.36), hl));
      g.add(new THREE.Mesh(boxGeo(-2.2, 0.75, s, 0.06, 0.12, 0.34), tl));
    }
    let bar = null;
    if (police) {
      bar = [new THREE.MeshStandardMaterial({ color: 0x110000, emissive: 0xff1010, emissiveIntensity: 4 }), new THREE.MeshStandardMaterial({ color: 0x000011, emissive: 0x2050ff, emissiveIntensity: 4 })];
      const rb = new THREE.Mesh(boxGeo(-0.45, 1.56, -0.35, 0.28, 0.16, 0.6), bar[0]);
      const bb = new THREE.Mesh(boxGeo(-0.45, 1.56, 0.35, 0.28, 0.16, 0.6), bar[1]);
      g.add(rb, bb);
      rb.userData.live = bb.userData.live = true;
    }
    if (wreck) g.rotation.z = 0.02;
    return { g, bar };
  };
  const placeCar = (zi, x, z, rot, paint, opt = {}) => {
    const { g, bar } = makeCar(paint, opt);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    if (bar) {
      // 경광등은 따로 (깜빡임)
      const live = [];
      g.traverse((o) => { if (o.userData.live) live.push(o); });
      for (const o of live) {
        o.removeFromParent();
        o.geometry.applyMatrix4(new THREE.Matrix4().makeRotationY(rot));
        o.position.set(x, 0, z);
        scene.add(o);
      }
      const L = addLamp({ x, y: 2.2, z, color: 0xff2020, int: 30, dist: 14, decay: 1.4, fn: (t, L) => {
        const ph = Math.floor(t * 6) % 4;
        const red = ph < 2;
        L.color.setHex(red ? 0xff1a1a : 0x2a5cff);
        L.k = (ph % 2 === 0) ? 1 : 0.25;
        bar[0].emissiveIntensity = red ? 6 : 0.3;
        bar[1].emissiveIntensity = red ? 0.3 : 6;
      } });
      L.force = true;
    }
    S[zi].add(g);
    colRot(x, z, 4.5, 2.0, rot);
  };

  // ---------- A: 컨테이너 야적장 ----------
  {
    const zi = 0, H = 32;
    const g = S[0];
    // 차선
    const addLine = (x, z, w, l) => g.add(new THREE.Mesh(groundPlane(x - w / 2, x + w / 2, z - l / 2, z + l / 2, 0.005), paintMat));
    for (let i = -3; i <= 3; i++) addLine(i * 7, 0, 0.18, 10);
    addLine(0, -6, 48, 0.18); addLine(0, 6, 48, 0.18);

    wallLine(true, -H, -H, H, [[0, 5]], BRICK);
    wallLine(true, H, -H, H, [[0, 5]], BRICK);
    wallLine(false, -H, -H, H, [[0, 5]], BRICK);
    wallLine(false, H, -H, H, [[0, 6]], BRICK);
    fence(0, 0, -H, true, 5, 1);
    fence(0, 0, H, true, 5, -1);
    fence(0, -H, 0, false, 5, 1);
    buildGate(0, H, 0, false);
    floorArrow(0, 27, 0, 0);

    addContainer(zi, -14, -14, 0, 0, 2);
    addContainer(zi, -14, -11.2, 0, 1, 1);
    addContainer(zi, 14, 14, 0, 2, 2);
    addContainer(zi, 14, 11.2, 0, 3);
    addContainer(zi, -20, 12, Math.PI / 2, 4, 2);
    addContainer(zi, 21, -13, Math.PI / 2, 1, 1);
    addContainer(zi, -4, -22, 0, 2, 1);
    addContainer(zi, 6, 22, 0, 0, 1);
    addContainer(zi, -26, -4, Math.PI / 2, 3, 2);
    addContainer(zi, 26, 7, Math.PI / 2, 4, 1);

    addBarrier(zi, -6, 3, Math.PI / 2); addBarrier(zi, -3.4, 3.3, Math.PI / 2);
    addBarrier(zi, 7, -3, Math.PI / 2); addBarrier(zi, 9.6, -3.2, Math.PI / 2);
    addBarrier(zi, 3, 12, 0); addBarrier(zi, -9, -8, 0);
    addBarrier(zi, 18, -2, 0); addBarrier(zi, -18, 2, 0);

    [[-12, 5, 0], [-11.3, 5.5, 1], [-11.8, 6.2, 0], [10, 7, 2], [10.6, 7.4, 0], [23, 19, 2], [4, -14, 0], [4.6, -13.5, 1]].forEach(([x, z, c]) => addBarrel(zi, x, z, c));
    addFireBarrel(zi, -22, -18);
    addBarrel(zi, -10.5, 6.8, 2, true);

    addCrate(zi, -2, -14, 1.2, 0.2); addCrate(zi, -0.6, -14.3, 1.0, -0.1); addCrate(zi, -1.4, -14.1, 0.9, 0.5, 1.2);
    addCrate(zi, 15, -6, 1.2, 0.3); addCrate(zi, 16.2, -5.6, 1.0, 0);
    addCrate(zi, -16, 20, 1.3, 0.1); addCrate(zi, 20, 25, 1.1, -0.3);
    addTires(zi, 22, -22, 3); addTires(zi, -24, 22, 2);
    addPallet(zi, -27, 26, 0.2, 3); addPallet(zi, 9, -26, -0.1, 2);

    // 창고 건물
    const shedMat = new THREE.MeshStandardMaterial({ map: concreteTexture(44, 0.7), roughness: 0.9 });
    put(g, worldUV(boxGeo(-17, 3.25, -27.5, 14, 6.5, 6), 4), shedMat);
    col(-17, -27.5, 14, 6);
    const doorTex = containerTextures('#4a4d52', 9).normal; doorTex.repeat.set(1, 20); doorTex.rotation = Math.PI / 2;
    put(g, new THREE.PlaneGeometry(5, 4.2), new THREE.MeshStandardMaterial({ color: 0x45484d, metalness: 0.7, roughness: 0.4, normalMap: doorTex }), -17, 2.1, -24.48);
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xcfe8ff, emissiveIntensity: 5 });
    put(scene, new THREE.BoxGeometry(2.2, 0.08, 0.12), tubeMat, -17, 4.6, -24.4);
    addLamp({ x: -17, y: 4.4, z: -23.6, color: 0xbfdcff, int: 18, dist: 16, decay: 2, fn: (t, L) => {
      const f = (Math.sin(t * 37) + Math.sin(t * 91)) > 1.6 || (t % 7 > 6.6 && Math.sin(t * 131) > 0);
      tubeMat.emissiveIntensity = f ? 0.3 : 5; L.k = f ? 0.06 : 1;
    } });
    poolDecal(zi, -17, -22.5, 0xbfdcff, 8, 0.06);
    const winMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffc070, emissiveIntensity: 1.6 });
    for (const wx of [-22.5, -11.5]) put(g, new THREE.PlaneGeometry(1.6, 0.9), winMat, wx, 4.5, -24.48);

    // 경비 초소
    put(g, worldUV(boxGeo(27, 1.3, -9, 2.4, 2.6, 2.4), 3), concreteMat);
    put(g, boxGeo(27, 2.75, -9, 2.8, 0.2, 2.8), darkMetal);
    put(g, new THREE.PlaneGeometry(1.6, 0.8), winMat, 27, 1.6, -7.79);
    col(27, -9, 2.4, 2.4);

    streetLamp(zi, -8, -2, 1, 0);
    streetLamp(zi, 8, 2, -1, 0, true);
    streetLamp(zi, -6, 18, 0, -1);
    streetLamp(zi, 9, -19, 0, 1);
    streetLamp(zi, 24, 2, 0, -1);
    streetLamp(zi, -24, -24, 1, 0);
  }

  // ---------- B: 부두 ----------
  {
    const zi = 1;
    const g = S[1];
    g.add(new THREE.Mesh(worldUV(groundPlane(32, 86.6, -32, 32, 0.004), 8), slabMat));
    const addLine = (x0, x1, z0, z1) => g.add(new THREE.Mesh(groundPlane(x0, x1, z0, z1, 0.006), paintMat));
    addLine(34, 84, 30.2, 30.4); addLine(62.5, 62.7, -30, 28); addLine(76, 76.2, -30, 30);

    // 남쪽 담장, 북쪽 담장(C와 공용)
    wallLine(true, 32, 32, 86, [[60, 5]], PANEL);
    fence(1, 60, 32, true, 5, -1);
    wallLine(true, -32, 32, 96, [[60, 6]], PANEL);
    buildGate(1, 60, -32, true);
    floorArrow(1, 60, -26.5, Math.PI / 2);

    // 부두 끝 (물)
    put(g, worldUV(boxGeo(86.3, 0.18, 0, 0.6, 0.36, 64), 1.2), hazardMat);
    put(g, worldUV(boxGeo(86.55, -0.6, 0, 0.1, 1.6, 64), 3), panelMat);
    box(86, 89, -32, 32.3, { nb: true });
    const bollardG = new THREE.CylinderGeometry(0.2, 0.24, 0.55, 12);
    const capG = new THREE.CylinderGeometry(0.3, 0.3, 0.1, 12);
    for (const bz of [-29, -14, -2, 14, 27]) {
      put(g, bollardG, darkMetal, 85.3, 0.28, bz);
      put(g, capG, darkMetal, 85.3, 0.58, bz);
      col(85.3, bz, 0.5, 0.5);
    }
    // 방현재 타이어
    for (let fz = -30; fz <= 30; fz += 5) {
      const t = put(g, tireGeo, rubberMat, 86.75, -0.4, fz + 1.2);
      t.rotation.y = Math.PI / 2;
    }
    // 사다리 (좀비가 물에서 올라옴)
    for (const lz of [-25, 8, 20]) {
      for (const s of [-0.3, 0.3]) put(g, new THREE.BoxGeometry(0.06, 2.2, 0.06), steelMat, 86.7, -0.2, lz + s);
      for (let y = -1; y <= 0.4; y += 0.35) put(g, new THREE.BoxGeometry(0.05, 0.05, 0.6), steelMat, 86.7, y, lz);
      spawns[1].push({ x: 84.6, z: lz, kind: 'water' });
    }

    // 창고
    const sidingMat = new THREE.MeshStandardMaterial({ map: sidingTexture(23, '#5b6166'), roughness: 0.55, metalness: 0.45 });
    const wh = worldUV(boxGeo(42, 3.5, -28.35, 16, 7, 6.7), 4);
    put(g, wh, [sidingMat, sidingMat, roofMat, roofMat, sidingMat, sidingMat]);
    col(42, -28.35, 16, 6.7);
    put(g, new THREE.BoxGeometry(5, 4.6, 0.12), shutterMat, 42, 2.3, -24.98);
    put(g, new THREE.BoxGeometry(0.7, 0.12, 0.4), coldHeadMat, 42, 5.0, -24.8);
    addLamp({ x: 42, y: 4.8, z: -24.2, color: 0xd6e4ff, int: 22, dist: 12, decay: 1.8 });
    poolDecal(zi, 42, -23, 0xc8dcff, 8, 0.07);

    // 컨테이너 블록
    addContainer(zi, 40, -20, 0, 1, 2);
    addContainer(zi, 40, -17.4, 0, 2, 1);
    addContainer(zi, 48, -21, 0, 3, 1);
    addContainer(zi, 42, 14, 0, 0, 1);
    addContainer(zi, 42, 16.6, 0, 4, 2);
    addContainer(zi, 48.6, 16.6, 0, 2, 1);
    addContainer(zi, 56, -6, Math.PI / 2, 1, 3);
    addContainer(zi, 58.6, -6, Math.PI / 2, 5, 2);
    addContainer(zi, 57, 12, Math.PI / 2, 3, 1);
    addContainer(zi, 70, 22, 0, 4, 2);
    addContainer(zi, 70, 24.6, 0, 1, 1);
    addContainer(zi, 68, -24, 0, 0, 1);
    addContainer(zi, 47, 3, Math.PI / 2, 2, 1);

    addPallet(zi, 52, 26, 0.1, 4); addPallet(zi, 53.4, 26.2, -0.1, 2);
    addPallet(zi, 76, 14, 0.4, 3); addPallet(zi, 37, 24, 0, 1);
    addBarrel(zi, 66, 8, 0); addBarrel(zi, 66.7, 8.5, 1); addFireBarrel(zi, 36.4, -11.6);
    addCrate(zi, 64, -14, 1.2, 0.2); addCrate(zi, 65.3, -13.6, 1.0, -0.3);
    addTires(zi, 80, 28, 3);
    addBarrier(zi, 50, -6, 0); addBarrier(zi, 66, 14, Math.PI / 2);

    // 지게차
    {
      const f = new THREE.Group();
      f.position.set(62, 0, 3); f.rotation.y = 0.35;
      f.add(new THREE.Mesh(boxGeo(0, 0.75, 0, 2.0, 0.9, 1.2), yellowMat));
      f.add(new THREE.Mesh(boxGeo(-0.85, 0.9, 0, 0.5, 1.0, 1.2), darkMetal));
      for (const s of [-0.5, 0.5]) for (const x of [-0.7, 0.55]) f.add(new THREE.Mesh(boxGeo(x, 1.9, s, 0.06, 1.4, 0.06), darkMetal));
      f.add(new THREE.Mesh(boxGeo(-0.07, 2.6, 0, 1.4, 0.06, 1.1), darkMetal));
      for (const s of [-0.35, 0.35]) {
        f.add(new THREE.Mesh(boxGeo(1.08, 1.4, s, 0.08, 2.6, 0.1), steelMat));
        f.add(new THREE.Mesh(boxGeo(1.6, 0.12, s, 1.1, 0.05, 0.12), steelMat));
      }
      const wg = new THREE.CylinderGeometry(0.3, 0.3, 0.22, 14); wg.rotateX(Math.PI / 2);
      for (const x of [-0.6, 0.6]) for (const s of [-0.6, 0.6]) { const w = new THREE.Mesh(wg, rubberMat); w.position.set(x, 0.3, s); f.add(w); }
      g.add(f);
      colRot(62.4, 3.15, 3.2, 1.3, 0.35);
    }

    // 조명탑
    floodMast(zi, 43, 7);
    floodMast(zi, 72, 4);
    floodMast(zi, 62, 27);
    floodMast(zi, 64, -17);

    // 안벽 크레인
    {
      const cg = new THREE.Group();
      const red = new THREE.MeshStandardMaterial({ color: 0x9c2e1c, roughness: 0.55, metalness: 0.5 });
      const white = new THREE.MeshStandardMaterial({ color: 0xc8c8c0, roughness: 0.5, metalness: 0.4 });
      const legs = [[79, -18], [85, -18], [79, -8], [85, -8]];
      for (const [x, z] of legs) {
        cg.add(new THREE.Mesh(boxGeo(x, 6.5, z, 0.9, 13, 0.9), red));
        cg.add(new THREE.Mesh(boxGeo(x, 0.45, z, 1.0, 0.9, 1.8), yellowMat));
        col(x, z, 1.1, 1.9);
      }
      for (const x of [79, 85]) {
        cg.add(new THREE.Mesh(boxGeo(x, 12.6, -13, 0.9, 1.2, 11), red));
        const L = Math.hypot(10, 7.5);
        const d = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, L), red);
        d.position.set(x, 8.75, -13); d.rotation.x = Math.atan2(7.5, 10);
        cg.add(d);
      }
      for (const z of [-18, -8]) {
        cg.add(new THREE.Mesh(boxGeo(82, 12.6, z, 7, 1.2, 0.9), red));
        cg.add(new THREE.Mesh(boxGeo(82, 5, z, 7, 0.6, 0.6), red));
      }
      for (const z of [-14.2, -11.8]) cg.add(new THREE.Mesh(boxGeo(90, 14.2, z, 40, 1.1, 0.7), white));
      for (let x = 71; x <= 109; x += 2.5) cg.add(new THREE.Mesh(boxGeo(x, 14.6, -13, 0.25, 0.25, 2.4), white));
      cg.add(new THREE.Mesh(boxGeo(82, 15.8, -13, 8, 2.4, 5), white));
      cg.add(new THREE.Mesh(boxGeo(99, 13.3, -13, 3, 1, 3), darkMetal));
      for (const dx of [-1, 1]) for (const dz of [-1, 1]) cg.add(new THREE.Mesh(boxGeo(99 + dx, 10.4, -13 + dz, 0.05, 5, 0.05), steelMat));
      cg.add(new THREE.Mesh(boxGeo(99, 7.8, -13, 6.2, 0.4, 2.6), yellowMat));
      S[1].add(new THREE.Mesh(contGeo, [endMat[1], contMats[1]]).translateX(99).translateY(6.25).translateZ(-13));
      for (const x of [78.4, 79.6, 84.4, 85.6]) cg.add(new THREE.Mesh(boxGeo(x, 0.03, 0, 0.14, 0.06, 64), steelMat));
      const cm = batchGroup(cg, scene);
      addOcc(cm, 70, 110, -19, -7, 4.5, 17, 0.1);
      const cabMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffe0b0, emissiveIntensity: 1.4 });
      put(scene, new THREE.PlaneGeometry(3, 0.7), cabMat, 82, 15.8, -10.48);
      addLamp({ x: 88, y: 12.5, z: -13, color: 0xd6e4ff, int: 120, dist: 26, decay: 1.5 });
    }

    // 배
    {
      const sg = new THREE.Group();
      const hull = new THREE.Shape();
      hull.moveTo(-5.5, -26); hull.lineTo(5.5, -26); hull.lineTo(5.5, 18);
      hull.quadraticCurveTo(5.2, 27, 0, 31); hull.quadraticCurveTo(-5.2, 27, -5.5, 18); hull.closePath();
      const hg = new THREE.ExtrudeGeometry(hull, { depth: 6, bevelEnabled: false, curveSegments: 10 });
      hg.rotateX(-Math.PI / 2);
      hg.translate(99, -3, 0);
      const hullMat = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.55, metalness: 0.5 });
      const deckMat = new THREE.MeshStandardMaterial({ color: 0x3a3a30, roughness: 0.8, metalness: 0.3 });
      sg.add(new THREE.Mesh(hg, [deckMat, hullMat]));
      const bt = new THREE.ExtrudeGeometry(hull, { depth: 2.4, bevelEnabled: false, curveSegments: 10 });
      bt.rotateX(-Math.PI / 2);
      bt.scale(1.01, 1, 1.004);
      bt.translate(99, -3, 0);
      sg.add(new THREE.Mesh(bt, new THREE.MeshStandardMaterial({ color: 0x5a1a14, roughness: 0.6, metalness: 0.4 })));
      const fac = facadeTexture(5, { base: [200, 200, 195], cols: 3, shop: false, lit: 0.6, cool: 0.6 });
      const supMat = new THREE.MeshStandardMaterial({ map: fac.map, emissiveMap: fac.emissive, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.7 });
      sg.add(new THREE.Mesh(worldUV(boxGeo(99, 7.5, 22, 10, 9, 6), 8, 16), [supMat, supMat, roofMat, roofMat, supMat, supMat]));
      sg.add(new THREE.Mesh(worldUV(boxGeo(99, 11.2, 19.8, 13, 1.6, 2), 8, 16), [supMat, supMat, roofMat, roofMat, supMat, supMat]));
      const fun = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 4, 16), new THREE.MeshStandardMaterial({ color: 0x8a1c14, roughness: 0.5 }));
      fun.position.set(99, 14, 23.5);
      sg.add(fun);
      S[1].add(sg);
      let k = 0;
      for (const rz of [-6, 0.2, 6.4, 12.6]) for (let i = 0; i < 4; i++) {
        const h = 1 + ((k * 7 + 3) % 3);
        addContainer(1, 95.3 + i * 2.48, rz, Math.PI / 2, (k * 3) % 6, 1, 3, true);
        if (h >= 2) addContainer(1, 95.3 + i * 2.48, rz, Math.PI / 2, (k * 5 + 1) % 6, 1, 3 + CH, true);
        k++;
      }
      const navR = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2010, emissiveIntensity: 3 });
      const navG = new THREE.MeshStandardMaterial({ color: 0x002200, emissive: 0x20ff40, emissiveIntensity: 3 });
      put(S[1], new THREE.SphereGeometry(0.18, 10, 8), navR, 93.6, 11.8, 19.8);
      put(S[1], new THREE.SphereGeometry(0.18, 10, 8), navG, 104.4, 11.8, 19.8);
      put(S[1], new THREE.CylinderGeometry(0.08, 0.1, 6, 8), steelMat, 99, 6, -27);
      put(scene, new THREE.SphereGeometry(0.16, 10, 8), redLightMat, 99, 9.1, -27);
      addLamp({ x: 99, y: 8, z: -2, color: 0xffe2b0, int: 50, dist: 20, decay: 1.6 });
      // 계류줄
      for (const [bz, sz] of [[-14, -18], [14, 17]]) {
        const a = new THREE.Vector3(85.3, 0.5, bz), b = new THREE.Vector3(93.6, 3, sz);
        const len = a.distanceTo(b);
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, len, 6), rubberMat);
        rope.position.copy(a).add(b).multiplyScalar(0.5);
        rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        S[1].add(rope);
      }
    }
  }

  // ---------- C: 주유소 거리 ----------
  {
    const zi = 2;
    const g = S[2];
    wallLine(false, 32, -96, -32, [[-64, 8]], BRICK);
    wallLine(false, 96, -96, -32, [[-64, 8]], BRICK);
    fence(2, 32, -64, false, 8, 1);
    fence(2, 96, -64, false, 8, -1);

    // 도로
    g.add(new THREE.Mesh(worldUV(groundPlane(20, 112, -68, -60, 0.004), 7), roadMat));
    const line = (x0, x1, z0, z1, m) => g.add(new THREE.Mesh(groundPlane(x0, x1, z0, z1, 0.007), m));
    line(20, 112, -64.2, -64.06, paintMat); line(20, 112, -63.94, -63.8, paintMat);
    line(20, 112, -67.55, -67.4, whitePaint); line(20, 112, -60.6, -60.45, whitePaint);
    for (let i = 0; i < 7; i++) line(43.2 + i * 0.9, 43.65 + i * 0.9, -67.2, -60.8, whitePaint);
    // 인도
    g.add(new THREE.Mesh(worldUV(groundPlane(20, 112, -60, -57.6, 0.004), 6), padMat));
    g.add(new THREE.Mesh(worldUV(groundPlane(20, 112, -70.4, -68, 0.004), 6), padMat));
    for (const z of [-60.05, -67.95]) put(g, worldUV(boxGeo(66, 0.07, z, 92, 0.14, 0.22), 3), curbMat);

    // 주유소 마당
    g.add(new THREE.Mesh(worldUV(groundPlane(48, 82, -57.6, -32.3, 0.004), 6), padMat));
    // 캐노피 (아래 있으면 투명해짐)
    const fas = fasciaTexture();
    const fasMat = new THREE.MeshStandardMaterial({ map: fas.map, emissiveMap: fas.emissive, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.4 });
    const canTop = new THREE.MeshStandardMaterial({ color: 0x5a5d60, roughness: 0.5, metalness: 0.5 });
    const canBot = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, emissive: 0xdfe6ee, emissiveIntensity: 0.6, roughness: 0.4 });
    const roof = new THREE.Mesh(boxGeo(64, 5.35, -47, 28, 0.7, 12), [fasMat, fasMat, canTop, canBot, fasMat, fasMat]);
    roof.castShadow = true; roof.receiveShadow = true;
    scene.add(roof);
    addOcc([roof], 50, 78, -53, -41, 5.0, 5.7, 0.12);
    for (const px of [58, 70]) {
      put(g, new THREE.BoxGeometry(0.7, 5, 0.7), new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.5 }), px, 2.5, -47);
      put(g, worldUV(boxGeo(px, 0.1, -47, 6, 0.2, 1.4), 2), curbMat);
      col(px, -47, 6, 1.4);
      for (const s of [-2, 2]) {
        const pump = new THREE.Group();
        pump.position.set(px + s, 0.2, -47);
        pump.add(new THREE.Mesh(boxGeo(0, 0.85, 0, 0.9, 1.7, 0.55), new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 0.45, metalness: 0.2 })));
        pump.add(new THREE.Mesh(boxGeo(0, 1.55, 0, 0.95, 0.3, 0.6), new THREE.MeshStandardMaterial({ color: 0xc4221c, roughness: 0.5 })));
        const scr = new THREE.MeshStandardMaterial({ color: 0x001108, emissive: 0x40ff90, emissiveIntensity: 1.4 });
        for (const sz of [0.281, -0.281]) pump.add(new THREE.Mesh(boxGeo(0, 1.15, sz, 0.5, 0.25, 0.01), scr));
        pump.add(new THREE.Mesh(boxGeo(0.5, 0.9, 0, 0.08, 0.9, 0.08), rubberMat));
        g.add(pump);
      }
      for (const s of [-3.2, 3.2]) put(g, new THREE.CylinderGeometry(0.12, 0.12, 1, 10), yellowMat, px + s, 0.5, -47);
      addLamp({ x: px, y: 4.7, z: -47, color: 0xeaf2ff, int: 45, dist: 18, decay: 1.5 });
      poolDecal(zi, px, -47, 0xdce8ff, 14, 0.08);
    }
    // 가격 간판
    const pyl = new THREE.Mesh(boxGeo(82, 3, -35.5, 0.5, 6, 0.5), steelMat);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 3.0), new THREE.MeshBasicMaterial({ map: priceTexture(), color: 0xdddddd }));
    panel.position.set(82, 5.6, -35.2);
    const back = new THREE.Mesh(boxGeo(82, 5.6, -35.5, 2.4, 3.2, 0.5), darkMetal);
    for (const m of [pyl, panel, back]) { m.castShadow = m !== panel; scene.add(m); }
    addOcc([pyl, panel, back], 80.8, 83.2, -35.8, -35.2, 4, 7.2, 0.2);
    col(82, -35.5, 0.6, 0.6);

    // 편의점
    const sf = storefrontTexture();
    const sfMat = new THREE.MeshStandardMaterial({ map: sf.map, emissiveMap: sf.emissive, emissive: 0xffffff, emissiveIntensity: 1.5, roughness: 0.4 });
    const stoneMat = new THREE.MeshStandardMaterial({ map: panelMat.map, roughness: 0.9, color: 0xc8c4bc });
    const store = new THREE.Mesh(worldUV(boxGeo(89, 2.3, -48, 12, 4.6, 16), 3), [stoneMat, stoneMat, roofMat, roofMat, sfMat, stoneMat]);
    store.castShadow = true; store.receiveShadow = true;
    scene.add(store);
    // 정면 UV를 0~1로
    {
      const uv = store.geometry.attributes.uv, n = store.geometry.attributes.normal, p = store.geometry.attributes.position;
      for (let i = 0; i < uv.count; i++) if (n.getZ(i) > 0.9) uv.setXY(i, (p.getX(i) - 83) / 12, p.getY(i) / 4.6);
      uv.needsUpdate = true;
    }
    addOcc([store], 83, 95, -56, -40, 0, 4.6, 0.25);
    col(89, -48, 12, 16);
    addLamp({ x: 89, y: 2.5, z: -38.5, color: 0xe4fff0, int: 16, dist: 10, decay: 1.6 });
    poolDecal(zi, 89, -38, 0xd8fff0, 9, 0.09);

    // 북쪽 건물들
    const buildings = [
      [30, 48, 13, 11, { base: [70, 62, 56], cols: 2 }],
      [52, 70, 9, 12, { base: [90, 86, 80], cols: 3, lit: 0.4 }],
      [70, 84, 16, 13, { base: [52, 56, 62], cols: 2, cool: 0.6 }],
      [84, 98, 11, 14, { base: [86, 70, 58], cols: 2 }],
    ];
    for (const [x0, x1, h, seed, opt] of buildings) {
      const f = facadeTexture(seed, opt);
      const fm = new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissive, emissive: 0xffffff, emissiveIntensity: 1.25, roughness: 0.85, envMapIntensity: 0.5 });
      const geo = worldUV(boxGeo((x0 + x1) / 2, h / 2, -102, x1 - x0, h, 12), 8, 16);
      put(g, geo, [fm, fm, roofMat, roofMat, fm, fm]);
      box(x0, x1, -108, -96);
      put(g, boxGeo(x0 + 3, h + 0.6, -101, 2, 1.2, 1.5), darkMetal);
      put(g, new THREE.CylinderGeometry(0.9, 0.9, 1.6, 12), steelMat, x1 - 3, h + 0.8, -103);
    }
    // 골목
    fence(2, 50, -96, true, 4, 1);
    for (const [x, z] of [[48.6, -99], [51.3, -104]]) put(g, new THREE.SphereGeometry(0.4, 8, 6), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.3, metalness: 0.1 }), x, 0.3, z).scale.set(1, 0.7, 1.2);

    // 네온 간판
    const neon = (text, color, x, y, z, w, h, opt = {}) => {
      const tex = signTexture(text, opt);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, color: new THREE.Color(color).multiplyScalar(opt.boost ?? 2.2), toneMapped: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.set(x, y, z);
      scene.add(m);
      put(g, boxGeo(x, y, z - 0.08, w + 0.2, h + 0.2, 0.12), darkMetal);
      addLamp({ x, y: y - 1, z: z + 1.2, color, int: opt.int ?? 14, dist: 10, decay: 1.6, fn: opt.flicker ? (t, L) => {
        const off = Math.sin(t * 17 + x) * Math.sin(t * 2.3 + x) > 0.75;
        L.k = off ? 0.1 : 1; mat.opacity = off ? 0.15 : 1;
      } : null });
      poolDecal(zi, x, z + 2.5, color, 7, 0.08);
      return m;
    };
    neon('모텔', 0xff3aa8, 46.2, 8, -95.7, 1.4, 4.2, { w: 128, h: 384, size: 110, vertical: true, flicker: true });
    neon('PC방', 0x3ab4ff, 61, 4.4, -95.7, 4.2, 1.1, { size: 84 });
    neon('24시 해장국', 0xffa030, 91, 4.4, -95.7, 6, 1.1, { size: 70 });
    neon('편의점 24', 0x4dff9a, 89, 4.9, -39.9, 4.4, 0.8, { size: 76, int: 8 });
    neon('OPEN', 0xff4040, 77, 9.5, -95.7, 2.6, 0.9, { size: 90, flicker: true });

    // 주차장
    g.add(new THREE.Mesh(worldUV(groundPlane(56, 80, -92, -72, 0.004), 7), roadMat));
    for (let i = 0; i <= 6; i++) line(57 + i * 3.5 - 0.06, 57 + i * 3.5 + 0.06, -88, -82.5, whitePaint);
    // 헬기장
    put(g, worldUV(boxGeo(HELIPAD.x, 0.12, HELIPAD.z, 13, 0.24, 13), 4), curbMat);
    const hpMat = new THREE.MeshStandardMaterial({ map: helipadTexture(), transparent: true, roughness: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    hpMat.userData.noShadow = true; hpMat.userData.renderOrder = 1;
    g.add(new THREE.Mesh(groundPlane(HELIPAD.x - 6.3, HELIPAD.x + 6.3, HELIPAD.z - 6.3, HELIPAD.z + 6.3, 0.25), hpMat));
    const padLights = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const m = new THREE.MeshStandardMaterial({ color: 0x002200, emissive: 0x3cff6a, emissiveIntensity: 2 });
      const l = put(scene, new THREE.SphereGeometry(0.13, 10, 8), m, HELIPAD.x + Math.cos(a) * 6.2, 0.3, HELIPAD.z + Math.sin(a) * 6.2);
      padLights.push({ m, a: i });
    }
    updaters.push((t) => {
      for (const p of padLights) {
        const step = Math.floor(t * (heli.phase === 'off' ? 2 : 10)) % 12;
        p.m.emissiveIntensity = p.a === step ? 6 : heli.phase === 'off' ? 0.8 : 2.2;
      }
    });
    floodMast(zi, 93.5, -91.5);

    // 차들
    placeCar(zi, 60.5, -85, Math.PI / 2, 0x1c3a6a);
    placeCar(zi, 64, -85.4, Math.PI / 2 + 0.06, 0xd8d8d4);
    placeCar(zi, 74.5, -85, Math.PI / 2 - 0.2, 0x4a1210, { wreck: true });
    placeCar(zi, 45, -65, 0.5, 0x101010, { wreck: true });
    placeCar(zi, 88, -61.8, 0.12, 0xe8e8e8, { police: true });
    placeCar(zi, 38.5, -74.5, 2.2, 0x6a6a2a, { wreck: true });
    placeCar(zi, 66, -37, 0, 0x2a2a30);
    // 트럭
    {
      const tg = new THREE.Group();
      tg.position.set(40, 0, -86); tg.rotation.y = Math.PI / 2;
      const cargo = new THREE.MeshStandardMaterial({ map: sidingTexture(41, '#b8b4aa'), roughness: 0.6, metalness: 0.3 });
      tg.add(new THREE.Mesh(boxGeo(-0.9, 1.9, 0, 5, 2.6, 2.3), cargo));
      tg.add(new THREE.Mesh(boxGeo(2.4, 1.3, 0, 1.6, 1.8, 2.2), new THREE.MeshStandardMaterial({ color: 0x2a4a7a, roughness: 0.4, metalness: 0.5 })));
      tg.add(new THREE.Mesh(boxGeo(2.85, 1.6, 0, 0.75, 0.8, 2.0), glassMat));
      const wg = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 14); wg.rotateX(Math.PI / 2);
      for (const x of [-2.4, -1.4, 2.4]) for (const s of [-1, 1]) { const w = new THREE.Mesh(wg, rubberMat); w.position.set(x, 0.42, s); tg.add(w); }
      g.add(tg);
      col(40, -86.25, 2.4, 7.2);
    }
    // 바리케이드, 쓰레기통
    addBarrier(zi, 36, -61.5, 0.2); addBarrier(zi, 92, -66.5, -0.15);
    addBarrel(zi, 47, -78, 1); addBarrel(zi, 47.6, -77.5, 0);
    addTires(zi, 34.5, -90, 2);
    addCrate(zi, 80, -60.5, 1.0, 0.3);
    const bin = new THREE.MeshStandardMaterial({ color: 0x2a4a2c, roughness: 0.6, metalness: 0.3 });
    for (const [x, z] of [[54, -58.6], [76, -69.2], [38, -58.6]]) { put(g, boxGeo(x, 0.5, z, 1.2, 1.0, 0.7), bin); col(x, z, 1.2, 0.7); }

    // 정비소
    {
      const gm = new THREE.MeshStandardMaterial({ map: sidingTexture(61, '#6a5e4c'), roughness: 0.6, metalness: 0.35 });
      put(g, worldUV(boxGeo(38.5, 2.6, -40.5, 12.4, 5.2, 16.2), 4), [gm, gm, roofMat, roofMat, gm, gm]);
      box(32.3, 44.7, -48.6, -32.4);
      for (const z of [-44.5, -36.5]) put(g, new THREE.BoxGeometry(0.12, 4, 5), shutterMat, 44.75, 2, z);
      put(g, new THREE.BoxGeometry(0.4, 0.12, 0.7), headMat, 45.1, 4.5, -40.5);
      addLamp({ x: 45.6, y: 4.2, z: -40.5, color: 0xffa050, int: 16, dist: 10, decay: 1.7 });
      poolDecal(zi, 46.5, -40.5, 0xff9a48, 8, 0.07);
      neon('카센터', 0xff6a2a, 38.5, 6.0, -46.5, 4.2, 1.1, { size: 80, int: 10 });
      addTires(zi, 46.2, -34.4, 4); addTires(zi, 47.4, -34.6, 2);
      addPallet(zi, 46.5, -47.5, 0.3, 2);
    }
    // 버스 정류장
    {
      const glass2 = new THREE.MeshStandardMaterial({ color: 0x9ab0c0, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.25, depthWrite: false });
      put(g, boxGeo(52, 2.45, -58.4, 4.2, 0.1, 1.6), darkMetal);
      for (const x of [50.1, 53.9]) put(g, boxGeo(x, 1.2, -57.8, 0.08, 2.4, 0.08), darkMetal);
      put(g, boxGeo(52, 1.3, -57.75, 3.8, 1.9, 0.04), glass2);
      put(g, boxGeo(52, 0.45, -58.3, 3.2, 0.08, 0.45), steelMat);
      const adMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xbfe0ff, emissiveIntensity: 1.2 });
      put(g, boxGeo(54.2, 1.3, -58.4, 0.1, 1.6, 1.1), adMat);
      box(50, 54, -58, -57.6);
    }
    // 버려진 버스
    {
      const bg = new THREE.Group();
      bg.position.set(45, 0, -78.5); bg.rotation.y = -0.08;
      const bm = new THREE.MeshStandardMaterial({ color: 0x2c5a3a, roughness: 0.55, metalness: 0.4 });
      bg.add(new THREE.Mesh(boxGeo(0, 1.75, 0, 11, 2.6, 2.5), bm));
      bg.add(new THREE.Mesh(boxGeo(0, 2.25, 0, 10.6, 0.8, 2.52), glassMat));
      bg.add(new THREE.Mesh(boxGeo(0, 3.1, 0, 10.8, 0.1, 2.3), bm));
      const wg = new THREE.CylinderGeometry(0.5, 0.5, 0.3, 14); wg.rotateX(Math.PI / 2);
      for (const x of [-3.6, 3.6]) for (const s of [-1.15, 1.15]) { const w = new THREE.Mesh(wg, rubberMat); w.position.set(x, 0.5, s); bg.add(w); }
      g.add(bg);
      colRot(45, -78.5, 11.2, 2.6, -0.08);
    }
    addFireBarrel(zi, 52.5, -74.5);
    addContainer(zi, 35, -80, Math.PI / 2, 5, 1);
    addBarrier(zi, 57, -72.5, Math.PI / 2); addBarrier(zi, 59.6, -72.6, Math.PI / 2);

    // 가로등
    streetLamp(zi, 40, -58.8, 0, -1);
    streetLamp(zi, 86, -58.8, 0, -1, true);
    streetLamp(zi, 48, -69.4, 0, 1);
    streetLamp(zi, 66, -69.4, 0, 1);
    streetLamp(zi, 84, -69.4, 0, 1);
    streetLamp(zi, 36, -90, 1, 0);
  }

  // ---------- 헬기 ----------
  const heli = { phase: 'off', t: 0, x: HELIPAD.x, y: 30, z: HELIPAD.z - 70, landed: false };
  {
    const hg = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: 0x2d3328, roughness: 0.45, metalness: 0.5 });
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(1.05, 2.2, 10, 24).rotateZ(Math.PI / 2), body);
    b.scale.set(1, 1.05, 1.08); b.position.y = 1.75;
    hg.add(b);
    // 엔진 덮개, 배기구, 띠
    const eng = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 1.6, 6, 16).rotateZ(Math.PI / 2), body);
    eng.position.set(-0.4, 2.75, 0); eng.scale.set(1, 0.8, 1);
    hg.add(eng);
    for (const s2 of [-1, 1]) hg.add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.5, 10).rotateZ(Math.PI / 2), darkMetal).translateX(-1.5).translateY(2.75).translateZ(s2 * 0.35));
    const stripeM = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.5, metalness: 0.3 });
    hg.add(new THREE.Mesh(new THREE.CylinderGeometry(1.09, 1.09, 0.28, 24, 1, true).rotateZ(Math.PI / 2), stripeM).translateY(1.75).translateX(-0.6));
    const winM = new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.15, metalness: 0.6 });
    for (const s2 of [-1, 1]) hg.add(new THREE.Mesh(boxGeo(-0.2, 1.95, s2 * 1.1, 1.3, 0.55, 0.06), winM));
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.85, 20, 14), glassMat);
    glass.scale.set(1.25, 0.85, 1.0); glass.position.set(1.35, 1.9, 0);
    hg.add(glass);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.42, 5, 12), body);
    boom.rotation.z = Math.PI / 2; boom.position.set(-4, 2, 0);
    hg.add(boom);
    hg.add(new THREE.Mesh(boxGeo(-6.4, 2.6, 0, 0.9, 1.3, 0.12), body));
    for (const s of [-1, 1]) {
      const sk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4, 8), darkMetal);
      sk.rotation.z = Math.PI / 2; sk.position.set(0, 0.1, s * 1.1);
      hg.add(sk);
      for (const x of [-0.9, 0.9]) hg.add(new THREE.Mesh(boxGeo(x, 0.55, s * 0.95, 0.08, 0.9, 0.08), darkMetal));
    }
    hg.add(new THREE.Mesh(boxGeo(0, 3.0, 0, 0.5, 0.35, 0.5), darkMetal));
    const rotor = new THREE.Group();
    rotor.position.y = 3.2;
    const bladeM = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.5, metalness: 0.4, transparent: true, opacity: 0.28, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const bl = new THREE.Mesh(boxGeo(2.9, 0, 0, 5.8, 0.04, 0.22), bladeM);
      bl.rotation.y = (i * Math.PI) / 2;
      rotor.add(bl);
    }
    rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.3, 12), darkMetal));
    const dc = canvas(128, 128), dx2 = dc.getContext('2d');
    const gr = dx2.createRadialGradient(64, 64, 6, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.5)'); gr.addColorStop(0.92, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    dx2.fillStyle = gr; dx2.fillRect(0, 0, 128, 128);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(5.8, 48), new THREE.MeshBasicMaterial({ color: 0x6a717a, map: toTexture(dc), transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2;
    rotor.add(disc);
    hg.add(rotor);
    const tail = new THREE.Group();
    tail.position.set(-6.4, 2.6, 0.2);
    tail.add(new THREE.Mesh(boxGeo(0, 0.6, 0, 0.18, 1.3, 0.04), darkMetal));
    hg.add(tail);
    const strobe = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffffff, emissiveIntensity: 0 });
    hg.add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), strobe).translateY(0.6).translateX(-1));
    hg.add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), redLightMat).translateX(-6.8).translateY(3.3));
    hg.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    disc.castShadow = false;
    hg.rotation.y = -Math.PI / 2;
    hg.visible = false;
    scene.add(hg);
    heli.group = hg; heli.rotor = rotor; heli.tail = tail; heli.strobe = strobe;
    heli.lamp = addLamp({ x: heli.x, y: 0, z: heli.z, color: 0xf2f6ff, int: 0, dist: 34, decay: 1.3 });
    heli.lamp.force = true;
  }
  const easeIO = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
  const updateHeli = (t, dt) => {
    const h = heli;
    if (h.phase === 'off') { h.group.visible = false; h.lamp.int = 0; return; }
    h.t += dt;
    h.group.visible = true;
    const P = HELIPAD;
    if (h.phase === 'in') {
      const k = Math.min(1, h.t / 11);
      const e = easeIO(k);
      h.x = P.x; h.z = P.z - 70 * (1 - e);
      h.y = 13 - 2 * e;
      if (k >= 1) { h.phase = 'descend'; h.t = 0; }
    } else if (h.phase === 'descend') {
      const k = Math.min(1, h.t / 4);
      h.y = 11 * (1 - easeIO(k));
      if (k >= 1) { h.phase = 'landed'; h.t = 0; h.landed = true; }
    } else if (h.phase === 'landed') {
      h.y = 0;
    } else if (h.phase === 'out') {
      h.landed = false;
      const k = Math.min(1, h.t / 7);
      h.y = 16 * easeIO(Math.min(1, k * 1.6));
      h.z = P.z - 80 * Math.max(0, k - 0.25) * Math.max(0, k - 0.25);
      if (k >= 1) h.phase = 'off';
    }
    h.group.position.set(h.x, h.y + Math.sin(t * 1.7) * (h.y > 0.2 ? 0.15 : 0), h.z);
    const yaw = h.phase === 'out' && h.t > 1.2 ? Math.PI / 2 : -Math.PI / 2;
    h.group.rotation.y += (yaw - h.group.rotation.y) * Math.min(1, dt * 0.9);
    h.group.rotation.z = h.phase === 'in' ? -0.08 : h.phase === 'out' ? -0.1 * Math.min(1, h.t / 2) : 0;
    h.rotor.rotation.y += dt * 38;
    h.tail.rotation.z += dt * 60;
    h.strobe.emissiveIntensity = (t * 1.3) % 1 < 0.08 ? 10 : 0;
    h.lamp.x = h.x; h.lamp.z = h.z; h.lamp.y = Math.max(3, h.y - 1);
    h.lamp.int = 170;
  };

  // ---------- 정리 ----------
  // 정적 물체 묶기
  for (const grp of S) batchGroup(grp, scene);

  const playerColliders = colliders.concat(fences);
  const grid = makeGrid(colliders.filter((c) => !gates.some((g) => g.col === c)));
  for (const gte of gates) {
    const c = gte.col, pad = 0.45;
    for (let gz = 0; gz < GRID.size; gz++) for (let gx = 0; gx < GRID.size; gx++) {
      const x = GRID.minX + gx + 0.5, z = GRID.minZ + gz + 0.5;
      if (x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad) {
        const i = gz * GRID.size + gx;
        if (!grid.blocked[i]) { gte.cells.push(i); grid.blocked[i] = 1; }
      }
    }
  }

  // 가로등 빛 풀: 가까운 등에만 진짜 조명을 붙임 (조명 개수 고정 → 셰이더 재컴파일 없음)
  const NL = quality.lamps || 6;
  const pool = [];
  for (let i = 0; i < NL; i++) {
    const l = new THREE.PointLight(0xffffff, 0, 10, 1.6);
    scene.add(l);
    pool.push({ l, lamp: null, k: 0 });
  }
  let poolT = 0;
  let wanted = new Set();
  const updatePool = (dt, fx, fz) => {
    poolT -= dt;
    if (poolT <= 0) {
      poolT = 0.2;
      const scored = [];
      for (const L of lamps) {
        if (L.int <= 0) continue;
        const dx = L.x - fx, dz = (L.z - fz) * 1.25;
        let d = Math.hypot(dx, dz) - L.dist * 0.5;
        if (L.force) d -= 8;
        scored.push([d, L]);
      }
      scored.sort((a, b) => a[0] - b[0]);
      wanted = new Set(scored.slice(0, NL).filter((s) => s[0] < 30).map((s) => s[1]));
    }
    for (const s of pool) {
      if (s.lamp && !wanted.has(s.lamp)) { s.k -= dt * 3; if (s.k <= 0) { s.k = 0; s.lamp = null; } }
    }
    for (const L of wanted) {
      if (pool.some((s) => s.lamp === L)) continue;
      const free = pool.find((s) => !s.lamp);
      if (free) { free.lamp = L; free.k = 0; }
    }
    for (const s of pool) {
      const L = s.lamp;
      if (!L) { s.l.intensity = 0; continue; }
      if (wanted.has(L)) s.k = Math.min(1, s.k + dt * 3);
      s.l.position.set(L.x, L.y, L.z);
      s.l.color.copy(L.color);
      s.l.distance = L.dist;
      s.l.decay = L.decay;
      s.l.intensity = L.int * L.k * s.k;
    }
  };

  // 가리는 물체 투명 처리
  const fadeMats = (m) => {
    if (!m.userData.fadeMat) {
      const src = m.material;
      const mk = (x) => { const c = x.clone(); c.transparent = true; c.depthWrite = true; return c; };
      m.userData.baseMat = src;
      m.userData.fadeMat = Array.isArray(src) ? src.map(mk) : mk(src);
    }
    return m.userData.fadeMat;
  };
  const updateOcc = (dt, foci) => {
    for (const o of occluders) {
      let hit = false;
      for (const p of foci) {
        if (p.x < o.minX - 0.6 || p.x > o.maxX + 0.6) continue;
        const za = p.z + Math.max(0, (o.y0 - 1.8) / CAM_SLOPE), zb = p.z + o.y1 / CAM_SLOPE;
        if (o.maxZ + 0.4 < p.z) continue;
        if (zb >= o.minZ - 0.4 && za <= o.maxZ + 0.4) { hit = true; break; }
      }
      const target = hit ? o.minOp : 1;
      o.f += (target - o.f) * Math.min(1, dt * 7);
      if (o.f > 0.985) {
        if (o.faded) { for (const m of o.meshes) m.material = m.userData.baseMat; o.faded = false; }
        continue;
      }
      if (!o.faded) { for (const m of o.meshes) m.material = fadeMats(m); o.faded = true; }
      for (const m of o.meshes) {
        const fm = m.material;
        if (Array.isArray(fm)) for (const x of fm) x.opacity = o.f; else fm.opacity = o.f;
      }
    }
  };

  const updateGates = (dt) => {
    for (const gte of gates) {
      const target = gte.open ? 1 : 0;
      const prev = gte.t;
      if (gte.t < target) gte.t = Math.min(1, gte.t + dt * 0.45);
      else if (gte.t > target) gte.t = Math.max(0, gte.t - dt * 0.9);
      gte.door.scale.y = Math.max(0.05, 1 - gte.t * 0.95);
      gte.door.visible = gte.t < 0.995;
      const off = gte.t > 0.75;
      if (off !== gte.col.off) {
        gte.col.off = off;
        for (const i of gte.cells) grid.blocked[i] = off ? 0 : 1;
        grid.dirty = true;
      }
      const moving = gte.t !== prev;
      for (const lm of gte.lightMats) {
        if (moving) { lm.emissive.setHex(0xffa020); lm.emissiveIntensity = (performance.now() % 400) < 200 ? 5 : 0.5; }
        else if (gte.t >= 1) { lm.emissive.setHex(0x30ff60); lm.emissiveIntensity = 4; }
        else { lm.emissive.setHex(0xff2a10); lm.emissiveIntensity = 3; }
      }
    }
  };

  return {
    colliders, playerColliders, grid, gates, spawns, lamps, hemi, moon, heli,
    zones: ZONES,
    setGate(i, open) { if (gates[i]) gates[i].open = open; },
    addLamp(o) { return addLamp({ ...o }); },
    removeLamp(L) { const i = lamps.indexOf(L); if (i >= 0) lamps.splice(i, 1); },
    heliCall() { if (heli.phase === 'off') { heli.phase = 'in'; heli.t = 0; } },
    heliLeave() { if (heli.phase !== 'off') { heli.phase = 'out'; heli.t = 0; } },
    heliReset() { heli.phase = 'off'; heli.t = 0; heli.landed = false; heli.group.rotation.y = -Math.PI / 2; },
    update(t, dt, focus, foci) {
      for (const u of updaters) u(t, dt);
      for (const L of lamps) if (L.fn) L.fn(t, L);
      updateGates(dt);
      updateHeli(t, dt);
      if (focus) updatePool(dt, focus.x, focus.z);
      updateOcc(dt, foci || (focus ? [focus] : []));
    },
  };
}

// ---------- 길찾기 ----------
export const GRID = { minX: -40, minZ: -106, size: 146, cell: 1 };

function makeGrid(colliders) {
  const N = GRID.size;
  const blocked = new Uint8Array(N * N);
  const pad = 0.45;
  for (const c of colliders) {
    const x0 = Math.max(0, Math.floor(c.minX - pad - GRID.minX)), x1 = Math.min(N - 1, Math.floor(c.maxX + pad - GRID.minX));
    const z0 = Math.max(0, Math.floor(c.minZ - pad - GRID.minZ)), z1 = Math.min(N - 1, Math.floor(c.maxZ + pad - GRID.minZ));
    for (let gz = z0; gz <= z1; gz++) for (let gx = x0; gx <= x1; gx++) {
      const x = GRID.minX + gx + 0.5, z = GRID.minZ + gz + 0.5;
      if (x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad) blocked[gz * N + gx] = 1;
    }
  }
  return { blocked, dist: new Float32Array(N * N).fill(1e9), queue: new Int32Array(N * N), dirty: true };
}

export function cellOf(x, z) {
  const gx = Math.floor(x - GRID.minX), gz = Math.floor(z - GRID.minZ);
  if (gx < 0 || gz < 0 || gx >= GRID.size || gz >= GRID.size) return -1;
  return gz * GRID.size + gx;
}

const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];

// 플레이어들 위치에서 퍼져나가는 거리장 계산
export function updateFlowField(grid, targets) {
  const N = GRID.size;
  const { blocked, dist, queue } = grid;
  dist.fill(1e9);
  let head = 0, tail = 0;
  for (const t of targets) {
    const c = cellOf(t.x, t.z);
    if (c >= 0 && dist[c] !== 0) { dist[c] = 0; queue[tail++] = c; }
  }
  const cap = queue.length;
  let count = tail;
  while (count > 0) {
    const c = queue[head];
    head = (head + 1) % cap; count--;
    const cx = c % N, cz = (c / N) | 0;
    const dc = dist[c];
    for (let k = 0; k < 8; k++) {
      const dx = DIRS[k][0], dz = DIRS[k][1];
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const n = nz * N + nx;
      if (blocked[n]) continue;
      if (dx && dz && (blocked[cz * N + nx] || blocked[nz * N + cx])) continue;
      const d = dc + DIRS[k][2];
      if (d < dist[n] - 0.01) {
        dist[n] = d;
        if (count < cap) { queue[tail] = n; tail = (tail + 1) % cap; count++; }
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
  const tx = GRID.minX + cx + bx + 0.5, tz = GRID.minZ + cz + bz + 0.5;
  const dx = tx - x, dz = tz - z, l = Math.hypot(dx, dz) || 1;
  out.x = dx / l; out.z = dz / l;
  return true;
}

export function pathDist(grid, x, z) {
  const c = cellOf(x, z);
  return c < 0 ? 1e9 : grid.dist[c];
}

// 원과 상자 충돌 밀어내기
export function resolveCircle(pos, r, colliders) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.off) continue;
    if (pos.x < c.minX - r || pos.x > c.maxX + r || pos.z < c.minZ - r || pos.z > c.maxZ + r) continue;
    const qx = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const qz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - qx, dz = pos.z - qz;
    const d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        pos.x = qx + (dx / d) * r; pos.z = qz + (dz / d) * r;
      } else {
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
  const bx0 = Math.min(x0, x1), bx1 = Math.max(x0, x1), bz0 = Math.min(z0, z1), bz1 = Math.max(z0, z1);
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.off || c.nb) continue;
    if (c.maxX < bx0 || c.minX > bx1 || c.maxZ < bz0 || c.minZ > bz1) continue;
    let tmin = 0, tmax = best;
    if (Math.abs(dx) < 1e-9) { if (x0 < c.minX || x0 > c.maxX) continue; }
    else {
      let t1 = (c.minX - x0) / dx, t2 = (c.maxX - x0) / dx;
      if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(dz) < 1e-9) { if (z0 < c.minZ || z0 > c.maxZ) continue; }
    else {
      let t1 = (c.minZ - z0) / dz, t2 = (c.maxZ - z0) / dz;
      if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin < best) best = tmin;
  }
  return best;
}
