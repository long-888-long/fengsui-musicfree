/**
 * qq.js — 风誰·QQ音乐 插件（风誰制作 · 二开专用版 v0.8.0）
 * ------------------------------------------------------------------
 * 风誰制作，仅供个人使用。
 * 本插件是在 Z·QQ音乐原版（wenshao 原作，Super Z 反编译）基础上
 * 二开而来：中转与播放沿用原版，另补了原版缺失的歌曲评论功能
 * 与搜索翻页。
 * 适用宿主：MusicFree / 同类插件系统
 * 平台标识：风誰·QQ音乐
 * 原作者：wenshao（原始混淆版）
 * 反编译 + 变量重命名 + 注释 by Super Z
 * 二开：风誰
 * ------------------------------------------------------------------
 * 通过 ws.suol.cc/qq/qq_php.php 中转的 QQ 音乐接口，支持：
 *   1. 多类型搜索：歌曲 / 专辑 / 歌手 / 歌单（支持翻页）
 *   2. 多音质播放：flac / 320 / 128 / m4a
 *   3. LRC 歌词获取
 *   4. 专辑 / 歌单详情
 *   5. 歌手作品（歌曲或专辑）
 *   6. 榜单列表 + 榜单详情
 *   7. 推荐歌单分类标签 + 按标签筛选歌单
 *   8. 单曲 / 歌单 / 专辑分享链接导入
 *   9. 歌曲评论（v0.5.0 新增）：getMusicComments
 * ------------------------------------------------------------------
 * 数据模型关键点：
 *   - QQ 音乐用 songmid 作为主键（字符串，14 位左右）
 *   - 数字 songId 在分享链接里更常见，但播放接口要的是 songmid
 *     → 通过 resolveSongBySongId() 做转换（带内存缓存）
 *   - mediaId（strMediaMid）和 songmid 是两套东西，部分歌曲需要同时提供
 *   - 评论接口要的是数字 songId：歌曲对象里的 songId 字段即是；
 *     只有 songmid 时用标题回查搜索取 songId
 * ------------------------------------------------------------------
 * v0.5.0 改动（2026-11-21）：
 *   1. 新增 getMusicComments：QQ 官方评论接口直连
 *      （c.y.qq.com fcg_global_comment_h5.fcg，biztype=1），
 *      第一页先放热门评论再接普通评论，翻页按 pagenum 接着拉。
 *      中转站也有 path=comment，但不分页（pagenum 传了也返回
 *      同一批），所以评论这里不用中转，直接调官方接口。
 *   2. 搜索支持翻页：后端返回 total，原版却把 isEnd 写死成 true，
 *      只能看到第一页；现按 total 算 isEnd。
 *   3. 去掉 srcUrl（私有版，不再从原地址更新回原版）。
 *   4. 改版为风誰制作二开专用版：平台改名 风誰·QQ音乐，
 *      作者改风誰，仅供个人使用。
 * v0.5.10 改动（2026-11-21）：跨平台播歌兜底（用户点头）。
 *   本平台拿不到播放链接时（中转/Meting 全失败），按歌名+歌手去酷狗
 *   找同一首歌播。各平台版权不同，同一首歌在某平台是 VIP、在另一平台
 *   是免费的，不是绕付费墙，不用任何 VIP 账号。实测王蓉《爸爸妈妈》、
 *   七里香、告白气球、稻香、Shape of You 都能从酷狗播整首。
 *   匹配：歌名、歌手都对上（原唱优先），时长差 30 秒以上不要；
 *   搜索走酷狗官方 song_search_v2（关键字“歌名 歌手”，空结果重试一次、
 *   再走中转搜索兜底），播放走酷狗中转 kg.php。失败静默返回 null，不抛错。
 * v0.5.16 改动（2026-11-22）：搜索合并官方结果补缺失的同名歌。
 *   用户实测：搜歌时原唱排不上甚至搜不到（中转排序丢原唱，官方搜索排第一
 *   的歌中转结果里可能根本没有）。现合并官方搜索，把中转漏掉的同名歌
 *   （标题与关键词完全一致）补进列表，最多 3 首；封面合并沿用 0.5.15。
 * v0.5.15 改动（2026-11-22）：搜索列表大面积无封面时用官方搜索补封面。
 *   用户实测：QQ 搜索列表本身就没封面（不是播放页的问题）。中转搜出来的歌
 *   缺 albummid，且 fillMissingCover 的官方接口在手机网络下也可能失败。
 *   现 fillMissingCover 之后仍大面积缺封面时，调官方搜索按 songmid/歌名+歌手
 *   匹配，只补 artwork/album，不动列表顺序与其它字段。
 * v0.5.14 改动（2026-11-22）：补上 getMusicInfo（反向推理找到的根因，见方法注释）。
 *   官方协议写明播放时会调它补全搜索结果缺失的信息、点名举例就是封面图；
 *   之前四个插件里只有 QQ 没有这个方法。搜索结果若无封面，播放时无处可补。
 *   现按 songmid 调官方 fcg_play_single_song.fcg 取 album.mid，经封面代理拼封面。
 * v0.5.13 改动（2026-11-22）：播放页封面改走自家封面代理（用户实测《第57次取消发送》仍无封面）。
 *   0.5.12 只改了协议，App 到 y.qq.com 的加载路径没变（用户截图时 VPN 下行仅 9.25 KB/s），
 *   仍不显示。现纯 mid 拼出的封面改走 Worker https://fengshei-cover.a2-cf3.workers.dev/cover/<mid>.jpg，
 *   Worker 服务端去 y.qq.com 取图回吐（带缓存，失败 302 回原链接兜底）。已是完整 URL 的封面
 *   暂时不动（最小范围）。中转站本身没死（酷狗/网易云/酷我全通，只 QQ *.php 从本机 IP 被限流），
 *   源码也不公开、复制不到；封面代理是唯一直接针对症状的路。
 * v0.5.12 改动（2026-11-22）：修播放页无封面（用户实测《第57次取消发送》，搜索路径）。
 *   根因：buildCoverUrl 只把 http://y.gtimg.cn 的封面转 https，别的 http 封面
 *   （如中转返回的 http://y.qq.com/...）原样透传；浏览器能打开 http 图片，
 *   不等于 App 内能加载，播放页因此只剩占位圆盘。现所有完整封面 URL 一律转 https
 *   （QQ 系图床 y.qq.com / y.gtimg.cn 均实测 https 200；本函数只处理 QQ 封面，
 *   不影响别家）。注意：y.gtimg.cn 并非万能——部分新专辑 mid 在它上面 404，
 *   只有 y.qq.com 有图，故不改 host，只改协议。
 * v0.5.11 改动（2026-11-21）：榜单封面收尾（酷狗/网易云同批修，用户实测报榜单无封面）。
 *   QQ 主路榜单封面本身是好的（中转 picUrl，HEAD 200），这次只补两处：
 *   buildCoverUrl 里 y.gtimg.cn 的封面统一转 https（实测 https 200）；
 *   中转挂了时用的内置兜底榜单 QQ_TOPLIST_FALLBACK 之前没有封面，
 *   现 12 条全补上（从官方 fcg_v8_toplist_cp 实测取得）。
 * v0.5.9 改动（2026-11-21）：兜底补全（用户无感标准）。
 *   兜底切换自动、要快、失败静默换下一条路；实在没路了返回空结果、不抛错打断用户；
 *   兜底返回的数据格式与主路一致（封面/时长/字段齐全）。
 *   1. 搜索：中转改走 callApiRetry（歌单搜索无官方接口，重试是唯一兜底）。
 *   2. 播放：中转失败时依次重试中转一次、降音质 128k、换 https 中转，再走 Meting；
 *      全失败才报干净错误。
 *   3. 歌词：中转 lyric 失败时走官方 fcg_query_lyric_new 兜底（有歌词、无翻译）；
 *      翻译仍走 PlayLyricInfo；全失败返回 {rawLrc:""}，不抛错。
 *   4. 评论：官方评论接口失败时走中转 comment 兜底（第一页，无翻页）；全失败返回空。
 *   5. 专辑详情：中转失败时走 musicu AlbumSongList 兜底（songInfo 归一化，封面/时长齐全）。
 *   6. 歌单详情/导入歌单：中转失败时走旧 DissInfo fcg_ucc_getcdinfo_byids_cp 兜底（511 首）。
 *   7. 歌手作品：中转失败时走官方搜歌/搜专辑按歌手名过滤兜底；歌手详情：走官方
 *      搜歌手 + 搜歌拼热门歌曲兜底（简介/粉丝无官方匿名接口，降级、可接受）。
 *   8. 榜单列表：中转失败时用内置主榜单兜底；榜单详情：走旧 fcg_v8_toplist_cp 兜底。
 *   9. 推荐歌单标签：中转失败时用内置标签兜底；按标签拉歌单：走 fcg_get_diss_by_tag 兜底。
 *  10. 导入单曲：用 fcg_play_single_song 把占位信息补成真标题/歌手/专辑/封面。
 *  11. 超时收紧：主路 10~12 秒、兜底 8 秒，切换不让用户久等。
 * v0.5.8 改动（2026-11-21）：搜索兜底补全 + 原唱重排。
 *   1. 歌手搜索兜底：官方没有歌手搜索接口，改从官方单曲搜索结果里
 *      抽 singer mid 去重拼歌手项，头像用 QQ 歌手头像 CDN 规律
 *      T001R300x300M000{mid}.jpg（实测 200）。
 *   2. 原唱重排：单曲搜索结果按网易云插件同款逻辑重排（标题干净的
 *      原唱在前，翻唱/Live/旧版/现场往后），中转与官方两路都排。
 *   3. songId→songmid 回查与评论 songId 回查也走官方搜索兜底
 *      （之前只调中转 search，中转挂了就解析失败）。
 * v0.5.7 改动（2026-11-21）：中转 search 挂了 + 中转多接口间歇空返回。
 *   1. 搜索兜底：中转 search 自 2026-11-21 晚起一律 400“搜索结果解析
 *      失败”，单曲/歌手/专辑全搜不到。现中转失败时走 QQ 官方搜索直连
 *      （c.y.qq.com search_for_qq_cp，t=0 单曲 / t=8 专辑，实测可用），
 *      中转恢复后仍优先走中转；歌手/歌单没有可用的官方接口，仍走中转。
 *   2. 重试：中转 songlist、top/category、top、album/songs 等接口间歇
 *      返回 result=100 但 data 为空（实测同一请求重试即恢复，与歌手
 *      接口同款抖动）。新增 callApiRetry，空数据最多重试 2 次（间隔
 *      600ms），合法空结果重试后仍为空、行为不变。
 *   3. 空输入守卫：getLyric / getMusicComments / getMediaSource 传入
 *      空歌曲对象时不再抛 TypeError，返回空或干净报错。
 * v0.5.6 改动（2026-11-21）：补歌手信息——原版没有 getArtistInfo，
 * 我们自己做。歌手搜索（t=9）本来就有，normalizeArtist 补上协议要的
 * name/avatar 字段（头像从 150 升到 300）；新增 getArtistInfo（中转
 * singer/songs 自带 singer_brief 简介 + singer_info.fans 粉丝数，
 * 再拉热门歌曲与专辑）；getArtistWorks 改按 total_song/total_album
 * 算 isEnd，不再写死 true。接口失败不崩，返回空或原对象兜底。
 * v0.5.5 改动（2026-11-21）：歌词翻译——原版和中转都没有翻译，补上。
 *   旧路走不通：中转 lyric 的 trans 为空；官方 fcg_query_lyric_new.fcg
 *   的 trans 也是空（匿名 Web 请求拿不到翻译）。
 *   新路：QQ 官方 musicu.fcg 的 music.musichallSong.PlayLyricInfo.
 *   GetPlayLyricInfo 接口，trans=1 + crypt=0 时直接返回明文 base64
 *   的翻译 LRC，时间戳与原歌词一一对应。crypt=1 会返回 3DES 加密
 *   的 hex（QQ 自定义密钥扩展，与标准 3DES 不兼容），没必要走那条路。
 *   getLyric 现在并行拉中转歌词 + 官方翻译，有翻译就带 translation
 *   返回；官方接口失败或无翻译（中文歌）时只返回歌词，不报错。
 * v0.5.4 改动（2026-11-21）：评论滤空——QQ 评论偶有内容为空的条目
 * （昵称头像都在、内容空白，疑似图片/表情类评论），getMusicComments 里
 * 滤掉 comment 为空的条目，只留有文字的评论。
 * v0.5.3 改动（2026-11-21）：搜索空封面批量补 + 翻译现状说明。
 * 封面：搜索结果大部分有封面，但极少数歌（Remix/Live 等边缘版本）的 albummid
 * 为空、拼不出封面；现对 artwork 为空的歌用 QQ 官方 fcg_play_single_song.fcg
 * 按 songmid 批量取 album.mid 再拼（只有存在空封面时才调一次，失败不阻塞搜索）。
 * 翻译（v0.5.3 当时未接，非 bug）：中转 lyric 返回里有 trans 字段但值是空的；直连 QQ 官方歌词
 * 接口（fcg_query_lyric_new.fcg）实测 Shape of You / Lemon / Dynamite 的 trans
 * 也全是空——官方这个接口本身不给翻译，上游没有，插件接不上。
 * （v0.5.5 已解决：改走 musicu.fcg PlayLyricInfo，见上。）
 * v0.5.2 改动（2026-11-21）：加 Meting（liveling，server=tencent）播放兜底。
 *   中转 song/url 仍优先；中转返回非 100 或抛错时走 Meting（只 standard/128k）。
 *   实测：老男孩/小苹果经 Meting 拿整首 128k；最炫民族风/十年 Meting 返回空；
 *   VIP 歌（晴天/七里香/小幸运/演员）Meting 一律 404——Meting 的 QQ 侧没有
 *   VIP Cookie。星海 tx 源 403（须认证）、QQ 官方 vkey 无登录拿不到 purl、
 *   gdstudio 不支持 tencent、jsososo 公共接口已死，均已验过、不用。
 *   注意：2026-11-21 自查曾误判“中转 song/url 全挂”——实为助理服务器调它
 *   偶发 400（搜索正常，仅播歌接口 400，换 UA/重试仍 400，免费歌老男孩重试
 *   后又能拿到直链，属中转侧挑请求/间歇限流）；用户同日截图证明《小幸运》
 *   在他手机上用原版 Z·QQ音乐能播整首。所以中转没死，兜底只是“中转再出
 *   问题时也有路可走”，不是替代中转。QQ VIP 全覆盖仍需用户自己的 QQ 绿钻/
 *   VIP 登录态（未向用户索要账号，文件里不写任何账号）。
 * 后端约定：返回体 { result: 100, data: ... } 表示成功
 * v0.7.4 改动（2026-11-28，小更新，升第三位；skill 审计修）：
 *   1. 瘦身：删 Meting 死代码（METING_API + resolveMetingQQUrl，
 *      调用早已删掉，只剩定义）；过时的“再走 Meting”注释同步改掉。
 *   2. 验过：搜索输出无 HTML 实体，故 he.decode 不适用，不做。
 * v0.7.5 改动（2026-12-09，小更新，升第三位；提速）：
 *   1. 搜索并行抢：中转与官方同时发，谁先带数据用谁；官方超时
 *      12s→5s，中转 10s 不变；排序、去重、格式化、官方合并逻辑不变。
 *   2. 播放：发中转的同时启动 74520 登录（已登录复用会话），
 *      中转失败时解析不用再等登录；链路仍为中转 1 次 → 74520。
 *   3. 扩展（T1/T2/T4）：播放腿竞速——中转立即开火，74520 设
 *      700ms hedge，第一条带有效 URL 的胜出，全局 deadline 8s；
 *      中转 URL 先过试听黑名单（中转只回 URL 字符串、无 size 元数据，
 *      体积下限/探针无数据可验）；已验过的整首链接缓存 5 分钟
 *      （键=平台:歌 ID:音质），同歌同音质同时只取一次。
 * v0.7.6 改动（2026-12-09，小更新，升第三位；QQ 直连快路）：
 *   1. 播放新增第一条腿：QQ 官方 vkey 直连（椰子“QQ官方vkey”同款机制，
 *      POST musicu.fcg，module vkey.GetVkeyServer，method CgiGetVkey，
 *      文件名 = 前缀 + strMediaMid + 后缀），与中转同时开火，第一条验过
 *      是整首的胜出；匿名回空 purl（result 104003）时返回 null，不阻塞
 *      中转/74520。无第三方端点、无硬编码 key。
 *   2. 文件名必须用 strMediaMid：搜索结果常只给 songmid（mediaId==songmid），
 *      此时先调官方 fcg_play_single_song 取 file.media_mid（带缓存），
 *      取不到再用 songmid 兜底。
 * v0.8.0 改动（2026-12-12，大更新，升第二位；官方直连可靠性）：
 *   1. 官方搜索换域名：c.y.qq.com 已回 HTTP 500，同一
 *      search_for_qq_cp 接口改走 shc.y.qq.com，参数不变；专辑
 *      t=8 的 albumMID/albumName/singerName 字段已实测对齐。
 *      中转与官方并行竞速结构不变，QQ 搜歌不再依赖中转死活。
 *   2. 歌手歌曲/专辑改走 musicu 官方模块（GetSingerSongList /
 *      GetAlbumList，匿名可用），官方优先，中转与官方搜索过滤
 *      静默兜底；歌手简介/粉丝仍保留原有兜底，不删。
 *   3. 榜单目录/详情改走 musicu ToplistInfoServer GetAll/GetDetail，
 *      官方优先，中转与内置榜单/旧接口兜底；详情保留 media_mid。
 *   4. 歌单详情改走 musicu uniform_get_Dissinfo 按
 *      song_begin/song_num 分页，官方优先，中转与旧 DissInfo
 *      静默兜底，不再受旧接口约 511 首上限；导入歌单同样
 *      官方分页拉全量。
 *   5. 单曲详情改走 musicu get_song_detail_yqq 取 songId/media_mid，
 *      用于 vkey 的 media_mid 解析、getMusicInfo 与导入单曲；
 *      失败静默落回 fcg_play_single_song。播放竞速、歌词翻译、
 *      评论链路不变，仍不返回试听片段。
 * v0.8.4 改动（2026-12-14，小更新，升第三位；media_mid 传错修复）：
 *   官方搜索胜出时 mediaId==songmid，74520 腿此前把 songmid 当
 *   media_mid 传给解析接口，疑似导致该腿必失败（如《我的天空》）。
 *   现取播时并行解析真 media_mid（复用 resolveQQMediaMid 缓存，
 *   与竞速同时开火不串行拖慢），三腿共用；解析不到就省略不传，
 *   绝不传 songmid 冒充。竞速时序与成功路径不变。
 * v0.8.5 改动（2026-12-14，小更新，升第三位；中转已死补腿）：
 *   ws.suol.cc 域名解析被撤，播放的中转腿（song/url）替换为 vkeys
 *   腿（api.vkeys.cn，档位 6/8/10 显式传、禁用默认 Hi-Res），
 *   URL 过试听黑名单 + HEAD 验大小 fail-closed 才胜出；搜索、
 *   官方 vkey、74520 与竞速时序（700ms hedge、12s deadline）不变。
 *
 */

