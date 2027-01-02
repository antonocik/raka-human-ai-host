import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export class Stage {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = options.exposure ?? 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = options.shadows !== false;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0a0b0d, 0.045);

    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
    this.cameraTarget = new THREE.Vector3(0, 1.24, 0);
    this.baseCameraPos = new THREE.Vector3();
    this.pointer = new THREE.Vector2(0, 0);
    this.smoothPointer = new THREE.Vector2(0, 0);

    this.clock = new THREE.Clock();
    this.updaters = [];
    this.frames = 0;
    this.slowFrames = 0;
    this.pixelRatio = this.renderer.getPixelRatio();

    this.buildEnvironment();
    this.buildLights();
    this.buildGround();
    this.resize();

    this.onPointerMove = (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      this.pointer.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
    };
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('resize', () => this.resize());
  }

  buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.28;
    pmrem.dispose();
  }

  buildLights() {
    this.key = new THREE.SpotLight(0xffe2bd, 34, 9, 0.62, 0.8, 1.7);
    this.key.position.set(-1.9, 3.1, 2.3);
    this.key.target.position.set(0, 1.2, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0009;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 3;
    this.key.shadow.camera.near = 0.5;
    this.key.shadow.camera.far = 9;
    this.scene.add(this.key, this.key.target);

    this.rim = new THREE.SpotLight(0x8fb8ff, 48, 10, 0.9, 0.95, 1.3);
    this.rim.position.set(2.4, 2.5, -2.1);
    this.rim.target.position.set(0, 1.15, 0);
    this.scene.add(this.rim, this.rim.target);

    this.fill = new THREE.HemisphereLight(0x2c3644, 0x090a0c, 0.34);
    this.scene.add(this.fill);

    this.bounce = new THREE.PointLight(0xffb066, 2.4, 3.2, 2);
    this.bounce.position.set(0.1, 0.35, 1.1);
    this.scene.add(this.bounce);
  }

  buildGround() {
    const geometry = new THREE.PlaneGeometry(9, 9);
    const material = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.42 });
    this.ground = new THREE.Mesh(geometry, material);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.position.y = 0;
    this.scene.add(this.ground);
  }

  setFraming(framing) {
    this.camera.fov = framing.fov;
    this.baseCameraPos.set(...framing.position);
    this.cameraTarget.set(...framing.target);
    this.camera.updateProjectionMatrix();
    // A tall stage crops the character's arms and a short one dwarfs him, so back the
    // camera off until both fit extents are visible. Roomy stages keep the preset distance.
    const tan = Math.tan((framing.fov * Math.PI) / 360);
    const needed = Math.max(
      (framing.fitHalfWidth ?? 0) / (tan * this.camera.aspect),
      (framing.fitHalfHeight ?? 0) / tan,
    );
    const distance = this.cameraTarget.distanceTo(this.baseCameraPos);
    if (needed > distance) {
      const dir = this.baseCameraPos.clone().sub(this.cameraTarget).normalize();
      this.baseCameraPos.copy(this.cameraTarget).addScaledVector(dir, needed);
    }
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.cameraTarget);
  }

  /**
   * World x-range on the character's plane that the chat dock leaves free. The dock is
   * fixed over the canvas, so the robot has to live left of its edge or it gets cut in half.
   */
  freeBand() {
    const rect = this.canvas.getBoundingClientRect();
    const dock = document.querySelector('.chat');
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    const halfWidth = tan * this.cameraTarget.distanceTo(this.baseCameraPos) * this.camera.aspect;
    const left = this.cameraTarget.x - halfWidth;
    const edge = dock ? dock.getBoundingClientRect().left : rect.right;
    const free = Math.min(1, Math.max(0, (edge - rect.left) / Math.max(rect.width, 1)));
    return { left, right: left + 2 * halfWidth * free };
  }

  resize() {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    const narrow = window.innerWidth < 1100;
    this.setFraming(narrow ? this.options.cameraMobile : this.options.camera);
    this.narrow = narrow;
    this.onResize?.(narrow);
  }

  onFrame(fn) {
    this.updaters.push(fn);
  }

  start() {
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const elapsed = this.clock.elapsedTime;

      const parallax = this.reducedMotion ? 0 : 1;
      this.smoothPointer.lerp(this.pointer, Math.min(1, dt * 3.2));
      this.camera.position.set(
        this.baseCameraPos.x + this.smoothPointer.x * 0.09 * parallax,
        this.baseCameraPos.y - this.smoothPointer.y * 0.05 * parallax,
        this.baseCameraPos.z,
      );
      this.camera.lookAt(this.cameraTarget);

      for (const fn of this.updaters) fn(dt, elapsed, this.smoothPointer);
      this.renderer.render(this.scene, this.camera);
      this.monitor();
    };
    loop();
  }

  /** Drop resolution (then shadows) when the frame budget is blown. */
  monitor() {
    const now = performance.now();
    const delta = now - (this._lastMark ?? now);
    this._lastMark = now;
    this.frames += 1;
    if (this.frames < 40 || this.frames % 20 !== 0) return;

    if (delta > 26) this.slowFrames += 1;
    else this.slowFrames = Math.max(0, this.slowFrames - 1);

    if (this.slowFrames > 3 && this.pixelRatio > 1.25) {
      this.pixelRatio = 1.25;
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
      this.slowFrames = 0;
    } else if (this.slowFrames > 6 && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      this.key.castShadow = false;
      this.slowFrames = 0;
    }
  }
}
