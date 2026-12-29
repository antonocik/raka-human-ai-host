export const config = {
  brand: {
    studio: 'Sagara Studio',
    host: 'Raka',
    role: 'Pemandu',
    email: 'halo@sagara.studio',
  },

  // 'auto' probes the server and falls back to the in-page brain on static hosting.
  transport: 'auto',

  character: {
    // `?v=` escapes browsers that cached the old model as immutable; the server now revalidates.
    model: 'models/raka.glb?v=2',
    height: 1.8,
    // Where the character stands inside the stage, in metres.
    position: { x: -0.58, y: 0, z: 0 },
    rotationY: -0.16,
    // Hide props that fight the brand (hat, beard) — the model ships with them.
    hide: ['Wolf3D_Beard'],
    morphs: { mouth: 'mouthOpen', smile: 'mouthSmile' },
    bones: {
      hips: 'Hips',
      spine: ['Spine', 'Spine1', 'Spine2'],
      neck: 'Neck',
      head: 'Head',
      eyeL: 'LeftEye',
      eyeR: 'RightEye',
      armL: 'LeftArm',
      armR: 'RightArm',
      foreArmL: 'LeftForeArm',
      foreArmR: 'RightForeArm',
      handL: 'LeftHand',
      handR: 'RightHand',
      shoulderL: 'LeftShoulder',
      shoulderR: 'RightShoulder',
      legL: 'LeftUpLeg',
      legR: 'RightUpLeg',
    },
  },

  stage: {
    camera: { fov: 30, position: [0, 1.12, 4.15], target: [0, 1.0, 0] },
    // Portrait framing for narrow screens.
    cameraMobile: { fov: 32, position: [0, 1.12, 4.0], target: [0, 1.0, 0] },
    exposure: 1.12,
    shadows: true,
  },

  suggestions: {
    id: [
      { label: 'Layanan apa saja?', section: 'layanan' },
      { label: 'Berapa biayanya?', section: 'harga' },
      { label: 'Karya terbaik', section: 'karya' },
      { label: 'Cara menghubungi?', section: 'kontak' },
    ],
    en: [
      { label: 'What do you build?', section: 'layanan' },
      { label: 'How much is it?', section: 'harga' },
      { label: 'Best work', section: 'karya' },
      { label: 'How to reach you?', section: 'kontak' },
    ],
  },

  greeting: {
    id: (visitor) =>
      visitor.name
        ? `Selamat datang kembali, ${visitor.name}. Terakhir Anda tertarik pada ${visitor.topics?.[0] ?? 'layanan kami'}. Mau lanjut dari situ?`
        : 'Halo, saya Raka, pemandu di Sagara Studio. Saya bisa menjelaskan layanan, harga, karya, dan tim. Mau mulai dari mana?',
    en: (visitor) =>
      visitor.name
        ? `Welcome back, ${visitor.name}. Last time you were curious about ${visitor.topics?.[0] ?? 'our services'}. Pick up where we left off?`
        : "Hi, I'm Raka, the host at Sagara Studio. I can walk you through services, pricing, work and the team. Where do you want to start?",
  },
};
