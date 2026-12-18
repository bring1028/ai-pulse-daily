param(
    [string]$GeminiApiKey = $env:GEMINI_API_KEY
)

$ErrorActionPreference = "Continue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$DataDir = Join-Path $RootDir "data"
$FeedPath = Join-Path $DataDir "feed.json"

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

function Invoke-FetchUtf8 {
    param([string]$Url)
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add("User-Agent", "AI-Pulse-Daily-Local/2.1 (+https://github.com)")
    try {
        return $wc.DownloadString($Url)
    } catch {
        return $null
    } finally {
        $wc.Dispose()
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
        $base = ($u.Scheme + "://" + $u.Host + $u.AbsolutePath).TrimEnd("/").ToLowerInvariant()
        return $base
    } catch {
        return $Url.Trim().ToLowerInvariant()
    }
}

function Get-TitleTokens {
    param([string]$Title)
    if (-not $Title) { return @() }
    $norm = ($Title.ToLowerInvariant() -replace "[^\w\s]", " ")
    return @($norm -split "\s+" | Where-Object { $_.Length -ge 3 } | Select-Object -Unique)
}

function Get-TitleSimilarity {
    param([string]$A, [string]$B)
    $ta = Get-TitleTokens -Title $A
    $tb = Get-TitleTokens -Title $B
    if ($ta.Count -lt 3 -or $tb.Count -lt 3) { return 0.0 }
    $inter = 0
    foreach ($w in $ta) {
        if ($tb -contains $w) { $inter++ }
    }
    $minCount = [Math]::Min($ta.Count, $tb.Count)
    return ($inter / [double]$minCount)
}

