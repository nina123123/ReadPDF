import {test} from 'node:test';
import assert from 'node:assert/strict';
import {delta, expand, project, pack, unpack, hashes, merge, digest} from '../public/changes.mjs';
import {derive, seal, unseal, firebase, StaleWrite} from '../public/firebase.mjs';
import {coordinator} from '../public/sync.mjs';
import {setTimeout as wait} from 'node:timers/promises';

const pages = ['A private synthetic excerpt between two edits.','On the other side.'];
const place = {page:0,fraction:0};
const uid = '00000000-0000-4000-a000-000000000004';
const id = 'note:'+uid;
const example = () => ({pins:[0],edits:{},marks:[
  {id:uid,page:0,start:2,quote:'private synthetic excerpt',memo:'memo one',color:'rose'}
]});
const empty = () => ({pins:[],edits:{},marks:[]});
const phrase = 'a long synthetic input for a mock only';

test('compact deltas preserve distant changes, moves, unicode and resets',()=>{
  for (const text of ['','🪷'+pages[0]+'🐟','A new synthetic excerpt between two words.',
    pages[0]+pages[0],pages[0],'A short standalone replacement']) {
    const parts=delta(pages[0],text);
    assert.equal(expand(pages[0],parts),text);
    assert(!JSON.stringify(parts).includes('synthetic excerpt'));
  }
  assert.equal(expand('',delta('','manually supplied')),'manually supplied');
  assert.throws(()=>expand('abc',[[1,5]]));
});

test('strict projection excludes source, name, PDF data, bookmarks and detached quotes',async()=>{
  const state=example();
  state.filename='secret-file.pdf';
  state.edits[0]='PREFIX '+pages[0]+' SUFFIX';
  state.marks[0].start+=7;
  state.marks[0].extra='raw-bytes';
  const wire=await project(state,place,pages);
  const text=JSON.stringify(wire);
  for(const secret of ['secret-file.pdf','private synthetic','raw-bytes','pins','quote']) {
    assert(!text.includes(secret));
  }
  assert.equal(wire[id].memo,'memo one');
  assert.deepEqual(Object.keys(wire).sort(),['edit:0',id,'place']);
  const encoded = pack(state,pages);
  assert(!JSON.stringify(encoded).includes('synthetic excerpt'));
  assert.deepEqual(unpack(encoded,pages).marks[0].quote,state.marks[0].quote);
  state.marks[0].start=-1;
  const detached=(await project(state,place,pages))[id];
  assert.equal(detached.length,0);
  assert.equal(detached.hash,null);
  state.marks[0].memo='Pasted: '+pages[0];
  await assert.rejects(project(state,place,pages),/complete PDF page/);
  state.marks[0].memo={secret:'nested data'};
  await assert.rejects(project(state,place,pages));
});

test('authenticated encryption resists tampering, wrong phrases, cross-document and purpose swaps',async()=>{
  const a=await derive('test','mock','file',phrase);
  const b=await derive('test','mock','file',phrase+'!');
  const c=await derive('test','mock','other-file',phrase);
  assert.notEqual(a.path,b.path);
  assert.notEqual(a.path,c.path);
  assert.equal(a.key.extractable,false);
  const payload={memo:'sensitive mock text'};
  const envelope=await seal(a,payload);
  assert.notEqual(envelope.iv,(await seal(a,payload)).iv);
  assert.deepEqual(await unseal(a,envelope),payload);
  assert(!JSON.stringify(envelope).includes(payload.memo));
  await assert.rejects(unseal(b,envelope));
  await assert.rejects(unseal(c,envelope));
  await assert.rejects(unseal({...a,uid:'different'},envelope));
  await assert.rejects(unseal(a,envelope,'session'));
  await assert.rejects(unseal(a,{...envelope,box:'!!!!'+envelope.box.slice(4)}));
  await assert.rejects(seal(a,'a'.repeat(670001)));
});

test('independent edits merge, anchors shift or detach, corrupted anchors block a write',async()=>{
  const local=await project(example(),place,pages);
  const remote=await project({...empty(),edits:{0:'new '+pages[0]}},{page:1,fraction:0.5},pages);
  const result=await merge({local,remote,pages});
  assert.equal(result.marks[0].start,6);
  assert.equal(result.place.page,1);
  remote['edit:0']=delta(pages[0],'unrelated text');
  const detached=await merge({local,remote,pages});
  assert.equal(detached.marks[0].start,-1);
  assert.equal(detached.marks[0].memo,'memo one');
  const broken=structuredClone(local);
  broken[id].start++;
  await assert.rejects(merge({local,remote:broken,pages}),/anchor mismatch/);
  await assert.rejects(merge({local,remote:{...local,filename:'not allowed'},pages}));
});

