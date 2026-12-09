// Takes the README screenshots from the demo (made-up data, see demo.ts) and renders the PNG site
// icons from public/favicon.svg. Uses the Chrome (or Edge) installed on this computer.
//
//   pnpm build && pnpm screenshots
//
// Writes docs/screenshots/*.png, public/favicon-32.png and public/apple-touch-icon.png. The README
// shows the *-dark.png ones to readers whose device is set to dark.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import { DEMO_PASSWORD, DEMO_USERNAME, startDemo } from './demo';

const PORT = 8091;
const BASE = `http://localhost:${PORT}`;
const OUT = path.resolve('docs/screenshots');

const launch = async (): Promise<Browser> => {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel });
    } catch {
      // Try the next browser.
    }
  }
  throw new Error('Install Google Chrome or Microsoft Edge to take screenshots.');
};

/** The nearest enclosing section of a dashboard heading: the div with the given class. */
const section = (page: Page, heading: string, cssClass: string): Locator =>
  page.getByRole('heading', { name: heading, exact: true }).locator(`xpath=ancestor::div[contains(@class,'${cssClass}')][1]`);

/** Screenshots the whole page (down to `height`, if given), or an element with a margin around it. */
const shot = async (target: Page | Locator, name: string, height?: number, marginTop = 16) => {
  const file = path.join(OUT, name);
  if ('goto' in target) {
    const width = target.viewportSize()!.width;
    await target.screenshot({ path: file, fullPage: true, ...(height ? { clip: { x: 0, y: 0, width, height } } : {}) });
  } else {
    const box = (await target.boundingBox())!;
    const margin = 16;
    const x = Math.max(0, box.x - margin);
    const y = Math.max(0, box.y - marginTop);
    await target.page().screenshot({
      path: file,
      fullPage: true,
      clip: { x, y, width: box.x + box.width + margin - x, height: box.y + box.height + margin - y },
    });
  }
  console.log(`Wrote ${path.relative(process.cwd(), file)}`);
};

/**
 * Waits for the charts to draw and finish animating. A fixed wait sometimes caught a chart before its
 * bars had grown, so this waits until something is drawn and every bar, line and clip rectangle (which
 * Recharts widens to reveal lines and areas) has kept the same shape for STILL_FOR_MS.
 */
const STILL_FOR_MS = 600;
const settle = async (page: Page) => {
  await page.locator('svg.recharts-surface').first().waitFor();
  await page.waitForLoadState('networkidle');
  // Forget the last wait's charts, so an unchanged chart still has to stay still for the full time.
  await page.evaluate(() => delete (window as unknown as { chartSignature?: string }).chartSignature);
  await page.waitForFunction(
    stillForMs => {
      const shapes = [...document.querySelectorAll('svg.recharts-surface :is(.recharts-bar-rectangle path, .recharts-curve, clipPath rect)')];
      const signature = shapes
        .map(shape => shape.getAttribute('d') ?? `${shape.getAttribute('width')}x${shape.getAttribute('height')}`)
        .join('|');
      // Bars start with no height, so a chart only counts as drawn once a bar has grown, or it has a line.
      const drawn = shapes.some(shape =>
        shape.matches('.recharts-curve') || (shape.matches('.recharts-bar-rectangle path') && (shape as SVGGraphicsElement).getBBox().height > 0),
      );
      const seen = window as unknown as { chartSignature?: string; chartStillSince?: number };
      if (signature !== seen.chartSignature) {
        seen.chartSignature = signature;
        seen.chartStillSince = performance.now();
        return false;
      }
      return drawn && performance.now() - seen.chartStillSince! >= stillForMs;
    },
    STILL_FOR_MS,
    { polling: 100, timeout: 20_000 },
  );
};

/** Screenshots the page from the top down to the bottom of the chart card under `heading`. */
const shotDownTo = async (page: Page, heading: string, name: string) => {
  const card = page.getByRole('heading', { name: heading }).locator('xpath=ancestor::div[contains(@class,"rounded-3xl")][1]');
  const box = (await card.boundingBox())!;
  await shot(page, name, Math.ceil(box.y + box.height + 24));
};

