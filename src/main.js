// NIGHTYARD: 1~4인 협동 좀비 슈터 (역할, 스킬, 부활, 3구역, 헬기 탈출)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { buildWorld, updateFlowField, flowDir, resolveCircle, segmentVsBoxes, zoneAt, ZONES, HELIPAD, GRID } from './world.js';
import { FX, makeBeam } from './fx.js';
import { Sound } from './audio.js';
import { Net, randomCode } from './net.js';
import { prepareCharacters, Trooper, ZombieBody } from './characters.js';
import { WEAPONS, ROLES, ROLE_KEYS, TEAM_PERKS, ENEMY, TYPE_IDX, PARTY, STAGES } from './config.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const hex = (c) => '#' + c.toString(16).padStart(6, '0');

// ---------- 화질 ----------
const QUALITY = {
  high: { pr: Math.min(devicePixelRatio || 1, 2), shadow: 2048, allShadows: true, msaa: 4, bloom: true, rain: 5500, lamps: 6 },
  mid: { pr: Math.min(devicePixelRatio || 1, 1.5), shadow: 1024, allShadows: false, msaa: 4, bloom: true, rain: 4200, lamps: 5 },
  low: { pr: 1, shadow: 512, allShadows: false, msaa: 0, bloom: false, rain: 2400, lamps: 4 },
};
const qName = QUALITY[params.get('q')] ? params.get('q') : (QUALITY[localStorage.getItem('ny-quality')] ? localStorage.getItem('ny-quality') : 'high');
const Q = QUALITY[qName];
let pixelRatio = Q.pr;

// ---------- 렌더러 ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.5, 160);
const ZOOM = Number(params.get('zoom') || 1);
const CAM_OFF = new THREE.Vector3(0, 16.5, 9.9).multiplyScalar(ZOOM);

// ---------- 불러오기 ----------
const loadBar = $('loadBar');
let loaded = 0;
const TOTAL = 7;
const tick = () => { loaded++; loadBar.style.width = (loaded / TOTAL) * 100 + '%'; };
const gltf = new GLTFLoader();
const texL = new THREE.TextureLoader();
const loadTex = (u, srgb) => texL.loadAsync(u).then((t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; tick(); return t; });

let assets;
try {
  assets = await Promise.all([
    gltf.loadAsync('./assets/Soldier.glb').then((g) => { tick(); return g; }),
    gltf.loadAsync('./assets/Michelle.glb').then((g) => { tick(); return g; }),
    new RGBELoader().loadAsync('./assets/moonless_golf_1k.hdr').then((t) => { tick(); return t; }),
    loadTex('./assets/brick_diffuse.jpg', true),
    loadTex('./assets/brick_bump.jpg'),
    loadTex('./assets/brick_roughness.jpg'),
    loadTex('./assets/Water_1_M_Normal.jpg'),
  ]);
} catch (err) {
  $('loadErr').textContent = '파일을 불러오지 못했어. 새로고침 해줘';
  throw err;
}
const [soldierG, michelleG, envTex, brickD, brickB, brickR, waterN] = assets;

const pmrem = new THREE.PMREMGenerator(renderer);
envTex.mapping = THREE.EquirectangularReflectionMapping;
scene.environment = pmrem.fromEquirectangular(envTex).texture;
scene.environmentIntensity = 0.9;
envTex.dispose();
pmrem.dispose();

const world = buildWorld(scene, { brick: { diffuse: brickD, bump: brickB, rough: brickR }, waterNormal: waterN }, Q);
const fx = new FX(renderer, scene, camera, Q);
const sound = new Sound();
prepareCharacters(soldierG, michelleG);

// 손전등 4개 미리 만들기 (빛 개수가 바뀌면 셰이더를 다시 만들어서 끊김)
const flashlights = [0, 1, 2, 3].map(() => {
  const s = new THREE.SpotLight(0xeaf2ff, 0, 30, 0.48, 0.55, 1.0);
  s.shadow.mapSize.set(Q.shadow, Q.shadow);
  s.shadow.camera.near = 0.3;
  s.shadow.camera.far = 30;
  s.shadow.bias = -0.0004;
  s.shadow.normalBias = 0.02;
  s.castShadow = Q.allShadows;
  scene.add(s);
  scene.add(s.target);
  return s;
});

// ---------- 상수, 도구 ----------
const PLAYER_R = 0.4;
const DASH_CD = 1.3;
const BLEED = 30;
const REVIVE_T = 3.4;
const MAX_ULT = 100;
const PHASES = ['prep', 'fight', 'move', 'extract', 'board', 'done'];
const PICK_TYPES = ['med', 'ammo'];
const _v = new THREE.Vector3();
const camLook = new THREE.Vector3();

function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function lerpAngle(a, b, k) { return a + angDiff(b, a) * k; }
const r2 = (v) => Math.round(v * 100) / 100;

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const discTex = canvasTex(128, 128, (x, w) => {
  const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(0.8, 'rgba(255,255,255,0.55)'); g.addColorStop(0.93, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, w, w);
});
const softTex = canvasTex(128, 128, (x, w) => {
  const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.4)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, w, w);
});
const splatTex = canvasTex(128, 128, (x, w) => {
  x.fillStyle = 'rgba(255,255,255,1)';
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * 6.28, d = Math.random() * 36, r = 6 + Math.random() * 22 * (1 - d / 50);
    x.beginPath(); x.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, 7); x.fill();
  }
  for (let i = 0; i < 9; i++) {
    const a = Math.random() * 6.28, d = 40 + Math.random() * 20;
    x.beginPath(); x.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 2 + Math.random() * 4, 0, 7); x.fill();
  }
});

function groundDecal(size, mat) {
  const g = new THREE.PlaneGeometry(size, size);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 3;
  return m;
}
function addMat(color, opacity, map = discTex) {
  return new THREE.MeshBasicMaterial({ color, map, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
}

// 퍼지는 충격파 고리
const waves = [];
function shockwave(x, z, color, maxR, dur = 0.6, y = 0.06) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.5), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  m.position.set(x, y, z);
  m.renderOrder = 4;
  scene.add(m);
  waves.push({ m, t: 0, dur, maxR });
}
function updateWaves(dt) {
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i];
    w.t += dt;
    const k = w.t / w.dur;
    if (k >= 1) { scene.remove(w.m); w.m.geometry.dispose(); w.m.material.dispose(); waves.splice(i, 1); continue; }
    const e = 1 - Math.pow(1 - k, 3);
    w.m.scale.setScalar(0.3 + e * w.maxR);
    w.m.material.opacity = 1 - k;
  }
}

// 잠깐 켜지는 빛
const flashes = [];
function flashLight(x, y, z, color, int, dist, dur) {
  const L = world.addLamp({ x, y, z, color, int, dist, decay: 1.4 });
  L.force = true;
  flashes.push({ L, t: 0, dur, int });
}
function updateFlashes(dt) {
  for (let i = flashes.length - 1; i >= 0; i--) {
    const f = flashes[i];
    f.t += dt;
    const k = f.t / f.dur;
    if (k >= 1) { world.removeLamp(f.L); flashes.splice(i, 1); continue; }
    f.L.int = f.int * (1 - k) * (1 - k);
  }
}

// 바닥 핏자국
const splats = [];
const splatMats = [0x3a0503, 0x2a0402, 0x220a04].map((c) => new THREE.MeshBasicMaterial({ color: c, map: splatTex, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
const splatGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
function bloodSplat(x, z, size) {
  let s;
  if (splats.length >= 70) s = splats.shift();
  else { s = { m: new THREE.Mesh(splatGeo, splatMats[0].clone()) }; s.m.renderOrder = 2; scene.add(s.m); }
  s.m.position.set(x, 0.02 + Math.random() * 0.004, z);
  s.m.rotation.y = Math.random() * 6.28;
  s.m.scale.setScalar(size);
  s.t = 0;
  s.m.material.opacity = 0.85;
  splats.push(s);
}
function updateSplats(dt) {
  for (const s of splats) {
    s.t += dt;
    if (s.t > 25) s.m.material.opacity = Math.max(0, 0.85 - (s.t - 25) * 0.1);
  }
}

// 바닥 경고 표시 (보스 공격 예고)
const teles = [];
function telegraph(msg) {
  const red = 0xff2a14;
  const g = new THREE.Group();
  if (msg.k === 'circle') {
    const base = groundDecal(msg.r * 2, addMat(red, 0.45));
    const fill = groundDecal(msg.r * 2, addMat(red, 0.35, softTex));
    g.add(base, fill);
    g.position.set(msg.x, 0.05, msg.z);
    g.userData = { fill, kind: 'circle' };
  } else {
    const len = msg.len, w = msg.w;
    const pg = new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2).translate(0, 0, len / 2);
    const base = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: new THREE.Color(red).multiplyScalar(0.9), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    const fill = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: new THREE.Color(red).multiplyScalar(1.6), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    base.renderOrder = fill.renderOrder = 3;
    g.add(base, fill);
    g.position.set(msg.x, 0.05, msg.z);
    g.rotation.y = msg.a;
    g.userData = { fill, kind: 'line' };
  }
  scene.add(g);
  teles.push({ g, t: 0, dur: msg.dur });
}
function updateTeles(dt) {
  for (let i = teles.length - 1; i >= 0; i--) {
    const T = teles[i];
    T.t += dt;
    const k = Math.min(1, T.t / T.dur);
    const f = T.g.userData.fill;
    if (T.g.userData.kind === 'circle') f.scale.setScalar(Math.max(0.01, k));
    else f.scale.set(1, 1, Math.max(0.01, k));
    if (T.t > T.dur + 0.15) {
      scene.remove(T.g);
      T.g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
      teles.splice(i, 1);
    }
  }
}

// ---------- 플레이어 ----------
class Player {
  constructor(id, slot, name, role, isLocal) {
    this.id = id; this.slot = slot; this.name = name; this.isLocal = isLocal;
    this.x = 0; this.z = 4; this.aim = 0; this.aimTarget = 0;
    this.vx = 0; this.vz = 0; this.moving = 0;
    this.down = false; this.dead = false; this.bleed = BLEED; this.rev = 0;
    this.kills = 0; this.revives = 0; this.dmg = 0; this.downs = 0;
    this.fireCD = 0; this.reloadT = 0; this.dashT = 0; this.dashCD = 0; this.qCD = 0; this.ult = 0;
    this.od = 0; this.iv = 0; this.ivNet = 0; this.chargeT = 0; this.railT = 0; this.stagger = 0;
    this.kx = 0; this.kz = 0;
    this.buf = [];
    this.body = null;
    this.light = flashlights[slot];
    this.light.intensity = 0;
    if (isLocal && !this.light.castShadow) this.light.castShadow = true;
    this.beam = makeBeam();
    scene.add(this.beam);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.6, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false }));
    this.ring.renderOrder = 3;
    scene.add(this.ring);
    this.revRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.0, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5dffa0).multiplyScalar(2), transparent: true, depthWrite: false, toneMapped: false }));
    this.revRing.renderOrder = 3;
    this.revRing.visible = false;
    scene.add(this.revRing);
    this.aura = groundDecal(2.4, addMat(0xff8a2a, 0, softTex));
    scene.add(this.aura);
    this.shield = null;
    this.tag = document.createElement('div');
    this.tag.className = 'tg';
    this.tagName = document.createElement('div');
    this.tagSub = document.createElement('div');
    this.tagHb = document.createElement('div'); this.tagHb.className = 'hb';
    this.tagHbI = document.createElement('i'); this.tagHb.append(this.tagHbI);
    this.tag.append(this.tagSub, this.tagName, this.tagHb);
    if (!isLocal) $('tags').appendChild(this.tag);
    this.setRole(role);
  }

  setRole(role) {
    if (!ROLES[role]) role = 'assault';
    if (this.role === role && this.body) return;
    this.role = role;
    this.R = ROLES[role];
    this.maxHp = this.R.hp;
    this.hp = this.maxHp;
    this.primary = this.R.weapon;
    this.weapon = this.primary;
    this.ammo = {};
    this.refill(true);
    if (this.body) { scene.remove(this.body.root); this.body.dispose(); }
    this.body = new Trooper(role, this.R.color, this.R.tint);
    this.body.setWeapon(this.weapon);
    scene.add(this.body.root);
    this.ring.material.color.set(this.R.color);
    this.tagName.textContent = this.name;
    this.tagName.style.color = hex(this.R.color);
    this.tagHbI.style.background = hex(this.R.color);
  }

  refill(full) {
    for (const k of [this.primary, 'pistol']) {
      const W = WEAPONS[k];
      if (full || !this.ammo[k]) this.ammo[k] = { mag: W.mag, res: W.reserve };
      else this.ammo[k].res = W.reserve;
    }
  }

  get standing() { return !this.down && !this.dead; }

  dispose() {
    scene.remove(this.ring, this.revRing, this.beam, this.aura);
    if (this.shield) scene.remove(this.shield);
    if (this.body) { scene.remove(this.body.root); this.body.dispose(); }
    this.light.intensity = 0;
    this.tag.remove();
  }

  muzzle(out) { return this.body.muzzle(out); }

  updateVisual(dt, t, lineup) {
    const b = this.body;
    b.setWeapon(this.weapon);
    b.root.visible = true;
    b.update(dt, { x: this.x, z: this.z, aim: this.aim, vx: this.vx, vz: this.vz, down: this.down || this.dead });
    if (this.dead) b.root.position.y = -0.05;
    const dx = Math.sin(this.aim), dz = Math.cos(this.aim);
    const on = !this.dead;
    const lx = this.x + dx * 0.6, lz = this.z + dz * 0.6;
    this.light.position.set(lx, 1.6, lz);
    this.light.target.position.set(this.x + dx * 12, 0, this.z + dz * 12);
    this.light.target.updateMatrixWorld();
    const flick = this.down ? (Math.sin(t * 20) > 0.3 ? 0.15 : 0.45) : 1;
    this.light.intensity = on ? (lineup ? 40 : 85) * flick : 0;
    this.beam.visible = on;
    this.beam.position.set(lx, 1.5, lz);
    this.beam.lookAt(this.x + dx * 12, 0.2, this.z + dz * 12);
    this.beam.material.uniforms.uStrength.value = 0.15 * flick;
    this.ring.visible = !lineup && !this.dead;
    this.ring.position.set(this.x, 0.03, this.z);
    this.ring.material.color.set(this.down ? 0xff3322 : this.R.color);
    this.ring.material.opacity = this.down ? 0.5 + Math.sin(t * 8) * 0.3 : 0.7;
    this.revRing.visible = this.down && this.rev > 0.01;
    if (this.revRing.visible) {
      this.revRing.position.set(this.x, 0.04, this.z);
      this.revRing.geometry.setDrawRange(0, Math.floor(this.rev * 64) * 6);
    }
    // 오버드라이브 오라
    const odk = this.od > 0 ? 0.3 + Math.sin(t * 10) * 0.08 : 0;
    this.aura.material.opacity += (odk - this.aura.material.opacity) * Math.min(1, dt * 8);
    this.aura.position.set(this.x, 0.05, this.z);
    this.aura.visible = this.aura.material.opacity > 0.01;
    if (this.od > 0 && Math.random() < dt * 25) fx.burst(this.x + (Math.random() - 0.5) * 0.8, 0.3 + Math.random() * 1.4, this.z + (Math.random() - 0.5) * 0.8, 1, { speed: 1.2, color: [5, 2, 0.5], life: 0.3 });
    // 방패 돌진
    if (this.chargeT > 0) {
      if (!this.shield) {
        const g = new THREE.CylinderGeometry(1.0, 1.0, 1.9, 24, 1, true, -0.9, 1.8);
        this.shield = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3c).multiplyScalar(2.2), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
        scene.add(this.shield);
      }
      this.shield.visible = true;
      this.shield.position.set(this.x, 1.0, this.z);
      this.shield.rotation.y = this.aim;
      this.shield.material.opacity = 0.35 + Math.random() * 0.25;
      if (Math.random() < 0.6) fx.burst(this.x, 0.2, this.z, 1, { speed: 2, color: [5, 2.4, 0.6], life: 0.25 });
    } else if (this.shield) this.shield.visible = false;
    // 레일건 충전
    if (this.railT > 0) {
      const m = this.muzzle(_v);
      if (Math.random() < 0.7) fx.burst(m.x, m.y, m.z, 1, { speed: 1.5, color: [1.5, 3, 6], life: 0.15 });
    }
  }
}

// ---------- 적 ----------
const bodyPool = { walker: [], runner: [], spitter: [], brute: [], boss: [] };
function getBody(type) {
  const b = bodyPool[type].pop();
  if (b) { b.reset(); return b; }
  return new ZombieBody(type, scene);
}
function releaseBody(b) { b.hide(); bodyPool[b.type].push(b); }

// 표식 아이콘
const markMat = new THREE.SpriteMaterial({ map: canvasTex(64, 64, (x) => {
  x.strokeStyle = '#fff'; x.lineWidth = 6; x.beginPath(); x.moveTo(32, 6); x.lineTo(58, 32); x.lineTo(32, 58); x.lineTo(6, 32); x.closePath(); x.stroke();
  x.fillStyle = '#fff'; x.beginPath(); x.arc(32, 32, 6, 0, 7); x.fill();
}), color: new THREE.Color(0xff3020).multiplyScalar(3), depthTest: false, transparent: true, toneMapped: false });

