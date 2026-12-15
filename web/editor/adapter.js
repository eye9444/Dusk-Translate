/* Classic script intentionally shares the standalone editor's lexical state. */
let projectId = null;
let readyForSave = false;
let projectOpenPing = null;
let lastSnapshot = '';
let lastBusy = false;
let lastBulkReplacement = null;
let exportExcluded = [];
let canEdit = true;
let cloudProject = false;
let sourceLanguage='ja';
let targetLanguage='en';
const editorLanguageNames={ja:'Japanese',en:'English',vi:'Vietnamese',ru:'Russian',de:'German',es:'Spanish',it:'Italian',pt:'Portuguese',ko:'Korean','zh-Hans':'Simplified Chinese'};
globalThis.DuskCapabilities = {};
let quotaMeterState=null;
function renderQuotaMeter() {
  if(!quotaMeterState)return;
  let meter=document.getElementById('host-quota-meter');
  if(!meter){
    meter=document.createElement('span');meter.id='host-quota-meter';
    meter.className='host-quota-meter';
  }
  if(!meter.isConnected)providerFeedback.append(meter);
  const renderBar=(label,percent,title)=>{
    meter.replaceChildren();
    const track=document.createElement('span');track.className='quota-meter-track';track.setAttribute('role','progressbar');track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax','100');track.setAttribute('aria-valuenow',String(percent));track.setAttribute('aria-label',label);
    const fill=document.createElement('span');fill.className='quota-meter-fill';fill.style.width=`${percent}%`;track.append(fill);
    const text=document.createElement('span');text.className='quota-meter-label';text.textContent=label;meter.append(track,text);meter.title=title;
  };
  const q=quotaMeterState;
  if(q.local){renderBar('Local: no daily app limit',100,'Local projects have no app-imposed daily limit.');return;}
  if(q.readOnly){meter.textContent='Read-only project';meter.title='This project is read-only.';return;}
  if(q.unavailable){meter.textContent='Usage unavailable';meter.title='Retry before translating.';return;}
  if(q.unlimited){renderBar('Unlimited',100,'Teams access has no app-imposed daily cloud translation limit.');return;}
  const total=30000,remaining=Math.max(0,Math.min(total,Number(q.remaining)||0)),completed=Math.max(0,Number(q.completed)||total-remaining),reserved=Math.max(0,Number(q.reserved)||0),percent=Math.round((remaining/total)*100);
  const reset=q.resetAt?` Resets ${new Date(q.resetAt).toLocaleString('en-GB',{timeZone:'UTC',hour:'2-digit',minute:'2-digit',timeZoneName:'short'})}.`:'';
  renderBar(`${completed.toLocaleString()} / ${total.toLocaleString()} today · ${reserved.toLocaleString()} reserved · ${remaining.toLocaleString()} remaining`,percent,`Cloud translation usage.${reset}`);
}
setInterval(renderQuotaMeter,5000);
function setEntitlements(rights = {tier:'free',capabilities:{}}) {
  globalThis.DuskCapabilities = rights.capabilities || {};
  globalThis.DuskCustomInstructions = rights.capabilities?.customPrompt ? rights.customInstructions || '' : '';
  const importButton=document.getElementById('btn-import');
  if(importButton)importButton.hidden=cloudProject && rights.tier==='free';
  globalThis.DuskCanImportTranslation=!cloudProject || rights.tier!=='free';
  for(const [id,feature,label,required] of [
    ['host-consistency','consistency','Check consistency','Pro'],
    ['host-export-settings','exportSelection','Choose exported chapters','Pro'],
    ['host-custom-prompt','customPrompt','Edit prompt','Teams'],
    ['host-workflow','workflow','Review workflow','Teams'],
    ['host-ruby','rubyEdit','Ruby text','Pro'],
    ['host-selection-ruby','rubyEdit','Ruby','Pro'],
  ]){
    const button=document.getElementById(id);if(!button)continue;
    button.textContent=label;
    if(!rights.capabilities?.[feature]){
      const crown=document.createElement('span');
      crown.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6l5 5 4-7 4 7 5-5-2 13H5z" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
      crown.append(document.createTextNode(' '+required));crown.style.marginLeft='8px';button.append(crown);
    }
  }
}
const send = (type, extra = {}) => parent.postMessage({ type, projectId, ...extra }, location.origin);
let spellcheckEnabled = true;
let mtlEnabled = false, mtlAllowed = false, mtlCanManage = false;
const machineTranslationAvailable = () => canEdit && mtlAllowed && mtlEnabled;
setInterval(()=>{
  if (cloudProject && projectId && mtlEnabled && !document.hidden) send('editor:action',{action:'mtl-policy-read'});
},15000);
function setAccess(role = 'owner') {
  canEdit = role !== 'viewer';
  document.body.classList.toggle('view-only', !canEdit);
  document.getElementById('tl-out').contentEditable = canEdit && !busy ? 'true' : 'false';
  ['api-key','model-select','model-import','glossary','btn-tl','btn-abort','btn-import','btn-retry','btn-clear','load-btn','load-json-btn'].forEach(id => {
    const control = document.getElementById(id);
    if (control) control.disabled = !canEdit;
  });
  const status = document.getElementById('key-status');
  if (!canEdit) { status.textContent = 'Viewer access - read only'; status.className = 'key-status'; }
  renderMtlControls();
  workflowAction.hidden = !canEdit || !cloudProject;
  updateProviderSummary();
  renderChapterActions();
}
let needsReview = {};
let unfinished = {}, deletedChapters = [];
function snapshot() {
  const saved = { ...translations };
  if (busy && novel) {
    const text = Array.from(document.getElementById('tl-out').childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('');
    if (text) saved[novel.chapters[cur].id] = text + '…PARTIAL';
  }
  return { novel, sourceLanguage, targetLanguage, translations: saved, partialResumes, exportExcluded, needsReview, unfinished, deletedChapters, cur, glossary: document.getElementById('glossary').value, model: getModelVal(), style:'natural', spellcheck: spellcheckEnabled };
}
function emit(force = false) {
  const libraryButton = document.getElementById('host-library');
  if (libraryButton) libraryButton.disabled = busy;
  if (!canEdit || !readyForSave || !novel) return;
  const state = snapshot();
  const encoded = JSON.stringify(state);
  if (force || encoded !== lastSnapshot || lastBusy !== busy) {
    lastSnapshot = encoded; lastBusy = busy;
    renderChapterActions();
    send('editor:state', { snapshot: state, busy });
  }
}
function saveManualText() {
  if (busy || !novel) return;
  const out = document.getElementById('tl-out').cloneNode(true);
  out.querySelectorAll('.partial-badge,.cursor').forEach(n => n.remove());
  const value = out.textContent;
  const id = novel.chapters[cur].id;
  if (value.trim()) translations[id] = value;
  else delete translations[id];
  delete partialResumes[id];
  send('editor:text-edit',{chapterId:id,value});
  updateMark(cur, value); updateProg(); emit();
}

function restoreCaret(root,offset){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let remaining=offset,node;
  while((node=walker.nextNode())){if(remaining<=node.textContent.length){const range=document.createRange();range.setStart(node,remaining);range.collapse(true);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);return;}remaining-=node.textContent.length;}
}
const clearSearchHighlights = () => {
  if (findNavigator) findNavigator.hidden = true;
  if (!globalThis.CSS?.highlights) return;
  CSS.highlights.delete('dusk-find');
  CSS.highlights.delete('dusk-find-current');
};
function textRange(root, start, end) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0, startNode, endNode, startOffset, endOffset;
  while (walker.nextNode()) {
    const node = walker.currentNode, nodeEnd = offset + node.textContent.length;
    if (!startNode && start >= offset && start <= nodeEnd) { startNode = node; startOffset = start - offset; }
    if (end >= offset && end <= nodeEnd) { endNode = node; endOffset = end - offset; break; }
    offset = nodeEnd;
  }
  if (!startNode || !endNode) return null;
  const range = document.createRange(); range.setStart(startNode, startOffset); range.setEnd(endNode, endOffset); return range;
}
function createFindRegex(findText, caseSensitive, matchMode = 'substring') {
  const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match only complete Unicode words when requested, without changing substring search.
  const pattern = matchMode === 'word' ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])` : escaped;
  return new RegExp(pattern, caseSensitive ? 'gu' : 'giu');
}
function highlightSearchMatch({ findText, caseSensitive, matchMode, matchIndex, target = 'translation' }) {
  clearSearchHighlights();
  if (!findText) return;
  const root = target === 'source' ? document.getElementById('src-txt') : document.getElementById('tl-out');
  const regex = createFindRegex(findText, caseSensitive, matchMode);
  const matches = [];
  for (const match of root.textContent.matchAll(regex)) {
    const range = textRange(root, match.index, match.index + match[0].length);
    if (range) matches.push({ range, index: match.index });
  }
  if (!matches.length) return;
  const current = matches.find(match => match.index === matchIndex) || matches[0];
  // Navigate to the match without changing the document's visual text styling.
  const rootBox = root.getBoundingClientRect(), matchBox = current.range.getBoundingClientRect();
  root.scrollTop += matchBox.top - rootBox.top - (root.clientHeight / 2) + (matchBox.height / 2);
}
document.getElementById('tl-out').addEventListener('input', () => { clearSearchHighlights(); saveManualText(); });
document.getElementById('tl-out').addEventListener('paste', e => {
  e.preventDefault(); if (busy) return;
  if (!canEdit) return;
  const text = e.clipboardData.getData('text/plain');
  const selection = getSelection();
  if (selection.rangeCount) {
    const range = selection.getRangeAt(0); range.deleteContents();
    const node = document.createTextNode(text); range.insertNode(node); range.setStartAfter(node); range.collapse(true);
    selection.removeAllRanges(); selection.addRange(range); saveManualText();
  }
});
document.getElementById('glossary').addEventListener('input', () => emit());
document.getElementById('model-select').addEventListener('change', () => emit());
const keyInput = document.getElementById('api-key');
keyInput.type = 'password'; keyInput.autocomplete = 'off'; hidden = true;
toggleVis = function () { hidden = !hidden; keyInput.type = hidden ? 'password' : 'text'; document.getElementById('vis-btn').setAttribute('aria-label', hidden ? 'Show API key' : 'Hide API key'); };
document.getElementById('vis-btn').setAttribute('aria-label', 'Show API key');
document.getElementById('api-key').setAttribute('aria-label','AI provider API key');
document.getElementById('model-select').setAttribute('aria-label','AI provider model');
document.getElementById('src-txt').setAttribute('aria-label','Source text');
document.getElementById('tl-out').setAttribute('aria-label','Editable translation');
document.getElementById('glossary').setAttribute('aria-label','Glossary');
document.getElementById('btn-tl').setAttribute('aria-label','Translate current chapter');
document.getElementById('btn-prev').setAttribute('aria-label','Previous chapter');
document.getElementById('btn-next').setAttribute('aria-label','Next chapter');

const keyBar = document.querySelector('.key-bar');
const makeDisclosure = (label, className) => {
  const details = document.createElement('details'); details.className = `mobile-disclosure ${className}`;
  const summary = document.createElement('summary'); summary.textContent = label;
  const content = document.createElement('div'); content.className = 'mobile-disclosure-content';
  details.append(summary, content); return { details, content };
};
const [keyLabel, keyInputWrap, modelLabel, modelPicker, keyStatus] = Array.from(keyBar.children);
keyLabel.htmlFor='api-key'; modelLabel.htmlFor='model-select'; keyStatus.setAttribute('role','status');
const providerField = (className, label, control) => {
  const field=document.createElement('div'); field.className=`provider-field ${className}`; field.append(label,control); return field;
};
const providerDisclosure = makeDisclosure('Model settings', 'provider-disclosure');
const providerSummary = providerDisclosure.details.querySelector('summary');
const modelSummary = document.createElement('span');
modelSummary.className = 'model-summary';
providerSummary.append(modelSummary);
const keyGuide = document.createElement('a'); keyGuide.className='api-key-guide'; keyGuide.href='/guides/api-keys.html'; keyGuide.target='_blank'; keyGuide.rel='noopener'; keyGuide.textContent='Get an API key ↗';
const providerFeedback=document.createElement('div'); providerFeedback.className='provider-feedback'; providerFeedback.append(keyStatus,keyGuide);
const providerControls=document.createElement('div'); providerControls.className='provider-controls';
providerControls.append(providerField('provider-key-field',keyLabel,keyInputWrap),providerField('provider-model-field',modelLabel,modelPicker),providerFeedback);
providerDisclosure.content.append(providerControls);
function updateProviderSummary() {
  const model = document.getElementById('model-select');
  modelSummary.textContent = model.value ? model.selectedOptions[0]?.textContent : '';
  const blocked = canEdit && !isReady();
  providerDisclosure.details.classList.toggle('needs-setup', blocked);
  if (blocked) translateButton.title = `${keyStatus.textContent}. Open Model settings.`;
  else translateButton.removeAttribute('title');
  providerSummary.title = `${blocked ? keyStatus.textContent : modelSummary.textContent || 'Model settings'} (Alt+Shift+M)`;
  providerSummary.setAttribute('aria-label', blocked ? `Model settings: ${keyStatus.textContent}` : `Model settings${modelSummary.textContent ? `: ${modelSummary.textContent}` : ''}`);
}
const originalOnKeyInput = onKeyInput;
onKeyInput = function() { originalOnKeyInput(); updateProviderSummary(); };

// Yomitan reads ordinary selectable page text, so the source pane remains real
// Japanese DOM text rather than a canvas or custom rendering surface.
const sourceText=document.getElementById('src-txt');
sourceText.lang=sourceLanguage;sourceText.setAttribute('translate','no');
const showDictionary=()=>send('editor:dictionary');

const editorMenu = document.createElement('div'); editorMenu.className = 'host-menu-wrap';
const menuButton = document.createElement('button'); menuButton.id = 'host-menu'; menuButton.className = 'host-menu-button'; menuButton.type = 'button'; menuButton.setAttribute('aria-label','Open project navigation'); menuButton.setAttribute('aria-expanded','false');
for (let i=0;i<3;i++) menuButton.append(document.createElement('i'));
const navigationMenu = document.createElement('div'); navigationMenu.id = 'host-menu-popover'; navigationMenu.className = 'host-menu-popover'; navigationMenu.hidden = true;
const navigationAction = (id,label,action) => { const button=document.createElement('button'); button.id=id; button.type='button'; button.textContent=label; button.onclick=()=>{closePopover(menuButton,navigationMenu,navigationMenu.contains(document.activeElement));send('editor:action',{action});}; return button; };
navigationMenu.append(navigationAction('host-library','Back to library','library'),navigationAction('host-save','Save now','save'),navigationAction('host-backup','Project backup','backup'));
editorMenu.append(menuButton,navigationMenu);

const toolsWrap=document.createElement('div');toolsWrap.className='host-tools-wrap';
const toolMenu=document.createElement('div');toolMenu.id='host-tools-popover';toolMenu.className='host-menu-popover';toolMenu.hidden=true;
const closeToolMenu=()=>closePopover(dictionaryButton, toolMenu, toolMenu.contains(document.activeElement));
const menuAction = (id,label,action) => localMenuAction(id,label,()=>send('editor:action',{action}));
const localMenuAction = (id,label,action) => { const button=document.createElement('button'); button.id=id; button.type='button'; button.textContent=label; button.onclick=()=>{closeToolMenu();action();}; return button; };
const spellcheckAction=localMenuAction('host-spellcheck','',()=>{
  spellcheckEnabled = !spellcheckEnabled; document.getElementById('tl-out').spellcheck = spellcheckEnabled; updateSpellcheckAction(); emit();
  try { localStorage.setItem('dusk-editor-spellcheck',String(spellcheckEnabled)); } catch {}
});
const updateSpellcheckAction=()=>{spellcheckAction.textContent=`Spell check: ${spellcheckEnabled ? 'on' : 'off'}`;};
const undoFindReplace=localMenuAction('host-undo-find-replace','Undo last replace',()=>{
  if (!lastBulkReplacement || busy) return;
  Object.entries(lastBulkReplacement).forEach(([chapterId, value]) => {
    if (value === null) delete translations[chapterId]; else translations[chapterId]=value;
    const chapterIndex=novel.chapters.findIndex(ch=>ch.id===chapterId);
    if(chapterIndex>=0)updateMark(chapterIndex,translations[chapterId] || '');
  });
  const out=document.getElementById('tl-out'); out.textContent=translations[novel.chapters[cur].id] || '';
  lastBulkReplacement=null; undoFindReplace.disabled=true; updateProg(); emit(true); setStatus('Undid the last project-wide replacement.'); setTimeout(hideStatus,3000);
});
undoFindReplace.disabled=true; updateSpellcheckAction();
toolMenu.append(menuAction('host-chapters','Manage source chapters','chapters'),localMenuAction('host-dictionary','Japanese dictionary (Yomitan)',showDictionary),spellcheckAction,menuAction('host-images','EPUB images','images'),menuAction('host-find-replace','Find and replace','findReplace'),undoFindReplace,menuAction('host-consistency','Check consistency','consistency'),menuAction('host-export-settings','Choose exported chapters','exportSettings'));
toolMenu.append(menuAction('host-custom-prompt','Edit prompt','customPrompt'));
const workflowAction=localMenuAction('host-workflow','Review workflow',()=>send('editor:action',{action:'workflow'}));
workflowAction.className='btn workspace-button';
const editorIdentity = document.createElement('div'); editorIdentity.className = 'host-identity';
const editorHome = document.createElement('a'); editorHome.className = 'host-home-link'; editorHome.href = '/home'; editorHome.title = 'Return to DuskTranslate home'; editorHome.setAttribute('aria-label', 'Return to DuskTranslate home');
// Home belongs to the host application; navigating this iframe nests libraries
// and leaves every parent editor holding its project lock.
editorHome.target = '_top';
editorHome.onclick = event => {
  if(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)return;
  event.preventDefault();
  send('editor:action', {action:'library'});
};
const editorLogo = document.createElement('img'); editorLogo.src='/brand/dusk-mark.svg'; editorLogo.alt=''; editorLogo.width=30; editorLogo.height=30;
const editorTitle = document.createElement('div');
const editorBrand = document.createElement('span'); editorBrand.textContent='DuskTranslate';
const projectTitle = document.createElement('strong'); projectTitle.id='host-project-title'; projectTitle.textContent='Opening project';
editorHome.append(editorLogo);
editorTitle.append(editorBrand,projectTitle); editorIdentity.append(editorHome,editorTitle);
const saveStatus = document.createElement('span'); saveStatus.id='host-save-status'; saveStatus.className='host-save-status'; saveStatus.setAttribute('role','status'); saveStatus.textContent='Opening…';
keyBar.prepend(editorMenu,editorIdentity);
const legacyHeader = document.querySelector('header');
const headerActions = document.createElement('div'); headerActions.className='host-header-actions';
const glossaryButton = legacyHeader?.querySelector('.glossary-toggle'); const themeButton = document.getElementById('theme-btn');
function makePopoverButton(id, label, panel) {
  const trigger = document.createElement('button');
  trigger.id = id; trigger.type = 'button'; trigger.className = 'btn workspace-button'; trigger.textContent = label;
  trigger.setAttribute('aria-controls',panel.id);
  trigger.setAttribute('aria-expanded','false');
  trigger.onclick = () => togglePopover(trigger,panel);
  return trigger;
}
const dictionaryButton=makePopoverButton('host-tools','Tools',toolMenu);
const mtlToggle = localMenuAction('host-mtl-toggle','Enable machine translation',()=>{
  if (!canEdit || !mtlAllowed) return;
  mtlEnabled = !mtlEnabled;
  if (!mtlEnabled && busy) abortTranslation();
  renderMtlControls();
});
const mtlProjectToggle = localMenuAction('host-mtl-project','Disable machine translation for project',()=>{
  if (!mtlCanManage) return;
  mtlProjectToggle.disabled = true;
  send('editor:action',{action:'mtl-policy-write',allowed:!mtlAllowed});
});
mtlProjectToggle.hidden=true;
toolMenu.append(mtlToggle,mtlProjectToggle);
dictionaryButton.addEventListener('click',()=>{
  if (cloudProject && !toolMenu.hidden) send('editor:action',{action:'mtl-policy-read'});
});
toolsWrap.append(dictionaryButton,toolMenu);
headerActions.append(toolsWrap);
navigationMenu.append(navigationAction('host-feedback','Feedback','feedback'));
if (themeButton) {
  const themeAction = document.createElement('button');
  themeAction.type='button';
  themeAction.textContent='Switch theme';
  themeAction.onclick=()=>{themeButton.click();closePopover(menuButton,navigationMenu,true);};
  navigationMenu.append(themeAction);
  themeButton.hidden=true;
}
if (glossaryButton) {
  glossaryButton.setAttribute('aria-controls','glossary-bar');
  glossaryButton.setAttribute('aria-expanded',String(!document.getElementById('glossary-bar').classList.contains('collapsed')));
  glossaryButton.addEventListener('click',()=>glossaryButton.setAttribute('aria-expanded',String(glossaryButton.classList.contains('active'))));
  headerActions.append(glossaryButton);
}
const setupAndTools = document.createElement('div');
setupAndTools.className = 'workspace-header-controls';
setupAndTools.append(providerDisclosure.details, headerActions);
keyBar.append(saveStatus,setupAndTools);

// Search results stay navigable after the host's review dialog is dismissed.
const translationActions = document.querySelector('.pane:not(.pane-left) .pane-lbl .acts');
let linkedScrolling = false;
try { linkedScrolling = localStorage.getItem('dusk-linked-scrolling') === 'true'; } catch {}
const editorSource = document.getElementById('src-txt');
const editorTranslation = document.getElementById('tl-out');
let linkedScroll = DuskLinkedScroll(editorSource, editorTranslation, linkedScrolling);
function linkVisiblePanes(source = editorSource, translation = editorTranslation) {
  linkedScroll.destroy();
  linkedScroll = DuskLinkedScroll(source, translation);
  linkedScroll.setEnabled(linkedScrolling);
}
const linkedScrollButton = document.createElement('button');
linkedScrollButton.type = 'button';
linkedScrollButton.id = 'host-linked-scroll';
linkedScrollButton.className = 'pane-link-toggle';
linkedScrollButton.setAttribute('aria-label', 'Toggle group scrolling for the source and translation panes');
linkedScrollButton.title = 'Group scrolling: link source and translation panes';
linkedScrollButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/></svg>';
const updateLinkedScrollButton = () => {
  linkedScrollButton.setAttribute('aria-pressed', String(linkedScrolling));
  linkedScrollButton.classList.toggle('is-active', linkedScrolling);
};
linkedScrollButton.onclick = () => {
  linkedScrolling = !linkedScrolling;
  linkedScroll.setEnabled(linkedScrolling);
  try { localStorage.setItem('dusk-linked-scrolling', String(linkedScrolling)); } catch {}
  updateLinkedScrollButton();
};
updateLinkedScrollButton();
window.addEventListener('storage',event=>{
  if(event.key==='dusk-linked-scrolling'||event.key===null){
    try { linkedScrolling=localStorage.getItem('dusk-linked-scrolling')==='true'; } catch { return; }
    linkedScroll.setEnabled(linkedScrolling);updateLinkedScrollButton();
  }
  if(event.key==='dusk-editor-spellcheck'||event.key===null){
    try { spellcheckEnabled=localStorage.getItem('dusk-editor-spellcheck')!=='false'; } catch { return; }
    document.getElementById('tl-out').spellcheck=spellcheckEnabled;updateSpellcheckAction();emit();
  }
});
document.querySelector('.panes').append(linkedScrollButton);
document.addEventListener('dusk:chapter', () => {
  linkedScroll.reset();
  renderChapterActions();
});
const findNavigator = document.createElement('div'); findNavigator.id='host-find-navigator'; findNavigator.className='find-navigator'; findNavigator.hidden=true;
const findPrevious = document.createElement('button'); findPrevious.type='button'; findPrevious.className='btn sm'; findPrevious.textContent='←'; findPrevious.setAttribute('aria-label','Previous search match');
const findPosition = document.createElement('output'); findPosition.setAttribute('aria-live','polite');
const findNext = document.createElement('button'); findNext.type='button'; findNext.className='btn sm'; findNext.textContent='→'; findNext.setAttribute('aria-label','Next search match');
const findReview = document.createElement('button'); findReview.type='button'; findReview.className='btn sm'; findReview.textContent='Find'; findReview.setAttribute('aria-label','Return to find and replace');
findPrevious.onclick=()=>send('editor:findNavigate',{delta:-1});
findNext.onclick=()=>send('editor:findNavigate',{delta:1});
findReview.onclick=()=>send('editor:action',{action:findReview.dataset.reviewAction || 'findReview'});
findNavigator.append(findPrevious,findPosition,findNext,findReview);
translationActions?.prepend(findNavigator);
function updateFindNavigator({ position, total, reviewAction = 'findReview', reviewLabel = 'Find' }) {
  const hasNavigation = Number.isInteger(position) && Number.isInteger(total) && total > 0;
  findNavigator.hidden=!hasNavigation && !reviewAction;
  findPrevious.hidden=!hasNavigation; findPosition.hidden=!hasNavigation; findNext.hidden=!hasNavigation;
  findReview.dataset.reviewAction=reviewAction; findReview.textContent=reviewLabel;
  if (hasNavigation) findPosition.value=`${position} of ${total}`;
}
const controls = document.querySelector('.controls');
const chapterNavigation = document.createElement('div'); chapterNavigation.className='workspace-chapter-nav';
const translateActions = document.createElement('div'); translateActions.className='workspace-primary-actions';
const fileActions = document.createElement('div'); fileActions.className='workspace-file-actions';
const previousChapter = document.getElementById('btn-prev');
const nextChapter = document.getElementById('btn-next');
previousChapter.textContent='←';
nextChapter.textContent='→';
chapterNavigation.setAttribute('role','group');
chapterNavigation.setAttribute('aria-label','Chapter navigation');
chapterNavigation.append(previousChapter,nextChapter);
const translateButton = document.getElementById('btn-tl');
translateActions.append(translateButton,document.getElementById('btn-abort'));
const exportText = document.getElementById('btn-export');
exportText.textContent='Translation TXT';
exportText.onclick=()=>send('editor:action',{action:'exportTxt'});
const exportEpub = document.getElementById('btn-epub-export');
exportEpub.textContent='Translation EPUB';
const exportPanel = document.createElement('div'); exportPanel.id='host-export-panel'; exportPanel.className='host-menu-popover'; exportPanel.hidden=true;
const exportTrigger = makePopoverButton('host-exports','Export',exportPanel);
const exportWrap = document.createElement('div'); exportWrap.className='workspace-popover-wrap';
exportPanel.append(exportText,exportEpub,document.getElementById('host-export-settings'),document.getElementById('host-backup'));
exportWrap.append(exportTrigger,exportPanel);
exportPanel.addEventListener('click',e=>{if(e.target.closest('button'))closePopover(exportTrigger,exportPanel,true);});
const importButton = document.getElementById('btn-import');
const sourceExport = document.getElementById('btn-src-export');
const devLogExport = document.getElementById('btn-dev-log');
exportPanel.append(sourceExport,devLogExport);
toolMenu.prepend(importButton);
importButton.addEventListener('click',closeToolMenu);
const translationPanel = document.createElement('div'); translationPanel.id='host-translation-panel'; translationPanel.className='host-menu-popover'; translationPanel.hidden=true;
const translationMore = makePopoverButton('host-translation-more','More',translationPanel);
translationMore.setAttribute('aria-label','More translation actions');
const translationWrap = document.createElement('div'); translationWrap.className='workspace-popover-wrap';
const retryButton = document.getElementById('btn-retry');
const clearButton = document.getElementById('btn-clear');
clearButton.textContent='Clear translation';
for (const copy of document.querySelectorAll('.pane-lbl button[onclick^="copy"]')) {
  copy.setAttribute('aria-label', copy.closest('.pane-left') ? 'Copy source text' : 'Copy translation');
}
translationPanel.append(retryButton,clearButton);
translationWrap.append(translationMore,translationPanel);
translationActions.append(translationWrap);
translationPanel.addEventListener('click',e=>{if(e.target.closest('button'))closePopover(translationMore,translationPanel,true);});
const commentsQuick = document.createElement('button');
commentsQuick.type='button';commentsQuick.className='btn workspace-button';commentsQuick.id='host-chapter-comments';
commentsQuick.textContent='Comments';commentsQuick.hidden=true;
commentsQuick.onclick=()=>document.getElementById('host-comments')?.click();
fileActions.append(commentsQuick,workflowAction,exportWrap);
controls.prepend(chapterNavigation,translateActions);
controls.append(fileActions);

const chapterDisclosure = makeDisclosure('Chapter list', 'chapter-disclosure');
const chapterSidebar = document.querySelector('.sidebar'); chapterSidebar.before(chapterDisclosure.details); chapterDisclosure.content.append(chapterSidebar);
const editorLayout = document.querySelector('.layout');
const editorMain = editorLayout.querySelector(':scope > div'); editorMain.classList.add('editor-main');
const mobileQuery = matchMedia('(max-width: 850px)');
const syncChapterDisclosure = event => { chapterDisclosure.details.open = !event.matches; };
syncChapterDisclosure(mobileQuery); mobileQuery.addEventListener('change',syncChapterDisclosure);

const focusButton = document.createElement('button');
const focusTools = document.createElement('button');
const chapterToggle = document.createElement('button');
for (const button of [focusButton,focusTools,chapterToggle]) {
  button.type='button';
  button.className='btn workspace-button';
}
focusButton.id='host-focus-mode';
focusButton.textContent='Focus mode';
focusButton.setAttribute('aria-pressed','false');
focusTools.id='host-focus-tools';
focusTools.hidden=true;
setupAndTools.id='workspace-settings-and-tools';
fileActions.id='workspace-file-actions';
focusTools.setAttribute('aria-controls',`${setupAndTools.id} ${fileActions.id}`);
chapterToggle.id='host-chapter-sidebar';
chapterDisclosure.details.id='workspace-chapter-sidebar';
chapterToggle.setAttribute('aria-controls',chapterDisclosure.details.id);
const focusChapter = document.createElement('span');
focusChapter.className='workspace-focus-chapter';
focusChapter.hidden=true;
controls.append(focusChapter,chapterToggle,focusTools,focusButton);

function showFocusTools(show) {
  if(!show)closePopovers();
  document.body.classList.toggle('workspace-focus-tools',show);
  focusTools.setAttribute('aria-expanded',String(show));
  focusTools.textContent=show?'Hide tools':'Show tools';
}
function showChapterSidebar(show) {
  editorLayout.classList.toggle('workspace-no-chapters',!show);
  if(mobileQuery.matches)chapterDisclosure.details.open=show;
  chapterToggle.textContent=show?'Hide chapters':'Show chapters';
  chapterToggle.setAttribute('aria-expanded',String(show));
}
function updateFocusChapter() {
  const chapter=novel?.chapters?.[cur];
  focusChapter.textContent=chapter ? (chapter.title || `Chapter ${cur+1}`) : '';
  focusChapter.title=focusChapter.textContent;
}
let sidebarBeforeFocus;
focusButton.onclick=()=>{
  const enabled=!document.body.classList.contains('workspace-focus');
  if(enabled)sidebarBeforeFocus={shown:!editorLayout.classList.contains('workspace-no-chapters'),open:chapterDisclosure.details.open};
  document.body.classList.toggle('workspace-focus',enabled);
  showFocusTools(false);
  showChapterSidebar(!enabled && sidebarBeforeFocus.shown);
  if(!enabled && mobileQuery.matches)chapterDisclosure.details.open=sidebarBeforeFocus.open;
  focusButton.textContent=enabled?'Exit focus mode':'Focus mode';
  focusButton.setAttribute('aria-pressed',String(enabled));
  focusTools.hidden=focusChapter.hidden=!enabled;
  updateFocusChapter();
  document.dispatchEvent(new CustomEvent('dusk:focus-mode',{detail:enabled}));
};
focusTools.onclick=()=>showFocusTools(!document.body.classList.contains('workspace-focus-tools'));
chapterToggle.onclick=()=>showChapterSidebar(editorLayout.classList.contains('workspace-no-chapters'));
if(!mobileQuery.matches)showChapterSidebar(true);
mobileQuery.addEventListener('change',()=>{
  if(document.body.classList.contains('workspace-focus') || !mobileQuery.matches)showChapterSidebar(!editorLayout.classList.contains('workspace-no-chapters'));
});
document.addEventListener('dusk:chapter',updateFocusChapter);

function closePopover(trigger, panel, restoreFocus = false) {
  if (panel.hidden) return;
  panel.hidden = true;
  panel.style.maxHeight='';
  trigger.setAttribute('aria-expanded','false');
  if (restoreFocus) trigger.focus();
}
const popovers = [[menuButton,navigationMenu],[dictionaryButton,toolMenu],[exportTrigger,exportPanel],[translationMore,translationPanel]];
function closePopovers(restoreFocus = false) {
  for (const [trigger,panel] of popovers) closePopover(trigger,panel,restoreFocus);
}
menuButton.setAttribute('aria-controls',navigationMenu.id);
function togglePopover(trigger,panel) {
  const opening = panel.hidden;
  closePopovers();
  if (!opening) return;
  providerDisclosure.details.open=false;
  panel.hidden=false;
  const anchor=trigger.getBoundingClientRect();
  const below=innerHeight-anchor.bottom-12, above=anchor.top-12;
  const placeAbove=below<panel.offsetHeight && above>below;
  panel.style.maxHeight=`${Math.max(48,placeAbove ? above : below)}px`;
  panel.style.left=`${Math.max(8,Math.min(anchor.right-panel.offsetWidth,innerWidth-panel.offsetWidth-8))}px`;
  panel.style.top=`${placeAbove ? anchor.top-panel.offsetHeight-5 : anchor.bottom+5}px`;
  trigger.setAttribute('aria-expanded','true');
}
menuButton.onclick = () => togglePopover(menuButton,navigationMenu);
window.addEventListener('resize',()=>closePopovers());
providerDisclosure.details.addEventListener('toggle',()=>{
  if (!providerDisclosure.details.open) return;
  closePopovers();
  providerDisclosure.details.style.setProperty('--provider-top',`${providerSummary.getBoundingClientRect().bottom+7}px`);
});
document.addEventListener('click',event=>{
  for (const [trigger,panel] of popovers) {
    if (!trigger.contains(event.target) && !panel.contains(event.target)) closePopover(trigger,panel);
  }
  // The model importer returns the user to the key and model fields.
  if (!event.target.closest('#model-import-dialog') && !providerDisclosure.details.contains(event.target)) {
    providerDisclosure.details.open=false;
  }
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape' || event.defaultPrevented || document.querySelector('dialog[open]'))return;
  closePopovers(true);
  if(providerDisclosure.details.open){providerDisclosure.details.open=false;providerSummary.focus();}
});

const shortcuts = [
  ['ArrowLeft','←','Previous chapter','btn-prev'],
  ['ArrowRight','→','Next chapter','btn-next'],
  ['KeyF','F','Find and replace','host-find-replace'],
  ['KeyG','G','Glossary',glossaryButton],
  ['KeyD','D','Japanese dictionary','host-dictionary'],
  ['KeyC','C','Comments','host-comments'],
  ['KeyP','P','Edit prompt','host-custom-prompt'],
  ['KeyR','R','Review workflow','host-workflow'],
  ['KeyM','M','Model settings',providerSummary],
  ['KeyS','S','Check consistency','host-consistency'],
  ['KeyI','I','Book images','host-images'],
  ['KeyE','E','Export',exportTrigger],
  ['Slash','/','Keyboard shortcuts','host-shortcuts'],
];
const shortcutDialog = document.createElement('dialog');
shortcutDialog.className='model-import-dialog workspace-shortcuts';
shortcutDialog.setAttribute('aria-labelledby','workspace-shortcut-title');
const shortcutForm=document.createElement('form'); shortcutForm.method='dialog';
const shortcutTitle=document.createElement('h2'); shortcutTitle.id='workspace-shortcut-title'; shortcutTitle.textContent='Keyboard shortcuts';
const shortcutList=document.createElement('dl');
const dismissShortcuts=document.createElement('button'); dismissShortcuts.className='btn'; dismissShortcuts.textContent='Close';
shortcutForm.append(shortcutTitle,shortcutList,dismissShortcuts);shortcutDialog.append(shortcutForm);document.body.append(shortcutDialog);
const shortcutHelp=localMenuAction('host-shortcuts','Keyboard shortcuts',()=>{
  shortcutList.replaceChildren();
  for(const [,key,label,target] of shortcuts){
    const control=typeof target==='string'?document.getElementById(target):target;
    if (!control || control.hidden || control.closest('.provider-disclosure[hidden]')) continue;
    const row=document.createElement('div'), name=document.createElement('dt'), keys=document.createElement('dd');
    const hint=document.createElement('kbd');
    name.textContent=label;hint.textContent=`Alt + Shift + ${key}`;keys.append(hint);row.append(name,keys);shortcutList.append(row);
  }
  // The dialog restores focus to the element that was active when it opened.
  dictionaryButton.focus();
  shortcutDialog.showModal();
});
toolMenu.append(shortcutHelp);

document.addEventListener('keydown',event=>{
  if(!readyForSave || event.defaultPrevented || event.isComposing || event.repeat || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey)return;
  if(document.querySelector('dialog[open]') || event.target.isContentEditable || event.target.closest('input,textarea,select'))return;
  const shortcut=shortcuts.find(([code])=>code===event.code);
  if(!shortcut)return;
  const target=shortcut[3],control=typeof target==='string'?document.getElementById(target):target;
  if(!control || control.hidden || control.disabled || control.closest('.provider-disclosure[hidden]'))return;
  event.preventDefault();
  if(document.body.classList.contains('workspace-focus') && (setupAndTools.contains(control) || fileActions.contains(control)))showFocusTools(true);
  if (toolMenu.contains(control)) dictionaryButton.focus();
  else if (control===exportTrigger || control===providerSummary || control===glossaryButton) control.focus();
  control.click();
});
function labelShortcuts() {
  for (const [code,,label,target] of shortcuts) {
    const control=typeof target==='string'?document.getElementById(target):target;
    if(!control)continue;
    const key=code==='Slash'?'/':code.replace(/^Key/,'');
    control.setAttribute('aria-keyshortcuts',`Alt+Shift+${key}`);
    if(!control.title)control.title=`${label} (Alt+Shift+${key})`;
  }
}
window.addEventListener('DOMContentLoaded',()=>{
  const groups = [
    ['Chapters and files',['btn-import','host-chapters','host-images']],
    ['Translation',['host-mtl-toggle','host-mtl-project','host-custom-prompt','host-dictionary','host-spellcheck','host-ruby']],
    ['Review',['host-find-replace','host-undo-find-replace','host-consistency','host-comments']],
    ['', ['host-shortcuts']],
  ];
  for (const [label, ids] of groups) {
    const group=document.createElement('section');
    group.className='workspace-menu-group';
    if(label){
      const heading=document.createElement('h2');
      heading.textContent=label;
      group.append(heading);
    }
    group.append(...ids.map(id=>document.getElementById(id)).filter(Boolean));
    toolMenu.append(group);
  }
  labelShortcuts();
});

const failedTranslations = new Set();
function renderChapterActions() {
  const chapterId = novel?.chapters?.[cur]?.id;
  const lastChapter = (novel?.chapters?.length || 0) - 1;
  previousChapter.disabled = !chapterId || cur===0;
  nextChapter.disabled = !chapterId || cur>=lastChapter;
  translateButton.hidden = !machineTranslationAvailable() || busy;
  retryButton.hidden = !machineTranslationAvailable();
  const retryAvailable = machineTranslationAvailable() && chapterId && (failedTranslations.has(chapterId) || translations[chapterId]?.endsWith('…PARTIAL'));
  const retryContainer = retryAvailable ? translationActions : translationPanel;
  if (retryButton.parentElement !== retryContainer) {
    const hadFocus = document.activeElement === retryButton;
    retryContainer.insertBefore(retryButton, retryAvailable ? translationWrap : clearButton);
    if (hadFocus && !retryAvailable) translationMore.focus();
  }
  translationMore.hidden=!canEdit;
}

function renderMtlControls() {
  const enabled = machineTranslationAvailable();
  providerDisclosure.details.hidden = !enabled;
  if (!enabled) providerDisclosure.details.open = false;
  document.getElementById('host-custom-prompt').hidden = !enabled;
  mtlToggle.hidden = !canEdit;
  mtlToggle.disabled = !mtlAllowed;
  mtlToggle.textContent = !mtlAllowed ? 'Machine translation unavailable' : mtlEnabled ? 'Disable machine translation' : 'Enable machine translation';
  mtlProjectToggle.hidden = !mtlCanManage;
  mtlProjectToggle.disabled = false;
  mtlProjectToggle.textContent = mtlAllowed ? 'Disable machine translation for project' : 'Allow machine translation for project';
  renderChapterActions();
}

const selectedChapters = new Set();
let chapterSelection = false;
const chapterMenu = document.createElement('div');
chapterMenu.className='chapter-context-menu';chapterMenu.hidden=true;chapterMenu.setAttribute('role','menu');document.body.append(chapterMenu);
let chapterMenuAnchor;
function closeChapterMenu(restore=false){if(chapterMenu.hidden)return;chapterMenu.hidden=true;if(restore)chapterMenuAnchor?.focus();}
function openChapterMenu(event,row,id){
  chapterMenuAnchor=row;chapterMenu.replaceChildren();
  const ids=selectedChapters.has(id)?[...selectedChapters]:[id];
  const add=(label,run,disabled=false)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('role','menuitem');b.disabled=disabled;b.onclick=()=>{closeChapterMenu(true);run();};chapterMenu.append(b);};
  const act=(operation,removeImages=false)=>{if(!canEdit||busy||preparingTranslation)return;emit(true);send('editor:action',{action:'chapterActions',chapterIds:ids,operation,removeImages});};
  add('Mark unfinished',()=>act('incomplete'));
  add('Mark complete',()=>act('complete'),!ids.some(key=>translations[key]?.trim()));
  add(`Delete ${ids.length>1?'chapters':'chapter'}`,()=>act('delete'));
  if(epubZip)add('Delete with unused images',()=>act('delete',true));
  chapterMenu.append(document.createElement('hr'));
  add('Select chapters',()=>{chapterSelection=true;selectedChapters.add(id);renderList();});
  add('Select all chapters',()=>{chapterSelection=true;novel.chapters.forEach(ch=>selectedChapters.add(ch.id));renderList();});
  if(chapterSelection)add('Clear selection',()=>{chapterSelection=false;selectedChapters.clear();renderList();});
  chapterMenu.hidden=false;
  const bounds=row.getBoundingClientRect(),keyboard=event.type==='keydown';
  chapterMenu.style.left=Math.max(8,Math.min(keyboard?bounds.right:event.clientX,innerWidth-chapterMenu.offsetWidth-8))+'px';
  chapterMenu.style.top=Math.max(8,Math.min(keyboard?bounds.top:event.clientY,innerHeight-chapterMenu.offsetHeight-8))+'px';
  chapterMenu.querySelector('button:not(:disabled)')?.focus();
}
document.addEventListener('pointerdown',e=>{if(!chapterMenu.contains(e.target))closeChapterMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeChapterMenu(true);});
window.addEventListener('resize',()=>closeChapterMenu());
document.addEventListener('scroll',e=>{if(!chapterMenu.contains(e.target))closeChapterMenu();},true);
chapterMenu.onkeydown=e=>{
  const buttons=[...chapterMenu.querySelectorAll('button:not(:disabled)')],i=buttons.indexOf(document.activeElement);
  if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
  if(e.key==='Tab')closeChapterMenu();
};
// Imported chapter titles are text, never markup in the hosted application.
renderList = function () {
  closeChapterMenu();
  for(const id of selectedChapters)if(!novel.chapters.some(ch=>ch.id===id))selectedChapters.delete(id);
  const list = document.getElementById('ch-list'); list.replaceChildren();
  const namedChapters = novel.projectType === 'web-novel';
  novel.chapters.forEach((ch, i) => {
    const row = document.createElement('div'); row.id = 'ci' + i; row.className = 'ch-item'; row.tabIndex = 0; row.setAttribute('role','button');
    const id = document.createElement('div'); id.className = 'ch-id'; id.textContent = ch.id;
    const sourcePreview = ch.text.split('\n').find(line => line.trim().length > 2) || ch.id;
    const title = document.createElement('div'); title.className = 'ch-title'; title.lang=sourceLanguage; title.setAttribute('translate','no'); title.textContent = (namedChapters ? ch.title || sourcePreview : sourcePreview).slice(0,45);
    const meta = document.createElement('div'); meta.className = 'ch-meta'; meta.textContent = `${ch.jp_char_count || 0} chars `;
    const mark = document.createElement('span'); mark.id = 'ck' + i; meta.append(mark); row.append(id,title,meta);
    const openActions=event=>{
      if(!canEdit)return;
      event.preventDefault();event.stopPropagation();
      if(busy||preparingTranslation)return;
      openChapterMenu(event,row,ch.id);
    };
    if(canEdit){row.title='Right-click for chapter actions';row.setAttribute('aria-haspopup','menu');row.setAttribute('aria-keyshortcuts','Shift+F10');row.oncontextmenu=openActions;}
    if(canEdit&&chapterSelection){const check=document.createElement('input');check.type='checkbox';check.checked=selectedChapters.has(ch.id);check.setAttribute('aria-label',`Select ${ch.id}`);check.onclick=e=>e.stopPropagation();check.onchange=()=>{if(check.checked)selectedChapters.add(ch.id);else selectedChapters.delete(ch.id);};row.prepend(check);}
    row.onclick = () => selectCh(i);
    row.onkeydown = e => {
      if(e.target!==row)return;
      if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){openActions(e);return;}
      if(e.key==='Enter'||e.key===' '){e.preventDefault();selectCh(i);}
    };
    list.append(row);
    if (translations[ch.id]) updateMark(i, translations[ch.id]);
  });
};
const originalSelect = selectCh;
const originalInitUI = initUI;
initUI = function(){
  const importButton=document.getElementById('btn-import');if(importButton)importButton.textContent=novel?.projectType==='web-novel'?'Import source TXT':'Import translation TXT';
  if(novel?.chapters?.length){
    originalInitUI();
    exportEpub.disabled=!epubZip && novel.projectType!=='web-novel';
    renderChapterActions();
    return;
  }
  renderList();document.getElementById('empty-state').style.display='grid';document.getElementById('panes').style.display='none';
  const empty=document.getElementById('empty-state');empty.querySelector('#empty-text').textContent='This Web Novel has no chapters yet. Paste source text into a new chapter or import any TXT file.';
  const add=document.getElementById('load-btn'),source=document.getElementById('load-json-btn');add.disabled=!canEdit;source.disabled=!canEdit;add.onclick=()=>send('editor:action',{action:'chapters'});source.onclick=()=>document.getElementById('ti').click();
  ['btn-prev','btn-next','btn-export','btn-src-export','btn-epub-export','btn-tl','btn-retry','btn-clear'].forEach(id=>{const control=document.getElementById(id);if(control)control.disabled=true;});
  updateProg();
};
selectCh = function(i) { if (busy || preparingTranslation) return; clearSearchHighlights(); originalSelect(i); document.dispatchEvent(new Event('dusk:chapter')); emit(); };
const originalClear = clearTl;
clearTl = function() {
  if (!canEdit || busy || preparingTranslation) return;
  failedTranslations.delete(novel?.chapters?.[cur]?.id);
  originalClear();
  emit();
};
const originalImport = importTXT;
importTXT = async function(e) {
  if(novel?.projectType==='web-novel'){
    const file=e.target.files?.[0];e.target.value='';if(!file||!canEdit||busy)return;
    if(file.size>10*1024*1024){setStatus('Source TXT chapters must be 10 MB or smaller.');return;}
    const text=await file.text();if(!text.trim()){setStatus('That TXT file is empty.');return;}
    send('editor:sourceFile',{name:file.name,text});return;
  }
  if(globalThis.DuskCanImportTranslation===false){setStatus('Translated TXT import requires your own paid plan in cloud projects.');e.target.value='';return;}
  if (!canEdit || busy || preparingTranslation) { setStatus(canEdit ? 'Stop translation before importing text.' : 'Viewer access is read-only.'); e.target.value=''; return; }
  originalImport(e);
};
const originalMark = updateMark;
updateMark = function(i,text) { if (!text?.trim()) { const mark=document.getElementById('ck'+i); if(mark){mark.textContent='';mark.className='';} return; } originalMark(i,text); };
const originalRetry = retryTranslation;
retryTranslation = function() { if (machineTranslationAvailable() && !busy && isReady()) originalRetry(); };
const originalTranslate = translateCurrent;
const launchRequests = new Map();
function requestLaunch(action, values={}) {
  return new Promise((resolve,reject)=>{
    const requestId=crypto.randomUUID();
    const timer=setTimeout(()=>{launchRequests.delete(requestId);reject(new Error('Cloud services did not respond. Translation is paused; please retry.'));},45000);
    launchRequests.set(requestId,{resolve,reject,timer});
    send('editor:launch',{requestId,action,...values});
  });
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin || event.source!==parent || event.data?.type!=='host:launch')return;
  const pending=launchRequests.get(event.data.requestId);if(!pending)return;
  clearTimeout(pending.timer);launchRequests.delete(event.data.requestId);
  if(event.data.error)pending.reject(new Error(event.data.error));else pending.resolve(event.data.result);
});
let preparingTranslation=false;
let activeAttempt=null;
let spendingTimer;
const spendingInput=document.getElementById('api-key');
const showSpendingNotice=()=>{if(spendingInput.value.trim())requestLaunch('spending').then(result=>{if(!result.accepted){spendingInput.value='';onKeyInput();}}).catch(error=>setStatus(error.message));};
spendingInput.addEventListener('input',()=>{clearTimeout(spendingTimer);spendingTimer=setTimeout(showSpendingNotice,700);});
spendingInput.addEventListener('blur',()=>{clearTimeout(spendingTimer);showSpendingNotice();});
async function checkTranslationLease() {
  if(!activeAttempt || activeAttempt.unlimited)return;
  try { await requestLaunch('heartbeat',activeAttempt); }
  catch(error){abortCtrl?.abort();throw error;}
}
const originalOpenRouter=translateOpenRouter;
translateOpenRouter=async function(...args){await checkTranslationLease();return originalOpenRouter(...args);};
const originalAIStudio=translateAIStudio;
translateAIStudio=async function(...args){await checkTranslationLease();return originalAIStudio(...args);};
translateCurrent = async function(options) {
  if (!machineTranslationAvailable() || busy || preparingTranslation || !novel?.chapters?.[cur] || !isReady()) return;
  preparingTranslation=true;
  const chapterId=novel.chapters[cur].id;
  failedTranslations.delete(chapterId);
  const attemptId=crypto.randomUUID();
  let heartbeat,completed=false;
  const out = document.getElementById('tl-out'); out.contentEditable = 'false';
  try {
    emit(true);
    const reservation=await requestLaunch('reserve',{attemptId,chapterId});
    activeAttempt={attemptId,chapterId,unlimited:reservation.unlimited};
    if (!machineTranslationAvailable()) throw new Error('Machine translation is no longer enabled.');
    if(!reservation.unlimited)heartbeat=setInterval(()=>checkTranslationLease().catch(error=>setStatus(error.message)),60000);
    const promise = originalTranslate(options);emit();completed=await promise===true;
    if(completed)document.dispatchEvent(new CustomEvent('dusk:machine-translation',{
      detail:{projectId,chapterId,text:translations[chapterId]},
    }));
    emit(true);
    if(!reservation.unlimited)await requestLaunch(completed?'commit':'release',{attemptId,chapterId});
  } catch(error) {
    setStatus(error.message);
    if(activeAttempt && !activeAttempt.unlimited && !completed)requestLaunch('release',{attemptId,chapterId}).catch(()=>{});
  } finally {
    clearInterval(heartbeat);activeAttempt=null;preparingTranslation=false;
    if (!completed) failedTranslations.add(chapterId);
    if (!busy) out.contentEditable = 'true';
    renderChapterActions();
    emit();
  }
};
abortTranslation = function() {
  if (!busy) return;
  clearInterval(watchdog); abortCtrl?.abort();
  setStatus('Stopping and saving partial translation…');
};
const originalEndBusy = endBusy;
endBusy = function() { originalEndBusy(); document.getElementById('tl-out').contentEditable = canEdit && !preparingTranslation ? 'true' : 'false'; emit(); };
const originalUpdate = updateProg;
const originalCompletionMark=updateMark;
updateMark=function(index,text){originalCompletionMark(index,text);const mark=document.getElementById('ck'+index);if(mark&&unfinished[novel?.chapters[index]?.id]){mark.textContent=' Unfinished';mark.className='partial-mark';}else if(mark&&!text?.trim()){mark.textContent='';}};
updateProg = function() { originalUpdate();if(novel){const done=novel.chapters.filter(ch=>!unfinished[ch.id]&&translations[ch.id]?.trim()&&!translations[ch.id].endsWith('…PARTIAL')).length;document.getElementById('prog').textContent=`${done} / ${novel.chapters.length} translated`;}emit(); };
doEpubExport = function(){ if(busy)return;emit(true);send('editor:action',{action:'exportEpub'}); };

function checkNovel(value) {
  if (!Array.isArray(value?.chapters) || (!value.chapters.length && value.projectType !== 'web-novel')) throw new Error('This file has no readable chapters.');
  const ids = new Set();
  for (const ch of value.chapters) {
    if (typeof ch.id !== 'string' || typeof ch.text !== 'string' || ids.has(ch.id) || ['__proto__','constructor','prototype'].includes(ch.id)) throw new Error('Invalid or duplicate chapter identifiers.');
    ids.add(ch.id);
  }
  return value;
}
async function parseEpub(blob) {
  epubZip = await JSZip.loadAsync(blob);
  const expanded = Object.values(epubZip.files).reduce((n, f) => n + (f._data?.uncompressedSize || 0), 0);
  if (expanded > 500 * 1024 * 1024) throw new Error('Expanded EPUB exceeds 500 MB. Please use a smaller book.');
  const xml = value => new DOMParser().parseFromString(value, 'application/xml');
  const container = epubZip.file('META-INF/container.xml');
  if (!container) throw new Error('EPUB container is missing.');
  const opfPath = xml(await container.async('string')).getElementsByTagName('rootfile')[0]?.getAttribute('full-path');
  if (!opfPath || !epubZip.file(opfPath)) throw new Error('EPUB package could not be found.');
  const opf = xml(await epubZip.file(opfPath).async('string'));
  const items = new Map(Array.from(opf.getElementsByTagName('item')).map(n => [n.getAttribute('id'), n]));
  const chapters = [];
  for (const ref of opf.getElementsByTagName('itemref')) {
    const id = ref.getAttribute('idref'); const item = items.get(id);
    if (!item || !/html/.test(item.getAttribute('media-type') || '')) continue;
    const base = new URL(opfPath, 'https://book.invalid/');
    const path = decodeURIComponent(new URL(item.getAttribute('href'), base).pathname.slice(1));
    const file = epubZip.file(path); if (!file) continue;
    // Kobo EPUBs commonly contain XML-valid self-closing script elements. HTML
    // parsing treats those as unclosed scripts and swallows the chapter body.
    const doc = new DOMParser().parseFromString(await file.async('string'), 'application/xhtml+xml');
    if (doc.querySelector('parsererror')) throw new Error(`Invalid XHTML in ${path}.`);
    const body = doc.querySelector('body'); if (!body) continue;
    doc.querySelectorAll('script,style,rt,rp').forEach(n => n.remove());
    doc.querySelectorAll('img').forEach(n => n.replaceWith(document.createTextNode(n.alt || '')));
    doc.querySelectorAll('br').forEach(n => n.replaceWith(document.createTextNode('\n')));
    doc.querySelectorAll('p,h1,h2,h3,h4,div,li').forEach(n => n.append(document.createTextNode('\n\n')));
    const text = body.textContent.replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
    if (!text) continue;
    const title=(body.querySelector('h1,h2,h3')?.textContent||`Section ${chapters.length+1}`).replace(/\s+/g,' ').trim().slice(0,100);
    chapters.push({ id, title, xhtmlPath: path, text, jp_char_count: Array.from(text).length });
  }
  return checkNovel({ chapters, _epubOpfPath: opfPath, _epubOpfDir: opfPath.slice(0,opfPath.lastIndexOf('/')+1) });
}
// Handle typical EPUBs without a publisher-specific .main element too.
const legacyInject = injectTranslation;
injectTranslation = function(original, translated) {
  if (original.includes('<div class="main">')) return legacyInject(original, translated);
  const doc = new DOMParser().parseFromString(original, 'application/xhtml+xml');
  const body = doc.getElementsByTagName('body')[0];
  if (!body || doc.getElementsByTagName('parsererror').length) throw new Error('Invalid XHTML chapter during export.');
  body.replaceChildren();
  for (const block of translated.split(/\n\n+/)) {
    const p = doc.createElementNS('http://www.w3.org/1999/xhtml','p'); p.textContent = block; body.append(p);
  }
  body.setAttribute('style','writing-mode:horizontal-tb;direction:ltr');
  return new XMLSerializer().serializeToString(doc);
};

window.addEventListener('message', async e => {
  if (e.origin !== location.origin || e.source !== parent) return;
  if(e.data.type==='host:quota' && e.data.projectId===projectId){quotaMeterState=e.data.quota;renderQuotaMeter();return;}
  if(e.data.type==='host:entitlements' && e.data.projectId===projectId){setEntitlements(e.data.entitlements);return;}
  if(e.data.type==='host:mtl-policy' && e.data.projectId===projectId){
    mtlAllowed=e.data.policy?.allowed===true;
    mtlCanManage=e.data.policy?.canManage===true;
    if (!mtlAllowed && busy) abortTranslation();
    renderMtlControls();
    return;
  }
  if (e.data.type === 'host:flush') { emit(true); send('editor:flushed'); return; }
  if (e.data.type === 'host:theme') { document.body.classList.toggle('eclipse', e.data.theme === 'eclipse'); return; }
  if (e.data.type === 'host:status') { saveStatus.textContent=e.data.message || ''; return; }
  if (e.data.type === 'host:sharedText') {
    if(!novel||typeof e.data.value!=='string')return;
    const chapterIndex=novel.chapters.findIndex(chapter=>chapter.id===e.data.chapterId);
    if(chapterIndex<0)return;
    if(e.data.value)translations[e.data.chapterId]=e.data.value;else delete translations[e.data.chapterId];
    updateMark(chapterIndex,e.data.value);updateProg();
    if(chapterIndex===cur&&!busy){
      const out=document.getElementById('tl-out');
      if(out.textContent!==e.data.value){
        const selection=getSelection(),focused=document.activeElement===out&&selection.rangeCount;
        const offset=focused?Math.min(selection.focusOffset,e.data.value.length):0;
        out.textContent=e.data.value;if(focused)restoreCaret(out,offset);
      }
    }
    return;
  }
  if (e.data.type === 'host:clearFind') { clearSearchHighlights(); return; }
  if (e.data.type === 'host:exportSettings') {
    if(!globalThis.DuskCapabilities.exportSelection)return;
    const ids = new Set(novel?.chapters.map(chapter => chapter.id));
    exportExcluded = [...new Set(Array.isArray(e.data.exportExcluded) ? e.data.exportExcluded : [])].filter(id => ids.has(id));
    emit(true); setStatus(`${exportExcluded.length} chapter${exportExcluded.length === 1 ? '' : 's'} excluded from final exports.`); setTimeout(hideStatus, 3000);
    return;
  }
  if (e.data.type === 'host:chapters') {
    if(!canEdit||busy)return;
    novel=checkNovel(e.data.novel);translations=e.data.translations||{};partialResumes=e.data.partialResumes||{};exportExcluded=e.data.exportExcluded||[];needsReview=e.data.needsReview||{};
    unfinished=e.data.unfinished||{};deletedChapters=e.data.deletedChapters||[];
    cur=Math.min(cur,Math.max(0,novel.chapters.length-1));
    initUI();if(novel.chapters.length)originalSelect(cur);emit(true);document.dispatchEvent(new Event('dusk:chapter'));return;
  }
  if (e.data.type === 'host:findFocus') {
    if (busy || !novel) return;
    const chapterIndex = Math.max(0, Math.min(novel.chapters.length - 1, Number(e.data.chapterIndex) || 0));
    if (chapterIndex !== cur) selectCh(chapterIndex);
    requestAnimationFrame(() => {
      highlightSearchMatch(e.data);
      updateFindNavigator(e.data);
    });
    return;
  }
  if (e.data.type === 'host:findReplace') {
    const { findText, replaceText, caseSensitive, matchMode } = e.data;
    if (!findText || !replaceText) return;
    const regex = createFindRegex(findText, caseSensitive, matchMode);

    let replacedCount = 0;
    const previous = {};
    Object.keys(translations).forEach(chapterId => {
      const original = translations[chapterId];
      if (original.endsWith('…PARTIAL')) return; // Skip currently translating chapters

      const replaced = original.replace(regex, () => replaceText);
      if (replaced !== original) {
        previous[chapterId]=original;
        if (replaced) translations[chapterId] = replaced; else delete translations[chapterId];
        replacedCount++;
        const chapterIndex = novel.chapters.findIndex(ch => ch.id === chapterId);
        if (chapterIndex >= 0) {
          updateMark(chapterIndex, replaced);
        }
      }
    });

    if (!busy) {
      const current=translations[novel.chapters[cur].id];
      document.getElementById('tl-out').textContent = current?.endsWith('…PARTIAL') ? current.slice(0,-8) : (current || '');
    }

    if (replacedCount) { lastBulkReplacement=previous; undoFindReplace.disabled=false; }
    updateProg();
    emit(true);
    setStatus('✓ Replaced text in ' + replacedCount + ' chapters');
    setTimeout(hideStatus, 3000);
    return;
  }
  if (e.data.type !== 'host:open' || projectId) return;
  clearInterval(projectOpenPing);
  projectOpenPing = null;
  projectId = e.data.project.id;
  try {
    const p = e.data.project;
    cloudProject=p.storage!=='local' && p.owner!=='guest';mtlAllowed=!cloudProject;setEntitlements(p.entitlements);
    setAccess(p.accessRole);
    projectTitle.textContent = p.title;
    projectTitle.title = p.title;
    keyInput.value = ''; translations = {}; partialResumes = {}; exportExcluded = []; needsReview={}; cur = 0; epubZip = null; devLog = []; window._plainTextRetryChapter = null;
    unfinished=p.snapshot?.unfinished||{};deletedChapters=p.snapshot?.deletedChapters||[];
    restoreRememberedProviderSettings();
    sourceLanguage=p.snapshot?.sourceLanguage||'ja';targetLanguage=p.snapshot?.targetLanguage||'en';
    sourceText.lang=sourceLanguage;document.getElementById('tl-out').lang=targetLanguage;
    const sourceName=editorLanguageNames[sourceLanguage]||sourceLanguage,targetName=editorLanguageNames[targetLanguage]||targetLanguage;
    const subtitle=editorIdentity.querySelector('span');if(subtitle)subtitle.title=`${sourceName} to ${targetName}`;
    const glossary=document.getElementById('glossary');glossary.placeholder=`One entry per line, format: ${sourceName} = ${targetName}`;
    const glossaryHint=document.querySelector('.glossary-hint');if(glossaryHint)glossaryHint.innerHTML=`One entry per line<br>${sourceName} = ${targetName}`;
    const dictionaryAction=document.getElementById('host-dictionary');if(dictionaryAction)dictionaryAction.hidden=sourceLanguage!=='ja';
    if (p.snapshot) {
      novel = checkNovel(p.snapshot.novel); translations = p.snapshot.translations || {}; partialResumes = p.snapshot.partialResumes || {}; needsReview=p.snapshot.needsReview||{}; exportExcluded = (p.snapshot.exportExcluded || []).filter(id => novel.chapters.some(chapter => chapter.id === id));
      if (p.fileName.toLowerCase().endsWith('.epub')) epubZip = await JSZip.loadAsync(p.file);
    } else if (p.fileName.toLowerCase().endsWith('.epub')) novel = await parseEpub(p.file);
    else if (p.fileName.toLowerCase().endsWith('.json')) novel = checkNovel(JSON.parse(await p.file.text()));
    else { const text = await p.file.text(); novel = checkNovel({ chapters:[{id:'chapter-1',text,jp_char_count:(text.match(/[\u3040-\u9fff]/g)||[]).length}] }); }
    document.getElementById('glossary').value = p.snapshot?.glossary || '';
    restoreModelSelection(p.snapshot?.model);
    if (p.snapshot?.spellcheck === false) {
      spellcheckEnabled = false;
      document.getElementById('tl-out').spellcheck = false;
    } else {
      spellcheckEnabled = true;
      document.getElementById('tl-out').spellcheck = true;
    }
    try { const saved=localStorage.getItem('dusk-editor-spellcheck');if(saved!==null)spellcheckEnabled=saved!=='false';else localStorage.setItem('dusk-editor-spellcheck',String(spellcheckEnabled)); } catch {}
    document.getElementById('tl-out').spellcheck=spellcheckEnabled;
    updateSpellcheckAction();
    initUI(); if(novel.chapters.length)originalSelect(Math.max(0, Math.min(novel.chapters.length-1,p.snapshot?.cur || 0)));
    onKeyInput(); setAccess(p.accessRole); readyForSave = true; emit(true); document.dispatchEvent(new Event('dusk:chapter')); send('editor:loaded');
  } catch(err) { send('editor:error', { message: err.message }); }
});
// Prevent legacy drop handlers from replacing the active project's original book.
window.addEventListener('drop', e => { e.preventDefault(); e.stopImmediatePropagation(); hideStatus(); }, true);
document.addEventListener('keydown', e => { if(e.ctrlKey && e.shiftKey && e.code === 'KeyD'){ e.preventDefault(); toggleDevMode(); } });
setInterval(() => emit(), 5000);
window.addEventListener('pagehide', () => { clearInterval(projectOpenPing); emit(true); });
// Keep requesting the project until the parent acknowledges it. This covers a
// direct editor-route reload while the host is still restoring authentication.
const requestProject = () => { if (!projectId) send('editor:ready'); };
renderMtlControls();
requestProject();
projectOpenPing = setInterval(requestProject, 5000);
