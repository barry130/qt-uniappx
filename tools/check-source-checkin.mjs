import { pluginFixture } from './plugin-fixture.mjs';
import assert from 'node:assert/strict';
import { deferred, drain, host, load, read } from './check-source-auth-session.mjs';
import { sourcePolicyFixture } from './source-policy-fixture.mjs';

const names = text => [...text.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+(\w+)/gm)].map(match => match[1]);
const authText = read('services/source-auth.ts');
const checkInText = read('services/source-checkin.ts');
const user = id => ({ id, nickname: '波点测试 ' + id, avatar: '', vip: false, vipLabel: '' });
let passed = 0;
async function check(name, run) { await run(); passed++; console.log('PASS ' + name); }

async function fixture() {
  const boundary = host();
  let now = Date.parse('2026-12-08T02:00:00Z');
  class Clock extends Date { static now() { return now; } }
  const calls = [];
  const reply = { value: { status: 'unavailable', message: '今日已检查，暂无权益' }, fail: false, gate: null };
  const invokeSource = async (name, json, _timeout, current) => {
    if (current && !current()) throw Error('SOURCE_AUTH_CHANGED');
    if (name !== 'authDailyCheckIn') return '{}';
    calls.push(JSON.parse(json)[0]);
    if (reply.gate) await reply.gate.promise;
    if (current && !current()) throw Error('SOURCE_AUTH_CHANGED');
    if (reply.fail) throw Error('network');
    return JSON.stringify(reply.value);
  };
  const auth = load(authText, names(authText), { ...pluginFixture(), uni: boundary.uni, invokeSource, setMetaAuthHook: () => {}, Date: Clock });
  await auth.saveSourceAuthAccount('bodian', 'test-session', user('123'), '');
  const registry = { catalog: [{ id: 'bodian', auth: { dailyCheckIn: true } }], ensure: async () => {} };
  const create = () => load(checkInText, names(checkInText), { ...auth, uni: boundary.uni,
    useSourceRegistryStore: () => registry, Date: Clock });
  return { ...boundary, auth, registry, reply, calls, service: create(), create, policy: sourcePolicyFixture(boundary.uni),
    setTime: value => { now = value; }, time: () => now };
}

await check('应用内自动签到默认启用，中国日界每日一次，重启复用记录且不存凭据', async () => {
  const test = await fixture();
  await test.service.runAutoSourceCheckIns(true);
  await test.service.runAutoSourceCheckIns(true);
  assert.equal(test.calls.length, 1);
  assert.equal(test.calls[0].source, 'bodian');
  assert.equal(test.calls[0].cookie, 'test-session');
  assert.equal(test.service.sourceCheckInState('bodian', '123').status, 'unavailable');
  const records = [...test.storage.entries()].filter(([key]) => !key.includes('auth-accounts'));
  assert.ok(!JSON.stringify(records).includes('test-session'));
  await test.create().runAutoSourceCheckIns(true);
  assert.equal(test.calls.length, 1);
  test.setTime(Date.parse('2026-12-08T16:00:01Z'));
  assert.equal(test.service.sourceCheckInDay(), '2026-12-09');
  await test.service.runAutoSourceCheckIns(true);
  assert.equal(test.calls.length, 2);
});

await check('并发签到只发一次请求，失败不算成功，半小时退避后重试', async () => {
  const test = await fixture();
  test.reply.gate = deferred();
  test.reply.fail = true;
  const first = test.service.runSourceCheckIn('bodian');
  const second = test.service.runSourceCheckIn('bodian');
  await drain();
  assert.equal(test.calls.length, 1);
  assert.equal(test.service.sourceCheckInBusy('bodian'), true);
  test.reply.gate.resolve();
  await Promise.all([first, second]);
  assert.equal(test.service.sourceCheckInBusy('bodian'), false);
  assert.equal(test.service.sourceCheckInState('bodian', '123').status, 'failed');
  await test.service.runSourceCheckIn('bodian');
  assert.equal(test.calls.length, 1);
  test.setTime(test.time() + 30 * 60 * 1000);
  test.reply.fail = false;
  await test.service.runSourceCheckIn('bodian');
  assert.equal(test.calls.length, 2);
});

await check('关闭自动签到保留手动功能，换账号不会继承当天状态', async () => {
  const test = await fixture();
  test.service.setSourceAutoCheckIn('bodian', false);
  await test.service.runSourceCheckIn('bodian');
  assert.equal(test.calls.length, 0);
  await test.service.runSourceCheckIn('bodian', true);
  assert.equal(test.calls.length, 1);
  assert.equal(test.service.sourceCheckInState('bodian', '123').enabled, false);
  assert.equal(test.service.sourceCheckInState('bodian', '456').status, 'idle');
  await test.auth.saveSourceAuthAccount('bodian', 'new-session', user('456'), '');
  test.service.setSourceAutoCheckIn('bodian', true);
  await test.service.runSourceCheckIn('bodian');
  assert.equal(test.calls.length, 2);
  assert.equal(test.calls[1].cookie, 'new-session');
  assert.equal(test.service.sourceCheckInState('bodian', '456').status, 'unavailable');
});

for (const action of ['logout', 'meta-off', 'source-off', 'capability-off']) {
  await check(action + ' 后自动和手动均不发起签到', async () => {
    const test = await fixture();
    if (action === 'logout') await test.auth.removeSourceAuthAccount('bodian');
    if (action === 'meta-off') await test.auth.setSourceAuthToggle('bodian', 'meta', false);
    if (action === 'source-off') test.policy.toggleSource('bodian', ['bodian']);
    if (action === 'capability-off') test.registry.catalog[0].auth.dailyCheckIn = false;
    await test.service.runSourceCheckIn('bodian');
    await test.service.runSourceCheckIn('bodian', true);
    assert.equal(test.calls.length, 0);
  });
}

for (const action of ['logout', 'replace', 'meta-off', 'source-off', 'toggle', 'capability-off']) {
  await check('请求期间 ' + action + '，迟到的成功不能写回', async () => {
    const test = await fixture();
    test.reply.gate = deferred();
    test.reply.value = { status: 'claimed', message: '平台返回每日权益' };
    const task = test.service.runSourceCheckIn('bodian');
    await drain();
    assert.equal(test.calls.length, 1);
    if (action === 'logout') await test.auth.removeSourceAuthAccount('bodian');
    if (action === 'replace') await test.auth.saveSourceAuthAccount('bodian', 'new-session', user('456'), '');
    if (action === 'meta-off') await test.auth.setSourceAuthToggle('bodian', 'meta', false);
    if (action === 'source-off') test.policy.toggleSource('bodian', ['bodian']);
    if (action === 'toggle') test.service.setSourceAutoCheckIn('bodian', false);
    if (action === 'capability-off') test.registry.catalog[0].auth.dailyCheckIn = false;
    test.reply.gate.resolve();
    await task;
    assert.equal(test.service.sourceCheckInState('bodian', '123').status, 'idle');
    assert.equal(test.service.sourceCheckInState('bodian', '456').status, 'idle');
  });
}

await check('签到应答缺状态不能报完成，手动重试可立即成功', async () => {
  const test = await fixture();
  test.reply.value = {};
  await test.service.runSourceCheckIn('bodian');
  assert.equal(test.service.sourceCheckInState('bodian', '123').status, 'failed');
  test.reply.value = { status: 'claimed', message: '平台返回每日权益' };
  await test.service.runSourceCheckIn('bodian', true);
  assert.equal(test.service.sourceCheckInState('bodian', '123').status, 'claimed');
});

console.log('Source daily check-in: ' + passed + ' passed (real services and policy; synthetic engine and storage).');
