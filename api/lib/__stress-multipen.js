/* ===========================================================================
   __stress-multipen.js — build a realistic 8-pen account and print what the
   screens will be asked to render.
   ---------------------------------------------------------------------------
   Josh's requirement is that the app "can hold people running 5-8 pens with
   different dosing and reminders". Nothing in the harness covers that: every
   existing test drives one or two cycles, which is the case that always looks
   fine. This builds the case that does not.

   Deliberately awkward on purpose, because the point is to find where the UI
   gives up:
     - eight cycles, which is two more than the six colours that exist
     - every frequency in the library, including twice_daily (two slots a day)
       and as_needed (no schedule at all)
     - mixed statuses, so active/paused/planned/completed all share a screen
     - a custom compound, which has no catalogue product behind it
     - two long labels, because names are what collide first on a phone
     - reminders at overlapping times, so the reminder list has to disambiguate
     - vials at different fill levels including one nearly empty

   It creates a real account over real HTTP, exactly as a person would. It does
   not touch the database directly, so anything it manages to create is
   something a user can create too.

   Run:  node api/lib/__stress-multipen.js [baseUrl]
   Prints the account's email and the cycle ids so a browser can be pointed at
   the same data.
   =========================================================================== */
'use strict';

const BASE = process.argv[2] || 'http://127.0.0.1:4211';

const jar = {};
function cookieHeader() {
  return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
}

