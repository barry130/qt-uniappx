# Qt UI 组件目录与复用契约

> 新增或修改界面前，先查本目录、[模块说明](<../readme.md>)、[设计规范](<design.md>)和对应源码。已有能力优先复用；缺能力先扩公共族，再考虑新增族。页面不得复制选项、复选框、开关和选择弹层。

## TV 接入约定（2026-11-15）

TV 继续复用下方全部组件族。共享布局 `isTv` 控制字体/尺寸，页面不另造电视组件库；[use-qt-tv](<../composables/use-qt-tv.ts>) 提供模式与焦点公开API，[use-qt-tv-modal](<../composables/use-qt-tv-modal.ts>) 绑定专用弹层的真实panel和原关闭守卫。焦点青色与设置选中红色分别表达位置和状态。

`QtButton` 的 `wrap?: boolean` 使手机、宽屏和 TV 长标签自然换行，`fullWidth?: boolean` 使根横向伸展；歌曲行族的 `tvId?: string` 为重复歌曲传稳定出现项身份。`data-qt-tv-id` 在当前原生页内唯一，QtSegmented自行加入挂载实例uid。容器 `qt-tv-skip` 排除自身空点击，实际只读滚动容器 `qt-tv-scroll` 支持逐屏浏览；两者保留合法子项。

共享尺寸和键位规则见 [模块说明](<../readme.md>)、[设计规范](<design.md>) 与 [Android TV 集成](<../../../docs/TV_NATIVE_INTEGRATION.md>)。执行 `npm run check:tv` 不替代原检查链或原生设备验证。

## 1. 按场景选组件

收藏入口与页面标题统一为“我的收藏”，使用既有 `/pages/collection/index` 路由，包含自建与收藏的歌单。指向 `/pages/playlists/index` 的入口使用“歌单广场”；“新建歌单”“导入歌曲”等具体操作名称保持原意。

| 场景 | 首选 | 状态 / 事件 |
|---|---|---|
| 临时命令或单选列表 | qt-action-sheet / 全局 host | actions / selectedIndex；select(action,index)、close |
| 列表、短标签、选择卡片、下拉入口 | qt-option | label、description、selected、disabled、kind（row/chip/card/swatch/field/menu/segment）；field 内置箭头，可选 truncateLabel 单行省略、fitContent 按内容收紧宽度（均默认关闭）、compact 显式收紧字段高度 / 内边距 / 字号（默认关闭）、size=sm 缩小字段字号（默认 md，触控高度不变），menu 用于操作表，segment 为分段器选项；select；singleLine 完整单行标签；rowMinHeightPx 原生行高下限；labelAlign（left/center）标签在整行内居中；preview 插槽与 indicator 可选勾 |
| 多选 / 全选 | qt-checkbox；歌曲行已有选择态 | checked、disabled、size、indicator（默认 check，dot 兼容）；change(boolean) |
| 升降调调节 | qt-pitch-controls | visible、value(-12..12 整数)、supported；update:visible、change(integer)；原调0，实际服务与能力回读由页面负责 |
| 布尔设置 | qt-switch | modelValue、disabled；change(boolean)、update:modelValue |
| 单选分段 / 横向标签 | qt-segmented | list、modelValue、itemGap、scrollable、disabled；change、update:modelValue；选项复用 QtOption segment |
| 排序键 / 方向 | qt-sort-panel | sortKey、sortDesc，发出 select、desc。选择字段后显示方向，点默认顺序或再次点当前字段回到 none |
| 直接拖动卡片改顺序 | qt-reorder-list | items(id/disabled)、disabled；default slot 携带 id/index/handle；reorder(ids) 仅放手提交，active(boolean) 协调父滚动 |
| 单曲 / 批量收藏 | qt-playlist-picker | selectedIds、createPlaylist(name)；单曲 confirm，批量 toggle；两个独立实例 |
| 收藏中的重复版本 | qt-collect-choice-host | 分组多选；取消不提交，每组至少保留一个版本 |
| 普通弹层外壳 | qt-sheet | visible、title、subtitle、dismissible、footerFlush；可选 estimatedBodyHeight、footerHeight（px），contentKey、scrollIntoView、scrollId；close、update:visible、resize；default/footer slots，标题、footer 与底部安全区固定；可选 body 作用域插槽提供 height，供独立多列 / 虚拟列表管理正文 |
| 弹层内部滚动 | qt-popup-scroll | initialHeight 提供首帧内容估算，maxHeight 收窄高度，contentKey 触发重测，tvId / scrollIntoView 承接焦点和选中定位，resize 回传实测高度；仅内容溢出才滚动，面板最多占可用窗口高度 60% |
| 每日推荐 / 私人 FM 供给 | qt-recommendation-source-control | kind=daily/fm；两份来源独立；change(kind)；字段只显示来源名称，常规模式下方显示账号；compact（日推）只在异常时显示提示；同排右侧为调节图标与「管理」短标签的 QtButton ghost，labelWeight=normal，打开音源平台管理；下拉仅选来源，复用全局选择宿主 |
| 批量管理条 | qt-batch-bar | count / total，toggle / download / collect / enqueue / cancel。横排与纵排均用「加入队列」触发 enqueue |
| 歌曲列表常规操作条 | qt-song-list-actions | countText / secondaryLabel / secondaryIcon；secondary / play / select；歌单详情、每日新歌和每日推荐共用数量在左、操作在右的排列 |

