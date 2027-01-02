/**
 * qq-fengsui.js — 风誰·QQ音乐 插件 v0.9.2
 * 风誰制作，仅供个人使用。二开自 Z·QQ音乐原版（wenshao 原作，
 * Super Z 反编译），原作者致谢保留。74520 解析兜底为第三方服务，
 * 作者 Yuyyy（https://linux.do/t/topic/3218803）。
 * 变更历史见仓库 CHANGELOG.md。公共层（竞速/冷却/缓存/74520/试听
 * 黑名单）由 shared/ 构建注入，模板见 qq-fengsui.template.js。
 * v0.9.10（2027-01-01）：74520 诊断加固——失败真因透传抛错、
 * 两档并行、超时放宽、竞速 deadline 12s→20s。
 * v0.9.9（2027-01-01）：桌面+安卓双端深查修复——UCommon zzc
 * 签名 WordArray 字节误用（腿自引入起恒 code=2000）、推荐标签
 * id 全表校正、歌单搜索不再拿热门冒充、sip 升 https、vkeys
 * HEAD 失败 Range 兜底、Promise.any/\p{} 旧 Hermes 兼容、
 * 空参守卫与专辑封面补齐。
 * v0.9.0（2026-12-20）：瘦身第二台，摘死中转认输桩直落官方，
 * 只动结构不动行为（另补 normalizeSong/Album/Sheet 缺失定义，
 * 修歌手专辑官方路 ReferenceError 与三处官方兜底被吞）。
 */
const axios = require("axios");

// v0.9.0：死中转认输桩全摘，各方法直落官方。

// 平台标识
const PLATFORM = "风誰·QQ音乐";

// 播放时需要的 UA 与 Referer
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

/**
 * vkeys 播放腿音质映射（v0.8.5 替换已死的中转腿）：宿主档位 →
 * api.vkeys.cn 的 quality 值 + 该档码率（kbps，HEAD 验大小折算用）。
 * 档位必须显式传，禁用其默认 Hi-Res。FLAC 码率可变，super 的
 * kbps 只是回包无 kbps 时的兜底估算（0.5× 阈值下实际 ≥400k 放行）。
 */
const VKEYS_QUALITY_MAP = {
  low: { q: 6, kbps: 128 },
  standard: { q: 6, kbps: 128 },
  high: { q: 8, kbps: 320 },
  super: { q: 10, kbps: 800 },
};

// v0.8.6：vkeys 预热——搜歌时后台轻打一次建连（冷启动约
// 1 秒挪到搜歌阶段，点播走热连接约 0.2 秒）；60 秒内只热
// 一次，429 冷却期内不热，失败静默不阻塞搜索结果。
let qqVkeysWarmAt = 0;
function prewarmQQVkeys(firstSong) {
  const now = Date.now();
  if (now - qqVkeysWarmAt < 60000) return;
  if (typeof legCooling === "function" && legCooling("vkeys")) return;
  qqVkeysWarmAt = now;
  const mid = firstSong && firstSong.id ? String(firstSong.id) : "0039MnYb0qxYhV";
  axios
    .get("https://api.vkeys.cn/music/tencent/song/link", {
      params: { mid, quality: 6 },
      headers: { "User-Agent": UA },
      timeout: 6000,
    })
    .catch((e) => {
      if (e && e.response && e.response.status === 429 && typeof coolLeg === "function") {
        coolLeg("vkeys");
      }
    });
}

/**
 * QQ 官方 vkey 直连的文件名配置（v0.7.6 新增，椰子 TX_FILE_CONFIG 同款）：
 * 文件名 = 前缀 + strMediaMid + 后缀；无 mediaMid 时用 songmid 代。
 * low 档 vkey 无 m4a 文件码，用 128k（M500.mp3）兜底。
 */
const VKEY_FILE_CONFIG = {
  low: { s: "M500", e: ".mp3" },
  standard: { s: "M500", e: ".mp3" },
  high: { s: "M800", e: ".mp3" },
  super: { s: "F000", e: ".flac" },
};

/**
 * 把 QQ 音乐的 albummid / albumMid 字段补全成完整封面 URL
 * 已是完整 URL 的直接返回；纯 mid 则拼成 QQ 音乐标准 CDN 路径
 * @param {string} midOrUrl 专辑 mid 或完整 URL
 * @returns {string}
 */
function buildCoverUrl(midOrUrl) {
  if (!midOrUrl) {
    return "";
  }
  const str = String(midOrUrl);
  if (/^https?:\/\//i.test(str)) {
    // v0.5.12：所有完整封面 URL 一律转 https（v0.5.11 只转了 y.gtimg.cn，
    // 漏了 y.qq.com 等 http 封面——浏览器能打开不等于 App 内能加载）。
    // v0.9.2：y.qq.com/music/photo_new 一律改走 y.gtimg.cn 同路径
    // （《只为你着迷》手机播放页占位、VM 上 y.qq.com 却 200；gtimg
    // 是腾讯图片 CDN、歌手头像/榜单封面本就走它，127 个专辑 mid
    // 双 host 实测全 200 同字节）。收藏里存的旧 y.qq.com 封面经
    // getMusicInfo 回填时也会被这里改写。
    return str
      .replace(/^http:\/\//i, "https://")
      .replace(
        /^https:\/\/y\.qq\.com\/music\/photo_new\//i,
        "https://y.gtimg.cn/music/photo_new/"
      );
  }
  // 提取 mid：可能形如 M000abc.jpg.jpg 或纯 mid
  const midMatch = str.match(/M000([^.]+)\.jpg$/);
  const mid = midMatch ? midMatch[1] : str;
  // v0.7.3：纯 mid 的封面改回直连原图站，不再走 fengshei-cover
  // 中转。原因：Worker 回吐不带 Content-Length（分块流），App 内图片加载器
  // 碰上会一直转圈出不来；浏览器能打开不等于 App 内能加载。
  // v0.9.2：host 由 y.qq.com 改 y.gtimg.cn（理由见上），路径不变、
  // 带 Content-Length。
  return "https://y.gtimg.cn/music/photo_new/T002R300x300M000" + mid + ".jpg";
}

/**
 * 补空封面（v0.5.3 新增）
 * 搜索结果里极少数歌（Remix/Live 等边缘版本）的 albummid 为空，拼不出封面。
 * 两步兜底：
 *  1. 用 QQ 官方 fcg_play_single_song.fcg 按 songmid 批量取 album.mid 再拼；
 *  2. 仍为空的（QQ 库里这歌根本没有专辑归属，albumid=0、albumname 为空），
 *     在同一页结果里找同歌名+同歌手的另一版本（去掉 Live/Remix/中文版等
 *     版本标记后标题相同），借用它的封面——同一首歌的不同版本用同一张
 *     封面是合理的，总比没有强。
 * 只有存在空封面时才调一次接口；失败不阻塞搜索（返回原数组）。
 * @param {Array<object>} songs normalizeSong 后的歌曲
 * @returns {Promise<Array<object>>}
 */
async function fillMissingCover(songs) {
  const missing0 = songs.filter((s) => !s.artwork && s.id);
  if (!missing0.length) return songs;
  // v0.8.6 第一步（同步零请求）：借同页同歌名+同歌手另一版本封面
  const strip = (t) =>
    String(t || "")
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, "")
      .replace(/\s+/g, "")
      .trim();
  const borrow = () => {
    const withCover = songs.filter((s) => s.artwork);
    for (const song of songs) {
      if (song.artwork) continue;
      const key = strip(song.title) + "||" + String(song.artist || "").toLowerCase();
      const donor = withCover.find(
        (c) => strip(c.title) + "||" + String(c.artist || "").toLowerCase() === key
      );
      if (donor) song.artwork = donor.artwork;
    }
  };
  borrow();
  const missing = songs.filter((s) => !s.artwork && s.id);
  if (!missing.length) return songs;
  // v0.8.6 第二步：fcg 批量补 albummid，加 400ms 上限竞速——
  // 超时先返回搜索结果不阻塞（原串行等 0.2–1.3 秒、timeout
  // 10 秒）；请求在途完成仍会回填对象，播放时 getMusicInfo 补。
  const fcgP = (async () => {
    try {
      const response = await axios.get(
        "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg",
        {
          params: {
            songmid: missing.map((s) => s.id).join(","),
            format: "json",
          },
          headers: { Referer: "https://y.qq.com/" },
          timeout: 3000,
        }
      );
      const map = {};
      for (const d of response.data?.data || []) {
        if (d.mid && d.album?.mid) map[String(d.mid)] = d.album.mid;
      }
      for (const song of missing) {
        const albumMid = map[String(song.id)];
        if (albumMid) song.artwork = buildCoverUrl(albumMid);
      }
      borrow();
    } catch (e) {
      // 补封面失败不阻塞搜索
    }
  })();
  await Promise.race([
    fcgP,
    new Promise((resolve) => setTimeout(resolve, 400)),
  ]);
  return songs;
}

/**
 * 把 QQ 音乐官方评论接口返回的一条评论归一化成 MusicFree 的评论结构
 * 格式按官方 bilibili 示例插件的 formatComment：
 *   { id, nickName, avatar, comment, like, createAt, location }
 * QQ 的 time 是秒级时间戳，MusicFree 要毫秒，×1000。
 * @param {object} c QQ 评论对象
 */
function formatQQComment(c) {
  return {
    id: c.commentid,
    nickName: c.nick || "未知用户",
    avatar: c.avatarurl || "",
    comment: c.rootcommentcontent || "",
    like: c.praisenum || 0,
    createAt: (c.time || 0) * 1000,
    location: undefined,
  };
}

/**
 * 取评论用的数字 songId（QQ 评论接口 topid 只认数字 songId）
 * 优先用歌曲对象自带的 songId；只有 songmid 时用标题回查搜索，
 * 找到 songmid 匹配的那首，取它的 songId。
 * @param {{songId?: string, id?: string, title?: string, name?: string}} song
 * @returns {Promise<string>} 数字 songId，拿不到返回 ""
 */
async function resolveNumericSongId(song) {
  const sid = String(song.songId || "");
  if (/^\d+$/.test(sid)) {
    return sid;
  }
  const id = String(song.id || "");
  if (/^\d+$/.test(id)) {
    return id;
  }
  const title = song.title || song.name || "";
  if (!title || title === "QQ音乐歌曲") {
    return "";
  }
  try {
    let candidates = [];
    const fb = await searchOfficialQQ(title, 1, "music");
    if (fb && fb.data.length) {
      candidates = fb.data.map((s) => ({
        songmid: s.id,
        songid: s.songId,
      }));
    }
    let matched = null;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (String(c.songmid || c.mid || "") === id) {
        matched = c;
        break;
      }
    }
    // v0.9.3：只认 songmid 严格匹配，绝不拿搜索第一条冒充（会串歌/串评论）
    if (!matched) {
      return "";
    }
    return String(matched.songid || matched.songId || "");
  } catch (e) {
    return "";
  }
}

// songId → songmid 的内存缓存（避免对同一首歌反复回查搜索接口）
const songIdResolveCache = {};

/**
 * 把数字 songId 转成 songmid（后端 song/url 接口只认 songmid）
 * 实现方式：用歌曲标题去搜索，再从结果里找到 songid 匹配的那一首
 * @param {{songId?: string, id?: string, title?: string, name?: string}} song
 * @returns {Promise<{songmid: string, mediaId: string} | null>}
 */
async function resolveSongBySongId(song) {
  const songId = String(song.songId || song.id || "");
  if (!songId) {
    return null;
  }

  // 命中缓存
  if (songIdResolveCache[songId]) {
    return songIdResolveCache[songId];
  }

  const title = song.title || song.name || "";
  if (!title) {
    return null;
  }

  // 回查官方搜索（取前 20 条）
  let candidates = [];
  const fb = await searchOfficialQQ(title, 1, "music");
  if (fb && fb.data.length) {
    candidates = fb.data.map((s) => ({
      songmid: s.id,
      songid: s.songId,
      strMediaMid: s.mediaId,
      media_mid: s.mediaId,
    }));
  }

  // 优先找 songid 严格匹配的
  let matched = null;
  for (const c of candidates) {
    if (String(c.songid || c.songId || "") === songId) {
      matched = c;
      break;
    }
  }
  // v0.9.3：只认 songid 严格匹配，无匹配返回 null，绝不拿第一条冒充
  if (!matched) {
    return null;
  }

  const result = {
    songmid: String(matched.songmid || matched.mid || ""),
    mediaId: String(
      matched.strMediaMid ||
        matched.media_mid ||
        (matched.file && matched.file.media_mid) ||
        ""
    ),
  };

  if (result.songmid) {
    songIdResolveCache[songId] = result;
  }
  return result;
}

/** base64 解码（不依赖环境自带 atob，自己实现才稳妥；与酷狗插件同款） */
function qqB64Decode(str) {
  const tbl = {};
  const alpha =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < 64; i++) tbl[alpha[i]] = i;
  str = String(str || "").replace(/[^A-Za-z0-9+/=]/g, "");
  const out = [];
  for (let i = 0; i < str.length; i += 4) {
    const a = tbl[str[i]];
    const b = tbl[str[i + 1]];
    const c = str[i + 2] === "=" ? 0 : tbl[str[i + 2]];
    const d = str[i + 3] === "=" ? 0 : tbl[str[i + 3]];
    out.push((a << 2) | (b >> 4));
    if (str[i + 2] !== "=") out.push(((b & 15) << 4) | (c >> 2));
    if (str[i + 3] !== "=") out.push(((c & 3) << 6) | d);
  }
  return new Uint8Array(out);
}

/** 把 Uint8Array 按 UTF-8 解成字符串（不依赖 TextDecoder，自己实现才稳妥） */
function qqUtf8Decode(bytes) {
  let s = "";
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b < 0x80) {
      s += String.fromCharCode(b);
    } else if ((b & 0xe0) === 0xc0) {
      s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b & 0xf0) === 0xe0) {
      s += String.fromCharCode(
        ((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
      );
    } else {
      const cp =
        ((b & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
      const c = cp - 0x10000;
      s += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 0x3ff));
    }
  }
  return s;
}

// QQ 官方歌词接口（musicu.fcg，PlayLyricInfo 模块）
const MUSICU_URL = "https://u.y.qq.com/cgi-bin/musicu.fcg";

/**
 * 调 QQ 官方 musicu.fcg 单模块接口（v0.8.0 新增统一封装）。
 * 只认外层与内层 code 都为 0；失败返回 null，不抛错，调用方静默换路。
 * @param {string} moduleName musicu module
 * @param {string} methodName musicu method
 * @param {object} param 业务参数
 * @param {object} [comm] comm 参数（不同模块要求不同）
 * @param {number} [timeout] 超时毫秒
 * @returns {Promise<object | null>} req_0.data，失败为 null
 */
