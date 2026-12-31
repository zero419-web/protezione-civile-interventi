<?php
// Gestione utenze, solo da riga di comando. Licenza: EUPL v1.2.
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/lib.php';

[, $cmd, $a, $b] = $argv + [1 => '', 2 => '', 3 => ''];
$users = users();
$save = fn(array $u) => write_json(data_dir() . '/utenti.json', $u);

if ($cmd === 'ente' && $a !== '') {
    $users['ente'] = $a;
    $save($users);
    echo "Ente impostato: $a\n";
} elseif ($cmd === 'agente' && preg_match(MATRICOLA_RE, $a) && $b !== '') {
    $token = implode('-', str_split(strtoupper(bin2hex(random_bytes(10))), 5));
    $users['agenti'][$a] = ['nome' => $b, 'token_sha256' => hash('sha256', $token)];
    $save($users);
    echo "Agente $a ($b) abilitato.\nCodice di invio (mostrato una sola volta): $token\n";
} elseif ($cmd === 'ufficio' && preg_match(MATRICOLA_RE, $a)) {
    $password = bin2hex(random_bytes(10));
    $users['ufficio'][$a] = password_hash($password, PASSWORD_DEFAULT);
    $save($users);
    echo "Utente ufficio: $a\nPassword (mostrata una sola volta): $password\n";
} elseif ($cmd === 'revoca' && $a !== '') {
    unset($users['agenti'][$a], $users['ufficio'][$a]);
    $save($users);
    echo "Accesso revocato: $a\n";
} else {
    echo "Uso:\n  php api/gestione.php ente \"Gruppo di ...\"\n  php api/gestione.php agente CODICE \"Cognome Nome\"\n"
       . "  php api/gestione.php ufficio NOMEUTENTE\n  php api/gestione.php revoca CODICE|NOMEUTENTE\n"
       . 'Cartella dati: ' . data_dir() . "\n";
}
