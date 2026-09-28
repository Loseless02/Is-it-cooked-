// Fills a big block of RAM with known patterns and reads it back.
// Any value that comes back different means the memory is corrupting data.
// Loops are written out by hand (no per-value function calls) so this stays quick on old CPUs.
const { parentPort, workerData } = require('node:worker_threads');

const mb = workerData.mb;
const passes = workerData.passes ?? 1; // each pass = 2 patterns
let arr;
try {
  arr = new Uint32Array(mb * 262144);
} catch {
  parentPort.postMessage({ type: 'done', error: 'alloc', mb });
  process.exit(0);
}

const n = arr.length;
const total = passes * 2;
let errors = 0;
let writeMs = 0;
let readMs = 0;
let done = 0;

for (let p = 0; p < passes; p++) {
  // Pattern A: address-based hash, catches address-line and stuck-bit faults.
  const seedA = (0xa5a5a5a5 ^ Math.imul(p, 0x9e3779b9)) >>> 0;
  let t = performance.now();
  for (let i = 0; i < n; i++) arr[i] = (Math.imul(i, 2654435761) ^ seedA) >>> 0;
  writeMs += performance.now() - t;
  t = performance.now();
  for (let i = 0; i < n; i++) if (arr[i] !== ((Math.imul(i, 2654435761) ^ seedA) >>> 0)) errors++;
  readMs += performance.now() - t;
  parentPort.postMessage({ type: 'progress', pct: ++done / total });

  // Pattern B: alternating bits (checkerboard), flipped every other pass.
  const even = p % 2 ? 0xaaaaaaaa : 0x55555555;
  const odd = (~even) >>> 0;
  t = performance.now();
  for (let i = 0; i < n; i += 2) {
    arr[i] = even;
    arr[i + 1] = odd;
  }
  writeMs += performance.now() - t;
  t = performance.now();
  for (let i = 0; i < n; i += 2) {
    if (arr[i] !== even) errors++;
    if (arr[i + 1] !== odd) errors++;
  }
  readMs += performance.now() - t;
  parentPort.postMessage({ type: 'progress', pct: ++done / total });
}

const bytes = n * 4 * total;
parentPort.postMessage({
  type: 'done',
  mb,
  passes: total,
  errors,
  seconds: Math.round((writeMs + readMs) / 100) / 10,
  writeGBs: Math.round((bytes / (writeMs / 1000) / 1e9) * 10) / 10,
  readGBs: Math.round((bytes / (readMs / 1000) / 1e9) * 10) / 10,
});
