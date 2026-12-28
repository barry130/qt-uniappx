export type QtSettingsSearchSource = { key: string; title: string; value: string };
export type QtSettingsSearchResult = { key: string; entryKey: string; title: string; path: string };
type SettingsTopic = { entryKey: string; title: string; keywords: string };

const TOPICS: SettingsTopic[] = [
  { entryKey: "source", title: "默认音源", keywords: "来源 音乐平台 切换音源 换源" },
  { entryKey: "pack", title: "安装平台插件", keywords: "线路 优先级 借用 HTTP 链接 本地文件 导入 教程" },
  { entryKey: "pack", title: "平台插件更新与卸载", keywords: "检查更新 升级 删除 引擎 回退 固定版本" },
  { entryKey: "source-auth", title: "平台启用与优先级", keywords: "音源排序 上移 下移 禁用" },
  { entryKey: "source-auth", title: "参与聚合搜索", keywords: "聚合范围 多平台 搜索源" },
  { entryKey: "source-auth", title: "音源账号登录", keywords: "网易云 QQ 酷狗 酷我 咪咕 扫码 密码 短信 网页 Cookie 退出" },
  { entryKey: "source-auth", title: "登录态使用范围", keywords: "数据请求 播放请求 账号 Cookie" },
  { entryKey: "source-auth", title: "播放音质", keywords: "默认音质 WIFI Wi-Fi 无线 移动网络 流量 标准 高品质 无损 FLAC" },
  { entryKey: "source-auth", title: "下载音质", keywords: "WIFI Wi-Fi 无线 移动网络 流量 标准 高品质 无损 FLAC" },
  { entryKey: "source-auth", title: "同步歌单", keywords: "账号 收藏 我的收藏 我的歌单 平台" },
  { entryKey: "play-settings", title: "启动时自动播放音乐", keywords: "启动续播 自动播放 打开软件 恢复播放" },
  { entryKey: "play-settings", title: "默认倍速", keywords: "速度 加速 减速 播放速度" },
  { entryKey: "play-settings", title: "定时关闭", keywords: "睡眠 定时器 倒计时 停止播放 退出 播完本曲" },
  { entryKey: "play-settings", title: "同时播放", keywords: "混音 其他应用 声音 中断 音频焦点" },
  { entryKey: "play-settings", title: "无缝播放", keywords: "连续播放 下一首 预加载 预取 gapless" },
  { entryKey: "play-settings", title: "迷你播放器", keywords: "悬浮球 悬浮窗 浮动 长条 底栏 固定播放栏 展开" },
  { entryKey: "play-settings", title: "蓝牙车载歌词", keywords: "车机 耳机 蓝牙歌词 歌手栏 标题栏 兼容" },
  { entryKey: "play-settings", title: "均衡器", keywords: "EQ 音效 低音 高频 五段调节" },
  { entryKey: "play-settings", title: "曲风识别", keywords: "曲风 风格 流派 AI 模型 性能 轻听服务端 Beta 开关" },
  { entryKey: "play-settings", title: "按曲风自动匹配预设", keywords: "曲风 风格 流派 自动均衡器 自动音效 摇滚 电子 民谣 爵士 古典 说唱" },
  { entryKey: "play-settings", title: "升降调", keywords: "音调 半音 变调 pitch" },
  { entryKey: "play-settings", title: "32bit 浮点输出", keywords: "音频 混音 输出 爆音 无声" },
  { entryKey: "play-settings", title: "软解优先", keywords: "软件解码 硬件解码 解码器 兼容" },
  { entryKey: "play-settings", title: "音量增强", keywords: "响度 增益 声音小 音效" },
  { entryKey: "play-settings", title: "响度均衡", keywords: "ReplayGain R128 音量平衡 忽大忽小 响度归一 LUFS" },
  { entryKey: "play-settings", title: "音乐缓存上限", keywords: "缓存大小 空间 存储容量 限额" },
  { entryKey: "player-bar", title: "播放页展示", keywords: "按钮 工具栏 下载 音质 屏蔽 倍速 升降调 定时关闭 均衡器 换源 恢复默认" },
  { entryKey: "download-settings", title: "保存位置", keywords: "下载目录 下载路径 文件夹 存储位置" },
  { entryKey: "download-settings", title: "下载文件名格式", keywords: "命名 歌名 歌手 文件名称" },
  { entryKey: "download-settings", title: "同时下载数", keywords: "并发 数量 多任务 下载速度" },
  { entryKey: "download-settings", title: "同时下载封面", keywords: "专辑图片 附带资源" },
  { entryKey: "download-settings", title: "同时下载歌词", keywords: "LRC 附带资源" },
  { entryKey: "download-settings", title: "下载存储方式", keywords: "媒体库 应用私有目录 系统音乐 文件" },
  { entryKey: "download-settings", title: "删除记录时同时删除文件", keywords: "下载 删除行为 本地文件" },
  { entryKey: "theme", title: "明暗模式", keywords: "深色 浅色 夜间 黑色 白色 跟随系统 dark light" },
  { entryKey: "theme", title: "文字大小", keywords: "字号 字体大小 全局 缩放 大字" },
  { entryKey: "theme", title: "字体风格", keywords: "字体 字型 雅致新黑 静奢 内置字体 QtStudioSans 黑体 细体 宋体 衬线 自定义字体 ttf otf 排版" },
  { entryKey: "theme", title: "视觉基调", keywords: "主题 皮肤 配色 预置 颜色 暖纸 墨韵 香槟金 青瓷 石板" },
  { entryKey: "theme", title: "质感与细节", keywords: "容器 边框 无框 微框 强调色 墨韵 绛红 香槟金 封面 圆角 锐角" },
  { entryKey: "theme", title: "背景", keywords: "壁纸 图片 本地 网络 URL 移除背景 遮罩 浓度 透明度" },
  { entryKey: "theme", title: "自定义配色", keywords: "颜色 取色器 色码 主题 保存皮肤 恢复默认" },
  { entryKey: "tv-mode", title: "电视/遥控器展示设置", keywords: "TV 电视盒子 安卓电视 自动 触控 遥控 大屏 模式" },
  { entryKey: "dislikes", title: "不喜欢列表", keywords: "屏蔽 黑名单 歌曲 歌手 取消屏蔽 恢复推荐" },
  { entryKey: "home-back", title: "首页返回按键", keywords: "返回键 退出 两次退出 后台 最小化" },
  { entryKey: "desktop-lyric", title: "启用桌面歌词", keywords: "悬浮歌词 开关 桌面显示" },
  { entryKey: "desktop-lyric", title: "锁定歌词窗口", keywords: "解锁 拖动 移动 位置" },
  { entryKey: "desktop-lyric", title: "桌面歌词外观", keywords: "字号 字体 字体大小 窗口宽度 颜色 描边 阴影 对齐 背景 不透明度 透明" },
  { entryKey: "ai-providers", title: "AI 引擎", keywords: "人工智能 规则 本地模型精选 服务端精选 每日推荐" },
  { entryKey: "ai-providers", title: "模型配置", keywords: "供应商 接口地址 协议 模型 密钥 API KEY OpenAI 证书校验 测试连接" },
  { entryKey: "ai-providers", title: "本地字幕模型", keywords: "实时字幕 语音识别 ASR Zipformer 下载 更新 播客 广播" },
  { entryKey: "ai-providers", title: "本地曲风识别模型", keywords: "曲风 风格 流派 Discogs EffNet 400 类 15 大类 音频分类 下载 自动安装" },
  { entryKey: "permissions", title: "权限管理", keywords: "授权 麦克风 录音 通知 悬浮窗 存储 文件 读取音乐" },
  { entryKey: "permissions", title: "电池优化白名单", keywords: "后台播放 被杀 后台保活 省电 播放中断" },
  { entryKey: "permissions", title: "自启动管理", keywords: "开机自启 后台运行 系统限制" },
  { entryKey: "logs", title: "运行日志", keywords: "错误 报错 诊断 调试 复制 清除 日志" },
  { entryKey: "cache", title: "音乐播放缓存", keywords: "清理 删除 已播放音频 存储空间" },
  { entryKey: "cache", title: "播放地址接口缓存", keywords: "清理 删除 取链 链接 URL" },
  { entryKey: "cache", title: "音源缓存", keywords: "清理 删除 平台插件" },
  { entryKey: "cache", title: "榜单与歌单缓存", keywords: "清理 删除 列表" },
  { entryKey: "cache", title: "歌词缓存", keywords: "清理 删除 错词 刷新歌词" },
  { entryKey: "cache", title: "听歌统计", keywords: "清理 删除 时长 次数 最近播放 听歌报告" },
  { entryKey: "cache", title: "本地音乐数据", keywords: "清理 删除 收藏 歌单 搜索记录 扫描结果 歌词偏移" },
  { entryKey: "cache", title: "应用设置", keywords: "重置 恢复默认 清除 外观 播放 下载 扫描规则" },
  { entryKey: "cache", title: "登录状态", keywords: "退出账号 退出登录 清除账号 本机" },
];

