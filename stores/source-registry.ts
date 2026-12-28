import { reactive } from "vue";
import { musicApi, RegistryOfficialQuality, RegistryQuality, RegistrySort, RegistrySource } from "@/services/music-api";
import { pendingLegacyPlatforms, PLUGINS_CHANGED_EVENT } from "@/services/plugin-files";
import { useSourceStore } from "@/stores/source";
import { SOURCE_AUTH_CHANGED_EVENT, sourcePlayLoginActive, sourceVipTierOf } from "@/services/source-auth";
import {
  cachedQualityProfileOf,
  clearQualityProfiles,
  fetchSourceQualityProfile,
  PROFILE_MODE_OFFICIAL,
  setSourceDownloadQualityForNetwork,
  setSourcePlayQualityForNetwork,
  sourceDownloadQualityForNetwork,
  sourcePlayQualityForNetwork,
  storeQualityProfile,
} from "@/services/source-quality";
import { NETWORK_KIND_WIFI, NETWORK_KIND_CELLULAR } from "@/services/network-kind";
import type { QualityProfile } from "@/services/source-quality";
import { usePlayerStore } from "@/stores/player";
import { useDownloadsStore } from "@/stores/downloads";
import {
  orderedSourceIds,
  reconcileSourcePolicyCatalog,
  sourceEnabled,
  SOURCE_POLICY_CHANGED_EVENT,
} from "@/services/source-policy";
import { ensureDataEngine, sourceMetaRevision, sourceMetaCurrent } from "@/services/source-engine";
import type { RecommendationKind } from "@/stores/recommendation-source";

/**
 * 会员档高低序（v11 官方档位过滤用）：none < vip < svip。
 * 未知档位串按 0（none）处理，宁可多展示不隐藏。
 */
function vipTierRank(tier: string): number {
  if (tier == "vip") return 1;
  if (tier == "svip") return 2;
  return 0;
}

/**
 * 数据包可声明的「功能面」（v4 契约，包侧 registry.ts 的 SourceFeatures）：
 * 该源有没有排行榜 / 歌单载体 / 歌手页 / 专辑 / 新歌流。
 * 页面用它做展示门控：源不支持的功能不显示对应入口/标签/磁贴。
 */
export type SourceFeature = "charts" | "playlists" | "artist" | "album" | "latest";

/**
 * 音源/音质注册表（数据包声明，宿主不内置清单）。
 *
 * 数据包经 `__qtEntries.sourceRegistry()` 声明音源（id/名称/短名/色值，
 * 顺序即 UI 展示顺序）与音质档位；后续新增/下线音源、调整音质只需发新
 * 数据包。未装数据包 / 旧版包（无该入口）时 ready=false 且各页面引导去
 * 设置→音源包管理；已取到的清单在后续空响应（引擎重载空窗等瞬态）时保留，
 * 本地音乐不受影响。
 *
 * 刷新时机：
 * - 各页面 onShow/onMounted 调 ensure()（幂等，成功过就不再请求）；
 * - 音源包安装/更新/卸载后 PLUGINS_CHANGED_EVENT 自动重取
 *   （事件在引擎重载完成、播放地址缓存清空之后广播，见 plugin-files.uts）。
 */
class SourceRegistryStore {
  /** Full package catalog, also used for disabled-platform labels and account management. */
  catalog: RegistrySource[] = [];
  generation = 0;
  /** Profile maps are not reactive; UI observes this after an asynchronous refresh. */
  qualityGeneration = 0;
  policySupported = false;
  /** 数据包声明的音源清单（顺序即切换器/榜单/设置页的展示顺序） */
  sources: RegistrySource[] = [];
  /** 数据包声明的音质档位（播放器/设置页/下载的选项来源） */
  qualities: RegistryQuality[] = [];
  /** 已成功取到注册表（区分「还没取到」与「未装包为空」） */
  ready = false;
  /** 进行中的加载（并发 ensure 共享同一次请求） */
  private loading: Promise<void> | null = null;
  private accountMetaRevision = "";

  /** 幂等拉取：成功过就直接返回，未成功则发起/搭车同一次加载 */
  ensure(): Promise<void> {
    if (this.ready && sourceMetaCurrent(this.accountMetaRevision)) return Promise.resolve();
    if (this.loading != null) return this.loading;
    this.loading = this.load();
    return this.loading;
  }

