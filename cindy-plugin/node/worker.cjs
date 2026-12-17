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
};

class InvestWorker {
  constructor() {
    this.engineProcess = null;
    this.requestId = 0;
    this.pending = new Map();
    this.initialized = false;
    this.stdinClosed = false;
    this.inflight = 0;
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
    return fs.existsSync(cfg) ? cfg : null;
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

    this.engineProcess.stderr.on('data', (data) => {
      console.error(`[InvestWorker] engine: ${data}`);
    });

    this.engineProcess.on('error', (err) => {
      console.error('[InvestWorker] engine process error:', err);
      this.initialized = false;
    });

    this.engineProcess.on('exit', (code) => {
      console.error(`[InvestWorker] engine exited: ${code}`);
      this.initialized = false;
      for (const [, { reject }] of this.pending) {
        reject(new Error(`engine exited: ${code}`));
      }
      this.pending.clear();
    });

    await new Promise((resolve) => setTimeout(resolve, 300));
    this.initialized = true;
  }

  handleResponse(data) {
    for (const line of data.split('\n')) {
      if (!line.trim()) continue;
      try {
        const res = JSON.parse(line);
        // Engine replies may be wrapped as a tools/call result.
        if (res.id && this.pending.has(res.id)) {
          const { resolve, reject } = this.pending.get(res.id);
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

    const id = ++this.requestId;
    const request = {
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: method, arguments: params },
    };

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.engineProcess.stdin.write(JSON.stringify(request) + '\n', (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('engine request timeout (120s)'));
        }
      }, 120000);
    });
  }

  stop() {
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
