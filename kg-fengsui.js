/**
 * kg-fengsui.js — 风誰·酷狗 插件 v0.8.11
 * 风誰制作，仅供个人使用。二开自 Z·酷狗原版（wenshao 原作，
 * Super Z 反编译），原作者致谢保留。74520 解析兜底为第三方服务，
 * 作者 Yuyyy（https://linux.do/t/topic/3218803）。
 * 变更历史见仓库 CHANGELOG.md。公共层（竞速/冷却/缓存/74520/试听
 * 黑名单）由 shared/ 构建注入，模板见 kg-fengsui.template.js。
 * v0.8.10（2027-01-01）：74520 诊断加固——失败真因透传抛错、
 * 两档并行、超时放宽、竞速 deadline 12s→20s。
 * v0.8.9（2027-01-01）：桌面+安卓双端深度自查小修——搜歌竞速
 * 相关性优先（mobilecdn 先回但不沾关键词时等 complexsearch，
 * 防《桥边姑娘 这世界好冰冷》被原唱版抢答）、歌手/榜单 hash
 * 统一小写、榜单保留 album/privilege、时长未知短歌不再被
 * 2MB 门禁误杀、歌手兜底不串无关歌、歌单导入分页拉全、
 * 每日推荐空壳下线（中转已死、详情恒空）、歌词原文/翻译
 * 共用同一候选、老 Hermes 不支持的 \p{L} 正则换显式区间、
 * unescape 换手写 UTF-8、评论头像转 https、专辑搜索走 https、
 * mobilecdn 请求统一 UA、getMusicInfo 缺封面时搜同首补全。
 * v0.8.1（2026-12-25）：补推荐歌单分类（复用官方歌单搜索，
 * 零新依赖）；播放/搜索链未动。
 * v0.8.0（2026-12-20）：瘦身第三台，公共层抽取+头日志外移，
 * 只动结构不动行为；签名/dfid/KRC 私有逻辑原样保留。
 */
const axios = require("axios");
const CryptoJS = require("crypto-js");
const bigInt = require("big-integer");

// v0.7.4：原中转 ws.suol.cc 解析被撤已死，BASE_URL/API
// 摘除；callKgProxy 改立即认输桩（见下）。

// 酷狗官方移动端接口（歌手信息用，中转只会搜歌）
// singer/search、singer/info、singer/song、singer/album 均无需登录
const KG_MOBILE = "http://mobilecdn.kugou.com/api/v3";

// 播放时需要带上的 UA 与 Referer
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/134.0 Safari/537.36";

/** 图片地址统一转 https（v0.4.3：中转给 http，实测 https 也通，转 https 更稳妥） */
function toHttps(u) {
  return String(u || "").replace("http://", "https://");
}

// ------------------------------------------------------------------
// KRC 歌词解密（v0.4.4 新增）：酷狗官方歌词接口的 KRC 文件里含翻译，
// 但它是加密压缩过的。解开它才能拿到翻译。
//
// 格式（公开实现对照验证）：文件以 "krc1" 开头（4 字节），后面是
// XOR 加密过的 zlib 数据。XOR 密钥 16 字节 "@Gaw^2tGQ61-ÎÒni"
// （字节 [0x40,0x47,0x61,0x77,0x5e,0x32,0x74,0x47,0x51,0x36,
// 0x31,0x2d,0xce,0xd2,0x6e,0x69]）。
// 注意：之前用的密钥后 4 字节是错的（0xce,0x32,0x2a,0x3f），
// 所以前 12 字节能对上 zlib 头、后面却解不开——密钥错在第 13~16 位。
// 解开后是 KRC 文本，翻译在 [language:...] 段里（base64 的 JSON，
// 取 type 为 1 的那一项，lyricContent 的每一行对应一句歌词的翻译）。
// 宿主环境没有 zlib，所以这里自带一个纯 JS 的 DEFLATE 解压器（RFC 1951）。
// ------------------------------------------------------------------

/** KRC 的 XOR 密钥（16 字节） */
const KRC_KEY = [
  0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
  0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
];

/** base64 解码（不依赖环境自带 atob，自己实现才稳妥） */
function krcB64Decode(str) {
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

/** DEFLATE 解压（RFC 1951，纯 JS 实现；输入是去掉 zlib 头的原始 deflate 流） */
function krcInflate(data) {
  const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const LEN_EXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const DIST_EXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  let pos = 0;
  let bitBuf = 0;
  let bitCnt = 0;
  function bits(n) {
    while (bitCnt < n) {
      bitBuf |= data[pos++] << bitCnt;
      bitCnt += 8;
    }
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return v;
  }
  // 按码长建规范 Huffman 表
  function build(lengths) {
    let maxBits = 0;
    for (const l of lengths) if (l > maxBits) maxBits = l;
    const blCount = new Array(maxBits + 1).fill(0);
    for (const l of lengths) if (l) blCount[l]++;
    const nextCode = new Array(maxBits + 1).fill(0);
    let code = 0;
    for (let b = 1; b <= maxBits; b++) {
      code = (code + blCount[b - 1]) << 1;
      nextCode[b] = code;
    }
    const table = Object.create(null);
    for (let i = 0; i < lengths.length; i++) {
      const len = lengths[i];
      if (len) {
        table[len + ":" + nextCode[len]] = i;
        nextCode[len]++;
      }
    }
    return { table, maxBits };
  }
  function decode(huff) {
    let code = 0;
    let len = 0;
    for (;;) {
      code = (code << 1) | bits(1);
      len++;
      const sym = huff.table[len + ":" + code];
      if (sym !== undefined) return sym;
      if (len > huff.maxBits) throw new Error("bad huffman code");
    }
  }
  const out = [];
  for (;;) {
    const bfinal = bits(1);
    const btype = bits(2);
    if (btype === 0) {
      // 存储块：对齐到字节边界，直接抄
      bitBuf = 0;
      bitCnt = 0;
      const len = data[pos] | (data[pos + 1] << 8);
      pos += 4;
      for (let i = 0; i < len; i++) out.push(data[pos++]);
    } else {
      let litHuff;
      let distHuff;
      if (btype === 1) {
        // 固定 Huffman 表
        const litLen = new Array(288).fill(0);
        for (let i = 0; i < 144; i++) litLen[i] = 8;
        for (let i = 144; i < 256; i++) litLen[i] = 9;
        for (let i = 256; i < 280; i++) litLen[i] = 7;
        for (let i = 280; i < 288; i++) litLen[i] = 8;
        litHuff = build(litLen);
        distHuff = build(new Array(30).fill(5));
      } else if (btype === 2) {
        // 动态 Huffman 表
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const clLen = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) clLen[order[i]] = bits(3);
        const clHuff = build(clLen);
        const total = hlit + hdist;
        const lengths = new Array(total).fill(0);
        let i = 0;
        while (i < total) {
          const sym = decode(clHuff);
          if (sym < 16) {
            lengths[i++] = sym;
          } else if (sym === 16) {
            const rep = bits(2) + 3;
            const prev = lengths[i - 1];
            for (let j = 0; j < rep; j++) lengths[i++] = prev;
          } else if (sym === 17) {
            const rep = bits(3) + 3;
            for (let j = 0; j < rep; j++) lengths[i++] = 0;
          } else {
            const rep = bits(7) + 11;
            for (let j = 0; j < rep; j++) lengths[i++] = 0;
          }
        }
        litHuff = build(lengths.slice(0, hlit));
        distHuff = build(lengths.slice(hlit));
      } else {
        throw new Error("bad btype " + btype);
      }
      for (;;) {
        const sym = decode(litHuff);
        if (sym === 256) break; // 块结束
        if (sym < 256) {
          out.push(sym);
        } else {
          const li = sym - 257;
          const len = LEN_BASE[li] + bits(LEN_EXT[li]);
          const dsym = decode(distHuff);
          const dist = DIST_BASE[dsym] + bits(DIST_EXT[dsym]);
          for (let j = 0; j < len; j++) out.push(out[out.length - dist]);
        }
      }
    }
    if (bfinal) break;
  }
  return new Uint8Array(out);
}

/** 把 Uint8Array 按 UTF-8 解成字符串（不依赖 TextDecoder，自己实现才稳妥） */
function krcUtf8Decode(bytes) {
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

/** 解开 KRC（输入是下载接口返回的 base64 content），返回 KRC 文本 */
function krcDecode(b64) {
  const raw = krcB64Decode(b64);
  if (raw[0] !== 0x6b || raw[1] !== 0x72 || raw[2] !== 0x63 || raw[3] !== 0x31) {
    throw new Error("bad krc1 magic");
  }
  const body = raw.slice(4);
  const xored = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) xored[i] = body[i] ^ KRC_KEY[i % 16];
  // zlib 包：2 字节头 + deflate 流 + 4 字节校验，跳过头 2 字节解 deflate
  const text = krcInflate(xored.slice(2));
  return krcUtf8Decode(text).replace(/^\uFEFF/, "");
}

/** 从解开的 KRC 文本里提取翻译，拼成带时间戳的 LRC 串（与原歌词行一一对应） */
function krcExtractTranslation(krcText) {
  const m = krcText.match(/\[language:([^\]]+)\]/);
  if (!m) return "";
  let lang;
  try {
    lang = JSON.parse(krcUtf8Decode(krcB64Decode(m[1])));
  } catch (e) {
    return "";
  }
  const trans = (lang.content || []).find((e) => e.type === 1);
  if (!trans || !trans.lyricContent) return "";
  const rows = trans.lyricContent;
  const starts = [];
  const re = /^\[(\d+),(\d+)\]/gm;
  let mm;
  while ((mm = re.exec(krcText)) !== null) starts.push(+mm[1]);
  const out = [];
  rows.forEach((row, i) => {
    const t = (row || []).join("").trim();
    if (t && starts[i] !== undefined) {
      const ms = starts[i];
      const min = String(Math.floor(ms / 60000)).padStart(2, "0");
      const sec = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
      const cs = String(Math.floor((ms % 1000) / 10)).padStart(2, "0");
      out.push("[" + min + ":" + sec + "." + cs + "]" + t);
    }
  });
  return out.join("\n");
}

/**
 * 音质映射：把宿主统一的音质档位转成酷狗后端识别的字符串
 */
const QUALITY_MAP = {
  super: "flac",
  high: "320",
  standard: "128",
  low: "128",
};

/**
 * 把后端返回的歌曲原始对象归一化成 MusicFree 通用结构
 * 处理点：
 *   1. title 可能是 "歌手 - 歌名" 形式，需要拆分
 *   2. title 末尾可能带 .mp3 / .flac 等扩展名，去掉
 *   3. 字段名兼容：name / filename / artist / singer / cover / pic
 * @param {object} raw 后端原始歌曲对象
 * @returns {object} 归一化后的歌曲对象
 */
function normalizeSong(raw) {
  let title = String(raw.name || raw.filename || "未知歌曲").trim();
  let artist = raw.artist || raw.singer || "";

  // 拆 "歌手 - 歌名"
  const splitMatch = title.match(/^(.+?)\s*-\s*(.+)$/);
  if (splitMatch && (splitMatch[1].trim() === artist || !artist)) {
    if (!artist) {
      artist = splitMatch[1].trim();
    }
    title = splitMatch[2].trim();
  }

  // 去掉文件扩展名
  title = title.replace(/\.(mp3|flac|wav|m4a|aac|ogg|ape)$/i, "");

  return {
    id: String(raw.id || "").toLowerCase(),
    platform: "风誰·酷狗",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album: raw.album || "",
    artwork: toHttps(raw.cover || raw.pic),
    // v0.4.5：中转给的 duration 是毫秒，MusicFree 协议要秒，统一转秒
    duration: Math.floor((raw.duration || 0) / 1000),
    // v0.7.0：中转若带专辑 id/权益就透传给官方播放腿，没有也不影响
    // （官方 v5/url 只给 hash 也能取链，实测通过）
    _albumId: String(raw.album_id || raw.albumId || ""),
    _albumAudioId: String(raw.album_audio_id || raw.albumAudioId || ""),
    _privilege: Number(raw.privilege) || 0,
  };
}

/**
 * 把酷狗歌手搜索结果归一化成 MusicFree IArtistItem
 * 歌手搜索只给 singername + singerid，没有头像，头像在 getArtistInfo /
 * 搜索批量补头像时再填（失败留空）。
 * @param {object} raw {singername, singerid}
 * @returns {object} IArtistItem
 */
function formatKugouArtist(raw) {
  const name = raw.singername || "未知歌手";
  return {
    id: String(raw.singerid || ""),
    platform: "风誰·酷狗",
    name,
    title: name,
    avatar: "",
    artwork: "",
    description: "",
    _singerId: String(raw.singerid || ""),
  };
}

/**
 * 把酷狗歌手作品接口的歌曲归一化（filename 是 "歌手 - 歌名"）
 * singer/song 返回的字段与中转搜索不同：hash 是主键，duration 已是秒。
 * @param {object} raw singer/song 的歌曲对象
 * @param {string} fallbackArtist 歌手名（filename 里没歌手时用）
 * @returns {object} 归一化后的歌曲对象
 */