/** A signed-in demo page, as a device set to the given light or dark theme would show it. */
const signedInPage = async (browser: Browser, colorScheme: 'light' | 'dark'): Promise<Page> => {
  // The theme follows the device until someone chooses one, and each context starts with nothing saved.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme });
  const signIn = await context.request.post(`${BASE}/api/login`, { data: { username: DEMO_USERNAME, password: DEMO_PASSWORD } });
  if (!signIn.ok()) throw new Error(`Couldn't sign in to the demo: ${signIn.status()}`);
  return context.newPage();
};

const renderIcons = async (browser: Browser) => {
  const svg = readFileSync('public/favicon.svg', 'utf8');
  const render = async (markup: string, size: number, file: string) => {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">` +
        `<img src="data:image/svg+xml;base64,${Buffer.from(markup).toString('base64')}" width="${size}" height="${size}" style="display:block">` +
        `</body></html>`,
    );
    await page.screenshot({ path: file, omitBackground: true });
    await page.close();
    console.log(`Wrote ${file}`);
  };
  await render(svg, 32, 'public/favicon-32.png');
  // iOS rounds the corners itself, so the home screen icon is square.
  await render(svg.replace(/rx="\d+"/, 'rx="0"'), 180, 'public/apple-touch-icon.png');
};

const main = async () => {
  mkdirSync(OUT, { recursive: true });
  const server = await startDemo(PORT);
  const browser = await launch();
  try {
    await renderIcons(browser);

    const page = await signedInPage(browser, 'light');
    await page.goto(BASE);
    await page.getByRole('button', { name: '30D', exact: true }).click();
    await settle(page);
    await shotDownTo(page, 'Consumption Profile', 'dashboard.png');

    await shot(page.getByText('Optimization Checklist').locator('xpath=../..'), 'insights.png');
    // These sections have their own space above, so no margin there (it would catch the card above).
    await shot(section(page, 'Daily Totals', 'pt-6'), 'readings.png', undefined, 0);
    await shot(section(page, 'Car Charging', 'pt-6'), 'car-charging.png', undefined, 0);

    await page.getByRole('button', { name: '7D', exact: true }).click();
    await settle(page);
    await shot(page.getByRole('heading', { name: 'Consumption Profile' }).locator('xpath=ancestor::div[contains(@class,"rounded-3xl")][1]'), 'week-chart.png');

    await page.getByRole('button', { name: 'Both', exact: true }).click();
    await page.getByRole('heading', { name: 'Monthly Spend' }).waitFor();
    await settle(page);
    await shotDownTo(page, 'Monthly Spend', 'both.png');

    await page.getByRole('button', { name: 'Gas', exact: true }).click();
    await page.getByRole('button', { name: '30D', exact: true }).click();
    await page.getByRole('heading', { name: 'Consumption Profile' }).waitFor();
    await settle(page);
    await shotDownTo(page, 'Consumption Profile', 'gas.png');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByText('Car charging').first().waitFor();
    await page.waitForTimeout(300);
    // The heading and the form together.
    await shot(page.locator('form').locator('xpath=..'), 'settings.png');

    // The README's top three again in the dark theme. Settings is dark in both, so it isn't repeated.
    const dark = await signedInPage(browser, 'dark');
    await dark.goto(BASE);
    await dark.getByRole('button', { name: '30D', exact: true }).click();
    await settle(dark);
    await shotDownTo(dark, 'Consumption Profile', 'dashboard-dark.png');

    await dark.getByRole('button', { name: 'Both', exact: true }).click();
    await dark.getByRole('heading', { name: 'Monthly Spend' }).waitFor();
    await settle(dark);
    await shotDownTo(dark, 'Monthly Spend', 'both-dark.png');

    await dark.getByRole('button', { name: 'Gas', exact: true }).click();
    await dark.getByRole('button', { name: '30D', exact: true }).click();
    await dark.getByRole('heading', { name: 'Consumption Profile' }).waitFor();
    await settle(dark);
    await shotDownTo(dark, 'Consumption Profile', 'gas-dark.png');
  } finally {
    await browser.close();
    server.close();
  }
};

await main();
