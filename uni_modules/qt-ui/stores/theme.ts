import { reactive } from "vue";

const THEME_V2_KEY = "qt-ui-theme-v2";
const LEGACY_THEME_KEY = "qt-theme-dark";
const LEGACY_SKIN_KEY = "qt-ui-skin";

export type QtThemeMode = "system" | "light" | "dark";
export type QtCardStyle = "flat" | "outlined";
export type QtAccentStyle = "skin" | "mono" | "crimson" | "brass";
export type QtCoverRadius = "sharp" | "soft";
export type QtWallpaperOpacity = "light" | "medium" | "strong";

export type QtSkin = {
  id: string;
  name: string;
  description: string;
  accent: string;
  onAccent: string;
  accentSoft: string;
  background: string;
  surface: string;
  surfaceStrong: string;
  surfaceMuted: string;
  surfaceInset: string;
  sheetSurface: string;
  tabSurface: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  icon: string;
  iconMuted: string;
  border: string;
  divider: string;
  overlay: string;
  scrim: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  placeholder: string;
  coverPlaceholder: string;
  shadow: string;
  mediaText: string;
  mediaMuted: string;
  mediaSurface: string;
  mediaBorder: string;
  mediaScrim: string;
  mediaControl: string;
  backgroundImage: string;
};

/** The compact player's cover and lyric views share this neutral material environment. */
export type QtTurntablePalette = { surface: string; text: string; muted: string; rail: string };
export function turntablePalette(skin: QtSkin, dark: boolean): QtTurntablePalette {
  return {
    surface: dark ? skin.background : "#dfe3eb",
    text: dark ? skin.text : "#535c68",
    muted: dark ? skin.textMuted : "#5d6673",
    rail: dark ? skin.border : "rgba(83,92,104,0.18)",
  };
}

export type QtSkinPreset = {
  id: string;
  name: string;
  description: string;
  light: QtSkin;
  dark: QtSkin;
};

/**
 * 给 #RRGGBB 颜色按指定不透明度生成 rgba 串（accentSoft 等“强调色弱化底”用）。
 * 非 hex 输入（自定义皮肤可能配 rgba/非法值）时退回中性弱化底，保证可读性。
 */
function withAlpha(color: string, alpha: number): string {
  if (color.length == 7 && color.charAt(0) == "#") {
    let ok = true;
    const rgb: number[] = [];
    for (let ch = 1; ch < 7; ch += 2) {
      const hi = hexVal(color.charAt(ch));
      const lo = hexVal(color.charAt(ch + 1));
      if (hi < 0 || lo < 0) { ok = false; break; }
      rgb.push(hi * 16 + lo);
    }
    if (ok) {
      const a = Math.round(alpha * 100) / 100;
      return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + a + ")";
    }
  }
  return "rgba(25,29,38,0.06)";
}

function hexVal(c: string): number {
  const code = c.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

function parseHexRgb(color: string): number[] | null {
  if (color.length != 7 || color.charAt(0) != "#") return null;
  const rgb: number[] = [];
  for (let ch = 1; ch < 7; ch += 2) {
    const hi = hexVal(color.charAt(ch));
    const lo = hexVal(color.charAt(ch + 1));
    if (hi < 0 || lo < 0) return null;
    rgb.push(hi * 16 + lo);
  }
  return rgb;
}

function contrastOnAccent(accent: string, dark: boolean): string {
  const rgb = parseHexRgb(accent);
  if (rgb == null) return dark ? "#151820" : "#ffffff";
  const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return luma >= 0.60 ? "#121316" : "#f7f5f0";
}

function rewriteRgbaAlpha(color: string, alpha: number): string {
  const trimmed = color.trim();
  const match = /^rgba?\(([^)]*)\)$/i.exec(trimmed);
  if (match == null) return withAlpha(trimmed, alpha);
  const parts = match[1].split(",");
  if (parts.length < 3) return color;
  const rounded = Math.round(alpha * 100) / 100;
  return "rgba(" + parts[0].trim() + "," + parts[1].trim() + "," + parts[2].trim() + "," + rounded + ")";
}

function isWarmTone(background: string): boolean {
  const rgb = parseHexRgb(background);
  if (rgb == null) return false;
  return rgb[0] >= rgb[2] + 3;
}

