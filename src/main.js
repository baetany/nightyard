import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { buildWorld, updateFlowField, flowDir, resolveCircle, segmentVsBoxes, MAP_HALF } from './world.js';
import { FX, makeBeam } from './fx.js';
import { Sound } from './audio.js';
import { Net, randomCode } from './net.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------- 화질 ----------
const QUALITY = {
  high: { pr: Math.min(devicePixelRatio || 1, 2), shadow: 2048, allShadows: true, msaa: 4, bloom: true, rain: 5500 },
  mid: { pr: Math.min(devicePixelRatio || 1, 1.5), shadow: 1024, allShadows: false, msaa: 4, bloom: true, rain: 4500 },
  low: { pr: 1, shadow: 512, allShadows: false, msaa: 0, bloom: false, rain: 2500 },
};
const qName = params.get('q') || localStorage.getItem('ny-quality') || 'high';
const Q = QUALITY[qName] || QUALITY.high;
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
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.5, 140);
const CAM_OFF = new THREE.Vector3(0, 17.5, 10.5).multiplyScalar(Number(params.get('zoom') || 1));

// ---------- 상수 ----------
const WEAPONS = {
  pistol: { name: '권총', dmg: 34, rate: 4.5, mag: 12, reserve: Infinity, spread: 0.025, pellets: 1, reload: 1.1, range: 30, shake: 0.12 },
  rifle: { name: '돌격소총', dmg: 21, rate: 10, mag: 30, reserve: 180, spread: 0.055, pellets: 1, reload: 1.7, range: 34, shake: 0.1 },
  shotgun: { name: '샷건', dmg: 15, rate: 1.3, mag: 6, reserve: 42, spread: 0.2, pellets: 9, reload: 2.1, range: 17, shake: 0.45 },
};
const WEAPON_KEYS = ['pistol', 'rifle', 'shotgun'];
const ENEMY = {
  runner: { hp: 55, speed: 4.4, dmg: 9, reach: 1.25, cd: 0.9, scale: 1.0, r: 0.42, eye: 0xff2a14, anim: 'run', ts: 1.05 },
  brute: { hp: 260, speed: 2.4, dmg: 26, reach: 1.7, cd: 1.5, scale: 1.45, r: 0.66, eye: 0xff7a00, anim: 'walk', ts: 1.1 },
  spitter: { hp: 70, speed: 3.1, dmg: 13, reach: 1.25, cd: 1.1, scale: 0.92, r: 0.4, eye: 0xb04bff, anim: 'run', ts: 0.85 },
};
const TYPE_IDX = ['runner', 'brute', 'spitter'];
const SLOT_COLORS = [0x58c4ff, 0xffb547, 0x7dff8c, 0xff6fae];
const PLAYER_R = 0.4;
const SPEED = 5.4;

// ---------- 불러오기 ----------
const loadBar = $('loadBar');
let loaded = 0;
const TOTAL = 7;
const tick = () => { loaded++; loadBar.style.width = (loaded / TOTAL) * 100 + '%'; };
const gltf = new GLTFLoader();
const texL = new THREE.TextureLoader();
const loadTex = (u, srgb) => texL.loadAsync(u).then((t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; tick(); return t; });

const [soldierG, xbotG, envTex, brickD, brickB, brickR, waterN] = await Promise.all([
  gltf.loadAsync('./assets/Soldier.glb').then((g) => { tick(); return g; }),
  gltf.loadAsync('./assets/Xbot.glb').then((g) => { tick(); return g; }),
  new RGBELoader().loadAsync('./assets/moonless_golf_1k.hdr').then((t) => { tick(); return t; }),
  loadTex('./assets/brick_diffuse.jpg', true),
  loadTex('./assets/brick_bump.jpg'),
  loadTex('./assets/brick_roughness.jpg'),
  loadTex('./assets/Water_1_M_Normal.jpg'),
]);

const pmrem = new THREE.PMREMGenerator(renderer);
envTex.mapping = THREE.EquirectangularReflectionMapping;
scene.environment = pmrem.fromEquirectangular(envTex).texture;
scene.environmentIntensity = 0.9;
envTex.dispose();

const world = buildWorld(scene, { brick: { diffuse: brickD, bump: brickB, rough: brickR }, waterNormal: waterN }, Q);
const fx = new FX(renderer, scene, camera, Q);
const sound = new Sound();

// 손전등 4개 미리 만들기 (빛 개수가 바뀌면 셰이더를 다시 만들어서 끊김)
const flashlights = SLOT_COLORS.map(() => {
  const s = new THREE.SpotLight(0xeaf2ff, 0, 30, 0.46, 0.55, 1.0);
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

// ---------- 캐릭터 준비 ----------
const soldierClips = Object.fromEntries(soldierG.animations.map((a) => [a.name, a]));
const xbotClips = Object.fromEntries(xbotG.animations.map((a) => [a.name, a]));

function makeGun() {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.35, metalness: 0.85 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x2a2620, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.42), metal); body.position.z = 0.1; g.add(body);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8), metal);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.02, 0.45); g.add(barrel);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.07), grip); mag.position.set(0, -0.11, 0.14); mag.rotation.x = 0.25; g.add(mag);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.2), grip); stock.position.set(0, -0.02, -0.18); g.add(stock);
  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.08), metal); sight.position.set(0, 0.075, 0.08); g.add(sight);
  return g;
}

function ringMesh(inner, outer, color, opacity) {
  const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 64, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.03;
  m.renderOrder = 2;
  return m;
}

// ---------- 플레이어 ----------
class Player {
  constructor(id, slot, name, isLocal) {
    this.id = id; this.slot = slot; this.name = name; this.isLocal = isLocal;
    this.x = slot % 2 ? 1.5 : -1.5; this.z = slot < 2 ? 1 : 3;
    this.aim = Math.PI; this.aimTarget = Math.PI;
    this.hp = 100; this.down = false; this.rev = 0; this.kills = 0;
    this.weapon = 'rifle';
    this.ammo = {};
    this.refill();
    this.fireCD = 0; this.reloadT = 0; this.dashT = 0; this.dashCD = 0;
    this.moving = 0; this.vx = 0; this.vz = 0;
    this.buf = [];

    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(soldierG.scene);
    this.model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {
      idle: this.mixer.clipAction(soldierClips.Idle),
      run: this.mixer.clipAction(soldierClips.Run),
      walk: this.mixer.clipAction(soldierClips.Walk),
    };
    for (const a of Object.values(this.actions)) { a.play(); a.setEffectiveWeight(0); }
    this.actions.idle.setEffectiveWeight(1);
    this.bones = {};
    this.model.traverse((o) => { if (o.isBone) this.bones[o.name] = o; });

    this.gun = makeGun();
    this.root.add(this.gun);

    const col = SLOT_COLORS[slot];
    this.ring = ringMesh(0.5, 0.6, col, 0.75);
    this.root.add(this.ring);
    this.reviveRing = ringMesh(0.85, 0.98, 0xffffff, 0.9);
    this.reviveRing.visible = false;
    this.root.add(this.reviveRing);

    this.light = flashlights[slot];
    this.light.intensity = 85;
    if (isLocal && !this.light.castShadow) this.light.castShadow = true;
    this.beam = makeBeam();
    scene.add(this.beam);
    scene.add(this.root);

    this.tag = document.createElement('div');
    this.tag.textContent = name;
    this.tag.style.color = '#' + col.toString(16).padStart(6, '0');
    if (!isLocal) $('tags').appendChild(this.tag);
  }

