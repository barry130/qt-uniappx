import assert from 'node:assert/strict';
import { playbackFixture } from './check-tv-settings.mjs';

const song = id => ({ id, platform: 'local', name: id, singer: '', album: '', picUrl: '', duration: 180 });
const text = node => node.text + node.children.map(text).join('');
const open = b => b.dispatch(b.cell('定时关闭'));
let groups = 0;
async function check(label, fn) { await fn(); groups++; console.log('PASS sleep ' + label); }

await check('compact, wide and TV share real presets, 90 minutes and selection', async () => {
  for (const options of [{ width: 375 }, { width: 1000 }, { width: 1920, height: 720, television: true }]) {
    const b = await playbackFixture(options);
    try {
      await open(b);
      await b.dispatch(b.option('90 分钟后'));
      assert.equal(b.player.sleepEndTime, b.clock.now() + 5400000);
      assert.equal(b.player.sleepStopAfterCurrent, false);
      await b.clock.runTimers(1000);
      await open(b);
      assert.ok(b.text().includes('剩余 89:59'));
      assert.equal(b.option('90 分钟后').props.class.includes('qo-disabled'), false);
      b.fonts.useFontScaleStore().setTier('huge');
      await b.flush();
      const viewport = b.byClass('qps-viewport').find(node => node.props['data-qt-tv-id'] === 'sleep-scroll');
      const height = Number.parseFloat(b.css(viewport).height);
      assert.ok(height > 0 && height < (options.height ?? 800) * 0.6);
      for (const label of ['关闭定时', '完成', '开始计时']) {
        let parent = b.button(label).parent;
        while (parent && !String(parent.props.class ?? '').split(/\s+/).includes('qs-footer')) parent = parent.parent;
        assert.ok(parent, label + ' remains in the fixed footer');
      }
      await b.dispatch(b.button('关闭定时'));
      assert.equal(b.player.sleepEndTime, 0);
      assert.equal(b.clock.timeoutCount(5400000), 0);
    } finally { await b.close(); }
  }
});

await check('custom input validation and remote steps only apply on Start', async () => {
  const b = await playbackFixture();
  try {
    b.player.setSleep(60);
    const deadline = b.player.sleepEndTime;
    await open(b);
    for (const value of ['', '0', '-1', '721', '3.5', '1e2', 'bad']) {
      await b.dispatch(b.byClass('sleep-input')[0], 'input', { value });
      await b.dispatch(b.button('开始计时'));
      assert.equal(b.player.sleepEndTime, deadline);
    }
    await b.dispatch(b.byClass('sleep-input')[0], 'input', { value: '42' });
    await b.dispatch(b.button('+5 分钟'));
    assert.equal(b.byClass('sleep-input')[0].props.value, '47');
    assert.equal(b.player.sleepEndTime, deadline, 'editing does not arm a new timer');
    await b.dispatch(b.button('开始计时'));
    assert.equal(b.player.sleepEndTime, b.clock.now() + 2820000);
    assert.equal(b.player.sleepRequestedMinutes, 47);
    assert.equal(b.byClass('sleep-scroll').length, 0);
  } finally { await b.close(); }
});

await check('extension uses remaining milliseconds, cancellation defeats old timeout', async () => {
  const b = await playbackFixture();
  try {
    await open(b); await b.dispatch(b.option('30 分钟后'));
    const deadline = b.player.sleepEndTime;
    b.clock.advance(123456);
    await open(b); await b.dispatch(b.button('再加 10 分钟'));
    assert.equal(b.player.sleepEndTime, deadline + 600000);
    assert.equal(b.player.sleepRequestedMinutes, 0, 'no preset is implied after extension');
    assert.ok(b.text().includes('剩余 37:57'));
    await b.dispatch(b.button('关闭定时'));
    b.clock.advance(3600000); await b.clock.runTimers();
    assert.deepEqual(b.exits, []);
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioStop').length, 0);
  } finally { await b.close(); }
});

await check('stop action retains queue and position, clears state and invalidates pending playback', async () => {
  const b = await playbackFixture();
  try {
    const a = song('A');
    b.player.current = a; b.player.queue = [a, song('B')]; b.player.progress = 51; b.player.playing = true;
    await open(b); await b.dispatch(b.option('停止播放，保留应用'));
    await b.dispatch(b.byClass('sleep-input')[0], 'input', { value: '1' });
    await b.dispatch(b.button('开始计时'));
    const revision = b.player.playbackRevision();
    await b.clock.runTimers(60000);
    assert.equal(b.player.playbackRevision(), revision + 1);
    assert.equal(b.player.playing, false);
    assert.equal(b.player.current.id, 'A');
    assert.deepEqual(b.player.queue.map(item => item.id), ['A', 'B']);
    assert.equal(b.player.progress, 51);
    assert.equal(b.player.sleepRequestedMinutes, 0);
    assert.equal(b.player.sleepEndTime, 0);
    assert.deepEqual(b.exits, []);
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioStop').length, 1);
  } finally { await b.close(); }
});

