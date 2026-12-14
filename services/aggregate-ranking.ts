import type { Song } from "@/types/music";

const liveMarker = /\blive\b|现场版?|演唱会版?/i;
const backingMarker = /伴奏版?|\binstrumental\b|\bkaraoke\b/i;

export function searchEdition(text: string): string {
  if (backingMarker.test(text)) return "backing";
  return liveMarker.test(text) ? "live" : "";
}

function compact(text: string): string {
  return text.toLowerCase().replace(/[\s\-—·《》（）()【】\[\]]+/g, "");
}

function baseTitle(text: string): string {
  return compact(text.replace(liveMarker, "").replace(backingMarker, ""));
}

export function rankSearchSongs(query: string, songs: Song[]): Song[] {
  const requested = searchEdition(query);
  const term = baseTitle(query);
  if (!term) return songs;
  return songs.map((song, index) => {
    const title = baseTitle(song.name);
    const artist = compact(song.singer || "");
    const match = title && (term == title || term == artist + title || term == title + artist);
    const score = match ? (searchEdition(song.name) == requested ? 2 : 1) : 0;
    return { song, index, score };
  }).sort((left, right) => right.score - left.score || left.index - right.index).map((item) => item.song);
}
