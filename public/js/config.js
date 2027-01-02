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
    // The robot is assembled from three.js primitives at runtime, so there is no model to load.
    // It stands 1.42 m as built; 1.8 keeps the on-screen size the old 1.8 m GLB had.
    height: 1.8,
    // Ground offset in metres; x is decided at layout time so the robot always sits in
    // the band the chat dock leaves free.
    position: { y: 0, z: 0 },
    rotationY: -0.16,
    // Shell, joints, visor, and the amber light in the eyes, mouth and chest.
    palette: {
      shell: '#ded8cd',
      panel: '#333a42',
      chrome: '#a9b1ba',
      visor: '#07090b',
      glow: '#ff9d2e',
    },
  },

  stage: {
    // `fitHalf*` are the world half-extents the stage must show, so a tall window backs
    // the camera off instead of cropping the arms, and a short one stops dwarfing him.
    camera: { fov: 30, position: [0, 0.9, 4.15], target: [0, 0.78, 0], fitHalfWidth: 0.98, fitHalfHeight: 1.0 },
    // Portrait framing for narrow screens.
    cameraMobile: { fov: 32, position: [0, 0.9, 4.0], target: [0, 0.78, 0], fitHalfWidth: 0.7, fitHalfHeight: 0.95 },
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
