import type { Song } from "@/types/music";

type SearchRecording = { title: string; edition: string };

function compact(text: string): string {
  return text.toLowerCase().replace(/[\s\u3000·・.,，、\-—_/\\'"“”‘’!！?？:：;；~～()（）[\]【】《》〈〉「」『』]/g, "");
}

function editionTags(text: string): string[] {
  const tags: string[] = [];
  if (/现场|演唱会|\b(?:live|concert)\b/i.test(text)) tags.push("live");
  if (/伴奏|消音|纯音乐|\b(?:instrumental|karaoke|off[ -]?vocal)\b/i.test(text)) tags.push("instrumental");
  if (/混音|\b(?:remix|dj)\b/i.test(text)) tags.push("remix");
  if (/翻唱|\bcover\b/i.test(text)) tags.push("cover");
  if (/重制|重录|重新录制|\b(?:remaster(?:ed)?|re[ -]?record(?:ed)?)\b/i.test(text)) tags.push("remaster");
  if (/不插电|原声版|\b(?:acoustic|unplugged)\b/i.test(text)) tags.push("acoustic");
  if (/片段|试听|铃声|串烧|加速|慢速|升调|降调|\b(?:medley|radio edit)\b/i.test(text)) tags.push("edit");
  if (/视频|\bmv\b/i.test(text)) tags.push("mv");
  if (/\bdemo\b/i.test(text)) tags.push("demo");
  return tags;
}

/** 搜索去重与排序共用。仅删除可识别的版本标注，保留歌名本身的括号内容。 */
export function searchRecording(text: string, version: string = "", query: boolean = false): SearchRecording {
  const labels: string[] = [];
  const parts = /[（(【\u005b]([^（(【\u005b）)】\u005d]*)[）)】\u005d]/g;
  let title = "";
  let offset = 0;
  let part: RegExpExecArray | null;
  while ((part = parts.exec(text)) != null) {
    if (editionTags(part[1]).length === 0) continue;
    title += text.substring(offset, part.index);
    offset = part.index + part[0].length;
    labels.push(part[1]);
  }
  title = (title + text.substring(offset)).trim();
  // 「晴天 Live 周杰伦」允许夹在歌名和歌手之间。保留 Live Forever 等原名的首词。
  const marker = /\b(?:live|concert|remix|dj|instrumental|karaoke|off[ -]?vocal|acoustic|unplugged|demo|cover|mv|remaster(?:ed)?|re[ -]?record(?:ed)?|medley|radio edit)\b(?: version|版)?|(?:现场|演唱会|伴奏|翻唱|混音|重制|重录|重新录制|不插电|片段|试听|铃声|串烧|加速|慢速|升调|降调|消音|纯音乐|视频)版?|原声版/gi;
  let base = "";
  let suffix: string[] = [];
  offset = 0;
  while ((part = marker.exec(title)) != null) {
    if (part.index === 0) continue;
    const end = part.index + part[0].length;
    if (!query && compact(title.substring(offset, part.index)).length > 0) {
      // 只取连续的版本后缀，避免将 I Live Alone 中的 Live 删掉。
      suffix = [];
      base = title.substring(0, part.index);
    } else {
      base += title.substring(offset, part.index);
    }
    offset = end;
    suffix.push(part[0]);
  }
  const tail = title.substring(offset);
  const keepSuffix = !query && offset > 0 && compact(tail).length > 0;
  const cleaned = compact(keepSuffix ? title : base + tail);
  if (!keepSuffix) {
    for (const label of suffix) labels.push(label);
  }
  const tags: string[] = labels.length > 0 ? editionTags(labels.join(" ")) : [];
  if (version.trim().length > 0) {
    const extra = editionTags(version);
    if (extra.length === 0 && !/^(?:studio|original|原版|原唱|录音室版)$/i.test(version.trim())) {
      extra.push(compact(version));
    }
    for (const tag of extra) {
      if (tag.length > 0 && tags.indexOf(tag) < 0) tags.push(tag);
    }
  }
  return { title: cleaned, edition: tags.sort().join("+") };
}

export function songSearchKeyword(text: string): string {
  const query = text.trim();
  return query.replace(/^《([^《》]+)》$/, "$1").trim() || query;
}

function songMatchScore(song: Song, term: string, edition: string, literal: string): number {
  const recording = searchRecording(song.name, song.version ?? "");
  const title = recording.title;
  if (!title) return 0;
  if (recording.edition === "" && title === literal) return 2;
  if (term != title) {
    const artist = compact(song.singer || "");
    if (term != artist + title && term != title + artist) return 0;
  }
  return recording.edition == edition ? 2 : 1;
}

/** 搜歌手时也算命中，只有相似歌名或其它版本时仍可补搜。 */
export function hasSearchMatch(query: string, songs: Song[]): boolean {
  const requested = searchRecording(query, "", true);
  const artist = compact(query);
  return songs.some((song) => songMatchScore(song, requested.title, requested.edition, artist) == 2 ||
    (artist.length > 0 && compact(song.singer || "") == artist));
}

export function rankSearchSongs(query: string, songs: Song[]): Song[] {
  const requested = searchRecording(query, "", true);
  if (!requested.title) return songs;
  const literal = compact(query);
  const exact: Song[] = [];
  const alternate: Song[] = [];
  const remaining: Song[] = [];
  for (const song of songs) {
    const score = songMatchScore(song, requested.title, requested.edition, literal);
    if (score == 2) exact.push(song);
    else if (score == 1) alternate.push(song);
    else remaining.push(song);
  }
  return exact.concat(alternate).concat(remaining);
}
