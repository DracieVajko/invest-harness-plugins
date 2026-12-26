// Tests for the plugin worker (cindy-plugin/node/worker.cjs).
// Run: node --test tests/js/
// The last test needs the real engine: cargo build -p invest-mcp
process.env.INVEST_WORKER_NO_AUTOSTART = '1';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { InvestWorker, takeLines } = require('../../cindy-plugin/node/worker.cjs');

test('engine replies split across chunks are reassembled into whole lines', () => {
  let buffer = '';
  let result = takeLines(buffer, '{"jsonrpc":"2.0","id":1,"res');
  buffer = result.buffer;
  assert.deepStrictEqual(result.lines, []);
  result = takeLines(buffer, 'ult":{"content":[{"text":"ok"}]}}\n{"id":2}\n');
  buffer = result.buffer;
  assert.deepStrictEqual(result.lines, [
    '{"jsonrpc":"2.0","id":1,"result":{"content":[{"text":"ok"}]}}',
    '{"id":2}',
  ]);
  assert.strictEqual(buffer, '');
});

test('a trailing partial line stays buffered until its newline arrives', () => {
  const first = takeLines('', '{"id":7}\n{"id":8}');
  assert.deepStrictEqual(first.lines, ['{"id":7}']);
  assert.strictEqual(first.buffer, '{"id":8}');
  const second = takeLines(first.buffer, '\n');
  assert.deepStrictEqual(second.lines, ['{"id":8}']);
  assert.strictEqual(second.buffer, '');
});

test('a missing engine is reported, a planted one in the current folder is not started', async () => {
  const name = process.platform === 'win32' ? 'invest-mcp.exe' : 'invest-mcp';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invest-worker-'));
  const cwd = process.cwd();
  fs.writeFileSync(path.join(dir, name), 'planted');
  process.chdir(dir);
  try {
    let used = '';
    try { used = new InvestWorker().getEnginePath(); } catch (e) { assert.match(e.message, /missing from the plugin/); }
    assert.notStrictEqual(path.dirname(used), fs.realpathSync(dir));
  } finally {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true });
  }
});

// CI sets INVEST_TEST_ENGINE to the folder with the freshly built engine.
const engine = process.env.INVEST_TEST_ENGINE;
test('settings survive a round trip through the real engine', { skip: !engine && 'INVEST_TEST_ENGINE is not set' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invest-worker-'));
  const file = path.join(dir, 'config.yaml');
  process.env.INVEST_BIN_PATH = path.resolve(engine);
  process.env.INVEST_CONFIG = file;
  fs.writeFileSync(file, [
    'general: {data_dir: ' + JSON.stringify(path.join(dir, 'data')) + '}',
    'broker:',
    '  default: One',
    '  accounts:',
    '    - {name: One, kind: trading212, enabled: false, api_key: not-real-1, api_secret: not-real-2, note: keep}',
    '    - {name: Two, kind: alpaca, api_key: not-real-3}',
    'own_section: {a: [1, 2]}',
  ].join('\n'));
  const worker = new InvestWorker();
  try {
    const read = await worker.settings('read');
    assert.strictEqual(read.ok, true);
    assert.strictEqual(read.defaults.trading.paper_trading, true);
    assert.ok(!JSON.stringify(read).includes('not-real'), 'keys stay masked');
    assert.match(await worker.call('health_check'), /\S/);

    const accounts = [{ was: 'One', name: 'Renamed – účet' }, { was: 'Two', name: 'Two' }];
    const saved = await worker.writeConfig({ config: { broker: { default: 'Renamed – účet', accounts }, risk: { max_daily_trades: 3 } } });
    assert.strictEqual(saved.ok, true, saved.error);
    assert.strictEqual(saved.config.broker.accounts[0].name, 'Renamed – účet');
    assert.strictEqual(worker.engineProcess, null, 'the next call starts with the new settings');
    const text = fs.readFileSync(file, 'utf8');
    for (const kept of ['not-real-1', 'not-real-2', 'not-real-3', 'note: keep', 'own_section', 'max_daily_trades: 3']) assert.ok(text.includes(kept), kept);

    const refused = await worker.writeConfig({ config: { trading: { paper_trading: false } } });
    assert.strictEqual(refused.ok, false);
    assert.match(refused.error, /confirmation/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), text, 'a refused change writes nothing');
    assert.match(await worker.call('health_check'), /\S/);
  } finally {
    worker.stop();
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
