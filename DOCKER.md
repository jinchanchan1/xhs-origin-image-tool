# Docker 部署说明（OpenWrt / ARM 路由器）

## 架构说明

本工具是纯 Node.js 服务（零 npm 依赖），Docker 镜像基于 `node:20-alpine`，体积约 50MB。

**关键：ARM 路由器必须用 arm64 架构构建镜像。** 有两种方式：

### 方式 A：在路由器上直接构建（推荐，最简单）

把整个项目目录（`server.js`、`index.html`、`Dockerfile`）传到路由器，然后：

```bash
cd /path/to/xhs-origin-image-tool
docker build -t xhs-origin-image .
docker run -d \
  --name xhs-tool \
  --restart unless-stopped \
  -p 7777:7777 \
  -v /mnt/你的外接盘/xhs-data:/app/data \
  xhs-origin-image
```

### 方式 B：在电脑上交叉构建，再传到路由器

如果路由器构建太慢（ARM CPU 编译吃力），在 x86 电脑上用 buildx 交叉构建：

```bash
# 电脑上（需先装 buildx）
docker buildx build --platform linux/arm64 -t xhs-origin-image:arm64 --load .
docker save xhs-origin-image:arm64 | gzip > xhs-arm64.tar.gz
# 把 tar.gz 传到路由器
# 路由器上：
docker load < xhs-arm64.tar.gz
docker run -d --name xhs-tool --restart unless-stopped -p 7777:7777 -v /mnt/你的盘/xhs-data:/app/data xhs-origin-image:arm64
```

## 访问地址

容器启动后，局域网内任何设备访问：

```
http://<路由器IP>:7777
```

## OpenWrt 专属注意事项（重要）

1. **存储必须放外接盘**：路由器 flash 很小，Docker 数据目录（`-v` 挂载的 history.json）和镜像存储都建议放外接 U 盘/硬盘，不要放 rootfs。Docker 的 data-root 也建议配置到外接盘。

2. **内存**：路由器内存 256MB~1GB，本服务很轻（约 30-50MB 常驻），但解析超大图（10MB+ 原图）时会临时占用更多内存。若内存紧张，可限制：
   ```bash
   docker run -d ... --memory 256m xhs-origin-image
   ```

3. **出网**：路由器必须能访问外网（小红书 CDN），否则解析失败。

4. **架构确认**：先确认你的 CPU 架构：
   ```bash
   uname -m
   # aarch64 / armv8  → 用 arm64 镜像
   # mipsel / mips    → node:20-alpine 无 mips 版本，需改用 node 其他 tag 或换方案
   # x86_64           → 用 amd64 镜像
   ```

## 历史记录持久化

- 容器内 `history.json` 存在 `/app/data/`
- 通过 `-v` 挂载到宿主机外接盘目录，容器重启/重建后历史记录仍在

## 更新

改了代码后重新构建镜像并重启容器即可：
```bash
docker build -t xhs-origin-image .
docker restart xhs-tool
```
