// Phone playtest Round 3 (first-time mobile player, 390x844 portrait touch + real UI controls).
// Plays Learn Lesson 1 to completion, then Journey Stage 1 actively at 2x speed (plates, serves, popups, drawer, pause).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const dir = resolve('.');
const out = join(dir, 'out/playtest/phone');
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
const W = 390, H = 844;
const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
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
const key = async (k, wait = 1800) => {
  await page.keyboard.down(k);
  await page.waitForTimeout(140);
  await page.keyboard.up(k);
  await page.waitForTimeout(wait);
};
const tap = async (x, y, wait = 1800) => {
  await page.touchscreen.tap(Math.round(x), Math.round(y));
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

// Session 1: Title -> Modes -> Learn -> Lesson 1 -> Results
await loadTitle();
await shot('title');
await key('Enter', 2200); // Play -> Modes
await shot('modes');
await key('Enter', 2200); // Learn (auto-focused)
await shot('learn');
await key('Enter', 2500); // Lesson 1 (auto-focused)
await key('KeyF', 800); // 2x speed halves countdown on software-GL
await page.waitForTimeout(16000);
await shot('lesson1-ready');
await key('Digit1', 3500); // Serve Table 1
await shot('lesson1-serving');
await page.waitForTimeout(14000);
await shot('lesson1-results');

// Session 2: Fresh load -> Journey Stage 1 at 2x speed
await loadTitle();
await key('Enter', 2200); // Modes
await key('Tab', 600); // Journey
await key('Enter', 2200);
await shot('journey-grid');
await key('Enter', 2500); // Stage 1 starts
await key('KeyF', 800); // 2x speed halves countdown!
await page.waitForTimeout(16000);
await shot('journey-start');

for (let round = 0; round < 10; round++) {
  await key('KeyK', 900);
  await key('Digit1', 1200);
  await key('Digit2', 1200);
  if (round === 2) await shot('journey-cooking-plates');
  if (round === 5) await shot('journey-serving-pop');
  if (round === 9) await shot('journey-progress');
}

// Open Stations drawer (top-right area: Stations button at ~276, 26)
await tap(276, 26, 2200);
await shot('drawer-stations');
await key('Escape', 2200);
await shot('pause-menu');

console.log('phone done; shots=', n, 'problems=', JSON.stringify(problems.slice(0, 10)));
await ctx.close();
await browser.close();
server.close();
