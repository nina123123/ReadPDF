import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMock, reconcile, projectReading} from '../prototype/sync.mjs';

const mark = {
  id:'00000000-0000-4000-a000-000000000001', page:2, start:10,
  quote:'synthetic passage', color:'sun', memo:'private memo',
  filename:'SECRET.pdf', edits:{2:'private text'}, extra:'SECRET'
};
const place = {page:0, fraction:0, file:'SECRET'};
const opts = {enabled:true, online:true, marks:[mark], place};

test('disabled and offline calls do not touch the mock or need a connection', () => {
  assert.equal(reconcile({online:true}).status, 'disabled');
  assert.equal(reconcile({enabled:true}).status, 'offline');
});

test('only positions, color, typed note and progress cross the mock boundary', () => {
  const records = projectReading([mark], place);
  assert.deepEqual([...records], [
    [mark.id, {page:2, start:10, length:17, color:'sun', memo:'private memo'}],
    ['place', {page:0, fraction:0}]
  ]);
  assert.throws(() => projectReading([{...mark, memo:{quote:'no'}}], place));
});

test('offline changes to independent fields merge after reconnecting', () => {
  const mock = createMock();
  const base = reconcile({...opts, mock}).records;
  const first = {...opts, base, mock, marks:[{...mark, memo:'offline edit'}]};
  assert.equal(reconcile({...first, online:false}).status, 'offline');
  assert.equal(mock.read().records.get(mark.id).memo, 'private memo');
  reconcile({...opts, base, mock, place:{page:3,fraction:0.5}});
  const result = reconcile(first);
  assert.equal(result.records.get(mark.id).memo, 'offline edit');
  assert.equal(result.records.get('place').page, 3);
});

test('edit vs deletion and conflicting places require explicit resolution', () => {
  const mock = createMock();
  const base = reconcile({...opts, mock}).records;
  reconcile({...opts, base, mock, marks:[], place:{page:2,fraction:0}});
  const second = {...opts, base, mock, marks:[{...mark,memo:'later'}], place:{page:1,fraction:0}};
  const conflict = reconcile(second);
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.conflicts.length, 2);
  assert(!mock.read().records.has(mark.id));
  const choices = new Map([
    [mark.id, {side:'local', revision:conflict.revision}],
    ['place', {side:'remote', revision:conflict.revision}]
  ]);
  const result = reconcile({...second, choices});
  assert.equal(result.records.get('place').page,2);
  assert.equal(result.records.get(mark.id).memo,'later');
  assert.equal(mock.commit(conflict.revision, base),false);
});

test('concurrent note edits leave both versions available', () => {
  const mock = createMock();
  const base = reconcile({...opts, mock}).records;
  const edit = memo => reconcile({...opts, base, mock, marks:[{...mark,memo}]});
  edit('first');
  const result = edit('second');
  assert.equal(result.conflicts[0].mine.memo,'second');
  assert.equal(result.conflicts[0].theirs.memo,'first');
  assert.equal(mock.read().records.get(mark.id).memo,'first');
});
