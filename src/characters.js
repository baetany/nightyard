// 캐릭터 모델, 좀비 모델, 절차적 모션 (팔 IK, 상체 회전, 좀비 자세)
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

let SRC = null;

// ---------- 준비 ----------
export function prepareCharacters(soldierG, michelleG) {
  const sClips = Object.fromEntries(soldierG.animations.map((a) => [a.name, a]));
  // 군인 클립에서 엉덩이 앞뒤 이동 제거 (제자리)
  const inPlace = (clip) => {
    const c = clip.clone();
    for (const t of c.tracks) {
      if (/Hips\.position$/.test(t.name)) {
        const x0 = t.values[0], z0 = t.values[2];
        for (let i = 0; i < t.values.length; i += 3) { t.values[i] = x0; t.values[i + 2] = z0; }
      }
    }
    return c;
  };
  const soldier = { Idle: inPlace(sClips.Idle), Run: inPlace(sClips.Run), Walk: inPlace(sClips.Walk) };
  const box0 = new THREE.Box3();
  soldierG.scene.updateMatrixWorld(true);
  michelleG.scene.updateMatrixWorld(true);
  const sH = box0.setFromObject(soldierG.scene, true).getSize(new THREE.Vector3()).y;
  const mH = box0.setFromObject(michelleG.scene, true).getSize(new THREE.Vector3()).y;
  // 미셸 모델에 군인 애니메이션 옮기기: 기본 자세 대비 월드 회전 변화량을 그대로 적용
  const mClips = Object.fromEntries(michelleG.animations.map((a) => [a.name, a]));
  const mich = bakeRetarget(soldierG, sClips.TPose, michelleG, mClips.TPose, soldier);
  SRC = { soldierG, michelleG, soldier, mich, sHeight: sH, mHeight: mH };
  return SRC;
}

function bakeRetarget(srcG, srcRest, dstG, dstRest, clips) {
  const src = SkeletonUtils.clone(srcG.scene), dst = SkeletonUtils.clone(dstG.scene);
  const sb = collectBones(src), db = collectBones(dst);
  const names = Object.keys(db).filter((n) => sb[n]);
  // 부모 먼저 오도록 정렬
  const depth = (o) => { let d = 0; while (o.parent) { d++; o = o.parent; } return d; };
  names.sort((a, b) => depth(db[a]) - depth(db[b]));
  const pose = (root, clip) => { const m = new THREE.AnimationMixer(root); m.clipAction(clip).play(); m.update(0); root.updateMatrixWorld(true); return m; };
  pose(src, srcRest); pose(dst, dstRest);
  const sRest = {}, dRest = {};
  for (const n of names) { sRest[n] = sb[n].getWorldQuaternion(new THREE.Quaternion()).invert(); dRest[n] = db[n].getWorldQuaternion(new THREE.Quaternion()); }
  const dRestLocal = {};
  for (const n of names) dRestLocal[n] = db[n].quaternion.clone();
  const out = {};
  const qW = new THREE.Quaternion(), qP = new THREE.Quaternion();
  for (const [key, clip] of Object.entries(clips)) {
    const fps = 30, frames = Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(frames);
    const vals = Object.fromEntries(names.map((n) => [n, new Float32Array(frames * 4)]));
    const m = new THREE.AnimationMixer(src);
    const act = m.clipAction(clip); act.play();
    for (let f = 0; f < frames; f++) {
      const t = Math.min(clip.duration, f / fps);
      times[f] = t;
      act.time = t; m.update(0);
      src.updateMatrixWorld(true);
      for (const n of names) {
        // 월드 변화량 = 현재 * 기본자세^-1
        sb[n].getWorldQuaternion(qW).multiply(sRest[n]);
        qW.multiply(dRest[n]);
        db[n].parent.getWorldQuaternion(qP).invert();
        db[n].quaternion.copy(qP.multiply(qW));
        db[n].updateMatrixWorld(true);
        db[n].quaternion.toArray(vals[n], f * 4);
      }
    }
    m.stopAllAction();
    out[key] = new THREE.AnimationClip(key, clip.duration, names.map((n) => new THREE.QuaternionKeyframeTrack(db[n].name + '.quaternion', times, vals[n])));
    for (const n of names) db[n].quaternion.copy(dRestLocal[n]);
    dst.updateMatrixWorld(true);
  }
  return out;
}

