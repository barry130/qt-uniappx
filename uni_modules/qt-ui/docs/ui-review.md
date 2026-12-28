# qt-uniappx UI 审查结论与整改清单（活文档）

> 初版审查：2026-09-10（只读代码审查，12 个业务页面 + 17 个 qt-ui 组件 + stores/theme.ts + uni.scss）。
> 本文档是**活文档**：记录平台红线、整改进度与剩余问题。逐行号清单会随代码漂移失效，因此只保留
> 「按文件 + class 定位」的条目；精确行号以当前代码为准（grep 复核）。
> 2026-10 复核：P0 高危项已基本清零，剩余问题见 §3。

---

## 1. 平台红线（已实证，违反即回退）

1. **`box-shadow` 在 uni-app x Android 上导致点击穿透 / 命中丢失**。
   实证：`pages/settings`（`.group` 移除 shadow 后点击恢复）、`pages/search`（`.bar` 的 shadow 使音源切换器 ActionSheet 无响应，删除后恢复）、`pages/artist`（hero 内音源切换器、list-head 内播放全部按钮）。
   shadow 落在可点击元素**或其祖先**上即可能失效。已带 `border` 的元素直接删 shadow 即可（无视觉回退）。
   **禁止为视觉层级把 shadow 加回可点击区域**；纯装饰、不可点击的容器可用极轻 shadow（半径 ≤ 4rpx、alpha ≤ 0.06）。
2. **uni-app x 默认 `flex-direction: column`**：`align-items` 控制的是**水平（交叉）轴**。
   `align-items: center` 会让子节点按内容宽度收缩并居中 —— 长文本子节点因此溢出被两端裁掉，且
   `text-overflow: ellipsis` **永不生效**（没有宽度约束）。正确链：父级 `align-items: stretch` +
   子级 `flex: 1; min-width: 0`；要让字形居中用 `text-align: center`（元素仍占满整行，ellipsis 才生效）。
   实证：播放页导航标题/副标题（长标题被裁、省略号失效）。
3. **`QtActionSheet` 必须放在所有 `list-view` 节点之后**（原生组件层级问题，3/3 页面约定：
   artist / playlist / search）。放前面会被 list-view 盖住无法弹出。
4. **Vapor CSS 约束**（详见 `AGENTS.md` 与 `docs/design.md` §5）：扁平单 class、禁后代/子选择器、
   禁 `max-width: 100%`（脚本算 px 绑定 `width: Npx`）、禁未验证的 `linear-gradient` / `backdrop-filter` /
   CSS 变量 / `aria-*`。`uni.scss` 的 SCSS 变量**只在 uni.scss 自身**生效，页面/组件样式必须写字面量。
5. **宽屏唯一防御是逐节点 `-wide` px 覆盖**：宽屏下 1rpx ≈ 1.42dp（1600×900 实测），
   `rpxCalcMaxDeviceWidth` 在 Android 运行时未实现，任何会在 `isWide` 下渲染的节点都必须有
   `xxx-wide` class + px 规则（见 design.md §11.1）。
6. **所有页面必须用 `qt-page-frame`**（`max-width` 默认 1280，沉浸页传 `full-width`）。
7. **改 UI/CSS 后必须真机构建验证**：`npm run check`（47 个 .uvue 静态检查）不能替代 Vapor CSS 编译。

---

## 2. 整改进度（2026-10 复核）

### 已完成

| 项 | 内容 |
|---|---|
| P0-1 高危 shadow | 8 处高危全清：`qt-mini-player`（fab-inner）、`qt-segmented`（seg-item-active）、`pages/theme`（skin-option-active）、`pages/feedback/index`（tab-active）、`pages/mv`（card）、`pages/library`（pl-cover-wrap）、登录/找回密码/资料编辑/反馈提交表单容器、`pages/stats` + `pages/playlist` 列表头。另删：`pages/search` 4 处（bar/type-row 及 dark 变体）、`pages/artist` 6 处（hero/list-head 及 dark/whero 变体） |
| P0-4 `@tap`→`@click` | `pages/settings` 7 个 cell、`pages/login` 2 处、`pages/forget-password` 3 处全部改完（Vapor 下 `@tap` 不可靠，统一 `@click`） |
| P0-5 零散问题 | download `linear-gradient` 改纯色；theme 页删手写 isWide（改用 `layout.isWide`）；back-to-top `z-index` 100→950；playlist-picker `z-index` 9999→999；side-nav 用 `qtStatusBarPx()` 让位状态栏 |
| P0-2 部分 | `pages/library` / `pages/artist` / `pages/mv` 已补 `useThemeStore` 绑定 dark 类（其余 6 页见 §3.2） |
| P1-1 | 登录/找回密码/资料编辑/反馈提交表单按钮改用 `qt-button`；`qt-card-elevated` 已标 `@deprecated` |
| P1-3 部分 | history `.sub` 副标题色 `#6d8fd6`→`#6b7385`；library 三个 metric 图标底色统一为中性色；`uni.scss` 的 `$muted` 改为 `#6b7385`（4.75:1 达标）并新增 `$muted-dark: #a6adbc` |
| 触控目标部分 | library 导入/新建按钮 56→64rpx、daily 播放/更多 56→58rpx、`qt-back-to-top` 补 `-wide` px 尺寸（原 JS 定位 40px vs CSS 80rpx 溢出错位） |
| 歌单广场网格 | 竖屏 3 列阈值从 `>=420px` 降到 `>=340px`（主流机型 360~412px 从 2 列 → 3 列，封面约 92~109px），并删除 1024/768 两档死代码（`isWide` 已先返回 5 列） |
| 播放页 | 导航标题长文本 ellipsis 修复（stretch + flex:1 + min-width:0）；副标题歌手居中（`text-align: center`，保留宽度约束）；歌词预览区不再左右滑切歌（红框区滑动只保留下滑返回） |

