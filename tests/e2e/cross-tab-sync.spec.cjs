/**
 * Cross-tab sync for useLocalStorage (run with the sweep: npm run test:qa).
 *
 * Two pages in ONE browser context share localStorage and receive each other's
 * `storage` events, like two tabs of the same browser. Each test opens both
 * pages before either one changes anything, so tab B always starts with a copy
 * of the state that is stale by the time tab A writes.
 *
 * Every page counts its own localStorage.setItem calls per key
 * (window.__writes), so the tests can prove that applying another tab's value
 * never writes it back (no ping-pong between tabs).
 */
const { test, expect } = require('@playwright/test');

const STATS = 'pourcast-stats';
const SESSION = 'pourcast-practice-session';
const HISTORY = 'pourcast-practice-history';

// Count writes per key, and let a test hold back this page's storage events
// (window.__holdStorage = true) and release them later (window.__releaseStorage()),
// to stand in for an event that has not been delivered yet.
const INIT_SCRIPT = () => {
  window.__writes = {};
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (this === window.localStorage) window.__writes[key] = (window.__writes[key] || 0) + 1;
    return setItem.call(this, key, value);
  };
  window.__holdStorage = false;
  const held = [];
  const wrappers = new Map();
  const add = window.addEventListener;
  const remove = window.removeEventListener;
  window.addEventListener = function (type, fn, opts) {
    if (type !== 'storage' || typeof fn !== 'function') return add.call(this, type, fn, opts);
    const wrapped = (e) => (window.__holdStorage ? held.push(() => fn(e)) : fn(e));
    wrappers.set(fn, wrapped);
    return add.call(this, type, wrapped, opts);
  };
  window.removeEventListener = function (type, fn, opts) {
    if (type === 'storage' && wrappers.has(fn)) return remove.call(this, type, wrappers.get(fn), opts);
    return remove.call(this, type, fn, opts);
  };
  window.__releaseStorage = () => {
    window.__holdStorage = false;
    held.splice(0).forEach((run) => run());
  };
};

async function openTabs(browser, { clock = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(INIT_SCRIPT);
  const errors = [];
  const open = async (name) => {
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(`${name}: ${err.message}`));
    if (clock) await page.clock.install({ time: new Date('2026-12-18T10:00:00') });
    return page;
  };
  const a = await open('A');
  const b = await open('B');
  return { context, a, b, errors };
}

const readKey = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
const writes = (page, key) => page.evaluate((k) => window.__writes[k] || 0, key);