function makeSkin(
  id: string,
  name: string,
  description: string,
  dark: boolean,
  accent: string,
  background: string,
  surface: string,
  surfaceStrong: string,
  text: string,
  textMuted: string,
  border: string,
  overlay: string,
  tabSurface: string,
): QtSkin {
  const warm = isWarmTone(background);
  return {
    id, name, description, accent,
    onAccent: contrastOnAccent(accent, dark),
    accentSoft: withAlpha(accent, dark ? 0.20 : 0.12),
    background, surface, surfaceStrong,
    surfaceMuted: dark ? (warm ? "rgba(243,241,236,0.07)" : "rgba(255,255,255,0.07)") : (warm ? "rgba(24,23,21,0.05)" : "rgba(25,29,38,0.04)"),
    surfaceInset: dark ? "rgba(0,0,0,0.26)" : (warm ? "rgba(24,23,21,0.04)" : "rgba(25,29,38,0.05)"),
    sheetSurface: dark ? (warm ? "#1b1c22" : "#202532") : (warm ? "#fcfbf8" : "#ffffff"),
    tabSurface,
    text, textMuted,
    textSubtle: dark ? (warm ? "#6e6c67" : "#7f8798") : (warm ? "#9c978e" : "#969dad"),
    icon: text, iconMuted: textMuted, border,
    divider: dark ? (warm ? "rgba(243,241,236,0.07)" : "rgba(255,255,255,0.08)") : (warm ? "rgba(24,23,21,0.07)" : "rgba(25,29,38,0.07)"),
    overlay,
    scrim: dark ? "rgba(0,0,0,0.66)" : "rgba(17,20,28,0.50)",
    danger: dark ? "#e56a6f" : "#c43b41",
    dangerSoft: dark ? "rgba(229,106,111,0.16)" : "#fbf0f0",
    success: dark ? "#55cf91" : "#218b58",
    successSoft: dark ? "rgba(85,207,145,0.16)" : "#e9f8ef",
    warning: dark ? "#e5b55c" : "#a36818",
    warningSoft: dark ? "rgba(229,181,92,0.16)" : "#fbf4e2",
    placeholder: dark ? (warm ? "#76736c" : "#71798b") : (warm ? "#9c978e" : "#9aa1b0"),
    coverPlaceholder: dark ? (warm ? "#232630" : "#292e3b") : (warm ? "#e5e0d6" : "#e5e7ec"),
    shadow: dark ? "rgba(0,0,0,0.34)" : "rgba(24,23,21,0.14)",
    mediaText: "#ffffff", mediaMuted: "rgba(255,255,255,0.70)",
    mediaSurface: "rgba(16,18,24,0.68)", mediaBorder: "rgba(255,255,255,0.14)",
    mediaScrim: "rgba(0,0,0,0.52)", mediaControl: "rgba(255,255,255,0.18)",
    backgroundImage: "",
  };
}

