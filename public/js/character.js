import * as THREE from 'three';
import { LipSync } from './lipsync.js';

const D2R = Math.PI / 180;
const MAX_AIM = 105 * D2R;
const clamp = THREE.MathUtils.clamp;

/** Expression presets: warmth weight plus a head pose the robot can act out. */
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

/**
 * Rounded box from a bevelled extrusion: three.js core has no rounded box, and the bevel
 * gives the shell an edge the room light can catch.
 */
function slab(width, height, depth, radius = 0.02) {
  const r = Math.max(0.002, Math.min(radius, width / 2 - 0.002, height / 2 - 0.002));
  const bevel = Math.max(0.002, Math.min(r, depth / 2 - 0.002));
  const w = (width - bevel * 2) / 2;
  const h = (height - bevel * 2) / 2;
  const corner = Math.max(0.002, r - bevel);
  const shape = new THREE.Shape();
  shape.moveTo(-w + corner, -h);
  shape.lineTo(w - corner, -h);
  shape.quadraticCurveTo(w, -h, w, -h + corner);
  shape.lineTo(w, h - corner);
  shape.quadraticCurveTo(w, h, w - corner, h);
  shape.lineTo(-w + corner, h);
  shape.quadraticCurveTo(-w, h, -w, h - corner);
  shape.lineTo(-w, -h + corner);
  shape.quadraticCurveTo(-w, -h, -w + corner, -h);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.002, depth - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 16,
  });
  geometry.center();
  return geometry;
}