  refill() {
    for (const k of WEAPON_KEYS) this.ammo[k] = { mag: WEAPONS[k].mag, res: WEAPONS[k].reserve };
  }

  dispose() {
    scene.remove(this.root); scene.remove(this.beam);
    this.light.intensity = 0;
    this.tag.remove();
  }

  setAnim(dt) {
    const speed = this.down ? 0 : this.moving;
    const w = this.animW || (this.animW = { idle: 1, run: 0, walk: 0 });
    const target = speed > 3 ? 'run' : speed > 0.4 ? 'walk' : 'idle';
    for (const k of ['idle', 'run', 'walk']) {
      w[k] += ((k === target ? 1 : 0) - w[k]) * Math.min(1, dt * 10);
      this.actions[k].setEffectiveWeight(w[k]);
    }
    // 뒤로 걸을 때는 애니메이션 거꾸로
    const back = this.vx * Math.sin(this.aim) + this.vz * Math.cos(this.aim) < -0.5 ? -1 : 1;
    this.actions.run.timeScale = back;
    this.actions.walk.timeScale = back * 1.2;
    this.mixer.update(dt);
    this.poseArms();
  }

  // 총 드는 자세로 팔 덮어쓰기
  poseArms() {
    const b = this.bones;
    if (this.down) return;
    const spine = b.mixamorigSpine2;
    if (spine) spine.rotation.y += 0.25;
    const ra = b.mixamorigRightArm, rf = b.mixamorigRightForeArm, la = b.mixamorigLeftArm, lf = b.mixamorigLeftForeArm;
    if (ra) ra.rotation.set(0.9, -0.2, 0.25);
    if (rf) rf.rotation.set(0.15, 0, 0.9);
    if (la) la.rotation.set(1.1, 0.5, -0.2);
    if (lf) lf.rotation.set(0.2, 0, -1.25);
  }

  updateVisual(dt, t) {
    this.root.position.set(this.x, 0, this.z);
    let rot = this.aim;
    this.root.rotation.set(0, rot, 0);
    if (this.down) {
      this.model.rotation.x += (-Math.PI / 2 * 0.92 - this.model.rotation.x) * Math.min(1, dt * 6);
      this.model.position.y = 0.25;
    } else {
      this.model.rotation.x *= 0.8;
      this.model.position.y = 0;
    }
    this.setAnim(dt);
    // 총 위치 (몸 기준 고정, 오른쪽 어깨 앞)
    this.gun.position.set(-0.17, 1.28, 0.42 - this.kick * 0.08);
    this.gun.rotation.set(this.kick * 0.15, 0, 0);
    this.gun.visible = !this.down;
    this.kick = Math.max(0, (this.kick || 0) - dt * 10);

    const dx = Math.sin(this.aim), dz = Math.cos(this.aim);
    const lx = this.x + dx * 0.75 - dz * 0.12, lz = this.z + dz * 0.75 + dx * 0.12;
    this.light.position.set(lx, 1.6, lz);
    this.light.target.position.set(this.x + dx * 12, 0, this.z + dz * 12);
    this.light.target.updateMatrixWorld();
    const flick = this.down ? (Math.sin(t * 20) > 0.3 ? 0.15 : 0.4) : 1;
    this.light.intensity = 85 * flick;
    this.beam.position.set(lx, 1.5, lz);
    this.beam.lookAt(this.x + dx * 12, 0.2, this.z + dz * 12);
    this.beam.material.uniforms.uStrength.value = 0.15 * flick;

    this.ring.material.color.setHex(this.down ? 0xff3322 : SLOT_COLORS[this.slot]);
    this.ring.material.opacity = this.down ? 0.5 + Math.sin(t * 8) * 0.3 : 0.7;
    this.reviveRing.visible = this.down && this.rev > 0.01;
    if (this.reviveRing.visible) this.reviveRing.geometry.setDrawRange(0, Math.floor(this.rev * 64) * 6);
  }

  muzzle() {
    const dx = Math.sin(this.aim), dz = Math.cos(this.aim);
    return { x: this.x + dx * 0.95 - dz * 0.17, z: this.z + dz * 0.95 + dx * 0.17 };
  }
}

