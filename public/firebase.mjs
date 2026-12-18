// The v1 key context, document paths and IndexedDB name are part of the persisted format.
// REST only. No Firebase code, analytics or project credentials are bundled.
import {check,SyncError,digest} from './changes.mjs';

const utf8 = new TextEncoder();
const decode = new TextDecoder('utf-8',{fatal:true});
function encode(bytes) {
  let s = '';
  for (let i=0;i<bytes.length;i+=8192) s += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
}
function bytes(s) {
  return Uint8Array.from(atob(s),c=>c.charCodeAt(0));
}

export async function derive(project, uid, fileId, phrase) {
  check(typeof phrase==='string' && phrase.length>=20, 'Use a separate sync phrase of at least 20 characters.');
  const material = await crypto.subtle.importKey('raw',utf8.encode(phrase),'PBKDF2',false,['deriveBits']);
  const salt = utf8.encode(JSON.stringify(['leaf-v1',project,uid,fileId]));
  const bits = new Uint8Array(await crypto.subtle.deriveBits({
    name:'PBKDF2',hash:'SHA-256',iterations:600000,salt
  },material,512));
  const key = await crypto.subtle.importKey('raw',bits.slice(0,32),'AES-GCM',false,['encrypt','decrypt']);
  const path = await digest(encode(bits.slice(32)));
  bits.fill(0);
  return {project,uid,path,key};
}

function params(link, purpose, iv) {
  const context = ['leaf-v1',link.project,link.uid,link.path,purpose];
  return {name:'AES-GCM',iv,additionalData:utf8.encode(JSON.stringify(context)),tagLength:128};
}

export async function seal(link, value, purpose='reading') {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const input = utf8.encode(JSON.stringify(value));
  check(input.length<=670000,'Encrypted snapshot too large. Changes remain on this device.');
  const encrypted = await crypto.subtle.encrypt(params(link,purpose,iv),link.key,input);
  return {iv:encode(iv),box:encode(new Uint8Array(encrypted))};
}

export async function unseal(link, envelope, purpose='reading') {
  try {
    const {iv,box} = envelope;
    check(typeof iv==='string' && iv.length===16 && typeof box==='string' && box.length<=900000);
    const data = await crypto.subtle.decrypt(params(link,purpose,bytes(iv)),link.key,bytes(box));
    return JSON.parse(decode.decode(data));
  } catch {
    throw new SyncError('Could not verify encrypted data. Check your sync phrase and account. No overwrite.');
  }
}

async function request(fetcher, url, options, signal) {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetcher(url,{...options,credentials:'omit',cache:'no-store',
    referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.any([signal,timeout])});
  if (response.status===404 && options.method==='GET') return null;
  // An online event can precede actual service availability. Treat temporary
  // failures like an interrupted request and retry through the bounded queue.
  if (response.status===408 || response.status>=500) throw new Error('Temporary service failure');
  if (response.status===429) throw new SyncError('Firebase limit reached. Try later. Local changes are safe.');
  if (response.status===403) throw new SyncError('Access denied. Check the project, account and Firestore rules.');
  if (response.status===401) throw new SyncError('Sign-in expired. Disconnect and reconnect to the same account.');
  if (!response.ok && options.method==='PATCH' && [400,409,412].includes(response.status)) {
    const code = (await response.json().catch(()=>null))?.error?.status;
    if (['ALREADY_EXISTS','FAILED_PRECONDITION','ABORTED'].includes(code) || response.status===412) {
      throw new StaleWrite();
    }
  }
  if (!response.ok && options.method==='POST') {
    throw new SyncError('Sign-in failed. Check the existing account or reconnect to renew access.');
  }
  check(response.ok,'Firebase request failed. Try again later.');
  return response.json();
}

export class StaleWrite extends Error {}

