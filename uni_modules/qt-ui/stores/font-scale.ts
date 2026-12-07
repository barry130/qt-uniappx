/**
 * 全局字号缩放 store（QT UI 库）。
 *
 * 背景（AGENTS.md 红线与 design.md §6.6 实测结论）：
 *  - Vapor 模式**禁 CSS 变量**，无法用根级变量做整页缩放；
 *  - app-uvue **文字样式不继承**，父 <view> 上的 font-size 不会传到子 <text>，
 *    且 render/inherit/unset 都不支持；
 *  - rpx = windowWidth / 750，是响应窗口宽度、**不响应**运行时状态。
 *
 * 因此全局字号只能走「每个 <text> 的内联 :style 绑定」。本 store 提供缩放开
 * （离散档位 很小/小/标准/大/很大），helper 把基准字号 x 倍率拼成内联字号样式串。
 *
 * 使用：页面 import { useFontScaleStore, qtFont }，把原本写死在类里的
 * font-size 改为内联绑定，例如：
 *   <text :style="'color:' + theme.skin.text + ';' + qtFont(25)">…</text>
 * 有 -wide px 覆盖的节点改用 qtFontDual（它内部按宽窄自动分支）：
 *   <text :style="qtFontDual(26, 15)">…</text>
 */
import { reactive } from "vue";
import { qtIsWide } from "@/uni_modules/qt-ui/composables/use-qt-layout";
import { logWarn } from "@/services/logger";

const FONT_SCALE_KEY = "qt-ui-font-scale";
const FONT_STYLE_KEY = "qt-ui-font-style";
const FONT_CUSTOM_SOURCE_KEY = "qt-ui-font-custom-source";
const FONT_CUSTOM_NAME_KEY = "qt-ui-font-custom-name";
const BUILTIN_FONT_FAMILY = "QtStudioSans";
const BUILTIN_FONT_SOURCE = "/static/fonts/qt-studio-sans.ttf";
const CUSTOM_FONT_FAMILY = "QtCustomFont";

export type QtFontTier = "tiny" | "small" | "normal" | "large" | "huge";
export type QtFontStyle = "studio" | "system" | "light" | "serif" | "custom";

export type QtFontTierPreset = {
  id: QtFontTier;
  name: string;
  description: string;
  scale: number;
};

export type QtFontStylePreset = {
  id: QtFontStyle;
  name: string;
  description: string;
  family: string;
  sampleFamily: string;
};

export const QT_FONT_STYLES: QtFontStylePreset[] = [
  { id: "studio", name: "雅致新黑", description: "内置静奢屏幕体", family: BUILTIN_FONT_FAMILY, sampleFamily: BUILTIN_FONT_FAMILY },
  { id: "system", name: "系统黑体", description: "设备默认无衬线", family: "", sampleFamily: "" },
  { id: "light", name: "轻盈细体", description: "通透现代感", family: "sans-serif-light", sampleFamily: "sans-serif-light" },
  { id: "serif", name: "雅致宋体", description: "纸感编辑部", family: "serif", sampleFamily: "serif" },
  { id: "custom", name: "自定义字体", description: "导入 TTF/OTF", family: CUSTOM_FONT_FAMILY, sampleFamily: CUSTOM_FONT_FAMILY },
];

const DEFAULT_FONT_STYLE: QtFontStyle = "studio";

/**
 * 离散档位（用户 2026-10-11 重定标：把原先的 1.15「大」提升为新的「标准」基准）。
 * 注意 scale = 1.0 已不再是标准档 —— 默认档是 normal(1.15)，所以
 * tools/verify-font-scale-args.mjs 那条「scale=1.0 与 class 原值逐位一致」的不变量
 * 仍然成立（helper 的数学没变），只是默认渲染相对改动前放大了 15%。
 */
export const QT_FONT_TIERS: QtFontTierPreset[] = [
  // description 固定 2 字：设置页 5 档平分一行，窄屏每格内容宽约 155px，
  // 「很大」档（1.5x）下 3 字描述（约 154px）会顶到换行，2 字留足余量
  { id: "tiny", name: "很小", description: "紧凑", scale: 0.85 },
  { id: "small", name: "小", description: "略小", scale: 1.0 },
  { id: "normal", name: "标准", description: "默认", scale: 1.15 },
  { id: "large", name: "大", description: "易读", scale: 1.3 },
  { id: "huge", name: "很大", description: "最大", scale: 1.5 },
];

/** 默认档位（normal = 1.15，用户重定标后的标准） */
const DEFAULT_TIER: QtFontTier = "normal";

function tierOf(id: string): QtFontTierPreset {
  for (let i = 0; i < QT_FONT_TIERS.length; i++) {
    if (QT_FONT_TIERS[i].id == id as QtFontTier) return QT_FONT_TIERS[i];
  }
  return defaultTier();
}

