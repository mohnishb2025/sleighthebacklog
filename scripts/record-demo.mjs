// Records the silent README demo against the live sites with Playwright (from krampus/node_modules).
// Usage: node scripts/record-demo.mjs <outDir>
// Produces <outDir>/demo.webm; convert it with ffmpeg (see README: "Demo video").
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'krampus', 'package.json'));
const { chromium } = require('playwright');

const OUT = path.resolve(process.argv[2] ?? path.join(root, 'docs', 'media'));
const DASHBOARD = 'https://night-workshop-rosy.vercel.app';
const GAME = 'https://sleigh-run-chi.vercel.app';
const SIZE = { width: 1280, height: 720 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const CARD_CSS = `
  html,body{margin:0;height:100%;background:#0b1020;color:#e8ecf5;font-family:"Segoe UI",system-ui,sans-serif}
  .wrap{height:100%;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:0 80px;box-sizing:border-box}
  h1{font-size:54px;margin:0 0 18px;color:#f5b942;letter-spacing:1px}
  p{font-size:26px;line-height:1.45;margin:6px 0;color:#c9d1e3;max-width:1000px}
  code{background:#1b2440;border-radius:6px;padding:2px 10px;color:#f5b942;font-size:24px}
  .small{font-size:20px;color:#8f9bb8;margin-top:22px}
  ul{list-style:none;padding:0;margin:10px 0 0}
  li{font-size:26px;margin:12px 0}`;

async function card(page, html, ms) {
  await page.setContent(`<!doctype html><html><head><style>${CARD_CSS}</style></head><body><div class="wrap">${html}</div></body></html>`);
  await wait(ms);
}

/** A caption bar on top of a real page. */
async function caption(page, text) {
  await page.evaluate((t) => {
    let el = document.getElementById('__demo_caption');
    if (!el) {
      el = document.createElement('div');
      el.id = '__demo_caption';
      Object.assign(el.style, {
        position: 'fixed', left: '50%', bottom: '28px', transform: 'translateX(-50%)', zIndex: '2147483647',
        background: 'rgba(11,16,32,0.92)', color: '#f5b942', font: '600 24px "Segoe UI",system-ui,sans-serif',
        padding: '12px 26px', borderRadius: '10px', border: '1px solid rgba(245,185,66,0.5)', maxWidth: '1100px', textAlign: 'center',
      });
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}

async function smoothScroll(page, to, ms) {
  await page.evaluate(
    async ({ to, ms }) => {
      const from = window.scrollY;
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          const k = Math.min(1, (now - t0) / ms);
          window.scrollTo(0, from + (to - from) * (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2));
          if (k < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
    },
    { to, ms },
  );
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: SIZE } });
const page = await context.newPage();

// 1. Title
await card(
  page,
  `<h1>The Night Workshop</h1>
   <p>Make a wish for a little browser game. AI elves bid gold to build it,</p>
   <p>Krampus plays it in a real browser, and only what passes ships.</p>
   <p class="small">Vercel Board · Vercel Daemons · Factory droids · Playwright</p>`,
  3500,
);

// 2. Dashboard
await page.goto(DASHBOARD, { waitUntil: 'networkidle' });
await page.waitForFunction(() => /NICE LIST/.test(document.body.innerText) && document.querySelectorAll('li').length > 2, null, { timeout: 30000 }).catch(() => {});
await caption(page, 'The dashboard reads Vercel Board live: every wish, bid, build and verdict');
await wait(3500);
await caption(page, 'Workbench: who won the auction, their bid, progress and real cost');
await smoothScroll(page, 260, 1800);
await wait(2000);
await caption(page, "Krampus's Booth: his latest verdict, with the replay GIF of him playing it");
await wait(2500);
await caption(page, 'Elf Roster: +bid on PASS, minus half on BROKEN. Cheap but sloppy elves go broke');
await smoothScroll(page, 100000, 2200);
await wait(3000);

// 3. A toy's timeline
const timelineHref = await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => /Thread timeline/.test(a.textContent ?? ''))?.getAttribute('href') ?? null);
if (timelineHref) {
  await page.goto(new URL(timelineHref, DASHBOARD).toString(), { waitUntil: 'networkidle' });
  await caption(page, "Each toy's full history on Board: wish, bids, award, PR, preview, verdicts, payout");
  await wait(2000);
  await smoothScroll(page, 900, 3500);
  await wait(1200);
}

// 4. The wish form (filled in, not sent)
await page.goto(DASHBOARD, { waitUntil: 'networkidle' });
await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /Make a wish/.test(b.textContent ?? '')), null, { timeout: 30000 }).catch(() => {});
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Make a wish/.test(b.textContent ?? ''))?.click());
await wait(800);
await caption(page, 'Anyone can make a wish from the page (rate-limited, bots blocked)');
const fields = await page.$$('input[type="text"], input:not([type]), textarea');
if (fields[0]) await fields[0].type('Northern lights', { delay: 45 });
if (fields[1]) await fields[1].type('Green and purple ribbons ripple across the sky', { delay: 25 });
if (fields[2]) await fields[2].type('state().fx.aurora.visible is true while playing', { delay: 25 });
await wait(2200);

