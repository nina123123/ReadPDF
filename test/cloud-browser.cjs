// Run only against the local asset server. Intercept Auth and Firestore before
// fetch, with a second fail-closed network guard for all non-loopback requests.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {PDFDocument} = require('pdf-lib');
const {createServer} = require('../server.cjs');
const config = {project:'synthetic-project',webKey:'mock-placeholder'};
let doc = null, writes = 0, calls = 0, renewals = 0;
const errors = [];
let temporaryFailures = 0;
const phrase = 'purely synthetic test phrase!';
const password = 'fake-input';
const source = 'The turquoise marker is beside the lighthouse.';
function mock({url,method,body,headers}) {
  calls++;
  const endpoint = new URL(url);
  if (endpoint.hostname==='identitytoolkit.googleapis.com') {
    assert.deepEqual(JSON.parse(body),{email:'mock@example.invalid',password,returnSecureToken:true});
    return [200,{localId:'person',idToken:'mock',refreshToken:'mock-refresh',expiresIn:'3600'}];
  }
  if (endpoint.hostname==='securetoken.googleapis.com') {
    renewals++;
    assert.equal(new URLSearchParams(body).get('refresh_token'),'mock-refresh');
    return [200,{user_id:'person',id_token:'mock',refresh_token:'mock-refresh',expires_in:'3600'}];
  }
  assert.equal(endpoint.hostname,'firestore.googleapis.com');
  assert.match(endpoint.pathname,/\/leafUsers\/person\/readings\/[0-9a-f]{64}$/);
  assert.equal(headers.Authorization,'Bearer mock');
  if (method==='GET' && temporaryFailures>0) { temporaryFailures--; return [503,{}]; }
  if (method==='GET') return doc ? [200,doc] : [404,{error:{status:'NOT_FOUND'}}];
  assert.equal(method,'PATCH');
  if (doc) assert.equal(endpoint.searchParams.get('currentDocument.updateTime'),doc.updateTime);
  else assert.equal(endpoint.searchParams.get('currentDocument.exists'),'false');
  const {fields} = JSON.parse(body);
  assert.deepEqual(Object.keys(fields).sort(),['box','iv','version']);
  for (const secret of [source,'lighthouse','private note','secret.pdf',phrase,password,'new intro']) {
    assert(!(url+body).includes(secret));
  }
  doc = {fields,updateTime:'2026-01-01T00:00:00.'+String(++writes).padStart(6,'0')+'Z'};
  return [200,doc];
}

