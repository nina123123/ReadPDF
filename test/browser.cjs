// All documents and browser storage are disposable. No disk fixtures or user profile.
const assert = require('node:assert/strict');
const {PDFDocument, StandardFonts, PDFName} = require('pdf-lib');
const {chromium} = require('playwright');
const {createServer} = require('../server.cjs');

async function sample(label) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const page = pdf.addPage();
  page.drawText('The Lantern Trail', {font, size: 26, x: 55, y: 780});
  const paragraphs = [
    'The ' + label + ' lantern lit the path beside the quiet river.\nWe walked until the morning mist lifted from the water.',
    'At the bend, Mara held the lantern above her head.\nA line of little lights answered from the far bank.',
    'Each house had a paper lantern in its window.\nThe ferry was coming home for the first time since winter.',
    'We set our lantern on a flat stone by the landing.\nOut in the channel a small engine coughed and went still.',
    'For a moment the only sound was the tapping of a branch\nagainst the old lantern hook at the end of the pier.',
    'Then the first passenger stepped ashore. His lantern\nwas an old jam jar with a wire handle and a blue wick.'
  ];
  for (let i=0; i<18; i++) {
    page.drawText(paragraphs[i%paragraphs.length], {
      font, size: 13, lineHeight: 16, x: 55, y: 742-41*i
    });
  }
  const second = pdf.addPage();
  second.drawText('A copper bell rang twice. <script>test</script>', {font, size: 15, x: 55, y: 770});
  const shape = pdf.addPage();
  shape.drawCircle({x: 280, y: 480, size: 120});
  const root = pdf.context.nextRef();
  const link = pdf.context.nextRef();
  pdf.context.assign(root, pdf.context.obj({Type:'Outlines', First:link, Last:link, Count:1}));
  const {PDFString} = require('pdf-lib');
  pdf.context.assign(link, pdf.context.obj({
    Title:PDFString.of('At the crossing'), Parent:root, Dest:[second.ref, 'Fit']
  }));
  pdf.catalog.set(PDFName.of('Outlines'), root);
  return {name:'Trail.pdf', mimeType:'application/pdf', buffer:Buffer.from(await pdf.save())};
}

