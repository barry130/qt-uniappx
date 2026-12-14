import type { ListenSong } from "@/stores/listen-stats";
import type { Song } from "@/types/music";

export type LocalMixKey =
  | "recent"
  | "most_played"
  | "favorite_picks"
  | "late_night"
  | "nostalgic"
  | "style_blues"
  | "style_brass_military"
  | "style_children"
  | "style_classical"
  | "style_electronic"
  | "style_folk_world_country"
  | "style_funk_soul"
  | "style_hip_hop"
  | "style_jazz"
  | "style_latin"
  | "style_non_music"
  | "style_pop"
  | "style_rock"
  | "style_reggae"
  | "style_stage_screen";

export type LocalMix = {
  key: LocalMixKey;
  title: string;
  subtitle: string;
  coverUrls: string[];
  songs: Song[];
};

const RECENT_MS = 14 * 24 * 60 * 60 * 1000;
const NOSTALGIC_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_SONGS = 5;
const MAX_SONGS = 20;

type StyleMixSpec = {
  style: string;
  key: LocalMixKey;
  title: string;
  noun: string;
};

const STYLE_MIX_SPECS: StyleMixSpec[] = [
  { style: "blues", key: "style_blues", title: "蓝调时光", noun: "布鲁斯" },
  { style: "brass-military", key: "style_brass_military", title: "铜管与军乐", noun: "铜管军乐" },
  { style: "children", key: "style_children", title: "童声童趣", noun: "儿童音乐" },
  { style: "classical", key: "style_classical", title: "古典纯享", noun: "古典" },
  { style: "electronic", key: "style_electronic", title: "高能电音", noun: "电子" },
  { style: "folk-world-country", key: "style_folk_world_country", title: "民谣与世界", noun: "民谣世界" },
  { style: "funk-soul", key: "style_funk_soul", title: "放克灵魂", noun: "放克灵魂" },
  { style: "hip-hop", key: "style_hip_hop", title: "律动说唱", noun: "嘻哈" },
  { style: "jazz", key: "style_jazz", title: "爵士微醺", noun: "爵士" },
  { style: "latin", key: "style_latin", title: "热辣拉丁", noun: "拉丁" },
  { style: "non-music", key: "style_non_music", title: "非音乐内容", noun: "非音乐" },
  { style: "pop", key: "style_pop", title: "流行精选", noun: "流行" },
  { style: "reggae", key: "style_reggae", title: "雷鬼律动", noun: "雷鬼" },
  { style: "rock", key: "style_rock", title: "摇滚现场", noun: "摇滚" },
  { style: "stage-screen", key: "style_stage_screen", title: "舞台与影视", noun: "影视舞台" },
];

function songKey(song: Song): string {
  return song.platform + ":" + song.id;
}

type MixRow = { song: Song; count: number; lastPlayedAt: number };

function plays(row: ListenSong): number {
  // count already includes legacyCount + effectiveCount in the v2 stats contract.
  return Number.isFinite(row.count) ? Math.floor(Math.max(0, row.count)) : 0;
}