const axios = require("axios");

// 后端代理基础地址
const BASE_URL = "http://ws.suol.cc/qq/qq_php.php";
const API = BASE_URL;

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
 * 搜索类型映射：把宿主的字符串分类转成 QQ 音乐后端的 t 参数数字
 */
const SEARCH_TYPE_T = {
  music: 0,
  album: 8,
  artist: 9,
  sheet: 2,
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
    return str.replace(/^http:\/\//i, "https://");
  }
  // 提取 mid：可能形如 M000abc.jpg.jpg 或纯 mid
  const midMatch = str.match(/M000([^.]+)\.jpg$/);
  const mid = midMatch ? midMatch[1] : str;
  // v0.7.3：纯 mid 的封面改回直连 y.qq.com 原图站，不再走 fengshei-cover
  // 中转。原因：Worker 回吐不带 Content-Length（分块流），App 内图片加载器
  // 碰上会一直转圈出不来；浏览器能打开不等于 App 内能加载。y.qq.com 原图
  // 带 Content-Length，手机浏览器直连已验证可开。
  return "https://y.qq.com/music/photo_new/T002R300x300M000" + mid + ".jpg";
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
  const missing = songs.filter((s) => !s.artwork && s.id);
  if (!missing.length) return songs;
  try {
    const response = await axios.get(
      "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg",
      {
        params: {
          songmid: missing.map((s) => s.id).join(","),
          format: "json",
        },
        headers: { Referer: "https://y.qq.com/" },
        timeout: 10000,
      }
    );
    const map = {};
    for (const d of response.data?.data || []) {
      if (d.mid && d.album?.mid) map[String(d.mid)] = d.album.mid;
    }
    for (const s of missing) {
      const albumMid = map[String(s.id)];
      if (albumMid) s.artwork = buildCoverUrl(albumMid);
    }
  } catch (e) {
    // 补封面失败不阻塞搜索
  }
  // 第二步：仍为空的，借用同页同歌名+同歌手的另一版本的封面
  const stillMissing = songs.filter((s) => !s.artwork);
  if (stillMissing.length) {
    // 标题归一化：去掉括号里的版本标记（Live/Remix/中文版……）、去空格、小写
    const strip = (t) =>
      String(t || "")
        .toLowerCase()
        .replace(/[（(][^）)]*[）)]/g, "")
        .replace(/\s+/g, "")
        .trim();
    const withCover = songs.filter((s) => s.artwork);
    for (const s of stillMissing) {
      const key = strip(s.title) + "||" + String(s.artist || "").toLowerCase();
      const donor = withCover.find(
        (c) => strip(c.title) + "||" + String(c.artist || "").toLowerCase() === key
      );
      if (donor) s.artwork = donor.artwork;
    }
  }
  return songs;
}