`qt-song-list-actions` 提取歌单详情原有的数量、次要操作、播放全部和批量入口，避免三页维护不同尺寸与顺序。它是列表业务组合，复用 QtIcon、主题与字号；QtButton 不承载数量和整组排列，QtBatchBar 只负责进入选择后的批量操作，两者不替代此组合。按钮保留歌单详情的胶囊外观，外层扩大触控区域；宿主继续负责吸顶与选择态切换。

### 拖动顺序族的新增理由（2026-11-13）

`qt-sort-panel` 选择排序键和方向，不管理任意卡片的直接拖动、实测高度、触摸代次与临时预览；`qt-mini-player` 的拖动是单个浮球坐标和边缘吸附，不是列表持久顺序。因此新增无业务依赖的 `qt-reorder-list`，继续由既有 QtCard/QtSwitch/QtIcon 绘制平台内容，组件只接管几何和手势，保存留给页面及策略服务。完整组件 API 和已验证边界随实现同步，原生编译与设备触摸仍须独立验收。

### 统一状态

- 选中标红：浅色 `#d93c43`，深色 `#ff7378`，由 [selection](<../composables/selection.ts>) 提供，与可自定义的皮肤 accent 无关。普通选项不能拼 `✓`、`（当前）` 或“当前使用”；多选统一通过共享 `qt-checkbox` 的默认勾选图标展示，自定义 action color 不覆盖选中红。
- 成功回执、签名验证、签到、收藏、正在播放及路由导航是不同语义，保留原标识，不改成设置选择。
- 未知 ID / 越界 index 是无选中，不偷选第一项。动态音质清单若保留旧档，必须同步维护显示数组与值数组。
- 短标签 chip 的单行最小高度随当前字体同步；固定分行使用 [qtOptionChipWidthPx](<../composables/qt-option-metrics.ts>) 的真实 border-box 度量（无 leading/default slot），父行不得用小固定高度裁掉标签。手机等宽类别面板按最大标签和实时字体减少列数（最多三列）；宽屏分类浮层用 `qtOptionChipRows` 按内容宽度分行，普通字号保留原密度；不复制组件标签/padding常数。
- 不允许折行的横向标签使用 `singleLine=true` 和 `qtOptionChipWidthPx(label, true)`；预留加粗及字体差异，选中前后宽度不变，超宽由外部横向 scroll-view 承接。默认关闭，不改变普通列表或卡片的换行行为。
- 长清单打开、异步列表到货、外部选择变化、字号和窗口变化时自动露出选中项。横滚保真实内容宽与 `scroll-left`；原生纵滚使用 [useQtSelectionReveal](<../composables/use-qt-selection-reveal.ts>) 的实例唯一 ID / anchor、代次和卸载取消。
- 多选在打开或外部集合变化时定位首个列表顺序命中的选中项；用户点选不应每次抢走正在浏览的位置。
- 共享开关只接一次原业务更新：使用 `:model-value` + `@change`，或 `v-model`，不要同时双向绑定又调用反转函数。
- 普通下拉入口统一使用 `QtOption kind="field" size="sm"`，页面只保留布局，不复制边框、文字皮肤或下箭头。适用于音源音质、播放 / 下载设置、首页和推荐来源、FM 模式 / 场景、广播筛选、AI 配置及歌单导入；设置总览的直接选择项也使用字段，页面导航保持原入口。外观一致不等于等宽：短值用 `fitContent` 只按内容收紧宽度，长表单字段按需伸展；`compact` 仅由页面布局在密集设置行显式启用，首页音源切换器保持常规触控尺寸。标题与字段优先同行，放不下才换行，不强制上下排列。稳定 TV ID 放在实际字段上，可点击父行用 `qt-tv-skip` 排除重复焦点。保留长值换行与字段触控下限，紧凑来源入口可显式 `truncateLabel`。

