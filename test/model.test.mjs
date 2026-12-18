import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reflow, relocate, search} from '../public/model.mjs';

function item(str, x, y, hasEOL = true) {
  return {str, transform:[10,0,0,10,x,y], width:str.length*5, height:10, hasEOL};
}

test('reflow joins wrapped lines but retains paragraph breaks and glyph spacing', () => {
  const rows = [item('Clear', 5, 100, false), item('sky', 35, 100),
    item('above', 5, 88), item('Second paragraph', 5, 60)];
  assert.equal(reflow(rows), 'Clear sky above\n\nSecond paragraph');
  assert.equal(reflow([]),'');
  assert.equal(reflow([item('一', 0, 50),item('二', 0, 38)]), '一二');
});

test('search handles literal punctuation, Unicode offsets and flexible whitespace', () => {
  assert.deepEqual(search(['✨🦉 A+B [a]\n\nEND'], 'a+b [a] end'),
    [{page:0,start:4,quote:'A+B [a]\n\nEND'}]);
  assert.equal(search(['aaa','aaa'], 'a', 4).length,4);
  assert.equal(search(['aaa'], '  ').length,0);
});

test('edits move annotations and preserve a removed quote as unlinked', () => {
  const marks = [{page:0, start:2, quote:'oak', memo:'tree'}, {page:1,start:0,quote:'x'}];
  const moved = relocate(marks,0,'a oak','an oak');
  assert.equal(moved[0].start,3);
  assert.equal(moved[1],marks[1]);
  const detached = relocate(moved,0,'an oak','a pine');
  assert.deepEqual(detached[0],{...marks[0],start:-1});
  assert.equal(relocate(detached,0,'a pine','oak or oak')[0].start,-1);
  assert.equal(relocate(detached,0,'a pine','one oak')[0].start,4);
});

import {matches,openingHeading} from '../public/model.mjs';
import {restorePlace,restoreReading} from '../public/changes.mjs';

test('search continues beyond 200 hits without losing page or offset',()=>{
  const cursor = matches(['moon '.repeat(205),'blue moon'],'moon');
  for (let i=0;i<205;i++) assert.equal(cursor.next().value.start,5*i);
  assert.deepEqual(cursor.next().value,{page:1,start:5,quote:'moon'});
  assert(cursor.next().done);
});

test('style only a distinct, larger opening heading',()=>{
  const lines=[item('Title',0,100),item('First sentence.',0,50)];
  const text=reflow(lines);
  assert.equal(openingHeading(lines,text),'');
  lines[0].height=20;
  assert.equal(openingHeading(lines,text),'Title');
  assert.equal(openingHeading(lines,'Title and body'),'');
});

test('saved positions and incompatible anchors are checked before rendering',()=>{
  assert.deepEqual(restorePlace({page:-1,fraction:8},2),{page:0,fraction:0});
  assert.deepEqual(restorePlace({page:1,fraction:0.7},2),{page:1,fraction:0.7});
  const data={patches:{},anchors:[],pins:[0],layout:'old'};
  assert.throws(()=>restoreReading(data,['text'],'new'));
  assert.throws(()=>restoreReading({...data,anchors:[{page:0,start:0,length:15}]},['text'],'old'));
  assert.equal(restoreReading(data,['text'],'old').pins[0],0);
});
