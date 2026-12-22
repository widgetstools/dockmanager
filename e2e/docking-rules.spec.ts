import { test, expect, type Page } from '@playwright/test';

const tab = (page: Page, id: string) => page.locator(`[role="tab"][data-tab-id="${id}"]`);

async function drag(page: Page, id: string, dx: number, dy: number) {
  const box = (await tab(page, id).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 20 + dx, box.y + dy, { steps: 8 });
}

test.describe('Docking rules', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.dock-manager-root');
  });

  test('the Edge Dock switch hides and shows the edge targets', async ({ page }) => {
    await page.locator('button[title="Edge Dock"]').click();
    await drag(page, 'doc2', 60, 200);
    await expect(page.locator('[data-indicator-target] [data-pos]').first()).toBeVisible();
    await expect(page.locator('[data-edge-pos]')).toHaveCount(0);
    await page.keyboard.press('Escape'); await page.mouse.up();
    await page.locator('button[title="Edge Dock"]').click();
    await drag(page, 'doc2', 60, 200);
    await expect(page.locator('[data-edge-pos]')).toHaveCount(4);
    await page.keyboard.press('Escape'); await page.mouse.up();
  });

  test('a disabled panel cannot be dragged', async ({ page }) => {
    await page.locator('button[title="Toggle disabled"]').click();
    const floating = await page.locator('.dock-floating-window').count();
    await drag(page, 'contentPane2', -40, 120);
    await expect(page.locator('[data-indicator-target]')).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator('.dock-floating-window')).toHaveCount(floating);
  });

  test('a floating panel dropped on an edge docks there in one undo step', async ({ page }) => {
    const bar = (await page.locator('.dock-floating-titlebar').first().boundingBox())!;
    await page.mouse.move(bar.x + 60, bar.y + 10); await page.mouse.down();
    await page.mouse.move(bar.x + 90, bar.y + 40, { steps: 5 });
    const edge = (await page.locator('[data-edge-pos="right"]').boundingBox())!;
    await page.mouse.move(edge.x + 12, edge.y + 12, { steps: 8 }); await page.mouse.up();
    await expect(page.locator('.dock-floating-window')).toHaveCount(0);
    await page.locator('button[title^="Undo"]').click();
    await expect(page.locator('.dock-floating-window')).toHaveCount(1);
  });

  test('Alt+F7 opens the pane navigator, and releasing Alt goes to the panel', async ({ page }) => {
    await tab(page, 'doc1').click();
    await tab(page, 'doc1').focus();
    await page.keyboard.down('Alt'); await page.keyboard.press('F7');
    await expect(page.locator('.dock-pane-navigator-item.active')).toHaveAttribute('data-panel-id', 'doc2');
    await page.keyboard.up('Alt');
    await expect(page.locator('.dock-pane-navigator')).toHaveCount(0);
    await expect(tab(page, 'doc2')).toHaveAttribute('aria-selected', 'true');
  });
});
