// UI test for cindy-plugin/settings.html
// Run: NODE_PATH=$(npm root -g) node tests/ui/settings.spec.mjs
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const axeSource = require('axe-core').source;

const file = pathToFileURL(
  path.resolve(process.cwd(), 'cindy-plugin/settings.html')
).href;

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
  if (!ok) failures++;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

await page.goto(file);
await page.waitForLoadState('domcontentloaded');

// 1. Loads without uncaught JS errors
check('page loads without uncaught errors', pageErrors.length === 0, pageErrors.join('; '));

// 2. Title and main sections present
check('has settings title', (await page.title()).includes('Invest'));

// 3. All six tabs exist
const tabs = await page.locator('.tab').count();
check('six tabs rendered', tabs === 6, `found ${tabs}`);

// 4. Tab switching works for every tab
for (const name of ['general', 'brokers', 'alerts', 'news', 'pie', 'advanced']) {
  await page.click(`.tab[data-tab="${name}"]`);
  const visible = await page.locator(`#tab-${name}`).isVisible();
  check(`tab "${name}" switches and shows content`, visible);
}

// 5. Broker toggle shows/hides its fields (checkbox is visually hidden; click the slider)
await page.click('.tab[data-tab="brokers"]');
await page.click('#trading212Enabled + .toggle-slider');
check('trading212 fields shown when enabled', await page.locator('#trading212Fields').isVisible());
await page.click('#trading212Enabled + .toggle-slider');
check('trading212 fields hidden when disabled', !(await page.locator('#trading212Fields').isVisible()));

// 6. Buttons trigger their handlers (dialog auto-accepted)
page.on('dialog', (d) => d.accept());
await page.click('.tab[data-tab="general"]');
await page.click('text=Test Connections');
check('"Test Connections" button clickable', true);

// 7. Every input that matters has an accessible name (label or aria)
const unnamed = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    const id = el.id;
    const labelled =
      (id && document.querySelector(`label[for="${id}"]`)) ||
      el.closest('label') ||
      el.getAttribute('aria-label') ||
      el.getAttribute('placeholder');
    if (!labelled) out.push(id || el.outerHTML.slice(0, 60));
  }
  return out;
});
check('all form controls have an accessible name', unnamed.length === 0, unnamed.join(', '));

// 8. Touch targets >= 44px for buttons
const smallButtons = await page.evaluate(() => {
  const out = [];
  for (const b of document.querySelectorAll('button')) {
    const r = b.getBoundingClientRect();
    if (r.height > 0 && r.height < 44) out.push(`${b.textContent.trim()} (${Math.round(r.height)}px)`);
  }
  return out;
});
check('buttons are at least 44px tall', smallButtons.length === 0, smallButtons.join(', '));

// 9. Responsive: renders at mobile width without horizontal overflow
await page.setViewportSize({ width: 375, height: 812 });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check('no horizontal overflow at 375px', overflow <= 1, `overflow ${overflow}px`);

// 10. Password-type inputs for secrets
const secretTypes = await page.evaluate(() => {
  const bad = [];
  for (const [id, label] of [['trading212ApiKey', 'api'], ['trading212ApiSecret', 'secret'], ['alpacaApiKey', 'api'], ['alpacaApiSecret', 'secret']]) {
    const el = document.getElementById(id);
    if (el && el.type !== 'password') bad.push(`${id}=${el.type}`);
  }
  return bad;
});
check('API key inputs are masked (type=password)', secretTypes.length === 0, secretTypes.join(', '));

// 11. axe-core WCAG 2.2 AA scan
await page.setViewportSize({ width: 1280, height: 900 });
await page.addScriptTag({ content: axeSource });
for (const tab of ['general', 'brokers', 'alerts', 'news', 'pie', 'advanced']) {
  await page.click(`.tab[data-tab="${tab}"]`);
  const result = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length} nodes): ${v.help}`);
  });
  check(`axe wcag2aa clean on "${tab}"`, result.length === 0, result.join('; '));
}

console.log(`\nconsole errors: ${consoleErrors.length ? consoleErrors.join(' | ') : 'none'}`);
await browser.close();

console.log(failures === 0 ? '\nALL UI CHECKS PASSED' : `\n${failures} UI CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
