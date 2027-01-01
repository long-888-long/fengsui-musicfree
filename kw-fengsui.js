/**
 * kw-fengsui.js — 风誰·酷我 插件 v0.5.9
 * 风誰制作，仅供个人使用。二开自 Z·酷我原版（wenshao 原作，
 * Super Z 反编译），原作者致谢保留。
 * 变更历史见仓库 CHANGELOG.md。竞速公共层由 shared/ 构建注入，
 * 模板见 kw-fengsui.template.js。
 * v0.5.9（2027-01-01）：桌面+安卓双端深度自查小修——r.s
 * http 延迟腿 https 已胜出不再开火（原每搜必双打）；海棠
 * url:"None" 等非 http 串直接拒；歌词 ti 归一化去掉
 * \p{L} Unicode 属性转义（老 Hermes 解析风险）；补
 * getArtistInfo；getMusicInfo 兜底回全字段；导入歌单改
 * bd-api UTF-8 元信息优先（安卓 GBK 解码风险）；推荐标签
 * 只留 digest=10000（43 专区 er.s/wapi 双死、点了必空）。
 * v0.5.0（2026-12-20）：瘦身第四台，竞速内联抽成公共层
 * raceMediaLegs 同名同签名调用+头日志外移，只动结构不动行为；
 * isKwTrialUrl fail-closed 试听门禁原样保留、不合并不动。
 */

const axios = require("axios");
const he = require("he");
const CryptoJS = require("crypto-js");


// v0.4.2：原 FreeAPI 中转 ws.suol.cc 解析被撤已死，BASE_URL
// 及全部死腿摘除（搜歌/封面/歌词/详情改走官方接口）。


// v0.3.0：酷我官方搜索接口（多类型搜索 / 专辑 / 歌手）。
// 参数 pcjson=1 + rformat=json + encoding=utf8 三者缺一不可，
// 否则回单引号伪 JSON 或老式文本；https 不通再试 http。
const KW_RS = "https://search.kuwo.cn/r.s";
const KW_RS_HTTP = "http://search.kuwo.cn/r.s";
const KW_RS_COMMON = {
  itemset: "web_2013",
  client: "kt",
  pcjson: 1,
  rformat: "json",
  encoding: "utf8",
  vipver: "MUSIC_9.1.1.2_BCS2",
  devid: "38668888",
};
const KW_RS_PAGE_SIZE = 20;


// v0.3.1：酷我官方直连兜底 mobi.s（第一层失败时才走）。
// type=convert_url_with_sign 由服务端签名，客户端不用算签名，
// 不走第三方中转；surl=1 让服务器直接回 https 直链。
// 音质映射照抄 jiexiang 源“后端 8：酷我官方”。
const KW_MOBI_S = "https://mobi.kuwo.cn/mobi.s";
const KW_MOBI_UA =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.114 Mobile Safari/537.36";
const KW_MOBI_BR = {
  low: "128kmp3",
  standard: "128kmp3",
  high: "320kmp3",
  super: "2000kflac",
};


// v0.3.0：真实歌单元信息（pl.svc）与推荐歌单（wapi）。
// pl.svc 回包是 GBK 编码（Content-Type 声明 charset=gbk），
// 歌单详情页是 UTF-8 SSR；er.s 目前只回 {"result":"error"}。
const KW_PL_SVC = "http://nplserver.kuwo.cn/pl.svc";
const KW_PL_PAGE_SIZE = 80;
const KW_PL_MAX_PAGES = 30;
const KW_WAPI_TAGLIST =
  "https://wapi.kuwo.cn/api/pc/classify/playlist/getTagList";
const KW_WAPI_TAGPLAYLIST =
  "https://wapi.kuwo.cn/api/pc/classify/playlist/getTagPlayList";
const KW_WAPI_RCMLIST =
  "https://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList";
const KW_ER_S = "https://mobileinterfaces.kuwo.cn/er.s";
const KW_PLAYLIST_PAGE = "https://www.kuwo.cn/playlist_detail/";
// 置顶标签（参考源做法，digest 均为 "10000"，走 getTagPlayList）
const KW_PINNED_TAGS = [
  { id: "1848", title: "翻唱", digest: "10000" },
  { id: "621", title: "网络", digest: "10000" },
  { id: "146", title: "伤感", digest: "10000" },
  { id: "35", title: "欧美", digest: "10000" },
];


// 播放音频时需要带上的 UA 与 Referer，否则 CDN 会返回 403
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/134.0 Safari/537.36";


// 榜单目录页（SSR 数据里有 bangMenu）与榜单歌曲接口
const KW_RANK_PAGE = "https://www.kuwo.cn/rankList";
const KW_BANG_SONGS = "https://kbangserver.kuwo.cn/ksong.s";
const KW_TOP_PAGE_SIZE = 30;

// v0.5.5：榜单详情主路改酷我车载端 wbd bang_info（LX 本体
// leaderboard.js 同款公开客户端协议）：请求体 AES-128-ECB
// 加密 + MD5 签名，响应同样加密，解开后每首自带 pic/pic300
// 封面。kbangserver 原始数据根本没封面字段（榜单详情封面
// 0/30 的真因），降为兜底：wbd 失败/密钥轮换时自动落回，
// 封面变空但不报错、不倒退。appId/密钥是公开客户端参数。
const KW_WBD_BANG = "https://wbd.kuwo.cn/api/bd/bang/bang_info";
const KW_WBD_APP_ID = "y67sprxhhpws";
const KW_WBD_KEY_BYTES = [
  112, 87, 39, 61, 199, 250, 41, 191, 57, 68, 45, 114, 221, 94,
  140, 228,
];


// 评论接口（v0.4.0 修通）：酷我官方 App 评论接口
// ncomment.kuwo.cn/com.s，必须带完整参数集（aapiver/prod/
// digest/msgflag/newver），少一个就回 code 600；start/count
// 翻页。无需登录/token/cookie/签名，VM 实测 code 200。
const KW_COMMENT = "https://ncomment.kuwo.cn/com.s";
const KW_COMMENT_UA = "Dalvik/2.1.0 (Linux; U; Android 9;)";
const KW_COMMENT_PAGE_SIZE = 20;

// v0.4.0：官方歌词 mlyric（lrcx=0 普通 LRC，回包 TP 头 +
// zlib + base64 + XOR "yeelion"）与 bd-api 歌单全量分页。
const KW_MLYRIC = "https://mlyric.kuwo.cn/mobi.s";
const KW_BD_API = "https://bd-api.kuwo.cn/api/service/playlist";


/**
 * v0.4.1：播放第一层海棠（中转 ws.suol.cc 解析被撤、FreeAPI
 * 主腿已死后补的腿）。回包 {code:200,data:{url}}，url 为
 * car-er.kuwo.cn 直链。档位映射：low/standard→standard、
 * high/super→exhigh——super 再往上是加密 .mflac，播不了，
 * 宁可 exhigh 整首，也不返回假无损。
 */
const KW_HAITANG = "https://musicapi.haitangw.net/music/kw.php";
const KW_HAITANG_LEVEL = {
  low: "standard",
  standard: "standard",
  high: "exhigh",
  super: "exhigh",
};

// v0.4.2：海棠预热——搜歌时后台轻打一次建连（冷启动约 0.9 秒
// 挪到搜歌阶段，点播走热连接约 0.3 秒）；60 秒内只热一次，
// 失败静默，429 时靠冷却时间戳自然限频，不阻塞搜索结果。
let kwHaitangWarmAt = 0;
function prewarmKwHaitang(firstSong) {
  const now = Date.now();
  if (now - kwHaitangWarmAt < 60000) return;
  kwHaitangWarmAt = now;
  const id = firstSong ? kwNumericId(firstSong.id || "") : "";
  axios
    .get(KW_HAITANG, {
      params: { id: id || "228908", type: "json", level: "standard" },
      timeout: 6000,
    })
    .catch(() => {});
}


/**
 * 内置榜单兜底：v0.5.5 起目录缓存优先，首次打开先回本表
 * 并后台刷新 SSR，刷新失败也继续用本表。
 * 2026-11-22 当天从官方榜单页实测抓取的 36 个榜（5 组），
 * sourceid 是 ksong.s 要用的榜单 id，pic 是榜单封面。
 * 注意：zimg 封面地址带当日时间戳，时间久了可能失效；主路
 * 是实时拉取榜单页，本表只在主路失败时兜底。
 */
