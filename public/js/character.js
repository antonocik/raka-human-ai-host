import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LipSync } from './lipsync.js';

const D2R = Math.PI / 180;
const MAX_AIM = 105 * D2R;
const clamp = THREE.MathUtils.clamp;

/** Expression presets: smile weight plus a head pose the model can act out. */
const EMOTES = {
  neutral: { smile: 0.04, head: [0, 0, 0] },
  warm: { smile: 0.34, head: [-1, 0, 2.5] },
  curious: { smile: 0.12, head: [-4, 0, -6] },
  thinking: { smile: 0.0, head: [-6, 8, -5] },
  confident: { smile: 0.28, head: [2.5, 0, 0] },
  surprised: { smile: 0.16, head: [-7, 0, 0] },
  apologetic: { smile: 0.0, head: [5, -3, 3] },
  excited: { smile: 0.62, head: [-2, 0, -2] },
  skeptical: { smile: 0.0, head: [3, 6, 9] },
  proud: { smile: 0.44, head: [3, 0, -2] },
};

/**
 * Gestures are authored as world-space aim directions, not joint Euler angles, so the
 * same definition works on any humanoid rig. [x, y, z] points from the joint outward.
 * `s` is the side sign of that arm in world space (+1 for the arm on +X).
 */
const GESTURES = {
  idle: { duration: 0 },
  listen: { duration: 0, head: [-2, 0, 3], arms: 'relaxed' },
  wave: {
    duration: 2600,
    arms: {
      right: (s) => ({ upper: [0.82 * s, -0.28, 0.24], fore: [0.2 * s, 1, 0.22], oscillate: 'hand' }),
    },
    head: [-2, 0, -4],
  },
  explain: {
    duration: 2400,
    arms: {
      right: (s) => ({ upper: [0.44 * s, -0.6, 0.5], fore: [0.12 * s, 0.5, 0.86], oscillate: 'beat' }),
      left: (s) => ({ upper: [0.3 * s, -0.9, 0.2], fore: [0.16 * s, -0.75, 0.5] }),
    },
  },
  point: {
    duration: 2200,
    arms: {
      right: (s) => ({ upper: [0.5 * s, -0.45, 0.62], fore: [0.3 * s, 0.2, 0.95] }),
    },
    head: [0, -6, 0],
  },
  think: {
    duration: 2600,
    arms: {
      right: (s) => ({ upper: [0.26 * s, -0.82, 0.2], fore: [0.08 * s, 0.62, 0.42] }),
    },
    head: [-7, 10, -6],
  },
  nod: {
    duration: 1500,
    head: [0, 0, 0],
    nod: true,
  },
  shrug: {
    duration: 2100,
    arms: {
      right: (s) => ({ upper: [0.8 * s, -0.4, 0.28], fore: [0.86 * s, -0.06, 0.5] }),
      left: (s) => ({ upper: [0.8 * s, -0.4, 0.28], fore: [0.86 * s, -0.06, 0.5] }),
    },
    shoulders: 8,
    head: [0, 0, -6],
  },
  present: {
    duration: 2800,
    arms: {
      right: (s) => ({ upper: [0.46 * s, -0.7, 0.5], fore: [0.3 * s, 0.18, 0.92] }),
      left: (s) => ({ upper: [0.46 * s, -0.7, 0.5], fore: [0.3 * s, 0.18, 0.92] }),
    },
    head: [-2, 0, 0],
  },
  thumbsup: {
    duration: 2000,
    arms: {
      right: (s) => ({ upper: [0.36 * s, -0.72, 0.4], fore: [0.16 * s, 0.8, 0.45] }),
    },
    head: [1, 0, 0],
  },
};

const IDLE_ARMS = {
  upper: [0.19, -1, 0.1],
  fore: [0.15, -0.86, 0.42],
};

const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);

