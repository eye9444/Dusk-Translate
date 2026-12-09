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
  try{
    await db.query("insert into auth.users(id,email) values ($1,'lead@example.test'),($2,'editor@example.test')",[lead,editor]);
    await db.query("insert into projects(id,owner_id,title,file_name,file_path) values($1,$2,'Novel','book.txt',$3)",[project,lead,`${lead}/${project}/original`]);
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
  }finally{await db.close();}
});
