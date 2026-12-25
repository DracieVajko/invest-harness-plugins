/**
 * Invest Connector - Cindy Plugin Node Worker
 * JSON-RPC stdio bridge to the bundled Rust MCP engine (invest-mcp).
 *
 * Cindy sends { jsonrpc, id, method: "<tool name>", params } for each tool in
 * ghost.json. This worker maps invest_* tool names to the engine's MCP tool
 * names, forwards them to the bundled invest-mcp process and relays the reply.
 */

const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

// --- Minimal YAML parser/serializer for config.yaml subset ---
// Handles: nested sections, arrays, booleans, numbers, null, quoted and plain strings.
function parseScalar(v) {
  const t = String(v).trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (t === '[]') return [];
  if (t === '{}') return {};
  if (t.length >= 2 && t[0] === "'" && t[t.length - 1] === "'") {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') {
    try { return JSON.parse(t); } catch (_) { return t.slice(1, -1); }
  }
  const n = Number(t);
  if (!isNaN(n) && t !== '') return n;
  return t;
}

// Quote any string that would otherwise read back as a number, keyword, or
// YAML punctuation (cron schedules contain '*', paths contain ':', etc).
function yamlScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  const s = String(value);
  if (s === '') return "''";
  const numeric = s.trim() !== '' && !isNaN(Number(s));
  const keyword = ['true', 'false', 'null', '~', 'yes', 'no', 'on', 'off'].indexOf(s.toLowerCase()) !== -1;
  const special = /[\[\]{},&*!?|>'"%@`#]|: |^[\s-]|\s$|[\n\r\t]/.test(s);
  if (!numeric && !keyword && !special) return s;
  return "'" + s.replace(/'/g, "''") + "'";
}

function parseYaml(text) {
  const lines = text.split('\n');
  const root = {};
  // Pre-compute entries: { i, indent, type, key?, value? }
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.search(/\S/);
    const content = raw.trim();
    if (content.startsWith('- ')) {
      entries.push({ i, indent, type: 'item', value: content.slice(2).trim() });
    } else {
      const m = content.match(/^([^:]+):\s*(.*)$/);
      if (m) {
        const key = m[1].trim();
        // Never let a config key reach Object.prototype while parsing.
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
        entries.push({ i, indent, type: 'key', key, value: m[2].trim() });
      }
    }
  }

  const stack = [{ obj: root, indent: -1 }];
  for (let e = 0; e < entries.length; e++) {
    const entry = entries[e];

    if (entry.type === 'item') {
      // Array item: only pop contexts deeper than this indent.
      while (stack.length > 1 && stack[stack.length - 1].indent > entry.indent) {
        stack.pop();
      }
    } else {
      // key:value: pop everything at or above this indent.
      while (stack.length > 1 && stack[stack.length - 1].indent >= entry.indent) {
        stack.pop();
      }
      // A key:value cannot sit inside an array — exit the array context.
      if (Array.isArray(stack[stack.length - 1].obj)) {
        stack.pop();
        while (stack.length > 1 && stack[stack.length - 1].indent >= entry.indent) {
          stack.pop();
        }
      }
    }

    const top = stack[stack.length - 1];

    if (entry.type === 'item') {
      if (!Array.isArray(top.obj)) continue;
      top.obj.push(parseScalar(entry.value));
    } else {
      if (entry.value === '') {
        // Look ahead: a deeper block means a nested object or array; with no
        // deeper entry the value is an empty string.
        let nested = null;
        for (let j = e + 1; j < entries.length; j++) {
          const ne = entries[j];
          if (ne.indent > entry.indent) nested = ne.type === 'item' ? 'array' : 'object';
          break;
        }
        if (nested === 'array') {
          const arr = [];
          top.obj[entry.key] = arr;
          stack.push({ obj: arr, indent: entry.indent });
        } else if (nested === 'object') {
          const newObj = {};
          top.obj[entry.key] = newObj;
          stack.push({ obj: newObj, indent: entry.indent });
        } else {
          top.obj[entry.key] = '';
        }
      } else {
        top.obj[entry.key] = parseScalar(entry.value);
      }
    }
  }
  return root;
}

function dumpYaml(obj, indent) {
  if (indent === undefined) indent = 0;
  const pad = '  '.repeat(indent);
  let out = '';
  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) {
      out += pad + key + ': null\n';
    } else if (Array.isArray(value)) {
      if (value.length === 0) {
        out += pad + key + ': []\n';
      } else {
        out += pad + key + ':\n';
        for (const item of value) {
          out += pad + '  - ' + yamlScalar(item) + '\n';
        }
      }
    } else if (typeof value === 'object') {
      if (Object.keys(value).length === 0) {
        out += pad + key + ': {}\n';
      } else {
        out += pad + key + ':\n';
        out += dumpYaml(value, indent + 1);
      }
    } else {
      out += pad + key + ': ' + yamlScalar(value) + '\n';
    }
  }
  return out;
}

