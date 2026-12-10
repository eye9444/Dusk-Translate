import test from 'node:test';
import assert from 'node:assert/strict';
import { revisionDiff } from '../web/src/workflow-diff.js';

test('revision changes preserve shared lines and mark replacements',()=>{
  assert.deepEqual(revisionDiff('Heading\nOld wording\nEnd','Heading\nNew wording\nEnd'),[
    ['unchanged','Heading'],['removed','Old wording'],['added','New wording'],['unchanged','End'],
  ]);
  assert.equal(revisionDiff('line\n'.repeat(500),'line\n'.repeat(500)),null);
});