async function device(browser,url,file,mobile) {
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1350,height:900},
    hasTouch:mobile,isMobile:mobile});
  await context.route('**/*', route=>{
    if (route.request().url().startsWith(url+'/')) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  await context.exposeFunction('simulate',args=>{
    try { return mock(args); }
    catch (e) { errors.push(e.message); throw e; }
  });
  await context.addInitScript(()=>{
    const original = window.fetch.bind(window);
    window.fetch = async (url,opts={})=>{
      if (!String(url).startsWith('https://')) return original(url,opts);
      const [status,data] = await window.simulate({
        url,method:opts.method,headers:opts.headers,body:opts.body
      });
      return new Response(JSON.stringify(data),{status});
    };
  });
  const p=await context.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror',e=>errors.push(e.message));
  const click = s=>mobile?p.tap(s):p.click(s);
  const open = async()=>{
    await p.goto(url);
    await p.setInputFiles('#file',file);
    await p.waitForSelector('main');
  };
  const synced = async()=>{
    try {
      await p.waitForFunction(()=>document.querySelector('#cloudBadge').textContent==='Synced');
    } catch (e) {
      console.error('Sync status:',await p.textContent('#cloudState'),errors);
      throw e;
    }
  };
  const link = async create=>{
    if (mobile) await click('#menu');
    await click('#cloudButton');
    await p.fill('[name=email]','mock@example.invalid');
    await p.fill('[name=password]',password);
    await p.fill('[name=phrase]',phrase);
    if (create) {
      await click('#createRecord');
      await p.fill('[name=confirmPhrase]',phrase);
    }
    await click('#cloudLogin input[required][type=checkbox]');
    await click('#linkNow');
    await synced();
    await click('#cloud [data-dismiss]');
    if (mobile && await p.isVisible('#drawer')) await click('#closeDrawer');
  };
  const edit = async text=>{
    await click('#editPage');
    await p.fill('#draft',text);
    await click('#apply');
  };
  await open();
  return {context,p,click,open,link,synced,edit};
}

async function run() {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText(source);
  pdf.addPage().drawText('A second page');
  const file = {name:'secret.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())};
  const server = createServer(config);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try {
    const url='http://127.0.0.1:'+server.address().port;
    const a=await device(browser,url,file,false);
    const b=await device(browser,url,{...file,name:'changed.pdf'},true);
    await a.edit('new intro '+source);
    await a.p.evaluate(()=>{
      const text=document.querySelector('#prose').firstChild;
      const r=document.createRange();
      r.setStart(text,text.data.indexOf('turquoise'));
      r.setEnd(text,text.data.indexOf('turquoise')+9);
      getSelection().addRange(r);
    });
    await a.click('#annotate');
    await a.p.fill('#memo','private note');
    await a.click('#save');
    assert.equal(calls,0);
    await a.link(true);
    await b.link(false);
    assert.equal(await b.p.textContent('mark'),'turquoise');
    assert.match(await b.p.textContent('#notes'),/private note/);
    assert.equal(writes,1);
    const local = await b.p.evaluate(()=>JSON.stringify(localStorage));
    for (const data of [source,phrase,password,'mock-refresh','turquoise']) assert(!local.includes(data));

    await b.context.setOffline(true);
    await b.edit('offline B '+source);
    await b.click('#next');
    await b.p.waitForFunction(()=>document.querySelector('#cloudBadge').textContent.includes('Offline'));
    assert.equal(writes,1);
    // A network can be online before the service is ready. Retry from local data.
    temporaryFailures = 1;
    await b.context.setOffline(false);
    await b.p.waitForFunction(()=>document.querySelector('#cloudState').textContent.includes('unavailable'));
    assert.equal(writes,1);
    await b.synced();
    assert.equal(writes,2);
    await a.open();
    await a.synced();
    assert(renewals>0);
    assert.equal(await a.p.textContent('#location'),'2 / 2');
    await a.click('#prev');
    assert.match(await a.p.textContent('#prose'),/^offline B/);
    await a.synced();
    await b.open();
    await b.synced();

    await b.context.setOffline(true);
    await b.edit('B revision '+source);
    // Leave this PDF offline. No background work should run for a closed file.
    await b.click('#menu');
    await b.click('#open');
    const idleCalls = calls;
    await b.context.setOffline(false);
    await b.p.waitForTimeout(350);
    assert.equal(calls,idleCalls);
    await a.edit('A revision '+source);
    await a.synced();
    const before = writes;
    await b.open();
    await b.click('#syncAlert');
    assert.equal(writes,before);
    assert.match(await b.p.textContent('#conflicts'),/A revision/);
    assert.match(await b.p.textContent('#conflicts'),/B revision/);
    for (const choice of await b.p.locator('input[value=local]').all()) await choice.check();
    await b.click('#resolve button');
    await b.synced();
    await b.click('#cloudDisconnect');
    await b.p.waitForFunction(()=>document.querySelector('#cloudBadge').textContent==='Off');
    const last = calls;
    await b.open();
    await b.edit('local only');
    await b.p.waitForTimeout(1300);
    assert.equal(calls,last);
    await a.open();
    await a.synced();
    assert.match(await a.p.textContent('#prose'),/^B revision/);
    assert.deepEqual(errors,[]);
    console.log('PASS mocked opt-in, encrypted REST, automatic changes, reconnect, reopen, conflict, disconnect');
  } finally {
    await browser.close();
    server.close();
  }
}
run().catch(e=>{ console.error(e,errors); process.exitCode=1; });
