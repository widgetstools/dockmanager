import { test, expect } from '@playwright/test';

test('a header with several tabs can be hidden, and a dropdown switches tabs', async ({ page }) => {
  await page.goto('/');
  const group = page.locator('.dock-tab-group').filter({ has: page.locator('[role="tab"][data-tab-id="doc1"]') });
  const header = group.locator(':scope > .dock-panel-header').first();
  await header.hover();
  await header.getByRole('button', { name: 'Hide header' }).click();
  await expect(header).toBeHidden();
  await page.mouse.move(600, 600);

  const switcher = group.locator('.dock-tab-switcher');
  await switcher.hover();
  await switcher.click();
  const menu = page.locator('.dock-tab-overflow-menu');
  const surface = (el: Element) => getComputedStyle(el).getPropertyValue('--dock-surface').trim();
  expect(await menu.evaluate(surface)).toBe(await group.evaluate(surface));
  await menu.getByRole('menuitem', { name: 'Document 2' }).click();
  await expect(menu).toHaveCount(0);
  await expect(group).toHaveAttribute('data-panel-id', 'doc2');
  await expect(header).toBeHidden();

  // The rest of the top edge still brings the header back.
  const box = (await group.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 6);
  await expect(header).toBeVisible();
  await expect(switcher).toHaveCount(0);
});

test('the demo toolbar hides and shows the active header', async ({ page }) => {
  await page.goto('/');
  await page.locator('[role="tab"][data-tab-id="doc1"]').click();
  const toggle = page.getByTitle('Hide/show active header');
  await toggle.click();
  await expect(page.locator('.dock-tab-switcher')).toBeVisible();
  await toggle.click();
  await expect(page.locator('.dock-tab-switcher')).toHaveCount(0);
});