  /** 强制重取（音源包变更后由事件触发；失败静默——注册表不是页面主数据） */
  async refresh(): Promise<void> {
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      if (!(await ensureDataEngine())) { this.ready = false; this.accountMetaRevision = ""; return; }
      const metaRevision = sourceMetaRevision();
      const registry = await musicApi.sourceRegistry();
      if (!sourceMetaCurrent(metaRevision)) { this.ready = false; this.accountMetaRevision = ""; return; }
      if (registry == null) {
        // 未装数据包 / 旧版包无注册表入口 / 引擎未就绪（换包重载的空窗也走这里）：
        // 只置未就绪等下次 ensure 重试，不清空已取到的清单——瞬时空响应把
        // 音源/音质选项清成空白（且无自动重试）比短暂显示旧清单伤害大得多。
        this.ready = false;
        return;
      }
      this.catalog = registry.sources;
      this.accountMetaRevision = metaRevision;
      this.policySupported = registry.sourcePolicyVersion == 1;
      if (this.policySupported) {
        reconcileSourcePolicyCatalog(registry.sources.map((source: RegistrySource): string => source.id));
      }
      this.applyPolicy();
      this.qualities = registry.qualities;
      this.ready = true;
      this.validateCurrentSource();
      // v12：注册表就绪后重拉各源生效清单（包侧判定 → 缓存 → 存量档位迁移）。
      // fire-and-forget：注册表加载不等它，没拉到时消费方回落宿主 v10/v11 判定。
      refreshQualityProfiles();
    } finally {
      this.loading = null;
    }
  }

  applyPolicy(): void {
    const ids = orderedSourceIds(this.catalog.map((s: RegistrySource): string => s.id));
    const sources: RegistrySource[] = [];
    for (let i = 0; i < ids.length; i++) {
      const source = this.catalog.find((s: RegistrySource): boolean => s.id == ids[i]);
      if (source != null) sources.push(source);
    }
    this.sources = sources;
    this.generation++;
    if (this.ready) this.validateCurrentSource();
  }

  /** UI 直接遍历用的源 id 列表（顺序 = 数据包声明顺序） */
  sourceIds(): string[] {
    return this.sources.map((s) => s.id);
  }

  /**
   * 声明支持某项功能的源 id 列表（顺序 = 数据包声明顺序）。
   *
   * 例：榜单页用它取「有排行榜的源」渲染来源标签，没有榜单的源不再出现。
   */
  sourceIdsWith(feature: SourceFeature): string[] {
    const out: string[] = [];
    for (let i = 0; i < this.sources.length; i++) {
      const source = this.sources[i];
      if (source != null && this.supports(source.id, feature)) out.push(source.id);
    }
    return out;
  }

  /**
   * 某源是否支持某项功能（展示门控的唯一入口）。
   *
   * 语义按「保守方向是不隐藏」：
   * - 未声明（v3 及更早的旧包、`local`/未知 id、注册表还没拉到）→ **true**，
   *   与旧包行为一致——错误地隐藏入口比多显示一个空区块伤害大；
   * - 声明为 false → false（页面据此不显示该源的这个功能入口/标签）。
   */
  supports(id: string, feature: SourceFeature): boolean {
    if (!sourceEnabled(id)) return false;
    for (let i = 0; i < this.sources.length; i++) {
      const s = this.sources[i];
      if (s.id != id) continue;
      if (feature == "charts") return s.charts != false;
      if (feature == "playlists") return s.playlists != false;
      if (feature == "artist") return s.artist != false;
      if (feature == "album") return s.album != false;
      if (feature == "latest") return s.latest != false;
      return true;
    }
    return true;
  }

  /** Account capabilities are fail-closed and belong to the current meta engine, not retained labels.
   * 2026-11-14 用户裁定对齐桌面四源口径：不再单独禁用 KG FM，能力仍只认注册表显式声明。 */
  supportsAccountRecommendation(id: string, kind: RecommendationKind): boolean {
    if ((kind != "daily" && kind != "fm") || !sourceEnabled(id)) return false;
    if (!this.ready || !sourceMetaCurrent(this.accountMetaRevision)) return false;
    for (let i = 0; i < this.catalog.length; i++) {
      const source = this.catalog[i];
      if (source.id != id) continue;
      const caps = source.accountRecommendations;
      return caps != null && (kind == "daily" ? caps.daily === true : caps.fm === true);
    }
    return false;
  }

  /**
   * 是否**存在**支持某项功能的源（聚合级门控）。
   *
   * 全部源都不支持（或明确声明 false）→ false，页面级入口整体隐藏
   * （如首页「排行榜」磁贴、侧栏「歌单广场」）。注册表还没拉到（空清单）
   * 按 true 处理——门控只在拿到明确声明后才收口。
   */
  anySupports(feature: SourceFeature): boolean {
    for (let i = 0; i < this.sources.length; i++) {
      if (this.supports(this.sources[i].id, feature)) return true;
    }
    return this.sources.length == 0 && !this.ready;
  }

  has(id: string): boolean {
    for (let i = 0; i < this.sources.length; i++) {
      if (this.sources[i].id == id) return true;
    }
    return false;
  }

  /** 音源展示名（本地音乐固定「本地」；未知 id 兜底「未知」) */
  label(id: string): string {
    if (id == "local") return "本地";
    for (let i = 0; i < this.catalog.length; i++) {
      const source = this.catalog[i];
      if (source != null && source.id == id) return source.name;
    }
    return "未知";
  }

  /** 紧凑徽标文案（歌曲行/歌单卡角标） */
  short(id: string): string {
    if (id == "local") return "本地";
    for (let i = 0; i < this.catalog.length; i++) {
      const source = this.catalog[i];
      if (source != null && source.id == id) return source.short;
    }
    return "未知";
  }

  /** 平台徽标底色（#rrggbb；本地与未知源用中性灰） */
  color(id: string): string {
    if (id == "local") return "#8b93a7";
    for (let i = 0; i < this.catalog.length; i++) {
      const source = this.catalog[i];
      if (source != null && source.id == id) return source.color;
    }
    return "#8b92a1";
  }

  /** 音质展示名（旧存量值兜底：320 显示高品 320k，其余显示原始 id） */
  qualityLabel(id: string): string {
    for (let i = 0; i < this.qualities.length; i++) {
      if (this.qualities[i].id == id) return this.qualities[i].name;
    }
    if (id == "320") return "高品 320k";
    return id;
  }

  /**
   * 某源可用的音质档位（v5 契约：包侧 qualities 子集过滤全局档位）。
   *
   * 语义按「保守方向是不隐藏」：未声明（v4 及更早的旧包、`local`/未知 id）→
   * 全部档位，与旧包行为一致；声明了子集 → 只保留子集里的档位（如 B 站无真
   * 无损，flac 不再出现在音质选项里）。声明的 id 与全局档位对不上时退回全部，
   * 宁可多展示也不把选项清空。
   *
   * v11 官方档位切换：该源播放面登录态生效（有账号 + 播放面开关开）且注册表
   * 声明了 auth.officialQualities 时，**整体换成官方档位清单**——id=官方
   * level 同名直通、展示名随包下发（标准/极高/无损/高解析度无损/高清臻音/
   * 超清母带），并按登录账号的会员档过滤展示（见下）。官方清单为空再回普通
   * 子集。登录态是
   * uni storage 同步读（services/source-auth），账号/开关变化经
   * SOURCE_AUTH_CHANGED_EVENT 广播，页面据此重算。
   */
  sourceQualities(id: string): RegistryQuality[] {
    // v12：包侧判定的生效清单优先（refreshQualityProfiles 拉取后缓存）。
    // mode=official：展示面直接用包下发的官方档（已按会员档过滤、旧档名已
    // 归一）；mode=platform：包判定「官方清单未生效」——**跳过**下面的宿主
    // v11 判定回落普通子集（包才持有注入后的真实凭据状态，与 music-api
    // .supportedQualitiesOf 同口径）。profile==null（没拉到/旧包）走原判定。
    const profile = cachedQualityProfileOf(id);
    if (profile != null && profile.mode == PROFILE_MODE_OFFICIAL && profile.qualities.length > 0) {
      const out: RegistryQuality[] = [];
      for (let j = 0; j < profile.qualities.length; j++) {
        const q = profile.qualities[j];
        out.push({ id: q.id, name: q.name });
      }
      return out;
    }
    if (id != "local" && profile == null && sourcePlayLoginActive(id)) {
      const official = this.officialQualities(id);
      if (official.length > 0) {
        // v11：官方展示名随包下发 + 按账号会员档过滤（VIP 到 VIP 级、SVIP 到
        // SVIP 级；账号档未知 = 不过滤，多展示不隐藏）
        const tier = sourceVipTierOf(id);
        const minRank = tier == null ? -1 : vipTierRank(tier);
        const out: RegistryQuality[] = [];
        for (let j = 0; j < official.length; j++) {
          const oq = official[j];
          if (minRank >= 0 && vipTierRank(oq.min) > minRank) continue;
          out.push({ id: oq.id, name: oq.name });
        }
        return out;
      }
    }
    let declared: string[] | null = null;
    for (let i = 0; i < this.catalog.length; i++) {
      const s = this.catalog[i];
      if (s.id == id) {
        declared = s.qualities != null ? s.qualities : null;
        break;
      }
    }
    if (declared == null) return this.qualities;
    const out: RegistryQuality[] = [];
    for (let i = 0; i < this.qualities.length; i++) {
      if (declared.indexOf(this.qualities[i].id) >= 0) out.push(this.qualities[i]);
    }
    return out.length > 0 ? out : this.qualities;
  }

  /**
   * 某源的歌单广场排序选项（v5 契约）。未声明 / 空数组（qq/kw/bili）→ []，
   * 页面据此不渲染排序选择器；有多个选项时展示（wyy 最热/最新、kg 最热/最新/推荐）。
   */
  playlistSorts(id: string): RegistrySort[] {
    for (let i = 0; i < this.catalog.length; i++) {
      const s = this.catalog[i];
      if (s.id == id) return s.playlistSorts != null ? s.playlistSorts : [];
    }
    return [];
  }

  /**
   * 某源官方前置线路支持的音质档位（v11 契约，低到高，{id,name,min}）。
   * 未声明 → []。登录态生效时由 sourceQualities() 整体切到这份清单（音质
   * 选项/降档阶梯的切换口径都从它派生）。
   */
  officialQualities(id: string): RegistryOfficialQuality[] {
    for (let i = 0; i < this.catalog.length; i++) {
      const s = this.catalog[i];
      if (s.id == id) {
        const auth = s.auth;
        if (auth == null) return [];
        const declared = auth.officialQualities;
        return declared != null ? declared : [];
      }
    }
    return [];
  }

  /**
   * 注册表加载后纠正当前音源：换包后原音源可能已下线（存量 storage 里也
   * 可能存着脏值），回退到数据包声明的第一个音源，避免页面拿死 id 请求。
   */
  private validateCurrentSource(): void {
    const store = useSourceStore();
    if (store.current == "local" || pendingLegacyPlatforms().includes(store.current)) return;
    if (!this.has(store.current)) store.setSource(this.sources.length > 0 ? this.sources[0].id : "local");
  }
}

