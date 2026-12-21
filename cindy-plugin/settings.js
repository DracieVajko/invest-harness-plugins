/**
 * Invest Connector - Settings Handler for Cindy Plugin
 * Handles settings persistence, validation, and broker key management
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

class InvestSettings {
  constructor() {
    this.config = null;
    this.configDir = this.getConfigDir();
    this.configFile = path.join(this.configDir, 'config.json');
    this.keyring = this.getKeyringService();
  }

  getConfigDir() {
    const homeDir = os.homedir();
    if (process.platform === 'win32') {
      return path.join(process.env.APPDATA || homeDir, 'invest-connector');
    }
    return path.join(homeDir, '.config', 'invest-connector');
  }

  getKeyringService() {
    // Returns appropriate keyring service for the platform
    switch (process.platform) {
      case 'win32':
        return new WindowsCredentialManager();
      case 'darwin':
        return new MacOSKeychain();
      case 'linux':
        return new LinuxSecretService();
      default:
        return new FileKeyring(this.configDir);
    }
  }

  async load() {
    try {
      const data = await fs.promises.readFile(this.configFile, 'utf8');
      this.config = JSON.parse(data);
      return this.config;
    } catch (e) {
      this.config = this.getDefaultConfig();
      await this.save();
      return this.config;
    }
  }

  async save() {
    await fs.promises.mkdir(this.configDir, { recursive: true });
    await fs.promises.writeFile(this.configFile, JSON.stringify(this.config, null, 2));
  }

  getDefaultConfig() {
    return {
      engine: {
        data_dir: path.join(os.homedir(), '.invest-connector'),
        log_level: 'INFO',
        timezone: 'UTC',
      },
      brokers: {
        trading212: { enabled: false, demo: false },
        alpaca: { enabled: false, paper: true },
        ibkr: { enabled: false, readonly: true },
      },
      alerts: {
        default_take_profit: 500,
        default_stop_loss: -100,
        check_interval_minutes: 15,
      },
      news: {
        hours: 28,
        sources: ['yahoo'],
      },
      pie_builder: {
        default_risk_profile: 'moderate',
        max_stocks: 20,
      },
    };
  }

  // Broker key management
  async setBrokerKey(broker, keyName, value) {
    const service = `invest-connector/${broker}`;
    const account = keyName;
    await this.keyring.setPassword(service, account, value);
  }

  async getBrokerKey(broker, keyName) {
    const service = `invest-connector/${broker}`;
    const account = keyName;
    return this.keyring.getPassword(service, account);
  }

  async deleteBrokerKey(broker, keyName) {
    const service = `invest-connector/${broker}`;
    const account = keyName;
    await this.keyring.deletePassword(service, account);
  }

  async listBrokerKeys(broker) {
    const service = `invest-connector/${broker}`;
    return this.keyring.findCredentials(service);
  }

  // Config getters/setters
  get(key) {
    return key.split('.').reduce((obj, k) => obj?.[k], this.config);
  }

  set(key, value) {
    const parts = key.split('.');
    let obj = this.config;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!obj[parts[i]]) obj[parts[i]] = {};
      obj = obj[parts[i]];
    }
    obj[parts[parts.length - 1]] = value;
  }

  async update(settings) {
    this.config = this.deepMerge(this.config, settings);
    await this.save();
  }

  deepMerge(target, source) {
    const result = { ...target };
    for (const key of Object.keys(source)) {
      if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
        result[key] = this.deepMerge(target[key] || {}, source[key]);
      } else {
        result[key] = source[key];
      }
    }
    return result;
  }

  // Validation
  validate() {
    const errors = [];
    
    if (!this.config.engine?.data_dir) {
      errors.push('engine.data_dir is required');
    }
    
    if (this.config.brokers?.trading212?.enabled) {
      if (!this.config.brokers.trading212.api_key) {
        errors.push('Trading212 API key required when enabled');
      }
    }
    
    if (this.config.brokers?.alpaca?.enabled) {
      if (!this.config.brokers.alpaca.api_key) {
        errors.push('Alpaca API key required when enabled');
      }
    }
    
    return { valid: errors.length === 0, errors };
  }
}

// Platform-specific keyring implementations

class WindowsCredentialManager {
  async setPassword(service, account, password) {
    // execFile: arguments are passed as an argv array, never through a shell,
    // so a password containing & | " ; cannot inject commands.
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('cmdkey', [`/add:${service}`, `/user:${account}`, `/pass:${password}`], (err) => {
        if (err) reject(err); else resolve();
      });
    });
  }

  async getPassword(service, account) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      // execFile, not exec: `service` is interpolated from the broker name, so a
      // shell would turn a crafted value into a second command.
      execFile('cmdkey', [`/list:${service}`], (err, stdout) => {
        if (err) return resolve(null);
        // Parse output to find account
        // Note: Windows doesn't easily reveal stored passwords via CLI
        // This is a limitation - in practice, the engine reads directly from Credential Manager
        resolve(null);
      });
    });
  }

  async deletePassword(service, account) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('cmdkey', [`/delete:${service}`], (err) => {
        if (err) reject(err); else resolve();
      });
    });
  }

  async findCredentials(service) {
    return [];
  }
}

class MacOSKeychain {
  async setPassword(service, account, password) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('security', ['add-generic-password', '-s', service, '-a', account, '-w', password, '-U'], (err) => {
        if (err) reject(err); else resolve();
      });
    });
  }

  async getPassword(service, account) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      // execFile keeps service/account as single argv entries; with a shell they
      // could break out of the quotes and run another command.
      execFile('security', ['find-generic-password', '-s', service, '-a', account, '-w'], (err, stdout) => {
        if (err) return resolve(null);
        resolve(stdout.trim());
      });
    });
  }

  async deletePassword(service, account) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('security', ['delete-generic-password', '-s', service, '-a', account], (err) => {
        if (err) reject(err); else resolve();
      });
    });
  }

  async findCredentials(service) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      // No shell pipeline: dump the keychain and filter here, so `service`
      // is matched as plain text instead of being part of a shell command.
      execFile('security', ['dump-keychain'], (err, stdout) => {
        resolve(
          String(stdout || '')
            .split('\n')
            .filter((line) => line.includes(service)),
        );
      });
    });
  }
}

class LinuxSecretService {
  async setPassword(service, account, password) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      const child = execFile('secret-tool', ['store', `--label=${service}/${account}`, 'service', service, 'account', account], (err) => {
        if (err) reject(err); else resolve();
      });
      child.stdin.write(password);
      child.stdin.end();
    });
  }

  async getPassword(service, account) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('secret-tool', ['lookup', 'service', service, 'account', account], (err, stdout) => {
        if (err) return resolve(null);
        resolve(stdout.trim());
      });
    });
  }

  async deletePassword(service, account) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('secret-tool', ['clear', 'service', service, 'account', account], (err) => {
        if (err) reject(err); else resolve();
      });
    });
  }

  async findCredentials(service) {
    const { execFile } = require('child_process');
    return new Promise((resolve, reject) => {
      execFile('secret-tool', ['search', 'service', service], (err, stdout) => {
        resolve(stdout.trim().split('\n').filter(Boolean));
      });
    });
  }
}

class FileKeyring {
  // Fallback when no OS keyring exists. The encryption key is random per
  // install and stored in a 0600 file apart from the ciphertext. This stops
  // casual copying of keys.enc; it is not a substitute for the OS keyring,
  // which protects against a same-user attacker.
  constructor(configDir) {
    this.file = path.join(configDir, 'keys.enc');
    this.keyFile = path.join(configDir, 'keyring.key');
    this.crypto = require('crypto');
  }

  loadOrCreateKey() {
    try {
      const raw = fs.readFileSync(this.keyFile);
      if (raw.length >= 32) return raw.subarray(0, 32);
    } catch {
      // fall through and create
    }
    const key = this.crypto.randomBytes(32);
    fs.writeFileSync(this.keyFile, key, { mode: 0o600 });
    return key;
  }

  async setPassword(service, account, password) {
    const keys = await this.loadKeys();
    keys[`${service}/${account}`] = this.encrypt(password);
    await this.saveKeys(keys);
  }

  async getPassword(service, account) {
    const keys = await this.loadKeys();
    const key = `${service}/${account}`;
    if (keys[key]) {
      return this.decrypt(keys[key]);
    }
    return null;
  }

  async deletePassword(service, account) {
    const keys = await this.loadKeys();
    delete keys[`${service}/${account}`];
    await this.saveKeys(keys);
  }

  async findCredentials(service) {
    const keys = await this.loadKeys();
    return Object.keys(keys).filter(k => k.startsWith(service)).map(k => k.split('/')[1]);
  }

  async loadKeys() {
    try {
      const data = await fs.promises.readFile(this.file, 'utf8');
      return JSON.parse(data);
    } catch {
      return {};
    }
  }

  async saveKeys(keys) {
    await fs.promises.writeFile(this.file, JSON.stringify(keys, null, 2), { mode: 0o600 });
  }

  encrypt(text) {
    const algorithm = 'aes-256-gcm';
    const key = this.loadOrCreateKey();
    const iv = this.crypto.randomBytes(12);
    const cipher = this.crypto.createCipheriv(algorithm, key, iv, { authTagLength: 16 });
    const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return iv.toString('hex') + ':' + authTag.toString('hex') + ':' + encrypted.toString('hex');
  }

  decrypt(encrypted) {
    const algorithm = 'aes-256-gcm';
    const key = this.loadOrCreateKey();
    const [ivHex, authTagHex, encryptedHex] = encrypted.split(':');
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const encryptedBuf = Buffer.from(encryptedHex, 'hex');
    const decipher = this.crypto.createDecipheriv(algorithm, key, iv, { authTagLength: 16 });
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encryptedBuf), decipher.final()]).toString('utf8');
  }
}

// Export for use in main.js
module.exports = { InvestSettings, FileKeyring, WindowsCredentialManager, MacOSKeychain, LinuxSecretService };