function normalizeKugouSingerSong(raw, fallbackArtist) {
  let title = String(raw.filename || raw.songname || "未知歌曲").trim();
  let artist = fallbackArtist || "";
  const splitMatch = title.match(/^(.+?)\s*-\s*(.+)$/);
  if (splitMatch) {
    if (!artist) artist = splitMatch[1].trim();
    title = splitMatch[2].trim();
  }
  title = title.replace(/\.(mp3|flac|wav|m4a|aac|ogg|ape)$/i, "");
  // v0.8.3：封面在 trans_param.union_cover（带 {size} 占位），
  // 此前写死空串致歌手页歌曲全无封面、播放页也不补（2026-12-27 巡查实测 0/20）
  const cover =
    (raw.trans_param && raw.trans_param.union_cover) || raw.imgurl || "";
  return {
    id: String(raw.hash || "").toLowerCase(),
    platform: "风誰·酷狗",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album: raw.album_name || "",
    artwork: toHttps(String(cover).replace("{size}", "240")),
    duration: Math.floor(Number(raw.duration) || 0),
    _albumId: String(raw.album_id || ""),
    _albumAudioId: String(raw.album_audio_id || ""),
    _privilege: Number(raw.privilege) || 0,
  };
}

/**
 * 酷狗官方 singer/info 只拉头像（搜索批量补头像用）
 * 失败返回 ""，不抛错。
 * @param {string|number} singerId 酷狗 singerid
 * @returns {Promise<string>} 头像 URL（https），失败返回 ""
 */
async function fetchKugouSingerAvatar(singerId) {
  try {
    const response = await axios.get(KG_MOBILE + "/singer/info", {
      params: { singerid: singerId },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 8000,
    });
    const img = response.data && response.data.data && response.data.data.imgurl;
    // imgurl 里带 {size} 占位符，换成 240 才是真实地址
    return toHttps((img || "").replace("{size}", "240"));
  } catch (e) {
    return "";
  }
}

// ============== 兜底接口（v0.4.8 新增，用户无感标准） ==============
// 中转挂了时走官方接口，失败静默换路、全失败返回空、不抛错。
// 兜底返回的数据格式与主路一致（封面/时长/字段齐全）。

/** 去掉官方搜索返回里的 <em> 高亮标签 */
function stripEm(str) {
  return String(str || "").replace(/<\/?em>/gi, "");
}

/** 标题归一化（不用 \p{L}：老 Hermes RN<0.75 不支持 Unicode
 * 属性转义，正则字面量会 SyntaxError 致整插件加载失败） */
function kgNormTitle(x) {
  return String(x || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, "");
}

/**
 * 把 complexsearch 的歌曲归一化（v0.7.0 官方搜歌主腿）
 * 字段：FileHash / FileName（“歌手 - 歌名”）/ SingerName / AlbumName /
 * AlbumID / MixSongID（即 album_audio_id）/ Duration（秒）/ Privilege /
 * Image（带 {size} 占位符）。额外带 _albumId/_albumAudioId/_privilege
 * 供官方播放腿用（宿主会把歌曲对象原样传回）。
 */
function normalizeComplexKugouSong(raw) {
  let title = stripEm(raw.SongName || raw.FileName || "").trim();
  let artist = stripEm(raw.SingerName || "");
  const splitMatch = title.match(/^(.+?)\s*-\s*(.+)$/);
  if (splitMatch && (splitMatch[1].trim() === artist || !artist)) {
    if (!artist) artist = splitMatch[1].trim();
    title = splitMatch[2].trim();
  }
  title = title.replace(/\.(mp3|flac|wav|m4a|aac|ogg|ape)$/i, "");
  return {
    id: String(raw.FileHash || "").toLowerCase(),
    platform: "风誰·酷狗",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album: stripEm(raw.AlbumName || ""),
    artwork: toHttps((raw.Image || raw.AlbumImage || "").replace("{size}", "240")),
    duration: Math.floor(Number(raw.Duration) || 0), // 官方搜索给的已是秒
    _albumId: String(raw.AlbumID || ""),
    _albumAudioId: String(raw.MixSongID || raw.Audioid || ""),
    _privilege: Number(raw.Privilege) || 0,
  };
}

/**
 * 把 mobilecdn 的歌曲归一化（v0.7.0 官方搜歌第二腿 / 专辑歌曲）
 * 字段：hash / filename（“歌手 - 歌名”）/ singername / album_name /
 * album_id / album_audio_id / duration（秒）/ privilege；
 * 封面在 trans_param.union_cover（带 {size} 占位符）。
 */
function normalizeMobileCdnKugouSong(raw) {
  let title = stripEm(raw.songname || raw.filename || "").trim();
  let artist = stripEm(raw.singername || "");
  const splitMatch = title.match(/^(.+?)\s*-\s*(.+)$/);
  if (splitMatch && (splitMatch[1].trim() === artist || !artist)) {
    if (!artist) artist = splitMatch[1].trim();
    title = splitMatch[2].trim();
  }
  title = title.replace(/\.(mp3|flac|wav|m4a|aac|ogg|ape)$/i, "");
  const cover =
    (raw.trans_param && raw.trans_param.union_cover) || raw.imgurl || "";
  return {
    id: String(raw.hash || "").toLowerCase(),
    platform: "风誰·酷狗",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album: stripEm(raw.album_name || ""),
    artwork: toHttps(String(cover).replace("{size}", "240")),
    duration: Math.floor(Number(raw.duration) || 0), // 已是秒
    _albumId: String(raw.album_id || ""),
    _albumAudioId: String(raw.album_audio_id || ""),
    _privilege: Number(raw.privilege) || 0,
  };
}

/**
 * 把 special/song 的歌曲归一化（歌单/专辑兜底用）
 * 字段：hash / filename（“歌手 - 歌名”）/ duration（秒）；
 * 封面在 trans_param.union_cover（带 {size} 占位，v0.8.3 补上，
 * 此前写死空串致歌单详情歌曲全无封面，2026-12-27 巡查实测 0/50）
 */
function normalizeOfficialKugouSpecialSong(raw) {
  let title = String(raw.filename || "").trim();
  let artist = "";
  const splitMatch = title.match(/^(.+?)\s*-\s*(.+)$/);
  if (splitMatch) {
    artist = splitMatch[1].trim();
    title = splitMatch[2].trim();
  }
  title = title.replace(/\.(mp3|flac|wav|m4a|aac|ogg|ape)$/i, "");
  return {
    id: String(raw.hash || "").toLowerCase(),
    platform: "风誰·酷狗",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album: raw.album_name || "",
    artwork: toHttps(
      String(
        (raw.trans_param && raw.trans_param.union_cover) || raw.imgurl || ""
      ).replace("{size}", "240")
    ),
    duration: Math.floor(Number(raw.duration) || 0), // 已是秒
    _albumId: String(raw.album_id || ""),
    _albumAudioId: String(raw.album_audio_id || ""),
    _privilege: Number(raw.privilege) || 0,
  };
}

/**
 * 并行抢答（v0.2.4 提速）：多个搜索候选并行跑，第一个带数据的胜出；
 * 都没数据时取第一个成功（哪怕空）的结果；全失败返回 null。
 * 每个候选是返回“已格式化结果对象 | null”的 promise；失败或空都算 null。
 * @param {Array<Promise<object|null>>} candidates
 * @returns {Promise<object|null>}
 */