const KW_TOPLIST_FALLBACK = [
  { group: "官方", items: [
    { sourceid: "16", name: "酷我热歌榜", pic: "https://zimg.kuwo.cn/bang/8/0/1795330201028_489927.png", intro: "榜单规则：按照歌曲在酷我音乐移动端及PC端登录用户中产生的完整播放、下载量、收藏量、搜播量综合热度进行排名，每日更新", pub: "今日更新" },
    { sourceid: "93", name: "酷我飙升榜", pic: "https://zimg.kuwo.cn/bang/0/3/1795330204229_489929.png", intro: "酷我每日搜索热度飙升最快的歌曲排行榜，按搜索播放数据对比前一天涨幅排序，每天更新", pub: "今日更新" },
    { sourceid: "17", name: "酷我新歌榜", pic: "https://zimg.kuwo.cn/bang/3/2/1795330202696_489928.png", intro: "榜单规则：按歌曲完播用户数从高到低进行排序，播放时长大于歌曲时长80%以上即为完整播放，每个登录账号每一首歌仅计算一次完整播放，每天更新", pub: "今日更新" },
    { sourceid: "158", name: "短视频酷我排行榜", pic: "https://zimg.kuwo.cn/bang/8/2/1795330209412_490022.png", intro: "根据公开市场信息分析，以及短视频热门歌曲在酷我音乐平台内的受欢迎情况，选取当日在酷我音乐播放热门歌曲TOP100，每天更新。", pub: "今日更新" },
    { sourceid: "176", name: "万物DJ榜", pic: "https://zimg.kuwo.cn/bang/0/3/1795330227457_534778.png", intro: "榜单规则：按照DJ热播歌曲在酷我音乐移动端及PC端登录用户中产生的完整播放、下载量、收藏量、搜播量综合热度进行排名，每日更新", pub: "今日更新" },
    { sourceid: "145", name: "会员畅听榜", pic: "https://zimg.kuwo.cn/bang/5/5/1795330218022_507077.png", intro: "酷我会员用户最喜爱的付费歌曲排行榜，按歌曲热度、飙升幅度综合排序，每天更新", pub: "今日更新" },
  ] },
  { group: "特色", items: [
    { sourceid: "336", name: "会员飙升榜", pic: "https://zimg.kuwo.cn/bang/1/0/1795329689095_534790.png", intro: "酷我平台每日搜索热度飙升最快的会员歌曲排行榜，按搜索播放数据对比前一天的涨幅排序，每天更新", pub: "今日更新" },
    { sourceid: "331", name: "会员爱听排行榜", pic: "https://zimg.kuwo.cn/bang/4/7/1795329687865_534788.png", intro: "整合酷我会员用户播放热度最高的歌曲排行榜，按歌曲热度排序，每日更新", pub: "今日更新" },
    { sourceid: "330", name: "会员新歌榜", pic: "https://zimg.kuwo.cn/bang/0/1/1795329686661_534787.png", intro: "整合酷我平台近半年发布的最受会员用户喜爱的新歌，按歌曲热度、发行时间综合排序，每日更新", pub: "今日更新" },
    { sourceid: "26", name: "经典怀旧榜", pic: "https://zimg.kuwo.cn/bang/8/0/1795330228584_490003.png", intro: "酷我用户每天播放怀旧歌曲排行榜，按歌曲热度排序，每天更新", pub: "今日更新" },
    { sourceid: "153", name: "网红新歌榜", pic: "https://zimg.kuwo.cn/bang/5/1/1795330233517_490015.png", intro: "酷我用户每天播放网红新歌（90天内发行）排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "278", name: "古风音乐榜", pic: "https://zimg.kuwo.cn/bang/5/5/1795329671900_532224.png", intro: "酷我用户每天播放古风歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "284", name: "酷我热评榜", pic: "https://zimg.kuwo.cn/bang/2/3/1795329673147_532836.png", intro: "酷我用户每天讨论度最高的歌曲排行榜，按歌曲热度、评论综合排序，每天更新", pub: "今日更新" },
    { sourceid: "242", name: "极品电音榜", pic: "https://zimg.kuwo.cn/bang/0/5/1795329665584_531674.png", intro: "酷我用户每天播放电音歌曲排行榜，按歌曲热度排序，每天更新", pub: "今日更新" },
    { sourceid: "187", name: "流行趋势榜", pic: "https://zimg.kuwo.cn/bang/8/0/1795329659257_510021.png", intro: "酷我每日搜索热度飙升最快的歌曲排行榜，按歌曲热度、发行天数综合排序，每天更新", pub: "今日更新" },
    { sourceid: "154", name: "酷我综艺榜", pic: "https://zimg.kuwo.cn/bang/4/6/1795329657969_509842.png", intro: "酷我用户每天播放综艺歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "64", name: "影视金曲榜", pic: "https://zimg.kuwo.cn/bang/9/2/1795330232177_490014.png", intro: "酷我用户每天播放影视歌曲（5年内发行）排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "329", name: "酷我说唱榜", pic: "https://zimg.kuwo.cn/bang/4/7/1795329684092_534776.png", intro: "酷我用户每天播放说唱歌曲排行榜，按歌曲热度排序，每天更新", pub: "今日更新" },
    { sourceid: "291", name: "爆笑相声榜", pic: "https://zimg.kuwo.cn/bang/1/8/1795329679690_534519.png", intro: "酷我用户每天播放相声排行榜，按热度排序，每天更新", pub: "今日更新" },
    { sourceid: "69", name: "儿童歌曲榜", pic: "https://zimg.kuwo.cn/bang/6/9/1795329690354_534809.png", intro: "酷我用户每天播放儿童歌曲排行榜，按热度排序，每天更新", pub: "今日更新" },
    { sourceid: "344", name: "儿童故事榜", pic: "https://zimg.kuwo.cn/bang/8/5/1795329691527_534810.png", intro: "酷我用户每天播放儿童故事排行榜，按热度排序，每天更新", pub: "今日更新" },
  ] },
  { group: "场景", items: [
    { sourceid: "328", name: "车载歌曲榜", pic: "https://zimg.kuwo.cn/bang/2/3/1795329708014_534634.png", intro: "酷我用户每天播放车载音乐排行榜，按歌曲热度排序，每天更新", pub: "今日更新" },
    { sourceid: "297", name: "跑步健身榜", pic: "https://zimg.kuwo.cn/bang/0/9/1795329710434_534636.png", intro: "酷我用户每天播放跑步健身歌曲排行榜，按歌曲热度排序，每天更新", pub: "今日更新" },
    { sourceid: "255", name: "KTV点唱榜", pic: "https://zimg.kuwo.cn/bang/0/3/1795329705174_532517.png", intro: "酷我用户每天播放KTV歌曲排行榜，按歌曲热度排序，每天更新", pub: "今日更新" },
  ] },
  { group: "语言", items: [
    { sourceid: "104", name: "酷我华语榜", pic: "https://zimg.kuwo.cn/bang/8/3/1795329692685_509833.png", intro: "酷我用户每天播放华语歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "182", name: "酷我粤语榜", pic: "https://zimg.kuwo.cn/bang/3/0/1795329693930_509834.png", intro: "酷我用户每天播放粤语歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "22", name: "酷我欧美榜", pic: "https://zimg.kuwo.cn/bang/5/1/1795329695063_509835.png", intro: "酷我用户每天播放欧美歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "184", name: "酷我韩语榜", pic: "https://zimg.kuwo.cn/bang/4/6/1795329696351_509836.png", intro: "酷我用户每天播放韩语歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
    { sourceid: "183", name: "酷我日语榜", pic: "https://zimg.kuwo.cn/bang/8/2/1795329697611_509837.png", intro: "酷我用户每天播放日语歌曲排行榜，按歌曲热度、发行时间综合排序，每天更新", pub: "今日更新" },
  ] },
  { group: "全球", items: [
    { sourceid: "12", name: "美国The Billboard", pic: "https://img4.kuwo.cn/star/upload/10/10/1649672653402_.jpg", intro: "美国公告牌Billboard Hot100单曲榜，每周三更新", pub: "11月19日更新" },
    { sourceid: "180", name: "beatport电音榜", pic: "https://img1.kuwo.cn/star/upload/0/0/1649672695520_.jpg", intro: "beatport全球电子舞曲排行榜，每周二更新", pub: "11月19日更新" },
    { sourceid: "13", name: "英国UK Official", pic: "https://img3.kuwo.cn/star/upload/2/2/1649672715090_.jpg", intro: "英国单曲排行榜（UK Singles Chart）是代表英国唱片工业的权威排行榜，每周六更新", pub: "今日更新" },
    { sourceid: "164", name: "百大DJ榜", pic: "https://img3.kuwo.cn/star/upload/10/10/1649672739226_.jpg", intro: "酷我用户每周播放世界百大DJs歌曲TOP排行榜，每周二更新", pub: "今日更新" },
    { sourceid: "246", name: "YouTube音乐排行榜", pic: "https://img3.kuwo.cn/star/upload/7/7/1649672755016_.jpg", intro: "YouTube是一个视频网站，YouTube音乐排行榜是根据歌曲每周在YouTube的播放量进行排名，每周一更新。", pub: "11月17日更新" },
    { sourceid: "15", name: "日本公信榜", pic: "https://img1.kuwo.cn/star/upload/14/14/1649672798206_.jpg", intro: "日本公信榜也称为Oricon榜，是日本最具知名度的音乐排行榜，每周三更新", pub: "11月19日更新" },
    { sourceid: "293", name: "Space Shower", pic: "https://img1.kuwo.cn/star/upload/3/3/1649672816467_.jpg", intro: "SPACE SHOWER TV设立于1989年，因通过MV和直播节目介绍了日本的众多艺人而备受好评。 本榜单根据频道上的播放次数计算，为你展现日本音乐的流行趋势。 每周三更新。", pub: "今日更新" },
  ] },
];


/**
 * 把后端返回的歌曲原始对象归一化成 MusicFree 通用结构
 * 酷我搜索接口可能返回 song_name 或 name；歌手字段也可能是 singers 或 artist
 * 部分歌曲的 title 是 "歌手 - 歌名" 格式，需要拆分
 * @param {object} raw 后端原始歌曲对象
 * @returns {object} 归一化后的歌曲对象
 */
function normalizeSong(raw) {
  let title = String(raw.song_name || raw.name || "未知歌曲").trim();
  let artist = String(raw.singers || raw.artist || "").trim();

  // 处理 "歌手 - 歌名" 形式的标题
  const splitMatch = title.match(/^(.+?)\s*-\s*(.+)$/);

  if (splitMatch && (splitMatch[1].trim() === artist || !artist)) {
    if (!artist) {
      artist = splitMatch[1].trim();
    }

    title = splitMatch[2].trim();
  }

  return {
    id: String(raw.id || ""),

    platform: "风誰·酷我",

    title: title || "未知歌曲",

    artist: artist || "未知歌手",

    album: raw.album || "",

    artwork: raw.cover_url || raw.cover || "",

    // v0.1.1：上游给的 duration_s 已是秒，MusicFree 协议要秒，
    // 原版 ×1000 当毫秒是错的（时长会显示成几千倍），直接用秒
    duration: Math.floor(Number(raw.duration_s) || 0),
  };
}


/**
 * http → https（封面统一走 https）
 * @param {string} u 原始地址
 * @returns {string} https 地址或空串
 */
function toHttps(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (s.indexOf("http://") === 0) return "https://" + s.slice(7);
  return s;
}


/**
 * v0.3.0：酷我图片地址修正。img*.kwcdn.kuwo.cn 的 HTTPS
 * 证书是腾讯云共享证书，SAN 里没有 kwcdn 域名，严格校验
 * 的客户端（Node、App 图片加载器）会直接拒绝；但同一
 * /star/* 路径在 img1.kuwo.cn 上能正常取到（实测同字节），
 * 所以 /star/* 路径改写到 img1.kuwo.cn；非 /star/* 的
 * kwcdn 地址保留 http（http 能通，https 证书是坏的）。
 * @param {string} u 原始图片地址
 * @returns {string} 修正后的地址或空串
 */
function kwImageUrl(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  const m = s.match(/^https?:\/\/([^\/]+)(\/.*)$/i);
  if (m && /\.kwcdn\.kuwo\.cn$/i.test(m[1])) {
    if (m[2].indexOf("/star/") === 0) {
      return "https://img1.kuwo.cn" + m[2];
    }
    return "http://" + m[1] + m[2];
  }
  return toHttps(s);
}


/**
 * 平衡扫描：从 startPos 开始，返回配对闭合的 [...] 或 {...} 文本
 * （跳过字符串内的括号；字符串转义按 \" 处理）
 * @param {string} text 全文
 * @param {number} startPos 起始位置（指向开括号）
 * @param {string} openCh 开括号
 * @param {string} closeCh 闭括号
 * @returns {string} 配对文本，扫不到返回 ""
 */
function scanBalanced(text, startPos, openCh, closeCh) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = startPos; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') inStr = true;
      else if (c === openCh) depth++;
      else if (c === closeCh) {
        depth--;
        if (depth === 0) return text.slice(startPos, i + 1);
      }
    }
  }
  return "";
}


/**
 * 解析榜单页 window.__NUXT__ 的 IIFE 实参表：
 *   window.__NUXT__=(function(a,b,c,...){return {...}}(ARGS));
 * 形参名与实参按位置一一对应，实参是字符串/数字/布尔字面量。
 * @param {string} html 榜单页全文
 * @returns {object|null} {形参名: 实参值}，解析失败返回 null
 */
function parseNuxtArgs(html) {
  const m = html.match(/window\.__NUXT__=\(function\(([^)]*)\)/);
  if (!m) return null;
  const params = m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const scriptEnd = html.indexOf("</script>", m.index);
  const span = html.slice(m.index, scriptEnd < 0 ? html.length : scriptEnd);
  const callPos = span.lastIndexOf("}(");
  if (callPos < 0) return null;
  const argsText = span.slice(callPos + 2);
  // 顶层逗号切分（顾及字符串转义），遇到未在字符串内的 ) 即结束
  const toks = [];
  let cur = "";
  let inStr = false;
  let esc = false;
  for (let i = 0; i < argsText.length; i++) {
    const c = argsText[i];
    if (inStr) {
      cur += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') {
        inStr = true;
        cur += c;
      } else if (c === ",") {
        toks.push(cur);
        cur = "";
      } else if (c === ")") {
        break;
      } else {
        cur += c;
      }
    }
  }
  if (cur.trim() !== "") toks.push(cur);
  const map = {};
  toks.forEach((t, idx) => {
    const name = params[idx];
    if (!name) return;
    const s = t.trim();
    try {
      map[name] = JSON.parse(s);
    } catch (e) {
      map[name] = s;
    }
  });
  return map;
}


/**
 * 反转义 JS 双引号字符串字面量内容（处理 \u002F、\"、\\ 等）
 * @param {string} raw 不含外层引号的原始内容
 * @returns {string} 还原后的字符串
 */
function unescapeJsString(raw) {
  try {
    return JSON.parse('"' + raw + '"');
  } catch (e) {
    return raw;
  }
}


/**
 * 解析 bangMenu 里的一个值：可能是 "quoted" 字符串，也可能是
 * 裸标识符（查 IIFE 实参表，如 sourceid:g → "16"）
 * @param {string} raw 原始 token
 * @param {object} args IIFE 实参表
 * @returns {string} 解析后的字符串
 */
function resolveValue(raw, args) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.charAt(0) === '"') return unescapeJsString(s.slice(1, -1));
  if (args && Object.prototype.hasOwnProperty.call(args, s)) {
    const v = args[s];
    return v === undefined || v === null ? "" : String(v);
  }
  return s;
}


/**
 * 解析榜单页 SSR 数据里的 bangMenu：
 *   bangMenu:[{name:"官方",list:[{sourceid:g,intro:"...",name:"...",
 *   id:"489927",source:a,pic:"https://...",pub:b}, ...]}, ...]
 * @param {string} html 榜单页全文
 * @returns {Array<{group: string, items: Array}>|null}
 */
