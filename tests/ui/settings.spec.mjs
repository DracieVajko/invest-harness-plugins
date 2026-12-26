// Functional / smoke tests for the Invest Connector settings page.
// The real page + settings-ui.js run against a deterministic fake bridge.

import { test, expect } from '@playwright/test';
import { installFakeBridge, cloneConfig, MASK } from './fixtures/fake-bridge.mjs';
import { SettingsPage } from './helpers/settings-page.mjs';
import { TAB_NAMES, SELECTORS } from './selectors.mjs';

test.describe('settings page behaviour', () => {
  let consoleErrors;
  let pageErrors;
  let dialogs;

  test.beforeEach(async ({ page }) => {
    consoleErrors = [];
    pageErrors = [];
    dialogs = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
  });

  test.afterEach(() => {
    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(consoleErrors, 'browser console errors').toEqual([]);
    expect(dialogs, 'native dialogs must not be used').toEqual([]);
  });

  test(
    'loads settings from the bridge within the 3s performance budget',
    { tag: ['@smoke', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);

      const started = Date.now();
      await ui.goto();
      await expect(page.locator(SELECTORS.engineStatus)).toHaveText('Engine connected');
      const elapsed = Date.now() - started;

      expect(elapsed, `initial render took ${elapsed}ms`).toBeLessThan(3000);
      await expect(page).toHaveTitle(/Invest/);
      await expect(page.locator('.tab')).toHaveCount(TAB_NAMES.length);
      await expect(ui.field('dataDir')).toHaveValue(/invest-connector/);
      await expect(ui.field('logLevel')).toHaveValue('INFO');
      await expect(ui.field('baseCurrency')).toHaveValue('USD');
      await expect(ui.field('defaultTakeProfit')).toHaveValue('500');
    }
  );

  test(
    'every tab switches panels, updates aria-selected and has its own save button',
    { tag: ['@smoke', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();

      for (const name of TAB_NAMES) {
        await ui.openTab(name);
        await expect(ui.tab(name)).toHaveAttribute('aria-selected', 'true');
        await expect(ui.panel(name)).toBeVisible();
        await expect(ui.saveButton(name)).toBeVisible();
        for (const other of TAB_NAMES) {
          if (other === name) continue;
          await expect(ui.tab(other)).toHaveAttribute('aria-selected', 'false');
          await expect(ui.panel(other)).toBeHidden();
        }
      }
    }
  );

  test(
    'saving sends only what changed and shows the success toast',
    { tag: ['@smoke', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('alerts');

      await ui.field('defaultTakeProfit').fill('750');
      await ui.save('alerts');

      await ui.expectToast('Settings saved.', 'ok');
      const writes = await ui.writes();
      expect(writes).toHaveLength(1);
      expect(writes[0]).toEqual({ config: { alerts: { default_take_profit: 750 } }, confirm_live: false });

      // Every kind of field is sent as the type the engine expects.
      await ui.openTab('advanced');
      await ui.field('cashReserve').fill('7.5');
      await page.locator('#enableTechnical').uncheck();
      await ui.openTab('news');
      await ui.field('newsSymbols').fill('MSFT, NVDA,');
      await ui.save('news');
      await expect.poll(async () => (await ui.writes()).length).toBe(2);
      expect((await ui.writes())[1].config).toEqual({
        portfolio: { min_cash_reserve_pct: 7.5 },
        signals: { enable_technical: false },
        news: { track_symbols: ['MSFT', 'NVDA'] },
      });
    }
  );

  test(
    'toast auto-dismisses after 2.8 seconds',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('alerts');
      await ui.save('alerts');
      await expect(ui.toast()).toHaveClass(/show/);
      await expect(ui.toast()).not.toHaveClass(/show/, { timeout: 4500 });
    }
  );

  test(
    'Test Connections shows health output in-page',
    { tag: ['@smoke', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('general');

      await page.locator('#btn-test-connection').click();

      await expect(page.locator(SELECTORS.engineDetail)).toBeVisible();
      await expect(page.locator(SELECTORS.engineDetail)).toContainText('Portfolio Value');
      await ui.expectToast('Engine is reachable.', 'ok');
      await expect(page.locator(SELECTORS.engineStatus)).toHaveText('Engine connected');
    }
  );

  test(
    'broker toggle reveals fields and the practice switch changes the address',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('brokers');

      const card = page.locator('.broker-card').first();
      const toggle = card.locator('label.toggle');
      const enabled = card.locator('[data-field="enabled"]');

      await expect(enabled).toBeChecked();
      await expect(card.locator('.broker-fields')).toBeVisible();

      await toggle.click();
      await expect(enabled).not.toBeChecked();
      await expect(card.locator('.broker-fields')).toBeHidden();

      await toggle.click();
      await expect(enabled).toBeChecked();
      await expect(card.locator('.broker-fields')).toBeVisible();

      const demo = card.locator('[data-field="demo"]');
      const account = async () => (await ui.writes()).at(-1).config.broker.accounts[0];
      await demo.check();
      await ui.save('brokers');
      await ui.expectToast('Settings saved.', 'ok');
      expect(await account()).toMatchObject({ demo: true, base_url: 'https://demo.trading212.com/api/v0' });

      await demo.uncheck();
      await ui.save('brokers');
      await expect.poll(async () => (await ui.writes()).length).toBe(2);
      expect(await account()).toMatchObject({ demo: false, base_url: 'https://live.trading212.com/api/v0' });
    }
  );

  test(
    'stored keys never reach the page or the saved request',
    { tag: ['@regression'] },
    async ({ page }) => {
      const config = cloneConfig({
        broker: {
          default: 'Trading212',
          accounts: [
            {
              name: 'Trading212',
              kind: 'trading212',
              enabled: true,
              api_key: MASK,
              api_secret: MASK,
              base_url: 'https://live.trading212.com/api/v0',
              demo: false,
              host: '127.0.0.1',
              port: 4002,
              client_id: 1,
              readonly: true,
              timeout_seconds: 30,
            },
          ],
        },
      });
      await installFakeBridge(page, { config });
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('brokers');

      const card = page.locator('.broker-card').first();
      const apiKey = card.locator('[data-field="api_key"]');
      const apiSecret = card.locator('[data-field="api_secret"]');
      await expect(apiKey).toHaveAttribute('type', 'password');
      await expect(apiSecret).toHaveAttribute('type', 'password');
      // Stored secrets are never placed in DOM values; only a hint.
      await expect(apiKey).toHaveValue('');
      await expect(apiSecret).toHaveValue('');
      await expect(apiKey).toHaveAttribute('placeholder', 'Stored. Type to replace.');
      await expect(apiSecret).toHaveAttribute('placeholder', 'Stored. Type to replace.');

      // Renaming sends the old name, so the engine keeps the stored keys.
      await card.locator('[data-field="name"]').fill('Savings');
      await ui.save('brokers');
      await ui.expectToast('Settings saved.', 'ok');

      let writes = await ui.writes();
      expect(writes).toHaveLength(1);
      expect(writes[0].config.broker).toEqual({
        default: 'Savings',
        accounts: [
          { was: 'Trading212', name: 'Savings', kind: 'trading212', enabled: true, demo: false, base_url: 'https://live.trading212.com/api/v0' },
        ],
      });

      // Typing a new key rotates it; the untouched secret stays stored.
      await apiKey.fill('rotated-key-999');
      await ui.save('brokers');
      await expect
        .poll(async () => (await ui.writes()).length, { message: 'second write sent' })
        .toBe(2);
      writes = await ui.writes();
      expect(writes[1].config.broker.accounts[0]).toMatchObject({ was: 'Savings', api_key: 'rotated-key-999' });
      expect(writes[1].config.broker.accounts[0]).not.toHaveProperty('api_secret');
      await expect(apiKey).toHaveValue('');
    }
  );

  test(
    'alert preview updates live from the alert fields',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('alerts');

      await expect(page.locator('#ruleTp')).toHaveText('+500');
      await expect(page.locator('#ruleSl')).toHaveText('-100');
      await expect(page.locator('#ruleTrail')).toHaveText('5');

      await ui.field('defaultTakeProfit').fill('1000');
      await expect(page.locator('#ruleTp')).toHaveText('+1000');
      await ui.field('defaultStopLoss').fill('-50');
      await expect(page.locator('#ruleSl')).toHaveText('-50');
      await ui.field('trailingStop').fill('7');
      await expect(page.locator('#ruleTrail')).toHaveText('7');
      await ui.openTab('general');
      await ui.field('baseCurrency').selectOption('EUR');
      await ui.openTab('alerts');
      await expect(page.locator('#alertRules')).toContainText('-50 EUR');
    }
  );

  test(
    'position alerts can be added and removed inline with validation and notifications',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('alerts');

      await expect(page.locator(SELECTORS.positionAlerts)).toContainText('No position alerts yet');

      // Empty symbol is rejected in-page.
      await page.locator('#btn-add-alert').click();
      await ui.expectToast('Enter a symbol first', 'error');

      await ui.field('alertSymbol').fill('aapl');
      await page.locator('#btn-add-alert').click();
      await expect(page.locator(SELECTORS.positionAlerts)).toContainText('AAPL');
      await expect(ui.field('alertSymbol')).toHaveValue('');
      await expect(page.locator('button[aria-label="Remove alert for AAPL"]')).toBeVisible();

      const requests = await ui.requests();
      const setRequest = requests.find((r) => r.action === 'alerts' && r.args.action === 'set');
      expect(setRequest.args.symbol).toBe('AAPL');
      expect(setRequest.args.take_profit).toBe('500');

      await page.locator('button[aria-label="Remove alert for AAPL"]').click();
      await expect(page.locator(SELECTORS.positionAlerts)).toContainText('No position alerts yet');
      await ui.expectToast('Alert removed for AAPL', 'ok');
    }
  );

  test(
    'reload discards unsaved changes without writing until Save',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('advanced');

      await ui.field('lookbackDays').fill('100');
      await page.locator('#paperTrading').uncheck();
      await page.locator('#btn-reset-advanced').click();

      await expect(ui.field('lookbackDays')).toHaveValue('252');
      await expect(page.locator('#paperTrading')).toBeChecked();
      await ui.expectToast('Unsaved changes discarded.', 'ok');
      expect(await ui.writes()).toHaveLength(0);
    }
  );

  test(
    'a failing config write shows an error toast and records no write',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page, { writeError: 'YAML write failed' });
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('alerts');

      await ui.save('alerts');
      await ui.expectToast('Save failed: YAML write failed', 'error');
      expect(await ui.writes()).toHaveLength(0);
    }
  );

  test(
    'a failing config read shows an error toast',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page, { readError: 'config.yaml unreadable' });
      const ui = new SettingsPage(page);
      await ui.goto({ waitForConfig: false });

      await ui.expectToast('Could not read the settings: config.yaml unreadable', 'error');
    }
  );

  test(
    'broker connection test reports missing or enabled brokers in-page',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('brokers');

      const card = page.locator('.broker-card').first();
      const t212Toggle = card.locator('label.toggle');

      // Disable the only account: nothing to test, but only once it is saved.
      await t212Toggle.click();
      await page.locator('#btn-test-brokers').click();
      await ui.expectToast('Save the changes first.', 'error');
      await ui.save('brokers');
      await ui.expectToast('Settings saved.', 'ok');
      await page.locator('#btn-test-brokers').click();
      await expect(page.locator(SELECTORS.brokerOutput)).toBeVisible();
      await expect(page.locator(SELECTORS.brokerOutput)).toHaveText('No account is switched on.');
      await ui.expectToast('Switch on at least one account.', 'error');

      // Enable it again: the account name is used for the sync result.
      await t212Toggle.click();
      await ui.save('brokers');
      await ui.expectToast('Settings saved.', 'ok');
      await page.locator('#btn-test-brokers').click();
      await expect(page.locator(SELECTORS.brokerOutput)).toContainText(
        'Trading212: Synced 0 positions from 1 broker(s), 0 failed'
      );
      await ui.expectToast('Accounts checked.', 'ok');
    }
  );

  test(
    'multiple named accounts can be added, made default and removed',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('brokers');

      await expect(page.locator('#brokerCards .broker-card')).toHaveCount(1);

      await page.locator('#btn-add-account').click();
      const cards = page.locator('#brokerCards .broker-card');
      await expect(cards).toHaveCount(2);

      // Rename the new account and mark it as the default.
      const second = cards.nth(1);
      await second.locator('[data-field="name"]').fill('Trading212 Live');
      await second.locator('[data-field="demo"]').uncheck();
      await second.locator('input[name="acc-default"]').check();
      await expect(page.locator('#brokerSummary')).toContainText('main: Trading212 Live');

      await ui.save('brokers');
      await ui.expectToast('Settings saved.', 'ok');
      const writes = await ui.writes();
      expect(writes).toHaveLength(1);
      const { broker } = writes[0].config;
      expect(broker.default).toBe('Trading212 Live');
      expect(broker.accounts).toHaveLength(2);
      expect(broker.accounts[1]).toMatchObject({ name: 'Trading212 Live', demo: false, readonly: true });
      expect(broker.accounts[1]).not.toHaveProperty('was');

      // Removing the second account leaves one and resets the default to it.
      await second.locator('[data-action="delete-account"]').click();
      await expect(cards).toHaveCount(1);
      await expect(page.locator('#brokerSummary')).toContainText('main: Trading212');
    }
  );

  test(
    'duplicate account names are rejected before writing config',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('brokers');

      await page.locator('#btn-add-account').click();
      const second = page.locator('#brokerCards .broker-card').nth(1);
      await second.locator('[data-field="name"]').fill('Trading212');

      await ui.save('brokers');
      await ui.expectToast('Broker account names must be unique: Trading212', 'error');
      expect(await ui.writes()).toHaveLength(0);
    }
  );

  test(
    'switching safe mode off needs a second tick',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('advanced');
      await expect(page.locator('#confirmLiveRow')).toBeHidden();
      await page.locator('#paperTrading').uncheck();
      await ui.save('advanced');
      await ui.expectToast('Confirm that safe mode should be off.', 'error');
      await expect(page.locator('#confirmLive')).toBeFocused();
      expect(await ui.writes()).toHaveLength(0);

      await page.locator('#confirmLive').check();
      await ui.save('advanced');
      await ui.expectToast('Settings saved.', 'ok');
      expect(await ui.writes()).toEqual([{ config: { trading: { paper_trading: false } }, confirm_live: true }]);
      await expect(page.locator('#confirmLiveRow')).toBeHidden();
    }
  );

  test(
    'a value out of range is not sent and the field is shown',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('advanced');
      await ui.field('maxPositionPct').fill('250');
      await ui.openTab('news');
      await ui.save('news');
      await ui.expectToast('Check this value: Largest single position (%)', 'error');
      await expect(ui.field('maxPositionPct')).toBeFocused();
      expect(await ui.writes()).toHaveLength(0);
    }
  );

  test(
    'nothing is saved while the settings could not be read',
    { tag: ['@regression'] },
    async ({ page }) => {
      await installFakeBridge(page, { readError: 'config.yaml unreadable' });
      const ui = new SettingsPage(page);
      await ui.goto({ waitForConfig: false });
      await ui.save('general');
      await ui.expectToast('Could not read the settings', 'error');
      expect(await ui.writes()).toHaveLength(0);
    }
  );

  test.describe('in Slovak', () => {
    test.use({ locale: 'sk-SK' });
    test(
      'the whole page is translated when the system language is Slovak',
      { tag: ['@regression'] },
      async ({ page }) => {
        await installFakeBridge(page);
        const ui = new SettingsPage(page);
        await ui.goto();
        await expect(page.locator('html')).toHaveAttribute('lang', 'sk');
        await expect(page.locator(SELECTORS.engineStatus)).toHaveText('Jadro je pripojené');
        const same = ['Invest', 'Invest Connector', 'Symbol', 'Percent', 'config.yaml', 'USD', 'EUR', 'GBP', 'CHF', 'CZK', 'PLN', 'Trading 212', 'Trading212'];
        const english = await page.evaluate((allowed) => {
          const words = /\b(the|and|your|this|save|changes|account|settings|with|from|value|alerts?|limits?|position|remove|not|key|use|data|risk|price)\b/i;
          const out = [];
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = n.textContent.trim();
            if (text && !n.parentElement.closest('script, pre') && !allowed.includes(text) && words.test(text)) out.push(text);
          }
          return out;
        }, same);
        expect(english).toEqual([]);
        await ui.openTab('alerts');
        await ui.save('alerts');
        await ui.expectToast('Nastavenia sú uložené.', 'ok');
      }
    );
  });
});
