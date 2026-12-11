import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { availableTranslationIds, newTranslationIds } from '../web/src/reading-updates.js';

test('follow notifications count newly readable translations, not drafts or excluded chapters', () => {
  const snapshot = {
    novel: {chapters:['old','new','blank','partial','unfinished','excluded'].map(id => ({id}))},
    translations: {old:'Edited chapter', new:'Finished chapter', blank:' ', partial:'Draft…PARTIAL ',
      unfinished:'Draft', excluded:'Hidden'},
    unfinished: {unfinished:true},
    exportExcluded:['excluded']
  };
  const available = availableTranslationIds(snapshot);
  assert.deepEqual(available, ['old','new']);
  assert.deepEqual(newTranslationIds(available, ['old']), ['new']);
  assert.deepEqual(newTranslationIds(available, available), []);
  assert.deepEqual(availableTranslationIds(null), []);
});

test('reading list entries are private to the signed-in account', async () => {
  const db = new PGlite();
  const a = '00000000-0000-0000-0000-000000000001';
  const b = '00000000-0000-0000-0000-000000000002';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated;
      insert into auth.users values ('${a}'), ('${b}');
    `);
    await db.exec(await readFile('supabase/migrations/202612110001_reading_list.sql', 'utf8'));
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${a}',false);`);
    await db.exec("insert into reading_list(kind,book_key,title,chapter_id,position) values ('bookmark','share:test','A book','p-1',0.5)");
    assert.equal((await db.query('select user_id from reading_list')).rows[0].user_id, a);
    await db.exec(`select set_config('request.jwt.claim.sub','${b}',false);`);
    assert.deepEqual((await db.query('select * from reading_list')).rows, []);
    assert.deepEqual((await db.query('delete from reading_list returning user_id')).rows, []);
    await assert.rejects(db.query("insert into reading_list(user_id,kind,book_key,title,chapter_id,position) values ($1,'bookmark','share:test','A book','p-1',0)", [a]), /row-level security/);
    await db.exec('reset role; set role anon;');
    await assert.rejects(db.query('select * from reading_list'), /permission denied/);
  } finally { await db.close(); }
});
