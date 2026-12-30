<div align="center">

<img src="docs/social-preview.png" alt="小红书原图解析" width="100%" />

# 📕 小红书原图解析

**提取未压缩原图，告别 1080 压缩失真**

[English](README.md) | 简体中文

</div>

小红书 App 内「长按保存」只能拿到 1080px 的压缩图，本工具走独立原图通道，获取**原分辨率无损图**。

<br>

[![Node](https://img.shields.io/badge/Node.js-18+-339933?style=flat-square&logo=node.js&logoColor=white)](#)
[![Docker](https://img.shields.io/badge/Docker-x86%20%7C%20ARM-2496ED?style=flat-square&logo=docker&logoColor=white)](#)
[![Version](https://img.shields.io/badge/Version-v1.2.0-0071ec?style=flat-square)](#)
[![License](https://img.shields.io/badge/License-MIT-0071ec?style=flat-square)](#)

</div>

<br>

> ⚠️ **免责声明**：本项目仅供个人学习与技术研究，用于保存自己有权使用的图片。请遵守平台服务条款与著作权法，禁止用于批量抓取、商业用途或二次传播他人作品。使用者自行承担全部法律责任。

---

## 📖 项目介绍

**这是什么？** 一个自托管的网页工具，用于提取小红书（RedNote）笔记中的**真实原图**——以完整分辨率获取，绕过官方客户端静默施加的压缩。

**为什么做它？** 小红书官方的「长按保存」无论原图多大，下载的都是 1080px 的降采样版本（约 200KB）。对于需要真正原图的人来说——存档、打印、设计参考、或单纯保留细节——压缩版丢失了大量信息。本工具直接从小红书 CDN 拉取原始文件（常见 2560px+，单张 3~15MB）。

**有何不同？** 大多数「笔记下载器」是在线服务，需要把链接贴到别人的服务器，既担心隐私又经常失效。本工具：
- 🔒 **自托管** — 完全跑在你自己的电脑 / NAS / 路由器上，链接和图片不经过任何第三方服务器
- 🆓 **免费开源** — 无需账号、无需付费、无限制
- ⚡ **极速解析** — 约 1.5 秒解析完成，带实时进度条
- 🖥️ **跨平台** — Docker（x86 + ARM）、Windows EXE、或原生 Node.js

**它不是什么**：不下载视频（仅封面图）、不提取实况照片的动态视频、也不用于批量抓取。

**技术栈**：纯 Node.js（零 npm 依赖）+ 原生 HTML/CSS/JS。无框架、无数据库——历史记录持久化为本地 JSON 文件。

---

## ✨ 功能特性

- 🖼️ **未压缩原图** — 原分辨率提取，非 1080 压缩图
- 👁️ **预览 + 下载** — 单张保存、打包下载、大图预览
- 📏 **清晰标注** — 每张图标注分辨率与文件大小，一眼判断是否原图
- 📷 **EXIF 查看** — 可折叠查看相机、ISO、光圈、焦距等元数据
- 🖼️ **相册浏览** — 汇总所有图片，全屏查看器支持放大缩小、拖动、切换
- 🕘 **历史记录** — 自动保存查询，随时调取重新打开
- ⚡ **秒级解析** — 并发探测 + 实时进度条，解析快至 1.5 秒
- 📱 **多端自适应** — 桌面 / 移动端均可用，Apple 设计风格

---

## 🚀 三种使用方式

| 版本 | 适用场景 | 亮点 |
|:---:|:---:|:---|
| 🐳 **Docker** | NAS / 路由器 / 服务器 | 支持 x86 和 ARM，局域网任意设备可用 |
| 💻 **EXE** | Windows 免安装 | 单文件双击即用，无需 Node |
| 🌐 **网页版** | 有 Node 的电脑 | 双击脚本自动启动 |

> 三种方式解析逻辑完全一致，历史记录各自独立存储。

---

## 🐳 方式一：Docker 版

适合部署到 NAS、OpenWrt 路由器或服务器，**长期使用推荐**。支持 **x86 (amd64)** 和 **ARM (arm64)** 两种架构。

```bash
# 构建镜像（自动适配当前设备架构）
docker build -t xhs-origin-image .

# 运行容器
docker run -d \
  --name xhs-tool \
  --restart unless-stopped \
  -p 7777:7777 \
  -v $(pwd)/data:/app/data \
  xhs-origin-image
```

或一键编排：

```bash
docker compose up -d
```

### 指定架构构建

```bash
# x86 / amd64
docker build --platform linux/amd64 -t xhs-origin-image:amd64 .

# ARM / arm64
docker build --platform linux/arm64 -t xhs-origin-image:arm64 .
```

### 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `7777` | 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `/app/data` | 历史记录持久化目录 |

> 完整部署说明（含 OpenWrt 注意事项）见 [DOCKER.md](DOCKER.md)

---

## 💻 方式二：EXE 版

Windows 免安装，单文件已内嵌网页。

1. 下载 `xhs-tool-v1.2.0.exe`（文件名带版本号）
2. 双击运行
3. 浏览器访问 `http://127.0.0.1:7777`

> 首次运行可能弹防火墙提示，允许即可。

---

## 🌐 方式三：网页版

适用于已装 [Node.js](https://nodejs.org/)（v18+）的电脑。

1. 双击 `启动.bat`
2. 自动启动服务并打开浏览器

或手动：

```bash
node server.js
# → http://127.0.0.1:7777
```

---

## 🎯 使用方法

1. 打开工具页面
2. 粘贴分享链接（短链 / 长链 / 整段分享文字均可）
3. 点击「解析」
4. 图片网格展示：
   - 🖱️ 点击图片 → 大图预览
   - 💾 右下角「保存」→ 单张原图
   - 📦 顶部「下载全部」→ 批量下载
   - 📷 「查看 EXIF」→ 图片元数据
5. 🕘 历史记录页 → 查看 / 重新打开 / 删除
6. 🖼️ 相册页 → 汇总所有图片，全屏查看器放大缩小看细节

---

## 🔬 技术原理

小红书的原图获取有两条关键路径：

**1. 数据来源**
笔记数据内嵌在移动端页面 HTML 中（`window.__INITIAL_STATE__`），需用移动端 User-Agent 且不带 gzip 请求头（桌面 UA / gzip 返回空骨架页）。

**2. 原图通道**
网页端只给 `!h5_1080jpg` 压缩图，真正的原图走独立 CDN：

```
https://ci.xiaohongshu.com/{fileId}?imageView2/2/w/0/format/png
```

- `w/0` → 不缩放（原尺寸）
- `format/png` → 无损转出（裸链默认 HEIC）

**3. 防盗链**
原图 URL 浏览器直接加载会被拦，需本地服务代理。

---

## 📁 项目结构

```
.
├── server.js          # 服务端（解析 + 代理 + EXIF + 相册 + 历史）
├── index.html         # 前端页面
├── Dockerfile         # Docker 镜像（x86 + ARM）
├── docker-compose.yml # Docker 编排
├── DOCKER.md          # Docker 部署说明
├── README.md          # 项目说明
├── CHANGELOG.md       # 更新日志（版本历史）
├── LICENSE            # MIT 许可证
├── 启动.bat           # Windows 双击启动
└── package.json       # 项目配置
```

---

## 🛠️ 构建 EXE

```bash
npm install -g pkg
pkg server.js --targets node18-win-x64 --output xhs-tool-v1.2.0.exe
```

> 打包前生成 `inline-html.js`：
> ```bash
> node -e "const fs=require('fs');const html=fs.readFileSync('index.html','utf8');fs.writeFileSync('inline-html.js','module.exports='+JSON.stringify(html)+';\n')"
> ```

---

## ❓ 常见问题

<details>
<summary><b>解析失败，提示「未解析到笔记数据」？</b></summary>

链接里的 `xsec_token` 可能已过期，回 App 重新复制一次链接即可。
</details>

<details>
<summary><b>图片显示「该格式不支持 EXIF」？</b></summary>

小红书原图是 PNG 格式，不含 EXIF（平台转码时已剥离）。仅 JPEG 有完整 EXIF。
</details>

<details>
<summary><b>手机能访问吗？</b></summary>

可以。Docker 版部署后，手机连同一 WiFi 访问 `http://<设备IP>:7777`。
</details>

<details>
<summary><b>支持视频笔记 / 动态图吗？</b></summary>

- 图文笔记：✅ 完整支持
- 视频笔记：仅封面图
- 动态图：静态帧支持（标「实况」角标）
</details>

---

## 📋 更新日志

版本历史详见 [CHANGELOG.md](CHANGELOG.md)（v1.0.0 → v1.2.0）。

---

## 📄 License

[MIT](LICENSE) © 2026
