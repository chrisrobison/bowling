<?php
// Front door for Lane 12 on an Apache + PHP host.
// Serves the built page, and passes api/ requests to the Node service, starting it when needed.
// Settings: copy config.sample.php to config.php next to this file.

$config = (is_file(__DIR__ . '/config.php') ? require __DIR__ . '/config.php' : []) + [
    'app'  => dirname(__DIR__, 2),   // the project folder
    'node' => 'node',                // full path if PHP can't find it
    'url'  => '',                    // the page's full address; with mail_from, turns on password reset
    'mail_from' => '',               // sender of password reset mail
];
$app    = rtrim($config['app'], '/');
$node   = $config['node'];
$data   = "$app/data";
$socket = "$data/node.sock";

function fail(string $why): never {
    error_log("lane12: $why");
    http_response_code(503);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'The game server could not start. Details are in the PHP error log.']);
    exit;
}

/** Newest change time among the files under the given folders. */
function newest(array $dirs): int {
    $latest = 0;
    foreach ($dirs as $dir) {
        foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS)) as $file) {
            $latest = max($latest, $file->getMTime());
        }
    }
    return $latest;
}

function listening(string $socket): bool {
    $c = @stream_socket_client("unix://$socket", $errno, $errstr, 1);
    if (!$c) return false;
    fclose($c);
    return true;
}

/** Make sure one up-to-date Node process is listening on the socket. */
function ensureServer(string $app, string $node, string $data, string $socket, array $env): void {
    clearstatcache();
    // a change to the settings restarts the service too
    $code = max(newest(["$app/server", "$app/shared"]), is_file(__DIR__ . '/config.php') ? filemtime(__DIR__ . '/config.php') : 0);
    if (listening($socket) && filemtime($socket) >= $code) return;

    if (!function_exists('exec')) fail('PHP exec() is disabled on this host');
    if (!is_dir($data) && !@mkdir($data, 0700, true)) fail("cannot create $data");
    if (strlen($socket) > 103) fail("socket path is too long: $socket");
    $lock = @fopen("$data/start.lock", 'c');
    if (!$lock || !flock($lock, LOCK_EX)) fail("cannot lock in $data; is it writable by the web server?");

    clearstatcache();                        // someone else may have started it while we waited
    if (listening($socket)) {
        if (filemtime($socket) >= $code) return;
        $pid = (int) @file_get_contents("$data/node.pid");   // running old code: replace it
        if ($pid > 1) exec('kill ' . $pid);
        for ($i = 0; $i < 50 && listening($socket); $i++) usleep(100000);
    }
    @unlink($socket);                        // left behind by a crash or reboot

    $secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    // Close inherited handles first, so Node doesn't hold on to Apache's sockets or our lock.
    $script = 'for f in /dev/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] && eval "exec $n>&-"; done 2>/dev/null; '
        . 'cd ' . escapeshellarg($app) . ' || exit 1; '
        . 'SOCKET=' . escapeshellarg($socket) . ($secure ? ' SECURE_COOKIE=1' : '')
        . implode('', array_map(fn($k, $v) => " $k=" . escapeshellarg($v), array_keys($env), $env))
        . ' nohup ' . escapeshellarg($node) . ' server/server.js >> ' . escapeshellarg("$data/server.log") . ' 2>&1 < /dev/null & '
        . 'echo $! > ' . escapeshellarg("$data/node.pid");
    exec('bash -c ' . escapeshellarg($script) . ' > /dev/null 2>&1');

    for ($i = 0; $i < 100; $i++) {
        if (listening($socket)) { flock($lock, LOCK_UN); return; }
        usleep(100000);
    }
    fail("Node did not start; see $data/server.log (node: $node)");
}

function proxy(string $path, string $socket): void {
    $headers = ['X-Forwarded-For: ' . ($_SERVER['REMOTE_ADDR'] ?? '')];
    if (isset($_SERVER['CONTENT_TYPE'])) $headers[] = 'Content-Type: ' . $_SERVER['CONTENT_TYPE'];
    if (isset($_SERVER['HTTP_COOKIE'])) $headers[] = 'Cookie: ' . $_SERVER['HTTP_COOKIE'];
    $query = $_SERVER['QUERY_STRING'] ?? '';

    $curl = curl_init('http://localhost' . $path . ($query === '' ? '' : "?$query"));
    curl_setopt_array($curl, [
        CURLOPT_UNIX_SOCKET_PATH => $socket,
        CURLOPT_CUSTOMREQUEST => $_SERVER['REQUEST_METHOD'],
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_HEADERFUNCTION => function ($c, $line) {
            if (preg_match('/^(Content-Type|Set-Cookie|Cache-Control):/i', $line)) header(trim($line), false);
            return strlen($line);
        },
    ]);
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        curl_setopt($curl, CURLOPT_POSTFIELDS, file_get_contents('php://input', false, null, 0, 8192));
    }
    $body = curl_exec($curl);
    if ($body === false) fail('proxy: ' . curl_error($curl));
    http_response_code(curl_getinfo($curl, CURLINFO_RESPONSE_CODE));
    header('X-Content-Type-Options: nosniff');
    echo $body;
}

$base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
$path = substr(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH), strlen($base));

if (str_starts_with($path, '/api/')) {
    // no held-open streams through PHP; 204 tells the page to check periodically instead
    if (preg_match('#^/api/matches/\d+/events$#', $path)) { http_response_code(204); exit; }
    if (!function_exists('curl_init')) fail('the PHP curl extension is missing');
    ensureServer($app, $node, $data, $socket, array_filter(['PUBLIC_URL' => $config['url'], 'MAIL_FROM' => $config['mail_from']]));
    proxy($path, $socket);
} elseif (in_array($path, ['', '/', '/index.php'], true)) {
    $page = "$app/dist/index.html";
    if (!is_file($page) || filemtime($page) < newest(["$app/public", "$app/shared"])) {
        if (function_exists('exec')) exec(escapeshellarg($node) . ' ' . escapeshellarg("$app/build.js") . ' 2>&1', $out, $status);
        clearstatcache();
        if (!is_file($page)) fail("no $page; run 'npm run build' or set 'node' in config.php");
    }
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-cache');
    readfile($page);
} else {
    http_response_code(404);
}
