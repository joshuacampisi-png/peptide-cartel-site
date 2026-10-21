// Signup, login, logout, password reset, session management.
'use strict';

const auth = require('../auth');
const v = require('../lib/validate');
const db = require('../db');
const calc = require('../lib/calc');
const notify = require('../notify').notify;

/* Limits on the credential endpoints. These are the ones worth attacking, and they are
   also the only routes in the application with no account behind them, so the client
   address is the only key available. That makes them the routes where people who merely
   share an address collide: an office, a household, or a mobile carrier's NAT.

   TIGHT is kept for the password-reset pair, where the number is doing real work: those
   are the endpoints an attacker probes to find out which addresses have accounts, and
   nobody legitimate needs many attempts.

   Sign-up and sign-in moved to MEDIUM. Not because guessing matters less there, but
   because on those two the address-keyed number was never the defence. Sign-in is held by
   LOCKOUT_AFTER and LOCKOUT_AFTER_ANY_SOURCE below, which are keyed on the ACCOUNT and are
   unchanged, so a credential-stuffing run is stopped by the account it is stuffing rather
   than by the address it comes from. At 10 per 15 minutes the address limit's only
   reliable effect was on launch night, when a community is invited at once and more than
   ten of them are behind one carrier NAT: those people are told to slow down while trying
   to create an account they have never had. */
const TIGHT = { max: 10, windowMs: 15 * 60000 };
const MEDIUM = { max: 30, windowMs: 15 * 60000 };

// Failed sign-ins from one client address before that address is locked out of this
// account. Low, because it only ever inconveniences whoever is doing the guessing.
const LOCKOUT_AFTER = 8;
// Failed sign-ins from every address combined before the account itself is frozen. Set
// far higher on purpose: this one does lock the real owner out, so it must be out of
// reach of a single attacker and only meet a genuinely distributed attempt. Each address
// contributing to it is already capped at LOCKOUT_AFTER, so getting here takes a fleet.
const LOCKOUT_AFTER_ANY_SOURCE = 60;
const LOCKOUT_WINDOW_MIN = 15;

function sessionHeaders(req, session) {
  const maxAge = auth.SESSION_DAYS * 86400;
  return {
    'Set-Cookie': [
      auth.cookie(auth.SESSION_COOKIE, session.token, req, { maxAge: maxAge, httpOnly: true }),
      // The CSRF cookie is deliberately readable by the page script: the front end has
      // to echo it back in a header. It grants nothing on its own.
      auth.cookie(auth.CSRF_COOKIE, session.csrf, req, { maxAge: maxAge, httpOnly: false })
    ]
  };
}

/* Can this deployment actually put an email in front of a person?

   Nothing in this project sends mail. There is no provider, no credential and no
   outbound path, and the reset endpoint below says so in capitals. The front end did not
   know that, so it offered a form headed "we will send a reset link", took an address,
   and answered "a reset link is on its way" to somebody who was locked out and now had
   nothing to do but wait for a message that was never coming. Of everything in this app
   that promises to tell the truth, that was the one screen that flatly did not.

   Read as a capability rather than hardcoded false so that wiring a provider up is a
   matter of setting the variable: the copy, the endpoint and the form all follow it. The
   variable is the FROM address because a provider without one cannot send anyway, which
   makes it the honest single thing to test. */
function mailConfigured() {
  return !!(process.env.NOVA_MAIL_FROM && String(process.env.NOVA_MAIL_FROM).trim());
}

/* Opt-in, and read fresh rather than captured at module load, so a deployment can turn
   it off without a code change. See the forgot-password route for why it exists and
   why it is off by default. */
function resetTokenToLog() {
  return String(process.env.NOVA_RESET_TOKEN_TO_LOG || '') === '1';
}

