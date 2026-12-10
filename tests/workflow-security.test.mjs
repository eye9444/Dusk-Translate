import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration=await readFile(new URL('../supabase/migrations/202610110003_team_workflow.sql',import.meta.url),'utf8');
const leadMigration=await readFile(new URL('../supabase/migrations/202610120001_single_workflow_lead.sql',import.meta.url),'utf8');
test('workflow RPCs enforce roles and do not inherit anonymous execute',()=>{
  assert.match(migration,/public\.launch_tier\(actor\)<>'advanced'/);
  assert.match(migration,/Only the current review stage can return this chapter/);
  assert.match(migration,/A return note is required/);
  assert.match(migration,/from public,anon,authenticated/);
  assert.match(migration,/published_revision/);
});
test('appointing a Lead demotes stale Lead rows without exposing the RPC anonymously',()=>{
  assert.match(leadMigration,/workflow_role='translator'.+workflow_role='lead'.+user_id<>/s);
  assert.match(leadMigration,/Appoint another Lead before changing this role/);
  assert.match(leadMigration,/from public,anon,authenticated/);
  assert.match(leadMigration,/to authenticated/);
});

test('only the Lead can explicitly cover another stage and publication stays at Lead review',async()=>{
  const {launchDatabase,asUser}=await import('./helpers/launch-db.mjs');
  const db=await launchDatabase({communityAccess:true});
  const project='00000000-0000-0000-0000-000000000011';
  const lead='00000000-0000-0000-0000-000000000012';
  const editor='00000000-0000-0000-0000-000000000013';
  const teammate='00000000-0000-0000-0000-000000000014';
  try{
    await db.query("insert into auth.users(id,email) values ($1,'lead@example.test'),($2,'editor@example.test')",[lead,editor]);
    await db.query("insert into projects(id,owner_id,title,file_name,file_path) values($1,$2,'Novel','book.txt',$3)",[project,lead,`${lead}/${project}/original`]);
    await db.query('update projects set snapshot=$2 where id=$1',[project,{novel:{chapters:[{id:'chapter',text:'Original'},{id:'multiple',text:'Original'},{id:'claimed',text:'Original'}]}}]);
    await db.query("insert into project_collaborators(project_id,user_id,role,added_by) values($1,$2,'editor',$3)",[project,editor,lead]);
    await asUser(db,lead);
    await db.query('select configure_project_workflow($1,true,false,false)',[project]);
    const action=async(operation,coverStage=true)=>(await db.query(
      "select workflow_chapter_action($1,'chapter',$2,$3) as result",
      [project,operation,{coverStage,translation:'Sample translation'}],
    )).rows[0].result;
    await asUser(db,editor);
    await assert.rejects(db.query("select set_workflow_member_role($1,$2,'lead')",[project,editor]),/Lead access required/);
    await assert.rejects(action('submit'),/Workflow role required/);
    await asUser(db,lead);
    await assert.rejects(action('submit',false),/Your role cannot submit/);
    await assert.rejects(action('publish'),/Only the lead stage can publish/);
    assert.equal((await action('submit')).stage,'lead');
    assert.equal((await action('publish')).stage,'published');
    const revisions=(await db.query("select * from workflow_chapter_revisions($1,'chapter')",[project])).rows;
    assert.deepEqual(revisions.map(row=>[row.submitted_by,row.from_stage]),[[lead,'lead'],[lead,'translator']]);
    const dashboard=(await db.query('select workflow_dashboard($1) as dashboard',[project])).rows[0].dashboard;
    assert.deepEqual(dashboard.members.find(member=>member.userId===editor).roles,[]);
    await db.query("select set_workflow_member_stages($1,$2,array['translator','qc'])",[project,editor]);
    await db.query('select configure_project_workflow($1,true,false,true)',[project]);
    const cover=async(operation,expectedRevision,baseMtl)=>(await db.query(
      "select workflow_chapter_action($1,'multiple',$2,$3) as result",
      [project,operation,{expectedRevision,baseMtl,translation:'Draft reviewed by one person'}],
    )).rows[0].result;
    await asUser(db,editor);
    assert.equal((await cover('submit',0,'Machine baseline')).stage,'qc');
    await assert.rejects(cover('submit',0),/chapter has changed/);
    const returnChapter=async(note)=>(await db.query(
      "select workflow_chapter_action($1,'multiple','return',$2) as result",
      [project,{expectedRevision:1,targetStage:'translator',translation:'Edited draft',note}],
    )).rows[0].result;
    const anchor={chapterId:'multiple',pane:'translation',start:0,end:6,quote:'Edited',prefix:'',suffix:' draft'};
    const sentenceComment='Check this word against the original.';
    const comment=(await db.query("select write_project_comment($1,'create',null,$2,$3) as id",
      [project,sentenceComment,anchor])).rows[0].id;
    await assert.rejects(returnChapter(' '),/return note is required/i);
    assert.equal((await returnChapter('Keep the harbour in the opening sentence.')).stage,'translator');
    assert.equal((await cover('submit',2)).stage,'qc');
    assert.equal((await cover('submit',3,'Altered baseline')).stage,'lead');
    const multiple=(await db.query("select * from workflow_chapter_revisions($1,'multiple')",[project])).rows;
    assert.ok(multiple.every(row=>row.base_mtl==='Machine baseline'));
    assert.deepEqual([multiple[2].submitted_by,multiple[2].translation,multiple[2].note],
      [editor,'Edited draft','Keep the harbour in the opening sentence.']);
    await assert.rejects(cover('publish',4),/Your role cannot submit/);
    await assert.rejects(db.query("select set_workflow_member_stages($1,$2,array['lead'])",[project,editor]),/Lead access required/);
    await db.query("select workflow_chapter_action($1,'claimed','claim')",[project]);
    await asUser(db,lead);
    const threads=(await db.query('select list_project_comments($1) as threads',[project])).rows[0].threads;
    assert.deepEqual([threads[0].id,threads[0].anchor,threads[0].messages[0].body],[comment,anchor,sentenceComment]);
    await assert.rejects(db.query("select set_workflow_member_stages($1,$2,array['lead'])",[project,editor]),/Invalid workflow stages/);
    await db.query("select set_workflow_member_stages($1,$2,'{}'::text[])",[project,editor]);
    const updatedDashboard=(await db.query('select workflow_dashboard($1) as result',[project])).rows[0].result;
    assert.equal(updatedDashboard.chapters.find(chapter=>chapter.chapter_id==='claimed').claimed_by,null);
    await asUser(db,editor);
    await assert.rejects(cover('submit',4),/Workflow role required/);

    await asUser(db,lead);
    await db.query("select set_workflow_member_role($1,$2,'lead')",[project,editor]);
    await db.query("select set_workflow_member_stages($1,$2,array['translator','qc'])",[project,lead]);
    await db.query("select set_workflow_member_stages($1,$2,array['proofreader','qc'])",[project,editor]);
    await assert.rejects(db.query("select set_workflow_member_stages($1,$2,array['qc'])",[project,teammate]),/eligible project editors/);
    const transferred=(await db.query('select workflow_dashboard($1) as dashboard',[project])).rows[0].dashboard;
    assert.equal(transferred.config.lead_id,editor);
    assert.deepEqual(transferred.roles,['qc','translator']);
    assert.deepEqual(transferred.members.find(member=>member.userId===editor).roles,['proofreader','qc','lead']);
    await assert.rejects(cover('publish',4),/Your role cannot submit/);
    await db.query("select set_workflow_member_role($1,$2,'lead')",[project,lead]);
    const restored=(await db.query('select workflow_dashboard($1) as dashboard',[project])).rows[0].dashboard;
    assert.deepEqual(restored.roles,['qc','translator','lead']);
    assert.deepEqual(restored.members.find(member=>member.userId===editor).roles,['proofreader','qc']);
    await asUser(db,editor);
    await assert.rejects(db.query("select set_workflow_member_stages($1,$2,array['qc'])",[project,editor]),/Owner or Lead access required/);
  }finally{await db.close();}
});
