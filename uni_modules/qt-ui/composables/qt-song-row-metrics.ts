import { qtLayout, qtRpx } from "./use-qt-layout";
import { fontScale, qtFontValuePx } from "../stores/font-scale";
import { QT_TV_TOKENS } from "./qt-tv-tokens";

/** Virtual item and its rendered row must share one height, including large TV font tiers. */
export function qtSongRowHeightPx(): number {
  const layout = qtLayout();
  if (!layout.isTv) {
    const padding = layout.isWide ? 24 : qtRpx(40);
    const lineGap = layout.isWide ? 4 : qtRpx(8);
    const content = qtSongLineHeightPx(29, 17) + qtSongLineHeightPx(23, 14) + lineGap;
    return Math.max(layout.isWide ? 82 : qtRpx(128), content + padding);
  }
  const title = Math.ceil(qtFontValuePx(17) * 1.3);
  const meta = Math.ceil(qtFontValuePx(14) * 1.3);
  return Math.max(QT_TV_TOKENS.rowPx, title + meta + 18);
}
export function qtLocalRowHeightPx(): number {
  const layout = qtLayout();
  if (layout.isTv) return qtSongRowHeightPx();
  const padding = layout.isWide ? 24 : qtRpx(44);
  const lineGap = layout.isWide ? 4 : qtRpx(6);
  const content = qtSongLineHeightPx(28, 16) + qtSongLineHeightPx(23, 13) + lineGap;
  return Math.max(layout.isWide ? 73 : qtRpx(124), content + padding);
}
export function qtSongRowStyle(): string {
  return "height:" + qtSongRowHeightPx() + "px;flex-shrink:0;";
}
export function qtLocalRowStyle(): string {
  return "height:" + qtLocalRowHeightPx() + "px;flex-shrink:0;";
}
function qtSongLineHeightPx(baseRpx: number, widePx: number): number {
  const fontPx = qtLayout().isWide
    ? qtFontValuePx(widePx)
    : qtRpx(Math.round(baseRpx * fontScale.scale * 100) / 100);
  return Math.ceil(fontPx * 1.3);
}
export function qtSongLineStyle(baseRpx: number, widePx: number): string {
  return "line-height:" + qtSongLineHeightPx(baseRpx, widePx) + "px;";
}
/** Empty in touch mode: existing component and list-item CSS remain authoritative. */
export function qtTvSongRowStyle(): string {
  return qtLayout().isTv ? "height:" + qtSongRowHeightPx() + "px;" : "";
}
export function qtTvSongLineStyle(basePx: number): string {
  return qtLayout().isTv ? "line-height:" + Math.ceil(qtFontValuePx(basePx) * 1.3) + "px;" : "";
}