function raceFirstWithData(candidates) {
  return new Promise((resolve) => {
    if (!candidates || !candidates.length) return resolve(null);
    let pending = candidates.length;
    let firstEmpty = undefined;
    let done = false;
    candidates.forEach((p) => {
      Promise.resolve(p).then(
        (v) => {
          if (done) return;
          if (v && Array.isArray(v.data) && v.data.length) {
            done = true;
            resolve(v);
          } else {
            if (firstEmpty === undefined) firstEmpty = v || null;
            pending -= 1;
            if (pending === 0) resolve(firstEmpty === undefined ? null : firstEmpty);
          }
        },
        () => {
          if (done) return;
          pending -= 1;
          if (pending === 0) resolve(firstEmpty === undefined ? null : firstEmpty);
        }
      );
    });
  });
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
// ============== 酷狗官方直连（v0.7.0 新增） ==============
// 手法借鉴成品 KuGouMusicApi / LX Music：概念版身份（appid 3116）+
// Android MD5 签名（盐 + 排序后 key=value 参数串 + 请求体 + 盐）。
// 盐与 RSA 公钥模数是酷狗客户端协议常量（与评论盐同类），非账号密钥。
const KG_LITE_APPID = 3116;
const KG_LITE_CLIENTVER = 11440;
const KG_LITE_SALT = "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA";
const KG_LITE_SIGNKEY_SALT = "185672dd44712f60bb1736df5a377e82";
const KG_LITE_RSA_N =
  "c40a2d0da76511f3bb1cc2bbd3afbd8bea83b4d6b05b6c13eb8920c53f1af7679b32ba0d0edb843240ef1b836efed3ee240734c14c1399fd6594d16af22f52525d14d72e0155c6dcc8638d4f7bb94f3a0b1f4c29f991972f2a160a25eb0a9e724336be7f69bbd319ffab1c6dd8470b021dc434f3faba89f4a2a01b33bdbdd08b";
const KG_ANDROID_UA = "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi";
const KG_MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";

/** UTF-8 安全的 MD5（签名参数含中文关键词，不能用只认 ASCII 的 md5Ascii） */
function kgMd5(str) {
  return CryptoJS.MD5(String(str)).toString(CryptoJS.enc.Hex);
}

function kgUuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// 设备 mid：随机 UUID 的 MD5 转十进制，本地生成，会话内固定
const KG_MID = bigInt(kgMd5(kgUuid()), 16).toString();
// 匿名注册拿到的 dfid（会话内缓存，懒注册一次，不逐歌注册防风控）
let kgDfid = "";
let kgDfidPromise = null;
let kgDfidFailAt = 0;

/** Android 签名：MD5(盐 + 排序后 key=value 拼接 + 请求体 + 盐) */
function kgSignAndroid(params, dataStr) {
  const paramsString = Object.keys(params)
    .sort()
    .map(
      (k) =>
        k +
        "=" +
        (typeof params[k] === "object"
          ? JSON.stringify(params[k])
          : params[k])
    )
    .join("");
  return kgMd5(KG_LITE_SALT + paramsString + (dataStr || "") + KG_LITE_SALT);
}

/**
 * 酷狗官方网关请求（gateway.kugou.com + x-router 路由到各服务）
 * 自动注入 dfid/mid/appid/clientver/clienttime 并签名；
 * encryptKey 时再加 key = MD5(hash + 盐 + appid + mid + userid)。
 * 失败返回 null，不抛错。
 */
async function kgGatewayRequest(opts) {
  try {
    const clienttime = Math.floor(Date.now() / 1000);
    const params = Object.assign(
      {
        dfid: kgDfid || "-",
        mid: KG_MID,
        uuid: "-",
        appid: KG_LITE_APPID,
        clientver: KG_LITE_CLIENTVER,
        clienttime,
      },
      opts.params || {}
    );
    if (opts.encryptKey) {
      params.key = kgMd5(
        String(params.hash || "") +
          KG_LITE_SIGNKEY_SALT +
          params.appid +
          params.mid +
          "0"
      );
    }
    const dataStr =
      opts.data === undefined
        ? ""
        : typeof opts.data === "object"
          ? JSON.stringify(opts.data)
          : String(opts.data);
    params.signature = kgSignAndroid(params, dataStr);
    const headers = {
      "User-Agent": KG_ANDROID_UA,
      dfid: kgDfid || "-",
      clienttime,
      mid: KG_MID,
      "kg-rc": "1",
      "kg-thash": "5d816a0",
      "kg-rec": 1,
      "kg-rf": "B9EDA08A64250DEFFBCADDEE00F8F25F",
    };
    if (opts.router) headers["x-router"] = opts.router;
    if (opts.method === "POST" && typeof opts.data === "object") {
      headers["Content-Type"] = "application/json";
    }
    const response = await axios({
      url: opts.url,
      method: opts.method || "GET",
      params,
      data: opts.data,
      headers,
      timeout: opts.timeout || 5000,
      responseType: opts.responseType,
    });
    return response;
  } catch (e) {
    return null;
  }
}

/**
 * 官方搜歌主腿：签名 complexsearch（gateway v2/search/song）
 * 概念版搜索 clientver 固定 201。失败返回 null，不抛错。
 */
async function searchComplexKugouSong(keyword, page) {
  const pageNo = page || 1;
  const response = await kgGatewayRequest({
    url: "https://gateway.kugou.com/v2/search/song",
    params: {
      keyword,
      page: pageNo,
      pagesize: 20,
      platform: "AndroidFilter",
      iscorrection: 1,
      privilegefilter: 0,
      area_code: 1,
      dopicfull: 1,
      clientver: 201,
    },
    router: "complexsearch.kugou.com",
    timeout: 5000,
  });
  const d = response && response.data && response.data.data;
  if (!d || !Array.isArray(d.lists)) return null;
  const total = Number(d.total) || 0;
  const data = d.lists.map(normalizeComplexKugouSong).filter((s) => s.id);
  return {
    isEnd: total > 0 ? pageNo * 20 >= total : data.length < 20,
    data,
  };
}

/**
 * 官方搜歌第二腿：无签名 mobilecdn search/song（封面在 union_cover）
 * 失败返回 null，不抛错。
 */
async function searchMobileCdnKugouSong(keyword, page) {
  const pageNo = page || 1;
  try {
    const response = await axios.get(KG_MOBILE + "/search/song", {
      params: {
        format: "json",
        keyword,
        page: pageNo,
        pagesize: 20,
        showtype: 1,
        api_ver: 1,
        area_code: 1,
        correct: 1,
        plat: 2,
        tag: 1,
        sver: 5,
        version: 8990,
      },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 5000,
    });
    const d = response.data && response.data.data;
    if (!d || !Array.isArray(d.info)) return null;
    const total = Number(d.total) || 0;
    const data = d.info.map(normalizeMobileCdnKugouSong).filter((s) => s.id);
    return {
      isEnd: total > 0 ? pageNo * 20 >= total : data.length < 20,
      data,
    };
  } catch (e) {
    return null;
  }
}

/**
 * 官方搜歌（v0.7.0：complexsearch 与 mobilecdn 并行抢，替换已死的
 * song_search_v2）。函数名保留，云盘封面/歌手兜底等旧调用点不变。
 * @param {string} keyword 关键字
 * @param {number} page 页码（从 1 开始）
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function searchOfficialKugouSong(keyword, page) {
  // v0.8.9 相关性优先：两腿结果排序差异大（mobilecdn 对
  // 「歌名 歌手」常回原唱版、精确版不在前列），纯竞速谁先回
  // 用谁会 nondeterministic 抢答错版。complexsearch 先回直接
  // 用；mobilecdn 先回且前 5 条沾全部关键词才用，否则等
  // complexsearch（其空/失败再落 mobilecdn）。单关键词不设防。
  const complexP = searchComplexKugouSong(keyword, page).catch(() => null);
  const mobileP = searchMobileCdnKugouSong(keyword, page).catch(() => null);
  const tokens = String(keyword || "")
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const mobileRelevant = (res) =>
    tokens.length < 2 ||
    (res &&
      Array.isArray(res.data) &&
      res.data
        .slice(0, 5)
        .some((song) =>
          tokens.every((t) =>
            (String(song.title || "") + " " + String(song.artist || ""))
              .toLowerCase()
              .includes(t)
          )
        ));
  const first = await Promise.race([
    complexP.then((v) => ({ leg: "complex", v })),
    mobileP.then((v) => ({ leg: "mobile", v })),
  ]);
  const hasData = (v) => v && Array.isArray(v.data) && v.data.length;
  if (first.leg === "complex") {
    if (hasData(first.v)) return first.v;
    const m = await mobileP;
    return hasData(m) ? m : null;
  }
  if (hasData(first.v) && mobileRelevant(first.v)) return first.v;
  const c = await complexP;
  if (hasData(c)) return c;
  return hasData(first.v) ? first.v : null;
}

/**
 * 官方专辑搜索（v0.7.0 新增）：msearch search/album
 * 失败返回空结果，不抛错。
 */
async function searchKugouAlbum(keyword, page) {
  const pageNo = page || 1;
  try {
    const response = await axios.get(
      "https://msearch.kugou.com/api/v3/search/album",
      {
        params: {
          format: "json",
          keyword,
          page: pageNo,
          pagesize: 20,
          showtype: 1,
        },
        headers: { "User-Agent": KG_MOBILE_UA },
        timeout: 8000,
      }
    );
    const d = response.data && response.data.data;
    const list = d && Array.isArray(d.info) ? d.info : [];
    const total = Number(d && d.total) || 0;
    const data = list
      .map((al) => ({
        id: String(al.albumid || ""),
        platform: "风誰·酷狗",
        title: stripEm(al.albumname || "") || "未知专辑",
        artist: stripEm(al.singername || "") || "未知歌手",
        artwork: toHttps(String(al.imgurl || "").replace("{size}", "240")),
        description: al.songcount ? "共 " + al.songcount + " 首" : "",
        _albumId: String(al.albumid || ""),
      }))
      .filter((a) => a.id);
    return {
      isEnd: total > 0 ? pageNo * 20 >= total : data.length < 20,
      data,
    };
  } catch (e) {
    return { isEnd: true, data: [] };
  }
}

/**
 * 官方歌单搜索（v0.7.0 新增）：mobilecdn search/special
 * 结果 id 为数字 specialid，getMusicSheetInfo 现有路由可直接打开。
 * 失败返回空结果，不抛错。
 */
async function searchKugouSheet(keyword, page) {
  const pageNo = page || 1;
  try {
    const response = await axios.get(KG_MOBILE + "/search/special", {
      params: {
        format: "json",
        keyword,
        page: pageNo,
        pagesize: 20,
        showtype: 1,
      },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 8000,
    });
    const d = response.data && response.data.data;
    const list = d && Array.isArray(d.info) ? d.info : [];
    const total = Number(d && d.total) || 0;
    const data = list
      .map((sp) => ({
        id: String(sp.specialid || ""),
        platform: "风誰·酷狗",
        title: stripEm(sp.specialname || "") || "未命名歌单",
        artist: stripEm(sp.nickname || sp.singername || ""),
        artwork: toHttps(String(sp.imgurl || "").replace("{size}", "240")),
        description:
          sp.intro || (sp.songcount ? "共 " + sp.songcount + " 首" : ""),
      }))
      .filter((s) => s.id);
    return {
      isEnd: total > 0 ? pageNo * 20 >= total : data.length < 20,
      data,
    };
  } catch (e) {
    return { isEnd: true, data: [] };
  }
}

// ---- 匿名设备注册（dfid）----
// 构造设备 profile → 随机 6 位 key 做 AES-128-CBC 加密（key/iv 由
// MD5(key) 前后半段派生，密文 base64 作请求体）→ {aes,uid,token}
// 用概念版 RSA 公钥 PKCS#1 v1.5 加密成 p 参数 → POST 注册接口 →
// 响应同法 AES 解密得 dfid。无需账号/验证码；懒注册一次会话缓存，
// 失败静默（60 秒内不重试，避免每首歌都注册触发风控）。

/** RSA PKCS#1 v1.5 公钥加密（big-integer 模幂），输出 256 位 hex */
function kgRsaPkcs1EncryptHex(plain) {
  const msg = [];
  // 手写 UTF-8 编码（不用已废弃的 unescape，老 Hermes 兼容）
  for (let i = 0; i < plain.length; i++) {
    let cp = plain.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < plain.length) {
      cp = 0x10000 + ((cp - 0xd800) << 10) + (plain.charCodeAt(++i) - 0xdc00);
    }
    if (cp < 0x80) msg.push(cp);
    else if (cp < 0x800) msg.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000)
      msg.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else
      msg.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
  }
  const k = 128;
  const psLen = k - msg.length - 3;
  const block = new Array(k).fill(0);
  block[1] = 0x02;
  for (let i = 0; i < psLen; i++) {
    let b = 0;
    while (!b) b = (Math.random() * 256) | 0;
    block[2 + i] = b;
  }
  for (let i = 0; i < msg.length; i++) block[3 + psLen + i] = msg[i];
  const hex = block
    .map((b) => ("0" + b.toString(16)).slice(-2))
    .join("");
  return bigInt(hex, 16)
    .modPow(65537, bigInt(KG_LITE_RSA_N, 16))
    .toString(16)
    .padStart(256, "0");
}

/** 字节数组 → CryptoJS WordArray */
function kgWordArrayFromBytes(bytes) {
  const words = [];
  for (let i = 0; i < bytes.length; i += 4) {
    words.push(
      ((bytes[i] || 0) << 24) |
        ((bytes[i + 1] || 0) << 16) |
        ((bytes[i + 2] || 0) << 8) |
        (bytes[i + 3] || 0)
    );
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}

/** 注册用 AES 加密：随机 6 位 key，MD5(key) 前 16 作 key、后 16 作 iv */
function kgRegisterAesEncrypt(obj) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let key = "";
  for (let i = 0; i < 6; i++) key += chars[(Math.random() * 36) | 0];
  const digest = kgMd5(key);
  const encrypted = CryptoJS.AES.encrypt(
    CryptoJS.enc.Utf8.parse(JSON.stringify(obj)),
    CryptoJS.enc.Utf8.parse(digest.substring(0, 16)),
    {
      iv: CryptoJS.enc.Utf8.parse(digest.substring(16, 32)),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    }
  );
  return { key, str: CryptoJS.enc.Base64.stringify(encrypted.ciphertext) };
}

/** 注册响应 AES 解密（密文字节 → JSON 对象），失败返回 null */
function kgRegisterAesDecrypt(bytes, key) {
  try {
    const digest = kgMd5(key);
    const decrypted = CryptoJS.AES.decrypt(
      CryptoJS.lib.CipherParams.create({
        ciphertext: kgWordArrayFromBytes(bytes),
      }),
      CryptoJS.enc.Utf8.parse(digest.substring(0, 16)),
      {
        iv: CryptoJS.enc.Utf8.parse(digest.substring(16, 32)),
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7,
      }
    );
    const text = decrypted.toString(CryptoJS.enc.Utf8);
    return text ? JSON.parse(text) : null;
  } catch (e) {
    return null;
  }
}

/** 单次注册尝试（version 为 v3/v2），成功返回 dfid，失败返回 "" */
async function kgRegisterDevOnce(version) {
  const guid = kgUuid();
  // 设备画像轻随机：同 IP 短时间同画像重复注册会被服务端回空 data
  // （2026-12-12 VM 实测），换画像降低撞限流概率
  const devices = [
    ["Redmi", "marble", "Xiaomi"],
    ["Xiaomi", "nuwa", "Xiaomi"],
    ["OPPO", "PHB110", "OPPO"],
    ["vivo", "V2241A", "vivo"],
    ["HONOR", "REA-AN00", "HONOR"],
    ["realme", "RMX3706", "realme"],
  ];
  const dev = devices[(Math.random() * devices.length) | 0];
  const profile = {
    availableRamSize: 4000000000 + ((Math.random() * 4000000000) | 0),
    availableRomSize: 30000000 + ((Math.random() * 60000000) | 0),
    availableSDSize: 30000000 + ((Math.random() * 60000000) | 0),
    basebandVer: "",
    batteryLevel: 55 + ((Math.random() * 45) | 0),
    batteryStatus: 3,
    brand: dev[0],
    buildSerial: "unknown",
    device: dev[1],
    imei: guid,
    imsi: "",
    manufacturer: dev[2],
    uuid: guid,
    accelerometer: false,
    accelerometerValue: "",
    gravity: false,
    gravityValue: "",
    gyroscope: false,
    gyroscopeValue: "",
    light: false,
    lightValue: "",
    magnetic: false,
    magneticValue: "",
    orientation: false,
    orientationValue: "",
    pressure: false,
    pressureValue: "",
    step_counter: false,
    step_counterValue: "",
    temperature: false,
    temperatureValue: "",
  };
  const aes = kgRegisterAesEncrypt(profile);
  const p = kgRsaPkcs1EncryptHex(
    JSON.stringify({ aes: aes.key, uid: 0, token: "" })
  );
  const response = await kgGatewayRequest({
    url:
      "https://userservice.kugou.com/risk/" + version + "/r_register_dev",
    method: "POST",
    params: { part: 1, platid: 1, p },
    data: aes.str,
    timeout: 4000,
    responseType: "arraybuffer",
  });
  if (!response || !response.data) return "";
  let bytes;
  if (response.data instanceof ArrayBuffer) {
    bytes = new Uint8Array(response.data);
  } else if (ArrayBuffer.isView(response.data)) {
    bytes = new Uint8Array(
      response.data.buffer,
      response.data.byteOffset,
      response.data.byteLength
    );
  } else {
    return "";
  }
  const body = kgRegisterAesDecrypt(bytes, aes.key);
  return body && body.data && body.data.dfid ? String(body.data.dfid) : "";
}

/**
 * 确保已有 dfid（懒注册一次，会话缓存；v3 优先、v2 兜底；
 * 失败 60 秒内不重试）。成功返回 dfid，失败返回 ""，不抛错。
 */
async function ensureKgDfid() {
  if (kgDfid) return kgDfid;
  if (kgDfidPromise) return kgDfidPromise;
  if (Date.now() - kgDfidFailAt < 60000) return "";
  kgDfidPromise = (async () => {
    let dfid = "";
    try {
      dfid = await kgRegisterDevOnce("v3");
      if (!dfid) dfid = await kgRegisterDevOnce("v2");
    } catch (e) {
      dfid = "";
    }
    if (dfid) {
      kgDfid = dfid;
    } else {
      kgDfidFailAt = Date.now();
    }
    return dfid;
  })();
  try {
    return await kgDfidPromise;
  } finally {
    kgDfidPromise = null;
  }
}

