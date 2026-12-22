param(
    [int]$Port = 8765,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SiteDir = Join-Path $RootDir "_site"
$DataDir = Join-Path $RootDir "data"
$StateFile = Join-Path $DataDir "app-state.json"
$FeedFile = Join-Path $DataDir "feed.json"
$CommunityFile = Join-Path $DataDir "community.json"
$UpdateScript = Join-Path $RootDir "scripts\update-feed.ps1"
$NodeUpdateScript = Join-Path $RootDir ".github\scripts\update-feed.mjs"
$NodeSsgScript = Join-Path $RootDir ".github\scripts\build-ssg.mjs"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Invoke-SsgBuild {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmd -and (Test-Path $NodeSsgScript)) {
        try {
            Push-Location $RootDir
            & $nodeCmd.Source $NodeSsgScript | Out-Null
        } catch {} finally {
            Pop-Location
        }
    }
}

Invoke-SsgBuild

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

function Send-BytesResponse {
    param($Response, [int]$StatusCode, [string]$ContentType, [byte[]]$Bytes)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = $ContentType
    $Response.ContentLength64 = $Bytes.Length
    $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    $Response.OutputStream.Close()
}

function Send-JsonResponse {
    param($Response, [int]$StatusCode, $Object)
    $json = $Object | ConvertTo-Json -Depth 12 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    Send-BytesResponse -Response $Response -StatusCode $StatusCode -ContentType "application/json; charset=utf-8" -Bytes $bytes
}

function Read-RequestBody {
    param($Request)
    $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
    $raw = $reader.ReadToEnd()
    $reader.Close()
    return $raw
}

function Read-RequestJson {
    param($Request)
    $raw = Read-RequestBody -Request $Request
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    return ($raw | ConvertFrom-Json)
}

function Invoke-Utf8Http {
    param([string]$Url, [string]$Method = "GET", [hashtable]$Headers = @{}, [string]$Body = $null)
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add("User-Agent", "AI-Pulse-Daily/2.0")
    foreach ($k in $Headers.Keys) { $wc.Headers.Add($k, $Headers[$k]) }
    try {
        if ($Method -eq "POST") {
            if (-not $Headers.ContainsKey("Content-Type")) { $wc.Headers.Add("Content-Type", "application/json; charset=utf-8") }
            return @{ ok = $true; status = 200; text = $wc.UploadString($Url, "POST", $Body) }
        } else {
            return @{ ok = $true; status = 200; text = $wc.DownloadString($Url) }
        }
    } catch [System.Net.WebException] {
        $errStatus = 500
        $errText = $_.Exception.Message
        if ($_.Exception.Response) {
            $errStatus = [int]$_.Exception.Response.StatusCode
            $stream = $_.Exception.Response.GetResponseStream()
            if ($stream) {
                $sr = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
                $errText = $sr.ReadToEnd()
                $sr.Close()
            }
        }
        return @{ ok = $false; status = $errStatus; text = $errText }
    } finally {
        $wc.Dispose()
    }
}

function Get-MimeType {
    param([string]$Path)
    switch ([System.IO.Path]::GetExtension($Path).ToLowerInvariant()) {
        ".html" { return "text/html; charset=utf-8" }
        ".css"  { return "text/css; charset=utf-8" }
        ".js"   { return "application/javascript; charset=utf-8" }
        ".mjs"  { return "application/javascript; charset=utf-8" }
        ".json" { return "application/json; charset=utf-8" }
        ".xml"  { return "application/xml; charset=utf-8" }
        ".txt"  { return "text/plain; charset=utf-8" }
        ".svg"  { return "image/svg+xml" }
        ".png"  { return "image/png" }
        ".webp" { return "image/webp" }
        ".ico"  { return "image/x-icon" }
        default { return "application/octet-stream" }
    }
}

