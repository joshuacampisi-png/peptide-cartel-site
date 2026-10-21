// Input validation. Every route validates before it touches storage.
// The rule is allow-list only: unknown keys are dropped, never passed through.
'use strict';

class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.status = 400;
    this.field = field;
    this.code = 'invalid_input';
  }
}

/* What a field is called on the wire and what it is called on the screen are two
   different things, and the generic messages below were printing the first one. Someone
   who typed their weight in pounds was told "weightKg must be at least 20", which names
   a variable they have never seen, states a bound without its unit, and does not mention
   the actual problem. The whole app speaks plain English except at the exact moment
   something has gone wrong for the user.

   `field` on the error object is deliberately left as the wire name: the client uses it
   to put the message against the right input (core.js reads err.field), so the label is
   for the sentence only. Changing both would move the error to a field that does not
   exist and it would render nowhere.

   Several labels carry the unit that the bound is expressed in, because a number without
   one is the ambiguity that caused the complaint: "Weight in kilograms must be at least
   20" is a sentence someone can act on.

   Anything not in the table falls back to its own name with the camel case broken up,
   which is not elegant but is never worse than the raw key. Route-specific messages
   written at the call site (v.str's callers throwing their own ValidationError) are
   untouched; those were already written for people. */
const LABELS = {
  acceptedTerms: 'The terms checkbox', action: 'Action', actor: 'Actor',
  birthYear: 'Year of birth', bodyFatPct: 'Body fat percentage', colour: 'Colour',
  comment: 'Comment', confirmEmail: 'The confirmation email address',
  currentPassword: 'Your current password', cycleId: 'Cycle', date: 'Date',
  daysOff: 'Days off', daysOn: 'Days on', displayName: 'Display name',
  doseMg: 'Dose in milligrams', email: 'Email address', enabled: 'Enabled',
  endDate: 'End date', evidenceTier: 'Evidence tier', frequency: 'Frequency',
  from: 'Start of the range', heightCm: 'Height in centimetres',
  identifier: 'Identifier', includeCommunity: 'Include community results',
  kind: 'Kind', label: 'Label', maxMg: 'Maximum in milligrams', messageId: 'Message',
  newPassword: 'New password', note: 'Note', notes: 'Notes', openedOn: 'Date opened',
  password: 'Password', path: 'Path', peptide: 'Peptide', peptideKey: 'Peptide',
  q: 'Search', question: 'Question', rating: 'Rating', reason: 'Reason', role: 'Role',
  shareProgressPublicly: 'Share progress publicly', sideEffects: 'Side effects',
  site: 'Injection site', slot: 'Dose slot', snippet: 'Snippet', source: 'Source',
  sourceId: 'Source', startDate: 'Start date', startWeekOn: 'Week start day',
  status: 'Status', steps: 'Steps', threadId: 'Conversation', timeLocal: 'Time',
  timezone: 'Time zone', title: 'Title', to: 'End of the range', today: 'Today',
  token: 'Token', url: 'Link', useMyData: 'Use my data',
  usedMg: 'Amount used in milligrams', userNote: 'Note',
  vialMg: 'Vial strength in milligrams', waistCm: 'Waist in centimetres',
  waterMl: 'Water in millilitres', weekStart: 'Week starting',
  weightKg: 'Weight in kilograms', year: 'Year'
};