### 未完成（详见 §3）

- P0-1 尾巴：约 38 处 shadow 仍在（§3.1）
- P0-2：6 页 dark 死代码未绑定（§3.2）
- P0-3：皮肤×深色未合成 + 3 处 accent 硬编码（§3.3）
- P1-2：action-sheet 未消费 skin token（§3.4）
- P1-3：settings 7 个 cell 图标颜色不统一（§3.5）
- P1-4 / P1-5 / P1-6 / P2：见 §3.6 ~ §3.10

---

## 3. 剩余问题

### 3.1 P0-1 尾巴：剩余 box-shadow（约 38 处，按文件分组，多为容器/卡片级）

> 风险分级：落在可点击元素或其祖先上 = 高危；纯装饰容器 = 低危。整改 = 已带 border 直接删，否则改用 border。

| 文件 | class（风险） |
|---|---|
| `pages/about/index.uvue` | `.logo` / `.group` 系列（含 `-dark` / `-wide` 变体，共 7 处，容器级低危） |
| `pages/daily/index.uvue` | `.song-play` / `.song-more`（+-dark，4 处，**可点击**中危） |
| `pages/download/index.uvue` | `.row` / `.scroll-dark` 附近 2 处（列表行，**可点击**中危） |
| `pages/feedback/detail.uvue` | 2 处（`.card` 系列） |
| `pages/history/index.uvue` | `.summary` / `.scroll` 系列 4 处 |
| `pages/home/index.uvue` | `.play-btn`（+-dark，2 处）—— ⚠️ **home 由用户手工恢复，不在整改范围** |
| `pages/library/index.uvue` | 2 处（`.summary` / `.list` 附近） |
| `pages/notice/list/index.uvue` | 2 处（`.n-item-dark` 等） |
| `pages/player/index.uvue` | `.cover-card` / `.sheet-wide` 2 处（封面装饰低危 + 抽屉容器） |
| `pages/playlist/index.uvue` | `.list-head-dark` / `.hero-dark` 2 处（**含播放全部按钮**高危） |
| `pages/playlists/index.uvue` | `.bar` / `.card` 系列 4 处（**整卡可点击**高危） |
| `pages/profile/index.uvue` | 2 处（`.profile-dark` 等） |
| `pages/search/index.uvue` | `.cover-load` 1 处（`z-index:10` 悬浮层；本身不可点但**可能盖住列表**，见 §4.3） |
| `uni_modules/qt-ui/components/qt-card/qt-card.uvue` | `.qt-card` / `.qt-card-elevated` 2 处（elevated 已标 deprecated） |
| `pages/artist/index.uvue` | `.avatar` 红晕 1 处 —— **有意保留**（纯装饰，不可点击） |

### 3.2 P0-2：6 页 dark 类仍是死代码

以下页面 `<style>` 声明了 `-dark` 类但**模板未绑定、未 import `useThemeStore`**：

`pages/search`（bar-dark/input-dark/type-row-dark/history-item-dark/tag-dark/row-dark）、
`pages/history`（summary-dark/scroll-dark）、`pages/download`（scroll-dark/row-dark）、
`pages/settings`（group-dark）、`pages/playlists`（bar-dark/card-dark）、`pages/about`（logo-dark/group-dark）。

> 注意：`page-dark` 目前是空操作 —— 多个页面模板引用了它但全项目没有定义。补定义或删引用二选一。

### 3.3 P0-3：`theme.dark` 与 `theme.skin` 未合成 + accent 硬编码

- `stores/theme.ts` 的 `setDark()` 只置布尔 + `applyAppTheme()`，**不切换 skin**；linen/aurora（亮色皮肤）+ 深色 = 亮底深卡视觉断裂；115 个 `-dark` 类全硬编码、绕开 skin token。
- accent 硬编码 `#e5484d`：`qt-side-nav.uvue`（图标 `:color` 三元、`.qsn-label-active`）、`qt-source-switcher.uvue`（当前音源）。应改 `theme.skin.accent`。

### 3.4 P1-2：`qt-action-sheet` 零 token 消费

`.as-sheet` 背景 `#f7f8fa` 不在任何 `QtSkin` 字段里；`.as-cancel` `#ffffff` 无 dark 变体；深色模式下弹浅色面板。另 `:89-90` 重复 `padding-bottom`（`env(safe-area-inset-bottom)` 覆盖前者，且 `env()` 未验证）。

### 3.5 P1-3：settings 7 个 cell 图标各一种色

`#6d8fd6` / `#7c6cf2` / `#d99b3f` / `#9b82d9` / `#4fb186` … 仅清缓存的 `#e5484d` 符合锚点。建议功能图标统一 `#5f6775`（次要文字色），危险操作用 `#e5484d`。

### 3.6 P1-4：圆角 / 字号 / 间距未形成节奏

圆角混用 14~48rpx 九档、字号 20~44rpx 九档。建议收敛到圆角 `16/20/24/32` 四档、字号六档，写进 `uni.scss` 作文档基准（页面仍需写字面量，见红线 4）。

