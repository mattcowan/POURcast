/**
 * Export / import of all POURcast state for cross-device sync.
 *
 * POURcast has no backend — everything lives in localStorage. This module knows
 * every persisted key and how to MERGE an imported value into the value already
 * on the device, so a user can study on one device, export a file, and import it
 * on another without losing progress made on either side.
 *
 * Nothing here touches the network; the "file" is a plain JSON download/upload.
 */

import { MAX_HISTORY_PER_COURSE } from '../data/practiceConfig';

const ENVELOPE_TYPE = 'pourcast-backup';
const ENVELOPE_VERSION = 1;
const KEEP_RECENT_LESSONS = 10;
const KEEP_DOMAIN_HISTORY = 10;

// --- per-value merge helpers -------------------------------------------------

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const maxNum = (a, b) => Math.max(num(a), num(b));

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// --- shape checks ------------------------------------------------------------
//
// A backup can be edited by hand or come from another app version, so every
// imported value is checked against the shape the pages that read it expect.
// Each `sanitize*` function returns a copy that keeps only the entries that fit
// (unknown extra fields stay, so a newer file still round-trips), or undefined
// when the value as a whole is unusable. The same checks run on the device's
// own value before the merge, so a merge strategy never sees a shape it cannot
// handle and cannot throw halfway through.

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
const isLocalDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
// Question ids are positive integers; object keys hold them as strings.
const isQuestionIdKey = (k) => /^[1-9]\d*$/.test(k);

/** Keep the array items that pass `keep`; undefined when `v` is not an array. */
function filterArray(v, keep) {
  return Array.isArray(v) ? v.filter(keep) : undefined;
}

// JSON.parse makes "__proto__" an own key; assigning it to a plain object
// would set the copy's prototype instead of adding an entry, so drop it.
const isSafeKey = (k) => k !== '__proto__';

/** Keep the `{ key: value }` pairs that pass `keep`; undefined when not an object. */
function filterMap(v, keep) {
  if (!isObject(v)) return undefined;
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (isSafeKey(k) && keep(val, k)) out[k] = val;
  }
  return out;
}

/**
 * undefined when `obj` is missing or has no entries. A preference key whose
 * imported value kept nothing valid is then skipped, instead of writing `{}`
 * over the device's saved preferences and reporting the key as merged.
 */
function nonEmptyOrUndefined(obj) {
  return obj && Object.keys(obj).length > 0 ? obj : undefined;
}

/** Map each value through `fix` and drop the ones it returns undefined for. */
function fixMap(v, fix) {
  if (!isObject(v)) return undefined;
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    const fixed = isSafeKey(k) ? fix(val, k) : undefined;
    if (fixed !== undefined) out[k] = fixed;
  }
  return out;
}

/** Remove `field` from `obj` unless it is absent or passes `ok`. */
function dropFieldUnless(obj, field, ok) {
  if (field in obj && !ok(obj[field])) delete obj[field];
}

/** One recentLessons entry, as App.jsx writes it: { domainId, courseId, percentage, date }. */
function isValidLesson(l) {
  return (
    isObject(l) &&
    isNonEmptyString(l.domainId) &&
    (l.courseId === undefined || isNonEmptyString(l.courseId)) &&
    isFiniteNum(l.percentage) &&
    isLocalDate(l.date)
  );
}

function sanitizeStats(v) {
  if (!isObject(v)) return undefined;
  const out = { ...v };
  dropFieldUnless(out, 'version', isFiniteNum);
  dropFieldUnless(out, 'xp', isFiniteNum);
  dropFieldUnless(out, 'streak', isFiniteNum);
  dropFieldUnless(out, 'lastStudyDate', (d) => d === null || isLocalDate(d));
  if ('completedDomains' in out) {
    out.completedDomains = filterMap(out.completedDomains, isFiniteNum) || {};
  }
  if ('domainStats' in out) {
    out.domainStats =
      fixMap(out.domainStats, (stat) => {
        if (!isObject(stat)) return undefined;
        const history = filterArray(stat.history, isFiniteNum);
        return history ? { ...stat, history } : { ...stat, history: [] };
      }) || {};
  }
  if ('recentLessons' in out) {
    out.recentLessons = filterArray(out.recentLessons, isValidLesson) || [];
  }
  return out;
}