// ---- 官方播放腿：privilege 预检 + v5/url ----
// 质量档位：宿主档位 → 酷狗 quality 值与可接受的最低实际码率。
// 官方腿只在请求档位确实可免费获取时胜出，不降档抢跑中转的高音质。
const KG_OFFICIAL_QUALITY = {
  super: { value: "flac", key: "flac", minBitRate: 400000 },
  high: { value: 320, key: "320", minBitRate: 256000 },
  standard: { value: 128, key: "128", minBitRate: 96000 },
  low: { value: 128, key: "128", minBitRate: 96000 },
};

/**
 * privilege 预检：判断请求档位是否可免费获取（privilege 0 且 status 1），
 * 并拿到该档文件大小。resource 里不带 album_audio_id（带了上游会
 * 省略部分音质条目）。失败返回 null（调用方改走 v5 直试 + 码率门禁）。
 */
async function fetchKgPrivilege(song, qualityKey) {
  const body = {
    appid: 1005,
    area_code: 1,
    behavior: "play",
    clientver: 20489,
    need_hash_offset: 1,
    relate: 1,
    support_verify: 1,
    resource: [
      {
        type: "audio",
        page_id: 0,
        hash: String(song.id || "").toLowerCase(),
        album_id: Number(song._albumId || 0),
      },
    ],
    qualities: [
      "128",
      "320",
      "flac",
      "high",
      "viper_atmos",
      "viper_tape",
      "viper_clear",
      "super",
      "multitrack",
    ],
  };
  const response = await kgGatewayRequest({
    url: "https://gateway.kugou.com/v2/get_res_privilege/lite",
    method: "POST",
    data: body,
    router: "media.store.kugou.com",
    timeout: 3000,
  });
  const item =
    response &&
    response.data &&
    Array.isArray(response.data.data) &&
    response.data.data[0];
  if (!item || !Array.isArray(item.relate_goods)) return null;
  const hit = item.relate_goods.find((g) => g.quality === qualityKey);
  if (!hit) return { obtainable: false, fileSize: 0 };
  return {
    obtainable: Number(hit.privilege) === 0 && Number(hit.status) === 1,
    fileSize: Number(hit.info && hit.info.filesize) || 0,
  };
}

/**
 * 官方播放腿（v0.7.0）：dfid → privilege 预检 → v5/url 取链 → 验真。
 * 验真三重：服务端 timeLength 与已知时长比对（片段/试听直接拒）、
 * 实际码率不低于请求档位下限（不降档抢跑）、HEAD 体积与时长比对
 * （探到长度且明显过小判试听；HEAD 探不到但服务端元数据已验整首
 * 时放行，CDN 可能拒 HEAD 但能播）。VIP/失败一律返回 null 静默
 * 落中转/74520，绝不返回试听/片段。
 * @param {object} song 歌曲对象（id 为 hash）
 * @param {string} quality 宿主音质档位
 * @returns {Promise<{url: string, headers: object, quality: string} | null>}
 */
// v0.7.5 自动版（同 wy 0.3.6）：官方腿连续真实失败计数。>=2
// 判定端点已死，74520 摘 700ms hedge 立即开火；官方任一次
// 成功响应清零、自动加回 hedge；官方提前回空也立即触发
// 74520，不干等。只认 HTTP 400/404/5xx / 超时网络错 / dfid
// 注册失败；VIP 预检拒绝、status!=1（无版权等）、试听门禁、
// 429 冷却不计数、不清零；健康时行为不变。
// v0.7.6 修复：网关请求吞错误回 null，v5/url 无响应此前被
// 无条件清零、失败永不计数（自动绕开对官方腿失效）；现
// null 计真实失败、有响应才清零，其余行为不变。
let kgOfficialFailStreak = 0;

/** 体积验整首 fail-closed：HEAD 探长度，失败 Range bytes=0-0 读
 * content-range 兜底；两法探不到且元数据未验整首即拒绝。
 * 已知时长按 64kbps 下限（duration*8192）判，10 秒 flac 试听
 * 约 1MB、192 秒歌下限 1.57MB 可拦；时长未知下限 2MB。 */
async function verifyKgFullTrack(url, song, metaVerified, knownDuration) {
  if (!url || isTrialAudioUrl(url)) return false;
  // v0.8.9：歌曲时长未知（历史/收藏）时用服务端 timeLength
  // 当整首时长判体积下限，短歌（如 72 秒 1.16MB）不再被
  // 2MB 兜底门禁误杀；两者都未知才用 2MB。
  const duration =
    Number(song && song.duration) || Number(knownDuration) || 0;
  let len = 0;
  try {
    const head = await axios.head(url, {
      timeout: 2500,
      maxRedirects: 5,
      headers: { "User-Agent": UA, Referer: "http://www.kugou.com/" },
    });
    len = Number(head && head.headers && head.headers["content-length"]) || 0;
  } catch (e) {}
  if (!len) {
    try {
      const r = await axios.get(url, {
        timeout: 2500,
        maxRedirects: 5,
        responseType: "arraybuffer",
        headers: {
          "User-Agent": UA,
          Referer: "http://www.kugou.com/",
          Range: "bytes=0-0",
        },
      });
      const cr = String(
        (r && r.headers && r.headers["content-range"]) || ""
      );
      const m = cr.match(/\/(\d+)\s*$/);
      if (m) len = Number(m[1]) || 0;
      else len = Number(r && r.headers && r.headers["content-length"]) || 0;
    } catch (e) {}
  }
  if (!len) return !!metaVerified;
  if (duration > 0) return len >= duration * 8192;
  return len >= 2 * 1024 * 1024;
}

async function fetchKgOfficialMedia(song, quality) {
  try {
    const tier = KG_OFFICIAL_QUALITY[quality] || KG_OFFICIAL_QUALITY.standard;
    const dfid = await ensureKgDfid();
    if (!dfid) {
      kgOfficialFailStreak++;
      return null;
    }

    // 预检：请求档位不可免费获取（VIP/不存在）直接让路，不烧 v5 请求；
    // 预检本身失败不阻塞，改走 v5 直试，靠码率/时长门禁把关。
    const priv = await fetchKgPrivilege(song, tier.key);
    if (priv && !priv.obtainable) return null;

    const v5Params = (albumId, albumAudioId) => ({
        album_id: albumId,
        area_code: 1,
        hash: String(song.id || "").toLowerCase(),
        ssa_flag: "is_fromtrack",
        version: 11430,
        page_id: 967177915,
        quality: tier.value,
        album_audio_id: albumAudioId,
        behavior: "play",
        pid: 411,
        cmd: 26,
        pidversion: 3001,
        IsFreePart: 0,
        ppage_id: "356753938,823673182,967485191",
        cdnBackup: 1,
        module: "",
        clientver: 11430,
    });
    let response = await kgGatewayRequest({
      url: "https://gateway.kugou.com/v5/url",
      params: v5Params(Number(song._albumId || 0), Number(song._albumAudioId || 0)),
      router: "trackercdn.kugou.com",
      encryptKey: true,
      timeout: 4000,
    });
    // v0.8.5 hash-only 变体：带 album 无地址时再试 album 0,0
    // （学 colder 流程；只在首试无 url 时多打一次，不拖慢成功路）
    const firstUrl = response && response.data &&
      ((Array.isArray(response.data.url) && response.data.url[0]) ||
       (Array.isArray(response.data.backupUrl) && response.data.backupUrl[0]));
    if (!firstUrl && (Number(song._albumId || 0) || Number(song._albumAudioId || 0))) {
      const retry = await kgGatewayRequest({
        url: "https://gateway.kugou.com/v5/url",
        params: v5Params(0, 0),
        router: "trackercdn.kugou.com",
        encryptKey: true,
        timeout: 4000,
      });
      if (retry) response = retry;
    }
    // v0.7.6：kgGatewayRequest 吞 HTTP 错误回 null，此前无条件
    // 清零使 v5/url 的 400/404/5xx/超时永不计数、自动绕开失效
    // （2026-12-16 stub 时序实测）。null=真实失败计数；有响应
    // 才清零（哪怕 VIP/无版权 status!=1，端点活着恢复 hedge）。
    if (!response) {
      kgOfficialFailStreak++;
      return null;
    }
    kgOfficialFailStreak = 0;
    const d = response.data || {};
    const url =
      (Array.isArray(d.url) && d.url[0]) ||
      (Array.isArray(d.backupUrl) && d.backupUrl[0]) ||
      "";
    if (Number(d.status) !== 1 || !url || isTrialAudioUrl(url)) return null;

    const duration = Number(song.duration) || 0;
    const timeLength = Number(d.timeLength) || 0;
    // 时长门禁：服务端返回时长明显短于整首即片段/试听，拒绝
    if (duration > 0 && timeLength > 0 && timeLength < duration * 0.5) {
      return null;
    }
    if (timeLength > 0 && timeLength <= 60 && !(duration > 0 && duration <= 60)) return null;
    // 码率门禁：实际码率低于请求档位下限说明被降档，让路中转
    const bitRate = Number(d.bitRate) || 0;
    if (bitRate > 0 && bitRate < tier.minBitRate) return null;

    // HEAD/Range 体积门禁 fail-closed（v0.8.4：10 秒超高音质试听
    // 体积可超 500KB，旧门禁在时长未知时漏放；74520 腿此前不验）。
    // 仅服务端 timeLength 已验整首时允许探针失败放行。
    const metaVerified =
      timeLength > 60 && (duration <= 0 || timeLength >= duration * 0.5);
    if (!(await verifyKgFullTrack(url, song, metaVerified, timeLength))) return null;

    const actualQuality =
      bitRate >= 400000
        ? "super"
        : bitRate >= 256000
          ? "high"
          : quality === "low"
            ? "low"
            : "standard";
    return {
      url,
      headers: { "User-Agent": UA, Referer: "http://www.kugou.com/" },
      quality: actualQuality,
    };
  } catch (e) {
    const st = httpStatusOf(e);
    if (st === 429) coolLeg("official");
    else if (st === 400 || st === 404 || st >= 500 || !st) kgOfficialFailStreak++;
    return null;
  }
}


/**
 * legacy/getdata 官方兜底腿（v0.8.5，学 colder 流程重写）：
 * m.kugou getSongInfo.php（128k 整首，VM 实测《Peekaboo躲猫猫》
 * VIP 亦给 192 秒/3.08MB 整首）+ wwwapi getdata（VM 回 30020
 * SSA 拦截，手机可能通，失败静默）。两腿都过 verifyKgFullTrack
 * fail-closed + timeLength 门禁，试听绝不胜出。实际档位 standard。
 */
async function fetchKgLegacyMedia(song) {
  const headers = { "User-Agent": UA, Referer: "http://www.kugou.com/" };
  const duration = Number(song.duration) || 0;
  const check = async (url, timeLength) => {
    if (!url || typeof url !== "string" || isTrialAudioUrl(url)) return null;
    if (timeLength > 0 && timeLength <= 60 && !(duration > 0 && duration <= 60)) return null;
    if (duration > 0 && timeLength > 0 && timeLength < duration * 0.5) return null;
    const meta = timeLength > 60 && (duration <= 0 || timeLength >= duration * 0.5);
    if (!(await verifyKgFullTrack(url, song, meta, timeLength))) return null;
    return { url, headers, quality: "standard" };
  };
  const legacy = (async () => {
    try {
      const r = await axios.get("https://m.kugou.com/app/i/getSongInfo.php", {
        params: { cmd: "playInfo", hash: String(song.id || "").toLowerCase() },
        headers: {
          "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15",
          Referer: "http://m.kugou.com",
        },
        timeout: 5000,
      });
      const d = r.data || {};
      if (Number(d.status) !== 1) return null;
      return check(d.url || d.backup_url, Number(d.timeLength) || 0);
    } catch (e) { return null; }
  })();
  const getdata = (async () => {
    try {
      const r = await axios.get("https://wwwapi.kugou.com/yy/index.php", {
        params: {
          r: "play/getdata",
          hash: String(song.id || "").toUpperCase(),
          album_id: Number(song._albumId || 0),
          mid: "fe0e97001229790f9065ef29dec3bdcd",
          platid: 4,
        },
        headers: { "User-Agent": UA, Referer: "https://www.kugou.com/" },
        timeout: 5000,
      });
      const d = (r.data && r.data.data) || {};
      if (Number(r.data && r.data.status) !== 1) return null;
      const tl = Number(d.timelength) > 1000 ? Number(d.timelength) / 1000 : Number(d.timelength) || 0;
      return check(d.play_url, tl);
    } catch (e) { return null; }
  })();
  const won = await raceMediaLegs([legacy, getdata], 8000);
  return won && won.url ? won : null;
}

/**
 * 把 KRC 文本转成 LRC（歌词兜底用）
 * KRC 行格式：[开始毫秒,持续毫秒]歌词；转成 [mm:ss.cc]歌词。
 * @param {string} krcText 解开后的 KRC 文本
 * @returns {string} LRC 文本
 */
