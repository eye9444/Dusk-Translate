import test from 'node:test';
import assert from 'node:assert/strict';
import { launchDatabase } from './helpers/launch-db.mjs';

test('public snapshots omit private metadata, excluded translations, and incomplete editions', async () => {
  const db = await launchDatabase({communityAccess:true});
  const snapshot = {
    novel: { projectType:'web-novel', chapters: [{ id: 'one', title:'One', text: 'Original' }, { id: 'two', title:'Two', text: 'Second' }, { id: 'excluded', title:'Appendix', text: 'Original appendix' }] },
    translations: { one: 'Ready', two: 'Draft…PARTIAL', excluded: 'PRIVATE_DRAFT', stale: 'PRIVATE_ORPHAN' },
    exportExcluded: ['excluded'], glossary: 'PRIVATE_GLOSSARY', customInstructions: 'PRIVATE_PROMPT',
  };
  const publish = async value => (await db.query('select reader_snapshot($1) as result', [value])).rows[0].result;
  try {
    const partial = await publish(snapshot);
    assert.deepEqual(partial.translations, {});
    assert.equal(partial.novel.chapters.length, 3);
    assert.equal(partial.novel.projectType, 'web-novel');
    assert.equal(partial.novel.chapters[0].title, 'One');
    const complete = await publish({ ...snapshot, translations: { ...snapshot.translations, two: 'Finished' } });
    assert.deepEqual(complete.translations, { one: 'Ready', two: 'Finished' });
    const projectId = '00000000-0000-0000-0000-000000000001';
    const ownerId = '00000000-0000-0000-0000-000000000002';
    await db.query("insert into auth.users(id,email) values($1,'reader-owner@test.invalid')", [ownerId]);
    await db.query("insert into projects(id,owner_id,title,file_name,file_path) values($1,$2,'Book','book.epub',$3)", [projectId, ownerId, `${ownerId}/${projectId}/original`]);
    await db.query('insert into project_workflows(project_id,lead_id,enabled) values($1,$2,true)', [projectId, ownerId]);
    const teamEdition = async value => (await db.query(
      'select public.workflow_reader_snapshot($1, $2) as result',
      [projectId, value],
    )).rows[0].result;
    const {token}=(await db.query('insert into project_reader_links(project_id,created_by) values($1,$2) returning token',[projectId,ownerId])).rows[0];
    const openLink=async()=> (await db.query('select snapshot from open_public_reader_link($1)',[token])).rows;
    assert.deepEqual((await teamEdition(snapshot)).translations, {});
    const preliminary={...snapshot,translations:{...snapshot.translations,two:'Preliminary two'}};
    await db.query('update projects set snapshot=$2 where id=$1',[projectId,preliminary]);
    assert.deepEqual((await teamEdition(preliminary)).translations,{one:'Ready',two:'Preliminary two'});
    await db.exec('set role anon');
    assert.deepEqual((await openLink())[0].snapshot.translations,{one:'Ready',two:'Preliminary two'});
    await db.exec('reset role');
    await db.query("insert into chapter_workflows(project_id,chapter_id,stage,current_revision,published_revision) values($1,'one','published',1,1)",[projectId]);
    await db.query("insert into chapter_workflow_revisions(project_id,chapter_id,revision_number,submitted_by,from_stage,to_stage,translation,note) values($1,'one',1,$2,'lead','published','Approved one','Private revision note')",[projectId,ownerId]);
    const changed={...snapshot,translations:{...snapshot.translations,two:'Later unpublished edit'}};
    await db.query('update projects set snapshot=$2 where id=$1',[projectId,changed]);
    const mixed=await teamEdition(changed);
    assert.deepEqual(mixed.translations,{one:'Approved one',two:'Preliminary two'});
    assert.doesNotMatch(JSON.stringify(mixed),/Private revision note|PRIVATE_DRAFT/);
    await db.exec('set role anon');
    assert.deepEqual((await openLink())[0].snapshot.translations,{one:'Approved one',two:'Preliminary two'});
    const commentVersion=(await db.query("select list_reader_comments($1,'one')->>'version' as version, md5('Approved one') as expected",[token])).rows[0];
    assert.equal(commentVersion.version,commentVersion.expected);
    await db.exec('reset role');
    assert.deepEqual((await teamEdition({...changed,exportExcluded:['two','excluded']})).translations,{one:'Approved one'});
    await db.query('update project_workflows set enabled=false where project_id=$1',[projectId]);
    assert.deepEqual((await teamEdition(snapshot)).translations,{});
    await db.query('update project_reader_links set revoked_at=now() where project_id=$1',[projectId]);
    await db.exec('set role anon');
    assert.deepEqual(await openLink(),[]);
    await db.exec('reset role');
    assert.doesNotMatch(JSON.stringify(complete), /PRIVATE_/);
    assert.deepEqual((await publish({ ...snapshot, exportExcluded: ['one','two','excluded'] })).translations, {});
    assert.deepEqual((await publish({ ...snapshot, translations: { one: 'Ready', two: '  ' } })).translations, {});
  } finally { await db.close(); }
});