// ---------- 적 ----------
class Enemy {
  constructor(id, type, x, z) {
    this.id = id; this.type = type;
    const T = ENEMY[type];
    this.T = T;
    this.x = x; this.z = z; this.rot = 0;
    this.hp = T.hp * waveHpScale(); this.maxHp = this.hp;
    this.atkCD = 0.6; this.spitCD = 1.5 + Math.random(); this.stun = 0;
    this.dying = 0; this.flash = 0; this.buf = []; this.lunge = 0;

    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(xbotG.scene);
    this.model.scale.setScalar(T.scale);
    this.mats = [];
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.frustumCulled = false;
      const joint = /Joint/i.test(o.material.name);
      const m = new THREE.MeshStandardMaterial(joint
        ? { color: 0x0a0a0a, emissive: T.eye, emissiveIntensity: 1.6, roughness: 0.4, metalness: 0.5 }
        : { color: type === 'brute' ? 0x24221f : 0x1a1d22, roughness: 0.32, metalness: 0.85, emissive: 0xffffff, emissiveIntensity: 0 });
      m.userData.joint = joint;
      o.material = m;
      this.mats.push(m);
    });
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    const a = this.mixer.clipAction(xbotClips[T.anim]);
    a.timeScale = T.ts * (0.9 + Math.random() * 0.2);
    a.time = Math.random() * 2;
    a.play();
    // 눈
    let head = null;
    this.model.traverse((o) => { if (o.isBone && o.name === 'mixamorigHead') head = o; });
    const eye = new THREE.Sprite(new THREE.SpriteMaterial({ map: fx.glow, color: new THREE.Color(T.eye).multiplyScalar(4), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    eye.scale.setScalar(0.45);
    this.eye = eye;
    this.head = head;
    scene.add(eye);
    scene.add(this.root);
  }

  dispose() { scene.remove(this.root); scene.remove(this.eye); }

  updateVisual(dt) {
    this.root.position.set(this.x + Math.sin(this.rot) * this.lunge, 0, this.z + Math.cos(this.rot) * this.lunge);
    this.root.rotation.y = this.rot;
    this.lunge = Math.max(0, this.lunge - dt * 3);
    if (this.dying > 0) {
      this.dying += dt;
      const k = Math.min(1, this.dying * 2.4);
      this.model.rotation.x = -k * k * Math.PI / 2 * 0.95;
      this.model.position.y = -Math.max(0, this.dying - 1.6) * 0.6;
      for (const m of this.mats) if (m.userData.joint) m.emissiveIntensity = Math.max(0, 1.6 - this.dying * 2);
      this.eye.visible = false;
    } else {
      this.mixer.update(dt);
    }
    this.flash = Math.max(0, this.flash - dt * 6);
    for (const m of this.mats) if (!m.userData.joint) m.emissiveIntensity = this.flash * 0.6;
    if (this.head && this.eye.visible) {
      this.head.getWorldPosition(this.eye.position);
      this.eye.position.y += 0.06 * this.T.scale;
      this.eye.position.x += Math.sin(this.rot) * 0.1 * this.T.scale;
      this.eye.position.z += Math.cos(this.rot) * 0.1 * this.T.scale;
    }
  }

  die(byX, byZ) {
    if (this.dying) return;
    this.dying = 0.001;
    fx.burst(this.x, 1.0 * this.T.scale, this.z, this.type === 'brute' ? 60 : 32, { speed: 6, color: [6, 3.2, 1.2] });
    fx.burst(this.x, 1.2, this.z, 10, { speed: 3, color: new THREE.Color(this.T.eye).toArray().map((v) => v * 5) });
    fx.muzzle(this.x, 1, this.z, true);
    sound.enemyDie(this.x, this.z, this.type === 'brute');
  }
}

function waveHpScale() { return 1 + (game.wave - 1) * 0.09; }

// ---------- 게임 상태 ----------
const game = {
  mode: 'lobby', // lobby | play
  isHost: false, solo: false, net: null, myId: 'host',
  players: new Map(), enemies: new Map(), projs: new Map(),
  wave: 0, phase: 'wait', timer: 3, queue: [], spawnT: 0, nextEnemyId: 1, nextProjId: 1,
  flowT: 0, snapT: 0, sendT: 0, over: false,
};
let me = null;

// ---------- 입력 ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (game.mode !== 'play' || !me) return;
  if (e.code === 'KeyR') startReload(me);
  if (e.code === 'Digit1') switchWeapon('pistol');
  if (e.code === 'Digit2') switchWeapon('rifle');
  if (e.code === 'Digit3') switchWeapon('shotgun');
  if (e.code === 'KeyQ') switchWeapon(WEAPON_KEYS[(WEAPON_KEYS.indexOf(me.weapon) + 1) % 3]);
  if (e.code === 'Enter' && game.over && game.isHost) restartGame();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
// 마우스나 터치패드도 쓸 수 있게 (선택)
const mouse = { x: 0, y: 0, active: 0, down: false };
addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; if (game.mode === 'play') mouse.active = 2.5; });
renderer.domElement.addEventListener('pointerdown', () => { mouse.down = true; mouse.active = 2.5; });
addEventListener('pointerup', () => { mouse.down = false; });

function switchWeapon(w) {
  if (!me || me.weapon === w || me.down) return;
  me.weapon = w; me.reloadT = 0; me.fireCD = 0.25;
  sound.click();
}

function startReload(p) {
  const W = WEAPONS[p.weapon], a = p.ammo[p.weapon];
  if (p.reloadT > 0 || a.mag >= W.mag || a.res <= 0) return;
  p.reloadT = W.reload;
  if (p.isLocal) sound.reload();
}

// ---------- 총 쏘기 ----------
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.2);

function enemyList() { return [...game.enemies.values()].filter((e) => !e.dying); }

function castShot(x0, z0, ang, range) {
  const dx = Math.sin(ang), dz = Math.cos(ang);
  const tWall = segmentVsBoxes(x0, z0, x0 + dx * range, z0 + dz * range, world.colliders) * range;
  let best = tWall, hit = null;
  for (const e of enemyList()) {
    const ox = e.x - x0, oz = e.z - z0;
    const proj = ox * dx + oz * dz;
    if (proj < 0 || proj > best) continue;
    const perp2 = ox * ox + oz * oz - proj * proj;
    const r = e.T.r + 0.08;
    if (perp2 > r * r) continue;
    const t = proj - Math.sqrt(r * r - perp2);
    if (t < best) { best = Math.max(0, t); hit = e; }
  }
  return { t: best, hit, x: x0 + dx * best, z: z0 + dz * best, wall: !hit && tWall < range };
}

function fire(p) {
  const W = WEAPONS[p.weapon], a = p.ammo[p.weapon];
  if (a.mag <= 0) {
    if (a.res > 0) startReload(p); else { sound.click(); p.fireCD = 0.3; }
    return;
  }
  a.mag--;
  p.fireCD = 1 / W.rate;
  const m = p.muzzle();
  const ends = [];
  const moveSpread = p.moving > 1 ? 1.35 : 1;
  for (let i = 0; i < W.pellets; i++) {
    const ang = p.aim + (Math.random() - 0.5) * 2 * W.spread * moveSpread;
    const r = castShot(p.x, p.z, ang, W.range);
    ends.push([+r.x.toFixed(2), +r.z.toFixed(2)]);
    fx.tracer(m.x, m.z, r.x, r.z);
    if (r.hit) {
      let dmg = W.dmg;
      if (p.weapon === 'shotgun') dmg *= Math.max(0.35, 1 - r.t / W.range);
      r.hit.flash = 1;
      fx.burst(r.x, 1.1, r.z, 6, { speed: 4, dirX: -Math.sin(ang), dirZ: -Math.cos(ang) });
      sound.hit(r.x, r.z);
      if (game.isHost) damageEnemy(r.hit, dmg, p.id);
      else game.net.send({ t: 'hit', e: r.hit.id, d: Math.round(dmg) });
    } else if (r.wall) {
      fx.burst(r.x, 1.1, r.z, 4, { speed: 3, dirX: -Math.sin(ang), dirZ: -Math.cos(ang), color: [3, 2.6, 2] });
    }
  }
  fx.muzzle(m.x, 1.32, m.z, p.weapon === 'shotgun');
  sound.gun(p.weapon, m.x, m.z);
  fx.addShake(W.shake);
  p.kick = 1;
  const msg = { t: 'shot', id: p.id, x: +m.x.toFixed(2), z: +m.z.toFixed(2), w: p.weapon, e: ends };
  if (game.isHost) game.net?.broadcast(msg);
  else game.net.send(msg);
  if (a.mag === 0 && a.res > 0) startReload(p);
}

