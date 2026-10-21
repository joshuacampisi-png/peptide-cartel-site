/* Fills a real account through the real HTTP API so a screenshot shows the app under load
   rather than an empty state.

   Through the API on purpose, not straight into the database. Writing rows directly would
   let this file invent shapes the routes would reject, and then the screenshots would be of
   a state no user can actually reach. Every record here went past the same validation,
   the same vial ledger and the same CSRF check a browser goes past.

   Lives under api/lib/ because that whole prefix is deny-listed in server.js: a seeding
   script sitting in a directory the static handler serves would be a 200 at a public URL.

   Usage:  node api/lib/__seed.js [baseUrl]
   Prints the created account's email, password and cookies as JSON on the last line so a
   caller can pipe it somewhere useful. */
'use strict';

/* Only for the two pure helpers below, dates and slot names. Every WRITE still goes over
   HTTP, which is the rule this file opens with. Borrowing the calendar and the slot list
   from the module the server itself uses is the opposite of going around the API: it stops
   this harness holding a second, quietly different opinion about what day it is and how
   many doses a day contains. Both of those disagreements were live until this change. */
const calc = require('./calc');

const BASE = process.argv[2] || process.env.NP_BASE || 'http://127.0.0.1:3355';
const PASSWORD = 'a-long-enough-passphrase';

/* Six concurrent pens, which is the middle of the 5 to 8 range the multi-pen screens were
   built for. Deliberately awkward on purpose: three different frequencies, two compounds
   that share a start date, one paused cycle and one that has run past its end date, because
   a screenshot of six identical daily cycles proves nothing about legibility. */
const CYCLES = [
  { peptideKey: 'retatrutide-10', label: 'Reta 10mg', vialMg: 10, waterMl: 2, doseMg: 2, frequency: 'weekly', startDay: -46 },
  { peptideKey: 'bpc-157', label: 'BPC shoulder', vialMg: 10, waterMl: 2, doseMg: 0.25, frequency: 'twice_daily', startDay: -21 },
  { peptideKey: 'tb-500', label: 'TB-500', vialMg: 10, waterMl: 2, doseMg: 2.5, frequency: 'twice_weekly', startDay: -21 },
  { peptideKey: 'ipamorelin', label: 'Ipamorelin PM', vialMg: 10, waterMl: 2, doseMg: 0.3, frequency: 'five_on_two_off', startDay: -30 },
  { peptideKey: 'glow', label: 'GLOW', vialMg: 70, waterMl: 2, doseMg: 0.7, frequency: 'every_other_day', startDay: -14 },
  { peptideKey: 'nad-plus', label: 'NAD+ (paused)', vialMg: 500, waterMl: 5, doseMg: 50, frequency: 'weekly', startDay: -60, pause: true }
];

const SITES = ['Left abdomen', 'Right abdomen', 'Left thigh', 'Right thigh', 'Left delt'];

/* The account created below declares Australia/Brisbane, and the server files every dose
   under a calendar day in the account's own zone. This was toISOString().slice(0, 10),
   which is UTC, so for the ten hours between Brisbane midnight and 10am every seeded date
   landed a day early. Measured at 08:27 Brisbane on this build: the seed wrote doses for
   2026-08-05 to 2026-08-25 while the server's today was 2026-08-26, so Today, the one
   screen this file exists to fill, was empty in every screenshot taken before 10am and the
   streak counted back from a day the account had never logged.

   Named zone rather than the machine's clock, because reading the day off the laptop
   agrees with the account by coincidence and stops agreeing anywhere else it runs. */
const TZ = 'Australia/Brisbane';

function iso(offsetDays) {
  return calc.addDays(calc.todayIn(TZ), offsetDays);
}