/* Whether forgot-password may put a reset token in the HTTP response body.

   Two explicit signals, both absent by default. This used to be
   `process.env.NODE_ENV !== 'production'`, which reads an UNSET variable as permission to
   hand a password-reset credential to any unauthenticated caller who knows an email
   address. A missing config value has to fail closed, and this one failed open.

   It is not theoretical. Measured against a server started with no NODE_ENV, which is what
   plain `node server.js` gives you:

     POST /api/auth/forgot-password  ->  {"devResetToken":"COnkT4578Eo_SRLDh9YPDHTMUlf0..."}
     POST /api/auth/reset-password   ->  {"status":"ok","message":"Password updated."}
     POST /api/auth/login            ->  {"status":"ok","user":{...}}

   Three unauthenticated requests, full account takeover, no mail access needed, admin
   accounts included. GO.sh sets NODE_ENV=production so the shipped deploy path was covered,
   but a redeploy from the Railway dashboard, a staging box or an operator following the
   README instead of GO.sh all land on the unsafe side of a single missing variable.

   Same shape as resetTokenToLog above and deliberately stricter, because a response body
   is a far worse place to leak a credential than a server log: the caller does not need
   any access at all, just the endpoint. server.js refuses to boot if the opt-in is set
   anywhere but development, so it cannot be left switched on by accident. */
function devResetTokensEnabled() {
  return process.env.NODE_ENV === 'development'
    && String(process.env.NOVA_UNSAFE_DEV_TOKENS || '') === '1';
}

/* Decides what the forgot-password route is allowed to print, separately from printing
   it, so the decision can be tested rather than only observed in a log.

   A password reset token is a credential: anyone holding it can take the account. It
   used to go to the server log unconditionally, which on a hosted deployment means it
   goes to whoever can read the platform's logs, indefinitely, for every member who ever
   forgot a password.

   It is still available, because on a deployment that cannot send mail it is the only
   way for a locked-out member to get back in, and removing it without replacing it would
   just move the harm. But it is now a decision someone makes: it needs
   NOVA_RESET_TOKEN_TO_LOG=1 explicitly set, it is refused outright once mail works, and
   the disclosure is itself audited, so the log entry is not the only record that a
   credential was exposed. Default off.

   Returns {line, audit}. `line` is always safe to print. `audit` is true only when the
   line carries the token, because that is the only case where anything was disclosed. */
function resetLogPlan(email, token, expires) {
  const when = expires instanceof Date ? expires.toISOString() : String(expires);
  // Both conditions, not either. Opting in on a deployment that later gains a mail
  // provider must not quietly keep printing tokens: the provider is the better path and
  // the flag becoming stale is exactly the way this would rot back into the old bug.
  if (resetTokenToLog() && !mailConfigured()) {
    return {
      line: '[auth] password reset for ' + email + ', token ' + token + ' (expires ' + when +
        '; logged because NOVA_RESET_TOKEN_TO_LOG=1 and no mail provider is configured)',
      audit: true
    };
  }
  // The request still gets a line. Knowing a reset was asked for, and for whom, is what
  // makes an unexplained password change investigable; the token is the part that has to
  // go, not the event.
  return {
    line: '[auth] password reset requested for ' + email + ' (expires ' + when + '; token not logged)',
    audit: false
  };
}

function publicUser(ctx) {
  return {
    id: ctx.id, email: ctx.email, displayName: ctx.displayName,
    role: ctx.role, timezone: ctx.timezone, createdAt: ctx.createdAt
  };
}