function defaultTier(): QtFontTierPreset {
  for (let i = 0; i < QT_FONT_TIERS.length; i++) {
    if (QT_FONT_TIERS[i].id == DEFAULT_TIER) return QT_FONT_TIERS[i];
  }
  return QT_FONT_TIERS[0];
}

function fontStyleOf(id: string): QtFontStylePreset {
  for (let i = 0; i < QT_FONT_STYLES.length; i++) {
    if (QT_FONT_STYLES[i].id == id as QtFontStyle) return QT_FONT_STYLES[i];
  }
  return QT_FONT_STYLES[0];
}

export function isValidFontSource(source: string): boolean {
  const clean = source.trim();
  if (clean.length == 0) return false;
  if (
    clean.indexOf("'") >= 0 ||
    clean.indexOf('"') >= 0 ||
    clean.indexOf(")") >= 0 ||
    clean.indexOf("\n") >= 0 ||
    clean.indexOf("\r") >= 0
  ) {
    return false;
  }
  if (clean.startsWith("https://") || clean.startsWith("http://")) return clean.length > 10;
  if (!clean.startsWith("/static/")) return false;
  return clean.indexOf("..") < 0 && clean.indexOf("\\") < 0 && clean.length > 8;
}

function inferFontName(source: string): string {
  let clean = source.trim();
  const queryAt = clean.indexOf("?");
  if (queryAt >= 0) clean = clean.substring(0, queryAt);
  const slashAt = clean.lastIndexOf("/");
  let tail = slashAt >= 0 ? clean.substring(slashAt + 1) : clean;
  const dotAt = tail.lastIndexOf(".");
  if (dotAt > 0) tail = tail.substring(0, dotAt);
  tail = tail.trim();
  if (tail.length == 0) return "自定义字体";
  return tail.length > 24 ? tail.substring(0, 24) : tail;
}

class FontScaleStore {
  /** 当前档位 id */
  tier: QtFontTier = DEFAULT_TIER;
  /** 当前倍率（1.15 = 标准；随 setTier 联动更新） */
  scale: number = defaultTier().scale;
  /** 当前字体风格 */
  fontStyle: QtFontStyle = DEFAULT_FONT_STYLE;
  /** 已保存的自定义字体路径（http(s) 或 /static/） */
  customFontSource: string = "";
  /** 自定义字体展示名 */
  customFontName: string = "";
  /** 内置默认字体是否已在当前会话 loadFontFace 成功（加载完成后再触发重绑） */
  builtinFontLoaded: boolean = false;
  /** 防止启动与回前台并发重复触发内置字体加载（避免 errCode 300001） */
  private builtinFontLoading: boolean = false;
  /** 自定义字体是否已在当前会话 loadFontFace 成功（鸿蒙需加载完成后再触发重绑） */
  customFontLoaded: boolean = false;
  /** 当前实际下发到 <text> 的单字族名；未注册内置/自定义字体或系统黑体时为空串 */
  fontFamily: string = "";
  /** Presentation-only; phone font tier remains the stored preference. */
  tv: boolean = false;

  init(): void {
    try {
      const saved = uni.getStorageSync(FONT_SCALE_KEY) as string | null;
      if (saved != null) this.setTier(saved as QtFontTier);
    } catch (_) {
      this.tier = DEFAULT_TIER;
      this.scale = defaultTier().scale;
    }
    try {
      const savedSource = uni.getStorageSync(FONT_CUSTOM_SOURCE_KEY) as string | null;
      if (savedSource != null && isValidFontSource(savedSource)) {
        this.customFontSource = savedSource.trim();
      }
      const savedName = uni.getStorageSync(FONT_CUSTOM_NAME_KEY) as string | null;
      if (savedName != null && savedName.trim().length > 0) {
        this.customFontName = savedName.trim();
      }
      const savedStyle = uni.getStorageSync(FONT_STYLE_KEY) as string | null;
      if (savedStyle != null) {
        this.fontStyle = fontStyleOf(savedStyle).id;
      }
    } catch (_) {
      this.fontStyle = DEFAULT_FONT_STYLE;
    }
    this.refreshFontFamily();
    if (this.fontStyle == "studio") {
      this.ensureBuiltinFontLoaded();
    }
    if (this.fontStyle == "custom" && this.customFontSource.length > 0) {
      this.loadCustomFont(this.customFontSource, this.customFontName);
    }
  }

