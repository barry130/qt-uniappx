# Qt UI 设计文档

## 首页滚动与播放队列（2026-12-14）

- 顶栏位于首页纵向 `scroll-view` 上方，外层滚动由原生视图处理。`qt-local-mixes` 保留所有卡片占位，首次只挂载紧凑布局前 5 张、宽屏前 7 张的封面网格。横向 `scroll` 和 `scrollend` 按可见区域向前扩展已加载范围。
- 网易云 `p数字.music.126.net` 的无查询参数图片按场景请求缩略图，首页歌单和快捷入口用 300px，合辑小格用 180px，列表封面用 160px。已有查询参数的地址保持原样。手机纵向拖动经过卡片时关闭整卡按压透明度变化，播放按钮单独反馈。迷你播放器只在整数百分比变化时刷新进度样式。
- `qt-playback-queue` 标题旁显示总首数。序号保持单行，按队列总数最多两位、三位、四位及以上分档，紧凑布局为 56 / 72 / 88rpx，宽屏为 32 / 42 / 52px，字号放大时同步扩宽。当前项高亮与搜索命中分别表示播放状态和浏览位置。
- `useQueueTools` 在原队列中定位，跳转到匹配项只滚动列表。移除后记录剩余队列与原下标，6 秒内仅在队列身份和顺序仍匹配时恢复。历史记录另由历史页管理撤销。
- 确认框、操作表与顶栏菜单用内容估算值确定首帧高度，再根据实测内容修正。标题、按钮和安全区计入总高度，正文超出预算时才启用内部滚动。

## 顶栏更多菜单

`QtHeaderMenu` 默认对齐顶栏右侧，使用透明遮罩，点击空白或再次点击三点收起。菜单按操作数估算首帧高度，实测内容超出可用高度的 60% 才滚动。`QtOption` 的 `kind="menu" size="sm"` 提供手机 88rpx、宽屏 48px、TV 56px 的最小行高。图标和文字左对齐，开关状态靠右。歌曲行操作、排序面板和底部操作表沿用各自原有布局。

## 2026-12-13 首页入口、列表与底部操作

`qt-action-sheet` 支持可选的 `subtitle`，沿用 `qt-sheet` 的标题区测量和长文本展开。每日推荐通过它展示所选歌曲的理由，缺少理由时不占高度，也不增加菜单项。

`QtHomeDiscovery.shortcutIds?: string[]` 只控制手机和宽屏入口的次序与可见性。`useHomeShortcuts` 在 `qt-home-shortcuts` 中分别保存完整顺序 `order` 和启用项 `visible`。读取旧版数组时保留原顺序和显示状态，去重并剔除失效 ID，保留主动隐藏全部的选择。`QtReorderList` 拖动期间暂停弹窗滚动，松手提交新顺序，取消不写入。音源暂不支持的入口保留原位置。TV 和未传属性的调用方保留原有十卡布局。最近播放卡只导航到历史页。

`qt-song-row` 在 `inHistory` 模式发出无参数 `removeHistory`，宿主绑定行对应的歌曲。历史页按最近一次有效播放时间、平台及关键词取交集，没有有效时间的旧记录单独列出。删除后只在历史未被其他操作改写时允许撤销。队列工具共享检索、定位与移除撤销，不因定位而切歌。

手机面板打开时，`qt-page-frame` 保留内容预留高度并隐藏底座，`qt-tab-bar` 暂停渲染，`qt-mini-player` 用 `v-show` 保持原控件，回顶按钮同步隐藏。`qt-playback-queue` 在挂载和卸载时增减 `qtSheetOverlayCount`，二级菜单另计。队列仍由当前框架或工作区负责关闭。

固定栏的 `queue` 事件与宽屏 `qt-player-bar` 共用页面级队列宿主。歌曲标题预算扣除队列按钮宽度，不改变直播控制。`qt-song-list-actions.playLabel` 与 `secondaryLabel` 共用宿主筛选集的数量，组件不推断入队范围。

## 2026-12-06 静奢色彩基调、外观与皮肤工坊及编辑部发现卡

默认浅色主题 `Linen` 采用暖纸白画布（`#f4f1ea`）+ 暖象牙白卡片（`#fcfbf8`）+ 暖墨黑文字（`#181715`）+ 哑光暗红强调（`#c43b41`），深色对应黑胶暗房（`#0e0f12` / `rgba(23,25,31,0.94)` / `#f3f1ec` / `#d64e54`）。`stores/theme.ts` 扩展至 11 套浅深双色预设皮肤（在原 7 套基础上新增静奢墨韵 `obsidian`、黑胶香槟 `brass`、青瓷宣纸 `celadon`、雾蓝石板 `slate`），并引入亮度对比计算 `contrastOnAccent()`，确保金、白等浅色主强调色自动匹配深墨文字。

`ThemeStore` 新增四项向后兼容的持久化外观选项：`cardStyle`（`flat` 无框色面 / `outlined` 极细微框）、`accentStyle`（`skin` / `mono` / `crimson` / `brass`）、`coverRadius`（`sharp` 唱片锐角 / `soft` 柔和圆角）和 `wallpaperOpacity`（`light` / `medium` / `strong`）。组件侧以属性直读方式接入，兼容精简测试替身；默认采用无框色面分层，并在开启 `outlined` 时给普通平面卡片补上 1px `skin.border` 微框。

外观与皮肤页（`pages/theme/index.uvue`）顶部新增实时预览工坊卡，联动呈现当前皮肤、容器边框、主强调色、封面圆角与壁纸遮罩浓度；皮肤选择条复用 `QtOption kind="card" preview` 渲染三层微缩界面样张。首页发现卡（`qt-home-discovery`）由高饱和色块转为 `skin.surface` 画廊卡片与中性墨色副文，保留全部 10 卡顺序、尺寸边界与 TV 焦点契约。`qt-tab-bar`、`qt-side-nav`、`qt-profile-overview` 的提醒圆点统一接入 `skin.danger`，宽屏播放栏滑块补充深浅双套 Vapor 轨道样式，播放页黑胶唱盘细化暗色沟槽与鎏金中轴。

已通过 `npm run check`、`npm run check:home-discovery`、`npm run check:settings-search` 及所有改动相关的 TV 回归；仍需通过 HBuilderX 执行 Android / iOS 实机构建复核 Vapor CSS 渲染。

## 2026-11-29 投屏失败反馈

投屏连接与歌曲播放分开表达。播放页入口随原生状态显示准备中、投屏中、已暂停、已停止或未播放；失败时图标和状态文字使用主题 danger，宽屏播放栏共用该状态。设备不支持某项控制不等于歌曲播放失败。

投屏弹层在正文保留失败原因和处理建议，错误说明的定位优先于设备选中项；设备搜索状态独立展示。格式不兼容按实际 MIME 提示，例如 OGG，并建议在现有「换源」入口尝试 MP3 音质或其他音源。异常包装与媒体地址不直接呈现。复用 QtSheet 的固定标题、固定操作与 60% 限高正文，不新增遮罩或嵌套滚动。

共享服务发出一次错误 toast，并按会话、媒体代次、歌曲和提示内容去重；正常状态清除提示，新失败可再次提醒。只更新反馈，不自动跳歌、断开、降音质或重置队列。已补充既有 DLNA 弹层回归源码；本次仅人工核对与差异检查，未运行自动测试、构建或手机提醒效果验收。

## 2026-11-29 歌曲列表首帧位置

本地音乐 / 最近播放仅修正行高后仍有首屏重叠反馈。本轮将这两处等高歌曲列表改为可见范围渲染，复用播放队列已有的范围计算。`scroll-view` 内的全长容器设置明确高度，可见行是按 `index × stride` 定位的普通 view，不再使用原生回收条目；实际布局前也有各自位置。未给 `list-item` 添加 position，不改其他原生列表，也不将几千首歌曲全量挂载。

`useQtFixedList` 只负责范围、位置和滚动指令，数据配对、歌曲身份、搜索和播放仍由页面管理。pane 高度大于实际正文视口，因此可以在不等待原生测量的前提下覆盖首屏，再附加上下各六行预渲染。所有行高仍由 `qt-song-row-metrics` 同源提供，最近播放额外包含上下留白；空态与尾部避让放在定位容器外，避免参与歌曲索引。

`qt-local-row` 的可选 `cover` 取自播放器已有的本地歌曲封面。封面、唱片占位和批量复选框共用同一列，切换时歌名起点与虚拟列表行高保持不变。竖屏搜索和更多操作交给 `qt-page-frame`，宽屏保留列表右上角入口。

字号 / 列数改变时保持逻辑歌曲索引与行内偏移，过滤缩短时钳制滚动；搜索和本地排序、视图切换明确回顶。滚动事件只更新可见范围，不把每次手势位置回写成滚动命令。相同目标指令使用 nextTick 重发，触摸与卸载取消迟到回写；初次位于顶部不触发滚动。回归源码覆盖首屏位置、长列表有界挂载、尾部、搜索恢复及窗口变化，未运行测试、构建或真机验收。

## 2026-11-29 换源弹层打开与关闭边界

普通弹层外壳不能把关闭动作挂到包含面板的祖先节点。QtSheet 以独立背景节点承接点击关闭，面板与背景是兄弟节点，外层只停止事件传递。关闭按钮和遥控返回沿用同一 dismissible 规则，已隐藏实例不再发送关闭回调。

播放页底部工具、宽屏工具及更多菜单行统一停止点击冒泡。换源入口使用 nextTick 等原操作完成后打开，保存本次播放及音源上下文；重复点击只保留最新待打开请求，隐藏或卸载页面时作废，避免旧点击、旧页面回调影响新面板。选中音源、音质及后续歌曲候选的业务流程保持原有校验。本轮仅人工检查并补充回归源码，未运行测试、构建或真机验收。

## 2026-11-29 弹窗标题与播放队列

弹窗采用固定标题、滚动正文、固定操作的纵向结构。普通 QtSheet 在正文高度预算中扣除标题、底部操作和安全区，标题及关闭入口不随列表滚动；可用窗口高度低于 500px 时标题和副标题最多一行，其他窗口最多两行，溢出的完整文本仍可在正文阅读。普通选择歌单、投屏、重复版本、助手历史和播放页菜单不得在默认正文内再嵌套 scroll-view。

QtSheet 的 `body` 作用域插槽提供剩余高度 `height`，供已有多列滚动或虚拟列表使用；调用方必须限制自管视口在该预算内。换源弹窗保留来源与音质两列各自滚动，列标题固定，不再使用外层公共滚动。默认插槽仍由 QtPopupScroll 管理正文，`#footer` 固定。

播放页队列与底栏抽屉只保留一个明确高度的虚拟 scroll-view，标题和安全区为其兄弟节点。列表设置 `flex-grow:0;flex-shrink:0;flex-basis:auto`，避免 `flex:0` 把显式高度当作零基准分配，造成只有标题、歌曲空白。行内菜单为无框三点图标，不加“更多”文字或二次卡片外壳。

队列点歌和自动 / 外部切歌仅更新当前项标识，不发布歌曲定位指令；浏览位置保持不变。每次新打开才定位当前歌曲，底栏主动“定位”仍可单次跳转。初次定位记录打开时的歌曲出现项，后续点歌或触摸作废迟到回执；重排、删除与尺寸变化继续保留歌曲及行内偏移锚点。已同步现有回归源码，未运行测试、构建或设备验收。

## 2026-11-29 统一图标与页面底色

图标沿用同一套圆端线性 SVG、默认描边 2。普通入口和辅助图标默认使用 QtIcon 提供的 `skin.iconMuted`，随深浅色及自定义皮肤变化，不按功能分类随意指定绿、蓝、紫，也不写死浅色页面专用灰。选中、当前路由、播放、收藏、危险操作和媒体覆盖层属于语义或对比场景，继续使用对应主题 / 媒体颜色。

原生页面容器必须声明 `backgroundColorContent: "@pageBg"`；只有 `backgroundColor` 无法覆盖容器默认白底，它只控制下拉刷新区域。默认深浅底与 Linen 主题对应，主题在业务恢复前应用。页面内容不再继承 `.page` 的固定浅色背景，QtPageFrame 直接提供当前主题底色。

沉浸式播放页向 QtPageFrame 传入 `backgroundColor`，框架、页面根节点首帧同色；框架在有显式背景时不再绘制全局壁纸，播放页自己承载图片及遮罩。封面氛围缓存同步用于首帧，异步取色尚未完成或失败时维持中性深底，避免用浅色主题作为深色播放界面的过渡色。未调用 Vapor 尚不支持的动态 backgroundColorContent API，也未改变原导航动画策略。本轮仅人工检查，设备转场效果仍待用户验收。

## 2026-11-29 固定弹窗操作区

弹窗的取消、确定、保存、登录、安装等终结操作必须放在固定底部。普通业务表单使用 QtSheet 的 `#footer`，不把操作行留在默认插槽；特殊公告、更新、免责声明、确认、头像预览和平台插件引导的操作区必须是 QtPopupScroll 的兄弟节点。固定区 `flex-shrink:0`，上方正文 `min-height:0` 并允许收缩，整个面板含底部操作与安全区不超过可用窗口的 60%。

按钮优先同行，按文字所需宽度排列；不足时再换行，大字号不裁切完整标签。短横窗更新提示按按钮实际字号、边框和内边距分配行宽，固定区不再强制把“以后再说”另起一行。公告的“今天不显示”随正文滚动；确认和跳转始终在底部。表单内发送验证码、选择值、列表行播放 / 删除等上下文动作保留在相关内容旁。

当前原生 CSS 编译器不支持 `gap`；样式块及内联样式不使用 `gap` / `row-gap` / `column-gap`。可换行行容器给每个子项半间距 margin，容器对应减去半间距 padding；已有固定外壳的更新提示用等量负 margin 补偿。这样不额外占用可排列宽度，换行后的纵向间距也保留。TV 若已按按钮内容计算宽度和行高，则直接使用相邻项的 margin-left / margin-top，清除通用半间距，避免双重计入；按钮仍在滚动区之外。兼容修正只做源码人工核对与差异检查，未运行测试、构建或设备验收。

已覆盖登录与同步歌单、收藏编辑、AI 配置、缓存上限、链接安装、平台插件安装、播放风格、歌词调节、升降调、睡眠定时、播客书签、歌单更新和本地合辑等调用。普通表单去掉嵌套的定高 scroll-view，选中定位与 TV 文档 ID 交给共享滚动区；弹层业务服务、不可关闭状态和事件顺序保持原契约。已有回归源码同步检查正文与固定操作的归属；本次仅人工核对与差异检查，未运行测试、构建或设备验收。

## 2026-11-29 普通下拉字段

下拉入口统一采用 `QtOption kind="field" size="sm"`：主题 surface 背景、border 细描边、内置下箭头，手机圆角 16rpx、宽屏 8px，字号 23rpx / 14px；桌面宽屏为 12px。尺寸下限为手机 88rpx、宽屏触控 44px、桌面 32px、TV 56px；字号缩放和长文本由组件自然增高，宿主不以固定高度裁切字段。首页和推荐来源的窄入口可显式省略长值，完整标签保留在选择表中。

2026-12-13 qt-pc 选择框对齐：桌面宽屏（1280px 起）的 sm 字段使用 32px 最小高度、12px 字号、10px 左留白、12px 箭头内缩和 8px 圆角，保留主题表面、细描边与 14px 下箭头。手机和宽屏触控仍保持 88rpx / 44px 点击高度，TV 保持 56px；字段所打开的 sheet/menu 与业务选择逻辑不变。

覆盖音源平台管理的 WIFI / 移动网络播放与下载音质、播放和下载设置、设置总览中的直接选择项、首页音源、AI 协议和引擎、推荐来源与 FM 模式 / 场景、广播筛选、歌单导入。字段皮肤只由 QtOption 提供；宽度由内容和页面布局决定，不统一固定宽度，也不要求填满一行。

`QtOption.fitContent` 默认为 false，仅对 field 生效；为 true 时取消字段文字体的伸展，字段按内容收紧并允许在剩余空间内收缩。音质、倍速、下载数量、设置总览及来源等短选项使用此模式；长歌单名、带说明的选择字段可继续使用布局宽度。标题和字段能放下一行就保持同行，只有空间不足才自然换行，说明保留在下方；不因 compact 布局而强制堆叠。`QtOption.compact` 默认关闭，与 `fitContent` 分离，仅设置总览中适合紧凑呈现的直接选择行显式启用；首页音源入口仅按内容收宽，保留常规触控尺寸。首页与推荐来源使用最大宽度约束，短值不会被拉到该上限。

选择行的遥控焦点移至实际字段，保留稳定身份；仍可点击标题打开的父行使用 `qt-tv-skip` 避免重复焦点，字段自行阻止事件冒泡。导航入口、更多动作和播放页的媒体信息入口保留各自语义。原有弹层的前台归属、固定取消、60% 限高、短列表禁滚动和选中定位不变。此次只做源码人工核对和差异检查，未运行测试、构建或设备验收。

## 2026-11-28 推荐来源与歌曲操作条

日推 / FM 的来源字段以 `QtOption size="sm"` 使用 23rpx / 14px，与同行管理动作处于同一字号层级。字段高度仍满足触控要求，不通过压缩点击区域实现视觉缩小。

`qt-song-list-actions` 从歌单详情提取常规列表操作，统一歌单详情、每日新歌和每日推荐的数量位置、动作顺序、字号、间距与胶囊尺寸。组件只发出 secondary / play / select，页面保留加入队列或换一批、播放与批量业务；进入选择后继续挂载 QtBatchBar。数量与按钮允许随字号换行，TV 保留 56px 动作下限。手机日推的 adb 截图已确认新字号与布局，未运行自动测试或另行构建，未做宽屏 / TV 设备验收。

## 2026-11-28 底部操作、首帧高度与按需滚动

普通 QtSheet 将标题、footer 插槽与底部安全区置于 QtPopupScroll 外，固定区不参与正文滚动。面板按纵向排列，固定区不收缩，中间正文视口允许收缩到剩余高度，整个面板不超过可用窗口的 60%。QtActionSheet 的取消行保持固定触控高度，安全区由原同色垫条承接，选中定位、关闭事件与播放栏隐藏计数保持原契约。相关回归源码覆盖手机、横屏矮窗口、宽屏和 TV，未执行测试、构建或设备验收。

QtActionSheet 的选项直接放入 QtSheet 的共享滚动区，取消原来的嵌套 scroll-view。首帧使用真实菜单行尺寸和文本估算，QtSheet 扣除固定标题、取消行、安全区预算；短推荐来源菜单不会先占满上限再明显收缩。内容未溢出时禁用滚动、滚动条与选中项滚动定位；长列表只滚动选项，标题和取消始终固定。原生测量会校正实际换行，同时测量受 footer 收缩后的视口；内容、字号或窗口变化使旧测量失效，卸载后不接收回执。

共享 API：QtSheet 可接收 `estimatedBodyHeight`、`footerHeight`、`contentKey`、`scrollIntoView`、`scrollId`，通过 `resize` 告知内容实测高度。QtPopupScroll 的 `initialHeight` 表示完整滚动内容的首帧估算，`maxHeight` 表示滚动区自身预算；两者均为 px，省略时继续使用原生测量。回归源码覆盖短列表等待测量时高度不变、长短列表切换、零尺寸重试、迟到回执、字体变大和固定底部操作，尚未运行或做设备验收。

## 2026-11-28 推荐来源菜单的承载与清理

全局 action-sheet 宿主在前台 frame 中创建显式 pane 宽高的 absolute overlay，并通过内部 `qt-sheet-in-overlay` 上下文让 QtSheet 保持在该层内。隐藏宿主不挂载菜单，菜单关闭或卸载释放原有播放栏隐藏计数；不修改音乐播放、队列或播放球/底栏偏好。面板高度上限仍为 60%，滚动和选中定位仍由共享组件处理。

可见请求归属以 requestId 记录。离开前台、onHide 和卸载只取消本宿主展示过且仍有效的请求，不能清掉其他功能的新菜单；每日推荐 / FM 来源控件在 onHide 作废异步打开与选择，onShow 允许新的用户点击。每日推荐显式声明 frame 的 current 路由，避免依靠页面栈读取时机辨认自身。此次仅更新源码与回归用例、人工核对，未执行自动测试或原生设备验收。

## 2026-11-28 开关状态对比

共享 QtSwitch 的开启轨道使用 `qtSelectionColor`，关闭轨道使用不透明中性灰：浅色 `#b8bec8`、深色 `#535a67`。滑块使用白色和轻阴影，颜色与位置共同表达状态，不再依靠小状态点；保持手机、宽屏和 TV 尺寸、禁用状态及更新事件。本次仅人工核对源码，未运行测试、构建或设备验收。

## 2026-11-28 弹窗统一限高

应用内弹窗总高度上限为当前可用窗口的 60%，无论手机、宽屏或 TV 均适用；大字号不放宽上限。标题、正文、操作区、边框和底部安全区都在此预算之内，内容短时收缩，超出时在弹窗内部滚动。此规则替代历史章节中 70%、86%、整屏抽屉或固定正文高度的约定。

通用 QtSheet 的遮罩位置、关闭权限、前台宿主及 TV 焦点契约保持不变，内部使用 QtPopupScroll。该组件只提供有明确 px 高度的按需滚动与内容实测，不复制弹窗业务；已知内容可提供首帧估算，短内容贴合且不能拖动，窗口、字体和内容变化重新测量，卸载后丢弃迟到回执。特殊公告、强制更新、免责声明、确认框和平台插件引导继续使用独立外壳，标题固定在顶部，确认、取消等操作固定在底部；仅中间正文滚动并在整体高度预算内收缩。

播放队列、统计详情及合辑保持原抽屉位置与独立列表滚动，列表预算先扣除固定头部、底部操作和安全区；不外套第二层滚动容器。头像预览、分类浮层、本地菜单也计入 60% 约束。图片不撑大面板，已有选择定位、队列虚拟化与关闭逻辑继续沿用。仅更新源码、文档与已有回归用例，未运行测试、原生构建或设备验收。

## 2026-11-28 全站内容版式

以封面和音乐内容为视觉重心。手机首页小节移除外层卡片，正文沿用 24rpx 页边距，小节间隔 40rpx；本地合辑、推荐歌单的横滑区域共用扣除页边距后的真实宽度。卡名 28rpx、500 字重、最多两行，架高按字体倍率计算，避免大字号时裁掉副标题。宽屏继续使用共享内容宽度和原有横滑架。

设置总览从零散单项卡片改为五组，分组标题弱化，入口名称与摘要上下排列；最小行高手机 112rpx、宽屏 72px、TV 76px，内容变长可增高。权限与平台过滤针对组内条目实施，搜索仍只索引可见入口。宽屏中栏保持紧凑导航；双列分组外边距清零，字号变化参与列高估算。

我的页面和设置页面共用克制的卡片外观：只用 surface 与页面底色分层、不画描边（2026-12-01），宽屏 12px 圆角；我的页用户头部不套卡片，头像为圆形；导航图标默认中性色，活动路径使用主题主色。共用 QtCard 使用 32rpx / 20px 内边距和半粗标题。QtEmpty 的图标使用弱化底色，动作复用 QtButton，长描述允许完整展示。完整播放页、广播封面和字幕卡片减少不一致的圆角与粗字。歌曲行行高、播放球/底栏模式、滚动安全区、TV 焦点和主题选择保持原契约。

此轮未运行自动测试、构建或设备验收；相关尺寸与设置布局断言只做源码同步。

## 2026-11-28 通用控件统一

按钮与单选共用 `qt-control-styles` 的中性底槽和独立表面，参考 qt-pc「主题」分段器。QtSegmented 内部使用 QtOption segment，不再自行绘制标签和选中背景；保留测量、横滑、焦点身份及无效索引不选中规则。设置选中采用固定红色，动作文字采用皮肤主色，危险动作保留 danger；QtSwitch 开启时铺满选中红色，关闭时使用不透明中性灰色轨道，配合白色滑块位置区分状态。灰色随深浅模式调整，不让浅色或壁纸背景吞掉轨道；手机、宽屏与 TV 沿用各自尺寸和禁用状态。

QtButton 是普通动作的唯一实现，primary 为实心主色 + onAccent 文字（每屏 / 每个弹层只放一个主操作），secondary 使用中性底槽，outline 为透明底 + 皮肤描边，ghost 为透明底次级文字，danger 使用危险色。确认框、批量条、账号退出、搜索、播客订阅、分享及头像预览只在外层调整布局，不复制按钮皮肤。`wrap` 在各屏幕模式下生效，字体放大后按内容保留高度下限；TV 的尺寸与焦点身份延续原契约。相关回归源码同步，未执行测试、构建或设备验收。

采用轻边框、克制圆角和中性次级操作。`qt-option` 新增 `field`（下拉入口）与 `menu`（操作表选项），复用既有文字、选中、禁用和 TV 行为，不新增选择组件族。字段内置下箭头，调用方不再重复传 trailing 箭头；辅助说明放在字段下方。菜单取消区与内容同色，以细线分隔；长文字和大字号按内容增高，选中定位与原生高度实测保留。

按钮、字段与菜单的宽屏圆角分别为 8 / 10 / 8px，手机为 16 / 20 / 16rpx。分段器宽屏外框 12px、选项 8px；选中值仍采用 `qtSelectionColor`，主要操作文字沿用主题主色。所有尺寸继续通过共享布局区分手机、宽屏与 TV。

FM 播放页标签使用本页已有操作表：点开后选择推荐设置或退出 FM，取消不操作队列；隐藏和卸载清空菜单处理函数。全局菜单通过 frame 的前台归属判定隔离保留页与被覆盖的工作区宿主。此次只修改源码并人工检查，未执行测试、构建或设备验收。

歌单导入沿用这套字段、菜单和按钮：链接输入与解析按钮同高；平台和目标选择统一下箭头及内置文字留白；目标列表使用浅选中色与轻边框，保留专用内联滚动面板。输入框手机 88rpx / 宽屏 44px，圆角 20rpx / 10px；TV 输入沿用字体计算的 56px 下限，选择字段不设固定高度。解析按钮使用 secondary，导入/收藏保留 primary，确认区域与辅助说明之间增加一档间距。未新增组件族或公共 API，原生输入常挂载和业务处理中禁止离开规则不变。

## 2026-11-27 首页发现卡片

对齐 qt-pc 的方形封面与深色页脚：每日推荐采用 `#628780 / #324f49`，FM 采用 `#856676 / #563d4d`，广播采用 `#587c91 / #2e4b60`，新歌采用 `#ad7d61 / #704d3b`，歌单采用 `#8b9169 / #4e573c`。字体沿用全局字号，标题半粗，说明左对齐且各占一行；整体背景沿用主题。缺图以同心圆和业务图标占位，文字叠加单独实色半透明遮罩，避免引入未支持的渐变 CSS。

布局为「封面标题 / 封面与媒体操作 / 两行说明」横向排列，取消原大精选卡和多行胶囊入口。`qt-home-discovery` 是导航与媒体控制的业务适配器，复用 QtIcon / QtLoading，入口和圆形控制动作隔离；FM 仅在持有队列时展示歌曲，继续播放不重新生成推荐，准备时可以取消。广播沿用全局会话，连接时仍能停止，错误时重连。首页挂载不自动播放。

首位固定为“我的收藏”，从已加载的全部本地和在线收藏歌单中随机选一张真实封面，排除应用默认占位图；缺图或图片失败时沿用紫灰配色和爱心图标。封面保持稳定，所选封面移出收藏后重新选择，播放和浏览音源变化不触发重新随机。点击进入现有收藏歌单页；空收藏、未加载、切换音源或缺少在线能力时均保留入口。其后沿用每日推荐、FM、广播与其他发现卡片的顺序。

滚动区域使用实际内容列宽与显式高度，手机按约 2.5 张可见卡片排布，尺寸接近下方歌单封面；普通宽屏卡宽最多 180px，TV 沿用 208px 卡宽与 56px 操作区下限。标题和页脚缩小一级、收紧留白，播放按钮视觉直径缩小但触控范围仍至少 44px；状态合并进副说明，不在封面重复占位。普通入口和空闲广播使用无圆底的右下斜箭头，宽屏两侧翻页按钮继续使用左右箭头；导航标记不另占 TV 焦点，媒体操作继续独立。字体变大时卡片页脚、标题行和横向架高度同步增长。原下方数据区块与来源门控保持。

此次收藏封面与导航图标同步仅人工核对源码并补充回归用例，未运行测试、构建或设备验收。

## 2026-11-29 最近播放与设置搜索入口

最近播放、设置的手机搜索入口统一放到 QtPageFrame 标题栏右上角，点击后原地显示输入框，与歌单详情相同，正文不常驻另一行搜索。关闭时隐藏键盘、清空关键词并恢复列表。宽屏保持不画整页标题栏的约定：最近播放入口在概览操作行右侧，设置入口在总览或中栏右上角；展开复用 QtListFilter，操作行能同行就不拆行。最近播放的管理、全选、移除在搜索中仍可使用，全选只作用于可见记录，关键词变化时清除旧选择并回顶。

QtListFilter 的 `autofocus` 只在触控模式生效，`closable` 将尾部清除文字替换为关闭图标并发出 `close`，清词由宿主负责；未传新属性的既有调用保持原行为。设置总览支持成对受控的 `searchQuery` / `searchOpen` 及对应更新事件，框架在设置总览的宽屏中栏透传宿主状态，避免横竖屏切换丢词或重复渲染搜索；设置子页中栏仍可使用内部状态。

设置搜索时列表改为单列 QtOption 结果，名称在前、所属路径在后，不复制设置开关。无匹配时提供关键词示例，关闭或退格删空恢复原分组和双列布局。搜索、清除和关闭保留原生滚动容器，仅更新内容与 scroll-top，避免重建容器。

搜索索引覆盖入口及内部功能别名，权限与平台过滤先于检索。点击结果只走既有导航/选择面板，保持宽屏替换路由和手机返回设置的行为；子项结果导航到所属页面，不自动执行对应操作。

本次更新既有回归源码并人工核对差异，未运行测试、构建或设备验收。

## 2026-11-27 广播遵循迷你播放器偏好

广播不再强制替换成底部条。`qt-mini-player` 根据当前会话展示歌曲或电台，共用已有 ball / expandable / bar / docked、位置存档和拖动吸附。广播球保持台标正向；空台标使用 headset 图标。广播长条显示台名、短状态、播放/暂停/重试和停止，没有虚假歌曲进度或上一曲/下一曲。点击主体进入广播播放页，控制键不操作音乐队列。

frame 的底部预留仅由固定模式或 TV 决定，广播会话本身不增加预留；因此播放球模式下页内 Tab 保持原位。手机固定模式复用 mini 条，播放行在 joined Tab 上方，两者按同一几何快照布局。宽屏固定模式与 TV 才挂 `qt-broadcast-bar`，统一使用 frame/workspace 局部坐标、absolute 定位并移除原 docked 参数，跨模式与宽窄切换由原有单一宿主卸载。此轮修改沿用主题与组件，无新增公共 API；相关回归用例已更新，未运行测试、构建或设备验收。

## 听歌识曲独立页（2026-11-27）

识曲从播放页弹层移到 `pages/song-recognition/index`。手机首页在网络广播旁放置听歌识曲，两项同排；宽屏首页补齐广播与识曲入口，宽屏工具使用现有单活动 pane 托管。识曲页沿用主题、字体缩放和 form 内容宽度，中央实色圆形麦克风配低对比圆环，只有识别结果使用表面；授权、采样、处理、匹配、错误、重试与结果搜索集中在圆形主视觉下方。短屏允许整体滚动，按钮用 QtButton，图标用 QtIcon；不新增公共组件 API。进入页面不自动录音，取消/隐藏/卸载清理会话，结果关键词直接送入搜索页。此次未运行构建、自动测试或设备验收。

## 播客播放模式与续播（2026-11-26）

`qt-podcast-transport` 是单集播放业务适配器，复用 QtButton、useQtLayout 与投屏能力，
提供后退 15 秒、播放/暂停、前进 30 秒；普通音乐 transport 的切歌/循环语义不适用于单集。
它在现有完整播放页内替换传输控制，不新增页面、基础控件族或播放器。
工具行固定提供书签、倍速选择、睡眠定时、文稿，顶部可返回订阅；普通音乐的工具偏好不变。
紧凑与宽屏共用组件，TV 沿用 QtButton 的 56px 下限。
进度由 App 生命周期中的 podcast-progress 跟踪，页面只订阅确认保存的变化；
暂停、换集、退后台补存。单集起播位置直接传给原生时间线，关闭订阅页不会丢失续播操作。


## 2026-11-26 FM / 广播独立收听

私人 FM 的当前入口统一进入 `pages/player/index`，旧 `pages/radio/player` 仅重定向，广播继续使用 `pages/broadcast/player`。FM 首页始终显示推荐来源、可用账号模式/场景及应用口味。开始收听成功后进入完整歌曲播放详情；失败时留在首页，取消或离开后的迟到请求不触发跳转。
`qt-listening-player` 供广播页使用，保持现有字体与主题配色，强调色用于主播放键，辅助操作使用 outline/ghost。手机广播用紧凑台标和资料横排，宽屏在 detail 档位内容宽度足够时左右分栏，短窗共用滚动主体，TV 用最小 56px 的公共按钮。FM 的专辑封面和布局沿用完整歌曲播放页及用户选择的播放风格。
普通迷你播放器和 FM 共用完整播放详情；首页 FM 卡片、FM 当前歌曲和待播歌曲同样直接进入详情。广播目录固定页签和筛选，只有电台列表滚动。云听使用实际分类，地区提供「全国」和具体省份；首次默认加载全国，后续保留手动选择的省份。「全国」表示接口的全国电台列表，不代表汇总所有省份；公网不限省份的入口显示「各地热门」，不暗示覆盖全部电台。
广播期间由 `qt-mini-player` 按用户偏好接管播放入口；宽屏固定模式及 TV 使用 `qt-broadcast-bar`。长条仅显示台名、短状态与小图标，移除音量滑块和大块文字按钮；音量在直播页调整。连接时显示 QtLoading，长条仍可停止。手机固定模式对齐导航底座的两侧留白及圆角，TV 触控区域至少 56px；高度与安全区仍复用迷你条预算。目录不另画播放卡，均不操作旧音乐队列。
返回不停止，退出 FM 恢复原列表；显式播放音乐释放广播音路。广播资料独立留存，切目录或失败后仍能收藏、重连。
FM 在完整歌曲播放页中直接切换歌词和播放风格；广播没有虚假歌曲进度，也不套用音乐投屏功能。
广播字幕放在播放页正文中，自然换行，按钮复用 QtButton，明确区分广播连接、准备模型、启动引擎、接收音频、识别人声、暂停和错误。8 秒没有收到播放音频会结束识别并提示重连；持续有音频但 15 秒无文字时说明暂未识别出人声，继续监听。桌面歌词设置与开关继续复用原页面。字幕会话不归页面生命周期所有，返回不会中断。暂停和换台立即清理旧文字，打开桌面歌词可以回放当前字幕；iOS／Harmony 广播尚无 PCM 输入时明确说明不可用。

2026-11-27 视觉整理：顶部两侧导航等宽，标题居中；广播台标采用 aspectFit，不裁切电台名称。当前节目、播放/重连、收藏集中于正文前部，音量和停止为次级控制。只有字幕阅读区使用独立表面，正文与操作不逐块套卡片；桌面歌词入口置于字幕区底部。长异常、堆栈和地址改为简短反馈加「查看详情」，完整错误保留在可滚动正文中，错误或收听对象变化时关闭详情。FM 的进度两端分别显示已播/总时长，下一首紧邻主播放键，收藏、歌词、投屏、不喜欢集中在工具行，待播条目区分序号、歌名与歌手。字号及多行行高走统一缩放，窄屏按钮可换行，封面不挤占主控制。此轮仅调整现有业务组件，无新组件族或公共 API；用户接手设备测试，未运行新构建和自动检查。

## 2026-11-26 收听工具

历史与播客的关键词输入统一用 `qt-list-filter`（modelValue / update:modelValue / placeholder）；搜索是对当前数据的本地过滤，清除恢复全部，改变搜索清空隐藏的多选。播客状态使用 QtSegmented，按最新/最早排序后分页。队列保存的 `qt-queue-save`（visible / update:visible）复用 QtPlaylistPicker 并冻结打开时的队列；切歌不会改变待保存内容，换账号使提交失效。底栏队列需在 picker 打开时释放 TV 焦点并降低自身遮罩层级。

`qt-podcast-bookmarks`（visible / update:visible / audioUrl）是播客业务适配器：QtSheet 提供整页遮罩，QtButton 提供遥控器操作；每集上限 200 条，备注上限 120 字，时间按秒排序，同秒再次添加更新备注。按音频地址分开持久化；存储失败显示错误，不显示虚假成功。定位检查当前曲目与投屏 seek 能力；已切集的旧时间点不会定位到新集。

书签面板在换集时关闭，并锁定打开时的音频地址；不支持定位的投屏仍能记录时间点。
宽屏使用固定 px 间距，输入框 40px、TV 56px，手机保持 rpx。TV Back 先关闭书签面板。
随机模式去重同步原生播放顺序时按队列剩余次数保留条目，保持已洗好的顺序与当前音频。

## 2026-11-15 TV 设计与焦点契约

电视展示是共享布局的显式 `isTv` 状态，设备识别使用 Android TV/Leanback 能力；窗口宽度只决定可用几何。设置提供 auto/tv/touch 三态，离开 TV 恢复原触控字号和尺寸。TV 采用单主内容区，导航与播放栏由统一外壳管理，托管工具仅活动 owner 接收按键。

[QT_TV_TOKENS](<../composables/qt-tv-tokens.ts>) 是共享尺寸来源：字号下限20、倍率1.2、动作56、列表行76、rail136、播放栏104、gutter28、卡片最小宽208、sheet680、二维码280（单位px）。字体 helper 与行高使用同一最终字号。20px是下限，用户大字号继续放大；控件按内容增长或进入可滚区域，不为塞进短窗而缩回触控字号。

[空间导航](<../composables/qt-tv-navigation.ts>) 优先同方向重叠束，再比较距离，不环绕；排除隐藏、禁用和无尺寸候选。同一滚动组到边缘先滚动，实际耗尽后才离开至导航/播放栏。方向重复节流85ms，OK/Menu/Back的重复DOWN不重复业务操作。精确完整ID或唯一custom后缀可恢复焦点；移除项退回几何候选。重复业务记录的出现项必须区分身份；QtSegmented使用挂载实例uid隔离同页的多组下标。

业务页面沿用原事件/服务；增加可见更多入口与遥控可达的±操作，不模拟slider拖动。`qt-tv-skip` 只排除容器自身，子业务节点仍参与；`qt-tv-scroll` 明确标记只读滚动容器，OK/Menu不产生业务提交。QtButton新增可选wrap/fullWidth，以真实标签行高预算TV长动作；歌曲行的可选tvId由列表宿主传出现项身份。

2026-11-26 遥控补充：原生桥只对具备 longpress 事件的焦点项延迟 OK 到松手；达到系统长按阈值时复用 Menu 并抑制短按。普通控件仍在按下时立即执行。按住期间换焦点/scope、其他导航键、退后台和模式变化撤销待处理确认；同焦点刷新不打断。没有 Menu 键的遥控器也能使用更多操作，页面无需新增私有遥控处理。

[useQtTvModal](<../composables/use-qt-tv-modal.ts>) 注册实际panel而非遮罩，关闭调用原业务守卫。层级从普通999、听歌详情1000、队列1400、指南1600、公告1700、升级1800、确认3000到免责声明3200；焦点scope优先级与视觉层级一致。busy/强制/倒计时守卫保持原规则，Back不绕过。输入法与嵌入WebView所有权、TV launcher和AndroidX依赖见 [原生集成](<../../../docs/TV_NATIVE_INTEGRATION.md>)。

验收分三层：完整production模板+公开native事件+真实业务服务回归；真实HBuilderX Vapor/CSS/UTS编译；包含新插件的TV设备遥控、IME/WebView、滚动与实际布局。前两层不代替第三层。原手机/平板回归始终与TV套件并行保留。

## 2026-11-09 折叠屏与性能策略

业务几何以 `paneWidth/paneHeight` 为准，原生 rpx 换算仍使用实际 `windowWidth`。
只有真实分隔/遮挡特征贯穿窗口时才选择单个安全屏区，不凭横竖屏推断铰链。
页面根应用屏区偏移；托管工具页由 workspace 偏移一次，其 frame 不重复偏移。
窗口 fixed 控件用 `qtFixedPaneStyle()` 或显式加 paneLeft/paneTop；普通 absolute sheet
继承页面根坐标。底部安全区仅在屏区触及窗口底边时保留，桌面姿态上屏不重复留白。
实际窗口宽度达到 600px 时，竖向分隔屏区使用 fixed-px 宽屏控件（屏区不足 900px 时
使用 64px 紧凑侧栏），避免 CSS rpx 按整窗放大后挤入半屏；正常窗口断点保持原规则。`portraitPlayerMetrics`、
`playerQueueMetrics`、`playerOffsetMetrics` 的末尾可选参数为实际 `windowWidth`，
未传时兼容旧调用；屏区负责可用尺寸，窗口负责 CSS 比例，滑块坐标加屏区偏移。

低内存或省电状态关闭昂贵背景与歌词柔焦；系统关闭动画和省电状态减少动态效果。
该策略由原生信号驱动，不修改用户保存的皮肤/播放风格。Android 桌面歌词小组件
按下一歌词时间点调度，暂停、缓冲、熄屏、无小组件时停止定时更新；主题同步到
RemoteViews，并提供“我的收藏”入口。iOS/Harmony 暂用无铰链/默认性能回退。

## 2026-11-07 底栏就地队列

底栏队列留在当前页面：宽屏在右下方、底栏上方展示有上限高度的抽屉，短队列按内容收缩；
打开期间切到窄屏使用底部面板。遮罩、关闭按钮与系统返回只关闭面板，封面点击仍进入播放页。
`qt-playback-queue` 是特殊定位的业务抽屉，普通居中 `qt-sheet` 不能覆盖该放置契约；
配色、字号、图标与宽度令牌沿用 qt-ui，当前歌曲使用播放态强调色，独立滚动并限制渲染行数。
实例状态由 frame/workspace 持有，非全局可见广播；切换工具或隐藏宿主立即关闭，避免重复队列和错页弹层。

2026-11-25 搜索与队列续改：底栏队列的手机/平板行通过显式“更多”提供下一首、上移、下移、移除，
TV 保留直接移动键。播放页队列也显示“更多”，两种入口均复用既有操作表。
清空入口先显示“仅保留当前歌曲 / 清空并停止播放”；没有可清理的其他歌曲时只显示停止项。
`PlayerStore.keepCurrentOnly()` 保留当前对象、进度、播放/暂停态，释放 FM 补歌会话，清除待播锁并持久化。
`playbackQueueManagement` 捕获当前歌曲、队列顺序/对象/平台身份和播放代次；菜单过期、页面关闭或重复回执不能清掉新队列。
底栏队列触摸浏览期间切歌不主动拉回，标题栏定位恢复跟随；窗口/字号变化仍执行原有重新定位。
全局操作表打开期间底栏队列暂降到 998 层并让出 TV 模态焦点，操作表关闭后恢复 1400；返回先关操作表，再关队列。
宽窄真实模板、原生音频调用边界和 FM 保留行为由 `check-tv-queue` / `check-tv-surfaces` 覆盖，设备绘制另验。

## 2026-11-07 短标签字体与盒模型

2026-11-10 来源与音质面板补充：`QtOption` 可选 `rowMinHeightPx` 保证原生行的触控高度下限；使用时根节点不叠加上下 padding，正文容器内保留各 8px，避免 44px 最小行高再加 22rpx×2 后变成约 65px。此 API 仅由当前播放来源面板启用，普通选项保持原密度。分组容器为上下 4px、标题间距为 8px/2px，视口预算跟随真实字体与行高；长包名、说明或大字号自然撑高，短横窗仍独立滚动并露出当前选择。

2026-11-13 播放页歌曲信息块（按 11-29 修正同步）：`qt-playing-track` 普通态的来源标签去掉胶囊底色与描边，改为与歌手同色系的普通文字 + 下箭头，与 `compact` 态标题的来源行观感一致。歌手行保留 `flex:1`，来源位于行尾；内部跑马灯按文字自然宽度收拢，歌手箭头紧跟文字。`playing-track-metrics` 使用真实 artist 文本估算来源是否需要另起一行，歌手视口上限则使用实际可分配的行宽，扣除来源、间隔和歌手箭头，不再以字符估算值截小。`portraitPlayerMetrics` 与播放页 wide 预算同步透传 artist 文本，保证预算与渲染同源。来源保留 ≥44px 的点击宽度，歌手与来源行最小高度 36px、行间距 2px。`check-playback-source` 保留来源贴右、完整可用宽度与换行预算的回归源码。

2026-11-14 取消尾部留白更正：11-13 的同色垫条只处理面板内部颜色，没有消除播放栏预留导致的面板外大块空白。普通手机页 `qt-sheet` 改以 `position:fixed` + `qtFixedPaneStyle()` 绑定完整 pane，不再跟随被 dock padding 缩短的页面内容底边；`qt-page-frame` 的列表预算保持原样，避免打开/关闭弹层时改变列表视口和滚动锚点。框架提供 setup 固定的 `qt-sheet-in-workspace` 实例上下文，宽屏及托管实例仍保持 absolute，避免跨断点/深页覆盖后 fixed 套 fixed 逃逸。手机取消脚部仅取 `safeBottomPx`（0 时无垫条），宽屏 12px 不变；`availableHeight` 共用 `cancelInsetPx`，不再额外扣8rpx装饰值。实际源码回归覆盖普通compact、pane resize、wide和托管跨断点；设备绘制另行核验。

2026-11-13 弹窗展示修正（阶段记录，尾部留白结论以11-14更正为准；用户反馈「取消键下面还有一行空行，其他弹窗也扫一遍」）：① `qt-action-sheet` 取消键改为贴弹层底边——`qt-sheet` 新增 `footerFlush` 属性（true 时面板 `padding-bottom` 归零），取消键下方用同色 `as-cancel-inset` 垫条补齐底部安全区（高度与面板原让位同源：窄屏 `max(8rpx 等价, safeBottomPx)`、宽屏 12px），灰色从取消键一直铺到弹层底边，取消键下不再出现整行白色空行；垫条本身可点击关闭。竖屏/宽屏、全部走 `qt-action-sheet` 的单选弹层（倍速/定时/蓝牙歌词/换源候选/歌单操作等）一并生效。② 全代码弹窗 z 序扫描：`qt-confirm-host` 980 → 1200——此前迷你播放栏（998）画在确认弹窗（980）上面，历史/缓存/下载等页删除确认会被红栏压住；现在确认弹窗压过 998 播放栏、999 各弹层与 1000 宽屏托管层，仍在 1400 播放队列抽屉之下。toast 970 压页头不压播放球/弹层、队列 1400 等既有分层不动。回归：`check-ui-selection` 新增 footerFlush/垫条/确认 z 序断言；`check-responsive-layout` 的 panelStyle 沙箱补 `props:{footerFlush:false}`（默认路径断言不变）。

`qt-option` 的 chip 使用真实字号、padding、border 计算单行最小高度，随五档字号和窗口变化。
`qtOptionChipWidthPx(label)` 从 [qt-option-metrics](<../composables/qt-option-metrics.ts>) 计算无 leading/default slot 的标签 border-box 逻辑 px 宽；页面固定行分组使用此度量，不再假定未缩放 15px + 20px padding。
歌单广场宽屏分类只保留一行预览，全部分类在工具条下方悬浮并独立滚动，统一红色选择。行容器和标签不得锁定 40/32px 高度，否则组件字号保护仍被父容器裁切。竖屏标题栏「全部分类」面板与页面等宽，不使用扣除宽屏 gutter 的内容宽度；扣除 2px 边框、两侧 14px 内边距后，依据最长标签与实时字号分成最多三列。布局由原生行和等宽单元格承载，行内不换行，`qt-option` 填充单元格，避免组件包装层导致错列；排序按钮使用相同 10px 间距。窄屏大字必要时降低列数，不让长标签挤成两行；普通档保持三列密度。
[回归](<../../../tools/check-option-chip-layout.mjs>) 执行实际页面 mount、标题栏事件/类别绑定与组件 props/render styles；原始 RED 为宽 50<65、高 36<38、父行 40<46、320px/huge 面板宽 90<94。补充覆盖四 compact 窗口×五档字体、无需重挂载的实时重排。VM 与 CSS 契约不是原生渲染，必须 custom-base 宽窄/五档字体部署再验。

## 2026-11-06 收藏重复版本选择

`qt-collect-choice-host` 是收藏业务的全局渲染出口，挂在 `qt-page-frame`。
现有 `qt-playlist-picker` 负责选择目标歌单；新适配器负责展示同歌各音源版本及其取舍，
两者复用同一 `qt-sheet`、`qt-option`、`qt-checkbox`、`qt-button` 基础族。
只添加业务适配器，不另造选项、复选框或遮罩实现。

重复项按组展示歌名、歌手、音源、专辑、时长及“已在歌单 / 待收藏”。
默认勾选已有版本，空歌单批量收藏默认勾选组内一项；允许保留多个，每组至少一项。
保存选择后未选中的已有版本只移除目标歌单归属，其他歌单保留。
取消或过期请求不提交；移动端多歌单草稿收齐选择后统一落盘，保存失败保留原收藏。
打开、异步到货、字号和窗口变化通过 `useQtSelectionReveal` 揭示初始选中项，
用户点击复选框不反复抢滚动。基础族负责宽窄密度与选中红色，业务 host 的分组文字
跟随 `qtFontDual`，底部保留取消和保存按钮。

手选播放音源仅保存歌曲身份和展示信息，临时 URL、收藏归属不写入偏好。
这些偏好作为长期用户数据保留，不按播放缓存容量淘汰；修订号和内存索引避免每首歌重复读取整份记录。
原歌的音频占位缓存键及自动歌词缓存随偏好变化，本地音频和内嵌资源仍优先。
`check:source-collection` 检查偏好链、缓存隔离、版本选择、取消、保存失败和歌单归属；
HBuilderX 构建与宽窄模板预览分别验证编译和几何，真机触控仍需设备验收。

> 文档版本：0.1.0  
> 创建日期：2026-09-05  
> 目标框架：uni-app x + Vue 3 Composition API + UVue + Vapor 模式  
> 组件类型：`uni_modules/qt-ui` 独立 UI 组件模块

## 1. 背景与目标

Qt UI 是面向 qtMusic 的独立 UI 组件库，视觉基调参考 shadcn/ui 的设计方法，但不直接依赖 Web 端组件库。组件库需要同时满足移动端和音乐 HD 宽屏场景：

- 移动端保持单列、紧凑、易触控；
- 窗口宽度较大时，内容区域自动限制最大宽度并居中；
- 主题不仅能切换明暗，还能切换整套颜色、surface、边框、文字和遮罩令牌；
- 支持自定义背景图片，图片只作为底层氛围，不替代内容卡片层；
- 所有样式遵守 uni-app x UVue/Vapor 的 CSS 编译约束；
- 组件能够放在 `uni_modules` 中，以独立模块的方式被业务页面使用。

## 2. 模块类型说明

这里的“UTS 插件”按 uni_modules 插件来组织，但 UI 层本身应使用 `dcloudext.type: "component"`，因为 `.uvue` 文件属于 UI 组件资源，不是原生 `utssdk` 实现。这样 HBuilderX 才会正确识别并编译 `components/**/**/*.uvue`。

如果后续需要给 UI 库增加 Android / iOS / Harmony 的原生能力，可以在同一个 `uni_modules/qt-ui/` 下增加可选的 `utssdk/` 目录；原生能力放在 `utssdk`，UI 组件继续放在 `components`，不要把 `.uvue` 当成纯 UTS 原生插件入口。

当前 `package.json` 因此使用：

```json
{
  "dcloudext": {
    "type": "component",
    "darkmode": "x",
    "widescreen": "x"
  }
}
```

这仍然是一个可以独立安装、独立归档、独立复用的 `uni_modules/qt-ui` UI 组件库。
## 3. 模块位置与目录

```text
uni_modules/
└── qt-ui/
    ├── package.json
    ├── readme.md
    ├── composables/
    │   ├── use-qt-layout.ts        # 窗口尺寸 / sizeClass / isWide / rail / qtRpx
    │   ├── use-qt-widths.ts        # 内容形态宽度、列门限、设置右栏 cap
    │   ├── qt-page-chrome.ts       # 路由标题、设置页族与动态标题通道
    │   ├── qt-nav.ts               # 宽屏无动画页面跳转
    │   └── use-batch-select.ts     # 批量选择态（见 §6.11）
    ├── stores/
    │   └── theme.ts                # 运行时皮肤 / 明暗 / 壁纸令牌
    ├── services/
    │   └── icons.ts                # 全站图标定义（QtIcon 数据源）
    ├── docs/
    │   ├── design.md               # 本文档：设计系统
    │   └── ui-review.md            # UI 审查红线 / 整改进度 / 剩余问题（活文档）
    └── components/                 # 单文件、单目录；完整目录见 component-catalog.md
        ├── qt-page-frame/          # 页面外壳：rail / chrome / toast / player bar / 设置与我的三栏
        ├── qt-card/  qt-button/  qt-icon/  qt-loading/  qt-checkbox/
        ├── qt-empty/               # 空态 / 列表为空 / 错误占位（见 §11.1）
        ├── qt-action-sheet/  qt-segmented/  qt-source-switcher/  qt-tab-bar/
        ├── qt-side-nav/            # 宽屏左侧 rail（替代原生 tabbar）
        ├── qt-mini-player/         # 悬浮播放球（几乎全站可见）
        ├── qt-song-row/  qt-song-row-lite/  qt-local-row/
        ├── qt-notice-bar/  qt-notice-splash/  qt-notice-card/  qt-upgrade-popup/
        ├── qt-app-update-host/      # 应用更新全局宿主：框架层承接页面发布，可见期间不替换版本
        ├── qt-toast-host/          # 轻提示宿主（全站一个实例）
        ├── qt-confirm-host/        # 确认弹窗宿主（全站一个实例，替代 uni.showModal）
        ├── qt-action-sheet-host/   # 底部操作表宿主（全站一个实例，替代 uni.showActionSheet）
        ├── qt-first-run-disclaimer/ # 首次启动免责声明（正文/读秒由后台下发，带读秒门禁）
        ├── qt-skeleton/  qt-skeleton-list/  qt-skeleton-shine/
        ├── qt-plugin-guide/        # 首页在线音乐与本地播放引导
        ├── qt-plugin-install-sheet/ # 按缺失平台安装官方插件
        ├── qt-plugin-routes/       # 数据能力、线路优先级与借用范围
        ├── qt-playlist-picker/  qt-back-to-top/  qt-rich-text/  qt-sort-panel/
        ├── qt-reorder-list/        # 实测可变高度卡片的手柄拖动；松手一次发出完整顺序
        ├── qt-batch-bar/           # 批量管理条（不自带外框，必须放进宿主的横向行容器）
        ├── qt-listen-detail/  qt-local-mixes/  qt-feedback-card/
        ├── qt-settings-overview/  qt-profile-overview/  qt-player-bar/  qt-wide-workspace/
```

## 3.1 `qt-local-mixes` 本地合辑

`components/qt-local-mixes/qt-local-mixes.uvue` 是首页本地听歌推荐区块。页面传入按固定顺序生成的本地合辑，组件负责紧凑与宽屏卡片、四张封面 2×2 预览、合辑详情和「全部播放」。合辑来自本地统计与收藏，空合辑不占位。点一行调用 `playReportSong(song)`，恢复本地文件地址后交给 `playSingle`。全部播放调用 `playReportSongs(songs)`，过滤失效文件后替换队列。嵌入已有内容列时使用 `embedded` 和 `content-width`，让横向轨道与宿主内容边界一致。

**容器契约（与其他区块保持一致）**：本组件不自带卡片外壳，区块容器（白底/描边/圆角/内边距）由宿主提供——首页竖屏把它放进 `.section`、宽屏放进 `.wide-panel`，与「推荐歌单 / 热门榜单 / 新歌速递」共用同一个容器；`embedded` 与宽屏下组件自身内边距清零（`padding: 0`），宿主传 `content-width` 时必须是**卡片内宽**（竖屏 `portraitSectionInner` = 窗口 − 页面 24rpx×2 − 卡片 26rpx×2；宽屏 `widePanelInner` = 主列宽 − 32px），不是窗口宽。卡面尺度同理：宿主传 `card-width`（首页传「推荐歌单」同一个 `shelfCardWidth` / `widePlaylistCardWidth`），组件只在未传时回落到内部估算，这样两个区块的卡宽、间距（14rpx / 宽屏 12px）与架高口径完全一致。

**视觉规格**：四张封面在同一个方形里按 2x2 拼贴（`aspectFill` 各自裁满，缝隙 4rpx / 宽屏 3px；外层 `flex-wrap: wrap` + `align-content: flex-start`，第一列/第一行取 `floor((卡宽 - 缝)/2)`，第二列与第二行吃掉取整余数），不再是三张独立小图、也不再是三竖条——三竖条在窄卡上每格只有三十来像素、四张图挤成一条，用户反馈「太拥挤、很丑」（2026-10-20）；标题两行（32rpx/600，行高 42rpx）+ 副标题一行（23rpx），与 `.shelf-name` / `.shelf-count` 同规格；kicker 与标题字重分别取 800/800（竖屏）与 700/700（宽屏），与 `.section-kicker` / `.section-title`、`.wide-kicker` / `.wide-panel-title` 对齐；kicker 颜色也跟随宿主——竖屏用 accent（同 `.section-kicker` 的取色），宽屏用弱化灰（同 `.wide-kicker` 的取色），否则它会在一排白面板里唯一一个高饱和。标题区到内容区的间距竖屏取 22rpx（与 `.shelf-scroll` 的 `margin-top: 22rpx` 同值）、宽屏取 12px（与 `.wide-panel-head` 的 `margin-bottom: 12px` 同值）。组件内部不再给每张卡套描边小卡，避免「卡中卡」。封面张数由 `finish()` 收集上限决定，现为 4（`services/local-mixes.ts`），缺图时该格回落到 `QtIcon` 占位。

**合辑详情 sheet**：照 `qt-listen-detail` 的抽屉口径——竖屏高度取 `windowHeight * 0.88`（原来 0.82，用户反馈「展开下滑范围小了」）、宽屏 0.92 且宽度走 `qtSheetWidth("drawer")`；**不放底部「取消」条**，关闭只靠右上 ✕ 与点遮罩（同 `qt-listen-detail` 的 header ✕ + mask 点击）；歌曲列表不吃死像素高，改 `flex: 1; min-height: 0;` 铺满头部与「全部播放」之外的剩余空间，抽屉变高就多露几行、矮屏也不溢出。

组件使用 `useQtLayout()`，首页以运行时 px 计算横向架与 sheet 高度；新增的 UI 样式遵循 Vapor 的扁平选择器、显式边框样式和不继承文本样式规则。

## 4. 设计原则

### 4.1 视觉原则

- 使用低饱和背景和高对比文字；
- 使用细描边区分 surface，不依赖重阴影；
- 卡片圆角建议 `16rpx`、`20rpx`、`24rpx` 三档；
- accent 只用于主要操作和重点信息；设置/列表选择统一用 `qtSelectionColor` 的浅/深红，不随皮肤 accent 变紫、蓝或绿；成功、收藏、播放 current 和路由导航仍是独立语义；
- 支持半透明 surface，但必须提供不透明度足够的文字背景层；
- 壁纸必须位于内容层以下，并通过独立 overlay 保证可读性；
- 图标统一使用项目的 `QtIcon`，禁止使用文字符号充当图标。

### 4.2 组件原则

- 组件通过 props 接收外观配置，不直接读取业务数据；
- 业务状态由页面或 Pinia 管理，UI 组件只负责展示和事件；
- 同一组件同时提供移动端和宽屏布局，不复制两份页面；
- 组件根节点使用单一 class，外部状态通过 props、class 绑定和内联 style 注入；
- 不让业务页面依赖组件内部的嵌套 DOM 结构。

## 5. Vapor / UVue CSS 约束

uni-app x Vapor 模式下，不能把 Web CSS 的全部写法直接搬过来。Qt UI 采用“保守 CSS 子集”，所有新增组件必须先通过 UVue CSS 编译。

### 5.1 禁止后代选择器

以下写法会触发 `Invalid selector`：

```css
.footer-actions .qt-button {}
.qt-button-size-sm .qt-button-label {}
.qt-button .qt-icon {}
```

改为给目标节点直接绑定 class：

```vue
<qt-button class="footer-button-left" />
<text class="qt-button-label" :class="labelSizeClass" />
<view class="qt-button-icon"><QtIcon /></view>
```

```css
.footer-button-left {}
.qt-button-label-sm {}
.qt-button-icon {}
```

原则：**一个样式规则只描述一个节点自身，不依赖父子、祖先、兄弟或伪类关系。**

### 5.2 禁止 `max-width: 100%`

Vapor CSS 编译器不接受百分比形式的 `max-width`。不要写：

```css
.qt-content-wide {
  width: 1200px;
  max-width: 100%;
}
```

采用运行时计算后的 px 宽度：

```ts
const width = windowWidth.value < maxWidth.value
  ? windowWidth.value
  : maxWidth.value;
const contentStyle = "width:" + width + "px;";
```

这样既保留了最大宽度，又不会触发 `max-width` 的百分比校验。

### 5.3 其他保守规则

除非经过真机和目标平台验证，组件库不使用：

- `linear-gradient`、`radial-gradient`；
- `backdrop-filter`、`filter`；
- CSS 自定义变量 `var(--token)`；
- `:last-child`、`:first-child`、`:nth-child` 等伪类；
- 后代选择器、子选择器、相邻兄弟选择器；
- 依赖浏览器行为的 `calc()`、复杂 `background` 简写；
- 用百分比表达关键尺寸的 `max-width`、`min-width`；
- 不确定是否被 UVue 支持的组合选择器。

推荐使用：

- `flex`、`flex-direction`、`flex-grow`、`align-items`、`justify-content`；
- `position: relative/absolute/fixed`；
- `width`、`height` 使用 `rpx` 或计算后的 `px`；
- `background-color`、`rgba()`；
- `border-width`、`border-style`、`border-color`、`border-radius`；
- `opacity`；
- class 绑定和内联 style。

> ⚠️ **`border-width` 必须配 `border-style: solid`**：Vapor 下只写 `border-width` **不会画出任何边框**，
> 边框样式默认值是 `none`（编译产物 `uni-app-x-framework-dev.js` 的 `createTransformBorder` 中
> `defaultStyle → "none"`、`defaultColor → "#000000"`、`defaultWidth → "medium"` 可证）。
> 同时 `border-color` 默认是 `#000000`，所以**只有在该边确实有颜色时才补 `border-style`**，
> 否则会画出一条黑边。颜色经常来自内联 `:style` 的计算绑定（如 `groupStyle`、`cardStyle`、
> `cellStyle`、`railStyle`、`skinOptionStyle`），补 `border-style` 前先确认该边的颜色来源。
> 按边拆分时用 `border-<side>-style: solid` 对应 `border-<side>-width`。
> 值为 `0` 的宽度声明（如 `.cell-no-border { border-bottom-width: 0; }`）不需要补 style。
> 全仓库已于 2026-10 完成一次审计补齐（40 个文件、118 处）。

> ⚠️ **`box-shadow` 是禁用项**：uni-app x Android 上 shadow 落在可点击元素或其祖先上会导致点击穿透 /
> 命中丢失（`pages/settings`、`pages/search`、`pages/artist` 实证）。层级用 `border` + surface 色差表达，
> 详见 `docs/ui-review.md` §1。纯装饰不可点击容器可用极轻 shadow（半径 ≤ 4rpx、alpha ≤ 0.06）。

> ⚠️ **默认 `box-sizing: border-box`（与 Web 相反）**：官方 `docs/css/css_diff_web.md` 明确 uni-app x
> 默认 border-box——`width/height` 包含内边距与边框。**固定尺寸的盒子再叠动态 `padding` 时，总量必须
> 显式算出来**：`qt-page-frame-bar` 曾写 `height: 44px` + 内联 `padding-top: 状态栏高度`，真机内容区被
> 压成 44 − 状态栏（约 5px）的窄条、返回键与标题上下被裁（2026-10-19 真机截图实证），修法是把高度
> 改成内联 `height: (状态栏 + 44)px`（见 barStyle 注释）。同理推断：**不要给固定高度的盒子挂随设备
> 变化的 `padding-top/bottom`**；反过来说，`qt-side-nav`（rail 让位状态栏）这类「高度铺满 + 内部
> padding」的写法是安全的，因为 flex 子项会自适应收缩。

### 5.4 长文本截断规则

uni-app x 默认 `flex-direction: column`，`align-items` 控制水平轴。**不要**用 `align-items: center`
让文本子节点自己撑开（子节点按内容宽度收缩 → 溢出被裁、`text-overflow: ellipsis` 永不生效）。
正确写法：

```css
.row { flex-direction: row; align-items: stretch; }  /* 或默认 column 时也一样 */
.text { flex: 1; min-width: 0; text-overflow: ellipsis; }
```

字形居中用 `text-align: center`（元素仍占满整行，省略号才生效），不要靠 `align-items: center` 居中。

### 5.5 组件样式命名

使用带模块前缀的扁平 class：

```text
qt-ui
qt-ui-content
qt-ui-title
qt-card
qt-card-title
qt-button
qt-button-primary
qt-button-label-sm
```

不要使用需要依赖层级关系才能生效的命名方式。组件状态直接落在同一节点：

```vue
<view class="qt-button" :class="disabled ? 'qt-button-disabled' : ''" />
```

## 6. 核心组件设计

### 6.1 `qt-page-frame` 页面外壳

路径：`uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue`

`qt-page-frame` 是全站唯一的页面宿主，而不只是背景容器。它统一负责：

- `themeStore.skin.background`、可选壁纸 `<image>` 与遮罩；
- 宽屏 rail、toast host、宽屏常驻播放器底栏；
- `widthKind` 内容列宽度政策，以及 `maxWidth` 的额外收紧；
- 全站 `navigationStyle: "custom"` 后的 chrome：**宽屏只留状态栏留白、不画顶部标题**；窄屏自绘「返回 + 标题」功能栏；
- 设置子页的三栏：rail | 原设置总览 | 子页内容。中栏复用 `qt-settings-overview`，不是另一份精简菜单。
- 我的页族的三栏（2026-10-19 起，与设置族同一套机制）：rail | 「我的」总览 | 子页内容。中栏复用 `qt-profile-overview`（从「我的」页抽出的真实总览，含用户卡/五宫格/功能分组与实时数据），当前项高亮；「设置」cell 属设置族，仍走 `navigateTo` 进另一套三栏，不做 redirectTo 就地替换。总览里的音乐助手 cell 按权限显隐（`canUseMusicAssistant`，`services/music-api.ts`）：账号权限里没有 `user:ai:music:use`（超管 `*:*:*` / 前缀通配 `user:ai:*` 等价）或未登录时整个入口不显示，而不是点进去才看到「无权限」——判定与 qt-pc 侧边栏同一个权限码（后端 `/api/v1/app/ai/agents` 已按它过滤，无码账号拉到的就是空列表）；AI 页自身的空态/错误展示保留为第二道守卫。竖屏/中等宽度的 `pages/user` 账户组也有同一个入口（2026-10-24 起，「听歌统计」下方，`sparkles` 图标 + 同一 `canUseMusicAssistant` 门禁，隐藏时统计行补回 `cell-no-border`），AI 页本体是 `pages/ai-assistant/index.uvue` + `composables/use-ai-chat.ts` + `services/ai.ts` + `types/ai.ts`（与 qt-pc 的 useAiChat/lib/ai 同一套后端口径：短轮询事件、提交前自搜候选，无本地算法）。
- **设置总览新增 AI 分组（2026-10-24，qt-pc 设置页 AiSection 的移动端形态）**：`qt-settings-overview` 在「桌面歌词」组后新增 `ai` 组两行——「AI 模式」（值 = `AI_MODE_LABEL_*`，弹 action-sheet 三选一：纯规则/本地模型/服务端 AI，**服务端仅 `isQtAdmin()` 可见**，非管理员任何路径都存不进 server；选中后 toast 该档说明）与「接口配置」（值 = 生效供应商名 + 生效模型，或 未配置/未选生效档）。模式直接读写同步真源 `ai-mode.ts` 的 `readAiMode/saveAiMode`（存储键 `dailyRecommend.mode`，音乐助手与每日推荐全局共用）。**推荐口味行已按用户要求删除**（口味只在每日推荐页内切换）。「接口配置」进入新页 `pages/ai-providers/index.uvue`（qt-pc AiProvidersDialog 的移动端形态：供应商卡片列表 + 底部弹层编辑器——名称/接口地址/协议 action-sheet（openai/openai-responses/anthropic/gemini）/模型手填或「拉取列表」/密钥（明文只存本机，列表与占位只显 `maskKey` 掩码，编辑留空 = 保留旧值）/证书校验开关/测试连接（一条「你好」走全链路，回显 HTTP 状态 + 耗时 + 回复片段）），数据面在 `services/ai-providers.ts`（键 `qt-ai-providers`；`aiLocalChat` 按协议构造请求并解析回复，`listModels` 网关不支持时可手填模型）。`daily-recommend.ts` 的 `askModelForPicks` 已接真实 `aiLocalChat`（两轮温度 0.4/0.2 + JSON 纠正重试，失败仍自动退回规则推荐）。分组两列切分由 `qtSplitByHeight` 自动重算。**2026-10-30 合并为一页两步（用户要求「看不出来这两个的联系性」）**：`ai` 组两行并成一行「AI 与模型」（key 仍是 `ai-providers`，值 = 引擎名 + `local` 时的生效供应商·模型），内联的模式 action-sheet（原 `showAiMode`/`openSheet`/`aiModeHintOf`）随之删除，模式只在页内改；`pages/ai-providers/index.uvue` 顶部加「第 1 步 · 选 AI 引擎」单选卡（2026-11 起复用 QtOption，选中红字与红边），下半「第 2 步 · 模型配置」用 `v-if="isLocal"` 才展开，非 `local` 只留一张说明卡与「改用本地模型精选」按钮；页面标题、`pages.json` 的 `navigationBarTitleText`、以及 `services/ai-providers.ts` 两处报错文案同步改成「AI 与模型 / 模型配置」口径；页面 `onShow` 增模式对账（模式可能在每日推荐页或助手胶囊里被改过）。文件路径仍是 `pages/ai-providers/index.uvue`（改名要同步四处路由/键表与五处文档引用，对用户零收益）。
- **音源账号入口移到设置总览（2026-10-28 历史记录；当前标题与内容由下条更新）**：「音源账号」行加入 `qt-settings-overview` 的 `pack` 组（「音源包管理」下方），值 = `已登录 N 个音源 / 未登录，点此添加`（`readSourceAuthEntries().length`，storage 非响应式，`refreshAll` 里 `authTick` 递增触发重算），点击 `goSubpage("/pages/source-auth/index")`。`/pages/source-auth/index` 同时注册进 `QT_ROUTES`/`QT_TITLES`（窄屏标题「音源账号」）与 `QT_SETTINGS_ROUTES`（宽屏三栏：rail | 设置总览（当前项高亮，`CURRENT_CELL_ROUTES` 加 `source-auth`）| 账号页内容），从其它设置子页中栏点入走 `redirectTo` 就地换右栏。原音源包页的入口残留（注释块 + `authSummary`/`openSourceAuth` + `readSourceAuthEntries` import）已删除；该页 2026-10-25 隐藏入口时留的恢复注释随之失效。账号页本体与 `pages/web-login/index`（网页登录）未改动。
- **音源平台管理（2026-11-13，用户纠正为同一套可拖动卡片）**：设置行、窄屏 chrome 和 [pages.json](<../../../pages.json>) 标题统一为「音源平台管理」，继续使用 `/pages/source-auth/index` 路由与 `source-auth` 设置键；总览摘要「平台 / 聚合 / 账号」保留登录数量。[平台页](<../../../pages/source-auth/index.uvue>) 只有一套 QtCard，由通用 [QtReorderList](<../components/qt-reorder-list/qt-reorder-list.uvue>) 承载：右侧手柄直接拖动优先顺序，标题展开平台启用、参与聚合搜索、登录、meta/play 和播放/下载音质。测量实际可变高度，跟手和目标占位只在拖动期间存在；pending 测量立即锁父滚动，松手一次保存并应用引擎，取消/迟到/外部变化不保存。禁用平台仍可拖动，遗留账号是固定锚点；完整策略保留不可用 ID 和 `enabled` 原值。`enabled=null` 为默认，`enabled=[]` 为在线平台全关，本地/播客不受影响；关闭平台不清凭据、授权或音质、不开始播放。每卡聚合布尔复用 QtSwitch，平台关闭时不可编辑，但原参与意愿保留。未配置/旧空数组保持默认全部，新全关同键保存 `{"version":1,"sources":[]}`，读取 `[]` 并在 MusicApi 调用插件前返回空结果；非空白名单仍保留旧数组与暂不可用 ID，保存失败不广播成功。「插件中心」管理每个平台的安装、启停、更新、固定、回退和卸载，并提供线路排序、备用线路与数据设置。登录动作保持单行左右滚动（紧凑 88rpx / 宽屏 44px），`flow` / `maxWidth=720`、宽屏三栏与 `redirectTo` 不变。外部策略/聚合事件、registry generation、真实 `onShow` 重算；unload/unmount 仅撤销本页监听和迟到 UI 回执，不回滚全局偏好。`check:source-platform` 包含完整生产页面模板+实际 QtReorderList/QtSwitch/QtCard 与实际服务、registry、MusicApi，原扫码和全量检查链保留。**Native/HBuilderX、本人账号及紧凑/宽屏实机触摸与视觉验收 NOT RUN**；Vue host 模板不是 Vapor/Kotlin 编译证据。
- **每日推荐页（2026-10-24，qt-pc DailyRecommendPage 全量对齐）**：`pages/daily-recommend/index.uvue`（与「每日新歌」`pages/daily` 是两个页面——后者是新歌流，前者是个性化推荐）。服务层 `services/daily-recommend.ts`（约 2840 行，qt-pc `src/lib/daily-recommend.ts` 的移植）+ `services/recommend-rank.ts` / `recommend-dimensions.ts` / `music-style.ts` / `recommend-types.ts` / `recommend-text.ts` / `ai-mode.ts` / `ai-server-picks.ts` 六件套；偏好数据源全走本地：收听统计 `stores/listen-stats`（effectiveCount 降序取 topTracks、聚合歌手）、收藏 `player.likedSongs`、本地歌单成员经 `pids` 反查、在线收藏歌单走 `musicApi.playlist` 详情、播放历史 `player.history`。模式三档**全局**（rule/local/server，真源 `ai-mode.ts`，每日推荐与音乐助手共用），页面上的「AI 模式设置」弹窗即写它；`server` 选项仅 `isQtAdmin()` 可见（qt-pc 同款门禁）。缓存按 `日期+模式+口味` 命中（`dailyRecommend.cache`，版本号 DAILY_RULE_VERSION），换一批同日合并 keys 供 7 天跨天去重。口味三档（心动/常听/探索）与冷启动风格种子（`dailyRecommend.seeds`，冷启动时展示平台分类 chips 让用户勾选）同 qt-pc。页面 UI 复用详情页骨架（qt-page-frame width-kind=detail + 宽屏左栏 whero + 窄屏 hero + list-view），行是自定义 `rc-row`（序号/封面/名称/`歌手 · 推荐理由`副行/更多），批量操作与排序走既有 useBatchSelect/useBatchActions。注意服务层导出多为 **async**（loadTodayResult/clearTodayResult/readMode/generateDailyRecommend），页面侧等待后再用；模式高亮等同步场景直接用 `ai-mode.ts` 的 readAiMode/saveAiMode。

- **全站 UI 统一轮（2026-10-29，用户「按建议全部优化修复」）**：可复用的三条硬规矩写进本文——① **颜色只用皮肤令牌**：模板/CSS 里不再出现手写深色调色板（`-dark` 类 26 个已清零）与手写浅色分隔线（21 处清零），分隔线走 `themeStore.skin.divider`、次要文字只用 `skin.textMuted`（`#737b8e`）/`skin.textSubtle`（`#969dad`）两个值；`page-dark` 这类零 CSS 定义的死绑定一并删除，`themeStore.dark ?` 只允许出现在「颜色常量按明暗取值」的真实场景（现仅 `qt-skeleton-shine` 一处）。② **触控热区 ≥44dp**：纯图标按钮一律外套命中块而非放大图标——行内操作用 `qt-song-row`/`qt-song-row-lite` 的 `.row-hit`/`.lite-hit`（68rpx / 宽屏 40px），播放页工具键用 `.action-hit`/`.lyric-tool`，进度条 `.prog-range` 加高到可拖，首页搜索/铃铛 88rpx。③ **状态与动效分层**：空态与错误态统一用 `qt-empty`（错误态传 `icon="alert"` + `action-text="重新加载"`，与真空态文案分开）；进入动效统一 `uni_modules/qt-ui/composables/use-qt-reveal.ts`（列表错峰淡入，320ms/60ms，带兜底闸门），面板用「v-if 保留 + opacity/transform transition」而非直出直收（`qt-action-sheet` 0.22s、播放页底部面板 translateY 0.24s、封面淡入 0.32s），动效只碰 opacity/transform（Vapor 下位移需乘 pixelRatio）。**圆角家族化**（卡片 20rpx / 面板顶部 32rpx / 胶囊 999 / 封面 12rpx）列为下一轮独立改动，本轮未动，详见 `uni_modules/qt-ui/docs/ui-review.md` §3.12–3.13。

API：

```ts
type Props = {
  widthKind?: "form" | "prose" | "flow" | "list" | "detail" | "grid" | "full";
  maxWidth?: number; // 只收紧当前内容形态的上限
  fullWidth?: boolean; // 沉浸媒体页：不挂 rail、不限内容列
  noRail?: boolean; // 少数沉浸页面主动关闭 rail
  insetTop?: boolean; // 兼容旧调用方；custom 后 rail 恒避开状态栏
  current?: string; // rail / 设置、我的中栏高亮路由；缺省时从页面栈读取
  title?: string; // 窄屏 chrome 标题覆盖
};
```

示例：

```vue
<template>
  <qt-page-frame width-kind="list">
    <!-- 页面内容 -->
  </qt-page-frame>
</template>

<script setup lang="ts">
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
</script>
```

设计要求：

- 页面外壳是全站唯一背景层和宽屏 rail 挂载点；页面**不得**再自行 import / 挂载 `qt-side-nav`；
- 业务页面根节点保持透明，背景图使用 `<image>`，遮罩使用独立 `<view>`，顺序固定为背景色 → 壁纸 → 遮罩 → 内容；
- `use-qt-widths.ts` 的 `qtContentWidthRaw()` 仅供 frame 计算外层内容列；业务布局读 `qtContentWidth()`，它会在设置右栏中自动读到 cap；
- 页面进入与返回横竖屏统一无动画：`App.onLaunch` 最早安装 `installQtNavigationMotion()`，通过 `navigateTo` / `navigateBack` 拦截器设为 `animationType: none`，业务直调和系统返回键同样覆盖；不改变 URL、delta、事件通道、回调或 `onBackPress` 语义。`switchTab` / `redirectTo` / `reLaunch` 使用框架自身的无动画切换，不添加不支持的参数。原生新页面仍有创建和首屏加载时间；宽屏工具继续就地托管以减少原生窗口切换（§6.18）。`uni.preloadPage` 在 uni-app x 不支持，旧预热模块已删除。
- 壁纸加载失败时，页面仍必须用皮肤背景正常显示。
### 6.2 `qt-card`

建议 API：

```ts
title?: string;
description?: string;
variant?: "default" | "muted" | "outline";
elevated?: boolean;
```

卡片只管理 surface 和边框，业务内容通过 slot 注入。禁止卡片内部写死播放器或歌单数据。

**头部度量必须随窗口宽变化（2026-10-20 修）**：用户报「音源包页里数据包那些有些字体太小了」，根因就是本组件头部写死 `font-size:15px`/`12px`，而页内正文是 `27rpx`（720dp 窗口上 1rpx = 0.96dp）—— 卡片标题换算后只有 17dp，比它下面的行名（约 30dp）还小，层级直接反掉。宽屏（`layout.isWide`）本来就用 px，不受影响；窄屏改成脚本按 rpx 口径算 px 内联：

- 标题 `qtFontDual(30, 15)`、描述 `qtFontDual(24, 12)`（375dp 手机上 30rpx/24rpx 恰等于原来的 15px/12px，渲染逐像素不变）；
- 内边距 28rpx→px、圆角 24rpx→px、头部下间距 22rpx→px、描述上间距 8rpx→px，全部由 `cardStyle`/`headerStyle`/`descriptionStyle` 内联下发，`<style>` 里只留 `border-width`、`font-weight` 与无单位 `line-height`；
- 换算函数 `u(rpx) = rpx/750*windowWidth`，**不要用 `qtRpx()` 的老口径**，也不要假设大窗口封顶（uni-app x 不支持 `rpxCalcMaxDeviceWidth`，见 §6.x 的 qtRpx 条目）；
- 为什么不用 rpx 写在 `<style>` 里：本组件历史上就是为了规避「Vapor 只把 rpx 样式登记进待重算集合、布局回调遍历时新登记会并发修改异常」才全改 px，这个风险目前只在 `pages/desktop-lyric` 那段自测量循环里被实证过，`<style>` 里放 rpx 的其他组件（qt-notice-card、qt-tab-bar）都正常，但本组件仍保守走内联 px，避免再引一次回归；
- 描述的行高从写死 `17px` 改为无单位 `1.23`（= 17 ÷ (12 × 1.15)）：字号现在会随窗口与字号档位放大，固定行高会把多行描述压在一起。改字号必须回头核对这个比值。

### 6.3 `qt-button`

建议 API：

```ts
label: string;
icon?: string;
variant?: "primary" | "secondary" | "ghost" | "outline";
size?: "sm" | "md" | "lg";
disabled?: boolean;
```

事件：

```ts
click: []
```

按钮的 icon 用独立 wrapper 控制间距，不使用 `.qt-button .qt-icon` 这类后代选择器。

标签字号在 `labelStyle` computed 里一次算完（**不要**在模板上再内联 `qtFont`）：

```ts
let style = "color:" + labelColor.value + ";";
style += qtFontDual(size.value == "sm" ? 23 : 26, size.value == "sm" ? 14 : 16);
```

原因：`labelStyle` 本来就要为宽屏输出 `font-size`（sm 14px / md·lg 16px），而 sm 变体的
class `.qt-button-label-sm` 只有 23rpx。若模板再追加一个内联 `qtFont(26)`，同一串里会出现两条
`font-size`，后者覆盖前者，**同时压平「宽屏 px 覆盖」和「sm 变体」**。两档基准 + 全局倍率
一起交给 `qtFontDual`（§6.8）才是唯一正确写法；这是全项目唯一一处此类冲突（`tools/find-double-fontsize.mjs` 全量扫描结果）。

### 6.4 响应式行为

组件库通过 `use-qt-layout.ts` 统一读取窗口宽度。组件内部不能假设自己永远运行在移动端：

- 页面壳：按 `widthKind` 取内容形态上限，并在 rail 右侧居中；页面不能再自行计算 rail padding；
- `qt-action-sheet`：移动端从底部出现，宽屏改为右侧抽屉（`420px`）；
- `qt-side-nav`：只有 `qt-page-frame` 挂载。`medium`（600–899）是 64px 图标 rail；`wide` / `desktop` 2026-10-25 起对齐网易云 Pad，收成 96px「图标上、11px 小字下」紧凑 rail（原 208px 文字横排栏太占内容宽）；
- `qt-player-bar`：存在当前歌曲时由 frame 在宽屏统一挂 64px 常驻底栏，`qt-mini-player` 只在非宽屏出现；
  - 内容按可用宽度（`layout.windowWidth - qtRailWidth()`，即 rail 右侧的真实空间）分档，全部用 px：`<740px` 只留「封面信息 + 上一首/播放/下一首 + 进度条」（窄平板横屏）；`>=740px` 追加 `.pbar-actions`（收藏 / 播放模式 / 队列）；`>=840px` 再追加 `.pbar-volume`（静音按钮 + 76px 音量条）。左块宽度随之 168 / 240 / 300px 三档收缩，不挤占进度条；
  - 收藏走 `player.canPickPlaylist()` + `player.showPlaylistPickerFor(current)`（与播放页爱心同一条路径，含「还没有歌单」提示）；播放模式走 `player.cycleMode()` + `player.modeLabel()` toast，图标 `shuffle / repeat-1 / repeat` 随 `player.mode` 变；队列按钮 `uni.navigateTo("/pages/player/index?queue=1")`——底栏在 `fullWidth` 的播放页自身不渲染，emit 无处可发，故用查询参数让播放页 `onLoad` 里 `nextTick(openQueue)`；
  - 音量直连 `services/audio-player.uts` 的 `getVolume/setVolume/getMuted/setMuted`（本来就有持久化，无需新原生代码），拖动只在 `touchend` 落盘，`pct > 0` 自动解除静音；音量条宽度固定 76px 并用 `windowWidth - 20 - 4 - 76` 反算触点映射，因为该 Vapor 版本不支持 `calc()/env()`；
  - 触达宽度都按「宽屏只可能是 pad/desktop」写死 px（`rpx` 在宽屏会被放大到 1rpx≈1.4dp，见 §10.1）；
- 列表、卡片、输入框等基础组件使用同一份 props 和 token，只在布局 class 上产生差异。

`qt-action-sheet` 已接入该逻辑，且**必须放在页面所有 `list-view` 节点之后**（原生组件层级问题，
见 `docs/ui-review.md` §1.3）。

### 6.5 宽屏布局组件

宽屏布局由 `qt-page-frame` 统一组合：frame 自己挂左侧 rail、toast 与宽屏底栏；业务页面只提供内容 slot。宽屏 tabBar 仍由 `useQtTabBarSync()` 隐藏。

```text
┌────────────────────────────────────────────────────────┐
│ rail（medium: 64px；wide/desktop: 96px 图标+小字）│ 内容列（frame） │
│ 菜单（无品牌 logo，2026-10-25 用户要求去掉） │ 宽度按 kind 计算 │
├────────────────────────────────────────────────────────┤
│                 宽屏常驻 player bar（有歌曲时）           │
└────────────────────────────────────────────────────────┘
```

设置族与我的页族子页在可用内容列至少 `400 + 16 + 460px` 时进入三栏（常量 `QT_SPLIT_NAV_WIDTH / GAP / PANE_MIN` 与判据 `qtSplitActive(isWide)` 定义在 `use-qt-widths.ts`，页面与框架读同一份，不会再各算一套）：

```text
rail │ 设置总览 / 我的总览（400px，当前项高亮） │ 子页内容（右栏）
```

移动端降级为自绘的功能性「返回 + 标题」栏、主内容与底部 tab / mini player。断点统一：`compact <600`、`medium 600–899`、`wide 900–1279`、`desktop ≥1280`；`isWide = width >= 900 || (landscape && width >= 600)`。

### 6.6 多形态适配约定（竖屏手机 / 横屏 / 平板 / 车机，2026-09 定稿）

目标形态：`compact <600dp`（手机竖屏，底部 tab）、`medium 600–899dp`（仅横屏时 `isWide=true`，64px 图标 rail、单列）、`wide 900–1279dp`（96px 紧凑 rail，按可用宽决定单/双列）、`desktop ≥1280dp`（96px 紧凑 rail、允许多列与常驻底栏）。竖屏 720dp 设备必须保持 compact/medium 手机布局，不能因为历史 720 门限误进 rail。

**rpx 的残酷事实（2026-09 实测，HBuilderX alpha 5.25 / Android）**：

- `pages.json globalStyle` 的 `rpxCalcMaxDeviceWidth` / `rpxCalcBaseDeviceWidth` / `dynamicRpx` **在 uni-app x Android 运行时中未实现**（对基座 APK 的 dex 做字符串检索，无 `rpxCalcMaxDeviceWidth` / `dynamicRpx` 符号；编译产物 app-config.js 里虽然有这些键，但原生运行时不读）。保留在 pages.json 里无害，不要指望它。
- 因此 `rpx = windowWidth / 750` 恒成立：1138dp 窗口上 1rpx≈1.5dp，2560px 屏上字会大到 3 倍以上。**宽屏唯一的防御是逐节点 `-wide` px 覆盖**（§10.1 规则），新增任何会在 `isWide` 下渲染的节点都必须带 `xxx-wide` 绑定与 px 规则，否则就是下一次“面目全非”。

**宽屏导航 rail（`qt-side-nav`）**：

- 选中样式由当前路由持续驱动：当前项为中性 `surfaceMuted` 背景 + `accent` 图标和文字（2026-12-01 起不再用 `accentSoft` 粉底），非当前项显式写透明背景；设置族同样保持三者高亮。原生 `hover-class` 只改透明度，不再改 `background-color`，防止点击切路由后 hover 结束还原旧背景，造成图标仍红而底色消失。

- `qt-side-nav` 只由 `qt-page-frame` 挂载；业务页面不得自行 import。rail 恒为状态栏让位，“发现 / 我的”在 `qsn-primary` 固定顶部，工具区在 `qsn-scroll`（`scroll-view`，`flex:1`、`min-height:0`）内独立滚动，设置固定在滚动区外的底部。侧栏使用 [useQtNavScroll](<../composables/use-qt-nav-scroll.ts>) 共享会话滚动位置：固定侧栏与托管侧栏切换、返回 tab 时恢复 `scroll-top`。挂载、路由与真实音源能力列表、字号及窗口变化后测量本实例的视口、内容与当前工具；复用 `qtSelectionScrollOffset`，完整可见时不滚动，越界时仅向最近边缘移动。主入口、个人页族、无效路由、设置族仅恢复并夹住已有偏移；不改变导航高亮色、返回行为或其他选择组件的揭示策略。隐藏页面的滚动回执不写共享位置，卸载取消测量。
- [导航回归](<../../../tools/check-side-nav-reveal.mjs>) 执行完整生产 SFC、QtIcon 与真实 source/registry/font/theme/chrome/nav/workspace/reveal 模块，通过公共点击观察生命周期和 Native-host 对齐/可见边界。保留原四窗口×五档字号与当前榜单 missing-target RED；另覆盖点击已可见“我的”后“发现”被滚走的新 RED→GREEN（Host offset `0→71` 变为 `0→0`）、20 个真实 SDK 轮询/字号向量、异步能力、工具与宿主切换、fixed/docked、实例隔离与立即卸载。旧主入口 `anchor=id` 期望明确迁移为始终可见且不扰动工具滚动；工具目标仍严格验证。九组 Host/source 回归不代替 rebuilt custom-base 原生滚动、字体、SVG 和触控验收。
- 仅 `medium` 使用 64px 图标 rail；`wide` 与 `desktop` 使用 96px「图标+小字」紧凑 rail（2026-10-25 起，对齐网易云 Pad）。工具入口（搜索/每日推荐/歌单广场/排行榜/设置）在宽屏下由 `qtRailNavigate()` **就地托管**进当前 tab 页（§6.18：不新建 Activity、不往页面栈里堆页面），栈顶不是宿主页时先 `navigateBack` 回宿主再托管，深链兜底才 `navigateTo`（由全局策略设置 `animationType: none`）；窄屏保留系统整页导航，同样关闭进入和返回动画。发现/我的切 tab 统一走 `qtSwitchTab()`（鸿蒙 `reLaunch`，见下条），该 API 不接受 `animationType`，不要给它加动画参数；切 tab 保留托管工具直到目标切换成功，再关闭同一代 pane；不先退回根页、不先露出旧宿主。竖屏底栏与宽屏侧栏共用导航事务，原生请求串行且只保留最后一次点击，旧回调不能重跳或关闭新 pane。
- 全部 45 页使用 `navigationStyle: "custom"`。宽屏由 frame 省去顶部标题并留出状态栏空间；窄屏 frame 画功能性返回与标题，避免二级页失去返回路径。业务页面不再计算 rail padding。
- `qt-mini-player` 仅在非宽屏显示；宽屏统一由 `qt-player-bar` 占据 rail 右侧的常驻 64px 底栏。**全站共用一份实例状态（2026-10-24 改造，用户要求「全部页面共用一个悬浮播放器，页面返回或者进入页面不应该出现闪烁」）**：悬浮球的位置/展开/吸附侧/渲染尺寸/唱片旋转角全部收敛到 `uni_modules/qt-ui/services/mini-player-singleton.ts` 这一个模块级 store（`miniFabX/miniFabY/miniExpanded/miniEdgeSide/miniEdgeAnimating/miniRenderWidth/miniRenderHeight/miniRotateDeg` + `ensureMiniPositioned/miniSnapToNearestEdge/miniExpandFromFab/miniCollapse/onMiniWindowResize` 等 action），组件改为无状态消费者；挂载点收敛到 `qt-page-frame`（`<qt-mini-player v-if="!fullWidth" />`，全站 45 页一处生效），**业务页面一律不得再自行挂 `qt-mini-player`**（2026-10-24 起已从 10 个页面摘除）。废弃了旧的「显示权交接」协议（registerMiniPlayer/refreshMiniPlayerRoute/栈顶路由轮询）——每次 navigateTo/back 都要做一次球的消失→出现交接，交接空洞正是闪烁根源；现在被盖住的页面窗口本来就在下层、它的球不可见，转场期间新旧两页的球像素级一致地跟着页面动画运动，视觉上是同一个球；第 2 个页面起也没有「窗口尺寸不稳→重试定位」的初始化窗口期（定位状态全站共享，只有首个实例做 `ensureMiniPositioned()` 的 50ms×40 重试）。唱片旋转是全站共享的单 rAF（组件 mount 引用计数 + playing 标志驱动），换页后旋转角度连续。**注意 `position: fixed` 元素在鸿蒙上不会随页面栈被裁剪**——排查时别把下层页面残留的 fixed 层误判成当前页组件（2026-10-19 就误把榜单里「当前播放行」的大圆封面当成悬浮球查了半天）。
- **鸿蒙上 fixed 宿主里的 fixed 子节点收不到触摸，子级必须改 `absolute`**（2026-10-19 真机实测定稿，用户报「点击悬浮球无反应」）。现象：悬浮球看得见、`uitest dumpLayout` 里节点 `clickable=true`、z-index 998 也在最上层，但点它完全没反应，同一坐标下方的榜单行反而被点开（事件穿透）。根因：`.mini-player-host` 是 `position: fixed`，子级 `.fab-right` 也写 `position: fixed`——鸿蒙（uni-app x）在这种「fixed 套 fixed」下命中测试失效。**解法**：宿主保持 `fixed` 并按 `left/top` 定位，子级改 `position: absolute; left: 0; top: 0`，铺满宿主即可。**关键坑**：改 absolute 后子级的 `left/top` 必须固定为 `0`——若仍沿用宿主那套屏幕坐标（本组件原先把 `fabX/fabY` 内联到 `containerStyle`），就会在宿主偏移之上再偏移一次，球被推到屏幕外，`dumpLayout` 里该节点 `clickable` 会从 true 变 false。所以 `containerStyle` 现在只输出尺寸与圆角，位置完全由 `hostStyle` 负责，两者不要都写坐标。同一红线适用于任何「fixed 容器 + fixed 子级」的组合（`qt-playlist-picker` 的 mask/panel、`qt-action-sheet`、`qt-upgrade-popup`、`qt-notice-splash` 等），改样式时先按这条自检。

**竖屏底部导航（`qt-tab-bar`，2026-10-19 起悬浮胶囊化）**：

- 通栏 58px 改为悬浮 pill：左右各缩 20px、离地 12px、高 60px、圆角 30px，两个入口（发现 / 我的）各占一半，当前项只把图标与文字改成 accent、标签加粗到 600（2026-12-01 起去掉 accentSoft 圆角 chip 底色，chip 尺寸与热区保留；中间不放发布按钮，「暂时不需要」）。悬浮层次不用 box-shadow（可点击容器在 uni-app x Android 上会点击穿透，见 §5 红线），靠 border + tabSurface 色差与离地间隙表达。
- `qtTabBarHeightPx()` 总占位 = 普通导航 120rpx（合并底座 88rpx）+ 悬浮间距 + 窗口剩余安全区。完整系统底栏已有高度时不额外悬浮；没有底栏时，无键留 24rpx，有键或未确认留 64rpx。`QT_TAB_BAR_HEIGHT_RPX=184` 是普通导航不含安全区的最大占位，不是固定高度。
- **尺寸一律用 rpx，不写死 px**（2026-10-20 修，用户实测 720dp 模拟器报「底部tag显示太小」）：本组件只在 `!layout.isWide` 的手机档渲染，而手机档整页内容都是 rpx（随窗口宽度线性放大）。写死 px 的结果是「上面的内容巨大、底部导航还是手机大小」，在平板、折叠屏、大窗口模拟器上尤其刺眼。改用 rpx 后 375dp 手机上渲染结果与改动前逐像素一致（375/750 = 0.5，rpx 值 × 0.5 正好等于原 px 值），宽窗口上则跟整页一起放大。图标同理从 `:size="24"` 改 `48`（24rpx 在 375dp 手机上只有 12dp，正好是 28px 容器的一半 —— 那是「容器 px、图标 rpx」混排留下的老账）。
- 页面滚动区既有的 220rpx 底部内边距覆盖184rpx胶囊占位，安全区由共享布局单独按逻辑 px 核算；宽屏不渲染（v-if），rail 接管。
- **鸿蒙上不注册 tabBar，切 tab 走 `qtSwitchTab`（`reLaunch`）**（2026-10-19 真机实测定稿）。现象：点「我的」胶囊完全没反应，既没有 success 也没有 fail；更迷惑的是——加探针后发现 `uni.switchTab` **会**回调 success、`getCurrentPages()` 栈顶**也**变成了目标路由，但原生视图停在首页不动；换成 `uni.reLaunch` 到同一个 tab 页，结果一样。根因在 uni-app x 鸿蒙 runtime（`unpackage/dist/dev/app-harmony/.../@dcloudio/uni-app-x-vapor-runtime/src/main/ets/runtime/libs/uni-app-x-framework.js`）：`switchTab` 与 `reLaunch` 命中 tabBar 页时都收敛到同一个 `switchSelect()`，再往原生 Tabs 控制器 `tabBar0.appendItem()` 追加子页；而本应用每个页面都用 `uni.hideTabBar` 隐藏原生 tabBar（`use-qt-tab-bar.ts`），这套 Tabs 容器在追加第二个 tab 页时不会真正挂载子页——JS 侧状态全对，原生侧不动。**解法**：`pages.json` 的 `"tabBar"` 整块包进 `// #ifndef APP-HARMONY`（pages.json 支持条件编译，见 `uni-cli-shared/dist/json/json.js` 的 `preUVueJson`），鸿蒙上首页/我的退化成普通页面；调用点统一用 `qt-nav.ts` 的 `qtSwitchTab(url)`——鸿蒙分支 `reLaunch`、其它平台 `switchTab` 且 fail 时 `reLaunch` 兜底。**推论**：鸿蒙上 `uni.hideTabBar()` 会 reject（tabBar 不存在），`use-qt-tab-bar.ts` 已用 fail 吞掉；以后新增 tab 页必须同步改 `qtSwitchTab` 的调用点，别再直接写 `uni.switchTab`。**排查手法**：`hdc shell uitest dumpLayout -p /data/local/tmp/tree.json` 能导出真实的 ArkUI 无障碍树（含 bounds/clickable/hitTestBehavior），uni-app x 的自绘视图也在里面（但**不含文本**，中文关键字搜不到，只能看结构与坐标）；`uinput -T -c x y` 的坐标就是截图坐标（1:1，无状态栏偏移），可用来做命中测试。

**JS 侧尺寸换算（`qtRpx`）**：

- 脚本里不要写 `windowWidth / 750 * n`；用 `qtRpx(n)`（use-qt-layout.ts）。**它的口径必须与 CSS 的 rpx 逐位一致**：uni-app x 的 rpx 一律按 `windowWidth / 750` 折算，没有任何封顶。
- **不要指望 `pages.json` 的 `rpxCalcMaxDeviceWidth` / `rpxCalcBaseDeviceWidth`**（2026-10-20 实证）：官方 schema `pagesSchemaUniAppx.json` 对这两个键标的是 `uniPlatform.app.android.unixVer: "x"`、`harmony` 同样 `"x"` —— 即 uni-app x **完全不支持**（只有 vue 版 uni-app 支持）。`pages.json` 里那两行是无效配置。
- **曾经的错**：`qtRpx` 一度按「窗口 >500dp 后 CSS rpx 按 375 基准封顶」折算，即 `n * (win>500 ? 375 : win) / 750`，注释还写着「JS 若仍按 windowWidth/750 会大 2-3 倍」。方向恰好相反 —— 720dp 模拟器实测：`.home-bell` 的 `68rpx` 渲染成 96px = 64dp（= 68 × 720/750 × 1.5），而 `qtRpx(68)` 只给 34px。于是所有「JS 算容器 px + CSS 里放 rpx 内容」的地方，容器只有内容的一半大。用户报的五条症状同源：为你整理的卡名溢出 rail、推荐歌单封面被裁、悬浮球 60px 容器里塞 115px 内圈、页面标题与 TabBar 显得极小（后两条是写死 px 的 chrome 不随窗口放大）。
- 判据：**任何一处「JS 算 px + CSS 用 rpx」混排的布局，都要求这两套换算同源**。写之前可以用「该尺寸在 375dp 手机上应该是多少 px」反推 rpx 值（× 2），比直接写 px 安全。
- `qt-icon` 的 `size` 在 `isWide` 时单位从 rpx 切换为 px（组件内部处理），所以模板里 `:size="layout.isWide ? 16 : 30"` 是推荐写法。
- **手机档整页写死 px 的页面/弹层一律改成「base rpx + `-wide` px」成对写**（2026-10-21，同 §6.6 tab-bar 那条的同源补充）：`pages/equalizer/index` 与 `qt-playlist-picker` 原来通篇只有 px（0 处 rpx），在 720dp 窗口上正文 14px 只有 14dp，而同屏其他页面 26rpx ≈ 25dp —— 又是「字体太小」。换算规则固定：**base 取「375dp 手机上原来那个 px 值 × 2」写成 rpx**（375/750 = 0.5，标准档渲染逐像素不变），`-wide` 保留原 px。验收靠 `tools/verify-font-scale-args.mjs`（`qtFontDual(B,W)` 要求 base class rpx == B、`-wide` class px == W）。两个附带发现：① `pages/equalizer` 的 `card-wide` / `head-row-wide` / `chips-wide` 三个类被 `:class` 引用但 `<style>` 里根本不存在（宽屏一直吃到手机档的 16px/18px），本次补齐；② `qt-playlist-picker` 的 `panelStyle` 早就用 `screenW / 750` 算面板宽（rpx 口径），而面板内字号是 px —— 这类「JS 按 rpx 算容器 + CSS 写死 px 内容」的混排正是 §6.6「两套换算必须同源」那条的反例，改后 `Math.min(screenW - marginX, maxW)` 的 `marginX`/`maxW`/`anchorTop` 偏移也一起按 `layout.isWide` 分支。

- **同类缺陷用 `tools/audit-px-units.mjs` 兜底，已进 `npm run check` 门禁**（2026-10-21 全仓清扫）：人工只找得到「整页写死 px」的显眼样本，漏掉的是「某个 `-wide` 类被模板引用、`<style>` 里却没定义」这类静默失效。脚本用 `@vue/compiler-sfc` 的 `parse()` 取模板 + 手写 `styleRules()` 取样式，对每条 `font-size: Npx` 找模板使用点，沿祖先链累积判断该节点是否「只可能出现在宽屏」，分四段报告：**A** 手机档会吃到 px（真缺陷）、**B** `-wide` 被 `:class` 引用但无定义（宽屏静默失效）、**D** `-wide` 有定义但模板从不引用（宽屏拿不到覆盖，base 的 rpx 顶上来）、**C** class 里的 px 已被内联 `qtFont*` 覆盖（死代码，仅提示）。`--strict` 模式下 A/B/D 任一非空即 exit 1。清扫结果（改动前 → 改动后）：A 2→0（剩下的 2 类是 `qt-batch-bar` 的 column 档，只在 `layout="column"` 时渲染且调用方都在宽屏左栏，已写成脚本内 `WHITELIST` 并注明理由）、B 15→0、D 43→0、C 33→28。B 段的修法几乎都是**删绑定而不是补样式**——那些 base 类只含 flex/position、没有任何 rpx 尺寸，宽屏变体本来就不必要。D 段 43 类里 32 类是页面迁到组件（`qt-feedback-card` / `qt-notice-card`）后遗留的整组死代码，base 与 `-wide` 一起删。**D 段最后一条 `qt-notice-splash` 的 `.nts-content-wide` 选择删规则而不是补绑定**：模板 :12 的内联 `:style` 已覆盖 `margin-top`，只剩 `margin-bottom:2px` 差异，补绑定会与内联打架，删规则并把 `margin-bottom:2px` 并进内联分支更干净。判据：**能被内联覆盖的尺寸就不要在 class 里留第二份**，否则「改了内联没改 class」的改动会静默不生效。

**页面骨架模式**：

- 首页 / 我的等 tab 页：只使用 `qt-page-frame width-kind="grid"`；frame 统一挂 rail，页面不再自行挂 `QtSideNav` 或写 rail padding。首页宽屏仍是 rail | 主列（feature + 推荐歌单网格 + 新歌） | 300px Trending 侧栏；主列可用宽不足时右栏内容下移。歌单网格列数由 `qtColumnCount()` 和真实内宽计算，禁止靠 flex-wrap 或历史固定列数。
- **首页头部不再有品牌块**（2026-10 用户定稿：「把首页最上面的轻听那一块内容全部删了吧，顺序换成音源-搜索-通知，否则显得太拥挤了」）：`.home-brand`（logo + 「轻听」+「你的私人音乐台」）连同它的 4 条 `*-wide` 覆盖一并删除，头部一行只剩三个控件，顺序 `SourceSwitcher`、搜索、通知（竖屏与宽屏同一顺序）。`.home-source` 的 `margin-left` 随之一并删掉——它成了行首，再留 12rpx 就比页面左右内边距多缩进一截。首页与 rail 均不再显示品牌（2026-10-25 用户要求去掉 rail 左上角 logo）。
- **今日精选 hero 用歌单封面当底图**（2026-10 用户要求「把首页这个背景改为整个歌单的图片，可以适当裁剪然后背景颜色」）：竖屏 `.portrait-hero` 内最前面加两层绝对定位满铺兄弟节点——`<image class="hero-bg" mode="aspectFill">`（`playlists[0].picUrl`）+ `.hero-scrim`（`background-color: theme.skin.mediaScrim`，即 `rgba(0,0,0,0.52)`，与播放页底图遮罩同一个 token；换皮肤时一起变）。`heroStyle` 的 accent 底色 + 135° 渐变保留，作为封面未到货/加载失败时的兜底，也是图片透明区的垫底。两层各自写 `border-radius: 28rpx`（与卡片同值）：原生端绝对定位子节点不一定被父级 `overflow:hidden` 的圆角裁掉。**卡内不再放 `.hero-art` 缩略图**（2026-10 用户「右边这个图片不需要」）：底图就是同一张封面，再摆一个方块只是重复；hero 内的封面骨架块（`.hero-art-skel`）与 `QtSkeleton` 导入一并删掉，首屏未到货时靠 `heroStyle` 的 accent 底 + 文案占位撑住卡片。宽屏 `.wide-feature` 的 `.wide-feature-cover` 是另一套布局（不是满铺底图），保留，但图片同样走 `featuredPicUrl`。**底图铺满要「外层 view 四边 0 + image 100%×100%」两层**（2026-10 两次踩坑后的定稿；用户原话「这样太怪了，还是之前的一个容器，不要分成两个」与「每日推荐上面那个立即播放的背景图片没有占满整个屏幕」）：`<image>` 自己写绝对定位四边 0 不生效——`right: 0` 让底图只拿到行内剩余宽度（770 宽窗口实测约 518px），卡片右侧露一条 accent 底色（`#793032`，正是 accent `#ff6268` 被 `mediaScrim` 压掉 48% 的结果；顺带可用它反推皮肤 accent），整卡看着像被劈成两张；退一步改成「只写 left/top/bottom + 内联 px 宽度（`heroBgWidth = Math.round(win - win * 48 / 750)`）」只修好了横向，**纵向 `bottom: 0` 对 image 同样不生效**，高度退化成按宽高比推出来的方图（约 330px），「立即播放」那一带约 100px 露出被遮罩压暗的 accent 底色——这就是用户报的「背景图片没有占满整个屏幕」。定稿写法：外面套一层 `<view class="hero-bg-wrap">` 用四边 0 拉伸（view 的拉伸是可靠的，`.hero-scrim` 一直就是这么铺满的），`<image class="hero-bg">` 在外层里写 `width: 100%; height: 100%`，与 `pages/theme` 的 `.wallpaper-image`、`qt-page-frame` 的 `.qt-page-frame-wallpaper` 同源。结论一句话：**image 的绝对定位只认「左上 + 显式宽高」，不认 right/bottom 拉伸；要拉伸就套一层 view**。宽屏 `.wide-feature-bg` 一直是 `width/height:100%` 的写法所以没踩到。注意换算不能用 `qtRpx`：它在宽窗口按 375 基准折算，48rpx 会算成 24px、比真实卡宽差 25px。
- **今日精选每次加载随机挑一个歌单**（2026-10 用户「首页这个容器展示从下面推荐歌单里面随机选择一个，不要只选择第一个」）：`featuredIndex` 是 `ref<number>`，`featuredName` / `featuredPicUrl` / `playFeatured` 三处都读它（取不到时回落到 0）；随机只在推荐数据到货那一刻抽一次（`load()` 的 `recsTask` 里 `playlists.value = recs` 之后调 `pickFeatured(recs)`），抽取范围取 `Math.min(10, list.length)`——与下方歌单架 `playlists.slice(0, 10)` 同一区间，避免 hero 抽到架子上看不到的歌单。**不能写成 computed 里现抽**——否则每次重算（滚动、主题切换、任意响应式依赖变动）都会换一个歌单，封面、标题、点击目标会各跳各的。换源/重拉时 `pickFeatured` 重新抽并自然收敛到新数组范围，`ensureLoad` 清空 `playlists` 后 `featuredIndex` 无需手动复位。**「一次加载只抽一次」要靠两层保证**（2026-10 用户报「首页这条会加载两次不一样的」）：① `ensureLoad()` 必须先 `ensureLocalStateRestored()` 再比对 `packsFingerprint()`——冷启动时本地包态是异步从磁盘恢复的，恢复前指纹恒为空态，紧随 `onMounted` 的 `onShow` 会误判「包变了」而再拉一整轮（推荐数据到货两次 → hero 当场换一张）；② `pickFeatured` 记住「音源 + 抽中的歌单 id」（`featuredSource` / `featuredId`），同一音源下那个歌单还在前 10 里就直接沿用、不重抽（推荐走 `music-api` 的 60s 短缓存，重拉常拿到同一份列表，内容没变就不该换 hero），换源或它掉出前 10 才重抽。不要用「关掉 onShow 的 ensureLoad」代替——那会失去包变更/回前台的兜底。
- **「我的」页三块卡必须同宽**（2026-10 用户反馈「上面用户信息框和下面的宽度不一致」）：竖屏统一 `24rpx` 侧边距 + `24rpx` 圆角（`.profile` / `.tiles` / `.group` 三块都走这套），宽屏统一 `16px`。`.profile` 早期是「上直角下圆角」的通栏卡（没有侧边距、圆角 `0 0 28rpx 28rpx`），整卡比下面两张宽 48rpx；改宽度时圆角要一起改成四角 `24rpx`，否则方角卡片浮在页面里会显得残缺。内容左边距靠「卡片侧边距 + 卡片内边距」对齐（24 + 32 = 56rpx，与分组卡的 `padding: 0 32rpx` 一致）。三块卡与全部业务（头像/昵称/签到/计数/跳转）2026-10-19 起移入 `components/qt-profile-overview`：宽屏三栏下同一份总览还渲染在我的族子页中栏，两处实时数据必须同源，抄两份必然漂移。中栏变体（`inPane`）恒单列、隐藏行尾摘要与箭头、行高 52px（与设置中栏同规格），当前项高亮 accentSoft 底色 + 标题 accent 色。
- **听歌报告页（`pages/stats/index.uvue`）按「报告」排版**（2026-10 用户「把听歌报告页面美化一下，类似于这种」+「把 top5 歌曲，top5 歌手，top5 音源都展示出来，在一排，可以左右滑动」+「不是年度报告，就是听歌报告」）：① hero 用「最常播放那首的封面」当满铺底图 + `rgba(8,11,20,0.54)` 遮罩 + 白字，没有播放记录时退回 `skin.accent` 纯色卡；底图同样必须内联 `width`（`<image>` 的 `right:0` 在 app-uvue 不生效，见 §今日精选那条），文字外面包一层 `position: relative` 的 `.hero-body`；封面仅保留报告标题与功能入口，移除品牌标语和光斑。② 数据带是一排四格（`flex:1` 均分，**不要用 `width:50%` + padding**——app-uvue 没有全局 `box-sizing: border-box`，百分比宽度再叠内边距会溢出换行，旧版只能靠 `width:48%` 硬凑）。③ Top 5 歌曲 / 歌手 / 音源三张卡排成一行横向 `scroll-view`：卡宽 `topCardWidth`、行宽 `topRowWidth`、容器高 `topRowHeightPx` 三个都必须是脚本算好的 px（横向 scroll-view 在原生端不会按内容撑高，也不认百分比），竖屏卡宽 = 一屏内宽减 `52rpx`（露出下一张的头提示可滑）、宽屏卡片最小 300px，小横屏仍可横滑，大窗口三张并排，内容列限制为 `min(窗口宽, 1360)`；`.top-scroll` 要 `flex-grow: 0; flex-shrink: 0` 才不会被父级 flex 压扁。④ 新增独立的 `stores/listen-stats.ts` 报告存档，按 `platform:id` 保留歌曲元数据、起播次数和实际播放秒数，不受最近播放历史的长度上限影响；歌手/音源 Top 5 按起播次数加权。旧次数首次迁入，旧时长不补算；收藏歌曲仍读取本地歌单。累计播放时长单独成卡，未播完也只计实际秒数；原生进度增量受墙钟上限约束，暂停、缓冲、倒退、拖动冻结窗口和切歌基准不计入，不虚构完播率或活跃天数。⑤ Android 存档位于系统公共下载目录的 `QtMusic/listen-stats.json`，每 5 秒以及暂停/退后台时保存；同目录临时写入后改名替换。未授权「所有文件访问」或公共写入失败时用私有存储兜底，报告页明确展示状态并可进入权限页；授权后合并并迁出兜底。待合并增量跨重启保留，清空用时间标记防止旧存档复活。重装后重新授权可读回公共存档。旧 Android 自定义基座可能没有 `publicDataDir` 代理导出，服务通过复制插件命名空间做可选能力检测，缺少接口时返回空路径并保留私有兜底；说明面板提示更新基座及卸载丢失风险。不要命名导入该可选接口，否则旧基座在编译期就失败；更新原生基座后才能启用公共存档。⑥ 播放时尝试当前平台的歌手接口并按名字缓存头像 URL，平台失败不影响播放，换平台仍可补取；报告页补查已有 Top 5，图片缺失或加载失败才用首字占位。音源使用 `static/source/` 中随应用打包的五个平台真实图标，来源见该目录 README，未知或本地音源用通用图标。⑦ 删除底部「感谢每一首歌」卡。名次前三用 `skin.accent`、其余用 `skin.textSubtle`，全部走 `qtFontDual(base, widePx)` 内联，不写死颜色；时长数字行用原生支持的 `align-items:flex-end`，不能用 `baseline`。
- **听歌报告交互**：三个 Top 5 的「全部」入口打开完整排行，条目点击打开歌曲/歌手/音源详情。业务弹层 `qt-listen-detail` 竖屏为 88% 窗口高度的底部面板，宽屏为最大 560px 的右侧抽屉；使用 `useQtLayout`、主题色和 `qtFontDual`。详情展示次数、实际时长、播放占比；歌曲另含歌手/专辑/音源和播放操作，歌手/音源显示相关歌曲。完整排行及相关歌曲支持次数/时长排序，每批 50 项。聚合函数统一在 `services/listen-report.ts`，平台歌曲以 `platform:id` 区分，歌手按原署名归并；空记录不参与排行。头部「统计说明」承载计数口径、旧时长不补算、公共路径及权限入口，主页面只保留简短存档状态。所有播放操作均为显式点击，打开详情不触发播放。
- 歌单详情：宽屏左右布局（左 272px 歌单信息卡 + 右歌曲列表），竖屏保持上下堆叠；frame maxWidth 宽屏 1080 / 竖屏 860。
- **首页精选卡操作行（2026-11-07）**：宽屏“打开歌单 / 更多歌单”统一为 44px 高，主按钮仅横向 padding、22px 圆角；父行不收缩，两按钮垂直居中，窄窗大字时允许自然换行。避免原先主按钮 `min-height:40px` 与 `padding:8px 16px` 的实际高度超过原生 flex-wrap 行高而被裁切。竖屏入口及两项导航行为不变。
- **歌曲排序（2026-12-13）** 歌单详情、歌手、每日新歌和每日推荐共用 `qt-sort-panel`。两列等宽的 `QtOption` 展示默认顺序、歌曲名、专辑名和歌手名，图标与文字同步标红。选中字段后，在分隔线下显示带箭头的正序和倒序。`QtSheet` 按行数估算正文首帧高度。点选立即生效并保持面板打开，切换字段保留方向。点击默认顺序或再次点击当前字段时，恢复列表原始顺序并重置方向。
- **歌单详情排序入口两级化（2026-10-24，用户要求；同日再改为两行面板）**：右上三点由横排 `more` 改竖排 `more-vert`（图标新增在 `services/icons.ts`）；三点菜单只有「更改歌曲排序方式」一项，点它才弹排序面板（窄屏标题栏与宽屏左栏 `.whero-tools` 同语义；2026-10-24 用户进一步要求**去掉中间菜单层**：三点第一次点击直接弹出排序面板，面板开着时再点一次关闭——三页统一的 `toggleSortPanel()`）。排序弹窗首版是 7 行组合行（qt-action-sheet + `action.color` accent 标记 + 按下标映射），2026-10-24 用户改为**两行面板 `qt-sort-panel`**（`uni_modules/qt-ui/components/qt-sort-panel/qt-sort-panel.uvue`，歌单详情 / 每日新歌 / 每日推荐三页共用）：第一行「排序方式」三枚单选 chip（按歌曲名 / 按专辑名 / 按歌手名，再点一次取消勾选），第二行「方向」正序 / 倒序（未选排序方式时置灰不可点），**全不勾 = 默认顺序**；选中即生效不关面板（页面回调内先回顶再换血）。倒序实现 = 升序排完 `reverse()`（主键+歌名兜底已是全序）。弹层结构三个实证雷区（2026-10-24 真机截图逐个排出来的）：① **组件根节点必须自己就是全屏 fixed 蒙层**（`position:fixed` 四边贴满 + `justify-content:flex-end` 推面板到底 + `z-index:999`，qt-action-sheet 配方）——根是零尺寸普通视图、子节点 fixed/absolute 挂出去时，命中测试按零尺寸根算，「点击穿透到底下列表」（点胶囊把歌播了）且 chips 容器宽度量错挤成两行；② **蒙层色用带透明度的 `skin.scrim`，不要 `opacity` 动画**——面板是蒙层子节点，opacity 合成组把整个面板一起变半透明（列表从面板底下透出来）；③ **模板插值里不要 `Map[key]` 方括号查表**——UTS 运行时取不到值渲染成空（三枚排序胶囊只剩空底），标签走函数 if 查表。`pages/ai-providers/index.uvue` 的编辑弹层同配方（fixed 蒙层 + scrim 色）。
- **详情页一套模板（2026-10-22 收口）**：`pages/playlist`（歌单 / 专辑 / 排行榜三种 `type`）与 `pages/artist`（歌手）共用同一套结构——`<qt-page-frame width-kind="detail">` + 宽屏左栏 `.wide-left` 内 `.whero` 信息卡（封面 / 标题 / 简介 / 数量 / `.whero-actions` 操作区）+ 右栏 `list-view`，竖屏 `.hero` 卡片 + 吸顶 `.list-head` + `qt-song-row-lite` 行。差异只有三处：① 歌单页多一颗收藏红心（`canSavePlaylist`，用户要求「只有歌单详情页面可以进行收藏」），歌手页/专辑/排行榜都没有；② 歌单页多一条 `v-if="type == 'album'"` 的数量行；③ 歌手页是分页全量拉取（`ARTIST_PAGE_SIZE=30` / `maxPages:60`），保留底部进度行与「已加载全部 N 首」，歌单页一次拉全没有分页。**没有独立的 album / chart 页**——专辑与排行榜都是 `pages/playlist` 的 `type` 分支，改模板时不用另找文件。
- **列表页卡片的间距只能挂在 `list-item` 的 `padding` 上**（2026-10 用户报「公告栏显示有问题」）：`list-item` 不支持 `margin`。消息中心 `.n-item` 原本写 `margin: 20rpx 24rpx 0`，实机表现是「左边距生效、右边距和行距全丢」——卡片右侧顶到屏幕边、上下两卡黏成一片（截图上卡 1 在 y=131..340、卡 2 在 y=346..483，左内边距 26px 约合 24rpx，右边缘却到了屏宽 769）。正确写法与 `pages/download` 一致：`.n-row { padding: 20rpx 24rpx 0; flex-direction: row; align-items: stretch; }` 挂在 `list-item` 上，卡面（背景/描边/圆角/内边距）挪进里层 `.n-item { flex: 1; ... }`，宽屏同步 `.n-row-wide { padding: 14px 24px 0; }`。
- **同一张卡上的状态类与深色类不能互相嵌套**：消息中心原本写 `:class="item.read ? 'n-item-read' : (themeStore.dark ? 'n-item-dark' : '')"`，已读项在深色模式下永远拿不到 `n-item-dark`，半透明白卡面直接垫在深色页底上（实测卡面 `#7d7e81`），深色文字糊成一片。状态类与主题类必须是同级独立项：`[[item.read ? 'n-item-read' : ''], [themeStore.dark ? 'n-item-dark' : ''], [layout.isWide ? 'n-item-wide' : '']]`。
- **页面文字颜色优先用 `themeStore.skin.*` 内联绑定，而不是写死一组 `*-dark` 覆盖**：消息中心原来标题 `#191d26`、正文 `#596173`、时间与工具条 `#6b7385` 全是浅色写死值，深色模式只能靠 `-dark` 类一条条补，漏一条就是黑字黑底。现改为 `('color:' + themeStore.skin.text + ';') + qtFontDual(...)`（标题 `text`、正文 `textMuted`、时间 `textSubtle`，深浅次序与原值一致），换皮肤时一起变，与 `pages/download`、`pages/home`、`pages/profile` 的最新写法统一。骨架屏 `qt-skeleton-list` 的 `.qt-skl-nrow-notice` 用普通 `view` 撑行、`margin` 本就生效，且「24rpx 内缩 + 22rpx 内边距 + 20rpx 间距」与真实行一致（2026-10-22 卡片压缩时已同步，原来是 28rpx）。
- **两列切分层 `.pair` 必须在单列时也占满行宽**（2026-10-19 用户报消息中心「公告信息的宽度不一致」）：`useQtSongColumns` 的 `cellStyle` 单列时留空（注释说「单列走原布局的 flex:1」），但消息中心的 `.n-row`（list-item）是 `flex-direction: row` —— 行容器是横向主轴，中间层 `.pair` 不写 `flex: 1` 就会**按内容收缩**：卡片各宽各的（标题长的更宽）、时间戳被推出屏幕被裁。`history` / `local` / `feedback` 的行容器都是默认 `column`（`.pair` 落在交叉轴、被默认 `stretch` 拉满），所以只有消息中心中招。规则：**list-item 为 `row` 方向时，唯一的 `.pair` 子层必须 `flex: 1`**；两列不受影响（格子宽由脚本定宽内联下发）。
- **消息中心卡片压成单行：只留标题，不显示正文预览与时间**（2026-10-22 用户看到上一版截图说「好丑啊，不行就只展示标题，一行就行，也不要展示日期时间了」）：上一版卡片是「图标方块 + 类型标签 + 置顶徽标 + 标题 / 第二行正文 + 右侧时间」，两条卡并排时左栏是标签、右栏是时间，中间夹着长短不一的正文，视觉上碎成三块。改成**单行结构**：`qt-notice-card.uvue` 模板只留 `图标 → 类型标签 → 标题(flex:1, max-lines=1) → 置顶徽标 → 箭头`，删掉 `.n-bottom`（原正文行容器）、`.n-content`、`.n-time` 与整套 `contentHeightPx` 定高脚本（单行天然等高，不再需要按 `fontScale` 算高度）；`.n-item` padding 由 `22rpx 24rpx` 收到 `18rpx 24rpx`（宽屏 `12px 16px`），图标 `72rpx→56rpx`（宽屏 `44px→36px`）。同时 **`「公告」类型标签由宿主省略**（`pages/notice/list/index.uvue` 的 `cardType()` 对 `announce` 返回空串，组件 `v-if="typeText.length > 0"` 整块不渲染）——消息中心九成是公告，挂个灰标签纯属重复；反馈/需求是少数派且去向不同，标签保留。`pages/notice/list/index.uvue` 里随之删掉 `cardContent()` / `cardTime()` / `formatTime()` 与 `stripHtml` 的 import，`QtNoticeCard` 的 props 精简为 `title/typeText/typeColor/read/top`。骨架 `qt-skeleton-list` 的 notice 档同步只留一条文字线（删 `.qt-skl-nl2*`），内边距与图标尺寸对齐新卡。

- **消息中心每条通知必须等高**（2026-10-20 用户报「qt-uniappx的通知页面每个通知的高度不一样」；**2026-10-22 卡片压成单行后已不需要定高，本条留作历史与约束依据**）：卡片高度原先完全由内容撑，正文 `max-lines="2"` 只封顶不封底 —— 正文一行就矮一行、两行就高一行，这是高度不齐的**唯一**来源（标题已 `max-lines="1"`，图标是定宽方块，类型标签/置顶徽标/时间戳都在同一个 `.n-top` 行里）。修法：`qt-notice-card.uvue` 把正文包进一个定高行容器 `.n-bottom`（2026-10-22 前叫 `.n-content-box`），高度取 `:style="'height:' + contentHeightPx + 'px;'"`，`contentHeightPx = Math.ceil(字号px × 1.5) × CONTENT_LINES`（`CONTENT_LINES` 2026-10-22 由 2 改成 1，见下一条）。**不能在 `.n-item` 上写 min-height**，也不能把 `line-height` 换成固定 px 了事 —— `use-qt-song-columns` 的硬约束写着「list-item 靠行高预估总高，min-height 会让虚拟滚动抖动」，且正文字号是 `qtFontDual(25, 14)` 会乘 `fontScale.scale`（用户切「很大」1.5x 时行高一起放大，写死高度会把第二行裁掉）。所以高度必须在脚本里按 `基准字号 × fontScale.scale × line-height` 算，窄屏再乘 `layout.windowWidth / 750` 做 rpx→px 换算，与 `qt-segmented.uvue:84` 的 `rowHeightPx` 同构；`.n-content` 的 `line-height: 1.5` 改了两处必须同步（组件里有注释）。间距 `margin-top` 要写在占位盒上而非内层 `<text>` 上，写在 text 上文字会从盒子里往下溢、高度就不准了。
- **消息中心卡片再压缩一轮（2026-10-22 用户要求「高度可以少一点，日期只显示月日就行，正文和标题中间不需要一个空行，且需要把标题显示完整」）—— 本轮的「正文与时间同行」布局当天晚些时候已被上一条「压成单行」取代，此处保留记录理由与实测数据**：四件事一起做。① **时间戳从标题行挪到正文行右端**（`.n-top` 只剩类型标签 + 置顶徽标 + 标题）——原布局里 `.n-top` 是 `justify-content: space-between`，时间戳占着行尾宽度，标题 `flex: 1` 只剩「卡宽 − 图标 − 时间」，「Windows版本_更新公告」这种长标题就被 `max-lines="1"` 截断；挪走后标题拿到整行宽度，「显示完整」靠的是腾出空间而不是放开行数。② **正文与时间同行**：新容器 `.n-bottom`（`flex-direction: row; align-items: center`）= `.n-content`（`flex: 1`，`max-lines="1"`）+ `.n-time`（`flex-shrink: 0`），定高 `contentHeightPx` 从这一行上取。③ **`CONTENT_LINES` 2 → 1**：原来按两行定高，公告正文多半只有一句，第二行区域就成了标题与正文之间的「空行」（实测标题带 y=173..206、正文带 y=276..301，中间空 70 截图 px ≈ 116 设备 px），用户报的「不需要一个空行」就是它；改一行后既有内容都不裁也没有空白行。④ **`.n-item` 纵向内边距 28rpx → 22rpx**（宽屏 `20px` → `16px`）、`.n-bottom` 的 `margin-top` 8rpx（宽屏 5px）——配合 ③ 整卡矮了约四成。⑤ **日期只到月日**：`pages/notice/list/index.uvue` 的 `formatTime()` 从 `substring(5, 16)`（「10-08 15:06」）改成 `substring(5, 10)`（「10-08」）。骨架 `qt-skeleton-list` 的 notice 档同步收窄（`.qt-skl-nrow-notice` padding 22rpx / `-wide` 16px、`.qt-skl-nl2-notice` margin-top 8rpx / `-wide` 5px），否则加载态与真实态高度差一截。
- **富文本正文的颜色要按主题收编，不能让公告 HTML 里写死的浅色主题色直接上屏**（2026-10 用户报「公告详情也需要适配一下」）：服务端公告正文由富文本编辑器产出，正文 `<p style="color:#333333">`、各级标题 `<h3 ... color:#1f2329>` 都写死浅色配色，深色主题下落在卡片底（`skin.surface` 合成后的 `#20222b`）上对比度不到 1.5:1。实测用户截图里 `#1f2329` 像素成带出现在 y 349..377 / 559..580 / 838..859 / 1120..1139，正是 h2 + 3 个 h3 的位置——标题是「渲染了但看不见」，不是没渲染。修法在 `qt-rich-text` 收口：`runStyle` 逐 run 都写 `color`（app-uvue 文字样式不继承，段落 `<text>` 上的内联 `color` 传不到嵌套的 run `<text>`），且作者色先过 `isNeutralColor`——RGB 三通道极差 < 18（`#333333` / `#1f2329` / `#191d26` / `#ffffff` 一类编辑器默认正文色）或彩度（极差/最大值）< 0.35（`#666666`、应用调色板里的 `#6b7385` / `#737b8e` 一类带色灰）判为中性色，回落到 `props.color`；有彩度的原样保留（链接 `#1a73e8` 彩度 0.89、警示红橙 0.69/0.91）。页面自身的标题/时间/空态同理走 `themeStore.skin.text|textSubtle|textMuted` 内联（公告详情原来写死 `#191d26`/`#6b7385`，深色下标题与页底 `#15171d` 对比度只有 1.2:1）。公告弹窗 `qt-notice-splash`、更新弹窗 `qt-upgrade-popup` 仍是一整块浅色写死的白卡，它们传的 `props.color` 是 `#596173`，本次改动只会让它们的正文比原来（框架默认近黑色）更贴合各自的卡面，不会变差。
- **富文本里作者写死的 `font-size` 必须折回 rpx 再上屏，否则标题层级会翻过来**（2026-10-22 用户报「为什么公共详情的字体这么小」）：公告正文由富文本编辑器产出，`<h2>` 写死 `font-size:20px`、`<h3>` 写死 `font-size:16px`。原实现在 `runStyle` 里把 `r.fontSize` **原样以 px 拼进 run 的 `:style`**，而 run 嵌在段落容器 `<text :style="paraStyle(b)">` 内部 —— 内联样式优先级更高，容器算好的 rpx 字号被直接盖掉：770 宽窗口下正文走 `props.fontSize` 的 26rpx（≈26.7px），h3 却只有 16px、h2 只有 20px，**小标题比正文还小**（截图逐字实测：h2 汉字高 34-46px、正文 20-22px、h3 仅 13-17px），用户感知就是「正文小 + 层级乱」。修法三处：① 新增 `authorRpx(raw, base)` —— 作者写的 `rpx` 原样用；写 `px` 的按「相对网页正文 14px 的倍数」换算（`(base * n) / WEB_BODY_PX`，`WEB_BODY_PX = 14`），即 20px → base×1.43、16px → base×1.14、不写字号就是 base，夹在 12–72rpx。**不能用「1px = 2rpx」的硬折算**：`props.fontSize` 是 rpx（竖屏 750rpx = 窗口宽），366dp 机器上 26rpx 只有约 12.7dp，而作者写的是绝对 dp，两者不同源，硬折算会让标题在小屏上反而不够大；② 新增 `blockAuthorRpx(b, base)` 取该块所有 run 里 `authorRpx` 的最大值；③ `paraStyle`/`liStyle` 先看块级作者字号（有就整块用、不再叠加 `headingDelta`），`runStyle` 里改成 `"font-size:" + scaledSize(authored) + (isWide ? "px;" : "rpx;")`。这样作者的相对层级（h2 > h3 > 正文）保留，同时**统一经过 `scaledSize`**，宽屏 0.7 折算与 `fontScale.scale`（设置页「文字大小」）都对富文本生效。另外**长文阅读页（公告详情）的 `:font-size` 基准抬到 30rpx**（其余三个弹层调用点仍 26rpx）：26rpx 在 366dp 机器上只有约 12.7dp，抬基准后标题随倍数一起等比放大，不用逐条改公告内容。
- 表单/阅读类子页维持 §10 的限宽模式。
- **子页不重复导航栏标题**（2026-09 用户定稿「通用的，把红色方框里的歌单广场删掉」）：原生导航栏已显示 `navigationBarTitleText`，页内不得再放同名大标题（歌单广场/最近播放/MV 的 `.title`、排行榜页头整块已删）。页头只保留有信息量的部分：计数/副标题（最近播放的「共 N 首」）、右侧操作（MV 的音源切换）、筛选 tag（排行榜音源 segmented）。播放器/<MV 播放>这类 `navigationStyle: custom` 页面的自绘导航不算重复。
- **排行榜 QQ 音乐式榜单卡 + 音源 tab 进标题栏（2026-10-24 用户「把排行榜换成这种展示，tag 放到标题栏，内容展示前几首歌曲」，参照 QQ 音乐截图）**：`pages/chart` 整页重排——① **音源 segmented 移出页头**，改走 `qt-page-frame` 新能力：`headerChipTexts` 非空时非搜索态标题栏的 `.qt-page-frame-mid` 改画**可横滑的药丸行**（`.qt-page-frame-chip-row`，复用搜索态的 chip 样式），此时标题让位不画（返回键 + N 个药丸放不下再放标题）；药丸行实际是**文字 tab**（用户定稿，QQ 音乐那种：容器无底无框内联 `background-color:transparent;border-width:0`，`barChipTextStyle()` 给文字上色——选中 = 主题色 + 600 加粗，未选中 = `textMuted`，字号走 `qtFont(30)`；搜索框里的药丸仍是药丸样式，两套外观）；药丸行是**可横滑 scroll-view，宽度必须由脚本实测后显式给 px**（`measureChipRow()`：`flex:1` 在标题栏这种自适应宽容器里解析不出，实测整条 0 宽；且 scroll-view 默认 `flex-direction: column`，必须显式改 `row` 否则药丸竖着摞只露出第一颗），并在选中项变化/旋转后把选中药丸滚到行中央（`centerActiveChip()` 用 selectAll 的药丸矩形算中心偏移，用户手动滑过的偏移由 `@scroll` 记进普通变量做基准、不回写 ref 免得跟用户抢滚动）。页面传 `:header-chip-actives` + `@headerChipTap` 完成选中。② **内容由「单行榜单条目」换成 QQ 式榜单卡** `.rank-card`：卡头 = 榜单名 + 右侧「共 N 首」（N 取自该卡 `chartDetail` 的全量条数，用户定稿替换掉原来的榜单描述长文案）；卡身 = 左侧 148rpx 封面（半透明遮罩 + play 图标，点它进榜单详情）+ 右侧**前三名**（序号 + 「歌名 - 歌手」，点行 `playUrl → player.playSingle` 直接播）。③ **前三名逐卡异步取**：每卡一次 `musicApi.chartDetail`（全量接口，取前 3 条 + 总数），并发 3 个排队，结果按「平台:id@包态指纹」缓存（切音源/回来不重发），固定渲染 3 行、未到画 `···` 占位避免卡高跳动。④ 宽屏 `qtColumnCount(inner, 380, 12, 3)` 最多 3 列（卡比旧条目宽），其余沿用实测 scroll-view 宽 + 显式 px 卡宽的老机制。⑦ **切音源 tab = 页内切换，配方「先回顶、再整组换数据」**（2026-10-24 三度定稿）：先试过四种页内做法全被真机否决（keyed v-for 整组换、卸 key 原地换、每源常驻 scroll-view + v-show、同 + 内联 display——共同症状是数据全到位但整块不渲染）；再试整页 `redirectTo` 重载（渲染可靠但每次切换闪黑，且该自定义基座不认 animationType/Duration 参数，盖不住「旧页销毁→新页首帧」的重建间隙）。**最终配方来自搜索页实证**（pages/search/index.uvue L871/L977 注释）：整组替换数组丢渲染的前提是**停在滚动深处**——先把滚动位置归零（scroll-top 绑定 0/1 交替写入强制生效），约 80ms 落定后再改 `sourceIndex` 让 `filteredCharts` 整组换血，**回顶后的整组替换从未失败**。滚动位置由 `services/chart-tabs.ts` 按**音源 id**（不是下标）记忆，换源/重进后 `restoreScroll()`（120/260ms 重试）落位。**教训（Vapor 渲染雷区，全仓库通用）**：对象返回值方法绑定 + `!` 断言会中断行内渲染；v-if/v-else 分支文本可能两支都不出；**写在 v-if/v-for 指令里的方法调用不会随依赖重算**（必须用直接下标读 + 保证数组等长）；keyed v-for 整组替换、深滚位置整组替换数组都会丢渲染；重建过的子树逐次劣化；v-for 项上的 v-show 与内联 display 都不可靠。⑤ **文字 tab 的行高/盒高必须跟着字号算**（用户「上下没显示全，不是左右」实证）：`.qt-page-frame-chip-text` 类里的 `line-height: 30rpx` 是给搜索态药丸的固定值，而 tab 字号走 `qtFont(chipFontRpx)`（标准档 30rpx × 1.15 ≈ 34.5rpx），**行高小于字号时字形上下会被行盒裁掉**；同时固定 `height` 的 chip(52rpx)/行(64rpx) 在「大/很大」字号档（1.3/1.5 倍）也装不下。现在三个量全部由脚本按字号算：`chipLineRpx = 字号×倍率×1.35`、`chipBoxRpx = max(行高+8, 52)`、`chipRowRpx = max(盒高+12, 64)`，分别经 `barChipTextStyle()` / `chipBoxInline` / `chipRowInline` 内联下发。⑥ **字号档必须首帧预测、不能「先大后降」**（用户「为什么进去和最终的效果不一样，我只要最终效果的那样」）：最早是 mount 后 `measureChipRow()` 实测超宽才降一档，于是进页面第一帧按 30 档只露出 3 颗 tab，约 200ms 后降档跳到 5 颗一行 —— 肉眼可见的跳变。现在 `chipFontPredictedRpx` 用**首帧全部可知**的量直接预测最终档：可用宽 `chipRowAvailPx = windowWidth − (返回键+栏内边距+右侧动作数) × windowWidth/750`，内容宽按「CJK ≈ 1em、ASCII ≈ 0.56em + padding/margin」逐字累加 × 1.05 安全余量，从 30 往下降取第一档装得下的；`chipFontRpx` 是 computed = `min(预测档, 实测兜底档)`，实测兜底 `chipFontMeasuredRpx` 只在估算仍失准时再降一档且**只降不升**（不会跳回去），所以正常路径下第一帧就是最终样子。估算函数 `chipEstWidthAt(label, baseRpx)` 的每字宽随 `fontScale.scale` 与 `windowWidth/750` 一起算，换字号档/旋转后预测值自动重算。另：`measureChipRow()` 实测 tab 内容坐标时**必须加回当前 scrollLeft**（`boundingClientRect` 给的是屏幕坐标，滚动后 chip 屏幕位置整体左移，直接 `rect.left − row.left` 会少算一个 scrollLeft，居中越滚越偏、表现为选中第一项时左边被裁半个 tab）；`centerChipIndex()` 里也删掉了「用户手滑过头不往回拽」的否决逻辑（它让点左侧 tab 永远滚不回去）。⑧ **卡内前三名文本不要用 v-if/v-else 分支**——Vapor 下两分支文本都不渲染（序号能出、歌名和「···」占位都不出），占位逻辑收进返回 string 的纯函数里，单文本节点绑定。

- **列表「整组换血」的通用规则（2026-10-24 全站收口，用户令「所有切换有这个问题的全部都这样修复」）**：任何用户操作会让滚动容器（list-view/scroll-view）里 v-for 的数组**整组换新**时，必须**先回顶、再换数据**——回顶用 scroll-top 绑定 0/1 交替写入（同值不触发）；停在滚动深处整组替换会让容器整段丢渲染（大块空白带，list-view 与 scroll-view 均实证）。已按此收口的位置：搜索页（`resetListScroll`，新搜索/切 tab/切聚合模式）、排行榜页（切音源 tab，见上⑦）、歌单广场页（切分类/切排序/换音源，`load()` 起手回顶）、反馈页（我的/公开 tab 切换前回顶，scroll-view 补了 scroll-top 绑定）、歌单详情与每日新歌（选排序前回顶；列表内搜索实时过滤是逐键整组换血，`onSearchInput`/`onHeaderSearchInput` 包装成先回顶再写词）、歌手详情（列表内搜索同上）。未处理但低风险：消息中心 onShow 静默刷新整组替换（列表短、极少深滚）。**新增此类交互时照抄此配方**，不要再发明「常驻多容器切可见性」「整页重载」之类的旁路。

### 6.7 骨架屏与全页扫光带（2026-10 新增 `qt-skeleton` / `qt-skeleton-shine`）

**需求（用户原话）**：先显示和真实内容形状一致的骨架屏，每个页面所有骨架公用一道柔和的
斜向光带，每 1.5 秒从左往右扫过；数据到了之后，从上往下每块错开 60ms 依次浮现（淡入），
骨架同步淡出，整页不跳动、不闪白。

**三个组件/工具的分工**：

| 文件 | 职责 |
| --- | --- |
| `services/skeleton-shine.ts` | 扫光贴图 `SHINE_SRC`（内嵌 128×8 PNG） |
| `components/qt-skeleton/` | 单个骨架块原语（`tone` = cover/line/block/circle），页面可选用 |
| `components/qt-skeleton-list/` | **整层骨架（推荐直接用）**：`kind` 形状枚举 + 行数，内建错峰与唯一光带，见 §6.17 |
| `components/qt-skeleton-shine/` | 整页共用的一条光带，靠 `UniElement.animate()` 扫动 |
| `composables/use-qt-reveal.ts` | 60ms 错峰浮现 + 骨架同步淡出的时间轴 |

**为什么光带是一张内嵌 PNG 而不是 CSS 渐变**：`AGENTS.md` 禁止 `linear-gradient`
（未经真机验证），仓库里唯一一处 `linear-gradient` 在 `pages/home/index.uvue` 的
`heroStyle`，且它的两层色被不透明底色吃掉，不能作为依据；当前属性表不支持
`filter:blur()` / `mask`，骨架光带的柔边继续使用贴图 alpha，不据此否定所有原生柔焦能力。
[文字阴影](https://doc.dcloud.net.cn/uni-app-x/css/text-shadow.html) 是已列明支持的独立文本属性；
[backdrop-filter](https://doc.dcloud.net.cn/uni-app-x/css/backdrop-filter.html) 在 Vapor 5.25+ 支持，
但模糊后方背景而不是本行字形，不用它替换歌词文字柔焦或新增触摸遮罩。
`services/icons.ts` 的真机探针已证明 `data:image/png;base64,` 在鸿蒙上正常渲染，
故沿用同一管线。贴图横向是升余弦 alpha 曲线（两端全透明、峰值 0.95），纵向无变化，
纵向拉伸不会失真；「斜向」由组件侧 `transform: rotate()` 提供。

**贴图峰值定标（2026-10 实测回调）**：峰值最初是 0.70，真机截图量化后发现光带压在半透明
白卡片上，对比度只有 17/255（约 6.7%），用户的原话反馈是「完全没有看出来骨架屏」。
贴图峰值是这条链路上唯一能提亮的旋钮，故提到 0.95；剩下的对比度由各页面骨架块底色
（`.sk-cover` / `.sk-line`）负责——目前定为 `rgba(25,29,38,0.18)`。改这两个值时要在
真机上截图量化，不能凭肉眼。

**扫光强度分两段定标（2026-10 用户反馈「扫光感觉太亮」）**：贴图峰值只作为**全主题上限**
保留 0.95，主题差异由 `.qt-skeleton-shine-track` 的 opacity 表达——浅色 `0.78`、深色 `0.48`
（`qt-skeleton-shine.uvue` 的 `SHINE_OPACITY_LIGHT` / `SHINE_OPACITY_DARK`）。原因是光带
永远是白色：压在深色块底上对比度 68%，压在浅色块底上只有 16%，两者差 4.3 倍，同一份贴图
压到深色够暗时浅色就回到了「完全看不出来」那一档。回调后浅色 12.4%、深色 32.7%，浅色仍
是历史基线（6.7% / 5.6%）的 2.2 倍。合成模型与数值见 `shots/contrast-model.py`，改这两个
值前先跑一遍模型，别凭肉眼调。

**为什么 rotate 和 translateX 分在两个节点上**：`UniElement.animate()` 的 transform
关键帧会**整体覆盖**元素的 `transform` 样式。所以 `rotate` 留在子节点
`.qt-skeleton-shine-band` 上、`translateX` 打在父节点 `.qt-skeleton-shine-track` 上，
两者不会互相顶掉。先例是 `qt-notice-bar.uvue` 的 `startMarquee()`。

**为什么用 `animate()` 而不是 CSS `@keyframes`**：仓库里 `@keyframes` / `animation`
属性的使用数为 0，没有可参照的真机结论；`animate()` 是渲染线程驱动的原生动画，
`qt-loading` / `qt-notice-bar` 都是这套机制。位移距离在运行时用
`getBoundingClientRect()` 量出来换算成 px（不用百分比：关键帧里的百分比位移没有真机先例，
px 位移有两个已验证的调用点）。不用 `fill:"backwards"`——`IUniElement.d.ts:3022` 的
`UniAnimationOptionFill` 里它在 android / ios 上都是 `unixVer "x"`，即 App 端未支持；
这里用 `iterations: Infinity`，本来也不需要 fill。

**为什么错峰浮现用 JS 定时器而不是 `transition-delay`**：`transition-delay` 在仓库里
使用数为 0，且在 `app-harmony` 的 Vapor 运行时类型树里没有声明。所以
`use-qt-reveal.ts` 用 CSS 基线 `opacity:0` + `transition:opacity` 配 JS `setTimeout`
排时间轴：第 i 块在 `32 + i×60` ms 时置为可见，最后一块之后再过 320ms（等于 transition
时长）才把 `revealing` 置 false，保证骨架淡出期间不被提前卸载。

**原生 `list-view` 页面接入要点（`pages/playlists/index.uvue`，2026-10-25 修订）**：

- 骨架层与真实首屏行放在**同一个 `list-item`** 里：请求期间只渲染骨架；数据到达后直接
  卸载骨架、渲染真实行。不要在 `list-view` 里做「绝对定位骨架 + `useQtReveal` 定时错峰」：
  Android/Harmony 的虚拟列表上定时器偶发停摆，会留下前几行灰块、尾部真实卡片却已出现。
- 骨架与真实首屏必须使用同一份 `skeletonRowCount`：竖屏按 `HEAD_ROWS=4` 覆盖 3 列首屏；
  宽屏按实际列数和最短常见首页数量推导，不能在 8 列窗口仍硬铺 4 行，否则 20 张数据只占
  3 行时会产生整行高度跳变。尾部从同一行号开始交给 `list-item` 复用池。
- **骨架整层只挂一处，光带也只挂这一处**，绝不每块骨架各挂一条——那样每条光带相位各自
  独立，看起来是一堆闪烁的碎片。空结果须在 `finally` 清掉 `loading` 后交给「暂无数据」
  空态，不能以“数组为空”单独判断，否则骨架会永久停留。

### 6.8 全局字号缩放（2026-09 新增 `stores/font-scale.ts`）

**需求**：让用户在设置里整体切换应用文字大小（很小 / 小 / 标准 / 大 / 很大），全部页面文字统一跟随。
2026-10 用户重定标：把原先的 1.15「大」提升为新的**标准**档，两端各补一档，形成 5 档
`0.85 / 1.0 / 1.15 / 1.3 / 1.5`。**默认档从 1.0 变为 1.15**，即开箱字号比历史上大 15%；
`scale = 1.0` 不再是标准档，而是「小」档。

**为什么只能用「逐 `<text>` 内联 style」**（三条红线叠加，无更省事的办法）：

1. Vapor **禁用 CSS 变量**，无法在根节点挂 `--font-scale` 再让子节点 `calc()`；
2. app-uvue **文字样式不继承**——父 `<view>` 上的 `font-size` 不会传到子 `<text>`，
   且 `inherit` / `unset` 都不支持（§6.6 实测）；
3. `rpx = windowWidth / 750`，它响应窗口宽度但**不响应运行时状态**，
   改不了「同一个窗口内整体变大」。

因此唯一可行路径是：每个 `<text>` 自己绑一个读全局倍率的响应式内联字号。

**API**（`uni_modules/qt-ui/stores/font-scale.ts`）：

```ts
export type QtFontTier = "tiny" | "small" | "normal" | "large" | "huge";
export const QT_FONT_TIERS: QtFontTierPreset[]; // 0.85 / 1.0 / 1.15 / 1.3 / 1.5（normal 为默认）
export const fontScale: FontScaleStore;          // reactive 单例
export function useFontScaleStore(): FontScaleStore;

export function qtFont(baseRpx: number): string;             // rpx 基准
export function qtFontPx(basePx: number): string;            // px 基准
export function qtFontRpx(baseRpx: number): string;          // qtFont 别名
export function qtFontDual(baseRpx: number, widePx: number): string;
export function qtFontDualPx(basePx: number, widePx: number): string;
export function qtFontDualRpx(baseRpx: number, wideRpx: number): string;
```

用法：

```vue
<text :style="('color:' + theme.skin.text + ';') + qtFont(25)">标题</text>
<text :style="qtFontDual(26, 15)">紧凑 26rpx / 宽屏 15px</text>
```

**选哪个 helper（2026-10-25 明确，此前只是约定俗成，宽屏改造里反复要判断）**：
看这个 `<text>` **所在子树会不会在宽屏渲染**，而不是看文件或数值大小 ——

| 情况 | 用 | 理由 |
| --- | --- | --- |
| 只在竖屏分支（`v-if="!layout.isWide"` 或 `.portrait-*` 子树内） | `qtFont(baseRpx)` | 宽屏永不渲染，写成 dual 的白算一半；rpx 在竖屏是 750 基准，正好是设计稿口径 |
| 宽屏与竖屏共用同一个节点，且有 `-wide` 字号覆盖 | `qtFontDual(baseRpx, widePx)` | 唯一正解，见下一段 |
| 只在宽屏分支（`v-if="layout.isWide"` / `.wide-*` / `-wide` 类常驻） | `qtFontPx(widePx)` | 宽屏 `1rpx ≈ 1.42dp`，只能写 px；用 dual 会让人误以为还有 rpx 分支 |
| 字号在 JS 里算（歌词、富文本、图表轴） | 不内联，函数内乘 `fontScale.scale` | 见「有意不参与缩放的节点」 |

`qtFontRpx` 是 `qtFont` 的别名（历史命名），新代码用 `qtFont`；`qtFontDualPx/Rpx` 只在
「两端都已是 px / 都是 rpx」时出现，宽屏改造里基本用不到。判断口径统一后，
`tools/audit-px-units.mjs` 的 C 段（class 写 px 但被内联覆盖）可以当「写错档位」的信号用。

**`qtFontDual` 为什么必须存在（最容易踩的坑）**：内联 `:style` 优先级高于 class，
一旦给某个 `<text>` 写了内联 `font-size`，它原本靠 `-wide` class 做的宽屏 px 覆盖就**整体失效**
——宽屏会退回按 rpx 缩放的小字号（实测 40rpx 在宽屏只有 20px，而 `-wide` 要的是 28px）。
所以凡是有 `-wide` 分支的节点，必须把「紧凑基准 + 宽屏基准」两个值一起交给 `qtFontDual`，
由它内部按 `layout.isWide` 分支。`qtFontDual` 自己读模块级单例布局
（`composables/use-qt-layout.ts` 的 `qtIsWide()`），因此调用点不需要再 import 布局 composable。

**改法（codemod）**：项目用 `tools/font-scale-codemod.mjs` 一次性把 580 个 `<text>`
的 class 字号转成内联 helper，并在每个文件补 import。约束与验收：

- **纯增量**：只往模板加内联 `:style`，**从不改样式表**（内联本就压过 class，改样式表只会制造分歧）；
- **倍率即全部差异**：helper 输出 = class 原值 x 当前档位倍率。`scale = 1.0`（现「小」档）
  时与 class 原值数值完全相同，`tools/verify-font-scale-args.mjs` 校验 579 个节点的参数与
  class 原值 0 不一致 —— 这条校验**只比对 class 与 helper 参数，不读 `fontScale.scale`**，
  所以重定标倍率不会让它失败；它证明的是「helper 的数学没变」。
- **幂等**：`:style` 里已含 `qtFont` 的节点跳过，重复跑不会叠两层；
- **冲突检测**：`tools/find-double-fontsize.mjs` 找出「模板内联了 `qtFont*`，但同一 `:style`
  表达式还引用了自己会输出 `font-size` 的 JS 函数/computed」的节点（两条 `font-size` 后者覆盖前者）。
  全项目仅 `qt-button` 一处，已改为在 JS 里用 `qtFontDual` 一次算完（见 §6.3）。

**有意不参与缩放的节点**（都写了注释说明，不是遗漏）：

- `pages/desktop-lyric/index.uvue` 的 4 个预览节点：那是原生悬浮歌词窗的等比缩影，
  字号由该页自己的「字号」滑杆（`liveSize` → `desktopLyric.setFontSp`）单独控制，
  是原生窗口的真实取值；再乘一次全局倍率会让预览与真实悬浮窗对不上，破坏所见即所得。
  全局倍率只作用于**应用内页面文字**。
- 播放页歌词 / 卡拉 OK、`qt-rich-text`：字号在 JS 里算（宽屏还要先做 0.7 折算），
  已在这些函数里乘 `fontScale.scale`，模板无法也不应再内联。

### 6.9 `qt-segmented` 标签间隔（2026-09 新增 `itemGap`）

`qt-segmented` 默认是两段紧贴的胶囊，短标签（如分享卡片页的「歌曲卡片 / 歌词卡片」）会挤在一起。为此新增可选 prop：

```ts
type Props = {
  list: string[];
  modelValue: number;
  itemGap?: number; // 相邻 tag 之间的水平间隔（px），默认 0 = 原紧凑样式
};
```

```vue
<QtSegmented v-model="mode" :list="['歌曲卡片', '歌词卡片']" :item-gap="16" />
```

实现与约束：

- 间隔用**每个选项内联 `padding-left` / `padding-right = itemGap / 2`** 表达：相邻两项之间正好是 `itemGap`，胶囊两端也不再贴着文字；
- Vapor 下不能写 `:first-child` / 兄弟选择器，无法只给非末项加 `margin-right`，所以沿用组件里已有的「按 index 绑内联 style」写法（同 `-wide` px 覆盖思路）；
- 默认值 0 保留原 padding 与均分 / 横滚布局；显式值替换左右总 padding，估算宽与实际 CSS 同源。选择色已统一为红，不再宣称与旧 accent 样式完全一致；
- 单位用 `px` 而不是 `rpx`：`rpx` 会随窗口放大（§6.6），宽屏下同一个值会膨胀数倍。

### 6.10 `qt-segmented` 横向滚动（2026-10 新增 `scrollable`）

排行榜页的音源 tag 数量由当前可提供排行榜的插件决定。均分模式下 tag 一多，每个都被压到放不下文字；改成自适应宽度后又放不进一行。为此新增可选 prop：

```ts
type Props = {
  list: string[];
  modelValue: number;
  itemGap?: number;
  scrollable?: boolean; // 默认 false = 各 tag 均分整行（flex:1）
};
```

```vue
<!-- scrollable：音源数量随已启用插件变化，标签多了要能横向滑，不能让文字被压扁 -->
<qt-segmented :list="sourceLabels" v-model="sourceIndex" scrollable @change="onSourceChange" />
```

实现与约束：

- `scrollable=false`（默认）保持原样：`.seg-flex` + `.seg-item{flex:1}` 均分整行，适合 2-4 个固定短标签，登录/搜索/分享卡片等调用点完全不变；
- `scrollable=true` 换成 `.seg-scrolllist`（横向 `scroll-view`）+ `.seg-auto`（`flex-direction: row; flex: none`）+ `.seg-item-auto`（`flex: none` + 左右内边距），每项按内容宽度铺开；
- **横向 `scroll-view` 的内容在原生端不会自动撑开**，必须给内容行一个显式 px 宽度（同 `pages/playlists` 的 `cat-rows`、`pages/theme` 的 `skin-row`）。不显式给宽度的实测后果：`flex:none` 的子项被压回可视区宽度内，6 个音源只渲染出 4 个，第 5 个被裁在卡片右边缘 —— 看起来像「数据包只给了 4 个音源」，实则是布局裁切。内容总宽由 `autoRowWidth` 按「每字宽度 + 内边距 + itemGap」估算累加（Vapor 下拿不到真实文本测量，口径同 `pages/playlists` 的 `textWidthRpx`）；
- 宽度估算的系数要**取略大的值**（中文 1.06 em、非中文 0.82 em，由真机实测反推：`fontPx=44.37` 时「网易云音乐」5 字实测 233px、「QQ音乐」扣掉汉字后每字母 0.81 em）。估小了内容行比真实文字窄，滚到最右时最后一个 tag 仍会被裁掉，等于没修；
- 同时给 `scroll-view` 绑定显式 `height`：交叉轴没有确定尺寸时原生端同样不参与手势处理，横向拖动会被外层纵向列表吃掉；
- 文字宽度估算要乘 `fontScale.scale`（§6.6 全局字号）：用户把字号调到「大」时 tag 会变宽，不乘就会在尾部裁掉最后一个音源；
- 宽屏走 `.seg-item-auto-wide`（`padding: 12px`）与 `.seg-item-wide`（`height: 36px`），`autoPadPx` / `rowHeightPx` 内部按 `layout.isWide` 分支，与 CSS 覆盖保持同源；
- **自动露出当前标签**：选中状态固定红色，非法索引不选任何项。首帧、异步清单、外部选择、字号及窗口变化都会重新定位，不只监听选中项左边缘。
  - 横滚使用显式 `scroll-left`，`qtSelectionScrollOffset` 只补足不可见部分并夹到内容边界，超宽标签露出开头；点击已选项也可露出被裁切部分，不强制对齐已完整可见项。
  - 首帧用字号和真实 padding 预测宽度；挂载后用实例 root 下的原生元素测 viewport、每项边界和总内容宽。预测 padding 在 `itemGap > 0` 时只取该值，不能再叠默认 48rpx / 24px。
  - 测量有代次、有限重试、窗口 / 字号监听和卸载取消；不能全局查询相同 class，也不能把旧回调应用到新的清单。
  - 纵向普通选择表使用 `useQtSelectionReveal` 的唯一 ID 与 anchor，不推断虚拟复用列表的设备行为已经验证。所有原生滚动仍须设备验收。

### 6.11 批量选择与批量管理条（2026-10 新增 `use-batch-select.ts` + `qt-batch-bar`）

从 PC 端 `qt-pc/src/components/discovery/BatchBar.tsx` 移植的批量管理能力：进入选择态后整页勾选，一次性批量下载 / 批量收藏。

选择态本身是纯 UI 状态，与业务无关，抽在 `composables/use-batch-select.ts`：

```ts
export function qtSongKey(song: Song): string; // platform + ":" + id

const {
  selecting,  // Ref<boolean>
  keys,       // Ref<string[]>
  count,      // ComputedRef<number>
  enter, exit, clear,
  isSelected, toggle, toggleAll, allSelected,
} = useBatchSelect();
```

- **key 必须带 platform**：各音源 id 空间独立，只用 `song.id` 会让「网易云的 12345」和「QQ音乐的 12345」互相顶掉；同一约定已用于 `pages/playlist` 的 `list-item :key`；
- **`exit()` 必须清空 keys**：只把 `selecting` 置 false 会让上次的勾选在下次进入时复活（观感是「一进来就选中一片」）；
- **`toggleAll(allKeys)` 的入参是「当前可见集合」**：页面若有筛选/搜索，传全量会让「全选」勾上屏幕上看不见的歌，回执里的条数也对不上；
- `allSelected(allKeys)` 在 `allKeys.length == 0` 时返回 false，空列表不会显示成「已全选」。

管理条 `qt-batch-bar` 的 `bar` 和 `column` 布局统一显示「下载」「收藏」「加入队列」「取消」。`enqueue` 只处理当前选中项，宿主按当前列表顺序追加。

```ts
type Props = {
  count: number;              // 已选条数
  total: number;              // 可见集合总数（全选的基数）
  size?: "md" | "lg";         // 默认 md，只对 bar 档生效
  layout?: "bar" | "column";  // 默认 bar 横向单行，column 用于宽屏左栏
};
// emits: toggle / download / collect / enqueue / cancel（单小写单词，同全仓库事件命名约定）
```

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
  <template v-else> ...常规页头... </template>
</view>
```

宽屏不再是这条吸顶 bar：详情页左栏封面块里原地换档（详见下面接线要点）：

```vue
<view class="whero-actions">
  <qt-batch-bar
    v-if="selecting"
    layout="column"
    :count="selectedCount"
    :total="visibleTracks.length"
    @toggle="toggleSelectAll"
    @download="onBatchDownload"
    @collect="openBatchCollect"
    @enqueue="batch.batchEnqueue(visibleTracks, selectedKeys)"
    @cancel="exitSelect"
  />
  <template v-else> ...播放全部 / 加入队列 / 批量按钮组... </template>
</view>
```

布局契约（**用错就会错位或塌陷**；`layout` 两档，2026-10-19 起默认 `bar`）：

- **bar 档（横向单行，窄屏吸顶用）**：不自带外框、背景、外边距，边框由宿主给 —— 它要和宿主原来的页头/hero 共用同一层容器；**必须放进横向 row 容器**，根节点是 `flex: 1`，靠撑满宿主行来占位，直接塞进纵向容器会得到一条宽度塌陷的条。`md` 高度 96rpx / 60px，与列表页头 `.list-head` 同值；`lg` 高度 132rpx / 76px（随每日推荐页并入歌单详情模板后**暂无调用方**，保留档位备用）。**两档都必须与宿主行等高**，否则切换选择态时整页会上下跳一下；
- **column 档**放在宽屏左栏，按自然高度排列全选与计数、加入播放队列、下载 / 收藏 / 取消三行。最后一行等分宽度。
- 两档都支持 `toggle` / `download` / `collect` / `enqueue` / `cancel`。空选时禁用下载、收藏和入队。`batchEnqueue` 按页面当前排序筛出已勾选的歌曲，一次调用 `player.enqueueMany` 追加到队尾，沿用去重、跳过屏蔽歌曲和反馈逻辑，保留选择状态。

`pages/playlist`、`pages/daily`、`pages/daily-recommend` 和 `pages/artist` 均使用此组件。歌手页应传排序后的 `renderSongs`。

- 行组件 `qt-song-row-lite` **已内置选择态**（`:selecting` / `:selected` / `@select`），宿主不要再自己加复选框。旧每日页的自绘卡片曾需要 `view.song-check` 占位（勾选框出现/消失会顶动右侧信息），并入 `qt-song-row-lite` 后这条不再需要；
- **行点击只留一条通路**：`qt-song-row-lite` 自己发 `@play` / `@select`，宿主 `list-item` 再绑 `@click` 会让一次点击触发两遍（组件发一次、冒泡到外层又一次），选择态还会「勾上又播放」。歌单详情页保留双层绑定，靠宿主点击处理里的 `if (selecting.value) return;` 早退兜底；每日页（2026-10-19 重写）不绑外层 `@click`，单靠组件事件，无此守卫；
- 选择态下隐藏单曲动作（红心 / 更多 / 播放圆）——与 `qt-song-row-lite` 内部行为一致，避免误触，也避免「批量整理时还能单曲收藏」的语义混乱；
- **宽窄屏操作条分家（2026-10-19）**：窄屏管理条照旧吸顶 `.list-head`（`md` 档）；宽屏的操作（播放全部 / 加入队列 / 批量入口，含选择态批量条 `column` 档）全收进左栏封面块 `.whero-actions`，列表顶不再有任何操作条 —— 对齐 qt-pc 的页头管理（批量条嵌在封面下方），悬浮操作条要么全收要么全留，避免「去掉一些保留一些」的混搭观感。宽屏常规态规格：播放全部 44px 高 / 22px 圆角、accentSoft 底 accent 字 13px；加入队列与批量 40px 高 / 20px 圆角、surfaceMuted 底两等分；图标 16。左栏加载骨架（`wsk-l5` 收藏钮 / `wsk-l6` 播放全部 / `wsk-l7` 两等分，歌单页多一层收藏）逐项同尺寸对齐；
- **外框不随选择态切换变化（两屏同原则）**：窄屏批量条切进切出只换 `.list-head` 的内容（外框 = 中性面 `surfaceStrong` + 边框），宽屏 column 批量条在 `.whero-actions` 原地替换按钮组（外框 = 左栏信息卡 `.whero`），页面都不跳。旧每日页「强调色 hero、进选择态换中性底」的做法（**只换底色、不补 `border`**——hero 定高 + 默认 `content-box`，加边框整条高出 2px）随 hero 移除一并成为历史。
- **`<sticky-section>` 只能有两个直接子节点（鸿蒙端硬约束，2026-10-19 首编实证）**：恰好一个 `<sticky-header>` + 一个 `<list-item v-for>`。Android 端编译不检查，app-harmony 会直接报 `error: <sticky-section> must contain exactly one direct <sticky-header> and one direct <list-item v-for>.`（当时每日页把空态 `list-item` 塞进了 section，鸿蒙首编即失败）。空态 / 骨架 / 加载更多等杂项 `list-item` 一律作为 section 的兄弟节点放在同一层 `list-view` 里，不要塞进 section。
- **搜索页标题栏常驻搜索态（2026-10-24，用户要求「搜索这行放到标题栏，聚合也放到标题栏」）**：手机档搜索页把输入框 + 音源 + 聚合开关整体收进 `qt-page-frame` 标题栏，正文直接从分类条开始。框架的搜索态因此扩展出三个可选能力（都是加 prop，不传零影响）：①搜索框左侧放大镜与键盘「搜索」键都可提交（`headerSearchConfirm` 事件）；②搜索框右侧**文字药丸** `headerChipTexts` / `headerChipActives`（下标对应），点击发 `headerChipTap(index)`——搜索页用 [当前音源, 聚合搜索] 两个药丸，音源药丸点开与 `qt-source-switcher` 同一份注册表清单（页内自带 qt-action-sheet，选完 `setSource` + `ensureSource` 重搜），聚合药丸 = 开关，选中态固定红底白字（2026-11 选择语义，不随 accent 换色）。搜索页传 `header-searching` 常驻，关闭图标只清词不关态。宽屏不画标题栏（框架约定），所以宽屏保留原页内搜索行 + 聚合行（`v-if="layout.isWide"`）；`qt-source-switcher` 组件保留（首页仍用）。
- **每日页与歌单详情页同款标题栏 + 搜索 + 排序（2026-10-24 对齐）**：每日页接入与歌单详情完全相同的框架标题栏接线（`title` 固定「每日推荐」、`headerActions = ["search","more-vert"]`、`header-searching` 原地换搜索框、`header-title-visible` 滚过吸顶操作条后才露标题——`#pl-head` + `#daily-scroll` 量阈值，`measureHeadOffset` 重试结构照抄）。列表内搜索行从「常驻」改为**只在宽屏点左栏 `.whero-tools` 搜索图标后出现**（与歌单详情同款：窄屏搜索走标题栏，宽屏入口在封面块）；`.whero-tools` 同时带三点入口，打开与歌单详情同一套「更改歌曲排序方式」两级菜单 + 键与方向组合排序弹窗，纯前端排序作用在过滤后的可见集合上。每日页保留的差异只有三处：不提供收藏红心、封面取第一首歌的图（`displayPicUrl`）、信息卡数量行「共 N 首」恒显（歌单详情仅专辑态显示）。

批量收藏复用 `qt-playlist-picker` 的 `batchMode`（见 §6.12）：面板里每一行是一个歌单，整批歌**全在里面**时该行显示已勾，点下去是取消收藏（`removeSongsFromPlaylist`），否则只补缺的那些（`importSongsToPlaylist`），已在里面的静默跳过 —— 与单曲红心「点一下加、再点一下删」完全同构，因此**不设单独的「批量取消收藏」按钮**。同名不同音源冲突先弹确认（复用 `services/collect-dup.ts` 的 `collectDupMessage`），确认后才写。

宿主侧的列表刷新必须走 `toggleCollect` 的 `onChanged` 回调，不能在该调用之后直接调：同名冲突时真正的写库发生在 `uni.showModal` 的确认回调里，`toggleCollect` 那时已经返回，紧接着刷新拿到的是写之前的旧快照。歌单详情页的本地歌单列表是 `player.songsOfPid(pid)` 的快照（不是 store 上的活引用），批量增删后必须重取；每日新歌页不是任何歌单的详情页，不需要刷新，也不需要在「从当前歌单摘歌」时退出选择态。

回执统一走 `qt-toast-host` + `stores/toast.ts`，在**屏幕底部水平居中**显示（成功/普通 3s、出错 6s 自动消失，`bottom` 让开底部 TabBar；宽屏无 TabBar 时贴底留 24px）。全站入口只有一个：`services/toast.uts` 的 `qtShowToast()`，**不要再调 `uni.showToast`**（原生 Toast 的位置/字号/黑底由各家 ROM 决定，安卓与鸿蒙长得不一样；2026-10 已把 249 处调用一次性迁过来）。**回执不写进页头行**：文案长度会改变页头宽度，把右侧按钮推来推去、标题跟着抖（PC 端同款决定）。

批量写库必须避免 O(N²)：`player.ts` 的单曲方法（`addSongToPid` / `removeSongFromPlaylist` / `enqueueLikeOp`）每次都会 `persist()` + `saveLikeSync()` + `flushPendingOps()`，逐首循环 40 首就是 80 次全量存储写入（含整个待推送队列重写），实测卡到秒级。因此批量路径直接 `this.pendingOps.push(...)` 累积，循环结束后统一 `persist()` / `saveLikeSync()` / `flushPendingOps()` 各一次，并返回真实生效条数用于回执（`importSongsToPlaylist` / `removeSongsFromPlaylist` 都是这个结构）。

批量下载**不提高并发**：音源 CDN 按 IP 限流，50 个并发取 URL 会被判定为爬虫（PC 端 `DOWNLOAD_CONCURRENCY = 3` 同款结论），所以批量只是把歌一次性塞进下载队列，仍由 `stores/downloads.ts` 的并发闸门逐首跑；本地歌曲（`platform == "local"`）跳过不下载。

**断点续传的清理契约**（`stores/downloads.ts`，2026-10-20 用户报「下载管理里显示已完成、私有目录还留着 150MB `.part`」后定稿）：`.part` + `.part.meta` 落在 `USER_DATA_PATH/qt-download-parts/`，`partKey = platform__id`。五条铁律：① **暂停→继续（`resume`）保留断点续传**，这是唯一保留残留的路径，否则一首 150MB 的无损每暂停一次就要重下；② **手动重试（`retry` / `retryAllFailed`）丢弃残留重下**——上次可能是换了音源或换了音质（320k 与无损总长不同），接着续传只会把两种编码拼进一个文件；③ **取消（`removeTask` / `cancelAll`）与终态失败（自动重试耗尽）也要清残留**，失败任务不会自动重启，留着只是白占空间；④ **`clearPart` 删完必须 `statSync` 复查**，同步 `unlinkSync` 失败一律 `catch (_) {}` 吞掉，不复查就分不清「删失败」和「本来没有」——复查到还在改异步 `unlink` 补刀并写 `qtDiag`（2026-10-20 的现场就是删失败被吞、记录照样写「已完成」）；⑤ **成品与断点同路径时不许清残留**：续传路径的 `tempPath` 就是 `.part`，若某平台 `saveFile` 原地留下文件且 `savedFilePath` 指回同一路径，一刀就把刚下完的文件删了、只留一条指向空文件的「已完成」，所以 `plainPath(savedPath) != plainPath(tempPath)` 才 `clearPart`。

### 6.12 `qt-playlist-picker` 批量模式（2026-10 新增 `batchMode` / `subtitle` / `toggle` / `create`）

同一套批量流程要复用「选歌单」面板，但单曲语义与批量语义不能共存：单曲面板本地维护一份勾选、按「确定」整份提交（`applyPickerSelection`），批量面板每点一行就要立刻落库、勾选态由宿主算出来回灌。**因此批量场景挂载第二个 picker 实例，而不是给同一个实例加模式开关** —— 两套状态机（本地 `selectedPlaylistIds` 的 splice 提交 vs props 单向回灌）混在一起会互相污染。

```ts
type Props = {
  visible: boolean;
  song: any;                  // 批量模式传 null
  playlists: Playlist[];
  selectedIds: string[];      // 勾选态的唯一来源
  title?: string;             // 默认「选择歌单」
  subtitle?: string;          // 默认「选择歌单」，批量模式传「已选 N 首」
  anchorTop?: number;         // 兼容保留；统一 Sheet 不再按该坐标弹出小 popover
  batchMode?: boolean;        // 默认 false
};
// emits（新增两个，原 update:visible / confirm 不变）
//   (e: 'toggle', playlistId: string)
//   createPlaylist: (name: string) => Playlist | null（prop，成功返回新歌单）
```

- `subtitle` 是为批量模式开的：面板头部原来写死「选择歌单」，批量时这里要显示已选条数。默认值保持原样，既有调用点渲染结果不变；
- `batchMode` 下 `togglePlaylist` 只 `emit('toggle', playlist.id)` 后早退：**不在本地改勾选、也不关面板**。本地先改会和宿主回灌的值打架（宿主的判据是「这批歌是否已整批在该歌单里」，只有拿得到 songs 的那一层算得出来），面板在批量模式下是纯受控的；
- 新建歌单输入行固定在列表上方，单曲、批量和空列表均可用。`batchMode` 的 footer 只保留「完成」；单曲保留「取消 / 确定」。无歌单展示引导，少量歌单按行数收紧高度，长列表保持有界滚动；
- 新建输入行做在面板内，不用 `uni.showModal({ editable: true })`：该输入框在 App 端不渲染（`pages/source-pack`、`pages/settings` 均已记录并改成页内输入层）；
- `createPlaylist(name)` 由宿主落盘并同步新歌单，成功返回 `Playlist`，失败返回 `null`。空名不提交，重名 / 异常保留输入并展示原因。单曲新建后加入选择草稿，点确定才提交歌曲收藏，取消不提交歌曲（已创建的空歌单保留）；批量宿主新建并收藏当前选曲，勾选态按实际归属回灌。成功才清空名称。
- 收藏目标右侧复用 `qt-checkbox`，选中显示红底白勾，未选中显示空环；行点击与复选框点击均只切换一次。`qt-option` 的 `trailing` slot 承载该控件。2026-11-28 起所有共享复选框默认 `indicator="check"`，覆盖缓存清理、同步歌单和批量选择；显式 dot 保留兼容，单选菜单不受影响。

### 6.13 下载设置页与自定义下载目录（2026-10 新增 `pages/download-settings`）

下载设置从设置页里拆成独立一页（`pages/download-settings/index`，`:max-width="640"`），因为它现在有 5 个选项 + 2 个开关，塞在设置页里既长又和「清除数据」等危险项挤在一起。

**保存位置三态**（`stores/downloads.ts` 的 `customDir`）：

| 状态 | 设置页显示 | 落盘参数 |
| --- | --- | --- |
| 默认 | 第一行值 = `/Download/QtDownload/Music`，无第二行 | `dirType="download"`, `subDir="QtDownload/Music"` |
| 自定义 | 第一行值 = 绝对路径，第二行「恢复默认位置」出现 | 只传 `absDir`，`dirType`/`subDir` 被原生忽略 |

点第一行直接进系统文件管理器（PC 端同款交互：**行即入口，不再套一层 ActionSheet**）。三条前置判断，顺序不能换：

1. **鸿蒙先走自己的路** —— `ohos.permission.READ_WRITE_DOWNLOAD_DIRECTORY` / `..._DOCUMENTS_DIRECTORY` 是 **2in1（PC/平板）专属权限**，在 phone 上系统直接判 INVALID（2026-10-19 真机实证：hilog `[SPC][PermissionDialog][Model]: ohos.permission.READ_WRITE_DOWNLOAD_DIRECTORY not support.` + `terminate session with result, resultCode: 0, reqPerms: [...], result: [2].`，`2 = PermissionStatus.INVALID`）。所以手机上**不能**指望「授权 + 直写系统 Download」，那条路必然失败（旧实现的「公共目录写入失败，已存私有目录」就是这么来的）。正确做法是 `DocumentViewPicker.select({ selectMode: DocumentSelectMode.FOLDER })` + `fileShare.persistPermission([{ uri, READ|WRITE|CREATE }])`：系统选择器选目录、持久化 URI 授权，之后往该 URI 直写。该链路依赖 `FolderSelection` / `FolderAuthorization` 两个 syscap，真机实测均为 `true`（API 11 文档里「仅 2-in-1」的旧说法已被当前 ROM 推翻，以 `param get const.SystemCapability.*` 实测为准）。
2. Android 再查写权限 —— 原生落盘走 `java.io.File` 直写（自定义目录可能在 `Download` 之外，MediaStore 的 `RELATIVE_PATH` 只认 Download/DCIM/Music 白名单），没有「所有文件访问」必然写失败。**先查权限再选目录**：让用户选完再失败是更差的体验；
3. 权限就绪才 `pickDirectory()`。

鸿蒙的「权限管理 → 下载目录 / 文档目录」两条在 phone 上点不出授权弹窗（同上 INVALID），页面里保留条目只为 2in1 设备，phone 上点它会直接弹「请用应用内选择目录」并跳到本页（`pages/permissions/index.uvue` 的 `onPermTap` 短路）。鸿蒙自定义目录存的是**目录 URI**（不是普通路径），原生变量不跨进程，所以 App 启动时由 `stores/downloads.ts` 读 storage 后调 `restoreCustomDir(uri)` 喂回原生、原生再用 `fileShare.activatePermission` 激活持久化授权，否则重启后写入会抛 13900012。

`hasAllFilesAccess()` 的口径必须与原生 `queryPermissionStates` 一致：Android 11+（API 30+）看 `MANAGE_EXTERNAL_STORAGE`，更低版本看 `WRITE_EXTERNAL_STORAGE`（manifest 里 `maxSdkVersion=28`），两个都查、任一满足即可，页面不用再判系统版本。`unknown`（窗口未就绪）按已授权处理 —— 让原生侧去拦，比误拦用户更合适。

`ACTION_OPEN_DOCUMENT_TREE` **只用来反查真实路径**：`DocumentsContract.getTreeDocumentId` 把 `primary:Download/QtMusic` 还原成 `/storage/emulated/0/Download/QtMusic`。因为写文件用的是 `java.io.File` 而不是 SAF 流，所以**不需要** `takePersistableUriPermission`，代价是必须持有 `MANAGE_EXTERNAL_STORAGE`。写完后补插一行 `MediaStore.Audio.Media.EXTERNAL_CONTENT_URI`，让其它应用能看到这首歌。

用户在选择器里按返回（`message == "已取消选择"`）不弹 toast。改目录**只影响之后的新下载**：已下载记录里的 `path` 是落盘时的真实路径，不会失效。

### 6.14 播放设置页（2026-10 新增 `pages/play-settings`）

**升降调（2026-11-15）**：宽屏双列和手机单列均提供入口，统一使用 [qt-pitch-controls](<../components/qt-pitch-controls/qt-pitch-controls.uvue>)。组件由 QtSheet 和三枚 QtButton（−1 / 原调 / +1）组成；接收 `visible: boolean`、`value: number`（整数半音 −12～+12）、`supported: boolean`，发出 `update:visible(boolean)` 和 `change(number)`。原调为 0；上下界禁用对应步进按钮，隐藏或能力失效时忽略迟到点击。TV 按钮沿用共享焦点与56px动作尺寸，说明行高按最终缩放字号计算。

页面在 `onMounted` 和 `onShow` 幂等订阅真实服务并回读已确认值，兼容首次挂载的宽屏托管工具；在 hide/unload/unmount 关闭弹层、移除升降调订阅。服务 `setPitch()` 返回成功后才更新显示，数值事件负责外部修改同步。Android 本地播放支持独立音调和倍速，偏好分别保存；DLNA 使用原始音频，控制器禁用并保留本地偏好；其他平台显示未支持。恢复设置同时将本地升降调归零。

播放设置从设置页里拆成独立一页（`pages/play-settings/index`，`qt-page-frame width-kind="flow"`），当前按“播放习惯、界面与歌词、声音与输出、缓存管理”分组。每个设置只保留一份模板，通过 `useQtTwoColumn` 的有效内容宽度调整两列容器；手机和较窄的设置工作区自然退回单列。2026-11-27 排版规则见文末“播放设置排版”。

拆分理由与 6.13 相同：设置主页已有 9 组，这六行既不属于「数据/账号」也不属于「危险操作」，混在里面既长又难找。设置主页现在只留一行「播放设置」入口，行尾摘要 `playSummaryText()` 显示 `倍速 1x · 音质 无损`（定时关闭为「播完本曲关闭」时前置一段）。

**唯一数据源**：页面只保显示与弹层状态，倍速和原生配置从 `audioPlayer` 对账，定时状态属于 player。播放页与设置页共用 `services/player-setting-options.ts`；原 `sleepRequestedMinutes` 用于选中状态，不按倒计时近似匹配档位。设置主页 `clearAll()` 仍复位原生层，播放设置页每次 `onShow` 从 rate / concurrent / cache / gapless 读取真实值，不复制第二份业务状态。

音质档位同理走 `registry.sourceQualities(sourceStore.current)`，`onShow` 里 `sourceStore.restore()` + `registry.ensure()`，切音源后重进页面自动收敛。

「自定义缓存上限」沿用页内输入弹层（不用 `uni.showModal({ editable: true })`，该输入框在 App 端不渲染——见 6.13 与 `pages/source-pack`）。弹层从设置主页整体搬来，样式类名保持 `cache-*` 不变，便于两处对照。

**无缝播放（2026-10 新增第七行）**：「播放行为」组末尾（同时播放之后）加一行「无缝播放」，与 qt-pc 的同名设置对齐（文案逐字相同：`提前加载下一首，缩短连续播放时的间隔。默认关闭；在线歌曲的衔接效果取决于网络和音源响应。`）。四条要点：

- **行内复用 `qt-switch`**：布尔设置不再复制页面 `.toggle` / `.toggle-knob`。共享开关竖屏 80×44rpx、宽屏 40×22px，固定红轨，保 `disabled` 与原业务回调。使用 `:model-value` + `@change` 或单独 `v-model`，不能双向赋值后又调用反转函数。
- **带副标题的行**使用纵向 `.cell`：`.cell-heading` 内放标题与 `.cell-toggle` 的共享开关，`.cell-desc` 在下方占满正文宽度。自然内容高度与上下留白共同决定行高，大字号和长说明不裁切。
- **宽窄屏共用模板**：分组只随容器方向调整布局；无缝播放仍位于“播放习惯”组末尾，由 `cell-no-border` 去掉最后一行分隔线。
- **开关只落 storage，不下发原生**：`services/audio-player.uts` 的 `GAPLESS_KEY = "qt-playback-gapless"`（`"1"`/`"0"`，默认关闭）+ `getGapless()` / `setGapless()`，写法照 `getConcurrentMode/setConcurrentMode` 但不调任何 `audioSetXxx`——原生播放器没有「无缝」开关可配。

**「无缝」在 qt-uniappx 的真实语义 = 提前取链，不是接流**（与 qt-pc 的实现层次不同，别照 qt-pc 的 `maybe_preload` / `append_preloaded` 理解）：

- qt-pc（Rust）是「提前把下一首解码好并 `sink.append` 进同一条输出流」，边界处不 clear、不新建 Player、不淡入淡出（`src-tauri/src/audio/engine.rs` 的 `maybe_preload` / `append_preloaded`）。
- Android（media3）这边时间线本来就由 `LoadControl` 预缓冲下一条目，**缺口只在 JS 取链时机**：条目是 `qt-resolve://` 占位，真正加载那一刻才向 JS 要地址。所以提前把地址取好，无缝拼接天然生效。
- 鸿蒙原生侧是「一次只解析一首」的串行模型（单值 `gPendingMid`），没有时间线预缓冲，因此只能缩短取链时间，做不到真正接流。
- **提前调 `audioPlayer.resolveDone` 无效**：Android 的 `audioResolveDone` 在 `gPendingResolves` 没有该 mediaId 的挂起请求时直接丢弃（`uni_modules/qt-audio-player/utssdk/app-android/index.uts`），鸿蒙侧同样按 `gPendingMid` 单值判定。唯一有效的预热手段是**把地址写进 `musicApi` 的 urlCache**。

落点是 `stores/player.ts` 的私有方法 `preloadNextUrl()`：守卫 `getGapless()` / `playing` / `timelineIds.length >= 2` / 非 `sleepStopAfterCurrent` / 非单曲循环 / 非本地歌（本地歌直接推 `content://`，不走取链）；候选取时间线当前曲的下一项（`timelineIndexOf(current)+1`，越界环绕回 0，与 `next()` 的队列环绕一致）；用 `preloadMid` + `preloadAt`（`PRELOAD_TTL_MS = 5 分钟`，地址 TTL 10 分钟的一半）避免同一首反复取链；最后 `musicApi.playUrl(next, quality).catch(...)` 静默失败——只填 urlCache，不改 current / playing / 历史 / 时间线。调用点两处：`play()` 末尾（起播即预热）与 `onNativeTrackChanged()` 换歌成功后（链式预热，长播不断）。

### 6.15 本地音乐扫描范围与系统音过滤（2026-10 修复）

用户反馈「本地音乐只扫到几个文件夹，能不能整个手机存储都扫」。排查结论：**扫描范围从来不是问题**，MediaStore 本来就覆盖整块共享存储（实测 30 行），丢歌全在过滤环节。三处根因：

1. `app-android/index.uts` 的 `doScanAudio()` 用了 `MediaStore.Audio.Media.IS_MUSIC + " != 0"` 作为 selection。SQL 三值逻辑下 `NULL != 0` 求值为 NULL（假），媒体库里 `is_music` 为 NULL 的行——手工插入的、标签尚未补全的——被整行丢掉。
2. 紧接着的 `if (title.length == 0 || durationMs <= 0) continue;` 会把这些行再丢一次（它们的 TITLE 和 DURATION 都是 NULL）。
3. 真正制造出这些 NULL 行的源头是 `saveAbsolute()`：自定义下载目录走 `java.io.File` 直写后，它手工 `insert` 了一条只带 `DISPLAY_NAME` / `MIME_TYPE` / `DATA` 的 MediaStore 记录。记录一旦存在，媒体扫描器就不会再去解析文件头补标签，于是 TITLE、ARTIST、DURATION、IS_MUSIC 永远是 NULL。

**修法**：

- `doScanAudio()` 不再传 selection（`null`），返回完整音频池，并顺带把 `IS_MUSIC` 作为附加信息读进 `LocalAudioItem.isMusic`（`-1` 表示该列不存在或为 NULL，即「未知」）。它**不参与过滤**：我们自己的下载记录就是 NULL，当成「非歌曲」会立刻误伤。
- `TITLE` 为空时退回 `DISPLAY_NAME` 并去掉扩展名；时长缺失的行照常列出（显示 0 秒）。只对「连文件名都取不到」的行 `continue`——否则列表里会出现点不动的空白行。
- `saveAbsolute()` 与 `saveLegacy()` 的媒体库登记改走 `MediaScannerConnection.scanFile()`，由扫描器真正解析文件头。UTS 侧数组要用 `paths.toKotlinList().toTypedArray()`（`[...]` / `arrayOf()` 都不行，原因同 5.3 里 projection 那条）。

**系统音怎么判**：不看 `is_music`，只看路径。`Ringtones/` 下 34–48 秒、标题完整的歌同样是 `is_music=0`，而 392 毫秒的应用按钮音效是 1——这个标记衡量的是目录名，不是内容。所以页面层 `isSystemSound()` 按路径标记（`/ringtones/`、`/notifications/`、`/alarms/`、`/recordings/`、`/cache/`、`/kugouring/`、`/android/data/`、`/android/obb/`）判定，默认排除。

**过滤放在页面层**（`applyRule()`），不在原生层：开关一切立刻重算，不用重新扫描；原生层始终返回完整池子。开关状态存 `qt-local-include-system`，入口有两个——导入配置页的扫描规则卡片（该卡片由单行改为上下两行：数值行 + 开关行），以及列表页右上三点菜单（2026-11 起选中项复用 QtOption 红色行，不自绘勾或拼 ✓；普通菜单复用统一选择壳，状态用 selectedIndex）。

### 6.16 歌单详情的收藏红心统一（2026-10 修复）

**用户原话**：「把本地歌单详情的删除和在线歌单收藏保持一致为红心收藏」。追问后定稿：**本地歌单的「取消收藏」就是删除**，但必须二次确认。

改前本地歌单详情页 hero 里是一颗红色垃圾桶按钮（窄屏圆钮内是 `font-size:12px` 的「删除」二字，宽屏是整条「删除歌单」胶囊），与在线歌单的红心并排两套语义。现在两处都只剩**一颗红心**：

| 场景 | 红心状态 | 点击 |
| --- | --- | --- |
| 在线歌单 | `player.isPlaylistSaved(pl)` | `toggleSavePlaylist` → 「已收藏歌单」/「已取消收藏」 |
| 本地歌单（`platform === 'local'`） | 恒为实心 `heart-fill` | 弹确认框，确认后 `deleteLocalPlaylist` |

**为什么本地歌单红心恒为实心**：`isPlaylistSaved()` 只扫 `savedPlaylists`，而本机建的歌单在 `localPlaylists` 里——照原样调用它，本机自建歌单的红心永远不亮。语义上「自己的歌单」按定义就在收藏里，不存在「未收藏」这个状态，所以在 `playlistSaved` 计算属性里对 `platform === 'local'` 直接 `return true`，不去改 store 的判定（那会影响收藏列表页的其它调用点）。

**为什么本地歌单不走 `toggleSavePlaylist`**：它做的是「从 `savedPlaylists` 增删一条元数据 + 推一条 likePlaylist 增量」，而删本地歌单要摘掉整个歌单（`deleteLocalPlaylist` 会同时清理 `localPlaylists`/`savedPlaylists` 并按 pid 移除歌曲归属）。两者不可互换，所以 `toggleSave()` 在开头按平台分流。

**确认文案必须说清后果**：标题从「确认删除」改为「取消收藏」，正文点明「本地歌单取消收藏即删除：该歌单内的歌曲收藏将一并移除；其他歌单中的收藏不受影响」——否则用户会以为只是从收藏列表摘掉、回头还能再加回来。

**同时删掉的死代码**：`isDeletableLocal` 计算属性、`.delete-btn` / `.delete-btn-text(-wide)` / `.whero-del` 三个样式类，以及随之不再使用的 `qtFontDualPx` 导入。静态检查器不查未使用的 CSS 类和导入，所以这类残留只能靠人工清理——改动后 grep 一遍类名确认无引用。

### 6.17 全站加载态统一为骨架屏（2026-10 `qt-skeleton-list`）

**需求（用户原话）**：「你帮我把全部页面的加载都需要使用【骨架屏】」——所有页面的转圈
（`qt-loading`）和「加载中...」文案都要换成骨架屏。

**为什么新增 `components/qt-skeleton-list/` 而不是每页手写骨架**：§6.7 的接法是「页面自己把
真实行复制一份、逐节点写骨架几何 + 自己挂光带 + 自己排错峰时间轴」。全站十几个页面照抄一遍，
每个页面 ≈32 条内联 `style` 字符串，几何还会各自漂移。把「形状」抽成一个组件后，页面只剩
`kind` + `rows` 两个必填 prop。

**为什么形状是个 `kind` 枚举而不是基于 `qt-skeleton` 拼**：`qt-skeleton` 是单块原语，一行
媒体行要 4 个块（封面 + 两行文字 + 尾部控件），一屏 6 行 = 24 次内联样式计算 + 24 个组件实例；
`kind` 方案下这些是静态扁平 class，且每个形状的尺寸都逐条对齐一个真实行类：

| `kind` | 对齐的真实行 | 竖屏 / 宽屏 行高 |
| --- | --- | --- |
| `song` | `qt-song-row-lite`、`pages/search` `.row`、`pages/playlist` `.song-item`、`pages/daily` `.song-item`（2026-10-19 起） | `128rpx` / `82px` |
| `row` | 首页 `.song-row`、`.wide-song-row`、`.wide-chart-row`（封面 + 两行文本 + 尾部播放钮，**无** 右侧箭头） | `136rpx` / `54px` |
| `tile` | 首页 `.shelf-card`、`.wide-playlist-card`（竖卡：方形封面 + 两行文字） | 封面 = 卡宽 |
| `card` | 列表卡：两行文本 + 播放钮 + 更多（原 `pages/daily` `.song-card`；该页 2026-10-19 并入歌单详情模板后**已无调用方**，形状保留备用） | `124rpx` / `62px` |
| `chart` | `pages/chart` `.chart-row`（+ 右侧箭头；**已无调用方**，2026-10-24 起排行榜改用 `rank`，形状保留备用） | `116rpx` / `54px` |
| `rank` | `pages/chart` `.rank-card`（QQ 式榜单卡：卡头标题 + 左封面右三行歌） | `≈296rpx` / `≈156px` |
| `notice` | `pages/notice/list` `.n-item`（图标 + 标题 + 摘要 + 箭头） | 自适应 |
| `feedback` | `pages/feedback` `.fb-item`（徽标 + 标题 + 正文 + 时间/发布） | 自适应 |
| `text` | 公告详情 / 歌词这类纯段落 | 单行 `26rpx` / `15px` |

**`row` 与 `song` 的区别**：`song` 对齐的是「曲库/搜索/歌单详情」那种带红心与更多按钮的行，
行尾要留两个控件位；首页的行尾只有一个播放钮，右侧也没有箭头，用 `song` 会多出两块占位、
`chart` 会多出一个箭头，所以补一个 `row`。它的分隔线在竖屏走 `border-bottom`、宽屏走
`border-top`（真实行 `.wide-song-row` / `.wide-chart-row` 就是上边框），两个色都写进 `cardSurface`，
避免宽屏下每条分隔线错位一格。

**`tile` 的三个专属 prop**：`cardWidth` 同时决定卡宽与方形封面边长（真实卡面就是「封面 = 卡宽」）；
`gap` 覆盖形状自带的横向间距——首页歌单架的间距是按窗口宽算出来的（`shelfGapPx`），
组件里算不出来；`nowrap` 决定单行横滑还是换行网格（首页竖屏歌单架 vs 宽屏歌单网格）。

**`columns`**：`>1` 时每块按 `100/columns%` 切分并换行，用于首页宽屏两列歌曲行那种「`width:50%` 定宽」
的真实行（旧每日推荐页的宽屏两列随 2026-10-19 模板合并消失）。骨架单列铺满时用不上。

**三种接入形态（页面按容器类型三选一）**：

1. **`scroll-view` / 非虚拟列表 → 整层覆盖 + 错峰浮现**：外层 `.sk-host{position:relative}`
   同时包住真实行与骨架层，真实行 `:style="reveal.itemStyle(i)"`，骨架层后写（天然画在上层），
   传 `:revealed="reveal.revealedCount.value"` / `:lifted` / `:shining`。`pages/chart`、
   `pages/search`（综合 Tab）走这条。
2. **原生 `list-view`/`list-item` → 骨架独占一条 `list-item`**：`v-if="loading && items.length == 0"`
   包一个 `QtSkeletonList`，全部用默认值（`revealed=0` 即所有骨架行常显、`lifted=false`、
   `shining=true`），数据到了整条 `list-item` 被真实行替换。`pages/artist`、`pages/daily`（2026-10-19 起）、`pages/notice/list`、
   `pages/playlist`、`pages/search`（四个分 Tab）走这条。
3. **首页（多块独立数据源、逐块上屏）→ 逐块 `v-if`，不进 overlay、不做错峰**：
   每块各自 `v-if="loading && <该块数组>.length == 0"`，骨架写在真实 `v-for` 前面，
   全部默认值。`pages/home` 走这条。

**为什么 `list-item` 方案要放弃错峰浮现**：仓库里 `<list-item[^>]*:style` 的匹配数是 **0**——
从来没有哪个 `list-item` 带过内联样式。要按行错峰就得把 `:style` 绑到原生单元格上，风险大于
收益；而骨架层与真实行的高度相同（`list-item` 是固定高度），整条替换不会留白闪。因此这四页
不引入 `use-qt-reveal`。

**`list-item` 方案的三条硬约束**（照抄同页 `empty-item` 的既有写法）：

- 骨架条目**恒只有一个子节点**（`QtSkeletonList` 本身）；
- 高度**写死**（`pages/search` 的 `.sk-item` 是 `640rpx`/`410px` = 5 行 × 行高），
  因为 §6.7 注释里的同一条教训：`list-view` 虚拟滚动按可变高度预估会抖动；
- 位置放在 `v-for` **之前**（尾部状态条目仍在最后），不要夹在 `v-for` 与尾部之间。

**为什么首页用第三种**：首页没有 `list-view`，但它是三路并发（推荐歌单 / 榜单 / 新歌）且
**各自到达即上屏**——用第一种的整层覆盖，任一源晚到就得让整页骨架陪着等；用逐块 `v-if`，
先到的块立刻换成真实行，晚到的块继续扫光。又因为 `v-if` 每次加载都重挂新实例，
`revealed`/`resetReveal()` 那套记账在首页纯属开销（组件重新挂载时 `revealedCount` 天然回到 0），
所以不引 `use-qt-reveal`、不传 `lifted`。骨架是非 lifted 的 `position:relative` 正常流，
正好占住真实行的位置，不会盖住内容。

**骨架组件不能直接当 `flex-direction:row` 容器的子节点**：组件根节点是 flex item，塞进
`row` 或 `row+wrap` 网格里会被压成内容宽，`width:50%`、`100/columns%` 的基准全错、换行也失效。
首页因此在 `.wide-song-grid` / `.wide-playlist-grid` 里各包一层 `.sk-fill{width:100%}`。

**`revealed` 的语义与 `reveal.resetReveal()` 的强制性**：`revealed` 之下的行 `opacity:0`、
之上的行 `opacity:1`（与真实行互补）。`revealedCount` 在一轮结束时停在 `QT_REVEAL_ALL(999999)`，
所以**每一轮加载开头都必须 `reveal.resetReveal()`**，否则第二轮 `i >= 999999` 恒不成立、骨架
行永远透明。同理 `startReveal(n)` 的 `n` 要取 `Math.min(真实行数, SKELETON_ROWS)`——榜单/每日
推荐可能几十行，逐行错峰要好几秒。

**页面另需两个初值修正**：

- `loading` 初值必须是 `true`（原先多为 `false`）：加载在 `onMounted`/`onShow` 里发起，
  首帧若按 `false` 渲染会先闪一下「暂无数据」空态，再跳到骨架；
- 骨架容器**不要复用页面的 `.empty`**：那里通常带 `padding:140rpx 0` + 居中，会把骨架压窄。
  新建 `.sk` / `.sk-item`，`padding:0` + 与真实行相同的左右内边距。

**`pages/chart` 骨架三处修正（2026-10，用户反馈「排行榜的骨架屏不全」）**：

1. 骨架层原先直接挂在 `.sk-host`（`row+wrap`）下，正中上面「骨架组件不能直接当
   `flex-direction:row` 容器的子节点」那条禁忌，被压成内容宽 → 按首页接法包一层
   `.sk-fill{width:100%}`；
2. 竖屏下骨架行**自己没有宽度**：`.qt-skl-mrow-chart` 只在 `cardWidth > 0` 时才有行内 px 宽，
   而真实 `.chart-row` 是 `width:100%`，于是灰色条只有「封面 + 两行文案」那么宽 →
   页面按实测 `scroll-view` 宽减去 `.chart-grid` 的左右 `24rpx` 内边距，把 px 行宽传给
   `cardWidth`（宽屏照旧传网格卡宽；Vapor 下百分比宽度要有定宽父级，不能用 `width:100%` 糊）；
3. 块数由写死 6 块改为按「一屏能铺多少块」算：`实测可视高 ÷ 单块步长` 向上取整、再 +1 块
   兜住折行边缘，宽屏再乘列数（2/3/4），并保留「真实行更少时骨架跟着收窄」的分支——
   写死 6 块时竖屏只盖住半屏、宽屏 4 列只盖住一行半，下面一大片空白。错峰 tick 数**单独**
   封顶 16 块：宽屏 4 列时块数可达 40+，逐块 60ms 要两秒多，真实内容会迟迟不亮。

**故意保留转圈的场景（不算「页面加载」）**：

| 场景 | 位置 |
| --- | --- |
| 列表底部「加载更多」 | `pages/playlists:140`、`pages/artist:151`、`pages/feedback:67`、`pages/search` 四个分 Tab 的 foot-item |
| 长耗时操作遮罩（扫描/导入/下载/打卡） | `pages/playlist-import`、`pages/collection`、`pages/source-pack`、`pages/profile`、`pages/download` 的 `beginLoading` |
| 分享卡内的歌词占位 | `pages/share-card`（用 `kind="text"`，但 `:shining="false"`——那块会被截图导出） |

**已知取舍（2026-10-22 已收口）**：`pages/artist` 曾有自己的 `.row-item-wide`(20px) 套 `.lite-row-wide`(24px) = 44px 缩进，
与 `.list-head-wide` 的 24px 不一致，靠骨架侧 `.sk-item-wide` 补 20px 勉强对齐。歌手页并入歌单详情模板后
真实行改为 `.song-item-wide { height: 82px }`（缩进完全交给 `qt-song-row-lite` 的 `.lite-row-wide` 24px），
`.row-item-wide` / `.sk-item-wide` 一并删除，`pages/playlist` 与 `pages/artist` 两页现在逐项同值。

### 6.18 宽屏工具页就地托管（2026-10 新增 `qt-wide-workspace`，同月改单活动 pane）

宽屏 rail 的五个工具入口（搜索/每日推荐/歌单广场/排行榜/设置）不再「导航到页面」，而是把目标页作为**组件**挂进当前 tab 页（官方 page-as-component，HBuilderX 4.71+，`docs/page.md`、`docs/adapt.md`）。

**为什么必须这么做（真机取证，MuMu 1920x1200）**：uni-app x 在 app-android 上一页一个 Activity——tab 根页驻留 `UniAppActivity`，其余页面各起一个 `UniPageActivity`。新 Activity 内容首帧之前 Android 先画系统起始窗，而 `UniPageActivity` 的主题没覆写 `android:windowBackground`，每点一次工具入口必然有约 4 帧 / 133ms 的整窗近白（屏录逐帧实测 near-white 99.94%）。`animationType` 只能改形态关不掉它：`none`＝整窗白闪，`slide-in-right`＝白带横扫全屏还把常驻 rail 一起推走，`fade-in`＝与原生白底合成后更亮（均真机实测否决）；39 条路由全配 `backgroundColor` 也无效（起始窗是窗口背景，不是页面绘制内容）；`uni.preloadPage` 在 uni-app x 不支持。就地托管是同 Activity、同帧换内容，起始窗根本不会出现。

**机制**（状态在 `composables/qt-wide-workspace.ts`，渲染层是 `components/qt-wide-workspace/qt-wide-workspace.uvue`）：

- 状态只有 `route`（当前托管的工具路由）与 `openSeq`（每次打开都递增的序号）。`qtOpenWideTool(url)` 在「宽屏 + 栈顶是宿主 tab 页」时写状态并返回 true；`qtCloseWideTool()` 清路由（返回是否真的关了东西）。宿主只有发现/我的两个 tab 根页——覆盖层由它们各挂一份、传 `host-route` 互斥，栈顶是谁谁那份可见。
- **页面槽位（2026-10-27 解耦）**：覆盖层组件不 import 任何 pages/* 工具页——六个工具页由两个宿主 tab 根页以默认插槽传入（每份 `v-if="qtPaneOn(route)"`，谓词从 composables/qt-wide-workspace.ts 导出；`.qtww-pane` 样式随插槽内容落在宿主页作用域）。qt-ui 从此对业务页面零反向依赖；新增工具页 = composables 的 `QT_WIDE_TOOL_ROUTES` + 两个宿主页各加一行 import 和一个 pane。
- `qt-nav.ts` 的 `qtRailNavigate()` 三层降级：① 栈顶就是宿主，直接托管；② 栈里有宿主但栈顶不是它（歌曲页/歌单页/设置子页里点 rail），先 `navigateBack(delta, "none")` 一次退回已画好的宿主窗口、成功后再托管；③ 深链直达子页（栈里没有宿主），才 `navigateTo`（宽屏同样 `none`）。
- 宿主页 `onBackPress` 先 `qtCloseWideTool()`：返回键先收掉托管工具页，再走原逻辑（发现页的双击退出）。切 tab（`qtRailSwitchTab`）复用 `qtSwitchTab`，目标切换成功后才关闭原 pane；没有旧版 300ms 强制重跳。
- 托管中的工具页是 page-as-component 形态，`getCurrentPages()` 读到的是宿主路由：`qt-page-frame` 在 setup 阶段读一次托管状态固化成 `hostedRoute` 常量（只有「托管中 + 栈顶是宿主」那一刻创建的框架层才认领工具路由），rail 高亮、设置三栏、宽度档位由此恢复正确。

**保活（2026-10-19 定稿）**：第一版用 `v-if` 分支互换实现「切换」，真机反馈「每点必频闪」——旧工具页整棵树（含 rail/底栏/内容）先被拆掉，新页建好前的一两帧露出覆盖层纯背景，且每次重挂载都重跑加载（骨架屏又来一遍）。改为**每个工具页只在首次打开时创建一次，之后切换/关闭只动 `visibility: hidden`**：App 平台不绘制、不响应交互但仍占布局（Android 3.9+ 支持，`docs/css/visibility.md`），官方多子页保活建议正是这个写法（`docs/collocation/pagesjson.md`）；`v-show` 在 Android(Vapor) 本身就不支持。收益：切换＝同帧改一个 CSS 属性，无重建闪动；滚动位置、输入内容、已加载数据全部保留，第二次打开瞬时恢复。代价：用过的工具页常驻内存（宽屏目标设备可接受）；页面作为组件保活后其 `onShow` 挂在宿主页上、随宿主页一起触发，但各页加载都是幂等 ensureLoad，只有多余请求、没有正确性问题。

**更正（2026-10-25）：本段 visibility 互切方案已废弃，改为「单活动 pane」。** 互切在真机 Vapor 上有四类翻车：隐藏 pane 漏画（设置栏叠在排行榜左边）、切出的 pane 整块不渲染（榜单 tab 行下面全空）、关闭后宿主重挂失败（我的页白屏点击全无响应）、RecycleList 在 hidden pane 上 onScrollStart SIGSEGV。现实现：覆盖层根 `v-if="ws.route.length>0"`，每个 pane `v-if="paneOn(route)"`——只有当前托管路由那一份挂载，切换即换挂。代价：每次切换重挂 16~300ms、骨架屏重跑、滚动位置与输入内容不再保留；换来状态机绝对简单。

**边界**：窄屏、深链、栈顶不是宿主页时新调用 `qtOpenWideTool` 仍返回 false，调用方回落原生导航；设置总览中栏点子页仍走 `uni.navigateTo`。2026-11 宽屏收窄不再清路由：已经打开的**同一活动 pane**继续全屏展示，保留输入/结果/滚动，停靠 rail 与播放栏只在 `isWide` 时渲染；框架窄屏标题返回与宿主页硬件返回均先关闭可见工具。跨断点不自动 `navigateTo`、不改变 `openSeq`、不重挂工具，也不恢复多隐藏列表保活。栈顶是深页或另一宿主时仍隐藏原宿主覆盖层，返回后由刷新号重估。

### 6.19 歌单数字口径：详情不显示播放量，列表统一「万/亿」（2026-10 修复）

**用户原话**：「所有歌单详情里面都不需要显示xxx播放，全部去掉，列表展示需要换算成xxx万这种」。

- **歌单详情**（`pages/playlist/index.uvue`）：宽屏左栏 `.whero-count` 与竖屏 hero `.playcount` 的「xxx 播放」行整体移除——两处均改为 `v-if="type == 'album'"`（专辑详情的「N 首」数量行保留，歌单态不再渲染），对应骨架行（`.wsk-l4` / `.hsk-l3`）同样仅专辑态渲染，避免歌单加载完成后数量行凭空消失。
- **列表与统计的播放量统一换算**：`services/format.ts` 的 `formatBigCount()`（≥1 亿显示「x.x亿」、≥1 万显示「x.x万」、其余原样）为全站唯一实现。此前 `pages/home` 歌单卡与 `pages/stats` 大数字各持一份同语义的本地 `formatCount`，而 `pages/search` 歌单结果卡的播放量是裸数字从未换算——三处口径已收口到同一实现（home/stats 以 `const formatCount = formatBigCount` 别名保持模板调用不变）。
- 新增播放量/计数展示一律 import `formatBigCount`，不要再写本地换算。

### 6.20 首次启动免责声明由后台下发（2026-10 新增 `qt-first-run-disclaimer`）

**用户原话**：「将qt-uniappx也支持该功能」（qt-pc 已先把这份声明从代码硬编码改成后端下发，这里对齐）。

**数据流**：后台「消息管理」发一条开屏公告（展示位含开屏 + 填「条款版本号」`terms_version` + 可选「读秒」`read_seconds`）→ 客户端 `App.uvue` 启动第 3 步 `useDisclaimerStore().init()` → `stores/disclaimer.ts` 的 `pickDisclaimer` 从 `app/message/active` 里认出它 → `qt-first-run-disclaimer` 展示。**代码里不存正文**，改文案不用发版。

- **判定唯一依据：开屏位 + `termsVersion` 非空。** 服务端不认这个字段（它只负责把带版本号的公告渠道改写成 App 六端并强制 `dialog_closable=1`），认领完全在客户端。这个判据有两个消费方必须共用一份 `isDisclaimerNotice()`（`stores/disclaimer.ts`）：① `pickDisclaimer` 认领；② `stores/notice.ts` 的 `buildSplashQueue` 把它从普通开屏队列里摘掉。两处写岔会出现「同一条公告弹两次」或「声明被当成普通开屏公告弹出来，用户勾了『今天不显示』就把声明跳过了」。
- **普通公告千万别填条款版本号**，否则会被判成声明、从开屏队列消失。
- **读秒门禁**：`readSeconds`（0 = 不读秒，客户端夹在 0..60，与后台表单 `max=60`、astral `FeedbackNoticeService.clampReadSeconds` 三处同口径）。这个弹窗遮罩不可点、没有关闭键，读秒是唯一能锁住用户的开关，也是唯一可能把用户锁住的风险点，所以上限必须存在。
- **不与 `qt-notice-splash` 混用的理由**：普通开屏弹窗有「今天不显示」复选框、可点遮罩关闭、`dialog_closable=0` 时点「我知道了」直接 `exitApp()` —— 这三条对免责声明都是错的（能被顺手点掉 / 会退出 App）。声明要的是「必须读完、必须点确认、每次都重新读满」。
- **挂载点**：`qt-page-frame`（与 `qt-toast-host` / `qt-player-bar` 同一处），挂在 slot 之后、z-index 999。宽屏工具页托管层（`qt-wide-workspace`，z-index 1000）里每个工具页各有一份框架层，因此组件可能同时存在多个实例，可见的只有最上面那份 —— 与 toast 宿主的既有结论一致。
- **接受记录**：`uni storage` 的 `qt-disclaimer-accepted`，存 `{ termsVersion, acceptedAt }`。同版本不再弹；**版本号变了重弹一次**；记录里版本号为空（早期裸写 ISO 时刻的旧格式，或本机存储读不出来）按「已接受」处理 —— 宁可漏弹一次，不要每次启动都拦一道。读坏了当没接受过（重弹一次比永久漏弹安全）。
- **设置/关于页入口**：`pages/about` 的「应用与服务」组加「使用前请先阅读」，走 `stores/disclaimer.ts` 的 `reopen()`（只展示、不写接受记录、要重新读满秒数）。取不到声明时 `reopen()` 返回 false，界面提示一句「暂时取不到声明内容，请检查网络后重试」—— 正文在服务端，离线时点「查看」毫无反应，用户只会以为按钮坏了。
- **配色不许写死**：遮罩取 `skin.scrim`、卡片底取 `skin.sheetSurface`、正文取 `skin.text`（都内联），`<style>` 里不写颜色。`qt-notice-splash` / `qt-upgrade-popup` 那种写死 `#ffffff` 白卡的写法在深色皮肤下会得到一张白卡片压在暗界面上，新组件不要再沿袭。

### 6.21 确认弹窗与操作表的全局宿主（替代原生 showModal / showActionSheet）

原生 `uni.showModal` / `uni.showActionSheet` 是系统弹窗：**不跟随 App 全局字号缩放**（§6.8），深色主题下还是系统灰底/白底，所以一律自绘：

- **确认弹窗**：`services/confirm.ts` 的 `qtConfirm({ title, content, confirmText, cancelText, danger, showCancel })` → `Promise<boolean>`，由 `qt-confirm-host` 渲染。
- **底部操作表**：`services/action-sheet.ts` 的 `qtShowActionSheet({ itemList, title?, selectedIndex? })` → `Promise<number>`（点蒙层/取消键兑现 **-1**，空 `itemList` 直接兑现 -1 不弹），由 `qt-action-sheet-host` 复用 `qt-action-sheet` 组件渲染（滚动定位、宽屏抽屉宽度全部同源）。

两个 service 是同一配方：模块级 `ref` 状态 + 单一 resolver，**连续弹窗时上一个未决 promise 按取消收场**（不悬挂）；宿主都挂在 `qt-page-frame`（全站一个实例、一处覆盖），`tools/check-toast.mjs` 断言宿主存在且全仓不得再出现三个原生 API 的调用。调用方拿 promise 后**必须自己判下标/布尔**，取消路径（-1 / false）一律静默返回。

### 6.22 统一选择与普通弹层（2026-11）

**账号推荐来源（2026-11-12）**：[qt-recommendation-source-control](<../components/qt-recommendation-source-control/qt-recommendation-source-control.uvue>) 是两页共用的业务适配器，不是新的选择组件族。它复用 QtOption 行、全局 action-sheet、统一选择色与已有揭示/宽窄布局；首页音源切换器没有 daily/fm 独立偏好、账号/授权提示及失效请求 ID 契约，故不混用首页浏览来源。`kind="daily"/"fm"` 两份选择默认应用算法且独立持久化，取消/当前项不写，旧包与无效来源不偷选其他项。常驻触发入口放在骨架、错误和空态之外，宽屏日推位于双栏上方、非分栏日推位于列表首部、FM 位于 hero；加载私人 FM 时保留取消准备按钮。

推荐来源常规模式使用小标题、操作行、账号与说明三个层级；日推 compact 模式只显示平台名称或应用算法，名称后不追加账号，异常提示独立显示。QtOption field 使用 sm 字号，常规宽度为 320rpx / 176px、compact 为 248rpx / 160px，TV 为 224px，窄容器可收缩；桌面宽屏字段为 32px 高，手机和宽屏触控仍至少 88rpx / 44px。右侧使用 QtButton ghost 的调节图标与「管理」短标签，以 `labelWeight="normal"` 常规字重和次要文字色减轻视觉重量，按内容占宽并垂直居中，两者间隔 8rpx / 8px。整行靠左，不强制填满。长名称通过 `truncateLabel` 单行省略，完整平台与账号在下拉选项展示。日推宽屏控件位于双栏上方，双栏的封面和列表宽度沿用共享计算。下拉只用于选择来源，管理跳转取消本控件持有的弹层并使未完成的打开、选择失效。QtButton 的 `labelWeight` 默认 medium，其他按钮保持原字重。

账号候选只认当前 metadata 包 `accountRecommendations[kind] === true`（2026-11-14 用户裁定对齐桌面四源口径：wyy/qq/kg/migu 的日推与私人 FM 均可启用；KG FM 为包内只读 login 批次，无 play/hash/playtime 反馈；kw/bili 上游无账号协议不出现）。选择使用该源当前保存且开启数据授权的本人账号，不修改 meta/play 开关、首页浏览源或 AI 模式。严格等待 meta setAuth ACK、当前账号/元包/策略后直接读取官方供给，失败不回退公共或应用算法。日推保留源顺序/数量/重复，账号模式隐藏应用口味和 AI 设置；FM 入队按曲目键去重、遵循本地屏蔽，下一首仅本机动作，无官方 like/skip/scrobble。

菜单快照与全局请求 ID 共同守卫：账号/选择/插件/策略变化、卸载、其他功能替换已选请求后，旧回调不保存、不导航、不关闭别人的弹层。日推页面用请求序号/选择 revision/非秘密 Context 防旧结果重露；FM 取消/外部队列优先，只有实际接受供给才提交 cursor；行点击由 Store 同步检查实际有序队列归属，只播放当前队列对象，删除/改序后立即 stop(false) 让位、不等待心跳或恢复旧快照。在 HBuilderX 用含验签和摘要接口的原生基座验证账号插件；离线/静态门禁不等同 Native、compact/wide 观感或本人 Cookie 现网验收。

先查 [完整组件目录](<component-catalog.md>) 与源码再修改页面。选项族统一由 QtOption / QtCheckbox / QtSwitch / QtSegmented 表达状态，普通选择外壳用 QtSheet；禁止页面复制私 radio、勾号后缀、当前使用或开关。

- 浅色选择 `#d93c43`、深色 `#ff7378`，来自 [selection](<../composables/selection.ts>)，独立于可换肤 accent。选中红优先于自定义 action color；未知 ID / 无效 index 不默认选首项。成功、签到、签名、收藏、播放 current 和路由不是设置选择。
- QtOption 提供 `label / description / selected / disabled / kind(row|chip|card|field) / color` 与无参 `select`，leading/default slots；字段 `fitContent` 只收紧宽度，`compact` 才会进一步收紧尺寸且默认关闭；设置总览按行类型启用，首页音源切换器不启用。QtCheckbox 保 `checked / disabled / size` + `change(boolean)`；QtSwitch 保 `modelValue / disabled` + `update:modelValue / change(boolean)`，业务只接一次赋值或反转。
- 排行榜音源标签（2026-11-07）使用 QtOption 的可选 `singleLine=true`：标签不折行，内部容器不收缩，完整宽度由 `qtOptionChipWidthPx(label, true)` 预留选中加粗与字体差异；选中前后不改变宽度，横竖屏溢出都横向滚动。保留显式 chip border-box 高度和行内边距，避免原生 min-height 重复叠加 padding 导致裁切。正文的“排行榜”大标题与来源/缓存/时间摘要移除；窄屏刷新复用 frame 标题栏动作，宽屏因无标题栏而放在顶部音源行右侧。刷新进行中忽略重复点击，失败保留现有榜单并用统一 toast 提示。
- QtSheet 提供 `visible / title / subtitle / dismissible`、`update:visible / close`、default/footer slots，窄屏底部、宽屏居中；busy 的关闭权限在 model 更新前拦截。必须挂在整窗内容层，而非小 trigger 内。当前普通壳不保留旧延时关闭 timer 动画。
- QtActionSheet = Sheet + Option + [selection reveal](<../composables/use-qt-selection-reveal.ts>)；复用原 `actions / selectedIndex / select(action,index)` API。首帧 / 打开 / 异步内容 / 外部状态 / 字号 / 窗口变化揭示当前项，每实例唯一 ID、代次取消、卸载清理。
- [全局 action-sheet 服务](<../../../services/action-sheet.ts>) 快照 items/colors；空请求、替换、取消和无效 pick 清理全部可见状态，兑现 Promise `-1`。requestId 每次递增，连续相同清单仍重新定位；不追踪调用方未传入的新状态。
- 歌单 picker 单曲本地 draft，取消不提交；batchMode 立即 toggle 并等宿主回灌，两个独立实例不能合并。普通 picker 不再按兼容的 anchorTop 弹出小 popover，改统一 Sheet；列表打开 / 内容变化露出首个已选项，不在每次本地 draft 点击时抢滚动。
- 特殊右侧抽屉、队列、anchored 菜单、强制升级 / 公告 / 免责声明及连续颜色 / 进度控件保专门业务契约，不机械搬进普通壳。
- 倍速 / 睡眠共用 [player-setting-options](<../../../services/player-setting-options.ts>)；-1 是播完当前歌曲，正数为实际分钟，0 关闭，选中按原请求 preset，不按倒计时余量近似。

验证：`npm run check` 含 `check:ui-selection`，比对全部组件目录、红色 / 索引 / 滚动纯函数、真实操作表状态机、调用迁移与复用规则；仍须真 Android / Harmony 编译和设备视觉 / 滚动验收，不用静态 green 冒充运行验证。

## 7. 主题与皮肤系统

### 7.1 令牌模型

皮肤对象不只包含背景色：

```ts
type QtSkin = {
  id: string;
  name: string;
  accent: string;
  accentSoft: string;
  background: string;
  surface: string;
  surfaceStrong: string;
  text: string;
  textMuted: string;
  border: string;
  backgroundImage: string;
  overlay: string;
};
```

### 7.2 预置皮肤

首批预置：

- `linen`：暖白、珊瑚红、轻量卡片；
- `graphite`：深灰、红色 accent、Steam 风格；
- `aurora`：蓝紫、半透明 surface、音乐氛围；
- `custom`：由用户配置的颜色和壁纸。

### 7.3 主题持久化

UI 库内部的运行时皮肤状态统一放在 `uni_modules/qt-ui/stores/theme.ts`；业务侧只通过该 store 的公开 API 使用，不再在页面中维护第二套主题状态。存储内容必须是 JSON 可序列化的纯数据，不能将组件实例、函数或平台对象写入 storage。

建议 key：

```text
qt-ui-skin
qt-theme-dark
```

### 7.4 背景图片策略

背景图片支持：

- `/static/...` 本地资源；
- 平台允许的远程 URL；
- 业务层经过下载或缓存后的本地路径。

显示层次必须固定为：

```text
页面背景色
  ↓
背景图片
  ↓
遮罩层
  ↓
内容 surface / 卡片 / 控件
```

背景图片加载失败时，页面仍然必须使用背景色正常显示。

### 7.5 自定义配色取色器（2026-10 升级：滑动条 + 色码直输）

`pages/theme` 的「自定义配色」卡把 6 个颜色令牌（accent / background / surface / text / textMuted / border；overlay 故意不给编辑，预置是 `rgba()` 半透明写法，换成纯色会把壁纸整块盖住）暴露给用户。取色入口与精度契约：

- **行内只显示结果**：每行 = 色块 + 名称 + 当前色码（`monospace`）+ 右箭头，整行可点开取色面板，当前行加 `custom-row-on` 底色。**行内不放可点色带**——原来是 24 段色相带，一档 15 度，用户点不准。
- **面板内三根色带只做参照**：色相 24 段 / 饱和度 16 段 / 明度 16 段纯色块（Vapor 禁 `linear-gradient`，只能用一排纯色 view 拼），仍可点选做粗调。
  **分段之间不画任何描边、不留缝**——给每段加 `border` 会把整条色带碎成一格一格的方格，颜色不再连贯（2026-10-20 用户反馈「我不想看到这种方框的，很难看，一点都不连贯」）。圆角只由外层 `.picker-rail` 的 `border-radius` + `overflow:hidden` 裁出，中间段是直角拼贴。
  当前值不靠色带上的选中框表示，只由**下方滑动条的滑块** + **标题右侧的数值读数**表示（两者已经足够，再叠一层框反而是噪声）。
- **精确取值用原生 `<slider>`**：色相 `0–359`（`HUE_MAX=359`，0 与 360 同色避免重复值）、饱和度与明度 `0–100`、`step=1`；`@changing` 与 `@change` 都落到 `applyRailValue()`，拖动过程中面板顶部的预览色块与色码读数实时更新（皮肤本身要等点「使用此颜色」才落值）；数值读数（`43°` / `80%`）显示在色带标题右侧。
- **滑动条不会抢纵向滚动**：runtime 的 touchmove 只在横向位移大于 4px 且大于纵向位移时才 `preventDefault`（`uni-app-x-framework-dev.js` slider 组件的 `B2()`），所以面板放在 `scroll-view` 里上下滑仍然正常。
- **支持色码直输**：面板底部单独一行「色码 + input + 应用」，接受 `#RRGGBB` 与省略 `#` 的 6 位写法，回车（`@confirm`）或点「应用」生效。用户手输的色码原样保留在 `pickerTypedHex` 里，**不经过 HSV 往返取整**（`#3f6fd8` 往返会变成邻近色）；一旦拖动滑动条或点色带/预置就清掉 `pickerTypedHex`，回到 HSV 派生。
- **输入框文本独立于 HSV**：`pickerHexInput` 与 `pickerHex` 分开，拖动时用 `syncHexInput()` 回填，避免用户正在打字时被拖动结果改写。
- **面板仍在卡片内普通文档流**：卡片 `overflow:hidden`，绝对定位浮层会被裁掉，不做弹窗。
- **非 hex 值也要能开局与落值**（2026-10-20 修复）：预置皮肤里有 `rgba()` 半透明令牌（卡片 `rgba(255,255,255,0.78)`、描边 `rgba(25,29,38,0.08)`），旧实现只认 `#RRGGBB`，导致这些行点开是「预览纯黑 + 滑块全 0」的假起始状态，应用后还会把半透明悄悄变成实色。现在：
  · `swatchOf()` 只要求「渲染层认得」（hex / `rgb()` / `rgba()`）就原样显示，不再回落；
  · `parseColorRgb()` 统一解析 hex 与 `rgb()/rgba()` 三通道，`hexToHsv()` / `inkOf()` 都走它；
  · 应用时用 `alphaOf()` 读该字段原本的不透明度、`withAlphaOf()` 还原成 `rgba()`，于是「卡片」调成紫色后落值是 `rgba(128,0,255,0.78)` 而不是纯 `#8000ff`；用户手输色码时按输入原样落值（不受此影响）。
- `slider` 的写法规格同 `pages/equalizer`：`:block-size` 用 kebab-case、`track-class` / `track-active-class` / `thumb-class` 走 `externalClasses`；滑块尺寸宽屏 18、竖屏 24（`pickerBlockSize`）。
- 校验：`npm run check` 全绿（76 files / 0 errors）。

## 8. 使用方式

### 8.1 页面外壳（全站统一）

所有业务页面使用 `qt-page-frame`（旧 `qt-page` / `qt-ui` 根组件已废弃，无页面使用）：

```vue
<script setup lang="ts">
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
</script>
```

```vue
<template>
  <qt-page-frame width-kind="flow">
    <!-- 页面内容 -->
  </qt-page-frame>
</template>
```

`qt-page-frame` 读取 `themeStore.skin.background` / `backgroundImage` / `overlay` 渲染底色、壁纸与遮罩，
宽屏按 `width-kind` 选择内容形态与上限，`max-width` 只可进一步收紧；沉浸式页面（播放页 / MV 播放页）传 `full-width`。业务页面根节点保持透明，不要再写不透明背景色，否则会盖住皮肤背景和壁纸。设置族 / 我的页族子页在三栏模式下由 frame 复用各自的总览（`qt-settings-overview` / `qt-profile-overview`）作为中栏，并把内容宽度 cap 到右栏；页面自身仍只负责 slot 内容。

`full-width` 的安全区归页面独立消费：frame 内容底部 padding 为0，宽屏 shell 也不加状态栏 padding，不依赖跳转瞬间可能滞后的路由识别。播放页竖屏舞台使用一次 `safeBottomPx` margin，宽屏使用一次底部 padding；唱片、歌词、底部工具预算与父级实际高度一致。三键导航切换时完整窗口845/安全区42和已避让窗口803/安全区0的工具底边应相同。`check-responsive-layout` 直接执行实际 frame/stage 绑定，检验旧值多减42px的复现、正负 inset 回调、手势导航、宽窄屏和不同字号下完整工具行可见；此回归不替代设备绘制验收。

### 8.2 在业务页面中组合

```vue
<template>
  <qt-page-frame width-kind="flow">
    <view class="page-grid">
      <qt-card title="最近播放" />
      <qt-card title="推荐歌单" />
    </view>
  </qt-page-frame>
</template>
```

业务页面的 class 必须保持扁平，不要依赖 Qt UI 内部 DOM：

```css
.page-grid {
  flex-direction: row;
}
.page-grid-item {
  flex: 1;
  margin-right: 16rpx;
}
```

## 9. 编译与验收清单

每次新增或修改组件必须完成：

1. HBuilderX 真正运行一次 Android 或 iOS App；
2. 检查 Vapor CSS 编译日志；
3. 检查移动端 375px 左右宽度；
4. 检查宽屏至少 1024px 宽度；
5. 检查深色、浅色、预置皮肤和自定义壁纸；
6. 检查背景图失效时的降级显示；
7. 执行项目自检：

```text
npm run check
```

8. 对以下字符串进行扫描，发现业务代码新增时必须处理：

```text
. .
max-width: 100%
:last-child
:first-child
linear-gradient
backdrop-filter
```

## 10. 页面适配状态

所有业务页面都必须使用 `qt-page-frame`，基础响应式外壳已经覆盖：

- 首页、音乐库、搜索、我的、设置；
- 歌手、排行榜、每日推荐、下载、历史记录；
- 下载设置、日志、缓存管理；
- 歌单详情、歌单广场、MV、公告、反馈；
- 登录、注册、找回密码、资料编辑、统计、关于和主题设置。

**全站页面均已具备宽屏覆盖**（2026-09 补齐第二批：公告列表/详情、反馈列表/详情/提交、统计、排行榜、每日推荐、歌手、歌单广场/详情、下载、历史、MV、主题、登录、找回密码、资料编辑、关于、播放页）。规则统一：

- 每页引入 `useQtLayout()`，`layout.isWide` 为唯一宽窄屏判据；
- 节点绑定 `xxx-wide` class（与 dark/active 态共存时用数组 `:class`），`<style>` 末尾追加同名单条 px 规则；
- 表单类卡片（登录/注册/找回密码/资料编辑/反馈提交）限宽 `420px` 居中；阅读类（公告详情/反馈详情）限宽 `640px`；
- 播放页为全屏沉浸页（`full-width`）。宽屏骨架（2026-09 定稿）：上部 `wide-body` 左封面（**纯展示，无点击事件**，长按查看大图只在竖屏保留）+ 右信息面板（track-head 标题/歌手 + 歌词区常驻，队列预览已移除）；进度条与播放控制条移出右栏、改为页面底部通栏，主播放键为白圆底 + 深色图标；收藏/下载/换源/音质/队列五个工具按钮全部收进底部控制条右侧的 `control-tools-wide` 组（顶部不放大工具，队列面板仍为居中悬浮 `560px`）。封面**不做旋转动画**（方形封面旋转会露出对角、越出卡片边界）；
- 播放页导航 `navStyle` 高度必须 = 状态栏(padding-top) + 内容高（宽屏 `sb+52px`、竖屏 `statusBarRpx+96rpx`）——固定高度会让按钮上下溢出被 Android `clipChildren` 裁平；竖屏封面/歌词为两态切换（点封面进歌词页并隐藏封面，点歌词返回封面），切换靠 `@click`（uni-app x Vapor 下 `@tap` 不可靠）；
- 歌曲行/迷你播放器/音源切换器/ActionSheet 的宽屏尺寸由 `uni_modules/qt-ui` 组件内部处理，页面不重复覆盖。
- 首页音源选择器与搜索、通知统一为 `surface` 底色与 `border` 描边的圆角矩形，不再使用灰底胶囊。竖屏高 88rpx、圆角 16rpx、间距 12rpx；宽屏高 40px、圆角 10px、间距 10px。名称用正文色、23rpx / 13px 动态字号，弱色箭头 20rpx / 14px；文字垂直居中不依靠固定行高，保留全局来源选择面板交互。
- 歌单广场竖屏网格：**3 列阈值 `>=340px`**（主流机型 360~412px 均为 3 列，封面约 92~109px）；`>=560px` 4 列；`isWide` 5 列。列宽 = `floor((screenWidth − 48 − gap×列数) / 列数)`，末卡 margin-right 计入防换行。**卡片形态（2026-10-24 用户定稿「歌单列表改为这种样式」，QQ 音乐同款扁平卡）**：`.card` 无底无框（原白半透明底 + 边框 + 圆角整卡包裹已删），方形封面 `border-radius: 12rpx` 即卡面，歌单名裸排在封面下方（颜色走 `theme.skin.text` 内联，不再写死深色）；封面左上角叠播放量徽标（`headset` 图标 + `formatBigCount(playCount)` 换算「x.x万/亿」，`rgba(0,0,0,0.35)` 圆角胶囊、白字，绝对定位只给 left/top——image 的 absolute 不认 right/bottom 拉伸，所以徽标套在 `.cover-wrap` 里）。骨架卡保持「方图 + 两行」同形。**错峰透明度只挂首屏头部条目**：尾部行走原生复用池滚动中不断重建，透明度挂上去会出现「占位但透明」的空白行（真机实测），`tailItemStyle` 只回尺寸。手机档（含 >=560 的平板竖屏）统一最多 **3 列**（用户反馈 4 列拥挤），极窄屏 <340px 才 2 列。分类入口（2026-10-24）：**手机档标签两行与排序条均已删**（用户要求「排序也应该放到那个里面，而不是单独在外面」），改为标题栏右侧宫格图标（`icons.ts` 新增 `grid`）→ **自上而下展开的排序+分类面板**（用户明确不要底部弹窗：`.cat-mask` 淡入 + `.cat-panel` `translateY(-101%)→0` 过渡，遮罩点击关闭；排序 chips 常驻面板顶部、点选即时生效**不关面板**，分类三列等宽格子 `catCellWidth = floor((内容宽 − padding − 2×gap)/3)`，间距走内联且**每行末列去掉右间距**否则 3 列被挤成 2 列；选中格由 QtOption 统一红色标识（2026-11），超一屏内部滚动、打开时 `scroll-into-view` 滚到当前分类；开面板先挂载再下一帧置 `.cat-panel-open`，才有 transform 过渡）；宽屏排序条 + 分类折行平铺照旧留在页首（空间够、无需收纳）。`tools/check-uvue.mjs` 的 indirectIcons 相应扩展了 `headerActions = [...]` 数组字面量识别。**面板数据健壮性（2026-10-24 二轮真机反馈）**：排序 chips 全灰的根因是 `selectedSort` 在注册表就绪前赋了空串、之后再没人纠正——`watch(sorts, immediate)` 兜底，选中值不在选项里就回落到第一项；分类列表里的「全部/全部歌单」同名项跳过（空 id 合成项是唯一「全部」，否则出现两个）；分类名过 `decodeHtmlEntities`（数据包里见过「R&#38;B」，手写实体扫描：命名表 + 数字/十六进制码点，UTS 的 replace 回调替换不稳）。
- 播放页导航标题/副标题：**长文本 ellipsis 依赖宽度约束**（area `align-items: stretch` + 文本 `flex:1; min-width:0`），字形居中用 `text-align: center`，不可用 `align-items: center`（子节点会缩回内容宽度 → 溢出被裁、省略号失效）。歌词预览区左右滑动不切歌（仅保留下滑返回）。
- 播放页背景层**不再用封面满铺底图**（2026-10 用户要求「播放详情里面的背景不要用封面的背景图片，改为无背景图片」）：删掉 `<image class="bg" mode="aspectFill">` 与平台色薄层 `.bg-tint`（后者由 `platformTint(platformKey(), 0.14)` 算色相），页面里只剩一层 `.shade`（`background-color: theme.skin.mediaScrim`，即 `rgba(0,0,0,0.52)`）。**保留 `.shade` 的理由**：播放页全部文字/图标走 `mediaText`（恒 `#ffffff`）/`mediaMuted`（恒白 70%），而浅色皮肤（linen `background ≈ #f6f7f8`）下不压暗会直接糊在浅底上；要彻底去掉这层，必须把整套 `media*` token 换成随皮肤明暗切换的 foreground 色，回归面大得多。封面图本身仍在宽屏 `.cover-img`、竖屏 `.disc-img`、队列与弹窗里正常展示，删的只是「铺满整页当背景」这一层。
- 榜单/专辑详情页 hero 由 URL 参数构建：入口页必须把 `name` / `desc` / `pic` 随 `uni.navigateTo` 传入（依赖接口回填可能拿到空，版权受限专辑即返回空数据）。
- 批量选择（§6.11）已接入歌单详情页、每日推荐页与歌手详情页：三页都复用 `use-batch-select.ts` + `qt-batch-bar` + `use-batch-actions.ts`，回执走底部居中的 `qt-toast-host`。2026-10-19 起歌单/每日两页接线一致、2026-10-22 歌手页并入：**窄屏**管理条放进吸顶 `.list-head`（`md` 档）；**宽屏**操作（含选择态批量条 `column` 档）全收进左栏封面块，列表顶不再有操作条。**选择态切换时不要给容器加/去 `border`**：`.list-head` 是定高 + 默认 `content-box`，补一条边框会让整条高出 2px，切进切出页面会跳。**只有歌单详情页显示收藏红心**（`canSavePlaylist = type != 'chart' && type != 'album'`；歌手页从无收藏钮），专辑/排行榜/歌手详情都不收藏——用户 2026-10-22 明确要求「只有歌单详情页面可以进行收藏，其他都不可以」。
- 搜索页聚合搜索（2026-10-24，对齐 qt-pc SearchPage 的聚合形态）：歌曲分 Tab 下新增「聚合搜索」开关 chip（`.agg-row`，默认关、持久化 `qt-search-aggregate-mode`），开启后由插件宿主的 `searchMerged` 入口按聚合白名单和能力选择平台，合并各源结果。歌曲分 Tab 行恒显音源徽标（`qt-song-row-lite :show-badge="true"`），翻页按 `aggregateSongKey` 跨页去重、宿主返回 `full=false` 即收尾；聚合模式每页条数 = 各源 `searchPageMax` 最小值，单源模式改为 `searchPageMaxOf(当前源)`（原写死 30）。「参与聚合搜索」白名单（[聚合服务](<../../../services/aggregate-sources.ts>)，未配置/旧空数组=默认全部，新显式全关=`[]`）：设置入口为音源平台管理的每张平台卡内 QtSwitch（2026-11-13，不再单独聚合卡片或 chips；新全关在插件调用前返回空列表，非空白名单保留暂不可用 ID），改动后广播 `AGGREGATE_SOURCES_CHANGED_EVENT`，搜索页监听并自动刷新进行中的聚合搜索。

播放器和 MV 播放页使用 `fullWidth` 沉浸式模式；其他内容页使用居中限宽模式。页面改动后需要重新运行自定义基座，不能只依赖旧页面热刷新验证宽屏效果。

### 10.1 宽屏实测结论（1600×900 模拟器，HBuilderX 5.24 实测）

以下数据是 2026-09 在 `1600×900 / 240dpi` 模拟器上用探针节点 + `createSelectorQuery` 实测得到的，是宽屏适配的**事实依据**，改布局前先读一遍：

| 项 | 实测值 | 说明 |
| --- | --- | --- |
| `uni.getSystemInfoSync().windowWidth` | `1067`（dpr 1.5） | 已经是 **dp/CSS px**，不是物理像素；`screen=1067x600`，物理像素 `1600x900` |
| CSS `100px` | 实测 `100` | **px 是绝对单位**，不随窗口宽度缩放 |
| CSS `100rpx` | 实测 `142` | **rpx = windowWidth / 750**，随窗口宽度缩放 |

因此宽屏下 `1rpx ≈ 1.42dp`，手机竖屏（`windowWidth≈400`）下 `1rpx ≈ 0.53dp`，**同一份 rpx 样式在 1600×900 上会被放大 2.7 倍**。这就是“宽屏不适配”的根因，也决定了宽屏覆盖必须用 `px` 写（现有 `*-wide` class 的做法）。

由此推出的两条硬规则：

1. **`qt-page-frame` 的 `max-width` 只在窗口比它宽时才有意义。** `width = min(windowWidth, maxWidth)`，`windowWidth` 本身就是整个窗口宽度，所以 1600×900（1067dp）小于默认 `maxWidth=1280` 时内容就是全宽 —— 这是预期行为，不是 bug；只有 `>1280dp` 的窗口（桌面浏览器、大屏平板分屏）才会真正限宽居中。想让内容在中等宽度窗口就收窄，给页面传更小的 `:max-width`。
2. **凡是按 rpx 写的尺寸都会随窗口放大。** 页面要么像首页/音乐库/搜索/我的/设置那样给每个尺寸节点补 `*-wide` 的 px 覆盖，要么接受等比放大。横向滚动行如果用脚本按 rpx 换算行宽（如首页 `chartsRowWidth`），行宽同样会被放大数倍，必须和 `*-wide` 一起切换成 px。
3. **不要用 `pages.json` 的 rpx 上限配置救场**——见 §6.6：Android 运行时未实现 `rpxCalcMaxDeviceWidth`，已用 dex 字符串检索证实。rail 占位与内容列位置必须交给 `qt-page-frame` + `qtContentWidthRaw()` / `qtContentPadLeft()`；业务页面不得再手算 `qtSideNavPad` 或 rail 左内边距。页面内部的列数、卡宽和行宽只读 `qtContentWidth()`，这样设置右栏 cap 也能自动生效。

### 10.2 窗口尺寸变化监听

`uni-app x` 没有可被组件订阅的全局 `onWindowResize` / `onResize`（`@dcloudio/uni-app` 只在页面里提供生命周期），所以 `use-qt-layout.ts` 用「低频轮询 + 变化检测」兜底：

- 首次 `useQtLayout()` 时启动 1s 间隔的监听；
- 只有 `windowWidth/windowHeight` 真的变了才写 reactive 状态（旋转、分屏、自由窗口都能触发重排）；
- `App.uvue` 的 `onShow`/`onHide` 调用 `resumeQtLayoutWatcher()` / `pauseQtLayoutWatcher()`，避免后台空转；
- 每次 `useQtLayout()` 都会先 `syncQtLayout()` 同步一次，保证跨页面导航后拿到的是最新尺寸。

### 10.3 矮横屏（`layout.isShort`，2026-10-25）

`use-qt-layout.ts` 早就导出了 `isShort = windowHeight < QT_BREAKPOINT_SHORT(520)`，但此前**全仓零消费**。它的必要性在于：`isWide` 的判据是「宽 ≥ 900 或 横屏且宽 ≥ 600」，所以**手机横屏（如 780×360）也会落进宽屏分支**，而宽屏分支里的留白/封面尺寸都是按 pad 写的。

首个消费点 = 播放页宽屏舞台（`pages/player/index.uvue`）：

- 封面尺寸原来是 `windowHeight - 108`（下限 112），780×360 时算出 240 —— 而顶部留白 + 底部三行控件之后实际只剩一百多 px，封面卡直接盖住进度行与控制行；
- 由 `composables/player-presentation.ts` 统一预算**剩余宽高**：先扣状态栏/导航、safeBottom、进度与五键播放控制、必要的独立工具次行，再给歌曲信息、封面与歌词剩余空间。2026-11-10 起实际行高与间距直接绑定同一份 metrics；工具组放不下左右两翼时迁到独立次行。触达尺寸不靠缩小按钮来换空间；safeBottom 为逻辑 px，仅加一次。封面不再以固定最小值穿透可用高度；
- 矮窗额外把三行与按钮收紧：模板给三个行容器与三类按钮追加 `-short` 绑定（`.lyric-tools-row-short` / `.progress-row-short` / `.controls-short` / `.control-side-short` / `.icon-main-short` / `.tool-btn-short`），CSS 写在 `-wide` 批次**之后**（同级单类选择器靠书写顺序覆盖）；
- `navStyle` 与宽屏 metrics 使用同一份 `statusBar + 52px` 高度，容纳带文字的风格、投屏、分享入口；短窗仍先压缩封面，两处不能使用不同的导航占位。

规则：**任何按 `windowHeight` 反算的宽屏尺寸，都要先扣掉本页固定的顶部/底部行占位，不要写 `windowHeight - 常数` 这种只对 pad 成立的公式**。

### 10.4 宽屏 Parity 清单（对齐网易云 / QQ 音乐 Pad，2026-10-25）

宽屏体验的对标基线从「能横过来看」提到「Pad 版该有的操作都在」，逐条落地如下。改这些位置前先读本节，避免又退回单入口/单档位。

**底部播放栏（`qt-player-bar.uvue`，宽屏全站常驻）** —— 原来只有封面信息 / 三键 / 进度条，Pad 上缺失的四类高频操作按 **rail 右侧实际可用宽度分档**追加（`innerWidth = windowWidth - qtRailWidth()`）：

| 档位 | 追加内容 | 说明 |
| --- | --- | --- |
| `>= 740px` | 收藏（`heart` / `heart-fill`，红色 = 已收藏）、播放模式（`repeat` / `shuffle` / `repeat-1`）、播放队列（`list`） | 收藏走 `player.showPlaylistPickerFor()`，与播放页同一套歌单选择器；模式点击 `player.cycleMode()` + toast；队列走 `/pages/player/index?queue=1` |
| `>= 840px` | 静音键（`volume` / `volume-mute`）+ 音量条（原生 `<slider>`，`audioPlayer.setVolume`） | 音量与静音**已持久化**在 `audio-player.uts`（`qt-playback-volume` / `qt-playback-muted`），无需新原生能力；`@changing` 只更新本地值，`@change` 才写盘，避免每帧 I/O |
| 更窄（中等横屏） | 只保留封面信息 / 三键 / 进度条 | 左块同时从 300 → 240 → 168px 收缩，文案列宽跟着收 |


### 10.5 宽屏多列与网格的两条铁律（2026-10-25 真机踩坑）

**1. 内联 width 干不过类内 width。** 本 Vapor 构建里，class 里声明的 `width` 会压过同
节点的内联 `style` width —— 榜单卡 `.rank-card { width: 100% }` 曾把内联的 513px 卡宽
整个压回整行，宽屏列数代码形同虚设（歌单广场 `.card` 类不含 width，内联才生效，所以
它一直是对的）。规则：**凡是要用内联/脚本控制宽度的节点，它的类里就不能声明 width**；
两种模式（竖屏 `100%`、宽屏 `Npx`）都必须走内联 —— 竖屏一侧用「内容宽 − 网格左右
内边距」的 px 兜底（见 `pages/chart/index.uvue` 的 `chartRowStyle`）。

**2. 网格容器必须有「实测出来的显式宽度」。** scroll-view 里的子节点 `width:100%`
解析不出（会收缩成子项总宽），宽屏整格会向右溢出、第二列被屏幕裁掉。所以托管工具页
的网格都要 `createSelectorQuery()` 实测外层定宽元素、把 px 写进容器内联样式
（`gridStyle`）。配套教训：**选择器必须用模板里真实存在的 id** —— 榜单页旧代码写
`#chart-scroll-` + sourceIndex，模板里从没有过这个 id，实测恒失败，`scrollWidth`
恒为 0，这个 bug 在真机上藏了两轮才被像素测量抓出来。验证手段：截图后按边框色
扫描卡片边缘坐标（`_tmp` 脚本），不要只看代码推算。
音量条为什么用原生 `<slider>` 而不是自绘轨道（2026-10-25 真机踩坑）：

- 自绘的 76px 轨道 + `@touchstart/@touchmove/@touchend` 在**宿主页底栏**能点，但一进宽屏托管浮层（`qt-wide-workspace`，`z-index:1000`）就完全收不到触摸事件 —— 同一根底栏里的 `@click`（静音、播放/暂停、收藏）都正常，只有自绘轨道的触摸穿透不到。把宽高、`z-index`、`position` 全试过无效，属于该浮层下的触摸分发限制。
- 原生 `<slider>` 一次就正常（宿主页与托管浮层都可点），而且省掉自绘轨道的 `boundingClientRect` 实测宽度、`clientX - left` 换算、thumb 绝对定位等整套代码。
- **样式只能用 class**：`slider` 的 `active-color` / `background-color` / `block-color` / `block-size` 在安卓 Vapor 模式下无效（HBuilderX 自带 schema 已标注），必须用 `track-class` / `track-active-class` / `thumb-class` 三个 class（与 `pages/equalizer`、`pages/theme` 一致）。`thumb-class` 的圆点按居中略偏左上画，需要 2px 的内缩补偿。

为什么队列入口用 `?queue=1` 而不是事件：底栏挂在 `qt-page-frame` 上，播放页是 `full-width`（`showPlayerBar` 恒 false），点队列时播放页可能还没挂载，事件必丢；`onLoad` 读 query 是唯一可靠时机（入参是普通对象，必须下标取值，`.get()` 在真机会抛 `option.get is not a function`）。

**桌面歌词入口（`pages/player/index.uvue`）** —— 原来只有「设置 - 桌面歌词」一条路径，Pad 上要翻两层。现在播放页**宽屏歌词工具行**多一个「桌面歌词」按钮（图标 `type`，颜色随 `lyricOn` 变 accent）；授权引导只在没有悬浮窗权限时用 `qtConfirm` 提示「去开启」，详细机型路径仍留在设置页（同一段长文案不维护两份）。鸿蒙走系统渲染、`hasPermission()` 恒 true，所以该分支天然只在安卓触发。

**它只加在宽屏、不加竖屏**：竖屏 `.lyric-tools-row` 是 `justify-content:flex-end` 的单行（`padding:0 24rpx`，无换行），原本就最多三个药丸（偏移 / 恢复自动 / 搜索歌词），其中「偏移」文案会随偏移值变长；在 375dp 上再塞第四个会在 `lyricPicked` 为真时横向溢出，右侧药丸没有 `flex-shrink` 兜底。竖屏仍走「我的 - 设置 - 桌面歌词」，这是手机上的常规位置；Parity 缺口本身只存在于平板。

**侧栏工具补全（`qt-side-nav.uvue`）** —— 宽屏此前**进不去「每日推荐」**：`/pages/daily-recommend/index` 的唯一入口是首页竖屏 `v-if="!layout.isWide"` 里的快捷药丸。现在 `ALL_TOOLS` 增加「每日推荐」（`sparkles` 图标，置于搜索与每日新歌之间），**不做能力门控** —— 它的候选来自历史/收藏 + 全源，规则模式恒有结果，不像每日新歌/歌单/榜单那样依赖源能力。同时 `qt-wide-workspace.ts` 的 `QT_WIDE_TOOL_ROUTES` 与两个宿主 tab 根页（`pages/home/index.uvue` / `pages/profile/index.uvue`）插槽里的 pane 列表都要加（2026-10-27 槽位解耦后 pane 列表定义在宿主页），否则宽屏会被 `qtRailNavigate` 甩到新 Activity（白闪）。

**详情页左栏自适应（artist / playlist / daily / daily-recommend）** —— 原来 `.wide-left` 写死 272px（daily-recommend 296px），900dp 平板按 `detail` 档回落后右栏只剩 316px，中等横屏只有 260px，单行放不下封面 + 标题 + 时长 + 更多。现在：

```
WIDE_ASIDE_GAP_PX = 16, WIDE_ASIDE_MAX_PX = 272(296), WIDE_ASIDE_MIN_PX = 220, WIDE_LIST_MIN_PX = 360
wideAsideWidth = clamp(MIN, MAX, qtContentWidth("detail") - 页内左右 padding - GAP - LIST_MIN)
wideCoverSize  = wideAsideWidth - 卡片 padding/border（artist/playlist/daily 减 34，daily-recommend 减 58）
```

封面与骨架的 `width/height` 必须跟着 `wideCoverPx` 走（原来骨架写死 238/114px），否则加载态与真实内容尺寸不一致会跳一下。CSS 里的 `272px`/`238px` 保留作兜底并注明「内联样式优先」。

**触达尺寸下限（宽屏）** —— 宽屏下 20–24px 的点击区在 10 寸屏上点不准，一律抬到 **32–36px**：`.search-clear-wide` 32、`.rc-check-wide` 24、`.rc-more-wide` 36、`.play-all-chip-wide` / `.all-play-chip-wide` 36、`.lyric-tool-wide` 高 32（连带宽屏基础页脚 138 / 矮窗 124px 与 §10.3 同步；独立工具次行另预算）、`.control-side-short` 36、`.tool-btn-short` 32。

**宽屏浮层尺寸夹紧** —— `source-auth` 二维码 `380rpx` 在 1067dp 窗口约 540px，超出 480px 卡片内宽（432px）会被裁：宽屏改 300px 且 `.qr-wrap` padding/圆角改 px；`playlist-import` 的解析锁遮罩卡 `320rpx` ≈ 455px 宽、57/43px 内边距太糊，宽屏改 360px / `24px 28px` / 12px 圆角。**规则：遮罩/弹层里的 `rpx` 尺寸，只要该节点宽屏可达，就必须给 `-wide` px 覆盖。**

**派生宽度算法不许有下界穿透** —— 首页歌单网格的「列数试探」原来写 `while (cols < 6 && floor((inner - 12*cols)/cols) > 200) cols++`，431dp 内宽时会从 2 列（203px）跳到 3 列（131px），**穿透自己声明的 150dp 下限**。正确写法是先算 `cols+1` 的卡宽、仍 `>= minCard` 才加列。同类「先加后算」的循环都要改成「先算后加」。

### 手机播放页与单文本跑马灯（2026-11-01）

- 2026-11-14 用户裁定起歌名由 `qt-playing-track` 单行跑马灯显示（放得下静止、溢出滚动，不再两行换行），歌手与当前歌词复用 `qt-marquee`（歌词行 26rpx/14px 弱化色）。收藏不参与文字位移，歌手行仍可进入歌手页，歌词行点击进入歌词态。歌手缺失时显示「未知歌手」，不拼接专辑。当前歌词行复用现有取词管线与逐行判定：加载中显示「歌词加载中…」，失败显示「暂无歌词」，纯音乐/间奏空行留空不前窥；旧请求不得把词或 loading 复位盖到新歌上。来源标签显示正在播放的音源与音质，长标签可独立成行；本地优先通过 `localFirstTick` 追踪晚到命中并显示“本地文件”。
- 唱机主视觉服从文字可读性：`composables/player-presentation.ts` 先预算状态栏、安全区、两行标题、歌手/来源与实际页脚行高，再给整个唱机画布余量（高度上限 613rpx，画布宽度不超过 pane 内宽）。达到宽度上限后，把剩余高度分配到唱机上方与歌曲信息上下。专辑画廊共用这份预算。短屏、大字号先保证文字和控件，压缩主视觉而不缩点击区域，必要时文字区域可滚动。
- 2026-11-10 底部控件按逻辑 px 保留触控区：紧凑进度拖动区 36px，播放键 60×60px，模式、上/下一首、队列为 44×44px，工具行最小 44px。行高、间距和字号余量由 metrics 直接绑定；来源与音质在歌曲信息标签中切换，进度附近只显示时间和实测码率。
- `qt-marquee` 公共属性：`text: string`、`sizeRpx: number`、`sizePx: number`、`color: string`、`widthPx: number`（视口上限，逻辑 px）；`weight?: number`、`active?: boolean`、`lineHeightPx?: number`（固定行高契约时锁定行高，默认字号×1.4+4）。外层只设计算好的 px `max-width`，不设固定 `width`，`flex-grow:0 / flex-shrink:1 / min-width:0` 由原生布局从首帧按内容决定宽度：短文完整静止单份展示，歌手箭头紧贴文字；长文在上限内按首页公告栏同款跑马灯无缝循环，不用省略号。内部 track/text 不缩窄，测量只决定内部文字动画，不回写外层宽度；挂载、切歌、隐藏后恢复都不能因为异步先占满再缩宽而拉动兄弟控件。歌手视口的上限来自可用行宽，字符宽度估算只用于来源是否换行的预算。
- 每实例一个原生动画、两份同文 text（仅溢出滚动时才挂载第二份副本）。位移 = 副本相对 track 起点的实测偏移（一份文本宽 + 副本间距），与 `qt-notice-bar` 完全同口径：实测值直接作为 `translateX` 距离，40 逻辑 px/s、单圈最少 3000ms、linear 无限循环，迭代边界无感复位——不回扫、不停顿、不做设备缩放换算（旧往返实现把逻辑距离乘设备比会超射出文本尾部，真机症状即「滚出一段空白再回扫」）。`composables/marquee-motion.ts` 提供 `marqueeOverflows`（≤1px 视为放得下）与 `marqueeLoopDuration`。
- 溢出判断只测原文字；循环间距只放在副本的左 margin，不加入原文字的测量或短文字的占位。每次重测先取消动画并移除副本，再以单份文字测量；测量无效与文字放得下分开处理，无效最多补测四次。显示/文字/父可用宽/窗口宽/字号变化重新测量，副本挂载后等 nextTick 再量偏移。隐藏停止、显示重建；generation/disposed 同时保护 nextTick 和定时器，取消时不允许重启旧任务。没有周期性测量看门狗。11-29 补充短歌手名、临界宽度、长短切换、窗口放宽与离页回调的回归源码，未运行测试、构建或设备验收。
- 参考唱机重做：`static/player-turntable/{deck,record,arm}.png` 为原创透明材质图，由 `tools/render-player-turntable.py` 可重复生成（无 CSS 渐变/投影）。2000×1800 设计画布上圆盘位置 `(180,170,1560,1560)`，app 素材导出 1500×1350/1170×1170；`composables/turntable-presentation.ts` 同比例映射，全部转轮、传动带、白胶、银白唱臂与柔和阴影均在预算内。只在实际圆盘大小/中心的 `discSpinRef` 中转动唱片和 46% 中央真实封面；底座/转轮/传动带/唱臂静止并忽略点击，无轴芯遮挡封面。封面点击/长按、隐藏/暂停停止、显示重建保持，布局或节点更换先取消旧动画。
- 手机封面与歌词态共用 `theme.ts` 的 `turntablePalette()`：浅色为 #dfe3eb 环境及深灰前景，深色跟随皮肤；切换歌词不改变背景、不叠加额外压暗层。歌词正文/逐字填充/罗马音/翻译/空态/工具跟随共享前景，进度与播放按钮保持一致；字号、行高与歌词时间逻辑不变。不恢复封面背景图，宽屏/弹层保留原媒体配色。回归门禁覆盖 39 窗口/字号/运动向量、完整画布和圆盘/封面界限、RGBA 资产尺寸、静止唱臂/圆盘动画分层、交互、生命周期、双行与自然贴文、无缝循环双副本。素材预览不是设备截图，编译不替代设备视觉验收。

### 10.6 窗口与页面密度回归（2026-11）

- 共享窗口仍使用中央断点，不增加页面局部的 720px 宽屏门槛。框架 `onResize` 立即更新同一快照，前台每秒轮询兜底；零/非有限尺寸不提交。`qtRpx` 在初始化后显式读取响应式窗口宽度，同一窄屏档位内缩放也会重算行距/容器，且不得封顶原生 rpx 比例。
- FM / 播客的宽屏尺寸以平坦 `-wide` 类覆盖封面、行高、按钮、间距与圆角。输入内容与 placeholder 复用同一 `qtFontDual(25,14)` 字号计算，不再出现 25rpx 输入配 14px placeholder。
- 歌单分栏基于 `qtContentWidth("detail")` 的有效内宽：先扣页内 40px，只有内宽 `>=220+16+360=596px` 才分左信息栏/右列表；不足时保留宽屏 px 密度的单列与所有原有操作，不强行挤压右栏。脚本控制的 aside / cover 节点不再留类内固定宽度去压过内联尺寸。其他详情页不在本次改动范围。
- 设置总览双列额外要求 `layout.isWide`，与 `qtFontDual` 的密度判据一致；托管中栏仍为单列。812–899px 竖屏不再只切固定 px 卡片而继续使用放大的 rpx 字号。
- 播放队列以统一 stride 驱动行 top、占位总高、可见范围与滚动锚点。viewport 来自面板预算并在挂载/resize 后原生测量，不再用固定 800px；尺寸/字体/安全区及实际 windowWidth 的 rpx 比例变化重测，异步回写须受代次与卸载守卫约束。优先保留当前可见歌曲及行内比例偏移，歌曲被移除时回退最近索引。
- 播放页队列首次显示：初始 scroll-top 可能在占位总高提交前被原生钳到零；保持打开时的歌曲出现项到首次有效高度后，先提交非收缩占位与有界虚拟行，再以捕获的稳定目标重下发。相同目标用整数 1px 差异触发属性更新、不启动动画；当前下标变化只更新行状态，点歌立即作废未完成的打开定位。close、尺寸变化、卸载和用户触摸使旧回放失效；晚高度只更新窗口、不抢手势。 [公开队列回归](<../../../tools/check-playback-queue.mjs>)仍接入 `check:hd-layout` / `npm run check`，覆盖首次/重开/尾部/零高度重试/同跨档锚点/点歌不跳/切歌改序/批量 tick/手势/卸载；本轮仅同步源码，未执行，不等同设备绘制。
- 歌词偏移浮层宽屏壳体与内部控件全部同为 px，窗口变化重新测量 slider；窄屏保留 rpx，安全底边仅由壳体消费一次。

**自动与设备验证边界**：`npm run check` 已接入 `check:responsive`（共享窗口/工作区真实 API + 详情几何/实际模板 CSS 接线），播放器保留原回归并追加几何向量。合成边界测试不验证 Vapor 原生渲染或触控。按项目既有分工，HBuilderX 编译与真机检查由用户完成；本轮未改原生插件、AAR、内置包和 orientation 配置，不要求因此重打自定义基座，但必须重新编译运行应用层，不能以旧热加载布局缓存验收。

**设备验收清单**：

| 场景 | 检查点 |
| --- | --- |
| 375×812、500×800 及同档缩放 | 队列滚到中段后缩放，歌曲锚点连续，行距/占位一致，无跳到首行 |
| 冷开播放页队列，当前歌曲在首/中/尾，关闭后重开 | 不触摸即能看见歌曲和当前项；61首与大队列均无空白，重开仍定位当前歌；尾部当前项上移及打开测量期间拖动不造成空白或抢手势 |
| 600×360、640×360、700×360，工具全部开启 | 播放/上下一首与七个工具可点；必要次行不被裁，封面不盖进度/歌词 |
| 900×600、1280×800、1920×1080 | FM/播客按钮封面不过度放大，输入与 placeholder 同密度；歌词偏移按钮和 slider 不溢出 |
| 歌单实际内容宽 635/636px | 635px 单列、636px 可分栏；右列表至少 360px，播放/搜索/排序/批量入口仍在 |
| 812–899px 竖屏、宽屏设置、托管中栏 | 竖屏保持单列；宽屏双列与字号一致；托管中栏单列 |
| 宽屏搜索输入后转竖再转横、深页往返 | 同一工具输入/结果不丢；窄屏返回只收工具；深页不被旧覆盖层挡住 |
| 三键/手势导航、最大字号、键盘弹出 | safeBottom 无二次抬高；队列尾部、歌词偏移 slider、关闭按钮可触达；原生列表无闪退 |

## 11. 演进方向

组件清单以 §3 为准（21 个组件已实现，2026-10-29 新增 `qt-empty`）。后续演进按优先级：

- **表单组件**：`qt-input`、`qt-switch` 等，收敛登录/注册/反馈表单的裸 `<input>`；
- **弹层收敛**：统一 `scrim` 遮罩 token（action-sheet / notice-splash / upgrade-popup 三处遮罩不透明度目前不一致）；
- **主题生态**：用户导入 JSON 皮肤、皮肤预览/导出、壁纸裁剪与本地缓存、动态 accent 计算；
- **打磨**：按压态反馈、toast 统一（详见 `docs/ui-review.md` §3.10）。

### 11.1 `qt-empty` 空状态组件（2026-10-29）

`pages/collection` 那一版空态（`accentSoft` 圆角芯片 + 内联图标 + 标题 + 一行说明 + 一主一次两颗药丸按钮）原本是全仓唯一做全的，其余 50 余处手写空态大半只有一行灰字、没有任何下一步动作。现在它被抽成组件 `uni_modules/qt-ui/components/qt-empty/qt-empty.uvue`：

```html
<QtEmpty icon="download" title="还没有下载任何歌曲"
         description="在歌曲、歌单或专辑里点下载，任务会出现在这里"
         ghost-text="新建歌单" ghost-icon="folder"
         action-text="去发现音乐" action-icon="compass"
         @ghost="..." @action="..." />
```

- props：`icon` / `title` / `description` / `action-text` / `action-icon` / `ghost-text` / `ghost-icon` / `compact`，文案与跳转全由宿主决定，组件不做业务判断；
- 尺寸与 `pages/collection` 原版逐项对齐（芯片 144rpx / 宽屏 96px、圆角 44rpx / 30px、标题 32rpx / 20px、药丸 80rpx / 52px），浅色深色皮肤都取令牌（芯片底 `accentSoft`、图标 `accent`、主按钮 `accent`+`onAccent`、次按钮 `surfaceMuted`+`border`）；
- `compact` 用于嵌在小节/卡片内的空态（下载页分档为空、榜单空态、搜索无结果），把 140rpx 的大留白收到 48rpx；
- 已接入：`pages/history`、`pages/download`、`pages/daily`、`pages/chart`、`pages/artist`、`pages/search`。宿主容器原来给空态的大 padding 同步收掉，避免与组件自带留白叠加。


## 2026-11-06 HD 布局（覆盖早期首页及播放栏规格）

参考 QQ 音乐和网易云音乐官方 iPad 展示中的横向内容带、紧凑导航与常驻播放控制。来源是 App Store 的 QQ 音乐（414603431）、网易云音乐（590338362）iPad 截图；不是对客户端进行过真机交互测试。

- 首页：外壳仍走 grid 宽度政策，内部左右各 16px；精选区只在保留至少 440px 标题空间后与快捷入口并列。推荐歌单和本地合辑使用一致卡面尺度，封面 136–180px、卡距 12px；不重复包覆白底边框卡片。歌曲按可读列宽及字号分成 1–3 列，行间结构由数据切行，列间距 24px；热门榜单同样使用通栏，取消固定 264px 侧栏。
- 字体：HD 区块标题 20px/600、歌名与歌单 14px、副信息 12px；所有基准继续经 `qtFontPx` / `qtFontDual` 乘全局字号。歌单横架高度随两行标题和副标题行高增长。
- 导航：延续 64px 图标 rail、96px 图标加文字 rail，内容区不因新设计改断点。设置在底部保持可达，中间菜单独立滚动。行高随全局字号增长。首页入口复用 rail 路由处理，宽屏宿主就地挂载单个活动工具 pane。
- 播放栏：84px 控制高度加系统安全底边；左右等宽，中央为 40px 主控和下方进度。进度最大 560px，避免超宽屏拖动距离过长。左右可用宽决定是否展开收藏及音量，模式和队列始终保留。原生 slider 承担进度和音量拖动；进度手势绑定歌曲标识与 `playbackRevision()`，取消或切歌后的旧释放不提交。滑杆沿用原生可编译的中性颜色。
- 安全区：`qtPlayerBarHeightPx()` 统一 frame、播放器、toast、返回顶部占位；frame 已缩短滚动区，因此透明 dock 下不应继续绘制正文。不要用增加滚动内容底 padding 代替缩短实际滚动视口。
- 实现仍复用 `qt-page-frame`、`qt-side-nav`、`qt-player-bar`、`qt-local-mixes`，未新增组件族。`hd-layout.ts` 是共享纯几何 helper，不引入业务请求。

验证要求：`check:hd-layout` 覆盖有效容器宽、字号及真实拖动提交函数；完整 `npm run check` 与 HBuilderX 构建仍必需。浏览器中的 UVue 模板布局预览仅用于几何检查，不能替代 Vapor 真机渲染。横屏改动应重建并重装自定义基座或完整包后验收。
## 2026-11-06 性能与手机首页微调

采用显式可见性约束装饰性动画：前台/竖屏/正在播放/有可见实例共同决定共享旋转调度，实例 token 只控制动画活动，不参与球的渲染权交接。页面树保持原有像素一致的转场；隐藏实例的唱片样式 computed 不读取 miniRotateDeg，因此不随共享角度刷新。最多约 30 次/秒的提交只影响慢速装饰旋转，音频进度、歌词和收听统计频率不改。

宽度上限栈只广播有效值变化；`qtPushContentWidthCap(px, active)` / `qtUpdateContentWidthCap(token, px, active)` 保留隐藏 owner 的新宽度，但只选择最后一个 active 条目。框架在 onShow/onHide、托管工具路由和工作区刷新时核对可见身份，不能把“仍挂载”当成“当前可见”；否则保留的我的/设置三栏会收窄发现页并改变 hero 分栏。0 表示可见页不限宽，不是隐藏的替代值。窗口相同且字号相同时，冷启动/设置返回/切 tab 的发现内容宽度和分栏应一致。

工作区在成功打开工具时固定 `hostRoute`；home/profile 的 pane 判定显式传各自宿主，工作区根节点也核对这个归属，避免隐藏 tab 再挂一份同路由工具。深页覆盖只改变 stage 可见性，不清理宿主归属或工具组件；转屏保留原 pane 和输入状态，不新增多 pane 保活。`check:responsive` 中的实际源码生命周期回归覆盖以上行为、同宽激活、非 LIFO 卸载及宽窄返回，不能替代设备截图/触控验收。

SVG 图标缓存限 384 条，应对自定义颜色滑动产生高基数颜色。

搜索采用单活动结果列表，避免四个原生 recycler 加一个综合 scroll-view 同时存活；每类数据缓存仍留在页面，切分类回顶部，数据请求契约和异步代次保持。聚合与普通搜索 Set 去重保留第一次出现的对象，综合预览在构造行对象前限量。

手机首页保留精选封面与两列快捷入口。移除三个内容区块的英文眉题，区块标题 34rpx/700；精选正文显式 position:relative，使绝对背景层下的文本保持可靠绘制顺序。标题行高及横向歌单架高度跟随字号；按钮文案与实际跳转一致为“打开歌单”。没有新增 UI 组件族、品牌色或装饰动画。

回到顶部按 shared layout 纯计算坐标：宽屏图标与容器不乘窗口 rpx 比例，浮层避开 84px dock 与 safe bottom；手机避开悬浮 TabBar 完整占位。维持既有 fixed 定位坐标系，工具 pane 的原生叠放边界仍需设备确认。

验证通过 `check:ui-performance`、既有回归、HBuilderX 编译和手机/宽屏模板预览分别说明。模拟工作量减少不等同于已测帧率或耗电改善。
## 2026-11-06 蓝牙车载歌词设置

播放设置追加一行“蓝牙车载歌词”，沿用现有 group/cell、宽屏 px 和手机 rpx 密度，副说明交代默认已打开、显示效果取决于车机兼容性。点击复用已有 `qt-action-sheet`，选中下标来自当前模式，不新增选项组件。Android 展示打开/歌手栏/标题栏；模式 0 的“打开”保留默认扩展歌词，模式 1/2 使用歌手栏或标题栏兼容替换。其他平台显示暂不支持且不打开选择器。说明位于行后，明确兼容模式在蓝牙耳机也可能触发、通知锁屏也可能变化以及车机不刷新这一限制。

原生模式是标准媒体字段的可选替换，不把 `android.media.metadata.LYRICS` 扩展字段宣传成通用 AVRCP 歌词通道。显示效果须设备验证；设置开启不等同车机已接收成功。首次发版必须重新构建含新增接口的自定义基座/完整包。

## 2026-11-06 本地资源优先与 FM 会话说明

本地优先默认且始终执行本地查找，不受历史 false 设置影响；播放设置不再展示该说明行或开关。无缝播放注明在线音频仅 Wi-Fi 预取。私人 FM 说明“退出 FM 或重启后恢复原播放列表，重启保持暂停”，原有开始/停止、不喜欢、下一首控件继续复用；FM 状态直接读取播放器的队列归属，避免两个 store 各持一个不一致的开关。

本地优先保证播放资源的选择顺序，不宣传整个应用零流量：缺失歌词/封面允许联网，歌曲未在本地时按需在线播放。UI、桌面歌词与车载歌词等待共用内嵌读取，通知栏本地封面通过原生元数据接口更新，不能抢先使用远程图。


## 2026-11-06 迷你播放器四模式

复用现有球、长条、HD 底栏，不新增组件族。播放设置使用共享 action-sheet / option，选中态沿用固定红色。偏好 `qt-mini-player-mode` 即时保存，默认 `expandable`；`ball` / `bar` 单次主体点击直达播放页；`bar` 不因外部点击、进播放页或转屏收起。三个悬浮模式在宽屏同样可用，拖动让开 rail 和底部安全区；`docked` 禁止拖动与装饰旋转。

固定模式：手机长条最小 112rpx，大字号按双行文字与进度条预算增高；Tab 页放在导航总高度上方并留 16rpx 间隔，二级页在安全底边上方留 16rpx；宽屏沿用 84px HD 底栏。`mini-player-layout.ts` 统一框架、toast、返回顶部的让位。框架固定模式独立挂载 `qt-tab-bar frame-dock`，不让内容的 padding 把 Tab 一起抬高；旧页面内导航自动隐藏。`qt-wide-workspace` 接管当前播放入口，宿主页及嵌入页避免重复挂载。沉浸播放页不挂小播放器，无当前歌曲不预留播放栏高度。

底部导航键与剩余安全区分开记录。Android 使用 `tappableElement` 判断按键。底部取导航栏、可点击系统区域、显示缺口以及手势缓冲四者的最大值；只有 `mandatorySystemGestures` 的缓冲限制为 20dp，避免把整个上滑响应区当作可见系统栏。`services/app-native.uts` 按窗口密度将设备像素换算为逻辑像素。首帧窗口密度不可用时改用设备密度，两者都未知就等下一次刷新，明确的零高度立即生效。布局层按窗口已消费的高度扣减一次。竖屏播放页在安全边界上方留 6px，工具行仍至少 44px，宽屏预算不变。Harmony 仍按合并避让区的逻辑高度区分按键与手势指示条。

运行 `node tools/check-responsive-layout.mjs android-gesture-bottom-spacing` 检查全高窗口、系统已让出部分或全部高度的窗口。按 1272×2800、3.5 倍密度和 140 个物理像素的纯手势区模拟，首页导航与播放页工具行下沿分别距屏幕底部 70、91 个物理像素。另覆盖 47dp 手势区、24dp 导航条、42dp 按键栏和 32dp 底部缺口。运行 `node tools/check-responsive-layout.mjs native-unknown-inset` 检查首帧密度和窗口读数缺失、恢复及跨平台换算。

回归：`npm run check:mini-player` 覆盖四模式的单击/二次单击、重启恢复、拖动抑制导航、宽窄切换、永久长条、右侧吸附及安全区；`check:ui-performance` 保留可见页共用单一 30Hz 旋转、隐藏及固定模式停转的检查。实际 Android/Harmony 构建另行验证 UTS 与 Vapor 编译。

## 普通 DLNA 设备选择（2026-11-06）

`qt-dlna-sheet` 是播放器业务组件，使用现有 sheet/option/button 组件；新增仅因设备发现、播放目标、断开/切回本机需要业务适配，没有复制通用选择控件。搜索状态与错误在内容区展示，设备按稳定 UDN 选择并由 selection-reveal 定位；不添加“当前使用”或勾号后缀。入口位于播放页导航和 HD 播放栏；2026-11-09 已接入 Android、HarmonyOS 和 iOS，按原生能力显示。

设备能力决定拖动和音量是否可用。投屏期间隐藏本地倍速/均衡器工具，界面进度使用远端快照和有界插值。断开不自动让本机出声；“切回本机”是独立用户动作。固定宽屏两翼的音量区域预算额外投屏按钮，空间不足时收起音量区域，保留投屏/模式/队列入口。


## 2026-11-06 固定播放器底座视觉调整

针对手机上两层大胶囊堆叠的问题，固定模式 Tab 页统一一张 28rpx 圆角、左右 24rpx 的主题实色底座。上层播放行最小 112rpx，使用 76rpx 圆角方封面、缺图音符、主色播放按钮、无底色下一首；下层导航为 88rpx 横向图文，选中保留 accentSoft。进度在两行交界处画 2rpx 细线，未播放轨道使用 divider，不再画粗黑轨道。固定模式二级页仍独立显示播放行，浮动模式保持原交互。

导航几何由 qtTabBarHeightPx(joined) 与 mini-player-layout 共享：有歌的固定 Tab 页不留层间缝隙，无歌仍是普通悬浮 Tab；内容、toast、返回顶部同步避让。无导航键时距安全底边最多 24rpx，较上一版 48rpx 再下移 24rpx（375px 宽约 12px），有导航键保持原间距。大字号时播放行按 60rpx 双行行高乘缩放再加 28rpx 余量增高。宽屏继续使用 HD 固定栏与侧边导航。


### 固定栏上一首与本地缺图回填

手机固定栏在主播放键左侧新增同尺寸上一首，下一首继续在右侧；长歌名保持单行截断。封面联网与读盘在 player 层统一处理，播放页/浮动球/底栏的图片 error 共享一次限频修复。coverOf 保持无磁盘 IO，只归一化 URI。media-cover-v2 使用 UTF-16 hex 文件名，规避原来的 %3A 被 unifile 解码成冒号导致已有 JPEG 也无法显示；有效旧缓存自动复制到新名。标签读取的本地命中补读路径也启动 cover fallback，封面不依赖车载歌词 token。

2026-11-07 宽屏原生验证补充：封面回填以新记录更新 current / queue / 歌单，再同步调用方的原始 Song，避免先改 raw 对象导致 Vue 代理判定值未变化。网络查询去掉本地重复下载编号，按歌名、歌手及已知时长挑选前五项中的匹配项，保留实际版本后缀。`check:cover-recovery` 覆盖挂载后的响应式刷新和错误候选排除。

## 2026-11-07 托管侧栏滚动

宽屏侧栏的原生触摸所有权：托管工具打开期间，`qt-page-frame.showRail` 同时排除嵌入工具自己的框架和被覆盖的宿主框架；只让 workspace 的 absolute 侧栏存在。Vapor 中宿主 fixed ScrollView 即使被 z-index 更高的不透明层遮住，仍可能先命中拖动手势，让可见的工具导航停在自动揭示位置。必须通过 v-if 卸载旧导航，不能仅隐藏背景或增加 z-index。回归覆盖发现/我的两个宿主的打开、换工具、关闭、宽窄切换；触摸滑动须由原生设备验证。

## 2026-11-07 沉浸歌词的距离聚焦

参考居中歌词样式：当前主句高对比且清晰，邻近行仍可读，远行更淡、更柔。手机主句基准 44rpx、上下留白各 28rpx；普通行与逐字行同字号，高亮不放大，不改变已测行高。宽屏保留双栏与原 px 字号、9px 行留白；原有底部控件和浅/深共享背景均不重排。

[lyric-presentation](<../composables/lyric-presentation.ts>) 是纯展示契约。距离取实测每行中心到实际视口中心的绝对逻辑 px，除以视口半高。2026-11-13 按「歌词过度模糊、上方空白」反馈扩展可读带：0.42 内不透明，0.56 内不柔焦，曲线终点 0.98；两段使用平滑曲线，基础柔焦上限 1.2px，字号倍乘后的原生绘制硬上限 1.5px（替代原 0.22 / 0.30 / 0.86 / 4px）。实际 opacity 保留两位小数，因此近边缘可能先四舍五入为零。扩大的是视口内可读上下文，不压缩歌曲标题、不删除首末行居中所需的半视口留白、不移动歌词中心。偏移、双语长行及手动浏览不按歌词下标差估算距离。未实测时保持 opacity 1 / blur 0；80ms 位置合并保留尾帧，旧 4 秒手滚抑制、时间提示、点行 seek 与逐字 rAF 不变。

普通主句、罗马音、译文、逐字底色和高亮填充必须分别在真实 `<text>` 上绑定 `lyricTextFocusStyle`。柔焦用 `color:transparent` 隐去锐利本体，并以 `text-shadow:0px 0px Npx <显式原色>` 画文字阴影；清晰态明确恢复原色并设置 `text-shadow:none`，避免复用节点残留。高亮身份仍来自播放时钟，视觉聚焦来自物理距离；手动滑远的当前行不强制绕过淡化/柔焦。

[官方兼容表](https://doc.dcloud.net.cn/uni-app-x/css/text-shadow.html)：Native Android/iOS/Harmony 4.61+，Vapor Android 5.21+、iOS 5.11+、Harmony 5.0+。不新增 UTS 插件或依赖。`npm run check:player-presentation` 合并原播放器、歌词公开纯函数与原视口回归；源码/编译证据与设备绘制分开说明。透明字形下的真实阴影、逐字裁切边缘、长译文、五档字号、手动浏览及紧凑/宽屏性能仍须在受控设备上验收，不能以函数/编译通过替代。


## 2026-11-07 歌单分类密度与锚定浮层

宽屏分类预览固定最多一行，全部分类入口同一行靠右；标签换行计算先扣除入口随字号变化的宽度，行高显式采用共享 `qt-option` 字号最小行高加 8px，避免原生组件包装再增加空白；移除继承的 72rpx 手机高度，行间与标签间统一 8px。全部分类从文档流展开改为工具条下方的 absolute 浮层（20px 内缩、16px 圆角、主题 sheetSurface/border/shadow），保留内容视野，不把歌单挤出窗口。现有专用面板覆盖这一场景，无需新建组件族，也不把它改成居中 sheet。

分类分行由 `qt-option-metrics.qtOptionChipRows` 共用真实字体和 border-box 度量；预览与浮层各按实际内宽计算，浮层有显式、不超过半屏且受页面剩余高度限制的 ScrollView。布局测量从页面 ref 读取工具条底缘和已经为播放栏让位的页面高度，字号/窗口变化重新测量；当前分类用既有 selection-reveal 在打开时露出。选中或点击外部关闭。手机仍使用标题栏入口、最多三列与原业务筛选请求。

`check-option-chip-layout` 覆盖 71 分类、单行预览不因开关增高、同行入口预留宽度、浮层受页面边界约束、末项选中/关闭与 API 分类参数、宽窄窗和五档字号；原生滚动与层叠由 HBuilderX 构建后在 MuMu 验证。


## 2026-11-07 歌单详情操作归位

宽屏详情左侧封面居中且最大 220px，给操作区让出高度。左侧主题实色“播放全部”与中性底收藏小按钮同行，加入队列用无描边 ghost。简介限制三行，歌曲计数弱化显示。右侧歌曲列表 sticky-header 使用主题实色底，常驻搜索输入框、“排序”和“批量”文字入口，滑动列表仍可使用。排序直接打开既有 QtSortPanel，手机三点菜单保持原有语义。批量入口在列表顶部，左栏 column QtBatchBar 提供下载、收藏、加入播放队列和取消。

沿用共享 detailLayoutMetrics 分栏、QtButton/QtIcon/QtSortPanel/QtBatchBar，无新增组件族。大字或列表有效宽度不足时搜索与工具按钮分两行；极窄左栏主操作允许纵排。所有新文字、placeholder 随字体与运行时主题变化。搜索输入/清除先回顶再更换列表，避免深处原生 list-view 整段空白；sticky-section 仍严格保持一个 sticky-header 加一个 v-for list-item。

### 每日新歌 / 每日推荐的详情布局一致性（2026-11-07）

- `pages/daily/index`、`pages/daily-recommend/index` 和歌单详情共用 `detailLayoutMetrics`，包括有效内容宽、220–272px 左栏、至少 360px 歌曲列与最大 220px 封面；类中不保留固定宽高覆盖内联几何。
- 左栏仅放页面信息和播放、加入队列或重新生成等操作，`qt-button` 统一主操作外观；每日推荐的模式入口明确标为“推荐设置”，保留口味与推荐理由。
- 宽屏搜索、排序、批量入口在同一个原生 sticky-header，主题实色底；列表列宽不足或大字号时工具栏换为上下两行。搜索常驻，清空后回顶；排序与批量分别沿用 `qt-sort-panel`、`qt-batch-bar`。
- 手机保留标题栏搜索和吸顶播放管理条，每日推荐允许操作条换行；宽屏单列回退也有完整搜索、排序、批量与播放入口。sticky-section 仍只有 sticky-header 和 v-for list-item 两个直接子节点。


### 播放设置排版（2026-11-27）

页面分为“播放习惯、界面与歌词、声音与输出、缓存管理”四组，统一节标题、圆角和分隔线，取消行首彩色装饰图标。标题和当前值/共享开关同排，解释文字在下方使用完整正文宽度；长值可换行，开关不收缩。分组标题、设置名称、当前值与说明分别保持明确的字号和字重，所有文字逐节点绑定 `qtFontDual` 和主题色。不可用的输出设置保留能力门控，并在对应行解释当前播放方式不支持。

手机使用 24rpx 外侧留白和 28rpx 行内留白；宽屏分别为 24px 和 20px。标题、行内说明、分组注释左边缘对齐。普通宽屏标题行最小 24px，上下各 16px 内边距；TV 保留共享 76px 行高下限。正文行高 1.5，长说明与大字号自然撑高。播放与缓存说明放回相应设置，蓝牙兼容性和输出生效时机说明紧随所属分组。

两列时左侧放播放习惯及界面与歌词，右侧放声音与输出及缓存管理；继续使用 `useQtTwoColumn` 的真实内容宽度，列内分组取消横向外边距，避免重复扣除留白。两个布局共用同一套设置节点和事件，所有弹层保留在完整页面层。本次按用户要求未运行构建、测试或设备验证。

### 播放页风格与宽屏布局（2026-11-07）

宽屏左侧放黑胶唱片或方形专辑及歌曲信息，右侧上方为歌词工具，其下开放歌词；底部通栏保留进度、歌曲摘要、居中五键控制与配置工具。窄横屏工具改第二行，尺寸由 player-presentation 统一预算。歌词移除深色盒子，字体沿用系统中文无衬线，歌名 22–26px/700，歌词按模式区分层次。基础色跟随主题（默认浅灰 #f5f6f7 / 墨色 #191d26 / 次级灰 #778095）；背景色酒红 #542638、午夜蓝 #172b46、松林绿 #203e36，深背景字色 #fff8f4。封面/本地图片分别铺满实际 pane 并添加明暗遮罩。

设计复核：只用唱片作为主视觉，取消旧歌词卡片的厚边框和阴影；底部按钮收紧，歌词工具移到歌词上方。风格面板使用既有选项卡，选中由固定红色表现。背景与风格独立保存，系统选图必须 saveFile 成功后写入，失败可重试；无播放/队列变更。新三行歌词组件是独立时间轴呈现，现有滚动歌词无法表达固定前后句与逐词起伏，因此新增该专用业务组件，而非复制通用选择控件。

经典模式维持原生旋转、滚动跟随和逐字填充；画廊横竖屏展示完整歌词及译文/罗马音，支持播放跟随和手动上下浏览；纯净显示当前与相邻非空句。律动基于播放时钟做当前词抬升，暂停/跳转同步停止/定位，不开独立计时器。无逐词时间时按 LRC 行区间分摊轻微起伏，超过100字的元信息保持静态。长句允许竖向阅读，工具、进度与传输优先保留。画廊、纯净、律动点击歌词不跳转进度，长按复制保留；只有经典完整滚动歌词的手动浏览目标行可点击定位播放，页面同时拒绝切换风格后残留的定位事件。切换风格重置歌词测量与旧唱片动画，主题/偏好不触碰播放服务。

### Android 导航栏已避让窗口（2026-11-07）

Vivo V2505A 三键导航日志中，窗口从845缩到803逻辑px后，原生 inset 仍返回42.13；只看 DecorView 第一层不能识别运行时更深一层的避让。共享布局在 Android 把原生 inset 减去窗口底边到屏幕底边的距离（扣除 screenTop），仅将尚未覆盖的余量交给页面和 sheet。相同 inset 回调也要重新核对窗口几何；转屏零尺寸不认定为已避让。导航键标志与安全高度保持独立，不更改既有 tab 的浮起间距。回归同时验证真实生产 contentStyle / panelStyle，保证设置滚动区和“取消”没有重复空白，edge-to-edge 仍留安全距离。

2026-11-08 切页稳定性补充：窗口高和安全区统一读同一次 `getWindowInfo`，不再拼接 `getSystemInfoSync` 的旧高度与新窗口 inset；原生回调也一起同步窗口高。读取失败/零尺寸保留完整快照，原生 `(0,-1)` 作为未知跳过。固定手机播放条用共享 `windowHeight - qtMiniDockReservePx` 绑定 `top`，不用新 Activity 根高度再减旧 `bottom`。因此 `845-42` 和 `803-0` 的可用底边一致，新页首帧不再额外抬高42px。回归执行生产 hostStyle，覆盖未刷新首帧、两查询不同步、反复进出、异常查询、转屏与移除导航键。

同日追加：仅修播放条坐标不够，原生父容器先缩到803时，flex shell 仍可能再减上一份42px安全区，让列表底部短暂多出42px背景。shell 改用完整快照高度、`flex:none`，内容仍扣同份快照的预留，实际列表底边与播放条 `top` 一致。根节点继续服从原生尺寸和裁剪，不锁定整个窗口，不用延时隐藏页面；真实键盘/分屏/转屏 resize 立即重算。Android 原生负值只说明 contentRoot 已避让，运行时窗口尚可能是旧845，因此保留绝对栏高再根据窗口几何扣减，不能在 App 层先转0。`navigationInsetPx` 保存完整系统栏高度，导航浮起间距不再因 `safeBottomPx` 在42/0之间切换而改变。joined 背景、框架导航和宽屏底栏也改用快照 `top`；固定播放器不使用浮动模式吸附动画。回归通过实际 shell/content/mini/tab/player-bar 样式计算，重现原来的42px空白并验证正负原生回调、先后到达、键盘、转屏、无歌曲和系统导航移除；不替代设备绘制验收。

### 播放风格预览卡片

按 qt-pc 参考图使用两列缩略预览：经典是唱片与三条歌词线，律动是错落的“随心而动”，画廊是方形封面与歌词，纯净是三行居中歌词。颜色依次为 #e8e5ee / #542638 / #3b414d / #1d2b43，正文仍用主题墨色与系统无衬线。下方背景改一排色块并显示所选名称，减少文字按钮。大字体改单列，内容高度随实际行数预算，超出可滚动。

QtOption 新增 `preview` 布尔与 `preview` 插槽，用于竖向图文卡；新增 `kind="swatch"`，默认插槽提供色块或图片；`indicator` 默认 false，仅本次预览选择显式开启勾，选中仍由 qtSelectionColor 控制，已有菜单/标签外观不变。播放风格面板增加可选 `cover` 用于封面背景缩略图，不调用播放器。预览全部使用原生 view/text/image，无 CSS 渐变、独立动画或新图片依赖。

### 播放页控件一致性复核

顶部返回和“风格 / 投屏 / 分享”保留透明底的次级色图标，三入口同时有简短文字；主播放按钮使用反色强调。歌词工具保留文字解释动作，收藏、投屏、定时等生效状态使用语义色。导航命中区 44×48px，歌曲收藏、侧键、工具及来源选项不小于 44px，四风格与横竖屏共用规则。播放列表与其他弹层统一主题 sheetSurface/text/textMuted。

### 播放来源、旧偏好与宽屏适配（2026-11-10）

画廊视觉对照补充：封面按屏宽约 0.765、最多 300px 并服从可用高度，内容横向约 22px 留白。正常歌名按实际行数占位，来源区按中英文真实字宽近似预算，常见平台/档位与歌手同行。顶部去掉“正在播放”文字。展开歌词使用 `qt-playing-track compact/cover` 小信息栏，不继续占用大标题块；收藏、来源与封面动作保留 44px 触控区。画廊复用原生完整滚动歌词，正文 44rpx / 24px、左对齐和统一行高，当前句以颜色高亮，其余句保持可读；浏览时不显示跳播覆盖条，歌词点击不收起，通过顶部唱片按钮返回封面。纯净歌词使用 `alignStart`，律动仍保留居中和歌词时钟；点击不跳播、长按复制契约不变。非经典竖屏主播放键为最大 82×64px 圆角矩形，进度和底部工具行与封面态共用几何。

封面氛围使用 `useCoverPalette` 与 `services/media-image.ts / media-palette.ts`，复用原生图片接口和 image 元素，不新增 UI 组件族。通过 `getImageInfo/compressImage` 取得 32×32 缩略样本，jpeg-js/fast-png 只解码小图，取色后清理独立临时文件；不依赖当前 Vapor 基座没有注册的 canvas 元素。量化封面色相后生成深色背景、文字、轨道与淡色主控制令牌，并用 1×128 PNG 实现原生渐变背景。64 项 LRU 仅存颜色和小 PNG，120ms 合并连续换歌，按代次和封面键丢弃过期结果，隐藏/卸载取消待处理任务；不订阅播放进度、不引入持续绘图。无封面、失败或性能降级保持深色中性底，已有缓存同步用于首帧。手动主题、固定色和本地背景继续优先，classic 的风格默认保持主题，设置选中红不受取色影响。颜色对比度、缓存、迟到图片回调与多字号几何由 `check-media-palette` 覆盖回归源码，本轮尚未执行，App 绘制仍须原生构建和设备截图验收。

`qt-playing-track` 是展示组件：单行歌名跑马灯、固定收藏动作、歌手跑马灯和可点的来源/音质标签。`qt-marquee` 继续只负责单文本；混合行的宽度、长音源名换行和字号高度由 `playing-track-metrics` 统一预算，因此不把整首歌的布局塞进跑马灯。封面、展开歌词和宽屏左栏均接同一个展示组件。

`qt-playback-source-sheet` 是复用 QtSheet / QtOption / selection-reveal 的业务适配器，与首页浏览来源切换器分开。平台名称和启用顺序来自 `registry.sources`；音质来自该平台包声明的生效清单，旧包回落其注册表档位。异步清单更新有代次守卫并触发重新定位，未知/移除 ID 不选中其他行；选择只发出 source / quality，由页面处理搜索与播放，不改首页浏览来源。指定平台单独搜索和缓存，避免聚合前 20 条候选漏掉用户所选平台。

换源结果继续复用 QtActionSheet，不新建选择组件族。`SheetAction.description` 将候选歌手、平台、时长和专辑从完整歌名中分离，版本名称允许自然换行；可选副文本使用 QtOption 的 44px 原生最小触控行高与内部文本留白。操作表按原生内容实测高度收紧，首帧估算包含中英文换行、副文本与字号；列表高度扣除标题、取消与安全区，超长列表独立滚动。打开、异步条目及窗口/字号变化使旧测量失效，最终高度参与选中定位；关闭或卸载不接受迟到回调。点击候选仍进入原有使用/检查详情，不绕过来源配置与播放动作代次守卫。

来源标签按当前使用 URL 的元信息显示跨源结果与真实档位，音质预检不会重标仍在播放的旧 URL。本地优先命中显示“本地文件”，禁止用在线档位改变实际文件；播客只显示“播客音频”。切换保留原歌身份、队列、进度、暂停状态及私人电台；暂停时直接提交 `autoPlay=false` 的原生时间线，避免先播放再暂停。页面、播放动作、音源配置及音质变化后的旧请求不提交。

实际来源与原曲所属平台不同时，切回原平台直接复用已知原曲并清掉候选副本的备用 URL，仍经过原有详情检查/播放入口及动作代次守卫；不能让排除当前歌曲 ID 的搜索过滤器隐藏原曲。

`classic / rhythm / gallery / focus` 与原偏好结构保持兼容，背景选择仍单独保存；风格变化只更新呈现。转屏/分屏只作废几何和动画测量，不重置已展开歌词。紧凑布局优先保证顶部三入口与底部五键，压缩封面，过短时信息可以滚动；宽屏左封面和信息、右歌词，工具组不足两翼宽时另成一行，封面不设穿透可用高度的下限。短横屏左栏使用 `leftContentHeightPx` 保留整个信息块的高度，原生滚动容器顶对齐、内容不收缩；放得下时内层居中，溢出时显示滚动条，避免两行歌名及来源首尾被裁。滚动内容增高不改变底部控制预算。实际 pane 宽高与整窗 rpx 比例分开传入，涵盖物理折叠区域和五档字号；safeBottom 仅消费一次。

设置页沿用现有布局，底部 Tab 仅在主 Tab 页显示。固定迷你栏三键保持上一首 / 播放暂停 / 下一首，命中区 44px；其它浮动模式不变。来源元信息只随歌曲、设置与取链事件更新，无新增动画时钟或进度轮询。元信息随 80 条 URL 缓存淘汰，搜索最多缓存 32 组 × 20 首、10 分钟有效；搜索完成/失败后释放请求守卫。

原生设备复核发现，宽屏缩回竖屏后，已挂载首页的迷你封面和图标会保留旧 rpx 比例，挤掉歌名。`qt-mini-player` 的封面、文字、内边距、球形控件和进度轨均按 `qtRpx` 的当前共享快照绑定 px；`qt-icon` 保持外部 size 单位，内部绑定当前 px，不要求各页面修改调用。转屏只重新计算几何，不增加监听或重新挂载播放器。播放设置的音效说明也直接读取实际 capabilities，支持音量增强而不支持输出格式的播放方式有独立说明，避免旧 `effectsSupported` 引用导致整个子页渲染失败。

`check:playback-source` 执行真实 MusicApi / 注册表 / 页面动作 / 组件模板，在模拟原生边界下覆盖平台插件增删、官方档位、选中定位、本地/播客、跨源与异步失效、暂停原生意图，以及紧凑/短横屏/宽屏/物理折叠区域的五档字号。`check:player-presentation` 继续验证旧风格偏好和歌词行为；这些检查不能替代 HBuilderX 编译和重新部署后的设备显示验证，证据分别记录。

### 内容卡片与唱机图层（2026-11-08）

普通内容卡片、歌曲列表、列表工具条统一使用 `skin.surface`，浅色内置皮肤为不透明白色；`surfaceMuted` 留给次级按钮、标签，`surfaceInset` 留给输入框等内嵌控件。深色与自定义皮肤仍通过同一令牌解析。选中、正在播放和带封面背景的主视觉保留各自语义色。排行榜、搜索媒体结果、歌单/歌手/每日新歌/每日推荐详情以及播客详情按此规则对齐，不把整页背景刷白。

每日推荐保留序号、推荐理由与批量状态，歌曲行与 `qt-song-row-lite` 对齐白底、分隔线、封面尺度和内边距，外层不重复内缩。同一页面的卡片共用内容列宽，双列间距只在双列启用；皮肤设置竖屏第二列不能继承 `col-right` 的左间距。

竖屏经典唱机的底座、唱臂、唱片及封面由 `turntableMetrics` 和 `turntableStyles` 输出同一组明确像素尺寸。绝对定位图片与旋转容器不依赖父级百分比高度，唱片底盘提供圆形占位底色，材质加载前也保留完整轮廓。底座与唱臂静止，只有唱片和中心封面旋转；主视觉高度继续服从 `portraitPlayerMetrics` 的屏幕/字号预算。`check:player-presentation` 覆盖层级像素尺寸、圆形比例、中心对齐及屏幕边界，原生绘制效果另行设备验收。

### 头像本地首帧与排行榜布局稳定（2026-11-08）

账号头像不再只缓存 CDN 网址。`avatar-cache` 记录当前账号、服务端版本 URL、已落盘图片对应的 URL 和私有文件路径；同 URL/有效文件重启时直接使用，无需再下载。旧版只从账号分区 `/me` 缓存迁移，不信任无账号归属的 `qt-avatar`。启动预热和多个展示页去重，服务端头像变更时新文件复制成功才切换并删除旧文件；上传成功直接复制已选图片，写盘失败可在本次运行使用临时图片。解码或下载失败有30秒冷却，退出/换号使旧会话异步回执失效。展示由 `useQtAvatar` 共享，资料接口只接收远程 URL。

排行榜的首屏原先按 `qtContentWidth` 扣了宽屏专用的左右24px，随后原生测量改回手机全宽，导致卡片明显变宽。统一宽度契约：紧凑布局取窗口全宽，不应用宽屏 gutter 或尚未清理的三栏 cap；宽屏规则保持原有内容档位与可见 owner 限宽。首帧、骨架和真实内容采用相同预算。

音源标签保留原始顺序，当前项已完整可见时不发送 scroll-into-view，避免QQ等第二项延迟跳到最左侧。越界项才由既有 selection-reveal 定位；实际 scrollLeft 由原生滚动事件读取，手动横滑后仍可返回选中项。可选 shouldReveal 回调只用于具备完整行宽度量的宿主，其他选择组件保留原契约。回归覆盖手机测量前后宽度、可见/不可见标签、字号/窗口重排和账号头像缓存；不声称合成宿主测试等同设备观感测试。

### 首页返回按键（2026-11-08）

设置总览增加独立导航行为行，沿用普通设置卡片、左右留白及共享字号，行尾显示“回到后台”或“两次退出”。点击打开全局 `qt-action-sheet`，使用 `selectedIndex` 表达唯一选中项，取消不写入。横竖屏与三栏设置使用同一数据源，不新增选择组件。`qt-home-back-mode` 保存 background / double-exit，默认 double-exit。

只处理首页系统 backbutton：先关闭操作表、播放队列、宽屏工具；之后按模式后台或2秒内两次退出。关闭覆盖层、页面隐藏/显示及切换模式时重置退出计时。后台调用 Android `moveTaskToBack(true)` / Harmony `moveAbilityToBackground()`，保留播放服务与页面；失败显示反馈，不降级为停播或退出。真正退出沿用 `stopForExit` 保存歌曲/队列/进度后关闭应用。iOS/H5 不展示不支持的入口。`check-home-back.mjs` 验证持久化、取消、两种返回路径、覆盖层优先级、生命周期和原生失败回执；Android 另以本地资源编译检查，不替代设备后台运行验收。

### 升级弹窗的长公告阅读（2026-11-08）

沿用专用居中外壳和强制更新规则，内部复用 `qt-rich-text` / `qt-button`。小图标与标题并列，版本、测试渠道、包大小收在标题下方，避免大版本号独占一行。手机左右各留24rpx，宽屏仍使用共享 `qtSheetWidth("modal")`；高度取扣除状态栏、系统底部避让和上下间距后的90%，上限800px，矮窗使用全部可用高度。

卡片高度确定，标题和页脚 `flex-shrink:0`，正文 `flex:1;min-height:0` 独立滚动并显示滚动条，去除旧260rpx/180px正文上限。正文内边距与标题、按钮对齐，顶部与底部细线区分固定区域；切换版本重新挂载正文滚动容器。所有颜色来自主题的 sheetSurface/text/textMuted/divider/scrim/accent，不再写死浅色弹窗。

手机双下载入口并排，可关闭时“以后再说”放次行；单下载入口与稍后操作同排。宽屏三项操作保持一行，矮横窗的标题和版本信息也同排，并缩减标题/页脚上下留白，将高度让给正文。下载进度固定显示在操作区内，下载/测速时禁用直接下载且隐藏取消和浏览器入口，保留强制更新失败后的退出路径。按钮复用共享组件，避免三个窄按钮压缩手机标签；不改变服务端公告、下载链接、强制更新或保存安装逻辑。

### Android 输入框卸载后的样式回调（2026-11-10）

HBuilderX 5.34 内置 input 的 mounted 会启动 80ms 样式同步定时器，beforeUnmount 只执行原生 `destroy()`，没有取消 timer 或清空闭包里的原生实例。Android 自定义基座的 `_uni-form methodId=19` 已确认对应 `NativeInputView.beginUpdateBatch()`；10～60ms 内挂载并卸载 input 可复现 `UTS instance … is not registered`。错误日志显示的是回调执行时的当前页面，所以搜索、歌单和我的页可以记录同一问题。主题内容不变时保留 skin 对象仍是性能优化，但不能解决这个定时器生命周期缺口。

`services/native-input-lifecycle.ts` 由 main 在 createSSRApp 注册内置组件后、mount 前安装。通过 `app.component("Input")` / `app.component("Textarea")` 获取实际内置组件，用实例类型的对象身份判断归属；仅将这些实例创建的 timeout 绑定到 beforeUnmount。每实例一份清理，销毁时取消全部未完成任务；回调执行前再次检查取消与销毁状态，防止已排队回调访问已注销实例。正常完成和手动 clearTimeout 均释放记录，重复安装不会重复包装，另一个 app 实例可追加自己的内置类型。

保留原生 timer ID、延时、参数与 callback 上下文，活跃回调的真实异常继续传播；不更换 input 或延迟销毁，不取消页面、播放器和网络任务，不修改 interval。iOS / Harmony / Web 条件编译后不安装这个兼容层。`check:native-input` 已接入全量检查，覆盖旧错复现、排队回调、快速替换、多任务、手动取消、重复安装与模块重载、平台隔离、100次循环以及真实 main 入口接线。Android 实测使用同一基座、同一输入框挂载/卸载时序对比修复前后；升级基座后复核原生用例，再决定是否移除此兼容层。

项目内所有内置 input（包含 `qt-page-frame` 与 `qt-playlist-picker` 内的控件）均受该层保护；多行输入位于 AI 助手、音源账号、意见反馈。实际 5.34 Textarea 也在 mounted 创建未清理的 80ms 高度初始化：Android 对比确认 10/30/60ms 卸载后仍执行回调，修复后取消；该回调访问元素高度，与 Input 的 `methodId=19` 样式批次不是同一函数。正常挂载的文本框保留多行输入、自动高度及动态文字颜色更新。当前项目没有内置 picker / picker-view，slider 的延迟测量只由 showValue 变化触发，而现有页面未设置该属性。

2026-11-10 全项目生命周期核查同时补齐应用自己的延迟任务：

- `qt-page-frame` 取消托管内容的 30ms 挂载及标签测量；`useQtReveal` 在 nextTick、每个分拍、收尾和兜底都校验批次与存活，finish/reset 后旧任务不能重启。
- 骨架扫光在隐藏/卸载后取消重试，并使旧 nextTick 失效；加载圆环、公告跑马灯阻止卸载后启动原生动画。
- 歌单详情、每日歌曲、每日推荐阻止已失效的首轮查询再发嵌套查询；歌单广场、桌面歌词四条轨道、听歌统计和播放页阻止过期几何回执写入或重建重试。路由 onUnload 和组件 onBeforeUnmount 都可独立触发清理。
- 播放页清理封面/弹层入场定时器；搜索页作废请求批次，等待加载更多的循环在离开后退出；分享卡片取消截图并防止排队回调复用捕获的原生元素。
- 登录、找回密码、资料编辑、反馈、缓存清理在异步完成后先检查存活，再通知或延迟跳转；找回密码不在卸载后创建验证码倒计时。升级弹窗的下载进度和延迟关闭不再写入已卸载实例，已开始的文件处理仍按原业务完成。

`check:ui-lifecycle` 的 22 组回归执行上述真实生产函数/生命周期注册，以可控 nextTick、定时器、网络 Promise 和原生测量回执模拟“先卸载、再返回”。同时检查活跃控件正常完成、快速替换只影响旧实例和取消后的排队回调不再访问原生控件。已有全量业务、组件布局与共享弹层回归继续保留。

### 可变高度卡片直接拖动（2026-11-13）

[QtReorderList](<../components/qt-reorder-list/qt-reorder-list.uvue>) 是纯 UI 手势容器，QtSortPanel 只选排序键/方向、QtMiniPlayer 只移动单个浮球，均不承担完整卡片顺序。卡片仍由 QtCard/QtSwitch/QtIcon 和原登录按钮构成，不复制选择控件。

公开输入为 `items: { id: string; disabled?: boolean }[]` 和全局 `disabled`；ID 必须唯一非空。default slot 只提供 `{ item, id, index, handle }`，handle 为 `start/move/end/cancel/click/style`，宿主在独立 44×44px 手柄绑定 touchstart/move/end/cancel 和 click.stop。列表从自身根元素查询各行，不使用页面全局 selector；原生节点 ID 由条目 ID 稳定编码，连续拖动后按最新顺序测量各行 border-box 的高度与间距。临时 transform 跟手和目标占位不写业务状态。`disabled` 项不可拖也不可跨越，关闭业务平台不等于禁用 UI 拖动。

事件顺序是 touchstart 立即 `active(true)` → 有效放手 `reorder(完整 ids)` → `active(false)`；父 scroll-view 以 `direction="none"` 锁滚动，在下一次渲染后的 32ms 测量原生布局。节点缺失、尺寸为零或布局位置尚未稳定时在 500ms 内重试；允许不超过 1px 的相邻边界舍入误差，预览间距下限为零。至少 8px 实际 touchmove 才提交，取消/同位不发 reorder。500ms 仍未就绪、非有限几何、多指、items/global-disabled/字体/窗口及布局 pane 变化、hide/unload/unmount 均作废代次、清理测量任务并释放 active。

[管理页](<../../../pages/source-auth/index.uvue>) 的可交互卡片不使用 elevated 阴影，以避开 Android 原生命中问题。松手一次保存全目录顺序，保留策略原 enabled 与缺失 ID 槽位；保存/引擎 ACK 期间禁止再次拖动和开关。聚合参与使用每卡 QtSwitch，平台关闭时记住其选择；默认与显式全关独立。组件模板用例及完整页面、实际组件、真实服务的离线交互入口仍为 `check:source-platform`。2026-11-28 补充连续三次排序、布局未就绪重试与舍入误差场景，并更新缓存清理和批量选择的勾选断言；**本轮仅人工核对源码，未运行测试、构建或设备验收**。

2026-11-13 二次裁定（用户「来源放到最右边，三行间隙变小一点」）：来源保持普通文字（无胶囊），但位置回到行尾最右——`.pt-artist` 恢复 `flex: 1` 撑满整行，来源贴右；三行（歌名 / 歌手·来源 / 词作）行距收紧：`.pt-meta` 与 `.track-row-lyric` 行间 margin 4→2px（`heightPx = title + 2 + meta`、`baseReservedPx` 同步 +4→+2），歌手行与词作行触控底 44→36px（`metaRowPx`/`lyricRowPx` floor 44→36；来源命中宽仍 ≥44px、收藏仍 44px），stacked 换行间隙 4→2px。超宽组合仍落到歌手下一行。`check-playback-source` 用例改为「plain text pinned right over tightened block」，模板沙箱断言 metaRowPx ≥36；`check-player-presentation`/`check-media-palette`/`check-responsive-layout`/`npm run check` 全绿。

### 播放页歌词字号与反馈页双渠道入口（2026-11-14）

歌词字号是**用户级全局倍率**（`stores/lyric-size.ts`，KV `qt-lyric-size`，0.8–1.6 步长 0.1，默认 1.0），不是每首歌独立设置——与歌词偏移（逐曲）刻意分工：字号是「我这台设备看得清」的偏好，切歌不该变。`LyricSizeStore` 的 `clampScale` 先把入参量化到 0.1 再夹取，非正值回落默认，避免 103% 这类不可复现的中间态。

倍率必须与 `fontScale.scale`（系统/应用字号缩放）**相乘**而不是互相覆盖，四个渲染口径同乘一个值：经典滚动主行 `lrcStyle`、译文/罗马音 `lrcTrStyle`/`lrcRomaStyle`（基准比主行小 12）、逐字 `karaokeFontSize`、沉浸式 `qt-focus-lyrics` 新增可选 prop `sizeScale`（非法值按 1 处理）。基准仍是宽屏 px / 竖屏 rpx 两套（QtFontDual 内部再乘 fontScale），所以调用方传的是**未缩放**基准值。

改动字号后行高变化而 `scrollTop` 是像素值，必须 `resetKaraoke(); updateLyricScroll(true)` 强制重定位——不强制会被 4 秒用户滚动窗口拦住，歌词停在旧的像素位置。播放页入口是工具行「字号 xx%」（自定义时不落默认色），弹层复用 `offset-*` 类与 `QtSheet`，只给 `A- / 恢复默认 / A+` 三键枚举九档，不做滑杆（滑杆会产出无法复现的中间百分比）。

`tools/check-lyric-viewport.mjs` 沙箱新增 `lyricSize` 依赖，并断言 `size × fontScale` 在 0.8/1/1.2/1.6 × 1/1.5 八组组合下主行、逐字、译文、罗马音四处同口径——这条门禁是「改了字号但某一级没跟上」的唯一自动化防线。

反馈页（[pages/feedback/index.uvue](<../../../pages/feedback/index.uvue>)）改为两个直达仓库新建 Issue 的按钮：CNB 与 GitHub，URL 收敛在 `services/official-site.ts`（`OFFICIAL_ISSUE_CNB_URL` / `OFFICIAL_ISSUE_GITHUB_URL`），页面经 `openInBrowser` 打开系统浏览器，不做登录门禁。原「我的 / 公开」双 Tab 列表 + 提交入口**整段注释保留在同一文件内**（template 段每行各自包 HTML 注释、script 段每行前置 `//`、style 段逐行包 `/* */`，跨行注释用状态机识别后原样保留），`pages/feedback/submit` 与 `pages/feedback/detail` 两个路由本轮不动。
### 纯净歌词三行浏览（2026-11-29）

复用 `qt-focus-lyrics`，采用专辑画廊的左对齐完整时间轴，正文基准增大到 60rpx / 32px，前后句与当前句使用同一字号及 1.5 倍行高，仅以颜色区分。全局字号与用户歌词字号倍率继续相乘，长句不再按字数或视口缩小。每条歌词以可用歌词区三分之一为最小高度，内层自然增高；“三行”指三条歌词的展示尺度，长句可占多行，不以固定高度裁字。罗马音与译文在全曲保持可读，逐字歌词采用嵌套行内文本并保留空格，整词过长时也可换行；切换当前句只更新高亮，不切换文字布局。

滚动定位查询当前组件内每条歌词的实际高度，整批尺寸有效才更新偏移。首尾留白由对应歌词高度计算，短句居中，单条超过视口高度时先显示它的开头，其余内容通过纵向浏览查看。初始布局尚未就绪时有界重试，不再使用固定下标乘行高定位长句。手指按住和惯性滚动期间暂停跟随，停止浏览 4 秒后回到当前句；页面通过 `active` 传入前台状态。歌词内容、窗口或字号变化重新测量，隐藏与卸载作废旧测量和跟随任务，律动模式及 TV 的显式歌词浏览入口保持原行为。已有播放风格回归源码补充换行行高、超长句、大字号、双语与迟到测量等场景；本次未运行测试、构建或设备验收。

### 睡眠定时业务面板（2026-11-26）

`qt-sleep-timer` 在播放页与播放设置的完整页面覆盖层挂载，复用 QtSheet / QtOption /
QtButton。它组合倒计时、分钟输入、快捷档和结束动作，原单选 action-sheet 无法表达这组操作，
因此增加业务适配器，不复制基础选择组件。公开输入 `visible`，输出 `update:visible`。
当前曲后停止用 -1，正数一律为实际分钟；最大 720。再加 10 分钟基于实际截止时间，
不基于原档位或取整显示；到期或当前曲模式不允许延时。到点停止保留歌曲、队列和进度，
退出另走既有 native 出口。自然播完消费当前曲模式，手动切歌继续保持；无歌曲时不能武装。
展示时钟由 `useSleepTimerDisplay` 在显示/前台期间持有，关闭、隐藏、卸载清理，重新打开从
截止时间重算。运行中定时和结束动作均为本次进程状态，重启不自动恢复定时。
正文有界滚动，TV 使用共享 sheet 高度预算，快捷档按原预设定位与选中。

### 顶部标签、全局字体体系与浮层组件视觉升级（2026-12-07）

- **无框下划线顶部标签与柔底筛选胶囊**：`QtSegmented` 与 `QtOption(kind="segment")` 不再套灰色外槽，底部以 `1px solid skin.divider` 分隔，选中项由绝对定位居中短圆角下划线（`38rpx × 5rpx` / 宽屏 `22px × 3px`）与强调色加粗文字标识；`QtOption(kind="chip")` 默认无底色边框，选中态呈浅透明强调柔底全圆角胶囊（`999rpx/999px`）；小号自适应下拉触发器（`kind="field" size="sm" fitContent`）同步采用胶囊外廓。
- **内置默认字体与 5 档字体风格**：以 SIL OFL 1.1 开源的 IBM Plex Sans SC `Text` 字重为源，按 GB2312 + Big5 L1 + 假名 + 全量 ASCII/Latin-1 + 仓库用字子集化并重命名为 `QtStudioSans`（避免保留名冲突及 iOS 系统名碰撞），随包置于 `/static/fonts/qt-studio-sans.ttf`（2.22 MB）并附 `OFL-1.1.txt`。`stores/font-scale.ts` 提供 5 档 `fontStyle`（`studio` 雅致新黑默认 / `system` / `light` / `serif` / `custom` 自定义 `.ttf`/`.otf`），通过 `uni.loadFontFace({ global: true })` 在 `App.onLaunch` / `onShow` / 外观页 `onShow` 注册并带并发去重与失败重试；`qtFont*` 助手自动拼接单字体名 `font-family`（未加载或 `system` 档省略以保持零开销与测试安全），手动排版组件（歌词、跑马灯、富文本、首页发现卡、桌面歌词设置面板及播放页歌词/字号预览）均安全读取 `fontScale.fontFamily`；缓存页「恢复默认设置」同步清理 3 个字体持久化键并调用 `fontScale.resetAll()`。
- **播放页与通用浮层精修**：
  - 播放页主播放键升级为正圆主色 CTA，进度条收细为 `3px` 轨 + `12px` 圆点（外层热区维持 `36px`），画廊封面增 `1px` 柔框，歌词工具与 FM 切源统一为胶囊底；内部弹层沿用主题令牌。
  - `QtSheet` 仅在触控窄屏（`!layout.isWide && !layout.isTv`）显示顶部拖拽把手并从 `scrollHeight` 中等额扣除，保证宽屏与 TV 高度预算完全不变；关闭键为圆形 `surfaceMuted` 按钮，且触控模式下内联样式不写 `height`。
  - `QtToastHost` 升级为浮岛胶囊 + 语义柔底圆徽标；`QtConfirmHost` / `QtUpgradePopup` / `QtNoticeSplash` / `QtFirstRunDisclaimer` 补齐 `1px solid skin.border` 外廓；`QtListFilter` 与 `QtPlaylistPicker` 输入框收口为带搜索图标与占位色的胶囊条。

### 开源审美借鉴交互与氛围精修（2026-12-07）

- **列表播放态、胶囊角标与底栏柔色高亮**：`qt-song-row-lite` 与 `qt-song-row` 通过 mock-safe `player.current` 比对呈现当前播放行（左侧强调色竖条 + `accentSoft` 柔底 + 强调色加粗标题），平台角标改为无框 `999rpx/999px` 胶囊（保留 TV `height:32px` 契约），动作图标收窄至 `34rpx/20px` 同时保持外层点击热区。`qt-tab-bar` 选中态在浮岛/拼底双模式统一采用 `accentSoft` 柔色胶囊。
- **详情氛围头卡与收藏 Hero**：`pages/playlist` 与 `pages/artist` 采用基于种子哈希的 8 组低饱和纯色氛围底（无 CSS 渐变），兼容 `cardStyle == "outlined"` 与封面 `1px` 细框；`pages/collection` 顶置独立默认收藏 Hero 卡（无默认收藏时不挂载，不混入 `.pl-item` 列表计数）。
- **播放页与首页微交互**：`pages/player` 画廊封面随播放/暂停在 `1 / 0.92` 间缩放呼吸（遵守 `qtPerformance.reduceMotion`），进度条拖拽时由内联 `dragging` 条件平滑增粗至 `6px` 轨 / `16px` 滑块，右侧顶栏工具保持无框图标+标签排布并配按下态。`pages/home` 竖屏「新歌速递」升级为横向 2 页 × 4 行快速点播架（保留全部 8 行节点与点播键），`qt-source-switcher` 竖屏上限扩至 `268rpx` 避免五字音源名截断，补齐首页播放高亮、封面细框、24rpx 辅助字号收敛及克制按下态。
