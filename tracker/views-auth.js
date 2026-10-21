/* ===========================================================================
   views-auth.js — sign in, sign up, password reset, and onboarding.
   ---------------------------------------------------------------------------
   These are the only screens that render outside the app shell. They get the
   whole viewport because a half-built account inside a navigation frame invites
   someone to wander off into a tracker with nothing in it.

   ONBOARDING IS ONE QUESTION PER SCREEN. Not a form with eight fields. The
   difference matters here: the questions are about health intent, and a wall of
   them reads like an intake form, which is a thing this app is deliberately not.
   Every question can be skipped, and skipping costs nothing.
   =========================================================================== */
'use strict';

(function (NOVA) {
  const h = NOVA.h, api = NOVA.api, ui = NOVA.ui, fmt = NOVA.fmt;

  function mount(node) {
    const root = document.getElementById('root');
    NOVA.clear(root).appendChild(node);
  }

  // The subtitle is the h1, not a paragraph. It is the only text on these screens that
  // says which one you are on, and without a heading element a screen reader user
  // landing here has nothing to jump to and no announced page title: the wordmark above
  // it is decorative and reads the same on all six auth screens. The size stays as it
  // was; this changes what the element means, not how it looks.
  function brand(sub) {
    return h('div.auth-brand', {},
      h('div.logo', {}, 'Nova', h('span', { text: 'Peptides' })),
      h('h1', { text: sub })
    );
  }

  // Password rules are stated up front rather than after a rejection. A rule you
  // only learn by failing is a rule the interface kept from you. The sentence is in
  // core so this screen and Settings cannot drift into stating different rules, which
  // is exactly what they had done.
  const PASSWORD_HINT = ui.passwordHint;

  /* Revealing a notice, and saying it out loud.

     Every one of these blocks is built hidden and then filled and revealed, which looks
     like a live region and is not one. A screen reader reports a live region that CHANGES
     while it is in the accessibility tree, and a hidden element is not in the tree at all:
     the text arrives first and the element becomes visible second, so nothing is ever
     observed changing. These elements carried role="alert" and it did not save them, which
     is why it is gone rather than kept alongside this. Leaving both would risk the same
     sentence being read twice on the browsers where the role does fire, and the tracker
     already learned that lesson with toasts.

     NOVA.announce() is the channel that is tested to work. It blanks the region before
     writing, so the same message twice running is still read twice, which is exactly the
     case that matters here: somebody getting their password wrong twice needs to be told
     twice. Focus is deliberately not moved. Each caller already puts the cursor where the
     user has to type next, and pulling it onto the message instead would mean a second
     journey back to the field. */
  function showNotice(box, message) {
    box.textContent = message;
    box.hidden = false;
    NOVA.announce(message);
  }

  /* Shown on both credential screens while the deployment is still on the development
     file driver, and on neither once a real database is attached.

     The reason it exists: the signup screen already promises, in the notice above the
     first field, that what you type is treated as sensitive health information you can
     export or delete whenever you like. On the file driver that promise is not quite
     true, because a restart can take the lot with it before you get the chance. Leaving
     the promise on screen unqualified would be the app telling a comfortable lie about
     its own durability, which is the one thing a health log cannot afford.

     It says nothing about which driver, which host or which version, because none of
     that is the user's problem and all of it is an attacker's convenience. It says the
     one thing that changes what a reasonable person would do: do not put anything here
     you would mind losing. It disappears by itself when DATABASE_URL is set, so nobody
     has to remember to take it down. */
  function previewNotice() {
    if (!(NOVA.session.capabilities || {}).temporaryStorage) return null;
    return h('div.notice.warn', {},
      h('strong', { text: 'Preview build. ' }),
      'Accounts and anything logged here are held temporarily and can be cleared when the server restarts. Have a look around, but do not put anything in it you would mind losing.'
    );
  }

  /* ------------------------------------------------------------- sign in */

  function signInView(ctx) {
    const next = ctx.query.next || '/today';
    const email = ui.field('Email', h('input', { type: 'email', autocomplete: 'username', required: true, inputmode: 'email' }));
    const pass = ui.field('Password', h('input', { type: 'password', autocomplete: 'current-password', required: true }));
    const problem = h('div.notice.err', { hidden: true });

    const form = h('form', { novalidate: true },
      problem, previewNotice(), email.wrap, pass.wrap,
      h('button.btn.primary.block', { type: 'submit', text: 'Sign in' }),
      h('p.auth-alt', {},
        h('a', { href: '#/forgot', text: 'Forgotten your password?' })
      )
    );

    let busy = false;
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      problem.hidden = true;
      email.setError(null); pass.setError(null);

      const submit = form.querySelector('button[type="submit"]');
      busy = true; ui.setBusy(submit, true, 'Signing in');
      try {
        const out = await api.post('/api/auth/login', {
          email: email.input.value.trim(),
          password: pass.input.value
        });
        NOVA.session.user = out.user;
        NOVA.session.onboarded = !!out.onboarded;
        await NOVA.session.refresh();
        /* Signing in is how a scheduled deletion is cancelled, so when that is what just
           happened it has to be said. Someone who asked for their account to be destroyed
           and then changed their mind should not have to guess whether it worked. */
        if (out.deletionCancelled) {
          NOVA.toast('Welcome back. The deletion of your account has been cancelled and nothing was removed.', 'ok');
        } else {
          NOVA.toast('Signed in.', 'ok');
        }
        NOVA.router.go(NOVA.session.onboarded ? next : '/welcome', true);
      } catch (err) {
        showNotice(problem, err.message);
        if (err.field === 'email') email.setError(err.message);
        if (err.status === 401) pass.input.value = '';
        pass.input.focus();
      } finally {
        busy = false; ui.setBusy(submit, false, 'Sign in');
      }
    });

    mount(h('div.auth-wrap', {},
      h('div.auth-card', {},
        brand('Your private research log'),
        form
      ),
      h('p.auth-alt', {},
        'No account yet? ', h('a', { href: '#/signup', text: 'Create one' }),
        ' · ', h('a', { href: '/', text: 'Back to the site' })
      )
    ));
    NOVA.announce('Sign in');
  }

  /* ------------------------------------------------------------- sign up */

  function signUpView() {
    const name = ui.field('What should we call you?', h('input', { type: 'text', autocomplete: 'nickname', maxlength: '60' }), 'Optional. Only you ever see it.');
    const email = ui.field('Email', h('input', { type: 'email', autocomplete: 'username', required: true, inputmode: 'email' }));
    const pass = ui.field('Password', h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: '10' }), PASSWORD_HINT);
    const problem = h('div.notice.err', { hidden: true });

    const termsBox = h('input', { type: 'checkbox', required: true });
    const terms = h('label.switch', {},
      termsBox, h('span.track', { 'aria-hidden': 'true' }),
      h('span.small', {},
        'I am 18 or over, and I accept the ',
        h('a', { href: '/privacy.html', target: '_blank', rel: 'noopener', text: 'privacy policy' }),
        ' and ',
        h('a', { href: '/research-use-only.html', target: '_blank', rel: 'noopener', text: 'research-use terms' }),
        '.'
      )
    );

    const form = h('form', { novalidate: true },
      problem,
      /* Above the "what this account will hold" notice on purpose. That one promises the
         data is kept and can be exported or deleted on demand; this one qualifies how
         long "kept" currently means. A qualification that arrives after the promise has
         already been read is a footnote, and nobody changes their mind at a footnote. */
      previewNotice(),
      // Said before the first field, not buried under the button. Someone should
      // know what they are handing over before they start typing it.
      h('div.notice.info', {},
        h('strong', { text: 'What this account will hold. ' }),
        'Doses, dates, vials and anything you write in a note. That is health information, and it is treated as sensitive. It is never sold, never used for advertising, and you can export or delete all of it from Settings at any time.'
      ),
      name.wrap, email.wrap, pass.wrap,
      h('div.field', {}, terms),
      h('button.btn.primary.block', { type: 'submit', text: 'Create account' })
    );

    let busy = false;
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      problem.hidden = true;
      [name, email, pass].forEach(function (f) { f.setError(null); });

      if (!termsBox.checked) {
        showNotice(problem, 'You need to accept the terms and privacy policy to create an account.');
        termsBox.focus();
        return;
      }
      if (pass.input.value.length < 10) {
        // Names the rule that was broken, not all of them. The standing hint is still
        // under the field; repeating it as the error says "read that again" rather
        // than "here is what went wrong".
        pass.setError('That is too short. Passwords need at least 10 characters.');
        pass.input.focus();
        return;
      }

      const submit = form.querySelector('button[type="submit"]');
      busy = true; ui.setBusy(submit, true, 'Creating');
      try {
        const out = await api.post('/api/auth/signup', {
          email: email.input.value.trim(),
          password: pass.input.value,
          displayName: name.input.value.trim() || null,
          acceptedTerms: true,
          timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'Australia/Brisbane'
        });

        // A successful signup always comes back holding a session. Anything else is
        // an error and arrives through the catch below.
        NOVA.session.user = out.user;
        NOVA.session.onboarded = false;
        NOVA.router.go('/welcome', true);
      } catch (err) {
        /* An address that already has an account is a dead end unless the way out is
           on screen. Telling someone "that email is taken" and leaving them on a form
           they cannot submit is how a returning user gives up, so put the two working
           doors right next to the message. */
        if (err.code === 'email_in_use') {
          NOVA.clear(problem);
          problem.hidden = false;
          problem.appendChild(h('span', { text: err.message + ' ' }));
          problem.appendChild(h('a', { href: '#/signin', text: 'Sign in' }));
          problem.appendChild(h('span', { text: ' or ' }));
          problem.appendChild(h('a', { href: '#/forgot', text: 'reset your password' }));
          problem.appendChild(h('span', { text: '.' }));
          /* Announced by hand rather than through showNotice(), because this is the one
             notice on these screens that is not plain text: it carries the two ways out as
             links, and showNotice() sets textContent. The spoken version names both, since
             a live region reads the words and not the fact that two of them are links. */
          NOVA.announce(err.message + ' Sign in, or reset your password.');
          email.setError('This email already has an account.');
          email.input.focus();
          return;
        }
        showNotice(problem, err.message);
        if (err.field === 'password') pass.setError(err.message);
        else if (err.field === 'email') email.setError(err.message);
      } finally {
        busy = false; ui.setBusy(submit, false, 'Create account');
      }
    });

    mount(h('div.auth-wrap', {},
      h('div.auth-card', {}, brand('Set up your tracker'), form),
      h('p.auth-alt', {}, 'Already have an account? ', h('a', { href: '#/signin', text: 'Sign in' }))
    ));
    NOVA.announce('Create account');
  }

  /* ------------------------------------------------------ password reset */

  function forgotView() {
    const email = ui.field('Email', h('input', { type: 'email', autocomplete: 'username', required: true, inputmode: 'email' }));
    const out = h('div.notice.ok', { hidden: true });
    const devLink = h('p.small', { hidden: true });

    /* Nothing on this deployment sends email. See mailConfigured() in api/routes/auth.js.

       This screen used to say "we will send a reset link", take the address, and answer
       "a reset link is on its way". All of it untrue, and untrue to the one person least
       able to check: somebody already locked out, who would then sit and wait on a
       message that was never going to arrive instead of asking for help. Told up front,
       because finding out after submitting is finding out too late to matter.

       The form still works and the request is still recorded. What changes is that the
       page says what will actually happen next. */
    /* Defaults to the cautious reading. If the capability did not arrive for any reason,
       claiming a link is coming is the one answer that leaves the user stranded, so an
       unknown is treated the same as a no. */
    const canEmail = (NOVA.session.capabilities || {}).passwordResetByEmail === true;
    /* The other half of the same question, and it has to be asked separately, because
       "email is off" and "an administrator can still do it by hand" are two different
       facts and this screen used to infer the second from the first. On a deployment with
       neither, the banner promised a reset an administrator could complete and the server
       then answered that nobody could. Same reading as canEmail above: an unknown is
       treated as a no, because the encouraging answer is the one that strands people. */
    const byOperator = (NOVA.session.capabilities || {}).passwordResetByOperator === true;

    /* Somebody who cannot sign in cannot be sent anywhere inside the app, so the way out
       has to be a destination that works while signed out. This is the same community
       group already linked from every page of the public site, so it is a door Nova
       already answers rather than a new promise made on this screen. */
    const COMMUNITY_URL = 'https://chat.whatsapp.com/LoozEf7ZXVABi0ewFsNpep?mode=gi_t';
    const communityLink = h('a', {
      href: COMMUNITY_URL, target: '_blank', rel: 'noopener',
      text: 'ask in the Nova community group'
    });

    const banner = canEmail
      ? h('p.small.muted', { text: 'Enter your email and we will send a reset link. For your privacy the answer is the same whether or not the address has an account.' })
      : byOperator
        ? h('div.notice.warn', { text: 'Email delivery is not set up on this tracker yet, so a reset link cannot be sent to you. You can still record the request below and an administrator can complete the reset. For your privacy the answer is the same whether or not the address has an account.' })
        : h('div.notice.warn',
            h('p', { text: 'Email delivery is not set up on this tracker yet, so a reset link cannot be sent to you, and nobody here can generate one for you either. Recording the request below does not get you back in on its own.' }),
            h('p', { text: 'To get your password reset by hand, ' }, communityLink, '.'));

    const form = h('form', { novalidate: true },
      banner,
      email.wrap, out, devLink,
      h('button.btn.primary.block', { type: 'submit', text: canEmail ? 'Send reset link' : 'Record a reset request' })
    );

    let sending = false;
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (sending) return;
      sending = true;
      const submit = form.querySelector('button[type="submit"]');
      ui.setBusy(submit, true, canEmail ? 'Sending' : 'Recording');
      try {
        const res = await api.post('/api/auth/forgot-password', { email: email.input.value.trim() });
        /* Set back to the success styling every time, not only the first time. A failed
           attempt used to turn this box red permanently, so a second attempt that worked
           was reported in the colour of an error. Somebody locked out, reading a red box
           that says the request has been recorded, has no way to tell which of the two
           things they are looking at. */
        out.className = 'notice ok';
        showNotice(out, res.message);
        // Email delivery is not configured on this deployment. In development
        // the server hands back the token so a reset can actually be completed;
        // showing it is more honest than a dead-end confirmation screen.
        if (res.devResetToken) {
          NOVA.clear(devLink);
          devLink.appendChild(document.createTextNode('Development only: '));
          devLink.appendChild(h('a', { href: '#/reset?token=' + encodeURIComponent(res.devResetToken), text: 'open the reset link' }));
          devLink.hidden = false;
        }
      } catch (err) {
        out.className = 'notice err';
        showNotice(out, err.message);
      } finally {
        sending = false;
        ui.setBusy(submit, false, canEmail ? 'Send reset link' : 'Record a reset request');
      }
    });

    mount(h('div.auth-wrap', {},
      h('div.auth-card', {}, brand('Reset your password'), form),
      h('p.auth-alt', {}, h('a', { href: '#/signin', text: 'Back to sign in' }))
    ));
  }

  function resetView(ctx) {
    const token = ctx.query.token || '';
    const pass = ui.field('New password', h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: '10' }), PASSWORD_HINT);
    const problem = h('div.notice.err', { hidden: true });

    if (!token) {
      mount(h('div.auth-wrap', {}, h('div.auth-card', {},
        brand('Reset your password'),
        h('div.notice.err', { text: 'That reset link is missing its token. Request a new one.' }),
        h('a.btn.primary.block', { href: '#/forgot', text: 'Request a new link' })
      )));
      return;
    }

    const form = h('form', { novalidate: true }, problem, pass.wrap,
      h('button.btn.primary.block', { type: 'submit', text: 'Set new password' }));

    let setting = false;
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (setting) return;
      setting = true;
      problem.hidden = true;
      const submit = form.querySelector('button[type="submit"]');
      ui.setBusy(submit, true, 'Saving');
      try {
        await api.post('/api/auth/reset-password', { token: token, newPassword: pass.input.value });
        NOVA.toast('Password updated. Sign in with the new one.', 'ok');
        NOVA.router.go('/signin', true);
      } catch (err) {
        showNotice(problem, err.message);
        pass.input.focus();
      } finally {
        setting = false;
        ui.setBusy(submit, false, 'Set new password');
      }
    });

    mount(h('div.auth-wrap', {},
      h('div.auth-card', {}, brand('Choose a new password'), form)
    ));
  }

  /* ---------------------------------------------------------- onboarding */

  // The fork. "I know what I'm tracking" goes straight to a cycle; "help me
  // explore" goes to the library first. Both land in the same app.
  const PATHS = [
    {
      key: 'known',
      title: 'I already know what I am tracking',
      detail: 'Go straight to setting up your first cycle with the vial and schedule you have.'
    },
    {
      key: 'explore',
      title: 'Help me explore first',
      detail: 'Start in the library. Read what the published research actually says, then set something up when you are ready.'
    }
  ];

  async function welcomeView() {
    // Questions come from the server so there is exactly one definition of them.
    // The onboarding endpoint validates against the same list, so a question the
    // UI invented would be silently dropped anyway.
    const profileData = await api.get('/api/profile');
    const questions = profileData.questions || [];

    const state = { step: 0, path: null, answers: {} };

    /* Steps run 0 (the path fork), 1..questions.length (the questions), then the finish
       screen at questions.length + 1. That is `screens` screens in all, and the last of
       them is reached at step `screens - 1`, so the bar has to be divided by the number
       of moves between screens and not by the number of screens.

       Dividing by the count is what it did, and on the final screen that printed 7 of 8:
       the bar stopped at 88% on a flow the user had actually finished. A progress bar
       that never fills reads as a step still outstanding or a request stuck halfway, and
       this is the one screen where the user is being asked to trust the app with health
       information. It should say the setup is done, because it is. */
    const lastStep = questions.length + 1;

    const host = h('div.onb');
    mount(host);

    /* The first paint must not grab focus, every later one must.

       Onboarding redraws into the same host, so advancing a step destroys the button that
       was just pressed and focus falls back to the top of the document. That is eight
       screens of tab-from-the-start on the one flow standing between a new account and
       the rest of the app. The shell already solved this for the nav (see app.js) and the
       same rule applies here: move focus when the screen changed under the user, leave it
       alone when the user has only just arrived and is already at the top.

       This is also why the announce() calls that used to sit at the end of the question
       and finish screens are gone. Focus landing on the heading reads the heading, so the
       live region was saying the same words a beat later — a screen reader user heard the
       question twice and still had to go looking for the answers. The fork keeps its
       announcement because it says something the heading does not. */
    let firstPaint = true;

    function render() {
      NOVA.clear(host);

      const pct = Math.round((state.step / lastStep) * 100);
      host.appendChild(h('div.onb-top', {},
        state.step > 0
          ? h('button.icon-btn', {
              type: 'button', 'aria-label': 'Back', text: '‹',
              style: { color: 'var(--body)' },
              on: { click: function () { state.step--; render(); } }
            })
          : h('span', { style: { width: 'var(--tap)' } }),
        /* The bar and the words that say the same thing, as one control.

           The bar on its own is a 4px fill. aria-valuenow made it correct for a screen
           reader and left it useless to everybody else: at low vision, or at a glance, or
           with colour off, "how much of this is left" was carried by a few pixels of
           green against grey. The two screens where a user is most likely to be weighing
           up whether to continue at all — the opening fork and the finish screen — had no
           number on them anywhere.

           Written into aria-labelledby rather than added alongside the existing
           aria-label, because a label plus a visible caption saying the same thing is
           read twice. One string, on screen, used as the bar's name.

           Steps are counted from one and out of the number of screens, so the first screen
           is "Step 1 of 8" and the last is "Step 8 of 8". state.step is a zero-based index
           of moves, which is the right thing to divide the FILL by and the wrong thing to
           show a person. */
        h('div.onb-progress-wrap', {},
          h('div.onb-progress', {
            role: 'progressbar', 'aria-valuenow': String(pct),
            'aria-valuemin': '0', 'aria-valuemax': '100',
            'aria-labelledby': 'onb-count'
          }, h('i', { style: { width: pct + '%' } })),
          h('span.onb-count.small.muted', {
            id: 'onb-count',
            text: 'Step ' + (state.step + 1) + ' of ' + (lastStep + 1)
          })),
        h('span', { style: { width: 'var(--tap)' } })
      ));

      const body = h('div.onb-body');
      const foot = h('div.onb-foot');
      host.appendChild(body);
      host.appendChild(foot);

      const q = questions[state.step - 1];
      if (state.step === 0) renderFork(body, foot);
      else if (q) renderQuestion(body, foot, q);
      else renderFinish(body, foot);

      /* The h1, not the first answer button. The heading is the question being asked;
         landing on an answer would skip past it and start the user halfway through a
         decision they have not heard yet. tabindex="-1" because a heading cannot be
         focused otherwise, and -1 keeps it out of the Tab order so the sequence a
         keyboard user walks is unchanged. */
      const heading = body.querySelector('h1');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        if (!firstPaint) heading.focus({ preventScroll: true });
      }
      firstPaint = false;
    }

    function renderFork(body, foot) {
      const first = NOVA.session.user && NOVA.session.user.displayName;
      NOVA.append(body, [
        h('span.eyebrow', { text: 'Welcome' }),
        h('h1', { text: first ? 'Hello ' + first : 'Welcome to your tracker' }),
        h('p.muted', { text: 'Two ways in. Neither is permanent and you can change your mind whenever you like.' }),
        h('div.choice-list', { style: { 'margin-top': '20px' } },
          PATHS.map(function (p) {
            return h('button.choice', {
              type: 'button', 'aria-pressed': state.path === p.key ? 'true' : 'false',
              on: { click: function () { state.path = p.key; state.step = 1; render(); } }
            }, h('span', {}, h('span.t', { text: p.title }), h('span.d', { text: p.detail })));
          })
        )
      ]);
      NOVA.announce('Welcome. Choose how to start.');
    }

    function renderQuestion(body, foot, q) {
      const multi = q.type === 'multi';

      /* A single-answer question advances on tap, which is the right trade when the tap
         IS the answer: one gesture, no confirm step, and the back arrow undoes it. A
         multi-answer question cannot do that, because the first tap is not the answer, it
         is the start of one. So it toggles in place and waits for Continue.

         Nothing here re-runs render(). render() moves focus to the heading, which is
         correct when the screen has changed underneath the user and wrong on every tap of
         a checkbox: it would throw a keyboard user back to the top of the question each
         time they picked another goal. The group repaints its own buttons and the count
         line below updates, so the DOM stays put. */
      const count = h('p.small.muted', { 'aria-live': 'polite', style: { 'margin-top': '12px' } });
      const advance = h('button.btn.ghost.block', {
        type: 'button',
        on: { click: function () { state.step++; render(); } }
      });
      function describeCount(picked) {
        count.textContent = picked.length
          ? fmt.plural(picked.length, 'goal') + ' picked. Tap one again to remove it.'
          : 'Nothing picked yet. You can pick more than one, or move on without answering.';
        /* One button, and it says what pressing it will actually do. The alternative was
           Continue above a separate Skip, but on a question where picking nothing IS
           skipping, those two buttons do the identical thing and the user is left working
           out whether they differ. The label carries the state instead, and the styling
           follows it: ghost while the question is unanswered, primary once it is, so the
           screen looks like it is waiting for an answer until it has one. */
        advance.textContent = picked.length ? 'Continue' : 'Skip this question';
        advance.classList.toggle('primary', picked.length > 0);
        advance.classList.toggle('ghost', picked.length === 0);
      }

      const group = ui.choiceGroup(q, {
        selected: state.answers[q.key],
        onChange: function (value, opt) {
          if (multi) {
            if (value.length) state.answers[q.key] = value;
            else delete state.answers[q.key];
            describeCount(value);
            return;
          }
          state.answers[q.key] = opt;
          state.step++;
          render();
        }
      });
      group.el.style.marginTop = '18px';
      if (multi) describeCount(group.get());

      NOVA.append(body, [
        /* Just "Question". The count that used to live here divided by the number of
           QUESTIONS while the bar above divides by the number of SCREENS, so a user
           partway through was shown "Step 4 of 8" and "Question 3 of 6" at the same time
           and had to work out for themselves that neither was broken. One counter, above,
           on every screen. */
        h('span.eyebrow', { text: 'Question' }),
        h('h1', { text: q.label }),
        q.note ? h('p.q-note', { text: q.note }) : null,
        group.el,
        multi ? count : null
      ]);

      if (multi) {
        foot.appendChild(advance);
        return;
      }
      // Skipping is a first-class option, not a link hidden in grey at the
      // bottom. Every one of these questions is genuinely optional.
      foot.appendChild(h('button.btn.ghost.block', {
        type: 'button', text: 'Skip this question',
        on: { click: function () { delete state.answers[q.key]; state.step++; render(); } }
      }));
    }

    function renderFinish(body, foot) {
      // An empty list is not an answer. Left uncounted, a user who opened the goals
      // question, toggled one on and off again and moved on would be told they had
      // answered a question they had not.
      const answered = Object.keys(state.answers).filter(function (k) {
        const val = state.answers[k];
        return Array.isArray(val) ? val.length > 0 : !!val;
      }).length;
      NOVA.append(body, [
        h('span.eyebrow', { text: 'Last thing' }),
        h('h1', { text: 'That is everything' }),
        h('p', { text: answered
          ? 'You answered ' + fmt.plural(answered, 'question') + '. They only shape the wording of the app. Nothing you picked is used to suggest a compound, a dose or a change to what you are doing.'
          : 'You skipped every question, which is completely fine. The tracker works exactly the same either way.' }),
        h('div.notice.info', {},
          h('strong', { text: 'One thing to be clear about. ' }),
          'This app records what you tell it and shows you published research. It will not recommend a compound, choose a dose, or tell you to start or stop anything. Those are decisions for you and a qualified person who knows your history.'
        ),
        h('p.small.muted', { text: 'You can change or delete any answer later in Settings, and export or delete the whole account in one click.' })
      ]);

      foot.appendChild(ui.actionButton('Start tracking', 'primary', async function () {
        await api.post('/api/onboarding', { path: state.path || 'explore', answers: state.answers });
        await NOVA.session.refresh();
        NOVA.toast('You are all set.', 'ok');
        NOVA.router.go(state.path === 'explore' ? '/library' : '/cycles/new', true);
      }));
      foot.firstChild.classList.add('block');
    }

    render();
  }

  NOVA.views = NOVA.views || {};
  NOVA.views.signIn = signInView;
  NOVA.views.signUp = signUpView;
  NOVA.views.forgot = forgotView;
  NOVA.views.reset = resetView;
  NOVA.views.welcome = welcomeView;

})(window.NOVA);
