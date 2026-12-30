<div align="center">

<img src="docs/social-preview.png" alt="XHS Original Image" width="100%" />

# 📕 Xiaohongshu (RedNote) Original Image Extractor

**Extract uncompressed original images — say goodbye to 1080p compression**

English | [简体中文](README.zh-CN.md)

</div>

Xiaohongshu's "long-press to save" only gives you 1080px compressed images (~200KB). This tool uses a dedicated CDN channel to fetch **full-resolution, lossless images** (commonly 2560px+, 3~15MB).

<br>

[![Node](https://img.shields.io/badge/Node.js-18+-339933?style=flat-square&logo=node.js&logoColor=white)](#)
[![Docker](https://img.shields.io/badge/Docker-x86%20%7C%20ARM-2496ED?style=flat-square&logo=docker&logoColor=white)](#)
[![Version](https://img.shields.io/badge/Version-v1.2.0-0071ec?style=flat-square)](#)
[![License](https://img.shields.io/badge/License-MIT-0071ec?style=flat-square)](#)

</div>

<br>

> ⚠️ **Disclaimer**: This project is for personal learning and technical research only, intended for saving images you have the right to use. Please comply with platform terms of service and copyright law. Do not use it for bulk scraping, commercial purposes, or redistributing others' works. Users bear full legal responsibility.

---

## 📖 About

**What is this?** A self-hosted web tool that extracts the **true original images** from Xiaohongshu (小红书 / RedNote) notes — at full resolution, without the compression the official client silently applies.

**Why does it exist?** Xiaohongshu's official "long-press to save" downloads a downscaled 1080px version (~200KB) regardless of the uploader's original. For anyone who needs the actual source image — for archiving, printing, design reference, or simply preserving detail — the compressed copy loses a lot. This tool bypasses that and fetches the original file straight from the CDN (commonly 2560px+, 3~15MB per image).

**How is it different?** Most "note downloaders" are online services that require pasting links into someone else's server, raising privacy concerns and breaking often. This is:
- 🔒 **Self-hosted** — runs entirely on your own machine / NAS / router, no third-party server sees your links or images
- 🆓 **Free & open source** — no account, no payment, no limits
- ⚡ **Fast** — parses in ~1.5s with a real-time progress bar
- 🖥️ **Cross-platform** — Docker (x86 + ARM), Windows EXE, or raw Node.js

**What it's NOT**: it does not download videos (cover images only), does not strip watermarks from live-photo video, and is not intended for bulk scraping.

**Tech stack**: pure Node.js (zero npm dependencies) + vanilla HTML/CSS/JS. No frameworks, no database — history persists as a local JSON file.

---

## ✨ Features

- 🖼️ **Uncompressed originals** — full resolution, not 1080p compressed
- 👁️ **Preview + download** — single save, batch download, large preview
- 📏 **Clear metadata** — each image shows resolution and file size
- 📷 **EXIF viewer** — collapsible, shows camera, ISO, aperture, focal length, etc.
- 🖼️ **Gallery** — aggregates all images with a fullscreen viewer (zoom / pan / switch)
- 🕘 **History** — auto-saves queries, reopen anytime
- ⚡ **Fast parsing** — concurrent probing + real-time progress bar (~1.5s)
- 📱 **Responsive** — desktop / mobile, Apple design style

---

## 🚀 Three Ways to Use

| Version | Best for | Highlights |
|:---:|:---:|:---|
| 🐳 **Docker** | NAS / router / server | x86 & ARM, accessible on LAN |
| 💻 **EXE** | Windows, no install | Single-file, double-click to run |
| 🌐 **Web** | PC with Node.js | Double-click script to launch |

> All three share the same parsing logic; history is stored independently per instance.

---

## 🐳 Option 1: Docker

Best for NAS, OpenWrt routers, or servers. Supports **x86 (amd64)** and **ARM (arm64)**.

```bash
# Build (auto-detects host architecture)
docker build -t xhs-origin-image .

# Run
docker run -d \
  --name xhs-tool \
  --restart unless-stopped \
  -p 7777:7777 \
  -v $(pwd)/data:/app/data \
  xhs-origin-image
```

Or with docker-compose:

```bash
docker compose up -d
```

### Build for a specific architecture

```bash
# x86 / amd64
docker build --platform linux/amd64 -t xhs-origin-image:amd64 .

# ARM / arm64
docker build --platform linux/arm64 -t xhs-origin-image:arm64 .
```

### Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `7777` | Server port |
| `HOST` | `0.0.0.0` | Listen address |
| `DATA_DIR` | `/app/data` | History persistence directory |

> Full deployment guide (incl. OpenWrt notes): [DOCKER.md](DOCKER.md)

---

## 💻 Option 2: EXE (Windows)

No installation, single file with embedded web page.

1. Download `xhs-tool-v1.2.0.exe`
2. Double-click to run
3. Visit `http://127.0.0.1:7777`

> Windows may prompt a firewall dialog on first run — allow it.

---

## 🌐 Option 3: Web (Node.js)

For PCs with [Node.js](https://nodejs.org/) (v18+) installed.

1. Double-click `启动.bat`
2. It auto-starts the server and opens the browser

Or manually:

```bash
node server.js
# → http://127.0.0.1:7777
```

---

## 🎯 Usage

1. Open the tool page
2. Paste a share link (short link / long link / full share text all work)
3. Click "Parse"
4. Images appear in a grid:
   - 🖱️ Click image → large preview
   - 💾 "Save" → download single original
   - 📦 "Download all" → batch download
   - 📷 "View EXIF" → image metadata
5. 🕘 History tab → view / reopen / delete
6. 🖼️ Gallery tab → all images with fullscreen zoom viewer

---

## 🔬 How It Works

Two key paths for fetching originals:

**1. Data source**
Note data is embedded in the mobile page HTML (`window.__INITIAL_STATE__`). It requires a mobile User-Agent and no gzip header (desktop UA / gzip returns an empty shell page).

**2. Original-image channel**
The web page only serves `!h5_1080jpg` compressed images. Real originals come from a dedicated CDN:

```
https://ci.xiaohongshu.com/{fileId}?imageView2/2/w/0/format/png
```

- `w/0` → no scaling (original size)
- `format/png` → lossless output (bare link defaults to HEIC)

**3. Anti-hotlinking**
Original URLs are blocked when loaded directly in a browser, so a local proxy is required.

---

## 📁 Project Structure

```
.
├── server.js          # Server (parse + proxy + EXIF + gallery + history)
├── index.html         # Frontend
├── Dockerfile         # Docker image (x86 + ARM)
├── docker-compose.yml # Docker compose
├── DOCKER.md          # Docker deployment guide
├── README.md          # This file (中文见 README.zh-CN.md)
├── CHANGELOG.md       # Changelog (version history)
├── LICENSE            # MIT License
├── 启动.bat           # Windows launcher
└── package.json       # Project config
```

---

## 🛠️ Build EXE

```bash
npm install -g pkg
pkg server.js --targets node18-win-x64 --output xhs-tool-v1.2.0.exe
```

> Generate `inline-html.js` before packaging:
> ```bash
> node -e "const fs=require('fs');const html=fs.readFileSync('index.html','utf8');fs.writeFileSync('inline-html.js','module.exports='+JSON.stringify(html)+';\n')"
> ```

---

## ❓ FAQ

<details>
<summary><b>Parse fails with "no note data"?</b></summary>

The `xsec_token` in the link may have expired. Re-copy the link from the App.
</details>

<details>
<summary><b>Image shows "EXIF not supported"?</b></summary>

Xiaohongshu originals are PNG format and contain no EXIF (stripped during transcoding). Only JPEG has full EXIF.
</details>

<details>
<summary><b>Can I use it on my phone?</b></summary>

Yes. Deploy the Docker version and visit `http://<device-IP>:7777` on the same WiFi.
</details>

<details>
<summary><b>Video notes / live photos?</b></summary>

- Image notes: ✅ fully supported
- Video notes: cover image only
- Live photos: static frame only (marked with "实况" badge)
</details>

---

## 📋 Changelog

See [CHANGELOG.md](CHANGELOG.md) (v1.0.0 → v1.2.0).

---

## 📄 License

[MIT](LICENSE) © 2026