const capsule = (radius, length) => new THREE.CapsuleGeometry(radius, length, 4, 16);
const collar = (radius, tube) => new THREE.TorusGeometry(radius, tube, 6, 20);
const tube = (radius, height) => new THREE.CylinderGeometry(radius, radius, height, 20);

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
    this.parts = {};
    this.materials = {};
    this.smile = 0;
    this.smileTarget = 0.05;
    this.emoteHead = new THREE.Vector3();
    this.gesture = { name: 'idle', started: 0, duration: 0 };
    this.lookTarget = new THREE.Vector3(0, 1.5, 3);
    this.lookCurrent = new THREE.Vector3(0, 1.5, 3);
    this.saccade = { x: 0, y: 0, next: 0 };
    this.blink = { at: 0, until: 0 };
    this.reducedMotion = Boolean(stage.reducedMotion);
    this.ready = false;
    this.mouthPeak = 0;
  }

  /** Builds the robot from primitives. Async so `boot()` can await it like any asset load. */
  async load(onProgress) {
    onProgress?.(0.35);
    this.build();
    onProgress?.(1);
    this.ready = true;
    this.stage.onFrame((dt, elapsed, pointer) => this.update(dt, elapsed, pointer));
    return this;
  }

  build() {
    this.model = new THREE.Group();
    this.baseScale = (this.config.height ?? 1.8) / 1.8;
    this.model.scale.setScalar(this.baseScale);
    this.root.add(this.model);

    this.materials = this.createMaterials();

    this.bones.hips = this.joint('Hips', this.model, 0, 0.46, 0);
    this.buildTorso();
    this.buildLegs();
    this.buildArms();
    this.buildHead();
    this.model.updateWorldMatrix(true, true);
    const bounds = new THREE.Box3().setFromObject(this.model);
    this.halfWidth = (bounds.max.x - bounds.min.x) / 2 / this.baseScale;

    this.layout(this.stage.narrow ? null : this.stage.freeBand());

    this.bindRig();
  }

  createMaterials() {
    const palette = this.config.palette ?? {};
    // Lamps are black bodies with an emissive colour: the stage key light is far too
    // bright for a lit colour to stay amber, and a black base leaves only the emissive
    // plus a specular highlight, which is what makes them read as lights, not paint.
    const lamp = (color, intensity) =>
      new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 0.42, metalness: 0 });

    const materials = {
      shell: new THREE.MeshStandardMaterial({ color: palette.shell ?? '#ded8cd', metalness: 0.2, roughness: 0.55 }),
      panel: new THREE.MeshStandardMaterial({ color: palette.panel ?? '#333a42', metalness: 0.7, roughness: 0.38 }),
      chrome: new THREE.MeshStandardMaterial({ color: palette.chrome ?? '#a9b1ba', metalness: 1, roughness: 0.22 }),
      visor: new THREE.MeshStandardMaterial({ color: palette.visor ?? '#07090b', metalness: 0.4, roughness: 0.24 }),
      glow: lamp(palette.glow ?? '#ff9d2e', 1),
      pupil: lamp('#fff1cf', 2),
      accent: lamp(palette.glow ?? '#ff9d2e', 0.75),
      mouth: lamp(palette.glow ?? '#ffab45', 0.6),
    };
    for (const material of Object.values(materials)) {
      if ('envMapIntensity' in material) material.envMapIntensity = 0.9;
    }
    return materials;
  }

  joint(name, parent, x, y, z) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    parent.add(bone);
    return bone;
  }

  mesh(geometry, material, parent, position = [0, 0, 0], rotation = [0, 0, 0]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  }

  buildTorso() {
    const hips = this.bones.hips;
    this.mesh(slab(0.3, 0.18, 0.22, 0.07), this.materials.shell, hips, [0, 0.015, 0]);

    const spine0 = (this.bones.spine0 = this.joint('Spine', hips, 0, 0.1, 0));
    this.mesh(tube(0.1, 0.075), this.materials.panel, spine0);
    this.mesh(slab(0.31, 0.14, 0.23, 0.055), this.materials.shell, spine0, [0, 0.07, 0]);

    const spine1 = (this.bones.spine1 = this.joint('Spine1', spine0, 0, 0.14, 0));
    this.mesh(slab(0.335, 0.125, 0.235, 0.055), this.materials.shell, spine1, [0, 0.062, 0]);

    const spine2 = (this.bones.spine2 = this.joint('Spine2', spine1, 0, 0.12, 0));
    this.mesh(slab(0.38, 0.175, 0.25, 0.075), this.materials.shell, spine2, [0, 0.05, 0]);
    this.mesh(slab(0.22, 0.15, 0.07, 0.035), this.materials.panel, spine2, [0, 0.04, -0.13]);
    this.mesh(collar(0.052, 0.012), this.materials.accent, spine2, [0, 0.05, 0.126]);
    this.mesh(new THREE.CircleGeometry(0.042, 24), this.materials.accent, spine2, [0, 0.05, 0.1255]);
    this.mesh(tube(0.088, 0.04), this.materials.panel, spine2, [0, 0.14, 0]);

    const neck = (this.bones.neck = this.joint('Neck', spine2, 0, 0.16, 0));
    this.mesh(tube(0.042, 0.1), this.materials.chrome, neck, [0, 0.05, 0]);
    this.mesh(tube(0.05, 0.028), this.materials.panel, neck, [0, 0.014, 0]);

    this.bones.head = this.joint('Head', neck, 0, 0.14, 0);
  }

  buildLegs() {
    for (const side of ['L', 'R']) {
      const sign = side === 'L' ? 1 : -1;
      const name = side === 'L' ? 'Left' : 'Right';

      const thigh = this.joint(`${name}UpLeg`, this.bones.hips, sign * 0.085, 0, 0);
      this.bones[`leg${side}`] = thigh;
      this.mesh(capsule(0.062, 0.046), this.materials.shell, thigh, [0, -0.085, 0]);
      this.mesh(tube(0.066, 0.05), this.materials.panel, thigh, [0, -0.17, 0]);

      const shin = this.joint(`${name}Leg`, thigh, 0, -0.17, 0);
      this.bones[`shin${side}`] = shin;
      this.mesh(capsule(0.052, 0.081), this.materials.shell, shin, [0, -0.09, 0]);

      const foot = this.joint(`${name}Foot`, shin, 0, -0.185, 0);
      this.bones[`foot${side}`] = foot;
      this.mesh(tube(0.056, 0.035), this.materials.chrome, shin, [0, -0.185, 0]);
      this.mesh(slab(0.145, 0.105, 0.26, 0.04), this.materials.shell, foot, [0, -0.0525, 0.045]);
      this.mesh(slab(0.108, 0.04, 0.06, 0.015), this.materials.panel, foot, [0, -0.072, 0.16]);
    }
  }

  buildArms() {
    for (const side of ['L', 'R']) {
      const sign = side === 'L' ? 1 : -1;
      const name = side === 'L' ? 'Left' : 'Right';

      const shoulder = this.joint(`${name}Shoulder`, this.bones.spine2, sign * 0.16, 0.04, 0);
      this.bones[`shoulder${side}`] = shoulder;
      this.mesh(slab(0.135, 0.115, 0.18, 0.05), this.materials.shell, shoulder, [sign * 0.045, 0.005, 0]);
      this.mesh(tube(0.05, 0.035), this.materials.chrome, shoulder, [sign * 0.09, -0.045, 0], [0, 0, Math.PI / 2]);

      const arm = this.joint(`${name}Arm`, shoulder, sign * 0.075, -0.02, 0);
      this.bones[`arm${side}`] = arm;
      this.mesh(capsule(0.048, 0.14), this.materials.shell, arm, [0, -0.105, 0]);
      this.mesh(tube(0.05, 0.018), this.materials.accent, arm, [0, -0.05, 0]);
      this.mesh(tube(0.052, 0.04), this.materials.chrome, arm, [0, -0.22, 0]);

      const forearm = this.joint(`${name}ForeArm`, arm, 0, -0.22, 0);
      this.bones[`foreArm${side}`] = forearm;
      this.mesh(capsule(0.043, 0.11), this.materials.shell, forearm, [0, -0.095, 0]);
      this.mesh(tube(0.047, 0.03), this.materials.chrome, forearm, [0, -0.195, 0]);

      const hand = this.joint(`${name}Hand`, forearm, 0, -0.2, 0);
      this.bones[`hand${side}`] = hand;
      this.mesh(slab(0.088, 0.085, 0.062, 0.026), this.materials.panel, hand, [0, -0.045, 0]);
      this.mesh(slab(0.07, 0.05, 0.05, 0.016), this.materials.panel, hand, [0, -0.108, 0.004]);
      this.mesh(capsule(0.018, 0.03), this.materials.panel, hand, [sign * 0.05, -0.04, 0.012], [0, 0, sign * 0.5]);
    }
  }

  buildHead() {
    const head = this.bones.head;
    this.mesh(slab(0.29, 0.25, 0.26, 0.085), this.materials.shell, head, [0, 0.075, 0]);
    this.mesh(slab(0.185, 0.05, 0.21, 0.028), this.materials.panel, head, [0, -0.035, 0.005]);
    this.mesh(slab(0.235, 0.13, 0.06, 0.05), this.materials.visor, head, [0, 0.072, 0.105]);

    const eyes = (this.parts.eyes = new THREE.Group());
    eyes.position.set(0, 0.098, 0.13);
    head.add(eyes);
    const pupils = (this.parts.pupils = new THREE.Group());
    eyes.add(pupils);
    for (const sign of [1, -1]) {
      this.mesh(slab(0.054, 0.038, 0.014, 0.015), this.materials.glow, eyes, [sign * 0.058, 0, 0]);
      this.mesh(slab(0.022, 0.022, 0.012, 0.01), this.materials.pupil, pupils, [sign * 0.058, 0, 0.008]);
    }

    this.parts.mouth = this.mesh(slab(0.1, 0.018, 0.014, 0.008), this.materials.mouth, head, [0, 0.033, 0.131]);

    for (const sign of [1, -1]) {
      this.mesh(tube(0.052, 0.042), this.materials.panel, head, [sign * 0.145, 0.068, 0.004], [0, 0, Math.PI / 2]);
      this.mesh(collar(0.05, 0.009), this.materials.accent, head, [sign * 0.166, 0.068, 0.004], [0, Math.PI / 2, 0]);
    }

    this.mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.02, 16), this.materials.panel, head, [0, 0.197, -0.03]);
    this.mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.1, 10), this.materials.chrome, head, [0, 0.245, -0.03]);
    this.mesh(new THREE.SphereGeometry(0.021, 16, 12), this.materials.accent, head, [0, 0.298, -0.03]);
  }

  /** Captures the rest pose that the gesture maths rotates away from. */
  bindRig() {
    this.model.updateWorldMatrix(true, true);
    const worldQuat = new THREE.Quaternion();
    for (const [key, bone] of Object.entries(this.bones)) {
      this.restQ[key] = bone.quaternion.clone();
      this.parentQuat[key] = bone.parent.getWorldQuaternion(worldQuat).clone();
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
  /** True when a viewport point lands on the robot's own geometry. */
  pick(clientX, clientY) {
    const rect = this.stage.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.pickRay ??= new THREE.Raycaster();
    this.pickRay.setFromCamera(
      new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      ),
      this.stage.camera,
    );
    return this.pickRay.intersectObject(this.model, true).length > 0;
  }

  rotate(key, x, y, z) {
    const bone = this.bones[key];
    if (!bone || (!x && !y && !z)) return;
    bone.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x * D2R, y * D2R, z * D2R, 'YXZ')));
  }

  /**
   * Desktop centres the robot in the band left of the chat dock, shrinking him when that
   * band is narrower than his shoulders; narrow screens centre him in the whole stage.
   */
  layout(band) {
    const { position } = this.config;
    const span = band ? band.right - band.left : 0;
    const width = this.halfWidth * 2 * this.baseScale;
    const scale = band ? Math.min(1, Math.max(0.7, (span * 0.92) / width)) : 1;
    const drawn = width * scale;
    // The stage paints over the dock, so a floor-sized robot may spill past the dock's edge;
    // keep that overrun on the dock's side instead of pushing him off the canvas.
    const x = band ? band.left + drawn / 2 + Math.max(0, span - drawn) / 2 : 0;
    this.model.scale.setScalar(this.baseScale * scale);
    this.root.position.set(x, position.y, position.z);
    this.root.rotation.y = band ? (this.config.rotationY ?? 0) : 0;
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
    pos.y += 0.28;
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

    for (const [key, bone] of Object.entries(this.bones)) bone.quaternion.copy(this.restQ[key]);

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
    const { yaw, pitch } = this.gazeAngles();
    this.rotate('neck', 1 + pitch * 14, yaw * 12, 0);
    this.rotate('head', headX + pitch * 24, headY + yaw * 30, headZ);

    // Pupils slide across the visor instead of rotating, which is what reads as "looking".
    if (this.parts.pupils) {
      const targetX = clamp(yaw * 0.03 + this.saccade.x * 0.03, -0.014, 0.014);
      const targetY = clamp(-pitch * 0.02 + this.saccade.y * 0.03, -0.008, 0.008);
      const follow = 1 - Math.exp(-dt * 14);
      this.parts.pupils.position.x += (targetX - this.parts.pupils.position.x) * follow;
      this.parts.pupils.position.y += (targetY - this.parts.pupils.position.y) * follow;
    }

    // Mouth: a glowing bar that opens with the lip-sync spring.
    const open = this.lipsync.update(dt);
    if (open > this.mouthPeak) this.mouthPeak = open;
    this.smile += (this.smileTarget - this.smile) * (1 - Math.exp(-dt * 6));

    if (!this.reducedMotion) {
      if (now > this.blink.at) {
        this.blink.at = now + 2200 + Math.random() * 2600;
        this.blink.until = now + 140;
      }
    }
    const blinked = now < this.blink.until ? Math.sin(Math.PI * ((this.blink.until - now) / 140)) : 0;
    if (this.parts.eyes) {
      this.parts.eyes.scale.y = Math.max(0.1, (1 - blinked * 0.9) * (1 - this.smile * 0.22));
    }
    if (this.parts.mouth) {
      this.parts.mouth.scale.set(0.88 + this.smile * 0.3 + open * 0.12, 0.5 + clamp(open, 0, 1.2) * 1.7, 1);
    }
    this.materials.mouth.emissiveIntensity = 0.6 + clamp(open, 0, 1.2) * 1.7;
    this.materials.glow.emissiveIntensity = 1 + this.smile * 0.9;
    this.materials.accent.emissiveIntensity = 0.75 + this.lipsync.energy * 1.2;

    this.root.position.y = this.config.position.y + (this.reducedMotion ? 0 : Math.sin(elapsed * 1.35) * 0.004);
  }
}
