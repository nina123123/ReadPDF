import config from './cloud-config.mjs';
import {coordinator} from './sync.mjs';
import {expand} from './changes.mjs';

const $ = selector=>document.querySelector(selector);
const dialog = $('#cloud');
let session;
let activeConflicts = [];

function describe(key,value,pages) {
  if (value===undefined) return 'Deleted or reset';
  if (key==='place') return 'Page '+(value.page+1)+' · '+Math.round(value.fraction*100)+'% down';
  if (key.startsWith('edit:')) return expand(pages[Number(key.slice(5))],value) || '(empty page)';
  return (value.memo || 'Highlight')+' · '+value.color+' · '+
    (value.start<0?'unlinked':'offset '+value.start);
}

function showStatus(message,conflicts=[],pages=[]) {
  const active = session?.active;
  $('#cloudState').textContent = message;
  $('#cloudBadge').textContent = message.length<32 ? message : 'Review sync';
  $('#cloudButton').classList.toggle('attention',conflicts.length>0 || message.length>=32);
  $('#cloudSetup').hidden = !!config;
  $('#cloudLogin').hidden = !config || active;
  $('#cloudOn').hidden = !active;
  $('#cloudForget').hidden = !session?.paired || session?.stored;
  $('#cloudDisconnect').hidden = !active && !session?.stored;
  $('#cloudRetry').hidden = conflicts.length>0;
  $('#resolve').hidden = !conflicts.length;
  activeConflicts = conflicts;
  $('#conflicts').replaceChildren();
  conflicts.forEach(({key,local,cloud},i)=>{
    const group = document.createElement('fieldset');
    const title = document.createElement('legend');
    title.textContent = key==='place' ? 'Reading position' : key.startsWith('edit:') ?
      'Page '+(Number(key.slice(5))+1)+' text' : 'Page '+((local||cloud).page+1)+' annotation';
    group.append(title);
    for (const side of ['local','cloud']) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'conflict'+i;
      radio.value = side;
      radio.required = true;
      const detail = document.createElement('div');
      detail.textContent = describe(key,side==='local'?local:cloud,pages);
      label.append(radio,side==='local'?' Keep this device':' Keep cloud',detail);
      group.append(label);
    }
    $('#conflicts').append(group);
  });
  if (conflicts.length && !dialog.open) $('#syncAlert').hidden = false;
  if (!conflicts.length) $('#syncAlert').hidden = true;
}

$('#cloudButton').onclick = $('#syncAlert').onclick = ()=>{
  $('#syncAlert').hidden = true;
  dialog.showModal();
};
$('#cloudLogin').onsubmit = async event=>{
  event.preventDefault();
  const form = event.target;
  const {email,password,phrase,create,confirmPhrase} = Object.fromEntries(new FormData(form));
  if (create && phrase!==confirmPhrase) {
    $('#cloudState').textContent='Sync phrases must match.';
    return;
  }
  $('#linkNow').disabled = true;
  form.reset();
  $('#confirmPhrase').hidden = true;
  try { await session.connect({email,password,phrase,create:!!create}); }
  finally { $('#linkNow').disabled = false; }
};
$('#createRecord').onchange = e=>$('#confirmPhrase').hidden = !e.target.checked;
dialog.addEventListener('close',()=>{
  $('#cloudLogin').reset();
  $('#confirmPhrase').hidden = true;
  $('#syncAlert').hidden = !activeConflicts.length;
});
$('#resolve').onsubmit = event=>{
  event.preventDefault();
  const data = new FormData(event.target);
  const choices = Object.fromEntries(activeConflicts.map(({key},i)=>[key,data.get('conflict'+i)]));
  session.retry(choices);
};
$('#cloudRetry').onclick = ()=>session.retry();
$('#cloudDisconnect').onclick = async ()=>{
  try { await session.disconnect(); }
  catch { $('#cloudState').textContent='Could not remove all local access. Clear site data on this browser.'; }
};
$('#cloudForget').onclick = async ()=>{
  if (!confirm('Forget this pairing and merge history? Local edits stay here. Old cloud data will remain encrypted.')) return;
  try { await session.forgetPairing(); }
  catch { $('#cloudState').textContent='Could not forget pairing. Check browser storage.'; }
};
window.addEventListener('online',()=>session?.reconnect());
window.addEventListener('offline',()=>session?.offline());

export function attach(options) {
  const status = (message,conflicts)=>showStatus(message,conflicts,options.pages);
  session = coordinator({...options,config,status});
  session.start();
  return session;
}
export function detach() {
  session?.close();
  session = null;
  activeConflicts = [];
  $('#syncAlert').hidden = true;
  $('#conflicts').replaceChildren();
}
