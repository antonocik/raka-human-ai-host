import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root, writeBundle } from './knowledge.mjs';

const outDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

function git(args, fallback = '') {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return fallback;
  }
}

function bytes(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const full = path.join(dir, entry.name);
    return sum + (entry.isDirectory() ? bytes(full) : fs.statSync(full).size);
  }, 0);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.cpSync(publicDir, outDir, { recursive: true });

const bundle = writeBundle(path.join(outDir, 'data', 'knowledge.json'));
const info = {
  name: 'raka-human-ai-host',
  version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
  commit: git(['rev-parse', '--short', 'HEAD'], 'unknown'),
  builtAt: new Date().toISOString(),
  chunks: bundle.chunks,
  issues: bundle.issues,
};
fs.writeFileSync(path.join(outDir, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);

const swPath = path.join(outDir, 'sw.js');
fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8').replaceAll('__BUILD__', info.commit));

const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
const absolute = html.match(/(?:href|src)="\/(?!\/)/g) ?? [];
if (absolute.length) {
  console.error(`build: ${absolute.length} URL absolut tersisa, deploy subpath akan rusak`);
  process.exitCode = 1;
}
if (bundle.issues.length) {
  for (const issue of bundle.issues) console.error(`build: ${issue}`);
  process.exitCode = 1;
}

const kb = (bytes(path.join(outDir, 'data')) / 1024).toFixed(1);
console.log(`build: dist/ siap — ${bundle.chunks} chunk, pengetahuan ${kb} kB, total ${(bytes(outDir) / 1024 / 1024).toFixed(2)} MB (${info.commit})`);
