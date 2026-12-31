/**
 * 📤 Trasmissione all'Ente: a blocchi, ripristinabile, con verifica SHA-256 lato server.
 * Licenza: EUPL v1.2.
 */
const API = './api/index.php';
const CHUNK = 768 * 1024;

export class SendError extends Error {
    constructor(message, retry, status = 0) { super(message); this.retry = retry; this.status = status; }
}

async function call(action, profile, { params = {}, body, type, timeout = 90000 } = {}) {
    const query = new URLSearchParams({ a: action, ...params });
    let res;
    // L'invio passa solo dal Service Worker: se non controlla la pagina, non si trasmette.
    if (!navigator.serviceWorker?.controller) throw new SendError('Motore di sicurezza non attivo: ricarica la pagina.', true);
    try {
        res = await fetch(`${API}?${query}`, {
            method: 'POST',
            headers: { 'X-Matricola': profile.matricola, 'X-Token': profile.token, ...(type ? { 'Content-Type': type } : {}) },
            body,
            cache: 'no-store',
            credentials: 'omit',
            signal: AbortSignal.timeout(timeout)
        });
    } catch (_) {
        throw new SendError('Server dell\'Ente non raggiungibile.', true);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
        const message = json?.error || (json ? `Errore ${res.status}` : 'Il server non ha risposto correttamente: verifica che PHP sia attivo.');
        throw new SendError(message, res.status >= 500 || res.status === 429 || res.status === 409 && json?.retry, res.status);
    }
    return json;
}

export const ping = (profile) => call('ping', profile, { timeout: 15000 });

export const status = async (profile, id) => (await call('status', profile, { params: { p: id }, timeout: 15000 })).receipt;

/** Comandi alla coda del Service Worker, che invia anche a caveau chiuso. */
export async function outbox(type, data = {}) {
    const sw = navigator.serviceWorker?.controller;
    if (!sw) throw new SendError('Motore di sicurezza non attivo: ricarica la pagina.', true);
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
        const done = (e) => {
            if (e.data?.type !== 'OUTBOX_RESULT' || e.data.requestId !== requestId) return;
            clearTimeout(timer);
            navigator.serviceWorker.removeEventListener('message', done);
            e.data.success ? resolve(e.data) : reject(new SendError(e.data.error, true));
        };
        const timer = setTimeout(() => { navigator.serviceWorker.removeEventListener('message', done); reject(new SendError('La coda di invio non risponde.', true)); }, 600000);
        navigator.serviceWorker.addEventListener('message', done);
        sw.postMessage({ type, requestId, ...data });
    });
}

export async function enqueue(profile, pratica, files, readBlob) {
    const meta = new TextEncoder().encode(JSON.stringify({ pratica, files }));
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, meta.length, false);
    const parts = [len, meta];
    for (const f of files) parts.push(await readBlob(f.id));
    await outbox('OUTBOX_ENQUEUE', { id: pratica.id, blob: new Blob(parts), contentType: 'application/vnd.pc-package', headers: { 'X-Matricola': profile.matricola, 'X-Token': profile.token } });
}