### 3.7 P1-5：触控目标偏小（< 88rpx / 44dp）

`qt-segmented`（60rpx）、`qt-source-switcher`（64rpx）、`qt-notice-bar` `.bar-close`（56rpx）、
`pages/daily` 播放/更多按钮（58rpx）、`pages/search` `QtIcon size=22`（约 12dp，最严重）。
原则：图标视觉尺寸与可点区域解耦 —— 图标 22~44rpx，外层包 padding 撑到 ≥ 88rpx。

### 3.8 P1-6：`qt-page` / `qt-ui` 根组件闲置

`qt-page-frame` 是全站唯一页面外壳；`qt-page.uvue` / `qt-ui.uvue`（默认 maxWidth 1200 vs frame 1280）
无人使用，建议废弃或内部包装 frame（README 已改为指向 `qt-page-frame`）。

### 3.9 P1-4 延伸：次要文字色统一

页面混用 `#9aa1b2` / `#9aa2b0` / `#a2a9b7` / `#6b7385` / `#5f6775`。锚点：浅底 `#6b7385`（4.75:1），
深底 `#a6adbc`。`#9aa1b2` 白底仅 2.6:1，已废弃（深底 5.9:1，`-dark` 变体可保留）。

### 3.10 P2 打磨

- 全站无按压态（`:active` / touchstart 反馈）—— 至少给主 CTA 加压暗 8%
- toast 时长/类型不统一（1500/2000/2500/3000ms 混用）
- `pages/download` 删除/重下无反馈（无 toast）
- 空/加载态两套范式（`qt-loading` vs 纯文字），空状态文案各写各的 → **已做 `qt-empty` 收敛（2026-10-29，见 §3.11 与 design.md §11.1），剩余页面待接入**
- `qt-notice-bar` `onTap()` 定义但模板从未绑定（死代码）
- 宽屏圆角比例错位：`qt-notice-splash`/`qt-upgrade-popup` 32rpx→wide 应为 22px，`qt-notice-bar` 18rpx→14px
- `pages/library` `.create-btn-plus` 用文本 `+` 充当图标（design.md §4.1 禁止）→ 改 `<QtIcon name="plus">`
- `setCustomSkin` 8 个位置参数 → 改对象参数；未暴露 `accentSoft`/`surfaceStrong`
- `cloneSkin` 整体替换 reactive → 全页 computed 重算，改 `Object.assign`
- `JSON.parse(savedSkin) as QtSkin` 不安全断言 → 加 `isSkin()` 守卫补默认值
- `QtSkin` 缺语义 token：`scrim`（遮罩统一）/ `importAccent` / `success` / `warning` / `danger`

---

### 3.11 2026-10-29 复核实测（数字版，取代定性描述）

三路只读审计（视觉一致性 / 四态覆盖 / 交互工艺）的实测数字，作为上面各条的验收基线：

| 维度 | 实测 | 结论 |
|---|---|---|
| 令牌落地 | `skin.border` 155 处、`skin.textMuted` 301 处、725 个节点走 `qtFont`；`qtFontDual` 700 / `qtFont` 4 / `qtFontPx` 73 | 主路径已经很令牌化 |
| 手写深色调色板 | 26 个 `-dark` 类 + 53 处 `themeStore.dark ?` 三元，值为 `#212734`/`#2a2f3a`/`#e9ebf0`/`#9aa2b0`，与任何 `skin.*` 都不等 | 换 linen/aurora/ocean 时 chart/登录/反馈/资料页「半页仍是 graphite 深色」——唯一用户侧直接可见的翻车项 |
| 硬编码浅色线 | 21 处（`#eff1f5`/`#eef0f5`/`#e5e8ee`/`#e6e8ee`/`#e8ebf2` 五种并存） | 深色下这些线消失或刺眼 |
| 次要文字灰 | 14 个灰值 63 处，无主流（`#9aa1b1` 11 处 vs `#8b93a2` 10 处平分） | 11 个页面副标题色肉眼不一致 |
| 字号 | `qtFont(23)` 69 处与 22/24 混用（22:107、24:125） | 23rpx 是「随手挑值」，应删 |
| 圆角 | 64 个不同取值 / 798 处声明（rpx 34 个 2~150、px 30 个 1~90），设计文档只许 16/20/24rpx | 卡片边缘参差，是「不像一个设计系统」最明显的信号 |
| 分隔线粗细 | 1px 149 处、1rpx 9 处，**不存在 0.5px** | 粗细不是问题，线色才是 |
| 死令牌源 | `uni.scss` 零消费者、`glass.css` 的 `qt-glass` 0 使用、`page-dark` 13 处绑定全仓库无 CSS 定义 | 三套「假真源」，应删 |
| 四态 | 骨架屏很扎实（条数/行高无漂移）；错误态系统性缺失：10 处请求失败被吞成 toast/空数组/静默 | 失败与「暂无数据」同形，用户无法自救 |
| 空态 | 53 处手写，只有 `pages/collection` 做全（芯片+标题+说明+双按钮） | 已抽 `qt-empty` 并接入 history/download/daily/chart/artist/search |
| 触控 | 红心/更多 19~20dp、播放页工具键 19dp、`.prog-range` 可拖区仅 15dp、首页搜索/铃铛 34dp | 手机端「点不中」的主因 |
| 反馈 | 87 处主动把 `hover-class` 设为 `none`，仅 8 处保留 | 手机点按零反馈 |
| 动效 | 全库仅 6 个组件有 `transition`；`pages/player` 0 个（切歌硬切）、大面板（action-sheet/队列/偏移/picker）全是 v-if 直出 | 缺一层润滑，不是缺一整套动画 |

