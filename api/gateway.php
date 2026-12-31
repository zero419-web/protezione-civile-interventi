<?php
// Ricevitore Smart Upload: handshake, blocchi cifrati fino a 1 GB, archiviazione per la sala operativa. EUPL v1.2.
declare(strict_types=1);
require __DIR__ . '/lib.php';
const CHUNK = 8388608;
const PART = 16777216;
const MAX_BODY = 1076000000;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
ini_set('display_errors', '0');

function reply(array $d, int $s = 200): never { http_response_code($s); echo json_encode($d); exit; }
function refuse(string $m, int $s): never { header('X-PWA-Refused: 1'); reply(['ok' => false, 'error' => $m], $s); }
function open_session(): void { session_start(['cookie_secure' => true, 'cookie_httponly' => true, 'cookie_samesite' => 'Strict']); }
function fingerprint(string $path): string {
    if (filesize($path) <= PART) return hash_file('sha256', $path);
    $h = fopen($path, 'rb'); $all = '';
    while (($b = stream_get_contents($h, PART)) !== '' && $b !== false) $all .= hash('sha256', $b, true);
    fclose($h);
    return hash('sha256', $all);
}

function store(string $source, array $auth): array {
    [$matricola, $nome] = $auth;
    $in = fopen($source, 'rb');
    $n = unpack('N', (string) fread($in, 4))[1];
    $meta = json_decode((string) stream_get_contents($in, $n), true);
    $p = $meta['pratica'] ?? null;
    $id = (string) ($p['id'] ?? '');
    if (!preg_match(UUID_RE, $id) || !is_array($p['dati'] ?? null) || empty($meta['files']) || count($meta['files']) > 70) refuse('Dati della scheda non validi.', 400);
    $p['agente'] = ['matricola' => $matricola, 'nome' => $nome] + (array) ($p['agente'] ?? []);
    $p['agente']['matricola'] = $matricola; $p['agente']['nome'] = $nome;
    $clean = [];
    foreach ($meta['files'] as $f) {
        $fid = (string) ($f['id'] ?? '');
        if (!preg_match(UUID_RE, $fid) || isset($clean[$fid]) || (int) ($f['size'] ?? 0) < 1) refuse('Allegato non valido.', 400);
        $f['name'] = safe_name((string) ($f['name'] ?? ''));
        $f['size'] = (int) $f['size'];
        $clean[$fid] = $f;
    }
    $manifest = ['matricola' => $matricola, 'pratica' => $p, 'files' => $clean];
    $manifest['impronta'] = hash('sha256', json_encode($manifest));
    return locked($id, function () use ($in, $id, $manifest) {
        $done = data_dir('ricevute') . "/$id";
        if (is_dir($done)) {
            if ((read_json("$done/manifest.json")['impronta'] ?? '') !== $manifest['impronta']) refuse('Scheda già acquisita con contenuto diverso.', 409);
            return read_json("$done/ricevuta.json");
        }
        $dir = data_dir('in_arrivo') . "/{$manifest['matricola']}_$id";
        remove_tree($dir);
        data_dir("in_arrivo/{$manifest['matricola']}_$id/files");
        foreach ($manifest['files'] as $fid => $f) {
            $out = fopen("$dir/files/$fid", 'wb');
            $copied = stream_copy_to_stream($in, $out, $f['size']);
            fclose($out);
            if ($copied !== $f['size'] || fingerprint("$dir/files/$fid") !== $f['sha256']) refuse('Allegato incompleto o alterato.', 400);
        }
        $numero = locked('numerazione', function () {
            $file = data_dir() . '/contatore.json';
            $c = read_json($file); $y = date('Y'); $c[$y] = ($c[$y] ?? 0) + 1;
            write_json($file, $c);
            return sprintf('PC-%s-%06d', $y, $c[$y]);
        });
        $receipt = ['numero' => $numero, 'ricevutaIl' => date('c'), 'sha256' => $manifest['impronta']];
        write_json("$dir/manifest.json", $manifest);
        write_json("$dir/ricevuta.json", $receipt);
        if (!rename($dir, $done)) throw new RuntimeException('ARCHIVE');
        return $receipt;
    });
}

