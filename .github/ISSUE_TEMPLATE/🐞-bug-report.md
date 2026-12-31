---
name: "\U0001F41E Bug Report"
about: Create a report to help us improve
title: ''
labels: ''
assignees: ''

---

---
name: "\U0001F41E Bug Report — Panzer-Core-Framework"
about: Segnala un malfunzionamento o un comportamento anomalo su Core, SDK, Sandbox
  Viewer o Demo
title: ''
labels: ''
assignees: ''

---

## 🐛 Descrizione del bug

Descrivi in modo chiaro e sintetico cosa non funziona e quale comportamento ti aspetti.

### 🔁 Come riprodurre

1. Vai su ... (es. App Agente `localhost:8080`, `api/ufficio.php`, `gestione.php`)
2. Esegui ... (es. sblocco PIN 16–32 caratteri / passkey, compilazione verbale in 6 passi, acquisizione foto, firma, salvataggio cifrato AES-256, revoca agente)
3. Osserva ...

### 🧩 Perimetro coinvolto

- [ ] Agente (telefono, tablet, PC — PIN/passkey, cruscotto, verbale in 6 passi, foto, firma, caveau AES-256)
- [ ] Ufficio (`api/ufficio.php` — elenco verbali, dettagli, foto, scarico ZIP, stato pratica)
- [ ] CLI / Gestione (`api/gestione.php` — ente, agente, ufficio pro, revoca)
- [ ] Schema / Normativa (`js/schema.js`, `js/sopralluoghi.js`)
- [ ] Archiviazione & Invio (`js/store.js`, `js/report.js`, `js/invio.js`)
- [ ] Core & Sicurezza (`js/app.js`, `js/SDK.js`, `ServiceWorker.js`, `SOPRALLUOGHI_DATI`, `.htaccess`)
- [ ] Strumenti forensi / recupero (`PANZER_BREAK_GLASS_VAULT_EXTRACTOR.html`, `PANZER_ANALISI_FORENSE_DEMO.html`)

### 🌐 Ambiente di test

- **Browser e versione:** (es. Chrome / Edge / Brave / Safari)
- **Sistema operativo e dispositivo:** (es. Android / iOS / Windows / Linux — telefono, tablet, PC)
- **Contesto HTTPS / rete:** (es. `localhost`, HTTPS con certificato valido, offline senza rete, rientro in connessione, Incognito / Modalità Protetta, sito protetto da password)
- **Server / runtime:** (es. PHP 8.1+ con `mbstring` e `zip`, Apache, XAMPP, Nginx)

### 📋 Log, errori o dettagli utili

Incolla qui eventuali messaggi di console, log PHP/server, codici di errore o note aggiuntive (**evitando dati sensibili, verbali reali, foto o chiavi reali**).
