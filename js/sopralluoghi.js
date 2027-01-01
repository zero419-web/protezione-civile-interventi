/**
 * 🦺 Protezione Civile Interventi: cruscotto, scheda di intervento, foto e allegati, invio alla sala operativa.
 * Accesso, PIN, passkey e blocco automatico restano quelli del Panzer-Core-Framework (app.js).
 * Licenza: EUPL v1.2.
 */
import * as store from './store.js';
import { VaultLockedError, uuid } from './store.js';
import { STEPS, ALL_FIELDS } from './schema.js';
import { PdfDocument, buildZip } from './report.js';
import { enqueue, outbox, status, ping } from './invio.js';

const $ = (sel, root = document) => root.querySelector(sel);
const MAX_FILE = 1000 * 1024 * 1024;
const MAX_TOTAL = 1020 * 1024 * 1024;
const MAX_FILES = 60;
const ALLERTA = { Verde: '🟢', Gialla: '🟡', Arancione: '🟠', Rossa: '🔴' };
const STATUS = { bozza: 'Bozza', in_coda: 'In attesa di invio', inviata: 'Inviata' };
const DOC_TYPES = /\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?|odt|ods|txt|p7m|eml|mp4|mov|m4a|mp3)$/i;

let bridge = null;
let unlocked = false;
let lastAsk = 0;
let current = null;      // pratica aperta
let step = 0;
let dirty = false;
let saveTimer = null;
let saveChain = Promise.resolve();
let profile = null;
let cache = [];          // elenco pratiche decifrate (svuotato al blocco)
const pendingPicks = []; // file scelti mentre il caveau era chiuso (es. dopo la fotocamera)
let adding = 0;
let sending = false;
const blocked = new Map(); // invii rifiutati dal server: inutile ripeterli finché non cambia qualcosa
let gpsFix = null;

/* ───────────────────────── utilità DOM ───────────────────────── */
function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'class') el.className = v;
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = v;
        else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
}

function toast(message, kind = 'info') {
    const box = h('div', { class: `toast toast-${kind}` }, message);
    $('#toasts').append(box);
    setTimeout(() => box.remove(), kind === 'error' ? 7000 : 4000);
}

/** Modale di conferma. Restituisce il valore del pulsante scelto (null = annullato). */
function ask(title, body, buttons) {
    return new Promise((resolve) => {
        const dlg = $('#app-modal');
        const close = (value) => { dlg.close(); resolve(value); };
        dlg.replaceChildren(
            h('h3', {}, title),
            typeof body === 'string' ? h('p', {}, body) : body,
            h('div', { class: 'modal-actions' }, buttons.map((b) => h('button', { type: 'button', class: `btn ${b.class || ''}`, onclick: () => close(b.value) }, b.text)))
        );
        dlg.oncancel = () => resolve(null);
        if (!dlg.open) dlg.showModal();
    });
}
const closeDialogs = () => document.querySelectorAll('dialog[open]').forEach((d) => d.close());

const fmtDate = (v) => v ? new Date(v).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const fmtSize = (n) => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));
const placeOf = (d) => [d.indirizzo, d.civico, d.localita].filter(Boolean).join(', ') || (d.lat ? `GPS ${d.lat}, ${d.lon}` : 'Luogo da indicare');

function validCf(value) {
    const v = value.toUpperCase().replace(/\s/g, '');
    if (/^\d{11}$/.test(v)) return true;
    if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(v)) return false;
    const odd = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
    let sum = 0;
    for (let i = 0; i < 15; i++) {
        const c = v.charCodeAt(i);
        const n = c <= 57 ? c - 48 : c - 65;
        sum += i % 2 === 0 ? odd[n] : n;
    }
    return String.fromCharCode(65 + (sum % 26)) === v[15];
}

/* ───────────────────────── navigazione ───────────────────────── */
function show(view) {
    document.querySelectorAll('.view').forEach((s) => { s.hidden = s.id !== `view-${view}`; });
    const navView = view === 'editor' ? 'pratiche' : view;
    document.querySelectorAll('.nav button').forEach((b) => b.toggleAttribute('aria-current', b.dataset.view === navView));
    window.scrollTo(0, 0);
}
async function go(view) {
    if (current && view !== 'editor') { await flush(); current = null; }
    show(view);
    if (view === 'home' || view === 'pratiche') await refresh();
}

/* ───────────────────────── blocco / sblocco ───────────────────────── */
function setLockBanner() {
    const waiting = pendingPicks.length > 0 || dirty;
    const banner = $('#lock-banner');
    banner.hidden = unlocked || !waiting;
    $('#lock-text').textContent = waiting
        ? 'Caveau chiuso: ci sono modifiche o foto in attesa. Sblocca per salvarle, non chiudere l\'app.'
        : 'Caveau chiuso: sblocca per vedere e modificare le pratiche.';
}

async function onUnlocked() {
    unlocked = true;
    setLockBanner();
    try {
        profile = await store.getProfile();
        fillProfileForm();
        if (dirty) await flush();
        await drainPicks();
        if (current) renderStep(); else await refresh();
        processQueue();
    } catch (err) { handleError(err); }
}

function onLocked() {
    unlocked = false;
    cache = [];
    profile = null;
    closeDialogs();
    $('#profile-form').reset();
    for (const id of ['#home-list', '#pratiche-list', '#home-stats']) $(id).replaceChildren();
    setLockBanner();
}

function handleError(err) {
    if (err instanceof VaultLockedError) {
        unlocked = false;
        setLockBanner();
        // Risorsa richiesta a caveau chiuso: mostra subito PIN / Passkey (max una volta ogni 3 s).
        if (Date.now() - lastAsk > 3000) { lastAsk = Date.now(); bridge?.unlock(); }
        return;
    }
    console.error(err);
    toast(err?.name === 'QuotaExceededError' ? 'Memoria del dispositivo piena.' : (err?.message || 'Errore imprevisto.'), 'error');
}