const LINEN_LIGHT = makeSkin("linen", "Linen", "暖纸画册与哑光绛红", false, "#c43b41", "#f4f1ea", "#fcfbf8", "rgba(255,254,251,0.98)", "#181715", "#76726a", "rgba(24,23,21,0.09)", "rgba(244,241,234,0.76)", "#fcfbf8");
const LINEN_DARK = makeSkin("linen", "Linen", "暖纸画册与哑光绛红", true, "#d64e54", "#0e0f12", "rgba(23,25,31,0.94)", "rgba(30,33,41,0.97)", "#f3f1ec", "#9a968e", "rgba(243,241,236,0.10)", "rgba(14,15,18,0.72)", "#17191f");
const OBSIDIAN_LIGHT = makeSkin("obsidian", "Obsidian", "静奢墨韵与暖白反色", false, "#181715", "#f4f1ea", "#fcfbf8", "rgba(255,254,251,0.98)", "#181715", "#76726a", "rgba(24,23,21,0.09)", "rgba(244,241,234,0.76)", "#fcfbf8");
const OBSIDIAN_DARK = makeSkin("obsidian", "Obsidian", "静奢墨韵与暖白反色", true, "#f3f1ec", "#0e0f12", "rgba(23,25,31,0.94)", "rgba(30,33,41,0.97)", "#f3f1ec", "#9a968e", "rgba(243,241,236,0.10)", "rgba(14,15,18,0.72)", "#17191f");
const BRASS_LIGHT = makeSkin("brass", "Brass", "黑胶香槟金与温润胡桃", false, "#9b733e", "#f3efe6", "#fdfcf9", "rgba(253,252,249,0.98)", "#1d1914", "#7a7265", "rgba(29,25,20,0.09)", "rgba(243,239,230,0.76)", "#fdfcf9");
const BRASS_DARK = makeSkin("brass", "Brass", "黑胶香槟金与温润胡桃", true, "#d4a86a", "#100f0d", "rgba(27,25,22,0.94)", "rgba(36,33,29,0.97)", "#f4efe6", "#a0988b", "rgba(244,239,230,0.10)", "rgba(16,15,13,0.72)", "#1a1815");
const GRAPHITE_LIGHT = makeSkin("graphite", "Graphite", "冷灰石墨与清晰层次", false, "#c94048", "#eff0f3", "#ffffff", "rgba(255,255,255,0.97)", "#1d2028", "#6b7280", "rgba(29,32,40,0.09)", "rgba(239,240,243,0.76)", "#ffffff");
const GRAPHITE_DARK = makeSkin("graphite", "Graphite", "冷灰石墨与清晰层次", true, "#e35d64", "#11141c", "rgba(27,31,42,0.94)", "rgba(36,41,55,0.97)", "#f3f4f7", "#9fa6b5", "rgba(255,255,255,0.10)", "rgba(17,20,28,0.68)", "#161a23");
const CELADON_LIGHT = makeSkin("celadon", "Celadon", "青瓷宣纸与静谧松烟", false, "#38685f", "#eff3f0", "#fbfdfb", "rgba(251,253,251,0.98)", "#16201d", "#6a7974", "rgba(22,32,29,0.09)", "rgba(239,243,240,0.76)", "#fbfdfb");
const CELADON_DARK = makeSkin("celadon", "Celadon", "青瓷宣纸与静谧松烟", true, "#72afa2", "#0e1413", "rgba(23,33,31,0.94)", "rgba(31,44,41,0.97)", "#ecf3f0", "#96a8a3", "rgba(236,243,240,0.10)", "rgba(14,20,19,0.72)", "#151e1c");
const SLATE_LIGHT = makeSkin("slate", "Slate", "雾蓝石板与沉静钢灰", false, "#466185", "#eef1f5", "#fcfdfe", "rgba(252,253,254,0.98)", "#171e29", "#697485", "rgba(23,30,41,0.09)", "rgba(238,241,245,0.76)", "#fcfdfe");
const SLATE_DARK = makeSkin("slate", "Slate", "雾蓝石板与沉静钢灰", true, "#8ba9cc", "#0f1319", "rgba(24,31,41,0.94)", "rgba(33,42,55,0.97)", "#eef2f7", "#99a5b5", "rgba(238,242,247,0.10)", "rgba(15,19,25,0.72)", "#161c26");
const AURORA_LIGHT = makeSkin("aurora", "Aurora", "暮紫星雾与柔和微光", false, "#6456d6", "#f0eff8", "#ffffff", "rgba(255,255,255,0.96)", "#1e2030", "#71748c", "rgba(76,69,145,0.10)", "rgba(240,239,248,0.72)", "#ffffff");
const AURORA_DARK = makeSkin("aurora", "Aurora", "暮紫星雾与柔和微光", true, "#9c90f2", "#131220", "rgba(31,30,52,0.94)", "rgba(42,41,70,0.97)", "#f5f3ff", "#aaa6c2", "rgba(180,172,255,0.11)", "rgba(19,18,32,0.68)", "#19182b");
const OCEAN_LIGHT = makeSkin("ocean", "Ocean", "深海潮汐与清爽水面", false, "#1773b8", "#eff4f8", "#ffffff", "rgba(255,255,255,0.97)", "#16212b", "#6e7b88", "rgba(22,33,43,0.09)", "rgba(239,244,248,0.76)", "#ffffff");
const OCEAN_DARK = makeSkin("ocean", "Ocean", "深海潮汐与清爽水面", true, "#62aee8", "#0e151d", "rgba(26,35,48,0.94)", "rgba(36,48,65,0.97)", "#eef3f8", "#a2aebb", "rgba(255,255,255,0.10)", "rgba(14,21,29,0.72)", "#151e29");
const FOREST_LIGHT = makeSkin("forest", "Forest", "松林绿意与自然晨雾", false, "#2a8255", "#eff5f0", "#ffffff", "rgba(255,255,255,0.97)", "#14211a", "#6d7d72", "rgba(20,33,26,0.09)", "rgba(239,245,240,0.76)", "#ffffff");
const FOREST_DARK = makeSkin("forest", "Forest", "松林绿意与自然晨雾", true, "#5bc28c", "#0e1611", "rgba(25,38,31,0.94)", "rgba(35,51,42,0.97)", "#ecf5ef", "#9fb2a6", "rgba(255,255,255,0.10)", "rgba(14,22,17,0.72)", "#152019");
const SUNSET_LIGHT = makeSkin("sunset", "Sunset", "暖砂落日与陶土余晖", false, "#c25f24", "#f8f1ea", "#fdfaf6", "rgba(255,253,250,0.98)", "#241a12", "#7d7266", "rgba(36,26,18,0.09)", "rgba(248,241,234,0.76)", "#fdfaf6");
const SUNSET_DARK = makeSkin("sunset", "Sunset", "暖砂落日与陶土余晖", true, "#e89658", "#18120f", "rgba(40,31,26,0.94)", "rgba(52,41,34,0.97)", "#f8f1ea", "#b3a69a", "rgba(255,255,255,0.10)", "rgba(24,18,15,0.72)", "#201814");
const BLOSSOM_LIGHT = makeSkin("blossom", "Blossom", "淡樱宣纸与柔粉春日", false, "#c44776", "#f9f0f4", "#fdfafb", "rgba(255,253,254,0.98)", "#241520", "#7f6d79", "rgba(36,21,32,0.09)", "rgba(249,240,244,0.76)", "#fdfafb");
const BLOSSOM_DARK = makeSkin("blossom", "Blossom", "淡樱宣纸与柔粉春日", true, "#ec82aa", "#181016", "rgba(41,29,37,0.94)", "rgba(54,39,49,0.97)", "#f9edf3", "#b5a1ad", "rgba(255,255,255,0.10)", "rgba(24,16,22,0.72)", "#21161e");

