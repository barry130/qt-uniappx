import { pinyin } from "pinyin-pro";
import type { LocalAudioItem } from "@/uni_modules/qt-app-native";

type Reading = { full: string; initials: string; starts: number[] };
type SearchEntry = { text: string; readings: Reading[] | null };

function readWord(word: string): Reading {
  const syllables = pinyin(word, { type: "array", toneType: "none", v: true });
  const result: Reading = { full: "", initials: "", starts: [] };
  for (const syllable of syllables) {
    result.starts.push(result.full.length);
    result.full += syllable;
    result.initials += syllable.charAt(0);
  }
  return result;
}

function trackText(item: LocalAudioItem): string {
  const file = item.path.slice(Math.max(item.path.lastIndexOf("/"), item.path.lastIndexOf("\\")) + 1);
  return [item.title, item.singer, item.album, file].join("\n").toLowerCase();
}

export function createLocalTrackSearch() {
  let source: LocalAudioItem[] | null = null;
  let entries: SearchEntry[] = [];
  const words = new Map<string, Reading>();

  function readingsOf(entry: SearchEntry): Reading[] {
    if (entry.readings == null) {
      entry.readings = [];
      const fragments = new Set(entry.text.match(/[\u3400-\u9fff]+/g) ?? []);
      for (const word of fragments) {
        let reading = words.get(word);
        if (reading == null) {
          reading = readWord(word);
          words.set(word, reading);
        }
        entry.readings.push(reading);
      }
    }
    return entry.readings;
  }

  function selectSource(items: LocalAudioItem[]): void {
    if (items !== source) {
      source = items;
      words.clear();
      entries = [];
    }
  }

  function entryAt(items: LocalAudioItem[], index: number): SearchEntry {
    return entries[index] ?? (entries[index] = { text: trackText(items[index]), readings: null });
  }

  function find(items: LocalAudioItem[], input: string, start = 0, end = items.length): LocalAudioItem[] {
    selectSource(items);
    const query = input.trim().toLowerCase();
    if (query.length == 0) return start == 0 && end == items.length ? items : items.slice(start, end);
    const terms = query.split(/\s+/).map((text) => ({
      text, phonetic: /^[a-zü]{2,}$/.test(text) ? text.replace(/ü/g, "v") : "",
    }));
    terms.sort((left, right) => left.phonetic.length - right.phonetic.length);
    const matches: LocalAudioItem[] = [];
    for (let index = start; index < end && index < items.length; index++) {
      const item = items[index];
      const entry = entryAt(items, index);
      if (terms.every((term) => entry.text.includes(term.text) ||
        (term.phonetic.length > 0 && readingsOf(entry).some((reading) => reading.initials.includes(term.phonetic) ||
          reading.starts.some((position) => reading.full.startsWith(term.phonetic, position)))))) matches.push(item);
    }
    return matches;
  }
  find.prepare = (items: LocalAudioItem[], start: number, end: number): void => {
    selectSource(items);
    for (let index = start; index < end && index < items.length; index++) readingsOf(entryAt(items, index));
  };
  return find;
}
