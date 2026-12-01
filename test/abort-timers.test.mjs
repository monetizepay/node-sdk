// An aborted wait must not keep the process alive: the default sleep clears its timer on abort.
// Each case runs in a child process with the real default sleep and a fake fetch, aborts during a
// long wait, and must exit well before that wait would have ended.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const dist = new URL('../dist/esm/index.js', import.meta.url).href;

function runChild(body) {
  const script = `
    import { MonetizePay } from ${JSON.stringify(dist)};
    const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
      status, headers: { 'content-type': 'application/json', ...headers },
    });
    const started = Date.now();
    ${body}
    console.log(JSON.stringify({ code: error?.code ?? null, ms: Date.now() - started }));
  `;
  const begun = Date.now();
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
  return { ...child, wallMs: Date.now() - begun };
}

test('advanceAndWait: an abort during a 60 s poll wait ends the process at once', () => {
  const child = runChild(`
    const fetch = async () => json(200, { object: 'test_helpers.test_clock', id: 'clock_1', status: 'advancing', frozen_time: 1 });
    const mp = new MonetizePay('zp_test_abort', { fetch });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const error = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { pollMs: 60_000, timeoutMs: 600_000, signal: controller.signal }).catch((e) => e);
  `);
  assert.equal(child.status, 0, child.stderr);
  const out = JSON.parse(child.stdout.trim());
  assert.equal(out.code, 'test_clock_wait_aborted');
  assert.ok(child.wallMs < 10_000, `process lived ${child.wallMs} ms after the abort`);
});

test('retry wait: an abort during a Retry-After wait ends the process at once', () => {
  const child = runChild(`
    const fetch = async () => json(503, { error: { type: 'api_error', code: 'temporarily_unavailable', message: 'x' } }, { 'retry-after': '55' });
    const mp = new MonetizePay('zp_test_abort', { fetch, maxRetryWaitMs: 60_000 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const error = await mp.payments.retrieve('pay_1', { signal: controller.signal }).catch((e) => e);
  `);
  assert.equal(child.status, 0, child.stderr);
  const out = JSON.parse(child.stdout.trim());
  assert.equal(out.code, 'aborted');
  assert.ok(child.wallMs < 10_000, `process lived ${child.wallMs} ms after the abort`);
});
