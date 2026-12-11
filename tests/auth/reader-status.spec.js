import {test,expect} from '@playwright/test';
import JSZip from 'jszip';
import { LATEST_RELEASE_ID } from '../../web/src/releases.js';

const token='12345678-1234-4234-8234-123456789abc';
const chapters=['one','two','three'].map(id=>({id,title:`Chapter ${id}`,text:`Passage ${id}`,xhtmlPath:`${id}.xhtml`}));

test('a public EPUB shows its project title and lets readers follow, unfollow and bookmark',async({page})=>{
  const user={id:'44444444-4444-4444-8444-444444444444',email:'reader@example.test',aud:'authenticated',role:'authenticated'};
  const exp=Math.floor(Date.now()/1000)+3600;
  const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  await page.addInitScript(session=>localStorage.setItem('sb-dusk-test-auth-token',JSON.stringify(session)),{
    access_token:`${b64({alg:'HS256'})}.${b64({sub:user.id,exp})}.test`,
    refresh_token:'test',expires_at:exp,user
  });
  await page.route('**/api/account-preferences',route=>route.fulfill({json:{lastSeenRelease:LATEST_RELEASE_ID}}));
  const readingList=[];
  await setupReader(page,{epub:true,publishedOnly:true,readingList});
  await expect(page.locator('#reader-title')).toHaveText('Test book');
  await expect(page.locator('#reader-save-menu')).toBeHidden();
  await expect(page.locator('#reader-open-file')).toBeHidden();
  if(process.env.READING_SHELF_SCREENSHOTS){
    await expect(page.getByRole('button',{name:'Follow novel',exact:true})).toBeVisible();
    await page.screenshot({path:'/tmp/dusk-public-reader-follow.png',animations:'disabled'});
  }
  await page.getByRole('button',{name:'Follow novel',exact:true}).click();
  const followed=page.getByRole('button',{name:'Followed',exact:true});
  await expect(followed).toBeVisible();
  expect(readingList[0]).toMatchObject({user_id:user.id,kind:'follow',book_key:`share:${token}`,chapter_id:'two',seen_chapters:['two']});
  await page.reload();
  await expect(followed).toBeVisible();
  if(process.env.READING_SHELF_SCREENSHOTS)await page.screenshot({path:'/tmp/dusk-public-reader-followed.png',animations:'disabled'});
  await page.getByRole('button',{name:'Bookmark this spot'}).click();
  await expect(page.locator('#reader-status')).toHaveText('Bookmark saved.');
  expect(readingList[1]).toMatchObject({kind:'bookmark',chapter_id:'two',title:'Test book'});
  page.once('dialog',dialog=>dialog.accept());
  await followed.click();
  await expect(page.getByRole('button',{name:'Follow novel',exact:true})).toBeVisible();
  expect(readingList.map(row=>row.kind)).toEqual(['bookmark']);
});