async function callMusicu(moduleName, methodName, param, comm, timeout) {
  try {
    const resp = await axios.post(
      MUSICU_URL,
      {
        comm: comm || { cv: 4747474, ct: 24, uin: 0 },
        req_0: { module: moduleName, method: methodName, param: param || {} },
      },
      {
        headers: {
          "Content-Type": "application/json",
          Referer: "https://y.qq.com/",
          "User-Agent": UA,
        },
        timeout: timeout || 8000,
      }
    );
    const body = resp && resp.data;
    const req = body && body.req_0;
    if (!body || Number(body.code) !== 0 || !req || Number(req.code) !== 0) {
      return null;
    }
    return req.data || null;
  } catch (e) {
    return null;
  }
}

/**
 * 取 QQ 官方歌词翻译（v0.5.5 新增）
 *
 * 旧路走不通：中转 lyric 的 trans 为空；官方 fcg_query_lyric_new.fcg
 * 的 trans 也是空。QQ 的翻译在 PlayLyricInfo 接口里：
 * POST musicu.fcg，module music.musichallSong.PlayLyricInfo，
 * method GetPlayLyricInfo，param trans=1 + crypt=0 时，返回的 trans
 * 是明文 base64 的翻译 LRC（时间戳与原歌词一一对应）。
 * crypt=1 会返回 3DES 加密的 hex（QQ 自定义密钥扩展），没必要走。
 * 失败（网络 / 无翻译 / 中文歌）返回 ""，不阻塞歌词显示。
 * @param {string} songmid
 * @returns {Promise<string>} 翻译 LRC（无翻译时为空串）
 */
async function fetchQQTranslation(songmid) {
  try {
    const resp = await axios.post(
      MUSICU_URL,
      {
        comm: { ct: 24, cv: 0, uin: 0 },
        req_0: {
          module: "music.musichallSong.PlayLyricInfo",
          method: "GetPlayLyricInfo",
          param: {
            crypt: 0,
            lrc_t: 0,
            qrc: 0,
            qrc_t: 0,
            roma: 0,
            roma_t: 0,
            trans: 1,
            trans_t: 0,
            needSingingAnnotations: false,
            type: 1,
            songMid: songmid,
          },
        },
      },
      {
        headers: {
          "Content-Type": "application/json",
          Referer: "https://y.qq.com/",
          "User-Agent": UA,
        },
        timeout: 8000,
      }
    );
    const data =
      resp && resp.data && resp.data.req_0 && resp.data.req_0.data;
    const trans = data && data.trans;
    if (!trans || typeof trans !== "string") {
      return "";
    }
    const text = qqUtf8Decode(qqB64Decode(trans)).replace(/^\uFEFF/, "");
    // QQ 用 "[时间戳]//" 占位未翻译的行（多是标题/作词等头信息），去掉，
    // 只留真正有中文翻译的行；一行翻译都没有就当无翻译处理。
    const lines = text
      .split("\n")
      .filter((line) => !/^\[\d+:\d+\.\d+\]\s*\/\/\s*$/.test(line));
    const cleaned = lines.join("\n").trim();
    if (!/\[\d+:\d+\.\d+\][^\[\]]*\S/.test(cleaned)) {
      return "";
    }
    return cleaned;
  } catch (e) {
    return "";
  }
}

/**
 * 取 QQ 歌曲的 strMediaMid（v0.7.6 新增，vkey 文件名要用它）
 *
 * 搜索结果里的 mediaId 常常就是 songmid 本身（官方搜索不带 strMediaMid），
 * 而 vkey 文件名必须用 strMediaMid，用 songmid 会 fnameHitCache_404。
 * v0.8.0：先调 musicu 单曲详情取 track_info.file.media_mid，
 * 失败再落回 fcg_play_single_song；带内存缓存（上限 200 条），
 * 取不到就返回 ""，调用方用 songmid 兜底。
 * @param {string} songmid QQ songmid
 * @returns {Promise<string>} strMediaMid，取不到为空串
 */
const qqMediaMidCache = new Map();
async function resolveQQMediaMid(songmid) {
  if (!songmid) return "";
  if (qqMediaMidCache.has(songmid)) return qqMediaMidCache.get(songmid);
  let mid = "";
  const detail = await fetchQQSongDetailOfficial(songmid, 1500);
  mid = (detail && detail.mediaId && detail.mediaId !== songmid)
    ? detail.mediaId
    : "";
  if (!mid) {
    try {
      const response = await axios.get(
        "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg",
        {
          params: { songmid, format: "json" },
          headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
          timeout: 1500,
        }
      );
      const d =
        response.data && response.data.data && response.data.data[0];
      mid = (d && d.file && d.file.media_mid) || "";
    } catch (e) {
      mid = "";
    }
  }
  if (qqMediaMidCache.size >= 200) {
    qqMediaMidCache.delete(qqMediaMidCache.keys().next().value);
  }
  qqMediaMidCache.set(songmid, mid);
  return mid;
}

// v0.8.7 自动版（同 wy 0.3.6）：播放腿连续真实失败计数。vkey 与
// vkeys 两条快腿都连续失败 >=2（判定端点已死）时，74520 摘
// 700ms hedge 立即开火；任一腿成功响应清零、自动加回 hedge；
// 两腿提前都回空也立即触发 74520，不干等。只认真实失败：
// vkeys 风控码 110001 / HTTP 400/404/5xx / 超时网络错，vkey
// HTTP 400/404/5xx / 超时网络错。试听被拒、104003（VIP/IP
// 正常无权限）、429 冷却不计数、不清零；健康时行为不变。
let vkeyFailStreak = 0;
let vkeysFailStreak = 0;
function isLegDeathError(e) {
  const st = httpStatusOf(e);
  return st === 400 || st === 404 || st >= 500 || !st; // 无状态=超时/网络错
}

/**
 * QQ 官方 vkey 直连取播放地址（v0.7.6 新增）
 *
 * 机制来自 LX 音源调研·椰子“QQ官方vkey”（musicu.fcg 同一接口族，
 * 与本文件歌词翻译用的 PlayLyricInfo 同源，只差一个 module）：
 * POST musicu.fcg，module vkey.GetVkeyServer，method CgiGetVkey，
 * param filename=[前缀 + strMediaMid + 后缀]、guid（32 位随机 hex）、
 * songmid、songtype=[0]、uin=0、loginflag=0、loginType=0、platform='20'；
 * 返回 sip[] + midurlinfo[0].purl，拼成直链；purl 为空即无权限。
 * 匿名（uin 0、无 Cookie）下部分歌曲/部分 IP 回空 purl（result 104003），
 * 属正常失败，返回 null 走中转/74520，不抛错、不阻塞。
 * 试听用 isTrialAudioUrl 拦截（RS01/RS02 的 60 秒试听）。
 * @param {string} songmid QQ songmid
 * @param {string} mediaMid strMediaMid（无则用 songmid 代）
 * @param {string} quality 宿主音质档位（low/standard/high/super）
 * @returns {Promise<{url: string, headers: object} | null>}
 */
async function fetchQQVkeyUrl(songmid, mediaMid, quality, duration) {
  const fileInfo = VKEY_FILE_CONFIG[quality] || VKEY_FILE_CONFIG.high;
  // 文件名必须用 strMediaMid；搜索结果常只给 songmid（mediaId==songmid），
  // 此时先调 fcg_play_single_song 取一次（带缓存），取不到再用 songmid 兜底
  // v0.9.5：不再串行等 media_mid 解析（实测 0.4-1.6 秒），
  // 调用方先以 songmid 形态立即开火、真 media_mid 到达再重试。
  const mid = String(mediaMid || songmid || "").trim();
  if (!songmid || !mid) return null;
  // v0.9.4 filename 形态（学 colder 流程重写）：部分年代歌只认
  // songmid+mediaMid 拼接形态、只送 mediaMid 形态 purl 恒空。
  // v0.9.6 收窄：去掉 prefix+songmid 单独形态——VM 实测它回
  // 224B 假文件（401），且 media_mid 未知时有串到别首的风险；
  // 真 media 已知只送拼接+media 两形态，未知先送 songmid+songmid
  //（服务端按 songmid 参数映射回真 media 文件，VM 实测）。
  // songmid/songtype 必须与 filename 等长重复。
  const files = (mid !== songmid
    ? [fileInfo.s + songmid + mid + fileInfo.e, fileInfo.s + mid + fileInfo.e]
    : [fileInfo.s + songmid + songmid + fileInfo.e]
  ).filter((v, i, a) => a.indexOf(v) === i);
  let guid = "";
  const hex = "0123456789abcdef";
  for (let i = 0; i < 32; i++) guid += hex[Math.floor(Math.random() * 16)];
  try {
    const resp = await axios.post(
      MUSICU_URL,
      {
        req_0: {
          module: "vkey.GetVkeyServer",
          method: "CgiGetVkey",
          param: {
            filename: files,
            guid,
            songmid: files.map(() => songmid),
            songtype: files.map(() => 0),
            uin: "0",
            loginflag: 0,
            loginType: 0,
            platform: "20",
          },
        },
        loginUin: "0",
        comm: { uin: "0", format: "json", ct: 24, cv: 0 },
      },
      {
        headers: {
          "Content-Type": "application/json",
          Referer: "https://y.qq.com/",
          "User-Agent": UA,
        },
        timeout: 5000,
      }
    );
    vkeyFailStreak = 0; // 端点活着（哪怕 104003 无权限），恢复 hedge
    const data =
      resp && resp.data && resp.data.req_0 && resp.data.req_0.data;
    const infos = (data && data.midurlinfo) || [];
    const sip =
      data && data.sip && data.sip.length
        ? data.sip
        : ["https://dl.stream.qqmusic.qq.com/"];
    const full = await pickQQVerifiedUrl(infos, sip, duration, songmid, mid, fileInfo);
    if (!full) return null;
    return {
      url: full,
      headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
    };
  } catch (e) {
    if (httpStatusOf(e) === 429) coolLeg("vkey");
    else if (isLegDeathError(e)) vkeyFailStreak++;
    return null;
  }
}



/** QQ 直链体积验整首 fail-closed（v0.9.4）：四形态 purl 可能指向
 * 不存在文件（HEAD 224B 实测），HEAD/Range 探长度，已知时长按
 * 64kbps 下限、未知 500KB，探不到拒绝。 */
async function verifyQQFullTrack(url, duration) {
  // v0.9.5：HEAD 与 Range 并行竞速取先到的长度，串行两探最坏
  // 4 秒是 0.9.4 起播变慢主因之一；门禁不变、探不到仍拒绝。
  const hdrs = { Referer: "https://y.qq.com/", "User-Agent": UA };
  const probe = (p) => p.then((len) => len || Promise.reject(new Error("no len")));
  let len = 0;
  // v0.9.9：不用 Promise.any（旧 Hermes 可能没有，抛错会被
  // catch 吞成 len=0、vkey 腿在安卓上静默全灭），手动首成功竞速。
  len = await new Promise((resolve) => {
    let pending = 2;
    const fail = () => { if (--pending === 0) resolve(0); };
    probe(axios.head(url, { timeout: 1500, maxRedirects: 5, headers: hdrs })
      .then((h) => Number(h.headers && h.headers["content-length"]) || 0))
      .then(resolve, fail);
    probe(axios.get(url, { timeout: 1500, maxRedirects: 5, responseType: "arraybuffer",
      headers: Object.assign({}, hdrs, { Range: "bytes=0-0" }) })
      .then((r) => {
        const m = String((r.headers && r.headers["content-range"]) || "").match(/\/(\d+)\s*$/);
        return m ? Number(m[1]) || 0 : 0;
      }))
      .then(resolve, fail);
  });
  if (!len) return false;
  const dur = Number(duration) || 0;
  return dur > 0 ? len >= dur * 8192 : len >= 500 * 1024;
}

/** v0.9.5：多形态 purl 并发验整首、按形态顺序取首个通过者。
 * v0.9.6 身份门禁：info.songmid 必须等于请求 songmid；真 media
 * 已知时 purl 文件名必须是 prefix+media 或 prefix+songmid+media，
 * prefix+songmid 单独形态（假文件/串曲风险）直接拒绝。 */
