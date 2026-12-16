/**
 * Invest Connector - Cindy Plugin Entry Point
 * Bridges Cindy plugin protocol to Rust engine via stdio JSON-RPC
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

class InvestConnector {
  constructor() {
    this.process = null;
    this.requestId = 0;
    this.pending = new Map();
    this.initialized = false;
    this.config = this.loadConfig();
  }

  loadConfig() {
    const configDir = this.getConfigDir();
    const configPath = path.join(configDir, 'config.json');
    
    if (fs.existsSync(configPath)) {
      try {
        return JSON.parse(fs.readFileSync(configPath, 'utf8'));
      } catch (e) {
        console.error('Failed to load config:', e);
      }
    }
    return this.getDefaultConfig();
  }

  getDefaultConfig() {
    const homeDir = os.homedir();
    const dataDir = path.join(homeDir, '.invest-connector');
    
    return {
      engine: {
        data_dir: dataDir,
        log_level: 'INFO',
        timezone: 'UTC',
      },
      brokers: {
        trading212: { enabled: false, api_key: '', api_secret: '', demo: false },
        alpaca: { enabled: false, api_key: '', api_secret: '', paper: true },
        ibkr: { enabled: false, host: '127.0.0.1', port: 4002, client_id: 1 },
      },
      alerts: {
        default_take_profit: 500,  // EUR
        default_stop_loss: -100,   // EUR
        check_interval_minutes: 15,
      },
      news: {
        hours: 28,
        sources: ['yahoo', 'alpha_vantage'],
      },
      pie_builder: {
        default_risk_profile: 'moderate',
        max_stocks: 20,
      },
    };
  }

  getConfigDir() {
    const homeDir = os.homedir();
    if (process.platform === 'win32') {
      return path.join(process.env.APPDATA || homeDir, 'invest-connector');
    }
    return path.join(homeDir, '.config', 'invest-connector');
  }

  getEnginePath() {
    // Try to find the compiled engine binary
    const candidates = [
      path.join(__dirname, '..', '..', 'target', 'release', 'invest'),
      path.join(__dirname, '..', '..', 'target', 'debug', 'invest'),
      path.join(__dirname, 'invest'),
      'invest', // In PATH
    ];

    for (const candidate of candidates) {
      const fullPath = candidate.endsWith('.exe') ? candidate : 
        (process.platform === 'win32' ? candidate + '.exe' : candidate);
      if (fs.existsSync(fullPath)) {
        return fullPath;
      }
    }
    return 'invest'; // Fallback to PATH
  }

  async start() {
    if (this.initialized) return;

    const enginePath = this.getEnginePath();
    const args = ['mcp', '--stdio'];
    
    console.log(`Starting engine: ${enginePath} ${args.join(' ')}`);

    this.process = spawn(enginePath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, INVEST_CONFIG_DIR: this.getConfigDir() },
    });

    this.process.stdout.on('data', (data) => {
      this.handleResponse(data.toString());
    });

    this.process.stderr.on('data', (data) => {
      console.error(`Engine stderr: ${data}`);
    });

    this.process.on('error', (err) => {
      console.error('Engine process error:', err);
      this.initialized = false;
    });

    this.process.on('exit', (code) => {
      console.log(`Engine exited with code ${code}`);
      this.initialized = false;
    });

    // Wait for initialization
    await new Promise((resolve) => setTimeout(resolve, 1000));
    this.initialized = true;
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
            reject(new Error(response.error.message));
          } else {
            resolve(response.result);
          }
        }
      } catch (e) {
        console.error('Failed to parse response:', line, e);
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
      this.process.stdin.write(message, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });

      // Timeout after 60 seconds
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Request timeout'));
        }
      }, 60000);
    });
  }

  // Tool implementations
  async status() {
    return this.call('health_check');
  }

  async analyze(format = 'markdown', saveReport = true) {
    return this.call('analyze', { format, save_report: saveReport });
  }

  async health() {
    return this.call('health_check');
  }

  async portfolio(detail = false, account = null) {
    return this.call('get_portfolio', { detail, account });
  }

  async market() {
    return this.call('get_market_overview');
  }

  async signals(symbol = null, minStrength = 0.3) {
    return this.call('generate_signals', { symbol, min_strength: minStrength });
  }

  async risk() {
    return this.call('assess_risk');
  }

  async earnings(days = 7, holdingsOnly = true) {
    return this.call('check_earnings', { days, holdings_only: holdingsOnly });
  }

  async screen(criteria = {}) {
    return this.call('screen_stocks', criteria);
  }

  async buildPie(params) {
    return this.call('build_pie', params);
  }

  async alerts(action, params = {}) {
    return this.call('set_alert', { action, ...params });
  }

  async news(hours = 28, symbols = []) {
    return this.call('get_news', { hours, symbols });
  }

  async brokerSync(broker = 'all', account = null) {
    return this.call('sync_broker', { broker, account });
  }

  async placeOrder(params) {
    return this.call('place_order', params);
  }

  async reports(limit = 10, read = false, format = 'markdown') {
    return this.call('get_reports', { limit, read, format });
  }

  async watchlist(action, params = {}) {
    return this.call('manage_watchlist', { action, ...params });
  }

  async config(action, key = null, value = null, broker = null) {
    return this.call('config', { action, key, value, broker });
  }

  async init(params = {}) {
    return this.call('init', params);
  }

  stop() {
    if (this.process) {
      this.process.kill();
      this.process = null;
      this.initialized = false;
    }
  }
}

// Cindy plugin interface
const connector = new InvestConnector();

// Export for Cindy
module.exports = {
  name: 'invest-connector',
  version: '0.1.0',
  
  async initialize(context) {
    console.log('Invest Connector initializing...');
    await connector.start();
    console.log('Invest Connector ready');
    return { success: true };
  },

  async shutdown() {
    connector.stop();
    return { success: true };
  },

  // Tool handlers
  async invest_status() {
    return connector.status();
  },

  async invest_analyze({ format = 'markdown', save_report = true }) {
    return connector.analyze(format, save_report);
  },

  async invest_health() {
    return connector.health();
  },

  async invest_portfolio({ detail = false, account = null }) {
    return connector.portfolio(detail, account);
  },

  async invest_market() {
    return connector.market();
  },

  async invest_signals({ symbol = null, min_strength = 0.3 }) {
    return connector.signals(symbol, min_strength);
  },

  async invest_risk() {
    return connector.risk();
  },

  async invest_earnings({ days = 7, holdings_only = true }) {
    return connector.earnings(days, holdings_only);
  },

  async invest_screen(criteria) {
    return connector.screen(criteria);
  },

  async invest_build_pie(params) {
    return connector.buildPie(params);
  },

  async invest_alerts({ action = 'list', ...params }) {
    return connector.alerts(action, params);
  },

  async invest_news({ hours = 28, symbols = [] }) {
    return connector.news(hours, symbols);
  },

  async invest_broker_sync({ broker = 'all', account = null }) {
    return connector.brokerSync(broker, account);
  },

  async invest_place_order(params) {
    return connector.placeOrder(params);
  },

  async invest_reports({ limit = 10, read = false, format = 'markdown' }) {
    return connector.reports(limit, read, format);
  },

  async invest_watchlist({ action = 'list', ...params }) {
    return connector.watchlist(action, params);
  },

  async invest_config({ action = 'show', key = null, value = null, broker = null }) {
    return connector.config(action, key, value, broker);
  },

  async invest_init(params) {
    return connector.init(params);
  },
};

// CLI support for standalone use
if (require.main === module) {
  const args = process.argv.slice(2);
  const command = args[0] || 'help';

  async function runCLI() {
    await connector.start();

    try {
      let result;
      switch (command) {
        case 'analyze':
          result = await connector.analyze(args[1] || 'markdown');
          break;
        case 'health':
          result = await connector.health();
          break;
        case 'portfolio':
          result = await connector.portfolio(args.includes('--detail'));
          break;
        case 'market':
          result = await connector.market();
          break;
        case 'signals':
          result = await connector.signals(args[1] || null);
          break;
        case 'risk':
          result = await connector.risk();
          break;
        case 'earnings':
          result = await connector.earnings(parseInt(args[1]) || 7);
          break;
        case 'build-pie':
          result = await connector.buildPie({
            risk_profile: args[1] || 'moderate',
            max_stocks: parseInt(args[2]) || 20,
            interactive: true,
          });
          break;
        case 'alerts':
          result = await connector.alerts(args[1] || 'list', {
            symbol: args[2],
            take_profit: args[3],
            stop_loss: args[4],
          });
          break;
        case 'sync':
          result = await connector.brokerSync(args[1] || 'all');
          break;
        case 'reports':
          result = await connector.reports(parseInt(args[1]) || 10);
          break;
        case 'init':
          result = await connector.init({
            data_dir: args[1],
            brokers: args.slice(2),
          });
          break;
        default:
          console.log(`
Invest Connector CLI

Usage: invest <command> [options]

Commands:
  analyze [format]     Run full analysis (markdown|json|html)
  health               Quick health check
  portfolio [--detail] Show portfolio
  market               Market overview
  signals [symbol]     Generate signals
  risk                 Risk assessment
  earnings [days]      Upcoming earnings
  build-pie <risk>     Build portfolio pie (conservative|moderate|aggressive)
  alerts <action>      Manage alerts (set|list|check|remove)
  sync [broker]        Sync with broker
  reports [limit]      Show recent reports
  init [dir] [brokers] Initialize configuration

Examples:
  invest analyze markdown
  invest build-pie moderate 20
  invest alerts set AAPL +500 -100
  invest sync trading212
  invest init ~/.invest-connector trading212 alpaca
`);
      }
      console.log(result);
    } catch (err) {
      console.error('Error:', err.message);
      process.exit(1);
    } finally {
      connector.stop();
    }
  }

  runCLI();
}