import {test,expect} from '@playwright/test';

test.use({reducedMotion:'reduce',launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});

test('sign-in dialog scrolls without a default scrollbar on short screens',async({page})=>{
  await page.setViewportSize({width:390,height:480});
  await page.goto('/');
  await page.locator('#welcome-signup').click();
  const dialog=page.locator('#auth-dialog');
  await expect(dialog).toHaveCSS('scrollbar-width','none');
  const scrolled=await dialog.evaluate(node=>{
    node.scrollTop=node.scrollHeight;
    return node.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
});

test('signed-out welcome hides projects and offers authentication',async({page})=>{
  await page.goto('/');await expect(page.locator('#welcome')).toBeVisible();await expect(page.locator('#library')).toBeHidden();
  await page.locator('#welcome-signup').click();await expect(page.locator('#auth-submit')).toHaveText('Create account');
  await expect(page.locator('#remember-me')).toBeChecked();await page.locator('#auth-dialog [data-close]').click();
  await page.locator('#welcome-guest').click();await expect(page.locator('#library')).toBeVisible();
  await page.locator('#brand').click();await expect(page.locator('#welcome')).toBeVisible();
  await page.reload();await expect(page.locator('#library')).toBeHidden();
});
test('public feature page is crawlable and usable on mobile',async({page})=>{
  await page.setViewportSize({width:320,height:760});
  await page.goto('/features.html');
  await expect(page).toHaveTitle(/Book and Web Novel Translation Features/);
  await expect(page.getByRole('heading',{name:'Your novel translation suite, from MTL to final review.'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Start translating'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
test('feedback stays in the library and features remain accessible from the hero',async({page})=>{
  await page.goto('/');
  await expect(page.locator('#feedback')).toBeHidden();
  await expect(page.locator('.masthead')).toBeHidden();
  await page.getByRole('link',{name:'Explore features'}).click();
  await expect(page).toHaveURL(/\/#landing-features$/);
  await expect(page.locator('#landing-features-title')).toBeInViewport();
  await expect(page.locator('#landing-features article')).toHaveCount(3);
  await page.getByRole('link',{name:'Back to top'}).click();
  await page.locator('#welcome-guest').click();
  await expect(page.locator('#feedback')).toBeVisible();
  await expect(page.locator('.masthead')).toBeVisible();
});
for(const width of [1920,390,320]){
  test(`welcome layout fits ${width}px in both themes`,async({page})=>{
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width,height:1080});await page.goto('/');
    for(const theme of ['dusk','eclipse']){
      await page.evaluate(theme=>localStorage.setItem('theme',theme),theme);
      await page.reload({waitUntil:'domcontentloaded'});
      await expect(page.locator('#welcome')).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  });
}
test('primary actions use accessible white text on the deeper orange',async({page})=>{
  await page.goto('/');
  for(const theme of ['dusk','eclipse']){
    await page.evaluate(theme=>{localStorage.setItem('theme',theme);location.reload();},theme);
    await expect(page.locator('#welcome-signin')).toHaveCSS('background-color','rgb(185, 71, 45)');
    await expect(page.locator('#welcome-signin')).toHaveCSS('color','rgb(255, 255, 255)');
  }
  await page.locator('#welcome-guest').click();
  await expect(page.locator('#new-project')).toHaveCSS('background-color','rgb(185, 71, 45)');
  await expect(page.locator('#new-project')).toHaveCSS('color','rgb(255, 255, 255)');
});

test('signed-out welcome never automatically opens release notes',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('#welcome-signin')).toBeVisible();
  await page.clock.fastForward(20000);
  await expect(page.locator('#whats-new-dialog')).toBeHidden();
});

test.describe('live planet',()=>{
  test.use({reducedMotion:'no-preference'});
  test('coalesces a burst of pointer moves into one layout read',async({page})=>{
    await page.setViewportSize({width:1280,height:800});
    await page.goto('/');
    await expect(page.locator('.welcome-stage')).toHaveAttribute('data-rendered','true');
    const reads=await page.locator('.welcome-stage .planet-visual').evaluate(async visual=>{
      const original=visual.getBoundingClientRect;
      let count=0;
      visual.getBoundingClientRect=function(){ count++; return original.call(this); };
      try {
        for(let i=0;i<40;i++){
          visual.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:800+i,clientY:300}));
        }
        const synchronous=count;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return [synchronous,count];
      } finally {
        delete visual.getBoundingClientRect;
      }
    });
    expect(reads).toEqual([0,1]);
  });

  test('the ready planet centres once and releases its canvas after guest entry',async({page})=>{
    await page.addInitScript(()=>{
      window.entryDraws=0;
      const draw=WebGL2RenderingContext.prototype.drawArrays;
      WebGL2RenderingContext.prototype.drawArrays=function(...args){
        if(this.canvas.closest('#library-entry'))window.entryDraws++;
        return draw.apply(this,args);
      };
      // A busy GPU may reuse its existing frame throughout the short handoff.
      const wait=WebGL2RenderingContext.prototype.clientWaitSync;
      WebGL2RenderingContext.prototype.clientWaitSync=function(...args){
        if(this.canvas.closest('#library-entry'))window.entryDraws++;
        return wait.apply(this,args);
      };
    });
    await page.goto('/');
    const stage=page.locator('.welcome-stage');
    await expect(stage).toHaveAttribute('data-rendered','true');
    const entry=page.locator('#library-entry');
    const sizeBefore=await stage.locator('canvas').evaluate(canvas=>[canvas.width,canvas.height]);
    // Hold the short overlay while software WebGL gets a chance to poll the GPU.
    const entryStarted=await page.locator('#welcome-guest').evaluate(button=>{
      const schedule=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===1100?60000:delay,...args);
      try { button.click(); } finally { window.setTimeout=schedule; }
      const overlay=document.getElementById('library-entry');
      for(const animation of overlay.getAnimations({subtree:true}))animation.pause();
      const artwork=overlay.querySelector('.planet-visual');
      const canvas=artwork?.querySelector('canvas');
      return !overlay.hidden && canvas?.clientWidth > artwork.clientWidth
        && getComputedStyle(artwork).overflow === 'visible';
    });
    expect(entryStarted).toBe(true);
    await expect(page.locator('#library')).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>window.entryDraws)).toBeGreaterThan(0);
    expect(await entry.locator('canvas').evaluate(canvas=>[canvas.width,canvas.height])).toEqual(sizeBefore);
    await entry.evaluate(overlay=>{
      for(const animation of overlay.getAnimations({subtree:true}))animation.finish();
    });
    await expect(entry).toBeHidden();
    await expect(page.locator('.planet-visual canvas')).toHaveCount(0);
    await page.locator('#refresh').click();
    await expect(entry).toBeHidden();
    await page.reload();
    await expect(page.locator('#library')).toBeVisible();
    await expect(entry).toBeHidden();
  });

  test('switching to reduced motion ends an in-progress handoff',async({page})=>{
    await page.goto('/');
    await expect(page.locator('.welcome-stage')).toHaveAttribute('data-rendered','true');
    const entry=page.locator('#library-entry');
    const entryStarted=await page.locator('#welcome-guest').evaluate(button=>{
      const overlay=document.getElementById('library-entry');
      // Hold the handoff fallback without freezing the browser's media-query updates.
      const schedule=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===1100?60000:delay,...args);
      try { button.click(); } finally { window.setTimeout=schedule; }
      for(const animation of overlay.getAnimations({subtree:true}))animation.pause();
      return !overlay.hidden;
    });
    expect(entryStarted).toBe(true);
    await page.emulateMedia({reducedMotion:'reduce'});
    await expect(entry).toBeHidden();
    await expect(page.locator('#new-project')).toBeVisible();
  });

  test('pause freezes the orbit and suppresses the entry animation',async({page})=>{
    await page.goto('/');
    const pause=page.getByRole('button',{name:'Pause motion'});
    await pause.click();
    await expect(pause).toHaveAttribute('aria-pressed','true');
    await page.locator('#welcome-guest').click();
    await expect(page.locator('#library')).toBeVisible();
    await expect(page.locator('#library-entry')).toBeHidden();
  });
});

for(const fallback of ['reduced motion','WebGL unavailable']){
  test(`${fallback} keeps the still image and gives immediate library access`,async({page})=>{
    if(fallback==='reduced motion')await page.emulateMedia({reducedMotion:'reduce'});
    else {
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.addInitScript(()=>{
        const getContext=HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext=function(kind,...args){
          return kind.startsWith('webgl') ? null : getContext.call(this,kind,...args);
        };
      });
    }
    await page.goto('/');
    await expect.poll(()=>page.locator('.planet-visual img').evaluate(image=>image.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('#planet-pause')).toBeHidden();
    await page.locator('#welcome-guest').click();
    await expect(page.locator('#library')).toBeVisible();
    await expect(page.locator('#library-entry')).toBeHidden();
  });
}

test('a signed-out direct library visit stays on the landing page',async({page})=>{
  await page.goto('/home');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#library')).toBeHidden();
});
