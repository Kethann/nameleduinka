/** Creator steps are tabs: open the tab (and any folds) holding an element before clicking it, like a person would. */
const STEP_TAB = { 'Target image': 'Picture', 'Reveal media': 'Layers', Look: 'Look', 'Save and projects': 'Save' };
export async function reveal(page, handle) {
  const label = await handle.evaluate((el, tabs) => {
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])') ?? null) d.open = true;
    const step = el.parentElement?.closest('[hidden]');
    return step ? tabs[step.getAttribute('aria-label')] ?? null : null;
  }, STEP_TAB);
  if (label) await page.click(`.lpv-step-nav button::-p-text(${label})`);
}
export async function revealClick(page, selector) {
  const handle = await page.waitForSelector(selector);
  await reveal(page, handle);
  await handle.click();
}
