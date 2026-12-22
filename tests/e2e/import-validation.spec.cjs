/**
 * Import validation and the route error boundary (issue: reject malformed
 * backup data, and recover when a page cannot render).
 *
 * Every backup goes through the real Data panel file input, so the test covers
 * parseImport, mergeImport, the announcement and the reload exactly as a user
 * triggers them. The four crafted backups are the ones a review run used to
 * blank pages on a production build.
 */
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { waitForTransitions } = require('./settle.cjs');

const THEMES = ['light', 'dark', 'hc-light', 'hc-dark'];
const RECOVERY_HEADING = 'This page cannot be shown';

const envelope = (data) => ({
  app: 'pourcast',
  type: 'pourcast-backup',
  version: 1,
  exportedAt: '2026-12-18T00:00:00.000Z',
  data,
});

/** Start each test from an empty origin on the dashboard. */
async function freshDashboard(page) {
  await page.goto('#/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Every pourcast-* key in localStorage, as raw strings. */
const snapshotStorage = (page) => page.evaluate(() => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith('pourcast-')) out[k] = localStorage.getItem(k);
  }
  return out;
});

const readKey = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);

/** Pick a file in the Data panel. Resolves after the success reload. */
async function importBackup(page, data) {
  await page.getByRole('button', { name: 'Export or import data' }).click();
  const loaded = page.waitForEvent('load');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'pourcast-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(envelope(data))),
  });
  await loaded;
}

/** Pick a file that must fail. Resolves with the assertive announcement. */
async function importBackupExpectingError(page, data) {
  await page.getByRole('button', { name: 'Export or import data' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'pourcast-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(envelope(data))),
  });
  const alert = page.locator('[role="alert"][aria-live="assertive"]');
  await expect(alert).toHaveText(/Could not import/);
  return alert.textContent();
}

function trackPageErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

test.describe('crafted backups import without a blank page', () => {
  test('flag note that is an object', async ({ page }) => {
    const errors = trackPageErrors(page);
    await freshDashboard(page);
    await importBackup(page, {
      'pourcast-flagged': { cpacc: { 101: { evil: true }, 102: 'real note', 103: null } },
    });
    await page.goto('#/flagged/cpacc');
    await expect(page.getByRole('heading', { level: 1, name: 'Flagged Questions — CPACC' })).toBeVisible();
    await expect(page.getByText('real note')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Unflag question/ })).toHaveCount(2);
    expect(await readKey(page, 'pourcast-flagged')).toEqual({ cpacc: { 102: 'real note', 103: null } });
    expect(errors).toEqual([]);
  });

  test('recent lesson with an object percentage', async ({ page }) => {
    const errors = trackPageErrors(page);
    await freshDashboard(page);
    await importBackup(page, {
      'pourcast-stats': {
        version: 1, xp: 50, streak: 1, completedDomains: { cpacc: 0, was: 0 }, domainStats: {},
        lastStudyDate: '2026-12-02',
        recentLessons: [
          { domainId: 'domain1', courseId: 'cpacc', percentage: { x: 1 }, date: '2026-12-01' },
          { domainId: 'domain2', courseId: 'cpacc', percentage: 80, date: '2026-12-02' },
        ],
      },
    });
    await page.goto('#/activity');
    await expect(page.getByRole('heading', { level: 1, name: 'Recent Activity' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'CPACC recent activity' }).getByRole('listitem')).toHaveCount(1);
    const stats = await readKey(page, 'pourcast-stats');
    expect(stats.recentLessons).toEqual([{ domainId: 'domain2', courseId: 'cpacc', percentage: 80, date: '2026-12-02' }]);
    expect(stats.xp).toBe(50);
    expect(errors).toEqual([]);
  });

  test('practice attempt with a malformed detail', async ({ page }) => {
    const errors = trackPageErrors(page);
    await freshDashboard(page);
    await importBackup(page, {
      'pourcast-practice-history': {
        version: 1,
        attempts: [{
          id: 'pt-1-cpacc', courseId: 'cpacc', date: '2026-12-01T10:00:00.000Z',
          score: 1, total: 2, percentage: 50, passed: false,
          perDomain: { domain1: { correct: 1, total: 2 } }, durationUsedSec: 600,
          completed: true, autoSubmitted: false,
          detail: { entries: 'oops', answers: {}, flagged: [], eliminated: {} },
        }],
      },
    });
    await page.goto('#/practice/results/pt-1-cpacc');
    await expect(page.getByRole('heading', { level: 1, name: 'Not passed — 1/2 (50%)' })).toBeVisible();
    await expect(page.getByText('Question-by-question review is only kept')).toBeVisible();
    const history = await readKey(page, 'pourcast-practice-history');
    expect(history.attempts).toHaveLength(1);
    expect(history.attempts[0].detail).toBeUndefined();
    expect(errors).toEqual([]);
  });

  test('missed-question course value that is a number', async ({ page }) => {
    const errors = trackPageErrors(page);
    await freshDashboard(page);
    await importBackup(page, {
      'pourcast-stats': { version: 1, xp: 70, streak: 2, completedDomains: { cpacc: 1, was: 0 }, domainStats: {}, lastStudyDate: '2026-12-02' },
      'pourcast-missed': { cpacc: 5, was: [1001, 1002] },
      'pourcast-bookmarks': { 'medical-model': true },
    });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await readKey(page, 'pourcast-missed')).toEqual({ was: [1001, 1002] });
    expect((await readKey(page, 'pourcast-stats')).xp).toBe(70);
    expect(await readKey(page, 'pourcast-bookmarks')).toEqual({ 'medical-model': true });
    expect(errors).toEqual([]);
  });
});