function remoteShot(msg) {
  if (msg.id === game.myId) return;
  for (const [x, z] of msg.e) {
    fx.tracer(msg.x, msg.z, x, z);
    fx.burst(x, 1.1, z, 3, { speed: 3 });
  }
  fx.muzzle(msg.x, 1.32, msg.z, msg.w === 'shotgun');
  sound.gun(msg.w, msg.x, msg.z);
  const p = game.players.get(msg.id);
  if (p) p.kick = 1;
}

// ---------- 방장 전용: 적 진행 ----------
function damageEnemy(e, dmg, by) {
  if (e.dying) return;
  e.hp -= dmg;
  e.flash = 1;
  e.stun = 0.06;
  if (e.hp <= 0) {
    const p = game.players.get(by);
    if (p) p.kills++;
    e.die();
    game.net?.broadcast({ t: 'kill', e: e.id });
  }
}

function alivePlayers() { return [...game.players.values()].filter((p) => !p.down); }

function buildWave(n) {
  const count = Math.round((5 + n * 3) * (0.7 + 0.3 * game.players.size));
  const q = [];
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    let t = 'runner';
    if (n >= 3 && r < 0.13) t = 'brute';
    else if (n >= 2 && r < 0.33) t = 'spitter';
    q.push(t);
  }
  if (n % 5 === 0) for (let i = 0; i < Math.floor(n / 5) + game.players.size - 1; i++) q.push('brute');
  return q;
}

function hostUpdate(dt) {
  // 웨이브 진행
  if (!game.over) {
    if (game.phase === 'wait') {
      game.timer -= dt;
      if (game.timer <= 0) {
        game.wave++;
        game.phase = 'fight';
        game.queue = buildWave(game.wave);
        game.spawnT = 1;
        hostEvent({ t: 'wave', n: game.wave });
      }
    } else if (game.phase === 'fight') {
      game.spawnT -= dt;
      const alive = enemyList().length;
      if (game.queue.length && game.spawnT <= 0 && alive < 22) {
        const type = game.queue.shift();
        const sp = world.spawnPoints[Math.floor(Math.random() * 4)];
        const e = new Enemy(game.nextEnemyId++, type, sp[0] + (Math.random() - 0.5) * 3, sp[1] + (Math.random() - 0.5) * 3);
        game.enemies.set(e.id, e);
        game.spawnT = Math.max(0.25, 0.9 - game.wave * 0.04);
      }
      if (!game.queue.length && alive === 0) {
        game.phase = 'wait';
        game.timer = 8;
        for (const p of game.players.values()) {
          if (p.down) { p.down = false; p.hp = 40; } else p.hp = Math.min(100, p.hp + 35);
        }
        hostEvent({ t: 'clear', n: game.wave });
      }
    }
  }

  // 길찾기 갱신
  game.flowT -= dt;
  const targets = alivePlayers();
  if (game.flowT <= 0) {
    updateFlowField(world.grid, targets.length ? targets : [...game.players.values()]);
    game.flowT = 0.3;
  }

  const dir = { x: 0, z: 0 };
  const list = enemyList();
  for (const e of list) {
    const T = e.T;
    e.atkCD -= dt; e.spitCD -= dt; e.stun -= dt;
    // 가장 가까운 산 플레이어
    let tgt = null, td = 1e9;
    for (const p of targets) { const d = Math.hypot(p.x - e.x, p.z - e.z); if (d < td) { td = d; tgt = p; } }
    let vx = 0, vz = 0;
    const spd = T.speed * Math.min(1.3, 1 + game.wave * 0.02);
    if (tgt) {
      if (td < T.reach + PLAYER_R) {
        if (e.atkCD <= 0) {
          e.atkCD = T.cd;
          e.lunge = 0.35;
          hurtPlayer(tgt, T.dmg * (game.over ? 0 : 1));
          hostEvent({ t: 'atk', e: e.id });
        }
      } else if (e.type === 'spitter' && td < 13 && e.spitCD <= 0 && segmentVsBoxes(e.x, e.z, tgt.x, tgt.z, world.colliders) >= 1) {
        e.spitCD = 2.4 + Math.random();
        e.stun = 0.5;
        const lead = td / 11;
        const ax = tgt.x + tgt.vx * lead * 0.5 - e.x, az = tgt.z + tgt.vz * lead * 0.5 - e.z;
        const l = Math.hypot(ax, az) || 1;
        const pr = { id: game.nextProjId++, x: e.x + ax / l * 0.6, z: e.z + az / l * 0.6, vx: ax / l * 11, vz: az / l * 11, life: 2 };
        spawnProj(pr);
        hostEvent({ t: 'proj', id: pr.id, x: +pr.x.toFixed(2), z: +pr.z.toFixed(2), vx: +pr.vx.toFixed(2), vz: +pr.vz.toFixed(2) });
      } else if (e.stun <= 0) {
        if (td < 3 && segmentVsBoxes(e.x, e.z, tgt.x, tgt.z, world.colliders) >= 1) {
          vx = (tgt.x - e.x) / td; vz = (tgt.z - e.z) / td;
        } else if (flowDir(world.grid, e.x, e.z, dir)) { vx = dir.x; vz = dir.z; }
        else { vx = (tgt.x - e.x) / td; vz = (tgt.z - e.z) / td; }
      }
      if (td > 0.01) {
        const want = Math.atan2(tgt.x - e.x, tgt.z - e.z);
        const face = (vx || vz) && td > 3 ? Math.atan2(vx, vz) : want;
        e.rot = lerpAngle(e.rot, face, Math.min(1, dt * 8));
      }
    }
    // 서로 밀어내기
    for (const o of list) {
      if (o === e) continue;
      const dx = e.x - o.x, dz = e.z - o.z, d = Math.hypot(dx, dz), r = T.r + o.T.r;
      if (d < r && d > 1e-4) { const k = (r - d) / d * 0.5; e.x += dx * k; e.z += dz * k; }
    }
    e.x += vx * spd * dt; e.z += vz * spd * dt;
    resolveCircle(e, T.r, world.colliders);
  }

  // 독 발사체
  for (const pr of game.projs.values()) {
    pr.life -= dt;
    const nx = pr.x + pr.vx * dt, nz = pr.z + pr.vz * dt;
    let end = pr.life <= 0 || segmentVsBoxes(pr.x, pr.z, nx, nz, world.colliders) < 1;
    pr.x = nx; pr.z = nz;
    if (!end) for (const p of alivePlayers()) {
      if (Math.hypot(p.x - pr.x, p.z - pr.z) < PLAYER_R + 0.25) { hurtPlayer(p, ENEMY.spitter.dmg); end = true; break; }
    }
    if (end) { endProj(pr.id, pr.x, pr.z); hostEvent({ t: 'pend', id: pr.id, x: +pr.x.toFixed(2), z: +pr.z.toFixed(2) }); }
  }

  // 부활
  for (const p of game.players.values()) {
    if (!p.down) { p.rev = 0; continue; }
    const helper = alivePlayers().some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 2.1);
    p.rev = helper ? p.rev + dt / 3 : Math.max(0, p.rev - dt * 0.5);
    if (p.rev >= 1) { p.down = false; p.hp = 45; p.rev = 0; hostEvent({ t: 'revived', id: p.id }); }
  }

  // 전멸
  if (!game.over && game.players.size && alivePlayers().length === 0) {
    game.over = true;
    hostEvent({ t: 'over', wave: game.wave });
  }

  // 상태 보내기
  game.snapT -= dt;
  if (game.net && game.snapT <= 0) {
    game.snapT = 0.05;
    game.net.broadcast(snapshot());
  }
}

