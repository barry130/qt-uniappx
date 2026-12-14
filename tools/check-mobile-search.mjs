import assert from 'node:assert/strict';
import { rankSearchSongs, searchEdition } from '../services/aggregate-ranking.ts';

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
console.log('PASS aggregate version intent, reversed artist/title, stable ties and identity');
