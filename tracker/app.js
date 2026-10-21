/* ===========================================================================
   app.js — the shell, the route table and the boot sequence.
   ---------------------------------------------------------------------------
   Everything else in /tracker draws a screen. This file decides which screen, puts
   the furniture around it, and starts the whole thing.

   THREE DECISIONS WORTH KNOWING ABOUT BEFORE READING THE CODE.

   1. THE NAVIGATION IS BUILT ONCE AND UPDATED IN PLACE.
      The obvious implementation rebuilds the rail on every route change. It is
      also wrong: the element a keyboard user just activated gets destroyed
      underneath them and focus falls back to the top of the document, so every
      navigation costs a tab-from-the-start. So the links are constructed once
      and renderNav() only sets aria-current, the unread count and the name. The
      nav is torn down and rebuilt in exactly one case, when a role change makes
      the staff group appear or disappear.

   2. FOCUS MOVES TO <main> ON A ROUTE CHANGE, AND ONLY ON A ROUTE CHANGE.
      A single-page app that swaps its content without moving focus is silent
      and positionless to a screen reader. But some views call shell.mount()
      again in response to something the user did on the page, and stealing
      focus from a form mid-edit is worse than not announcing. So the shell
      tracks the last path it focused for and only moves focus when the path
      actually changed. <main> carries an aria-label set to the current screen
      title, so the focus event itself is the announcement; there is no second
      live-region message saying the same words a beat later.

   3. THE SHELL REBUILDS ITSELF IF SOMEONE ELSE OWNED THE PAGE.
      The auth and onboarding screens deliberately replace the whole of #root:
      a half-built account inside a navigation frame invites someone to wander
      into an empty tracker. Which means by the time an app route runs, the
      chrome may not exist. ensureChrome() checks rather than assumes.

   No inline script anywhere: /tracker is served under script-src 'self'. No
   innerHTML anywhere: see the note at the top of core.js.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, ui = NOVA.ui, api = NOVA.api;
  const session = NOVA.session, router = NOVA.router, fmt = NOVA.fmt;

  /* =======================================================================
     The navigation model.
     Order here is the order on screen. `match` is the path prefix that counts
     as "you are on this section", which is why /cycles/new lights up Cycles
     rather than nothing.
     ======================================================================= */

  const NAV = [
    {
      group: 'Track',
      items: [
        { href: '#/today', path: '/today', label: 'Today', icon: 'today' },
        { href: '#/cycles', path: '/cycles', label: 'Cycles', icon: 'cycles' },
        { href: '#/calendar', path: '/calendar', label: 'Calendar', icon: 'calendar' },
        { href: '#/vials', path: '/vials', label: 'Vials', icon: 'vial' }
      ]
    },
    {
      group: 'Progress',
      items: [
        { href: '#/progress', path: '/progress', label: 'Progress', icon: 'progress' },
        { href: '#/timeline', path: '/timeline', label: 'Timeline', icon: 'timeline' },
        { href: '#/checkin', path: '/checkin', label: 'Weekly check-in', icon: 'checkin' },
        { href: '#/measurements', path: '/measurements', label: 'Measurements', icon: 'measurements' },
        { href: '#/achievements', path: '/achievements', label: 'Achievements', icon: 'achievements' }
      ]
    },
    {
      group: 'Learn',
      items: [
        { href: '#/library', path: '/library', label: 'Peptide library', icon: 'library' },
        { href: '#/calculator', path: '/calculator', label: 'Calculator', icon: 'calculator' },
        { href: '#/research', path: '/research', label: 'Research', icon: 'research' },
        { href: '#/saved', path: '/saved', label: 'Saved', icon: 'saved' },
        { href: '#/nova', path: '/nova', label: 'Ask Nova', icon: 'nova' }
      ]
    },
    {
      group: 'Account',
      items: [
        { href: '#/notifications', path: '/notifications', label: 'Notifications', icon: 'notifications' },
        { href: '#/reorder', path: '/reorder', label: 'Reorder', icon: 'reorder' },
        { href: '#/settings', path: '/settings', label: 'Settings', icon: 'settings' }
      ]
    },
    // Only rendered for staff. The router refuses these routes to everyone else
    // as well, so a hidden link is not the access control, it is the tidiness.
    {
      group: 'Staff',
      admin: true,
      items: [
        { href: '#/admin', path: '/admin', label: 'Admin', icon: 'admin' }
      ]
    }
  ];

  // Five on the bottom bar, because a sixth turns a tap target into a dartboard
  // at 375px. Everything else is one level in from these five, or from the two
  // icons in the top bar.
  const TABS = [
    { href: '#/today', path: '/today', label: 'Today', icon: 'today' },
    { href: '#/cycles', path: '/cycles', label: 'Cycles', icon: 'cycles' },
    { href: '#/progress', path: '/progress', label: 'Progress', icon: 'progress' },
    { href: '#/library', path: '/library', label: 'Library', icon: 'library' },
    { href: '#/nova', path: '/nova', label: 'Ask Nova', icon: 'nova' }
  ];

  /* =======================================================================
     Chrome
     ======================================================================= */

  let chrome = null;          // { app, main, rail, tabbar, badge, name, links }
  let navIsAdmin = null;      // what the built nav assumed about the role
  let focusedForPath = null;  // the path focus was last moved for
  let pendingTitle = '';      // set by head(), consumed by mount()
  let firstRender = true;     // the very first screen must not grab focus

  function navLink(item, kind) {
    // Two shapes, one model. The rail is a row of icon-then-label; the tab bar
    // stacks them. Both are plain anchors so middle-click, long-press and the
    // browser's own focus order all keep working.
    const a = h('a', { href: item.href, style: { 'text-decoration': 'none' } },
      ui.icon(item.icon),
      h('span', { text: item.label })
    );
    a.dataset.path = item.path;
    if (kind === 'tab') a.dataset.tab = '1';
    return a;
  }

  function buildNav() {
    const rail = h('nav.rail', { 'aria-label': 'Sections' });
    const tabbar = h('nav.tabbar', { 'aria-label': 'Primary' });
    const links = [];

    NAV.forEach(function (group) {
      if (group.admin && !session.isAdmin()) return;
      rail.appendChild(h('div.rail-group', { text: group.group }));
      group.items.forEach(function (item) {
        const a = navLink(item, 'rail');
        links.push(a);
        rail.appendChild(a);
      });
    });

    TABS.forEach(function (item) {
      const a = navLink(item, 'tab');
      links.push(a);
      tabbar.appendChild(a);
    });

    navIsAdmin = session.isAdmin();
    return { rail: rail, tabbar: tabbar, links: links };
  }

  function buildChrome() {
    const nav = buildNav();

    const badge = h('span.dot', { hidden: true, 'aria-hidden': 'true' });
    const bell = h('a.icon-btn', {
      href: '#/notifications', 'aria-label': 'Notifications',
      style: { 'text-decoration': 'none' }
    }, ui.icon('notifications'), badge);

    const name = h('span.sr-only');

    const topbar = h('header.topbar', {},
      h('a.brand', { href: '#/today' }, 'Nova', h('span', { text: 'Peptides' }),
        h('span.sr-only', { text: ' tracker home' })),
      h('span.spacer'),
      name,
      bell,
      h('a.icon-btn', {
        href: '#/settings', 'aria-label': 'Settings',
        style: { 'text-decoration': 'none' }
      }, ui.icon('settings'))
    );

    // tabindex="-1" so the skip link and the route-change focus move can land
    // here. Without it neither works: you cannot focus a <main> by default.
    const main = h('main.main', { id: 'main', tabindex: '-1' });

    const app = h('div.app', {},
      topbar,
      h('div.shell', {}, nav.rail, main),
      nav.tabbar
    );

    return {
      app: app, main: main, rail: nav.rail, tabbar: nav.tabbar,
      badge: badge, name: name, links: nav.links
    };
  }

  // The chrome is present unless an auth or onboarding screen took the page
  // over. Checking is cheap; assuming is a blank screen.
  function ensureChrome() {
    const root = document.getElementById('root');
    if (chrome && chrome.app.parentNode === root) {
      if (navIsAdmin !== session.isAdmin()) rebuildNav();
      return chrome;
    }
    chrome = buildChrome();
    NOVA.clear(root).appendChild(chrome.app);
    focusedForPath = null;   // the shell is new, so the next mount should focus
    renderNav();
    return chrome;
  }

  function rebuildNav() {
    const nav = buildNav();
    chrome.rail.parentNode.replaceChild(nav.rail, chrome.rail);
    chrome.tabbar.parentNode.replaceChild(nav.tabbar, chrome.tabbar);
    chrome.rail = nav.rail;
    chrome.tabbar = nav.tabbar;
    chrome.links = nav.links;
  }

  function isCurrent(path, here) {
    return here === path || here.indexOf(path + '/') === 0;
  }

  // Called on every mount, and by any view that changes something the nav shows
  // (the display name, the unread count, the role).
  function renderNav() {
    if (!chrome || !chrome.app.parentNode) return;
    if (navIsAdmin !== session.isAdmin()) rebuildNav();

    const here = router.current().path;

    // The rail and the tab bar both contain a link to /today, and only one of
    // them is visible at a time, so marking both aria-current is correct rather
    // than a duplicate: they are two views of one location.
    chrome.links.forEach(function (a) {
      if (isCurrent(a.dataset.path, here)) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });

    const unread = Number(session.notifications) || 0;
    if (unread > 0) {
      chrome.badge.textContent = unread > 9 ? '9+' : String(unread);
      chrome.badge.hidden = false;
      // The count belongs in the link's own name, not only in a coloured dot.
      // A dot is invisible to a screen reader and to anyone in forced colours.
      chrome.badge.parentNode.setAttribute('aria-label',
        'Notifications, ' + fmt.plural(unread, 'unread item') );
    } else {
      chrome.badge.hidden = true;
      chrome.badge.textContent = '';
      chrome.badge.parentNode.setAttribute('aria-label', 'Notifications');
    }

    const who = session.user && (session.user.displayName || session.user.email);
    chrome.name.textContent = who ? 'Signed in as ' + who : '';
  }

  /* =======================================================================
     The three things a view calls: busy(), head(), mount().
     ======================================================================= */

  // Shown while a view is awaiting its data. It is a shape, not a spinner: the
  // page does not jump when the real content lands in its place.
  function busy() {
    const c = ensureChrome();
    renderNav();
    const main = NOVA.clear(c.main);
    main.setAttribute('aria-busy', 'true');
    main.appendChild(h('div.view-head', {},
      h('div.skel.skel-line', { style: { width: '120px', height: '10px' } }),
      h('div.skel.skel-line', { style: { width: '55%', height: '26px', 'margin-top': '10px' } })
    ));
    main.appendChild(ui.skeleton(3));
    main.appendChild(ui.skeleton(2));
  }

  // head({ eyebrow, title, lede, back, actions }) -> a node the view passes to
  // mount(). It also records the title, which mount() uses for the document
  // title and the accessible name of <main>.
  function head(opts) {
    const o = opts || {};
    pendingTitle = o.title || '';

    const titleBlock = h('div', { style: { 'min-width': '0' } },
      o.eyebrow ? h('span.eyebrow', { text: o.eyebrow }) : null,
      h('h1', { text: o.title || '' })
    );

    const row = h('div', {
      style: {
        display: 'flex', 'align-items': 'flex-start',
        'justify-content': 'space-between', gap: '12px', 'flex-wrap': 'wrap'
      }
    }, titleBlock, o.actions ? h('div', { style: { 'flex': 'none' } }, o.actions) : null);

    return h('header.view-head', {},
      // A real link, not history.back(). Someone who landed here from a
      // notification or a pasted URL has no history to go back to, and a Back
      // button that does nothing is worse than a link that says where it goes.
      o.back ? h('a.btn.ghost.small', {
        href: o.back, style: { 'margin-bottom': '10px' }
      }, '‹ Back') : null,
      row,
      o.lede ? h('p.lede', { text: o.lede }) : null
    );
  }

  function mount() {
    const c = ensureChrome();
    const main = NOVA.clear(c.main);
    main.removeAttribute('aria-busy');
    for (let i = 0; i < arguments.length; i++) NOVA.append(main, arguments[i]);

    renderNav();

    const title = pendingTitle || 'Tracker';
    document.title = title + ' · NovaPeptides tracker';
    main.setAttribute('aria-label', title);

    // Only on a real route change. A view that re-mounts itself after an action
    // on the page keeps the user's focus where they put it.
    //
    // And never on the first screen of the session. Focus starts at the top of
    // the document for a reason: that is where the skip link is. Moving it into
    // <main> before the user has pressed anything would put the skip link
    // behind a fistful of shift-tabs on the one load where it is most useful.
    const here = router.current().path;
    if (firstRender) {
      firstRender = false;
      focusedForPath = here;
    } else if (here !== focusedForPath) {
      focusedForPath = here;
      main.focus({ preventScroll: true });
    }
    pendingTitle = '';
  }

  /* =======================================================================
     The two failure screens the router calls into.
     ======================================================================= */

  // A failure screen for someone with no session. It deliberately does not build
  // the app chrome: a signed-out visitor who mistypes a hash should not be shown
  // a navigation rail full of screens that will bounce them to a login form.
  function standalone(heading, body) {
    chrome = null;
    firstRender = true;
    document.title = heading + ' · NovaPeptides tracker';
    NOVA.clear(document.getElementById('root')).appendChild(
      h('div.auth-wrap', {}, h('div.auth-card', {},
        h('div.auth-brand', {},
          h('div.logo', {}, 'Nova', h('span', { text: 'Peptides' })),
          // An h1, matching brand() in views-auth.js. These screens are reached by
          // error (a bad hash, a failed boot), which is exactly when someone needs to
          // be told where they have landed rather than left on a page with no heading.
          h('h1', { text: heading })
        ),
        body,
        h('p.auth-alt', {},
          h('a', { href: '#/signin', text: 'Sign in' }),
          ' · ',
          h('a', { href: '/', text: 'Back to the site' })
        )
      ))
    );
    NOVA.announce(heading);
  }

  function renderNotFound(path) {
    if (!session.user) {
      return standalone('That screen does not exist',
        h('p.small.muted', { text: 'There is no screen at ' + String(path || '') + '.' }));
    }
    ensureChrome();
    pendingTitle = 'Not found';
    mount(
      head({ eyebrow: 'Nothing here', title: 'That screen does not exist' }),
      h('div.card', {},
        h('p', { text: 'There is no screen at ' + String(path || '') + '. It may have been a link from an older version of the app, or a typed address that went slightly wrong.' }),
        // Staff routes answer 404 rather than 403 to a member. Saying "you are
        // not allowed here" would confirm the screen exists, which is a small
        // leak but a free one to avoid.
        h('div.btn-row', { style: { 'margin-top': '16px' } },
          h('a.btn.primary', { href: '#/today', text: 'Go to Today' }),
          h('a.btn.secondary', { href: '#/settings', text: 'Settings' })
        )
      )
    );
  }

  function renderError(e) {
    const offline = e && e.status === 0;
    const server = e && e.status >= 500;
    pendingTitle = offline ? 'No connection' : 'Something went wrong';

    const detail = offline
      ? 'The app could not reach the server. Nothing you have already saved is affected; this screen just could not load. Check your connection and try again.'
      : server
        ? 'The server had a problem answering that. Nothing was changed by the failed request. Trying again is safe.'
        : (e && e.message) || 'The screen failed to load.';

    if (!session.user) {
      return standalone(pendingTitle, h('div.notice.' + (offline ? 'warn' : 'err'), { text: detail }));
    }

    ensureChrome();
    mount(
      head({ eyebrow: offline ? 'Offline' : 'Error', title: pendingTitle }),
      h('div.card', {},
        h('div.notice.' + (offline ? 'warn' : 'err'), { text: detail }),
        e && e.status && !offline
          ? h('p.small.muted', { style: { 'margin-top': '10px' }, text: 'Reference: ' + e.status + ' ' + (e.code || 'error') })
          : null,
        h('div.btn-row', { style: { 'margin-top': '16px' } },
          h('button.btn.primary', {
            type: 'button', text: 'Try again',
            on: { click: function () { router.render(); } }
          }),
          h('a.btn.secondary', { href: '#/today', text: 'Go to Today' })
        )
      )
    );
  }

  NOVA.shell = {
    busy: busy,
    head: head,
    mount: mount,
    renderNav: renderNav,
    renderNotFound: renderNotFound,
    renderError: renderError
  };

  /* =======================================================================
     Routes.

     Registration order matters in one place: /cycles/new has to be declared
     before /cycles/:id, or "new" gets read as an id and the detail screen goes
     looking for a cycle that does not exist. Same reason /nova/threads comes
     before nothing else claims it.

     Every route declares its own gate. core.js defaults an undeclared route to
     requiring a session, because the failure mode of the other default is
     leaking a screen.
     ======================================================================= */

  const V = NOVA.views;

  function routes() {
    const pub = { public: true };
    const preOnboard = { allowPreOnboard: true };
    const staff = { admin: true };

    // Public: no session required.
    router.register('/signin', V.signIn, pub);
    router.register('/signup', V.signUp, pub);
    router.register('/forgot', V.forgot, pub);
    router.register('/reset', V.reset, pub);

    // Signed in, but before onboarding has been completed.
    router.register('/welcome', V.welcome, preOnboard);

    // Tracking.
    router.register('/today', V.today);
    router.register('/cycles', V.cycles);
    router.register('/cycles/new', V.newCycle);
    router.register('/cycles/:id', V.cycleDetail);
    router.register('/calendar', V.calendar);
    router.register('/vials', V.vials);

    // Library and the calculator.
    router.register('/library', V.library);
    router.register('/library/:key', V.product);
    router.register('/calculator', V.calculator);

    // Research and the assistant.
    router.register('/research', V.research);
    router.register('/saved', V.saved);
    router.register('/nova', V.nova);
    router.register('/nova/threads', V.threads);

    // Progress.
    router.register('/progress', V.progress);
    router.register('/timeline', V.timeline);
    router.register('/checkin', V.checkin);
    router.register('/measurements', V.measurements);
    router.register('/achievements', V.achievements);

    // Account.
    router.register('/settings', V.settings);
    router.register('/settings/profile', V.profile);
    router.register('/settings/health', V.health);
    router.register('/settings/security', V.security);
    router.register('/settings/reminders', V.reminders);
    router.register('/settings/privacy', V.privacy);
    router.register('/notifications', V.notifications);
    router.register('/reorder', V.reorder);

    // Staff. The admin flag is checked by the router as well as hidden from the
    // nav, and the API refuses these endpoints independently of both.
    router.register('/admin', V.admin, staff);
    router.register('/admin/users', V.adminUsers, staff);
    router.register('/admin/users/:id', V.adminUser, staff);
    router.register('/admin/audit', V.adminAudit, staff);
    router.register('/admin/conflicts', V.adminConflicts, staff);
    // Full admin at the API, like the audit trail and the system screen. Registered
    // under the same staff gate as the rest and hidden from the support role on the
    // landing screen, because a route gate that disagrees with its endpoint is a second
    // rule to keep in step with the first.
    router.register('/admin/checkins', V.adminCohort, staff);
    router.register('/admin/system', V.adminSystem, staff);
  }

  /* =======================================================================
     Boot
     ======================================================================= */

  function landing() {
    if (!session.user) return '/signin';
    if (!session.onboarded) return '/welcome';
    return '/today';
  }

  // The unread count is a nav decoration, not a screen. It is fetched after the
  // first render rather than blocking it, and a failure is silent: a missing
  // badge is not worth an error message.
  function loadUnread() {
    if (!session.user) return;
    api.get('/api/notifications').then(function (d) {
      session.notifications = Number(d && d.unread) || 0;
      renderNav();
    }).catch(function () { /* the badge stays hidden */ });
  }

  // The one screen that cannot use the shell, because it is what happens when
  // the shell could not be started.
  function bootFailure(e) {
    const offline = e && e.status === 0;
    NOVA.clear(document.getElementById('root')).appendChild(
      h('div.auth-wrap', {}, h('div.auth-card', {},
        h('div.auth-brand', {},
          h('div.logo', {}, 'Nova', h('span', { text: 'Peptides' })),
          h('p', { text: offline ? 'Could not reach the server' : 'The tracker did not start' })
        ),
        h('div.notice.' + (offline ? 'warn' : 'err'), {
          text: offline
            ? 'Your device could not reach the server, so the tracker could not check whether you are signed in. Nothing that is already saved is affected.'
            : ((e && e.message) || 'Something went wrong while starting the app.')
        }),
        h('div.btn-row', { style: { 'margin-top': '16px' } },
          h('button.btn.primary', {
            type: 'button', text: 'Try again',
            on: { click: function () { location.reload(); } }
          }),
          h('a.btn.secondary', { href: '/', text: 'Back to the site' })
        )
      ))
    );
  }

  // The skip link cannot be left to the browser. Following href="#main" writes "#main"
  // into location.hash, the router reads that as a request for the path "main", nothing
  // matches, and the user is dropped on a not-found screen: the control meant to get a
  // keyboard user to the content is the one that throws them out of it. Intercepting the
  // click and moving focus directly does the job the link advertises and leaves the hash
  // holding the route the user is actually on.
  //
  // #main only exists once the chrome is built. On an auth screen there is no <main>, so
  // this falls back to the first heading, which is the equivalent landing point there.
  function wireSkipLink() {
    const link = document.getElementById('skip-link');
    if (!link) return;
    link.addEventListener('click', function (e) {
      e.preventDefault();
      const target = document.getElementById('main') ||
        document.querySelector('#root h1, #root h2');
      if (!target) return;
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus();
      target.scrollIntoView({ block: 'start' });
    });
  }

  async function boot() {
    routes();
    wireSkipLink();

    try {
      await session.refresh();
    } catch (e) {
      // /api/me is allowed to answer 401; anything else here means the app
      // cannot establish whether there is a session, and guessing "signed out"
      // would drop someone on a login screen for a network blip.
      return bootFailure(e);
    }

    const start = router.current().path;
    if (!start || start === '/') {
      // replace, not push: the empty hash should not sit in the back stack
      // waiting to bounce someone straight back out of the app.
      router.go(landing(), true);
    } else {
      await router.render();
    }

    loadUnread();
  }

  boot();

})(window.NOVA);
