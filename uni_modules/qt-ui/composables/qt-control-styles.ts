import type { QtSkin } from "../stores/theme";

export function qtControlTrackStyle(skin: QtSkin): string {
  return "background-color:" + skin.surfaceMuted + ";";
}

export function qtControlSurfaceStyle(skin: QtSkin): string {
  return "background-color:" + skin.surface + ";";
}

export function qtControlChoiceStyle(skin: QtSkin, selected: boolean): string {
  return (selected ? qtControlSurfaceStyle(skin) : "background-color:transparent;") + "border-color:" + (selected ? skin.border : "transparent") + ";";
}
