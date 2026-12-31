<?php
// Pagina dell'ufficio ricevente: elenco, dettaglio, scarico. Licenza: EUPL v1.2.
declare(strict_types=1);
require __DIR__ . '/lib.php';

const STATI = ['nuova' => 'Nuova', 'lavorazione' => 'In lavorazione', 'chiusa' => 'Chiusa'];

session_start(['name' => 'pc_sala', 'cookie_httponly' => true, 'cookie_samesite' => 'Strict',
    'cookie_secure' => !empty($_SERVER['HTTPS']), 'use_strict_mode' => true]);
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'");

function e(mixed $v): string
{
    return htmlspecialchars(is_array($v) ? implode('; ', array_map('strval', $v)) : (string) $v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
function go(string $to = 'ufficio.php'): never
{
    header("Location: $to", true, 303);
    exit;
}

$users = users();
$error = '';
$post = $_SERVER['REQUEST_METHOD'] === 'POST';
if (isset($_SESSION['seen']) && time() - $_SESSION['seen'] > 1800) $_SESSION = [];
$user = $_SESSION['user'] ?? null;
if ($user !== null && !isset($users['ufficio'][$user])) $user = null;

if ($post && isset($_POST['login'])) {
    $name = (string) ($_POST['utente'] ?? '');
    if (!throttle()) {
        $error = 'Troppi tentativi: riprova tra qualche minuto.';
    } elseif (isset($users['ufficio'][$name]) && password_verify((string) ($_POST['password'] ?? ''), $users['ufficio'][$name])) {
        session_regenerate_id(true);
        $_SESSION = ['user' => $name, 'csrf' => bin2hex(random_bytes(16)), 'seen' => time()];
        go();
    } else {
        throttle(true);
        $error = 'Credenziali non valide.';
    }
}
if ($user !== null) $_SESSION['seen'] = time();
if ($post && $user !== null && !hash_equals($_SESSION['csrf'], (string) ($_POST['csrf'] ?? ''))) {
    http_response_code(403);
    exit('Richiesta non valida');
}
if ($post && isset($_POST['logout'])) {
    $_SESSION = [];
    session_destroy();
    go();
}

$id = (string) ($_GET['id'] ?? '');
$dir = null;
$manifest = [];
if ($user !== null && preg_match(UUID_RE, $id) && is_dir(data_dir('ricevute') . "/$id")) {
    $dir = data_dir('ricevute') . "/$id";
    $manifest = read_json("$dir/manifest.json");
}

if ($dir && $post && isset(STATI[$_POST['stato'] ?? ''])) {
    write_json("$dir/stato.json", ['stato' => $_POST['stato'], 'da' => $user, 'il' => date('c')]);
    go("ufficio.php?id=$id");
}

if ($dir && isset($_GET['file'])) {
    $f = $manifest['files'][$_GET['file']] ?? null;
    if (!$f) { http_response_code(404); exit; }
    $inline = isset($_GET['vista']) && in_array($f['mime'], ['image/jpeg', 'image/png', 'image/webp'], true);
    header('Content-Type: ' . ($inline ? $f['mime'] : 'application/octet-stream'));
    header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . "; filename*=UTF-8''" . rawurlencode($f['name']));
    header('Content-Length: ' . $f['size']);
    readfile("$dir/files/{$f['id']}");
    exit;
}

if ($dir && isset($_GET['zip']) && class_exists('ZipArchive')) {
    $numero = read_json("$dir/ricevuta.json")['numero'];
    $tmp = tempnam(sys_get_temp_dir(), 'sop');
    $zip = new ZipArchive();
    $zip->open($tmp, ZipArchive::OVERWRITE);
    $i = 0;
    foreach ($manifest['files'] as $f) {
        $zip->addFile("$dir/files/{$f['id']}", sprintf('%02d_%s', ++$i, $f['name']));
    }
    $zip->addFile("$dir/manifest.json", 'dati.json');
    $zip->addFile("$dir/ricevuta.json", 'ricevuta.json');
    $zip->close();
    header('Content-Type: application/zip');
    header("Content-Disposition: attachment; filename=\"$numero.zip\"");
    header('Content-Length: ' . filesize($tmp));
    readfile($tmp);
    unlink($tmp);
    exit;
}
?>
<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sala operativa - Interventi</title>
<style>
*{box-sizing:border-box}body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f2f5f9;color:#15233b}
header{background:#0b2f5b;color:#fff;padding:12px 20px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
header h1{font-size:1.05rem;margin:0}main{max-width:1100px;margin:0 auto;padding:20px}
.card{background:#fff;border:1px solid #d8e0ea;border-radius:12px;padding:16px;margin-bottom:14px;overflow-x:auto}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px;border-bottom:1px solid #e4e9f0;vertical-align:top}
th{color:#54657e;font-size:.8rem}a{color:#1556b0}button,input,select,.btn{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #a9b9cf;background:#fff;color:#15233b;text-decoration:none;display:inline-block}
.primary{background:#1556b0;border-color:#1556b0;color:#fff}.login{max-width:340px;margin:60px auto}.login input,.login button{width:100%;margin-bottom:10px}
.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}.photos img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px}
dl{display:grid;grid-template-columns:minmax(140px,240px) 1fr;gap:4px 14px;margin:0}dt{color:#54657e}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.err{color:#b3261e}small{color:#54657e;overflow-wrap:anywhere}form.inline{display:inline}
@media(max-width:600px){dl{grid-template-columns:1fr}dd{margin-bottom:8px}}
</style>
</head>
<body>
<header>
<h1><?= e($users['ente']) ?> — Sala operativa</h1>
<?php if ($user !== null): ?>
<form method="post" class="inline"><input type="hidden" name="csrf" value="<?= e($_SESSION['csrf']) ?>"><?= e($user) ?> <button name="logout" value="1">Esci</button></form>
<?php endif ?>
</header>
<main>
<?php if ($user === null): ?>
<form method="post" class="card login">
  <h2>Accesso sala operativa</h2>
  <?php if ($error): ?><p class="err"><?= e($error) ?></p><?php endif ?>
  <input name="utente" placeholder="Nome utente" required autocomplete="username">
  <input name="password" type="password" placeholder="Password" required autocomplete="current-password">
  <button class="primary" name="login" value="1">Entra</button>
</form>
<?php elseif ($dir):
    $receipt = read_json("$dir/ricevuta.json");
    $stato = read_json("$dir/stato.json")['stato'] ?? 'nuova';
    $p = $manifest['pratica'];
?>
<p><a href="ufficio.php">← Elenco</a></p>
<div class="card">
  <h2><?= e($receipt['numero']) ?></h2>
  <p>Ricevuto il <?= e(date('d/m/Y H:i', strtotime($receipt['ricevutaIl']))) ?> da <b><?= e($p['agente']['nome'] ?? '') ?></b> (cod. <?= e($p['agente']['matricola'] ?? '') ?>)<br>
  <small>Impronta SHA-256: <?= e($receipt['sha256']) ?></small></p>
  <form method="post" action="ufficio.php?id=<?= e($id) ?>">
    <input type="hidden" name="csrf" value="<?= e($_SESSION['csrf']) ?>">
    <select name="stato"><?php foreach (STATI as $k => $label): ?><option value="<?= e($k) ?>"<?= $k === $stato ? ' selected' : '' ?>><?= e($label) ?></option><?php endforeach ?></select>
    <button class="primary">Aggiorna stato</button>
    <a class="btn" href="ufficio.php?id=<?= e($id) ?>&amp;zip=1">Scarica tutto (ZIP)</a>
  </form>
</div>
<?php foreach ((array) ($p['sezioni'] ?? []) as $sezione): ?>
<div class="card"><h3><?= e($sezione['titolo'] ?? '') ?></h3><dl>
<?php foreach ((array) ($sezione['campi'] ?? []) as $campo): ?>
  <dt><?= e($campo[0] ?? '') ?></dt><dd><?= e($campo[1] ?? '') ?></dd>
<?php endforeach ?>
</dl></div>
<?php endforeach ?>
<div class="card"><h3>Documenti</h3><table><tr><th>File</th><th>Didascalia</th><th>Impronta SHA-256</th></tr>
<?php foreach ($manifest['files'] as $f): ?>
<tr><td><a href="ufficio.php?id=<?= e($id) ?>&amp;file=<?= e($f['id']) ?>"><?= e($f['name']) ?></a></td><td><?= e($f['caption']) ?></td><td><small><?= e($f['sha256']) ?></small></td></tr>
<?php endforeach ?>
</table></div>
<div class="card photos">
<?php foreach ($manifest['files'] as $f): if (!in_array($f['mime'], ['image/jpeg', 'image/png', 'image/webp'], true)) continue; $src = "ufficio.php?id=$id&file={$f['id']}&vista=1"; ?>
<figure style="margin:0"><a href="<?= e($src) ?>"><img src="<?= e($src) ?>" alt="<?= e($f['caption']) ?>" loading="lazy"></a><figcaption><small><?= e($f['caption'] ?: $f['name']) ?></small></figcaption></figure>
<?php endforeach ?>
</div>
<?php else:
    $rows = [];
    foreach (glob(data_dir('ricevute') . '/*/ricevuta.json') ?: [] as $file) {
        $d = dirname($file);
        $rows[] = [read_json($file), read_json("$d/manifest.json")['pratica'], read_json("$d/stato.json")['stato'] ?? 'nuova', basename($d)];
    }
    usort($rows, fn($a, $b) => strcmp($b[0]['numero'], $a[0]['numero']));
?>
<div class="card"><table>
<tr><th>Numero</th><th>Ricevuto</th><th>Emergenza e luogo</th><th>Caposquadra</th><th>Stato</th></tr>
<?php foreach ($rows as [$r, $p, $s, $rid]): $d = $p['dati']; ?>
<tr><td><a href="ufficio.php?id=<?= e($rid) ?>"><?= e($r['numero']) ?></a></td><td><?= e(date('d/m/Y H:i', strtotime($r['ricevutaIl']))) ?></td>
<td><b><?= e($d['tipo'] ?? '') ?></b><?= !empty($d['allerta']) ? ' · allerta ' . e($d['allerta']) : '' ?><br><?= e(trim(($d['indirizzo'] ?? '') . ' ' . ($d['civico'] ?? ''))) ?></td>
<td><?= e($d['caposquadra'] ?? '') ?></td><td><?= e(STATI[$s] ?? $s) ?></td></tr>
<?php endforeach ?>
<?php if (!$rows): ?><tr><td colspan="5">Nessuna scheda ricevuta.</td></tr><?php endif ?>
</table></div>
<?php endif ?>
</main>
</body>
</html>