优先序（按用户可见度）：① 杀 `-dark` 调色板 ② 21 处线色 → `skin.divider` ③ 14 灰收 3 档 ④ 圆角 64 → 3 档 ⑤ 三处表单孤岛（login/forget-password/profile-edit 的 `#f4f5fa`+`#eef0f5`）。

---

### 3.12 2026-10-29 落地记录（6 批次，用户「按建议全部优化修复」）

按 3.11 的优先序落地 ①②③⑤⑥⑦，实测数字如下：

| 项 | 改前 → 改后 | 做法 |
|---|---|---|
| ① 手写深色调色板 | 26 个 `-dark` 类 + 53 处 `themeStore.dark ?` → **0 类 / 1 处** | 类全部并入 `themeStore.skin.*`（容器 surface/surfaceMuted/coverPlaceholder，文字 text/textMuted，强调 accentSoft）；剩下 1 处是 `qt-skeleton-shine` 的光泽透明度常量，属合理场景；`page-dark` 这种 0 CSS 定义的死绑定（13 处）删除 |
| ② 硬编码浅色线 | 21 处 5 种灰 → **0** | 分隔线统一 `themeStore.skin.divider`（全库 48 处消费），`#eff1f5/#eef0f5/#e5e8ee/#e6e8ee/#e8ebf2` 清零 |
| ③ 次要文字灰 | 14 个值 63 处 → **2 个值** | `#737b8e`（= linen `textMuted`）用于主副文字、`#969dad`（= `textSubtle`）用于弱说明；替换 47 处，与皮肤令牌精确相等，深色皮肤由内联覆盖 |
| ⑤ 触控热区 | 红心/更多 20dp、播放工具键 19dp、进度条 15dp、首页搜索/铃铛 34dp → **34dp / 44dp** | 行内图标外套 `.row-hit`/`.lite-hit`（68rpx，宽屏 40px），图标本体尺寸不变；播放页 `.action-hit`/`.lyric-tool`/`.prog-range` 加高；首页 `.icon-btn`/`.search` 88rpx |
| ⑥ 动效（2026-10-29 历史实现） | 当时加入播放页封面淡入 0.32s、底部面板 0.24s、面板 0.22s | 2026-11 的选择族统一改用 QtSheet 显隐挂载，不再宣称 action-sheet / picker / sort 保留旧延时关闭动画；列表仍用 `useQtReveal` 错峰淡入，其他特殊业务面板以当前源码为准 |
| ⑦ 错误态 | 失败吞成 toast / 空数组 / 静默（审计点名 10 处） | 复用 `qt-empty` 当错误卡（图标 alert + 说明 + 「重新加载」），与真空态区分；chart/home/daily/daily-recommend/search/artist 等页补 `action-text="重新加载"` |

**④ 圆角未动的原因**：64 个取值里至少三种是合法家族——卡片 16/20/24rpx、底部面板 `32rpx 32rpx 0 0`、胶囊 999；其余 5/6/10/14/18/22 是随手值。全局一刀切会把面板顶部圆角压小、把胶囊变方块，比现状更乱。正确顺序是先立「元素家族 → 档位」契约再按家族批量替换，属独立一次改动。

### 3.13a 2026-12-01 简约化轮（用户「简约、大气高级」，全部直接修改）

原则：底色保持中性，强调色只留给「主操作 / 播放态 / 收藏态」三处；选中仍走 `qtSelectionColor`。

- **当前项高亮去粉**：tab-bar 胶囊、side-nav、我的 / 设置中栏当前项、播放队列当前行，`accentSoft` → `surfaceMuted`；图标与文字仍为 accent。`check-side-nav-reveal` / `check-tv-settings` 的断言同步改为 `surfaceMuted`。
- **播放全部 = 唯一实心主按钮**：`qt-song-list-actions`、歌手页两处、搜索、本地音乐、本地混音改为 `accent` 实底 + `onAccent` 图标文字；次要胶囊去描边。首页新歌行内播放键降为中性 `surfaceMuted` + `icon`。
- **平台小签去彩**：`qt-song-row` 的 pbadge 与 `qt-song-row-lite` 的 lite-tag 不再用平台品牌色，改 `textSubtle` 字 + 皮肤 `border` 描边。
- **装饰图标底与封面占位去粉**：关于 / 反馈 / 通知卡图标底改 `surfaceMuted`；迷你播放条、正在听、听歌详情、本地文件夹的无封面占位改 `coverPlaceholder` + `iconMuted`。
- **描边减淡**：所有浅色皮肤 `border` 透明度 0.12–0.16 → 0.09–0.11，深色 0.14/0.15 → 0.11（`mediaBorder` 不变）。首页分区标题 34rpx/600 → 36rpx/700，拉开层级。
- **顺带修复两处工作区遗留语法错误**：`pages/playlists/index.uvue` catPanelStyle 多一个 `)`（导致 `check-tv-primary` 退出码 13），`styles/glass.css` 去 box-shadow 时留下 6 个未闭合规则块。
- 验证：`npm run check` exit 0；HBuilderX 5.34 `launch app-android --compile true` 49 页编译成功（ready 61.9s）。未装机截图，深色皮肤逐页目测仍属下方待办 5。
- 未动：首页发现卡（已用低饱和莫兰迪底 + 封面）、播放页（封面取色已存在）、圆角 / 字号 / 间距家族化（下方待办 1、3、4，需截图复核后再批量）。