function hurtPlayer(p, dmg) {
  if (p.down || dmg <= 0) return;
  p.hp -= dmg;
  if (p.hp <= 0) { p.hp = 0; p.down = true; p.rev = 0; hostEvent({ t: 'downed', id: p.id }); }
  else hostEvent({ t: 'hurt', id: p.id });
}

function hostEvent(msg) {
  game.net?.broadcast(msg);
  onEvent(msg);
}

function snapshot() {
  return {
    t: 'snap', w: game.wave, ph: game.phase, tm: +game.timer.toFixed(1), q: game.queue.length, over: game.over,
    p: [...game.players.values()].map((p) => [p.id, p.slot, p.name, +p.x.toFixed(2), +p.z.toFixed(2), +p.aim.toFixed(2), Math.ceil(p.hp), p.down ? 1 : 0, +p.rev.toFixed(2), p.weapon, +p.moving.toFixed(1), p.kills]),
    e: enemyList().map((e) => [e.id, TYPE_IDX.indexOf(e.type), +e.x.toFixed(2), +e.z.toFixed(2), +e.rot.toFixed(2)]),
  };
}

// ---------- 발사체 (보이는 부분) ----------
function spawnProj(pr) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: fx.glow, color: new THREE.Color(3, 1, 6), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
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
  fx.burst(x, 1, z, 14, { speed: 3, color: [3, 1, 6] });
}

// ---------- 이벤트 처리 (모두 공통) ----------
function onEvent(msg) {
  switch (msg.t) {
    case 'wave':
      banner(`WAVE ${msg.n}`, msg.n === 1 ? '문 네 곳에서 몰려온다' : '더 많이 온다');
      sound.wave();
      break;
    case 'clear':
      banner('버텼다', '탄약 보충, 체력 회복. 잠깐 숨 돌려');
      if (me) me.refill();
      break;
    case 'kill': {
      const e = game.enemies.get(msg.e);
      if (e) e.die();
      break;
    }
    case 'atk': {
      const e = game.enemies.get(msg.e);
      if (e) e.lunge = 0.35;
      break;
    }
    case 'proj':
      if (!game.isHost) spawnProj({ ...msg });
      break;
    case 'pend':
      endProj(msg.id, msg.x, msg.z);
      break;
    case 'hurt':
    case 'downed':
      if (msg.id === game.myId) {
        sound.hurt();
        damageFlash = 1;
        fx.addShake(0.35);
        if (msg.t === 'downed') banner('쓰러졌다', '친구가 옆에 와서 살려줘야 해');
      } else if (msg.t === 'downed') {
        const p = game.players.get(msg.id);
        if (p) toast(`${p.name} 쓰러짐`);
      }
      break;
    case 'revived': {
      const p = game.players.get(msg.id);
      if (msg.id === game.myId) banner('다시 일어났다', '');
      else if (p) toast(`${p.name} 부활`);
      break;
    }
    case 'over':
      showOver(msg.wave);
      break;
    case 'restart':
      hideOver();
      if (me) { me.refill(); me.x = 0; me.z = 2; }
      break;
  }
}

// ---------- 손님: 방장에게서 받은 것 ----------
function clientMessage(msg) {
  if (msg.t === 'welcome') return;
  if (msg.t === 'shot') return remoteShot(msg);
  if (msg.t === 'snap') return applySnap(msg);
  if (msg.t === 'full') { alert('방이 꽉 찼어 (최대 4명)'); location.reload(); return; }
  onEvent(msg);
}

function applySnap(s) {
  const now = performance.now();
  game.wave = s.w; game.phase = s.ph; game.timer = s.tm; game.queueLeft = s.q;
  if (s.over && !game.over) game.over = true;
  if (!s.over && game.over) { game.over = false; hideOver(); }
  const seen = new Set();
  for (const [id, slot, name, x, z, aim, hp, down, rev, w, mv, kills] of s.p) {
    seen.add(id);
    let p = game.players.get(id);
    if (!p) { p = new Player(id, slot, name, id === game.myId); game.players.set(id, p); }
    p.hp = hp; p.down = !!down; p.rev = rev; p.kills = kills;
    if (id !== game.myId) {
      p.weapon = w; p.netMoving = mv;
      p.buf.push({ t: now, x, z, a: aim });
      if (p.buf.length > 12) p.buf.shift();
    }
  }
  for (const [id, p] of game.players) if (!seen.has(id)) { p.dispose(); game.players.delete(id); }
  const eseen = new Set();
  for (const [id, ti, x, z, rot] of s.e) {
    eseen.add(id);
    let e = game.enemies.get(id);
    if (!e) { e = new Enemy(id, TYPE_IDX[ti], x, z); e.rot = rot; game.enemies.set(id, e); }
    e.buf.push({ t: now, x, z, a: rot });
    if (e.buf.length > 12) e.buf.shift();
  }
  for (const e of game.enemies.values()) if (!eseen.has(e.id) && !e.dying) e.die();
}

function sampleBuf(o, t) {
  const b = o.buf;
  if (!b.length) return;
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
}

