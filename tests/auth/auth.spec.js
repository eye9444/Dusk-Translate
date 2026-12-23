import {test,expect} from '@playwright/test';
import JSZip from 'jszip';
test.beforeEach(async({context})=>{
  await context.route('https://dusk-test.supabase.co/auth/v1/settings',route=>route.fulfill({json:{external:{google:true,email:true}}}));
  await context.route('https://accounts.google.com/gsi/client',route=>route.fulfill({contentType:'application/javascript',body:`
    window.google={accounts:{id:{
      initialize(options){window.__googleOptions=options},
      renderButton(container){const button=document.createElement('button');button.textContent='Continue with Google';button.onclick=()=>window.__googleOptions.callback({credential:'mock-google-id-token'});container.append(button)}
    }}};
  `}));
});
test('email signup confirmation, login errors, login and logout',async({page})=>{
  const user={id:'11111111-1111-4111-8111-111111111111',email:'reader@example.test',aud:'authenticated',role:'authenticated'};
  let attempts=0;
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/signup'))return route.fulfill({json:{user,session:null}});
    if(url.pathname.endsWith('/token')){
      if(!attempts++)return route.fulfill({status:400,json:{error:'invalid_grant',error_description:'Invalid login credentials'}});
      const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
      const token=`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.test`;
      return route.fulfill({json:{access_token:token,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user}});
    }
    if(url.pathname.includes('/rest/v1/projects'))return route.fulfill({json:[]});
    if(url.pathname.endsWith('/logout'))return route.fulfill({status:204});
    if(url.pathname.endsWith('/user'))return route.fulfill({json:user});
    return route.fulfill({json:{}});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();await page.locator('#auth-switch').click();
  await page.locator('#email').fill(user.email);await page.locator('#password').fill('TestPassword123!');await page.locator('#terms-accept').check();await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-message')).toContainText('confirm your account');
  await page.locator('#auth-switch').click();await page.locator('#password').fill('WrongPassword123');await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-message')).toContainText('Invalid login');
  await page.locator('#password').fill('TestPassword123!');await page.locator('#auth-submit').click();
  await expect(page.locator('#account')).toHaveText('Account');await expect(page.locator('#storage-label')).toHaveText('YOUR CLOUD LIBRARY');
  await page.locator('#account').click();await page.locator('#billing-signout').click();await expect(page.locator('#storage-label')).toHaveText('THIS BROWSER');
});
test('account creation requires policy consent',async({page})=>{
  let signupRequests=0;
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    if(new URL(route.request().url()).pathname.endsWith('/signup'))signupRequests++;
    return route.fulfill({json:{}});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();await page.locator('#auth-switch').click();
  await expect(page.locator('#consent-row')).toBeVisible();
  await expect(page.locator('#terms-accept')).toHaveAttribute('required','');
  await page.locator('#email').fill('new-reader@example.test');await page.locator('#password').fill('TestPassword123!');await page.locator('#auth-submit').click();
  await expect(page.locator('#terms-accept')).not.toBeChecked();expect(signupRequests).toBe(0);
});
test('signed-in readers see the creator letter and older feature notes',async({page})=>{
  const user={id:'11111111-1111-4111-8111-111111111111',email:'reader@example.test',aud:'authenticated',role:'authenticated'};
  await page.route('**/api/account-preferences',route=>route.fulfill({json:{lastSeenRelease:'2026-10-20-community'}}));
  await page.route('https://dusk-test.supabase.co/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/token')){
      const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
      const token=`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.test`;
      return route.fulfill({json:{access_token:token,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user}});
    }
    if(path.endsWith('/user'))return route.fulfill({json:user});
    return route.fulfill({json:[]});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();
  await page.locator('#email').fill(user.email);await page.locator('#password').fill('TestPassword123!');
  await page.locator('#auth-submit').click();
  await expect(page.locator('#account')).toHaveText('Account');
  await page.locator('#whats-new').click();
  const dialog=page.locator('#whats-new-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('article').first().getByRole('heading')).toHaveText(/Merry Christmas, everybody!/);
  const featureRelease=dialog.locator('article').filter({has:page.getByRole('heading',{name:'v2.5.0 Teams Workflow and Bookshelf',exact:true})});
  await expect(featureRelease.locator('li')).toHaveCount(3);
  await expect(featureRelease.locator('.release-letter').first()).toContainText('shadow drop');
  await expect(featureRelease.locator('.release-signature')).toHaveCount(0);
  await expect(dialog.locator('article').filter({has:page.getByRole('heading',{name:'Local notes, clearer errors, and some housekeeping'})}).locator('.release-signature')).toHaveText('Eye, creator of DuskTranslate');
  const earlierUiLetter=dialog.locator('article').filter({has:page.getByRole('heading',{name:'Got dumped by my gf, so I dumped the old UI too',exact:true})});
  await expect(earlierUiLetter.locator('.release-letter').last()).toContainText('shadow drop');
  expect(await earlierUiLetter.evaluate(node=>Boolean(node.querySelector('ul').compareDocumentPosition(node.querySelectorAll('.release-letter')[1])&Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await page.setViewportSize({width:390,height:844});
  const creatorLetter=dialog.locator('article').filter({has:page.getByRole('heading',{name:"I'm making DuskTranslate free"})});
  await expect(creatorLetter.locator('.release-letter')).toHaveCount(6);
  await expect(creatorLetter.locator('.release-signature')).toHaveText('Eye, creator of DuskTranslate');
  await expect(dialog).toContainText('Portuguese');
  await expect(dialog).toContainText('Italian joins the translation room');
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
});
test('forgot password gives neutral confirmation and same-origin redirect',async({page})=>{
  let redirect;
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    redirect=new URL(route.request().url()).searchParams.get('redirect_to');return route.fulfill({json:{}});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();await page.locator('#forgot').click();await page.locator('#email').fill('reader@example.test');await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-message')).toContainText('If that email has an account');
  expect(new URL(redirect).origin).toBe('http://127.0.0.1:4174');expect(new URL(redirect).pathname).toBe('/');
  await expect(page.locator('#google-option')).toBeHidden();
});

test('paid users can keep ruby and replacement images in a device-only project',async({page})=>{
  const user={id:'33333333-3333-4333-8333-333333333333',email:'local@example.test',aud:'authenticated',role:'authenticated'};
  const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  await page.route('**/api/paddle/status',route=>route.fulfill({json:{tier:'advanced',provisioning:'ready'}}));
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/settings'))return route.fallback();
    if(url.pathname.endsWith('/token'))return route.fulfill({json:{access_token:`${b64({alg:'HS256'})}.${b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.test`,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user}});
    if(url.pathname.endsWith('/user'))return route.fulfill({json:user});
    if(url.pathname.includes('/rest/v1/projects'))return route.fulfill({json:[]});
    return route.fulfill({json:[]});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();await page.locator('#email').fill(user.email);await page.locator('#password').fill('TestPassword123!');await page.locator('#auth-submit').click();
  const zip=new JSZip(),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  zip.file('mimetype','application/epub+zip');zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>');
  zip.file('OEBPS/book.opf','<package><manifest><item href="one.xhtml" media-type="application/xhtml+xml" id="one"/><item href="cover.png" media-type="image/png" id="cover"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('OEBPS/one.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><p>東京です。</p><img src="cover.png"/></body></html>');zip.file('OEBPS/cover.png',png);
  await page.locator('#new-project').click();await page.locator('#new-title').fill('Local paid project');await page.locator('#new-local').check();
  await page.locator('#new-file').setInputFiles({name:'local.epub',mimeType:'application/epub+zip',buffer:await zip.generateAsync({type:'nodebuffer'})});await page.locator('#create-submit').click();
  const editor=page.frameLocator('#editor');await expect(editor.locator('#src-txt')).toContainText('東京');
  await editor.locator('#src-txt').evaluate(root=>{root.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));const range=document.createRange();range.selectNodeContents(root);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));});
  await editor.getByRole('button',{name:'Add ruby text to selection'}).click();await page.locator('#ruby-reading').fill('とうきょう');await page.locator('#ruby-published').check();await page.locator('#ruby-form').getByRole('button',{name:'Set ruby text'}).click();
  await editor.locator('#host-tools').click();await editor.locator('#host-images').click();const replacement=page.locator('.image-asset input[type=file]');await replacement.setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:png});await expect(page.locator('#images-status')).toContainText('Replacement saved');
  const stored=await page.evaluate(async()=>{const request=indexedDB.open('dusktranslate-library');const db=await new Promise(resolve=>request.onsuccess=()=>resolve(request.result));const tx=db.transaction(['projects','localImages']);const projects=tx.objectStore('projects').getAll(),images=tx.objectStore('localImages').getAll();return Promise.all([new Promise(resolve=>projects.onsuccess=()=>resolve(projects.result)),new Promise(resolve=>images.onsuccess=()=>resolve(images.result))]);});
  expect(stored[0][0].storage).toBe('local');expect(stored[0][0].localDocument).toBeTruthy();expect(stored[1]).toHaveLength(1);
  await page.getByRole('button',{name:'Close book images'}).click();await editor.locator('#host-menu').click();await editor.locator('#host-library').click();await page.locator('.project-card').first().click();
  await expect(editor.getByRole('button',{name:'Edit ruby: とうきょう'})).toBeVisible();
});