function krcToLrc(krcText) {
  const out = [];
  const re = /\[(\d+),\d+\]([^\n\r]*)/g;
  let m;
  while ((m = re.exec(krcText)) !== null) {
    const ms = Number(m[1]);
    const text = (m[2] || "").trim();
    if (!text) continue;
    const min = String(Math.floor(ms / 60000)).padStart(2, "0");
    const sec = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
    const cs = String(Math.floor((ms % 1000) / 10)).padStart(2, "0");
    out.push("[" + min + ":" + sec + "." + cs + "]" + text);
  }
  return out.join("\n");
}

/**
 * 官方歌词（v0.8.9 原文/翻译共用候选）
 * lyrics.kugou.com search + download：fmt=lrc 直接给 base64 的 LRC；
 * 拿不到 lrc 时改下 fmt=krc，解开再转 LRC。失败返回 ""，不抛错。
 * @param {{id: string}} song 歌曲对象（id 为酷狗 hash）
 * @returns {Promise<string>} LRC 文本，无歌词返回 ""
 */
async function fetchKugouLyricBoth(song) {
  try {
    const searchParams = { ver: 1, man: "yes", client: "pc", hash: song.id };
    if (song.duration) searchParams.duration = song.duration * 1000;
    const searchRes = await axios.get("https://lyrics.kugou.com/search", {
      params: searchParams,
      timeout: 3000,
    });
    const cands = searchRes.data && searchRes.data.candidates;
    if (!cands || !cands.length) return null;
    // 候选按歌名+时长最接近选，不盲取第一条防串词；原文与
    // 翻译共用同一候选（v0.8.9 前两路各搜一次可能选到不同版）
    const wantKg = kgNormTitle(song.title || song.name);
    const cand = cands.slice().sort((a, b) => {
      const sa = (kgNormTitle(a.song) === wantKg ? 0 : 1) + (song.duration && a.duration ? Math.abs(a.duration / 1000 - song.duration) / 1000 : 0);
      const sb = (kgNormTitle(b.song) === wantKg ? 0 : 1) + (song.duration && b.duration ? Math.abs(b.duration / 1000 - song.duration) / 1000 : 0);
      return sa - sb;
    })[0];
    const dl = (fmt) =>
      axios.get("https://lyrics.kugou.com/download", {
        params: { ver: 1, client: "pc", id: cand.id, accesskey: cand.accesskey, fmt, charset: "utf8" },
        timeout: fmt === "krc" ? 8000 : 3000,
      }).then((r) => r.data).catch(() => null);
    const translationP = dl("krc").then((d) => {
      try {
        return d && d.status === 200 && d.content
          ? krcExtractTranslation(krcDecode(d.content))
          : "";
      } catch (e) {
        return "";
      }
    });
    let rawLrc = "";
    const lrcData = await dl("lrc");
    if (lrcData && lrcData.status === 200 && lrcData.content) {
      rawLrc = krcUtf8Decode(krcB64Decode(lrcData.content)).replace(/^\uFEFF/, "");
    }
    if (!rawLrc.trim()) {
      // lrc 拿不到时用 KRC 转 LRC（与翻译共用同一次下载结果需重下，
      // 此路罕见；直接再下一次 krc 解原文）
      const krcData = await dl("krc");
      if (krcData && krcData.status === 200 && krcData.content) {
        try { rawLrc = krcToLrc(krcDecode(krcData.content)); } catch (e) { rawLrc = ""; }
      }
    }
    if (!rawLrc.trim()) return null;
    return { rawLrc, translationP };
  } catch (e) {
    return null;
  }
}

/**
 * 官方歌单/专辑歌曲兜底（v0.4.8 新增）
 * mobilecdn special/song：listid 即 specialid；gcid 无官方对应接口，返回 null。
 * 失败返回 null，不抛错。
 * @param {string} listid 歌单/专辑 id（数字）
 * @param {number} page 页码（从 1 开始）
 * @param {number} pagesize 每页条数
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchKugouSpecialSongs(listid, page, pagesize) {
  if (!/^\d+$/.test(String(listid || ""))) return null;
  try {
    const response = await axios.get(KG_MOBILE + "/special/song", {
      params: { format: "json", specialid: listid, page: page || 1, pagesize: pagesize || 50 },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 8000,
    });
    const d = (response.data && response.data.data) || {};
    const list = Array.isArray(d.info) ? d.info : [];
    const total = Number(d.total) || 0;
    const data = list.map(normalizeOfficialKugouSpecialSong).filter((s) => s.id);
    return {
      isEnd: total > 0 ? (page || 1) * (pagesize || 50) >= total : data.length < (pagesize || 50),
      data,
    };
  } catch (e) {
    return null;
  }
}

/** 歌单全量拉取（导入/详情用）：每批 5 页并行，上限 20 页
 * =1000 首；顺序保持，遇空页/isEnd 停。顺序拉 841 首实测
 * 15.7 秒，并行后约 1/5。 */
async function fetchAllKugouSpecialSongs(listid) {
  const collected = [];
  for (let start = 1; start <= 20; start += 5) {
    const pages = [];
    for (let pg = start; pg < start + 5 && pg <= 20; pg++) {
      pages.push(fetchKugouSpecialSongs(listid, pg, 50));
    }
    const results = await Promise.all(pages);
    let done = false;
    for (const fb of results) {
      if (!fb || !fb.data.length) { done = true; break; }
      collected.push(...fb.data);
      if (fb.isEnd) { done = true; break; }
    }
    if (done) break;
  }
  return collected;
}

/**
 * 官方专辑歌曲（v0.7.0 新增）
 * mobilecdn album/song：albumid 即专辑 id，字段与 mobilecdn 搜歌一致
 * （hash/filename/duration 秒/privilege，封面在 union_cover）。
 * 失败返回 null，不抛错。
 * @param {string} albumId 专辑 id（数字）
 * @param {number} page 页码（从 1 开始）
 * @param {number} pagesize 每页条数
 * @returns {Promise<{isEnd: boolean, data: Array} | null>}
 */
async function fetchKugouAlbumSongs(albumId, page, pagesize) {
  if (!/^\d+$/.test(String(albumId || ""))) return null;
  try {
    const response = await axios.get(KG_MOBILE + "/album/song", {
      params: {
        format: "json",
        albumid: albumId,
        page: page || 1,
        pagesize: pagesize || 50,
      },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 8000,
    });
    const d = (response.data && response.data.data) || {};
    const list = Array.isArray(d.info) ? d.info : [];
    const total = Number(d.total) || 0;
    const data = list.map(normalizeMobileCdnKugouSong).filter((s) => s.id);
    if (!data.length) return null;
    return {
      isEnd:
        total > 0
          ? (page || 1) * (pagesize || 50) >= total
          : data.length < (pagesize || 50),
      data,
    };
  } catch (e) {
    return null;
  }
}

/**
 * 云盘封面解析（v0.4.9 新增）
 * 云盘是用户上传文件，中转不给封面（cover 全空）。取列表前 3 首歌名+歌手
 * 走官方搜歌搜同首歌，用搜到那版的封面当云盘封面；搜不到留空，不阻塞。
 * @param {Array} songs user_cloud 原始歌曲数组
 * @returns {Promise<string>} 封面 URL（https），失败返回 ""
 */
async function resolveKgCloudCover(songs) {
  try {
    const list = Array.isArray(songs) ? songs : [];
    for (const raw of list.slice(0, 3)) {
      const norm = normalizeSong(raw);
      const title = String(norm.title || "").replace(/未知歌曲/g, "").trim();
      const artist = String(norm.artist || "").replace(/未知歌手/g, "").trim();
      if (!title) continue;
      const keyword = artist ? title + " " + artist : title;
      const res = await searchOfficialKugouSong(keyword, 1);
      const hit = res && Array.isArray(res.data) ? res.data[0] : null;
      if (hit && hit.artwork) return hit.artwork;
    }
  } catch (e) {
    // 搜不到/失败留空，不阻塞
  }
  return "";
}

/**
 * 酷狗官方榜单列表（v0.4.9 新增）
 * mobilecdn rank/list：注意必须走 HTTP（HTTPS 返回空），图片再转 https。
 * 每条含 rankid / rankname / img_9（或 img_cover，带 {size} 占位）。
 * 失败返回 []，不抛错。
 * @returns {Promise<Array<{id: string, title: string, description: string, coverImg: string, artwork: string}>>}
 */
async function fetchKgRankList() {
  try {
    const response = await axios.get(KG_MOBILE + "/rank/list", {
      params: { version: 9108, plat: 0 },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 8000,
    });
    const info = (response.data && response.data.data && response.data.data.info) || [];
    return info
      .filter((r) => r && r.rankid && r.rankname)
      .map((r) => {
        const cover = toHttps(String(r.img_9 || r.img_cover || "").replace("{size}", "240"));
        return {
          id: "rank:" + String(r.rankid),
          title: r.rankname,
          description: "酷狗音乐榜单" + (r.update_frequency ? " · " + r.update_frequency : ""),
          coverImg: cover,
          artwork: cover,
        };
      });
  } catch (e) {
    return [];
  }
}

/**
 * 酷狗官方榜单歌曲（v0.4.9 新增）
 * mobilecdn rank/song：同样走 HTTP；每页 100 条。
 * 失败返回 null，不抛错。
 * @param {string|number} rankid 榜单 id
 * @param {number} page 页码（从 1 开始）
 * @returns {Promise<{total: number, data: Array} | null>}
 */
async function fetchKgRankSongs(rankid, page) {
  try {
    const response = await axios.get(KG_MOBILE + "/rank/song", {
      params: { rankid, page: page || 1, pagesize: 100, version: 9108, plat: 0 },
      headers: { "User-Agent": KG_MOBILE_UA },
      timeout: 10000,
    });
    const d = (response.data && response.data.data) || {};
    const list = Array.isArray(d.info) ? d.info : [];
    return { total: Number(d.total) || 0, data: list.map(normalizeRankSong).filter((s) => s.id) };
  } catch (e) {
    return null;
  }
}

/**
 * 把 rank/song 的歌曲归一化（v0.4.9 新增）
 * rank/song 字段：hash / songname / authors[].author_name / duration（秒）/
 * album_sizable_cover（带 {size} 占位）。转成 normalizeSong 能认的形状
 * （duration 按毫秒传，内部统一转秒；封面 {size} 换 240）。
 * @param {object} s rank/song 原始歌曲对象
 * @returns {object} 归一化后的歌曲对象
 */
function normalizeRankSong(s) {
  // v0.8.9：保留 album_id/album_audio_id/privilege（raw 有，
  // 此前丢弃致官方播放腿只能 hash-only 试）；id 由
  // normalizeSong 统一小写
  return normalizeSong({
    id: s.hash || "",
    name: s.songname || "",
    artist: (s.authors || []).map((a) => a.author_name).filter(Boolean).join("/"),
    cover: String(s.album_sizable_cover || "").replace("{size}", "240"),
    duration: (s.duration || 0) * 1000,
    album: "",
    album_id: s.album_id || "",
    album_audio_id: s.album_audio_id || "",
    privilege: s.privilege || 0,
  });
}

/**
 * 给榜单/推荐位详情返回统一补封面字段（v0.4.9 新增）
 * 宿主可能读顶层 coverImg、sheetItem.artwork、topListItem.coverImg 任一字段，
 * 三处都给。封面优先用列表传来的 coverImg，其次取首歌封面，都没有就留空。
 * @param {object} sheet 列表传来的榜单对象
 * @param {Array} musicList 歌曲列表
 * @param {object} extra 额外字段（如 isEnd）
 * @returns {object} 补好封面的详情返回体
 */
function withKgTopCover(sheet, musicList, extra) {
  const firstArt = (musicList && musicList[0] && musicList[0].artwork) || "";
  const cover = toHttps(sheet.coverImg || sheet.artwork || "") || firstArt;
  const title = sheet.title || "酷狗榜单";
  const id = String(sheet.id || "");
  const description = sheet.description || "";
  return Object.assign(
    {
      title,
      id,
      description,
      coverImg: cover,
      artwork: cover,
      sheetItem: { title, artwork: cover, coverImg: cover, description },
      topListItem: { id, platform: "风誰·酷狗", title, coverImg: cover, description },
      musicList: musicList || [],
    },
    extra || {}
  );
}

/**
 * v0.7.4：原中转调用，中转已死改立即认输桩（不发请求、
 * 不等待），各方法直落官方兜底；中转若复活需发版恢复。
 */
async function callKgProxy(params, timeout) {
  return null;
}