/* ───────────────────────── salvataggio ───────────────────────── */
function setSaveState(text, kind = '') {
    const el = $('#editor-save-state');
    el.textContent = text;
    el.dataset.kind = kind;
}
function markDirty() {
    if (!current || current.stato !== 'bozza') return;
    dirty = true;
    setSaveState('Modifiche da salvare…');
    bridge?.touch();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 700);
}
/** Scritture serializzate: una vecchia non può sovrascrivere una più recente. */
function persist(p) {
    const task = saveChain.then(() => store.savePratica(p));
    saveChain = task.catch(() => {});
    return task;
}
async function flush() {
    clearTimeout(saveTimer);
    if (!current || !dirty) return true;
    dirty = false;
    try {
        await persist(current);
        setSaveState('Salvato sul dispositivo (cifrato)', 'ok');
        return true;
    } catch (err) {
        dirty = true;
        setSaveState('Non salvato: caveau chiuso', 'warn');
        handleError(err);
        return false;
    }
}

/* ───────────────────────── cruscotto ed elenco ───────────────────────── */
async function refresh() {
    if (!unlocked) return;
    try { cache = await store.listPratiche(); }
    catch (err) { return handleError(err); }
    renderHome();
    renderList();
}

function card(p) {
    if (p.unreadable) {
        return h('li', { class: 'pratica unreadable' },
            h('div', {}, h('strong', {}, 'Scheda non leggibile'), h('span', {}, 'Cifrata con un caveau precedente, non più recuperabile.')),
            h('button', { type: 'button', class: 'btn btn-danger btn-sm', onclick: async () => {
                if (!(await bridge?.reauth('🗑️🔑 Inserisci il PIN per eliminare la scheda:'))) return;
                if (!(await ask('Eliminare la scheda?', 'I dati andranno persi definitivamente.', [{ text: 'Annulla', value: null, class: 'btn-outline' }, { text: 'Elimina', value: true, class: 'btn-danger' }]))) return;
                await store.deletePratica(p.id); refresh(); } }, 'Elimina'));
    }
    const cover = p.files.find((f) => f.thumb);
    return h('li', { class: 'pratica-row' },
        h('button', { type: 'button', class: 'pratica', onclick: () => openPratica(p.id) },
            cover ? h('img', { src: cover.thumb, alt: '' }) : h('span', { class: 'ph', 'aria-hidden': 'true' }, '📍'),
            h('div', {},
                h('strong', {}, placeOf(p.data)),
                h('span', {}, `${p.data.allerta ? ALLERTA[p.data.allerta] + ' ' : ''}${p.data.tipo || 'Emergenza da indicare'} · ${fmtDate(p.data.data_ora)}`),
                h('span', { class: 'meta' }, `${p.files.filter((f) => f.kind !== 'verbale').length} file${p.ricevuta ? ' · ' + p.ricevuta.numero : ''}`)),
            h('span', { class: `tag tag-${p.stato}` }, STATUS[p.stato])),
        p.stato === 'bozza' ? h('button', { type: 'button', class: 'btn btn-danger btn-sm', 'aria-label': `Elimina bozza ${placeOf(p.data)}`, onclick: () => deleteDraft(p) }, '🗑️') : null);
}

function renderHome() {
    const ok = cache.filter((p) => !p.unreadable);
    const stat = (n, label, filter) => h('button', { type: 'button', class: 'stat', onclick: () => { $('#pratiche-filter').value = filter; go('pratiche'); } },
        h('b', {}, String(n)), h('span', {}, label));
    $('#home-stats').replaceChildren(
        stat(ok.filter((p) => p.stato === 'bozza').length, 'Bozze', 'bozza'),
        stat(ok.filter((p) => p.stato === 'in_coda').length, 'Da inviare', 'in_coda'),
        stat(ok.filter((p) => p.stato === 'inviata').length, 'Inviate', 'inviata'));
    $('#home-list').replaceChildren(...(cache.length ? cache.slice(0, 5).map(card)
        : [h('li', { class: 'empty' }, 'Nessun intervento registrato. Tocca "Nuovo intervento" per iniziare.')]));
    $('#profile-warning').hidden = Boolean(profile?.nome && profile?.matricola && profile?.token);
}

function renderList() {
    const q = $('#pratiche-search').value.trim().toLowerCase();
    const f = $('#pratiche-filter').value;
    const rows = cache.filter((p) => {
        if (p.unreadable) return !q && !f;
        if (f && p.stato !== f) return false;
        const text = [placeOf(p.data), p.data.tipo, p.data.caposquadra, p.data.referente_nome, p.data.riferimento, p.ricevuta?.numero].join(' ').toLowerCase();
        return !q || text.includes(q);
    });
    $('#pratiche-list').replaceChildren(...(rows.length ? rows.map(card) : [h('li', { class: 'empty' }, 'Nessun intervento corrisponde alla ricerca.')]));
}

/* ───────────────────────── editor ───────────────────────── */
async function newPratica() {
    if (!unlocked) return bridge?.unlock();
    current = { id: uuid(), stato: 'bozza', createdAt: Date.now(), data: { data_ora: localNow(), urgenza: 'Ordinaria' }, files: [], firma: null };
    step = 0;
    dirty = true;
    if (!(await flush())) { current = null; return; }
    openEditor();
    captureGps(true);
}
async function openPratica(id) {
    try {
        await saveChain;
        const p = await store.getPratica(id);
        if (!p) return toast('Intervento non trovato.', 'error');
        current = p;
        step = p.stato === 'bozza' ? 0 : STEPS.length - 1;
        dirty = false;
        openEditor();
    } catch (err) { handleError(err); }
}
function openEditor() {
    show('editor');
    setSaveState(current.stato === 'bozza' ? 'Salvataggio automatico attivo' : STATUS[current.stato], current.stato === 'inviata' ? 'ok' : '');
    renderStep();
}