/** { course: { questionId: note } } where a note is a string or null. */
function sanitizeFlagged(v) {
  return fixMap(v, (entries) =>
    filterMap(entries, (note, qid) => isQuestionIdKey(qid) && (note === null || typeof note === 'string'))
  );
}

/** { course: [questionId, ...] } */
function sanitizeMissed(v) {
  return fixMap(v, (ids) => {
    const kept = filterArray(ids, (id) => isInt(id) && id > 0);
    return kept ? [...new Set(kept)] : undefined;
  });
}

/** { slug: true } — only exactly-true flags mean anything. */
function sanitizeSlugFlags(v) {
  return filterMap(v, (flag) => flag === true);
}

/** One serialized exam entry: { qid, domainId, optionOrder: [index, ...] }. */
function isValidEntry(e) {
  return (
    isObject(e) &&
    isInt(e.qid) && e.qid > 0 &&
    isNonEmptyString(e.domainId) &&
    Array.isArray(e.optionOrder) &&
    e.optionOrder.every(isNonNegInt)
  );
}

const sanitizeAnswers = (v) =>
  filterMap(v, (choice, qid) => isQuestionIdKey(qid) && isNonNegInt(choice));
const sanitizeFlaggedIds = (v) => filterArray(v, (id) => isInt(id) && id > 0);
const sanitizeEliminated = (v) =>
  fixMap(v, (indices, qid) => (isQuestionIdKey(qid) ? filterArray(indices, isNonNegInt) : undefined));

/**
 * Review detail of a practice attempt (PracticeResults reads it). The entries
 * define the question numbering, so one bad entry voids the whole detail; the
 * answer, flag and elimination maps only lose their bad items.
 */
function sanitizeDetail(d) {
  if (!isObject(d) || !Array.isArray(d.entries) || !d.entries.every(isValidEntry)) return undefined;
  return {
    ...d,
    answers: sanitizeAnswers(d.answers) || {},
    flagged: sanitizeFlaggedIds(d.flagged) || [],
    eliminated: sanitizeEliminated(d.eliminated) || {},
  };
}

/** One practice attempt (ScoreHistory and PracticeResults render it). */
function sanitizeAttempt(a) {
  if (
    !isObject(a) ||
    !isNonEmptyString(a.id) ||
    !isNonEmptyString(a.courseId) ||
    typeof a.date !== 'string' ||
    !isFiniteNum(a.score) ||
    !isFiniteNum(a.total) ||
    !isFiniteNum(a.percentage)
  ) {
    return undefined;
  }
  const out = { ...a };
  out.perDomain =
    filterMap(a.perDomain, (d) => isObject(d) && isFiniteNum(d.correct) && isFiniteNum(d.total)) || {};
  dropFieldUnless(out, 'durationUsedSec', isFiniteNum);
  for (const flag of ['passed', 'completed', 'autoSubmitted']) {
    dropFieldUnless(out, flag, (b) => typeof b === 'boolean');
  }
  if ('detail' in out) {
    const detail = sanitizeDetail(out.detail);
    if (detail) out.detail = detail;
    else delete out.detail;
  }
  return out;
}

function sanitizeHistory(v) {
  if (!isObject(v)) return undefined;
  const attempts = Array.isArray(v.attempts) ? v.attempts.map(sanitizeAttempt).filter(Boolean) : [];
  return { ...v, attempts };
}

/**
 * One in-progress mock exam (usePracticeTest and PracticeTestView read it).
 * A session either fits as a whole or is dropped: a half-repaired session
 * would resume a different test from the one the user paused.
 */
function sanitizeSession(s, course) {
  if (s === null) return null;
  const optionalNum = (v) => v === undefined || v === null || isFiniteNum(v);
  if (
    !isObject(s) ||
    s.courseId !== course ||
    !Array.isArray(s.entries) ||
    s.entries.length === 0 ||
    !s.entries.every(isValidEntry) ||
    !isFiniteNum(s.timeLimitSec) ||
    s.timeLimitSec <= 0 ||
    (s.status !== 'active' && s.status !== 'paused') ||
    !isObject(s.answers) ||
    !isNonNegInt(s.currentIndex) ||
    s.currentIndex >= s.entries.length ||
    !optionalNum(s.elapsedBeforeSec) ||
    !optionalNum(s.lastResumedAt) ||
    !optionalNum(s.lastHeartbeatAt) ||
    (s.startedAt !== undefined && typeof s.startedAt !== 'string') ||
    (s.flagged !== undefined && !Array.isArray(s.flagged)) ||
    (s.eliminated !== undefined && !isObject(s.eliminated))
  ) {
    return undefined;
  }
  return {
    ...s,
    answers: sanitizeAnswers(s.answers),
    flagged: sanitizeFlaggedIds(s.flagged) || [],
    eliminated: sanitizeEliminated(s.eliminated) || {},
  };
}

