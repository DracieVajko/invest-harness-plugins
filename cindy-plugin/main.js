/*
 * Invest Connector - Cindy plugin brain.
 *
 * This file is sandbox code: it never touches the engine directly. Every tool
 * call goes to the bundled Node worker (node/worker.cjs), which spawns the
 * bundled Rust MCP engine (bin/invest-mcp.exe) and speaks JSON-RPC to it.
 *
 *   main.js  --cindy.node.request-->  worker.cjs  --stdio JSON-RPC-->  invest-mcp.exe
 */

const CHANNEL = 'invest-connector';

/* Time budgets, in milliseconds. timeoutMs is the silence window; maxTotalMs
 * is the hard ceiling for one call. */
const BUDGET = {
  fast: { timeoutMs: 30000, maxTotalMs: 60000 },
  normal: { timeoutMs: 60000, maxTotalMs: 180000 },
  slow: { timeoutMs: 120000, maxTotalMs: 600000 },
};

/* Every agent-callable tool in ghost.json, with the budget it needs. The
 * worker maps the Cindy tool name to the engine MCP tool name.
 * config_read/config_write are settings-page internals declared in ghost.json
 * for host method validation; they must NOT be agent-callable (an assistant
 * could switch safe mode off or replace the broker keys). */
const TOOLS = {
  invest_status: BUDGET.fast,
  invest_health: BUDGET.fast,
  invest_portfolio: BUDGET.fast,
  invest_market: BUDGET.normal,
  invest_signals: BUDGET.normal,
  invest_risk: BUDGET.normal,
  invest_earnings: BUDGET.normal,
  invest_news: BUDGET.normal,
  invest_reports: BUDGET.fast,
  invest_broker_sync: BUDGET.normal,
  invest_build_pie: BUDGET.slow,
  invest_alerts: BUDGET.normal,
  invest_analyze: BUDGET.slow,
  invest_tax: BUDGET.fast,
};

class PluginError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.name = 'PluginError';
    this.code = code;
    this.hint = hint || '';
  }
}

/* Text the engine returned, from either a plain string or MCP content blocks. */
function engineText(response) {
  if (response === undefined || response === null) return '';
  if (typeof response === 'string') return response;
  if (Array.isArray(response && response.content)) {
    return response.content.map(function (block) {
      return (block && block.text) || '';
    }).join('\n');
  }
  return JSON.stringify(response, null, 2);
}

/* Send one worker request and unwrap the host envelope. Returns the worker's
 * raw JSON-RPC result; callers choose whether to textify it. */
async function requestWorker(tool, args, budget, callId) {
  const limits = budget || BUDGET.normal;
  const response = await cindy.node.request({
    method: tool,
    params: args || {},
    callId: callId,
    cancelWithCall: Boolean(callId),
    timeoutMs: limits.timeoutMs,
    maxTotalMs: limits.maxTotalMs,
  });

  if (response && response.error) {
    const error = response.error;
    throw new PluginError('ENGINE_ERROR', error.message || JSON.stringify(error));
  }
  if (response && response.ok === false) {
    const error = response.error || response;
    throw new PluginError(error.code || 'ENGINE_ERROR', error.message || 'The engine reported a failure.');
  }
  // The host wraps the worker's JSON-RPC result as { ok: true, result }.
  if (response && response.ok === true && 'result' in response) {
    return response.result;
  }
  return response;
}

async function callWorker(tool, args, budget, callId) {
  return engineText(await requestWorker(tool, args, budget, callId));
}

/* Worker results arrive either already parsed or as a JSON string depending
 * on how the host delivered them; normalize both to an object. */
function parseWorkerJson(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (_) {
      /* not JSON */
    }
  }
  return {};
}

async function runTool(toolName, args, callId) {
  const budget = TOOLS[toolName];
  if (!budget) {
    throw new PluginError(
      'UNKNOWN_TOOL',
      'This plugin has no tool named "' + toolName + '".',
      'Available: ' + Object.keys(TOOLS).join(', ') + '.'
    );
  }
  return callWorker(toolName, args, budget, callId);
}