function missing(p) {
    const out = [];
    const d = p.data;
    for (const f of ALL_FIELDS) {
        if (!f.required) continue;
        const v = d[f.id];
        if (f.id === 'indirizzo') { if (!v && !(d.lat && d.lon)) out.push({ step: f.step, text: 'Indirizzo oppure posizione GPS' }); }
        else if (!v || (Array.isArray(v) && !v.length)) out.push({ step: f.step, text: f.type === 'checks' ? 'Almeno una criticità (o "Nessuna criticità")' : f.label });
        else if (f.minLength && v.trim().length < f.minLength) out.push({ step: f.step, text: `${f.label} (almeno ${f.minLength} caratteri)` });
    }
    if (!p.firma) out.push({ step: 'invio', text: 'Firma del caposquadra' });
    if (!d.dichiarazione) out.push({ step: 'invio', text: 'Conferma della dichiarazione' });
    if (!profile?.nome || !profile?.matricola) out.push({ step: 'profilo', text: 'Dati dell\'operatore (sezione Profilo)' });
    return out;
}

function fieldControl(f) {
    const d = current.data;
    const ro = current.stato !== 'bozza';
    const id = `f-${f.id}`;
    const set = (v) => { d[f.id] = v; markDirty(); };
    if (f.type === 'checks') {
        const selected = new Set(d[f.id] || []);
        return h('fieldset', { class: 'field wide checks' },
            h('legend', {}, f.label, f.required ? h('em', {}, ' *') : null),
            f.options.map((o) => h('label', {}, h('input', { type: 'checkbox', checked: selected.has(o), disabled: ro, onchange: (e) => {
                e.target.checked ? selected.add(o) : selected.delete(o);
                set(f.options.filter((x) => selected.has(x)));
            } }), h('span', {}, o))));
    }
    const common = { id, disabled: ro, value: d[f.id] || '', oninput: (e) => { set(e.target.value); check(e.target); } };
    const hint = h('small', { class: 'hint', hidden: true });
    function check(el) {
        if (f.type !== 'cf') return;
        const bad = el.value.trim() !== '' && !validCf(el.value);
        hint.hidden = !bad;
        hint.textContent = 'Codice non valido: controlla (puoi comunque proseguire).';
    }
    let control;
    if (f.type === 'textarea') control = h('textarea', { ...common, rows: f.rows || 3, maxlength: 20000 });
    else if (f.type === 'select') {
        control = h('select', { ...common, onchange: common.oninput }, h('option', { value: '' }, 'Seleziona…'), f.options.map((o) => h('option', { value: o }, o)));
        control.value = d[f.id] || '';
    } else control = h('input', { ...common, type: f.type === 'datetime-local' ? f.type : 'text', inputmode: f.inputmode, maxlength: 250, autocomplete: 'off' });
    if (f.type === 'cf') { control.setAttribute('autocapitalize', 'characters'); check(control); }
    const adesso = f.now && !ro ? h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: () => { control.value = localNow(); set(control.value); } }, '⏱️ Adesso') : null;
    return h('div', { class: `field${f.wide ? ' wide' : ''}` }, h('label', { for: id }, f.label, f.required ? h('em', {}, ' *') : null), control, adesso, hint);
}

function renderStep() {
    if (!current) return;
    const s = STEPS[step];
    $('#editor-title').textContent = placeOf(current.data);
    const gaps = new Set(missing(current).map((m) => m.step));
    $('#editor-steps').replaceChildren(...STEPS.map((x, i) => h('li', {}, h('button', {
        type: 'button', 'aria-current': i === step ? 'step' : null, class: gaps.has(x.id) ? 'todo' : 'done',
        onclick: async () => { step = i; await flush(); renderStep(); window.scrollTo(0, 0); }
    }, h('b', {}, String(i + 1)), h('span', {}, x.label)))));
    $('#editor-steps [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });

    const body = $('#editor-body');
    body.replaceChildren(...s.groups.map((g) => h('section', { class: 'card' },
        h('h3', {}, g.title),
        g.gps ? gpsBar() : null,
        h('div', { class: 'grid' }, g.fields.map(fieldControl)))));
    if (s.id === 'allegati') body.append(renderFiles());
    if (s.id === 'invio') body.append(...renderSubmit());
    $('#btn-prev').disabled = step === 0;
    $('#btn-next').hidden = step === STEPS.length - 1;
}

/* ───────────────────────── GPS ───────────────────────── */
function gpsBar() {
    const d = current.data;
    return h('div', { class: 'gps' },
        current.stato === 'bozza' ? h('button', { type: 'button', class: 'btn btn-outline', onclick: () => captureGps(false) }, '📡 Rileva posizione') : null,
        d.lat && d.lon ? h('a', { class: 'btn btn-outline', href: `geo:${encodeURIComponent(d.lat)},${encodeURIComponent(d.lon)}` }, '🗺️ Apri nella mappa') : null);
}
function captureGps(silent) {
    if (!navigator.geolocation) return silent || toast('GPS non disponibile.', 'error');
    const target = current;
    if (!silent) toast('Rilevamento della posizione…');
    navigator.geolocation.getCurrentPosition((pos) => {
        gpsFix = { lat: pos.coords.latitude.toFixed(6), lon: pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy), at: Date.now() };
        if (current !== target || !target || target.stato !== 'bozza' || (silent && target.data.lat)) return;
        Object.assign(target.data, { lat: gpsFix.lat, lon: gpsFix.lon, precisione: String(gpsFix.acc) });
        markDirty();
        if (STEPS[step].id === 'luogo') renderStep();
        if (!silent) toast(`Posizione acquisita (±${gpsFix.acc} m).`, 'ok');
    }, (err) => {
        if (!silent) toast(err.code === 1 ? 'Permesso di posizione negato: abilitalo nelle impostazioni del browser.' : 'Posizione non disponibile: riprova all\'aperto.', 'error');
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
}

/* ───────────────────────── foto e allegati ───────────────────────── */
async function toJpeg(blob, maxSide, quality = 0.82) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = h('canvas', { width: Math.max(1, Math.round(bmp.width * scale)), height: Math.max(1, Math.round(bmp.height * scale)) });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return { url: canvas.toDataURL('image/jpeg', quality), w: canvas.width, h: canvas.height };
}
const dataUrlBytes = (url) => Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));