test.describe('import is all or nothing', () => {
  const backup = {
    'pourcast-stats': { version: 1, xp: 999, streak: 9, completedDomains: { cpacc: 3, was: 3 }, domainStats: {}, lastStudyDate: '2026-12-10' },
    'pourcast-flagged': { cpacc: { 104: 'imported note' } },
    'pourcast-missed': { cpacc: [105] },
    'pourcast-bookmarks': { 'medical-model': true },
  };

  async function seedLocal(page) {
    await page.evaluate(() => {
      localStorage.setItem('pourcast-stats', JSON.stringify({ version: 1, xp: 10, streak: 1, completedDomains: { cpacc: 0, was: 0 }, domainStats: {}, lastStudyDate: '2026-12-01' }));
      localStorage.setItem('pourcast-flagged', JSON.stringify({ cpacc: { 101: 'local note' } }));
    });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  // Throw on the Nth pourcast-* write after the stub is armed.
  const armSetItemFailure = (page, n) => page.evaluate((failOn) => {
    const original = Storage.prototype.setItem;
    let calls = 0;
    Storage.prototype.setItem = function (key, value) {
      if (String(key).startsWith('pourcast-') && ++calls === failOn) {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  }, n);

  for (const failOn of [1, 2, 4]) {
    test(`a write that fails on call ${failOn} leaves every key unchanged`, async ({ page }) => {
      await freshDashboard(page);
      await seedLocal(page);
      const before = await snapshotStorage(page);
      await armSetItemFailure(page, failOn);
      const message = await importBackupExpectingError(page, backup);
      expect(message).toBe('Could not import: this browser could not save the data. Your data was not changed.');
      expect(await snapshotStorage(page)).toEqual(before);
    });
  }

  test('a merge step that throws leaves every key unchanged', async ({ page }) => {
    await freshDashboard(page);
    await seedLocal(page);
    const before = await snapshotStorage(page);
    // The compute phase serializes every merged value before the first write.
    await page.evaluate(() => {
      const original = JSON.stringify;
      let calls = 0;
      JSON.stringify = function (...args) {
        if (++calls === 3) throw new TypeError('boom');
        return original.apply(this, args);
      };
    });
    const message = await importBackupExpectingError(page, backup);
    expect(message).toBe('Could not import: this file has data that POURcast cannot read. Your data was not changed.');
    expect(message).not.toContain('boom');
    expect(await snapshotStorage(page)).toEqual(before);
  });
});

test('a valid backup from the current version merges as before', async ({ page }) => {
  await freshDashboard(page);
  await page.evaluate(() => {
    localStorage.setItem('pourcast-stats', JSON.stringify({
      version: 1, xp: 120, streak: 2, completedDomains: { cpacc: 1, was: 0 },
      domainStats: { domain1: { history: [60, 70] } }, lastStudyDate: '2026-12-05',
      recentLessons: [{ domainId: 'domain1', courseId: 'cpacc', percentage: 70, date: '2026-12-05' }],
    }));
    localStorage.setItem('pourcast-flagged', JSON.stringify({ cpacc: { 101: null }, was: {} }));
    localStorage.setItem('pourcast-missed', JSON.stringify({ cpacc: [101, 102], was: [] }));
    localStorage.setItem('pourcast-reviewed-topics', JSON.stringify({ 'medical-model': true }));
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await importBackup(page, {
    'pourcast-stats': {
      version: 1, xp: 300, streak: 1, completedDomains: { cpacc: 0, was: 2 },
      domainStats: { domain1: { history: [90] }, 'was-domain1': { history: [80] } }, lastStudyDate: '2026-12-07',
      recentLessons: [{ domainId: 'was-domain1', courseId: 'was', percentage: 80, date: '2026-12-07' }],
    },
    'pourcast-flagged': { cpacc: { 101: 'note from laptop', 103: null } },
    'pourcast-missed': { cpacc: [102, 103], was: [1001] },
    'pourcast-reviewed-topics': { 'social-model': true },
    'pourcast-a11y': { theme: 'dark', fontFamily: 'atkinson', fontSize: 'large', letterSpacing: 'default', lineHeight: 'default', underlineLinks: true, reduceMotion: 'system', keyboardShortcuts: false, quizAutoGrade: false },
    'pourcast-course': 'was',
    'pourcast-knowledge-filters': { cert: 'was', review: 'all', bookmark: 'all' },
    'pourcast-practice-prefs': { version: 1, hideTimer: true },
    'pourcast-something-from-the-future': { ignored: true },
    // Names of Object.prototype members are unknown keys too.
    constructor: { a: 1 },
    toString: 'x',
  });
  expect(await page.evaluate(() => [localStorage.getItem('constructor'), localStorage.getItem('toString')])).toEqual([null, null]);
  expect(await readKey(page, 'pourcast-stats')).toEqual({
    version: 1, xp: 300, streak: 2, completedDomains: { cpacc: 1, was: 2 },
    domainStats: { domain1: { history: [60, 70, 90] }, 'was-domain1': { history: [80] } },
    lastStudyDate: '2026-12-07',
    recentLessons: [
      { domainId: 'was-domain1', courseId: 'was', percentage: 80, date: '2026-12-07' },
      { domainId: 'domain1', courseId: 'cpacc', percentage: 70, date: '2026-12-05' },
    ],
  });
  expect(await readKey(page, 'pourcast-flagged')).toEqual({ cpacc: { 101: 'note from laptop', 103: null }, was: {} });
  expect(await readKey(page, 'pourcast-missed')).toEqual({ cpacc: [101, 102, 103], was: [1001] });
  expect(await readKey(page, 'pourcast-reviewed-topics')).toEqual({ 'medical-model': true, 'social-model': true });
  expect((await readKey(page, 'pourcast-a11y')).theme).toBe('dark');
  expect(await readKey(page, 'pourcast-course')).toBe('was');
  expect(await readKey(page, 'pourcast-knowledge-filters')).toEqual({ cert: 'was', review: 'all', bookmark: 'all' });
  expect(await readKey(page, 'pourcast-practice-prefs')).toEqual({ version: 1, hideTimer: true });
  expect(await readKey(page, 'pourcast-something-from-the-future')).toBeNull();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('HTML in a flag note or the theme preference stays text', async ({ page }) => {
  const errors = trackPageErrors(page);
  const payload = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
  await freshDashboard(page);
  await importBackup(page, {
    'pourcast-flagged': { cpacc: { 101: payload } },
    'pourcast-a11y': { theme: `light"><script>window.__pwned=3</script>`, fontSize: 'large' },
  });
  await page.goto('#/flagged/cpacc');
  await expect(page.getByRole('heading', { level: 1, name: 'Flagged Questions — CPACC' })).toBeVisible();
  await expect(page.getByText(payload, { exact: true })).toBeVisible();
  expect(await page.locator('main img').count()).toBe(0);
  const theme = await page.locator('html').getAttribute('data-theme');
  expect(THEMES).toContain(theme);
  await expect(page.locator('html')).toHaveAttribute('data-font-size', 'large');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(errors).toEqual([]);
});

test('preferences with no valid value leave the saved preferences unchanged', async ({ page }) => {
  await freshDashboard(page);
  const saved = {
    'pourcast-a11y': JSON.stringify({ theme: 'dark', fontSize: 'large' }),
    'pourcast-knowledge-filters': JSON.stringify({ cert: 'was', review: 'all', bookmark: 'all' }),
    'pourcast-practice-prefs': JSON.stringify({ hideTimer: true }),
  };
  await page.evaluate((s) => {
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, saved);
  await page.reload();
  await importBackup(page, {
    'pourcast-a11y': { theme: 'neon' },
    'pourcast-knowledge-filters': { cert: 'everything' },
    'pourcast-practice-prefs': { hideTimer: 'yes' },
    // One valid key, so the import succeeds and the page reloads.
    'pourcast-course': 'was',
  });
  const after = await snapshotStorage(page);
  for (const [k, v] of Object.entries(saved)) expect(after[k]).toBe(v);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test.describe('recovery screen', () => {
  // Data the app itself would never write, seeded straight into storage (not
  // through import), so the page throws while rendering.
  const BROKEN = {
    '#/flagged/cpacc': { key: 'pourcast-flagged', value: { cpacc: { 101: { evil: true } } } },
    '#/activity': { key: 'pourcast-stats', value: { version: 1, xp: 0, streak: 0, recentLessons: [{ domainId: { x: 1 }, percentage: 50, date: '2026-12-01' }] } },
    '#/': { key: 'pourcast-stats', value: { version: 1, xp: 0, streak: 0, domainStats: { domain1: { history: 'abc' } } } },
    '#/practice/results/pt-1-cpacc': {
      key: 'pourcast-practice-history',
      value: { version: 1, attempts: [{ id: 'pt-1-cpacc', courseId: 'cpacc', date: '2026-12-01', score: 1, total: 2, percentage: 50, perDomain: {}, detail: { entries: 'oops' } }] },
    },
  };

  async function seedBroken(page, route) {
    const { key, value } = BROKEN[route];
    await page.goto('#/learn');
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key, value });
  }

  for (const route of Object.keys(BROKEN)) {
    test(`a render error shows the recovery screen: ${route}`, async ({ page }) => {
      await seedBroken(page, route);
      // The hash change alone keeps the in-memory state, so reload to read
      // the broken value from storage.
      await page.goto(route);
      await page.reload();
      const heading = page.getByRole('heading', { level: 1, name: RECOVERY_HEADING });
      await expect(heading).toBeVisible();
      await expect(heading).toBeFocused();
      await expect(page.locator('[role="status"][aria-live="polite"]')).toHaveText(/This page cannot be shown/);
      // Header and skip link still work.
      await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
      await expect(page.locator('a.skip-nav')).toHaveCount(1);
    });
  }

  test('focus goes to the heading after in-app navigation too', async ({ page }) => {
    await seedBroken(page, '#/activity');
    await page.reload();
    await page.getByRole('button', { name: 'Your stats' }).click();
    await page.getByRole('link', { name: 'View all activity' }).click();
    const heading = page.getByRole('heading', { level: 1, name: RECOVERY_HEADING });
    await expect(heading).toBeFocused();
  });

  test('a route change clears the error', async ({ page }) => {
    await seedBroken(page, '#/flagged/cpacc');
    await page.goto('#/flagged/cpacc');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: RECOVERY_HEADING })).toBeVisible();
    await page.getByRole('link', { name: 'The Study Shelf' }).click();
    await expect(page.getByRole('heading', { level: 1, name: RECOVERY_HEADING })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'The Study Shelf' })).toBeVisible();
  });

  test('"Go to dashboard" leaves the broken page', async ({ page }) => {
    await seedBroken(page, '#/flagged/cpacc');
    await page.goto('#/flagged/cpacc');
    await page.reload();
    await page.getByRole('link', { name: 'Go to dashboard' }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'IAAP CPACC' })).toBeVisible();
  });

  test('reset needs confirmation and clears only this area', async ({ page }) => {
    await seedBroken(page, '#/flagged/cpacc');
    await page.evaluate(() => localStorage.setItem('pourcast-bookmarks', JSON.stringify({ 'medical-model': true })));
    await page.goto('#/flagged/cpacc');
    await page.reload();
    await page.getByRole('button', { name: /^Reset/ }).click();
    const cancel = page.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeFocused();
    await cancel.click();
    expect(await readKey(page, 'pourcast-flagged')).not.toBeNull();
    await page.getByRole('button', { name: /^Reset/ }).click();
    const loaded = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Yes, reset' }).click();
    await loaded;
    await expect(page.getByRole('heading', { level: 1, name: 'Flagged Questions — CPACC' })).toBeVisible();
    expect(await readKey(page, 'pourcast-flagged')).toEqual({});
    expect(await readKey(page, 'pourcast-bookmarks')).toEqual({ 'medical-model': true });
  });

  test('recovery screen passes axe in all four themes', async ({ page }) => {
    for (const theme of THEMES) {
      await seedBroken(page, '#/flagged/cpacc');
      await page.evaluate((t) => localStorage.setItem('pourcast-a11y', JSON.stringify({ theme: t })), theme);
      await page.goto('#/flagged/cpacc');
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: RECOVERY_HEADING })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const scan = async (label) => {
        await waitForTransitions(page);
        const run = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
          .analyze();
        const violations = run.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
        expect(violations, `${theme} ${label}`).toEqual([]);
      };
      await scan('initial');
      await page.getByRole('button', { name: /^Reset/ }).click();
      await scan('confirming reset');
    }
  });
});