// Cindy tool name -> engine MCP tool name (or a function of the params).
const TOOL_MAP = {
  invest_status: 'health_check',
  invest_health: 'health_check',
  invest_analyze: 'analyze',
  invest_portfolio: 'get_portfolio',
  invest_market: 'get_market_overview',
  invest_signals: 'generate_signals',
  invest_risk: 'assess_risk',
  invest_earnings: 'check_earnings',
  invest_build_pie: 'build_pie',
  invest_alerts: (params) => {
    const action = params && params.action;
    if (action === 'set') return 'set_alert';
    if (action === 'list') return 'list_alerts';
    if (action === 'remove') return 'remove_alert';
    return 'check_alerts';
  },
  invest_news: 'get_news',
  invest_broker_sync: 'sync_broker',
  invest_reports: 'get_reports',
  invest_tax: 'tax_harvest',
};

class InvestWorker {
  constructor() {
    this.engineProcess = null;
    this.requestId = 0;
    this.pending = new Map();
    this.initialized = false;
    this.stdinClosed = false;
    this.inflight = 0;
    this.stdoutBuffer = '';
    this.handshake = null;
    this.configDir = this.getConfigDir();
  }

  getConfigDir() {
    const homeDir = os.homedir();
    if (process.platform === 'win32') {
      return path.join(process.env.APPDATA || homeDir, 'invest-connector');
    }
    return path.join(homeDir, '.config', 'invest-connector');
  }

  getEnginePath() {
    // The released MCP engine is bundled inside the plugin at bin/.
    const candidates = [
      path.join(__dirname, '..', 'bin', 'invest-mcp'),
      path.join(__dirname, '..', '..', '..', 'target', 'release', 'invest-mcp'),
      path.join(__dirname, '..', '..', '..', 'target', 'debug', 'invest-mcp'),
      path.join(process.env.INVEST_BIN_PATH || '', 'invest-mcp'),
      'invest-mcp', // In PATH
    ];

    for (const candidate of candidates) {
      const fullPath = process.platform === 'win32' && !candidate.endsWith('.exe')
        ? candidate + '.exe'
        : candidate;
      if (fs.existsSync(fullPath)) {
        return fullPath;
      }
    }
    return 'invest-mcp';
  }

  getConfigPath() {
    const cfg = path.join(this.configDir, 'config.yaml');
    return cfg;
  }

  async readConfig() {
    const cfg = this.getConfigPath();
    try {
      const text = fs.readFileSync(cfg, 'utf8');
      const data = parseYaml(text) || {};
      return { ok: true, config: data };
    } catch (e) {
      if (e.code === 'ENOENT') return { ok: true, config: {} };
      return { ok: false, error: e.message };
    }
  }

  async writeConfig(newConfig) {
    const cfg = this.getConfigPath();
    try {
      fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });
      const text = dumpYaml(newConfig);
      // The file can hold broker API keys, so keep it owner-only on POSIX.
      fs.writeFileSync(cfg, text, { encoding: 'utf8', mode: 0o600 });
      if (process.platform !== 'win32') {
        try { fs.chmodSync(cfg, 0o600); } catch (_) { /* best effort */ }
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  async start() {
    if (this.initialized) return;

    const enginePath = this.getEnginePath();
    const args = [];
    const configPath = this.getConfigPath();
    if (configPath) {
      args.push('--config', configPath);
    }

    console.error(`[InvestWorker] Starting: ${enginePath} ${args.join(' ')}`);

    this.engineProcess = spawn(enginePath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, RUST_LOG: process.env.INVEST_LOG || 'warn' },
    });

