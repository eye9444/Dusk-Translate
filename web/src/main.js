import './style.css';
import './glass.css';
import './welcome.css';
import './launch.css';
import './gallery.css';
import './motion.css';
import { showEditorPreferences } from './editor-preferences.js';
import { readLanguagePreference, storeLanguagePreference, needsLanguageSetup } from './language-preferences.js';
import { createCoverGallery, readEpubCoverAsset } from './project-covers.js';
import { bindProjectSurface } from './library-interactions.js';
import { createFeedbackHub } from './feedback-hub.js';
import { changeChapters } from './chapter-actions.js';
import { commitQueue } from './quota-client.js';
import { createSpendingNotice } from './spending-notice.js';
import { createUpgradeDialog, showQuotaDialog } from './upgrade-dialog.js';
import { describeEntitlements, FEATURE_TIERS, TIER_LABELS } from './entitlements.js';
import './reader.css';
import './responsive.css';
import './landing-library.css';
import './reading-shelf.css';
import './christmas.css';
import './editor-tools.css';
import { createPricingPage } from './pricing.js';
import { cloud, local, remote, googleAvailable, authStorage } from './store.js';
import { renderGoogleCredentialButton } from './google-identity.js';
import { validateFile, cleanSnapshot, progress } from './model.js';
import { detectEpubLanguage, emptyWebNovel, parseSourceFile } from './source-import.js';
import { LANGUAGES, TRANSLATION_TARGETS, languageName, normalizeLanguagePair } from './languages.js';
import { LATEST_RELEASE_ID, RELEASES, STARTUP_RELEASE_ID, STARTUP_RELEASE_KEY, hasSeenLatestRelease } from './releases.js';
import { buildTranslatedEpub, buildWebNovelEpub, readEpub, snapshotReaderBook } from './epub-reader.js';
import { availableTranslationIds, newTranslationIds } from './reading-updates.js';
import { startProjectPresence } from './presence.js';
import { createComments } from './comments.js';
import { createReaderComments } from './reader-comments.js';
import { showCapacitySelection } from './capacity-dialog.js';
import { showReaderLinkDialog } from './reader-link-dialog.js';
import { renderRubyParagraph } from './ruby-renderer.js';
import { startCollaboration } from './collaboration.js';
import { startLocalDocument } from './local-document.js';
import { listEpubImages, validateReplacement, applyImageReplacements } from './image-assets.js';
import { setLoading } from './loading.js';
import { createWelcomePlanet } from './welcome-planet.js';
import { COMMUNITY_ACCESS } from './access-mode.js';
import { createDonations } from './donations.js';
import { markDeploymentEnvironment } from './environment.js';

const $ = id => document.getElementById(id);
markDeploymentEnvironment($('environment-badge'));
const donations = createDonations();
new MutationObserver(() => {
  if ($('library').hidden || readerOpen || active) donations.update(false);
}).observe($('library'), {attributes:true, attributeFilter:['hidden']});
if (COMMUNITY_ACCESS) {
  $('pricing-nav-link').textContent = 'Support';
  $('pricing-nav-link').onclick = event => { event.preventDefault(); donations.open(); };
}
const welcomePlanet = createWelcomePlanet({
  welcome: $('welcome'),
  stage: document.querySelector('.welcome-stage'),
  overlay: $('library-entry'),
  pause: $('planet-pause'),
});
let initialLibraryRefresh = true;
document.querySelector('.app-skip').addEventListener('click', event => {
  event.preventDefault();
  const target = ['welcome-title', 'reader', 'library', 'pricing', 'subscription-welcome']
    .map($).find(node => node.getClientRects().length);
  if (!target) return;
  target.setAttribute('tabindex', '-1');
  target.focus();
});

const bytesToBase64=bytes=>{let value='';for(let index=0;index<bytes.length;index+=0x8000)value+=String.fromCharCode(...bytes.subarray(index,index+0x8000));return btoa(value);};
const authReturn = new URL(location.href);
const authParams = new URLSearchParams(authReturn.hash.slice(1));
authReturn.searchParams.forEach((value,key)=>authParams.set(key,value));
const isAuthReturn = ['code','error','error_description','error_code','access_token'].some(key=>authParams.has(key));
let authBusy = false;
let user = null, projects = [], invitations = [], active = null, working = false;
const languageSetupOffered=new Set();
function showAccountPreferences(onboarding=false){
  const identity=user?.id;
  return showEditorPreferences({languagePair:readLanguagePreference(user),onboarding,saveLanguages:async pair=>{
    if(identity){
      if(user?.id!==identity)throw new Error('Account changed.');
      const {data,error}=await cloud.auth.updateUser({data:{translation_language_pair:pair,dusk_language_setup_pending:false}});
      if(error)throw error;
      if(user?.id!==identity)throw new Error('Account changed.');
      user=data.user;
      try{storeLanguagePreference(user,pair);}catch{}
    }else storeLanguagePreference(null,pair);
  }});
}
function maybeOfferLanguageSetup(){
  if(!needsLanguageSetup(user)||languageSetupOffered.has(user.id)||active||readerOpen||$('library').hidden||document.querySelector('dialog[open]'))return;
  languageSetupOffered.add(user.id);showAccountPreferences(true);
}
let generation = 0, persisted = 0, saveTask = null, saveTimer = null, saveError = '', streaming = false;
let authMode = 'signin', manage = null, releaseLock = null, lockRequest = null, lockReleaseTask = Promise.resolve(), feedbackAdmin = false;
let recoveryEmail = '', captchaToken = '', turnstileWidget = null, turnstileScript = null;
let editorReady = false, closing = false, opening = false, libraryRequest = 0;
let projectPresence = null;
let projectCollaboration = null;
let pendingRubySelection = null;
let imageDialogAssets = [], imageDialogUrls = [];
let readerOpen = false, readerProject = null, readerBook = null, readerChapter = 0, readerReturn = 'library';
let sharedReaderToken=null,readerRenderGeneration=0;
let renderedOwner = null;
let libraryView = 'projects';
let guestMode=sessionStorage.getItem('dusk-guest')==='true';
const READER_FONT_KEY = 'dusk-reader-font-size';
const READER_FONT_DEFAULT = 20, READER_FONT_STEP = 2, READER_FONT_MIN = 14, READER_FONT_MAX = 32;
const ROUTES = new Set(['/','/home','/editor','/reader','/pricing','/welcome']);
const owner = () => user?.id || 'guest';
const isCloud = (project=active) => project && project.storage!=='local' && project.owner !== 'guest';
const isEpub = project => /\.epub$/i.test(project?.fileName || '');
const comments = createComments({ cloud, local, getProject: () => active, getUser: () => user,
  onThreads: threads => $('editor').contentWindow?.postMessage({type:'host:comments',projectId:active?.id,threads:threads.map(thread=>{const location=projectCollaboration?.resolve(thread.anchor);return Number.isInteger(location?.start)?{...thread,anchor:{...thread.anchor,...location}}:thread;})},location.origin),
  makeAnchor: selection => projectCollaboration?.anchor(selection) || selection,
  resolveSharedAnchor: anchor => { const location=projectCollaboration?.resolve(anchor); return Number.isInteger(location?.start)&&Number.isInteger(location?.end)?location:null; },
  clearFocus: () => $('editor').contentWindow?.postMessage({ type:'host:clearComment', projectId:active?.id }, location.origin),
  focus: selection => $('editor').contentWindow?.postMessage({ type:'host:commentFocus', projectId:active.id, selection }, location.origin) });
