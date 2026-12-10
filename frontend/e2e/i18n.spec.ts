import { expect, test } from '@playwright/test';
import { installFakeBackend } from './panelBackend';

test('switches to English and renders core navigation and page chrome', async ({ page }) => {
  await installFakeBackend(page, 'admin', true, 'zh-CN', 'Example community server');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');

  await page.getByLabel('界面语言', { exact: true }).selectOption('en-US');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(navigation.getByText('Server center', { exact: true })).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Server overview' })).toBeVisible();
  await expect(navigation).not.toContainText(/\p{Script=Han}/u);

  for (const [path, title, section] of [
    ['/dashboard', 'Server overview', 'Online players and system load'],
    ['/monitor', 'Live monitoring', 'Player count history'],
    ['/community-servers', 'Community servers', 'Discoverable servers'],
    ['/backups', 'Backups & restore', 'Backup files'],
    ['/tasks', 'Task queue', 'Recent task runs'],
  ]) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
    await expect(page.getByRole('banner').getByRole('heading', { name: title, exact: true })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: section, exact: true })).toBeVisible();
    if (path === '/community-servers') await expect(main.getByText('Example community server')).toBeVisible();
    await expect(main).not.toContainText(/\p{Script=Han}/u);
  }
});