function normalize(text: string): string {
  return text.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (character: string): string => String.fromCharCode(character.charCodeAt(0) - 65248)).toLowerCase().trim();
}

export function searchSettings(query: string, sources: QtSettingsSearchSource[]): QtSettingsSearchResult[] {
  const normalized = normalize(query);
  if (normalized.length == 0) return [];
  const terms = normalized.split(/\s+/);
  const matches: { result: QtSettingsSearchResult; score: number; order: number }[] = [];
  let order = 0;
  for (const source of sources) {
    const topics = TOPICS.filter((topic: SettingsTopic): boolean => topic.entryKey == source.key);
    const ownTopic = topics.find((topic: SettingsTopic): boolean => topic.title == source.title);
    const entries = [{ entryKey: source.key, title: source.title, keywords: (ownTopic?.keywords ?? "") + " " + source.value }]
      .concat(topics.filter((topic: SettingsTopic): boolean => topic.title != source.title));
    for (const entry of entries) {
      const title = normalize(entry.title);
      const parent = normalize(source.title);
      const keywords = normalize(entry.keywords);
      const text = title + " " + parent + " " + keywords;
      const position = order++;
      if (!terms.every((term: string): boolean => text.includes(term))) continue;
      const score = title == normalized ? 1000 : title.startsWith(normalized) ? 800 : title.includes(normalized) ? 600
        : terms.every((term: string): boolean => title.includes(term)) ? 500 : keywords.includes(normalized) ? 300 : 100;
      matches.push({
        result: { key: source.key + ":" + entry.title, entryKey: source.key, title: entry.title, path: entry.title == source.title ? "设置" : "设置 / " + source.title },
        score, order: position,
      });
    }
  }
  matches.sort((left, right): number => right.score - left.score || left.order - right.order);
  return matches.map((match): QtSettingsSearchResult => match.result);
}