const pricingPage = createPricingPage({
  createCheckout: async priceId => {
    if (!user) { showAuth(); throw new Error('Sign in before subscribing so your plan can be linked to your account.'); }
    return billingRequest('/api/paddle/checkout', 'POST', { priceId });
  },
  onFree: () => { navigate(user ? '/home' : '/'); refresh(); },
});
const publicComments=createReaderComments({root:$('reader-comments'),content:$('reader-content'),remote,getUser:()=>user,signIn:()=>showAuth(),onInvalid:error=>{
  $('reader-content').replaceChildren();$('reader-chapter-title').textContent='Reader access could not be confirmed';$('reader-status').textContent=errorMessage(error);
}});
function sendRuby(chapterId) {
  if(!active||!projectCollaboration)return;
  $('editor').contentWindow?.postMessage({type:'host:ruby',projectId:active.id,chapterId,annotations:projectCollaboration.ruby(chapterId)},location.origin);
}
function openRuby(selection){
  $('ruby-error').textContent='';pendingRubySelection=null;
  if(!projectCollaboration){$('ruby-error').textContent='Ruby text is available after cloud collaboration connects.';$('ruby-dialog').showModal();return;}
  if(!selection||!['source','translation'].includes(selection.pane)||selection.end<=selection.start){$('ruby-error').textContent='Select the base text in the source or translation pane first.';$('ruby-dialog').showModal();return;}
  pendingRubySelection=selection;$('ruby-base').textContent=selection.quote;$('ruby-reading').value='';$('ruby-published').checked=false;$('ruby-dialog').showModal();$('ruby-reading').focus();
}
$('ruby-form').onsubmit=event=>{event.preventDefault();if(!pendingRubySelection||!projectCollaboration)return;try{projectCollaboration.addRuby(pendingRubySelection,$('ruby-reading').value,$('ruby-published').checked);sendRuby(pendingRubySelection.chapterId);$('ruby-dialog').close();pendingRubySelection=null;}catch(error){$('ruby-error').textContent=errorMessage(error);}};
function clearImageUrls(){for(const url of imageDialogUrls)URL.revokeObjectURL(url);imageDialogUrls=[];}
async function replacementRows(project=active){return !project?[]:isCloud(project)?remote.imageAssets(project.id):local.imageAssets(project.id);}
async function projectFileWithReplacements(project){
  if(!project||!/\.epub$/i.test(project.fileName))return project?.file;
  const rows=await replacementRows(project),replacements=[];
  for(const row of rows.filter(item=>item.replacement_path))replacements.push({epubPath:row.epub_path,file:isCloud(project)?await remote.downloadImage(row.replacement_path):row.replacement});
  return applyImageReplacements(project.file,replacements);
}
async function renderImageAssets(){
  clearImageUrls();const previews=$('images-preview').checked,rows=await replacementRows(),byPath=new Map(rows.map(row=>[row.epub_path,row]));
  $('images-list').replaceChildren();
  for(const asset of imageDialogAssets){
    const row=byPath.get(asset.epubPath),card=el('article','image-asset'),title=el('strong','',asset.name),meta=el('small','',`${asset.mime} · ${(asset.bytes.length/1024).toFixed(1)} KB${row?.replacement_path?' · replaced':''}`),actions=el('div','image-asset-actions');
    const replacement=row?.replacement_path?(isCloud()?await remote.downloadImage(row.replacement_path):row.replacement):null;
    if(previews&&asset.replaceable){const source=replacement||new Blob([asset.bytes],{type:asset.mime}),url=URL.createObjectURL(source),preview=document.createElement('button'),image=document.createElement('img');preview.type='button';preview.className='image-preview-button';preview.setAttribute('aria-label',`Open full preview of ${asset.name}`);image.src=url;image.alt=asset.name;image.loading='lazy';preview.append(image);preview.onclick=()=>{$('image-preview-full').src=url;$('image-preview-full').alt=asset.name;$('image-preview-title').textContent=asset.name;$('image-preview-caption').textContent=`${asset.mime} · ${(asset.bytes.length/1024).toFixed(1)} KB${row?.replacement_path?' · replacement':''}`;$('image-preview-dialog').showModal();};imageDialogUrls.push(url);card.append(preview);}
    else if(previews&&!asset.replaceable)card.append(el('small','','Preview blocked for this image format. Download the original to inspect it safely.'));
    actions.append(button('Download',()=>download(asset.name,replacement||new Blob([asset.bytes],{type:asset.mime}))));
    if(active.accessRole!=='viewer'&&asset.replaceable){const label=el('label','','Replace'),input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';if(!active.entitlements?.capabilities.replaceImages){label.prepend(el('span','','♛ Pro · '));input.onclick=event=>{event.preventDefault();requireFeature('replaceImages');};}input.onchange=async()=>{const file=input.files?.[0];if(!file)return;if(!await requireFeature('replaceImages')){input.value='';return;}try{$('images-status').textContent='Validating replacement…';const checked=await validateReplacement(file,asset.bytes.length);if(isCloud()){let record=row;if(!record)record=await remote.registerImage(active.id,crypto.randomUUID(),asset.epubPath,asset.bytes.length,asset.mime);const ext=checked.mime==='image/png'?'png':checked.mime==='image/jpeg'?'jpg':'webp',path=`${active.owner}/${active.id}/images/${record.id}/replacement.${ext}`;await remote.uploadImage(path,file);await remote.setImageReplacement(active.id,record.id,path,checked);}else await local.putImage(active.id,asset.epubPath,file,checked);$('images-status').textContent='Replacement saved.';await renderImageAssets();}catch(error){$('images-status').textContent=errorMessage(error);}finally{input.value='';}};label.append(input);actions.append(label);}
    if(row?.replacement_path&&active.accessRole!=='viewer')actions.append(button('Restore original',async()=>{if(!await requireFeature('replaceImages'))return;try{if(isCloud()){const old=row.replacement_path;await remote.clearImageReplacement(active.id,row.id);await remote.deleteImage(old);}else await local.removeImage(active.id,asset.epubPath);$('images-status').textContent='Original restored.';await renderImageAssets();}catch(error){$('images-status').textContent=errorMessage(error);}}));
    card.append(title,meta,actions);$('images-list').append(card);
  }
}
async function showImages(){
  $('images-status').textContent='Reading EPUB images…';$('images-list').replaceChildren();$('images-dialog').showModal();
  try{if(!isEpub(active))throw new Error('This project does not contain an EPUB.');imageDialogAssets=await listEpubImages(active.file);$('images-status').textContent=`${imageDialogAssets.length} image assets found.`;await renderImageAssets();}catch(error){$('images-status').textContent=errorMessage(error);}
}
let exportingEpub=false;
async function exportTranslatedEpub(){
  if(!active||exportingEpub)return;
  exportingEpub=true;const project=active;let timer;
  try{
    announceSave('Saving local draft before EPUB export...');await draftQueue;
    await local.patch({...project,snapshot:cleanSnapshot(project.snapshot),dirty:project.dirty||persisted!==generation,updatedAt:new Date().toISOString()});
    // A cloud upload must not block the local backup/export path.
    void flush();announceSave('Building translated EPUB...');
    const build=async()=>{
      const rights=await currentEntitlements(),source=await projectFileWithReplacements(project),workflowSnapshot=await workflowExportSnapshot(project),base=rights.capabilities.exportSelection?workflowSnapshot:{...workflowSnapshot,exportExcluded:[]};
      const snapshot={...base,publishedRuby:Object.fromEntries(base.novel.chapters.map(chapter=>[chapter.id,active===project?projectCollaboration?.publishedRuby?.(chapter.id)||[]:[]]))};
      return isEpub(project)?buildTranslatedEpub(source,snapshot):buildWebNovelEpub(project.title,snapshot);
    };
    const file=await Promise.race([build(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Export timed out. Your draft was saved on this device. Retry or export a project backup.')),90000);})]);
    download(`${safeFileName(project.title)}-translated.epub`,file);if(active===project)announceSave('Translated EPUB download requested');
  }catch(error){if(active===project)announceSave(`EPUB export failed: ${errorMessage(error)}`);}
  finally{clearTimeout(timer);exportingEpub=false;}
}
$('images-preview').defaultChecked=true;
$('images-preview').checked=true;
$('images-preview').onchange=()=>renderImageAssets().catch(error=>$('images-status').textContent=errorMessage(error));
$('images-dialog').addEventListener('close',()=>{if($('image-preview-dialog').open)$('image-preview-dialog').close();$('image-preview-full').removeAttribute('src');clearImageUrls();});
for(const id of ['images-dialog','image-preview-dialog']){
  const dialog=$(id);
  let beganOutside=false;
  const outside=event=>{const box=dialog.getBoundingClientRect();return event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom;};
  dialog.addEventListener('pointerdown',event=>{beganOutside=event.target===dialog&&outside(event);});
  dialog.addEventListener('click',event=>{if(beganOutside&&event.target===dialog&&outside(event))dialog.close();beganOutside=false;});
}
function currentRoute() { const path = location.pathname.replace(/\/+$/, '') || '/'; return ROUTES.has(path) ? path : '/'; }
function projectRoute(path, id, edition = '') {
  const query = new URLSearchParams({ project:id });
  if (edition) query.set('edition', edition);
  return `${path}?${query}`;
}
function navigate(path, replace = false) {
  if (`${location.pathname}${location.search}` === path) return;
  if (path !== '/home') welcomePlanet.finish();
  history[replace ? 'replaceState' : 'pushState']({}, '', path);
}
// Match the production redirect when running with the local development server.
if (currentRoute() === '/editor') location.replace('/home');
function status(message) { $('library-status').textContent = message; }
function errorMessage(error) { return error?.message || 'Something went wrong. Please try again.'; }
const SAVE_ANNOUNCEMENT_DURATION = 10000;
let saveAnnouncementTimer = null;
function announceSave(message) {
  clearTimeout(saveAnnouncementTimer);
  $('save-status').textContent = message;
  if (active) $('editor').contentWindow?.postMessage({type:'host:status',message}, location.origin);
  if (!message) return;
  saveAnnouncementTimer=setTimeout(()=>{
    if ($('save-status').textContent !== message) return;
    $('save-status').textContent='';
    if (active) $('editor').contentWindow?.postMessage({type:'host:status',message:''},location.origin);
    saveAnnouncementTimer=null;
  },SAVE_ANNOUNCEMENT_DURATION);
}
function openActiveEditorProject() {
  if (!active) return;
  $('editor').contentWindow?.postMessage({type:'host:open',project:active}, location.origin);
  theme(localStorage.getItem('theme') || 'dusk');
  announceSave('Opening...');
  void refreshMtlPolicy(active);
}
let mtlPolicyRequest = 0;
async function refreshMtlPolicy(project, allowed=null) {
  const request=++mtlPolicyRequest;
  try {
    const policy = isCloud(project) ? await remote.mtlPolicy(project.id,allowed) : {allowed:true,canManage:false};
    if (active===project && request===mtlPolicyRequest) editorWorkflowMessage(project,{type:'host:mtl-policy',policy});
    return policy;
  } catch(error) {
    if (active===project && request===mtlPolicyRequest) {
      editorWorkflowMessage(project,{type:'host:mtl-policy'});
      if (allowed!==null) announceSave(errorMessage(error));
    }
    return null;
  }
}
function el(tag, className, value) { const n = document.createElement(tag); n.className = className; if (value !== undefined) n.textContent = value; return n; }
function button(label, action) { const n = el('button','',label); n.addEventListener('click', action); return n; }
function download(name, data) {
  const url=URL.createObjectURL(data),a=el('a','');
  a.href=url;a.download=name;a.hidden=true;document.body.append(a);a.click();a.remove();
  // Give large EPUB downloads time to start before releasing their backing blob.
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function safeFileName(value) { return String(value || 'project').replace(/[^a-z0-9_-]/gi,'_'); }
function textExport(snapshot) {
  const excluded = new Set(snapshot?.exportExcluded || []);
  return (snapshot?.novel?.chapters || []).flatMap(chapter => {
    if (excluded.has(chapter.id)) return [];
    const translation = snapshot.translations?.[chapter.id]?.replace(/…PARTIAL$/, '').trim();
    return translation ? [`${'─'.repeat(60)}\n[${chapter.id}]\n${'─'.repeat(60)}\n\n${translation}`] : [];
  }).join('\n\n');
}
async function workflowExportSnapshot(project){
  if(!project||!isCloud(project))return project?.snapshot;
  const state=await remote.workflow(project.id);
  if(state.config?.enabled!==true)return project.snapshot;
  return {...project.snapshot,translations:await remote.workflowPublished(project.id)};
}
function showExportSettings() {
  if (!active?.snapshot?.novel) return;
  const excluded = new Set(active.snapshot.exportExcluded || []);
  $('export-chapters').replaceChildren(...active.snapshot.novel.chapters.map((chapter, index) => {
    const label = el('label', 'export-chapter'), input = document.createElement('input');
    input.type = 'checkbox'; input.value = chapter.id; input.checked = !excluded.has(chapter.id);
    label.append(input, el('span', '', `Chapter ${index + 1} · ${chapter.id}`), el('small', '', chapter.text.replace(/\s+/g, ' ').slice(0, 72)));
    return label;
  }));
  $('export-settings-dialog').showModal();
}
$('export-settings-form').onsubmit = event => {
  event.preventDefault(); if (!active) return;
  const included = new Set([...$('export-chapters').querySelectorAll('input:checked')].map(input => input.value));
  const exportExcluded = active.snapshot.novel.chapters.filter(chapter => !included.has(chapter.id)).map(chapter => chapter.id);
  $('editor').contentWindow.postMessage({ type:'host:exportSettings', exportExcluded }, location.origin);
  $('export-settings-dialog').close();
};
function theme(value) {
  const dark=value==='eclipse';document.body.classList.toggle('eclipse',dark);localStorage.setItem('theme',value);
  $('editor').contentWindow?.postMessage({type:'host:theme',theme:value}, location.origin);
  for(const id of ['theme','reader-theme']){const control=$(id);if(!control)continue;control.setAttribute('aria-pressed',String(dark));control.setAttribute('aria-label',dark?'Use light theme':'Use dark theme');}
  const themeControl=$('theme'), welcome=$('welcome');
  if(themeControl&&welcome){const disabled=!welcome.hidden;themeControl.disabled=disabled;themeControl.setAttribute('aria-disabled',String(disabled));}
}
theme(localStorage.getItem('theme') || 'eclipse');
$('theme').onclick = () => theme(document.body.classList.contains('eclipse') ? 'dusk' : 'eclipse');
$('reader-theme').onclick=$('theme').onclick;
new MutationObserver(()=>theme(localStorage.getItem('theme') || 'eclipse')).observe($('welcome'),{attributes:true,attributeFilter:['hidden']});
document.querySelectorAll('[data-close]').forEach(n => n.onclick = () => n.closest('dialog').close());

async function billingRequest(path, method = 'GET', body) {
  const { data, error } = await cloud.auth.getSession();
  if (error) throw error;
  if (!data.session?.access_token) throw new Error('Please sign in again to manage billing.');
  const response = await fetch(path, {
    method,
    headers: { Authorization: 'Bearer ' + data.session.access_token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok && !payload.blocked) throw new Error(payload.error || 'Billing request failed.');
  return payload;
}

const confirmSpending = createSpendingNotice({getUser:()=>user,request:billingRequest});
const showUpgrade = createUpgradeDialog({createCheckout:priceId=>billingRequest('/api/paddle/checkout','POST',{priceId})});
async function currentEntitlements(project=active) {
  // Project rights include owner capacity and shared prompts; account rights alone cannot replace them.
  const data=project&&isCloud(project)
    ? await remote.entitlements(project.id)
    : user ? await billingRequest('/api/paddle/status') : {tier:COMMUNITY_ACCESS?'advanced':'free'};
  const result={...data,...describeEntitlements(data.tier)};
  if(project&&result.capabilities.customPrompt){
    const shared=isCloud(project)?result.customInstructions||'':localStorage.getItem(`dusk-prompt-shared:${owner()}:${project.id}`)||localStorage.getItem(`dusk-prompt:${owner()}:${project.id}`)||'';
    const personal=localStorage.getItem(`dusk-prompt-personal:${owner()}:${project.id}`);
    result.sharedInstructions=shared;
    result.customInstructions=personal===null?shared:personal;
    result.promptScope=personal===null?(shared?'shared':'builtin'):'personal';
  }
  if(project && project===active){
    active.entitlements=result;
    $('editor').contentWindow?.postMessage({type:'host:entitlements',projectId:active.id,entitlements:result},location.origin);
  }
  return result;
}
async function requireFeature(feature) {
  try {
    const project=active,rights=await currentEntitlements();
    if(project!==active)return false;
    if(rights.capabilities[feature])return true;
    const labels={consistency:'Consistency checking',rubyEdit:'Editing ruby',replaceImages:'Replacing book images',exportSelection:'Choosing exported chapters',customPrompt:'Custom translation instructions',workflow:'Staged team review',readerLinks:'Public reader links'};
    await showUpgrade({feature:labels[feature]||feature,required:TIER_LABELS[FEATURE_TIERS[feature]]});
  } catch(error){announceSave(errorMessage(error));}
  return false;
}
async function showCustomInstructions(){
  const project=active;
  if(!project || project.accessRole==='viewer')return;
  const dialog=$('prompt-dialog'),input=$('prompt-text'),notice=$('prompt-error');
  const rights=await currentEntitlements(project),source=project.snapshot?.sourceLanguage||'ja',target=project.snapshot?.targetLanguage||'en';
  const builtin=$('editor').contentWindow?.DuskDefaultMasterPrompt?.({sourceLanguage:source,targetLanguage:target})||`Translate the identified ${languageName(source)} target passage into ${languageName(target)}.`;
  const personalKey=`dusk-prompt-personal:${owner()}:${project.id}`;
  const values={builtin,shared:rights.sharedInstructions||'',personal:localStorage.getItem(personalKey)??''};
  let scope=rights.promptScope||'builtin';dialog.querySelector(`[name="prompt-scope"][value="${scope}"]`).checked=true;
  const render=()=>{scope=dialog.querySelector('[name="prompt-scope"]:checked').value;input.value=values[scope]||builtin;input.readOnly=scope==='builtin';$('prompt-count').textContent=`${input.value.length.toLocaleString()} / 20,000 characters`;};
  dialog.querySelectorAll('[name="prompt-scope"]').forEach(radio=>radio.onchange=render);
  input.oninput=()=>{values[scope]=input.value;$('prompt-count').textContent=`${input.value.length.toLocaleString()} / 20,000 characters`;};
  $('prompt-reset').onclick=()=>{if(scope!=='builtin'){values[scope]='';input.value='';input.dispatchEvent(new Event('input'));}};
  $('prompt-form').onsubmit=async event=>{
    event.preventDefault();
    try{
      if(active!==project)throw new Error('Project changed. Reopen the instructions.');
      const bytes=new TextEncoder().encode(input.value).length;
      if(input.value.length>20000||bytes>80000)throw new Error('Prompts are limited to 20,000 characters and 80 KB.');
      if(scope==='personal')localStorage.setItem(personalKey,input.value);else localStorage.removeItem(personalKey);
      if(scope==='shared'){
        if(!isCloud(project))localStorage.setItem(`dusk-prompt-shared:${owner()}:${project.id}`,input.value);
        else await remote.setInstructions(project.id,input.value);
      }
      await currentEntitlements(project);dialog.close();
    }catch(error){notice.textContent=errorMessage(error);}
  };
  notice.textContent='';render();dialog.showModal();if(!input.readOnly)input.focus();
}
const workflowStages={translator:'Translation',proofreader:'Proof-reading',qc:'Quality check',lead:'Lead review',published:'Published'};
let workflowView=0;
async function showWorkflow(){
  const project=active;if(!project||!isCloud(project))return announceSave('Team workflow is available for cloud projects.');
  const dialog=$('workflow-dialog'),error=$('workflow-error'),account=user;
  if(dialog.open || !account || project.accessRole==='viewer')return;
  const view=++workflowView;
  const currentView=()=>view===workflowView && dialog.open && active===project && user?.id===account.id;
  for(const id of ['workflow-members','workflow-stages','workflow-queue'])$(id).replaceChildren();
  $('workflow-config').hidden=true;
  $('workflow-config').querySelector('[type=submit]').disabled=false;
  $('workflow-summary').textContent='Loading review workflow…';
  error.textContent='';
  dialog.showModal();
  let revisionRequest=0;
  const refresh=async(expectedEnabled)=>{
    const request=++revisionRequest;
    const data=await remote.workflow(project.id),config=data.config,role=data.role;
    if(!currentView() || request!==revisionRequest)return;
    if(typeof expectedEnabled==='boolean' && (config?.enabled===true)!==expectedEnabled)throw new Error('The saved workflow setting could not be confirmed. Reopen Team workflow and try again.');
    const roles=data.roles||(role?[role]:[]);
    const stages=['translator',...(config?.proofreader_enabled?['proofreader']:[]),...(config?.qc_enabled?['qc']:[]),'lead','published'];
    $('workflow-summary').textContent=config?.enabled?`Your roles: ${roles.map(role=>workflowStages[role]).join(', ')||'Not assigned'}`:'Staged review is off. Live collaboration remains active.';
    $('workflow-stages').replaceChildren(...(config?.enabled?stages.map(stage=>el('li','',workflowStages[stage])):[]));
    const ownerProject=project.owner===account.id,form=$('workflow-config');form.hidden=!ownerProject;
    $('workflow-enabled').checked=config?.enabled||false;$('workflow-proofreader').checked=config?.proofreader_enabled??true;$('workflow-qc').checked=config?.qc_enabled??true;
    form.onsubmit=async event=>{
      event.preventDefault();
      const submit=form.querySelector('[type=submit]');
      submit.disabled=true;
      error.textContent='';
      try{
        const enabled=$('workflow-enabled').checked;
        await remote.configureWorkflow(project.id,enabled,$('workflow-proofreader').checked,$('workflow-qc').checked,config?.lead_id);
        if(currentView()){
          await refresh(enabled);
          editorWorkflowMessage(project,{type:'host:review-changed'});
        }
      }catch(e){if(currentView())error.textContent=errorMessage(e);}
      finally{if(currentView())submit.disabled=false;}
    };
    const members=$('workflow-members');members.replaceChildren();
    if(config?.enabled){
      const roster=new Map((data.members||[]).map(item=>[item.userId,item]));
      const self=roster.get(account.id);
      roster.set(account.id,{...self,userId:account.id,roles});
      for(const member of roster.values()){
        const row=el('div','workflow-member');
        const name=member.userId===account.id?'You':member.email||member.userId;
        const assignment=member.roles||(member.role?[member.role]:[]);
        row.append(el('strong','',name));
        const controls=el('div','workflow-role-controls');
        if(ownerProject || role==='lead'){
          const fields=el('fieldset','workflow-role-options');
          fields.append(el('legend','',`Review stages for ${name}`));
          const options=['translator','proofreader','qc'].map(stage=>{
            const label=el('label',''),input=document.createElement('input');
            input.type='checkbox';input.value=stage;input.checked=assignment.includes(stage);
            label.append(input,document.createTextNode(workflowStages[stage]));fields.append(label);
            input.onchange=async()=>{
              fields.disabled=true;error.textContent='';
              try{
                await remote.setWorkflowStages(project.id,member.userId,options.filter(option=>option.checked).map(option=>option.value));
                if(currentView()){await refresh();editorWorkflowMessage(project,{type:'host:review-changed'});}
              }catch(e){
                if(currentView()){
                  for(const option of options)option.checked=assignment.includes(option.value);
                  error.textContent=errorMessage(e);
                }
              }finally{fields.disabled=false;}
            };
            return input;
          });
          controls.append(fields);
          if(member.userId!==config.lead_id)controls.append(button('Transfer Lead',async()=>{
            if(!confirm(`Transfer Lead to ${name}?`))return;
            try{await remote.setWorkflowRole(project.id,member.userId,'lead');if(currentView()){await refresh();editorWorkflowMessage(project,{type:'host:review-changed'});}}
            catch(e){if(currentView())error.textContent=errorMessage(e);}
          }));
        }else controls.append(el('span','field-hint',assignment.map(stage=>workflowStages[stage]).join(', ')||'Unassigned'));
        if(member.userId===config.lead_id)controls.append(el('span','workflow-lead-tag','Lead'));
        row.append(controls);members.append(row);
      }
    }
    const queue=$('workflow-queue');queue.replaceChildren();
    const chapters=data.chapters||[];
    const states=new Map(chapters.map(item=>[item.chapter_id,item]));
    for(const chapter of project.snapshot?.novel?.chapters||[]){
      const item=states.get(chapter.id);
      const stage=item?.stage||'translator';
      if(!config?.enabled || stage==='published' || (role!=='lead' && !roles.includes(stage)))continue;
      const row=el('article');
      row.append(button(chapter.title||chapter.id,()=>{
        editorWorkflowMessage(project,{type:'host:review-open',chapterId:chapter.id});
        dialog.close();
      }),el('span','field-hint',`${workflowStages[stage]}${item?.claimed_by===account.id?' · Claimed by you':item?.claimed_by?' · Claimed':''}`));
      queue.append(row);
    }
    if(!queue.children.length)queue.append(el('p','field-hint',config?.enabled?'No chapters in your queue yet.':'The queue is paused while staged review is off.'));
  };
  try{await refresh();}catch(e){if(currentView())error.textContent=errorMessage(e);}
}
function editorWorkflowMessage(project,message){
  $('editor').contentWindow?.postMessage({...message,projectId:project.id},location.origin);
}

async function handleEditorReview(data){
  const project=active,account=user;
  if(!account || !isCloud(project) || project.accessRole==='viewer' ||
    !project.snapshot?.novel?.chapters.some(chapter=>chapter.id===data.chapterId))return;
  const current=()=>active===project && user?.id===account.id;
  const reply=message=>{if(current())editorWorkflowMessage(project,{
    type:'host:review-data',chapterId:data.chapterId,request:data.request,...message,
  });};
  if(!project.entitlements?.capabilities?.workflow)return reply({error:'Team review requires Teams access.'});
  try{
    if(data.type==='editor:review-action'){
      await remote.workflowAction(project.id,data.chapterId,data.operation,data.payload);
    }
    if(!current())return;
    const dashboard=await remote.workflow(project.id);
    if(!current())return;
    const config=dashboard.config;
    const row=dashboard.chapters?.find(chapter=>chapter.chapter_id===data.chapterId);
    const revisions=config?.enabled?await remote.workflowRevisions(project.id,data.chapterId):[];
    reply({config,row,roles:dashboard.roles||(dashboard.role?[dashboard.role]:[]),revisions,accountId:account.id});
  }catch(error){reply({error:errorMessage(error)});}
}
async function quotaRequest(operation, data) {
  const result = await billingRequest('/api/translation-quota','POST',{...data,operation});
  void refreshQuotaMeter();
  if (result.blocked) {
    showQuotaDialog(result,()=>showUpgrade({feature:'Unlimited cloud translation'}));
    const reset = new Date(result.resetAt);
    throw new Error(`This chapter needs ${result.required.toLocaleString()} characters; you have ${result.remaining.toLocaleString()} remaining today. Resets ${reset.toLocaleString()}. Upgrade your plan or wait for reset.`);
  }
  return result;
}
let quotaMeterRequest = 0;
async function refreshQuotaMeter() {
  const project=active, sequence=++quotaMeterRequest;
  if(!project || !editorReady)return;
  let quota;
  try {
    quota=!isCloud(project) ? {local:true} : project.accessRole==='viewer'
      ? {readOnly:true}
      : await billingRequest('/api/translation-quota','POST',{operation:'status',projectId:project.id});
  } catch {
    quota={unavailable:true};
  }
  if(active===project && sequence===quotaMeterRequest)
    $('editor').contentWindow?.postMessage({type:'host:quota',projectId:project.id,quota},location.origin);
}
setInterval(()=>{void refreshQuotaMeter();},60000);
async function launchRequest(data) {
  if (data.action==='spending') return {accepted:await confirmSpending()};
  const project = active;
  if (!project || data.projectId!==project.id) throw new Error('Project changed. Please retry.');
  if (data.action==='reserve') {
    if (isCloud(project) && !(await refreshMtlPolicy(project))?.allowed) throw new Error('Machine translation is disabled or unavailable for this project.');
    if (active!==project) throw new Error('Project changed. Please retry.');
    if (!await confirmSpending()) throw new Error('Translation canceled.');
    await currentEntitlements(project);
    if (!isCloud()) return {unlimited:true};
    await saveNow();
    if (saveError || active!==project || persisted!==generation) throw new Error('Save your chapter to the cloud before translating.');
    // Resolve durable unacknowledged commits before reserving a new attempt.
    for (const queued of await commitQueue.list()) {
      if (queued.userId!==user?.id) continue;
      await quotaRequest('commit',queued);
      await commitQueue.remove(queued.attemptId);
    }
  }
  if (!isCloud()) return {unlimited:true};
  const request = {projectId:project.id,attemptId:data.attemptId,chapterId:data.chapterId};
  if (data.action==='commit') {
    const text=project.snapshot.translations?.[data.chapterId] || '';
    request.outputHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),byte=>byte.toString(16).padStart(2,'0')).join('');
    await commitQueue.put({...request,userId:user.id});
    await saveNow();
    if(saveError || active!==project || persisted!==generation) throw new Error('Translation is preserved locally. Save to the cloud, then retry usage confirmation.');
    const result=await quotaRequest('commit',request);
    await commitQueue.remove(request.attemptId);
    return result;
  }
  return quotaRequest(data.action,request);
}

let provisioningTimer;
let provisioningGeneration = 0;
async function confirmProvisioning() {
  clearTimeout(provisioningTimer);
  const generation = ++provisioningGeneration;
  const title = $('subscription-welcome-title');
  const notice = $('provisioning-status');
  title.textContent = 'Checkout completed; confirming your plan';
  if (!user) { notice.textContent = 'Sign in to the account you used for checkout to confirm your plan.'; return; }
  try {
    const billing = await billingRequest('/api/paddle/status');
    if (generation !== provisioningGeneration || currentRoute() !== '/welcome') return;
    if (billing.provisioning === 'ready') {
      title.textContent = 'Your ' + billing.tier + ' subscription is ready.';
      notice.textContent = 'Your plan has been confirmed by the billing service.';
      return;
    }
    notice.textContent = 'Payment confirmation is still being processed. Your plan is not active yet. Please do not purchase again.';
    provisioningTimer = setTimeout(() => { if (currentRoute() === '/welcome') confirmProvisioning(); }, 5000);
  } catch {
    notice.textContent = 'We could not confirm your plan. Please retry; you do not need to pay again.';
  }
}
$('provisioning-retry').onclick = confirmProvisioning;

async function showBilling() {
  if (!user) { showAuth(); return; }
  const metadata=user.user_metadata||{};
  const avatar=$('billing-avatar');
  avatar.replaceChildren();
  const picture=metadata.avatar_url||metadata.picture||'';
  if(picture){
    const image=document.createElement('img');image.src=picture;image.alt='';image.referrerPolicy='no-referrer';
    image.onerror=()=>{avatar.textContent=(user.email||'?').slice(0,1).toUpperCase();};avatar.append(image);
  }else avatar.textContent=(user.email||'?').slice(0,1).toUpperCase();
  $('billing-email').textContent = user.email || '';
  const provider=user.app_metadata?.provider||user.identities?.[0]?.provider||'email';
  $('account-password').hidden=!(user.identities?.some(identity=>identity.provider==='email') || provider==='email');
  $('billing-provider').textContent = `Signed in with ${provider === 'google' ? 'Google' : provider === 'email' ? 'email and password' : provider}`;
  $('billing-access').textContent = 'Checking your access...';
  $('billing-plan').textContent = 'Checking your Paddle subscription...';
  $('billing-detail').textContent = '';
  $('billing-manage').disabled = true;
  $('billing-dialog').showModal();
  if(COMMUNITY_ACCESS){
    const labels=document.querySelectorAll('.account-facts span');labels[0].textContent='CLOUD PROJECTS';labels[1].textContent='CLOUD STORAGE';
    $('billing-access').textContent='Loading...';$('billing-plan').textContent='Loading...';$('billing-manage').hidden=true;
    $('billing-detail').textContent='All current features are free. Download project backups to keep an independent copy of your work.';
    try{const capacity=await remote.capacity();$('billing-access').textContent=`${capacity.projects.length} / ${capacity.limits.projects}`;$('billing-plan').textContent=`${formatStorage(capacity.storageBytes)} / ${formatStorage(capacity.limits.storageBytes)}`;}
    catch(error){$('billing-access').textContent='Unavailable';$('billing-plan').textContent='Unavailable';$('billing-detail').textContent=errorMessage(error);}
    return;
  }
  try {
    const billing = await billingRequest('/api/paddle/status');
    const tierLabel=TIER_LABELS[billing.tier]||billing.tier||'Starter';
    $('billing-access').textContent=billing.isSuperUser?`Owner access · ${tierLabel}`:billing.isBetaAccess?`Beta access · ${tierLabel}`:`${tierLabel} access`;
    const subscription = billing.subscription;
    if (billing.communityAccess) {
      $('billing-access').textContent = 'All current features · Free';
      $('billing-plan').textContent = subscription ? `Existing subscription: ${subscription.status}` : 'Community-supported';
      $('billing-detail').textContent = subscription
        ? 'All features are now free. Existing subscriptions are not automatically canceled. Manage billing to review or cancel yours.'
        : 'Optional donations support hosting and development. Your AI provider may still charge for API usage. Cloud capacity limits still apply.';
      $('billing-manage').disabled = !billing.customer;
      return;
    }
    if (billing.isBetaAccess && !subscription) {
      $('billing-plan').textContent = 'Teams beta access';
      const until = billing.betaAccessUntil ? new Date(billing.betaAccessUntil).toLocaleDateString(undefined,{dateStyle:'medium'}) : 'the end of your beta month';
      $('billing-detail').textContent = `Free Teams access through ${until}. No payment method is required; access ends automatically after the beta month.`;
      return;
    }
    if (!billing.customer) {
      $('billing-plan').textContent = 'No Paddle subscription yet.';
      $('billing-detail').textContent = 'Choose a plan when you are ready. Your account remains available on the free tier.';
      return;
    }
    if (!subscription) {
      $('billing-plan').textContent = 'No current subscription.';
      $('billing-detail').textContent = 'Use the Paddle portal to review any billing details.';
      $('billing-manage').disabled = false;
      return;
    }
    $('billing-plan').textContent = subscription.status === 'trialing' ? 'Free trial active' : 'Subscription: ' + subscription.status;
    $('billing-detail').textContent = subscription.scheduled_change_action
      ? 'A ' + subscription.scheduled_change_action + ' change is scheduled. Access continues until Paddle changes the subscription status.'
      : (billing.hasPaidAccess ? 'Paid access is active.' : 'Paid access is not active for this subscription status.');
    $('billing-manage').disabled = false;
  } catch (error) {
    $('billing-access').textContent = 'Access could not be confirmed';
    $('billing-plan').textContent = errorMessage(error);
  }
}

$('billing-manage').onclick = async () => {
  $('billing-manage').disabled = true;
  try {
    const portal = await billingRequest('/api/paddle/portal', 'POST');
    location.assign(portal.url);
  } catch (error) {
    $('billing-detail').textContent = errorMessage(error);
    $('billing-manage').disabled = false;
  }
};

$('pricing-manage').onclick = async () => {
  if (!user) { showAuth(); return; }
  const control = $('pricing-manage');
  const original = control.textContent;
  control.disabled = true;
  control.textContent = 'Opening Paddle portal...';
  try {
    const portal = await billingRequest('/api/paddle/portal', 'POST');
    location.assign(portal.url);
  } catch (error) {
    $('pricing-status').classList.add('is-error');
    $('pricing-status').textContent = errorMessage(error);
    control.disabled = false;
    control.textContent = original;
  }
};

async function signOut() {
  const { error } = await cloud.auth.signOut();
  if (error) { status(error.message); return; }
  user = null; guestMode = false; sessionStorage.removeItem('dusk-guest');
  $('billing-dialog').close(); navigate('/', true); await refresh();
}

$('billing-signout').onclick = signOut;
$('account-password').onclick = () => { $('billing-dialog').close(); showAuth('update'); };

function updateFeedbackCount(){ $('feedback-count').textContent=`${$('feedback-description').value.length.toLocaleString()} / 5,000 characters`; }
async function applyChapterAction(data){
  if(!active||streaming||active.accessRole==='viewer')return;
  const project=active,ids=Array.isArray(data.chapterIds)?data.chapterIds.filter(id=>project.snapshot.novel.chapters.some(ch=>ch.id===id)):[];
  if(!ids.length)return;
  if(data.operation==='delete'&&!confirm(`Delete ${ids.length} selected chapter(s) and their translations? ${data.removeImages?'Unused images will also be removed from translated exports. ':''}Your uploaded original is retained. Download a backup first if needed.`))return;
    try{
      const next=changeChapters(project.snapshot,ids,data.operation,{removeImages:data.removeImages===true});
      // Durably stage the destructive operation before changing the visible editor.
      await draftQueue;await local.patch({...project,snapshot:next,dirty:isCloud(),updatedAt:new Date().toISOString()});
      if(active!==project)return;
      project.snapshot=next;generation++;project.dirty=isCloud();
      $('editor').contentWindow?.postMessage({type:'host:chapters',projectId:project.id,...next},location.origin);
      void flush();
    }catch(e){announceSave(errorMessage(e));}
}
function showFeedback(){
  if(!user){showAuth();return;}
  $('feedback-error').textContent='';$('feedback-description').value='';$('feedback-screenshot').value='';updateFeedbackCount();$('feedback-dialog').showModal();
}
let feedbackInboxGeneration=0,feedbackInboxViewGeneration=0;
function beginFeedbackInboxView(){
  feedbackInboxViewGeneration=++feedbackInboxGeneration;
  return feedbackInboxViewGeneration;
}
$('feedback-inbox-dialog').addEventListener('close',()=>{
  // A queued close belongs to the last shown view, not a newer pending open.
  if(!$('feedback-inbox-dialog').open&&feedbackInboxViewGeneration===feedbackInboxGeneration)feedbackInboxGeneration++;
});
async function showFeedbackInbox(){
  if(!user||!feedbackAdmin)return;
  const identity=user.id,generation=beginFeedbackInboxView(),dialog=$('feedback-inbox-dialog');
  const isCurrent=()=>user?.id===identity&&feedbackAdmin&&generation===feedbackInboxGeneration&&dialog.open;
  $('feedback-inbox-list').replaceChildren();$('feedback-inbox-status').textContent='Loading feedback...';
  if(!dialog.open)dialog.showModal();
  try{
    const items=await remote.feedbackInbox();
    if(!isCurrent())return;
    $('feedback-inbox-status').textContent=items.length?`${items.length} report${items.length===1?'':'s'}`:'No feedback yet.';
    for(const item of items){
      const card=el('details','feedback-item'),summary=el('summary','',`${item.feedback_type.toUpperCase()} · ${item.description.slice(0,90)}`);
      card.append(summary,el('p','stamp',new Date(item.created_at).toLocaleString()),el('p','',item.reporter_email||'Signed-in user'),el('p','feedback-body',item.description));
      if(item.screenshot_path){
        const image=el('img','feedback-preview');image.alt='Screenshot attached to this report';image.hidden=true;
        const message=el('p','field-hint','');card.append(message,image);
        let loading=false;
        card.addEventListener('toggle',async()=>{
          if(!isCurrent()||!card.open||image.hasAttribute('src')||loading)return;
          loading=true;message.textContent='Loading screenshot...';
          try{
            const url=await remote.feedbackScreenshotUrl(item.screenshot_path);
            if(!isCurrent()||!card.isConnected||!card.open)return;
            // Collapse does not end this view; finish loading or clear a failed source so reopening can retry.
            image.onload=()=>{if(isCurrent()&&card.isConnected)message.textContent='';};
            image.onerror=()=>{
              if(!isCurrent()||!card.isConnected)return;
              image.removeAttribute('src');image.hidden=true;message.textContent='Screenshot could not load. Close and reopen this report to retry.';
            };
            image.src=url;image.hidden=false;
          }catch(error){if(isCurrent()&&card.isConnected&&card.open)message.textContent=errorMessage(error);}
          finally{loading=false;}
        });
      }
      const remove=button('Delete report',async()=>{
        if(!isCurrent())return;
        if(!confirm('Delete this feedback report from your inbox?'))return;
        remove.disabled=true;
        try{await remote.deleteFeedback(item.id,item.screenshot_path);if(!isCurrent())return;card.remove();const count=$('feedback-inbox-list').childElementCount;$('feedback-inbox-status').textContent=count?`${count} reports`:'No feedback yet.';}catch(error){if(!isCurrent())return;$('feedback-inbox-status').textContent=errorMessage(error);remove.disabled=false;}
      });card.append(remove);
      $('feedback-inbox-list').append(card);
    }
  }catch(error){if(isCurrent())$('feedback-inbox-status').textContent=errorMessage(error);}
}
$('feedback').onclick=showFeedback;
$('whats-new').onclick=()=>showWhatsNew(false);
let releaseNoticeCheckedFor='';
let releaseNoticeScheduledFor='';
let releaseNoticeLastInteraction=Date.now();
let startupNoticeReady=false, startupNoticeShown=false;
document.addEventListener('pointerdown',()=>{releaseNoticeLastInteraction=Date.now();},{passive:true});
document.addEventListener('keydown',()=>{releaseNoticeLastInteraction=Date.now();},{passive:true});
async function showWhatsNew(automatic=false){
  if($('whats-new-dialog').open)return;
  const list=$('release-list');list.replaceChildren();
  for(const release of RELEASES){
    const article=el('article','release-note');
    article.append(el('p','eyebrow',release.date),el('h3','',release.title));
    for(const paragraph of release.paragraphs||[])article.append(el('p','release-letter',paragraph));
    if(release.signature&&!release.closing)article.append(el('p','release-signature',release.signature));
    if(release.items?.length){
      const ul=document.createElement('ul');
      for(const item of release.items)ul.append(el('li','',item));
      article.append(ul);
    }
    if(release.closing){
      article.append(el('p','release-letter',release.closing));
      if(release.signature)article.append(el('p','release-signature',release.signature));
    }
    list.append(article);
  }
  $('whats-new-dialog').showModal();
  if(!automatic||!user)return;
  try{await billingRequest('/api/account-preferences','PUT',{lastSeenRelease:LATEST_RELEASE_ID});}catch(error){$('whats-new-error').textContent=errorMessage(error);}
}
function maybeShowStartupRelease(){
  if(!STARTUP_RELEASE_ID||!startupNoticeReady||startupNoticeShown||document.querySelector('dialog[open]'))return;
  try{if(localStorage.getItem(STARTUP_RELEASE_KEY)===STARTUP_RELEASE_ID)return;}catch{}
  startupNoticeShown=true;
  void showWhatsNew();
  try{localStorage.setItem(STARTUP_RELEASE_KEY,STARTUP_RELEASE_ID);}catch{}
  if(user)void billingRequest('/api/account-preferences','PUT',{lastSeenRelease:STARTUP_RELEASE_ID}).catch(()=>{});
}
document.addEventListener('close',event=>{
  if(event.target.tagName!=='DIALOG')return;
  maybeShowStartupRelease();
  if(event.target===$('whats-new-dialog')&&currentRoute()==='/home')maybeOfferLanguageSetup();
},true);
async function maybeShowWhatsNew(){
  if(!user||active||document.querySelector('dialog[open]')||Date.now()-releaseNoticeLastInteraction<5000)return;
  const identity=user.id;if(releaseNoticeCheckedFor===identity)return;releaseNoticeCheckedFor=identity;
  try{const seen=(await billingRequest('/api/account-preferences')).lastSeenRelease;if(user?.id===identity&&!hasSeenLatestRelease(seen)&&!active&&!document.querySelector('dialog[open]'))await showWhatsNew(true);}catch{}
}
function scheduleWhatsNew(){
  if(!user||STARTUP_RELEASE_ID)return;
  const identity=user.id;
  if(releaseNoticeScheduledFor===identity)return;
  releaseNoticeScheduledFor=identity;
  setTimeout(()=>{if(user?.id===identity)maybeShowWhatsNew();},15000);
}
let ticketRefreshPending=false;
async function refreshTicketBadge(){
  if(!user||ticketRefreshPending)return;
  ticketRefreshPending=true;const identity=user.id;
  try{const tickets=await remote.feedbackTickets();if(user?.id!==identity)return;
    const count=tickets.filter(ticket=>ticket.unread).length;
    $('feedback-inbox').hidden=false;$('feedback-inbox').textContent=`Feedback Hub${count?` (${count} unread)`:''}`;
  }catch{}finally{ticketRefreshPending=false;}
}
const feedbackHub=createFeedbackHub({remote,dialog:$('feedback-inbox-dialog'),isAdmin:()=>feedbackAdmin,onChange:refreshTicketBadge,onOpen:beginFeedbackInboxView});
async function openFeedbackHub(){
  if(!user){showAuth();return;}
  const identity=user.id,generation=++feedbackInboxGeneration;
  $('feedback-dialog').close();
  try{
    const tickets=await remote.feedbackTickets();
    if(user?.id!==identity||generation!==feedbackInboxGeneration)return;
    await feedbackHub.open(tickets);
  }
  catch(error){if(user?.id!==identity||generation!==feedbackInboxGeneration)return;if(feedbackAdmin)await showFeedbackInbox();else status(`Tickets are not available yet: ${errorMessage(error)}`);}
}
const contact=document.createElement('p');contact.className='feedback-contacts';
for(const [label,url,path] of [
  ['Reddit: u/eye9444','https://www.reddit.com/user/eye9444/','M24 12.2a2.8 2.8 0 0 0-4.7-2.1 13.7 13.7 0 0 0-6.5-2l1.1-5.2 3.6.8a2 2 0 1 0 .2-1.1l-4.2-.9a.6.6 0 0 0-.7.4l-1.3 6a14 14 0 0 0-6.8 2 2.8 2.8 0 1 0-3.1 4.5 5 5 0 0 0-.1.9c0 4 4.7 7.2 10.5 7.2s10.5-3.2 10.5-7.2l-.1-.9a2.8 2.8 0 0 0 1.6-2.4ZM6.4 14a1.7 1.7 0 1 1 3.4 0 1.7 1.7 0 0 1-3.4 0Zm10 5a7 7 0 0 1-8.8 0 .6.6 0 1 1 .8-.9 5.8 5.8 0 0 0 7.2 0 .6.6 0 1 1 .8.9Zm-.5-3.3a1.7 1.7 0 1 1 0-3.4 1.7 1.7 0 0 1 0 3.4Z'],
  ['Join the Discord server','https://discord.gg/48btenHty2','M20.3 4.4A19.8 19.8 0 0 0 15.4 3l-.6 1.2a18.4 18.4 0 0 0-5.6 0L8.6 3a20 20 0 0 0-4.9 1.4C.6 9 0 13.5.3 17.9a20 20 0 0 0 6 3l1.2-2a13 13 0 0 1-1.9-.9l.5-.4a14.2 14.2 0 0 0 11.8 0l.5.4-1.9.9 1.2 2a20 20 0 0 0 6-3c.4-5.1-.8-9.6-3.4-13.5ZM8 15.3c-1.1 0-2-1-2-2.3s.9-2.3 2-2.3 2 1 2 2.3-.9 2.3-2 2.3Zm8 0c-1.1 0-2-1-2-2.3s.9-2.3 2-2.3 2 1 2 2.3-.9 2.3-2 2.3Z']
]){
  const link=el('a','');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.title=label;link.setAttribute('aria-label',label);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),shape=document.createElementNS('http://www.w3.org/2000/svg','path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');shape.setAttribute('d',path);svg.append(shape);link.append(svg);contact.append(link);
}
$('feedback-title').after(contact);
if ('IntersectionObserver' in window) {
  const featureObserver = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) if (entry.isIntersecting) {
      entry.target.classList.add('is-in-view');
      observer.unobserve(entry.target);
    }
  }, {threshold:.35});
  document.querySelectorAll('.feature-translation').forEach(demo => featureObserver.observe(demo));
}
const featureReveals = [...document.querySelectorAll('.landing-features > :is(header, .landing-feature, .landing-back)')];
let featureRevealFrame = 0;
function updateFeatureReveals() {
  featureRevealFrame = 0;
  const viewportHeight = document.documentElement.clientHeight;
  const scroller = document.scrollingElement;
  const remaining = scroller ? Math.max(0, scroller.scrollHeight - viewportHeight - scroller.scrollTop) : Infinity;
  for (const feature of featureReveals) {
    const { top, height } = feature.getBoundingClientRect();
    if (!height) continue;
    const entered = viewportHeight - top;
    const revealDistance = Math.max(1, Math.min(viewportHeight * .98, entered + remaining));
    const progress = Math.max(0, Math.min(1, entered / revealDistance));
    feature.style.setProperty('--feature-progress', (progress ** 1.8).toFixed(3));
  }
}
function queueFeatureReveals() {
  if (!featureRevealFrame) featureRevealFrame = requestAnimationFrame(updateFeatureReveals);
}
if (featureReveals.length) {
  window.addEventListener('scroll', queueFeatureReveals, { passive: true, capture: true });
  window.addEventListener('resize', queueFeatureReveals);
  queueFeatureReveals();
}
const communityLinks=el('nav','feedback-contacts welcome-socials');communityLinks.setAttribute('aria-label','Community links');
communityLinks.append(...[...contact.children].map(link=>link.cloneNode(true)));
const github=el('a','');github.href='https://github.com/eye9444/Dusk-Translate';github.target='_blank';github.rel='noopener noreferrer';github.title='DuskTranslate on GitHub';github.setAttribute('aria-label',github.title);
github.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 .7a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.2.8-.6v-2.1c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.3 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.4-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.1c0 .4.2.7.8.6A11.5 11.5 0 0 0 12 .7Z"/></svg>';
communityLinks.append(github);document.querySelector('.welcome-copy').append(communityLinks);
const myTickets=button('My tickets',openFeedbackHub);myTickets.type='button';$('feedback-form').querySelector('.dialog-actions').prepend(myTickets);
$('feedback-inbox').onclick=openFeedbackHub;
setInterval(()=>{if(!document.hidden)void refreshTicketBadge();},30000);
$('feedback-description').addEventListener('input',updateFeedbackCount);
$('feedback-form').onsubmit=async event=>{
  event.preventDefault();if(!user||working)return;working=true;$('feedback-submit').disabled=true;$('feedback-error').textContent='';
  try{
    const file=$('feedback-screenshot').files[0];
    if(file&&(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024))throw new Error('Use a PNG, JPEG, or WebP screenshot no larger than 5 MB.');
    $('feedback-submit').textContent=file?'Uploading screenshot...':'Sending...';
    const screenshotPath=file?await remote.uploadFeedbackScreenshot(file):null;
    await remote.submitFeedback($('feedback-type').value,$('feedback-description').value.trim(),screenshotPath);
    $('feedback-dialog').close();status('Thanks. Your feedback was sent.');if(active)announceSave('Thanks. Your feedback was sent.');
  }catch(error){$('feedback-error').textContent=errorMessage(error);}
  finally{working=false;$('feedback-submit').disabled=false;$('feedback-submit').textContent='Send feedback';}
};

async function refresh() {
  updateReadingControls();
  if (COMMUNITY_ACCESS && currentRoute() === '/pricing') {
    navigate(user || guestMode ? '/home' : '/', true);
    donations.open();
  }
  if (currentRoute() === '/' && (user || guestMode)) navigate('/home', true);
  const route = currentRoute();
  const showingPricing = route === '/pricing';
  const showingSubscriptionWelcome = route === '/welcome';
  const request = ++libraryRequest;
  const libraryOwner = owner();
  let cached = [];
  $('pricing-nav-link').hidden = showingPricing;
  $('account').textContent = user ? 'Account' : 'Sign in';
  $('feedback').hidden = Boolean(active) || showingPricing || showingSubscriptionWelcome || (!user && !guestMode);
  $('whats-new').hidden=!user;
  $('feedback-inbox').hidden=true;
  feedbackAdmin=false;
  if(user){const feedbackUserId=user.id;remote.feedbackAdmin().then(isAdmin=>{if(user?.id!==feedbackUserId)return;feedbackAdmin=Boolean(isAdmin);$('feedback-inbox').hidden=!feedbackAdmin;void refreshTicketBadge();}).catch(()=>{});}
  const opensLibrary = route === '/home' && Boolean(user || guestMode) && !active && !readerOpen;
  // Only the initial resolution or a visible landing-to-library change can start the effect.
  if (opensLibrary && !$('auth-dialog').open) welcomePlanet.enter({ initial: initialLibraryRefresh });
  else if (!opensLibrary) welcomePlanet.finish();
  initialLibraryRefresh = false;
  $('welcome').hidden=showingPricing||showingSubscriptionWelcome||Boolean(user)||guestMode;
  $('subscription-welcome').hidden=!showingSubscriptionWelcome;
  $('library').hidden=showingPricing||showingSubscriptionWelcome||Boolean(active)||(!user&&!guestMode);
  donations.update(false);
  maybeShowStartupRelease();
  if(showingPricing){await pricingPage.show();return;}
  pricingPage.hide();
  if(showingSubscriptionWelcome){confirmProvisioning();return;}
  if(renderedOwner!==libraryOwner){projects=[];renderedOwner=libraryOwner;render();}
  $('storage-label').textContent = user ? 'YOUR CLOUD LIBRARY' : 'THIS BROWSER';
  $('storage-caption').textContent=user?'Your personal cloud library':'A library on this device';
  $('nav-inbox').hidden=!user;
  if (!user && libraryView === 'inbox') libraryView='projects';
  $('storage-info').textContent = user ? `Signed in as ${user.email}. Cloud books and progress are private to your account. Local projects stay in your browser library.` : 'Saved in this browser, including the original EPUB. Clearing site data removes local projects. Sign in for a cloud library.';
  if(user)status('Refreshing your account library...');
  setLoading(true, 'Refreshing library…');
  try {
    const invitationRequest=user?remote.inbox().catch(()=>[]):Promise.resolve([]);
    const [localResult, remoteResult]=await Promise.allSettled([
      local.list(libraryOwner), user?remote.list():Promise.resolve(null),
    ]);
    if(localResult.status==='fulfilled')cached=localResult.value;
    if(remoteResult.status==='rejected')throw remoteResult.reason;
    if(localResult.status==='rejected')throw localResult.reason;
    const result=user?remoteResult.value:cached;
    if(request !== libraryRequest || libraryOwner !== owner()) return;
    projects=user?[...cached.filter(p=>p.storage==='local'),...result.map(p=>{
      const draft=cached.find(c=>c.id===p.id);
      return draft?.dirty?draft:draft?.revision===p.revision?{...p,snapshot:draft.snapshot}:p;
    })]:result;
    status('');render();
    scheduleWhatsNew();
    invitationRequest.then(pendingInvitations=>{
      if(request!==libraryRequest||libraryOwner!==owner())return;
      invitations=pendingInvitations;
      $('invite-count').textContent=String(invitations.length);
      if(libraryView==='inbox')renderInvitationInbox();
    });
  }catch(e){
    if(request !== libraryRequest || libraryOwner !== owner()) return;
    projects=cached;
    render();status(`${errorMessage(e)}${projects.length?' Showing projects cached on this device.':''}`);
    scheduleWhatsNew();
  }finally{
    // The loader is reference-counted: superseded requests must release their slot too.
    setLoading(false);
    if (request === libraryRequest) donations.update(!$('library').hidden && !readerOpen && !active);
    if(request===libraryRequest)maybeOfferLanguageSetup();
  }
}
function render() {
  coverGallery.reset();
  const reading = libraryView === 'reading' && Boolean(user);
  $('reading-shelf').hidden = !reading;
  $('library-projects-panel').hidden = reading;
  $('nav-reading').toggleAttribute('aria-current', reading);
  if (reading) {
    $('nav-reading').setAttribute('aria-current','page');
    for (const value of ['active','archived','inbox']) $('nav-'+value).removeAttribute('aria-current');
    return;
  }
  shelfCovers.reset();
  resetShelfArtwork();
  $('reading-shelf-items').replaceChildren();
  const inboxView = libraryView === 'inbox';
  const archived=$('filter').value==='archived',query=$('search').value.trim().toLowerCase();
  const sorted=[...projects].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const view = sorted.filter(p => p.archived === archived && p.title.toLowerCase().includes(query));
  $('active-count').textContent=String(projects.filter(p=>!p.archived).length);
  $('archive-count').textContent=String(projects.filter(p=>p.archived).length);
  $('invite-count').textContent=String(invitations.length);
  $('collection-title').textContent=inboxView?'Project invitations':archived?'Archived projects':'Active projects';
  $('collection-name').textContent=inboxView?'Invites':archived?'Archive':'My library';
  ['active','archived','inbox'].forEach(value=>{
    const nav=$('nav-'+value);
    if((value === 'inbox' && inboxView) || (value !== 'inbox' && !inboxView && value === $('filter').value)) nav.setAttribute('aria-current','page');else nav.removeAttribute('aria-current');
  });
  document.querySelector('.filters').hidden=inboxView;
  if (inboxView) { renderInvitationInbox(); return; }
  const recent=sorted.find(p=>!p.archived);
  $('resume-strip').hidden=!recent||archived||!!query;
  $('resume-strip').querySelector('.resume-cover')?.remove();
  if(recent){
    const languages=normalizeLanguagePair(recent.snapshot?.sourceLanguage,recent.snapshot?.targetLanguage);
    $('resume-title').textContent=recent.title;
    $('resume-languages').textContent=`${LANGUAGES[languages.sourceLanguage].nativeName} → ${LANGUAGES[languages.targetLanguage].nativeName}`;
    $('resume-detail').textContent=`Last edited ${new Date(recent.updatedAt).toLocaleDateString()} · ${recent.fileName.split('.').pop().toUpperCase()}`;
    $('resume-project').onclick=()=>openProject(recent.id);
    $('resume-strip').setAttribute('aria-label',`Continue ${recent.title}. Press Enter to open project.`);
    bindProjectSurface($('resume-strip'),()=>openProject(recent.id));
    coverGallery.attach($('resume-strip'),recent,{className:'resume-cover',decorative:true});
  }
  $('count').textContent = String(view.length); $('projects').replaceChildren();
  if (!view.length) {
    const box=el('div','empty'),mark=el('span','empty-mark',query?'?':'01');mark.setAttribute('aria-hidden','true');
    box.append(mark,el('h3','',query?'No projects match that title.':archived?'No archived projects.':'No translation projects yet.'),el('p','',query?'Try a different title, or clear your search.':archived?'Projects you archive will appear here.':'Upload an EPUB, TXT, or JSON file to start translating.'));
    if(query)box.append(button('Clear search',()=>{$('search').value='';render();$('search').focus();}));
    else if(archived)box.append(button('Back to my library',()=>setCollection('active')));
    else {box.append(button('Start translating',()=>$('new-project').click()),el('small','','EPUB / TXT / JSON / BACKUP ZIP'));}
    $('projects').append(box);
  }
  view.forEach(p => {
    const card = el('article','project-card');
    const details = progress(p.snapshot);
    const role=p.owner===user?.id?'owner':p.collaborators?.find(member=>member.user_id===user?.id)?.role;
    const projectLocation = p.owner === 'guest' ? 'ON THIS DEVICE' : p.owner === user?.id ? 'CLOUD' : `SHARED WITH YOU / ${String(role || 'viewer').toUpperCase()}`;
    card.append(el('p',p.owner === user?.id ? 'stamp' : 'stamp shared-stamp',`${p.fileName.split('.').pop().toUpperCase()} / ${projectLocation}`),el('h3','',p.title));
    card.append(el('p','muted',p.snapshot ? `${details.done} of ${details.total} chapters complete` : 'Open to continue your translation'));
    if (p.snapshot) { const bar = document.createElement('progress'); bar.max=100; bar.value=details.percent; bar.setAttribute('aria-label',`${details.percent}% translated`); card.append(bar); }
    card.append(el('p','stamp',p.dirty?'Saved on device / cloud sync pending':`Saved ${new Date(p.updatedAt).toLocaleDateString()}`));
    const actions = el('div','card-actions');
    const open = button('Open project',() => openProject(p.id)); open.className='primary';
    const original = button('Read original',() => openReader(p.id, 'original')); original.hidden=!p.snapshot?.novel?.chapters?.length;
    const completionKnown = details.total > 0;
    const exportChapters = p.snapshot?.novel?.chapters?.filter(chapter => !p.snapshot.exportExcluded?.includes(chapter.id)) || [];
    const complete = exportChapters.length > 0 && exportChapters.every(chapter => !p.snapshot.unfinished?.[chapter.id] && p.snapshot.translations?.[chapter.id]?.trim() && !p.snapshot.translations[chapter.id].endsWith('…PARTIAL'));
    const translated = button('Read translation',() => openReader(p.id, 'translated'));
    translated.hidden=!p.snapshot?.novel?.chapters?.length; translated.disabled=completionKnown&&!complete;
    if (!complete) translated.title=completionKnown ? 'Finish every selected chapter to unlock this edition.' : 'Check whether the cloud project has a complete translated edition.';
    actions.append(open,original,translated,button('Export project',() => downloadProject(p)));
    if(user&&p.owner!=='guest'&&['owner','editor'].includes(role))actions.append(button('Public reader link',()=>showReaderLinkDialog({project:p,remote,upgrade:()=>showUpgrade({feature:'Public reader links',required:'Teams'})})));
    if (p.owner === owner()) {
      if (user) actions.append(button('Share',() => showShare(p)));
      actions.append(button('Rename',() => showManage('rename',p)),button(p.archived?'Restore':'Archive',() => showManage('archive',p)),button('Delete',() => showManage('delete',p)));
    }
    card.append(actions); $('projects').append(card);
    if($('projects').classList.contains('gallery-view')){
      const caption=el('div','gallery-caption'),heading=el('div','gallery-heading'),extra=el('div','gallery-extra');
      const title=card.querySelector('h3');heading.append(title);
      const extraInner=el('div','gallery-extra-inner');extraInner.append(...card.childNodes);extra.append(extraInner);caption.append(heading,extra);card.append(caption);
    }
    card.setAttribute('aria-label',`${p.title}. Press Enter to open project.`);
    bindProjectSurface(card,()=>openProject(p.id),{gallery:$('projects').classList.contains('gallery-view')});
    coverGallery.attach(card,p);
  });
}
function renderInvitationInbox() {
  $('resume-strip').hidden=true; $('count').textContent=String(invitations.length); $('projects').replaceChildren();
  if (!invitations.length) {
    const box=el('div','empty'),mark=el('span','empty-mark','00');mark.setAttribute('aria-hidden','true');
    box.append(mark,el('h3','','No pending invitations.'),el('p','','Project invitations sent to your account will appear here.'),button('Back to my library',()=>setCollection('active')));
    $('projects').append(box); return;
  }
  invitations.forEach(invitation=>{
    const card=el('article','project-card invitation-card');
    card.append(el('p','stamp','PROJECT INVITATION'),el('h3','',invitation.project_title),el('p','muted',`${invitation.inviter_name} invited you as an ${invitation.role}.`),el('p','stamp',`Sent ${new Date(invitation.created_at).toLocaleDateString()}`));
    const actions=el('div','card-actions');
    const accept=button('Accept',async()=>{
      accept.disabled=true; decline.disabled=true; status('Accepting invitation…');
      try { await remote.respondToInvitation(invitation.id,true); libraryView='projects'; await refresh(); status('Project added to your library.'); }
      catch(error){status(errorMessage(error));accept.disabled=false;decline.disabled=false;}
    }); accept.className='primary';
    const decline=button('Decline',async()=>{
      accept.disabled=true; decline.disabled=true;
      try { await remote.respondToInvitation(invitation.id,false); await refresh(); status('Invitation declined.'); }
      catch(error){status(errorMessage(error));accept.disabled=false;decline.disabled=false;}
    });
    actions.append(accept,decline); card.append(actions); $('projects').append(card);
  });
}
$('filter').onchange = render; $('search').oninput = render; $('refresh').onclick = refresh;
document.addEventListener('pointerdown',event=>{
  for(const card of document.querySelectorAll('.project-card.is-expanded')){
    if(!card.contains(event.target)){card.classList.remove('is-expanded');card.setAttribute('aria-expanded','false');}
  }
});
function setCollection(value){libraryView='projects';$('filter').value=value;$('search').value='';render();}
$('nav-active').onclick=()=>setCollection('active');
$('nav-archived').onclick=()=>setCollection('archived');
$('nav-inbox').onclick=()=>{libraryView='inbox';$('search').value='';render();};
function setLayout(value,refreshView=true){
  $('projects').classList.toggle('list-view',value==='list');
  $('projects').classList.toggle('gallery-view',value==='gallery');
  ['grid','list','gallery'].forEach(mode=>$('view-'+mode).setAttribute('aria-pressed',String(value===mode)));
  localStorage.setItem('dusk-library-layout',value);
  if(refreshView)render();
}
$('view-grid').onclick=()=>setLayout('grid');$('view-list').onclick=()=>setLayout('list');
const galleryButton=document.createElement('button');galleryButton.id='view-gallery';galleryButton.textContent='Gallery';galleryButton.setAttribute('aria-label','Gallery view');galleryButton.onclick=()=>setLayout('gallery');document.querySelector('.view-switch').append(galleryButton);
const coverGallery=createCoverGallery(async p=>(await local.get(owner(),p.id))?.file||(p.owner!=='guest'?(await remote.open(p.id)).file:null));
setLayout(['list','gallery','grid'].includes(localStorage.getItem('dusk-library-layout'))?localStorage.getItem('dusk-library-layout'):'gallery',false);
document.addEventListener('keydown',event=>{
  if(event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!$('library').hidden&&libraryView!=='reading'&&!document.querySelector('dialog[open]')&&!event.target.closest('input,textarea,select,[contenteditable]')){
    event.preventDefault();$('search').focus();
  }
});
let importingProject = false;
let languageSelectionTouched=false;
function renderSourceLanguages(){
  $('new-source-language').replaceChildren(...Object.keys(TRANSLATION_TARGETS).map(code=>{const option=document.createElement('option');option.value=code;option.textContent=languageName(code);return option;}));
}
function renderTargetLanguages(preferred){
  const source=$('new-source-language').value,targets=TRANSLATION_TARGETS[source]||TRANSLATION_TARGETS.ja;
  const selected=targets.includes(preferred)?preferred:targets[0];
  $('new-target-language').replaceChildren(...targets.map(code=>{const option=document.createElement('option');option.value=code;option.textContent=languageName(code);return option;}));
  $('new-target-language').value=selected;
}
$('new-source-language').onchange=()=>{languageSelectionTouched=true;renderTargetLanguages($('new-target-language').value);};
$('new-target-language').onchange=()=>{languageSelectionTouched=true;};
renderSourceLanguages();
function showProjectDialog(importing = false) {
  importingProject = importing;
  $('project-form').reset(); $('new-error').textContent='';
  const preferred=readLanguagePreference(user);
  languageSelectionTouched=false;$('new-source-language').value=preferred.sourceLanguage;renderTargetLanguages(preferred.targetLanguage);$('new-languages').hidden=importing;
  $('new-language-help').textContent='The language pair cannot be changed after translation begins.';
  $('project-dialog-eyebrow').textContent = importing ? 'RESTORE A PROJECT' : 'A NEW CHAPTER';
  $('project-dialog-title').textContent = importing ? 'Import a project' : 'Start a project';
  $('new-title-label').hidden = importing;
  $('new-mode').hidden = importing;
  $('new-storage-label').hidden=!user;
  $('new-title').required = !importing;
  $('new-file-label').firstChild.textContent = importing ? 'DuskTranslate project ZIP' : 'Original book or project backup';
  $('new-file').accept = importing ? '.zip,application/zip' : '.epub,.json,.txt,.zip';
  $('new-file-help').innerHTML = importing
    ? 'Choose a project ZIP exported by DuskTranslate. It restores the original book, translations, glossary, and reading position.'
    : 'EPUB, source JSON, TXT, or backup ZIP · up to 50 MB.<br>Your original file is kept for future exports.';
  $('create-submit').textContent = importing ? 'Import project' : 'Create project';
  $('project-dialog').showModal();
  updateProjectMode();
}
function updateProjectMode(){
  const empty=!importingProject&&document.querySelector('input[name="project-mode"]:checked')?.value==='empty';
  $('new-file-label').hidden=empty;
  $('new-file').required=!empty;
  $('new-file-label').firstChild.textContent = importingProject ? 'DuskTranslate project ZIP' : 'Original book or project backup';
}
document.querySelectorAll('input[name="project-mode"]').forEach(input=>input.onchange=updateProjectMode);
$('new-project').onclick = () => showProjectDialog();
$('import-project').onclick = () => showProjectDialog(true);
$('welcome-signin').onclick=()=>showAuth('signin');$('welcome-signup').onclick=()=>showAuth('signup');
$('welcome-guest').onclick=()=>{guestMode=true;sessionStorage.setItem('dusk-guest','true');refresh();};
$('new-file').onchange = async () => {
  const file=$('new-file').files[0];if (!$('new-title').value) $('new-title').value = (file?.name || '').replace(/\.[^.]+$/,'').slice(0,120);
  if(!file||importingProject||languageSelectionTouched)return;
  try{
    const detected=await detectEpubLanguage(file);
    if(!languageSelectionTouched&&Object.hasOwn(TRANSLATION_TARGETS,detected)){
      const target=$('new-target-language').value;$('new-source-language').value=detected;renderTargetLanguages(target);
      $('new-language-help').textContent=`Source suggested from the EPUB: ${languageName(detected)}. The pair cannot be changed after translation begins.`;
    }
  }catch{/* Source parsing reports actionable errors during project creation. */}
};

let chapterDrafts=[];
const chapterCount=text=>Array.from(text).length;
function renderChapterManager(){
  const list=$('chapter-manager-list');list.replaceChildren();
  chapterDrafts.forEach((chapter,index)=>{
    const row=el('section','chapter-manager-row');row.dataset.id=chapter.id;
    const order=el('div','chapter-manager-order'),up=button('↑',()=>moveChapter(index,-1)),down=button('↓',()=>moveChapter(index,1));up.title='Move chapter up';down.title='Move chapter down';up.disabled=index===0;down.disabled=index===chapterDrafts.length-1;order.append(up,down);
    const fields=el('div','chapter-manager-fields'),title=document.createElement('input'),textArea=document.createElement('textarea'),meta=el('span','chapter-manager-meta');
    title.value=chapter.title;title.maxLength=100;title.required=true;title.placeholder=`Chapter ${index+1}`;title.setAttribute('aria-label',`Chapter ${index+1} title`);
    textArea.value=chapter.text;textArea.required=true;textArea.maxLength=2000000;textArea.placeholder='Paste the source chapter here';textArea.setAttribute('aria-label',`Source text for chapter ${index+1}`);
    const update=()=>{chapter.title=title.value;chapter.text=textArea.value;meta.textContent=`${chapterCount(chapter.text).toLocaleString()} source characters`;};title.oninput=update;textArea.oninput=update;update();fields.append(title,textArea,meta);
    const remove=button('Delete',()=>removeChapter(index));remove.className='chapter-manager-remove';row.append(order,fields,remove);list.append(row);
  });
  if(!chapterDrafts.length)list.append(el('p','empty','No source chapters yet. Add one by pasting text or import one or more TXT files.'));
}
function moveChapter(index,delta){const target=index+delta;if(target<0||target>=chapterDrafts.length)return;[chapterDrafts[index],chapterDrafts[target]]=[chapterDrafts[target],chapterDrafts[index]];renderChapterManager();}
function removeChapter(index){const chapter=chapterDrafts[index],translated=active?.snapshot?.translations?.[chapter.id]?.trim();if(translated&&!confirm(`Delete “${chapter.title}” and its saved translation? This cannot be undone after saving.`))return;chapterDrafts.splice(index,1);renderChapterManager();}
function addChapter(title='',text=''){chapterDrafts.push({id:crypto.randomUUID(),title:title.slice(0,100)||`Chapter ${chapterDrafts.length+1}`,text});renderChapterManager();requestAnimationFrame(()=>$('chapter-manager-list').lastElementChild?.querySelector(text?'input':'textarea')?.focus());}
function showChapterManager(){
  if(!active||active.accessRole==='viewer')return;
  chapterDrafts=(active.snapshot?.novel?.chapters||[]).map(chapter=>({...chapter}));$('chapters-error').textContent='';renderChapterManager();$('chapters-dialog').showModal();
}
$('chapter-add').onclick=()=>addChapter();
$('chapter-import').onclick=()=>{$('chapter-files').value='';$('chapter-files').click();};
$('chapter-files').onchange=async()=>{for(const file of [...$('chapter-files').files].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))){if(file.size>10*1024*1024){$('chapters-error').textContent=`${file.name} exceeds the 10 MB chapter limit.`;continue;}const text=await file.text();if(text.trim())addChapter(file.name.replace(/\.[^.]+$/,'').slice(0,100),text);} };
$('chapters-form').onsubmit=event=>{
  event.preventDefault();$('chapters-error').textContent='';
  try{
    if(!active||active.accessRole==='viewer')throw new Error('This project is read-only.');
    for(const chapter of chapterDrafts){chapter.title=chapter.title.trim();if(!chapter.title)throw new Error('Every chapter needs a title.');if(!chapter.text.trim())throw new Error(`“${chapter.title}” has no source text.`);chapter.jp_char_count=chapterCount(chapter.text);}
    const previous=new Map(active.snapshot.novel.chapters.map(chapter=>[chapter.id,chapter])),ids=new Set(chapterDrafts.map(chapter=>chapter.id));
    const translations=Object.fromEntries(Object.entries(active.snapshot.translations||{}).filter(([id])=>ids.has(id))),needsReview=Object.fromEntries(Object.entries(active.snapshot.needsReview||{}).filter(([id])=>ids.has(id)));
    for(const chapter of chapterDrafts){if(previous.has(chapter.id)&&previous.get(chapter.id).text!==chapter.text&&translations[chapter.id]?.trim())needsReview[chapter.id]=true;projectCollaboration?.editSource?.(chapter.id,chapter.text);}
    active.snapshot=cleanSnapshot({...active.snapshot,novel:{...active.snapshot.novel,projectType:'web-novel',chapters:chapterDrafts},translations,needsReview,exportExcluded:(active.snapshot.exportExcluded||[]).filter(id=>ids.has(id)),partialResumes:Object.fromEntries(Object.entries(active.snapshot.partialResumes||{}).filter(([id])=>ids.has(id)))});
    generation++;active.dirty=true;$('editor').contentWindow?.postMessage({type:'host:chapters',projectId:active.id,...active.snapshot},location.origin);if(!saveTimer)saveTimer=setTimeout(async()=>{saveTimer=null;await draftQueue;await flush();},1200);$('chapters-dialog').close();announceSave('Saving chapter changes…');
  }catch(error){$('chapters-error').textContent=errorMessage(error);}
};
$('project-form').onsubmit = async e => {
  e.preventDefault(); if (working) return;
  working=true; $('create-submit').disabled=true; $('new-error').textContent='';
  try {
    const emptyProject=!importingProject&&document.querySelector('input[name="project-mode"]:checked')?.value==='empty';
    let file = $('new-file').files[0];
    if(!emptyProject)validateFile(file);
    if (importingProject && !/\.zip$/i.test(file.name)) throw new Error('Choose a DuskTranslate project ZIP.');
    const chosenLanguages=normalizeLanguagePair($('new-source-language').value,$('new-target-language').value);
    let snapshot = emptyProject ? cleanSnapshot({novel:emptyWebNovel(),translations:{},...chosenLanguages}) : null, importedTitle = '', importedStorage='', importedDocument=null, importedImages=[];
    if (!emptyProject && /\.zip$/i.test(file.name)) {
      const {default:JSZip} = await import('jszip');
      const archive = await JSZip.loadAsync(file);
      if (Object.values(archive.files).reduce((n,f)=>n+(f._data?.uncompressedSize||0),0)>500*1024*1024) throw new Error('Expanded backup exceeds 500 MB.');
      if (!archive.file('project.json')) throw new Error('This ZIP is not a DuskTranslate project backup.');
      const record = JSON.parse(await archive.file('project.json').async('string'));
      if (typeof record.fileName!=='string' || !/\.(epub|json|txt)$/i.test(record.fileName) || !archive.file(record.fileName.replace(/[\\/]/g,'_'))) throw new Error('Backup original book is missing or invalid.');
      snapshot=cleanSnapshot(record.snapshot);
      importedStorage=record.storage==='local'?'local':'';
      if(typeof record.localDocument==='string')importedDocument=Uint8Array.from(atob(record.localDocument),character=>character.charCodeAt(0));
      for(const image of Array.isArray(record.localImages)?record.localImages:[]){const entry=archive.file(image.file);if(entry)importedImages.push({...image,blob:new Blob([await entry.async('arraybuffer')],{type:image.mime})});}
      importedTitle=typeof record.title === 'string' ? record.title.trim().slice(0,120) : '';
      file=new File([await archive.file(record.fileName.replace(/[\\/]/g,'_')).async('arraybuffer')],record.fileName);
      validateFile(file);
    }
    if(!emptyProject&&!importingProject&&!snapshot){
      const novel=await parseSourceFile(file);
      snapshot=cleanSnapshot({novel,translations:{},...chosenLanguages});
    }
    const title = (importingProject ? importedTitle : $('new-title').value.trim()) || $('new-title').value.trim();
    if (!title) throw new Error(importingProject ? 'This backup does not include a usable project title.' : 'Enter a project title.');
    if(emptyProject)file=new File([JSON.stringify(snapshot.novel)],'web-novel.json',{type:'application/json'});
    const localOnly=!user||$('new-local').checked||importedStorage==='local';
    let p = { id:crypto.randomUUID(), owner:owner(), storage:localOnly?'local':'cloud', title, file, fileName:file.name, snapshot, localDocument:importedDocument, archived:false, revision:1, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString(), dirty:false };
    if (user&&!localOnly) p = await remote.create(p);
    for(const image of importedImages)await local.putImage(p.id,image.epubPath,image.blob,{bytes:image.bytes,mime:image.mime,width:image.width,height:image.height});
    await local.put(p); $('project-dialog').close(); await refresh(); await openProject(p.id);
  } catch(err) { $('new-error').textContent = errorMessage(err); }
  finally { working=false; $('create-submit').disabled=false; }
};
async function acquire(id) {
  if (!navigator.locks) throw new Error('This browser cannot safely lock projects. Please use a recent Firefox, Chrome, or Safari.');
  await lockReleaseTask;
  if(releaseLock)throw new Error('Finish closing the current project before opening another one.');
  await new Promise((resolve,reject) => {
    lockRequest=navigator.locks.request(`dusk-project-${owner()}-${id}`, { ifAvailable:true }, async lock => {
      if (!lock) { reject(new Error('This project is already open in another tab. Close it there first.')); return; }
      await new Promise(release => { releaseLock=release; resolve(); });
    });
    lockRequest.catch(reject);
  });
}
async function releaseProjectLock(){
  const release=releaseLock,request=lockRequest;releaseLock=null;lockRequest=null;release?.();
  if(!release&&!request){await lockReleaseTask;return;}
  const task=(async()=>{try{await request;}catch{/* Acquisition errors are reported by the caller. */}})();
  lockReleaseTask=task;
  await task;
}
async function loadProject(id) {
  const cached = await local.get(owner(), id);
  if (!user||cached?.storage==='local') return cached;
  if (cached?.dirty) return cached;
  try {
    return { ...(await remote.open(id)), cacheOwner:owner() };
  } catch (error) {
    if (!navigator.onLine && cached?.snapshot && cached?.file) return cached;
    throw error;
  }
}
async function openProject(id, updateRoute = true) {
  if (active || readerOpen || closing || opening) return;
  opening = true;
  setLoading(true, 'Opening project…');
  try {
    await acquire(id); status('Opening your book…');
    active = await loadProject(id);
    if (!active) throw new Error('Project not found. Refresh your library.');
    active.accessRole = active.owner === owner() ? 'owner' : active.collaborators?.find(member => member.user_id === user?.id)?.role || 'viewer';
    const rights=await currentEntitlements(active);
    if(rights.editable===false)active.accessRole='viewer';
    generation = active.dirty ? 1 : 0; persisted=0; saveError=''; streaming=false; editorReady=false;
    $('library').hidden=true; $('workspace').hidden=false; document.body.classList.add('workspace-open');
    $('project-title').textContent=active.title; announceSave('Opening…');
    // A hard reload can miss the editor's ready message; load is a reliable second handshake.
    $('editor').onload = () => setTimeout(openActiveEditorProject, 0);
    $('editor').src='/editor/index.html'; status('');
    if (updateRoute) navigate(projectRoute('/editor', id));
  } catch(e) { status(errorMessage(e)); active=null; await releaseProjectLock(); }
  finally { opening=false; setLoading(false); }
}
function readerFontSize() {
  const preference = localStorage.getItem(READER_FONT_KEY);
  if (!preference?.trim()) return READER_FONT_DEFAULT;
  const stored = Number(preference);
  return Number.isFinite(stored) ? Math.min(READER_FONT_MAX, Math.max(READER_FONT_MIN, stored)) : READER_FONT_DEFAULT;
}
let readingEdition = 'original', renderedReadingChapter = null, readingListRequest = 0;
let sharedReadingSnapshot = null;
let sharedFollowState = null;
const shelfArtwork = new Map();
function resetShelfArtwork() {
  for (const item of shelfArtwork.values()) for (const url of item.urls) URL.revokeObjectURL(url);
  shelfArtwork.clear();
}
function shelfEpub(key) {
  if (shelfArtwork.has(key)) return shelfArtwork.get(key);
  const [type,id] = key.split(':');
  const item = {urls:[],file:(async () => {
    const project = type === 'share' ? await remote.openPublicReader(id) : await loadProject(id);
    return project && isEpub(project) ? project.file : null;
  })()};
  shelfArtwork.set(key,item);
  return item;
}
const shelfCovers = createCoverGallery(({key}) => shelfEpub(key).file);
async function showInteriorArt(key, details) {
  const item = shelfEpub(key);
  try {
    const file = await item.file;
    if (!file || !details.isConnected || shelfArtwork.get(key)!==item) return;
    const cover = await readEpubCoverAsset(file).catch(() => null);
    const book = await readEpub(file);
    const images = book.chapters.flatMap(chapter=>chapter.blocks || []).filter(block=>block.type==='image');
    const urls = [...new Set(images.map(block=>block.src))];
    if (!details.isConnected || shelfArtwork.get(key)!==item) {
      urls.forEach(url=>URL.revokeObjectURL(url));
      return;
    }
    const interiorUrls = [...new Set(images.filter(image=>image.path!==cover?.path).map(image=>image.src))];
    item.urls.push(...interiorUrls.slice(0,2));
    urls.filter(url=>!item.urls.includes(url)).forEach(url=>URL.revokeObjectURL(url));
    if (!item.urls.length) return;
    const art = el('div','reading-interior-art');
    art.setAttribute('aria-hidden','true');
    for (const url of item.urls) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = url;
      art.append(img);
    }
    details.prepend(art);
  } catch { /* Keep the paper texture if no interior artwork can be read. */ }
}
$('nav-reading').onclick = () => {
  libraryView = 'reading';
  render();
  $('reading-shelf-title').focus();
  void showReadingList(false);
};
$('reading-shelf-refresh').onclick = () => showReadingList(false);
$('reader-save-menu').onclick = () => showReadingList(true);

