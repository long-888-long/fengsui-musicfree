/**
 * wy-fengsui.js — 风誰·网易云 插件 v0.4.12
 * 风誰制作，仅供个人使用。二开自 Z·网易云原版（wenshao 原作，
 * Super Z 反编译），原作者致谢保留。74520 解析兜底为第三方服务，
 * 作者 Yuyyy（https://linux.do/t/topic/3218803）。
 * 变更历史见仓库 CHANGELOG.md。公共层（竞速/冷却/缓存/74520/试听
 * 黑名单）由 shared/ 构建注入，模板见 wy-fengsui.template.js。
 * v0.4.1（2026-12-21）：新增官方 weapi 播放腿（海棠下线补位）。
 * v0.4.11（2027-01-01）：74520 诊断加固——失败真因透传抛错
 * （账号错/令牌/超时/网络不通分开报）、两档并行、超时放宽、
 * 竞速 deadline 12s→20s 给 74520 腿留足时间。
 * v0.4.10（2027-01-01 桌面+安卓深度自查）：官方接口统一带
 * Cookie os=pc（不带歌单只回 10 首预览、专辑回 -462 风控）；
 * 歌单截断时 v6 端点 trackIds 批量补全；封面/头像统一缩图
 * https；导入单曲补 platform；歌词空 ti 注入、ti 门禁放宽
 * 包含匹配；搜索/歌词补失败兜底腿。
 */

const axios = require("axios");

// v0.3.5：原中转 ws.suol.cc 解析被撤已死，BASE_URL/SERVER
// 及全部死腿摘除，全走官方直连。

// 网易云官方直连（搜索用，不登录也能搜）
const NETEASE_API = "https://music.163.com";

// v0.4.10：官方接口统一请求头。实测（2027-01-01 VM）：不带
// Cookie 时 /api/playlist/detail 只回 10 首预览（trackCount 也
// 被截成 10，600 首歌单只拿到 10 首）、/api/album 回 -462 风控；
// 带 Cookie os=pc 后歌单回全量、专辑 200。UA/Referer 单独带
// 无效，关键是 Cookie。桌面 Node axios 三头都真发；安卓 RN
// 若剥掉 Cookie/UA/Referer 也不比旧版差，歌单另有 v6 兜底。
const WY_HEADERS = {
  Referer: "https://music.163.com/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
  Cookie: "os=pc; appver=2.9.7",
};

/**
 * 音质映射：把宿主统一的音质档位转成网易云的 bitrate（bps）
 */
const BR_MAP = {
  low: 128000,
  standard: 192000,
  high: 320000,
  super: 999000, // FLAC 无损
};

const Q_RANK = { low: 0, standard: 1, high: 2, super: 3 };

/**
 * 中转实际给的码率 → 音质档位（中转常只给 128k，低于所要档位时
 * 如实告诉宿主实际档位，不冒充高音质；2026-12-09 v0.2.5 新增）。
 */
function brToQuality(br) {
  const b = Number(br) || 0;
  if (b >= 999000) return "super";
  if (b >= 320000) return "high";
  if (b >= 192000) return "standard";
  if (b > 0) return "low";
  return null;
}

/**
 * 把网易云返回的歌曲对象归一化成 MusicFree 通用结构
 * 注意：网易云用 _songId 字段保留原始 id，避免被宿主转换
 * 兼容两种字段风格：官方 v1 搜索给 artists/album/duration，中转
 * cloudsearch 给 ar/al/dt，两边都要认。
 * @param {object} song 网易云原始歌曲对象
 */
/** v0.4.5：网易封面原图常 260KB-1.5MB，统一缩到 300（实测
 * 267KB→16KB）；非 music.126.net 或已带 param 不动。 */
function wyCover(u) {
  const s = String(u || "").replace("http://", "https://");
  if (!s || !/music\.126\.net/.test(s) || /[?&]param=/.test(s)) return s;
  return s + (s.includes("?") ? "&" : "?") + "param=300y300";
}

function formatSong(song) {
  const artists = song.artists || song.ar || [];
  const album = song.album || song.al || {};
  return {
    id: String(song.id),
    platform: "风誰·网易云",
    title: song.name || "未知",
    artist: artists.map((a) => a.name).join("/") || "未知歌手",
    album: album.name || "",
    artwork: wyCover(album.picUrl || ""),
    duration: Math.floor((song.duration || song.dt || 0) / 1000), // ms → s
    _songId: String(song.id), // 防止宿主把 id 转成其他形式后丢失原始 id
  };
}

/**
 * 把网易云原始歌手对象归一化成 MusicFree IArtistItem
 * 协议字段：id（必填）、name（必填）、avatar（必填）、fans、description、
 * musicList、albumList。搜索结果里只有 id/name/picUrl，简介与作品在
 * getArtistInfo 里再补。
 * @param {object} a 网易云 artist 对象（id/name/picUrl/albumSize/musicSize）
 * @returns {object} IArtistItem
 */
function formatArtist(a) {
  const pic = wyCover(a.picUrl || "");
  return {
    id: String(a.id),
    platform: "风誰·网易云",
    name: a.name || "未知歌手",
    title: a.name || "未知歌手",
    avatar: pic,
    artwork: pic,
    description:
      (a.musicSize ? a.musicSize + " 首歌曲" : "") +
      (a.albumSize ? " · " + a.albumSize + " 张专辑" : ""),
    _artistId: String(a.id),
  };
}

/**
 * 把网易云专辑搜索结果归一化成 MusicFree 专辑项
 * 官方 /api/v1/search/get type=10 返回：id/name/artist/artists/picUrl/size
 * @param {object} al 专辑对象
 * @returns {object}
 */
function formatAlbum(al) {
  const artist =
    (al.artist && al.artist.name) ||
    (Array.isArray(al.artists) ? al.artists.map((a) => a.name).filter(Boolean).join("/") : "") ||
    "";
  return {
    id: String(al.id),
    platform: "风誰·网易云",
    title: al.name || "未知专辑",
    artist,
    artwork: wyCover(al.picUrl || ""),
    _albumId: String(al.id),
  };
}

/**
 * 把网易云歌单搜索结果归一化成 MusicFree 歌单项
 * 官方 /api/v1/search/get type=1000 返回：id/name/coverImgUrl/creator/trackCount
 * @param {object} pl 歌单对象
 * @returns {object}
 */
function formatSheet(pl) {
  // 搜索歌单给 coverImgUrl，推荐歌单（personalized）给 picUrl，两边都认
  const cover = wyCover(pl.coverImgUrl || pl.picUrl || "");
  return {
    id: String(pl.id),
    platform: "风誰·网易云",
    title: pl.name || "未知歌单",
    artist: (pl.creator && pl.creator.nickname) || "",
    artwork: cover,
    coverImg: cover,
    description:
      (pl.trackCount ? pl.trackCount + " 首" : "") ||
      pl.copywriter ||
      "",
    _uid: String(pl.id),
  };
}

// 标题里的版本标记：带这些的一般是翻唱/改编版，不是原唱，原唱重排时往后放
const COVER_MARKERS = [
  "女声版", "男声版", "童声", "DJ版", "DJ舞曲", "钢琴版", "钢琴曲",
  "Live", "live", "翻唱", "Remix", "remix", "完整版", "正式版",
  "弦乐版", "吉他版", "竖琴", "八音盒", "纯享版", "加速版",
  "原唱", // 真原唱的标题就是歌名本身，不会特意写“原唱”二字；写了的反而是翻唱在蹭
];

/**
 * 批量补封面（v0.0.11 新增，v0.0.15 补官方兜底）
 * 官方搜索 /api/v1/search/get 返回的 album 对象只有 picId、没有 picUrl，
 * picId 拼不出封面 URL（4 种拼法实测全 404），官方 song/detail 也没有 picUrl。
 * 中转 song/detail 一次能批量补 15 首的 picUrl（https 直链），所以搜索后统一补一次。
 * v0.0.15：中转补封面失败时走官方 api/song/detail 兜底（它返回 al.picUrl），
 * 保证中转挂了封面也不空。只补 artwork 为空的歌；失败不阻塞搜索（返回原数组）。
 * @param {Array<object>} songs formatSong 后的歌曲
 * @returns {Promise<Array<object>>}
 */
async function fillArtworkFromDetail(songs) {
  const missing = songs.filter((s) => !s.artwork && s._songId);
  if (!missing.length) return songs;
  const ids = missing.map((s) => s._songId).join(",");
  // v0.3.5：只走官方 api/song/detail（死中转主路摘除，
  // 原串行先等中转超时才落官方，搜歌白等）
  try {
    const response = await axios.get(NETEASE_API + "/api/song/detail", {
      params: { ids: "[" + ids + "]" },
      timeout: 5000,
      headers: WY_HEADERS,
    });
    const map = {};
    for (const d of response.data?.songs || []) {
      const pic = d.album?.picUrl || d.al?.picUrl;
      if (d.id != null && pic) map[String(d.id)] = pic;
    }
    for (const song of missing) {
      const url = map[String(song._songId)];
      if (url) song.artwork = wyCover(url);
    }
  } catch (e) {
    // 补封面失败不阻塞搜索
  }
  return songs;
}

