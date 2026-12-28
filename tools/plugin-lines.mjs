import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openDiagnostics, selectSources } from './plugin-diagnostics.mjs';

const KEYWORDS = [
  "周杰伦", "林俊杰", "陈奕迅", "邓紫棋", "薛之谦", "张杰", "李荣浩",
  "毛不易", "华晨宇", "五月天", "陈粒", "孙燕姿", "许嵩", "李健", "汪苏泷",
];
const LIVE_RE = /live|演唱会|现场|音乐会|巡演|concert/i;
const LIVE_KEYWORDS = [
  "live",
  "演唱会",
  "周杰伦 live",
  "林俊杰 live",
  "五月天 live",
  "陈奕迅 live",
  "邓紫棋 live",
  "薛之谦 live",
  "张杰 live",
  "李荣浩 live",
  "毛不易 live",
  "华晨宇 live",
];
const TIERS = ['128','320','flac'];

function songRef(hit) {
  return { id:String(hit.id ?? ''), name:String(hit.name ?? ''), singer:String(hit.singer ?? ''),
    album:String(hit.album ?? ''), musicId:hit.musicId, duration:Number(hit.duration || hit.interval || 0) };
}

function samples(pool, count, live) {
  if (!live) return pool.slice(0, count);
  const bySinger = new Map();
  const seen = new Set();
  for (const song of pool) {
    if (!LIVE_RE.test(song.name + ' ' + song.album)) continue;
    const key = song.singer.split(/[;；,，]/)[0].trim();
    if (!bySinger.has(key)) bySinger.set(key, []);
    bySinger.get(key).push(song);
  }
  const result = [];
  function add(song) {
    const key = song.name + '|' + song.singer;
    if (seen.has(key) || result.length === count) return;
    seen.add(key);
    result.push(song);
  }
  for (let index = 0; result.length < count; index++) {
    let more = false;
    for (const songs of bySinger.values()) {
      if (songs[index]) { more = true; add(songs[index]); }
    }
    if (!more) break;
  }
  pool.forEach(add);
  return result;
}

async function pickSongs(engine, source, count, live) {
  const pool = new Map();
  for (const keyword of live ? LIVE_KEYWORDS : KEYWORDS) {
    const reply = await engine.invoke('search', { source, keyword, page:1, size:30 });
    if (!reply.ok) continue;
    for (const hit of JSON.parse(reply.value).list ?? []) {
      const song = songRef(hit);
      if (song.id && !pool.has(song.id)) pool.set(song.id, song);
    }
    if (!live && pool.size >= count * 3) break;
  }
  return samples([...pool.values()], count, live);
}

function readSongs(path, count) {
  const input = JSON.parse(readFileSync(path, 'utf8'));
  const songs = Array.isArray(input) ? input : input.songs;
  if (!Array.isArray(songs)) throw new Error('请输入歌曲数组或含有 songs 数组的 JSON');
  return songs.slice(0, count).map(songRef).filter(song => song.id);
}


const median = (a) => {
  if (!a.length) return 0;
  const b = [...a].sort((x, y) => x - y);
  const m = b.length >> 1;
  return b.length % 2 ? b[m] : Math.round((b[m - 1] + b[m]) / 2);
};

async function measure(engine, source, songs, quality, line) {
  const results = [], hits = {}, failures = {}, times = [];
  for (const song of songs) {
    const args = { ...song, platform:source, quality, purpose:'play', refresh:true };
    if (line) {
      args.preferred = { platform:source, lineId:line.id, strict:true };
      args.strictQuality = true;
    }
    const reply = await engine.invoke('getPlayUrl', args);
    if (!reply.ok) {
      failures[reply.error] = (failures[reply.error] ?? 0) + 1;
      results.push({ song:song.id, error:reply.error, ms:reply.costMs });
      continue;
    }
    const hit = JSON.parse(reply.value);
    if (!hit.url || !hit.line) throw new Error('引擎取链结果不完整');
    if (line && (hit.line.platform !== source || hit.line.lineId !== line.id)) throw new Error('指定线路未生效');
    const selected = hit.line.platform + '/' + hit.line.lineId;
    hits[selected] = (hits[selected] ?? 0) + 1;
    times.push(reply.costMs);
    results.push({ song:song.id, selected, quality:hit.resolvedQuality, actual:hit.actualQuality, ms:reply.costMs });
  }
  return { quality, ok:times.length, medianMs:median(times), hits, failures, results };
}

export async function diagnoseLines({ input, system = 1101, selection, count = 20, songsFile, live = false, name }) {
  if (!Number.isInteger(count) || count < 0 || count > 500) throw new Error('每个平台的歌曲数量应为 0 至 500');
  const engine = await openDiagnostics(input, system);
  try {
    const sources = selectSources(engine.sources, selection);
    const report = { system, sources:{} };
    for (const source of sources) {
      const songs = count === 0 ? [] : songsFile ? readSongs(songsFile, count) : await pickSongs(engine, source.id, count, live);
      const item = { plugin:source.pluginId, lines:source.lines.map(line => line.id), samples:songs.length, passes:[] };
      report.sources[source.id] = item;
      if (count && !songs.length) { process.exitCode = 2; console.log(source.id, '未取得歌曲样本'); continue; }
      if (!count) { console.log(source.id, item.lines.length, '条线路已注册'); continue; }
      // First the platform's normal resolver, then a strict line + quality pin without fallback.
      for (const line of live ? [null] : [null, ...source.lines]) {
        const label = line?.id || '自动';
        for (const quality of TIERS) {
          const row = await measure(engine, source.id, songs, quality, line);
          item.passes.push({ line:label, ...row });
          console.log(source.id, label, quality, row.ok + '/' + songs.length, row.medianMs + 'ms', row.hits, row.failures);
        }
      }
    }
    report.metrics = engine.metrics();
    if (report.metrics.pending) throw new Error('仍有未完成调用');
    console.log(report.metrics);
    const output = new URL('../.tmp/', import.meta.url);
    mkdirSync(output, { recursive:true });
    const path = new URL(name + '.json', output);
    writeFileSync(path, JSON.stringify(report, null, 2));
    console.log('报告', path.pathname);
  } finally { engine.close(); }
}