module.exports = function (route) {

  // ---------------------------------------------------------------- who am I
  route('GET', '/api/me', 'public', async function (c) {
    /* This route decides which screen the app boots into, so "we could not look you up"
       must not arrive here dressed as "you are not signed in". It is a public route, so
       the 503 the router raises for authenticated routes does not apply, and without this
       a database blip would drop a signed-in user onto the sign-in screen and invite them
       to re-authenticate against the thing that is broken. */
    if (c.authUnavailable) {
      return c.fail(503, 'auth_unavailable',
        'We could not check your session just now. This is a problem at our end, not with your account. Try again in a moment.');
    }
    /* What this deployment can actually do, sent on the one call the app already makes
       before it renders anything. Signed out as well as signed in, because the screen
       that needs it most is the reset form, which is only ever reached signed out. */
    const capabilities = {
      passwordResetByEmail: mailConfigured(),
      /* The second door, and the reason this flag exists: without it the reset screen was
         telling people the opposite of what the endpoint then told them. The banner said
         "you can still record the request and an administrator can complete the reset",
         because all it knew was that email was off. The endpoint, on a deployment where
         NOVA_RESET_TOKEN_TO_LOG is not set, answered "nobody here can generate one for
         you". Somebody who has just lost access read the encouraging sentence, submitted
         the form, and got the flat contradiction of it back.

         Deployment configuration, like the flag above it, so it leaks nothing about
         whether any particular address has an account. */
      passwordResetByOperator: resetTokenToLog(),
      /* True whenever this deployment is still on the development file driver, which
         keeps everything as plain JSON on local disk with no row level security and no
         encryption at rest, and which on an ephemeral host is wiped by the next restart.
         The admin system screen already says so, but an admin is the one person who does
         not need telling. Somebody about to type their health history into the signup
         form does. The flag is deliberately about durability and nothing else: it names
         no path, no driver and no version, so it tells an attacker nothing they could not
         learn by signing up twice. It goes to zero on its own the moment DATABASE_URL is
         set, so there is no cleanup step to forget. */
      temporaryStorage: db.driver === 'file'
    };

    if (!c.ctx) return c.json(200, { authenticated: false, user: null, capabilities: capabilities });
    const profile = (await db.docs.list('profiles', c.ctx.id, { limit: 1 }))[0] || null;
    c.json(200, {
      authenticated: true,
      user: publicUser(c.ctx),
      onboarded: !!(profile && profile.onboardedAt),
      profile: profile,
      capabilities: capabilities
    });
  });

  // ----------------------------------------------------------------- sign up
  route('POST', '/api/auth/signup', 'public', async function (c) {
    const email = v.email(c.body.email);
    const password = v.password(c.body.password);
    const displayName = v.str(c.body.displayName, 'displayName', { optional: true, max: 60 });
    // Not decoration: this decides which calendar day the tracker thinks the user is
    // having. It comes from the browser, so it can be anything, and a zone this runtime
    // does not know falls back to the house default rather than being stored and then
    // silently ignored by every date the app computes. Editable later on the profile.
    let timezone = v.str(c.body.timezone, 'timezone', { optional: true, max: 60, default: 'Australia/Brisbane' });
    if (!calc.isValidTimezone(timezone)) timezone = 'Australia/Brisbane';

    // The account itself is not health data, but everything it will hold is. Consent to
    // that is captured at signup and stamped, not assumed.
    const acceptedTerms = v.bool(c.body.acceptedTerms, 'acceptedTerms');
    if (!acceptedTerms) {
      return c.fail(400, 'terms_required', 'You need to accept the terms and privacy policy to create an account.');
    }

    const existing = await auth.findUserByEmail(email);
    if (existing) {
      /* This used to answer 202 "check your email", which was meant to hide whether the
         address was registered. It hid nothing: a new address answered 201 and an existing
         one answered 202, so anyone could tell them apart with a single request. It also
         promised an email that cannot arrive, because no transactional email provider is
         configured for this project (see /api/auth/forgot-password). Someone who forgot
         they had an account was sent to wait on a message that would never come, with no
         route back.

         Signup cannot hide account existence without email-verified registration, because
         a genuine new signup has to come back holding a session and a duplicate cannot.
         Wiring a mailer is the real fix and it is on the blockers list. Until then the
         honest thing is to say so and point at the two doors that do work. Enumeration
         pressure is held down by the rate limit on this route instead: MEDIUM, thirty in
         a quarter hour from one address. Worth being plain that this is the weakest of
         the three limits in this file, and that it was widened on purpose, because at ten
         it turned away real people joining on launch night far more reliably than it
         turned away anyone enumerating. Thirty requests still reveals thirty addresses,
         which is why the fix is email-verified registration and not a smaller number.

         Login and password reset still refuse to confirm or deny, and those are the two
         that matter: they are what a credential-stuffing list gets tested against. */
      return c.fail(409, 'email_in_use',
        'That email already has an account. Sign in instead, or reset your password if you have forgotten it.');
    }

    const passwordHash = await auth.hashPassword(password);
    const user = await auth.createUser({
      email: email, emailLower: email, passwordHash: passwordHash,
      displayName: displayName || email.split('@')[0], timezone: timezone
    });

    const session = await auth.createSession(user.id, c.req);
    await auth.audit(user.id, 'auth.signup', 'user', user.id, {}, c.ipHash);
    await auth.recordLoginAttempt(email, c.ipHash, true);

    c.json(201, {
      status: 'ok',
      user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role, timezone: user.timezone, createdAt: user.created_at },
      csrfToken: session.csrf,
      onboarded: false
    }, sessionHeaders(c.req, session));
  }, MEDIUM);

  // ------------------------------------------------------------------ log in
  route('POST', '/api/auth/login', 'public', async function (c) {
    const email = v.email(c.body.email);
    const password = v.str(c.body.password, 'password', { max: 200, trim: false });

    const failures = await auth.recentFailures(email, LOCKOUT_WINDOW_MIN, c.ipHash);
    const lockedSource = failures.fromSource >= LOCKOUT_AFTER;
    const lockedAccount = failures.fromAnyone >= LOCKOUT_AFTER_ANY_SOURCE;
    if (lockedSource || lockedAccount) {
      await auth.audit(null, 'auth.lockout', 'email', email, {
        fromSource: failures.fromSource,
        fromAnyone: failures.fromAnyone,
        scope: lockedSource ? 'source' : 'account'
      }, c.ipHash);
      return c.fail(429, 'locked_out',
        'Too many failed attempts. Try again in ' + LOCKOUT_WINDOW_MIN + ' minutes, or reset your password.');
    }

    /* Includes an account inside its deletion grace window, because signing in is exactly
       how the user was told to cancel that deletion. Looking it up with the ordinary
       finder, which excludes deleted rows, meant the promise on the Settings screen and in
       the privacy policy could not be kept: the owner was told to sign in to change their
       mind and got "that email or password is not right" instead, with no way back. */
    const user = await auth.findUserByEmailEvenIfScheduled(email);
    const ok = user ? await auth.verifyPassword(password, user.password_hash) : await auth.dummyVerify(password);

    await auth.recordLoginAttempt(email, c.ipHash, !!ok);

    if (!ok) {
      /* Tell the owner their account has just been frozen, once per episode.

         Written on the attempt that CROSSES the threshold rather than in the lockout
         branch at the top, which runs again on every further attempt and would bury the
         feed under one identical notice per guess. Compared with === for the same reason:
         only the crossing attempt matches.

         The lookup and the notice are both invisible from outside. The response below is
         byte-identical whether or not the account exists, and the notice lands in a feed
         only its owner can read, so this cannot be used to probe for addresses.

         The owner is the only person who can say whether it was them mistyping or someone
         else guessing, and they cannot say so if nothing tells them it happened. */
      if (user) {
        const after = await auth.recentFailures(email, LOCKOUT_WINDOW_MIN, c.ipHash);
        if (after.fromSource === LOCKOUT_AFTER || after.fromAnyone === LOCKOUT_AFTER_ANY_SOURCE) {
          await notify(user.id, 'signin_locked');
        }
      }
      // One message for both "no such account" and "wrong password".
      return c.fail(401, 'invalid_credentials', 'That email or password is not right.');
    }

    // Past the purge date the data is due to be destroyed, so the row is treated as gone
    // and answers exactly like a wrong password. Only a live grace window is cancellable.
    let deletionCancelled = false;
    if (user.deleted_at) {
      if (!auth.withinGraceWindow(user)) {
        return c.fail(401, 'invalid_credentials', 'That email or password is not right.');
      }
      await auth.cancelScheduledDeletion(user.id);
      await auth.audit(user.id, 'account.delete_cancelled', 'user', user.id, {}, c.ipHash);
      await notify(user.id, 'delete_cancelled');
      deletionCancelled = true;
    }

    const session = await auth.createSession(user.id, c.req);
    await auth.updateUser(user.id, { last_login_at: new Date().toISOString() });
    await auth.audit(user.id, 'auth.login', 'user', user.id, {}, c.ipHash);

    const profile = (await db.docs.list('profiles', user.id, { limit: 1 }))[0] || null;

    c.json(200, {
      status: 'ok',
      user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role, timezone: user.timezone, createdAt: user.created_at },
      csrfToken: session.csrf,
      onboarded: !!(profile && profile.onboardedAt),
      // The client says so out loud. Silently undoing something this significant would
      // leave the user unsure whether their account is still scheduled to be destroyed.
      deletionCancelled: deletionCancelled
    }, sessionHeaders(c.req, session));
  }, MEDIUM);

  // ----------------------------------------------------------------- log out
  route('POST', '/api/auth/logout', 'user', async function (c) {
    await auth.revokeSession(c.ctx.session.id);
    await auth.audit(c.ctx.id, 'auth.logout', 'user', c.ctx.id, {}, c.ipHash);
    c.json(200, { status: 'ok' }, {
      'Set-Cookie': [auth.clearCookie(auth.SESSION_COOKIE, c.req), auth.clearCookie(auth.CSRF_COOKIE, c.req)]
    });
  });

  // ------------------------------------------------------- change password
  route('POST', '/api/auth/change-password', 'user', async function (c) {
    const current = v.str(c.body.currentPassword, 'currentPassword', { max: 200, trim: false });
    const next = v.password(c.body.newPassword, 'newPassword');

    const user = await auth.findUserById(c.ctx.id);
    const ok = await auth.verifyPassword(current, user.password_hash);
    if (!ok) return c.fail(401, 'invalid_credentials', 'Your current password is not right.');

    await auth.updateUser(user.id, { password_hash: await auth.hashPassword(next) });
    // Changing a password kills every other session. If the reason for the change was a
    // compromise, leaving the attacker's session alive defeats the whole exercise.
    await auth.revokeAllSessions(user.id, c.ctx.session.id);
    await auth.audit(user.id, 'auth.password_changed', 'user', user.id, {}, c.ipHash);
    // The member-facing half of the same fact. See api/notify.js.
    await notify(user.id, 'password_changed');
    c.json(200, { status: 'ok', message: 'Password changed. Other devices have been signed out.' });
  }, MEDIUM);

  // -------------------------------------------------------- request a reset
  route('POST', '/api/auth/forgot-password', 'public', async function (c) {
    const email = v.email(c.body.email);
    const user = await auth.findUserByEmail(email);

    if (user) {
      const reset = await auth.createReset(user.id);
      await auth.audit(user.id, 'auth.reset_requested', 'user', user.id, {}, c.ipHash);
      const plan = resetLogPlan(email, reset.token, reset.expires);
      console.log(plan.line);
      // The disclosure is itself an event. A log line is not a record of who exposed
      // what, because the log is exactly the thing being exposed to.
      if (plan.audit) await auth.audit(user.id, 'auth.reset_token_logged', 'user', user.id, {}, c.ipHash);
      if (devResetTokensEnabled()) {
        return c.json(200, {
          status: 'ok',
          message: 'Reset link generated. Email delivery is not configured, so the link is included here in development only.',
          devResetToken: reset.token
        });
      }
    }
    /* Same response whether or not the account exists, in both branches: the honest
       message must not become a way to enumerate addresses, so it cannot depend on
       whether `user` was found. Only on whether this deployment can send mail at all,
       which is public information and is already on /api/me.

       "on its way" was untrue on every deployment of this project, since nothing here
       sends mail. Someone locked out was told to go and wait for a message that did not
       exist, which is the worst possible answer: it is wrong, and it stops them looking
       for the route that would actually work. */
    if (!mailConfigured()) {
      /* Two different true statements, because the operator path is now opt-in and
         telling someone an administrator can let them back in when nothing on the
         deployment produces a link for that administrator to use is the same untruth
         this endpoint was already fixed for once. Both branches turn on deployment
         configuration, not on whether the address was found, so neither leaks
         whether an account exists. */
      return c.json(200, {
        status: 'ok',
        mailConfigured: false,
        /* The second branch used to end "Contact us directly and your account can be reset
           by hand." Contact whom, where. It named no destination, on the one screen in the
           application reached by someone who cannot get in, so the sentence was an
           instruction with nowhere to follow it to. The destination is a link and belongs
           in the interface, not in an API string, so the client renders it beside this
           message from the same capability flag. This text stops promising an action it
           cannot address. */
        message: resetTokenToLog()
          ? 'Email delivery is not set up on this deployment, so we cannot send you a reset link. Your request has been recorded and an administrator can complete the reset for you.'
          : 'Email delivery is not set up on this deployment, so we cannot send you a reset link and nobody here can generate one for you. Your account can only be reset by hand.'
      });
    }
    c.json(200, { status: 'ok', mailConfigured: true, message: 'If that email has an account, a reset link is on its way.' });
  }, TIGHT);

  // --------------------------------------------------------- perform a reset
  route('POST', '/api/auth/reset-password', 'public', async function (c) {
    const token = v.str(c.body.token, 'token', { max: 200 });
    const next = v.password(c.body.newPassword, 'newPassword');

    const userId = await auth.consumeReset(token);
    if (!userId) return c.fail(400, 'invalid_token', 'That reset link is invalid or has expired.');

    await auth.updateUser(userId, { password_hash: await auth.hashPassword(next) });
    await auth.revokeAllSessions(userId, null);
    await auth.audit(userId, 'auth.password_reset', 'user', userId, {}, c.ipHash);
    /* Reset, unlike a change, needs no existing password, so this is the event most
       likely to be somebody else. It is also the one the owner is least likely to notice,
       because nothing about their own use of the app changes until they next sign in. */
    await notify(userId, 'password_reset');
    c.json(200, { status: 'ok', message: 'Password updated. Sign in with your new password.' });
  }, TIGHT);

  // -------------------------------------------------------- active sessions
  route('GET', '/api/auth/sessions', 'user', async function (c) {
    const rows = await auth.listSessions(c.ctx.id);
    c.json(200, {
      sessions: rows.map(function (s) {
        return {
          id: s.id,
          current: s.id === c.ctx.session.id,
          device: describeAgent(s.user_agent),
          createdAt: s.created_at,
          lastSeenAt: s.last_seen_at,
          expiresAt: s.expires_at
        };
      })
    });
  });

  route('POST', '/api/auth/sessions/revoke-others', 'user', async function (c) {
    await auth.revokeAllSessions(c.ctx.id, c.ctx.session.id);
    await auth.audit(c.ctx.id, 'auth.sessions_revoked', 'user', c.ctx.id, {}, c.ipHash);
    await notify(c.ctx.id, 'sessions_revoked');
    c.json(200, { status: 'ok', message: 'Signed out everywhere except this device.' });
  });
};

// Deliberately coarse. Enough for a user to recognise their own device, not enough to be
// a fingerprint we are keeping on file.
function describeAgent(ua) {
  const s = String(ua || '');
  const os = /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'Mac'
    : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : 'Unknown device';
  const browser = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari'
    : /Firefox\//.test(s) ? 'Firefox' : '';
  return browser ? os + ' · ' + browser : os;
}

/* Attached after the route factory so the decision above can be unit-tested. The routes
   themselves live inside the exported function and are not reachable from a test. */
module.exports.resetLogPlan = resetLogPlan;
module.exports.mailConfigured = mailConfigured;
module.exports.resetTokenToLog = resetTokenToLog;
module.exports.devResetTokensEnabled = devResetTokensEnabled;