export function firebase(config, signal, fetcher=fetch) {
  check(config?.project && config?.webKey, 'Cloud setup is disabled.');
  const {project,webKey} = config;
  let token, expires, tokenOwner;
  function accept(uid,idToken,seconds) {
    check(typeof uid==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid) &&
      typeof idToken==='string' && idToken && Number(seconds)>0,'Invalid sign-in response.');
    tokenOwner = uid;
    token = idToken;
    expires = Date.now() + (Number(seconds)-120)*1000;
  }
  async function signIn(email,password,phrase,fileId) {
    check(password && email && password!==phrase && phrase.length>=20,
      'Use an account password and a different sync phrase of at least 20 characters.');
    const url = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(webKey);
    const auth = await request(fetcher,url,{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email,password,returnSecureToken:true})
    },signal);
    accept(auth.localId,auth.idToken,auth.expiresIn);
    check(typeof auth.refreshToken==='string' && auth.refreshToken);
    const link = await derive(project,auth.localId,fileId,phrase);
    link.refresh = await seal(link,auth.refreshToken,'session');
    return link;
  }

  async function authorize(link, remember) {
    check(link.project===project,'This device was linked to a different Firebase project.');
    if (tokenOwner===link.uid && token && Date.now()<expires) return;
    const refresh = await unseal(link,link.refresh,'session');
    const url = 'https://securetoken.googleapis.com/v1/token?key='+encodeURIComponent(webKey);
    const auth = await request(fetcher,url,{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'refresh_token',refresh_token:refresh}).toString()
    },signal);
    check(auth.user_id===link.uid && typeof auth.refresh_token==='string' && auth.refresh_token,
      'Account mismatch. Reconnect to the original account.');
    accept(auth.user_id,auth.id_token,auth.expires_in);
    if (refresh!==auth.refresh_token) {
      link.refresh = await seal(link,auth.refresh_token,'session');
      await remember(link);
    }
  }

  function endpoint(link) {
    check(tokenOwner===link.uid && link.project===project && /^[a-f0-9]{64}$/.test(link.path));
    return 'https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(project)+
      '/databases/(default)/documents/leafUsers/'+encodeURIComponent(link.uid)+'/readings/'+link.path;
  }
  async function read(link) {
    const doc = await request(fetcher,endpoint(link),{
      method:'GET',headers:{Authorization:'Bearer '+token}
    },signal);
    if (doc===null) return null;
    const fields = doc.fields;
    check(fields?.version?.integerValue==='1' && typeof doc.updateTime==='string' && doc.updateTime,
      'Unknown cloud format. No overwrite.');
    const payload = await unseal(link,{iv:fields.iv?.stringValue,box:fields.box?.stringValue});
    return {payload,revision:doc.updateTime};
  }

  async function commit(link,payload,revision) {
    const {iv,box} = await seal(link,payload);
    const precondition = revision ? 'currentDocument.updateTime='+encodeURIComponent(revision) :
      'currentDocument.exists=false';
    const fields = {version:{integerValue:'1'},iv:{stringValue:iv},box:{stringValue:box}};
    const response = await request(fetcher,endpoint(link)+'?'+precondition,{
      method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({fields})
    },signal);
    check(typeof response.updateTime==='string' && response.updateTime,'Write unconfirmed. Retry sync.');
    return response.updateTime;
  }
  return {signIn,authorize,read,commit};
}

// A non-extractable CryptoKey can be cloned into IndexedDB. It never goes into
// localStorage, the network, or the project. Same-origin code can still use it.
export async function deviceLink(fileId, value) {
  const db = await new Promise((resolve,reject)=>{
    const req = indexedDB.open('leaf-reader-trusted-devices',1);
    req.onupgradeneeded = () => req.result.createObjectStore('links');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx = db.transaction('links',value===undefined?'readonly':'readwrite');
      const store = tx.objectStore('links');
      const req = value===undefined ? store.get(fileId) :
        value===null ? store.delete(fileId) : store.put(value,fileId);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
