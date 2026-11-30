import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Bench } from 'tinybench';
import { datasets } from './datasets.mjs';

const { values } = parseArgs({
  options: {
    codec: { type: 'string' },
    filter: { type: 'string' },
    time: { type: 'string', default: '750' },
    json: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

if (values.help) {
  console.log(`npm run bench -- [options]
  --codec <file>   Benchmark a different c.js that exports the codec
  --filter <regex> Run matching case names (for example, "^serialize:")
  --time <ms>      Measurement time per case in milliseconds (default 750)
  --json           Write machine-readable results
  --help           Show this help`);
  process.exit(0);
}

const time = Number(values.time);
if (!Number.isSafeInteger(time) || time <= 0) {
  throw new Error('--time must be a positive integer in milliseconds');
}

const filter = new RegExp(values.filter ?? '', 'i');
const codec = values.codec ? pathToFileURL(resolve(values.codec)) : new URL('../c.js', import.meta.url);
const { serialize, deserialize } = await import(codec);
if (typeof serialize !== 'function' || typeof deserialize !== 'function') {
  throw new Error('The codec must export serialize and deserialize functions');
}

const warmupTime = 250;
const bench = new Bench({ time, warmupTime, throws: true });
const cases = [];

function addCase(name, run, { frame, batchSize = 1 }, expected) {
  if (!filter.test(name)) return;
  cases.push({ name, frameBytes: frame.byteLength, batchSize });
  let result;
  bench.add(name, () => {
    for (let i = 0; i < batchSize; i++) result = run();
  }, {
    async: false,
    afterAll() {
      assert.deepEqual(result, expected, name);
    },
  });
}

for (const dataset of datasets) {
  const { name, frame, input, expected = input } = dataset;
  if (input !== undefined) {
    addCase(`serialize: ${name}`, () => serialize(input), dataset, frame);
  }
  addCase(`deserialize: ${name}`, () => deserialize(frame), dataset, expected);
}
if (!cases.length) throw new Error(`No benchmark cases match "${values.filter}"`);

bench.runSync();

const results = bench.tasks.map((task, index) => {
  const { latency } = task.result;
  const { name, frameBytes, batchSize } = cases[index];
  const nsPerOp = latency.mean * 1_000_000 / batchSize;
  return {
    name,
    frameBytes,
    nsPerOp,
    opsPerSecond: 1_000_000_000 / nsPerOp,
    relativeMarginOfErrorPct: latency.rme,
    samples: task.runs,
    callsPerSample: batchSize,
  };
});

const runtime = { node: process.version, platform: process.platform, arch: process.arch };
const codecPath = fileURLToPath(codec);
if (values.json) {
  console.log(JSON.stringify({ codec: codecPath, ...runtime, time, warmupTime, results }, null, 2));
} else {
  console.log(`Node.js ${runtime.node} (${runtime.platform}/${runtime.arch}), ${time} ms per case after ${warmupTime} ms warmup`);
  console.log(codecPath);
  console.table(results.map(({ name, frameBytes, nsPerOp, opsPerSecond, relativeMarginOfErrorPct, samples }) => ({
    Case: name,
    'Frame bytes': frameBytes,
    'Mean ns/op': Math.round(nsPerOp),
    'Ops/s': Math.round(opsPerSecond),
    'RME %': relativeMarginOfErrorPct.toFixed(2),
    Samples: samples,
  })));
}