async function pickQQVerifiedUrl(infos, sip, duration, songmid, mediaMid, fileInfo) {
  const urls = [];
  for (const info of infos || []) {
    if (!info || !info.purl) continue;
    if (info.songmid && String(info.songmid) !== String(songmid)) continue;
    if (mediaMid && mediaMid !== songmid && fileInfo) {
      const base = String(info.purl).split("?")[0].split("/").pop();
      const okNames = [
        fileInfo.s + mediaMid + fileInfo.e,
        fileInfo.s + songmid + mediaMid + fileInfo.e,
      ];
      if (!okNames.includes(base)) continue;
    }
    // v0.9.9：sip 常回 http://*.qq.com，桌面混合内容/安卓
    // cleartext 都可能拦；同 URL 换 https 实测 HEAD/Range
    // 200/206 同体积，qq.com 域一律升 https。
    const full = (sip[0] + info.purl).replace(/^http:\/\/([^/]*\.qq\.com)\//i, "https://$1/");
    if (!isTrialAudioUrl(full) && !urls.includes(full)) urls.push(full);
  }
  if (!urls.length) return null;
  const probes = urls.map((u) => verifyQQFullTrack(u, duration));
  for (let i = 0; i < urls.length; i++) {
    if (await probes[i]) return urls[i]; // 首个通过即返回，不等慢候选
  }
  return null;
}

/** zzc 签名（QQ 客户端 musics.fcg 公开流程）：SHA1 后取位拼装。 */
function qqZzcSign(text) {
  if (!_qqCryptoJs) _qqCryptoJs = require("crypto-js");
  const h = _qqCryptoJs.SHA1(text).toString(_qqCryptoJs.enc.Hex).toUpperCase();
  const pick = (idx) => idx.map((i) => h[i] || "").join("");
  const scramble = [89,39,179,150,218,82,58,252,177,52,186,123,120,64,242,133,143,161,121,179];
  const bytes = scramble.map((v, i) => v ^ parseInt(h.slice(i * 2, i * 2 + 2), 16));
  // v0.9.9 修：WordArray.create(bytes) 把字节当 32 位 word，
  // 签名变 125 字符满屏 a、服务端回 code=2000，UCommon 腿自
  // v0.9.4 引入起从未通；须经 hex 解析成真字节串（45 字符，
  // 与 Buffer 版逐字一致，实测 code=0）。
  const hexStr = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
  const b64 = _qqCryptoJs.enc.Base64.stringify(
    _qqCryptoJs.enc.Hex.parse(hexStr)
  ).replace(/[+/=]/g, "");
  return ("zzc" + pick([23,14,6,36,16,7,19]) + b64 + pick([16,1,32,12,19,27,8,5])).toLowerCase();
}
let _qqCryptoJs = null;

/**
 * UCommon 官方腿（v0.9.4）：u6 musics.fcg + zzc 签名，ct=19。
 * 与 musicu 同为官方 vkey 通道、不同网关，vkeys 第三方故障时
 * 多一条纯官方路。VM 机房 IP 回 104003 属预期（2026-12-29 实测
 * 签名通 code=0），手机住宅 IP 出 purl 待验。试听黑名单照旧。
 */
async function fetchQQUCommonUrl(songmid, mediaMid, quality, duration) {
  const fileInfo = VKEY_FILE_CONFIG[quality] || VKEY_FILE_CONFIG.high;
  const mid = String(mediaMid || songmid || "").trim();
  if (!songmid || !mid) return null;
  const files = (mid !== songmid
    ? [fileInfo.s + songmid + mid + fileInfo.e, fileInfo.s + mid + fileInfo.e]
    : [fileInfo.s + songmid + songmid + fileInfo.e]
  ).filter((v, i, a) => a.indexOf(v) === i);
  let guid = "";
  const hex = "0123456789abcdef";
  for (let i = 0; i < 32; i++) guid += hex[Math.floor(Math.random() * 16)];
  const body = JSON.stringify({
    comm: { ct: 19, cv: 1859, uin: "0", format: "json" },
    req_0: {
      module: "vkey.GetVkeyServer",
      method: "CgiGetVkey",
      param: {
        filename: files,
        guid,
        songmid: files.map(() => songmid),
        songtype: files.map(() => 0),
        uin: "0",
        loginflag: 0,
        loginType: 0,
        platform: "20",
      },
    },
    loginUin: "0",
  });
  try {
    const resp = await axios.post(
      "https://u6.y.qq.com/cgi-bin/musics.fcg?sign=" + qqZzcSign(body),
      body,
      {
        headers: {
          "Content-Type": "application/json",
          Referer: "https://y.qq.com/",
          "User-Agent": UA,
        },
        timeout: 5000,
      }
    );
    const data = resp && resp.data && resp.data.req_0 && resp.data.req_0.data;
    const infos = (data && data.midurlinfo) || [];
    const sip = data && data.sip && data.sip.length ? data.sip : ["https://dl.stream.qqmusic.qq.com/"];
    const full = await pickQQVerifiedUrl(infos, sip, duration, songmid, mid, fileInfo);
    if (!full) return null;
    return { url: full, headers: { Referer: "https://y.qq.com/", "User-Agent": UA } };
  } catch (e) {
    if (httpStatusOf(e) === 429) coolLeg("ucommon");
    return null;
  }
}

// 风誰公共层：试听 URL 黑名单（构建时注入；酷我 fail-closed 门禁不进公共层）

/**
 * URL 试听特征黑名单（T2，零成本，先做）：命中任一特征即判为试听/非音频，
 * 直接拒掉，不花一次请求。特征来自 LX 音源调研（栖弦 isTrialUrl /
 * 椰子 isTxTrialUrl）：网易云 outer 跳转器、QQ 铃声截断 RS01/RS02、
 * trial/试听关键字、_30./30s. 试听文件名、假试听图床。
 * @param {string} url 播放直链
 * @returns {boolean} 是试听/可疑返回 true
 */
function isTrialAudioUrl(url) {
  if (!url || typeof url !== "string") return true;
  return /(?:music\.163\.com\/song\/media\/outer\/url|\/outer\/url|fcg_pyq_play|RS0[12][^\/]*\.(?:mp3|flac|m4a|aac)|trial|试听|audition|preview|free[\s_-]*trial|_30\.|30s\.|short\.|cdn-img\.gitcode\.com)/i.test(url);
}

/**
 * 播放腿竞速（T1）：多条腿并行，第一条带有效 URL 的胜出；全局 deadline
 * 内都没胜出返回 null。失败/空腿不阻塞其它腿。
 * @param {Array<Promise<object|null>>} legs 每条腿返回 {url, headers} 或 null
 * @param {number} deadlineMs 全局 deadline（毫秒）
 * @returns {Promise<object|null>}
 */
// ---- 错误码分流（2026-12-13 学付费源语义，用户批准）----
// 429 限流：该腿冷却 60 秒跳过，不加重限流、其它腿照常竞速；
// 取播 400 业务错不重试直接换路（搜歌 400 间歇性保留 1 次重试）。
// 上游正常时零影响，不改成功路径。
const legCooldownUntil = {};
function legCooling(name) {
  return Date.now() < (legCooldownUntil[name] || 0);
}
function coolLeg(name) {
  legCooldownUntil[name] = Date.now() + 60000;
}
function httpStatusOf(e) {
  return e && e.response && e.response.status;
}

function raceMediaLegs(legs, deadlineMs) {
  return new Promise((resolve) => {
    if (!legs || !legs.length) return resolve(null);
    let pending = legs.length;
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(null);
      }
    }, deadlineMs);
    legs.forEach((p) => {
      Promise.resolve(p).then(
        (v) => {
          if (done) return;
          if (v && v.url) {
            done = true;
            clearTimeout(timer);
            resolve(v);
          } else {
            pending -= 1;
            if (pending === 0) {
              done = true;
              clearTimeout(timer);
              resolve(null);
            }
          }
        },
        () => {
          if (done) return;
          pending -= 1;
          if (pending === 0) {
            done = true;
            clearTimeout(timer);
            resolve(null);
          }
        }
      );
    });
  });
}

// ---- 取链缓存 + 在途去重（T4）----
// 只缓存已验过是整首的链接；TTL 5 分钟；键 = 平台:歌 ID:音质；
// 同一首歌同一音质同时只取一次（挂同一 Promise）。
const MEDIA_URL_CACHE_TTL = 5 * 60 * 1000;
const MEDIA_URL_CACHE_MAX = 100;
const mediaUrlCache = new Map();
const mediaInflight = new Map();

function getCachedMediaUrl(key) {
  const hit = mediaUrlCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    mediaUrlCache.delete(key);
    return null;
  }
  return hit.value;
}

function setCachedMediaUrl(key, value) {
  if (mediaUrlCache.size >= MEDIA_URL_CACHE_MAX) {
    const oldest = mediaUrlCache.keys().next().value;
    if (oldest !== undefined) mediaUrlCache.delete(oldest);
  }
  mediaUrlCache.set(key, { value, expiresAt: Date.now() + MEDIA_URL_CACHE_TTL });
}

// QQ 官方搜索直连（v0.5.7 新增，v0.8.0 换域名）
// 中转 search 间歇 400“搜索结果解析失败”；官方同一
// search_for_qq_cp 接口在 c.y.qq.com 已回 HTTP 500，改走
// shc.y.qq.com 后参数不变即可用，t=0 单曲 / t=8 专辑，翻页正常。
// 歌手从单曲结果抽取，歌单仍无官方搜索接口。
const QQ_OFFICIAL_SEARCH = "https://shc.y.qq.com/soso/fcgi-bin/search_for_qq_cp";
const QQ_OFFICIAL_SEARCH_T = { music: 0, album: 8 };

/**
 * 把官方搜索的歌曲记录归一化成插件的歌曲结构
 * 官方字段：songmid/songid/songname/singer[{name}]/albummid/albumname/interval（秒）
 */
function normalizeOfficialQQSong(raw) {
  const singer = Array.isArray(raw.singer)
    ? raw.singer.map((s) => s && s.name).filter(Boolean).join(" / ")
    : "";
  return {
    id: String(raw.songmid || ""),
    songId: String(raw.songid || ""),
    platform: PLATFORM,
    title: raw.songname || "未知",
    artist: singer || "未知歌手",
    album: raw.albumname || "",
    albumId: String(raw.albummid || ""),
    mediaId: String(raw.songmid || ""),
    duration: Number(raw.interval || 0),
    artwork: buildCoverUrl(raw.albummid || ""),
  };
}

/**
 * 把官方搜索的专辑记录归一化。
 * t=8 实测字段是 albumMID/albumName/singerName（大写 MID/Name），
 * 与单曲列表的 albummid/albumname 不同；同时兼容小写写法防上游漂移。
 */
function normalizeOfficialQQAlbum(raw) {
  const albumMid = raw.albumMID || raw.albumMid || raw.albummid || "";
  return {
    id: String(albumMid),
    platform: PLATFORM,
    title: raw.albumName || raw.albumname || "未知专辑",
    artist: raw.singerName || raw.singername || "未知歌手",
    artwork: buildCoverUrl(albumMid),
    description: raw.publicTime || raw.publishDate || "",
    isAlbum: true,
  };
}

/**
 * 旧官方接口条目归一化（v0.9.0 补定义：此前只有调用没有定义，
 * 歌手专辑官方路抛 ReferenceError、三处官方兜底被 catch 吞成死路）。
 * 字段与官方搜索同构：songmid/songname/songid/interval/singer[]/
 * albummid，media_mid 优先 strMediaMid/media_mid/file.media_mid。
 */
function normalizeSong(raw) {
  if (!raw || typeof raw !== "object") return null;
  const song = normalizeOfficialQQSong(raw);
  if (!song.id) return null;
  song.mediaId = String(
    raw.strMediaMid || raw.media_mid || (raw.file && raw.file.media_mid) || song.id
  );
  return song;
}

function normalizeAlbum(raw) {
  if (!raw || typeof raw !== "object") return null;
  const album = normalizeOfficialQQAlbum(raw);
  return album.id ? album : null;
}

/** 按标签拉歌单条目：dissid/dissname/imgurl/creator/song_cnt */
function normalizeSheet(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.dissid || raw.id || "");
  if (!id) return null;
  const cover = buildCoverUrl(raw.imgurl || raw.diss_cover || raw.picurl || "");
  return {
    id,
    platform: PLATFORM,
    title: raw.dissname || raw.title || "未知歌单",
    artist: (raw.creator && raw.creator.name) || raw.creator_name || "",
    coverImg: cover,
    artwork: cover,
    description: raw.song_cnt ? "共 " + raw.song_cnt + " 首" : raw.introduction || "",
  };
}

/**
 * QQ 官方搜索兜底（v0.5.7 新增，v0.5.8 补歌手）
 * 单曲/专辑走官方 search_for_qq_cp（t=0 / t=8）；歌手没有官方歌手
 * 搜索接口，改从官方单曲搜索结果里抽 singer mid 去重拼歌手项，
 * 头像用 QQ 歌手头像 CDN 规律 T001R300x300M000{mid}.jpg（实测 200）。
 * 歌单没有可用的官方接口，返回 null 让调用方走原有逻辑。
 * 官方接口失败返回 null，不抛错。
 * @param {string} keyword 关键字
 * @param {number} page 页码（从 1 开始）
 * @param {string} searchType music / album / artist
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function searchOfficialQQ(keyword, page, searchType) {
  if (searchType === "sheet") {
    const tags=[...(QQ_SHEET_TAG_FALLBACK.pinned||[]),...(QQ_SHEET_TAG_FALLBACK.data||[]).flatMap(g=>g.data||[])];
    const kw=String(keyword||"").trim();
    const tag=tags.find(t=>t.title===kw)||tags.find(t=>kw&&t.title.includes(kw));
    const fb=await fetchQQDissByTagOfficial(tag?tag.id:"10000000",page);
    if(!fb||!fb.data.length) return fb;
    if(tag) return fb;
    const hit=fb.data.filter(x=>(x.title||"").includes(kw));
    // v0.9.9：非标签词无标题命中就回空，不再拿热门歌单冒充搜索结果
    return {isEnd:true,data:hit};
  }
  // 歌手兜底：单曲搜索结果里抽 singer
  if (searchType === "artist") {
    try {
      const resp = await axios.get(QQ_OFFICIAL_SEARCH, {
        params: { format: "json", w: keyword, p: page, n: 20, t: 0 },
        headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
        timeout: 5000,
      });
      const data = (resp.data && resp.data.data) || {};
      const list = (data.song && data.song.list) || [];
      const seen = {};
      const artists = [];
      for (const s of list) {
        for (const sg of (s.singer || [])) {
          if (sg.mid && !seen[sg.mid]) {
            seen[sg.mid] = true;
            const pic = `https://y.gtimg.cn/music/photo_new/T001R300x300M000${sg.mid}.jpg`;
            artists.push({
              id: String(sg.mid),
              platform: PLATFORM,
              name: sg.name || "未知歌手",
              title: sg.name || "未知歌手",
              artist: sg.name || "未知歌手",
              avatar: pic,
              artwork: pic,
              description: "",
              _singerMid: String(sg.mid),
            });
          }
        }
      }
      return { isEnd: list.length < 20, data: artists };
    } catch (e) {
      return null;
    }
  }
  const t = QQ_OFFICIAL_SEARCH_T[searchType];
  if (t === undefined) return null;
  try {
    const resp = await axios.get(QQ_OFFICIAL_SEARCH, {
      params: { format: "json", w: keyword, p: page, n: 20, t },
      headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
      timeout: 5000,
    });
    const data = (resp.data && resp.data.data) || {};
    if (t === 0) {
      const list = (data.song && data.song.list) || [];
      const total = Number((data.song && data.song.totalnum) || 0);
      let songs = list.map(normalizeOfficialQQSong).filter((s) => s.id);
      // 与中转路径一致：补极少数 albummid 为空导致的空封面
      await fillMissingCover(songs);
      // v0.5.8：原唱重排（与网易云插件同款逻辑）
      songs = rankOriginalsFirst(songs, keyword);
      return {
        isEnd: total > 0 ? page * 20 >= total : songs.length < 20,
        data: songs,
      };
    }
    const list = (data.album && data.album.list) || [];
    const total = Number((data.album && data.album.totalnum) || 0);
    return {
      isEnd: total > 0 ? page * 20 >= total : list.length < 20,
      data: list.map(normalizeOfficialQQAlbum).filter((a) => a.id),
    };
  } catch (e) {
    return null;
  }
}

// 原唱重排（v0.5.8 新增，与网易云插件同款）：标题干净的原唱排前面，
// 带版本标记的（翻唱/Live/旧版/现场等）往后放。只重排、不删结果。
const QQ_COVER_MARKERS = [
  "女声版", "男声版", "童声", "DJ版", "DJ舞曲", "钢琴版", "钢琴曲",
  "Live", "live", "翻唱", "Remix", "remix", "完整版", "正式版",
  "弦乐版", "吉他版", "竖琴", "八音盒", "纯享版", "加速版",
  "原唱", "旧版", "现场",
];

/**
 * @param {Array<object>} songs 归一化后的歌曲
 * @param {string} keyword 搜索关键词
 */