class Enemy {
  constructor(id, type, x, z) {
    this.id = id; this.type = type; this.T = ENEMY[type];
    this.x = x; this.z = z; this.rot = 0; this.spd = 0;
    this.hp = this.T.hp; this.maxHp = this.T.hp;
    this.atkCD = 0.5 + Math.random() * 0.5; this.windT = 0; this.wind = false;
    this.stun = 0; this.emp = false; this.slow = 0; this.mark = 0; this.rise = 0;
    this.kx = 0; this.kz = 0;
    this.dying = 0; this.buf = []; this.strike = false;
    this.spitCD = 2 + Math.random() * 2;
    this.groanT = 3 + Math.random() * 8;
    this.special = null; this.specT = 4; this.summoned = 0;
    this.body = getBody(type);
    this.icon = null;
  }

  dispose() {
    releaseBody(this.body);
    if (this.icon) { scene.remove(this.icon); this.icon = null; }
  }

  die(dirX, dirZ) {
    if (this.dying) return;
    this.dying = 0.001;
    this.body.dieDir = Math.atan2(dirX || 0, dirZ || 1);
    const big = this.type === 'brute' || this.type === 'boss';
    fx.burst(this.x, 1.1, this.z, big ? 40 : 18, { speed: 4, color: [1.4, 0.06, 0.03], life: 0.5 });
    bloodSplat(this.x + (dirX || 0) * 0.8, this.z + (dirZ || 0) * 0.8, big ? 3.2 : 1.8);
    sound.enemyDie(this.x, this.z, big);
  }

  updateVisual(dt) {
    const marked = this.mark > 0 && !this.dying;
    this.body.update(dt, {
      x: this.x, z: this.z, y: this.rise > 0 ? -1.7 * Math.min(1, this.rise / 1.2) : 0, rot: this.rot, speed: this.spd,
      wind: this.wind, strike: this.strike, stun: this.stun > 0, stunEmp: this.emp, dying: this.dying > 0, marked,
    });
    this.strike = false;
    if (marked) {
      if (!this.icon) { this.icon = new THREE.Sprite(markMat); this.icon.scale.setScalar(0.5); this.icon.renderOrder = 10; scene.add(this.icon); }
      const h = this.type === 'boss' ? 4.8 : this.type === 'brute' ? 3.0 : 2.25;
      this.icon.position.set(this.x, h + Math.sin(performance.now() / 200) * 0.06, this.z);
    } else if (this.icon) { scene.remove(this.icon); this.icon = null; }
  }
}

// ---------- 게임 상태 ----------
const game = {
  state: 'title', // title | room | play
  isHost: false, solo: false, net: null, myId: 'host', code: '',
  players: new Map(), enemies: new Map(), projs: new Map(),
  turrets: new Map(), fields: new Map(), pickups: new Map(),
  stage: 0, wave: 0, phase: 'prep', timer: 0, queue: [], spawnT: 0, nextId: 1,
  left: 0, bossId: 0, bossHp: 0, gateBits: 0, heliOn: 0, boardT: 0,
  over: false, win: false, paused: false, menu: false,
  flowT: 0, snapT: 0, sendT: 0, groanT: 2, extractSpawnT: 0, stageStart: 0,
};
let me = null;

function players() { return [...game.players.values()]; }
function standingPlayers() { return players().filter((p) => p.standing); }
function enemyList() { return [...game.enemies.values()].filter((e) => !e.dying); }
function partySize() { return Math.max(1, Math.min(4, game.players.size)); }
function hasRole(r) { return players().some((p) => p.role === r); }
function perk(r) { return !hasRole(r); }

// ---------- 포탑, 회복 구역, 줍는 물건, 독 ----------
function makeTurretMesh(color) {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.45, metalness: 0.8 });
  const paint = new THREE.MeshStandardMaterial({ color: 0x8a7a3a, roughness: 0.5, metalness: 0.5 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.95, 8), dark);
    leg.position.set(Math.sin(a) * 0.3, 0.42, Math.cos(a) * 0.3);
    leg.rotation.set(Math.cos(a) * 0.55, 0, -Math.sin(a) * 0.55);
    g.add(leg);
  }
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.22, 12), dark).translateY(0.85));
  const head = new THREE.Group();
  head.position.y = 1.05;
  head.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.5), paint));
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.62, 10).rotateX(Math.PI / 2), dark);
  barrel.position.set(0, 0.02, 0.5);
  head.add(barrel);
  head.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.1), dark).translateY(0.18).translateZ(-0.12));
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(3), toneMapped: false }));
  eye.position.set(0.12, 0.05, 0.26);
  head.add(eye);
  g.add(head);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  const ring = groundDecal(1.6, addMat(color, 0.35));
  ring.position.y = 0.05;
  g.add(ring);
  return { g, head };
}

function syncTurret(id, x, z, rot, tgt, life) {
  let t = game.turrets.get(id);
  if (!t) {
    const { g, head } = makeTurretMesh(ROLES.engineer.color);
    scene.add(g);
    t = { id, x, z, rot, tgt: 0, life, cd: 0, vcd: 0, mesh: g, head, owner: null };
    game.turrets.set(id, t);
    fx.burst(x, 0.5, z, 14, { speed: 3, color: [4, 3.2, 0.8] });
    sound.skill('turret', x, z);
  }
  t.x = x; t.z = z; t.tgt = tgt; t.life = life;
  if (!game.isHost) t.rot = rot;
  t.mesh.position.set(x, 0, z);
  return t;
}
function removeTurret(id) {
  const t = game.turrets.get(id);
  if (!t) return;
  scene.remove(t.mesh);
  t.mesh.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  fx.burst(t.x, 0.8, t.z, 10, { speed: 3, color: [3, 2.4, 1] });
  game.turrets.delete(id);
}

const FIELD_R = 3.6;
function syncField(id, x, z, life) {
  let f = game.fields.get(id);
  if (!f) {
    const g = new THREE.Group();
    const disc = groundDecal(FIELD_R * 2, addMat(0x3dff8a, 0.55));
    const inner = groundDecal(FIELD_R * 2, addMat(0x3dff8a, 0.25, softTex));
    g.add(disc, inner);
    g.position.set(x, 0.05, z);
    scene.add(g);
    const L = world.addLamp({ x, y: 2.2, z, color: 0x50ff9a, int: 26, dist: 10, decay: 1.5 });
    L.force = true;
    f = { id, x, z, life, g, inner, L };
    game.fields.set(id, f);
    shockwave(x, z, 0x3dff8a, FIELD_R, 0.5);
    sound.skill('heal', x, z);
  }
  f.life = life;
  return f;
}
function removeField(id) {
  const f = game.fields.get(id);
  if (!f) return;
  scene.remove(f.g);
  f.g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  world.removeLamp(f.L);
  game.fields.delete(id);
}

const pickGeo = { med: new THREE.BoxGeometry(0.5, 0.34, 0.4), ammo: new THREE.BoxGeometry(0.62, 0.34, 0.38) };
const pickMats = {
  med: [new THREE.MeshStandardMaterial({ color: 0xd8dcd8, roughness: 0.4, emissive: 0x30ff70, emissiveIntensity: 0.25 })],
  ammo: [new THREE.MeshStandardMaterial({ color: 0x4a5230, roughness: 0.6, metalness: 0.3, emissive: 0xffc040, emissiveIntensity: 0.2 })],
};
function syncPickup(id, type, x, z) {
  let k = game.pickups.get(id);
  if (!k) {
    const g = new THREE.Group();
    const box = new THREE.Mesh(pickGeo[type], pickMats[type][0]);
    box.castShadow = true;
    g.add(box);
    if (type === 'med') {
      const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a2a).multiplyScalar(1.5), toneMapped: false });
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.08), cm).translateY(0.18));
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.26), cm).translateY(0.18));
    }
    const ring = groundDecal(1.3, addMat(type === 'med' ? 0x40ff80 : 0xffc040, 0.5));
    ring.position.y = -0.35;
    g.add(ring);
    g.position.set(x, 0.4, z);
    scene.add(g);
    k = { id, type, x, z, g, life: 25 };
    game.pickups.set(id, k);
  }
  return k;
}
function removePickup(id, taken) {
  const k = game.pickups.get(id);
  if (!k) return;
  scene.remove(k.g);
  k.g.traverse((o) => { if (o.isMesh && o.geometry !== pickGeo.med && o.geometry !== pickGeo.ammo) { o.geometry.dispose(); if (!pickMats.med.includes(o.material) && !pickMats.ammo.includes(o.material)) o.material.dispose(); } });
  if (taken) { fx.burst(k.x, 0.6, k.z, 12, { speed: 2.5, color: k.type === 'med' ? [1, 5, 2] : [5, 3.5, 1] }); }
  game.pickups.delete(id);
}

const projMat = new THREE.SpriteMaterial({ map: fx.glow, color: new THREE.Color(2, 5, 0.8), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
function spawnProj(pr) {
  const s = new THREE.Sprite(projMat);
  s.scale.setScalar(0.7);
  s.position.set(pr.x, 1.1, pr.z);
  scene.add(s);
  pr.sprite = s;
  game.projs.set(pr.id, pr);
  sound.spit(pr.x, pr.z);
}
function endProj(id, x, z) {
  const pr = game.projs.get(id);
  if (!pr) return;
  scene.remove(pr.sprite);
  game.projs.delete(id);
  fx.burst(x, 0.8, z, 14, { speed: 3, color: [1.5, 4, 0.6] });
}

// 저격수 표식 드론 (보이기만)
const drones = [];
function launchDrone(fromX, fromZ, x, z) {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.4, metalness: 0.7 });
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.26), dark));
  for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.26), dark);
    arm.position.set(ax * 0.12, 0, az * 0.12); arm.rotation.y = Math.atan2(ax, az);
    g.add(arm);
    const rotor = new THREE.Mesh(new THREE.CircleGeometry(0.1, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8890a0, transparent: true, opacity: 0.35, depthWrite: false }));
    rotor.position.set(ax * 0.2, 0.05, az * 0.2);
    g.add(rotor);
  }
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3020).multiplyScalar(4), toneMapped: false }));
  eye.position.y = -0.06;
  g.add(eye);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(5, 3.2, 32, 1, true).translate(0, -1.6, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3020).multiplyScalar(0.5), transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  cone.visible = false;
  g.add(cone);
  g.position.set(fromX, 1.8, fromZ);
  scene.add(g);
  const ring = groundDecal(10, addMat(0xff3020, 0.4));
  ring.position.set(x, 0.06, z);
  ring.visible = false;
  scene.add(ring);
  drones.push({ g, cone, ring, fx: fromX, fz: fromZ, x, z, t: 0, life: 8 });
  sound.skill('mark', fromX, fromZ);
}
function updateDrones(dt) {
  for (let i = drones.length - 1; i >= 0; i--) {
    const d = drones[i];
    d.t += dt;
    const k = Math.min(1, d.t / 0.45);
    const e = k * (2 - k);
    d.g.position.set(d.fx + (d.x - d.fx) * e, 1.8 + Math.sin(k * Math.PI) * 1.4 + (k >= 1 ? 1.4 + Math.sin(d.t * 3) * 0.1 : 0), d.fz + (d.z - d.fz) * e);
    d.g.rotation.y += dt * 2;
    d.cone.visible = k >= 1;
    d.ring.visible = k >= 1;
    if (k >= 1 && d.t < 0.6) d.ring.material.opacity = 0.8;
    d.ring.material.opacity = Math.max(0.15, d.ring.material.opacity - dt * 2);
    d.cone.position.y = 0;
    if (d.t > d.life) {
      scene.remove(d.g, d.ring);
      d.g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
      d.ring.geometry.dispose(); d.ring.material.dispose();
      drones.splice(i, 1);
    }
  }
}

// 레일건 빛줄기
const rails = [];
function railBeam(x0, z0, x1, z1) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const geo = new THREE.CylinderGeometry(0.09, 0.09, len, 10, 1, true).rotateX(Math.PI / 2).translate(0, 0, len / 2);
  const core = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.8, 1.6, 4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  const glowG = new THREE.CylinderGeometry(0.35, 0.35, len, 12, 1, true).rotateX(Math.PI / 2).translate(0, 0, len / 2);
  const glow = new THREE.Mesh(glowG, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.6, 2), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  const g = new THREE.Group();
  g.add(core, glow);
  g.position.set(x0, 1.3, z0);
  g.rotation.y = Math.atan2(x1 - x0, z1 - z0);
  scene.add(g);
  rails.push({ g, t: 0 });
  for (let s = 0; s < len; s += 1.2) {
    const k = s / len;
    fx.burst(x0 + (x1 - x0) * k, 1.3, z0 + (z1 - z0) * k, 2, { speed: 2, color: [1, 2.5, 6], life: 0.4 });
  }
  flashLight(x0, 2, z0, 0x80b8ff, 220, 22, 0.35);
  sound.skill('rail', x0, z0);
  fx.addShake(0.6);
}
function updateRails(dt) {
  for (let i = rails.length - 1; i >= 0; i--) {
    const r = rails[i];
    r.t += dt;
    const k = r.t / 0.5;
    if (k >= 1) { scene.remove(r.g); r.g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); rails.splice(i, 1); continue; }
    r.g.children[0].material.opacity = 1 - k;
    r.g.children[1].material.opacity = 0.4 * (1 - k);
    r.g.children[1].scale.set(1 + k * 2, 1 + k * 2, 1);
  }
}

// ---------- 화면 글자 ----------
let bannerTimer = 0;
function banner(t, s, dur = 2.8) {
  $('bannerT').textContent = t; $('bannerS').textContent = s || '';
  $('banner').classList.add('show');
  bannerTimer = dur;
}
const toasts = [];
function toast(text) {
  toasts.push({ text, t: 4.5 });
  if (toasts.length > 5) toasts.shift();
}
let damageFlash = 0;

// ---------- 대기실 ----------
const ICONS = {
  assault: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/></svg>',
  medic: '<svg viewBox="0 0 24 24"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></svg>',
  engineer: '<svg viewBox="0 0 24 24"><path d="M14.5 5.5a4 4 0 00-5 5L4 16l4 4 5.5-5.5a4 4 0 005-5l-2.5 2.5-2.5-.5-.5-2.5z"/></svg>',
  marksman: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg>',
};

function buildCards() {
  const wrap = $('cards');
  wrap.replaceChildren();
  ROLE_KEYS.forEach((k, i) => {
    const R = ROLES[k];
    const c = document.createElement('div');
    c.className = 'card';
    c.dataset.role = k;
    c.style.setProperty('--c', hex(R.color));
    c.innerHTML = `<div class="bar"></div><div class="en">${R.en}</div>
      <div class="ko">${ICONS[k]}<span></span></div><div class="bl"></div>
      <div class="sk2"><kbd>Q</kbd><b class="qn"></b> <span class="qd"></span></div>
      <div class="sk2"><kbd>E</kbd><b class="en2"></b> <span class="ed"></span></div>
      <div class="sk2 ps"><kbd>패시브</kbd><span class="pd"></span></div>
      <div class="who"></div><div class="num">${i + 1}</div>`;
    c.querySelector('.ko span').textContent = R.name;
    c.querySelector('.bl').textContent = `${R.blurb} · ${WEAPONS[R.weapon].name} · 체력 ${R.hp}`;
    c.querySelector('.qn').textContent = R.q.name;
    c.querySelector('.qd').textContent = R.q.desc;
    c.querySelector('.en2').textContent = R.e.name;
    c.querySelector('.ed').textContent = R.e.desc;
    c.querySelector('.pd').textContent = R.passive;
    c.onclick = () => pickRole(k);
    wrap.append(c);
  });
}

function pickRole(role) {
  if (game.state !== 'room' || !me) return;
  if (players().some((p) => p !== me && p.role === role)) { sound.click(); return; }
  sound.ui('select');
  if (game.isHost) requestRole(me, role);
  else game.net.send({ t: 'role', role });
}

function requestRole(p, role) {
  if (!ROLES[role]) return;
  if (players().some((o) => o !== p && o.role === role)) return;
  p.setRole(role);
  broadcastRoom();
}

function freeRole(pref) {
  const used = new Set(players().map((p) => p.role));
  if (pref && ROLES[pref] && !used.has(pref)) return pref;
  return ROLE_KEYS.find((k) => !used.has(k)) || 'assault';
}

function roomList() { return players().map((p) => [p.id, p.slot, p.name, p.role]); }

function broadcastRoom() {
  if (game.isHost && game.net) game.net.broadcast({ t: 'room', st: game.state, list: roomList() });
  updateRoomUI();
}

function applyRoom(list) {
  const seen = new Set();
  for (const [id, slot, name, role] of list) {
    seen.add(id);
    let p = game.players.get(id);
    if (!p) {
      p = new Player(id, slot, name, role, id === game.myId);
      game.players.set(id, p);
      if (game.state === 'room' && id !== game.myId) sound.ui('join');
    }
    p.setRole(role);
  }
  for (const [id, p] of game.players) if (!seen.has(id)) { p.dispose(); game.players.delete(id); }
  updateRoomUI();
}