for(const mode of ['signin','signup'])test(`Google ${mode} exchanges an ID token without leaving the site`,async({page})=>{
  const user={id:'22222222-2222-4222-8222-222222222222',email:'google@example.test',aud:'authenticated',role:'authenticated'};
  let exchange;
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/settings'))return route.fallback();
    if(url.pathname.endsWith('/token')){
      exchange={url,body:route.request().postDataJSON()};
      const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
      const token=`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.test`;
      return route.fulfill({json:{access_token:token,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user}});
    }
    if(url.pathname.includes('/rest/v1/projects'))return route.fulfill({json:[]});
    return route.fulfill({json:{}});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();
  if(mode==='signup'){await page.locator('#auth-switch').click();await page.locator('#terms-accept').check();}
  await page.getByRole('button',{name:'Continue with Google'}).click();
  await expect(page.locator('#account')).toHaveText('Account');
  await expect(page.locator('#auth-dialog')).not.toBeVisible();
  expect(page.url()).toBe('http://127.0.0.1:4174/home');
  expect(exchange.url.searchParams.get('grant_type')).toBe('id_token');
  expect(exchange.body.provider).toBe('google');
  expect(exchange.body.id_token).toBe('mock-google-id-token');
  expect(exchange.body.nonce).toBeTruthy();
  const googleNonce=await page.evaluate(()=>window.__googleOptions.nonce);
  expect(googleNonce).toMatch(/^[a-f0-9]{64}$/);
  expect(googleNonce).not.toBe(exchange.body.nonce);
});

