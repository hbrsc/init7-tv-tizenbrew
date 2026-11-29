# Desktop preview without Node.js: serves the repo like TizenBrew does (http://127.0.0.1:8081/module/dev/...)
# and fakes the relay's /stats and /proxy on 127.0.0.1:8077 (no multicast, no HLS filtering).
# Open http://127.0.0.1:8081/module/dev/app/index.html in a browser. Desktop browsers can't play Init7's
# streams (MPEG-2/AC-3 TS), so this is for checking the UI and the API path only.
#
# Usage: powershell -ExecutionPolicy Bypass -File tools\devserver.ps1

$root = Split-Path -Parent $PSScriptRoot
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add('http://127.0.0.1:8081/')
$listener.Prefixes.Add('http://127.0.0.1:8077/')
$listener.Start()
Write-Host 'Dev server: http://127.0.0.1:8081/module/dev/app/index.html (relay stub on :8077)'
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'application/javascript'; '.css' = 'text/css'; '.json' = 'application/json'; '.png' = 'image/png' }
$web = New-Object System.Net.WebClient

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $req = $ctx.Request
  $res = $ctx.Response
  $res.Headers.Add('Access-Control-Allow-Origin', '*')
  try {
    $path = $req.Url.AbsolutePath
    if ($req.Url.Port -eq 8077) {
      if ($path -eq '/stats') {
        $bytes = [Text.Encoding]::UTF8.GetBytes('{"stub":true}')
        $res.ContentType = 'application/json'
      } elseif ($path -eq '/proxy') {
        $url = [Uri]::UnescapeDataString(($req.Url.Query -replace '^\?url=', ''))
        if ($url -notmatch '^https?://([a-z0-9.-]+\.)?init7\.net/') { throw 'host not allowed' }
        $bytes = $web.DownloadData($url)
        $res.ContentType = $web.ResponseHeaders['Content-Type']
      } else {
        $res.StatusCode = 404; $bytes = @()
      }
    } else {
      $rel = $path -replace '^/module/[^/]+/', ''
      $file = Join-Path $root ($rel -replace '/', '\')
      if (-not (Test-Path $file -PathType Leaf)) { $res.StatusCode = 404; $bytes = @() }
      else {
        $bytes = [IO.File]::ReadAllBytes($file)
        $res.ContentType = $types[[IO.Path]::GetExtension($file)]
      }
    }
  } catch {
    $res.StatusCode = 502
    $bytes = [Text.Encoding]::UTF8.GetBytes([string]$_)
  }
  if ($bytes.Length) { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
  $res.Close()
}