### 3.13b 2026-12-01 第二批：颜色收敛 + 版式（用户「整体 UI 随便改，包括各种布局」，功能不变）

- **颜色收敛**：强调色只留给每屏唯一主操作、播放态与收藏态。播客订阅与选中节目、首页失败重试与音源提示、公告条、平台插件引导、听歌详情设置入口、下载继续、收藏夹计数、播放页候选音源角标、找回密码验证码、本地音乐空态、歌单未收藏态、识曲封面、听歌报告歌手头像、消息中心「全部已读」改为中性 surface / surfaceMuted / text；权限已授权改 success。
- **QtButton `primary` = 实心主色**：`accent` 实底 + `onAccent` 文字、600 字重，每屏 / 每个 sheet 至多一个。批量条、DLNA 刷新、搜索、每日推荐重试与风格生成、变调「原调」、私人 FM「打开播放详情」、播客书签「记下此刻」降为 secondary / ghost / outline。
- **列表与详情头部开放式**：`qt-song-row` / `qt-song-row-lite` 去行底色与分隔线，悬停改中性 `rgba(128,128,128,0.10)`；骨架行分隔线透明（保留 1px 几何）。歌单 / 每日新歌 / 歌手详情头部去卡片外壳：封面 240rpx（宽屏 128px，歌手为圆形），标题 40rpx / 22px、700，列表头与工具条改用页面底色。
- **表面卡去描边**：页面平面上的卡片只靠 surface 与页面底色分层，不再画 1px 描边——QtCard default / muted（outline 仍描边）、我的页、设置总览分组、听歌报告、下载、私人 FM 与播客头部、每日推荐风格卡、识曲结果、反馈卡、通知卡、导入歌单步骤卡、首页提示、公告条。浮层（sheet、导入锁定卡、下拉面板、输入框）保留描边。
- **我的页**：用户头部不再套卡片，只在「个人信息」页时铺中性当前项底色；头像改圆形 120rpx / 72px / 48px（中栏），加载底色 coverPlaceholder。
- **首页 / 搜索 / 收藏**：首页搜索框改 surfaceMuted 无描边胶囊，铃铛去底，分区间距 56rpx，榜单与新歌行去分隔线。宽屏搜索行去卡片外壳，输入框 surfaceMuted 无描边，分类条去卡片底。收藏页去掉 COLLECTION 眉题，标题 44rpx / 26px、700，导入按钮去描边，封面占位 coverPlaceholder。
- 修复：字体审计 4 处 `qtFontDual` 基值与类 rpx 不一致（`.desc` 24rpx、`.cand-badge` 20rpx）；首页宽屏榜单行删去无效的 divider 内联色。
- 未动：TV 焦点 / 56px 下限 / 行高契约、详情页左栏几何（`detail-layout.ts`）、播放页、首页发现卡、tab-bar 与迷你播放器尺寸。未装机，深色皮肤逐页目测仍属下方待办 5。

### 3.14 2026-12-06 静奢杂志感升级与外观工坊扩展（Quiet Luxury）

- **默认色板升级（暖纸白 + 黑胶暗房）**：`stores/theme.ts` 默认 `Linen` 浅色升级为暖纸白（`#f4f1ea` 画布 / `#fcfbf8` 暖象牙白卡片 / `#181715` 墨色 / `#76726a` 次级暖灰 / `#c43b41` 哑光暗红）；深色升级为黑胶暗房（`#0e0f12` 画布 / `rgba(23,25,31,0.94)` 表面 / `#f3f1ec` 象牙白 / `#9a968e` 暖灰 / `#d64e54` 暗红）。`makeSkin()` 新增基于亮度的 `contrastOnAccent()` 自动计算 `onAccent`（支持浅金、象牙白等高亮强调色）并自动推导冷暖中性面色、分隔线与输入底槽。
- **预设皮肤扩至 11 套双色方案**：保留原有 7 个 ID（`linen`、`graphite`、`aurora`、`ocean`、`forest`、`sunset`、`blossom`）并新增 4 套高定风格——`obsidian`（静奢墨韵，单色墨黑/象牙白主按钮）、`brass`（黑胶香槟金）、`celadon`（青瓷宣纸）、`slate`（雾蓝石板），均配套浅/深两套调色。
- **4 项持久化外观可选项**（`ThemePayload` 向后兼容默认）：
  - `cardStyle`：`"flat"`（无框色面，默认） / `"outlined"`（极细微框），接入 `qt-card`、设置总览、我的页、首页提示、榜单卡、歌单宽屏左栏。
  - `accentStyle`：`"skin"`（跟随皮肤，默认） / `"mono"`（静奢黑白） / `"crimson"`（经典暗红） / `"brass"`（黑胶鎏金），动态覆写 `accent`/`onAccent`/`accentSoft`（保存自定义皮肤时自动回到 `"skin"`）。
  - `coverRadius`：`"sharp"`（唱片锐角，默认） / `"soft"`（柔和圆角），接入首页、本地合辑、歌单/收藏/歌单广场、迷你播放条、宽屏播放栏、歌曲行与播放页画廊/底栏封面（排行榜保留固定 px/rpx 圆角契约）。
  - `wallpaperOpacity`：`"light"`（通透） / `"medium"`（均衡，默认） / `"strong"`（护眼），动态改写壁纸遮罩 `overlay` 透明度。
