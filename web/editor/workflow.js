/* Review shares the editor chapter selection and leaves the saved draft in the translation pane. */
(() => {
  const source = document.getElementById('src-txt');
  const translation = document.getElementById('tl-out');
  const sourceLabel = source.previousElementSibling;
  const translationLabel = translation.previousElementSibling;
  const stages = {translator:'Translation',proofreader:'Proof-reading',qc:'Quality check',lead:'Lead review',published:'Published'};
  const order = Object.keys(stages);
  const bar = document.createElement('section');
  bar.className = 'editor-review-bar';
  bar.setAttribute('aria-label','Chapter review');
  bar.hidden = true;
  document.querySelector('.controls').after(bar);

  function button(label, run) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'btn workspace-button';
    control.textContent = label;
    control.onclick = run;
    return control;
  }
  function reference(pane, label) {
    const text = document.createElement('div');
    text.className = pane.className + ' editor-review-reference';
    text.tabIndex = 0;
    text.setAttribute('aria-label',label);
    text.hidden = true;
    pane.after(text);
    return text;
  }
  const baseView = reference(source,'Base machine translation');
  const diffView = reference(translation,'Translation changes');
  const sourceSwitch = button('Show base MTL',()=>toggleBase(baseView.hidden));
  const diffSwitch = button('Show changes',()=>void toggleDiff(diffView.hidden));
  const revisionPicker = document.createElement('select');
  revisionPicker.className = 'editor-review-version';
  revisionPicker.setAttribute('aria-label','Compare with revision');
  revisionPicker.hidden = true;
  revisionPicker.onchange = () => void toggleDiff(true);
  sourceSwitch.hidden = diffSwitch.hidden = true;
  sourceLabel.querySelector('.acts').prepend(sourceSwitch);
  translationLabel.querySelector('.acts').prepend(revisionPicker,diffSwitch);
  let reviewing = false, request = 0, info, baseDraft = '', comparisonRequest = 0;
  let acceptedHandoff;
  let diffModule;
  const machineVersions = new Map();
  let machineProject;
  const originalSourceLabel = document.getElementById('src-pane-title');
  const sourceCount = document.getElementById('src-cnt');
  const referenceLabel = document.createElement('span');
  referenceLabel.className = 'editor-reference-label';
  referenceLabel.textContent = 'Base MTL';
  referenceLabel.hidden = true;
  sourceLabel.prepend(referenceLabel);
  const chapterId = () => novel?.chapters?.[cur]?.id;

  function toggleBase(show) {
    if (show) baseView.textContent = baseDraft || 'No base machine translation was saved for this chapter.';
    source.hidden = show;
    referenceLabel.hidden = !show;
    originalSourceLabel.hidden = sourceCount.hidden = show;
    baseView.hidden = !show;
    sourceSwitch.textContent = show ? 'Show source' : 'Show base MTL';
    sourceSwitch.setAttribute('aria-pressed',String(show));
    sourceLabel.classList.toggle('showing-review-reference',show);
    linkVisiblePanes(show ? baseView : source, diffView.hidden ? translation : diffView);
  }
  async function toggleDiff(show) {
    const comparison = ++comparisonRequest;
    if (show) {
      diffModule ||= import('./workflow-diff.js');
      let revisionDiff;
      try { ({revisionDiff} = await diffModule); }
      catch {
        diffModule = undefined;
        if (comparison === comparisonRequest) diffSwitch.textContent = 'Retry changes';
        return;
      }
      if (comparison !== comparisonRequest || !reviewing) return;
      const working = translations[chapterId()] || '';
      const revisions = info?.revisions || [];
      const previous = revisionPicker.value
        ? revisions.find(revision=>String(revision.revision_number)===revisionPicker.value)
        : revisions[0]?.translation===working ? revisions[1] : revisions[0];
      const rows = revisionDiff(previous?.translation ?? baseDraft,working);
      diffView.replaceChildren();
      if (!rows || !rows.some(([kind])=>kind!=='unchanged')) {
        diffView.textContent = rows ? 'No changes from the previous version.' : 'This chapter is too long for the line comparison.';
      } else for (const [kind,line] of rows) {
        const row = document.createElement('div');
        row.className = 'editor-review-line ' + kind;
        const marker = document.createElement('span');
        marker.textContent = kind==='added'?'+':kind==='removed'?'−':' ';
        if(kind!=='unchanged')marker.setAttribute('aria-label',kind);
        const text = document.createElement('span');
        text.textContent = line;
        row.append(marker,text);
        diffView.append(row);
      }
    }
    translation.hidden = show;
    diffView.hidden = !show;
    revisionPicker.hidden = !show || revisionPicker.options.length < 3;
    diffSwitch.textContent = show ? 'Edit translation' : 'Show changes';
    diffSwitch.setAttribute('aria-pressed',String(show));
    translationLabel.classList.toggle('showing-review-reference',show);
    linkVisiblePanes(baseView.hidden ? source : baseView, show ? diffView : translation);
    if(!show && document.activeElement===diffView)diffSwitch.focus();
  }
  function clearReferences() {
    toggleBase(false);
    void toggleDiff(false);
    sourceSwitch.hidden = diffSwitch.hidden = true;
    revisionPicker.replaceChildren();
    baseView.replaceChildren();
    diffView.replaceChildren();
  }
  function close() {
    reviewing = false;
    request++;
    info = undefined;
    acceptedHandoff = undefined;
    clearReferences();
    bar.hidden = true;
    bar.replaceChildren();
  }
  function read() {
    clearReferences();
    info = undefined;
    if (!reviewing || !chapterId()) return close();
    render('Loading chapter review…');
    send('editor:review-read',{chapterId:chapterId(),request:++request});
  }
  function handoffKey() {
    return JSON.stringify([projectId,chapterId(),info.row.current_revision]);
  }
  function needsHandoffChoice() {
    return info?.row?.current_revision > 0 && acceptedHandoff !== handoffKey();
  }
  function chooseHandoff(useRevision) {
    if (!info?.handoff || busy || preparingTranslation || !needsHandoffChoice()) return;
    const working = translations[chapterId()] || '';
    if (useRevision) {
      if (working && working !== info.handoff.translation && !confirm('Replace the working draft with the handoff revision?')) return;
      void toggleDiff(false);
      translation.textContent = info.handoff.translation;
      translation.dispatchEvent(new Event('input',{bubbles:true}));
    }
    acceptedHandoff = handoffKey();
    render();
  }
  function action(operation,extra={}) {
    if (busy || preparingTranslation || !info) return;
    if (operation !== 'claim' && needsHandoffChoice()) return;
    const text = translations[chapterId()] || '';
    if (['submit','publish'].includes(operation) && (unfinished[chapterId()] || !text.trim() || text.endsWith('…PARTIAL'))) {
      render('Finish the working translation before handing it off.');
      return;
    }
    const revision = info.row?.current_revision ?? 0;
    const coverStage = info.roles.includes('lead') && !info.roles.includes(info.row?.stage||'translator');
    const payload = {translation:text,baseMtl:baseDraft,coverStage,expectedRevision:revision,...extra};
    render('Saving review action…',true);
    info = undefined;
    send('editor:review-action',{chapterId:chapterId(),request:++request,operation,payload});
  }
  function render(message='',pending=false) {
    bar.hidden = false;
    bar.replaceChildren();
    const status = document.createElement('span');
    status.className = 'editor-review-status';
    status.setAttribute('role','status');
    const stage = info?.row?.stage || 'translator';
    const summary=document.createElement('span');
    summary.className='editor-review-summary';
    summary.textContent=message || (info?.config.enabled?stages[stage]:'Staged review is off.');
    status.textContent = message || (info?.config.enabled
      ? `${stages[stage]} · Your roles: ${info.roles.map(role=>stages[role]).join(', ') || 'Unassigned'}`
      : 'Staged review is off.');
    bar.append(status,summary,reviewDisclosure);
    if(!message && info?.revisions[0]?.note){
      const note=document.createElement('p');
      note.className='editor-review-note';
      note.textContent='Handoff note: '+info.revisions[0].note;
      bar.append(note);
    }
    if(info?.config.enabled && !pending){
      const assigned = info.roles.includes(stage);
      const covering = !assigned && info.roles.includes('lead');
      const mine = !info.row?.claimed_by || info.row.claimed_by===info.accountId;
      const canAct = mine && (assigned || covering) && stage!=='published';
      if(stage==='qc' || info.roles.includes('qc') || info.roles.includes('lead'))sourceSwitch.hidden=false;
      diffSwitch.hidden=false;
      if(canAct){
        if(!info.row?.claimed_by)bar.append(button('Claim chapter',()=>action('claim')));
        const enabled = key=>key==='proofreader'?info.config.proofreader_enabled:key==='qc'?info.config.qc_enabled:true;
        if(needsHandoffChoice()){
          status.append(info.handoff?' · Choose which text to use before handing off.':' · The current handoff is not available. Refresh review.');
          if(info.handoff){
            bar.append(button('Load handoff revision',()=>chooseHandoff(true)));
            if(translations[chapterId()]?.trim())bar.append(button('Keep working draft instead',()=>chooseHandoff(false)));
          }
        }else{
          const next = order.slice(order.indexOf(stage)+1).find(enabled);
          const label = stage==='lead'?'Publish chapter':`Send to ${stages[next]}`;
          const advance=button(covering?`Cover stage and ${label.toLowerCase()}`:label,()=>action(stage==='lead'?'publish':'submit'));
          advance.classList.add('primary');
          bar.append(advance);
          const earlier = order.slice(0,order.indexOf(stage)).filter(enabled);
          if(earlier.length)bar.append(button('Send back…',()=>showReturn(earlier)));
        }
        if(stage==='translator' && !info.revisions.some(revision=>revision.base_mtl))bar.append(button('Set base MTL…',showBaseInput));
      } else if(!mine && stage!=='published') status.append(' · Claimed by another teammate');
    }
    if(!pending)bar.append(button('Refresh review',read));
    bar.append(button('Close review',close));
  }
  function smallDialog(title) {
    const dialog = document.createElement('dialog');
    dialog.className='model-import-dialog workspace-shortcuts';
    const form = document.createElement('form');
    form.method='dialog';
    const heading = document.createElement('h2');
    heading.textContent=title;
    dialog.setAttribute('aria-label',title);
    form.append(heading);
    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    return {dialog,form};
  }
  function showReturn(earlier) {
    const {dialog,form}=smallDialog('Send chapter back');
    const stage = document.createElement('select');
    stage.setAttribute('aria-label','Return to stage');
    for(const key of earlier)stage.append(new Option(stages[key],key));
    const note = document.createElement('textarea');
    note.required=true;note.placeholder='Describe the changes needed';note.setAttribute('aria-label','Revision note');
    const submit=document.createElement('button');
    submit.className='btn primary';submit.textContent='Send back';
    form.append(stage,note,submit,button('Cancel',()=>dialog.close()));
    form.onsubmit=event=>{
      event.preventDefault();
      if(!note.value.trim())return;
      dialog.close();
      action('return',{targetStage:stage.value,note:note.value});
    };
    dialog.showModal();
  }
  function showBaseInput() {
    const {dialog,form}=smallDialog('Base machine translation');
    const text=document.createElement('textarea');
    text.value=baseDraft||translations[chapterId()]||'';
    text.setAttribute('aria-label','Base machine translation');
    const save=document.createElement('button');
    save.className='btn primary';save.textContent='Use as base MTL';
    form.append(text,save,button('Cancel',()=>dialog.close()));
    form.onsubmit=()=>{baseDraft=text.value;};
    dialog.showModal();
  }

  const review = button('Review chapter',()=>{
    if (!cloudProject || !canEdit || !chapterId()) return;
    reviewing=true;read();
  });
  review.id='host-review-chapter';
  review.hidden=true;
  document.getElementById('host-workflow').before(review);
  const reviewDisclosure=button('',()=>minimiseReview(!bar.classList.contains('is-minimised')));
  reviewDisclosure.classList.add('editor-review-disclosure');
  function minimiseReview(minimised) {
    bar.classList.toggle('is-minimised',minimised);
    reviewDisclosure.textContent=minimised?'Expand review':'Minimise review';
    reviewDisclosure.setAttribute('aria-expanded',String(!minimised));
  }
  minimiseReview(false);
  let reviewBeforeFocus=false;
  document.addEventListener('dusk:focus-mode',({detail:enabled})=>{
    if(enabled)reviewBeforeFocus=bar.classList.contains('is-minimised');
    minimiseReview(enabled || reviewBeforeFocus);
  });
  function updateReviewVisibility() {
    review.hidden=!cloudProject || !canEdit || !chapterId() || !globalThis.DuskCapabilities?.workflow;
  }
  document.addEventListener('dusk:machine-translation',({detail})=>{
    if(!cloudProject || detail.projectId!==projectId || !detail.text.trim())return;
    if(!machineVersions.has(detail.chapterId))machineVersions.set(detail.chapterId,detail.text);
    if(detail.chapterId===chapterId() && !baseDraft)baseDraft=machineVersions.get(detail.chapterId);
  });
  document.addEventListener('dusk:chapter',()=>{
    updateReviewVisibility();
    acceptedHandoff = undefined;
    if(machineProject!==projectId){machineProject=projectId;machineVersions.clear();}
    baseDraft=machineVersions.get(chapterId())||'';
    if(reviewing)read();
  });
  window.addEventListener('message',event=>{
    const data=event.data;
    if(event.origin!==location.origin || event.source!==parent || data?.projectId!==projectId)return;
    if(data.type==='host:entitlements'){updateReviewVisibility();return;}
    if(data.type==='host:review-changed' && reviewing){read();return;}
    if(data.type==='host:review-open'){
      if(!cloudProject || !canEdit || busy || preparingTranslation)return;
      const index=novel?.chapters.findIndex(chapter=>chapter.id===data.chapterId) ?? -1;
      if(index<0)return;
      reviewing=true;
      if(index===cur)read();else selectCh(index);
    }else if(data.type==='host:review-data' && reviewing && data.request===request && data.chapterId===chapterId()){
      if(data.error){info=undefined;clearReferences();render(data.error);return;}
      info={...data,config:data.config||{},revisions:data.revisions||[]};
      info.handoff=info.revisions.find(revision=>revision.revision_number===info.row?.current_revision && typeof revision.translation==='string');
      if(info.handoff && info.handoff.translation===(translations[chapterId()]||''))acceptedHandoff=handoffKey();
      baseDraft=info.revisions.find(revision=>revision.base_mtl)?.base_mtl||baseDraft;
      revisionPicker.replaceChildren(new Option('Previous version',''),...info.revisions.map(revision=>
        new Option(`Revision ${revision.revision_number} · ${stages[revision.to_stage]}`,String(revision.revision_number))));

      render();
      if(!diffView.hidden)void toggleDiff(true);
      if(!baseView.hidden)toggleBase(true);
    }
  });
})();