  ensureBuiltinFontLoaded(): Promise<string> {
    if (this.builtinFontLoaded || this.builtinFontLoading) {
      return Promise.resolve("");
    }
    this.builtinFontLoading = true;
    return new Promise<string>((resolve) => {
      try {
        uni.loadFontFace({
          global: true,
          family: BUILTIN_FONT_FAMILY,
          source: "url('" + BUILTIN_FONT_SOURCE + "')",
          success: () => {
            this.builtinFontLoading = false;
            this.builtinFontLoaded = true;
            this.refreshFontFamily();
            resolve("");
          },
          fail: () => {
            this.builtinFontLoading = false;
            logWarn("FontScale", "内置字体加载失败: " + BUILTIN_FONT_SOURCE);
            resolve("内置字体加载失败");
          },
        });
      } catch (_) {
        this.builtinFontLoading = false;
        logWarn("FontScale", "当前运行环境不支持 loadFontFace");
        resolve("当前运行环境暂不支持加载内置字体");
      }
    });
  }

  setTier(value: QtFontTier): void {
    const preset = tierOf(value as string);
    this.tier = preset.id;
    this.scale = preset.scale;
    this.persist();
  }

  setFontStyle(value: QtFontStyle): void {
    const preset = fontStyleOf(value as string);
    this.fontStyle = preset.id;
    this.refreshFontFamily();
    this.persistStyle();
    if (this.fontStyle == "studio" && !this.builtinFontLoaded) {
      this.ensureBuiltinFontLoaded();
    }
    if (this.fontStyle == "custom" && this.customFontSource.length > 0 && !this.customFontLoaded) {
      this.loadCustomFont(this.customFontSource, this.customFontName);
    }
  }

  loadCustomFont(source: string, name?: string): Promise<string> {
    const clean = source.trim();
    if (!isValidFontSource(clean)) {
      return Promise.resolve("仅支持 http(s) URL 或不含 .. 的 /static/ TTF/OTF 路径");
    }
    const resolvedName = name != null && name.trim().length > 0 ? name.trim() : inferFontName(clean);
    return new Promise<string>((resolve) => {
      try {
        uni.loadFontFace({
          global: true,
          family: CUSTOM_FONT_FAMILY,
          source: "url('" + clean + "')",
          success: () => {
            this.customFontSource = clean;
            this.customFontName = resolvedName;
            this.customFontLoaded = true;
            this.fontStyle = "custom";
            this.refreshFontFamily();
            this.persistStyle();
            this.persistCustomFont();
            resolve("");
          },
          fail: () => {
            logWarn("FontScale", "自定义字体加载失败: " + clean);
            resolve("字体加载失败，请确认地址可访问且为 TTF/OTF 格式");
          },
        });
      } catch (_) {
        logWarn("FontScale", "当前运行环境不支持 loadFontFace");
        resolve("当前运行环境暂不支持动态加载自定义字体");
      }
    });
  }

  clearCustomFont(): void {
    this.customFontSource = "";
    this.customFontName = "";
    this.customFontLoaded = false;
    if (this.fontStyle == "custom") {
      this.fontStyle = DEFAULT_FONT_STYLE;
    }
    this.refreshFontFamily();
    this.persistStyle();
    this.persistCustomFont();
    if (this.fontStyle == "studio" && !this.builtinFontLoaded) {
      this.ensureBuiltinFontLoaded();
    }
  }

  resetAll(): void {
    this.tier = DEFAULT_TIER;
    this.scale = defaultTier().scale;
    this.fontStyle = DEFAULT_FONT_STYLE;
    this.customFontSource = "";
    this.customFontName = "";
    this.customFontLoaded = false;
    this.refreshFontFamily();
    this.persist();
    this.persistStyle();
    this.persistCustomFont();
    if (!this.builtinFontLoaded) {
      this.ensureBuiltinFontLoaded();
    }
  }

  private refreshFontFamily(): void {
    if (this.fontStyle == "studio") {
      this.fontFamily = this.builtinFontLoaded ? BUILTIN_FONT_FAMILY : "";
      return;
    }
    if (this.fontStyle == "custom") {
      this.fontFamily = this.customFontLoaded ? CUSTOM_FONT_FAMILY : "";
      return;
    }
    this.fontFamily = fontStyleOf(this.fontStyle).family;
  }

  private persist(): void {
    try {
      uni.setStorageSync(FONT_SCALE_KEY, this.tier);
    } catch (_) {
      logWarn("FontScale", "字号档位持久化失败（本次已生效，重启后回默认）");
    }
  }

  private persistStyle(): void {
    try {
      uni.setStorageSync(FONT_STYLE_KEY, this.fontStyle);
    } catch (_) {
      logWarn("FontScale", "字体风格持久化失败（本次已生效，重启后回默认）");
    }
  }

  private persistCustomFont(): void {
    try {
      uni.setStorageSync(FONT_CUSTOM_SOURCE_KEY, this.customFontSource);
      uni.setStorageSync(FONT_CUSTOM_NAME_KEY, this.customFontName);
    } catch (_) {
      logWarn("FontScale", "自定义字体路径持久化失败（本次已生效，重启后回默认）");
    }
  }
}