function updateRoomUI() {
  if (game.state !== 'room') return;
  $('roomCode').textContent = game.solo ? 'SOLO' : game.code;
  $('roomKind').textContent = game.solo ? 'PRACTICE' : 'ROOM CODE';
  $('roomSub').textContent = game.solo ? '혼자 하기: 역할을 고르고 시작해. 빈 역할은 팀 보정으로 채워져' : '친구들한테 이 코드를 알려줘. 다 들어오면 방장이 시작해';
  const pl = $('plist');
  pl.replaceChildren();
  const list = players().sort((a, b) => a.slot - b.slot);
  for (let i = 0; i < 4; i++) {
    const p = list[i];
    const d = document.createElement('div');
    if (!p) { d.className = 'pl empty'; d.textContent = '빈 자리'; pl.append(d); continue; }
    d.className = 'pl';
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = hex(p.R.color);
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = p.name + (p === me ? ' (나)' : '') + (p.id === 'host' ? '  방장' : '');
    const rl = document.createElement('span'); rl.className = 'rl'; rl.textContent = p.R.name;
    d.append(dot, nm, rl);
    pl.append(d);
  }
  for (const c of document.querySelectorAll('.card')) {
    const owner = players().find((p) => p.role === c.dataset.role);
    c.classList.toggle('sel', owner === me);
    c.classList.toggle('taken', !!owner && owner !== me);
    c.querySelector('.who').textContent = owner ? (owner === me ? '나' : owner.name) : '';
  }
  const missing = ROLE_KEYS.filter((k) => !hasRole(k));
  $('perk').innerHTML = '';
  if (missing.length) {
    const b = document.createElement('b'); b.textContent = '빈 역할 보정 ';
    $('perk').append(b, missing.map((k) => TEAM_PERKS[k]).join(' · '));
  } else $('perk').textContent = '네 역할이 다 찼어. 보정 없이 정면 승부';
  $('btnStart').classList.toggle('hidden', !game.isHost);
  $('roomWait').textContent = game.isHost ? `${game.players.size}명` : '방장이 시작하면 바로 시작돼';
}

let roomLamp = null;
function showRoom() {
  game.state = 'room';
  $('title').classList.add('hidden');
  $('credit').classList.add('hidden');
  $('room').classList.remove('hidden');
  if (!roomLamp) { roomLamp = world.addLamp({ x: 0, y: 4.2, z: 8.5, color: 0xcfdcff, int: 34, dist: 15, decay: 1.4 }); roomLamp.force = true; }
  updateRoomUI();
}

// ---------- 네트워크 ----------
async function openRoom(mode) {
  const name = ($('name').value.trim() || '플레이어').slice(0, 10);
  localStorage.setItem('ny-name', name);
  sound.start();
  const msgEl = $('titleMsg');
  const btns = document.querySelectorAll('#title button');
  for (const b of btns) b.disabled = true;
  try {
    if (mode === 'solo') {
      game.isHost = true; game.solo = true; game.net = null;
    } else if (mode === 'host') {
      msgEl.textContent = '방 만드는 중...';
      const net = new Net();
      await net.host(randomCode());
      game.net = net; game.isHost = true; game.code = net.code;
      net.onMessage = hostMessage;
      net.onLeave = (id) => removePlayer(id, '나감');
    } else {
      const code = $('code').value.trim().toUpperCase();
      if (code.length !== 4) throw new Error('코드 4글자를 넣어줘');
      msgEl.textContent = '방 찾는 중...';
      const net = new Net();
      await net.join(code);
      game.net = net; game.isHost = false; game.code = code;
      const welcome = await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error('방장이 응답이 없어')), 9000);
        net.onMessage = (_, m) => {
          if (m.t === 'welcome') { clearTimeout(to); res(m); }
          else if (m.t === 'full') { clearTimeout(to); rej(new Error('방이 꽉 찼어 (최대 4명)')); }
        };
        net.send({ t: 'hello', name });
      });
      game.myId = welcome.id;
      me = new Player(welcome.id, welcome.slot, name, welcome.role, true);
      game.players.set(welcome.id, me);
      net.onMessage = (_, m) => clientMessage(m);
      net.onDisconnect = () => showDisc();
      applyRoom(welcome.list);
      if (welcome.st === 'play') {
        showRoom();
        enterPlay();
        if (welcome.stage !== undefined) { game.stage = welcome.stage; }
        return;
      }
    }
  } catch (err) {
    msgEl.textContent = err.message || String(err);
    for (const b of btns) b.disabled = false;
    if (game.net) { game.net.close(); game.net = null; }
    return;
  }
  if (game.isHost) {
    game.myId = 'host';
    me = new Player('host', 0, name, 'assault', true);
    game.players.set('host', me);
  }
  msgEl.textContent = '';
  showRoom();
}

function removePlayer(id, why) {
  const p = game.players.get(id);
  if (!p) return;
  toast(`${p.name} ${why}`);
  p.dispose();
  game.players.delete(id);
  for (const t of game.turrets.values()) if (t.owner === id) t.life = 0;
  broadcastRoom();
}

function showDisc() {
  if (game.quit) return;
  $('disc').classList.remove('hidden');
  game.menu = true;
}

function leaveGame() {
  game.quit = true;
  try { if (game.net && !game.isHost) game.net.send({ t: 'leave' }); } catch (_) { /* 무시 */ }
  setTimeout(() => { try { game.net?.close(); } catch (_) { /* 무시 */ } location.href = location.pathname + (params.get('q') ? '?q=' + params.get('q') : ''); }, 120);
}

function hostMessage(from, msg) {
  if (!msg || typeof msg !== 'object') return;
  const p = game.players.get(from);
  if (p) p.lastSeen = performance.now();
  if (msg.t === 'hello') {
    if (game.players.size >= 4) { game.net.sendTo(from, { t: 'full' }); game.net.kick(from); return; }
    if (p) return;
    const used = new Set(players().map((q) => q.slot));
    let slot = 0; while (used.has(slot)) slot++;
    const np = new Player(from, slot, String(msg.name || '손님').slice(0, 10), freeRole(), false);
    game.players.set(from, np);
    if (game.state === 'play') {
      const anchor = standingPlayers()[0] || me;
      placePlayer(np, anchor.x + 1.2, anchor.z + 1.2);
      np.ult = 0;
      toast(`${np.name} 합류 (${np.R.name})`);
    } else sound.ui('join');
    game.net.sendTo(from, { t: 'welcome', id: from, slot, role: np.role, st: game.state, list: roomList(), stage: game.stage });
    broadcastRoom();
    if (game.state === 'play') game.net.sendTo(from, { t: 'tp', x: np.x, z: np.z });
    return;
  }
  if (!p) return;
  switch (msg.t) {
    case 'role':
      if (game.state === 'room') requestRole(p, msg.role);
      break;
    case 'me':
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.z)) return;
      p.buf.push({ t: performance.now(), x: msg.x, z: msg.z, a: msg.a });
      if (p.buf.length > 12) p.buf.shift();
      p.weapon = msg.w === 2 ? 'pistol' : p.primary;
      p.netMoving = msg.mv || 0;
      p.ivNet = msg.iv ? 1 : 0;
      p.chargeT = msg.ch ? Math.max(p.chargeT, 0.05) : p.chargeT;
      p.railT = msg.rl ? 0.1 : 0;
      break;
    case 'shot':
      msg.id = from;
      remoteShot(msg);
      game.net.broadcast(msg, from);
      break;
    case 'hit': {
      const e = game.enemies.get(msg.e);
      if (e) damageEnemy(e, Math.min(160, Math.max(0, Number(msg.d) || 0)), p, msg.dx, msg.dz);
      break;
    }
    case 'skill':
      handleSkill(p, msg);
      break;
    case 'leave':
      game.net.kick(from);
      removePlayer(from, '나감');
      break;
    default:
      break;
  }
}

function clientMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  game.lastMsg = performance.now();
  switch (msg.t) {
    case 'room':
      applyRoom(msg.list);
      break;
    case 'start':
      enterPlay();
      break;
    case 'snap':
      applySnap(msg);
      break;
    case 'shot':
      remoteShot(msg);
      break;
    case 'tp':
      if (me) { me.x = msg.x; me.z = msg.z; me.vx = me.vz = 0; camLook.set(me.x, 0, me.z); }
      break;
    case 'kb':
      if (me) { me.kx += msg.vx; me.kz += msg.vz; me.stagger = 0.3; }
      break;
    case 'ammo':
      if (me) { me.refill(false); sound.ui('pickup'); toast('탄약 보충'); }
      break;
    default:
      onEvent(msg);
  }
}

function hostEvent(msg) {
  game.net?.broadcast(msg);
  onEvent(msg);
}

function placePlayer(p, x, z) {
  p.x = x; p.z = z; p.vx = p.vz = 0; p.buf.length = 0;
  if (p === me) camLook.set(x, 0, z);
  else game.net?.sendTo(p.id, { t: 'tp', x: r2(x), z: r2(z) });
}

function knockPlayer(p, vx, vz) {
  if (p === me) { me.kx += vx; me.kz += vz; me.stagger = 0.3; }
  else game.net?.sendTo(p.id, { t: 'kb', vx: r2(vx), vz: r2(vz) });
}

function snapshot() {
  const wbits = world.gates.reduce((a, g, i) => a | (g.open ? 1 << i : 0), 0);
  const boss = game.bossId ? game.enemies.get(game.bossId) : null;
  return {
    t: 'snap',
    g: [game.stage, game.wave, PHASES.indexOf(game.phase), r2(game.timer), game.queue.length + enemyList().length, boss && !boss.dying ? boss.id : 0, boss ? Math.max(0, Math.round((boss.hp / boss.maxHp) * 1000)) : 0, wbits, game.heliOn, r2(game.boardT)],
    p: players().map((p) => [p.id, r2(p.x), r2(p.z), r2(p.aim), Math.ceil(p.hp), (p.down ? 1 : 0) | (p.dead ? 2 : 0) | (p.od > 0 ? 4 : 0) | (p.chargeT > 0 ? 8 : 0) | (p.railT > 0 ? 16 : 0), Math.ceil(p.bleed), r2(p.rev), p.weapon === 'pistol' ? 2 : 1, Math.round(p.moving * 10) / 10, p.kills, Math.floor(p.ult), p.revives]),
    e: enemyList().map((e) => [e.id, TYPE_IDX.indexOf(e.type), r2(e.x), r2(e.z), r2(e.rot), (e.wind ? 1 : 0) | (e.stun > 0 ? 2 : 0) | (e.emp && e.stun > 0 ? 4 : 0) | (e.mark > 0 ? 8 : 0) | (e.rise > 0 ? 16 : 0), Math.round(e.spd * 10) / 10]),
    tu: [...game.turrets.values()].map((t) => [t.id, r2(t.x), r2(t.z), r2(t.rot), t.tgt, Math.ceil(t.life)]),
    fi: [...game.fields.values()].map((f) => [f.id, r2(f.x), r2(f.z), r2(f.life)]),
    pk: [...game.pickups.values()].map((k) => [k.id, PICK_TYPES.indexOf(k.type), r2(k.x), r2(k.z)]),
  };
}

function applySnap(s) {
  if (game.state !== 'play') return;
  const now = performance.now();
  const [stage, wave, ph, tm, left, bossId, bossHp, wbits, heliOn, boardT] = s.g;
  game.stage = stage; game.wave = wave; game.phase = PHASES[ph] || 'prep'; game.timer = tm; game.left = left;
  game.bossId = bossId; game.bossHp = bossHp / 1000; game.boardT = boardT;
  world.gates.forEach((g, i) => world.setGate(i, !!(wbits & (1 << i))));
  if (heliOn && !game.heliOn) { world.heliCall(); sound.heli(true); }
  game.heliOn = heliOn;
  for (const [id, x, z, aim, hp, fl, bleed, rev, w, mv, kills, ult, revives] of s.p) {
    const p = game.players.get(id);
    if (!p) continue;
    p.hp = hp; p.down = !!(fl & 1); p.dead = !!(fl & 2); p.bleed = bleed; p.rev = rev; p.kills = kills; p.ult = ult; p.revives = revives;
    if (p !== me) {
      p.weapon = w === 2 ? 'pistol' : p.primary;
      p.netMoving = mv;
      p.od = fl & 4 ? 1 : 0;
      p.chargeT = fl & 8 ? 0.1 : 0;
      p.railT = fl & 16 ? 0.1 : 0;
      p.buf.push({ t: now, x, z, a: aim });
      if (p.buf.length > 12) p.buf.shift();
    }
  }
  const seen = new Set();
  for (const [id, ti, x, z, rot, fl, spd] of s.e) {
    seen.add(id);
    let e = game.enemies.get(id);
    if (!e) { e = new Enemy(id, TYPE_IDX[ti], x, z); e.rot = rot; game.enemies.set(id, e); }
    if (e.dying) continue;
    e.wind = !!(fl & 1); e.stun = fl & 2 ? 1 : 0; e.emp = !!(fl & 4); e.mark = fl & 8 ? 1 : 0; e.rise = fl & 16 ? (e.rise > 0 ? e.rise : 1.2) : 0;
    e.spd = spd;
    e.buf.push({ t: now, x, z, a: rot });
    if (e.buf.length > 12) e.buf.shift();
  }
  for (const e of game.enemies.values()) if (!seen.has(e.id) && !e.dying) e.die(0, 1);
  const tseen = new Set();
  for (const [id, x, z, rot, tgt, life] of s.tu) { tseen.add(id); syncTurret(id, x, z, rot, tgt, life); }
  for (const id of [...game.turrets.keys()]) if (!tseen.has(id)) removeTurret(id);
  const fseen = new Set();
  for (const [id, x, z, life] of s.fi) { fseen.add(id); syncField(id, x, z, life); }
  for (const id of [...game.fields.keys()]) if (!fseen.has(id)) removeField(id);
  const kseen = new Set();
  for (const [id, ti, x, z] of s.pk) { kseen.add(id); syncPickup(id, PICK_TYPES[ti], x, z); }
  for (const id of [...game.pickups.keys()]) if (!kseen.has(id)) removePickup(id, false);
}

function sampleBuf(o, t) {
  const b = o.buf;
  if (!b.length) return undefined;
  if (t <= b[0].t) { o.x = b[0].x; o.z = b[0].z; return b[0].a; }
  for (let i = b.length - 1; i >= 0; i--) {
    if (b[i].t <= t) {
      const a = b[i], n = b[i + 1];
      if (!n) { o.x = a.x; o.z = a.z; return a.a; }
      const k = (t - a.t) / (n.t - a.t);
      o.x = a.x + (n.x - a.x) * k; o.z = a.z + (n.z - a.z) * k;
      return lerpAngle(a.a, n.a, k);
    }
  }
  return undefined;
}

