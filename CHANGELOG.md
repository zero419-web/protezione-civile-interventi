# Changelog
## 3.0.0 - 2026-12-31
- Invio tramite la coda Smart Upload del Service Worker: ritentato ogni 10 minuti, anche a caveau chiuso.
- Nuovo ricevitore `api/gateway.php` (blocchi cifrati, autenticazione, dati in sala operativa).
- Service Worker: `OUTBOX_REMOVE`, stop dopo un rifiuto, ricevuta `UPLOAD_RECEIPT`, cache `PC3`.
- Allegati fino a 1000 MB, salvati a blocchi di 16 MB.
- Anche le schede non leggibili si eliminano solo con PIN e conferma.
