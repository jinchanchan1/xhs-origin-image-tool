/**
 * 小红书笔记原图解析工具 - 本地代理服务
 *
 * 正确方案（实测验证 2026-12-22）：
 *  1. 短链跟随 302 跳转，拿到真实笔记链接（含 note_id 和 xsec_token）
 *  2. 用【移动端 UA】请求笔记页 HTML，数据内嵌在 window.__INITIAL_STATE__ 中
 *     （键：__INITIAL_STATE__.note.noteDetailMap[noteId].note）
 *  3. 原图 URL 走独立 CDN 通道：
 *     https://ci.xiaohongshu.com/{fileId}?imageView2/2/w/0/format/png
 *     - fileId 来自 imageList[].fileId
 *     - w/0 = 不缩放（原尺寸）；format/png = 无损转出（裸链默认 HEIC）
 *  4. 网页端只给 !h5_1080jpg（1080px 压缩图，约 200KB）；原图通道约 3MB+
 *
 * 运行： node server.js   访问： http://127.0.0.1:8787
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const https = require("https");
const zlib = require("zlib");

// 内嵌的首页 HTML（由 build-inline.js 生成 inline-html.js；EXE 打包时用它）
let INLINE_HTML = "";
try {
  INLINE_HTML = require("./inline-html.js");
} catch (e) {
  INLINE_HTML = "";
}

function getIndexHtml() {
  if (INLINE_HTML) return INLINE_HTML;
  // 回退：读磁盘 index.html
  try {
    return fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  } catch (e) {
    return "index.html 缺失";
  }
}

const PORT = process.env.PORT || 7777;
// 监听所有网卡：本机 127.0.0.1、局域网 IP、Docker 容器内均可访问
const HOST = process.env.HOST || "0.0.0.0";
const VERSION = "1.2.0";
const STATIC_DIR = __dirname;
// 历史记录目录：
//  - Docker 环境用 DATA_DIR 挂载持久化
//  - pkg 打包的 EXE：__dirname 是只读虚拟目录，改用 EXE 所在目录
//  - 普通源码运行：默认放源码目录
function resolveDataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (process.pkg) return path.dirname(process.execPath);
  return STATIC_DIR;
}
const DATA_DIR = resolveDataDir();
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

// ---- 历史记录存储（本地 JSON 文件）----
function loadHistory() {
  try {
    const raw = fs.readFileSync(HISTORY_FILE, "utf8");
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function saveHistory(arr) {
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(arr, null, 2), "utf8");
    return true;
  } catch (e) {
    return false;
  }
}

function addHistoryRecord(record) {
  const arr = loadHistory();
  // 去重：同 noteId 只保留最新一条，移到最前
  const filtered = arr.filter((r) => r.noteId !== record.noteId);
  filtered.unshift(record);
  // 最多保留 100 条
  const trimmed = filtered.slice(0, 100);
  saveHistory(trimmed);
  return trimmed;
}

// 移动端 UA 是关键：桌面 UA 拿到的 HTML 不含笔记数据
const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function mime(p) {
  const ext = path.extname(p).toLowerCase();
  const map = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
  };
  return map[ext] || "application/octet-stream";
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 2 * 1024 * 1024) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

// HTTP 请求（支持 gzip 解压、跟随重定向、自定义 UA）
function request(targetUrl, options = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(targetUrl);
    } catch (e) {
      return reject(new Error("非法 URL: " + targetUrl));
    }
    const isHttps = url.protocol === "https:";
    const mod = isHttps ? https : http;

    const headers = {
      "User-Agent": options.ua || MOBILE_UA,
      Accept: options.accept || "*/*",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      // 注意：小红书 H5 对带 gzip 头的请求返回空骨架页，必须用 identity
      "Accept-Encoding": options.acceptEncoding || "identity",
      Referer: options.referer || "https://www.xiaohongshu.com/",
      ...(options.headers || {}),
    };

    const doReq = (currentUrl) => {
      const u = new URL(currentUrl);
      const req = mod.request(
        {
          hostname: u.hostname,
          port: u.port || (isHttps ? 443 : 80),
          path: u.pathname + u.search,
          method: options.method || "GET",
          headers: {
            ...headers,
            Host: u.host,
          },
        },
        (res) => {
          // 跟随重定向（短链展开）
          if (
            [301, 302, 303, 307, 308].includes(res.statusCode) &&
            res.headers.location &&
            options.followRedirect !== false
          ) {
            res.resume();
            const next = new URL(res.headers.location, currentUrl).toString();
            if (options.maxRedirects && options._redirectCount >= options.maxRedirects) {
              return reject(new Error("重定向次数过多"));
            }
            options._redirectCount = (options._redirectCount || 0) + 1;
            return doReq(next);
          }

          // 只取响应头模式：拿到 header 就中断，不下载 body（用于探测文件大小）
          if (options.headOnly) {
            const headers = res.headers;
            res.destroy();
            return resolve({
              status: res.statusCode,
              headers,
              body: Buffer.alloc(0),
              finalUrl: currentUrl,
            });
          }

          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            let body = Buffer.concat(chunks);
            const enc = (res.headers["content-encoding"] || "").toLowerCase();
            if (enc.includes("gzip")) {
              try { body = zlib.gunzipSync(body); } catch (e) {}
            } else if (enc.includes("deflate")) {
              try { body = zlib.inflateSync(body); } catch (e) {}
            }
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body,
              finalUrl: currentUrl,
            });
          });
        }
      );
      req.on("error", reject);
      req.setTimeout(options.timeout || 25000, () => req.destroy(new Error("timeout")));
      req.end();
    };

    doReq(url.toString());
  });
}