// ---------- 입력 ----------
const keys = new Set();
const pressed = new Set();
addEventListener('keydown', (e) => {
  const typing = e.target && e.target.tagName === 'INPUT';
  if (e.code === 'Escape') {
    if (game.state === 'play') toggleMenu();
    else if (game.state === 'room' && !typing) leaveGame();
    return;
  }
  if (typing) {
    if (e.key === 'Enter' && e.target.id === 'code') openRoom('join');
    if (e.key === 'Enter' && e.target.id === 'name') $('btnHost').focus();
    return;
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (game.state === 'room') {
    const i = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (i >= 0) pickRole(ROLE_KEYS[i]);
    if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && me) {
      const d = e.code === 'ArrowLeft' ? -1 : 1;
      let k = ROLE_KEYS.indexOf(me.role);
      for (let n = 0; n < 4; n++) {
        k = (k + d + 4) % 4;
        if (!players().some((p) => p !== me && p.role === ROLE_KEYS[k])) { pickRole(ROLE_KEYS[k]); break; }
      }
    }
    if (e.code === 'Enter' && game.isHost) startGame(0);
    return;
  }
  if (game.state !== 'play' || game.menu) return;
  if (!keys.has(e.code)) pressed.add(e.code);
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function toggleMenu(force) {
  const open = force ?? !game.menu;
  if (!$('disc').classList.contains('hidden')) return;
  game.menu = open;
  game.paused = open && game.solo;
  $('pause').classList.toggle('hidden', !open);
  $('pauseSub').textContent = game.solo ? '혼자 할 때는 게임이 멈춰' : '친구들과 할 때는 게임이 멈추지 않아';
  keys.clear();
  if (open) $('btnResume').focus();
}

// ---------- 총 쏘기 ----------
function castShot(x0, z0, ang, range, pierce = 0) {
  const dx = Math.sin(ang), dz = Math.cos(ang);
  const tWall = segmentVsBoxes(x0, z0, x0 + dx * range, z0 + dz * range, world.colliders) * range;
  const hits = [];
  for (const e of game.enemies.values()) {
    if (e.dying || e.rise > 0) continue;
    const ox = e.x - x0, oz = e.z - z0;
    const proj = ox * dx + oz * dz;
    if (proj < 0 || proj > tWall) continue;
    const perp2 = ox * ox + oz * oz - proj * proj;
    const r = e.T.r + 0.1;
    if (perp2 > r * r) continue;
    hits.push({ e, t: Math.max(0, proj - Math.sqrt(r * r - perp2)) });
  }
  hits.sort((a, b) => a.t - b.t);
  const used = hits.slice(0, pierce + 1);
  const end = used.length > pierce ? used[used.length - 1].t : tWall;
  return { hits: used, t: end, x: x0 + dx * end, z: z0 + dz * end, wall: used.length <= pierce && tWall < range };
}

function teamDmgMul() { return perk('marksman') ? 1.1 : 1; }

function fire(p) {
  const W = WEAPONS[p.weapon], a = p.ammo[p.weapon];
  const infinite = p.od > 0;
  if (!infinite && a.mag <= 0) {
    if (a.res > 0) startReload(p); else { sound.click(); p.fireCD = 0.3; }
    return;
  }
  if (!infinite) a.mag--;
  p.fireCD = 1 / (W.rate * (p.od > 0 ? 1.7 : 1));
  const m = p.muzzle(_v).clone();
  const ends = [];
  const moveSpread = p.moving > 1 ? 1.3 : 1;
  for (let i = 0; i < W.pellets; i++) {
    const ang = p.aim + (Math.random() - 0.5) * 2 * W.spread * moveSpread;
    const r = castShot(p.x, p.z, ang, W.range, W.pierce);
    ends.push([r2(r.x), r2(r.z)]);
    fx.tracer(m.x, m.z, r.x, r.z, m.y, p.od > 0 ? new THREE.Color(5, 2, 0.6) : undefined);
    for (const h of r.hits) {
      let dmg = W.dmg * teamDmgMul();
      if (p.weapon === 'shotgun') dmg *= Math.max(0.35, 1 - h.t / W.range);
      if (p.role === 'marksman' && h.t > 15) dmg *= 1.25;
      const ex = -Math.sin(ang), ez = -Math.cos(ang);
      h.e.body.hit(W.pellets > 1 ? 0.35 : 1);
      fx.burst(h.e.x, 1.2, h.e.z, 5, { speed: 3.5, dirX: -ex, dirZ: -ez, color: [1.3, 0.05, 0.03], life: 0.35 });
      if (Math.random() < 0.25) bloodSplat(h.e.x - ex * 0.9, h.e.z - ez * 0.9, 0.7 + Math.random() * 0.5);
      if (game.isHost) damageEnemy(h.e, dmg, p, -ex, -ez);
      else game.net.send({ t: 'hit', e: h.e.id, d: Math.round(dmg), dx: r2(-ex), dz: r2(-ez) });
    }
    if (r.hits.length) sound.hit(r.x, r.z);
    else if (r.wall) fx.burst(r.x, m.y, r.z, 4, { speed: 3, dirX: -Math.sin(ang), dirZ: -Math.cos(ang), color: [3, 2.6, 2] });
  }
  fx.muzzle(m.x, m.y, m.z, p.weapon === 'shotgun' || p.weapon === 'dmr');
  sound.gun(W.sound, m.x, m.z);
  fx.addShake(W.shake);
  p.body.kick = 1;
  const msg = { t: 'shot', id: p.id, x: r2(m.x), y: r2(m.y), z: r2(m.z), w: p.weapon, e: ends, o: p.od > 0 ? 1 : 0 };
  if (game.isHost) game.net?.broadcast(msg);
  else game.net.send(msg);
  if (!infinite && a.mag === 0 && a.res > 0) startReload(p);
}

function remoteShot(msg) {
  if (msg.id === game.myId) return;
  const W = WEAPONS[msg.w];
  if (!W || !Array.isArray(msg.e)) return;
  for (const [x, z] of msg.e) {
    fx.tracer(msg.x, msg.z, x, z, msg.y || 1.3, msg.o ? new THREE.Color(5, 2, 0.6) : undefined);
    fx.burst(x, 1.1, z, 2, { speed: 3 });
  }
  fx.muzzle(msg.x, msg.y || 1.3, msg.z, msg.w === 'shotgun' || msg.w === 'dmr');
  sound.gun(W.sound, msg.x, msg.z);
  const p = game.players.get(msg.id);
  if (p) p.body.kick = 1;
}

function startReload(p) {
  const W = WEAPONS[p.weapon], a = p.ammo[p.weapon];
  if (p.reloadT > 0 || a.mag >= W.mag || a.res <= 0 || p.od > 0) return;
  p.reloadT = W.reload;
  if (p === me) sound.reload();
}

// ---------- 스킬 ----------
function aimPoint(p, maxD) {
  const dx = Math.sin(p.aim), dz = Math.cos(p.aim);
  const t = segmentVsBoxes(p.x, p.z, p.x + dx * maxD, p.z + dz * maxD, world.colliders) * maxD;
  const d = Math.max(0.5, t - 0.6);
  return { x: p.x + dx * d, z: p.z + dz * d };
}

// 내 키 입력으로 스킬 쓰기
function useQ() {
  const p = me;
  if (!p.standing || p.qCD > 0 || p.railT > 0) return;
  const R = p.R;
  p.qCD = R.q.cd;
  if (p.role === 'assault') {
    p.chargeT = 0.38; p.iv = Math.max(p.iv, 0.45);
    p.chargeX = Math.sin(p.aim); p.chargeZ = Math.cos(p.aim);
    sendSkill({ k: 'q' });
  } else if (p.role === 'medic') {
    const pt = aimPoint(p, 6);
    sendSkill({ k: 'q', x: r2(pt.x), z: r2(pt.z) });
  } else if (p.role === 'engineer') {
    const pt = aimPoint(p, 1.6);
    sendSkill({ k: 'q', x: r2(pt.x), z: r2(pt.z) });
  } else if (p.role === 'marksman') {
    let pt = aimPoint(p, 16);
    const tgt = assistTarget(p, p.aim, 0.35, 22);
    if (tgt) pt = { x: tgt.x, z: tgt.z };
    sendSkill({ k: 'q', x: r2(pt.x), z: r2(pt.z) });
  }
}

function useE() {
  const p = me;
  if (!p.standing || p.ult < MAX_ULT || p.railT > 0) return;
  if (p.role === 'marksman') {
    p.railT = 0.6;
    sound.skill('railcharge', p.x, p.z);
    return;
  }
  if (p.role === 'assault') p.od = 7;
  sendSkill({ k: 'e' });
  if (!game.isHost) p.ult = 0;
}

function fireRail(p) {
  sendSkill({ k: 'e', a: r2(p.aim) });
  if (!game.isHost) p.ult = 0;
}

function sendSkill(msg) {
  msg.t = 'skill';
  if (game.isHost) handleSkill(me, msg);
  else game.net.send(msg);
}

// 방장: 스킬 실제로 처리
function handleSkill(p, msg) {
  if (!p.standing) return;
  if (msg.k === 'q') {
    if (p.role === 'assault') {
      p.chargeT = 0.42; p.chargeHit = new Set();
      hostEvent({ t: 'fx', k: 'charge', id: p.id, x: r2(p.x), z: r2(p.z) });
    } else if (p.role === 'medic') {
      const x = Number(msg.x), z = Number(msg.z);
      if (!Number.isFinite(x) || Math.hypot(x - p.x, z - p.z) > 9) return;
      for (const f of game.fields.values()) if (f.owner === p.id) f.life = 0;
      const id = game.nextId++;
      const f = syncField(id, x, z, 7);
      f.owner = p.id;
    } else if (p.role === 'engineer') {
      const x = Number(msg.x), z = Number(msg.z);
      if (!Number.isFinite(x) || Math.hypot(x - p.x, z - p.z) > 4) return;
      for (const t of game.turrets.values()) if (t.owner === p.id) t.life = 0;
      const id = game.nextId++;
      const t = syncTurret(id, x, z, p.aim, 0, 16);
      t.owner = p.id; t.rot = p.aim;
    } else if (p.role === 'marksman') {
      const x = Number(msg.x), z = Number(msg.z);
      if (!Number.isFinite(x) || Math.hypot(x - p.x, z - p.z) > 26) return;
      let n = 0;
      for (const e of enemyList()) if (Math.hypot(e.x - x, e.z - z) < 5) { e.mark = 8; n++; }
      hostEvent({ t: 'fx', k: 'mark', id: p.id, x: r2(x), z: r2(z), fx: r2(p.x), fz: r2(p.z), n });
    }
    return;
  }
  if (msg.k === 'e') {
    if (p.ult < MAX_ULT - 0.5) return;
    p.ult = 0;
    if (p.role === 'assault') {
      p.od = 7;
      hostEvent({ t: 'fx', k: 'od', id: p.id, x: r2(p.x), z: r2(p.z) });
    } else if (p.role === 'medic') {
      for (const o of players()) {
        if (Math.hypot(o.x - p.x, o.z - p.z) > 12 || o.dead) continue;
        if (o.down) { revivePlayer(o, p, 1); }
        o.hp = o.maxHp;
      }
      for (const e of enemyList()) {
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d < 5.5 && d > 0.01) { e.kx += (e.x - p.x) / d * 9; e.kz += (e.z - p.z) / d * 9; e.stun = Math.max(e.stun, 0.6); }
      }
      hostEvent({ t: 'fx', k: 'defib', id: p.id, x: r2(p.x), z: r2(p.z) });
    } else if (p.role === 'engineer') {
      for (const e of enemyList()) {
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d > 10) continue;
        const boss = e.type === 'boss';
        e.stun = Math.max(e.stun, boss ? 1.2 : 3.5); e.emp = true; e.wind = false; e.windT = 0; e.special = null;
        damageEnemy(e, boss ? 380 : 120, p, (e.x - p.x) / (d || 1), (e.z - p.z) / (d || 1));
      }
      hostEvent({ t: 'fx', k: 'emp', id: p.id, x: r2(p.x), z: r2(p.z) });
    } else if (p.role === 'marksman') {
      const a = Number(msg.a);
      if (!Number.isFinite(a)) return;
      const dx = Math.sin(a), dz = Math.cos(a), L = 60;
      const x0 = p.x + dx * 0.6, z0 = p.z + dz * 0.6;
      for (const e of enemyList()) {
        const ox = e.x - x0, oz = e.z - z0;
        const proj = ox * dx + oz * dz;
        if (proj < 0 || proj > L) continue;
        const perp = Math.abs(ox * dz - oz * dx);
        if (perp > e.T.r + 0.45) continue;
        damageEnemy(e, e.type === 'boss' ? 1100 : 520, p, dx, dz);
        e.kx += dx * 6; e.kz += dz * 6;
      }
      hostEvent({ t: 'fx', k: 'rail', id: p.id, x0: r2(x0), z0: r2(z0), x1: r2(x0 + dx * L), z1: r2(z0 + dz * L) });
    }
  }
}

// ---------- 방장: 진행 ----------
function damageEnemy(e, dmg, by, dx = 0, dz = 1) {
  if (e.dying || e.rise > 0) return;
  if (e.mark > 0) dmg *= 1.4;
  if (by) by.dmg += Math.min(dmg, Math.max(0, e.hp));
  e.hp -= dmg;
  if (by && by !== me && e.body) e.body.hit(0.6);
  if (e.type !== 'boss' && e.type !== 'brute') e.stunHit = 0.12;
  if (e.hp <= 0) {
    if (by) {
      by.kills++;
      by.ult = Math.min(MAX_ULT, by.ult + (e.type === 'boss' ? 40 : e.type === 'brute' ? 12 : 5));
      if (by.role === 'assault' && by.standing && Math.hypot(by.x - e.x, by.z - e.z) < 5) by.hp = Math.min(by.maxHp, by.hp + 6);
    }
    hostEvent({ t: 'kill', e: e.id, dx: r2(dx), dz: r2(dz), by: by ? by.id : '' });
    dropLoot(e, by);
    if (e.id === game.bossId) game.bossDead = true;
  }
}

function dropLoot(e, by) {
  const ammoMul = (perk('engineer') ? 2 : 1) * (by && by.role === 'engineer' ? 2 : 1);
  const r = Math.random();
  let type = null;
  const big = e.type === 'brute' || e.type === 'boss';
  if (r < (big ? 0.45 : 0.06)) type = 'med';
  else if (r < (big ? 0.8 : 0.06 + 0.07 * ammoMul)) type = 'ammo';
  if (!type || game.pickups.size > 14) return;
  const k = syncPickup(game.nextId++, type, e.x, e.z);
  k.life = 25;
}

function hurtPlayer(p, dmg, sx, sz) {
  if (!p.standing) {
    if (p.down) p.bleed = Math.max(0, p.bleed - 1.5);
    return;
  }
  if (p.iv > 0 || p.ivNet || p.chargeT > 0 || dmg <= 0 || game.over || game.win) return;
  dmg *= 1 + game.stage * 0.08;
  if (p.od > 0) dmg *= 0.4;
  if (perk('assault')) dmg *= 0.9;
  p.hp -= dmg;
  if (p.hp <= 0) {
    p.hp = 0; p.down = true; p.bleed = BLEED; p.rev = 0; p.downs++; p.od = 0; p.chargeT = 0; p.railT = 0;
    hostEvent({ t: 'downed', id: p.id });
  } else hostEvent({ t: 'hurt', id: p.id, x: r2(sx), z: r2(sz) });
}

function revivePlayer(p, by, full) {
  p.down = false; p.dead = false; p.rev = 0; p.bleed = BLEED;
  p.hp = full ? p.maxHp : Math.round(p.maxHp * (by && by.role === 'medic' ? 0.6 : 0.4));
  p.iv = 1.5;
  if (by && by !== p) { by.revives++; by.ult = Math.min(MAX_ULT, by.ult + 8); }
  hostEvent({ t: 'revived', id: p.id, by: by ? by.id : '' });
}

function spawnPos(near) {
  const st = ZONES[game.stage].start;
  const anchor = near || { x: st[0], z: st[1] };
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * Math.PI * 2, d = 1 + Math.random() * 1.5;
    const pos = { x: anchor.x + Math.cos(a) * d, z: anchor.z + Math.sin(a) * d };
    const c = { ...pos };
    resolveCircle(c, PLAYER_R, world.playerColliders);
    if (Math.hypot(c.x - pos.x, c.z - pos.z) < 0.05 && zoneAt(c.x, c.z) === game.stage) return c;
  }
  return { x: st[0], z: st[1] };
}

function respawnDead(hpK) {
  for (const p of players()) {
    if (p.dead) {
      const anchor = standingPlayers().find((o) => zoneAt(o.x, o.z) === game.stage);
      const pos = spawnPos(anchor);
      p.dead = false; p.down = false; p.hp = Math.round(p.maxHp * hpK); p.bleed = BLEED; p.rev = 0; p.iv = 2;
      placePlayer(p, pos.x, pos.z);
      hostEvent({ t: 'respawn', id: p.id });
    } else if (p.down) revivePlayer(p, null, false);
  }
}

function buildWave() {
  const comp = STAGES[game.stage].waves[game.wave];
  const P = PARTY[partySize()];
  const q = [];
  for (const [type, n] of Object.entries(comp)) {
    const cnt = type === 'boss' ? n : Math.max(1, Math.round(n * P.count));
    for (let i = 0; i < cnt; i++) q.push(type);
  }
  for (let i = q.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [q[i], q[j]] = [q[j], q[i]]; }
  // 보스는 웨이브 중간에 등장
  const bi = q.indexOf('boss');
  if (bi >= 0) { q.splice(bi, 1); q.splice(Math.floor(q.length * 0.35), 0, 'boss'); }
  // 덩치는 너무 앞에 몰리지 않게
  return q;
}

function spawnEnemy(type) {
  const list = world.spawns[game.stage];
  const ps = standingPlayers();
  let sp = null;
  for (let i = 0; i < 8; i++) {
    const c = list[Math.floor(Math.random() * list.length)];
    if (c.kind === 'water' && ps.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 7)) continue;
    sp = c; break;
  }
  if (!sp) sp = list.find((c) => c.kind === 'gate') || list[0];
  const jx = (Math.random() - 0.5) * (sp.kind === 'water' ? 1.6 : 3), jz = (Math.random() - 0.5) * (sp.kind === 'water' ? 1.6 : 3);
  const e = new Enemy(game.nextId++, type, sp.x + jx, sp.z + jz);
  const P = PARTY[partySize()];
  const scale = (type === 'boss' ? 1 : 1 + game.stage * 0.15 + game.wave * 0.05) * P.hp;
  e.hp = e.maxHp = e.T.hp * scale;
  if (sp.kind === 'water') { e.rise = 1.2; e.x = sp.x - 0.3; }
  e.rot = Math.atan2(ZONES[game.stage].start[0] - e.x, ZONES[game.stage].start[1] - e.z);
  game.enemies.set(e.id, e);
  if (type === 'boss') {
    game.bossId = e.id; game.bossDead = false;
    hostEvent({ t: 'boss', id: e.id, x: r2(e.x), z: r2(e.z) });
  }
  return e;
}

function setPhase(ph, timer = 0) {
  game.phase = ph;
  game.timer = timer;
}

function startGame(stage) {
  if (!game.isHost || game.state !== 'room') return;
  sound.ui('start');
  game.net?.broadcast({ t: 'start' });
  enterPlay();
  broadcastRoom();
  resetRun(stage);
  hostEvent({ t: 'stage', s: stage, intro: 1 });
}

