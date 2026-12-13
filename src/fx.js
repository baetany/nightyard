// 비, 총알 궤적, 불꽃, 화면 후처리
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function flashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.translate(64, 64);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 60);
  g.addColorStop(0, 'rgba(255,250,230,1)');
  g.addColorStop(0.2, 'rgba(255,200,120,0.8)');
  g.addColorStop(1, 'rgba(255,120,40,0)');
  ctx.fillStyle = g;
  for (let i = 0; i < 7; i++) {
    ctx.rotate((Math.PI * 2) / 7 + Math.random() * 0.3);
    ctx.beginPath();
    ctx.moveTo(-6, 0); ctx.lineTo(0, -(30 + Math.random() * 30)); ctx.lineTo(6, 0);
    ctx.fill();
  }
  ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2); ctx.fill();
  return new THREE.CanvasTexture(c);
}

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uDamage: { value: 0 },
    uDown: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uDamage; uniform float uDown; uniform vec2 uRes;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c,c);
      // 가장자리 색수차 (아주 살짝)
      float ca = 0.0018 + uDamage*0.006;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c*ca*r2*4.0).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c*ca*r2*4.0).b;
      // 비네트
      float vig = smoothstep(0.85, 0.18, r2*1.6);
      col *= mix(0.45, 1.0, vig);
      // 피격 붉은 테두리
      float edge = smoothstep(0.05, 0.45, r2*1.6);
      col = mix(col, vec3(0.5,0.02,0.01)*(0.6+col), edge*uDamage*0.8);
      // 다운 상태 흑백
      float l = dot(col, vec3(0.299,0.587,0.114));
      col = mix(col, vec3(l)*vec3(1.0,0.85,0.85), uDown*0.75);
      // 필름 그레인
      float n = hash(uv*uRes + fract(uTime*7.1)*100.0) - 0.5;
      col += n * 0.035 * (0.4 + l);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class FX {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.time = 0;
    this.glow = glowTexture();
    this.flashTex = flashTexture();
    this._buildRain(quality.rain);
    this._buildSplashes(Math.floor(quality.rain / 6));
    this._buildTracers();
    this._buildSparks();
    this._buildFlashes();
    this._buildComposer(quality);
    this.shake = 0;
  }

  _buildComposer(q) {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q.msaa });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.55, 0.45, 0.9);
    this.bloom.enabled = q.bloom;
    this.composer.addPass(this.bloom);
    this.final = new ShaderPass(FinalShader);
    this.final.uniforms.uRes.value.set(size.x, size.y);
    this.composer.addPass(this.final);
    this.composer.addPass(new OutputPass());
  }

  setSize(w, h) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.final.uniforms.uRes.value.set(size.x, size.y);
  }

  _buildRain(count) {
    const pos = new Float32Array(count * 2 * 3);
    const seed = new Float32Array(count * 2);
    const end = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * 60, y = Math.random() * 14, z = (Math.random() - 0.5) * 50;
      const sd = Math.random();
      for (let k = 0; k < 2; k++) {
        pos.set([x, y, z], (i * 2 + k) * 3);
        seed[i * 2 + k] = sd;
        end[i * 2 + k] = k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('isEnd', new THREE.BufferAttribute(end, 1));
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() } },
      vertexShader: `
        attribute float seed; attribute float isEnd;
        uniform float uTime; uniform vec3 uCenter;
        varying float vA;
        void main(){
          vec3 p = position;
          float speed = 22.0 + seed*6.0;
          p.y = mod(p.y - uTime*speed, 14.0);
          // 바람에 살짝 기울어짐
          p.x += -p.y*0.12;
          p.x = mod(p.x - uCenter.x + 30.0, 60.0) - 30.0 + uCenter.x;
          p.z = mod(p.z - uCenter.z + 25.0, 50.0) - 25.0 + uCenter.z;
          p += isEnd * vec3(0.05, 0.42, 0.0);
          vA = (0.07 + seed*0.12) * (1.0 - 0.6*isEnd);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
        }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(vec3(0.62,0.7,0.85), vA); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.rain = new THREE.LineSegments(g, this.rainMat);
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }

  _buildSplashes(count) {
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos.set([(Math.random() - 0.5) * 44, 0.03, (Math.random() - 0.5) * 34], i * 3);
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.splashMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uScale: { value: 300 } },
      vertexShader: `
        attribute float seed; uniform float uTime; uniform vec3 uCenter; uniform float uScale;
        varying float vLife;
        void main(){
          float cyc = fract(uTime*2.2 + seed*17.0);
          float idx = floor(uTime*2.2 + seed*17.0);
          vec3 p = position;
          p.x += fract(sin(idx*12.9+seed*78.2)*437.5)*6.0 - 3.0;
          p.z += fract(sin(idx*39.3+seed*11.7)*143.7)*6.0 - 3.0;
          p.x = mod(p.x - uCenter.x + 22.0, 44.0) - 22.0 + uCenter.x;
          p.z = mod(p.z - uCenter.z + 17.0, 34.0) - 17.0 + uCenter.z;
          vLife = cyc;
          vec4 mv = modelViewMatrix * vec4(p,1.0);
          gl_PointSize = (0.06 + cyc*0.18) * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vLife;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c*vec2(1.0,2.2));
          float ring = smoothstep(0.5,0.38,r) * smoothstep(0.2,0.36,r);
          float a = ring * (1.0 - vLife) * 0.55;
          if (vLife > 0.35) discard;
          gl_FragColor = vec4(vec3(0.7,0.78,0.9), a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.splashes = new THREE.Points(g, this.splashMat);
    this.splashes.frustumCulled = false;
    this.scene.add(this.splashes);
  }

  _buildTracers() {
    this.tracers = [];
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -0.5); // 앞쪽 끝이 원점
    for (let i = 0; i < 64; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, map: this.glow }));
      m.visible = false;
      m.userData = { life: 0 };
      this.scene.add(m);
      this.tracers.push(m);
    }
    this.tracerIdx = 0;
  }

  tracer(x0, z0, x1, z1, y = 1.25, color) {
    const m = this.tracers[this.tracerIdx++ % this.tracers.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    m.userData = { x0, z0, x1, z1, y, len, prog: 0, life: 1 };
    m.material.color.copy(color || new THREE.Color(4, 2.6, 1.2));
    m.visible = true;
    this._placeTracer(m);
  }

  _placeTracer(m) {
    const u = m.userData;
    const head = Math.min(u.len, u.prog);
    const tail = Math.max(0, head - 3.5);
    const dx = (u.x1 - u.x0) / (u.len || 1), dz = (u.z1 - u.z0) / (u.len || 1);
    m.position.set(u.x0 + dx * head, u.y, u.z0 + dz * head);
    m.rotation.set(0, Math.atan2(dx, dz), 0);
    m.scale.set(0.09, 1, Math.max(0.01, head - tail));
  }

  _buildSparks() {
    const N = 600;
    this.sparkN = N;
    this.sparkPos = new Float32Array(N * 3);
    this.sparkVel = new Float32Array(N * 3);
    this.sparkLife = new Float32Array(N);
    this.sparkCol = new Float32Array(N * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    this.sparkGeo = g;
    const mat = new THREE.PointsMaterial({ size: 0.11, map: this.glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.sparks = new THREE.Points(g, mat);
    this.sparks.frustumCulled = false;
    this.scene.add(this.sparks);
    this.sparkIdx = 0;
  }

  burst(x, y, z, n, opt = {}) {
    const col = opt.color || [5, 3, 1.2];
    const spd = opt.speed || 5;
    for (let i = 0; i < n; i++) {
      const k = this.sparkIdx++ % this.sparkN;
      this.sparkPos.set([x, y, z], k * 3);
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 0.9 + 0.2;
      const s = spd * (0.3 + Math.random());
      let vx = Math.cos(a) * s, vz = Math.sin(a) * s;
      if (opt.dirX !== undefined) { vx = vx * 0.5 + opt.dirX * s; vz = vz * 0.5 + opt.dirZ * s; }
      this.sparkVel.set([vx, up * s, vz], k * 3);
      this.sparkLife[k] = 0.25 + Math.random() * (opt.life || 0.45);
      const f = 0.6 + Math.random() * 0.6;
      this.sparkCol.set([col[0] * f, col[1] * f, col[2] * f], k * 3);
    }
  }

  _buildFlashes() {
    this.flashes = [];
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flashTex, color: new THREE.Color(3, 2.2, 1.4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
      s.visible = false;
      s.userData.life = 0;
      this.scene.add(s);
      this.flashes.push(s);
    }
    // 총구 불빛 (공유 2개)
    this.flashLights = [];
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xffb070, 0, 10, 2);
      this.scene.add(l);
      this.flashLights.push(l);
    }
    this.flashIdx = 0;
  }

  muzzle(x, y, z, big = false) {
    const s = this.flashes[this.flashIdx % this.flashes.length];
    const l = this.flashLights[this.flashIdx % this.flashLights.length];
    this.flashIdx++;
    s.position.set(x, y, z);
    s.material.rotation = Math.random() * Math.PI;
    const sc = big ? 1.4 : 0.85;
    s.scale.set(sc, sc, sc);
    s.visible = true;
    s.userData.life = 0.05;
    l.position.set(x, y + 0.3, z);
    l.intensity = big ? 90 : 55;
    l.userData.life = 0.06;
  }

  addShake(v) { this.shake = Math.min(1.2, this.shake + v); }

  update(dt, center) {
    this.time += dt;
    this.rainMat.uniforms.uTime.value = this.time;
    this.rainMat.uniforms.uCenter.value.copy(center);
    this.splashMat.uniforms.uTime.value = this.time;
    this.splashMat.uniforms.uCenter.value.copy(center);
    this.splashMat.uniforms.uScale.value = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y * 0.9;
    this.final.uniforms.uTime.value = this.time;

    for (const m of this.tracers) {
      if (!m.visible) continue;
      const u = m.userData;
      u.prog += dt * 140;
      if (u.prog - 3.5 > u.len) { m.visible = false; continue; }
      this._placeTracer(m);
    }
    for (const s of this.flashes) {
      if (!s.visible) continue;
      s.userData.life -= dt;
      if (s.userData.life <= 0) s.visible = false;
    }
    for (const l of this.flashLights) {
      if (l.intensity <= 0) continue;
      l.userData.life -= dt;
      if (l.userData.life <= 0) l.intensity = 0;
      else l.intensity *= 0.7;
    }
    const P = this.sparkPos, V = this.sparkVel, L = this.sparkLife, C = this.sparkCol;
    for (let i = 0; i < this.sparkN; i++) {
      if (L[i] <= 0) continue;
      L[i] -= dt;
      V[i * 3 + 1] -= 14 * dt;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
      if (P[i * 3 + 1] < 0.02) { P[i * 3 + 1] = 0.02; V[i * 3 + 1] *= -0.3; V[i * 3] *= 0.6; V[i * 3 + 2] *= 0.6; }
      if (L[i] <= 0) { P[i * 3 + 1] = -100; C[i * 3] = C[i * 3 + 1] = C[i * 3 + 2] = 0; }
      else { C[i * 3] *= 0.96; C[i * 3 + 1] *= 0.93; C[i * 3 + 2] *= 0.9; }
    }
    this.sparkGeo.attributes.position.needsUpdate = true;
    this.sparkGeo.attributes.color.needsUpdate = true;
    this.shake = Math.max(0, this.shake - dt * 3.5);
  }

  render() { this.composer.render(); }
}

// 손전등 빛줄기 (빗속에서 보이는 원뿔)
export function makeBeam() {
  const geo = new THREE.ConeGeometry(2.6, 11, 32, 1, true);
  geo.translate(0, -5.5, 0);
  geo.rotateX(-Math.PI / 2); // 꼭짓점이 원점, +Z 방향으로 퍼짐
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0.85, 0.9, 1.0) }, uStrength: { value: 0.16 } },
    vertexShader: `
      varying float vD; varying vec3 vN; varying vec3 vV;
      void main(){
        vD = clamp(position.z / 11.0, 0.0, 1.0);
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uStrength;
      varying float vD; varying vec3 vN; varying vec3 vV;
      void main(){
        float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float a = (1.0 - vD) * (1.0 - vD) * f * uStrength;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}
