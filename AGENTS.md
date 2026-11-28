# qt-uniappx Local Rules

This directory is a UniAppX music application only.

## Framework and runtime

- Use Vue 3 Composition API, `.uvue` pages/components, UTS services, and Vapor mode.
- Do not add Vue 2, nvue, Vuex, `plus.*`, or legacy native plugin code.
- Use Pinia for global player/business state. Keep network access behind `services/http.ts`.
- Every request to the astral backend must carry the unified client system headers
  (`X-App-Ut` / `X-App-Version` / `X-Device` / `X-OS`), built once in `services/client-info.ts`.
  `services/http.ts` injects them for astral URLs only; raw `uni.request` call sites
  (`source-update.uts`, `uni_modules/qt-stat` reporters) must call `mergeClientHeaders()` /
  `applyClientHeaders()` themselves. Never add these headers to third-party or pre-signed
  upload requests — custom headers break signature/form validation and leak host info.
  Contract owner: astral `astral-common` → `com.astral.common.util.ClientHeaders`
  (documented in astral `COMPONENTS_GUIDE.md`).
- Put Android, iOS, and Harmony native behavior in UTS services with `#ifdef` comments where platform branches are required.
- Android audio playback must use AndroidX Media3 for every source and format, including music, cloud/public radio, and CCTV HLS. Do not route Android audio through `uni.createInnerAudioContext` or `android.media.MediaPlayer`; compile any non-Android fallback out of the Android build.
- HarmonyOS template restriction: `<sticky-section>` must contain exactly one direct `<sticky-header>` and one direct `<list-item v-for>` child. The app-harmony compile fails with `error: <sticky-section> must contain exactly one direct <sticky-header> and one direct <list-item v-for>.` on any extra direct `list-item` (empty state, skeleton, load-more) even though Android accepts it; keep those items as siblings of the section inside the same `<list-view>` (see `pages/daily/index.uvue`).
- Do not edit sibling projects while working in this directory.

## Qt UI module architecture

- `uni_modules/qt-ui` is the single UI library for the entire app. New UI components must be added there; do not create new app UI components under a root-level `components/` directory.
- UI components live under `uni_modules/qt-ui/components/<component-name>/<component-name>.uvue`.
- Shared UI behavior belongs in `uni_modules/qt-ui/composables/`; runtime theme/skin state belongs in `uni_modules/qt-ui/stores/`; UI-only services such as icon definitions belong in `uni_modules/qt-ui/services/`.
- Pages must import Qt UI components from `@/uni_modules/qt-ui/...`, not from old `@/components/...` paths.
- Before adding or changing UI, search `uni_modules/qt-ui/readme.md`, `uni_modules/qt-ui/docs/component-catalog.md`, and existing components. Reuse the closest component; extend its generic API if needed. Add a new component family only after documenting why existing families cannot cover the case. Do not copy private option, checkbox, switch, segmented, or selection-sheet implementations into pages.
- Selection state is `selectedIndex` / `selected` / `checked` / `modelValue`, rendered with `qtSelectionColor` (fixed light/dark red), not theme accent, checkmark suffixes, or “当前使用”. Long lists and horizontal groups must reveal the current selection on open, async content arrival, external selection changes, and font/window changes. Invalid IDs mean no selection. Success receipts, favorites, playing-track state, and route navigation are not setting selections.
- Use `qt-sheet` for ordinary sheet shells, `qt-option` for row/chip/card options, `qt-checkbox` for batch selection, `qt-switch` for booleans, and the existing action-sheet/segmented/sort/picker adapters. Keep special drawers, anchored popovers, forced-update/disclaimer states and their business contracts explicit; do not silently change placement or close permissions while deduplicating.
- Keep generic UI components separate from app-specific business adapters. A component may use app services only when it is intentionally a business UI component such as the player, notice, upgrade, or song-row components.
- The UI module uses `dcloudext.type: "component"` because `.uvue` files are component resources. If native platform capability is needed, add an optional `uni_modules/qt-ui/utssdk/` implementation; do not treat `.uvue` files as pure UTS native entry points.
- Design tokens: `uni.scss` SCSS variables resolve **only inside `uni.scss` itself**. Verified by a real HBuilderX build — the same `$var` written in a page/component `<style>` fails with ``[plugin:uni:app-uvue-css] ERROR: property value `$x` is not valid for `color` `` and that property is silently dropped (a non-existent variable produces the identical error, i.e. it is treated as a literal). So page/component styles must use literal values; `uni_modules/qt-ui/stores/theme.ts` is the place for runtime skins, wallpaper, and light/dark state.
- All responsive UI components must use the shared layout helper at `uni_modules/qt-ui/composables/use-qt-layout.ts`. Components must handle compact and wide layouts internally, not only at the page level.
- All pages must use `qt-page-frame` from `uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue`; immersive media pages may pass `:full-width="true"`.
- Responsive breakpoints are centralized in `use-qt-layout.ts`: `compact <600`, `medium 600–899`, `wide 900–1279`, `desktop ≥1280`. `isWide` is `width >= 900 || (landscape && width >= 600)`; do not revive the legacy `720px` breakpoint. Use `use-qt-widths.ts` content kinds and runtime-calculated pixel widths rather than page-local max-width math.

