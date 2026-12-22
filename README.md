# 小红书笔记原图解析工具

提取小红书笔记中的**未压缩原图**，支持预览、一键下载、分辨率/文件大小标注、EXIF 查看与历史记录。

小红书 App 内"长按保存"只能拿到 1080px 宽的压缩图（约 200KB），本工具走独立原图通道，获取**原分辨率无损图**（常见 2560px+，体积 3~15MB）。

> ⚠️ 仅供个人保存自己有权使用的图片，请遵守平台规范与版权规定，勿用于批量抓取。

---

## 功能特性

- ✅ 提取未压缩原图（原分辨率，非 1080 压缩图）
- ✅ 图片预览 / 单张下载 / 打包下载
- ✅ 每张图标注**分辨率**和**文件大小**，一眼判断是否原图
- ✅ 可折叠 **EXIF** 查看（相机、ISO、光圈、焦距、拍摄时间等）
- ✅ 历史查询记录，随时调取重新打开
- ✅ 移动端 / 桌面端自适应（Apple 设计风格）

---

## 三种使用方式

| 版本 | 适用场景 | 说明 |
|------|---------|------|
| **Docker 版** | NAS / OpenWrt 路由器 / 服务器 | 部署后局域网内任意设备可用，推荐长期使用 |
| **EXE 版** | Windows 电脑，免安装 | 单文件双击即用，无需 Node.js |
| **网页版（脚本启动）** | 有 Node.js 的电脑 | 双击 `启动.bat` 自动起服务 + 打开浏览器 |

三种方式解析逻辑完全一致，历史记录各自独立存储。

---

## 方式一：Docker 版（推荐，部署到 NAS/路由器）

### 构建与运行

```bash
# 构建镜像（ARM 设备请确保使用 arm64 架构）
docker build -t xhs-origin-image .

# 运行容器
docker run -d \
  --name xhs-tool \
  --restart unless-stopped \
  -p 7777:7777 \
  -v $(pwd)/data:/app/data \
  xhs-origin-image
```

或使用 docker-compose：

```bash
docker compose up -d
```

### 访问

```
http://<设备局域网IP>:7777
```

### 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `7777` | 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `/app/data` | 历史记录持久化目录 |

### OpenWrt 路由器注意事项

1. **架构确认**：`uname -m` 输出 `aarch64`/`armv8` 用 arm64 镜像；`mipsel`/`mips` 需换方案（Node 官方镜像无 mips 版）。
2. **存储放外接盘**：Docker 数据目录和历史记录建议放外接 U 盘/硬盘，勿放 rootfs。
3. **出网**：设备需能访问小红书 CDN，否则解析失败。

详细说明见 [DOCKER.md](DOCKER.md)。

---

## 方式二：EXE 版（Windows，免安装）

1. 下载 `xhs-tool.exe`（单文件，已内嵌网页，无需 Node.js）
2. 双击运行
3. 浏览器访问 `http://127.0.0.1:7777`

> 首次运行 Windows 可能弹防火墙提示，允许访问即可（局域网共享需要）。

---

## 方式三：网页版（脚本启动）

适用于已安装 Node.js 的电脑：

1. 确保已安装 [Node.js](https://nodejs.org/)（v18+）
2. 双击 `启动.bat`
3. 自动启动服务并打开浏览器

或手动启动：

```bash
node server.js
# 访问 http://127.0.0.1:7777
```

---

## 使用方法（三种方式相同）

1. 打开工具页面
2. 粘贴小红书分享链接（短链 `xhslink.com/...` 或长链均可，整段分享文字也能自动识别）
3. 点击「解析」
4. 图片网格展示，可：
   - 点击图片预览大图
   - 右下角「保存」下载单张原图
   - 顶部「下载全部」批量下载
   - 「查看 EXIF」查看图片元数据
5. 历史记录页可查看、重新打开、删除之前的查询

---

## 技术原理

小红书的原图获取有两条关键路径：

1. **数据来源**：笔记数据内嵌在移动端页面 HTML 中（`window.__INITIAL_STATE__`），需用移动端 User-Agent 且不带 gzip 请求头才能拿到（桌面 UA / gzip 会返回空骨架页）。

2. **原图通道**：网页端只给 `!h5_1080jpg` 压缩图（1080px），真正的原图走独立 CDN：
   ```
   https://ci.xiaohongshu.com/{fileId}?imageView2/2/w/0/format/png
   ```
   - `w/0` = 不缩放（原尺寸）
   - `format/png` = 无损转出（裸链默认 HEIC）

3. **防盗链**：原图 URL 在浏览器直接加载会被拦，需通过本地服务代理请求。

---

## 项目结构

```
.
├── server.js          # 服务端（解析 + 代理 + EXIF + 历史记录）
├── index.html         # 前端页面
├── Dockerfile         # Docker 镜像定义
├── docker-compose.yml # Docker 编排
├── DOCKER.md          # Docker 部署详细说明
├── 启动.bat           # Windows 双击启动脚本
└── package.json       # Node 项目配置（含 pkg 打包配置）
```

---

## 构建 EXE

```bash
npm install -g pkg
pkg server.js --targets node18-win-x64 --output xhs-tool.exe
```

> 打包前需先生成 `inline-html.js`（`index.html` 的内嵌版本）：
> ```bash
> node -e "const fs=require('fs');const html=fs.readFileSync('index.html','utf8');fs.writeFileSync('inline-html.js','module.exports='+JSON.stringify(html)+';\n')"
> ```

---

## 常见问题

**Q: 解析失败，提示"未解析到笔记数据"？**
链接里的 `xsec_token` 可能已过期，回 App 重新复制一次链接即可。

**Q: 图片显示"该格式不支持 EXIF"？**
小红书原图是 PNG 格式，不含 EXIF（平台转码时已剥离）。只有 JPEG 格式才有完整 EXIF。

**Q: 手机能访问吗？**
可以。Docker 版部署后，手机连同一 WiFi 访问 `http://<设备IP>:7777` 即可。

**Q: 支持视频笔记 / 动态图（LivePhoto）吗？**
- 图文笔记：✅ 完整支持
- 视频笔记：仅支持封面图，无水印视频流需另外处理
- 动态图：静态帧支持（标"实况"角标），动态视频部分暂不支持

---

## License

MIT