const sourceRegistryStore = reactive(new SourceRegistryStore()) as SourceRegistryStore;
uni.$on(SOURCE_POLICY_CHANGED_EVENT, () => {
  sourceRegistryStore.applyPolicy();
  void refreshQualityProfiles();
});

// 音源包安装/更新/卸载后重取注册表 + 清 v12 生效清单缓存（bumpPacksChanged
// 在引擎重载后才广播，这里拿到的一定是新版包的清单；重取失败维持原清单，下次
// ensure 再试。新包的生效判定与旧包缓存无从对比，先清掉回落宿主判定，下面的
// 重取完成后由 load() 里的 refreshQualityProfiles 首拉重建）
uni.$on(PLUGINS_CHANGED_EVENT, () => {
  sourceRegistryStore.ready = false;
  profileRefreshGeneration++;
  clearQualityProfiles();
  sourceRegistryStore.qualityGeneration++;
  sourceRegistryStore.ensure();
});

// ─── v12 生效档位清单：缓存刷新与存量迁移 ───

/**
 * 重拉所有源的生效档位清单（v12 getSourceQualities，包侧判定）并迁移存量
 * 档位。触发点：注册表加载成功后（启动/换包重取完成，见 load()）；播放面
 * 登录态变化（SOURCE_AUTH_CHANGED_EVENT，250ms 去抖见文件尾）。单源失败不
 * 拖垮其它源：storeQualityProfile(id, null) 记「试过但没拉到」，消费方回落
 * 宿主 v10/v11 判定，不弹提示（旧包缺入口是合法状态，等用户更新包）。
 */
