import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { LATEST_RELEASE_ID } from '../../web/src/releases.js';

test('Reading tab groups saves by edition and displays EPUB cover art', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  const user={id:'44444444-4444-4444-8444-444444444444',email:'reader@example.test',aud:'authenticated',role:'authenticated'};
  const exp=Math.floor(Date.now()/1000)+3600;
  const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  await page.addInitScript(session=>localStorage.setItem('sb-dusk-test-auth-token',JSON.stringify(session)),{
    access_token:`${b64({alg:'HS256'})}.${b64({sub:user.id,exp})}.test`,refresh_token:'preview',expires_at:exp,user
  });
  const key='share:12345678-1234-4234-8234-123456789abc';
  const entries=[
    {kind:'follow',book_key:key,title:'The Lanterns of Aki',chapter_id:'one',position:0,seen_chapters:['one']},
    {kind:'bookmark',book_key:key,title:'The Lanterns of Aki',chapter_id:'two',position:0,seen_chapters:[]},
    {kind:'bookmark',book_key:'share:22345678-1234-4234-8234-123456789abc',title:'Letters from the Coast',chapter_id:'one',position:0,seen_chapters:[]}
  ];
  const snapshot={novel:{chapters:['one','two','three'].map(id=>({id}))},translations:{one:'One',two:'Two',three:'Three'}};
  const zip=new JSZip();
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf','<package><manifest><item id="cover" href="cover.webp" media-type="image/webp" properties="cover-image"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('cover.webp',await readFile('web/public/brand/dusk-planet-mobile.webp'));
  const interior=await readFile('web/public/brand/dusk-planet.webp');
  zip.file('interior.webp',interior);
  zip.file('one.xhtml','<html><body><h1>Chapter One</h1><p>A new chapter.</p><img src="cover.webp" alt="Cover artwork"/><img src="interior.webp" alt="Interior artwork"/></body></html>');
  const epub=await zip.generateAsync({type:'nodebuffer'});
  await page.route('**/api/account-preferences',route=>route.fulfill({json:{lastSeenRelease:LATEST_RELEASE_ID}}));
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    const {pathname}=new URL(route.request().url());
    if(pathname.endsWith('/user'))return route.fulfill({json:user});
    if(pathname.endsWith('/reading_list'))return route.fulfill({json:entries});
    if(pathname.endsWith('/open_public_reader_link')){
      const illustrated=route.request().postDataJSON().reader_token===key.slice(6);
      return route.fulfill({json:[{file_name:illustrated?'book.epub':'book.txt',file_path:illustrated?'cover.epub':'notes.txt',snapshot}]});
    }
    if(pathname.includes('/storage/v1/object/'))return route.fulfill({body:epub,contentType:'application/epub+zip'});
    return route.fulfill({json:[]});
  });
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/home');
  await page.getByRole('button',{name:'Reading',exact:true}).click();
  await expect(page.locator('#nav-reading')).toHaveAttribute('aria-current','page');
  const shelf=page.locator('#reading-shelf');
  await expect(shelf.getByRole('heading',{name:'Reading',exact:true})).toBeVisible();
  await expect(shelf.getByText('YOUR BOOKSHELF',{exact:true})).toHaveCount(0);
  await expect(shelf.locator('.reading-book')).toHaveCount(2);
  await expect(shelf.locator('.reading-book-leaf img')).toHaveCount(2);
  await expect(shelf.getByRole('button',{name:'Continue reading'})).toBeHidden();
  const [closed, neighbour] = await shelf.locator('.reading-book').evaluateAll(cards =>
    [cards[0].getBoundingClientRect().width,cards[1].getBoundingClientRect().left]);
  await shelf.locator('.reading-volume').first().hover();
  await expect.poll(async () => Math.round(await shelf.locator('.reading-book').first().evaluate(card=>
    card.getBoundingClientRect().width)/closed)).toBe(2);
  await expect.poll(() => shelf.locator('.reading-book').nth(1).evaluate(card=>
    card.getBoundingClientRect().left)).toBeGreaterThan(neighbour + closed * .9);
  await expect(shelf.locator('.reading-interior-art img')).toBeVisible();
  expect(await shelf.locator('.reading-interior-art img').evaluate(async img=>(await (await fetch(img.src)).blob()).size)).toBe(interior.length);
  await expect(shelf.getByText('2 new translated chapters.')).toBeVisible();
  await expect(shelf.getByRole('button',{name:'Continue reading'})).toBeVisible();
  await expect(shelf.getByRole('button',{name:'Go to bookmark'})).toBeVisible();
  const dismiss=page.getByRole('button',{name:'Dismiss donation reminder'});
  if(await dismiss.isVisible())await dismiss.click();
  if(process.env.CHRISTMAS_SCREENSHOTS)await page.screenshot({path:process.env.CHRISTMAS_SCREENSHOTS+'/DuskTranslate Reading Header.png'});
  await shelf.locator('.reading-volume').first().hover();
  if(process.env.READING_SHELF_SCREENSHOTS)await page.screenshot({path:'/tmp/dusk-reading-shelf-desktop.png',animations:'disabled'});
  await page.locator('#reading-shelf-title').hover();
  expect(await shelf.locator('.reading-book-details').first().evaluate(details=>getComputedStyle(details).visibility)).toBe('visible');
  await expect(shelf.locator('.reading-book-details').first()).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  const toggle=shelf.getByRole('button',{name:'The Lanterns of Aki',exact:true});
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  await expect(shelf.getByRole('button',{name:'Continue reading'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if(process.env.READING_SHELF_SCREENSHOTS)await page.screenshot({path:'/tmp/dusk-reading-shelf-mobile.png',animations:'disabled',fullPage:true});
  await page.locator('#nav-active').click();
  await expect(shelf).toBeHidden();
  await expect(page.locator('#library-projects-panel')).toBeVisible();
});
