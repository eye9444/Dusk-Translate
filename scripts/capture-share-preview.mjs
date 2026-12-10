import {chromium} from '@playwright/test';
import {fileURLToPath} from 'node:url';

const origin=new URL(process.env.PREVIEW_URL||'http://127.0.0.1:4175/');
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1200,height:630},deviceScaleFactor:1});
  await page.route(new URL('/share-card-preview',origin).href,route=>route.fulfill({
    contentType:'text/html',
    body:`<!doctype html><html lang="en"><meta charset="utf-8"><title>DuskTranslate share card</title>
      <style>
        @font-face{font-family:Anton;src:url('/fonts/anton/Anton-Latin.woff2')}
        @font-face{font-family:Libron;src:url('/fonts/libron/Libron-Regular.woff2')}
        *{box-sizing:border-box}
        body{margin:0;color:#f7ede4;background:radial-gradient(ellipse at 88% 20%,#2a160f,#090808 66%);font:600 23px system-ui}
        main{width:1200px;height:630px;padding:52px 60px;display:grid;grid-template-columns:560px 476px;gap:44px;align-items:center}
        .brand{position:absolute;top:52px;left:60px;display:flex;align-items:center;gap:12px;letter-spacing:-.03em}
        .brand img{width:38px;height:38px}
        h1{margin:0;font:400 103px/.99 Anton,sans-serif;text-transform:uppercase;letter-spacing:.005em}
        h1 span{display:block;color:#ff783e}
        .tagline{margin:24px 0 0;color:#e1c7b7;font:35px/1.2 Libron,Georgia,serif}
        .example{border:1px solid #633720;border-radius:14px;overflow:hidden;background:#171210}
        .example div{padding:27px 34px}
        .example div + div{border-top:1px solid #633720;background:#21140e}
        .example small{color:#e5b199;font:600 17px system-ui;letter-spacing:.11em;text-transform:uppercase}
        .example p{margin:14px 0 0;font:34px/1.3 Libron,Georgia,serif}
        .example p[lang=ja]{font-family:'Noto Serif CJK JP',serif}
      </style>
      <main>
        <div class="brand"><img src="/brand/dusk-mark.svg" alt="">DuskTranslate</div>
        <section><h1>Translate <span>novels.</span></h1><p class="tagline">Chapter by chapter.</p></section>
        <section class="example" aria-label="Translation example">
          <div><small>Japanese source</small><p lang="ja">&#22812;&#12364;&#26126;&#12369;&#12383;&#12290;</p></div>
          <div><small>English translation</small><p>Dawn broke.</p></div>
        </section>
      </main></html>`,
  }));
  await page.goto(new URL('/share-card-preview',origin).href);
  await page.evaluate(async()=>{await document.fonts.ready;await document.querySelector('img').decode();});
  await page.screenshot({path:fileURLToPath(new URL('../web/public/brand/chapter-translation-social.png',import.meta.url))});
} finally {await browser.close();}