export const QT_SKINS: QtSkinPreset[] = [
  { id: "linen", name: "Linen", description: "暖纸画册与哑光绛红", light: LINEN_LIGHT, dark: LINEN_DARK },
  { id: "obsidian", name: "Obsidian", description: "静奢墨韵与暖白反色", light: OBSIDIAN_LIGHT, dark: OBSIDIAN_DARK },
  { id: "brass", name: "Brass", description: "黑胶香槟金与温润胡桃", light: BRASS_LIGHT, dark: BRASS_DARK },
  { id: "graphite", name: "Graphite", description: "冷灰石墨与清晰层次", light: GRAPHITE_LIGHT, dark: GRAPHITE_DARK },
  { id: "celadon", name: "Celadon", description: "青瓷宣纸与静谧松烟", light: CELADON_LIGHT, dark: CELADON_DARK },
  { id: "slate", name: "Slate", description: "雾蓝石板与沉静钢灰", light: SLATE_LIGHT, dark: SLATE_DARK },
  { id: "aurora", name: "Aurora", description: "暮紫星雾与柔和微光", light: AURORA_LIGHT, dark: AURORA_DARK },
  { id: "ocean", name: "Ocean", description: "深海潮汐与清爽水面", light: OCEAN_LIGHT, dark: OCEAN_DARK },
  { id: "forest", name: "Forest", description: "松林绿意与自然晨雾", light: FOREST_LIGHT, dark: FOREST_DARK },
  { id: "sunset", name: "Sunset", description: "暖砂落日与陶土余晖", light: SUNSET_LIGHT, dark: SUNSET_DARK },
  { id: "blossom", name: "Blossom", description: "淡樱宣纸与柔粉春日", light: BLOSSOM_LIGHT, dark: BLOSSOM_DARK },
];

function hasPreset(id: string): boolean {
  for (let i = 0; i < QT_SKINS.length; i++) if (QT_SKINS[i].id == id) return true;
  return false;
}

function cloneSkin(source: QtSkin): QtSkin {
  return { ...source } as QtSkin;
}

function presetFor(id: string): QtSkinPreset {
  for (let i = 0; i < QT_SKINS.length; i++) if (QT_SKINS[i].id == id) return QT_SKINS[i];
  return QT_SKINS[0];
}

function validString(value: any, fallback: string): string {
  return typeof value == "string" && value.length > 0 ? value : fallback;
}

function validOptionalString(value: any, fallback: string): string {
  return typeof value == "string" ? value : fallback;
}

