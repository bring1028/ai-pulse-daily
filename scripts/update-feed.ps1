param(
    [string]$GeminiApiKey = $env:GEMINI_API_KEY
)

$ErrorActionPreference = "Continue"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 } catch {}

function Get-ShortHash {
    param([string]$Text, [int]$Len = 16)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$Text)
        $hashBytes = $sha.ComputeHash($bytes)
        $b64url = [Convert]::ToBase64String($hashBytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
        return $b64url.Substring(0, [Math]::Min($Len, $b64url.Length))
    } finally {
        $sha.Dispose()
    }
}

function Normalize-IsoDate {
    param($Raw, [bool]$IsTaiwan = $false)
    $nowUtc = (Get-Date).ToUniversalTime()
    $maxUtc = $nowUtc.AddMinutes(5)
    if ($null -eq $Raw -or [string]::IsNullOrWhiteSpace([string]$Raw)) {
        return $nowUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    }
    if ($Raw -is [DateTime]) {
        $u = $Raw.ToUniversalTime()
        return $(if ($u -gt $maxUtc) { $nowUtc } else { $u }).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    }
    if ($Raw -is [DateTimeOffset]) {
        $u = $Raw.UtcDateTime
        return $(if ($u -gt $maxUtc) { $nowUtc } else { $u }).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    }
    try {
        $s = [string]$Raw
        if ($IsTaiwan -and $s -match "^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$" -and -not ($s -match "(Z|GMT|UTC|[+-]\d{2}:?\d{2})$")) {
            $hh = if ($matches[4]) { [int]$matches[4] } else { 8 }
            $mm = if ($matches[5]) { [int]$matches[5] } else { 0 }
            $ss = if ($matches[6]) { [int]$matches[6] } else { 0 }
            $s = ("{0}-{1:D2}-{2:D2}T{3:D2}:{4:D2}:{5:D2}+08:00" -f $matches[1], [int]$matches[2], [int]$matches[3], $hh, $mm, $ss)
        }
        $u = ([DateTimeOffset]::Parse($s)).UtcDateTime
        return $(if ($u -gt $maxUtc) { $nowUtc } else { $u }).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    } catch {
        return $nowUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    }
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$DataDir = Join-Path $RootDir "data"
$FeedPath = Join-Path $DataDir "feed.json"
$ArchivePath = Join-Path $DataDir "archive.json"
$GitHubToken = $env:GITHUB_TOKEN

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

function Invoke-FetchUtf8 {
    param([string]$Url, [int]$TimeoutMs = 14000, [hashtable]$ExtraHeaders = @{})
    try {
        $req = [System.Net.HttpWebRequest]::Create($Url)
        $req.Method = "GET"
        $req.Timeout = $TimeoutMs
        $req.ReadWriteTimeout = $TimeoutMs
        $req.UserAgent = "Mozilla/5.0 (compatible; AI-Pulse-Daily-Local/3.0; +https://bring1028.github.io/ai-pulse-daily/)"
        foreach ($hk in $ExtraHeaders.Keys) {
            if ($hk -eq "Accept") { $req.Accept = $ExtraHeaders[$hk] } else { $req.Headers.Add($hk, $ExtraHeaders[$hk]) }
        }
        $resp = $req.GetResponse()
        try {
            $stream = $resp.GetResponseStream()
            $sr = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
            try { return $sr.ReadToEnd() } finally { $sr.Close() }
        } finally {
            $resp.Close()
        }
    } catch {
        return $null
    }
}

function Strip-Html {
    param([string]$Text)
    if (-not $Text) { return "" }
    $clean = [System.Net.WebUtility]::HtmlDecode($Text)
    $clean = $clean -replace "<[^>]+>", " "
    $clean = $clean -replace "\s+", " "
    return $clean.Trim()
}

function Canonicalize-Url {
    param([string]$Url)
    if (-not $Url) { return "" }
    try {
        $u = [System.Uri]$Url
        $kept = @()
        if ($u.Query.Length -gt 1) {
            foreach ($pair in ($u.Query.TrimStart("?") -split "&")) {
                if ($pair -and -not ($pair -match "^(utm_|ref=|source=|fbclid=|gclid=|l=)")) {
                    $kept += $pair
                }
            }
        }
        $q = if ($kept.Count -gt 0) { "?" + ($kept -join "&") } else { "" }
        $base = ($u.Scheme + "://" + $u.Host + $u.AbsolutePath).TrimEnd("/").ToLowerInvariant() + $q.ToLowerInvariant()
        return $base
    } catch {
        return $Url.Trim().ToLowerInvariant()
    }
}

function Parse-RelativeTwDate {
    param([string]$Text)
    if (-not $Text) { return (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }
    $t = $Text.Trim()
    if ($t -match "(\d+)\s*小時前") { return (Get-Date).AddHours(-[int]$matches[1]).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }
    if ($t -match "(\d+)\s*分鐘前") { return (Get-Date).AddMinutes(-[int]$matches[1]).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }
    if ($t -match "(\d+)\s*天前") { return (Get-Date).AddDays(-[int]$matches[1]).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }
    if ($t -match "(\d{4})[/-](\d{1,2})[/-](\d{1,2})") {
        return Normalize-IsoDate ("{0}-{1:D2}-{2:D2}T08:00:00+08:00" -f $matches[1], [int]$matches[2], [int]$matches[3])
    }
    if ($t -match "(\d{2,3})[/-](\d{1,2})[/-](\d{1,2})") {
        $rocY = 1911 + [int]$matches[1]
        if ($rocY -ge 2000 -and $rocY -le 2100) {
            return Normalize-IsoDate ("{0}-{1:D2}-{2:D2}T08:00:00+08:00" -f $rocY, [int]$matches[2], [int]$matches[3])
        }
    }
    return Normalize-IsoDate $t
}

function Get-TitleFeatures {
    param([string]$Title)
    if (-not $Title) { return @() }
    $clean = ($Title.ToLowerInvariant() -replace "[^\p{L}\p{N}\s]", " ").Trim()
    $set = New-Object System.Collections.Generic.HashSet[string]
    foreach ($w in ($clean -split "\s+")) {
        if ($w -match "^[a-z0-9]{3,}$") { [void]$set.Add($w) }
    }
    $cjkMatches = [regex]::Matches($clean, "[\u4e00-\u9fff]+")
    foreach ($m in $cjkMatches) {
        $run = $m.Value
        if ($run.Length -eq 2) {
            [void]$set.Add($run)
        } else {
            for ($i = 0; $i -lt $run.Length - 1; $i++) {
                [void]$set.Add($run.Substring($i, 2))
            }
        }
    }
    return @($set)
}

function Get-TitleSimilarity {
    param([string]$A, [string]$B)
    $ta = Get-TitleFeatures -Title $A
    $tb = Get-TitleFeatures -Title $B
    if ($ta.Count -lt 3 -or $tb.Count -lt 3) { return 0.0 }
    $inter = 0
    foreach ($w in $ta) {
        if ($tb -contains $w) { $inter++ }
    }
    if ($inter -lt 2) { return 0.0 }
    $minCount = [Math]::Min($ta.Count, $tb.Count)
    return ($inter / [double]$minCount)
}

function Guess-UseCases {
    param([string]$Text, [string]$Type)
    $t = $Text.ToLowerInvariant()
    $cases = New-Object System.Collections.ArrayList
    if ($t -match "video|image|tts|voice|sora|veo|comfy|flux|audio|music|剪片|生圖|影音") { [void]$cases.Add("生圖與剪片") }
    if ($t -match "code|agent|mcp|github|python|typescript|api|開發|程式|自動化") { [void]$cases.Add("寫程式自動化") }
    if ($t -match "write|blog|marketing|seo|copy|文案|企劃|行銷") { [void]$cases.Add("寫文案企劃") }
    if ($t -match "office|workflow|notion|slide|email|辦公|效率|整理") { [void]$cases.Add("辦公提效") }
    if ($t -match "business|saas|revenue|creator|monetiz|副業|變現|創業") { [void]$cases.Add("副業與變現") }
    if ($cases.Count -eq 0) {
        if ($Type -eq "paper") { [void]$cases.Add("前沿趨勢") } else { [void]$cases.Add("辦公提效") }
    }
    return ,$cases
}

$existing = @{ items = @(); digest60s = @() }
if (Test-Path $FeedPath) {
    try {
        $existing = [System.IO.File]::ReadAllText($FeedPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    } catch {}
}

$archive = @{ items = @() }
if (Test-Path $ArchivePath) {
    try {
        $archive = [System.IO.File]::ReadAllText($ArchivePath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    } catch {}
}

$prevMap = @{}
foreach ($old in @($archive.items)) {
    if ($old.id) { $prevMap[$old.id] = $old }
}
foreach ($old in @($existing.items)) {
    if ($old.id) { $prevMap[$old.id] = $old }
}

$collected = New-Object System.Collections.ArrayList
$aiPattern = "(?i)(?<![A-Za-z])(ai|llm|llms|gpt|gemini|claude|openai|anthropic|deepseek|llama|mistral|qwen|agent|agents|agentic|rag|mcp|diffusion|sora|veo|genie|copilot|nvidia|transformer|mlx|ollama|comfyui|vllm|ocr|tts|whisper|notebooklm|perplexity|cursor|windsurf|chatgpt|generative|machine learning|neural|inference)(?![A-Za-z])|人工智慧|生成式|大型語言模型|大語言模型|大模型|機器學習|深度學習|神經網路|算力|提示詞|微調|輝達|台積電AI|AI模型|AI工具|AI助理|AI代理|風險分類框架"

# 1. Verified RSS Feeds (Official Labs + Global Media + Taiwan Media & Policy)
$rssFeeds = @(
    @{ name = "OpenAI News"; url = "https://openai.com/news/rss.xml"; region = "全球官方"; aiOnly = $false; auth = 96; isTw = $false },
    @{ name = "Google AI Blog"; url = "https://blog.google/technology/ai/rss/"; region = "全球官方"; aiOnly = $false; auth = 95; isTw = $false },
    @{ name = "Google DeepMind"; url = "https://deepmind.google/blog/rss.xml"; region = "全球官方"; aiOnly = $false; auth = 95; isTw = $false },
    @{ name = "Mistral AI News"; url = "https://mistral.ai/news/rss"; region = "全球官方"; aiOnly = $false; auth = 94; isTw = $false },
    @{ name = "Microsoft Copilot"; url = "https://www.microsoft.com/en-us/copilot/blog/feed/"; region = "全球官方"; aiOnly = $false; auth = 94; isTw = $false },
    @{ name = "Microsoft Blog"; url = "https://blogs.microsoft.com/feed/"; region = "全球官方"; aiOnly = $true; auth = 93; isTw = $false },
    @{ name = "NVIDIA Blog"; url = "https://blogs.nvidia.com/feed/"; region = "全球官方"; aiOnly = $true; auth = 94; isTw = $false },
    @{ name = "NVIDIA Dev Blog"; url = "https://developer.nvidia.com/blog/feed"; region = "工程技術"; aiOnly = $true; auth = 92; isTw = $false },
    @{ name = "Meta AI Research"; url = "https://engineering.fb.com/category/ai-research/feed/"; region = "全球官方"; aiOnly = $false; auth = 93; isTw = $false },
    @{ name = "Meta ML Engineering"; url = "https://engineering.fb.com/category/ml-applications/feed/"; region = "工程技術"; aiOnly = $false; auth = 92; isTw = $false },
    @{ name = "Hugging Face Blog"; url = "https://huggingface.co/blog/feed.xml"; region = "工程技術"; aiOnly = $false; auth = 91; isTw = $false },
    @{ name = "Simon Willison"; url = "https://simonwillison.net/atom/everything/"; region = "AI 專家週報"; aiOnly = $true; auth = 91; isTw = $false },
    @{ name = "MIT Tech Review AI"; url = "https://www.technologyreview.com/topic/artificial-intelligence/feed"; region = "全球媒體"; aiOnly = $false; auth = 88; isTw = $false },
    @{ name = "The Verge AI"; url = "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"; region = "全球媒體"; aiOnly = $false; auth = 86; isTw = $false },
    @{ name = "TechCrunch AI"; url = "https://techcrunch.com/category/artificial-intelligence/feed/"; region = "全球媒體"; aiOnly = $false; auth = 86; isTw = $false },
    @{ name = "Ars Technica"; url = "https://feeds.arstechnica.com/arstechnica/technology-lab"; region = "全球媒體"; aiOnly = $true; auth = 86; isTw = $false },
    @{ name = "iThome AI 專區"; url = "https://www.ithome.com.tw/rss/ai"; region = "台灣快訊"; aiOnly = $false; auth = 90; isTw = $true },
    @{ name = "科技新報 TechNews"; url = "https://technews.tw/feed/"; region = "台灣快訊"; aiOnly = $true; auth = 89; isTw = $true },
    @{ name = "TechOrange 科技報橘"; url = "https://buzzorange.com/techorange/feed/"; region = "台灣快訊"; aiOnly = $true; auth = 88; isTw = $true },
    @{ name = "電腦王阿達"; url = "https://www.kocpc.com.tw/feed"; region = "台灣快訊"; aiOnly = $true; auth = 88; isTw = $true },
    @{ name = "INSIDE 硬塞"; url = "https://feeds.feedburner.com/inside-blog-taiwan"; region = "台灣快訊"; aiOnly = $true; auth = 88; isTw = $true },
    @{ name = "T客邦"; url = "https://feeds.feedburner.com/techbang/daily"; region = "台灣快訊"; aiOnly = $true; auth = 87; isTw = $true },
    @{ name = "國科會 NSTC"; url = "https://www.nstc.gov.tw/nstc/rss/news"; region = "台灣政策"; aiOnly = $true; auth = 87; isTw = $true }
)

foreach ($feed in $rssFeeds) {
    $rawXml = Invoke-FetchUtf8 -Url $feed.url
    if (-not $rawXml) { continue }
    try {
        [xml]$xml = $rawXml
        $entries = $xml.SelectNodes("//*[local-name()='item' or local-name()='entry']") | Select-Object -First 8
        foreach ($node in $entries) {
            $title = Strip-Html $node.SelectSingleNode("*[local-name()='title']").InnerText
            $linkNode = $node.SelectSingleNode("*[local-name()='link']")
            $link = if ($linkNode.InnerText) { $linkNode.InnerText.Trim() } else { $linkNode.GetAttribute("href") }
            $descNode = $node.SelectSingleNode("*[local-name()='description' or local-name()='summary' or local-name()='content']")
            $desc = if ($descNode) { Strip-Html $descNode.InnerText } else { "" }
            if ($desc.Length -gt 380) { $desc = $desc.Substring(0, 380) + "..." }
            $pubNode = $node.SelectSingleNode("*[local-name()='pubDate' or local-name()='published' or local-name()='updated']")
            $pubIso = if ($pubNode -and $pubNode.InnerText) {
                Normalize-IsoDate -Raw $pubNode.InnerText -IsTaiwan ([bool]$feed.isTw)
            } else {
                Normalize-IsoDate -Raw $null
            }
            if (-not $title -or -not $link) { continue }
            if ($feed.aiOnly -and -not ("$title $desc" -match $aiPattern)) { continue }

            $id = "news-" + (Get-ShortHash -Text $link)
            $cases = Guess-UseCases -Text "$title $desc" -Type "news"

            [void]$collected.Add(@{
                id = $id
                type = "news"
                sourceName = $feed.name
                author = $feed.name
                title = $title
                originalTitle = $title
                url = $link
                coverImage = ""
                publishedAt = $pubIso
                rawDescription = $desc
                oneLiner = $(if ($desc) { $desc } else { "$($feed.name) 最新 AI 產業動態報導。" })
                useCases = $cases
                whatItCanDo = @("掌握 $($feed.name) 發布的最新 AI 新聞摘要", "點開原文連結閱讀完整研究或報導內容")
                howItHelpsMe = "第一時間掌握官方發布與台灣在地解讀，不用自己跨站追蹤。"
                copyPrompt = "請用台灣繁體中文整理「$title」的 3 個核心重點，並說明一般上班族或創作者該如何因應？"
                readiness = "開箱即用"
                authority = $feed.auth
                popularity = $feed.auth
                communitySignal = 0
                isTaiwan = $feed.isTw
                metrics = @{ region = $feed.region; isTaiwan = $feed.isTw }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 2. Custom HTML Sources (Anthropic News, 數位時代 AI, 數發部 MODA)
$anthHtml = Invoke-FetchUtf8 -Url "https://www.anthropic.com/news"
if ($anthHtml) {
    $anthMatches = [regex]::Matches($anthHtml, '(?s)<time[^>]*>([^<]+)</time>.{0,550}?<a[^>]+href="([^"]+)"[^>]*><h[23][^>]*data-component="Headline"[^>]*>(.*?)</h[23]>(?:<p[^>]*data-component="Body"[^>]*>(.*?)</p>)?')
    $seenAnth = @{}
    foreach ($m in ($anthMatches | Select-Object -First 8)) {
        $rel = $m.Groups[2].Value
        $title = Strip-Html $m.Groups[3].Value
        if (-not $title -or $seenAnth.ContainsKey($rel)) { continue }
        $seenAnth[$rel] = $true
        $url = if ($rel -match "^http") { $rel } else { "https://www.anthropic.com$rel" }
        $desc = Strip-Html $m.Groups[4].Value
        $pubIso = Parse-RelativeTwDate -Text $m.Groups[1].Value
        [void]$collected.Add(@{
            id = ("anth-" + (Get-ShortHash -Text $url))
            type = "news"
            sourceName = "Anthropic News"
            author = "Anthropic"
            title = $title
            originalTitle = $title
            url = $url
            coverImage = ""
            publishedAt = $pubIso
            rawDescription = $desc
            oneLiner = $(if ($desc) { $desc } else { "Anthropic 官方最新 Claude 與 AI 研究公告。" })
            useCases = (Guess-UseCases -Text "$title $desc" -Type "news")
            whatItCanDo = @("直接追蹤 Anthropic 官方 Claude 模型與安全更新", "點擊下方前往官方原文")
            howItHelpsMe = "第一手取得 Claude 新能力公告與實務應用方向。"
            copyPrompt = "請用台灣繁體中文摘要 Anthropic 官方公告「$title」的重點與影響。"
            readiness = "開箱即用"
            authority = 96
            popularity = 96
            communitySignal = 0
            isTaiwan = $false
            metrics = @{ region = "全球官方"; isTaiwan = $false }
            aiAnalyzed = $false
        })
    }
}

$bnextHtml = Invoke-FetchUtf8 -Url "https://www.bnext.com.tw/categories/ai"
if ($bnextHtml) {
    $bMatches = [regex]::Matches($bnextHtml, '(?s)<a href="(https://www\.bnext\.com\.tw/article/\d+/[^"]+)"[^>]*class="absolute inset-0"></a>.{0,600}?(?:src="(https://[^"]+)"[^>]*>.{0,400}?)?<h2[^>]*>(.*?)</h2>.{0,450}?<span>\|</span>\s*<span>([^<]+)</span>')
    $seenBn = @{}
    foreach ($m in ($bMatches | Select-Object -First 8)) {
        $url = $m.Groups[1].Value
        $title = Strip-Html $m.Groups[3].Value
        if (-not $title -or $seenBn.ContainsKey($url)) { continue }
        $seenBn[$url] = $true
        $dateStr = Strip-Html $m.Groups[4].Value
        [void]$collected.Add(@{
            id = ("bnext-" + (Get-ShortHash -Text $url))
            type = "news"
            sourceName = "數位時代"
            author = "數位時代"
            title = $title
            originalTitle = $title
            url = $url
            coverImage = $m.Groups[2].Value
            publishedAt = (Parse-RelativeTwDate -Text $dateStr)
            rawDescription = "數位時代 AI 與商業應用焦點報導（$dateStr）。"
            oneLiner = "數位時代聚焦台灣企業與個人 AI 應用案例報導（$dateStr）。"
            useCases = (Guess-UseCases -Text $title -Type "news")
            whatItCanDo = @("了解台灣產業如何導入生成式 AI", "點開原文閱讀完整深度採訪")
            howItHelpsMe = "從台灣本土案例獲得可複製到自己工作上的靈感。"
            copyPrompt = "請整理數位時代報導「$title」的 3 個台灣職場啟發。"
            readiness = "開箱即用"
            authority = 89
            popularity = 89
            communitySignal = 0
            isTaiwan = $true
            metrics = @{ region = "台灣快訊"; isTaiwan = $true }
            aiAnalyzed = $false
        })
    }
}

$modaHtml = Invoke-FetchUtf8 -Url "https://moda.gov.tw/press/press-releases/372.html"
if ($modaHtml) {
    $mMatches = [regex]::Matches($modaHtml, '(?s)<a href="(/press/press-releases/\d+)"[^>]*title="移至([^"]+)".{0,260}?<div class="listDate[^"]*">([^<]+)</div>')
    $seenMo = @{}
    foreach ($m in ($mMatches | Select-Object -First 10)) {
        $rel = $m.Groups[1].Value
        $title = Strip-Html $m.Groups[2].Value
        if (-not $title -or $seenMo.ContainsKey($rel) -or -not ($title -match $aiPattern)) { continue }
        $seenMo[$rel] = $true
        $url = "https://moda.gov.tw$rel"
        $dateStr = Strip-Html $m.Groups[3].Value
        [void]$collected.Add(@{
            id = ("moda-" + (Get-ShortHash -Text $url))
            type = "news"
            sourceName = "數發部 MODA"
            author = "數位發展部"
            title = $title
            originalTitle = $title
            url = $url
            coverImage = ""
            publishedAt = (Parse-RelativeTwDate -Text $dateStr)
            rawDescription = "中華民國數位發展部官方公告（$dateStr）。"
            oneLiner = "數發部官方最新台灣 AI 政策與法規動態（$dateStr）。"
            useCases = (Guess-UseCases -Text $title -Type "news")
            whatItCanDo = @("掌握台灣 AI 法規與企業風險分類最新規範", "點擊前往數發部官方原文")
            howItHelpsMe = "在職場或企業導入 AI 時避免踩到法規與資安紅線。"
            copyPrompt = "請白話解釋數發部公告「$title」對台灣上班族和中小企業有什麼影響？"
            readiness = "開箱即用"
            authority = 88
            popularity = 88
            communitySignal = 0
            isTaiwan = $true
            metrics = @{ region = "台灣政策"; isTaiwan = $true }
            aiAnalyzed = $false
        })
    }
}

# 3. YouTube RSS Channels (zh-TW Taiwan + Global English)
$ytChannels = @(
    @{ id = "UCdEpz2A4DzV__4C1x2quKLw"; name = "PAPAYA 電腦教室"; lang = "zh-TW"; aiOnly = $true; auth = 92 },
    @{ id = "UCKbRtDc_To60dKIvwqwYwwA"; name = "雷蒙三十"; lang = "zh-TW"; aiOnly = $true; auth = 91 },
    @{ id = "UClQy9Goi6U9Xv5ZpurzHkcw"; name = "李宏毅 Hung-yi Lee"; lang = "zh-TW"; aiOnly = $false; auth = 92 },
    @{ id = "UCAr4MVsPBKjhg5eLDDpbDFg"; name = "電獺少女"; lang = "zh-TW"; aiOnly = $true; auth = 89 },
    @{ id = "UChpleBmo18P08aKCIgti38g"; name = "Matt Wolfe"; lang = "en"; aiOnly = $false; auth = 89 },
    @{ id = "UCbfYPyITQ-7l4upoX8nvctg"; name = "Two Minute Papers"; lang = "en"; aiOnly = $false; auth = 89 },
    @{ id = "UCNJ1Ymd5yFuUPtn21xtRbbw"; name = "AI Explained"; lang = "en"; aiOnly = $false; auth = 90 },
    @{ id = "UCsBjURrPoezykLs9EqgamOA"; name = "Fireship"; lang = "en"; aiOnly = $true; auth = 89 },
    @{ id = "UCawZsQWqfGSbCI5yjkdVkTA"; name = "Matthew Berman"; lang = "en"; aiOnly = $false; auth = 88 }
)

foreach ($ch in $ytChannels) {
    $rawXml = Invoke-FetchUtf8 -Url "https://www.youtube.com/feeds/videos.xml?channel_id=$($ch.id)"
    if (-not $rawXml) { continue }
    try {
        [xml]$xml = $rawXml
        $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable)
        $ns.AddNamespace("atom", "http://www.w3.org/2005/Atom")
        $ns.AddNamespace("yt", "http://www.youtube.com/xml/schemas/2015")
        $ns.AddNamespace("media", "http://search.yahoo.com/mrss/")
        $entries = $xml.SelectNodes("//atom:entry", $ns) | Select-Object -First 6
        $taken = 0
        foreach ($entry in $entries) {
            if ($taken -ge 3) { break }
            $vid = $entry.SelectSingleNode("yt:videoId", $ns).InnerText
            $title = $entry.SelectSingleNode("atom:title", $ns).InnerText
            $pub = $entry.SelectSingleNode("atom:published", $ns).InnerText
            $descNode = $entry.SelectSingleNode("media:group/media:description", $ns)
            $desc = if ($descNode) { Strip-Html $descNode.InnerText } else { "" }
            if ($desc.Length -gt 380) { $desc = $desc.Substring(0, 380) + "..." }
            if ($ch.aiOnly -and -not ("$title $desc" -match $aiPattern)) { continue }
            $taken++
            $isTw = ($ch.lang -eq "zh-TW")
            $cases = Guess-UseCases -Text "$title $desc" -Type "video"

            [void]$collected.Add(@{
                id = "yt-$vid"
                type = "video"
                sourceName = "YouTube · $($ch.name)"
                author = $ch.name
                title = $title
                originalTitle = $title
                url = "https://www.youtube.com/watch?v=$vid"
                videoId = $vid
                coverImage = "https://i.ytimg.com/vi/$vid/hqdefault.jpg"
                publishedAt = $pub
                rawDescription = $desc
                oneLiner = $(if ($desc) { $desc } else { "$($ch.name) 最新 AI 實測與教學影片。" })
                useCases = $cases
                whatItCanDo = @("直接在網站內嵌播放觀看完整教學演示", "快速掌握影片核心應用與實作步驟")
                howItHelpsMe = $(if ($isTw) { "台灣繁中零門檻教學，跟著影片畫面就能馬上實作。" } else { "先看中文重點摘要，決定是否要進一步觀看完整英語影片。" })
                copyPrompt = "請幫我把 YouTube 影片「$title」的主題拆解成初學者能馬上實作的 3 個關鍵技巧。"
                readiness = "開箱即用"
                authority = $ch.auth
                popularity = $ch.auth
                communitySignal = 0
                isTaiwan = $isTw
                metrics = @{ channel = $ch.name; lang = $ch.lang; isTaiwan = $isTw }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 4. Social Discussions: Hacker News + Lobste.rs (ai/ml) + DEV.to
$hnRaw = Invoke-FetchUtf8 -Url "https://hn.algolia.com/api/v1/search_by_date?query=AI%20OR%20LLM%20OR%20Gemini%20OR%20Claude%20OR%20Agent&tags=story&numericFilters=points>25&hitsPerPage=12"
if ($hnRaw) {
    try {
        $hnJson = $hnRaw | ConvertFrom-Json
        foreach ($hit in @($hnJson.hits)) {
            $link = if ($hit.url) { $hit.url } else { "https://news.ycombinator.com/item?id=$($hit.objectID)" }
            $pts = [int]$hit.points
            $cmts = [int]$hit.num_comments
            [void]$collected.Add(@{
                id = "hn-$($hit.objectID)"
                type = "social"
                sourceName = "Hacker News 熱議"
                author = "@$($hit.author)"
                title = $hit.title
                originalTitle = $hit.title
                url = $link
                discussionUrl = "https://news.ycombinator.com/item?id=$($hit.objectID)"
                coverImage = ""
                publishedAt = (Normalize-IsoDate $hit.created_at)
                rawDescription = "Hacker News 社群熱議貼文：$pts 票贊同、$cmts 則留言討論。"
                oneLiner = "全球開發者與創業者社群正在熱議（$pts 贊同 / $cmts 則留言）。"
                useCases = (Guess-UseCases -Text $hit.title -Type "social")
                whatItCanDo = @("了解海外一線工程師與產品人的真實評價與踩雷心得", "直接點擊討論串追蹤最新觀點")
                howItHelpsMe = "避開行銷話術，直接看到真實社群的使用口碑與替代方案。"
                copyPrompt = "請整理「$($hit.title)」為什麼會在 Hacker News 引起討論？正反面觀點各是什麼？"
                readiness = "開箱即用"
                authority = 84
                popularity = [Math]::Min(98, 76 + [int][Math]::Floor([Math]::Log10($pts + 1) * 7))
                communitySignal = ($pts + $cmts)
                isTaiwan = $false
                metrics = @{ points = $pts; comments = $cmts }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

foreach ($lTag in @("ai", "ml")) {
    $lobRaw = Invoke-FetchUtf8 -Url "https://lobste.rs/t/$lTag.json"
    if ($lobRaw) {
        try {
            $lobJson = $lobRaw | ConvertFrom-Json
            foreach ($s in @($lobJson | Select-Object -First 6)) {
                if (-not $s.title -or -not $s.url) { continue }
                $sc = [int]$s.score
                $cc = [int]$s.comment_count
                [void]$collected.Add(@{
                    id = "lob-$($s.short_id)"
                    type = "social"
                    sourceName = "Lobste.rs 工程討論"
                    author = "@$($s.submitter_user)"
                    title = $s.title
                    originalTitle = $s.title
                    url = $s.url
                    discussionUrl = $s.comments_url
                    coverImage = ""
                    publishedAt = (Normalize-IsoDate $s.created_at)
                    rawDescription = "Lobste.rs 深度技術討論：$sc 分、$cc 則留言。"
                    oneLiner = "高品質技術社群 Lobste.rs 討論（$sc 贊同 / $cc 則留言）。"
                    useCases = (Guess-UseCases -Text $s.title -Type "social")
                    whatItCanDo = @("閱讀資深工程師對 AI 工具或論文的實戰評析")
                    howItHelpsMe = "獲得高信噪比、少灌水的深度技術觀點。"
                    copyPrompt = "請整理「$($s.title)」的核心技術主張，以及在實務開發中有什麼值得參考之處？"
                    readiness = "需簡單設定"
                    authority = 83
                    popularity = [Math]::Min(94, 78 + $sc)
                    communitySignal = ($sc * 4 + $cc * 2)
                    isTaiwan = $false
                    metrics = @{ points = $sc; comments = $cc }
                    aiAnalyzed = $false
                })
            }
        } catch {}
    }
}

$devRaw = Invoke-FetchUtf8 -Url "https://dev.to/api/articles?tag=ai&per_page=8"
if ($devRaw) {
    try {
        $devJson = $devRaw | ConvertFrom-Json
        foreach ($a in @($devJson)) {
            if (-not $a.title -or -not $a.url) { continue }
            $reacts = [int]$a.public_reactions_count
            $cmts = [int]$a.comments_count
            [void]$collected.Add(@{
                id = "devto-$($a.id)"
                type = "social"
                sourceName = "DEV 開發者社群"
                author = "@$($a.user.username)"
                title = $a.title
                originalTitle = $a.title
                url = $a.url
                discussionUrl = $a.url
                coverImage = $(if ($a.cover_image) { $a.cover_image } else { "" })
                publishedAt = (Normalize-IsoDate $a.published_at)
                rawDescription = $(if ($a.description) { $a.description } else { "DEV.to 社群實戰教學分享（$reacts 回應）。" })
                oneLiner = $(if ($a.description) { $a.description } else { "DEV.to 開發者社群 AI 實作文章（$reacts 回應）。" })
                useCases = (Guess-UseCases -Text "$($a.title) $($a.description)" -Type "social")
                whatItCanDo = @("看懂實作開發者怎麼把 AI 工具整合進實際工作流程")
                howItHelpsMe = "取得實際動手做的教學步驟與踩坑筆記。"
                copyPrompt = "請整理 DEV.to 文章「$($a.title)」的實作步驟與適用對象。"
                readiness = "需簡單設定"
                authority = 81
                popularity = [Math]::Min(92, 76 + [int][Math]::Floor([Math]::Log10($reacts + 1) * 7))
                communitySignal = ($reacts * 2 + $cmts * 3)
                isTaiwan = $false
                metrics = @{ points = $reacts; comments = $cmts }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 5. GitHub Daily Trending + GitHub Search API
$ghTrendHtml = Invoke-FetchUtf8 -Url "https://github.com/trending?since=daily"
if ($ghTrendHtml) {
    $matches = [regex]::Matches($ghTrendHtml, '(?s)<article class="Box-row">(.*?)</article>')
    foreach ($m in $matches) {
        $block = $m.Groups[1].Value
        $hrefM = [regex]::Match($block, '(?s)<h2[^>]*>.*?<a[^>]*href="/([^/]+/[^"]+)"')
        if (-not $hrefM.Success) { continue }
        $fullName = $hrefM.Groups[1].Value.Trim()
        $descM = [regex]::Match($block, '(?s)<p[^>]*>(.*?)</p>')
        $desc = if ($descM.Success) { Strip-Html $descM.Groups[1].Value } else { "" }
        if (-not ("$fullName $desc" -match $aiPattern)) { continue }
        $idSlug = $fullName -replace "[^a-zA-Z0-9]", "-"
        [void]$collected.Add(@{
            id = "gh-trend-$idSlug"
            type = "tool"
            sourceName = "GitHub 今日趨勢榜"
            author = $fullName
            title = $fullName
            originalTitle = $fullName
            url = "https://github.com/$fullName"
            coverImage = "https://opengraph.githubassets.com/1/$fullName"
            publishedAt = (Get-Date).ToString("o")
            rawDescription = $(if ($desc) { $desc } else { "GitHub Daily Trending AI project." })
            oneLiner = $(if ($desc) { $desc } else { "今日登上 GitHub 全站趨勢榜的熱門 AI 開源專案。" })
            useCases = (Guess-UseCases -Text "$fullName $desc" -Type "tool")
            whatItCanDo = @("今天在 GitHub 急速暴紅的新開源工具", "免費開源可追蹤並查看原文使用說明")
            howItHelpsMe = "比一般新聞更快一步抓到剛爆紅的免費開源神器。"
            copyPrompt = "請說明今日 GitHub 趨勢專案「$fullName」（$desc）能解決什麼問題？適合誰用？"
            readiness = "需簡單設定"
            authority = 90
            popularity = 93
            communitySignal = 300
            isTaiwan = $false
            metrics = @{ pricing = "免費開源 · 今日暴紅" }
            aiAnalyzed = $false
        })
    }
}

$since = (Get-Date).AddDays(-21).ToString("yyyy-MM-dd")
$ghHeaders = @{ Accept = "application/vnd.github+json" }
if ($GitHubToken) { $ghHeaders["Authorization"] = "Bearer $GitHubToken" }
$seenRepoIds = @{}
$ghQueries = @(
    @{ label = "GitHub AI Agent 工具"; q = "topic:ai-agent stars:>300 pushed:>=$since" },
    @{ label = "GitHub MCP 與自動化"; q = "mcp server stars:>200 pushed:>=$since" },
    @{ label = "GitHub 開源模型與工具"; q = "llm agent stars:>500 pushed:>=$since" }
)
foreach ($spec in $ghQueries) {
    $ghQuery = [System.Uri]::EscapeDataString($spec.q)
    $ghRaw = Invoke-FetchUtf8 -Url "https://api.github.com/search/repositories?q=$ghQuery&sort=stars&order=desc&per_page=8" -ExtraHeaders $ghHeaders
    if ($ghRaw) {
        try {
            $ghJson = $ghRaw | ConvertFrom-Json
            foreach ($repo in @($ghJson.items)) {
                if ($seenRepoIds.ContainsKey($repo.id)) { continue }
                $seenRepoIds[$repo.id] = $true
                $stars = [int]$repo.stargazers_count
                $starsStr = if ($stars -ge 1000) { "{0:N1}k" -f ($stars / 1000.0) } else { "$stars" }
                $desc = if ($repo.description) { $repo.description } else { "Open-source AI repository." }
                [void]$collected.Add(@{
                    id = "gh-$($repo.id)"
                    type = "tool"
                    sourceName = $spec.label
                    author = $repo.full_name
                    title = $repo.full_name
                    originalTitle = $repo.full_name
                    url = $repo.html_url
                    coverImage = "https://opengraph.githubassets.com/1/$($repo.full_name)"
                    publishedAt = (Normalize-IsoDate $repo.pushed_at)
                    rawDescription = $desc
                    oneLiner = $desc
                    useCases = (Guess-UseCases -Text "$($repo.full_name) $desc" -Type "tool")
                    whatItCanDo = @("開源免費檢視與部署使用（已有 $starsStr Stars）", "點開原文了解安裝與實作範例")
                    howItHelpsMe = "免費開源方案，適合拿來打造個人自動化工作流或降低工具訂閱費。"
                    copyPrompt = "請說明開源專案「$($repo.full_name)」的用途：$desc，並給我 3 步快速試用流程。"
                    readiness = "需簡單設定"
                    authority = 88
                    popularity = [Math]::Min(97, 76 + [int][Math]::Floor([Math]::Log10($stars + 1) * 6))
                    communitySignal = [int][Math]::Floor($stars / 25)
                    isTaiwan = $false
                    metrics = @{ stars = $starsStr; language = $(if ($repo.language) { $repo.language } else { "AI" }); pricing = "免費開源" }
                    aiAnalyzed = $false
                })
            }
        } catch {}
    }
}

# 6. HuggingFace Daily Papers only (filtered & capped by quota)
$hfRaw = Invoke-FetchUtf8 -Url "https://huggingface.co/api/daily_papers"
if ($hfRaw) {
    try {
        $hfJson = $hfRaw | ConvertFrom-Json
        foreach ($entry in @($hfJson | Select-Object -First 8)) {
            $p = if ($entry.paper) { $entry.paper } else { $entry }
            if (-not $p.id -or -not $p.title) { continue }
            $summary = if ($p.summary) { $p.summary } elseif ($entry.summary) { $entry.summary } else { "" }
            if ($summary.Length -gt 380) { $summary = $summary.Substring(0, 380) + "..." }
            $upv = [int]$p.upvotes
            [void]$collected.Add(@{
                id = "hf-$($p.id)"
                type = "paper"
                sourceName = "Hugging Face 每日論文"
                author = "AI Research"
                title = $p.title
                originalTitle = $p.title
                url = "https://huggingface.co/papers/$($p.id)"
                coverImage = ""
                publishedAt = (Normalize-IsoDate $entry.publishedAt)
                rawDescription = $summary
                oneLiner = $(if ($summary) { $summary } else { "Hugging Face 每日精選前沿 AI 研究論文。" })
                useCases = [System.Collections.ArrayList]@("前沿趨勢")
                whatItCanDo = @("追蹤社群票選最具影響力的 AI 最新論文", "透過重點摘要掌握下一代工具方向")
                howItHelpsMe = "比別人早一步掌握下一代 AI 工具可能出現的新能力。"
                copyPrompt = "請把這篇論文「$($p.title)」翻成白話文：它解決了什麼問題？未來會讓什麼 AI 工具變更好用？"
                readiness = "進階開發"
                authority = 85
                popularity = [Math]::Min(95, 80 + $upv)
                communitySignal = ($upv * 3)
                isTaiwan = $false
                metrics = @{ upvotes = $upv }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 7. Authority-first Cross-source Deduplication & Composite Scoring
$ordered = @($collected | Sort-Object @{ Expression = { [int]$_.authority }; Descending = $true }, @{ Expression = { $_.publishedAt }; Descending = $true })
$deduped = New-Object System.Collections.ArrayList
$mergedDupes = 0

foreach ($item in $ordered) {
    $canon = Canonicalize-Url -Url $item.url
    $matched = $null
    foreach ($d in $deduped) {
        if (($d.type -eq "video") -ne ($item.type -eq "video")) { continue }
        if ($d.type -eq "video" -and $item.type -eq "video" -and $d.videoId -and $item.videoId -and ($d.videoId -ne $item.videoId)) {
            continue
        }
        if ((Canonicalize-Url -Url $d.url) -eq $canon) {
            $matched = $d
            break
        }
        if ((Get-TitleSimilarity -A $d.originalTitle -B $item.originalTitle) -ge 0.62) {
            $matched = $d
            break
        }
    }

    if ($matched) {
        $mergedDupes++
        if ($null -eq $matched.alsoCoveredBy) { $matched.alsoCoveredBy = New-Object System.Collections.ArrayList }
        $already = $false
        foreach ($c in $matched.alsoCoveredBy) {
            if ($c.name -eq $item.sourceName) { $already = $true; break }
        }
        if (-not $already -and $item.sourceName -ne $matched.sourceName) {
            [void]$matched.alsoCoveredBy.Add(@{ name = $item.sourceName; url = $item.url; isTaiwan = $item.isTaiwan })
        }
        if (-not ($matched.alsoSeenOn -contains $item.sourceName)) {
            [void]$matched.alsoSeenOn.Add($item.sourceName)
        }
        if ($item.isTaiwan) {
            $matched.isTaiwan = $true
            $matched.metrics.isTaiwan = $true
        }
        if (-not $matched.coverImage -and $item.coverImage) { $matched.coverImage = $item.coverImage }
        if (-not $matched.discussionUrl -and $item.discussionUrl) { $matched.discussionUrl = $item.discussionUrl }
        if ([int]$item.communitySignal -gt [int]$matched.communitySignal) { $matched.communitySignal = $item.communitySignal }
    } else {
        $item.alsoCoveredBy = New-Object System.Collections.ArrayList
        $item.alsoSeenOn = [System.Collections.ArrayList]@($item.sourceName)
        [void]$deduped.Add($item)
    }
}

$officialSources = @(
    "OpenAI News", "Anthropic News", "Google AI Blog", "Google DeepMind",
    "Mistral AI News", "Microsoft Copilot", "Microsoft Blog", "NVIDIA Blog",
    "NVIDIA Dev Blog", "Meta AI Research", "Meta ML Engineering", "Hugging Face Blog",
    "數發部 MODA", "國科會 NSTC"
)

foreach ($item in $deduped) {
    $ageHours = 0.0
    try { $ageHours = [Math]::Max(0.0, ((Get-Date) - [DateTimeOffset]::Parse($item.publishedAt).LocalDateTime).TotalHours) } catch {}
    $timeDecay = [Math]::Max(0.62, 1.0 / (1.0 + ($ageHours / 108.0)))
    $auth = [double]$item.authority
    $commBonus = if ([int]$item.communitySignal -gt 0) { [Math]::Min(18.0, [Math]::Log10([int]$item.communitySignal + 1) * 5.2) } else { 0.0 }
    $covBonus = [double]$item.alsoCoveredBy.Count * 7.0
    $rawScore = $auth * $timeDecay + $commBonus + $covBonus
    $item.rankScore = [Math]::Round($rawScore, 2)
    $item.heatScore = [Math]::Max(55, [Math]::Min(99, [int][Math]::Round($rawScore)))
    if ($officialSources -contains $item.sourceName) {
        $item.credibility = @{ status = "official"; label = "官方確認"; note = "來自原廠官方或政府公告，來源直接可追溯" }
    } elseif ($item.alsoCoveredBy.Count -ge 1 -or $item.alsoSeenOn.Count -ge 2) {
        $n = [Math]::Max($item.alsoSeenOn.Count, $item.alsoCoveredBy.Count + 1)
        $item.credibility = @{ status = "corroborated"; label = "多方報導"; note = "共 $n 個可信來源交叉報導" }
    } elseif ([int]$item.authority -ge 84) {
        $item.credibility = @{ status = "single"; label = "單一來源"; note = "單一專業科技媒體、開源專案或影片來源" }
    } else {
        $item.credibility = @{ status = "unverified"; label = "尚待確認"; note = "社群早期討論或單一分享，建議搭配原文查證" }
    }
}

# 8. Fixed Category Quotas + Taiwan/zh-TW Floors + Per-Source Cap (BEFORE Gemini / Merge)
$pool = @($deduped | Sort-Object @{ Expression = { [double]$_.rankScore }; Descending = $true })
$selected = New-Object System.Collections.ArrayList
$selectedIds = @{}
$sourceCounts = @{}
$perSourceCap = 4
$totalMax = 60
$maxByBucket = @{ news = 30; video = 12; social = 12; tool = 14; paper = 5 }

function Try-SelectItem {
    param($Item, [int]$MaxCap = $perSourceCap)
    if ($selectedIds.ContainsKey($Item.id)) { return $false }
    $sc = if ($sourceCounts.ContainsKey($Item.sourceName)) { [int]$sourceCounts[$Item.sourceName] } else { 0 }
    if ($sc -ge $MaxCap) { return $false }
    [void]$selected.Add($Item)
    $selectedIds[$Item.id] = $true
    $sourceCounts[$Item.sourceName] = $sc + 1
    return $true
}

$twNews = 0
foreach ($it in $pool) {
    if ($twNews -ge 12) { break }
    if ($it.type -eq "news" -and $it.isTaiwan) {
        if (Try-SelectItem -Item $it) { $twNews++ }
    }
}

$zhVids = 0
foreach ($it in $pool) {
    if ($zhVids -ge 5) { break }
    if ($it.type -eq "video" -and $it.metrics.lang -eq "zh-TW") {
        if (Try-SelectItem -Item $it) { $zhVids++ }
    }
}

$bucketQuotas = [ordered]@{ news = 25; video = 10; social = 10; tool = 11; paper = 4 }
foreach ($k in $bucketQuotas.Keys) {
    $cur = @($selected | Where-Object { $_.type -eq $k }).Count
    foreach ($it in $pool) {
        if ($cur -ge $bucketQuotas[$k]) { break }
        if ($it.type -eq $k -and (Try-SelectItem -Item $it)) { $cur++ }
    }
}

foreach ($it in $pool) {
    if ($selected.Count -ge $totalMax) { break }
    $tCount = @($selected | Where-Object { $_.type -eq $it.type }).Count
    if ($tCount -ge $maxByBucket[$it.type]) { continue }
    [void](Try-SelectItem -Item $it -MaxCap $perSourceCap)
}

if ($selected.Count -lt $totalMax) {
    foreach ($it in $pool) {
        if ($selected.Count -ge $totalMax) { break }
        $tCount = @($selected | Where-Object { $_.type -eq $it.type }).Count
        if ($tCount -ge $maxByBucket[$it.type]) { continue }
        [void](Try-SelectItem -Item $it -MaxCap ($perSourceCap + 1))
    }
}

foreach ($item in $selected) {
    if ($prevMap.ContainsKey($item.id) -and $prevMap[$item.id].aiAnalyzed) {
        $old = $prevMap[$item.id]
        $item.title = $old.title
        $item.oneLiner = $old.oneLiner
        if ($old.editorTake) { $item.editorTake = $old.editorTake }
        if ($old.taiwanUseCase) { $item.taiwanUseCase = $old.taiwanUseCase }
        $item.useCases = $old.useCases
        $item.whatItCanDo = $old.whatItCanDo
        $item.howItHelpsMe = $old.howItHelpsMe
        $item.copyPrompt = $old.copyPrompt
        $item.readiness = $old.readiness
        $item.aiAnalyzed = $true
    }
}

$sorted = @($selected | Sort-Object @{ Expression = { [double]$_.rankScore }; Descending = $true }, @{ Expression = { $_.publishedAt }; Descending = $true })
$digest = @($sorted | Select-Object -First 4 | ForEach-Object {
    @{
        itemId = $_.id
        tag = $_.sourceName
        text = $_.title
    }
})

if ($collected.Count -eq 0) {
    Write-Error "No items fetched from any source; preserving existing feed.json."
    exit 1
}

foreach ($it in $collected) {
    if ($it.id -like "gh-trend-*" -and $prevMap.ContainsKey($it.id) -and $prevMap[$it.id].publishedAt) {
        $it.publishedAt = Normalize-IsoDate $prevMap[$it.id].publishedAt
    } else {
        $it.publishedAt = Normalize-IsoDate $it.publishedAt
    }
}

$distinctSources = @($collected | ForEach-Object { $_.sourceName } | Select-Object -Unique).Count
$twTotal = @($sorted | Where-Object { $_.isTaiwan }).Count
$zhVidTotal = @($sorted | Where-Object { $_.type -eq "video" -and $_.metrics.lang -eq "zh-TW" }).Count
$byType = @{}
foreach ($it in $sorted) {
    $t = [string]$it.type
    $byType[$t] = if ($byType.ContainsKey($t)) { $byType[$t] + 1 } else { 1 }
}

$spotlightItem = $sorted | Where-Object { $_.aiAnalyzed -and ($_.type -eq "tool" -or $_.readiness -eq "開箱即用") } | Select-Object -First 1
if (-not $spotlightItem) { $spotlightItem = $sorted | Where-Object { $_.aiAnalyzed } | Select-Object -First 1 }
if (-not $spotlightItem) { $spotlightItem = $sorted | Select-Object -First 1 }
$dailySpotlight = if ($spotlightItem) {
    @{
        itemId = $spotlightItem.id
        title = $spotlightItem.title
        sourceName = $spotlightItem.sourceName
        painPoint = $(if ($spotlightItem.taiwanUseCase) { $spotlightItem.taiwanUseCase } elseif ($spotlightItem.howItHelpsMe) { $spotlightItem.howItHelpsMe } else { $spotlightItem.oneLiner })
        steps = @(
            "第 1 步（1 分鐘）：確認用途與場景 — $($spotlightItem.oneLiner)",
            "第 2 步（1 分鐘）：在下方「Prompt 變數填空器」填入你的行業與需求，按一鍵複製",
            "第 3 步（1 分鐘）：開啟對應工具或原文頁面，貼上指令直接產出第一版可用成果"
        )
        copyPrompt = $(if ($spotlightItem.copyPrompt) { $spotlightItem.copyPrompt } else { "請針對「$($spotlightItem.title)」，幫我在「【我的行業／職稱】」工作情境下設計 1 個馬上能省下時間的操作流程。" })
    }
} else { $null }

$archiveCutoff = (Get-Date).AddDays(-30).ToUniversalTime()
$archiveMap = @{}
foreach ($old in @($archive.items)) {
    if (-not $old.id) { continue }
    try {
        $dt = [DateTimeOffset]::Parse((Normalize-IsoDate $old.publishedAt)).UtcDateTime
        if ($dt -ge $archiveCutoff) { $archiveMap[$old.id] = $old }
    } catch {}
}
foreach ($it in $sorted) {
    if ($it.aiAnalyzed -or $it.isTaiwan -or ($it.title -match "[\u4e00-\u9fff]{3,}")) {
        $archiveMap[$it.id] = $it
    }
}
$archiveItems = @($archiveMap.Values | Sort-Object { $_.publishedAt } -Descending | Select-Object -First 600)
$archiveOut = @{
    updatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    retentionDays = 30
    totalArchived = $archiveItems.Count
    items = $archiveItems
}

$outObj = @{
    updatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    nextUpdateHint = "每小時整點 (:00) 自動更新"
    stats = @{
        rawFetched = $collected.Count
        mergedDuplicates = $mergedDupes
        totalActive = $sorted.Count
        archivedTotal = $archiveItems.Count
        sourceCount = $distinctSources
        taiwanCount = $twTotal
        zhVideoCount = $zhVidTotal
        byType = $byType
    }
    dailySpotlight = $dailySpotlight
    digest60s = $digest
    items = $sorted
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ArchivePath, ($archiveOut | ConvertTo-Json -Depth 12), $utf8NoBom)
$jsonOut = $outObj | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText($FeedPath, $jsonOut, $utf8NoBom)
Write-Output ("UPDATED_ITEMS:" + $sorted.Count + " RAW:" + $collected.Count + " MERGED_DUPES:" + $mergedDupes + " SOURCES:" + $distinctSources + " TW:" + $twTotal + " ZH_VID:" + $zhVidTotal + " ARCHIVED:" + $archiveItems.Count)
