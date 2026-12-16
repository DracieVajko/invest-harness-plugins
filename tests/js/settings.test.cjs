// Regression tests for cindy-plugin/settings.js key handling.
// Run: node --test tests/js/
const { test } = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');

// Intercept the keyring helper *before* settings.js requires it.
let captured = null;
cp.execFile = (cmd, args, cb) => {
  captured = { cmd, args };
  cb(null);
};

const { InvestSettings } = require('../../cindy-plugin/settings.js');

test('broker keys are passed to the keyring as argv, never a shell string', async () => {
  const settings = new InvestSettings();
  const evil = 'p@ss & calc.exe "quoted" | rm -rf ~';
  await settings.setBrokerKey('trading212', 'api_key', evil);

  assert.ok(captured, 'keyring command was invoked');
  assert.strictEqual(captured.cmd, 'cmdkey');
  assert.ok(Array.isArray(captured.args), 'arguments are an argv array');
  assert.ok(
    captured.args.some((a) => a.includes(evil)),
    'the password travels as one argv element, intact'
  );
  // The password must not be split into extra arguments by shell metacharacters.
  assert.strictEqual(captured.args.length, 3);
});

test('config defaults are complete and valid', () => {
  const settings = new InvestSettings();
  const cfg = settings.getDefaultConfig();
  assert.ok(cfg.engine.data_dir);
  assert.strictEqual(cfg.brokers.trading212.enabled, false, 'brokers are off by default');
  assert.strictEqual(cfg.alerts.default_take_profit, 500);
  assert.strictEqual(cfg.alerts.default_stop_loss, -100);
});

test('get/set walk nested config keys', () => {
  const settings = new InvestSettings();
  settings.config = settings.getDefaultConfig();
  assert.strictEqual(settings.get('alerts.default_take_profit'), 500);
  settings.set('alerts.default_take_profit', 750);
  assert.strictEqual(settings.get('alerts.default_take_profit'), 750);
});

test('FileKeyring encrypts with a per-install key and round-trips', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { FileKeyring } = require('../../cindy-plugin/settings.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invest-keyring-'));
  try {
    const keyring = new FileKeyring(dir);
    const secret = 'my-broker-api-key-&|;"';

    await keyring.setPassword('invest-connector/trading212', 'api_key', secret);

    // Ciphertext on disk must not contain the plaintext
    const stored = fs.readFileSync(path.join(dir, 'keys.enc'), 'utf8');
    assert.ok(!stored.includes(secret), 'plaintext is not written to disk');

    // A random per-install key file exists (not a hardcoded passphrase)
    const key = fs.readFileSync(path.join(dir, 'keyring.key'));
    assert.strictEqual(key.length, 32);

    // Round-trip via a fresh instance (reads the same key file)
    const keyring2 = new FileKeyring(dir);
    assert.strictEqual(await keyring2.getPassword('invest-connector/trading212', 'api_key'), secret);

    // GCM authentication: tampering must fail, not silently decrypt
    const tampered = stored.replace(/[0-9a-f](?=:)/, (c) => (c === '0' ? '1' : '0'));
    fs.writeFileSync(path.join(dir, 'keys.enc'), tampered);
    await assert.rejects(() => keyring2.getPassword('invest-connector/trading212', 'api_key'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
