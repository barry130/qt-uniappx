// Exercise the real Android queue, timeout/drop behavior and native installation rules offline.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { openDiagnostics, selectSources } from './plugin-diagnostics.mjs';
import { fixtureManifest, pluginText } from './tv-plugin-fixture.mjs';

const root = mkdtempSync(join(tmpdir(), 'qt-plugin-check-'));
const file = join(root, 'radio.qtplugin');
const descriptor = {
  id:'test.radio', platform:'radio', format:'http', apiVersion:2, name:'电台',
  versionCode:1, versionName:'1.0', systems:[1101,1102,1106],
  domains:['music.example.org'], permissions:['network'],
  data:{ search:{ url:'https://music.example.org/search?q={keyword}', path:'items' } },
  lines:[{ id:'main', name:'主线路', qualities:['128'], request:{ url:'https://music.example.org/audio/{id}', path:'url' } }],
};

try {
  let sent = 0, release;
  const network = async task => {
    sent++;
    const url = new URL(task.url);
    if (url.pathname === '/search') {
      const name = url.searchParams.get('q');
      assert.equal(task.redirect, 'manual');
      if (name === '迟到') await new Promise(resolve => { release = resolve; });
      return { status:200, body:JSON.stringify({ items:[{ id:'1', name, interval:180 }] }) };
    }
    if (url.pathname === '/audio/1') return { status:200, body:'{"url":"https://cdn.example.org/sample.mp3"}' };
    if (url.pathname === '/sample.mp3') {
      assert.match(task.headers, /Range: bytes=0-63/i);
      return { status:206, body:'ID3', headersJson:JSON.stringify({
        'content-type':'audio/mpeg', 'content-range':'bytes 0-63/2880000',
      }) };
    }
    throw new Error('Unexpected task');
  };
  assert.throws(() => new vm.SourceTextModule('function ( {'), SyntaxError);
  for (const text of ['/*__QT_PACK__{}*/\nexport default {}', pluginText(fixtureManifest('qq'), false),
    pluginText(fixtureManifest('qq')), JSON.stringify({ ...descriptor, platform:'wyy' })]) {
    writeFileSync(file, text);
    await assert.rejects(openDiagnostics(file, 1101, network));
  }
  assert.equal(sent, 0);
  writeFileSync(file, JSON.stringify(descriptor));
  for (const system of [1101,1102,1106]) {
    const engine = await openDiagnostics(root, system, network);
    try {
      assert.equal(selectSources(engine.sources, 'radio')[0].id, 'radio');
      assert.throws(() => selectSources(engine.sources, 'unknown'));
      const search = keyword => engine.call('search', { source:'radio', keyword, page:1, size:2 });
      const [first, second] = await Promise.all([search('独立 A'), search('独立 B')]);
      assert.equal(first.list[0].name, '独立 A');
      assert.equal(second.list[0].name, '独立 B');
      const song = { ...first.list[0], platform:'radio', duration:180, quality:'128', strictQuality:true };
      const resolved = await engine.call('getPlayUrl', {
        ...song, preferred:{ platform:'radio', lineId:'main', strict:true },
      });
      assert.equal(resolved.line.lineId, 'main');
      assert.equal(resolved.line.platform, 'radio');
      assert.equal(resolved.resolvedQuality, '128');
      const failed = await engine.invoke('search', { source:'radio', keyword:'迟到', page:1, size:1 }, 150);
      assert.equal(failed.error, '超时');
      release();
      assert.equal((await search('重试')).list[0].name, '重试');
      assert.equal(engine.metrics().pending, 0);
    } finally { engine.close(); }
  }
  console.log('WebView plugin diagnostics passed on Android with Android, iOS and Harmony plugin targets');
} finally { rmSync(root, { recursive:true, force:true }); }
