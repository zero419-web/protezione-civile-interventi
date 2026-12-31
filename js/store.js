/**
 * 🗄️🔐 Archivio locale cifrato delle pratiche di sopralluogo.
 * I dati sono cifrati e decifrati dal Service Worker con la Master Key del caveau:
 * in IndexedDB restano in chiaro solo identificativi e data di aggiornamento.
 * Licenza: EUPL v1.2.
 */
const DB_NAME = 'ProtezioneCivileInterventi';
const STORES = ['pratiche', 'files', 'meta'];
const pending = new Map();

export class VaultLockedError extends Error {
    constructor() { super('VAULT_LOCKED'); this.name = 'VaultLockedError'; }
}

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
        const d = event.data;
        if (!d || d.type !== 'RECORD_RESULT') return;
        const job = pending.get(d.requestId);
        if (!job) return;
        pending.delete(d.requestId);
        clearTimeout(job.timer);
        if (d.success) job.resolve(d);
        else job.reject(d.error === 'VAULT_LOCKED' ? new VaultLockedError() : new Error(d.error));
    });
    navigator.serviceWorker.startMessages?.();
}

export const uuid = () => crypto.randomUUID();

async function swCrypto(type, recordKey, buffer, iv) {
    const sw = navigator.serviceWorker.controller || (await navigator.serviceWorker.ready).active;
    if (!sw) throw new Error('Motore di sicurezza non attivo: ricarica la pagina.');
    const requestId = uuid();
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('Il motore di sicurezza non risponde.')); }, 30000);
        pending.set(requestId, { resolve, reject, timer });
        sw.postMessage({ type, requestId, recordKey, buffer, iv }, [buffer]);
    });
}

let dbPromise = null;
function openDb() {
    dbPromise ||= new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            for (const name of STORES) {
                const os = req.result.createObjectStore(name, { keyPath: 'id' });
                if (name === 'files') os.createIndex('praticaId', 'praticaId');
            }
        };
        req.onsuccess = () => {
            req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
            resolve(req.result);
        };
        req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
}

async function tx(store, mode, run) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        t.oncomplete = () => resolve(req?.result);
        t.onerror = t.onabort = () => reject(t.error);
    });
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function sealJson(key, value) {
    const res = await swCrypto('SEAL_RECORD', key, enc.encode(JSON.stringify(value)).buffer);
    return { iv: res.iv, data: res.buffer };
}
async function openJson(key, rec) {
    const res = await swCrypto('OPEN_RECORD', key, rec.data.slice(0), rec.iv);
    return JSON.parse(dec.decode(res.buffer));
}

export async function savePratica(p) {
    p.updatedAt = Date.now();
    const sealed = await sealJson('pratica:' + p.id, p);
    await tx('pratiche', 'readwrite', (s) => s.put({ id: p.id, updatedAt: p.updatedAt, sent: p.stato === 'inviata', ...sealed }));
}
export async function getPratica(id) {
    const rec = await tx('pratiche', 'readonly', (s) => s.get(id));
    return rec ? openJson('pratica:' + id, rec) : null;
}
/** Restituisce le pratiche leggibili; quelle cifrate con un caveau precedente sono marcate `unreadable`. */
export async function listPratiche() {
    const recs = await tx('pratiche', 'readonly', (s) => s.getAll());
    const out = [];
    for (const rec of recs.sort((a, b) => b.updatedAt - a.updatedAt)) {
        try {
            out.push(await openJson('pratica:' + rec.id, rec));
        } catch (err) {
            if (err instanceof VaultLockedError) throw err;
            out.push({ id: rec.id, updatedAt: rec.updatedAt, unreadable: true });
        }
    }
    return out;
}
export async function deletePratica(id) {
    const db = await openDb();
    await new Promise((resolve, reject) => {
        const t = db.transaction(['pratiche', 'files'], 'readwrite');
        t.objectStore('pratiche').delete(id);
        const cursor = t.objectStore('files').index('praticaId').openKeyCursor(IDBKeyRange.only(id));
        cursor.onsuccess = () => {
            const c = cursor.result;
            if (c) { t.objectStore('files').delete(c.primaryKey); c.continue(); }
        };
        t.oncomplete = resolve;
        t.onerror = t.onabort = () => reject(t.error);
    });
}

const PART = 16 * 1024 * 1024;
const digest = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
/** SHA-256 del file; oltre 16 MB è l'impronta delle impronte dei blocchi (stesso calcolo nel server). */
export async function fingerprint(blob) {
    let out;
    if (blob.size <= PART) out = await digest(await blob.arrayBuffer());
    else {
        const list = [];
        for (let o = 0; o < blob.size; o += PART) list.push(await digest(await blob.slice(o, o + PART).arrayBuffer()));
        out = await digest(await new Blob(list).arrayBuffer());
    }
    return [...out].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const put = async (id, key, praticaId, buffer, extra) => {
    const res = await swCrypto('SEAL_RECORD', 'file:' + key, buffer);
    await tx('files', 'readwrite', (s) => s.put({ id, praticaId, iv: res.iv, data: res.buffer, ...extra }));
};
export async function saveFile(id, praticaId, source) {
    const blob = new Blob([source]);
    if (blob.size <= PART) return put(id, id, praticaId, await blob.arrayBuffer());
    const parts = Math.ceil(blob.size / PART);
    for (let i = 0; i < parts; i++) await put(`${id}#${i}`, `${id}#${i}`, praticaId, await blob.slice(i * PART, (i + 1) * PART).arrayBuffer());
    await tx('files', 'readwrite', (s) => s.put({ id, praticaId, parts }));
}
async function openRec(id) {
    const rec = await tx('files', 'readonly', (s) => s.get(id));
    if (!rec) throw new Error('Allegato non trovato sul dispositivo.');
    if (rec.parts) return rec;
    return new Uint8Array((await swCrypto('OPEN_RECORD', 'file:' + id, rec.data.slice(0), rec.iv)).buffer);
}
export async function readBlob(id) {
    const first = await openRec(id);
    if (!first.parts) return new Blob([first]);
    const list = [];
    for (let i = 0; i < first.parts; i++) list.push(new Blob([await openRec(`${id}#${i}`)]));
    return new Blob(list);
}
export const readFile = async (id) => new Uint8Array(await (await readBlob(id)).arrayBuffer());
export const deleteFile = (id) => tx('files', 'readwrite', (s) => { s.delete(IDBKeyRange.bound(id + '#', id + '#\uffff')); return s.delete(id); });

export async function saveProfile(profile) {
    const sealed = await sealJson('meta:profile', profile);
    await tx('meta', 'readwrite', (s) => s.put({ id: 'profile', ...sealed }));
}
export async function getProfile() {
    const rec = await tx('meta', 'readonly', (s) => s.get('profile'));
    if (!rec) return null;
    try { return await openJson('meta:profile', rec); }
    catch (err) { if (err instanceof VaultLockedError) throw err; return null; }
}

export async function destroyAll() {
    (await openDb()).close();
    dbPromise = null;
    await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
}
/** Pratiche non ancora inviate: usa solo il flag non sensibile, funziona anche a caveau chiuso. */
export const countUnsent = async () => (await tx('pratiche', 'readonly', (s) => s.getAll())).filter((r) => !r.sent).length;