function onPick(event) {
    const input = event.target;
    const list = Array.from(input.files || []);
    input.value = '';
    if (!current || current.stato !== 'bozza') return;
    const source = input.id === 'file-camera' ? 'fotocamera' : 'archivio';
    const gps = source === 'fotocamera' && gpsFix && Date.now() - gpsFix.at < 5 * 60000 ? { ...gpsFix } : null;
    pendingPicks.push(...list.map((file) => ({ file, praticaId: current.id, source, gps, pickedAt: Date.now() })));
    drainPicks().catch(handleError);
}

/** Cifra e registra i file in coda; se il caveau è chiuso restano in attesa dello sblocco. */
async function drainPicks() {
    if (adding) return;
    adding = 1;
    try {
        while (pendingPicks.length) {
            const { file, praticaId, source, gps, pickedAt } = pendingPicks[0];
            const open = current?.id === praticaId;
            const p = open ? current : await store.getPratica(praticaId);
            const drop = (why) => { pendingPicks.shift(); if (why) toast(`${file.name}: ${why}`, 'error'); };
            if (!p || p.stato !== 'bozza') { drop(); continue; }
            const isImage = /^image\/(jpeg|png|webp)$/.test(file.type);
            if (!DOC_TYPES.test(file.name)) { drop('formato non ammesso.'); continue; }
            if (file.size > MAX_FILE) { drop('supera il limite di 1000 MB.'); continue; }
            if (p.files.reduce((n, x) => n + x.size, file.size) > MAX_TOTAL) { drop('la scheda supererebbe 1 GB.'); continue; }
            if (!file.size) { drop('il file è vuoto.'); continue; }
            if (p.files.filter((f) => f.kind !== 'verbale').length >= MAX_FILES) { drop(`limite di ${MAX_FILES} file raggiunto.`); continue; }
            const hash = await store.fingerprint(file);
            if (p.files.some((f) => f.sha256 === hash)) { drop('già allegato.'); continue; }
            let thumb = null;
            if (isImage) { try { thumb = (await toJpeg(file, 320, 0.7)).url; } catch (_) { /* immagine non decodificabile */ } }
            const meta = {
                id: uuid(), name: file.name.slice(-120), mime: file.type || 'application/octet-stream', size: file.size, sha256: hash,
                kind: isImage || /\.heic$/i.test(file.name) ? 'foto' : 'allegato', caption: '', source,
                addedAt: new Date(pickedAt).toISOString(), lastModified: new Date(file.lastModified).toISOString(), gps, thumb
            };
            await store.saveFile(meta.id, p.id, file);
            // La pratica può essere stata aperta mentre il file veniva cifrato: si aggiorna la copia viva
            const target = current?.id === praticaId ? current : p;
            target.files.push(meta);
            await persist(target);
            if (current?.id === praticaId && current !== target && !current.files.some((f) => f.id === meta.id)) {
                current.files.push(meta);
                await persist(current);
            }
            pendingPicks.shift();
            if (open) { setSaveState('Salvato sul dispositivo (cifrato)', 'ok'); if (STEPS[step].id === 'allegati') renderStep(); }
        }
    } finally {
        adding = 0;
        setLockBanner();
    }
}

function renderFiles() {
    const ro = current.stato !== 'bozza';
    const files = current.files.filter((f) => f.kind !== 'verbale');
    return h('section', { class: 'card' },
        h('h3', {}, `Foto e allegati (${files.length})`),
        ro ? null : h('div', { class: 'pickers' },
            h('button', { type: 'button', class: 'btn btn-primary', onclick: () => $('#file-camera').click() }, '📷 Scatta foto'),
            h('button', { type: 'button', class: 'btn btn-outline', onclick: () => $('#file-gallery').click() }, '🖼️ Dalla galleria'),
            h('button', { type: 'button', class: 'btn btn-outline', onclick: () => $('#file-docs').click() }, '📎 Allega documento')),
        h('p', { class: 'note' }, 'I file originali sono conservati senza modifiche, cifrati, con impronta SHA-256. Massimo 25 MB ciascuno.'),
        h('ul', { class: 'files' }, files.length ? files.map((f) => h('li', {},
            h('button', { type: 'button', class: 'preview', 'aria-label': `Apri ${f.name}`, onclick: () => openFile(f) },
                f.thumb ? h('img', { src: f.thumb, alt: f.caption || f.name }) : h('span', { class: 'ph' }, '📄')),
            h('input', { type: 'text', placeholder: 'Didascalia (es. facciata nord)', value: f.caption, maxlength: 200, disabled: ro, 'aria-label': `Didascalia di ${f.name}`, oninput: (e) => { f.caption = e.target.value; markDirty(); } }),
            h('small', {}, `${f.name} · ${fmtSize(f.size)}${f.gps ? ' · 📍' : ''}`),
            ro ? null : h('button', { type: 'button', class: 'btn btn-danger btn-sm', 'aria-label': `Elimina ${f.name}`, onclick: () => removeFile(f) }, '🗑️ Elimina')
        )) : h('li', { class: 'empty' }, 'Nessun file allegato.')));
}

