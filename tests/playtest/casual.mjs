// Casual 2-minute playtest Round 3 (1440x900).
// Plays Journey Stage 1 actively at 2x speed (stove bar, stacked plates, serves, coin popups, fixed Results), then Challenge Rush Hour (amber/red patience pressure).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const dir = resolve('.');
const out = join(dir, 'out/playtest/casual');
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

// Session 1: Journey Stage 1 at 2x speed
await loadTitle();
await shot('title');
await key('Enter', 2200); // Modes
await key('Tab', 500); // Journey
await key('Enter', 2200);
await shot('journey-grid');

await key('Enter', 2500); // Stage 1 starts
await key('KeyF', 800); // 2x speed halves countdown!
await page.waitForTimeout(20000);
await shot('j01-start');

for (let i = 0; i < 16; i++) {
  await key('KeyK', 1000);
  await key('Digit1', 1400);
  await key('Digit2', 1400);
  if (i === 4) await shot('j01-cooking');
  if (i === 8) await shot('j01-serve-pop');
  if (i === 12) await shot('j01-mid-streak');
  if (i === 15) await shot('j01-late');
}

// Pause -> click centered Leave service button directly (920, 483) -> wait 10s for Results
await key('Escape', 3000);
await page.mouse.click(920, 483);
await page.waitForTimeout(10000);
await shot('j01-results-fixed');

// Session 2: Challenge -> Rush Hour (affordable upgrades lit in gold + real amber/red patience pressure!)
await loadTitle();
await key('Enter', 2200); // Modes
for (let i = 0; i < 4; i++) await key('Tab', 450); // Challenge
await key('Enter', 2200);
await shot('challenge-list');
for (let i = 0; i < 3; i++) await key('Tab', 450); // Rush Hour
await key('Enter', 2500);
await key('KeyF', 800);
await page.waitForTimeout(20000);
await shot('rush-start');
await page.waitForTimeout(35000);
await shot('rush-pressure-red');
await page.waitForTimeout(35000);
await shot('rush-angry-loss');

console.log('casual done; shots=', n, 'problems=', JSON.stringify(problems.slice(0, 10)));
await ctx.close();
await browser.close();
server.close();
