import { test, expect } from '@playwright/test';

test.describe('Tab arrows and drag colours', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.dock-manager-root');
  });

  test('an arrow key on a tab shows the next one and keeps the focus on the strip', async ({ page }) => {
    const strip = page.locator('[role="tablist"]').filter({ has: page.locator('[role="tab"]:nth-child(2)') }).first();
    const ids = await strip.locator('[role="tab"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-tab-id')));
    const tab = (id: string | null) => page.locator(`[role="tab"][data-tab-id="${id}"]`);
    await tab(ids[0]).click();
    await tab(ids[0]).focus();
    for (const id of ids.slice(1)) {
      await page.keyboard.press('ArrowRight');
      await expect(tab(id)).toHaveAttribute('aria-selected', 'true');
      await expect(tab(id)).toBeFocused();
    }
  });

  test('the drop markers and the ghost wear the colours of the theme', async ({ page }) => {
    const root = page.locator('.dock-manager-root').first();
    await root.evaluate((el) => { for (const [k, v] of [['primary', '300 100% 40%'], ['text', '120 100% 25%'], ['surface', '60 100% 80%']]) el.style.setProperty(`--dock-${k}`, v); });
    const box = (await page.locator('[role="tab"]').first().boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 160, { steps: 8 });
    const edge = page.locator('[data-edge-pos="right"]');
    await expect(edge).toHaveCSS('color', 'rgb(0, 128, 0)');
    await expect(edge).toHaveCSS('background-color', 'rgba(255, 255, 153, 0.92)');
    const at = (await edge.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 8 });
    await expect(edge).toHaveCSS('color', 'rgb(204, 0, 204)');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.dock-drag-layer')).toHaveCount(0);
  });
});
