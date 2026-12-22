import { test, expect, type Locator } from '@playwright/test';

/** Opacity as seen: an element's own times that of everything around it. */
const seen = (l: Locator) => l.evaluate((e) => {
  let o = 1;
  for (let n: Element | null = e; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
  return Math.round(o * 100) / 100;
});

test('header icons show faintly on hover, and in full under the pointer', async ({ page }) => {
  await page.goto('/');
  const group = page.locator('.dock-tab-group').filter({ has: page.locator('[role="tab"][data-tab-id="doc1"]') });
  const header = group.locator(':scope > .dock-panel-header').first();
  const icons = [header.locator('[data-action="float"]'), header.getByTitle('Run file'), header.getByRole('button', { name: 'Hide header' })];
  const all = async (o: number) => { for (const i of icons) await expect.poll(() => seen(i)).toBe(o); };

  await page.mouse.move(600, 600);
  await all(0);
  await page.locator('[role="tab"][data-tab-id="doc1"]').hover();
  await all(0.35);
  for (const i of icons) { await i.hover(); await expect.poll(() => seen(i)).toBe(1); }

  await page.mouse.move(600, 600);
  await all(0);
  await page.locator('[role="tab"][data-tab-id="doc1"]').focus();
  await page.keyboard.press('Tab');
  await expect.poll(() => seen(icons[0])).toBeGreaterThan(0);

  await page.evaluate(() => document.querySelector<HTMLElement>('.dock-manager-root')!.style.setProperty('--dock-header-icons-idle-opacity', '1'));
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await all(0.35);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 720 } });
  test('header icons stay in view', async ({ page }) => {
    await page.goto('/');
    await expect.poll(() => seen(page.locator('[data-action="float"]').first())).toBe(0.6);
  });
});