try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') reply(['ok' => false], 405);
    if (str_ends_with((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH), '/crypto-handshake')) {
        open_session();
        $_SESSION['hs'] = array_filter($_SESSION['hs'] ?? [], fn($h) => $h['exp'] > time());
        if (count($_SESSION['hs']) >= 32) reply(['ok' => false], 429);
        $key = random_bytes(32); $token = bin2hex(random_bytes(16));
        $_SESSION['hs'][$token] = ['key' => $key, 'exp' => time() + 360];
        header('X-Session-Token: ' . $token);
        reply(['sessionKeyRaw' => bin2hex($key)]);
    }
    if (!throttle()) reply(['ok' => false], 429);
    $uid = $_SERVER['HTTP_X_PWA_UPLOAD_ID'] ?? '';
    $token = $_SERVER['HTTP_X_PWA_TRANSFER_TOKEN'] ?? '';
    $chunked = isset($_SERVER['HTTP_X_PWA_CHUNK_INDEX']);
    $i = (int) ($_SERVER['HTTP_X_PWA_CHUNK_INDEX'] ?? 0);
    $total = (int) ($_SERVER['HTTP_X_PWA_CHUNK_TOTAL'] ?? 1);
    $rev = $_SERVER['HTTP_X_PWA_REV'] ?? '';
    if (!preg_match(UUID_RE, $uid) || ($chunked && !preg_match(UUID_RE, $rev)) || $i < 0 || $i >= $total || $total > 129) reply(['ok' => false], 400);
    open_session();
    $hs = $_SESSION['hs'][$token] ?? null;
    unset($_SESSION['hs'][$token]);
    session_write_close();
    if (!$hs || $hs['exp'] < time()) reply(['ok' => false], 401);
    $limit = 52 * 1048576;
    $raw = (string) file_get_contents('php://input', false, null, 0, $limit + 1);
    if (strlen($raw) < 28 || strlen($raw) > $limit) refuse('Blocco non ammesso.', 413);
    $plain = openssl_decrypt(substr($raw, 12, -16), 'aes-256-gcm', $hs['key'], OPENSSL_RAW_DATA,
        substr($raw, 0, 12), substr($raw, -16), $chunked ? "$uid|$rev|$i|$total" : $uid);
    if ($plain === false) reply(['ok' => false], 422);
    unset($raw);
    $key = hash('sha256', "$uid|$rev");
    $data = data_dir('parziali') . "/$key.data";
    $stateFile = data_dir('parziali') . "/$key.json";
    $response = locked($key, function () use ($plain, $i, $total, $data, $stateFile) {
        $state = read_json($stateFile);
        if ($i === 0) {
            foreach (glob(data_dir('parziali') . '/*') ?: [] as $old) if (filemtime($old) < time() - 604800) @unlink($old);
            // busta del Service Worker: [n][headers] e poi il pacchetto dell'app
            $n = unpack('N', substr($plain, 0, 4))[1];
            $h = json_decode(substr($plain, 4, $n), true)['dati']['headers'] ?? [];
            $m = (string) ($h['X-Matricola'] ?? '');
            $agent = preg_match(MATRICOLA_RE, $m) ? (users()['agenti'][$m] ?? null) : null;
            if (!$agent || !hash_equals($agent['token_sha256'], hash('sha256', (string) ($h['X-Token'] ?? '')))) {
                throttle(true);
                refuse('Codice volontario o di invio non validi.', 401);
            }
            $state = ['next' => 0, 'size' => 0, 'auth' => [$m, $agent['nome']]];
            $plain = substr($plain, 4 + $n);
        }
        if (!$state || $i > $state['next']) reply(['ok' => false], 409);
        if ($i === $state['next']) {
            $out = fopen($data, 'c');
            ftruncate($out, $state['size']); fseek($out, $state['size']);
            if ($state['size'] + strlen($plain) > MAX_BODY) refuse('Scheda troppo grande.', 413);
            if (fwrite($out, $plain) !== strlen($plain) || !fclose($out)) throw new RuntimeException('WRITE');
            $state['size'] += strlen($plain); $state['next']++;
            write_json($stateFile, $state);
        }
        if ($i + 1 < $total) return ['ok' => true];
        clearstatcache();
        $receipt = store($data, $state['auth']);
        @unlink($data); @unlink($stateFile);
        return ['ok' => true, 'receipt' => $receipt];
    });
    header('X-PWA-Ack: ' . $uid . ($chunked ? ":$i" : ''));
    reply($response);
} catch (Throwable $e) {
    error_log('gateway: ' . $e->getMessage());
    reply(['ok' => false], 500);
}
