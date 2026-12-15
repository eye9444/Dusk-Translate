import { test, expect } from '@playwright/test';

test('presence avatars and matching remote cursors stay outside editable content',async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>sessionStorage.setItem('dusk-guest','true'));
  await page.goto('/');
  await page.locator('#new-project').click();
  await page.locator('#new-title').fill('Presence test');
  await page.locator('#new-file').setInputFiles({name:'source.txt',mimeType:'text/plain',buffer:Buffer.from('A source paragraph for shared cursor testing.')});
  await page.getByRole('button',{name:'Create project',exact:true}).click();
  const editor=page.frameLocator('#editor');
  await expect(editor.locator('#src-txt')).toContainText('A source paragraph');
  await page.evaluate(()=>window.addEventListener('message',event=>{
    if(event.source===document.getElementById('editor').contentWindow && event.data.type==='editor:presence-location') window.observedPresence=event.data.location;
  }));
  await editor.locator('#src-txt').evaluate(root=>{
    const range=document.createRange();range.setStart(root.firstChild,5);range.collapse(true);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
  });
  await expect.poll(()=>page.evaluate(()=>window.observedPresence?.offset)).toBe(5);
  await page.evaluate(()=>{
    const location={...window.observedPresence,visible:true,active:true};
    window.presenceFixture={type:'host:presence',selfId:'self',members:[
      {user_id:'peer',display_name:'Other Editor',online:true,location},
      {user_id:'offline',display_name:'Offline Member',online:false,location:{}},
    ]};
    document.getElementById('editor').contentWindow.postMessage(window.presenceFixture,window.location.origin);
  });
  await expect(editor.locator('.collaborator-avatar[data-online="true"]')).toHaveAttribute('aria-label','Other Editor: Editing');
  await expect(editor.locator('.collaborator-avatar[data-online="false"]')).toHaveAttribute('aria-label','Offline Member: Offline');
  await expect(editor.locator('.collaborator-caret')).toHaveCount(1);
  await expect(editor.locator('#src-txt')).not.toContainText('Other Editor');
  const identity=await editor.locator('.host-identity').boundingBox();
  const presence=await editor.locator('#collaborator-presence').boundingBox();
  expect(presence.y).toBeGreaterThanOrEqual(identity.y+identity.height-1);
  expect(await editor.locator('html').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  await page.evaluate(()=>{
    window.presenceFixture.members[0].location.fingerprint='different-document';
    document.getElementById('editor').contentWindow.postMessage(window.presenceFixture,location.origin);
  });
  await expect(editor.locator('.collaborator-caret')).toHaveCount(0);
  await page.evaluate(()=>document.getElementById('editor').contentWindow.postMessage({type:'host:presence',unavailable:true},location.origin));
  await expect(editor.locator('#collaborator-presence')).toHaveText('Presence unavailable');
});

test('desktop model settings keep collaborator and action controls within the header',async ({page})=>{
  await page.setViewportSize({width:1800,height:900});
  await page.addInitScript(()=>sessionStorage.setItem('dusk-guest','true'));
  await page.goto('/');
  await page.locator('#new-project').click();
  await page.locator('#new-title').fill('Presence layout test');
  await page.locator('#new-file').setInputFiles({name:'source.txt',mimeType:'text/plain',buffer:Buffer.from('A source paragraph.')});
  await page.getByRole('button',{name:'Create project',exact:true}).click();
  const editor=page.frameLocator('#editor');
  await expect(editor.locator('#src-txt')).toContainText('A source paragraph');
  await editor.locator('.key-status').evaluate(element=>{element.textContent='Google AI Studio key set - ready';});
  await editor.locator('#host-save-status').evaluate(element=>{element.textContent='Saved to your account';});
  await page.evaluate(()=>document.getElementById('editor').contentWindow.postMessage({
    type:'host:presence',selfId:'self',members:[
      {user_id:'self',display_name:'Account Builder',online:true,location:{}},
      {user_id:'peer',display_name:'Lead Member',online:false,location:{}},
    ],
  },location.origin));
  await expect(editor.locator('.collaborator-avatar')).toHaveCount(2);
  await expect.poll(()=>editor.locator('.key-bar').evaluate(element=>getComputedStyle(element).flexWrap)).toBe('nowrap');
  await expect(editor.locator('.provider-feedback')).toBeHidden();
  await editor.locator('#host-tools').click();
  await editor.locator('#host-mtl-toggle').click();
  const model=await editor.locator('.provider-disclosure summary').boundingBox();
  const status=await editor.locator('#host-save-status').boundingBox();
  const presence=await editor.locator('#collaborator-presence').boundingBox();
  const actions=await editor.locator('.host-header-actions').boundingBox();
  expect(presence.x+presence.width).toBeLessThanOrEqual(model.x+1);
  expect(status.x+status.width).toBeLessThanOrEqual(presence.x+1);
  expect(model.x+model.width).toBeLessThanOrEqual(actions.x+1);
  await editor.locator('.provider-disclosure summary').click();
  await expect(editor.locator('.provider-feedback')).toBeVisible();
  expect(await editor.locator('.key-bar').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
});

test('editor header announcements clear after ten seconds',async ({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('dusk-guest','true'));
  await page.goto('/');
  await page.locator('#new-project').click();
  await page.locator('#new-title').fill('Announcement timeout test');
  await page.locator('#new-file').setInputFiles({name:'source.txt',mimeType:'text/plain',buffer:Buffer.from('A source paragraph.')});
  await page.getByRole('button',{name:'Create project',exact:true}).click();
  const editor=page.frameLocator('#editor');
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  await expect(editor.locator('#host-save-status')).toHaveText('Saved on this device');
  await expect(page.locator('#save-status')).toBeEmpty({timeout:11000});
  await expect(editor.locator('#host-save-status')).toBeEmpty();
});
