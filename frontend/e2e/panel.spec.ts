import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { installFakeBackend } from './panelBackend';

test('logs in with a server session cookie and sends no legacy bearer auth', async ({ page }) => {
  const backend = await installFakeBackend(page, 'admin', false);
  await page.goto('/dashboard');
  const username = page.getByLabel('用户名');
  const password = page.getByLabel('密码');
  await expect(username).toHaveCSS('padding-left', '36px');
  await expect(password).toHaveCSS('padding-left', '36px');
  await username.fill('admin');
  await password.fill('strong-password-123');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '服务器总览' })).toBeVisible();
  expect(backend.loginBody()).toEqual({ username: 'admin', password: 'strong-password-123' });
  expect(backend.authorization()).toBe('');
  await expect.poll(async () => {
    const cookie = (await page.context().cookies()).find((item) => item.name === 'palpanel_session');
    return cookie?.value;
  }).toBe('e2e-session');
});

test('viewer session cannot see the world reset command', async ({ page }) => {
  await installFakeBackend(page, 'viewer');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: '服务器总览' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重置世界' })).toHaveCount(0);
});

test('player pages consume the backend registry and show stale REST state', async ({ page }) => {
  const backend = await installFakeBackend(page);

  await page.goto('/player-center');
  await expect(page.getByRole('button', { name: 'RegistryTester 离线' })).toHaveCount(1);
  await expect(page.getByText(/官方 REST 在线状态暂不可用/)).toBeVisible();
  expect(backend.requestedPaths()).not.toContain('/api/security/paldefender/gm/players');

  await page.goto('/players');
  await expect(page.getByRole('row', { name: /RegistryTester/ })).toBeVisible();
  await expect(page.getByText('历史存档视图，不叠加实时在线状态')).toBeVisible();
  await expect(page.getByText(/官方 REST 在线状态暂不可用/)).toHaveCount(0);
  await expect(page.getByRole('cell', { name: '离线' })).toBeVisible();
});

test('pages remain renderable while the backend temporarily returns 502', async ({ page }) => {
  const backend = await installFakeBackend(page);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  backend.setBackendUnavailable(true);

  for (const path of ['/setup', '/dashboard', '/tasks', '/settings', '/mods', '/backups']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('页面加载失败')).toHaveCount(0);
  }
  expect(pageErrors).toEqual([]);
});

