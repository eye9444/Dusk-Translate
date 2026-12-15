import test from 'node:test';
import assert from 'node:assert/strict';
import { launchDatabase, asUser } from './helpers/launch-db.mjs';

test('only the owner and appointed Lead can set the project MTL policy', async () => {
  const db = await launchDatabase({ communityAccess: true });
  const [project, owner, lead, editor, outsider] = [1, 2, 3, 4, 5].map(n => `00000000-0000-0000-0000-00000000000${n}`);
  const policy = async (allowed = null) => (await db.query(
    'select project_mtl_policy($1,$2) as policy', [project, allowed],
  )).rows[0].policy;
  try {
    for (const [i, id] of [owner, lead, editor, outsider].entries()) {
      await db.query('insert into auth.users(id,email) values($1,$2)', [id, `member${i}@example.test`]);
    }
    await db.query("insert into projects(id,owner_id,title,file_name,file_path) values($1,$2,'Novel','book.txt',$3)", [project, owner, `${owner}/${project}/original`]);
    await db.query("insert into project_collaborators(project_id,user_id,role,added_by) values($1,$2,'editor',$4),($1,$3,'editor',$4)", [project, lead, editor, owner]);
    await asUser(db, owner);
    assert.deepEqual(await policy(), { allowed: true, canManage: true });
    await db.query('select configure_project_workflow($1,true,false,false,$2)', [project, lead]);
    await asUser(db, lead);
    assert.deepEqual(await policy(false), { allowed: false, canManage: true });
    await asUser(db, editor);
    assert.deepEqual(await policy(), { allowed: false, canManage: false });
    await assert.rejects(policy(true), /project owner or workflow Lead/);
    await assert.rejects(db.query('update project_mtl_policies set allowed=true'), /permission denied/);
    await asUser(db, outsider);
    await assert.rejects(policy(), /Project access required/);
    await asUser(db, owner);
    assert.deepEqual(await policy(true), { allowed: true, canManage: true });
  } finally {
    await db.close();
  }
});
