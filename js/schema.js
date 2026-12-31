/**
 * 📋 Struttura della scheda di intervento di Protezione Civile. Per adattarla al proprio
 * Gruppo o Ente basta modificare questo file: maschera, controlli, PDF e sala operativa seguono.
 * Voci e criticità sono indicative: vanno allineate alle procedure locali.
 * Licenza: EUPL v1.2.
 */
const numero = (id, label, extra = {}) => ({ id, label, inputmode: 'numeric', ...extra });

export const STEPS = [
    { id: 'intervento', label: 'Attivazione', groups: [
        { title: 'Dati dell\'attivazione', fields: [
            { id: 'data_ora', label: 'Data e ora di attivazione', type: 'datetime-local', required: true },
            { id: 'tipo', label: 'Tipo di emergenza', type: 'select', required: true,
              options: ['Alluvione / allagamento', 'Frana / smottamento', 'Incendio boschivo o di interfaccia', 'Terremoto / verifica danni', 'Neve e ghiaccio', 'Vento forte / alberi caduti', 'Ricerca persone disperse', 'Assistenza alla popolazione', 'Presidio di evento', 'Esercitazione', 'Altro'] },
            { id: 'allerta', label: 'Livello di allerta', type: 'select', options: ['Verde', 'Gialla', 'Arancione', 'Rossa'] },
            { id: 'urgenza', label: 'Priorità', type: 'select', options: ['Ordinaria', 'Alta', 'Urgente (persone in pericolo)'] },
            { id: 'origine', label: 'Attivazione ricevuta da', type: 'select',
              options: ['Sala operativa', 'Sindaco / COC', 'Prefettura', 'Vigili del Fuoco', 'Segnalazione di cittadino', 'Monitoraggio sul territorio'] },
            { id: 'riferimento', label: 'Numero o protocollo di attivazione' }
        ] },
        { title: 'Tempi', fields: [
            { id: 'ora_arrivo', label: 'Arrivo sul posto', type: 'datetime-local', now: true },
            { id: 'ora_fine', label: 'Fine intervento', type: 'datetime-local', now: true }
        ] }
    ] },
    { id: 'luogo', label: 'Luogo', groups: [
        { title: 'Ubicazione', fields: [
            { id: 'indirizzo', label: 'Via / Piazza / Contrada', required: true, wide: true },
            { id: 'civico', label: 'Numero civico / Km' },
            { id: 'localita', label: 'Località / Frazione' }
        ] },
        { title: 'Posizione GPS', gps: true, fields: [
            { id: 'lat', label: 'Latitudine', inputmode: 'decimal' },
            { id: 'lon', label: 'Longitudine', inputmode: 'decimal' },
            { id: 'precisione', label: 'Precisione (metri)', inputmode: 'decimal' }
        ] },
        { title: 'Accesso all\'area', fields: [
            { id: 'accesso', label: 'Accessibilità', type: 'select', options: ['Accessibile ai mezzi', 'Solo mezzi 4x4', 'Solo a piedi', 'Non accessibile'] },
            { id: 'raccolta', label: 'Area di attesa o punto di raccolta' },
            { id: 'pericoli', label: 'Pericoli per la squadra', type: 'textarea', wide: true }
        ] }
    ] },
    { id: 'persone', label: 'Squadra e persone', groups: [
        { title: 'Squadra', fields: [
            { id: 'caposquadra', label: 'Caposquadra', required: true },
            numero('volontari', 'Volontari impiegati', { required: true }),
            { id: 'componenti', label: 'Componenti della squadra', type: 'textarea', wide: true },
            { id: 'mezzi', label: 'Mezzi impiegati', type: 'checks', wide: true,
              options: ['Autovettura', 'Fuoristrada / pick-up', 'Autocarro', 'Modulo antincendio', 'Idrovora / motopompa', 'Torre faro', 'Spargisale / lama neve', 'Imbarcazione', 'Drone'] },
            { id: 'attrezzature', label: 'Altre attrezzature', wide: true }
        ] },
        { title: 'Popolazione coinvolta', fields: [
            numero('evacuati', 'Evacuati'), numero('assistiti', 'Assistiti'), numero('feriti', 'Feriti'),
            numero('dispersi', 'Dispersi'), numero('fragili', 'Persone fragili'),
            { id: 'referente_nome', label: 'Referente sul posto' },
            { id: 'referente_tel', label: 'Telefono del referente', inputmode: 'tel' },
            { id: 'note_persone', label: 'Necessità delle persone (solo dati indispensabili)', type: 'textarea', wide: true }
        ] }
    ] },
    { id: 'accertamenti', label: 'Situazione', groups: [
        { title: 'Criticità rilevate', fields: [
            { id: 'criticita', label: 'Seleziona tutte quelle presenti', type: 'checks', wide: true, required: true, options: [
                'Strade o edifici allagati', 'Corso d\'acqua o argine critico', 'Frana o smottamento', 'Edifici lesionati', 'Viabilità interrotta',
                'Alberi, pali o coperture pericolanti', 'Fuoco attivo', 'Interruzione di acqua', 'Interruzione di energia elettrica', 'Fuga di gas',
                'Interruzione delle comunicazioni', 'Nessuna criticità rilevata'
            ] },
            { id: 'descrizione', label: 'Descrizione della situazione', type: 'textarea', required: true, minLength: 30, wide: true, rows: 8 }
        ] },
        { title: 'Azioni e richieste', fields: [
            { id: 'azioni', label: 'Azioni svolte', type: 'checks', wide: true, options: [
                'Monitoraggio e presidio', 'Transennamento dell\'area', 'Pompaggio dell\'acqua', 'Rimozione di ostacoli', 'Supporto all\'evacuazione',
                'Distribuzione di beni di prima necessità', 'Allestimento di area di accoglienza', 'Ricerca persone', 'Informazione alla popolazione'
            ] },
            { id: 'richieste', label: 'Supporto richiesto', type: 'checks', wide: true,
              options: ['Vigili del Fuoco', 'Soccorso sanitario', 'Forze dell\'ordine', 'Tecnico comunale', 'Altra squadra', 'Mezzi movimento terra'] },
            { id: 'esito', label: 'Esito', type: 'select', options: ['Risolto', 'In corso: serve presidio', 'Passato ad altro ente'] },
            { id: 'note', label: 'Note per la sala operativa', type: 'textarea', wide: true }
        ] }
    ] },
    { id: 'allegati', label: 'Foto e allegati', groups: [] },
    { id: 'invio', label: 'Firma e invio', groups: [] }
];

export const ALL_FIELDS = STEPS.flatMap((s) => s.groups.flatMap((g) => g.fields.map((f) => ({ ...f, step: s.id, group: g.title }))));
