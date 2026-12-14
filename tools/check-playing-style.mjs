import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { compile } from '@vue/compiler-dom';
import * as Vue from 'vue';
import { lyricCompanionSize } from '../uni_modules/qt-ui/composables/lyric-presentation.ts';
import { normalizePlayingStyle, normalizePlayingBackground, resolvePlayingBackground, playingBackgroundColor, playingLyricNeighbours, playingWordPulse } from '../uni_modules/qt-ui/composables/playing-style.ts';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('uni_modules/qt-ui/stores/playing-style.ts');
const runnable = stripTypeScriptTypes(source.replace(/^import .*;$/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
const disk = new Map();
let failRead = false, failSave = false;
function boot() {
  return runInNewContext(runnable + '\n({usePlayingStyle,selectPlayingStyle,selectPlayingBackground,savePlayingStyle});', {
    reactive: v => v, normalizePlayingStyle, normalizePlayingBackground,
    uni: { getStorageSync: key => { if(failRead) throw Error('unavailable'); return disk.get(key); },
      setStorageSync: (key,value) => { if(failSave) throw Error('full'); disk.set(key,value); } },
  });
}
let app = boot();
assert.equal(app.usePlayingStyle().style, 'classic');
app.selectPlayingStyle('gallery');
app.selectPlayingBackground('image', '/saved/cover.jpg');
app = boot();
assert.deepEqual(JSON.parse(JSON.stringify(app.usePlayingStyle())), {style:'gallery', background:'image', image:'/saved/cover.jpg', saveError:false});
app.selectPlayingStyle('focus');
assert.equal(app.usePlayingStyle().background, 'image', 'style changes preserve explicit background');
failSave = true;
app.selectPlayingBackground('midnight');
assert.equal(app.usePlayingStyle().saveError, true);
assert.equal(boot().usePlayingStyle().background, 'image', 'failed write must not pretend persisted');
failSave = false;
app.savePlayingStyle();
assert.equal(app.usePlayingStyle().saveError, false);
assert.equal(boot().usePlayingStyle().background, 'midnight');
for (const value of [null, 'bad', 1, {}, undefined]) {
  assert.equal(normalizePlayingStyle(value), 'classic');
  assert.equal(normalizePlayingBackground(value), 'auto');
}
const key = [...disk.keys()][0];
disk.set(key, JSON.stringify({style:'bad',background:'image'}));
assert.equal(boot().usePlayingStyle().background, 'auto');
disk.set(key, '{bad json');
app = boot();
assert.equal(app.usePlayingStyle().style, 'classic');
app.selectPlayingStyle('rhythm');
assert.equal(boot().usePlayingStyle().style, 'rhythm');
failRead = true;
app = boot();
assert.equal(app.usePlayingStyle().style, 'classic');
failRead = false;
assert.equal(app.usePlayingStyle().style, 'rhythm', 'transient read failure can recover');
for (const [s,b] of [['classic','theme'],['gallery','cover'],['rhythm','burgundy'],['focus','midnight']]) assert.equal(resolvePlayingBackground(s,'auto'),b);
assert.equal(resolvePlayingBackground('focus','forest'), 'forest');
assert.equal(playingBackgroundColor(resolvePlayingBackground('gallery', 'auto')), '#17181d');
assert.equal(playingBackgroundColor(resolvePlayingBackground('focus', 'auto')), '#172b46');
const lines = [{text:'a'}, {text:' '}, {text:'b'}, {text:''}, {text:'c'}];
assert.deepEqual(playingLyricNeighbours([],0), []);
assert.deepEqual(playingLyricNeighbours(lines,0), [0,2]);
assert.deepEqual(playingLyricNeighbours(lines,1), [0,1,2]);
assert.deepEqual(playingLyricNeighbours(lines,2), [0,2,4]);
assert.deepEqual(playingLyricNeighbours(lines,10), [2,4]);
assert.equal(playingWordPulse(99,100,200),0);
assert.equal(playingWordPulse(200,100,200),1);
assert.ok(playingWordPulse(400,100,200)<0.00001);
assert.equal(playingWordPulse(200,100,200),playingWordPulse(200,100,200), 'paused playback has no moving clock');
assert.equal(playingWordPulse(0,100,200),0, 'seeking backward clears pulse');
const focusSource = read('uni_modules/qt-ui/components/qt-focus-lyrics/qt-focus-lyrics.uvue');
const focusScript = stripTypeScriptTypes(focusSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replace(/^import .*;$/gm,''), {mode:'strip'});
const props = Vue.reactive({lines:[{time:10,text:'AB'},{time:12,text:'CD'}],activeIndex:0,position:10.5,rhythm:true,ink:'#fff',muted:'#aaa',heightPx:320,active:true});
const events = [];
const layout = Vue.reactive({isWide:true,windowWidth:375,paneWidth:375,sizeEpoch:0});
const focusFontScale = Vue.reactive({scale:1});
const resumeTimers = new Map();
let timerSequence = 0;
let mountFocus, disposeFocus;
const focusScope = Vue.effectScope();
const focus = focusScope.run(() => runInNewContext(focusScript+'\n({currentWords,wordStyle,rows,currentIndex,lineStyle,subStyle,rhythmCompanionStyle,emit,focusHeight,rowMinHeight,leadingSpace,trailingSpace,focusRef,focusScrollTop,focusTextStyle,focusWordStyle,onFocusScroll,onBrowseStart,onBrowseEnd});', {
  defineProps:()=>props,defineEmits:()=>(...args)=>events.push(args),
  computed:Vue.computed,ref:Vue.ref,watch:Vue.watch,nextTick:Vue.nextTick,
  onMounted:callback=>{mountFocus=callback;},onBeforeUnmount:callback=>{disposeFocus=callback;},
  setTimeout:(callback,delay)=>{const id=++timerSequence;resumeTimers.set(id,{callback,delay});return id;},clearTimeout:id=>resumeTimers.delete(id),
  useQtLayout:()=>layout,useFontScaleStore:()=>focusFontScale,qtFontDual:()=>'',playingLyricNeighbours,playingWordPulse,
  lyricCompanionSize, qtFontValuePx: base => Math.max(20, base * focusFontScale.scale * 1.2),
}));
assert.equal(focus.currentWords.value[1].startMs,1000);
assert.match(focus.wordStyle(0,1000),/translateY\(-5.00px\)/);
props.position=9;
assert.match(focus.wordStyle(0,1000),/color:#aaa;transform:translateY\(0.00px\)/);
props.lines[0].words=[{text:'exact',startMs:150,durationMs:300}];
assert.equal(focus.currentWords.value[0].startMs,150, 'native karaoke timing preserved');
props.lines=[];
assert.equal(focus.rows.value.length,0);
const template = focusSource.match(/<template>([\s\S]*?)<\/template>/)[1];
const render = new Function('Vue', compile(template, {mode:'function', prefixIdentifiers:true, isCustomElement:()=>true}).code)(Vue);
function descendants(node) {
  if (node == null || typeof node !== 'object') return [];
  return [node, ...(Array.isArray(node.children) ? node.children.flatMap(descendants) : [])];
}
props.lines = [{time:10,text:'前一句'},{time:20,text:'当前歌词',romanization:'reading',translation:'translation'},{time:30,text:'下一句'}];
props.activeIndex=1;
props.position=25;
props.heightPx=320;
for (const wide of [false,true]) {
  layout.isWide=wide;
  for (const rhythm of [false,true]) {
    props.rhythm=rhythm;
    const ctx = new Proxy({...props,...focus,layout}, {get(target,key) {
      const value=target[key];
      return value != null && typeof value === 'object' && 'value' in value ? value.value : value;
    }});
    const nodes=descendants(render(ctx,[]));
    assert.ok(nodes.every(node => node.props?.onClick == null), 'fixed verses must not bind tap seeking, including individual words');
    const rows=nodes.filter(node => (node.props?.class || '').split(' ').includes(rhythm ? 'fl-row' : 'fl-focus-row'));
    assert.equal(rows.length,rhythm ? 2 : 3);
    const companions = nodes.filter(node => ['reading', 'translation'].includes(node.children));
    assert.equal(companions.length, 2);
    for (const companion of companions) assert.match(companion.props.style, /font-size:[\d.]+r?px;/);
    const firstIndex=rhythm ? 1 : 0;
    rows[0].props.onLongpress({stopPropagation(){}});
    assert.deepEqual(events.at(-1), ['copy',props.lines[firstIndex],firstIndex]);
  }
}
assert.ok(events.every(event => event[0] === 'copy'));
function fontOf(style) {
  return parseFloat(style.match(/font-size:([\d.]+)r?px;/)[1]);
}
for (const wide of [false, true]) {
  layout.isWide = wide;
  for (const rhythm of [false, true]) {
    props.rhythm = rhythm;
    for (const length of [8, 50, 90]) {
      props.lines[1].text = '词'.repeat(length);
      for (const [globalScale, sizeScale, tv] of [[0.85, 0.7, false], [1, 1, false], [1.5, 1.3, false], [0.85, 0.7, true]]) {
        focusFontScale.scale = globalScale;
        focusFontScale.tv = tv;
        props.sizeScale = sizeScale;
        const main = fontOf(rhythm ? focus.lineStyle(1) : focus.focusTextStyle(1, 'main'));
        const word = fontOf(rhythm ? focus.wordStyle(0, 1000) : focus.focusWordStyle(1, 0));
        const reading = fontOf(rhythm ? focus.rhythmCompanionStyle(true) : focus.focusTextStyle(1, 'romanization'));
        const translation = fontOf(rhythm ? focus.rhythmCompanionStyle(false) : focus.focusTextStyle(1, 'translation'));
        assert.equal(word, main);
        assert.ok(reading > 0 && reading <= translation && translation <= main * 0.79);
        if (tv) assert.ok(reading >= 20);
      }
    }
  }
}
props.lines[1].text = '当前歌词';
focusFontScale.scale = 1;
focusFontScale.tv = false;
props.sizeScale = 1;
const page=read('pages/player/index.uvue');
const consumers=page.match(/<QtFocusLyrics\b[^>]*>/g);
assert.equal(consumers.length,2);
assert.ok(consumers.every(tag => !tag.includes('@seek') && tag.includes('@copy="copyLyric"') && tag.includes(':active="pageVisible"')));
const seekExpr = page.replace(/\r\n/g, '\n').match(/const lyricSeekable = computed\(\(\): boolean => ([\s\S]+?)\);\n/)[1];
const seekableOf = (style, visible) => runInNewContext(
  'const playingStyle = { style: ' + JSON.stringify(style) + ' }; const lyricVisible = { value: ' + visible + ' }; (' + seekExpr + ');', { tvLyricBrowsing: { value: false } });
assert.equal(seekableOf('classic', true), true, '默认模式保持滚动跳转');
assert.equal(seekableOf('gallery', true), true, '专辑画廊与默认模式同样支持滚动跳转');
for (const style of ['rhythm', 'focus']) assert.equal(seekableOf(style, true), false, style + ' browsing does not seek playback');
assert.equal(seekableOf('gallery', false), false, '竖屏未展开歌词时没有可滚动视口');
// 切换按钮已移除：封面页 / 歌词页互切只靠点击。
assert.ok(!/nav-btn[^>]*@click="toggleLyric"/.test(page), 'the extra nav switch button is gone');
assert.ok(/class="nav-title-area/.test(page), 'nav keeps its layout placeholder slots');
// Exercise the actual page interaction boundary, including a queued old-style tap.
const seekCode=['seekToLine','onLyricLineTap','onLyricBackgroundTap'].map(name => page.match(new RegExp('function '+name+'\\([^]*?\\n\\}'))[0]).join('\n');
const seeks=[];
let toggles=0, followups=0;
const seekable={value:true}, times={value:false}, target={value:1};
const actions=runInNewContext(stripTypeScriptTypes(seekCode)+'\n({seekToLine,onLyricLineTap,onLyricBackgroundTap});', {
  lyricSeekable:seekable, lyricTimesVisible:times, lyricTargetIndex:target, layout, tvLyricBrowsing:{value:false}, subtitleBrowsing:{value:false},
  player:{seek:time=>seeks.push(time)}, lyricOffsetSec:()=>1.25, lyricUserScrollAt:100,
  hideLyricTimes:()=>{times.value=false;}, updateLyricScroll:()=>followups++, toggleLyric:()=>toggles++,
});
for (const wide of [false,true]) {
  layout.isWide=wide;
  seekable.value=true;
  times.value=false;
  actions.onLyricLineTap(props.lines[1],1);
  assert.equal(seeks.length,wide ? 1 : 0, 'ordinary taps on classic lyrics must not seek');
  times.value=true;
  actions.onLyricLineTap(props.lines[1],1);
  assert.equal(seeks.at(-1),21.25,'the manually scrolled target retains offset-aware seeking');
  seekable.value=false;
  times.value=true;
  const count=seeks.length;
  actions.onLyricLineTap(props.lines[1],1);
  actions.seekToLine(props.lines[0]);
  actions.onLyricBackgroundTap();
  assert.equal(seeks.length,count,'gallery, fixed-verse styles and hidden classic timeline ignore stale seek events');
}
assert.equal(toggles,1);
assert.equal(followups,2);
// Both gallery orientations render the complete timeline, including translations.
const fullTemplates=page.match(/<scroll-view\b[^>]*class="lyric lyric-viewport"[^>]*>[\s\S]*?<\/scroll-view>/g);
assert.equal(fullTemplates.length,2);
const fullLines=Array.from({length:52},(_,index)=>({time:index*4,text:'歌词 '+index,translation:'Translation '+index}));
for (const [templateIndex, fullTemplate] of fullTemplates.entries()) {
  const wide=templateIndex===0;
  layout.isWide=wide;
  seekable.value=true;
  times.value=true;
  target.value=18;
  const fullRender=new Function('Vue',compile(fullTemplate,{mode:'function',prefixIdentifiers:true,isCustomElement:()=>true}).code)(Vue);
  const nodes=descendants(fullRender({
    immersiveLyrics:false,galleryLyrics:true,showLyric:true,lyricSeekable:true,lyricLines:fullLines,
    tv:{enabled:false},lyricLinesKey:'fixture',
    lyricScrollTop:0,lyricScrollAnimated:true,qtPerformance:{reduceMotion:false},lyricPadStyle:'200px',
    portraitLyricStyle:'height:400px;',activeLyric:18,lyricTimesVisible:true,lyricTargetIndex:18,
    lineOpacityStyle:()=>'',isKaraokeLine:()=>false,lrcStyle:()=>'',hasRoma:()=>false,hasTr:()=>true,lrcTrStyle:()=>'',subtitlePrimaryText:line=>line.text,
    onLyricUserScroll(){},onLyricScrollTouchStart(){},onLyricBackgroundTap:actions.onLyricBackgroundTap,
    onLyricLineTap:actions.onLyricLineTap,copyLyric(){},playerRail:'#111111',qtFontDual:rpx=>'font-size:'+rpx+'rpx;',format:()=>'0:00',
  },[]));
  const rows=nodes.filter(node=>(node.props?.class||'').split(' ').includes('lyric-line'));
  assert.equal(rows.length,52,'gallery must expose the full song, not only neighbouring verses');
  assert.equal(nodes.filter(node=>(node.props?.class||'').split(' ').includes('lrc-tr')).length,52);
  assert.equal(nodes.filter(node=>(node.props?.class||'').split(' ').includes('lrc-scroll-hint')).length,1,'gallery browsing shows the seek affordance on the target row');
  const count=seeks.length;
  rows[18].props.onClick({stopPropagation(){}});
  assert.equal(seeks.length,count+1,'tapping the scrolled gallery target jumps playback');
  assert.equal(seeks.at(-1),18*4+1.25,'gallery seeking keeps the same offset rule as classic');
  const togglesBefore=toggles;
  rows[3].props.onClick({stopPropagation(){}});
  assert.equal(seeks.length,count+1,'a non-target gallery row never seeks');
  if (wide) assert.equal(toggles,togglesBefore,'wide gallery panel has no cover page to fall back to');
  else assert.equal(toggles,togglesBefore+1,'portrait gallery falls back to the cover page like classic');
}
layout.isWide = true;
props.rhythm = false;
props.lines = fullLines;
props.activeIndex = 18;
props.heightPx = 300;
let nativeRowHeights = fullLines.map(() => 100);
let nativeWidth = 360;
let nativeReads = 0;
focus.focusRef.value = {
  getBoundingClientRect: () => ({width:nativeWidth}),
  querySelectorAll: className => {
    assert.equal(className, '.fl-focus-row');
    nativeReads++;
    return nativeRowHeights.map(height => ({getBoundingClientRect: () => ({height})}));
  },
};
async function settleFocus() {
  await Vue.nextTick();
  await Vue.nextTick();
}
function fireTimer(delay) {
  const entry = [...resumeTimers.entries()].find(([,timer]) => timer.delay === delay);
  assert.ok(entry, 'a timer with delay ' + delay + ' must be pending');
  const [id, timer] = entry;
  resumeTimers.delete(id);
  timer.callback();
}
async function measureFocus() {
  await settleFocus();
  fireTimer(32);
  await settleFocus();
}
await settleFocus();
mountFocus();
await measureFocus();
assert.equal(focus.rowMinHeight.value, 100);
assert.equal(focus.focusScrollTop.value, 1800, 'playing lyric is centered with a one-slot leading spacer');
function renderFocusNodes() {
  const context = new Proxy({...props,...focus,layout}, {get(target,key) {
    const value=target[key];
    return value != null && typeof value === 'object' && 'value' in value ? value.value : value;
  }});
  return descendants(render(context, []));
}
const focusNodes = renderFocusNodes();
assert.equal(focusNodes.filter(node => (node.props?.class || '').split(' ').includes('fl-focus-row')).length, 52, 'all lyrics remain browsable');
assert.equal(focusNodes.filter(node => (node.props?.class || '').split(' ').includes('fl-focus-sub')).length, 52, 'translations stay visible when browsing any verse');
assert.ok(focusNodes.every(node => node.props?.direction !== 'horizontal'), 'long lyrics wrap inside the vertical timeline');
assert.ok(focusNodes.filter(node => (node.props?.class || '').split(' ').includes('fl-focus-row')).every(node =>
  node.type === 'view' && node.props.style === 'min-height:100px;'), 'three-verse spacing is a minimum, never a fixed clipping height');
const viewport = focusNodes.find(node => node.props?.class === 'fl-focus');
assert.match(viewport.props.style, /height:300px/);
let stoppedTouches = 0;
viewport.props.onTouchstart({stopPropagation(){stoppedTouches++;}});
focus.onFocusScroll({detail:{scrollTop:3500}});
props.activeIndex = 19;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 1800, 'playback must not pull the viewport away during browsing');
assert.equal(resumeTimers.size, 0, 'holding a gesture never starts the resume timer');
viewport.props.onTouchend({stopPropagation(){stoppedTouches++;}});
assert.equal(stoppedTouches, 2, 'lyric gestures cannot trigger page swipes');
assert.equal(resumeTimers.size, 1);
const oldResumeId = [...resumeTimers.keys()][0];
focus.onFocusScroll({detail:{scrollTop:3600}});
assert.equal(resumeTimers.has(oldResumeId), false, 'inertial scrolling postpones following');
function fireResume() {
  fireTimer(4000);
}
fireResume();
await settleFocus();
assert.equal(focus.focusScrollTop.value, 1900, 'following resumes at the latest playing lyric');
focus.onBrowseStart();
focus.onFocusScroll({detail:{scrollTop:100}});
focus.onBrowseEnd();
const rebound = [];
const stopRebound = Vue.watch(focus.focusScrollTop, value => rebound.push(value), {flush:'sync'});
fireResume();
await settleFocus();
assert.deepEqual(rebound, [1901, 1900], 'the same scroll binding is reissued after manual browsing');
stopRebound();
props.activeIndex = 0;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 0, 'the first lyric remains reachable');
props.activeIndex = 51;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 5100, 'the last lyric remains reachable');
focus.onBrowseStart();
focus.onBrowseEnd();
props.heightPx = 180;
await settleFocus();
assert.ok([...resumeTimers.values()].every(timer => timer.delay !== 4000), 'orientation changes cancel stale resume work');
nativeRowHeights = fullLines.map(() => 90);
await measureFocus();
assert.equal(focus.rowMinHeight.value, 60);
assert.equal(focus.focusScrollTop.value, 4590, 'wrapped bilingual verses determine the actual offset on a short screen');
props.lines = [{time:0,text:'new track'}];
props.activeIndex = -1;
nativeRowHeights = [80];
await measureFocus();
assert.equal(focus.focusScrollTop.value, 0, 'track replacement resets the old browsing position');
props.lines = [];
await settleFocus();
assert.equal(focus.focusScrollTop.value, 0);
focus.onBrowseStart();
focus.onBrowseEnd();
props.active = false;
await settleFocus();
assert.equal(resumeTimers.size, 0, 'hidden pages cancel pending following');
props.active = true;
props.lines = fullLines;
props.activeIndex = 12;
nativeRowHeights = fullLines.map(() => 90);
await measureFocus();
assert.equal(focus.focusScrollTop.value, 1080);
props.heightPx = 300;
props.lines = [
  {time:0,text:'短句'},
  {time:4,text:'这是一段较长的歌词，保持大字号并且根据当前可用宽度自然换行展示',romanization:'A long romanized line',translation:'A complete translation'},
  {time:8,text:'逐字歌词也应在同一段文本内换行',words:[{text:'逐字歌词也应在同一段文本内换行',startMs:100,durationMs:1000}]},
  {time:12,text:'末句'},
];
props.activeIndex = 1;
props.position = 5;
nativeRowHeights = [100,240,180,100];
await measureFocus();
assert.equal(focus.focusScrollTop.value, 170, 'centering uses the measured wrapped height instead of a uniform index step');
const largerTextStyle = focus.focusTextStyle(1,'main');
assert.match(largerTextStyle, /font-size:32px;line-height:48px/);
assert.match(focus.focusTextStyle(0,'main'), /font-size:32px;line-height:48px/, 'inactive and current lines have stable equal typography');
props.activeIndex = 2;
props.position = 8.05;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 380);
assert.ok(focus.focusWordStyle(2,100).endsWith('color:#aaa;'));
props.position = 8.2;
assert.ok(focus.focusWordStyle(2,100).endsWith('color:#fff;'), 'karaoke retains the source word timing');
assert.ok(focus.focusWordStyle(1,100).endsWith('color:#aaa;'), 'inactive verses do not inherit the current highlight');
const wrappedNodes = renderFocusNodes();
assert.equal(wrappedNodes.filter(node => (node.props?.class || '').split(' ').includes('fl-focus-sub')).length, 2, 'romanization and translation remain readable off the current verse');
const inlineLine = wrappedNodes.find(node => node.type === 'text' && Array.isArray(node.children)
  && descendants(node).some(child => child.type === 'text' && child.children === props.lines[2].words[0].text));
