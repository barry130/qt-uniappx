// node --experimental-vm-modules tools/diag-lyric-times.mjs <插件目录或文件> [关键词] [平台,平台]
import { openDiagnostics, selectSources } from './plugin-diagnostics.mjs';
const [input, KEYWORD = '微光', selection] = process.argv.slice(2);

// ==================== 解析：与 utils/lrc.uts 逐字一致 ====================

function numOrZero(text) {
  const parsed = parseInt(text);
  return parsed > 0 ? parsed : 0;
}

/** 与修复后的 utils/lrc.uts 一致：冒号前必须是纯数字，否则是元数据标签 */
function isAllDigits(text) {
  if (text.length === 0) return false;
  const digits = "0123456789";
  for (let i = 0; i < text.length; i++) {
    if (digits.indexOf(text.substring(i, i + 1)) < 0) return false;
  }
  return true;
}

/** 与 qt-uniappx/utils/lrc.uts 的 parseLrc 逐字一致（已含元数据标签过滤） */
function parseLrc(text, translationText = "") {
  const lines = [];
  const parts = text.split("\n");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    const start = line.indexOf("[");
    if (start < 0) continue;
    const end = line.indexOf("]", start);
    if (end < 0) continue;
    const tag = line.substring(start + 1, end);
    const colon = tag.indexOf(":");
    if (colon < 0) continue;
    const minText = tag.substring(0, colon);
    if (!isAllDigits(minText)) {
      skippedTags.push(tag);
      continue;
    }
    const min = numOrZero(minText);
    const rest = tag.substring(colon + 1);
    const dot = rest.indexOf(".");
    let secText = rest;
    let fracText = "";
    if (dot >= 0) {
      secText = rest.substring(0, dot);
      fracText = rest.substring(dot + 1);
    }
    const sec = numOrZero(secText);
    let frac = 0;
    if (fracText.length > 0) {
      if (fracText.length >= 3) frac = numOrZero(fracText.substring(0, 3)) / 1000;
      else if (fracText.length == 2) frac = numOrZero(fracText) / 100;
      else frac = numOrZero(fracText) / 10;
    }
    lines.push({ time: min * 60 + sec + frac, text: line.substring(end + 1) });
  }
  if (translationText.length > 0) {
    const trs = parseLrc(translationText, "");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (let j = 0; j < trs.length; j++) {
        const tr = trs[j];
        if (Math.abs(tr.time - line.time) < 0.05) {
          line.translation = tr.text;
          break;
        }
      }
    }
  }
  return lines;
}

/** 修复前的旧版 parseLrc（用于对比：证明它就是「只有这首歌」不跟随的原因） */
function parseLrcOld(text, translationText = "") {
  const lines = [];
  for (const line of text.split("\n")) {
    const start = line.indexOf("[");
    if (start < 0) continue;
    const end = line.indexOf("]", start);
    if (end < 0) continue;
    const tag = line.substring(start + 1, end);
    const colon = tag.indexOf(":");
    if (colon < 0) continue;
    const min = numOrZero(tag.substring(0, colon));
    const rest = tag.substring(colon + 1);
    const dot = rest.indexOf(".");
    let secText = rest;
    let fracText = "";
    if (dot >= 0) {
      secText = rest.substring(0, dot);
      fracText = rest.substring(dot + 1);
    }
    const sec = numOrZero(secText);
    let frac = 0;
    if (fracText.length > 0) {
      const f = numOrZero(fracText);
      if (fracText.length == 3) frac = f / 1000;
      else if (fracText.length == 2) frac = f / 100;
      else frac = f / 10;
    }
    lines.push({ time: min * 60 + sec + frac, text: line.substring(end + 1) });
  }
  return lines;
}

let skippedTags = [];

/** 与 pages/player/index.uvue 的 updateLyricScroll 逐字一致的 index 计算 */
function appIndex(lines, progress) {
  let index = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= progress) index = i;
    else break;
  }
  return index;
}

// ==================== 时间标签形态统计 ====================

/**
 * 把 LRC 里所有 [..] 标签按形态归类：
 * 正常是 mm:ss.ff（2~3 位小数）。出现 1 位 / 4 位以上小数时 parseLrc 的 frac 缩放会算错
 * （1 位按 /10 对，4 位以上仍按 /10 → 时间被放大 10~1000 倍）。
 */