async function finishQuiz(page, domainId) {
  await page.goto(`#/quiz/${domainId}`);
  await page.waitForTimeout(400);
  for (let i = 0; i < 10; i++) {
    const radio = page.locator('label.quiz-option').first();
    await radio.click();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
  }
  await expect(page).toHaveURL(/#\/results/);
}

// The visible CPACC tabpanel's card for a domain, by its heading.
const domainCard = (page, title) =>
  page.locator('[role="tabpanel"]:not([hidden]) a').filter({ has: page.getByRole('heading', { name: title }) });

test('quizzes finished in two tabs both count, in both tabs and after a reload', async ({ browser }) => {
  const { context, a, b, errors } = await openTabs(browser);
  await a.goto('#/');
  await b.goto('#/');
  await a.waitForTimeout(400);

  await finishQuiz(a, 'domain1');
  // Tab B mounted before A's quiz finished, so its first copy of the stats is stale.
  await finishQuiz(b, 'domain2');

  for (const page of [a, b]) {
    await page.goto('#/');
    await expect(domainCard(page, /Disabilities, Barriers/)).toContainText('1 attempt');
    await expect(domainCard(page, /Accessibility & Universal Design/)).toContainText('1 attempt');
  }
  await a.reload();
  await expect(domainCard(a, /Disabilities, Barriers/)).toContainText('1 attempt');
  await expect(domainCard(a, /Accessibility & Universal Design/)).toContainText('1 attempt');
  const stats = await readKey(a, STATS);
  expect(Object.keys(stats.domainStats).sort()).toEqual(['domain1', 'domain2']);
  expect(stats.recentLessons).toHaveLength(2);
  expect(errors).toEqual([]);
  await context.close();
});

test('a flag set in one tab shows in the other without a reload', async ({ browser }) => {
  const { context, a, b, errors } = await openTabs(browser);
  await b.goto('#/');
  await a.goto('#/quiz/domain1');
  await a.waitForTimeout(400);
  const flaggedSection = b.locator('[role="tabpanel"]:not([hidden]) section[aria-label="Flagged questions review"]');
  await expect(flaggedSection).toHaveCount(0);
  const bWritesBefore = await writes(b, 'pourcast-flagged');

  await a.locator('label.quiz-option').first().click();
  await a.getByRole('button', { name: 'Check answer' }).click();
  await a.getByRole('button', { name: 'Flag this question' }).click();
  await expect(flaggedSection).toHaveCount(1);
  await expect(flaggedSection).toContainText('1');

  await a.getByRole('button', { name: 'Flagged' }).click();
  await expect(flaggedSection).toHaveCount(0);
  // B took both values from A and wrote neither back.
  expect(await writes(b, 'pourcast-flagged')).toBe(bWritesBefore);
  expect(errors).toEqual([]);
  await context.close();
});

test('a theme change in one tab changes the other tab', async ({ browser }) => {
  const { context, a, b, errors } = await openTabs(browser);
  await a.goto('#/');
  await b.goto('#/learn');
  await a.waitForTimeout(400);
  const themeOf = (page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  expect(await themeOf(b)).toBe('light');

  await a.getByRole('button', { name: 'Accessibility settings' }).click();
  await a.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect.poll(() => themeOf(b)).toBe('dark');
  await a.getByRole('button', { name: 'High Contrast Light', exact: true }).click();
  await expect.poll(() => themeOf(b)).toBe('hc-light');
  expect(await writes(b, 'pourcast-a11y')).toBe(0);

  // A third tab opened now reads the stored value and writes nothing over it.
  const c = await context.newPage();
  await c.goto('#/');
  await c.waitForTimeout(400);
  expect(await themeOf(c)).toBe('hc-light');
  expect(await writes(c, 'pourcast-a11y')).toBe(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('clearing storage in another tab resets this tab to the initial values', async ({ browser }) => {
  const { context, a, b, errors } = await openTabs(browser);
  await finishQuiz(a, 'domain1');
  await a.getByRole('button', { name: 'Accessibility settings' }).click();
  await a.getByRole('button', { name: 'Dark', exact: true }).click();
  await b.goto('#/');
  await expect(domainCard(b, /Disabilities, Barriers/)).toContainText('1 attempt');
  expect(await b.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');

  await a.evaluate(() => localStorage.clear());

  await expect(domainCard(b, /Disabilities, Barriers/)).toContainText('Start studying');
  await expect.poll(() => b.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light');
  // B applied the reset without writing the old values back.
  expect(await a.evaluate(() => localStorage.length)).toBe(0);

  // Tab A got no event for its own clear(). Its next update starts from the
  // initial value, not from its stale copy, so the cleared progress stays gone.
  await finishQuiz(a, 'domain2');
  const stats = await readKey(a, STATS);
  expect(Object.keys(stats.domainStats)).toEqual(['domain2']);
  await expect(domainCard(b, /Accessibility & Universal Design/)).toContainText('1 attempt');
  await expect(domainCard(b, /Disabilities, Barriers/)).toContainText('Start studying');
  expect(errors).toEqual([]);
  await context.close();
});

test('invalid JSON written by another tab does not crash this tab', async ({ browser }) => {
  const { context, a, b, errors } = await openTabs(browser);
  await finishQuiz(a, 'domain1');
  await a.getByRole('button', { name: 'Accessibility settings' }).click();
  await a.getByRole('button', { name: 'Dark', exact: true }).click();
  await b.goto('#/');
  await expect(domainCard(b, /Disabilities, Barriers/)).toContainText('1 attempt');

  await a.evaluate(() => {
    localStorage.setItem('pourcast-stats', '{not json');
    localStorage.setItem('pourcast-a11y', 'undefined');
    localStorage.setItem('pourcast-flagged', '[[[');
  });
  await b.waitForTimeout(300);
  // B keeps what it had.
  await expect(domainCard(b, /Disabilities, Barriers/)).toContainText('1 attempt');
  expect(await b.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
  await expect(b.getByRole('heading', { level: 1 })).toBeVisible();

  // B's next update replaces the bad value with valid JSON.
  await finishQuiz(b, 'domain2');
  const stats = await readKey(b, STATS);
  expect(Object.keys(stats.domainStats).sort()).toEqual(['domain1', 'domain2']);
  expect(errors).toEqual([]);
  await context.close();
});

// --- Mock exam -----------------------------------------------------------------

async function bothOnActiveExam(a, b) {
  await a.goto('#/practice');
  await a.getByRole('button', { name: 'Start mock exam' }).first().click();
  await expect(a.getByRole('button', { name: 'Pause' })).toBeVisible();
  // Opening the mock exam area in a second tab runs crash recovery there,
  // which pauses the session that is "active" in storage. Both tabs show the
  // pause; resuming in either one resumes it for both.
  await b.goto('#/practice/test/cpacc');
  await expect(b.getByRole('button', { name: 'Resume test' })).toBeVisible();
  await expect(a.getByRole('button', { name: 'Resume test' })).toBeVisible();
  await a.getByRole('button', { name: 'Resume test' }).click();
  await expect(b.getByRole('button', { name: 'Pause' })).toBeVisible();
}

test('mock exam open in two tabs: answers merge and heartbeats do not loop', async ({ browser }) => {
  const { context, a, b, errors } = await openTabs(browser, { clock: true });
  await bothOnActiveExam(a, b);

  await a.locator('label.practice-option').first().click();
  await b.getByRole('button', { name: 'Next' }).click();
  await expect(a.locator('main').getByText(/Question 2 of 100/)).toBeVisible();
  await b.locator('label.practice-option').nth(1).click();
  await expect(a.getByRole('button', { name: /All questions \(2\/100 answered\)/ })).toBeVisible();
  const session = (await readKey(a, SESSION)).sessions.cpacc;
  expect(Object.keys(session.answers)).toHaveLength(2);
  expect(session.status).toBe('active');

  // The fake clock belongs to the whole context, so a minute passes in both
  // tabs. Each runs its own heartbeat (one per 15 s), so each writes at most
  // 4 times (fewer when its heartbeat string matches what the other tab just
  // stored). Taking the other tab's heartbeat never adds a write.
  const aBefore = await writes(a, SESSION);
  const bBefore = await writes(b, SESSION);
  await a.clock.runFor(60 * 1000);
  await a.waitForTimeout(500);
  const aDelta = (await writes(a, SESSION)) - aBefore;
  const bDelta = (await writes(b, SESSION)) - bBefore;
  expect(aDelta).toBeLessThanOrEqual(4);
  expect(bDelta).toBeLessThanOrEqual(4);
  expect(aDelta + bDelta).toBeGreaterThanOrEqual(4);
  // Quiet afterwards: no write without a timer firing.
  await a.waitForTimeout(1000);
  expect(await writes(a, SESSION)).toBe(aBefore + aDelta);
  expect(await writes(b, SESSION)).toBe(bBefore + bDelta);

  const after = (await readKey(a, SESSION)).sessions.cpacc;
  expect(after.id).toBe(session.id);
  expect(after.answers).toEqual(session.answers);
  expect(errors).toEqual([]);
  await context.close();
});

// Tab A submits the exam while tab B has not heard about it yet (its storage
// events are held back), so B still shows the exam as running. Then B
// finishes the same exam too. Only A's attempt may be recorded.
for (const [how, finishInB] of [
  ['submits it', async (b) => {
    await b.getByRole('button', { name: 'Submit', exact: true }).click();
    await b.getByRole('button', { name: 'Submit test' }).click();
  }],
  ['runs out of time', async (b) => {
    await b.clock.fastForward('02:01:00');
  }],
]) {
  test(`a mock exam submitted in one tab is not recorded again when the other tab ${how}`, async ({ browser }) => {
    const { context, a, b, errors } = await openTabs(browser, { clock: true });
    await bothOnActiveExam(a, b);
    await a.locator('label.practice-option').first().click();
    await expect.poll(async () => Object.keys((await readKey(b, SESSION)).sessions.cpacc.answers).length).toBe(1);
    const xpBefore = (await readKey(a, STATS))?.xp || 0;
    const bHistoryWrites = await writes(b, HISTORY);

    await b.evaluate(() => { window.__holdStorage = true; });
    await a.getByRole('button', { name: 'Submit', exact: true }).click();
    await a.getByRole('button', { name: 'Submit test' }).click();
    await expect(a).toHaveURL(/#\/practice\/results\//);
    // B's copy of storage has the cleared session; its React state does not.
    await expect.poll(async () => (await readKey(b, SESSION)).sessions.cpacc).toBeNull();
    await expect(b.getByRole('button', { name: 'Pause' })).toBeVisible();

    await finishInB(b);
    await expect(b).toHaveURL(/#\/practice$/);
    await b.evaluate(() => window.__releaseStorage());
    await b.waitForTimeout(300);

    const history = await readKey(a, HISTORY);
    expect(history.attempts).toHaveLength(1);
    expect((await readKey(a, SESSION)).sessions.cpacc).toBeNull();
    const stats = await readKey(a, STATS);
    expect(stats.xp - xpBefore).toBe(history.attempts[0].score * 10);
    expect(await writes(b, HISTORY)).toBe(bHistoryWrites);
    expect(errors).toEqual([]);
    await context.close();
  });
}