for(const separator of ['?','#'])test(`cancelled Google callback ${separator} is explained and removed from URL`,async({page})=>{
  await page.goto(`/${separator}error=access_denied&error_description=User%20cancelled&sb_flow_id=test-flow`);
  await expect(page.locator('#auth-dialog')).toBeVisible();
  await expect(page.locator('#auth-message')).toContainText('cancelled');
  await expect(page.locator('#auth-submit')).toBeEnabled();
  await expect(page).toHaveURL('http://127.0.0.1:4174/');
  await page.reload();await expect(page.locator('#auth-dialog')).not.toBeVisible();
});

test('callback without its browser verifier shows a retry instead of silent failure',async({page})=>{
  await page.goto('/?code=expired-code&sb_flow_id=missing-flow');
  await expect(page.locator('#auth-message')).toContainText('different browser');
  await expect(page.locator('#account')).toHaveText('Sign in');
  await expect(page).toHaveURL('http://127.0.0.1:4174/');
});

test('failed code exchange stays signed out and offers another attempt',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('sb-dusk-test-auth-token-code-verifier',JSON.stringify('a'.repeat(64))));
  await page.route('https://dusk-test.supabase.co/auth/v1/token**',route=>route.fulfill({status:400,json:{code:'bad_code_verifier',msg:'Invalid or expired sign-in code'}}));
  await page.goto('/?code=bad-code');
  await expect(page.locator('#auth-message')).toContainText('Invalid or expired');
  await expect(page.locator('#auth-submit')).toBeEnabled();
  await expect(page.locator('#account')).toHaveText('Sign in');
  await expect(page).toHaveURL('http://127.0.0.1:4174/');
});

test('PKCE password recovery opens password update, not Google login',async({page})=>{
  const user={id:'33333333-3333-4333-8333-333333333333',email:'recovery@example.test',aud:'authenticated',role:'authenticated'};
  let resetURL,updated=false;
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/recover')){resetURL=new URL(url.searchParams.get('redirect_to'));return route.fulfill({json:{}});}
    if(url.pathname.endsWith('/token')){
      const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
      const token=`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.test`;
      return route.fulfill({json:{access_token:token,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user}});
    }
    if(url.pathname.includes('/rest/v1/projects'))return route.fulfill({json:[]});
    if(url.pathname.endsWith('/user')){
      if(route.request().method()==='PUT'){expect(route.request().postDataJSON().password).toBe('NewPassword123!');updated=true;}
      return route.fulfill({json:user});
    }
    return route.fulfill({json:{}});
  });
  await page.goto('/');await page.locator('#welcome-signin').click();await page.locator('#forgot').click();
  await page.locator('#email').fill(user.email);await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-message')).toContainText('If that email has an account');
  resetURL.searchParams.set('code','recovery-code');await page.goto(resetURL.href);
  await expect(page.locator('#auth-title')).toHaveText('Choose a new password.');
  await expect(page.locator('#google-option')).toBeHidden();
  await page.locator('#password').fill('NewPassword123!');await page.locator('#confirm-password').fill('NewPassword123!');await page.locator('#auth-submit').click();
  await expect(page.locator('#auth-dialog')).not.toBeVisible();expect(updated).toBe(true);
});

test('account forms fit mobile in both themes',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/');
  for(const theme of ['dusk','eclipse']){
    await page.evaluate(theme=>localStorage.setItem('theme',theme),theme);
    await page.reload();
    await expect(page.locator('.masthead')).toBeHidden();
    await page.locator('#welcome-signin').click();
    await expect(page.locator('#google-auth')).toBeInViewport();
    await expect(page.locator('#auth-submit')).toBeInViewport();
    expect(await page.locator('#auth-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`account-${theme}.png`)});
    await page.locator('#auth-dialog [data-close]').click();
  }
});

test('Google disabled on the backend reports the error without leaving the page',async({page,context})=>{
  await context.route('https://dusk-test.supabase.co/auth/v1/settings',route=>route.fulfill({json:{external:{google:false,email:true}}}));
  await page.goto('/');await page.locator('#welcome-signin').click();
  const originalURL=page.url();
  await expect(page.locator('#auth-message')).toContainText('not enabled yet');
  await expect(page.locator('#auth-submit')).toBeEnabled();
  await expect(page).toHaveURL(originalURL);
});
