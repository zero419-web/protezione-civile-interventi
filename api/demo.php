<?php
// DEMO: crea le utenze di prova e invia una scheda finta all'Ente. Solo dal PC stesso. Cancellare dal server vero.
declare(strict_types=1);

$host = preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'] ?? '');
if (
    !in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
    || !in_array($host, ['localhost', '127.0.0.1', '[::1]'], true)
) {
    http_response_code(404);
    exit;
}

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');

function h(mixed $v): string
{
    return htmlspecialchars((string) $v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

$inApiDir = basename(__DIR__) === 'api';
$libCandidates = $inApiDir
    ? [__DIR__ . '/lib.php', dirname(__DIR__) . '/api/lib.php']
    : [__DIR__ . '/api/lib.php', __DIR__ . '/lib.php'];

$libPath = null;
foreach ($libCandidates as $candidate) {
    if (is_file($candidate)) {
        $libPath = $candidate;
        break;
    }
}

$apiBase = $inApiDir ? '.' : 'api';
$ufficioUrl = $apiBase . '/ufficio.php';

$token = '';
$password = '';
$error = '';

try {
    if ($libPath === null) {
        throw new RuntimeException('Impossibile trovare lib.php (verificare la posizione di demo.php rispetto ad api/).');
    }
    require $libPath;

    if ($_SERVER['REQUEST_METHOD'] === 'POST' && ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') === 'same-origin') {
        $users = users();
        $token = implode('-', str_split(strtoupper(bin2hex(random_bytes(10))), 5));
        $password = bin2hex(random_bytes(6));
        $users['agenti']['DEMO'] = ['nome' => 'Prova Demo', 'token_sha256' => hash('sha256', $token)];
        $users['ufficio']['demo'] = password_hash($password, PASSWORD_DEFAULT);
        write_json(data_dir() . '/utenti.json', $users);
    }
} catch (Throwable $e) {
    error_log('sopralluoghi demo.php: ' . $e->getMessage());
    http_response_code(500);
    $error = $e->getMessage();
}
?>
<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Demo invio all'Ente</title>
<style>body{font:16px/1.5 system-ui;max-width:520px;margin:24px auto;padding:0 16px}button{font:inherit;padding:10px 16px}code,pre{background:#eef;padding:2px 6px;white-space:pre-wrap;word-break:break-all}.err{color:#b3261e;background:#fdecea;padding:10px 12px;border-radius:8px}</style>
<h1>Demo invio all'Ente</h1>
<?php if ($error !== ''): ?>
<p class="err">Errore: <?= h($error) ?></p>
<?php endif ?>
<form method="post"><button>1. Crea utenze di prova</button></form>
<?php if ($token !== ''): ?>
<p>Nell'app (Profilo): codice/matricola <code>DEMO</code>, codice di invio <code><?= h($token) ?></code></p>
<p>In <a href="<?= h($ufficioUrl) ?>" target="_blank"><?= h($ufficioUrl) ?></a>: utente <code>demo</code>, password <code><?= h($password) ?></code></p>
<p><button id="send">2. Invia scheda di prova</button></p>
<pre id="out"></pre>
<script>
const token = <?= json_encode($token, JSON_UNESCAPED_UNICODE) ?>;
const apiBase = <?= json_encode($apiBase, JSON_UNESCAPED_UNICODE) ?>;
const out = document.getElementById('out');
const uuid = () => crypto.randomUUID();
async function call(query, body) {
    const candidates = [
        `${apiBase}/index.php?${query}`,
        `index.php?${query}`,
        `api/index.php?${query}`
    ];
    const uniqueCandidates = [...new Set(candidates)];
    let lastErr = null;
    for (const url of uniqueCandidates) {
        const res = await fetch(url, { method: 'POST', headers: { 'X-Matricola': 'DEMO', 'X-Token': token }, body });
        const text = await res.text();
        if (res.status === 404) {
            lastErr = new Error('HTTP 404 su ' + url + ': ' + text.slice(0, 120));
            continue;
        }
        let json;
        try { json = JSON.parse(text); } catch { throw new Error('HTTP ' + res.status + ' su ' + url + ': ' + text.slice(0, 200)); }
        if (!json.ok) throw new Error(json.error);
        return json;
    }
    throw lastErr || new Error('Endpoint API non trovato');
}
document.getElementById('send').onclick = async () => {
    try {
        out.textContent = 'Invio...';
        const bytes = new TextEncoder().encode('Allegato di prova');
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
        const id = uuid(), file = uuid();
        const init = await call('a=init', JSON.stringify({
            pratica: { id, dati: { tipo: 'PROVA DEMO', indirizzo: 'Via di Prova', civico: '1' } },
            files: [{ id: file, name: 'prova.txt', mime: 'text/plain', size: bytes.length, sha256: hash }]
        }));
        await call(`a=chunk&p=${id}&f=${file}&offset=${init.offsets[file]}`, bytes);
        const done = await call(`a=commit&p=${id}`);
        out.textContent = 'RICEVUTO dall\'Ente. Numero: ' + done.receipt.numero;
    } catch (e) { out.textContent = 'ERRORE: ' + e.message; }
};
</script>
<?php endif ?>