await check('hidden UI releases display clocks; deadline survives hiding and reopening', async () => {
  const b = await playbackFixture();
  try {
    const backgroundClocks = b.clock.intervalCount(1000);
    b.player.setSleep(30); await open(b);
    assert.equal(b.clock.intervalCount(1000), backgroundClocks + 2, 'settings label and open sheet');
    for (const fn of b.lifecycle.hide) fn();
    await b.flush();
    assert.equal(b.clock.intervalCount(1000), backgroundClocks);
    assert.equal(b.clock.timeoutCount(1800000), 1);
    b.clock.advance(180000);
    for (const fn of b.lifecycle.show) fn();
    await b.flush();
    assert.ok(text(b.cell('定时关闭')).includes('剩余 27:00'));
    assert.equal(b.byClass('sleep-scroll').length, 0, 'hidden sheet does not reopen itself');
    await open(b);
    assert.ok(b.text().includes('剩余 27:00'));
    for (const fn of b.lifecycle.unload) fn();
    await b.flush();
    assert.equal(b.clock.intervalCount(1000), backgroundClocks);
    assert.equal(b.clock.timeoutCount(1800000), 1, 'leaving the page does not cancel sleep');
  } finally { await b.close(); }
});

await check('no-track mode, invalid API values and expired extension keep state intact', async () => {
  const b = await playbackFixture();
  try {
    await open(b); await b.dispatch(b.option('播放完当前歌曲后'));
    assert.equal(b.player.sleepStopAfterCurrent, false);
    b.player.setSleep(10);
    const deadline = b.player.sleepEndTime;
    for (const value of [NaN, Infinity, -2, 1.5, 721]) {
      assert.equal(b.player.setSleep(value), false);
      assert.equal(b.player.sleepEndTime, deadline);
    }
    b.clock.advance(600001);
    assert.equal(b.player.extendSleep(), false);
    assert.equal(b.player.sleepEndTime, deadline);
  } finally { await b.close(); }
});

await check('native manual skip keeps timer; natural repeat or next consumes it once', async () => {
  for (const repeat of [false, true]) {
    let currentId = 'local:A';
    const callbacks = new Map(), commands = [];
    const native = new Proxy({}, { get(_target, key) {
      if (String(key).startsWith('audioOn')) return callback => callbacks.set(key, callback);
      if (key === 'audioCurrentMediaId') return () => currentId;
      if (key === 'audioDlnaActive' || key === 'audioIsIntendingToPlay') return () => false;
      return (...args) => { commands.push([key, ...args]); return 0; };
    } });
    const noop = () => {};
    const absent = () => { throw new Error('fixture file absent'); };
    const b = await playbackFixture({ nativeAudio: native, sdkOverrides: {
      getFileSystemManager: () => ({ accessSync: absent, copyFileSync: absent }),
      getNetworkType: ({ success }) => success({ networkType: '4g' }),
      onNetworkStatusChange: noop,
    }, boundaryOverrides: {
      'services/logger': { logMsg: noop, logMsgWarn: noop, logMsgErr: noop, logInfo: noop, logWarn: noop, logSupported: () => false },
    } });
    try {
      b.player.restore(); b.player.stopForExit();
      b.player.current = song('A'); b.player.queue = [b.player.current, song('B')]; b.player.playing = true;
      b.player.setSleepAction('stop'); b.player.setSleep(-1);
      const changed = callbacks.get('audioOnTrackChanged');
      assert.equal(typeof changed, 'function');
      currentId = 'local:B';
      changed(currentId, false);
      assert.equal(b.player.sleepStopAfterCurrent, true, 'manual skip is not natural completion');
      assert.equal(b.player.current.id, 'B');
      const stops = commands.filter(call => call[0] === 'audioStop').length;
      currentId = repeat ? 'local:B' : 'local:A';
      changed(currentId, true);
      assert.equal(b.player.playing, false);
      assert.equal(b.player.sleepStopAfterCurrent, false);
      assert.equal(b.player.sleepEndTime, 0);
      assert.equal(b.player.current.id, 'B', 'no next-song history or current overwrite');
      assert.equal(commands.filter(call => call[0] === 'audioStop').length, stops + 1);
      assert.deepEqual(b.exits, []);
      callbacks.get('audioOnEnded')();
      await b.flush();
      assert.equal(b.player.current.id, 'B', 'duplicate EOF cannot advance the preserved queue');
      assert.equal(b.player.playing, false);
    } finally { await b.close(); }
  }
});

