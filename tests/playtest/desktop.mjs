// Desktop playtest Round 3 (competitive desktop player, 1440x900).
// Plays Daily Challenge at 2x speed (upgrades, cooking progress, stacked plates, serving popups, 2-col Results with distinct rivals) + Service Run plan.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const dir = resolve('.');
const out = join(dir, 'out/playtest/desktop');
mkdirSync(out, { recursive: true });

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.opus': 'audio/ogg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.ktx2': 'application/octet-stream',
};
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) {
    res.writeHead(404).end(); return;
  }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-features=Vulkan'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const problems = [];
const envNoise = /^No available adapters\.$|GL Driver Message/;
page.on('console', (m) => {
  if ((m.type() === 'error' || m.type() === 'warning') && !envNoise.test(m.text())) {
    problems.push(`${m.type()}: ${m.text()}`);
  }
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

let n = 0;
const shot = async (label) => {
  const f = `${String(++n).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path: join(out, f), timeout: 60000 });
  console.log('shot', f);
};
const key = async (k, wait = 1400) => {
  await page.keyboard.down(k);
  await page.waitForTimeout(130);
  await page.keyboard.up(k);
  await page.waitForTimeout(wait);
};
const loadTitle = async () => {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const s = document.getElementById('starhermit-status');
    return document.documentElement.dataset.starhermit === 'error' || (s && s.hidden);
  }, null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(9000);
};

await loadTitle();
await shot('title');

// Title -> Play -> Modes -> Daily challenge (2 Tabs from Learn)
await key('Enter', 2200);
await shot('modes');
await key('Tab', 500);
await key('Tab', 500);
await key('Enter', 2200);
await shot('daily-preview');

// Start Daily + toggle 2x speed during countdown (halves countdown!)
await key('Enter', 2500);
await key('KeyF', 800);
await page.waitForTimeout(16000);
await shot('daily-start');

// Buy Bigger tray (30c) directly via our new keyboard hotkey [Q]!
await key('KeyQ', 1200);

// Play 12 active cycles at 2x speed (serves, cooking progress, stacked plates, eating plates, coin popups, Expand floor [R]!)
for (let cycle = 0; cycle < 12; cycle++) {
  await key('KeyK', 700);
  await key('Digit1', 850);
  await key('Digit2', 850);
  await key('Digit3', 850);
  await key('Digit4', 850);
  if (cycle === 2) await shot('daily-early');
  if (cycle === 5) await shot('daily-mid-cooking-plates');
  if (cycle === 8) {
    await key('KeyR', 900); // Try Expand floor [R] if 40c reached!
    await shot('daily-serving-rush');
  }
  if (cycle === 11) await shot('daily-late');
}

// Pause -> click centered Leave service button directly (920, 483) -> wait 9s for 2-col Results
await key('Escape', 3000);
await shot('daily-pause');
await page.mouse.click(920, 483);
await page.waitForTimeout(10000);
await shot('daily-results-2col');

// Fresh load -> Modes -> Service run (Tab x5 from Learn)
await loadTitle();
await key('Enter', 2200);
for (let i = 0; i < 5; i++) await key('Tab', 450);
await key('Enter', 2500);
await shot('service-run-plan');

console.log('desktop done; shots=', n, 'problems=', JSON.stringify(problems.slice(0, 10)));
await ctx.close();
await browser.close();
server.close();
