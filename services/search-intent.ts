let pendingSongKeyword = "";

export function queueSongSearch(keyword: string): void {
  pendingSongKeyword = keyword.trim();
}

export function takeSongSearch(): string {
  const keyword = pendingSongKeyword;
  pendingSongKeyword = "";
  return keyword;
}
