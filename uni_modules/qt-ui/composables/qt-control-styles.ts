import type { QtSkin } from "../stores/theme";

export function qtControlTrackStyle(skin: QtSkin): string {
  return "background-color:" + skin.surfaceMuted + ";";
}

export function qtControlSurfaceStyle(skin: QtSkin): string {
  return "background-color:" + skin.surface + ";box-shadow:0px 1px 3px " + skin.shadow + ";";
}

export function qtControlChoiceStyle(skin: QtSkin, selected: boolean): string {
  return (selected ? qtControlSurfaceStyle(skin) : "background-color:transparent;") + "border-color:transparent;";
}
