// Regression tests for cindy-plugin/settings.js key handling.
// Run: node --test tests/js/
const { test } = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');

// Intercept the keyring helper *before* settings.js requires it.
let captured = null;
let stdinData = '';
cp.execFile = (cmd, args, cb) => {
  captured = { cmd, args };
  stdinData = '';
  cb(null);
  return { stdin: { write: (chunk) => { stdinData += chunk; }, end: () => {} } };
};

const {
  InvestSettings,
  WindowsCredentialManager,
  MacOSKeychain,
  LinuxSecretService,
} = require('../../cindy-plugin/settings.js');

// A payload full of shell metacharacters: it must always reach the keyring
// helper intact and never be interpreted by a shell.
const EVIL = 'p@ss & calc.exe "quoted" | rm -rf ~';

test('windows backend: password is one argv element, never a shell string', async () => {
  await new WindowsCredentialManager().setPassword('svc', 'acct', EVIL);
  assert.ok(captured, 'keyring command was invoked');
  assert.strictEqual(captured.cmd, 'cmdkey');
  assert.ok(Array.isArray(captured.args), 'arguments are an argv array');
  assert.ok(
    captured.args.some((a) => a.includes(EVIL)),
    'the password travels as one argv element, intact'
  );
  // /add:svc /user:acct /pass:<password> - metacharacters must not split it.
  assert.strictEqual(captured.args.length, 3);
});

test('macos backend: password is one argv element, never a shell string', async () => {
  await new MacOSKeychain().setPassword('svc', 'acct', EVIL);
  assert.ok(captured, 'keyring command was invoked');
  assert.strictEqual(captured.cmd, 'security');
  assert.ok(Array.isArray(captured.args), 'arguments are an argv array');
  assert.ok(
    captured.args.includes(EVIL),
    'the password is exactly one argv element'
  );
});

test('linux backend: password goes over stdin, never argv', async () => {
  await new LinuxSecretService().setPassword('svc', 'acct', EVIL);
  assert.ok(captured, 'keyring command was invoked');
  assert.strictEqual(captured.cmd, 'secret-tool');
  assert.ok(Array.isArray(captured.args), 'arguments are an argv array');
  assert.ok(
    !captured.args.some((a) => a.includes(EVIL)),
    'the password never appears in argv'
  );
  assert.strictEqual(stdinData, EVIL, 'the password is written to stdin intact');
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
