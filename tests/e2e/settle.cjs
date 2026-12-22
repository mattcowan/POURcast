/**
 * Wait until no CSS transition is running on the page.
 *
 * The saved theme is applied after the first paint, so links and buttons with
 * `transition-colors` fade from the light theme's colors to the saved theme's.
 * An axe scan during that fade measures light-theme text on the new
 * background and reports a contrast failure that the settled page does not have.
 * Call this after the theme is applied and before axe runs.
 */
async function waitForTransitions(page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => !(a instanceof CSSTransition) || a.playState === 'finished')
  );
}

module.exports = { waitForTransitions };