// ---------- 방장: 손님에게서 받은 것 ----------
function hostMessage(from, msg) {
  const p = game.players.get(from);
  if (msg.t === 'hello') {
    if (game.players.size >= 4) { game.net.sendTo(from, { t: 'full' }); game.net.kick(from); return; }
    const used = new Set([...game.players.values()].map((q) => q.slot));
    let slot = 0; while (used.has(slot)) slot++;
    const np = new Player(from, slot, String(msg.name || '손님').slice(0, 10), false);
    game.players.set(from, np);
    game.net.sendTo(from, { t: 'welcome', id: from, slot });
    toast(`${np.name} 들어옴`);
    game.net.broadcast({ t: 'joined', name: np.name }, from);
    return;
  }
  if (!p) return;
  if (msg.t === 'me') {
    p.buf.push({ t: performance.now(), x: msg.x, z: msg.z, a: msg.a });
    if (p.buf.length > 12) p.buf.shift();
    p.weapon = msg.w; p.netMoving = msg.mv;
  } else if (msg.t === 'shot') {
    msg.id = from;
    remoteShot(msg);
    game.net.broadcast(msg, from);
  } else if (msg.t === 'hit') {
    const e = game.enemies.get(msg.e);
    if (e) damageEnemy(e, Math.min(60, Number(msg.d) || 0), from);
  }
}

// ---------- 화면 글자 ----------
let bannerTimer = 0;
function banner(t, s) {
  $('bannerT').textContent = t; $('bannerS').textContent = s;
  $('banner').classList.add('show');
  bannerTimer = 2.6;
}
const toasts = [];
function toast(text) {
  toasts.push({ text, t: 4 });
  if (toasts.length > 4) toasts.shift();
}
let damageFlash = 0;

function showOver(wave) {
  game.over = true;
  $('over').classList.remove('hidden');
  $('overSub').textContent = `웨이브 ${wave}까지 버텼어`;
  const tb = $('overTable');
  tb.replaceChildren();
  for (const p of [...game.players.values()].sort((a, b) => b.kills - a.kills)) {
    const tr = document.createElement('tr');
    const a = document.createElement('td'); a.textContent = p.name; a.style.color = '#' + SLOT_COLORS[p.slot].toString(16).padStart(6, '0');
    const b = document.createElement('td'); b.textContent = `${p.kills} 처치`;
    tr.append(a, b); tb.append(tr);
  }
  $('btnRestart').classList.toggle('hidden', !game.isHost);
  $('overWait').textContent = game.isHost ? 'Enter 키로도 다시 시작할 수 있어' : '방장이 다시 시작하면 이어서 할 수 있어';
}
function hideOver() { $('over').classList.add('hidden'); }

function restartGame() {
  for (const e of game.enemies.values()) e.dispose();
  game.enemies.clear();
  for (const id of [...game.projs.keys()]) endProj(id, 0, -100);
  game.wave = 0; game.phase = 'wait'; game.timer = 4; game.queue = []; game.over = false;
  for (const p of game.players.values()) { p.hp = 100; p.down = false; p.rev = 0; p.kills = 0; }
  hostEvent({ t: 'restart' });
}
$('btnRestart').onclick = restartGame;

let hudT = 0;
function updateHud(dt) {
  hudT -= dt;
  bannerTimer -= dt;
  if (bannerTimer <= 0) $('banner').classList.remove('show');
  for (const t of toasts) t.t -= dt;
  while (toasts.length && toasts[0].t <= 0) toasts.shift();
  if (hudT > 0 || !me) return;
  hudT = 0.1;
  $('toast').textContent = toasts.map((t) => t.text).join('\n');
  $('toast').style.whiteSpace = 'pre';
  const fighting = game.phase === 'fight';
  $('waveN').textContent = game.wave ? 'WAVE' : '';
  $('waveBig').textContent = game.wave ? game.wave : '';
  if (fighting) {
    const left = (game.isHost ? game.queue.length : game.queueLeft || 0) + enemyList().length;
    $('waveSub').textContent = `남은 적 ${left}`;
  } else $('waveSub').textContent = game.over ? '' : `다음 웨이브까지 ${Math.max(0, Math.ceil(game.timer))}초`;
  $('room').innerHTML = '';
  if (game.net && game.net.code) {
    $('room').append('방 코드 ');
    const b = document.createElement('b'); b.textContent = game.net.code; $('room').append(b);
  } else $('room').textContent = '혼자 연습';
  const mates = $('mates');
  mates.replaceChildren();
  for (const p of [...game.players.values()].sort((a, b) => a.slot - b.slot)) {
    const d = document.createElement('div');
    d.className = 'mate' + (p.down ? ' down' : '');
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = '#' + SLOT_COLORS[p.slot].toString(16).padStart(6, '0');
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = p.name + (p === me ? ' (나)' : '') + (p.down ? '  쓰러짐' : '');
    const k = document.createElement('span'); k.className = 'k'; k.textContent = `${p.kills} 처치`;
    const hp = document.createElement('div'); hp.className = 'hp';
    const i = document.createElement('i'); i.style.width = p.hp + '%'; hp.append(i);
    d.append(dot, nm, k, hp);
    mates.append(d);
  }
  $('meName').textContent = me.name;
  $('meHp').textContent = Math.ceil(me.hp);
  $('hpBar').style.width = me.hp + '%';
  $('hpLag').style.width = me.hp + '%';
  $('dashBar').style.width = (1 - Math.max(0, me.dashCD) / 1.2) * 100 + '%';
  const W = WEAPONS[me.weapon], a = me.ammo[me.weapon];
  $('ammo').innerHTML = '';
  $('ammo').append(String(a.mag), ' ');
  const sm = document.createElement('small'); sm.textContent = '/ ' + (a.res === Infinity ? '∞' : a.res); $('ammo').append(sm);
  $('wn').textContent = me.reloadT > 0 ? '재장전 중' : W.name;
  $('rlBar').style.width = me.reloadT > 0 ? (1 - me.reloadT / W.reload) * 100 + '%' : '0';
  for (const s of document.querySelectorAll('.slots span')) s.classList.toggle('on', s.dataset.w === me.weapon);
  // 쓰러진 친구 근처 안내
  let hint = '';
  if (me.down) hint = '쓰러짐. 친구가 옆에 오면 살아나';
  else for (const p of game.players.values()) if (p !== me && p.down && Math.hypot(p.x - me.x, p.z - me.z) < 2.1) hint = `${p.name} 살리는 중... 가만히 있어`;
  $('hint').textContent = hint;
}