## Vapor / UVue CSS restrictions

- Avoid descendant, child, sibling, and complex combined selectors. Do not write selectors such as `.parent .child`, `.parent > .child`, or `.item:last-child`.
- Bind state classes directly to the target node, for example `qt-button-label-sm`, `footer-button-left`, or `as-sheet-wide`.
- Do not use `max-width: 100%`; calculate the final width in script and bind `width: Npx` through an inline style.
- Prefer one flat class per rule. Split grouped selectors when Vapor CSS parsing is uncertain.
- Verified unavailable in Vapor: `aria-label` / `aria-role` are rejected on built-in elements — `warn: Property 'aria-label' is not supported on '<view>'` and the same for `<text>`; the attribute is dropped. Custom components (e.g. `QtIcon`) do not warn because they simply receive unknown props, but that produces no real accessibility semantics. Do not add `aria-*` expecting screen-reader support; there is currently no accessibility-label API in this mode.
- Do not add `linear-gradient`, `backdrop-filter`, CSS variables, or other Web-only CSS unless it has been verified in the uni-app x CSS documentation and in a real HBuilderX build.
- **`border-width` alone paints nothing**: Vapor's `border-style` default is `none`, so every `border-width` / `border-<side>-width` declaration needs a matching `border-style: solid` (or `border-<side>-style: solid`). `border-color` defaults to `#000000`, so add the style only when that side genuinely has a color — otherwise you get a black border. The color often comes from an inline computed binding (`groupStyle`, `cardStyle`, `cellStyle`, `railStyle`, `skinOptionStyle`), so check the binding before adding. `border-width: 0` declarations (e.g. `.cell-no-border`) need no style.
- **Text styles do not inherit**: app-uvue isolates parent and child component properties, so `font-size` / `color` / `font-weight` written on a `<view>` never reach a child `<text>` — the text silently falls back to the css reset (`font-size: 16px`, `color: #000000`). Put every text property on the `<text>` node itself (inline style or its own class). This bit the karaoke lyric line: `karaokeWrapStyle()` set `font-size` on the `.lrc-karaoke` `<view>`, so each word `<text>` rendered at the 16px default and looked smaller than ordinary lyric lines. The official wording is 「样式不继承」 in <https://doc.dcloud.net.cn/uni-app-x/css/>; `inherit` / `unset` are also unsupported.
- Use `rpx` for component dimensions and calculated `px` for window-dependent widths.
- Use `<image>` plus a separate overlay `<view>` for wallpapers instead of CSS `background-image` when cross-platform behavior matters.

## Validation

- Run `npm run check` after adding or moving `.uvue` components.
- `npm run check` chains the static gates: `.uvue` structure + icon 一致性（`check-uvue`）、toast 出口（`check-toast`）、
  听歌统计存档与口径（`check-listen-archive` / `check:listen-stats`）、**首次启动免责声明判定（`check:disclaimer`）**、
  不喜欢规则跨端一致（`check:dislike`）。改这些模块的判定逻辑时，先在对应 `tools/check-*.mjs` 里补一条用例。
- Run a real HBuilderX Android or iOS build before considering a UI/CSS change complete; the static checker does not replace Vapor CSS compilation.
- Check both a compact viewport and a wide viewport, including the wide behavior of sheets/drawers, sidebars, player controls, list rows, home cards, search rows, settings cells, and content containers.
- After changing page orientation or wide-screen layout, rebuild/reinstall the custom base or app package before judging the emulator result; a hot reload may preserve the previous orientation and layout cache.
- Keep `uni_modules/qt-ui/docs/design.md` and `uni_modules/qt-ui/readme.md` updated when changing the UI module structure or public component API.