function parseKwBangMenu(html) {
  const args = parseNuxtArgs(html);
  if (!args) return null;
  const marker = html.indexOf("bangMenu:[");
  if (marker < 0) return null;
  const arrText = scanBalanced(html, marker + "bangMenu:".length, "[", "]");
  if (!arrText) return null;
  const groups = [];
  const groupRe = /\{name:"((?:[^"\\]|\\.)*)",list:\[/g;
  let gm;
  while ((gm = groupRe.exec(arrText)) !== null) {
    const groupName = unescapeJsString(gm[1]);
    const listStart = gm.index + gm[0].length - 1; // 指向 '['
    const listText = scanBalanced(arrText, listStart, "[", "]");
    if (!listText) continue;
    const items = [];
    const itemRe =
      /\{sourceid:("[^"]*"|[A-Za-z_$][\w$]*),intro:"((?:[^"\\]|\\.)*)",name:"([^"]+)",id:"([^"]+)",source:[A-Za-z_$][\w$]*,pic:"((?:[^"\\]|\\.)*)",pub:("[^"]*"|[A-Za-z_$][\w$]*)\}/g;
    let im;
    while ((im = itemRe.exec(listText)) !== null) {
      items.push({
        sourceid: resolveValue(im[1], args),
        intro: unescapeJsString(im[2]),
        name: im[3],
        id: im[4],
        pic: unescapeJsString(im[5]),
        pub: resolveValue(im[6], args),
      });
    }
    if (items.length) groups.push({ group: groupName, items });
  }
  return groups.length ? groups : null;
}


/**
 * 拉取官方榜单目录。v0.5.5 起只在后台刷新时调用（目录缓存
 * 优先、零等待返回，见 getTopLists），单次尝试、短超时：
 * SSR 500 时不再重试 3 次拖 5–6 秒，失败保留旧缓存/内置表。
 * @returns {Promise<Array<{group: string, items: Array}>|null>}
 */
async function fetchKwRankMenu() {
  try {
    const resp = await axios.get(KW_RANK_PAGE, {
      headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
      timeout: 8000,
    });
    return parseKwBangMenu(String(resp.data || ""));
  } catch (e) {
    return null;
  }
}

// v0.5.5：榜单目录缓存（进程内）。首次打开零等待回内置
// 36 榜并后台刷新 SSR，刷新成功写入缓存，下次打开用新表；
// 缓存超过 6 小时同样先回缓存、后台再刷新。
let kwTopListCache = null;
let kwTopListCacheAt = 0;
let kwTopListRefreshing = false;
function refreshKwTopListCache() {
  if (kwTopListRefreshing) return;
  kwTopListRefreshing = true;
  fetchKwRankMenu()
    .then((groups) => {
      if (groups && groups.length) {
        kwTopListCache = groups;
        kwTopListCacheAt = Date.now();
      }
    })
    .catch(() => {})
    .then(() => {
      kwTopListRefreshing = false;
    });
}


/**
 * 拉取一个榜单的一页歌曲（kbangserver，不走 csrf 的老接口）
 * 注意：返回的 duration 字段是脏数据（如 "2"），时长只认 song_duration。
 * @param {string} bangId 榜单 sourceid（如 16 热歌榜、93 飙升榜）
 * @param {number} pageNo 页码（从 1 开始）
 * @param {number} pageSize 每页条数
 * @returns {Promise<{name: string, total: number, songs: Array}>}
 */
async function fetchKwBangSongs(bangId, pageNo, pageSize) {
  const resp = await axios.get(KW_BANG_SONGS, {
    params: {
      from: "pc",
      fmt: "json",
      pn: pageNo - 1,
      rn: pageSize,
      type: "bang",
      data: "content",
      id: String(bangId),
      show_copyright_off: "1",
      pcmp4: "1",
    },
    headers: { "User-Agent": UA, Referer: KW_RANK_PAGE },
    timeout: 15000,
  });
  const body = resp.data || {};
  const list = Array.isArray(body.musiclist) ? body.musiclist : [];
  const songs = list
    .map((it) => {
      const dur = Math.floor(
        Number(it.song_duration) || Number(it.duration) || 0
      );
      return {
        id: String(it.id || ""),
        platform: "风誰·酷我",
        title: String(it.name || "未知歌曲"),
        artist: String(it.artist || "未知歌手"),
        album: String(it.album || ""),
        artwork: "",
        duration: dur > 0 && dur < 100000 ? dur : 0,
      };
    })
    .filter((s) => s.id);
  return {
    name: String(body.name || ""),
    total: parseInt(body.num, 10) || 0,
    songs,
  };
}