function readingPoint() {
  const chapter = readerBook?.chapters[readerChapter];
  if (!user || !chapter || chapter !== renderedReadingChapter) return null;
  const book_key = sharedReaderToken ? `share:${sharedReaderToken}`
    : isCloud(readerProject) ? `project:${readerProject.id}:${readingEdition}` : null;
  if (!book_key) return null;
  const page = $('reader-page');
  const range = page.scrollHeight - page.clientHeight;
  return { book_key, title: String(readerBook.title || 'Untitled').slice(0, 300),
    chapter_id: chapter.id, position: range > 0 ? Math.min(1, Math.max(0, page.scrollTop / range)) : 0 };
}
function updateReadingControls() {
  $('nav-reading').hidden = !user;
  const point = readingPoint();
  $('reader-save-menu').hidden = !point || Boolean(sharedReaderToken);
  $('reader-open-file').hidden = Boolean(sharedReaderToken);
  $('reader-bookmark').hidden = !point;
  $('reader-follow').hidden = !point || !sharedReaderToken;
  if (point && sharedReaderToken) void loadSharedFollowState(point);
}
async function loadSharedFollowState(point) {
  const account = user.id, key = point.book_key, control = $('reader-follow');
  if (sharedFollowState?.account === account && sharedFollowState.key === key) return;
  const state = sharedFollowState = {account,key,following:false};
  control.disabled = true;
  control.textContent = 'Checking follow status…';
  try {
    const {data,error} = await cloud.from('reading_list').select('kind')
      .eq('user_id',account).eq('book_key',key).eq('kind','follow');
    if (error) throw error;
    state.following = Boolean(data.length);
  } catch (error) {
    if (sharedFollowState === state) $('reader-status').textContent = errorMessage(error);
  } finally {
    if (sharedFollowState === state) {
      control.textContent = state.following ? 'Followed' : 'Follow novel';
      control.disabled = false;
    }
  }
}
$('reader-follow').onclick = async () => {
  const point = readingPoint(), state = sharedFollowState;
  if (!point || !state || state.account !== user?.id || state.key !== point.book_key) return;
  const {account,key} = state;
  if (state.following && !window.confirm(`Unfollow ${point.title}?`)) return;
  const control = $('reader-follow');
  control.disabled = true;
  try {
    const {error} = await (state.following
      ? cloud.from('reading_list').delete().eq('user_id',account).eq('book_key',key).eq('kind','follow')
      : cloud.from('reading_list').upsert({
      ...point, kind:'follow', user_id:account, seen_chapters:availableTranslationIds(sharedReadingSnapshot)
    }, {onConflict:'user_id,kind,book_key', ignoreDuplicates:true}));
    if (error) throw error;
    if (sharedFollowState === state && user?.id===account) {
      state.following = !state.following;
      control.textContent = state.following ? 'Followed' : 'Follow novel';
      $('reader-status').textContent = state.following ? 'Added to your Reading List.' : 'Novel unfollowed.';
    }
  } catch (error) {
    if (sharedFollowState === state && user?.id===account) $('reader-status').textContent = errorMessage(error);
  } finally { if (sharedFollowState === state) control.disabled = false; }
};
$('reader-bookmark').onclick = async () => {
  const point = readingPoint(), account = user?.id;
  if (!point || !account || !cloud) return;
  const control = $('reader-bookmark');
  control.disabled = true;
  const current = () => user?.id === account && readingPoint()?.book_key === point.book_key;
  try {
    const {error} = await cloud.from('reading_list').upsert({
      ...point, user_id:account, kind:'bookmark', updated_at:new Date().toISOString()
    }, {onConflict:'user_id,kind,book_key'});
    if (error) throw error;
    if (current()) $('reader-status').textContent = 'Bookmark saved.';
  } catch (error) {
    if (current()) $('reader-status').textContent = errorMessage(error);
  } finally { control.disabled = false; }
};
async function followedChapterIds(bookKey) {
  const [type, id] = bookKey.split(':');
  if (type === 'share') return availableTranslationIds((await remote.publicReaderMetadata(id)).snapshot);
  if (type !== 'project' || !id) throw new Error('Unknown reading list entry.');
  const {data,error} = await cloud.from('projects').select('snapshot').eq('id',id).single();
  if (error) throw error;
  return availableTranslationIds(data.snapshot);
}
async function showReadingList(fromReader) {
  const account = user?.id;
  if (!account || !cloud) return;
  const point = fromReader ? readingPoint() : null;
  const dialog = $('reading-list-dialog'), list = $(fromReader ? 'reading-list-items' : 'reading-shelf-items');
  const actions = $('reading-list-actions'), notice = $(fromReader ? 'reading-list-status' : 'reading-shelf-status');
  const request = ++readingListRequest;
  const current = () => (fromReader ? dialog.open : libraryView === 'reading') && user?.id === account && readingListRequest === request;
  list.replaceChildren();
  if (fromReader) actions.replaceChildren();
  else { shelfCovers.reset(); resetShelfArtwork(); }
  notice.textContent = 'Loading your reading list…';
  if (fromReader && !dialog.open) dialog.showModal();
  const mutate = action => async event => {
    if (!current()) return;
    const control = event.currentTarget;
    control.disabled = true;
    try {
      const {error} = await action();
      if (error) throw error;
      if (current()) await showReadingList(fromReader);
    } catch (error) {
      if (current()) notice.textContent = errorMessage(error);
    } finally { control.disabled = false; }
  };
  const remove = row => cloud.from('reading_list').delete().eq('user_id', account)
    .eq('book_key', row.book_key).eq('kind', row.kind);
  const save = async kind => {
    const seen_chapters = kind === 'follow' ? await followedChapterIds(point.book_key) : [];
    if (!current()) return {};
    return cloud.from('reading_list').upsert({
      ...point, kind, seen_chapters, user_id: account, updated_at: new Date().toISOString()
    }, {onConflict:'user_id,kind,book_key'});
  };
  try {
    const {data, error} = await cloud.from('reading_list').select('kind,book_key,title,chapter_id,position,seen_chapters')
      .eq('user_id', account).order('updated_at', {ascending:false});
    if (!current()) return;
    if (error) throw error;
    notice.textContent = data.length ? '' : 'Nothing saved yet. Follow a novel or bookmark a chapter from the reader.';
    if (point) {
      const following = data.find(row => row.kind === 'follow' && row.book_key === point.book_key);
      actions.append(button('Bookmark this spot', mutate(() => save('bookmark'))),
        following ? button('Unfollow novel', mutate(() => remove(following))) :
          button('Follow novel', mutate(() => save('follow'))));
    }
    const cards = new Map();
    for (const row of data) {
      let item;
      if (fromReader) {
        item = el('li', '', `${row.title} · ${row.kind === 'follow' ? 'Following' : 'Bookmark'}`);
        list.append(item);
      } else {
        if (!cards.has(row.book_key)) {
          const card = el('li', 'reading-book');
          const volume = el('div', 'reading-volume');
          const details = el('div', 'reading-book-details');
          details.id = `reading-volume-${cards.size}`;
          let artRequested = false;
          const loadArt = () => {
            if (artRequested) return;
            artRequested = true;
            void showInteriorArt(row.book_key,details);
          };
          const toggle = button(row.title, () => {
            const open = card.classList.toggle('is-open');
            toggle.setAttribute('aria-expanded', String(open));
            if (open) loadArt();
          });
          card.addEventListener('pointerenter',loadArt,{once:true});
          toggle.className = 'reading-book-toggle';
          toggle.setAttribute('aria-expanded','false');
          toggle.setAttribute('aria-controls',details.id);
          volume.append(details);
          card.append(toggle, volume);
          list.append(card);
          const leaf = el('div','reading-book-leaf');
          const reverse = el('div','reading-book-cover reading-book-cover-back');
          reverse.append(el('span','',row.title));
          leaf.setAttribute('aria-hidden','true');
          volume.prepend(leaf);
          shelfCovers.attach(leaf, {title:row.title, key:row.book_key, fileName:'cover.epub'},
            {className:'reading-book-cover', decorative:true,onCover:image=>reverse.replaceChildren(image.cloneNode())});
          leaf.append(reverse);
          cards.set(row.book_key, details);
        }
        item = el('div', 'reading-book-entry');
        cards.get(row.book_key).append(item);
      }
      const resume = button(row.kind === 'follow' ? 'Continue reading' : 'Go to bookmark', async () => {
        if (!current()) return;
        const [type, id, edition] = row.book_key.split(':');
        if (!id || !['share','project'].includes(type)) return;
        if (fromReader) dialog.close();
        if (readingPoint()?.book_key !== row.book_key) {
          if (readerOpen) leaveReader();
          if (type === 'share') {
            navigate(`/reader?${new URLSearchParams({share:id})}`);
            await openSharedReader(id);
          } else await openReader(id, edition === 'translated' ? 'translated' : 'original');
        }
        if (user?.id !== account || readingPoint()?.book_key !== row.book_key) return;
        const index = readerBook.chapters.findIndex(chapter => chapter.id === row.chapter_id);
        if (index < 0) { $('reader-status').textContent = 'The saved chapter is no longer available.'; return; }
        readerChapter = index;
        if (await renderReader() !== 'rendered' || user?.id !== account) return;
        const page = $('reader-page');
        page.scrollTop = row.position * (page.scrollHeight - page.clientHeight);
        page.focus({preventScroll:true});
      });
      item.append(' ', resume, ' ', button(fromReader ? 'Remove' : row.kind === 'follow' ? 'Unfollow' : 'Remove bookmark', mutate(() => remove(row))));
      if (row.kind === 'follow') {
        void followedChapterIds(row.book_key).then(available => {
          if (!current()) return;
          const count = newTranslationIds(available, row.seen_chapters).length;
          if (!count) return;
          const update = el('p', '', `${count} new translated ${count === 1 ? 'chapter' : 'chapters'}. `);
          update.setAttribute('role', 'status');
          update.append(button('Mark as seen', mutate(() => cloud.from('reading_list')
            .update({seen_chapters:[...new Set([...row.seen_chapters,...available])]})
            .eq('user_id',account).eq('kind','follow').eq('book_key',row.book_key))));
          if (fromReader) item.append(update);
          else item.parentElement.prepend(update);
        }).catch(() => {
          if (current()) item.append(el('p', '', 'Could not check for chapter updates.'));
        });
      }
    }
  } catch (error) { if (current()) notice.textContent = errorMessage(error); }
}
function setReaderFontSize(value) {
  const size = Math.min(READER_FONT_MAX, Math.max(READER_FONT_MIN, value));
  localStorage.setItem(READER_FONT_KEY, String(size));
  $('reader-page').style.setProperty('--reader-font-size', `${size}px`);
  $('reader-page').style.setProperty('--reader-image-max', `${Math.round(900 * size / READER_FONT_DEFAULT)}px`);
  $('reader-font-value').textContent = `${size} px`;
}
async function renderReader() {
  // Callers may update controls only after a current, authorised render.
  if (!readerBook) return 'stale';
  const renderGeneration=++readerRenderGeneration;
  const book=readerBook,token=sharedReaderToken,chapter=book.chapters[readerChapter];
  renderedReadingChapter = null;
  updateReadingControls();
  const isCurrent=()=>renderGeneration===readerRenderGeneration&&readerBook===book&&sharedReaderToken===token;
  // Invalidate the previous chapter's comment requests before awaiting access to the next one.
  publicComments.close();
  if(sharedReaderToken){
    // Confirm access before showing cached text. Revoking a share link must also block chapter navigation.
    $('reader-content').replaceChildren();
    $('reader-status').textContent='Checking reader access...';
    try{await remote.readerComments(token,chapter.id);}
    catch(error){
      if(!isCurrent())return 'stale';
      $('reader-chapter-title').textContent='Reader access could not be confirmed';
      $('reader-status').textContent=errorMessage(error);return 'failed';
    }
    if(!isCurrent())return 'stale';
  }
  $('reader-title').textContent = readerBook.title;
  $('reader-title').title = readerBook.title;
  $('reader-chapter-count').textContent = `Section ${String(readerChapter).padStart(2, '0')} of ${readerBook.chapters.length}`;
  $('reader-chapter-title').textContent = chapter.title;
  const blocks = chapter.blocks || chapter.paragraphs.map(text => ({ type:'text', text }));
  $('reader-content').replaceChildren(...blocks.map(block => {
    if (block.type === 'image') {
      const figure = el('figure', 'reader-image'), image = document.createElement('img');
      image.src = block.src; image.alt = block.alt || ''; image.loading = 'lazy'; image.decoding = 'async'; figure.append(image);
      if (block.alt) figure.append(el('figcaption', '', block.alt));
      return figure;
    }
    return renderRubyParagraph(block);
  }));
  const contents = $('reader-chapters');
  const contentsScroll = contents.scrollLeft;
  contents.replaceChildren(...readerBook.chapters.map((item, index) => {
    const chapterButton = button('', async () => {
      readerChapter = index;
      if(await renderReader()!=='rendered')return;
      $('reader-page').scrollTo({ top: 0 });
      $('reader-page').focus({ preventScroll: true });
    });
    const number = el('span', 'reader-chapter-number', String(index).padStart(2, '0'));
    chapterButton.append(number, el('span', 'reader-chapter-label', item.title));
    chapterButton.setAttribute('aria-current', index === readerChapter ? 'page' : 'false');
    chapterButton.setAttribute('aria-label', `Read section ${index}: ${item.title}`);
    chapterButton.title = item.title;
    return chapterButton;
  }));
  contents.scrollLeft = contentsScroll;
  setReaderFontSize(readerFontSize());
  if(token){
    const result=await publicComments.open(token,chapter.id);
    if(!isCurrent())return 'stale';
    if(result!=='rendered')return result;
  }
  $('reader-status').textContent='Ready to read';
  renderedReadingChapter = chapter;
  updateReadingControls();
  return 'rendered';
}
function prepareReader(title, edition, preserveReturn = false) {
  renderedReadingChapter = null;
  sharedFollowState = null;
  readingEdition = edition === 'TRANSLATED EDITION' ? 'translated' : 'original';
  $('reader-save-menu').hidden = true;
  $('reader-follow').hidden = true;
  $('reader-bookmark').hidden = true;
  $('reader-open-file').hidden = Boolean(sharedReaderToken);
  $('reader-follow').textContent = 'Follow novel';
  readerRenderGeneration++;publicComments.close();
  if (!preserveReturn) readerReturn = $('welcome').hidden ? 'library' : 'welcome';
  readerOpen = true; readerBook = null; readerChapter = 0;
  $('welcome').hidden = true; $('library').hidden = true; $('reader').hidden = false;
  document.body.classList.add('reader-open');
  $('reader-title').textContent = title;
  $('reader-title').title = title;
  $('reader-edition').textContent = edition;
  $('reader-chapter-count').textContent = '';
  $('reader-chapter-title').textContent = 'Opening EPUB...';
  $('reader-status').textContent = 'Reading book structure';
  $('reader-chapters').replaceChildren(); $('reader-content').replaceChildren();
  $('reader-editor').hidden = true;
}
async function presentReader(file, fileName, edition, project = null, preserveReturn = false, options) {
  prepareReader(options?.displayTitle || project?.title || fileName.replace(/\.epub$/i, ''), edition, preserveReturn);
  const preparedGeneration=readerRenderGeneration;
  let book=null;
  readerProject = project;
  setLoading(true, 'Preparing reader…');
  try {
    book=await readEpub(file, fileName, options);
    if(preparedGeneration!==readerRenderGeneration){
      book.chapters.flatMap(chapter=>chapter.blocks||[]).filter(block=>block.type==='image').forEach(block=>URL.revokeObjectURL(block.src));
      return 'stale';
    }
    if (options?.displayTitle) book.title = options.displayTitle;
    readerBook=book;
    const result=await renderReader();
    if(result!=='rendered')return result;
    $('reader-editor').hidden = !project;
    $('reader-page').focus({ preventScroll: true });
    return 'rendered';
  } catch (error) {
    if(book?readerBook!==book:preparedGeneration!==readerRenderGeneration)return 'stale';
    $('reader-chapter-title').textContent = 'This EPUB could not be opened.';
    $('reader-status').textContent = 'Reader error';
    $('reader-content').append(el('p', '', errorMessage(error)));
    return 'failed';
  } finally { setLoading(false); }
}
async function openReader(id, edition = 'original', updateRoute = true) {
  if (active || readerOpen || opening) return;
  opening = true;
  setLoading(true, 'Opening EPUB…');
  status('Opening EPUB reader...');
  try {
    const project = await loadProject(id);
    if (!project?.file) throw new Error('This project file is unavailable.');
    if(isEpub(project)){
      const snapshot=project.snapshot,projectFile=await projectFileWithReplacements(project),file=edition==='translated'?await buildTranslatedEpub(projectFile,snapshot):projectFile;
      if(await presentReader(file,project.fileName,edition==='translated'?'TRANSLATED EDITION':'ORIGINAL EDITION',project)==='stale')return;
    }else{
      const snapshot=project.snapshot;prepareReader(project.title,edition==='translated'?'TRANSLATED EDITION':'ORIGINAL EDITION');readerProject=project;readerBook=snapshotReaderBook(project.title,snapshot,edition);
      if(await renderReader()!=='rendered')return;
      $('reader-editor').hidden=false;
    }
    if (updateRoute) navigate(projectRoute('/reader', id, edition));
    status('');
  } catch (error) {
    status(errorMessage(error));
  } finally { opening = false; setLoading(false); }
}
async function openSharedReader(token) {
  if (active || readerOpen || opening) return;
  opening = true;
  setLoading(true, 'Opening shared reader…');
  try {
    sharedReaderToken=token;
    const project=await remote.openPublicReader(token);
    sharedReadingSnapshot=project.snapshot;
    if (!project.file) throw new Error('This shared project file is unavailable.');
    const translations=project.snapshot?.translations||{};
    const selected=(project.snapshot?.novel?.chapters||[]).filter(chapter=>!project.snapshot.exportExcluded?.includes(chapter.id));
    const unavailable=selected.filter(({id})=>!translations[id]?.trim() || translations[id].endsWith('…PARTIAL') || project.snapshot.unfinished?.[id]).map(chapter=>chapter.id);
    if(unavailable.length===selected.length)throw new Error('Finish every selected chapter or publish a chapter before opening this translation.');
    const snapshot={...project.snapshot,exportExcluded:[...(project.snapshot.exportExcluded||[]),...unavailable]};
    if(isEpub(project)){
      return await presentReader(project.file,project.fileName,'SHARED TRANSLATED EDITION',null,false,{translatedSnapshot:snapshot,displayTitle:project.title});
    }
    else{prepareReader(project.title,'SHARED TRANSLATED EDITION');readerProject=project;readerBook=snapshotReaderBook(project.title,snapshot,'translated');return await renderReader();}
  } catch (error) {
    prepareReader('Shared EPUB', 'SHARED EDITION');
    $('reader-chapter-title').textContent='This reader link is unavailable.';
    $('reader-status').textContent=errorMessage(error);
    $('reader-content').append(el('p', '', errorMessage(error)));
  } finally { opening = false; setLoading(false); }
}
function leaveReader({ updateRoute = true } = {}) {
  if (!readerOpen) return;
  const point = readingPoint(), account = user?.id;
  if (point && account) {
    const {chapter_id,position} = point;
    void cloud.from('reading_list').update({chapter_id,position,updated_at:new Date().toISOString()})
      .eq('user_id',account).eq('book_key',point.book_key).eq('kind','follow').then(() => {});
  }
  sharedReaderToken=null;sharedReadingSnapshot=null;sharedFollowState=null;readerRenderGeneration++;publicComments.close();
  readerBook?.chapters.flatMap(chapter => chapter.blocks || []).filter(block => block.type === 'image').forEach(block => URL.revokeObjectURL(block.src));
  readerOpen = false; readerProject = null; readerBook = null; readerChapter = 0;
  $('reader').hidden = true; document.body.classList.remove('reader-open');
  if (updateRoute) navigate(readerReturn === 'welcome' ? '/' : '/home');
  refresh();
  requestAnimationFrame(() => $(readerReturn === 'welcome' ? 'welcome-reader' : 'library-reader').focus());
}
function chooseReaderFile() { $('reader-file').value=''; $('reader-file').click(); }
$('welcome-reader').onclick = chooseReaderFile;
$('library-reader').onclick = chooseReaderFile;
$('reader-open-file').onclick = chooseReaderFile;
$('reader-file').onchange = async () => {
  const file = $('reader-file').files[0];
  if (!file) return;
  try { validateFile(file); if(await presentReader(file, file.name, 'STANDALONE EPUB', null, readerOpen)!=='stale')navigate('/reader'); }
  catch (error) { prepareReader(file.name, 'STANDALONE EPUB', readerOpen); $('reader-chapter-title').textContent='This EPUB could not be opened.'; $('reader-status').textContent='Reader error'; $('reader-content').append(el('p', '', errorMessage(error))); }
};
$('reader-back').onclick = leaveReader;
$('reader-editor').onclick = async () => { if (readerProject?.id) { const id = readerProject.id; leaveReader({ updateRoute:false }); await openProject(id); } };
$('reader-font-down').onclick = () => setReaderFontSize(readerFontSize() - READER_FONT_STEP);
$('reader-font-reset').onclick = () => setReaderFontSize(READER_FONT_DEFAULT);
$('reader-font-up').onclick = () => setReaderFontSize(readerFontSize() + READER_FONT_STEP);
document.addEventListener('keydown', event => {
  if (!readerOpen || document.querySelector('dialog[open]') || event.target.closest('input,textarea,select,button,[contenteditable]')) return;
  if (event.key === '-' || event.key === '_') { event.preventDefault(); setReaderFontSize(readerFontSize() - READER_FONT_STEP); }
  if (event.key === '+' || event.key === '=') { event.preventDefault(); setReaderFontSize(readerFontSize() + READER_FONT_STEP); }
  if (event.key === '0') { event.preventDefault(); setReaderFontSize(READER_FONT_DEFAULT); }
  if (event.key === 'Escape') { event.preventDefault(); leaveReader(); }
});
async function flush() {
  if (!active || persisted === generation) return;
  if (saveTask) { await saveTask; if (persisted !== generation && !saveError) return flush(); return; }
  const project = active;
  saveTask = (async () => {
    try {
      while (active === project && persisted !== generation) {
        // Only acknowledge this version. Edits made during the upload need another save.
        const version = generation;
        const copy = { ...project, snapshot:cleanSnapshot(project.snapshot), updatedAt:new Date().toISOString(), dirty:isCloud() };
        announceSave(isCloud() ? 'Saving to cloud…' : 'Saving on device…');
        await local.patch(copy);
        if (isCloud()) {
          const saved = await remote.save(copy);
          project.revision = saved.revision;
          project.updatedAt = saved.updatedAt;
          await draftQueue;
          await local.patch({ ...project, snapshot:cleanSnapshot(project.snapshot), revision:saved.revision, updatedAt:saved.updatedAt, dirty:generation !== version });
        } else project.updatedAt=copy.updatedAt;
        persisted=version; project.dirty=generation !== version; saveError='';
      }
      announceSave(isCloud() ? 'Saved to your account' : 'Saved on this device');
    } catch(e) { saveError=errorMessage(e); announceSave(`${saveError} Use Save now to retry or download a backup.`); }
  })();
  await saveTask; saveTask=null;
}
// Keep browser writes ordered so an older draft cannot overwrite a newer edit.
let draftQueue = Promise.resolve();
let pendingCollaborativeEdits = [];