function rankOriginalsFirst(songs, keyword) {
  const kw = String(keyword || "").trim().toLowerCase();
  const scored = songs.map((s, idx) => {
    let score = 0;
    const title = String(s.title || "");
    const lower = title.toLowerCase();
    if (kw && lower === kw) score += 3;
    if (QQ_COVER_MARKERS.some((m) => lower.includes(m.toLowerCase()))) score -= 3;
    return { s, score, idx };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map((x) => x.s);
}

// ============== 兜底接口（v0.5.9 新增，用户无感标准） ==============
// 中转挂了时走 QQ 官方接口，失败静默换路、全失败返回空、不抛错。
// 兜底返回的数据格式与主路一致（封面/时长/字段齐全）。

/** v0.9.3 歌词串位门禁：标题归一化后与 [ti:]/首行标题明显不一致则判串位 */
function qqLyricTitleMismatch(rawLrc, song) {
  // v0.9.9：不用 \p{L} unicode 属性转义（旧 Hermes 解析不了会整插件挂），显式区间覆盖中日韩+字母数字
  const norm = (x) => String(x || "").toLowerCase().replace(/\([^)]*\)|（[^）]*）/g, "").replace(/[^0-9a-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g, "");
  const want = norm(song && (song.title || song.name));
  if (!want || !rawLrc) return false;
  const ti = norm((String(rawLrc).match(/\[ti:([^\]]*)\]/) || [])[1]);
  if (ti && !(ti.includes(want) || want.includes(ti))) return true;
  // v0.9.6：标题对上再核歌手 [ar:]，同名不同唱也算串位
  const ar = norm((String(rawLrc).match(/\[ar:([^\]]*)\]/) || [])[1]);
  const wantAr = norm(song && song.artist);
  if (ti && ar && wantAr && !(ar.includes(wantAr) || wantAr.includes(ar))) return true;
  if (ti) return false;
  const first = (String(rawLrc).match(/\[\d+:\d+(?:\.\d+)?\]\s*([^\n]+)/) || [])[1] || "";
  const head = norm(first.split(/\s+-\s+|-(?=[^\s])/)[0]);
  return !!head && head.length >= 2 && !(head.includes(want) || want.includes(head)) && /-|：|:/.test(first);
}

/**
 * 官方歌词兜底（v0.5.9 新增）
 * c.y.qq.com fcg_query_lyric_new.fcg：有歌词、无翻译（翻译仍走 PlayLyricInfo）。
 * 失败返回 ""，不抛错。
 * @param {string} songmid
 * @returns {Promise<string>} LRC 文本，无歌词返回 ""
 */
async function fetchQQOfficialLyric(songmid) {
  try {
    const resp = await axios.get(
      "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg",
      {
        params: { songmid, format: "json", nobase64: 1, g_tk: 5381 },
        headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
        timeout: 8000,
      }
    );
    const lyric = (resp.data && resp.data.lyric) || "";
    return typeof lyric === "string" ? lyric : "";
  } catch (e) {
    return "";
  }
}

/**
 * 把 musicu AlbumSongList 的 songInfo 归一化成插件歌曲结构
 * songInfo 字段：id/mid/name/singer[{mid,name}]/album{mid,name}/interval
 * @param {object} si songInfo 对象
 * @returns {object | null}
 */
function normalizeMusicuAlbumSong(si) {
  if (!si || typeof si !== "object") return null;
  const singer = Array.isArray(si.singer)
    ? si.singer.map((s) => s && s.name).filter(Boolean).join(" / ")
    : "";
  const album = si.album && typeof si.album === "object" ? si.album : {};
  const songmid = String(si.mid || "");
  return {
    id: songmid || String(si.id || ""),
    songId: String(si.id || ""),
    platform: PLATFORM,
    title: si.name || "未知",
    artist: singer || "未知歌手",
    album: album.name || "",
    albumId: String(album.mid || ""),
    mediaId: String((si.file && si.file.media_mid) || songmid),
    duration: Number(si.interval || 0),
    artwork: buildCoverUrl(album.mid || ""),
  };
}

/**
 * 专辑歌曲官方兜底（v0.5.9 新增）
 * musicu.fcg music.musichallAlbum.AlbumSongList GetAlbumSongList。
 * 失败返回 null，不抛错。
 * @param {string} albumMid 专辑 mid
 * @param {number} begin 起始下标
 * @param {number} num 条数
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchQQAlbumSongsOfficial(albumMid, begin, num) {
  try {
    const resp = await axios.post(
      MUSICU_URL,
      {
        comm: { ct: 24, cv: 0, uin: 0 },
        req_0: {
          module: "music.musichallAlbum.AlbumSongList",
          method: "GetAlbumSongList",
          param: { albumMid, begin: begin || 0, num: num || 30, order: 2 },
        },
      },
      {
        headers: { "Content-Type": "application/json", Referer: "https://y.qq.com/", "User-Agent": UA },
        timeout: 8000,
      }
    );
    const d = (resp.data && resp.data.req_0 && resp.data.req_0.data) || {};
    const list = Array.isArray(d.songList) ? d.songList : [];
    const total = Number(d.totalNum || 0);
    const data = list.map((x) => normalizeMusicuAlbumSong(x.songInfo)).filter(Boolean);
    return {
      isEnd: total > 0 ? (begin || 0) + data.length >= total : data.length < (num || 30),
      data,
    };
  } catch (e) {
    return null;
  }
}


/**
 * 歌手歌曲官方直连（v0.8.0 新增）
 * musicu musichall.song_list_server GetSingerSongList，匿名可用。
 * songList[].songInfo 与专辑歌曲同构，含 file.media_mid。
 * @param {string} singerMid 歌手 mid
 * @param {number} begin 起始下标
 * @param {number} num 条数
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchQQArtistSongsOfficial(singerMid, begin, num) {
  const d = await callMusicu(
    "musichall.song_list_server",
    "GetSingerSongList",
    { singerMid, order: 1, begin: begin || 0, num: num || 20 },
    { cv: 4747474, ct: 24, uin: 0 },
    8000
  );
  if (!d || !Array.isArray(d.songList)) return null;
  const data = d.songList
    .map((x) => normalizeMusicuAlbumSong(x && x.songInfo))
    .filter((x) => x && x.id);
  const total = Number(d.totalNum || 0);
  return {
    isEnd: total > 0 ? (begin || 0) + data.length >= total : data.length < (num || 20),
    data,
  };
}

/**
 * 歌手专辑官方直连（v0.8.0 新增）
 * musicu music.musichallAlbum.AlbumListServer GetAlbumList，匿名可用。
 * albumList 字段：albumMid/albumName/singerName/publishDate。
 * @param {string} singerMid 歌手 mid
 * @param {number} begin 起始下标
 * @param {number} num 条数
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchQQArtistAlbumsOfficial(singerMid, begin, num) {
  const d = await callMusicu(
    "music.musichallAlbum.AlbumListServer",
    "GetAlbumList",
    {
      singerMid,
      order: 0,
      begin: begin || 0,
      num: num || 20,
      songNumTag: 0,
      singerID: 0,
    },
    { cv: 4747474, ct: 24, uin: 0 },
    8000
  );
  if (!d || !Array.isArray(d.albumList)) return null;
  const data = d.albumList.map(normalizeAlbum).filter((x) => x && x.id);
  const total = Number(d.total || 0);
  return {
    isEnd: total > 0 ? (begin || 0) + data.length >= total : data.length < (num || 20),
    data,
  };
}

/**
 * 榜单目录官方直连（v0.8.0 新增）
 * musicu musicToplist.ToplistInfoServer GetAll。返回分组结构与
 * getTopLists 原有形状一致，并保留 period 供详情接口使用。
 * @returns {Promise<Array | null>}
 */
async function fetchQQToplistDirectoryOfficial() {
  const d = await callMusicu(
    "musicToplist.ToplistInfoServer",
    "GetAll",
    {},
    { cv: 4747474, ct: 24, uin: 0 },
    8000
  );
  if (!d || !Array.isArray(d.group)) return null;
  const groups = d.group
    .map((group) => ({
      title: group.groupName || "QQ音乐榜单",
      data: (Array.isArray(group.toplist) ? group.toplist : [])
        .map((top) => {
          const cover = buildCoverUrl(
            top.frontPicUrl ||
              top.mbFrontPicUrl ||
              top.musichallPicUrl ||
              top.headPicUrl ||
              ""
          );
          return {
            id: String(top.topId),
            title: top.title || top.musichallTitle || "未知榜单",
            coverImg: cover,
            artwork: cover,
            description:
              top.intro ||
              (top.updateTime ? "更新于 " + top.updateTime : ""),
            period: top.period || "",
            _period: top.period || "",
          };
        })
        .filter((x) => x.id && x.id !== "undefined"),
    }))
    .filter((g) => g.data.length);
  return groups.length ? groups : null;
}

/**
 * 榜单详情官方直连（v0.8.0 新增）
 * musicu musicToplist.ToplistInfoServer GetDetail。接口只有 num
 * 没有 begin：第 N 页请求 num=100*N 后切出本页（榜单最多约 300 首，
 * 成本可接受）；songInfoList 含 file.media_mid。
 * @param {string|number} topid 榜单 id
 * @param {number} page 页码（每页 100 条）
 * @param {string} period 榜单期号（可空）
 * @returns {Promise<object | null>}
 */
async function fetchQQToplistDetailOfficial(topid, page, period) {
  const pageNo = page && page > 0 ? page : 1;
  const pageSize = 100;
  const want = pageNo * pageSize;
  let d = await callMusicu(
    "musicToplist.ToplistInfoServer",
    "GetDetail",
    { topid: Number(topid) || topid, num: want, period: period || "" },
    { cv: 4747474, ct: 24, uin: 0 },
    8000
  );
  // period 过期/不匹配时回空，清空 period 再试一次
  if ((!d || !Array.isArray(d.songInfoList) || !d.songInfoList.length) && period) {
    d = await callMusicu(
      "musicToplist.ToplistInfoServer",
      "GetDetail",
      { topid: Number(topid) || topid, num: want, period: "" },
      { cv: 4747474, ct: 24, uin: 0 },
      8000
    );
  }
  if (!d || !Array.isArray(d.songInfoList)) return null;
  const all = d.songInfoList
    .map((x) => normalizeMusicuAlbumSong(x))
    .filter((x) => x && x.id);
  const begin = (pageNo - 1) * pageSize;
  const data = all.slice(begin, begin + pageSize);
  const info = d.data || {};
  const total = Number(info.totalNum || 0);
  return {
    isEnd: total > 0 ? begin + data.length >= total : all.length < want,
    title: info.title || "",
    coverImg: buildCoverUrl(
      info.frontPicUrl || info.mbFrontPicUrl || info.musichallPicUrl || ""
    ),
    description: info.intro || "",
    period: info.period || period || "",
    data,
  };
}

/**
 * 歌单详情官方直连（v0.8.0 新增）
 * musicu music.srfDissInfo.aiDissInfo uniform_get_Dissinfo，
 * song_begin/song_num 真分页，不受旧 DissInfo 约 511 首上限。
 * songlist 条目与 songInfo 同构，含 file.media_mid。
 * @param {string|number} dissid 歌单 id
 * @param {number} begin 起始下标
 * @param {number} num 条数
 * @returns {Promise<object | null>}
 */
async function fetchQQPlaylistOfficial(dissid, begin, num) {
  const d = await callMusicu(
    "music.srfDissInfo.aiDissInfo",
    "uniform_get_Dissinfo",
    {
      disstid: Number(dissid) || dissid,
      userinfo: 1,
      tag: 1,
      orderlist: 1,
      song_begin: begin || 0,
      song_num: num || 30,
      onlysonglist: 0,
    },
    { cv: 4747474, ct: 24, uin: 0 },
    8000
  );
  if (!d || Number(d.code) !== 0 || !Array.isArray(d.songlist)) return null;
  const dir = d.dirinfo || {};
  const musicList = d.songlist
    .map((x) => normalizeMusicuAlbumSong(x))
    .filter((x) => x && x.id);
  const total = Number(dir.songnum || d.total_song_num || 0);
  return {
    title: dir.title || "",
    artist: dir.host_nick || (dir.creator && dir.creator.nick) || "",
    coverImg: buildCoverUrl(dir.picurl || dir.picurl2 || ""),
    description: dir.desc || "",
    total,
    isEnd:
      total > 0
        ? (begin || 0) + musicList.length >= total
        : musicList.length < (num || 30),
    musicList,
  };
}

/**
 * 导入歌单官方分页拉全量（v0.8.0 新增）
 * 先拉第一页拿总数，再分批并行拉其余页（每页 100 首、每批 5 页，
 * 上限 5000 首防失控）；任一页失败则整体返回 null 落回原有链路，
 * 不给用户残缺歌单。
 * @param {string|number} dissid 歌单 id
 * @returns {Promise<Array | null>}
 */
async function fetchQQPlaylistAllOfficial(dissid) {
  const pageSize = 100;
  const first = await fetchQQPlaylistOfficial(dissid, 0, pageSize);
  if (!first || !first.musicList.length) return null;
  const total = Math.min(first.total || first.musicList.length, 5000);
  if (first.musicList.length >= total) return first.musicList;
  const begins = [];
  for (let b = pageSize; b < total; b += pageSize) begins.push(b);
  const pages = [first.musicList];
  for (let i = 0; i < begins.length; i += 5) {
    const batch = begins.slice(i, i + 5);
    const results = await Promise.all(
      batch.map((b) => fetchQQPlaylistOfficial(dissid, b, pageSize))
    );
    for (const r of results) {
      if (!r || !r.musicList.length) return null;
      pages.push(r.musicList);
    }
  }
  return pages.flat();
}

/**
 * 单曲详情官方直连（v0.8.0 新增）
 * musicu music.pf_song_detail_svr get_song_detail_yqq，
 * track_info 含数字 id 与 file.media_mid。失败返回 null。
 * @param {string} songmid QQ songmid
 * @param {number} [timeout] 超时毫秒
 * @returns {Promise<object | null>} 归一化歌曲对象
 */
async function fetchQQSongDetailOfficial(songmid, timeout) {
  if (!songmid || /^\d+$/.test(String(songmid))) return null;
  const d = await callMusicu(
    "music.pf_song_detail_svr",
    "get_song_detail_yqq",
    { song_type: 0, song_mid: String(songmid) },
    { ct: 19, cv: 1859, uin: 0 },
    timeout || 5000
  );
  const track = d && d.track_info;
  if (!track || !track.mid || String(track.mid) !== String(songmid)) return null;
  return normalizeMusicuAlbumSong(track);
}

/**
 * 歌单详情官方兜底（v0.5.9 新增）
 * 旧 DissInfo fcg_ucc_getcdinfo_byids_cp：一次返回整张歌单（最多 511 首）。
 * 条目结构与 normalizeSong 兼容（songmid/songname/songid/interval/singer[]/albummid）。
 * 失败返回 null，不抛错。
 * @param {string|number} dissid 歌单 id
 * @returns {Promise<{title: string, artist: string, coverImg: string, description: string, musicList: Array} | null>}
 */
async function fetchQQDissInfoOfficial(dissid) {
  try {
    const resp = await axios.get(
      "https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg",
      {
        params: {
          type: 1, json: 1, utf8: 1, onlysong: 0, nosign: 1,
          disstid: dissid, g_tk: 5381, loginUin: 0, hostUin: 0,
          format: "json", inCharset: "utf8", outCharset: "utf-8",
          notice: 0, platform: "yqq.json", needNewCode: 0,
        },
        headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
        timeout: 8000,
      }
    );
    const cd = (resp.data && resp.data.cdlist && resp.data.cdlist[0]) || null;
    if (!cd || !Array.isArray(cd.songlist)) return null;
    return {
      title: cd.dissname || "",
      artist: (cd.creator && cd.creator.name) || "",
      coverImg: buildCoverUrl(cd.logo || cd.diss_cover || ""),
      description: cd.desc || "",
      musicList: cd.songlist.map(normalizeSong).filter(Boolean),
    };
  } catch (e) {
    return null;
  }
}