function sanitizeSessions(v) {
  if (!isObject(v)) return undefined;
  const sessions = fixMap(v.sessions, sanitizeSession) || {};
  return { ...v, sessions };
}

/** Allowed values of each accessibility preference (see AccessibilityPanel). */
const A11Y_CHOICES = {
  theme: ['light', 'dark', 'hc-light', 'hc-dark'],
  fontFamily: ['atkinson', 'sans-serif', 'serif', 'comic-sans'],
  fontSize: ['default', 'large', 'largest'],
  letterSpacing: ['default', 'increased'],
  lineHeight: ['default', 'increased'],
  reduceMotion: ['system', 'reduce', 'no-preference'],
  underlineLinks: [true, false],
  keyboardShortcuts: [true, false],
  quizAutoGrade: [true, false],
};

/**
 * Accessibility prefs: a known pref keeps only an allowed value (the provider
 * fills the gap with its default). Unknown prefs from a newer version stay
 * when they are plain strings, numbers or booleans. undefined when no pref
 * is left, so the saved prefs stay as they are.
 */
function sanitizeA11y(v) {
  return nonEmptyOrUndefined(
    filterMap(v, (value, key) =>
      A11Y_CHOICES[key]
        ? A11Y_CHOICES[key].includes(value)
        : ['string', 'number', 'boolean'].includes(typeof value)
    )
  );
}

function sanitizePracticePrefs(v) {
  if (!isObject(v)) return undefined;
  const out = { ...v };
  dropFieldUnless(out, 'hideTimer', (b) => typeof b === 'boolean');
  return nonEmptyOrUndefined(out);
}

const sanitizeCourse = (v) => (isNonEmptyString(v) ? v : undefined);

const KNOWLEDGE_FILTER_CHOICES = {
  cert: ['all', 'cpacc', 'was'],
  review: ['all', 'unreviewed', 'reviewed'],
  bookmark: ['all', 'bookmarked'],
};

function sanitizeKnowledgeFilters(v) {
  return nonEmptyOrUndefined(
    filterMap(v, (value, key) =>
      KNOWLEDGE_FILTER_CHOICES[key]
        ? KNOWLEDGE_FILTER_CHOICES[key].includes(value)
        : ['string', 'number', 'boolean'].includes(typeof value)
    )
  );
}

/** Merge two `{ [key]: number }` maps, taking the larger value per key. */
function mergeNumberMap(local = {}, incoming = {}) {
  const out = { ...local };
  for (const k of Object.keys(incoming)) out[k] = maxNum(out[k], incoming[k]);
  return out;
}

// --- per-key merge strategies ------------------------------------------------