let profileRefreshGeneration = 0;
async function refreshQualityProfiles(): Promise<void> {
  const refresh = ++profileRefreshGeneration;
  const registryGeneration = sourceRegistryStore.generation;
  const configEpoch = musicApi.playConfigEpoch();
  const current = (): boolean => refresh == profileRefreshGeneration
    && registryGeneration == sourceRegistryStore.generation && configEpoch == musicApi.playConfigEpoch();
  if (sourceRegistryStore.sources.length == 0) return;
  const tasks: Promise<void>[] = [];
  for (let i = 0; i < sourceRegistryStore.sources.length; i++) {
    const src = sourceRegistryStore.sources[i];
    if (src == null) continue;
    const id = src.id;
    tasks.push(
      fetchSourceQualityProfile(id, sourceVipTierOf(id))
        .then((profile: QualityProfile) => {
          if (current()) storeQualityProfile(id, profile);
        })
        .catch((_e) => {
          // 旧包缺入口 / 引擎空窗：记失败回落宿主判定，不打扰用户
          if (current()) storeQualityProfile(id, null);
        }),
    );
  }
  await Promise.all(tasks);
  if (!current()) return;
  sourceRegistryStore.qualityGeneration++;
  migrateStaleQualities();
}

/**
 * 生效清单翻面后的存量档位迁移（对齐 PC 2026-10-25 需求「切开关后没有之前
 * 那个音质，直接默认最高」）：某平台存的播放/下载档位不在当前生效清单里 →
 * 自动改存清单最高档。生效清单官方面来自包侧 profile（已按会员档过滤），
 * 没拉到时回落注册表声明的 qualities 子集（v10/v11 口径），迁移仍生效。
 * 写入走 setSource*Quality：同值短路，正常翻面只有真正过期的档位落库。
 */
