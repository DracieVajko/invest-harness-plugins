/**
 * Invest Connector - Cindy Plugin Node Worker
 * JSON-RPC stdio bridge to Rust engine
 */

const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

class InvestWorker {
  constructor() {
    this.engineProcess = null;
    this.requestId = 0;
    this.pending = new Map();
    this.initialized = false;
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
    // Try multiple locations for the engine binary
    const candidates = [
      path.join(__dirname, '..', '..', '..', 'target', 'release', 'invest'),
      path.join(__dirname, '..', '..', '..', 'target', 'debug', 'invest'),
      path.join(__dirname, '..', 'invest'),
      path.join(process.env.INVEST_BIN_PATH || '', 'invest'),
      'invest', // In PATH
    ];

    for (const candidate of candidates) {
      const fullPath = process.platform === 'win32' && !candidate.endsWith('.exe') 
        ? candidate + '.exe' 
        : candidate;
      if (fs.existsSync(fullPath)) {
        return fullPath;
      }
    }
    return 'invest'; // Fallback to PATH
  }

  async start() {
    if (this.initialized) return;

    const enginePath = this.getEnginePath();
    const configFile = path.join(this.configDir, 'config.yaml');
    
    const args = ['--config', configFile, 'mcp', '--stdio'];
    
    console.error(`[InvestWorker] Starting: ${enginePath} ${args.join(' ')}`);

    this.engineProcess = spawn(enginePath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { 
        ...process.env, 
        INVEST_CONFIG_DIR: this.configDir,
        RUST_LOG: process.env.INVEST_LOG || 'info',
      },
    });

    this.engineProcess.stdout.on('data', (data) => {
      this.handleResponse(data.toString());
    });

    this.engineProcess.stderr.on('data', (data) => {
      console.error(`[InvestWorker] Engine stderr: ${data}`);
    });

    this.engineProcess.on('error', (err) => {
      console.error('[InvestWorker] Engine process error:', err);
      this.initialized = false;
    });

    this.engineProcess.on('exit', (code, signal) => {
      console.error(`[InvestWorker] Engine exited: code=${code}, signal=${signal}`);
      this.initialized = false;
      // Reject all pending requests
      for (const [id, { reject }] of this.pending) {
        reject(new Error(`Engine exited: ${code}`));
      }
      this.pending.clear();
    });

    // Wait for engine to be ready
    await new Promise(resolve => setTimeout(resolve, 1500));
    this.initialized = true;
    console.error('[InvestWorker] Engine started successfully');
  }

  handleResponse(data) {
    const lines = data.trim().split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const response = JSON.parse(line);
        if (response.id && this.pending.has(response.id)) {
          const { resolve, reject } = this.pending.get(response.id);
          this.pending.delete(response.id);
          if (response.error) {
            reject(new Error(response.error.message || JSON.stringify(response.error)));
          } else {
            resolve(response.result);
          }
        }
      } catch (e) {
        console.error('[InvestWorker] Failed to parse response:', line, e);
      }
    }
  }

  async call(method, params = {}) {
    if (!this.initialized) {
      await this.start();
    }

    const id = ++this.requestId;
    const request = { jsonrpc: '2.0', id, method, params };

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      
      const message = JSON.stringify(request) + '\n';
      this.engineProcess.stdin.write(message, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });

      // Timeout after 120 seconds for long-running analysis
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Request timeout (120s)'));
        }
      }, 120000);
    });
  }

  stop() {
    if (this.engineProcess) {
      this.engineProcess.kill('SIGTERM');
      this.engineProcess = null;
      this.initialized = false;
    }
  }
}

// JSON-RPC Server for Cindy
const worker = new InvestWorker();

// Read stdin for requests
let buffer = '';
process.stdin.on('data', (data) => {
  buffer += data.toString();
  const lines = buffer.split('\n');
  buffer = lines.pop() || '';
  
  for (const line of lines) {
    if (!line.trim()) continue;
    handleRequest(line);
  }
});

async function handleRequest(line) {
  try {
    const request = JSON.parse(line);
    const { id, method, params } = request;

    if (!method) {
      sendResponse(id, null, { code: -32600, message: 'Invalid Request: method required' });
      return;
    }

    let result;
    try {
      result = await worker.call(method, params);
    } catch (err) {
      sendResponse(id, null, { code: -32603, message: err.message });
      return;
    }

    sendResponse(id, result);
  } catch (e) {
    console.error('[InvestWorker] Request handling error:', e);
  }
}

function sendResponse(id, result, error) {
  const response = { jsonrpc: '2.0', id };
  if (error) {
    response.error = error;
  } else {
    response.result = result;
  }
  process.stdout.write(JSON.stringify(response) + '\n');
}

// Handle shutdown
process.on('SIGTERM', () => {
  worker.stop();
  process.exit(0);
});

process.on('SIGINT', () => {
  worker.stop();
  process.exit(0);
});

console.error('[InvestWorker] Node worker ready');