import {test,expect} from '@playwright/test';
import {STARTUP_RELEASE_ID} from '../../web/src/releases.js';

test.use({storageState:{cookies:[],origins:[]}});

test('returning account sees the first-visit greeting without waiting for account preferences',async({page})=>{
  const user={id:'44444444-4444-4444-8444-444444444444',email:'reader@example.test',aud:'authenticated',role:'authenticated'};
  const exp=Math.floor(Date.now()/1000)+3600;
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  await page.addInitScript(session=>localStorage.setItem('sb-dusk-test-auth-token',JSON.stringify(session)),{
    access_token:`${encode({alg:'HS256'})}.${encode({sub:user.id,exp})}.test`,
    refresh_token:'preview',expires_at:exp,user,
  });
  await page.route('https://dusk-test.supabase.co/**',route=>route.fulfill({
    json:new URL(route.request().url()).pathname.endsWith('/user')?user:[],
  }));
  let reads=0, saved;
  await page.route('**/api/account-preferences',route=>{
    if(route.request().method()==='PUT')saved=route.request().postDataJSON().lastSeenRelease;
    else reads++;
    return route.fulfill({json:{lastSeenRelease:'2026-12-11-v250'}});
  });
  await page.goto('/home');
  const dialog=page.locator('#whats-new-dialog');
  await expect(dialog.getByRole('heading',{name:/Merry Christmas, everybody!/})).toBeVisible({timeout:5000});
  await expect.poll(()=>saved).toBe(STARTUP_RELEASE_ID);
  expect(reads).toBe(0);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('heading',{name:'Your library'})).toBeVisible();
  await expect(dialog).toBeHidden();
  await page.locator('#whats-new').click();
  await expect(dialog.getByRole('heading',{name:/Merry Christmas, everybody!/})).toBeVisible();
});
