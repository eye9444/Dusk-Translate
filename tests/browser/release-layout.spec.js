import {test,expect} from '@playwright/test';
import { STARTUP_RELEASE_ID, STARTUP_RELEASE_KEY } from '../../web/src/releases.js';
test.use({launchOptions:{ignoreDefaultArgs:['--hide-scrollbars']}});
test.describe('first visit after the update',()=>{
  test.use({storageState:{cookies:[],origins:[]}});
  for(const path of ['/','/reader?share=12345678-1234-4234-8234-123456789abc'])test(`signed-out visitors see the greeting once from ${path}`,async({page})=>{
    await page.goto(path);
    const dialog=page.locator('#whats-new-dialog');
    await expect(dialog.getByRole('heading',{name:/Merry Christmas, everybody!/})).toBeVisible({timeout:5000});
    expect(await page.evaluate(key=>localStorage.getItem(key),STARTUP_RELEASE_KEY)).toBe(STARTUP_RELEASE_ID);
    if(process.env.CHRISTMAS_SCREENSHOTS&&path==='/'){
      await page.screenshot({path:process.env.CHRISTMAS_SCREENSHOTS+'/DuskTranslate Christmas First Visit.png'});
    }
    await dialog.getByRole('button',{name:"Close What's New"}).click();
    await page.reload();
    await expect(path==='/'?page.locator('#welcome'):page.locator('#reader')).toBeVisible();
    await expect(dialog).toBeHidden();
  });
});
test('popup motion respects reduced motion and closes immediately',async({page})=>{
  await page.goto('/');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const dialog=page.locator('#whats-new-dialog');await dialog.evaluate(el=>el.showModal());
  expect(await dialog.evaluate(el=>getComputedStyle(el).animationName)).toBe('popup-rise');
  await page.getByRole('button',{name:"Close What's New"}).click();await expect(dialog).toBeHidden();
  await page.emulateMedia({reducedMotion:'reduce'});await dialog.evaluate(el=>el.showModal());
  expect(await dialog.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
  await page.keyboard.press('Escape');await expect(dialog).toBeHidden();
});
for(const theme of ['dusk','eclipse'])test(`release notes keep close controls and scrollbar inside the frame in ${theme}`,async({page},testInfo)=>{
  await page.addInitScript(theme=>{localStorage.setItem('theme',theme);sessionStorage.setItem('dusk-guest','true');},theme);
  await page.goto('/');
  await page.evaluate(()=>{
    const list=document.getElementById('release-list');
    for(let i=0;i<30;i++){const p=document.createElement('p');p.textContent='Release note content for scrolling and checking the rounded dialog frame.';list.append(p);}
    document.getElementById('whats-new-dialog').showModal();
  });
  const dialog=page.locator('#whats-new-dialog'),list=page.locator('#release-list'),close=page.getByRole('button',{name:"Close What's New"});
  await list.evaluate(el=>el.scrollTop=el.scrollHeight);
  await expect(close).toBeInViewport();await expect(dialog.getByRole('button',{name:'Close',exact:true})).toBeInViewport();
  const bounds=await dialog.evaluate(el=>{const d=el.getBoundingClientRect(),r=el.querySelector('#release-list').getBoundingClientRect();return {inside:r.top>d.top+50&&r.bottom<d.bottom-40,overflow:getComputedStyle(el).overflow};});
  expect(bounds).toEqual({inside:true,overflow:'hidden'});
  await page.screenshot({path:testInfo.outputPath(`releases-${theme}.png`)});
  await page.setViewportSize({width:390,height:640});await expect(close).toBeInViewport();
  await close.click();await expect(dialog).toBeHidden();
});