// ============== 酷狗评论（纯 JS MD5 签名） ==============
// 评论走酷狗官方网关 gateway.kugou.com（x-router 指到评论服务），
// key = MD5(appid + salt + clientver + clienttime)，概念版用 lite 参数。
// MD5 是纯 JS 实现（RFC 1321），因 MusicFree 插件只允许 require("axios")。
// 已验证：与 Node crypto 的 MD5 逐字节一致；带该 key 调真接口返回真实评论。
const KG_CMT_APPID = "3116";
const KG_CMT_CLIENTVER = "11440";
const KG_CMT_SALT = "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA";
const KG_CMT_GATEWAY = "https://gateway.kugou.com/index.php";
const KG_CMT_ROUTER = "m.comment.service.kugou.com";
const KG_CMT_CODE = "articulossong";

function md5Ascii(input) {
  function rl(n, c) { return (n << c) | (n >>> (32 - c)); }
  function add(x, y) {
    const l = (x & 0xffff) + (y & 0xffff);
    const m = (x >> 16) + (y >> 16) + (l >> 16);
    return (m << 16) | (l & 0xffff);
  }
  function f(x, y, z) { return (x & y) | (~x & z); }
  function g(x, y, z) { return (x & z) | (y & ~z); }
  function h(x, y, z) { return x ^ y ^ z; }
  function ii2(x, y, z) { return y ^ (x | ~z); }
  function ff(a, b, c, d, x, s, ac) { a = add(a, add(add(f(b, c, d), x), ac)); return add(rl(a, s), b); }
  function gg(a, b, c, d, x, s, ac) { a = add(a, add(add(g(b, c, d), x), ac)); return add(rl(a, s), b); }
  function hh(a, b, c, d, x, s, ac) { a = add(a, add(add(h(b, c, d), x), ac)); return add(rl(a, s), b); }
  function ii(a, b, c, d, x, s, ac) { a = add(a, add(add(ii2(b, c, d), x), ac)); return add(rl(a, s), b); }
  const msg = [];
  for (let n = 0; n < input.length; n++) msg.push(input.charCodeAt(n) & 0xff);
  const bitLen = input.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  for (let n = 0; n < 8; n++) msg.push((bitLen / Math.pow(2, n * 8)) & 0xff);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ];
  const S = [7,12,17,22, 7,12,17,22, 7,12,17,22, 7,12,17,22,
             5,9,14,20, 5,9,14,20, 5,9,14,20, 5,9,14,20,
             4,11,16,23, 4,11,16,23, 4,11,16,23, 4,11,16,23,
             6,10,15,21, 6,10,15,21, 6,10,15,21, 6,10,15,21];
  for (let off = 0; off < msg.length; off += 64) {
    const M = [];
    for (let j = 0; j < 16; j++) {
      M[j] = msg[off + j * 4] | (msg[off + j * 4 + 1] << 8) | (msg[off + j * 4 + 2] << 16) | (msg[off + j * 4 + 3] << 24);
    }
    let a = a0, b = b0, c = c0, d = d0;
    for (let j = 0; j < 64; j++) {
      let f2, gi;
      if (j < 16) { f2 = f(b, c, d); gi = j; }
      else if (j < 32) { f2 = g(b, c, d); gi = (5 * j + 1) % 16; }
      else if (j < 48) { f2 = h(b, c, d); gi = (3 * j + 5) % 16; }
      else { f2 = ii2(b, c, d); gi = (7 * j) % 16; }
      const tmp = d; d = c; c = b;
      const sum = add(add(a, f2), add(K[j], M[gi]));
      b = add(b, rl(sum, S[j]));
      a = tmp;
    }
    a0 = add(a0, a); b0 = add(b0, b); c0 = add(c0, c); d0 = add(d0, d);
  }
  function hex(n) {
    let s = "";
    for (let j = 0; j < 4; j++) s += ("0" + ((n >> (j * 8)) & 0xff).toString(16)).slice(-2);
    return s;
  }
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}

/**
 * 把 "2024-11-07 20:06:05" 转成毫秒时间戳
 * @param {string} str 酷狗 addtime 字符串
 * @returns {number} 毫秒时间戳，解析失败返回 0
 */
function parseKgTime(str) {
  if (!str) return 0;
  const m = String(str).match(/(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2}):(\d{1,2})/);
  if (!m) return 0;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

/**
 * 把酷狗评论归一化成 MusicFree 的评论结构
 * 格式按官方 bilibili 示例插件的 formatComment：
 *   { id, nickName, avatar, comment, like, createAt, location }
 * @param {object} c 酷狗评论对象
 */