- **外观与皮肤工坊重设计（`pages/theme/index.uvue`）**：顶部新增实时预览工坊卡（微型顶栏 + 唱片双环封面 + 主 CTA + 浮岛 Tab + 壁纸遮罩实时反馈）；皮肤切换区改用 `<QtOption kind="card" :preview="true">` 三层微缩架构卡并按字号动态伸缩；新增「质感与细节」与「壁纸遮罩浓度」控制卡；修复自定义主题输入暗色可读性；同步扩充 `settings-search.ts` 检索词与设置总览实时主题摘要。
- **首页发现卡与页面精修**：`qt-home-discovery` 去除饱和莫兰迪实色块，升级为 `skin.surface` 编辑部画廊卡（磨砂药丸标题徽标、无封面同心唱片环、中性墨色双行说明、主题强调色 CTA）；首页竖屏歌曲整行可点、统一本地合辑分区字号（`36/20` / `700`）；`qt-tab-bar` / `qt-side-nav` / `qt-profile-overview` 清理 `#ff4b4b` 硬编码改用 `skin.danger`，优化浮岛 Tab 选中胶囊、迷你播放器主控色、宽屏播放栏深浅自适应滑块与播放页黑胶唱盘细环/鎏金中轴。
- **验证**：`npm run check`、`npm run check:home-discovery`、`npm run check:settings-search` 全部 0 错通过；与改动相关的 TV 回归（`check:tv-navigation`、`check:tv-controller`、`check:tv-density`、`check:tv-settings`、`check:tv-queue`、`check:tv-native-collector` 及 `check:tv-primary` 首页/榜单/歌单广场/设置/我的、`check:tv-list-hosts` 歌单详情）全部通过。未装机编译，仍需 HBuilderX 真机/模拟器复核 Vapor CSS 渲染效果。

### 3.14a 2026-12-06 真机复核精修、暖白纸面统一与小组件巡检

- **「我的」及暖色浅底和谐度统一**：修复 `LINEN_LIGHT` / `OBSIDIAN_LIGHT` 原 `surface`（`#ffffff`）与 `surfaceStrong`（`rgba(251,250,247,0.98)`）色温倒挂问题，将 `surface` / `tabSurface` / 暖色浅皮 `sheetSurface` 统一微调为暖象牙白 `#fcfbf8`、`surfaceStrong` 升至 `rgba(255,254,251,0.98)`（同步协调 `Sunset` `#fdfaf6`、`Blossom` `#fdfafb`），消除「我的」/「设置」无封面大卡片与首页、外观页之间的偏冷白块落差。同时为 `qt-profile-overview` 补充头像 1px 描边、五宫格横向内边距（`12rpx` / `10px`）、两块卡片纵向呼吸间距（`24rpx` / `16px`）与更新红点右距，并在 `pages/user`、`pages/profile/edit` 接入 `cardStyle == "outlined"`。
- **外观页真机细节修复（`pages/theme/index.uvue`）**：实时预览标题精简为「暖纸夜曲」防止大字号窄屏截断；预览底部选中 Tab 胶囊底色改为 `skin.surfaceMuted` 与真实 `qt-tab-bar` 对齐；封面圆角示例图标改用 `4rpx`/`10rpx`（宽屏 `2px`/`6px`）拉开锐角与柔和对比；所有选项横排末项绑定 `.option-last` 去掉尾边距实现左右完全对称。
- **小组件巡检修复（10 处）**：`qt-toast-host` 修复深色模式下 `error`/`success` 提示框 0.16 透明度透底问题（深色改用实感 `surfaceStrong` + 彩色描边/图标）；`qt-confirm-host` 改用 `sheetSurface` + `border` 与其它暗色弹窗统一；`qt-settings-overview` 清理最后一处 `#ff4b4b` 改走 `skin.danger` 并补足红点右边距；`qt-notice-bar`、`qt-notice-card`、`qt-feedback-card`、`qt-skeleton-list` 接入 `cardStyle == "outlined"`（其中 `qt-feedback-card` 清理 `#4fb186`/`#191d26`/`#737b8e` 硬编码改用 `skin.success` 等令牌）；`qt-empty` 图标卡补 1px 细描边；`qt-playlist-picker` 歌单封面接入 `coverRadius` 与 1px 描边；`qt-local-row` / `qt-local-mixes` 宽屏悬停反馈统一改为浅/深双色可见的 `rgba(128,128,128,0.10)`。
- **验证**：`npm run check`、`npm run check:home-discovery`、`npm run check:settings-search`、`npm run check:tv-settings`、`npm run check:tv-density`、`npm run check:tv-queue`、`npm run check:tv-navigation`、`npm run check:tv-controller`、`npm run check:tv-native-collector` 全部通过（0 错误）。

### 3.14b 2026-12-07 顶部标签无框下划线、内置默认字体与播放页/小组件精修