function validatedCustomSkin(value: any, fallback: QtSkin): QtSkin | null {
  if (value == null || typeof value != "object") return null;
  const result = cloneSkin(fallback);
  result.id = "custom";
  result.name = validString(value.name, "Custom");
  result.description = validString(value.description, "由你定义的专属皮肤");
  result.accent = validString(value.accent, fallback.accent);
  result.onAccent = validString(value.onAccent, fallback.onAccent);
  result.accentSoft = validString(value.accentSoft, fallback.accentSoft);
  result.background = validString(value.background, fallback.background);
  result.surface = validString(value.surface, fallback.surface);
  result.surfaceStrong = validString(value.surfaceStrong, fallback.surfaceStrong);
  result.surfaceMuted = validString(value.surfaceMuted, fallback.surfaceMuted);
  result.surfaceInset = validString(value.surfaceInset, fallback.surfaceInset);
  result.sheetSurface = validString(value.sheetSurface, fallback.sheetSurface);
  result.tabSurface = validString(value.tabSurface, fallback.tabSurface);
  result.text = validString(value.text, fallback.text);
  result.textMuted = validString(value.textMuted, fallback.textMuted);
  result.textSubtle = validString(value.textSubtle, fallback.textSubtle);
  result.icon = validString(value.icon, fallback.icon);
  result.iconMuted = validString(value.iconMuted, fallback.iconMuted);
  result.border = validString(value.border, fallback.border);
  result.divider = validString(value.divider, fallback.divider);
  result.overlay = validString(value.overlay, fallback.overlay);
  result.scrim = validString(value.scrim, fallback.scrim);
  result.danger = validString(value.danger, fallback.danger);
  result.dangerSoft = validString(value.dangerSoft, fallback.dangerSoft);
  result.success = validString(value.success, fallback.success);
  result.successSoft = validString(value.successSoft, fallback.successSoft);
  result.warning = validString(value.warning, fallback.warning);
  result.warningSoft = validString(value.warningSoft, fallback.warningSoft);
  result.placeholder = validString(value.placeholder, fallback.placeholder);
  result.coverPlaceholder = validString(value.coverPlaceholder, fallback.coverPlaceholder);
  result.shadow = validString(value.shadow, fallback.shadow);
  result.mediaText = validString(value.mediaText, fallback.mediaText);
  result.mediaMuted = validString(value.mediaMuted, fallback.mediaMuted);
  result.mediaSurface = validString(value.mediaSurface, fallback.mediaSurface);
  result.mediaBorder = validString(value.mediaBorder, fallback.mediaBorder);
  result.mediaScrim = validString(value.mediaScrim, fallback.mediaScrim);
  result.mediaControl = validString(value.mediaControl, fallback.mediaControl);
  result.backgroundImage = "";
  return result;
}

type ThemePayload = {
  version: number;
  mode: QtThemeMode;
  skinId: string;
  backgroundImage: string;
  customSkin: QtSkin | null;
  cardStyle?: QtCardStyle;
  accentStyle?: QtAccentStyle;
  coverRadius?: QtCoverRadius;
  wallpaperOpacity?: QtWallpaperOpacity;
};

class ThemeStore {
  mode: QtThemeMode = "system";
  dark: boolean = false;
  followSystem: boolean = true;
  skinId: string = "linen";
  cardStyle: QtCardStyle = "flat";
  accentStyle: QtAccentStyle = "skin";
  coverRadius: QtCoverRadius = "sharp";
  wallpaperOpacity: QtWallpaperOpacity = "medium";
  backgroundImage: string = "";
  customSkin: QtSkin | null = null;
  skin: QtSkin = cloneSkin(LINEN_LIGHT);
  private appliedTheme: string = "";
  private systemDarkKnown: boolean = false;
  private lastSystemDark: boolean = false;

  init(): void {
    let loaded = false;
    try {
      const raw = uni.getStorageSync(THEME_V2_KEY) as string | null;
      if (raw != null && raw.length > 0) {
        const parsed = JSON.parse(raw) as any;
        if (parsed != null && parsed.version == 2) {
          this.loadPayload(parsed);
          loaded = true;
        }
      }
    } catch (_) {
      // 静默：存档读不出/解析失败走 migrateLegacy 迁移兜底
    }
    if (!loaded) this.migrateLegacy();
    this.syncSystemTheme();
    if (this.persist()) this.clearLegacy();
    this.setupThemeListener();
  }

  setMode(value: QtThemeMode): void {
    this.mode = value == "light" || value == "dark" ? value : "system";
    this.followSystem = this.mode == "system";
    if (this.mode != "system") this.dark = this.mode == "dark";
    this.syncSystemTheme();
    this.persist();
  }