async function removeFile(f) {
    if (current?.stato !== 'bozza') return;
    if (!(await ask('Rimuovere il file?', f.name, [{ text: 'Annulla', value: null, class: 'btn-outline' }, { text: 'Rimuovi', value: true, class: 'btn-danger' }]))) return;
    const before = current.files;
    current.files = before.filter((x) => x.id !== f.id);
    try {
        await persist(current);
        await store.deleteFile(f.id);
    } catch (err) {
        current.files = before;
        return handleError(err);
    }
    renderStep();
}

async function openFile(f) {
    try {
        const bytes = await store.readFile(f.id);
        const viewable = /^image\/(jpeg|png|webp)$/.test(f.mime);
        const url = URL.createObjectURL(new Blob([bytes], { type: viewable ? f.mime : 'application/octet-stream' }));
        const body = h('div', { class: 'lightbox' },
            viewable ? h('img', { src: url, alt: f.caption || f.name }) : h('p', {}, 'Anteprima non disponibile per questo formato.'),
            h('dl', {},
                h('dt', {}, 'File'), h('dd', {}, `${f.name} (${fmtSize(f.size)})`),
                h('dt', {}, 'Acquisito'), h('dd', {}, fmtDate(f.addedAt)),
                f.gps ? [h('dt', {}, 'Posizione'), h('dd', {}, `${f.gps.lat}, ${f.gps.lon} (±${f.gps.acc} m)`)] : null,
                h('dt', {}, 'SHA-256'), h('dd', { class: 'mono' }, f.sha256)));
        const buttons = [{ text: 'Scarica copia', value: 'save', class: 'btn-outline' }, { text: 'Chiudi', value: null, class: 'btn-primary' }];
        if (current?.stato === 'bozza') buttons.unshift({ text: 'Rimuovi', value: 'delete', class: 'btn-danger' });
        const choice = await ask(f.caption || f.name, body, buttons);
        if (choice === 'save') download(f.name, bytes, f.mime);
        if (choice === 'delete') await removeFile(f);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { handleError(err); }
}

function download(name, bytes, mime) {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* ───────────────────────── firma e invio ───────────────────────── */
function signaturePad() {
    if (current.stato !== 'bozza') return h('img', { class: 'signature', src: current.firma, alt: 'Firma del caposquadra' });
    const canvas = h('canvas', { class: 'signature', width: 900, height: 300, 'aria-label': 'Riquadro per la firma' });
    const ctx = canvas.getContext('2d');
    const clear = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 900, 300); };
    clear();
    if (current.firma) {
        const img = new Image();
        img.onload = () => ctx.drawImage(img, 0, 0);
        img.src = current.firma;
    }
    let drawing = false;
    const point = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * 900 / r.width, (e.clientY - r.top) * 300 / r.height]; };
    canvas.addEventListener('pointerdown', (e) => {
        drawing = true;
        canvas.setPointerCapture(e.pointerId);
        ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1f4d';
        ctx.beginPath();
        ctx.moveTo(...point(e));
    });
    canvas.addEventListener('pointermove', (e) => { if (drawing) { ctx.lineTo(...point(e)); ctx.stroke(); } });
    const end = () => {
        if (!drawing) return;
        drawing = false;
        current.firma = canvas.toDataURL('image/jpeg', 0.9);
        markDirty();
        updateChecklist();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    return h('div', {}, canvas, h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: () => { clear(); current.firma = null; markDirty(); updateChecklist(); } }, 'Cancella firma'));
}

function updateChecklist() {
    const box = $('#checklist');
    if (!box || !current || current.stato !== 'bozza') return;
    const gaps = missing(current);
    box.replaceChildren(gaps.length
        ? h('div', { class: 'alert alert-warn' }, h('strong', {}, 'Per inviare mancano:'),
            h('ul', {}, gaps.map((g) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => {
                if (g.step === 'profilo') return go('impostazioni');
                step = STEPS.findIndex((s) => s.id === g.step);
                renderStep();
            } }, g.text)))))
        : h('div', { class: 'alert alert-ok' }, 'Scheda completa: puoi inviarla alla sala operativa.'));
    $('#btn-send').disabled = gaps.length > 0;
}

