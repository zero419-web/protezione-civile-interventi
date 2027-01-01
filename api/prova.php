<?php
// Pagina di PROVA: codice di test e file ricevuti in chiaro. Risponde solo su localhost.
declare(strict_types=1);
if (!function_exists('locale_di_prova') || !locale_di_prova()) { http_response_code(404); exit; }
$e = fn(string $s) => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
$base = data_dir('leggibili');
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
echo '<h2>' . $e(codice_prova()) . '</h2><p>Cartella: ' . $e($base) . '</p><h2>📥 Ricevuti: ' . count($lista) . '</h2>';
foreach ($lista as $dir) {
    echo '<p><b>' . $e(basename($dir)) . '</b><br>';
    foreach (array_diff(scandir($dir), ['.', '..']) as $nome) {
        echo '<a href="?f=' . $e(rawurlencode(basename($dir) . "/$nome")) . '">' . $e($nome) . '</a> (' . filesize("$dir/$nome") . ' byte)<br>';
    }
    echo '</p>';
}