    this.engineProcess.stdout.on('data', (data) => this.handleResponse(data.toString()));
    // MCP requires initialize before tools/call; resolve once the id 0 reply arrives.
    this.handshake = new Promise((resolve, reject) => {
      this.finishHandshake = { resolve, reject };
    });
    this.engineProcess.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'invest-connector-worker', version: '0.1.0' },
        },
      }) + '\n'
    );

    this.engineProcess.stderr.on('data', (data) => {
      console.error(`[InvestWorker] engine: ${data}`);
    });

    this.engineProcess.on('error', (err) => {
      console.error('[InvestWorker] engine process error:', err);
      this.initialized = false;
      if (this.finishHandshake) this.finishHandshake.reject(err);
    });

    this.engineProcess.on('exit', (code) => {
      console.error(`[InvestWorker] engine exited: ${code}`);
      this.initialized = false;
      if (this.finishHandshake) this.finishHandshake.reject(new Error(`engine exited: ${code}`));
      for (const [, { reject, timer }] of this.pending) {
        clearTimeout(timer);
        reject(new Error(`engine exited: ${code}`));
      }
      this.pending.clear();
    });
  }

  handleResponse(data) {
    const { lines, buffer } = takeLines(this.stdoutBuffer, data);
    this.stdoutBuffer = buffer;
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const res = JSON.parse(line);
        if (res.id === 0) {
          // initialize reply: the engine is ready for tools/call
          this.initialized = true;
          if (this.finishHandshake) this.finishHandshake.resolve();
          continue;
        }
        // Engine replies may be wrapped as a tools/call result.
        if (res.id && this.pending.has(res.id)) {
          const { resolve, reject, timer } = this.pending.get(res.id);
          clearTimeout(timer);
          this.pending.delete(res.id);
          if (res.error) {
            reject(new Error(res.error.message || JSON.stringify(res.error)));
          } else if (res.result && res.result.content) {
            const text = res.result.content.map((c) => c.text || '').join('\n');
            if (res.result.isError) reject(new Error(text)); else resolve(text);
          } else {
            resolve(res.result);
          }
        }
      } catch (e) {
        console.error('[InvestWorker] bad engine reply:', line, e);
      }
    }
  }

  async call(method, params = {}) {
    await this.start();
    await this.handshake;

    const id = ++this.requestId;
    const request = {
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: method, arguments: params },
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('engine request timeout (120s)'));
        }
      }, 120000);
      this.pending.set(id, { resolve, reject, timer });
      this.engineProcess.stdin.write(JSON.stringify(request) + '\n', (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  stop() {
    for (const [, { reject, timer }] of this.pending) {
      clearTimeout(timer);
      reject(new Error('engine stopped'));
    }
    this.pending.clear();
    if (this.engineProcess) {
      this.engineProcess.kill();
      this.engineProcess = null;
      this.initialized = false;
    }
  }

  // Exit only after stdin closed and every in-flight request answered.
  maybeExit() {
    if (this.stdinClosed && this.pending.size === 0 && this.inflight === 0) {
      this.stop();
      process.exit(0);
    }
  }
}

/// Split chunked stdio into complete newline-delimited lines. A JSON reply can
/// arrive in several chunks, so the incomplete tail is kept for the next chunk.
function takeLines(buffer, chunk) {
  const parts = (buffer + chunk).split('\n');
  return { lines: parts.slice(0, -1), buffer: parts[parts.length - 1] };
}

module.exports = { parseYaml, dumpYaml, startWorker, takeLines };

// Start on load: the Cindy host may either spawn this file or require() it.
// Tests set INVEST_WORKER_NO_AUTOSTART=1 to import the YAML helpers only.
if (process.env.INVEST_WORKER_NO_AUTOSTART !== '1') {
  startWorker();
}

function startWorker() {
  const worker = new InvestWorker();

  // --- Cindy JSON-RPC stdio loop ---
  let buffer = '';
  process.stdin.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) handleRequest(line);
    }
  });

  async function handleRequest(line) {
    worker.inflight++;
    try {
      await handleRequestInner(line);
    } finally {
      worker.inflight--;
      worker.maybeExit();
    }
  }

  async function handleRequestInner(line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch (e) {
      sendResponse(null, null, { code: -32700, message: `parse error: ${e.message}` });
      return;
    }

    const { id, method, params } = request;
    if (!method) {
      sendResponse(id, null, { code: -32600, message: 'invalid request: method required' });
      return;
    }

    // Config read/write are handled directly by the worker (fs access),
    // not forwarded to the Rust engine.
    if (method === 'config_read') {
      const result = await worker.readConfig();
      sendResponse(id, result);
      return;
    }
    if (method === 'config_write') {
      const result = await worker.writeConfig(params || {});
      sendResponse(id, result);
      return;
    }

    const mapped = TOOL_MAP[method];
    if (!mapped) {
      sendResponse(id, null, { code: -32601, message: `unknown tool: ${method}` });
      return;
    }

    const engineMethod = typeof mapped === 'function' ? mapped(params) : mapped;

    try {
      const result = await worker.call(engineMethod, params || {});
      sendResponse(id, result);
    } catch (e) {
      sendResponse(id, null, { code: -32603, message: e.message });
    }
  }

  function sendResponse(id, result, error) {
    const response = { jsonrpc: '2.0', id };
    if (error) response.error = error; else response.result = result;
    process.stdout.write(JSON.stringify(response) + '\n');
  }

  process.stdin.on('end', () => { worker.stdinClosed = true; worker.maybeExit(); });

  process.on('SIGTERM', () => { worker.stop(); process.exit(0); });
  process.on('SIGINT', () => { worker.stop(); process.exit(0); });

  console.error('[InvestWorker] ready');
}
