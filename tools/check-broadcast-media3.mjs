// Execute the production store after real platform preprocessing; only native/network/storage boundaries are synthetic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { preprocessPlatform } from './platform-preprocess.mjs';
const storeSource = readFileSync(new URL('../stores/broadcast.ts', import.meta.url), 'utf8');
const musicSource = readFileSync(new URL('../services/audio-player.uts', import.meta.url), 'utf8');
const bridgeSource = readFileSync(new URL('../services/broadcast-audio.uts', import.meta.url), 'utf8');
const noop = () => {};
function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }
function station(source='browser', lines=['https://radio.example/live.mp3'], id=source) {
  return { id, name:id, source, lines:lines.map((url,i)=>({name:'line'+i,url})) };
}
function host(platform='APP-ANDROID', overrides={}) {
  const calls=[], attempts=[], refreshes=[];
  const timers = new Map();
  let timerSerial = 0;
  const native = {
    radioPlay(url,volume,state,error) { calls.push(['play',url,volume]); attempts.push({state,error}); },
    radioPause() { calls.push(['pause']); }, radioResume() { calls.push(['resume']); },
    radioDestroy() { calls.push(['destroy']); }, radioSetVolume(v) { calls.push(['volume',v]); },
    radioPlaybackState() { return 'loading'; },
  };
  const service = {
    readBroadcastFavorites:()=>[], cctvPresets:()=>[], writeBroadcastFavorites:noop,
    readPublicCache:()=>[], PUBLIC_FIRST_LIMIT:60, PUBLIC_FULL_LIMIT:200,
    fetchPublicStations:()=>Promise.resolve([]),
    ytCategories: async () => [{id: 5, name: '音乐'}],
    ytProvinces: async () => [{code: 34, name: '安徽'}, {code: 44, name: '广东'}],
    refreshCloudLines(...args) { const d=deferred(); refreshes.push({...d,args}); return d.promise; },
  };
  Object.assign(service, overrides);
  let fallback;
  const events = new Map();
  const uni={$on: (name, callback) => events.set(name, callback), createInnerAudioContext() {
    assert.notEqual(platform,'APP-ANDROID','Android must never create a platform audio context');
    const callbacks={}; fallback={callbacks,play:()=>callbacks.play?.(),pause:()=>callbacks.pause?.(),stop:noop,destroy:noop,
      onPlay:cb=>callbacks.play=cb,onPause:cb=>callbacks.pause=cb,onStop:cb=>callbacks.stop=cb,onError:cb=>callbacks.error=cb};
    return fallback;
  }};
  const module={exports:{}};
  const output=ts.transpileModule(preprocessPlatform(storeSource,platform),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(output,{module,exports:module.exports,uni,console,
    setInterval(callback) { const id = ++timerSerial; timers.set(id, callback); return id; },
    clearInterval(id) { timers.delete(id); },
    require(id) {
    if(id==='vue')return {reactive:x=>x, watch:noop};
    if(id==='@/services/broadcast-captions')return {broadcastCaptions:{sync:noop}};
    if(id==='@/services/broadcast')return service;
    if(id==='@/stores/player')return {usePlayerStore:()=>({pause:()=>calls.push(['musicPause'])})};
    if(id==='@/services/logger')return {logErrV:noop,logWarn:noop};
    if(id==='@/services/broadcast-audio.uts')return native;
    throw Error('Unexpected import: '+id);
  }});
  return {store:new module.exports.BroadcastStore(), singleton:module.exports.useBroadcastStore(), events, calls,attempts,refreshes,getFallback:()=>fallback};
}
let passed=0;
async function check(name,test) { await test(); console.log('PASS '+name); passed++; }
await check('music play intent releases live output; failed station remains available for retry', async () => {
  const h = host();
  const selected = station();
  await h.singleton.tryPlay(selected);
  h.attempts.at(-1).error('offline');
  assert.equal(h.singleton.state, 'error');
  assert.equal(h.singleton.currentStation, selected);
  h.singleton.retry();
  assert.equal(h.singleton.state, 'loading');
  h.events.get('qt-music-play-intent')();
  assert.equal(h.singleton.state, 'idle');
  assert.equal(h.singleton.currentStation, null);
});
await check('Android music and radio compile out every InnerAudioContext factory; iOS/Harmony keep their existing radio path',async()=>{
  for(const source of [storeSource,musicSource]) assert.doesNotMatch(preprocessPlatform(source,'APP-ANDROID'),/uni[.]createInnerAudioContext\s*[(]/);
  assert.match(preprocessPlatform(bridgeSource,'APP-ANDROID'),/audioBroadcastPlay/);
  for(const platform of ['APP-IOS','APP-HARMONY']) {
    assert.doesNotMatch(preprocessPlatform(storeSource,platform),/import.*broadcast-audio/);
    const h=host(platform); await h.store.tryPlay(station()); assert.ok(h.getFallback()); assert.equal(h.store.state,'playing');
  }
});
await check('cloud, public MP3/AAC and CCTV HLS all invoke the same native Media3 bridge',async()=>{
  const h=host();
  for(const s of [station('cloud',['https://radio.example/live.aac']),station(),station('cctv',['https://tv.example/live.m3u8?token=1'])]) {
    await h.store.tryPlay(s); const a=h.attempts.at(-1); a.state('playing');
    assert.equal(h.store.state,'playing'); assert.equal(h.store.stationId,s.id);
    assert.equal(h.calls.filter(x=>x[0]==='play').at(-1)[1],s.lines[0].url);
  }
  assert.equal(h.calls.filter(x=>x[0]==='musicPause').length,3);
});
await check('buffering pause, resume, clamped volume and stop stay on the native bridge',async()=>{
  const h=host(); await h.store.tryPlay(station()); const a=h.attempts[0];
  a.state('playing'); h.store.pause(); a.state('paused'); assert.equal(h.store.state,'paused');
  h.store.resume(); a.state('playing'); assert.equal(h.store.state,'playing');
  h.store.setVolume(2); h.store.setVolume(-1); assert.deepEqual(h.calls.filter(x=>x[0]==='volume'),[['volume',1],['volume',0]]);
  assert.ok(h.calls.some(x=>x[0]==='pause')); assert.ok(h.calls.some(x=>x[0]==='resume'));
  h.store.stop(); a.state('playing'); a.error('late'); assert.equal(h.store.state,'idle'); assert.equal(h.store.stationId,'');
});
await check('a failed line advances once and old native callbacks cannot replace the newer station',async()=>{
  const h=host(); await h.store.tryPlay(station('browser',['https://r/1.mp3','https://r/2.aac']));
  const a=h.attempts[0]; a.error('first line'); assert.equal(h.attempts.length,2);
  a.error('duplicate'); a.state('playing'); assert.equal(h.attempts.length,2); assert.equal(h.store.state,'loading');
  await h.store.tryPlay(station('cctv',['https://r/tv.m3u8'])); h.attempts[1].state('playing');
  assert.equal(h.store.stationId,'cctv'); assert.equal(h.store.state,'loading');
  h.attempts[2].state('playing'); assert.equal(h.store.state,'playing');
});
await check('stopping and restarting the same cloud station invalidates its held refresh result',async()=>{
  const h=host(), s=station('cloud'); await h.store.tryPlay(s); h.attempts[0].error('expired');
  assert.equal(h.refreshes.length,1); h.store.stop(); await h.store.tryPlay(s);
  const count=h.attempts.length; h.refreshes[0].resolve([{name:'stale',url:'https://old/live.mp3'}]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(h.attempts.length,count); assert.notEqual(h.store.lineName,'stale');
});
await check('pausing a pending cloud refresh prevents a late reconnect until explicit resume', async () => {
  const hostState = host();
  await hostState.store.tryPlay(station('cloud'));
  hostState.attempts[0].error('expired');
  hostState.store.pause();
  assert.equal(hostState.store.state, 'paused');
  hostState.refreshes[0].resolve([{ name: 'late', url: 'https://radio.example/late.aac' }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(hostState.attempts.length, 1);
  assert.equal(hostState.store.state, 'paused');
  hostState.store.resume();
  assert.equal(hostState.attempts.length, 2);
  assert.equal(hostState.store.state, 'loading');
});
await check('cloud retry exhaustion ends in error and never creates a fallback Android context',async()=>{
  const h=host(); await h.store.tryPlay(station('cloud'));
  for(let i=0;i<2;i++) { h.attempts.at(-1).error('expired'); h.refreshes[i].resolve([{name:'fresh'+i,url:'https://r/live.aac'}]); await Promise.resolve(); await Promise.resolve(); }
  h.attempts.at(-1).error('final'); assert.equal(h.refreshes.length,2); assert.equal(h.store.state,'error');
});
await check('public radio paints the short page first, fills the long page in the background and ignores a stale region',async()=>{
  const calls=[], fills=[];
  const st=(id)=>({id,name:id,source:'browser',lines:[{name:'line0',url:'https://radio.example/'+id+'.mp3'}]});
  const h=host('APP-ANDROID', {
    fetchPublicStations:(province,limit,force)=>{
      calls.push({province,limit,force});
      if(limit===60) return Promise.resolve([st(province===''?'cn-fast':province+'-fast')]);
      const d=deferred(); fills.push(d); return d.promise;
    },
  });
  void h.store.loadBrowser(false);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(calls[0],{province:'',limit:60,force:false});
  assert.deepEqual(h.store.browserStations.map(s=>s.id),['cn-fast']);
  assert.equal(h.store.loading,false);
  void h.store.setBrowserProvince('北京');
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(h.store.browserStations.map(s=>s.id),['北京-fast']);
  fills[0].resolve([st('cn-full'),st('cn-fast')]);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(h.store.browserStations.map(s=>s.id),['北京-fast']);
  fills[1].resolve([st('北京-fast'),st('北京-2')]);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(h.store.browserStations.map(s=>s.id),['北京-fast','北京-2']);
});

await check('cloud filters ignore stale replies and directory failures do not replace playback errors',async()=>{
  const requests = [];
  const h = host('APP-ANDROID', { ytStations: () => { const pending = deferred(); requests.push(pending); return pending.promise; } });
  await h.store.loadDirectories(false);
  h.store.provinceCode = 44;
  const old = h.store.loadCloud(false), latest = h.store.setProvince(34);
  requests[1].resolve([station('cloud', [], 'anhui')]); await latest;
  requests[0].reject(new Error('old filter')); await old;
  assert.equal(h.store.cloudStations[0].id, 'anhui');
  assert.equal(h.store.directoryError, '');
  await h.store.tryPlay(station('cloud', []));
  const failed = h.store.setProvince(44);
  await h.store.setTab('favorites');
  assert.equal(h.store.loading, false);
  requests[2].reject(new Error('offline')); await failed;
  assert.equal(h.store.directoryError, '');
  assert.equal(h.store.error, '该电台没有可用线路');
});
await check('a full cached public page renders synchronously and starts no background fill',async()=>{
  const full=[];
  for(let i=0;i<200;i++) full.push({id:'c'+i,name:'c'+i,source:'browser',lines:[{name:'line0',url:'https://radio.example/'+i+'.mp3'}]});
  let calls=0;
  const h=host('APP-ANDROID',{readPublicCache:()=>full,fetchPublicStations:()=>{calls+=1;return new Promise(()=>{});}});
  void h.store.loadBrowser(false);
  assert.equal(h.store.browserStations.length,200);
  assert.equal(h.store.loading,false);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(calls,1);
});

console.log('Broadcast Media3: '+passed+' behavior groups passed (native playback verified separately on Android).');
