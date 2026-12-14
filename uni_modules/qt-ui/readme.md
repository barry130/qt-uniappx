# Qt UI · 音乐 HD 设计系统

顶栏三点按钮用 `QtHeaderMenu`，通过 `v-model:visible` 控制显示，`actions` 每项提供 `key`、`name`、`icon`，可传 `checked` 显示勾选框。`@select` 返回操作键。宽屏按钮位于侧栏时，用 `widePosition` 指定面板在页面内的位置。

`qt-action-sheet` 可传 `subtitle` 在标题下显示本次操作的背景信息，默认为空。各操作自身的说明仍用 `SheetAction.description`。

手机固定播放栏 `qt-mini-player` 通过 `queue` 事件让 `qt-page-frame` 打开播放列表，其他悬浮样式和广播不展示队列。`qt-song-list-actions` 的可选 `playLabel` 用于显示筛选后的首数，未传时仍是“播放全部”。

`qt-playback-queue` 将总首数放在标题旁，序号列随总数位数和字号扩宽，当前项高亮。底栏和播放页通过 `useQueueTools` 共用搜索定位与单曲移除后的 6 秒撤销。多选操作条的横排和纵排都显示「加入队列」，通过 `enqueue` 将操作交给宿主。

首页将固定顶栏放在纵向滚动区上方。「为你整理」只在内部横向轨道监听滚动，逐步挂载合辑封面。固定播放栏按整数百分比更新进度样式。详情见[设计文档](docs/design.md)。

## 2026-12-06 静奢视觉升级与外观扩展

- **11 套双色预设皮肤**：默认 `Linen` 升级为暖纸白 / 黑胶暗房；新增 `obsidian`（静奢墨韵）、`brass`（黑胶香槟）、`celadon`（青瓷宣纸）、`slate`（雾蓝石板），保留原有 7 个皮肤 ID 与 `THEME_V2_KEY` 存档格式。
- **4 项外观可选项**：`ThemeStore` 新增 `cardStyle`（无框色面 / 极细微框）、`accentStyle`（跟随皮肤 / 静奢黑白 / 经典暗红 / 黑胶鎏金）、`coverRadius`（唱片锐角 / 柔和圆角）与 `wallpaperOpacity`（通透 / 均衡 / 护眼），并在 `pages/theme/index.uvue` 提供顶部实时预览工坊与微缩皮肤预览卡；设置搜索同步索引新增外观关键词。
- **首页与全站质感统一**：`qt-home-discovery` 升级为中性画廊卡与磨砂标题药丸，首页竖屏歌曲支持整行点播，本地合辑标题字号与首页对齐；底部导航、侧栏与我的页状态点改用 `skin.danger`，迷你播放条/播放栏/歌单详情/播放页同步接入封面圆角与静奢配色细节。
- **验证范围**：`npm run check`、`npm run check:home-discovery`、`npm run check:settings-search` 与改动关联的 `check:tv-*` 回归通过；真机 Vapor CSS 效果需在 HBuilderX 实机构建后验收。

## 当前交互约定（2026-11-29）

