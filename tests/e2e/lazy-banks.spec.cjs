/**
 * On-demand question banks (run with the sweep: npm run test:qa).
 *
 * The banks are separate chunks (src/data/questions/loadBanks.js). These
 * checks slow the bank requests down so the loading state is always seen,
 * and pin what must not change: the loading state is announced, focus lands
 * on the page heading (not the loading text) once the bank arrives, the
 * routes that rebuild state from storage work after a reload, the
 * dashboard preloads only the active course's banks, and a bank that cannot
 * load shows an error state with a Reload button.
 */
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { waitForTransitions } = require('./settle.cjs');

const BANK_CHUNK = /\/assets\/(cpacc|was)-domain\d-[^/]+\.js$/;

async function slowBanks(page, ms) {
  const requested = [];
  await page.route(BANK_CHUNK, async (route) => {
    requested.push(route.request().url().split('/').pop());
    await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
  return requested;
}

async function recordLiveRegion(page) {
  await page.addInitScript(() => {
    window.__live = [];
    const hook = () => {
      const region = document.querySelector('[role="status"][aria-live="polite"]');
      if (!region) return requestAnimationFrame(hook);
      new MutationObserver(() => {
        if (region.textContent) window.__live.push(region.textContent);
      }).observe(region, { childList: true, characterData: true, subtree: true });
    };
    document.addEventListener('DOMContentLoaded', hook);
  });
}

test('the dashboard preloads only the active course banks', async ({ page }) => {
  const requested = await slowBanks(page, 0);
  await page.addInitScript(() => localStorage.setItem('pourcast-course', JSON.stringify('was')));
  await page.goto('#/');
  await expect(page.getByRole('heading', { level: 1, name: 'IAAP WAS' })).toBeVisible();
  await expect.poll(() => requested.length, { timeout: 5000 }).toBe(3);
  await page.waitForTimeout(500);
  expect(requested.sort()).toEqual(expect.arrayContaining([expect.stringMatching(/^was-domain1-/), expect.stringMatching(/^was-domain2-/), expect.stringMatching(/^was-domain3-/)]));
  expect(requested).toHaveLength(3);
});

test('slow bank: loading state is announced, then focus goes to the question heading', async ({ page }) => {
  await recordLiveRegion(page);
  await slowBanks(page, 1500);
  await page.goto('#/');
  await page.getByRole('link', { name: /Disabilities, Barriers/ }).click();
  await expect(page.locator('main')).toContainText('Loading questions...');
  await expect(page.locator('main').getByText('Question 1 of 10')).toBeVisible({ timeout: 10000 });
  await expect.poll(() => page.evaluate(() => document.activeElement.tagName)).toBe('H2');
  const live = await page.evaluate(() => window.__live);
  expect(live).toContain('Loading questions...');
});

test('slow bank: the flagged page focuses its heading once the questions arrive', async ({ page }) => {
  await page.goto('#/');
  await page.evaluate(() => localStorage.setItem('pourcast-flagged', JSON.stringify({ cpacc: { 101: null, 201: 'note' } })));
  await slowBanks(page, 1500);
  await page.reload();
  await page.getByRole('button', { name: /Flagged Questions/ }).click();
  await expect(page.locator('main')).toContainText('Loading questions...');
  const heading = page.getByRole('heading', { level: 1, name: /Flagged Questions/ });
  await expect(heading).toBeFocused({ timeout: 10000 });
  await expect(page.locator('main ul > li')).toHaveCount(2);
  await page.evaluate(() => localStorage.removeItem('pourcast-flagged'));
});

test('a bank that cannot load shows the error state, and Reload recovers', async ({ page }) => {
  await recordLiveRegion(page);
  await page.route(BANK_CHUNK, (route) => route.abort());
  await page.goto('#/');
  await page.getByRole('link', { name: /Disabilities, Barriers/ }).click();
  const heading = page.getByRole('heading', { level: 1, name: 'The questions could not load' });
  await expect(heading).toBeFocused({ timeout: 10000 });
  await expect.poll(() => page.evaluate(() => window.__live)).toContain('The questions could not load.');
  await page.unroute(BANK_CHUNK);
  await page.getByRole('button', { name: 'Reload page' }).click();
  await expect(page.locator('main').getByText('Question 1 of 10')).toBeVisible({ timeout: 10000 });
});

test('the bank error state passes axe in all four themes', async ({ page }) => {
  await page.route(BANK_CHUNK, (route) => route.abort());
  await page.goto('#/');
  for (const theme of ['light', 'dark', 'hc-light', 'hc-dark']) {
    await page.evaluate((t) => localStorage.setItem('pourcast-a11y', JSON.stringify({ theme: t })), theme);
    await page.goto('#/quiz/domain1');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'The questions could not load' })).toBeVisible({ timeout: 10000 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await waitForTransitions(page);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
    expect(violations.map((v) => `${theme}: ${v.id}`)).toEqual([]);
  }
});

test('a reload on the missed-questions review rebuilds the review', async ({ page }) => {
  // Seed before the app reads storage: the first load is the "reload" here.
  await page.addInitScript(() => localStorage.setItem('pourcast-missed', JSON.stringify({ cpacc: [101, 102, 201] })));
  await page.goto('#/quiz/review-cpacc');
  await page.reload();
  await expect(page.locator('main').getByText('Question 1 of 3')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('h1')).toHaveText('Missed Questions Review');
});

test('a reload on a mock exam results page shows the reviewed questions', async ({ page }) => {
  const attempt = {
    id: 'pt-1-cpacc', courseId: 'cpacc', date: new Date().toISOString(), score: 1, total: 2, percentage: 50, passed: false,
    perDomain: { domain1: { correct: 1, total: 1 }, domain2: { correct: 0, total: 1 } }, durationUsedSec: 60, completed: true, autoSubmitted: false,
    detail: { entries: [{ qid: 101, domainId: 'domain1', optionOrder: [0, 1, 2, 3] }, { qid: 201, domainId: 'domain2', optionOrder: [0, 1, 2, 3] }], answers: { 101: 0 }, flagged: [], eliminated: {} },
  };
  await page.goto('#/');
  await page.evaluate((a) => localStorage.setItem('pourcast-practice-history', JSON.stringify({ version: 1, attempts: [a] })), attempt);
  await slowBanks(page, 1000);
  await page.goto('#/practice/results/pt-1-cpacc');
  await page.reload();
  await expect(page.locator('main')).toContainText('Which model of disability', { timeout: 10000 });
  await page.evaluate(() => localStorage.removeItem('pourcast-practice-history'));
});
