import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

// Serve the production build with `npm run preview -- --host 127.0.0.1 --port 4178`.
const base = new URL(process.env.QA_BASE_URL || 'http://127.0.0.1:4178');
const output = process.env.QA_OUTPUT || 'test-results/defects/privacy-contact';
const require = createRequire(import.meta.url);
const axeSource = await fs.readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const address = 'hello@zendren.net';
const mailto = `mailto:${address}`;
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const undersized = [];

async function verifyContact(width, touch) {
  const mode = touch ? 'touch' : 'keyboard';
  const label = `${width}px ${mode}`;
  const context = await browser.newContext({
    viewport: { width, height: 740 }, isMobile: touch, hasTouch: touch,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', (route) => new URL(route.request().url()).origin === base.origin
      ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const response = await page.goto(new URL('/privacy', base).href);
    assert.equal(response?.status(), 200, label);
    const article = page.locator('main article');
    const contact = article.getByRole('link', { name: address, exact: true });
    await contact.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await contact.getAttribute('href'), mailto, label);
    assert.equal((await contact.locator('..').innerText()).replace(/\s+/g, ' '),
      `Zendren LLC operates Tooloqo. Email ${address} with questions.`, label);

    if (touch) {
      await contact.scrollIntoViewIfNeeded();
    } else {
      for (let i = 0; i < 20 && !await contact.evaluate((el) => el === document.activeElement); i++) {
        await page.keyboard.press('Tab');
      }
      const focus = await contact.evaluate((el) => {
        const style = getComputedStyle(el);
        return { visible: el.matches(':focus-visible'), outline: style.outlineStyle, width: parseFloat(style.outlineWidth) };
      });
      assert(focus.visible && focus.outline !== 'none' && focus.width > 0, `${label}: no visible keyboard focus`);
    }

    const target = await contact.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const main = el.closest('main');
      const points = [1, rect.width / 2, rect.width - 1].flatMap((x) =>
        [1, rect.height / 2, rect.height - 1].map((y) => [rect.left + x, rect.top + y]));
      return {
        rect: rect.toJSON(), points,
        hits: points.every(([x, y]) => el.contains(document.elementsFromPoint(x, y)[0])),
        viewport: innerWidth,
        overflow: main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > innerWidth,
      };
    });
    console.log(JSON.stringify({ route: '/privacy', width, mode, ...target }));
    await page.screenshot({ path: path.join(output, `${mode}-${width}.png`) });
    if (target.rect.width < 44 || target.rect.height < 44) {
      undersized.push(`${label}: ${target.rect.width} x ${target.rect.height}`);
      return;
    }
    assert.equal(target.viewport, width, `${label}: incorrect CSS viewport`);
    assert(!target.overflow && target.hits, `${label}: overflow or target covered`);

    // Record native activation without opening a mail client.
    await contact.evaluate((el) => {
      window.contactActivations = [];
      el.addEventListener('click', (event) => {
        window.contactActivations.push([el.getAttribute('href'), event.isTrusted, event.pointerType]);
        event.preventDefault();
      });
    });
    if (touch) {
      for (const [x, y] of [target.points[0], target.points.at(-1)]) await page.touchscreen.tap(x, y);
      assert.deepEqual(await page.evaluate(() => window.contactActivations),
        [[mailto, true, 'touch'], [mailto, true, 'touch']], label);
    } else {
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.contactActivations), [[mailto, true, '']], label);
      await page.keyboard.press('Tab');
      assert(await page.locator('main footer a').first().evaluate((el) => el === document.activeElement),
        `${label}: contact link should precede the footer links`);
    }
    if (!touch) {
      await page.evaluate(axeSource);
      const violations = await page.evaluate(async () => (await window.axe.run()).violations
        .filter(({ impact }) => impact === 'serious' || impact === 'critical')
        .map(({ id, impact }) => ({ id, impact })));
      assert.deepEqual(violations, [], `${label}: serious or critical axe violations`);
      console.log(`${label}: no serious or critical axe violations`);
    }
    assert.deepEqual(errors, [], label);
    console.log(`${label}: activation passed`);
  } finally {
    await context.close();
  }
}

try {
  console.log(`Chromium ${browser.version()}`);
  for (const width of [320, 768, 1280]) {
    await verifyContact(width, true);
    await verifyContact(width, false);
  }
  assert.equal(undersized.length, 0, `Expected at least 44 x 44 CSS px:\n${undersized.join('\n')}`);
} finally {
  await browser.close();
}