export class Character {
  constructor(stage, config) {
    this.stage = stage;
    this.config = config;
    this.lipsync = new LipSync();
    this.root = new THREE.Group();
    stage.scene.add(this.root);

    this.bones = {};
    this.restQ = {};
    this.parentQuat = {};
    this.restDir = {};
    this.aim = { armL: new THREE.Vector3(), armR: new THREE.Vector3(), foreL: new THREE.Vector3(), foreR: new THREE.Vector3() };
    this.aimTarget = { ...this.aim };
    this.morphs = [];
    this.smile = 0;
    this.smileTarget = 0.05;
    this.emoteHead = new THREE.Vector3();
    this.gesture = { name: 'idle', started: 0, duration: 0 };
    this.lookTarget = new THREE.Vector3(0, 1.5, 3);
    this.lookCurrent = new THREE.Vector3(0, 1.5, 3);
    this.saccade = { x: 0, y: 0, next: 0 };
    this.reducedMotion = Boolean(stage.reducedMotion);
    this.ready = false;
    this.mouthPeak = 0;
  }

  async load(url, onProgress) {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url, (event) => {
      if (onProgress && event.total) onProgress(event.loaded / event.total);
    });
    const model = gltf.scene;
    model.updateWorldMatrix(true, true);

    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = this.config.height / (size.y || 1);
    model.scale.setScalar(scale);
    model.updateWorldMatrix(true, true);

    const box2 = new THREE.Box3().setFromObject(model);
    model.position.y -= box2.min.y;