function collectBones(model) {
  const b = {};
  model.traverse((o) => { if (o.isBone) b[o.name.replace(/^mixamorig:?/, '')] = o; });
  return b;
}

// 뼈를 목표 방향으로 돌리기 (자식 뼈 쪽 방향을 target으로)
function aimBone(bone, child, target, weight = 1) {
  bone.getWorldPosition(_v1);
  child.getWorldPosition(_v2);
  _v2.sub(_v1).normalize();
  _v3.copy(target).sub(_v1).normalize();
  if (_v2.lengthSq() < 1e-8 || _v3.lengthSq() < 1e-8) return;
  _q1.setFromUnitVectors(_v2, _v3);
  if (weight < 1) _q1.slerp(_q3.identity(), 1 - weight);
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q1);
  bone.parent.getWorldQuaternion(_q3).invert();
  bone.quaternion.copy(_q3.multiply(_q2));
  bone.updateMatrixWorld(true);
}

// 두 관절 IK: 어깨-팔꿈치-손을 target에 맞춤
const _S = new THREE.Vector3(), _E = new THREE.Vector3(), _H = new THREE.Vector3(), _T = new THREE.Vector3(), _P = new THREE.Vector3();
function twoBoneIK(upper, lower, hand, target, pole, weight = 1) {
  upper.getWorldPosition(_S);
  lower.getWorldPosition(_E);
  hand.getWorldPosition(_H);
  const a = _S.distanceTo(_E), b = _E.distanceTo(_H);
  _T.copy(target);
  if (weight < 1) _T.lerpVectors(_H, target, weight);
  const dir = _v4.copy(_T).sub(_S);
  let d = dir.length();
  if (d < 1e-5) return;
  dir.divideScalar(d);
  d = Math.min(d, (a + b) * 0.999);
  const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  _P.copy(pole).sub(_S);
  _P.addScaledVector(dir, -_P.dot(dir));
  if (_P.lengthSq() < 1e-8) _P.set(0, -1, 0);
  _P.normalize();
  const elbow = _v1.copy(_S).addScaledVector(dir, a * cosA).addScaledVector(_P, a * sinA);
  const e = elbow.clone();
  const t = _S.clone().addScaledVector(dir, d);
  aimBone(upper, lower, e);
  aimBone(lower, hand, t);
}

// 몸통을 월드 위쪽 축 기준으로 비틀기
function twistBone(bone, angle) {
  if (!bone || !angle) return;
  _q1.setFromAxisAngle(UP, angle);
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q1);
  bone.parent.getWorldQuaternion(_q3).invert();
  bone.quaternion.copy(_q3.multiply(_q2));
  bone.updateMatrixWorld(true);
}

// 뼈를 자기 로컬 축으로 굽히기 (상체 숙이기 등)
function bendLocal(bone, axis, angle) {
  if (!bone || !angle) return;
  _q1.setFromAxisAngle(axis, angle);
  bone.quaternion.multiply(_q1);
}

function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

// 월드 기준 몸 앞쪽 축 (yaw 각도에서)
function yawDir(a, out) { return out.set(Math.sin(a), 0, Math.cos(a)); }

// ---------- 무기 모델 ----------
const gunMats = {};
function gm(name, opts) { return gunMats[name] || (gunMats[name] = new THREE.MeshStandardMaterial(opts)); }

