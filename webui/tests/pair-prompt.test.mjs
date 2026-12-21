import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPairingPrompt } from '../src/i18n.ts';

const status = {
  endpoints: ['192.168.31.24:5555', '10.126.126.1:5555'],
  pairing: {
    code: '482917',
    expires_at: 1000 + 234,
    endpoints: ['192.168.31.24:43981', '10.126.126.1:43981'],
  },
};

test('pairing prompt pairs each pair endpoint with its matching connect endpoint', () => {
  const zh = buildPairingPrompt(status, 'zh-CN', 1000);
  assert.match(zh, /配对码：482917/);
  assert.match(
    zh,
    /192\.168\.31\.24:43981 → 192\.168\.31\.24:5555；10\.126\.126\.1:43981 → 10\.126\.126\.1:5555/,
  );
  assert.match(zh, /配对窗口剩余 3:54/);
  const en = buildPairingPrompt(status, 'en', 1000);
  assert.match(en, /Pairing code: 482917/);
  assert.match(
    en,
    /192\.168\.31\.24:43981 → 192\.168\.31\.24:5555; 10\.126\.126\.1:43981 → 10\.126\.126\.1:5555/,
  );
  assert.match(en, /window expires in 3:54/);
});

test('pairing prompt handles closed windows, unmatched endpoints and vsock prefixes', () => {
  assert.equal(buildPairingPrompt({ endpoints: [], pairing: null }, 'en', 1000), '');
  const expired = buildPairingPrompt(
    {
      endpoints: ['10.0.0.9:5555'],
      pairing: { code: '000123', expires_at: 900, endpoints: ['10.0.0.8:43981'] },
    },
    'en',
    1000,
  );
  assert.match(expired, /Pairing code: 000123/);
  assert.match(expired, /10\.0\.0\.8:43981; window expires in 0:00/);
  assert.doesNotMatch(expired, /10\.0\.0\.8:43981 →/);
  const vsock = buildPairingPrompt(
    {
      endpoints: ['vsock:3:5555'],
      pairing: { code: '111111', expires_at: 1060, endpoints: ['vsock:3:43981'] },
    },
    'zh-CN',
    1000,
  );
  assert.match(vsock, /3:43981 → 3:5555/);
  assert.match(vsock, /配对窗口剩余 1:00/);
});
