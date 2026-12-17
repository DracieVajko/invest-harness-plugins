// Responsive layout, reflow and zoom checks for the settings page.

import { test, expect } from '@playwright/test';
import { installFakeBridge } from './fixtures/fake-bridge.mjs';
import { SettingsPage } from './helpers/settings-page.mjs';
import { TAB_NAMES, SELECTORS } from './selectors.mjs';

async function openSettings(page, options) {
  await installFakeBridge(page, options);
  const ui = new SettingsPage(page);
  await ui.goto();
  return ui;
}

const overflowOf = (page) =>
  page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    return Math.max(doc.scrollWidth - doc.clientWidth, body.scrollWidth - body.clientWidth);
  });

test.describe('settings responsive layout', () => {
  test(
    'no horizontal overflow at 320-1920px across every tab (320 = 400% zoom, 640 = 200% zoom)',
    { tag: ['@regression'] },
    async ({ page }) => {
      const ui = await openSettings(page);
      const widths = [320, 375, 640, 768, 1280, 1920];
      const failures = [];

      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        for (const tab of TAB_NAMES) {
          await ui.openTab(tab);
          const overflow = await overflowOf(page);
          if (overflow > 1) failures.push(`${width}px/${tab}: overflow ${overflow}px`);
        }
      }

      expect(failures, failures.join('\n')).toEqual([]);
    }
  );

  test(
    'WCAG text spacing overrides do not cause horizontal overflow at 320px',
    { tag: ['@regression'] },
    async ({ page }) => {
      const ui = await openSettings(page);
      await page.setViewportSize({ width: 320, height: 720 });
      await page.addStyleTag({
        content: `
          * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
          p { margin-bottom: 2em !important; }
        `,
      });

      const failures = [];
      for (const tab of TAB_NAMES) {
        await ui.openTab(tab);
        const overflow = await overflowOf(page);
        if (overflow > 1) failures.push(`${tab}: overflow ${overflow}px`);
      }
      expect(failures, failures.join('\n')).toEqual([]);
    }
  );

  test(
    'two-column field rows stack below 600px and sit side-by-side on desktop',
    { tag: ['@regression'] },
    async ({ page }) => {
      const ui = await openSettings(page);
      await ui.openTab('general');

      const fieldBoxes = () =>
        page.evaluate(() =>
          Array.from(document.querySelectorAll('#tab-general .field-row .field'))
            .slice(0, 2)
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { x: r.x, y: r.y, width: r.width, height: r.height };
            })
        );

      await page.setViewportSize({ width: 1280, height: 900 });
      const desktop = await fieldBoxes();
      expect(desktop).toHaveLength(2);
      expect(Math.abs(desktop[0].y - desktop[1].y)).toBeLessThan(2);
      expect(desktop[1].x).toBeGreaterThan(desktop[0].x);

      await page.setViewportSize({ width: 375, height: 812 });
      const mobile = await fieldBoxes();
      expect(mobile).toHaveLength(2);
      expect(Math.abs(mobile[0].x - mobile[1].x)).toBeLessThan(1);
      expect(mobile[1].y).toBeGreaterThan(mobile[0].y + mobile[0].height - 1);
    }
  );

  test(
    'a long error toast stays inside a 320px viewport',
    { tag: ['@regression'] },
    async ({ page }) => {
      const ui = await openSettings(page, {
        writeError: 'Could not write config.yaml because the volume is full: ' + 'x'.repeat(200),
      });
      await page.setViewportSize({ width: 320, height: 720 });
      await ui.openTab('alerts');
      await ui.save('alerts');
      await expect(ui.toast()).toHaveClass(/show/);

      const box = await ui.toast().boundingBox();
      expect(box).not.toBeNull();
      expect(box.x).toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(320.5);
      expect(box.y).toBeGreaterThanOrEqual(0);

      const overflow = await overflowOf(page);
      expect(overflow).toBeLessThanOrEqual(1);
      await expect(page.locator(SELECTORS.toastText)).toContainText('volume is full');
    }
  );
});
