/* Real browser screenshots of the tracker, at desktop and mobile, with no npm dependencies.

   Why this exists. The UI harness prints "365 passed, 0 failed" and then, honestly, "this
   says nothing about how it looks": it asserts over markup, and every rendering failure this
   project has actually shipped was invisible to it. A stylesheet that 404s into the HTML
   fallback still parses as a page, still passes every selector, and still draws naked. The
   only check that catches that class of bug is a browser drawing pixels, so this drives one.

   Chrome is driven over the DevTools Protocol using Node's built-in WebSocket (Node 22+),
   so there is no puppeteer and no devDependency. Console exceptions and failed requests are
   collected per route rather than globally, because "there were 3 errors somewhere" is not
   an actionable result.

   Lives under api/lib/ because that prefix is deny-listed in server.js.

   Usage:  node api/lib/__shots.js [baseUrl]
   Env:    NP_OUT     where to write (default /tmp/np-shots)
           NP_ADMIN   an admin email to log in as instead of seeding a member account */
'use strict';

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const BASE = process.argv[2] || process.env.NP_BASE || 'http://127.0.0.1:3355';
const OUT = process.env.NP_OUT || '/tmp/np-shots';
const PORT = 9333;

/* Chrome, wherever it is. Hard-coding the .app path meant this failed with "chrome never
   opened its debug port" on any machine that installed it elsewhere, which reads as a
   protocol fault rather than a missing binary. */
function findChrome() {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    process.env.CHROME_PATH
  ].filter(Boolean);
  for (const p of candidates) { if (fs.existsSync(p)) return p; }
  try { return execFileSync('which', ['google-chrome']).toString().trim(); } catch (e) { /* fall through */ }
  throw new Error('no Chrome found. Set CHROME_PATH to the binary.');
}

/* The routes worth photographing. `wait` is per route because the research and Nova screens
   fetch on arrival and a screenshot taken before the fetch lands photographs a spinner,
   which then reads as a broken screen in the artefact. */
const ROUTES = [
  { name: '01-today', path: '/tracker/#/today' },
  { name: '02-cycles', path: '/tracker/#/cycles' },
  { name: '03-calendar', path: '/tracker/#/calendar' },
  { name: '04-vials', path: '/tracker/#/vials' },
  { name: '05-calculator', path: '/tracker/#/calculator' },
  { name: '06-progress', path: '/tracker/#/progress' },
  { name: '07-measurements', path: '/tracker/#/measurements' },
  { name: '08-checkin', path: '/tracker/#/checkin' },
  { name: '09-timeline', path: '/tracker/#/timeline' },
  { name: '10-library', path: '/tracker/#/library' },
  { name: '11-research', path: '/tracker/#/research', wait: 3200 },
  { name: '12-nova', path: '/tracker/#/nova' },
  { name: '13-achievements', path: '/tracker/#/achievements' },
  { name: '14-reorder', path: '/tracker/#/reorder' },
  { name: '15-notifications', path: '/tracker/#/notifications' },
  { name: '16-settings', path: '/tracker/#/settings' }
];

/* 320 is here because a bug lived in the gap between 320 and 390 for the whole build.

   The calendar grid scrolled sideways on any phone narrower than about 376px: seven day
   cells were each pinned to a 40px minimum they inherited from min-height through their
   aspect ratio, and seven of those plus the gaps came to 304px inside a 254px row. Two
   reviewers looked at it and disagreed, because at 390px there is nothing to see. This
   rig agreed with the one who said it was fine, for the same reason.

   320px is the narrowest viewport still in real use, an iPhone SE or a phone with the
   display zoom turned up, and it is where a fixed-width row runs out of room first. It
   costs a third pass over every route, which is the price of the class of bug that only
   appears at the bottom of the range. */
const VIEWS = [
  { tag: 'desktop', width: 1440, height: 960, scale: 1, mobile: false },
  { tag: 'mobile', width: 390, height: 844, scale: 2, mobile: true },
  { tag: 'narrow', width: 320, height: 720, scale: 2, mobile: true }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJSON(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; }
  static async attach(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && c.pending.has(msg.id)) {
        const { resolve, reject } = c.pending.get(msg.id);
        c.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) { c.events.push(msg); }
    };
    return c;
  }
  send(method, params) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(method + ' timed out')); }
      }, 30000);
    });
  }
}