export const fontScale = reactive(new FontScaleStore());

export function useFontScaleStore(): FontScaleStore {
  return fontScale;
}
export function setQtTvFontPresentation(enabled: boolean): void { fontScale.tv = enabled; }
export function qtFontValuePx(basePx: number): number { return scaledPx(basePx); }

export function qtFontFamilyStyle(): string {
  const family = fontScale.fontFamily;
  return family != null && family.length > 0 ? "font-family:" + family + ";" : "";
}

/**
 * 生成「rpx 基准字号 x 全局倍率」的内联字号样式串（Vapor 只能这样逐节点绑）。
 * 有 -wide px 覆盖的节点不要用这个，改用 qtFontPx / qtFontRpx 手动分支。
 * @param baseRpx 设计稿上该节点的基准字号（rpx）
 */
export function qtFont(baseRpx: number): string {
  if (fontScale.tv) return qtFontPx(baseRpx / 2);
  return "font-size:" + scaledRpx(baseRpx) + "rpx;" + qtFontFamilyStyle();
}

/** 生成「px 基准字号 x 全局倍率」的内联字号样式串（宽屏 -wide 覆盖用） */
export function qtFontPx(basePx: number): string {
  return "font-size:" + scaledPx(basePx) + "px;" + qtFontFamilyStyle();
}
/** 生成「rpx 基准字号 x 全局倍率」的内联字号样式串（竖屏用，px 覆盖交给调用方分支） */
export function qtFontRpx(baseRpx: number): string {
  return qtFont(baseRpx);
}

/**
 * 宽屏双基准字号：紧凑用 rpx 基准、宽屏用 px 覆盖基准，各自乘全局倍率。
 *
 * 为什么必须有它：内联 :style 的优先级高于 class，一旦给 <text> 写了内联
 * font-size，原本靠 `-wide` class 做的宽屏 px 覆盖就整体失效了（宽屏会退回按
 * rpx 缩放的小字号，实测 40rpx 在宽屏只有 20px，而 -wide 要的是 28px）。
 * 所以凡是带 `-wide` 覆盖的节点，必须把两个基准一起交给本函数做分支。
 *
 * 为什么 isWide 不交给调用方传：布局对象是模块级单例（use-qt-layout.ts 的
 * `layout`），helper 内部直接读它与页面里的 `layout.isWide` 完全同源，还能让
 * 模板只写 `qtFontDual(30, 16)` —— 调用点不需要先 import 布局 composable，
 * 也不会出现「模板里那个 isWide 到底叫 layout 还是别的名字」的歧义。
 */
export function qtFontDual(baseRpx: number, widePx: number): string {
  return qtIsWide() ? qtFontPx(widePx) : qtFontRpx(baseRpx);
}

/** 宽屏双基准：两侧都用 px（宽屏 -wide 与紧凑基准同为 px 的节点） */
export function qtFontDualPx(basePx: number, widePx: number): string {
  return qtIsWide() ? qtFontPx(widePx) : qtFontPx(basePx);
}

/** 宽屏双基准：两侧都用 rpx（-wide 覆盖也是 rpx 的节点） */
export function qtFontDualRpx(baseRpx: number, wideRpx: number): string {
  return qtIsWide() ? qtFontRpx(wideRpx) : qtFontRpx(baseRpx);
}

function scaledRpx(baseRpx: number): number {
  return Math.round(baseRpx * fontScale.scale * 100) / 100;
}

/**
 * 宽屏最小字号（px）。
 *
 * 改造前宽屏有一批 9-10px 的辅助字号（平台角标、播放时间、角标数字），在 24 寸
 * 显示器上实测几乎不可读 —— 手机上 9px 能凑合是因为视距 25cm，桌面视距 60cm。
 * 这里做成**输出侧下限**而不是改每个调用点的参数：`-wide{font-size:10px}` 这类
 * class 里有几十处，逐个改参数会让 `tools/verify-font-scale-args.mjs`（它校验
 * helper 参数与 class 字号逐位一致）全线失败，而这个不变量本身是对的 —— 它保证的
 * 是「标准档渲染与改造前一致」，不该为了放宽字号被破坏。
 *
 * 只作用于 `qtIsWide()` 为真的分支：手机竖屏 9px 保持原样（那里的密度是真需求）。
 */
export const QT_MIN_WIDE_FONT_PX = 11;

function scaledPx(basePx: number): number {
  if (fontScale.tv) return Math.max(20, Math.round(basePx * fontScale.scale * 1.2 * 100) / 100);
  const v = Math.round(basePx * fontScale.scale * 100) / 100;
  if (qtIsWide() && v < QT_MIN_WIDE_FONT_PX) return QT_MIN_WIDE_FONT_PX;
  return v;
}