export function makeWeaponModel(kind, accent) {
  const g = new THREE.Group();
  const metal = gm('metal', { color: 0x1b1d21, roughness: 0.32, metalness: 0.9 });
  const poly = gm('poly', { color: 0x2c2a26, roughness: 0.7, metalness: 0.1 });
  const tan = gm('tan', { color: 0x6a5a40, roughness: 0.6 });
  const glow = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: accent, emissiveIntensity: 3 });
  const box = (w, h, d, m, x, y, z, rx = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.rotation.x = rx; g.add(b); return b; };
  const cyl = (r, l, m, x, y, z) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 10), m); c.rotation.x = Math.PI / 2; c.position.set(x, y, z); g.add(c); return c; };
  // 손잡이 기준점(0,0,0) = 오른손, foregrip = 왼손
  let fore = 0.3, muzzle = 0.6;
  if (kind === 'rifle') {
    box(0.06, 0.09, 0.46, metal, 0, 0.05, 0.12);
    box(0.05, 0.05, 0.22, poly, 0, 0.035, 0.36);
    cyl(0.015, 0.22, metal, 0, 0.055, 0.56);
    box(0.045, 0.15, 0.06, poly, 0, -0.06, 0.16, 0.3);
    box(0.05, 0.08, 0.22, poly, 0, 0.03, -0.18);
    box(0.035, 0.05, 0.1, metal, 0, 0.12, 0.1);
    box(0.012, 0.012, 0.04, glow, 0, 0.12, 0.16);
    fore = 0.32; muzzle = 0.68;
  } else if (kind === 'smg') {
    box(0.06, 0.1, 0.32, metal, 0, 0.05, 0.08);
    cyl(0.017, 0.14, metal, 0, 0.06, 0.3);
    box(0.04, 0.2, 0.05, poly, 0, -0.08, 0.13, 0.15);
    box(0.04, 0.05, 0.16, poly, 0, 0.03, -0.12);
    box(0.012, 0.012, 0.03, glow, 0, 0.11, 0.05);
    fore = 0.22; muzzle = 0.4;
  } else if (kind === 'shotgun') {
    box(0.07, 0.09, 0.36, metal, 0, 0.05, 0.08);
    cyl(0.024, 0.42, metal, 0, 0.07, 0.42);
    cyl(0.02, 0.3, poly, 0, 0.025, 0.38);
    box(0.06, 0.1, 0.26, tan, 0, 0.0, -0.18);
    box(0.012, 0.012, 0.03, glow, 0, 0.11, 0.05);
    fore = 0.36; muzzle = 0.64;
  } else if (kind === 'dmr') {
    box(0.06, 0.09, 0.52, metal, 0, 0.05, 0.14);
    cyl(0.016, 0.4, metal, 0, 0.055, 0.6);
    cyl(0.03, 0.26, metal, 0, 0.14, 0.12);
    box(0.045, 0.14, 0.05, poly, 0, -0.06, 0.2, 0.25);
    box(0.06, 0.1, 0.26, poly, 0, 0.03, -0.2);
    box(0.012, 0.012, 0.05, glow, 0, 0.14, 0.27);
    fore = 0.36; muzzle = 0.8;
  } else { // pistol
    box(0.04, 0.06, 0.2, metal, 0, 0.05, 0.06);
    box(0.035, 0.12, 0.05, poly, 0, -0.02, 0.0, 0.25);
    box(0.01, 0.01, 0.02, glow, 0, 0.085, 0.12);
    fore = 0.05; muzzle = 0.17;
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { fore, muzzle, oneHand: kind === 'pistol' };
  return g;
}

// ---------- 역할 장비 ----------
function makeGear(role, color) {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.6, metalness: 0.4 });
  const glow = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: 2.5 });
  if (role === 'medic') {
    const white = new THREE.MeshStandardMaterial({ color: 0xd8dcdc, roughness: 0.5 });
    const red = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a2a, emissiveIntensity: 2.2 });
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.34, 0.14), white); g.add(b);
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.01), red); c1.position.z = -0.075; g.add(c1);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.01), red); c2.position.z = -0.075; g.add(c2);
  } else if (role === 'engineer') {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.16), new THREE.MeshStandardMaterial({ color: 0x6b5a22, roughness: 0.55, metalness: 0.3 })); g.add(b);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.6, 6), dark); ant.position.set(0.11, 0.42, 0); g.add(ant);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), glow); tip.position.set(0.11, 0.72, 0); g.add(tip);
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.02), glow); s.position.set(0, 0.06, -0.085); g.add(s);
  } else if (role === 'marksman') {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.12), dark); g.add(b);
    const cloak = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.05), new THREE.MeshStandardMaterial({ color: 0x23291f, roughness: 0.9 }));
    cloak.position.set(0, 0.2, -0.02); g.add(cloak);
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.02), glow); s.position.set(0.09, 0.1, -0.07); g.add(s);
  } else {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.16), dark); g.add(b);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.02), glow); plate.position.set(0, 0.1, -0.085); g.add(plate);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