function tagShapes(text) {
  const shapes = new Map();
  const re = /\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(text)) != null) {
    const tag = m[1];
    let key;
    if (!tag.includes(":")) key = "无冒号";
    else {
      const rest = tag.substring(tag.indexOf(":") + 1);
      const dot = rest.indexOf(".");
      if (dot < 0) key = "无小数点";
      else {
        const frac = rest.substring(dot + 1);
        key = `小数${frac.length}位` + (/^[0-9]+$/.test(frac) ? "" : "(含非数字)");
      }
    }
    if (!shapes.has(key)) shapes.set(key, { count: 0, sample: tag });
    shapes.get(key).count++;
  }
  return shapes;
}
const engine = await openDiagnostics(input);
const { invoke } = engine;
let examined = 0;
async function diagnose() {
  const SOURCES = selectSources(engine.sources, selection).map(source => source.id);
  const findings = [];

  for (const source of SOURCES) {
    console.log("");
    console.log("=".repeat(78));
    console.log(`【${source}】搜索「${KEYWORD}」`);
    let hits = [];
    try {
      const raw = await invoke("search", { source, keyword: KEYWORD, page: 1, size: 20 }, 20000);
      if (!raw.ok) throw new Error(raw.error || "search 失败");
      hits = JSON.parse(raw.value).list ?? [];
    } catch (e) {
      console.log("搜索失败");
      continue;
    }
    console.log(`   命中 ${hits.length} 首：${hits.slice(0, 6).map((s) => `${s.name}/${s.singer}`).join(" | ")}`);

    const exact = hits.filter((s) => String(s.name).trim() === KEYWORD);
    const targets = exact.length > 0 ? exact.slice(0, 2) : hits.slice(0, 1);
    if (targets.length === 0) {
      console.log("   ⚠️ 无可用命中");
      continue;
    }

    for (const hit of targets) {
      const song = {
        id: String(hit.id),
        name: String(hit.name ?? ""),
        singer: String(hit.singer ?? ""),
        album: String(hit.album ?? ""),
        picUrl: String(hit.picUrl ?? ""),
        interval: Number(hit.interval ?? hit.duration ?? 0),
      };
      if (hit.musicId != null) song.musicId = hit.musicId;
      console.log("");
      console.log(`── ${song.name} / ${song.singer} / ${song.album || "(无专辑)"}  id=${song.id} interval=${song.interval}s`);

      let lyricRes;
      try {
        lyricRes = await invoke("lyric", { source, song }, 25000);
      } catch (e) {
        console.log("未完成歌词请求");
        continue;
      }
      if (!lyricRes.ok) {
        console.log(`   ❌ lyric 返回失败：${lyricRes.error}（${lyricRes.costMs}ms）`);
        continue;
      }
      let obj;
      try {
        obj = JSON.parse(lyricRes.value);
      } catch {
        console.log("歌词接口返回格式异常");
        continue;
      }
      const text = String(obj.lyric ?? "");
      const tr = String(obj.translation ?? "");
      console.log(`   取词 ✅ ${lyricRes.costMs}ms  歌词 ${text.length} 字符 / 翻译 ${tr.length} 字符`);

      if (text.length === 0) {
        console.log("   ⚠️ 歌词文本为空 —— 这首歌在 app 里会显示「纯音乐，请欣赏」，不属于定位问题");
        findings.push({ source, song: song.id, kind: "空歌词" });
        continue;
      }

      // 换行形态
      const crlf = (text.match(/\r\n/g) || []).length;
      const lf = (text.match(/\n/g) || []).length;
      const crOnly = (text.match(/\r(?!\n)/g) || []).length;
      console.log(`   换行形态：\\n=${lf}  \\r\\n=${crlf}  单独\\r=${crOnly}`);

      // 标签形态
      const shapes = tagShapes(text);
      const shapeStr = [...shapes.entries()].map(([k, v]) => `${k}×${v.count}`).join("  ");
      console.log(`   标签形态：${shapeStr || "(无标签)"}`);


      // 解析（修复后的 parseLrc）
      skippedTags = [];
      const lines = parseLrc(text, tr);
      const oldLines = parseLrcOld(text, tr);
      const skipped = [...new Set(skippedTags)];
      if (skipped.length > 0) {
        console.log("跳过元数据标签", skipped.length);
      }
      console.log(`   parseLrc(修复后) → ${lines.length} 行（翻译对齐后 translation 非空 ${lines.filter((l) => l.translation).length} 行）`);
      console.log(`   parseLrc(修复前) → ${oldLines.length} 行`);
      if (lines.length === 0) {
        console.log("   ❌ parseLrc 解析出 0 行 → app 里会显示「纯音乐，请欣赏」");
        findings.push({ source, song: song.id, kind: "解析 0 行" });
        continue;
      }

      const fmt = (n) => (Number.isFinite(n) ? n.toFixed(2) : String(n));
      examined++;

      // 异常检查
      const bad = [];
      let nonMono = 0;
      let zeroTime = 0;
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i].time;
        if (!Number.isFinite(t)) bad.push(`第 ${i} 行时间非数字：${t}`);
        if (t === 0) zeroTime++;
        if (i > 0 && lines[i].time < lines[i - 1].time) {
          if (nonMono < 4) bad.push(`第 ${i} 行时间倒退：${lines[i - 1].time} → ${lines[i].time}`);
          nonMono++;
        }
      }
      const times = lines.map((l) => l.time);
      const maxT = Math.max(...times);
      const lastT = times[times.length - 1];
      const interval = song.interval > 0 ? song.interval : 0;
      console.log(`   时间范围：min=${fmt(Math.min(...times))}  max=${fmt(maxT)}  末行=${fmt(lastT)}${interval > 0 ? `  歌曲时长=${interval}s` : ""}`);
      console.log(`   时间为 0 的行：${zeroTime}  时间倒退处：${nonMono}`);
      if (bad.length > 0) for (const b of bad) console.log(`   ⚠️ ${b}`);
      if (interval > 0 && lastT > interval + 5) {
        console.log(`   ⚠️ 末行时间（${fmt(lastT)}）超出歌曲时长（${interval}s）${fmt(lastT - interval)}s → 进度永远追不上最后几行`);
        findings.push({ source, song: song.id, kind: `末行超时长 ${fmt(lastT - interval)}s` });
      }

      // 首行到第二行的间隔：太大就说明开头很长一段只有一行
      if (lines.length > 1) {
        const gap = lines[1].time - lines[0].time;
        console.log(`   首行→第 2 行间隔：${fmt(gap)}s`);
        if (gap > 8) {
          console.log(`   ⚠️ 第 2 行来得太晚（${fmt(gap)}s）→ 开头这段进度条在走但高亮只能停在第 1 行`);
          findings.push({ source, song: song.id, kind: `首行间隔 ${fmt(gap)}s` });
        }
      }

      // index 推进轨迹（app 的算法）：修复前 / 修复后对照
      const dur = Math.min(14400, interval > 0 ? interval : lastT + 5);
      const traceOf = (ls) => {
        const out = [];
        for (let p = 0; p <= Math.ceil(dur); p += 5) out.push(`${p}s→${appIndex(ls, p)}`);
        return out;
      };
      const oldTrace = traceOf(oldLines);
      const trace = traceOf(lines);
      console.log(`   index 轨迹(修复前)：${oldTrace.join(" ")}`);
      console.log(`   index 轨迹(修复后)：${trace.join(" ")}`);
      const oldStuck = oldTrace.filter((x) => x.endsWith("→0")).length;
      if (oldStuck >= 3) {
        console.log(`   ⚠️ 修复前：前 ${oldStuck * 5}s 内 index 恒为 0（高亮完全不动）→ 这就是「这首歌歌词不跟随」`);
        findings.push({ source, song: song.id, kind: `修复前 index 恒为 0（${oldStuck * 5}s）` });
      }
      const stuck = trace.filter((x) => x.endsWith("→0")).length;
      if (stuck >= 3) {
        console.log(`   ⚠️ 修复后：仍有前 ${stuck * 5}s index 为 0 —— 属于正常前奏（首行时间 ${fmt(lines[0].time)}s，第 2 行 ${fmt(lines[1] ? lines[1].time : 0)}s）`);
      }
      if (oldStuck >= 3 && stuck < 3) {
        console.log("   ✅ 修复生效：该歌词的 index 已能随进度推进");
      }
    }
  }

  console.log("");
  console.log("=".repeat(78));
  console.log("=== 体检结论 ===");
  if (examined === 0) {
    console.log("未取得可比较的时间轴");
    process.exitCode = 2;
  } else if (findings.length === 0) {
    console.log("已检查", examined, "首歌曲，时间轴未发现异常");
  } else {
    for (const f of findings) console.log(`⚠️ [${f.source}] id=${f.song}：${f.kind}`);
  }
}
try { await diagnose(); } finally { engine.close(); }