- **顶部标签与筛选胶囊改造（参考流媒体顶部导航视觉）**：`qt-segmented` 与 `qt-option`（`kind="segment"`）去灰底外框，升级为无边框底部分隔线导航 + 选中态居中短圆角强调色下划线指示条；`kind="chip"` 与 `kind="menu"` 升级为未选中无框轻排 + 选中态浅色柔和胶囊（`999rpx/999px`）+ 高亮文字；`qt-page-frame` 顶栏搜索框、`pages/search` 宽屏搜索行、`pages/playlists` 顶栏与 `kind="field" size="sm" fitContent` 下拉触发器统一收口为胶囊形态。
- **内置默认字体 `QtStudioSans`（雅致新黑）与 5 档字体体系**：
  - 选用 **IBM Plex Sans SC `Text` 字重**（SIL OFL 1.1），按 GB2312 + Big5 一级常用字 + 仓库用字 + 日文假名 + 全量 ASCII/Latin-1 子集化并重命名为内部字体族 `QtStudioSans`（不含保留名 `"Plex"`），落盘 `static/fonts/qt-studio-sans.ttf`（2.22 MB，9,635 字形）与 `static/fonts/OFL-1.1.txt`。
  - `stores/font-scale.ts` 扩展 5 档 `QtFontStyle`：`studio`（雅致新黑，默认）/ `system`（系统黑体）/ `light`（轻盈细体）/ `serif`（雅致宋体）/ `custom`（自定义 `.ttf`/`.otf`）；通过 `ensureBuiltinFontLoaded()` 调用 `uni.loadFontFace({ global: true, family: "QtStudioSans", source: "url('/static/fonts/qt-studio-sans.ttf')" })`，内置并发去重、失败回落系统字体与 `App.onLaunch` / `App.onShow` / 外观页 `onShow` 重试（兼容 Android 冷启 `page is not ready`）。
  - `fontScale.fontFamily` 自动注入全部 `qtFont*` 助手，并补齐 `qt-rich-text`、`qt-focus-lyrics`、`qt-playing-track`、`qt-page-frame`、`qt-marquee`、`pages/player`、`pages/desktop-lyric`（仅设置面板 UI，不干扰原生桌面歌词窗口 `typefaceIndex`）与 `qt-home-discovery` 手写字体路径；`pages/theme/index.uvue` 新增 1+2+2 布局「字体风格」卡片与恢复默认回到 `studio`；`settings-search.ts` 扩充字体检索词；`pages/cache/index.uvue` 恢复默认设置纳入 3 个字体持久化键并改调 `fontScale.resetAll()`。
- **播放页视觉精修（`pages/player/index.uvue`）**：主播放/暂停键升级为圆形主控 CTA（按 `mainSizePx` 动态计算正圆半径）；画廊封面增加 `1px solid` 柔和边框；进度条轨道收细至 `3px` 并配 `12px` 居中圆点滑块（保持 `36px` 触控热区）；歌词工具按钮与私人 FM 切换徽标升级为柔和药丸胶囊（保留 `44px` 外层点击热区）；内部弹层（播放队列当前行、歌词偏移步进与候选音源行）统一走主题令牌与细描边；歌词主行/译文/罗马音/逐字与字号预览接入全局字体家族。
- **通用弹层与小组件精修**：
  - `qt-sheet`：触控竖屏新增顶部轻拖拽指示条（宽屏与 TV 自动隐藏且不影响 TV 高度预算），顶部/外框增加 `1px` 细描边与 `36rpx/18px` 圆角，关闭按钮升级为圆形柔和底按钮。
  - `qt-action-sheet`：取消文案提升至 `500` 字重；保留全部行高与 TV 预算契约。
  - `qt-toast-host`：升级为浮岛胶囊提示条（`999rpx/999px`），图标包裹语义柔底圆形徽标（`dangerSoft`/`successSoft`/`accentSoft`）配 `sheetSurface` 与语义细边框。
  - `qt-confirm-host` / `qt-upgrade-popup` / `qt-notice-splash` / `qt-first-run-disclaimer`：统一补齐 `1px solid theme.skin.border` 细边框与 `32rpx/16px` 圆角节奏，升级弹窗版本角标改胶囊形态。
  - `qt-list-filter` / `qt-playlist-picker`：内嵌筛选框与新建歌单输入框升级为胶囊形态（`999rpx/999px`）、前置搜索图标、细边框与主题占位色。
- **验证**：`npm run check`（全量门禁）、`npm run check:tv`（17 个 TV 回归套件全绿）、`npm run check:home-discovery`、`npm run check:settings-search`、`npm run check:empty-catch`、`node tools/check-cache-account-isolation.mjs` 及内置字体加载/重试/去重/降级行为自检全部通过（0 错误）。仍需 HBuilderX 真机 Android/iOS 构建验证 Vapor CSS 与 `uni.loadFontFace` 实际渲染效果。

### 3.14c 2026-12-07 开源审美借鉴全量落地（P0 歌曲行与底栏 + P1 详情氛围/收藏/播放微交互 + P2 首页快速点播与按下反馈）

