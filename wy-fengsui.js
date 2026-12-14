/**
 * wy.js — 风誰·网易云 插件（风誰制作 · 二开专用版 v0.3.0）
 * ------------------------------------------------------------------
 * 风誰制作，仅供个人使用。
 * 本插件是在 Z·网易云原版（wenshao 原作，Super Z 反编译）基础上
 * 二开而来：中转与播放沿用原版，另补了原版缺失的歌曲评论功能。
 * 适用宿主：MusicFree / 同类插件系统
 * 平台标识：风誰·网易云
 * 原作者：wenshao（原始混淆版）
 * 反编译 + 变量重命名 + 注释 by Super Z
 * 二开：风誰
 * ------------------------------------------------------------------
 * 通过 ws.suol.cc/api/wy/wy_php.php/ 中转的网易云音乐接口，
 * 走的是网易云官方 API（NeteaseCloudMusicApi 风格）的字段结构：
 *   - songs[i].ar        歌手数组（每个含 name）
 *   - songs[i].al        专辑对象（含 name 与 picUrl）
 *   - songs[i].dt        时长（毫秒）
 *   - songs[i].br        音质（bitrate）
 * 支持功能：
 *   1. 搜索（仅 music 分类，每页 15 条）
 *   2. 多音质播放：128k / 192k / 320k / 999k（无损）
 *   3. LRC 歌词
 *   4. 单曲详情补全
 *   5. 歌单详情（每页 500 条）
 *   6. 推荐榜单：热歌榜 / 新歌榜 / 原创榜 / 飙升榜 / 抖音排行榜 / 美国Billboard榜
 *   7. 歌单 / 单曲分享链接导入
 *   8. 歌曲评论（v0.0.3 新增）：getMusicComments
 *   9. 歌手信息（v0.0.13 新增）：搜索歌手 + getArtistWorks + getArtistInfo
 * ------------------------------------------------------------------
 * v0.0.3 改动（2026-11-21）：只补了一个原版缺的方法 getMusicComments。
 * 原版其他代码一个字没动（搜索 / 播放 / 歌词 / 歌单全走原来的
 * ws.suol.cc 中转）。评论出不来的原因是：原版根本没写这个方法，
 * MusicFree 评论区找不到人要数据；而且中转站也没实现评论接口
 * （调 comment/music 返回 404“wy_php 未实现该接口”）。
 * 所以评论这里直连网易云官方评论接口
 * /api/v1/resource/comments/R_SO_4_{id}，实测能返回。
 * 第一页先放热门评论，再接普通评论；翻页按 offset 接着拉。
 * v0.0.4 改动（2026-11-21）：改版为风誰制作二开专用版。
 * 平台改名 风誰·网易云，作者改风誰，功能与 v0.0.3 完全一致，
 * 仅供个人使用。
 * v0.0.5 改动（2026-11-21）：修 30 秒试听问题。
 * 中转对部分 VIP 歌只给 30 秒试听（如王蓉《爸爸妈妈》299449，
 * 中转给 481KB/30 秒，整首应约 10MB）。现先走中转，拿到的是
 * 试听就用 gdstudio 兜底拿整首（实测该歌能拿到整首 FLAC 28.8MB）。
 * 中转能给整首的歌不受影响，还是走中转。
 * v0.0.6 改动（2026-11-21）：修 v0.0.5 试听判断的漏洞。
 * v0.0.5 只认 song.duration，有歌单/收藏里 duration 为空时，
 * 试听判断失效，又会直接放 30 秒。现加第二信号：没时长时看
 * 文件本身，小于 2MB 就当试听处理，去兜底拿整首。
 * v0.0.7 改动（2026-11-21）：融入落雪音频（星海聚合音源）作第三层兜底。
 * 播放链路：中转 → gdstudio → 星海（yy.zddyr.top/lx/api/，落雪社区
 * 音源 pdone/lx-music-source 的聚合后端，无需 key）。落雪官方源
 * （lyswhut/lx-music-source）要用户自己的 VIP token 才能解 VIP，
 * 不能直接当公开兜底，故用的是社区星海后端。实测爸爸妈妈 /
 * 布拉格广场 / 屋顶均返回整首 320k，晴天返回 404（与其它源一致）。
 * v0.0.9 改动（2026-11-21）：加第四层兜底 Meting（liveling，配有网易云 VIP Cookie）。
 * 播放链路：中转 → gdstudio → 星海 → Meting（meting.liveling.top）。
 * 实测：布拉格广场/做一天的你/孤勇者/青花瓷VIP/稻香/爸爸妈妈等 VIP 歌均返回整首，
 * quality 参数有效（standard=128k，exhigh=320k，lossless=FLAC）。
 * 但《晴天》186016 在此源也返回 404（四档音质都试过），是该歌本身受限；
 * 目前没有任何公开第三方源能给晴天整首，要全覆盖需用自己的网易云 VIP
 * 账号（MUSIC_U）走登录态取直链（本插件不内置任何账号）。
 * v0.0.16 改动（2026-11-21）：跨平台播歌兜底（用户点头）。
 *   本平台拿不到整首播放链接时（中转/gdstudio/星海/Meting 全失败），
 *   按歌名+歌手去酷狗找同一首歌播。各平台版权不同，同一首歌在某平台
 *   是 VIP、在另一平台是免费的，不是绕付费墙，不用任何 VIP 账号。
 *   实测《晴天》/七里香/告白气球/稻香/Shape of You 都能从酷狗播整首。
 *   匹配：歌名、歌手都对上（原唱优先），时长差 30 秒以上不要；
 *   搜索走酷狗官方 song_search_v2（关键字“歌名 歌手”，空结果重试一次、
 *   再走中转搜索兜底），播放走酷狗中转 kg.php。失败静默返回 null，不抛错。
 *   另修：Meting 偶尔给 VIP 歌返回试听片段（七里香只给 387KB），现 HEAD
 *   验 Content-Length、明显短于整首就当这层失败，继续走跨平台兜底。
 * v0.0.17 改动（2026-11-21）：修榜单无封面（用户实测发现）。
 *   根因：getTopLists 是写死的 6 个榜单，从来没给 coverImg 字段，宿主无图可显。
 *   现官方 /api/toplist 一次拉全榜单封面（coverImgUrl），失败用内置封面兜底；
 *   榜单详情顶层补 coverImg、sheetItem 补 coverImg/artwork，主路封面统一转 https。
 * v0.0.19 改动（2026-11-22）：榜单改名（用户点头）。
 *   2250011882 官方现名“抖音排行榜”（插件旧名欧美榜）、60198 官方现名
 *   “美国Billboard榜”（插件旧名华语榜），标题与描述改成官方名。
 * v0.0.18 改动（2026-11-21）：堵试听漏网（用户实测《我不难过》仍 30 秒）。
 *   根因：两处漏网——① 中转直链只靠 size 元数据判试听，元数据缺失时试听
 *   直接返回；② 所有兜底失败后，已知是试听的中转链接仍当最后手段返回。
 *   修法：中转直链返回前也 HEAD 验 Content-Length（判试听就走兜底）；已知
 *   是试听的中转链接不再返回，改报“暂无音源”。线上 0.0.16 实测《我不难过》
 *   三个版本、三档音质全是整首（36MB FLAC），用户手机上仍 30 秒最可能是
 *   还没点订阅更新到 0.0.16，或手机网络下兜底全失败走了最后手段。
 * v0.0.15 改动（2026-11-21）：兜底补全（用户无感标准）。
 *   兜底切换自动、要快、失败静默换下一条路；实在没路了返回空结果、不抛错打断用户；
 *   兜底返回的数据格式与主路一致（封面/时长/字段齐全）。
 *   1. 搜索补专辑/歌单类型（之前只实现 music/artist，其余直接返回空）：官方
 *      /api/v1/search/get type=10（专辑）/ type=1000（歌单），失败走中转 cloudsearch 兜底。
 *   2. 搜歌：官方返回 0 条时再试中转（之前直接返回空）；中转失败也不抛错，返回空结果。
 *   3. 封面补全 fillArtworkFromDetail：中转 song/detail 失败时走官方 api/song/detail 兜底。
 *   4. 歌词：中转 lyric 失败时走官方 api/song/lyric 兜底（lrc + tlyric 都有）；全失败返回 {rawLrc:""}，不抛错。
 *   5. 评论：官方 music.163.com 失败时走 api.music.163.com 兜底；全失败返回空，不抛错。
 *   6. 歌单详情/导入歌单：中转 playlist/track/all 失败时走官方 api/playlist/detail 兜底
 *     （result.tracks，前 200 首，首翻页 isEnd=true）；后端失败返回空，不抛错。
 *   7. 单曲详情/导入单曲：中转 song/detail 失败时走官方 api/song/detail 兜底。
 *   8. 歌手作品（歌曲）：官方失败时走中转 artist/top/song 兜底；歌手详情：官方失败时
 *      走中转 cloudsearch type=100 按名字回查（头像/曲目数，简介缺失是降级、可接受）。
 *   9. 超时收紧：主路 10 秒、兜底 8 秒，切换不让用户久等。
 * v0.0.14 改动（2026-11-21）：修 importMusicItem 不认 song?id= 链接——
 * 正则 /song[\/=](\d+)/ 要求 song 后紧跟 / 或 =，而标准分享链接是
 * song?id=210049（song 后是 ?），导致报“无法识别的歌曲链接格式”。
 * 改成 /song[^\d]*(\d+)/，与 importMusicSheet 的 playlist 正则同款。
 * v0.0.13 改动（2026-11-21）：补歌手信息——原版没有 getArtistInfo，
 * 我们自己做。search 补 type="artist"（官方搜索 type=100，中转
 * cloudsearch type=100 兜底）；新增 getArtistWorks（热门歌曲 / 专辑）
 * 与 getArtistInfo（详情：头像、简介、热门歌曲）。接口失败不崩，
 * 返回空或原对象兜底。
 * v0.0.12 改动（2026-11-21）：评论去尾——评论内容末尾有时带一行
 * "\n[歌曲：XXX]"，是网易云官方接口自带的（评论者把歌附在评论上，
 * contentResource 字段）；在歌自己的评论区里这行是多余的死文字，
 * formatNetEaseComment 里把末尾这一行截掉，正文不动。
 * v0.0.11 改动（2026-11-21）：修搜索无封面 + 歌词加翻译。
 * 封面根因：官方 /api/v1/search/get 返回的 album 对象只有 picId、没有 picUrl，
 * picId 拼不出封面 URL（4 种拼法实测全 404），官方 song/detail 也没有 picUrl；
 * 中转 song/detail 一次能批量补 15 首的 picUrl（https 直链），所以搜索后统一补一次。
 * 翻译：中转 lyric 返回里有 tlyric（外文歌的中文翻译），之前没接，现在接上。
 * 后端约定：返回体 { code: 200, ... } 表示成功
 * v0.2.3 改动（2026-11-28，小更新，升第三位；skill 审计修）：
 *   1. 瘦身：删死代码约 300 行——gdstudio、星海、Meting、
 *      酷狗跨平台的解析函数与常量（调用早已删掉，只剩定义）；
 *      isFullAudioUrl 还在用（试听检测），没动。
 *   2. 补 primaryKey: ["id"]；补 hints（歌单/单曲导入粘贴提示）。
 *   3. 验过：上游数据无 HTML 实体、搜索无 formats 字段，
 *      故 he.decode 与 formats 透传不适用，不做。
 * v0.2.4 改动（2026-12-09，小更新，升第三位；提速）：
 *   1. 搜索并行抢：官方与中转同时发，谁先带数据用谁；官方超时
 *      10s→5s，中转 8s 不变；排序、去重、格式化结果不变。
 *   2. 播放：发中转 song/url 的同时启动 74520 登录（已登录复用
 *      会话），中转给试听/空时解析不用再等登录；HEAD 验试听超时
 *      5s→3s，仍 fail-open；试听判定与“不放试听”规则不动。
 *   3. 扩展（T1/T2/T4）：播放腿竞速——中转立即开火，74520 设
 *      700ms hedge，第一条验过是整首的胜出，全局 deadline 8s；
 *      验真链：URL 试听黑名单先行，体积下限 max(128KB, 时长×
 *      3KB/s)，大小未知时 HEAD 无长度再 Range 探针，体积比对
 *      只在 high/super 时做；已验过的整首链接缓存 5 分钟
 *      （键=平台:歌 ID:音质），同歌同音质同时只取一次。
 *      isFullAudioUrl 由 verifyRelayAudioUrl 替代（信号1/2 保留）。
 * v0.3.0 改动（2026-12-12，大更新，升第二位；可靠性方案第一梯队）：
 *   1. 歌词改官方优先：/api/song/lyric（lv=1&kv=1&tv=-1，lrc+tlyric），
 *      官方无歌词/失败时中转 lyric 静默兜底，翻译形状不变。
 *   2. 歌单/榜单详情改官方优先：/api/playlist/detail；官方只给前
 *      200 首，大歌单（trackCount 超出已返回数）或翻页时走中转
 *      playlist/track/all 补全，中转失败仍用官方结果，不截断装完整。
 *   3. 歌手信息/热门歌曲/专辑维持官方直连（/api/v1/artist、
 *      /api/artist/top/song、/api/artist/albums），中转仅作静默兜底。
 *   4. 新增 getAlbumInfo：官方 /api/album/{id} 一次给专辑信息与曲目。
 *   5. 新增推荐歌单：getRecommendSheetTags（置顶“推荐歌单”）+
 *      getRecommendSheetsByTag（官方 /api/personalized/playlist）。
 *   6. 搜歌竞速加第二条官方腿 POST /api/cloudsearch/pc，与原官方
 *      搜索、中转 cloudsearch 三路竞速，谁先带数据用谁。
 *   播放链（中转+74520 竞速、试听验真）一字未动。
 * v0.3.4 改动（2026-12-14，小更新，升第三位）：中转 ws.suol.cc 解析
 *   被撤已死，播放腿 A 换海棠 musicapi.haitangw.net（wy_song_kw.php，
 *   level=standard/exhigh/lossless），timeout cap 6s 不阻塞竞速；
 *   验大小 fail-closed（响应 size 与时长折算，<0.5×期望判试听拒掉，
 *   size 缺失 HEAD 探长度、探不到拒掉）；429 冷却 60s。搜索、74520
 *   腿与竞速时序（700ms hedge、12000ms deadline）一字未动。
 *
 */