function hasDate(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function recentFirst(left: MixRow, right: MixRow): number {
  return right.lastPlayedAt - left.lastPlayedAt;
}

function byPlaysThenRecent(left: MixRow, right: MixRow): number {
  return right.count - left.count || recentFirst(left, right);
}

function takeSongs(rows: MixRow[]): Song[] {
  const out: Song[] = [];
  for (let i = 0; i < Math.min(MAX_SONGS, rows.length); i++) out.push(rows[i].song);
  return out;
}

/** 与 stores/player.ts 的 coverSrcUsable 同口径（2026-11-03 审阅 R6）：
 * 只有 http(s)/unifile/content/data:// 或 /static/ 形状才值得绑给 image；
 * 老版本落进 picUrl 的裸绝对路径在真机上静默失败，组件的 onCoverError
 * 都拦不住，卡面会出现空白格。这里不 import player（services 不反向
 * 依赖 stores），两处改口径时保持同步。
 */
function coverSrcUsable(path: string): boolean {
  if (path == null || path.length == 0) return false;
  const lower = path.toLowerCase();
  if (lower.indexOf("http://") == 0 || lower.indexOf("https://") == 0) return true;
  if (lower.indexOf("unifile://") == 0) return true;
  if (lower.indexOf("content://") == 0) return true;
  if (lower.indexOf("data:") == 0) return true;
  if (path.indexOf("/static/") == 0) return true;
  return false;
}

function finish(key: LocalMixKey, title: string, subtitle: string, rows: MixRow[]): LocalMix | null {
  if (rows.length < MIN_SONGS) return null;
  const songs = takeSongs(rows);
  const coverUrls: string[] = [];
  // 卡面是 2×2 的四格拼贴，收满 4 张才够铺；不足时组件按缺省图标补位。
  // 裸路径死链直接跳过（见 coverSrcUsable），后面的歌顶上，不留空白格。
  for (let i = 0; i < songs.length && coverUrls.length < 4; i++) {
    if (coverSrcUsable(songs[i].picUrl)) coverUrls.push(songs[i].picUrl);
  }
  return { key, title, subtitle, coverUrls, songs };
}

function validFavoriteKeys(likedSongs: Song[], validLikedPids: string[]): Set<string> {
  const valid = new Set<string>(validLikedPids);
  const keys = new Set<string>();
  for (let i = 0; i < likedSongs.length; i++) {
    const song = likedSongs[i];
    if (song.pids == null || song.pids.length === 0) continue;
    let actual = false;
    for (let j = 0; j < song.pids.length; j++) {
      if (valid.has(song.pids[j])) {
        actual = true;
        break;
      }
    }
    if (actual) keys.add(songKey(song));
  }
  return keys;
}

/**
 * Build the fixed-order, local-only recommendation mixes.
 * `validLikedPids` must come from currently existing local playlists so stale
 * likedSongs rows cannot make a removed favorite appear again.
 */
export function buildLocalMixes(
  stats: ListenSong[],
  likedSongs: Song[],
  validLikedPids: string[],
  now: number = Date.now(),
  styleBySongKey: Record<string, string> | null = null,
): LocalMix[] {
  if (stats.length < MIN_SONGS) return [];
  const recent: MixRow[] = [];
  const most: MixRow[] = [];
  const favorites: MixRow[] = [];
  const late: MixRow[] = [];
  const nostalgic: MixRow[] = [];
  const byStyle = new Map<string, MixRow[]>();
  const favoriteKeys = validFavoriteKeys(likedSongs, validLikedPids);
  const seen = new Set<string>();
  for (const stat of stats) {
    if (stat == null) continue;
    const song = stat.song;
    const key = songKey(song);
    if (seen.has(key)) continue;
    seen.add(key);
    const lastPlayedAt = stat.lastPlayedAt;
    const row: MixRow = { song, count: plays(stat), lastPlayedAt };
    if (row.count >= 2) most.push(row);
    if (favoriteKeys.has(key)) favorites.push(row);
    if (hasDate(lastPlayedAt)) {
      if (lastPlayedAt > now - RECENT_MS && lastPlayedAt <= now) recent.push(row);
      if (row.count >= 3 && lastPlayedAt <= now - NOSTALGIC_MS) nostalgic.push(row);
      const hour = new Date(lastPlayedAt).getHours();
      if (hour >= 22 || hour < 6) late.push(row);
    }
    const style = styleBySongKey != null ? styleBySongKey[key] : null;
    if (style != null) {
      const group = byStyle.get(style);
      if (group == null) byStyle.set(style, [row]);
      else group.push(row);
    }
  }

  const mixes: LocalMix[] = [];
  recent.sort(recentFirst);
  const recentMix = finish("recent", "最近在听", "近 14 天听过 " + recent.length + " 首", recent);
  if (recentMix != null) mixes.push(recentMix);

  const mostTop = most.sort(byPlaysThenRecent).slice(0, MAX_SONGS);
  let totalPlays = 0;
  for (const row of mostTop) totalPlays += row.count;
  const mostMix = finish("most_played", "循环最多的歌", "这 " + mostTop.length + " 首歌一共听了 " + totalPlays + " 次", mostTop);
  if (mostMix != null) mixes.push(mostMix);

  const favoriteTop = favorites.sort(byPlaysThenRecent).slice(0, MAX_SONGS);
  const favoriteMix = finish("favorite_picks", "收藏里的常客", "收藏里循环最多的 " + favoriteTop.length + " 首", favoriteTop);
  if (favoriteMix != null) mixes.push(favoriteMix);

  late.sort(recentFirst);
  const lateMix = finish("late_night", "深夜歌单", "22:00–次日 06:00 听过 " + late.length + " 首", late);
  if (lateMix != null) mixes.push(lateMix);

  nostalgic.sort((left, right) => left.lastPlayedAt - right.lastPlayedAt);
  const nostalgicMix = finish("nostalgic", "久未重温", "有 " + nostalgic.length + " 首歌超过 30 天没听了", nostalgic);
  if (nostalgicMix != null) mixes.push(nostalgicMix);

  if (byStyle.size > 0) {
    for (const spec of STYLE_MIX_SPECS) {
      const matched = byStyle.get(spec.style);
      if (matched == null || matched.length < MIN_SONGS) continue;
      matched.sort(byPlaysThenRecent);
      const styleMix = finish(
        spec.key,
        spec.title,
        "已识别 " + matched.length + " 首" + spec.noun + "曲目",
        matched,
      );
      if (styleMix != null) mixes.push(styleMix);
    }
  }

  return mixes;
}

/** 「为你整理」整区出场所需的最小合辑数。 */
export const MIN_SHOWN_LOCAL_MIXES = 2;

/**
 * 「为你整理」的出场条件：统计已就绪，且凑够了 MIN_SHOWN_LOCAL_MIXES 类。
 *
 * 这里刻意不按「五类全齐」判定。五类各有各的门槛（新用户还没在深夜听过歌、
 * 旧歌没攒够 30 天、收藏还没归进现存歌单……），硬凑五类会让这一区长期消失，
 * 攒了半年的记录也换不来一张卡片；反过来只出一类又像数据坏了。所以取折中：
 * 凑够两类就展示，凑不满就整区不渲染，不摆半成品区域。
 */
export function shouldShowLocalMixes(ready: boolean, mixes: LocalMix[]): boolean {
  return ready && mixes.length >= MIN_SHOWN_LOCAL_MIXES;
}