function migrateStaleQualities(): void {
  // 全局默认从持有方现取（player/downloads 的 reactive 实例在函数调用时
  // 一定已初始化：refreshQualityProfiles 只会在注册表加载/事件回调里跑）
  const player = usePlayerStore();
  const downloads = useDownloadsStore();
  // 2026-11-14 网络面别拆分后两个网络各有一张表：WIFI 与移动网络的存量档位
  // 都不能落在清单外，迁移对两个面别对称执行
  const networks: string[] = [NETWORK_KIND_WIFI, NETWORK_KIND_CELLULAR];
  for (let i = 0; i < sourceRegistryStore.sources.length; i++) {
    const src = sourceRegistryStore.sources[i];
    if (src == null) continue;
    let ids: string[] = [];
    const profile = cachedQualityProfileOf(src.id);
    if (profile != null && profile.mode == PROFILE_MODE_OFFICIAL && profile.qualities.length > 0) {
      for (let j = 0; j < profile.qualities.length; j++) ids.push(profile.qualities[j].id);
    } else if (src.qualities != null) {
      ids = src.qualities;
    }
    if (ids.length == 0) continue;
    // 最高档不能拿数组末位当：包侧 qualities 顺序高→低、低→高都存在，
    // 按 musicApi 的全局档位基准序取排名最大的（2026-11-03 审阅 R2）。
    const highest = musicApi.highestQualityOf(ids);
    for (let n = 0; n < networks.length; n++) {
      const network = networks[n];
      const dlEff = sourceDownloadQualityForNetwork(src.id, downloads.downloadQuality, network);
      // 播放缺省跟随下载音质（两处口径必须一致，否则校验会把播放档位误改成最高档）
      const playEff = sourcePlayQualityForNetwork(src.id, dlEff, network);
      if (ids.indexOf(playEff) < 0) setSourcePlayQualityForNetwork(src.id, highest, network);
      if (ids.indexOf(dlEff) < 0) setSourceDownloadQualityForNetwork(src.id, highest, network);
    }
  }
}

// 播放面登录态变化（账号写入/开关切换/退出）必然翻面：250ms 去抖等 setAuth
// 对数据包的凭据注入落地后再重查，避免包侧读到旧登录态；连发事件只重拉一次。
let profileRefreshTimer: number | null = null;
uni.$on(SOURCE_AUTH_CHANGED_EVENT, () => {
  // Invalidate old replies immediately, including the debounce window.
  profileRefreshGeneration++;
  if (profileRefreshTimer != null) clearTimeout(profileRefreshTimer);
  profileRefreshTimer = setTimeout(() => {
    profileRefreshTimer = null;
    refreshQualityProfiles();
  }, 250) as number;
});

export function useSourceRegistryStore(): SourceRegistryStore {
  return sourceRegistryStore;
}
