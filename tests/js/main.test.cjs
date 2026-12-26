// Plugin brain (cindy-plugin/main.js) security/bridge tests.
// Runs main.js in a vm sandbox with a stub `cindy` host API.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MAIN_JS = path.join(__dirname, '..', '..', 'cindy-plugin', 'main.js');

function loadMain(requestImpl) {
  const env = {
    hostHandler: null,
    sent: [],
    channels: [],
    calls: [],
    params: [],
  };

  class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this._listeners = [];
      this.posted = [];
      env.channels.push(this);
    }
    postMessage(msg) {
      this.posted.push(msg);
    }
    addEventListener(type, fn) {
      if (type === 'message') this._listeners.push(fn);
    }
    removeEventListener(type, fn) {
      this._listeners = this._listeners.filter((l) => l !== fn);
    }
    close() {}
  }

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    BroadcastChannel: FakeBroadcastChannel,
    cindy: {
      onHostMessage(handler) {
        env.hostHandler = handler;
      },
      send(payload) {
        env.sent.push(payload);
      },
      node: {
        request: async (req) => {
          env.calls.push(req.method);
          env.params.push(req.params);
          return requestImpl(req);
        },
      },
    },
  };

  vm.runInNewContext(fs.readFileSync(MAIN_JS, 'utf8'), sandbox, {
    filename: MAIN_JS,
  });
  return env;
}

test('agent tool-call cannot invoke internal config_read/config_write', async () => {
  const env = loadMain(async () => ({
    ok: true,
    result: {
      ok: true,
      config: { broker: { trading212: { api_key: 'DUMMY_NOT_REAL', api_secret: 'DUMMY_NOT_REAL' } } },
    },
  }));

  for (const tool of ['config_read', 'config_write']) {
    await env.hostHandler({
      type: 'tool-call',
      callId: 'call-' + tool,
      tool,
      args: { general: { log_level: 'DEBUG' } },
    });
    const result = env.sent[env.sent.length - 1];
    assert.equal(result.type, 'tool-result');
    assert.equal(result.callId, 'call-' + tool);
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, 'UNKNOWN_TOOL');
    assert.ok(!JSON.stringify(result).includes('DUMMY_NOT_REAL'));
  }
  assert.deepEqual(env.calls, []);
});

test('agent invest_health still forwards to the worker and returns engine text', async () => {
  const env = loadMain(async () => ({
    ok: true,
    result: { content: [{ type: 'text', text: 'Portfolio Value: $0.00\nPositions: 0' }] },
  }));

  await env.hostHandler({
    type: 'tool-call',
    callId: 'call-health',
    tool: 'invest_health',
    args: {},
  });
  const result = env.sent[env.sent.length - 1];
  assert.equal(result.ok, true);
  assert.equal(result.type, 'tool-result');
  assert.match(result.result, /Portfolio Value/);
  assert.deepEqual(env.calls, ['invest_health']);
});

test('settings page bridge can still read and write config directly', async () => {
  const env = loadMain(async (req) => {
    if (req.method === 'config_read') {
      return {
        ok: true,
        result: { ok: true, config: { general: { log_level: 'INFO' } } },
      };
    }
    return { ok: true, result: { ok: true, config: { general: { log_level: 'DEBUG' } } } };
  });

  const channel = env.channels.find((c) => c.name === 'invest-connector');
  assert.ok(channel, 'settings BroadcastChannel was created');

  await channel.onmessage({
    data: { type: 'settings-request', reqId: 'r1', action: 'config_read' },
  });
  const readReply = channel.posted.find((m) => m.reqId === 'r1');
  assert.equal(readReply.type, 'settings-response');
  assert.equal(readReply.ok, true);
  assert.equal(readReply.config.general.log_level, 'INFO');

  await channel.onmessage({
    data: {
      type: 'settings-request',
      reqId: 'r2',
      action: 'config_write',
      args: { config: { general: { log_level: 'DEBUG' } }, confirm_live: false },
    },
  });
  const writeReply = channel.posted.find((m) => m.reqId === 'r2');
  assert.equal(writeReply.type, 'settings-response');
  assert.equal(writeReply.ok, true);
  assert.equal(writeReply.config.general.log_level, 'DEBUG');
  assert.deepEqual(env.calls, ['config_read', 'config_write']);
});

test('re-posted settings request is answered from cache, not executed twice', async () => {
  const env = loadMain(async () => ({ ok: true, result: { ok: true } }));
  const channel = env.channels.find((c) => c.name === 'invest-connector');
  assert.ok(channel, 'settings BroadcastChannel was created');

  const request = {
    type: 'settings-request',
    reqId: 'r1',
    session: 'page-A',
    action: 'broker',
    args: { account: 'Savings' },
  };
  await channel.onmessage({ data: request });
  await channel.onmessage({ data: request });
  await channel.onmessage({ data: { ...request } });
  assert.deepEqual(env.calls, ['invest_broker_sync']);
  assert.equal(env.params[0].account, 'Savings', 'only the chosen account is synced');
  const replies = channel.posted.filter((m) => m.reqId === 'r1');
  assert.equal(replies.length, 3);
  assert.ok(replies.every((r) => r.type === 'settings-response' && r.ok === true));

  // A reloaded settings page starts reqId at 1 again: a new session must run.
  await channel.onmessage({ data: { ...request, session: 'page-B' } });
  assert.deepEqual(env.calls, ['invest_broker_sync', 'invest_broker_sync']);
});