assert.ok(inlineLine, 'timed words render inline so even one long token can wrap naturally');
assert.ok(wrappedNodes.every(node => node.props?.['max-lines'] == null), 'pure lyrics never truncate wrapped text');
props.lines[1].translation = 'A longer translation that wraps onto additional lines';
nativeRowHeights = [100,290,180,100];
await measureFocus();
assert.equal(focus.focusScrollTop.value, 430, 'late translated text refreshes row geometry');
focusFontScale.scale = 1.5;
props.sizeScale = 1.2;
nativeRowHeights = [120,500,240,120];
await measureFocus();
assert.ok(Math.abs(fontOf(focus.focusTextStyle(1,'main')) - 57.6) < 0.01, 'global and lyric scale multiply without shrinking long text');
props.activeIndex = 1;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 210, 'a verse taller than the viewport starts at its top so its beginning is not skipped');
focus.onBrowseStart();
focus.onFocusScroll({detail:{scrollTop:410}});
props.activeIndex = 2;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 210, 'the rest of a tall verse is freely browsable while playback advances');
focus.onBrowseEnd();
fireResume();
await settleFocus();
assert.equal(focus.focusScrollTop.value, 680);
layout.isWide = false;
layout.windowWidth = 375;
layout.paneWidth = 320;
layout.sizeEpoch++;
nativeRowHeights = [120,560,260,120];
await measureFocus();
assert.match(focus.focusTextStyle(1,'main'), /font-size:54px;/, 'compact lyrics remain larger than gallery and keep user scaling');
assert.equal(focus.focusScrollTop.value, 750);
props.activeIndex = 0;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 0);
props.activeIndex = 3;
await settleFocus();
assert.equal(focus.focusScrollTop.value, 940, 'both ends remain reachable after variable-height wrapping');
assert.equal(focus.leadingSpace.value, 90);
assert.equal(focus.trailingSpace.value, 90);
layout.sizeEpoch++;
nativeWidth = 0;
await measureFocus();
assert.equal(resumeTimers.size, 1, 'unready native layout schedules a bounded retry');
nativeWidth = 320;
fireTimer(80);
await settleFocus();
assert.equal(resumeTimers.size, 0);
layout.sizeEpoch++;
nativeWidth = 0;
await measureFocus();
const staleMeasure = [...resumeTimers.values()][0].callback;
props.lines = [{time:0,text:'replacement'}];
props.activeIndex = 0;
nativeRowHeights = [120];
nativeWidth = 320;
await measureFocus();
const readsAfterReplacement = nativeReads;
staleMeasure();
await settleFocus();
assert.equal(nativeReads, readsAfterReplacement, 'a late geometry retry cannot query a replaced timeline');
assert.equal(focus.focusScrollTop.value, 0);
layout.sizeEpoch++;
nativeWidth = 0;
await measureFocus();
const hiddenMeasure = [...resumeTimers.values()][0].callback;
props.active = false;
await settleFocus();
const readsBeforeHidden = nativeReads;
hiddenMeasure();
await settleFocus();
assert.equal(nativeReads, readsBeforeHidden, 'hidden pages discard outstanding native measurements');
assert.equal(resumeTimers.size, 0);
props.active = true;
nativeWidth = 320;
await measureFocus();
focus.onBrowseStart();
focus.onBrowseEnd();
disposeFocus();
focusScope.stop();
assert.equal(resumeTimers.size, 0, 'unmount cancels pending following');
console.log("Playing style: preference restore, full gallery timeline, large wrapping focus lyrics, measured browsing lifecycle, tap/copy and classic+gallery seeking passed");
