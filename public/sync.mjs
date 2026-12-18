import {check,digest,project,merge,hashes,SyncError} from './changes.mjs';
import {firebase,deviceLink,StaleWrite} from './firebase.mjs';

// One coordinator per open PDF. Storage holds the current local state and a
// fingerprint per last-synced record, so queued changes survive a browser restart.
export function coordinator({config,id,pages,local,apply,metadata,status,busy,layout,
    vault=deviceLink,transport=firebase,online=()=>navigator.onLine}) {
  let stop = new AbortController();
  let api, link, timer, running = false, pending = false, closed = false;
  let generation = 0, dispute, attempts = 0;
  const enabled = () => !closed && config && local().state.sync?.enabled;
  const report = (message,conflicts) => { if (!closed) status(message,conflicts); };

  function queue(delay=1000) {
    clearTimeout(timer);
    if (!enabled()) return;
    if (!online()) return report('Offline · saved here');
    timer = setTimeout(()=>run(),delay);
  }

  function changed() {
    generation++;
    if (!enabled()) return;
    if (local().saved===false) return report('Sync paused · save locally first');
    dispute = undefined;
    report(online()?'Changes pending':'Offline · saved here');
    queue();
  }

  async function run(login, decisions) {
    if (closed || !config || (!login && !enabled())) return;
    if (running) { pending = true; return; }
    if (!online()) return report('Offline · saved here');
    if (busy()) {
      if (login) report('Finish editing or selecting text before connecting.');
      else queue(800);
      return;
    }
    clearTimeout(timer);
    running = true;
    pending = false;
    const signal = stop.signal;
    const stamp = generation;
    const fresh = () => {
      signal.throwIfAborted();
      if (stamp!==generation || busy()) {
        pending = true;
        throw new StaleWrite();
      }
    };
    try {
      report('Syncing…');
      api ??= transport(config,signal);
      const {state,place,saved,incomplete} = local();
      check(!incomplete,'PDF extraction failed on one or more pages. Sync paused to protect existing changes.');
      check(saved!==false,'Local storage unavailable. Sync paused until you reopen with working storage.');
      const sync = state.sync;
      if (login) link = await api.signIn(login.email,login.password,login.phrase,id);
      else link ??= await vault(id);
      fresh();
      check(link,'Trusted key missing. Disconnect, then reconnect with your phrase.');
      check(!sync?.path || sync.path===link.path,'Wrong account or sync phrase for this PDF.');
      await api.authorize(link,async value => { fresh(); await vault(id,value); });
      fresh();
      const doc = await api.read(link);
      fresh();
      if (!doc) {
        check(!sync?.base,'Cloud record missing. Automatic recreation is blocked.');
        check(login?.create || sync?.creating,
          'No matching record. Check the PDF, account and phrase. Choose Create only on the first device.');
      } else {
        check(!login?.create,'Already exists. Choose Connect to use the existing copy.');
        check(doc.payload?.records?.place,'Invalid cloud record. No overwrite.');
      }
      // A digest inside the encrypted box detects extraction differences.
      layout ??= await digest(JSON.stringify(pages));
      if (doc) check(doc.payload.layout===layout,'PDF text differs across devices. Use the same reader version.');
      const records = await project(state,place,pages);
      // A previous request may have committed even if this browser closed
      // before receiving its reply. Recover that common base by fingerprint.
      let base = sync?.base;
      if (doc && sync?.pending) {
        const received = await hashes(doc.payload.records);
        const sent = sync.pending.sent;
        if (Object.keys(received).length===Object.keys(sent).length &&
            Object.keys(sent).every(key=>received[key]===sent[key])) base = sync.pending.input;
      }
      const choices = decisions && dispute && dispute.revision===doc?.revision && dispute.stamp===stamp
        ? decisions : {};
      const result = await merge({base,local:records,remote:doc?.payload.records || {},
        pages,choices,previous:state.marks});
      fresh();
      if (login) {
        await vault(id,link);
        fresh();
        metadata({enabled:true,path:link.path,base,creating:!doc});
      }
      if (result.conflicts) {
        dispute = {revision:doc.revision,stamp};
        return report('Conflict · review choices',result.conflicts);
      }
      dispute = undefined;
      if (result.changed) {
        const input = await hashes(records);
        fresh();
        metadata({enabled:true,path:link.path,base,creating:!doc,
          pending:{input,sent:result.fingerprints}});
        await api.commit(link,{layout,records:result.next},doc?.revision);
        signal.throwIfAborted();
      }
      fresh();
      apply(result,{enabled:true,path:link.path,base:result.fingerprints});
      attempts = 0;
      report('Synced');
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof StaleWrite) {
        dispute = undefined;
        if (++attempts<=3) pending = true;
        report(pending?'Updated elsewhere · checking…':'Changed again · retry sync');
      } else if (error instanceof SyncError) {
        report(error.message);
      } else {
        report(online()?'Sync unavailable · check connection and browser storage':'Offline · saved here');
        if (enabled() && ++attempts<=3) queue(5000*attempts);
      }
    } finally {
      running = false;
      if (pending && !signal.aborted) queue(500);
    }
  }

  function close() {
    closed = true;
    stop.abort();
    clearTimeout(timer);
    link = api = dispute = null;
  }

  async function disconnect() {
    stop.abort();
    clearTimeout(timer);
    pending = false;
    generation++;
    link = api = dispute = null;
    stop = new AbortController();
    try {
      metadata({...local().state.sync,enabled:false,creating:false});
    } finally {
      await vault(id,null);
    }
    report('Off');
  }

  return {
    start() {
      if (enabled()) { report('Checking for changes…'); queue(0); }
      else report(config ? 'Off' : 'Not configured');
    },
    connect(login) { if (!enabled() && !running) return run(login); },
    retry(choices) { attempts=0; return run(null,choices); },
    changed, disconnect, close,
    async forgetPairing() {
      if (enabled() || running || closed) return;
      await vault(id,null);
      if (closed) return;
      metadata(undefined);
      report('Off');
    },
    visible() { if (enabled() && !dispute && !running) queue(500); },
    reconnect() { attempts=0; if (enabled()) queue(0); },
    offline() { if (enabled()) report('Offline · saved here'); },
    get paired() { return !!local().state.sync?.path; },
    get stored() { return !!local().state.sync?.enabled; },
    get active() { return !!enabled(); }
  };
}