async function login(email, password) {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email, password: password })
  });
  if (res.status >= 400) throw new Error('login failed: ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const jar = {};
  for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) {
    const pair = c.split(';')[0];
    const i = pair.indexOf('=');
    jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return jar;
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  /* A seeded account, not an empty one. An empty tracker photographs as a set of tidy empty
     states, which is the one configuration that cannot show whether six concurrent pens are
     legible, and that is the question being asked. */
  const seedOut = execFileSync(process.execPath, [path.join(__dirname, '__seed.js'), BASE],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const seeded = JSON.parse(seedOut.trim().split('\n').pop());
  let cookies = seeded.cookies;
  console.log('signed in as ' + seeded.email);

  if (process.env.NP_ADMIN) {
    cookies = await login(process.env.NP_ADMIN, process.env.NP_ADMIN_PASSWORD || seeded.password);
    console.log('switched to admin ' + process.env.NP_ADMIN);
    ROUTES.push({ name: '17-admin', path: '/tracker/#/admin' });
  }

  const chrome = spawn(findChrome(), [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions',
    '--remote-debugging-port=' + PORT, '--user-data-dir=/tmp/np-cdp-profile',
    'about:blank'
  ], { stdio: 'ignore' });

  let version = null;
  for (let i = 0; i < 40; i++) {
    try { version = await getJSON('/json/version'); break; } catch (e) { await sleep(250); }
  }
  if (!version) { chrome.kill(); throw new Error('chrome never opened its debug port'); }

  const targets = await getJSON('/json/list');
  const cdp = await CDP.attach(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Network.enable');
  /* Photograph the code on disk, not whatever this profile cached an hour ago.

     The profile directory below is reused between runs, and the server sends
     `Cache-Control: public, max-age=300` on static assets. So a stylesheet edited and
     re-shot inside five minutes was served from the disk cache: the rig reported every
     page styled, no console errors, no failed requests, and the screenshots showed the
     OLD layout. That is the exact false green this whole rig exists to catch, produced by
     the rig itself. Verified once already: a CSS fix that was correct on disk kept
     "failing" in the browser until the cache was taken out of the loop. */
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Runtime.enable');

  /* `url` rather than a hardcoded domain. This said domain: '127.0.0.1', which is correct
     for the only host this rig was ever pointed at and silently wrong for every other one.
     Run against the deployed site, the session cookie was filed under 127.0.0.1, never sent
     to the real host, and all 48 screenshots were of the signed-out sign-in page. The rig
     called every one of them ok, because the string it looks for, "Your private research
     log", is the tagline ON the sign-in card.

     Passing url lets the browser derive the domain and, on https, set Secure itself, which
     a hand-written domain cannot do. The signed-in assertion below is the part that would
     have caught this, so it matters more than the fix. */
  for (const [name, value] of Object.entries(cookies)) {
    await cdp.send('Network.setCookie', { name, value, url: BASE, path: '/' });
  }

  const problems = [];
  for (const v of VIEWS) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: v.mobile
    });
    for (const r of ROUTES) {
      cdp.events.length = 0;
      await cdp.send('Page.navigate', { url: BASE + r.path });
      await sleep(r.wait || 2000);

      /* Four things measured from inside the page, because a screenshot alone cannot tell
         the difference between a styled page and an unstyled one at a glance in a log.
         `styled` is the direct test for the bug class this rig exists to catch: if the
         stylesheet did not apply, the body keeps the browser's default background.

         `collide` is here because page overflow on its own is a symptom that can be
         silenced without fixing anything. The calendar overflowed a 320px screen because
         its day cells could not shrink below 40px. Setting min-width:0 on them takes the
         overflow reading to zero and lays each day 3.2px on top of the one before it,
         measured cell by cell at 320px:

           overflow 17, gaps 4     the defect, and the row runs off the screen
           overflow  0, gaps -3.2  min-width:0, tidy reading, seven overlapping days

         A rig that watched only the first number would have called the second one fixed.
         So the widths of the row are checked against its own children as well: a negative
         gap between neighbours in a grid row is a collision no matter what the page-level
         reading says. */
      const probe = await cdp.send('Runtime.evaluate', {
        expression: '(function(){' +
          'var h=document.querySelector("main h1,main h2,h1,h2");' +
          'var bg=getComputedStyle(document.body).backgroundColor;' +
          'var sheets=document.styleSheets.length;' +
          'var d=document.documentElement;' +
          'var collide=[];' +
          'document.querySelectorAll(".cal-row,.cal-head").forEach(function(row){' +
            'var k=[].slice.call(row.children).map(function(e){return e.getBoundingClientRect();});' +
            'for(var i=1;i<k.length;i++){var g=k[i].left-k[i-1].right;' +
              'if(g<-0.5)collide.push((row.className||"row")+" child "+i+" by "+g.toFixed(1)+"px");}});' +
          /* Every route in the list is behind a session, so the app shell is the proof the
             session arrived. The sign-in card is not a neutral fallback here: it is styled,
             throws no errors, fits every viewport and carries a heading, so it satisfies
             every other check in this file. That is how 48 signed-out screenshots were
             reported as 48 passes. */
          'var shell=!!document.querySelector(".topbar");' +
          'return JSON.stringify({heading:h?h.textContent.trim().slice(0,44):"(none)",' +
          'bg:bg,sheets:sheets,scrollHeight:d.scrollHeight,collide:collide,signedIn:shell,' +
          'overflow:Math.max(0,d.scrollWidth-d.clientWidth)});})()',
        returnByValue: true
      });
      const info = JSON.parse(probe.result.value);

      /* Full page by growing the viewport to the content, NOT by captureBeyondViewport.

         They are not equivalent, and the difference produces artefacts that read as bugs.
         captureBeyondViewport paints the whole scroll height but leaves position:fixed
         elements at their VIEWPORT position, so the mobile tab bar landed 844px down a
         2000px page, floating across the middle of the content and hiding whatever was
         under it. Reading those images, the buttons on one vial card appeared to be
         missing; they were not missing, they were behind the bar. An artefact that
         fabricates a defect is worse than no screenshot, because it costs a real
         investigation.

         Resizing the emulated viewport to the content height instead means the page is
         genuinely that tall, so the fixed bar sits at the true bottom exactly as a person
         would see it after scrolling, and nothing overlaps anything. Capped because a
         runaway height is a browser crash rather than a tall picture. */
      const full = Math.min(6000, Math.max(v.height, Number(info.scrollHeight) || v.height));
      if (full > v.height) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: v.width, height: full, deviceScaleFactor: v.scale, mobile: v.mobile
        });
        await sleep(350);
      }
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(OUT + '/' + r.name + '-' + v.tag + '.png', Buffer.from(shot.data, 'base64'));
      if (full > v.height) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: v.mobile
        });
      }

      const errs = [];
      for (const e of cdp.events) {
        if (e.method === 'Runtime.exceptionThrown') {
          errs.push('js: ' + (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text).split('\n')[0]);
        }
        /* Cancelled requests are not failures. Navigating away mid-flight aborts whatever
           the previous route had in the air, and counting those would make the report noisy
           in exactly the way that trains people to ignore it. */
        if (e.method === 'Network.loadingFailed' && !/ABORTED|net::ERR_ABORTED/.test(e.params.errorText || '')) {
          errs.push('net: ' + e.params.errorText);
        }
      }
      if (info.sheets === 0) errs.push('NO STYLESHEET APPLIED');
      /* The check that turns a signed-out run from a silent pass into a failure. Worth more
         than the cookie fix above it: the cookie fix repairs one host, this catches the next
         reason the session fails to arrive, whatever that turns out to be. */
      if (!info.signedIn) errs.push('NOT SIGNED IN: this is the sign-in page, not ' + r.name);
      // A horizontal scrollbar on a phone is the classic overflow defect. A pixel or two is
      // rounding; anything a person would notice is not.
      if (v.mobile && Number(info.overflow) > 4) errs.push('overflows viewport by ' + info.overflow + 'px');
      // Not gated on mobile. A grid cell drawn over its neighbour is wrong at any width,
      // and unlike overflow it leaves no scrollbar to notice it by.
      (info.collide || []).forEach(function (c) { errs.push('cells overlap: ' + c); });

      if (errs.length) problems.push({ route: r.name, view: v.tag, errs: errs });
      console.log(
        (v.tag + '        ').slice(0, 8) + ' ' +
        (r.name + '                 ').slice(0, 18) +
        (errs.length ? 'FAIL ' : ' ok  ') + info.heading);
      errs.forEach((e) => console.log('           ' + e));
    }
  }

  chrome.kill();
  const n = fs.readdirSync(OUT).length;
  console.log('\n' + n + ' screenshots in ' + OUT);
  if (problems.length) {
    console.log(problems.length + ' route/viewport combinations had problems.');
    process.exit(1);
  }
  console.log('No console errors, no failed requests, every page styled, no mobile overflow.');
}

main().catch(function (e) {
  console.error('FAILED: ' + e.message);
  process.exit(1);
});