async function call(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const ck = cookieHeader();
  if (ck) headers.Cookie = ck;
  if (jar.nova_csrf) headers['X-Nova-Csrf'] = jar.nova_csrf;
  const res = await fetch(BASE + path, {
    method: method,
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const lines = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  lines.forEach(function (line) {
    const bit = String(line).split(';')[0];
    const eq = bit.indexOf('=');
    if (eq > 0) jar[bit.slice(0, eq).trim()] = bit.slice(eq + 1).trim();
  });
  const text = await res.text();
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch (e) { parsed = { raw: text }; }
  return { status: res.status, body: parsed };
}

/* Dates are relative to today so the account never goes stale, but they are
   computed once here rather than per row, so every cycle agrees on what "today"
   is even if the script runs across midnight. */
const TODAY = new Date();
function iso(offsetDays) {
  const d = new Date(TODAY.getTime() + offsetDays * 86400000);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* Amounts here are arbitrary test data, not guidance. They exist to make the
   screens render numbers of different widths (0.05 through 50), which is what
   the layout is being tested against. */
const PENS = [
  { peptideKey: 'retatrutide-10', label: 'Retatrutide', vialMg: 10, waterMl: 2, doseMg: 0.5,
    frequency: 'weekly', startDate: iso(-40), status: 'active', reminder: '07:30' },
  { peptideKey: 'tirzepatide-30', label: 'Tirzepatide (Monday jab)', vialMg: 30, waterMl: 3, doseMg: 2.5,
    frequency: 'weekly', startDate: iso(-26), status: 'active', reminder: '07:30' },
  { peptideKey: 'bpc-157', label: 'BPC-157', vialMg: 10, waterMl: 2, doseMg: 0.25,
    frequency: 'twice_daily', startDate: iso(-18), status: 'active', reminder: '07:00' },
  { peptideKey: 'tb-500', label: 'TB-500', vialMg: 10, waterMl: 2, doseMg: 2.5,
    frequency: 'twice_weekly', startDate: iso(-18), status: 'active', reminder: '19:45' },
  { peptideKey: 'glow', label: 'GLOW blend for skin and hair', vialMg: 70, waterMl: 2, doseMg: 0.35,
    frequency: 'five_on_two_off', startDate: iso(-12), status: 'active', reminder: '21:00' },
  { peptideKey: 'ipamorelin', label: 'Ipamorelin', vialMg: 10, waterMl: 2, doseMg: 0.2,
    frequency: 'every_other_day', startDate: iso(-9), status: 'active', reminder: '21:00' },
  { peptideKey: 'nad-plus', label: 'NAD+', vialMg: 500, waterMl: 5, doseMg: 50,
    frequency: 'as_needed', startDate: iso(-30), status: 'active', reminder: null },
  { peptideKey: 'custom:Something the shop does not sell', label: 'Custom compound with a very long name indeed',
    vialMg: 5, waterMl: 1, doseMg: 0.05,
    frequency: 'three_weekly', startDate: iso(-5), status: 'paused', reminder: '06:15' }
];

(async function main() {
  const email = 'multipen+' + Date.now() + '@example.com';
  const signup = await call('POST', '/api/auth/signup', {
    email: email, password: 'a-long-enough-passphrase', displayName: 'Eight Pens',
    acceptedTerms: true, timezone: 'Australia/Brisbane'
  });
  if (signup.status !== 200 && signup.status !== 201) {
    console.error('signup failed', signup.status, JSON.stringify(signup.body));
    process.exit(1);
  }

  const made = [];
  for (const pen of PENS) {
    const res = await call('POST', '/api/cycles', {
      peptideKey: pen.peptideKey, label: pen.label, vialMg: pen.vialMg, waterMl: pen.waterMl,
      doseMg: pen.doseMg, frequency: pen.frequency, startDate: pen.startDate, status: pen.status
    });
    if (res.status !== 201 && res.status !== 200) {
      console.error('cycle failed for ' + pen.label, res.status, JSON.stringify(res.body));
      continue;
    }
    const cycle = res.body.cycle || res.body;
    made.push({ pen: pen, id: cycle.id, colour: cycle.colour });

    if (pen.reminder) {
      await call('POST', '/api/reminders', { kind: 'dose', timeLocal: pen.reminder, cycleId: cycle.id, enabled: true });
    }
  }

  /* Some history, so Today and Progress have something real to draw. Every dose
     is confirmed with confirmReplace so a re-run of this script does not trip
     the duplicate guard and quietly seed less data than it reports. */
  let logged = 0;
  for (const m of made) {
    if (m.pen.frequency === 'as_needed' || m.pen.status !== 'active') continue;
    for (let back = 14; back >= 1; back--) {
      if (back % 3 === 0) continue; // a few honest misses, so adherence is not a flat 100
      const res = await call('POST', '/api/doses', {
        cycleId: m.id, date: iso(-back), status: 'taken', doseMg: m.pen.doseMg, confirmReplace: true
      });
      if (res.status === 201 || res.status === 200) logged++;
    }
  }

  const cycles = (await call('GET', '/api/cycles')).body.cycles || [];
  const reminders = (await call('GET', '/api/reminders')).body.reminders || [];

  console.log('\n  account : ' + email);
  console.log('  password: a-long-enough-passphrase');
  console.log('  cycles  : ' + cycles.length + '   reminders: ' + reminders.length + '   doses logged: ' + logged);

  /* Seven colours exist, so eight pens must repeat exactly one of them. That is the
     right answer and it is printed as such. What this used to print, before the server
     assigned colours by what the account was using least, was "green x8". */
  const byColour = {};
  cycles.forEach(function (c) { byColour[c.colour] = (byColour[c.colour] || 0) + 1; });
  const distinct = Object.keys(byColour).length;
  console.log('\n  COLOUR DISTRIBUTION (' + distinct + ' of 7 colours used across ' + cycles.length + ' cycles):');
  Object.keys(byColour).forEach(function (k) {
    console.log('    ' + String(k).padEnd(8) + ' x' + byColour[k]
      + (byColour[k] > 1 ? '   <-- repeat, unavoidable past 7 pens' : ''));
  });
  if (cycles.length > 1 && distinct === 1) {
    console.log('    ALL ONE COLOUR. Nothing on any screen tells one pen from another by colour.');
  }

  console.log('\n  CYCLES AS THE SCREENS WILL SEE THEM:');
  cycles.forEach(function (c) {
    console.log('    ' + String(c.colour).padEnd(7) + ' ' + String(c.status).padEnd(9)
      + String(c.frequencyLabel || c.frequency).padEnd(18)
      + String(c.doseMg + ' mg').padEnd(10) + c.label);
  });

  const times = {};
  reminders.forEach(function (r) { times[r.timeLocal] = (times[r.timeLocal] || 0) + 1; });
  console.log('\n  REMINDERS BY TIME:');
  Object.keys(times).sort().forEach(function (t) {
    console.log('    ' + t + '  x' + times[t] + (times[t] > 1 ? '   <-- same minute, must disambiguate' : ''));
  });

  const today = (await call('GET', '/api/today')).body;
  const due = (today.due || today.scheduled || []);
  console.log('\n  TODAY SCREEN: ' + due.length + ' entries due');
  due.forEach(function (d) {
    console.log('    ' + String(d.colour || '?').padEnd(7) + ' ' + String(d.slot || 'main').padEnd(9) + (d.label || d.cycleLabel || ''));
  });
  console.log('\n  open: ' + BASE + '/tracker\n');
})().catch(function (e) { console.error(e); process.exit(1); });