async function setupReader(page,{epub=false,failInitial=false,failComments=false,translated=true,publishedOnly=false,illustrated=false,readingList}={}){
  const translations=translated?Object.fromEntries(chapters.filter(chapter=>!publishedOnly || chapter.id==='two').map(({id})=>[id,'Translation '+id])):{};
  const zip=new JSZip();
  zip.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  const spineId=chapter=>illustrated?'spine-'+chapter.id:chapter.id;
  zip.file('book.opf',`<package><metadata><title>Original EPUB title</title></metadata><manifest>${illustrated?'<item id="insert" href="insert.xhtml" media-type="application/xhtml+xml"/>':''}${chapters.map(ch=>`<item id="${spineId(ch)}" href="${ch.xhtmlPath}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${illustrated?'<itemref idref="insert"/>':''}${chapters.map(ch=>`<itemref idref="${spineId(ch)}"/>`).join('')}</spine></package>`);
  if(illustrated){
    zip.file('insert.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><img src="insert.png" alt="Original EPUB illustration"/></body></html>');
    zip.file('insert.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
  }
  for(const chapter of chapters)zip.file(chapter.xhtmlPath,`<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>${chapter.title}</h1><p>${chapter.text}</p></body></html>`);
  const file=epub?await zip.generateAsync({type:'nodebuffer'}):Buffer.from('Synthetic book');
  const state={translations,calls:[],failure:failInitial?'Reader link revoked or suspended':null,hold:null,holdAt:1,held:null,release:null};
  await page.route('https://dusk-test.supabase.co/**',async route=>{
    const url=new URL(route.request().url());
    if(readingList && url.pathname.endsWith('/reading_list')){
      const request=route.request();
      if(request.method()==='POST'){readingList.push(request.postDataJSON());return route.fulfill({status:201});}
      if(request.method()==='DELETE'){
        expect(url.searchParams.get('kind')).toBe('eq.follow');
        readingList.splice(readingList.findIndex(row=>row.kind==='follow'),1);
        return route.fulfill({status:204});
      }
      return route.fulfill({json:readingList.filter(row=>row.kind==='follow')});
    }
    if(url.pathname.endsWith('/rpc/open_public_reader_link'))return route.fulfill({json:[{project_id:'book',title:'Test book',file_name:epub?'book.epub':'book.txt',file_path:'owner/book/original',snapshot:{novel:{projectType:'web-novel',chapters,_epubOpfPath:publishedOnly?undefined:'book.opf'},translations:state.translations}}]});
    if(url.pathname.includes('/storage/v1/object/'))return route.fulfill({body:file,contentType:epub?'application/epub+zip':'text/plain'});
    if(url.pathname.endsWith('/rpc/list_reader_comments')){
      const chapter=route.request().postDataJSON().target_chapter;
      state.calls.push(chapter);
      let failure=state.failure;
      if(failComments&&state.calls.length===2)failure='Comment access server unavailable';
      if(state.hold===chapter&&state.calls.filter(value=>value===chapter).length===state.holdAt){state.hold=null;state.held=chapter;failure=await new Promise(resolve=>{state.release=resolve;});}
      return failure?route.fulfill({status:503,json:{message:failure}}):route.fulfill({json:{enabled:true,version:'v1',comments:[]}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto(`/reader?share=${token}`);
  return state;
}

for(const epub of [false,true])test('untranslated share never displays the original (EPUB: '+epub+')',async({page})=>{
  await setupReader(page,{epub,translated:false});
  await expect(page.locator('#reader-status')).toContainText('Finish every selected chapter');
  await expect(page.locator('#reader-content')).not.toContainText('Passage one');
});

for(const epub of [false,true])test(`initial ${epub?'EPUB':'web-novel'} access failure is not announced as ready`,async({page},testInfo)=>{
  await setupReader(page,{epub,failInitial:true});
  await expect(page.locator('#reader-status')).toHaveText('Reader link revoked or suspended');
  await expect(page.locator('#reader-content')).toBeEmpty();
  await expect(page.locator('#reader-chapter-title')).not.toHaveText('Opening EPUB...');
  await page.screenshot({path:testInfo.outputPath('reader-access-failure.png')});
});

test('failure in the comment-view access check is not announced as ready',async({page})=>{
  const state=await setupReader(page,{failComments:true});
  await expect(page.locator('#reader-status')).toHaveText('Comment access server unavailable');
  await expect(page.locator('#reader-content')).toBeEmpty();
  expect(state.calls).toEqual(['one','one']);
});

for(const failure of ['Reader link revoked or suspended','Reader service unavailable'])test(`${failure} withholds cached chapter content`,async({page})=>{
  const state=await setupReader(page);
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  state.failure=failure;
  await page.getByRole('button',{name:'Read section 1: Chapter two',exact:true}).click();
  await expect(page.locator('#reader-status')).toHaveText(failure);
  await expect(page.locator('#reader-content')).toBeEmpty();
  await expect(page.locator('#reader-comments')).toBeHidden();
});

for(const lateFailure of [null,'Late access failure'])test(`late ${lateFailure?'failure':'success'} cannot overwrite the latest chapter`,async({page})=>{
  const state=await setupReader(page);
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  state.hold='two';
  await page.getByRole('button',{name:'Read section 1: Chapter two',exact:true}).click();
  await expect.poll(()=>state.held).toBe('two');
  await expect(page.locator('#reader-content')).toBeEmpty();
  await page.getByRole('button',{name:'Read section 2: Chapter three',exact:true}).click();
  await expect(page.locator('#reader-content')).toContainText('Translation three');
  const response=page.waitForResponse(response=>response.url().endsWith('/rpc/list_reader_comments')&&response.request().postDataJSON().target_chapter==='two');
  state.release(lateFailure);await (await response).finished();
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  await expect(page.locator('#reader-chapter-title')).toHaveText('Chapter three');
  await expect(page.locator('#reader-content')).toContainText('Translation three');
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  await expect(page.locator('#reader-comments')).toBeVisible();
});

test('old comment-view failure cannot invalidate a chapter awaiting authorisation',async({page})=>{
  const state=await setupReader(page);
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  state.hold='two';state.holdAt=2;
  await page.getByRole('button',{name:'Read section 1: Chapter two',exact:true}).click();
  await expect.poll(()=>state.held).toBe('two');
  const releaseComments=state.release;
  state.hold='three';state.holdAt=1;
  await page.getByRole('button',{name:'Read section 2: Chapter three',exact:true}).click();
  await expect.poll(()=>state.held).toBe('three');
  const releaseAccess=state.release;
  const oldResponse=page.waitForResponse(response=>response.url().endsWith('/rpc/list_reader_comments')&&response.request().postDataJSON().target_chapter==='two');
  releaseComments('Old comment access failed');await (await oldResponse).finished();
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  await expect(page.locator('#reader-status')).not.toHaveText('Old comment access failed');
  await expect(page.locator('#reader-content')).toBeEmpty();
  releaseAccess(null);
  await expect(page.locator('#reader-content')).toContainText('Translation three');
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
});

test('leaving the reader invalidates a pending chapter request',async({page})=>{
  const state=await setupReader(page);
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  state.hold='two';
  await page.getByRole('button',{name:'Read section 1: Chapter two',exact:true}).click();
  await expect.poll(()=>state.held).toBe('two');
  await page.locator('#reader-back').click();
  const response=page.waitForResponse(response=>response.url().endsWith('/rpc/list_reader_comments')&&response.request().postDataJSON().target_chapter==='two');
  state.release('Late revoked response');await (await response).finished();
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  await expect(page.locator('#reader')).toBeHidden();
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page).not.toHaveURL(/\/reader/);
});

for(const epub of [false,true])test(`public ${epub?'EPUB':'web novel'} reads published chapters without exposing missing chapters`,async({page},testInfo)=>{
  await setupReader(page,{epub,publishedOnly:true});
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  await expect(page.locator('#reader-content')).toContainText('Translation two');
  await expect(page.locator('#reader-content')).not.toContainText('Passage');
  await expect(page.locator('#reader-chapters button')).toHaveCount(1);
  await page.screenshot({path:testInfo.outputPath(epub?'public-epub.png':'public-web-novel.png')});
});

test('the same public EPUB link opens chapter updates and keeps distinct sections',async({page},testInfo)=>{
  const state=await setupReader(page,{epub:true});
  state.translations={one:'The ferry left in the dark.',two:'Copper lamps lit the pier.',three:'At last the rain eased.'};
  await page.reload();
  await expect(page.locator('#reader-content')).toContainText('The ferry left in the dark.');
  await expect(page.locator('#reader-chapters button')).toHaveCount(3);
  await page.getByRole('button',{name:'Read section 1: Chapter two',exact:true}).click();
  await expect(page.locator('#reader-content')).toContainText('Copper lamps lit the pier.');
  await page.screenshot({path:testInfo.outputPath('public-preliminary.png')});
  state.translations.two='Copper lamps flickered as the ferry approached.';
  await page.reload();
  await expect(page.locator('#reader-content')).toContainText('The ferry left in the dark.');
  await page.getByRole('button',{name:'Read section 1: Chapter two',exact:true}).click();
  await expect(page.locator('#reader-content')).toContainText('Copper lamps flickered as the ferry approached.');
  await expect(page.locator('#reader-chapters button')).toHaveCount(3);
  await page.screenshot({path:testInfo.outputPath('public-updated.png')});
});

test('public EPUB uses the original spine and keeps image-only pages with mismatched chapter IDs',async({page})=>{
  const state=await setupReader(page,{epub:true,illustrated:true,publishedOnly:true});
  await expect(page.locator('#reader-status')).toHaveText('Ready to read');
  await expect(page.locator('#reader-content')).toContainText('Translation two');
  await expect(page.getByAltText('Original EPUB illustration')).toBeVisible();
  await expect(page.locator('#reader-content')).not.toContainText('Passage');
  await expect(page.locator('#reader-chapters button')).toHaveCount(1);
  expect(state.calls).toContain('two');
});
