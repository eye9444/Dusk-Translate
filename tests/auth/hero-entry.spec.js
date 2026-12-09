import { test, expect } from '@playwright/test';

test.use({ reducedMotion: 'no-preference', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

test('failed sign-in stays on the hero and successful sign-in hands off once', async ({ page }) => {
  await page.route('**/api/account-preferences', route => route.fulfill({ json: { lastSeenRelease: '2026-11-02-v210' } }));
  const user = { id: '11111111-1111-4111-8111-111111111111', email: 'reader@example.test', aud: 'authenticated', role: 'authenticated' };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'HS256' })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.test`;
  let attempts = 0;

  await page.route('https://dusk-test.supabase.co/**', async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/settings')) return route.fulfill({ json: { external: { google: false } } });
    if (pathname.endsWith('/token')) {
      if (attempts++ === 0) return route.fulfill({ status: 400, json: { error_description: 'Invalid login credentials' } });
      return route.fulfill({ json: { access_token: token, refresh_token: 'test', token_type: 'bearer', expires_in: 3600, user } });
    }
    if (pathname.endsWith('/logout')) return route.fulfill({ status: 204 });
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await expect(page.locator('.welcome-stage')).toHaveAttribute('data-rendered', 'true');
  await page.locator('#welcome-signin').click();
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill('TestPassword123!');
  await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-message')).toContainText('Invalid login');
  await expect(page.locator('#library-entry')).toBeHidden();
  await expect(page.locator('#library')).toBeHidden();

  await page.locator('#auth-submit').click();
  await expect(page.locator('#library-entry canvas')).toBeAttached();
  await expect(page.locator('#storage-label')).toHaveText('YOUR CLOUD LIBRARY');
  await expect(page.locator('#library-entry')).toBeHidden({timeout:15000});
  await page.reload();
  await expect(page.locator('#library')).toBeVisible();
  await expect(page.locator('#library-entry')).toBeHidden();

  await page.locator('#account').click();
  await page.locator('#billing-signout').click();
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#library')).toBeHidden();
});