### 弹层与服务

- QtSheet 的背景关闭层与面板必须为兄弟节点，外层只阻止事件传递；不能在面板祖先上直接绑定关闭，避免打开和切换弹层的点击被复用为关闭动作。关闭按钮、背景和遥控返回遵守 dismissible，隐藏实例不再发出关闭。播放页换源入口停止冒泡并延后到当前点击结束打开，离页 / 卸载作废待打开请求，连续点击合并；60% 限高和固定头尾不变。

- 按钮间距使用直接绑定到子项的 margin，不能写原生编译器不支持的 CSS `gap` / `row-gap` / `column-gap`，内联样式同样适用。可换行操作区同步补偿容器留白，不把本能放下一行的按钮挤成两行；TV 已算好的宽高预算不再叠加通用间距。

- 弹窗必须分为固定标题、滚动正文、固定底部操作：普通表单的取消 / 保存 / 确认 / 登录 / 安装放入 QtSheet 的 `#footer`；独立公告、更新、确认、免责声明、头像和引导外壳的标题和操作区放在 QtPopupScroll 外。按钮优先同行，宽度按内容决定，放不下才换行。固定操作、安全区、标题和正文共同计入 60% 上限，正文允许收缩；不要用内层定高 scroll-view 把固定区包回去。验证码发送、选项和列表行内操作仍保留上下文位置。2026-11-29 已同步相关表单及已有回归源码，仅人工核对，未运行测试、构建或设备验收。

- `qt-popup-scroll` 是 QtSheet 的内部正文滚动组件，也供不能改变关闭权限的公告、升级和确认框复用。它不提供遮罩或业务动作，使用明确的原生 `scroll-view` 高度，比较内容和实际视口，短内容禁用滚动及滚动条。QtSheet 的标题、footer 与安全区固定在滚动区外，中间正文使用剩余预算；QtActionSheet 直接共用该正文视口，并传入菜单正文估算和取消行预算，首帧不先占满高度上限。选中定位仍覆盖异步内容、字号和窗口变化。
- 默认插槽不得再嵌套普通纵向 scroll-view。来源 / 音质等独立多列可用 `#body="{ height }"`，将自管视口限制在传入的剩余高度内，标题与列内操作自行分区；该插槽替换默认 QtPopupScroll，不触发其 resize 回调或承接 scrollIntoView。普通调用继续用 default / footer。特殊播放队列使用独立外壳和单个虚拟列表，不再外套 QtPopupScroll。

- 普通 QtSheet：手机底部、宽屏居中；主题 surface/scrim，窗口高度与安全区限制。必须挂在覆盖整窗的页面 / frame 层，放在 list-view 后；不能嵌进仅有触发按钮高度的小祖先。
- `dismissible=false` 在发送 model 更新之前禁止关闭；业务 busy、安装中、权限与验证流程仍由业务适配器负责。普通共享壳当前是显隐挂载，不声称保留旧延时关闭动画。
- 歌单 picker 保留 `anchorTop` 输入兼容，但普通选择改为统一 Sheet，不再跟随该坐标弹出小 popover。单曲草稿打开时恢复，取消不提交歌曲；新建入口两种模式均可用，createPlaylist 成功返回新歌单后才清空名称。单曲新建自动选中草稿，batchMode 即时 toggle / 新建收藏。不得合并两个业务实例。
- 歌单分类保留专用锚定面板：宽屏在单行预览下方悬浮（全部分类入口同行靠右），手机标题栏下方打开，内部限定高度独立滚动；选中/点外部收起。复用 qt-option 和共享 chip 度量，不改用普通居中/底部 Sheet。
- 歌单导入的“平台 / 导入到”复用 `qt-option kind="field"`；目标歌单保留内联滚动面板，行选项使用 `kind="menu"`，继续按选中值定位并恢复 TV 触发器焦点。解析、导入和收藏复用 `qt-button`，页面只保留布局间距与 TV 内容宽度。
- 强制升级、不可关闭公告 / 免责声明、确认框、右侧详情抽屉及连续颜色 / 进度控件保留专门业务契约；不能为了共壳静默改变关闭权限、位置或按钮语义。
- [action-sheet 服务](<../../../services/action-sheet.ts>) 捕获请求清单快照；取消、替换或空请求会兑现旧 Promise `-1` 并清空可见状态；有效 pick 返回下标。requestId 令连续相同清单也重建定位。组件外部值改变可触发定位，但服务不宣称追踪未传入的新业务状态。
- 全局 action-sheet 在前台 frame 的完整 pane overlay 内挂载，内部 Sheet 使用局部定位；隐藏时卸载，释放播放栏隐藏计数。宿主按请求 ID 在隐藏、失去前台和卸载时取消自己的菜单，保留其他功能的新请求。推荐来源控件离页时同时作废等待中的打开与选择，返回后重新点击可用。
- [播放设置选项](<../../../services/player-setting-options.ts>) 统一倍速与睡眠清单。正数一律表示分钟，-1 表示“播放完当前歌曲后”，0 取消；运行时定时不持久化。选中由原 preset 判定，延时后无预设选中；剩余时间独立展示。

