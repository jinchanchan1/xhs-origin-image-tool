# 小红书原图解析工具 - Docker 镜像
# 构建：docker build -t xhs-origin-image .
# 运行：docker run -d -p 7777:7777 -v $(pwd)/data:/app/data --name xhs-tool xhs-origin-image

FROM node:20-alpine

# 工作目录
WORKDIR /app

# 复制源码（server.js + index.html）
COPY server.js index.html ./

# 历史记录持久化目录
RUN mkdir -p /app/data

# 暴露端口
EXPOSE 7777

# 环境变量默认值（可用 -e 覆盖）
ENV PORT=7777 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data

# 启动
CMD ["node", "server.js"]
