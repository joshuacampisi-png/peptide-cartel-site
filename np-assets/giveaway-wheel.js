/* =====================================================================
   giveaway-wheel.js — the public giveaway page: live board, the entry-weighted
   spin wheel, the live-synced draw, the claim-a-handle form and the key-gated
   host controls.

   Every viewer polls GET /api/giveaway (~1.2s). When a draw appears, each client
   animates from the SHARED startedAtMs to the SHARED final angle computed from
   the SHARED snapshot + winnerIndex, so all 100 people watch the same wheel land
   on the same name within a second. Only the dashboard-key holder can spin.
   ===================================================================== */
(function () {
  'use strict';

  var API = '/api/giveaway';
  var POLL_MS = 1200;
  var SPINS = 6; // full turns before landing (same for every viewer -> in sync)

  var canvas = document.getElementById('gwCanvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var DPR = canvas.width; // internal px (square)
  var R = DPR / 2 - 10;
  var CX = DPR / 2, CY = DPR / 2;

  var PALETTE = ['#0c3b28', '#157a42', '#12787e', '#1a6144', '#2f8f57', '#0e5c53', '#247a66', '#3a7d4e'];

  var state = { board: null, wheel: [], draw: null, targetRot: 0, revealed: {}, idleRot: 0 };

  /* ---- helpers --------------------------------------------------------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function rad(d) { return d * Math.PI / 180; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function getKey() { try { return localStorage.getItem('nova_orders_key') || ''; } catch (e) { return ''; } }
  function myHandle() { try { return (localStorage.getItem('nova_gw_handle') || '').toLowerCase(); } catch (e) { return ''; } }

  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (opts.key) headers['x-orders-key'] = opts.key;
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, data: j }; }); });
  }

  /* ---- wheel geometry from an entrant list ----------------------------- */
  function buildWheel(entrants) {
    var total = 0, i;
    for (i = 0; i < entrants.length; i++) total += entrants[i].entries;
    if (total <= 0) return [];
    var acc = 0, slices = [];
    for (i = 0; i < entrants.length; i++) {
      var start = acc / total * 360;
      acc += entrants[i].entries;
      var end = acc / total * 360;
      slices.push({ start: start, end: end, mid: (start + end) / 2, label: entrants[i].handle || 'Anonymous', named: !!entrants[i].named, entries: entrants[i].entries });
    }
    return slices;
  }

  function drawWheel(rot, slices, winnerIdx) {
    ctx.clearRect(0, 0, DPR, DPR);
    if (!slices.length) return;
    var i;
    for (i = 0; i < slices.length; i++) {
      var s = slices[i];
      var a0 = rad(-90 + rot + s.start);
      var a1 = rad(-90 + rot + s.end);
      ctx.beginPath();
      ctx.moveTo(CX, CY);
      ctx.arc(CX, CY, R, a0, a1);
      ctx.closePath();
      ctx.fillStyle = (winnerIdx === i) ? '#d8a73a' : PALETTE[i % PALETTE.length];
      ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.stroke();
      // label named entrants only (anonymous slices stay clean, no repeated text)
      var span = s.end - s.start;
      if (span >= 4.2 && s.named) {
        var mid = rad(-90 + rot + s.mid);
        ctx.save();
        ctx.translate(CX + Math.cos(mid) * R * 0.64, CY + Math.sin(mid) * R * 0.64);
        ctx.rotate(mid + Math.PI); // text runs outward
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillStyle = (winnerIdx === i) ? '#2a1b02' : '#ffffff';
        ctx.font = 'bold ' + (span >= 20 ? 30 : span >= 12 ? 24 : span >= 7 ? 19 : 14) + 'px "Plus Jakarta Sans", sans-serif';
        var label = s.label.length > 14 ? s.label.slice(0, 13) + '…' : s.label;
        // text's inner end sits at ~0.34R, well clear of the small centre hub
        ctx.fillText(label, R * 0.30, 0);
        ctx.restore();
      }
    }
    // outer ring
    ctx.beginPath(); ctx.arc(CX, CY, R, 0, Math.PI * 2); ctx.lineWidth = 8; ctx.strokeStyle = '#d8a73a'; ctx.stroke();
  }

  /* ---- animation frame loop ------------------------------------------- */
  function frame() {
    var now = Date.now();
    var rot;
    if (state.draw) {
      var d = state.draw;
      var t = clamp((now - d.startedAtMs) / d.durationMs, 0, 1);
      rot = easeOutCubic(t) * state.targetRot;
      if (t >= 1 && !state.revealed[d.spinId]) { state.revealed[d.spinId] = true; showReveal(d); }
    } else {
      state.idleRot = (state.idleRot + 0.12) % 360;
      rot = state.idleRot;
    }
    drawWheel(rot, state.wheel, (state.draw && (Date.now() - state.draw.startedAtMs) / state.draw.durationMs >= 1) ? state.draw.winnerIndex : -1);
    requestAnimationFrame(frame);
  }

  function showReveal(d) {
    var name = d.winnerPublicName || d.winnerHandle || (d.entrants[d.winnerIndex] && d.entrants[d.winnerIndex].handle) || 'A lucky member';
    var small = document.getElementById('gwWinnerName'); if (small) small.textContent = name;
    var rv = document.getElementById('gwReveal'); if (rv) rv.classList.add('show');
    // prominent, persistent winner card (stays until next month's giveaway)
    var big = document.getElementById('gwWinnerBig'); if (big) big.textContent = name;
    var mon = document.getElementById('gwWinnerMonth'); if (mon && d.monthLabel) mon.textContent = d.monthLabel;
    var prize = document.getElementById('gwWinnerPrize'); if (prize && d.prizeLabel) prize.textContent = d.prizeLabel;
    var card = document.getElementById('gwWinnerCard'); if (card) card.hidden = false;
    var cd = document.getElementById('gwCountdown'); if (cd) cd.style.display = 'none';
    var lt = document.getElementById('gwLiveText'); if (lt) lt.textContent = 'Winner announced' + (d.monthLabel ? ' · ' + d.monthLabel : '');
  }
  function hideWinnerCard() {
    var card = document.getElementById('gwWinnerCard'); if (card) card.hidden = true;
    var rv = document.getElementById('gwReveal'); if (rv) rv.classList.remove('show');
    var cd = document.getElementById('gwCountdown'); if (cd) cd.style.display = '';
  }

  /* ---- leaderboard ----------------------------------------------------- */
  function renderBoard(b) {
    var meta = document.getElementById('gwBoardMeta');
    meta.innerHTML = b.totalPlayers + ' ' + (b.totalPlayers === 1 ? 'member' : 'members') + ' &middot; ' + b.totalEntries + ' ' + (b.totalEntries === 1 ? 'entry' : 'entries') + ' on the wheel';
    var ul = document.getElementById('gwBoard');
    var all = (b.entrants || []);
    var named = all.filter(function (e) { return e.named; }).sort(function (x, y) { return y.entries - x.entries; });
    var anon = all.filter(function (e) { return !e.named; });
    var anonCount = anon.length;
    var anonEntries = anon.reduce(function (s, e) { return s + e.entries; }, 0);
    var mh = myHandle();
    // Feature the top 5 by tickets; the rest are hidden behind "Show all".
    var html = named.map(function (e, i) {
      var isYou = mh && String(e.handle).toLowerCase() === mh;
      return '<li class="gw-row' + (i >= 5 ? ' gw-row-extra' : '') + (isYou ? ' gw-you' : '') + '">' +
        '<span class="rank">' + (i + 1) + '</span>' +
        '<span class="nm">' + esc(e.handle) + (isYou ? ' (you)' : '') + '</span>' +
        '<span class="ent">' + e.entries + '</span></li>';
    }).join('');
    ul.innerHTML = html;
    var toggle = document.getElementById('gwShowAll');
    if (toggle) {
      if (named.length > 5) {
        toggle.style.display = '';
        toggle.textContent = ul.classList.contains('expanded') ? 'Show less' : ('Show all ' + named.length + ' participants');
      } else { toggle.style.display = 'none'; ul.classList.remove('expanded'); }
    }
    document.getElementById('gwWheelEmpty').hidden = (named.length > 0);
  }

  /* ---- countdown ------------------------------------------------------- */
  function tickCountdown() {
    if (!state.board || !state.board.drawAtISO) return;
    var end = new Date(state.board.drawAtISO).getTime();
    var now = Date.now();
    var diff = Math.max(0, end - now);
    var d = Math.floor(diff / 86400000);
    var h = Math.floor(diff % 86400000 / 3600000);
    var m = Math.floor(diff % 3600000 / 60000);
    var s = Math.floor(diff % 60000 / 1000);
    function set(k, v) { var el = document.querySelector('[data-cd="' + k + '"]'); if (el) el.textContent = (v < 10 ? '0' : '') + v; }
    set('d', d); set('h', h); set('m', m); set('s', s);
    if (diff === 0) { var lt = document.getElementById('gwLiveText'); if (lt) lt.textContent = 'Draw time – watch the wheel'; }
  }

  /* ---- poll ------------------------------------------------------------ */
  function applyBoard(b) {
    state.board = b;
    renderBoard(b);
    var eb = document.getElementById('gwEyebrow'); if (eb && b.title) eb.textContent = b.title;
    var lt = document.getElementById('gwLiveText');
    if (lt && !(b.draw && b.draw.done)) lt.textContent = 'Spun live on this page at 9am' + (b.monthLabel ? ' · ' + b.monthLabel : '');
    // Wheel source: a live draw snapshot if present, else the live board.
    if (b.draw) {
      if (!state.draw || state.draw.spinId !== b.draw.spinId) {
        state.draw = b.draw;
        state.wheel = buildWheel(b.draw.entrants);
        var slice = state.wheel[b.draw.winnerIndex];
        state.targetRot = 360 * SPINS - (slice ? slice.mid : 0);
        if (!b.draw.done) document.getElementById('gwReveal').classList.remove('show');
      } else {
        // keep done-state fresh for already-tracked draws
        state.draw.done = b.draw.done;
      }
      // Reveal as soon as the draw is finished, driven by the poll so it fires
      // even if requestAnimationFrame is throttled (backgrounded tab / late join).
      if (b.draw.done && !state.revealed[b.draw.spinId]) { state.revealed[b.draw.spinId] = true; showReveal(b.draw); }
    } else {
      if (state.draw) { state.draw = null; hideWinnerCard(); }
      state.wheel = buildWheel(b.entrants || []);
    }
  }

  function poll() {
    api(API).then(function (r) { if (r.ok) applyBoard(r.data); }).catch(function () {}).then(function () {
      setTimeout(poll, POLL_MS);
    });
  }

  /* ---- claim a handle -------------------------------------------------- */
  var claimForm = document.getElementById('gwClaimForm');
  if (claimForm) claimForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var btn = document.getElementById('gwClaimBtn');
    var msg = document.getElementById('gwClaimMsg');
    var email = document.getElementById('gwEmail').value.trim();
    var ref = document.getElementById('gwRef').value.trim();
    var handle = document.getElementById('gwHandle').value.trim();
    msg.className = 'gw-msg'; msg.textContent = '';
    btn.disabled = true; btn.textContent = 'Checking…';
    api(API + '/claim', { method: 'POST', body: { email: email, reference: ref, handle: handle } }).then(function (r) {
      if (r.ok && r.data.ok) {
        try { localStorage.setItem('nova_gw_handle', r.data.handle); } catch (e) {}
        msg.className = 'gw-msg ok'; msg.textContent = 'You are on the wheel as "' + r.data.handle + '".';
        claimForm.reset();
        poll();
      } else {
        msg.className = 'gw-msg err'; msg.textContent = (r.data && r.data.message) || 'Could not set that display name.';
      }
    }).catch(function () { msg.className = 'gw-msg err'; msg.textContent = 'Network error. Try again.'; })
      .then(function () { btn.disabled = false; btn.textContent = 'Set my display name'; });
  });

  /* ---- host controls --------------------------------------------------- */
  var hostToggle = document.getElementById('gwHostToggle');
  var hostPanel = document.getElementById('gwHostPanel');
  var keyInput = document.getElementById('gwKey');
  if (hostToggle) hostToggle.addEventListener('click', function () {
    hostPanel.classList.toggle('show');
    if (hostPanel.classList.contains('show') && keyInput && !keyInput.value) keyInput.value = getKey();
  });
  function saveKey() { try { if (keyInput) localStorage.setItem('nova_orders_key', keyInput.value.trim()); } catch (e) {} }
  function hostMsg(t, good) { var m = document.getElementById('gwHostMsg'); if (m) { m.textContent = t; m.style.color = good === false ? '#ff9b8a' : '#f3d27e'; } }

  var spinBtn = document.getElementById('gwSpinBtn');
  if (spinBtn) spinBtn.addEventListener('click', function () {
    saveKey();
    var key = keyInput.value.trim();
    if (!key) { hostMsg('Enter the dashboard key first.', false); return; }
    spinBtn.disabled = true; hostMsg('Spinning…');
    api(API + '/spin', { method: 'POST', key: key, body: {} }).then(function (r) {
      if (r.ok && r.data.ok) {
        hostMsg(r.data.emailSent
          ? 'Spun. The winner has been emailed their code automatically. Everyone is watching the wheel now.'
          : 'Spun. Winner email not sent (' + (r.data.emailError || 'mailer off') + '); screenshot the code below and send it manually.');
        var who = document.getElementById('gwCouponWho');
        who.innerHTML = 'Winner: <strong>' + esc(r.data.winner.handle || 'Anonymous') + '</strong>' +
          (r.data.winner.name ? ' &middot; ' + esc(r.data.winner.name) : '') +
          (r.data.winner.email ? '<br><span style="font-size:12px;color:#5a6b61">' + esc(r.data.winner.email) + '</span>' : '') +
          '<br><span style="font-size:12px;color:#5a6b61">' + r.data.winner.entries + ' entries &middot; ticket ' + r.data.ticket + ' of ' + r.data.totalTickets + '</span>';
        document.getElementById('gwCouponCode').textContent = r.data.couponCode || '(coupon not minted)';
        document.getElementById('gwCouponNote').textContent = 'Prize: ' + (r.data.prizeLabel || '$500 store credit') + '. Screenshot this and send it to the winner. Reusable store credit, draws down per order until the $500 is spent, valid 60 days.';
        document.getElementById('gwCoupon').classList.add('show');
        poll();
      } else {
        hostMsg((r.data && (r.data.message || r.data.error)) || 'Spin failed.', false);
        spinBtn.disabled = false;
      }
    }).catch(function () { hostMsg('Network error.', false); spinBtn.disabled = false; });
  });

  var clearBtn = document.getElementById('gwClearBtn');
  if (clearBtn) clearBtn.addEventListener('click', function () {
    saveKey();
    var key = keyInput.value.trim();
    if (!key) { hostMsg('Enter the dashboard key first.', false); return; }
    if (!confirm('Reset the wheel to live mode? This clears the current draw for everyone.')) return;
    api(API + '/clear', { method: 'POST', key: key, body: {} }).then(function (r) {
      if (r.ok) { hostMsg('Wheel reset to live.'); document.getElementById('gwCoupon').classList.remove('show'); if (spinBtn) spinBtn.disabled = false; poll(); }
      else hostMsg('Reset failed.', false);
    });
  });

  var grantBtn = document.getElementById('gwGrantBtn');
  if (grantBtn) grantBtn.addEventListener('click', function () {
    saveKey();
    var key = keyInput.value.trim();
    if (!key) { hostMsg('Enter the dashboard key first.', false); return; }
    var email = document.getElementById('gwGrantEmail').value.trim();
    var n = parseInt(document.getElementById('gwGrantN').value, 10) || 0;
    var reason = document.getElementById('gwGrantReason').value.trim();
    if (!email || !n) { hostMsg('Enter an email and a number of entries.', false); return; }
    api(API + '/grant', { method: 'POST', key: key, body: { email: email, entries: n, reason: reason } }).then(function (r) {
      if (r.ok && r.data.ok) { hostMsg('Granted ' + r.data.added + ' entr' + (r.data.added === 1 ? 'y' : 'ies') + '.'); document.getElementById('gwGrantEmail').value = ''; poll(); }
      else hostMsg((r.data && r.data.message) || 'Grant failed.', false);
    });
  });

  /* ---- show all participants toggle ------------------------------------ */
  var showAllBtn = document.getElementById('gwShowAll');
  if (showAllBtn) showAllBtn.addEventListener('click', function () {
    var ul = document.getElementById('gwBoard');
    var now = ul.classList.toggle('expanded');
    var named = (state.board && state.board.entrants || []).filter(function (e) { return e.named; }).length;
    showAllBtn.textContent = now ? 'Show less' : ('Show all ' + named + ' participants');
  });

  /* ---- go -------------------------------------------------------------- */
  requestAnimationFrame(frame);
  poll();
  tickCountdown();
  setInterval(tickCountdown, 1000);
})();