// 5. Other ways in
await card(
  page,
  `<h1>Three more ways to make a wish</h1>
   <ul>
     <li>Discord: <code>@Krampus wish: northern lights</code></li>
     <li>Linear: label any issue <code>wish</code></li>
     <li>Terminal: <code>pnpm head-elf wish --title ...</code></li>
   </ul>
   <p class="small">Krampus also answers questions in Discord, and posts every verdict with its GIF.</p>`,
  5000,
);

// 6. The live game, with everything the elves shipped
await page.goto(`${GAME}/?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game !== undefined, null, { timeout: 30000 }).catch(() => {});
await page.evaluate(async () => {
  await window.__game.ready;
  window.__game.seed(7);
});
await caption(page, 'Sleigh Run: snowfall, twinkling stars, sled, Christmas tree, floating coals');
// A small autopilot through the test API: steer around the next coal, stay above roofs and chimneys,
// restart after a crash.
await page.evaluate(() => {
  const g = window.__game;
  window.__autopilot = setInterval(() => {
    const s = g.state();
    if (s.status === 'title') return g.press('Space');
    if (s.status === 'gameover') return g.press('KeyR');
    const px = s.player.x;
    const py = s.player.y;
    let target = 170;
    const coal = (s.coals || []).filter((c) => c.x + (c.radius ?? 20) > px - 10 && c.x - px < 260).sort((a, b) => a.x - b.x)[0];
    if (coal) target = coal.y < 200 ? Math.min(300, coal.y + 130) : Math.max(70, coal.y - 130);
    const tops = (s.roofs || [])
      .filter((rf) => rf.x < px + 140 && rf.x + rf.width > px - 40)
      .map((rf) => s.groundY - rf.height - (rf.chimney ? rf.chimney.height : 0));
    if (tops.length) target = Math.min(target, Math.min(...tops) - 100);
    if (py > target && s.player.vy > -80) g.press('Space');
  }, 30);
});
await wait(6000);
await caption(page, 'Double boost: a second jump in mid-air (shipped after Krampus caught a bug)');
await wait(6000);
await page.evaluate(() => clearInterval(window.__autopilot));
await page.keyboard.press('Escape');
await caption(page, 'Pause menu with Esc: the first toy the workshop shipped');
await wait(2500);
await page.keyboard.press('Escape');
await wait(300);

// 7. End card
await card(
  page,
  `<h1>Try it</h1>
   <p>Dashboard: <code>night-workshop-rosy.vercel.app</code></p>
   <p>Game: <code>sleigh-run-chi.vercel.app</code></p>
   <p>Code: <code>github.com/mohnishb2025/sleighthebacklog</code></p>`,
  3500,
);

const video = page.video();
await context.close();
await browser.close();
const recorded = await video.path();
const target = path.join(OUT, 'demo.webm');
fs.renameSync(recorded, target);
console.log(`recorded ${target}`);
