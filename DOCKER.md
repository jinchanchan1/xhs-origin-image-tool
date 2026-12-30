# Docker 部署说明

本工具是纯 Node.js 服务（零 npm 依赖），Docker 镜像基于 `node:20-alpine`（多架构），体积约 50MB。

支持两种 CPU 架构：

| 架构 | 适用设备 | 镜像平台 |
|------|---------|---------|
| **x86 / amd64** | 普通电脑、NAS（群晖/威联通 x86）、云服务器 | `linux/amd64` |
| **ARM / arm64** | ARM 路由器（OpenWrt）、树莓派、ARM NAS | `linux/arm64` |

> `node:20-alpine` 本身是多架构镜像，**同一个 Dockerfile 同时支持 x86 和 ARM**，区别只在构建时指定平台。

---

## 方式一：在目标设备上直接构建（推荐，最简单）

把项目文件（`server.js`、`index.html`、`Dockerfile`）传到目标设备，然后：

```bash
cd /path/to/xhs-origin-image-tool
docker build -t xhs-origin-image .
docker run -d \
  --name xhs-tool \
  --restart unless-stopped \
  -p 7777:7777 \
  -v $(pwd)/data:/app/data \
  xhs-origin-image
```

Docker 会自动根据当前设备架构拉取对应的 `node:20-alpine` 基础镜像，无需手动指定。

---

## 方式二：在电脑上交叉构建（用于设备构建太慢的情况）

### 构建 x86 (amd64) 镜像

```bash
docker build --platform linux/amd64 -t xhs-origin-image:amd64 .
# 导出（如要传到其他机器）
docker save xhs-origin-image:amd64 | gzip > xhs-amd64.tar.gz
```

### 构建 ARM (arm64) 镜像

```bash
docker build --platform linux/arm64 -t xhs-origin-image:arm64 .
# 导出
docker save xhs-origin-image:arm64 | gzip > xhs-arm64.tar.gz
```

### 在目标设备导入

```bash
docker load < xhs-amd64.tar.gz   # 或 xhs-arm64.tar.gz
docker run -d --name xhs-tool --restart unless-stopped \
  -p 7777:7777 -v /mnt/你的盘/xhs-data:/app/data \
  xhs-origin-image:amd64
```

---

## 方式三：buildx 一次构建多架构（发布用）

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t xhs-origin-image:multi \
  --push .
```

> 需要 buildx + 推送到镜像仓库（Docker Hub 等）。

---

## 访问地址

容器启动后，局域网内任何设备访问：

```
http://<设备IP>:7777
```

---

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `7777` | 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `/app/data` | 历史记录持久化目录 |

---

## 历史记录持久化

- 容器内 `history.json` 存在 `/app/data/`
- 通过 `-v` 挂载到宿主机目录，容器重启/重建后历史记录仍在

---

## 架构确认

不确定设备架构时，先执行：

```bash
uname -m
# aarch64 / armv8  → ARM，用 arm64
# x86_64           → x86，用 amd64
# mipsel / mips    → 注意：node:20-alpine 无 mips 版本，需换方案
```

---

## OpenWrt 路由器专属注意事项

1. **存储放外接盘**：路由器 flash 很小，Docker 数据目录和历史记录建议放外接 U 盘/硬盘，勿放 rootfs。
2. **内存**：本服务很轻（约 30-50MB 常驻），但解析超大图时会临时占用更多内存，可限制 `--memory 256m`。
3. **出网**：设备需能访问小红书 CDN，否则解析失败。

---

## 更新

改了代码后重新构建镜像并重启容器：

```bash
docker build -t xhs-origin-image .
docker stop xhs-tool && docker rm xhs-tool
docker run -d --name xhs-tool --restart unless-stopped -p 7777:7777 -v $(pwd)/data:/app/data xhs-origin-image
```
