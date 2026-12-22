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

const PORT = process.env.PORT || 7777;
// 绑定本机局域网 IP（手机通过该 IP 访问）。若 IP 变化导致启动失败，可改回 "0.0.0.0"
const HOST = process.env.HOST || "10.0.0.50";
const STATIC_DIR = __dirname;
const HISTORY_FILE = path.join(STATIC_DIR, "history.json");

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    // ---- 解析笔记：输入短链或长链 ----
    if (pathname === "/api/parse") {
      const body = await readBody(req);
      let parsed = {};
      try { parsed = JSON.parse(body); } catch (e) {}

      let input = String(parsed.url || "").trim();
      if (!input) return json(res, 400, { ok: false, error: "缺少链接" });

      // 从整段分享文本里提取 URL
      const m = input.match(/https?:\/\/[^\s"']+/);
      if (m) input = m[0];

      // 1. 若是短链，先展开
      let noteUrl = input;
      const isShort = /xhslink\.com|^(https?:\/\/)?(xhslink|r\.xhslink|www\.xhslink)/i.test(input);
      if (isShort) {
        try {
          const r = await request(input, { ua: MOBILE_UA, accept: "text/html" });
          noteUrl = r.finalUrl || input;
        } catch (e) {
          return json(res, 502, { ok: false, error: "短链展开失败：" + e.message });
        }
      }

      // 2. 提取 note_id 和 xsec_token
      const noteId = extractNoteId(noteUrl);
      const xsecToken = extractXsecToken(noteUrl);
      if (!noteId) {
        return json(res, 400, { ok: false, error: "无法识别笔记 ID" });
      }

      // 3. 用移动端 UA 请求笔记页，拿到内嵌数据
      let pageUrl = noteUrl;
      // 若链接里缺 xsec_token 但能识别 ID，直接访问 explore 路径（多数公开笔记可匿名访问）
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
        return json(res, 502, { ok: false, error: "获取笔记页失败：" + e.message });
      }

      if (pageResult.status !== 200) {
        return json(res, pageResult.status, {
          ok: false,
          error: `笔记页返回 ${pageResult.status}（可能需要有效的 xsec_token）`,
        });
      }

      const html = pageResult.body.toString("utf8");

      // 4. 解析出笔记数据
      const parsed2 = parseNoteData(html, noteId);
      if (!parsed2) {
        return json(res, 200, {
          ok: false,
          error: "未解析到笔记数据。可能原因：xsec_token 缺失/过期，或该笔记需登录。请从 App 重新复制链接（含完整 token）后重试。",
        });
      }

      // 4.5 探测每张原图的真实字节大小（GET 请求取 Content-Length，HEAD 不可靠）
      // 串行探测，避免并发触发 CDN 风控
      for (const img of parsed2.images) {
        try {
          const r = await request(img.originUrl, {
            ua: MOBILE_UA,
            accept: "image/*",
            referer: "https://www.xiaohongshu.com/",
            timeout: 20000,
          });
          const len = parseInt(r.headers["content-length"] || "0", 10);
          // content-length 可能缺失，用 body 实际长度兜底
          img.bytes = len > 0 ? len : (r.body ? r.body.length : 0);
        } catch (e) {
          img.bytes = 0;
        }
      }

      // 5. 保存历史记录（仅保存元信息，图片数据重新解析时再取）
      addHistoryRecord({
        noteId,
        title: parsed2.title,
        imageCount: parsed2.images.length,
        firstThumb: parsed2.images[0] ? parsed2.images[0].thumb : "",
        firstOriginUrl: parsed2.images[0] ? parsed2.images[0].originUrl : "",
        sourceUrl: noteUrl,
        createdAt: Date.now(),
      });

      return json(res, 200, { ok: true, data: parsed2 });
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

    // ---- 静态资源 ----
    let filePath = pathname === "/" ? "/index.html" : pathname;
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

server.listen(PORT, HOST, () => {
  console.log("========================================");
  console.log("  小红书笔记原图解析工具已启动");
  console.log(`  本机访问:  http://127.0.0.1:${PORT}`);
  console.log(`  局域网访问: http://${HOST}:${PORT}`);
  console.log(`  手机访问:  http://${HOST}:${PORT}  (同一WiFi)`);
  console.log("  停止服务:  按 Ctrl+C");
  console.log("========================================");
});
