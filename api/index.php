<?php
// API di ricezione delle schede di intervento. Licenza: EUPL v1.2.
declare(strict_types=1);
require __DIR__ . '/lib.php';

const MAX_CHUNK = 1048576;
const MAX_FILE = 41943040;   // 40 MB
const MAX_TOTAL = 629145600; // 600 MB
const MAX_FILES = 70;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
ini_set('display_errors', '0');

function reply(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}
function fail(string $message, int $status = 400, bool $retry = false): never
{
    reply(['ok' => false, 'error' => $message, 'retry' => $retry], $status);
}

try {
    // Aperto dal browser su questo PC: pagina di prova
    if ($_SERVER['REQUEST_METHOD'] === 'GET' && locale_di_prova()) {
        // Pagina di PROVA: codice di test e file ricevuti in chiaro
        $e = fn(string $s) => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
        $base = cartella_arrivi('decriptati');
        cartella_arrivi('criptati');
        $f = (string) ($_GET['f'] ?? '');
        if ($f !== '') {
            $file = realpath("$base/$f");
            if (!$file || !str_starts_with($file, realpath($base) . DIRECTORY_SEPARATOR) || !is_file($file)) { http_response_code(404); exit; }
            header('Content-Type: application/octet-stream');
            header('Content-Disposition: attachment; filename="' . str_replace('"', '_', basename($file)) . '"');
            header('X-Content-Type-Options: nosniff');
            readfile($file);
            exit;
        }
        header('Content-Type: text/html; charset=utf-8');
        $lista = array_reverse(glob("$base/*", GLOB_ONLYDIR) ?: []);
        echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prova</title>';
        echo '<body style="font:16px system-ui;max-width:700px;margin:auto;padding:16px;overflow-wrap:anywhere">';
        echo '<h1>🧪 Ricevitore di prova</h1><p>Nel profilo dell’app scrivi una matricola qualsiasi e questo codice di invio:</p>';
        echo '<h2>' . $e(codice_prova()) . '</h2><p>Cartella: ' . $e(dirname($base)) . '</p><h2>📥 Ricevuti: ' . count($lista) . '</h2>';
        foreach ($lista as $dir) {
            echo '<p><b>' . $e(basename($dir)) . '</b><br>';
            foreach (array_diff(scandir($dir), ['.', '..']) as $nome) {
                echo '<a href="?f=' . $e(rawurlencode(basename($dir) . "/$nome")) . '">' . $e($nome) . '</a> (' . filesize("$dir/$nome") . ' byte)<br>';
            }
            echo '</p>';
        }
        exit;
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Metodo non ammesso', 405);
    if (!throttle()) fail('Troppi tentativi: riprova tra qualche minuto.', 429);

    $matricola = $_SERVER['HTTP_X_MATRICOLA'] ?? '';
    $token = $_SERVER['HTTP_X_TOKEN'] ?? '';
    $users = users();
    $agent = agente_valido($matricola, $token);
    if (!$agent) {
        throttle(true);
        fail('Codice volontario o codice di invio non validi.', 401);
    }

    $action = $_GET['a'] ?? '';
    if ($action === 'ping') reply(['ok' => true, 'ente' => $users['ente']]);

    if ($action === 'init') {
        $raw = (string) file_get_contents('php://input', false, null, 0, 2097153);
        if (strlen($raw) > 2097152) fail('Scheda troppo grande.', 413);
        $body = json_decode($raw, true);
        $pratica = $body['pratica'] ?? null;
        $files = $body['files'] ?? null;
        $id = is_array($pratica) ? (string) ($pratica['id'] ?? '') : '';
        if (!preg_match(UUID_RE, $id) || !is_array($pratica['dati'] ?? null) || !is_array($files) || !$files || count($files) > MAX_FILES) {
            fail('Dati della scheda non validi.');
        }
        $clean = [];
        $total = 0;
        foreach ($files as $f) {
            $fid = (string) ($f['id'] ?? '');
            $size = (int) ($f['size'] ?? 0);
            $hash = (string) ($f['sha256'] ?? '');
            if (!preg_match(UUID_RE, $fid) || isset($clean[$fid]) || $size < 1 || $size > MAX_FILE || !preg_match('/^[0-9a-f]{64}$/D', $hash)) {
                fail('Allegato non valido.');
            }
            $total += $size;
            $clean[$fid] = [
                'id' => $fid, 'name' => safe_name((string) ($f['name'] ?? '')), 'size' => $size, 'sha256' => $hash,
                'mime' => mb_substr((string) ($f['mime'] ?? ''), 0, 100), 'kind' => mb_substr((string) ($f['kind'] ?? ''), 0, 20),
                'caption' => mb_substr((string) ($f['caption'] ?? ''), 0, 200), 'addedAt' => mb_substr((string) ($f['addedAt'] ?? ''), 0, 40),
                'gps' => is_array($f['gps'] ?? null) ? $f['gps'] : null,
            ];
        }
        if ($total > MAX_TOTAL) fail('Allegati troppo grandi.', 413);
        // L'identità dell'agente è quella autenticata, non quella dichiarata dal dispositivo
        $pratica['agente'] = is_array($pratica['agente'] ?? null) ? $pratica['agente'] : [];
        $pratica['agente']['matricola'] = $matricola;
        $pratica['agente']['nome'] = $agent['nome'];
        $manifest = ['matricola' => $matricola, 'pratica' => $pratica, 'files' => $clean];
        $manifest['impronta'] = hash('sha256', json_encode($manifest));

        locked($id, function () use ($id, $matricola, $manifest) {
            $done = data_dir('ricevute') . "/$id";
            if (is_dir($done)) {
                $old = read_json("$done/manifest.json");
                if (($old['impronta'] ?? '') === $manifest['impronta']) {
                    reply(['ok' => true, 'receipt' => read_json("$done/ricevuta.json")]);
                }
                fail('Una scheda con questo identificativo è già stata acquisita.', 409);
            }
            $dir = data_dir('in_arrivo') . "/{$matricola}_$id";
            if (is_dir($dir) && (read_json("$dir/manifest.json")['impronta'] ?? '') !== $manifest['impronta']) remove_tree($dir);
            data_dir("in_arrivo/{$matricola}_$id/files");
            write_json("$dir/manifest.json", $manifest);
            clearstatcache();
            $offsets = [];
            foreach ($manifest['files'] as $fid => $_) {
                $offsets[$fid] = is_file("$dir/files/$fid") ? filesize("$dir/files/$fid") : 0;
            }
            reply(['ok' => true, 'offsets' => (object) $offsets]);
        });
    }

    if ($action === 'status') {
        $sid = (string) ($_GET['p'] ?? '');
        $done = data_dir('ricevute') . "/$sid";
        $mine = preg_match(UUID_RE, $sid) && (read_json("$done/manifest.json")['matricola'] ?? '') === $matricola;
        reply(['ok' => true, 'receipt' => $mine ? read_json("$done/ricevuta.json") : null]);
    }

    $id = (string) ($_GET['p'] ?? '');
    if (!preg_match(UUID_RE, $id)) fail('Identificativo non valido.');
    $dir = data_dir('in_arrivo') . "/{$matricola}_$id";

    if ($action === 'chunk') {
        $fid = (string) ($_GET['f'] ?? '');
        $offset = (int) ($_GET['offset'] ?? -1);
        $bytes = (string) file_get_contents('php://input', false, null, 0, MAX_CHUNK + 1);
        if ($bytes === '' || strlen($bytes) > MAX_CHUNK) fail('Blocco non valido.', 413);
        locked($id, function () use ($dir, $fid, $offset, $bytes) {
            $meta = preg_match(UUID_RE, $fid) ? (read_json("$dir/manifest.json")['files'][$fid] ?? null) : null;
            if (!$meta) fail('Invio non inizializzato.', 409, true);
            $path = "$dir/files/$fid";
            clearstatcache();
            $size = is_file($path) ? filesize($path) : 0;
            if ($offset !== $size) reply(['ok' => true, 'offset' => $size]);
            if ($size + strlen($bytes) > $meta['size']) fail('File più grande del dichiarato.');
            if (file_put_contents($path, $bytes, FILE_APPEND) !== strlen($bytes)) fail('Scrittura non riuscita.', 507, true);
            reply(['ok' => true, 'offset' => $size + strlen($bytes)]);
        });
    }

    if ($action === 'commit') {
        locked($id, function () use ($dir, $id, $matricola) {
            $done = data_dir('ricevute') . "/$id";
            if (is_file("$done/ricevuta.json") && (read_json("$done/manifest.json")['matricola'] ?? '') === $matricola) {
                reply(['ok' => true, 'receipt' => read_json("$done/ricevuta.json")]);
            }
            $manifest = read_json("$dir/manifest.json");
            if (!$manifest) fail('Invio non inizializzato.', 409, true);
            clearstatcache();
            foreach ($manifest['files'] as $fid => $meta) {
                $path = "$dir/files/$fid";
                if (!is_file($path) || filesize($path) !== $meta['size']) fail('Invio incompleto.', 409, true);
                if (hash_file('sha256', $path) !== $meta['sha256']) {
                    unlink($path);
                    fail("Impronta non corrispondente per {$meta['name']}: verrà ritrasmesso.", 409, true);
                }
            }
            $numero = locked('numerazione', function () {
                $file = data_dir() . '/contatore.json';
                $counter = read_json($file);
                $year = date('Y');
                $counter[$year] = ($counter[$year] ?? 0) + 1;
                write_json($file, $counter);
                return sprintf('PC-%s-%06d', $year, $counter[$year]);
            });
            $receipt = ['numero' => $numero, 'ricevutaIl' => date('c'), 'sha256' => $manifest['impronta']];
            write_json("$dir/ricevuta.json", $receipt);
            if (!rename($dir, $done)) fail('Archiviazione non riuscita.', 500, true);
            copia_leggibile($done);
            reply(['ok' => true, 'receipt' => $receipt]);
        });
    }

    fail('Azione sconosciuta.', 404);
} catch (Throwable $e) {
    error_log('protezione: ' . $e->getMessage());
    fail('Errore interno del server.', 500, true);
}
