import test from 'node:test';
import assert from 'node:assert/strict';
import { launchDatabase, asUser } from './helpers/launch-db.mjs';

test('public snapshots omit private metadata, excluded translations, and incomplete editions', async () => {
  const db = await launchDatabase();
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
    assert.deepEqual(await teamEdition({...snapshot, translations: {...snapshot.translations, two:'Finished'}}), complete);
    assert.deepEqual((await teamEdition(snapshot)).translations, {});
    assert.doesNotMatch(JSON.stringify(complete), /PRIVATE_/);
    assert.deepEqual((await publish({ ...snapshot, exportExcluded: ['one','two','excluded'] })).translations, {});
    assert.deepEqual((await publish({ ...snapshot, translations: { one: 'Ready', two: '  ' } })).translations, {});
  } finally { await db.close(); }
});

test('share recipients see only the completed translation, never the EPUB path or object',async()=>{
  const db=await launchDatabase({communityAccess:true});
  const id='10000000-0000-4000-8000-000000000001',owner='10000000-0000-4000-8000-000000000002';
  const path=`${owner}/${id}/original`;
  try{
    await db.query("insert into auth.users(id,email) values($1,'share-owner@test.invalid')",[owner]);
    await asUser(db,owner);
    await db.query('select reserve_cloud_upload($1,$2,$3)',[id,path,100]);
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('books',$1,$2)",[path,{size:100}]);
    await db.query("insert into projects(id,owner_id,title,file_name,file_path,snapshot) values($1,$2,'Book','book.epub',$3,$4)",[id,owner,path,{
      novel:{chapters:[{id:'one',text:'PRIVATE_SOURCE',xhtmlPath:'OPS/one.xhtml'},{id:'excluded',text:'PRIVATE_EXCLUDED',xhtmlPath:'OPS/excluded.xhtml'}]},
      translations:{one:'Approved translation',excluded:'PRIVATE_EXCLUDED_TRANSLATION'},exportExcluded:['excluded'],
    }]);
    const token=(await db.query('select token from public.enable_public_reader_link($1)',[id])).rows[0].token;
    assert.equal((await db.query("select name from storage.objects where bucket_id='books'")).rows[0].name,path);
    await db.exec('reset role;set role anon');
    await db.query("select set_config('request.jwt.claim.sub','',false),set_config('request.headers',$1,false)",[JSON.stringify({'x-dusk-share-token':token})]);
    const shared=(await db.query('select * from public.open_public_reader_link($1)',[token])).rows[0];
    assert.equal(shared.file_path,null);
    assert.deepEqual(shared.snapshot.translations,{one:'Approved translation'});
    assert.deepEqual(shared.snapshot.novel.chapters.map(chapter=>chapter.id),['one']);
    assert.doesNotMatch(JSON.stringify(shared),/PRIVATE_|OPS\//);
    assert.deepEqual((await db.query("select name from storage.objects where bucket_id='books'")).rows,[]);
    await assert.rejects(db.query('select * from public.reader_share_source($1)',[token]),/permission denied/);
    await db.exec('reset role;set role service_role');
    const server=(await db.query('select * from public.reader_share_source($1)',[token])).rows[0];
    assert.equal(server.file_path,path);
    assert.deepEqual(server.chapters,[{id:'one',path:'OPS/one.xhtml'}]);
    assert.deepEqual(server.blocked_paths,['OPS/excluded.xhtml']);
    await asUser(db,owner);
    await db.query('select public.disable_public_reader_link($1)',[id]);
    await db.exec('reset role;set role service_role');
    assert.deepEqual((await db.query('select * from public.reader_share_source($1)',[token])).rows,[]);
  }finally{await db.close();}
});
