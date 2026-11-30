import { readFileSync } from 'node:fs';

function readReport(path) {
  const report = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(report?.results) || !report.results.length) {
    throw new Error(`${path} has no benchmark results. Generate it with npm run --silent bench -- --json.`);
  }

  const cases = new Map();
  for (const result of report.results) {
    const { name, nsPerOp } = result ?? {};
    if (typeof name !== 'string' || !name || !Number.isFinite(nsPerOp) || nsPerOp <= 0) {
      throw new Error(`${path} contains a result without a case name or a valid ns/op value.`);
    }
    if (cases.has(name)) throw new Error(`${path} contains duplicate results for "${name}".`);
    cases.set(name, result);
  }
  return { report, cases };
}

try {
  const paths = process.argv.slice(2);
  if (paths.length !== 2) {
    throw new Error('Usage: npm run bench:compare -- baseline.json candidate.json');
  }

  const baseline = readReport(paths[0]);
  const candidate = readReport(paths[1]);
  const differences = ['node', 'platform', 'arch', 'time', 'warmupTime'].filter(
    field => baseline.report[field] !== candidate.report[field],
  );
  if (differences.length) {
    console.warn(`Benchmark settings differ: ${differences.join(', ')}.`);
  }

  const rows = [];
  for (const [name, before] of baseline.cases) {
    const after = candidate.cases.get(name);
    if (!after) continue;
    if (before.frameBytes !== after.frameBytes || before.callsPerSample !== after.callsPerSample) {
      console.warn(`"${name}" has different frame sizes or batch sizes across runs.`);
    }
    const timeSaved = 100 * (before.nsPerOp - after.nsPerOp) / before.nsPerOp;
    rows.push({
      Case: name,
      'Baseline ns/op': before.nsPerOp.toFixed(1),
      'Candidate ns/op': after.nsPerOp.toFixed(1),
      'Time saved': `${timeSaved.toFixed(1)}%`,
      Speedup: `${(before.nsPerOp / after.nsPerOp).toFixed(2)}×`,
    });
  }
  if (!rows.length) throw new Error('The reports have no benchmark case names in common.');
  if (rows.length !== baseline.cases.size || rows.length !== candidate.cases.size) {
    console.warn(`Compared ${rows.length} common cases. Omitted ${baseline.cases.size - rows.length} baseline-only and ${candidate.cases.size - rows.length} candidate-only cases.`);
  }
  console.table(rows);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