function makeClient() {
  const jar = {};
  async function req(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const cookie = Object.entries(jar).map(function (p) { return p[0] + '=' + p[1]; }).join('; ');
    if (cookie) headers.Cookie = cookie;
    if (jar.nova_csrf) headers['X-Nova-Csrf'] = jar.nova_csrf;
    const res = await fetch(BASE + path, {
      method: method, headers: headers, body: body ? JSON.stringify(body) : undefined
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const pair = c.split(';')[0];
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      // An expiring cookie is a logout, and keeping it would send a dead session forever.
      if (value === '' || /Max-Age=0/i.test(c)) delete jar[name]; else jar[name] = value;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not json, keep the text for the error */ }
    if (res.status >= 400) {
      throw new Error(method + ' ' + path + ' -> ' + res.status + ' ' + text.slice(0, 300));
    }
    return json;
  }
  return { req: req, jar: jar };
}

async function main() {
  const c = makeClient();
  const email = 'demo+' + Date.now() + '@novapeptides.test';

  await c.req('POST', '/api/auth/signup', {
    email: email, password: PASSWORD, displayName: 'Josh',
    acceptedTerms: true, timezone: TZ
  });

  await c.req('POST', '/api/onboarding', {
    path: 'known',
    answers: {
      // Multi-select, which is the whole point of that question being multi-select.
      primaryGoal: ['Weight loss', 'Recovery and repair', 'Skin and hair'],
      experience: 'Some experience',
      trackingStyle: 'Everything, including measurements',
      remindersWanted: 'Yes',
      weeklyCheckin: 'Yes',
      underCare: 'No'
    }
  });

  const made = [];
  for (const spec of CYCLES) {
    const r = await c.req('POST', '/api/cycles', {
      peptideKey: spec.peptideKey, label: spec.label, vialMg: spec.vialMg,
      waterMl: spec.waterMl, doseMg: spec.doseMg, frequency: spec.frequency,
      startDate: iso(spec.startDay)
    });
    made.push({ id: r.cycle.id, spec: spec });
    if (spec.pause) await c.req('PATCH', '/api/cycles/' + r.cycle.id, { status: 'paused' });
  }

  /* Doses across the last three weeks, with gaps. A perfect 100 per cent history would hide
     exactly the thing the adherence and streak screens exist to show, and it would also
     hide the skip handling, so roughly one day in nine is logged as skipped rather than
     taken and a couple are left with no entry at all. */
  let doses = 0, skips = 0;
  for (const m of made) {
    if (m.spec.pause) continue;
    const slots = calc.slotsFor(m.spec.frequency);
    // Stops at yesterday. Today is filled separately below, and only part way.
    for (let d = 20; d >= 1; d--) {
      const date = iso(-d);
      if (date < iso(m.spec.startDay)) continue;
      if (d % 9 === 4) continue;                       // no entry at all
      const skipped = (d % 9 === 7);
      /* Every slot the day schedules, not one dose somewhere on it. Omitting the slot does
         not write "the day", it writes the FIRST slot, so a twice-daily cycle was seeded
         half logged on every single day of its history. computeStreak counts a half-logged
         day as a hole in the record, correctly, so the demo account reported a streak of
         zero on eighty doses. Measured before this change: the doses table held 70 `main`
         rows, 19 `morning` rows, and not one `evening` row. */
      for (const slot of slots) {
        try {
          await c.req('POST', '/api/doses', {
            cycleId: m.id, date: date, slot: slot,
            status: skipped ? 'skipped' : 'taken',
            site: SITES[(d + m.spec.label.length) % SITES.length],
            // A two-slot day gets a morning time and an evening time. Alternating by date
            // instead, which is what a one-slot cycle does for variety, would have put the
            // evening dose at 07:20 on half the days it was taken.
            timeLocal: skipped ? undefined
              : slots.length > 1 ? (slot === 'morning' ? '07:20' : '19:45')
              : (d % 2 ? '07:20' : '19:45')
          });
          skipped ? skips++ : doses++;
        } catch (e) {
          // A frequency that does not schedule this day is refused, and that is correct
          // behaviour rather than a seeding failure. Everything else is worth seeing.
          if (!/not_scheduled|before_cycle|after_cycle|future_date/.test(e.message)) throw e;
        }
      }
    }
  }

  /* Today, read back from the server rather than worked out again here, so this fills
     whatever the frequencies actually schedule instead of a second guess at them.

     Roughly half logged and the rest still waiting, because the two tidy states are the
     two nobody is ever in. Log all of it and the screenshot is an empty "all done" card;
     log none of it, which is what this file did by accident for as long as `iso` was UTC,
     and the busiest screen in the app photographs as a fresh install. */
  const todayDue = ((await c.req('GET', '/api/today')) || {}).due || [];
  let loggedToday = 0;
  for (const row of todayDue.slice(0, Math.ceil(todayDue.length / 2))) {
    await c.req('POST', '/api/doses', {
      cycleId: row.cycleId, date: iso(0), slot: row.slot, status: 'taken',
      site: SITES[loggedToday % SITES.length],
      timeLocal: row.slot === 'evening' ? '19:45' : '07:20'
    });
    loggedToday++;
  }

  /* Read the account back and refuse to hand over a broken one.

     This file failed silently for as long as it has existed. It reported "80 doses" and
     exited zero while the server saw nothing at all for today and a streak of zero, and
     every screenshot taken off it was of a screen in a state no real member is in. A
     harness whose entire job is to fill an account has to check that the account filled.

     The check is worth something because the two sides keep separate clocks: this script
     decides what "today" means and the server decides it again from the account's own
     timezone, so an answer built here can only satisfy a question answered there if the
     two agree. That is precisely the disagreement that was live. Same for the streak,
     which is computed server-side out of slot keys this script never sees: a non-zero
     streak is only reachable if every slot of some run of days was actually written. */
  const after = await c.req('GET', '/api/today');
  const stillOpen = (after.due || []).filter(function (r) { return !r.logged; }).length;
  /* Counted off what the server says came back, not off the loop above. `loggedToday` only
     counts requests that were accepted, and a request can be accepted and still land on the
     wrong day: with the UTC bug in place that loop happily posted four doses dated
     yesterday and incremented four times. A guard reading its own intent would have passed
     the exact fault it was written to catch. */
  const landedToday = (after.due || []).filter(function (r) { return r.logged; }).length;
  const problems = [];
  if (!landedToday) {
    problems.push('the server sees nothing logged for its own today (' + after.date + ') ' +
      'even though ' + loggedToday + ' dose(s) were posted and accepted');
  }
  if (todayDue.length > 1 && !stillOpen) problems.push('every row due today is logged, so the Today screen has no Log button on it');
  if (!(after.streak && after.streak.days > 0)) {
    problems.push('the streak came back as ' + JSON.stringify(after.streak) +
      ', which means no single day was logged in full');
  }
  if (problems.length) throw new Error('seeded an account the server disagrees with: ' + problems.join('; '));

  // A weight trend that is going somewhere, so the progress chart has a real line on it.
  let measurements = 0;
  for (let d = 21; d >= 0; d -= 3) {
    await c.req('POST', '/api/measurements', {
      date: iso(-d),
      weightKg: Number((96.4 - (21 - d) * 0.31).toFixed(1)),
      waistCm: Number((104 - (21 - d) * 0.22).toFixed(1))
    });
    measurements++;
  }

  // Three weekly check-ins, which is what the cohort view aggregates.
  const weeks = [
    { back: 14, energy: 3, sleep: 3, mood: 3, appetite: 2, soreness: 4, focus: 3, note: 'First full week. Appetite down hard, shoulder still sore.' },
    { back: 7, energy: 4, sleep: 4, mood: 4, appetite: 2, soreness: 3, focus: 4, note: 'Sleeping better. Shoulder loosening up.' },
    { back: 0, energy: 4, sleep: 4, mood: 5, appetite: 3, soreness: 2, focus: 4, note: 'Best week so far.', sideEffects: 'Mild nausea on the morning after the weekly shot.' }
  ];
  for (const w of weeks) {
    const back = w.back;
    delete w.back;
    /* Monday of the week that many days ago, because the endpoint keys on the week start.
       Counted off the account's own calendar date, not off UTC. At 08:27 Brisbane the UTC
       clock is still on the previous day, so getUTCDay was answering a question about a
       different weekday than the member is living in, and the week it named was only the
       right one by luck. This is the same arithmetic startOfWeek does in logging.js. */
    const anchor = iso(-back);
    const dow = calc.parseISODate(anchor).getDay();
    const weekStart = calc.addDays(anchor, -(dow === 0 ? 6 : dow - 1));
    await c.req('POST', '/api/checkins', Object.assign({ weekStart: weekStart }, w));
  }

  // Two reminders, so the reminders screen is not empty and the honesty notice about there
  // being no delivery mechanism is visible in the screenshot alongside real rows.
  await c.req('POST', '/api/reminders', { kind: 'dose', cycleId: made[1].id, timeLocal: '07:15', enabled: true });
  await c.req('POST', '/api/reminders', { kind: 'checkin', timeLocal: '18:00', enabled: true });

  /* Today is called out separately because it is the number that went wrong silently. A
     seed that writes nothing for today still reports eighty doses and still exits zero. */
  console.error('seeded ' + made.length + ' cycles, ' + doses + ' doses, ' + skips +
    ' skips, ' + measurements + ' measurements, ' + weeks.length + ' check-ins, ' +
    loggedToday + ' of ' + todayDue.length + ' due today logged');
  console.log(JSON.stringify({ email: email, password: PASSWORD, cookies: c.jar }));
}

main().catch(function (e) {
  console.error('SEED FAILED: ' + e.message);
  process.exit(1);
});
