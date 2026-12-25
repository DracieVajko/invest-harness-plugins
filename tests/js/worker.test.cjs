// Regression tests for the worker's YAML subset used to read/write config.yaml.
// Run: node --test tests/js/
process.env.INVEST_WORKER_NO_AUTOSTART = '1';
const { test } = require('node:test');
const assert = require('node:assert');
const { parseYaml, dumpYaml, takeLines } = require('../../cindy-plugin/node/worker.cjs');

const SAMPLE = {
  general: { data_dir: 'C:\\Users\\me\\AppData\\Roaming\\invest-connector', log_level: 'INFO' },
  reporting: { run_schedule: '0 6,12,18 * * *', empty_schedule: '', formats: ['markdown', 'json'], none: [] },
  news: { track_symbols: [], enabled_yahoo: true, lookahead_hours: 48 },
  risk: { max_correlation: 0.7, max_position_pct: 10 },
  broker: { trading212: { api_key: null, api_secret: 'abc def', demo: true } },
};

test('config values round-trip through dumpYaml and parseYaml', () => {
  assert.deepStrictEqual(parseYaml(dumpYaml(SAMPLE)), SAMPLE);
});

test('empty strings and empty arrays stay distinct from empty objects', () => {
  const parsed = parseYaml(dumpYaml({ a: '', b: [], c: {} }));
  assert.strictEqual(parsed.a, '');
  assert.deepStrictEqual(parsed.b, []);
  assert.deepStrictEqual(parsed.c, {});
});

test('strings that look like numbers or YAML syntax stay strings', () => {
  const round = parseYaml(dumpYaml({ id: '12345', schedule: '0 6 * * *', note: 'true' }));
  assert.strictEqual(round.id, '12345');
  assert.strictEqual(round.schedule, '0 6 * * *');
  assert.strictEqual(round.note, 'true');
});

test('nested object followed by sibling key parses at the right level', () => {
  const parsed = parseYaml(['root:', '  child:', '    value: 1', '  other: 2', 'sibling: 3'].join('\n'));
  assert.deepStrictEqual(parsed, { root: { child: { value: 1 }, other: 2 }, sibling: 3 });
});

test('config keys never touch Object.prototype', () => {
  const parsed = parseYaml(['__proto__:', '  polluted: true', 'safe: 1'].join('\n'));
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(Object.prototype.polluted, undefined);
  assert.strictEqual(parsed.safe, 1);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
});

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