  setDark(value: boolean): void {
    this.setMode(value ? "dark" : "light");
  }

  setFollowSystem(value: boolean): void {
    if (value) this.setMode("system");
    else this.setMode(this.dark ? "dark" : "light");
  }

  toggle(): void {
    this.setDark(!this.dark);
  }

  setSkin(id: string): void {
    const previousImage = this.backgroundImage;
    if (id == "custom" && this.customSkin != null) this.skinId = "custom";
    else this.skinId = presetFor(id).id;
    this.backgroundImage = previousImage;
    this.resolveSkin();
    this.persist();
  }

  setCardStyle(value: QtCardStyle): void {
    this.cardStyle = value == "outlined" ? "outlined" : "flat";
    this.persist();
  }

  setAccentStyle(value: QtAccentStyle): void {
    this.accentStyle = value == "mono" || value == "crimson" || value == "brass" ? value : "skin";
    this.resolveSkin();
    this.persist();
  }

  setCoverRadius(value: QtCoverRadius): void {
    this.coverRadius = value == "soft" ? "soft" : "sharp";
    this.persist();
  }

  setWallpaperOpacity(value: QtWallpaperOpacity): void {
    this.wallpaperOpacity = value == "light" || value == "strong" ? value : "medium";
    this.resolveSkin();
    this.persist();
  }

  setBackgroundImage(url: string): void {
    this.backgroundImage = url.trim();
    this.resolveSkin();
    this.persist();
  }

  setCustomSkin(
    name: string,
    accent: string,
    background: string,
    surface: string,
    text: string,
    textMuted: string,
    border: string,
    overlay: string,
  ): void {
    const base = this.resolvedBaseSkin();
    const custom = cloneSkin(base);
    custom.id = "custom";
    custom.name = name.length > 0 ? name : "Custom";
    custom.description = "由你定义的专属皮肤";
    custom.accent = validString(accent, base.accent);
    custom.onAccent = contrastOnAccent(custom.accent, this.dark);
    custom.accentSoft = withAlpha(custom.accent, this.dark ? 0.20 : 0.12);
    custom.background = validString(background, base.background);
    custom.surface = validString(surface, base.surface);
    custom.text = validString(text, base.text);
    custom.textMuted = validString(textMuted, base.textMuted);
    custom.border = validString(border, base.border);
    custom.overlay = validString(overlay, base.overlay);
    custom.backgroundImage = "";
    this.customSkin = custom;
    this.skinId = "custom";
    this.accentStyle = "skin";
    this.resolveSkin();
    this.persist();
  }

  resetSkin(): void {
    this.skinId = "linen";
    this.accentStyle = "skin";
    this.customSkin = null;
    this.resolveSkin();
    this.persist();
  }

  resetAll(): void {
    this.mode = "system";
    this.followSystem = true;
    this.skinId = "linen";
    this.cardStyle = "flat";
    this.accentStyle = "skin";
    this.coverRadius = "sharp";
    this.wallpaperOpacity = "medium";
    this.backgroundImage = "";
    this.customSkin = null;
    this.syncSystemTheme();
    this.persist();
  }

  syncSystemTheme(): void {
    if (this.mode == "system") {
      // 优先使用 onThemeChange 推送的系统主题；只有它还没推过时才回落到 getSystemInfoSync。
      // 注意字段名是 osTheme，不是 osThemeName——后者在任何 d.ts / 运行时 / dex 里都不存在，
      // 读出来恒为 undefined，这段回落分支等于从未生效过（死代码）。
      // osTheme 由 UTSAndroid.getOsTheme() → t6.q 提供，t6.q 在 Configuration 变化时会被
      // t6.b(String) 更新并派发 onThemeChange，所以它本身也是运行期实时的。
      if (this.systemDarkKnown) {
        this.dark = this.lastSystemDark;
      } else {
        try {
          const system = uni.getSystemInfoSync();
          const osTheme = system.osTheme as string | null;
          if (osTheme == "light" || osTheme == "dark") {
            this.systemDarkKnown = true;
            this.lastSystemDark = osTheme == "dark";
          }
          this.dark = this.lastSystemDark;
        } catch (_) {
          this.dark = false;
        }
      }
    } else {
      this.dark = this.mode == "dark";
    }
    this.followSystem = this.mode == "system";
    this.resolveSkin();
    this.applyAppTheme();
  }

