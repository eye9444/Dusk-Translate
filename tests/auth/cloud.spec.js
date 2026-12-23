import {test,expect} from '@playwright/test';
import {LATEST_RELEASE_ID} from '../../web/src/releases.js';
const user={id:'44444444-4444-4444-8444-444444444444',email:'cloud@example.test',aud:'authenticated',role:'authenticated'};
function session(){const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return {access_token:`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.test`,refresh_token:'cloud-test-refresh',token_type:'bearer',expires_in:3600,user};}
async function backend(context,state){
  await context.route('**/api/account-preferences',route=>route.fulfill({json:{lastSeenRelease:LATEST_RELEASE_ID}}));
  await context.route('https://dusk-test.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(url.pathname.endsWith('/token'))return route.fulfill({json:session()});
    if(url.pathname.endsWith('/user'))return route.fulfill({json:user});
    if(url.pathname.endsWith('/settings'))return route.fulfill({json:{external:{google:true,email:true}}});
    if(url.pathname.endsWith('/logout'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/rpc/workflow_dashboard'))return route.fulfill({json:{config:{enabled:Boolean(state.workflowEnabled),lead_id:state.leadId||user.id,proofreader_enabled:true,qc_enabled:true},role:state.workflowEnabled?(state.reviewRoles?.[0]||'lead'):null,roles:state.workflowEnabled?(state.reviewRoles||['lead',...(state.assignedStages||['qc'])]):[],members:state.members||[],chapters:state.workflowChapter?[state.workflowChapter]:[]}});
    if(url.pathname.endsWith('/rpc/project_entitlements'))return route.fulfill({json:{tier:'advanced'}});
    if(url.pathname.endsWith('/rpc/project_mtl_policy')){
      const {new_allowed}=req.postDataJSON();
      if(typeof new_allowed==='boolean')state.mtlAllowed=new_allowed;
      return route.fulfill({json:{allowed:state.mtlAllowed!==false,canManage:true}});
    }
    if(url.pathname.endsWith('/rpc/list_project_collaborators'))return route.fulfill({json:[]});
    if(url.pathname.endsWith('/rpc/workflow_chapter_revisions'))return route.fulfill({json:state.revisions||[{revision_number:1,to_stage:'lead',translation:'Earlier draft',base_mtl:'Machine reference for the original'}]});
    if(url.pathname.endsWith('/rpc/workflow_chapter_action')){
      const action=req.postDataJSON();
      state.action=action;
      const stage=action.operation==='return'?action.payload.targetStage:state.nextStage;
      state.workflowChapter={chapter_id:action.target_chapter,stage,current_revision:action.payload.expectedRevision+1};
      if(action.operation==='return')state.revisions=[{revision_number:state.workflowChapter.current_revision,
        to_stage:stage,translation:action.payload.translation,note:action.payload.note}];
      return route.fulfill({json:{stage}});
    }
    if(url.pathname.endsWith('/rpc/set_workflow_member_stages')){state.assignedStages=req.postDataJSON().new_stages;return route.fulfill({json:null});}
    if(url.pathname.endsWith('/rpc/configure_project_workflow')){
      state.workflowEnabled=req.postDataJSON().workflow_enabled;
      return route.fulfill({json:null});
    }
    if(url.pathname.endsWith('/rpc/workflow_published_translations')){state.publishedReads=(state.publishedReads||0)+1;return route.fulfill({json:{}});}
    if(url.pathname.includes('/storage/v1/object/')){
      if(method==='POST'){state.uploaded=req.postDataBuffer().toString().includes('Original test chapter');return route.fulfill({json:{Key:'books/test'}});}
      return route.fulfill({contentType:'text/plain',body:state.source});
    }
    if(url.pathname.includes('/rest/v1/projects')){
      if(method==='GET'){
        if(state.failList)return route.fulfill({status:503,json:{message:'Temporarily unavailable'}});
        if(url.searchParams.get('limit')==='0')return route.fulfill({json:[]});
        if(url.searchParams.has('id'))return route.fulfill({json:state.row});
        const row=state.row?{...state.row}:null;if(row)delete row.snapshot;
        return route.fulfill({json:row?[row]:[]});
      }
      if(method==='POST'){state.row={...req.postDataJSON(),revision:1,archived:false,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};return route.fulfill({json:state.row});}
      if(method==='PATCH'){
        if(state.failSave)return route.fulfill({status:503,json:{message:'Temporarily unavailable'}});
        if(url.searchParams.get('revision')!==`eq.${state.row.revision}`)return route.fulfill({json:[]});
        state.row={...state.row,...req.postDataJSON(),revision:state.row.revision+1,updated_at:new Date().toISOString()};return route.fulfill({json:[state.row]});
      }
    }
    return route.fulfill({json:{}});
  });
}
async function signin(page,remember=true){
  await page.goto('/');await page.locator('#welcome-signin').click();await page.locator('#email').fill(user.email);await page.locator('#password').fill('TestPassword123!');
  await page.locator('#remember-me').setChecked(remember);await page.locator('#auth-submit').click();await expect(page.locator('#account')).toHaveText('Account');
}
test('cloud saves original, translation, glossary and position across a fresh browser',async({page,context,browser,storageState})=>{
  const state={source:'Original test chapter\n\nA second paragraph.'};await backend(context,state);await signin(page);
  await page.locator('#new-project').click();await page.locator('#new-title').fill('Cloud book');await page.locator('#new-file').setInputFiles({name:'cloud.txt',mimeType:'text/plain',buffer:Buffer.from(state.source)});await page.locator('#create-submit').click();
  const editor=page.frameLocator('#editor');await expect(editor.locator('#src-txt')).toContainText('Original test chapter');
  await editor.locator('#tl-out').fill('A saved cloud translation.');await editor.getByRole('button',{name:'Glossary',exact:true}).click();await editor.locator('#glossary').fill('name = Name');
  await editor.locator('#host-tools').click();await editor.locator('#host-mtl-toggle').click();
  await editor.locator('.provider-disclosure summary').click();await editor.locator('#api-key').fill('DO_NOT_SAVE_THIS_PROVIDER_KEY');await expect(page.locator('#save-status')).toHaveText('Saved to your account');
  expect(state.uploaded).toBe(true);expect(JSON.stringify(state.row)).not.toContain('DO_NOT_SAVE');expect(state.row.snapshot.glossary).toBe('name = Name');
  await page.locator('.spending-notice').getByRole('button',{name:'Cancel',exact:true}).click();
  await editor.locator('#host-tools').click();await editor.locator('#host-mtl-project').click();
  await expect(editor.locator('#btn-tl')).toBeHidden();
  await expect(editor.locator('#tl-out')).toHaveText('A saved cloud translation.');
  const other=await browser.newContext({baseURL:'http://127.0.0.1:4174',reducedMotion:'reduce',storageState});await backend(other,state);
  try{
    const second=await other.newPage();await second.goto('http://127.0.0.1:4174/');await signin(second);
    await second.locator('.project-card').first().click();
    await expect(second.frameLocator('#editor').locator('#tl-out')).toHaveText('A saved cloud translation.');
    await expect(second.frameLocator('#editor').locator('#api-key')).toHaveValue('');
    await second.frameLocator('#editor').locator('#host-tools').click();
    await expect(second.frameLocator('#editor').locator('#host-mtl-toggle')).toBeDisabled();
  }finally{await other.close();}
});
test('private reader uses saved translations while team review stays in progress',async({page,context},testInfo)=>{
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(()=>localStorage.setItem('theme','eclipse'));
  const id='12345678-1234-4234-8234-123456789abc';
  const teammate='55555555-5555-4555-8555-555555555555';
  const state={source:'Original text',workflowEnabled:true,leadId:teammate,reviewRoles:['qc'],
    workflowChapter:{chapter_id:'one',stage:'qc',current_revision:2},
    members:[{userId:teammate,email:'teammate@example.test',roles:['translator','proofreader','lead']}],
    revisions:[{revision_number:2,to_stage:'qc',translation:'Earlier draft',base_mtl:'Machine reference for the original'},
      {revision_number:1,to_stage:'proofreader',translation:'First handoff'}],row:{
    id,owner_id:user.id,title:'Team book',revision:1,file_name:'book.txt',file_path:`${user.id}/${id}/original`,
    snapshot:{novel:{chapters:[{id:'one',title:'Opening chapter',text:'Original text'}]},translations:{one:'Complete draft'}},
  }};
  await backend(context,state);await signin(page);
  await page.goto(`/reader?project=${id}&edition=translated`);
  await expect(page.locator('#reader-content')).toContainText('Complete draft');
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  await page.screenshot({path:testInfo.outputPath('private-reader.png')});
  expect(state.publishedReads).toBeUndefined();
  expect(state.workflowEnabled).toBe(true);

  await page.goto('/home');
  await page.getByRole('button',{name:'Resume project'}).click();
  const editor=page.frameLocator('#editor');
  for(const name of ['Review chapter','Review workflow','Export']){
    const control=editor.getByRole('button',{name,exact:true});
    await control.hover();
    expect(await control.evaluate(node=>getComputedStyle(node).color)).toBe(await editor.locator('body').evaluate(node=>getComputedStyle(node).color));
    await control.screenshot({path:testInfo.outputPath(`hover-${name.toLowerCase().replaceAll(' ','-')}.png`)});
  }
  await editor.getByRole('button',{name:'Review workflow'}).click();
  const workflow=page.getByRole('dialog',{name:'Team workflow'});
  await expect(workflow.locator('#workflow-members')).toContainText('You');
  await expect(workflow.locator('#workflow-stages')).toContainText('Published');
  await expect(workflow.getByRole('group',{name:'Review stages for teammate@example.test'}).getByRole('checkbox',{name:'Translation'})).toBeChecked();
  await workflow.getByRole('group',{name:'Review stages for You'}).getByRole('checkbox',{name:'Proof-reading'}).check();
  await expect.poll(()=>state.assignedStages).toEqual(['proofreader','qc']);
  await expect(workflow.locator('.workflow-member').filter({hasText:'teammate@example.test'}).locator('.workflow-lead-tag')).toHaveText('Lead');
  await expect(workflow.getByRole('button',{name:'Opening chapter',exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('visual-workflow.png')});
  await workflow.getByRole('button',{name:'Opening chapter',exact:true}).click();
  await expect(workflow).toBeHidden();
  await editor.getByRole('button',{name:'Show changes'}).click();
  await expect(editor.locator('.editor-review-line.removed')).toContainText('Earlier draft');
  await expect(editor.locator('.editor-review-line.added')).toContainText('Complete draft');
  await editor.getByRole('combobox',{name:'Compare with revision'}).selectOption('1');
  await expect(editor.locator('.editor-review-line.removed')).toContainText('First handoff');
  await page.screenshot({path:testInfo.outputPath('editor-diff.png')});
  await editor.getByRole('button',{name:'Edit translation'}).click();
  await expect(editor.locator('#tl-out')).toHaveText('Complete draft');
  await editor.getByRole('button',{name:'Show base MTL'}).click();
  await expect(editor.locator('#src-txt')).toBeHidden();
  await expect(editor.getByLabel('Base machine translation')).toHaveText('Machine reference for the original');
  await page.screenshot({path:testInfo.outputPath('qc-base-mtl.png')});
  await page.setViewportSize({width:390,height:844});
  await expect(editor.getByRole('button',{name:'Show source'})).toBeInViewport();
  await expect(editor.locator('#tl-out')).toBeInViewport();
  await page.screenshot({path:testInfo.outputPath('mobile-qc.png')});
  await editor.getByRole('button',{name:'Review workflow'}).click();
  await expect(workflow.getByRole('group',{name:'Review stages for You'})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('mobile-roles.png')});
  await workflow.getByRole('button',{name:'Close',exact:true}).click();
  await page.setViewportSize({width:1440,height:900});
  await editor.getByRole('button',{name:'Show source'}).click();
  await expect(editor.locator('#src-txt')).toHaveText('Original text');
});

for(const [stage,nextStage,action] of [
  ['translator','proofreader','Send to Proof-reading'],
  ['proofreader','qc','Send to Quality check'],
  ['qc','lead','Send to Lead review'],
  ['lead','published','Publish chapter'],
])test(`review in the editor at the ${stage} stage`,async({page,context},testInfo)=>{
  await page.setViewportSize({width:1440,height:900});
  await page.addInitScript(()=>localStorage.setItem('theme','eclipse'));
  const id='12345678-1234-4234-8234-123456789abc';
  const source='The ferry crossed the harbour before dawn. The lights on the far shore disappeared one by one.';
  const draft='The ferry left before dawn. On the far shore, the lights went out one by one.';
  const handoff='Before dawn, the ferry crossed the harbour.';
  const isReviewer=stage==='proofreader'||stage==='qc';
  const projectOwner=isReviewer?'55555555-5555-4555-8555-555555555555':user.id;
  const state={source,workflowEnabled:true,reviewRoles:[stage],nextStage,
    revisions:[{revision_number:1,to_stage:stage,translation:handoff,base_mtl:'Machine reference for the original'}],
    workflowChapter:{chapter_id:'one',stage,current_revision:1},
    row:{id,owner_id:projectOwner,title:'The Lantern Archive',revision:1,file_name:'book.txt',
      project_collaborators:isReviewer?[{user_id:user.id,role:'editor'}]:[],
      file_path:`${projectOwner}/${id}/original`,snapshot:{novel:{chapters:[{id:'one',title:'Across the harbour',text:source}]},
        translations:{one:draft}}}};
  await backend(context,state);await signin(page);
  await page.getByRole('button',{name:'Resume project'}).click();
  const editor=page.frameLocator('#editor');
  await editor.getByRole('button',{name:'Review chapter',exact:true}).click();
  const advance=editor.getByRole('button',{name:action,exact:true});
  const handoffChoice=editor.getByRole('button',{name:'Load handoff revision'});
  await expect(handoffChoice).toBeVisible();
  await expect(advance).toBeHidden();
  await expect(editor.locator('#tl-out')).toHaveText(draft);
  if(stage==='qc')await editor.getByRole('button',{name:'Show base MTL'}).click();
  await editor.getByRole('button',{name:'Show changes'}).click();
  await expect(editor.locator('.editor-review-line.added')).toContainText(draft);
  await page.screenshot({path:testInfo.outputPath(`stage-${stage}.png`)});
  const bar=editor.getByRole('region',{name:'Chapter review'});
  let working=draft,expectedRevision=1;
  await editor.getByRole('button',{name:'Edit translation'}).click();
  if(isReviewer){
    working='The ferry left before dawn, and the lights on the far shore went out one by one.';
    await editor.locator('#tl-out').fill(working);
    page.once('dialog',dialog=>dialog.dismiss());
    await handoffChoice.click();
    await expect(editor.locator('#tl-out')).toHaveText(working);
    await expect(advance).toBeHidden();
    await editor.getByRole('button',{name:'Keep working draft instead'}).click();
    await expect.poll(()=>state.row.snapshot.translations.one).toBe(working);
  }else if(stage==='lead'){
    const newerHandoff='Just before dawn, the ferry crossed the harbour.';
    await editor.getByRole('button',{name:'Minimise review'}).click();
    await expect(bar).toContainText('Lead review');
    await expect(handoffChoice).toBeHidden();
    await editor.getByRole('button',{name:'Expand review'}).click();
    await expect(handoffChoice).toBeVisible();
    page.once('dialog',dialog=>dialog.accept());
    await handoffChoice.click();
    await expect(editor.locator('#tl-out')).toHaveText(handoff);
    await expect.poll(()=>state.row.snapshot.translations.one).toBe(handoff);
    state.workflowChapter.current_revision=2;
    await editor.getByRole('button',{name:'Refresh review'}).click();
    await expect(bar.getByRole('status')).toContainText('The current handoff is not available');
    await expect(advance).toBeHidden();
    await expect(editor.locator('#tl-out')).toHaveText(handoff);
    state.revisions.unshift({revision_number:2,to_stage:'lead',translation:newerHandoff});
    await editor.getByRole('button',{name:'Refresh review'}).click();
    await expect(handoffChoice).toBeVisible();
    page.once('dialog',dialog=>dialog.accept());
    await handoffChoice.click();
    working=newerHandoff;
    expectedRevision=2;
    await editor.getByRole('button',{name:'Focus mode',exact:true}).click();
    await expect(advance).toBeHidden();
    await editor.getByRole('button',{name:'Expand review'}).click();
    await expect(advance).toBeVisible();
    await expect(editor.locator('#tl-out')).toHaveText(newerHandoff);
  }else{
    await editor.getByRole('button',{name:'Keep working draft instead'}).click();
  }
  if(stage==='qc'){
    await editor.getByRole('button',{name:'Send back…'}).click();
    const dialog=editor.getByRole('dialog',{name:'Send chapter back'});
    const note='Please keep the harbour in the opening sentence.';
    await dialog.getByRole('combobox',{name:'Return to stage'}).selectOption('proofreader');
    await dialog.getByRole('textbox',{name:'Revision note'}).fill(note);
    await page.screenshot({path:testInfo.outputPath('qc-request-changes.png')});
    await dialog.getByRole('button',{name:'Send back',exact:true}).click();
    await expect.poll(()=>state.action).toMatchObject({operation:'return',payload:{
      expectedRevision:1,targetStage:'proofreader',translation:working,note,
    }});
    await expect(bar).toContainText(`Handoff note: ${note}`);
    return;
  }
  await advance.click();
  await expect.poll(()=>state.action?.payload).toMatchObject({expectedRevision,translation:working});
  await expect(bar.getByRole('status')).toContainText(
    {proofreader:'Proof-reading',qc:'Quality check',lead:'Lead review',published:'Published'}[nextStage],
  );
  if(nextStage==='published')await page.screenshot({path:testInfo.outputPath('stage-published.png')});
});

test('failed cloud sync retains a resumable local draft and can retry',async({page,context})=>{
  const state={source:'Original test chapter'};await backend(context,state);await signin(page);
  const editor=page.frameLocator('#editor');
  await page.locator('#new-project').click();await page.locator('#new-title').fill('Retry book');await page.locator('#new-file').setInputFiles({name:'retry.txt',mimeType:'text/plain',buffer:Buffer.from(state.source)});await page.locator('#create-submit').click();
  await expect(editor.locator('#src-txt')).toContainText('Original test chapter');
  await expect(page.locator('#save-status')).toHaveText('Saved to your account');state.failSave=true;
  await page.frameLocator('#editor').locator('#tl-out').fill('Keep this offline draft.');await expect(page.locator('#save-status')).toContainText('retry');
  page.on('dialog',dialog=>dialog.accept());await editor.locator('#host-menu').click();await editor.locator('#host-library').click();await expect(page.locator('#library')).toBeVisible();
  state.failList=true;await page.locator('#refresh').click();await expect(page.locator('#library-status')).toContainText('cached',{timeout:15000});
  await page.locator('.project-card').first().click();await expect(page.frameLocator('#editor').locator('#tl-out')).toHaveText('Keep this offline draft.');
  state.failSave=false;state.failList=false;await editor.locator('#host-menu').click();await editor.locator('#host-save').click();await expect(page.locator('#save-status')).toHaveText('Saved to your account');expect(Object.values(state.row.snapshot.translations)).toContain('Keep this offline draft.');
});
test('unchecked remember me keeps login tokens out of persistent storage',async({page,context})=>{
  const state={};await backend(context,state);await signin(page,false);
  const tokens=await page.evaluate(()=>({persistent:localStorage.getItem('sb-dusk-test-auth-token'),session:sessionStorage.getItem('sb-dusk-test-auth-token')}));
  expect(tokens.persistent).toBeNull();expect(tokens.session).toBeTruthy();await page.reload();await expect(page.locator('#account')).toHaveText('Account');
  await page.locator('#account').click();await page.getByRole('button',{name:'Sign out',exact:true}).click();await expect(page.locator('#welcome')).toBeVisible();await expect(page.locator('#library')).toBeHidden();
});
test('remembered login restores in a fresh browser session without signing in again',async({page,context,browser})=>{
  const state={};await backend(context,state);await signin(page,true);
  const savedBrowserState=await context.storageState();
  const freshContext=await browser.newContext({baseURL:'http://127.0.0.1:4174',storageState:savedBrowserState});
  await backend(freshContext,state);
  try{
    const freshPage=await freshContext.newPage();await freshPage.goto('/');
    await expect(freshPage.locator('#account')).toHaveText('Account');
    await expect(freshPage.locator('#storage-label')).toHaveText('YOUR CLOUD LIBRARY');
    await expect(freshPage.locator('#storage-info')).toContainText(user.email);
  }finally{await freshContext.close();}
});