## 2. 完整组件清单

目录与真实组件文件由 `check:ui-selection` 校验，新增、删除或改名时必须同步更新。业务适配器的完整 props / events 以链接源码和设计章节为准，不能将相似外观当成相同业务。

| 组件 | 用途 / 复用边界 |
|---|---|
| [qt-option](<../components/qt-option/qt-option.uvue>) | row / chip / card / swatch / field / menu / segment，leading/default/trailing slot；field 自带下箭头，不重复传箭头 slot，truncateLabel 可限制长字段为单行省略，fitContent 可让字段按内容收紧，默认沿用宿主布局宽度；可选 rowMinHeightPx 将最小触控高度放在原生行根节点，文本留白内置 |
| [qt-sheet](<../components/qt-sheet/qt-sheet.uvue>) | 普通弹层、固定 header / footer、正文按需滚动、关闭权限；body(height) 插槽承载自管滚动 |
| [qt-header-menu](<../components/qt-header-menu/qt-header-menu.uvue>) | 顶栏三点菜单需要跟随按钮定位，普通 Sheet 的底部或居中定位不适合。复用 QtPopupScroll、QtOption 的 menu/sm 和 QtCheckbox。visible、actions、widePosition，选择后收起并发送 select(key) |
| [qt-popup-scroll](<../components/qt-popup-scroll/qt-popup-scroll.uvue>) | 无遮罩的弹层内部按需滚动；首帧高度估算与原生实测、60% 上限，保留特殊外壳和业务契约 |
| [qt-switch](<../components/qt-switch/qt-switch.uvue>) | 布尔设置，开启为固定选中红色实色轨道，关闭为不透明中性灰轨道；白色滑块左右移动，适配深浅色和 TV |
| [qt-checkbox](<../components/qt-checkbox/qt-checkbox.uvue>) | 默认选中显示红底白勾，未选中显示空环，显式 dot 仅兼容；保持 change 与点击隔离 |
| [qt-action-sheet](<../components/qt-action-sheet/qt-action-sheet.uvue>) | 支持标题下的可选 subtitle 和各操作的 SheetAction.description，保留单个滚动区、固定取消行、首帧菜单尺寸和多行标签 |
| [qt-action-sheet-host](<../components/qt-action-sheet-host/qt-action-sheet-host.uvue>) | 全局服务渲染出口；前台 frame 的整页 overlay，内部局部定位；按请求 ID 清理隐藏/卸载状态，保留页宿主不结算其他菜单 |
| [qt-app-update-host](<../components/qt-app-update-host/qt-app-update-host.uvue>) | 应用更新弹窗的框架层宿主；读 services/app-update.ts 状态渲染 qt-upgrade-popup，与播放条 / tab-bar 同层；可见期间不替换版本，关闭统一清全局状态 |
| [qt-segmented](<../components/qt-segmented/qt-segmented.uvue>) | 均分 / 横滚标签，真实几何揭示；选项复用 QtOption segment，整组可禁用 |
| [qt-source-switcher](<../components/qt-source-switcher/qt-source-switcher.uvue>) | 首页音源业务适配器，复用 QtOption field/sm 与全局 host；入口按内容收紧并设最大宽度，长值单行省略，菜单保留完整标签和当前值；注册表加载与 change 事件保持 |
| [qt-recommendation-source-control](<../components/qt-recommendation-source-control/qt-recommendation-source-control.uvue>) | 日推 / FM 的独立业务来源入口；kind=daily/fm，复用 Option / 全局 action-sheet，右侧 QtButton 直接打开音源平台管理；严格包能力、账号提示和失效快照取消；change(kind) |
| [qt-sort-panel](<../components/qt-sort-panel/qt-sort-panel.uvue>) | 排序键 / 方向，none 可取消 |
| [qt-reorder-list](<../components/qt-reorder-list/qt-reorder-list.uvue>) | 任意卡片直接拖动的几何 / 手势容器；按稳定条目 ID 在组件内测量变高行，布局未就绪时有界重试、临时跟手预览，放手仅发一次 reorder(ids)，取消不保存；active 协调父滚动；不持有业务策略 |
| [qt-playing-style-sheet](<../components/qt-playing-style-sheet/qt-playing-style-sheet.uvue>) | 播放风格业务适配器；复用 QtSheet / QtOption / QtButton，四风格与独立背景偏好、选图保存 |
| [qt-pitch-controls](<../components/qt-pitch-controls/qt-pitch-controls.uvue>) | 升降调展示控件；复用 QtSheet / QtButton，visible、value(-12..12)、supported；update:visible、change(整数)，原调为0；读服务和能力门控由页面处理，关闭后不发出change |
| [qt-sleep-timer](<../components/qt-sleep-timer/qt-sleep-timer.uvue>) | 睡眠定时业务适配器；visible、update:visible；复用 Sheet / Option / Button，读写 PlayerStore；自定义 1–720 分钟、加 10 分钟、停止或退出、当前曲后停止；有界滚动与选中定位，隐藏释放展示时钟 |
| [qt-list-filter](<../components/qt-list-filter/qt-list-filter.uvue>) | 本地列表文本过滤输入；modelValue / update:modelValue、placeholder；可选 autofocus（TV 不自动聚焦）、closable / close，用于右上角入口展开后的关闭；默认保持清除行为，数据过滤由宿主负责 |
| [qt-queue-save](<../components/qt-queue-save/qt-queue-save.uvue>) | 队列保存业务适配器；visible / update:visible；复用 QtPlaylistPicker，新建或选择已有歌单；打开时冻结曲目快照并校验账号代次，复用版本冲突选择 |
| [qt-podcast-bookmarks](<../components/qt-podcast-bookmarks/qt-podcast-bookmarks.uvue>) | 播客时间书签业务适配器；visible / update:visible、audioUrl；QtSheet / QtButton，按集持久化、备注、定位及前后跳转；挂在完整页面层 |
| [qt-playing-track](<../components/qt-playing-track/qt-playing-track.uvue>) | 播放歌曲标题、歌手、音源与收藏动作；compact/cover 提供歌词态小封面信息栏，普通态最多两行标题；宽度与字号由 playing-track-metrics 预算 |
| [qt-playback-source-sheet](<../components/qt-playback-source-sheet/qt-playback-source-sheet.uvue>) | 当前播放来源与音质业务适配器；复用 QtSheet / QtOption / Reveal，读取包的启用顺序与生效档位，区分本地/播客，仅发出选择事件 |
| [qt-focus-lyrics](<../components/qt-focus-lyrics/qt-focus-lyrics.uvue>) | 纯净模式为画廊式左对齐大字时间轴，以三条歌词为展示尺度；长句及双语自然换行、按实测高度定位，全曲可纵向浏览，停止浏览 4 秒后恢复跟随；律动保留原呈现；接收时间轴、配色、alignStart、sizeScale 歌词字号倍率与 active 页面前台状态（缺省开启），仅长按发出 copy；画廊使用页面已有完整歌词列表 |
| [qt-playlist-picker](<../components/qt-playlist-picker/qt-playlist-picker.uvue>) | 收藏目标，草稿 / 即时多选分离 |
| [qt-collect-choice-host](<../components/qt-collect-choice-host/qt-collect-choice-host.uvue>) | 收藏业务出口，复用 Sheet / Option / Checkbox / Button，展示新旧重复版本 |
| [qt-batch-bar](<../components/qt-batch-bar/qt-batch-bar.uvue>) | 批量动作，尺寸对齐宿主 |
| [qt-song-list-actions](<../components/qt-song-list-actions/qt-song-list-actions.uvue>) | countText / playLabel（可选） / secondaryLabel / secondaryIcon，发出 secondary / play / select。宿主指定筛选范围、按钮数量和空态 |
| [qt-local-row](<../components/qt-local-row/qt-local-row.uvue>) | 本地歌曲接受可选封面 `cover`，选择与播放 `current` 分离。根节点与列表宿主共用 `qtLocalRowStyle` 的明确行高，随字号变化。歌曲视图通过 `useQtFixedList` 只挂载可见范围。 |
| [qt-song-row](<../components/qt-song-row/qt-song-row.uvue>) | 歌曲行发出 play，inHistory 下移除发出 removeHistory，由历史页绑定歌曲并提供撤销。根节点与列表正文共用 qtSongRowStyle 行高，宿主留白单独计入步长 |
| [qt-song-row-lite](<../components/qt-song-row-lite/qt-song-row-lite.uvue>) | 轻行、平台签、选择事件与收藏 |
| [qt-confirm-host](<../components/qt-confirm-host/qt-confirm-host.uvue>) | 危险确认 true / false 服务 |
| [qt-first-run-disclaimer](<../components/qt-first-run-disclaimer/qt-first-run-disclaimer.uvue>) | 首启读秒门禁，非普通可取消 sheet |
| [qt-notice-splash](<../components/qt-notice-splash/qt-notice-splash.uvue>) | 公告关闭 / exit 与今日隐藏选择 |
| [qt-upgrade-popup](<../components/qt-upgrade-popup/qt-upgrade-popup.uvue>) | 升级专用居中外壳；窗口自适应长正文、固定操作区；复用 RichText / Button，保留强制模式与下载状态 |
| [qt-plugin-guide](<../components/qt-plugin-guide/qt-plugin-guide.uvue>) | 首次安装与旧版本迁移引导，按需进入插件中心或跳过 |
| [qt-plugin-install-sheet](<../components/qt-plugin-install-sheet/qt-plugin-install-sheet.uvue>) | 单平台安装确认、权限预览与安装中关闭锁 |
| [qt-plugin-routes](<../components/qt-plugin-routes/qt-plugin-routes.uvue>) | 平台线路启停、优先级、允许换源范围、HTTP 请求和歌词封面偏好 |
| [qt-listen-detail](<../components/qt-listen-detail/qt-listen-detail.uvue>) | 报告详情、trail、排序与每批 50 项 |
| [qt-page-frame](<../components/qt-page-frame/qt-page-frame.uvue>) | 页面宿主、顶栏多 active 音源标签；shell 高度与底部预留同快照；full-width 由页面独立处理安全区；backgroundColor 可指定沉浸页面首帧底色并跳过框架壁纸，默认主题底色；原生宿主 onResize 同步共享快照，托管工具窄屏返回先关闭当前 pane |
| [qt-side-nav](<../components/qt-side-nav/qt-side-nav.uvue>) | 路由 rail；64/96px，主入口与设置固定；切页/重挂/返回保留工具滚动位置，实际视口内不移动，越界按最近边缘露出；跟随能力/字号/窗口重测，隐藏回执隔离、卸载取消 |
| [qt-tab-bar](<../components/qt-tab-bar/qt-tab-bar.uvue>) | 底部路由导航、安全区让位。joined 将固定播放栏与 88rpx 横向导航合并底座。弹层和播放队列打开时隐藏导航，避免底部误触 |
| [qt-wide-workspace](<../components/qt-wide-workspace/qt-wide-workspace.uvue>) | 宽屏就地托管子页 |
| [qt-settings-overview](<../components/qt-settings-overview/qt-settings-overview.uvue>) | 设置总览业务导航；搜索入口默认收起，手机受控模式由宿主标题栏承载，宽屏右上角展开 qt-list-filter；成对支持 searchQuery / searchOpen 及更新事件，未传时本地管理；qt-option 结果显示所属页面，沿用权限与平台显隐 |
| [qt-profile-overview](<../components/qt-profile-overview/qt-profile-overview.uvue>) | 我的总览、签到与业务导航 |
| [qt-mini-player](<../components/qt-mini-player/qt-mini-player.uvue>) | 音乐与广播共用四模式迷你播放器（expandable / ball / bar / docked），above-tab 决定手机固定栏避让；歌曲固定栏三键，广播为播放/重试与停止且隐藏进度；封面、文字和控件按共享窗口绑定 px |
| [qt-player-bar](<../components/qt-player-bar/qt-player-bar.uvue>) | HD 播放栏；等宽两翼、中央原生进度、模式/队列常驻、歌曲代次守卫 |
| [qt-listening-player](<../components/qt-listening-player/qt-listening-player.uvue>) | 广播业务播放舞台；广播页使用 kind=broadcast，复用 QtButton / QtIcon / QtPageFrame 和现有状态机；FM 直接使用完整歌曲播放详情，旧 FM 路由仅重定向 |
| [qt-broadcast-bar](<../components/qt-broadcast-bar/qt-broadcast-bar.uvue>) | 宽屏固定模式与 TV 的直播控制条，仅台名、短状态、播放/暂停/重试和停止图标，复用 QtIcon / QtLoading；absolute 使用所在 frame/workspace 的局部坐标；弹层打开时隐藏，浮动模式由 qt-mini-player 承载 |
| [qt-playback-queue](<../components/qt-playback-queue/qt-playback-queue.uvue>) | frame / workspace 响应 queue 按需挂载，close 关闭。宽屏右下抽屉、窄屏底部面板。固定标题与首数、虚拟列表、单行自适应序号。支持搜索定位、调整顺序、移除撤销、保存歌单、去重和清理。手动浏览时切歌保持位置 |
| [qt-dlna-sheet](<../components/qt-dlna-sheet/qt-dlna-sheet.uvue>) | Android、HarmonyOS、iOS 普通 DLNA 设备搜索、选择、断开与切回本机；持续展示播放失败原因及换音质 / 音源建议，错误定位优先于设备选中项；业务适配器复用 qt-sheet / qt-option / qt-button，标题和操作固定、正文限高滚动 |
| [qt-local-mixes](<../components/qt-local-mixes/qt-local-mixes.uvue>) | 首页本地合辑与详情。保留卡片占位，封面按横向浏览范围逐步挂载 |
| [qt-home-discovery](<../components/qt-home-discovery/qt-home-discovery.uvue>) | 首页横向封面入口。shortcutIds 可选字符串数组，按顺序显示可用入口，空数组隐藏卡片。TV 和未传属性时沿用原十卡。复用收藏封面、已有列表和 FM/广播会话，媒体控制独立 |
| [qt-notice-bar](<../components/qt-notice-bar/qt-notice-bar.uvue>) | 横向公告展示 |
| [qt-notice-card](<../components/qt-notice-card/qt-notice-card.uvue>) | 公告卡片 |
| [qt-feedback-card](<../components/qt-feedback-card/qt-feedback-card.uvue>) | 反馈卡片 |
| [qt-rich-text](<../components/qt-rich-text/qt-rich-text.uvue>) | 原生富文本显示 |
| [qt-marquee](<../components/qt-marquee/qt-marquee.uvue>) | 单文本自然贴文，仅实际文字超出可用宽度时无缝循环；循环间距只属于副本，短文字保持静止，重测及隐藏先清除旧动画与副本 |
| [qt-button](<../components/qt-button/qt-button.uvue>) | action 按钮，primary（实心主色 CTA）/secondary/ghost/outline/danger；label、icon、size、disabled、wrap、fullWidth；字体参与最小高度计算，空 label 支持纯图标 |
| [qt-card](<../components/qt-card/qt-card.uvue>) | 主题卡片；手机 32rpx / 宽屏 20px 内边距，圆角 24rpx / 12px；default / muted 不画描边（2026-12-01），outline 只描边不铺底；标题、说明按字体倍率展示 |
| [qt-icon](<../components/qt-icon/qt-icon.uvue>) | 全站图标出口；默认 skin.iconMuted、2px 描边，自动跟随深浅色与自定义皮肤；color 只在语义状态或媒体对比场景覆盖；size 为紧凑 rpx / 宽屏 px，内部按当前窗口换算 |
| [qt-loading](<../components/qt-loading/qt-loading.uvue>) | 加载反馈 |
| [qt-empty](<../components/qt-empty/qt-empty.uvue>) | 空态 / 可操作错误态；中性图标、完整描述，action/ghost 复用 QtButton，事件不变 |
| [qt-back-to-top](<../components/qt-back-to-top/qt-back-to-top.uvue>) | 返回顶部与底部让位；共享窗口纯计算、宽屏固定尺寸、跟随皮肤 |
| [qt-toast-host](<../components/qt-toast-host/qt-toast-host.uvue>) | 成功 / 失败 / 普通轻提示，保留成功勾 |
| [qt-skeleton](<../components/qt-skeleton/qt-skeleton.uvue>) | 单块骨架 |
| [qt-skeleton-list](<../components/qt-skeleton-list/qt-skeleton-list.uvue>) | 整层骨架，参数传形状 |
| [qt-skeleton-shine](<../components/qt-skeleton-shine/qt-skeleton-shine.uvue>) | 共用扫光，不给每行重复挂 |

