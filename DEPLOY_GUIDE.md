# 上線部署與「每小時整點自動更新」完整教學（\$0 免費方案）

本專案已設計為 **靜態前端 + GitHub Actions 每小時整點自動抓取與翻譯 + (選配) Supabase 社群資料庫**，完全不需要租用 VPS 主機。

---

## 第一步：建立 GitHub Repository 並設定「每小時整點 (`:00`) 自動更新」

1. 註冊／登入免費的 [GitHub](https://github.com/) 帳號，建立一個新的公開（或私人）Repository（例如 `ai-pulse-daily`）。
2. 在 Windows 安裝 [Git for Windows](https://git-scm.com/download/win)（如果尚未安裝），然後把本資料夾推送上去：
   ```bash
   git init
   git add .
   git commit -m "feat: initial AI Pulse Daily portal"
   git branch -M main
   git remote add origin https://github.com/<你的帳號>/ai-pulse-daily.git
   git push -u origin main
   ```
3. 到 GitHub Repository 頁面 → **Settings → Secrets and variables → Actions → New repository secret**：
   - Name：`GEMINI_API_KEY`
   - Secret：貼上你的 Google AI Studio 免費金鑰
4. 確認 **Actions** 分頁中的 `Hourly AI Pulse Auto-Update`（對應 [.github/workflows/hourly-update.yml](.github/workflows/hourly-update.yml)）已啟用：
   - 系統設定了 `cron: "0 * * * *"`，**每天每一小時整點（`:00`）** 都會自動抓取全球／台灣 AI 新聞、YouTube 影片、Hacker News / Reddit 社群貼文、GitHub 開源專案與 Hugging Face 論文，呼叫 Gemini 整理成繁體中文寫入 `data/feed.json`。
   - 你也可以在 Actions 頁面按 **Run workflow** 馬上測試一次！

---

## 第二步：免費發布公開網址（任選一種，推薦 Cloudflare Pages 或 Vercel）

### 方法 A：Cloudflare Pages（不限流量免費方案）
1. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages → Create → Pages → Connect to Git**。
2. 選擇你的 `ai-pulse-daily` Repository。
3. **Build command**：`node .github/scripts/build-ssg.mjs`（產生完整的首頁預渲染 HTML、`/p/<id>/` 獨立文章頁、`sitemap.xml` 與 `rss.xml`）；**Build output directory**：`_site`。
4. 點擊 **Save and Deploy**！之後每小時 GitHub Actions 更新 `data/feed.json` 推上 GitHub，Cloudflare 會在 30 秒內自動重新建置並發布最新網站。

### 方法 B：Vercel（一鍵連接）
1. 登入 [Vercel](https://vercel.com/) → **Add New Project** → 匯入 `ai-pulse-daily`。
2. Framework Preset 選 `Other`，**Build Command** 填入 `node .github/scripts/build-ssg.mjs`，**Output Directory** 填入 `_site`，按 **Deploy** 即可取得公開 `.vercel.app` 網址（也可綁定自己的網域）。

---

## 第三步（選配）：5 分鐘開啟「真實多人登入、按讚投票、留言討論」

預設情況下，網站已內建完整的「互動按讚、收藏、留言、訪客暱稱」功能（在本機伺服器或瀏覽器立即可用）。若你希望**全世界不同訪客能看到彼此的按讚數與留言**：

1. 到 [Supabase](https://supabase.com/) 建立一個免費專案。
2. 打開左側 **SQL Editor**，貼上並執行 [supabase/schema.sql](supabase/schema.sql) 的內容。
3. 到 **Authentication → Providers** 開啟 Email（或 Google OAuth）。
4. 到 **Project Settings → API** 複製 **Project URL** 與 **`anon` public key**，貼入 [config.js](config.js) 的 `supabaseUrl` 與 `supabaseAnonKey`，重新推送到 GitHub 即可完成！