function queueCollaborativeTranslations(snapshot) {
  if (!active || !isCloud() || active.accessRole === 'viewer') return;
  const edits=(snapshot.novel?.chapters || []).map(chapter=>({
    projectId:active.id,
    chapterId:chapter.id,
    value:String(snapshot.translations?.[chapter.id] || '').replace(/…PARTIAL$/u,'')
  }));
  if(projectCollaboration){
    for(const edit of edits)projectCollaboration.edit(edit.chapterId,edit.value);
  }else{
    const latest=new Map(pendingCollaborativeEdits.filter(edit=>edit.projectId===active.id).map(edit=>[edit.chapterId,edit]));
    for(const edit of edits)latest.set(edit.chapterId,edit);
    pendingCollaborativeEdits=[...pendingCollaborativeEdits.filter(edit=>edit.projectId!==active.id),...latest.values()];
  }
}
function openDictionary() {
  if (!active) return;
  const dialog=$('dictionary-dialog');
  if(dialog.open)dialog.close();else dialog.showModal();
}
const dictionaryDialog=$('dictionary-dialog');
dictionaryDialog.addEventListener('click',event=>{
  const box=dictionaryDialog.getBoundingClientRect();
  if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dictionaryDialog.close();
});
window.addEventListener('message', async e => {
  if (e.origin !== location.origin || e.source !== $('editor').contentWindow || !active) return;
  if(e.data.type==='editor:sourceFile'&&e.data.projectId===active.id){
    if(active.accessRole==='viewer'||typeof e.data.text!=='string'||!e.data.text.trim())return;
    showChapterManager();
    addChapter(String(e.data.name||'Chapter').replace(/\.[^.]+$/,'').slice(0,100),e.data.text);
    return;
  }
  if (e.data.type==='editor:launch' && e.data.projectId===active.id) {
    const frame=e.source;
    launchRequest(e.data).then(result=>frame.postMessage({type:'host:launch',requestId:e.data.requestId,result},location.origin))
      .catch(error=>frame.postMessage({type:'host:launch',requestId:e.data.requestId,error:error.message},location.origin));
    return;
  }
  if (e.data.type === 'editor:presence-location' && e.data.projectId === active.id) {
    projectPresence?.update(e.data.location);
    if(typeof e.data.location?.chapterId==='string')sendRuby(e.data.location.chapterId);
    return;
  }
  if(e.data.type==='editor:text-edit'&&e.data.projectId===active.id){
    if(typeof e.data.chapterId==='string'&&typeof e.data.value==='string'){
      const edit={projectId:active.id,chapterId:e.data.chapterId,value:e.data.value};
      if(projectCollaboration)projectCollaboration.edit(edit.chapterId,edit.value);
      else pendingCollaborativeEdits.push(edit);
    }
    return;
  }
  if (e.data.type === 'editor:findNavigate') {
    focusFindMatch(findReplaceIndex + Number(e.data.delta || 0));
    return;
  }
  if (e.data.type === 'editor:review-read' || e.data.type === 'editor:review-action') {
    if(e.data.projectId===active.id)void handleEditorReview(e.data);
    return;
  }
  if (e.data.type === 'editor:action') {
    if (e.data.projectId===active.id && (e.data.action==='mtl-policy-read' || e.data.action==='mtl-policy-write')) {
      const allowed=e.data.action==='mtl-policy-write' ? e.data.allowed : null;
      if (allowed===null || typeof allowed==='boolean') void refreshMtlPolicy(active,allowed);
      return;
    }
    const gated={ruby:'rubyEdit',rubyUpgrade:'rubyEdit',removeRuby:'rubyEdit',updateRuby:'rubyEdit',exportSettings:'exportSelection',consistency:'consistency',consistencyReview:'consistency',customPrompt:'customPrompt',workflow:'workflow'};
    if(gated[e.data.action] && !await requireFeature(gated[e.data.action]))return;
    if (e.data.action === 'comments' && e.data.projectId === active.id) comments.open(e.data.selection);
    if (e.data.action === 'ruby' && e.data.projectId === active.id) openRuby(e.data.selection);
    if (e.data.action === 'images' && e.data.projectId === active.id) showImages();
    if (e.data.action === 'chapters' && e.data.projectId === active.id) showChapterManager();
    if (e.data.action === 'exportEpub' && e.data.projectId === active.id) exportTranslatedEpub();
    if (e.data.action === 'exportTxt' && e.data.projectId === active.id) {const snapshot=await workflowExportSnapshot(active),text=textExport(snapshot);if(!text)return announceSave('No published translations are ready to export.');download(`${safeFileName(active.title)}-translation.txt`,new Blob([text],{type:'text/plain;charset=utf-8'}));announceSave('Translation TXT downloaded');}
    if (['removeRuby','updateRuby'].includes(e.data.action) && e.data.projectId===active.id && active.accessRole!=='viewer' && typeof e.data.rubyId==='string' && projectCollaboration) {
      try{if(e.data.action==='updateRuby')projectCollaboration.updateRuby(e.data.rubyId,e.data.reading);else projectCollaboration.removeRuby(e.data.rubyId);}
      catch(error){announceSave(errorMessage(error));}
    }
    if (e.data.action === 'library') leave();
    if (e.data.action === 'feedback' && e.data.projectId === active.id) showFeedback();
    if (e.data.action === 'save') saveNow();
    if (e.data.action === 'backup') downloadBackup();
    if (e.data.action === 'exportSettings') showExportSettings();
    if (e.data.action === 'findReplace') showFindReplace();
    if (e.data.action === 'findReview') showFindReplace(true);
    if (e.data.action === 'consistency') checkConsistency();
    if (e.data.action === 'consistencyReview') checkConsistency();
    if (e.data.action === 'customPrompt') showCustomInstructions();
    if (e.data.action === 'workflow' && e.data.projectId===active.id) showWorkflow();
    if (e.data.action === 'chapterActions') await applyChapterAction(e.data);
    return;
  }
  if (e.data.type === 'editor:dictionary') {
    if (e.data.projectId === active.id) openDictionary();
    return;
  }
  if (e.data.type === 'editor:ready') {
    openActiveEditorProject(); return;
  }
  if (e.data.projectId !== active.id) return;
  if (e.data.type === 'editor:error') { announceSave(`Could not open book: ${e.data.message}`); return; }
  if (e.data.type === 'editor:loaded') {
    editorReady=true;
    void refreshQuotaMeter();
    comments.watch(active).catch(error=>announceSave(`Comments unavailable: ${errorMessage(error)}`));
    projectPresence?.stop(); projectPresence=null;
    if (user && isCloud()) {
      const id=active.id;
      projectPresence=startProjectPresence(cloud,id,user.id,presence=>{
        if (active?.id === id) $('editor').contentWindow?.postMessage({type:'host:presence',...presence},location.origin);
      });
      if(active.accessRole!=='viewer'){
        projectCollaboration?.stop();projectCollaboration=null;
        const project=active;
        startCollaboration({project,local,remote,pendingTranslations:()=>pendingCollaborativeEdits.filter(edit=>edit.projectId===project.id),onStatus:message=>{if(active===project)announceSave(message);},onRuby:(chapterId)=>{if(active===project)sendRuby(chapterId);},onText:(chapterId,value)=>{
          if(active!==project)return;
          const previous=active.snapshot.translations?.[chapterId]||'';
          if(previous===value)return;
          active.snapshot.translations ||= {};
          if(value)active.snapshot.translations[chapterId]=value;else delete active.snapshot.translations[chapterId];
          $('editor').contentWindow?.postMessage({type:'host:sharedText',projectId:active.id,chapterId,value},location.origin);
          generation++;active.dirty=true;
          const draft={...active,updatedAt:new Date().toISOString()};
          draftQueue=draftQueue.catch(()=>{}).then(()=>local.patch(draft)).catch(error=>announceSave(`Could not save local draft: ${errorMessage(error)}`));
          if(!saveTimer)saveTimer=setTimeout(async()=>{saveTimer=null;await draftQueue;await flush();},1200);
        }}).then(controller=>{
          if(active!==project){controller.stop();return;}
          projectCollaboration=controller;
          for(const chapter of project.snapshot.novel.chapters)sendRuby(chapter.id);
          const queued=pendingCollaborativeEdits.filter(edit=>edit.projectId===project.id);
          pendingCollaborativeEdits=pendingCollaborativeEdits.filter(edit=>edit.projectId!==project.id);
          for(const edit of queued)controller.edit(edit.chapterId,edit.value);
        }).catch(error=>{if(active===project)announceSave(`Collaboration unavailable: ${errorMessage(error)}`);});
      }
    } else if(user&&!isCloud()&&active.accessRole!=='viewer') {
      projectCollaboration?.stop();
      const project=active;
      projectCollaboration=startLocalDocument({project,onRuby:chapterId=>{if(active===project)sendRuby(chapterId);},onText:(chapterId,value)=>{
        if(active!==project)return;
        active.snapshot.translations ||= {};
        if(value)active.snapshot.translations[chapterId]=value;else delete active.snapshot.translations[chapterId];
        $('editor').contentWindow?.postMessage({type:'host:sharedText',projectId:active.id,chapterId,value},location.origin);
      },onPersist:async bytes=>{
        if(active!==project)return;
        project.localDocument=bytes;generation++;
        await local.patch({...project,updatedAt:new Date().toISOString()});
      }});
      for(const chapter of project.snapshot.novel.chapters)sendRuby(chapter.id);
    }
  }
  if (e.data.type !== 'editor:state') return;
  try {
    const next=cleanSnapshot(e.data.snapshot);
    queueCollaborativeTranslations(next);
    if(projectCollaboration){
      next.translations ||= {};
      for(const chapter of next.novel?.chapters || []){
        const value=projectCollaboration.text(chapter.id);
        if(value)next.translations[chapter.id]=value;else delete next.translations[chapter.id];
      }
    }
    active.snapshot=next; generation++;
    streaming=Boolean(e.data.busy); $('back').disabled=streaming;
    active.dirty=isCloud();
    const draft={...active,updatedAt:new Date().toISOString()};
    // Preserve edits promptly even if cloud writes fail or the network disappears.
    draftQueue=draftQueue.catch(()=>{}).then(()=>local.patch(draft)).catch(err=>{saveError=errorMessage(err);announceSave(saveError);});
    announceSave(streaming?'Translating; saving partial progress…':'Unsaved changes…');
    if (!saveTimer) saveTimer=setTimeout(async()=>{saveTimer=null;await draftQueue;await flush();},1200);
  } catch(err) { announceSave(errorMessage(err)); }
});
async function saveNow() { saveError=''; await projectCollaboration?.flush();await draftQueue; await flush(); }
$('save-now').onclick = saveNow;
async function leave({ updateRoute = true } = {}) {
  if (!active || streaming || closing) return;
  closing=true; clearTimeout(saveTimer); saveTimer=null;
  try {
    await projectCollaboration?.flush();await draftQueue; saveError=''; await flush();
    if (saveError) {
      const cached=await local.get(owner(),active.id);
      const safe=cached&&JSON.stringify(cached.snapshot)===JSON.stringify(cleanSnapshot(active.snapshot));
      if(!safe||!window.confirm('Cloud sync is incomplete, but your latest draft is saved on this device. Return to the library and retry later?'))return;
    }
    projectPresence?.stop(); projectPresence=null;projectCollaboration?.stop();projectCollaboration=null;
    pendingCollaborativeEdits=pendingCollaborativeEdits.filter(edit=>edit.projectId!==active.id);
    comments.stop();
    $('editor').src='about:blank'; active=null; editorReady=false;
    await releaseProjectLock();
    // Replace the editor entry before refreshing. A failed refresh must never
    // leave a library-looking page whose stale URL reopens and relocks a book.
    if (updateRoute) navigate('/home', true);
    $('workspace').hidden=true; $('library').hidden=false; document.body.classList.remove('workspace-open');
    try{await refresh();}catch(error){status(`Could not refresh your library: ${errorMessage(error)}`);}
    $('search').focus();
  } catch(error) {
    announceSave(errorMessage(error));
  } finally {
    closing=false;
  }
}
$('back').onclick=leave;
$('brand').onclick=e=>{
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  e.preventDefault();
  if(active){leave();return;}
  if(readerOpen){leaveReader();return;}
  if(!user){guestMode=false;sessionStorage.removeItem('dusk-guest');}
  navigate(user?'/home':'/');
  refresh();
};
async function downloadBackup() {
  if (!active) return;
  await draftQueue; await flush();
  await downloadProject(active);
}
async function projectBackupBlob(project) {
  if (!project?.file || !project?.snapshot) throw new Error('Open this project once before exporting it.');
  const { default:JSZip } = await import('jszip'); const zip=new JSZip();
  const originalName=project.fileName.replace(/[\\/]/g,'_');
  const snapshot=cleanSnapshot(project.snapshot);
  const localImages=!isCloud(project)?await local.imageAssets(project.id):[];
  const imageManifest=[];
  for(const [index,image] of localImages.entries()){
    const file=`local-images/${index}`;zip.file(file,image.replacement);imageManifest.push({file,epubPath:image.epub_path,bytes:image.bytes,mime:image.mime,width:image.width,height:image.height});
  }
  const localDocument=project.localDocument instanceof Uint8Array?bytesToBase64(project.localDocument):null;
  zip.file(originalName,project.file);
  zip.file('project.json',JSON.stringify({schemaVersion:3,exportedAt:new Date().toISOString(),title:project.title,fileName:project.fileName,storage:project.storage,snapshot,localDocument,localImages:imageManifest},null,2));
  const translations=textExport(snapshot);
  if (translations) zip.file('translation.txt',translations);
  return zip.generateAsync({type:'blob'});
}
async function downloadProject(project) {
  try {
    const loaded=project.file ? project : await loadProject(project.id);
    if (!loaded) throw new Error('Project not found. Refresh your library and try again.');
    download(`${safeFileName(loaded.title)}-project.zip`,await projectBackupBlob(loaded));
    status('Project export is ready. Keep the ZIP somewhere safe.');
  } catch(error) { status(errorMessage(error)); }
}
$('backup').onclick=downloadBackup;
window.addEventListener('beforeunload',e=>{if(active&&(persisted!==generation||streaming)){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',()=>{projectPresence?.stop();projectPresence=null;projectCollaboration?.stop();projectCollaboration=null;});
window.addEventListener('online',()=>{if(active){saveError='';flush();}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();});

let sharingProject = null;
function formatStorage(bytes) {
  const units=['B','KB','MB','GB','TB'];
  let value=Number(bytes)||0,unit=0;
  while(value>=1000&&unit<units.length-1){value/=1000;unit+=1;}
  const rounded=unit===0||value>=100?Math.round(value):Number(value.toFixed(1));
  return `${rounded} ${units[unit]}`;
}
const preferencesButton=button('Editor preferences',()=>showAccountPreferences());
preferencesButton.type='button';document.querySelector('.account-actions').prepend(preferencesButton);
const seatButton=button('Choose active collaborators',async()=>{
  if(!sharingProject)return;const project=sharingProject;
  try{
    const data=await remote.seatSelection(project.id);
    showCapacitySelection({title:'Choose active collaborators',description:'Your own seat is included separately. Unselected members beyond capacity are suspended, not deleted. Spare slots fill with the earliest accepted members.',entries:data.members,allowance:data.allowance,
      save:async ids=>{await remote.configureLaunch(project.id,ids);await renderShareMembers();}});
  }catch(error){$('share-error').textContent=errorMessage(error);}
});
seatButton.type='button';$('share-members').before(seatButton);
const readerCommentLabel=document.createElement('label'),readerCommentToggle=document.createElement('input');
readerCommentToggle.type='checkbox';readerCommentToggle.id='share-reader-comments';
readerCommentLabel.append(readerCommentToggle,document.createTextNode(' Allow signed-in readers to comment (Teams)'));
$('share-reader-actions').after(readerCommentLabel);readerCommentLabel.hidden=true;
readerCommentToggle.onchange=async()=>{
  if(!sharingProject)return;
  readerCommentToggle.disabled=true;
  try{await remote.setReaderCommenting(sharingProject.id,readerCommentToggle.checked);}
  catch(error){readerCommentToggle.checked=!readerCommentToggle.checked;$('share-error').textContent=errorMessage(error);}
  finally{readerCommentToggle.disabled=false;}
};
function publicReaderUrl(token) { return `${location.origin}/reader?share=${encodeURIComponent(token)}`; }
function renderPublicReaderLink(token) {
  const url=$('share-reader-url'), enable=$('share-reader-enable'), copy=$('share-reader-copy'), disable=$('share-reader-disable');
  const active=Boolean(token); url.value=active?publicReaderUrl(token):'';
  readerCommentLabel.hidden=!active;readerCommentToggle.checked=false;
  if(token)remote.readerComments(token,'').then(data=>{if(url.value===publicReaderUrl(token))readerCommentToggle.checked=data.enabled;}).catch(error=>{$('share-error').textContent=errorMessage(error);});
  url.hidden=!active; copy.hidden=!active; disable.hidden=!active; enable.hidden=active;
}
async function refreshPublicReaderLink() {
  if (!sharingProject) return;
  renderPublicReaderLink(await remote.publicReaderLink(sharingProject.id));
}
$('share-reader-enable').onclick=async()=>{
  if (!sharingProject) return;
  $('share-reader-enable').disabled=true; $('share-error').textContent='';
  try { renderPublicReaderLink(await remote.enablePublicReaderLink(sharingProject.id)); }
  catch(error){$('share-error').textContent=errorMessage(error);}
  finally {$('share-reader-enable').disabled=false;}
};
$('share-reader-copy').onclick=async()=>{
  try { await navigator.clipboard.writeText($('share-reader-url').value); $('share-reader-copy').textContent='Copied'; setTimeout(()=>$('share-reader-copy').textContent='Copy link',1500); }
  catch { $('share-reader-url').focus(); $('share-reader-url').select(); document.execCommand('copy'); }
};
$('share-reader-disable').onclick=async()=>{
  if (!sharingProject) return;
  $('share-reader-disable').disabled=true; $('share-error').textContent='';
  try { await remote.disablePublicReaderLink(sharingProject.id); renderPublicReaderLink(null); }
  catch(error){$('share-error').textContent=errorMessage(error);}
  finally {$('share-reader-disable').disabled=false;}
};
function renderCollaborators(members) {
  const list = $('share-members');
  list.replaceChildren();
  if (!members.length) { list.append(el('p','share-empty','No collaborators yet.')); return; }
  members.forEach(member => {
    const row = el('div','share-member'), details = el('div','',member.email);
    const role=document.createElement('select'); role.className='share-role';
    role.setAttribute('aria-label',`Access level for ${member.email}`);
    ['viewer','editor'].forEach(value=>{const option=document.createElement('option');option.value=value;option.textContent=value==='editor'?'Editor':'Viewer';option.selected=member.role===value;role.append(option);});
    role.onchange=async()=>{
      role.disabled=true; remove.disabled=true; $('share-error').textContent='';
      try { await remote.changeCollaboratorRole(sharingProject.id,member.user_id,role.value); await renderShareMembers(); await refresh(); }
      catch(error){$('share-error').textContent=errorMessage(error);role.value=member.role;role.disabled=false;remove.disabled=false;}
    };
    const remove = button('Remove',async() => {
      role.disabled=true; remove.disabled = true; $('share-error').textContent = '';
      try { await remote.removeCollaborator(sharingProject.id, member.user_id); await renderShareMembers(); await refresh(); }
      catch (error) { $('share-error').textContent = errorMessage(error); role.disabled=false;remove.disabled = false; }
    });
    row.append(details,role,remove); list.append(row);
  });
}
function renderPendingInvitations(invites) {
  const list=$('share-invites'); list.replaceChildren();
  if (!invites.length) { list.append(el('p','share-empty','No pending invitations.')); return; }
  invites.forEach(invitation=>{
    const row=el('div','share-member'),details=el('div','',invitation.email);
    details.append(el('small','',`${invitation.role} · sent ${new Date(invitation.created_at).toLocaleDateString()}`));
    const revoke=button('Revoke',async()=>{
      revoke.disabled=true; $('share-error').textContent='';
      try { await remote.revokeInvitation(invitation.id); await renderShareMembers(); }
      catch(error){$('share-error').textContent=errorMessage(error);revoke.disabled=false;}
    });
    row.append(details,revoke);list.append(row);
  });
}
async function renderShareMembers() {
  if (!sharingProject) return;
  const projectId = sharingProject.id;
  try {
    const [members,invites] = await Promise.all([remote.collaborators(projectId),remote.invitations(projectId)]);
    if (sharingProject?.id === projectId) { renderCollaborators(members);renderPendingInvitations(invites); }
  } catch (error) {
    if (sharingProject?.id === projectId) {
      $('share-members').replaceChildren(el('p','share-empty','Could not load collaborators.'),button('Retry',async () => {
        $('share-error').textContent = '';
        try { await renderShareMembers(); }
        catch (retryError) { $('share-error').textContent = errorMessage(retryError); }
      }));
      $('share-invites').replaceChildren();
    }
    throw error;
  }
}
async function showShare(project) {
  if (!user || project.owner !== user.id) return;
  sharingProject = project; $('share-title').textContent = `Share “${project.title}”`; $('share-form').reset(); $('share-error').textContent = '';
  $('share-members').replaceChildren(el('p','share-empty','Loading collaborators…'));
  $('share-invites').replaceChildren(el('p','share-empty','Loading invitations…'));
  renderPublicReaderLink(null);
  $('share-dialog').showModal();
  try { await Promise.all([renderShareMembers(),refreshPublicReaderLink()]); } catch (error) { $('share-error').textContent = errorMessage(error); }
}
$('share-form').onsubmit = async event => {
  event.preventDefault(); if (!sharingProject || working) return;
  working = true; $('share-submit').disabled = true; $('share-error').textContent = '';
  try {
    const emails=[...new Set($('share-email').value.split(/[\s,;]+/).map(email=>email.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) throw new Error('Enter at least one email address.');
    const results=await remote.invite(sharingProject.id,emails.map(email=>({email,role:$('share-role').value})));
    const invited=results.filter(result=>result.outcome==='invited').length;
    const skipped=results.filter(result=>result.outcome!=='invited').map(result=>`${result.email} (${result.outcome.replace('_',' ')})`);
    $('share-email').value = ''; await renderShareMembers(); await refresh();
    $('share-error').textContent=skipped.length?`${invited} invitation${invited===1?'':'s'} sent. Skipped: ${skipped.join(', ')}.`:`${invited} invitation${invited===1?'':'s'} sent.`;
  } catch (error) { $('share-error').textContent = errorMessage(error); }
  finally { working = false; $('share-submit').disabled = false; }
};

function updateRenameCount() {
  const input=$('rename-title');
  input.maxLength=100;
  input.setCustomValidity(input.value.length>100?'Use no more than 100 characters.':'');
  $('manage-info').textContent=`${input.value.length} / 100 characters`;
}
$('rename-title').addEventListener('input',updateRenameCount);
function showManage(kind,p) {
  manage={kind,p}; $('manage-error').textContent=''; $('rename-label').hidden=kind!=='rename'; $('rename-title').required=kind==='rename'; $('rename-title').value=p.title;
  $('manage-title').textContent=kind==='rename'?'Rename project':kind==='delete'?'Delete this project?':p.archived?'Restore project?':'Archive project?';
  $('manage-info').textContent=kind==='delete'?`This removes “${p.title}”, its original file, and saved progress from this library. Download a backup first if you need to keep it.`:kind==='archive'?'Archived projects keep their book and all saved progress. Find them using the library filter.':'';
  $('rename-title').setCustomValidity('');
  if(kind==='rename')updateRenameCount();
  $('manage-submit').textContent=kind==='delete'?'Delete project':'Save'; $('manage-dialog').showModal();
}
$('manage-form').onsubmit=async e=>{
  e.preventDefault(); if(working)return; working=true; $('manage-submit').disabled=true;
  try {
    await acquire(manage.p.id);
    if(manage.kind==='rename'){
      const title=$('rename-title').value.trim();
      if(!title || title.length>100)throw new Error('Enter a title of 1 to 100 characters.');
      $('manage-submit').textContent='Saving...';
      const metadata=user&&manage.p.storage!=='local'
        ?await remote.rename(manage.p,title)
        :{title,updatedAt:new Date().toISOString()};
      await local.rename(owner(),manage.p.id,title,metadata);
      projects=projects.map(p=>p.id===manage.p.id?{...p,...metadata}:p);
      if(active?.id===manage.p.id)Object.assign(active,metadata);
      render();$('manage-dialog').close();return;
    }
    const cached=await local.get(owner(),manage.p.id);
    let p=cached;
    if(manage.kind==='delete'){
      // The library row already has the id and storage path needed for deletion.
      // Avoid reopening/downloading the project, which can fail for local-only
      // projects and is unnecessary for a destructive operation.
      p=p||manage.p;
      if(!p)throw new Error('Project not found. Refresh your library and try again.');
      if(user&&p.storage!=='local')await remote.remove(p);
      await local.remove(owner(),p.id);
    } else {
      p=user?(cached?.dirty?cached:await remote.open(manage.p.id)):cached;
      if(!p)throw new Error('Project not found. Refresh your library and try again.');
      if(manage.kind==='rename'){const name=$('rename-title').value.trim();if(!name)throw new Error('Enter a title.');p.title=name;}
      else p.archived=!p.archived;
      if(user){const saved=await remote.save(p);p={...p,...saved};}
      p.updatedAt=new Date().toISOString();await local.put(p);
    }
    $('manage-dialog').close();await refresh();
  }catch(err){$('manage-error').textContent=errorMessage(err);}
  finally{await releaseProjectLock();working=false;$('manage-submit').disabled=false;$('manage-submit').textContent=manage.kind==='delete'?'Delete project':'Save';}
};

let findReplaceMatches = [], findReplacePreview = null, findReplaceIndex = -1, preserveEditorReview = false;
function createFindRegex(findText, caseSensitive, matchMode = 'substring') {
  const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Unicode-aware boundaries keep exact-word searches out of longer names and words.
  const pattern = matchMode === 'word' ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])` : escaped;
  return new RegExp(pattern, caseSensitive ? 'gu' : 'giu');
}
function findReplaceFingerprint() {
  return JSON.stringify(active?.snapshot?.translations || {});
}
function invalidateFindReplacePreview(message = '') {
  findReplaceMatches = []; findReplacePreview = null; findReplaceIndex = -1;
  $('find-preview').hidden = true; $('find-navigation').hidden = true; $('replace-btn').hidden = true;
  if (active) $('editor').contentWindow.postMessage({ type: 'host:clearFind' }, location.origin);
  if (message) $('find-error').textContent = message;
}
function focusFindMatch(index) {
  if (!findReplaceMatches.length || !findReplacePreview) return;
  findReplaceIndex = (index + findReplaceMatches.length) % findReplaceMatches.length;
  const match = findReplaceMatches[findReplaceIndex];
  $('find-position').textContent = `${findReplaceIndex + 1} of ${findReplaceMatches.length}`;
  Array.from($('match-list').children).forEach((item, itemIndex) => {
    const selected = itemIndex === findReplaceIndex;
    item.setAttribute('aria-selected', String(selected));
    if (selected) item.scrollIntoView({ block: 'nearest' });
  });
  $('editor').contentWindow.postMessage({
    type: 'host:findFocus', chapterIndex: match.chapterIndex, matchIndex: match.matchIndex,
    findText: findReplacePreview.findText, caseSensitive: findReplacePreview.caseSensitive, matchMode: findReplacePreview.matchMode, target: 'translation',
    position: findReplaceIndex + 1, total: findReplaceMatches.length
  }, location.origin);
}
function showFindReplace(preserve = false) {
  if (!active) return;
  if (!preserve || !findReplacePreview) {
    $('find-replace-form').reset();
    $('find-error').textContent = '';
    invalidateFindReplacePreview();
  }
  $('find-replace-dialog').showModal();
}
$('find-replace-dialog').addEventListener('close', () => {
  // Only a selected result hands the review controls to the editor header.
  if (!preserveEditorReview) invalidateFindReplacePreview();
  preserveEditorReview = false;
});
$('consistency-dialog').addEventListener('close', () => {
  if (!preserveEditorReview && active) $('editor').contentWindow.postMessage({ type: 'host:clearFind' }, location.origin);
  preserveEditorReview = false;
});
['find-text','replace-text','case-sensitive','find-match-mode'].forEach(id => $(id).addEventListener(['case-sensitive','find-match-mode'].includes(id) ? 'change' : 'input', () => {
  if (findReplacePreview) invalidateFindReplacePreview('Preview updated. Review the replacement again.');
}));
$('preview-btn').onclick = () => {
  const findText = $('find-text').value;
  const caseSensitive = $('case-sensitive').checked;
  const matchMode = $('find-match-mode').value;
  if (!findText) {
    $('find-error').textContent = 'Enter text to find';
    return;
  }
  findReplaceMatches = [];
  const snapshot = active.snapshot;
  const regex = createFindRegex(findText, caseSensitive, matchMode);
  snapshot.novel.chapters.forEach((ch, idx) => {
    const translation = snapshot.translations[ch.id];
    if (!translation) return;
    const matches = [...translation.matchAll(regex)];
    matches.forEach(match => {
      const start = Math.max(0, match.index - 30);
      const end = Math.min(translation.length, match.index + match[0].length + 30);
      const context = translation.slice(start, end);
      findReplaceMatches.push({ chapterId: ch.id, chapterIndex: idx, matchIndex: match.index, context });
    });
  });
  if (findReplaceMatches.length === 0) {
    $('find-error').textContent = 'No matches found';
    invalidateFindReplacePreview();
    $('find-error').textContent = 'No matches found';
    return;
  }
  $('find-error').textContent = '';
  $('match-list').replaceChildren();
  findReplaceMatches.forEach((match, matchIndex) => {
    const chapterNum = match.chapterIndex + 1;
    const item = button(`Chapter ${chapterNum}: ...${match.context}...`, () => {
      focusFindMatch(matchIndex);
      preserveEditorReview = true;
      $('find-replace-dialog').close();
    });
    item.className = 'match-item'; item.setAttribute('role', 'option'); item.setAttribute('aria-selected', 'false');
    $('match-list').append(item);
  });
  const hasReplacement = $('replace-text').value.length > 0;
  $('find-preview').hidden = false; $('find-navigation').hidden = false; $('replace-btn').hidden = !hasReplacement;
  $('replace-btn').textContent = `Replace all (${findReplaceMatches.length} matches)`;
  findReplacePreview={findText,replaceText:$('replace-text').value,caseSensitive,matchMode,fingerprint:findReplaceFingerprint()};
  focusFindMatch(0);
};
$('find-previous').onclick = () => focusFindMatch(findReplaceIndex - 1);
$('find-next').onclick = () => focusFindMatch(findReplaceIndex + 1);
$('find-replace-form').onsubmit = async e => {
  e.preventDefault();
  const findText = $('find-text').value;
  const replaceText = $('replace-text').value;
  const caseSensitive = $('case-sensitive').checked;
  const matchMode = $('find-match-mode').value;
  if (!findReplacePreview || findReplaceMatches.length === 0) {
    $('find-error').textContent = 'Click Preview changes first';
    return;
  }
  if (!replaceText) {
    $('find-error').textContent = 'Enter replacement text before replacing. Searching never deletes text.';
    return;
  }
  if (findText !== findReplacePreview.findText || replaceText !== findReplacePreview.replaceText || caseSensitive !== findReplacePreview.caseSensitive || matchMode !== findReplacePreview.matchMode || findReplaceFingerprint() !== findReplacePreview.fingerprint) {
    invalidateFindReplacePreview('Translations changed since preview. Review the replacement again.');
    return;
  }
  $('editor').contentWindow.postMessage({
    type: 'host:findReplace',
    findText,
    replaceText,
    caseSensitive,
    matchMode
  }, location.origin);
  $('find-replace-dialog').close();
  findReplacePreview=null;
};

async function checkConsistency() {
  if (!active) return;
  $('consistency-dialog').showModal();
  $('consistency-status').textContent = 'Analyzing translations...';
  $('consistency-results').replaceChildren();
  $('consistency-error').textContent = '';
  await new Promise(resolve => setTimeout(resolve, 50));
  const snapshot = active.snapshot;
  const sourceToTranslations = new Map();
  let checkedChapters = 0, skippedPartial = 0, comparedPairs = 0;
  snapshot.novel.chapters.forEach((ch, idx) => {
    const chapterTranslation = snapshot.translations[ch.id];
    if (!chapterTranslation || chapterTranslation.endsWith('…PARTIAL')) { if (chapterTranslation?.endsWith('…PARTIAL')) skippedPartial++; return; }
    const sourceSentences = ch.text.split(/[。！？\n]+/).filter(s => s.trim().length > 10);
    const translationSentences = chapterTranslation.split(/[.!?\n]+/).filter(s => s.trim().length > 10);
    if (!sourceSentences.length || !translationSentences.length) return;
    checkedChapters++;
    sourceSentences.forEach((source, sIdx) => {
      const sourceKey = source.trim().slice(0, 100);
      if (!sourceKey) return;
      const tlIdx = Math.floor((sIdx / sourceSentences.length) * translationSentences.length);
      const translation = translationSentences[tlIdx]?.trim();
      if (!translation) return;
      comparedPairs++;
      if (!sourceToTranslations.has(sourceKey)) {
        sourceToTranslations.set(sourceKey, new Map());
      }
      const translationMap = sourceToTranslations.get(sourceKey);
      if (!translationMap.has(translation)) {
        translationMap.set(translation, { chapters: [], locations: [] });
      }
      const entry = translationMap.get(translation);
      entry.chapters.push(idx + 1);
      entry.locations.push({ chapterIndex: idx, matchIndex: chapterTranslation.indexOf(translation) });
    });
  });
  const inconsistencies = [];
  sourceToTranslations.forEach((translationMap, source) => {
    if (translationMap.size > 1) {
      const translations = Array.from(translationMap.entries()).map(([tl, value]) => ({ translation: tl, ...value }));
      inconsistencies.push({ source, translations });
    }
  });
  inconsistencies.sort((a, b) => b.translations.length - a.translations.length);
  $('consistency-status').textContent = inconsistencies.length > 0
    ? `Found ${inconsistencies.length} potential inconsistencies across ${checkedChapters} comparable chapters.`
    : `No repeated source passages produced conflicting matches across ${checkedChapters} comparable chapters.`;
  if (inconsistencies.length === 0) {
    $('consistency-results').append(el('p', '', comparedPairs ? 'This heuristic only compares repeated source passages with roughly aligned output. It does not confirm that the full translation is consistent.' : 'There were no comparable source/translation sentence pairs to check.'));
    if (skippedPartial) $('consistency-results').append(el('p', '', `${skippedPartial} partial chapter${skippedPartial === 1 ? ' was' : 's were'} skipped.`));
    return;
  }
  $('consistency-results').append(el('p', '', `Heuristic only: compare these passages manually before changing your translation.${skippedPartial ? ` ${skippedPartial} partial chapter${skippedPartial === 1 ? ' was' : 's were'} skipped.` : ''}`));
  inconsistencies.slice(0, 20).forEach(issue => {
    const card = el('div', '');
    card.style.cssText = 'border:1.5px solid var(--border);padding:12px;margin:8px 0;border-radius:4px';
    const sourceLabel = el('p', '', 'Source: ');
    sourceLabel.style.cssText = 'font-size:.75rem;font-weight:700;color:var(--muted);margin-bottom:4px';
    const sourceText = el('p', '', issue.source);
    sourceText.style.cssText = 'font-family:serif;font-size:.9rem;margin-bottom:12px;font-style:italic';
    const varLabel = el('p', '', `${issue.translations.length} different translations found:`);
    varLabel.style.cssText = 'font-size:.75rem;font-weight:700;color:var(--muted);margin-bottom:6px';
    card.append(sourceLabel, sourceText, varLabel);
    issue.translations.forEach((item) => {
      const variant = el('div', '');
      variant.style.cssText = 'margin:6px 0;padding:6px;background:var(--aged);border-radius:3px';
      const tlText = el('p', '', `"${item.translation}"`);
      tlText.style.cssText = 'font-size:.85rem;margin-bottom:4px';
      const chapters = el('p', '', `Chapters: ${item.chapters.slice(0, 5).join(', ')}${item.chapters.length > 5 ? '...' : ''}`);
      chapters.style.cssText = 'font-size:.75rem;color:var(--muted);font-family:monospace';
      const openMatch = button(`Open chapter ${item.chapters[0]} match`, () => {
        const location = item.locations[0];
        preserveEditorReview = true;
        $('consistency-dialog').close();
        $('editor').contentWindow.postMessage({
          type: 'host:findFocus', chapterIndex: location.chapterIndex, matchIndex: location.matchIndex,
          findText: item.translation, caseSensitive: true, target: 'translation',
          reviewAction: 'consistencyReview', reviewLabel: 'Review'
        }, location.origin);
      });
      openMatch.className = 'consistency-open';
      variant.append(tlText, chapters, openMatch);
      card.append(variant);
    });
    $('consistency-results').append(card);
  });
  if (inconsistencies.length > 20) {
    $('consistency-results').append(el('p', '', `...and ${inconsistencies.length - 20} more issues. Fix the top ones first.`));
  }
}

function showAuth(mode='signin') {
  if(authBusy)return;
  authMode=mode; $('auth-message').textContent=''; $('password').value='';$('current-password').value='';$('confirm-password').value='';$('recovery-code').value='';
  $('auth-title').textContent={signin:'Welcome back.',signup:'Make room for your books.',reset:'Reset your password.',recover:'Enter your verification code.',update:'Change your password.',recoveryUpdate:'Choose a new password.'}[mode];
  $('auth-submit').textContent={signin:'Sign in',signup:'Create account',reset:'Send verification code',recover:'Verify and update password',update:'Update password',recoveryUpdate:'Update password'}[mode];
  $('auth-switch').textContent=mode==='signup'?'I already have an account':'Create an account';
  const settingPassword=['update','recover','recoveryUpdate'].includes(mode);
  $('password-label').hidden=mode==='reset'; $('password').required=mode!=='reset'; $('password').autocomplete=mode==='signin'?'current-password':'new-password';
  $('current-password-label').hidden=mode!=='update';$('current-password').required=mode==='update';
  $('confirm-password-label').hidden=!settingPassword;$('confirm-password').required=settingPassword;
  $('recovery-code-label').hidden=mode!=='recover';$('recovery-code').required=mode==='recover';
  $('email').parentElement.hidden=settingPassword; $('email').required=!settingPassword;
  $('google-option').hidden=!['signin','signup'].includes(mode);
  $('forgot').hidden=!['signin','signup','update'].includes(mode);
  $('auth-switch').hidden=settingPassword;
  $('remember-row').hidden=settingPassword||mode==='reset';$('remember-me').checked=authStorage.remembered();
  $('consent-row').hidden=mode!=='signup';
  $('terms-accept').checked=false;
  $('terms-accept').required=mode==='signup';
  resetGoogleButton();
  $('auth-info').textContent=!cloud?'Cloud accounts are not configured on this deployment yet. Your browser library works now; account sign-in will be enabled when the project owner connects Supabase.':mode==='update'?'Confirm your current password, then enter the new password twice.':mode==='reset'?'Enter your account email and we will send a temporary verification code.':mode==='recover'?'Enter the six-digit code from your email and your new password twice.':'Use Google or your email and password. AI-provider keys are separate and never saved with your account.';
  setAuthBusy(false);
  if(!$('auth-dialog').open)$('auth-dialog').showModal();
  if(mode==='signin'||mode==='signup')prepareGoogleButton();
  void renderAuthCaptcha(mode);
}
const TURNSTILE_SITE_KEY=import.meta.env.VITE_TURNSTILE_SITE_KEY||'';
function loadTurnstile(){
  if(globalThis.turnstile)return Promise.resolve(globalThis.turnstile);
  if(turnstileScript)return turnstileScript;
  turnstileScript=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.defer=true;script.onload=()=>resolve(globalThis.turnstile);script.onerror=()=>reject(new Error('The security check could not load. Please disable blocking for Cloudflare Turnstile and retry.'));document.head.append(script);});
  return turnstileScript;
}
async function renderAuthCaptcha(mode){
  const container=$('auth-captcha'),required=Boolean(TURNSTILE_SITE_KEY)&&['signin','signup','reset'].includes(mode);captchaToken='';
  if(turnstileWidget!==null&&globalThis.turnstile){globalThis.turnstile.remove(turnstileWidget);turnstileWidget=null;}
  container.replaceChildren();container.hidden=!required;if(!required)return;
  try{const turnstile=await loadTurnstile();if(authMode!==mode)return;turnstileWidget=turnstile.render(container,{sitekey:TURNSTILE_SITE_KEY,theme:localStorage.getItem('theme')==='light'?'light':'dark',callback:token=>{captchaToken=token;$('auth-message').textContent='';},'expired-callback':()=>{captchaToken='';},'error-callback':()=>{captchaToken='';$('auth-message').textContent='The security check failed to load. Please retry.';}});}catch(error){$('auth-message').textContent=errorMessage(error);}
}
function resetAuthCaptcha(){if(turnstileWidget!==null&&globalThis.turnstile)globalThis.turnstile.reset(turnstileWidget);captchaToken='';}
function setAuthBusy(busy) {
  authBusy=busy;
  $('auth-form').setAttribute('aria-busy',String(busy));
  $('auth-submit').disabled=busy||!cloud;
  ['auth-switch','forgot'].forEach(id=>$(id).disabled=busy);
}
let googleRenderVersion=0;
function resetGoogleButton(label='Loading Google sign-in...') {
  googleRenderVersion++;
  const placeholder=document.createElement('button');
  placeholder.type='button';placeholder.id='google-auth-placeholder';placeholder.disabled=true;placeholder.textContent=label;
  $('google-auth').replaceChildren(placeholder);
}
async function prepareGoogleButton() {
  if(!cloud)return resetGoogleButton('Google sign-in unavailable');
  const version=++googleRenderVersion;
  resetGoogleButton('Loading Google sign-in...');
  try{
    if(!await googleAvailable())throw new Error('Google sign-in is not enabled yet. You can use email now; the project owner still needs to connect Google in Supabase.');
    if(version+1!==googleRenderVersion)return;
    await renderGoogleCredentialButton($('google-auth'),async credential=>{
      if(!credential||authBusy)return;
      authStorage.choose($('remember-me').checked);setAuthBusy(true);$('auth-message').textContent='Signing in with Google...';
      try{
        const {data,error}=await cloud.auth.signInWithIdToken({provider:'google',...credential});
        if(error)throw error;
        user=data.user||user;
        if($('auth-dialog').open)$('auth-dialog').close();
        setAuthBusy(false);await refresh();
      }catch(error){setAuthBusy(false);$('auth-message').textContent=errorMessage(error);prepareGoogleButton();}
    });
  }catch(error){
    if(version+1===googleRenderVersion){resetGoogleButton('Google sign-in unavailable');$('auth-message').textContent=errorMessage(error);}
  }
}
$('terms-accept').onchange=()=>{
  $('auth-message').textContent='';
};
// A browser Back navigation may restore the page while the OAuth button is busy.
window.addEventListener('pageshow',()=>setAuthBusy(false));
$('account').onclick=()=>user?showBilling():showAuth();
$('auth-switch').onclick=()=>showAuth(authMode==='signup'?'signin':'signup');
$('forgot').onclick=()=>showAuth('reset');
$('auth-form').onsubmit=async e=>{
  e.preventDefault();if(!cloud||authBusy)return;setAuthBusy(true);$('auth-message').textContent='';
  try{
    if(TURNSTILE_SITE_KEY&&['signin','signup','reset'].includes(authMode)&&!captchaToken)throw new Error('Complete the security check first.');
    if(!['update','recover','recoveryUpdate'].includes(authMode))authStorage.choose($('remember-me').checked);
    const email=$('email').value.trim(),password=$('password').value;
    if(['update','recover','recoveryUpdate'].includes(authMode)&&password!==$('confirm-password').value)throw new Error('The new passwords do not match.');
    const redirectTo=location.origin+'/'; let result;
    if(authMode==='signup') result=await cloud.auth.signUp({email,password,options:{emailRedirectTo:redirectTo,captchaToken,data:{dusk_language_setup_pending:true}}});
    else if(authMode==='reset') result=await cloud.auth.resetPasswordForEmail(email,{redirectTo,captchaToken});
    else if(authMode==='recover'){
      result=await cloud.auth.verifyOtp({email:recoveryEmail,token:$('recovery-code').value.trim(),type:'recovery'});
      if(!result.error)result=await cloud.auth.updateUser({password});
    }
    else if(authMode==='update') result=await cloud.auth.updateUser({password,current_password:$('current-password').value,email:user.email});
    else if(authMode==='recoveryUpdate') result=await cloud.auth.updateUser({password});
    else result=await cloud.auth.signInWithPassword({email,password,options:{captchaToken}});
    if(result.error)throw result.error;
    $('password').value='';$('current-password').value='';$('confirm-password').value='';
    if(authMode==='reset'){recoveryEmail=email;setAuthBusy(false);showAuth('recover');$('auth-message').textContent='If that email has an account, a verification code is on its way.';}
    else if(authMode==='signup'&&!result.data.session)$('auth-message').textContent='Check your email to confirm your account, then sign in.';
    else{user=result.data.user || user;$('auth-dialog').close();await refresh();}
  }catch(err){$('auth-message').textContent=errorMessage(err);resetAuthCaptcha();}
  finally{setAuthBusy(false);}
};
let authError='',currentSession=null;
if(cloud){
  cloud.auth.onAuthStateChange((event,session)=>{
    const next=session?.user || null;
    if(next||event==='SIGNED_OUT'){guestMode=false;sessionStorage.removeItem('dusk-guest');}
    if(event==='PASSWORD_RECOVERY')setTimeout(()=>showAuth('recoveryUpdate'),0);
    if(user?.id!==next?.id){
      sharedFollowState = null;
      readingListRequest++;
      $('reading-list-dialog').close();
      $('reading-list-items').replaceChildren();
      $('reading-list-actions').replaceChildren();
      $('reading-shelf-items').replaceChildren();
      shelfCovers.reset();
      resetShelfArtwork();
      if (libraryView === 'reading') libraryView = 'projects';
      welcomePlanet.finish();
      feedbackInboxGeneration++;
      workflowView++;
      $('workflow-dialog').close();
      for(const id of ['workflow-members','workflow-stages','workflow-queue'])$(id).replaceChildren();
      document.querySelector('#editor-preferences-dialog')?.close();
      $('feedback-inbox-dialog').close();$('feedback-inbox-list').replaceChildren();$('feedback-dialog').close();
      releaseNoticeCheckedFor='';releaseNoticeScheduledFor='';
      comments.stop();
      projectPresence?.stop();projectPresence=null;projectCollaboration?.stop();projectCollaboration=null;
      if(active){$('editor').src='about:blank';active=null;void releaseProjectLock();$('workspace').hidden=true;$('library').hidden=false;document.body.classList.remove('workspace-open');}
      if (!next) navigate('/', true);
      user=next;setTimeout(refresh,0);
    }else if(event==='USER_UPDATED'&&next){user=next;
    }
  });
  // The SDK exchanges PKCE codes once during initialization, including recovery links.
  const initialized=await cloud.auth.initialize();
  const {data,error}=await cloud.auth.getSession();
  currentSession=data.session||null;authError=initialized.error?.message||error?.message||'';user=currentSession?.user || null;
  if(authParams.has('code')&&!user&&!authError)authError='This sign-in link expired or was opened in a different browser. Start sign-in again here.';
}
if(isAuthReturn){
  if(authParams.get('error')==='access_denied')authError='Sign-in was cancelled or access was denied. You can try Google again or use email.';
  else if(authParams.has('error')||authParams.has('error_description')||authParams.has('error_code'))authError='Sign-in could not be completed. Please try again, or ask the project owner to check the login configuration.';
  const clean=new URL(location.href),fragment=new URLSearchParams(clean.hash.slice(1));
  const fields=['code','sb_flow_id','error','error_code','error_description','access_token','refresh_token','provider_token','provider_refresh_token','expires_in','expires_at','token_type','type'];
  fields.forEach(key=>{clean.searchParams.delete(key);fragment.delete(key);});
  if(fields.some(key=>authReturn.hash.includes(key+'=')))clean.hash=fragment.toString();
  history.replaceState(history.state,'',clean);
}
startupNoticeReady=!isAuthReturn;
await refresh();
async function restoreRoute() {
  const route = currentRoute(), parameters = new URLSearchParams(location.search), projectId = parameters.get('project'), sharedToken = parameters.get('share');
  if (route === '/' && (user || guestMode)) { navigate('/home', true); return; }
  if (route === '/reader' && sharedToken) { await openSharedReader(sharedToken); return; }
  if (!user && !guestMode && !['/','/pricing','/welcome'].includes(route)) { navigate('/', true); await refresh(); return; }
  if (route === '/pricing' || route === '/welcome') return;
  if (route === '/editor') {
    if (!projectId) { navigate('/home', true); status('Choose a project before opening the editor.'); return; }
    await openProject(projectId, false);
    if (!active) navigate('/home', true);
  } else if (route === '/reader' && projectId) {
    const edition = new URLSearchParams(location.search).get('edition') === 'translated' ? 'translated' : 'original';
    await openReader(projectId, edition, false);
    if (!readerOpen) navigate('/home', true);
  } else if (route === '/reader') {
    prepareReader('EPUB reader', 'STANDALONE EPUB');
    $('reader-chapter-title').textContent = 'Choose an EPUB to begin.';
    $('reader-status').textContent = 'Open an EPUB from this device';
  }
}
window.addEventListener('popstate', async () => {
  welcomePlanet.finish();
  if (active) await leave({ updateRoute:false });
  else if (readerOpen) leaveReader({ updateRoute:false });
  else { await restoreRoute(); await refresh(); }
});
await restoreRoute();
if(authError){showAuth();$('auth-message').textContent=authError;}
startupNoticeReady=true;
maybeShowStartupRelease();