test('desktop shell follows the main branch layout without horizontal overflow', async ({ page }) => {
  test.setTimeout(120_000);
  await installFakeBackend(page);
  const routes = ['/setup', '/dashboard', '/player-center', '/backups'] as const;
  for (const width of [757, 899, 900, 960, 1023, 1024, 1440, 1864]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of routes) {
      await page.goto(path);
      await page.locator('#app-main > div').waitFor({ state: 'attached' });
      const layout = await page.evaluate(() => {
        const header = document.querySelector('.pp-topbar__inner')?.getBoundingClientRect();
        const content = document.querySelector('#app-main > div')?.getBoundingClientRect();
        const shell = document.querySelector('.pp-shell__content')?.getBoundingClientRect();
        const rail = document.querySelector('.pp-rail')?.getBoundingClientRect();
        const sidebar = document.querySelector('.pp-shell__sidebar');
        const mobileActions = document.querySelector('.pp-mobile-actions');
        return {
          header: header && { x: header.x, width: header.width },
          content: content && { x: content.x, width: content.width },
          shell: shell && { x: shell.x, width: shell.width },
          rail: rail && { right: rail.right, width: rail.width },
          sidebarDisplay: sidebar ? window.getComputedStyle(sidebar).display : 'none',
          mobileActionsDisplay: mobileActions ? window.getComputedStyle(mobileActions).display : 'none',
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(layout.header).not.toBeNull();
      expect(layout.content).not.toBeNull();
      expect(layout.shell).not.toBeNull();
      expect((layout.header?.width ?? 0)).toBeGreaterThan(0);
      expect((layout.content?.width ?? 0)).toBeGreaterThan(0);
      if (width >= 900) {
        expect(layout.sidebarDisplay).toBe('block');
        expect(layout.mobileActionsDisplay).toBe('none');
        expect(layout.rail).not.toBeNull();
        expect((layout.rail?.width ?? 0)).toBeGreaterThan(0);
        expect(Math.abs((layout.rail?.right ?? 0) - (layout.shell?.x ?? 0))).toBeLessThanOrEqual(1);
      } else {
        expect(layout.sidebarDisplay).toBe('none');
      }
      expect((layout.header?.width ?? 0)).toBeLessThanOrEqual((layout.shell?.width ?? 0) + 1);
      expect((layout.content?.width ?? 0)).toBeLessThanOrEqual((layout.shell?.width ?? 0) + 1);
      expect(layout.overflow).toBeLessThanOrEqual(1);
    }
  }
});

test('server center keeps the main branch grouping and community servers stay available', async ({ page }) => {
  await installFakeBackend(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');

  const navigation = page.getByRole('navigation', { name: '主导航' });
  const serverCenter = navigation.getByRole('button', { name: '服务器中心' });
  await expect(serverCenter).toHaveAttribute('aria-expanded', 'true');
  const serverSubmenu = serverCenter.locator('xpath=following-sibling::*[1]');
  await expect(serverSubmenu.getByRole('link')).toHaveCount(2);
  await expect(serverSubmenu.getByRole('link', { name: '服务器总览' })).toBeVisible();
  await expect(serverSubmenu.getByRole('link', { name: '实时监控' })).toBeVisible();
  await expect(serverSubmenu.getByRole('link', { name: '社区服务器' })).toHaveCount(0);
  await expect(navigation.locator('a.pp-nav__item[href="/community-servers"]')).toBeVisible();
});

test('header navigation button stays visible and toggles the desktop sidebar', async ({ page }) => {
  await installFakeBackend(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');

  const toggle = page.getByRole('button', { name: '切换导航栏' });
  const rail = page.locator('.pp-rail').first();
  await expect(toggle).toBeVisible();
  await expect(rail).toHaveCSS('width', '236px');
  await toggle.click();
  await expect(rail).toHaveCSS('width', '72px');
  const collapsedRail = page.locator('.pp-rail.is-collapsed');
  await expect(collapsedRail.locator('.pp-rail-toggle')).toHaveAttribute('aria-expanded', 'false');
  const [railBox, expandBox, firstLinkBox, avatarBox, logoutBox] = await Promise.all([
    collapsedRail.boundingBox(),
    collapsedRail.locator('.pp-rail-toggle').boundingBox(),
    collapsedRail.locator('nav a').first().boundingBox(),
    collapsedRail.locator('.pp-rail-account__avatar').boundingBox(),
    collapsedRail.locator('.pp-rail-account__logout').boundingBox(),
  ]);
  if (!railBox || !expandBox || !firstLinkBox || !avatarBox || !logoutBox) {
    throw new Error('Expected the collapsed sidebar controls and first navigation link to be visible');
  }
  expect(expandBox.y + expandBox.height).toBeLessThanOrEqual(firstLinkBox.y);
  for (const box of [avatarBox, logoutBox]) {
    expect(box.x).toBeGreaterThanOrEqual(railBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(railBox.x + railBox.width);
  }
  await toggle.click();
  await expect(rail).toHaveCSS('width', '236px');
});

test('backup download is handled as a browser attachment without navigation', async ({ page }) => {
  const payload = Buffer.from('streamed-backup-contents');
  const downloadServer = createServer((request, response) => {
    if (request.url?.startsWith('/api/backups/') && request.url.endsWith('/download')) {
      response.writeHead(200, {
        'content-type': 'application/zip',
        'content-disposition': 'attachment; filename="palpanel manual.zip"',
        'content-length': payload.length,
      });
      response.end(payload);
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => {
    downloadServer.once('error', reject);
    downloadServer.listen(64217, '127.0.0.1', resolve);
  });
  try {
    await installFakeBackend(page);
    await page.goto('/backups');
    const before = page.url();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('a[title="下载"]:visible').first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('palpanel manual.zip');
    expect(await download.createReadStream().then(async (stream) => {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks).toString('utf8');
    })).toBe('streamed-backup-contents');
    expect(page.url()).toBe(before);
  } finally {
    await new Promise<void>((resolve) => downloadServer.close(() => resolve()));
  }
});

test('Workshop credential dialog uses the full viewport instead of the transformed page container', async ({ page }) => {
  await installFakeBackend(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/mods');

  await page.getByRole('button', { name: '配置 Steam 登录' }).click();

  const dialog = page.getByRole('dialog', { name: '登录 Steam 以使用 Workshop' });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.x).toBe(0);
  expect(box?.y).toBe(0);
  expect(box?.width).toBe(1280);
  expect(box?.height).toBe(720);
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await expect(dialog.getByText('请输入用于 Workshop 下载的 Steam 账户名和密码。')).toBeVisible();
  await dialog.getByRole('button', { name: '账号密码登录（SteamCMD 兼容）' }).click();
  await expect(dialog.getByLabel('Steam 密码')).toBeVisible();
});

test('renders task and schedule data from the API contract', async ({ page }) => {
  await installFakeBackend(page);
  await page.goto('/tasks');
  await expect(page.getByRole('cell', { name: 'backup completed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /计划任务/ }).click();
  await expect(page.getByRole('cell', { name: '每 60 分钟', exact: true })).toBeVisible();
});

test('loads schema-backed server settings', async ({ page }) => {
  await installFakeBackend(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();
  await expect(page.getByLabel('服务器名称')).toHaveValue('E2E Server');
});

test('selects and persists the interface language', async ({ page }) => {
  await installFakeBackend(page, 'admin', true, 'en-US');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'System settings' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');

  await page.getByRole('button', { name: '简体中文' }).click();
  await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();
});

test('mobile navigation stays in view and closes from the backdrop', async ({ page }) => {
  await installFakeBackend(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard');

  await page.locator('.pp-topbar button').first().click();
  const drawer = page.locator('.pp-rail.is-mobile');
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveCSS('transform', 'none');
  expect((await drawer.boundingBox())?.x).toBe(0);

  await page.mouse.click(370, 400);
  await expect(drawer).toHaveCount(0);
});

test('setup wizard stays inside a medium-width viewport', async ({ page }) => {
  await installFakeBackend(page);
  for (const width of [757, 1024, 1100]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto('/setup');
    await expect(page.getByRole('heading', { name: '一键开服' })).toBeVisible();
    expect(await page.evaluate(() => ({ document: document.documentElement.scrollWidth, body: document.body.scrollWidth, viewport: window.innerWidth }))).toEqual({ document: width, body: width, viewport: width });
    const hero = page.getByRole('heading', { name: '一键开服' }).locator('xpath=ancestor::section[1]');
    const box = await hero.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    for (const button of await hero.getByRole('button').all()) {
      const buttonBox = await button.boundingBox();
      expect(buttonBox).not.toBeNull();
      expect(buttonBox!.x).toBeGreaterThanOrEqual(0);
      expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(width);
    }
    if (width < 1280) {
      const headingBox = await page.getByRole('heading', { name: '一键开服' }).boundingBox();
      const primaryBox = await hero.getByRole('button').first().boundingBox();
      expect(primaryBox!.y).toBeGreaterThan(headingBox!.y + headingBox!.height);
    }
  }
});

test('community server discovery remains usable on a mobile viewport with stale data', async ({ page }) => {
  await installFakeBackend(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/community-servers');

  await expect(page.getByRole('heading', { name: '社区服务器' })).toBeVisible();
  await expect(page.getByText('国内社区服')).toBeVisible();
  await expect(page.getByText(/正在显示 90 秒前的缓存/)).toBeVisible();
  await page.getByRole('button', { name: /国内社区服/ }).click();
  await expect(page.getByRole('button', { name: /复制 203.0.113.8:8211/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
