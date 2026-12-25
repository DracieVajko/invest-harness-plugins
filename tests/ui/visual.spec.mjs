// Visual regression for the settings page (Chromium baselines).
//
// Baselines are compared structurally: the test injects a bundled variable
// font (identical metrics on Windows/Linux/macOS) and makes glyph paint
// transparent, so cross-OS font rasterisation cannot cause false diffs while
// layout, spacing, colours, borders, icons and states are still compared.
// Text/contrast is covered by the functional and axe accessibility specs.

import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { installFakeBridge } from './fixtures/fake-bridge.mjs';
import { SettingsPage, REPO_ROOT } from './helpers/settings-page.mjs';
import { TAB_NAMES, SELECTORS } from './selectors.mjs';

const FONT_PATH = path.join(
  REPO_ROOT,
  'node_modules',
  '@fontsource-variable',
  'inter',
  'files',
  'inter-latin-wght-normal.woff2'
);
const FONT_BASE64 = fs.readFileSync(FONT_PATH).toString('base64');

const VISUAL_CSS = `
  @font-face {
    font-family: 'Inter Test';
    font-style: normal;
    font-weight: 100 900;
    font-display: block;
    src: url(data:font/woff2;base64,${FONT_BASE64}) format('woff2-variations');
  }
  *:not(svg):not(svg *) { font-family: 'Inter Test', sans-serif !important; }
  * {
    -webkit-text-fill-color: transparent !important;
    text-shadow: none !important;
    caret-color: transparent !important;
  }
  /* Keeps every help text at least 8px away from a line break, so small
     glyph-width differences between OSes cannot change its line count. */
  .help-text { padding-right: 24px !important; }
  /* Hide OS-specific scrollbar gutters so full-page images stay aligned. */
  html { scrollbar-width: none !important; }
  html::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
`;

async function prepareVisual(page, { colorScheme = 'light', width = 1280, height = 900 } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await page.addStyleTag({ content: VISUAL_CSS });
  await page.evaluate(async () => {
    await Promise.all([
      document.fonts.load('400 14px "Inter Test"'),
      document.fonts.load('600 14px "Inter Test"'),
      document.fonts.load('700 14px "Inter Test"'),
    ]);
    await document.fonts.ready;
  });
}

test.describe('settings visual regression', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Visual baselines are Chromium-rendered; cross-browser layout is covered in responsive/accessibility specs.'
  );

  test(
    'all tabs at desktop 1280 and mobile 375 in light and dark themes',
    { tag: ['@visual', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();

      for (const scheme of ['light', 'dark']) {
        await prepareVisual(page, { colorScheme: scheme, width: 1280, height: 900 });
        for (const tab of TAB_NAMES) {
          await ui.openTab(tab);
          await expect(page).toHaveScreenshot(`desktop-1280-${scheme}-${tab}.png`, {
            fullPage: true,
          });
        }

        await prepareVisual(page, { colorScheme: scheme, width: 375, height: 812 });
        for (const tab of TAB_NAMES) {
          await ui.openTab(tab);
          await expect(page).toHaveScreenshot(`mobile-375-${scheme}-${tab}.png`, {
            fullPage: true,
          });
        }
      }
    }
  );

  test(
    'responsive breakpoints: tablet 768 and wide desktop 1920',
    { tag: ['@visual', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page);
      const ui = new SettingsPage(page);
      await ui.goto();

      await prepareVisual(page, { colorScheme: 'light', width: 768, height: 900 });
      await ui.openTab('general');
      await expect(page).toHaveScreenshot('tablet-768-light-general.png', { fullPage: true });

      await prepareVisual(page, { colorScheme: 'dark', width: 768, height: 900 });
      await ui.openTab('alerts');
      await expect(page).toHaveScreenshot('tablet-768-dark-alerts.png', { fullPage: true });

      await prepareVisual(page, { colorScheme: 'light', width: 1920, height: 1080 });
      await ui.openTab('general');
      await expect(page).toHaveScreenshot('wide-1920-light-general.png', { fullPage: true });

      await prepareVisual(page, { colorScheme: 'dark', width: 1920, height: 1080 });
      await ui.openTab('brokers');
      await expect(page).toHaveScreenshot('wide-1920-dark-brokers.png', { fullPage: true });
    }
  );

  test(
    'interactive states: alert row, enabled broker fields and success toast',
    { tag: ['@visual', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page, {
        initialAlerts: [
          { symbol: 'AAPL', take_profit: 500, stop_loss: -100, trailing_stop: 5 },
        ],
      });
      const ui = new SettingsPage(page);
      await ui.goto();
      await prepareVisual(page, { colorScheme: 'light', width: 1280, height: 900 });

      await ui.openTab('alerts');
      await expect(page.locator(SELECTORS.positionAlerts)).toContainText('AAPL');
      await expect(page).toHaveScreenshot('state-alerts-row-light.png', { fullPage: true });

      await ui.openTab('brokers');
      const card = page.locator('.broker-card').first();
      await card.locator('[data-field="demo"]').check();
      await expect(card.locator('.broker-fields')).toBeVisible();
      await expect(page).toHaveScreenshot('state-brokers-enabled-light.png', { fullPage: true });

      await ui.openTab('alerts');
      await ui.save('alerts');
      await ui.expectToast('Saved to config.yaml.', 'ok');
      await expect(page).toHaveScreenshot('state-toast-success-light.png', { fullPage: true });
    }
  );

  test(
    'error toast visual state in dark theme',
    { tag: ['@visual', '@regression'] },
    async ({ page }) => {
      await installFakeBridge(page, { writeError: 'Could not write config.yaml.' });
      const ui = new SettingsPage(page);
      await ui.goto();
      await prepareVisual(page, { colorScheme: 'dark', width: 1280, height: 900 });

      await ui.openTab('alerts');
      await ui.save('alerts');
      await ui.expectToast('Save failed', 'error');
      await expect(page).toHaveScreenshot('state-toast-error-dark.png', { fullPage: true });
    }
  );
});