// ---------- 플레이어 캐릭터 ----------
export class Trooper {
  constructor(role, color, tint) {
    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(SRC.soldierG.scene);
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const m = o.material.clone();
      if (/Visor/i.test(m.name)) { m.emissive = new THREE.Color(color); m.emissiveIntensity = 1.6; m.roughness = 0.15; m.metalness = 0.6; }
      else { m.color = new THREE.Color(tint[0], tint[1], tint[2]); m.roughness = 0.62; }
      o.material = m;
    });
    // 군인 모델은 기본으로 -Z를 보고 있어서 돌려줌
    this.model.rotation.y = Math.PI;
    this.pivot = new THREE.Group();
    this.pivot.add(this.model);
    this.root.add(this.pivot);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.act = {
      idle: this.mixer.clipAction(SRC.soldier.Idle),
      walk: this.mixer.clipAction(SRC.soldier.Walk),
      run: this.mixer.clipAction(SRC.soldier.Run),
    };
    for (const a of Object.values(this.act)) { a.play(); a.setEffectiveWeight(0); }
    this.w = { idle: 1, walk: 0, run: 0 };
    this.act.idle.setEffectiveWeight(1);
    this.b = collectBones(this.model);
    this.legYaw = 0;
    this.downK = 0;
    this.kick = 0;
    this.flinch = 0;
    this.time = Math.random() * 10;
    this.weapons = {};
    this.gun = null;
    this.color = color;
    // 등 장비
    this.gear = makeGear(role, color);
    this.root.add(this.gear);
  }

  setWeapon(kind) {
    if (this.kind === kind) return;
    if (this.gun) this.root.remove(this.gun);
    this.gun = this.weapons[kind] || (this.weapons[kind] = makeWeaponModel(kind, this.color));
    this.root.add(this.gun);
    this.kind = kind;
  }

  // 총구 월드 위치
  muzzle(out) {
    if (!this.gun) return out.set(0, 1.3, 0);
    return out.set(0, 0.055, this.gun.userData.muzzle).applyMatrix4(this.gun.matrixWorld);
  }

  update(dt, s) {
    // s: {x,z,aim,vx,vz,down,moving}
    this.time += dt;
    this.root.position.set(s.x, 0, s.z);
    const speed = Math.hypot(s.vx, s.vz);
    const moving = speed > 0.5 && !s.down;
    // 다리 방향: 움직이는 쪽, 조준과 반대면 뒷걸음
    let back = false;
    if (moving) {
      const mv = Math.atan2(s.vx, s.vz);
      const diff = angDiff(mv, s.aim);
      let target = mv;
      if (Math.abs(diff) > 1.95) { target = mv + Math.PI; back = true; }
      else if (Math.abs(diff) > 1.2) target = s.aim + Math.sign(diff) * 1.2;
      this.legYaw += angDiff(target, this.legYaw) * Math.min(1, dt * 12);
    } else {
      const diff = angDiff(s.aim, this.legYaw);
      if (Math.abs(diff) > 0.7) this.legYaw += diff * Math.min(1, dt * 8);
    }
    this.root.rotation.y = this.legYaw;

    // 애니메이션 섞기
    const target = s.down ? 'idle' : speed > 3.2 ? 'run' : moving ? 'walk' : 'idle';
    for (const k of ['idle', 'walk', 'run']) {
      this.w[k] += ((k === target ? 1 : 0) - this.w[k]) * Math.min(1, dt * 9);
      this.act[k].setEffectiveWeight(this.w[k]);
    }
    this.act.run.timeScale = (back ? -1 : 1) * Math.max(0.7, speed / 5.2);
    this.act.walk.timeScale = (back ? -1 : 1) * Math.max(0.8, speed / 2.2);
    this.mixer.update(dt);

    // 쓰러짐
    this.downK += ((s.down ? 1 : 0) - this.downK) * Math.min(1, dt * 5);
    this.pivot.rotation.x = -this.downK * Math.PI / 2 * 0.9;
    this.pivot.position.y = this.downK * 0.22;
    this.root.updateMatrixWorld(true);
    this.gear.visible = true;
    const b = this.b;
    if (this.downK > 0.5) { this.placeGear(0); if (this.gun) this.gun.visible = false; return; }
    if (this.gun) this.gun.visible = true;

    // 상체를 조준 방향으로
    const twist = Math.max(-1.6, Math.min(1.6, angDiff(s.aim, this.legYaw)));
    twistBone(b.Spine, twist * 0.5);
    twistBone(b.Spine1, twist * 0.3);
    twistBone(b.Spine2, twist * 0.2);
    // 반동과 피격
    this.kick = Math.max(0, this.kick - dt * 9);
    this.flinch = Math.max(0, this.flinch - dt * 5);
    if (b.Spine2) { bendLocal(b.Spine2, _v1.set(1, 0, 0), -this.kick * 0.12 - this.flinch * 0.35); b.Spine2.updateMatrixWorld(true); }

    // 총 위치: 가슴 기준
    const fwd = yawDir(s.aim, _v2);
    const right = _v3.set(-fwd.z, 0, fwd.x); // 캐릭터 오른쪽
    b.Spine2.getWorldPosition(_v4);
    const oneHand = this.gun.userData.oneHand;
    const gx = _v4.x + fwd.x * (oneHand ? 0.42 : 0.24) + right.x * (oneHand ? 0.12 : 0.16) - fwd.x * this.kick * 0.06;
    const gz = _v4.z + fwd.z * (oneHand ? 0.42 : 0.24) + right.z * (oneHand ? 0.12 : 0.16) - fwd.z * this.kick * 0.06;
    const gy = _v4.y - (oneHand ? 0.0 : 0.08) + Math.sin(this.time * 2) * 0.004;
    this.gun.position.set(gx - s.x, gy, gz - s.z).applyAxisAngle(UP, -this.legYaw);
    this.gun.rotation.set(-this.kick * 0.18, s.aim - this.legYaw, 0, 'YXZ');
    this.gun.updateMatrixWorld(true);

    // 손을 총에 붙이기
    const gripW = _v1.set(0, 0, 0).applyMatrix4(this.gun.matrixWorld).clone();
    const foreW = _v4.set(0, 0.02, this.gun.userData.fore).applyMatrix4(this.gun.matrixWorld).clone();
    if (b.RightArm && b.RightForeArm && b.RightHand) {
      const pole = gripW.clone().addScaledVector(right, 0.4).add(_v4.set(0, -0.5, 0)).addScaledVector(fwd, -0.3);
      twoBoneIK(b.RightArm, b.RightForeArm, b.RightHand, gripW, pole);
    }
    if (b.LeftArm && b.LeftForeArm && b.LeftHand) {
      const tgt = oneHand ? gripW.clone().addScaledVector(right, -0.04).add(_v4.set(0, -0.03, 0)) : foreW;
      const pole = tgt.clone().addScaledVector(right, -0.45).add(_v4.set(0, -0.5, 0)).addScaledVector(fwd, -0.2);
      twoBoneIK(b.LeftArm, b.LeftForeArm, b.LeftHand, tgt, pole);
    }
    // 머리는 조준 쪽 보기
    if (b.Head) twistBone(b.Head, angDiff(s.aim, this.legYaw) - twist);
    this.placeGear(twist * 0.8);
  }

  // 등 장비: 가슴 뼈 위치에서 몸통 뒤쪽으로
  placeGear(twist) {
    const sp = this.b.Spine2;
    if (!sp) return;
    sp.getWorldPosition(_v1);
    const yaw = this.legYaw + twist;
    const back = yawDir(yaw, _v2).multiplyScalar(-0.2);
    _v1.add(back).sub(this.root.position);
    if (this.downK > 0.5) _v1.y = 0.45;
    this.gear.position.copy(_v1.applyAxisAngle(UP, -this.legYaw));
    this.gear.rotation.set(this.downK * -Math.PI / 2 * 0.9, twist, 0, 'YXZ');
  }

  dispose() {
    this.root.traverse((o) => { if (o.isMesh && o.material && o.material.dispose) o.material.dispose(); });
  }
}