cindy.onHostMessage(async function (msg) {
  if (!msg || msg.type !== 'tool-call') return;

  const callId = msg.callId;
  try {
    const result = await runTool(msg.tool, msg.args || {}, callId);
    cindy.send({ type: 'tool-result', callId: callId, ok: true, result: result });
  } catch (err) {
    const known = err instanceof PluginError;
    cindy.send({
      type: 'tool-result',
      callId: callId,
      ok: false,
      errorCode: known ? err.code : 'INTERNAL',
      message: (err && err.message) || 'Unexpected failure.',
      hint: known ? err.hint : '',
    });
  }
});

/* The settings page cannot call the worker itself, so it talks to this file
 * over a BroadcastChannel. */
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;

function reply(payload) {
  if (channel) channel.postMessage(payload);
}

/* The settings page re-posts a request every 1.5s until it gets an answer,
 * because the brain boots on demand. Remember each request by session+reqId so
 * a re-post only re-sends the stored reply instead of running the action again
 * (broker sync spends broker calls; config_write rewrites the config file). */
const settingsReplies = new Map();
const SETTINGS_REPLY_TTL_MS = 5 * 60 * 1000;
const SETTINGS_REPLY_MAX = 200;

function pruneSettingsReplies() {
  const cutoff = Date.now() - SETTINGS_REPLY_TTL_MS;
  for (const [key, entry] of settingsReplies) {
    if (entry.at < cutoff) settingsReplies.delete(key);
  }
  while (settingsReplies.size > SETTINGS_REPLY_MAX) {
    settingsReplies.delete(settingsReplies.keys().next().value);
  }
}

async function runSettingsRequest(msg) {
  const reqId = msg.reqId;

  try {
    if (msg.action === 'status') {
      const status = await callWorker('invest_status', {}, BUDGET.fast);
      return { type: 'settings-response', reqId: reqId, ok: true, status: status };
    }
    if (msg.action === 'health') {
      const health = await callWorker('invest_health', {}, BUDGET.fast);
      return { type: 'settings-response', reqId: reqId, ok: true, health: health };
    }
    if (msg.action === 'broker') {
      const account = (msg.args && msg.args.account) || 'all';
      const result = await callWorker('invest_broker_sync', { account: account }, BUDGET.normal);
      return { type: 'settings-response', reqId: reqId, ok: true, result: result };
    }
    if (msg.action === 'alerts') {
      const result = await callWorker('invest_alerts', msg.args || {}, BUDGET.normal);
      return { type: 'settings-response', reqId: reqId, ok: true, result: result };
    }
    if (msg.action === 'config_read') {
      const raw = await requestWorker('config_read', {}, BUDGET.fast);
      const result = parseWorkerJson(raw);
      const ok = !!(result && result.ok !== false);
      return {
        type: 'settings-response',
        reqId: reqId,
        ok: ok,
        config: ok ? result.config || {} : undefined,
        defaults: ok ? result.defaults || {} : undefined,
        error: ok ? undefined : { code: 'READ_FAILED', message: (result && result.error) || 'Read failed' },
      };
    }
    if (msg.action === 'config_write') {
      const raw = await requestWorker('config_write', msg.args || {}, BUDGET.fast);
      const result = parseWorkerJson(raw);
      const ok = !!(result && result.ok !== false);
      return { type: 'settings-response', reqId: reqId, ok: ok, config: ok ? result.config : undefined, error: ok ? undefined : { code: 'WRITE_FAILED', message: (result && result.error) || 'Write failed' } };
    }
    return {
      type: 'settings-response',
      reqId: reqId,
      ok: false,
      error: { code: 'UNKNOWN_ACTION', message: 'Unknown settings action: ' + msg.action },
    };
  } catch (err) {
    return {
      type: 'settings-response',
      reqId: reqId,
      ok: false,
      error: { code: err.code || 'INTERNAL', message: (err && err.message) || 'Unexpected failure.' },
    };
  }
}

if (channel) {
  channel.onmessage = async function (event) {
    const msg = event.data;
    if (!msg || msg.type !== 'settings-request') return;
    const key = String(msg.session || '') + ':' + String(msg.reqId);
    let entry = settingsReplies.get(key);
    if (!entry) {
      entry = { at: Date.now(), promise: runSettingsRequest(msg) };
      settingsReplies.set(key, entry);
      pruneSettingsReplies();
    }
    reply(await entry.promise);
  };
}