普通按钮、选项与分段器共同使用 [qt-control-styles](<../composables/qt-control-styles.ts>)，统一底槽、选中表面和轻阴影。布尔设置统一复用 QtSwitch，使用实色轨道区分开启与关闭，避免浅色或壁纸背景下难以辨认。业务页面保留各自事件，不再复制基础皮肤；确认、批量操作、退出、搜索、订阅、分享与头像预览均复用 QtButton。此次仅同步源码和回归用例，未运行测试、构建或设备验收。

### 布局纯函数与共享状态

- [use-qt-layout](<../composables/use-qt-layout.ts>)：唯一窗口/断点快照，响应式 rpx、有效尺寸代次、页面 resize 与前台轮询。逻辑 px 安全区不得乘 rpx 比例。
- [detail-layout](<../composables/detail-layout.ts>)：歌单有效内宽分栏与设置宽密度双列判据；只接共享 isWide / 内容宽，不查询窗口、导入业务 store 或修改导航。
- [player-presentation](<../composables/player-presentation.ts>)：紧凑/宽屏页脚与封面预算、播放队列 stride / viewport / 滚动锚点；实际页面 CSS 与模板必须接同一尺寸来源。
- [playback-queue](<../composables/playback-queue.ts>)：共享队列移动/移除/尺寸，以及两种队列入口的清理菜单；清理回执核对歌曲对象、平台/id、顺序与播放代次，过期或重复回执不执行。
- [playing-track-metrics](<../composables/playing-track-metrics.ts>)：两行歌曲标题、44px 收藏/来源触控区、长包名换行与来源面板视口预算；同时接实际 pane 宽度与整窗 rpx 比例，不查询窗口或发请求。
- [lyric-presentation](<../composables/lyric-presentation.ts>)：实际视口距离到歌词渐淡/柔焦的纯展示曲线，原生 `text-shadow` 显式着色与清晰态复位；不读播放器、网络或窗口，不改变行高、逐字时钟与 seek。
- [use-qt-widths](<../composables/use-qt-widths.ts>)：内容档位与可见 owner 的宽度 cap 栈；frame 的 onShow/onHide 及工具身份同步 active，隐藏的设置/我的三栏不限制发现页，只有有效宽度变化才广播。
- [use-qt-avatar](<../composables/use-qt-avatar.ts>)：账号头像的本地图片展示、后台更新与错误恢复；远程 URL / 文件 / 会话归属由 avatar-cache 服务管理。
- [qt-wide-workspace](<../composables/qt-wide-workspace.ts>)：单活动工具状态，记录固定 hostRoute；pane 与工作区根按显式宿主归属过滤，避免两份 tab 挂同一工具。已打开工具跨宽窄及深页返回保持实例，显式关闭/切换才卸载，compact 新打开仍走原生导航，不恢复多隐藏 pane 保活。

## 3. 开发流程与门禁

1. 查目录和相邻源码；确认业务语义、props / emits / slots、紧凑与宽屏、安全区、字号和长列表。
2. 使用现有组件；缺能力在基础族扩展，保原业务适配器契约。新增族写明与现有族不同的职责。
3. 普通页面只传状态并接一次事件。复杂点击 / 多选不得一次既播放又切选择。
4. 更新目录、模块说明、设计规范和必要回归；运行 `npm run check`（含 `check:ui-selection`）。门禁比对目录与文件、选择语义、纯几何及真实服务状态机，并拦新增私选择指示器。
5. 真 Android / Harmony 串行编译，必须检查“编译成功 / 运行包制作成功”，不以 CLI exit 0 代替结果。原生滚动和视觉仍需设备验收；32ms 等待是实现机制，不是全设备成功证明。

- [qt-podcast-transport](../components/qt-podcast-transport/qt-podcast-transport.uvue)：播客业务控制，后退15秒/播放暂停/前进30秒；复用公共按钮和布局，无额外输入参数。
