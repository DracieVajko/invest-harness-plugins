// Security-focused UI probes: values that come from config, alerts or bridge
// errors must render as inert text (no DOM XSS, no inline script execution).

import { test, expect } from '@playwright/test';
import { installFakeBridge, cloneConfig } from './fixtures/fake-bridge.mjs';
import { SettingsPage } from './helpers/settings-page.mjs';
import { TAB_NAMES, SELECTORS } from './selectors.mjs';

const HTML_PAYLOAD = '<img src=x onerror="window.__xss=1">';
const SVG_PAYLOAD = '<svg onload="window.__xss=2">';
const SCRIPT_PAYLOAD = '<script>window.__xss=3</script>';

test.describe('settings security probes', () => {
  test(
    'hostile config, alert and error text is rendered inert (no DOM XSS)',
    { tag: ['@security', '@regression'] },
    async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));

      const config = cloneConfig({
        general: { log_level: HTML_PAYLOAD, data_dir: SVG_PAYLOAD },
        news: { track_symbols: [SCRIPT_PAYLOAD, HTML_PAYLOAD] },
        pie_builder: { preferred_sectors: [HTML_PAYLOAD], excluded_symbols: [SVG_PAYLOAD] },
        broker: {
          default: 'Trading212',
          accounts: [
            {
              name: HTML_PAYLOAD,
              kind: 'trading212',
              enabled: true,
              api_key: HTML_PAYLOAD,
              api_secret: SVG_PAYLOAD,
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
      await installFakeBridge(page, {
        config,
        initialAlerts: [
          {
            symbol: SVG_PAYLOAD,
            take_profit: HTML_PAYLOAD,
            stop_loss: SCRIPT_PAYLOAD,
            trailing_stop: 5,
          },
        ],
      });

      const ui = new SettingsPage(page);
      await ui.goto();
      for (const tab of TAB_NAMES) await ui.openTab(tab);
      await ui.openTab('alerts');
      await expect(page.locator(SELECTORS.positionAlerts)).toContainText('<svg onload=');
      await expect(ui.field('logLevel')).toHaveValue(HTML_PAYLOAD);
      await expect(ui.field('dataDir')).toHaveValue(SVG_PAYLOAD);
      await expect(ui.field('newsSymbols')).toHaveValue(`${SCRIPT_PAYLOAD}, ${HTML_PAYLOAD}`);
      const card = page.locator('.broker-card').first();
      // Secrets are never written into DOM values: only a hint is shown.
      await expect(card.locator('[data-field="api_key"]')).toHaveValue('');
      await expect(card.locator('[data-field="api_secret"]')).toHaveValue('');
      await expect(card.locator('[data-field="api_key"]')).toHaveAttribute('placeholder', 'Stored. Type to replace.');
      await expect(card.locator('[data-field="name"]')).toHaveValue(HTML_PAYLOAD);
      await expect(page.locator('#brokerSummary')).toContainText('<img src=x');

      const state = await page.evaluate(() => ({
        xss: window.__xss,
        imgCount: document.querySelectorAll('img').length,
        scriptCount: document.querySelectorAll('script').length,
        alertSvgs: document.querySelectorAll('#positionAlerts svg, #positionAlerts img').length,
        alertText: document.getElementById('positionAlerts').textContent,
        brokerInjected: document.querySelectorAll('#tab-brokers img, #tab-brokers script').length,
      }));

      expect(state.xss).toBeUndefined();
      expect(state.imgCount).toBe(0);
      expect(state.scriptCount).toBe(1); // only the external settings-ui.js
      expect(state.alertSvgs).toBe(0);
      expect(state.alertText).toContain('<svg onload=');
      expect(state.brokerInjected).toBe(0);
      expect(pageErrors).toEqual([]);
    }
  );

  test(
    'hostile bridge error text is shown in the toast as plain text',
    { tag: ['@security', '@regression'] },
    async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      const payload = '<img src=x onerror="window.__xss=4">';

      await installFakeBridge(page, { writeError: payload });
      const ui = new SettingsPage(page);
      await ui.goto();
      await ui.openTab('alerts');
      await ui.save('alerts');

      await expect(ui.toast()).toHaveAttribute('data-kind', 'error');
      await expect(ui.toastText()).toContainText(payload);

      const state = await page.evaluate(() => ({
        xss: window.__xss,
        toastImgs: document.querySelectorAll('#toast img, #toast script').length,
        toastSvgs: document.querySelectorAll('#toast svg').length,
      }));
      expect(state.xss).toBeUndefined();
      expect(state.toastImgs).toBe(0);
      expect(state.toastSvgs).toBe(1); // constant toast icon only
      expect(pageErrors).toEqual([]);
    }
  );
});