/** pourcast-stats: take the best of each scalar; concat & cap the history arrays. */
function mergeStats(local, incoming) {
  if (!isObject(incoming)) return local;
  if (!isObject(local)) return incoming;

  const domainStats = { ...(local.domainStats || {}) };
  for (const [id, inStat] of Object.entries(incoming.domainStats || {})) {
    const localHistory = domainStats[id]?.history || [];
    const inHistory = inStat?.history || [];
    domainStats[id] = {
      ...domainStats[id],
      ...inStat,
      history: [...localHistory, ...inHistory].slice(-KEEP_DOMAIN_HISTORY),
    };
  }

  // recentLessons: combine both logs and drop only exact-duplicate entries
  // (same date, domain, and score) so an entry shared by both devices isn't
  // counted twice; two genuine same-day attempts with different scores are
  // distinct activity and both kept. Newest first, capped.
  const seen = new Set();
  const recentLessons = [...(incoming.recentLessons || []), ...(local.recentLessons || [])]
    .filter((l) => {
      const sig = `${l.date}|${l.domainId}|${l.percentage}`;
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, KEEP_RECENT_LESSONS);

  const lastStudyDate =
    [local.lastStudyDate, incoming.lastStudyDate].filter(Boolean).sort().pop() || null;

  return {
    ...local,
    ...incoming,
    version: local.version ?? incoming.version ?? 1,
    xp: maxNum(local.xp, incoming.xp),
    streak: maxNum(local.streak, incoming.streak),
    completedDomains: mergeNumberMap(local.completedDomains, incoming.completedDomains),
    domainStats,
    recentLessons,
    lastStudyDate,
  };
}

/** pourcast-flagged: { course: { questionId: note|null } } — union, prefer a real note. */
function mergeFlagged(local, incoming) {
  if (!isObject(incoming)) return local;
  if (!isObject(local)) return incoming;
  const out = {};
  for (const course of new Set([...Object.keys(local), ...Object.keys(incoming)])) {
    const a = local[course] || {};
    const b = incoming[course] || {};
    const merged = { ...a };
    for (const [qid, note] of Object.entries(b)) {
      merged[qid] = note != null ? note : merged[qid] ?? null;
    }
    out[course] = merged;
  }
  return out;
}

/** pourcast-missed: { course: [ids] } — union the id arrays. */
function mergeMissed(local, incoming) {
  if (!isObject(incoming)) return local;
  if (!isObject(local)) return incoming;
  const out = {};
  for (const course of new Set([...Object.keys(local), ...Object.keys(incoming)])) {
    out[course] = [...new Set([...(local[course] || []), ...(incoming[course] || [])])];
  }
  return out;
}

/**
 * Slug-flag maps ({ slug: true }) such as reviewed-topics and bookmarks — union
 * the two maps so a flag set on either device wins.
 */
function mergeSlugFlags(local, incoming) {
  if (!isObject(incoming)) return local;
  if (!isObject(local)) return incoming;
  // Union of truthy flags only: a key survives when either side has it set to
  // exactly true. This prevents a corrupted incoming `false`/null from clearing a
  // flag already set on this device, matching the "set on either side wins" intent.
  const out = {};
  for (const map of [local, incoming]) {
    for (const [slug, value] of Object.entries(map)) {
      if (value === true) out[slug] = true;
    }
  }
  return out;
}

/**
 * pourcast-practice-history: union attempts by `id` so every completed test stays
 * its own record (never blended). Re-applies the per-course cap (newest kept) and
 * the "full detail only on the newest attempt per course" rule used by the app.
 */
function mergeHistory(local, incoming) {
  const localAttempts = Array.isArray(local?.attempts) ? local.attempts : [];
  const inAttempts = Array.isArray(incoming?.attempts) ? incoming.attempts : [];

  const byId = new Map();
  for (const a of [...localAttempts, ...inAttempts]) {
    if (!a || !a.id) continue;
    const existing = byId.get(a.id);
    // Prefer the copy that still carries review detail.
    if (!existing || (!existing.detail && a.detail)) byId.set(a.id, a);
  }

  const sorted = [...byId.values()].sort((a, b) =>
    String(b.date).localeCompare(String(a.date))
  );

  const perCourseCount = {};
  const newestSeen = new Set();
  const attempts = [];
  for (const a of sorted) {
    perCourseCount[a.courseId] = (perCourseCount[a.courseId] || 0) + 1;
    if (perCourseCount[a.courseId] > MAX_HISTORY_PER_COURSE) continue;
    // Keep detail only on the first (newest) attempt of each course.
    if (a.detail && newestSeen.has(a.courseId)) {
      attempts.push({ ...a, detail: undefined });
    } else {
      attempts.push(a);
      if (a.detail) newestSeen.add(a.courseId);
    }
  }
  return { version: 1, attempts };
}

/**
 * pourcast-practice-session: one in-progress slot per course. If both sides have a
 * live session for the same course, the more-recently-active one wins (two paused
 * exams for one course can't coexist in the current model).
 */
function mergeSessions(local, incoming) {
  const localSlots = isObject(local?.sessions) ? local.sessions : {};
  const inSlots = isObject(incoming?.sessions) ? incoming.sessions : {};
  const activityOf = (s) => num(s?.lastHeartbeatAt) || Date.parse(s?.startedAt || '') || 0;
  const sessions = { ...localSlots };
  for (const [course, inSession] of Object.entries(inSlots)) {
    if (!inSession) continue;
    const current = sessions[course];
    if (!current || activityOf(inSession) > activityOf(current)) {
      sessions[course] = inSession;
    }
  }
  return { version: 1, sessions };
}

/** Scalar / device preference: the imported file simply wins. */
const takeIncoming = (_local, incoming) => incoming;

/**
 * Registry of every exportable key: the shape check for its value and its merge
 * strategy. Keys absent here are ignored on import, so older or newer backup
 * files stay forward-compatible.
 */
const STRATEGIES = {
  'pourcast-stats': { sanitize: sanitizeStats, merge: mergeStats },
  'pourcast-a11y': { sanitize: sanitizeA11y, merge: takeIncoming },
  'pourcast-flagged': { sanitize: sanitizeFlagged, merge: mergeFlagged },
  'pourcast-missed': { sanitize: sanitizeMissed, merge: mergeMissed },
  'pourcast-reviewed-topics': { sanitize: sanitizeSlugFlags, merge: mergeSlugFlags },
  'pourcast-bookmarks': { sanitize: sanitizeSlugFlags, merge: mergeSlugFlags },
  'pourcast-practice-history': { sanitize: sanitizeHistory, merge: mergeHistory },
  'pourcast-practice-session': { sanitize: sanitizeSessions, merge: mergeSessions },
  'pourcast-practice-prefs': { sanitize: sanitizePracticePrefs, merge: takeIncoming },
  'pourcast-course': { sanitize: sanitizeCourse, merge: takeIncoming },
  'pourcast-knowledge-filters': { sanitize: sanitizeKnowledgeFilters, merge: takeIncoming },
};

export const EXPORT_KEYS = Object.keys(STRATEGIES);

/**
 * An import failure whose message is written for the user. DataPanel shows it
 * after "Could not import: ". Any other error gets a generic message instead,
 * so an engine message such as "x is not iterable" never reaches the user.
 */
export class ImportError extends Error {}

/** Name for a downloaded backup file, dated with the device's local date. */
export function backupFilename(d = new Date()) {
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  return `pourcast-backup-${stamp}.json`;
}

function readKey(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Build the export envelope from whatever is currently in localStorage. */
export function gatherExport() {
  const data = {};
  for (const key of EXPORT_KEYS) {
    const value = readKey(key);
    if (value !== undefined) data[key] = value;
  }
  return {
    app: 'pourcast',
    type: ENVELOPE_TYPE,
    version: ENVELOPE_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  };
}

/** Parse + validate an uploaded file's text. Throws an ImportError with a clear message. */
export function parseImport(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportError('the file is not valid JSON');
  }
  if (!isObject(parsed) || parsed.type !== ENVELOPE_TYPE || !isObject(parsed.data)) {
    throw new ImportError('this is not a POURcast backup file');
  }
  return parsed;
}

/**
 * Merge an imported envelope into the device's localStorage. Returns the list of
 * keys that were merged (for the success message). Only touches recognized keys.
 *
 * All or nothing, in two phases:
 * 1. Check, merge and serialize every key without writing. A throw here
 *    leaves storage untouched.
 * 2. Write the results. localStorage has no transactions, so if a write
 *    throws (storage full, storage blocked) the keys already written are put
 *    back to their earlier raw strings, or removed if they did not exist.
 *
 * Throws an ImportError on failure.
 */
export function mergeImport(envelope) {
  const writes = [];
  try {
    for (const [key, raw] of Object.entries(envelope.data)) {
      // Own keys only: "constructor" or "__proto__" in a file must not reach
      // Object.prototype members.
      if (!Object.hasOwn(STRATEGIES, key)) continue;
      const { sanitize, merge } = STRATEGIES[key];
      const incoming = sanitize(raw);
      if (incoming === undefined) continue;
      const result = merge(sanitize(readKey(key)), incoming);
      // JSON.stringify(undefined) is undefined, which would store the literal
      // string "undefined" and corrupt the key. Skip it instead.
      if (result === undefined) continue;
      writes.push([key, JSON.stringify(result)]);
    }
  } catch {
    throw new ImportError('this file has data that POURcast cannot read. Your data was not changed');
  }

  const previous = [];
  try {
    for (const [key, value] of writes) {
      previous.push([key, window.localStorage.getItem(key)]);
      window.localStorage.setItem(key, value);
    }
  } catch {
    let restored = true;
    for (const [key, old] of previous.reverse()) {
      try {
        if (old === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, old);
      } catch {
        restored = false;
      }
    }
    throw new ImportError(
      restored
        ? 'this browser could not save the data. Your data was not changed'
        : 'this browser could not save the data, and some of your data may have changed. Reload the page'
    );
  }
  return writes.map(([key]) => key);
}