test.describe('a route chunk that cannot load', () => {
  // Offline, or an old tab after a deploy replaced the chunk files. Saved
  // data is fine, so the screen must offer Reload, never a data reset.
  const LOAD_HEADING = 'This page could not load';
  const CHUNKS = { '#/learn': 'KnowledgeHome', '#/practice': 'PracticeLayout' };

  for (const [route, chunk] of Object.entries(CHUNKS)) {
    test(`a failed ${chunk} chunk shows "could not load" with no reset: ${route}`, async ({ page }) => {
      await freshDashboard(page);
      await page.route(`**/assets/${chunk}-*.js`, (r) => r.abort());
      await page.goto(route);
      const heading = page.getByRole('heading', { level: 1, name: LOAD_HEADING });
      await expect(heading).toBeVisible();
      await expect(heading).toBeFocused();
      await expect(page.locator('[role="status"][aria-live="polite"]')).toHaveText(/This page could not load/);
      await expect(page.getByRole('button', { name: /^Reset/ })).toHaveCount(0);
      await expect(page.getByText(/may be damaged/)).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();

      // Back online: Reload renders the page.
      await page.unroute(`**/assets/${chunk}-*.js`);
      await page.getByRole('button', { name: 'Reload page' }).click();
      await expect(page.getByRole('heading', { level: 1, name: LOAD_HEADING })).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });
  }

  test('"could not load" screen passes axe in all four themes', async ({ page }) => {
    for (const theme of THEMES) {
      await freshDashboard(page);
      await page.evaluate((t) => localStorage.setItem('pourcast-a11y', JSON.stringify({ theme: t })), theme);
      await page.reload();
      await page.route('**/assets/KnowledgeHome-*.js', (r) => r.abort());
      await page.goto('#/learn');
      await expect(page.getByRole('heading', { level: 1, name: LOAD_HEADING })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await waitForTransitions(page);
      const run = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
        .analyze();
      const violations = run.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      expect(violations, theme).toEqual([]);
      await page.unroute('**/assets/KnowledgeHome-*.js');
    }
  });
});
