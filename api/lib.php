<?php
// Funzioni comuni del server dell'Ente. Licenza: EUPL v1.2.
declare(strict_types=1);

const UUID_RE = '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D';
const MATRICOLA_RE = '/^[A-Za-z0-9._-]{1,30}$/D';

date_default_timezone_set('Europe/Rome');

/** Cartella dati: FUORI dalla cartella pubblicata dal web server. */
function data_dir(string $sub = ''): string
{
    $base = getenv('PROTEZIONE_DATI') ?: dirname(__DIR__, 2) . '/protezione_dati';
    $dir = $sub === '' ? $base : "$base/$sub";
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('Cartella dati non scrivibile');
    }
    // Se la cartella finisce sotto la radice del web server (es. htdocs di XAMPP), Apache ne vieta l'accesso
    if (!is_file("$base/.htaccess")) file_put_contents("$base/.htaccess", "Require all denied\n");
    return $dir;
}

function read_json(string $file, array $default = []): array
{
    if (!is_file($file)) return $default;
    $data = json_decode((string) file_get_contents($file), true);
    return is_array($data) ? $data : $default;
}

function write_json(string $file, array $data): void
{
    $tmp = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
    file_put_contents($tmp, json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE), LOCK_EX);
    chmod($tmp, 0600);
    rename($tmp, $file);
}

function users(): array
{
    return read_json(data_dir() . '/utenti.json') + ['ente' => 'Protezione Civile', 'agenti' => [], 'ufficio' => []];
}

/** Esegue $fn con un blocco esclusivo tra richieste concorrenti. */
function locked(string $name, callable $fn): mixed
{
    $h = fopen(data_dir('lock') . '/' . hash('sha256', $name), 'c');
    flock($h, LOCK_EX);
    try {
        return $fn();
    } finally {
        flock($h, LOCK_UN);
        fclose($h);
    }
}

/** Limite ai tentativi di accesso falliti: 10 ogni 10 minuti per indirizzo IP. */
function throttle(bool $failed = false): bool
{
    return locked('tentativi', function () use ($failed) {
        $file = data_dir() . '/tentativi.json';
        $all = read_json($file);
        $now = time();
        foreach ($all as $k => $list) {
            $all[$k] = array_values(array_filter($list, fn($t) => $t > $now - 600));
            if (!$all[$k]) unset($all[$k]);
        }
        $ip = $_SERVER['REMOTE_ADDR'] ?? '-';
        if ($failed) $all[$ip][] = $now;
        write_json($file, $all);
        return count($all[$ip] ?? []) < 10;
    });
}

function remove_tree(string $dir): void
{
    if (!is_dir($dir)) return;
    foreach (array_diff(scandir($dir), ['.', '..']) as $entry) {
        $path = "$dir/$entry";
        is_dir($path) ? remove_tree($path) : unlink($path);
    }
    rmdir($dir);
}

function safe_name(string $name): string
{
    $name = preg_replace('/[^\p{L}\p{N}._ -]+/u', '_', $name) ?? 'file';
    $name = ltrim(mb_substr($name, -120), '. ');
    return $name === '' ? 'file' : $name;
}

/** Vero solo dal browser di questo PC su http://localhost: lì vale il codice di prova. */
function locale_di_prova(): bool
{
    return in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
        && preg_match('/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/D', $_SERVER['HTTP_HOST'] ?? '') === 1
        && !isset($_SERVER['HTTP_X_FORWARDED_FOR']);
}

function codice_prova(): string
{
    $file = data_dir() . '/codice_prova.txt';
    if (!is_file($file)) file_put_contents($file, 'TEST-' . strtoupper(bin2hex(random_bytes(4))), LOCK_EX);
    return trim((string) file_get_contents($file));
}

/** Produzione: codice rilasciato dall'Ente per quella matricola. In locale: anche il codice di prova. */
function agente_valido(string $matricola, string $token): ?array
{
    if (!preg_match(MATRICOLA_RE, $matricola)) return null;
    $agente = users()['agenti'][$matricola] ?? null;
    if ($agente && hash_equals($agente['token_sha256'], hash('sha256', $token))) return $agente;
    return locale_di_prova() && hash_equals(codice_prova(), $token) ? ['nome' => "PROVA $matricola"] : null;
}

/** Sul PC di prova: <app>/ricevuti/<sub>, ben in vista. In produzione resta nella cartella dati protetta. */
function cartella_arrivi(string $sub): string
{
    if (!locale_di_prova()) return data_dir($sub);
    $base = dirname(__DIR__) . '/ricevuti';
    if (!is_dir("$base/$sub") && !mkdir("$base/$sub", 0700, true) && !is_dir("$base/$sub")) {
        throw new RuntimeException('Cartella ricevuti non scrivibile');
    }
    if (!is_file("$base/.htaccess")) file_put_contents("$base/.htaccess", "Require all denied\n");
    return "$base/$sub";
}

/** Solo in prova: conserva il blocco cifrato esattamente come è arrivato. */
function salva_criptato(string $id, string $raw): void
{
    if (!locale_di_prova()) return;
    $id = preg_replace('/[^A-Za-z0-9-]/', '', $id) ?: 'senza-id';
    $dir = cartella_arrivi("criptati/$id");
    file_put_contents($dir . '/' . sprintf('%.6f', microtime(true)) . '.cifrato', $raw);
}

/** Copia con i nomi veri in decriptati/<numero ricevuta>/. */
function copia_leggibile(string $done): void
{
    $numero = (string) (read_json("$done/ricevuta.json")['numero'] ?? '');
    if ($numero === '') return;
    $manifest = read_json("$done/manifest.json");
    $dir = cartella_arrivi("decriptati/$numero");
    // la cartella dei blocchi cifrati prende lo stesso numero
    $id = preg_replace('/[^A-Za-z0-9-]/', '', (string) ($manifest['pratica']['id'] ?? ''));
    if (locale_di_prova() && $id !== '') {
        $criptati = cartella_arrivi('criptati');
        if (is_dir("$criptati/$id") && !is_dir("$criptati/$numero")) rename("$criptati/$id", "$criptati/$numero");
    }
    write_json("$dir/scheda.json", $manifest['pratica'] ?? []);
    $n = 0;
    foreach ($manifest['files'] ?? [] as $fid => $f) {
        $nome = safe_name((string) ($f['name'] ?? 'file'));
        if (preg_match('/\.(php\d?|phtml|phar|htaccess)$/i', $nome)) $nome .= '.txt';
        copy("$done/files/$fid", "$dir/" . ++$n . "-$nome");
    }
}
