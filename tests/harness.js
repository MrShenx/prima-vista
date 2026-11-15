// Minimal test harness that runs both in a browser (tests/index.html) and in a bare
// JavaScript shell such as macOS `jsc -m tests/cli.js`.

const out = typeof console !== 'undefined' && console.log ? (...a) => console.log(...a) : (...a) => print(a.join(' '));

const suites = [];
let current = null;

export function suite(name, fn) {
  current = { name, tests: [] };
  suites.push(current);
  fn();
  current = null;
}

export function test(name, fn) {
  current.tests.push({ name, fn });
}

export function assert(cond, message = 'assertion failed') {
  if (!cond) throw new Error(message);
}

export function equal(actual, expected, message = '') {
  if (actual !== expected) throw new Error(`${message} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`.trim());
}

export function near(actual, expected, tolerance, message = '') {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${message} expected ${expected} ±${tolerance}, got ${actual}`.trim());
  }
}

export async function run(onResult) {
  let passed = 0;
  let failed = 0;
  const failures = [];
  for (const s of suites) {
    for (const t of s.tests) {
      const started = Date.now();
      let error = null;
      try {
        await t.fn();
        passed++;
      } catch (e) {
        failed++;
        error = e;
        failures.push(`${s.name} › ${t.name}: ${e.message}`);
      }
      const row = { suite: s.name, name: t.name, ok: !error, error: error ? error.message : null, ms: Date.now() - started };
      if (onResult) onResult(row);
      else out(`${row.ok ? 'ok  ' : 'FAIL'} ${row.suite} › ${row.name}${row.ok ? '' : ` — ${row.error}`} (${row.ms} ms)`);
    }
  }
  out(`\n${passed} passed, ${failed} failed`);
  return { passed, failed, failures };
}
