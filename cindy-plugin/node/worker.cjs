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
const fs = require('fs');
const { version } = require('../ghost.json');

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
    this.stdinClosed = false;
    this.inflight = 0;
    this.stdoutBuffer = '';
    this.handshake = null;
  }

  // The engine is bundled in bin/. A build from source or INVEST_BIN_PATH (a
  // folder) also works. The current folder and PATH are never searched, so a
  // planted file cannot be started instead.
  getEnginePath() {
    const name = process.platform === 'win32' ? 'invest-mcp.exe' : 'invest-mcp';
    const folders = [
      process.env.INVEST_BIN_PATH,
      path.join(__dirname, '..', 'bin'),
      path.join(__dirname, '..', '..', 'target', 'release'),
      path.join(__dirname, '..', '..', 'target', 'debug'),
    ].filter(Boolean);
    const found = folders.map((folder) => path.resolve(folder, name)).find((file) => fs.existsSync(file));
    if (!found) throw new Error('The Invest engine (' + name + ') is missing from the plugin. Install the plugin again.');
    return found;
  }

  // Without INVEST_CONFIG the engine uses config.yaml in the user profile.
  engineArgs() {
    return process.env.INVEST_CONFIG ? ['--config', process.env.INVEST_CONFIG] : [];
  }

  // The engine reads and writes config.yaml itself: it masks the keys, keeps
  // everything the page did not send and refuses invalid values.
  settings(action, body) {
    return new Promise((resolve) => {
      const fail = (error) => resolve({ ok: false, error: error.message });
      let child;
      try {
        child = spawn(this.getEnginePath(), [...this.engineArgs(), '--settings', action], { windowsHide: true });
      } catch (error) {
        fail(error);
        return;
      }
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
      child.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
      child.on('error', fail);
      child.stdin.on('error', () => { /* the exit code tells */ });
      child.on('close', (code) => {
        try {
          resolve(JSON.parse(out));
        } catch (_) {
          fail(new Error(err.trim() || 'engine exited: ' + code));
        }
      });
      child.stdin.end(body === undefined ? '' : JSON.stringify(body));
    });
  }

  async writeConfig(changes) {
    const result = await this.settings('save', changes);
    // A running engine still has the old settings; the next call starts a new one.
    if (result.ok) this.restart();
    return result;
  }

  restart() {
    if (this.pending.size === 0) this.stop();
    else this.restartWhenIdle = true;
  }

  async start() {
    if (this.engineProcess) return;

    const enginePath = this.getEnginePath();
    this.stdoutBuffer = '';
    const child = spawn(enginePath, this.engineArgs(), {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, RUST_LOG: process.env.INVEST_LOG || 'warn' },
    });

    this.engineProcess = child;
    child.stdin.on('error', () => { /* 'exit' follows */ });
    child.stdout.setEncoding('utf8').on('data', (data) => {
      if (this.engineProcess === child) this.handleResponse(data);
    });
    // MCP requires initialize before tools/call; resolve once the id 0 reply arrives.
    this.handshake = new Promise((resolve, reject) => {
      this.finishHandshake = { resolve, reject };
    });
    this.handshake.catch(() => { /* call() reports it */ });
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'invest-connector-worker', version },
        },
      }) + '\n'
    );

    child.stderr.setEncoding('utf8').on('data', (data) => {
      console.error(`[InvestWorker] engine: ${data}`);
    });

    const ended = (error) => {
      if (this.engineProcess !== child) return; // stopped on purpose or replaced
      console.error('[InvestWorker]', error.message);
      this.engineProcess = null;
      this.finishHandshake.reject(error);
      this.rejectPending(error);
    };
    child.on('error', ended);
    child.on('exit', (code) => ended(new Error(`engine exited: ${code}`)));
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
          this.finishHandshake.resolve();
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
          if (this.restartWhenIdle && this.pending.size === 0) this.stop();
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

  rejectPending(error) {
    for (const [, { reject, timer }] of this.pending) {
      clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }

  stop() {
    this.restartWhenIdle = false;
    this.rejectPending(new Error('engine stopped'));
    const child = this.engineProcess;
    this.engineProcess = null;
    if (child) child.kill();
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

module.exports = { InvestWorker, startWorker, takeLines };

// Start on load: the Cindy host may either spawn this file or require() it.
// Tests set INVEST_WORKER_NO_AUTOSTART=1 to import the helpers only.
if (process.env.INVEST_WORKER_NO_AUTOSTART !== '1') {
  startWorker();
}

function startWorker() {
  const worker = new InvestWorker();

  // --- Cindy JSON-RPC stdio loop ---
  let buffer = '';
  process.stdin.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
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

    // Only the settings page may send these; main.js refuses them as agent tools.
    if (method === 'config_read') {
      const result = await worker.settings('read');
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