function resetRun(stage) {
  for (const e of game.enemies.values()) e.dispose();
  game.enemies.clear();
  for (const id of [...game.projs.keys()]) endProj(id, 0, -200);
  for (const id of [...game.turrets.keys()]) removeTurret(id);
  for (const id of [...game.fields.keys()]) removeField(id);
  for (const id of [...game.pickups.keys()]) removePickup(id, false);
  game.stage = stage; game.wave = 0; game.queue = []; game.over = false; game.win = false;
  game.bossId = 0; game.bossDead = false; game.heliOn = 0; game.boardT = 0;
  world.heliReset();
  sound.heli(false);
  world.gates.forEach((g, i) => world.setGate(i, false));
  setPhase('prep', Number(params.get('t0') || (stage === 0 ? 7 : 6)));
  const st = ZONES[stage].start;
  players().sort((a, b) => a.slot - b.slot).forEach((p, i) => {
    p.down = false; p.dead = false; p.hp = p.maxHp; p.rev = 0; p.bleed = BLEED; p.od = 0; p.chargeT = 0; p.railT = 0;
    if (stage === 0) { p.kills = 0; p.revives = 0; p.dmg = 0; p.downs = 0; p.ult = 0; }
    p.iv = 2;
    placePlayer(p, st[0] + (i % 2 ? 1.2 : -1.2), st[1] + (i < 2 ? 0 : 1.6));
  });
}

function retry(stage) {
  if (!game.isHost) return;
  resetRun(stage);
  hostEvent({ t: 'restart', s: stage });
  hostEvent({ t: 'stage', s: stage, intro: 0 });
}

const dirTmp = { x: 0, z: 0 };
function hostUpdate(dt) {
  const ps = players();
  const standing = ps.filter((p) => p.standing);
  // ---- 단계 진행 ----
  if (!game.over && !game.win) {
    if (game.phase === 'prep') {
      game.timer -= dt;
      if (game.timer <= 0) {
        setPhase('fight');
        game.queue = buildWave();
        game.spawnT = 0.5;
        hostEvent({ t: 'wave', s: game.stage, w: game.wave });
      }
    } else if (game.phase === 'fight') {
      game.spawnT -= dt;
      const alive = enemyList().length;
      const cap = 18 + partySize() * 3;
      if (game.queue.length && game.spawnT <= 0 && alive < cap) {
        const type = game.queue.shift();
        spawnEnemy(type);
        game.spawnT = Math.max(0.3, 0.85 - game.stage * 0.12 - game.wave * 0.08) * (type === 'brute' ? 1.6 : 1);
      }
      if (!game.queue.length && alive === 0) {
        respawnDead(0.5);
        for (const p of players()) if (p.standing) p.hp = Math.min(p.maxHp, p.hp + (perk('medic') ? 50 : 30));
        if (game.wave < 2) {
          game.wave++;
          setPhase('prep', 8);
          hostEvent({ t: 'clear', s: game.stage, w: game.wave - 1 });
        } else if (game.stage < 2) {
          setPhase('move');
          world.setGate(game.stage, true);
          hostEvent({ t: 'move', s: game.stage });
        } else {
          setPhase('extract', 22);
          game.heliOn = 1;
          world.heliCall();
          sound.heli(true);
          hostEvent({ t: 'extract' });
        }
      }
    } else if (game.phase === 'move') {
      const next = game.stage + 1;
      const live = ps.filter((p) => !p.dead);
      if (live.length && live.every((p) => zoneAt(p.x, p.z) === next && Math.hypot(p.x - world.gates[game.stage].x, p.z - world.gates[game.stage].z) > 3.2)) {
        world.setGate(game.stage, false);
        game.stage = next; game.wave = 0;
        setPhase('prep', 6);
        respawnDead(0.6);
        hostEvent({ t: 'stage', s: next, intro: 0 });
      }
    } else if (game.phase === 'extract' || game.phase === 'board') {
      game.timer = Math.max(0, game.timer - dt);
      // 계속 몰려옴
      game.extractSpawnT -= dt;
      if (game.extractSpawnT <= 0 && enemyList().length < 14 + partySize() * 2) {
        const r = Math.random();
        spawnEnemy(r < 0.55 ? 'runner' : r < 0.85 ? 'walker' : r < 0.95 ? 'spitter' : 'brute');
        game.extractSpawnT = 1.3;
      }
      if (world.heli.landed) {
        if (game.phase === 'extract') { setPhase('board', 0); hostEvent({ t: 'heliland' }); }
        const onPad = standing.filter((p) => Math.hypot(p.x - HELIPAD.x, p.z - HELIPAD.z) < HELIPAD.r);
        if (standing.length && onPad.length === standing.length) game.boardT += dt;
        else game.boardT = Math.max(0, game.boardT - dt * 2);
        if (game.boardT >= 3) {
          game.win = true;
          world.heliLeave();
          hostEvent({ t: 'win', stats: statsList() });
        }
      }
    }
  }

  // ---- 플레이어 상태 ----
  for (const p of ps) {
    p.iv = Math.max(0, p.iv - dt);
    p.od = Math.max(0, p.od - dt);
    if (p !== me) p.chargeT = Math.max(0, p.chargeT - dt);
    if (game.phase === 'fight' && !p.dead) p.ult = Math.min(MAX_ULT, p.ult + dt * 0.9);
    // 의무병 주변 회복
    if (p.standing && p.role === 'medic') {
      for (const o of ps) if (o !== p && o.standing && Math.hypot(o.x - p.x, o.z - p.z) < 6) o.hp = Math.min(o.maxHp, o.hp + dt * 1.5);
    }
    // 돌진 중 부딪힌 좀비
    if (p.chargeT > 0 && p.standing) {
      if (!p.chargeHit) p.chargeHit = new Set();
      for (const e of enemyList()) {
        if (p.chargeHit.has(e.id)) continue;
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d < 1.35 + e.T.r) {
          p.chargeHit.add(e.id);
          const nx = (e.x - p.x) / (d || 1), nz = (e.z - p.z) / (d || 1);
          const heavy = e.type === 'boss' || e.type === 'brute';
          e.kx += nx * (heavy ? 3 : 11); e.kz += nz * (heavy ? 3 : 11);
          e.stun = Math.max(e.stun, heavy ? 0.5 : 1.4); e.wind = false; e.windT = 0;
          damageEnemy(e, 75, p, nx, nz);
        }
      }
    } else if (p.chargeHit && p.chargeT <= 0) p.chargeHit = null;
  }

  // 회복 구역
  for (const f of game.fields.values()) {
    f.life -= dt;
    for (const p of ps) if (p.standing && Math.hypot(p.x - f.x, p.z - f.z) < FIELD_R) p.hp = Math.min(p.maxHp, p.hp + dt * 14);
    if (f.life <= 0) removeField(f.id);
  }

  // 부활과 출혈
  for (const p of ps) {
    if (!p.down) { p.rev = 0; continue; }
    let helper = null;
    for (const o of standing) {
      const range = o.role === 'medic' ? 3.2 : 1.9;
      if (Math.hypot(o.x - p.x, o.z - p.z) < range) { helper = o; if (o.role === 'medic') break; }
    }
    if (helper) {
      const speed = (helper.role === 'medic' ? 2 : 1) * (perk('medic') ? 1.5 : 1);
      p.rev += dt * speed / REVIVE_T;
      if (p.rev >= 1) revivePlayer(p, helper, false);
    } else {
      p.rev = Math.max(0, p.rev - dt * 0.4);
      if (!game.over && !game.win && game.phase !== 'prep') p.bleed -= dt;
      if (p.bleed <= 0) {
        p.down = false; p.dead = true; p.bleed = 0;
        hostEvent({ t: 'dead', id: p.id });
      }
    }
  }

  // 줍기
  for (const k of game.pickups.values()) {
    k.life -= dt;
    let taker = null;
    for (const p of standing) {
      if (Math.hypot(p.x - k.x, p.z - k.z) > 1.15) continue;
      if (k.type === 'med' && p.hp >= p.maxHp - 1) continue;
      taker = p; break;
    }
    if (taker) {
      if (k.type === 'med') { taker.hp = Math.min(taker.maxHp, taker.hp + 40); hostEvent({ t: 'pick', id: taker.id, k: k.id, type: 'med' }); }
      else {
        hostEvent({ t: 'pick', id: taker.id, k: k.id, type: 'ammo' });
        if (taker === me) { me.refill(false); sound.ui('pickup'); toast('탄약 보충'); } else game.net?.sendTo(taker.id, { t: 'ammo' });
      }
      removePickup(k.id, true);
    } else if (k.life <= 0) removePickup(k.id, false);
  }

  // ---- 길찾기 ----
  game.flowT -= dt;
  const targets = standing.length ? standing : ps.filter((p) => p.down);
  if (game.flowT <= 0 || world.grid.dirty) {
    updateFlowField(world.grid, targets.length ? targets : ps);
    game.flowT = 0.35;
    world.grid.dirty = false;
  }

  // ---- 좀비 ----
  const list = enemyList();
  const dmgMul = 1;
  for (const e of list) {
    const T = e.T;
    e.atkCD -= dt; e.spitCD -= dt; e.mark = Math.max(0, e.mark - dt);
    e.stunHit = Math.max(0, (e.stunHit || 0) - dt);
    if (e.stun > 0) { e.stun -= dt; if (e.stun <= 0) e.emp = false; }
    if (e.rise > 0) { e.rise -= dt; e.spd = 0; continue; }
    e.slow = 0;
    for (const f of game.fields.values()) if (Math.hypot(e.x - f.x, e.z - f.z) < FIELD_R) e.slow = 1;
    // 목표: 가까운 서 있는 사람 (쓰러진 사람은 덜 노림)
    let tgt = null, td = 1e9, real = 1e9;
    for (const p of ps) {
      if (p.dead) continue;
      const d = Math.hypot(p.x - e.x, p.z - e.z);
      const score = p.down ? d * 1.8 + 3 : d;
      if (score < td) { td = score; tgt = p; real = d; }
    }
    td = real;
    let vx = 0, vz = 0;
    const spd = T.speed * (1 + game.stage * 0.06) * (e.slow ? 0.5 : 1) * (e.stunHit > 0 ? 0.6 : 1);
    const stunned = e.stun > 0;

    if (e.type === 'boss' && tgt && !stunned) bossThink(e, tgt, td, dt);

    if (e.special) {
      // 보스 특수 공격 중이면 일반 행동 안 함
    } else if (tgt && !stunned) {
      const reach = T.reach + PLAYER_R;
      if (e.wind) {
        e.windT -= dt;
        e.rot = lerpAngle(e.rot, Math.atan2(tgt.x - e.x, tgt.z - e.z), Math.min(1, dt * 5));
        if (e.windT <= 0) {
          e.wind = false;
          e.atkCD = T.cd;
          if (e.type === 'spitter' && e.spitMode) {
            const lead = td / 11;
            const ax = tgt.x + tgt.vx * lead * 0.5 - e.x, az = tgt.z + tgt.vz * lead * 0.5 - e.z;
            const l = Math.hypot(ax, az) || 1;
            const pr = { id: game.nextId++, x: e.x + ax / l * 0.7, z: e.z + az / l * 0.7, vx: ax / l * 11, vz: az / l * 11, life: 2 };
            spawnProj(pr);
            hostEvent({ t: 'proj', id: pr.id, x: r2(pr.x), z: r2(pr.z), vx: r2(pr.vx), vz: r2(pr.vz) });
            e.spitCD = 2.6 + Math.random() * 1.5;
          } else {
            hostEvent({ t: 'atk', e: e.id });
            // 범위 안이고 앞쪽에 있으면 맞음
            for (const p of ps) {
              if (p.dead) continue;
              const d = Math.hypot(p.x - e.x, p.z - e.z);
              if (d > reach + 0.45) continue;
              const front = Math.abs(angDiff(Math.atan2(p.x - e.x, p.z - e.z), e.rot)) < 1.3;
              if (!front) continue;
              hurtPlayer(p, T.dmg * dmgMul, e.x, e.z);
              if (e.type === 'brute' && p.standing) knockPlayer(p, (p.x - e.x) / (d || 1) * 9, (p.z - e.z) / (d || 1) * 9);
              if (e.type !== 'brute') break;
            }
          }
          e.spitMode = false;
        }
      } else if (td < reach && e.atkCD <= 0) {
        e.wind = true; e.windT = T.wind; e.spitMode = false;
      } else if (e.type === 'spitter' && td < 13 && td > 3 && e.spitCD <= 0 && segmentVsBoxes(e.x, e.z, tgt.x, tgt.z, world.colliders) >= 1) {
        e.wind = true; e.windT = 0.55; e.spitMode = true;
      } else {
        if (td < 2.6 && segmentVsBoxes(e.x, e.z, tgt.x, tgt.z, world.colliders) >= 1) { vx = (tgt.x - e.x) / td; vz = (tgt.z - e.z) / td; }
        else if (flowDir(world.grid, e.x, e.z, dirTmp)) { vx = dirTmp.x; vz = dirTmp.z; }
        else if (td > 0.01) { vx = (tgt.x - e.x) / td; vz = (tgt.z - e.z) / td; }
        if (td > 0.01) {
          const want = Math.atan2(tgt.x - e.x, tgt.z - e.z);
          const face = (vx || vz) && td > 3 ? Math.atan2(vx, vz) : want;
          e.rot = lerpAngle(e.rot, face, Math.min(1, dt * 7));
        }
      }
    } else if (stunned) { e.wind = false; if (e.special) { e.special = null; e.specT = 2; } }

    if (e.special && e.special.kind === 'charge' && e.special.t <= 0) {
      vx = Math.sin(e.rot) * 15 / spd; vz = Math.cos(e.rot) * 15 / spd;
    }
    // 서로 밀어내기
    for (const o of list) {
      if (o === e || o.rise > 0) continue;
      const dx = e.x - o.x, dz = e.z - o.z;
      const r = T.r + o.T.r;
      if (Math.abs(dx) > r || Math.abs(dz) > r) continue;
      const d = Math.hypot(dx, dz);
      if (d < r && d > 1e-4) { const k = (r - d) / d * (e.type === 'boss' ? 0.1 : 0.5); e.x += dx * k; e.z += dz * k; }
    }
    const px = e.x, pz = e.z;
    e.x += (vx * spd + e.kx) * dt; e.z += (vz * spd + e.kz) * dt;
    const kd = Math.exp(-dt * 6);
    e.kx *= kd; e.kz *= kd;
    resolveCircle(e, T.r, world.colliders);
    e.spd = Math.hypot(e.x - px, e.z - pz) / Math.max(dt, 1e-4);
    if (e.special && e.special.kind === 'charge' && e.special.t <= 0 && e.spd < 4 && e.special.run > 0.15) e.special.run = 99;
  }

  // 독
  for (const pr of game.projs.values()) {
    pr.life -= dt;
    const nx = pr.x + pr.vx * dt, nz = pr.z + pr.vz * dt;
    let end = pr.life <= 0 || segmentVsBoxes(pr.x, pr.z, nx, nz, world.colliders) < 1;
    pr.x = nx; pr.z = nz;
    if (!end) for (const p of standing) {
      if (Math.hypot(p.x - pr.x, p.z - pr.z) < PLAYER_R + 0.3) { hurtPlayer(p, ENEMY.spitter.dmg, pr.x - pr.vx, pr.z - pr.vz); end = true; break; }
    }
    if (end) { endProj(pr.id, pr.x, pr.z); hostEvent({ t: 'pend', id: pr.id, x: r2(pr.x), z: r2(pr.z) }); }
  }

  // 포탑
  for (const t of game.turrets.values()) {
    t.life -= dt;
    if (t.life <= 0) { removeTurret(t.id); continue; }
    t.cd -= dt;
    let best = null, bd = 15;
    const cur = t.tgt ? game.enemies.get(t.tgt) : null;
    if (cur && !cur.dying && cur.rise <= 0 && Math.hypot(cur.x - t.x, cur.z - t.z) < 15 && segmentVsBoxes(t.x, t.z, cur.x, cur.z, world.colliders) >= 1) best = cur;
    else for (const e of list) {
      if (e.dying || e.rise > 0) continue;
      const d = Math.hypot(e.x - t.x, e.z - t.z);
      if (d < bd && segmentVsBoxes(t.x, t.z, e.x, e.z, world.colliders) >= 1) { bd = d; best = e; }
    }
    t.tgt = best ? best.id : 0;
    if (best) {
      const want = Math.atan2(best.x - t.x, best.z - t.z);
      t.rot = lerpAngle(t.rot, want, Math.min(1, dt * 12));
      if (t.cd <= 0 && Math.abs(angDiff(want, t.rot)) < 0.25) {
        t.cd = 1 / 6.5;
        const owner = game.players.get(t.owner);
        damageEnemy(best, 11 * teamDmgMul(), owner, Math.sin(t.rot), Math.cos(t.rot));
      }
    }
  }

  // 전멸
  if (!game.over && !game.win && ps.length && !ps.some((p) => p.standing)) {
    game.over = true;
    hostEvent({ t: 'over', stage: game.stage, wave: game.wave, stats: statsList() });
  }

  // 상태 보내기
  game.snapT -= dt;
  if (game.net && game.snapT <= 0) {
    game.snapT = 0.05;
    game.net.broadcast(snapshot());
  }
}