$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host "=================================================" -ForegroundColor Cyan
Write-Host " AI Pulse Daily server running at: $prefix" -ForegroundColor Green
Write-Host " Press Ctrl+C in this window to stop the server." -ForegroundColor Gray
Write-Host "=================================================" -ForegroundColor Cyan

if (-not $NoBrowser) {
    Start-Process $prefix | Out-Null
}

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        try {
            $path = $req.Url.AbsolutePath

            if ($req.HttpMethod -eq "POST") {
                $origin = $req.Headers["Origin"]
                if ($origin -and $origin -notmatch "^https?://(localhost|127\.0\.0\.1)(:\d+)?$") {
                    Send-JsonResponse -Response $res -StatusCode 403 -Object @{ error = "Forbidden origin" }
                    continue
                }
            }

            if ($path -eq "/api/health" -and $req.HttpMethod -eq "GET") {
                Send-JsonResponse -Response $res -StatusCode 200 -Object @{
                    ok = $true
                    version = "2.0.0"
                    time = (Get-Date).ToString("o")
                }
                continue
            }

            if ($path -eq "/api/feed" -and $req.HttpMethod -eq "GET") {
                if (Test-Path $FeedFile) {
                    $rawFeed = [System.IO.File]::ReadAllText($FeedFile, [System.Text.Encoding]::UTF8)
                    $bytes = [System.Text.Encoding]::UTF8.GetBytes($rawFeed)
                    Send-BytesResponse -Response $res -StatusCode 200 -ContentType "application/json; charset=utf-8" -Bytes $bytes
                } else {
                    Send-JsonResponse -Response $res -StatusCode 200 -Object @{ items = @(); digest60s = @() }
                }
                continue
            }

            if ($path -eq "/api/feed" -and $req.HttpMethod -eq "POST") {
                $body = Read-RequestBody -Request $req
                [System.IO.File]::WriteAllText($FeedFile, $body, $Utf8NoBom)
                Invoke-SsgBuild
                Send-JsonResponse -Response $res -StatusCode 200 -Object @{ ok = $true }
                continue
            }

            if ($path -eq "/api/refresh-all" -and $req.HttpMethod -eq "POST") {
                $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
                if ($nodeCmd -and (Test-Path $NodeUpdateScript)) {
                    try {
                        Push-Location $RootDir
                        & $nodeCmd.Source $NodeUpdateScript | Out-Null
                    } finally {
                        Pop-Location
                    }
                } elseif (Test-Path $UpdateScript) {
                    & $UpdateScript | Out-Null
                }
                Invoke-SsgBuild
                if (Test-Path $FeedFile) {
                    $rawFeed = [System.IO.File]::ReadAllText($FeedFile, [System.Text.Encoding]::UTF8)
                    $bytes = [System.Text.Encoding]::UTF8.GetBytes($rawFeed)
                    Send-BytesResponse -Response $res -StatusCode 200 -ContentType "application/json; charset=utf-8" -Bytes $bytes
                } else {
                    Send-JsonResponse -Response $res -StatusCode 200 -Object @{ items = @() }
                }
                continue
            }

            if ($path -eq "/api/community" -and $req.HttpMethod -eq "GET") {
                if (Test-Path $CommunityFile) {
                    $rawCom = [System.IO.File]::ReadAllText($CommunityFile, [System.Text.Encoding]::UTF8)
                    $bytes = [System.Text.Encoding]::UTF8.GetBytes($rawCom)
                    Send-BytesResponse -Response $res -StatusCode 200 -ContentType "application/json; charset=utf-8" -Bytes $bytes
                } else {
                    Send-JsonResponse -Response $res -StatusCode 200 -Object @{ upvotes = @{}; comments = @{}; bookmarks = @() }
                }
                continue
            }

            if ($path -eq "/api/community" -and $req.HttpMethod -eq "POST") {
                $body = Read-RequestBody -Request $req
                [System.IO.File]::WriteAllText($CommunityFile, $body, $Utf8NoBom)
                Send-JsonResponse -Response $res -StatusCode 200 -Object @{ ok = $true }
                continue
            }

            if ($path -eq "/api/state" -and $req.HttpMethod -eq "GET") {
                if (Test-Path $StateFile) {
                    $rawState = [System.IO.File]::ReadAllText($StateFile, [System.Text.Encoding]::UTF8)
                    $bytes = [System.Text.Encoding]::UTF8.GetBytes($rawState)
                    Send-BytesResponse -Response $res -StatusCode 200 -ContentType "application/json; charset=utf-8" -Bytes $bytes
                } else {
                    Send-JsonResponse -Response $res -StatusCode 200 -Object @{}
                }
                continue
            }

            if ($path -eq "/api/state" -and $req.HttpMethod -eq "POST") {
                $body = Read-RequestBody -Request $req
                [System.IO.File]::WriteAllText($StateFile, $body, $Utf8NoBom)
                Send-JsonResponse -Response $res -StatusCode 200 -Object @{ ok = $true }
                continue
            }

            if ($path -eq "/api/gemini" -and $req.HttpMethod -eq "POST") {
                $bodyObj = Read-RequestJson -Request $req
                $apiKey = [string]$bodyObj.apiKey
                if ([string]::IsNullOrWhiteSpace($apiKey)) {
                    Send-JsonResponse -Response $res -StatusCode 400 -Object @{ error = "Missing Gemini API Key" }
                    continue
                }
                $payloadJson = $bodyObj.payload | ConvertTo-Json -Depth 12 -Compress
                $resp = Invoke-Utf8Http `
                    -Url "https://generativelanguage.googleapis.com/v1/interactions" `
                    -Method "POST" `
                    -Headers @{ "x-goog-api-key" = $apiKey } `
                    -Body $payloadJson
                $bytes = [System.Text.Encoding]::UTF8.GetBytes($resp.text)
                Send-BytesResponse -Response $res -StatusCode $resp.status -ContentType "application/json; charset=utf-8" -Bytes $bytes
                continue
            }

            # Static file serving (prefer built _site/ for SSG pages/sitemap/rss, fall back to $RootDir for /admin/ & live edits)
            $relPath = if ($path -eq "/") { "index.html" } else { $path.TrimStart("/").Replace("/", "\") }
            $fullPath = $null

            $isAdminRoute = $relPath -match "^admin(\\|$)"
            if (-not $isAdminRoute -and (Test-Path $SiteDir -PathType Container)) {
                $candSite = [System.IO.Path]::GetFullPath((Join-Path $SiteDir $relPath))
                if ($candSite.StartsWith($SiteDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                    if (Test-Path $candSite -PathType Container) { $candSite = Join-Path $candSite "index.html" }
                    if (Test-Path $candSite -PathType Leaf) { $fullPath = $candSite }
                }
            }

            if (-not $fullPath) {
                $candRoot = [System.IO.Path]::GetFullPath((Join-Path $RootDir $relPath))
                if (-not $candRoot.StartsWith($RootDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                    Send-JsonResponse -Response $res -StatusCode 403 -Object @{ error = "Forbidden" }
                    continue
                }
                if (Test-Path $candRoot -PathType Container) { $candRoot = Join-Path $candRoot "index.html" }
                if (Test-Path $candRoot -PathType Leaf) { $fullPath = $candRoot }
            }

            if (-not $fullPath) {
                Send-JsonResponse -Response $res -StatusCode 404 -Object @{ error = "Not Found" }
                continue
            }

            $fileBytes = [System.IO.File]::ReadAllBytes($fullPath)
            $mime = Get-MimeType -Path $fullPath
            Send-BytesResponse -Response $res -StatusCode 200 -ContentType $mime -Bytes $fileBytes
        } catch {
            try {
                Send-JsonResponse -Response $res -StatusCode 500 -Object @{ error = $_.Exception.Message }
            } catch {}
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
