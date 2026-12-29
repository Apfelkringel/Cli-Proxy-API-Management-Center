import { expect, test } from 'bun:test';

// Opt-in like routingRefresh.browser.test.ts: ROUTING_TEST_ORIGIN is a local Vite server,
// ROUTING_TEST_PLAYWRIGHT a Playwright installation. All management responses are fixtures.
const origin = process.env.ROUTING_TEST_ORIGIN;
const playwright = process.env.ROUTING_TEST_PLAYWRIGHT;
const shots = process.env.ROUTING_TEST_SHOTS;

interface Route {
  request(): { url(): string; method(): string; postDataJSON(): Record<string, unknown> };
  fulfill(response: {
    json?: unknown;
    body?: string;
    status?: number;
    headers?: Record<string, string>;
    contentType?: string;
  }): Promise<void>;
}

const YAML = 'server:\n  port: 8317\naccess:\n  api-keys:\n    - fixture-one\n    - fixture-two\n';

test.skipIf(!origin || !playwright)(
  'a failed routing save keeps the draft, and invalid input is refused on both pages',
  async () => {
    const { chromium } = await import(playwright!);
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage({
        locale: 'en-US',
        reducedMotion: 'reduce',
        viewport: { width: 390, height: 844 },
      });
      const problems: string[] = [];
      page.on('pageerror', (error: Error) => problems.push(error.message));
      let failReads = false;
      let configStatus = 412;
      const priorities: Record<string, number> = { 'a.json': 10, 'b.json': 0 };
      const writes: string[] = [];
      await page.route('**/v8/management/**', async (route: Route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^.*\/management/, '');
        const write = request.method() !== 'GET';
        if (write) writes.push(`${request.method()} ${path}`);
        if (path === '/config' && write) {
          return route.fulfill({ status: configStatus, json: { error: 'precondition_failed' } });
        }
        if (path === '/credentials/fields' || (path.startsWith('/credentials') && write)) {
          const body = request.postDataJSON();
          priorities[body.name as string] = body.priority as number;
          return route.fulfill({ json: {} });
        }
        if (failReads && !write && (path === '/config' || path === '/credentials')) {
          return route.fulfill({ status: 503, json: { error: 'unavailable' } });
        }
        if (path === '/config') {
          return route.fulfill({
            json: { routing: { retry: { 'request-retry': 1 } } },
            headers: { etag: '"fixture"' },
          });
        }
        if (path === '/config.yaml') {
          return route.fulfill({
            body: YAML,
            contentType: 'application/yaml',
            headers: { etag: '"fixture"' },
          });
        }
        return route.fulfill({
          json:
            path === '/credentials'
              ? {
                  files: [
                    { name: 'a.json', type: 'codex', priority: priorities['a.json'] },
                    { name: 'b.json', type: 'codex', priority: priorities['b.json'] },
                    { name: 'r', type: 'gemini', runtime_only: true, priority: 5 },
                  ],
                }
              : {},
        });
      });
      const shot = async (name: string) => {
        if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
      };

      await page.addInitScript(() => localStorage.setItem('cli-proxy-chosen-language', 'en'));
      await page.goto(`${origin}/#/routing`);
      await page.locator('input[type=password]').fill('fixture-only');
      await page.getByRole('button', { name: /^Login$/i }).click();
      const retry = page.getByRole('spinbutton', { name: 'Retry rounds' });
      await retry.waitFor();

      // The menu of a narrow card stays inside its tier; Escape closes it even when it is locked.
      const locked = page.locator('[data-member-key="cred:r"]');
      await locked.locator('button[aria-haspopup=menu]').click();
      const menu = page.getByRole('menu');
      const box = await menu.boundingBox();
      await shot('menu-390');
      const tier = await locked.locator('xpath=ancestor::li').boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(tier!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });

      // Weights: a negative number is an error, not silently 0.
      const card = page.locator('[data-member-key="cred:b.json"]');
      await card.locator('button[aria-haspopup=menu]').click();
      await page.getByRole('menuitem', { name: /^Set weight/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('input').fill('-1');
      await dialog.getByRole('alert').waitFor();
      await shot('weight-error-390');
      expect(await dialog.getByRole('button', { name: 'Apply' }).isDisabled()).toBe(true);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await dialog.waitFor({ state: 'detached' });

      // Clearing a count shows an error; leaving the field shows the number that will be saved.
      await retry.fill('');
      await page.getByText('Enter a non-negative whole number').waitFor();
      await retry.blur();
      expect(await retry.inputValue()).toBe('1');

      // The credential is written, the configuration is refused: the refused part stays unsaved.
      await card.locator('button').first().focus();
      await page.keyboard.press('ArrowUp');
      await retry.fill('3');
      await retry.blur();
      const saveDraft = async () => {
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await page.getByRole('button', { name: 'Save changes' }).click();
        await page.getByRole('dialog').waitFor({ state: 'detached' });
      };
      await saveDraft();
      await retry.waitFor();
      expect(await retry.inputValue()).toBe('3');
      expect(writes).toEqual(['PATCH /credentials/fields', 'PATCH /config']);
      await page.getByText('Unsaved changes: 1').waitFor();

      // A failed reload is visible above the board, and Retry does not throw the draft away.
      configStatus = 500;
      failReads = true;
      // Reading fails only after the write has been attempted.
      await saveDraft();
      const alert = page.getByRole('alert').filter({ hasText: 'Failed to load routing' });
      await alert.waitFor();
      await shot('reload-error-390');
      expect(await retry.inputValue()).toBe('3');
      failReads = false;
      await alert.getByRole('button', { name: 'Retry' }).click();
      await alert.waitFor({ state: 'detached' });
      await retry.waitFor();
      expect(await retry.inputValue()).toBe('3');
      await shot('retried-390');
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
    }
  },
  120_000
);
