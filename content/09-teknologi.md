---
id: teknologi
title: Teknologi yang kami pakai
section: hero
tags: teknologi, stack, teknis, webgl, threejs, ai, model, performa, kecepatan, arsitektur
---

# Teknologi yang kami pakai

Raka adalah robot 3D yang dirakit dari geometri primitif three.js dan dirender lewat WebGL,
tanpa bundler, tanpa berkas model, dan tanpa dependensi runtime. Seluruh halaman ini satu
berkas HTML, satu stylesheet, dan modul ES yang dimuat langsung oleh browser.

## Dari mana jawaban Raka berasal?

Jawaban diambil dari dokumen studio dengan pencarian BM25, lalu dirakit menjadi kalimat.
Kalau tidak ada potongan yang cukup relevan, Raka menolak menjawab alih-alih mengarang.
Model bahasa hanya dipakai kalau kuncinya tersedia; semua jalur tetap memakai retrieval dan
guardrail yang sama.

## Apakah bisa dipasang di situs lain?

Bisa. Karakter, panel obrolan, dan protokol direktif dipisahkan sebagai modul, jadi bagian
3D dapat dipakai ulang di halaman lain. Kami menyesuaikan pengetahuan, suara, dan gerak
tubuhnya untuk merek Anda.