function renderSubmit() {
    const p = current;
    const draft = p.stato === 'bozza';
    const sign = h('section', { class: 'card' },
        h('h3', {}, 'Firma del caposquadra'),
        h('p', { class: 'note' }, 'Firma grafica apposta sul dispositivo: non sostituisce la firma digitale qualificata, se richiesta.'),
        signaturePad(),
        h('label', { class: 'declaration' }, h('input', { type: 'checkbox', checked: Boolean(p.data.dichiarazione), disabled: !draft,
            onchange: (e) => { p.data.dichiarazione = e.target.checked; markDirty(); updateChecklist(); } }),
            h('span', {}, 'Confermo che quanto riportato corrisponde alla situazione rilevata durante l\'intervento.')));

    const actions = h('section', { class: 'card' },
        h('h3', {}, 'Invio alla sala operativa'),
        p.ricevuta ? h('div', { class: 'alert alert-ok' }, h('strong', {}, `Ricevuta ${p.ricevuta.numero}`), h('p', {}, `Acquisita dal server il ${fmtDate(p.ricevuta.ricevutaIl)}`), h('p', { class: 'mono' }, `SHA-256 ${p.ricevuta.sha256}`)) : null,
        p.errore && p.stato !== 'inviata' ? h('div', { class: 'alert alert-error' }, p.errore) : null,
        draft ? h('div', { id: 'checklist' }) : null,
        h('progress', { id: 'send-progress', max: 1, value: 0, hidden: true }),
        h('div', { class: 'actions' },
            draft ? h('button', { type: 'button', id: 'btn-send', class: 'btn btn-primary btn-lg', onclick: submit }, '📤 Invia alla sala operativa') : null,
            p.stato === 'in_coda' ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => processQueue(true) }, '🔁 Riprova ora') : null,
            p.stato === 'in_coda' ? h('button', { type: 'button', class: 'btn btn-outline', onclick: backToDraft }, '✏️ Riporta in bozza') : null,
            h('button', { type: 'button', class: 'btn btn-outline', onclick: () => exportPdf().catch(handleError) }, '📄 Scarica PDF'),
            h('button', { type: 'button', class: 'btn btn-outline', onclick: () => exportZip().catch(handleError) }, '🗜️ Pacchetto ZIP (per PEC)'),
            p.stato !== 'in_coda' ? h('button', { type: 'button', class: 'btn btn-danger', onclick: removeCurrent }, '🗑️ Elimina dal dispositivo') : null));
    queueMicrotask(updateChecklist);
    return [sign, actions];
}

async function deleteDraft(p) {
    if (p.stato !== 'bozza' || !unlocked) return;
    const fromEditor = current?.id === p.id;
    if (fromEditor && !(await flush())) return;
    if (!(await bridge?.reauth('🗑️🔑 Inserisci il PIN per eliminare la bozza:'))) return;
    const yes = await ask('Eliminare la bozza?', `${placeOf(p.data)}: dati, foto e documenti andranno persi definitivamente.`,
        [{ text: 'Annulla', value: null, class: 'btn-outline' }, { text: 'Elimina', value: true, class: 'btn-danger' }]);
    if (!yes) { if (!fromEditor) await refresh(); return; }
    try {
        clearTimeout(saveTimer);
        if (fromEditor) dirty = false;
        await saveChain;
        await store.deletePratica(p.id);
        if (fromEditor) { current = null; await go('pratiche'); } else await refresh();
        toast('Bozza eliminata.');
    } catch (err) { handleError(err); }
}

async function removeCurrent() {
    if (current?.stato === 'bozza') return deleteDraft(current);
    const sent = current.stato === 'inviata';
    const yes = await ask('Eliminare l\'intervento?', sent ? 'La copia già ricevuta dalla sala operativa non viene toccata.' : 'La scheda non è stata inviata: dati e foto andranno persi definitivamente.',
        [{ text: 'Annulla', value: null, class: 'btn-outline' }, { text: 'Elimina', value: true, class: 'btn-danger' }]);
    if (!yes) return;
    try {
        clearTimeout(saveTimer);
        dirty = false;
        await saveChain;
        await store.deletePratica(current.id);
        current = null;
        await go('pratiche');
    } catch (err) { handleError(err); }
}

/* ───────────────────────── PDF e ZIP ───────────────────────── */
async function buildReport(p, author) {
    const d = p.data;
    const who = p.agente || author || {};
    const pdf = new PdfDocument(`${who.ente || 'Protezione Civile'}${who.ufficio ? ' - ' + who.ufficio : ''}`,
        'Documento riservato - contiene dati personali. Non sostituisce le comunicazioni di emergenza.');
    pdf.title('SCHEDA DI INTERVENTO - PROTEZIONE CIVILE');
    pdf.paragraph(`Riferimento interno: ${p.id}`, 8.5);
    pdf.section('Operatore compilatore');
    pdf.field('Cognome e nome', who.nome);
    pdf.field('Codice volontario', who.matricola);
    pdf.field('Ruolo', who.qualifica);
    for (const s of STEPS) {
        for (const g of s.groups) {
            const filled = g.fields.filter((f) => d[f.id] && (!Array.isArray(d[f.id]) || d[f.id].length));
            if (!filled.length) continue;
            pdf.section(g.title);
            for (const f of filled) {
                if (f.type === 'checks') d[f.id].forEach((v) => pdf.paragraph('• ' + v));
                else if (f.type === 'textarea') { pdf.paragraph(f.label, 9, true); pdf.paragraph(d[f.id]); }
                else pdf.field(f.label, f.type === 'datetime-local' ? fmtDate(d[f.id]) : d[f.id]);
            }
        }
    }
    const files = p.files.filter((f) => f.kind !== 'verbale');
    if (files.length) {
        pdf.section('Elenco dei file allegati e impronte');
        files.forEach((f, i) => {
            pdf.need(40);
            pdf.paragraph(`${i + 1}. ${f.name} (${fmtSize(f.size)})${f.caption ? ' - ' + f.caption : ''}`, 9, true);
            pdf.paragraph(`SHA-256 ${f.sha256} - acquisito il ${fmtDate(f.addedAt)}${f.gps ? ` - GPS ${f.gps.lat}, ${f.gps.lon}` : ''}`, 7.5);
        });
    }
    pdf.section('Sottoscrizione');
    pdf.paragraph(d.dichiarazione ? 'Si conferma che quanto riportato corrisponde alla situazione rilevata durante l\'intervento.' : 'BOZZA non sottoscritta.');
    if (p.firma) {
        const img = new Image();
        img.src = p.firma;
        await img.decode();
        pdf.image({ bytes: dataUrlBytes(p.firma), w: img.naturalWidth, h: img.naturalHeight }, 220, 75, who.nome || '');
    }
    const photos = files.filter((f) => f.thumb);
    if (photos.length) {
        pdf.newPage();
        pdf.section('Documentazione fotografica');
        for (const [i, f] of photos.entries()) {
            const bytes = await store.readFile(f.id);
            const jpg = await toJpeg(new Blob([bytes], { type: f.mime }), 1400, 0.8);
            pdf.image({ bytes: dataUrlBytes(jpg.url), w: jpg.w, h: jpg.h }, pdf.inner, 310, `Foto ${i + 1}: ${f.caption || f.name} - ${fmtDate(f.addedAt)}`);
        }
    }
    return pdf.build();
}

