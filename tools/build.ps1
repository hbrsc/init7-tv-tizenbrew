# Builds app/ from src/: bundles the ES modules in src/js into one classic script (app/app.js), because
# TizenBrew's module proxy is not guaranteed to send the JavaScript MIME type that <script type="module">
# requires, and older Tizen engines (Chromium 56) have no module support at all.
#
# A deliberately tiny bundler for the import/export forms this code base uses:
#   import { a, b as c } from './x.js';   import './x.js';
#   export const|let|function|async function name ...
# Each module becomes a function returning its exports, evaluated once in dependency order.
#
# Usage (from the repo root):  powershell -ExecutionPolicy Bypass -File tools\build.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root 'src'
$out = Join-Path $root 'app'
$pkg = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$utf8 = New-Object System.Text.UTF8Encoding($false)

$order = New-Object System.Collections.Generic.List[string]
$state = @{}  # name -> 'visiting' | 'done'

function Get-Imports([string]$text) {
  $names = @()
  foreach ($m in [regex]::Matches($text, "(?m)^import\s+(?:\{[^}]*\}\s+from\s+)?'\./([\w.-]+)\.js';")) {
    $names += $m.Groups[1].Value
  }
  return $names
}

function Add-Module([string]$name) {
  if ($state[$name] -eq 'done') { return }
  if ($state[$name] -eq 'visiting') { throw "import cycle at $name" }
  $state[$name] = 'visiting'
  $text = [IO.File]::ReadAllText((Join-Path $src "js\$name.js"), $utf8)
  foreach ($dep in (Get-Imports $text)) { Add-Module $dep }
  $state[$name] = 'done'
  $order.Add($name)
}

Add-Module 'main'

$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine("// TV for Init7 (TizenBrew) $($pkg.version) - built by tools/build.ps1 from src/js. Do not edit.")
[void]$sb.AppendLine('(function () {')
[void]$sb.AppendLine("'use strict';")
[void]$sb.AppendLine("var __APP_VERSION__ = '$($pkg.version)';")
[void]$sb.AppendLine('var __m = {};')

foreach ($name in $order) {
  $text = [IO.File]::ReadAllText((Join-Path $src "js\$name.js"), $utf8)
  $exports = New-Object System.Collections.Generic.List[string]

  # import { a, b as c } from './x.js';  ->  const { a, b: c } = __m['x'];
  $text = [regex]::Replace($text, "(?m)^import\s+\{([^}]*)\}\s+from\s+'\./([\w.-]+)\.js';", {
      param($m)
      $spec = [regex]::Replace($m.Groups[1].Value, '\s+as\s+', ': ')
      "const {$spec} = __m['$($m.Groups[2].Value)'];"
    })
  # import './x.js';  ->  (already evaluated)
  $text = [regex]::Replace($text, "(?m)^import\s+'\./([\w.-]+)\.js';", '/* import $1 */')
  if ($text -match "(?m)^import\s") { throw "unsupported import form in $name.js" }

  # export const|let|function|async function name
  $text = [regex]::Replace($text, '(?m)^export\s+((?:async\s+)?function\s*\*?\s*|const\s+|let\s+)([A-Za-z_$][\w$]*)', {
      param($m)
      $exports.Add($m.Groups[2].Value)
      "$($m.Groups[1].Value)$($m.Groups[2].Value)"
    })
  if ($text -match "(?m)^export\s") { throw "unsupported export form in $name.js" }

  [void]$sb.AppendLine("// ---- $name.js ----")
  [void]$sb.AppendLine("__m['$name'] = (function () {")
  [void]$sb.AppendLine($text.TrimEnd())
  [void]$sb.AppendLine("return { $([string]::Join(', ', $exports)) };")
  [void]$sb.AppendLine('})();')
}
[void]$sb.AppendLine('})();')

New-Item -ItemType Directory -Force (Join-Path $out 'css') | Out-Null
[IO.File]::WriteAllText((Join-Path $out 'app.js'), $sb.ToString(), $utf8)
Copy-Item (Join-Path $src 'css\app.css') (Join-Path $out 'css\app.css') -Force
$html = [IO.File]::ReadAllText((Join-Path $src 'index.html'), $utf8)
# No dots in the query: TizenBrew derives the Content-Type from the text after the last "." of the URL.
$v = $pkg.version.Replace(".", "-")
$html = $html.Replace('src="app.js"', "src=`"app.js?v=$v`"").Replace('href="css/app.css"', "href=`"css/app.css?v=$v`"")
[IO.File]::WriteAllText((Join-Path $out 'index.html'), $html, $utf8)
Write-Host "Built app/ ($($order.Count) modules: $([string]::Join(', ', $order)))"