await check('sleep cancels network backoff, queued recovery and late recovery results', async () => {
  for (const scenario of ['backoff', 'queued-probe', 'pending-success', 'pending-failure']) {
    const callbacks = new Map(), commands = [];
    const native = new Proxy({}, { get(_target, key) {
      if (String(key).startsWith('audioOn')) return callback => callbacks.set(key, callback);
      if (key === 'audioCurrentMediaId') return () => 'wyy:A';
      if (key === 'audioDlnaActive' || key === 'audioIsIntendingToPlay') return () => false;
      return (...args) => { commands.push([key, ...args]); return 0; };
    } });
    const noop = () => {}, absent = () => { throw new Error('fixture file absent'); };
    let lookups = 0, reply;
    const b = await playbackFixture({ nativeAudio: native, sdkOverrides: {
      getFileSystemManager: () => ({ accessSync: absent, copyFileSync: absent }),
      getNetworkType: ({ success }) => success({ networkType: '4g' }),
      onNetworkStatusChange: noop,
    }, boundaryOverrides: {
      'services/logger': { logMsg: noop, logMsgWarn: noop, logMsgErr: noop, logInfo: noop, logErrV: noop, logWarnV: noop, logWarn: noop, logSupported: () => false },
      'stores/dislikes': undefined,
      'stores/downloads': { useDownloadsStore: () => ({ items: [], downloadQuality: '320', restore: noop, concurrency: 3 }) },
      'services/music-api': { isContentFailError: () => false, musicApi: {
        availableQualities: () => ['320'], lyric: async () => null, invalidatePlayUrl: noop,
        playUrl: () => ++lookups === 1 ? Promise.reject(new Error('offline')) : new Promise(resolve => { reply = resolve; }),
      } },
    } });
    try {
      b.player.restore(); b.player.stopForExit();
      b.player.current = { ...song('A'), platform: 'wyy' }; b.player.queue = [b.player.current];
      b.player.resume(); b.player.stopForExit();
      // Restored native identity is retained; explicit resume must restore the progress clock too.
      const stoppedClocks = b.clock.intervalCount(100);
      b.player.resume();
      assert.equal(b.clock.intervalCount(100), stoppedClocks + 1);
      b.player.setSleepAction('stop'); b.player.setSleep(1);
      const inFlight = scenario.startsWith('pending');
      b.clock.advance(inFlight ? 44500 : 59000);
      callbacks.get('audioOnResolveRequest')('wyy:A');
      await b.flush(); await b.flush();
      assert.equal(lookups, 1);
      callbacks.get('audioOnError')('network');
      if (scenario !== 'backoff') {
        callbacks.get('audioOnError')('network');
        callbacks.get('audioOnError')('network');
        callbacks.get('audioOnError')('network');
      }
      if (inFlight) {
        await b.clock.runTimers(15000);
        assert.equal(typeof reply, 'function', 'real recovery has an in-flight URL lookup');
        assert.ok(commands.some(call => call[0] === 'audioSetPlaylist'), 'backoff actually retries before sleep');
      }
      await b.clock.runTimers(1000);
      assert.equal(b.player.playing, false);
      assert.equal(b.player.sleepEndTime, 0);
      const boundary = commands.length;
      if (inFlight) { reply(scenario === 'pending-success' ? 'https://fixture.invalid/audio.mp3' : ''); await b.flush(); }
      callbacks.get('audioOnError')('late failure after sleep');
      await b.clock.runTimers(140000);
      assert.equal(b.player.playing, false, scenario);
      assert.equal(lookups, inFlight ? 2 : 1, 'stopped recovery cannot schedule another lookup');
      assert.equal(commands.slice(boundary).filter(call => ['audioSetPlaylist', 'audioResume', 'audioPlayTimelineIndex'].includes(call[0])).length, 0);
      assert.deepEqual(b.exits, []);
      if (scenario === 'backoff') {
        callbacks.get('audioOnPlay')();
        callbacks.get('audioOnError')('a new playback request can recover normally');
        await b.clock.runTimers(6000);
        assert.ok(commands.slice(boundary).some(call => call[0] === 'audioSetPlaylist'),
          'an explicit native resume clears the old sleep stop intent');
      }
    } finally { await b.close(); }
  }
});

console.log(`Sleep timer: ${groups} production UI/store groups passed (native platform boundaries substituted)`);
