// Pannello di controllo: si attiva solo aprendo l'app con ?spia in fondo all'indirizzo.
(() => {
  if (!location.search.includes('spia')) return;
  const errori = [], tocchi = [];
  const nome = (el) => el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '') : 'niente';
  window.addEventListener('error', (e) => errori.push(e.message ? `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})` : 'non caricato: ' + (e.target?.src || e.target?.href || '?')), true);
  window.addEventListener('unhandledrejection', (e) => errori.push('promessa: ' + (e.reason?.message || e.reason)));
  const ce = console.error.bind(console);
  console.error = (...a) => { errori.push(a.map(String).join(' ').slice(0, 160)); ce(...a); };
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#spia')) tocchi.push(nome(e.target)); }, true);
  const FILE = ['js/app.js', 'js/SDK.js', 'js/sopralluoghi.js', 'js/store.js', 'js/schema.js', 'js/report.js', 'js/invio.js', 'css/sopralluoghi.css'];
  const stato = {};
  window.addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div');
    box.id = 'spia';
    box.style.cssText = 'position:fixed;left:0;right:0;top:0;max-height:45vh;overflow:auto;z-index:2147483647;background:#000;color:#0f0;font:11px/1.4 monospace;padding:8px;white-space:pre-wrap;word-break:break-word';
    const testo = document.createElement('div');
    const copia = document.createElement('button');
    copia.textContent = 'COPIA';
    copia.style.cssText = 'font:14px sans-serif;padding:8px 16px;margin-bottom:6px';
    copia.onclick = () => navigator.clipboard?.writeText(testo.textContent);
    box.append(copia, testo);
    document.body.appendChild(box);
    FILE.forEach((f) => fetch(f, { cache: 'no-store' }).then(async (r) => { stato[f] = r.status + ' ' + (r.headers.get('content-type') || '').split(';')[0] + ' ' + (await r.arrayBuffer()).byteLength; }, () => { stato[f] = 'errore di rete'; }));
    const render = () => {
      const nav = document.querySelector('.nav [data-view=impostazioni]');
      const r = nav?.getBoundingClientRect();
      const sopra = r && r.width ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
      testo.textContent = [
        'indirizzo: ' + location.origin + location.pathname,
        'motore PIN avviato: ' + !!window.PanzerBridge,
        'modulo sopralluoghi avviato: ' + !!window.__sopralluoghiOk,
        'service worker attivo: ' + !!navigator.serviceWorker?.controller,
        'sopra il pulsante Profilo: ' + (sopra ? (nav.contains(sopra) ? 'libero' : nome(sopra)) : 'pulsante non visibile'),
        'ultimi tocchi: ' + (tocchi.slice(-4).join(', ') || 'nessuno'),
        ...FILE.map((f) => f + ': ' + (stato[f] || 'in attesa')),
        'errori (' + errori.length + '):', ...errori.slice(-10)
      ].join('\n');
    };
    render();
    setInterval(render, 1000);
  });
})();