  setupThemeListener(): void {
    try {
      uni.onThemeChange((result) => {
        const t = (result as any).theme as string | null;
        if (t != "light" && t != "dark") return;
        this.systemDarkKnown = true;
        this.lastSystemDark = t == "dark";
        if (this.mode == "system") {
          this.dark = this.lastSystemDark;
          this.resolveSkin();
          this.applyAppTheme();
        }
      });
    } catch (_) {
      // 静默：监听注册失败仅丢失系统主题实时跟随，重启后恢复
    }
  }

  applyAppTheme(): void {
    // system 模式交给原生层跟随系统（manifest defaultAppTheme=auto），显式模式才固定覆盖
    const target = this.mode == "system" ? "auto" : this.dark ? "dark" : "light";
    if (this.appliedTheme == target) return;
    try {
      uni.setAppTheme({ theme: target as 'auto' | 'light' | 'dark' });
      this.appliedTheme = target;
    } catch (_) {
      // 静默：设置失败不标记已应用，下次界面变化会重试
    }
  }

  private loadPayload(value: any): void {
    const savedMode = value.mode as string | null;
    this.mode = savedMode == "light" || savedMode == "dark" ? savedMode as QtThemeMode : "system";
    const savedId = value.skinId as string | null;
    if (savedId == "custom") this.skinId = "custom";
    else if (savedId != null && hasPreset(savedId)) this.skinId = savedId;
    else this.skinId = "linen";
    const savedCardStyle = value.cardStyle as string | null;
    this.cardStyle = savedCardStyle == "outlined" ? "outlined" : "flat";
    const savedAccentStyle = value.accentStyle as string | null;
    this.accentStyle = savedAccentStyle == "mono" || savedAccentStyle == "crimson" || savedAccentStyle == "brass" ? savedAccentStyle as QtAccentStyle : "skin";
    const savedCoverRadius = value.coverRadius as string | null;
    this.coverRadius = savedCoverRadius == "soft" ? "soft" : "sharp";
    const savedOpacity = value.wallpaperOpacity as string | null;
    this.wallpaperOpacity = savedOpacity == "light" || savedOpacity == "strong" ? savedOpacity as QtWallpaperOpacity : "medium";
    this.backgroundImage = validOptionalString(value.backgroundImage, "").trim();
    this.customSkin = validatedCustomSkin(value.customSkin, LINEN_LIGHT);
    if (this.skinId == "custom" && this.customSkin == null) this.skinId = "linen";
  }

  private migrateLegacy(): void {
    try {
      const legacyMode = uni.getStorageSync(LEGACY_THEME_KEY) as string | null;
      if (legacyMode == "light" || legacyMode == "dark") this.mode = legacyMode as QtThemeMode;
      else this.mode = "system";
    } catch (_) {
      this.mode = "system";
    }
    try {
      const rawSkin = uni.getStorageSync(LEGACY_SKIN_KEY) as string | null;
      if (rawSkin != null && rawSkin.length > 0) {
        const parsed = JSON.parse(rawSkin) as any;
        const legacyId = parsed.id as string | null;
        if (legacyId != null && hasPreset(legacyId)) this.skinId = legacyId;
        else if (legacyId == "custom") {
          this.customSkin = validatedCustomSkin(parsed, LINEN_LIGHT);
          if (this.customSkin != null) this.skinId = "custom";
        }
        this.backgroundImage = validOptionalString(parsed.backgroundImage, "").trim();
      }
    } catch (_) {
      // 静默：字段解析失败保持对应默认值
    }
  }

  private clearLegacy(): void {
    try {
      uni.removeStorageSync(LEGACY_THEME_KEY);
      uni.removeStorageSync(LEGACY_SKIN_KEY);
    } catch (_) {
      // 静默：旧键清不掉只占两个存储位，不影响新主题体系
    }
  }

  private resolvedBaseSkin(): QtSkin {
    if (this.skinId == "custom" && this.customSkin != null) return this.customSkin;
    const preset = presetFor(this.skinId);
    return this.dark ? preset.dark : preset.light;
  }