// ---------- 내 캐릭터 조작 ----------
const tmpV = new THREE.Vector3();
function updateLocal(dt) {
  const p = me;
  p.fireCD -= dt; p.dashCD -= dt;
  if (p.reloadT > 0) {
    p.reloadT -= dt;
    if (p.reloadT <= 0) {
      const W = WEAPONS[p.weapon], a = p.ammo[p.weapon];
      const take = Math.min(W.mag - a.mag, a.res);
      a.mag += take; if (a.res !== Infinity) a.res -= take;
    }
  }
  let mx = 0, mz = 0;
  if (!p.down && !game.over) {
    if (keys.has('KeyW')) mz -= 1;
    if (keys.has('KeyS')) mz += 1;
    if (keys.has('KeyA')) mx -= 1;
    if (keys.has('KeyD')) mx += 1;
  }
  const ml = Math.hypot(mx, mz);
  if (ml) { mx /= ml; mz /= ml; }
  // 조준
  let ax = 0, az = 0;
  if (keys.has('ArrowUp')) az -= 1;
  if (keys.has('ArrowDown')) az += 1;
  if (keys.has('ArrowLeft')) ax -= 1;
  if (keys.has('ArrowRight')) ax += 1;
  let firing = false;
  mouse.active -= dt;
  if (ax || az) {
    let a = Math.atan2(ax, az);
    a = aimAssist(p, a);
    p.aimTarget = a;
    firing = true;
  } else if (mouse.active > 0) {
    raycaster.setFromCamera(new THREE.Vector2((mouse.x / innerWidth) * 2 - 1, -(mouse.y / innerHeight) * 2 + 1), camera);
    if (raycaster.ray.intersectPlane(groundPlane, tmpV)) p.aimTarget = Math.atan2(tmpV.x - p.x, tmpV.z - p.z);
    firing = mouse.down;
  } else if (ml) {
    p.aimTarget = Math.atan2(mx, mz);
  }
  p.aim = lerpAngle(p.aim, p.aimTarget, Math.min(1, dt * 22));

  // 구르기
  if (keys.has('Space') && p.dashCD <= 0 && ml && !p.down) { p.dashT = 0.2; p.dashCD = 1.2; p.dashX = mx; p.dashZ = mz; }
  let spd = SPEED * (firing ? 0.82 : 1);
  let vx = mx * spd, vz = mz * spd;
  if (p.dashT > 0) { p.dashT -= dt; vx = p.dashX * 15; vz = p.dashZ * 15; }
  p.vx += (vx - p.vx) * Math.min(1, dt * 14);
  p.vz += (vz - p.vz) * Math.min(1, dt * 14);
  p.x += p.vx * dt; p.z += p.vz * dt;
  resolveCircle(p, PLAYER_R, world.colliders);
  const lim = MAP_HALF + 8;
  p.x = Math.max(-lim, Math.min(lim, p.x)); p.z = Math.max(-lim, Math.min(lim, p.z));
  p.moving = Math.hypot(p.vx, p.vz);

  if (firing && !p.down && !game.over && p.fireCD <= 0 && p.reloadT <= 0) fire(p);

  if (!game.isHost) {
    game.sendT -= dt;
    if (game.sendT <= 0) {
      game.sendT = 0.05;
      game.net.send({ t: 'me', x: +p.x.toFixed(2), z: +p.z.toFixed(2), a: +p.aim.toFixed(2), mv: +p.moving.toFixed(1), w: p.weapon });
    }
  }
}

// 방향키 근처 적에게 살짝 자동 조준
function aimAssist(p, a) {
  const range = WEAPONS[p.weapon].range;
  let best = null, bestScore = 0.3;
  for (const e of enemyList()) {
    const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz);
    if (d > range) continue;
    const ea = Math.atan2(dx, dz);
    const diff = Math.abs(angDiff(ea, a));
    const score = diff + d * 0.004;
    if (score < bestScore && segmentVsBoxes(p.x, p.z, e.x, e.z, world.colliders) >= 1) { bestScore = score; best = ea; }
  }
  return best === null ? a : best;
}

function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function lerpAngle(a, b, k) { return a + angDiff(b, a) * k; }

// ---------- 카메라 ----------
const camPos = new THREE.Vector3(0, 30, 30);
const camLook = new THREE.Vector3();
function updateCamera(dt, t) {
  if (game.mode === 'lobby' || !me) {
    const r = 26;
    camera.position.set(Math.sin(t * 0.05) * r + 4, 15, Math.cos(t * 0.05) * r);
    camera.lookAt(4, 0, 0);
    return;
  }
  const ahead = me.down ? 0 : 2.6;
  const tx = me.x + Math.sin(me.aim) * ahead, tz = me.z + Math.cos(me.aim) * ahead;
  camLook.x += (tx - camLook.x) * Math.min(1, dt * 5);
  camLook.z += (tz - camLook.z) * Math.min(1, dt * 5);
  camPos.set(camLook.x + CAM_OFF.x, CAM_OFF.y, camLook.z + CAM_OFF.z);
  const s = fx.shake * fx.shake * 0.5;
  camera.position.set(camPos.x + (Math.random() - 0.5) * s, camPos.y + (Math.random() - 0.5) * s, camPos.z + (Math.random() - 0.5) * s);
  camera.lookAt(camLook.x, 0.5, camLook.z);
}

// ---------- 번개 ----------
let lightningT = 12 + Math.random() * 15, lightningSeq = [];
function updateLightning(dt) {
  lightningT -= dt;
  if (lightningT <= 0) {
    lightningT = 20 + Math.random() * 30;
    lightningSeq = [0, 0.09, 0.2, 0.32];
    sound.thunder(0.6 + Math.random() * 1.6);
  }
  let k = 0;
  if (lightningSeq.length) {
    lightningSeq = lightningSeq.map((v) => v - dt);
    const live = lightningSeq.filter((v) => v > -0.07);
    k = lightningSeq.some((v) => v <= 0 && v > -0.07) ? 1 : 0;
    if (!live.length) lightningSeq = [];
  }
  world.hemi.intensity = 0.9 + k * 2.4;
  world.moon.intensity = 0.55 + k * 3;
}

// ---------- 화질 자동 조절 ----------
let fpsAcc = 0, fpsN = 0, fpsT = 0, lowStreak = 0, highStreak = 0;
function autoQuality(dt) {
  if (game.mode !== 'play') return;
  fpsAcc += dt; fpsN++; fpsT += dt;
  if (fpsT < 1) return;
  const fps = fpsN / fpsAcc;
  fpsAcc = 0; fpsN = 0; fpsT = 0;
  if (fps < 42) { lowStreak++; highStreak = 0; } else if (fps > 57) { highStreak++; lowStreak = 0; } else { lowStreak = 0; highStreak = 0; }
  let np = pixelRatio;
  if (lowStreak >= 3 && pixelRatio > 0.75) { np = Math.max(0.75, pixelRatio - 0.25); lowStreak = 0; }
  if (highStreak >= 6 && pixelRatio < Q.pr) { np = Math.min(Q.pr, pixelRatio + 0.25); highStreak = 0; }
  if (np !== pixelRatio) { pixelRatio = np; renderer.setPixelRatio(np); fx.setSize(innerWidth, innerHeight); }
}