// 보스: 내려찍기, 돌진, 부하 부르기
function bossThink(e, tgt, td, dt) {
  const s = e.special;
  if (s) {
    s.t -= dt;
    if (s.kind === 'slam' && s.t <= 0) {
      for (const p of players()) {
        if (p.dead) continue;
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        if (d < 5.2) {
          hurtPlayer(p, 38, e.x, e.z);
          if (p.standing) knockPlayer(p, (p.x - s.x) / (d || 1) * 12, (p.z - s.z) / (d || 1) * 12);
        }
      }
      hostEvent({ t: 'fx', k: 'slam', x: r2(s.x), z: r2(s.z), e: e.id });
      e.special = null; e.wind = false; e.specT = 4.5 + Math.random() * 2;
    } else if (s.kind === 'charge' && s.t <= 0) {
      s.run += dt;
      for (const p of players()) {
        if (p.dead || s.hit.has(p.id)) continue;
        const d = Math.hypot(p.x - e.x, p.z - e.z);
        if (d < 2.2) {
          s.hit.add(p.id);
          hurtPlayer(p, 32, e.x, e.z);
          if (p.standing) knockPlayer(p, (p.x - e.x) / (d || 1) * 11 + Math.sin(e.rot) * 6, (p.z - e.z) / (d || 1) * 11 + Math.cos(e.rot) * 6);
        }
      }
      if (s.run > 1.25) { e.special = null; e.wind = false; e.specT = 4 + Math.random() * 2; e.stun = 0.6; }
    } else if (s.kind === 'roar' && s.t <= 0) {
      for (let i = 0; i < 2 + partySize(); i++) {
        const m = spawnEnemy('runner');
        const a = Math.random() * Math.PI * 2;
        m.x = e.x + Math.cos(a) * 3; m.z = e.z + Math.sin(a) * 3; m.rise = 0;
        resolveCircle(m, m.T.r, world.colliders);
      }
      e.special = null; e.wind = false; e.specT = 3;
    }
    return;
  }
  e.specT -= dt;
  const hpK = e.hp / e.maxHp;
  if ((hpK < 0.6 && e.summoned < 1) || (hpK < 0.3 && e.summoned < 2)) {
    e.summoned++;
    e.special = { kind: 'roar', t: 1.2 };
    e.wind = true;
    hostEvent({ t: 'fx', k: 'roar', e: e.id, x: r2(e.x), z: r2(e.z) });
    return;
  }
  if (e.specT > 0 || e.wind) return;
  if (td < 6.5) {
    e.special = { kind: 'slam', t: 1.05, x: e.x + Math.sin(e.rot) * 1.6, z: e.z + Math.cos(e.rot) * 1.6 };
    e.wind = true;
    hostEvent({ t: 'tele', k: 'circle', x: r2(e.special.x), z: r2(e.special.z), r: 5.2, dur: 1.05 });
  } else if (td < 20 && segmentVsBoxes(e.x, e.z, tgt.x, tgt.z, world.colliders) >= 1) {
    const a = Math.atan2(tgt.x - e.x, tgt.z - e.z);
    e.rot = a;
    e.special = { kind: 'charge', t: 0.95, run: 0, hit: new Set() };
    e.wind = true;
    hostEvent({ t: 'tele', k: 'line', x: r2(e.x), z: r2(e.z), a: r2(a), len: 19, w: 2.6, dur: 0.95 });
  } else e.specT = 1;
}

function statsList() {
  return players().map((p) => [p.name, p.role, p.kills, p.revives, Math.round(p.dmg), p.downs]);
}

// ---------- 이벤트 (모두 공통) ----------
function onEvent(msg) {
  const P = msg.id !== undefined ? game.players.get(msg.id) : null;
  switch (msg.t) {
    case 'stage': {
      const Z = ZONES[msg.s];
      game.stage = msg.s;
      banner(`STAGE ${msg.s + 1} · ${STAGES[msg.s].name}`, msg.intro ? '역할 나눠서 버텨. 쓰러지면 친구가 살려줄 수 있어' : `${Z.key} 구역 진입. 문이 닫힌다`, 3.4);
      if (!msg.intro) sound.gate();
      break;
    }
    case 'wave':
      banner(`WAVE ${msg.w + 1} / 3`, msg.s === 2 && msg.w === 2 ? '뭔가 큰 게 온다' : msg.s === 1 ? '물에서도 기어 올라온다' : '몰려온다');
      sound.wave();
      break;
    case 'clear':
      banner('웨이브 클리어', '탄약 보충, 체력 회복. 쓰러진 사람은 다시 일어나');
      if (me) me.refill(false);
      break;
    case 'move': {
      const nz = ZONES[msg.s + 1];
      banner('구역 클리어', `${nz.key} ${nz.name} 쪽 셔터가 열린다. 다 같이 넘어가`, 3.4);
      if (me) me.refill(false);
      sound.gate();
      break;
    }
    case 'extract':
      banner('헬기 호출', '헬기가 올 때까지 버텨. 헬기장으로 모여', 3.4);
      if (me) me.refill(false);
      sound.heli(true);
      game.heliOn = 1;
      if (!game.isHost) world.heliCall();
      break;
    case 'heliland':
      banner('헬기 착륙', '모두 헬기장 위로 올라가면 이륙해');
      break;
    case 'boss':
      banner('거대 변종', '빨간 표시가 뜨면 피해', 3);
      sound.roar(msg.x, msg.z, true);
      fx.addShake(0.8);
      break;
    case 'kill': {
      const e = game.enemies.get(msg.e);
      if (e) {
        e.die(msg.dx, msg.dz);
        if (msg.by === game.myId) sound.ui('kill');
      }
      break;
    }
    case 'atk': {
      const e = game.enemies.get(msg.e);
      if (e) { e.strike = true; if (e.type === 'brute' || e.type === 'boss') fx.addShake(0.15); }
      break;
    }
    case 'proj':
      if (!game.isHost) spawnProj({ id: msg.id, x: msg.x, z: msg.z, vx: msg.vx, vz: msg.vz, life: 2 });
      break;
    case 'pend':
      endProj(msg.id, msg.x, msg.z);
      break;
    case 'hurt':
      if (msg.id === game.myId) {
        sound.hurt(); damageFlash = 1; fx.addShake(0.3);
        me.body.flinch = 1;
      } else if (P) P.body.flinch = 1;
      break;
    case 'downed':
      if (P) { P.down = true; P.bleed = BLEED; }
      if (msg.id === game.myId) { banner('쓰러졌다', '천천히 기어서 친구 쪽으로 가. 친구가 옆에 서 있으면 살아나'); sound.downed(); damageFlash = 1; }
      else if (P) { toast(`${P.name} 쓰러짐! 가서 살려줘`); sound.downed(); }
      break;
    case 'revived':
      if (P) { P.down = false; P.dead = false; }
      if (P) { shockwave(P.x, P.z, 0x5dffa0, 2.4, 0.5); fx.burst(P.x, 1, P.z, 18, { speed: 2.5, color: [1, 5, 2] }); }
      sound.revive();
      if (msg.id === game.myId) banner('다시 일어났다', msg.by && msg.by !== game.myId ? `${game.players.get(msg.by)?.name || ''} 덕분에` : '');
      else if (P) toast(`${P.name} 부활${msg.by === game.myId ? ' (내가 살림)' : ''}`);
      break;
    case 'dead':
      if (P) { P.dead = true; P.down = false; }
      if (msg.id === game.myId) banner('전사', '다음 웨이브가 끝나면 다시 들어와. 지금은 친구 시점');
      else if (P) toast(`${P.name} 전사`);
      break;
    case 'respawn':
      if (msg.id === game.myId) banner('복귀', '다시 싸워');
      else if (P) toast(`${P.name} 복귀`);
      break;
    case 'pick':
      if (msg.id === game.myId && msg.type === 'med') { sound.ui('pickup'); toast('구급상자 +40'); }
      if (!game.isHost) removePickup(msg.k, true);
      break;
    case 'tele':
      telegraph(msg);
      sound.roar(msg.x, msg.z, false);
      break;
    case 'fx':
      skillFx(msg, P);
      break;
    case 'over':
      showOver(false, msg);
      break;
    case 'win':
      showOver(true, msg);
      break;
    case 'restart':
      $('over').classList.add('hidden');
      game.over = false; game.win = false; game.heliOn = 0;
      if (!game.isHost) { world.heliReset(); for (const e of game.enemies.values()) e.dispose(); game.enemies.clear(); }
      sound.heli(false);
      if (me) { me.refill(true); me.od = 0; me.qCD = 0; me.railT = 0; me.chargeT = 0; }
      break;
    default:
      break;
  }
}

function skillFx(msg, P) {
  switch (msg.k) {
    case 'charge':
      sound.skill('charge', msg.x, msg.z);
      if (P && P !== me) P.chargeT = 0.42;
      break;
    case 'od':
      if (P) P.od = 7;
      shockwave(msg.x, msg.z, 0xff8a2a, 3, 0.5);
      flashLight(msg.x, 1.5, msg.z, 0xff8a2a, 80, 10, 0.6);
      sound.skill('overdrive', msg.x, msg.z);
      if (P === me) banner('오버드라이브', '7초 동안 연사, 방어, 탄창 무한', 1.6);
      break;
    case 'mark':
      launchDrone(msg.fx, msg.fz, msg.x, msg.z);
      if (P === me && msg.n === 0) toast('표식: 범위 안에 적이 없었어');
      break;
    case 'defib':
      shockwave(msg.x, msg.z, 0x5dffa0, 12, 0.9);
      shockwave(msg.x, msg.z, 0xffffff, 6, 0.4);
      flashLight(msg.x, 2, msg.z, 0x60ffa0, 160, 18, 0.8);
      fx.burst(msg.x, 1, msg.z, 40, { speed: 6, color: [1, 5, 2] });
      sound.skill('defib', msg.x, msg.z);
      fx.addShake(0.4);
      break;
    case 'emp':
      shockwave(msg.x, msg.z, 0x5ab4ff, 10, 0.7);
      shockwave(msg.x, msg.z, 0xffffff, 4, 0.3);
      flashLight(msg.x, 2, msg.z, 0x6ab8ff, 220, 20, 0.7);
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * 6.28, d = 2 + Math.random() * 7;
        fx.tracer(msg.x, msg.z, msg.x + Math.cos(a) * d, msg.z + Math.sin(a) * d, 0.6 + Math.random(), new THREE.Color(2, 4, 8));
      }
      fx.burst(msg.x, 1, msg.z, 50, { speed: 8, color: [1.5, 3, 7] });
      sound.skill('emp', msg.x, msg.z);
      fx.addShake(0.5);
      break;
    case 'rail':
      railBeam(msg.x0, msg.z0, msg.x1, msg.z1);
      break;
    case 'slam':
      shockwave(msg.x, msg.z, 0xff5a2a, 5.5, 0.6);
      fx.burst(msg.x, 0.3, msg.z, 50, { speed: 7, color: [3, 1.5, 0.6] });
      sound.slam(msg.x, msg.z);
      fx.addShake(1.0);
      bloodSplat(msg.x, msg.z, 4);
      { const e = game.enemies.get(msg.e); if (e) e.strike = true; }
      break;
    case 'roar': {
      sound.roar(msg.x, msg.z, true);
      fx.addShake(0.7);
      shockwave(msg.x, msg.z, 0xff2a14, 8, 0.8);
      const e = game.enemies.get(msg.e);
      if (e) e.wind = true;
      break;
    }
    default:
      break;
  }
}

// ---------- 게임 들어가기 ----------
function enterPlay() {
  if (game.state === 'play') return;
  game.state = 'play';
  $('room').classList.add('hidden');
  $('title').classList.add('hidden');
  $('credit').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (roomLamp) { world.removeLamp(roomLamp); roomLamp = null; }
  me.tag.remove();
  me.refill(true);
  me.qCD = 0;
  camLook.set(me.x, 0, me.z);
  $('roomTag').textContent = game.solo ? '혼자 하기' : `방 코드 ${game.code}`;
  const R = me.R;
  for (const id of ['skD', 'skQ', 'skE']) $(id).style.setProperty('--c', hex(R.color));
  $('skQ').querySelector('.nm').textContent = R.q.name;
  $('skE').querySelector('.nm').textContent = R.e.name;
  $('meRole').textContent = `${me.name} · ${R.name}`;
  $('meRole').style.color = hex(R.color);
  $('slot1').textContent = '1 ' + WEAPONS[me.primary].name;
  $('slot2').textContent = '2 ' + WEAPONS.pistol.name;
  drawMinimapBase();
  prewarm();
}

// 좀비 몸 미리 만들어 두기 (처음 나올 때 끊기지 않게)
let prewarmed = false;
function prewarm() {
  if (prewarmed) return;
  prewarmed = true;
  const n = { walker: 10, runner: 8, spitter: 4, brute: 2, boss: 1 };
  for (const [type, c] of Object.entries(n)) {
    for (let i = 0; i < c; i++) {
      const b = new ZombieBody(type, scene);
      b.update(0.016, { x: 0, z: -300, rot: 0, speed: 0 });
      releaseBody(b);
    }
  }
}

// ---------- 내 캐릭터 ----------
let laser = null;
function makeLaser() {
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3));
  const m = new THREE.LineBasicMaterial({ color: new THREE.Color(0xff3020).multiplyScalar(1.4), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  laser = new THREE.Line(g, m);
  laser.frustumCulled = false;
  scene.add(laser);
}
makeLaser();

function assistTarget(p, a, cone, range) {
  let best = null, bestScore = cone;
  for (const e of game.enemies.values()) {
    if (e.dying || e.rise > 0) continue;
    const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz);
    if (d > range || d < 0.3) continue;
    const diff = Math.abs(angDiff(Math.atan2(dx, dz), a));
    const score = diff + d * 0.006 - (e.type === 'boss' || e.type === 'brute' ? 0.04 : 0);
    if (score < bestScore && segmentVsBoxes(p.x, p.z, e.x, e.z, world.colliders) >= 1) { bestScore = score; best = e; }
  }
  return best;
}

let stickyId = 0;
function aimAssist(p, a) {
  const range = WEAPONS[p.weapon].range;
  // 지금 잡고 있는 적이 방향키 근처면 계속 따라감
  const cur = stickyId ? game.enemies.get(stickyId) : null;
  if (cur && !cur.dying && cur.rise <= 0) {
    const ea = Math.atan2(cur.x - p.x, cur.z - p.z);
    const d = Math.hypot(cur.x - p.x, cur.z - p.z);
    if (Math.abs(angDiff(ea, a)) < 0.5 && d < range && segmentVsBoxes(p.x, p.z, cur.x, cur.z, world.colliders) >= 1) return ea;
  }
  const e = assistTarget(p, a, 0.42, range);
  stickyId = e ? e.id : 0;
  return e ? Math.atan2(e.x - p.x, e.z - p.z) : a;
}

function switchWeapon(w) {
  if (me.weapon === w || me.railT > 0) return;
  me.weapon = w; me.reloadT = 0; me.fireCD = 0.25;
  sound.ui('select');
}

const tmpV = new THREE.Vector3();
function updateLocal(dt) {
  const p = me;
  p.fireCD -= dt; p.dashCD -= dt; p.qCD = Math.max(0, p.qCD - dt);
  p.stagger = Math.max(0, p.stagger - dt);
  if (!game.isHost) { p.iv = Math.max(0, p.iv - dt); p.od = Math.max(0, p.od - dt); }
  if (p.reloadT > 0) {
    p.reloadT -= dt;
    if (p.reloadT <= 0) {
      const W = WEAPONS[p.weapon], a = p.ammo[p.weapon];
      const take = Math.min(W.mag - a.mag, a.res);
      a.mag += take; if (a.res !== Infinity) a.res -= take;
    }
  }
  const locked = game.over || game.win || game.menu;
  const act = p.standing && !locked;
  const inp = (c) => !locked && keys.has(c);
  let mx = 0, mz = 0;
  if (!p.dead && !locked) {
    if (inp('KeyW')) mz -= 1;
    if (inp('KeyS')) mz += 1;
    if (inp('KeyA')) mx -= 1;
    if (inp('KeyD')) mx += 1;
  }
  const ml = Math.hypot(mx, mz);
  if (ml) { mx /= ml; mz /= ml; }
  let ax = 0, az = 0;
  if (inp('ArrowUp')) az -= 1;
  if (inp('ArrowDown')) az += 1;
  if (inp('ArrowLeft')) ax -= 1;
  if (inp('ArrowRight')) ax += 1;
  let firing = false;
  if ((ax || az) && !p.dead) {
    const raw = Math.atan2(ax, az);
    p.aimTarget = p.down ? raw : aimAssist(p, raw);
    firing = act;
  } else {
    stickyId = 0;
    if (ml && p.chargeT <= 0) p.aimTarget = Math.atan2(mx, mz);
  }
  if (p.chargeT <= 0) p.aim = lerpAngle(p.aim, p.aimTarget, Math.min(1, dt * (p.railT > 0 ? 6 : 20)));

  // 무기, 재장전, 스킬
  if (act) {
    if (pressed.has('Digit1')) switchWeapon(p.primary);
    if (pressed.has('Digit2')) switchWeapon('pistol');
    if (pressed.has('KeyR')) startReload(p);
    if (pressed.has('KeyQ')) useQ();
    if (pressed.has('KeyE')) useE();
    if (pressed.has('Space') && p.dashCD <= 0 && p.chargeT <= 0) {
      const dx = ml ? mx : Math.sin(p.aim), dz = ml ? mz : Math.cos(p.aim);
      p.dashT = 0.22; p.dashCD = DASH_CD; p.dashX = dx; p.dashZ = dz; p.iv = Math.max(p.iv, 0.3);
      sound.skill('dash', p.x, p.z);
      fx.burst(p.x, 0.15, p.z, 8, { speed: 2, color: [0.8, 0.8, 0.9], life: 0.3 });
    }
  } else if (pressed.has('KeyQ') && p.down) toast('쓰러진 동안은 스킬을 못 써');
  pressed.clear();

  // 이동
  const base = p.R.speed;
  let spd = p.down ? 1.1 : base * (firing ? 0.92 : 1) * (p.railT > 0 ? 0.35 : 1) * (p.stagger > 0 ? 0.5 : 1);
  if (p.dead) spd = 0;
  let vx = mx * spd, vz = mz * spd;
  if (p.chargeT > 0) {
    p.chargeT -= dt;
    vx = p.chargeX * 17; vz = p.chargeZ * 17;
    p.iv = Math.max(p.iv, 0.05);
    if (p.chargeT <= 0) p.iv = Math.max(p.iv, 0.15);
  } else if (p.dashT > 0) {
    p.dashT -= dt; vx = p.dashX * 15; vz = p.dashZ * 15;
  }
  const acc = p.chargeT > 0 || p.dashT > 0 ? 30 : 14;
  p.vx += (vx - p.vx) * Math.min(1, dt * acc);
  p.vz += (vz - p.vz) * Math.min(1, dt * acc);
  p.x += (p.vx + p.kx) * dt; p.z += (p.vz + p.kz) * dt;
  const kd = Math.exp(-dt * 7);
  p.kx *= kd; p.kz *= kd;
  resolveCircle(p, PLAYER_R, world.playerColliders);
  p.moving = Math.hypot(p.vx, p.vz);

  // 레일건 충전
  if (p.railT > 0) {
    p.railT -= dt;
    if (p.railT <= 0) { p.railT = 0; if (p.standing) fireRail(p); }
    if (!p.standing) p.railT = 0;
  }

  if (firing && p.fireCD <= 0 && p.reloadT <= 0 && p.railT <= 0 && p.chargeT <= 0) fire(p);

  // 조준선
  const showLaser = p.standing && !locked;
  laser.visible = showLaser;
  if (showLaser) {
    const m = p.muzzle(tmpV);
    const R = WEAPONS[p.weapon].range;
    const r = castShot(p.x, p.z, p.aim, R, 0);
    const pos = laser.geometry.attributes.position;
    pos.setXYZ(0, m.x, m.y, m.z); pos.setXYZ(1, r.x, m.y - 0.1, r.z);
    pos.needsUpdate = true;
    laser.material.opacity = (firing ? 0.18 : 0.32) * (p.railT > 0 ? 3 : 1);
    laser.material.color.setRGB(p.railT > 0 ? 0.5 : 1.4, p.railT > 0 ? 1.2 : 0.25, p.railT > 0 ? 3 : 0.15);
  }

  if (!game.isHost) {
    game.sendT -= dt;
    if (game.sendT <= 0) {
      game.sendT = 0.05;
      game.net.send({ t: 'me', x: r2(p.x), z: r2(p.z), a: r2(p.aim), mv: Math.round(p.moving * 10) / 10, w: p.weapon === 'pistol' ? 2 : 1, iv: p.iv > 0 ? 1 : 0, ch: p.chargeT > 0 ? 1 : 0, rl: p.railT > 0 ? 1 : 0 });
    }
  }
}

