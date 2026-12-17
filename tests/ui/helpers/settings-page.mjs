// Page object for cindy-plugin/settings.html (shared by all UI specs).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect } from '@playwright/test';
import { SELECTORS } from '../selectors.mjs';

const HELPERS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HELPERS_DIR, '../../..');
export const SETTINGS_URL = pathToFileURL(
  path.join(REPO_ROOT, 'cindy-plugin', 'settings.html')
).href;

export class SettingsPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
  }

  async goto({ waitForConfig = true } = {}) {
    await this.page.goto(SETTINGS_URL);
    if (waitForConfig) {
      await this.page.waitForFunction(
        () => {
          const node = document.getElementById('dataDir');
          return !!node && node.value.length > 0;
        },
        null,
        { timeout: 5000 }
      );
    }
  }

  tab(name) {
    return this.page.locator(SELECTORS.tab(name));
  }

  panel(name) {
    return this.page.locator(SELECTORS.tabPanel(name));
  }

  async openTab(name) {
    await this.tab(name).click();
    await expect(this.panel(name)).toBeVisible();
  }

  saveButton(tab) {
    return this.page.locator(SELECTORS.saveButton(tab));
  }

  async save(tab) {
    await this.saveButton(tab).click();
  }

  toast() {
    return this.page.locator(SELECTORS.toast);
  }

  toastText() {
    return this.page.locator(SELECTORS.toastText);
  }

  async expectToast(text, kind = 'ok') {
    await expect(this.toast()).toHaveClass(/show/);
    await expect(this.toast()).toHaveAttribute('data-kind', kind);
    await expect(this.toastText()).toContainText(text);
  }

  field(id) {
    return this.page.locator('#' + id);
  }

  async writes() {
    return this.page.evaluate(() => window.__writes);
  }

  async requests() {
    return this.page.evaluate(() => window.__requests);
  }
}
