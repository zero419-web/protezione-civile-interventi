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