/**
 * 官方搜索合并（v0.5.15 补封面，v0.5.16 补缺失的歌）。
 * 手机上中转搜索常大面积无封面（中转返回缺 albummid，且
 * fillMissingCover 用的官方接口在手机网络下也可能失败），中转的排序也
 * 常丢掉原唱（官方搜索排第一的歌，中转结果里可能根本没有）。
 * 这里调一次官方搜索，两件事一起做：按 songmid 优先、归一化歌名+歌手
 * 兜底匹配补封面；把官方结果里有、而中转结果里没有的同名歌曲（标题
 * 与关键词完全一致的版本，多半是原唱）补进列表。只补 artwork/album
 * 和缺失的同名歌，不动原有顺序（后面的原唱重排会把同名歌排到前面）；
 * 官方搜索失败或超时时保持原结果、不阻塞搜索。
 * @param {Array<object>} songs normalizeSong 后的歌曲
 * @param {string} keyword 搜索关键词
 * @param {number} page 页码
 * @returns {Promise<Array<object>>} 合并后的歌曲列表
 */
async function mergeOfficialSearchResults(songs, keyword, page) {
  if (!songs || !songs.length) return songs;
  const norm = (t) =>
    String(t || "")
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, "")
      .replace(/\s+/g, "")
      .trim();
  const kwNorm = norm(keyword);
  const missingCover = songs.filter((s) => !s.artwork);
  const hasExact = songs.some((s) => norm(s.title) === kwNorm);
  // 封面齐全且已有同名歌时不用调官方搜索，避免每次搜索都多一次请求
  if (!missingCover.length && hasExact) return songs;
  let fb = null;
  try {
    fb = await Promise.race([
      searchOfficialQQ(keyword, page, "music"),
      new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
    ]);
  } catch (e) {
    fb = null;
  }
  if (!fb || !fb.data || !fb.data.length) return songs;
  const byId = {};
  const byKey = {};
  for (const s of fb.data) {
    if (!s.artwork) continue;
    if (s.id) byId[String(s.id)] = s;
    byKey[norm(s.title) + "||" + String(s.artist || "").toLowerCase()] = s;
  }
  // 补封面（只补 artwork/album）
  for (const s of missingCover) {
    const donor =
      byId[String(s.id)] ||
      byKey[norm(s.title) + "||" + String(s.artist || "").toLowerCase()];
    if (donor) {
      s.artwork = donor.artwork;
      if (!s.album && donor.album) s.album = donor.album;
    }
  }
  // 补缺失的同名歌（官方有、中转没有的版本），最多补 3 首，避免列表过长；
  // 插到列表最前面，官方排序本身就是按热度来的，原唱会在最前面，
  // 后面的原唱重排只会把同名歌往前排、不会把它们压下去。
  // 去重按 songmid 和歌名+歌手两道：中转返回的 id 格式可能与官方不一致，
  // 只按 id 去重会在同一版本出现两次。
  const haveIds = new Set(songs.map((s) => String(s.id)));
  const haveKeys = new Set(
    songs.map((s) => norm(s.title) + "||" + String(s.artist || "").toLowerCase())
  );
  const toAdd = [];
  for (const s of fb.data) {
    if (toAdd.length >= 3) break;
    if (!s.id || haveIds.has(String(s.id))) continue;
    const key = norm(s.title) + "||" + String(s.artist || "").toLowerCase();
    if (haveKeys.has(key)) continue;
    if (norm(s.title) !== kwNorm) continue;
    toAdd.push(s);
    haveIds.add(String(s.id));
    haveKeys.add(key);
  }
  if (toAdd.length) songs.unshift(...toAdd);
  return songs;
}