- **P0 歌曲行播放态高亮、无框源徽标与底栏选中胶囊**：`qt-song-row-lite` 与 `qt-song-row` 接入 mock-safe 当前播放行高亮（左侧强调色细指示条 + 浅强调色底面 + 强调色加粗歌名，宽屏 `10px` 圆角），音源平台角标升级为无框柔和全圆角胶囊（`999rpx/999px`，保留 TV `height:32px` 与触控内联无 `height` 契约），收藏/更多图标视觉收敛至 `34rpx/20px`（外层触控热区不变）并为封面补齐 `1px solid` 细框。`qt-tab-bar` 浮岛与拼底两种模式选中态统一改用 `skin.accentSoft || skin.surfaceMuted` 柔色胶囊（拼底圆角 `32rpx`），图标精调至 `44rpx`（拼底 `34rpx`）。
- **P1 详情页氛围头卡、收藏默认喜爱 Hero 与播放页微交互**：
  - `pages/playlist` 与 `pages/artist` 头部接入确定性纯色氛围底（8 组低饱和浅/深色表，零 CSS 渐变）并尊重 `cardStyle == "outlined"` 与封面 `1px solid` 细框；歌手页宽屏封面同步接入 `coverRadius`，歌单搜索框收口为 `20px` 胶囊。
  - `pages/collection` 新增默认收藏歌单独立 Hero 卡（`.fav-hero` / `.fav-hero-wide`，带「默认收藏」胶囊与一键圆形播放键；无默认收藏时自动隐藏不影响既有列表断言），歌单封面补细框，主次按钮与行增加柔和按下反馈，导入/新建按钮字号收敛至 `24rpx`（`qtFontDual(24, 13)`）。
  - `pages/player` 画廊封面新增播放/暂停缩放呼吸动效（尊重 `qtPerformance.reduceMotion`）；进度条支持拖拽态实时加粗（轨 `3px→6px`、滑块 `12px→16px`，模板内联 `dragging` 兼容片段测试）；顶部右侧「风格/投屏/分享」保持与其他页面一致的无框轻排并补充主/次按键按下反馈。
- **P2 首页竖屏 2 页快速点播、正在播放高亮与全局触控反馈**：`pages/home` 竖屏「新歌速递」升级为横向 2 页 × 4 行快速点播卡（首列 `86%` 宽露出次列，完整保留 8 行 DOM 与播放键契约）；竖屏搜索提示优化为「搜索歌曲 / 歌手」并将 `23rpx` 辅助字号收敛至 `24rpx`；`qt-source-switcher` 竖屏最大宽度放宽至 `268rpx` 避免「网易云音乐」截断；首页竖屏/宽屏新歌行接入正在播放态高亮，全页 6 处封面补 `1px solid` 细框；首页卡片/行及 `qt-home-discovery` 动作按钮补充克制按下反馈。
- **验证**：`npm run check`、`npm run check:home-discovery`、`npm run check:settings-search`、`npm run check:tv`（17 组 TV 回归全绿）全部通过，0 错误。仍需 HBuilderX 真机 Android/iOS 编译复核 Vapor 动效与实际观感。

### 3.13 待办（下一轮，按收益排序）

1. **圆角家族化**：卡片 20rpx（宽屏 10px）、面板 24rpx + 顶部 32rpx、胶囊 999、封面 12rpx（宽屏 8px）、输入框 16rpx；按 CSS 选择器家族批量替换 + 截图复核。
2. **按下反馈**：87 处 `hover-class="none"` 中，真正需要按下态的是可点卡片与主按钮（新增 `qt-pressable` 或 QtButton 内建 `:active` 降透明度）；不要给所有行都加，点按闪烁更糟。
3. **字号收敛**：`qtFont(23)` 与 22/24 混用仍在，按行类型分档（正文 24、辅助 22）后替换。
4. **间距节奏**：审计尚未覆盖，建议一律落在 4/8/12/16/24 的 8 格上。
5. **深色皮肤回归**：①②③ 之后需要在 graphite/aurora/ocean 下逐页截图复核（本轮只做了静态检查 + 两端编译，未逐页目测）。

------------------------------------------------------------------------------

## 4. 2026-10 新增已验证结论（非 UI 但也影响体验）


1. **163（网易云）版权受限专辑返回 HTTP 200 + `{"resourceState":false,"code":404}`**：
   `services/http.ts` 的 `directRequest` 只按 HTTP 状态码（200~299）判断成败，因此这类失败是**静默成功**、
   返回空数据。调用方（如 `albumDetail`）拿到空结果时应有兜底（专辑页已加「该专辑曲目暂无授权」提示）。
2. **异步竞态**：切音源/切分类时用单调递增 generation token（`searchSeq` / `hotSeq`），
   每个 `await` 之后、写响应式数组**之前**校验 token，过期结果直接丢弃。
3. **榜单/专辑入口必须把 `name` / `desc` / `pic` 随 URL 传给详情页**：详情页的 hero 由 query 参数构建，
   依赖接口回填可能拿到空（版权专辑即如此）。
4. **`pages/search` 的 `.cover-load`**（`position:absolute; z-index:10`，位于所有 list-view 之前）疑似
   与红线 3 同类层级隐患，暂无用户报告，留意即可。

---

## 5. 验证清单（每次 UI 改动后）

- [ ] `npm run check`（47 个 .uvue 静态检查，0 error）
- [ ] HBuilderX 真机构建通过（静态检查不替代 Vapor CSS 编译）
- [ ] compact / medium / wide / desktop 四档视口验证（`isWide` 为 `width >= 900 || (landscape && width >= 600)`）
- [ ] light + dark + 皮肤组合验证
- [ ] 点击穿透回归（重点：mini-player FAB、分段控件、皮肤选项卡、表单按钮、MV 卡片、设置 cell、ActionSheet）
- [ ] 更新 `docs/design.md` / `readme.md`（若改了 UI 模块结构或公共组件 API）