  private resolveSkin(): void {
    const resolved = cloneSkin(this.resolvedBaseSkin());
    if (this.accentStyle == "mono") {
      resolved.accent = this.dark ? "#f3f1ec" : "#181715";
      resolved.onAccent = this.dark ? "#121316" : "#f7f5f0";
      resolved.accentSoft = withAlpha(resolved.accent, this.dark ? 0.16 : 0.09);
    } else if (this.accentStyle == "crimson") {
      resolved.accent = this.dark ? "#d64e54" : "#c43b41";
      resolved.onAccent = "#ffffff";
      resolved.accentSoft = withAlpha(resolved.accent, this.dark ? 0.20 : 0.12);
    } else if (this.accentStyle == "brass") {
      resolved.accent = this.dark ? "#d4a86a" : "#9b733e";
      resolved.onAccent = this.dark ? "#15130f" : "#fbf9f5";
      resolved.accentSoft = withAlpha(resolved.accent, this.dark ? 0.20 : 0.12);
    }
    if (this.wallpaperOpacity == "light") {
      resolved.overlay = rewriteRgbaAlpha(resolved.overlay, this.dark ? 0.48 : 0.54);
    } else if (this.wallpaperOpacity == "strong") {
      resolved.overlay = rewriteRgbaAlpha(resolved.overlay, this.dark ? 0.86 : 0.88);
    }
    resolved.backgroundImage = this.backgroundImage;
    resolved.icon = resolved.text;
    resolved.iconMuted = resolved.textMuted;
    // 皮肤内容没变时不要替换 this.skin 对象：theme.skin 是全 app 覆盖面最大的
    // 响应式依赖（几乎所有 :style/:class 都读它的字段），换对象（哪怕内容相同）
    // 会作废全部 theme.skin.* 绑定并触发一次全量重算。App.uvue 的 onShow 每次
    // 回前台都会走 syncSystemTheme → resolveSkin，等于「每次回前台全 app 样式
    // 重算」。这里只减少无效更新，不能代替原生 input 的生命周期清理：
    // 5.34 input 挂载后的 80ms 样式定时器在卸载后仍会调 beginUpdateBatch，
    // 该问题由 services/native-input-lifecycle.ts 绑定控件生命周期处理。
    // tabBar 对齐是幂等的单次原生调用，保持每次都跑（与旧行为一致）。
    if (JSON.stringify(resolved) != JSON.stringify(this.skin)) {
      this.skin = resolved;
    }
    this.applyTabBar();
  }

  /** 让原生 tabBar 颜色跟随当前皮肤（accent 选中色 + 实色底），仅 tab 页生效，失败静默 */
  private applyTabBar(): void {
    try {
      uni.setTabBarStyle({
        color: this.skin.textMuted,
        selectedColor: this.skin.accent,
        backgroundColor: this.skin.tabSurface,
        borderStyle: this.dark ? "black" : "white",
        fail: (_: any) => {},
      } as any);
    } catch (_) {
      // 静默：原生 tabBar 样式设置失败不影响页面内容渲染
    }
  }

  private persist(): boolean {
    const payload: ThemePayload = {
      version: 2,
      mode: this.mode,
      skinId: this.skinId,
      backgroundImage: this.backgroundImage,
      customSkin: this.customSkin,
      cardStyle: this.cardStyle,
      accentStyle: this.accentStyle,
      coverRadius: this.coverRadius,
      wallpaperOpacity: this.wallpaperOpacity,
    };
    try {
      uni.setStorageSync(THEME_V2_KEY, JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }
}

export const theme = reactive(new ThemeStore());

/** 供页面取“强调色按指定不透明度弱化”的渐变/底色（accent 变化时随之联动） */
export function qtAccentRgba(skin: QtSkin, alpha: number): string {
  return withAlpha(skin.accent, alpha);
}

/** 供页面取“强调色上的文字/图标（onAccent）按指定不透明度弱化”的颜色 */
export function qtOnAccentRgba(skin: QtSkin, alpha: number): string {
  return withAlpha(skin.onAccent, alpha);
}

export function qtCoverRadiusPx(coverRadius?: QtCoverRadius | null, size: "sm" | "md" | "lg" = "md"): number {
  const soft = coverRadius == "soft";
  if (size == "sm") return soft ? 10 : 6;
  if (size == "lg") return soft ? 18 : 12;
  return soft ? 14 : 8;
}

export function qtCoverRadiusRpx(coverRadius?: QtCoverRadius | null, size: "sm" | "md" | "lg" = "md"): number {
  const soft = coverRadius == "soft";
  if (size == "sm") return soft ? 16 : 10;
  if (size == "lg") return soft ? 32 : 20;
  return soft ? 24 : 14;
}

export function useThemeStore(): ThemeStore {
  return theme;
}