const baseName = (p) => `intervento_${(p.data.data_ora || '').slice(0, 10)}_${p.id.slice(0, 8)}`;

async function exportPdf() {
    await flush();
    download(`${baseName(current)}.pdf`, await buildReport(current, profile), 'application/pdf');
}

async function exportZip() {
    const ok = await ask('Esportare il pacchetto?', 'Il file ZIP NON è cifrato. Trasmettilo solo con i canali della tua organizzazione (es. PEC) ed eliminalo poi dal dispositivo.',
        [{ text: 'Annulla', value: null, class: 'btn-outline' }, { text: 'Esporta', value: true, class: 'btn-primary' }]);
    if (!ok) return;
    await flush();
    const p = current;
    const entries = [{ name: 'scheda.pdf', bytes: await buildReport(p, profile) }];
    const files = p.files.filter((f) => f.kind !== 'verbale');
    for (const [i, f] of files.entries()) {
        entries.push({ name: `allegati/${String(i + 1).padStart(2, '0')}_${f.name.replace(/[^\p{L}\p{N}._ -]/gu, '_')}`, bytes: await store.readFile(f.id) });
    }
    entries.push({ name: 'dati.json', bytes: new TextEncoder().encode(JSON.stringify(wireData(p, p.agente || profile), null, 2)) });
    const sums = [];
    for (const e of entries) sums.push(`${await sha256(e.bytes)}  ${e.name}`);
    entries.push({ name: 'SHA256SUMS.txt', bytes: new TextEncoder().encode(sums.join('\n') + '\n') });
    download(`${baseName(p)}.zip`, buildZip(entries), 'application/zip');
}

const wireData = (p, agente) => ({
    id: p.id,
    creata: new Date(p.createdAt).toISOString(),
    agente: agente && { nome: agente.nome, matricola: agente.matricola, qualifica: agente.qualifica, ente: agente.ente, ufficio: agente.ufficio },
    dati: p.data,
    sezioni: sections(p.data)
});

/** Vista leggibile (etichette e valori) usata dalla pagina ufficio. */
const sections = (d) => STEPS.flatMap((s) => s.groups).map((g) => ({
    titolo: g.title,
    campi: g.fields.filter((f) => d[f.id] && (!Array.isArray(d[f.id]) || d[f.id].length))
        .map((f) => [f.label, f.type === 'datetime-local' ? fmtDate(d[f.id]) : Array.isArray(d[f.id]) ? d[f.id].join('\n') : d[f.id]])
})).filter((g) => g.campi.length);

/* ───────────────────────── invio ───────────────────────── */
async function submit() {
    const p = current;
    if (missing(p).length) return updateChecklist();
    if (!profile.token) { toast('Inserisci il codice di invio nel Profilo.', 'error'); return go('impostazioni'); }
    const yes = await ask('Inviare la scheda?', 'Dopo l\'invio la scheda non sarà più modificabile.',
        [{ text: 'Annulla', value: null, class: 'btn-outline' }, { text: 'Invia', value: true, class: 'btn-primary' }]);
    if (!yes) return;
    $('#btn-send').disabled = true;
    try {
        await flush();
        p.agente = { nome: profile.nome, matricola: profile.matricola, qualifica: profile.qualifica, ente: profile.ente, ufficio: profile.ufficio };
        // Il PDF è generato una sola volta: i tentativi successivi riprendono con la stessa impronta.
        const bytes = await buildReport(p, p.agente);
        const verbale = { id: uuid(), name: 'scheda.pdf', mime: 'application/pdf', size: bytes.length, sha256: await sha256(bytes), kind: 'verbale', caption: 'Scheda di intervento', addedAt: new Date().toISOString(), gps: null, thumb: null };
        await store.saveFile(verbale.id, p.id, bytes.buffer);
        p.files.push(verbale);
        p.stato = 'in_coda';
        p.errore = '';
        await persist(p);
        renderStep();
        setSaveState('In attesa di invio');
        await processQueue(true);
    } catch (err) {
        handleError(err);
        renderStep();
    }
}

async function backToDraft() {
    if (sending) return toast('Invio in corso: attendi.');
    try { await outbox('OUTBOX_REMOVE', { id: current.id }); if (await status(profile, current.id).catch(() => null)) return processQueue(); } catch (err) { return handleError(err); }
    const old = current.files.filter((f) => f.kind === 'verbale');
    current.files = current.files.filter((f) => f.kind !== 'verbale');
    current.stato = 'bozza';
    current.errore = '';
    try {
        await persist(current);
        for (const f of old) await store.deleteFile(f.id);
        openEditor();
    } catch (err) { handleError(err); }
}