// ---------- 좀비 ----------
const ROT_SHADER_HEAD = `
uniform float uSeed; uniform vec3 uTint; uniform float uVeins; uniform vec3 uVeinCol; uniform float uFlash; uniform float uBurn;
varying vec3 vObjP;
float zh(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }
float zn(vec3 p){ vec3 i=floor(p); vec3 f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(zh(i),zh(i+vec3(1,0,0)),f.x),mix(zh(i+vec3(0,1,0)),zh(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(zh(i+vec3(0,0,1)),zh(i+vec3(1,0,1)),f.x),mix(zh(i+vec3(0,1,1)),zh(i+vec3(1,1,1)),f.x),f.y),f.z); }
float zf(vec3 p){ return zn(p)*0.55 + zn(p*2.1)*0.3 + zn(p*4.3)*0.15; }
`;

function rotMaterial(base, opts) {
  const m = base.clone();
  m.roughness = 0.78;
  m.metalness = Math.min(m.metalness || 0, 0.2);
  const u = {
    uSeed: { value: Math.random() * 50 },
    uTint: { value: new THREE.Color(...opts.tint) },
    uVeins: { value: opts.veins || 0 },
    uVeinCol: { value: new THREE.Color(opts.veinCol || 0xff2200) },
    uFlash: { value: 0 },
    uBurn: { value: 0 },
    uScale: { value: opts.scale },
  };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'uniform float uScale;\nvarying vec3 vObjP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjP = position * uScale;');
    sh.fragmentShader = ROT_SHADER_HEAD + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 p = vObjP + uSeed;
          float lum = dot(diffuseColor.rgb, vec3(0.299,0.587,0.114));
          vec3 c = mix(vec3(lum), diffuseColor.rgb, 0.3) * uTint;
          float grime = zf(p*3.0);
          c *= mix(0.45, 1.05, grime);
          float blood = smoothstep(0.66, 0.72, zf(vec3(p.x*4.0, p.y*1.6, p.z*4.0) + 3.1));
          float drip = smoothstep(0.7, 0.75, zn(vec3(p.x*30.0, p.y*2.0, p.z*30.0))) * smoothstep(0.4,0.6,zf(p*2.0));
          c = mix(c, vec3(0.16,0.012,0.01), clamp(blood*0.9 + drip*0.7, 0.0, 0.92));
          diffuseColor.rgb = c;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        { vec3 p = vObjP + uSeed; float blood = smoothstep(0.66, 0.72, zf(vec3(p.x*4.0, p.y*1.6, p.z*4.0) + 3.1)); roughnessFactor = mix(roughnessFactor, 0.25, blood); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 p = vObjP + uSeed;
          float v = 1.0 - abs(zn(p*6.0)*2.0-1.0); v = pow(v, 40.0) * uVeins * smoothstep(0.55, 0.75, zf(p*1.7+7.0));
          totalEmissiveRadiance += uVeinCol * v * 2.2 + vec3(1.0,0.95,0.9) * uFlash * 0.5 + vec3(0.3,0.6,1.0) * uBurn; }`);
  };
  m.customProgramCacheKey = () => 'rot' + (opts.veins ? 'v' : '');
  return m;
}

export const ZOMBIE_LOOK = {
  walker: { base: 'mich', scale: 1.0, tint: [0.85, 0.95, 0.8], eye: 0xd8ff9a, anim: 'Walk', ts: 0.55 },
  runner: { base: 'soldier', scale: 0.98, tint: [0.42, 0.46, 0.4], eye: 0xff3a1a, anim: 'Run', ts: 1.0, visor: 0xff3010 },
  spitter: { base: 'mich', scale: 1.02, tint: [0.7, 0.95, 0.6], eye: 0x9bff3a, anim: 'Walk', ts: 0.7, veins: 0.8, veinCol: 0x7dff20 },
  brute: { base: 'soldier', scale: 1.45, tint: [0.55, 0.5, 0.48], eye: 0xff7a00, anim: 'Walk', ts: 0.75, visor: 0xff6a00, veins: 0.6, veinCol: 0xff4400 },
  boss: { base: 'soldier', scale: 2.4, tint: [0.42, 0.36, 0.36], eye: 0xff1a00, anim: 'Walk', ts: 0.6, visor: 0xff1500, veins: 1.0, veinCol: 0xff1a00 },
};

let eyeTex = null;
function getEyeTex() {
  if (eyeTex) return eyeTex;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  eyeTex = new THREE.CanvasTexture(c);
  return eyeTex;
}

export class ZombieBody {
  constructor(type, scene) {
    const L = ZOMBIE_LOOK[type];
    this.L = L;
    this.type = type;
    this.scene = scene;
    const src = L.base === 'mich' ? SRC.michelleG.scene : SRC.soldierG.scene;
    this.model = SkeletonUtils.clone(src);
    const h = L.base === 'mich' ? SRC.mHeight : SRC.sHeight;
    this.model.scale.setScalar(L.scale * (1.8 / h) * (0.93 + Math.random() * 0.12));
    this.mats = [];
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const visor = /Visor/i.test(o.material.name);
      let m;
      if (visor) {
        m = o.material.clone();
        m.color = new THREE.Color(0x050505);
        m.emissive = new THREE.Color(L.visor || L.eye); m.emissiveIntensity = 2.2;
        m.userData.visor = true;
      } else {
        // 위치 단위가 모델마다 달라서 키 기준으로 노이즈 크기 맞춤
        o.geometry.computeBoundingBox();
        const bh = o.geometry.boundingBox.max.y - o.geometry.boundingBox.min.y || 1;
        m = rotMaterial(o.material, { tint: L.tint, veins: L.veins, veinCol: L.veinCol, scale: 1.8 / bh });
      }
      o.material = m;
      this.mats.push(m);
    });
    if (L.base !== 'mich') this.model.rotation.y = Math.PI;
    this.pivot = new THREE.Group();
    this.pivot.add(this.model);
    this.root = new THREE.Group();
    this.root.add(this.pivot);
    this.mixer = new THREE.AnimationMixer(this.model);
    const clips = L.base === 'mich' ? SRC.mich : SRC.soldier;
    this.move = this.mixer.clipAction(clips[L.anim]);
    this.move.timeScale = L.ts * (0.85 + Math.random() * 0.3);
    this.move.time = Math.random() * 3;
    this.move.play();
    this.b = collectBones(this.model);
    // 눈 (미셸 모델은 눈 빛, 군인 모델은 바이저가 빛남)
    this.eyes = [];
    if (L.base === 'mich' || type === 'runner') {
      for (let i = 0; i < 2; i++) {
        const e = new THREE.Sprite(new THREE.SpriteMaterial({ map: getEyeTex(), color: new THREE.Color(L.eye).multiplyScalar(3), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
        e.scale.setScalar(0.13 * L.scale);
        scene.add(e);
        this.eyes.push(e);
      }
    }
    this.headTilt = (Math.random() - 0.5) * 0.7;
    this.armPhase = Math.random() * 6;
    this.limp = Math.random() < 0.4 ? 0.12 + Math.random() * 0.1 : 0;
    this.time = Math.random() * 10;
    this.dieK = 0; this.dieDir = 0;
    this.windK = 0; this.strikeK = 0; this.flinchK = 0; this.flash = 0; this.stunK = 0;
    scene.add(this.root);
  }

  hit(power = 1) { this.flinchK = Math.min(1, this.flinchK + 0.6 * power); this.flash = 1; }

  // 풀에서 다시 꺼내 쓸 때
  reset() {
    this.dieK = 0; this.windK = 0; this.strikeK = 0; this.flinchK = 0; this.flash = 0; this.stunK = 0;
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.position.set(0, 0, 0);
    this.move.timeScale = this.L.ts;
    this.root.visible = true;
  }

  hide() {
    this.root.visible = false;
    for (const e of this.eyes) e.visible = false;
  }

  update(dt, s) {
    // s: {x,z,rot,speed,wind,strike,stun,dying,marked}
    this.time += dt;
    this.root.position.set(s.x, s.y || 0, s.z);
    this.root.rotation.y = s.rot;
    const L = this.L;
    this.flash = Math.max(0, this.flash - dt * 6);
    this.flinchK = Math.max(0, this.flinchK - dt * 4);
    this.windK += ((s.wind ? 1 : 0) - this.windK) * Math.min(1, dt * 14);
    this.strikeK = Math.max(0, this.strikeK - dt * 4);
    if (s.strike) this.strikeK = 1;
    this.stunK += ((s.stun ? 1 : 0) - this.stunK) * Math.min(1, dt * 6);
    for (const m of this.mats) {
      if (m.userData.u) { m.userData.u.uFlash.value = this.flash; m.userData.u.uBurn.value = this.stunK * (0.4 + Math.random() * 0.4) * (s.stunEmp ? 1 : 0); }
      if (m.userData.visor) m.emissiveIntensity = (s.dying ? Math.max(0, 2.2 - this.dieK * 3) : 2.2 + this.windK * 4);
    }

    if (s.dying) {
      this.dieK = Math.min(1.6, this.dieK + dt * 1.8);
      const k = Math.min(1, this.dieK);
      const e = k * k * (3 - 2 * k);
      // 맞은 방향 반대로 넘어짐
      const fall = e * Math.PI / 2 * 0.96;
      this.root.rotation.y = s.rot;
      const rel = angDiff(this.dieDir, s.rot);
      this.pivot.rotation.set(Math.cos(rel) * fall, 0, -Math.sin(rel) * fall);
      this.pivot.position.y = Math.sin(e * Math.PI) * 0.15 - Math.max(0, this.dieK - 1.2) * 0.5;
      this.move.timeScale *= 0.9;
      this.mixer.update(dt * (1 - k));
      for (const ey of this.eyes) ey.visible = false;
      return;
    }
    this.move.timeScale = L.ts * (s.stun ? 0.1 : 1) * Math.max(0.4, s.speed / (L.anim === 'Run' ? 4 : 1.6));
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    const b = this.b;
    // 좀비 자세: 상체 숙임, 머리 기울임
    const lean = (L.anim === 'Run' ? 0.35 : 0.22) - this.windK * 0.55 + this.strikeK * 0.6 - this.flinchK * 0.5 + this.stunK * 0.3;
    if (b.Spine) { bendLocal(b.Spine, _v1.set(1, 0, 0), lean * 0.5); bendLocal(b.Spine, _v1.set(0, 0, 1), this.limp * Math.sin(this.time * 3)); }
    if (b.Spine2) bendLocal(b.Spine2, _v1.set(1, 0, 0), lean * 0.5);
    if (b.Head) { bendLocal(b.Head, _v1.set(0, 0, 1), this.headTilt + Math.sin(this.time * 1.3) * 0.15 + this.stunK * Math.sin(this.time * 20) * 0.2); bendLocal(b.Head, _v1.set(1, 0, 0), -0.2 + this.windK * -0.4); }
    this.root.updateMatrixWorld(true);

    // 팔: 앞으로 뻗기 / 공격 준비(위로) / 내려치기
    const fwd = yawDir(s.rot, _v2).clone();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const sc = this.model.scale.x / (1.8 / (L.base === 'mich' ? SRC.mHeight : SRC.sHeight));
    const reach = this.type === 'brute' || this.type === 'boss' ? 0.4 : 1;
    for (const side of [1, -1]) {
      const A = side > 0 ? b.RightArm : b.LeftArm, F = side > 0 ? b.RightForeArm : b.LeftForeArm, H = side > 0 ? b.RightHand : b.LeftHand;
      if (!A || !F || !H) continue;
      A.getWorldPosition(_v3);
      const sway = Math.sin(this.time * 2.2 + this.armPhase + side) * 0.08 * sc;
      const tgt = _v3.clone();
      if (this.type === 'brute' || this.type === 'boss') {
        // 덩치는 팔을 늘어뜨리고 휘두름
        tgt.addScaledVector(fwd, (0.15 + this.windK * -0.1 + this.strikeK * 0.7) * sc).addScaledVector(right, side * 0.22 * sc);
        tgt.y += (-0.55 + this.windK * 1.1 - this.strikeK * 0.2) * sc;
      } else {
        tgt.addScaledVector(fwd, (0.55 - this.windK * 0.25 + this.strikeK * 0.25) * sc).addScaledVector(right, side * (0.12 - this.strikeK * 0.08) * sc);
        tgt.y += (-0.05 + this.windK * 0.45 - this.strikeK * 0.35 + sway - this.stunK * 0.5) * sc;
      }
      const pole = tgt.clone().addScaledVector(right, side * 0.4 * sc);
      pole.y -= 0.6 * sc;
      twoBoneIK(A, F, H, tgt, pole, this.stunK > 0.5 ? 0.3 : 0.85 * reach + 0.15);
    }
    // 눈 위치
    if (this.eyes.length && b.Head) {
      b.Head.getWorldPosition(_v3);
      b.Head.getWorldQuaternion(_q1);
      const s2 = this.model.scale.x / (1.8 / (L.base === 'mich' ? SRC.mHeight : SRC.sHeight));
      for (let i = 0; i < this.eyes.length; i++) {
        _v4.set((i ? -1 : 1) * 0.032, 0.07, 0.09).multiplyScalar(s2).applyQuaternion(_q1);
        this.eyes[i].position.copy(_v3).add(_v4);
        this.eyes[i].scale.setScalar((0.11 + this.windK * 0.12 + (s.marked ? 0.05 : 0)) * s2);
        this.eyes[i].visible = true;
      }
    }
  }

  dispose() {
    this.scene.remove(this.root);
    for (const e of this.eyes) { this.scene.remove(e); e.material.dispose(); }
    for (const m of this.mats) m.dispose();
  }
}