- **选择与导航**：下拉入口共用 `QtOption kind="field" size="sm"` 的边框、文字和箭头，不强制等宽；短值用 `fitContent` 只收紧宽度，只有适合密集设置行的字段显式传 `compact` 缩小高度、内边距和字号。首页音源入口保留常规触控尺寸。标题和字段放得下就保持同行。最近播放和设置的搜索放在标题栏右侧。
- **弹窗**：整个面板最高为可用高度的 60%。标题、底部操作与安全区固定，只有溢出的正文滚动。普通表单用默认插槽和 `#footer`；换源双列用 `#body` 提供的高度各自滚动。点击面板不触发背景关闭。
- **播放页**：播放队列重新打开时定位当前歌曲；点歌或自动切歌保留浏览位置。纯净歌词沿用专辑画廊的滚动方式，放大字号，长句按宽度换行。
- **颜色与首帧**：普通图标跟随主题的次要文字色，播放、收藏和危险操作保留语义色。页面容器和播放页在第一帧使用各自的底色，不等待封面解码。
- **曲库列表**：本地音乐与最近播放只挂载可见范围附近的歌曲，按行索引定位；搜索回顶，列数和字号变化保留浏览锚点。
- **投屏反馈**：播放页与宽屏播放栏区分连接、准备、播放和失败；失败原因在投屏弹层持续显示，格式不兼容时给出换音质 / 音源建议。复用现有错误 toast 去重提醒，不改变队列和音质偏好；详细行为与验证范围见 [DLNA 文档](../../docs/DLNA_IMPLEMENTATION.md#播放失败提醒)。

尺寸、适用范围及例外见[设计规范](./docs/design.md)，组件 API 和入口见[组件目录](./docs/component-catalog.md)。本次仅做源码审阅与 Git 差异检查，未运行测试、构建或真机验收；两处歌曲列表的首次显示仍需在设备上复查。

## 2026-11-28 日推字号与列表操作对齐

推荐来源字段使用 `QtOption kind="field" size="sm"`，字号为 23rpx / 14px，与同行管理按钮一致；默认字段仍为 28rpx / 15px。普通 sm 字段只缩小文字和下箭头，保留原触控高度、字体缩放与完整下拉选项；`compact` 仅用于明确需要收紧的设置总览行。

歌单详情、每日新歌、每日推荐共用 `qt-song-list-actions`：数量在左，右侧依次是次要操作、浅主题色“播放全部”和勾选入口；推荐页的次要操作为“换一批”，另两页为“加入队列”。保留歌单详情的胶囊外观，外层触控区域高于可见胶囊，宽屏和大字号允许换行。页面继续承载原生 sticky-header 和 QtBatchBar。已通过 adb 截图确认手机日推热更新后的字号与排列；未运行自动测试或另行构建，宽屏和 TV 尚未做设备检查。

## 2026-11-28 底部操作固定与按需滚动

QtSheet 的标题、footer 插槽和底部安全区位于滚动区域之外，“取消”、确认等底部操作固定在面板底边。QtActionSheet 的选项共用 QtSheet 的单个原生正文滚动区，不再嵌套两层滚动。列表能完整展示时设置 `direction="none"`，同时关闭滚动条和滚动定位；超过剩余高度才允许纵向滚动，整个面板继续遵守 60% 限高。

QtActionSheet 在打开首帧就按行数、文字换行、字号、标题、取消行及安全区计算尺寸，不再先占满高度上限再等待测量收缩。原生测量仍校正长标签的实际换行；无效的零尺寸回执会重试，窗口、内容及字号变化会作废旧回执。选中项定位由同一滚动区承接，取消后重新打开及播放栏隐藏计数保持原有契约。已补充短列表首帧、长列表、延迟测量与大字号等回归源码，未运行测试、构建或设备验收。

## 2026-11-28 推荐来源弹层与播放栏

全局操作表由前台 frame 内的整页 overlay 承载，宽高使用共享 pane 尺寸；内部 QtSheet 使用该层的局部坐标，手机端不再将全局菜单提升到另一层 fixed 容器。仅在可见时挂载菜单，关闭或卸载随 QtSheet 释放播放栏隐藏计数，继续保留内部滚动、60% 面板限高及 TV 焦点。

宿主记录已展示的请求 ID，失去前台、页面隐藏或卸载时只取消自己的请求。推荐来源控件也在 onHide 作废等待中的注册表加载和选择回执，返回页面后可重新打开；迟到结果不能重新弹出菜单或修改来源。每日推荐为 frame 明确提供自身路由，兼容原生页面和宽屏托管。已补充对应回归源码；按用户要求仅人工核对与差异检查，未运行测试、构建或设备验收。

## 2026-11-28 开关状态对比

QtSwitch 开启使用固定选中红色实色轨道，关闭使用适配深浅色的不透明中性灰轨道，白色滑块通过左右位置区分状态。配色不透出壁纸，手机、宽屏与 TV 共用；尺寸、禁用状态和业务回调保持原有契约。本次仅人工核对源码，未运行测试、构建或设备验收。

## 2026-11-28 按钮、单选与开关

与 qt-pc「主题」选择器统一为中性底槽、独立选中表面和轻阴影。公共 `qt-control-styles` 提供底槽与表面样式，QtButton、QtOption、QtSegmented 共用；布尔设置统一复用 QtSwitch。设置选中仍使用 `qtSelectionColor`，普通动作文字使用皮肤 accent，危险动作使用 danger。

QtSegmented 的选项直接复用 `QtOption kind="segment"`，支持整组 disabled，保留实例焦点 ID、横向滚动和当前项定位。QtButton 新增 danger，primary 为实心主色 + onAccent 文字（每屏 / 每个弹层只放一个主操作），非主操作用 secondary / outline / ghost；`wrap` 在手机、宽屏、TV 都生效，高度按字体与触控下限计算，`fullWidth` 沿用根节点横向伸展。开关开启使用 `qtSelectionColor` 实色轨道，关闭使用适配深浅色的不透明中性灰轨道，白色滑块通过左右位置共同区分状态；不再仅靠状态点表达开启。手机、宽屏及 TV 共用该配色，尺寸、禁用与业务回调保持原有契约。

确认弹窗、批量操作、搜索、播客订阅、账号退出、分享和头像预览复用 QtButton，页面只保留布局与原有业务回调。普通按钮手机圆角 16rpx、宽屏 8px、TV 12px；sm 触控高度至少 88rpx / 44px，md/lg 为 96rpx / 48px，TV 至少 56px。弹窗 60% 限高、内部滚动和关闭权限保持。本次仅人工核对源码并同步已有回归源码，未运行测试、类型检查、构建或设备验收。

## 2026-11-28 弹窗高度与滚动

应用自绘弹窗统一以 `qtPopupHeightPx()` 限制**整个面板**不超过可用窗口高度的 60%，标题、正文、按钮、边框及安全区一并计算。普通 QtSheet、确认框、公告、免责声明、更新与数据包引导共用 `qt-popup-scroll`；本地音乐菜单、头像预览、统计详情、本地合辑和播放队列的专用外壳保留原位置与业务行为，也接入相同限制。

`qt-popup-scroll` 是无业务、无遮罩的内部滚动基础组件，不能取代 QtSheet 的关闭和焦点管理。它给原生 `scroll-view` 明确的 px 高度，并比较内容与实际视口高度，只在溢出时允许滚动和显示滚动条。`initialHeight` 可提供首帧内容估算，`maxHeight` 可进一步缩小预算，`contentKey` 用于异步内容重测，`scrollIntoView` 与 `tvId` 承接选中定位及遥控器文档焦点；`resize(height)` 回传实测内容高度。内边距放在滚动内容内，边框由宿主扣除。

QtSheet 的 `estimatedBodyHeight` 仅估算正文，公共壳从可用预算中扣除固定标题，并将超长标题的完整文本计入正文估算；`footerHeight` 是调用方已知的完整 footer 高度（含 footer 自管的安全区），用于首帧预留，不重复叠加 QtSheet 的底部安全区。`contentKey`、`scrollIntoView`、`scrollId` 与 `resize` 传递给共享滚动区。上下固定区之间的正文允许收缩；QtActionSheet 不再私建滚动区，播放队列等仍保留独立列表和虚拟化，不能在外面再套一层滚动。

已人工核对源码及滚动层级，并同步调整已有回归源码；按用户要求未运行测试、构建或设备验收。

## 2026-11-28 页面与内容层级统一

此次覆盖首页、我的、设置总览、歌曲列表、完整播放页、广播页和公共状态组件。首页内容直接以封面与小节标题组织，去除手机端小节外的重复卡片；歌单与本地合辑使用同一实际内容宽度、两行标题和字号相关架高。首页小节间隔 40rpx，正文标题与说明降低字重、保留层级。

设置总览归为音源与账号、播放与下载、外观与偏好、智能功能、系统与存储五组；完整总览的摘要统一放在标题下，中栏仍只保留导航名称。系统日志和首页返回选项继续按账号与平台能力过滤。两列布局按含组头的估算高度切分，分组不叠加列外边距。我的页面统一卡片圆角、弱化图标底色与装饰阴影。

`qt-card` 内边距手机 32rpx / 宽屏 20px、圆角 24rpx / 12px，仍以脚本换算 px 避免 Vapor rpx 重算问题；default / muted 变体不画描边，只靠表面色分层，`outline` 保留描边（2026-12-01）。`qt-empty` 使用中性图标底和现有 QtButton，描述完整换行；歌曲行只调整封面与文字间距，虚拟列表行高契约不变。播放页 FM 入口与广播字幕区同步圆角和字重。各组件保留 TV 下限、共享断点与用户主题。

本轮只人工核对源码与差异，更新既有设置布局回归源码，未运行测试、构建或设备验收。

## 2026-11-28 选择控件与 FM 菜单

下拉入口统一使用 `qt-option kind="field"`：主题表面、轻边框、8px 级圆角和内置下箭头；说明置于入口下方。桌面宽屏（1280px 起）的 sm 字段对齐 qt-pc 紧凑选择框，32px 高、12px 字号、10px 左留白及 12px 箭头内缩；手机与宽屏触控继续至少 88rpx / 44px，TV 为 56px。普通选择弹层使用 `kind="menu"`，以留白和浅选中色区分选项，取消区使用细分隔线；文字换行和字号增大时自然增高，内边距放在文字体，避免原生最小高度叠加 padding 撑大行高。

歌单导入的“平台 / 导入到”也复用 `field`，目标歌单列表复用 `menu`；保留目标列表原有内联位置、独立滚动、选中定位和 TV 返回焦点，不替换为全局弹层。解析、导入与收藏使用 `qt-button`，解析为中性次级操作，提交为主题主色。输入框与字段统一高度、圆角和主题表面；TV 字段只限定内容宽度与最小高度，允许长歌单名换行。业务锁定层和原生输入挂载策略保持不变。此次未运行测试、构建或设备验收。

按钮次级操作使用中性底色，分段器使用适度圆角，选中状态仍遵守固定红色语义。推荐来源、FM 模式与场景、广播类别与地区共用字段入口；列表内容、能力和账号判定沿用原逻辑。

完整播放页 FM 标签改用页内操作表，重复点击不重复打开，取消、隐藏和卸载清理处理函数。全局 action-sheet 宿主仅在所属 frame 位于前台时显示和响应，避免保留页共同渲染同一菜单。相关回归源码已补齐；按用户要求未运行测试、构建或设备验收。

## 首页发现卡片（2026-11-27）

首页入口参照 qt-pc 的 `DiscoveryShortcuts` / `DiscoveryListeningCards`，收口到 `qt-home-discovery` 业务组件：方形封面、左上标题、底部两行说明，单行横向浏览。原 `qt-card` 仅提供 surface，`qt-option` 用于选择，均不承载独立的导航与媒体控制，因此新增首页业务组件并复用 QtIcon、QtLoading、共享布局及现有导航和播放状态；不新增通用选择控件。

`QtHomeDiscovery` 的可选属性 `shortcutIds?: string[]` 指定触屏首页显示的入口及顺序。手机和宽屏默认展示收藏、本地、最近播放、每日推荐、私人 FM、广播和播客。「全部入口」通过 `QtReorderList` 提供右侧拖动手柄，松手后由 `useHomeShortcuts` 保存顺序。开关只控制显示，重新开启时保留原位置。恢复默认会同时重置顺序和显示状态。空数组隐藏整组卡片，用户仍能从「全部入口」打开功能。TV 或未传属性的调用方沿用原十卡顺序及音源能力限制。最近播放只打开历史页，浏览不会改变队列。

收藏封面复用 `playlistDisplayPic`，无图时显示爱心。其他封面来自已有列表与会话，不额外请求。普通宽屏仅展示可以翻页的方向，TV 保留焦点和尺寸约定。

`QtSongRow` 在 `inHistory` 模式下通过 `removeHistory` 事件提交单行移除意图。历史页绑定对应歌曲，统一处理删除、批量删除、清空及 6 秒撤销。`play` 只点播当前行，播放全部和加入队列由宿主传入可见结果。

手机上的 `qt-sheet` 和按需挂载的 `qt-playback-queue` 共用弹层计数，打开时隐藏底部导航、底座、迷你播放器和回顶按钮。播放器保留实例及页面占位，嵌套的管理菜单关闭后等队列也关闭再恢复。

## 最近播放与设置搜索（2026-11-29 更新）

最近播放和设置在手机端复用歌单详情的 QtPageFrame 标题栏搜索：默认只有右上角搜索图标，点击后原地展开输入，关闭收起输入、隐藏键盘并恢复全部内容。宽屏不新增整页标题栏，最近播放在概览操作行右侧放入口，设置在总览及中栏顶部右侧放入口；展开时复用 QtListFilter，TV 不自动弹键盘。最近播放搜索期间仍可管理和全选筛选结果，改变关键词清除旧选择并回顶。

`qt-settings-overview` 即时搜索入口名称、当前摘要与子项关键词，结果复用 `qt-option` 展示名称和所属设置路径。可搜索悬浮球、蓝牙歌词、音质、定时关闭、字幕模型等内容；播放/下载音质指向实际承载配置的音源平台管理。点结果进入所属页面或打开既有选择面板，不直接修改设置或执行清理。结果始终从当前可见入口构造，沿用账号权限与平台显隐，关键词仅在内存处理。

设置宿主成对传入 `v-model:search-query` / `v-model:search-open`，QtPageFrame 的设置中栏透传同一状态，横竖屏切换不丢关键词；未传模型的子页中栏使用组件内部状态。QtListFilter 新增可选 `autofocus`、`closable` 和 `close` 事件，默认仍是输入加清除行为，不影响播客等既有调用。

搜索与关闭复用同一原生滚动容器，通过 `scroll-top` 回顶，不以关键词作为容器动态 key。已有回归源码同步覆盖入口展开、关闭与退格、宿主状态切换及过滤后批量管理；本次只做人工核对和差异检查，未运行测试、构建或设备验收。

## 广播迷你播放器模式（2026-11-27）

广播与歌曲共用 `qt-mini-player` 的四档偏好、浮动位置和展开交互。仅悬浮球模式显示台标球，点击进入广播播放页；展开或长条模式提供直播状态、暂停/继续/重试与停止，不显示歌曲进度或切歌键。台标保持正向，加载失败使用广播图标。广播没有音乐队列时仍显示；停止广播后按现有歌曲状态恢复音乐控件。

只有固定播放栏模式和 TV 预留底部空间。手机固定广播栏与音乐栏一样位于 Tab 上方，两者使用同一底座与安全区；其余模式不抬高 Tab。`qt-broadcast-bar` 仅用于宽屏固定栏和 TV，采用 absolute 宿主，移除原 docked 参数并统一使用 frame/workspace 局部坐标，避免 fixed 节点切换模式后残留。frame 与 workspace 沿用单一宿主规则，弹层打开时隐藏播放器。本轮更新相关回归用例，但按用户要求未运行测试、构建或设备操作。

## 听歌识曲独立页（2026-11-27）

`pages/song-recognition/index` 复用 QtPageFrame、QtIcon、QtButton 和共享布局，麦克风圆形主视觉由页面业务布局绘制，不新增组件族。首页网络广播旁常驻入口，播放页移除旧识曲弹层。新路由纳入宽屏工具托管，两宿主均提供页面槽位；手机标题和返回沿用 frame。结果搜索走一次性关键词意图，页面退出释放录音与计时器。此次按用户要求未运行构建或测试。

## 播客播放模式与续播（2026-11-26）

`qt-podcast-transport` 是单集播放业务适配器，复用 QtButton、useQtLayout 与投屏能力，
提供后退 15 秒、播放/暂停、前进 30 秒；普通音乐 transport 的切歌/循环语义不适用于单集。
它在现有完整播放页内替换传输控制，不新增页面、基础控件族或播放器。
工具行固定提供书签、倍速选择、睡眠定时、文稿，顶部可返回订阅；普通音乐的工具偏好不变。
紧凑与宽屏共用组件，TV 沿用 QtButton 的 56px 下限。
进度由 App 生命周期中的 podcast-progress 跟踪，页面只订阅确认保存的变化；
暂停、换集、退后台补存。单集起播位置直接传给原生时间线，关闭订阅页不会丢失续播操作。


## FM 与广播播放页（2026-11-26）

私人 FM 直接使用 `pages/player/index` 完整歌曲播放详情，统一歌词、播放风格、翻译、投屏及 FM 控制。开始收听取得歌曲后、点击当前/待播歌曲、首页正在收听的 FM 卡片、播放球和底栏均进入该页。旧 `pages/radio/player` 只保留重定向，不再显示中间页面。
`qt-listening-player` 由广播页以 `kind="broadcast"` 承载。普通音乐页包含队列、音质和歌词布局，广播没有歌曲时长/队列，因此需要专属内容结构；按钮与收藏操作继续复用现有组件。
私人 FM 首页始终挂载 `qt-recommendation-source-control` 并加载音源能力，应用算法、音源账号和所选账号的模式/场景入口不再折叠。开始收听失败时在首页显示错误，页面隐藏或取消准备会使待执行跳转失效。
广播的手机播放入口和浮动模式复用 `qt-mini-player`；`qt-broadcast-bar` 只在宽屏固定模式和 TV 中替换音乐底栏。底栏只保留台名、简短状态、播放/暂停/重试图标和停止图标；连接时使用 QtLoading，停止始终可点。音量统一留在直播页。宽屏触控区域至少 44px，TV 至少 56px；手机固定模式与导航共用底座，沿用共享高度和安全区。
它复用迷你条安全区与底部预留，不新增基础控件族。`listening-navigation.ts` 按当前会话选择播放页；返回只导航，退出 FM 才恢复原队列。

2026-11-27 本轮导航与推荐入口改动未运行测试、构建或设备验收，按用户要求由用户测试。以下为更早版本的验证记录：`npm run check`、`npm run check:tv`、播放页 5 组生产组件行为回归均通过；HBuilderX 5.34 Android Vapor bytecode 资源编译完成。覆盖紧凑、宽屏与 TV 模板，尚未安装到实际手机/电视做触控、遥控与长时间直播验收。
FM 提供收藏、不喜欢（仅应用推荐）、下一首、进度、歌词与投屏；广播提供节目资料、收藏、暂停/重连、音量与换台。
两者都用可滚动主体覆盖矮屏，宽屏封面/控制分栏；TV 使用 QtButton 与离散进度/音量操作。

2026-11-27：广播模式增加内嵌实时字幕区域与桌面歌词设置入口，沿用 QtButton、主题和共享布局，不新增浮动播放条。字幕由 `services/broadcast-captions.ts` 持有，页面关闭不停止；暂停、换台和停止由广播状态驱动，取消准备不会在下载完成后复活。当前仅 Android 广播支持播放 PCM，其他平台明确说明不可用。云听筛选列出实际分类，地区恢复「全国」并作为首次默认项，也可选择具体省份；全国展示接口对应列表，不承诺汇总所有省份。公网不限制省份时显示「各地热门」。此前功能版本的 HBuilderX Android Vapor 资源及音频插件 Kotlin 编译通过；`npm run check` 修复失败点后续跑，各检查项通过，完整日志和设备验证边界见 `docs/FM_SUBTITLES.md`。本次恢复全国入口按用户要求未运行构建或测试。

同日播放页视觉调整：手机广播改为小封面与电台资料并排，台标使用 aspectFit 保留完整内容；当前节目、主播放键、收藏、音量和停止依次排列，字幕单独使用主题表面。技术异常默认显示简短说明，可展开完整详情，换台或错误变化时收起。FM 缩小封面并分开显示进度时间、主操作、收听工具与待播歌曲。宽度由 use-qt-widths 的 detail/full 档位和分栏判断统一计算，窄窗允许按钮换行，正文可滚动。组件 API、播放和字幕会话不变。此次 UI 调整按用户要求未运行构建或测试，以上通过记录仅对应调整前的功能版本。

同日底栏与字幕修复：移除广播底栏的音量滑块和大块文字按钮；字幕按实际播放状态区分连接、启动、接收声音和识别人声。连续 8 秒没有播放音频会停止识别并提示重连；收到音频但 15 秒没有文字时说明暂未识别出人声，继续监听。页面和桌面歌词共享状态与文字。新增原生播放状态查询、PCM 主线程回调和广播解码输出策略，需要重建 Android 自定义基座及应用资源；本次未运行构建、自动测试或设备验证。

## 收听工具（2026-11-26）

`qt-list-filter` 提供本地列表搜索输入与清除，供历史和播客复用；组件目录中没有通用本地过滤输入族，因此将原生 input 的主题和 TV 高度收口在此。`qt-queue-save` 只适配队列快照与账号边界，界面复用 `qt-playlist-picker`。`qt-podcast-bookmarks` 用 `qt-sheet` / `qt-button` 承载单集时间点、备注、删除和前后定位，不另造弹层族；在页面全尺寸层挂载，滚动区按可用高度限制。播放队列管理新增保存和精确去重；正在播放的条目保留，音频不重启。

## 睡眠定时（2026-11-26）

播放页和播放设置共用 `qt-sleep-timer` 业务适配器，复用 QtSheet、QtOption、
QtButton，不新增基础控件族。`visible` / `update:visible` 管理显隐。
支持 1–720 整数分钟、快捷档（含真正的 90 分钟）、再加 10 分钟，以及播完当前歌曲；
到点动作可选停止播放或退出应用，默认沿用退出。选中状态按原始预设判断，延时后不假选另一档。
展示时钟只在可见前台运行，结束任务由 PlayerStore 持有；关闭面板不取消定时。
手机底部、宽屏居中、TV 共享焦点及字号规则，内容独立滚动。

## Android TV 展示与遥控（2026-11-15）

TV 复用同一套页面与 QtUI。通过 [use-qt-tv](<composables/use-qt-tv.ts>) 的 `qtSetTvMode("auto" | "tv" | "touch")` 选择自动识别、电视或触控展示；`useQtTv()` 返回模式与原生可用状态，组件只从共享 `useQtLayout().isTv` 读取展示态。宽屏不等同电视；原手机、平板断点继续生效。

[TV 令牌](<composables/qt-tv-tokens.ts>) 统一 20px 字号下限、1.2 字体倍率、56px 动作、76px 列表行、136px 导航、104px 播放栏、28px 页边距及 208px 卡片最小宽。字体通过原 font-scale helper 计算，行高跟随实际字体；短窗正文独立滚动。焦点描边为 3px 青色，设置选中仍用原红色。

页面外壳自动注册可见内容 scope，方向键按真实几何移动，OK 触发原点击，Menu 复用原更多/长按入口。业务行可用 `tvId` 传入出现项身份，重复歌曲应有不同出现项 ID；不要使用随排序改变的视觉下标。原生 `data-qt-tv-id` 在同一页面中须唯一。分段控件使用 `segment:<instance.uid>:<index>`，同次挂载内稳定，重新挂载产生新实例身份。

2026-11-26：有 longpress 的焦点项支持遥控短按 OK 确认、长按 OK 打开原更多菜单，长按松手不同时播放；普通按钮保持按下立即执行。焦点/scope变化和退后台会取消未完成确认。实现位于 `qt-tv-native`，不新增页面事件或组件参数；需要重建含该原生插件的基座/安装包。

普通弹层继续使用 QtSheet。专用业务壳用 [useQtTvModal](<composables/use-qt-tv-modal.ts>) 绑定实际 panel ref、可见状态与原 Back 关闭守卫。无动作的遮罩/容器用 `qt-tv-skip` 排除自身；长文档将 `qt-tv-scroll` 放在实际 scroll/list 容器，OK 不新增业务动作。`QtButton` 的可选 `wrap` 允许手机、宽屏和 TV 长标签换行，`fullWidth` 使根节点横向伸展。

应用前后台生命周期负责 `qtInitTv()`、`qtSetTvForeground()`，隐藏时释放轮询/按键处理。Android 输入法、WebView、系统媒体键由原生桥保留各自所有权，详情见 [原生集成与设备验收](<../../docs/TV_NATIVE_INTEGRATION.md>)。执行 `npm run check:tv` 与原 `npm run check` 后还须核对 HBuilderX 实际编译日志；模板回归、编译成功和电视设备验收分别记录。

折叠设备使用共享布局的 `paneWidth/paneHeight/paneLeft/paneTop` 表示可用的完整屏区，
物理铰链由 AndroidX WindowManager 提供；桌面姿态使用上半屏，书本姿态使用较宽屏区。
`windowWidth/windowHeight` 仍是实际窗口，`qtRpx` 与原生 CSS rpx 保持一致。
页面和托管工具页在 `qt-page-frame` / `qt-wide-workspace` 统一避让，fixed 弹层使用
`qtFixedPaneStyle()`，absolute 子层继承父屏区。没有折叠信息时保持完整窗口。
宽度达到 600px 的实际窗口被垂直铰链分开时，各屏区使用固定 px 控件和紧凑侧栏；播放器
几何辅助函数额外接受实际窗口宽度，避免把半屏宽度误用为原生 rpx 比例。
`qtPerformance` 统一接收低内存、省电和系统关闭动画信号，控制壁纸、歌词柔焦、
歌词滚动、封面淡入及完整/迷你播放器旋转。歌单跟随界面复用 QtSwitch / QtSheet / QtButton。
完整 classic 歌词复用 [lyric-presentation](<composables/lyric-presentation.ts>) 的实际视口距离曲线；
2026-11-13 扩大清晰上下文，基础柔焦降为最多 1.2px、原生绘制最多 1.5px，保持居中、行高、逐字时钟和手动浏览契约。

宽屏底栏的队列按钮发出 `queue` 事件，由当前 `qt-page-frame` 或 `qt-wide-workspace` 挂载
`qt-playback-queue`，在底栏右上方查看/播放/排序/移除队列，不导航到播放页。
它是特殊锚定抽屉业务组件：普通 `qt-sheet` 的宽屏居中位置不符合底栏入口，故保留独立定位外壳，
复用主题、字号、共享布局及播放器队列虚拟窗口。只在打开时挂载，关闭或换页即释放；返回键优先关闭队列。
播放页自身的底部/居中队列另保留歌曲＋行内比例锚点；打开时的当前歌曲出现项保持到首次正高度测量与虚拟内容提交后，
同值命令以整数 px 重下发，关闭、换页、点歌或用户触摸使旧回放失效，窗口的实际 rpx 比例变化亦重建。两种队列都只有列表本身滚动，标题固定，面板遵守 60% 限高。

队列行提供无框三点图标，进入下一首、向上/下移动、移除等操作，不展示“更多”字样或嵌套按钮框；TV 保留直接移动键。
底栏队列和播放页队列在当前歌曲的序号位置复用 QtIcon：播放时显示扬声器，暂停时显示暂停图标，歌名和图标使用主题强调色；其余条目保留序号，固定行高与重复歌曲条目定位不变。
两种队列在点歌、自动下一首及外部切歌时均保留当前位置，无需先手动滑动；关闭再打开才定位当前歌曲。底栏标题栏的“定位”只执行一次主动跳转，不开启持续跟随。
底栏队列与播放页队列共用 `playbackQueueManagement`：先选择“仅保留当前歌曲”或“清空并停止播放”，
取消不改播放；前者保留进度和暂停态，退出 FM 补歌会话并清除待播锁。
菜单期间队列、当前歌曲或播放代次变化使旧清理操作失效。全局操作表打开时，底栏队列让出显示层级与遥控器焦点。

这是一个面向 uni-app x Vapor 模式的独立 UI 组件模块。

**先查找、再复用**：[组件目录与复用契约](<docs/component-catalog.md>)覆盖全部组件及按场景选型。选择用共享红色状态，普通弹层、选项、多选、开关和分段复用公共族；页面不得私绘复制。新增组件必须同步目录、设计与 `check:ui-selection` 门禁。

升级弹窗 `qt-upgrade-popup` 保留强制更新的专用居中外壳，复用 `qt-rich-text` 与 `qt-button`。固定标题区仅放更新图标与标题，版本、渠道及包大小随正文滚动；操作区固定，整个面板不超过可用窗口高度的 60%。手机左右各留 24rpx，宽屏沿用 modal 宽度；顶部状态栏、底部导航区与矮横窗均参与高度预算。操作按钮按实际宽度优先同行，放不下才换行。所有底色与文字跟随主题，强制更新、下载中关闭锁及失败退出路径不变。

页面不再直接挂载升级弹窗：`qt-app-update-host` 位于 `qt-page-frame` 框架层，读取 `services/app-update.ts` 并复用 `qt-upgrade-popup`，避免页面层叠上下文让播放条或 tab bar 压住遮罩。全局弹窗可见期间不替换版本；首页只清理自己发布的弹窗，其他页面关闭后保留并重试首页排队更新；关于页关闭后恢复“点击检查”。行为门禁为 `node tools/check-app-update.mjs`。

收藏重复版本由 `qt-collect-choice-host` 承接：它是挂在页面 frame 的业务适配器，
复用 `qt-sheet`、`qt-option`、`qt-checkbox` 和 `qt-button`，不增加基础选择组件族。
面板展示歌名、歌手、音源、专辑、时长和已有/待收藏状态，默认保留已有版本，可多选。
取消不提交；未选中的已有项仅从当前歌单移除。长列表打开、字号和窗口变化时定位初始选择，
用户点击复选框时保留浏览位置。回归入口为 `check:source-collection`。

`qt-playlist-picker` 的单曲和批量模式均在列表上方提供新建歌单：宿主通过 `createPlaylist(name)` 返回新歌单或 null；成功清空输入，失败保留名称。单曲新建自动加入选择草稿，确定后保存歌曲；批量新建直接收藏当前选曲。空列表展示引导并收紧高度。`qt-checkbox` 默认使用 `indicator="check"`，选中显示红底白勾，未选中显示空环；收藏歌单、缓存清理、同步歌单和批量选择共用这一表现，显式 `indicator="dot"` 仅保留兼容。`qt-option` 提供 trailing slot 承载右侧控件。

`qt-sort-panel` 用紧凑双列提供“默认顺序 / 按歌曲名 / 按专辑名 / 按歌手名”，并显示对应图标与明确选中态。未选择字段时不展示无效方向；选中字段后再出现带箭头的正序 / 倒序。设置即时生效且不关闭，再点当前字段或直接选默认顺序都会恢复原始列表顺序，并清除方向。

播放设置“升降调”复用 [qt-pitch-controls](<components/qt-pitch-controls/qt-pitch-controls.uvue>)：以 QtSheet 承载 −1 / 原调 / +1 三枚 QtButton，输入 `visible / value(-12..12) / supported`，发出 `update:visible / change(integer)`。值均为整数半音，0为原调且不改倍速；页面负责真实服务、能力订阅、onMounted/onShow幂等回读和隐藏/卸载清理，隐藏或false回执不显示预提交值。

详细设计、CSS 约束、组件 API、换肤模型和宽屏策略请阅读：

- `docs/design.md`
- `components/qt-page-frame/qt-page-frame.uvue`
- `components/qt-button/qt-button.uvue`
- `components/qt-card/qt-card.uvue`
- `components/qt-icon/qt-icon.uvue`
- `composables/use-qt-layout.ts`
- `composables/use-qt-reveal.ts`
- `components/qt-skeleton-list/qt-skeleton-list.uvue`
- `stores/theme.ts`
- `stores/font-scale.ts`
- 以及当前项目中的播放、歌曲行、弹层、加载等业务 UI 组件

## 页面切换

横屏、竖屏的页面进入与返回统一无动画。`App.onLaunch` 最早调用 `installQtNavigationMotion()`，通过 `navigateTo` / `navigateBack` 拦截器将 `animationType` 设为 `none`，覆盖共享导航、业务直接调用与系统返回键，保留路由参数、回调和返回拦截。`switchTab` / `redirectTo` / `reLaunch` 沿用框架自身的无动画切换；宽屏工具仍就地托管。关闭转场不改变首次加载、弹层动画或列表滚动。

Android 内置输入控件的生命周期兼容放在 `services/native-input-lifecycle.ts`，由 `main.uts` 在 `createSSRApp` 注册组件后安装。HBuilderX 5.34 的 input 有未在卸载时取消的 80ms 原生样式同步；快速关闭搜索、换页或重挂控件会调用已注销的 `_uni-form` 实例。textarea 的 80ms 高度初始化也会在卸载后执行，一并按实例取消。兼容层通过实际内置 Input / Textarea 的对象身份跟踪 timeout，覆盖所有页面、公共搜索栏和弹窗；卸载取消，排队回调检查存活，保留原生 ID、参数、活跃输入和异常传播。其他 timer 直接转交原 API，iOS / Harmony / Web 不安装。`npm run check:native-input` 验证兼容层，`npm run check:ui-lifecycle` 验证页面与组件自己的延迟任务，两者均接入全量门禁；升级基座后复核原生用例再决定是否移除此兼容层。

页面自身的原生测量需同时检查“发起时仍存活”和“异步回执仍有效”。路由页面在 `onUnload` 作废，被宽屏工作区作为组件托管时在 `onBeforeUnmount` 作废；卸载后不能再从网络回执或 `nextTick` 创建定时器。`useQtReveal` 用批次号取消旧淡入；加载圆环、骨架扫光、公告跑马灯在访问原生元素前检查存活；`qt-page-frame` 的托管内容延迟挂载与标签测量也随实例清理。页面和控件恢复挂载时使用新的实例，不影响持续播放、下载和全局同步任务。

设置总览的“首页返回按键”复用全局 `qt-action-sheet` 单选：一次回到后台或两次退出 APP，`stores/home-back.ts` 用单一枚举立即保存，默认保持两次退出。Android / Harmony 展示入口，其他平台隐藏。仅首页系统返回生效，优先关闭选择弹层、播放队列和宽屏托管工具；程序返回、子页返回不改。两次退出窗口为2秒，离开/返回首页及更改模式均清除计时；后台模式不停止音乐，退出模式保留既有 `stopForExit` 的队列/进度保存。

## 宽屏导航选中状态

宽屏侧栏的选中底色始终由当前路由决定：当前项使用 `accentSoft`，其余项显式恢复透明；按压反馈只改变透明度，不能覆盖选中背景。发现、我的、全部工具和设置入口统一采用选中底色、强调色图标与文字，设置子页延续设置入口高亮。

## 音源平台管理（2026-11-13）

设置入口和窄屏标题统一为“音源平台管理”，继续使用 [原管理页](<../../pages/source-auth/index.uvue>) 的 `/pages/source-auth/index` 路由和 `source-auth` 设置键。页面只有一套平台卡片：拖动右侧手柄调整优先级，点标题展开平台启用、参与聚合搜索、账号登录、meta/play 授权和播放/下载音质。[音源包管理](<../../pages/source-pack/index.uvue>) 只维护安装、更新、包激活和卸载，不重复展示平台开关。默认浏览音源仍独立选择；宽屏保持 rail | 设置总览 | 内容三栏和 `redirectTo`，页面保持 `flow` / `max-width=720`。

复用 QtCard / QtSwitch / QtButton，并由通用 [QtReorderList](<components/qt-reorder-list/qt-reorder-list.uvue>) 承载可变高度卡片排序。平台卡片使用无阴影、无描边的表面容器（2026-12-01 起 QtCard 默认不画描边），避免 Android 原生命中问题。手柄与标题/登录动作分离；拖动期间禁止父滚动，松手后一次提交完整目录顺序并等待真实引擎应用，不在每帧触摸时写设置。取消或过期测量不保存，禁用平台仍可排序，遗留账号卡是不可跨越的固定锚点。原 [策略服务](<../../services/source-policy.ts>) 保留不可用 ID 与原 enabled 状态；`enabled=null` 是默认，`enabled=[]` 是在线平台全关，本地音乐和播客不受影响。关闭平台不清除账号、授权或音质，也不开始播放。

每卡的“参与聚合搜索”使用 QtSwitch，与平台启用和账号授权独立；平台关闭时该开关不可编辑，保存的参与意愿保留。原 [聚合服务](<../../services/aggregate-sources.ts>) 同键兼容：未配置、旧空数组为默认全部；新显式全关保存 `{"version":1,"sources":[]}`，读取为 `[]`，不发起在线聚合搜索或热词请求。非空白名单仍保留旧数组格式和暂不可用 ID。保存失败保持旧选择，不发成功事件。账号登录按钮继续单行左右滚动，不改为换行。

外部策略/聚合事件、注册表 generation 和真实 `onShow` 刷新缓存；卸载精确撤销本页监听并抑制迟到 UI 回执，不回滚全局设置。`check:source-platform` 执行真实页面模板、QtReorderList/QtCard/QtSwitch、策略/聚合/账号/音质服务、注册表和 MusicApi，使用真实 Vue；native 测量、触摸、生命周期、存储与引擎传输，以及非目标 UI 外壳/按钮由离线 fixture 持有，并包含聚合与拖动组件独立回归；原扫码和完整 `npm run check` 门禁保留。**HBuilderX/Vapor 编译、本人账号和紧凑/宽屏实机触摸视觉验收仍为 NOT RUN**，host 模板通过不能替代原生结果。

## QtReorderList 公开 API

[组件源码](<components/qt-reorder-list/qt-reorder-list.uvue>) 只负责列表几何与手势，不保存业务数据；QtSortPanel 的键/方向选择和 QtMiniPlayer 的浮球拖动不能替代这一职责。

- `items: { id: string; disabled?: boolean }[]`：使用唯一非空 ID；保留传入对象供 slot 使用。`disabled` 项是固定且不可跨越的锚点，与业务“平台未启用”不是同一状态。
- `disabled?: boolean`：全局禁止开始拖动，变为 true 时取消当前手势。
- default slot：`{ item, id, index, handle }`。`handle` 包含 `start/move/end/cancel/click/style`，触达区 44×44px；绑定在专用手柄而非整张卡片。
- `active(true)` 在 touchstart 立即发出，父 scroll-view 应切换到 `direction="none"`。有效拖动结束先 `reorder(ids)` 后 `active(false)`；数组是完整新顺序，宿主仅在这次事件保存。取消只释放 active，不发 reorder。
- 通过本组件根元素查询各行，原生行 ID 与条目 ID 绑定，连续排序后重新测量当前高度和间距。首帧等待 32ms；节点或尺寸未就绪时在 500ms 内重试，容忍不超过 1px 的相邻边界舍入误差，预览间距不取负数。
- 跟手及目标占位仅是临时展示；至少 8px 实际 touchmove 才提交。无效几何、500ms 仍未就绪、多指、items/字体/窗口变化、hide/unload/unmount 取消旧手势与测量任务，释放父滚动。

```vue
<qt-reorder-list :items="cards" :disabled="saving" @reorder="saveOrder" @active="dragging = $event">
  <template #default="{ item, id, index, handle }">
    <qt-card>
      <view :style="handle.style" @touchstart.stop="handle.start" @touchmove.stop="handle.move"
            @touchend.stop="handle.end" @touchcancel.stop="handle.cancel" @click.stop="handle.click">
        <text>拖动</text>
      </view>
      <!-- 卡片内容由宿主提供 -->
    </qt-card>
  </template>
</qt-reorder-list>
```

原生触摸是此组件入口，不新增 Web 鼠标/键盘排序。已有完整 Vue 模板回归与管理页实际组件接线均属离线 host，不能代替 Vapor/Kotlin 编译、Native Yoga 绘制或设备验收。2026-11-28 更新了连续三次排序、布局延迟与舍入误差、缓存清理和批量选择勾选图标的回归源码；本轮仅人工核对源码，未运行测试、构建或设备验收。

## 账号推荐来源

[qt-recommendation-source-control](<components/qt-recommendation-source-control/qt-recommendation-source-control.uvue>) 是日推 / FM 的业务适配器，`kind="daily"` / `kind="fm"` 两份选择独立，默认应用算法；`change(kind)` 仅报告选择变化。它复用 QtOption 和全局 action-sheet，不新增通用选择外壳，也不修改首页浏览音源、AI 模式或账号的 meta/play 授权。入口常驻于加载、失败和空态之外；长标签、选择色和面板宽窄布局由既有组件处理。

常规模式保留“推荐来源”小标题，字段显示平台名称、下方显示账号与说明，字段宽 320rpx / 176px。日推使用 `compact` 单行入口，字段仅显示平台名称或应用算法，宽 248rpx / 160px，仅在异常时显示下方提示，不在来源名称后追加账号。两种模式的 TV 字段均为 224px，窄容器允许收缩。字段统一使用 QtOption 的 `size="sm"` 与 `truncateLabel`；右侧 QtButton ghost 使用调节图标与「管理」短标签，`labelWeight="normal"` 保持常规字重和次要文字色，按内容占宽、紧邻字段，不放进下拉菜单。两项保留 88rpx / 44px 最小触控高度，整行不强制填满。长名称在入口省略、在选项中完整展示；`truncateLabel` 默认关闭，不改变 `singleLine` 完整横滚行为。QtButton 的可选 `labelWeight` 默认为 medium，不改变其他按钮的字重。

宽屏日推把来源控件放到双栏上方，避免塞入 220–272px 的封面侧栏；非分栏仍位于列表首部，私人 FM 共用同一控件。下拉菜单仅列出应用算法和支持的账号来源。点击管理直接跳转账号页面，并作废等待中的菜单打开和选择回执，不改变推荐来源。相关回归源码已同步，未运行测试、构建或设备验收。

账号选项只认当前数据包的严格能力声明（`accountRecommendations[kind] === true`）。2026-11-14 用户裁定对齐桌面四源口径：网易云、QQ、酷狗、咪咕的日推与私人 FM 均可声明启用（音源包侧 QQ 日推 30 首、咪咕日推 60 首与咪咕 FM 已真账号实测；KG FM 为包内只读 login 批次，不提交播放反馈）；酷我、B 站上游无账号协议，继续不出现。旧数据包没有声明或入口时提示更新。使用所选音源当前保存且允许数据授权的本人账号，先等待 meta setAuth 成功 ACK，再读取官方供给；未登录、失效、身份不符、限流或网络错误不会退回公共账号或应用算法。官方日推不补齐/重排，账号 FM 不提交喜欢、跳过、播放进度反馈，“下一首”仅本机切歌。

选择菜单捕获快照和全局请求 ID；账号/选择/包变化、取消和卸载使旧回调失效，不迟到保存或导航，不关闭其他功能的弹层。FM 行点击在 Store 内同步确认实际有序队列归属，并只使用当前队列中的曲目对象；用户删除/改序后立即让位，不等待心跳、不恢复旧快照覆盖用户队列。回归入口为 `check:account-recommendations`、`check:account-daily`、`check:account-radio`、`check:recommendation-source-ui`，并入完整 `npm run check`。本次仅应用层 services/stores/pages/Qt UI 改动，不要求重打原生基座；设备需更新具备账号动作的数据包，再由用户在 HBuilderX 重新运行验证。离线/静态门禁不是 Native 或本人真实 Cookie 验收。

## 首页音源选择器

`qt-source-switcher` 与搜索、通知采用相同的 `surface` 底色、`border` 描边和圆角：竖屏高 88rpx / 圆角 16rpx，宽屏高 40px / 圆角 10px。音源名称 23rpx / 13px 跟随全局字号，作为当前值使用正文色，下拉箭头使用弱图标色。三控件间距为竖屏 12rpx、宽屏 10px；音源选择继续复用全局来源选择面板。

首页宽屏精选卡的“打开歌单 / 更多歌单”同排、同为 44px 触达高度，主按钮用 22px 完整圆角与横向内边距。操作行不收缩，窄窗大字时允许自然换行，避免原生 flex 行按 `min-height` 度量后裁掉纵向 padding；竖屏保留现有精选卡入口。

## 短标签度量

`qt-option` chip 的最小高度与字号同步；固定分行的短标签使用 [qtOptionChipWidthPx](<composables/qt-option-metrics.ts>)，度量包含当前字体和实际 padding/border，只覆盖无 leading/default slot 的标签。手机歌单「全部分类」等宽面板最多三列，大字或窄窗按最长标签减少列数；宽屏改用按内容宽度分行的锚定浮层。不能只加组件最小高度而让父行继续固定裁切。
页面不再给 chip/行写较小固定高度；歌单分类的宽屏预览/浮层使用 `qtOptionChipRows` 按该度量分行，字体或窗口变化会重新计算。
`check:ui-selection` 同时执行实际页面/组件 render seam 的五档字宽、行高及父容器裁切回归；设备结果必须在重建 custom-base 后另验。

完整单行标签可显式传 `QtOption :single-line="true"`，禁止文字折行及内部容器收缩，并配合 `qtOptionChipWidthPx(label, true)` 预留选中加粗的字宽。排行榜音源行横竖屏都使用这一组合，超出视口横向滚动；初次异步到货和切换选中项使用相同尺寸。正文不再显示重复的“排行榜”标题与缓存摘要，竖屏刷新使用 frame 标题栏动作，宽屏刷新位于顶部音源行右侧。

## 本地合辑

`components/qt-local-mixes/qt-local-mixes.uvue` 用于首页「为你整理」区块。合辑由本地统计与收藏生成，空合辑不占位。`embedded`、`content-width`、`card-width` 用于嵌入已有内容列。首批挂载紧凑布局 5 张或宽屏 7 张合辑卡的 2×2 封面，横向浏览时扩展。详情面板遵循弹层高度预算，列表占用剩余高度，支持点播和播放全部。

**容器约定**：组件不自带卡片外壳，白底/描边/圆角/内边距由宿主给（首页竖屏用 `.section`、宽屏用 `.wide-panel`，与推荐歌单等区块同容器）；`embedded` 与宽屏下自身内边距为 0，`content-width` 必须传**卡片内宽**而非窗口宽，`card-width` 用于与同页其他横向架对齐卡面尺寸（未传才由组件估算）。


`stores/mini-player.ts` 保存「播放设置 → 迷你播放器」的四档偏好，竖屏与宽屏共用：`expandable` 默认点击球展开、再点条进入播放页；`ball` 仅球、点击进入；`bar` 仅长条、点击进入；`docked` 固定底栏、点击进入。前三档复用 `qt-mini-player` 与共享位置/旋转状态，支持拖动吸附；仅默认档会因页面点击或进入播放页收起。固定档在手机复用长条，在宽屏复用 `qt-player-bar`；手机 Tab 页的长条通过 `above-tab` 放到导航上方，二级页固定在安全底边。`mini-player-layout.ts` 统一底部尺寸与内容让位，无歌时不占播放栏空间；固定档的播放/暂停红圆比上一曲/下一曲小一圈（36px 主键 + 44px 切歌键）。任何 `qt-sheet` 底部弹层打开期间整条隐藏：`qt-sheet` 向 `stores/sheet-visibility.ts` 登记计数，迷你播放栏挂在框架层、z 序高于页面内容，不藏会浮在弹窗上，计数归零才恢复。工具托管层统一接管播放入口，关闭时不会残留另一份。

## 听歌报告详情

`components/qt-listen-detail/qt-listen-detail.uvue` 是报告业务弹层。属性 `kind` 为 `songs` / `artists` / `sources` / `info`，`target` 为空时显示完整排行，否则为歌曲 `platform:id`、歌手原署名或音源 id；`loading-key` 为正在取链的歌曲标识。事件 `close` 由页面卸载弹层，`play(song)` 交给页面执行播放。竖屏底部展开、宽屏右侧抽屉，支持条目详情、相关歌曲、次数/时长排序及每批 50 项加载。页面通过 `v-if` 打开新实例，避免残留上次的详情层级。

## 页面外壳、导航与三栏设置

所有业务页面使用 `qt-page-frame`。页面只放自己的内容；背景、rail、toast、宽屏播放器底栏和窄屏返回栏都由 frame 统一宿主：

`full-width` 沉浸模式将顶部与底部安全区交给页面自身处理，frame 不重复添加状态栏或底部 padding。播放页的唱片/歌词和底部工具均使用同一份窗口快照；三键导航进入时，窗口 845/安全区42 与窗口803/安全区0 对应相同的可用底边，工具行不会被框架底色裁住。

播放页顶部保留“风格 / 投屏 / 分享”，歌词工具使用透明底的次级色图标与文字，主播放按钮独立强调。歌曲信息与播放来源的布局、44px 触控区和四风格兼容规则见下方“播放页歌曲信息与来源”。

```vue
<qt-page-frame width-kind="list">
  <!-- 页面内容 -->
</qt-page-frame>
```

它负责：

- 读取主题皮肤背景色、渲染自定义背景图片与遮罩；
- 按 `width-kind`（`form` / `prose` / `flow` / `list` / `detail` / `grid` / `full`）计算宽屏内容列；`max-width` 只可额外收紧；
- 宽屏挂全局 rail；仅固定播放栏模式且有歌曲时显示常驻底栏；底栏按实际可用宽度分配左右等宽区和中央播放区，中央为上一首/播放/下一首与原生进度滑杆，模式和队列始终可达，空间足够时显示收藏和音量；总占位为 84px 加底部安全区（详见设计文档“2026-11-06 HD 布局”）；页面切换**一律不传 `animationType`**（默认动画；曾试过宽屏 `none` 保持 rail 静止，但新 Activity 起始窗在 none 下整窗裸闪，深色系统真机反馈「每次点击黑屏闪一下」，已全量回退——见 `composables/qt-nav.ts` 头注释）；rail 的五个工具入口在宽屏下由 `qt-wide-workspace` **就地托管**进当前 tab 页（不新建 Activity、没有起始窗白帧，也不再往页面栈里堆页面），工具页组件由发现/我的两个 tab 根页通过默认插槽传入（qt-ui 不反向 import 业务页面），单活动 pane——当前托管路由匹配才挂载、切换即换挂 16~300ms（详见 [`docs/design.md`](docs/design.md) §6.18）；
- 横屏矮窗（`layout.isShort`，`windowHeight < 520`）也会落进宽屏分支（手机横屏 / 车机），按 `windowHeight` 反算的宽屏尺寸必须**先扣掉本页固定的顶部与底部行占位**，不要写 `windowHeight - 常数`；播放页宽屏舞台已按此改造并追加 `-short` 收紧规则（详见 [`docs/design.md`](docs/design.md) §10.3）；
- 宽屏 Parity（对齐网易云 / QQ 音乐 Pad）落在五处：底栏分档控件（收藏 / 播放模式 / 队列 / 音量，见上一条）、播放页**宽屏**歌词工具行的「桌面歌词」按钮（原来只有设置页一条路径；竖屏那行本就三颗药丸，加第四颗会在 375dp 上溢出，故只加宽屏）、rail 补上「每日推荐」（原来只有首页竖屏快捷药丸能进）、artist/playlist/daily/daily-recommend 左栏宽度改由 `qtContentWidth("detail")` 反算（不再写死 272/296px）、宽屏触达尺寸下限 32–36px 与浮层 `rpx` 尺寸的 `-wide` px 夹紧；改这些位置前先读 [`docs/design.md`](docs/design.md) §10.4；
- rail 的“发现 / 我的”固定在顶部，设置入口固定在底部，只有中间工具菜单滚动；主入口始终可见，不对工具滚动区发揭示目标。工具通过 [useQtSelectionReveal](<composables/use-qt-selection-reveal.ts>) 和原生 `scroll-into-view` 定位当前可用路由；挂载、路由/音源能力到货、字号和窗口改变会取消旧目标后重定位。无效路由、个人页族与设置族不定位工具菜单。实例 ID 隔离、卸载取消，不改变导航颜色或 go/back 语义。完整生产 SFC / 真实 Qt 模块及公共点击回归见 [导航回归](<../../tools/check-side-nav-reveal.mjs>)；Native-host 对齐模型不代替重新部署自定义基座后的原生几何验证；
- 全站 `navigationStyle: "custom"`：宽屏不画顶部标题，窄屏画功能性「返回 + 标题」栏；
- 设置子页与我的页族（收藏/本地/下载/最近播放/听歌报告/音乐助手/反馈/关于/个人信息）在桌面可用宽度足够时自动变成 `rail | 总览 | 子页内容` 三栏，中栏分别复用真实的设置总览（`qt-settings-overview`）与「我的」总览（`qt-profile-overview`）并高亮当前项；总览里的音乐助手入口按权限码 `user:ai:music:use` 显隐（无权限/未登录不显示，与 qt-pc 同一判定）；
- 竖屏底部导航是 `qt-tab-bar` 悬浮胶囊：左右缩 40rpx、高 120rpx、圆角 60rpx，发现 / 我的两个入口，路由当前项仍用 accentSoft（不是设置选项）。`qtTabBarFloatGapPx()` 根据完整 `navigationInsetPx` 判断系统栏是否已提供间隔，不随本页剩余 `safeBottomPx` 变换而跳动；无系统栏且确认无导航键时额外间距最多 24rpx（375px 屏宽为 12px）。`qtTabBarHeightPx()` 按实际间距、高 120rpx 和剩余安全区计算总占位，toast 与固定播放栏共用。固定模式下 `frame-dock` 让导航挂在框架根部，避开内容预留区；有歌时 `joined` 使用 88rpx 横向图文导航，与上方固定播放行共用圆角底座。原生设备像素先换逻辑 px，页面不能重复叠底部避让；
- Android `safeBottomPx` 表示当前窗口尚未避让的高度：原生导航栏高度需减去 `screenHeight - screenTop - windowHeight` 已留在窗口外的部分。窗口缩短后即使原生栏高不变也重新计算，防止设置页底部和操作表“取消”下方重复留白；真实 edge-to-edge 的导航键/手势条仍正常避让。页面及 `qt-sheet` 继续只消费共享值。`qt-action-sheet` 走 `footerFlush`：手机取消键只消费真实剩余安全区，`safeBottomPx=0` 时下方不加装饰垫条；滚动预算与垫条使用同一值。普通手机页的 `qt-sheet` 蒙层通过 `qtFixedPaneStyle()` 锚定完整 pane，避免页面预留迷你播放器区域把弹层抬高；不改变列表高度或滚动位置。宽屏和 `qt-page-frame` 提供的 `qt-sheet-in-workspace` 托管实例仍用 absolute，跨断点/深页覆盖也不逃出固定宿主；其余弹层（列表/按钮结尾）仍由面板 padding 让位。
- 切页安全区与窗口高来自同一次 `getWindowInfo()`，原生回调也更新整份几何；首帧零尺寸/读取失败保留上次完整快照，原生 `(0,-1)` 表示未知，不能当作无导航栏。Android 负值保留完整栏高，按窗口已消费高度计算剩余避让，不能先清零。框架 shell 显式使用快照高度且不参与 flex 收缩，再扣同快照的内容预留；不把原生根的即时缩短与上一帧 padding 拼在一起。手机/宽屏固定播放条、joined 底座和框架底部导航使用同快照的 `top`，避免切页短暂空白与二次下移；固定栏不继承悬浮球吸附动画。转屏、分屏、键盘 resize 与导航模式变化仍实时更新。
- 鸿蒙端四处平台差异已在组件内兜住：① 鸿蒙 **不注册 tabBar**（`pages.json` 的 `"tabBar"` 整块包进 `#ifndef APP-HARMONY`）——原生 Tabs 容器在追加第二个 tab 页时不生效，`switchTab` / `reLaunch` 到 tab 页都会回调 success、页面栈也变了，但原生视图不切换；切 tab 统一走 `qt-nav.ts` 的 `qtSwitchTab()`（鸿蒙 `reLaunch`，其它平台 `switchTab` + fail 兜底 `reLaunch`），不要再直接写 `uni.switchTab`；② 首页首帧 `getCurrentPages()` 可能还是空栈，`qt-mini-player` 改为 50ms 轮询补齐宿主注册（最多 1s）；③ 鸿蒙 **fixed 宿主里的 fixed 子节点收不到触摸**（点悬浮球没反应、事件穿透到下层），子级必须改 `position: absolute` 且 `left/top` 固定为 0（位置只由 fixed 宿主负责），否则会二次偏移、`clickable` 变 false；④ 鸿蒙 **`READ_WRITE_DOWNLOAD_DIRECTORY` 在手机上是 INVALID**（2in1 专属），系统 Download 目录写不进去，公共目录必须走 `DocumentViewPicker` 选目录 + `fileShare.persistPermission` 持久化 URI 授权，下载设置页「更改位置」与权限管理页对应条目都按此改写；
- 沉浸式页面可通过 `full-width` 保持全宽。

外观页（`pages/theme`）的自定义配色取色器：行内只展示色块 + 色码（整行可点），面板内三根色带（色相 24 / 饱和 16 / 明度 16 段纯色块）只做参照，精确取值用原生 `<slider>`（色相 `0–359`、饱和与明度 `0–100`，拖动实时预览），并支持直接输入 `#RRGGBB` 色码（省略 `#` 也接受，手输值不经 HSV 往返取整）。预置皮肤里的 `rgba()` 半透明令牌（卡片、描边）也照常可编辑：色块按原值显示、面板从实色起步、应用后保留原不透明度。契约见 [`docs/design.md`](docs/design.md) §7.5。

业务页面根节点不要再写不透明背景色，也不要自行挂 `qt-side-nav`，否则会盖住皮肤背景、造成重复导航。

导航请求统一由 `composables/qt-nav.ts` 协调：竖屏底栏、宽屏侧栏与工具入口只允许一条原生请求在途，等待期间合并为最后一次点击。组件不能用旧 `current` 属性吞掉回点当前 tab。切 tab 直接定位目标，由运行时回收非 tab 页；托管工具保持到目标成功后才卸载，按打开代次防止旧回调误关新工具。缺失回执的超时只释放导航锁，不自动重跳旧目的地。Android/iOS 保留 `switchTab`（有效失败才降级 `reLaunch`），Harmony 保留 `reLaunch`。延迟回执与连续点击回归见 `tools/check-navigation.mjs`。

## 歌名与歌手跑马灯

`components/qt-marquee/qt-marquee.uvue` 是单文本跑马灯：必填 `text`、`size-rpx`、`size-px`、`color`、`width-px`（视口最大逻辑像素宽，不含兄弟按钮）；可选 `weight`、`active`（默认开，页面隐藏时必须传 false）、`line-height-px`（落点已有固定行高契约时锁定行高，如 pt-title 的 metrics.titleLinePx、迷你条 38rpx 行；不传则用字号×1.4+4 默认）。外层由原生布局按文字自然宽度收拢，只用计算好的 px `max-width` 限制长文：短文本完整静止单份展示，歌手箭头紧跟文字；长文挂载第二份同文副本、按实测副本偏移做公告栏同款无缝循环（40 逻辑 px/s、单圈最少 3000ms，不回扫、不停顿、不做设备缩放换算）。组件随文字、可用宽、窗口宽、字号倍率、行高和宽窄档重测，卸载取消定时器与动画。旧 `gap-rpx` / `gap-px` 属性已删除。

2026-11-29 短歌手误滚动修正：溢出判断只测原文字，不包含循环间距；间距只加在溢出后挂载的副本左侧。歌手视口上限使用整行扣除来源、间距与箭头后的可用宽度，不再按字符估算提前限窄；短文字仍自然收拢，来源仍位于行尾。每次重测先停止旧动画并撤掉副本，避免长名换短名、窗口变宽或页面隐藏后保留旧滚动。已有回归源码补充短名、临界宽度、长短切换及失效回调场景；本次仅人工核对和差异检查，未运行测试、构建或设备验收。

播放页歌手、歌名（2026-11-14 用户裁定：单行跑马灯，放得下静止、溢出滚动）与当前歌词复用独立的 `qt-marquee`，收藏按钮始终有自己的 44px 命中区。唱片尺寸先扣歌曲信息、状态栏、安全区和底部控件预算，不能反过来挤掉文字。纯几何回归由 `tools/check-player-presentation.mjs` 校验，视觉效果仍须设备验收。

## 播放页歌曲信息与来源（2026-11-10）

`qt-playing-track` 是不访问播放器的展示组件：接收 `name / artist / sourceLabel / liked / active / widthPx / ink / muted / rail`，可选 `compact / cover`，输出 `collect(event) / artist / source / coverError`。普通态歌名最多两行，歌手复用跑马灯，来源与音质是无底色的普通文字标签（2026-11-13 去胶囊；同日二次裁定：歌手 `flex:1` 撑满整行，来源回到行尾最右）；三行（歌名/歌手·来源/词作）行距收紧——行间 margin 4→2px，歌手与词作行触控底 44→36px，来源命中区宽度仍 ≥44px；只有较长组合或窄折叠区域才把来源单独排到歌手下一行。中英文按各自字宽估计，`rail` 只用于 `compact` 态的小封面底色。收藏和来源仍有 44px 宽命中区。`compact=true` 用于展开歌词：小封面、单行歌名与歌手/来源摘要，收藏和来源仍有 44px 命中区。`playing-track-metrics` 使用实际 pane 宽度与整个窗口的 rpx 比例预算，歌手宽度参与 stacked 判定（页面预算与组件渲染共用同一 artist 文本）。单文本跑马灯无法同时负责标题、固定动作和来源，因此扩展此展示组件而不复制新信息栏。

`useCoverPalette(source, enabled)` 是媒体取色 composable，返回只用于展示的 `MediaPalette | null` ref；图片读取封装在 `services/media-image.ts`，纯配色与 64 项 LRU 位于 `services/media-palette.ts`。封面变化后延迟 120ms，通过原生 `getImageInfo/compressImage` 生成 32×32 缩略图，再使用 jpeg-js/fast-png 解码这个小样本；临时缩略文件读取后清理，不保留大封面位图。生成深色背景、正文、次要文字、播放按钮与轨道颜色，以及 1×128 渐变 PNG，通过现有 image 显示，兼容没有注册 canvas 的 Vapor 基座。运行用的 `services/vendor/media-codecs.js` 由 `npm run build:media-codecs` 从固定版本生成，适配 CommonJS 导出及 Android 不支持的 Latin-1 TextDecoder，不改图片解码算法；许可与再生成说明放在 vendor 目录，检查脚本验证产物一致。快速切歌、隐藏和卸载后的旧回调不得提交，不订阅播放进度。缺图、取色失败或 `qtPerformance` 降级时回落深色中性底，已有缓存同步用于首帧。画廊的默认背景仍为 cover；手选主题、色系或本地图片继续优先，经典唱片默认仍跟随主题。设置选中态不使用媒体配色。

画廊封面按约 0.765 倍屏宽且最大 300px 限制，并服从字号/控制区预算。非经典竖屏主播放按钮为 82×64px（窄屏会缩宽），经典保留 60px；展开歌词与封面页共用底部行高。顶部去掉“正在播放”文字。画廊横竖屏复用完整歌词列表，左对齐显示每句及其译文/罗马音，跟随播放并允许手动上下浏览；点击不跳播或收起，长按复制，顶部唱片按钮返回封面。逐字填充、实测行高和手动浏览后恢复跟随复用现有时间轴，不另开计时器。纯净歌词继续使用 `qt-focus-lyrics alignStart`，律动保留居中与原时间轴。

换源候选复用 `qt-action-sheet` / `qt-option`，`SheetAction.description` 可提供次要信息：主行保留完整歌名和版本名，副行展示歌手、包内平台名、有效时长和专辑。行高随内容换行，列表原生实测后贴合内容，超出可用高度时独立滚动，“取消”位于列表外。打开、候选更新及窗口/字号变化重新测量，关闭/卸载使旧测量失效；选中项随最终高度重新定位。使用音源和检查音源继续经过原有详情与播放守卫。

播放器用页级 `setNavigationBarColor` 保证深色媒体背景下的系统状态栏可读，不切换应用主题。导航和舞台直接消费逻辑 px 安全区，不把状态栏高度除以取整后的 1rpx。

来源与音质面板使用 `QtOption.rowMinHeightPx=44` 与 `labelAlign="center"`，行高下限在原生根节点实现，8px 上下留白放在正文容器内；长名称、说明和大字号可自然撑高。不能给组件外壳简单叠加 `min-height:44px` 与 dense 行上下 padding，否则 Android 实际行高会涨到约 65px。左右两列的分组标题和选项标签都在各自列内居中，视口按相同行高预算，当前来源及音质继续自动露出。

`qt-playback-source-sheet` 是当前播放的业务适配器，复用 QtSheet / QtOption / selection-reveal，不复制通用选择控件。`visible / source / quality / local / podcast / fileText / section` 为输入，输出 `update:visible / source(id) / quality(id)`。名称、启用顺序与音质来自音源包注册表和生效档位清单，账号或包更新会重新计算；无效 ID 不冒充选中。它与改变首页浏览来源的 `qt-source-switcher` 分开：只发出播放动作，由页面搜索所选平台并保存该歌曲的播放来源。

播放命中备用来源后，选择原曲所属平台会直接提供已知原曲的检查与播放入口，候选副本清掉备用 URL；原曲不依赖会排除自身 ID 的换源搜索结果。再次切歌或修改配置后，旧面板选择仍会失效。

显示来源与音质按正在使用的 URL 读取，包含保存的播放偏好和跨源兜底；预检另一档音质不会提前改写仍在播放的标签。本地优先命中显示“本地文件”，音质由文件决定；播客显示“播客音频”，不展示音乐平台档位。换源和换音质保留原歌曲身份、队列、当前进度、暂停状态与私人电台会话，迟到的切歌/配置请求不能提交。

顶部三入口与“模式 / 上一首 / 播放暂停 / 下一首 / 队列”在四风格中常驻。保留 `classic / rhythm / gallery / focus` 与原存储结构，背景仍独立于风格；转屏不重置正在展开的歌词。紧凑页固定底部控制，优先压缩封面，极短窗口的歌曲信息允许滚动；宽屏左封面和歌曲信息、右歌词，工具不足一行时移到独立次行。短横屏左栏保留完整内容高度，溢出时从顶部滚动阅读歌曲与来源，底部控制预算不变。导航、收藏、侧键、工具与来源行均保留至少 44px 命中区；手机固定迷你播放栏同时保留上一首、播放暂停、下一首，其他浮动模式保持原交互。设置页保留现有 UI，底部 Tab 只在主 Tab 页显示。

已挂载的迷你播放器按共享窗口重新绑定封面、文字和控件的 px 尺寸，避免宽屏缩回竖屏时旧 rpx 比例挤掉歌名。`qt-icon` 的 size 调用方式仍为紧凑 rpx / 宽屏 px，内部统一换算当前 px；不增加轮询，也不重挂播放器。播放设置的音效说明跟随真实 capabilities，部分支持与完全不支持分别显示，不引用已删除的旧变量。

来源元信息只随歌曲、配置及取链事件更新，不增加进度轮询；URL 元信息与既有 80 条播放地址缓存一起淘汰，搜索缓存上限 32 组、每组 20 首、有效期 10 分钟，结束请求释放守卫。`check:playback-source` 执行真实服务、页面动作和组件模板，覆盖包清单、异步更新、本地/播客、暂停重推及宽屏/折叠区域的五档字号；这些模拟边界检查与 HBuilderX 编译、重新部署后的设备验收分开记录。

## 约束

该模块严格避免 uni-app x Vapor 不支持或容易触发编译错误的 CSS 写法，尤其是：

- 后代选择器、子选择器、兄弟选择器；
- `:first-child`、`:last-child` 等伪类；
- `max-width: 100%`；
- 未经验证的 Web-only 样式；
- **只写 `border-width` 不写 `border-style`**：Vapor 下不会画出任何边框（样式默认 `none`），而 `border-color` 默认是 `#000000`，所以必须在该边确实有颜色时才补 `border-style: solid`，否则会画出一条黑边（见 [`docs/design.md`](docs/design.md) §5.3）；
- **`box-shadow`**（uni-app x Android 上会导致点击穿透 / 命中丢失，实证见 `docs/ui-review.md` §1）——层级一律用 `border` + surface 色差表达，纯装饰不可点击容器可用极轻 shadow。

宽屏尺寸优先使用运行时计算的 `px`，手机端固定尺寸可以使用 `rpx`。

标签组 `qt-segmented` 的间距由可选 prop `item-gap`（px，默认 0）控制：短标签紧贴时页面显式传值拉开，未传值的既有页面样式不变（见 [`docs/design.md`](docs/design.md) §6.9）。

标签组 `qt-segmented` 的标签数量不定时用可选 prop `scrollable`（默认 false）改成横向滚动：每项按内容自适应宽度，超出部分左右滑动查看；选中项被外部改动（进页面恢复、换包重算）时组件会自己把该标签滚进可视区，不需要页面额外处理（排行榜音源 tag 随数据包增减，见 [`docs/design.md`](docs/design.md) §6.10）。

## 批量选择与批量管理条

`components/qt-batch-bar` 支持「下载」「收藏」「加入队列」「取消」。选择状态由 `composables/use-batch-select.ts` 管理，详见 [`docs/design.md`](docs/design.md) §6.11。

```vue
<view class="list-head">
  <qt-batch-bar
    v-if="selecting"
    :count="selectedCount"
    :total="visibleTracks.length"
    size="md"
    @toggle="toggleSelectAll"
    @download="onBatchDownload"
    @collect="openBatchCollect"
    @enqueue="batch.batchEnqueue(visibleTracks, selectedKeys)"
    @cancel="exitSelect"
  />
  <template v-else><!-- 常规页头 --></template>
</view>
```

- 默认 `bar` 横向单行。宽屏左栏使用 `column`，将全选和计数、加入播放队列、下载 / 收藏 / 取消分成三行。
- `enqueue` 由宿主传入当前显示顺序的歌曲和勾选键。只追加可见的选中歌曲，保留勾选和当前播放进度。
- `bar` 档**不自带外框/背景/外边距**，且**必须放进横向 row 容器**（根节点 `flex:1` 撑满宿主行）；`column` 档是独立块，不要放 row 容器；
- `md` = 96rpx / 60px（对齐列表页头），`lg` = 132rpx / 76px（暂无调用方，保留备用），只对 `bar` 档生效——**必须与宿主行等高**，否则切换选择态整页会跳；
- `total` 传**可见集合**条数（有筛选时传全量会让「全选」勾上看不见的歌）；
- `qt-song-row-lite` 已内置选择态，宿主直接绑 `:selecting` / `:selected` / `@select`，不要再自己加复选框；宿主 `list-item` 最好不绑外层 `@click`、单靠组件事件（每日页模式），若保留双层绑定（歌单详情页模式）处理里必须 `if (selecting) return;` 早退，否则一次点击既勾选又播放；
- 批量收藏复用 `qt-playlist-picker` 的 `batchMode`（`:song="null"` + `@toggle` + `:create-playlist`，见 §6.12），**批量场景要挂载第二个 picker 实例**，不要和单曲 picker 共用；
- 回执走**底部居中**轻提示（`stores/toast.ts` 的 `qtToast` / `qtToastSuccess` / `qtToastError`），**不要写进页头行**（文案长度会把页头右侧按钮推来推去）。

## 临时提示（toast）

全站临时提示只有一条路：`services/toast.uts` 的 `qtShowToast(options)`（页面/.ts/.uts 都能 import），落到 `stores/toast.ts` + `qt-toast-host`，在**屏幕底部水平居中**渲染，位置让开底部 TabBar。

```ts
import { qtShowToast } from "@/services/toast";
qtShowToast({ title: "已加入下载队列", icon: "success" });
qtShowToast({ title: "网络较慢，请稍后重试", icon: "error" });
```

- **不要再调 `uni.showToast`**：原生 Toast 的位置/字号/直角黑底由各家 ROM 决定，安卓与鸿蒙长得不一样。全站 249 处调用已在 2026-10 一次性迁到 `qtShowToast`。
- `icon` 决定档位：`success` 绿勾、`error`/`fail`/`exception` 红色感叹号（停 6 秒）、`none` 与缺省是普通档（蓝信息图标，停 3 秒）；`loading` 不弹提示（转圈用 `qt-loading` 自己表达）。
- `duration` 已不生效，只为兼容老调用点保留。
- 图标 `alert` 是给出错档用的，别删（`tools/check-uvue.mjs` 会因 UNUSED 报错）。
- 需要用户动手处理的错误仍要写在页面里 —— 浮层几秒就走，只适合「知道一下就行」的回执。

## 全局字号缩放

`stores/font-scale.ts` 提供应用级文字大小切换（很小 / 小 / 标准 / 大 / 很大，倍率 0.85 / 1.0 / 1.15 / 1.3 / 1.5，**默认标准档 = 1.15**）。
Vapor 禁用 CSS 变量且文字样式不继承，所以缩放只能逐 `<text>` 绑内联样式：

```vue
<text :style="('color:' + theme.skin.text + ';') + qtFont(25)">标题</text>
<text :style="qtFontDual(26, 15)">紧凑 26rpx / 宽屏 15px</text>
```

- `qtFont(baseRpx)` / `qtFontPx(basePx)`：单一基准；
- `qtFontDual(baseRpx, widePx)`：**凡是有 `-wide` px 覆盖的节点必须用它**——内联 `font-size`
  会压掉 `-wide` class 的宽屏覆盖，必须把两个基准一起交给它按 `layout.isWide` 分支；
- helper 输出与 class 原值的关系只由倍率决定（`scale = 1.0` 时逐位一致）；
  默认档已从 1.0 上调为 **1.15**，即开箱渲染比历史上大 15%，`scale = 1.0` 现在是「小」档。

设置入口在「主题」页的「文字大小」卡片。完整说明见 [`docs/design.md`](docs/design.md) §6.8。

### 全局字体与内置默认字体（2026-12-07）

`stores/font-scale.ts` 同步管理全局字体风格（`studio` 雅致新黑默认 / `system` 系统黑体 / `light` 轻盈细体 / `serif` 雅致宋体 / `custom` 自定义 `.ttf`/`.otf`），并由 `qtFont*` 助手与手动排版组件统一注入单字体名 `font-family`。

- **内置默认字体 `QtStudioSans`**：基于 IBM Plex Sans SC `Text` 字重（SIL OFL 1.1）子集化并重命名，覆盖 GB2312 + Big5 一级常用字 + 日文假名 + 全量 ASCII/Latin-1 + 项目用字，产物位于 `static/fonts/qt-studio-sans.ttf`（2.22 MB）及 `static/fonts/OFL-1.1.txt`。
- **加载与容错**：通过 `ensureBuiltinFontLoaded()` 调用 `uni.loadFontFace({ global: true, family: "QtStudioSans", source: "url('/static/fonts/qt-studio-sans.ttf')" })`，带并发去重、未加载自动回退系统字体，并在 `App.onLaunch` / `App.onShow` / 外观页 `onShow` 自动重试。
- **入口与重置**：外观页「字体风格」卡片（1+2+2 布局）支持预设切换与自定义字体导入，设置搜索已收录相关关键词；缓存页「恢复默认设置」会清理 `qt-ui-font-style` / `qt-ui-font-custom-source` / `qt-ui-font-custom-name` 并调用 `fontScale.resetAll()` 回到默认 `studio`。

平台红线、整改进度与剩余问题清单见 [`docs/ui-review.md`](docs/ui-review.md)。

## 骨架屏与扫光带

加载态统一用「骨架屏 + 全页共用一条斜向扫光带 + 60ms 错峰浮现」：

```vue
<view class="sk-host">
  <!-- 真实首屏行与骨架同形同位 -->
  <view v-for="(row, i) in headRows" :style="reveal.itemStyle(i)">…</view>
  <!-- 骨架整层只挂一处，光带也只挂这一处 -->
  <view v-if="skeletonOn" class="sk-layer">
    <view v-for="ri in skeletonRowCount" :style="reveal.skeletonStyle(ri - 1)">…</view>
    <QtSkeletonShine :visible="shining" />
  </view>
</view>
```

- `composables/use-qt-reveal.ts`：`startReveal(n)` 排 60ms 错峰时间轴，`itemStyle` /
  `skeletonStyle` 给出成对的反相透明度；**光带每页只挂一条**，每块骨架各挂一条会变成一堆
  各自闪烁的碎片；
- `qt-skeleton-shine`：`visible` 控制显隐，`duration` 默认 1500ms，`angle` 默认 20°，
  扫光强度按主题给（浅色 0.78 / 深色 0.48）；
  放在 `position:relative` 的骨架容器最后一个子节点；
- 骨架块底色是光带对比度的另一半：贴图峰值 0.95 + 底色 `rgba(25,29,38,0.18)` 是 2026-10
  真机截图量化后的定标值（早先 0.70 + 0.08 实测只有 6.7% 对比度，用户「完全看不出来」）；
  贴图峰值是全主题上限，主题差异由光带自己的 opacity 表达——白色光带压在深色底上的
  对比度是浅色的 4.3 倍，用户 2026-10 反馈「扫光太亮」后定为浅色 0.78 / 深色 0.48
  （浅色 12.4% / 深色 32.7%，模型见 `shots/contrast-model.py`）；
- 骨架行数必须等于真实首屏行数，否则数据到达时整页会跳。

### qt-skeleton-list：整层骨架（推荐直接用这个）

`components/qt-skeleton-list/qt-skeleton-list.uvue` 把上面那套「同形骨架 + 一条光带 + 错峰浮现」
封装成一个组件，页面只需要给形状和行数，不用再逐节点写骨架几何：

```vue
<!-- 曲库 / 搜索这类 scroll-view：真实行先渲染，骨架整层盖在上面 -->
<view class="sk-host">
  <view v-for="(row, i) in rows" :style="reveal.itemStyle(i)">…</view>
  <QtSkeletonList v-if="skeletonOn" kind="song" :rows="SKELETON_ROWS"
    :revealed="reveal.revealedCount.value" :lifted="skeletonLifted" :shining="shining" />
</view>

<!-- list-view / list-item 这类原生虚拟列表：骨架独占一个 list-item，数据到了整条换掉 -->
<list-item v-if="loading && items.length == 0" class="sk-item">
  <QtSkeletonList kind="notice" :rows="SKELETON_ROWS" />
</list-item>

<!-- 首页这种「多块独立数据源、逐块上屏」的页面：不进 overlay、不做错峰，直接 v-if -->
<view v-if="loading && songs.length == 0" class="sk-fill">
  <QtSkeletonList kind="row" :rows="8" :columns="2" />
</view>
```

| prop | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `kind` | `tile` \| `row` \| `song` \| `card` \| `chart` \| `notice` \| `feedback` \| `text` | `song` | 骨架形状，每个形状的尺寸都对齐一个真实行类（见组件头注释里的对应表） |
| `rows` | `number` | `6` | 骨架行数，必须等于真实首屏行数 |
| `revealed` | `number` | `0` | 已浮现行数，传 `reveal.revealedCount.value`；用 list-item / v-if 方案时不传 |
| `lifted` | `boolean` | `false` | 盖在已渲染的真实行上（`position:absolute`），真实行数为 0 时传 `false` |
| `shining` | `boolean` | `true` | 是否挂扫光带；骨架已盖住内容、或这块会被截图导出时关掉 |
| `cardWidth` | `number` | `0` | `card` / `chart` / `tile` 每块宽度（px），`>0` 时套到骨架上；`tile` 的方形封面边长也跟随它 |
| `gap` | `number` | `0` | 仅 `tile`：块间横向间距（px）；`0` 用形状自带间距。首页歌单架的间距按窗口宽算，所以由页面给 |
| `nowrap` | `boolean` | `false` | 仅 `tile`：单行不换行（横向滑动的歌单架）；默认换行网格（宽屏歌单网格） |
| `columns` | `number` | `0` | `>1` 时每块按 `100/columns%` 切分并换行（宽屏新歌是 50% 定宽两列） |

三个使用红线：

- **页面只能传 prop，不要给 `QtSkeletonList` 传 `class` / `:style`**：组件根节点自己绑了 `:style`，
  透传合并不可靠（同 `qt-skeleton` 的警告）；
- **骨架容器不要复用页面的 `.empty`**：那里通常带 `padding:140rpx 0` + 居中，会把骨架压窄。
  用独立的 `.sk-item` / `.sk`，`padding:0` + 与真实行相同的内边距；
- **放进 `flex-direction:row` 的容器里要包一层满宽容器**：骨架组件根节点是 flex item，
  直接塞进 `row` / `row+wrap` 网格会被压成内容宽，百分比宽度和换行全部失准
  （首页的 `.sk-fill{width:100%}` 就是干这个的）。

`use-qt-reveal.ts` 的 `resetReveal()` 是每轮加载的必调项：`revealedCount` 结束后停在
`QT_REVEAL_ALL(999999)`，不重置的话第二轮的骨架行会一直透明。

完整说明见 [`docs/design.md`](docs/design.md) §6.7。

## 窗口同步与跨断点状态（2026-11）

- `use-qt-layout.ts` 仍是唯一窗口快照与断点来源：compact `<600`、medium `600–899`、wide `900–1279`、desktop `>=1280`；`isWide` 仍为宽度 `>=900` 或横屏且宽度 `>=600`。
- `qt-page-frame` 通过页面 `onResize` 立即调用 `refreshQtLayout()`；托管工具框架不重复注册宿主生命周期，前台每秒轮询仍作为平台兜底，后台暂停。无效/零尺寸中间态不覆盖最后有效快照，`sizeEpoch` 仅在有效宽高变化时递增。
- `qtRpx(n)` 始终订阅响应式 `layout.windowWidth`，同一档位内缩放也会作废 computed 缓存；比例仍是原生 `windowWidth / 750`，不得封顶。初始化前保留真实窗口查询兜底，但早于 `useQtLayout()` 求值的 computed 也会订阅更新；初始化后只读共享快照。
- `qt-wide-workspace` 只保留**当前活动 pane**。跨宽窄断点不清 `route`、不递增 `openSeq`、不重新挂载；窄屏继续全屏展示同一工具，撤掉停靠 rail/播放栏，框架标题返回先关闭可见工具。窄屏新入口和深页仍走原生导航，不在 resize 中自动导航，不恢复多个隐藏 pane 保活。
- 自动回归运行 `npm run check:responsive`；共享窗口和工作区测试使用合成 `uni` / 生命周期边界，不能代替 HBuilderX Vapor 编译、旋转后实际滚动与触控验证。

## 下载设置与自定义下载目录

下载设置是独立一页（`pages/download-settings/index`），包含保存位置、默认音质、文件名格式、同时下载数、同时下载封面 / 歌词。

「下载保存位置」在 Android 上可以改成任意目录：

- 点该行直接拉起系统文件管理器选文件夹（PC 端同款交互，行即入口）；
- **先查权限再选目录**：写自定义目录走 `java.io.File` 直写，必须先拿到「所有文件访问」（Android 11+）或 `WRITE_EXTERNAL_STORAGE`（Android 10-），否则一定写失败；
- 鸿蒙手机的系统选择器不支持选文件夹（`FolderSelection` syscap 仅 2-in-1 可用），该端保持 `/Download/QtDownload/Music` 并给说明；
- 选了自定义目录后设置页多出「恢复默认位置」一行；改目录只影响之后的新下载。

完整说明见 [`docs/design.md`](docs/design.md) §6.13。

## 播放设置

播放设置是独立一页（`pages/play-settings/index`），按四组组织现有设置：

- 播放习惯：启动时自动播放音乐、默认倍速、定时关闭、同时播放、无缝播放。
- 界面与歌词：迷你播放器、蓝牙车载歌词。
- 声音与输出：均衡器、升降调、32bit 浮点输出、软解优先、音量增强。
- 缓存管理：音乐缓存上限，保留预设和「自定义…」页内输入弹层。

交互与数据来源：

- 「启动时自动播放音乐」默认关闭，复用 `qt-switch`，宽窄屏共用一行。偏好由 `services/playback-preferences.ts` 读写，启动行为由 `services/startup-playback.ts` 在 `onLaunch` 执行一次；开关修改不会立即起播，回前台也不触发续播。私人 FM 的启动恢复遵循同一开关。
- 设置主页只留一行入口；本页使用同一份设置模板，在实际内容宽度足够时分为两列，较窄的设置工作区和手机保持单列。
- 倍速 / 原生设置仍从播放层读；睡眠状态在 player，记录原请求 `sleepRequestedMinutes`，播放页与设置页共用 `services/player-setting-options.ts` 的清单和选中判定（-1 为播完当前歌曲，正数为实际分钟，0 关闭）。各页只保展示 / 弹层状态，设置主页不复制副本；
- 每次 `onShow` 都与原生层重新对账（`audioPlayer.rate` / `getConcurrentMode()` / `getCacheLimitMb()` / `getGapless()`），所以「清除全部缓存与数据」复位后进页面看到的是真实值；
- 自定义缓存上限用页内输入弹层，不用 `uni.showModal({ editable: true })`（该输入框在 App 端不渲染）；
- **无缝播放**（默认关闭，与 qt-pc 同名设置对齐）：只做「提前把下一首的播放地址取好」（写 `musicApi` 的 urlCache，切歌时取链直接命中），不改 current/时间线、不调原生 `resolveDone`（无挂起请求时会被丢弃）。Android 的 media3 时间线本就预缓冲下一条目，取链一快就无缝；鸿蒙是「一次只解析一首」的串行模型，只能缩短取链时间。开关只落 `qt-playback-gapless`，原生无对应配置；行内开关复用 `qt-switch` 的统一红色状态，不再复制 `.toggle`。绑定 `:model-value` + `@change` 原更新函数，避免 `v-model` 后再反转造成双翻。

完整说明见 [`docs/design.md`](docs/design.md) §6.14。

## 本地音乐扫描

本地页（`pages/local/index`）的扫描范围是整块共享存储：原生层 `scanLocalAudio` 直接查 MediaStore 音频库，不做 `IS_MUSIC` 过滤，返回的就是系统认定的全部音频行。

- **不按 `is_music` 过滤**。Android 的 `is_music` 是「目录启发式」的产物——文件落在 `Ringtones/` 名下就是 0，哪怕它是首完整的歌；应用自己的按钮音效反而常常是 1。更要命的是 SQL 三值逻辑：手工插入或标签未补全的行 `is_music` 为 NULL，`IS_MUSIC != 0` 求值为 NULL（假），整行被静默丢弃，用户自己放进下载目录的歌就是这么消失的。
- **默认排除系统音，并提供开关**。`Ringtones/`、`Notifications/`、`Alarms/`、`Recordings/`、`Cache/`、`Android/data|obb/` 这些目录下的音频默认不显示；勾上「包含系统音」（导入配置页的扫描规则卡片，或列表页右上三点菜单）即可放出来。判断只看路径，不看 `is_music`。
- **过滤在页面层**，所以开关一开立刻重算，不需要重新扫描；原生层始终返回完整音频池。
- **TITLE 为空时退回文件名**（去掉扩展名），时长缺失的行照常列出（显示 0），不再像以前那样直接跳过。

完整说明见 [`docs/design.md`](docs/design.md) §6.15。

## 歌单详情红心

歌单详情页（`pages/playlist/index`）hero 里只有一颗红心，本地歌单和在线歌单共用同一个外观与同一个处理函数：

- **在线歌单**：点一下收藏 / 取消收藏，状态来自 `player.isPlaylistSaved(pl)`。
- **本地歌单**（`platform === 'local'`）：红心恒为实心——自己的歌单按定义就在收藏里，没有「未收藏」状态；点一下弹二次确认，确认后即删除歌单。本地歌单的「取消收藏」就是删除，所以确认文案必须写清后果。
- 排行榜与专辑不显示这颗红心（榜单无本地实体，专辑收藏无意义）。

**详情页一套模板**（2026-10-22）：`pages/playlist`（歌单 / 专辑 / 排行榜）与 `pages/artist`（歌手）共用同一套结构——宽屏左栏 272px 信息卡（封面 + 标题 + 简介 + 数量 + 播放全部/加入队列/批量）+ 右栏歌曲列表，竖屏信息卡 + 吸顶操作条 + `qt-song-row-lite` 行。差异只有：歌单页多一颗收藏红心、专辑页多一条数量行、歌手页保留分页进度行（作品可能几千首）。**专辑与排行榜没有独立页面**，都是 `pages/playlist` 的 `type` 分支。

完整说明见 [`docs/design.md`](docs/design.md) §6.16。
## 2026-11-06 音乐 HD 布局

首页宽屏采用通栏横向歌单架、精选与推荐/FM/播客入口，以及按可用宽和字号变化的 1–3 列歌曲/榜单；不再让榜单独占右侧列。首页快捷入口走 `qtRailNavigate`，宽屏宿主内使用现有单活动工具 pane。普通手机布局继续使用原模板。

`composables/hd-layout.ts` 只接收有效内容宽与字号倍率，提供 `qtHdHomeMetrics` / `qtHdPlayerMetrics`。封面控制在 136–180px，几何计算不依赖屏幕物理像素。底栏主控 40px 触达区，进度使用原生 slider，并核验拖动所属歌曲与播放代次。`qtPlayerBarHeightPx()` 是底栏、frame 和浮层让位的唯一来源，含一次安全底边。

左侧 rail 保持 64/96px，设置固定在底部，菜单可滚动，字号增大时行高同步增长。首页、本地合辑、播放栏继续使用 runtime theme 与全局字号；不额外叠加品牌标题栏。
## 2026-11-06 渲染与交互性能

- 悬浮唱片的角度与位置仍跨页面共享；`miniPlayerMount()` 返回实例 token，显隐通过 `miniPlayerSetVisible()` 登记，卸载按 token 注销。可见、前台、竖屏且正在播放时才调度一个 rAF；角度最多约 30 次/秒提交，播放时钟和音频进度不降频。隐藏页面保留最后帧并取消对旋转值的订阅，重新显示时直接读取最新角度。
- `miniPlayerSetForeground()` 由 App 的 onShow/onHide 驱动。窗口观察在模块层注册一次，不跟随第一个页面的组件作用域销毁；一轮窗口变化只执行一次悬浮播放器定位和坐标保存。
- 内容宽度 cap 栈以最后一个 active owner 为准，而不是最后存活的页面。`qtPushContentWidthCap(px, active = true)` / `qtUpdateContentWidthCap(token, px, active = true)` 同时登记宽度与可见性；frame 在 onShow/onHide、工具切换与工作区刷新时核对身份，隐藏页更新宽度不会收窄发现页。仅有效宽度变化时通知，相同宽度、被覆盖更新及等宽 push/pop 的零重算契约保留。
- `QtWideWorkspaceState.hostRoute` 固定记录打开工具时的宿主；`qtPaneOn(route, hostRoute)` 只给该宿主挂活动 pane，工作区根节点同步过滤归属。深页覆盖及宽窄切换保留同一工具实例，关闭才清空归属。发现页与我的页各传自己的显式 host，避免两个保留的 tab 重复挂工具。新增 `check:responsive` 的内容宽度生命周期回归（冷启/返回/双宿主/隐藏 resize/真实路由族），仍需 Android Vapor 编译和设备验收。
- 图标 SVG 缓存限制为 384 条，避免连续自定义颜色预览导致会话内存增长；清理只移除缓存，已渲染 image 使用的字符串不变。
- 搜索结果只挂载当前分类，其他分类保留数据。去重采用 Set，保持首次出现顺序；综合预览只构造 20 首歌曲、6 个歌单、8 位歌手、6 张专辑的行，不先构建全部已翻页结果。
- 回到顶部只读取共享窗口快照；宽屏固定 40px 容器、28px 图标，竖屏避让底部导航与安全区，图标跟随皮肤。

新增 `check:ui-performance` 验证以上实际源码行为，属于模拟边界下的工作量计数，不是设备 FPS/功耗实测。手机首页精选按钮为“打开歌单”；首页标题、横向歌单架行高随全局字号增长。
## 蓝牙车载歌词兼容模式（2026-11-06）

入口：设置 → 播放设置 → 蓝牙车载歌词。复用 `qt-action-sheet` 单选，三项为打开、歌手栏（保留歌名）、标题栏（兼容部分车机）。默认“打开”（模式 0）保留整首歌词到扩展元数据，不替换歌手或标题，能否显示取决于车机兼容性；模式 1/2 才启用对应字段替换。设置按 `qt-car-lyric-mode` 持久化，重置设置恢复默认模式。Android 支持，其他平台明确显示暂不支持。

该功能不是通用 AVRCP 歌词协议，也不保证进入车机专用歌词区域。检测到已连接的蓝牙 A2DP 音频设备时，原生按播放进度把当前歌词行写入所选标准媒体字段。无法区分车机与蓝牙耳机，也不保证该设备就是此刻音频路由；系统通知、锁屏等媒体控制器可能一起看到替换文字。部分接收器缓存元数据而不刷新。

歌词行跟随不依赖桌面歌词开关或播放页存活。选回默认“打开”、断开蓝牙、空行和无时间轴歌词恢复普通歌曲信息，扩展歌词仍保留；切歌的原生代次阻止旧歌词异步写入，停止和服务销毁清理轮询。兼容模式使用既有播放器位置，500ms 检查、非空行更新限频约 1 次/秒、相同行不重复发；不用音频网络流传输歌词。解析普通 LRC、多时间戳与归一化逐字行，使用播放页的歌词偏移。播放 URI、封面、评分与其他 extras 保留。

新增原生接口后必须重建自定义基座或完整安装包。`check:car-lyric` 使用实际实现及模拟 Media3/蓝牙边界验证，不能替代真实手机、车机和锁屏后台验收。

## 2026-11-07 托管侧栏滚动

宽屏托管导航补充（2026-11-07）：打开工具页时，`qt-page-frame` 卸载宿主页的 fixed 侧栏，由 `qt-wide-workspace` 独占导航。仅用不透明覆盖层遮住旧侧栏会保留其原生 ScrollView 触摸命中，导致每日新歌等页面的可见工具区无法手动滑动；关闭工具页后重新挂载宿主页侧栏，发现/我的与底部设置仍保持固定。

## 2026-11-06 本地优先与私人 FM 会话

本地优先始终生效，播放设置不再展示对应说明行或开关。所有歌曲统一按显式本机地址、下载身份、本地曲库身份、元数据护栏匹配查找，存在且可读才播放；未命中才取在线地址。收藏保留本机 URI，旧收藏在播放时回填；不把在线身份改成本地身份。封面和歌词共用延后执行的内嵌检查，再读本地缓存，缺失时联网；歌词跨启动缓存有界，封面保存私有缓存。通知封面也等待内嵌结果。无缝播放的在线预取只在 Wi-Fi 发起，移动网络仍可按需播放在线歌曲、补齐缺失资源。

私人 FM 保留画像排序、分批补歌和不喜欢反馈；普通队列快照与 FM 状态同键持久化，进入前无队列也保存空快照。退出恢复原队列/位置/模式并暂停；冷启动保留 FM 当前歌曲、队列和进度，是否续播只由启动自动播放设置决定。账号 FM 恢复时核对来源与账号授权，补歌前重新准备上下文，不沿用旧进程游标。外部点歌、播放歌单、手动入队立即退出 FM；FM 页点“接下来”保持会话。异步开始被取消或用户换歌后不能重新接管；队尾暂停而非循环旧推荐。

## 2026-11-06 DLNA 投屏

Android 播放页和 HD 播放栏增加投屏入口，`qt-dlna-sheet` 作为业务适配器复用 `qt-sheet`、`qt-option`、`qt-button`，提供设备搜索、选择、断开和切回本机。宽窄屏与当前选择定位复用共享布局和 selection-reveal；接收端不支持的拖动/音量控制禁用。2026-11-09 已通过共享原生能力接入 HarmonyOS 和 iOS，两个平台也使用同一入口和业务适配器。

原生网络与媒体代理位于 `qt-audio-player/utssdk/app-android/dlna.uts`，系统媒体控制由独立 `DlnaSessionPlayer` 路由到远端，本地播放器停止解码。电视使用自身播放器界面；音乐及私有封面通过当前会话的令牌 URL 提供，支持单段 Range；切歌/设备切换使用代次隔离。改动原生插件需要重建自定义基座。


固定播放栏的手机控制区为上一首 / 播放暂停 / 下一首，上一首复用 player.previous，拖动手势结束不会误触。封面展示统一走 player.coverOf：内嵌优先，其次磁盘缓存，再由歌曲原平台或歌手歌名搜索联网补齐。图片加载失败走有节流与并发去重的 recoverCover，不会重取音频。封面缓存使用 URI 安全的 v2 文件名，旧百分号文件名经 FS 迁移；空本地标签的诊断不再声称只能显示默认图。回归入口 check:cover-recovery。

本地封面搜索忽略文件名末尾的重复下载编号（如 `自由的你 (1)`），保留 Live 等版本标签；在每个来源的前五项中核对歌名、歌手和已知时长，避免拿到翻唱或演唱会图。异步封面回填替换响应式歌曲记录，保证已挂载的播放栏立即更新。

## 2026-11-07 歌词中心聚焦

[lyric-presentation](<composables/lyric-presentation.ts>) 提供 `lyricFocusAt(distancePx, viewportPx)` 与 `lyricTextFocusStyle(color, blurPx)`：歌词在实际视口中心清晰，邻近行可读，远行逐渐淡出并柔焦。手机主句基准为 44rpx、行间留白为上下各 28rpx；宽屏沿用原 px 字号与布局。高亮只变字重/颜色，不放大，因此已测行高不会随播放位置改变。浅/深皮肤与封面态共用原有前景/背景，不额外叠深色遮罩。

主句、罗马音、译文及逐字底层/填充层都直接设置文本样式。柔焦使用有明确颜色的原生 `text-shadow`，清晰态恢复文本颜色并清除阴影；不引入 `filter:blur`、Web 裁字、原生插件或新的播放时钟。几何未实测时保持可见清晰；实际 `@scroll`、80ms 合并尾帧、4 秒手动浏览窗口、点行 seek 与偏移逻辑保持原契约。

`check:player-presentation` 同时运行原播放器检查、公开展示函数回归与既有歌词视口回归。函数/静态检查不代表原生绘制、逐字柔焦裁边、长双语及五档字号的设备验收；仍需真实 HBuilderX 编译，并在可用设备上核对紧凑与宽屏。


## 2026-11-07 侧栏导航位置保持

侧栏改用 `useQtNavScroll`：发现、我的和托管工具页共享本次运行的工具区滚动位置，固定/停靠侧栏换挂及原生 tab 返回都恢复。点击已完整可见的私人 FM 等入口仅更新高亮；从其他入口打开不可见工具时，实测当前视口并最小滚动露出。手动滑动不会被选中项拉回；隐藏页面的回执不能覆盖位置，字号/窗口/能力变化重新测量并夹住偏移。继续卸载被覆盖的宿主侧栏，避免原生触摸重叠。`check:responsive` 覆盖真实 SFC 换挂、最近边缘、保活返回、隐藏回执及 20 个窗口/字号组合；原生触摸另行设备验证。


## 2026-11-07 歌单分类悬浮面板

歌单广场宽屏只展示一行分类，全部分类入口放在同一行右侧并预留字号自适应宽度，行高按 `qt-option` 共享字号度量加 8px 间距计算，不继承手机的 72rpx 固定高度。全部分类复用已有专用锚定面板与 `qt-option`：在工具条下方浮起，圆角、主题实色底、细描边与轻阴影，透明外层点击收起，不推挤歌单列表。`qtOptionChipRows(items, available, gap)` 共享标签度量并保持分类顺序。面板独立纵向滚动，高度不超过半屏并受实测页面剩余空间限制，避开固定播放栏；打开定位已选分类，选中立即收起。手机保持标题栏入口，面板与全宽 page-frame 对齐（不再扣宽屏 gutter）；扣除边框与内边距后按实时字号分成最多三列。显式原生行/单元格承载等宽 `qt-option`，行内不再依赖组件自动折行；排序选项也通过原生外层统一间距。


## 2026-11-07 歌单详情工具布局

歌单/专辑/榜单详情的宽屏左栏封面居中且最大 220px，下方保留标题、最多三行简介、歌曲计数；主操作复用 `qt-button`，播放与小型收藏按钮同行、加入队列用 ghost。窄左栏遇大字时主操作纵排。搜索框与“排序 / 批量”入口放入右侧原生 sticky-header（主题实色底，避免歌曲透出）；排序直接打开现有 `qt-sort-panel`，批量仍复用左栏 `qt-batch-bar`。有效列表列宽不足时工具栏分两行，手机继续使用标题栏搜索和原吸顶操作条。没有新增组件族。

### 每日新歌与每日推荐（2026-11-07）

两页与歌单详情共用 `detailLayoutMetrics`：有效内宽足够才分栏，封面居中、最大 220px；宽度不足保持宽屏字号的单列。宽屏左栏播放动作复用 `qt-button`，每日新歌保留“加入队列”，每日推荐保留“换一批”和有文字的“推荐设置”。搜索框、“排序 / 批量”统一进入歌曲列表的原生 sticky-header；排序直接打开 `qt-sort-panel`，批量管理仍复用 `qt-batch-bar`。手机保留标题栏搜索与吸顶操作条，推荐理由、口味与生成方式不变。


### 播放设置排版（2026-11-27）

四个功能分组使用统一的节标题、圆角容器和分隔线，不再给每行添加彩色装饰图标。标题与当前值或共享开关位于同一行，说明在下方占满正文宽度，开关不会被长说明挤压；较长的当前值和大字号可自然换行。普通宽屏标题行最小 24px、上下各 16px 内边距，TV 仍使用共享 76px 行高下限。说明行高 1.5，字体和颜色分别沿用 `qtFontDual` 与实时主题。

手机依次显示“播放习惯、界面与歌词、声音与输出、缓存管理”；双列左侧为前两组，右侧为后两组，依赖 `useQtTwoColumn` 的有效内容宽度判断。单列和双列共用同一套节点与事件绑定，分组内部不重复扣除左右留白。倍速、睡眠和缓存说明随对应行展示，蓝牙兼容性与输出生效时机说明位于相关分组之后。升降调、睡眠、自定义缓存和选项弹层仍挂在滚动容器之外。

本次按用户要求未运行构建、测试或设备验证，实际原生绘制效果待用户验收。

### 播放风格（2026-11-07）

`qt-playing-style-sheet` 是复用 QtSheet/QtOption/QtButton 的业务适配器，不另造选择控件。`stores/playing-style` 只保存呈现偏好；经典唱片、歌词律动、专辑画廊、纯净歌词在横竖屏共享。`qt-focus-lyrics` 输入 lines/activeIndex/position（已减歌词偏移）、ink/muted/heightPx/loading，以及可选 `sizeScale`（歌词字号倍率，与全局字号缩放相乘、缺省 1）和 `active`（页面前台状态，缺省开启），仅输出长按 copy；普通点击不跳转播放进度。纯净模式采用画廊式左对齐完整歌词列表，正文放大至 60rpx / 32px，前后句与当前句字号一致，以颜色区分；每条歌词最小高度为可用歌词区的三分之一，长句、译文与罗马音自然换行撑高，不缩字、不横滚、不截断。这里的“三行”是三条歌词的展示尺度，长句可以占多行；全曲始终可上下浏览。逐字片段使用行内文本，保留原始时间和空格，切换当前句不改变排版。根据组件内实测行高居中，超出视口的长句从顶部展示；首尾留白随实测高度计算。浏览和惯性滚动停止 4 秒后恢复跟随，切歌、窗口或字号改变、隐藏及卸载清除旧测量与跟随任务，歌词手势不触发页面退出或切歌。律动模式保持原呈现。经典滚动歌词继续使用原有逐字、滚动测量与手动浏览逻辑，手动滚动后点击目标行才定位播放。本次仅人工核对源码并更新已有回归用例，未运行测试、构建或设备验收。

竖屏唱机与专辑画廊共用 `portraitPlayerMetrics`：先保证状态栏、安全区、两行标题、歌手/来源信息与底部触控区，再按宽度限制主视觉。长屏额外高度分散到主视觉上方和歌曲信息上下；短屏和大字号优先压缩主视觉，不压缩控件，文字不足时使用滚动区域。`check:player-presentation` 覆盖短屏、长屏及平板竖屏五档字号的几何预算与歌词点击行为。

### 播放风格预览卡片

按 qt-pc 参考图使用两列缩略预览：经典是唱片与三条歌词线，律动是错落的“随心而动”，画廊是方形封面与歌词，纯净是三行居中歌词。颜色依次为 #e8e5ee / #542638 / #3b414d / #1d2b43，正文仍用主题墨色与系统无衬线。下方背景改一排色块并显示所选名称，减少文字按钮。大字体改单列，内容高度随实际行数预算，超出可滚动。

QtOption 新增 `preview` 布尔与 `preview` 插槽，用于竖向图文卡；新增 `kind="swatch"`，默认插槽提供色块或图片；`indicator` 默认 false，仅本次预览选择显式开启勾，选中仍由 qtSelectionColor 控制，已有菜单/标签外观不变。播放风格面板增加可选 `cover` 用于封面背景缩略图，不调用播放器。预览全部使用原生 view/text/image，无 CSS 渐变、独立动画或新图片依赖。

### 内容卡片与唱机图层（2026-11-08）

普通卡片、歌曲列表及其工具条统一取 `skin.surface`（内置浅色为白色），次级控件和输入框分别用 `surfaceMuted`、`surfaceInset`；选中/播放状态保留语义色，深色与自定义皮肤跟随令牌。页面内复用同一内容列，列间距仅在分栏时启用，避免竖屏卡片左右边缘不齐。每日推荐歌曲行对齐 `qt-song-row-lite` 的封面、留白和分隔线，保留推荐理由与序号。

`qt-local-row` 可传入 `cover` 字符串显示已有封面。缺图或加载失败时显示唱片图标，勾选时原位显示 `qt-checkbox`。宿主无需在渲染行时读取音频文件。

`composables/turntable-presentation.ts` 的 `turntableStyles(metrics, unit)` 为竖屏唱机输出底座/唱臂画布、唱片与旋转容器、中心封面的明确 px 尺寸和位置，避免原生绝对定位子图层依赖百分比高度。播放页沿用原有材质和旋转逻辑，底盘圆形占位保障图片加载期间的轮廓；几何检查覆盖窄屏、长屏、平板及不同字号，不代替原生绘制验收。

### 头像与首帧布局（2026-11-08）

`useQtAvatar()` 为“我的”、个人信息和头像预览提供 `avatarSource`、`refreshAvatar()`、`onAvatarError()`。展示同步优先读取账号所属的持久化图片，后台更新通过同一事件通知，卸载自动取消监听。网络和文件缓存归 `services/avatar-cache.ts` 管理，资料保存仍用远程 URL；登录/换号/登出、旧请求回执与上传后的本机回显均遵守会话身份，不能把本机路径提交到服务器。

`qtContentWidthRaw()` / `qtContentWidth()` 在紧凑布局返回窗口全宽，与 page-frame 一致；仅宽屏扣 rail/gutter 并应用分栏上限。排行榜测量前后使用同一宽度预算，不先以窄48px的卡片渲染。`useQtSelectionReveal` 可传第四参 `shouldReveal(index)`，有明确尺寸的横向组可跳过已完整可见项；排行榜跟踪真实 scrollLeft，只揭示越界选中项，保留异步列表、字体和窗口变化后的可达性，滚动不使用动画。默认三参行为不变。
