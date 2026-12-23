import { test, expect, type Page } from '@playwright/test';

/** Pops a panel out from its tab's context menu and returns its window. */
async function popout(page: Page, title: string): Promise<Page> {
  await page.locator('[data-tab-id]', { hasText: title }).first().click({ button: 'right' });
  const [win] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('.dock-context-menu-item', { hasText: 'Open in New Window' }).click(),
  ]);
  await expect(win.locator('.dock-popout-window')).toBeVisible();
  return win;
}

test.describe('Popout windows', () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/');
    await page.waitForSelector('.dock-manager-root');
  });
  test.afterEach(() => { expect(errors).toEqual([]); });

  test('header button opens a styled window; its dock button brings the panel back', async ({ page }) => {
    const btn = page.locator('.dock-tab-group button[data-action="popout"]').first();
    const id = await btn.getAttribute('data-panel-id');
    const tab = page.locator(`[role="tab"][data-tab-id="${id}"]`);
    const order = await page.locator('[role="tab"]').evaluateAll(els => els.map(e => e.getAttribute('data-tab-id')));
    const [win] = await Promise.all([page.waitForEvent('popup'), btn.click()]);
    await expect(win.locator('.dock-popout-window')).toBeVisible();
    await expect(tab).toHaveCount(0);

    const style = (p: Page, sel: string) => p.locator(sel).first().evaluate(e => {
      const s = getComputedStyle(e); return [s.getPropertyValue('--dock-bg'), s.fontFamily];
    });
    expect(await style(win, '.dock-popout-window')).toEqual(await style(page, '.dock-manager-root'));
    expect(await win.locator('.dock-popout-content').evaluate(e => e.getBoundingClientRect().height)).toBeGreaterThan(50);

    await page.screenshot({ path: test.info().outputPath('main.png') });
    await win.screenshot({ path: test.info().outputPath('popout.png') });
    const closed = win.waitForEvent('close');
    await win.locator('[data-action="dock-popout"]').click();
    await closed;
    await expect(tab).toHaveCount(1);
    expect(await page.locator('[role="tab"]').evaluateAll(els => els.map(e => e.getAttribute('data-tab-id')))).toEqual(order);
  });

  test('typing works in the window, and React state survives the trip out and back', async ({ page }) => {
    const win = await popout(page, 'Document 2');
    await win.locator('textarea').fill('typed in the popout');
    // The widget renames its panel: state, title bar and window title follow.
    await expect(win.locator('.dock-floating-title')).toHaveText('Document 2 ●');
    await expect(win).toHaveTitle('Document 2 ●');
    await win.locator('[data-action="dock-popout"]').click();
    await expect(page.locator('textarea').filter({ visible: true })).toHaveValue('typed in the popout');
  });

  test('a data grid renders and resizes in the window', async ({ page }) => {
    await page.locator('[data-unpinned-id="dataGridPane"]').hover();
    await page.locator('button[title*="Pin"]').first().click();
    await expect(page.locator('[data-tab-id="dataGridPane"]')).toHaveCount(1);
    const win = await popout(page, 'Vehicles');
    await win.setViewportSize({ width: 900, height: 700 });
    await expect(win.locator('.ag-row').first()).toBeVisible();
    const rowHeight = await win.locator('.ag-row').first().evaluate(e => e.getBoundingClientRect().height);
    expect(rowHeight).toBeGreaterThan(15);
    await expect.poll(() => win.locator('.ag-root-wrapper').evaluate(e => e.getBoundingClientRect().width)).toBeGreaterThan(850);
    await win.screenshot({ path: test.info().outputPath('grid.png') });
  });

  test('a saved layout reopens its popouts', async ({ page }) => {
    await popout(page, 'Document 2');
    await page.locator('button[title="Save layout"]').click();
    await page.reload();
    await page.waitForSelector('.dock-manager-root');
    const [win] = await Promise.all([page.waitForEvent('popup'), page.locator('button[title="Load layout"]').click()]);
    await expect(win.locator('textarea')).toBeVisible();
    await win.close();
    await expect(page.locator('[role="tab"][data-tab-id="doc2"]')).toHaveCount(1);
  });

  test('closing the window docks the panel', async ({ page }) => {
    const id = await page.locator('[role="tab"]').first().getAttribute('data-tab-id');
    const title = (await page.locator('[role="tab"]').first().textContent())!.trim();
    const win = await popout(page, title);
    await expect(page.locator(`[role="tab"][data-tab-id="${id}"]`)).toHaveCount(0);
    await win.close();
    await expect(page.locator(`[role="tab"][data-tab-id="${id}"]`)).toHaveCount(1);
  });

  test('survives a reload of the popout window', async ({ page }) => {
    const title = (await page.locator('[role="tab"]').first().textContent())!.trim();
    const win = await popout(page, title);
    await win.reload();
    await expect(win.locator('.dock-popout-window')).toBeVisible();
    await expect(win.locator('.dock-panel-render-container')).toBeVisible();
    expect(win.isClosed()).toBe(false);
  });

  // The browser removes the listeners of everything still in a window as it unloads.
  test('the panel still answers after its window is reloaded', async ({ page }) => {
    const win = await popout(page, 'Document 2');
    await win.reload();
    await win.locator('textarea').fill('after the reload');
    await expect(win.locator('.dock-floating-title')).toHaveText('Document 2 ●');
    await win.locator('[data-action="dock-popout"]').click();
    await expect(page.locator('textarea').filter({ visible: true })).toHaveValue('after the reload');
  });

  test('the panel still answers after its window is closed', async ({ page }) => {
    const win = await popout(page, 'Document 2');
    await win.close({ runBeforeUnload: true });
    await expect(page.locator('[role="tab"][data-tab-id="doc2"]')).toHaveCount(1);
    await page.locator('textarea').filter({ visible: true }).fill('after the close');
    await expect(page.locator('[role="tab"][data-tab-id="doc2"]')).toContainText('●');
  });

  test('theme changes reach the window', async ({ page }) => {
    const title = (await page.locator('[role="tab"]').first().textContent())!.trim();
    const win = await popout(page, title);
    const bg = () => win.locator('.dock-popout-window').evaluate(e => getComputedStyle(e).getPropertyValue('--dock-bg'));
    const before = await bg();
    await page.locator('select[title="Theme"]').selectOption('mintLight');
    await expect.poll(bg).not.toBe(before);
    await expect(win.locator('.dock-popout-window')).not.toHaveClass(/dark/);
  });

  test('leaving the page closes its popouts', async ({ page }) => {
    const title = (await page.locator('[role="tab"]').first().textContent())!.trim();
    const win = await popout(page, title);
    const closed = win.waitForEvent('close');
    await page.goto('about:blank');
    await closed;
  });

  test('a blocked popup leaves the panel docked', async ({ page }) => {
    await page.evaluate(() => { window.open = () => null; });
    const btn = page.locator('.dock-tab-group button[data-action="popout"]').first();
    const id = await btn.getAttribute('data-panel-id');
    await btn.click();
    await expect(page.locator(`[role="tab"][data-tab-id="${id}"]`)).toHaveCount(1);
  });

  test('a floating panel can be popped out', async ({ page }) => {
    const btn = page.locator('.dock-floating-window button[data-action="popout"]').first();
    const [win] = await Promise.all([page.waitForEvent('popup'), btn.click()]);
    await expect(win.locator('.dock-popout-window')).toBeVisible();
    await expect(page.locator('.dock-floating-window')).toHaveCount(0);
  });

  test('demo toolbar pops the active panel out, docks it again, and reports a blocked popup', async ({ page }) => {
    const tab = page.locator('[role="tab"][data-tab-id="doc1"]');
    await tab.click();
    const button = page.locator('button[title="Open active panel in new window"]');
    const [win] = await Promise.all([page.waitForEvent('popup'), button.click()]);
    await expect(win.locator('textarea')).toBeVisible();
    await expect(tab).toHaveCount(0);
    const closed = win.waitForEvent('close');
    await page.locator('button[title="Dock all popouts"]').click();
    await closed;
    await expect(tab).toHaveCount(1);

    await page.evaluate(() => { window.open = () => null; });
    await button.click();
    await expect(page.getByText('Popup blocked')).toBeVisible();
    await expect(tab).toHaveCount(1);
  });
});