/** 字节数组 → CryptoJS WordArray（wbd AES 密钥用） */
function kwBytesToWordArray(bytes) {
  const words = [];
  for (let i = 0; i < bytes.length; i++) {
    words[i >>> 2] |= bytes[i] << (24 - (i % 4) * 8);
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}


/**
 * v0.5.5：榜单详情主路——车载端 wbd bang_info。
 * 请求体 JSON 经 AES-128-ECB/Pkcs7 加密后 base64，签名
 * MD5(appId + 密文 + time) 大写；响应是 base64 密文，
 * 同密钥解开为 {code, data:{total, musiclist}}，每首带
 * pic/pic300 封面（实测热歌/飙升/新歌/抖音/华语榜及翻页
 * 均 30/30 有封面）。任何一步失败抛错，由调用方落
 * kbangserver 兜底。
 * @param {string} bangId 榜单 sourceid
 * @param {number} pageNo 页码（从 1 开始）
 * @param {number} pageSize 每页条数
 * @returns {Promise<{name: string, total: number, songs: Array}>}
 */
async function fetchKwWbdBangSongs(bangId, pageNo, pageSize) {
  const key = kwBytesToWordArray(KW_WBD_KEY_BYTES);
  const body = {
    uid: "",
    devId: "",
    sFrom: "kuwo_sdk",
    user_type: "AP",
    carSource: "kwplayercar_ar_6.0.1.0_apk_keluze.apk",
    id: String(bangId),
    pn: pageNo - 1,
    rn: pageSize,
  };
  const time = Date.now();
  const cipher = CryptoJS.AES.encrypt(
    CryptoJS.enc.Utf8.parse(JSON.stringify(body)),
    key,
    { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
  );
  const data = CryptoJS.enc.Base64.stringify(cipher.ciphertext);
  const sign = CryptoJS.MD5(KW_WBD_APP_ID + data + time)
    .toString(CryptoJS.enc.Hex)
    .toUpperCase();
  const resp = await axios.get(KW_WBD_BANG, {
    params: { data, time, appId: KW_WBD_APP_ID, sign },
    headers: { "User-Agent": UA },
    timeout: 6000,
    responseType: "text",
    transformResponse: [(d) => d],
  });
  let raw = String(resp.data || "").trim();
  try {
    raw = decodeURIComponent(raw);
  } catch (e) {
    // 本就是明文 base64 时 decodeURIComponent 可能抛错，保留原样
  }
  const decrypted = CryptoJS.AES.decrypt(
    CryptoJS.lib.CipherParams.create({
      ciphertext: CryptoJS.enc.Base64.parse(raw),
    }),
    key,
    { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
  );
  const parsed = JSON.parse(decrypted.toString(CryptoJS.enc.Utf8));
  const dataObj = (parsed && parsed.data) || {};
  const list = Array.isArray(dataObj.musiclist) ? dataObj.musiclist : [];
  if (!parsed || Number(parsed.code) !== 200 || !list.length) {
    throw new Error("wbd bang_info 无数据");
  }
  const songs = list
    .map((it) => {
      const dur = Math.floor(Number(it.duration) || 0);
      return {
        id: String(it.id || ""),
        platform: "风誰·酷我",
        title: he.decode(String(it.name || "未知歌曲")),
        artist: he.decode(String(it.artist || "未知歌手")),
        album: he.decode(String(it.album || "")),
        albumId: String(it.albumId || ""),
        artwork: upgradeKwCover(it.pic300 || it.pic || ""),
        duration: dur > 0 && dur < 100000 ? dur : 0,
      };
    })
    .filter((s) => s.id);
  if (!songs.length) throw new Error("wbd bang_info 无有效歌曲");
  return {
    name: String(dataObj.name || ""),
    total: parseInt(dataObj.total, 10) || 0,
    songs,
  };
}


/**
 * v0.4.2：同页借封面（同步、零请求）。原实现逐首打 FreeAPI
 * /song/{id} 补封面，中转 ws.suol.cc 解析被撤后每首等代理
 * 隧道失败 1.1–2.5 秒、补到的封面是零，搜歌慢一半是为死
 * 域名陪跑。现只在同一页结果里找同歌名+同歌手（去掉
 * Live/Remix 等版本标记后标题相同）的另一版本借封面；
 * 仍缺的留空，播放时 getMusicInfo 走官方 r.s 回查补。
 * @param {Array} songs 同一页歌曲列表（原地补 artwork）
 */
function fillKwSongCovers(songs) {
  if (!songs || !songs.length) return songs;
  const strip = (t) =>
    String(t || "")
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, "")
      .replace(/\s+/g, "")
      .trim();
  const withCover = songs.filter((x) => x.artwork);
  if (!withCover.length) return songs;
  for (const song of songs) {
    if (song.artwork) continue;
    const key = strip(song.title) + "||" + String(song.artist || "").toLowerCase();
    const donor = withCover.find(
      (c) => strip(c.title) + "||" + String(c.artist || "").toLowerCase() === key
    );
    if (donor) song.artwork = donor.artwork;
  }
  return songs;
}


/**
 * v0.3.0：封面尺寸改写。starheads/<n> 与 albumcover/<n>
 * 改写成大尺寸；无匹配时保留原 URL（参考源
 * 没写回落会返回 undefined 封面，我们一定保留原 URL）。
 * v0.5.2：800 改 500——57 张 albumcover 实测 800 仅 27 张
 * 200、500 有 55 张 200，800 档大量 404 是封面空白真因；
 * 500 仍够播放页大图。存量 800 封面经 getMusicInfo 也改回 500。
 * @param {string} u 原始封面地址
 * @returns {string} 500 尺寸地址或原地址
 */
function upgradeKwCover(u) {
  const s = kwImageUrl(u);
  if (!s) return "";
  const m = s.match(/^(.*\/(?:starheads|albumcover)\/)\d+(\/.*)$/);
  if (m) return m[1] + "300" + m[2]; // v0.5.6 500改300：实测108KB→45KB，播放页300够用
  return s;
}


/**
 * v0.3.0：r.s 返回的短封面路径拼成完整地址。
 * web_albumpic_short 如 "120/s3s94/93/211513640.jpg"，
 * hts_PICPATH 同理；前缀分别是 albumcover / starheads。
 * @param {string} shortPath 短路径
 * @param {string} kind "albumcover" 或 "starheads"
 * @returns {string} 完整封面地址（500 尺寸）或空串
 */
function kwCoverFromShort(shortPath, kind) {
  const s = String(shortPath || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return upgradeKwCover(s);
  return upgradeKwCover(
    "https://img1.kuwo.cn/star/" + kind + "/" + s.replace(/^\/+/, "")
  );
}


/**
 * v0.3.0：从 MUSICRID / MP3RID / musicrid 里取纯数字 id。
 * r.s 音乐搜索给 "MUSIC_228908"，stype 分支直接给 "228908"，
 * FreeAPI 的 /song/{id} 与 /song/{id}/url 都认纯数字 id。
 * @param {string} rid MUSICRID / MP3RID / 纯数字
 * @returns {string} 纯数字 id 或空串
 */
function kwNumericId(rid) {
  const s = String(rid || "").trim();
  if (!s) return "";
  const m = s.match(/(\d+)\s*$/);
  return m ? m[1] : "";
}


/**
 * v0.3.0：归一化一条 r.s 歌曲。搜索 abslist 用大写字段
 * （SONGNAME / MUSICRID / DURATION / FORMATS），stype 分支
 * 的 musiclist 用小写字段（name / musicrid / duration /
 * formats），两套都认；标题/歌手/专辑在边界处 he.decode 一次。
 * @param {object} raw 原始歌曲对象
 * @returns {object|null} 归一化歌曲，无 id 返回 null
 */
function normalizeKwRsSong(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = kwNumericId(
    raw.MUSICRID || raw.musicrid || raw.MP3RID || raw.mp3rid || raw.id || ""
  );
  if (!id) return null;
  const title = he
    .decode(String(raw.SONGNAME || raw.songname || raw.name || "未知歌曲"))
    .trim();
  const artist = he
    .decode(String(raw.ARTIST || raw.artist || ""))
    .trim();
  const album = he.decode(String(raw.ALBUM || raw.album || "")).trim();
  // v0.4.2：封面字段补齐——专辑图优先，无专辑（albumid=0）
  // 的歌用歌手图 web_artistpic_short 兜底，总比空封面强
  const artwork =
    kwCoverFromShort(
      raw.web_albumpic_short || raw.PICPATH || raw.hts_PICPATH || "",
      "albumcover"
    ) ||
    kwCoverFromShort(raw.web_artistpic_short || "", "starheads") ||
    upgradeKwCover(raw.hts_img || raw.img || raw.pic || "");
  const out = {
    id,
    platform: "风誰·酷我",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album,
    artwork,
    duration: Math.floor(
      Number(raw.DURATION || raw.duration || 0) || 0
    ),
  };
  const formats = String(raw.FORMATS || raw.formats || "").trim();
  if (formats) out.formats = formats;
  return out;
}


/**
 * v0.3.0：归一化一条 r.s 专辑（albumlist 里的项）。
 * @param {object} raw 原始专辑对象
 * @returns {object|null} 归一化专辑，无 id 返回 null
 */
function normalizeKwRsAlbum(raw) {
  if (!raw || typeof raw !== "object") return null;
  const albumid = String(raw.albumid || raw.id || "").trim();
  if (!albumid) return null;
  const title = he.decode(String(raw.name || raw.title || "未知专辑")).trim();
  const artist = he.decode(String(raw.artist || "")).trim();
  const artwork = upgradeKwCover(raw.hts_img || raw.img || "");
  return {
    id: "kwalbum:" + albumid,
    albumId: albumid,
    platform: "风誰·酷我",
    title: title || "未知专辑",
    artist: artist || "未知歌手",
    artwork,
    description: [raw.company || "", raw.pub || ""]
      .filter(Boolean)
      .join(" · "),
  };
}


/**
 * v0.3.0：归一化一条 r.s 歌单（playlist 搜索 abslist 里的项）。
 * @param {object} raw 原始歌单对象
 * @returns {object|null} 归一化歌单，无 id 返回 null
 */
function normalizeKwRsSheet(raw) {
  if (!raw || typeof raw !== "object") return null;
  const pid = String(raw.playlistid || raw.id || "").trim();
  if (!pid) return null;
  const title = he.decode(String(raw.name || raw.title || "未知歌单")).trim();
  const creator = he.decode(String(raw.nickname || "")).trim();
  return {
    id: "kwlist:" + pid,
    platform: "风誰·酷我",
    title: title || "未知歌单",
    artist: creator,
    artwork: kwImageUrl(raw.hts_pic || raw.pic || ""),
    description: he.decode(String(raw.intro || "")).slice(0, 200),
    playCount: Number(raw.playcnt || 0) || 0,
    songCount: Number(raw.songnum || 0) || 0,
  };
}


/**
 * v0.3.0：归一化一位 r.s 歌手（artist 搜索 abslist 里的项）。
 * @param {object} raw 原始歌手对象
 * @returns {object|null} 归一化歌手，无 id 返回 null
 */
function normalizeKwRsArtist(raw) {
  if (!raw || typeof raw !== "object") return null;
  const artistid = String(raw.ARTISTID || raw.artistid || "").trim();
  if (!artistid) return null;
  const name = he.decode(String(raw.ARTIST || raw.artist || "未知歌手")).trim();
  return {
    id: "kwartist:" + artistid,
    platform: "风誰·酷我",
    title: name || "未知歌手",
    artist: name || "未知歌手",
    artwork: kwCoverFromShort(raw.hts_PICPATH || raw.PICPATH || "", "starheads"),
    description: he.decode(String(raw.desc || "")).slice(0, 200),
  };
}


/**
 * v0.3.0：调 search.kuwo.cn/r.s。https 不通再试 http；
 * 回包可能是字符串（axios 不解析 text/plain），手动 JSON.parse。
 * @param {object} params 请求参数（不含公共参数）
 * @returns {Promise<object|null>} 解析后的 JSON，失败返回 null
 */
async function fetchKwRs(params) {
  const allParams = Object.assign({}, KW_RS_COMMON, params);
  const one=(base)=>axios.get(base,{params:allParams,headers:{"User-Agent":UA,Referer:"https://www.kuwo.cn/"},timeout:4000}).then(resp=>{const b=typeof resp.data==="string"?JSON.parse(resp.data):resp.data;if(b&&typeof b==="object")return b;throw new Error("bad");});
  // v0.5.9：https 700ms 内已回（成败都算）就不再打 http 腿，
  // 原实现定时器无条件开火、每搜必双打 r.s；https 慢/挂才 hedge。
  let settled=false;
  const httpsLeg=one(KW_RS).then(v=>{settled=true;return v;},e=>{settled=true;throw e;});
  const httpLeg=new Promise((res,rej)=>setTimeout(()=>{if(settled){rej(new Error("hedge-skip"));}else{one(KW_RS_HTTP).then(res,rej);}},700));
  try{return await Promise.any([httpsLeg,httpLeg]);}catch(e){return null;}
}


/**
 * v0.3.0：从歌单详情页 SSR 数据里解析 musicList。
 * 页里 window.__NUXT__ 的 IIFE 实参表把单字母形参映射到
 * 真实值，musicList 里的项用单字母变量引用这些值（与榜单页
 * bangMenu 同款写法），用 parseNuxtArgs + resolveValue 还原。
 * 注意：SSR 只含前 20 首；项里的 album 字段是标志位不是
 * 专辑名，歌曲 album 留空（播放时 getMusicInfo 会补）。
 * @param {string} html 歌单详情页全文
 * @returns {Array|null} 歌曲列表，解析失败返回 null
 */
function parseKwPlaylistSongs(html) {
  const args = parseNuxtArgs(html);
  if (!args) return null;
  const marker = html.indexOf("musicList:[");
  if (marker < 0) return null;
  const arrText = scanBalanced(html, marker + "musicList:".length, "[", "]");
  if (!arrText) return null;
  const songs = [];
  let pos = 1;
  // 顶层逐个取 {...} 对象（musicList 是对象数组）
  while (pos < arrText.length) {
    const start = arrText.indexOf("{", pos);
    if (start < 0) break;
    const objText = scanBalanced(arrText, start, "{", "}");
    if (!objText) break;
    pos = start + objText.length;
    const fields = {};
    const re =
      /([A-Za-z_$][\w$]*):("(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$]*|-?\d+(?:\.\d+)?)/g;
    let mm;
    while ((mm = re.exec(objText)) !== null) {
      fields[mm[1]] = resolveValue(mm[2], args);
    }
    const id = kwNumericId(fields.rid || fields.musicrid || "");
    if (!id) continue;
    songs.push({
      id,
      platform: "风誰·酷我",
      title: he.decode(String(fields.name || "未知歌曲")).trim() || "未知歌曲",
      artist:
        he.decode(String(fields.artist || "")).trim() || "未知歌手",
      album: "",
      artwork: toHttps(fields.pic || fields.pic120 || ""),
      duration: Math.floor(Number(fields.duration || 0) || 0),
    });
  }
  return songs;
}


/**
 * v0.3.0：拉取歌单详情页 SSR 的前 20 首歌（3 次重试：
 * 酷我 SSR 偶尔直接返回 500 错误页）。全部失败返回 null。
 * @param {string} pid 歌单纯数字 id
 * @returns {Promise<Array|null>}
 */
async function fetchKwPlaylistSongs(pid) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await axios.get(KW_PLAYLIST_PAGE + encodeURIComponent(pid), {
        headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
        timeout: 15000,
      });
      const songs = parseKwPlaylistSongs(String(resp.data || ""));
      if (songs && songs.length) return songs;
    } catch (e) {
      // 重试
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return null;
}


/**
 * v0.3.0：拉取歌单元信息（pl.svc，op=getlistinfo）。
 * 回包是 GBK 编码：先试 arraybuffer + TextDecoder("gbk")
 * （Node 侧可行；App 侧看 Hermes 是否支持 gbk），不支持
 * 时回落默认解码（App 的 XHR 按 charset=gbk 解码；Node 侧
 * 回落会中文乱码，但结构与 id 不变）。
 * 注意：pl.svc 只给元信息，musiclist 恒为空，别用它取歌。
 * @param {string} pid 歌单纯数字 id
 * @returns {Promise<object|null>} {title, pic, total, ...}
 */
async function fetchKwPlaylistMeta(pid) {
  const params = {
    op: "getlistinfo",
    pid: String(pid),
    pn: 0,
    rn: 1,
    keyset: "pl2012",
  };
  try {
    const r = await axios.get(KW_PL_SVC, {
      params,
      headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
      timeout: 15000,
      responseType: "arraybuffer",
    });
    if (typeof TextDecoder !== "undefined") {
      return JSON.parse(new TextDecoder("gbk").decode(r.data));
    }
    throw new Error("no TextDecoder");
  } catch (e) {
    // 回落：默认解码
  }
  try {
    const r2 = await axios.get(KW_PL_SVC, {
      params,
      headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
      timeout: 15000,
    });
    const d = typeof r2.data === "string" ? JSON.parse(r2.data) : r2.data;
    return d && typeof d === "object" ? d : null;
  } catch (e) {
    return null;
  }
}


/**
 * v0.3.0：解析歌单输入（三形态）。正则已拿真链接验过：
 * 参考源的 www 正则写错了（www/kuwo.cn 斜杠），真地址是
 * www.kuwo.cn 圆点，我们按正确正则写。
 * @param {string} input 用户粘贴的链接或纯数字 id
 * @returns {string} 纯数字歌单 id，解析失败返回 ""
 */
function parseKwPlaylistId(input) {
  const s = String(input || "").trim();
  if (!s) return "";
  let m = s.match(/www\.kuwo\.cn\/playlist_detail\/(\d+)/);
  if (m) return m[1];
  m = s.match(/m\.kuwo\.cn\/h5app\/playlist\/(\d+)/);
  if (m) return m[1];
  m = s.match(/^(\d+)$/);
  if (m) return m[1];
  return "";
}


/**
 * v0.3.0：归一化一条推荐歌单（wapi getTagPlayList /
 * getRcmPlayList / er.s 返回的项，字段名一致）。
 * @param {object} raw 原始歌单对象
 * @returns {object|null} 归一化歌单，无 id 返回 null
 */
function normalizeKwRecommendSheet(raw) {
  if (!raw || typeof raw !== "object") return null;
  const pid = String(raw.id || "").trim();
  if (!pid) return null;
  return {
    id: "kwlist:" + pid,
    platform: "风誰·酷我",
    title: he.decode(String(raw.name || "未知歌单")).trim() || "未知歌单",
    artist: he.decode(String(raw.uname || "")).trim(),
    artwork: kwImageUrl(raw.img || ""),
    description: he.decode(String(raw.desc || raw.info || "")).slice(0, 200),
    playCount: Number(raw.listencnt || 0) || 0,
    createUserId: String(raw.uid || ""),
  };
}


/**
 * 归一化一条酷我评论（防御式：两路接口字段名不完全一致，
 * 各取其有；时间可能是秒，统一转毫秒）。
 * @param {object} raw 原始评论对象
 * @returns {{id: string, nickName: string, avatar: string, comment: string, like: number, createAt: number, location: string}}
 */
function normalizeKwComment(raw) {
  const t0 =
    Number(
      raw.time ||
        raw.ctime ||
        raw.create_time ||
        raw.createTime ||
        raw.addtime ||
        0
    ) || 0;
  return {
    id: String(raw.id || raw.comment_id || raw.cid || ""),
    nickName: String(
      raw.u_name ||
        raw.uname ||
        raw.nickName ||
        raw.nickname ||
        raw.user_name ||
        "酷我用户"
    ),
    avatar: toHttps(
      raw.u_pic || raw.upic || raw.avatar || raw.user_pic || raw.head_pic || ""
    ),
    comment: String(raw.msg || raw.content || raw.comment || raw.text || ""),
    like:
      Number(
        raw.like_num || raw.like || raw.like_count || raw.praise || raw.likeNum || 0
      ) || 0,
    createAt: t0 > 0 && t0 < 1e12 ? t0 * 1000 : t0,
    location: String(raw.ip || raw.location || raw.area || raw.city || ""),
  };
}


/**
 * 从评论接口回包里抽评论列表（防御式：容器可能是
 * data.rows / data.list / rows / list；拿不到结构返回 null）。
 * @param {object} body 接口回包
 * @returns {Array|null}
 */
function extractKwCommentRows(body) {
  if (!body || typeof body !== "object") return null;
  const d = body.data && typeof body.data === "object" ? body.data : body;
  const rows = d.rows || d.list || d.comments || body.rows || body.list;
  return Array.isArray(rows) ? rows : null;
}


const CJK_RE = /[㐀-䶿一-鿿豈-﫿]/;
const LRC_LINE_RE = /^\[(\d+:\d+(?:\.\d+)?)\]\s*(.*)$/;

// 从中转 LRC 里抽翻译（v0.2.2 新增）：酷我中转给外文歌的歌词里，
// 翻译行与原文行共用同一时间戳、中文行紧跟在原文行后面
// （如 [00:11.99]The club isn't... / [00:11.99]俱乐部不是...）。
// 只认“同一时间戳下既有非中文行又有中文行”的中文行作翻译；
// 中文歌的歌词行与词/曲/编曲等元数据行没有对应的原文行，不会误收。
// 抽不到时返回 ""，原歌词一字不动；解析失败也不抛错。
function extractKwTranslation(rawLrc) {
  try {
    if (!rawLrc) return "";
    const byTs = new Map();
    for (const line of rawLrc.split("\n")) {
      const m = line.match(LRC_LINE_RE);
      if (!m) continue;
      const text = (m[2] || "").trim();
      if (!text) continue;
      let g = byTs.get(m[1]);
      if (!g) {
        g = { hasNonCjk: false, cjk: [] };
        byTs.set(m[1], g);
      }
      if (CJK_RE.test(text)) g.cjk.push(text);
      else g.hasNonCjk = true;
    }
    const out = [];
    for (const [ts, g] of byTs) {
      if (g.hasNonCjk && g.cjk.length) {
        for (const t of g.cjk) out.push("[" + ts + "]" + t);
      }
    }
    return out.join("\n");
  } catch (e) {
    return "";
  }
}

/** base64 解码（不依赖环境自带 atob，自己实现才稳妥；与风誰·酷狗同款） */
function kwB64Decode(str) {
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
function kwInflate(data) {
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
function kwUtf8Decode(bytes) {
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


/**
 * v0.4.0：官方歌词 mlyric 解码。回包格式（2026-12-12 实测）：
 * "TP=content\r\nlrcx=1\r\n\r\n" 头 + zlib 流；inflate 后是
 * base64 文本，base64 解码再逐字节 XOR "yeelion" 得普通 LRC
 * （lrcx=0；lrcx=1 是逐字时间戳版，不用）。官方 LRC 同带
 * 交错翻译行，extractKwTranslation 照常抽。解不开返回 null，
 * 调用方静默落 FreeAPI。
 * @param {string} rid 歌曲数字 id
 * @returns {Promise<string|null>} LRC 文本或 null
 */
async function fetchKwOfficialLyric(rid) {
  try {
    const resp = await axios.get(KW_MLYRIC, {
      params: { f: "web", type: "lyric", lrcx: 0, rid: String(rid), encode: "utf8" },
      headers: { "User-Agent": UA },
      timeout: 3000,
      responseType: "arraybuffer",
    });
    let bytes = new Uint8Array(resp.data);
    // 去掉 "TP=content\r\nlrcx=1\r\n\r\n" 头（找 \r\n\r\n 分隔）
    for (let i = 0; i + 3 < Math.min(bytes.length, 64); i++) {
      if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) {
        bytes = bytes.slice(i + 4);
        break;
      }
    }
    // zlib 包：2 字节头 + deflate 流 + 4 字节校验
    if (bytes.length < 3 || bytes[0] !== 0x78) return null;
    const b64Text = kwUtf8Decode(kwInflate(bytes.slice(2))).trim();
    if (!b64Text) return null;
    const raw = kwB64Decode(b64Text);
    const key = "yeelion";
    const plain = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      plain[i] = raw[i] ^ key.charCodeAt(i % key.length);
    }
    const lrc = kwUtf8Decode(plain).replace(/^\uFEFF/, "");
    // 必须像 LRC（带时间戳行）才认，防解出乱码当歌词
    if (!/\[\d+:\d+/.test(lrc)) return null;
    return lrc;
  } catch (e) {
    return null;
  }
}


/** bd-api reqId：32 位随机 hex */
function kwBdReqId() {
  let s = "";
  const hex = "0123456789abcdef";
  for (let i = 0; i < 32; i++) s += hex[Math.floor(Math.random() * 16)];
  return s;
}


/**
 * v0.4.0：归一化一条 bd-api 歌单歌曲（字段 id/name/artist/
 * album/albumPic/duration 秒，2026-12-12 实测）。
 * @param {object} raw 原始歌曲对象
 * @returns {object|null} 归一化歌曲，无 id 返回 null
 */
function normalizeKwBdSong(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = kwNumericId(raw.id || "");
  if (!id) return null;
  const title = he.decode(String(raw.name || "未知歌曲")).trim();
  const artist = he.decode(String(raw.artist || "")).trim();
  return {
    id,
    platform: "风誰·酷我",
    title: title || "未知歌曲",
    artist: artist || "未知歌手",
    album: he.decode(String(raw.album || "")).trim(),
    artwork: upgradeKwCover(raw.albumPic || raw.albumPic120 || ""),
    duration: Math.floor(Number(raw.duration || 0) || 0),
  };
}


/**
 * v0.4.0：bd-api 歌单全量分页（musicList 每页 80 首 +
 * playlist/info 元信息，header plat:h5，2026-12-12 实测
 * total 261 的歌单三页拉满）。失败返回 null，调用方回落 SSR。
 * @param {string} pid 歌单纯数字 id
 * @param {number} pageNo 页码（从 1 开始）
 * @returns {Promise<{songs: Array, total: number, info: object|null}|null>}
 */
async function fetchKwBdPlaylist(pid, pageNo) {
  const headers = { plat: "h5", "User-Agent": UA };
  try {
    const [listResp, infoResp] = await Promise.all([
      axios.get(KW_BD_API + "/" + encodeURIComponent(pid) + "/musicList", {
        params: { reqId: kwBdReqId(), source: 4, pn: pageNo, rn: KW_PL_PAGE_SIZE },
        headers,
        timeout: 10000,
      }),
      pageNo === 1
        ? axios
            .get(KW_BD_API + "/info/" + encodeURIComponent(pid), {
              params: { reqId: kwBdReqId(), source: 4 },
              headers,
              timeout: 10000,
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    const body = listResp.data || {};
    const data = body.data || {};
    if (Number(body.code) !== 200 || !Array.isArray(data.list)) return null;
    const songs = data.list.map(normalizeKwBdSong).filter(Boolean);
    const infoBody = infoResp && infoResp.data;
    const info =
      infoBody && Number(infoBody.code) === 200 && infoBody.data
        ? infoBody.data
        : null;
    return { songs, total: Number(data.total || 0) || 0, info };
  } catch (e) {
    return null;
  }
}


/**
 * v0.5.9：bd-api 歌单元信息（UTF-8 JSON）。导入歌单优先
 * 走它：pl.svc 是 GBK，桌面 Node TextDecoder("gbk") 没问题，
 * 安卓 Hermes 的 TextDecoder 只认 utf-8、回落解码标题会乱码。
 * @param {string} pid 歌单纯数字 id
 * @returns {Promise<object|null>} info 对象或 null
 */
async function fetchKwBdPlaylistInfo(pid) {
  try {
    const resp = await axios.get(
      KW_BD_API + "/info/" + encodeURIComponent(pid),
      {
        params: { reqId: kwBdReqId(), source: 4 },
        headers: { plat: "h5", "User-Agent": UA },
        timeout: 8000,
      }
    );
    const body = resp.data || {};
    return Number(body.code) === 200 && body.data ? body.data : null;
  } catch (e) {
    return null;
  }
}


/**
 * 评论主路（v0.4.0 修通）：ncomment.kuwo.cn/com.s 官方 App
 * 接口，完整参数集缺一不可（少 aapiver/f/uid 任一即 code
 * 600，2026-12-12 实测）；start/count 翻页（start =
 * count × (page-1)），不是 page/rows。回包
 * {code:"200", comments:[{id,msg,u_name,u_pic,like_num,
 * time（秒字符串）}], comments_counts}。失败返回 null。
 * @param {string} sid 歌曲数字 id
 * @param {number} pageNo 页码（从 1 开始）
 * @returns {Promise<{rows: Array, total: number}|null>}
 */
async function fetchKwCommentsClassic(sid, pageNo) {
  try {
    const resp = await axios.get(KW_COMMENT, {
      params: {
        f: "web",
        type: "get_comment",
        aapiver: 1,
        prod: "kwplayer_ar_10.5.2.0",
        digest: 15,
        sid: String(sid),
        start: KW_COMMENT_PAGE_SIZE * (pageNo - 1),
        msgflag: 1,
        count: KW_COMMENT_PAGE_SIZE,
        newver: 3,
        uid: 0,
      },
      headers: { "User-Agent": KW_COMMENT_UA },
      timeout: 8000,
    });
    const body = resp.data || {};
    if (Number(body.code) !== 200) return null;
    const rows = extractKwCommentRows(body);
    if (!rows) return null;
    const total =
      Number(
        body.comments_counts ||
          (body.data && (body.data.total || body.data.count)) ||
          body.total ||
          body.count ||
          0
      ) || 0;
    return { rows, total };
  } catch (e) {
    return null;
  }
}


/**
 * v0.3.4：酷我第一层试听门禁（2026-12-10 维护发现试听漏网）。
 * FreeAPI /url 间歇返回通用 12.7 秒试听文件（约 77KB，不同歌同一文件），
 * 拿到 url 后先 HEAD 验大小：已知时长 D 时按 128k 折算（D×16KB），实测
 * < 0.5×期望判试听；时长未知时绝对下限 500KB。与 mobi.s 的 duration
 * 门禁同款 0.5× 阈值。
 * v0.3.5：改 fail-closed（2026-12-11《发如雪》残留漏网 1/87）——0.3.4
 * 的 HEAD 失败/无长度时放行，让 HEAD 没跑通的试听漏过去了；现在 HEAD
 * 重试一次（v0.4.2 超时收紧到 1.5 秒），两次都探不到长度时当试听处理（第一层作
 * 失败、落 mobi.s），不再放行未经验证的 URL。
 * @param {string} url 第一层返回的播放链接（v0.4.1 起海棠）
 * @param {number} durationSec 已知时长（秒），0 表示未知
 * @returns {Promise<boolean>} true = 是试听或无法验证（丢弃），false = 放行
 */
async function isKwTrialUrl(url, durationSec) {
  // v0.5.4：HEAD 带 UA/Referer 且超时 1s→2.5s——冷连接实测
  // HEAD 本身就要 ~0.7s，手机境外网络 1s 极易超时，fail-closed
  // 会把整首好链全误杀（酷我全播不了真因）。HEAD 探不到再用
  // Range GET 0-0 读 content-range 总长兜底；两法都探不到
  // 仍 fail-closed 当试听，门禁不放松。
  const probeHeaders = { "User-Agent": UA, Referer: "http://www.kuwo.cn/" };
  let len = 0;
  for (let attempt = 0; attempt < 2 && !len; attempt++) {
    try {
      const resp = await axios.head(url, {
        timeout: 2500,
        maxRedirects: 5,
        headers: probeHeaders,
      });
      len = Number(resp.headers && resp.headers["content-length"]) || 0;
    } catch (e) {
      // 落 Range 探针
    }
  }
  if (!len) {
    try {
      const resp = await axios.get(url, {
        timeout: 2500,
        maxRedirects: 5,
        headers: Object.assign({ Range: "bytes=0-0" }, probeHeaders),
        responseType: "arraybuffer",
      });
      const cr = String(
        (resp.headers && resp.headers["content-range"]) || ""
      );
      const m = cr.match(/\/(\d+)\s*$/);
      if (m) len = Number(m[1]) || 0;
      else if (resp.status === 200)
        len = Number(resp.headers && resp.headers["content-length"]) || 0;
    } catch (e) {}
  }
  if (!len) return true; // 两法都探不到长度：当试听处理，落 mobi.s
  const dur = Number(durationSec) || 0;
  if (dur > 0) {
    const expected = dur * 16 * 1024;
    return len < expected * 0.5;
  }
  return len < 500 * 1024;
}


/**
 * v0.4.1：调海棠拿播放直链（播放第一层，替已死的 FreeAPI /url）。
 * code≠200、无 url、加密 .mflac、429/超时等任何失败一律返回
 * null 静默落第二层 mobi.s，不重试（本文件原无 429 冷却机制，
 * 不为这一条腿新加）。试听门禁不在这里，由调用方拿 url 后走
 * isKwTrialUrl HEAD 验大小（fail-closed，原样保留）。
 * @param {{id: string, rid?: string, musicrid?: string}} song 歌曲对象
 * @param {string} quality 音质档位 super/high/standard/low
 * @returns {Promise<string|null>} 直链或 null（失败/加密格式）
 */
// v0.4.3 自动版（同 wy 0.3.6）：海棠连续真实失败计数。>=2
// 判定端点已死，mobi.s 摘 700ms hedge 立即开火；海棠任一次
// 回 code 200 清零、自动加回 hedge；海棠提前回空也立即触发
// mobi.s，不干等。只认业务码/HTTP 400/404/5xx 与超时网络错；
// 试听被拒、加密 .mflac、429、无版权等不计数、不清零；
// 健康时行为不变（本文件仍无 429 冷却机制，不新加）。
let kwHaitangFailStreak = 0;

async function fetchKwHaitangUrl(song, quality, levelOverride) {
  const id = kwNumericId(song.rid || song.musicrid || song.id || "");
  if (!id) return null;
  let resp;
  try {
    resp = await axios.get(KW_HAITANG, {
      params: {
        id: id,
        type: "json",
        level: levelOverride || KW_HAITANG_LEVEL[quality] || "standard",
      },
      timeout: 6000,
    });
  } catch (e) {
    const st = e && e.response && e.response.status;
    if (st === 400 || st === 404 || st >= 500 || !st) kwHaitangFailStreak++;
    return null; // 含 429：不重试，直接落 mobi.s（429 不计数）
  }
  const body = resp.data || {};
  const url = body.data && body.data.url;
  const code = Number(body.code);
  if (code === 200) kwHaitangFailStreak = 0; // 端点活着，恢复 hedge
  else if (code === 400 || code === 404 || code >= 500) kwHaitangFailStreak++;
  // v0.5.9：假 id 时海棠回 code 200 + url:"None"，非 http(s)
  // 串直接拒，免得试听门禁拿无效 URL 空探 HEAD/Range 三次
  if (code !== 200 || typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    return null;
  }
  // 加密 .mflac 播不了（带 query 也算），跳过落 mobi.s
  if (/\.mflac$/i.test(url.split(/[?#]/)[0])) return null;
  return url;
}


/**
 * v0.3.1：调酷我官方 mobi.s 拿播放直链（第一层失败时的第二层）。
 * 只取 jiexiang 源“后端 8：酷我官方”的写法，第三方中转与手机版/
 * 车机版变体一律不采用。试听门禁：回包 duration（秒）与已知时长
 * 不匹配时返回 null——已知时长 D 时回包 < 0.5×D 即试听；D 未知
 * 时回包 ≤30 秒即试听。本机出口实测晴天/七里香都只回 11 秒通用
 * 试听，门禁全部拦下；真机住宅 IP 上回整首还是试听，待真机验证。
 * @param {{id: string, duration?: number, rid?: string, musicrid?: string}} song 歌曲对象
 * @param {string} quality 音质档位 super/high/standard/low
 * @returns {Promise<string|null>} https 直链或 null（失败/试听）
 */
async function fetchKwMobiUrl(song, quality) {
  const rawId = song.rid || song.musicrid || song.id || "";
  const rid = String(rawId)
    .replace(/^(MUSIC_|MP3_)/i, "")
    .replace(/\D/g, "");
  if (!rid) return null;
  // v0.5.4：首选 br 回 407/试听时降档再试（2000kflac→320k→128k），
  // 实测不同 br 失败模式不同；duration 试听门禁每档原样保留。
  const firstBr = KW_MOBI_BR[quality] || "128kmp3";
  const brChain = [firstBr, "320kmp3", "128kmp3"].filter(
    (v, i, a) => a.indexOf(v) === i
  );
  for (const br of brChain) {
    let resp;
    try {
      resp = await axios.get(KW_MOBI_S, {
        params: {
          f: "web",
          rid: rid,
          br: br,
          source: "jiakong",
          type: "convert_url_with_sign",
          surl: 1,
        },
        headers: { "User-Agent": KW_MOBI_UA },
        timeout: 3000,
      });
    } catch (e) {
      continue;
    }
    const d = resp.data && resp.data.data;
    if (
      !resp.data ||
      resp.data.code !== 200 ||
      !d ||
      typeof d.surl !== "string" ||
      d.surl.indexOf("https://") !== 0
    ) {
      continue;
    }
    const retDur = Number(d.duration) || 0;
    const knownDur = Number(song.duration) || 0;
    if (knownDur > 0) {
      if (retDur < knownDur * 0.5) continue;
    } else if (retDur <= 30) {
      continue;
    }
    return d.surl;
  }
  return null;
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

module.exports = {
  platform: "风誰·酷我",

  version: "0.5.9",

  primaryKey: ["id"],

  author: "风誰",

  description: "酷我音乐：多类型搜索/专辑/歌手/歌单导入/推荐歌单/多音质播放/歌词/榜单/评论",

  cacheControl: "no-cache",

  supportedSearchType: ["music", "album", "sheet", "artist"],

  hints: {
    importMusicSheet: ["粘贴酷我 App 分享的歌单链接，或纯数字歌单 id"],
  },

  /**
   * 关键字搜索（v0.3.0：music/album/sheet/artist 四种类型）
   * 主路 search.kuwo.cn/r.s（音乐带真实时长与 formats）；
   * 音乐搜索 r.s 失败时回退 FreeAPI /search（老路）。
   * 分页：page 从 1 开始，r.s 里 pn = page - 1（从 0 开始），
   * isEnd = (pn+1)*rn >= TOTAL（统一分页公式）。
   * @param {string} keyword  搜索关键字
   * @param {number} page     页码（从 1 开始）
   * @param {string} type     搜索类型 music/album/sheet/artist
   * @returns {{isEnd: boolean, data: Array}}
   */
  async search(keyword, page, type) {
    const t = type || "music";
    const pageNo = page && page > 0 ? page : 1;
    const pn = pageNo - 1;

    if (t === "music") {
      // v0.4.2：只走官方 r.s（FreeAPI 竞速腿已死摘除，不再陪跑）；
      // 封面同页借图同步完成；搜歌后台预热海棠建连
      try {
        const body = await fetchKwRs({
          all: keyword,
          ft: "music",
          pn,
          rn: KW_RS_PAGE_SIZE,
        });
        const list = body && Array.isArray(body.abslist) ? body.abslist : null;
        if (list) {
          const total = Number(body.TOTAL || 0) || 0;
          const songs = list.map(normalizeKwRsSong).filter(Boolean);
          fillKwSongCovers(songs);
          prewarmKwHaitang(songs[0]);
          return {
            isEnd:
              total > 0
                ? pageNo * KW_RS_PAGE_SIZE >= total
                : songs.length < KW_RS_PAGE_SIZE,
            data: songs,
          };
        }
      } catch (e) {}
      return { isEnd: true, data: [] };
    }

    if (t === "album") {
      // 专辑搜索回包不用 abslist：{albumlist: [...], total}
      try {
        const body = await fetchKwRs({
          all: keyword,
          ft: "album",
          pn,
          rn: KW_RS_PAGE_SIZE,
        });
        const list =
          body && Array.isArray(body.albumlist) ? body.albumlist : null;
        if (!list) return { isEnd: true, data: [] };
        const total = Number(body.total || 0) || 0;
        return {
          isEnd:
            total > 0
              ? pageNo * KW_RS_PAGE_SIZE >= total
              : list.length < KW_RS_PAGE_SIZE,
          data: list.map(normalizeKwRsAlbum).filter(Boolean),
        };
      } catch (e) {
        return { isEnd: true, data: [] };
      }
    }

    if (t === "sheet") {
      try {
        const body = await fetchKwRs({
          all: keyword,
          ft: "playlist",
          pn,
          rn: KW_RS_PAGE_SIZE,
        });
        const list = body && Array.isArray(body.abslist) ? body.abslist : null;
        if (!list) return { isEnd: true, data: [] };
        const total = Number(body.TOTAL || 0) || 0;
        return {
          isEnd:
            total > 0
              ? pageNo * KW_RS_PAGE_SIZE >= total
              : list.length < KW_RS_PAGE_SIZE,
          data: list.map(normalizeKwRsSheet).filter(Boolean),
        };
      } catch (e) {
        return { isEnd: true, data: [] };
      }
    }

    if (t === "artist") {
      try {
        const body = await fetchKwRs({
          all: keyword,
          ft: "artist",
          pn,
          rn: KW_RS_PAGE_SIZE,
        });
        const list = body && Array.isArray(body.abslist) ? body.abslist : null;
        if (!list) return { isEnd: true, data: [] };
        const total = Number(body.TOTAL || 0) || 0;
        return {
          isEnd:
            total > 0
              ? pageNo * KW_RS_PAGE_SIZE >= total
              : list.length < KW_RS_PAGE_SIZE,
          data: list.map(normalizeKwRsArtist).filter(Boolean),
        };
      } catch (e) {
        return { isEnd: true, data: [] };
      }
    }

    return { isEnd: true, data: [] };
  },


  /**
   * 获取播放地址
   * @param {{id: string}} song      歌曲对象
   * @param {string}       quality   音质档位 super/high/standard/low
   * @returns {{url: string, headers: object}}
   */
  async getMediaSource(song, quality) {
    // v0.4.2 改竞速：海棠 0ms 立即开火，mobi.s 700ms hedge
    // 并行（与 QQ 同款），谁先验过整首谁赢，海棠慢/挂不用
    // 串行等满。两腿试听门禁原样保留：海棠 HEAD 验大小
    // fail-closed，mobi.s duration 门禁在 fetchKwMobiUrl 内。
    const haitangLeg = (async () => {
      // v0.5.4：首档回试听/空时换另一档再试一次（exhigh↔standard），
      // 有些歌一档试听另一档整首；两档都试听才认输落 mobi.s。
      const firstLevel = KW_HAITANG_LEVEL[quality] || "standard";
      const levels = [
        firstLevel,
        firstLevel === "exhigh" ? "standard" : "exhigh",
      ];
      for (const level of levels) {
        const url = await fetchKwHaitangUrl(song, quality, level);
        if (!url) continue;
        const trial = await isKwTrialUrl(url, song.duration);
        if (trial) continue;
        return {
          url,
          headers: { "User-Agent": UA, Referer: "http://www.kuwo.cn/" },
        };
      }
      return null;
    })().catch(() => null);
    // v0.4.3 自动版：海棠连续失败>=2 时 hedge=0 立即开火；
    // 海棠提前回空也立即触发，不干等（不多打请求）。
    let hedgeTimer = null;
    let mobiFired = false;
    const mobiLeg = new Promise((resolve) => {
      const fireMobi = async () => {
        if (mobiFired) return;
        mobiFired = true;
        if (hedgeTimer) clearTimeout(hedgeTimer);
        try {
          const url = await fetchKwMobiUrl(song, quality);
          resolve(
            url
              ? {
                  url,
                  headers: {
                    "User-Agent": KW_MOBI_UA,
                    Referer: "http://www.kuwo.cn/",
                  },
                }
              : null
          );
        } catch (e) {
          resolve(null);
        }
      };
      hedgeTimer = setTimeout(fireMobi, kwHaitangFailStreak >= 2 ? 0 : 400);
      haitangLeg.then((v) => {
        if (!v) fireMobi();
      });
    });
    const winner = await raceMediaLegs([haitangLeg, mobiLeg], 12000);
    if (hedgeTimer) clearTimeout(hedgeTimer);
    if (winner) return winner;
    // v0.3.2：两腿都拿不到抛错，好让 App 降档重试
    throw new Error("获取播放链接失败");
  },


  /**
   * 获取 LRC 歌词（v0.4.0：官方 mlyric 优先，FreeAPI 兜底）
   * @param {{id: string}} song 歌曲对象
   * @returns {{rawLrc: string, translation: string} | null}
   */
  async getLyric(song) {
    // v0.4.2：只走官方 mlyric（FreeAPI 死兜底摘除，不再等 15 秒）
    const rid = kwNumericId(song && song.id);
    if (rid) {
      const official = await fetchKwOfficialLyric(rid);
      if (official) {
        const tiM = official.match(/\[ti:([^\]]*)\]/);
        const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff]+/g, ""); // v0.5.9 不用 \p{L} 属性转义，老 Hermes 可能解析不了整文件
        // v0.5.8：[ti:] 为空是上游没填标题、不是串位，只在 ti 非空时门禁（实测《桥边姑娘》空 ti 被误杀）
        if (tiM && norm(tiM[1]) && song.title && norm(tiM[1]) !== norm(song.title)) return null;
        return {
          rawLrc: tiM ? official : "[ti:" + (song.title || "") + "]\n[ar:" + (song.artist || "") + "]\n" + official,
          translation: extractKwTranslation(official),
        };
      }
    }
    return null;
  },


  /**
   * 获取单曲元信息（用于宿主刷新歌曲详情）
   * @param {{id: string, title?: string, artist?: string}} song 已知部分信息的歌曲
   * @returns {object | null}
   */
  async getMusicInfo(song) {
    // v0.4.2：原走已死 FreeAPI /song/{id}（25 秒超时堵播放页），
    // 改官方 r.s 按歌名回查同 id 补封面/专辑/时长；已有封面
    // 直接回填不发请求。永不抛错，失败回已有封面。
    // v0.5.9：兜底回全字段，原只回 {artwork}，宿主若整对象替换会丢标题/歌手
    const fallback = {
      id: String((song && song.id) || ""),
      platform: "风誰·酷我",
      title: (song && song.title) || "未知歌曲",
      artist: (song && song.artist) || "未知歌手",
      album: (song && song.album) || "",
      artwork: upgradeKwCover((song && song.artwork) || ""),
      duration: Math.floor(Number(song && song.duration) || 0),
    };
    try {
      if (song && song.artwork && song.duration) {
        return {
          id: String(song.id || ""),
          platform: "风誰·酷我",
          title: song.title || "未知歌曲",
          artist: song.artist || "未知歌手",
          album: song.album || "",
          artwork: upgradeKwCover(song.artwork),
          duration: Math.floor(Number(song.duration) || 0),
        };
      }
      const title = String((song && song.title) || "").trim();
      if (!title) return fallback;
      const body = await fetchKwRs({
        all: title,
        ft: "music",
        pn: 0,
        rn: KW_RS_PAGE_SIZE,
      });
      const list = body && Array.isArray(body.abslist) ? body.abslist : [];
      const songs = list.map(normalizeKwRsSong).filter(Boolean);
      fillKwSongCovers(songs);
      const hit =
        songs.find((x) => String(x.id) === String(song.id));
      if (!hit) return fallback;
      return {
        id: String(song.id || hit.id),
        platform: "风誰·酷我",
        title: hit.title || song.title || "未知歌曲",
        artist: hit.artist || song.artist || "未知歌手",
        album: hit.album || song.album || "",
        artwork: upgradeKwCover(hit.artwork || song.artwork || ""),
        duration: hit.duration || Math.floor(Number(song.duration) || 0),
      };
    } catch (e) {
      return fallback;
    }
  },


  /**
   * 获取歌曲评论（v0.4.0 修通：ncomment.kuwo.cn 官方 App
   * 接口完整参数集，VM 实测 code 200；失败干净返回空数组，
   * 不编假数据、不抛错）
   * @param {{id: string}} musicItem 歌曲对象
   * @param {number} page 页码（从 1 开始）
   * @returns {Promise<{isEnd: boolean, data: Array}>}
   */
  async getMusicComments(musicItem, page) {
    const sid = kwNumericId(musicItem && musicItem.id);
    if (!sid) return { isEnd: true, data: [] };
    const pageNo = page && page > 0 ? page : 1;
    let got = null;
    try {
      got = await fetchKwCommentsClassic(sid, pageNo);
    } catch (e) {
      got = null;
    }
    if (!got) return { isEnd: true, data: [] };
    const rows = got.rows.filter((r) => r && typeof r === "object");
    return {
      isEnd: got.total
        ? pageNo * KW_COMMENT_PAGE_SIZE >= got.total
        : rows.length < KW_COMMENT_PAGE_SIZE,
      data: rows.map(normalizeKwComment),
    };
  },


  /**
   * 榜单目录（v0.2.0 新增；v0.5.5 改缓存优先）
   * 零等待返回：有缓存回缓存、无缓存回内置 36 榜（带封面），
   * 同时后台单次刷新官方榜单页 SSR（bangMenu），成功写入
   * 缓存供下次打开用新表。SSR 500 时不再重试拖 5–6 秒。
   * @returns {Promise<Array<{title: string, data: Array}>>}
   */
  async getTopLists() {
    const stale =
      !kwTopListCache || Date.now() - kwTopListCacheAt > 6 * 3600 * 1000;
    if (stale) refreshKwTopListCache();
    const groups =
      kwTopListCache && kwTopListCache.length
        ? kwTopListCache
        : KW_TOPLIST_FALLBACK;
    return groups.map((g) => ({
      title: g.group,
      data: g.items.map((it) => ({
        title: it.name,
        id: "kwbang:" + String(it.sourceid),
        description: it.intro || "",
        coverImg: toHttps(it.pic),
        artwork: toHttps(it.pic),
      })),
    }));
  },


  /**
   * 榜单详情（v0.2.0 新增）
   * 榜单 id 形如 "kwbang:16"（16=热歌榜、93=飙升榜、17=新歌榜…）。
   * 详情返回统一补 coverImg/artwork + sheetItem + topListItem
   * （三处都给，宿主读哪处都有），与风誰·酷狗 v0.4.9 同款结构。
   * @param {{id?: string, title?: string, artwork?: string, coverImg?: string, description?: string}} sheet 榜单对象
   * @param {number} pageNo 页码（从 1 开始）
   * @returns {Promise<{isEnd: boolean, musicList: Array, coverImg: string, artwork: string, sheetItem: object, topListItem: object}>}
   */
  async getTopListDetail(sheet, pageNo) {
    const sheetId = String((sheet && sheet.id) || "");
    if (sheetId.indexOf("kwbang:") !== 0) {
      return { isEnd: true, musicList: [] };
    }
    const bangId = sheetId.slice(7);
    const page = pageNo && pageNo > 0 ? pageNo : 1;
    // v0.5.5：wbd bang_info 主路（每首自带封面），失败落
    // kbangserver 兜底（无封面字段，行为不倒退）
    let fb = null;
    try {
      fb = await fetchKwWbdBangSongs(bangId, page, KW_TOP_PAGE_SIZE);
    } catch (e) {
      fb = null;
    }
    if (!fb || !fb.songs.length) {
      try {
        fb = await fetchKwBangSongs(bangId, page, KW_TOP_PAGE_SIZE);
      } catch (e) {
        fb = null;
      }
    }
    if (!fb || !fb.songs.length) {
      return { isEnd: true, musicList: [] };
    }
    // 同页借封面（同步零请求）：wbd 个别缺封面时借同名版本
    fillKwSongCovers(fb.songs);
    const firstArt =
      (fb.songs.find((s) => s.artwork) || {}).artwork || "";
    const cover =
      toHttps(sheet.coverImg || sheet.artwork || "") || firstArt;
    const title = fb.name || sheet.title || "酷我榜单";
    return {
      isEnd:
        page * KW_TOP_PAGE_SIZE >= (fb.total || 0) ||
        fb.songs.length < KW_TOP_PAGE_SIZE,
      musicList: fb.songs,
      coverImg: cover,
      artwork: cover,
      sheetItem: {
        title,
        artwork: cover,
        coverImg: cover,
        description: sheet.description || "",
      },
      topListItem: {
        id: sheetId,
        platform: "风誰·酷我",
        title,
        coverImg: cover,
        description: sheet.description || "",
      },
    };
  },


  /**
   * 歌单详情（v0.2.0 新增榜单；v0.3.0 新增真实歌单）
   * 榜单（id 为 "kwbang:<sourceid>"）复用 getTopListDetail；
   * 真实歌单（id 为 "kwlist:<pid>"）：v0.4.0 起 bd-api
   * 全量分页优先，失败回落 pl.svc 元信息 + SSR 前 20 首。
   * @param {{id?: string, title?: string, artist?: string, artwork?: string, coverImg?: string, description?: string}} sheet 歌单对象
   * @param {number} page 页码（从 1 开始）
   * @returns {Promise<{isEnd: boolean, musicList: Array, sheetItem: object}>}
   */
  async getMusicSheetInfo(sheet, page) {
    const rawId = String((sheet && sheet.id) || "");
    if (rawId.indexOf("kwbang:") === 0) {
      const d = await this.getTopListDetail(sheet, page);
      return {
        isEnd: d.isEnd,
        musicList: d.musicList || [],
        sheetItem: {
          id: rawId,
          title: (d.sheetItem && d.sheetItem.title) || sheet.title || "酷我榜单",
          artist: sheet.artist || "",
          artwork: (d.sheetItem && d.sheetItem.artwork) || "",
          description: sheet.description || "",
        },
      };
    }
    if (rawId.indexOf("kwlist:") === 0) {
      const pid = rawId.slice(7);
      const pageNo = page && page > 0 ? page : 1;
      // v0.4.0：bd-api 全量分页优先（每页 80 首，带时长/封面）
      let bd = null;
      try {
        bd = await fetchKwBdPlaylist(pid, pageNo);
      } catch (e) {
        bd = null;
      }
      if (bd && bd.songs.length) {
        const info = bd.info || {};
        const title =
          he.decode(String(info.name || "")).trim() ||
          sheet.title ||
          "酷我歌单";
        const pic =
          kwImageUrl(info.pic || "") ||
          kwImageUrl(sheet.artwork || sheet.coverImg || "");
        const total = bd.total || bd.songs.length;
        return {
          isEnd:
            total > 0
              ? pageNo * KW_PL_PAGE_SIZE >= total
              : bd.songs.length < KW_PL_PAGE_SIZE,
          musicList: bd.songs,
          sheetItem: {
            id: rawId,
            title,
            artist:
              sheet.artist ||
              he.decode(String(info.creatorName || "")).trim() ||
              "",
            artwork: pic,
            description:
              he.decode(String(info.description || "")).slice(0, 200) ||
              sheet.description ||
              "",
          },
          total,
        };
      }
      // bd-api 失败：第一页回落旧 SSR 路径（前 20 首）；
      // 第 2 页起没有可验证的歌源，直接结束
      if (pageNo > 1) {
        return { isEnd: true, musicList: [] };
      }
      let meta = null;
      try {
        meta = await fetchKwPlaylistMeta(pid);
      } catch (e) {
        meta = null;
      }
      let songs = null;
      try {
        songs = await fetchKwPlaylistSongs(pid);
      } catch (e) {
        songs = null;
      }
      if (!songs || !songs.length) {
        return { isEnd: true, musicList: [] };
      }
      const title =
        (meta && he.decode(String(meta.title || "")).trim()) ||
        sheet.title ||
        "酷我歌单";
      const pic =
        (meta && kwImageUrl(meta.pic || "")) ||
        kwImageUrl(sheet.artwork || sheet.coverImg || "");
      const total = (meta && Number(meta.total || 0)) || songs.length;
      return {
        isEnd: true,
        musicList: songs,
        sheetItem: {
          id: rawId,
          title,
          artist: sheet.artist || "",
          artwork: pic,
          description: sheet.description || "",
        },
        // 顺带给调用方 total（SSR 只含前 20 首时 total > 20）
        total,
      };
    }
    return { isEnd: true, musicList: [] };
  },


  /**
   * 专辑详情（v0.3.0 新增）
   * 走 r.s 的 stype=albuminfo 分支（不带 all 关键词）：
   * 回包是专辑元信息 + musiclist（小写字段歌曲）。
   * @param {{id?: string, albumId?: string, title?: string, artist?: string, artwork?: string}} album 专辑对象
   * @returns {Promise<{isEnd: boolean, albumItem: object, musicList: Array}>}
   */
  async getAlbumInfo(album) {
    const rawId = String((album && (album.albumId || album.id)) || "");
    const albumid = rawId.replace(/^kwalbum:/, "");
    if (!albumid || !/^\d+$/.test(albumid)) {
      return { isEnd: true, albumItem: {}, musicList: [] };
    }
    let body = null;
    try {
      body = await fetchKwRs({
        ft: "music",
        pn: 0,
        rn: 100,
        stype: "albuminfo",
        albumid,
      });
    } catch (e) {
      body = null;
    }
    if (!body || !Array.isArray(body.musiclist)) {
      return {
        isEnd: true,
        albumItem: {
          id: "kwalbum:" + albumid,
          platform: "风誰·酷我",
          title: (album && album.title) || "未知专辑",
          artist: (album && album.artist) || "",
          artwork: upgradeKwCover((album && album.artwork) || ""),
          description: (album && album.description) || "",
        },
        musicList: [],
      };
    }
    const songs = body.musiclist.map(normalizeKwRsSong).filter(Boolean);
    // 专辑内歌曲继承专辑封面（albumItem.artwork ?? res.img）
    const cover = upgradeKwCover(body.hts_img || body.img || "");
    for (const s of songs) {
      if (!s.artwork) s.artwork = cover;
      if (!s.album && body.name) {
        s.album = he.decode(String(body.name)).trim();
      }
    }
    return {
      isEnd: true,
      albumItem: {
        id: "kwalbum:" + albumid,
        platform: "风誰·酷我",
        title:
          he.decode(String(body.name || (album && album.title) || "未知专辑")).trim() ||
          "未知专辑",
        artist:
          he.decode(String(body.artist || (album && album.artist) || "")).trim(),
        artwork: cover,
        description: [body.company || "", body.pub || ""]
          .filter(Boolean)
          .join(" · "),
      },
      musicList: songs,
    };
  },


  /**
   * 歌手作品（v0.3.0 新增）
   * type/album 分支：music 走 stype=artist2music，
   * album 走 stype=albumlist（都不带 all 关键词）；
   * 回包字段与搜索不同（musiclist / albumlist + total 小写）。
   * @param {{id?: string, title?: string, name?: string}} artist 歌手对象
   * @param {number} page 页码（从 1 开始）
   * @param {string} type "music" 或 "album"
   * @returns {Promise<{isEnd: boolean, data: Array}>}
   */
  async getArtistWorks(artist, page, type) {
    const rawId = String((artist && artist.id) || "");
    const artistid = rawId.replace(/^kwartist:/, "");
    if (!artistid || !/^\d+$/.test(artistid)) {
      return { isEnd: true, data: [] };
    }
    const pageNo = page && page > 0 ? page : 1;
    const pn = pageNo - 1;
    const name = (artist && (artist.name || artist.title)) || "";
    if (type === "album") {
      let body = null;
      try {
        body = await fetchKwRs({
          ft: "music",
          pn,
          rn: KW_RS_PAGE_SIZE,
          stype: "albumlist",
          artistid,
        });
      } catch (e) {
        body = null;
      }
      if (!body || !Array.isArray(body.albumlist)) {
        return { isEnd: true, data: [] };
      }
      const total = Number(body.total || 0) || 0;
      return {
        isEnd:
          total > 0
            ? pageNo * KW_RS_PAGE_SIZE >= total
            : body.albumlist.length < KW_RS_PAGE_SIZE,
        data: body.albumlist.map(normalizeKwRsAlbum).filter(Boolean),
      };
    }
    let body = null;
    try {
      body = await fetchKwRs({
        ft: "music",
        pn,
        rn: KW_RS_PAGE_SIZE,
        stype: "artist2music",
        artistid,
      });
    } catch (e) {
      body = null;
    }
    if (!body || !Array.isArray(body.musiclist)) {
      return { isEnd: true, data: [] };
    }
    const total = Number(body.total || 0) || 0;
    const songs = body.musiclist.map(normalizeKwRsSong).filter(Boolean);
    for (const s of songs) {
      if (!s.artist && name) s.artist = String(name);
    }
    return {
      isEnd:
        total > 0
          ? pageNo * KW_RS_PAGE_SIZE >= total
          : songs.length < KW_RS_PAGE_SIZE,
      data: songs,
    };
  },


  /**
   * 歌手详情（v0.5.9 新增，补齐四家一致性：原酷我缺此方法，
   * 宿主若不判空直接调用会抛 TypeError、歌手页头部也拿不到
   * 头像/简介/热门歌）。头像/简介优先用搜索结果已带的，缺了
   * 按名字回查 r.s 歌手搜索同 id 补；热门歌取作品第一页前
   * 10 首。id 保持 kwartist: 前缀，getArtistWorks 两形态都认。
   * 永不抛错，失败回传入对象归一化形状。
   * @param {{id?: string, title?: string, name?: string, artwork?: string, avatar?: string, description?: string}} artistItem 歌手对象
   */
  async getArtistInfo(artistItem) {
    const item = artistItem || {};
    const rawId = String(item.id || "");
    const artistid = rawId.replace(/^kwartist:/, "");
    const name = String(item.name || item.title || item.artist || "").trim();
    let artwork = upgradeKwCover(item.avatar || item.artwork || "");
    let description = String(item.description || "");
    if (artistid && name && (!artwork || !description)) {
      try {
        const body = await fetchKwRs({
          all: name,
          ft: "artist",
          pn: 0,
          rn: KW_RS_PAGE_SIZE,
        });
        const list = body && Array.isArray(body.abslist) ? body.abslist : [];
        const hit = list
          .map(normalizeKwRsArtist)
          .filter(Boolean)
          .find((x) => x.id === "kwartist:" + artistid);
        if (hit) {
          if (!artwork) artwork = hit.artwork || "";
          if (!description) description = hit.description || "";
        }
      } catch (e) {}
    }
    let musicList = [];
    if (artistid) {
      try {
        const works = await this.getArtistWorks(
          { id: rawId || artistid, title: name },
          1,
          "music"
        );
        musicList = (works.data || []).slice(0, 10);
      } catch (e) {}
    }
    // 仅 id 进来时用热门歌的歌手名补名字
    const finalName =
      name || (musicList[0] && musicList[0].artist) || "未知歌手";
    return {
      id: rawId || (artistid ? "kwartist:" + artistid : ""),
      platform: "风誰·酷我",
      name: finalName,
      title: finalName,
      artist: finalName,
      avatar: artwork,
      artwork,
      description,
      musicList,
    };
  },


  /**
   * 导入歌单（v0.3.0 新增）
   * 解析三形态输入（网页链接 / H5 链接 / 纯数字 id），
   * 元信息走 pl.svc，返回歌单 stub；歌曲由
   * getMusicSheetInfo 按需拉取（SSR 前 20 首）。
   * @param {string} input 用户粘贴的链接或纯数字 id
   * @returns {Promise<object|null>} 歌单对象，解析失败返回 null
   */
  async importMusicSheet(input) {
    const pid = parseKwPlaylistId(input);
    if (!pid) return null;
    // v0.5.9：bd-api UTF-8 元信息优先，pl.svc(GBK) 兜底
    const bdInfo = await fetchKwBdPlaylistInfo(pid);
    if (bdInfo && bdInfo.name) {
      return {
        id: "kwlist:" + pid,
        platform: "风誰·酷我",
        title: he.decode(String(bdInfo.name)).trim() || "酷我歌单",
        artist: he.decode(String(bdInfo.creatorName || "")).trim(),
        artwork: kwImageUrl(bdInfo.pic || ""),
        description: he.decode(String(bdInfo.description || "")).slice(0, 200),
      };
    }
    let meta = null;
    try {
      meta = await fetchKwPlaylistMeta(pid);
    } catch (e) {
      meta = null;
    }
    if (!meta || meta.result === "fail") return null;
    return {
      id: "kwlist:" + pid,
      platform: "风誰·酷我",
      title:
        he.decode(String(meta.title || "酷我歌单")).trim() || "酷我歌单",
      artist: he.decode(String(meta.uname || "")).trim(),
      artwork: kwImageUrl(meta.pic || ""),
      description: he.decode(String(meta.info || "")).slice(0, 200),
    };
  },


  /**
   * 推荐歌单标签（v0.3.0 新增）
   * 走 wapi getTagList；置顶 4 标签另加（翻唱/网络/伤感/
   * 欧美，digest 均为 "10000"）。失败返回空分组，不抛错。
   * @returns {Promise<{pinned: Array, data: Array}>}
   */
  async getRecommendSheetTags() {
    let groups = [];
    try {
      const resp = await axios.get(KW_WAPI_TAGLIST, {
        params: { cmd: "rcm_keyword_playlist" },
        headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
        timeout: 15000,
      });
      const body =
        typeof resp.data === "string" ? JSON.parse(resp.data) : resp.data;
      if (body && body.code === 200 && Array.isArray(body.data)) {
        groups = body.data;
      }
    } catch (e) {
      groups = [];
    }
    const data = groups
      .map((g) => ({
        title: String(g.name || ""),
        data: (Array.isArray(g.data) ? g.data : [])
          .map((t) => ({
            id: String(t.id || ""),
            title: String(t.name || ""),
            digest: String(t.digest || ""),
          }))
          // v0.5.9：digest=43 的 18 个专区标签 er.s 回 error、
          // getTagPlayList 回 total 0，双路皆死，不展示点了必空的标签
          .filter((t) => t.id && t.title && t.digest === "10000"),
      }))
      .filter((g) => g.title && g.data.length);
    return {
      pinned: KW_PINNED_TAGS.map((t) => ({
        id: t.id,
        title: t.title,
        digest: t.digest,
      })),
      data,
    };
  },


  /**
   * 按标签拉取推荐歌单（v0.3.0 新增）
   * digest "10000" 走 getTagPlayList；其他 digest 走
   * er.s（目前只回 {"result":"error"}，返回空，不阻塞）；
   * 无标签走 getRcmPlayList?order=hot。
   * @param {{id?: string, digest?: string}} tag 标签对象
   * @param {number} page 页码（从 1 开始）
   * @returns {Promise<{isEnd: boolean, data: Array}>}
   */
  async getRecommendSheetsByTag(tag, page) {
    const pageNo = page && page > 0 ? page : 1;
    const rn = KW_RS_PAGE_SIZE;
    if (!tag || !tag.id) {
      // 无标签：热门推荐
      try {
        const resp = await axios.get(KW_WAPI_RCMLIST, {
          params: { cmd: "getRcmPlayList", order: "hot", pn: pageNo, rn },
          headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
          timeout: 15000,
        });
        const body =
          typeof resp.data === "string" ? JSON.parse(resp.data) : resp.data;
        const list =
          body && body.data && Array.isArray(body.data.data)
            ? body.data.data
            : null;
        if (!list) return { isEnd: true, data: [] };
        const total = Number((body.data && body.data.total) || 0) || 0;
        return {
          isEnd:
            total > 0 ? pageNo * rn >= total : list.length < rn,
          data: list.map(normalizeKwRecommendSheet).filter(Boolean),
        };
      } catch (e) {
        return { isEnd: true, data: [] };
      }
    }
    const digest = String(tag.digest || "");
    if (digest === "10000") {
      try {
        const resp = await axios.get(KW_WAPI_TAGPLAYLIST, {
          params: { cmd: "getTagPlayList", id: String(tag.id), pn: pageNo, rn },
          headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
          timeout: 15000,
        });
        const body =
          typeof resp.data === "string" ? JSON.parse(resp.data) : resp.data;
        const list =
          body && body.data && Array.isArray(body.data.data)
            ? body.data.data
            : null;
        if (!list) return { isEnd: true, data: [] };
        const total = Number((body.data && body.data.total) || 0) || 0;
        return {
          isEnd:
            total > 0 ? pageNo * rn >= total : list.length < rn,
          data: list.map(normalizeKwRecommendSheet).filter(Boolean),
        };
      } catch (e) {
        return { isEnd: true, data: [] };
      }
    }
    // 其他 digest 走 er.s（目前回 {"result":"error"}，返回空）
    try {
      const resp = await axios.get(KW_ER_S, {
        params: {
          type: "get_pc_qz_data",
          digest,
          id: String(tag.id),
          pn: pageNo,
          rn,
        },
        headers: { "User-Agent": UA, Referer: "https://www.kuwo.cn/" },
        timeout: 15000,
      });
      const body =
        typeof resp.data === "string" ? JSON.parse(resp.data) : resp.data;
      const list =
        (body && Array.isArray(body.data) && body.data) ||
        (body && body.data && Array.isArray(body.data.data) && body.data.data) ||
        (body && Array.isArray(body.list) && body.list) ||
        null;
      if (!list) return { isEnd: true, data: [] };
      const total =
        Number((body.data && body.data.total) || body.total || 0) || 0;
      return {
        isEnd: total > 0 ? pageNo * rn >= total : list.length < rn,
        data: list.map(normalizeKwRecommendSheet).filter(Boolean),
      };
    } catch (e) {
      return { isEnd: true, data: [] };
    }
  },
};