// ---------- 화면 정보 ----------
let hudT = 0;
let hpLag = 100;
function setText(el, t) { if (el.textContent !== t) el.textContent = t; }
function objective() {
  const z = ZONES[game.stage];
  const st = `STAGE ${game.stage + 1} · ${z.name}`;
  if (game.win) return [st, '탈출 성공', ''];
  if (game.over) return [st, '전멸', ''];
  switch (game.phase) {
    case 'prep': return [st, `WAVE ${game.wave + 1} / 3`, `${Math.max(0, Math.ceil(game.timer))}초 뒤 시작. 자리 잡아`];
    case 'fight': return [st, `WAVE ${game.wave + 1} / 3`, `남은 좀비 ${game.isHost ? game.queue.length + enemyList().length : game.left}`];
    case 'move': {
      const nz = ZONES[game.stage + 1];
      return [st, '다음 구역으로 이동', `열린 셔터로 ${nz.name}까지 다 같이`];
    }
    case 'extract': return ['탈출', '헬기 도착까지 버텨', '헬기장(H)으로 모여'];
    case 'board': return ['탈출', '헬기 탑승', `모두 헬기장 위에 서 있어 ${Math.min(3, game.boardT).toFixed(1)} / 3`];
    default: return [st, '', ''];
  }
}

function updateHud(dt) {
  bannerTimer -= dt;
  if (bannerTimer <= 0) $('banner').classList.remove('show');
  for (const t of toasts) t.t -= dt;
  while (toasts.length && toasts[0].t <= 0) toasts.shift();
  hpLag += ((me.hp / me.maxHp) * 100 - hpLag) * Math.min(1, dt * (hpLag > me.hp / me.maxHp * 100 ? 2.5 : 20));
  $('hpLag').style.width = hpLag + '%';
  hudT -= dt;
  if (hudT > 0) return;
  hudT = 0.08;
  setText($('toast'), toasts.map((t) => t.text).join('\n'));
  const [n, big, sub] = objective();
  setText($('objN'), n); setText($('objBig'), big); setText($('objSub'), sub);

  // 보스 체력
  const boss = game.bossId ? game.enemies.get(game.bossId) : null;
  const bossOn = !!boss && !boss.dying;
  $('bossBox').classList.toggle('hidden', !bossOn);
  if (bossOn) $('bossBar').style.width = (game.isHost ? Math.max(0, boss.hp / boss.maxHp) : game.bossHp) * 100 + '%';

  // 팀
  const mates = $('mates');
  const list = players().sort((a, b) => a.slot - b.slot);
  while (mates.children.length > list.length) mates.lastChild.remove();
  list.forEach((p, i) => {
    let d = mates.children[i];
    if (!d) {
      d = document.createElement('div');
      d.innerHTML = '<span class="dot"></span><span class="nm"></span><span class="rl"></span><div class="hp"><i></i></div>';
      mates.append(d);
    }
    d.className = 'mate' + (p.down ? ' down' : '') + (p.dead ? ' dead' : '');
    d.children[0].style.background = hex(p.R.color);
    setText(d.children[1], p.name + (p === me ? ' (나)' : '') + (p.down ? `  쓰러짐 ${Math.ceil(p.bleed)}` : p.dead ? '  전사' : ''));
    setText(d.children[2], `${p.R.name} · ${p.kills}`);
    const bar = d.children[3].firstChild;
    bar.style.width = Math.max(0, p.hp / p.maxHp) * 100 + '%';
    bar.style.background = hex(p.R.color);
  });

  // 나
  setText($('meHp'), String(Math.max(0, Math.ceil(me.hp))));
  $('hpBar').style.width = Math.max(0, me.hp / me.maxHp) * 100 + '%';
  $('hpBar').style.background = me.hp / me.maxHp < 0.3 ? 'var(--danger)' : '';
  const skD = $('skD'), skQ = $('skQ'), skE = $('skE');
  const dk = Math.max(0, me.dashCD) / DASH_CD;
  skD.querySelector('.fill').style.height = (1 - dk) * 100 + '%';
  skD.classList.toggle('ready', dk <= 0);
  setText(skD.querySelector('.cd'), dk > 0 ? me.dashCD.toFixed(1) : '');
  const qk = me.qCD / me.R.q.cd;
  skQ.querySelector('.fill').style.height = (1 - qk) * 100 + '%';
  skQ.classList.toggle('ready', qk <= 0 && me.standing);
  setText(skQ.querySelector('.cd'), me.qCD > 0 ? String(Math.ceil(me.qCD)) : '');
  const ek = Math.min(1, me.ult / MAX_ULT);
  skE.querySelector('.fill').style.height = ek * 100 + '%';
  skE.classList.toggle('ready', ek >= 1 && me.standing);
  setText(skE.querySelector('.cd'), ek >= 1 ? '' : Math.floor(ek * 100) + '%');

  // 총
  const W = WEAPONS[me.weapon], a = me.ammo[me.weapon];
  const ammo = $('ammo');
  const resT = me.od > 0 ? '∞' : a.res === Infinity ? '∞' : String(a.res);
  const want = `${me.od > 0 ? '∞' : a.mag}|${resT}`;
  if (ammo.dataset.v !== want) {
    ammo.dataset.v = want;
    ammo.replaceChildren(me.od > 0 ? '∞' : String(a.mag), ' ');
    const sm = document.createElement('small'); sm.textContent = '/ ' + resT; ammo.append(sm);
  }
  ammo.classList.toggle('low', me.od <= 0 && a.mag <= Math.ceil(W.mag * 0.2));
  setText($('wn'), me.reloadT > 0 ? '재장전 중' : me.od > 0 ? '오버드라이브' : W.name);
  $('rlBar').style.width = me.reloadT > 0 ? (1 - me.reloadT / W.reload) * 100 + '%' : '0';
  $('slot1').classList.toggle('on', me.weapon === me.primary);
  $('slot2').classList.toggle('on', me.weapon === 'pistol');

  // 안내
  let hint = '', prog = -1;
  if (me.dead) hint = '전사. 웨이브가 끝나면 다시 들어와';
  else if (me.down) {
    hint = `쓰러짐 ${Math.ceil(me.bleed)}초. 친구 쪽으로 기어가`;
    if (me.rev > 0.01) { hint = '살아나는 중...'; prog = me.rev; }
  } else {
    for (const p of players()) {
      if (p === me || !p.down) continue;
      const range = me.role === 'medic' ? 3.2 : 1.9;
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (d < range) { hint = `${p.name} 살리는 중. 옆에 붙어 있어`; prog = p.rev; break; }
      if (d < 7) hint = `${p.name} 쓰러짐. 가까이 가면 살릴 수 있어`;
    }
    if (!hint && game.phase === 'move' && zoneAt(me.x, me.z) !== game.stage + 1) hint = '셔터가 열렸어. 화살표 따라 다음 구역으로';
    if (!hint && game.phase === 'move') {
      const wait = players().filter((p) => !p.dead && zoneAt(p.x, p.z) !== game.stage + 1).length;
      if (wait) hint = `친구 ${wait}명 기다리는 중`;
    }
    if (!hint && (game.phase === 'board') && Math.hypot(me.x - HELIPAD.x, me.z - HELIPAD.z) > HELIPAD.r) hint = '헬기장 위로 올라가';
    if (!hint && a.mag === 0 && a.res === 0 && me.weapon !== 'pistol' && me.od <= 0) hint = '탄약이 없어. 2번 권총으로 바꿔';
  }
  const h = $('hint');
  const key = hint + '|' + (prog >= 0 ? 1 : 0);
  if (h.dataset.k !== key) {
    h.dataset.k = key;
    h.replaceChildren(hint);
    if (prog >= 0) { const pg = document.createElement('div'); pg.className = 'pg'; pg.append(document.createElement('i')); h.append(pg); }
  }
  if (prog >= 0) h.querySelector('.pg i').style.width = Math.min(1, prog) * 100 + '%';

  drawMinimap();
}

