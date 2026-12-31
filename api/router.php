<?php
// Solo per la prova sul PC:  php -S localhost:8080 router.php
// Fa quello che su Apache fa api/.htaccess (php -S non lo legge).
$p = rawurldecode((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));
if (preg_match('#/api/(lib|gestione)\.php#i', $p) || str_contains($p, '/.')) { http_response_code(403); exit; }
if (preg_match('#^/api/(crypto-handshake|secure-upload)$#', $p) && is_file(__DIR__ . '/api/gateway.php')) {
    require __DIR__ . '/api/gateway.php';
    return true;
}
return false;
