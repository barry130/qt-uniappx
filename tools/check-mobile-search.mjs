import assert from 'node:assert/strict';
import { hasSearchMatch, rankSearchSongs, searchRecording, songSearchKeyword } from '../services/aggregate-ranking.ts';

const searchEdition = (title, version) => searchRecording(title, version).edition;
const tracks = [
  { name: '晴天娃娃', singer: '周杰伦' },
  { name: '晴天 (Live)', singer: '周杰伦' },
  { name: '晴天（伴奏）', singer: '周杰伦' },
  { name: '晴天', singer: '其他人' },
  { name: '晴天', singer: '周杰伦' },
];
for (const [query, first] of [['晴天', 3], ['晴天 周杰伦', 4], ['周杰伦 晴天', 4], ['晴天 Live', 1], ['周杰伦 晴天 现场版', 1], ['晴天 伴奏', 2]]) {
  const result = rankSearchSongs(query, tracks);
  assert.equal(result[0], tracks[first], query);
  assert.deepEqual(new Set(result), new Set(tracks));
}
assert.equal(tracks[0].name, '晴天娃娃');
assert.equal(searchEdition('Alive'), '');
assert.equal(searchEdition('晴天 (LIVE)'), 'live');
assert.deepEqual(rankSearchSongs('无匹配', tracks), tracks);
assert.equal(songSearchKeyword(' 《 我祝你 》 '), '我祝你');
assert.equal(songSearchKeyword('《A》《B》'), '《A》《B》');
assert.equal(songSearchKeyword('《》'), '《》');
assert.equal(hasSearchMatch('晴天', tracks), true);
assert.equal(hasSearchMatch('晴天 周杰伦', tracks), true);
assert.equal(hasSearchMatch('周杰伦', tracks), true);
assert.equal(hasSearchMatch('晴天', tracks.slice(0, 3)), false);
assert.equal(hasSearchMatch('晴天 伴奏', tracks.slice(0, 3)), true);
assert.equal(hasSearchMatch('我祝你', tracks), false);
const versions = ['Demo', 'DJ', '重制版', '翻唱版', 'Karaoke', 'Live', 'Live Acoustic', '片段', ''];
const editions = versions.map(version => ({ ...tracks[4], version }));
assert.equal(new Set(editions.map(song => searchEdition(song.name, song.version))).size, editions.length);
assert.equal(searchEdition('晴天 (Live)', 'Acoustic'), searchEdition('晴天（不插电）', '演唱会版'));
assert.equal(searchEdition('晴天 Live'), searchEdition('晴天', 'Concert'));
assert.deepEqual(searchRecording('循环 Live版'), searchRecording('循环 (Live版)'));
assert.equal(hasSearchMatch('循环 Live版', [{ name: '循环', singer: '王铮亮', version: 'Live' }]), true);
assert.equal(searchEdition('晴天', 'Karaoke'), searchEdition('晴天（伴奏版）'));
assert.notDeepEqual(searchRecording('晴天（序）'), searchRecording('晴天'));
assert.notDeepEqual(searchRecording('晴天', '2020限定'), searchRecording('晴天'));
for (const title of ['Alive', 'I Live Alone', 'Live Forever']) {
  assert.equal(searchEdition(title), '');
  assert.equal(hasSearchMatch(title, [{ ...tracks[4], name: title }]), true);
}
assert.equal(rankSearchSongs('晴天 Remastered', editions)[0].version, '重制版');
assert.equal(rankSearchSongs('晴天 Live 不插电', editions)[0].version, 'Live Acoustic');
assert.equal(rankSearchSongs('晴天 伴奏', editions)[0].version, 'Karaoke');
assert.equal(rankSearchSongs('晴天', editions)[0].version, '');
assert.equal(hasSearchMatch('晴天', editions.slice(0, -1)), false);
console.log('PASS aggregate version intent, reversed artist/title, stable ties and identity');