const axios = require("axios");

// 后端代理基础地址
const BASE_URL = "http://ws.suol.cc/api/wy/wy_php.php/";
const SERVER = BASE_URL;

// 网易云官方直连（搜索用，不登录也能搜）
const NETEASE_API = "https://music.163.com";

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
function formatSong(song) {
  const artists = song.artists || song.ar || [];
  const album = song.album || song.al || {};
  return {
    id: String(song.id),
    platform: "风誰·网易云",
    title: song.name || "未知",
    artist: artists.map((a) => a.name).join("/") || "未知歌手",
    album: album.name || "",
    artwork: (album.picUrl || "").replace("http://", "https://"),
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
  const pic = (a.picUrl || "").replace("http://", "https://");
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
    artwork: (al.picUrl || "").replace("http://", "https://"),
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
  const cover = (pl.coverImgUrl || pl.picUrl || "").replace("http://", "https://");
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
  // 主路：中转 song/detail 批量补
  try {
    const response = await axios.get(SERVER + "song/detail", {
      params: { ids },
      timeout: 10000,
    });
    const map = {};
    for (const d of response.data?.songs || []) {
      if (d.id != null && d.al?.picUrl) map[String(d.id)] = d.al.picUrl;
    }
    for (const s of missing) {
      const url = map[String(s._songId)];
      if (url) s.artwork = String(url).replace("http://", "https://");
    }
    if (!missing.some((s) => !s.artwork)) return songs;
  } catch (e) {
    // 中转失败，落到官方兜底
  }
  // 兜底：官方 api/song/detail（ids=[...]，返回 al.picUrl）
  try {
    const response = await axios.get(NETEASE_API + "/api/song/detail", {
      params: { ids: "[" + ids + "]" },
      timeout: 8000,
    });
    const map = {};
    for (const d of response.data?.songs || []) {
      if (d.id != null && d.album?.picUrl) map[String(d.id)] = d.album.picUrl;
    }
    for (const s of missing) {
      if (!s.artwork) {
        const url = map[String(s._songId)];
        if (url) s.artwork = String(url).replace("http://", "https://");
      }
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
    avatar: user.avatarUrl || "",
    comment: comment,
    like: c.likedCount || 0,
    createAt: c.time || 0, // 网易云 time 已是毫秒时间戳
    location: loc || undefined,
  };
}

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
 * 探针取文件总大小（T2）：先 HEAD（3s）读 Content-Length；HEAD 无长度时
 * 再 Range 探针（GET + Range: bytes=0-0，3s）读 Content-Range 总量；
 * 都探不到返回 0（调用方 fail-open，不阻塞播放）。
 * @param {string} url 直链
 * @returns {Promise<number>} 文件总大小（字节），探不到返回 0
 */
async function probeAudioSize(url) {
  try {
    const res = await axios.head(url, { timeout: 3000, maxRedirects: 5 });
    const len = Number(res.headers && res.headers["content-length"]);
    if (len && len > 0) return len;
  } catch (e) {}
  try {
    const res = await axios.get(url, {
      headers: { Range: "bytes=0-0" },
      timeout: 3000,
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
    if (body.code !== 200) return null;
    const data = body.data || {};
    const url = data.url || null;
    if (!url) return null;
    if (isTrialAudioUrl(url)) return null;
    // lossless 回加密文件（.ncm 等）/异常档位：该档返回 null 靠其它腿
    const urlPath = String(url).split(/[?#]/)[0].toLowerCase();
    if (/\.(ncm|mflac|mgg|qmc\w*|kgm|kwm)$/.test(urlPath)) return null;
    if (/encrypt|加密/.test(String(data.quality || "").toLowerCase())) return null;

    // 验大小 fail-closed：优先响应 size 与时长折算，<0.5×期望判试听；
    // size 缺失则 HEAD 探长度（timeout 3000），探不到返回 null。
    const songDur = Number(song.duration) || 0;
    const respDur = parseHaitangDuration(data.duration);
    // 响应时长明显短于歌曲时长 = 只给了试听片段
    if (songDur > 0 && respDur > 0 && respDur < songDur * 0.5) return null;
    const dur = songDur > 0 ? songDur : respDur;
    if (!dur) return null; // 没时长无从折算验真，fail-closed 靠其它腿
    let size = parseHaitangSize(data.size);
    if (!size) {
      try {
        const head = await axios.head(url, { timeout: 3000, maxRedirects: 5, headers });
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

// ---- 74520 解析兜底（v0.1.0 新增）----
// 74520（dl.74520.xyz）是带登录态的音乐解析服务：用社区共享的平台
// Cookie 池解析 QQ/网易云/酷狗的播放直链。实测（2026-11-23）：
// QQ 付费歌《最伟大的作品》320mp3 可解析；网易云 VIP 歌 exhigh（320k）
// 可解析；酷狗 VIP 歌四档全 404（非 VIP 可解析）。for_play=true 播放
// 解析不扣当日下载额度（100/天）。解析只靠登录会话 Cookie，
// 现需带首页发的 X-Client-Token（2026-12-13 起）。账号密码填在插件设置的 userVariables 里；
// 不填则本层静默跳过，不影响原有播放链。登录会话由宿主 App 的网络层
// 自动带 Cookie，插件只需调登录接口。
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
  neteasemusic: { super: ["lossless", "exhigh"], high: ["exhigh"], standard: ["exhigh"], low: ["standard", "exhigh"] },
  kugou: { super: ["flac", "320mp3", "128mp3"], high: ["320mp3", "128mp3"], standard: ["320mp3", "128mp3"], low: ["128mp3"] },
};
let dl74520LoggedIn = false;
let dl74520LoginPromise = null;
// 74520 新增访问凭证（2026-12-13 实测）：首页 meta 里发 x-client-token，
// 登录/解析请求必须带 X-Client-Token 头，不带回 403「访问凭证无效」。
// 令牌短时有效：缓存复用，遇 403 强制刷新一次再重试。
let dl74520Token = "";
let dl74520TokenPromise = null;

async function fetchDl74520Token(force) {
  if (dl74520Token && !force) return dl74520Token;
  if (dl74520TokenPromise && !force) return dl74520TokenPromise;
  dl74520TokenPromise = (async () => {
    try {
      const res = await axios.get(DL74520_BASE + "/", {
        timeout: 6000,
        headers: { "User-Agent": DL74520_UA },
        responseType: "text",
      });
      const html = typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");
      const m = html.match(/name="x-client-token"\s+content="([^"]+)"/);
      if (m && m[1]) dl74520Token = m[1];
    } catch (e) {}
    return dl74520Token;
  })();
  const t = await dl74520TokenPromise;
  dl74520TokenPromise = null;
  return t;
}

async function dl74520Headers(forceToken) {
  const token = await fetchDl74520Token(forceToken);
  const headers = { "User-Agent": DL74520_UA, Referer: DL74520_BASE + "/" };
  if (token) headers["X-Client-Token"] = token;
  return headers;
}

function getDl74520Creds() {
  try {
    if (typeof env !== "undefined" && env.getUserVariables) {
      const vars = env.getUserVariables() || {};
      const account = (vars.dl74520_account || "").trim();
      const password = (vars.dl74520_password || "").trim();
      if (account && password) return { account, password };
    }
  } catch (e) {}
  return null;
}

async function dl74520Login() {
  if (legCooling("dl74520")) return false;
  if (dl74520LoggedIn) return true;
  if (dl74520LoginPromise) return dl74520LoginPromise;
  dl74520LoginPromise = (async () => {
    const creds = getDl74520Creds();
    if (!creds) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await axios.post(
          DL74520_LOGIN,
          { account: creds.account, password: creds.password },
          { timeout: 6000, headers: await dl74520Headers(attempt > 0) }
        );
        if (res && res.status === 200) {
          dl74520LoggedIn = true;
          return true;
        }
        return false;
      } catch (e) {
        // 429 限流：74520 腿冷却 60 秒，不再打
        if (httpStatusOf(e) === 429) {
          coolLeg("dl74520");
          return false;
        }
        // 403 = 访问令牌过期，刷新令牌重试一次；其余失败直接认输
        if (e && e.response && e.response.status === 403 && attempt === 0) {
          dl74520Token = "";
          continue;
        }
        return false;
      }
    }
    return false;
  })();
  const ok = await dl74520LoginPromise;
  dl74520LoginPromise = null;
  if (!ok) dl74520LoggedIn = false;
  return ok;
}

// 74520 解析：返回 {url, headers} 或 null（失败静默，不抛错）。
// platform: qqmusic / neteasemusic / kugou；quality: low/standard/high/super。
// 注意：74520 解析返回的是整首直链（不给试听），不做 HEAD 验大小——
// 酷狗 320mp3 档实际可能只给 128k 体积，HEAD 验大小会误判成试听。
async function resolveDl74520Url(platform, songId, quality, extra) {
  if (legCooling("dl74520")) return null;
  if (!getDl74520Creds()) return null;
  const map = DL74520_QUALITY[platform] || DL74520_QUALITY.qqmusic;
  const keys = map[quality] || map.standard;
  let tokenRetried = false;
  try {
    if (!(await dl74520Login())) return null;
    for (let i = 0; i < keys.length; i++) {
      const q = keys[i];
      try {
        const body = {
          platform,
          song_id: String(songId),
          quality: q,
          format: "mp3",
          title: (extra && extra.title) || "audio",
          author: (extra && extra.author) || "",
          for_play: true,
        };
        if (extra && extra.mediaMid) body.media_mid = extra.mediaMid;
        const res = await axios.post(DL74520_RESOLVE, body, { timeout: 6000, headers: await dl74520Headers(false) });
        const d = res && res.data;
        const inner = (d && d.data) || {};
        const url = inner.url || inner.audio_url || d.url || d.audio_url || "";
        if (url) return { url, headers: {} };
      } catch (e) {
        const status = e && e.response && e.response.status;
        // 429 限流：冷却 60 秒并停掉剩余档位，不加重限流
        if (status === 429) {
          coolLeg("dl74520");
          return null;
        }
        // 403 访问令牌过期：刷新令牌并重登，重试当前档一次
        if (status === 403 && !tokenRetried) {
          tokenRetried = true;
          dl74520Token = "";
          dl74520LoggedIn = false;
          if (await dl74520Login()) {
            i--;
            continue;
          }
        }
        // 档位 404 换下一档；401 会话过期则重登一次再试下一档
        if (status === 401) {
          dl74520LoggedIn = false;
          if (await dl74520Login()) continue;
        }
      }
    }
  } catch (e) {}
  return null;
}

module.exports = {
  platform: "风誰·网易云",
  version: "0.3.4",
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
      const relayP = (async () => {
        try {
          const response = await axios.get(SERVER + "cloudsearch", {
            params: { keywords: keyword, type: 100, limit, offset },
            timeout: 8000,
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
      const won = await raceFirstWithData([officialP, relayP]);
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
          isEnd: pageNo * limit >= total || !list.length,
          data: list.map(format).filter((x) => x.id),
        };
      };
      const officialP = (async () => {
        try {
          const response = await axios.get(NETEASE_API + "/api/v1/search/get", {
            params: { s: keyword, type, offset, limit },
            timeout: 5000,
          });
          const parsed = tryParse(response.data);
          if (parsed && parsed.data.length) return parsed;
        } catch (e) {}
        return null;
      })();
      const relayP = (async () => {
        try {
          const response = await axios.get(SERVER + "cloudsearch", {
            params: { keywords: keyword, type, limit, offset },
            timeout: 8000,
          });
          return tryParse(response.data);
        } catch (e) {}
        return null;
      })();
      const won = await raceFirstWithData([officialP, relayP]);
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
              "Content-Type": "application/x-www-form-urlencoded",
              Referer: "https://music.163.com/",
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
    const relayP = (async () => {
      try {
        const response = await axios.get(SERVER + "cloudsearch", {
          params: { keywords: keyword, type: 1, limit, offset },
          timeout: 8000,
        });
        if (!response.data || response.data.code !== 200) return null;
        const result = response.data.result || {};
        const songs = result.songs || [];
        const totalCount = result.songCount || 0;
        const formatted = songs.map(formatSong);
        await fillArtworkFromDetail(formatted);
        return {
          isEnd: pageNo * limit >= totalCount,
          data: rankOriginalsFirst(formatted, keyword),
        };
      } catch (e) {
        return null;
      }
    })();
    const won = await raceFirstWithData([officialP, officialPcP, relayP]);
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

      // T1 腿 A：海棠立即开火（v0.3.4 替中转），验过是整首才算胜出
      const haitangLeg = resolveHaitangUrl(song, quality, headers);

      // T1 腿 B：74520 解析，700ms hedge——海棠若快速回整首则不触发
      let hedgeTimer = null;
      const dlLeg = new Promise((resolve) => {
        hedgeTimer = setTimeout(async () => {
          try {
            const dl = await resolveDl74520Url("neteasemusic", songId, quality, {
              title: song.title,
              author: song.artist,
            });
            resolve(dl || null);
          } catch (e) {
            resolve(null);
          }
        }, 700);
      });

      // T1：第一条验过是整首的胜出；全局 deadline 12s
      const winner = await raceMediaLegs([haitangLeg, dlLeg], 12000);
      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (winner && winner.url) {
        setCachedMediaUrl(cacheKey, winner);
        return winner;
      }
      throw new Error("该歌曲暂无音源（可能需 VIP 或已下架）");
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
   * v0.3.0：改官方优先——/api/song/lyric（lv=1&kv=1&tv=-1，不登录
   * 也能拉，lrc + tlyric 都有）；官方无歌词/失败时中转 lyric 静默
   * 兜底；全失败返回 {rawLrc:""}，不抛错（用户无感）。
   * @param {{_songId?: string, id: string}} song
   */
  async getLyric(song) {
    const songId = song._songId || song.id;
    // 主路：官方 api/song/lyric
    try {
      const response = await axios.get(NETEASE_API + "/api/song/lyric", {
        params: { id: songId, lv: 1, kv: 1, tv: -1 },
        timeout: 8000,
      });
      if (response.data && response.data.code === 200) {
        const rawLrc = response.data.lrc?.lyric || "";
        if (rawLrc) {
          return {
            rawLrc,
            translation: response.data.tlyric?.lyric || "",
          };
        }
        // 官方回 200 但无歌词（纯音乐/未收录），再试中转
      }
    } catch (e) {
      // 官方失败，落到中转兜底
    }
    // 兜底：中转 lyric（429 冷却期内跳过）
    if (!legCooling("relay")) {
      try {
        const response = await axios.get(SERVER + "lyric", {
          params: { id: songId },
          timeout: 8000,
        });
        if (response.data && response.data.code === 200) {
          return {
            rawLrc: response.data.lrc?.lyric || "",
            translation: response.data.tlyric?.lyric || "",
          };
        }
      } catch (e) {
        if (httpStatusOf(e) === 429) coolLeg("relay");
        // 兜底也失败，返回空歌词，不抛错
      }
    }
    return { rawLrc: "" };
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
    const headers = { Referer: "https://music.163.com/" };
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
    const songId = song._songId || song.id;
    const build = (detail) => ({
      artwork: ((detail.al?.picUrl || detail.album?.picUrl) || song.artwork || "").replace("http://", "https://"),
      album: (detail.al?.name || detail.album?.name) || song.album,
      duration: Math.floor(((detail.dt || detail.duration) || 0) / 1000) || song.duration,
    });
    try {
      const response = await axios.get(SERVER + "song/detail", {
        params: { ids: songId },
        timeout: 10000,
      });
      const detail = (response.data?.songs || [])[0];
      if (detail) return build(detail);
    } catch (e) {
      // 中转失败，落到官方兜底
    }
    try {
      const response = await axios.get(NETEASE_API + "/api/song/detail", {
        params: { ids: "[" + songId + "]" },
        timeout: 8000,
      });
      const detail = (response.data?.songs || [])[0];
      if (detail) return build(detail);
    } catch (e) {
      // 兜底也失败，返回空对象
    }
    return {};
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
            { params: { limit, offset }, timeout: 10000 }
          );
          if (response.data && response.data.code === 200) {
            const albums = response.data.hotAlbums || [];
            return {
              isEnd: albums.length < limit,
              data: albums.map((al) => ({
                id: String(al.id),
                platform: "风誰·网易云",
                title: al.name || "未知专辑",
                artist: (al.artists || []).map((a) => a.name).join("/") || artistItem.name || "",
                artwork: (al.picUrl || "").replace("http://", "https://"),
                _albumId: String(al.id),
              })),
            };
          }
          return { isEnd: true, data: [] };
        } catch (e) {
          // 失败重试一次，再失败返回空
        }
      }
      return { isEnd: true, data: [] };
    }
    // 默认拉热门歌曲：官方接口一次给 50 首，按页切片；
    // 官方失败走中转 artist/top/song 兜底（同接口同结构）
    let songs = null;
    try {
      const response = await axios.get(NETEASE_API + "/api/artist/top/song", {
        params: { id: artistId },
        timeout: 10000,
      });
      if (response.data && response.data.code === 200) {
        songs = (response.data.songs || []).map(formatSong);
      }
    } catch (e) {
      // 官方失败，落到中转兜底
    }
    if (!songs) {
      try {
        const response = await axios.get(SERVER + "artist/top/song", {
          params: { id: artistId },
          timeout: 8000,
        });
        if (response.data && response.data.code === 200) {
          songs = (response.data.songs || []).map(formatSong);
        }
      } catch (e) {
        // 兜底也失败，返回空
      }
    }
    if (!songs) return { isEnd: true, data: [] };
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
      });
      if (response.data && response.data.code === 200) {
        const a = response.data.artist || {};
        const hotSongs = (response.data.hotSongs || []).slice(0, 10).map(formatSong);
        const pic = (a.picUrl || artistItem.avatar || artistItem.artwork || "").replace("http://", "https://");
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
    // 兜底：中转 cloudsearch type=100 按名字回查（取第一条）
    const name = artistItem.name || artistItem.title || "";
    if (name) {
      try {
        const response = await axios.get(SERVER + "cloudsearch", {
          params: { keywords: name, type: 100, limit: 5, offset: 0 },
          timeout: 8000,
        });
        const artists = (response.data?.result?.artists) || [];
        const a = artists[0];
        if (a) {
          const pic = (a.picUrl || artistItem.avatar || artistItem.artwork || "").replace("http://", "https://");
          return {
            id: String(a.id || artistId),
            platform: "风誰·网易云",
            name: a.name || name,
            title: a.name || name,
            avatar: pic,
            artwork: pic,
            description:
              (a.musicSize ? a.musicSize + " 首歌曲" : "") +
              (a.albumSize ? " · " + a.albumSize + " 张专辑" : "") ||
              artistItem.description || "",
            musicList: [],
            _artistId: String(a.id || artistId),
          };
        }
      } catch (e) {
        // 兜底也失败，返回原对象
      }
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
      artwork: (((s.al || s.album)?.picUrl) || "").replace("http://", "https://"),
      duration: Math.floor((s.dt || s.duration || 0) / 1000),
      _songId: String(s.id),
    });
    const sheetItemOf = (detail) => ({
      id: String(sheetId),
      platform: "风誰·网易云",
      title: detail.name || sheet.title,
      artist: detail.creator?.nickname || sheet.artist,
      artwork: (detail.coverImgUrl || sheet.artwork || "").replace("http://", "https://"),
      coverImg: (detail.coverImgUrl || sheet.artwork || "").replace("http://", "https://"),
      description: detail.description || "",
    });

    // 主路：官方 api/playlist/detail（元信息 + 前 200 首）
    let official = null;
    if (pageNo === 1) {
      try {
        const response = await axios.get(NETEASE_API + "/api/playlist/detail", {
          params: { id: sheetId },
          timeout: 8000,
        });
        const detail = response.data?.result;
        if (detail && Array.isArray(detail.tracks) && detail.tracks.length) {
          const total = Number(detail.trackCount) || detail.tracks.length;
          official = {
            isEnd: total <= detail.tracks.length,
            musicList: detail.tracks.map(mapTrack),
            sheetItem: sheetItemOf(detail),
          };
          // 官方已给全（榜单/中小歌单），直接返回，不再碰中转
          if (official.isEnd) return official;
          // 大歌单官方只给前 200 首：落到中转补全，失败再用官方
        }
      } catch (e) {
        // 官方失败，落到中转兜底
      }
    }

    // 兜底/补全：中转 playlist/track/all 分页拉取
    try {
      const response = await axios.get(SERVER + "playlist/track/all", {
        params: { id: sheetId, limit, offset },
        timeout: 10000,
      });
      if (response.data && response.data.code === 200) {
        const songs = response.data.songs || [];
        if (songs.length) {
          const result = {
            isEnd: songs.length < limit,
            musicList: songs.map(mapTrack),
          };
          if (pageNo === 1) {
            // 元信息优先用官方已拿到的，没有再问中转 playlist/detail
            if (official && official.sheetItem) {
              result.sheetItem = official.sheetItem;
            } else {
              try {
                const detailResp = await axios.get(SERVER + "playlist/detail", {
                  params: { id: sheetId },
                  timeout: 8000,
                });
                const detail = detailResp.data?.playlist;
                if (detail) result.sheetItem = sheetItemOf(detail);
              } catch (e) {
                // 元信息失败不影响主流程
              }
            }
          }
          return result;
        }
      }
    } catch (e) {
      // 中转失败，落到官方结果
    }
    if (official) return official;
    return { isEnd: true, musicList: [] };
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
      });
      const list = resp.data?.list || [];
      for (const p of list) {
        if (p && p.id != null && p.coverImgUrl) {
          covers[String(p.id)] = String(p.coverImgUrl).replace(
            "http://",
            "https://"
          );
        }
      }
    } catch (e) {
      // 拉取失败用内置封面，不阻塞列表
    }
    return [
      {
        title: "网易云音乐排行榜",
        data: FIXED_TOPS.map((t) => {
          const cover = (covers[t.id] || "").replace("http://", "https://");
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
      });
      const detail = response.data?.album;
      if (response.data?.code === 200 && detail) {
        const cover = (detail.picUrl || album.artwork || "").replace("http://", "https://");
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
        { params: { limit: 30 }, timeout: 8000 }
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
      artwork: (((s.al || s.album)?.picUrl) || "").replace("http://", "https://"),
      duration: Math.floor((s.dt || s.duration || 0) / 1000),
      _songId: String(s.id),
    });

    const allSongs = [];
    let offset = 0;
    const limit = 500;

    // 主路：中转分页拉取
    try {
      while (true) {
        const response = await axios.get(SERVER + "playlist/track/all", {
          params: { id: sheetId, limit, offset },
          timeout: 10000,
        });
        if (!response.data || response.data.code !== 200) {
          break;
        }
        const songs = response.data.songs || [];
        if (!songs.length) {
          break;
        }
        allSongs.push(...songs.map(mapTrack));
        // 一页没拉满 = 已经到底
        if (songs.length < limit) {
          break;
        }
        offset += limit;
        // 兜底：超过 2 万首强制截断
        if (offset > 20000) {
          break;
        }
      }
    } catch (e) {
      // 中转失败，落到官方兜底
    }
    if (allSongs.length) {
      return allSongs;
    }

    // 兜底：官方 api/playlist/detail（result.tracks，前 200 首）
    try {
      const response = await axios.get(NETEASE_API + "/api/playlist/detail", {
        params: { id: sheetId },
        timeout: 8000,
      });
      const tracks = response.data?.result?.tracks || [];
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
      title: detail.name || "未知歌曲",
      artist:
        ((detail.ar || detail.artists) || [])
          .map((a) => a.name)
          .join("/") || "未知歌手",
      album: detail.al?.name || detail.album?.name || "",
      artwork: (detail.al?.picUrl || detail.album?.picUrl || "").replace("http://", "https://"),
      duration: Math.floor(((detail.dt || detail.duration) || 0) / 1000),
      _songId: String(detail.id || songId),
    });

    // 主路：中转 song/detail
    try {
      const response = await axios.get(SERVER + "song/detail", {
        params: { ids: songId },
        timeout: 10000,
      });
      const detail = (response.data?.songs || [])[0];
      if (detail) return build(detail);
    } catch (e) {
      // 中转失败，落到官方兜底
    }
    // 兜底：官方 api/song/detail
    try {
      const response = await axios.get(NETEASE_API + "/api/song/detail", {
        params: { ids: "[" + songId + "]" },
        timeout: 8000,
      });
      const detail = (response.data?.songs || [])[0];
      if (detail) return build(detail);
    } catch (e) {
      // 兜底也失败，返回 null（不抛错）
    }
    return null;
  },
};