function Guess-UseCases {
    param([string]$Text, [string]$Type)
    $t = $Text.ToLowerInvariant()
    $cases = New-Object System.Collections.ArrayList
    if ($t -match "video|image|tts|voice|sora|comfy|flux|audio|music|剪片|生圖|影音") { [void]$cases.Add("生圖與剪片") }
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

$prevMap = @{}
foreach ($old in @($existing.items)) {
    if ($old.id) { $prevMap[$old.id] = $old }
}

$collected = New-Object System.Collections.ArrayList
$aiPattern = "(?i)\b(ai|llm|gpt|gemini|claude|openai|anthropic|deepseek|llama|agent|agentic|rag|mcp|sora|genie|copilot|nvidia|comfyui|ollama|vllm|ocr|tts|whisper)\b|人工智慧|生成式|大模型|機器學習|算力|自動化"

# 1. Global, Labs, Builder Blogs & Taiwan AI News RSS
$rssFeeds = @(
    @{ name = "OpenAI News"; url = "https://openai.com/news/rss.xml"; region = "全球官方"; aiOnly = $false; auth = 92 },
    @{ name = "Google AI Blog"; url = "https://blog.google/technology/ai/rss/"; region = "全球官方"; aiOnly = $false; auth = 92 },
    @{ name = "Google DeepMind"; url = "https://deepmind.google/blog/rss.xml"; region = "全球官方"; aiOnly = $false; auth = 90 },
    @{ name = "The Verge AI"; url = "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"; region = "全球媒體"; aiOnly = $false; auth = 89 },
    @{ name = "TechCrunch AI"; url = "https://techcrunch.com/category/artificial-intelligence/feed/"; region = "全球媒體"; aiOnly = $false; auth = 88 },
    @{ name = "Hugging Face Blog"; url = "https://huggingface.co/blog/feed.xml"; region = "工程技術"; aiOnly = $false; auth = 88 },
    @{ name = "Simon Willison"; url = "https://simonwillison.net/atom/everything/"; region = "AI 專家週報"; aiOnly = $true; auth = 89 },
    @{ name = "iThome 台灣"; url = "https://www.ithome.com.tw/rss.xml"; region = "台灣快訊"; aiOnly = $true; auth = 87 },
    @{ name = "INSIDE 硬塞"; url = "https://feeds.feedburner.com/inside-blog-taiwan"; region = "台灣快訊"; aiOnly = $true; auth = 87 },
    @{ name = "數位時代"; url = "https://www.bnext.com.tw/rss"; region = "台灣快訊"; aiOnly = $true; auth = 86 }
)

foreach ($feed in $rssFeeds) {
    $rawXml = Invoke-FetchUtf8 -Url $feed.url
    if (-not $rawXml) { continue }
    try {
        [xml]$xml = $rawXml
        $entries = $xml.SelectNodes("//*[local-name()='item' or local-name()='entry']") | Select-Object -First 6
        foreach ($node in $entries) {
            $title = Strip-Html $node.SelectSingleNode("*[local-name()='title']").InnerText
            $linkNode = $node.SelectSingleNode("*[local-name()='link']")
            $link = if ($linkNode.InnerText) { $linkNode.InnerText.Trim() } else { $linkNode.GetAttribute("href") }
            $descNode = $node.SelectSingleNode("*[local-name()='description' or local-name()='summary' or local-name()='content']")
            $desc = if ($descNode) { Strip-Html $descNode.InnerText } else { "" }
            if ($desc.Length -gt 380) { $desc = $desc.Substring(0, 380) + "..." }
            $pubNode = $node.SelectSingleNode("*[local-name()='pubDate' or local-name()='published' or local-name()='updated']")
            $pubIso = (Get-Date).ToString("o")
            if ($pubNode -and $pubNode.InnerText) {
                try { $pubIso = ([DateTimeOffset]::Parse($pubNode.InnerText)).UtcDateTime.ToString("o") } catch {}
            }
            if (-not $title -or -not $link) { continue }
            if ($feed.aiOnly -and -not ("$title $desc" -match $aiPattern)) { continue }

            $bytes = [System.Text.Encoding]::UTF8.GetBytes($link)
            $hash = [Convert]::ToBase64String($bytes) -replace "[^a-zA-Z0-9]", ""
            $id = "news-" + $hash.Substring(0, [Math]::Min(18, $hash.Length))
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
                whatItCanDo = @("掌握 $($feed.name) 發布的最新 AI 新聞與趨勢變化", "點開原文了解背景脈絡與產業影響")
                howItHelpsMe = "第一時間掌握市場動向與新工具釋出消息，不用自己逛多家媒體。"
                copyPrompt = "請用台灣繁體中文整理「$title」的 3 個核心重點，並說明一般上班族或創作者該如何因應？"
                readiness = "開箱即用"
                popularity = $feed.auth
                metrics = @{ region = $feed.region }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 2. Product Hunt Daily AI Launches (RSS)
$phXml = Invoke-FetchUtf8 -Url "https://www.producthunt.com/feed"
if ($phXml) {
    try {
        [xml]$xml = $phXml
        $entries = $xml.SelectNodes("//*[local-name()='entry']") | Select-Object -First 14
        foreach ($entry in $entries) {
            $title = Strip-Html $entry.SelectSingleNode("*[local-name()='title']").InnerText
            $linkNode = $entry.SelectSingleNode("*[local-name()='link']")
            $link = if ($linkNode) { $linkNode.GetAttribute("href") } else { "" }
            $descNode = $entry.SelectSingleNode("*[local-name()='content' or local-name()='summary']")
            $desc = if ($descNode) { Strip-Html $descNode.InnerText } else { "" }
            if ($desc.Length -gt 360) { $desc = $desc.Substring(0, 360) + "..." }
            $pubNode = $entry.SelectSingleNode("*[local-name()='published' or local-name()='updated']")
            $pubIso = if ($pubNode) { $pubNode.InnerText } else { (Get-Date).ToString("o") }
            if (-not $title -or -not $link) { continue }
            if (-not ("$title $desc" -match $aiPattern)) { continue }

            $bytes = [System.Text.Encoding]::UTF8.GetBytes($link)
            $hash = [Convert]::ToBase64String($bytes) -replace "[^a-zA-Z0-9]", ""
            $id = "ph-" + $hash.Substring(0, [Math]::Min(18, $hash.Length))
            $cases = Guess-UseCases -Text "$title $desc" -Type "tool"

            [void]$collected.Add(@{
                id = $id
                type = "tool"
                sourceName = "Product Hunt 新品"
                author = "Product Hunt"
                title = $title
                originalTitle = $title
                url = $link
                coverImage = ""
                publishedAt = $pubIso
                rawDescription = $desc
                oneLiner = $(if ($desc) { $desc } else { "Product Hunt 今日熱門新上架 AI 產品。" })
                useCases = $cases
                whatItCanDo = @("直接試用最新上架的商業／消費級 AI 產品", "查看產品定位與使用者回饋")
                howItHelpsMe = "快速發現不需寫程式就能馬上使用的最新成品級 AI 工具。"
                copyPrompt = "請分析產品「$title」（$desc）的核心賣點、適合哪類人使用，以及有沒有免費替代方案？"
                readiness = "開箱即用"
                popularity = 89
                metrics = @{ pricing = "新產品發布" }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 3. YouTube RSS Channels
$ytChannels = @(
    @{ id = "UChpleBmo18P08aKCIgti38g"; name = "Matt Wolfe" },
    @{ id = "UCbfYPyITQ-7l4upoX8nvctg"; name = "Two Minute Papers" },
    @{ id = "UCNJ1Ymd5yFuUPtn21xtRbbw"; name = "AI Explained" },
    @{ id = "UCsBjURrPoezykLs9EqgamOA"; name = "Fireship" },
    @{ id = "UCawZsQWqfGSbCI5yjkdVkTA"; name = "Matthew Berman" }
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
        $entries = $xml.SelectNodes("//atom:entry", $ns) | Select-Object -First 3
        foreach ($entry in $entries) {
            $vid = $entry.SelectSingleNode("yt:videoId", $ns).InnerText
            $title = $entry.SelectSingleNode("atom:title", $ns).InnerText
            $pub = $entry.SelectSingleNode("atom:published", $ns).InnerText
            $descNode = $entry.SelectSingleNode("media:group/media:description", $ns)
            $desc = if ($descNode) { Strip-Html $descNode.InnerText } else { "" }
            if ($desc.Length -gt 380) { $desc = $desc.Substring(0, 380) + "..." }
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
                whatItCanDo = @("直接在網站內嵌播放觀看完整實測演示", "搭配 AI 解析快速擷取影片精華重點")
                howItHelpsMe = "不用花 20 分鐘盲看英文長片，先看重點決定要不要深入學。"
                copyPrompt = "請幫我把 YouTube 影片「$title」的主題拆解成初學者能馬上實作的 3 個關鍵技巧。"
                readiness = "開箱即用"
                popularity = 89
                metrics = @{ channel = $ch.name }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 4. Social Discussions: Hacker News + Lobste.rs + Reddit RSS
$hnRaw = Invoke-FetchUtf8 -Url "https://hn.algolia.com/api/v1/search_by_date?query=AI%20OR%20LLM%20OR%20Gemini%20OR%20Agent&tags=story&numericFilters=points>40&hitsPerPage=6"
if ($hnRaw) {
    try {
        $hnJson = $hnRaw | ConvertFrom-Json
        foreach ($hit in @($hnJson.hits)) {
            $link = if ($hit.url) { $hit.url } else { "https://news.ycombinator.com/item?id=$($hit.objectID)" }
            $cases = Guess-UseCases -Text $hit.title -Type "social"
            $score = [Math]::Min(99, 76 + [int]([Math]::Floor([Math]::Log10([int]$hit.points + 1) * 7)))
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
                publishedAt = $hit.created_at
                rawDescription = "Hacker News 社群熱議貼文：$($hit.points) 票贊同、$($hit.num_comments) 則留言討論。"
                oneLiner = "全球開發者與創業者社群正在熱議（$($hit.points) 贊同 / $($hit.num_comments) 則留言）。"
                useCases = $cases
                whatItCanDo = @("了解海外一線工程師與產品人的真實評價與踩雷心得", "直接點擊原文或討論串追蹤最新觀點")
                howItHelpsMe = "避開行銷話術，直接看到真實社群的使用口碑與替代方案。"
                copyPrompt = "請整理「$($hit.title)」為什麼會在 Hacker News 引起討論？正反面觀點各是什麼？"
                readiness = "開箱即用"
                popularity = $score
                metrics = @{ points = [int]$hit.points; comments = [int]$hit.num_comments }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

$lobRaw = Invoke-FetchUtf8 -Url "https://lobste.rs/t/ai.json"
if ($lobRaw) {
    try {
        $lobJson = $lobRaw | ConvertFrom-Json
        foreach ($s in @($lobJson | Select-Object -First 4)) {
            if (-not $s.title -or -not $s.url) { continue }
            $cases = Guess-UseCases -Text $s.title -Type "social"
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
                publishedAt = $s.created_at
                rawDescription = "Lobste.rs 深度技術討論：$($s.score) 分、$($s.comment_count) 則留言。"
                oneLiner = "高品質技術社群 Lobste.rs 討論（$($s.score) 贊同 / $($s.comment_count) 則留言）。"
                useCases = $cases
                whatItCanDo = @("閱讀資深工程師對 AI 工具或論文的犀利實戰評析")
                howItHelpsMe = "獲得高信噪比、少灌水的深度技術觀點。"
                copyPrompt = "請整理「$($s.title)」的核心技術主張，以及在實務開發中有什麼值得參考之處？"
                readiness = "需簡單設定"
                popularity = [Math]::Min(94, 78 + [int]$s.score)
                metrics = @{ points = [int]$s.score; comments = [int]$s.comment_count }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

foreach ($sub in @("artificial", "LocalLLaMA", "ChatGPT")) {
    $rdXml = Invoke-FetchUtf8 -Url "https://www.reddit.com/r/$sub/hot.rss"
    if (-not $rdXml) { continue }
    try {
        [xml]$xml = $rdXml
        $entries = $xml.SelectNodes("//*[local-name()='entry']") | Select-Object -First 4
        foreach ($entry in $entries) {
            $title = Strip-Html $entry.SelectSingleNode("*[local-name()='title']").InnerText
            $linkNode = $entry.SelectSingleNode("*[local-name()='link']")
            $link = if ($linkNode) { $linkNode.GetAttribute("href") } else { "" }
            $pubNode = $entry.SelectSingleNode("*[local-name()='updated' or local-name()='published']")
            $pubIso = if ($pubNode) { $pubNode.InnerText } else { (Get-Date).ToString("o") }
            $descNode = $entry.SelectSingleNode("*[local-name()='content']")
            $desc = if ($descNode) { Strip-Html $descNode.InnerText } else { "" }
            if ($desc.Length -gt 320) { $desc = $desc.Substring(0, 320) + "..." }
            if (-not $title -or -not $link) { continue }

            $bytes = [System.Text.Encoding]::UTF8.GetBytes($link)
            $hash = [Convert]::ToBase64String($bytes) -replace "[^a-zA-Z0-9]", ""
            $id = "rd-" + $hash.Substring(0, [Math]::Min(16, $hash.Length))
            $cases = Guess-UseCases -Text "$title $desc" -Type "social"

            [void]$collected.Add(@{
                id = $id
                type = "social"
                sourceName = "Reddit r/$sub"
                author = "r/$sub"
                title = $title
                originalTitle = $title
                url = $link
                discussionUrl = $link
                coverImage = ""
                publishedAt = $pubIso
                rawDescription = $(if ($desc) { $desc } else { "Reddit r/$sub 熱門 AI 討論貼文。" })
                oneLiner = $(if ($desc) { $desc } else { "Reddit r/$sub 社群目前最受關注的貼文之一。" })
                useCases = $cases
                whatItCanDo = @("了解真實使用者在 r/$sub 分享的新技巧、提示詞或工具評比")
                howItHelpsMe = "從全球活躍 AI 社群第一線貼文挖掘實用撇步。"
                copyPrompt = "請翻譯並整理這則 Reddit 貼文「$title」的重點，告訴我一般人可以怎麼跟著做？"
                readiness = "開箱即用"
                popularity = 86
                metrics = @{ channel = "r/$sub" }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 5. GitHub Daily Trending HTML Scraper + GitHub Search API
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
        $cases = Guess-UseCases -Text "$fullName $desc" -Type "tool"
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
            useCases = $cases
            whatItCanDo = @("今天在 GitHub 急速暴紅的新開源工具", "點擊「用 Gemini 導讀」馬上翻成中文說明用途與用法")
            howItHelpsMe = "比一般新聞更快一步抓到剛爆紅的免費開源神器。"
            copyPrompt = "請說明今日 GitHub 趨勢專案「$fullName」（$desc）能解決什麼問題？適合誰用？"
            readiness = "需簡單設定"
            popularity = 94
            metrics = @{ pricing = "免費開源 · 今日暴紅" }
            aiAnalyzed = $false
        })
    }
}

$since = (Get-Date).AddDays(-14).ToString("yyyy-MM-dd")
$ghQuery = [System.Uri]::EscapeDataString("(topic:ai-agent OR topic:llm OR `"mcp`" OR topic:comfyui) pushed:>=$since")
$ghRaw = Invoke-FetchUtf8 -Url "https://api.github.com/search/repositories?q=$ghQuery&sort=stars&order=desc&per_page=6"
if ($ghRaw) {
    try {
        $ghJson = $ghRaw | ConvertFrom-Json
        foreach ($repo in @($ghJson.items)) {
            $stars = [int]$repo.stargazers_count
            $starsStr = if ($stars -ge 1000) { "{0:N1}k" -f ($stars / 1000.0) } else { "$stars" }
            $desc = if ($repo.description) { $repo.description } else { "Open-source AI repository." }
            $cases = Guess-UseCases -Text "$($repo.full_name) $desc" -Type "tool"
            [void]$collected.Add(@{
                id = "gh-$($repo.id)"
                type = "tool"
                sourceName = "GitHub 開源工具"
                author = $repo.full_name
                title = $repo.full_name
                originalTitle = $repo.full_name
                url = $repo.html_url
                coverImage = "https://opengraph.githubassets.com/1/$($repo.full_name)"
                publishedAt = $(if ($repo.pushed_at) { $repo.pushed_at } else { (Get-Date).ToString("o") })
                rawDescription = $desc
                oneLiner = $desc
                useCases = $cases
                whatItCanDo = @("開源免費檢視與部署使用（已有 $starsStr Stars）", "點擊「AI 翻譯導讀」可立即看懂它如何應用在日常工作")
                howItHelpsMe = "免費開源方案，適合拿來打造個人自動化工作流或降低工具訂閱費。"
                copyPrompt = "請說明開源專案「$($repo.full_name)」的用途：$desc，並給我 3 步快速試用流程。"
                readiness = "需簡單設定"
                popularity = [Math]::Min(98, 74 + [int]([Math]::Floor([Math]::Log10($stars + 1) * 6)))
                metrics = @{ stars = $starsStr; language = $(if ($repo.language) { $repo.language } else { "AI" }); pricing = "免費開源" }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 6. HuggingFace Daily Papers + arXiv cs.AI/cs.CL
$hfRaw = Invoke-FetchUtf8 -Url "https://huggingface.co/api/daily_papers"
if ($hfRaw) {
    try {
        $hfJson = $hfRaw | ConvertFrom-Json
        foreach ($entry in @($hfJson | Select-Object -First 5)) {
            $p = if ($entry.paper) { $entry.paper } else { $entry }
            if (-not $p.id -or -not $p.title) { continue }
            $summary = if ($p.summary) { $p.summary } elseif ($entry.summary) { $entry.summary } else { "" }
            if ($summary.Length -gt 380) { $summary = $summary.Substring(0, 380) + "..." }
            [void]$collected.Add(@{
                id = "hf-$($p.id)"
                type = "paper"
                sourceName = "Hugging Face 每日論文"
                author = "AI Research"
                title = $p.title
                originalTitle = $p.title
                url = "https://huggingface.co/papers/$($p.id)"
                coverImage = ""
                publishedAt = $(if ($entry.publishedAt) { $entry.publishedAt } else { (Get-Date).ToString("o") })
                rawDescription = $summary
                oneLiner = $(if ($summary) { $summary } else { "Hugging Face 每日精選前沿 AI 研究論文。" })
                useCases = [System.Collections.ArrayList]@("前沿趨勢")
                whatItCanDo = @("追蹤模型架構與推理效率的最新突破", "點擊「AI 翻譯導讀」轉成一般人也懂的白話結論")
                howItHelpsMe = "比別人早一步掌握下一代 AI 工具可能出現的新能力。"
                copyPrompt = "請把這篇論文「$($p.title)」翻成白話文：它解決了什麼問題？未來會讓什麼 AI 工具變更好用？"
                readiness = "進階開發"
                popularity = [Math]::Min(95, 80 + [int]$p.upvotes)
                metrics = @{ upvotes = [int]$p.upvotes }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

$arxivXml = Invoke-FetchUtf8 -Url "http://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=6"
if ($arxivXml) {
    try {
        [xml]$xml = $arxivXml
        $entries = $xml.SelectNodes("//*[local-name()='entry']")
        foreach ($entry in $entries) {
            $title = Strip-Html $entry.SelectSingleNode("*[local-name()='title']").InnerText
            $link = $entry.SelectSingleNode("*[local-name()='id']").InnerText.Trim()
            $summary = Strip-Html $entry.SelectSingleNode("*[local-name()='summary']").InnerText
            $pub = $entry.SelectSingleNode("*[local-name()='published']").InnerText
            if (-not $title -or -not $link) { continue }
            if (-not ("$title $summary" -match $aiPattern)) { continue }
            if ($summary.Length -gt 360) { $summary = $summary.Substring(0, 360) + "..." }

            $bytes = [System.Text.Encoding]::UTF8.GetBytes($link)
            $hash = [Convert]::ToBase64String($bytes) -replace "[^a-zA-Z0-9]", ""
            $id = "arxiv-" + $hash.Substring(0, [Math]::Min(16, $hash.Length))
            [void]$collected.Add(@{
                id = $id
                type = "paper"
                sourceName = "arXiv 最新預印本"
                author = "arXiv cs.AI / cs.CL"
                title = $title
                originalTitle = $title
                url = $link
                coverImage = ""
                publishedAt = $pub
                rawDescription = $summary
                oneLiner = $summary
                useCases = [System.Collections.ArrayList]@("前沿趨勢")
                whatItCanDo = @("直接追蹤學術界剛提交的 AI / NLP 最新論文")
                howItHelpsMe = "提早看見未來半年可能商品化的新模型技術。"
                copyPrompt = "請用非學術背景也能聽懂的方式解釋 arXiv 論文「$title」的重點與實際應用潛力。"
                readiness = "進階開發"
                popularity = 83
                metrics = @{ category = "cs.AI" }
                aiAnalyzed = $false
            })
        }
    } catch {}
}

# 7. Cross-source Deduplication & Heat Scoring
$deduped = New-Object System.Collections.ArrayList
$mergedDupes = 0

foreach ($item in $collected) {
    $canon = Canonicalize-Url -Url $item.url
    $matched = $null
    foreach ($d in $deduped) {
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
        if (-not ($matched.alsoSeenOn -contains $item.sourceName)) {
            [void]$matched.alsoSeenOn.Add($item.sourceName)
        }
        $matched.popularity = [Math]::Min(99, [int]$matched.popularity + 4)
        if (-not $matched.coverImage -and $item.coverImage) { $matched.coverImage = $item.coverImage }
        if (-not $matched.discussionUrl -and $item.discussionUrl) { $matched.discussionUrl = $item.discussionUrl }
    } else {
        $item.alsoSeenOn = [System.Collections.ArrayList]@($item.sourceName)
        [void]$deduped.Add($item)
    }
}

# Merge preserving previous AI analysis
$finalList = New-Object System.Collections.ArrayList
$seen = @{}
foreach ($item in $deduped) {
    if ($seen.ContainsKey($item.id)) { continue }
    $seen[$item.id] = $true
    if ($prevMap.ContainsKey($item.id) -and $prevMap[$item.id].aiAnalyzed) {
        $old = $prevMap[$item.id]
        $item.title = $old.title
        $item.oneLiner = $old.oneLiner
        $item.useCases = $old.useCases
        $item.whatItCanDo = $old.whatItCanDo
        $item.howItHelpsMe = $old.howItHelpsMe
        $item.copyPrompt = $old.copyPrompt
        $item.readiness = $old.readiness
        $item.aiAnalyzed = $true
    }
    $ageHours = 0.0
    try { $ageHours = [Math]::Max(0.0, ((Get-Date) - [DateTimeOffset]::Parse($item.publishedAt).LocalDateTime).TotalHours) } catch {}
    $decay = [Math]::Min(18, [int][Math]::Floor($ageHours * 0.45))
    $bonus = ([Math]::Max(0, $item.alsoSeenOn.Count - 1)) * 5
    $item.heatScore = [Math]::Max(50, [Math]::Min(99, [int]$item.popularity + $bonus - $decay))
    [void]$finalList.Add($item)
}

foreach ($old in @($existing.items)) {
    if (-not $seen.ContainsKey($old.id) -and $finalList.Count -lt 70) {
        $seen[$old.id] = $true
        [void]$finalList.Add($old)
    }
}

$sorted = @($finalList | Sort-Object { $_.publishedAt } -Descending | Select-Object -First 70)
$digest = @($sorted | Sort-Object { if ($_.heatScore) { $_.heatScore } else { $_.popularity } } -Descending | Select-Object -First 4 | ForEach-Object {
    @{
        itemId = $_.id
        tag = $_.sourceName
        text = $_.title
    }
})

$distinctSources = @($collected | ForEach-Object { $_.sourceName } | Select-Object -Unique).Count

$outObj = @{
    updatedAt = (Get-Date).ToString("o")
    nextUpdateHint = "每小時整點 (:00) 自動更新"
    stats = @{
        rawFetched = $collected.Count
        mergedDuplicates = $mergedDupes
        totalActive = $sorted.Count
        sourceCount = $distinctSources
    }
    digest60s = $digest
    items = $sorted
}

$jsonOut = $outObj | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText($FeedPath, $jsonOut, [System.Text.Encoding]::UTF8)
Write-Output ("UPDATED_ITEMS:" + $sorted.Count + " RAW:" + $collected.Count + " MERGED_DUPES:" + $mergedDupes + " SOURCES:" + $distinctSources)
