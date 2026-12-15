import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
test.use({launchOptions:{ignoreDefaultArgs:['--hide-scrollbars']}});
test.beforeEach(async({context})=>{await context.addInitScript(()=>{sessionStorage.setItem('dusk-guest','true');sessionStorage.setItem('dusk-guest-spending-notice','accepted');});});
const fixture = { chapters:[{id:'p-001',text:'テストの文章です。Chapter one.',jp_char_count:9},{id:'p-002',text:'次の章の文章です。Chapter two.',jp_char_count:9}] };
const promptTarget=prompt=>prompt.match(/<TARGET_[^>]+>\n([\s\S]*?)\n<\/TARGET_[^>]+>/)?.[1]||'';
test('account editor preferences persist and stay in sync with editor controls',async({page})=>{
  await create(page,'Preferences');
  await page.locator('.account-actions').evaluate(node=>node.closest('dialog').showModal());
  await page.getByRole('button',{name:'Editor preferences',exact:true}).click();
  const dialog=page.locator('#editor-preferences-dialog');
  await dialog.getByLabel('Check spelling in translations').uncheck();
  await dialog.getByLabel('Remember API key and URL on this device').check();
  await dialog.getByRole('button',{name:'Save preferences'}).click();
  await page.locator('.account-actions').evaluate(node=>node.closest('dialog').close());
  const editor=page.frameLocator('#editor');
  await expect(editor.locator('#tl-out')).toHaveAttribute('spellcheck','false');
  await expect(editor.locator('#remember-provider-settings')).toBeChecked();
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('dusk-provider-settings')!==null)).toBe(true);
  await editor.locator('#host-tools').click();await editor.locator('#host-spellcheck').click();
  await page.reload();
  await page.locator('.project-card').first().click();
  await expect(page.frameLocator('#editor').locator('#tl-out')).toHaveAttribute('spellcheck','true');
  await expect(page.frameLocator('#editor').locator('#remember-provider-settings')).toBeChecked();
  await page.locator('.account-actions').evaluate(node=>node.closest('dialog').showModal());
  await page.getByRole('button',{name:'Editor preferences',exact:true}).click();
  await expect(dialog.getByLabel('Check spelling in translations')).toBeChecked();
  await expect(dialog.getByLabel('Link source and translation scrolling')).toHaveCount(0);
  await dialog.getByLabel('Remember API key and URL on this device').uncheck();
  await dialog.getByRole('button',{name:'Save preferences'}).click();
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('dusk-provider-settings'))).toBe(null);
  await expect(page.frameLocator('#editor').locator('#remember-provider-settings')).not.toBeChecked();
  await expect(page.getByRole('button',{name:'Manage editable projects',exact:true})).toHaveCount(0);
});
async function create(page,name='Test book',file) {
  await page.goto('/');
  await page.getByRole('button',{name:'+ New project'}).click();
  await page.locator('#new-title').fill(name);
  await page.locator('#new-file').setInputFiles(file || {name:'book.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});
  await page.getByRole('button',{name:'Create project',exact:true}).click();
  await expect(page.frameLocator('#editor').locator('#src-txt')).not.toBeEmpty({timeout:15000});
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
}
async function selectTestModel(editor) {
  await editor.locator('#model-select').evaluate(select=>{
    const option=document.createElement('option');
    option.value='ai|test-model';
    option.textContent='Test model';
    select.replaceChildren(option);
    select.disabled=false;
    select.value=option.value;
    onKeyInput();
  });
}
async function editorAction(page,id) {
  const editor=page.frameLocator('#editor');
  const navigation=['#host-library','#host-save'];
  const exports=['#btn-export','#btn-epub-export','#host-backup','#host-export-settings'];
  const trigger=navigation.includes(id)?'#host-menu':exports.includes(id)?'#host-exports':'#host-tools';
  await editor.locator(trigger).click();
  await editor.locator(id).click();
}
async function openModelSettings(editor) {
  if (await editor.locator('.provider-disclosure').isHidden()) {
    await editor.locator('#host-tools').click();
    await editor.locator('#host-mtl-toggle').click();
  }
  const summary=editor.locator('.provider-disclosure summary');
  if (!await editor.locator('#api-key').isVisible()) await summary.click();
}
async function leave(page) {await editorAction(page,'#host-library');await expect(page.locator('#library')).toBeVisible();await expect(page).toHaveURL(/\/home$/);}
test('machine translation is opt-in and manual editing stays available',async({page})=>{
  await create(page,'Manual translation');
  const editor=page.frameLocator('#editor');
  await expect(editor.locator('#btn-tl')).toBeHidden();
  await expect(editor.locator('.provider-disclosure')).toBeHidden();
  await editor.locator('#tl-out').fill('My manual draft.');
  await editorAction(page,'#host-mtl-toggle');
  await expect(editor.locator('#btn-tl')).toBeVisible();
  await expect(editor.locator('.provider-disclosure')).toBeVisible();
  await editorAction(page,'#host-mtl-toggle');
  await expect(editor.locator('#btn-tl')).toBeHidden();
  await expect(editor.locator('#tl-out')).toHaveText('My manual draft.');
});
test('community guests can save a custom prompt without a paid account',async({page})=>{
  await create(page,'Community prompts');
  const editor=page.frameLocator('#editor');
  await editor.locator('#host-tools').click();
  await editor.locator('#host-mtl-toggle').click();
  await editorAction(page,'#host-custom-prompt');
  await expect(page.locator('#prompt-dialog')).toBeVisible();
  await page.locator('[name="prompt-scope"][value="personal"]').check();
  await page.locator('#prompt-text').fill('Translate precisely and preserve dialogue attribution.');
  await page.locator('#prompt-form button[type="submit"]').click();
  await expect(page.locator('#prompt-dialog')).toBeHidden();
  await editorAction(page,'#host-custom-prompt');
  await expect(page.locator('#prompt-text')).toHaveValue('Translate precisely and preserve dialogue attribution.');
});
test('saves manual edits, glossary, current chapter; keys never persist',async({page})=>{
  await create(page);
  const editor=page.frameLocator('#editor');
  await editor.locator('#tl-out').fill('My edited translation');
  await editor.getByRole('button',{name:'Glossary',exact:true}).click();
  await editor.locator('#glossary').fill('名前 = Name');
  await openModelSettings(editor);await editor.locator('#api-key').fill('AIzaTEST_SECRET_DO_NOT_STORE_12345');
  await editor.locator('#btn-next').click();
  await expect(editor.locator('#src-txt')).toContainText('Chapter two');
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  const saved=await page.evaluate(async()=>{const request=indexedDB.open('dusktranslate-library');const db=await new Promise(resolve=>request.onsuccess=()=>resolve(request.result));const req=db.transaction('projects').objectStore('projects').getAll();return new Promise(resolve=>req.onsuccess=()=>resolve(JSON.stringify(req.result)));});
  expect(saved).not.toContain('TEST_SECRET');expect(saved).toContain('My edited translation');
  await page.reload();await page.locator('.project-card').first().click();
  await expect(editor.locator('#src-txt')).toContainText('Chapter two');
  await expect(editor.locator('#api-key')).toHaveValue('');
  await editor.locator('#btn-prev').click();await expect(editor.locator('#tl-out')).toHaveText('My edited translation');
  await editor.getByRole('button',{name:'Glossary',exact:true}).click();await expect(editor.locator('#glossary')).toHaveValue('名前 = Name');
});
test('EPUB-style projects retain portion IDs and source previews instead of generated chapter names',async({page})=>{
  await create(page,'EPUB portions');
  const editor=page.frameLocator('#editor');
  await expect(editor.locator('.ch-id')).toHaveText(['p-001','p-002']);
  await expect(editor.locator('.ch-title')).toHaveText(['テストの文章です。Chapter one.','次の章の文章です。Chapter two.']);
});
test('sidebar bulk state and deletion persist across reload',async({page})=>{
  await create(page,'Chapter actions');const editor=page.frameLocator('#editor');
  await editor.locator('#tl-out').fill('Keep this translated text');
  await expect(editor.locator('.ch-item button')).toHaveCount(0);
  await editor.locator('#ci0').click({button:'right'});
  await editor.getByRole('menuitem',{name:'Mark unfinished',exact:true}).click();
  await expect(editor.locator('#ck0')).toHaveText(' Unfinished');
  await expect(editor.locator('#tl-out')).toHaveText('Keep this translated text');
  await editor.locator('#ci0').focus();await editor.locator('#ci0').press('Shift+F10');
  await editor.getByRole('menuitem',{name:'Select all chapters',exact:true}).click();
  await editor.locator('#ci0').click({button:'right'});
  await editor.getByRole('menuitem',{name:'Mark complete',exact:true}).click();
  await expect(editor.locator('#prog')).toHaveText('1 / 2 translated');
  await editor.locator('#ci1').click({button:'right'});
  await editor.getByRole('menuitem',{name:'Clear selection',exact:true}).click();
  await editor.locator('#ci1').click({button:'right'});page.once('dialog',dialog=>dialog.accept());
  await editor.getByRole('menuitem',{name:'Delete chapter',exact:true}).click();await expect(editor.locator('.ch-item')).toHaveCount(1);
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');await page.reload();
  await page.locator('.project-card').first().click();
  await expect(editor.locator('.ch-item')).toHaveCount(1);await expect(editor.locator('#tl-out')).toHaveText('Keep this translated text');
});
test('gallery displays an EPUB cover and remembers the layout',async({page})=>{
  const zip=new JSZip();
  zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf','<package><metadata><title>Cover book</title></metadata><manifest><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('one.xhtml','<html><body><p>A chapter for the gallery test.</p></body></html>');
  zip.file('cover.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=','base64'));
  await create(page,'Cover book',{name:'book.epub',mimeType:'application/epub+zip',buffer:await zip.generateAsync({type:'nodebuffer'})});await leave(page);
  await page.getByRole('button',{name:'Gallery view'}).click();
  await expect(page.getByAltText('Cover of Cover book')).toBeVisible();
  await expect(page.locator('#resume-strip .resume-cover img')).toBeVisible();
  await page.getByRole('button',{name:'Grid view'}).click();
  await expect(page.locator('.project-card')).toHaveCSS('border-radius','10px');
  await expect(page.getByAltText('Cover of Cover book')).toHaveCSS('filter','none');
  await expect(page.getByAltText('Cover of Cover book')).toHaveCSS('opacity','1');
  const lightOverlay=await page.locator('.project-cover').evaluate(node=>getComputedStyle(node,'::after').backgroundImage);
  await page.getByRole('button',{name:'Use light theme'}).click();
  await expect(page.getByAltText('Cover of Cover book')).toHaveCSS('opacity','1');
  expect(await page.locator('.project-cover').evaluate(node=>getComputedStyle(node,'::after').backgroundImage)).not.toBe(lightOverlay);
  await page.getByRole('button',{name:'Use dark theme'}).click();
  await expect(page.getByAltText('Cover of Cover book')).toBeVisible();
  await page.getByRole('button',{name:'List view'}).click();
  await expect(page.getByAltText('Cover of Cover book')).toHaveCSS('filter','none');
  await expect(page.getByAltText('Cover of Cover book')).toBeVisible();
  await page.getByRole('button',{name:'Gallery view'}).click();
  await expect(page.getByAltText('Cover of Cover book')).toHaveCSS('filter','none');
  await expect(page.getByAltText('Cover of Cover book')).toHaveCSS('opacity','1');
  await expect(page.locator('.gallery-caption')).toHaveCSS('position','absolute');
  await page.reload();await expect(page.getByRole('button',{name:'Gallery view'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByAltText('Cover of Cover book')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('grid, list and continue surfaces open by click and keyboard',async({page})=>{
  await create(page,'Clickable book');await leave(page);
  for(const layout of ['Grid view','List view']){
    await page.getByRole('button',{name:layout,exact:true}).click();
    await page.locator('.project-card h3').click();
    await expect(page.locator('#editor')).toBeVisible();await leave(page);
  }
  await page.locator('#resume-title').click();await expect(page.locator('#editor')).toBeVisible();await leave(page);
  await page.locator('#resume-strip').focus();await page.keyboard.press('Enter');
  await expect(page.locator('#editor')).toBeVisible();
});
test.describe('touch library controls',()=>{
  test.use({hasTouch:true,isMobile:true,viewport:{width:390,height:844}});
  test('gallery action buttons work with one tap without opening the book',async({page})=>{
    await create(page,'Rename by touch');await leave(page);
    const card=page.locator('.project-card').first();await card.scrollIntoViewIfNeeded();
    await card.tap({position:{x:12,y:12}});
    await card.getByRole('button',{name:'Rename',exact:true}).tap();
    await expect(page.locator('#manage-dialog')).toBeVisible();
    await expect(page.locator('#editor')).toBeHidden();
  });
  test('one tap reveals gallery controls; two taps open each project surface',async({page})=>{
    await create(page,'Tap book');await leave(page);
    for(const layout of ['Gallery view','Grid view','List view']){
      await page.getByRole('button',{name:layout,exact:true}).tap();
      const card=page.locator('.project-card').first();
      await card.scrollIntoViewIfNeeded();
      const box=await card.boundingBox();
      if(layout==='Gallery view')await expect(card.getByRole('button',{name:'Open project',exact:true})).toBeHidden();
      await page.touchscreen.tap(box.x+12,box.y+12);
      await expect(page.locator('#library')).toBeVisible();
      if(layout==='Gallery view')await expect(card).toHaveClass(/is-expanded/);
      await page.touchscreen.tap(box.x+12,box.y+12);
      await expect(page.locator('#editor')).toBeVisible();await leave(page);
    }
    const resume=page.locator('#resume-strip');
    await resume.scrollIntoViewIfNeeded();const box=await resume.boundingBox();
    await page.touchscreen.tap(box.x+12,box.y+12);await expect(page.locator('#library')).toBeVisible();
    await page.touchscreen.tap(box.x+12,box.y+12);await expect(page.locator('#editor')).toBeVisible();
  });
});
test('gallery fits four covers, reveals actions and opens by card click',async({page},testInfo)=>{
  await page.addInitScript(()=>localStorage.setItem('theme','eclipse'));
  for(let i=1;i<=4;i++){await create(page,`Gallery book ${i}`);await leave(page);}
  await page.getByRole('button',{name:'Gallery view'}).click();
  const cards=page.locator('#projects .project-card');
  const boxes=await cards.evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {top:r.top,width:r.width,height:r.height};}));
  expect(new Set(boxes.map(box=>Math.round(box.top))).size).toBe(1);
  expect(boxes[0].height/boxes[0].width).toBeCloseTo(4/3,1);
  await page.locator('#search').hover();await expect(cards.first().getByRole('button',{name:'Open project',exact:true})).toBeHidden();
  await cards.first().scrollIntoViewIfNeeded();await page.waitForTimeout(500);
  await page.screenshot({path:testInfo.outputPath('gallery-four.png')});
  await cards.first().hover();await expect(cards.first().getByRole('button',{name:'Open project',exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('gallery-hover.png')});
  await expect(page.locator('.gallery-toggle')).toHaveCount(0);
  await expect(cards.first().getByRole('button',{name:'Delete',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await cards.first().getByRole('button',{name:'Rename',exact:true}).click();await expect(page.locator('#manage-dialog')).toBeVisible();
  await expect(page.locator('#library')).toBeVisible();await page.locator('#manage-dialog [data-close]').click();
  await cards.first().locator('h3').click();await expect(page.frameLocator('#editor').locator('#src-txt')).not.toBeEmpty();
  await leave(page);await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('gallery retains caption-based shading across window sizes and hover',async({page})=>{
  await create(page,'Resize cover');await leave(page);
  await page.getByRole('button',{name:'Gallery view'}).click();
  const card=page.locator('#projects .project-card').first();
  for(const width of [1920,1803,1537,1280,801,390]){
    await page.setViewportSize({width,height:width===1920?1080:937});
    for(const hover of [false,true]){
      if(hover)await card.hover();else await page.locator('#search').hover();
      await page.waitForTimeout(400);
      await card.locator('.gallery-caption').evaluate(node=>{node.scrollTop=node.scrollHeight;});
      const shading=await card.evaluate(node=>({
        caption:getComputedStyle(node.querySelector('.gallery-caption')).backgroundImage,
        cover:getComputedStyle(node.querySelector('.project-cover'),'::before').content,
      }));
      expect(shading.caption).toContain('linear-gradient');
      expect(shading.cover).toBe('none');
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
  }
});
test('chapter context menu dismisses without a modal and gallery has a fallback',async({page},testInfo)=>{
  await page.addInitScript(()=>localStorage.setItem('theme','eclipse'));
  await create(page);const editor=page.frameLocator('#editor');
  await editor.locator('#ci0').click({button:'right'});await expect(editor.getByRole('menu')).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('chapter-menu.png')});
  await editor.getByRole('menuitem',{name:'Mark unfinished'}).press('Escape');await expect(editor.getByRole('menu')).toBeHidden();
  await editor.locator('#ci0').click({button:'right'});await editor.locator('#src-txt').click();await expect(editor.getByRole('menu')).toBeHidden();
  await leave(page);await page.getByRole('button',{name:'Gallery view'}).click();await expect(page.locator('.project-cover')).toContainText('No cover');
  await page.waitForTimeout(600);await page.screenshot({path:testInfo.outputPath('gallery.png')});
  await page.locator('#feedback-dialog').evaluate(dialog=>dialog.showModal());
  const reddit=page.getByRole('link',{name:'Reddit: u/eye9444'}),discord=page.getByRole('link',{name:'Join the Discord server'});
  await expect(reddit.locator('svg')).toBeVisible();await expect(discord.locator('svg')).toBeVisible();
  await expect(reddit).toHaveText('');await expect(discord).toHaveAttribute('href','https://discord.gg/48btenHty2');
  await page.screenshot({path:testInfo.outputPath('contact-icons.png')});
});
test('rename, archive, restore, delete keep projects isolated',async({page})=>{
  await create(page,'First');await leave(page);await create(page,'Second');await leave(page);
  const first=page.locator('.project-card').filter({has:page.getByRole('heading',{name:'First',exact:true})});
  await first.hover();await first.getByRole('button',{name:'Rename'}).click();await page.locator('#rename-title').fill('Renamed');await page.locator('#manage-submit').click();
  const renamed=page.locator('.project-card').filter({has:page.getByRole('heading',{name:'Renamed'})});
  await renamed.hover();await renamed.getByRole('button',{name:'Archive',exact:true}).click();await page.locator('#manage-submit').click();
  await expect(page.locator('.project-card')).toHaveCount(1);await page.locator('#filter').selectOption('archived');
  await page.locator('.project-card').first().hover();await page.getByRole('button',{name:'Restore',exact:true}).click();await page.locator('#manage-submit').click();
  await page.locator('#filter').selectOption('active');await expect(page.locator('.project-card')).toHaveCount(2);
  await renamed.hover();await renamed.getByRole('button',{name:'Delete',exact:true}).click();await page.locator('#manage-submit').click();
  await expect(page.locator('.project-card')).toHaveCount(1);await expect(page.getByRole('heading',{name:'Second',exact:true,level:3})).toBeVisible();
});
test('empty Web Novel projects accept pasted chapters and preserve stable chapter titles',async({page})=>{
  await page.goto('/');await page.getByRole('button',{name:'+ New project'}).click();await page.getByLabel('Start an empty Web Novel').check();await page.locator('#new-title').fill('Serial novel');await page.getByRole('button',{name:'Create project',exact:true}).click();
  const editor=page.frameLocator('#editor');await expect(editor.locator('#empty-text')).toContainText('no chapters yet');await expect(editor.locator('#load-btn')).toBeVisible();await editor.locator('#load-btn').click();
  await page.locator('#chapter-add').click();await page.locator('.chapter-manager-fields input').fill('第1話');await page.locator('.chapter-manager-fields textarea').fill('第一章\n\nこれはテストです。');await page.locator('#chapters-save').click();
  await expect(editor.locator('.ch-title')).toHaveText('第1話');await expect(editor.locator('#src-txt')).toContainText('これはテストです。');await expect(editor.locator('#src-cnt')).toContainText('14');
});
test('empty Web Novel toolbar imports any TXT file as source, not translated output',async({page})=>{
  await page.goto('/');await page.getByRole('button',{name:'+ New project'}).click();await page.getByLabel('Start an empty Web Novel').check();await page.locator('#new-title').fill('TXT source');await page.getByRole('button',{name:'Create project',exact:true}).click();
  const editor=page.frameLocator('#editor');await expect(editor.locator('#btn-import')).toHaveText('Import source TXT');
  await editor.locator('#ti').setInputFiles({name:'anything-from-a-friend.txt',mimeType:'text/plain',buffer:Buffer.from('貼り付けた原文です。')});
  await expect(page.locator('#chapters-dialog')).toBeVisible();await expect(page.locator('.chapter-manager-fields input')).toHaveValue('anything-from-a-friend');await expect(page.locator('.chapter-manager-fields textarea')).toHaveValue('貼り付けた原文です。');await page.locator('#chapters-save').click();
  await expect(editor.locator('#src-txt')).toHaveText('貼り付けた原文です。');
});
test('returning home releases the project lock before immediate reopen and delete',async({page})=>{
  await create(page,'Lock lifecycle');await leave(page);
  const card=page.locator('.project-card').filter({has:page.getByRole('heading',{name:'Lock lifecycle',exact:true})});await card.click();await expect(page.frameLocator('#editor').locator('#src-txt')).not.toBeEmpty();await leave(page);
  await expect(page.locator('#library-status')).not.toContainText('already open');await card.hover();await card.getByRole('button',{name:'Delete',exact:true}).click();await page.locator('#manage-submit').click();await expect(page.locator('.project-card')).toHaveCount(0);await expect(page.locator('#manage-error')).toBeEmpty();
});
test('editor logo returns to the outer library without nesting apps or retaining project locks',async({page})=>{
  for(const name of ['Logo first','Logo second','Logo third']){
    await create(page,name);
    await page.frameLocator('#editor').getByRole('link',{name:'Return to DuskTranslate home'}).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('#library')).toBeVisible();
    await expect.poll(()=>page.evaluate(async()=> (await navigator.locks.query()).held.filter(lock=>lock.name.startsWith('dusk-project-')).length)).toBe(0);
    await expect(page.locator('iframe')).toHaveCount(1);
    await expect(page.frameLocator('#editor').locator('#editor')).toHaveCount(0);
  }
  for(const name of ['Logo first','Logo second','Logo third']){
    const card=page.locator('.project-card').filter({has:page.getByRole('heading',{name,exact:true})});
    await card.click();
    await expect(page.frameLocator('#editor').locator('#src-txt')).not.toBeEmpty();
    await page.frameLocator('#editor').getByRole('link',{name:'Return to DuskTranslate home'}).click();
    await expect(page).toHaveURL(/\/home$/);
    await card.hover();await card.getByRole('button',{name:'Delete',exact:true}).click();
    await page.locator('#manage-submit').click();
    await expect(card).toHaveCount(0);
  }
});
test('TXT source import creates one editable chapter named after the file',async({page})=>{
  await create(page,'TXT novel',{name:'chapter-12.txt',mimeType:'text/plain',buffer:Buffer.from('本文です。\n\n続きです。')});const editor=page.frameLocator('#editor');
  await expect(editor.locator('.ch-title')).toHaveText('chapter-12');await expect(editor.locator('#src-txt')).toContainText('続きです。');
});
test('rename limits titles and preserves the saved book across reload',async({page})=>{
  await create(page,'Rename limit');await leave(page);
  await page.locator('.project-card').first().hover();await page.getByRole('button',{name:'Rename',exact:true}).click();
  await expect(page.locator('#rename-title')).toHaveAttribute('maxlength','100');
  await page.locator('#rename-title').fill('A'.repeat(100));
  await expect(page.locator('#manage-info')).toHaveText('100 / 100 characters');
  await page.locator('#manage-submit').click();
  await expect(page.locator('#manage-dialog')).not.toBeVisible();
  await page.reload();
  await expect(page.locator('.project-card h3')).toHaveText('A'.repeat(100));
  await page.locator('.project-card').first().click();
  await expect(page.frameLocator('#editor').locator('#src-txt')).toContainText('Chapter one.');
});
test('feedback asks guests to sign in and supports an optional screenshot',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Feedback',exact:true}).click();
  await expect(page.locator('#auth-dialog')).toBeVisible();
  await page.locator('#auth-dialog [data-close]').click();
  await page.evaluate(()=>{sessionStorage.removeItem('dusk-guest');});
  await page.reload();
  await expect(page.locator('#feedback-dialog')).toHaveCount(1);
  await expect(page.locator('#feedback-screenshot')).toHaveAttribute('accept','image/png,image/jpeg,image/webp');
});
test('new projects expose only the twenty-five supported production language routes',async({page})=>{
  await page.goto('/');await page.getByRole('button',{name:'+ New project'}).click();
  await expect(page.locator('#new-source-language option')).toHaveText(['Japanese','English','Vietnamese','Russian','German','Spanish','Italian','Portuguese','Korean','Simplified Chinese']);
  await expect(page.locator('#new-target-language option')).toHaveText(['English','Vietnamese','Russian','German','Spanish','Italian','Portuguese','Korean','Simplified Chinese']);
  await page.locator('#new-source-language').selectOption('en');
  await expect(page.locator('#new-target-language option')).toHaveText(['Vietnamese','Russian','German','Spanish','Italian','Portuguese','Korean','Simplified Chinese']);
  await expect(page.locator('#new-target-language option[value="ja"]')).toHaveCount(0);
  await page.locator('#new-source-language').selectOption('de');
  await expect(page.locator('#new-target-language option')).toHaveText(['English']);
});
test('What’s New stays hidden for the local guest library',async({page})=>{
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('#whats-new')).toBeHidden();
  await page.clock.fastForward(20000);
  await expect(page.locator('#whats-new-dialog')).toBeHidden();
});
test('untrusted titles render as text',async({page})=>{
  const malicious={chapters:[{id:'<img src=x onerror=alert(1)>',text:'<svg onload=alert(2)> book text'}]};
  let dialogs=0;page.on('dialog',async d=>{dialogs++;await d.dismiss();});
  await create(page,'<script>alert(3)</script>',{name:'unsafe.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(malicious))});
  await expect(page.frameLocator('#editor').locator('#ch-list img')).toHaveCount(0);expect(dialogs).toBe(0);
});
test('original EPUB survives reload and can export translated chapters',async({page})=>{
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>');
  zip.file('OEBPS/book.opf','<package><manifest><item href="one.xhtml" media-type="application/xhtml+xml" id="one"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('OEBPS/one.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Demo</title></head><body><p>日本語のテストです。</p></body></html>');
  await create(page,'EPUB test',{name:'book.epub',mimeType:'application/epub+zip',buffer:await zip.generateAsync({type:'nodebuffer'})});
  const editor=page.frameLocator('#editor');await editor.locator('#tl-out').fill('An original test translation.');
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');await page.reload();await page.locator('.project-card').first().click();
  await expect(editor.locator('#btn-epub-export')).toBeEnabled();const pending=page.waitForEvent('download');await editorAction(page,'#btn-epub-export');const download=await pending;
  const {readFile}=await import('node:fs/promises');const output=await JSZip.loadAsync(await readFile(await download.path()));
  expect(await output.file('OEBPS/one.xhtml').async('string')).toContain('An original test translation.');
  await leave(page);const card=page.locator('.project-card').first();await card.hover();
  await expect(card.getByRole('button',{name:'Read translation'})).toBeEnabled();await card.getByRole('button',{name:'Read translation'}).click();
  await expect(page.locator('#reader-edition')).toHaveText('TRANSLATED EDITION');await expect(page.locator('#reader-content')).toContainText('An original test translation.');await page.locator('#reader-back').click();
});
test('built-in EPUB reader opens chapters and supports accessible font controls',async({page})=>{
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>');
  zip.file('OEBPS/book.opf','<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Built-in reader test</dc:title></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="cover" href="cover.png" media-type="image/png"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>');
  zip.file('OEBPS/cover.png',Buffer.from('89504e470d0a1a0a','hex'));
  zip.file('OEBPS/one.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>First chapter</h1><p>Japanese reader text.</p><img src="cover.png" alt="Chapter illustration"/></body></html>');
  zip.file('OEBPS/two.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Second chapter</h1><p>Another paragraph.</p></body></html>');
  const epubBuffer=await zip.generateAsync({type:'nodebuffer'});
  await create(page,'Reader test',{name:'reader.epub',mimeType:'application/epub+zip',buffer:epubBuffer});
  await leave(page);await page.locator('#reader-file').setInputFiles({name:'standalone.epub',mimeType:'application/epub+zip',buffer:epubBuffer});
  await expect(page.locator('#reader-edition')).toHaveText('STANDALONE EPUB');await page.locator('#reader-back').click();
  await page.locator('.project-card').first().hover();await page.getByRole('button',{name:'Read original',exact:true}).click();
  await expect(page.locator('#reader')).toBeVisible();await expect(page.locator('#reader-title')).toHaveText('Built-in reader test');
  await expect(page.locator('#reader-content')).toContainText('Japanese reader text.');await expect(page.locator('#reader-content img')).toHaveAttribute('alt','Chapter illustration');await expect(page.locator('#reader-chapters button')).toHaveCount(2);
  await expect(page.locator('#reader-chapters [aria-current="page"]')).toContainText('First chapter');
  await expect(page.locator('#reader-content')).toContainText('First chapter');
  await expect(page.locator('#reader-theme')).toHaveAttribute('aria-label','Use light theme');
  await page.locator('#reader-theme').click();await expect(page.locator('body')).not.toHaveClass(/eclipse/);await expect(page.locator('#reader-theme')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#theme')).toHaveAttribute('aria-pressed','false');
  const initial=await page.locator('#reader-page').evaluate(el=>({font:getComputedStyle(el).getPropertyValue('--reader-font-size'),image:getComputedStyle(el).getPropertyValue('--reader-image-max')}));
  await page.locator('#reader-font-up').click();const increased=await page.locator('#reader-page').evaluate(el=>({font:getComputedStyle(el).getPropertyValue('--reader-font-size'),image:getComputedStyle(el).getPropertyValue('--reader-image-max')}));expect(increased.font).not.toBe(initial.font);expect(increased.image).not.toBe(initial.image);
  await page.locator('#reader-chapters button').nth(1).click();await expect(page.locator('#reader-content')).toContainText('Another paragraph.');
  await expect(page.locator('#reader-chapters [aria-current="page"]')).toContainText('Second chapter');
  await expect(page.locator('#reader-page')).toBeFocused();
  await page.locator('#reader-page').focus();await page.keyboard.press('0');await expect(page.locator('#reader-font-value')).toHaveText('20 px');
  await page.setViewportSize({width:320,height:568});
  const readerToolbar = page.locator('.reader-header');
  await expect(readerToolbar.getByRole('button',{name:'Open another EPUB'})).toBeInViewport();
  await expect(readerToolbar.getByRole('button',{name:'Open editor'})).toBeInViewport();
  const [themeButton, editorButton] = await Promise.all([
    page.locator('#reader-theme').boundingBox(), page.locator('#reader-editor').boundingBox(),
  ]);
  expect(themeButton.x + themeButton.width).toBeLessThanOrEqual(editorButton.x);

  await page.locator('#reader-back').click();await expect(page.locator('#library')).toBeVisible();await expect(page.locator('body')).not.toHaveClass(/eclipse/);
  await page.reload();await expect(page.locator('body')).not.toHaveClass(/eclipse/);await expect(page.locator('#reader-theme')).toHaveAttribute('aria-pressed','false');
});
test('reader keeps translated written-number sections separate and numbers from zero',async({page})=>{
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>');
  zip.file('OEBPS/book.opf','<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Translated sections</dc:title></metadata><manifest><item id="four" href="four.xhtml" media-type="application/xhtml+xml"/><item id="five" href="five.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="four"/><itemref idref="five"/></spine></package>');
  zip.file('OEBPS/four.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Chapter Four: "The Little Girl Who Teases the Young Lady"</p><p>Fourth-section-only text.</p></body></html>');
  zip.file('OEBPS/five.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Chapter Five: "The Other Face"</p><p>Fifth-section-only text.</p></body></html>');
  const epubBuffer=await zip.generateAsync({type:'nodebuffer'});
  await page.goto('/');await page.locator('#reader-file').setInputFiles({name:'translated.epub',mimeType:'application/epub+zip',buffer:epubBuffer});
  await expect(page.locator('#reader-chapters button')).toHaveCount(2);await expect(page.locator('#reader-chapters button').first()).toHaveText(/^00/);await expect(page.locator('#reader-content')).toContainText('Fourth-section-only text.');
  await page.locator('#reader-chapters button').nth(1).click();await expect(page.locator('#reader-content')).toContainText('Fifth-section-only text.');await expect(page.locator('#reader-content')).not.toContainText('Fourth-section-only text.');
});
test('reader keeps inline gaiji punctuation out of the illustration flow',async({page})=>{
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>');
  zip.file('OEBPS/book.opf','<package><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="glyph" href="glyph.png" media-type="image/png"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('OEBPS/glyph.png',Buffer.from('89504e470d0a1a0a','hex'));
  zip.file('OEBPS/one.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter Four</h1><p>She swayed<img class="gaiji-line" src="glyph.png" alt="～"/>gently.</p></body></html>');
  await page.goto('/');await page.locator('#reader-file').setInputFiles({name:'gaiji.epub',mimeType:'application/epub+zip',buffer:await zip.generateAsync({type:'nodebuffer'})});
  await expect(page.locator('#reader-content')).toContainText('She swayed～gently.');await expect(page.locator('#reader-content img')).toHaveCount(0);
});
test('same project cannot be edited in two tabs',async({page,context})=>{
  await create(page);const second=await context.newPage();await second.goto('/');await second.locator('.project-card').first().click();
  await expect(second.locator('#library-status')).toContainText('already open in another tab');await second.close();
});
test('mobile library fits the viewport',async({page})=>{
  await page.setViewportSize({width:390,height:844});await create(page,'Mobile book');await leave(page);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
test('storage details use one compact lower-right tooltip',async({page})=>{
  await page.goto('/');
  await expect(page.locator('.storage-badge,.privacy-note')).toHaveCount(0);
  const tip=page.locator('.storage-tip');
  await expect(tip.locator('summary')).toBeVisible();
  await expect(page.locator('#storage-info')).toBeHidden();
  await tip.locator('summary').focus();
  await expect(page.locator('#storage-info')).toBeVisible();
  await tip.locator('summary').click();
  await expect(tip.locator('details')).toHaveAttribute('open','');
});
test('mobile editor collapses controls and gives source and translation equal scroll areas',async({page})=>{
  await page.setViewportSize({width:390,height:844});await create(page,'Mobile editor');const editor=page.frameLocator('#editor');
  await expect(editor.locator('.provider-disclosure')).not.toHaveAttribute('open','');await expect(editor.locator('.chapter-disclosure')).not.toHaveAttribute('open','');
  const source=await editor.locator('.pane-left').boundingBox(),translation=await editor.locator('.pane:not(.pane-left)').boundingBox();
  expect(translation.y).toBeGreaterThan(source.y);expect(Math.abs(source.height-translation.height)).toBeLessThanOrEqual(2);
  await expect(editor.locator('#src-txt')).toHaveCSS('overflow-y','auto');await expect(editor.locator('#tl-out')).toHaveCSS('overflow-y','auto');
  await editor.locator('#tl-out').focus();await expect(editor.locator('#tl-out')).toHaveCSS('outline-style','none');await expect(editor.locator('.pane:not(.pane-left)')).not.toHaveCSS('box-shadow','none');
  await editor.locator('#host-tools').click();await expect(editor.locator('#host-dictionary')).toBeVisible();await expect(editor.locator('#host-find-replace')).toBeVisible();await expect(editor.locator('#host-consistency')).toBeVisible();await editor.locator('#host-dictionary').click();await expect(page.locator('#dictionary-dialog')).toBeVisible();await page.getByRole('button',{name:'Close Japanese lookup'}).click();
  await openModelSettings(editor);await expect(editor.locator('.api-key-guide')).toBeVisible();await expect(editor.locator('.api-key-guide')).toHaveAttribute('target','_blank');
  const provider=await editor.locator('.provider-disclosure .mobile-disclosure-content').boundingBox(),keyField=await editor.locator('.provider-key-field').boundingBox(),modelField=await editor.locator('.provider-model-field').boundingBox();
  expect(modelField.y).toBeGreaterThan(keyField.y+keyField.height);expect(keyField.width).toBeLessThanOrEqual(provider.width);expect(modelField.width).toBeLessThanOrEqual(provider.width);
  await editor.locator('.provider-disclosure summary').click();
  await expect(editor.locator('.chapter-disclosure summary')).toBeVisible();
  await expect(editor.locator('#btn-tl')).toBeVisible();
  await expect(editor.locator('#btn-prev')).toBeVisible();
  await expect(editor.locator('#btn-next')).toBeVisible();
  await expect(editor.locator('#host-exports')).toBeVisible();
  await expect(editor.locator('.provider-disclosure')).not.toHaveAttribute('open','');
  await page.screenshot({path:'/tmp/dusktranslate-mobile-editor.png',fullPage:true,animations:'disabled'});
});
test('desktop model settings keep the key tucked away and align the form',async({page})=>{
  await page.setViewportSize({width:1600,height:900});await create(page,'Provider layout');const editor=page.frameLocator('#editor');
  await expect(editor.locator('#style-sel')).toHaveCount(0);
  await expect(editor.locator('#api-key')).toBeHidden();
  await openModelSettings(editor);
  const bar=await editor.locator('.key-bar').boundingBox();
  const keyControl=await editor.locator('.key-input-wrap').boundingBox();
  const modelControl=await editor.locator('.model-picker').boundingBox();
  expect(modelControl.y).toBeGreaterThan(keyControl.y+keyControl.height);
  expect(Math.abs(keyControl.x-modelControl.x)).toBeLessThanOrEqual(1);
  expect(bar.height).toBeLessThanOrEqual(70);
  expect(await editor.locator('.key-bar').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  expect(await editor.locator('.key-bar').evaluate(element=>getComputedStyle(element,'::after').content)).toBe('none');
  await editor.locator('#api-key').focus();await expect(editor.locator('#api-key')).toHaveCSS('outline-width','2px');
});
test('translation actions stay visible while the editor pane scrolls',async({page},testInfo)=>{
  await page.setViewportSize({width:1600,height:900});await create(page,'Sticky translation tools');const editor=page.frameLocator('#editor');
  await editorAction(page,'#host-mtl-toggle');
  const pane=editor.locator('.pane:not(.pane-left)'),label=pane.locator('.pane-lbl'),text=editor.locator('#tl-out');
  await editor.locator('#tl-out').evaluate(element=>{element.textContent='A translated paragraph.\n\n'.repeat(48);});
  await editor.locator('#host-menu').hover();
  await expect(text).toHaveCSS('scrollbar-width','thin');
  await expect(text).toHaveCSS('scrollbar-gutter','stable');
  await expect(text).toHaveCSS('scrollbar-color','rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)');
  const width=await text.evaluate(element=>element.clientWidth);
  expect(await text.evaluate(element=>element.offsetWidth-element.clientWidth)).toBeGreaterThan(0);
  await text.hover();
  await expect(text).not.toHaveCSS('scrollbar-color','rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)');
  expect(await text.evaluate(element=>element.clientWidth)).toBe(width);
  await text.evaluate(element=>{element.scrollTop=240;});
  expect(await text.evaluate(element=>element.scrollTop)).toBeGreaterThan(0);
  await pane.screenshot({path:testInfo.outputPath('hovered-text-scrollbar.png')});
  await expect(label).toHaveCSS('position','sticky');
  const paneBox=await pane.boundingBox(),labelBox=await label.boundingBox();
  expect(labelBox.y).toBeGreaterThanOrEqual(paneBox.y);expect(labelBox.y).toBeLessThanOrEqual(paneBox.y+25);
  await expect(editor.locator('#btn-retry')).toBeHidden();
  await editor.locator('#host-translation-more').click();
  await expect(editor.locator('#btn-retry')).toBeVisible();
});
test('AI Studio key formats enable the live model importer',async({page})=>{
  await create(page,'AI Studio key formats');const editor=page.frameLocator('#editor');
  for(const key of ['AIzaFAKE_TEST_KEY_123456789012345','AQ.TEST_AUTHORIZATION_KEY_123456789']){
    await openModelSettings(editor);await editor.locator('#api-key').fill(key);await expect(editor.locator('#key-status')).toContainText('Import models');await expect(editor.locator('#model-import')).toBeEnabled();await expect(editor.locator('#btn-tl')).toBeDisabled();
  }
});
test('chapter chunking keeps requests at 5000 characters and preserves source text',async({page})=>{
  await create(page,'Chunk boundaries');const editor=page.frameLocator('#editor');
  const result=await editor.locator('#src-txt').evaluate(()=>{
    const justOver='あ'.repeat(5001), tenThousand='い'.repeat(10000), short='う'.repeat(5000);
    const inspect=text=>{const chunks=splitTranslationChunks(text);return {count:chunks.length,lengths:chunks.map(chunk=>chunk.length),same:chunks.join('')===text};};
    return {justOver:inspect(justOver),tenThousand:inspect(tenThousand),short:inspect(short)};
  });
  expect(result.short).toEqual({count:1,lengths:[5000],same:true});
  expect(result.justOver.count).toBe(2);expect(result.justOver.lengths.every(length=>length<=5000)).toBe(true);expect(result.justOver.same).toBe(true);
  expect(result.tenThousand).toEqual({count:2,lengths:[5000,5000],same:true});
});
test('long chapters are translated sequentially in bounded requests',async({page})=>{
  const requests=[];
  await page.route('https://generativelanguage.googleapis.com/**',async route=>{
    requests.push(JSON.parse(route.request().postData()).contents[0].parts[0].text);
    const parts=requests.length===1
      ? [{text:'provider-native thought',thought:true},{text:'<think>visible reasoning</think>part 1'}]
      : [{text:'part 2'}];
    const response={candidates:[{content:{parts},finishReason:'STOP'}]};
    await route.fulfill({status:200,contentType:'text/event-stream',body:'data: '+JSON.stringify(response)+'\n\n'});
  });
  const longChapter={chapters:[{id:'p-long',text:'あ'.repeat(5001),jp_char_count:5001}]};
  await create(page,'Chunked request',{name:'long.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(longChapter))});
  const editor=page.frameLocator('#editor');await selectTestModel(editor);await openModelSettings(editor);await editor.locator('#api-key').fill('AQ.TEST_AUTHORIZATION_KEY_123456789');
  await editor.locator('#btn-tl').click();await expect(editor.locator('#tl-out')).toContainText('part 1');await expect(editor.locator('#tl-out')).toContainText('part 2');
  const sources=requests.map(promptTarget);
  expect(requests).toHaveLength(2);expect(sources.every(source=>source.length<=5000)).toBe(true);
  expect(sources.join('')).toBe(longChapter.chapters[0].text);
  expect(requests[1]).toContain('part 1');expect(await editor.locator('#tl-out').textContent()).toBe('part 1\n\npart 2');
});
test('model importer fetches live provider models and filters OpenRouter free models',async({page})=>{
  await page.route('https://generativelanguage.googleapis.com/v1beta/models',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({models:[
    {name:'models/gemini-live',displayName:'Gemini Live',inputTokenLimit:32000,supportedGenerationMethods:['generateContent']},
    {name:'models/embedding-only',displayName:'Embedding only',supportedGenerationMethods:['embedContent']}
  ]})}));
  await page.route('https://openrouter.ai/api/v1/models',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({data:[
    {id:'free/text-model:free',name:'Free text model',context_length:16000,pricing:{prompt:'0',completion:'0'},architecture:{output_modalities:['text']}},
    {id:'paid/text-model',name:'Paid text model',context_length:64000,pricing:{prompt:'0.000001',completion:'0.000002'},architecture:{output_modalities:['text']}},
    {id:'free/image-model:free',name:'Free image model',pricing:{prompt:'0',completion:'0'},architecture:{output_modalities:['image']}}
  ]})}));
  await create(page,'Live catalog');const editor=page.frameLocator('#editor');
  await openModelSettings(editor);await editor.locator('#api-key').fill('AQ.TEST_AUTHORIZATION_KEY_123456789');
  await editor.locator('#model-import').click();await expect(editor.locator('#model-import-dialog')).toBeVisible();await editor.locator('#import-free-models').click();
  await expect(editor.locator('#model-select')).toHaveValue('ai|gemini-live');await expect(editor.locator('#model-select option')).toHaveCount(1);await expect(editor.locator('#btn-tl')).toBeEnabled();
  await editor.getByRole('button',{name:'Close',exact:true}).click();
  await openModelSettings(editor);await editor.locator('#api-key').fill('sk-or-v1-TEST_AUTHORIZATION_KEY_123456789');
  await editor.locator('#model-import').click();await editor.locator('#import-free-models').click();
  await expect(editor.locator('#model-select')).toHaveValue('or|free/text-model:free');await expect(editor.locator('#model-select option')).toHaveCount(1);
  await editor.locator('#import-all-models').click();await expect(editor.locator('#model-select option')).toHaveCount(2);await expect(editor.locator('#model-select')).toHaveValue('or|free/text-model:free');
  await expect(editor.locator('#model-import-status')).toContainText('Imported 2');
  await editor.locator('#model-import-dialog').getByRole('button',{name:'Close',exact:true}).click();
  await editor.locator('#model-select').selectOption('or|paid/text-model');await expect(editor.locator('#btn-tl')).toBeEnabled();
});
test('Japanese source is selectable and includes the Yomitan iframe setup note',async({page})=>{
  await create(page,'Dictionary support');const editor=page.frameLocator('#editor');
  await expect(editor.locator('#src-txt')).toHaveAttribute('lang','ja');await expect(editor.locator('#src-txt')).toHaveAttribute('translate','no');
  await expect(editor.locator('#src-txt')).toHaveCSS('user-select','text');
  await editor.locator('#host-tools').click();await editor.locator('#host-dictionary').click();await expect(page.locator('#dictionary-dialog')).toBeVisible();
  await expect(page.locator('#dictionary-dialog')).toContainText('Show iframe popups in the root frame');
  await expect(page.locator('#dictionary-dialog')).toContainText('hold Shift and hover');
  const popup=await page.locator('#dictionary-dialog').boundingBox();expect(popup.width).toBeLessThanOrEqual(420);expect(popup.x+popup.width).toBeGreaterThan(1200);
  expect(parseFloat(await page.locator('.dictionary-help p').first().evaluate(element=>getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);
  await page.getByRole('button',{name:'Close Japanese lookup'}).focus();await expect(page.getByRole('button',{name:'Close Japanese lookup'})).toHaveCSS('outline-style','none');
  await page.mouse.click(20,400);await expect(page.locator('#dictionary-dialog')).not.toBeVisible();
  await editor.locator('#host-tools').click();await editor.locator('#host-dictionary').click();
  await expect(page.getByRole('link',{name:'Open Yomitan setup ↗'})).toHaveAttribute('href','https://yomitan.wiki/getting-started/');
  await expect(page.getByRole('link',{name:'Open Yomitan setup ↗'})).toHaveAttribute('target','_blank');
  await page.getByRole('button',{name:'Close Japanese lookup'}).click();await expect(page.locator('#dictionary-dialog')).not.toBeVisible();
});
test('login honestly reports missing configuration',async({page})=>{
  await page.goto('/');await page.locator('#account').click();await expect(page.locator('#auth-info')).toContainText('not configured');await expect(page.locator('#auth-submit')).toBeDisabled();await expect(page.locator('#google-auth button')).toBeDisabled();
});
test('image manager supports local projects and validates the source type',async({page})=>{
  await create(page,'Image manager');const editor=page.frameLocator('#editor');
  await editor.locator('#host-tools').click();await editor.locator('#host-images').click();
  await expect(page.locator('#images-dialog')).toBeVisible();
  await expect(page.locator('#images-status')).toContainText('does not contain an EPUB');
  await expect(page.locator('#images-preview')).toBeChecked();
});
test('accidental drops do not leave the standalone editor warning visible',async({page})=>{
  await create(page,'Drop warning');const editor=page.frameLocator('#editor');
  await editor.locator('body').evaluate(body=>body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()})));
  await expect(editor.locator('#statusbar')).not.toHaveClass(/show/);
  await expect(editor.locator('#statusbar')).not.toContainText('Create a new project');
});
test('selected text exposes the contextual ruby action',async({page})=>{
  await create(page,'Ruby selection');const editor=page.frameLocator('#editor');
  await editor.locator('#src-txt').evaluate(root=>{root.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));const range=document.createRange();range.selectNodeContents(root);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
  await expect(editor.getByRole('button',{name:'Add ruby text to selection'})).toBeHidden();
  await editor.locator('#src-txt').evaluate(()=>document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})));
  await expect(editor.getByRole('button',{name:'Add ruby text to selection'})).toBeVisible();
  expect(await editor.locator('#src-txt').evaluate(()=>{const selectionBox=getSelection().getRangeAt(0).getBoundingClientRect(),buttonBox=document.querySelector('.selection-tools').getBoundingClientRect();return buttonBox.bottom<=selectionBox.top+1;})).toBe(true);
  await editor.getByRole('button',{name:'Add ruby text to selection'}).click();
  await expect(page.locator('#ruby-dialog')).toBeVisible();
  await expect(page.locator('#ruby-error')).toContainText('cloud collaboration connects');
});
test('backup ZIP restores a project with its edited translation',async({page})=>{
  await create(page,'Backup source');const editor=page.frameLocator('#editor');await editor.locator('#tl-out').fill('Keep this translation.');
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  const pending=page.waitForEvent('download');await editorAction(page,'#host-backup');const file=await pending;
  const {readFile}=await import('node:fs/promises');const buffer=await readFile(await file.path());
  const archive=await JSZip.loadAsync(buffer);const manifest=JSON.parse(await archive.file('project.json').async('string'));
  expect(manifest.schemaVersion).toBe(3);expect(manifest.title).toBe('Backup source');expect(await archive.file('translation.txt').async('string')).toContain('Keep this translation.');
  await leave(page);await page.locator('#import-project').click();await expect(page.locator('#new-title-label')).toBeHidden();await page.locator('#new-file').setInputFiles({name:'backup.zip',mimeType:'application/zip',buffer});await page.locator('#create-submit').click();
  await expect(editor.locator('#tl-out')).toHaveText('Keep this translation.');
});
test('find review navigates without replacing and replacement needs an explicit value',async({page})=>{
  await create(page);const editor=page.frameLocator('#editor');
  async function openFindReplace(){await editorAction(page,'#host-find-replace');}
  await editor.locator('#tl-out').fill('cat dog');await openFindReplace();
  await page.locator('#find-text').fill('cat');await page.locator('#preview-btn').click();
  await expect(editor.locator('#host-find-navigator')).toBeVisible();await expect(page.locator('#find-position')).toHaveText('1 of 1');
  await expect(page.locator('#replace-btn')).toBeHidden();await page.locator('.match-item').click();await expect(page.locator('#find-replace-dialog')).not.toBeVisible();
  await expect(editor.locator('#host-find-navigator')).toBeVisible();await expect(editor.locator('#host-find-navigator output')).toHaveText('1 of 1');
  await editor.locator('#host-find-navigator button',{hasText:'Find'}).click();await expect(page.locator('#find-replace-dialog')).toBeVisible();await expect(page.locator('#find-text')).toHaveValue('cat');await page.getByRole('button',{name:'Close',exact:true}).click();await expect(editor.locator('#host-find-navigator')).toBeHidden();
  await openFindReplace();
  await page.locator('#find-text').fill('dog');await expect(page.locator('#replace-btn')).toBeHidden();
  await page.locator('#find-text').fill('cat');await page.locator('#replace-text').fill('$&');await page.locator('#preview-btn').click();await page.locator('#replace-btn').click();
  await expect(editor.locator('#tl-out')).toHaveText('$& dog');
  await editor.locator('#tl-out').fill('cat');await openFindReplace();await page.locator('#find-text').fill('cat');await page.locator('#replace-text').fill('fox');await page.locator('#preview-btn').click();await page.locator('#replace-btn').click();
  await expect(editor.locator('#tl-out')).toHaveText('fox');await editor.locator('#host-tools').click();await editor.locator('#host-undo-find-replace').click();await expect(editor.locator('#tl-out')).toHaveText('cat');
});
test('find and replace supports substring and exact-word matching',async({page})=>{
  await create(page);const editor=page.frameLocator('#editor');
  await editor.locator('#tl-out').fill('Charlotte met Char. A character watched.');await editorAction(page,'#host-find-replace');
  await page.locator('#find-text').fill('Char');await page.locator('#preview-btn').click();
  await expect(page.locator('#find-position')).toHaveText('1 of 3');await expect(page.locator('.match-item')).toHaveCount(3);
  await page.locator('#find-match-mode').selectOption('word');await page.locator('#preview-btn').click();
  await expect(page.locator('#find-position')).toHaveText('1 of 1');await expect(page.locator('.match-item')).toHaveCount(1);
  await page.locator('#replace-text').fill('Sam');await page.locator('#preview-btn').click();await page.locator('#replace-btn').click();
  await expect(editor.locator('#tl-out')).toHaveText('Charlotte met Sam. A character watched.');
});
test('find and replace honors exact case matching',async({page})=>{
  await create(page);const editor=page.frameLocator('#editor');
  await editor.locator('#tl-out').fill('Fiancée fiancée FIANCÉE');await editorAction(page,'#host-find-replace');
  await page.locator('#find-text').fill('fiancée');await page.locator('#preview-btn').click();
  await expect(page.locator('.match-item')).toHaveCount(3);
  await page.locator('#case-sensitive').check();await page.locator('#preview-btn').click();
  await expect(page.locator('.match-item')).toHaveCount(1);
  await page.locator('#find-text').fill('Fiancée');await page.locator('#preview-btn').click();
  await expect(page.locator('.match-item')).toHaveCount(1);
});
test('community consistency action analyzes repeated passages',async({page})=>{
  const repeated={chapters:[
    {id:'p-001',text:'これは十分に長い繰り返しの文章です。',jp_char_count:17},
    {id:'p-002',text:'これは十分に長い繰り返しの文章です。',jp_char_count:17}
  ]};
  await create(page,'Consistency navigation',{name:'repeated.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(repeated))});
  const editor=page.frameLocator('#editor');await editor.locator('#tl-out').fill('This is the first long translation wording.');await editor.locator('#btn-next').click();await editor.locator('#tl-out').fill('This is a different long translation wording.');
  await editorAction(page,'#host-consistency');await expect(page.locator('#consistency-dialog')).toBeVisible();
  await expect(page.locator('#consistency-status')).toContainText(/potential inconsistenc/);
});
test('spellcheck setting and its menu label survive a reload',async({page})=>{
  await create(page);const editor=page.frameLocator('#editor');await editor.locator('#host-tools').click();await editor.locator('#host-spellcheck').click();
  await expect(editor.locator('#host-spellcheck')).toHaveText('Spell check: off');await page.waitForTimeout(1300);await page.reload();await page.locator('.project-card').first().click();
  await editor.locator('#tl-out').waitFor();await expect(editor.locator('#tl-out')).toHaveAttribute('spellcheck','false');await editor.locator('#host-tools').click();await expect(editor.locator('#host-spellcheck')).toHaveText('Spell check: off');
});
test('stream interruptions preserve short partial output and lock navigation',async({page})=>{
  let requestKey='';
  let requestStarted;const started=new Promise(resolve=>requestStarted=resolve);
  let releaseResponse;const responseReleased=new Promise(resolve=>releaseResponse=resolve);
  await page.route('https://generativelanguage.googleapis.com/**',async route=>{
    requestKey=route.request().headers()['x-goog-api-key'] || '';
    requestStarted();
    await responseReleased;
    await route.fulfill({status:200,contentType:'text/event-stream',body:'data: '+JSON.stringify({candidates:[{content:{parts:[{text:'Short partial output'}]}}]})+'\n\n'});
  });
  await create(page);const editor=page.frameLocator('#editor');await selectTestModel(editor);await openModelSettings(editor);await editor.locator('#api-key').fill('AQ.TEST_AUTHORIZATION_KEY_123456789');
  await editor.locator('#btn-tl').click();await started;await editor.locator('#host-menu').click();await expect(editor.locator('#host-library')).toBeDisabled();await editor.locator('#host-menu').click();await editor.locator('#btn-next').click();
  await expect(editor.locator('#src-txt')).toContainText('Chapter one');
  releaseResponse();
  expect(requestKey).toBe('AQ.TEST_AUTHORIZATION_KEY_123456789');
  await expect(editor.locator('.partial-badge')).toBeVisible();await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  await page.reload();await page.locator('.project-card').first().click();
  await expect(editor.locator('#tl-out')).toContainText('Short partial output');await expect(editor.locator('.partial-badge')).toBeVisible();
});
test('retry continues a partial translation instead of restarting the chapter',async({page})=>{
  const prompts=[];
  await page.route('https://generativelanguage.googleapis.com/**',async route=>{
    prompts.push(JSON.parse(route.request().postData()).contents[0].parts[0].text);
    const parts=prompts.length === 1 ? [{text:'First completed part'}] : prompts.length === 2 ? [{text:'Existing partial'}] : [{text:' continuation'}];
    const candidate={content:{parts}};
    if (prompts.length !== 2) candidate.finishReason='STOP';
    if (prompts.length === 3) await new Promise(resolve=>setTimeout(resolve,300));
    await route.fulfill({status:200,contentType:'text/event-stream',body:'data: '+JSON.stringify({candidates:[candidate]})+'\n\n'});
  });
  const source='あ'.repeat(5001);
  await create(page,'Resume chunks',{name:'resume.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({chapters:[{id:'p-resume',text:source,jp_char_count:5001}]}))});
  const editor=page.frameLocator('#editor');await selectTestModel(editor);await openModelSettings(editor);await editor.locator('#api-key').fill('AQ.TEST_AUTHORIZATION_KEY_123456789');
  await editor.locator('#btn-tl').click();await expect(editor.locator('.partial-badge')).toBeVisible();
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');await page.reload();await page.locator('.project-card').first().click();
  await selectTestModel(editor);await openModelSettings(editor);await editor.locator('#api-key').fill('AQ.TEST_AUTHORIZATION_KEY_123456789');await expect(editor.locator('.partial-badge')).toBeVisible();
  await editor.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(editor.locator('#btn-retry')).toHaveText('Resuming…');await expect(editor.locator('#btn-retry')).toBeDisabled();
  await expect(editor.locator('#tl-out')).toHaveText('First completed part\n\nExisting partial continuation');await expect(editor.locator('.partial-badge')).toHaveCount(0);
  await expect(editor.locator('#btn-retry')).toBeHidden();
  await editor.locator('#host-translation-more').click();
  await expect(editor.locator('#btn-retry')).toHaveText('Retry');await expect(editor.locator('#btn-retry')).toBeEnabled();
  const sources=prompts.map(promptTarget);
  expect(prompts).toHaveLength(3);expect(sources[1]).toBe(sources[2]);expect(sources[2].length).toBeLessThan(source.length);expect(prompts[2]).toContain('The reference is the existing partial translation of this target passage.');expect(prompts[2]).toContain('Existing partial');
});
test('legacy partials recover the untranslated source paragraphs',async({page})=>{
  let prompt='';
  await page.route('https://generativelanguage.googleapis.com/**',async route=>{
    prompt=JSON.parse(route.request().postData()).contents[0].parts[0].text;
    await route.fulfill({status:200,contentType:'text/event-stream',body:'data: '+JSON.stringify({candidates:[{content:{parts:[{text:'Third translation'}]},finishReason:'STOP'}]})+'\n\n'});
  });
  const source='第一段落。\n\n第二段落。\n\n第三段落。';
  await create(page,'Legacy recovery',{name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({chapters:[{id:'p-legacy',text:source,jp_char_count:15}]}))});
  const editor=page.frameLocator('#editor');await selectTestModel(editor);await openModelSettings(editor);await editor.locator('#api-key').fill('AQ.TEST_AUTHORIZATION_KEY_123456789');
  await editor.locator('#tl-out').evaluate(()=>{translations['p-legacy']='First translation.\n\nSecond translation.…PARTIAL';partialResumes={};selectCh(0);});
  await editor.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(editor.locator('#tl-out')).toHaveText('First translation.\n\nSecond translation.Third translation');
  expect(prompt).toContain('第三段落。');expect(prompt).not.toContain('第一段落。');expect(prompt).not.toContain('第二段落。');
});
test('capture library and editor layouts',async({page})=>{
  await page.goto('/');await page.screenshot({path:'/tmp/dusktranslate-empty.png',fullPage:true,animations:'disabled'});
  await create(page,'A small book of everyday Japanese');await page.frameLocator('#editor').locator('#tl-out').fill('Every day begins with a new sentence.');
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  await page.screenshot({path:'/tmp/dusktranslate-workspace.png',fullPage:true,animations:'disabled'});
  await leave(page);await page.screenshot({path:'/tmp/dusktranslate-library.png',fullPage:true,animations:'disabled'});
  await page.locator('#theme').click();await page.screenshot({path:'/tmp/dusktranslate-eclipse.png',fullPage:true,animations:'disabled'});await page.locator('#theme').click();
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:'/tmp/dusktranslate-mobile.png',fullPage:true,animations:'disabled'});
});

test('collection navigation, search shortcut and layout preferences work',async({page})=>{
  await create(page,'A quiet afternoon');await leave(page);
  await expect(page.locator('#active-count')).toHaveText('1');
  await expect(page.locator('#view-gallery')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#projects')).toHaveClass(/gallery-view/);
  await expect(page.locator('#resume-languages')).toHaveText('日本語 → English');
  await expect(page.locator('#resume-languages')).toHaveCSS('border-top-style','none');
  await page.keyboard.press('/');await expect(page.locator('#search')).toBeFocused();
  await page.locator('#search').fill('no such book');await expect(page.locator('.empty')).toContainText('No projects match that title');
  await expect(page.locator('#resume-strip')).toBeHidden();await page.getByRole('button',{name:'Clear search'}).click();
  await page.locator('#view-list').click();await page.reload();await expect(page.locator('#view-list')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#projects')).toHaveClass(/list-view/);
  await page.locator('#nav-archived').click();await expect(page.locator('#collection-title')).toHaveText('Archived projects');
  await expect(page.locator('#nav-archived')).toHaveAttribute('aria-current','page');
  await page.getByRole('button',{name:'Back to my library'}).click();await expect(page.locator('.project-card')).toHaveCount(1);
  await page.locator('#resume-project').click();await expect(page.frameLocator('#editor').locator('#src-txt')).not.toBeEmpty();
});

test('the empty library offers project creation',async({page})=>{
  await page.goto('/');
  await expect(page.locator('.empty')).toContainText('No translation projects yet.');
  await page.getByRole('button',{name:'Start translating'}).click();await expect(page.locator('#project-dialog')).toBeVisible();
});

test('desktop, tablet and small-phone controls remain within the window',async({page})=>{
  for(const width of [320,768,1920]){
    await page.setViewportSize({width,height:1000});await page.goto('/');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for(const id of ['account','theme','new-project','search','refresh','nav-archived']){
      const bounds=await page.locator('#'+id).boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(width);
    }
  }
});

test('the library shell is flat in both themes and the logo loads',async({page})=>{
  await page.setViewportSize({width:1920,height:1080});await page.goto('/');
  const bounds=await page.locator('.app-window').boundingBox();expect(bounds.width).toBeGreaterThan(1800);
  await expect(page.locator('#brand img')).toHaveJSProperty('naturalWidth',64);
  const favicon=await page.request.get('/brand/dusk-mark.svg');expect(favicon.ok()).toBe(true);
  const shell=page.locator('.app-window');
  await expect(shell).toHaveCSS('background-color','rgb(0, 0, 0)');
  await expect(shell).toHaveCSS('border-width','0px');
  await expect(shell).toHaveCSS('box-shadow','none');
  await page.locator('#theme').click();
  await expect(page.locator('body')).not.toHaveClass(/eclipse/);
  await expect(shell).toHaveCSS('background-color','rgb(248, 243, 234)');
  await expect(shell).toHaveCSS('border-width','0px');
  await page.reload();
  await expect(page.locator('#theme')).toHaveAttribute('aria-pressed','false');
});

test('focus mode gives text more room without losing chapter and tool controls',async({page},testInfo)=>{
  await create(page,'Focus mode test');
  const editor=page.frameLocator('#editor');
  const panes=editor.locator('.panes');
  const focus=editor.locator('#host-focus-mode');
  const before=await panes.boundingBox();
  await focus.click();
  await expect(focus).toHaveText('Exit focus mode');
  await editor.locator('#host-project-title').click();
  await expect(focus).toBeVisible();
  await expect(editor.getByRole('link',{name:'Return to DuskTranslate home'})).toHaveCSS('width','30px');
  await editor.locator('#host-focus-tools').focus();
  await page.keyboard.press('Tab');
  await expect(focus).toBeFocused();
  await expect(focus).toHaveCSS('outline-width','2px');
  expect(await focus.evaluate(node=>{
    const probe=document.createElement('span');probe.style.color='var(--accent)';node.append(probe);
    const matches=getComputedStyle(node).outlineColor===getComputedStyle(probe).color;probe.remove();return matches;
  })).toBe(true);
  await page.screenshot({path:testInfo.outputPath('editor-orange-focus.png')});
  await expect(editor.locator('#workspace-chapter-sidebar')).toBeHidden();
  await expect(editor.locator('#host-tools')).toBeHidden();
  const after=await panes.boundingBox();
  expect(after.width).toBeGreaterThan(before.width);
  await editor.locator('#btn-next').click();
  await expect(editor.locator('#src-txt')).toContainText('Chapter two');
  await editor.getByRole('button',{name:'Show chapters'}).click();
  await expect(editor.locator('#ch-list')).toBeVisible();
  await editor.getByRole('button',{name:'Hide chapters'}).click();
  await editor.getByRole('button',{name:'Show tools'}).click();
  await expect(editor.locator('#host-tools')).toBeVisible();
  await editor.getByRole('button',{name:'Hide tools'}).click();
  await page.screenshot({path:testInfo.outputPath('editor-focus-desktop.png')});
  await page.setViewportSize({width:390,height:600});
  await expect(focus).toBeInViewport();
  await expect(editor.locator('#tl-out')).toBeInViewport();
  await page.screenshot({path:testInfo.outputPath('editor-focus-mobile.png')});
  await focus.click();
  await expect(editor.locator('#host-tools')).toBeVisible();
});

test('editor shortcuts open named tools without interrupting text entry',async({page})=>{
  await create(page,'Shortcut checks');
  const editor=page.frameLocator('#editor');
  const tool=editor.locator('#host-tools');
  await tool.focus();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect(editor.locator('#src-txt')).toContainText('Chapter two');
  await page.keyboard.press('Alt+Shift+KeyF');
  await expect(page.getByRole('dialog',{name:'Find and replace'})).toBeVisible();
  await page.keyboard.press('Escape');

  await editor.locator('#tl-out').fill('Working translation');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await expect(editor.locator('#src-txt')).toContainText('Chapter two');
  await expect(editor.locator('#tl-out')).toContainText('Working translation');
  await page.keyboard.press('Alt+Shift+KeyF');
  await expect(page.locator('#find-replace-dialog')).toBeHidden();

  await tool.click();
  await editor.locator('#host-shortcuts').click();
  await expect(editor.getByRole('dialog',{name:'Keyboard shortcuts'})).toContainText('Find and replace');
  await page.keyboard.press('Escape');
  await expect(tool).toBeFocused();
  await page.keyboard.press('Alt+Shift+KeyE');
  await expect(editor.locator('#btn-epub-export')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor.locator('#host-exports')).toBeFocused();
});

test('closing shortcut help does not steal focus from the next shortcut',async({page})=>{
  await create(page,'Shortcut focus checks');
  const editor=page.frameLocator('#editor');
  const tools=editor.locator('#host-tools');
  await tools.click();
  await editor.locator('#host-shortcuts').click();
  const help=editor.getByRole('dialog',{name:'Keyboard shortcuts'});
  await expect(help).toBeVisible();

  await help.evaluate(dialog=>new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(),{once:true});
    dialog.querySelector('button').click();
    dialog.ownerDocument.activeElement.dispatchEvent(new KeyboardEvent('keydown',{
      key:'E',code:'KeyE',altKey:true,shiftKey:true,bubbles:true,cancelable:true,
    }));
  }));
  const exports=editor.locator('#host-exports');
  await expect(exports).toHaveAttribute('aria-expanded','true');
  await expect(exports).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(exports).toHaveAttribute('aria-expanded','false');
  await expect(exports).toBeFocused();
});

test('Glossary and translation import retain readable Eclipse hover colours',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('theme','eclipse'));
  await create(page);
  const editor=page.frameLocator('#editor');
  const glossary=editor.getByRole('button',{name:'Glossary',exact:true});
  await glossary.hover();
  await expect(glossary).toHaveCSS('color','rgb(232, 232, 232)');
  await expect(glossary).toHaveCSS('background-color','rgb(13, 13, 13)');
  await editor.locator('#host-tools').click();
  const importTranslation=editor.getByRole('button',{name:'Import translation TXT'});
  await importTranslation.hover();
  await expect(importTranslation).toHaveCSS('color','rgb(232, 232, 232)');
  await expect(importTranslation).toHaveCSS('background-color','rgb(13, 13, 13)');
});