async function processQueue(manual = false) {
    if (sending || !unlocked) return;
    if (!profile?.token) return;
    sending = true;
    try {
        const queue = (await store.listPratiche()).filter((p) => p.stato === 'in_coda');
        for (const item of queue) {
            const key = `${profile.matricola}:${profile.token}`;
            if (!manual && blocked.get(item.id) === key) continue;
            const p = current?.id === item.id ? current : item;
            const files = p.files.map(({ thumb, ...f }) => f);
            try {
                let receipt = navigator.onLine ? await status(profile, p.id).catch(() => null) : null;
                if (!receipt) {
                    const queued = (await outbox('OUTBOX_LIST')).items.find((x) => x.id === p.id);
                    if (!queued || (manual && queued.stopped)) await enqueue(profile, wireData(p, p.agente), files, store.readBlob);
                    else if (queued.stopped) throw new Error('Il server ha rifiutato la scheda: controlla il codice di invio e premi «Riprova ora».');
                    else if (manual) outbox('OUTBOX_FLUSH').catch(() => {});
                    p.errore = '';
                    if (manual) toast('Scheda in coda cifrata: parte anche a caveau chiuso.', 'ok');
                } else {
                    p.stato = 'inviata';
                    p.ricevuta = receipt;
                    p.errore = '';
                    toast(`Inviata alla sala operativa. Ricevuta ${receipt.numero}`, 'ok');
                    bridge?.log('success', `📤 Scheda inviata alla sala operativa: ricevuta ${receipt.numero}`);
                }
                await persist(p);
            } catch (err) {
                if (err instanceof VaultLockedError) throw err;
                const changed = p.errore !== err.message;
                p.errore = err.message;
                await persist(p);
                if (manual || changed) toast(err.message, 'error');
            }
            // Pratica riaperta durante l'invio: la copia a schermo non deve restare "in attesa"
            if (current?.id === p.id) { current = p; renderStep(); setSaveState(STATUS[p.stato], p.stato === 'inviata' ? 'ok' : ''); }
        }
        if (!current) await refresh();
    } catch (err) { handleError(err); }
    finally { sending = false; }
}

/* ───────────────────────── profilo ───────────────────────── */
function fillProfileForm() {
    const form = $('#profile-form');
    for (const el of form.elements) if (el.name) el.value = profile?.[el.name] || '';
}
async function saveProfileForm(event) {
    event.preventDefault();
    if (!unlocked) return bridge?.unlock();
    const data = Object.fromEntries(new FormData(event.target));
    for (const k of Object.keys(data)) data[k] = data[k].trim();
    try {
        await store.saveProfile(data);
        profile = data;
        toast('Profilo salvato.', 'ok');
        processQueue();
    } catch (err) { handleError(err); }
}
async function testConnection() {
    const data = Object.fromEntries(new FormData($('#profile-form')));
    if (!data.matricola || !data.token) return toast('Inserisci codice volontario e codice di invio.', 'error');
    try {
        const res = await ping({ matricola: data.matricola.trim(), token: data.token.trim() });
        toast(`Collegamento riuscito: ${res.ente}`, 'ok');
    } catch (err) { toast(err.message, 'error'); }
}

/* ───────────────────────── avvio ───────────────────────── */
function updateNet() {
    const chip = $('#net-chip');
    chip.textContent = navigator.onLine ? 'Online' : 'Senza rete';
    chip.dataset.online = navigator.onLine;
}

window.Sopralluoghi = Object.freeze({
    countUnsent: async () => {
        try {
            return await store.countUnsent();
        } catch (_) { return 0; }
    },
    destroyAll: store.destroyAll
});

document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
document.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', newPratica));
$('#btn-prev').addEventListener('click', async () => { step--; await flush(); renderStep(); window.scrollTo(0, 0); });
$('#btn-next').addEventListener('click', async () => { step++; await flush(); renderStep(); window.scrollTo(0, 0); });
$('#btn-close-editor').addEventListener('click', () => go('pratiche'));
$('#btn-unlock').addEventListener('click', () => bridge?.unlock());
$('#pratiche-search').addEventListener('input', renderList);
$('#pratiche-filter').addEventListener('change', renderList);
$('#profile-form').addEventListener('submit', saveProfileForm);
$('#btn-ping').addEventListener('click', testConnection);

// Tema chiaro/scuro: segue il dispositivo finché non si sceglie con il pulsante in alto.
const THEME_KEY = 'protezione_tema';
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
let theme = null;
try { theme = localStorage.getItem(THEME_KEY); } catch (_) {}
const isDark = () => theme ? theme === 'dark' : darkQuery.matches;
function applyTheme() {
    if (theme) document.documentElement.dataset.theme = theme;
    const dark = isDark();
    $('#btn-theme').textContent = dark ? '☀️' : '🌙';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f1317' : '#0a3a75');
}
$('#btn-theme').addEventListener('click', () => {
    theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) {}
    applyTheme();
});
darkQuery.addEventListener('change', applyTheme);
applyTheme();
for (const id of ['#file-camera', '#file-gallery', '#file-docs']) $(id).addEventListener('change', onPick);

window.addEventListener('pa:unlocked', onUnlocked);
window.addEventListener('pa:locked', onLocked);
window.addEventListener('online', () => { updateNet(); processQueue(); });
// Al ritorno in primo piano ritenta subito (in background i timer vengono rallentati).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && unlocked) processQueue(); });
window.addEventListener('offline', updateNet);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('beforeunload', (e) => { if (dirty || pendingPicks.length) e.preventDefault(); });
setInterval(() => { if (unlocked) processQueue(); }, 90000);
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'UPLOAD_RECEIPT') processQueue(); });
updateNet();
show('home');

(async () => {
    bridge = window.PanzerBridge;
    // Se la sessione è già aperta (ricarica pagina) l'evento di sblocco può precedere o seguire.
    for (let i = 0; i < 10 && !unlocked; i++) {
        const state = await bridge.vaultState();
        if (state.unlocked) return onUnlocked();
        if (state.configured) break;
        await new Promise((r) => setTimeout(r, 1000));
    }
    setLockBanner();
})();

window.__sopralluoghiOk = true;