function formatKugouComment(c) {
  const like = c.like || {};
  return {
    id: c.id,
    nickName: c.user_name || "未知用户",
    avatar: toHttps(c.user_pic || ""),
    comment: c.content || "",
    like: like.likenum || like.count || 0,
    createAt: parseKgTime(c.addtime),
    location: c.location || undefined,
  };
}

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
  platform: "风誰·酷狗",
  version: "0.8.12",
  author: "风誰",
  description:
    "风誰制作 · 酷狗概念版二开专用版：官方直连搜索/播放/多音质/歌词/榜单/推荐歌单/歌单导入/评论/歌单详情（仅供个人使用）",
  cacheControl: "no-cache",
  primaryKey: ["id"],
  supportedSearchType: ["music", "album", "artist", "sheet"],
  hints: {
    importMusicSheet: [
      "支持酷狗歌单分享链接或纯数字歌单 id，例如 https://www.kugou.com/yy/special/single/123456.html",
    ],
  },

  // v0.6.2：74520 播放兜底重新接回（中转 2026-11-24 大面积 404 回退）。
  // 账号密码填在插件设置里，不填则本层静默跳过、不影响原有播放链。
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
   * 关键字搜索歌曲 / 歌手
   * 歌曲走原版中转；歌手走酷狗官方 singer/search（中转只会搜歌）。
   * 歌手搜索结果没有头像，批量调 singer/info 补（失败留空，不阻塞）。
   * @param {string} keyword 搜索关键字
   * @param {number} page 页码（从 1 开始）
   * @param {string} searchType 搜索类型
   * @returns {{isEnd: boolean, data: Array}}
   */
  async search(keyword, page, searchType) {
    // 74520 预热：搜歌时后台取令牌+登录，不阻塞搜索结果，点播放时直接解析
    dl74520Login().catch(() => {});
    // v0.4.6：歌手搜索
    if (searchType === "artist") {
      const pageNo = page && page > 0 ? page : 1;
      const pageSize = 10;
      try {
        const response = await axios.get(KG_MOBILE + "/search/singer", {
          params: { format: "json", keyword, page: pageNo, pagesize: pageSize, showtype: 1 },
          headers: { "User-Agent": KG_MOBILE_UA },
          timeout: 8000,
        });
        const list = (response.data && Array.isArray(response.data.data))
          ? response.data.data
          : [];
        const artists = list.map(formatKugouArtist).filter((a) => a.id);
        // 批量补头像（并行，单个失败不影响其他）
        const avatars = await Promise.all(
          artists.map((a) => fetchKugouSingerAvatar(a.id))
        );
        artists.forEach((a, i) => {
          if (avatars[i]) {
            a.avatar = avatars[i];
            a.artwork = avatars[i];
          }
        });
        return { isEnd: artists.length < pageSize, data: artists };
      } catch (e) {
        return { isEnd: true, data: [] };
      }
    }
    // v0.4.7：只支持 music / artist；其他类型（album/sheet）返回空，
    // 不当成搜歌（之前会把歌曲结果当专辑/歌单返回）。
    // v0.7.0：专辑 / 歌单搜索走官方接口（中转只会搜歌）
    if (searchType === "album") {
      return searchKugouAlbum(keyword, page || 1);
    }
    if (searchType === "sheet") {
      return searchKugouSheet(keyword, page || 1);
    }
    if (searchType && searchType !== "music") {
      return { isEnd: true, data: [] };
    }
    // v0.7.0：官方双腿（complexsearch + mobilecdn）与中转并行抢，谁先带数据用谁；
    // 官方结果带专辑 id/权益，播放可走官方腿
    const officialP = (async () => {
      const fb = await searchOfficialKugouSong(keyword, page || 1);
      if (fb && Array.isArray(fb.data) && fb.data.length) return fb;
      return null;
    })();
    const won = await raceFirstWithData([officialP]);
    return won || { isEnd: true, data: [] };
  },

  /**
   * 获取播放地址
   * v0.7.0：三腿竞速——官方直连（dfid + privilege 预检 + v5/url，免费歌
   * 整首、VIP 干净让路）与中转 1 次同时开火，74520 设 700ms hedge，
   * 第一条带有效 URL 的胜出，全局 deadline 8s；已验过的整首链接缓存
   * 5 分钟，同歌同音质同时只取一次。中转 URL 先过试听黑名单（T2）；
   * 中转对 VIP 是直接 404 而不是给试听。全失败抛错，宿主降档重试。
   * @param {{id: string}} song    歌曲对象（id 实为酷狗 hash）
   * @param {string}       quality 音质档位
   */
  async getMediaSource(song, quality) {
    const headers = { "User-Agent": UA, Referer: "http://www.kugou.com/" };
    const cacheKey = "kg:" + song.id + ":" + (quality || "standard");

    // T4：缓存命中直接返回（只缓存已验过是整首的链接）
    const hit = getCachedMediaUrl(cacheKey);
    if (hit) return hit;
    // T4：在途去重——同歌同音质同时只取一次
    const pending = mediaInflight.get(cacheKey);
    if (pending) return pending;

    const task = (async () => {
      // v0.6.4：发中转的同时启动 74520 登录（已登录复用会话），
      // hedge 到时解析不用再等登录；无账号时直接返回 false，不发请求、不阻塞。
      dl74520Login().catch(() => {});

      // v0.7.0 腿 0：官方直连（dfid + privilege 预检 + v5/url + 验真），
      // 免费歌整首胜出；VIP/失败静默返回 null 落中转/74520，绝不回试听
      const officialLeg = legCooling("official")
        ? Promise.resolve(null)
        : fetchKgOfficialMedia(song, quality);

      // T1 腿 A：中转 1 次（v0.5.2，不重试、不等），URL 过试听黑名单才算胜出

      // T1 腿 B：74520 解析，700ms hedge——中转若快速回整首则不触发
      // v0.6.2：中转失败后走 74520 兜底（2026-11-24 中转大面积 404 回退）。
      // 74520 只能解析非 VIP 酷狗歌（VIP 四档全 404），无账号静默跳过。
      // v0.7.5 自动版：官方连续失败>=2 时 hedge=0 立即开火；
      // 官方提前回空也立即触发，不干等（不多打请求）。
      let hedgeTimer = null;
      let dlFired = false;
      const dlLeg = new Promise((resolve) => {
        const fireDl = async () => {
          if (dlFired) return;
          dlFired = true;
          if (hedgeTimer) clearTimeout(hedgeTimer);
          try {
            const dl = await resolveDl74520Url("kugou", song.id, quality, {
              title: song.title,
              author: song.artist,
            });
            // v0.8.4：74520 腿同样验整首，试听绝不胜出/入缓存
            resolve(
              dl && dl.url && (await verifyKgFullTrack(dl.url, song, false))
                ? dl
                : null
            );
          } catch (e) {
            resolve(null);
          }
        };
        hedgeTimer = setTimeout(fireDl, kgOfficialFailStreak >= 2 ? 0 : 700);
        Promise.resolve(officialLeg).then((v) => {
          if (!v) fireDl();
        });
      });

      // T1：第一条带有效 URL 的胜出；全局 deadline 8s
      // v0.7.0：官方腿加入竞速，deadline 不变，官方腿不能拖住播放
      // v0.8.5 legacy/getdata 兜底：standard/low 立即并行；
      // high/super 延后 900ms，不抢 74520 高音质，官方全灭立即开火
      const legacyLeg = new Promise((resolve) => {
        let fired = false;
        const fire = async () => {
          if (fired) return;
          fired = true;
          try { resolve(await fetchKgLegacyMedia(song)); }
          catch (e) { resolve(null); }
        };
        if (quality === "high" || quality === "super") {
          setTimeout(fire, 900);
          Promise.resolve(officialLeg).then((v) => { if (!v) fire(); }); // v0.8.6 官方全灭立即开火（旧版再等900ms与注释矛盾）
        } else fire();
      });
      const winner = await raceMediaLegs([officialLeg, legacyLeg, dlLeg], 9000);
      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (winner && winner.url) {
        setCachedMediaUrl(cacheKey, winner);
        return winner;
      }
      noteDl74520Failure(song.id);
      throw new Error("获取播放链接失败" + (dl74520Diag() ? "；" + dl74520Diag() : ""));
    })();

    mediaInflight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      mediaInflight.delete(cacheKey);
    }
  },

  /**
   * 获取 LRC 歌词 + 翻译
   * @param {{id: string, duration?: number}} song 歌曲对象（id 实为酷狗 hash）
   *
   * 歌词仍走中转站（与原来一样）。翻译走酷狗官方歌词接口：
   * 先按 hash 查 lyric id 与 accesskey，再下 KRC 解开取翻译。
   * KRC 拿不到或解不开时只返回歌词、不带翻译，不影响正常显示。
   * v0.4.8：中转 lyric 失败时走官方 fmt=lrc 兜底（再失败走 fmt=krc 转 LRC）；
   * 全失败返回 null，不抛错。
   */
  async getLyric(song) {
    // v0.8.9：原文与翻译共用一次候选搜索并行下载，
    // 翻译封顶 1500ms 不拖原文；全失败返回 null 不抛错
    const both = await fetchKugouLyricBoth(song);
    if (!both) return null;
    const translation = await Promise.race([
      both.translationP,
      new Promise((r) => setTimeout(() => r(""), 1500)),
    ]);
    return { rawLrc: dl74520LyricPrefix(song.id) + both.rawLrc, translation };
  },

  /**
   * 获取歌曲评论（v0.4.0 新增，原版没有这个方法）
   *
   * MusicFree 评论区调的就是这个方法，返回 { isEnd, data: [] }，
   * 每条评论是 { id, nickName, avatar, comment, like, createAt, location }。
   *
   * 注意：中转站没实现评论接口（action=comment 返回 400
   * “unknown action: comment”），所以这里走酷狗官方网关
   * gateway.kugou.com（x-router 指到 m.comment.service.kugou.com），
   * 参数 r=comments/getCommentWithLike、code=articulossong，
   * key = MD5(appid + salt + clientver + clienttime)，概念版用 lite 参数。
   * 酷狗的 hash 就是歌曲 id（32 位十六进制）。
   *
   * @param {{id: string, title?: string}} song 歌曲对象（id 为酷狗 hash）
   * @param {number} page 页码（从 1 开始）
   */
  async getMusicComments(song, page) {
    const hash = String(song.id || "");
    const pageNo = page && page > 0 ? page : 1;
    const pagesize = 20;
    // v0.4.8：官方网关失败重试一次（最多 2 次）；全失败返回空，不阻塞播放页
    let response = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const clienttime = Math.floor(Date.now() / 1000);
        const key = md5Ascii(
          KG_CMT_APPID + KG_CMT_SALT + KG_CMT_CLIENTVER + clienttime
        );
        response = await axios.get(KG_CMT_GATEWAY, {
          params: {
            r: "comments/getCommentWithLike",
            code: KG_CMT_CODE,
            extdata: hash,
            childrenname: song.title || "",
            p: pageNo,
            pagesize,
            kugouid: 0,
            ver: 6,
            clienttoken: "",
            appid: KG_CMT_APPID,
            clientver: KG_CMT_CLIENTVER,
            mid: "",
            clienttime,
            key,
            uuid: "-",
            dfid: "-",
          },
          headers: {
            "x-router": KG_CMT_ROUTER,
            "User-Agent": UA,
          },
          timeout: 10000,
        });
        break;
      } catch (e) {
        response = null;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }
    }
    if (!response) {
      return { isEnd: true, data: [] };
    }
    const body = response.data || {};
    const list = Array.isArray(body.list) ? body.list : [];
    const total = body.count || 0;
    return {
      isEnd: total ? pageNo * pagesize >= total : list.length < pagesize,
      data: list.map(formatKugouComment),
    };
  },

  /**
   * 获取歌单详情（v0.4.0 新增，原版没有这个方法）
   *
   * 打开已保存 / 导入的歌单时 MusicFree 调这个方法。
   * 复用歌单接口：listid 走 playlist_songs，gcid 走 playlist_gcid。
   *
   * @param {{id?: string, title?: string, artist?: string, artwork?: string, coverImg?: string, description?: string}} sheet 歌单对象
   * @param {number} page 页码（从 1 开始）
   */
  async getMusicSheetInfo(sheet, page) {
    const rawId = String(sheet.id || "");
    const pageNo = page && page > 0 ? page : 1;
    const pagesize = 50;
    // 伪歌单 id（每日推荐/最近收听/我的云盘）复用 getTopListDetail 的专属逻辑，
    // 否则 playlist_songs 拿不到歌会返回空（2026-11-21 自查发现）。
    if (rawId === "recom" || rawId === "history" || rawId === "cloud") {
      const d = await this.getTopListDetail(sheet);
      return {
        isEnd: true,
        musicList: d.musicList || [],
        sheetItem: {
          id: rawId,
          title: sheet.title || d.title || "酷狗歌单",
          artist: sheet.artist || "",
          artwork: sheet.artwork || "",
          description: sheet.description || d.description || "",
        },
      };
    }
    const isGcid = /^gcid_/i.test(rawId);
    const listid = isGcid ? "" : rawId.replace(/^pl:/i, "");
    if (!rawId) {
      return { isEnd: true, musicList: [] };
    }
    // 主路：中转 playlist_songs / playlist_gcid（带一次重试）
    const body = await callKgProxy(
      isGcid
        ? { action: "playlist_gcid", gcid: rawId, page: pageNo, pagesize }
        : { action: "playlist_songs", listid, page: pageNo, pagesize },
      10000
    );
    if (
      body &&
      body.code === 0 &&
      body.data &&
      Array.isArray(body.data.songs)
    ) {
      const songs = body.data.songs;
      const total = body.data.total || 0;
      return {
        isEnd: total
          ? (pageNo - 1) * pagesize + songs.length >= total
          : songs.length < pagesize,
        musicList: songs.map(normalizeSong),
        sheetItem: {
          id: rawId,
          title: sheet.title || "酷狗歌单",
          artist: sheet.artist || "",
          artwork: sheet.artwork || sheet.coverImg || "",
          description: sheet.description || "",
        },
      };
    }
    // v0.4.8 兜底：官方 special/song（listid 即 specialid；gcid 无官方对应接口）
    if (!isGcid && listid) {
      const fb = await fetchKugouSpecialSongs(listid, pageNo, pagesize);
      if (fb && fb.data.length) {
        return {
          isEnd: fb.isEnd,
          musicList: fb.data,
          sheetItem: {
            id: rawId,
            title: sheet.title || "酷狗歌单",
            artist: sheet.artist || "",
            artwork: sheet.artwork || sheet.coverImg || "",
            description: sheet.description || "",
          },
        };
      }
    }
    return { isEnd: true, musicList: [] };
  },

  /**
   * 获取单曲元信息
   * v0.4.8：中转失败时回填输入歌曲自身信息（标题/歌手/专辑/封面/时长），
   * 不返回 null（宿主刷新元信息时不阻塞）。
   * @param {{id: string, title?: string, artist?: string}} song
   */
  async getMusicInfo(song) {
    const body = await callKgProxy({ id: song.id }, 10000);
    if (body && body.code === 0 && body.data) {
      const data = body.data;
      return {
        id: String(data.id || song.id),
        platform: "风誰·酷狗",
        title: data.name || song.title || "未知歌曲",
        artist: data.artist || song.artist || "未知歌手",
        album: data.album || "",
        artwork: toHttps(data.cover),
        // v0.4.5：同上，中转 duration 是毫秒，转秒
        duration: Math.floor((data.duration || 0) / 1000),
      };
    }
    // v0.8.9：缺封面/时长且有歌名时搜同首歌按 hash 对上补全
    // （历史/收藏歌曲常只有 id+歌名，此前恒回空封面）
    const base = {
      id: String(song.id || "").toLowerCase(),
      platform: "风誰·酷狗",
      title: song.title || "未知歌曲",
      artist: song.artist || "未知歌手",
      album: song.album || "",
      artwork: song.artwork || "",
      duration: song.duration || 0,
      _albumId: String(song._albumId || ""),
      _albumAudioId: String(song._albumAudioId || ""),
      _privilege: Number(song._privilege) || 0,
    };
    if ((!base.artwork || !base.duration) && song.title) {
      try {
        const kw = song.artist ? song.title + " " + song.artist : song.title;
        const res = await searchOfficialKugouSong(kw, 1);
        const hit = res && res.data.find((x) => x.id === base.id);
        if (hit) {
          base.artwork = base.artwork || hit.artwork || "";
          base.album = base.album || hit.album || "";
          base.duration = base.duration || hit.duration || 0;
          base._albumId = base._albumId || hit._albumId || "";
          base._albumAudioId = base._albumAudioId || hit._albumAudioId || "";
          base._privilege = base._privilege || hit._privilege || 0;
        }
      } catch (e) {}
    }
    return base;
  },

  // v0.8.1 推荐歌单：酷狗公开推荐接口已下线，复用官方歌单搜索
  // 按分类词拉取，结果 id 为 specialid，getMusicSheetInfo 可直接打开。
  async getRecommendSheetTags() {
    const tags = ["热门", "华语", "欧美", "日韩", "粤语", "民谣", "摇滚", "电子", "轻音乐", "伤感", "治愈", "运动"];
    return {
      pinned: tags.slice(0, 4).map((t) => ({ id: t, title: t })),
      data: [{ title: "分类", data: tags.map((t) => ({ id: t, title: t })) }],
    };
  },

  async getRecommendSheetsByTag(tag, page) {
    const keyword = (tag && (tag.id || tag.title)) || "热门";
    return searchKugouSheet(keyword, page || 1);
  },

  /**
   * 返回推荐位分组：
   *   - 「个性推荐」：每日推荐 30 首
   *   - 「我的音乐」：最近收听 / 我的云盘 + 用户自建歌单列表（需登录态）
   * 注意：未登录情况下 user_playlist 接口可能失败，此时只返回个性推荐
   */
  async getTopLists() {
    // v0.8.9：每日推荐/最近收听/云盘/我的歌单依赖已死中转，
    // 此前每日推荐恒显示但详情恒空、无封面（空壳入口）。
    // 下线空壳，只留官方榜单；已保存的伪歌单详情仍走
    // getTopListDetail 原分支（空结果，不崩）。
    const ranks = await fetchKgRankList();
    return ranks.length ? [{ title: "酷狗榜单", data: ranks }] : [];
  },

  /**
   * 推荐位详情：根据 sheetId 类型路由
   *   - "rank:<rankid>"      官方榜单（v0.4.9 新增，走 mobilecdn rank/song）
   *   - "recom"               每日推荐
   *   - "history"             最近收听
   *   - "cloud"               我的云盘
   *   - "pl:<listid>"         用户歌单（分页拉取，最多 10 页兜底）
   * v0.4.9：所有分支统一补封面（withKgTopCover），之前返回里没有任何封面字段。
   */
  async getTopListDetail(sheet, pageNo) {
    const sheetId = String(sheet.id || "");

    // —— 官方榜单（"rank:<rankid>"，v0.4.9 新增）——
    if (sheetId.indexOf("rank:") === 0) {
      const rankid = sheetId.slice(5);
      const fb = await fetchKgRankSongs(rankid, pageNo || 1);
      if (!fb || !fb.data.length) {
        return { isEnd: true, musicList: [] };
      }
      return withKgTopCover(sheet, fb.data, {
        isEnd: (pageNo || 1) * 100 >= (fb.total || 0) || fb.data.length < 100,
      });
    }

    // —— 每日推荐 ——
    // v0.4.8：中转调用带一次重试，失败返回空，不抛错
    if (sheetId === "recom") {
      const body = await callKgProxy({ action: "recom" }, 15000);
      if (
        !body ||
        body.code !== 0 ||
        !body.data ||
        !Array.isArray(body.data.songs)
      ) {
        return { isEnd: true, musicList: [] };
      }
      return withKgTopCover(sheet, body.data.songs.map(normalizeSong), {
        isEnd: true,
      });
    }

    // —— 最近收听 ——
    if (sheetId === "history") {
      const body = await callKgProxy({ action: "user_history" }, 10000);
      if (
        !body ||
        body.code !== 0 ||
        !body.data ||
        !Array.isArray(body.data.songs)
      ) {
        return { isEnd: true, musicList: [] };
      }
      // 最近收听里只返回 name + artist + hash，需要过滤掉 hash 为空的脏数据
      const songs = body.data.songs
        .map((s) => ({
          id: String(s.hash || ""),
          platform: "风誰·酷狗",
          title: s.name || "未知歌曲",
          artist: s.artist || "未知歌手",
          duration: 0,
        }))
        .filter((s) => s.id !== "");
      return withKgTopCover(sheet, songs, { isEnd: true });
    }

    // —— 我的云盘 ——
    if (sheetId === "cloud") {
      const body = await callKgProxy(
        { action: "user_cloud", page: 1, pagesize: 50 },
        10000
      );
      if (
        !body ||
        body.code !== 0 ||
        !body.data ||
        !Array.isArray(body.data.songs)
      ) {
        return { isEnd: true, musicList: [] };
      }
      const songs = body.data.songs
        .map((s) => ({
          id: String(s.hash || ""),
          platform: "风誰·酷狗",
          title: s.name || "未知歌曲",
          artist: s.artist || "未知歌手",
          album: s.album || "",
          artwork: toHttps(s.cover),
          // v0.4.5：同上，中转 duration 是毫秒，转秒
          duration: Math.floor((s.duration || 0) / 1000),
        }))
        .filter((s) => s.id !== "");
      // 云盘上传文件本身无封面：列表没给、歌也没图时搜同首歌补一张
      const extraCover = songs.some((s) => s.artwork)
        ? ""
        : await resolveKgCloudCover(body.data.songs);
      return withKgTopCover(
        Object.assign({}, sheet, {
          coverImg: sheet.coverImg || extraCover,
          artwork: sheet.artwork || extraCover,
        }),
        songs,
        { isEnd: true }
      );
    }

    // —— 用户歌单（"pl:<listid>"）——
    if (sheetId.indexOf("pl:") === 0) {
      const listid = sheetId.slice(3);
      const allSongs = [];
      let page = 1;
      while (true) {
        const body = await callKgProxy(
          {
            action: "playlist_songs",
            listid,
            page,
            pagesize: 50,
          },
          10000
        );
        if (
          !body ||
          body.code !== 0 ||
          !body.data ||
          !Array.isArray(body.data.songs) ||
          !body.data.songs.length
        ) {
          break;
        }
        allSongs.push(...body.data.songs.map(normalizeSong));
        // 拉满总数或 10 页就停（10 页 = 500 首）
        if (allSongs.length >= (body.data.total || 0) || page >= 10) {
          break;
        }
        page += 1;
      }
      // v0.4.8：中转一首没拉到时走官方 special/song 兜底
      // v0.8.9：分页拉全，上限 20 页=1000 首（此前只回前 50 首）
      if (!allSongs.length) {
        const collected = await fetchAllKugouSpecialSongs(listid);
        if (collected.length) {
          return withKgTopCover(sheet, collected, { isEnd: true });
        }
      }
      return withKgTopCover(sheet, allSongs, { isEnd: true });
    }

    return { isEnd: true, musicList: [] };
  },

  /**
   * 导入歌单 / 专辑 / 单曲分享
   * 支持三种输入：
   *   1. https://t.kugou.com/xxx  分享短链
   *      - 优先匹配 gcid_xxx 直接走 playlist_gcid
   *      - 否则匹配 special/single/数字 id 走 playlist_songs
   *      - 都匹配不到就调 resolve_share 让后端解析
   *   2. gcid_xxxxxx              直接当 gcid 用
   *   3. 纯数字                   直接当 listid 用
   * @param {string} input 用户输入
   * @returns {Array<object> | null}
   */
  async importMusicSheet(input) {
    const text = String(input == null ? "" : input).trim();
    if (!text) {
      return null;
    }

    let gcid = "";
    let listid = "";

    if (/^https?:\/\//i.test(text)) {
      // 链接形式
      // 先尝试从 URL 里直接抽出 gcid
      const gcidMatch = text.match(/(gcid_[A-Za-z0-9_]+)/);
      if (gcidMatch) {
        gcid = gcidMatch[1];
      } else {
        // 再尝试抽出 listid（数字）
        const listidMatch =
          text.match(/special\/single\/(\d+)/) ||
          text.match(/plist\/list\/(\d+)/) ||
          text.match(/[?&](?:id|specialid|listid)=(\d+)/);
        if (listidMatch) {
          listid = listidMatch[1];
        }
      }
    } else if (/^gcid_/i.test(text)) {
      // 形如 gcid_xxx
      gcid = text;
    } else {
      // 纯数字当 listid
      const numMatch = text.match(/\d+/);
      if (numMatch) {
        listid = numMatch[0];
      }
    }

    if (!gcid && !listid) {
      return null;
    }

    // 循环分页拉取歌曲列表（gcid 和 listid 走不同的 action）
    const allSongs = [];
    let page = 1;
    while (true) {
      const body = await callKgProxy(
        gcid
          ? {
              action: "playlist_gcid",
              gcid,
              page,
              pagesize: 50,
            }
          : {
              action: "playlist_songs",
              listid,
              page,
              pagesize: 50,
            },
        10000
      );
      if (
        !body ||
        body.code !== 0 ||
        !body.data ||
        !Array.isArray(body.data.songs) ||
        !body.data.songs.length
      ) {
        break;
      }
      allSongs.push(...body.data.songs.map(normalizeSong));
      if (allSongs.length >= (body.data.total || 0) || page >= 10) {
        break;
      }
      page += 1;
    }

    // v0.4.8：中转一首没拉到时走官方 special/song 兜底（listid 即 specialid）
    // v0.8.9：分页拉全（此前只回前 50 首，841 首歌单被截断），
    // 上限 20 页=1000 首防无限拉
    if (!allSongs.length && listid) {
      const collected = await fetchAllKugouSpecialSongs(listid);
      if (collected.length) return collected;
    }

    return allSongs.length ? allSongs : null;
  },

  /**
   * 获取歌手作品（v0.4.6 新增，原版没有）
   * MusicFree 进入歌手详情页时调这个方法。type="music" 拉歌曲，
   * type="album" 拉专辑，均走酷狗官方 mobilecdn 接口。接口失败返回空，不抛错。
   * v0.4.8：歌曲分支官方失败时走官方搜歌按歌手名过滤兜底；专辑分支失败重试一次。
   * @param {{id?: string, _singerId?: string, name?: string, artist?: {id?: string}}} artistItem 歌手对象
   * @param {number} page 页码（从 1 开始）
   * @param {string} type "music" 或 "album"
   */
  async getArtistWorks(artistItem, page, type) {
    const singerId =
      artistItem._singerId || artistItem.id || (artistItem.artist && artistItem.artist.id) || "";
    if (!singerId) {
      return { isEnd: true, data: [] };
    }
    const pageNo = page && page > 0 ? page : 1;
    const pageSize = 20;
    const name = artistItem.name || artistItem.title || "";
    if (type === "album") {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await axios.get(KG_MOBILE + "/singer/album", {
            params: { format: "json", singerid: singerId, page: pageNo, pagesize: pageSize },
            headers: { "User-Agent": KG_MOBILE_UA },
            timeout: 10000,
          });
          const d = (response.data && response.data.data) || {};
          const list = Array.isArray(d.info) ? d.info : [];
          const total = Number(d.total) || 0;
          return {
            isEnd: total > 0 ? pageNo * pageSize >= total : list.length < pageSize,
            data: list.map((al) => ({
              id: String(al.albumid || ""),
              platform: "风誰·酷狗",
              title: al.albumname || "未知专辑",
              artist: name,
              artwork: toHttps((al.imgurl || "").replace("{size}", "240")),
              _albumId: String(al.albumid || ""),
            })).filter((a) => a.id),
          };
        } catch (e) {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 600));
          }
        }
      }
      return { isEnd: true, data: [] };
    }
    // 歌曲分支：主路 mobilecdn singer/song
    try {
      const response = await axios.get(KG_MOBILE + "/singer/song", {
        params: { format: "json", singerid: singerId, page: pageNo, pagesize: pageSize },
        headers: { "User-Agent": KG_MOBILE_UA },
        timeout: 10000,
      });
      const d = (response.data && response.data.data) || {};
      const list = Array.isArray(d.info) ? d.info : [];
      const total = Number(d.total) || 0;
      if (list.length) {
        return {
          isEnd: total > 0 ? pageNo * pageSize >= total : list.length < pageSize,
          data: list
            .map((s) => normalizeKugouSingerSong(s, name))
            .filter((s) => s.id),
        };
      }
    } catch (e) {
      // 官方失败，落到搜歌过滤兜底
    }
    // 兜底：官方搜歌按歌手名过滤，只取该歌手的歌
    // v0.8.9：过滤不到就回空，不再拿无关歌曲充数（歌手 id
    // 无效/无作品时此前会串一页别人的歌）；多歌手分隔符全认
    if (name) {
      const fb = await searchOfficialKugouSong(name, pageNo);
      if (fb && fb.data.length) {
        const mine = fb.data.filter((s) =>
          String(s.artist || "")
            .split(/[/、,&]/)
            .map((x) => x.trim())
            .includes(name.trim())
        );
        return { isEnd: fb.isEnd, data: mine };
      }
    }
    return { isEnd: true, data: [] };
  },

  /**
   * 获取歌手详情（v0.4.6 新增，原版没有）
   * 返回 IArtistItem：头像、简介（intro）、热门歌曲 musicList。
   * 接口失败时返回原对象兜底，不抛错，避免阻塞歌手页。
   * v0.4.8：singer/info 失败时走搜歌手 + 搜歌拼热门歌曲兜底（头像无官方替代，
   * 用搜索结果里的头像或留空；简介缺失是降级、可接受）。
   * @param {{id?: string, _singerId?: string, name?: string, avatar?: string, artist?: {id?: string}}} artistItem 歌手对象
   */
  async getArtistInfo(artistItem) {
    const singerId =
      artistItem._singerId || artistItem.id || (artistItem.artist && artistItem.artist.id) || "";
    if (!singerId) {
      return artistItem || {};
    }
    try {
      const response = await axios.get(KG_MOBILE + "/singer/info", {
        params: { singerid: singerId },
        headers: { "User-Agent": KG_MOBILE_UA },
        timeout: 10000,
      });
      const d = (response.data && response.data.data) || {};
      if (d.singername || d.imgurl || d.intro) {
        const name = d.singername || artistItem.name || artistItem.title || "未知歌手";
        // imgurl 里带 {size} 占位符，换成 240 才是真实地址
        const avatar = toHttps((d.imgurl || "").replace("{size}", "240")) || artistItem.avatar || artistItem.artwork || "";
        // 顺带拉热门歌曲（前 10 首）放进 musicList
        let musicList = [];
        try {
          const songs = await this.getArtistWorks(
            { id: String(singerId), name },
            1,
            "music"
          );
          musicList = (songs.data || []).slice(0, 10);
        } catch (e) {
          musicList = [];
        }
        return {
          id: String(singerId),
          platform: "风誰·酷狗",
          name,
          title: name,
          avatar,
          artwork: avatar,
          description: d.intro || artistItem.description || "",
          musicList,
          _singerId: String(singerId),
        };
      }
    } catch (e) {
      // 官方失败，落到搜索拼装兜底
    }
    // 兜底：搜歌手（取头像）+ 搜歌（取热门歌曲）
    const name = artistItem.name || artistItem.title || "";
    if (name) {
      try {
        const [searchRes, songsRes] = await Promise.all([
          axios.get(KG_MOBILE + "/search/singer", {
            params: { format: "json", keyword: name, page: 1, pagesize: 5, showtype: 1 },
            headers: { "User-Agent": KG_MOBILE_UA },
            timeout: 8000,
          }).catch(() => null),
          searchOfficialKugouSong(name, 1),
        ]);
        const found = ((searchRes?.data?.data) || []).map(formatKugouArtist).filter((a) => a.id)[0];
        const avatar = found
          ? await fetchKugouSingerAvatar(found.id)
          : "";
        const songs = songsRes && songsRes.data.length
          ? songsRes.data.filter((s) => String(s.artist || "").split("/")[0].trim() === name.trim()).slice(0, 10)
          : [];
        return {
          id: String((found && found.id) || singerId),
          platform: "风誰·酷狗",
          name: (found && found.name) || name,
          title: (found && found.name) || name,
          avatar: avatar || artistItem.avatar || artistItem.artwork || "",
          artwork: avatar || artistItem.avatar || artistItem.artwork || "",
          description: artistItem.description || "",
          musicList: songs,
          _singerId: String((found && found.id) || singerId),
        };
      } catch (e) {
        // 兜底也失败，返回原对象
      }
    }
    return artistItem;
  },

  /**
   * 获取专辑详情（v0.7.0：官方 album/song 优先）
   * 官方拿不到时落中转 playlist_songs，再落官方 special/song 兜底。
   * @param {{id?: string, albumId?: string, _albumId?: string, title?: string, artist?: string, artwork?: string}} album
   * @param {number} page 页码
   */
  async getAlbumInfo(album, page) {
    const albumId = album.id || album.albumId || album._albumId || "";
    const albumItem = {
      id: String(albumId),
      platform: "风誰·酷狗",
      title: album.title || "酷狗专辑",
      artist: album.artist || "",
      artwork: album.artwork || "",
    };
    // 主路：官方 album/song
    const official = await fetchKugouAlbumSongs(albumId, page || 1, 50);
    if (official && official.data.length) {
      // album/song 不给 album_name，用专辑名回填歌曲 album 字段
      official.data.forEach((x) => { if (!x.album) x.album = albumItem.title; });
      return {
        isEnd: official.isEnd,
        albumItem,
        musicList: official.data,
      };
    }
    // 兜底一：中转 playlist_songs（概念版里专辑 ≈ 特殊歌单）
    const body = await callKgProxy(
      {
        action: "playlist_songs",
        listid: String(albumId),
        page: page || 1,
        pagesize: 50,
      },
      10000
    );
    if (
      body &&
      body.code === 0 &&
      body.data &&
      Array.isArray(body.data.songs) &&
      body.data.songs.length
    ) {
      return {
        isEnd: true,
        albumItem,
        musicList: body.data.songs.map(normalizeSong),
      };
    }
    // 兜底二：官方 special/song
    const fb = await fetchKugouSpecialSongs(albumId, page || 1, 50);
    if (fb && fb.data.length) {
      return {
        isEnd: fb.isEnd,
        albumItem,
        musicList: fb.data,
      };
    }
    return { isEnd: true, albumItem, musicList: [] };
  },
};