/**
 * 从搜索/列表响应中抽出歌曲数组
 * QQ 音乐不同接口返回字段不一致，有 list / songlist / songList 三种写法
 * @param {object} body 接口返回的整个 body
 * @returns {Array}
 */
function extractSongList(body) {
  if (!body || body.result !== 100) {
    return [];
  }
  const data = body.data || {};
  if (Array.isArray(data.list)) {
    return data.list;
  }
  if (Array.isArray(data.songlist)) {
    return data.songlist;
  }
  if (Array.isArray(data.songList)) {
    return data.songList;
  }
  return [];
}

/**
 * 把 QQ 音乐原始歌曲对象归一化成 MusicFree 通用结构
 * 字段兼容性极强：搜索/榜单/歌单/专辑接口返回的歌曲字段都有差异
 * @param {object} raw QQ 音乐原始歌曲对象
 * @returns {object | null}
 */
function normalizeSong(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  // 歌手：可能是数组 [{name}, ...]、字符串、或 singerName 兜底
  const artist = Array.isArray(raw.singer)
    ? raw.singer
        .map((s) => s && (s.name || s.title) || "")
        .filter(Boolean)
        .join(" / ")
    : typeof raw.singer === "string"
    ? raw.singer
    : raw.singerName || "未知歌手";

  // 专辑：可能是对象或纯字符串
  const albumObj =
    raw.album && typeof raw.album === "object" ? raw.album : {};
  const albumMid = raw.albummid || raw.albumMid || albumObj.mid || "";

  // songmid 是主键，mid 是历史字段
  const songmid = String(raw.songmid || raw.mid || "");

  return {
    id: songmid || String(raw.songId || raw.songid || ""),
    songId: String(raw.songId || raw.songid || ""), // 保留数字 songId 用于回查
    platform: PLATFORM,
    title: raw.songname || raw.name || raw.title || "未知",
    artist,
    album: raw.albumname || albumObj.name || albumObj.title || "",
    albumId: String(albumMid),
    mediaId: String(
      raw.strMediaMid ||
        raw.media_mid ||
        (raw.file && raw.file.media_mid) ||
        songmid
    ),
    duration: raw.interval || raw.duration || 0,
    artwork: buildCoverUrl(albumMid || raw.cover || raw.albumPic),
  };
}

/**
 * 把 QQ 音乐原始歌手对象归一化
 */
function normalizeArtist(raw) {
  // singerPic 是 150x150，升到 300x300 做头像（实测能打开 200），并转 https
  const pic = buildCoverUrl(raw.singerPic)
    .replace("150x150", "300x300")
    .replace("http://", "https://");
  const name = raw.singerName || "未知歌手";
  return {
    id: String(raw.singerMID || ""),
    platform: PLATFORM,
    name,
    title: name,
    artist: name,
    avatar: pic,
    artwork: pic,
    description: raw.songNum ? raw.songNum + " 首歌曲" : "",
    _singerMid: String(raw.singerMID || ""),
  };
}

/**
 * 把 QQ 音乐原始歌单对象归一化
 */
function normalizeSheet(raw) {
  const creatorName =
    raw.creator && typeof raw.creator === "object" ? raw.creator.name || "" : "";
  const sheetId = raw.content_id || raw.dissid || raw.tid || "";
  const cover = buildCoverUrl(raw.imgurl || raw.diss_cover || raw.cover);
  return {
    id: String(sheetId),
    platform: PLATFORM,
    title: raw.dissname || raw.title || "未知歌单",
    artist: creatorName,
    coverImg: cover,
    artwork: cover,
    description:
      raw.introduction ||
      (raw.song_cnt ? raw.song_cnt + " 首" : "") ||
      (raw.listen_num ? "播放 " + raw.listen_num : ""),
  };
}

/**
 * 把 QQ 音乐原始专辑对象归一化
 */
function normalizeAlbum(raw) {
  const albumMid =
    raw.albumMID ||
    raw.albumMid ||
    raw.mid ||
    raw.albummid ||
    raw.album_mid ||
    raw.albumid ||
    "";
  const artist =
    raw.singerName ||
    raw.singer_name ||
    (Array.isArray(raw.singer) && raw.singer[0] ? raw.singer[0].name : "") ||
    "未知歌手";
  return {
    id: String(albumMid),
    platform: PLATFORM,
    title:
      raw.albumName ||
      raw.album_name ||
      raw.name ||
      raw.title ||
      "未知专辑",
    artist,
    artwork: buildCoverUrl(
      raw.albumPic || raw.pic || raw.picUrl || raw.album_pic_mid || albumMid
    ),
    description: raw.publishDate || raw.publicTime || "",
    isAlbum: true,
  };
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
    // 中转 search 挂了时走官方搜索兜底（v0.5.8）
    const body = await callApi(
      "search",
      { key: title, pageNo: 1, pageSize: 10, t: 0 },
      10000
    ).catch(() => null);
    let candidates = extractSongList(body);
    if (!candidates.length) {
      const fb = await searchOfficialQQ(title, 1, "music");
      if (fb && fb.data.length) {
        candidates = fb.data.map((s) => ({
          songmid: s.id,
          songid: s.songId,
        }));
      }
    }
    let matched = null;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (String(c.songmid || c.mid || "") === id) {
        matched = c;
        break;
      }
    }
    if (!matched && candidates.length) {
      matched = candidates[0];
    }
    if (!matched) {
      return "";
    }
    return String(matched.songid || matched.songId || "");
  } catch (e) {
    return "";
  }
}

/**
 * 通用 GET 请求封装：自动拼 path 参数并提取 data 字段
 * @param {string} path     后端 action 名
 * @param {object} params   业务参数
 * @param {number} timeout  超时（毫秒）
 * @returns {Promise<object>} 接口返回的 body
 */
function callApi(path, params, timeout) {
  return axios
    .get(API, {
      params: Object.assign({ path }, params),
      timeout: timeout || 10000,
    })
    .then((resp) => resp.data);
}

/**
 * 歌手接口重试版 callApi（v0.5.6 新增）
 * 中转站 singer/songs、singer/album 间歇性返回 result=100 但 data 为空
 * （实测同一请求重试即恢复），属于上游抖动。空数据时最多重试 2 次，
 * 每次间隔 600ms；3 次都空才认空。失败抛错由调用方兜底。
 * @param {string} path 接口路径
 * @param {object} params 参数
 * @param {number} timeout 超时
 * @returns {Promise<object>} 响应体
 */
