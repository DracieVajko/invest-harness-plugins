// WCAG 2.2 AA + keyboard + reduced-motion coverage for the settings page.

import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { installFakeBridge } from './fixtures/fake-bridge.mjs';
import { SettingsPage } from './helpers/settings-page.mjs';
import { TAB_NAMES, SELECTORS } from './selectors.mjs';

const require = createRequire(import.meta.url);
const axeSource = require('axe-core').source;

test.describe('settings accessibility', () => {
  /** @type {SettingsPage} */
  let ui;

  test.beforeEach(async ({ page }) => {
    await installFakeBridge(page);
    ui = new SettingsPage(page);
  });

  test(
    'axe-core WCAG 2.2 AA passes on every tab in light and dark themes',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();
      await page.addScriptTag({ content: axeSource });

      const failures = [];
      const bodyBackgrounds = {};
      for (const scheme of ['light', 'dark']) {
        // Reduced motion keeps theme/tab transitions instant so axe measures
        // the settled palette rather than an in-between blended frame.
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        const bodyBg = await page.evaluate(
          () => getComputedStyle(document.body).backgroundColor
        );
        bodyBackgrounds[scheme] = bodyBg;
        if (!bodyBg || bodyBg === 'rgba(0, 0, 0, 0)') {
          failures.push(`${scheme}: body background is transparent`);
        }

        for (const tab of TAB_NAMES) {
          await ui.openTab(tab);
          const violations = await page.evaluate(async () => {
            const result = await window.axe.run(document, {
              runOnly: {
                type: 'tag',
                values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
              },
            });
            return result.violations.map(
              (v) =>
                `${v.id} (${v.impact}): ${v.help} [${v.nodes.length} node(s): ${v.nodes
                  .map((n) => n.target.join(' '))
                  .join(', ')}]`
            );
          });
          for (const violation of violations) {
            failures.push(`${scheme}/${tab}: ${violation}`);
          }
        }
      }

      if (bodyBackgrounds.light === bodyBackgrounds.dark) {
        failures.push(`light and dark themes share body background ${bodyBackgrounds.light}`);
      }
      expect(failures, failures.join('\n')).toEqual([]);
    }
  );

  test(
    'every form control and button has an accessible name',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();
      const missing = [];

      for (const tab of TAB_NAMES) {
        await ui.openTab(tab);
        const problems = await page.evaluate(() => {
          const out = [];
          const visible = (el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          };
          for (const el of document.querySelectorAll(
            'input:not([type="hidden"]), select, textarea'
          )) {
            if (!visible(el)) continue;
            const hasLabel =
              (el.labels && el.labels.length > 0) ||
              el.getAttribute('aria-label') ||
              el.getAttribute('aria-labelledby');
            if (!hasLabel) out.push(`control ${el.id || el.outerHTML.slice(0, 80)}`);
          }
          for (const el of document.querySelectorAll('button, a[href], [role="tab"]')) {
            if (!visible(el)) continue;
            const name =
              (el.textContent || '').trim() ||
              el.getAttribute('aria-label') ||
              el.getAttribute('aria-labelledby');
            if (!name) out.push(`interactive ${el.id || el.outerHTML.slice(0, 80)}`);
          }
          return out;
        });
        for (const problem of problems) missing.push(`${tab}: ${problem}`);
      }

      expect(missing).toEqual([]);
    }
  );

  test(
    'interactive targets are at least 44x44 CSS px',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();
      const tooSmall = [];

      for (const tab of TAB_NAMES) {
        await ui.openTab(tab);
        const problems = await page.evaluate(() => {
          const out = [];
          const seen = new Set();
          const controls = document.querySelectorAll(
            'button, input:not([type="hidden"]), select, textarea, a[href], [role="tab"]'
          );
          for (const el of controls) {
            const own = el.getBoundingClientRect();
            if (own.width === 0 || own.height === 0) continue;
            // A wrapping label is part of the click/touch target.
            const target = el.closest('label') || el;
            if (seen.has(target)) continue;
            seen.add(target);
            const rect = target.getBoundingClientRect();
            if (rect.width < 44 || rect.height < 44) {
              out.push(
                `${el.id || (el.textContent || '').trim().slice(0, 24) || el.tagName} ${Math.round(
                  rect.width
                )}x${Math.round(rect.height)}`
              );
            }
          }
          return out;
        });
        for (const problem of problems) tooSmall.push(`${tab}: ${problem}`);
      }

      expect(tooSmall).toEqual([]);
    }
  );

  test(
    'tablist follows the WAI-ARIA keyboard pattern with roving tabindex',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();
      const tab = (name) => ui.tab(name);
      const assertActive = async (name) => {
        await expect(tab(name)).toBeFocused();
        await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
        await expect(tab(name)).toHaveAttribute('tabindex', '0');
        await expect(ui.panel(name)).toBeVisible();
        for (const other of TAB_NAMES) {
          if (other === name) continue;
          await expect(tab(other)).toHaveAttribute('aria-selected', 'false');
          await expect(tab(other)).toHaveAttribute('tabindex', '-1');
          await expect(ui.panel(other)).toBeHidden();
        }
      };

      await tab('general').focus();
      await assertActive('general');

      await page.keyboard.press('ArrowRight');
      await assertActive('brokers');
      await page.keyboard.press('ArrowRight');
      await assertActive('alerts');
      await page.keyboard.press('End');
      await assertActive('advanced');
      await page.keyboard.press('ArrowRight');
      await assertActive('general'); // wraps forward
      await page.keyboard.press('ArrowLeft');
      await assertActive('advanced'); // wraps backward
      await page.keyboard.press('Home');
      await assertActive('general');
    }
  );

  test(
    'keyboard focus shows a visible focus indicator on tabs, inputs, buttons, toggles and checkboxes',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();

      // First Tab lands on the active tab and paints its ring.
      await page.keyboard.press('Tab');
      await expect(ui.tab('general')).toBeFocused();
      const tabShadow = await ui.tab('general').evaluate((el) => getComputedStyle(el).boxShadow);
      expect(tabShadow).not.toBe('none');

      // Next Tab enters the active panel: dataDir -> logLevel -> timezone -> Test Connections.
      await page.keyboard.press('Tab');
      await expect(ui.field('dataDir')).toBeFocused();
      const inputShadow = await ui.field('dataDir').evaluate(
        (el) => getComputedStyle(el).boxShadow
      );
      expect(inputShadow).not.toBe('none');

      await page.keyboard.press('Tab'); // logLevel
      await page.keyboard.press('Tab'); // timezone
      await page.keyboard.press('Tab'); // btn-test-connection
      await expect(page.locator('#btn-test-connection')).toBeFocused();
      const buttonShadow = await page.evaluate(
        () => getComputedStyle(document.getElementById('btn-test-connection')).boxShadow
      );
      expect(buttonShadow).not.toBe('none');

      // Switch to Brokers with the keyboard, then Tab through the account card.
      await ui.tab('general').focus();
      await page.keyboard.press('ArrowRight');
      await expect(ui.tab('brokers')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.locator('#acc-0-name')).toBeFocused();
      await page.keyboard.press('Tab'); // broker kind
      await expect(page.locator('#acc-0-kind')).toBeFocused();
      await page.keyboard.press('Tab'); // enabled toggle
      await expect(page.locator('#acc-0-enabled')).toBeFocused();
      const toggleShadow = await page.evaluate(
        () => getComputedStyle(document.querySelector('#acc-0-enabled + .toggle-slider')).boxShadow
      );
      expect(toggleShadow).not.toBe('none');

      // Toggle off hides the fields; toggle on reveals them again.
      await page.keyboard.press('Space');
      await expect(page.locator('#acc-0-enabled')).not.toBeChecked();
      await expect(page.locator('.broker-card').first().locator('.broker-fields')).toBeHidden();
      await page.keyboard.press('Space');
      await expect(page.locator('#acc-0-enabled')).toBeChecked();
      await expect(page.locator('.broker-card').first().locator('.broker-fields')).toBeVisible();

      // Only account: its Remove button is disabled and skipped by Tab.
      // Next come API key / secret / Base URL, then the Demo checkbox.
      await page.keyboard.press('Tab'); // API key
      await expect(page.locator('#acc-0-api_key')).toBeFocused();
      await page.keyboard.press('Tab'); // API secret
      await page.keyboard.press('Tab'); // Base URL
      await page.keyboard.press('Tab'); // Demo checkbox
      await expect(page.locator('#acc-0-demo')).toBeFocused();
      const checkboxOutline = await page
        .locator('#acc-0-demo')
        .evaluate((el) => getComputedStyle(el).outlineStyle);
      expect(checkboxOutline).toBe('solid');
    }
  );

  test(
    'position alerts can be added with Enter and saved with the keyboard',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();
      await ui.tab('general').focus();
      await page.keyboard.press('ArrowRight'); // brokers
      await page.keyboard.press('ArrowRight'); // alerts
      await expect(ui.tab('alerts')).toBeFocused();

      await ui.field('alertSymbol').focus();
      await page.keyboard.type('msft');
      await page.keyboard.press('Enter');
      await expect(page.locator(SELECTORS.positionAlerts)).toContainText('MSFT');
      await expect(ui.toast()).toHaveAttribute('data-kind', 'ok');

      await ui.saveButton('alerts').focus();
      await page.keyboard.press('Enter');
      await ui.expectToast('Saved to config.yaml.', 'ok');
    }
  );

  test(
    'prefers-reduced-motion removes transitions',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();

      const normal = await page.evaluate(
        () => getComputedStyle(document.querySelector('.tab')).transitionDuration
      );
      expect(normal).not.toBe('0s');

      // WebKit only applies the media query at load time, so reload after emulating.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await ui.goto();
      const durations = await page.evaluate(() => {
        const selectors = [
          '.toast',
          '.tab',
          '.btn-primary',
          '.toggle-slider',
          'input',
          'select',
        ];
        const values = selectors.map((sel) => [
          sel,
          getComputedStyle(document.querySelector(sel)).transitionDuration,
        ]);
        values.push([
          '.toggle-slider::before',
          getComputedStyle(document.querySelector('.toggle-slider'), '::before')
            .transitionDuration,
        ]);
        return values;
      });

      for (const [selector, value] of durations) {
        const parts = value.split(',').map((part) => part.trim());
        expect(
          parts.every((part) => part === '0s'),
          `${selector} transition-duration is "${value}"`
        ).toBe(true);
      }
    }
  );

  test(
    'status messages use polite live regions and decorative icons are hidden',
    { tag: ['@a11y', '@regression'] },
    async ({ page }) => {
      await ui.goto();
      await expect(ui.toast()).toHaveAttribute('role', 'status');
      await expect(ui.toast()).toHaveAttribute('aria-live', 'polite');
      await expect(page.locator('#toast .toast-icon')).toHaveAttribute('aria-hidden', 'true');
      await expect(page.locator(SELECTORS.positionAlerts)).toHaveAttribute('aria-live', 'polite');
      await expect(page.locator(SELECTORS.alertForm)).toHaveAttribute('novalidate', '');
    }
  );
});