test('divergent edits, note delete vs edit and progress require a decision',async()=>{
  const base=await hashes(await project(example(),place,pages));
  const local=await project({...empty(),edits:{1:'one'}},{page:0,fraction:0.1},pages);
  const other=example();
  other.marks[0].memo='new memo';
  other.edits[1]='two';
  const remote=await project(other,{page:1,fraction:0.7},pages);
  const {conflicts}=await merge({base,local,remote,pages});
  assert.equal(conflicts.length,3);
  const result=await merge({base,local,remote,pages,choices:{[id]:'local','edit:1':'cloud',place:'local'}});
  assert.equal(result.marks.length,0);
  assert.equal(result.edits[1],'two');
  assert.equal(result.place.page,0);
});

test('REST uses conditional writes, never retries as an unconditional replacement',async()=>{
  let patch;
  const transport=firebase({project:'mock',webKey:'mock'},new AbortController().signal,
    async (url,options)=>{
      if(options.method==='POST') return Response.json({localId:'owner',idToken:'mock',expiresIn:'3600',refreshToken:'fake'});
      patch=url;
      return Response.json({error:{status:'FAILED_PRECONDITION'}},{status:400});
    });
  const key=await transport.signIn('nobody@example.invalid','synthetic',phrase,'file');
  await assert.rejects(transport.commit(key,{},'revision'),StaleWrite);
  assert.match(patch,/currentDocument.updateTime=revision/);
  await assert.rejects(transport.commit(key,{}),StaleWrite);
  assert.match(patch,/currentDocument.exists=false/);
});

test('offline deletion, lost acknowledgment and stale conflict choices survive retries',async()=>{
  const layout=await digest(JSON.stringify(pages));
  const state=example();
  let doc=null, linked, status, conflicts, lost=true, writes=0;
  const device=coordinator({
    config:{project:'mock'},id:'synthetic',pages,local:()=>({state,place}),
    metadata:sync=>state.sync=sync, busy:()=>false,online:()=>true,
    apply:(result,sync)=>Object.assign(state,{marks:result.marks,sync}),
    status:(s,c)=>{status=s;conflicts=c;},
    vault:async(_,value)=>{ if(value!==undefined) linked=value; return linked; },
    transport:()=>({
      signIn:async()=>({path:'mock'}), authorize:async()=>{}, read:async()=>doc,
      commit:async(_,payload)=>{doc={payload,revision:String(++writes)};if(lost) throw Error();}
    })
  });
  try {
    await device.connect({create:true});
    assert(state.sync.pending);
    lost=false;
    state.marks=[];
    device.changed();
    await device.retry();
    assert.equal(doc.payload.records[id],undefined);
    state.marks=example().marks;
    device.changed();
    await device.retry();
    state.marks[0].memo='local';
    doc.payload.records[id].memo='remote';
    device.changed();
    await device.retry();
    assert(conflicts.length);
    doc={revision:'newer',payload:{layout,records:structuredClone(doc.payload.records)}};
    doc.payload.records[id].memo='even newer';
    await device.retry({[id]:'local'});
    assert.match(status,/Conflict/);
    assert.equal(doc.payload.records[id].memo,'even newer');
    await device.retry({[id]:'cloud'});
    assert.equal(state.marks[0].memo,'even newer');
    doc=null;
    await device.retry();
    assert.match(status,/missing/);
    await device.disconnect();
    assert.equal(linked,null);
  } finally { device.close(); }
});

test('disabled configuration and missing consent never start a transport',async()=>{
  let calls=0;
  for (const config of [null,{project:'mock'}]) {
    const device=coordinator({config,id:'file',pages,local:()=>({state:empty(),place}),
      transport:()=>calls++,status:()=>{},online:()=>true,busy:()=>false});
    device.start();
    device.reconnect();
    device.changed();
    await device.retry();
    if (!config) await device.connect({create:true});
    await wait(5);
    device.close();
  }
  assert.equal(calls,0);
});
