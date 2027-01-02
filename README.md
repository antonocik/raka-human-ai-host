# Raka — pemandu 3D untuk Sagara Studio

Situs agen AI 3D dengan karakter robot: Raka berdiri di halaman, bicara, berkedip, mengikuti kursor, dan menjawab pertanyaan dari basis pengetahuan studio — dengan sumber yang bisa diklik.

![Pratinjau](docs/preview.png)

Dibangun sebagai jawaban atas [antonocik/ronie-3d-ai-website-agent](https://github.com/antonocik/ronie-3d-ai-website-agent): robot dirakit dari geometri three.js dengan 20 sendi bernama, lip-sync yang benar-benar tersinkron, dan otak yang mengambil jawaban dari dokumen studio alih-alih mengarang.

---

## Apa yang bisa dilakukan Raka

| Kemampuan | Cara kerjanya |
| --- | --- |
| **Bicara dengan lip-sync** | Fonem kasar diturunkan dari teks (vokal, plosif, jeda tanda baca) menjadi timeline; tinggi mulut bercahaya di-drive pegas kritis. Saat suara aktif, timeline di-anchor ulang ke `onboundary` per kata. |
| **Mengikuti kursor** | Leher dan kepala di-aim ke titik 3D hasil unproject kursor, lalu pupil bergeser di dalam visor — dengan batas sudut supaya tidak pernah "keluar" dari tubuh. |
| **Menjawab dari dokumen** | Retrieval BM25 (k1 1.35, b 0.72) + boost sinonim per seksi. Jawaban hanya dari potongan yang cocok, dan selalu menyertakan sumber. |
| **Mengaku tidak tahu** | Jika skor teratas di bawah ambang, Raka menolak menjawab dan menawarkan kanal kontak. Tidak ada angka karangan. |
| **Menunjuk halaman** | Direktif `[[action:highlight:harga]]` menggulir dan menyorot seksi yang relevan. `[[action:card:segara]]` memunculkan kartu proyek. |
| **Emosi** | `[[emote:warm]]` menyempitkan mata, menaikkan nyala lampu, dan mengubah pose kepala. |
| **Ingat pengunjung** | Nama, bahasa, dan topik disimpan di `localStorage`, dipakai untuk sapaan kedua. |
| **Bisa diganti otaknya** | Tanpa API key → otak lokal deterministik. Dengan key → OpenAI/Anthropic/DeepSeek, dengan grounding yang sama. |
| **Lanjutan percakapan** | Pertanyaan pendek seperti "kalau yang agen AI?" memakai pertanyaan sebelumnya untuk pencarian, tanpa mengubah kata-kata pengunjung. |
| **Anti angka karangan** | Setiap angka di jawaban model dicocokkan dengan konteks. Kalau tidak ada, jawaban diganti versi lokal yang grounded. |
| **Bisa dioperasikan** | `/api/metrics` berisi hitungan permintaan, guard, fallback, dan latensi p50/p95. Setiap respons punya `X-Request-Id`. |
| **Aksesibel** | Tautan lewati-konten, region live terpisah, status `aria-busy`, dan mode gerak minim. |

## Yang lebih baik dibanding versi Ronie

| Aspek | Ronie (referensi) | Raka |
| --- | --- | --- |
| Karakter | Robot primitif tanpa sendi bernama | Robot dari geometri dengan 20 sendi bernama, visor, mata dan mulut bercahaya, gerak per sendi |
| Lip-sync | Skala Y acak saat audio diputar | Timeline fonem + pegas kritis + sinkronisasi `onboundary`; teruji unit |
| Pengetahuan | Satu system prompt panjang | 41 chunk bertanda seksi, BM25, boost seksi, ekstraksi kalimat |
| Sumber jawaban | Tidak ada | Chip sumber yang bisa diklik ke seksi asal |
| Ketidakpastian | Mengarang | Ambang skor → penolakan eksplisit |
| Bahasa | Inggris | Indonesia + Inggris, terdeteksi otomatis dan diingat |
| Aksi | Teks saja | Highlight seksi, kartu proyek, mailto, buka karya |
| Tata letak | Kanvas penuh | Komposisi dua kolom yang sadar ruang chat, plus tata letak ponsel |
| Pengujian | Tidak ada | 105 tes (`node --test`), tanpa dependensi |

## Menjalankan

```bash
npm start          # http://localhost:12000
npm test           # 101 tes
```

Butuh Node 20+. Tidak ada dependensi runtime; three.js di-vendor di `public/vendor/three/`.

Situs ini juga berjalan tanpa server sama sekali di GitHub Pages: otak retrieval dan jawaban lokal ikut dikirim ke browser sebagai modul ESM.


### Memakai model bahasa sungguhan

```bash
# endpoint bergaya OpenAI (OpenAI, DeepSeek, Groq, Ollama-compatible proxy)
LLM_PROVIDER=openai LLM_API_KEY=sk-... LLM_BASE_URL=https://api.openai.com/v1 npm start
# Gemini
LLM_PROVIDER=gemini GEMINI_API_KEY=... npm start
# Ollama di mesin sendiri
LLM_PROVIDER=ollama OLLAMA_URL=http://127.0.0.1:11434 OLLAMA_MODEL=llama3.1 npm start
```

Tanpa key, server otomatis jatuh ke `local`: jawaban dirakit dari kalimat yang paling relevan di dokumen. Semua jalur memakai retrieval, guardrail, dan verifikasi angka yang sama.

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `12000` | Port HTTP |
| `LLM_PROVIDER` | `auto` | `auto`, `local`, `openai`, `gemini`, `ollama` |
| `LLM_API_KEY` | — | Kunci untuk endpoint bergaya OpenAI |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Endpoint chat completions |
| `LLM_MODEL` | `gpt-4o-mini` | Nama model untuk endpoint itu |
| `GEMINI_API_KEY` | — | Kunci Google AI Studio |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Nama model Gemini |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Alamat Ollama |
| `OLLAMA_MODEL` | `llama3.1` | Nama model Ollama |
| `RATE_LIMIT` | `20` | Pesan per IP per menit (nilai di `server/index.mjs`) |

## Deploy statis (GitHub Pages)

```bash
npm run knowledge   # tulis ulang public/data/knowledge.json
npm run build       # hasil situs di dist/
npm run preview     # cek dist/ di http://localhost:12000/raka-human-ai-host/
```

Versi live: <https://antonocik.github.io/raka-human-ai-host/>

Tanpa `/api`, `transport.js` gagal memanggil health check lalu memakai otak lokal di halaman. Semua URL aset relatif supaya aman di subpath. Service worker menyimpan app shell, `knowledge.json`, dan model sehingga kunjungan kedua tidak mengunduh ulang.

## Arsitektur

```mermaid
flowchart LR
  subgraph Browser
    UI[ui.js<br/>panel chat] --> AG[agent.js<br/>orkestrasi]
    AG --> DIR[directives.js<br/>parser streaming]
    DIR --> CH[character.js<br/>rig + emosi]
    DIR --> ACT[actions<br/>highlight / kartu]
    AG --> VO[voice.js<br/>TTS + STT]
    VO --> CH
    LS[lipsync.js] --> CH
    MEM[memory.js<br/>localStorage] --> AG
  end

  AG -- POST /api/chat --> SRV[index.mjs]
  SRV --> BR[brain.mjs<br/>persona + guardrail]
  BR --> RT[retrieval.mjs<br/>BM25 + sinonim seksi]
  RT --> KB[(content/*.md<br/>44 chunk)]
  BR -.->|opsional| LLM[OpenAI / Anthropic / DeepSeek]
  SRV -- SSE --> AG
```

### Struktur berkas

```
content/             dokumen pengetahuan (front-matter + markdown)
server/
  index.mjs          HTTP, SSE, static, rate limit, CSP, kompresi, metrik
  brain.mjs          persona, guardrail, retrieval→jawaban, direktif, verifikasi
  retrieval.mjs      indeks BM25, tokenizer, sinonim seksi, validasi konten
  metrics.mjs        penghitung permintaan dan jendela latensi
  base-path.mjs      normalisasi prefix untuk pratinjau subpath
scripts/             build-knowledge.mjs, build.mjs, knowledge.mjs
public/data/         knowledge.json hasil generate dari content/
public/
  index.html         markup halaman
  css/app.css        sistem desain (gelap, aksen amber)
  js/
    config.js        semua angka yang bisa diubah
    stage.js         renderer, kamera, cahaya, loop
    character.js     pemuatan GLB, rig, animasi prosedural, lip-sync
    lipsync.js       timeline fonem + pemain pegas
    voice.js         TTS/STT + deteksi dukungan
    directives.js    parser `[[...]]` yang tahan chunk terpotong
    agent.js         kirim pesan, konsumsi SSE, jalankan aksi
    ui.js            panel chat, sumber, status
    memory.js        nama, bahasa, topik
    projects.js      kartu proyek
    segmenter.js     pemecah kalimat untuk TTS (desimal, surel, singkatan)
    preferences.js   deteksi gerak minim + teks pengumuman
    transport.js     pilih /api/chat atau otak browser, plus fallback
    kb.js            muat knowledge.json, bangun indeks di browser
    local-brain.js   jawaban lokal dengan kontrak event yang sama
    links.js         ?ask= dan tautan yang bisa dibagikan
    core/            retrieval-core + brain-core (dipakai server dan browser)
    sw.js            cache app shell
    main.js          perakitan
tests/               105 tes node:test
```

## Cara lip-sync bekerja

1. `buildTimeline(teks)` memecah teks per kata, memperkirakan bukaan dari vokal (`a` 0.95, `i` 0.72, `u` 0.6, `m` 0.02), menyisipkan glottal untuk plosif, dan jeda untuk `,` `.` `?`.
2. `LipSync.update(dt)` mencari segmen pada waktu sekarang, mengalikan bukaan dengan kurva `sin` supaya mulut menutup di akhir suku kata, lalu menjalankan pegas kritis (k 320, ζ 0.85).
3. `Character` memakai nilai itu untuk tinggi dan nyala mulut bercahaya di visor, menyempitkan mata saat emote hangat, dan menggerakkan pupil mengikuti kursor.
4. Kalau TTS tersedia, `SpeechSynthesisUtterance.onboundary` memanggil `syncToChar(index)`, sehingga mulut mengikuti kata yang benar-benar diucapkan mesin suara.

`?debug=1` menampilkan HUD: jumlah sendi, bukaan mulut, dan puncaknya.

## Basis pengetahuan

Setiap berkas di `content/` diawali front-matter:

```markdown
---
id: harga
title: Harga dan paket
section: harga
tags: harga, biaya, tarif, paket
---
```

`section` menentukan boost sinonim (`"berapa biayanya"` → seksi `harga`), `tags` menambah bobot, dan `title` dipakai sebagai judul sumber. Menambah berkas baru cukup: server membangun ulang indeks saat start.

## Protokol direktif

Model (atau otak lokal) menulis direktif di dalam teks jawaban:

```
[[emote:warm]] [[gesture:wave]] [[action:highlight:layanan]] Halo! ...
```

Parser menahannya sampai tag tertutup, jadi tidak pernah bocor ke layar walaupun tag terpotong antar-chunk SSE. Nilai di luar kosakata dibuang di server (`sanitizeDirectives`).

## API

| Rute | Isi |
| --- | --- |
| `POST /api/chat` | SSE: `meta` → `delta`* → `stats` → `done`. Bisa juga mengirim `replace` kalau jawaban model tidak grounded. |
| `GET /api/health` | Jumlah chunk, sebaran seksi, masalah front-matter, dan rantai provider. |
| `GET /api/metrics` | Hitungan permintaan, guard, fallback grounding, serta latensi p50/p95. |

## Keamanan

- Guardrail menolak upaya prompt injection sebelum menyentuh model.
- Jawaban di bawah ambang skor ditolak, bukan dikarang.
- Angka yang tidak ada di konteks menggagalkan jawaban model dan diganti jawaban lokal.
- Rate limit per IP, body maksimum 32 KB, path traversal ditolak.
- CSP dengan nonce per permintaan (import map inline), `frame-ancestors 'none'`, `nosniff`, dan `permissions-policy` yang hanya mengizinkan mikrofon.
- Tidak ada API key di klien; kunci hanya di server.

## Sepuluh tahap pengembangan

1. **Retrieval** — bonus frasa dan skor keyakinan 0..1.
2. **Direktif streaming** — kosakata di luar rig disaring di server, tahan chunk terpotong.
3. **Konteks lanjutan** — pertanyaan pendek mewarisi topik sebelumnya untuk pencarian.
4. **Verifikasi grounding** — angka karangan menggagalkan jawaban dan diganti versi lokal.
5. **Integritas konten** — front-matter, seksi, dan id divalidasi; dua dokumen baru.
6. **Pemecah kalimat** — TTS tidak lagi terpotong di `Rp 1.5`, surel, atau `Jl.`
7. **Aksesibilitas** — lewati-konten, region live, focus ring, gerak minim.
8. **Observabilitas** — metrik, request id, log per percakapan.
9. **Header keamanan** — CSP nonce, referrer, permissions, COOP.
10. **Pengiriman** — ETag/304, gzip/brotli, HEAD yang benar.

## Dua belas tahap berikutnya

11. **Retrieval core bersama** — tokenizer dan BM25 dipakai server dan browser.
12. **Brain core bersama** — persona, guardrail, grounding satu sumber.
13. **Bundel pengetahuan** — `knowledge.json` dengan tes anti-basi.
14. **Otak browser** — jawaban lokal dengan kontrak event SSE.
15. **Transport adaptif** — pilih server atau browser, fallback saat offline.
16. **Path relatif** — aman di subpath `/raka-human-ai-host/`.
17. **Build statis** — `dist/` dengan `build-info.json`.
18. **Pratinjau base path** — server lokal meniru Pages.
19. **PWA** — manifest dan service worker.
20. **Tautan tanya** — `?ask=` dan tombol salin tautan.
21. **SEO statis** — canonical, OG/Twitter, JSON-LD, sitemap.
22. **Deploy Pages** — situs live dan dokumentasi.

## Lisensi dan kredit

Kode: MIT. Robot Raka dirakit dari geometri three.js di dalam repo ini. three.js: MIT.
