import { bundlePath, writeBundle } from './knowledge.mjs';

const bundle = writeBundle();
console.log(`knowledge: ${bundle.docs.length} dokumen, ${bundle.chunks} chunk -> ${bundlePath}`);
if (bundle.issues.length) {
  for (const issue of bundle.issues) console.error(`  ! ${issue}`);
  process.exitCode = 1;
}