async function check(browser, url, mobile) {
  const viewport = mobile ? {width:390,height:844} : {width:1360,height:900};
  const context = await browser.newContext({viewport, isMobile:mobile, hasTouch:mobile});
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  const requests = new Set();
  context.on('request', req => {
    const path = req.url().slice(url.length);
    if (!req.url().startsWith(url) || req.method() !== 'GET' || req.postData() ||
        !/^(|style\.css|(app|pdf|art|model|cloud-config|changes|firebase|sync|cloud-ui)\.mjs|lib\/[\w./-]+)$/.test(path)) {
      errors.push('Unexpected request: ' + req.url());
    }
    requests.add(path);
  });
  const click = selector => mobile ? page.tap(selector) : page.click(selector);
  const read = selector => page.textContent(selector);
  const open = async file => {
    await page.setInputFiles('#file', file);
    await page.waitForSelector('main', {timeout:8000});
  };
  const screenshot = async name => {
    if (process.env.CAPTURE_DIR) {
      await page.screenshot({path:process.env.CAPTURE_DIR + '/' + viewport.width + '-' + name + '.png'});
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('header,footer,#home,#scroll,dialog[open]')].every(el =>
        el.scrollWidth <= el.clientWidth + 1)), 'horizontal overflow: ' + name);
  };
  const select = async quote => {
    await page.evaluate(q => {
      const prose = document.querySelector('#prose');
      const node = [...prose.childNodes].find(n => n.nodeType === 3 && n.data.includes(q));
      const range = document.createRange();
      range.setStart(node, node.data.indexOf(q));
      range.setEnd(node, node.data.indexOf(q) + q.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, quote);
    await page.waitForSelector('#selection');
  };
  const file = await sample('silver');
  const other = await sample('bronze');
  try {
    await page.goto(url);
    await page.waitForSelector('#choose:enabled');
    assert.equal(await page.title(), 'ReadPDF');
    assert.equal(await read('.brand'), 'ReadPDF');
    await screenshot('home');
    await page.setInputFiles('#file', {...file, buffer:Buffer.from('not a PDF')});
    await page.waitForSelector('#error:not(:empty)');
    await open(file);
    assert.match(await read('#prose'), /silver lantern/);
    await screenshot('reading');
    assert.equal(await read('.chapterTitle'),'The Lantern Trail');
    const scrolled = () => page.locator('#scroll').evaluate(el=>el.scrollTop);
    if (mobile) {
      // Chrome's touch input path (including its gesture recognizer).
      const client = await context.newCDPSession(page);
      const swipe = async (start,end) => {
        for (let step=0;step<=5;step++) {
          await client.send('Input.dispatchTouchEvent', {
            type:step===0?'touchStart':'touchMove',
            touchPoints:[{x:start+(end-start)*step/5,y:370}]
          });
        }
        await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      };
      await swipe(310,80);
      assert(await scrolled()>0);
      await swipe(80,310);
      assert.equal(await scrolled(),0);
      await page.locator('#scroll').evaluate(el=>el.scrollTop=el.scrollHeight);
      await swipe(310,80);
      assert.equal(await read('#location'),'2 / 3');
      await swipe(80,310);
      assert.equal(await read('#location'),'1 / 3');
      assert(await scrolled()>0);
      await page.locator('#scroll').evaluate(el=>el.scrollTop=0);
    } else {
      await page.focus('#scroll');
      await page.keyboard.press('PageDown');
      assert(await scrolled()>0);
      await page.keyboard.press('PageUp');
      assert.equal(await scrolled(),0);
    }
    await page.locator('#scroll').evaluate(el=>el.scrollTop=375);
    await click('#type');
    await click('#compare');
    await page.waitForSelector('#preview canvas');
    await click('#original');
    assert(Math.abs(await scrolled()-375)<3);
    await click('#editPage');
    await click('#apply');
    assert(Math.abs(await scrolled()-375)<3);
    await click('#search');
    await page.fill('#query','lantern');
    await click('#matches button');
    await click('#nextMatch');
    assert.equal(await read('#matchNumber'),'2 of 19');
    await screenshot('result');
    await click('#prevMatch');
    assert.equal(await read('#matchNumber'),'1 of 19');
    await click('#returnPlace');
    assert(Math.abs(await scrolled()-375)<3);
    assert.equal(await page.locator('.hit').count(),0);
    await page.locator('#scroll').evaluate(el=>el.scrollTop=0);
    await select('silver lantern');
    await click('#highlight');
    await click('mark');
    await page.fill('#memo', 'synthetic note');
    await click('[data-color="leaf"]');
    await click('#save');
    await select('quiet river');
    await click('#annotate');
    await page.fill('#memo', 'second note');
    await screenshot('note');
    await click('#save');
    assert.equal(await page.locator('mark').count(), 2);
    assert(await page.evaluate(()=>Object.keys(localStorage).some(key=>/^leaf-reader:v1:[0-9a-f]{64}$/.test(key))));
    await screenshot('annotated');
    await click('#bookmark');
    await click('#editPage');
    await screenshot('edit');
    const original = await page.inputValue('#draft');
    await page.fill('#draft', 'Autumn\n\n' + original);
    await click('#apply');
    assert.equal(await read('mark:first-of-type'), 'silver lantern');
    await click('#search');
    await page.fill('#query','autumn');
    assert.equal(await read('#count'), '1 match');
    await click('#matches button');
    assert.equal(await read('.hit'),'Autumn');
    await click('#search');
    await page.fill('#query','copper');
    await click('#matches button');
    assert.equal(await read('.hit'),'copper');
    assert.equal(await page.locator('#prose script').count(), 0);
    await click('#next');
    await page.waitForSelector('#preview canvas');
    assert.match(await read('#notice'), /No readable/);
    await click('#editPage');
    await page.fill('#draft','A circle.');
    await click('#apply');
    assert.equal(await read('#prose'),'A circle.');
    await click('#original');
    await page.waitForSelector('#preview canvas');
    await click('#original');
    await click('#where');
    await click('.outline');
    assert.equal(await read('#location'),'2 / 3');
    await click('#location');
    await page.fill('#number','1');
    await click('#pageForm .primary');
    await click('#type');
    await click('#bigger');
    await click('[data-theme="night"]');
    await click('#closeSettings');
    if (mobile) await click('#menu');
    await click('#notebook');
    assert.match(await read('#notes'), /synthetic note/);
    await screenshot('notebook');
    await click('#notes button:first-of-type');
    await page.evaluate(() => document.querySelector('#scroll').scrollTop = 610);
    await page.waitForTimeout(250);
    await page.reload();
    await open({...file, name:'Renamed.pdf'});
    assert(Math.abs(await page.locator('#scroll').evaluate(el => el.scrollTop) - 610) < 5);
    assert.match(await read('#prose'), /^Autumn/);
    assert.equal(await page.locator('#bookmark').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('mark').count(),2);
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'night');
    await click('#next');
    await page.reload();
    await open(file);
    assert.equal(await read('#location'),'2 / 3');
    if (mobile) await click('#menu');
    await click('#open');
    await open(other);
    assert.match(await read('#prose'), /bronze lantern/);
    assert.equal(await page.locator('mark').count(),0);
    assert.equal(await page.locator('#bookmark').getAttribute('aria-pressed'), 'false');
    if (mobile) {
      await page.setViewportSize({width:320,height:568});
      await screenshot('small');
      await page.setViewportSize({width:844,height:390});
      await click('#menu');
      await screenshot('landscape');
    }
    await click('#open');
    await open(file);
    if (mobile) await click('#menu');
    await click('#help');
    await click('#forget');
    await click('#clear');
    await open(file);
    assert.equal(await read('#location'),'1 / 3');
    assert.equal(await page.locator('mark').count(),0);
    assert(!await page.evaluate(() => JSON.stringify(localStorage).includes('synthetic note')));
    await click('#editPage');
    await page.fill('#draft', 'An altered passage');
    await click('#apply');
    await click('#editPage');
    await click('#reset');
    await click('#apply');
    assert.match(await read('#prose'), /silver lantern/);
    await page.locator('#progress').fill('2');
    assert.equal(await read('#location'), '2 / 3');
    await page.evaluate(() => {
      window.saveItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    });
    await click('#bookmark');
    assert.match(await read('#status'), /unavailable/);
    assert(await page.isVisible('#saveProblem'));
    await page.evaluate(()=>{ Storage.prototype.setItem = window.saveItem; });
    await click('#retrySave');
    assert(!await page.isVisible('#saveProblem'));
    await page.reload();
    await open(file);
    assert.equal(await page.locator('#bookmark').getAttribute('aria-pressed'),'true');
    if (!mobile) {
      // A stale editor must not undo another tab's saves.
      const concurrent = await context.newPage();
      await concurrent.goto(url);
      await concurrent.setInputFiles('#file',file);
      await concurrent.waitForSelector('main');
      await concurrent.click('#bookmark');
      await page.waitForFunction(()=>document.querySelector('#saveMessage').textContent.includes('another tab'));
      assert(await page.isDisabled('#bookmark'));
      await concurrent.close();
      await page.reload();
      await open(file);
      assert.equal(await page.locator('#bookmark').getAttribute('aria-pressed'),'false');
    }
    // Simulate a record from an incompatible extractor. Never overwrite it.
    const savedKey = await page.evaluate(()=>{
      const key = Object.keys(localStorage).find(k=>k.endsWith(':place') &&
        JSON.parse(localStorage[k]).page===1).slice(0,-6);
      const data = JSON.parse(localStorage[key]);
      localStorage[key] = JSON.stringify({...data,layout:'old-layout'});
      return key;
    });
    await page.reload();
    await open(file);
    assert.match(await read('#saveMessage'),/Read only/);
    assert(await page.isDisabled('#editPage'));
    await click('#next');
    assert.equal(await page.evaluate(key=>JSON.parse(localStorage[key]).layout,savedKey),'old-layout');
    assert.deepEqual(errors, []);
    console.log('PASS', viewport, 'GET assets only:', [...requests]);
  } catch (error) {
    console.error(viewport, errors, await read('#error'), await read('#loading'));
    if (process.env.CAPTURE_DIR) await page.screenshot({path: process.env.CAPTURE_DIR + '/error.png'});
    throw error;
  } finally {
    await context.close();
  }
}

(async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome', headless:true});
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const policy=(await fetch(url)).headers.get('Content-Security-Policy');
    assert.match(policy,/connect-src 'self';/);
    assert(!policy.includes('googleapis'));
    assert.equal(await (await fetch(url+'cloud-config.mjs')).text(),'export default null;');
    for (const path of ['firestore.rules', 'SYNC.md', 'package.json', 'server.cjs', 'prototype/sync.mjs', '?data=example']) {
      assert.equal((await fetch(url + path)).status, 404);
    }
    assert.equal((await fetch(url, {method:'POST'})).status, 404);
    for (const mobile of [false, true]) await check(browser, url, mobile);
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