function label(field) {
  if (LABELS[field]) return LABELS[field];
  const spaced = String(field || 'That value').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function str(value, field, opts) {
  const o = opts || {};
  if (value === undefined || value === null) {
    if (o.optional) return o.default !== undefined ? o.default : null;
    throw new ValidationError(field, label(field) + ' is required');
  }
  if (typeof value !== 'string') throw new ValidationError(field, label(field) + ' must be text');
  const v = o.trim === false ? value : value.trim();
  if (!v.length && !o.allowEmpty) {
    if (o.optional) return o.default !== undefined ? o.default : null;
    throw new ValidationError(field, label(field) + ' cannot be empty');
  }
  if (o.max && v.length > o.max) throw new ValidationError(field, label(field) + ' is too long (max ' + o.max + ')');
  if (o.min && v.length < o.min) throw new ValidationError(field, label(field) + ' is too short (min ' + o.min + ')');
  if (o.pattern && !o.pattern.test(v)) throw new ValidationError(field, label(field) + ' is not in the expected format');
  if (o.oneOf && o.oneOf.indexOf(v) === -1) throw new ValidationError(field, label(field) + ' is not a recognised value');
  return v;
}

function num(value, field, opts) {
  const o = opts || {};
  if (value === undefined || value === null || value === '') {
    if (o.optional) return o.default !== undefined ? o.default : null;
    throw new ValidationError(field, label(field) + ' is required');
  }
  /* Number() is far more willing than it looks. `Number([5])` is 5, because a one
     element array stringifies to its only element, and `Number(true)` is 1. So
     `{"doseMg": [1], "vialMg": [10]}` used to validate, pass every bound below, and be
     stored as a dose of 1mg from a 10mg vial — measured on this build, a 201 with the
     arrays silently flattened. It is a narrow window (`[5, 6]` gives NaN and is caught)
     but the field it opens onto is a dose, and a value the caller never wrote should
     never become one.

     Strings stay allowed: query strings and number inputs both hand over text, and
     every caller of this function relies on that. Only the types that have no business
     being read as a quantity are refused. */
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new ValidationError(field, label(field) + ' must be a number');
  }
  const n = typeof value === 'number' ? value : Number(value);
  if (!isFinite(n)) throw new ValidationError(field, label(field) + ' must be a number');
  if (o.min !== undefined && n < o.min) throw new ValidationError(field, label(field) + ' must be at least ' + o.min);
  if (o.max !== undefined && n > o.max) throw new ValidationError(field, label(field) + ' must be at most ' + o.max);
  if (o.integer && !Number.isInteger(n)) throw new ValidationError(field, label(field) + ' must be a whole number');
  return n;
}

function bool(value, field, opts) {
  const o = opts || {};
  if (value === undefined || value === null) {
    if (o.optional) return o.default !== undefined ? o.default : null;
    throw new ValidationError(field, label(field) + ' is required');
  }
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ValidationError(field, label(field) + ' must be true or false');
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function date(value, field, opts) {
  const o = opts || {};
  const s = str(value, field, { optional: o.optional });
  if (s === null) return null;
  if (!ISO_DATE.test(s)) throw new ValidationError(field, label(field) + ' must be a date in YYYY-MM-DD form');
  const parts = s.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (d.getFullYear() !== parts[0] || d.getMonth() !== parts[1] - 1 || d.getDate() !== parts[2]) {
    throw new ValidationError(field, label(field) + ' is not a real date');
  }
  if (parts[0] < 1900 || parts[0] > 2200) throw new ValidationError(field, label(field) + ' is out of range');
  return s;
}

// Deliberately permissive on the local part and strict on shape. Over-clever email
// regexes reject valid addresses; the real proof of an address is a verification email.
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

function email(value, field) {
  const s = str(value, field || 'email', { max: 254 });
  const lower = s.toLowerCase();
  if (!EMAIL.test(lower)) throw new ValidationError(field || 'email', 'That does not look like an email address');
  return lower;
}

// Password policy: length is the only rule that reliably correlates with strength, so
// we set a real floor and reject the obvious junk rather than demanding symbol soup.
const COMMON = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwertyuiop', 'letmein123', 'iloveyou1', 'welcome123', 'admin123', 'novapeptides'
]);

function password(value, field) {
  const f = field || 'password';
  if (typeof value !== 'string') throw new ValidationError(f, 'Password is required');
  if (value.length < 10) throw new ValidationError(f, 'Password must be at least 10 characters');
  if (value.length > 200) throw new ValidationError(f, 'Password must be under 200 characters');
  if (COMMON.has(value.toLowerCase())) throw new ValidationError(f, 'That password is too common, please pick another');
  if (/^(.)\1+$/.test(value)) throw new ValidationError(f, 'That password is too simple, please pick another');
  return value;
}

function oneOf(value, field, allowed, opts) {
  return str(value, field, Object.assign({ oneOf: allowed }, opts || {}));
}

// Free-text notes are stored as-is and escaped at render time. They are never
// interpolated into HTML on the server and never into an AI prompt without being
// wrapped as untrusted data (see lib/guard.js).
function note(value, field, max) {
  return str(value, field, { optional: true, allowEmpty: true, max: max || 2000, default: '' });
}

function pick(obj, keys) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  keys.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k]; });
  return out;
}

module.exports = { ValidationError, str, num, bool, date, email, password, oneOf, note, pick, ISO_DATE };