/**
 * 原唱重排（v0.0.10 新增）：把最像原唱的排前面。
 * 原唱的标题通常就是歌名本身、干干净净；翻唱常在标题后加版本标记。
 * 只重排、不删结果；分数相同保持原顺序。
 * @param {Array<object>} songs 归一化后的歌曲（formatSong 之后）
 * @param {string} keyword 搜索关键词
 */
function rankOriginalsFirst(songs, keyword) {
  const kw = String(keyword || "").trim().toLowerCase();
  const scored = songs.map((s, idx) => {
    let score = 0;
    const title = String(s.title || "");
    const lower = title.toLowerCase();
    // 标题与关键词完全一致（干净的原唱标题）加分
    if (kw && lower === kw) score += 3;
    // 带版本标记的往后放
    if (COVER_MARKERS.some((m) => lower.includes(m.toLowerCase()))) score -= 3;
    return { s, score, idx };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map((x) => x.s);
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

/**
 * 把网易云官方评论接口返回的一条评论归一化成 MusicFree 的评论结构
 * 格式按官方 bilibili 示例插件的 formatComment：
 *   { id, nickName, avatar, comment, like, createAt, location }
 * @param {object} c 网易云评论对象
 */
function formatNetEaseComment(c) {
  const user = c.user || {};
  const loc = (c.ipLocation && c.ipLocation.location) || "";
  // v0.0.12：截掉评论末尾的 "\n[歌曲：XXX]" 引用行——评论者把歌附在评论上时
  // 网易云接口会在 content 末尾追加这一行；在歌自己的评论区里它是多余的
  // 死文字（网易云 App 里是个可点的卡片，到 MusicFree 只剩一行纯文字）。
  // 只截末尾这一行，正文不动。注意冒号是半角 ":"（实测原始文本如此）。
  const comment = (c.content || "").replace(/\n\[歌曲[:：][^\]]*\]\s*$/, "");
  return {
    id: c.commentId,
    nickName: user.nickname || "未知用户",
    avatar: wyCover(user.avatarUrl || ""),
    comment: comment,
    like: c.likedCount || 0,
    createAt: c.time || 0, // 网易云 time 已是毫秒时间戳
    location: loc || undefined,
  };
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
 * 体积下限（T2）：判试听的最低门槛。30 秒试听（128k 约 480KB）对
 * 4 分钟的歌（下限约 720KB）直接判掉；时长未知时只要求大于 128KB。
 * @param {number} size 文件大小（字节）
 * @param {number} durationSec 歌曲时长（秒），未知传 0
 * @returns {boolean} 达到下限返回 true
 */
function passesSizeFloor(size, durationSec) {
  const floor = Math.max(128 * 1024, (Number(durationSec) || 0) * 3000);
  return size >= floor;
}

/**
 * 探针取文件总大小（T2）：先 HEAD（1.5s）读 Content-Length；HEAD 无长度时
 * 再 Range 探针（GET + Range: bytes=0-0，1.5s）读 Content-Range 总量；
 * 都探不到返回 0（调用方 fail-open，不阻塞播放）。
 * @param {string} url 直链
 * @returns {Promise<number>} 文件总大小（字节），探不到返回 0
 */
async function probeAudioSize(url) {
  try {
    const res = await axios.head(url, { timeout: 1500, maxRedirects: 5 });
    const len = Number(res.headers && res.headers["content-length"]);
    if (len && len > 0) return len;
  } catch (e) {}
  try {
    const res = await axios.get(url, {
      headers: { Range: "bytes=0-0" },
      timeout: 1500,
      maxRedirects: 5,
    });
    const cr = res.headers && res.headers["content-range"];
    if (cr) {
      const m = /\/(\d+)\s*$/.exec(String(cr));
      if (m) return Number(m[1]);
    }
    const len = Number(res.headers && res.headers["content-length"]);
    if (len && len > 0) return len;
  } catch (e) {}
  return 0;
}

/**
 * 验中转直链是不是整首（T2 验真链，替代 v0.0.18 的纯 HEAD）：
 * 黑名单先行 → 已知大小时按体积判（下限 + 信号1/2 + 高音质体积比对），
 * 不花请求；大小未知时探针取长度，探不到则 fail-open（不阻塞）。
 * 体积比对只在要高音质（high/super）时做，128k/320k 只做下限。
 * @param {string} url 直链
 * @param {number} size 中转给的文件大小（字节），未知传 0
 * @param {number} br 中转给的码率（bps），未知传 0
 * @param {number} durationSec 歌曲时长（秒），未知传 0
 * @param {string} quality 请求的音质档位
 * @param {number} requestedBr 所要档位的码率（bps）
 * @returns {Promise<boolean>} 是整首返回 true
 */
async function verifyRelayAudioUrl(url, size, br, durationSec, quality, requestedBr) {
  if (isTrialAudioUrl(url)) return false;
  const dur = Number(durationSec) || 0;
  const knownSize = Number(size) || 0;
  const knownBr = Number(br) || 0;
  if (knownSize > 0) {
    if (!passesSizeFloor(knownSize, dur)) return false;
    // 体积比对按中转实际给的码率算（防试听冒充整首），不按所要档位算：
    // 中转常只给 128k，拿 320k 去算会把整首 128k 也误判成试听拒掉
    // （2026-12-09 实测：免费歌董小姐 128k/4.4MB 被旧算法拒掉报无音源）。
    const checkBr = knownBr > 0 ? knownBr : requestedBr;
    if (dur > 0 && checkBr > 0) {
      const expected = (dur * checkBr) / 8;
      if (knownSize < expected * 0.6) return false;
    }
    if (dur <= 0 && knownSize < 2000000) return false;
    return true;
  }
  const len = await probeAudioSize(url);
  if (!len) return true;
  if (!passesSizeFloor(len, dur)) return false;
  // 探针无码率可认时按“隐含码率”判：文件大小按全长折算低于 48kbps，
  // 说明只是个短试听，不是一首完整的歌（128k 整首折算约 128kbps）。
  if (dur > 0) {
    const impliedBr = (len * 8) / dur;
    if (impliedBr < 48000) return false;
  }
  return true;
}

/**
 * 海棠腿（v0.3.4）：中转解析被撤后补的播放腿。
 * GET https://musicapi.haitangw.net/music/wy_song_kw.php?id=<id>&level=<lv>
 * 响应 {code:200,data:{url,size:"8.92 MB",duration:"3分53秒",quality}}。
 * 档位：low/standard→standard、high→exhigh、super→lossless。
 * 海棠首调可能极慢（冷启动实测 115s、热了 0.5s），timeout 必须 cap
 * 6000，绝不阻塞与 74520 的竞速；超时/异常静默返回 null 靠其它腿。
 */
const HAITANG_LEVEL = { low: "standard", standard: "standard", high: "exhigh", super: "lossless" };
// 各档期望码率（bps）：standard 实给约 128k、exhigh 320k、lossless
// FLAC 可变码率取 800k 作期望（阈值 0.5× 即隐含码率下限 400k，
// 试听/被降档的 mp3 都会被判掉，正常 FLAC 不误杀）。
const HAITANG_EXPECTED_BR = { standard: 128000, exhigh: 320000, lossless: 800000 };
// 海棠档位 → 宿主实际档位（standard 实给 128k，如实报 low 不冒充）
const HAITANG_QUALITY = { standard: "low", exhigh: "high", lossless: "super" };
// v0.3.6 海棠 404 自动版：连续 404 计数。>=2 判定端点已死，
// getMediaSource 里 74520 摘 hedge 立即开火；任一次回 200 清零
// （端点恢复），自动加回 700ms hedge。只认 404 业务码/HTTP 404，
// 试听拒掉、429 冷却、无版权等其它空结果不计数、不清零。
let haitang404Streak = 0;

/** 解析海棠 size 字段："8.92 MB" / "892 KB" / 纯数字字节 → 字节数，解析不了返回 0 */
function parseHaitangSize(size) {
  if (typeof size === "number" && size > 0) return size;
  if (!size || typeof size !== "string") return 0;
  const m = /([\d.]+)\s*(B|KB|MB|GB)?/i.exec(size.replace(/,/g, ""));
  if (!m) return 0;
  const n = parseFloat(m[1]);
  if (!n || n <= 0) return 0;
  const unit = (m[2] || "B").toUpperCase();
  const mult = { B: 1, KB: 1024, MB: 1024 * 1024, GB: 1024 * 1024 * 1024 }[unit] || 1;
  return n * mult;
}

/** 解析海棠 duration 字段："3分53秒" / "03:53" / 纯秒数 → 秒，解析不了返回 0 */
function parseHaitangDuration(duration) {
  if (typeof duration === "number" && duration > 0) return duration;
  if (!duration || typeof duration !== "string") return 0;
  const s = duration.trim();
  let m = /(?:(\d+)\s*时)?\s*(?:(\d+)\s*分)?\s*(\d+)\s*秒/.exec(s);
  if (m) return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + Number(m[3]);
  m = /^(?:(\d+):)?(\d+):(\d+)$/.exec(s);
  if (m) return (Number(m[1]) || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  const n = Number(s);
  return n > 0 ? n : 0;
}

/** 海棠 quality 字段 → 宿主档位；认不出返回 null（调用方按所请档位推定） */
function haitangActualQuality(quality) {
  if (quality == null) return null;
  const q = String(quality).toLowerCase();
  if (/lossless|flac|super|无损/.test(q)) return "super";
  if (/exhigh|320/.test(q)) return "high";
  if (/standard|128|192/.test(q)) return "low";
  return null;
}

async function resolveHaitangUrl(song, quality, headers) {
  if (legCooling("haitang")) return null;
  const songId = song._songId || song.id;
  const level = HAITANG_LEVEL[quality] || "exhigh";
  try {
    const response = await axios.get(
      "https://musicapi.haitangw.net/music/wy_song_kw.php",
      {
        params: { id: songId, level },
        timeout: 6000,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        },
      }
    );
    const body = response.data || {};
    // 429 限流冷却海棠腿 60 秒；400/404 等业务错本就只打 1 次不重试
    if (body.code === 429) {
      coolLeg("haitang");
      return null;
    }
    if (body.code === 404) {
      haitang404Streak++;
      return null;
    }
    if (body.code !== 200) return null;
    haitang404Streak = 0; // 端点活着（哪怕这首是试听被拒），恢复 hedge
    const data = body.data || {};
    const url = data.url || null;
    if (!url) return null;
    if (isTrialAudioUrl(url)) return null;
    // lossless 回加密文件（.ncm 等）/异常档位：该档返回 null 靠其它腿
    const urlPath = String(url).split(/[?#]/)[0].toLowerCase();
    if (/\.(ncm|mflac|mgg|qmc\w*|kgm|kwm)$/.test(urlPath)) return null;
    if (/encrypt|加密/.test(String(data.quality || "").toLowerCase())) return null;

    // 验大小 fail-closed：优先响应 size 与时长折算，<0.5×期望判试听；
    // size 缺失则 HEAD 探长度（timeout 1500），探不到返回 null。
    const songDur = Number(song.duration) || 0;
    const respDur = parseHaitangDuration(data.duration);
    // 响应时长明显短于歌曲时长 = 只给了试听片段
    if (songDur > 0 && respDur > 0 && respDur < songDur * 0.5) return null;
    const dur = songDur > 0 ? songDur : respDur;
    if (!dur) return null; // 没时长无从折算验真，fail-closed 靠其它腿
    let size = parseHaitangSize(data.size);
    if (!size) {
      try {
        const head = await axios.head(url, { timeout: 1500, maxRedirects: 5, headers });
        size = Number(head.headers && head.headers["content-length"]) || 0;
      } catch (e) {
        return null;
      }
      if (!size) return null;
    }
    const expected = (dur * (HAITANG_EXPECTED_BR[level] || 320000)) / 8;
    if (size < expected * 0.5) return null;
    if (!passesSizeFloor(size, dur)) return null;

    const res = { url, headers };
    const aq = haitangActualQuality(data.quality) || HAITANG_QUALITY[level];
    if (aq && Q_RANK[aq] < (Q_RANK[quality] ?? 2)) res.quality = aq;
    return res;
  } catch (e) {
    if (httpStatusOf(e) === 429) coolLeg("haitang");
    if (httpStatusOf(e) === 404) haitang404Streak++;
    return null;
  }
}

/**
 * 官方 weapi 腿（v0.4.1）：海棠网易端点下线后补的不依赖第三方的官方腿。
 * POST music.163.com/weapi/song/enhance/player/url/v1，params 为
 * AES-128-CBC 两次加密（固定 presetKey + 固定 secKey 同值，沙箱
 * crypto-js），encSecKey 为 RSA(反转 secKey) 预计算常量（公开
 * 客户端手法，xiage 同路）。匿名出免费歌整首，VIP 回试听信息或
 * 空 URL——试听门禁照旧：freeTrialInfo 非空、空 URL、体积折算
 * 不足一律拒，落 74520。机房/境外 IP 官方常回空 URL（地区限制），
 * 手机住宅 IP 为准；失败静默返回 null，不阻塞竞速。
 */
const WEAPI_LEVEL = {
  low: ["standard", "mp3"],
  standard: ["higher", "mp3"],
  high: ["exhigh", "mp3"],
  super: ["lossless", "flac"],
};
const WEAPI_PRESET = "0CoJUm6Qyw8W8jud";
const WEAPI_IV = "0102030405060708";
const WEAPI_ENC_SEC_KEY =
  "bf50d0bcf56833b06d8d1219496a452a1d860fd58a14c0aafba3e770104ca77dc6856cb310ed3309039e6865081be4ddc2df52663373b20b70ac25b4d0c6ca466daef6b50174e93536e2d580c49e70649ad1936584899e85722eb83ceddfb4f56c1172fca5e60592d0e6ee3e8e02be1fe6e53f285b0389162d8e6ddc553857cd";
let _cryptoJs = null;
function weapiAes(text) {
  if (!_cryptoJs) _cryptoJs = require("crypto-js");
  const enc = (t) =>
    _cryptoJs.AES.encrypt(
      _cryptoJs.enc.Utf8.parse(t),
      _cryptoJs.enc.Utf8.parse(WEAPI_PRESET),
      {
        iv: _cryptoJs.enc.Utf8.parse(WEAPI_IV),
        mode: _cryptoJs.mode.CBC,
        padding: _cryptoJs.pad.Pkcs7,
      }
    ).toString();
  return enc(enc(text));
}

async function resolveWeapiUrl(song, quality, headers) {
  if (legCooling("weapi")) return null;
  const songId = song._songId || song.id;
  const [level, encodeType] = WEAPI_LEVEL[quality] || WEAPI_LEVEL.high;
  try {
    const payload = JSON.stringify({
      ids: "[" + songId + "]",
      level,
      encodeType,
      csrf_token: "",
    });
    const body =
      "params=" +
      encodeURIComponent(weapiAes(payload)) +
      "&encSecKey=" +
      encodeURIComponent(WEAPI_ENC_SEC_KEY);
    const response = await axios.post(
      "https://music.163.com/weapi/song/enhance/player/url/v1?csrf_token=",
      body,
      {
        timeout: 5000,
        headers: {
          Referer: "https://music.163.com/",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: "os=pc; appver=2.9.7",
        },
      }
    );
    const d =
      response.data && response.data.data && response.data.data[0];
    if (!d || !d.url) return null;
    if (d.freeTrialInfo) return null; // VIP 试听，拒，落 74520
    const url = String(d.url).replace(/^http:\/\//i, "https://");
    if (isTrialAudioUrl(url)) return null;
    // 体积验真：官方给 size+br，按时长折算 <0.6×期望判试听拒掉
    const dur = Number(song.duration) || 0;
    const size = Number(d.size) || 0;
    const br = Number(d.br) || 0;
    if (size > 0) {
      if (!passesSizeFloor(size, dur)) return null;
      if (dur > 0 && br > 0 && size < ((dur * br) / 8) * 0.6) return null;
    }
    const res = { url, headers };
    const aq = brToQuality(br);
    if (aq && Q_RANK[aq] < (Q_RANK[quality] ?? 2)) res.quality = aq;
    return res;
  } catch (e) {
    if (httpStatusOf(e) === 429) coolLeg("weapi");
    return null;
  }
}


/**
 * 官方 eapi 腿（v0.4.4，学 colder/yt-dlp 公开流程重写）：
 * interface3 eapi，AES-128-ECB 报文（path-分隔符-json-分隔符-md5）。
 * 海棠 404 已多日、weapi 手机出链未验，eapi 作第二官方腿并行。
 * freeTrialInfo 非空即试听拒；体积按 size/br/时长折算 fail-closed；
 * 直链不升 https（authSecret 按原 scheme 签，升了可能 403）。
 * VM 实测 2026-12-29：《晴天》exhigh 整首 320k，《董小姐》404。
 */
function eapiParams(path, payload) {
  if (!_cryptoJs) _cryptoJs = require("crypto-js");
  const json = JSON.stringify(payload);
  const digest = _cryptoJs.MD5("nobody" + path + "use" + json + "md5forencrypt")
    .toString(_cryptoJs.enc.Hex);
  const text = path + "-36cd479b6b5-" + json + "-36cd479b6b5-" + digest;
  const enc = _cryptoJs.AES.encrypt(
    _cryptoJs.enc.Utf8.parse(text),
    _cryptoJs.enc.Utf8.parse("e82ckenh8dichen8"),
    { mode: _cryptoJs.mode.ECB, padding: _cryptoJs.pad.Pkcs7 }
  );
  return enc.ciphertext.toString(_cryptoJs.enc.Hex).toUpperCase();
}

async function resolveEapiUrl(song, quality, headers) {
  if (legCooling("eapi")) return null;
  const songId = song._songId || song.id;
  const [level, encodeType] = WEAPI_LEVEL[quality] || WEAPI_LEVEL.high;
  try {
    const payload = {
      ids: "[" + songId + "]",
      level,
      encodeType,
      header: { os: "pc", appver: "8.0.0", channel: "netease" },
    };
    const response = await axios.post(
      "https://interface3.music.163.com/eapi/song/enhance/player/url/v1",
      "params=" + eapiParams("/api/song/enhance/player/url/v1", payload),
      {
        timeout: 5000,
        headers: {
          Referer: "https://music.163.com",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: "os=pc; appver=8.0.0; channel=netease",
        },
      }
    );
    const d = response.data && response.data.data && response.data.data[0];
    if (!d || !d.url) return null;
    if (d.freeTrialInfo) return null;
    const url = String(d.url);
    if (isTrialAudioUrl(url)) return null;
    const dur = Number(song.duration) || 0;
    const size = Number(d.size) || 0;
    const br = Number(d.br) || 0;
    if (size > 0) {
      if (!passesSizeFloor(size, dur)) return null;
      if (dur > 0 && br > 0 && size < ((dur * br) / 8) * 0.6) return null;
    } else if (dur > 60) {
      return null; // 无体积元数据且非短歌，fail-closed
    }
    const res = { url, headers };
    const aq = brToQuality(br);
    if (aq && Q_RANK[aq] < (Q_RANK[quality] ?? 2)) res.quality = aq;
    return res;
  } catch (e) {
    if (httpStatusOf(e) === 429) coolLeg("eapi");
    return null;
  }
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

/**
 * 6 个固定榜单的内置封面（2026-11-21 从官方接口实测取得，https 直链）：
 * 榜单封面极少变动，仅作 /api/toplist 拉取失败时的兜底。
 * 注意：2250011882 官方现名“抖音排行榜”、60198 官方现名“美国Billboard榜”，
 * 列表标题已改成官方名（v0.0.19，用户点头）。
 */
const WY_TOP_COVERS = {
  3778678: "https://p2.music.126.net/0SUEG8yDACfx0Bw2MYFv4Q==/109951170048519512.jpg",
  3779629: "https://p2.music.126.net/5guhqPBTcIrrhLBotgaT6w==/109951170048511751.jpg",
  2884035: "https://p2.music.126.net/BaP9nrocNTL3gGThysv4eQ==/109951170091896587.jpg",
  19723756: "https://p2.music.126.net/rIi7Qzy2i2Y_1QD7cd0MYA==/109951170048506929.jpg",
  2250011882: "https://p1.music.126.net/8sRm2fQNh_KZeWmJ1sRhQQ==/109951165611408950.jpg",
  60198: "https://p1.music.126.net/rwRsVIJHQ68gglhA6TNEYA==/109951165611413732.jpg",
};

/**
 * 拉歌单全量（v0.4.10）：先 /api/playlist/detail 带 Cookie 头
 * （桌面回全量 tracks）；只回 <=10 首预览时（安卓 Cookie 头被
 * 剥/真小歌单）再查 /api/v6/playlist/detail——它不带 Cookie
 * 也给真 trackCount + 全量 trackIds，曲目靠 song/detail 批量补。
 * @returns {Promise<{detail:object,trackIds:string[],tracks:Array}|null>}
 */
async function fetchPlaylistFull(sheetId) {
  let detail = null;
  try {
    const r = await axios.get(NETEASE_API + "/api/playlist/detail", {
      params: { id: sheetId },
      timeout: 8000,
      headers: WY_HEADERS,
    });
    detail = (r.data && r.data.result) || null;
  } catch (e) {}
  const tracks = (detail && detail.tracks) || [];
  if (detail && tracks.length > 10) return { detail, trackIds: [], tracks };
  try {
    const r = await axios.get(NETEASE_API + "/api/v6/playlist/detail", {
      params: { id: sheetId },
      timeout: 8000,
      headers: WY_HEADERS,
    });
    const pl = (r.data && (r.data.playlist || r.data.result)) || null;
    if (pl && Array.isArray(pl.trackIds) && pl.trackIds.length > tracks.length) {
      return {
        detail: pl,
        trackIds: pl.trackIds.map((t) => String(t.id || t)).filter(Boolean),
        tracks: pl.tracks || [],
      };
    }
  } catch (e) {}
  if (detail) {
    return {
      detail,
      trackIds: Array.isArray(detail.trackIds)
        ? detail.trackIds.map((t) => String(t.id || t)).filter(Boolean)
        : [],
      tracks,
    };
  }
  return null;
}

/**
 * 按 id 批量补歌曲（每批 100、并发 5 批，顺序与重复 id 按
 * 请求 id 还原，不靠 song/detail 返回顺序）。
 */
async function fetchSongsByIds(ids, mapTrack) {
  const batches = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  const out = new Array(batches.length);
  for (let i = 0; i < batches.length; i += 5) {
    await Promise.all(
      batches.slice(i, i + 5).map(async (batch, j) => {
        try {
          const r = await axios.get(NETEASE_API + "/api/song/detail", {
            params: { ids: "[" + batch.join(",") + "]" },
            timeout: 8000,
            headers: WY_HEADERS,
          });
          const byId = {};
          for (const song of (r.data && r.data.songs) || []) byId[String(song.id)] = song;
          out[i + j] = batch.map((id) => byId[id]).filter(Boolean).map(mapTrack);
        } catch (e) {
          out[i + j] = [];
        }
      })
    );
  }
  return out.reduce((acc, x) => acc.concat(x || []), []);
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
  platform: "风誰·网易云",
  version: "0.4.13",
  author: "风誰",
  description: "风誰制作 · 网易云音乐二开专用版（官方直连优先 + 中转兜底，仅供个人使用）",
  primaryKey: ["id"],
  supportedSearchType: ["music", "artist", "album", "sheet"],
  cacheControl: "no-cache",
  hints: {
    importMusicSheet: [
      "支持网易云歌单分享链接或纯数字歌单 id，例如 https://music.163.com/#/playlist?id=19723756",
    ],
    importMusicItem: [
      "支持网易云单曲分享链接或纯数字歌曲 id，例如 https://music.163.com/#/song?id=183879",
    ],
  },

  // 74520 解析账号（v0.1.0 新增）：填 dl.74520.xyz 的账号密码，播放时
  // 本平台拿不到整首就走 74520 解析（网易云 VIP 可解析）。不填也能用，
  // 只是没有这层兜底。账号密码只存在本机插件设置里，不会发到别处。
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
   * 搜索歌曲 / 歌手 / 专辑 / 歌单
   * v0.0.10：改走网易云官方直连搜索（/api/v1/search/get），原唱优先；
   * 官方搜不到/失败时再走原版中转 cloudsearch 兜底；结果再按原唱重排。
   * v0.0.15：补专辑（type=10）与歌单（type=1000）搜索（之前直接返回空）；
   * 官方返回 0 条时也试中转；全失败返回空结果，不抛错（用户无感）。
   * @param {string} keyword    搜索关键字
   * @param {number} pageNo     页码（从 1 开始）
   * @param {string} searchType 搜索类型
   */
  async search(keyword, pageNo, searchType) {
    // 74520 预热：搜歌时后台取令牌+登录，不阻塞搜索结果，点播放时直接解析
    dl74520Login().catch(() => {});
    // v0.0.13：歌手搜索——官方直连 type=100，失败走中转 cloudsearch 兜底
    // v0.2.4：官方与中转并行抢，谁先带数据用谁；官方超时 10s→5s
    if (searchType === "artist") {
      const limit = 10;
      const offset = (pageNo - 1) * limit;
      const officialP = (async () => {
        try {
          const response = await axios.get(NETEASE_API + "/api/v1/search/get", {
            params: { s: keyword, type: 100, offset, limit },
            timeout: 5000,
            headers: WY_HEADERS,
          });
          if (response.data && response.data.code === 200) {
            const result = response.data.result || {};
            const artists = result.artists || [];
            const totalCount = result.artistCount || 0;
            return {
              isEnd: pageNo * limit >= totalCount || !artists.length,
              data: artists.map(formatArtist),
            };
          }
        } catch (e) {}
        return null;
      })();
      const won = await raceFirstWithData([officialP]);
      if (won && won.data.length) return won;
      // v0.4.10：官方空/失败时 cloudsearch 兜底（只在失败时多花一请求）
      try {
        const r = await axios.post(
          NETEASE_API + "/api/cloudsearch/pc",
          "s=" + encodeURIComponent(keyword) + "&type=100&offset=" + offset + "&limit=" + limit,
          { headers: { ...WY_HEADERS, "Content-Type": "application/x-www-form-urlencoded" }, timeout: 5000 }
        );
        const artists = (r.data && r.data.result && r.data.result.artists) || [];
        if (artists.length) {
          const total = (r.data.result && r.data.result.artistCount) || 0;
          return { isEnd: total ? pageNo * limit >= total : artists.length < limit, data: artists.map(formatArtist) };
        }
      } catch (e) {}
      return won || { isEnd: true, data: [] };
    }
    // v0.0.15：专辑 / 歌单搜索——官方直连，失败走中转兜底
    // v0.2.4：官方与中转并行抢，谁先带数据用谁；官方超时 10s→5s
    if (searchType === "album" || searchType === "sheet") {
      const type = searchType === "album" ? 10 : 1000;
      const limit = 10;
      const offset = (pageNo - 1) * limit;
      const totalKey = searchType === "album" ? "albumCount" : "playlistCount";
      const listKey = searchType === "album" ? "albums" : "playlists";
      const format = searchType === "album" ? formatAlbum : formatSheet;
      const tryParse = (body) => {
        if (!body || body.code !== 200) return null;
        const result = body.result || {};
        const list = result[listKey] || [];
        const total = result[totalKey] || 0;
        return {
          isEnd: total ? pageNo * limit >= total : list.length < limit,
          data: list.map(format).filter((x) => x.id),
        };
      };
      const officialP = (async () => {
        try {
          const response = await axios.get(NETEASE_API + "/api/v1/search/get", {
            params: { s: keyword, type, offset, limit },
            timeout: 5000,
            headers: WY_HEADERS,
          });
          const parsed = tryParse(response.data);
          if (parsed && parsed.data.length) return parsed;
        } catch (e) {}
        return null;
      })();
      const won = await raceFirstWithData([officialP]);
      if (won && won.data.length) return won;
      try {
        const r = await axios.post(
          NETEASE_API + "/api/cloudsearch/pc",
          "s=" + encodeURIComponent(keyword) + "&type=" + type + "&offset=" + offset + "&limit=" + limit,
          { headers: { ...WY_HEADERS, "Content-Type": "application/x-www-form-urlencoded" }, timeout: 5000 }
        );
        const parsed = tryParse(r.data);
        if (parsed && parsed.data.length) return parsed;
      } catch (e) {}
      return won || { isEnd: true, data: [] };
    }
    if (searchType !== "music") {
      return { isEnd: true, data: [] };
    }

    const limit = 15;
    const offset = (pageNo - 1) * limit;

    // v0.2.4：官方与中转并行抢，谁先带数据用谁；官方超时 10s→5s
    // （原来是官方先、官方 0 条才试中转；现在两边同时发，官方 0 条
    // 时官方候选返回 null，中转有数据即胜出，语义不变）
    const officialP = (async () => {
      try {
        const response = await axios.get(NETEASE_API + "/api/v1/search/get", {
          params: { s: keyword, type: 1, offset, limit },
          timeout: 5000,
          headers: WY_HEADERS,
        });
        if (response.data && response.data.code === 200) {
          const result = response.data.result || {};
          const songs = result.songs || [];
          const totalCount = result.songCount || 0;
          if (songs.length) {
            const formatted = songs.map(formatSong);
            await fillArtworkFromDetail(formatted);
            return {
              isEnd: pageNo * limit >= totalCount,
              data: rankOriginalsFirst(formatted, keyword),
            };
          }
          // v0.0.15：官方返回 0 条也试中转（官方可能限流/空返回，中转或有结果）
        }
      } catch (e) {}
      return null;
    })();
    // v0.3.0：第二条官方腿 POST /api/cloudsearch/pc（ar/al/dt 字段，
    // formatSong 直接认，封面 al.picUrl 齐全）；与原官方搜索、中转
    // 三路竞速，失败/空返回静默让位，不增加用户等待上限。
    const officialPcP = (async () => {
      try {
        const body =
          "s=" + encodeURIComponent(keyword) +
          "&type=1&offset=" + offset + "&limit=" + limit;
        const response = await axios.post(
          NETEASE_API + "/api/cloudsearch/pc",
          body,
          {
            headers: {
              ...WY_HEADERS,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            timeout: 5000,
          }
        );
        const result = (response.data && response.data.result) || {};
        const songs = result.songs || [];
        if (!songs.length) return null;
        const totalCount = result.songCount || 0;
        const formatted = songs.map(formatSong);
        await fillArtworkFromDetail(formatted);
        return {
          isEnd: pageNo * limit >= totalCount,
          data: rankOriginalsFirst(formatted, keyword),
        };
      } catch (e) {}
      return null;
    })();
    const won = await raceFirstWithData([officialP, officialPcP]);
    return won || { isEnd: true, data: [] };
  },

  /**
   * 获取播放地址
   * v0.2.4：竞速 + 验真链 + 缓存（T1/T2/T4）——腿 A 立即开火，74520 设
   * 700ms hedge（腿 A 快速回整首则 74520 不触发；腿 A 慢/空/试听时 74520
   * 已在途）；第一条验过是整首的胜出，另一路取消；全局 deadline 12s；
   * 已验过的整首链接缓存 5 分钟，同歌同音质同时只取一次。
   * v0.3.4：腿 A 由中转换海棠（中转解析被撤已死），验大小 fail-closed，
   * 已知是试听的链接绝不返回（宁可报无音源）；竞速时序不变。
   * gdstudio/星海/Meting/酷狗跨平台已删（见下“已删”）。
   * @param {{_songId?: string, id: string, duration?: number}} song 歌曲对象
   * @param {string} quality 音质档位
   */
  async getMediaSource(song, quality) {
    const songId = song._songId || song.id;
    const headers = {
      Referer: "https://music.163.com/",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    };
    const cacheKey = "wy:" + songId + ":" + (quality || "standard");

    // T4：缓存命中直接返回（只缓存已验过是整首的链接）
    const hit = getCachedMediaUrl(cacheKey);
    if (hit) return hit;
    // T4：在途去重——同歌同音质同时只取一次
    const pending = mediaInflight.get(cacheKey);
    if (pending) return pending;

    const task = (async () => {
      // v0.2.4：发腿 A 的同时就启动 74520 登录（已登录直接复用会话），
      // 这样 hedge 到时解析不用再等登录；腿 A 给整首时登录会话留待下次用。
      // 无账号时 dl74520Login 直接返回 false，不发请求、不阻塞。
      dl74520Login().catch(() => {});

      // T1 腿 A：官方 weapi + 海棠立即开火（v0.4.1 官方腿补海棠下线），
      // 验过是整首才算胜出；免费歌官方先出，VIP 官方回空落 74520。
      const weapiLeg = resolveWeapiUrl(song, quality, headers);
      const eapiLeg = resolveEapiUrl(song, quality, headers);
      // 海棠端点长期 404 且偶发挂起（实测挂满 6s timeout 拖住
      // 竞速抛错）；等待上限 cap 3s，超时按空腿处理、后台请求自生自灭
      const haitangLeg = Promise.race([
        resolveHaitangUrl(song, quality, headers),
        new Promise((r) => setTimeout(() => r(null), 3000)),
      ]);

      // T1 腿 B：74520 解析，500ms hedge——官方/海棠快速回整首则不
      // 触发；两腿都提前回空也立即触发，不干等 hedge 剩余时间。
      let hedgeTimer = null;
      let dlFired = false;
      const dlLeg = new Promise((resolve) => {
        const fireDl = async () => {
          if (dlFired) return;
          dlFired = true;
          if (hedgeTimer) clearTimeout(hedgeTimer);
          try {
            const dl = await resolveDl74520Url("neteasemusic", songId, quality, {
              title: song.title,
              author: song.artist,
            });
            resolve(dl || null);
          } catch (e) {
            resolve(null);
          }
        };
        hedgeTimer = setTimeout(fireDl, 500);
        Promise.all([weapiLeg, eapiLeg, haitangLeg]).then(([w, e, h]) => {
          if (!w && !e && !h) fireDl();
        });
      });

      // T1：第一条验过是整首的胜出；全局 deadline 12s
      const winner = await raceMediaLegs([weapiLeg, eapiLeg, haitangLeg, dlLeg], 9000);
      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (winner && winner.url) {
        setCachedMediaUrl(cacheKey, winner);
        return winner;
      }
      noteDl74520Failure(songId);
      throw new Error("该歌曲暂无音源（可能需 VIP 或已下架）" + (dl74520Diag() ? "；" + dl74520Diag() : ""));
    })();

    mediaInflight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      mediaInflight.delete(cacheKey);
    }
  },

  /**
   * 获取 LRC 歌词
   * v0.3.0：改官方优先——/api/song/lyric（lv=-1&kv=-1&tv=-1，不登录
   * 也能拉，lrc + tlyric 都有）；官方无歌词/失败时中转 lyric 静默
   * 兜底；全失败返回 {rawLrc:""}，不抛错（用户无感）。
   * @param {{_songId?: string, id: string}} song
   */
  async getLyric(song) {
    const songId = song._songId || song.id;
    // 主路 music.163.com，空/失败时 api.music.163.com 同接口兜底一次
    for (const host of [NETEASE_API, "https://api.music.163.com"]) {
      try {
        const response = await axios.get(host + "/api/song/lyric", {
          // v0.4.7：lv=1 会过滤歌词版本=1 的新歌（实测《慢半拍》空词），-1 取最新版
          params: { id: songId, lv: -1, kv: -1, tv: -1 },
          timeout: 3000,
          headers: WY_HEADERS,
        });
        if (response.data && response.data.code === 200) {
          const rawLrc = response.data.lrc?.lyric || "";
          if (rawLrc) {
            // v0.4.0：中文歌 tlyric 常是只有时间戳的空翻译（或单个反斜杠），
            // 原样透传会让 App 对齐错位；去时间戳/标签后无实际文字则返回空。
            let translation = response.data.tlyric?.lyric || "";
            const stripped = translation
              .replace(/\[[^\]]*\]/g, "")
              .replace(/\\/g, "")
              .trim();
            if (!stripped) translation = "";
            const tiM = rawLrc.match(/\[ti:([^\]]*)\]/);
            // 不用 \p{L}：老 Hermes（RN<0.75）不支持 Unicode 属性转义，
            // 正则字面量直接 SyntaxError 整插件加载失败；用显式区间代替
            const norm = (x) =>
              String(x || "")
                .toLowerCase()
                .replace(/[^a-z0-9\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, "");
            const tiNorm = tiM ? norm(tiM[1]) : "";
            const titleNorm = norm(song.title);
            // v0.4.8：[ti:] 为空不是串位，只在 ti 非空时门禁。
            // v0.4.10：门禁放宽包含匹配——标题带 (Live)/后缀、ti 是
            // 干净歌名时不误杀；完全不沾边才判串位返回空。
            if (
              tiNorm &&
              titleNorm &&
              tiNorm !== titleNorm &&
              !titleNorm.includes(tiNorm) &&
              !tiNorm.includes(titleNorm)
            ) {
              return { rawLrc: "" };
            }
            // 无 ti 或 ti 为空：注入歌曲标题/歌手，宿主结构化歌词不显示空题
            const head = "[ti:" + (song.title || "") + "]\n[ar:" + (song.artist || "") + "]\n";
            const outLrc = !tiM
              ? head + rawLrc
              : tiNorm
                ? rawLrc
                : rawLrc.replace(/\[ti:[^\]]*\]/, "[ti:" + (song.title || "") + "]");
            return { rawLrc: dl74520LyricPrefix(songId) + outLrc, translation };
          }
        }
      } catch (e) {
        // 本腿失败，换兜底域名
      }
    }
    return { rawLrc: dl74520LyricPrefix(songId) };
  },

  /**
   * 获取歌曲评论（v0.0.3 新增，原版没有这个方法）
   *
   * MusicFree 评论区调的就是这个方法，返回 { isEnd, data: [] }，
   * 每条评论是 { id, nickName, avatar, comment, like, createAt, location }。
   *
   * 注意：中转站 ws.suol.cc 没有实现评论接口（comment/music 返回
   * 404“wy_php 未实现该接口”），所以这里直连网易云官方评论接口
   * /api/v1/resource/comments/R_SO_4_{id}。
   * 第一页先放热门评论，再接普通评论；翻页按 offset 接着拉。
   * v0.0.15：主路 music.163.com 失败时走 api.music.163.com 兜底（同接口、
   * 不同域名）；全失败返回空，不抛错（用户无感）。
   *
   * @param {{_songId?: string, id: string}} musicItem 歌曲对象
   * @param {number} page 页码（从 1 开始）
   */
  async getMusicComments(musicItem, page) {
    const songId = musicItem._songId || musicItem.id;
    const pageNo = page && page > 0 ? page : 1;
    const limit = 20;
    const offset = (pageNo - 1) * limit;
    const params = { limit, offset };
    const headers = WY_HEADERS;
    // 主路 music.163.com，兜底 api.music.163.com（同接口不同域名）
    let response = null;
    try {
      response = await axios.get(
        "https://music.163.com/api/v1/resource/comments/R_SO_4_" + songId,
        { params, headers, timeout: 10000 }
      );
    } catch (e) {
      try {
        response = await axios.get(
          "https://api.music.163.com/api/v1/resource/comments/R_SO_4_" + songId,
          { params, headers, timeout: 8000 }
        );
      } catch (e2) {
        return { isEnd: true, data: [] };
      }
    }
    const data = (response && response.data) || {};
    const total = data.total || 0;
    let list = [];
    // 第一页先放热门评论
    if (pageNo === 1 && Array.isArray(data.hotComments)) {
      list = list.concat(data.hotComments.map(formatNetEaseComment));
    }
    if (Array.isArray(data.comments)) {
      list = list.concat(data.comments.map(formatNetEaseComment));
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
    const got = (data.comments || []).length;
    return {
      isEnd: offset + got >= total,
      data: deduped,
    };
  },

  /**
   * 获取单曲详情（用于宿主刷新歌曲的封面 / 专辑 / 时长）
   * v0.0.15：主路中转 song/detail，失败时走官方 api/song/detail 兜底。
   * 失败时返回空对象而非抛错，避免阻塞 UI
   * @param {{_songId?: string, id: string, artwork?: string, album?: string, duration?: number}} song
   */
  async getMusicInfo(song) {
    if (song && song.artwork && song.duration && song.album) return { artwork: wyCover(song.artwork), album: song.album, duration: song.duration };
    const songId = song._songId || song.id;
    const build = (detail) => ({
      artwork: wyCover((detail.al?.picUrl || detail.album?.picUrl) || song.artwork || ""),
      album: (detail.al?.name || detail.album?.name) || song.album,
      duration: Math.floor(((detail.dt || detail.duration) || 0) / 1000) || song.duration,
    });
    try {
      const response = await axios.get(NETEASE_API + "/api/song/detail", {
        params: { ids: "[" + songId + "]" },
        timeout: 3000,
        headers: WY_HEADERS,
      });
      const detail = (response.data?.songs || []).find((x) => String(x.id) === String(songId));
      if (detail) return build(detail);
    } catch (e) {
      // 兜底也失败，返回空对象
    }
    return { artwork: wyCover((song && song.artwork) || ""), album: song && song.album, duration: song && song.duration };
  },

  /**
   * 获取歌手作品（v0.0.13 新增，原版没有）
   * MusicFree 进入歌手详情页时调这个方法。type="music" 拉热门歌曲，
   * type="album" 拉专辑。接口失败返回空，不抛错。
   * v0.0.15：歌曲分支官方失败时走中转 artist/top/song 兜底（实测可用）；
   * 专辑分支中转未实现 artist/album（404），官方失败时只重试一次。
   * @param {{id?: string, _artistId?: string, artist?: {id?: string}}} artistItem 歌手对象
   * @param {number} page 页码（从 1 开始）
   * @param {string} type "music" 或 "album"
   */
  async getArtistWorks(artistItem, page, type) {
    const artistId =
      artistItem._artistId || artistItem.id || (artistItem.artist && artistItem.artist.id) || "";
    if (!artistId) {
      return { isEnd: true, data: [] };
    }
    const pageNo = page && page > 0 ? page : 1;
    const limit = 20;
    if (type === "album") {
      const offset = (pageNo - 1) * limit;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await axios.get(
            NETEASE_API + "/api/artist/albums/" + artistId,
            { params: { limit, offset }, headers: WY_HEADERS, timeout: 8000 }
          );
          // v0.4.10：-460/-462 是风控拦截，重试同一腿无用，直接落 cloudsearch 兜底
          if (response.data && (response.data.code === -460 || response.data.code === -462)) break;
          if (response.data && response.data.code === 200) {
            const albums = response.data.hotAlbums || [];
            return {
              isEnd: albums.length < limit,
              data: albums.map((al) => ({
                id: String(al.id),
                platform: "风誰·网易云",
                title: al.name || "未知专辑",
                artist: (al.artists || []).map((a) => a.name).join("/") || artistItem.name || "",
                artwork: wyCover(al.picUrl || ""),
                _albumId: String(al.id),
              })),
            };
          }
        } catch (e) {}
      }
      try{
        const name=artistItem.name||artistItem.title||"";
        if(name){
          const r=await axios.get(NETEASE_API+"/api/cloudsearch/pc",{params:{s:name,type:10,limit:100,offset:0},headers:WY_HEADERS,timeout:8000});
          const albums=((r.data&&r.data.result&&r.data.result.albums)||[]).filter(al=>String(al.artist&&al.artist.id)===String(artistId));
          const slice=albums.slice(offset,offset+limit);
          if(slice.length) return {isEnd:offset+limit>=albums.length,data:slice.map(al=>({id:String(al.id),platform:"风誰·网易云",title:al.name||"未知专辑",artist:(al.artist&&al.artist.name)||name,artwork:wyCover(al.picUrl),_albumId:String(al.id)}))};
        }
      }catch(e){}
      return { isEnd: true, data: [] };
    }
    // 默认拉热门歌曲：官方接口一次给 50 首，按页切片；
    // 官方失败走中转 artist/top/song 兜底（同接口同结构）
    let songs = null;
    try {
      const response = await axios.get(NETEASE_API + "/api/artist/top/song", {
        params: { id: artistId },
        timeout: 10000,
        headers: WY_HEADERS,
      });
      if (response.data && response.data.code === 200) {
        songs = (response.data.songs || []).map(formatSong);
      }
    } catch (e) {
      // 官方失败，落到中转兜底
    }
    if (!songs) return { isEnd: true, data: [] };
    await fillArtworkFromDetail(songs);
    const start = (pageNo - 1) * limit;
    return {
      isEnd: start + limit >= songs.length,
      data: songs.slice(start, start + limit),
    };
  },

  /**
   * 获取歌手详情（v0.0.13 新增，原版没有）
   * 返回 IArtistItem：头像、简介（briefDesc）、热门歌曲 musicList。
   * 接口失败时返回原对象兜底，不抛错，避免阻塞歌手页。
   * v0.0.15：官方失败时走中转 cloudsearch type=100 按名字回查兜底
   * （头像/曲目数/专辑数，简介缺失是降级、可接受；中转未实现 artists 详情接口）。
   * @param {{id?: string, _artistId?: string, name?: string, avatar?: string, artist?: {id?: string}}} artistItem 歌手对象
   */
  async getArtistInfo(artistItem) {
    const artistId =
      artistItem._artistId || artistItem.id || (artistItem.artist && artistItem.artist.id) || "";
    if (!artistId) {
      return artistItem || {};
    }
    try {
      const response = await axios.get(NETEASE_API + "/api/v1/artist/" + artistId, {
        timeout: 10000,
        headers: WY_HEADERS,
      });
      if (response.data && response.data.code === 200) {
        const a = response.data.artist || {};
        const hotSongs = (response.data.hotSongs || []).slice(0, 10).map(formatSong);
        await fillArtworkFromDetail(hotSongs);
        const pic = wyCover(a.picUrl || artistItem.avatar || artistItem.artwork || "");
        return {
          id: String(a.id || artistId),
          platform: "风誰·网易云",
          name: a.name || artistItem.name || artistItem.title || "未知歌手",
          title: a.name || artistItem.name || artistItem.title || "未知歌手",
          avatar: pic,
          artwork: pic,
          description: a.briefDesc || artistItem.description || "",
          musicList: hotSongs,
          _artistId: String(a.id || artistId),
        };
      }
    } catch (e) {
      // 官方失败，落到中转回查兜底
    }
    return artistItem;
  },

  /**
   * 获取歌单详情
   * v0.3.0：改官方优先——/api/playlist/detail 一次给元信息 + 前 200
   * 首曲目；官方曲目不全（trackCount 超出已返回数）或翻页（page>1）
   * 时走中转 playlist/track/all 补全（每页 500 条），中转失败仍用
   * 官方结果；榜单详情复用本方法，同样官方优先。后端全失败返回空，
   * 不抛错（用户无感）。
   * @param {{_uid?: string, id?: string, _topId?: string, title?: string, artist?: string, artwork?: string}} sheet
   * @param {number} page 页码
   */
  async getMusicSheetInfo(sheet, page) {
    const sheetId = sheet._uid || sheet.id || sheet._topId;
    if (!sheetId) {
      return { isEnd: true, musicList: [] };
    }
    const pageNo = page && page > 0 ? page : 1;
    const limit = 500;
    const offset = (pageNo - 1) * limit;
    const mapTrack = (s) => ({
      id: String(s.id),
      platform: "风誰·网易云",
      title: s.name || "未知",
      artist:
        ((s.ar || s.artists) || []).map((a) => a.name).join("/") ||
        "未知歌手",
      album: (s.al || s.album)?.name || "",
      artwork: wyCover(((s.al || s.album)?.picUrl) || ""),
      duration: Math.floor((s.dt || s.duration || 0) / 1000),
      _songId: String(s.id),
    });
    const sheetItemOf = (detail) => ({
      id: String(sheetId),
      platform: "风誰·网易云",
      title: detail.name || sheet.title,
      artist: detail.creator?.nickname || sheet.artist,
      artwork: wyCover(detail.coverImgUrl || sheet.artwork || ""),
      coverImg: wyCover(detail.coverImgUrl || sheet.artwork || ""),
      description: detail.description || "",
    });

    // v0.4.10：fetchPlaylistFull 带 Cookie 拿全量，截断预览时
    // v6 trackIds 批量补（安卓 Cookie 头被剥也全量）。
    try {
      const full = await fetchPlaylistFull(sheetId);
      if (!full) return { isEnd: true, musicList: [] };
      const { detail, trackIds, tracks } = full;
      const total = Number(detail.trackCount) || trackIds.length || tracks.length;
      let musicList;
      if (trackIds.length > tracks.length) {
        musicList = await fetchSongsByIds(trackIds.slice(offset, offset + limit), mapTrack);
      } else {
        musicList = tracks.slice(offset, offset + limit).map(mapTrack);
      }
      const result = {
        isEnd: offset + limit >= total || musicList.length === 0,
        musicList,
      };
      if (pageNo === 1) result.sheetItem = sheetItemOf(detail);
      return result;
    } catch (e) {
      return { isEnd: true, musicList: [] };
    }
  },

  /**
   * 推荐榜单列表（写死的 6 个固定榜单 ID）
   * v0.0.17：补封面——之前没给 coverImg 字段，榜单列表无图可显。
   * 封面先走官方 /api/toplist 一次拉全（带 coverImgUrl），失败用内置封面兜底。
   */
  async getTopLists() {
    const FIXED_TOPS = [
      { id: "3778678", title: "热歌榜", description: "网易云音乐热歌榜" },
      { id: "3779629", title: "新歌榜", description: "网易云音乐新歌榜" },
      { id: "2884035", title: "原创榜", description: "网易云音乐原创榜" },
      { id: "19723756", title: "飙升榜", description: "网易云音乐飙升榜" },
      { id: "2250011882", title: "抖音排行榜", description: "网易云音乐抖音排行榜" },
      { id: "60198", title: "美国Billboard榜", description: "网易云音乐美国Billboard榜" },
    ];
    const covers = Object.assign({}, WY_TOP_COVERS);
    try {
      const resp = await axios.get(NETEASE_API + "/api/toplist", {
        timeout: 8000,
        headers: WY_HEADERS,
      });
      const list = resp.data?.list || [];
      for (const p of list) {
        if (p && p.id != null && p.coverImgUrl) {
          covers[String(p.id)] = wyCover(p.coverImgUrl);
        }
      }
    } catch (e) {
      // 拉取失败用内置封面，不阻塞列表
    }
    return [
      {
        title: "网易云音乐排行榜",
        data: FIXED_TOPS.map((t) => {
          const cover = wyCover(covers[t.id] || "");
          return {
            id: t.id,
            title: t.title,
            description: t.description,
            coverImg: cover,
            artwork: cover,
            _topId: t.id, // 供 getTopListDetail 复用
          };
        }),
      },
    ];
  },

  /**
   * 榜单详情：复用 getMusicSheetInfo
   * 把榜单当歌单拉就行
   * v0.0.17：封面透传——列表给的 coverImg 带进详情，详情顶层补 coverImg，
   * sheetItem 补 coverImg/artwork（宿主读哪个字段都有图）；封面统一转 https。
   */
  async getTopListDetail(top, page) {
    const topId = top._topId || top.id;
    const listCover = (
      top.coverImg ||
      top.artwork ||
      WY_TOP_COVERS[String(topId)] ||
      ""
    ).replace("http://", "https://");
    const fakeSheet = {
      id: topId,
      title: top.title,
      _uid: topId,
      coverImg: listCover,
      artwork: listCover,
    };
    const res = await this.getMusicSheetInfo(fakeSheet, page);
    const detailCover = (
      (res.sheetItem && res.sheetItem.artwork) ||
      listCover
    ).replace("http://", "https://");
    if (!res.coverImg) {
      res.coverImg = detailCover;
    } else {
      res.coverImg = String(res.coverImg).replace("http://", "https://");
    }
    if (res.sheetItem) {
      if (!res.sheetItem.coverImg) {
        res.sheetItem.coverImg = detailCover;
      } else {
        res.sheetItem.coverImg = String(res.sheetItem.coverImg).replace(
          "http://",
          "https://"
        );
      }
      if (!res.sheetItem.artwork) {
        res.sheetItem.artwork = detailCover;
      } else {
        res.sheetItem.artwork = String(res.sheetItem.artwork).replace(
          "http://",
          "https://"
        );
      }
    }
    return res;
  },

  /**
   * 获取专辑详情（v0.3.0 新增，原版没有）
   * 官方 /api/album/{id} 一次给专辑信息 + 全部曲目（artists/album/
   * duration 字段，formatSong 直接认）；曲目缺封面时用专辑封面补。
   * 失败返回空，不抛错（用户无感）。
   * @param {{id?: string, _albumId?: string, title?: string, artist?: string, artwork?: string}} album
   */
  async getAlbumInfo(album) {
    const albumId = (album && (album._albumId || album.id)) || "";
    if (!albumId) {
      return { isEnd: true, albumItem: {}, musicList: [] };
    }
    // 两条官方腿：/api/album/{id}（曲目在 album.songs）与
    // /api/v1/album/{id}（曲目在顶层 songs）；前者偶发 code -462
    // 风控拦截时换后者，仍失败返回空。
    for (const path of ["/api/album/", "/api/v1/album/"]) {
    try {
      const response = await axios.get(NETEASE_API + path + albumId, {
        timeout: 8000,
        headers: WY_HEADERS,
      });
      const detail = response.data?.album;
      if (response.data?.code === 200 && detail) {
        const cover = wyCover(detail.picUrl || album.artwork || "");
        const artistName =
          (detail.artist && detail.artist.name) ||
          (Array.isArray(detail.artists)
            ? detail.artists.map((a) => a.name).filter(Boolean).join("/")
            : "") ||
          album.artist ||
          "";
        const rawSongs =
          detail.songs && detail.songs.length
            ? detail.songs
            : response.data.songs || [];
        if (!rawSongs.length) continue; // 本腿无曲目，换下一条官方腿
        const songs = rawSongs.map((s) => {
          const song = formatSong(s);
          if (!song.artwork) song.artwork = cover;
          if (!song.album) song.album = detail.name || album.title || "";
          return song;
        });
        return {
          isEnd: true,
          coverImg: cover,
          albumItem: {
            id: String(detail.id || albumId),
            platform: "风誰·网易云",
            title: detail.name || album.title || "未知专辑",
            artist: artistName,
            artwork: cover,
            coverImg: cover,
            description: detail.description || (songs.length ? "共 " + songs.length + " 首" : ""),
            _albumId: String(detail.id || albumId),
          },
          musicList: songs,
        };
      }
    } catch (e) {
      // 本腿失败，换下一条官方腿
    }
    }
    return { isEnd: true, albumItem: {}, musicList: [] };
  },

  /**
   * 推荐歌单标签（v0.3.0 新增）
   * 官方没有干净的匿名标签接口，只给一个置顶“推荐歌单”，对应
   * /api/personalized/playlist 真实数据，不编造分类。
   */
  async getRecommendSheetTags() {
    return {
      pinned: [{ id: "personalized", title: "推荐歌单" }],
      data: [],
    };
  },

  /**
   * 按标签拉推荐歌单（v0.3.0 新增）
   * 官方 /api/personalized/playlist?limit=30 一次给推荐歌单
   * （id/name/picUrl/trackCount），无分页参数，首翻页 isEnd=true。
   * 失败返回空，不抛错（用户无感）。
   * @param {{id?: string}} tag 标签对象（仅 personalized）
   * @param {number} page 页码（从 1 开始）
   */
  async getRecommendSheetsByTag(tag, page) {
    if (page && page > 1) {
      return { isEnd: true, data: [] };
    }
    try {
      const response = await axios.get(
        NETEASE_API + "/api/personalized/playlist",
        { params: { limit: 30 }, timeout: 8000, headers: WY_HEADERS }
      );
      if (response.data && response.data.code === 200) {
        const list = response.data.result || [];
        return {
          isEnd: true,
          data: list.map(formatSheet).filter((x) => x.id),
        };
      }
    } catch (e) {
      // 官方失败，返回空，不抛错
    }
    return { isEnd: true, data: [] };
  },

  /**
   * 导入歌单
   * 支持两种输入：
   *   1. https://music.163.com/playlist?id=xxx  → 抽出数字 id
   *   2. 纯数字                                 → 直接当 id
   * 循环分页拉取所有歌曲，超过 20000 首强制截断（防止极端歌单卡死）
   * v0.0.15：主路中转失败时走官方 api/playlist/detail 兜底（前 200 首）；
   * 后端失败返回空数组，不抛错（格式无法识别时仍抛错提示用户）。
   * @param {string} input 用户输入
   * @returns {Array<object>}
   */
  async importMusicSheet(input) {
    const text = String(input == null ? "" : input).trim();

    let sheetId = null;
    // 从 URL 抽取 playlist 数字 id
    const urlMatch = text.match(/playlist[^\d]*(\d+)/);
    if (urlMatch) {
      sheetId = urlMatch[1];
    } else if (/^\d+$/.test(text)) {
      // 纯数字
      sheetId = text;
    }
    if (!sheetId) {
      throw new Error(
        "无法识别的歌单链接格式，请使用网易云歌单链接或歌单 ID"
      );
    }

    const mapTrack = (s) => ({
      id: String(s.id),
      platform: "风誰·网易云",
      title: s.name || "未知",
      artist:
        ((s.ar || s.artists) || []).map((a) => a.name).join("/") ||
        "未知歌手",
      album: (s.al || s.album)?.name || "",
      artwork: wyCover(((s.al || s.album)?.picUrl) || ""),
      duration: Math.floor((s.dt || s.duration || 0) / 1000),
      _songId: String(s.id),
    });

    // v0.4.10：同 getMusicSheetInfo，Cookie 全量 / v6 trackIds 补全
    // （上限 20000 首防卡死）
    try {
      const full = await fetchPlaylistFull(sheetId);
      if (!full) return [];
      const { trackIds, tracks } = full;
      if (trackIds.length > tracks.length) {
        return await fetchSongsByIds(trackIds.slice(0, 20000), mapTrack);
      }
      return tracks.map(mapTrack);
    } catch (e) {
      return [];
    }
  },

  /**
   * 导入单曲
   * 支持两种输入：
   *   1. https://music.163.com/song?id=xxx  → 抽出数字 id
   *   2. 纯数字                              → 直接当 id
   * @param {string} input 用户输入
   * @returns {object} 标准化的歌曲对象
   */
  async importMusicItem(input) {
    const text = String(input).trim();
    let songId = input;

    const urlMatch = text.match(/song[^\d]*(\d+)/);
    if (urlMatch) {
      songId = urlMatch[1];
    } else if (/^\d+$/.test(text)) {
      songId = text;
    } else {
      throw new Error(
        "无法识别的歌曲链接格式，请使用网易云歌曲链接或歌曲 ID"
      );
    }

    const build = (detail) => ({
      id: String(detail.id || songId),
      platform: "风誰·网易云",
      title: detail.name || "未知歌曲",
      artist:
        ((detail.ar || detail.artists) || [])
          .map((a) => a.name)
          .join("/") || "未知歌手",
      album: detail.al?.name || detail.album?.name || "",
      artwork: wyCover(detail.al?.picUrl || detail.album?.picUrl || ""),
      duration: Math.floor(((detail.dt || detail.duration) || 0) / 1000),
      _songId: String(detail.id || songId),
    });

    // 兜底：官方 api/song/detail
    try {
      const response = await axios.get(NETEASE_API + "/api/song/detail", {
        params: { ids: "[" + songId + "]" },
        timeout: 8000,
        headers: WY_HEADERS,
      });
      const detail = (response.data?.songs || []).find((x) => String(x.id) === String(songId));
      if (detail) return build(detail);
    } catch (e) {
      // 兜底也失败，返回 null（不抛错）
    }
    return null;
  },
};