// ---------- 시작 ----------
async function enterGame(mode) {
  const name = ($('name').value.trim() || '플레이어').slice(0, 10);
  localStorage.setItem('ny-name', name);
  sound.start();
  const msgEl = $('lobbyMsg');
  for (const b of document.querySelectorAll('.lob button')) b.disabled = true;
  try {
    if (mode === 'solo') {
      game.isHost = true; game.solo = true; game.net = null;
    } else if (mode === 'host') {
      msgEl.textContent = '방 만드는 중...';
      const net = new Net();
      await net.host(randomCode());
      game.net = net; game.isHost = true;
      net.onMessage = hostMessage;
      net.onLeave = (id) => {
        const p = game.players.get(id);
        if (p) { toast(`${p.name} 나감`); p.dispose(); game.players.delete(id); }
      };
    } else {
      const code = $('code').value.trim().toUpperCase();
      if (code.length !== 4) throw new Error('코드 4글자를 넣어줘');
      msgEl.textContent = '방 찾는 중...';
      const net = new Net();
      await net.join(code);
      game.net = net; game.isHost = false;
      const welcome = await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error('방장이 응답이 없어')), 8000);
        net.onMessage = (_, m) => { if (m.t === 'welcome') { clearTimeout(to); res(m); } else if (m.t === 'full') { clearTimeout(to); rej(new Error('방이 꽉 찼어 (최대 4명)')); } };
        net.send({ t: 'hello', name });
      });
      game.myId = welcome.id;
      me = new Player(welcome.id, welcome.slot, name, true);
      game.players.set(welcome.id, me);
      net.onMessage = (_, m) => clientMessage(m);
      net.onDisconnect = () => { if (game.mode === 'play') { alert('방장과 연결이 끊겼어'); location.reload(); } };
    }
  } catch (err) {
    msgEl.textContent = err.message || String(err);
    for (const b of document.querySelectorAll('.lob button')) b.disabled = false;
    return;
  }
  if (game.isHost) {
    game.myId = 'host';
    me = new Player('host', 0, name, true);
    game.players.set('host', me);
    game.phase = 'wait'; game.timer = Number(params.get('t0') || 5);
  }
  me.tag.remove();
  camLook.set(me.x, 0, me.z);
  $('lobby').classList.add('hidden');
  $('credit').classList.add('hidden');
  $('hud').classList.remove('hidden');
  game.mode = 'play';
  if (game.net && game.isHost) banner(`방 코드 ${game.net.code}`, '친구들한테 이 코드를 알려줘');
  else if (game.solo) banner('혼자 연습', '5초 뒤 시작');
  else banner('참가 완료', '방장이 시작한 게임에 들어왔어');
}

$('btnHost').onclick = () => enterGame('host');
$('btnJoin').onclick = () => enterGame('join');
$('btnSolo').onclick = () => enterGame('solo');
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') enterGame('join'); });
$('name').value = localStorage.getItem('ny-name') || '';
for (const b of document.querySelectorAll('.q button')) {
  b.classList.toggle('on', b.dataset.q === qName);
  b.onclick = () => { localStorage.setItem('ny-quality', b.dataset.q); location.reload(); };
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  fx.setSize(innerWidth, innerHeight);
});

// ---------- 메인 루프 ----------
const clock = new THREE.Clock();
const tagPos = new THREE.Vector3();
let elapsed = 0, frames = 0;
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  elapsed += dt;
  world.update(elapsed);
  updateLightning(dt);

  if (game.mode === 'play') {
    updateLocal(dt);
    const renderT = performance.now() - 110;
    for (const p of game.players.values()) {
      if (p === me) continue;
      const prevX = p.x, prevZ = p.z;
      const a = sampleBuf(p, game.isHost ? performance.now() - 80 : renderT);
      if (a !== undefined) p.aim = a;
      p.vx = (p.x - prevX) / dt; p.vz = (p.z - prevZ) / dt;
      p.moving = p.netMoving || 0;
    }
    if (game.isHost) hostUpdate(dt);
    else for (const e of game.enemies.values()) {
      if (e.dying) continue;
      const a = sampleBuf(e, renderT);
      if (a !== undefined) e.rot = a;
    }
    // 발사체 (손님은 보이기만)
    for (const pr of game.projs.values()) {
      if (!game.isHost) { pr.x += pr.vx * dt; pr.z += pr.vz * dt; }
      pr.sprite.position.set(pr.x, 1.1, pr.z);
      if (Math.random() < 0.5) fx.burst(pr.x, 1.1, pr.z, 1, { speed: 0.5, color: [2, 0.6, 4], life: 0.2 });
    }
    // 죽은 적 정리
    for (const [id, e] of game.enemies) {
      if (e.dying > 3) { e.dispose(); game.enemies.delete(id); }
    }
    damageFlash = Math.max(0, damageFlash - dt * 1.6);
    fx.final.uniforms.uDamage.value = Math.max(damageFlash, me && me.hp < 30 && !me.down ? 0.35 + Math.sin(elapsed * 5) * 0.1 : 0);
    fx.final.uniforms.uDown.value += ((me && me.down ? 1 : 0) - fx.final.uniforms.uDown.value) * Math.min(1, dt * 3);
    sound.listener.x = me.x; sound.listener.z = me.z;
    updateHud(dt);
    autoQuality(dt);
  }

  for (const p of game.players.values()) p.updateVisual(dt, elapsed);
  for (const e of game.enemies.values()) e.updateVisual(dt);
  updateCamera(dt, elapsed);
  fx.update(dt, camLook.lengthSq() ? camLook : camera.position);

  // 이름표
  for (const p of game.players.values()) {
    if (p.isLocal) continue;
    tagPos.set(p.x, 2.3, p.z).project(camera);
    p.tag.style.left = ((tagPos.x + 1) / 2) * innerWidth + 'px';
    p.tag.style.top = ((1 - tagPos.y) / 2) * innerHeight + 'px';
    p.tag.textContent = p.name + (p.down ? '  쓰러짐' : '');
  }
  fx.render();
  frames++;
  requestAnimationFrame(frame);
}

if (typeof RTCPeerConnection === 'undefined') {
  $('lobbyMsg').textContent = '이 브라우저는 친구 연결을 지원하지 않아. 혼자 연습만 가능해';
}
$('loading').classList.add('hidden');
$('lobby').classList.remove('hidden');
$('credit').classList.remove('hidden');
// 테스트용 자동 시작
if (params.get('auto') === 'solo') setTimeout(() => enterGame('solo'), 300);
if (params.get('auto') === 'host') setTimeout(() => enterGame('host'), 300);
if (params.get('join')) { $('code').value = params.get('join'); setTimeout(() => enterGame('join'), 300); }
window.__game = { game, get me() { return me; }, keys, camera, scene, renderer, get frames() { return frames; } };
requestAnimationFrame(frame);