// 探测图片文件大小（只取响应头，失败重试 1 次）
async function probeImageSize(originUrl, referer) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await request(originUrl, {
        ua: MOBILE_UA,
        accept: "image/*",
        referer: referer || "https://www.xiaohongshu.com/",
        timeout: 10000,
        headOnly: true,
      });
      const len = parseInt(r.headers["content-length"] || "0", 10);
      if (len > 0) return len;
      return 0;
    } catch (e) {
      if (attempt === 0) {
        // 首次失败，等 300ms 重试
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
  return 0;
}

// 解析小红书笔记（核心逻辑），onProgress(stage, message, percent) 可选回调
async function parseXhsNote(input, onProgress) {
  const progress = onProgress || (() => {});

  // 从整段分享文本里提取 URL
  const m = input.match(/https?:\/\/[^\s"']+/);
  if (m) input = m[0];

  // 1. 若是短链，先展开
  let noteUrl = input;
  const isShort = /xhslink\.com|^(https?:\/\/)?(xhslink|r\.xhslink|www\.xhslink)/i.test(input);
  if (isShort) {
    progress("expand", "展开短链…", 15);
    try {
      const r = await request(input, { ua: MOBILE_UA, accept: "text/html" });
      noteUrl = r.finalUrl || input;
    } catch (e) {
      return { error: "短链展开失败：" + e.message, status: 502 };
    }
  }

  // 2. 提取 note_id 和 xsec_token
  const noteId = extractNoteId(noteUrl);
  const xsecToken = extractXsecToken(noteUrl);
  if (!noteId) {
    return { error: "无法识别笔记 ID", status: 400 };
  }

  // 3. 请求笔记页
  progress("fetch", "获取笔记数据…", 35);
  let pageUrl = noteUrl;
  if (!xsecToken) {
    pageUrl = `https://www.xiaohongshu.com/explore/${noteId}`;
  }

  let pageResult;
  try {
    pageResult = await request(pageUrl, {
      ua: MOBILE_UA,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    });
  } catch (e) {
    return { error: "获取笔记页失败：" + e.message, status: 502 };
  }

  if (pageResult.status !== 200) {
    return { error: `笔记页返回 ${pageResult.status}（可能需要有效的 xsec_token）`, status: pageResult.status };
  }

  const html = pageResult.body.toString("utf8");

  // 4. 解析出笔记数据
  progress("parse", "解析图片列表…", 60);
  const parsed2 = parseNoteData(html, noteId);
  if (!parsed2) {
    return {
      error: "未解析到笔记数据。可能原因：xsec_token 缺失/过期，或该笔记需登录。请从 App 重新复制链接（含完整 token）后重试。",
      status: 200,
    };
  }

  // 4.5 探测每张原图文件大小
  progress("size", `检测 ${parsed2.images.length} 张图片大小…`, 80);
  await Promise.all(
    parsed2.images.map(async (img) => {
      img.bytes = await probeImageSize(img.originUrl, "https://www.xiaohongshu.com/");
    })
  );

  // 5. 保存历史记录（存全部图片的 URL，供相册汇总）
  addHistoryRecord({
    noteId,
    title: parsed2.title,
    imageCount: parsed2.images.length,
    firstThumb: parsed2.images[0] ? parsed2.images[0].thumb : "",
    firstOriginUrl: parsed2.images[0] ? parsed2.images[0].originUrl : "",
    images: parsed2.images.map((img) => ({
      originUrl: img.originUrl,
      thumb: img.thumb || img.originUrl,
      width: img.width || 0,
      height: img.height || 0,
      bytes: img.bytes || 0,
    })),
    sourceUrl: noteUrl,
    createdAt: Date.now(),
  });

  progress("done", "解析完成", 100);
  return { data: parsed2 };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    // ---- 版本信息 ----
    if (pathname === "/api/version") {
      return json(res, 200, { ok: true, data: { version: VERSION } });
    }

    // ---- 解析笔记：输入短链或长链 ----
    if (pathname === "/api/parse") {
      const body = await readBody(req);
      let parsed = {};
      try { parsed = JSON.parse(body); } catch (e) {}

      let input = String(parsed.url || "").trim();
      if (!input) return json(res, 400, { ok: false, error: "缺少链接" });

      const result = await parseXhsNote(input);
      if (result.error) {
        return json(res, result.status || 200, { ok: false, error: result.error });
      }
      return json(res, 200, { ok: true, data: result.data });
    }

    // ---- 解析笔记（SSE 流式，实时推送进度）----
    if (pathname === "/api/parse-stream") {
      const body = await readBody(req);
      let parsed = {};
      try { parsed = JSON.parse(body); } catch (e) {}

      let input = String(parsed.url || "").trim();
      if (!input) return json(res, 400, { ok: false, error: "缺少链接" });

      // 设置 SSE 响应头
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      const send = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      send("progress", { stage: "start", message: "开始解析", percent: 5 });

      try {
        const result = await parseXhsNote(input, (stage, message, percent) => {
          send("progress", { stage, message, percent });
        });

        if (result.error) {
          send("error", { message: result.error });
        } else {
          send("done", { data: result.data });
        }
      } catch (e) {
        send("error", { message: String(e && e.message || e) });
      }
      res.end();
      return;
    }

    // ---- 解析抖音图文笔记 ----
    if (pathname === "/api/parse-douyin") {
      const body = await readBody(req);
      let parsed = {};
      try { parsed = JSON.parse(body); } catch (e) {}

      let input = String(parsed.url || "").trim();
      if (!input) return json(res, 400, { ok: false, error: "缺少链接" });

      const m = input.match(/https?:\/\/[^\s"']+/);
      if (m) input = m[0];

      // 1. 短链展开（v.douyin.com）
      let targetUrl = input;
      if (/v\.douyin\.com|iesdouyin\.com\/share/i.test(input)) {
        try {
          const r = await request(input, { ua: MOBILE_UA, accept: "text/html", timeout: 20000 });
          targetUrl = r.finalUrl || input;
        } catch (e) {
          return json(res, 502, { ok: false, error: "短链展开失败：" + e.message });
        }
      }

      // 2. 请求分享页，拿内嵌数据
      let pageResult;
      try {
        pageResult = await request(targetUrl, {
          ua: MOBILE_UA,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          timeout: 25000,
        });
      } catch (e) {
        return json(res, 502, { ok: false, error: "获取页面失败：" + e.message });
      }
      if (pageResult.status !== 200) {
        return json(res, pageResult.status, { ok: false, error: `页面返回 ${pageResult.status}` });
      }

      const html = pageResult.body.toString("utf8");
      const douyinData = parseDouyinData(html);
      if (!douyinData) {
        return json(res, 200, { ok: false, error: "未解析到抖音作品数据，链接可能已失效" });
      }

      // 探测每张原图大小：并发 + 只取响应头
      await Promise.all(
        douyinData.images.map(async (img) => {
          try {
            const r = await request(img.originUrl, {
              ua: MOBILE_UA,
              accept: "image/*",
              referer: "https://www.douyin.com/",
              timeout: 10000,
              headOnly: true,
            });
            const len = parseInt(r.headers["content-length"] || "0", 10);
            img.bytes = len > 0 ? len : 0;
          } catch (e) {
            img.bytes = 0;
          }
        })
      );

      return json(res, 200, { ok: true, data: douyinData });
    }

    // ---- 历史记录接口 ----
    if (pathname === "/api/history") {
      if (req.method === "GET") {
        return json(res, 200, { ok: true, data: loadHistory() });
      }
      if (req.method === "DELETE") {
        // 删除单条或清空全部
        const noteId = url.searchParams.get("noteId");
        let arr = loadHistory();
        if (noteId) {
          arr = arr.filter((r) => r.noteId !== noteId);
          saveHistory(arr);
        } else {
          arr = [];
          saveHistory(arr);
        }
        return json(res, 200, { ok: true, data: arr });
      }
      return json(res, 405, { ok: false, error: "method not allowed" });
    }

    // ---- 相册接口：汇总所有历史笔记的图片 ----
    if (pathname === "/api/gallery") {
      const arr = loadHistory();
      const items = [];
      for (const rec of arr) {
        const images = rec.images || [];
        for (const img of images) {
          items.push({
            noteId: rec.noteId,
            title: rec.title || "未命名",
            originUrl: img.originUrl,
            thumb: img.thumb || img.originUrl,
            width: img.width || 0,
            height: img.height || 0,
            bytes: img.bytes || 0,
          });
        }
      }
      return json(res, 200, { ok: true, data: items });
    }

    // ---- 从历史记录恢复某条笔记（重新解析）----
    if (pathname === "/api/recall") {
      const noteId = url.searchParams.get("noteId");
      if (!noteId) return json(res, 400, { ok: false, error: "缺少 noteId" });
      const arr = loadHistory();
      const rec = arr.find((r) => r.noteId === noteId);
      if (!rec) return json(res, 404, { ok: false, error: "历史记录不存在" });

      // 重新解析
      try {
        const pageUrl = rec.sourceUrl || `https://www.xiaohongshu.com/explore/${noteId}`;
        const pageResult = await request(pageUrl, {
          ua: MOBILE_UA,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        });
        if (pageResult.status !== 200) {
          return json(res, pageResult.status, { ok: false, error: `笔记页返回 ${pageResult.status}` });
        }
        const html = pageResult.body.toString("utf8");
        const data = parseNoteData(html, noteId);
        if (!data) {
          return json(res, 200, { ok: false, error: "重新解析失败，链接 token 可能已过期" });
        }
        return json(res, 200, { ok: true, data });
      } catch (e) {
        return json(res, 502, { ok: false, error: "重新解析失败：" + e.message });
      }
    }

    // ---- 代理下载原图（二进制）----
    if (pathname === "/api/image") {
      const imgUrl = url.searchParams.get("url");
      if (!imgUrl) return json(res, 400, { ok: false, error: "缺少图片地址" });
      let r;
      try {
        r = await request(imgUrl, { ua: MOBILE_UA, accept: "image/*", referer: "https://www.xiaohongshu.com/" });
      } catch (e) {
        return json(res, 502, { ok: false, error: "图片下载失败：" + e.message });
      }
      if (r.status !== 200) {
        return json(res, r.status, { ok: false, error: `图片下载失败 ${r.status}` });
      }
      res.writeHead(200, {
        "Content-Type": r.headers["content-type"] || "image/png",
        "Content-Length": r.body.length,
        "Cache-Control": "public, max-age=3600",
      });
      return res.end(r.body);
    }

    // ---- 解析图片 EXIF 信息 ----
    if (pathname === "/api/exif") {
      const imgUrl = url.searchParams.get("url");
      if (!imgUrl) return json(res, 400, { ok: false, error: "缺少图片地址" });
      let r;
      try {
        r = await request(imgUrl, { ua: MOBILE_UA, accept: "image/*", referer: "https://www.xiaohongshu.com/" });
      } catch (e) {
        return json(res, 502, { ok: false, error: "图片下载失败：" + e.message });
      }
      if (r.status !== 200) {
        return json(res, r.status, { ok: false, error: `图片下载失败 ${r.status}` });
      }
      const exif = parseExif(r.body);
      return json(res, 200, { ok: true, data: exif });
    }

    // ---- 静态资源 ----
    // 首页：优先用内嵌的 HTML（EXE 打包场景），否则读磁盘文件
    if (pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(getIndexHtml());
    }

    let filePath = pathname;
    filePath = path.normalize(path.join(STATIC_DIR, filePath));
    if (!filePath.startsWith(STATIC_DIR)) return json(res, 403, { ok: false, error: "forbidden" });
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      return json(res, 404, { ok: false, error: "not found" });
    }
    res.writeHead(200, { "Content-Type": mime(filePath) });
    return res.end(fs.readFileSync(filePath));
  } catch (e) {
    return json(res, 500, { ok: false, error: String((e && e.message) || e) });
  }
});

function json(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function extractNoteId(input) {
  const s = String(input || "").trim();
  if (/^[0-9a-fA-F]{24}$/.test(s)) return s;
  const m = s.match(/\/(explore|discovery\/item|item)\/([0-9a-fA-F]{24})/);
  if (m) return m[2];
  const q = s.match(/[?&](note_id|source_note_id|id)=([0-9a-fA-F]{24})/);
  if (q) return q[2];
  return null;
}

function extractXsecToken(input) {
  const s = String(input || "");
  const m = s.match(/xsec_token=([^&\s]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * 从笔记页 HTML 中提取笔记数据。
 *
 * 实测结构（2026-12-22，H5 移动端页面）：
 *   <script>window.__INITIAL_STATE__={"global":{...},"noteData":{"routeQuery":{...},
 *     "data":{"noteData":{"title":"...","desc":"...","imageList":[...]}}}}</script>
 *
 * 注意：__INITIAL_STATE__ 内含非标准 JSON（如 launchSuccessCallback:undefined），
 * 无法整体 JSON.parse。因此这里精准提取 imageList 数组段 + title/desc 字段。
 */
function parseNoteData(html, noteId) {
  // 1. 用括号配平精确截取 imageList 数组
  const imageList = extractJsonArray(html, '"imageList"');

  const images = [];
  if (imageList && Array.isArray(imageList)) {
    for (const it of imageList) {
      let fileId = (it.fileId || "").replace(/\\u002F/g, "/").replace(/\\\//g, "/");
      const w = it.width || it.masterWidth || 0;
      const h = it.height || it.masterHeight || 0;
      const livePhoto = !!it.livePhoto;
      if (!fileId) continue;

      // 原图 URL：ci.xiaohongshu.com 独立通道，w/0 原尺寸，png 无损转出
      const originUrl = `https://ci.xiaohongshu.com/${fileId}?imageView2/2/w/0/format/png`;

      // 缩略图（网页端 1080 压缩图，用于预览）
      let thumb = "";
      const infoList = it.infoList || [];
      const last = infoList[infoList.length - 1];
      if (last && last.url) thumb = normalize(last.url);
      if (!thumb && it.url) thumb = normalize(it.url);

      images.push({ fileId, originUrl, thumb, width: w, height: h, livePhoto });
    }
  }

  // 2. 提取 title / desc / type
  const title = extractStringField(html, "title") || "未命名笔记";
  const desc = extractStringField(html, "desc") || "";
  // type：可能取到路由 type（normal/video），也可能是别的；兜底判断
  let type = extractStringField(html, "type") || "normal";
  if (type !== "normal" && type !== "video") type = "normal";

  // 3. 视频笔记（无 imageList 或图片为空）：取封面图
  if (images.length === 0) {
    // 视频封面通常在 video.image 或 cover 字段，其 fileId 在 "cover" 附近
    const coverFileId =
      extractStringField(html, "fileId") ||
      extractCoverFileId(html);
    if (coverFileId) {
      const fid = normalize(coverFileId);
      images.push({
        fileId: fid,
        originUrl: `https://ci.xiaohongshu.com/${fid}?imageView2/2/w/0/format/png`,
        thumb: "",
        width: 0,
        height: 0,
        livePhoto: false,
      });
    }
  }

  return { title, desc, type, noteId, images };
}

// 从 "cover":{"fileId":"..."} 结构中提取视频封面 fileId
function extractCoverFileId(html) {
  const idx = html.indexOf('"cover"');
  if (idx < 0) return null;
  const seg = html.slice(idx, idx + 300);
  const m = seg.match(/"fileId"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  return m ? m[1] : null;
}

function normalize(s) {
  return String(s || "").replace(/\\u002F/g, "/").replace(/\\\//g, "/");
}

// 从 HTML 里按 key 精确提取一个 JSON 数组（用括号配平，不受嵌套影响）
function extractJsonArray(html, key) {
  const idx = html.indexOf(key);
  if (idx < 0) return null;
  // 定位到 key 后面的冒号
  let p = html.indexOf(":", idx);
  if (p < 0) return null;
  // 跳过空白，找到 [
  p++;
  while (p < html.length && /\s/.test(html[p])) p++;
  if (html[p] !== "[") return null;

  // 括号配平（处理字符串内的转义）
  const start = p;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = p; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) { esc = false; }
      else if (c === "\\") { esc = true; }
      else if (c === '"') { inStr = false; }
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "[") depth++;
    else if (c === "]") { depth--; if (depth === 0) { return safeParse(html.slice(start, i + 1)); } }
  }
  return null;
}

function extractStringField(html, key) {
  const idx = html.indexOf('"' + key + '"');
  if (idx < 0) return null;
  let p = html.indexOf(":", idx);
  if (p < 0) return null;
  p++;
  while (p < html.length && /\s/.test(html[p])) p++;
  if (html[p] !== '"') return null;
  const start = p + 1;
  let out = "";
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (c === "\\") {
      const n = html[i + 1];
      if (n === "n") { out += "\n"; i++; }
      else if (n === "t") { out += "\t"; i++; }
      else if (n === "u") {
        out += String.fromCharCode(parseInt(html.substr(i + 1, 4), 16));
        i += 5;
      } else { out += n; i++; }
      continue;
    }
    if (c === '"') break;
    out += c;
  }
  return out;
}

function safeParse(s) {
  try { return JSON.parse(s); } catch (e) { return null; }
}

/**
 * 解析 JPEG 的 EXIF 元数据。
 * EXIF 位于 JPEG APP1 段（0xFFE1，标识符 "Exif\0\0"），内部是 TIFF 结构。
 */
function parseExif(buf) {
  const result = { format: "未知", hasExif: false, fields: [] };

  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50) result.format = "PNG";
  else if (buf[0] === 0xFF && buf[1] === 0xD8) result.format = "JPEG";
  else if (buf[0] === 0x52 && buf[1] === 0x49) result.format = "WEBP";
  else if (buf.length >= 12 && buf.slice(4, 8).toString() === "ftyp") result.format = "HEIC/MP4";

  if (result.format !== "JPEG") {
    return { ...result, note: "该格式不支持 EXIF（仅 JPEG 含完整 EXIF；PNG/WEBP 不含）" };
  }

  let offset = 2;
  let exifData = null;
  while (offset < buf.length - 4) {
    if (buf[offset] !== 0xFF) { offset++; continue; }
    const marker = buf[offset + 1];
    if (marker === 0xD8 || marker === 0xD9) { offset += 2; continue; }
    if (marker >= 0xD0 && marker <= 0xD7) { offset += 2; continue; }
    const segLen = buf.readUInt16BE(offset + 2);
    if (marker === 0xE1) {
      const id = buf.slice(offset + 4, offset + 10).toString("ascii");
      if (id === "Exif\0\0") {
        exifData = buf.slice(offset + 10, offset + 2 + segLen);
        break;
      }
    }
    offset += 2 + segLen;
  }

  if (!exifData) {
    return { ...result, hasExif: false, note: "未找到 EXIF 数据（图片可能已被平台压缩，元数据被剥离）" };
  }

  result.hasExif = true;
  try {
    parseTiff(exifData, result);
  } catch (e) {
    result.note = "EXIF 解析异常：" + e.message;
  }

  return result;
}

function parseTiff(data, result) {
  const little = data[0] === 0x49 && data[1] === 0x49;
  const big = data[0] === 0x4D && data[1] === 0x4D;
  if (!little && !big) return;

  const u16 = (o) => little ? data.readUInt16LE(o) : data.readUInt16BE(o);
  const u32 = (o) => little ? data.readUInt32LE(o) : data.readUInt32BE(o);

  const ifdOffset = u32(4);
  const ifd = ifdOffset;

  const tagMap = {
    0x010F: ["相机制造商", "string"],
    0x0110: ["相机型号", "string"],
    0x0112: ["方向", "short"],
    0x011A: ["X分辨率", "rational"],
    0x011B: ["Y分辨率", "rational"],
    0x0128: ["分辨率单位", "short"],
    0x0131: ["软件", "string"],
    0x0132: ["修改时间", "string"],
    0x013B: ["作者", "string"],
    0x8298: ["版权", "string"],
  };

  const exifTagMap = {
    0x829A: ["曝光时间", "rational"],
    0x829D: ["光圈F值", "rational"],
    0x8822: ["曝光程序", "short"],
    0x8827: ["ISO感光度", "short"],
    0x9003: ["拍摄时间", "string"],
    0x9004: ["数字化时间", "string"],
    0x9201: ["快门速度", "srational"],
    0x9202: ["光圈值", "rational"],
    0x9204: ["曝光补偿", "srational"],
    0x9207: ["测光模式", "short"],
    0x9209: ["闪光灯", "short"],
    0x920A: ["焦距", "rational"],
    0xA002: ["像素宽度", "long"],
    0xA003: ["像素高度", "long"],
    0xA405: ["35mm等效焦距", "short"],
    0xA434: ["镜头型号", "string"],
  };

  const parseEntries = (ifdOff, map) => {
    const n = u16(ifdOff);
    const out = [];
    for (let i = 0; i < n; i++) {
      const entryOffset = ifdOff + 2 + i * 12;
      const tag = u16(entryOffset);
      const type = u16(entryOffset + 2);
      const count = u32(entryOffset + 4);
      const meta = map[tag];
      if (!meta) continue;
      // 读值
      const typeSizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      const size = typeSizes[type] || 1;
      const total = size * count;
      let valueData;
      if (total <= 4) {
        valueData = data.slice(entryOffset + 8, entryOffset + 8 + total);
      } else {
        const realOffset = u32(entryOffset + 8);
        valueData = data.slice(realOffset, realOffset + total);
      }
      out.push({ tag, name: meta[0], value: formatValue(type, valueData, little) });
    }
    return out;
  };

  result.fields.push(...parseEntries(ifd, tagMap));

  // Exif 子 IFD
  let exifSubIfdOffset = null;
  let gpsIfdOffset = null;
  {
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const eo = ifd + 2 + i * 12;
      const tag = u16(eo);
      if (tag === 0x8769) exifSubIfdOffset = u32(eo + 8);
      if (tag === 0x8825) gpsIfdOffset = u32(eo + 8);
    }
  }

  if (exifSubIfdOffset) {
    result.fields.push(...parseEntries(exifSubIfdOffset, exifTagMap));
  }

  if (gpsIfdOffset) {
    const gps = parseGps(gpsIfdOffset, data, little);
    if (gps) result.gps = gps;
  }
}

function formatValue(type, valueData, little) {
  const u16 = (o) => little ? valueData.readUInt16LE(o) : valueData.readUInt16BE(o);
  const u32 = (o) => little ? valueData.readUInt32LE(o) : valueData.readUInt32BE(o);

  if (type === 2) return valueData.toString("utf8").replace(/\0+$/, "").trim();
  if (type === 1) return valueData.toString("hex");
  if (type === 3) return String(u16(0));
  if (type === 4) return String(u32(0));
  if (type === 5) {
    const num = u32(0), den = u32(4);
    return den === 0 ? "0" : (num / den).toFixed(4);
  }
  if (type === 10) {
    const num = little ? valueData.readInt32LE(0) : valueData.readInt32BE(0);
    const den = little ? valueData.readInt32LE(4) : valueData.readInt32BE(4);
    return den === 0 ? "0" : (num / den).toFixed(4);
  }
  if (type === 7) return valueData.toString("hex").slice(0, 32);
  return valueData.toString("hex");
}

function parseGps(ifdOffset, data, little) {
  const u16 = (o) => little ? data.readUInt16LE(o) : data.readUInt16BE(o);
  const u32 = (o) => little ? data.readUInt32LE(o) : data.readUInt32BE(o);
  const n = u16(ifdOffset);
  let lat = null, lon = null, latRef = "N", lonRef = "E";
  for (let i = 0; i < n; i++) {
    const eo = ifdOffset + 2 + i * 12;
    const tag = u16(eo);
    const type = u16(eo + 2);
    if (type === 5 && (tag === 2 || tag === 4)) {
      const off = u32(eo + 8);
      const deg = u32(off) / u32(off + 4);
      const min = u32(off + 8) / u32(off + 12);
      const sec = u32(off + 16) / u32(off + 20);
      const val = deg + min / 60 + sec / 3600;
      if (tag === 2) lat = val;
      if (tag === 4) lon = val;
    }
    if (type === 2 && (tag === 1 || tag === 3)) {
      const off = u32(eo + 8);
      const s = data.slice(off, off + 2).toString("ascii");
      if (tag === 1) latRef = s;
      if (tag === 3) lonRef = s;
    }
  }
  if (lat === null && lon === null) return null;
  return {
    latitude: (latRef === "S" ? -1 : 1) * (lat || 0),
    longitude: (lonRef === "W" ? -1 : 1) * (lon || 0),
  };
}


/**
 * 解析抖音图文笔记。
 * 数据内嵌在分享页 HTML 中，按优先级尝试多种全局变量：
 *   _ROUTER_DATA (新版) / __INITIAL_STATE__ / RENDER_DATA (旧版)
 * 定位带 aweme_id 的 aweme 字典，取 images[].url_list[0] 为无水印原图。
 */
function parseDouyinData(html) {
  let aweme = null;

  // 1. RENDER_DATA（旧版，URL 编码的 JSON 字符串）
  let m = html.match(/<script id="RENDER_DATA"[^>]*>([\s\S]*?)<\/script>/);
  if (m) {
    try {
      const decoded = decodeURIComponent(m[1].trim());
      const obj = JSON.parse(decoded);
      aweme = deepFindAweme(obj);
    } catch (e) {}
  }

  // 2. _ROUTER_DATA（新版）
  if (!aweme) {
    m = html.match(/self\.__pace_f\.push\(\[1,"[^"]*?"\s*:\s*"?(\{[\s\S]*?\})\s*"?,?\]\)/);
    if (!m) m = html.match(/_ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
    if (!m) m = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
    if (m) {
      try { aweme = deepFindAweme(JSON.parse(m[1])); } catch (e) {}
    }
  }

  // 3. __INITIAL_STATE__
  if (!aweme) {
    m = html.match(/__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
    if (m) {
      try { aweme = deepFindAweme(JSON.parse(m[1])); } catch (e) {}
    }
  }

  if (!aweme) return null;

  // 提取图片（图文作品 images[]）
  const images = [];
  const imgArr = aweme.images || [];
  for (const it of imgArr) {
    const urlList = it.url_list || [];
    // url_list[0] 是无水印原图
    const originUrl = urlList[0] || "";
    if (!originUrl) continue;
    // 尺寸：API 字段可能低报，以实际下载为准；这里优先取 url_list 里的宽高字段
    images.push({
      originUrl,
      thumb: originUrl,
      width: it.width || aweme.width || 0,
      height: it.height || aweme.height || 0,
      livePhoto: false,
    });
  }

  // 视频作品的封面（images 为空时）
  if (images.length === 0) {
    const cover = aweme.video && aweme.video.cover;
    if (cover && cover.url_list && cover.url_list[0]) {
      images.push({
        originUrl: cover.url_list[0],
        thumb: cover.url_list[0],
        width: 0,
        height: 0,
        livePhoto: false,
      });
    }
  }

  const title = (aweme.desc || "").trim() || "未命名作品";
  const type = images.length > 0 && (aweme.images || []).length > 0 ? "normal" : "video";

  // 探测每张图真实大小（GET Content-Length）
  return { title, desc: title, type, noteId: aweme.aweme_id || "", images, _douyin: true };
}

// 深搜：找任意层级下带 aweme_id 的 aweme 字典
function deepFindAweme(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (obj.aweme_id && (obj.images || obj.video || obj.aweme_detail)) {
    return obj.aweme_detail || obj;
  }
  // 有些结构里 aweme_detail 包一层
  if (obj.aweme_detail && obj.aweme_detail.aweme_id) {
    return obj.aweme_detail;
  }
  for (const k in obj) {
    const v = obj[k];
    if (v && typeof v === "object") {
      const found = deepFindAweme(v);
      if (found) return found;
    }
  }
  return null;
}

server.listen(PORT, HOST, () => {
  console.log("========================================");
  console.log("  小红书笔记原图解析工具已启动");
  console.log(`  本机访问:  http://127.0.0.1:${PORT}`);
  console.log(`  局域网访问: http://${HOST}:${PORT}`);
  console.log(`  手机访问:  http://${HOST}:${PORT}  (同一WiFi)`);
  console.log("  停止服务:  按 Ctrl+C");
  console.log("========================================");
});