/**
 * 榜单详情官方兜底（v0.5.9 新增）
 * 旧榜单 fcg_v8_toplist_cp：条目在 songlist[].data（musicData），
 * 结构与 normalizeSong 兼容（songmid/songname/songid/interval/singer[]/albummid）。
 * 失败返回 null，不抛错。
 * @param {string|number} topid 榜单 id
 * @param {number} begin 起始下标
 * @param {number} num 条数
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchQQToplistOfficial(topid, begin, num) {
  try {
    const resp = await axios.get(
      "https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg",
      {
        params: {
          tpl: 3, page: "detail", type: "top", topid,
          song_begin: begin || 0, song_num: num || 100,
          g_tk: 5381, loginUin: 0, hostUin: 0, format: "json",
          inCharset: "utf8", outCharset: "utf-8", notice: 0,
          platform: "yqq.json", needNewCode: 0,
        },
        headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
        timeout: 8000,
      }
    );
    const list = Array.isArray(resp.data?.songlist) ? resp.data.songlist : [];
    const data = list.map((x) => normalizeSong(x.data)).filter(Boolean);
    return { isEnd: true, data };
  } catch (e) {
    return null;
  }
}

/**
 * 按标签拉歌单官方兜底（v0.5.9 新增）
 * fcg_get_diss_by_tag：categoryId 为标签 id，sin/ein 分页。
 * 条目结构与 normalizeSheet 兼容（dissid/dissname/imgurl/creator/song_cnt）。
 * 失败返回 null，不抛错。
 * @param {string|number} categoryId 标签 id
 * @param {number} page 页码（从 1 开始）
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchQQDissByTagOfficial(categoryId, page) {
  const pageNo = page || 1;
  const sin = (pageNo - 1) * 20;
  try {
    const resp = await axios.get(
      "https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg",
      {
        params: {
          picmid: 1, rnd: Math.random(), g_tk: 5381, loginUin: 0, hostUin: 0,
          format: "json", inCharset: "utf8", outCharset: "utf-8", notice: 0,
          platform: "yqq.json", needNewCode: 0,
          categoryId: categoryId || "10000000", sortId: 5, sin, ein: sin + 19,
        },
        headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
        timeout: 8000,
      }
    );
    const list = (resp.data?.data?.list) || [];
    const data = list.map(normalizeSheet).filter(Boolean);
    return { isEnd: data.length < 20, data };
  } catch (e) {
    return null;
  }
}

// 榜单列表内置兜底（v0.5.9 新增）：中转 top/category 挂了时用这组主榜单
// topId 为 QQ 音乐公开榜单 id，与旧榜单接口 fcg_v8_toplist_cp 兼容
const QQ_TOPLIST_FALLBACK = [
  {
    title: "巅峰榜",
    data: [
      { id: "4", title: "巅峰榜·流行指数", coverImg: "https://y.gtimg.cn/music/common/upload/test_order_channel_hitlist_con/1847681.png", artwork: "https://y.gtimg.cn/music/common/upload/test_order_channel_hitlist_con/1847681.png" },
      { id: "26", title: "热歌榜", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150820174743.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150820174743.jpg" },
      { id: "27", title: "新歌榜", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150820174831.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150820174831.jpg" },
      { id: "62", title: "飙升榜", coverImg: "https://y.gtimg.cn/music/common/upload/t_order_channel_hitlist_conf/1743216.png", artwork: "https://y.gtimg.cn/music/common/upload/t_order_channel_hitlist_conf/1743216.png" },
      { id: "3", title: "巅峰榜·欧美", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151215.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151215.jpg" },
      { id: "5", title: "巅峰榜·内地", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151407.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151407.jpg" },
      { id: "6", title: "巅峰榜·港台", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20141110193534.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20141110193534.jpg" },
      { id: "16", title: "巅峰榜·韩国", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151656.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151656.jpg" },
      { id: "17", title: "巅峰榜·日本", coverImg: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151730.jpg", artwork: "https://y.gtimg.cn/music/common/upload/iphone_order_channel/20150122151730.jpg" },
      { id: "28", title: "网络歌曲榜", coverImg: "https://y.gtimg.cn/music/common/upload/test_order_channel_hitlist_con/1219597.png", artwork: "https://y.gtimg.cn/music/common/upload/test_order_channel_hitlist_con/1219597.png" },
      { id: "36", title: "K歌金曲榜", coverImg: "https://y.gtimg.cn/music/common/upload/t_order_channel_hitlist_conf/34147.png", artwork: "https://y.gtimg.cn/music/common/upload/t_order_channel_hitlist_conf/34147.png" },
      { id: "32", title: "音乐人榜", coverImg: "https://y.gtimg.cn/music/common//upload/t_order_channel_hitlist_conf/52845.png", artwork: "https://y.gtimg.cn/music/common//upload/t_order_channel_hitlist_conf/52845.png" },
    ],
  },
];

// 推荐歌单标签内置兜底（v0.5.9 新增）：中转 songlist/category 挂了时用这组标签
// categoryId 为 QQ 音乐公开歌单分类 id，与 fcg_get_diss_by_tag 兼容
const QQ_SHEET_TAG_FALLBACK = {
  // v0.9.9：id 按 fcg_get_diss_tag_conf 官方分类表校正并逐个
  // 实测有数据。旧表 pinned 10000001~3/民谣9/轻音乐17/运动19
  // 已死（回 0 条），粤语169 实为日语、摇滚8 实为 R&B、电子11
  // 实为摇滚、说唱14 实为 DJ、工作21 实为爵士、旅行22 实为蓝调。
  pinned: [
    { id: "10000000", title: "热门" },
    { id: "136", title: "经典" },
    { id: "6", title: "流行" },
    { id: "165", title: "华语" },
  ],
  data: [
    {
      title: "语种",
      data: [
        { id: "165", title: "华语" },
        { id: "167", title: "欧美" },
        { id: "168", title: "韩语" },
        { id: "169", title: "日语" },
        { id: "166", title: "粤语" },
      ],
    },
    {
      title: "流派",
      data: [
        { id: "6", title: "流行" },
        { id: "11", title: "摇滚" },
        { id: "28", title: "民谣" },
        { id: "24", title: "电子" },
        { id: "153", title: "说唱" },
        { id: "15", title: "轻音乐" },
      ],
    },
    {
      title: "场景",
      data: [
        { id: "99", title: "运动" },
        { id: "101", title: "学习" },
        { id: "94", title: "工作" },
        { id: "81", title: "旅行" },
        { id: "78", title: "睡前" },
      ],
    },
  ],
};

// 风誰公共层：74520 令牌 / 登录 / 解析（构建时注入；依赖 axios、env、race.js 的冷却函数）
// 74520 作者 Yuyyy，原帖 https://linux.do/t/topic/3218803 ，第三方服务非自建。

// ---- 74520 解析兜底（v0.1.0 新增）----
// 74520（dl.74520.xyz）是带登录态的音乐解析服务：用社区共享的平台
// Cookie 池解析 QQ/网易云/酷狗的播放直链。实测（2026-11-23）：
// QQ 付费歌《最伟大的作品》320mp3 可解析；网易云 VIP 歌 exhigh（320k）
// 可解析；酷狗 VIP 歌四档全 404（非 VIP 可解析）。for_play=true 播放
// 解析不扣当日下载额度（100/天）。解析只靠登录会话 Cookie，
// 现需带首页发的 X-Client-Token（2026-12-13 起）。账号密码填在插件设置的 userVariables 里；
// 不填则本层静默跳过，不影响原有播放链。登录会话靠 Cookie：手机端
// 宿主网络层自动带，桌面版 1.0.2 插件 axios 是 Node 版无 Cookie 罐
// （2027-01-01 实查宿主源码 legacyPluginAxios），登录 Set-Cookie 会被
// 丢弃、解析恒 401。故插件手动捕获 Set-Cookie 并在后续请求回传，
// 手机端捕获不到时仍靠宿主自动带，互不影响。
const DL74520_BASE = "https://dl.74520.xyz";
const DL74520_LOGIN = DL74520_BASE + "/api/auth/login";
const DL74520_RESOLVE = DL74520_BASE + "/api/music/resolve";
const DL74520_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// 各平台档位键（实测）：QQ 用 320mp3/128mp3/flac；网易云用 exhigh（320k），
// 320mp3/128mp3 在网易云上会 404；酷狗用 320mp3/128mp3。
const DL74520_QUALITY = {
  qqmusic: { super: ["flac", "320mp3"], high: ["320mp3", "128mp3"], standard: ["320mp3", "128mp3"], low: ["128mp3"] },
  neteasemusic: { super: ["lossless", "exhigh"], high: ["exhigh", "standard"], standard: ["exhigh", "standard"], low: ["standard", "exhigh"] },
  kugou: { super: ["flac", "320mp3", "128mp3"], high: ["320mp3", "128mp3"], standard: ["320mp3", "128mp3"], low: ["128mp3"] },
};
let dl74520LoggedIn = false;
let dl74520LoginPromise = null;
// 74520 新增访问凭证（2026-12-13 实测）：首页 meta 里发 x-client-token，
// 登录/解析请求必须带 X-Client-Token 头，不带回 403「访问凭证无效」。
// 令牌短时有效：缓存复用，遇 403 强制刷新一次再重试。
let dl74520Token = "";
let dl74520TokenPromise = null;
// 手动 Cookie 罐（桌面版无罐时靠它保登录会话）：name -> value
let dl74520Cookies = {};
// 诊断透传（2027-01-01）：失败不再静默吞成「暂无音源」，把 74520 腿的
// 真因（账号错/令牌/超时/网络不通/限流）记下来，由 getMediaSource
// 拼进抛错信息，用户一看就知道卡在哪。成功即清。
let dl74520LastError = "";
let dl74520Stage = "";
let dl74520TokenNetFail = false; // 首页都连不上时别再打登录，诊断保留网络真因 // 当前进行阶段：取令牌/登录/解析；竞速 deadline 砍腿时报超时
let dl74520FailSongId = "";
let dl74520FailAt = 0;
const dl74520DiagBySong = {}; // 按歌存诊断快照，下一首成功/登录成功不清
// 桌面宿主吞抛错（adapter 只 console.warn、播放失败默认 500ms 自动跳歌、
// 无 toast），诊断须留痕：记下失败歌 id，getLyric 首行带出，用户回点
// 这首歌在歌词页就能看见真因；成功解析即清。
function noteDl74520Failure(songId) {
  dl74520FailSongId = String(songId || "");
  dl74520FailAt = Date.now();
  const d = dl74520Diag() || "74520 链未在时限内返回（卡在取令牌/登录/解析某阶段，网络慢或到 dl.74520.xyz 不通）";
  if (dl74520FailSongId) dl74520DiagBySong[dl74520FailSongId] = { diag: d, at: dl74520FailAt };
  try { console.error("[风誰诊断] 播放失败：" + d); } catch (e) {}
}
function dl74520LyricPrefix(songId) {
  const rec = dl74520DiagBySong[String(songId || "")];
  if (!rec || Date.now() - rec.at > 10 * 60 * 1000) return "";
  return "[00:00.00]风誰诊断（上次播放失败原因）：" + rec.diag + "\n";
}
function dl74520IsDesktop() {
  try {
    if (typeof env !== "undefined" && env.os) return env.os !== "android";
    if (typeof process !== "undefined" && process.platform) return process.platform !== "android";
  } catch (e) {}
  return false;
}
function dl74520Diag() {
  if (dl74520LastError) return dl74520LastError;
  if (dl74520Stage) return dl74520Stage + "超时未返回（网络慢或到 dl.74520.xyz 不通）";
  return "";
}
function dl74520ServerMsg(e) {
  try {
    const d = e && e.response && e.response.data;
    const m = d && (d.message || d.msg || d.error);
    return m ? String(m).slice(0, 40) : "";
  } catch (err) {
    return "";
  }
}
// 把 axios 错误分类成人话：stage 如「74520 登录」
function dl74520Classify(e, stage) {
  const status = e && e.response && e.response.status;
  const code = (e && e.code) || "";
  const msg = String((e && e.message) || "");
  if (code === "ECONNABORTED" || /timeout/i.test(msg)) {
    return stage + "超时（网络慢或到 dl.74520.xyz 不通）";
  }
  if (!status) return stage + "网络不通（到 dl.74520.xyz 连不上" + (code ? "，" + code : "") + "）";
  const serverMsg = dl74520ServerMsg(e);
  const suffix = serverMsg ? "：" + serverMsg : "";
  if (status === 401) return stage + "401（账号或密码错误/会话失效）" + suffix;
  if (status === 403) return stage + "403（访问令牌无效）" + suffix;
  if (status === 429) return stage + "429（被限流，冷却 60 秒）" + suffix;
  if (status === 404) return stage + "404（该档位无源）" + suffix;
  return stage + "失败 HTTP " + status + suffix;
}

function captureDl74520Cookies(res) {
  try {
    const h = (res && res.headers) || {};
    const sc = h["set-cookie"] || h["Set-Cookie"];
    // 数组形态直接用；字符串形态仅桌面解析（安卓靠宿主罐，避免覆盖）。
    let lines = sc;
    if (typeof sc === "string") {
      if (!dl74520IsDesktop()) return;
      lines = sc.split(/,(?=\s*[^;=]+?=)/);
    }
    if (!Array.isArray(lines)) return;
    for (const line of lines) {
      const pair = String(line).split(";")[0].trim();
      const eq = pair.indexOf("=");
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value) dl74520Cookies[name] = value;
        else delete dl74520Cookies[name];
      }
    }
  } catch (e) {}
}

function dl74520CookieHeader() {
  const parts = Object.keys(dl74520Cookies).map((k) => k + "=" + dl74520Cookies[k]);
  return parts.length ? parts.join("; ") : "";
}

async function fetchDl74520Token(force) {
  if (dl74520Token && !force) return dl74520Token;
  if (dl74520TokenPromise && !force) return dl74520TokenPromise;
  dl74520TokenPromise = (async () => {
    dl74520Stage = "74520 取令牌";
    try {
      // 桌面首试不设 UA（Electron/Node 默认头，浏览器能开而 App 连不上时
      // 多为自定义 UA 被上游拦），失败再带 UA+Accept 重试；安卓顺序相反，
      // 健康路径零额外请求，只在失败时多一次重试，不负优化。
      const desktop = dl74520IsDesktop();
      const variants = desktop
        ? [{ headers: { Accept: "text/html" } }, { headers: { "User-Agent": DL74520_UA, Accept: "text/html" }, responseType: "text" }]
        : [{ headers: { "User-Agent": DL74520_UA }, responseType: "text" }, { headers: { Accept: "text/html" } }];
      let lastErr = null;
      for (const v of variants) {
        try {
          const res = await axios.get(DL74520_BASE + "/", Object.assign({ timeout: 6000, withCredentials: true }, v));
          captureDl74520Cookies(res);
          const html = typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");
          const m = html.match(/name="x-client-token"\s+content="([^"]+)"/);
          if (m && m[1]) { dl74520Token = m[1]; dl74520TokenNetFail = false; lastErr = null; break; }
          lastErr = new Error("no-token");
        } catch (e) { lastErr = e; }
      }
      if (!dl74520Token) {
        dl74520TokenNetFail = !!(lastErr && !(lastErr.response && lastErr.response.status));
        dl74520LastError = lastErr && lastErr.message === "no-token"
          ? "74520 首页没发访问令牌（上游可能改版）"
          : dl74520Classify(lastErr, "74520 取令牌");
      }
    } catch (e) {
      dl74520TokenNetFail = true;
      dl74520LastError = dl74520Classify(e, "74520 取令牌");
    } finally {
      dl74520Stage = "";
    }
    return dl74520Token;
  })();
  const t = await dl74520TokenPromise;
  dl74520TokenPromise = null;
  return t;
}

async function dl74520Headers(forceToken) {
  const token = await fetchDl74520Token(forceToken);
  const headers = dl74520IsDesktop() ? { Referer: DL74520_BASE + "/" } : { "User-Agent": DL74520_UA, Referer: DL74520_BASE + "/" };
  if (token) headers["X-Client-Token"] = token;
  const cookie = dl74520CookieHeader();
  if (cookie) headers["Cookie"] = cookie;
  return headers;
}

function getDl74520Creds() {
  const unwrap = (v) => String((v && typeof v === "object" ? v.value : v) || "").trim();
  try {
    if (typeof env !== "undefined") {
      const sources = [];
      if (env.getUserVariables) sources.push(env.getUserVariables() || {});
      if (env.userVariables) sources.push(env.userVariables || {});
      for (const vars of sources) {
        const account = unwrap(vars.dl74520_account);
        const password = unwrap(vars.dl74520_password);
        if (account && password) return { account, password };
      }
    }
  } catch (e) {}
  return null;
}

async function dl74520Login() {
  if (legCooling("dl74520")) {
    dl74520LastError = "74520 被限流冷却中（60 秒内不再打）";
    return false;
  }
  if (dl74520LoggedIn) return true;
  if (dl74520LoginPromise) return dl74520LoginPromise;
  dl74520LoginPromise = (async () => {
    const creds = getDl74520Creds();
    if (!creds) {
      dl74520LastError = "74520 未填账号（插件设置里填账号密码）";
      return false;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        dl74520Stage = "74520 登录";
        const loginHeaders = await dl74520Headers(attempt > 0);
        if (!dl74520Token && dl74520TokenNetFail) return false; // 首页不通，登录必 403，别覆盖网络诊断
        const res = await axios.post(
          DL74520_LOGIN,
          { account: creds.account, password: creds.password },
          { timeout: 8000, headers: loginHeaders, withCredentials: true }
        );
        captureDl74520Cookies(res);
        if (res && res.status === 200) {
          dl74520LoggedIn = true;
          dl74520LastError = "";
          return true;
        }
        dl74520LastError = "74520 登录失败 HTTP " + ((res && res.status) || "?");
        return false;
      } catch (e) {
        captureDl74520Cookies(e && e.response);
        // 429 限流：74520 腿冷却 60 秒，不再打
        if (httpStatusOf(e) === 429) {
          coolLeg("dl74520");
          dl74520LastError = dl74520Classify(e, "74520 登录");
          return false;
        }
        // 403 = 访问令牌过期，刷新令牌重试一次；其余失败直接认输
        if (e && e.response && e.response.status === 403 && attempt === 0) {
          dl74520Token = "";
          continue;
        }
        dl74520LastError = dl74520Classify(e, "74520 登录");
        return false;
      } finally {
        dl74520Stage = "";
      }
    }
    return false;
  })();
  const ok = await dl74520LoginPromise;
  dl74520LoginPromise = null;
  if (!ok) dl74520LoggedIn = false;
  return ok;
}

// 74520 解析：返回 {url, headers} 或 null；失败原因记进 dl74520LastError
// 透传给抛错信息（不再静默）。
// platform: qqmusic / neteasemusic / kugou；quality: low/standard/high/super。
// 注意：74520 解析返回的是整首直链（不给试听），不做 HEAD 验大小——
// 酷狗 320mp3 档实际可能只给 128k 体积，HEAD 验大小会误判成试听。
// 两档音质并行开火（2027-01-01）：旧版串行逐档试，网络慢时两档各耗
// 一轮超时、竞速 deadline 先砍腿；并行后优先取首选档结果，次选兜底。
async function resolveDl74520Url(platform, songId, quality, extra) {
  if (legCooling("dl74520")) {
    dl74520LastError = "74520 被限流冷却中（60 秒内不再打）";
    return null;
  }
  if (!getDl74520Creds()) {
    dl74520LastError = "74520 未填账号（插件设置里填账号密码）";
    return null;
  }
  const map = DL74520_QUALITY[platform] || DL74520_QUALITY.qqmusic;
  const keys = map[quality] || map.standard;
  if (!(await dl74520Login())) return null;

  // 单档尝试：403 刷令牌重登重试一次，401 重登重试一次，429 冷却停打
  async function attempt(q) {
    let tokenRetried = false;
    let authRetried = false;
    for (;;) {
      try {
        dl74520Stage = "74520 解析";
        const body = {
          platform,
          song_id: String(songId),
          quality: q,
          format: "mp3",
          title: (extra && extra.title) || "audio",
          author: (extra && extra.author) || "",
          for_play: true,
        };
        // media_mid 必须是真 strMediaMid，等于 song_id 的是 songmid 冒充，不传（QQ 0.8.4 修复点）
        if (extra && extra.mediaMid && extra.mediaMid !== String(songId)) body.media_mid = extra.mediaMid;
        const res = await axios.post(DL74520_RESOLVE, body, { timeout: 8000, headers: await dl74520Headers(false), withCredentials: true });
        captureDl74520Cookies(res);
        const d = res && res.data;
        const inner = (d && d.data) || {};
        const url = inner.url || inner.audio_url || d.url || d.audio_url || "";
        if (url) return { url, headers: {} };
        return { error: "74520 解析无直链（" + q + " 档上游没给源）" };
      } catch (e) {
        captureDl74520Cookies(e && e.response);
        const status = e && e.response && e.response.status;
        if (status === 429) {
          coolLeg("dl74520");
          return { error: dl74520Classify(e, "74520 解析") };
        }
        if (status === 403 && !tokenRetried) {
          tokenRetried = true;
          dl74520Token = "";
          dl74520LoggedIn = false;
          if (await dl74520Login()) continue;
          return { error: dl74520LastError || dl74520Classify(e, "74520 解析") };
        }
        if (status === 401 && !authRetried) {
          authRetried = true;
          dl74520LoggedIn = false;
          if (await dl74520Login()) continue;
          return { error: dl74520LastError || dl74520Classify(e, "74520 解析") };
        }
        return { error: dl74520Classify(e, "74520 解析") };
      } finally {
        dl74520Stage = "";
      }
    }
  }

  const results = await Promise.all(keys.map((q) => attempt(q)));
  for (const r of results) {
    if (r && r.url) {
      dl74520LastError = "";
      delete dl74520DiagBySong[String(songId)];
      if (dl74520FailSongId === String(songId)) dl74520FailSongId = "";
      return r;
    }
  }
  // 诊断取首选档的失败原因（最能代表这首歌的真实卡点）
  dl74520LastError = (results[0] && results[0].error) || "74520 解析失败（原因未知）";
  return null;
}

module.exports = {
  platform: PLATFORM,
  author: "风誰",
  version: "0.9.12",
  description:
    "风誰制作 · QQ音乐二开专用版（原版中转 + 评论补全 + 搜索翻页，仅供个人使用）",
  cacheControl: "no-cache",
  // v0.9.6：primaryKey 只认 id。mediaId 搜索时=songmid、详情后=
  // 真 media_mid 会变，进主键会让 App 的封面/歌词缓存身份中途
  // 漂移（封面空白/歌词串位嫌疑），与其余三平台统一只认 id。
  primaryKey: ["id"],
  supportedSearchType: ["music", "album", "artist", "sheet"],
  hints: {
    importMusicSheet: [
      "支持 QQ 音乐歌单/专辑分享链接或歌单 ID，例如 https://y.qq.com/n/ryqq/playlist/8075336924",
    ],
    importMusicItem: [
      "支持 QQ 音乐单曲分享链接或 songmid，例如 https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV",
    ],
  },

  // 74520 解析账号（v0.6.0 新增）：填 dl.74520.xyz 的账号密码，播放时
  // 本平台拿不到链接就走 74520 解析（QQ 付费歌 320k 可解析）。
  // 不填也能用，只是没有这层兜底。账号密码只存在本机插件设置里。
  userVariables: [
    {
      key: "dl74520_account",
      name: "74520 账号",
      title: "74520 账号",
      hint: "未填写：输入 74520 账号（手机号或邮箱），填了才启用 74520 解析",
    },
    {
      key: "dl74520_password",
      name: "74520 密码",
      title: "74520 密码",
      type: "password",
      hint: "未填写：输入 74520 密码，只存本机",
    },
  ],

  /**
   * 多类型搜索
   * @param {string} keyword    关键字
   * @param {number} pageNo     页码
   * @param {string} searchType music / album / artist / sheet
   */
  async search(keyword, pageNo, searchType) {
    // 74520 预热：搜歌时后台取令牌+登录，不阻塞搜索结果
    dl74520Login().catch(() => {});
    const page = pageNo || 1;
    // v0.8.6：只走官方 shc 搜索（死中转竞速腿摘除，不再陪跑；
    // 歌单搜索走官方分类歌单按词匹配）。官方结果已补
    // 封面（400ms 上限）+ 原唱重排。
    const fb = await searchOfficialQQ(keyword, page, searchType);
    if (fb && Array.isArray(fb.data) && fb.data.length) {
      if ((searchType || "music") === "music") prewarmQQVkeys(fb.data[0]);
      return fb;
    }
    return { isEnd: true, data: [] };
  },

  /**
   * 获取播放地址
   * 注意：如果传入的 id 是纯数字（说明是 songId 而非 songmid），
   * 需要先调 resolveSongBySongId 转成 songmid 再请求
   * @param {{id: string, mediaId?: string, title?: string}} song
   * @param {string} quality 音质档位
   */
  async getMediaSource(song, quality) {
    // v0.5.7：空歌曲对象直接报干净错误，不抛 TypeError
    if (!song || !song.id) {
      throw new Error("无法获取播放链接，请稍后重试");
    }
    let songmid = song.id;
    let mediaId = song.mediaId;

    // 数字 id = songId，需要转换
    if (/^\d+$/.test(String(songmid))) {
      const resolved = await resolveSongBySongId(song);
      if (!resolved) {
        throw new Error("无法解析歌曲ID，请稍后重试");
      }
      songmid = resolved.songmid;
      mediaId = resolved.mediaId || songmid;
    }

    const headers = { Referer: "https://y.qq.com/", "User-Agent": UA };
    const cacheKey = "qq:" + songmid + ":" + (quality || "standard");

    // T4：缓存命中直接返回（只缓存已验过是整首的链接）
    const hit = getCachedMediaUrl(cacheKey);
    if (hit) return hit;
    // T4：在途去重——同歌同音质同时只取一次
    const pending = mediaInflight.get(cacheKey);
    if (pending) return pending;

    const task = (async () => {
      // v0.6.2：中转只调 1 次，跟原版一样——通了就秒播，不通立刻走兜底，
      // 不重试、不等。兜底全部 3 秒超时，整条链最坏 20 秒内一定有结果。
      // v0.7.4：Meting 已删；链路现为中转 1 次 → 74520 → 抛错。
      // v0.7.5：发中转的同时启动 74520 登录（已登录复用会话），
      // hedge 到时解析不用再等登录；无账号时直接返回 false，不发请求、不阻塞。
      // v0.7.6：新增 vkey 直连腿，与中转同时开火，第一条验过是整首的胜出。
      dl74520Login().catch(() => {});

      // v0.8.4：mediaId 缺失或等于 songmid（官方搜索常态）时，并行解析
      // 真 media_mid 供三腿共用；与竞速同时开火、带缓存，不串行拖慢起播。
      // 解析不到为空串，74520 腿省略 media_mid，绝不传 songmid 冒充。
      const mediaMidPromise = (mediaId && mediaId !== songmid)
        ? Promise.resolve(mediaId)
        : resolveQQMediaMid(songmid).catch(() => "");

      // T1 腿 V：QQ 官方 vkey 直连（v0.7.6 新增），与 vkeys 同时开火，
      // 第一条验过是整首的胜出；匿名回空 purl 时返回 null，不阻塞其它腿
      const firstMid = (mediaId && mediaId !== songmid) ? mediaId : songmid;
      const vkeyLeg = (async () => {
        if (legCooling("vkey")) return null;
        try {
          const first = await fetchQQVkeyUrl(songmid, firstMid, quality, song.duration);
          if (first) return first;
          const trueMid = await mediaMidPromise;
          if (trueMid && trueMid !== firstMid) {
            return await fetchQQVkeyUrl(songmid, trueMid, quality, song.duration);
          }
          return null;
        } catch (e) {
          return null;
        }
      })();

      // T1 腿 A：vkeys（v0.8.5 替换已死的 ws.suol.cc 中转腿），与
      // vkey 同时开火；URL 过试听黑名单 + HEAD 验大小才算胜出。
      // 响应 {code:0,data:{url,kbps,songMID}}，url 为 QQ CDN 直链。
      const vkeysLeg = (async () => {
        if (legCooling("vkeys")) return null;
        const tier = VKEYS_QUALITY_MAP[quality] || VKEYS_QUALITY_MAP.standard;
        try {
          const response = await axios.get(
            "https://api.vkeys.cn/music/tencent/song/link",
            {
              params: { mid: songmid, quality: tier.q },
              headers: { "User-Agent": UA },
              timeout: 2500, // v0.9.7 4000→2500：vkeys 故障时不拖失败判定/降档
            }
          );
          const body = response.data;
          // v0.9.6 身份门禁：vkeys 回包 songMID 必须等于请求 songmid，
          // 池子串回别首时体积门禁拦不住（整首也过），直接拒绝。
          const retMid = body && body.data && (body.data.songMID || body.data.songmid || body.data.mid);
          if (retMid && String(retMid) !== String(songmid)) return null;
          const url = body && body.code === 0 && body.data && body.data.url;
          // v0.8.7：风控码 110001 计真实失败；code 0 清零（哪怕
          // 试听被拒）；其它业务码（无版权等）不计数不清零。
          // v0.8.8：110000「HTTP客户端异常」与 110001 同为账号池
          // 故障（2026-12-16《董小姐》两码交替实测），一并计数。
          if (body && (body.code === 110001 || body.code === 110000)) vkeysFailStreak++;
          else if (body && body.code === 0) vkeysFailStreak = 0;
          // code!==0 或无 url：不重试，直接靠其它腿
          if (!url || typeof url !== "string") return null;
          if (isTrialAudioUrl(url)) return null;
          // HEAD 验大小（kw 0.3.5 fail-closed 同款，单次 1.5s 不重试
          // 免拖慢竞速）：已知时长按码率折算（回包 kbps 优先，降档
          // 时不误杀整首；无 kbps 用档位码率），<0.5×期望判试听；
          // 时长未知下限 500KB；探不到长度当试听丢弃，不放行。
          let len = 0;
          try {
            const head = await axios.head(url, {
              headers,
              timeout: 1500,
              maxRedirects: 5,
            });
            len = Number(head.headers && head.headers["content-length"]) || 0;
          } catch (e) {
            len = 0;
          }
          // v0.9.9：HEAD 探不到时 Range 兜底（与 vkey 腿一致），
          // 部分 CDN 对 HEAD 回 403/无长度，整首不该被误杀。
          if (!len) {
            try {
              const r = await axios.get(url, {
                headers: Object.assign({}, headers, { Range: "bytes=0-0" }),
                timeout: 1500,
                maxRedirects: 5,
                responseType: "arraybuffer",
              });
              const m = String((r.headers && r.headers["content-range"]) || "").match(/\/(\d+)\s*$/);
              len = m ? Number(m[1]) || 0 : 0;
            } catch (e) {
              len = 0;
            }
          }
          if (!len) return null;
          const dur = Number(song.duration) || 0;
          if (dur > 0) {
            const kbpsRaw = parseFloat(body.data.kbps); // 回包形如 "128kbps"
            const kbps = kbpsRaw > 0 ? kbpsRaw : tier.kbps;
            const expected = dur * kbps * 128; // kbps→字节/秒：kbps×1000/8
            if (len < expected * 0.5) return null;
          } else if (len < 500 * 1024) {
            return null;
          }
          return { url: url.replace(/^http:\/\/([^/]*\.qq\.com)\//i, "https://$1/"), headers };
        } catch (e) {
          // 429 限流冷却 60 秒；400 等业务错只打 1 次不重试
          if (httpStatusOf(e) === 429) coolLeg("vkeys");
          else if (isLegDeathError(e)) vkeysFailStreak++;
          return null;
        }
      })();

      // v0.9.4 UCommon 官方腿：600ms hedge，快腿全空立即开火，
      // 健康时不加请求、不拖慢起播。
      const ucommonLeg = new Promise((resolve) => {
        let fired = false;
        const fire = async () => {
          if (fired) return;
          fired = true;
          if (legCooling("ucommon")) return resolve(null);
          try {
            let r = await fetchQQUCommonUrl(songmid, firstMid, quality, song.duration);
            if (!r) {
              const trueMid = await mediaMidPromise;
              if (trueMid && trueMid !== firstMid) {
                r = await fetchQQUCommonUrl(songmid, trueMid, quality, song.duration);
              }
            }
            resolve(r);
          } catch (e) { resolve(null); }
        };
        setTimeout(fire, 600);
        Promise.all([vkeyLeg, vkeysLeg]).then(([a, b]) => { if (!a && !b) fire(); });
      });

      // T1 腿 B：74520 解析，700ms hedge——vkey/vkeys 若快速回整首则不触发
      // v0.7.0：74520 解析兜底——本平台拿不到链接时走 74520 解析同平台同首歌
      // （QQ 付费歌 320k 可解析；不填账号时静默跳过，直接报干净错误）
      // 已删：Meting（无 VIP 且在退化）、酷狗跨平台（74520 已覆盖同平台 VIP）
      // v0.8.7 自动版：两条快腿都连续失败>=2 时 hedge=0 立即
      // 开火；两腿提前都回空也立即触发，不干等 hedge 剩余时间
      // （74520 本就会在 700ms 触发，不多打请求）。
      let hedgeTimer = null;
      let dlFired = false;
      const dlLeg = new Promise((resolve) => {
        const fireDl = async () => {
          if (dlFired) return;
          dlFired = true;
          if (hedgeTimer) clearTimeout(hedgeTimer);
          try {
            const trueMediaMid = await mediaMidPromise;
            const dl = await resolveDl74520Url("qqmusic", songmid, quality, {
              title: song.title,
              author: song.artist,
              mediaMid: (trueMediaMid && trueMediaMid !== songmid) ? trueMediaMid : "",
            });
            resolve(dl || null);
          } catch (e) {
            resolve(null);
          }
        };
        hedgeTimer = setTimeout(
          fireDl,
          vkeyFailStreak >= 2 && vkeysFailStreak >= 2 ? 0 : 700
        );
        Promise.all([vkeyLeg, vkeysLeg]).then(([a, b]) => {
          if (!a && !b) fireDl();
        });
      });

      // T1：第一条带有效 URL 的胜出；全局 deadline 20s（给 74520 腿留足）
      const winner = await raceMediaLegs([vkeyLeg, vkeysLeg, ucommonLeg, dlLeg], 9000);
      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (winner && winner.url) {
        setCachedMediaUrl(cacheKey, winner);
        return winner;
      }
      noteDl74520Failure(songmid);
      throw new Error("无法获取播放链接，请稍后重试" + (dl74520Diag() ? "；" + dl74520Diag() : ""));
    })();

    mediaInflight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      mediaInflight.delete(cacheKey);
    }
  },

  /**
   * 获取歌曲详情（v0.5.14 新增）。
   * 按官方插件协议，播放时软件会调这个方法补全搜索结果里缺失的信息，
   * 点名举例就是封面图。之前四个插件里只有 QQ 没有这个方法：
   * 搜索结果若无封面（如中转返回缺 albummid），播放时没有任何地方补封面，
   * 播放页只剩占位图——0.5.12/0.5.13 只改了封面 URL 的协议和 host，
   * 字段本身是空的就无从改起。v0.8.0 先按 songmid 调 musicu
   * 单曲详情补封面/标题/歌手/专辑/时长/songId/mediaId，失败再
   * 落回 fcg_play_single_song 取 album.mid；取不到就回填原有
   * 封面，不抛错、不阻塞播放。
   */
  async getMusicInfo(song) {
    const songmid = song && song.id;
    const fallback =
      buildCoverUrl((song && song.artwork) || "") ||
      buildCoverUrl((song && song.albumId) || "");
    if (!songmid) return { artwork: fallback };
    // v0.9.6：已有封面立即回填，不等详情接口（原串行等最长 5 秒，
    // 手机上详情慢/失败时播放页封面一直空白）。mediaId/duration
    // 缺失由 getMediaSource 并行解析，不阻塞封面。
    if (fallback) return { artwork: fallback };
    const detail = await fetchQQSongDetailOfficial(songmid, 3000);
    if (detail && detail.artwork) {
      return {
        artwork: detail.artwork,
        title: detail.title,
        artist: detail.artist,
        album: detail.album,
        albumId: detail.albumId,
        duration: detail.duration,
        songId: detail.songId,
        mediaId: detail.mediaId,
      };
    }
    try {
      const response = await axios.get(
        "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg",
        {
          params: { songmid, format: "json" },
          headers: { Referer: "https://y.qq.com/" },
          timeout: 3000,
        }
      );
      const d = (response.data && response.data.data && response.data.data[0]) || null;
      // 只认同 mid，绝不拿第一条冒充（串封面）
      const albumMid = d && String(d.mid || "") === String(songmid) && d.album && d.album.mid;
      if (albumMid) return { artwork: buildCoverUrl(albumMid) };
    } catch (e) {
      // 取不到封面不阻塞播放，回填原有封面
    }
    return { artwork: fallback };
  },

  /**
   * 获取 LRC 歌词
   * 同样需要把数字 songId 转成 songmid
   * v0.5.9：中转 lyric 失败时走官方 fcg_query_lyric_new 兜底（有歌词、无翻译）；
   * 翻译仍走 PlayLyricInfo；全失败返回 {rawLrc:""}，不抛错（用户无感）。
   */
  async getLyric(song) {
    if (!song || !song.id) {
      return { rawLrc: "" };
    }
    let songmid = song.id;
    if (/^\d+$/.test(String(songmid))) {
      const resolved = await resolveSongBySongId(song);
      if (!resolved || !resolved.songmid) return { rawLrc: "" };
      songmid = resolved.songmid;
    }
    // v0.8.6：官方歌词与翻译并行。v0.9.6：翻译等待封顶 1500ms，
    // 原 Promise.all 等翻译最长 8 秒，期间 App 还显示上一首歌词
    // （《只为你着迷》显示《把回忆拼好给你》嫌疑）；原文先到先回。
    const transP = fetchQQTranslation(songmid).catch(() => "");
    let rawLrc = await fetchQQOfficialLyric(songmid);
    if (rawLrc && qqLyricTitleMismatch(rawLrc, song)) {
      rawLrc = await fetchQQOfficialLyric(songmid);
      if (!rawLrc || qqLyricTitleMismatch(rawLrc, song)) return { rawLrc: "" };
    }
    if (!rawLrc) {
      return { rawLrc: "" };
    }
    const translation = await Promise.race([
      transP,
      new Promise((resolve) => setTimeout(() => resolve(""), 1500)),
    ]);
    const out = { rawLrc: dl74520LyricPrefix(song.id) + rawLrc };
    if (translation && !qqLyricTitleMismatch(translation, song)) {
      out.translation = translation;
    }
    return out;
  },

  /**
   * 获取歌曲评论（v0.5.0 新增，原版没有这个方法）
   *
   * MusicFree 评论区调的就是这个方法，返回 { isEnd, data: [] }，
   * 每条评论是 { id, nickName, avatar, comment, like, createAt, location }。
   *
   * 注意：中转站也有 path=comment，但不分页（pagenum 传 0 和 1
   * 返回同一批），所以评论这里直连 QQ 官方评论接口
   * c.y.qq.com/base/fcgi-bin/fcg_global_comment_h5.fcg
   * （biztype=1 为歌曲，topid 为数字 songId，cmd=8 取评论）。
   * 第一页（pagenum=0）先放热门评论再接普通评论；翻页按 pagenum 接着拉。
   * v0.5.9：官方失败时走中转 comment 兜底（第一页，无翻页）；全失败返回空，不抛错。
   *
   * @param {{songId?: string, id?: string, title?: string, name?: string}} musicItem 歌曲对象
   * @param {number} page 页码（从 1 开始）
   */
  async getMusicComments(musicItem, page) {
    // v0.5.7：空对象直接返回空，不抛 TypeError
    if (!musicItem) {
      return { isEnd: true, data: [] };
    }
    const songId = await resolveNumericSongId(musicItem);
    if (!songId) {
      return { isEnd: true, data: [] };
    }
    const pageNo = page && page > 0 ? page : 1;
    const pagenum = pageNo - 1;
    const pagesize = 20;
    const params = {
      g_tk: "5381",
      loginUin: "0",
      hostUin: "0",
      format: "json",
      inCharset: "utf8",
      outCharset: "utf-8",
      notice: "0",
      platform: "yqq.json",
      needNewCode: "0",
      cid: "205360772",
      reqtype: "2",
      biztype: "1",
      topid: songId,
      cmd: "8",
      needmusiccrit: "0",
      pagenum: String(pagenum),
      pagesize: String(pagesize),
      lasthotcommentid: "",
      domain: "qq.com",
      ct: "24",
      cv: "10101010",
    };
    const query = Object.keys(params)
      .map(function (k) {
        return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
      })
      .join("&");
    // 主路：官方评论接口
    try {
      const response = await axios.get(
        "https://c.y.qq.com/base/fcgi-bin/fcg_global_comment_h5.fcg?" + query,
        {
          headers: {
            Referer: "https://y.qq.com/",
            "User-Agent": UA,
          },
          timeout: 10000,
        }
      );
      const data = response.data || {};
      if (data.code === 0) {
        const commentObj = data.comment || {};
        const hotObj = data.hot_comment || {};
        const total = Number(commentObj.commenttotal || 0);
        let list = [];
        // 第一页先放热门评论
        if (pageNo === 1 && Array.isArray(hotObj.commentlist)) {
          list = list.concat(hotObj.commentlist.map(formatQQComment));
        }
        if (Array.isArray(commentObj.commentlist)) {
          list = list.concat(commentObj.commentlist.map(formatQQComment));
        }
        // 去重（热门评论也可能出现在普通列表里）
        const seen = {};
        const deduped = [];
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (c.id != null && !seen[c.id]) {
            seen[c.id] = true;
            deduped.push(c);
          }
        }
        // v0.5.4：滤掉内容为空的评论（疑似图片/表情类评论，昵称头像在、内容空白）
        const filtered = deduped.filter(
          (c) => c.comment && String(c.comment).trim() !== ""
        );
        const got = (commentObj.commentlist || []).length;
        return {
          isEnd: total > 0 ? pageNo * pagesize >= total : got < pagesize,
          data: filtered,
        };
      }
    } catch (e) {
      // 官方失败，落到中转兜底
    }
    return { isEnd: true, data: [] };
  },

  /**
   * 获取专辑详情（专辑下所有歌曲）
   * v0.5.9：主路中转 album/songs（带重试），失败时走 musicu AlbumSongList 兜底。
   * @param {{albumId?: string, id?: string, title?: string, artist?: string}} album
   */
  async getAlbumInfo(album) {
    if (!album) return { isEnd: true, albumItem: {}, musicList: [] };
    const albumMid = album.albumId || album.id;
    // musicu AlbumSongList 官方直连（songInfo 归一化，封面/时长齐全）
    const fb = await fetchQQAlbumSongsOfficial(albumMid, 0, 100);
    if (fb && fb.data.length) {
      return {
        isEnd: fb.isEnd,
        albumItem: {
          id: String(albumMid),
          platform: PLATFORM,
          title: album.title || "未知专辑",
          artist: album.artist || "",
          // v0.9.9：补封面（原 albumItem 无 artwork，专辑页占位）
          artwork: buildCoverUrl(album.artwork || albumMid || ""),
          coverImg: buildCoverUrl(album.artwork || albumMid || ""),
          description: "共 " + fb.data.length + " 首",
        },
        musicList: fb.data,
      };
    }
    return { isEnd: true, albumItem: {}, musicList: [] };
  },

  /**
   * 获取歌单详情：分页拉取歌单内歌曲
   * v0.8.0：主路 musicu uniform_get_Dissinfo 官方分页，失败时
   * 静默落回中转 songlist（带重试），再失败走旧 DissInfo 兜底
   * （一次返回整张歌单，首翻页 isEnd=true；翻页无更多数据）。
   * @param {{id: string, title?: string, coverImg?: string, artwork?: string}} sheet
   * @param {number} page 页码（每页 30 条）
   */
  async getMusicSheetInfo(sheet, page) {
    if (!sheet || !sheet.id) return { isEnd: true, sheetItem: {}, musicList: [] };
    const begin = ((page || 1) - 1) * 30;
    const official = await fetchQQPlaylistOfficial(sheet.id, begin, 30);
    if (official && official.musicList.length) {
      return {
        isEnd: official.isEnd,
        sheetItem: {
          id: String(sheet.id),
          platform: PLATFORM,
          title: official.title || sheet.title || "未知歌单",
          artist: official.artist || "",
          coverImg: official.coverImg || sheet.coverImg,
          artwork: official.coverImg || sheet.artwork,
          description:
            official.description ||
            (official.total ? "共 " + official.total + " 首" : ""),
        },
        musicList: official.musicList,
      };
    }
    // 兜底：旧 DissInfo（一次返回整张歌单；只给首翻页）
    if ((page || 1) === 1) {
      const fb = await fetchQQDissInfoOfficial(sheet.id);
      if (fb && fb.musicList.length) {
        return {
          isEnd: true,
          sheetItem: {
            id: String(sheet.id),
            platform: PLATFORM,
            title: fb.title || sheet.title || "未知歌单",
            artist: fb.artist || "",
            coverImg: fb.coverImg || sheet.coverImg,
            artwork: fb.coverImg || sheet.artwork,
            description: fb.description || "",
          },
          musicList: fb.musicList,
        };
      }
    }
    return { isEnd: true, sheetItem: { id: String(sheet.id), platform: PLATFORM, title: sheet.title || "未知歌单" }, musicList: [] };
  },

  /**
   * 获取歌手作品
   * v0.5.6：改按 total_song/total_album 算 isEnd，不再写死 true。
   * v0.8.0：主路 musicu 歌手歌曲/专辑官方模块（匿名可用，推翻
   * 旧“需登录”结论）；官方失败时静默落回中转，再失败走官方
   * 搜歌/搜专辑按歌手名过滤兜底。
   * @param {{id: string, _singerMid?: string, artist?: {id: string}, name?: string}} artist 歌手对象
   * @param {number} page 页码
   * @param {string} category "album" 拉专辑，其他拉歌曲
   */
  async getArtistWorks(artist, page, category) {
    if (!artist) return { isEnd: true, data: [] };
    const singerMid =
      artist._singerMid || artist.id || (artist.artist && artist.artist.id) || "";
    if (!singerMid) {
      return { isEnd: true, data: [] };
    }
    const pageNo = page || 1;
    const pageSize = 20;
    const name = artist.name || artist.title || "";

    if (category === "album") {
      const officialAlbums = await fetchQQArtistAlbumsOfficial(
        singerMid,
        (pageNo - 1) * pageSize,
        pageSize
      );
      if (officialAlbums && officialAlbums.data.length) {
        return officialAlbums;
      }
      // 兜底：官方搜专辑按歌手名过滤
      if (name) {
        const fb = await searchOfficialQQ(name, pageNo, "album");
        if (fb && fb.data.length) {
          const mine = fb.data.filter((a) => String(a.artist || "") === name);
          return { isEnd: fb.isEnd, data: mine.length ? mine : fb.data };
        }
      }
      return { isEnd: true, data: [] };
    }

    const officialSongs = await fetchQQArtistSongsOfficial(
      singerMid,
      (pageNo - 1) * pageSize,
      pageSize
    );
    if (officialSongs && officialSongs.data.length) {
      return officialSongs;
    }
    // 兜底：官方搜歌按歌手名过滤
    if (name) {
      const fb = await searchOfficialQQ(name, pageNo, "music");
      if (fb && fb.data.length) {
        const mine = fb.data.filter(
          (s) => String(s.artist || "").split(" / ")[0].trim() === name.trim()
        );
        return { isEnd: fb.isEnd, data: mine.length ? mine : fb.data };
      }
    }
    return { isEnd: true, data: [] };
  },

  /**
   * 获取歌手详情（v0.5.6 新增，原版没有）
   * 中转 singer/songs 自带 singer_brief（简介）+ singer_info.fans（粉丝数），
   * 再拉热门歌曲（musicList）与专辑（albumList）。接口失败时返回原对象
   * 兜底，不抛错，避免阻塞歌手页。
   * v0.5.9：中转失败时走官方搜歌手 + 搜歌拼热门歌曲兜底（简介/粉丝无官方
   * 匿名接口，降级、可接受）。
   * @param {{id?: string, _singerMid?: string, name?: string, avatar?: string, artist?: {id?: string}}} artistItem 歌手对象
   */
  async getArtistInfo(artistItem) {
    if (!artistItem) return {};
    const singerMid =
      artistItem._singerMid || artistItem.id || (artistItem.artist && artistItem.artist.id) || "";
    if (!singerMid) {
      return artistItem || {};
    }
    try {
      const [officialSongs, officialAlbums] = await Promise.all([
        fetchQQArtistSongsOfficial(singerMid, 0, 10),
        fetchQQArtistAlbumsOfficial(singerMid, 0, 10),
      ]);
      const songs = (officialSongs && officialSongs.data) || [];
      const albums = (officialAlbums && officialAlbums.data) || [];
      const name = artistItem.name || artistItem.title || "";
      if (name && (songs.length || albums.length)) {
        const avatar =
          artistItem.avatar ||
          artistItem.artwork ||
          "https://y.gtimg.cn/music/photo_new/T001R300x300M000" +
            singerMid +
            ".jpg";
        return {
          id: String(singerMid),
          platform: PLATFORM,
          name,
          title: name,
          artist: name,
          avatar,
          artwork: avatar,
          fans: 0,
          description: artistItem.description || "",
          musicList: songs.slice(0, 10),
          albumList: albums.slice(0, 10),
          _singerMid: String(singerMid),
        };
      }
    } catch (e) {
      // 官方模块失败，落到官方搜索兜底
    }
    // 兜底：官方搜歌手（头像）+ 搜歌（热门歌曲）
    const name = artistItem.name || artistItem.title || "";
    if (name) {
      try {
        const [artistsRes, songsRes] = await Promise.all([
          searchOfficialQQ(name, 1, "artist"),
          searchOfficialQQ(name, 1, "music"),
        ]);
        const found = (artistsRes && artistsRes.data && artistsRes.data[0]) || null;
        const songs = (songsRes && songsRes.data) || [];
        const mine = songs.filter(
          (s) => String(s.artist || "").split(" / ")[0].trim() === name.trim()
        );
        return {
          id: String((found && found.id) || singerMid),
          platform: PLATFORM,
          name: (found && found.name) || name,
          title: (found && found.name) || name,
          artist: (found && found.name) || name,
          avatar: (found && found.avatar) || artistItem.avatar || artistItem.artwork || "",
          artwork: (found && found.avatar) || artistItem.avatar || artistItem.artwork || "",
          fans: 0,
          description: artistItem.description || "",
          musicList: (mine.length ? mine : songs).slice(0, 10),
          albumList: [],
          _singerMid: String((found && found.id) || singerMid),
        };
      } catch (e) {
        // 兜底也失败，返回原对象
      }
    }
    return artistItem;
  },

  /**
   * 导入单曲
   * 支持两种输入：
   *   1. https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV → 抽出 songmid
   *   2. 纯 songmid 字符串（10~20 位字母数字）
   * v0.8.0：先用 musicu 单曲详情把占位元信息（"QQ音乐歌曲"）补成
   * 真标题/歌手/专辑/封面/mediaId，失败落回 fcg_play_single_song；
   * 全失败仍返回占位，不抛错。
   * @param {string} input
   */
  async importMusicItem(input) {
    const text = String(input == null ? "" : input).trim();
    if (!text) {
      return null;
    }
    // 匹配 songDetail 路径里的 songmid，或退化匹配任意 10~20 位字母数字串
    const match =
      text.match(/songDetail[/=]([0-9A-Za-z]{10,20})/) ||
      text.match(/\b([0-9A-Za-z]{10,20})\b/);
    if (!match) {
      return null;
    }
    const songmid = match[1];
    const placeholder = {
      id: songmid,
      mediaId: songmid,
      platform: PLATFORM,
      title: "QQ音乐歌曲",
      artist: "",
      artwork: "",
    };
    // 补真元信息：musicu 单曲详情优先（失败落回旧接口/占位，不抛错）
    const detail = await fetchQQSongDetailOfficial(songmid, 8000);
    if (detail && detail.id) {
      return {
        id: detail.id,
        songId: detail.songId,
        mediaId: detail.mediaId,
        platform: PLATFORM,
        title: detail.title || "QQ音乐歌曲",
        artist: detail.artist || "",
        album: detail.album || "",
        albumId: detail.albumId || "",
        duration: detail.duration || 0,
        artwork: detail.artwork || "",
      };
    }
    try {
      const response = await axios.get(
        "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg",
        {
          params: { songmid, format: "json" },
          headers: { Referer: "https://y.qq.com/" },
          timeout: 8000,
        }
      );
      const d = (response.data?.data || [])[0];
      if (d && d.mid) {
        const singer = Array.isArray(d.singer)
          ? d.singer.map((s) => s && s.name).filter(Boolean).join(" / ")
          : "";
        const album = d.album && typeof d.album === "object" ? d.album : {};
        return {
          id: String(d.mid),
          songId: String(d.id || ""),
          mediaId: String((d.file && d.file.media_mid) || d.mid),
          platform: PLATFORM,
          title: d.name || "QQ音乐歌曲",
          artist: singer || "",
          album: album.name || "",
          albumId: String(album.mid || ""),
          duration: Number(d.interval || 0),
          artwork: buildCoverUrl(album.mid || ""),
        };
      }
    } catch (e) {
      // 补元信息失败，返回占位
    }
    return placeholder;
  },

  /**
   * 导入歌单 / 专辑
   * 通过多组正则识别输入是歌单 ID（纯数字）还是专辑 mid（字母数字）
   * 支持的 URL 形式：
   *   - /playlist/8075336924
   *   - /taoge.html?id=8075336924
   *   - /songlist/8075336924
   *   - /albumDetail/0039MnYb0qxYhV
   *   - /album.html?albumId=0039MnYb0qxYhV
   * 兜底：纯数字当歌单 ID，纯字母数字当专辑 mid
   * @param {string} input
   */
  async importMusicSheet(input) {
    const text = String(input == null ? "" : input).trim();
    if (!text) {
      return null;
    }

    let albumMid = null;
    let sheetId = null;

    // 一连串正则尝试匹配各种 URL 形式
    let m = text.match(/playlist[/=](\d{6,})/);
    if (m) sheetId = m[1];

    m = text.match(/taoge\.html[^#]*\bid=(\d{6,})/);
    if (m) sheetId = m[1];

    m = text.match(/songlist[/=](\d{6,})/);
    if (m) sheetId = m[1];

    m = text.match(/albumDetail[/=]([0-9A-Za-z]{10,20})/);
    if (m) albumMid = m[1];

    m = text.match(/album\.html[^#]*\balbumId=([0-9A-Za-z]{10,20})/);
    if (m) albumMid = m[1];

    // 兜底：没有明确 URL 标识时按格式推断
    if (!albumMid && !sheetId) {
      const numMatch = text.match(/\d{6,}/);
      const midMatch = text.match(/[0-9A-Za-z]{10,20}/);
      if (midMatch && !numMatch) {
        albumMid = midMatch[0];
      } else if (numMatch) {
        sheetId = numMatch[0];
      }
    }

    if (!albumMid && !sheetId) {
      return null;
    }

    // 走歌单接口
    if (sheetId) {
      // v0.8.0：官方 uniform_get_Dissinfo 分页拉全量（突破旧约 511 首上限）
      const officialAll = await fetchQQPlaylistAllOfficial(sheetId);
      if (officialAll && officialAll.length) {
        return officialAll;
      }
      // v0.5.9 兜底：旧 DissInfo（一次返回整张歌单）
      const fb = await fetchQQDissInfoOfficial(sheetId);
      if (fb && fb.musicList.length) {
        return fb.musicList;
      }
      return null;
    }

    // 走专辑接口
    // v0.5.9 兜底：musicu AlbumSongList
    const fb = await fetchQQAlbumSongsOfficial(albumMid, 0, 100);
    if (fb && fb.data.length) {
      return fb.data;
    }
    return null;
  },

  /**
   * 榜单分组列表
   * v0.8.0：主路 musicu ToplistInfoServer GetAll 官方目录；
   * 失败静默落回中转 top/category，再失败用内置主榜单兜底。
   */
  async getTopLists() {
    const official = await fetchQQToplistDirectoryOfficial();
    if (official && official.length) {
      return official;
    }
    // 兜底：内置主榜单
    return QQ_TOPLIST_FALLBACK;
  },

  /**
   * 榜单详情：拉取榜单内歌曲（每页 100 条）
   * v0.8.0：主路 musicu ToplistInfoServer GetDetail 官方详情；
   * 失败静默落回中转 top，再失败走旧 fcg_v8_toplist_cp 兜底。
   * @param {{id: string|number, title?: string, coverImg?: string, description?: string, period?: string, _period?: string}} top
   * @param {number} page 页码
   */
  async getTopListDetail(top, page) {
    if (!top) return { isEnd: true, topListItem: {}, musicList: [] };
    const official = await fetchQQToplistDetailOfficial(
      top.id || 4,
      page || 1,
      top._period || top.period || ""
    );
    if (official && official.data.length) {
      return {
        isEnd: official.isEnd,
        topListItem: {
          id: String(top.id),
          platform: PLATFORM,
          title: official.title || top.title || "QQ音乐榜单",
          coverImg: official.coverImg || top.coverImg || "",
          artwork: official.coverImg || top.artwork || top.coverImg || "",
          description: official.description || top.description || "",
          period: official.period || top.period || "",
          _period: official.period || top._period || "",
        },
        musicList: official.data,
      };
    }
    // 兜底：旧 fcg_v8_toplist_cp（首翻页 100 条）
    if ((page || 1) === 1) {
      const fb = await fetchQQToplistOfficial(top.id || 4, 0, 100);
      if (fb && fb.data.length) {
        return {
          isEnd: true,
          topListItem: {
            id: String(top.id),
            platform: PLATFORM,
            title: top.title || "QQ音乐榜单",
            coverImg: top.coverImg || "",
            description: top.description || "",
          },
          musicList: fb.data,
        };
      }
    }
    return { isEnd: true, topListItem: { id: String(top.id || ""), platform: PLATFORM, title: top.title || "QQ音乐榜单" }, musicList: [] };
  },

  /**
   * 推荐歌单的分类标签
   * 调用 songlist/category，第一组作为 pinned（置顶标签），其余作为分组
   * 后端没有 pinned 时用 "热门" 兜底
   * v0.5.9：中转失败时用内置标签兜底。
   */
  async getRecommendSheetTags() {
    // 中转 songlist/category 已死摘除，内置标签即现行行为
    return QQ_SHEET_TAG_FALLBACK;
  },

  /**
   * 按标签拉取推荐歌单
   * v0.5.9：中转失败时走 fcg_get_diss_by_tag 兜底。
   * @param {{id?: string}} tag 标签对象
   * @param {number} page 页码（每页 20 条）
   */
  async getRecommendSheetsByTag(tag, page) {
    const categoryId = (tag && tag.id) || "10000000";
    // 兜底：fcg_get_diss_by_tag
    const fb = await fetchQQDissByTagOfficial(categoryId, page || 1);
    if (fb) return fb;
    return { isEnd: true, data: [] };
  },
};