// ---------- 미니맵 ----------
const mm = $('minimap');
const mmx = mm.getContext('2d');
const MM_RANGE = 70;
const MM_PX = 6; // 1m당 픽셀 (밑그림)
let mmBase = null;
function drawMinimapBase() {
  if (mmBase) return;
  const W = (GRID.size) * MM_PX;
  mmBase = document.createElement('canvas');
  mmBase.width = mmBase.height = W;
  const x = mmBase.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0)';
  x.clearRect(0, 0, W, W);
  // 구역 바닥
  for (const Z of ZONES) {
    x.fillStyle = 'rgba(120,130,145,0.16)';
    x.fillRect((Z.minX - GRID.minX) * MM_PX, (Z.minZ - GRID.minZ) * MM_PX, (Z.maxX - Z.minX) * MM_PX, (Z.maxZ - Z.minZ) * MM_PX);
  }
  // 바다
  x.fillStyle = 'rgba(40,80,120,0.25)';
  x.fillRect((89 - GRID.minX) * MM_PX, (-32 - GRID.minZ) * MM_PX, 30 * MM_PX, 64 * MM_PX);
  x.fillStyle = 'rgba(210,218,230,0.55)';
  for (const c of world.colliders) {
    if (c.gate) continue;
    x.fillRect((c.minX - GRID.minX) * MM_PX, (c.minZ - GRID.minZ) * MM_PX, Math.max(1, (c.maxX - c.minX) * MM_PX), Math.max(1, (c.maxZ - c.minZ) * MM_PX));
  }
  // 헬기장
  const hx = (HELIPAD.x - GRID.minX) * MM_PX, hz = (HELIPAD.z - GRID.minZ) * MM_PX;
  x.strokeStyle = 'rgba(255,210,80,0.9)'; x.lineWidth = 4;
  x.beginPath(); x.arc(hx, hz, HELIPAD.r * MM_PX, 0, 7); x.stroke();
  x.fillStyle = 'rgba(255,210,80,0.9)'; x.font = `bold ${5 * MM_PX}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('H', hx, hz);
}

function drawMinimap() {
  if (!mmBase || !me) return;
  const S = mm.width;
  const sc = S / (MM_RANGE);
  const cx = me.x, cz = me.z;
  mmx.clearRect(0, 0, S, S);
  mmx.save();
  mmx.beginPath(); mmx.arc(S / 2, S / 2, S / 2 - 2, 0, 7); mmx.clip();
  mmx.fillStyle = 'rgba(6,9,13,0.72)';
  mmx.fillRect(0, 0, S, S);
  const k = sc / MM_PX;
  mmx.drawImage(mmBase, S / 2 - (cx - GRID.minX) * sc, S / 2 - (cz - GRID.minZ) * sc, mmBase.width * k, mmBase.height * k);
  const toS = (x, z) => [S / 2 + (x - cx) * sc, S / 2 + (z - cz) * sc];
  // 문
  for (const g of world.gates) {
    const [x, y] = toS(g.x, g.z);
    mmx.fillStyle = g.open ? '#40ff70' : '#ff4020';
    mmx.fillRect(x - (g.alongX ? 3 * sc : 4), y - (g.alongX ? 4 : 3 * sc), g.alongX ? 6 * sc : 8, g.alongX ? 8 : 6 * sc);
  }
  // 포탑, 회복 구역, 물건
  for (const f of game.fields.values()) { const [x, y] = toS(f.x, f.z); mmx.fillStyle = 'rgba(60,255,140,0.3)'; mmx.beginPath(); mmx.arc(x, y, FIELD_R * sc, 0, 7); mmx.fill(); }
  for (const k2 of game.pickups.values()) { const [x, y] = toS(k2.x, k2.z); mmx.fillStyle = k2.type === 'med' ? '#40ff80' : '#ffc040'; mmx.fillRect(x - 4, y - 4, 8, 8); }
  for (const t of game.turrets.values()) { const [x, y] = toS(t.x, t.z); mmx.fillStyle = '#ffd24a'; mmx.fillRect(x - 5, y - 5, 10, 10); }
  // 적
  for (const e of game.enemies.values()) {
    if (e.dying) continue;
    const [x, y] = toS(e.x, e.z);
    const big = e.type === 'boss' ? 11 : e.type === 'brute' ? 7 : 4.5;
    mmx.fillStyle = e.mark > 0 ? '#ff9060' : e.type === 'spitter' ? '#a0ff40' : '#ff3a2a';
    mmx.beginPath(); mmx.arc(x, y, big, 0, 7); mmx.fill();
  }
  // 플레이어
  for (const p of players()) {
    if (p.dead) continue;
    const [x, y] = toS(p.x, p.z);
    mmx.save();
    mmx.translate(x, y);
    mmx.rotate(-p.aim + Math.PI);
    mmx.fillStyle = p.down ? '#ff3a2a' : hex(p.R.color);
    mmx.beginPath(); mmx.moveTo(0, -12); mmx.lineTo(8, 9); mmx.lineTo(0, 5); mmx.lineTo(-8, 9); mmx.closePath(); mmx.fill();
    if (p === me) { mmx.strokeStyle = '#fff'; mmx.lineWidth = 2; mmx.stroke(); }
    mmx.restore();
  }
  // 목표 방향
  const goal = goalPoint();
  if (goal) {
    const [x, y] = toS(goal.x, goal.z);
    const dx = x - S / 2, dy = y - S / 2, d = Math.hypot(dx, dy);
    const R = S / 2 - 14;
    const gx = d > R ? S / 2 + dx / d * R : x, gy = d > R ? S / 2 + dy / d * R : y;
    mmx.fillStyle = '#ffd250';
    mmx.beginPath(); mmx.arc(gx, gy, 7, 0, 7); mmx.fill();
  }
  mmx.restore();
  mmx.strokeStyle = 'rgba(255,255,255,0.25)'; mmx.lineWidth = 2;
  mmx.beginPath(); mmx.arc(S / 2, S / 2, S / 2 - 2, 0, 7); mmx.stroke();
}

function goalPoint() {
  if (game.phase === 'move') {
    const g = world.gates[game.stage];
    if (zoneAt(me.x, me.z) === game.stage + 1) { const s = ZONES[game.stage + 1].start; return { x: s[0], z: s[1] }; }
    return g ? { x: g.x, z: g.z } : null;
  }
  if (game.phase === 'extract' || game.phase === 'board') return { x: HELIPAD.x, z: HELIPAD.z };
  return null;
}

// ---------- 이름표, 화면 밖 화살표 ----------
const tagPos = new THREE.Vector3();
const arrows = new Map();
function arrowFor(key, color) {
  let a = arrows.get(key);
  if (!a) {
    a = document.createElement('div');
    a.className = 'arrow';
    a.innerHTML = '<svg viewBox="0 0 28 28"><path d="M14 2 L26 24 L14 18 L2 24 Z"/></svg><span></span>';
    $('tags').append(a);
    arrows.set(key, a);
  }
  a.querySelector('path').setAttribute('fill', color);
  return a;
}
function updateTags() {
  const used = new Set();
  const place = (key, x, y, z, color, label) => {
    tagPos.set(x, y, z).project(camera);
    const sx = ((tagPos.x + 1) / 2) * innerWidth, sy = ((1 - tagPos.y) / 2) * innerHeight;
    const m = 40;
    if (tagPos.z < 1 && sx > m && sx < innerWidth - m && sy > m && sy < innerHeight - m) return [sx, sy, true];
    // 화면 가장자리 화살표 (위아래 HUD는 피해서)
    const top = 110, bot = 150, side = 80;
    const cx = innerWidth / 2, cy = (top + innerHeight - bot) / 2;
    let dx = sx - cx, dy = sy - cy;
    if (tagPos.z >= 1) { dx = -dx; dy = -dy; }
    const k = Math.min((innerWidth / 2 - side) / Math.abs(dx || 1e-3), ((innerHeight - top - bot) / 2) / Math.abs(dy || 1e-3));
    const a = arrowFor(key, color);
    used.add(key);
    a.style.left = cx + dx * k + 'px'; a.style.top = cy + dy * k + 'px';
    a.querySelector('svg').style.transform = `rotate(${Math.atan2(dy, dx) + Math.PI / 2}rad)`;
    setText(a.querySelector('span'), label);
    return [sx, sy, false];
  };
  for (const p of players()) {
    if (p === me) continue;
    const [sx, sy, on] = p.dead ? [0, 0, false] : place('p' + p.id, p.x, 2.3, p.z, p.down ? '#ff4a3a' : hex(p.R.color), p.down ? `${p.name} 쓰러짐` : p.name);
    p.tag.style.display = on ? '' : 'none';
    if (on) {
      p.tag.style.left = sx + 'px'; p.tag.style.top = sy + 'px';
      setText(p.tagSub, p.down ? `살려줘 ${Math.ceil(p.bleed)}` : '');
      p.tagSub.className = p.down ? 'rv' : '';
      p.tagHbI.style.width = Math.max(0, p.hp / p.maxHp) * 100 + '%';
    }
  }
  const goal = goalPoint();
  if (goal && me) {
    const lbl = game.phase === 'move' ? '다음 구역' : '헬기장';
    const d = Math.hypot(goal.x - me.x, goal.z - me.z);
    if (d > 6) place('goal', goal.x, 1, goal.z, '#ffd250', `${lbl} ${Math.round(d)}m`);
  }
  for (const [k, a] of arrows) a.style.display = used.has(k) ? '' : 'none';
}

// ---------- 카메라 ----------
const camPos = new THREE.Vector3(0, 30, 30);
const TITLE_C = new THREE.Vector3(64, 0, -62);
let spectate = null;
function updateCamera(dt, t) {
  if (game.state === 'title' || !me) {
    const a = 0.6 + Math.sin(t * 0.03) * 0.5;
    camera.position.set(TITLE_C.x + Math.sin(a) * 25, 10.5, TITLE_C.z + Math.cos(a) * 25);
    camera.lookAt(TITLE_C.x - 3, 2.5, TITLE_C.z - 4);
    return;
  }
  if (game.state === 'room') {
    camera.position.set(0, 2.5, 10.8);
    camera.lookAt(0, 0.35, 3);
    return;
  }
  let focus = me;
  if (me.dead) {
    if (!spectate || !spectate.standing || !game.players.has(spectate.id)) spectate = standingPlayers()[0] || null;
    if (spectate) focus = spectate;
  }
  const ahead = focus.down || focus.dead ? 0 : 2.4;
  const tx = focus.x + Math.sin(focus.aim) * ahead, tz = focus.z + Math.cos(focus.aim) * ahead;
  const k = Math.min(1, dt * 5);
  camLook.x += (tx - camLook.x) * k;
  camLook.z += (tz - camLook.z) * k;
  camPos.set(camLook.x + CAM_OFF.x, CAM_OFF.y, camLook.z + CAM_OFF.z);
  const s = fx.shake * fx.shake * 0.5;
  camera.position.set(camPos.x + (Math.random() - 0.5) * s, camPos.y + (Math.random() - 0.5) * s, camPos.z + (Math.random() - 0.5) * s);
  camera.lookAt(camLook.x, 0.5, camLook.z);
}

// ---------- 번개 ----------
let lightningT = 12 + Math.random() * 15, lightningSeq = [];
const hemiBase = world.hemi.intensity, moonBase = world.moon.intensity;
function updateLightning(dt) {
  lightningT -= dt;
  if (lightningT <= 0) {
    lightningT = 22 + Math.random() * 30;
    lightningSeq = [0, 0.09, 0.2, 0.32];
    sound.thunder(0.6 + Math.random() * 1.6);
  }
  let k = 0;
  if (lightningSeq.length) {
    lightningSeq = lightningSeq.map((v) => v - dt);
    k = lightningSeq.some((v) => v <= 0 && v > -0.07) ? 1 : 0;
    if (!lightningSeq.some((v) => v > -0.07)) lightningSeq = [];
  }
  world.hemi.intensity = hemiBase + k * 2.4;
  world.moon.intensity = moonBase + k * 3;
}

// ---------- 화질 자동 조절 ----------
let fpsAcc = 0, fpsN = 0, fpsT = 0, lowStreak = 0, highStreak = 0;
function autoQuality(dt) {
  if (game.state !== 'play') return;
  fpsAcc += dt; fpsN++; fpsT += dt;
  if (fpsT < 1) return;
  const fps = fpsN / fpsAcc;
  fpsAcc = 0; fpsN = 0; fpsT = 0;
  if (fps < 40) { lowStreak++; highStreak = 0; } else if (fps > 57) { highStreak++; lowStreak = 0; } else { lowStreak = 0; highStreak = 0; }
  let np = pixelRatio;
  if (lowStreak >= 3 && pixelRatio > 0.75) { np = Math.max(0.75, pixelRatio - 0.25); lowStreak = 0; }
  if (highStreak >= 6 && pixelRatio < Q.pr) { np = Math.min(Q.pr, pixelRatio + 0.25); highStreak = 0; }
  if (np !== pixelRatio) { pixelRatio = np; renderer.setPixelRatio(np); fx.setSize(innerWidth, innerHeight); }
}

// ---------- 끝 화면 ----------
function showOver(win, msg) {
  game.over = !win; game.win = win;
  laser.visible = false;
  setTimeout(() => {
    if (!(game.over || game.win)) return;
    $('over').classList.remove('hidden');
    $('overT').textContent = win ? '탈출 성공' : '전멸';
    $('overT').style.color = win ? 'var(--ok)' : 'var(--danger)';
    $('overSub').textContent = win ? '헬기가 떠올랐어. 모두 살아서 나왔다' : `STAGE ${msg.stage + 1} · ${ZONES[msg.stage].name} · WAVE ${msg.wave + 1}`;
    const tb = $('overTable');
    tb.replaceChildren();
    const head = document.createElement('tr');
    for (const h of ['이름', '역할', '처치', '부활', '피해량', '쓰러짐']) { const th = document.createElement('th'); th.textContent = h; head.append(th); }
    tb.append(head);
    for (const [name, role, kills, revives, dmg, downs] of msg.stats || []) {
      const tr = document.createElement('tr');
      for (const v of [name, ROLES[role]?.name || '', kills, revives, dmg, downs]) { const td = document.createElement('td'); td.textContent = String(v); tr.append(td); }
      tr.firstChild.style.color = hex(ROLES[role]?.color || 0xffffff);
      tb.append(tr);
    }
    $('btnRetry').classList.toggle('hidden', !game.isHost || win || msg.stage === 0);
    $('btnRestart').classList.toggle('hidden', !game.isHost);
    $('btnRestart').textContent = win ? '다시 하기' : '처음부터';
    $('overWait').textContent = game.isHost ? '' : '방장이 다시 시작하면 바로 이어져';
    (game.isHost ? (win || msg.stage === 0 ? $('btnRestart') : $('btnRetry')) : $('btnOverQuit')).focus();
  }, win ? 2600 : 1600);
  if (win) { banner('탈출 성공', '', 2.4); sound.heliLevel(0.5); }
  else banner('전멸', '', 1.6);
}

// ---------- 버튼 ----------
$('btnHost').onclick = () => openRoom('host');
$('btnJoin').onclick = () => openRoom('join');
$('btnSolo').onclick = () => openRoom('solo');
$('btnLeave').onclick = () => leaveGame();
$('btnStart').onclick = () => startGame(0);
$('btnResume').onclick = () => toggleMenu(false);
$('btnQuit').onclick = () => leaveGame();
$('btnRetry').onclick = () => retry(game.stage);
$('btnRestart').onclick = () => retry(0);
$('btnOverQuit').onclick = () => leaveGame();
$('btnDisc').onclick = () => { game.left = false; leaveGame(); };
$('name').value = localStorage.getItem('ny-name') || '';
for (const b of document.querySelectorAll('.q button')) {
  b.classList.toggle('on', b.dataset.q === qName);
  b.onclick = () => {
    localStorage.setItem('ny-quality', b.dataset.q);
    if (game.state === 'title') location.reload();
    else {
      for (const o of document.querySelectorAll('.q button')) o.classList.toggle('on', o.dataset.q === b.dataset.q);
      const nq = QUALITY[b.dataset.q];
      pixelRatio = nq.pr; renderer.setPixelRatio(pixelRatio); fx.setSize(innerWidth, innerHeight);
      toast('해상도 바꿈. 그림자, 효과는 다음에 들어올 때 적용돼');
    }
  };
}
buildCards();

// 연결 확인: 창이 뒤로 가도 돌아가게 setInterval 사용
setInterval(() => {
  if (!game.net || game.quit || game.state === 'title') return;
  const now = performance.now();
  if (game.isHost) {
    if (game.state === 'room') game.net.broadcast({ t: 'ping' });
    for (const p of players()) {
      if (p === me) continue;
      if (!p.lastSeen) p.lastSeen = now;
      if (now - p.lastSeen > 12000) { game.net.kick(p.id); removePlayer(p.id, '연결 끊김'); }
    }
  } else {
    if (game.state === 'room') game.net.send({ t: 'ping' });
    if (!game.lastMsg) game.lastMsg = now;
    if (now - game.lastMsg > 9000) showDisc();
  }
}, 1500);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  fx.setSize(innerWidth, innerHeight);
});

// ---------- 메인 루프 ----------
const clock = new THREE.Clock();
let elapsed = 0, frames = 0;
const foci = [];
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, clock.getDelta());
  elapsed += dt;
  updateLightning(dt);

  const play = game.state === 'play';
  const simDt = game.paused ? 0 : dt;
  if (play && !game.paused) {
    updateLocal(dt);
    const renderT = performance.now() - 110;
    for (const p of game.players.values()) {
      if (p === me) continue;
      const prevX = p.x, prevZ = p.z;
      const a = sampleBuf(p, game.isHost ? performance.now() - 70 : renderT);
      if (a !== undefined) p.aim = a;
      p.vx = (p.x - prevX) / dt; p.vz = (p.z - prevZ) / dt;
      p.moving = p.netMoving || 0;
    }
    if (game.isHost) hostUpdate(dt);
    else for (const e of game.enemies.values()) {
      if (e.dying) continue;
      if (e.rise > 0) e.rise = Math.max(0.01, e.rise - dt);
      const a = sampleBuf(e, renderT);
      if (a !== undefined) e.rot = a;
    }
    for (const pr of game.projs.values()) {
      if (!game.isHost) { pr.x += pr.vx * dt; pr.z += pr.vz * dt; pr.life -= dt; if (pr.life < -1) { endProj(pr.id, pr.x, pr.z); continue; } }
      pr.sprite.position.set(pr.x, 1.1, pr.z);
      if (Math.random() < 0.5) fx.burst(pr.x, 1.1, pr.z, 1, { speed: 0.5, color: [1, 3, 0.4], life: 0.25 });
    }
    for (const [id, e] of game.enemies) {
      if (e.dying) { e.dying += dt; if (e.dying > 3.2) { e.dispose(); game.enemies.delete(id); } }
    }
    // 좀비 소리
    game.groanT -= dt;
    if (game.groanT <= 0) {
      game.groanT = 1.5 + Math.random() * 2.5;
      const list = enemyList();
      if (list.length) { const e = list[Math.floor(Math.random() * list.length)]; sound.groan(e.x, e.z); }
    }
    // 포탑 모습
    for (const t of game.turrets.values()) {
      t.head.rotation.y = t.rot;
      if (!game.isHost) {
        const tg = t.tgt ? game.enemies.get(t.tgt) : null;
        if (tg) t.rot = lerpAngle(t.rot, Math.atan2(tg.x - t.x, tg.z - t.z), Math.min(1, dt * 12));
      }
      t.vcd -= dt;
      if (t.tgt && t.vcd <= 0) {
        t.vcd = 1 / 6.5;
        const tg = game.enemies.get(t.tgt);
        if (tg && !tg.dying) {
          const mx = t.x + Math.sin(t.rot) * 0.8, mz = t.z + Math.cos(t.rot) * 0.8;
          fx.tracer(mx, mz, tg.x, tg.z, 1.07, new THREE.Color(4, 3, 1));
          fx.muzzle(mx, 1.07, mz, false);
          sound.gun('turret', t.x, t.z);
          if (Math.random() < 0.3) fx.burst(tg.x, 1.1, tg.z, 3, { speed: 3, color: [1.3, 0.05, 0.03] });
        }
      }
    }
    for (const f of game.fields.values()) {
      f.inner.material.opacity = 0.18 + Math.sin(elapsed * 4) * 0.08;
      f.g.rotation.y += dt * 0.3;
      if (Math.random() < dt * 8) fx.burst(f.x + (Math.random() - 0.5) * FIELD_R * 1.4, 0.1, f.z + (Math.random() - 0.5) * FIELD_R * 1.4, 1, { speed: 1.2, color: [0.5, 4, 1.5], life: 0.6 });
    }
    for (const k of game.pickups.values()) { k.g.rotation.y += dt * 1.6; k.g.position.y = 0.4 + Math.sin(elapsed * 3 + k.id) * 0.06; }
    // 헬기 소리
    if (game.heliOn) sound.heliLevel(Math.max(0.05, 0.5 - Math.hypot(world.heli.x - me.x, world.heli.z - me.z) / 140));
    damageFlash = Math.max(0, damageFlash - dt * 1.6);
    fx.final.uniforms.uDamage.value = Math.max(damageFlash, me.standing && me.hp / me.maxHp < 0.3 ? 0.35 + Math.sin(elapsed * 5) * 0.1 : 0);
    fx.final.uniforms.uDown.value += ((me.down || me.dead ? 1 : 0) - fx.final.uniforms.uDown.value) * Math.min(1, dt * 3);
    sound.listener.x = me.x; sound.listener.z = me.z;
    updateHud(dt);
    autoQuality(dt);
  } else if (play) {
    updateHud(0);
  }

  // 대기실: 캐릭터 줄 세우기
  if (game.state === 'room') {
    const lineup = players().sort((a, b) => a.slot - b.slot);
    lineup.forEach((p, i) => { p.x = (i - (lineup.length - 1) / 2) * 1.9; p.z = 3; p.aim = 0; p.vx = p.vz = 0; });
  }
  for (const p of game.players.values()) p.updateVisual(simDt, elapsed, game.state === 'room');
  for (const e of game.enemies.values()) e.updateVisual(simDt);
  updateWaves(simDt); updateFlashes(simDt); updateSplats(simDt); updateTeles(simDt); updateDrones(simDt); updateRails(simDt);
  updateCamera(dt, elapsed);
  foci.length = 0;
  if (play) for (const p of game.players.values()) if (!p.dead) foci.push(p);
  const focus = play ? (me.dead && spectate ? spectate : me) : game.state === 'room' ? { x: 0, z: 4 } : camLook;
  world.update(elapsed, simDt, focus, foci);
  fx.update(simDt, play ? camLook : camera.position);
  if (play) updateTags();
  fx.render();
  frames++;
}

// ---------- 시작 화면 ----------
if (typeof RTCPeerConnection === 'undefined') {
  $('titleMsg').textContent = '이 브라우저는 친구 연결을 지원하지 않아. 혼자 하기만 돼';
}
$('loading').classList.add('hidden');
$('title').classList.remove('hidden');
$('credit').classList.remove('hidden');
camLook.copy(TITLE_C);
// 테스트용
if (params.get('auto') === 'solo') setTimeout(() => openRoom('solo'), 200);
if (params.get('auto') === 'host') setTimeout(() => openRoom('host'), 200);
if (params.get('join')) { $('code').value = params.get('join'); setTimeout(() => openRoom('join'), 200); }
window.__game = {
  game, keys, pressed, camera, scene, renderer, world, fx,
  get me() { return me; }, get frames() { return frames; },
  startGame, retry, placePlayer, enemyList, skillFx, onEvent, pickRole, toggleMenu, spawnEnemy, damageEnemy, hurtPlayer, handleSkill, useQ, useE, leaveGame,
};
requestAnimationFrame(frame);
