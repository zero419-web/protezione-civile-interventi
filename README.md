# ⛑️ Protezione Civile Interventi

> [!TIP]
> 🌐 [https://zero419-web.github.io/protezione-civile-interventi/?spia](https://zero419-web.github.io/protezione-civile-interventi/?spia)
>
> `spia.js` è un pannello di diagnostica. Non serve al funzionamento normale: si attiva solo se aggiungi ?spia in fondo all'indirizzo.
>
> Compare un riquadro nero con scritte verdi che mostra:
> 
> • se il motore PIN e il modulo sopralluoghi sono partiti
>
> • se i file principali vengono scaricati, e quanto pesano
> • gli errori, gli ultimi tocchi e se qualcosa copre il pulsante "Profilo"
>

PWA per volontari e caposquadra: scheda di intervento, foto, allegati, GPS, firma, PDF/ZIP e invio alla sala operativa, anche senza rete.

Deriva da [**⚙️🪖 Panzer-Core-Framework**](https://github.com/zero419-web/Panzer-Core-Framework) di Valentino Aglianò (licenza EUPL v1.2, vedi `LICENSE`).
Non è un'app ufficiale del Dipartimento della Protezione Civile e non sostituisce il 112 né la sala operativa.

## Pubblicazione
- Usare un sito (indirizzo) separato dalle altre app: PIN e dati sono legati all'indirizzo.
- Serve HTTPS. L'invio richiede un server con **PHP**; su Netlify e simili funziona tutto tranne l'invio.
- Con sito protetto da password il manifest ha già `crossorigin="use-credentials"`.

## Sala operativa
    php api/gestione.php ente "Gruppo comunale di ..."
    php api/gestione.php agente V001 "Cognome Nome"     # codice di invio del volontario
    php api/gestione.php ufficio sala                    # accesso a api/ufficio.php

I dati ricevuti stanno nella cartella `protezione_dati`, accanto al progetto (o variabile `PROTEZIONE_DATI`).

## Adattare la scheda
Voci, criticità e mezzi sono in `js/schema.js`. Diagnostica a video: aprire l'app con `?spia`.

## Versione 3
Vedi [`CHANGELOG.md`](/CHANGELOG.md). Serve Apache con `mod_rewrite` e `AllowOverride All`, PHP con OpenSSL. La coda è cifrata con una chiave del dispositivo, non con il PIN.

---

## ⚖️ Licenza

<details>
<summary><strong>⚖️ Espandi Licenza EUPL v1.2 e Riuso PA</strong></summary>
<br>

- ⚙️📑 Progetto rilasciato sotto licenza aperta **🇪🇺 EUPL v1.2** (*European Union Public Licence*) e metadati `publiccode.yml` secondo le **Linee Guida AgID sull'acquisizione e il riuso di software per le PA (Art. 68 e 69 del CAD)**, rendendolo idoneo alla valutazione comparativa e all'adozione da parte delle amministrazioni.

- 📜 La legalità del riuso, la trasparenza del codice e la conformità ai framework normativi dell'Unione Europea sono garantiti. Consulta i file : 

   - [`LICENSE`](/LICENSE)

   - [`LICENSE.md`](/LICENSE.md)

</details>

### 🇮🇹🛰️ Proposta a catalogo N...

[[https://github.com/italia/catalogo-software/issues/73](https://github.com/italia/catalogo-software/issues/75)