async function callSingerApi(path, params, timeout) {
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const body = await callApi(path, params, timeout);
      last = body;
      if (body && body.result === 100) {
        const list = extractSongList(body);
        const data = body.data || {};
        // 有歌单/有简介/有总数就算有效数据，不用重试
        if (list.length > 0 || data.singer_brief || data.total_song || data.total_album) {
          return body;
        }
      } else if (body && body.result === 400) {
        return body;
      }
    } catch (e) {
      if (httpStatusOf(e) === 429) {
        coolLeg("relay");
        return { result: 100, data: {} };
      }
      last = null;
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  return last || { result: 100, data: {} };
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

  // 回查搜索接口（取前 10 条）；中转 search 挂了时走官方搜索兜底
  const searchBody = await callApi(
    "search",
    { key: title, pageNo: 1, pageSize: 10, t: 0 },
    10000
  ).catch(() => null);
  let candidates = extractSongList(searchBody);
  if (!candidates.length) {
    const fb = await searchOfficialQQ(title, 1, "music");
    if (fb && fb.data.length) {
      candidates = fb.data.map((s) => ({
        songmid: s.id,
        songid: s.songId,
        strMediaMid: s.mediaId,
        media_mid: s.mediaId,
      }));
    }
  }

  // 优先找 songid 严格匹配的
  let matched = null;
  for (const c of candidates) {
    if (String(c.songid || c.songId || "") === songId) {
      matched = c;
      break;
    }
  }
  // 退而求其次用第一条
  if (!matched && candidates.length) {
    matched = candidates[0];
  }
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

// 跨平台播歌兜底（v0.5.10 新增）：本平台拿不到播放链接时，
// 按歌名+歌手去酷狗找同一首歌播。各平台版权不同，同一首歌在某平台是
// VIP、在另一平台是免费的，不是绕付费墙，不用任何 VIP 账号。
// 实测：QQ 王蓉《爸爸妈妈》、七里香、告白气球、稻香、Shape of You 都能
// 从酷狗播整首（有效 MP3 128k，文件大小与时长相符）。
// 匹配要准：歌名、歌手都对上（原唱优先，别拿翻唱版），时长差 120 秒以上不要。
// 搜索：官方 song_search_v2 为主（关键字必须是“歌名 歌手”，只给歌名会返回空），
// 空结果重试一次、再走中转搜索兜底；播放走酷狗中转 kg.php（http→https）。
// 失败静默返回 null，不抛错、不阻塞（用户无感）。
// ------------------------------------------------------------------
const KG_XPLAY_SEARCH = "https://songsearch.kugou.com/song_search_v2";
const KG_XPLAY_API = "http://ws.suol.cc/kg/kg.php";
const KG_XPLAY_API_HTTPS = "https://ws.suol.cc/kg/kg.php";
const KG_XPLAY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/134.0 Safari/537.36";

/** 归一化歌名/歌手：去空格、标点、括号，小写（中英文都适用） */
function xplayNormStr(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\s\-_.'’"“”‘’()（）\[\]【】<>《》]/g, "");
}

/** 去掉酷狗搜索结果里的 <em> 高亮标签 */
function xplayStripEm(s) {
  return String(s || "").replace(/<\/?em>/gi, "");
}

/** 把酷狗 FileName（“歌手 - 歌名”）拆成歌名与歌手 */
function xplaySplitKgTitle(fn) {
  let t = xplayStripEm(fn || "").trim();
  let artist = "";
  const m = t.match(/^(.+?)\s*-\s*(.+)$/);
  if (m) {
    artist = m[1].trim();
    t = m[2].trim();
  }
  return { title: t, artist };
}

/** 翻唱/Live/DJ 等非原唱版本标记（匹配时降权） */
const XPLAY_VERSION_BAD =
  /翻唱|live|现场|dj|remix|混音|伴奏|铃声|3d|环绕|改编|网友|纯音乐|instrumental/i;

/**
 * 从酷狗候选里挑最像同一首歌的一条
 * 硬条件：歌名归一化相等；歌手互相包含（容 G.E.M. 前缀/多歌手）；
 * 时长差 120 秒以上不要。干净原唱优先，翻唱/Live/DJ 降权。
 * @param {Array<{id,title,artist,duration}>} list 候选（duration 秒）
 * @returns {object|null} 最佳候选或 null
 */
function xplayPickBest(list, title, artist, duration) {
  const tN = xplayNormStr(title);
  const aN = xplayNormStr(artist);
  if (!tN) return null;
  let best = null;
  // 初始分用 -Infinity：有效匹配的分数可能为负（如时长差 103 秒时 100-103=-3），
  // 初始 -1 会把这类有效匹配漏掉（老男孩实测）。
  let bestScore = -Infinity;
  for (const c of list || []) {
    const ctN = xplayNormStr(c.title);
    if (ctN !== tN) continue;
    const caN = xplayNormStr(c.artist);
    if (aN && !(caN.includes(aN) || aN.includes(caN))) continue;
    const dur = Number(c.duration) || 0;
    const diff = duration > 0 ? Math.abs(dur - duration) : 0;
    // 时长差 120 秒以上不要（平台间同一首歌的时长元数据常有出入，
    // 如 QQ 老男孩 196s、酷狗 299s，仍是同一首歌；30 秒太严会误杀）。
    // 原唱/翻唱靠下面的版本标记区分，时长只是辅助信号。
    if (duration > 0 && diff > 120) continue;
    let score = 100 - diff;
    if (XPLAY_VERSION_BAD.test(c.title)) score -= 50;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * 酷狗找歌（官方搜索为主，空结果重试一次、再走中转搜索兜底）
 * 官方 song_search_v2 关键字必须是“歌名 歌手”（只给歌名会返回空），
 * 且偶发返回空（限流/抖动），故空结果重试一次仍空才走中转。
 * @param {string} keyword “歌名 歌手”
 * @returns {Promise<Array<{id,title,artist,duration}>>} 候选（duration 秒）
 */
async function xplaySearchKugou(keyword) {
  const params = {
    keyword,
    page: 1,
    pagesize: 10,
    userid: 0,
    clientver: "",
    platform: "WebFilter",
    tag: "em",
    filter: 2,
    iscorrection: 1,
    privilege_filter: 0,
  };
  const normOfficial = (lists) =>
    (lists || [])
      .map((raw) => {
        const { title, artist } = xplaySplitKgTitle(raw.FileName);
        return {
          id: String(raw.FileHash || ""),
          title: title || "未知歌曲",
          artist: xplayStripEm(raw.SingerName || artist) || "未知歌手",
          duration: Math.floor(Number(raw.Duration) || 0),
        };
      })
      .filter((s) => s.id);
  // 官方搜索，空结果重试一次
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await axios.get(KG_XPLAY_SEARCH, { params, timeout: 5000 });
      const list = normOfficial(res.data && res.data.data && res.data.data.lists);
      if (list.length) return list;
    } catch (e) {
      // 失败/空结果都继续走重试或中转兜底
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  // 中转搜索兜底（msg=关键字，中转 duration 是毫秒，转秒）
  try {
    const res = await axios.get(KG_XPLAY_API, {
      params: { msg: keyword, num: 10 },
      timeout: 8000,
    });
    const body = res.data;
    if (body && body.code === 0 && Array.isArray(body.data)) {
      return body.data
        .map((raw) => {
          let title = String(raw.name || raw.filename || "").trim();
          let artist = raw.artist || raw.singer || "";
          const m = title.match(/^(.+?)\s*-\s*(.+)$/);
          if (m && (m[1].trim() === artist || !artist)) {
            if (!artist) artist = m[1].trim();
            title = m[2].trim();
          }
          title = title.replace(/\.(mp3|flac|wav|m4a|aac|ogg|ape)$/i, "");
          return {
            id: String(raw.id || ""),
            title: title || "未知歌曲",
            artist: artist || "未知歌手",
            duration: Math.floor((Number(raw.duration) || 0) / 1000),
          };
        })
        .filter((s) => s.id);
    }
  } catch (e) {
    // 中转也失败，返回空
  }
  return [];
}

/**
 * 酷狗拿播放链接（中转 kg.php，http→https，128k）
 * @param {string} hash 酷狗歌曲 hash
 * @returns {Promise<string|null>} 直链或 null
 */
async function xplayGetKugouUrl(hash) {
  for (const base of [KG_XPLAY_API, KG_XPLAY_API_HTTPS]) {
    try {
      const res = await axios.get(base, {
        params: { id: hash, quality: "128" },
        timeout: 8000,
      });
      const body = res.data;
      if (body && body.code === 0 && body.data && body.data.url) {
        return body.data.url;
      }
    } catch (e) {
      // 静默换下一条路
    }
  }
  return null;
}

/**
 * 跨平台播歌兜底：本平台拿不到链接时去酷狗找同一首歌播
 * @param {{title?: string, artist?: string, duration?: number}} song 歌曲对象
 * @returns {Promise<{url: string, headers: object}|null>} 酷狗直链或 null
 */
async function resolveKugouCrossPlayUrl(song) {
  const title = (song && song.title) || "";
  const artist = (song && song.artist) || "";
  if (!title || title === "未知" || title === "未知歌曲") return null;
  try {
    const firstArtist =
      artist && artist !== "未知歌手" ? artist.split("/")[0].trim() : "";
    const keyword = firstArtist ? title + " " + firstArtist : title;
    const list = await xplaySearchKugou(keyword);
    const best = xplayPickBest(list, title, artist, song.duration || 0);
    if (!best || !best.id) return null;
    const url = await xplayGetKugouUrl(best.id);
    if (!url) return null;
    return {
      url,
      headers: { "User-Agent": KG_XPLAY_UA, Referer: "http://www.kugou.com/" },
    };
  } catch (e) {
    return null;
  }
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
  const detail = await fetchQQSongDetailOfficial(songmid, 3500);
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
          timeout: 3500,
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
async function fetchQQVkeyUrl(songmid, mediaMid, quality) {
  const fileInfo = VKEY_FILE_CONFIG[quality] || VKEY_FILE_CONFIG.high;
  // 文件名必须用 strMediaMid；搜索结果常只给 songmid（mediaId==songmid），
  // 此时先调 fcg_play_single_song 取一次（带缓存），取不到再用 songmid 兜底
  let mid = String(mediaMid || "").trim();
  if (!mid || mid === songmid) {
    mid = (await resolveQQMediaMid(songmid)) || String(songmid || "").trim();
  }
  if (!songmid || !mid) return null;
  const file = fileInfo.s + mid + fileInfo.e;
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
            filename: [file],
            guid,
            songmid: [songmid],
            songtype: [0],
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
    const data =
      resp && resp.data && resp.data.req_0 && resp.data.req_0.data;
    const info = data && data.midurlinfo && data.midurlinfo[0];
    const purl = info && info.purl;
    if (!purl || typeof purl !== "string") return null;
    const sip =
      data.sip && data.sip.length
        ? data.sip
        : ["https://dl.stream.qqmusic.qq.com/"];
    const full = sip[0] + purl;
    if (isTrialAudioUrl(full)) return null;
    return {
      url: full,
      headers: { Referer: "https://y.qq.com/", "User-Agent": UA },
    };
  } catch (e) {
    if (httpStatusOf(e) === 429) coolLeg("vkey");
    return null;
  }
}

/**
 * 带重试的 callApi（v0.5.7 新增）
 * 中转站多个接口（songlist、top/category、top、album/songs、
 * songlist/category、songlist/list）间歇性返回 result=100 但 data
 * 为空（实测同一请求重试即恢复，与歌手接口同款抖动）。
 * 空数据时最多重试 2 次（间隔 600ms）；3 次都空才认空。
 * 明确失败（result !== 100）不重试；合法的空结果重试后仍为空，
 * 行为不变，只是多 2 次请求。网络抛错也重试。
 * @param {string} path 接口路径
 * @param {object} params 参数
 * @param {number} timeout 超时
 * @param {function} hasData 判别“有可用数据”的函数，可空
 * @returns {Promise<object>} 响应体
 */
async function callApiRetry(path, params, timeout, hasData) {
  if (legCooling("relay")) return { result: 100, data: {} };
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const body = await callApi(path, params, timeout);
      last = body;
      if (body && body.result === 100) {
        if (!hasData || hasData(body)) return body;
      } else if (body && body.result !== 100) {
        // 400 业务错：搜歌间歇性保留 1 次重试，其余直接认输换路不重试
        if (body.result === 400 && path === "search" && attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        return body;
      }
    } catch (e) {
      // 429 限流：冷却中转腿 60 秒，不再重试
      if (httpStatusOf(e) === 429) {
        coolLeg("relay");
        return { result: 100, data: {} };
      }
      last = null;
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  return last || { result: 100, data: {} };
}

/**
 * 并行抢答（v0.7.5 提速）：多个搜索候选并行跑，第一个带数据的胜出；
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
 * URL 试听特征黑名单（T2，零成本，先做）：命中任一特征即判为试听/非音频，
 * 直接拒掉，不花一次请求。特征来自 LX 音源调研（栖弦 isTrialUrl /
 * 椰子 isTxTrialUrl）。QQ 中转只回 URL 字符串、无 size 元数据，故本文件
 * 只做黑名单这一件（体积下限/探针无数据可验）。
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

// 中转 https 通道（http 失败时的备用传输；中转本身 https 可用）
const API_HTTPS = "https://ws.suol.cc/qq/qq_php.php";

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
  if (!track || !track.mid) return null;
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
  pinned: [
    { id: "10000000", title: "热门" },
    { id: "10000001", title: "官方歌单" },
    { id: "10000002", title: "经典" },
    { id: "10000003", title: "流行" },
  ],
  data: [
    {
      title: "语种",
      data: [
        { id: "165", title: "华语" },
        { id: "167", title: "欧美" },
        { id: "168", title: "日韩" },
        { id: "169", title: "粤语" },
      ],
    },
    {
      title: "流派",
      data: [
        { id: "6", title: "流行" },
        { id: "8", title: "摇滚" },
        { id: "9", title: "民谣" },
        { id: "11", title: "电子" },
        { id: "14", title: "说唱" },
        { id: "17", title: "轻音乐" },
      ],
    },
    {
      title: "场景",
      data: [
        { id: "19", title: "运动" },
        { id: "20", title: "学习" },
        { id: "21", title: "工作" },
        { id: "22", title: "旅行" },
        { id: "23", title: "睡前" },
      ],
    },
  ],
};

// ---- 74520 解析兜底（v0.6.0 新增）----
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
        // media_mid 必须是真 strMediaMid，等于 song_id 的是 songmid 冒充，不传
        if (extra && extra.mediaMid && extra.mediaMid !== String(songId)) body.media_mid = extra.mediaMid;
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
  platform: PLATFORM,
  author: "风誰",
  version: "0.8.5",
  description:
    "风誰制作 · QQ音乐二开专用版（原版中转 + 评论补全 + 搜索翻页，仅供个人使用）",
  cacheControl: "no-cache",
  primaryKey: ["id", "mediaId"],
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
    // 74520 预热：搜歌时后台取令牌+登录，不阻塞搜索结果，点播放时直接解析
    dl74520Login().catch(() => {});
    const t = SEARCH_TYPE_T[searchType] || 0;
    const page = pageNo || 1;
    const pageSize = 20;
    // v0.5.7：中转失败（网络抛错或 result 非 100）不直接返回空，
    // 落到官方搜索兜底；中转返回空数据时也走兜底（中转间歇空返回）。
    // v0.5.9：中转改走 callApiRetry（歌单搜索无官方接口，重试是唯一兜底）。
    // v0.7.5：中转与官方并行抢，谁先带数据用谁；中转 10s 不变，官方 12s→5s。
    // 中转胜出时仍走原有官方合并逻辑（补封面 + 补同名歌）；官方胜出时
    // 直接用官方结果（已补封面 + 原唱重排），结果、排序、格式化不变。
    const relayP = (async () => {
      const body = await callApiRetry(
        "search",
        { key: keyword, pageNo: page, pageSize, t },
        10000,
        (b) => extractSongList(b).length > 0
      ).catch(() => null);
      if (body && body.result === 100) {
        const list = extractSongList(body);
        let data;
        if (t === 8) {
          data = list.map(normalizeAlbum).filter(Boolean);
        } else if (t === 9) {
          data = list.map(normalizeArtist).filter(Boolean);
        } else if (t === 2) {
          data = list.map(normalizeSheet).filter(Boolean);
        } else {
          data = list.map(normalizeSong).filter(Boolean);
          // v0.5.3：补极少数 albummid 为空导致的空封面
          await fillMissingCover(data);
          // v0.5.15/0.5.16：官方搜索合并（补封面 + 补中转漏掉的同名歌）
          data = await mergeOfficialSearchResults(data, keyword, page);
          // v0.5.8：原唱重排（与网易云插件同款逻辑）
          data = rankOriginalsFirst(data, keyword);
        }
        // 中转有数据就用中转；空数据时继续往下走官方兜底
        if (data.length) {
          // 原版把 isEnd 写死成 true，只能看到第一页；后端其实返回 total，
          // 按 total 算是否到底（total 缺失时退化为“本页没拉满即到底”）
          const total = Number((body.data && body.data.total) || 0);
          const isEnd =
            total > 0 ? page * pageSize >= total : data.length < pageSize;
          return { isEnd, data };
        }
      }
      return null;
    })();
    const officialP = (async () => {
      // 官方搜索兜底（仅单曲/专辑；歌手/歌单返回 null，走下面的空结果）
      const fb = await searchOfficialQQ(keyword, page, searchType);
      if (fb && Array.isArray(fb.data) && fb.data.length) return fb;
      return null;
    })();
    const won = await raceFirstWithData([relayP, officialP]);
    return won || { isEnd: true, data: [] };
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
      const vkeyLeg = (async () => {
        if (legCooling("vkey")) return null;
        try {
          return await fetchQQVkeyUrl(songmid, (await mediaMidPromise) || mediaId, quality);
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
              timeout: 6000,
            }
          );
          const body = response.data;
          const url = body && body.code === 0 && body.data && body.data.url;
          // code!==0 或无 url：不重试，直接靠其它腿
          if (!url || typeof url !== "string") return null;
          if (isTrialAudioUrl(url)) return null;
          // HEAD 验大小（kw 0.3.5 fail-closed 同款，单次 3s 不重试
          // 免拖慢竞速）：已知时长按码率折算（回包 kbps 优先，降档
          // 时不误杀整首；无 kbps 用档位码率），<0.5×期望判试听；
          // 时长未知下限 500KB；探不到长度当试听丢弃，不放行。
          let len = 0;
          try {
            const head = await axios.head(url, {
              headers,
              timeout: 3000,
              maxRedirects: 5,
            });
            len = Number(head.headers && head.headers["content-length"]) || 0;
          } catch (e) {
            len = 0;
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
          return { url, headers };
        } catch (e) {
          // 429 限流冷却 60 秒；400 等业务错只打 1 次不重试
          if (httpStatusOf(e) === 429) coolLeg("vkeys");
          return null;
        }
      })();

      // T1 腿 B：74520 解析，700ms hedge——vkey/vkeys 若快速回整首则不触发
      // v0.7.0：74520 解析兜底——本平台拿不到链接时走 74520 解析同平台同首歌
      // （QQ 付费歌 320k 可解析；不填账号时静默跳过，直接报干净错误）
      // 已删：Meting（无 VIP 且在退化）、酷狗跨平台（74520 已覆盖同平台 VIP）
      let hedgeTimer = null;
      const dlLeg = new Promise((resolve) => {
        hedgeTimer = setTimeout(async () => {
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
        }, 700);
      });

      // T1：第一条带有效 URL 的胜出；全局 deadline 12s
      const winner = await raceMediaLegs([vkeyLeg, vkeysLeg, dlLeg], 12000);
      if (hedgeTimer) clearTimeout(hedgeTimer);
      if (winner && winner.url) {
        setCachedMediaUrl(cacheKey, winner);
        return winner;
      }
      throw new Error("无法获取播放链接，请稍后重试");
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
    const fallback = (song && song.artwork) || "";
    if (!songmid) return { artwork: fallback };
    const detail = await fetchQQSongDetailOfficial(songmid, 5000);
    if (detail && (detail.artwork || detail.title)) {
      return {
        artwork: detail.artwork || fallback,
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
          timeout: 10000,
        }
      );
      const d = (response.data && response.data.data && response.data.data[0]) || null;
      const albumMid = d && d.album && d.album.mid;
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
    // v0.5.7：空歌曲对象直接返回空歌词，不抛 TypeError
    if (!song || !song.id) {
      return { rawLrc: "" };
    }
    let songmid = song.id;
    if (/^\d+$/.test(String(songmid))) {
      const resolved = await resolveSongBySongId(song);
      if (resolved && resolved.songmid) {
        songmid = resolved.songmid;
      }
    }
    // 歌词走中转（原有逻辑），翻译走 QQ 官方 PlayLyricInfo，两路并行；
    // 翻译失败或无翻译不阻塞歌词。歌词接口也走重试（中转间歇空返回）。
    const [body, translation] = await Promise.all([
      callApiRetry(
        "lyric",
        { songmid },
        8000,
        (b) => !!(b.data && b.data.lyric)
      ).catch(() => null),
      fetchQQTranslation(songmid),
    ]);
    let rawLrc = "";
    if (body && body.result === 100 && body.data && body.data.lyric) {
      rawLrc = body.data.lyric;
    } else {
      // 兜底：官方 fcg_query_lyric_new（有歌词、无翻译）
      rawLrc = await fetchQQOfficialLyric(songmid);
    }
    if (!rawLrc) {
      return { rawLrc: "" };
    }
    const out = { rawLrc };
    if (translation) {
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
    // 兜底：中转 comment（第一页，无翻页；条目结构与官方一致）
    if (pageNo === 1) {
      try {
        const body = await callApi(
          "comment",
          { id: songId, pagenum: 0, pagesize },
          8000
        );
        const list = (body?.data?.comment?.commentlist) || [];
        const data = list
          .map(formatQQComment)
          .filter((c) => c.comment && String(c.comment).trim() !== "");
        if (data.length) {
          return { isEnd: true, data };
        }
      } catch (e) {
        // 兜底也失败，返回空
      }
    }
    return { isEnd: true, data: [] };
  },

  /**
   * 获取专辑详情（专辑下所有歌曲）
   * v0.5.9：主路中转 album/songs（带重试），失败时走 musicu AlbumSongList 兜底。
   * @param {{albumId?: string, id?: string, title?: string, artist?: string}} album
   */
  async getAlbumInfo(album) {
    const albumMid = album.albumId || album.id;
    // v0.5.7：走重试（中转间歇空返回）
    const body = await callApiRetry(
      "album/songs",
      { albummid: albumMid },
      10000,
      (b) => extractSongList(b).length > 0
    );
    if (body && body.result === 100) {
      const songs = extractSongList(body).map(normalizeSong).filter(Boolean);
      if (songs.length) {
        return {
          isEnd: true,
          albumItem: {
            id: String(albumMid),
            platform: PLATFORM,
            title: album.title || "未知专辑",
            artist: album.artist || "",
            description:
              body.data && body.data.total ? "共 " + body.data.total + " 首" : "",
          },
          musicList: songs,
        };
      }
    }
    // 兜底：musicu AlbumSongList（songInfo 归一化，封面/时长齐全）
    const fb = await fetchQQAlbumSongsOfficial(albumMid, 0, 100);
    if (fb && fb.data.length) {
      return {
        isEnd: fb.isEnd,
        albumItem: {
          id: String(albumMid),
          platform: PLATFORM,
          title: album.title || "未知专辑",
          artist: album.artist || "",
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
    // v0.5.7：走重试（中转间歇空返回，实测 p1 曾 0 首、重试即 30 首）
    const body = await callApiRetry(
      "songlist",
      { id: sheet.id, begin, num: 30 },
      15000,
      (b) =>
        (b.data &&
          Array.isArray(b.data.songlist) &&
          b.data.songlist.length > 0) ||
        Number(b.data && (b.data.total || b.data.total_song_num) || 0) > 0
    );
    if (
      body &&
      body.result === 100 &&
      body.data &&
      Array.isArray(body.data.songlist) &&
      body.data.songlist.length
    ) {
      const songs = body.data.songlist.map(normalizeSong).filter(Boolean);
      const cover = buildCoverUrl(
        body.data.imgurl || body.data.diss_cover || body.data.picurl
      );
      const totalCount = Number(body.data.total || body.data.total_song_num || 0);
      const hasMore =
        body.data.hasmore === 1 ||
        (totalCount > 0 && begin + 30 < totalCount);

      return {
        isEnd: !hasMore,
        sheetItem: {
          id: String(sheet.id),
          platform: PLATFORM,
          title: body.data.dissname || sheet.title || "未知歌单",
          artist: (body.data.creator && body.data.creator.name) || "",
          coverImg: cover || sheet.coverImg,
          artwork: cover || sheet.artwork,
          description:
            body.data.introduction ||
            (totalCount ? "共 " + totalCount + " 首" : ""),
        },
        musicList: songs,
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
    return { isEnd: true, musicList: [] };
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
      const body = await callSingerApi(
        "singer/album",
        { singermid: singerMid, pageNo, pageSize },
        undefined
      );
      const albums = extractSongList(body).map(normalizeAlbum).filter(Boolean);
      if (albums.length) {
        const total = Number((body && body.data && (body.data.total_album || body.data.total)) || 0);
        return {
          isEnd: total > 0 ? pageNo * pageSize >= total : albums.length < pageSize,
          data: albums,
        };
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
    const body = await callSingerApi(
      "singer/songs",
      { singermid: singerMid, num: pageSize, page: pageNo },
      undefined
    );
    const songs = extractSongList(body).map(normalizeSong).filter(Boolean);
    if (songs.length) {
      const total = Number((body && body.data && (body.data.total_song || body.data.total)) || 0);
      return {
        isEnd: total > 0 ? pageNo * pageSize >= total : songs.length < pageSize,
        data: songs,
      };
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
    const singerMid =
      artistItem._singerMid || artistItem.id || (artistItem.artist && artistItem.artist.id) || "";
    if (!singerMid) {
      return artistItem || {};
    }
    try {
      const body = await callSingerApi(
        "singer/songs",
        { singermid: singerMid, num: 10, page: 1 },
        undefined
      );
      const data = (body && body.data) || {};
      const brief = typeof data.singer_brief === "string" ? data.singer_brief : "";
      const info = data.singer_info || {};
      const name = info.name || artistItem.name || artistItem.title || "未知歌手";
      const pic = buildCoverUrl(info.pic || "")
        .replace("150x150", "300x300")
        .replace("http://", "https://");
      const avatar =
        pic ||
        artistItem.avatar ||
        artistItem.artwork ||
        "https://y.gtimg.cn/music/photo_new/T001R300x300M000" +
          singerMid +
          ".jpg";
      const songs = extractSongList(body).map(normalizeSong).filter(Boolean);
      // 专辑列表（失败不阻塞）
      let albums = [];
      try {
        const ab = await callSingerApi(
          "singer/album",
          { singermid: singerMid, pageNo: 1, pageSize: 10 },
          undefined
        );
        albums = extractSongList(ab).map(normalizeAlbum).filter(Boolean);
      } catch (e) {
        albums = [];
      }
      if (brief || songs.length || (info && info.name)) {
        return {
          id: String(singerMid),
          platform: PLATFORM,
          name,
          title: name,
          artist: name,
          avatar,
          artwork: avatar,
          fans: Number(info.fans) || 0,
          description:
            brief ||
            ((data.total_song ? data.total_song + " 首歌曲" : "") +
              (data.total_album ? " · " + data.total_album + " 张专辑" : "")) ||
            artistItem.description ||
            "",
          musicList: songs.slice(0, 10),
          albumList: albums.slice(0, 10),
          _singerMid: String(singerMid),
        };
      }
    } catch (e) {
      // 中转失败，落到官方搜索兜底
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
      // 中转兜底：走重试（中转间歇空返回）
      const body = await callApiRetry(
        "songlist",
        { id: sheetId },
        10000,
        (b) =>
          b.data &&
          Array.isArray(b.data.songlist) &&
          b.data.songlist.length > 0
      );
      if (
        body &&
        body.result === 100 &&
        body.data &&
        Array.isArray(body.data.songlist) &&
        body.data.songlist.length
      ) {
        return body.data.songlist.map(normalizeSong).filter(Boolean);
      }
      // v0.5.9 兜底：旧 DissInfo（一次返回整张歌单）
      const fb = await fetchQQDissInfoOfficial(sheetId);
      if (fb && fb.musicList.length) {
        return fb.musicList;
      }
      return null;
    }

    // 走专辑接口
    // v0.5.7：走重试（中转间歇空返回）
    const body = await callApiRetry(
      "album/songs",
      { albummid: albumMid },
      10000,
      (b) => extractSongList(b).length > 0
    );
    if (body && body.result === 100) {
      const songs = extractSongList(body).map(normalizeSong).filter(Boolean);
      if (songs.length) {
        return songs;
      }
    }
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
    // 中转兜底：走重试（中转间歇空返回）
    const body = await callApiRetry(
      "top/category",
      undefined,
      undefined,
      (b) => Array.isArray(b.data) && b.data.length > 0
    );
    if (body && body.result === 100 && Array.isArray(body.data) && body.data.length) {
      return body.data.map((group) => ({
        title: group.title || "QQ音乐榜单",
        data: (group.list || []).map((top) => {
          const cover = buildCoverUrl(top.picUrl);
          return {
            id: String(top.topId),
            title: top.label || top.title || "未知榜单",
            coverImg: cover,
            artwork: cover,
            description:
              top.intro || (top.updateTime ? "更新于 " + top.updateTime : ""),
          };
        }),
      }));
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
    // 中转兜底：走重试（中转间歇空返回）
    const body = await callApiRetry(
      "top",
      { id: top.id || 4, pageSize: 100, pageNo: page || 1 },
      undefined,
      (b) => Array.isArray(b.data && b.data.list) && b.data.list.length > 0
    );
    if (body && body.result === 100) {
      const data = body.data || {};
      const songs = (Array.isArray(data.list) ? data.list : [])
        .map(normalizeSong)
        .filter(Boolean);
      if (songs.length) {
        return {
          isEnd: true,
          topListItem: {
            id: String(top.id),
            platform: PLATFORM,
            title: top.title || (data.info && data.info.title) || "QQ音乐榜单",
            coverImg: top.coverImg || "",
            description: top.description || "",
          },
          musicList: songs,
        };
      }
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
    return { isEnd: true, musicList: [] };
  },

  /**
   * 推荐歌单的分类标签
   * 调用 songlist/category，第一组作为 pinned（置顶标签），其余作为分组
   * 后端没有 pinned 时用 "热门" 兜底
   * v0.5.9：中转失败时用内置标签兜底。
   */
  async getRecommendSheetTags() {
    // v0.5.7：走重试（中转间歇空返回）
    const body = await callApiRetry(
      "songlist/category",
      undefined,
      undefined,
      (b) => Array.isArray(b.data) && b.data.length > 0
    );
    const categories =
      body && body.result === 100 && Array.isArray(body.data) ? body.data : [];

    if (categories.length) {
      const result = { pinned: [], data: [] };
      categories.forEach((cat, index) => {
        const tags = (cat.list || [])
          .map((t) => ({ id: String(t.id), title: t.name || "" }))
          .filter((t) => t.title);

        if (index === 0) {
          // 第一组作为置顶
          result.pinned = tags;
        } else if (tags.length) {
          result.data.push({
            title: cat.type || cat.title || "",
            data: tags,
          });
        }
      });

      if (!result.pinned.length) {
        result.pinned = [{ id: "10000000", title: "热门" }];
      }
      return result;
    }
    // 兜底：内置标签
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
    // v0.5.7：走重试（中转间歇空返回）
    const body = await callApiRetry(
      "songlist/list",
      { category: categoryId, pageNo: page || 1, pageSize: 20, sort: 5 },
      undefined,
      (b) => extractSongList(b).length > 0
    );
    if (body && body.result === 100) {
      const sheets = extractSongList(body)
        .map(normalizeSheet)
        .filter(Boolean);
      if (sheets.length) {
        return { isEnd: sheets.length === 0, data: sheets };
      }
    }
    // 兜底：fcg_get_diss_by_tag
    const fb = await fetchQQDissByTagOfficial(categoryId, page || 1);
    if (fb) return fb;
    return { isEnd: true, data: [] };
  },
};