    model.traverse((node) => {
      if (node.isMesh || node.isSkinnedMesh) {
        node.castShadow = true;
        node.receiveShadow = false;
        node.frustumCulled = false;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (!material) continue;
          material.envMapIntensity = 0.55;
          if (material.map) material.map.anisotropy = 4;
          if ('roughness' in material) material.roughness = Math.min(1, (material.roughness ?? 1) * 1.05);
          material.needsUpdate = true;
        }
        if (this.config.hide?.includes(node.name)) node.visible = false;
        if (node.morphTargetDictionary) {
          const mouth = node.morphTargetDictionary[this.config.morphs.mouth];
          const smile = node.morphTargetDictionary[this.config.morphs.smile];
          if (mouth !== undefined || smile !== undefined) {
            this.morphs.push({ mesh: node, mouth, smile });
          }
        }
      }
    });

    this.model = model;
    this.root.add(model);
    this.root.position.set(this.config.position.x, this.config.position.y, this.config.position.z);
    this.root.rotation.y = this.config.rotationY ?? 0;

    this.bindBones();
    this.ready = true;
    this.stage.onFrame((dt, elapsed, pointer) => this.update(dt, elapsed, pointer));
    return this;
  }

  bindBones() {
    const wanted = this.config.bones;
    const found = {};
    this.root.traverse((node) => {
      if (!node.isBone) return;
      const name = node.name.includes(':') ? node.name.split(':').pop() : node.name;
      for (const [key, value] of Object.entries(wanted)) {
        if (Array.isArray(value)) {
          if (value.includes(name)) (found[key] ??= []).push(node);
        } else if (name === value) {
          found[key] = node;
        }
      }
    });
    this.bones = found;

    this.root.updateWorldMatrix(true, true);
    const tmpParent = new THREE.Quaternion();
    const tmpPos = new THREE.Vector3();
    for (const [key, bone] of Object.entries(this.bones)) {
      if (Array.isArray(bone)) {
        bone.forEach((b, i) => this.captureBone(`${key}${i}`, b, tmpParent, tmpPos));
        continue;
      }
      this.captureBone(key, bone, tmpParent, tmpPos);
    }

    // Direction each arm segment points at rest, so we can aim it anywhere later.
    for (const [side, armKey, foreKey] of [['L', 'armL', 'foreArmL'], ['R', 'armR', 'foreArmR']]) {
      const arm = this.bones[armKey];
      const fore = this.bones[foreKey];
      if (!arm || !fore) continue;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      arm.getWorldPosition(a);
      fore.getWorldPosition(b);
      this.restDir[armKey] = b.clone().sub(a).normalize();
      const c = new THREE.Vector3();
      const hand = this.bones[side === 'L' ? 'handL' : 'handR'];
      if (hand) {
        hand.getWorldPosition(c);
        this.restDir[foreKey] = c.clone().sub(b).normalize();
      }
      this[`side${side}`] = Math.sign(this.restDir[armKey].x) || (side === 'L' ? 1 : -1);
    }

    const sideL = this.sideL ?? 1;
    const sideR = this.sideR ?? -1;
    this.aimTarget.armL.set(IDLE_ARMS.upper[0] * sideL, IDLE_ARMS.upper[1], IDLE_ARMS.upper[2]).normalize();
    this.aimTarget.armR.set(IDLE_ARMS.upper[0] * sideR, IDLE_ARMS.upper[1], IDLE_ARMS.upper[2]).normalize();
    this.aimTarget.foreL.set(IDLE_ARMS.fore[0] * sideL, IDLE_ARMS.fore[1], IDLE_ARMS.fore[2]).normalize();
    this.aimTarget.foreR.set(IDLE_ARMS.fore[0] * sideR, IDLE_ARMS.fore[1], IDLE_ARMS.fore[2]).normalize();
    for (const key of Object.keys(this.aim)) this.aim[key].copy(this.aimTarget[key]);
  }

  captureBone(key, bone, tmpParent, tmpPos) {
    this.restQ[key] = bone.quaternion.clone();
    this.parentQuat[key] = bone.parent.getWorldQuaternion(tmpParent).clone();
    bone.getWorldPosition(tmpPos);
    this.bones[key] = bone;
  }

  /**
   * Point a limb at a world-space direction. The delta is expressed on top of the rest
   * pose, and `parentDelta` cancels out whatever the parent limb already rotated by so
   * that a forearm lands exactly where it was asked to go.
   */
  aimBone(key, direction, parentDelta = null) {
    const bone = this.bones[key];
    const restDir = this.restDir[key];
    if (!bone || !restDir) return null;
    const target = direction.clone().normalize();
    const angle = restDir.angleTo(target);
    const clamped = angle > MAX_AIM ? restDir.clone().lerp(target, MAX_AIM / angle).normalize() : target;
    let delta = new THREE.Quaternion().setFromUnitVectors(restDir, clamped);
    if (parentDelta) delta = parentDelta.clone().invert().multiply(delta);
    const parent = this.parentQuat[key];
    const local = parent.clone().invert().multiply(delta).multiply(parent);
    bone.quaternion.premultiply(local);
    return delta;
  }

  /** Local-space Euler nudge (degrees), used for spine, head and hands. */
  rotate(key, x, y, z) {
    const bone = this.bones[key];
    if (!bone || (!x && !y && !z)) return;
    bone.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x * D2R, y * D2R, z * D2R, 'YXZ')));
  }

  /** Desktop keeps him clear of the chat dock; on narrow screens he stands centred. */
  layout(narrow) {
    this.root.position.x = narrow ? 0 : this.config.position.x;
    this.root.rotation.y = narrow ? 0 : (this.config.rotationY ?? 0);
  }

  setEmote(name) {
    const emote = EMOTES[name] ?? EMOTES.neutral;
    this.smileTarget = emote.smile;
    this.emoteHead.set(...emote.head);
  }

  playGesture(name) {
    const gesture = GESTURES[name] ?? GESTURES.idle;
    this.gesture = { name, started: performance.now(), duration: gesture.duration || 0 };
  }

  speak(text, { rate = 1 } = {}) {
    this.lipsync.start(text, { rate });
  }

  syncToChar(charIndex) {
    this.lipsync.syncToChar(charIndex);
  }

  stopSpeaking() {
    this.lipsync.stop();
  }

  get speaking() {
    return this.lipsync.speaking;
  }

  setLookTargetFromPointer(pointer) {
    this.lookTarget.set(pointer.x * 2.4, 1.62 - pointer.y * 0.9, 3.2);
  }

  getHeadScreenPosition() {
    if (!this.bones.head) return null;
    const pos = new THREE.Vector3();
    this.bones.head.getWorldPosition(pos);
    pos.y += 0.16;
    return this.toScreen(pos);
  }

  getHandScreenPosition(side = 'R') {
    const bone = this.bones[side === 'L' ? 'handL' : 'handR'];
    if (!bone) return null;
    const pos = new THREE.Vector3();
    bone.getWorldPosition(pos);
    return this.toScreen(pos);
  }

  toScreen(worldPosition) {
    const pos = worldPosition.clone().project(this.stage.camera);
    return {
      x: (pos.x * 0.5 + 0.5) * this.stage.canvas.clientWidth,
      y: (-pos.y * 0.5 + 0.5) * this.stage.canvas.clientHeight,
    };
  }

  /** Where the head should point, in the character's own frame (radians). */
  gazeAngles() {
    if (!this.bones.head) return { yaw: 0, pitch: 0 };
    const headPos = new THREE.Vector3();
    this.bones.head.getWorldPosition(headPos);
    const headLocal = this.root.worldToLocal(headPos.clone());
    const targetLocal = this.root.worldToLocal(this.lookCurrent.clone());
    const dx = targetLocal.x - headLocal.x;
    const dy = targetLocal.y - headLocal.y;
    const dz = Math.max(targetLocal.z - headLocal.z, 0.25);
    return {
      yaw: clamp(Math.atan2(dx, dz), -0.55, 0.55),
      pitch: clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.32, 0.42),
    };
  }

  update(dt, elapsed, pointer) {
    if (!this.ready) return;
    const g = GESTURES[this.gesture.name] ?? GESTURES.idle;
    const now = performance.now();
    const progress = g.duration ? clamp((now - this.gesture.started) / g.duration, 0, 1) : 1;
    const active = this.gesture.name !== 'idle' && progress < 1;
    const envelope = active ? Math.sin(Math.PI * clamp(progress * 1.06, 0, 1)) ** 0.55 : 0;

    if (pointer) this.lookTarget.set(pointer.x * 1.5, 1.58 - pointer.y * 0.55, 3.2);
    const sideL = this.sideL ?? 1;
    const sideR = this.sideR ?? -1;
    const sides = { L: sideL, R: sideR };
    const keys = { L: ['armL', 'foreL'], R: ['armR', 'foreR'] };

    for (const side of ['L', 'R']) {
      const armKey = keys[side][0];
      const foreKey = keys[side][1];
      const base = new THREE.Vector3(IDLE_ARMS.upper[0] * sides[side], IDLE_ARMS.upper[1], IDLE_ARMS.upper[2]).normalize();
      const baseFore = new THREE.Vector3(IDLE_ARMS.fore[0] * sides[side], IDLE_ARMS.fore[1], IDLE_ARMS.fore[2]).normalize();
      let upper = base;
      let fore = baseFore;

      const armName = side === 'L' ? 'left' : 'right';
      const spec = g.arms?.[armName]?.(sides[side]);
      if (spec && envelope > 0.001) {
        upper = new THREE.Vector3(...spec.upper).normalize();
        fore = new THREE.Vector3(...spec.fore).normalize();
        if (spec.oscillate === 'hand' && active) {
          const swing = Math.sin((now - this.gesture.started) / 120);
          fore.x += swing * 0.32 * envelope;
          fore.normalize();
        }
        if (spec.oscillate === 'beat' && active) {
          const beat = Math.sin((now - this.gesture.started) / 260) * (0.12 + this.lipsync.energy * 0.22);
          fore.y += beat * envelope;
          fore.normalize();
        }
        upper.lerp(base, 1 - envelope);
        fore.lerp(baseFore, 1 - envelope);
      }

      // Idle life: breathing sway and a slow weight shift.
      const sway = this.reducedMotion ? 0 : Math.sin(elapsed * 0.7 + (side === 'L' ? 0 : 1.3)) * 0.012;
      upper.x += sway;
      fore.x += sway * 0.5;
      upper.normalize();
      fore.normalize();

      this.aimTarget[armKey].copy(upper);
      this.aimTarget[foreKey].copy(fore);
    }

    const smooth = 1 - Math.exp(-dt * 7);
    for (const key of Object.keys(this.aim)) {
      this.aim[key].lerp(this.aimTarget[key], smooth).normalize();
    }

    for (const [key, bone] of Object.entries(this.bones)) {
      if (Array.isArray(bone)) continue;
      bone.quaternion.copy(this.restQ[key]);
    }

    const deltaArmL = this.aimBone('armL', this.aim.armL);
    const deltaArmR = this.aimBone('armR', this.aim.armR);
    this.aimBone('foreArmL', this.aim.foreL, deltaArmL);
    this.aimBone('foreArmR', this.aim.foreR, deltaArmR);

    // Breathing
    const breath = Math.sin(elapsed * 1.35) * 0.5 + 0.5;
    this.rotate('spine0', -0.6 + breath * 0.8, 0, 0);
    this.rotate('spine1', -0.4 + breath * 0.7, 0, 0);
    this.rotate('spine2', -0.3 + breath * 0.5, 0, 0);
    this.rotate('hips', 0, Math.sin(elapsed * 0.42) * 1.1, Math.sin(elapsed * 0.55) * 0.9);

    if (g.shoulders && envelope > 0) {
      this.rotate('shoulderL', 0, 0, -g.shoulders * envelope);
      this.rotate('shoulderR', 0, 0, g.shoulders * envelope);
    }

    // Gesture head pose + emote head pose + talking head bob
    const talk = this.lipsync.energy;
    const idle = this.reducedMotion ? 0 : 1;
    const bob = Math.sin(elapsed * 8.4) * 0.9 * talk * idle;
    const tilt = Math.sin(elapsed * 3.1) * 0.7 * (0.3 + talk) * idle;
    let headX = this.emoteHead.x + bob;
    let headY = this.emoteHead.y + Math.sin(elapsed * 0.6) * 1.2 * idle;
    let headZ = this.emoteHead.z + tilt;
    if (g.head && envelope > 0) {
      headX += g.head[0] * envelope;
      headY += g.head[1] * envelope;
      headZ += g.head[2] * envelope;
    }
    if (g.nod && active) {
      headX += Math.sin(progress * Math.PI * 3) * 7 * envelope;
    }

    // Gaze: follow the cursor, with saccades and a soft clamp.
    this.lookCurrent.lerp(this.lookTarget, 1 - Math.exp(-dt * 5));
    if (!this.reducedMotion && now > this.saccade.next) {
      this.saccade.x = (Math.random() - 0.5) * 0.16;
      this.saccade.y = (Math.random() - 0.5) * 0.1;
      this.saccade.next = now + 900 + Math.random() * 2200;
    }
    const yawPitch = this.gazeAngles();
    const yaw = yawPitch.yaw;
    const pitch = yawPitch.pitch;
    this.rotate('neck', 1 + pitch * 14, yaw * 12, 0);
    this.rotate('head', headX + pitch * 24, headY + yaw * 30 + this.saccade.x * 8, headZ + this.saccade.y * 8);
    if (this.bones.eyeL) this.rotate('eyeL', pitch * 14 + this.saccade.y * 12, yaw * 20 + this.saccade.x * 16, 0);
    if (this.bones.eyeR) this.rotate('eyeR', pitch * 14 + this.saccade.y * 12, yaw * 20 + this.saccade.x * 16, 0);

    // Mouth
    const open = this.lipsync.update(dt);
    if (open > this.mouthPeak) this.mouthPeak = open;
    const smile = this.smileTarget;
    this.smile += (smile - this.smile) * (1 - Math.exp(-dt * 6));
    for (const entry of this.morphs) {
      if (entry.mouth !== undefined) entry.mesh.morphTargetInfluences[entry.mouth] = clamp(open * 1.15, 0, 1);
      if (entry.smile !== undefined) entry.mesh.morphTargetInfluences[entry.smile] = clamp(this.smile + open * 0.08, 0, 1);
    }

    this.root.position.y = this.config.position.y + (this.reducedMotion ? 0 : Math.sin(elapsed * 1.35) * 0.004);
  }
}
