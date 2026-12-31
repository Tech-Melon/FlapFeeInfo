(() => {
  // fee-core.js 在 manifest 中先于本文件加载（同一 ISOLATED world）。
  const Core = globalThis.__flapFeeCore;
  if (!Core) return;
  const {
    compactBasketSymbol,
    compactStemSymbol,
    symbolKey,
    sameSymbol,
    legacyStrippedKey,
    preferCasedSymbol,
    basketSymbolMatchesDom,
    normalizeCardMarkHandle,
    isGeniusFunSuffix,
    isFourPoolSuffix,
    isFlapCas20Addr,
    feeEntryIsPureVault,
    geniusCreatorRecvKind,
    geniusDevGetsTax,
    normalizeBasketAssets,
    dedupeBasketAssets,
    basketDisplaySymbols,
    basketSymbolsReady,
    basketLikelyTruncated,
    isSingleAssetStockVault,
    mergeBasketWithTaxDomSymbols
  } = Core;
  // 0.9.13：只用主域名。workers.dev 已关（WAF 管不到那里，无授权的老插件在上面白耗 Worker 请求）；
  // 留着它当备用反而会在主域名偶发失败时切过去，拿到 404 后整页卡在死地址上。
  const API_BASES = ["https://taxinfo.tech-melon.top"];
  let DEFAULT_API_BASE = API_BASES[0];
  /** /modes 已回过包的 Genius CA（geniusHostNeedsRecv 防循环用）。 */
  const geniusRecvAnswered = new Set();
  const TOKEN_RE = /0x[a-fA-F0-9]{40}/;
  // Flap tax 8888/7777 + Four.meme tax ffff（fee-core 单一来源）
  const TARGET_TOKEN_RE = Core.TARGET_TOKEN_RE;
  // Ellipsis may be "..." or Unicode "…" (logged-in Debot header).
  const SHORT_TOKEN_RE = /0x[a-fA-F0-9]{2,6}(?:\.{2,}|\u2026|\u22ef)[a-fA-F0-9]{2,6}/i;
  const TARGET_SHORT_TOKEN_RE = /0x[a-fA-F0-9]{2,6}(?:\.{2,}|\u2026|\u22ef)(8888|7777|ffff|6666|4444)/i;
  const GMGN_TRENCH_ROOT_SELECTOR =
    "div.flex.flex-col.flex-1.overflow-hidden, div.flex.flex-col.flex-1.border-line-100";
  // Stable GMGN surfaces from the live DOM. Prefer these over page-wide wrappers;
  // class-only fallbacks remain below for builds that omit Sentry metadata.
  // 0.9.11：GMGN 2026-11-24 新构建去掉了全部 data-sentry-* 属性，列 / 卡片改用 data-testid
  // （trenchesNewCreations / trenchesCompleting / trenchesCompleted、trench-token-card）。两套都认。
  const GMGN_FIXED_TRENCH_ROOT_SELECTOR =
    '[data-sentry-source-file="PumpSubX.tsx"], [data-sentry-source-file="PumpSubAX.tsx"], ' +
    '[data-testid="trenchesNewCreations"], [data-testid="trenchesCompleting"], [data-testid="trenchesCompleted"]';
  const GMGN_TOKEN_ITEM_SELECTOR =
    '[data-sentry-source-file="TokenItem.tsx"], [data-testid="trench-token-card"]';
  const GMGN_FIXED_SEARCH_ROOT_SELECTOR =
    '[data-sentry-source-file="SearchModalDetail.tsx"]';
  // GMGN TokenItem 现用 .trenches-tax 包 Tax 芯片；徽章必须 afterend 该节点，
  // 不能挂进 16px 内芯，也不能 name-after 掉到标题下一行（K 线返回必现）。
  const GMGN_TRENCH_TAX_SELECTOR = ".trenches-tax";
  // 逐版本补丁备注已迁到仓库根目录 CHANGELOG.md（此处只保留仍约束下方代码的注释）。
  // 0.7.1b: 降负载 — 热路径/回列表/滚动/扫卡间隔放宽（见下方常量）
  const SCAN_INTERVAL_MS = 650;
  // 0.4.29: even force full-scans must coalesce (guardian/watch/progressive stacked = jank).
  const FORCE_FULL_SCAN_MIN_GAP_MS = 480;
  const REQUEST_TIMEOUT_MS = 28000;
  // Background tabs freeze timers; if a batch never finishes, unblock after this wall time.
  const BATCH_STUCK_MS = 30000;
  // On tab resume, force-kill in-flight fetch if older than this (avoid Abort cascade on short blurs).
  const RESUME_FORCE_MIN_AGE_MS = 8000;
  // After long background ONLY: brief force remount window (short blur must NOT remount).
  // Hidden longer than this → soft/hard pipeline revive (not every queue backlog).
  const RESUME_LONG_HIDDEN_MS = 25000;
  /** Long-hidden hard-reset debounce — avoid Chrome Errors spam on repeated tab switches. */
  const HARD_RESET_RESUME_GAP_MS = 45000;
  // While tab is visible, periodic self-heal ONLY when unhealthy (never full remount).
  const PIPELINE_WATCHDOG_MS = 45000;
  // Cap *real work* per scan (stable badges do not count). Debot 3 cols ≈ 40+ cards.
  const MAX_CANDIDATES_PER_SCAN = 120;
  const MAX_CARDS_PER_SCAN = 56;
  const MAX_BATCH_TOKENS = 48;
  // 稳态批：满 BATCH_MIN_TOKENS 或 BATCH_FLUSH_MS；禁止 0ms 全局狂刷。
  const BATCH_FLUSH_MS = 350;
  const BATCH_MIN_TOKENS = 3;
  // 热路径（视口/新创建未画）：0.7.56 单 token 也只等 120ms（后端空闲，缩窗提时效）。
  const HOT_BATCH_FLUSH_MS = 120;
  /** 缺参：等这一窗让同帧 host-fee 落地，再打 /modes（防首帧抖动） */
  const HOST_FEE_INCOMPLETE_DELAY_MS = 80;
  /** token → timeout：缺参 80ms 后立刻 /modes */
  const incompleteModesTimers = new Map();
  const hostListBootAt = Date.now();
  const HOT_BATCH_MIN_TOKENS = 2;
  /** Genius 组批窗：host-fee 一张张来时等这一窗再 POST，避免 1 条 wait_chain 串行。 */
  const GENIUS_BATCH_FLUSH_MS = 150;
  const GENIUS_BATCH_MIN_TOKENS = 2;
  // 0.7.57 热通道：主批在途时热 token 并行发送的单次上限（对齐 Worker 直填能力）。
  const HOT_LANE_MAX_TOKENS = 12;
  const RETRY_BASE_MS = 900;
  const RETRY_MAX_MS = 12000;
  const MISSING_RETRY_BASE_MS = 15000;
  const MISSING_RETRY_MAX_MS = 5 * 60 * 1000;
  /**
   * GMGN /modes soft-miss 早期重试（前 N 次，之后指数退避）。
   * 热路径（顶区未画）用 HOT_* 表；稳态用下列表。
   */
  const GMGN_PENDING_RETRY_EARLY_MS = [600, 1400, 2800];
  const GMGN_MISSING_RETRY_EARLY_MS = [1000, 2200, 4000];
  const HOT_PENDING_RETRY_EARLY_MS = [400, 900, 1800];
  const HOT_MISSING_RETRY_EARLY_MS = [700, 1500, 2800];
  /** 空 unknown：初回后再打 3 次（400/1200/2800ms），仍空才进入负缓存。 */
  const UNKNOWN_RETRY_DELAYS_MS = [400, 1200, 2800];
  const UNKNOWN_RETRY_MAX = 3;
  const UNKNOWN_COOLDOWN_BASE_MS = 60 * 1000;
  const UNKNOWN_COOLDOWN_MAX_MS = 10 * 60 * 1000;
  /** 同时挂起的 miss 重入队定时器上限（防几十个 CA 各挂一个 timer） */
  const GMGN_MISSING_REQUEUE_MAX = 24;
  /** 热档最长：连续无热工作超过此时间退回稳态扫/防抖 */
  const HOT_PATH_HOLD_MS = 2500;
  // 0.9.22：链上结果硬过期 7 天（原 30 天，与 Worker KV / 后端 SQLite 一致）。
  const PERSISTENT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  /**
   * 0.9.22 软过期：本地缓存距上次 /modes 确认（checked_at）超过 24h，照常先画，但后台再问一次 /modes。
   * Worker 那边自己的副本也超过 24h 才回源（stale-while-revalidate），回包带 revalidating 时
   * 20s 后补问一次拿新值。每个币每个标签页 24h 最多一次，另有每分钟上限。
   */
  const MODES_SOFT_TTL_MS = 24 * 60 * 60 * 1000;
  const SOFT_REVALIDATE_PER_MIN = 24;
  const REVALIDATE_FOLLOWUP_MS = 20 * 1000;
  /**
   * 宿主数据和链上缓存对不上 → 带 refresh 让 Worker 重查一次（Worker 自己的副本超过 1h 才回源）。
   * 闸门见 fee-core refreshGate（ack / 每币 6h / 每币 7 天 3 次），另加每标签页令牌桶。
   */
  const HOST_REFRESH_BUCKET_CAP = 3;
  const HOST_REFRESH_BUCKET_REFILL_MS = 2 * 60 * 1000;
  /** 回包 fetched_at 距今在这个范围内，才算「刚查过链」（Worker refresh 阈值 1h + 余量）。 */
  const HOST_REFRESH_FRESH_MS = 65 * 60 * 1000;
  /** 推送 / fiber 来的宿主分配要同一签名隔 ≥3s 再见一次才算数（半包抖动不触发）。 */
  const HOST_REFRESH_STABLE_MS = 3000;
  const HOST_REFRESH_STABLE_MAX_MS = 10 * 60 * 1000;
  const HOST_REFRESH_STORE_KEY = "flapFeeInfo.revalidate.v1";
  const HOST_REFRESH_STORE_MAX = 1500;
  // Debot mount result cache (avoids getComputedStyle thrash every scan).
  const DEBOT_MOUNT_CACHE_MS = 4000;
  // GMGN list Tax chip mount cache (findTaxTag is expensive under virtual-list thrash).
  const GMGN_TAX_MOUNT_CACHE_MS = 2500;
  // 0.8.29: pool/Tax quotes DOM 短缓存。有符号跟扫间隔；空结果更短以免挡住后到的芯片。
  const POOL_QUOTE_DOM_CACHE_MS = 900;
  const POOL_QUOTE_DOM_EMPTY_CACHE_MS = 800;
  // GMGN: while user scrolls columns, suppress mutation-driven full scans (resume after settle).
  const GMGN_SCROLL_COOLDOWN_MS = 400;
  const GMGN_SCROLL_RESUME_SCAN_MS = 480;
  // Viewport quick-fill is a fallback, not a second scanner. Keep it out of the
  // scroll hot path and never run it more than once per settled scan window.
  const GMGN_VIEWPORT_QUICK_MIN_GAP_MS = 900;
  // Debot/Gungnir virtual lists recycle many rows per wheel tick. Let the host finish
  // scrolling, then cache-first paint the moved column (GMGN settle parity).
  const DEBOT_SCROLL_COOLDOWN_MS = 380;
  const DEBOT_SCROLL_RESUME_SCAN_MS = 440;
  const DEBOT_SCROLL_CARDS_BUDGET = 8;
  const DEBOT_STEADY_CARDS_BUDGET = 24;
  const DEBOT_NEW_CARD_LIMIT = 8;
  const DEBOT_TRENCH_ROW_MIN_W = 220;
  const DEBOT_TRENCH_ROW_MIN_H = 80;
  const DEBOT_TRENCH_ROW_MAX_H = 220;
  // GMGN 稳态 mutation / 扫间隔（流畅）；热路径见 HOT_*。
  const MUTATION_SCAN_DEBOUNCE_GMGN_MS = 450;
  const HOT_MUTATION_SCAN_DEBOUNCE_GMGN_MS = 400;
  // GMGN list non-force scan min gap (home/meme only). Token pages keep SCAN_INTERVAL_MS.
  const GMGN_LIST_SCAN_MIN_GAP_MS = 640;
  const HOT_GMGN_LIST_SCAN_MIN_GAP_MS = 560;
  // GMGN cold first scan delay (host hydration first).
  const GMGN_FIRST_SCAN_DELAY_MS = 800;
  const DEBOT_FIRST_SCAN_DELAY_MS = 700;
  // GMGN per-scan card budget while scroll-cooling (smaller slices).
  const GMGN_SCROLL_CARDS_BUDGET = 12;
  // After /modes hits on GMGN list: cache-first viewport paint (cards, ms) — no network.
  const GMGN_POST_API_PAINT_CARDS = 10;
  const GMGN_POST_API_PAINT_MS = 10;
  const HOT_GMGN_POST_API_PAINT_CARDS = 14;
  const HOT_GMGN_POST_API_PAINT_MS = 14;
  // 行 href 身份短缓存（虚拟列表复用后 TTL 内仍可能错，保持 ≤600ms）.
  const HREF_TOKEN_CACHE_MS = 500;
  // 全页 scrub（节流版）：兜底；每扫另有 cheap scrubBadgesToHostHref（不节流）。
  const SCRUB_IDENTITY_MIN_GAP_MS = 1800;
  const SCRUB_IDENTITY_MAX_ICONS = 40;
  // 每扫轻量校验上限（仅 closest+比 fee，极便宜）
  const SCRUB_HREF_MAX_ICONS = 48;
  const SCRUB_HREF_MIN_GAP_MS = 1400;
  // One card is gated from several paint paths in the same scan. The short
  // cache avoids repeating ancestor walks and forced geometry reads.
  const BADGE_FORBIDDEN_CACHE_MS = 500;
  // chrome.storage rewrite throttle + max entries (LRU by fetchedAt).
  const PERSIST_MIN_INTERVAL_MS = 10000;
  const PERSISTENT_CACHE_MAX_ENTRIES = 800;
  // Mutation → scan debounce (ms). Snappy enough for list refresh, still coalesces thrash.
  const MUTATION_SCAN_DEBOUNCE_MS = 400;
  // Token/K-line while badge still loading: longer coalesce against chart Mutation flood.
  const MUTATION_SCAN_DEBOUNCE_TOKEN_LOADING_MS = 900;
  // After header badge settled: light scan for dialogs / side boards only (ms).
  // 0.4.21: 700ms — new 战壕 rows must appear faster without chart full-scans.
  const MUTATION_SCAN_DEBOUNCE_TOKEN_LIGHT_MS = 700;
  // Overlay open: light scan debounce（降负载，搜索弹层不必 90ms 级）
  const MUTATION_SCAN_DEBOUNCE_OVERLAY_MS = 160;
  // Light scan candidate caps (side board + dialog only).
  const LIGHT_MAX_CANDIDATES = 96;
  const LIGHT_MAX_OFFSCREEN = 24;
  // Overlay-fast window: dialog-only candidates + dense kicks (0.4.38).
  const OVERLAY_FAST_MS = 4500;
  const OVERLAY_MAX_CANDIDATES = 36;
  const OVERLAY_MAX_CARDS = 28;
  // Home page mutation while overlay open.
  const MUTATION_SCAN_DEBOUNCE_HOME_OVERLAY_MS = 160;
  // SPA: swallow mutation flood while host rebuilds (chart/list); progressive scans fill holes.
  // 0.4.29: slightly longer quiet so chart paints first (was competing with force-scan storm).
  const SPA_NAV_QUIET_MS = 800;
  // Cache header "总税率" node — avoid document-wide span/div walks every root refresh.
  const TAX_LABEL_CACHE_MS = 20000;
  // Coalesce multi pushState/replaceState during one navigation.
  const SPA_NAV_COALESCE_MS = 40;
  // Progressive hole-fill offsets from quiet end (ms).
  // List/meme boards (cold / generic): 3 passes — 0.4.30 cut 4th to save main thread.
  const SPA_NAV_SCAN_OFFSETS_LIST_MS = [0, 400, 1100];
  // token→list return (Debot): a few dense kicks — not a 10-pass storm.
  const SPA_NAV_SCAN_OFFSETS_LIST_RETURN_MS = [0, 160, 480];
  // GMGN list-return progressive：间隔拉大，减回战壕 force 扫风暴
  const SPA_NAV_SCAN_OFFSETS_LIST_RETURN_GMGN_MS = [0, 150, 400];
  // Token / K-line：顶栏先齐、侧栏约 0.9s 才挂卡，必须有 600/1200 补扫。
  const SPA_NAV_SCAN_OFFSETS_TOKEN_MS = [0, 80, 200, 600, 1200];
  const SPA_NAV_SCAN_OFFSETS_DEBOT_TOKEN_MS = [0, 80, 200, 600, 1200];
  // Quiet shorter when returning to list — user expects badges ASAP (immediacy).
  const SPA_NAV_QUIET_LIST_RETURN_MS = 0;
  // After token→list: viewport-first soft window (ms).
  // Debot denser; GMGN short (only first-screen fill, then mutation+scroll resume).
  const SPA_LIST_RETURN_SOFT_MS = 1100;
  const SPA_LIST_RETURN_SOFT_GMGN_MS = 700;
  // First wave: only paint cards with fee already in modeCache (no network, no deep extract).
  const SPA_LIST_RETURN_CACHE_ONLY_MS = 220;
  // Cards per slice during list-return (Debot 3-col progressive).
  const SPA_LIST_RETURN_CARDS = 24;
  // GMGN: only top visible rows (~3 cols × ~3–4 = ~10–12) — never whole virtual list.
  const SPA_LIST_RETURN_CARDS_GMGN = 12;
  // Candidates cap — Debot must cover 3 columns × ~8–10 tax rows.
  const SPA_LIST_RETURN_CANDIDATES = 48;
  // GMGN candidates: viewport-only first screen (3×4 + spare).
  const SPA_LIST_RETURN_CANDIDATES_GMGN = 18;
  // Soft cancel: need badges across columns, not just left-col total (0.4.36).
  const SPA_LIST_RETURN_ENOUGH_BADGES = 12;
  // GMGN early-stop: need first-screen density (js-mcp: stop@8 left rows empty for 2s).
  const SPA_LIST_RETURN_ENOUGH_BADGES_GMGN = 14;
  // Extra fill ticks after return if first wave incomplete (ms from settle).
  const SPA_LIST_RETURN_FILL_GMGN_MS = [600, 1200, 2000];
  const SPA_LIST_RETURN_FILL_DEBOT_MS = [400, 900, 1600];
  // Per-column min visible badges before early-stop (Debot 已迁移 / GMGN 右列).
  const SPA_LIST_RETURN_MIN_PER_COL = 2;
  // Soft scan time budget per frame (ms) — hard stop mid-loop.
  const SPA_LIST_RETURN_SLICE_MS = 8;
  // GMGN 常态单次扫卡时间片（从扫描开始算；js-mcp 2026-12-22：不切时单次 20–36ms）。
  // 至少看完 GMGN_SCAN_SLICE_MIN_CARDS 张，超时截断后 120ms 续扫，未画的卡排在前面。
  const GMGN_SCAN_SLICE_MS = 12;
  const GMGN_SCAN_SLICE_MIN_CARDS = 4;
  // Fast-paint burst: column-round-robin.
  const SPA_LIST_RETURN_FAST_MS = 22;
  const SPA_LIST_RETURN_FAST_CARDS = 28;
  // GMGN: fill first screen only (not 28 offscreen).
  const SPA_LIST_RETURN_FAST_MS_GMGN = 18;
  const SPA_LIST_RETURN_FAST_CARDS_GMGN = 12;
  // Keep-alive ONLY for Debot (GMGN keep-alive was main 0.4.39 jank — 20 force scans / 7s).
  const SPA_LIST_RETURN_KEEPALIVE_MS = 4500;
  const SPA_LIST_RETURN_KEEPALIVE_TICK_MS = 900;
  // GMGN list-return: fastPaint-only ticks（减次数+拉长间隔，降回战壕主线程尖峰）
  const SPA_LIST_RETURN_FAST_BURST_GMGN_MS = [0, 80, 200, 400, 700];
  // GMGN steady-state: max cards touched per scan (viewport-first).
  const GMGN_STEADY_CARDS_BUDGET = 12;
  // GMGN steady-state candidate cap (in-view only; no offscreen take).
  const GMGN_STEADY_CANDIDATES = 18;
  // GMGN token pages keep a live embedded trench. Only process TokenItem rows that
  // actually changed; chart/ticker mutations must never reopen a full-page scan.
  const GMGN_EMBEDDED_DIRTY_DEBOUNCE_MS = 180;
  const GMGN_EMBEDDED_DIRTY_CARD_LIMIT = 16;
  // Newly inserted visible cards use a small, independent batch window so they
  // do not wait behind the regular list scan/idle pipeline.
  // 0.7.56: 新卡多为单张出现，500ms 窗口=纯延迟；缩到 200ms / 满 2 张即发。
  const GMGN_NEW_CARD_LIMIT = 16;
  // Resizing the token-page trench rebuilds React rows on every pointer move.
  // Keep extension DOM/layout work out of that hot path and repair once after settle.
  const GMGN_TRENCH_RESIZE_SETTLE_MS = 280;
  // K 线侧栏：视口判定略松（padY），避免刚滑入的已开盘行被 40px 门禁饿死。
  const GMGN_TOKEN_TRENCH_VIEWPORT_PAD_Y = 220;
  const GMGN_TOKEN_TRENCH_VIEWPORT_PAD_TOP = 80;
  // Dedicated header paint watch after meme→token SPA (ms). Logged-in DOM is slower.
  const DEBOT_TOKEN_HEADER_WATCH_MS = 20000;
  const DEBOT_TOKEN_HEADER_TICK_MS = 400;
  // Debot token SPA quiet (shorter than generic — paint sooner without waiting 800ms).
  const SPA_NAV_QUIET_DEBOT_TOKEN_MS = 280;
  // GMGN token SPA quiet — closer to 0.4.22 (650) but slightly snappier.
  const SPA_NAV_QUIET_GMGN_TOKEN_MS = 400;
  // List-return DOM watch (ms). GMGN short + early dense; Debot longer denser.
  const LIST_RETURN_DOM_WATCH_MS = 1200;
  const LIST_RETURN_DOM_WATCH_GMGN_MS = 900;
  // GMGN DOM-watch: first N ms use tighter throttle (catch column mount).
  const LIST_RETURN_DOM_WATCH_GMGN_EARLY_MS = 450;
  const LIST_RETURN_DOM_WATCH_GMGN_EARLY_THROTTLE_MS = 120;
  const LIST_RETURN_DOM_WATCH_GMGN_THROTTLE_MS = 220;
  // Always-on guardian base interval; backs off while header missing (0.4.31).
  const DEBOT_TOKEN_GUARDIAN_MS = 1200;
  // After user clicks a /token/ link, keep header tryPaint this long (ms).
  const DEBOT_TOKEN_CLICK_ARM_MS = 10000;
  // Token URLs can commit before the outgoing trench DOM unmounts. Freeze list writes
  // during that gap so removing badges cannot reflow the page being left.
  const TOKEN_ENTER_TRANSITION_MS = 4000;
  // Give the host the first navigation/render slice. Targeted DOM mutations may paint sooner.
  const TOKEN_ENTER_PAINT_GRACE_MS = 350;
  // URL returns before the K-line React subtree leaves. Wait for a real multi-row trench
  // surface before any list paint so the old embedded sidebar cannot be mistaken for home.
  const LIST_RETURN_TRANSITION_MS = 2500;
  // GMGN desktop can render both trench columns inside one PumpSub root. Cache the
  // structural probe briefly so cache-first return does not wait for the timeout path.
  const GMGN_TRENCH_ROOT_CACHE_MS = 180;
  // Wallet/favorites classification is layout-sensitive and runs on the scroll hot path.
  // Cache negative probes for one frame and positive probes longer (blocking is safer).
  const GMGN_PANEL_PROBE_FALSE_CACHE_MS = 32;
  const GMGN_PANEL_PROBE_TRUE_CACHE_MS = 500;
  // Healthy guardians only validate route/header state. Mutation observers own repairs.
  const TOKEN_GUARDIAN_HEALTHY_MS = 5000;
  const TOKEN_GUARDIAN_HIDDEN_MS = 10000;
  // Independent route poll — sites often capture native history before our wrap.
  // 0.4.41: back to 0.4.22 500ms (300ms was busy-checking SPA every tick).
  const ROUTE_POLL_MS = 500;
  // Guardian/watch full scan gap while header missing (backs off further).
  const DEBOT_HEADER_FULL_SCAN_GAP_MS = 3500;
  // Cache findDebotTokenHeaderCard / positive header-badge (ms).
  // null find: short TTL so late DOM is not missed (0.4.31).
  const DEBOT_HEADER_FIND_CACHE_MS = 400;
  const DEBOT_HEADER_FIND_NULL_CACHE_MS = 90;
  const DEBOT_HEADER_BADGE_OK_CACHE_MS = 400;
  // Expensive mark cleanup only every N scans (0.3.4 never re-extracted every tick).
  const CLEANUP_EVERY_N_SCANS = 10;
  // Console spam costs main-thread time on Debot/GMGN — off by default.
  const DEBUG_LOG = false;
  // Steady-state: painted badges free; unpainted prioritized.
  // v3: top_payout_symbol always annotated on largest tax segment (→SYM never omitted).
  const PERSISTENT_CACHE_KEY = "flapFeeInfo.modeCache.v5";
  // Popup toggles: which badge parts to show (default all true).
  const DISPLAY_PREFS_KEY = "flapFeeInfo.displayPrefs.v1";
  const POOL_COLOR_KEY = "flapFeeInfo.poolColor.v1";
  const DIV_COLOR_KEY = "flapFeeInfo.divColor.v1";
  const SYMBOL_STYLE_KEY = "flapFeeInfo.symbolStyle.v1";
  const POOL_COLOR_MAX_RULES = 24;
  const DEFAULT_DISPLAY_PREFS = {
    chainBsc: true,
    chainRh: true,
    pool: true,
    holder: true,
    creator: true,
    gift: true,
    giggle: true,
    binance: true,
    burn: true,
    lp: true,
    payoutArrow: true,
    unknown: true,
    // 币股篮子：vault 底层 SPCX/TSLA…（独立开关）
    basket: true,
    // 点击徽章打开详情：Flap→flap.sh taxinfo；Four ffff→four.meme/token
    openTaxinfo: true,
    // 鼠标悬停徽章显示详细浮窗（默认关）
    hoverTip: false
  };
  // Popup language (zh|en) — tooltip copy follows this.
  const UI_LANG_KEY = "flapFeeInfo.uiLang.v1";
  // Stock / index vault segment emoji (replaces 🎁 when basket present).
  const STOCK_EMOJI = "📈";
  const GIFT_EMOJI = "🎁";
  // Hide list cards when non-vault fund-recipient share is high (listen-only host API).
  // Default OFF — configured in a dedicated popup section.
  const TAX_RECV_HIDE_KEY = "flapFeeInfo.taxRecvHide.v1";
  const DEFAULT_TAX_RECV_HIDE = {
    enabled: false,
    thresholdPct: 100,
    allow: [],
    hideGenius: false
  };
  const TAX_RECV_ALLOW_MAX = 24;
  /** 自定义尾号屏蔽（仅 BSC）：rules[].suffix 为 1–12 位 hex */
  const SUFFIX_HIDE_KEY = "flapFeeInfo.suffixHide.v1";
  /** 金库屏蔽：税收金库 🎁 vs 币股金库 📈 */
  const VAULT_HIDE_KEY = "flapFeeInfo.vaultHide.v1";
  const SEARCH_HIDE_KEY = "flapFeeInfo.searchHide.v1";
  /** GMGN 搜索框徽章位置："l"（默认）| "mc" | "v"，放在该列标签上方。 */
  const SEARCH_BADGE_POS_KEY = "flapFeeInfo.searchBadgePos.v1";
  /** 列标签 → 挂载参数。MC / V 行顶只有约 17px，徽章压成 16px（style.css mc-head / v-head）。 */
  const GMGN_SEARCH_BADGE_HEADS = {
    l: { label: "L", pos: "l-head", minH: 18, gap: 2 },
    mc: { label: "MC", pos: "mc-head", minH: 14, gap: 1 },
    v: { label: "V", pos: "v-head", minH: 14, gap: 1 }
  };
  let searchBadgePos = "l";
  const CHART_JUMP_KEY = "flapFeeInfo.chartJump.v1";
  const DEV_COUNT_MARK_KEY = "flapFeeInfo.devCountMark.v1";
  const TW_HANDLE_MARK_KEY = "flapFeeInfo.twHandleMark.v1";
  const SYMBOL_DUP_MARK_KEY = "flapFeeInfo.symbolDupMark.v1";
  const SYMBOL_DUP_SEEN_KEY = "flapFeeInfo.symbolDupSeen.v2";
  const DEFAULT_DEV_COUNT_MARK = { enabled: false, rules: [] };
  const DEFAULT_TW_HANDLE_MARK = { enabled: false, rules: [] };
  const DEFAULT_SYMBOL_DUP_MARK = {
    enabled: false,
    waitDup: true,
    windowMin: 5,
    color: "#facc15"
  };
  const DEV_COUNT_MARK_MAX = 12;
  const TW_HANDLE_MARK_MAX = 24;
  const LICENSE_KEY = "flapFeeInfo.license.v1";
  const DEVICE_ID_KEY = "flapFeeInfo.deviceId.v1";
  /** Optional paid key; empty = free mode. Sent as Authorization when set. */
  let licenseAccessKey = "";
  /**
   * 0.9.15：chrome.storage 里的授权 key 读完之前不发 /modes。以前刷新时扫卡比 storage 回调快，
   * 第一批 /modes 不带 key：早先 Worker 回 401 license_required → 整页徽章被清掉；
   * 现在主域名 WAF 直接拦（403、无 CORS 头，控制台报错）。最多等 2.5s，读失败也放行。
   */
  let licensePrefsReady = false;
  const licensePrefsWaiters = [];
  function markLicensePrefsReady() {
    if (licensePrefsReady) return;
    licensePrefsReady = true;
    licensePrefsWaiters.splice(0).forEach((resolve) => resolve());
  }
  function waitLicensePrefs() {
    if (licensePrefsReady) return Promise.resolve();
    return new Promise((resolve) => {
      licensePrefsWaiters.push(resolve);
      window.setTimeout(resolve, 2500);
    });
  }
  /** Per-install UUID; one license key binds to first device_id (Worker KV). */
  let licenseDeviceId = "";
  /** Worker REQUIRE_LICENSE=1 (from POST /license/verify). */
  let licenseEnforcedByServer = false;
  /** False when enforced and key missing/invalid/device mismatch. */
  let licenseAccessGranted = true;
  let licenseGateProbePromise = null;
  const DEFAULT_SUFFIX_HIDE = { enabled: false, rules: [] };
  const DEFAULT_VAULT_HIDE = {
    enabled: false,
    hideTaxVault: false,
    hideStockVault: false,
    hideGenius: false,
    // 勾选后：税收 100% 进金库（🎁→X，无分红/销毁/回流/慈善）不屏蔽
    keepPureTaxVault: false,
    // 勾选后：徽章是 🎁、但 GMGN 显示「分配税收金库」（税直接转给钱包）的卡单独屏蔽
    hideVaultToWallet: false
  };
  const DEFAULT_SEARCH_HIDE = { enabled: false };
  const SEARCH_HIDE_ATTR = "data-flap-search-hidden";
  const SUFFIX_HIDE_MAX_RULES = 24;
  const TAX_RECV_HIDE_CLASS = "flap-fee-tax-recv-hidden";
  const TAX_RECV_HIDE_ATTR = "data-flap-tax-recv-hidden";
  // Badge color theme: dark (default, for dark sites) | light (solid soft chips for contrast).
  const BADGE_THEME_KEY = "flapFeeInfo.badgeTheme.v1";
  const DEFAULT_BADGE_THEME = "dark";
  // Dark theme: solid card-like fill when true. Default false = classic translucent accents.
  // v2 key (v1 transparent toggle inverted / renamed).
  const BADGE_SOLID_DARK_KEY = "flapFeeInfo.badgeSolidDark.v1";
  const DEFAULT_BADGE_SOLID_DARK = false;
  // 徽章代币名大写显示（只改 CSS 显示，不改 textContent / feeSig，不会触发重挂）。
  const BADGE_UPPER_KEY = "flapFeeInfo.badgeUpper.v1";
  // Legacy key — migrate once if present.
  const BADGE_DARK_TRANSPARENT_KEY_LEGACY = "flapFeeInfo.badgeDarkTransparent.v1";
  // Per-site badge placement:
  // - enabled=false (default): natural mount beside Tax / 总税率
  // - enabled=true: position absolute vs card top-left (x,y) — same for all badges on site
  // gmgn vs debot(+gungnir) separate. v2 schema (v1 relative-nudge ignored).
  const BADGE_OFFSET_KEY = "flapFeeInfo.badgeOffset.v2";
  const BADGE_DRAG_EDIT_KEY = "flapFeeInfo.badgeDragEdit.v1";
  const DEFAULT_BADGE_OFFSETS = {
    gmgn: { enabled: false, x: 12, y: 8 },
    debot: { enabled: false, x: 12, y: 8 }
  };
  // Card-relative coords (px from card border-box top-left).
  const BADGE_OFFSET_MIN = -40;
  const BADGE_OFFSET_MAX = 640;
  const DEBUG_PREFIX = "[FlapFeeInfo]";
  const CARD_MARK = "gmgnFeeModeCard";
  const ICON_MARK = "gmgnFeeModeIcon";
  const GMGN_OVERLAY_INPUT_SELECTOR =
    'input[placeholder*="搜名称"], input[placeholder*="KOL"], input[placeholder*="推特号"]';
  const CARD_DATA = `data-${toKebab(CARD_MARK)}`;
  const ICON_DATA = `data-${toKebab(ICON_MARK)}`;
  // Pool/quote prefix by platform (not site pool icons).
  const POOL_PREFIX_DEFAULT = "🪙";
  const POOL_PREFIX_FLAP = "🦋"; // 7777 / 8888
  /** Flap CAS20 徽章分配段的文字（DOM 里画成带图形的标签，见 buildCas20Chip）。 */
  const CAS20_LABEL = "CAS20";
  const POOL_PREFIX_FOUR = "🖐️"; // ffff Four.meme
  /** Genius.fun 原生报价在 GMGN 上叫 BNCB，不是 BNB。其它 pair（GENIUS/AMCB/GMEB）跟 qa。 */
  const GENIUS_NATIVE_QUOTE = "BNCB";
  const GENIUS_QUOTE_BY_ADDR = {
    "0x4902c5ebc598265ed2212b559b042de8a5eeec3f": "BNCB",
    "0x1f12b85aac097e43aa1555b2881e98a51090e9a6": "GENIUS",
    "0x46ceefda28dd7207059ed19b0acdc026955bb15c": "GMEB",
    "0x96e7d606e229448ef817a7f35fd7394c3e15d00c": "AMCB"
  };
  const MAX_QUOTE_SYMBOL_LEN = 8;
  // GMGN special quote icons (not in /static/quotes/*.png RWA list).
  const GMGN_ICON_QUOTE_RULES = [
    [/usd1/i, "USD1"],
    [/usdg/i, "USDG"],
    [/usdt/i, "USDT"],
    [/usdc/i, "USDC"],
    [/weth/i, "WETH"],
    [/robinhoodeth|icon_robinhood/i, "ETH"],
    [/bianrensheng|bianren/i, "币安人生"],
    [/wbnb|bnbball|\bbnb\b/i, "BNB"]
  ];
  const GMGN_FEE_TOKEN_HREF_SELECTOR =
    '[href*="/bsc/token/"][href*="0x"], [href*="/robinhood/token/"][href*="0x"]';
  const GMGN_FAVORITES_SENTRY_RE =
    /favorit|watchlist|collect(?:ion|list|token)?|starred|wishlist/i;
  const GMGN_WALLET_TRACK_SENTRY_RE =
    /wallettrack|wallet.?track|followwallet|watchwallet|monitorwallet|FollowWallet|FollowToast|Tracking\.tsx/i;
  /** js-mcp：底栏抽屉全在 AttachContainer / CustomRndView 里，不是 PumpSub 战壕。 */
  const GMGN_SIDE_DOCK_SEL = [
    '[data-sentry-component="AttachContainer"]',
    '[data-sentry-component="CustomRndView"]',
    '[data-sentry-component="WalletTrack"]',
    '[data-sentry-component="WatchList"]',
    '[data-sentry-component="WatchlistEntry"]',
    '[data-sentry-component="XTrack"]',
    '[data-sentry-component="XSniperView"]',
    '[data-sentry-component="XSniperHeaderView"]',
    '[data-sentry-component="PositionView"]',
    '[data-sentry-component="Trending"]',
    '[data-sentry-component="TrackingHeader"]',
    '[data-sentry-source-file="Tracking.tsx"]',
    '[data-sentry-source-file="PositionView.tsx"]',
    '[data-sentry-source-file="XSniperView.tsx"]'
  ].join(",");
  /**
   * js-mcp 2026-12：钱包详情弹窗（点任意钱包地址弹出的 pi-modal，role=dialog）。
   * 「最近盈亏 / 持有代币」行是 /bsc/token/ 链接，没有短地址也没有 L 列；按搜索弹层挂会变成
   * 无坐标的 absolute，叠在星标 / 头像 / 代币名上。整窗禁徽章：不当扫描根、不画、不打 /modes。
   */
  const GMGN_WALLET_MODAL_SEL = '[data-testid="page-modal-wallet-content"]';
  const GMGN_WALLET_MODAL_ROW_SEL = '[data-testid="recent-pnl-watch-star"]';
  // js-mcp: Tax 分红图 = TaxDividendTokenIcon；底池图 = Tax 外 /static/quotes（LaunchpadImageIcon）。
  // wrap 必须是整卡 Tax 容器。单个 TaxDividendTokenIcon 不能当 wrap（querySelector 只包第一张图）。
  // /static/lpp/ 是 Flap/Four 发射台 logo，不是 LP。目录：/static/config/quotes.json
  const GMGN_TAX_DIVIDEND_WRAP =
    '.trenches-tax, [data-sentry-component="TaxDividendTokenIcons"], [data-sentry-component="ListTaxInfo"], [data-sentry-component="TaxAllocationIcon"]';
  const GMGN_TAX_DIVIDEND_INNER =
    '.trenches-tax, [data-sentry-component="TaxDividendTokenIcon"], [data-sentry-component="TaxDividendTokenIcons"], [data-sentry-component="ListTaxInfo"]';
  const GMGN_QUOTES_JSON_PATH = "/static/config/quotes.json";
  const GMGN_QUOTES_TTL_MS = 6 * 60 * 60 * 1000;
  const gmgnQuoteByStem = new Map();
  const gmgnQuoteByAddr = new Map();
  let gmgnQuotesLoadedAt = 0;
  let gmgnQuotesInflight = false;
  let gmgnQuotesCatalogChain = "";
  // Native default quote when GMGN shows no quote chip (standard BNB pair has no icon).
  const REAL_POOL_QUOTE_SYMS = new Set([
    "BNB",
    "WBNB",
    "USD1",
    "USDT",
    "USDC",
    "BUSD",
    "BTCB",
    "WETH",
    "ETH",
    "USDG"
  ]);
  /** 着色：这些底池对应太多不同分红，不能当徽章身份色。 */
  const GENERIC_STYLE_QUOTES = new Set([
    "BNB",
    "WBNB",
    "ETH",
    "WETH",
    "BUSD"
  ]);
  const GMGN_CHAIN_NATIVE_QUOTE = {
    bsc: "BNB",
    eth: "WETH",
    base: "WETH",
    blast: "WETH",
    arbitrum: "WETH",
    sol: "SOL",
    tron: "TRX",
    robinhood: "ETH"
  };
  const ponsV2AddrSet = new Set();
  const geniusFunAddrSet = new Set();
  /** brew：GMGN 宿主底池/分红，尾号常是 6666，禁止当 Genius。 */
  const brewAddrSet = new Set();
  /** Four 已迁移 4444：只画底池。 */
  const fourPoolAddrSet = new Set();
  const notGeniusAddrSet = new Set();
  /** 尾号是 8888/7777/ffff，但 page-hook 认出宿主说是普通 DEX 池 / 别的平台：不是税币目标。 */
  const suffixMismatchAddrSet = new Set();

  function isSuffixMismatchAddr(addr) {
    return suffixMismatchAddrSet.has(String(addr || "").toLowerCase());
  }
  // page-hook 的 hideAddrSet 只增不减（白名单变了才清），同一地址不必重复发。
  const pageHookHideSent = new Set();

  function rememberBoundedAddr(set, addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return;
    set.add(a);
    if (set.size <= 400) return;
    const first = set.keys().next().value;
    if (first) set.delete(first);
  }

  function isHostOnlyPoolAddr(addr) {
    const a = String(addr || "").toLowerCase();
    return (
      brewAddrSet.has(a) || fourPoolAddrSet.has(a) || isFourPoolSuffix(a) || isFlapCas20Addr(a)
    );
  }

  /** 平台已确认后，丢掉另一种平台写下的内存和持久缓存，并拆掉旧徽章。 */
  function forgetStalePlatformCache(token, platformId) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok)) return;
    const keep = (entry) => Boolean(entry && entry.platform === platformId);
    let changed = false;
    if (modeCache.has(tok) && !keep(modeCache.get(tok))) {
      modeCache.delete(tok);
      changed = true;
    }
    if (persistentCache.has(tok) && !keep(persistentCache.get(tok))) {
      persistentCache.delete(tok);
      changed = true;
    }
    if (!changed) return;
    try {
      document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-token="${tok}"]`).forEach((icon) => {
        icon.remove();
      });
    } catch (_rm) {
      // ignore
    }
    persistCacheSoon();
  }

  function absorbHigherBuySellTax(dst, src) {
    if (!dst || !src) return false;
    const buy = Math.max(Number(dst.buy_tax_bps) || 0, Number(src.buy_tax_bps) || 0);
    const sell = Math.max(Number(dst.sell_tax_bps) || 0, Number(src.sell_tax_bps) || 0);
    if (buy === (Number(dst.buy_tax_bps) || 0) && sell === (Number(dst.sell_tax_bps) || 0)) {
      return false;
    }
    dst.buy_tax_bps = buy;
    dst.sell_tax_bps = sell;
    return true;
  }
  /** GMGN 带 tax_allocation 的 Long.xyz（走 Pons v2 同一条 host-fee 通道）；仅用于点击跳转。 */
  const longxyzAddrSet = new Set();
  const ponsV2FiberCache = new WeakMap();
  /** Robinhood 已确认非 pons_v2（long/bankr/v1）：禁止反复 fiber 扒卡 */
  const PONS_SKIP_TTL_MS = 45000;
  const ponsSkipAddrAt = new Map();
  /** K 线页 launchpad 短缓存：addr → { lp, at } */
  const tokenPageLaunchpadAt = new Map();
  let ponsFiberWindowAt = 0;
  let ponsFiberWindowN = 0;
  // GMGN TokenItem is often div[href="/bsc/token/0x…7777"] (not always <a>) — include bare [href*].
  const SUFFIX_SELECTORS =
    "[href*='8888'], [href*='7777'], [href*='ffff'], [href*='FFFF'], [href*='4444'], " +
    "[title*='8888'], [title*='7777'], [title*='ffff'], [title*='FFFF'], [title*='4444'], " +
    "[aria-label*='8888'], [aria-label*='7777'], [aria-label*='ffff'], [aria-label*='4444'], " +
    "[data-token*='8888'], [data-token*='7777'], [data-token*='ffff'], [data-token*='4444'], " +
    "[data-address*='8888'], [data-address*='7777'], [data-address*='ffff'], [data-address*='4444']";

  const modeMeta = {
    holder: { fallback: "💎", title: "Fee mode: holder dividend", className: "holder" },
    gift: { fallback: "🎁", title: "Fee mode: vault gift", className: "gift" },
    giggle: { fallback: "🎓", title: "Fee mode: Giggle charity", className: "giggle" },
    binance: { fallback: "💛", title: "Fee mode: Binance charity", className: "binance" },
    creator: { fallback: "👨‍🍳", title: "Fee mode: creator marketing", className: "creator" },
    burn: { fallback: "🔥", title: "Fee mode: burn / deflation", className: "burn" },
    lp: { fallback: "💧", title: "Fee mode: liquidity", className: "lp" },
    hybrid: { fallback: "💎", title: "Fee mode: hybrid allocation", className: "hybrid" },
    unknown: { fallback: "❓️未", title: "Fee mode: unknown", className: "unknown" },
    // 0.9.38：Flap Hook 代币（代币 0 税，Pancake Infinity hook 收手续费；LP-BURN 定时销毁池内代币）
    hook: { fallback: "🔥LP", title: "Fee mode: Flap Hook token", className: "burn" }
  };
  /** API 确认过的 mode；loading 不进此集合（永不被 normalizeResult 当成正式结果） */
  const confirmedModes = new Set(Object.keys(modeMeta));
  /**
   * 新币 /modes 未返回前的固定占位（避免先闪 🪙/未知/半截 label 再突变）。
   * 不入 modeCache；仅 DOM 展示。
   */
  const FEE_LOADING_ENTRY = Object.freeze({ __loading: true, mode: "loading" });
  function isFeeLoadingEntry(entry) {
    return Boolean(entry && entry.__loading === true);
  }
  function loadingBadgeLabel() {
    return uiLang === "en" ? "⏳…" : "⏳待加载";
  }
  function loadingBadgeTitle() {
    return uiLang === "en"
      ? "Fee allocation loading…"
      : "税收分配加载中…";
  }

  /**
   * 扫卡门控：稳定正确徽章走快路径；仅 unstable / 错挂嫌疑才全量 enforce.
   * @returns {{ idCa: string|null, allowed: boolean, wiped: boolean }}
   */
  function gateCardIdentity(card) {
    if (!(card instanceof HTMLElement)) {
      return { idCa: null, allowed: false, wiped: false };
    }
    try {
      const marked = (card.dataset[CARD_MARK] || "").toLowerCase();
      if (marked && isFeeTargetToken(marked, card)) {
        const existing =
          card.querySelector?.(`[${ICON_DATA}="1"][data-fee-token="${marked}"]`) ||
          card.querySelector?.(`[${ICON_DATA}="1"]`);
        if (
          existing instanceof HTMLElement &&
          existing.dataset.feeLoading !== "1" &&
          (existing.dataset.feeToken || "").toLowerCase() === marked &&
          document.contains(existing)
        ) {
          // Debot 列表常无 /token/ href：禁止「无 href 即信任 mark」——
          // 虚拟列表复用后 short CA 已变，旧 SPCXB 徽章会挂在新 NVDAB 行上（CLADY 案例）。
          if (!cardStillMatchesToken(card, marked)) {
            return enforceIdentityOnCard(card);
          }
          const idCa = extractCardHrefToken(card);
          if (idCa && idCa !== marked) {
            return enforceIdentityOnCard(card);
          }
          return { idCa: marked, allowed: true, wiped: false };
        }
      }
    } catch (_fast) {
      // fall through
    }
    return enforceIdentityOnCard(card);
  }

  /**
   * 扫卡/回画前强制：徽章 feeToken 必须等于行身份 CA。
   * 仅拆「错徽章」；正确徽章保留（避免每轮全拆闪烁）。
   * @returns {{ idCa: string|null, allowed: boolean, wiped: boolean }}
   */
  function enforceIdentityOnCard(card) {
    if (!(card instanceof HTMLElement)) {
      return { idCa: null, allowed: false, wiped: false };
    }
    if (!cardHrefAllowedForScan(card)) {
      wipeNonTargetCardBadges(card, extractCardHrefToken(card));
      try {
        delete card.dataset[CARD_MARK];
        card.removeAttribute(CARD_DATA);
      } catch (_clr) {
        // ignore
      }
      return { idCa: null, allowed: false, wiped: true };
    }
    const idCa = extractCardHrefToken(card);
    let wiped = false;

    const shouldDrop = (icon) => {
      if (!(icon instanceof HTMLElement)) return false;
      const fee = (icon.dataset.feeToken || "").toLowerCase();
      if (!idCa) {
        // 无完整 CA：任何实心徽章都不可信（⏳ 也拆，避免挂在错误行上）
        return true;
      }
      if (!isFeeTargetToken(idCa, card)) return true;
      // fee 空或与行 CA 不一致 → 错徽章
      return !fee || fee !== idCa;
    };

    const removeIcon = (icon) => {
      if (!(icon instanceof HTMLElement)) return;
      try {
        icon.remove();
        wiped = true;
      } catch (_e) {
        // ignore
      }
    };

    try {
      // 常见单徽章：先查一个；仅多徽章时再全量 querySelectorAll
      const first = card.querySelector?.(`[${ICON_DATA}="1"]`);
      if (first) {
        if (shouldDrop(first)) removeIcon(first);
        const all = card.querySelectorAll(`[${ICON_DATA}="1"]`);
        if (all.length > 1) {
          all.forEach((icon) => {
            if (shouldDrop(icon)) removeIcon(icon);
          });
        }
      }
      for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
        if (sib instanceof HTMLElement && sib.matches?.(`[${ICON_DATA}="1"]`)) {
          if (shouldDrop(sib)) removeIcon(sib);
        }
      }
    } catch (_err) {
      // ignore
    }

    if (!idCa) {
      try {
        if (card.dataset[CARD_MARK]) {
          delete card.dataset[CARD_MARK];
          card.removeAttribute(CARD_DATA);
          wiped = true;
        }
      } catch (_e2) {
        // ignore
      }
      cardTokenCache.delete(card);
      try {
        hrefTokenCache.delete(card);
      } catch (_hc) {
        // ignore
      }
      return { idCa: null, allowed: false, wiped };
    }

    if (!isFeeTargetToken(idCa, card)) {
      wipeNonTargetCardBadges(card, idCa);
      return { idCa, allowed: false, wiped: true };
    }

    try {
      const marked = (card.dataset[CARD_MARK] || "").toLowerCase();
      if (marked && marked !== idCa) {
        delete card.dataset[CARD_MARK];
        card.removeAttribute(CARD_DATA);
        wiped = true;
      }
    } catch (_e3) {
      // ignore
    }

    return { idCa, allowed: true, wiped };
  }

  const WBNB_ADDRESS = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
  // js-mcp: quotes.json 的 robinhood 只有股票/QQQ/SPY，没有 USDG/WETH。
  const ROBINHOOD_QUOTE_BY_ADDR = {
    "0x5fc5360d0400a0fd4f2af552add042d716f1d168": "USDG",
    "0xc08751e47611f035b958889557edbbe33d4a8bce": "WETH",
    "0x117cc2133c37b721f49de2a7a74833232b3b4c0c": "SPY",
    "0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea": "SPCX"
  };
  /** 本页已解析的分红地址 → 符号（新创建连发同一分红币可秒出 →景甜） */
  const payoutSymbolByAddr = new Map();

  function rememberPayoutSymbol(addr, sym) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    const s = compactDisplaySymbol(sym);
    if (!/^0x[a-f0-9]{40}$/.test(a) || !s) return;
    if (s === "BNB" || s === "WBNB") return;
    if (a === "0x0000000000000000000000000000000000000000") return;
    // 税币 CA 不能记成底池 BNCB（自分红脏缓存会让 💎→BNCB 复活）。
    if (TARGET_TOKEN_RE.test(a) && /^(BNCB|BNB|WBNB)$/.test(s)) return;
    if (a === WBNB_ADDRESS && s === "BNCB") return;
    payoutSymbolByAddr.set(a, s);
  }

  function robinhoodQuoteSymbolFromAddr(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    return ROBINHOOD_QUOTE_BY_ADDR[a] || "";
  }

  function payoutContextIsRobinhood(ctx) {
    if (!ctx) return false;
    if (ctx === true) return true;
    if (typeof ctx === "object") {
      if (ctx.__pons_v2 === true) return true;
      if (ctx instanceof HTMLElement) {
        return isRobinhoodTokenRouteHref(readCardTokenHref(ctx));
      }
    }
    return false;
  }

  function symbolFromKnownPayoutAddress(addr, ctx) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    if (!a) return "";
    const rh = robinhoodQuoteSymbolFromAddr(a);
    if (rh) return rh;
    if (a === "0x0000000000000000000000000000000000000000") {
      if (payoutContextIsRobinhood(ctx)) return "ETH";
      if (ctx instanceof HTMLElement && isBscTokenRouteHref(readCardTokenHref(ctx))) {
        return "BNB";
      }
      if (ctx && typeof ctx === "object" && ctx.__pons_v2 === true) return "ETH";
      if (ctx && typeof ctx === "object") {
        const ca = String(ctx.address || ctx.a || "").toLowerCase();
        if (TARGET_TOKEN_RE.test(ca)) return "BNB";
      }
      if (ctx instanceof HTMLElement && isRobinhoodTokenRouteHref(readCardTokenHref(ctx))) {
        return "ETH";
      }
      if (isGmgnRobinhoodPage()) return "ETH";
      return "BNB";
    }
    if (a === WBNB_ADDRESS) {
      return "BNB";
    }
    if (a === "0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c") return "BTCB";
    if (a === "0xce7de646e7208a4ef112cb6ed5038fa6cc6b12e3") return "TRX";
    if (a === "0x55d398326f99059ff775485246999027b3197955") return "USDT";
    if (a === "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d") return "USDC";
    if (a === "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d") return "USD1";
    if (a === "0xd6829ea836b6fa224d099d40e54b31262f874631") return "NFLX";
    if (a === "0xf2ec508422174ee564de98187db9359d318afb6b") return "DJTB";
    if (GENIUS_QUOTE_BY_ADDR[a]) return GENIUS_QUOTE_BY_ADDR[a];
    if (payoutSymbolByAddr.has(a)) return payoutSymbolByAddr.get(a);
    ensureGmgnQuotesCatalog();
    return catalogTitleForQuoteAddr(a) || "";
  }

  /** Flap 指数包装币 IB-COCO / IBCOCO，不是篮子成分。 */
  function looksLikeIbWrapperSymbol(sym) {
    const s = String(sym || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    return s.length >= 4 && s.startsWith("IB");
  }

  /** 币股金库：fiber/API 的 is_stocks_vault，或篮子至少 2 成分。单枚 leftover Tax 图不算。 */
  function basketLooksLikeNativeOnly(assets) {
    const rows = normalizeBasketAssets(assets);
    if (!rows.length) return false;
    return rows.every((a) => {
      const s = compactBasketSymbol(a.symbol);
      return s === "BNB" || s === "WBNB" || quoteTokenLooksNative(a.address);
    });
  }

  function isTrustedStockVault(entry) {
    if (!entry || !entry.is_vault) return false;
    if (basketLooksLikeNativeOnly(entry.basket_assets)) return false;
    // 篮子只有 SPCXB/QQQB 且等于 LP quote → 税收金库，不是币股指数。
    if (basketLooksLikePoolQuote(entry)) return false;
    const n = normalizeBasketAssets(entry.basket_assets).length;
    if (n >= 2) return true;
    // 单成分 100%金库+0分红（FXIO）；API 常不带 is_stocks_vault。96%🎁+4%💎 仍是税收金库。
    if (isSingleAssetStockVault(entry)) return true;
    return false;
  }

  /** /modes Helper 常回空篮子；GMGN flap_stocks 的 dividend_tokens 不能被盖掉。 */
  function takeStockBasket(fromEntry, toEntry) {
    if (!fromEntry || !toEntry) return;
    const fromBag = normalizeBasketAssets(fromEntry.basket_assets);
    const toBag = normalizeBasketAssets(toEntry.basket_assets);
    if (fromBag.length >= 2 && toBag.length < 2) {
      toEntry.basket_assets = fromBag;
      toEntry.is_stocks_vault = true;
      return;
    }
    if (
      fromEntry.is_stocks_vault === true &&
      fromBag.length >= 1 &&
      toBag.length < 1
    ) {
      toEntry.basket_assets = fromBag;
      toEntry.is_stocks_vault = true;
    }
  }

  /** 单成分篮子地址/符号与底池报价相同（SPCX病毒/SPCXB）。 */
  function basketLooksLikePoolQuote(entry) {
    if (!entry) return false;
    const assets = normalizeBasketAssets(entry.basket_assets);
    if (assets.length !== 1) return false;
    const row = assets[0];
    const qTok = String(entry.quote_token || entry.quote_address || "").toLowerCase();
    const addr = String(row.address || "").toLowerCase();
    if (addr && qTok && addr === qTok && !quoteTokenLooksNative(qTok)) return true;
    const aSym = compactBasketSymbol(row.symbol);
    const qSym = compactBasketSymbol(entry.quote_symbol || "");
    if (aSym && qSym && sameSymbol(aSym, qSym) && !quoteSymbolLooksNative(qSym)) return true;
    return false;
  }

  function enrichBasketFromTaxDom(card, entry) {
    if (!entry || !(card instanceof HTMLElement)) return { entry, changed: false };
    if (!entry.is_vault) return { entry, changed: false };
    const assets = normalizeBasketAssets(entry.basket_assets);
    if (isSingleAssetStockVault(entry) && assets.length === 1) {
      return { entry, changed: false };
    }
    // 空篮子一律不从 Tax DOM 发明成分
    if (assets.length === 0) {
      return { entry, changed: false };
    }
    const domSyms = extractBasketSymbolsFromTaxDom(card)
      .map((s) => compactBasketSymbol(s))
      .filter(Boolean);
    if (!domSyms.length) return { entry, changed: false };
    const next = mergeBasketWithTaxDomSymbols(assets, domSyms, entry);
    if (!next.length) return { entry, changed: false };
    const beforeSig = assets.map((a) => `${a.address}:${a.symbol}`).join("|");
    const afterSig = next.map((a) => `${a.address}:${a.symbol}`).join("|");
    if (beforeSig === afterSig) return { entry, changed: false };
    const out = {
      ...entry,
      basket_assets: next,
      is_stocks_vault: entry.is_stocks_vault === true || next.length >= 2
    };
    if (out.__needsChain && basketSymbolsReady(next) && !basketLikelyTruncated(next, out)) {
      out.__needsChain = false;
    }
    return { entry: out, changed: true };
  }

  function maybeRepaintAfterEntryEnrich(tok, card, before, after) {
    if (!card || !after || after === before) return;
    const wasPending = before && isHostFeeEntryPending(before);
    const nowPending = isHostFeeEntryPending(after);
    if (wasPending && !nowPending) {
      applyModeToKnownCards(tok, after, [card]);
      return;
    }
    if (nowPending) return;
    try {
      const q = resolveQuoteSymbol(card, after);
      const beforeP = computeBadgePresentation(before, q, tok);
      const afterP = computeBadgePresentation(after, q, tok);
      const labelChanged = beforeP.label && afterP.label && beforeP.label !== afterP.label;
      const countChanged = (beforeP.basketCount || 0) !== (afterP.basketCount || 0);
      if (labelChanged || countChanged) {
        applyModeToKnownCards(tok, after, [card]);
      }
    } catch (_repaint) {
      // ignore
    }
  }

  function quoteSymbolLooksNative(sym) {
    const s = String(sym || "")
      .trim()
      .toUpperCase();
    return !s || s === "BNB" || s === "WBNB";
  }

  function quoteTokenLooksNative(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    return !a || a === WBNB_ADDRESS || a === "0x0000000000000000000000000000000000000000";
  }

  /** 明确是 WBNB/零地址才当原生池；缺字段不等于 BNB（USDT 池同样没芯片）。 */
  function quoteTokenConfirmedNative(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    return a === WBNB_ADDRESS || a === "0x0000000000000000000000000000000000000000";
  }

  /** /static/quotes/{stem}.png → 展示符号；社交/发射台 logo 返回空 */
  function gmgnQuotesStemFromImg(img) {
    if (!(img instanceof Element)) return "";
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!src || isGmgnLaunchpadLogoSrc(src)) return "";
    if (/\/static\/icons\//i.test(src) && !/icon_usd|icon_usdt|icon_usdc|icon_weth|icon_robinhood/i.test(src)) {
      return "";
    }
    const m = src.match(/\/(?:static\/)?quotes\/([^./?#]+)/i);
    if (!m) return "";
    return symbolFromGmgnQuotesStem(m[1]);
  }

  function dividendSymbolLooksUnresolved(sym) {
    return !compactDisplaySymbol(sym || "");
  }

  function tickerSymbolForArrow(symbol) {
    return compactDisplaySymbol(symbol);
  }

  function dividendPayoutLooksNative(entry) {
    const raw = entry?.dividend_symbol || "";
    const sym = compactDisplaySymbol(raw);
    if (sym && /[\u4e00-\u9fff]/.test(sym)) return false;
    if (sym && sym !== "BNB" && sym !== "WBNB") return false;
    const addr = String(entry?.dividend_token || entry?.top_payout_token || "")
      .trim()
      .toLowerCase();
    return (
      !addr ||
      addr === WBNB_ADDRESS ||
      addr === "0x0000000000000000000000000000000000000000"
    );
  }

  function dividendTokenIsConfirmedWbnb(entry) {
    const addr = String(entry?.dividend_token || entry?.top_payout_token || "")
      .trim()
      .toLowerCase();
    return addr === WBNB_ADDRESS;
  }

  function isGmgnTaxInnerQuoteImg(img) {
    if (!(img instanceof Element)) return false;
    try {
      return Boolean(img.closest(GMGN_TAX_DIVIDEND_INNER));
    } catch (_inner) {
      return false;
    }
  }

  function cardDomCacheTok(card) {
    const mark = String(card?.dataset?.[CARD_MARK] || "").toLowerCase();
    let href = "";
    try {
      href = String(card?.getAttribute?.("href") || "");
    } catch (_href) {
      href = "";
    }
    return `${mark}|${href}`;
  }

  const gmgnTaxInnerReuseState = new WeakMap();

  function gmgnTaxInnerStemSig(card) {
    if (!(card instanceof HTMLElement) || !card.querySelector) return "";
    const tax =
      card.querySelector('[data-sentry-component="TaxDividendTokenIcons"]') ||
      card.querySelector(".trenches-tax");
    if (!tax) return "";
    const stems = [];
    const imgs = tax.querySelectorAll('img[src*="/quotes/"], img[src*="/static/quotes/"]');
    for (let i = 0; i < imgs.length; i += 1) {
      const src = imgs[i].currentSrc || imgs[i].getAttribute("src") || "";
      const m = src.match(/\/quotes\/([^./?#]+)/i);
      if (m) stems.push(String(m[1] || "").toLowerCase());
    }
    return stems.join(",");
  }

  /** 虚拟列表换 CA 后 Tax 内图签名没变 → 残留，分红/篮子都不能信。 */
  function gmgnTaxInnerStaleAfterReuse(card) {
    if (!(card instanceof HTMLElement) || !isGmgnHost()) return false;
    const href =
      extractCardHrefToken(card) ||
      String(card.getAttribute("href") || card.dataset[CARD_MARK] || "").toLowerCase();
    const step = Core.taxInnerReuseStep(
      gmgnTaxInnerReuseState.get(card),
      href,
      gmgnTaxInnerStemSig(card)
    );
    gmgnTaxInnerReuseState.set(card, step.next);
    return step.stale;
  }

  function taxInnerUntrustedAsDividend(inner, outer, entry) {
    if (!inner) return true;
    if (isTrustedStockVault(entry)) return false;
    const cur = compactBasketSymbol(entry?.dividend_symbol || "");
    if (cur && cur !== "BNB" && !sameSymbol(inner, cur) && !basketSymbolMatchesDom(inner, cur)) {
      return true;
    }
    if (outer && outer !== "BNB" && !sameSymbol(inner, outer) && inner !== "BNB") return true;
    if (
      dividendPayoutLooksNative(entry) &&
      inner &&
      inner !== "BNB" &&
      inner !== "WBNB"
    ) {
      return true;
    }
    return false;
  }

  /** K 线顶栏发射名（人生好物）。只认当前 URL CA，禁止泄漏到侧栏其它 7777。 */
  function extractGmgnTokenSelfName(card, token) {
    if (!isGmgnHost()) return "";
    const read = (root) => {
      if (!root || !root.querySelector) return "";
      const el =
        root.querySelector("span.text-xl.font-semibold") ||
        root.querySelector("span.text-text-100.text-xl");
      const t = compactDisplaySymbol((el && el.textContent) || "");
      if (t && !/^(BNB|WBNB|BNCB|ETH|WETH)$/i.test(t)) return t;
      return "";
    };
    if (card instanceof HTMLElement) {
      const fromCard = read(card);
      if (fromCard) return fromCard;
    }
    const tok = String(token || "").toLowerCase();
    let urlTok = "";
    try {
      urlTok = String(extractTokenFromUrl() || "").toLowerCase();
    } catch (_u) {
      urlTok = "";
    }
    if (!tok || !urlTok || tok !== urlTok) return "";
    try {
      const leaf = document.querySelector("#token-base-address");
      if (leaf instanceof HTMLElement) {
        const col = leaf.closest("div.flex.flex-col");
        const fromHdr = read(col || leaf.parentElement);
        if (fromHdr) return fromHdr;
      }
    } catch (_hdr) {
      // ignore
    }
    return "";
  }

  function stampSelfDividendName(entry, token, card) {
    if (!entry || isFeeLoadingEntry(entry)) return entry;
    const tok = String(token || entry.address || "").toLowerCase();
    const name = extractGmgnTokenSelfName(card, tok);
    if (name && tok) rememberPayoutSymbol(tok, name);
    const divTok = String(entry.dividend_token || entry.top_payout_token || "").toLowerCase();
    let urlTok = "";
    try {
      urlTok = String(extractTokenFromUrl() || "").toLowerCase();
    } catch (_u) {
      urlTok = "";
    }
    const onThisKline = Boolean(tok && urlTok && tok === urlTok);
    const selfDiv = Boolean(
      (divTok && tok && divTok === tok) ||
        (onThisKline &&
          (Number(entry.dividend_bps) || 0) > 0 &&
          (!divTok || divTok === tok))
    );
    const named = compactDisplaySymbol(name || entry.tax_symbol || "");
    if (!named) return entry;
    const q = compactDisplaySymbol(entry.quote_symbol || "");
    const needTax =
      onThisKline &&
      (!entry.tax_symbol || sameSymbol(entry.tax_symbol, q));
    const needDiv =
      selfDiv &&
      (!entry.dividend_symbol || sameSymbol(entry.dividend_symbol, q));
    if (!needTax && !needDiv) return entry;
    const out = { ...entry };
    if (needTax) out.tax_symbol = named;
    if (needDiv) out.dividend_symbol = named;
    if (tok) modeCache.set(tok, out);
    return out;
  }

  /** GMGN Tax 芯片内图标 → 分红代币（TaxDividendTokenIcon；非底池）。多枚=篮子，不当单一分红。 */
  function extractDividendSymbolFromTaxDom(card) {
    if (!card?.querySelector || !isGmgnHost()) return "";
    if (gmgnTaxInnerStaleAfterReuse(card)) return "";
    const now = Date.now();
    const tok = cardDomCacheTok(card);
    const hit = taxDivDomCache.get(card);
    if (
      hit &&
      hit.tok === tok &&
      now - hit.at < (hit.quote ? POOL_QUOTE_DOM_CACHE_MS : POOL_QUOTE_DOM_EMPTY_CACHE_MS)
    ) {
      return hit.quote;
    }
    const scope =
      card.querySelector('[data-sentry-component="TaxDividendTokenIcons"]') ||
      card.querySelector(".trenches-tax");
    let quote = "";
    if (scope) {
      const stems = [];
      const seen = new Set();
      const imgs = scope.querySelectorAll(
        '[data-sentry-component="TaxDividendTokenIcon"] img, img[src*="/quotes/"], img[src*="/static/quotes/"]'
      );
      for (let i = 0; i < imgs.length; i += 1) {
        const stem = compactBasketSymbol(gmgnQuotesStemFromImg(imgs[i]));
        if (!stem || stem === "BNB" || seen.has(symbolKey(stem))) continue;
        seen.add(symbolKey(stem));
        stems.push(stem);
      }
      if (stems.length === 1) quote = stems[0];
    }
    taxDivDomCache.set(card, { tok, at: now, quote });
    return quote;
  }

  function paintedPoolDisagrees(icon, want) {
    if (!(icon instanceof HTMLElement) || !want) return false;
    const text = icon.textContent || "";
    const pipe = text.indexOf(" | ");
    const poolPart =
      pipe >= 0
        ? text.slice(0, pipe)
        : /^(🪙|🦋|🖐️)/.test(text)
          ? text
          : "";
    if (!poolPart) return true;
    return !poolPart.toUpperCase().includes(String(want).toUpperCase());
  }

  /** 徽章已画出非 BNB 底池（🦋SPCX 等）— 稳定卡不必再扫 quotes 图 */
  function paintedPoolLooksNonNative(icon) {
    if (!(icon instanceof HTMLElement)) return false;
    const text = icon.textContent || "";
    const pipe = text.indexOf(" | ");
    const poolPart =
      pipe >= 0
        ? text.slice(0, pipe)
        : /^(🪙|🦋|🖐️)/.test(text)
          ? text
          : "";
    if (!poolPart) return false;
    const body = poolPart.replace(/^[🪙🦋🖐️]\s*/u, "").trim();
    return Boolean(body) && !quoteSymbolLooksNative(body);
  }

  /** 普通税币：Tax 外文件名 / quote_address 已指向 NVDAB，徽章还停在默认 BNB → 必须重挂 */
  function isGmgnPoolDomMismatch(card, icon, entry) {
    if (!isGmgnHost() || !entry || forceVaultNativePoolQuote(entry)) return false;
    const want = pickStablePoolQuote(entry, card);
    if (paintedPoolLooksNonNative(icon)) {
      if (want && quoteSymbolLooksNative(want)) {
        const fromDom = extractQuoteSymbolFromDom(card);
        // 只有 DOM 明确写出 BNB 才允许从 USDT 退回；空 DOM 默认 BNB 不能覆盖。
        if (fromDom && isRealPoolQuoteSymbol(fromDom) && quoteSymbolLooksNative(fromDom)) {
          return paintedPoolDisagrees(icon, want);
        }
        return false;
      }
      if (want && !paintedPoolDisagrees(icon, want)) return false;
      return Boolean(want && paintedPoolDisagrees(icon, want));
    }
    if (want && !quoteSymbolLooksNative(want)) {
      return paintedPoolDisagrees(icon, want);
    }
    if (!quoteTokenLooksNative(entry.quote_token || entry.quote_address)) {
      return paintedPoolDisagrees(icon, "BNB") === false;
    }
    return false;
  }

  /**
   * 只认 TaxAllocationIcon（战壕每张卡都有统计用 IconDev，不能当税费类型）。
   * Referral=持有人分红；Dev/Wallet=厨师/税收钱包（插件都画 👨‍🍳）。
   */
  function gmgnTaxAllocationIconKind(card) {
    if (!(card instanceof HTMLElement) || !card.querySelector) return "";
    const tax = card.querySelector('[data-sentry-component="TaxAllocationIcon"]');
    if (!tax) return "";
    const icon =
      tax.getAttribute("data-icon") ||
      tax.querySelector("[data-icon]")?.getAttribute("data-icon") ||
      "";
    if (/Referral/i.test(icon)) return "holder";
    if (/IconDev/i.test(icon) || /Wallet/i.test(icon)) return "creator";
    if (/Treasury/i.test(icon)) return "gift";
    return "";
  }

  function isGmgnRhTaxKindMismatch(card, entry) {
    if (!isGmgnHost() || !entry || entry.__pons_v2 !== true) return false;
    const ui = gmgnTaxAllocationIconKind(card);
    if (!ui) return false;
    const kind = robinhoodExclusiveKind(entry);
    if (!kind) return false;
    if (ui === "holder" && kind === "creator") return true;
    if (ui === "creator" && kind === "holder") return true;
    return false;
  }

  /** Tax 已画出分红图标，但 host-fee 仍是 BNB / 缺符号 → 必须重挂 */
  function isGmgnHostFeeDomMismatch(card, entry) {
    if (!isGmgnHost() || !entry || !entry.source_host) return false;
    if ((Number(entry.dividend_bps) || 0) <= 0) return false;
    const taxDiv = extractDividendSymbolFromTaxDom(card);
    if (!taxDiv || taxDiv === "BNB") return false;
    const cur = compactBasketSymbol(entry.dividend_symbol || "");
    const outer = compactBasketSymbol(extractQuoteSymbolFromDom(card) || "");
    if (taxInnerUntrustedAsDividend(taxDiv, outer, entry)) return false;
    const taxLatin = Boolean(taxDiv && !/[\u4e00-\u9fff]/.test(taxDiv));
    const curCjk = Boolean(cur && /[\u4e00-\u9fff]/.test(cur));
    // Tax 已画出拉丁分红图时，中文发射名必须让路（宿主 tooltip 是 AAPLB 却显示 牛来）
    if (taxLatin && (curCjk || !cur || cur === "BNB" || dividendPayoutLooksNative(entry))) {
      return true;
    }
    if (!cur || cur === "BNB" || dividendPayoutLooksNative(entry)) return true;
    return !sameSymbol(cur, taxDiv);
  }

  function enrichEntrySymbolsFromDom(card, entry, expectedTok) {
    if (!entry || !(card instanceof HTMLElement)) return entry;
    const want = String(expectedTok || card.dataset[CARD_MARK] || "").toLowerCase();
    const hrefTok = extractCardHrefToken(card);
    if (hrefTok && want && hrefTok !== want) return entry;
    const domQuote = extractQuoteSymbolFromDom(card);
    let changed = false;
    const out = { ...entry };
    const basketEnriched = enrichBasketFromTaxDom(card, out);
    if (basketEnriched.changed) {
      Object.assign(out, basketEnriched.entry);
      changed = true;
    }
    if (!out.dividend_symbol && out.dividend_bps > 0) {
      const fromTok = symbolFromKnownPayoutAddress(
        out.dividend_token || out.top_payout_token,
        out.__pons_v2 === true ? out : card
      );
      if (fromTok && fromTok !== "BNB" && fromTok !== "WBNB") {
        out.dividend_symbol = fromTok;
        changed = true;
      }
    }
    const divFromTax = extractDividendSymbolFromTaxDom(card);
    if (divFromTax && out.dividend_bps > 0) {
      const cur = compactBasketSymbol(out.dividend_symbol || "");
      const outer = compactBasketSymbol(domQuote || "");
      const selfTok = String(want || out.address || "").toLowerCase();
      const divTok = String(out.dividend_token || out.top_payout_token || "").toLowerCase();
      const selfDiv = Boolean(divTok && selfTok && divTok === selfTok);
      if (selfDiv && outer && sameSymbol(divFromTax, outer)) {
        // Tax 内图其实是底池芯片，不能写进自分红。
      } else {
      const leftoverInner = taxInnerUntrustedAsDividend(divFromTax, outer, out);
      const curCjk = /[\u4e00-\u9fff]/.test(cur);
      const taxLatin = Boolean(divFromTax && !/[\u4e00-\u9fff]/.test(divFromTax));
      // Tax 芯片图标后到：host-fee 常先写成 BNB，必须升级成 QQQB/GMEB；中文名让路给拉丁图
      if (
        !leftoverInner &&
        (!cur ||
          (dividendPayoutLooksNative(out) && divFromTax !== "BNB" && !sameSymbol(divFromTax, cur)) ||
          (curCjk && taxLatin && divFromTax !== "BNB") ||
          (cur &&
            cur !== "BNB" &&
            !sameSymbol(divFromTax, cur) &&
            (!outer || sameSymbol(divFromTax, outer))) ||
          // ≤0.9.18 缓存里剥过的旧名（NVDA / XAUT）升级成 Tax 图上的完整名，否则 mismatch 每轮重挂
          (cur && !sameSymbol(divFromTax, cur) && basketSymbolMatchesDom(divFromTax, cur)))
      ) {
        out.dividend_symbol = divFromTax;
        if (out.top_payout_symbol) {
          const topCur = compactBasketSymbol(out.top_payout_symbol);
          if (!topCur || topCur === "BNB" || sameSymbol(topCur, cur)) {
            out.top_payout_symbol = divFromTax;
          }
        } else {
          out.top_payout_symbol = divFromTax;
        }
        changed = true;
      }
      }
    }
    if (out.__needsChain) {
      const assets = normalizeBasketAssets(out.basket_assets);
      const stockVault = out.is_vault && (out.is_stocks_vault || assets.length >= 2);
      const divStillOpen =
        (Number(out.dividend_bps) || 0) > 0 &&
        dividendSymbolLooksUnresolved(out.dividend_symbol);
      if (
        !divStillOpen &&
        stockVault &&
        basketSymbolsReady(assets) &&
        !basketLikelyTruncated(assets, out)
      ) {
        out.__needsChain = false;
        changed = true;
      }
    }
    const pickedPool = pickStablePoolQuote(out, card);
    if (
      pickedPool &&
      !quoteSymbolLooksNative(pickedPool) &&
      (quoteSymbolLooksNative(out.quote_symbol) || !out.quote_symbol)
    ) {
      out.quote_symbol = pickedPool;
      changed = true;
    }
    if (!out.top_payout_symbol && out.dividend_symbol) {
      out.top_payout_symbol = out.dividend_symbol;
      changed = true;
    }
    return changed ? out : entry;
  }

  function trySeedHostFeeForCard(card, token) {
    const tok = String(token || "").toLowerCase();
    if (!isFeeTargetToken(tok, card) || !pageHookHostFeeReady()) return;
    try {
      window.dispatchEvent(
        new CustomEvent("flap-fee-scan-card", { detail: { token: tok } })
      );
    } catch (_seed) {
      // ignore
    }
  }

  const rhFeeFiberRetryAt = new Map();
  let rhFeeFiberRetryWindowAt = 0;
  let rhFeeFiberRetryWindowN = 0;

  /** Tax 图标与 host-fee 类型对打时，强制 page-hook 再扒一次 fiber（不拆 rhFeeDone 全局跳过）。 */
  function requestRhFeeFiberRetry(token) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok)) return;
    const now = Date.now();
    if (now - (rhFeeFiberRetryAt.get(tok) || 0) < 800) return;
    if (now - rhFeeFiberRetryWindowAt > 1000) {
      rhFeeFiberRetryWindowAt = now;
      rhFeeFiberRetryWindowN = 0;
    }
    if (rhFeeFiberRetryWindowN >= 6) return;
    rhFeeFiberRetryWindowN += 1;
    rhFeeFiberRetryAt.set(tok, now);
    if (rhFeeFiberRetryAt.size > 200) {
      const first = rhFeeFiberRetryAt.keys().next().value;
      if (first) rhFeeFiberRetryAt.delete(first);
    }
    try {
      window.dispatchEvent(
        new CustomEvent("flap-fee-scan-card", {
          detail: { token: tok, force: true }
        })
      );
    } catch (_retry) {
      // ignore
    }
  }

  function getEntryForCard(card, token) {
    const tok = String(token || "").toLowerCase();
    let entry = resolveEntry(tok);
    if (!entry && card instanceof HTMLElement) {
      trySeedHostFeeForCard(card, tok);
      entry = resolveEntry(tok);
    }
    if (entry && card instanceof HTMLElement) {
      const before = entry;
      const enriched = enrichEntrySymbolsFromDom(card, entry, tok);
      if (enriched !== entry) {
        modeCache.set(tok, enriched);
        maybeRepaintAfterEntryEnrich(tok, card, before, enriched);
        entry = enriched;
      }
    }
    return entry;
  }

  function isEntryReadyForDisplay(card, token) {
    const entry = getEntryForCard(card, token);
    if (!entry || isHostFeeEntryPending(entry)) return false;
    if (entry.__pons_v2 === true) return hostFeeAllocationBps(entry) > 0;
    return hostFeeCanSkipModes(entry);
  }

  function isBadgeAccessAllowed() {
    return !licenseEnforcedByServer || licenseAccessGranted;
  }

  function clearBadgeAccessForLicense(reason) {
    requestQueue.clear();
    missingRetryState.clear();
    incompleteModesTimers.forEach((id) => {
      try {
        window.clearTimeout(id);
      } catch (_tm) {
        // ignore
      }
    });
    incompleteModesTimers.clear();
    modeCache.clear();
    abortActiveRequest(reason || "license");
    closeFacWs(reason || "license");
    if (batchTimer) {
      window.clearTimeout(batchTimer);
      batchTimer = null;
    }
    batchActive = false;
    batchStartedAt = 0;
    try {
      document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
        const card = icon.closest(`[${CARD_DATA}]`) || icon.parentElement;
        if (card) removeAllBadgesForCard(card, icon.dataset.feeToken || "");
      });
    } catch (_clr) {
      // ignore
    }
    debugInfo("license:cleared", { reason });
  }

  function noteLicenseDeniedFromApi(errorCode) {
    const wasAllowed = isBadgeAccessAllowed();
    licenseEnforcedByServer = true;
    licenseAccessGranted = false;
    if (wasAllowed) clearBadgeAccessForLicense(`api:${errorCode || "license"}`);
  }

  function apiBaseOrder() {
    if (DEFAULT_API_BASE === API_BASES[0]) return API_BASES.slice();
    return [DEFAULT_API_BASE, ...API_BASES.filter((item) => item !== DEFAULT_API_BASE)];
  }

  async function fetchFlapApi(path, options) {
    const bases = apiBaseOrder();
    let lastErr = null;
    for (let i = 0; i < bases.length; i += 1) {
      const base = bases[i];
      try {
        const res = await fetch(`${base}${path}`, options);
        if (res.status === 403 && i < bases.length - 1) {
          lastErr = new Error("cf-403");
          continue;
        }
        DEFAULT_API_BASE = base;
        return res;
      } catch (err) {
        lastErr = err;
        if (options?.signal?.aborted) throw err;
      }
    }
    if (lastErr) throw lastErr;
    throw new Error("flap-api-unreachable");
  }

  let licenseVerifyRetryN = 0;
  let licenseVerifyRetryTimer = 0;
  /** 授权校验临时失败：5s / 15s / 60s，之后每 5 分钟再验一次（不改当前授权状态）。 */
  function scheduleLicenseReverify(reason) {
    if (licenseVerifyRetryTimer) return;
    const delays = [5000, 15000, 60000, 300000];
    const delayMs = delays[Math.min(licenseVerifyRetryN, delays.length - 1)];
    licenseVerifyRetryN += 1;
    licenseVerifyRetryTimer = window.setTimeout(() => {
      licenseVerifyRetryTimer = 0;
      if (!isExtensionContextValid()) return;
      void refreshLicenseAccessState(`retry:${reason || ""}`);
    }, delayMs);
  }

  async function refreshLicenseAccessState(reason) {
    if (!isExtensionContextValid()) return;
    if (licenseGateProbePromise) return licenseGateProbePromise;
    licenseGateProbePromise = (async () => {
      try {
        const wasAllowed = isBadgeAccessAllowed();
        // 0.9.12：简单请求（见 queryModes），key 放 body。
        const verifyBody = licenseAccessKey
          ? JSON.stringify({ license_key: licenseAccessKey, device_id: licenseDeviceId || "" })
          : "{}";
        const delays = licenseAccessKey ? [0, 400, 1200] : [0];
        let res = null;
        let data = null;
        for (let i = 0; i < delays.length; i += 1) {
          if (delays[i]) {
            await new Promise((resolve) => window.setTimeout(resolve, delays[i]));
          }
          res = await fetchFlapApi(licenseAccessKey ? "/license/verify?lic=1" : "/license/verify", {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=UTF-8" },
            body: verifyBody,
            cache: "no-store"
          });
          data = await res.json().catch(() => null);
          const err = data?.error;
          if (res.ok && data?.ok) break;
          if (
            err &&
            err !== "license_invalid" &&
            err !== "license_check_failed"
          ) {
            break;
          }
        }
        const errCode = String(data?.error || "");
        // 0.9.10：429 / 5xx / CF 403 / 读 KV 失败不是「授权无效」，保持原状态稍后重验。
        // 以前一律当拒绝，整页徽章被清掉，直到改设置才恢复（服务端 /modes 自己也会验授权）。
        const transient =
          !data ||
          res.status === 429 ||
          res.status === 403 ||
          res.status >= 500 ||
          errCode === "license_check_failed" ||
          errCode === "license_store_unavailable" ||
          errCode === "license_device_bind_failed";
        if (!licenseAccessKey) {
          if (transient) {
            scheduleLicenseReverify(reason);
          } else {
            licenseVerifyRetryN = 0;
            licenseEnforcedByServer = data?.enforced === true;
            licenseAccessGranted = !licenseEnforcedByServer;
          }
        } else if (res.ok && data?.ok && data?.valid && data.device_match !== false) {
          licenseVerifyRetryN = 0;
          licenseEnforcedByServer = data?.enforced === true;
          licenseAccessGranted = true;
        } else if (transient) {
          scheduleLicenseReverify(reason);
        } else {
          licenseVerifyRetryN = 0;
          if (data?.enforced === true) licenseEnforcedByServer = true;
          licenseAccessGranted = false;
        }
        const nowAllowed = isBadgeAccessAllowed();
        if (wasAllowed && !nowAllowed) {
          clearBadgeAccessForLicense(reason || "gate");
        } else if (!wasAllowed && nowAllowed) {
          if (requestQueue.size > 0) scheduleBatchFlush({ immediate: true });
          scheduleScan(200, { force: false, immediate: false });
          connectFacWs("license-ok");
        }
        debugInfo("license:gate", {
          reason,
          enforced: licenseEnforcedByServer,
          granted: licenseAccessGranted,
          hasKey: Boolean(licenseAccessKey)
        });
      } catch (_probe) {
        debugInfo("license:gate-probe-failed", { reason });
        scheduleLicenseReverify(reason);
      } finally {
        licenseGateProbePromise = null;
      }
    })();
    return licenseGateProbePromise;
  }

  function cardStillWaitingBadge(tok) {
    const token = String(tok || "").toLowerCase();
    const entry = modeCache.get(token) || resolveEntry(token);
    if (!entry || isFeeLoadingEntry(entry)) return true;
    if (isHostFeeEntryPending(entry)) return true;
    return hostFeeStillNeedsModes(entry);
  }

  function geniusQuoteSymbolFromAddr(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return "";
    return (
      GENIUS_QUOTE_BY_ADDR[a] ||
      catalogTitleForQuoteAddr(a) ||
      (payoutSymbolByAddr.has(a) ? payoutSymbolByAddr.get(a) : "") ||
      ""
    );
  }

  function hostFeeQuoteReady(entry) {
    if (isGeniusFeeEntry(entry)) {
      const qTok = String(entry.quote_token || entry.quote_address || "").toLowerCase();
      if (geniusQuoteSymbolFromAddr(qTok)) return true;
      const qs = formatPoolQuoteSymbol(entry.quote_symbol || "");
      if (qs === "BNB") return true;
      if (qs && qs !== GENIUS_NATIVE_QUOTE && qs !== "WBNB") return true;
      // 0x0 / WBNB / 默认 BNCB：曲线还是 Pancake 要等 /modes 或 mutil qs。
      return false;
    }
    const qTok = String(entry.quote_token || entry.quote_address || "").toLowerCase();
    if (qTok === WBNB_ADDRESS) return true;
    const fromAddr =
      catalogTitleForQuoteAddr(qTok) || symbolFromKnownPayoutAddress(qTok, entry);
    if (fromAddr && !quoteSymbolLooksNative(fromAddr)) return true;
    const qs = String(entry.quote_symbol || "").trim();
    if (qs && !quoteSymbolLooksNative(qs)) {
      if (isRealPoolQuoteSymbol(qs)) return true;
      if (/[\u4e00-\u9fff]/.test(qs)) return true;
      if (/^[A-Za-z0-9]{2,12}$/.test(qs)) return true;
    }
    // 有非零报价地址但还没有展示名（例如另一枚 7777 当底池）：等 /modes，不要只画 💎。
    return false;
  }

  function hostFeePaintComplete(entry) {
    if (!entry || isFeeLoadingEntry(entry)) return false;
    if (hostFeeAllocationBps(entry) <= 0) return false;
    if (!hostFeeQuoteReady(entry)) return false;
    if ((Number(entry.dividend_bps) || 0) > 0) {
      if (
        !String(entry.dividend_symbol || "").trim() &&
        !dividendTokenIsConfirmedWbnb(entry)
      ) {
        return false;
      }
    }
    if (entry.is_stocks_vault && !basketSymbolsReady(entry.basket_assets)) return false;
    return true;
  }

  function hostFeeCanSkipModes(entry) {
    if (!entry || isFeeLoadingEntry(entry)) return false;
    // brew / 已迁移 Four 4444：只用宿主数据，没分配也只画底池，不打 /modes。
    if (
      entry.platform === "brew" ||
      entry.platform === "four_pool" ||
      entry.__poolOnly === true
    ) {
      return true;
    }
    // Flap Hook 代币：链上结果或 GMGN flap_lp_burn 宿主条目都是定案，分配本来就全是 0。
    // 不能落到下面「没分配 = 还要等」：0.9.38 画完 🔥LP 又 ⏳、单币每 0.53s 一次 /modes。
    if (entry.mode === "hook") return true;
    // pons_v2 无 /modes：有分配就画。BSC 仍要求 hostFeePaintComplete。
    if (entry.__pons_v2 === true) {
      return hostFeeAllocationBps(entry) > 0;
    }
    if (isGeniusFeeEntry(entry) && !isGeniusModesSettled(entry)) {
      if (!entry.source_host || !hostFeePaintComplete(entry)) return false;
      if ((Number(entry.gift_bps) || 0) > 0) return true;
      if (!entry.is_vault && (Number(entry.market_bps) || 0) > 0) return true;
      return false;
    }
    if (isGeniusModesSettled(entry)) {
      return hostFeeAllocationBps(entry) > 0 || entry.mode === "unknown";
    }
    if (entry.source_host) {
      // 0.9.33 方案 C：Flap 金库 / 营销宿主条目先画宿主数据（不画 ⏳、不打 /modes），
      // 市值 ≥ $8k（或当前 K 线页）再后台核对一次（noteHostVerifyCandidate）。
      if (hostFlapVaultLike(entry)) return hostVaultPaintable(entry);
      if (hostFeePaintComplete(entry)) return true;
      // 0.9.30：战壕也认零地址原生池（0.9.29 只在搜索里认）。
      return hostZeroQuoteReady(entry);
    }
    if (entry.__needsChain === true) return false;
    if (hostFeeAllocationBps(entry) <= 0) return false;
    // /modes 还没落盘且报价地址不是原生、也没有展示名（另一枚 7777 当底池）→ 继续打。
    if (!hostFeeQuoteReady(entry) && !quoteTokenLooksNative(entry.quote_token || entry.quote_address || "")) {
      return false;
    }
    return true;
  }

  /**
   * Genius 宿主条目（GMGN s_tal / Debot）没有链上创作者收款人：宿主数据照常先画，
   * 但还要 /modes 一次才知道 Dev 拿不拿税（GMGN 的 Dev / 其它 标签不可信）。
   * /modes 回包后条目不再带 source_host，这里自然变 false，不会反复打。
   */
  function geniusHostNeedsRecv(entry) {
    if (!entry || !entry.source_host || !isGeniusFeeEntry(entry)) return false;
    if (isGeniusModesSettled(entry) || geniusCreatorRecvKind(entry)) return false;
    // /modes 已回过包（哪怕被宿主数据挡住没落盘）就不再为收款人重打，防循环。
    const tok = String(entry.address || "").toLowerCase();
    return Boolean(tok) && !geniusRecvAnswered.has(tok);
  }

  function cancelIncompleteModes(token) {
    const tok = String(token || "").toLowerCase();
    const timerId = incompleteModesTimers.get(tok);
    if (!timerId) return;
    try {
      window.clearTimeout(timerId);
    } catch (_clr) {
      // ignore
    }
    incompleteModesTimers.delete(tok);
  }

  function kickHotLaneIfBusy() {
    if (!batchActive || hotLaneActive) return;
    if (!isGmgnHost() && !isDebotHost()) return;
    try {
      void flushHotLane();
    } catch (_hot) {
      // ignore
    }
  }

  function releaseQueuedTokenIfHostFeeReady(token) {
    const tok = String(token || "").toLowerCase();
    const entry =
      modeCache.get(tok) ||
      (isPersistentCacheHit(tok) ? persistentCache.get(tok) : null);
    if (!hostFeeCanSkipModes(entry) || geniusHostNeedsRecv(entry)) return false;
    // 0.9.22：等着软过期重问 / refresh 的币不放（宿主齐套也要问这一次）。
    if (revalidateWanted.has(tok)) return false;
    // 搜索行：只有 GMGN 搜索齐套才放掉；Debot 搜索仍等 /modes。
    if (searchOverlayModesTokens.has(tok)) {
      if (!searchOverlayHostReady(entry)) return false;
      searchOverlayModesTokens.delete(tok);
    }
    requestQueue.delete(tok);
    cancelIncompleteModes(tok);
    return true;
  }

  function isModesQueueToken(tok) {
    const t = String(tok || "").toLowerCase();
    if (isHostOnlyPoolAddr(t)) return false;
    if (suffixMismatchAddrSet.has(t)) return false;
    if (notGeniusAddrSet.has(t) && !TARGET_TOKEN_RE.test(t)) return false;
    return TARGET_TOKEN_RE.test(t) || isGeniusFunToken(t);
  }

  const UNKNOWN_CACHE_MS = 6 * 60 * 60 * 1000;

  function fetchedAtMs(entry) {
    const t = Number(entry && entry.fetched_at) || 0;
    if (t <= 0) return 0;
    return t < 1e12 ? t * 1000 : t;
  }

  /** 上次 /modes 确认这个条目的时间（ms）。没有就退回 fetched_at。 */
  function entryCheckedAtMs(entry) {
    if (!entry) return 0;
    const c = Number(entry.checked_at) || Number(entry.checkedAt) || 0;
    if (c > 0) return c;
    return fetchedAtMs(entry) || Number(entry.fetchedAt) || 0;
  }

  function isEmptyUnknownEntry(entry) {
    if (!entry || entry.mode !== "unknown") return false;
    if (entry.source_host) return false;
    if (hostFeeAllocationBps(entry) > 0) return false;
    return true;
  }

  function unknownRetryCount(token) {
    const st = missingRetryState.get(String(token || "").toLowerCase());
    return Number(st && st.unknownAttempts) || 0;
  }

  function isFreshUnknown(entry, token) {
    if (!entry || entry.mode !== "unknown") return false;
    // host-fee stub：mode=unknown 只是占坑，绝不是 6h 负缓存。
    if (entry.source_host) return false;
    if (isFeeLoadingEntry(entry)) return false;
    if (hostFeeAllocationBps(entry) > 0) return false;
    const tok = String(token || entry.address || "").toLowerCase();
    const n = tok ? unknownRetryCount(tok) : UNKNOWN_RETRY_MAX;
    if (n < UNKNOWN_RETRY_MAX) return false;
    const st = tok ? missingRetryState.get(tok) : null;
    if (st && st.kind === "unknown" && Date.now() < Number(st.retryAt || 0)) {
      return false;
    }
    // 重试用尽后停 /modes；__needsChain 仍允许后续 host-fee 覆盖。
    if (entry.__needsChain === true) return true;
    const at = fetchedAtMs(entry);
    if (!at) return true;
    const src = String(entry.source || "");
    const ttl =
      src === "chain" || src === "upstream" ? UNKNOWN_CACHE_MS : 20 * 1000;
    return Date.now() - at < ttl;
  }

  /** 空 unknown 的重试 / 退避窗口内：不管哪个入口（宿主推送、扫卡、悬浮层）都不打 /modes。 */
  function unknownCooldownActive(token) {
    const st = missingRetryState.get(String(token || "").toLowerCase());
    return Boolean(st && st.kind === "unknown" && Date.now() < Number(st.retryAt || 0));
  }

  function tokenNeedsModesFetch(token) {
    const tok = String(token || "").toLowerCase();
    if (suffixMismatchAddrSet.has(tok)) return false;
    if (unknownCooldownActive(tok)) return false;
    const cached =
      modeCache.get(tok) ||
      (isPersistentCacheHit(tok) ? persistentCache.get(tok) : null);
    if (cached && cached.__pons_v2 === true) return false;
    if (ponsV2AddrSet.has(tok)) return false;
    if (isHostOnlyPoolAddr(tok)) return false;
    if (notGeniusAddrSet.has(tok) && !TARGET_TOKEN_RE.test(tok)) return false;
    // 0.9.22：软过期 / 宿主对不上 / 补问。发出去时（queryModes）就摘掉，不会反复命中。
    if (revalidateWanted.has(tok) && !shouldHideByCustomSuffix(tok)) return true;
    if (isGeniusFunToken(tok)) {
      if (shouldHideByCustomSuffix(tok)) return false;
      if (searchOverlayModesTokens.has(tok)) return !searchOverlayHostReady(cached);
      const gEntry = cached;
      if (!gEntry || isFeeLoadingEntry(gEntry)) return true;
      if (isGeniusModesSettled(gEntry)) return !hostFeeCanSkipModes(gEntry);
      if (isHostFeeEntryPending(gEntry) || isGeniusEmptyUnknown(gEntry)) {
        if (isFreshUnknown(gEntry, tok)) return false;
        return true;
      }
      if (isFreshUnknown(gEntry, tok)) {
        const tax =
          (Number(gEntry.buy_tax_bps) || 0) + (Number(gEntry.sell_tax_bps) || 0);
        if (tax <= 0) return true;
        if (gEntry.platform === "geniusfun" || gEntry.__geniusfun === true) return false;
        return true;
      }
      return !hostFeeCanSkipModes(gEntry) || geniusHostNeedsRecv(gEntry);
    }
    if (!TARGET_TOKEN_RE.test(tok)) return false;
    if (shouldHideByCustomSuffix(tok)) return false;
    if (searchOverlayModesTokens.has(tok)) return !searchOverlayHostReady(cached);
    const entry = cached;
    if (!entry || isFeeLoadingEntry(entry)) return true;
    if (isEmptyUnknownEntry(entry) && unknownRetryCount(tok) < UNKNOWN_RETRY_MAX) {
      return true;
    }
    if (isFreshUnknown(entry, tok)) return false;
    return !hostFeeCanSkipModes(entry);
  }

  /**
   * GMGN 搜索回包（search_v4 / search_v3 的 tax_allocation）已经齐套：直接用宿主数据，不打 /modes。
   * 齐套口径与战壕相同（hostFeeCanSkipModes）：金库、缺底池名 / 分红名、Genius 待收款人仍走 /modes。
   * Debot 搜索仍只认 /modes（0.8.78）。
   */
  function searchOverlayHostReady(entry) {
    if (!entry || entry.source_host !== "gmgn") return false;
    if (isFeeLoadingEntry(entry) || isHostFeeEntryPending(entry)) return false;
    return hostFeeCanSkipModes(entry) && !geniusHostNeedsRecv(entry);
  }

  /**
   * Flap 宿主条目带金库或营销份额：宿主口径可能不准（js-mcp 2026-12-26 抽 452 枚，53 枚「营销」链上其实是 🎁 金库；
   * 金库发什么币、🛡FAC 只有链上有）。0.9.31 起这类币一律等 /modes、画 ⏳，新创建列每枚多等 0.7–1.2s，
   * 而且市值几千刀的新币也全打后端。0.9.33 改成方案 C：先画宿主数据，市值 ≥ $8k 再后台核对（hostVerify）。
   * Four（ffff）没有金库；Flap 纯分红 / 销毁 / 回流不在此列。
   */
  function hostFlapVaultLike(entry) {
    if (!entry || !entry.source_host || entry.platform !== "flap") return false;
    if (entry.__pons_v2 === true || entry.__poolOnly === true || isGeniusFeeEntry(entry)) return false;
    return entry.is_vault === true || (Number(entry.market_bps) || 0) > 0;
  }

  /** 金库 / 营销宿主条目能不能直接画：同普通齐套口径，零地址原生池按 BNB 算（hostZeroQuoteReady 不收金库）。 */
  function hostVaultPaintable(entry) {
    if (hostFeePaintComplete(entry)) return true;
    if (!quoteTokenConfirmedNative(entry.quote_token || entry.quote_address || "")) return false;
    if (!quoteSymbolLooksNative(entry.quote_symbol)) return false;
    return hostFeePaintComplete(Object.assign({}, entry, { quote_token: WBNB_ADDRESS }));
  }

  /** GMGN 宿主 Hook 条目悬浮时补问过链上参数的币（本标签页）。 */
  const hookParamsAsked = new Set();

  /** 方案 C 的后台核对：本标签页已问过的币（token → 首次问的时间），pending / missing 时补问用。 */
  const HOST_VERIFY_MC_MIN_USD = 8000;
  const hostVerifyAsked = new Map();

  /**
   * 画徽章 / 巡检时调用：宿主画出的 Flap 金库 / 营销币，卡片市值 ≥ $8k（或就是当前 K 线页的币）
   * 才问一次 /modes。结果回来照常覆盖宿主条目（含 🎁 发什么币与 🛡FAC）。不画 ⏳。
   */
  function noteHostVerifyCandidate(card, token, entry) {
    const tok = String(token || "").toLowerCase();
    if (!hostFlapVaultLike(entry) || hostVerifyAsked.has(tok)) return;
    if (!isBadgeAccessAllowed()) return;
    const onPage = extractTokenFromUrl() === tok;
    if (!onPage && !(cardMarketCapUsd(card) >= HOST_VERIFY_MC_MIN_USD)) return;
    hostVerifyAsked.set(tok, Date.now());
    while (hostVerifyAsked.size > 2000) hostVerifyAsked.delete(hostVerifyAsked.keys().next().value);
    debugInfo("host-verify:ask", { token: tok, onPage });
    wantRevalidate(tok, false);
  }

  /**
   * 0.9.29：GMGN 搜索回包的原生 BNB 池 Flap/Four 币 quote_address 是零地址（战壕也一样）。
   * hostFeeQuoteReady 只认 WBNB，零地址币全部被送去 /modes（一次搜索 20+ 枚，冷币多等 1–2s）。
   * js-mcp 2026-12-26：163 枚零地址币链上底池 163 枚都是 BNB，所以搜索里零地址按 BNB 算齐套；
   * 金库 / 待查链（__needsChain）/ Genius / pons 照旧走 /modes。
   * 0.9.30：搜索和战壕共用（hostFeeCanSkipModes 里调用）；只认 GMGN 宿主数据（Debot 没抽样核对过）。
   */
  function hostZeroQuoteReady(entry) {
    if (!entry || entry.source_host !== "gmgn") return false;
    if (entry.is_vault || entry.is_stocks_vault || entry.__needsChain === true) return false;
    if (entry.__pons_v2 === true || isGeniusFeeEntry(entry)) return false;
    if (entry.platform !== "flap" && entry.platform !== "four") return false;
    if (!quoteTokenConfirmedNative(entry.quote_token || entry.quote_address || "")) return false;
    if (!quoteSymbolLooksNative(entry.quote_symbol)) return false;
    return hostFeePaintComplete(Object.assign({}, entry, { quote_token: WBNB_ADDRESS }));
  }

  function overlayHasModesResult(entry) {
    if (!entry || isFeeLoadingEntry(entry) || isHostFeeEntryPending(entry)) return false;
    if (entry.source_host) return searchOverlayHostReady(entry);
    return true;
  }

  function overlayModesQueued() {
    if (searchOverlayModesTokens.size === 0) return false;
    for (const token of requestQueue) {
      if (searchOverlayModesTokens.has(token)) return true;
    }
    return false;
  }

  function queueSearchOverlayModes(token, href) {
    const tok = String(token || "").toLowerCase();
    if (isHostOnlyPoolAddr(tok)) return;
    if (suffixMismatchAddrSet.has(tok)) return;
    if (notGeniusAddrSet.has(tok) && !TARGET_TOKEN_RE.test(tok)) return;
    if (
      (!TARGET_TOKEN_RE.test(tok) && !isGeniusFunToken(tok)) ||
      !isExtensionContextValid()
    ) {
      return;
    }
    if (!isBadgeAccessAllowed() || !isAllowedScanChain()) return;
    if (href && !isBscTaxTokenHref(href) && !isGeniusFunToken(tok)) return;
    if (shouldHideByCustomSuffix(tok)) return;
    const cachedHost =
      modeCache.get(tok) || (isPersistentCacheHit(tok) ? persistentCache.get(tok) : null);
    if (searchOverlayHostReady(cachedHost)) {
      searchOverlayModesTokens.delete(tok);
      requestQueue.delete(tok);
      cancelIncompleteModes(tok);
      return;
    }
    if (searchOverlayModesTokens.size >= 48) {
      const oldest = searchOverlayModesTokens.keys().next().value;
      if (oldest) searchOverlayModesTokens.delete(oldest);
    }
    searchOverlayModesTokens.add(tok);
    cancelIncompleteModes(tok);
    // 0.9.29：已在主批 / 热通道途中的不再入队（扫弹层会反复调这里，js-mcp 见同一批币并行发两次）。
    // pending / 失败的由回包后的 deferTokenRetry 重排。
    if (activeBatchTokens.includes(tok) || hotLaneTokens.includes(tok)) return;
    if (!requestQueue.has(tok)) queueToken(tok, { deferFlush: true, forceModes: true });
    scheduleSearchHotKick();
    scheduleBatchFlush({ immediate: true, delayMs: 0 });
  }

  /**
   * 0.9.29：搜索弹层的币已有宿主占位时，Worker 回 pending 后 deferTokenRetry 不管它（防战壕请求风暴），
   * 弹层也不会再扫，于是 🎁 金库币一直停在宿主的 👨🍳 / ⏳（js-mcp：LION、MK 两枚 6666 金库）。
   * 这里只给搜索弹层里的币补问，按 GMGN pending 快表最多 3 次，之后交给扫卡。
   */
  // 0.9.33：后台核对（hostVerifyAsked）的金库 / 营销币回 pending / missing 同样补问（宿主徽章已画，不画 ⏳）。
  const hostPendingRetries = new Map();
  function retryHostEntryPending(token) {
    const tok = String(token || "").toLowerCase();
    if (!tok) return;
    const search = searchOverlayModesTokens.has(tok);
    const verify = hostVerifyAsked.has(tok);
    if (!search && !verify) return;
    const n = (hostPendingRetries.get(tok) || 0) + 1;
    if (n > GMGN_PENDING_RETRY_EARLY_MS.length) return;
    hostPendingRetries.set(tok, n);
    if (hostPendingRetries.size > 600) {
      hostPendingRetries.delete(hostPendingRetries.keys().next().value);
    }
    window.setTimeout(() => {
      // 后台核对：宿主条目已可直接画（tokenNeedsModesFetch 为 false），链上结果还没落地就再问一次。
      if (verify && !search) {
        const cur = modeCache.get(tok);
        if (cur && cur.source_host) wantRevalidate(tok, false);
        return;
      }
      if (!tokenNeedsModesFetch(tok)) return;
      if (searchOverlayModesTokens.has(tok)) queueSearchOverlayModes(tok);
      else if (!requestQueue.has(tok)) queueToken(tok, { forceModes: true });
    }, GMGN_PENDING_RETRY_EARLY_MS[n - 1]);
  }

  // 0.9.29：一次搜索回包会逐枚调 queueSearchOverlayModes。热通道同步就发，
  // 逐枚 kick 会让第一枚单独成批、其余再等它回来（js-mcp：先发 1 枚、再发 34 枚）。
  // 同一轮任务里只在末尾 kick 一次。
  let searchHotKickTimer = 0;
  function scheduleSearchHotKick() {
    if (searchHotKickTimer) return;
    searchHotKickTimer = window.setTimeout(() => {
      searchHotKickTimer = 0;
      kickHotLaneIfBusy();
    }, 0);
  }

  /** search_v3 / Debot search 回包即入队，与结果行 DOM 并行。 */
  function prefetchSearchOverlayModes(tokens) {
    if (!Array.isArray(tokens) || !tokens.length) return;
    if (!isExtensionContextValid() || !isTabVisible()) return;
    if (!isBadgeAccessAllowed() || !isAllowedScanChain()) return;
    let n = 0;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = String(tokens[i] || "").toLowerCase();
      if (!TARGET_TOKEN_RE.test(tok) && !isGeniusFunToken(tok)) continue;
      const entry =
        modeCache.get(tok) ||
        (isPersistentCacheHit(tok) ? persistentCache.get(tok) : null);
      if (overlayHasModesResult(entry)) continue;
      queueSearchOverlayModes(tok);
      n += 1;
      if (n >= OVERLAY_MAX_CARDS) break;
    }
  }

  function forceModesForWaitingToken(tok) {
    const token = String(tok || "").toLowerCase();
    if (ponsV2AddrSet.has(token) || isHostOnlyPoolAddr(token)) {
      return;
    }
    if (notGeniusAddrSet.has(token) && !TARGET_TOKEN_RE.test(token)) return;
    if (
      (!TARGET_TOKEN_RE.test(token) && !isGeniusFunToken(token)) ||
      !isExtensionContextValid()
    ) {
      return;
    }
    if (!isBadgeAccessAllowed() || !isAllowedScanChain()) return;
    if (releaseQueuedTokenIfHostFeeReady(token)) return;
    if (!tokenNeedsModesFetch(token)) return;
    if (!cardStillWaitingBadge(token)) return;
    if (searchOverlayModesTokens.has(token) || overlayModesQueued()) {
      queueSearchOverlayModes(token);
      return;
    }
    if (!requestQueue.has(token)) {
      queueToken(token, { deferFlush: true });
    }
    kickHotLaneIfBusy();
    // Genius 绝不能 1 条 delayMs:0 立刷（js-mcp：整列变成串行 wait_chain，pending_map≈40）。
    if (isGeniusFunToken(token)) {
      maybeFlushRequestQueue("genius-force");
      return;
    }
    scheduleBatchFlush({ immediate: true, delayMs: 0 });
  }

  function scheduleIncompleteModes(tok) {
    const token = String(tok || "").toLowerCase();
    if (ponsV2AddrSet.has(token) || isHostOnlyPoolAddr(token)) {
      return;
    }
    if (notGeniusAddrSet.has(token) && !TARGET_TOKEN_RE.test(token)) return;
    if (
      (!TARGET_TOKEN_RE.test(token) && !isGeniusFunToken(token)) ||
      incompleteModesTimers.has(token)
    ) {
      return;
    }
    if (!isBadgeAccessAllowed() || !isAllowedScanChain()) return;
    if (releaseQueuedTokenIfHostFeeReady(token)) return;
    if (!tokenNeedsModesFetch(token)) return;
    if (incompleteModesTimers.size >= 48) {
      const oldest = incompleteModesTimers.keys().next().value;
      if (oldest) {
        try {
          window.clearTimeout(incompleteModesTimers.get(oldest));
        } catch (_old) {
          // ignore
        }
        incompleteModesTimers.delete(oldest);
      }
    }
    const delayMs = isGeniusFunToken(token) ? 80 : HOST_FEE_INCOMPLETE_DELAY_MS;
    const timerId = window.setTimeout(() => {
      incompleteModesTimers.delete(token);
      forceModesForWaitingToken(token);
    }, delayMs);
    incompleteModesTimers.set(token, timerId);
  }

  function paintLoadingBadgeAndQueue(card, token, options = {}) {
    const tok = String(token || "").toLowerCase();
    if (!(card instanceof HTMLElement) || !isFeeTargetToken(tok, card)) return false;
    if (!isBadgeAccessAllowed()) return false;
    if (shouldDeferGmgnTrenchResizeWork()) return false;
    // 钱包追踪 / 顶 ticker / 搜索「钱包」区：禁止任何徽章
    if (isBadgeMountForbidden(card)) {
      wipeForbiddenMountBadges(card, true);
      return false;
    }
    // 行身份必须就是 tok，否则禁止画任何东西（包括 ⏳）
    const idCa = extractCardHrefToken(card);
    if (idCa && idCa !== tok) {
      enforceIdentityOnCard(card);
      return false;
    }
    // GMGN 新行：href 偶发晚一帧 — short 已是 7777/ffff 时仍允许 ⏳（与 7777 同权，避免 ffff 空白数秒）
    if (!idCa) {
      const short = findCardShortAddress(card);
      if (!short || !tokenMatchesShort(tok, short)) {
        scheduleIncompleteModes(tok);
        return false;
      }
    }
    if (isHostOnlyPoolAddr(tok)) {
      const hostEntry = getEntryForCard(card, tok);
      if (
        hostEntry &&
        !isFeeLoadingEntry(hostEntry) &&
        (String(hostEntry.quote_symbol || "").trim() ||
          hostFeeAllocationBps(hostEntry) > 0 ||
          hostEntry.platform === "flap_cas20")
      ) {
        return paintListCardFromCacheFast(card, tok, hostEntry);
      }
      try {
        const keep = card.querySelector(`[${ICON_DATA}="1"]`);
        if (keep instanceof HTMLElement && keep.dataset.feeLoading === "1") keep.remove();
      } catch (_pool) {
        // ignore
      }
      return false;
    }
    // Robinhood 没有 /modes：有 host-fee 就画真徽章，绝不 ⏳。
    // 税币 7777/8888/ffff 即使人在 RH K 线侧栏，仍要 /modes，不能当 pons。
    const hrefNow = readCardTokenHref(card);
    const rhNoModes =
      isRobinhoodTokenRouteHref(hrefNow) ||
      (pageUrlIsRobinhoodToken() &&
        !isBscTokenRouteHref(hrefNow) &&
        !TARGET_TOKEN_RE.test(tok));
    if (rhNoModes) {
      trySeedHostFeeForCard(card, tok);
      const rhEntry = getEntryForCard(card, tok);
      if (rhEntry && !isFeeLoadingEntry(rhEntry) && hostFeeAllocationBps(rhEntry) > 0) {
        return paintListCardFromCacheFast(card, tok, rhEntry);
      }
      try {
        const keep = card.querySelector(`[${ICON_DATA}="1"]`);
        if (keep instanceof HTMLElement && keep.dataset.feeLoading === "1") {
          keep.remove();
        }
      } catch (_rh) {
        // ignore
      }
      return false;
    }
    // 有正式缓存时绝不画 ⏳（调用方应走真徽章路径；未稳定仍算待加载）
    if (isEntryReadyForDisplay(card, tok)) return false;
    try {
      const keep = card.querySelector(`[${ICON_DATA}="1"]`);
      if (!(keep instanceof HTMLElement)) enforceIdentityOnCard(card);
    } catch (_id) {
      // ignore
    }
    try {
      card.dataset[CARD_MARK] = tok;
      card.setAttribute(CARD_DATA, tok);
    } catch (_err) {
      // ignore
    }
    if (options.searchOverlay === true) {
      const href = readCardTokenHref(card);
      if (href && !isBscTaxTokenHref(href) && !isGeniusFunToken(tok)) return false;
      queueSearchOverlayModes(tok, href);
    } else if (isGeniusFunToken(tok)) {
      rememberGeniusFunAddr(tok);
      queueToken(tok, { forceModes: true, deferFlush: true });
      if (options.deferFlush !== true) {
        maybeFlushRequestQueue("genius-detect");
      }
    } else {
      scheduleIncompleteModes(tok);
    }
    try {
      const existing = card.querySelector(`[${ICON_DATA}="1"]`);
      if (
        existing &&
        existing.dataset.feeToken === tok &&
        existing.dataset.feeLoading === "1"
      ) {
        return true;
      }
      if (existing) {
        try {
          applyBadgeUi(
            existing,
            computeBadgePresentation(FEE_LOADING_ENTRY, "", tok),
            tok
          );
        } catch (_ui) {
          // ignore
        }
        return true;
      }
    } catch (_e2) {
      // ignore
    }
    return renderMode(card, tok, FEE_LOADING_ENTRY) === true;
  }

  /**
   * K 线多栏：左侧战壕列（新创建/已开盘）几何门禁。
   * 排除右侧 K 线主区与顶栏，避免把图表区 href 当列表卡快补。
   */
  function isGmgnTokenTrenchSidebarEl(el) {
    if (!(el instanceof HTMLElement) || !isGmgnTokenPage()) return false;
    // 列容器认不出时，卡片自带的 data-trenches-token-page（NewCreations / Completed…）也算战壕卡。
    if (
      !el.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR) &&
      !el.closest?.("[data-trenches-token-page]")
    ) {
      return false;
    }
    if (isGmgnHeaderMarkedCard(el) || isGmgnTokenHeaderCard(el)) return false;
    if (el.closest?.(`[${ICON_DATA}="1"][data-fee-header="1"]`)) return false;
    return true;
  }

  /** K 线侧栏还有未画的 7777/8888/ffff TokenItem（刷新后顶栏先就绪时不能改 light-scan）。 */
  let unpaintedSidebarCache = { at: 0, val: false };
  function hasUnpaintedGmgnSidebarTargets() {
    if (!isGmgnHost() || !isGmgnTokenPage()) return false;
    const now = Date.now();
    if (now - unpaintedSidebarCache.at < 400) return unpaintedSidebarCache.val;
    try {
      const roots = document.querySelectorAll(GMGN_FIXED_TRENCH_ROOT_SELECTOR);
      const hrefSel =
        "[href*='/bsc/token/'][href*='7777'], [href*='/bsc/token/'][href*='8888'], " +
        "[href*='/bsc/token/'][href*='ffff'], [href*='/bsc/token/'][href*='4444'], " +
        "[href*='/token/'][href*='7777'], [href*='/token/'][href*='8888'], " +
        "[href*='/token/'][href*='ffff'], [href*='/token/'][href*='4444']";
      let sawRoot = false;
      let sawCard = false;
      let sawViewportTarget = false;
      for (let ri = 0; ri < roots.length; ri += 1) {
        const root = roots[ri];
        if (!(root instanceof HTMLElement)) continue;
        sawRoot = true;
        const cards = root.querySelectorAll(
          GMGN_TOKEN_ITEM_SELECTOR
        );
        const lim = Math.min(cards.length, 18);
        for (let i = 0; i < lim; i += 1) {
          const card = cards[i];
          if (!(card instanceof HTMLElement)) continue;
          sawCard = true;
          const r = card.getBoundingClientRect();
          if (r.width < 180 || r.height < 56 || r.bottom < 80 || r.top > window.innerHeight) {
            continue;
          }
          const href = card.getAttribute("href") || "";
          if (!isFeeTargetToken(extractAnyToken(href) || "", card)) {
            const inner = card.querySelector(hrefSel);
            const h2 = inner ? inner.getAttribute("href") || "" : "";
            if (!isFeeTargetToken(extractAnyToken(h2) || "", card)) continue;
          }
          sawViewportTarget = true;
          if (!card.querySelector(`[${ICON_DATA}="1"]`)) {
            unpaintedSidebarCache = { at: now, val: true };
            return true;
          }
        }
      }
      if (sawRoot && (!sawCard || !sawViewportTarget)) {
        unpaintedSidebarCache = { at: now, val: true };
        return true;
      }
    } catch (_err) {
      return false;
    }
    unpaintedSidebarCache = { at: now, val: false };
    return false;
  }

  function isNearGmgnTokenTrenchViewport(el) {
    if (!(el instanceof HTMLElement)) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    return (
      rect.bottom >= -GMGN_TOKEN_TRENCH_VIEWPORT_PAD_TOP &&
      rect.top <= window.innerHeight + GMGN_TOKEN_TRENCH_VIEWPORT_PAD_Y
    );
  }

  /**
   * GMGN 视口未画 TARGET（7777/8888/ffff）快补：不占主扫 budget。
   * 根因：稳态每轮只 touch 12 卡，瞬间 7777 占满预算时 ffff 要等数轮（数秒）才进 needWork。
   * ffff 与 7777 必须同权 — 本函数按 TokenItem href 扫，不偏后缀。
   * 0.7.5：K 线 token 页也跑侧栏（禁图表主区），修下滑已开盘几十秒无徽章。
   */
  function paintUnpaintedTargetViewportQuick(reason, rootHint = null, bypassGap = false) {
    if (!isGmgnHost()) return 0;
    if (!isExtensionContextValid() || !isTabVisible()) return 0;
    if (!isAllowedScanChain()) return 0;
    const tokenPage = isGmgnTokenPage() || isTokenDetailRoute();
    // K 线侧栏与首页战壕一样要补画；进 K 线过渡只挡首页整列扫描，不挡侧栏。
    if (isTokenEnterTransitionActive() && !tokenPage) return 0;
    if (shouldDeferGmgnTrenchResizeWork()) return 0;
    if (!bypassGap && isGmgnScrollCooling()) return 0;
    const now = Date.now();
    if (!bypassGap && now - lastViewportQuickAt < GMGN_VIEWPORT_QUICK_MIN_GAP_MS) return 0;
    lastViewportQuickAt = now;
    let painted = 0;
    let queued = 0;
    const cap = tokenPage ? 16 : 10;
    const t0 = performance.now();
    const msCap = tokenPage ? 24 : 12;
    try {
      const hrefSelector =
        '[href*="/bsc/token/"][href*="0x"], [href*="/robinhood/token/"][href*="0x"]';
      const itemSelector =
        '[href*="/bsc/token/"][href*="0x"], [href*="/robinhood/token/"][href*="0x"]';
      const items = [];
      const seen = new Set();
      const seenCards = new Set();
      const roots =
        rootHint instanceof HTMLElement && rootHint.isConnected
          ? [rootHint]
          : tokenPage
            ? Array.from(document.querySelectorAll(GMGN_FIXED_TRENCH_ROOT_SELECTOR)).filter(
                (root) => {
                  if (!(root instanceof HTMLElement) || !root.isConnected) return false;
                  const r = root.getBoundingClientRect();
                  return (
                    r.width >= 180 &&
                    r.height >= 120 &&
                    r.bottom > 0 &&
                    r.top < window.innerHeight
                  );
                }
              )
            : getScanRoots();
      const fixedTrenchRoot = rootHint instanceof HTMLElement
        ? rootHint.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
          ? rootHint
          : rootHint.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
        : null;
      if (tokenPage && !fixedTrenchRoot) {
        const buckets = roots.map((root) =>
          Array.from(root.querySelectorAll?.(itemSelector) || []).filter((el) => {
            if (!(el instanceof HTMLElement)) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 180 && r.height >= 56 && r.bottom > 0 && r.top < window.innerHeight + 80;
          })
        );
        const unpainted = [];
        const paintedCards = [];
        const maxRows = Math.max(0, ...buckets.map((b) => b.length));
        for (let row = 0; row < maxRows; row += 1) {
          for (let b = 0; b < buckets.length; b += 1) {
            const el = buckets[b][row];
            if (!el || seen.has(el)) continue;
            seen.add(el);
            if (el.querySelector?.(`[${ICON_DATA}="1"]`)) paintedCards.push(el);
            else unpainted.push(el);
          }
        }
        items.push(...unpainted, ...paintedCards);
      } else {
        const itemCap = tokenPage ? 100 : 80;
        for (const root of roots) {
          if (!(root instanceof HTMLElement) || !root.isConnected) continue;
          if (root.matches?.(hrefSelector) && !seen.has(root)) {
            seen.add(root);
            items.push(root);
          }
          const nested = root.querySelectorAll(hrefSelector);
          for (let i = 0; i < nested.length && items.length < itemCap; i += 1) {
            const item = nested[i];
            if (seen.has(item)) continue;
            seen.add(item);
            items.push(item);
          }
          if (items.length >= itemCap) break;
        }
      }
      for (let i = 0; i < items.length; i += 1) {
        if (painted + queued >= cap) break;
        if (performance.now() - t0 > msCap) break;
        const el = items[i];
        if (!(el instanceof HTMLElement)) continue;
        let card = el;
        if (fixedTrenchRoot instanceof HTMLElement) {
          card = quickClimbCardFromTokenLink(el) || climbGmgnListCard(el);
          if (!(card instanceof HTMLElement) || !fixedTrenchRoot.contains(card)) continue;
          if (!isNearViewport(card, false)) continue;
        } else if (tokenPage) {
          // K 线战壕常把 href 放在卡片内的短地址行（高度约 16px）。
          // 先爬到真实卡片，再做侧栏和视口门禁，否则下滑后的卡会被永久跳过。
          if (!isGmgnTokenTrenchSidebarEl(card)) {
            card = quickClimbCardFromTokenLink(el) || climbGmgnListCard(el);
          }
          if (!isGmgnTokenTrenchSidebarEl(card)) continue;
          if (!isNearGmgnTokenTrenchViewport(card)) continue;
        } else if (!isNearViewport(el, false)) {
          continue;
        }
        if (!(card instanceof HTMLElement) || seenCards.has(card)) continue;
        seenCards.add(card);
        if (!(fixedTrenchRoot instanceof HTMLElement) && isBadgeMountForbidden(card)) {
          wipeForbiddenMountBadges(card, true);
          continue;
        }
        const raw =
          el.getAttribute("href") ||
          card.getAttribute("href") ||
          card.querySelector?.("[href]")?.getAttribute("href") ||
          "";
        const ca = extractAnyToken(raw);
        if (!ca || !isFeeTargetToken(ca, card)) continue;
        // 已有正确徽章才跳过；🪙BNCB 预览 / ⏳ 必须让 /modes 的 🎁 盖上去。
        try {
          const good = findLocalBadgeForCard(card, ca);
          if (good instanceof HTMLElement && isGmgnTrenchMisplacedBadge(card, good)) {
            removeAllBadgesForCard(card, ca);
          } else if (
            good instanceof HTMLElement &&
            document.contains(good) &&
            good.dataset.feeToken === ca
          ) {
            const ent = getEntryForCard(card, ca) || resolveEntry(ca);
            const previewOnly =
              good.dataset.feeLoading === "1" ||
              (ent && (isHostFeeEntryPending(ent) || hostFeeStillNeedsModes(ent)));
            if (!previewOnly) continue;
          }
        } catch (_q) {
          // ignore
        }
        // 错徽章（邻行 7777 残留）先拆
        try {
          const bad = findLocalBadgeForCard(card);
          if (
            bad instanceof HTMLElement &&
            bad.dataset.feeToken &&
            bad.dataset.feeToken !== ca
          ) {
            removeAllBadgesForCard(card, bad.dataset.feeToken);
          }
        } catch (_b) {
          // ignore
        }
        const entry = getEntryForCard(card, ca);
        if (entry && !isFeeLoadingEntry(entry)) {
          try {
            card.dataset[CARD_MARK] = ca;
            card.setAttribute(CARD_DATA, ca);
          } catch (_m) {
            // ignore
          }
          if (
            paintListCardFromCacheFast(card, ca, entry) ||
            renderMode(card, ca, entry)
          ) {
            painted += 1;
          }
        } else if (paintLoadingBadgeAndQueue(card, ca)) {
          painted += 1;
          queued += 1;
        } else {
          queueToken(ca);
          queued += 1;
        }
      }
    } catch (_err) {
      // ignore
    }
    if (queued > 0) maybeFlushRequestQueue(reason || "viewport-target-quick");
    if (painted > 0 || queued > 0) {
      debugInfo("viewport-target-quick", {
        reason: reason || "",
        tokenPage,
        painted,
        queued,
        ms: Math.round(performance.now() - t0)
      });
    }
    return painted;
  }

  /** K 线内嵌战壕：与首页新卡同一套快补，不跟顶栏 settled / 4s enter freeze。 */
  let lastEmbeddedTrenchKickAt = 0;
  function kickEmbeddedTrenchBadges(reason) {
    if (!isTokenDetailRoute()) return;
    if (!isExtensionContextValid() || !isTabVisible()) return;
    if (!isAllowedScanChain()) return;
    const now = Date.now();
    const why = String(reason || "");
    if (why.includes("guardian") && now - lastEmbeddedTrenchKickAt < 800) return;
    lastEmbeddedTrenchKickAt = now;
    unpaintedSidebarCache = { at: 0, val: false };
    try {
      ensureDocumentObserver();
    } catch (_obs) {
      // ignore
    }
    try {
      if (isGmgnHost()) {
        paintUnpaintedTargetViewportQuick(reason || "token-trench", null, true);
      } else if (isDebotHost()) {
        paintDebotUnpaintedViewportQuick(reason || "token-trench", null, true);
      }
    } catch (_paint) {
      // ignore
    }
  }

  const TIP_I18N = {
    zh: {
      taxAlloc: "税收分配",
      buySell: "买卖税",
      basket: "币股分红资产",
      pool: "底池",
      token: "合约",
      emptyBasket: "暂无篮子成分",
      moreAssets: "全部成分",
      holder: "持有人分红",
      creator: "创作者",
      gift: "金库",
      burn: "销毁",
      lp: "回流 LP",
      giggle: "Giggle 慈善",
      binance: "Binance 慈善",
      platform: "平台",
      creatorDev: "Dev（发币人）",
      creatorOther: "创作者（非发币人地址）",
      platformInclCreator: "平台（含创作者份额，Dev 不拿税）",
      flapPlatform: "Flap 平台",
      thirdPartyTool: "第三方工具",
      facPass: "通过 Flap 安心认证",
      standard: "代币标准",
      cas20Desc: "CAS20（BEP-702 原生代币）· 无代币税",
      hookMech: "Hook 机制",
      hookLpBurn: "LP-BURN · 无代币税",
      hookUnknown: "未识别的 Hook · 无代币税",
      hookFee: "Hook 买卖手续费",
      hookAfterGrad: "毕业后开始收取",
      hookProtocol: "协议分成",
      hookBurn: "销毁池内代币",
      hookCompound: "手续费复投 LP",
      every: "每",
      hourUnit: " 小时",
      minuteUnit: " 分钟",
      secondUnit: " 秒"
    },
    en: {
      taxAlloc: "Tax allocation",
      buySell: "Buy / sell tax",
      basket: "Equity basket",
      pool: "Pool",
      token: "Token",
      emptyBasket: "No basket assets",
      moreAssets: "All assets",
      holder: "Holder",
      creator: "Creator",
      gift: "Vault",
      burn: "Burn",
      lp: "LP",
      giggle: "Giggle charity",
      binance: "Binance charity",
      platform: "Platform",
      creatorDev: "Dev (launcher)",
      creatorOther: "Creator (not the launcher)",
      platformInclCreator: "Platform (incl. creator share, no Dev tax)",
      flapPlatform: "Flap Platform",
      thirdPartyTool: "Third-party tool",
      facPass: "Passed Flap Assurance Check",
      standard: "Token standard",
      cas20Desc: "CAS20 (BEP-702 native token) · no token tax",
      hookMech: "Hook mechanism",
      hookLpBurn: "LP-BURN · no token tax",
      hookUnknown: "Unrecognized hook · no token tax",
      hookFee: "Hook buy / sell fee",
      hookAfterGrad: "Starts after graduation",
      hookProtocol: "Protocol share",
      hookBurn: "Pool token burn",
      hookCompound: "Fee reinvested to LP",
      every: "every",
      hourUnit: "h",
      minuteUnit: "m",
      secondUnit: "s"
    }
  };

  const siteStrategy = createSiteStrategy();
  if (!siteStrategy) return;

  /** 「🎁 其实给钱包」：token → { v, at }（分配税收金库 / Split Vault；/modes 没有这个信息）。落 hostFacts 缓存。 */
  const vaultToWalletByToken = new Map();

  /**
   * token → GMGN「第三方工具」收款地址（0xdd80…7777 的 0x7eaf…4837）。份额已在 page-hook 并回分红，
   * 这里只给悬浮窗显示「🧰 第三方工具 0x7e…4837 0%」（对齐 GMGN 页面）。只在内存。
   */
  const thirdPartyToolByToken = new Map();
  function rememberThirdPartyTool(token, raw) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{36}(8888|7777)$/.test(tok) || !raw) return;
    const addrs = Array.isArray(raw.third_party_tool_addrs)
      ? raw.third_party_tool_addrs
          .map((a) => String(a || "").toLowerCase())
          .filter((a) => /^0x[a-f0-9]{40}$/.test(a))
          .slice(0, 2)
      : [];
    if (addrs.length) boundedMapSet(thirdPartyToolByToken, tok, addrs);
    // 带收款方的完整记录里没有工具 → 确定没有；半包不动。
    else if (raw.flap_cut_known === true) thirdPartyToolByToken.delete(tok);
  }

  /** token → GMGN s_tal 里的 Flap 平台抽成 bps（占总税）。只给悬浮窗还原总税口径用。 */
  const flapPlatformCutByToken = new Map();
  const FLAP_PLATFORM_CUT_MAX = 2000;
  /**
   * 写入 Flap 平台份额。known=true 表示这包数据能确定（带收款方 / HTTP 完整记录）：
   * bps>0 记份额，bps=0 记「确定没有」。值变了立刻回写浏览器缓存；值没变但缓存超过
   * HOST_FACT_REFRESH_MS 也刷新时间，避免每条推送都写 storage。
   */
  function rememberFlapPlatformCut(token, bps, known = true) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok)) return;
    const n = Math.round(Number(bps) || 0);
    const now = Date.now();
    if (n > 0 && n < 10000) {
      const same = flapPlatformCutByToken.get(tok) === n;
      if (same && now - (flapCutSeenAt.get(tok) || 0) < HOST_FACT_REFRESH_MS) return;
      boundedMapSet(flapPlatformCutByToken, tok, n);
      boundedMapSet(flapCutSeenAt, tok, now);
      flapCutNoneAt.delete(tok);
    } else if (n === 0 && known === true) {
      const prev = flapCutNoneAt.get(tok) || 0;
      if (!flapPlatformCutByToken.has(tok) && now - prev < HOST_FACT_REFRESH_MS) return;
      flapPlatformCutByToken.delete(tok);
      flapCutSeenAt.delete(tok);
      boundedMapSet(flapCutNoneAt, tok, now);
    } else {
      return;
    }
    flapCutFailAt.delete(tok);
    flapCutStoreDirty = true;
    saveFlapCutStoreSoon();
  }

  /** 写入「🎁 其实给钱包」。只收确定的 true / false，null（这包没带）不动缓存。 */
  function rememberVaultToWallet(token, v) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok) || typeof v !== "boolean") return false;
    const now = Date.now();
    const prev = vaultToWalletByToken.get(tok);
    if (prev && prev.v === v && now - prev.at < HOST_FACT_REFRESH_MS) return false;
    boundedMapSet(vaultToWalletByToken, tok, { v, at: now });
    flapCutStoreDirty = true;
    saveFlapCutStoreSoon();
    return !prev || prev.v !== v;
  }

  function isVaultToWallet(token) {
    const row = vaultToWalletByToken.get(String(token || "").toLowerCase());
    return Boolean(row && row.v === true && Date.now() - row.at < HOST_FACT_TTL_MS);
  }

  /**
   * token → 宿主显示的税率 bps（GMGN 卡片 Tax）。/modes 带上 tax_hints：
   * 链上负缓存（空 unknown、税 0）与宿主「有税」矛盾时，Worker/后端才会提前重查。
   */
  const hostTaxHintByToken = new Map();
  function rememberHostTaxHint(token, buy, sell) {
    const n = Math.max(Number(buy) || 0, Number(sell) || 0);
    if (!token || !(n > 0)) return;
    if (hostTaxHintByToken.get(token) === n) return;
    hostTaxHintByToken.delete(token);
    hostTaxHintByToken.set(token, n);
    if (hostTaxHintByToken.size > FLAP_PLATFORM_CUT_MAX) {
      hostTaxHintByToken.delete(hostTaxHintByToken.keys().next().value);
    }
  }
  function modesTaxHints(tokens) {
    const out = {};
    for (let i = 0; i < tokens.length; i += 1) {
      const n = hostTaxHintByToken.get(tokens[i]);
      if (n > 0) out[tokens[i]] = n;
    }
    return out;
  }

  /**
   * 悬浮补查 Flap 平台份额（GMGN 战壕「新创建」推送不带 marketing_recipients）。
   * 只在用户悬浮某个 Flap 币、且宿主推送 / 被动 XHR / 缓存里都没有它的份额时，问一次 token_fee_info。
   * 缓存（chrome.storage，刷新页面不丢）：
   *   有平台份额 → 7 天；确认没有 → 6 小时（份额发币时就定了，基本不会变）
   *   请求失败 → 2 分钟内不重试；429 → 全局停 60 秒
   *   同一个币请求中不重复发
   */
  // 宿主事实统一缓存：{ [ca]: { c?, ca?, n?, w?, wa? } }
  //   c=平台份额 bps，ca=写入时间；n=确定没有平台份额的时间；w=🎁 其实给钱包(1/0)，wa=写入时间
  const FLAP_CUT_STORE_KEY = "flapFeeInfo.hostFacts.v1";
  const FLAP_CUT_LEGACY_KEY = "flapFeeInfo.flapPlatformCut.v1";
  const HOST_FACT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const HOST_FACT_REFRESH_MS = 12 * 60 * 60 * 1000;
  const FLAP_CUT_HAVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const FLAP_CUT_NONE_TTL_MS = 6 * 60 * 60 * 1000;
  const FLAP_CUT_FAIL_RETRY_MS = 2 * 60 * 1000;
  const FLAP_CUT_429_BACKOFF_MS = 60 * 1000;
  /** token → 确认没有平台份额的时间 */
  const flapCutNoneAt = new Map();
  /** token → 最近一次失败时间（只在内存） */
  const flapCutFailAt = new Map();
  /** token → 份额写入时间（落盘用） */
  const flapCutSeenAt = new Map();
  const flapCutInflight = new Set();
  let flapCut429Until = 0;
  let flapCutStoreDirty = false;
  let flapCutStoreTimer = 0;
  /** @type {Promise<void> | null} */
  let flapCutStoreReady = null;

  function boundedMapSet(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > FLAP_PLATFORM_CUT_MAX) map.delete(map.keys().next().value);
  }

  function loadFlapCutStore() {
    if (flapCutStoreReady) return flapCutStoreReady;
    flapCutStoreReady = new Promise((resolve) => {
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) return resolve();
      chrome.storage.local.get([FLAP_CUT_STORE_KEY, FLAP_CUT_LEGACY_KEY], (items) => {
        if (chrome.runtime?.lastError) return resolve();
        const now = Date.now();
        const facts = items && items[FLAP_CUT_STORE_KEY];
        if (facts && typeof facts === "object") {
          for (const [token, row] of Object.entries(facts)) {
            if (!row || typeof row !== "object" || !/^0x[a-f0-9]{40}$/.test(token)) continue;
            const c = Math.round(Number(row.c) || 0);
            const cAt = Number(row.ca) || 0;
            const nAt = Number(row.n) || 0;
            // 内存里已有更新的数据（读缓存期间推送先到）就不盖
            if (c > 0 && c < 10000 && now - cAt < FLAP_CUT_HAVE_TTL_MS) {
              if (!flapPlatformCutByToken.has(token) && !flapCutNoneAt.has(token)) {
                boundedMapSet(flapPlatformCutByToken, token, c);
                boundedMapSet(flapCutSeenAt, token, cAt);
              }
            } else if (nAt && now - nAt < FLAP_CUT_NONE_TTL_MS) {
              if (!flapPlatformCutByToken.has(token) && !flapCutNoneAt.has(token)) {
                boundedMapSet(flapCutNoneAt, token, nAt);
              }
            }
            const wAt = Number(row.wa) || 0;
            if ((row.w === 1 || row.w === 0) && now - wAt < HOST_FACT_TTL_MS) {
              if (!vaultToWalletByToken.has(token)) {
                boundedMapSet(vaultToWalletByToken, token, { v: row.w === 1, at: wAt });
              }
            }
          }
        }
        const raw = items && items[FLAP_CUT_LEGACY_KEY];
        if (raw && typeof raw === "object") {
          flapCutStoreDirty = true;
          try {
            chrome.storage.local.remove(FLAP_CUT_LEGACY_KEY, () => void chrome.runtime?.lastError);
          } catch {
            // ignore
          }
        }
        for (const [token, row] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
          if (!row || typeof row !== "object" || !/^0x[a-f0-9]{40}$/.test(token)) continue;
          const at = Number(row.at) || 0;
          const b = Math.round(Number(row.b) || 0);
          if (b > 0 && b < 10000 && now - at < FLAP_CUT_HAVE_TTL_MS) {
            if (!flapPlatformCutByToken.has(token)) {
              boundedMapSet(flapPlatformCutByToken, token, b);
              boundedMapSet(flapCutSeenAt, token, at);
            }
          } else if (b === 0 && now - at < FLAP_CUT_NONE_TTL_MS) {
            if (!flapPlatformCutByToken.has(token)) boundedMapSet(flapCutNoneAt, token, at);
          }
        }
        if (vaultToWalletByToken.size && vaultHidePrefs && vaultHidePrefs.hideVaultToWallet === true) {
          scheduleTaxRecvHideApply(40);
        }
        saveFlapCutStoreSoon();
        resolve();
      });
    } catch {
      // 扩展重载中
      resolve();
    }
    });
    return flapCutStoreReady;
  }

  function saveFlapCutStoreSoon() {
    if (flapCutStoreTimer || !flapCutStoreDirty) return;
    flapCutStoreTimer = window.setTimeout(() => {
      flapCutStoreTimer = 0;
      if (!flapCutStoreDirty) return;
      flapCutStoreDirty = false;
      try {
        if (!isExtensionContextValid() || !chrome.storage?.local) return;
        const now = Date.now();
        const out = {};
        const row = (token) => (out[token] = out[token] || {});
        for (const [token, b] of flapPlatformCutByToken) {
          const at = flapCutSeenAt.get(token) || now;
          if (now - at < FLAP_CUT_HAVE_TTL_MS) Object.assign(row(token), { c: b, ca: at });
        }
        for (const [token, at] of flapCutNoneAt) {
          if (!flapPlatformCutByToken.has(token) && now - at < FLAP_CUT_NONE_TTL_MS) row(token).n = at;
        }
        for (const [token, w] of vaultToWalletByToken) {
          if (now - w.at < HOST_FACT_TTL_MS) Object.assign(row(token), { w: w.v ? 1 : 0, wa: w.at });
        }
        chrome.storage.local.set({ [FLAP_CUT_STORE_KEY]: out }, () => {
          void chrome.runtime?.lastError;
        });
      } catch {
        // 扩展重载中
      }
    }, 2000);
  }

  if (siteStrategy.name === "gmgn") loadFlapCutStore();

  // ---- 0.9.27 FAC（Flap Assurance Check，taxinfo「通过FAC」= 金库 riskLevel == 1）----
  // 数据只来自 /modes：结果带 risk_level（Flap 金库币）。变更靠后端订阅 VaultPortal 事件 →
  // Worker 回包 fac_rev / fac_items 增量推下来，所以本地结果（通过 / 未通过）都可以长期缓存，
  // 不按币定时复查。宿主数据齐套、不打 /modes 的金库币：尾号 7777 + 市值 ≥ $8k 才补问一次，
  // 搭在已有 /modes 批次里（每批 ≤8 个）；1 分钟没有批次时每标签页单独发 1 批（≤8 个）。
  const FAC_STORE_KEY = "flapFeeInfo.fac.v1";
  const FAC_PASS_LEVEL = 1;
  const FAC_MAX_TOKENS = 3000;
  const FAC_PASS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const FAC_OTHER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const FAC_MC_MIN_USD = 8000;
  const FAC_NEED_PER_REQ = 8;
  const FAC_PENDING_MAX = 64;
  /** 同一币补问的退避：结果里还没有 risk_level（Worker 旧副本正在回源）时按这个节奏再问 */
  // 第一次多半是 Worker 旧副本没 risk_level、正在回源（约 1–3s），20s 后再问就有了。
  const FAC_ASK_DELAYS_MS = [20 * 1000, 5 * 60 * 1000, 30 * 60 * 1000, 2 * 60 * 60 * 1000];
  const FAC_SWEEP_MS = 5000;
  const FAC_SWEEP_MAX = 40;
  const FAC_SOLO_GAP_MS = 60 * 1000;
  const FAC_SOLO_TICK_MS = 15 * 1000;
  const FAC_LABEL_FULL = "🛡️FAC";
  const FAC_LABEL_COMPACT = "🛡️";
  /** token → { l: riskLevel, f: vaultFactory, at } */
  const facByToken = new Map();
  /** Worker 的 FAC 版本号；null = 还没拿到过（首个回包只记版本） */
  let facRev = null;
  /** 后端事件表身份；变了 = 重建，rev 重新数 */
  let facEpoch = "";
  /** token → 作废时间（墓碑），合并写盘时压过更早的旧值 */
  const facTombstones = new Map();
  const FAC_TOUCH_MS = 24 * 60 * 60 * 1000;
  const FAC_SAVE_DELAY_MS = 10 * 1000;
  let facStoreDirty = false;
  let facStoreTimer = 0;
  /** token → { n, next }：本标签页补问次数与下次可问时间 */
  const facAskState = new Map();
  /** 等着补问的币（插入顺序 = 先来先问） */
  const facPending = new Map();
  /** 徽章放不下 🛡️FAC、已换成 🛡️ 的币（本标签页内不再换回） */
  const facCompactTokens = new Set();
  let facSoloInflight = false;
  const FAC_MC_RE = /(?:MC|市值)\s*[:：]?\s*\$\s*([\d.,]+)\s*([KMB万亿])?/i;
  const FAC_MC_MULT = { K: 1e3, M: 1e6, B: 1e9, 万: 1e4, 亿: 1e8 };

  function facPassFor(token, entry) {
    const tok = String(token || "").toLowerCase();
    if (!isFlapTaxToken(tok) || !entry) return false;
    // FAC 记录只来自链上金库结果；宿主半包（WSS 新创建列没收款方）常把金库标成非金库，不以它为准。
    if (!entry.source_host && entry.is_vault === false) return false;
    const rec = facByToken.get(tok);
    return Boolean(rec) && rec.l === FAC_PASS_LEVEL;
  }

  function facLabelFor(token) {
    return facCompactTokens.has(String(token || "").toLowerCase()) ? FAC_LABEL_COMPACT : FAC_LABEL_FULL;
  }

  function facSet(token, level, factory) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok)) return false;
    const l = Number(level);
    if (!Number.isFinite(l)) return false;
    const prev = facByToken.get(tok);
    const f = String(factory || (prev && prev.f) || "").toLowerCase();
    facPending.delete(tok);
    const now = Date.now();
    // 值没变且记录不到 1 天：不刷新时间、不写盘（战壕每批都会回同样的值）。
    if (prev && prev.l === l && prev.f === f && now - prev.at < FAC_TOUCH_MS) return false;
    facByToken.delete(tok);
    facByToken.set(tok, { l, f, at: now });
    facTombstones.delete(tok);
    while (facByToken.size > FAC_MAX_TOKENS) facByToken.delete(facByToken.keys().next().value);
    facStoreDirty = true;
    saveFacStoreSoon();
    return !prev || prev.l !== l;
  }

  /** 作废一条本地结果（写墓碑，别的标签页的旧值合并时不会把它写回来）。返回原来是否通过。 */
  function facDrop(token) {
    const tok = String(token || "").toLowerCase();
    const prev = facByToken.get(tok);
    facByToken.delete(tok);
    facAskState.delete(tok);
    facTombstones.set(tok, Date.now());
    while (facTombstones.size > FAC_MAX_TOKENS) facTombstones.delete(facTombstones.keys().next().value);
    facStoreDirty = true;
    return Boolean(prev) && prev.l === FAC_PASS_LEVEL;
  }

  /** /modes 结果 → 本地 FAC。返回 true = 通过与否变了（要重画）。 */
  function noteFacFromResult(token, result) {
    if (result && result.is_vault === false) {
      // 链上不是金库：FAC 无从谈起，别再补问。
      const tok = String(token || "").toLowerCase();
      facPending.delete(tok);
      if (facAskState.has(tok)) facAskState.set(tok, { n: FAC_ASK_DELAYS_MS.length, next: Infinity });
      return false;
    }
    if (!result || result.is_vault !== true || !("risk_level" in result)) return false;
    return facSet(token, result.risk_level, result.vault_factory);
  }

  /** 回包里的 fac_rev / fac_items / fac_gap。返回要重画的币。 */
  function applyFacResponse(data) {
    const touched = [];
    if (!data || typeof data !== "object") return touched;
    const rev = Number(data.fac_rev);
    if (!Number.isFinite(rev) || rev < 0) return touched;
    const epoch = typeof data.fac_epoch === "string" ? data.fac_epoch : "";
    // 后端事件表重建（epoch 变了）：rev 从头数，旧版本号作废。
    const reset = Boolean(epoch && facEpoch && epoch !== facEpoch);
    if (data.fac_gap === true || reset) {
      // 断档（很久没开）/ 重建：未通过的结果作废，按门禁重新补问；通过的照旧（24h 软过期也会刷新）。
      for (const [t, rec] of Array.from(facByToken)) {
        if (rec.l !== FAC_PASS_LEVEL) facDrop(t);
      }
      facAskState.clear();
    }
    if (Array.isArray(data.fac_items) && facRev != null && !reset) {
      for (const it of data.fac_items) {
        if (!it || Number(it.rev) <= facRev) continue;
        const a = String(it.a || "").toLowerCase();
        if (it.k === "t") {
          if (it.l == null) {
            // 后端没读到（重读失败 / 换了金库）：作废，下次看到时补问。
            if (facDrop(a)) touched.push(a);
          } else {
            if (facSet(a, it.l, "")) touched.push(a);
            facAskState.delete(a);
          }
        } else if (it.k === "f") {
          // 工厂评级变了：这个工厂下的本地结果作废，下次看到时补问（Worker 会回源）。
          for (const [t, rec] of Array.from(facByToken)) {
            if (rec.f && rec.f === a && facDrop(t)) touched.push(t);
          }
        }
      }
    }
    // 版本号只增不减：Worker 各 isolate 的 config:fac 有 1–2 分钟不同步，会回比本地小的 rev。
    if (facRev == null || reset || rev > facRev) {
      facRev = rev;
      facStoreDirty = true;
    }
    if (epoch && epoch !== facEpoch) {
      facEpoch = epoch;
      facStoreDirty = true;
    }
    saveFacStoreSoon();
    return touched;
  }

  function facRepaint(tokens) {
    for (const t of tokens || []) {
      const entry = modeCache.get(t) || resolveEntry(t);
      if (!entry) continue;
      try {
        applyModeToKnownCards(t, entry);
      } catch (_err) {
        // ignore
      }
    }
  }

  /** 卡片文字里的市值（GMGN「MC $191.1K」/ Debot「市值 $12K」）。读不到返回 NaN。 */
  function cardMarketCapUsd(card) {
    let el = card instanceof HTMLElement ? card : null;
    for (let d = 0; d < 3 && el; d += 1, el = el.parentElement) {
      // GMGN 战壕新布局：「MC」是 CSS 前缀图标，文字只有「$2.5K」（js-mcp 2026-12-26，data-icon="MC"）
      const mcEl = el.querySelector('[data-icon="MC"]');
      // 往上找最多 2 层，文字超过 600 字多半已经是整列（会读到别的卡的市值）。
      if (d > 0 && (el.textContent || "").length > 600) break;
      const text = mcEl ? `MC ${mcEl.textContent || ""}` : el.textContent || "";
      const m = FAC_MC_RE.exec(text);
      if (m) {
        const n = Number(String(m[1]).replace(/,/g, ""));
        const unit = m[2] ? FAC_MC_MULT[String(m[2]).toUpperCase()] || FAC_MC_MULT[m[2]] || 1 : 1;
        return Number.isFinite(n) ? n * unit : NaN;
      }
    }
    return NaN;
  }

  /**
   * 可能是金库：链上结果看 is_vault；宿主数据只要有非分红份额（营销 / 金库）就算。
   * js-mcp 2026-12-26 `0xa0ac…7777`（💎95% + 🎁5%）：战壕推送没收款方，宿主 is_vault=false，
   * 以前不补问，只有点进 K 线才出 FAC。链上回 is_vault=false 后不会再问。
   */
  function facMaybeVault(entry) {
    if (!entry) return false;
    if (entry.is_vault === true) return true;
    if (!entry.source_host) return false;
    return (Number(entry.market_bps) || 0) > 0 || (Number(entry.gift_bps) || 0) > 0;
  }

  /** 画徽章时顺手判断：这枚金库币要不要补问 FAC（便宜的条件先判）。 */
  function noteFacCandidate(card, token, entry) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{36}7777$/.test(tok)) return;
    if (facByToken.has(tok) || facPending.has(tok)) return;
    if (!facMaybeVault(entry) || isFeeLoadingEntry(entry)) return;
    if (entry.platform && entry.platform !== "flap") return;
    const st = facAskState.get(tok);
    // 问满 4 次（或链上不是金库）就不再登记；fac_items / fac_gap 会清掉记录重新开始。
    if (st && (st.n >= FAC_ASK_DELAYS_MS.length || Date.now() < st.next)) return;
    const onPage = extractTokenFromUrl() === tok;
    if (!onPage && !(cardMarketCapUsd(card) >= FAC_MC_MIN_USD)) return;
    facPending.set(tok, Date.now());
    while (facPending.size > FAC_PENDING_MAX) facPending.delete(facPending.keys().next().value);
  }

  function facMarkAsked(tok) {
    const prev = facAskState.get(tok);
    const n = (prev ? prev.n : 0) + 1;
    const delay = FAC_ASK_DELAYS_MS[Math.min(n - 1, FAC_ASK_DELAYS_MS.length - 1)];
    facAskState.delete(tok);
    facAskState.set(tok, { n, next: Date.now() + delay });
    while (facAskState.size > 2000) facAskState.delete(facAskState.keys().next().value);
    facPending.delete(tok);
  }

  /**
   * 本批 /modes 顺带的 FAC 补问：本批里已有的待问币 + 不超过批上限的额外币，合计 ≤8。
   * extras 只为拿 risk_level（回包不进 modeCache、不进重试）。
   */
  /**
   * 该问的币：新登记的 + 问过但回包还没有 risk_level、退避已到的（最多问 4 次）。
   * 后者不依赖重画（稳定的徽章不会再走 renderMode）。
   */
  function facCandidates() {
    const out = Array.from(facPending.keys());
    if (!facAskState.size) return out;
    const now = Date.now();
    for (const [t, st] of facAskState) {
      if (out.length >= 32) break;
      if (st.n >= FAC_ASK_DELAYS_MS.length || now < st.next) continue;
      if (facByToken.has(t) || facPending.has(t)) continue;
      out.push(t);
    }
    return out;
  }

  function takeFacNeedForSend(tokens) {
    const cands = facCandidates();
    if (!cands.length) return { need: [], extras: [] };
    const candSet = new Set(cands);
    const inBatch = new Set(tokens);
    const cap = serverMaxBatch > 0 ? serverMaxBatch : MAX_BATCH_TOKENS;
    const need = [];
    const extras = [];
    for (const t of tokens) {
      if (need.length >= FAC_NEED_PER_REQ) break;
      if (candSet.has(t)) need.push(t);
    }
    for (const t of cands) {
      if (need.length >= FAC_NEED_PER_REQ || tokens.length + extras.length >= cap) break;
      if (inBatch.has(t)) continue;
      need.push(t);
      extras.push(t);
    }
    for (const t of need) facMarkAsked(t);
    return { need, extras };
  }

  /** 1 分钟没有 /modes 批次时，单独补问一批（≤8 个）。 */
  async function runFacSoloQuery() {
    if (facSoloInflight || (!facPending.size && !facAskState.size)) return;
    if (!isExtensionContextValid() || !isTabVisible() || !isBadgeAccessAllowed()) return;
    if (serverThrottleWaitMs() > 0 || Date.now() - lastModesSentAt < FAC_SOLO_GAP_MS) return;
    const tokens = facCandidates().slice(0, FAC_NEED_PER_REQ);
    if (!tokens.length) return;
    for (const t of tokens) facMarkAsked(t);
    facSoloInflight = true;
    try {
      const data = await queryModes(tokens, null, { facOnly: true });
      processModesResponse([], data, "fac");
    } catch (_err) {
      // 退避已记在 facAskState；不影响主批次
    } finally {
      facSoloInflight = false;
    }
  }

  function loadFacStore() {
    try {
      chrome.storage.local.get(FAC_STORE_KEY, (got) => {
        void chrome.runtime?.lastError;
        // 0.9.35：本地 rev 读完再连下发通道（先连会拿到最新 rev、漏掉中间的变更）。
        try {
          const rec = got && got[FAC_STORE_KEY];
          if (!rec || typeof rec !== "object") return;
          const changed = facAdoptRows(rec.t);
          const rev = Number(rec.rev);
          if (facRev == null && Number.isFinite(rev) && rev >= 0) facRev = rev;
          if (!facEpoch && typeof rec.epoch === "string") facEpoch = rec.epoch;
          facRepaint(changed.filter((t) => facPassFor(t, modeCache.get(t))));
        } finally {
          markFacStoreReady();
        }
      });
    } catch (_err) {
      // 扩展重载中
      markFacStoreReady();
    }
  }

  /**
   * 0.9.35 FAC 实时下发：Worker /fac/ws（Durable Object FacHub，Hibernation WebSocket）。
   * 后端订阅到 VaultPortal 审计事件 → /admin/fac-sync → FacHub 广播 {t:"fac", fac_rev, fac_items}，
   * 走现有 applyFacResponse / facRepaint。不轮询：连上时按本地 fac_rev 补发增量，之后只收推送。
   * 只在切回标签页 / 网络恢复时发一次 "ping"（DO auto-response 回 "pong"，不唤醒 DO），
   * 5s 没回就当僵尸连接重连。标签页隐藏 5 分钟断开，回来再连（补发漏掉的）。
   * 握手失败（老版本 426 / 授权 401 / 网络）浏览器都只给 1006，统一按退避重连。
   * 调试：<html data-flap-fac-ws="connecting|open|closed|off" data-flap-fac-rev>。
   */
  const FAC_WS_PATH = "/fac/ws";
  const FAC_WS_PROTOCOL = "flapfac.v1";
  const FAC_WS_RETRY_MS = [2000, 5000, 15000, 60000, 5 * 60 * 1000];
  const FAC_WS_HIDDEN_CLOSE_MS = 5 * 60 * 1000;
  const FAC_WS_PONG_TIMEOUT_MS = 5000;
  const FAC_WS_TOKEN_RE = /^[A-Za-z0-9._~-]{1,128}$/;
  let facStoreReady = false;
  let facWs = null;
  let facWsRetryN = 0;
  let facWsRetryTimer = 0;
  let facWsHiddenTimer = 0;
  let facWsPongTimer = 0;

  function markFacStoreReady() {
    if (facStoreReady) return;
    facStoreReady = true;
    // 下一轮再连：可能在脚本初始化途中被同步调用（后面的常量还没初始化）。
    window.setTimeout(() => connectFacWs("store-ready"), 0);
  }

  function facWsMark(state) {
    try {
      const ds = document.documentElement.dataset;
      ds.flapFacWs = state;
      if (facRev != null) ds.flapFacRev = String(facRev);
    } catch (_err) {
      // ignore
    }
  }

  function facWsUrl() {
    const base = String(DEFAULT_API_BASE || API_BASES[0]).replace(/^http/i, "ws");
    const q = new URLSearchParams({ v: EXTENSION_VERSION });
    if (facRev != null) q.set("rev", String(facRev));
    return `${base}${FAC_WS_PATH}?${q.toString()}`;
  }

  function facWsProtocols() {
    const out = [FAC_WS_PROTOCOL];
    if (licenseAccessKey && FAC_WS_TOKEN_RE.test(licenseAccessKey)) out.push(`k.${licenseAccessKey}`);
    if (licenseDeviceId && FAC_WS_TOKEN_RE.test(licenseDeviceId)) out.push(`d.${licenseDeviceId}`);
    return out;
  }

  function scheduleFacWsRetry(delayMs) {
    if (facWsRetryTimer) return;
    const delay =
      delayMs != null
        ? delayMs
        : FAC_WS_RETRY_MS[Math.min(facWsRetryN, FAC_WS_RETRY_MS.length - 1)];
    facWsRetryN += 1;
    // 抖动：几十个标签页同一时刻断线时不一起重连
    const jitter = Math.floor(Math.random() * Math.min(5000, delay * 0.3 + 1));
    facWsRetryTimer = window.setTimeout(() => {
      facWsRetryTimer = 0;
      connectFacWs("retry");
    }, delay + jitter);
  }

  function connectFacWs(reason) {
    if (facWs || !facStoreReady || typeof WebSocket !== "function") return;
    if (!isExtensionContextValid() || !isTabVisible()) return;
    if (!licensePrefsReady) {
      void waitLicensePrefs().then(() => connectFacWs(reason));
      return;
    }
    if (!isBadgeAccessAllowed()) {
      facWsMark("off");
      return;
    }
    const pauseMs = serverThrottleWaitMs();
    if (pauseMs > 0) {
      scheduleFacWsRetry(pauseMs);
      return;
    }
    let ws;
    try {
      ws = new WebSocket(facWsUrl(), facWsProtocols());
    } catch (_err) {
      scheduleFacWsRetry();
      return;
    }
    facWs = ws;
    facWsMark("connecting");
    debugInfo("fac-ws:connect", { reason, rev: facRev });
    ws.onopen = () => {
      if (facWs !== ws) return;
      facWsRetryN = 0;
      facWsMark("open");
    };
    ws.onmessage = (ev) => {
      if (facWs !== ws) return;
      if (!isExtensionContextValid()) {
        closeFacWs("context-invalid");
        return;
      }
      onFacWsMessage(ev.data);
    };
    ws.onclose = (ev) => {
      if (facWs !== ws) return;
      facWs = null;
      if (facWsPongTimer) {
        window.clearTimeout(facWsPongTimer);
        facWsPongTimer = 0;
      }
      facWsMark("closed");
      debugInfo("fac-ws:close", { code: ev.code });
      if (isTabVisible() && isExtensionContextValid()) scheduleFacWsRetry();
    };
    ws.onerror = () => {
      // onclose 紧接着会来，退避在那边做
    };
  }

  function closeFacWs(reason) {
    const ws = facWs;
    facWs = null;
    if (facWsPongTimer) {
      window.clearTimeout(facWsPongTimer);
      facWsPongTimer = 0;
    }
    if (ws) {
      try {
        ws.close(1000, String(reason || "").slice(0, 60));
      } catch (_err) {
        // ignore
      }
    }
    facWsMark("closed");
  }

  function onFacWsMessage(raw) {
    if (raw === "pong") {
      if (facWsPongTimer) {
        window.clearTimeout(facWsPongTimer);
        facWsPongTimer = 0;
      }
      return;
    }
    let msg = null;
    try {
      msg = JSON.parse(String(raw));
    } catch (_err) {
      return;
    }
    if (!msg || msg.t !== "fac") return;
    const touched = applyFacResponse(msg);
    facWsMark("open");
    debugInfo("fac-ws:msg", { rev: msg.fac_rev, items: (msg.fac_items || []).length, touched: touched.length });
    if (touched.length) facRepaint(touched);
  }

  /** 切回标签页 / 网络恢复：没连就连；连着就 ping 一次，5s 没 pong 当僵尸连接重连。 */
  function checkFacWs(reason) {
    if (facWsHiddenTimer) {
      window.clearTimeout(facWsHiddenTimer);
      facWsHiddenTimer = 0;
    }
    if (!facWs) {
      if (facWsRetryTimer) {
        window.clearTimeout(facWsRetryTimer);
        facWsRetryTimer = 0;
      }
      connectFacWs(reason);
      return;
    }
    if (facWs.readyState !== WebSocket.OPEN || facWsPongTimer) return;
    try {
      facWs.send("ping");
    } catch (_err) {
      closeFacWs("ping-failed");
      connectFacWs(reason);
      return;
    }
    facWsPongTimer = window.setTimeout(() => {
      facWsPongTimer = 0;
      closeFacWs("pong-timeout");
      connectFacWs("pong-timeout");
    }, FAC_WS_PONG_TIMEOUT_MS);
  }

  /** 授权 key / 设备 ID 变了：带新凭据重连。 */
  function restartFacWs(reason) {
    closeFacWs(reason);
    facWsRetryN = 0;
    if (facWsRetryTimer) {
      window.clearTimeout(facWsRetryTimer);
      facWsRetryTimer = 0;
    }
    connectFacWs(reason);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkFacWs("visible");
      return;
    }
    if (facWsHiddenTimer) return;
    facWsHiddenTimer = window.setTimeout(() => {
      facWsHiddenTimer = 0;
      if (!isTabVisible()) closeFacWs("hidden");
    }, FAC_WS_HIDDEN_CLOSE_MS);
  });
  window.addEventListener("online", () => checkFacWs("online"));

  function facRowTtl(row) {
    return row[0] === FAC_PASS_LEVEL ? FAC_PASS_TTL_MS : FAC_OTHER_TTL_MS;
  }

  /**
   * 别的标签页 / 上次会话写的行 → 内存：按 at 新的赢，墓碑（l=null）压过更早的值。
   * 返回内存里变了的币。
   */
  function facAdoptRows(rows) {
    const changed = [];
    if (!rows || typeof rows !== "object") return changed;
    const now = Date.now();
    for (const [tok, row] of Object.entries(rows)) {
      if (!Array.isArray(row) || !/^0x[a-f0-9]{40}$/.test(tok)) continue;
      const at = Number(row[2]) || 0;
      if (now - at > facRowTtl(row)) continue;
      const mine = facByToken.get(tok);
      const mineAt = Math.max(mine ? mine.at : 0, facTombstones.get(tok) || 0);
      if (at <= mineAt) continue;
      if (row[0] == null) {
        if (mine) changed.push(tok);
        facByToken.delete(tok);
        facTombstones.set(tok, at);
        continue;
      }
      const l = Number(row[0]);
      if (!Number.isFinite(l)) continue;
      if (!mine || mine.l !== l) changed.push(tok);
      facByToken.delete(tok);
      facByToken.set(tok, { l, f: String(row[1] || ""), at });
      facTombstones.delete(tok);
    }
    while (facByToken.size > FAC_MAX_TOKENS) facByToken.delete(facByToken.keys().next().value);
    return changed;
  }

  /**
   * 10s 合并写盘，和别的标签页写的合并：每个币 at 新的赢（墓碑也是一行），
   * 写回前把对方更新的行也收进内存。按 at 升序存（加载时 Map 顺序 = 先淘汰最旧的）。
   */
  function saveFacStoreSoon() {
    if (facStoreTimer || !facStoreDirty) return;
    facStoreTimer = window.setTimeout(() => {
      facStoreTimer = 0;
      if (!facStoreDirty) return;
      facStoreDirty = false;
      try {
        if (!isExtensionContextValid() || !chrome.storage?.local) return;
        chrome.storage.local.get(FAC_STORE_KEY, (got) => {
          void chrome.runtime?.lastError;
          const prev = got && got[FAC_STORE_KEY];
          const prevRows = prev && prev.t && typeof prev.t === "object" ? prev.t : {};
          facRepaint(facAdoptRows(prevRows).filter((t) => modeCache.has(t)));
          const now = Date.now();
          const rows = [];
          for (const [tok, rec] of facByToken) rows.push([tok, [rec.l, rec.f, rec.at]]);
          for (const [tok, at] of facTombstones) rows.push([tok, [null, "", at]]);
          const list = rows
            .filter(([, r]) => now - r[2] < facRowTtl(r))
            .sort((a, b) => a[1][2] - b[1][2])
            .slice(-FAC_MAX_TOKENS);
          const prevRev = Number(prev && prev.rev);
          const sameEpoch = !prev || !prev.epoch || !facEpoch || prev.epoch === facEpoch;
          const rev = sameEpoch
            ? Math.max(facRev == null ? -1 : facRev, Number.isFinite(prevRev) ? prevRev : -1)
            : facRev == null
              ? -1
              : facRev;
          const out = { t: Object.fromEntries(list) };
          if (rev >= 0) out.rev = rev;
          if (facEpoch) out.epoch = facEpoch;
          chrome.storage.local.set({ [FAC_STORE_KEY]: out }, () => void chrome.runtime?.lastError);
        });
      } catch (_err) {
        // 扩展重载中
      }
    }, FAC_SAVE_DELAY_MS);
  }

  /**
   * 已画好的徽章不再走 renderMode：卡片市值后来涨过 $8k 也要补问。
   * 每 5s 看一遍视口里还没 FAC 结论的 7777 徽章（≤40 个，只读 DOM，不量布局以外的东西）。
   */
  function sweepFacCandidates() {
    if (!isTabVisible() || !isBadgeAccessAllowed()) return;
    const icons = document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-fac="0"]`);
    const vh = window.innerHeight;
    let seen = 0;
    for (const icon of icons) {
      if (seen >= FAC_SWEEP_MAX) break;
      const tok = String(icon.dataset.feeToken || "").toLowerCase();
      if (!/^0x[a-f0-9]{36}7777$/.test(tok) || facByToken.has(tok) || facPending.has(tok)) continue;
      const r = icon.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh || r.width < 2) continue;
      seen += 1;
      const entry = modeCache.get(tok);
      if (!entry) continue;
      const card = icon.closest(`[${CARD_DATA}]`) || icon.parentElement;
      noteFacCandidate(card, tok, entry);
    }
  }

  /**
   * 0.9.33 方案 C：已画好的宿主金库 / 营销徽章不再走 renderMode，市值后来涨过 $8k 也要后台核对。
   * 每 5s 看一遍视口里的徽章（≤40 个），只对仍是宿主条目、还没问过的币。
   */
  function sweepHostVerifyCandidates() {
    if (!isTabVisible() || !isBadgeAccessAllowed()) return;
    const icons = document.querySelectorAll(`[${ICON_DATA}="1"]:not([data-fee-loading="1"])`);
    const vh = window.innerHeight;
    let seen = 0;
    for (const icon of icons) {
      if (seen >= FAC_SWEEP_MAX) break;
      const tok = String(icon.dataset.feeToken || "").toLowerCase();
      if (!/^0x[a-f0-9]{36}(7777|8888)$/.test(tok) || hostVerifyAsked.has(tok)) continue;
      const entry = modeCache.get(tok);
      if (!hostFlapVaultLike(entry)) continue;
      const r = icon.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh || r.width < 2) continue;
      seen += 1;
      const card = icon.closest(`[${CARD_DATA}]`) || icon.parentElement;
      noteHostVerifyCandidate(card, tok, entry);
    }
  }

  loadFacStore();
  window.setInterval(() => {
    void runFacSoloQuery();
  }, FAC_SOLO_TICK_MS);
  window.setInterval(sweepFacCandidates, FAC_SWEEP_MS);
  window.setInterval(sweepHostVerifyCandidates, FAC_SWEEP_MS);

  /** 徽章放不下 🛡️FAC 就换成 🛡️：读写分帧，只量带 FAC 的徽章。 */
  const facMeasureQueue = new Set();
  let facMeasureRaf = 0;
  function queueFacMeasure(icon) {
    facMeasureQueue.add(icon);
    if (facMeasureRaf) return;
    facMeasureRaf = window.requestAnimationFrame(() => {
      facMeasureRaf = 0;
      const icons = Array.from(facMeasureQueue);
      facMeasureQueue.clear();
      const compact = [];
      for (const icon of icons) {
        if (!(icon instanceof HTMLElement) || !document.contains(icon)) continue;
        const facEl = icon.querySelector(".gmgn-fee-mode-icon__fac");
        if (!facEl || facEl.textContent !== FAC_LABEL_FULL) continue;
        const r = icon.getBoundingClientRect();
        if (r.width < 2) continue;
        if (r.right > facClipRight(icon) - 1) compact.push([icon, facEl]);
      }
      for (const [icon, facEl] of compact) {
        facEl.textContent = FAC_LABEL_COMPACT;
        const tok = String(icon.dataset.feeToken || "").toLowerCase();
        if (tok) facCompactTokens.add(tok);
        const sig = String(icon.dataset.feeSig || "");
        if (sig.endsWith(FAC_LABEL_FULL)) {
          icon.dataset.feeSig = sig.slice(0, -FAC_LABEL_FULL.length) + FAC_LABEL_COMPACT;
        }
      }
    });
  }

  /** 徽章右边能到哪：最近一个会裁剪的祖先（overflow 不是 visible），没有就是视口。 */
  function facClipRight(icon) {
    let n = icon.parentElement;
    for (let d = 0; d < 10 && n && n !== document.body; d += 1, n = n.parentElement) {
      const cs = window.getComputedStyle(n);
      if (cs.overflowX !== "visible") return n.getBoundingClientRect().right;
    }
    return window.innerWidth;
  }

  async function probeFlapPlatformCut(token, anchor) {
    if (siteStrategy.name !== "gmgn") return;
    if (!isFlapTaxToken(token)) return;
    await loadFlapCutStore();
    if (flapPlatformCutByToken.has(token)) {
      // 缓存里有：直接刷新正在显示的悬浮窗
      if (feeTooltipAnchor === anchor && feeTooltipEl && !feeTooltipEl.hidden) showFeeTooltip(anchor);
      return;
    }
    if (flapCutInflight.has(token)) return;
    const now = Date.now();
    if (now < flapCut429Until) return;
    const noneAt = flapCutNoneAt.get(token);
    if (noneAt && now - noneAt < FLAP_CUT_NONE_TTL_MS) return;
    const failAt = flapCutFailAt.get(token);
    if (failAt && now - failAt < FLAP_CUT_FAIL_RETRY_MS) return;
    flapCutInflight.add(token);
    try {
      const res = await fetch(
        `/api/v1/token_fee_info/bsc/${token}?app_lang=zh-CN&os=web`,
        { credentials: "include" }
      );
      if (res.status === 429) {
        flapCut429Until = Date.now() + FLAP_CUT_429_BACKOFF_MS;
        boundedMapSet(flapCutFailAt, token, Date.now());
        return;
      }
      if (!res.ok) {
        boundedMapSet(flapCutFailAt, token, Date.now());
        return;
      }
      const json = await res.json();
      const tal = Core.gmgnPickTal(json?.data?.security);
      if (!tal || typeof tal !== "object") {
        boundedMapSet(flapCutFailAt, token, Date.now());
        return;
      }
      const cut = Core.flapPlatformCutBps(tal);
      rememberFlapPlatformCut(token, cut, true);
      try {
        const norm = Core.normalizeFlapGmgnTal(tal);
        rememberThirdPartyTool(token, {
          third_party_tool_addrs: norm && norm.third_party_tool_addrs,
          flap_cut_known: true
        });
      } catch (_tool) {
        // ignore
      }
      if (cut > 0 && feeTooltipAnchor === anchor && feeTooltipEl && !feeTooltipEl.hidden) {
        showFeeTooltip(anchor);
      }
    } catch {
      boundedMapSet(flapCutFailAt, token, Date.now());
    } finally {
      flapCutInflight.delete(token);
    }
  }

  // ---------- 0.9.22 链上缓存重查：软过期 + 宿主对不上 ----------
  // 两条入口最后都只是「下一批 /modes 带上这个币」，不另开请求：
  //  1) 软过期（maybeSoftRevalidate）：本地条目超过 24h 没确认过 → 问一次，不带 refresh；
  //     Worker 按它自己副本的年龄决定要不要回源（stale-while-revalidate）。
  //  2) 宿主对不上（maybeRefreshOnHostMismatch）→ 带 refresh；Worker 副本超过 1h 才回源。
  // 防无限重查：fee-core refreshGate（ack / 每币 6h / 每币 7 天 3 次，持久化）+ 每标签页令牌桶
  // + 每币只有一个在途 refresh + Worker 每 isolate 每币 10 分钟一次 + 后端 10 分钟内不重复查链。
  /** token → refreshGate 状态 { rt, ack, cs, at }，落 chrome.storage（刷新页面不清零） */
  const hostRefreshRows = new Map();
  let hostRefreshStoreReady = false;
  let hostRefreshStoreDirty = false;
  let hostRefreshStoreTimer = 0;
  /** 下一批 /modes 要带上的币（软过期 / 补问 / refresh） */
  const revalidateWanted = new Set();
  /** 其中要带 refresh 的币 */
  const refreshWanted = new Set();
  /** token → { hostSig, host, sentAt }：refresh 已决定发出，等回包判定是否 ack */
  const refreshInflight = new Map();
  const REFRESH_INFLIGHT_MS = 10 * 60 * 1000;
  /** token → { sig, at }：推送 / fiber 的宿主签名第一次出现的时间（稳定性） */
  const hostSigSeen = new Map();
  /** token → 本标签页上次软过期重问时间 */
  const softAskedAt = new Map();
  /** token → 上次按 revalidating 补问的时间 */
  const followUpAt = new Map();
  const REVALIDATE_WANTED_MAX = 300;
  let refreshBucket = HOST_REFRESH_BUCKET_CAP;
  let refreshBucketAt = Date.now();
  let softWindowAt = 0;
  let softWindowN = 0;
  let revalidateFlushTimer = 0;

  function loadHostRefreshStore() {
    const done = () => {
      hostRefreshStoreReady = true;
    };
    try {
      if (!isExtensionContextValid() || !chrome.storage?.local) return done();
      chrome.storage.local.get([HOST_REFRESH_STORE_KEY], (items) => {
        try {
          if (!chrome.runtime?.lastError) mergeHostRefreshRows(items && items[HOST_REFRESH_STORE_KEY]);
        } catch {
          // ignore
        }
        done();
      });
    } catch {
      done();
    }
  }

  /** 读盘 / 别的标签页写的状态合进内存：rt 取并集、ack 取更新的那份。 */
  function mergeHostRefreshRows(raw) {
    if (!raw || typeof raw !== "object") return;
    const now = Date.now();
    const W = Core.REFRESH_GATE_DEFAULTS.windowMs;
    const ackTtl = Core.REFRESH_GATE_DEFAULTS.ackTtlMs;
    for (const [tok, row] of Object.entries(raw)) {
      if (!/^0x[a-f0-9]{40}$/.test(tok) || !row || typeof row !== "object") continue;
      const cur = hostRefreshRows.get(tok) || {};
      const rt = Array.from(
        new Set(
          [...(Array.isArray(row.rt) ? row.rt : []), ...(Array.isArray(cur.rt) ? cur.rt : [])]
            .map(Number)
            .filter((t) => t > 0 && now - t < W)
        )
      )
        .sort((a, b) => a - b)
        .slice(-Core.REFRESH_GATE_DEFAULTS.maxPerWindow);
      const diskAt = Number(row.at) || 0;
      const useDisk = diskAt > (Number(cur.at) || 0) && now - diskAt < ackTtl;
      const next = { rt };
      if (useDisk) {
        next.ack = (Array.isArray(row.ack) ? row.ack : []).map(String).slice(-4);
        next.cs = String(row.cs || "");
        next.at = diskAt;
      } else if (cur.at) {
        next.ack = cur.ack;
        next.cs = cur.cs;
        next.at = cur.at;
      }
      if (!rt.length && !next.at) continue;
      boundedMapSet(hostRefreshRows, tok, next);
    }
  }

  function setHostRefreshRow(token, row) {
    boundedMapSet(hostRefreshRows, token, row);
    hostRefreshStoreDirty = true;
    if (hostRefreshStoreTimer) return;
    hostRefreshStoreTimer = window.setTimeout(() => {
      hostRefreshStoreTimer = 0;
      if (!hostRefreshStoreDirty) return;
      hostRefreshStoreDirty = false;
      try {
        if (!isExtensionContextValid() || !chrome.storage?.local) return;
        chrome.storage.local.get([HOST_REFRESH_STORE_KEY], (items) => {
          try {
            if (!chrome.runtime?.lastError) mergeHostRefreshRows(items && items[HOST_REFRESH_STORE_KEY]);
            const now = Date.now();
            const W = Core.REFRESH_GATE_DEFAULTS.windowMs;
            const out = {};
            const rows = Array.from(hostRefreshRows.entries()).slice(-HOST_REFRESH_STORE_MAX);
            for (const [tok, r] of rows) {
              const rt = (r.rt || []).filter((t) => now - t < W);
              const ackLive = Number(r.at) > 0 && now - r.at < Core.REFRESH_GATE_DEFAULTS.ackTtlMs;
              if (!rt.length && !ackLive) continue;
              out[tok] = ackLive ? { rt, ack: r.ack || [], cs: r.cs || "", at: r.at } : { rt };
            }
            chrome.storage.local.set({ [HOST_REFRESH_STORE_KEY]: out }, () => {
              void chrome.runtime?.lastError;
            });
          } catch {
            // 扩展重载中
          }
        });
      } catch {
        // 扩展重载中
      }
    }, 3000);
  }

  function takeRefreshToken() {
    const now = Date.now();
    const gained = Math.floor((now - refreshBucketAt) / HOST_REFRESH_BUCKET_REFILL_MS);
    if (gained > 0) {
      refreshBucket = Math.min(HOST_REFRESH_BUCKET_CAP, refreshBucket + gained);
      refreshBucketAt += gained * HOST_REFRESH_BUCKET_REFILL_MS;
    }
    if (refreshBucket >= HOST_REFRESH_BUCKET_CAP) refreshBucketAt = now;
    if (refreshBucket < 1) return false;
    refreshBucket -= 1;
    return true;
  }

  function wantRevalidate(token, refresh) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok) || !isModesQueueToken(tok)) return;
    revalidateWanted.delete(tok);
    revalidateWanted.add(tok);
    if (refresh) refreshWanted.add(tok);
    while (revalidateWanted.size > REVALIDATE_WANTED_MAX) {
      const old = revalidateWanted.values().next().value;
      revalidateWanted.delete(old);
      refreshWanted.delete(old);
    }
    scheduleRevalidateFlush(refresh ? 400 : 1500);
  }

  /** 攒一会儿再入队，和正常扫卡的请求合成一批（不单独打 /modes）。 */
  function scheduleRevalidateFlush(delayMs) {
    if (revalidateFlushTimer) return;
    revalidateFlushTimer = window.setTimeout(() => {
      revalidateFlushTimer = 0;
      if (!isExtensionContextValid() || !isTabVisible() || !revalidateWanted.size) return;
      let n = 0;
      for (const tok of Array.from(revalidateWanted)) {
        queueToken(tok, { forceModes: true, deferFlush: true });
        if (requestQueue.has(tok)) n += 1;
      }
      if (n) maybeFlushRequestQueue("revalidate");
    }, Math.max(0, Number(delayMs) || 0));
  }

  /** queryModes 发出时调用：从待问集合摘掉，返回要带 refresh 的币。 */
  function takeRevalidateForSend(tokens) {
    const refresh = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i];
      if (refreshWanted.has(t)) refresh.push(t);
      revalidateWanted.delete(t);
      refreshWanted.delete(t);
    }
    return refresh;
  }

  /** 软过期：resolveEntry 每次命中都会调，必须便宜。 */
  function maybeSoftRevalidate(token, entry) {
    if (!entry || entry.source_host || entry.__pons_v2 === true || entry.__poolOnly === true) return;
    if (revalidateWanted.has(token)) return;
    const at = entryCheckedAtMs(entry);
    const now = Date.now();
    if (!at || now - at < MODES_SOFT_TTL_MS) return;
    const prev = softAskedAt.get(token);
    if (prev && now - prev < MODES_SOFT_TTL_MS) return;
    if (isFeeLoadingEntry(entry) || isEmptyUnknownEntry(entry)) return;
    if (now - softWindowAt >= 60 * 1000) {
      softWindowAt = now;
      softWindowN = 0;
    }
    if (softWindowN >= SOFT_REVALIDATE_PER_MIN) return;
    softWindowN += 1;
    boundedMapSet(softAskedAt, token, now);
    wantRevalidate(token, false);
  }

  function hostAllocSnapshot(e) {
    return {
      dividend_bps: Number(e.dividend_bps) || 0,
      market_bps: Number(e.market_bps) || 0,
      gift_bps: Number(e.gift_bps) || 0,
      deflation_bps: Number(e.deflation_bps) || 0,
      lp_bps: Number(e.lp_bps) || 0,
      giggle_charity_bps: Number(e.giggle_charity_bps) || 0,
      binance_charity_bps: Number(e.binance_charity_bps) || 0
    };
  }

  /**
   * 宿主分配和链上缓存对不上 → 让 Worker 重查一次。只看链上条目（prev 不是宿主占位）。
   * 不参与的：Genius（GMGN 标签不可信，有自己的 /modes 链路）、pons / brew / 4444（只用宿主）、
   * 金库 / 币股（篮子与归类口径另有修正）、宿主自己还缺数据的条目、Flap「新创建」半包
   * （不带收款方，marketing 里混着平台 10%）。
   */
  function maybeRefreshOnHostMismatch(token, prev, host, raw) {
    if (!hostRefreshStoreReady || !prev || !host || prev.source_host) return;
    if (!TARGET_TOKEN_RE.test(token)) return;
    if (isGeniusFeeEntry(prev, token) || isGeniusFeeEntry(host, token)) return;
    if (host.__pons_v2 === true || host.__poolOnly === true) return;
    if (host.platform === "brew" || host.platform === "four_pool" || host.platform === "longxyz") return;
    if (host.__needsChain === true || host.__awaitSecurity === true) return;
    if (prev.__needsChain === true || isFeeLoadingEntry(prev)) return;
    if (prev.is_vault || host.is_vault || prev.is_stocks_vault || host.is_stocks_vault) return;
    const flap = /(8888|7777)$/.test(token);
    if (flap && raw.flap_cut_known !== true) return;
    if (!Core.hostChainAllocMismatch(prev, host)) {
      hostSigSeen.delete(token);
      return;
    }
    const now = Date.now();
    const busy = refreshInflight.get(token);
    if (busy && now - busy.sentAt < REFRESH_INFLIGHT_MS) return;
    const hostSig = Core.allocSig(host);
    const chainSig = Core.allocSig(prev);
    // 带收款方的 Flap 完整记录（HTTP / WSS）一次就算；其余（Four、fiber）同一签名隔 ≥3s 再见一次。
    const trustedOnce = flap && raw.__fromFiber !== true;
    if (!trustedOnce) {
      const seen = hostSigSeen.get(token);
      if (!seen || seen.sig !== hostSig || now - seen.at > HOST_REFRESH_STABLE_MAX_MS) {
        boundedMapSet(hostSigSeen, token, { sig: hostSig, at: now });
        return;
      }
      if (now - seen.at < HOST_REFRESH_STABLE_MS) return;
    }
    const row = hostRefreshRows.get(token);
    if (!Core.refreshGate(row, now, hostSig, chainSig).ok) return;
    if (!takeRefreshToken()) return;
    setHostRefreshRow(token, Core.noteRefreshSent(row, now));
    boundedMapSet(refreshInflight, token, { hostSig, host: hostAllocSnapshot(host), sentAt: now });
    hostSigSeen.delete(token);
    debugInfo("revalidate:host-mismatch", { token, hostSig, chainSig });
    wantRevalidate(token, true);
  }

  /**
   * refresh 的回包：Worker 真去查过链（fetched_at 很新）且仍对不上 → ack，同一对签名 7 天内不再查。
   * Worker 没去查（配额 / 失败 / 副本不到 1h）→ 不 ack，冷却期照样挡着。
   * 回包带 revalidating（后台查链中）→ 先不判，等 20s 后的补问。
   */
  function settleHostRefresh(token, entry, revalidatingSet) {
    const st = refreshInflight.get(token);
    if (!st) return;
    const now = Date.now();
    if (now - st.sentAt > REFRESH_INFLIGHT_MS) {
      refreshInflight.delete(token);
      return;
    }
    if (revalidatingSet && revalidatingSet.has(token)) return;
    refreshInflight.delete(token);
    const age = now - fetchedAtMs(entry);
    if (!(fetchedAtMs(entry) > 0) || age > HOST_REFRESH_FRESH_MS) return;
    if (!Core.hostChainAllocMismatch(entry, st.host)) return;
    setHostRefreshRow(
      token,
      Core.noteRefreshAck(hostRefreshRows.get(token), now, st.hostSig, Core.allocSig(entry))
    );
    debugInfo("revalidate:acked", { token, hostSig: st.hostSig, chainSig: Core.allocSig(entry) });
  }

  /** 回包里的 revalidating：Worker 正在后台回源，20s 后补问一次（每币 10 分钟最多一次）。 */
  function scheduleRevalidateFollowUps(list) {
    if (!Array.isArray(list) || !list.length) return;
    const now = Date.now();
    for (let i = 0; i < list.length && i < 48; i += 1) {
      const t = String(list[i] || "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(t)) continue;
      const prev = followUpAt.get(t);
      if (prev && now - prev < REFRESH_INFLIGHT_MS) continue;
      boundedMapSet(followUpAt, t, now);
      window.setTimeout(() => wantRevalidate(t, false), REVALIDATE_FOLLOWUP_MS);
    }
  }

  loadHostRefreshStore();

  // token -> full allocation result
  const modeCache = new Map();
  const persistentCache = new Map();
  /** @type {WeakMap<HTMLElement, { tipModel: object }>} */
  const badgeTipData = new WeakMap();
  let uiLang = "zh";
  /** @type {HTMLElement | null} */
  let feeTooltipEl = null;
  /** @type {HTMLElement | null} */
  let feeTooltipAnchor = null;
  let feeTooltipHideTimer = 0;
  /** @type {{ enabled: boolean, thresholdPct: number }} */
  let taxRecvHidePrefs = { ...DEFAULT_TAX_RECV_HIDE };
  /** address(lower) -> { recvPct, isVault, source } from host list APIs (page-hook). */
  const taxRecvMap = new Map();
  let taxRecvHideApplyTimer = 0;
  let gmgnFilterReloadTimer = 0;
  /** @type {{ enabled: boolean, rules: { id: string, suffix: string, enabled: boolean }[] }} */
  let suffixHidePrefs = { enabled: false, rules: [] };
  /** @type {{ enabled: boolean, hideTaxVault: boolean, hideStockVault: boolean }} */
  let vaultHidePrefs = { ...DEFAULT_VAULT_HIDE };
  let searchHidePrefs = { ...DEFAULT_SEARCH_HIDE };
  let chartJumpPrefs = { enabled: true, interval: "follow" };
  let devCountMarkPrefs = { ...DEFAULT_DEV_COUNT_MARK };
  let twHandleMarkPrefs = { ...DEFAULT_TW_HANDLE_MARK };
  let symbolDupMarkPrefs = { ...DEFAULT_SYMBOL_DUP_MARK };
  const cardMarkMetaByAddr = new Map();
  const cardMarkSigCache = new WeakMap();
  const symbolDupByKey = new Map();
  const symbolDupSigCache = new WeakMap();
  let symbolDupSeenSaveTimer = 0;
  let symbolDupPaintRaf = 0;
  let trenchMarkPaintRaf = 0;
  let symbolDupPersistSig = "";
  let cardMarkMutAt = 0;
  let cachedReactFiberKey = "";
  let searchOverlayDidHide = false;
  let searchOverlayHideTimer = 0;
  const requestQueue = new Set();
  let batchTimer = null;
  /** Delay of the pending batchTimer (ms); prefer shorter reschedules (hot tokens). */
  let pendingBatchDelayMs = -1;
  let batchActive = false;
  let batchStartedAt = 0;
  let batchGeneration = 0;
  let activeAbortController = null;
  /** Tokens currently inside an in-flight /modes request (re-queue on force recover). */
  let activeBatchTokens = [];
  /**
   * 0.9.10：主批这一轮发的是哪类（"genius" / "other"）。Genius 必须单独成批，
   * 但不能每轮都抢主批：上一轮发过 Genius、队列里还有 Flap/Four 时，下一轮先发 Flap/Four，
   * 热通道同时发另一类（js-mcp：慢回包时 48 枚 Flap 被 3 轮单枚 Genius 压了 24s）。
   */
  let lastMainBatchKind = "";
  let activeMainBatchKind = "";
  /** 连续几轮主批发的都是 Flap/Four（Genius 在排队时用来防饿死）。 */
  let mainOtherStreak = 0;
  /** 宿主半截徽章（有分配、无底池名）画 ⏳ 的起点 / 已被 /modes 明确回答的币（hostPartialAwaitingModes）。 */
  const HOST_PARTIAL_LOADING_MAX_MS = 8000;
  const hostPartialSince = new Map();
  const hostPartialAnswered = new Set();
  // 0.7.57 热通道：主批在途时，视口/新创建热 token 走独立并行 /modes，
  // 不再被单飞 batchActive 锁压在大批后面（竞态：新币撞上冷大批要等好几秒）。
  let hotLaneActive = false;
  let hotLaneStartedAt = 0;
  let hotLaneGeneration = 0;
  let hotLaneAbortController = null;
  /** Tokens inside the in-flight hot-lane request (re-queue on reset). */
  let hotLaneTokens = [];
  let consecutiveFails = 0;

  /** manifest 版本，随 /modes 上报（Worker 按版本决定限流是否适用） */
  const EXTENSION_VERSION = (() => {
    try {
      return String(chrome.runtime.getManifest().version || "");
    } catch (_err) {
      return "";
    }
  })();

  // ---- 服务端限流 / 急停（0.9.8） ----
  // Worker 在 /modes 回包里带 client:{min_interval_ms,max_batch,hot_lane}；急停时回 503 service_paused，
  // 限流时回 429，都带 Retry-After。暂停截止时间写进 storage，所有标签页共享、重开页面也认。
  const SERVER_THROTTLE_STORE_KEY = "flapFeeInfo.serverThrottle.v1";
  const SERVER_PAUSE_MIN_SEC = 5;
  const SERVER_PAUSE_MAX_SEC = 3600;
  let serverPauseUntil = 0;
  let serverMinIntervalMs = 0;
  /** 0 = 用本地上限 */
  let serverMaxBatch = 0;
  let serverHotLaneOff = false;
  /** 本标签页最近一次发出 /modes 的时间（主批 + 热通道共用，配合 min_interval_ms） */
  let lastModesSentAt = 0;

  /** @returns {boolean} 存的 pauseUntil 超过「现在 + 1h」（时钟回拨 / 脏数据），已清零，需要写回 */
  function applyServerThrottleState(st) {
    if (!st || typeof st !== "object") return false;
    const until = Number(st.pauseUntil) || 0;
    // 本地时钟往回调过：存的截止时间远在 1h 之后，不可信，直接作废并写回，否则每次开页都停 1h
    const bogus = until > Date.now() + SERVER_PAUSE_MAX_SEC * 1000;
    serverPauseUntil = bogus ? 0 : until;
    const gap = Number(st.minIntervalMs) || 0;
    serverMinIntervalMs = gap > 0 ? Math.min(60000, gap) : 0;
    const mb = Math.floor(Number(st.maxBatch) || 0);
    serverMaxBatch = mb > 0 ? Math.min(MAX_BATCH_TOKENS, mb) : 0;
    serverHotLaneOff = st.hotLaneOff === true;
    return bogus;
  }

  /**
   * 写回 storage。pauseUntil 与已存值取大（另一个标签页刚收到的暂停不被本页盖掉）；
   * clearPause=true 只用于作废时钟回拨留下的脏值。配置字段以最新收到的回包为准。
   */
  function persistServerThrottleState(clearPause = false) {
    try {
      chrome.storage.local.get(SERVER_THROTTLE_STORE_KEY, (got) => {
        void chrome.runtime?.lastError;
        const prev = got?.[SERVER_THROTTLE_STORE_KEY];
        const prevUntil = Number(prev?.pauseUntil) || 0;
        const capUntil = Date.now() + SERVER_PAUSE_MAX_SEC * 1000;
        const keepPrev = !clearPause && prevUntil > serverPauseUntil && prevUntil <= capUntil;
        const pauseUntil = keepPrev ? prevUntil : serverPauseUntil;
        if (pauseUntil > serverPauseUntil) serverPauseUntil = pauseUntil;
        try {
          chrome.storage.local.set(
            {
              [SERVER_THROTTLE_STORE_KEY]: {
                pauseUntil,
                minIntervalMs: serverMinIntervalMs,
                maxBatch: serverMaxBatch,
                hotLaneOff: serverHotLaneOff
              }
            },
            () => {
              void chrome.runtime?.lastError;
            }
          );
        } catch (_setErr) {
          // 扩展重载中
        }
      });
    } catch (_err) {
      // 扩展重载中
    }
  }

  /** 200 回包：按 client 更新（没带 = 服务端已撤销限流，恢复默认）。 */
  function noteServerClientConfig(cfg) {
    const c = cfg && typeof cfg === "object" ? cfg : {};
    const gap = Math.floor(Number(c.min_interval_ms) || 0);
    const nextGap = gap > 0 ? Math.min(60000, gap) : 0;
    const mb = Math.floor(Number(c.max_batch) || 0);
    const nextBatch = mb > 0 ? Math.min(MAX_BATCH_TOKENS, mb) : 0;
    const nextHotOff = c.hot_lane === false;
    if (
      nextGap === serverMinIntervalMs &&
      nextBatch === serverMaxBatch &&
      nextHotOff === serverHotLaneOff
    ) {
      return;
    }
    serverMinIntervalMs = nextGap;
    serverMaxBatch = nextBatch;
    serverHotLaneOff = nextHotOff;
    debugInfo("server-throttle:config", { nextGap, nextBatch, nextHotOff });
    persistServerThrottleState();
  }

  /** 429 / 503：按 Retry-After（或 body.retry_after_sec）全局暂停 /modes。 */
  function noteServerPause(res, data) {
    let sec = Number(res?.headers?.get?.("Retry-After"));
    if (!Number.isFinite(sec) || sec <= 0) sec = Number(data?.retry_after_sec);
    if (!Number.isFinite(sec) || sec <= 0) sec = res?.status === 429 ? 10 : 60;
    sec = Math.min(SERVER_PAUSE_MAX_SEC, Math.max(SERVER_PAUSE_MIN_SEC, sec));
    const until = Date.now() + sec * 1000;
    if (data?.client) noteServerClientConfig(data.client);
    if (until <= serverPauseUntil) return;
    serverPauseUntil = until;
    debugInfo("server-throttle:pause", { status: res?.status, sec });
    persistServerThrottleState();
  }

  /** 还要等多久才能发下一个 /modes（暂停期 + 最小间隔），0 = 现在就能发。 */
  function serverThrottleWaitMs() {
    const now = Date.now();
    const pauseMs = serverPauseUntil > now ? serverPauseUntil - now : 0;
    const gapMs =
      serverMinIntervalMs > 0 && lastModesSentAt
        ? Math.max(0, lastModesSentAt + serverMinIntervalMs - now)
        : 0;
    return Math.max(pauseMs, gapMs);
  }

  try {
    chrome.storage.local.get(SERVER_THROTTLE_STORE_KEY, (got) => {
      void chrome.runtime?.lastError;
      if (applyServerThrottleState(got?.[SERVER_THROTTLE_STORE_KEY])) {
        persistServerThrottleState(true);
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[SERVER_THROTTLE_STORE_KEY]) return;
      applyServerThrottleState(changes[SERVER_THROTTLE_STORE_KEY].newValue);
    });
  } catch (_err) {
    // 扩展重载中
  }

  /** Per-token backoff for API soft misses; prevents a zero-delay /modes loop. */
  const missingRetryState = new Map();
  /** GMGN only: one deferred requeue timer per token after miss/fail. */
  const gmgnMissingRequeueTimers = new Map();
  /** 搜索弹层未命中缓存的 token：立刻 /modes，不进战壕 80ms 缺参窗。 */
  const searchOverlayModesTokens = new Set();
  /** 最近一次确认存在热工作（视口/新创建未画）的墙钟，用于退热 */
  let lastGmgnHotWorkAt = 0;
  let scanScheduled = false;
  let lastScanAt = 0;
  /** Wall clock of last completed scanVisibleCards (watchdog uses this). */
  let persistentCacheReady = false;
  let persistentCacheReadyWaiters = [];
  let lastResumeAt = 0;
  let lastHardResetAt = 0;
  /** performance.now() / Date when tab became hidden (0 if visible). */
  let hiddenSinceMs = 0;
  /** Until this timestamp, always remount badges (skip idempotent short-circuit). */
  /** Live display toggles from popup (chrome.storage). */
  let displayPrefs = { ...DEFAULT_DISPLAY_PREFS };
  let symbolStylePrefs = { enabled: false, syncBorder: false, rules: [] };
  /** dark | light — badge chrome colors */
  let badgeTheme = DEFAULT_BADGE_THEME;
  /** dark theme: solid card-like bg (#0d1110) when true */
  let badgeSolidDark = DEFAULT_BADGE_SOLID_DARK;
  /** { gmgn|debot: { enabled, x, y } } */
  let badgeOffsets = {
    gmgn: { ...DEFAULT_BADGE_OFFSETS.gmgn },
    debot: { ...DEFAULT_BADGE_OFFSETS.debot }
  };
  /** Popup toggle: allow dragging a badge on page to set absolute coords. */
  let badgeDragEdit = false;
  /** Active pointer drag state (one badge only). */
  let badgeDragState = null;
  let badgeDragHandlersInstalled = false;
  /** Cached GMGN "总税率" label node (invalidated on SPA). */
  let taxRateLabelCache = { el: null, at: 0 };
  let pipelineWatchdogId = null;
  /** Scan timers scheduled with force (must not leave scanScheduled stuck). */
  let scanTimerIds = [];
  /** WeakMap card -> { at, el } for Debot mount reuse. Replaced on SPA (fresh map). */
  let debotMountCache = new WeakMap();
  /** GMGN only: card -> { at, el } Tax chip mount (findTaxTag). Replaced on SPA. */
  let gmgnTaxMountCache = new WeakMap();
  /** card -> last extracted full CA (skip deep scan when stable). Replaced on SPA. */
  let cardTokenCache = new WeakMap();
  /** @type {WeakMap<Element, { token: string|null, at: number }>} */
  let hrefTokenCache = new WeakMap();
  /** card → { tok, at, quote } Tax-outer pool symbol. Replaced on SPA. */
  let poolQuoteDomCache = new WeakMap();
  /** card → { tok, at, quote } Tax-inner single dividend stem. */
  let taxDivDomCache = new WeakMap();
  /** card → { tok, at, syms } Tax-inner basket stems. */
  let taxBasketDomCache = new WeakMap();
  let lastScrubIdentityAt = 0;
  let lastScrubHrefAt = 0;
  let lastViewportQuickAt = 0;
  let badgeForbiddenCache = new WeakMap();
  /** GMGN panel classification cache; replaced on SPA route changes. */
  let gmgnPanelProbeCache = new WeakMap();
  /** GMGN only: suppress mutation scans until this wall time (scroll settle). */
  let gmgnScrollQuietUntil = 0;
  /** GMGN only: one-shot scan after scroll stops. */
  let gmgnScrollResumeTimer = null;
  /** Whether the current scroll window touched a badge-bearing surface. */
  let gmgnScrollResumeNeedsScan = false;
  /** Last allowed GMGN scroller; lets settle fill only the column the user moved. */
  let gmgnScrollResumeTarget = null;
  /** Forbidden scroller gets a targeted residue cleanup after settle, never a scan. */
  let gmgnForbiddenScrollTarget = null;
  let gmgnForbiddenScrollTargetCache = new WeakMap();
  /** Debot/Gungnir: suppress mutation scans while virtual rows are recycling. */
  let debotScrollQuietUntil = 0;
  let debotScrollResumeTimer = null;
  /** Last Debot column scroller; settle paints only the column the user moved. */
  let debotScrollResumeTarget = null;
  let lastPersistWallMs = 0;
  let mutationDebounceTimer = null;
  /** Route key for SPA detection (ignore volatile ref=). */
  let lastRouteKey = getRouteKey();
  /** Until this time, mutations only mark dirty (no scan storm mid-rebuild). */
  let spaQuietUntil = 0;
  /** DOM mutated during SPA quiet — flush one scan when quiet ends. */
  let spaDomDirty = false;
  let spaNavCoalesceTimer = null;
  let spaNavScanTimers = [];
  let routePollId = null;
  /** Cached list roots for scoped query (observer always on documentElement). */
  let scanRootsCache = { at: 0, roots: [] };
  const SCAN_ROOTS_TTL_MS = 6000;
  /** Count completed scans — run expensive cleanup sparsely. */
  let scanGeneration = 0;
  /** GMGN home: next visible row index for three-column round-robin hole filling. */
  let gmgnSteadyRoundRobinRow = 0;
  let debotSteadyRoundRobinRow = 0;
  /** collectListReturnAnchorsRoundRobin 上一次是否因 cap 没走完所有行。 */
  let roundRobinLastTruncated = false;
  /** Last bound observer roots (skip rebind when identity unchanged). */
  let lastObserverRoots = [];
  let gmgnObserverRefreshTimer = null;
  let debotObserverRefreshTimer = null;
  /** Next scan only walks dialog + side-board roots (skip K-line header thrash). */
  let pendingLightScan = false;
  /** Debot/Gungnir: force-paint token header until success or timeout after SPA. */
  let debotTokenHeaderWatchId = null;
  let debotTokenHeaderWatchUntil = 0;
  /** MutationObserver until Debot token header badge appears (SPA activation). */
  let debotHeaderDomObs = null;
  let debotHeaderDomObsLastPaintAt = 0;
  /** MutationObserver for list-return when columns mount late (GMGN/Debot). */
  let listReturnDomObs = null;
  let listReturnDomObsLastAt = 0;
  let listReturnDomObsUntil = 0;
  /** Always-on while Debot/Gungnir tab lives — does not depend on SPA detect. */
  let debotTokenGuardianId = null;
  /** Quiet-end flush timer (spaDomDirty → one full scan). */
  let spaQuietFlushTimer = null;
  /** After click on /token/ — keep header force-paint until this time. */
  let debotTokenClickArmUntil = 0;
  /** Freeze outgoing list writes until the real token header accepts a badge. */
  let tokenEnterTransitionUntil = 0;
  /** Never run speculative header scans in the host's first route-render slice. */
  let tokenEnterPaintAfter = 0;
  let tokenEnterExpireTimer = 0;
  let tokenEnterKickTimers = [];
  /** Freeze list writes after token -> list URL commit until real trench cards mount. */
  let listReturnTransitionUntil = 0;
  let listReturnTransitionTimer = null;
  /** Short-lived GMGN transition probe cache; prevents repeated layout reads during mount bursts. */
  let gmgnTrenchProbeCache = { at: 0, roots: [], ready: false };
  let gmgnTrenchRootsCache = { at: 0, roots: [] };
  /** PumpSub roots still owned by the token page when a list return begins. */
  let gmgnOutgoingTrenchRoots = new WeakSet();
  /** Throttle immediate mutation header paint. */
  let debotHeaderMutPaintAt = 0;
  /** Wall time of last force full-scan (not light). */
  let lastForceFullScanAt = 0;
  /** Coalesce timer for deferred force full-scan. */
  let forceFullScanCoalesceTimer = null;
  /** Last full-scan from guardian/watch while header missing. */
  let lastDebotHeaderFullScanAt = 0;
  /** findDebotTokenHeaderCard short cache. */
  let debotHeaderFindCache = { at: 0, key: "", el: null };
  /** Positive hasDebotTokenHeaderBadge short cache. */
  let debotHeaderBadgeOkUntil = 0;
  let debotHeaderBadgeOkEl = null;
  /**
   * token→list SPA soft window: viewport-first, smaller budget, no offscreen thrash.
   * Wall-clock until this time (0 = inactive).
   */
  let spaListReturnUntil = 0;
  /** First wave: only paint from modeCache / persistent cache (skip extract+queue). */
  let spaListReturnCacheOnlyUntil = 0;
  /** Prev route was token detail (for settle classification). */
  let spaSettleFromToken = false;
  /** List-return keep-alive timer id. */
  let listReturnKeepAliveId = null;
  /** Overlay (search/history) fast-paint window until this wall time. */
  let overlayFastUntil = 0;
  /** Last known overlay open edge (arm dense kicks on open). */
  let lastOverlayOpen = false;
  /** GMGN search panel root short cache. */
  let gmgnSearchPanelCache = { el: null, at: 0 };
  /** quickHasOpenOverlay short cache (mutation thrash). */
  let overlayDetectCache = { at: 0, open: false };
  /** Consecutive Debot header miss ticks (guardian backoff). */
  let debotHeaderMissStreak = 0;
  /** Wall time when Debot header miss streak started. */
  let debotHeaderMissSince = 0;
  /** GMGN token multi-panel: keep header + left trench painting (cross-browser). */
  let gmgnTokenGuardianId = null;
  let gmgnHeaderMissSince = 0;
  /** Coalesced header repairs after React replaces the address row. */
  let gmgnHeaderRepairTimer = null;
  let debotHeaderRepairTimer = null;
  /** GMGN token-page TokenItem rows changed since the last targeted pass. */
  const gmgnEmbeddedDirtyCards = new Set();
  let gmgnEmbeddedDirtyTimer = null;
  /** True while the tall GMGN token-page col-resize handle is being dragged. */
  let gmgnTrenchResizeActive = false;
  let gmgnTrenchResizeQuietUntil = 0;
  let gmgnTrenchResizeDirty = false;
  let gmgnTrenchResizeSettleTimer = null;
  /** Stable header badge reference; avoids document geometry reads per mutation batch. */
  let gmgnHeaderBadgeCache = { token: "", el: null };
  /** Coalesced GMGN search-overlay pass and its one allowed late-DOM retry. */
  let gmgnOverlayPaintTimer = null;
  let gmgnOverlayRetryTimer = null;
  let lastOverlayFastStats = { painted: 0, queued: 0, seen: 0 };

  hydratePersistentCache();
  ensureGmgnQuotesCatalog();
  hydrateDisplayPrefs();
  installFeeTooltipGuards();
  hydrateBadgeTheme();
  hydrateBadgeSolidDark();
  hydrateBadgeUpper();
  hydrateBadgeOffsets();
  hydrateBadgeDragEdit();
  hydrateTaxRecvHidePrefs();
  watchDisplayPrefs();
  installTaxRecvHideBridge();
  installHostFeeBridge();
  startPipelineWatchdog();
  installHistoryHooks();
  // Main-world history notification fires only after the host commits push/replaceState.
  // This avoids GMGN's random 0-500ms route-poller delay without touching click events.
  // Also injects listen-only fetch/XHR hooks for tax-recv map (page-hook.js).
  installPageWorldSpaHook();
  startPageHookGuardian();
  // Route hooks + the 500ms poller observe navigation after the host commits it. Do not
  // run extension work in the capture phase of the site's token-link click handlers.
  installOverlayOpenArm();
  startRoutePoller();
  if (location.hostname.endsWith("gmgn.ai")) {
    startGmgnTokenGuardian();
  } else {
    startDebotTokenGuardian();
  }

  function createSiteStrategy() {
    if (location.hostname.endsWith("gmgn.ai")) return createGmgnStrategy();
    // debot.ai / gungnir.bot share the same Vite+MUI frontend (same asset hashes & APIs).
    if (location.hostname.endsWith("debot.ai") || location.hostname.endsWith("gungnir.bot")) {
      return createDebotStrategy();
    }
    return null;
  }

  function createGmgnStrategy() {
    return {
      name: "gmgn",
      getCandidateNodes: getGmgnCandidateNodes,
      findCard(node) {
        // Token detail header only when the candidate sits inside the metrics strip.
        // Side board / 新创建 list on the same URL must still climb (0.4.9).
        if (isGmgnTokenPage()) {
          const root = findGmgnTokenPageRoot();
          if (root && (node === root || root.contains(node))) {
            // 顶栏 ticker 误爬到 header 壳时仍禁（K 线真 header 由 tryPaint 单独管）
            if (isGmgnTopTickerOrChrome(node)) {
              return null;
            }
            return root;
          }
        }
        const card = climbGmgnListCard(node);
        // Resolve the visual card before applying the unified gate. Raw anchors
        // and short-address leaves are not card geometry and can match the
        // legacy side-rail fallback by themselves.
        if (card && isBadgeMountForbidden(card)) return null;
        return card;
      },
      extractToken(card) {
        if (card?.dataset?.flapOverlayCard === "1") {
          return (
            normalizeToken(card.getAttribute?.("href") || "") ||
            extractCardTokenFromAttrs(card)
          );
        }
        // URL CA only for the token-page header root — never paint list rows with page CA.
        if (isGmgnTokenPage() && isGmgnTokenHeaderCard(card)) {
          return extractTokenFromUrl() || extractCardTokenFromAttrs(card);
        }
        return extractCardTokenFromAttrs(card);
      },
      findIconTarget(card) {
        if (card?.dataset?.flapOverlayCard === "1") {
          return markGmgnOverlayAddressCard(card);
        }
        if (isGmgnTokenPage() && isGmgnTokenHeaderCard(card)) {
          // 0.4.50: address ONLY — never 总税率 (user: 徽章必须在地址旁).
          return findGmgnHeaderAddressMount();
        }
        if (isInsideOverlayDialog(card)) {
          // 普通扫卡在弹层里可能爬到行内的「头像+名称」块（约 261×56，也含短地址），
          // 挂进去会落在 overflow:hidden 名称列里、压住短地址。统一挂到整行 TokenItem 上。
          const row = card.closest?.("[href*='/token/']");
          return markGmgnOverlayAddressCard(row instanceof HTMLElement ? row : card);
        }
        // K-line trench default placement is strict: only the card's real Tax chip.
        // Falling back to the short-CA row can escape into avatar/trade-control columns.
        const taxMount = findTaxTag(card);
        if (taxMount) {
          // Header and overlays returned above. Every remaining token-page card
          // must stay inside its own Tax row, including the first row whose top
          // can sit above the generic trench geometry threshold.
          if (
            isGmgnTokenPage() ||
            card.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
          ) {
            taxMount.dataset.flapMount = "gmgn-trench-tax";
          }
          return taxMount;
        }
        // GMGN 用户关闭「税收」展示时无 Tax 芯片 → 挂代币名行（与 Tax 同高度带）
        const nameMount = findGmgnTrenchNameMount(card);
        if (nameMount) return nameMount;
        if (isGmgnTokenPage() && isGmgnTokenTrenchSidebarEl(card)) {
          const row = card.querySelector?.(".trenches-tax");
          if (row instanceof HTMLElement) {
            row.dataset.flapMount = "gmgn-trench-tax";
            return row;
          }
        }
        // 主战壕列：无 Tax/名行时不挂短地址行（会掉到头像/合约下方）。
        if (isGmgnFixedTrenchCard(card)) return null;
        // Token-page side cards must never fall back to the short-address row:
        // overflow wrappers can make that path climb into avatar/trade columns.
        if (isGmgnTokenPage()) return null;
        // Search/history rows may legitimately have no Tax chip.
        return findCompactRowMount(card);
      },
      placeIcon(target, icon) {
        if (target?.dataset?.flapMount === "gmgn-overlay-address") {
          placeGmgnOverlayAddressBadge(target, icon);
          return;
        }
        if (target?.dataset?.flapMount === "gmgn-overlay-liquidity-head") {
          clearAbsoluteBadgeStyles(icon);
          delete icon.dataset.feeOx;
          delete icon.dataset.feeOy;
          icon.dataset.feePosMode = "default";
          icon.dataset.feeOverlayPos = "liquidity-head";
          target.insertAdjacentElement("afterbegin", icon);
          return;
        }
        if (target?.dataset?.flapMount) {
          placeGmgnTokenIcon(target, icon);
          return;
        }
        // Put badge outside the narrow Tax chip / overflow:hidden wrappers.
        placeBesideTaxChip(target, icon);
      }
    };
  }

  /** GMGN list / dialog row card (scoped climb — not full-page walk). */
  function climbGmgnListCard(node) {
    // isOverlayFast / panel contains: history rows ~44–56px need short thresholds (0.4.38).
    const inDialog = isInsideOverlayDialog(node) || isOverlayFast();
    const minHeight = inDialog ? 36 : 58;
    const maxHeight = inDialog ? 140 : 280;
    const minWidth = inDialog ? 160 : 200;
    return (
      climbToCard(node, {
        maxDepth: 10,
        maxHeight,
        minWidth,
        minHeight,
        requireFeeTag: true
      }) ||
      climbToCard(node, {
        maxDepth: 10,
        maxHeight,
        minWidth,
        minHeight,
        requireFeeTag: false
      })
    );
  }

  function isGmgnTokenHeaderCard(card) {
    if (!(card instanceof HTMLElement) || !isGmgnTokenPage()) return false;
    if (card.dataset.flapOverlayCard === "1") return false;
    const root = findGmgnTokenPageRoot();
    return !!(root && card === root);
  }

  function isInsideOverlayDialog(node) {
    if (!(node instanceof HTMLElement)) return false;
    try {
      if (node.closest?.('[role="dialog"], [role="alertdialog"]')) return true;
      // Debot/Gungnir: MUI modal paper without role sometimes.
      if (node.closest?.(".MuiModal-root, .MuiDialog-root, [class*='Modal']")) return true;
      // GMGN panel climb is expensive — only when overlay window is active (0.4.42).
      if (isOverlayFast() || (overlayDetectCache.open && Date.now() - overlayDetectCache.at < 2000)) {
        const panel = findGmgnSearchPanelRoot();
        if (panel && panel.contains(node)) return true;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /** True while overlay-fast window active (dialog-only scan priority). */
  function isOverlayFast() {
    return overlayFastUntil > 0 && Date.now() < overlayFastUntil && quickHasOpenOverlay();
  }

  /**
   * GMGN search / 历史代币 panel root (no role=dialog on many builds).
   * Cached briefly — mutation thrash must not re-climb every node.
   */
  function findGmgnSearchPanelRoot() {
    if (!location.hostname.endsWith("gmgn.ai")) return null;
    const now = Date.now();
    const cached = gmgnSearchPanelCache.el;
    if (cached instanceof HTMLElement && cached.isConnected && now - gmgnSearchPanelCache.at < 2500) {
      return cached;
    }
    let best = null;
    try {
      const inputs = document.querySelectorAll(GMGN_OVERLAY_INPUT_SELECTOR);
      for (let i = 0; i < Math.min(inputs.length, 8); i += 1) {
        const inp = inputs[i];
        if (!(inp instanceof HTMLElement)) continue;
        const ir = inp.getBoundingClientRect();
        if (ir.width < 100 || ir.top < 20 || ir.bottom > window.innerHeight) continue;
        let p = inp.parentElement;
        for (let d = 0; p && d < 12; d += 1) {
          if (!(p instanceof HTMLElement)) break;
          const r = p.getBoundingClientRect();
          if (
            r.width >= 320 &&
            r.width <= window.innerWidth * 0.92 &&
            r.height >= 200 &&
            r.height <= window.innerHeight * 0.92 &&
            r.top > 20
          ) {
            best = p;
          }
          p = p.parentElement;
        }
        if (best) break;
      }
    } catch (_err) {
      best = null;
    }
    gmgnSearchPanelCache = { el: best, at: now };
    return best;
  }

  /**
   * Arm dense dialog-first paints when search/history opens.
   * Goal: cache-hit badges ≤1s; cold still mark+queue immediately.
   */
  function armOverlayFastScan(reason) {
    overlayFastUntil = Date.now() + OVERLAY_FAST_MS;
    scanRootsCache = { at: 0, roots: [] };
    gmgnSearchPanelCache = { el: null, at: 0 };
    // Do not wait SPA quiet for overlay UX.
    if (Date.now() < spaQuietUntil) spaQuietUntil = 0;
    const kick = (ms) => {
      window.setTimeout(() => {
        if (!isExtensionContextValid() || !isTabVisible()) return;
        if (!quickHasOpenOverlay()) {
          overlayFastUntil = 0;
          return;
        }
        overlayFastUntil = Date.now() + Math.max(0, OVERLAY_FAST_MS - ms);
        try {
          fastPaintOverlayFromCache();
        } catch (_err) {
          // ignore
        }
        // light + immediate: dialog roots preferred under overlay-fast.
        scheduleScan(0, {
          force: true,
          immediate: true,
          light: true,
          bypassForceGap: true
        });
      }, ms);
    };
    debugInfo("overlay:arm", { reason });
    kick(0);
    kick(100);
    kick(280);
    kick(650);
  }

  function cancelGmgnOverlayPaint() {
    if (gmgnOverlayPaintTimer) window.clearTimeout(gmgnOverlayPaintTimer);
    if (gmgnOverlayRetryTimer) window.clearTimeout(gmgnOverlayRetryTimer);
    gmgnOverlayPaintTimer = null;
    gmgnOverlayRetryTimer = null;
  }

  /** One cache-first GMGN overlay pass; retry once only when result rows mounted late. */
  function scheduleGmgnOverlayPaint(reason, delayMs = 150, allowLateDomRetry = true) {
    if (!isGmgnHost() && !isDebotHost()) return;
    if (gmgnOverlayPaintTimer) window.clearTimeout(gmgnOverlayPaintTimer);
    if (allowLateDomRetry && gmgnOverlayRetryTimer) {
      window.clearTimeout(gmgnOverlayRetryTimer);
      gmgnOverlayRetryTimer = null;
    }
    gmgnOverlayPaintTimer = window.setTimeout(() => {
      gmgnOverlayPaintTimer = null;
      if (!isExtensionContextValid() || !isTabVisible() || !quickHasOpenOverlay()) {
        cancelGmgnOverlayPaint();
        return;
      }
      if (isDebotHost()) {
        scanRootsCache = { at: 0, roots: [] };
        try {
          ensureDocumentObserver();
        } catch (_obs) {
          // ignore
        }
      }
      overlayFastUntil = Date.now() + OVERLAY_FAST_MS;
      try {
        fastPaintOverlayFromCache();
      } catch (_err) {
        return;
      }
      debugInfo("overlay:gmgn-pass", { reason, ...lastOverlayFastStats });
      const followSwap =
        /type-search/.test(String(reason || "")) || isDebotHost();
      if (allowLateDomRetry && (lastOverlayFastStats.seen === 0 || followSwap)) {
        gmgnOverlayRetryTimer = window.setTimeout(() => {
          gmgnOverlayRetryTimer = null;
          scheduleGmgnOverlayPaint(`${reason}-late-dom`, 0, false);
        }, followSwap ? 480 : 240);
      }
    }, Math.max(0, delayMs));
  }

  /**
   * Cache-first paint for open search/history rows (no full trench walk).
   * @returns {number} painted count
   */
  function fastPaintOverlayFromCache() {
    lastOverlayFastStats = { painted: 0, queued: 0, seen: 0 };
    if (!isExtensionContextValid() || !quickHasOpenOverlay()) return 0;
    const t0 = performance.now();
    const roots = [];
    collectOpenDialogRoots(roots);
    if (!roots.length) {
      const panel = findGmgnSearchPanelRoot();
      if (panel) roots.push(panel);
    }
    if (!roots.length) return 0;

    let painted = 0;
    let queued = 0;
    const seen = new Set();
    const maxPaint = OVERLAY_MAX_CARDS;

    for (let ri = 0; ri < roots.length; ri += 1) {
      const root = roots[ri];
      if (!root?.querySelectorAll) continue;
      // GMGN 只认站内 /bsc/token/ 路由；`/token/bsc/` 是 Debot 路由，在 GMGN 上只会命中外链（如 CMC 官网）。
      const anchors = root.querySelectorAll(
        isGmgnHost() ? "[href*='/bsc/token/0x']" : "[href*='/bsc/token/0x'], [href*='/token/bsc/']"
      );
      const lim = Math.min(anchors.length, OVERLAY_MAX_CANDIDATES);
      for (let i = 0; i < lim; i += 1) {
        if (painted >= maxPaint) break;
        const a = anchors[i];
        if (!(a instanceof HTMLElement)) continue;
        if (isGmgnHost() && !isGmgnSiteTokenLink(a)) continue;
        const href = a.getAttribute("href") || a.href || "";
        if (!isBscTaxTokenHref(href)) continue;
        const token = normalizeToken(href);
        if (!token) continue;
        // GMGN search rows have a stable outer token link. Never fall through to
        // the generic page scanner here: on token pages that fallback also probes
        // the K-line header and forces layout while the search results are mounting.
        const card = isGmgnHost()
          ? findGmgnOverlayCard(a)
          : (siteStrategy.findCard && siteStrategy.findCard(a)) ||
            quickClimbCardFromTokenLink(a);
        // 0.4.51: dedupe by card only — same CA may appear on multiple overlay rows.
        if (!(card instanceof HTMLElement) || seen.has(card)) continue;
        // 搜索「钱包」区 / 追踪弹层：禁止挂徽章
        // Gate the resolved row only; applying card geometry to the raw anchor
        // can classify ordinary short-address leaves as side-rail chips.
        if (isBadgeMountForbidden(card)) {
          wipeForbiddenMountBadges(card, true);
          continue;
        }
        if (
          !isGmgnHost() &&
          !isInsideOverlayDialog(card) &&
          !roots.some((r) => r.contains(card))
        ) {
          // Prefer rows clearly in overlay; skip trench ghosts under the panel.
          const cr = card.getBoundingClientRect();
          if (cr.top < 40 || cr.height > 200) continue;
        }
        card.dataset.flapOverlayCard = "1";
        seen.add(card);
        const entry = getEntryForCard(card, token);
        if (isHostOnlyPoolAddr(token)) {
          if (
            entry &&
            !isFeeLoadingEntry(entry) &&
            paintListCardFromCacheFast(card, token, entry)
          ) {
            painted += 1;
          }
          continue;
        }
        if (overlayHasModesResult(entry)) {
          if (paintListCardFromCacheFast(card, token, entry)) painted += 1;
          continue;
        }
        queueSearchOverlayModes(token, href);
        if (paintLoadingBadgeAndQueue(card, token, { searchOverlay: true })) painted += 1;
        queued += 1;
      }
      // Short CA leaves without full href (some history rows).
      if (painted < maxPaint) {
        const leaves = root.querySelectorAll("a, span, div, p");
        const lmax = Math.min(leaves.length, 120);
        for (let i = 0; i < lmax; i += 1) {
          if (painted >= maxPaint) break;
          const el = leaves[i];
          if (!(el instanceof HTMLElement)) continue;
          const t = (el.textContent || "").trim();
          if (t.length > 22 || !TARGET_SHORT_TOKEN_RE.test(t)) continue;
          const card = isGmgnHost()
            ? findGmgnOverlayCard(el)
            : (siteStrategy.findCard && siteStrategy.findCard(el)) ||
              quickClimbCardFromTokenLink(el);
          if (!(card instanceof HTMLElement) || seen.has(card)) continue;
          seen.add(card);
          card.dataset.flapOverlayCard = "1";
          const leafHref = card.getAttribute("href") || readCardTokenHref(card) || "";
          if (leafHref && !isBscTaxTokenHref(leafHref)) continue;
          const token = isGmgnHost()
            ? normalizeToken(leafHref || card.getAttribute("href") || "")
            : siteStrategy.extractToken(card);
          if (!token) continue;
          const entry = getEntryForCard(card, token);
          if (isHostOnlyPoolAddr(token)) {
            if (
              entry &&
              !isFeeLoadingEntry(entry) &&
              paintListCardFromCacheFast(card, token, entry)
            ) {
              painted += 1;
            }
            continue;
          }
          if (overlayHasModesResult(entry)) {
            if (paintListCardFromCacheFast(card, token, entry)) painted += 1;
            continue;
          }
          queueSearchOverlayModes(token, leafHref);
          if (paintLoadingBadgeAndQueue(card, token, { searchOverlay: true })) painted += 1;
          queued += 1;
          try {
            card.dataset[CARD_MARK] = token;
            card.setAttribute(CARD_DATA, token);
          } catch (_err) {
            // ignore
          }
        }
      }
    }

    if (queued > 0) {
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
    }
    debugInfo("overlay:fast-paint", {
      painted,
      queued,
      ms: Math.round(performance.now() - t0)
    });
    lastOverlayFastStats = { painted, queued, seen: seen.size };
    try {
      scheduleSearchOverlayHideApply(60);
    } catch (_hide) {
      // ignore
    }
    return painted;
  }

  function isDebotTickerChip(el) {
    if (!(el instanceof HTMLElement)) return false;
    try {
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.height <= 40 && r.top >= 0 && r.top < 96 && r.width > 0 && r.width < 280;
    } catch (_err) {
      return false;
    }
  }

  /** Debot 战壕 href：BSC 全量 /token/bsc/（含 Genius 随机尾号）+ Flap/Four 尾号 + RH。 */
  const DEBOT_TRENCH_HREF_SEL =
    "a[href*='/token/bsc/'], [href*='/token/bsc/'], " +
    "[href*='/token/'][href*='8888'], [href*='/token/'][href*='7777'], " +
    "[href*='/token/'][href*='ffff'], a[href*='/token/robinhood/']";

  function isDebotTrenchRowCard(el) {
    if (!(el instanceof HTMLElement)) return false;
    const href = el.getAttribute("href") || "";
    if (!/\/token\//i.test(href)) return false;
    if (isDebotTickerChip(el)) return false;
    const rh = isRobinhoodTokenRouteHref(href);
    if (rh) {
      // mixed 战壕：Robinhood 卡尾号随机，几何仍按行卡。
    } else {
      if (!isBscTokenRouteHref(href)) return false;
    }
    try {
      const r = el.getBoundingClientRect();
      return (
        r.width >= DEBOT_TRENCH_ROW_MIN_W &&
        r.height >= DEBOT_TRENCH_ROW_MIN_H &&
        r.height <= DEBOT_TRENCH_ROW_MAX_H
      );
    } catch (_err) {
      return false;
    }
  }

  function climbDebotListCard(node) {
    if (!(node instanceof HTMLElement)) return null;
    const row = node.closest?.('a[href*="/token/"]');
    if (row instanceof HTMLElement && isDebotTrenchRowCard(row)) {
      if (isDebotSideRailCard(row) || isBadgeMountForbidden(row)) return null;
      return row;
    }
    const card = climbToCard(node, {
      maxDepth: 8,
      maxHeight: DEBOT_TRENCH_ROW_MAX_H,
      minWidth: DEBOT_TRENCH_ROW_MIN_W,
      minHeight: DEBOT_TRENCH_ROW_MIN_H,
      requireFeeTag: false
    });
    if (!card) return null;
    if (isDebotSideRailCard(card) || isBadgeMountForbidden(card)) return null;
    try {
      const r = card.getBoundingClientRect();
      if (r.height > DEBOT_TRENCH_ROW_MAX_H) return null;
    } catch (_err) {
      // ignore
    }
    return card;
  }

  function createDebotStrategy() {
    return {
      name: "debot",
      getCandidateNodes: getDebotCandidateNodes,
      findCard(node) {
        // Token detail header: map nodes in top header strip to a stable header card.
        if (isDebotTokenPage()) {
          const header = findDebotTokenHeaderCard();
          if (header && (node === header || header.contains(node))) {
            return header;
          }
        }
        const card = climbDebotListCard(node);
        if (isDebotTokenPage() && card && !isDebotTokenHeaderCard(card)) {
          return card;
        }
        return card;
      },
      extractToken(card) {
        if (isDebotTokenPage()) {
          return extractDebotTokenPageToken(card);
        }
        return extractCardHrefToken(card) || extractCardTokenFromAttrs(card);
      },
      findIconTarget(card) {
        return findDebotIconTarget(card);
      },
      placeIcon(target, icon) {
        placeDebotIcon(target, icon);
      }
    };
  }

  /** e.g. /bsc/token/0x… or /token/bsc/0x… */
  function isGmgnTokenPage() {
    return /\/token\//i.test(location.pathname || "") && location.hostname.endsWith("gmgn.ai");
  }

  /** Debot / Gungnir token detail only（双站同形: /token/bsc/0x…）. */
  function isDebotTokenPage() {
    if (!isDebotLikeHost()) return false;
    return /\/token\//i.test(location.pathname || "");
  }

  /**
   * Debot token page: never force URL CA onto every climbed card (SPA meme leftovers).
   * URL CA only for header card / when short CA matches URL.
   */
  function extractDebotTokenPageToken(card) {
    const urlTok = extractTokenFromUrl();
    const fromHref = extractCardHrefToken(card);
    const fromAttrs = extractCardTokenFromAttrs(card);
    const fromDom = fromHref || fromAttrs;
    if (fromDom) {
      if (!urlTok || fromDom === urlTok) return fromDom;
      if (!isDebotTokenHeaderCard(card)) return fromDom;
    }
    if (urlTok && isDebotTokenHeaderCard(card)) return urlTok;
    if (urlTok && cardStillMatchesToken(card, urlTok)) return urlTok;
    return fromDom || null;
  }

  /** Inject header mount as candidate after SPA (DOM late). */
  function getDebotCandidateNodes() {
    const light = pendingLightScan;
    const nodes = getCandidateNodes();
    if (!isDebotTokenPage() || light) return nodes;
    const header = findDebotTokenHeaderCard();
    if (header) {
      // Prefer a short-CA / title leaf inside header as candidate seed.
      const seed =
        findDebotShortAddressNode(header) ||
        header.querySelector?.("a[href*='0x'], h1, h2, h3, [class*='title']") ||
        header;
      if (seed instanceof HTMLElement && !nodes.includes(seed)) {
        nodes.unshift(seed);
      }
      if (!nodes.includes(header)) nodes.unshift(header);
    }
    return nodes.slice(0, MAX_CANDIDATES_PER_SCAN);
  }

  /**
   * Stable top header strip on Debot/Gungnir token page (name + short CA + badge row).
   * js-mcp 0.4.26: pure short CA is often a leaf DIV (not span/a), row height ~14–20px.
   * 0.4.29: short TTL cache — called from guardian/watch/mutation many times/sec.
   */
  function findDebotTokenHeaderCard() {
    const cacheKey = getRouteKey();
    const ttl =
      debotHeaderFindCache.el == null
        ? DEBOT_HEADER_FIND_NULL_CACHE_MS
        : DEBOT_HEADER_FIND_CACHE_MS;
    if (
      debotHeaderFindCache.key === cacheKey &&
      Date.now() - debotHeaderFindCache.at < ttl
    ) {
      if (
        debotHeaderFindCache.el &&
        document.contains(debotHeaderFindCache.el)
      ) {
        return debotHeaderFindCache.el;
      }
      if (debotHeaderFindCache.el == null) return null;
    }

    const found = findDebotTokenHeaderCardUncached();
    debotHeaderFindCache = { at: Date.now(), key: cacheKey, el: found };
    return found;
  }

  /**
   * Debot/Gungnir K-line header short-CA leaf (logged-in).
   * js-mcp 0.4.47: left sidebar + ticker make document-order first-220 miss the header CA
   * (`0xe2...7777` lives under title row; full CA is on [title="0x…"]). Prefer title/ca-text.
   */
  function isLargeTokenLinkCardNode(el) {
    if (!(el instanceof HTMLElement)) return false;
    try {
      const link = el.closest?.('a[href*="/token/"]');
      if (link instanceof HTMLElement) {
        const r = link.getBoundingClientRect();
        // Debot war-room rows are large token links (about 500x129 in the 3-col board).
        if (r.width >= 180 && r.height >= 64) return true;
      }
      const card = el.closest?.(
        ".MuiCard-root, .MuiPaper-root, [class*='Card'], article, li"
      );
      if (card instanceof HTMLElement && card.querySelector?.('a[href*="/token/"]')) {
        const r = card.getBoundingClientRect();
        if (r.width >= 180 && r.height >= 64) return true;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  function findDebotHeaderShortCaLeaf(urlTok) {
    const inTopBand = (el) => {
      try {
        const r = el.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.height <= 48 &&
          r.bottom > 0 &&
          r.top < Math.min(window.innerHeight, 360) &&
          r.left >= 0 &&
          r.left < window.innerWidth
        );
      } catch (_err) {
        return false;
      }
    };

    // 1) Full CA on title attribute (Debot MuiTypography ca-text wrapper).
    try {
      const titled = document.querySelectorAll(
        '[title^="0x"], [title^="0X"], [title*="0x"], [title*="0X"]'
      );
      const maxT = Math.min(titled.length, 40);
      for (let i = 0; i < maxT; i += 1) {
        const el = titled[i];
        if (
          !(el instanceof HTMLElement) ||
          !inTopBand(el) ||
          isLargeTokenLinkCardNode(el)
        ) {
          continue;
        }
        const titleTok = normalizeToken(el.getAttribute("title") || "");
        if (urlTok && titleTok && titleTok !== urlTok) continue;
        if (urlTok && !titleTok) {
          // title may be truncated; fall through to text match
          const t = (el.textContent || "").trim();
          if (t && !tokenMatchesShort(urlTok, t.match(SHORT_TOKEN_RE)?.[0] || t)) continue;
        }
        if (!urlTok && !titleTok) {
          const t = (el.textContent || "").trim();
          if (!TARGET_SHORT_TOKEN_RE.test(t)) continue;
        }
        // Prefer innermost leaf under titled node.
        const leaf =
          Array.from(el.querySelectorAll("div, span")).find((n) => {
            const t = (n.textContent || "").trim();
            return (
              TARGET_SHORT_TOKEN_RE.test(t) &&
              t.length <= 22 &&
              (!n.children || n.children.length <= 1)
            );
          }) || el;
        return leaf instanceof HTMLElement ? leaf : el;
      }
    } catch (_err) {
      // ignore
    }

    // 2) Debot class hook: `.ca-text` / `[class*="ca-text"]` near top.
    try {
      const caNodes = document.querySelectorAll(
        ".ca-text, [class*='ca-text'], [class*='CaText']"
      );
      const maxC = Math.min(caNodes.length, 30);
      for (let i = 0; i < maxC; i += 1) {
        const el = caNodes[i];
        if (
          !(el instanceof HTMLElement) ||
          !inTopBand(el) ||
          isLargeTokenLinkCardNode(el)
        ) {
          continue;
        }
        const t = (el.textContent || "").trim();
        const titleTok = normalizeToken(el.getAttribute("title") || "");
        if (urlTok) {
          if (titleTok && titleTok !== urlTok) continue;
          if (!titleTok && t && !tokenMatchesShort(urlTok, t.match(SHORT_TOKEN_RE)?.[0] || t)) {
            continue;
          }
        } else if (!TARGET_SHORT_TOKEN_RE.test(t) && !titleTok) {
          continue;
        }
        const leaf =
          Array.from(el.querySelectorAll("div, span")).find((n) => {
            const tt = (n.textContent || "").trim();
            return TARGET_SHORT_TOKEN_RE.test(tt) && tt.length <= 22;
          }) || el;
        return leaf instanceof HTMLElement ? leaf : el;
      }
    } catch (_err) {
      // ignore
    }
    return null;
  }

  function climbDebotHeaderRowFromShort(short) {
    if (!(short instanceof HTMLElement)) return null;
    if (isLargeTokenLinkCardNode(short)) return null;
    let p = short;
    for (let d = 0; p && d < 10; d += 1) {
      if (!(p instanceof HTMLElement)) break;
      if (p === document.body || p === document.documentElement) break;
      const r = p.getBoundingClientRect();
      // Header bar / short-CA row: wide enough, not full viewport shell.
      if (
        r.width >= 200 &&
        r.width < window.innerWidth * 0.98 &&
        r.height >= 14 &&
        r.height <= 120 &&
        r.bottom > 0 &&
        r.top < Math.min(window.innerHeight, 360)
      ) {
        // Prefer flex row holding short CA (not full 1460px strip when too early).
        if (r.height <= 56 || d >= 2) return p;
      }
      p = p.parentElement;
    }
    return short.parentElement instanceof HTMLElement ? short.parentElement : short;
  }

  function findDebotTokenHeaderCardUncached() {
    const urlTok = extractTokenFromUrl();
    // 1) Short CA leaf near top (title / ca-text / top-band scan) — 0.4.47
    try {
      const short = findDebotHeaderShortCaLeaf(urlTok);
      if (short) {
        return climbDebotHeaderRowFromShort(short);
      }
    } catch (_err) {
      // fall through
    }
    // 2) Stats panel with 价格+流动性 (right of header strip)
    const stats = findDebotTokenPageMount(document);
    if (stats && !isLargeTokenLinkCardNode(stats)) {
      let p = stats;
      for (let d = 0; p && d < 6; d += 1) {
        if (!(p instanceof HTMLElement)) break;
        const r = p.getBoundingClientRect();
        if (
          r.width >= 200 &&
          r.height <= 200 &&
          r.bottom > 0 &&
          r.top < Math.min(window.innerHeight, 360)
        ) {
          return p;
        }
        p = p.parentElement;
      }
      return stats;
    }
    return null;
  }

  function isDebotTokenHeaderCard(card) {
    if (!(card instanceof HTMLElement) || !isDebotTokenPage()) return false;
    const header = findDebotTokenHeaderCard();
    if (header && (card === header || header.contains(card) || card.contains(header))) {
      return true;
    }
    // Large shell near top with URL short match
    try {
      const r = card.getBoundingClientRect();
      if (
        r.bottom > 0 &&
        r.top < Math.min(window.innerHeight, 360) &&
        r.width > 300 &&
        r.height < 140
      ) {
        const urlTok = extractTokenFromUrl();
        if (urlTok && cardStillMatchesToken(card, urlTok)) return true;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /** URL ?chain= (gmgn / debot.ai / gungnir.bot). Empty → treat as unknown. */
  function getUrlChain() {
    try {
      return String(new URL(location.href).searchParams.get("chain") || "").toLowerCase();
    } catch (_err) {
      return "";
    }
  }

  function splitChainTokens(raw) {
    return String(raw || "")
      .toLowerCase()
      .split(/[,|+]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /** GMGN 多链混选：localStorage chain-multi-select.selections.global；URL ?chain= 只是当前条。 */
  let gmgnChainSetCache = { at: 0, href: "", set: null };

  function readGmgnMultiSelectChains() {
    if (!isGmgnHost()) return [];
    try {
      const raw = localStorage.getItem("chain-multi-select");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const g = parsed && parsed.selections && parsed.selections.global;
      if (!Array.isArray(g) || !g.length) return [];
      return g.map((s) => String(s || "").toLowerCase()).filter(Boolean);
    } catch (_err) {
      return [];
    }
  }

  function getActiveChainSet() {
    const href = String(location.href || "");
    const now = Date.now();
    if (
      gmgnChainSetCache.set &&
      gmgnChainSetCache.href === href &&
      now - gmgnChainSetCache.at < 400
    ) {
      return gmgnChainSetCache.set;
    }
    const set = new Set();
    for (const c of splitChainTokens(getUrlChain())) set.add(c);
    for (const c of readGmgnMultiSelectChains()) set.add(c);
    try {
      const path = String(location.pathname || "");
      let m = path.match(/^\/([a-z0-9_-]+)\/token\//i);
      if (m) set.add(m[1].toLowerCase());
      m = path.match(/\/token\/([a-z0-9_-]+)(?:\/|$)/i);
      if (m) set.add(m[1].toLowerCase());
    } catch (_path) {
      // ignore
    }
    gmgnChainSetCache = { at: now, href, set };
    return set;
  }

  function isGmgnMixedChainPage() {
    if (!isGmgnHost()) return false;
    // K 线左侧战壕仍可能混排 BSC+RH，不能因为 URL 是 /robinhood/token 就整页单链。
    return getActiveChainSet().size > 1;
  }

  function rootHasRobinhoodTokenHref(root) {
    if (!(root instanceof HTMLElement) || !root.querySelector) return false;
    try {
      return Boolean(root.querySelector('[href*="/robinhood/token/"]'));
    } catch (_err) {
      return false;
    }
  }

  /**
   * Debot 双站：debot.ai 与 gungnir.bot 同前端（同 Vite/MUI/API），门控与策略共用.
   */
  function isDebotLikeHost() {
    const host = location.hostname || "";
    return host.endsWith("debot.ai") || host.endsWith("gungnir.bot");
  }

  /**
   * Resolve active chain from query + path (SPA 常把 chain 写在 path 或 query 里).
   * - GMGN 列表: ?chain=bsc | robinhood | sol …
   * - GMGN K线: /bsc/token/0x… （query 可无 chain）
   * - Debot/Gungnir 列表: /meme?chain=bsc （双站同形）
   * - Debot/Gungnir K线: /token/bsc/0x… 或 /token/bsc/123_0x…
   */
  function resolvePageChain() {
    // 1) query 优先：Debot 战壕 /meme?chain=bsc 与 GMGN 首页都靠它
    const q = getUrlChain();
    if (q) return q;
    try {
      const path = String(location.pathname || "");
      // GMGN: /bsc/token/0x…
      let m = path.match(/^\/([a-z0-9_-]+)\/token\//i);
      if (m) return m[1].toLowerCase();
      // Debot/Gungnir K线: /token/bsc/… （不是 /bsc/token）
      m = path.match(/\/token\/([a-z0-9_-]+)(?:\/|$)/i);
      if (m) return m[1].toLowerCase();
    } catch (_err) {
      // ignore
    }
    return "";
  }

  /** 当前 URL 是 Robinhood K 线（GMGN `/robinhood/token` 或 Debot `/token/robinhood`）。 */
  function pageUrlIsRobinhoodToken() {
    const path = location.pathname || "";
    return (
      /\/robinhood\/token\//i.test(path) || /\/token\/robinhood(?:\/|$)/i.test(path)
    );
  }

  /** GMGN 纯 Robinhood 页（K 线或单选 RH）。混合战壕按卡 href，不把整页当 RH。 */
  function isGmgnRobinhoodPage() {
    if (!isGmgnHost()) return false;
    if (/\/robinhood\/token\//i.test(location.pathname || "")) return true;
    if (isGmgnMixedChainPage()) return false;
    const set = getActiveChainSet();
    if (set.has("robinhood") && set.size === 1) return true;
    const chain = resolvePageChain();
    return chain === "robinhood";
  }

  function isRobinhoodTokenRouteHref(href) {
    const h = String(href || "").toLowerCase();
    if (!h || h.indexOf("/token/") === -1) return false;
    return (
      h.includes("/robinhood/token/") ||
      h.includes("/token/robinhood/") ||
      /[?&]chain=robinhood(?:&|$)/i.test(h)
    );
  }

  /** Debot/Gungnir 行：`/token/robinhood/0x…`，与 URL `?chain=` 无关 */
  function isDebotRobinhoodTokenHref(href) {
    return isDebotLikeHost() && isRobinhoodTokenRouteHref(href);
  }

  /** Debot 混合三列：BSC 税币路由或 Robinhood 代币路由都先收卡 */
  function isDebotMixedTrenchHref(href) {
    if (isBscTokenRouteHref(href)) return true;
    return isDebotRobinhoodTokenHref(href);
  }

  function rememberGeniusFunAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return;
    geniusFunAddrSet.add(a);
    ponsSkipAddrAt.delete(a);
    if (geniusFunAddrSet.size <= 400) return;
    const first = geniusFunAddrSet.keys().next().value;
    if (first) geniusFunAddrSet.delete(first);
  }

  /** page-hook 见过宿主 launchpad≠geniusfun 的 6666（Debot cheesepad_melt、brew 等）。 */

  /** page-hook：尾号像税币、宿主说不是（普通 DEX 池等）。丢掉排队 / 缓存 / 已画的 ⏳ 或 ❓。 */
  function applySuffixMismatchAddrs(addrs) {
    if (!Array.isArray(addrs)) return;
    for (let i = 0; i < addrs.length; i += 1) {
      const a = String(addrs[i] || "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(a)) continue;
      suffixMismatchAddrSet.add(a);
      requestQueue.delete(a);
      cancelIncompleteModes(a);
      searchOverlayModesTokens.delete(a);
      missingRetryState.delete(a);
      modeCache.delete(a);
      if (persistentCache.has(a)) {
        persistentCache.delete(a);
        persistCacheSoon();
      }
      try {
        document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-token="${a}"]`).forEach((icon) => {
          icon.remove();
        });
      } catch (_rm) {
        // ignore
      }
    }
    while (suffixMismatchAddrSet.size > 400) {
      suffixMismatchAddrSet.delete(suffixMismatchAddrSet.keys().next().value);
    }
  }

  function applyNotGeniusAddrs(addrs) {
    if (!Array.isArray(addrs)) return;
    for (let i = 0; i < addrs.length; i += 1) {
      const a = String(addrs[i] || "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(a)) continue;
      if (!notGeniusAddrSet.has(a)) {
        notGeniusAddrSet.add(a);
        geniusFunAddrSet.delete(a);
        requestQueue.delete(a);
        cancelIncompleteModes(a);
      }
      const cached = modeCache.get(a);
      // 地址已进 brew 集合时，也不能留下先前的 Genius /modes 缓存。
      const keep =
        (cached && (cached.platform === "brew" || cached.platform === "four_pool")) ||
        (!cached && (fourPoolAddrSet.has(a) || isFourPoolSuffix(a)));
      if (keep) continue;
      forgetStalePlatformCache(a, cached && cached.platform === "four_pool" ? "four_pool" : "brew");
      modeCache.delete(a);
      try {
        document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-token="${a}"]`).forEach((icon) => {
          icon.remove();
        });
      } catch (_rm) {
        // ignore
      }
    }
    while (notGeniusAddrSet.size > 400) {
      notGeniusAddrSet.delete(notGeniusAddrSet.keys().next().value);
    }
  }

  function isGeniusFunToken(addr) {
    const a = String(addr || "").toLowerCase();
    if (notGeniusAddrSet.has(a) || brewAddrSet.has(a)) return false;
    if (geniusFunAddrSet.has(a)) return true;
    if (!isGeniusFunSuffix(a)) return false;
    // Debot K 线 URL 上的裸 6666 先刮 launchpad。直接记成 Genius 会打 /modes，空结果画成 ❓️未。
    const path = String(location.pathname || "");
    const um = path.match(/0x[a-fA-F0-9]{40}/i);
    if (
      um &&
      um[0].toLowerCase() === a &&
      isDebotLikeHost() &&
      /\/token\/bsc\//i.test(path)
    ) {
      const lp = scrapeLaunchpadFromTokenPage(a);
      const plat = Core.platformFromLaunchpad(lp);
      if (plat === "brew") {
        rememberBoundedAddr(brewAddrSet, a);
        notGeniusAddrSet.add(a);
        geniusFunAddrSet.delete(a);
        requestQueue.delete(a);
        cancelIncompleteModes(a);
        forgetStalePlatformCache(a, "brew");
        return false;
      }
      if (lp && plat && plat !== "geniusfun") {
        notGeniusAddrSet.add(a);
        geniusFunAddrSet.delete(a);
        requestQueue.delete(a);
        cancelIncompleteModes(a);
        return false;
      }
      if (
        isGeniusFunLaunchpadRaw(lp) ||
        plat === "geniusfun" ||
        normalizeLaunchpadChip(lp) === "geniusfun"
      ) {
        rememberGeniusFunAddr(a);
        return true;
      }
      return false;
    }
    rememberGeniusFunAddr(a);
    return true;
  }

  function rememberPonsV2Addr(addr) {
    const a = String(addr || "").toLowerCase();
    if (/^0x[a-f0-9]{40}$/.test(a)) {
      ponsV2AddrSet.add(a);
      ponsSkipAddrAt.delete(a);
    }
  }

  function rememberPonsSkipAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a) || ponsV2AddrSet.has(a)) return;
    // BSC 税币绝不当「非 pons」负缓存，否则点 RH K 线会把侧栏 7777 徽章拆光。
    // Genius 同理：战壕全局选 HOOD 时进 BSC Genius K 线，顶栏徽章会被 pons-skip 挡掉。
    if (TARGET_TOKEN_RE.test(a) || isGeniusFunToken(a)) return;
    ponsSkipAddrAt.set(a, Date.now());
    if (ponsSkipAddrAt.size <= 400) return;
    const now = Date.now();
    for (const [k, t] of ponsSkipAddrAt) {
      if (now - t > PONS_SKIP_TTL_MS) ponsSkipAddrAt.delete(k);
      if (ponsSkipAddrAt.size <= 300) break;
    }
    if (ponsSkipAddrAt.size > 400) {
      const first = ponsSkipAddrAt.keys().next().value;
      if (first) ponsSkipAddrAt.delete(first);
    }
  }

  function isPonsSkipAddr(addr) {
    const a = String(addr || "").toLowerCase();
    const t = ponsSkipAddrAt.get(a);
    if (!t) return false;
    if (Date.now() - t > PONS_SKIP_TTL_MS) {
      ponsSkipAddrAt.delete(a);
      return false;
    }
    return true;
  }

  function rhHrefLooksSkipped(href) {
    if (!isRobinhoodTokenRouteHref(href)) return false;
    const tok = extractAnyToken(href);
    return Boolean(tok && isPonsSkipAddr(tok));
  }

  /** 热扫只收已确认 Pons；未知 RH 等 ranks/host-fee，避免 long/bankr 进种子。 */
  function rhHrefAllowedInScan(href) {
    if (!isRobinhoodTokenRouteHref(href)) return true;
    const tok = extractAnyToken(href);
    if (!tok) return false;
    if (isPonsSkipAddr(tok)) return false;
    return ponsV2AddrSet.has(tok);
  }

  function takePonsFiberSlot() {
    const now = Date.now();
    if (now - ponsFiberWindowAt > 200) {
      ponsFiberWindowAt = now;
      ponsFiberWindowN = 0;
    }
    if (ponsFiberWindowN >= 2) return false;
    ponsFiberWindowN += 1;
    return true;
  }

  function applyPonsSkipAddrs(addrs) {
    if (!Array.isArray(addrs) || !addrs.length) return;
    for (let i = 0; i < addrs.length; i += 1) rememberPonsSkipAddr(addrs[i]);
  }

  function isPonsV2LaunchpadRaw(raw) {
    const s = String(raw || "")
      .toLowerCase()
      .replace(/[\s-]+/g, "");
    return s === "pons_v2" || s.indexOf("pons_v2") !== -1 || s === "ponsv2" || s.indexOf("ponsv2") !== -1;
  }

  /** Long.xyz 只有 GMGN 给了 tax_allocation 才算 RH host-fee 卡；没给就与 bankr/v1 一样不画。 */
  function isLongxyzWithTal(lp, d) {
    if (!d || String(lp || "").toLowerCase().indexOf("longxyz") === -1) return false;
    const tal = Core.gmgnPickTal(d);
    return Boolean(tal && typeof tal === "object" && Object.keys(tal).length > 0);
  }

  /** TokenItem fiber：Robinhood 只认 pons_v2，不认尾号 / pons v1。Debot 读 meta.launchpad。 */
  function scrapePonsV2FromCard(card) {
    if (!(card instanceof HTMLElement)) return false;
    const href = readCardTokenHref(card);
    const rhCard = isRobinhoodTokenRouteHref(href);
    // 必须按卡 href：点进 /robinhood/token 时侧栏仍可能是 BSC 7777，不能当 RH 扒 fiber。
    if (!rhCard) {
      if (isBscTokenRouteHref(href)) return false;
      if (!pageUrlIsRobinhoodToken()) return false;
    }
    if (!rhCard && isDebotLikeHost()) return false;
    const hrefTok = extractAnyToken(readCardTokenHref(card) || card.getAttribute("href") || "");
    if (hrefTok && ponsV2AddrSet.has(hrefTok)) return true;
    if (hrefTok && isPonsSkipAddr(hrefTok)) return false;
    // Debot content 读不到 fiber；未知 RH 交给 page-hook ranks / host-fee。
    if (isDebotHost()) return false;
    const cached = ponsV2FiberCache.get(card);
    if (cached && Date.now() - cached.at < 4000) return cached.ok;
    if (!takePonsFiberSlot()) return false;
    let ok = false;
    let sawLaunchpad = "";
    try {
      let f = reactFiberOfCard(card);
      for (let i = 0; i < 16 && f; i += 1) {
        const p = f.memoizedProps;
        if (p && typeof p === "object") {
          const bags = [p.data, p.token, p.item, p.row, p];
          for (let j = 0; j < bags.length; j += 1) {
            const d = bags[j];
            if (!d || typeof d !== "object") continue;
            const lp =
              d.launchpad_platform ||
              d.lpp ||
              d.launchpad_platform_name ||
              d.launchpad ||
              (d.meta && d.meta.launchpad);
            if (lp && !sawLaunchpad) sawLaunchpad = String(lp);
            if (isPonsV2LaunchpadRaw(lp) || isLongxyzWithTal(lp, d)) {
              ok = true;
              const addr = extractAnyToken(
                d.address || d.a || d.contract || card.getAttribute("href") || ""
              );
              if (addr) rememberPonsV2Addr(addr);
              break;
            }
          }
          if (ok) break;
        }
        f = f.return;
      }
    } catch (_e) {
      ok = false;
    }
    // longxyz 缺 tax_allocation 同样进负缓存；GMGN 之后补齐时 host-fee __pons_v2 会解除。
    if (!ok && hrefTok && sawLaunchpad && !isPonsV2LaunchpadRaw(sawLaunchpad)) {
      rememberPonsSkipAddr(hrefTok);
    }
    ponsV2FiberCache.set(card, { ok, at: Date.now() });
    return ok;
  }

  function normalizeLaunchpadChip(raw) {
    const s = String(raw || "")
      .toLowerCase()
      .replace(/\s+/g, "");
    if (!s || s.length > 48) return "";
    if (s.indexOf("geniusfun") !== -1 || s.indexOf("genius.fun") !== -1) return "geniusfun";
    if (s.indexOf("pons_v2") !== -1 || s === "ponsv2") return "pons_v2";
    if (s.indexOf("fourmeme") !== -1 || s.indexOf("four.meme") !== -1) return "fourmeme";
    if (s === "flap" || s.indexOf("flap") === 0) return "flap";
    if (s === "long.xyz" || s === "longxyz" || s.indexOf("long.xyz") !== -1) return "longxyz";
    if (s === "bankr" || s.indexOf("bankr.") === 0) return "bankr";
    if (s === "brew") return "brew";
    return "";
  }

  function isGeniusFunLaunchpadRaw(raw) {
    const s = String(raw || "").toLowerCase().replace(/[\s_-]+/g, "");
    return s.indexOf("geniusfun") !== -1;
  }

  const geniusFiberCache = new WeakMap();
  let geniusFiberSlotAt = 0;
  let geniusFiberSlotN = 0;

  function takeGeniusFiberSlot() {
    const now = Date.now();
    if (now - geniusFiberSlotAt > 200) {
      geniusFiberSlotAt = now;
      geniusFiberSlotN = 0;
    }
    if (geniusFiberSlotN >= 2) return false;
    geniusFiberSlotN += 1;
    return true;
  }

  /** 按卡 launchpad=geniusfun 认平台（对齐 pons_v2）。尾号 6666 只是快路径。 */
  function scrapeGeniusFromCard(card) {
    if (!(card instanceof HTMLElement) || isDebotHost()) return false;
    const href = readCardTokenHref(card);
    if (!isBscTokenRouteHref(href)) return false;
    const hrefTok = extractAnyToken(href);
    if (hrefTok && isGeniusFunToken(hrefTok)) return true;
    if (hrefTok && TARGET_TOKEN_RE.test(hrefTok)) return false;
    const cached = geniusFiberCache.get(card);
    if (cached && Date.now() - cached.at < 4000) return cached.ok;
    if (!takeGeniusFiberSlot()) return cached ? cached.ok : false;
    let ok = false;
    try {
      let f = reactFiberOfCard(card);
      for (let i = 0; i < 16 && f; i += 1) {
        const p = f.memoizedProps;
        if (p && typeof p === "object") {
          const bags = [p.data, p.token, p.item, p.row, p];
          for (let j = 0; j < bags.length; j += 1) {
            const d = bags[j];
            if (!d || typeof d !== "object") continue;
            const raw = launchpadFromFiberBag(d, hrefTok || "") || launchpadFromFiberBag(d, "");
            if (!isGeniusFunLaunchpadRaw(raw) && normalizeLaunchpadChip(raw) !== "geniusfun") {
              continue;
            }
            const addr = extractAnyToken(
              d.address || d.a || d.contract || href || ""
            );
            if (addr && (!hrefTok || addr === hrefTok)) {
              rememberGeniusFunAddr(addr);
              ok = true;
              break;
            }
          }
          if (ok) break;
        }
        f = f.return;
      }
    } catch (_e) {
      ok = false;
    }
    geniusFiberCache.set(card, { ok, at: Date.now() });
    return ok;
  }

  function launchpadFromFiberBag(d, wantAddr) {
    if (!d || typeof d !== "object") return "";
    const a = extractAnyToken(
      d.address || d.a || d.contract || d.token_address || d.tokenAddress || ""
    );
    if (wantAddr) {
      if (!a || a !== wantAddr) return "";
    }
    const lp =
      d.launchpad_platform ||
      d.lpp ||
      d.launchpad_platform_name ||
      d.launchpad ||
      (d.meta && d.meta.launchpad);
    return lp ? String(lp) : "";
  }

  function scrapeLaunchpadFromTokenPageFiber(wantAddr) {
    const want = String(wantAddr || "").toLowerCase();
    const seeds = [];
    if (isDebotLikeHost() && want) {
      try {
        const link = document.querySelector(`a[href*="${want}"]`);
        if (link instanceof HTMLElement) seeds.push(link);
      } catch (_lnk) {
        // ignore
      }
      try {
        const short = findDebotHeaderShortCaLeaf(want);
        if (short instanceof HTMLElement) seeds.push(short);
      } catch (_ds) {
        // ignore
      }
    }
    try {
      const idEl = document.querySelector("#token-base-address");
      if (idEl instanceof HTMLElement) seeds.push(idEl);
    } catch (_id) {
      // ignore
    }
    try {
      const short = findGmgnHeaderShortCaLeaf(want);
      if (short instanceof HTMLElement) seeds.push(short);
    } catch (_sh) {
      // ignore
    }
    try {
      const root = findGmgnTokenPageRoot();
      if (root instanceof HTMLElement) seeds.push(root);
    } catch (_rt) {
      // ignore
    }
    const seen = new Set();
    for (let s = 0; s < seeds.length; s += 1) {
      const seed = seeds[s];
      if (!seed || seen.has(seed)) continue;
      seen.add(seed);
      try {
        let f = reactFiberOfCard(seed);
        for (let i = 0; i < 36 && f; i += 1) {
          const p = f.memoizedProps;
          if (p && typeof p === "object") {
            const bags = [p.data, p.token, p.tokenInfo, p.item, p.security, p];
            for (let j = 0; j < bags.length; j += 1) {
              const lp = launchpadFromFiberBag(bags[j], want);
              if (lp) return lp;
            }
          }
          f = f.return;
        }
      } catch (_fb) {
        // ignore
      }
    }
    return "";
  }

  function scrapeLaunchpadFromHeaderDom() {
    let scope = null;
    try {
      const root = findGmgnTokenPageRoot();
      scope = root instanceof HTMLElement ? root.parentElement || root : null;
    } catch (_sc) {
      scope = null;
    }
    if (!(scope instanceof HTMLElement)) {
      try {
        scope = document.body;
      } catch (_bd) {
        return "";
      }
    }
    if (!scope || !scope.querySelectorAll) return "";
    let nodes;
    try {
      nodes = scope.querySelectorAll("a, button, span");
    } catch (_q) {
      return "";
    }
    const lim = Math.min(nodes.length, 96);
    for (let i = 0; i < lim; i += 1) {
      const el = nodes[i];
      if (!(el instanceof HTMLElement)) continue;
      let r;
      try {
        r = el.getBoundingClientRect();
      } catch (_r) {
        continue;
      }
      if (r.top < 0 || r.top > 280 || r.height > 36 || r.width > 220) continue;
      const t = String(el.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!t || t.length > 24) continue;
      const lp = normalizeLaunchpadChip(t);
      if (lp) return lp;
    }
    return "";
  }

  let scrapeLaunchpadBusy = false;
  function scrapeLaunchpadFromTokenPage(addr) {
    const want = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(want)) return "";
    const cached = tokenPageLaunchpadAt.get(want);
    const ttl = cached && cached.lp ? 8000 : 1500;
    if (cached && Date.now() - cached.at < ttl) return cached.lp;
    if (scrapeLaunchpadBusy) return cached ? cached.lp : "";
    scrapeLaunchpadBusy = true;
    let lp = "";
    try {
      lp = scrapeLaunchpadFromTokenPageFiber(want);
      const urlTok = extractAnyToken(location.pathname || "");
      // 顶栏 Long.xyz 芯片只属于 URL 代币，不能套到侧栏/新创建其它 CA。
      if (!lp && urlTok === want) lp = scrapeLaunchpadFromHeaderDom();
    } catch (_sc) {
      lp = "";
    } finally {
      scrapeLaunchpadBusy = false;
    }
    tokenPageLaunchpadAt.set(want, { lp, at: Date.now() });
    if (tokenPageLaunchpadAt.size > 80) {
      const first = tokenPageLaunchpadAt.keys().next().value;
      if (first) tokenPageLaunchpadAt.delete(first);
    }
    return lp;
  }

  /** RH K 线 URL 代币：只认已确认 pons_v2（含 GMGN 带 tax_allocation 的 longxyz）；bankr/v1/未知/缺数据都不画（含 ⏳）。 */
  function isRhKlineFeeTarget(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return false;
    if (!isFeeBadgeChainPrefOn("rh")) return false;
    if (ponsV2AddrSet.has(a)) return true;
    if (isPonsSkipAddr(a)) return false;
    const lp = scrapeLaunchpadFromTokenPage(a);
    if (lp) {
      if (isPonsV2LaunchpadRaw(lp)) {
        rememberPonsV2Addr(a);
        return true;
      }
      rememberPonsSkipAddr(a);
      return false;
    }
    return false;
  }

  function stripTokenHeaderBadge(token) {
    const tok = String(token || "").toLowerCase();
    try {
      document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-header="1"]`).forEach((icon) => {
        if (!(icon instanceof HTMLElement)) return;
        if (tok && icon.dataset.feeToken && icon.dataset.feeToken !== tok) return;
        try {
          icon.remove();
        } catch (_rm) {
          // ignore
        }
      });
    } catch (_q) {
      // ignore
    }
  }

  function isFeeBadgeChainPrefOn(kind) {
    const prefs = displayPrefs || DEFAULT_DISPLAY_PREFS;
    if (kind === "rh") return prefs.chainRh !== false;
    return prefs.chainBsc !== false;
  }

  /** 徽章按卡 href / 尾号 / pons 集合认链，再套显示项开关。 */
  function feeBadgeChainKind(addr, card) {
    const href = card ? readCardTokenHref(card) : "";
    if (isRobinhoodTokenRouteHref(href)) return "rh";
    if (isBscTokenRouteHref(href)) return "bsc";
    const a = String(addr || "").toLowerCase();
    if (a && ponsV2AddrSet.has(a)) return "rh";
    if (a && isHostOnlyPoolAddr(a)) return "bsc";
    if (a && geniusFunAddrSet.has(a)) return "bsc";
    if (TARGET_TOKEN_RE.test(a)) return "bsc";
    if (pageUrlIsRobinhoodToken()) return "rh";
    return "bsc";
  }

  /**
   * 徽章目标（链 + 平台，禁止对任意卡判断）：
   * - BSC + Flap/Four：href 是 BSC 且尾号 8888/7777/ffff（尾号即平台）
   * - BSC + Genius.fun：host-fee/API 已标 geniusfun，或 K 线 URL 代币顶栏芯片
   * - Robinhood + pons_v2：已确认集合 / 卡上 launchpad
   */
  function isFeeTargetToken(addr, card) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return false;
    if (!isFeeBadgeChainPrefOn(feeBadgeChainKind(a, card))) return false;
    if (isPonsSkipAddr(a)) return false;
    if (suffixMismatchAddrSet.has(a)) return false;
    if (ponsV2AddrSet.has(a)) return true;
    if (isHostOnlyPoolAddr(a)) {
      const hrefEarly = card ? readCardTokenHref(card) : "";
      if (isRobinhoodTokenRouteHref(hrefEarly)) return false;
      return true;
    }
    if (isGeniusFunToken(a)) return true;
    const href = card ? readCardTokenHref(card) : "";
    if (isRobinhoodTokenRouteHref(href)) {
      if (card && scrapePonsV2FromCard(card)) {
        rememberPonsV2Addr(a);
        return true;
      }
      return false;
    }
    if (isBscTokenRouteHref(href)) {
      if (TARGET_TOKEN_RE.test(a) || isHostOnlyPoolAddr(a) || isGeniusFunToken(a)) return true;
      return Boolean(card && scrapeGeniusFromCard(card));
    }
    if (!href && pageUrlIsRobinhoodToken()) {
      if (TARGET_TOKEN_RE.test(a)) return isFeeBadgeChainPrefOn("bsc");
      return isRhKlineFeeTarget(a);
    }
    if (!href && pageUrlIsBscToken()) {
      if (TARGET_TOKEN_RE.test(a) || isHostOnlyPoolAddr(a)) return true;
      return isGeniusFunToken(a);
    }
    return TARGET_TOKEN_RE.test(a);
  }

  function pageUrlIsBscToken() {
    const path = location.pathname || "";
    return /\/bsc\/token\//i.test(path) || /\/token\/bsc(?:\/|$)/i.test(path);
  }

  function isBscKlineFeeTarget(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return false;
    if (!isFeeBadgeChainPrefOn("bsc")) return false;
    if (TARGET_TOKEN_RE.test(a) || isHostOnlyPoolAddr(a) || isGeniusFunToken(a)) return true;
    return false;
  }

  /** 非 BSC 链名（query/path/href 命中即拒绝） */
  const NON_BSC_CHAIN_RE =
    /(?:^|[/?&=_])(robinhood|rh|sol|eth|base|tron|monad|blast|op|arb|polygon|matic|avax|sui|ape)(?:$|[/?&=_])/i;

  function looksLikeNonBscHref(href) {
    const h = String(href || "").toLowerCase();
    if (!h) return false;
    if (h.includes("chain=bsc") || h.includes("/bsc/token/") || h.includes("/token/bsc/")) {
      return false;
    }
    if (NON_BSC_CHAIN_RE.test(h)) return true;
    if (/\/(?:sol|eth|base|tron|monad|blast|robinhood)\/token\//i.test(h)) return true;
    if (/\/token\/(?:sol|eth|base|tron|monad|blast|robinhood)(?:\/|$)/i.test(h)) return true;
    return false;
  }

  /** Debot 行 href 链：`/token/bsc/0x…`；GMGN：`/bsc/token/0x…`。融合战壕只认显式 BSC。 */
  function isBscTokenRouteHref(href) {
    const h = String(href || "").toLowerCase();
    if (!h || h.indexOf("/token/") === -1) return false;
    if (h.includes("/token/bsc/") || h.includes("/bsc/token/")) return true;
    if (/[?&]chain=bsc(?:&|$)/i.test(h)) return true;
    return false;
  }

  /** 搜索弹层：必须是 BSC 路由且尾号 8888/7777/ffff，才入 /modes。 */
  function isBscTaxTokenHref(href) {
    const h = String(href || "");
    if (!isBscTokenRouteHref(h)) return false;
    return Boolean(normalizeToken(h));
  }

  function readCardTokenHref(card) {
    if (!(card instanceof HTMLElement)) return "";
    const self = card.getAttribute?.("href") || "";
    if (self.indexOf("/token/") !== -1) return self;
    try {
      const nested = card.querySelector?.('[href*="/token/"]');
      return nested ? nested.getAttribute("href") || "" : "";
    } catch (_err) {
      return "";
    }
  }

  function cardHrefAllowedForScan(card) {
    const href = readCardTokenHref(card);
    if (!href) return isAllowedScanChain();
    if (String(href).toLowerCase().indexOf("/token/") === -1) return isAllowedScanChain();
    if (isBscTokenRouteHref(href)) {
      if (!isFeeBadgeChainPrefOn("bsc")) return false;
      const tok = extractAnyToken(href);
      if (tok && isHostOnlyPoolAddr(tok)) return true;
      if (tok && isGeniusFunToken(tok)) return true;
      if (TARGET_TOKEN_RE.test(tok || "")) return true;
      return Boolean(card && scrapeGeniusFromCard(card));
    }
    if (isRobinhoodTokenRouteHref(href) && (isGmgnHost() || isDebotLikeHost())) {
      if (!isFeeBadgeChainPrefOn("rh")) return false;
      const tok = extractAnyToken(href);
      if (tok && ponsV2AddrSet.has(tok)) return true;
      if (tok && isPonsSkipAddr(tok)) return false;
      return false;
    }
    return false;
  }

  /**
   * URL 已是 SOL/ETH 等：即使 localStorage 混选含 BSC 也不当税币页（否则 SOL 战壕卡死）。
   * Debot `?chain=bsc` / `?chain=robinhood` 混排仍按卡 href 认链。
   */
  function urlIsExplicitNonFeeChain() {
    const path = String(location.pathname || "");
    if (
      /^\/(sol|eth|base|tron|monad|blast|aptos|sui|polygon|matic|avax)(\/|$)/i.test(path) &&
      !/\/bsc\/token\//i.test(path) &&
      !/\/robinhood\/token\//i.test(path)
    ) {
      return true;
    }
    const parts = splitChainTokens(getUrlChain());
    if (!parts.length) return false;
    if (
      parts.some(
        (c) => c === "bsc" || c === "robinhood" || c === "all" || c === "multi"
      )
    ) {
      return false;
    }
    return true;
  }

  function isAllowedScanChain() {
    const bscOn = isFeeBadgeChainPrefOn("bsc");
    const rhOn = isFeeBadgeChainPrefOn("rh");
    if (!bscOn && !rhOn) return false;
    if (
      urlIsExplicitNonFeeChain() &&
      !pageUrlIsBscToken() &&
      !pageUrlIsRobinhoodToken()
    ) {
      return false;
    }
    const set = getActiveChainSet();
    if (bscOn && set.has("bsc")) return true;
    if (rhOn && set.has("robinhood")) return true;
    if (set.has("bsc") || set.has("robinhood")) return false;
    const chain = resolvePageChain();
    if (chain === "bsc") return bscOn;
    if (chain === "robinhood" && (isGmgnHost() || isDebotLikeHost())) return rhOn;
    // 显式非 BSC 一律拒绝；all/multi = Debot 融合战壕，改走卡级 href
    if (chain && chain !== "all" && chain !== "multi") return false;

    // 无 query chain：K 线必须路径含 bsc 或 robinhood
    if (isGmgnTokenPage()) {
      const path = location.pathname || "";
      if (/\/robinhood\/token\//i.test(path)) return rhOn;
      if (/\/bsc\/token\//i.test(path)) return bscOn;
      return false;
    }
    if (isDebotTokenPage()) {
      const path = location.pathname || "";
      if (/\/token\/robinhood(?:\/|$)/i.test(path)) return rhOn;
      if (/\/token\/bsc(?:\/|$)/i.test(path)) return bscOn;
      return false;
    }
    // Debot 融合列表：页级可无 chain=bsc，按卡 /token/bsc 与 /token/robinhood 扫
    if (isDebotLikeHost()) {
      const path = location.pathname || "/";
      if ((/\/meme/i.test(path) || path === "/" || path === "") && !/\/token\//i.test(path)) {
        return true;
      }
    }

    // 列表页无 ?chain=：有他链线索 → 关；有 BSC 线索 → 开；全无 → 关（避免 sol 默认误开）
    try {
      const hrefNodes = document.querySelectorAll(
        "a[href*='token'], a[href*='chain='], [href*='/token/'], [href*='chain=']"
      );
      let sawBsc = false;
      let sawForeign = false;
      const lim = Math.min(hrefNodes.length, 48);
      for (let i = 0; i < lim; i += 1) {
        const href = hrefNodes[i].getAttribute?.("href") || "";
        if (
          /\/bsc\/token\//i.test(href) ||
          /\/token\/bsc(?:\/|$|\?)/i.test(href) ||
          /[?&]chain=bsc(?:&|$)/i.test(href)
        ) {
          sawBsc = true;
        } else if (looksLikeNonBscHref(href)) {
          sawForeign = true;
        }
      }
      if (sawForeign && !sawBsc) return false;
      if (sawBsc) return bscOn;
    } catch (_err) {
      // ignore
    }
    // 冷启动尚无 token 链接：不允许猜链（用户切到 bsc 后 URL 会带 chain=bsc）
    return false;
  }

  /** Leave non-BSC pages immediately clean (not every 20th scan). */
  function purgeMarksIfChainDisallowed() {
    if (isAllowedScanChain()) return false;
    try {
      resetOurDomMarks();
    } catch (_err) {
      // ignore
    }
    return true;
  }

  /**
   * Pure home / meme 战壕 page (no token K-line in path).
   * Debot 双站列表主入口: /meme?chain=bsc （debot.ai 与 gungnir.bot 相同）.
   */
  function isTrenchListPage() {
    if (isTokenDetailRoute()) return false;
    if (!isAllowedScanChain()) return false;
    const host = location.hostname || "";
    const path = location.pathname || "/";
    if (host.endsWith("gmgn.ai")) {
      // Home / tab boards: / or /trend etc without /token/
      return !/\/token\//i.test(path);
    }
    if (isDebotLikeHost()) {
      // 战壕: /meme；偶发 / 或空 path
      return /\/meme/i.test(path) || path === "/" || path === "";
    }
    return false;
  }

  /**
   * Whether this card may use trench absolute coords / drag.
   * - Home 战壕 list: yes
   * - K-line page side 新创建/战壕 rows: yes (same gmgn offset as home)
   * - K-line header 总税率 strip: NO (always default Tax mount)
   */
  function canUseTrenchAbsoluteCoords(card) {
    if (!isAllowedScanChain()) return false;
    // Search results always use their natural short-address row. Besides keeping
    // placement stable, this avoids probing the K-line header during overlay paint.
    if (card?.dataset?.flapOverlayCard === "1") return false;
    // GMGN 搜索弹层（pi-modal role=dialog）：首帧常由宿主推送 / 普通扫卡先画，那时还没有
    // overlay 标记，会套上战壕坐标（如 93,61），72px 行里被裁掉半截（js-mcp 2026-11-25）。
    if (
      card &&
      isGmgnHost() &&
      card.closest?.('[role="dialog"], [role="alertdialog"]')
    ) {
      return false;
    }
    // Debot search rows sit in a dialog on the trench page. Without the overlay
    // mark, isTrenchListPage() would stamp the saved trench offset onto them.
    if (
      card &&
      isDebotLikeHost() &&
      card.closest?.(".MuiDialog-root, [role='dialog'], [role='alertdialog']")
    ) {
      return false;
    }
    if (card && isGmgnTokenHeaderCard(card)) return false;
    // Debot/Gungnir K-line top strip: ALWAYS natural mount (popup: 不走坐标).
    // User may enable「使用卡片坐标」for 战壕 list only — if header zone uses absolute
    // (x=91,y=35 on a short row), badge is clipped / invisible until hard refresh.
    if (isDebotTokenPage()) {
      if (!card) return false;
      if (isDebotTokenHeaderZoneCard(card) || isDebotTokenHeaderLike(card)) return false;
      // Side boards / residual list rows on token page may still use absolute.
      return true;
    }
    if (isTrenchListPage()) return true;
    // GMGN token page: side boards only (header already excluded above for gmgn)
    if (isTokenDetailRoute() && card) return true;
    if (!card && (isTrenchListPage() || isTokenDetailRoute())) return true;
    return false;
  }

  /** Oversized "card" on Debot token page = page shell, not a meme list row. */
  function isDebotTokenHeaderLike(card) {
    if (!(card instanceof HTMLElement) || !isDebotTokenPage()) return false;
    if (isDebotTokenHeaderCard(card)) return true;
    try {
      const r = card.getBoundingClientRect();
      if (r.width > window.innerWidth * 0.55 && r.height > window.innerHeight * 0.35) {
        return true;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /**
   * Debot/Gungnir token page top strip (name + short CA + action icons).
   * Any mount in this zone must NOT use absolute card coords — even if user
   * enabled「使用卡片坐标」for 战壕 lists (0.4.34).
   */
  function isDebotTokenHeaderZoneCard(card) {
    if (!(card instanceof HTMLElement) || !isDebotTokenPage()) return false;
    if (isDebotTokenHeaderCard(card)) return true;
    try {
      const r = card.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      // Tall Mui list cards are not header even if top is high.
      if (
        (card.classList?.contains("MuiCard-root") ||
          card.classList?.contains("MuiPaper-root")) &&
        r.height >= 160
      ) {
        return false;
      }
      // Top strip: short CA row / title / stats (~y < 240, short height).
      if (r.top >= -20 && r.top < 240 && r.height < 180) return true;
    } catch (_err) {
      return false;
    }
    return false;
  }

  /**
   * Hard gate: whether this page should run fee scans at all.
   * - chain=robinhood / sol / eth … → off
   * - only BSC list + BSC K-line (+ 弹层/内嵌战壕)
   * - GMGN: ?chain=bsc | /bsc/token/…
   * - Debot 双站: /meme?chain=bsc|robinhood（混合三列按卡 href）| /token/bsc/… | /token/robinhood/…
   */
  function isScanPageAllowed() {
    if (!isAllowedScanChain()) return false;
    const host = location.hostname || "";
    const path = location.pathname || "/";
    if (host.endsWith("gmgn.ai")) return true;
    if (isDebotLikeHost()) {
      // 列表 /meme、K 线 /token/…、偶发首页 /
      if (/\/meme/i.test(path) || /\/token\//i.test(path) || path === "/" || path === "") {
        return true;
      }
      return false;
    }
    return false;
  }

  /** CA from URL path (GMGN/Debot token detail). BSC 税币尾号 / geniusfun；Robinhood K 线任意 0x，画不画再看 pons_v2。 */
  function extractTokenFromUrl() {
    const m = String(location.pathname || "").match(/0x[a-fA-F0-9]{40}/i);
    if (!m) return null;
    const token = m[0].toLowerCase();
    if (isGmgnRobinhoodPage()) return token;
    if (isDebotLikeHost() && /\/token\/robinhood\//i.test(location.pathname || "")) return token;
    if (
      isFourPoolSuffix(token) ||
      brewAddrSet.has(token) ||
      fourPoolAddrSet.has(token) ||
      TARGET_TOKEN_RE.test(token) ||
      ponsV2AddrSet.has(token)
    ) {
      return token;
    }
    // 裸 6666 只用来定位顶栏地址。不要在这里调用 isGeniusFunToken：
    // 它会把 brew 记进 Genius 集合，K 线随后打 /modes。
    if (notGeniusAddrSet.has(token)) return null;
    if (geniusFunAddrSet.has(token) || isGeniusFunSuffix(token)) return token;
    return null;
  }

  /** 仅顶栏试画调用：可刮一次 launchpad。Mutation 热路径必须用 extractTokenFromUrl。 */
  function resolveUrlFeeToken() {
    const m = String(location.pathname || "").match(/0x[a-fA-F0-9]{40}/i);
    if (!m) return null;
    const token = m[0].toLowerCase();
    if (isGmgnRobinhoodPage() || (isDebotLikeHost() && /\/token\/robinhood\//i.test(location.pathname || ""))) {
      return isRhKlineFeeTarget(token) ? token : null;
    }
    if (pageUrlIsBscToken() && isFeeBadgeChainPrefOn("bsc")) {
      if (isFourPoolSuffix(token) || brewAddrSet.has(token) || fourPoolAddrSet.has(token)) {
        return token;
      }
      if (TARGET_TOKEN_RE.test(token)) return token;
      if (notGeniusAddrSet.has(token)) return null;
      // 6666 先刮 launchpad。brew / cheesepad 不能因尾号去打 /modes。
      if (isGeniusFunSuffix(token) || geniusFunAddrSet.has(token)) {
        const lp = scrapeLaunchpadFromTokenPage(token);
        const plat = Core.platformFromLaunchpad(lp);
        if (plat === "brew") {
          rememberBoundedAddr(brewAddrSet, token);
          notGeniusAddrSet.add(token);
          geniusFunAddrSet.delete(token);
          requestQueue.delete(token);
          cancelIncompleteModes(token);
          forgetStalePlatformCache(token, "brew");
          return token;
        }
        if (lp && plat && plat !== "geniusfun") {
          notGeniusAddrSet.add(token);
          geniusFunAddrSet.delete(token);
          requestQueue.delete(token);
          cancelIncompleteModes(token);
          forgetStalePlatformCache(token, "brew");
          return null;
        }
        if (
          isGeniusFunLaunchpadRaw(lp) ||
          plat === "geniusfun" ||
          normalizeLaunchpadChip(lp) === "geniusfun"
        ) {
          rememberGeniusFunAddr(token);
          return token;
        }
        if (geniusFunAddrSet.has(token)) return token;
        return null;
      }
    }
    if (pageUrlIsRobinhoodToken() && isRhKlineFeeTarget(token)) return token;
    return null;
  }

  /**
   * K 线顶栏入队。裸 6666 先认 launchpad。
   * 未确认前不要 queueToken：isGeniusFunToken 会把地址记进 Genius 并打 /modes。
   */
  function queueHeaderUrlToken(urlTok) {
    const tok = String(urlTok || "").toLowerCase();
    if (!tok) return;
    if (isGeniusFunSuffix(tok)) {
      const resolved = resolveUrlFeeToken();
      if (resolved !== tok) return;
      if (isHostOnlyPoolAddr(tok) || notGeniusAddrSet.has(tok)) return;
    } else if (isHostOnlyPoolAddr(tok)) {
      return;
    }
    queueToken(tok);
  }

  /**
   * GMGN token detail: ensure scan sees the page even without list Tax chips.
   * js-mcp: header has short CA + 总税率 metrics strip, no `Tax N%` chip.
   */
  function getGmgnCandidateNodes() {
    // List/home: root-scoped candidates only (no extra full-page walks).
    if (!isGmgnTokenPage()) return getCandidateNodes();

    // Light scan (dialog/side boards): do NOT inject K-line header walks.
    const light = pendingLightScan;
    // 0.5.2: ALWAYS scan side 战壕 columns on token multi-panel (like 0.4.24).
    // 0.4.37 header-only-until-settled caused deadlock: header paint miss → left column 0 badges forever.
    // Header seeds are unshifted for priority; column candidates still collected.
    const nodes = getCandidateNodes();
    if (light) return nodes.slice(0, LIGHT_MAX_CANDIDATES);

    const root = findGmgnTokenPageRoot();
    if (root && root !== document.body && !nodes.includes(root)) {
      nodes.unshift(root);
    }
    // Prefer address leaf as first seed (mount path).
    try {
      const addr = findGmgnHeaderAddressMount();
      if (addr instanceof HTMLElement && !nodes.includes(addr)) nodes.unshift(addr);
    } catch (_err) {
      // ignore
    }
    if (root && root !== document.body) {
      root.querySelectorAll("a, span").forEach((el) => {
        if (nodes.length >= MAX_CANDIDATES_PER_SCAN) return;
        const t = (el.textContent || "").trim();
        if (TARGET_SHORT_TOKEN_RE.test(t) && t.length < 22 && !nodes.includes(el)) {
          nodes.push(el);
        }
      });
    }
    try {
      let n = 0;
      geniusFunAddrSet.forEach((ca) => {
        if (n >= 12 || nodes.length >= MAX_CANDIDATES_PER_SCAN) return;
        const el = document.querySelector(`[href*="${ca}"]`);
        if (el instanceof HTMLElement && !nodes.includes(el)) {
          nodes.push(el);
          n += 1;
        }
      });
    } catch (_g) {
      // ignore
    }
    return nodes.slice(0, MAX_CANDIDATES_PER_SCAN);
  }

  /** K 线顶栏 BaseInfoBar（约 70px）。禁止拿 main/body，否则 textContent 会扫图表+战壕卡死。 */
  function gmgnTokenHeaderScope() {
    try {
      const bar = document.querySelector('[data-sentry-source-file="BaseInfoBar.tsx"]');
      if (bar instanceof HTMLElement) {
        const r = bar.getBoundingClientRect();
        if (r.height > 0 && r.height <= 140) return bar;
      }
    } catch (_bar) {
      // ignore
    }
    const addr = document.getElementById("token-base-address");
    if (addr instanceof HTMLElement) {
      let p = addr.parentElement;
      for (let i = 0; i < 8 && p && p !== document.body; i += 1) {
        if (p.getAttribute("data-sentry-source-file") === "BaseInfoBar.tsx") return p;
        try {
          const r = p.getBoundingClientRect();
          if (
            r.width > 400 &&
            r.height >= 48 &&
            r.height <= 120 &&
            r.top >= 0 &&
            r.top < 220
          ) {
            return p;
          }
        } catch (_r) {
          // ignore
        }
        p = p.parentElement;
      }
      return addr.parentElement instanceof HTMLElement ? addr.parentElement : addr;
    }
    return null;
  }

  /** Header bar ~h-[70px] containing token metrics (价格/池子/总税率). Never body. */
  function findGmgnTokenPageRoot() {
    const directAddress = document.querySelector("#token-base-address");
    if (directAddress instanceof HTMLElement && !isLargeTokenLinkCardNode(directAddress)) {
      try {
        const r = directAddress.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 240) {
          return directAddress.parentElement instanceof HTMLElement
            ? directAddress.parentElement
            : directAddress;
        }
      } catch (_addr) {
        // ignore
      }
    }
    const strip = gmgnTokenHeaderScope();
    if (strip instanceof HTMLElement) return strip;
    const taxLab = findGmgnTaxRateLabel();
    if (taxLab) {
      let p = taxLab;
      for (let i = 0; i < 10 && p; i += 1) {
        if (!(p instanceof HTMLElement)) break;
        if (p === document.body || p === document.documentElement) break;
        try {
          const r = p.getBoundingClientRect();
          if (
            r.width > 500 &&
            r.width < window.innerWidth * 0.98 &&
            r.height >= 48 &&
            r.height <= 120 &&
            r.top < 200
          ) {
            return p;
          }
        } catch (_tax) {
          break;
        }
        p = p.parentElement;
      }
    }
    return null;
  }

  function findGmgnTaxRateLabel() {
    const now = Date.now();
    const cached = taxRateLabelCache.el;
    if (
      cached instanceof HTMLElement &&
      cached.isConnected &&
      now - taxRateLabelCache.at < TAX_LABEL_CACHE_MS
    ) {
      const ct = (cached.textContent || "").replace(/\s+/g, " ").trim();
      if (ct === "总税率" || (ct.startsWith("总税率") && ct.length <= 16)) {
        return cached;
      }
    }

    let found = null;
    const root = gmgnTokenHeaderScope();
    if (root?.querySelectorAll) {
      const nodes = root.querySelectorAll("span, div");
      const max = Math.min(nodes.length, 80);
      for (let i = 0; i < max; i += 1) {
        const el = nodes[i];
        if (!(el instanceof HTMLElement) || el.childElementCount > 2) continue;
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (t === "总税率" || (t.startsWith("总税率") && t.length <= 16)) {
          found = el;
          break;
        }
      }
    }

    taxRateLabelCache = { el: found, at: now };
    return found;
  }

  /** Token detail URL with a CA that is NOT a fee target — no fee badge work needed. */
  function isNonTargetTokenPage() {
    if (!isTokenDetailRoute()) return false;
    const m = String(location.pathname || "").match(/0x[a-fA-F0-9]{40}/i);
    if (!m) return false;
    const token = m[0].toLowerCase();
    if (
      TARGET_TOKEN_RE.test(token) ||
      isFourPoolSuffix(token) ||
      isHostOnlyPoolAddr(token) ||
      isGeniusFunSuffix(token) ||
      geniusFunAddrSet.has(token) ||
      ponsV2AddrSet.has(token)
    ) {
      return false;
    }
    return true;
  }

  /**
   * Token/K-line header already has badge (chart can thrash freely).
   * Do NOT use "any badge on page" — side-board / ghost list badges must not silence header scans.
   */
  function isTokenPageSettledWithBadge() {
    if (!isTokenDetailRoute()) return false;
    try {
      if (isGmgnTokenPage()) return hasGmgnTokenHeaderBadge();
      if (isDebotTokenPage()) {
        // STRICT: only a badge inside the header strip counts as settled.
        // Ghost meme-list cards of the same CA must NOT cancel SPA progressive.
        return hasDebotTokenHeaderBadge();
      }
      return false;
    } catch (_err) {
      return false;
    }
  }

  /**
   * True if badge sits on GMGN token header beside short CA (not war-room, not 总税率).
   * 0.5.3: use findGmgnHeaderBadgeEl (stable).
   */
  function getCachedGmgnHeaderBadge(token) {
    const tok = String(token || "").toLowerCase();
    const cached = gmgnHeaderBadgeCache;
    if (
      !tok ||
      cached.token !== tok ||
      !(cached.el instanceof HTMLElement) ||
      !cached.el.isConnected ||
      cached.el.dataset.feeHeader !== "1" ||
      cached.el.dataset.feeToken !== tok
    ) {
      if (cached.token === tok || !tok) {
        gmgnHeaderBadgeCache = { token: "", el: null };
      }
      return null;
    }
    return cached.el;
  }

  function hasGmgnTokenHeaderBadge() {
    try {
      const token = extractTokenFromUrl();
      if (!token) return false;
      const cached = getCachedGmgnHeaderBadge(token);
      if (cached) {
        finishTokenEnterTransition();
        return true;
      }
      // A resize mutation arrives after layout invalidation. Never turn its observer
      // callback into a synchronous layout by probing the whole header here.
      if (isGmgnTrenchResizeCooling()) return false;
      const found = !!findGmgnHeaderBadgeEl(token);
      if (found) finishTokenEnterTransition();
      return found;
    } catch (_err) {
      return false;
    }
  }

  /**
   * GMGN K-line: pure short CA leaf matching URL (top-left header band).
   * js-mcp 0.4.50: `0xa4...7777` is often <span> inside flex copy row at ~left 120.
   * Must NOT rely on document-order caps that skip past the leaf.
   */
  /**
   * Optional x of 「总税率」label in header — used to keep address left of metrics.
   * Multi-panel layout: tax may be at x>1500; address at x~700 (still middle of viewport).
   */
  function findGmgnTaxLabelLeft() {
    try {
      const lab = findGmgnTaxRateLabel();
      if (lab instanceof HTMLElement && lab.isConnected) {
        const r = lab.getBoundingClientRect();
        if (r.width > 0 && r.top >= 0 && r.top < 220) return r.left;
      }
    } catch (_err) {
      // ignore
    }
    return 0;
  }

  /**
   * True if node is inside left/side 战壕 column (inline multi-panel), not K-line header.
   * User repro: with left trench open, leftmost short-CA match steals header paint.
   */
  function isInsideGmgnSideTrench(el) {
    if (!(el instanceof HTMLElement)) return false;
    try {
      const col = el.closest?.(
        "div.flex.flex-col.flex-1.overflow-hidden, div.flex.flex-col.flex-1.border-line-100"
      );
      if (!(col instanceof HTMLElement)) return false;
      const cr = col.getBoundingClientRect();
      // Tall narrow side boards only (left 战壕 / mid 钱包).
      if (cr.height < 280) return false;
      if (cr.width >= window.innerWidth * 0.55) return false;
      // Side panel starts near left edge; chart header starts mid-page when multi-panel open.
      if (cr.left < window.innerWidth * 0.42) return true;
    } catch (_err) {
      return false;
    }
    return false;
  }

  /** True when GMGN token page shows a tall left 战壕/side board (inline multi-panel). */
  function isGmgnInlineTrenchOpen() {
    try {
      const cols = document.querySelectorAll(
        "div.flex.flex-col.flex-1.overflow-hidden, div.flex.flex-col.flex-1.border-line-100"
      );
      for (let i = 0; i < cols.length; i += 1) {
        const el = cols[i];
        if (!(el instanceof HTMLElement)) continue;
        const r = el.getBoundingClientRect();
        if (
          r.height >= 280 &&
          r.width >= 180 &&
          r.width < window.innerWidth * 0.5 &&
          r.left < window.innerWidth * 0.42 &&
          r.top < window.innerHeight
        ) {
          return true;
        }
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /**
   * 0.5.9 js-mcp: GMGN exposes stable header short-CA node:
   *   <span id="token-base-address" data-addr="0x…">0x..7777</span>
   * Prefer this over scanning whole document (avoids left-trench false matches).
   */
  function findGmgnOfficialTokenBaseAddress(urlTok) {
    if (!urlTok) return null;
    try {
      const byId = document.getElementById("token-base-address");
      if (byId instanceof HTMLElement) {
        if (isLargeTokenLinkCardNode(byId)) return null;
        const addr = normalizeToken(byId.getAttribute("data-addr") || byId.getAttribute("title") || "");
        const text = (byId.textContent || "").trim();
        if ((!addr || addr === urlTok) && (!text || tokenMatchesShort(urlTok, text.match(SHORT_TOKEN_RE)?.[0] || text) || TARGET_SHORT_TOKEN_RE.test(text))) {
          if (!isInsideGmgnSideTrench(byId)) {
            const r = byId.getBoundingClientRect();
            if (
              r.width > 0 &&
              r.height > 0 &&
              r.height <= 48 &&
              r.bottom > 0 &&
              r.top < Math.min(window.innerHeight, 360)
            ) {
              return byId;
            }
          }
        }
      }
      // data-addr exact full CA (header only)
      const nodes = document.querySelectorAll(`[data-addr="${urlTok}"], [data-addr="${urlTok.toLowerCase()}"], [data-addr="${urlTok.toUpperCase()}"]`);
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (!(el instanceof HTMLElement)) continue;
        if (isLargeTokenLinkCardNode(el)) continue;
        if (isInsideGmgnSideTrench(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.height > 48) continue;
        if (r.bottom <= 0 || r.top >= Math.min(window.innerHeight, 360)) continue;
        return el;
      }
    } catch (_err) {
      // ignore
    }
    return null;
  }

  function findGmgnHeaderShortCaLeaf(urlTok) {
    if (!urlTok) return null;
    // 0.5.9: official GMGN node first (js-mcp ground truth on multi-panel + full-width).
    const official = findGmgnOfficialTokenBaseAddress(urlTok);
    if (official) return official;

    try {
      const hits = [];
      const taxLeft = findGmgnTaxLabelLeft();
      const multiPanel = isGmgnInlineTrenchOpen();
      // 0.5.7/0.5.9: multi-panel skip left trench; full-width keep header band leaves.
      const pushIfOk = (el) => {
        if (!(el instanceof HTMLElement) || hits.includes(el)) return;
        if (isLargeTokenLinkCardNode(el)) return;
        if (multiPanel && isInsideGmgnSideTrench(el)) return;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.height > 36) return;
        if (r.top < 55 || r.top > 175) return;
        if (r.left < 0 || r.right > window.innerWidth + 20) return;
        if (taxLeft > 200 && r.left >= taxLeft - 8) return;
        if (r.left > window.innerWidth * 0.92) return;
        hits.push(el);
      };

      // 1) Exact title=full CA
      try {
        document.querySelectorAll("[title]").forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          const titleTok = normalizeToken(el.getAttribute("title") || "");
          if (titleTok !== urlTok) return;
          if (multiPanel && isInsideGmgnSideTrench(el)) return;
          const leaf =
            Array.from(el.querySelectorAll("span, div, a")).find((n) => {
              const tt = (n.textContent || "").trim();
              return (
                TARGET_SHORT_TOKEN_RE.test(tt) &&
                tt.length <= 22 &&
                (!n.children || n.children.length === 0)
              );
            }) || el;
          pushIfOk(leaf);
        });
      } catch (_err) {
        // ignore
      }

      // 2) Visible short-CA text leaves in header band（只扫顶栏，禁止整页）
      const headerScope = gmgnTokenHeaderScope() || document.querySelector("#token-base-address");
      const nodes = headerScope
        ? headerScope.querySelectorAll("span, a, div, p, button")
        : [];
      const max = Math.min(nodes.length, 120);
      for (let i = 0; i < max; i += 1) {
        const el = nodes[i];
        if (!(el instanceof HTMLElement)) continue;
        const own = Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => (n.textContent || "").trim())
          .join("");
        const t = (
          own ||
          (el.children && el.children.length === 0 ? (el.textContent || "").trim() : "")
        ).trim();
        if (!t || t.length > 22 || t.length < 8) continue;
        if (!TARGET_SHORT_TOKEN_RE.test(t) && !SHORT_TOKEN_RE.test(t)) continue;
        if (!tokenMatchesShort(urlTok, t.match(SHORT_TOKEN_RE)?.[0] || t)) continue;
        if (el.children && el.children.length > 1) continue;
        pushIfOk(el);
      }

      if (!hits.length) return null;
      hits.sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        if (multiPanel) {
          if (Math.abs(ar.left - br.left) > 12) return br.left - ar.left;
        } else {
          if (Math.abs(ar.left - br.left) > 12) return ar.left - br.left;
        }
        if (Math.abs(ar.top - br.top) > 4) return ar.top - br.top;
        return ar.width * ar.height - br.width * br.height;
      });
      return hits[0];
    } catch (_err) {
      return null;
    }
  }

  /**
   * True if badge is already sitting next to the short CA (not 总税率 metrics).
   * 0.5.8: fee-header alone is NOT enough — must not be in left trench; prefer short CA neighbor.
   */
  function isGmgnBadgeBesideAddress(icon, urlTok) {
    if (!(icon instanceof HTMLElement)) return false;
    try {
      if (isLargeTokenLinkCardNode(icon)) return false;
      const r = icon.getBoundingClientRect();
      if (
        r.width < 2 ||
        r.height < 2 ||
        r.bottom <= 0 ||
        r.top >= Math.min(window.innerHeight, 360)
      ) {
        return false;
      }
      if (isInsideGmgnSideTrench(icon)) return false;
      // Header lock identifies intent, but the badge must still be beside the current address.
      // React can leave an old connected row while replacing #token-base-address.
      if (icon.dataset.feeHeader === "1") {
        if (urlTok && icon.dataset.feeToken && icon.dataset.feeToken !== urlTok) return false;
      }
      const mount = icon.closest?.("[data-flap-mount]");
      const mk = mount?.dataset?.flapMount || "";
      if (mk === "gmgn-header-metrics" || mk === "gmgn-tax-cell") return false;
      if (mk === "gmgn-header-address" || mk === "gmgn-header-address-leaf") return true;

      // prev sibling is short CA (strongest signal, no absolute-x gate).
      const prev = icon.previousElementSibling;
      if (prev) {
        const pt = (prev.textContent || "").trim();
        if (
          (TARGET_SHORT_TOKEN_RE.test(pt) || SHORT_TOKEN_RE.test(pt)) &&
          pt.length <= 22 &&
          (!urlTok || tokenMatchesShort(urlTok, pt.match(SHORT_TOKEN_RE)?.[0] || pt))
        ) {
          return true;
        }
      }

      // Near short CA leaf (geometry relative to leaf, works at any viewport x).
      const short = findGmgnHeaderShortCaLeaf(urlTok);
      if (short && short.isConnected) {
        const sr = short.getBoundingClientRect();
        if (
          Math.abs(r.top - sr.top) <= 32 &&
          r.left >= sr.left - 12 &&
          r.left <= sr.right + 280
        ) {
          return true;
        }
        if (
          icon.previousElementSibling === short ||
          short.nextElementSibling === icon ||
          (icon.parentElement && icon.parentElement === short.parentElement)
        ) {
          return true;
        }
      }

      // Explicit reject: next to 总税率 text.
      if (prev) {
        const pt = (prev.textContent || "").replace(/\s+/g, " ").trim();
        if (/总税率/.test(pt)) return false;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /** Mount host: always the short CA leaf (afterend). Never the metrics strip. */
  function findGmgnHeaderAddressMount() {
    const urlTok = extractTokenFromUrl();
    if (!urlTok) return null;
    const short = findGmgnHeaderShortCaLeaf(urlTok);
    if (!(short instanceof HTMLElement)) return null;
    short.dataset.flapMount = "gmgn-header-address-leaf";
    // Mark parent for CSS/debug only — placement still uses leaf afterend.
    if (short.parentElement instanceof HTMLElement) {
      short.parentElement.dataset.flapMount = "gmgn-header-address";
    }
    return short;
  }

  /**
   * Direct paint for GMGN K-line header.
   * 0.5.3: if already beside short CA, only refresh label — never wipe-and-repaint
   * (mutation/scan-pre thrash caused badge flash-then-gone).
   */
  function tryPaintGmgnTokenHeader(reason) {
    if (!isGmgnTokenPage() || !isExtensionContextValid()) return false;
    const urlTok = resolveUrlFeeToken();
    if (!urlTok) return false;
    if (pageUrlIsRobinhoodToken()) {
      if (!isRhKlineFeeTarget(urlTok)) {
        stripTokenHeaderBadge(urlTok);
        return false;
      }
    } else if (!isFeeTargetToken(urlTok)) {
      stripTokenHeaderBadge(urlTok);
      return false;
    }
    if (shouldDeferGmgnTrenchResizeWork()) {
      return !!getCachedGmgnHeaderBadge(urlTok);
    }

    if (!pageUrlIsRobinhoodToken() && !isHostOnlyPoolAddr(urlTok)) {
      if (isGeniusFunToken(urlTok)) rememberGeniusFunAddr(urlTok);
      queueToken(urlTok);
    }

    const existingGood = findGmgnHeaderBadgeEl(urlTok);
    if (
      existingGood &&
      pageUrlIsRobinhoodToken() &&
      (existingGood.dataset.feeLoading === "1" || isFeeLoadingEntry(resolveEntry(urlTok)))
    ) {
      stripTokenHeaderBadge(urlTok);
    } else if (existingGood) {
      const headerCard =
        existingGood.closest(`[${CARD_DATA}]`) ||
        climbGmgnHeaderCardFromLeaf(existingGood) ||
        existingGood.parentElement;
      const entryHitRaw = getEntryForCard(
        headerCard instanceof HTMLElement ? headerCard : existingGood,
        urlTok
      );
      const entryHit = stampSelfDividendName(
        entryHitRaw,
        urlTok,
        headerCard instanceof HTMLElement ? headerCard : existingGood
      );
      if (entryHit && !isFeeLoadingEntry(entryHit)) {
        try {
          const q = headerPoolQuoteForPaint(
            urlTok,
            entryHit,
            headerCard instanceof HTMLElement ? headerCard : existingGood
          );
          const presentation = computeBadgePresentation(entryHit, q, urlTok);
          if (presentation.label) {
            const textEl = existingGood.querySelector(".gmgn-fee-mode-icon__text");
            const shown = textEl ? textEl.textContent : existingGood.textContent;
            if (shown !== presentation.label || existingGood.className !== presentation.className) {
              applyBadgeUi(existingGood, presentation, urlTok);
            }
          }
        } catch (_err) {
          // ignore
        }
      }
      finishTokenEnterTransition();
      return true;
    }

    const addrLeaf = findGmgnHeaderAddressMount();
    // A committed token URL is not sufficient: wait for the official address row.
    // Falling back to the page root can mount into the outgoing trench subtree.
    if (!(addrLeaf instanceof HTMLElement) || isLargeTokenLinkCardNode(addrLeaf)) {
      recoverStuckBatch(false);
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
      return false;
    }
    removeStaleTokenHeaderBadges(urlTok);
    const host = climbGmgnHeaderCardFromLeaf(addrLeaf) || addrLeaf;
    const markHost = host instanceof HTMLElement ? host : addrLeaf;
    if (!pageUrlIsRobinhoodToken()) {
      trySeedHostFeeForCard(markHost, urlTok);
    }
    const entry = stampSelfDividendName(
      getEntryForCard(markHost, urlTok) || resolveEntry(urlTok),
      urlTok,
      markHost
    );
    markHost.dataset[CARD_MARK] = urlTok;
    try {
      markHost.setAttribute(CARD_DATA, urlTok);
    } catch (_err) {
      // ignore
    }

    // RH 无 /modes：没有 host-fee 就不画（含 ⏳）。BSC 才用待加载占位。
    if (!entry) {
      if (pageUrlIsRobinhoodToken() || isHostOnlyPoolAddr(urlTok)) {
        stripTokenHeaderBadge(urlTok);
        return false;
      }
      recoverStuckBatch(false);
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
      let okLoad = forceAppendGmgnHeaderBadge(
        markHost,
        urlTok,
        FEE_LOADING_ENTRY,
        addrLeaf
      );
      if (okLoad || findGmgnHeaderBadgeEl(urlTok)) {
        finishTokenEnterTransition();
        armGmgnHeaderDomWatch();
        return true;
      }
      armGmgnHeaderDomWatch();
      return false;
    }

    // Address-only paint (no renderMode → findIconTarget → 总税率 path).
    let ok = forceAppendGmgnHeaderBadge(markHost, urlTok, entry, addrLeaf);
    // Retry once after short delay if leaf was late (SPA multi-panel).
    if (!ok && !findGmgnHeaderBadgeEl(urlTok)) {
      window.setTimeout(() => {
        if (!isExtensionContextValid() || !isGmgnTokenPage()) return;
        if (hasGmgnTokenHeaderBadge()) return;
        try {
          forceAppendGmgnHeaderBadge(
            markHost && markHost.isConnected ? markHost : findGmgnTokenPageRoot(),
            urlTok,
            entry,
            findGmgnHeaderAddressMount()
          );
          armGmgnHeaderDomWatch();
        } catch (_err) {
          // ignore
        }
      }, 120);
    }
    if (ok || findGmgnHeaderBadgeEl(urlTok)) {
      finishTokenEnterTransition();
      armGmgnHeaderDomWatch();
      debugInfo("gmgn:header-paint", {
        reason,
        token: urlTok.slice(0, 12),
        mount: "address"
      });
      return true;
    }
    // Keep watching so React rewrite of token-base-address can re-trigger paint.
    armGmgnHeaderDomWatch();
    return false;
  }

  /**
   * Visible K-line HEADER badge for URL token only.
   * 0.5.8: NEVER treat left-trench same-CA list badge as header success
   * (that made tryPaint/guardian skip forever after first flash).
   */
  function findGmgnHeaderBadgeEl(urlTok) {
    if (!urlTok) return null;
    const cached = getCachedGmgnHeaderBadge(urlTok);
    if (cached) return cached;
    try {
      const nodes = document.querySelectorAll(
        `[${ICON_DATA}="1"][data-fee-token="${urlTok}"]`
      );
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (!(el instanceof HTMLElement) || !document.contains(el)) continue;
        // Must be explicit header lock and still belong to the current address row.
        if (el.dataset.feeHeader !== "1") continue;
        if (isInsideGmgnSideTrench(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        if (r.bottom <= 0 || r.top >= Math.min(window.innerHeight, 360)) continue;
        if (!isGmgnBadgeBesideAddress(el, urlTok)) continue;
        gmgnHeaderBadgeCache = { token: urlTok, el };
        return el;
      }
    } catch (_err) {
      // ignore
    }
    return null;
  }

  /** Never delete a locked K-line header badge (except explicit page leave). */
  function isGmgnLockedHeaderBadge(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.dataset.feeHeader !== "1") return false;
    if (!isGmgnTokenPage()) return false;
    if (isInsideGmgnSideTrench(el)) return false;
    const urlTok = extractTokenFromUrl();
    if (!urlTok) return false;
    if (el.dataset.feeToken && el.dataset.feeToken !== urlTok) return false;
    return isGmgnBadgeBesideAddress(el, urlTok);
  }

  /** Climb from short CA leaf to a reasonable header card host (for CARD_MARK only). */
  function climbGmgnHeaderCardFromLeaf(leaf) {
    if (!(leaf instanceof HTMLElement)) return null;
    let p = leaf;
    for (let d = 0; p && d < 10; d += 1) {
      if (!(p instanceof HTMLElement)) break;
      if (p === document.body || p === document.documentElement) break;
      const r = p.getBoundingClientRect();
      if (
        r.width >= 200 &&
        r.width < window.innerWidth * 0.98 &&
        r.height >= 36 &&
        r.height <= 160 &&
        r.top >= 0 &&
        r.top < 220
      ) {
        return p;
      }
      p = p.parentElement;
    }
    return leaf.parentElement instanceof HTMLElement ? leaf.parentElement : leaf;
  }

  /**
   * Insert badge immediately after GMGN header short CA leaf.
   * 0.4.50: never fall back to 总税率 mount.
   */
  function forceAppendGmgnHeaderBadge(host, token, entry, shortHint) {
    if (!entry || !token) return false;
    if (pageUrlIsRobinhoodToken()) {
      if (!isRhKlineFeeTarget(token)) return false;
      if (isFeeLoadingEntry(entry) || isHostFeeEntryPending(entry)) return false;
    }
    try {
      let q = "";
      if (!isFeeLoadingEntry(entry)) {
        q = headerPoolQuoteForPaint(
          token,
          entry,
          host instanceof HTMLElement ? host : null
        );
      }
      const presentation = computeBadgePresentation(entry, q, token);
      const { label } = presentation;
      if (!label) return false;

      // Already correct → in-place update only (0.5.3/0.5.4 flash fix).
      const already = findGmgnHeaderBadgeEl(token);
      if (already) {
        applyBadgeUi(already, presentation, token);
        already.dataset.feeHeader = "1";
        already.dataset.feePosMode = "default";
        if (gmgnEmbeddedDirtyCards.size > 0) scheduleGmgnEmbeddedDirtyPass();
        return true;
      }

      // Resolve pure text leaf (SPAN) — not the flex wrapper.
      let leaf =
        shortHint instanceof HTMLElement && shortHint.isConnected ? shortHint : null;
      if (!leaf) leaf = findGmgnHeaderShortCaLeaf(token);
      if (leaf && leaf.children && leaf.children.length > 0) {
        const inner = Array.from(leaf.querySelectorAll("span, div")).find((n) => {
          const t = (n.textContent || "").trim();
          return (
            TARGET_SHORT_TOKEN_RE.test(t) &&
            t.length <= 22 &&
            (!n.children || n.children.length === 0)
          );
        });
        if (inner instanceof HTMLElement) leaf = inner;
      }
      if (!(leaf instanceof HTMLElement) || !leaf.isConnected) return false;
      // Never mount on left 战壕 leaf when multi-panel open — K-line address only.
      if (isGmgnInlineTrenchOpen() && isInsideGmgnSideTrench(leaf)) return false;

      // Only remove WRONG top-strip mounts for this token (总税率 / orphan).
      // Do NOT wipe locked/good address badges.
      try {
        document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (n.dataset.feeToken && n.dataset.feeToken !== token) return;
          if (isGmgnLockedHeaderBadge(n)) return;
          if (isGmgnBadgeBesideAddress(n, token)) return;
          const r = n.getBoundingClientRect();
          if (r.top < 0 || r.top >= 220) return;
          try {
            n.remove();
          } catch (_err) {
            // ignore
          }
        });
      } catch (_err) {
        // ignore
      }

      const icon = document.createElement("span");
      icon.dataset[ICON_MARK] = "1";
      icon.dataset.feePosMode = "default";
      // 0.5.4: lock header badge so list remount / isStable thrash cannot delete it.
      icon.dataset.feeHeader = "1";
      applyBadgeUi(icon, presentation, token);

      leaf.dataset.flapMount = "gmgn-header-address-leaf";
      leaf.insertAdjacentElement("afterend", icon);

      const markHost =
        host instanceof HTMLElement
          ? host
          : climbGmgnHeaderCardFromLeaf(leaf) || leaf.parentElement || leaf;
      if (markHost instanceof HTMLElement) {
        markHost.dataset[CARD_MARK] = token;
        try {
          markHost.setAttribute(CARD_DATA, token);
        } catch (_err) {
          // ignore
        }
      }
      if (leaf.parentElement instanceof HTMLElement) {
        leaf.parentElement.dataset.flapMount = "gmgn-header-address";
      }

      // 0.5.5/0.5.7: insert success + visible; reject if multi-panel and landed in left trench.
      if (!icon.isConnected) return false;
      if (
        isGmgnInlineTrenchOpen() &&
        (isInsideGmgnSideTrench(icon) || isInsideGmgnSideTrench(leaf))
      ) {
        try {
          icon.remove();
        } catch (_errRm) {
          // ignore
        }
        return false;
      }
      const r = icon.getBoundingClientRect();
      const visible = r.width >= 2 && r.height >= 2;
      if (visible) gmgnHeaderBadgeCache = { token, el: icon };
      if (visible && gmgnEmbeddedDirtyCards.size > 0) scheduleGmgnEmbeddedDirtyPass();
      return visible;
    } catch (_err) {
      return false;
    }
  }

  /** True if this card is the GMGN K-line header host (must not be wiped by list extract miss). */
  function isGmgnHeaderMarkedCard(card) {
    if (!(card instanceof HTMLElement) || !isGmgnTokenPage()) return false;
    try {
      if (isGmgnTokenHeaderCard(card)) return true;
      const urlTok = extractTokenFromUrl();
      if (!urlTok) return false;
      const marked = card.dataset[CARD_MARK] || card.getAttribute(CARD_DATA) || "";
      if (marked && marked === urlTok) {
        const r = card.getBoundingClientRect();
        if (r.top >= 0 && r.top < 240 && r.height <= 200) return true;
      }
      // Badge already beside address lives under/near this card.
      const icon = card.querySelector?.(`[${ICON_DATA}="1"]`);
      if (icon && isGmgnBadgeBesideAddress(icon, urlTok)) return true;
    } catch (_err) {
      return false;
    }
    return false;
  }

  /** Cheap: open modal / search history panel needs light scan. Cached 250ms (mutation thrash). */
  function quickHasOpenOverlay() {
    const now = Date.now();
    if (now - overlayDetectCache.at < 250) return overlayDetectCache.open;
    let open = false;
    try {
      const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
      for (let i = 0; i < dialogs.length; i += 1) {
        const el = dialogs[i];
        if (!(el instanceof HTMLElement)) continue;
        if (isExplicitlyHiddenOverlay(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 280 && r.height >= 120 && r.top < window.innerHeight && r.bottom > 0) {
          open = true;
          break;
        }
      }
      if (!open && isDebotHost()) {
        const modals = document.querySelectorAll(".MuiModal-root, .MuiDialog-root");
        for (let i = 0; i < Math.min(modals.length, 6); i += 1) {
          const el = modals[i];
          if (!(el instanceof HTMLElement) || isExplicitlyHiddenOverlay(el)) continue;
          const paper =
            el.querySelector?.('[role="dialog"], .MuiDialog-paper, .MuiPaper-root') || el;
          if (!(paper instanceof HTMLElement) || isExplicitlyHiddenOverlay(paper)) continue;
          const r = paper.getBoundingClientRect();
          if (r.width >= 280 && r.height >= 120 && r.top < window.innerHeight && r.bottom > 0) {
            open = true;
            break;
          }
        }
      }
      if (!open && isGmgnHost()) {
        const exact = document.querySelector(GMGN_FIXED_SEARCH_ROOT_SELECTOR);
        if (exact instanceof HTMLElement && !isExplicitlyHiddenOverlay(exact)) {
          const r = exact.getBoundingClientRect();
          open = r.width >= 260 && r.height >= 100 && r.top < window.innerHeight && r.bottom > 0;
        }
      }
      if (!open && isGmgnHost()) {
        // The permanent header input also contains 搜索/合约. Only the modal's
        // richer placeholder is authoritative, otherwise the trench queue pauses forever.
        const inputs = document.querySelectorAll(GMGN_OVERLAY_INPUT_SELECTOR);
        for (let i = 0; i < Math.min(inputs.length, 6); i += 1) {
          const inp = inputs[i];
          if (!(inp instanceof HTMLElement)) continue;
          const r = inp.getBoundingClientRect();
          if (r.width >= 120 && r.height >= 20 && r.top > 30 && r.bottom < window.innerHeight - 10) {
            open = true;
            break;
          }
        }
      }
    } catch (_err) {
      open = false;
    }
    overlayDetectCache = { at: now, open };
    return open;
  }

  /**
   * Mount next to 总税率 metric (user arrow on header right).
   * js-mcp: parent strip `flex items-center gap-[16px]` with 8 metric cells.
   */
  function findGmgnTokenPageMount() {
    const taxLab = findGmgnTaxRateLabel();
    if (!taxLab) return null;

    // Climb to the metric column cell (text-left 52×37) then to the gap-[16px] row.
    let cell = taxLab;
    for (let i = 0; i < 5 && cell; i += 1) {
      const r = cell.getBoundingClientRect();
      if (r.width >= 40 && r.width <= 120 && r.height >= 28 && r.height <= 48) {
        // column cell
        break;
      }
      cell = cell.parentElement;
    }
    if (!(cell instanceof HTMLElement)) cell = taxLab.parentElement;

    let strip = cell;
    for (let i = 0; i < 5 && strip; i += 1) {
      const st = window.getComputedStyle(strip);
      const r = strip.getBoundingClientRect();
      const cls = (strip.className || "").toString();
      if (
        st.display === "flex" &&
        (st.flexDirection === "row" || cls.includes("gap-[16px]")) &&
        r.width > 280 &&
        r.height >= 24 &&
        r.height <= 56 &&
        strip.children.length >= 3
      ) {
        strip.dataset.flapMount = "gmgn-header-metrics";
        if (cell instanceof HTMLElement) cell.dataset.flapTaxCell = "1";
        return strip;
      }
      strip = strip.parentElement;
    }

    if (cell instanceof HTMLElement) {
      cell.dataset.flapMount = "gmgn-tax-cell";
      return cell;
    }
    return null;
  }

  function placeGmgnTokenIcon(target, icon) {
    const kind = target?.dataset?.flapMount || "";
    if (kind === "gmgn-trench-tax") {
      placeGmgnListTaxBadge(target, icon);
      return;
    }
    if (kind === "gmgn-trench-name") {
      placeGmgnListNameBadge(target, icon);
      return;
    }
    // 0.4.50: address leaf/row only. Metrics/tax mounts should not be used for header.
    if (kind === "gmgn-header-address-leaf") {
      target.insertAdjacentElement("afterend", icon);
      return;
    }
    if (kind === "gmgn-header-address") {
      const leaf =
        Array.from(target.querySelectorAll("span, div")).find((n) => {
          const t = (n.textContent || "").trim();
          return (
            TARGET_SHORT_TOKEN_RE.test(t) &&
            t.length <= 22 &&
            (!n.children || n.children.length === 0)
          );
        }) || target;
      if (leaf instanceof HTMLElement) {
        leaf.insertAdjacentElement("afterend", icon);
        return;
      }
      target.append(icon);
      return;
    }
    // Legacy metrics kinds: if somehow called, still try address first.
    if (kind === "gmgn-header-metrics" || kind === "gmgn-tax-cell") {
      const addr = findGmgnHeaderAddressMount();
      if (addr) {
        addr.insertAdjacentElement("afterend", icon);
        return;
      }
    }
    // List Tax chips still use beside-tax.
    placeBesideTaxChip(target, icon);
  }

  /**
   * Narrow side panels (钱包追踪 / 持仓) — not meme board cards.
   * js-mcp 0.5.29: left 钱包追踪 column ~287–291px; row cards ~192px @ left≈0.
   * 0.7.3: 放宽宽度到 ~520（弹层/宽栏「钱包 1 追踪…」）并认「追踪/喊单/监控」。
   */
  function isDebotSideRailCard(card) {
    if (!(card instanceof HTMLElement)) return false;
    try {
      let p = card;
      for (let i = 0; i < 14 && p && p !== document.body; i++) {
        const sentry = gmgnPanelSentryHay(p);
        if (
          /FollowWallet|Tracking\.tsx|WalletTrack|FollowToast|wallet.?track/i.test(sentry)
        ) {
          return true;
        }
        const pr = p.getBoundingClientRect();
        if (
          pr.left < 80 &&
          pr.width >= 160 &&
          pr.width <= 560 &&
          pr.height >= 160
        ) {
          const head = gmgnPanelChromeText(p);
          if (
            /钱包追踪|自选热门|持仓/.test(head) &&
            !/新创建|即将打满|已开盘|已迁移/.test(head.slice(0, 40))
          ) {
            return true;
          }
        }
        p = p.parentElement;
      }
    } catch (_errCol) {
      // ignore
    }
    const r = card.getBoundingClientRect();
    if (r.right > window.innerWidth - 40 && r.width > 0 && r.width < 280) return true;
    if (r.width > 0 && r.width <= 200 && r.height > 0 && r.height < 56) return true;
    return false;
  }

  /**
   * GMGN 左侧「钱包 / 追踪 / 喊单 / 监控」面板（含弹层宽栏）。
   * 主战壕列在 mid 区；此栏 left≈0 且含追踪语义。
   */
  /**
   * Title/toolbar text only. Never read textContent of a virtual list — that
   * serializes every row and freezes the tab (收藏抽屉 / SOL 战壕).
   */
  function gmgnPanelChromeText(el) {
    if (!(el instanceof HTMLElement)) return "";
    const maxChars = 260;
    const chunks = [];
    const takeSmall = (n, depth) => {
      if (!(n instanceof HTMLElement) || depth > 3) return;
      if (chunks.join("").length >= maxChars) return;
      if (n.childElementCount > 12) {
        takeSmall(n.firstElementChild, depth + 1);
        const second = n.firstElementChild && n.firstElementChild.nextElementSibling;
        if (second && second.childElementCount <= 12) takeSmall(second, depth + 1);
        return;
      }
      const nodes = n.childNodes;
      for (let i = 0; i < nodes.length; i += 1) {
        const c = nodes[i];
        if (c.nodeType !== 3) continue;
        const t = String(c.nodeValue || "").replace(/\s+/g, "");
        if (!t) continue;
        chunks.push(t);
        if (chunks.join("").length >= maxChars) return;
      }
      let kid = n.firstElementChild;
      let k = 0;
      while (kid && k < 8 && chunks.join("").length < maxChars) {
        takeSmall(kid, depth + 1);
        kid = kid.nextElementSibling;
        k += 1;
      }
    };
    if (el.childElementCount > 12) {
      // 虚拟列表很大时标题在前几个工具栏子节点，不要只读第一张卡。
      let kid = el.firstElementChild;
      let k = 0;
      while (kid && k < 5 && chunks.join("").length < maxChars) {
        if (kid.childElementCount <= 16) takeSmall(kid, 0);
        kid = kid.nextElementSibling;
        k += 1;
      }
    } else {
      takeSmall(el, 0);
    }
    return chunks.join("").slice(0, maxChars);
  }

  function gmgnPanelSentryHay(el) {
    if (!(el instanceof HTMLElement)) return "";
    return `${el.getAttribute("data-sentry-source-file") || ""} ${
      el.getAttribute("data-sentry-component") || ""
    } ${String(el.className || "")}`;
  }

  function isGmgnWalletTrackPanelUncached(node) {
    if (!(node instanceof HTMLElement) || !isGmgnHost()) return false;
    try {
      let p = node;
      for (let i = 0; i < 18 && p && p !== document.body; i++) {
        if (
          p.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR) ||
          p.matches?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR)
        ) {
          return false;
        }
        const sentry = gmgnPanelSentryHay(p);
        const compact = gmgnPanelChromeText(p);
        const walletAt = compact.indexOf("钱包");
        const trackAt = compact.indexOf("追踪", Math.max(0, walletAt + 2));
        const callAt = compact.indexOf("喊单", Math.max(0, trackAt + 2));
        const monitorAt = compact.indexOf("监控", Math.max(0, callAt + 2));
        const noteAt = compact.indexOf("备注", Math.max(0, monitorAt + 2));
        const trenchTitle = /新创建|即将打满|已开盘|已迁移/.test(compact.slice(0, 260));
        if (trenchTitle) return false;
        if (
          GMGN_WALLET_TRACK_SENTRY_RE.test(sentry) &&
          !/PumpSub|SearchModal|TokenItem|CustomRndView/i.test(sentry)
        ) {
          return true;
        }
        if (compact.includes("钱包追踪")) {
          const pr = p.getBoundingClientRect();
          if (pr.width > 160 && pr.width <= 760 && pr.height >= 120) return true;
        }
        const semanticHits = [walletAt, trackAt, callAt, monitorAt, noteAt].filter(
          (at) => at >= 0
        ).length;
        const dollars = (compact.match(/\$\s*\d/g) || []).length;
        const percents = (compact.match(/[+-]?\d+(?:\.\d+)?%/g) || []).length;
        const hasNarrowWalletSignal =
          !trenchTitle &&
          !/(?:Tax|MC|总税率)/i.test(compact) &&
          dollars >= 2 &&
          percents >= 2;
        const structuralHint =
          GMGN_WALLET_TRACK_SENTRY_RE.test(sentry) ||
          /wallet|track|follow|monitor|watch/i.test(sentry);
        if (!trenchTitle && semanticHits >= 3) return true;
        if (
          !trenchTitle &&
          walletAt >= 0 &&
          (semanticHits >= 2 || structuralHint || hasNarrowWalletSignal)
        ) {
          return true;
        }
        p = p.parentElement;
      }
    } catch (_e) {
      // ignore
    }
    return false;
  }

  function isGmgnWalletTrackPanel(node) {
    if (!(node instanceof HTMLElement) || !isGmgnHost()) return false;
    const now = performance.now();
    const cached = gmgnPanelProbeCache.get(node);
    if (cached && cached.width === window.innerWidth) {
      const ttl = cached.value
        ? GMGN_PANEL_PROBE_TRUE_CACHE_MS
        : GMGN_PANEL_PROBE_FALSE_CACHE_MS;
      if (now - cached.at < ttl) return cached.value;
    }
    const value = isGmgnWalletTrackPanelUncached(node);
    gmgnPanelProbeCache.set(node, { at: now, width: window.innerWidth, value });
    return value;
  }

  /**
   * 底栏 FootButton 打开的抽屉：收藏 / 钱包追踪 / 社媒监控 / 持仓 / 热门 / 盈亏 / 信号 / 喊单。
   * js-mcp：一律挂在 AttachContainer + CustomRndView，战壕 TokenItem 在 PumpSub 里，不是这棵树。
   */
  function isGmgnSideDockPanel(node) {
    if (!(node instanceof HTMLElement) || !isGmgnHost()) return false;
    try {
      if (
        node.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR) ||
        node.closest?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR)
      ) {
        return false;
      }
      return Boolean(node.closest?.(GMGN_SIDE_DOCK_SEL));
    } catch (_e) {
      return false;
    }
  }

  /**
   * GMGN favorites drawer. WatchList 登录后是 TokenItem 卡，没有「币种/交易数」表头。
   */
  function isGmgnFavoritesPanel(node) {
    if (!(node instanceof HTMLElement) || !isGmgnHost()) return false;
    if (isGmgnSideDockPanel(node)) {
      try {
        const dock = node.closest?.(GMGN_SIDE_DOCK_SEL);
        const sentry = gmgnPanelSentryHay(dock || node);
        if (GMGN_FAVORITES_SENTRY_RE.test(sentry)) return true;
        const compact = gmgnPanelChromeText(dock || node);
        if (compact.slice(0, 80).includes("收藏")) return true;
      } catch (_fav) {
        return true;
      }
    }
    try {
      let p = node;
      for (let i = 0; i < 18 && p && p !== document.body; i++) {
        if (
          p.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR) ||
          p.matches?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR)
        ) {
          return false;
        }
        const sentry = gmgnPanelSentryHay(p);
        if (
          GMGN_FAVORITES_SENTRY_RE.test(sentry) &&
          !/PumpSub|SearchModal|TokenItem|FootButton/i.test(sentry)
        ) {
          return true;
        }
        p = p.parentElement;
      }
    } catch (_e) {
      // ignore
    }
    return false;
  }

  /**
   * GMGN 顶栏 ticker / 快捷买入条：top 很小的 chip，非三列战壕卡。
   * 用户反馈：AI Facto 旁错误挂徽章 → 直接禁止（不挪位）。
   */
  function isGmgnTopTickerOrChrome(node) {
    if (!(node instanceof HTMLElement) || !isGmgnHost()) return false;
    try {
      const r = node.getBoundingClientRect();
      if (r.height <= 0 || r.width <= 0) return false;
      // 顶栏横向 ticker / 快捷 token
      if (r.top >= 0 && r.top < 96 && r.height > 0 && r.height <= 56) {
        // 主列表卡高度通常 >70；顶栏 chip 偏矮
        if (r.width < 520) return true;
      }
      // 祖先是横向滚动顶条
      let p = node;
      for (let i = 0; i < 8 && p && p !== document.body; i++) {
        const pr = p.getBoundingClientRect();
        const st = window.getComputedStyle(p);
        if (
          pr.top >= 0 &&
          pr.top < 100 &&
          pr.height > 0 &&
          pr.height <= 72 &&
          pr.width > window.innerWidth * 0.35 &&
          (st.overflowX === "auto" ||
            st.overflowX === "scroll" ||
            /overflow-x|scroll-x|ticker|marquee/i.test(String(p.className || "")))
        ) {
          return true;
        }
        p = p.parentElement;
      }
    } catch (_e) {
      // ignore
    }
    return false;
  }

  /** 钱包详情弹窗（整窗或窗里的行）。只用 closest / 一次 querySelector，不读几何。 */
  function isGmgnWalletModalNode(node) {
    if (!(node instanceof HTMLElement) || !isGmgnHost()) return false;
    try {
      if (node.closest(GMGN_WALLET_MODAL_SEL)) return true;
      // 弹窗根节点本身（role=dialog）在 wallet-content 外层。
      if (node.matches('[role="dialog"]') && node.querySelector(GMGN_WALLET_MODAL_SEL)) {
        return true;
      }
      // 兜底：GMGN 改掉外层 testid 时，弹窗里的盈亏 / 持仓行仍带 recent-pnl-*。
      // 只认行级（代币链接本身），不拿它挡整个 dialog 根，免得搜索弹层以后混进同款行时整窗不扫。
      const row = node.closest('[href*="/token/"]');
      if (row && row.closest('[role="dialog"]') && row.querySelector(GMGN_WALLET_MODAL_ROW_SEL)) {
        return true;
      }
    } catch (_e) {
      return false;
    }
    return false;
  }

  /**
   * 统一门禁：禁止挂徽章的场景（钱包追踪 / 收藏 / 顶 ticker / 钱包详情弹窗）。
   * 所有 render/paint/overlay/viewport-quick 入口必须调用。
   */
  function computeBadgeMountForbidden(node) {
    if (!(node instanceof HTMLElement)) return false;
    try {
      // The Debot detector contains legacy card-size fallbacks and must never
      // classify GMGN anchors, Tax chips, or badge elements.
      if (isDebotHost() && isDebotSideRailCard(node)) return true;
      if (isGmgnWalletModalNode(node)) return true;
      if (isGmgnSideDockPanel(node)) return true;
      if (isGmgnWalletTrackPanel(node)) return true;
      if (isGmgnFavoritesPanel(node)) return true;
      if (isGmgnTopTickerOrChrome(node)) return true;
      // 顶栏全局：极矮且靠顶的 chip（双保险）
      const r = node.getBoundingClientRect();
      if (
        isGmgnHost() &&
        r.top >= 0 &&
        r.top < 88 &&
        r.height > 0 &&
        r.height < 44 &&
        r.width > 0 &&
        r.width < 280
      ) {
        return true;
      }
    } catch (_e) {
      // ignore
    }
    return false;
  }

  /** 禁区宿主上的徽章一律拆掉 */
  function isBadgeMountForbidden(node) {
    if (!(node instanceof HTMLElement)) return false;
    const now = performance.now();
    const href = node.getAttribute?.("href") || "";
    const parent = node.parentElement;
    const cached = badgeForbiddenCache.get(node);
    const cacheTtl = cached?.forbidden === true ? BADGE_FORBIDDEN_CACHE_MS : 180;
    if (
      cached &&
      now - cached.at < cacheTtl &&
      cached.href === href &&
      cached.parent === parent
    ) {
      return cached.forbidden;
    }
    const forbidden = computeBadgeMountForbidden(node);
    badgeForbiddenCache.set(node, { at: now, href, parent, forbidden });
    return forbidden;
  }

  function wipeForbiddenMountBadges(card, knownForbidden = false) {
    if (!(card instanceof HTMLElement)) return;
    if (!knownForbidden && !isBadgeMountForbidden(card)) return;
    try {
      removeAllBadgesForCard(card, card.dataset[CARD_MARK] || "");
      delete card.dataset[CARD_MARK];
      card.removeAttribute(CARD_DATA);
      cardTokenCache.delete(card);
      hrefTokenCache.delete(card);
    } catch (_e) {
      // ignore
    }
  }

  function isTabVisible() {
    return document.visibilityState === "visible";
  }

  function isTokenEnterTransitionActive() {
    if (!tokenEnterTransitionUntil) return false;
    if (Date.now() < tokenEnterTransitionUntil) return true;
    tokenEnterTransitionUntil = 0;
    return false;
  }

  function isTokenEnterPaintGraceActive() {
    return tokenEnterPaintAfter > 0 && Date.now() < tokenEnterPaintAfter;
  }

  function clearTokenEnterKickTimers() {
    tokenEnterKickTimers.forEach((id) => window.clearTimeout(id));
    tokenEnterKickTimers = [];
    if (tokenEnterExpireTimer) {
      window.clearTimeout(tokenEnterExpireTimer);
      tokenEnterExpireTimer = 0;
    }
  }

  function armTokenEnterTransition() {
    listReturnTransitionUntil = 0;
    gmgnOutgoingTrenchRoots = new WeakSet();
    if (listReturnTransitionTimer) {
      window.clearTimeout(listReturnTransitionTimer);
      listReturnTransitionTimer = null;
    }
    tokenEnterTransitionUntil = Date.now() + TOKEN_ENTER_TRANSITION_MS;
    tokenEnterPaintAfter = Date.now() + TOKEN_ENTER_PAINT_GRACE_MS;
    // Cancel work already queued for the outgoing trench. Direct header painters do not
    // use scheduleScan, so they can still mount once the real token header exists.
    scanTimerIds.forEach((id) => window.clearTimeout(id));
    scanTimerIds = [];
    scanScheduled = false;
    pendingLightScan = false;
    if (forceFullScanCoalesceTimer) {
      window.clearTimeout(forceFullScanCoalesceTimer);
      forceFullScanCoalesceTimer = null;
    }
    if (mutationDebounceTimer) {
      window.clearTimeout(mutationDebounceTimer);
      mutationDebounceTimer = null;
    }
    clearTokenEnterKickTimers();
    const kickLater = (ms, why) => {
      const id = window.setTimeout(() => {
        tokenEnterKickTimers = tokenEnterKickTimers.filter((x) => x !== id);
        if (!isExtensionContextValid() || !isTabVisible()) return;
        if (!isTokenDetailRoute()) return;
        try {
          unpaintedSidebarCache = { at: 0, val: false };
        } catch (_c) {
          // ignore
        }
        kickEmbeddedTrenchBadges(why);
        scheduleScan(0, {
          force: false,
          immediate: false,
          light: false,
          bypassForceGap: true
        });
      }, ms);
      tokenEnterKickTimers.push(id);
    };
    kickLater(600, "token-enter-600");
    kickLater(1200, "token-enter-1200");
    tokenEnterExpireTimer = window.setTimeout(() => {
      tokenEnterExpireTimer = 0;
      finishTokenEnterTransition();
      if (!isExtensionContextValid() || !isTabVisible() || !isTokenDetailRoute()) return;
      kickEmbeddedTrenchBadges("token-enter-expire");
      scheduleScan(0, {
        force: false,
        immediate: false,
        light: false,
        bypassForceGap: true
      });
    }, TOKEN_ENTER_TRANSITION_MS);
  }

  function finishTokenEnterTransition() {
    tokenEnterTransitionUntil = 0;
    tokenEnterPaintAfter = 0;
  }

  function isListReturnTransitionActive() {
    if (!listReturnTransitionUntil) return false;
    if (Date.now() < listReturnTransitionUntil) return true;
    listReturnTransitionUntil = 0;
    return false;
  }

  /**
   * A token URL can disappear while its K-line and embedded sidebar are still mounted.
   * A desktop trench is considered ready only when card-sized token rows span at least
   * two viewport columns. This rejects the single left sidebar shown on GMGN K-line.
   */
  function hasMountedTrenchSurface() {
    if (isTokenDetailRoute() || !document.body) return false;
    if (isGmgnHost()) {
      const now = Date.now();
      if (
        now - gmgnTrenchProbeCache.at < 48 &&
        gmgnTrenchProbeCache.roots.every((root) => root?.isConnected)
      ) {
        return gmgnTrenchProbeCache.ready;
      }
      const roots = getMountedGmgnTrenchRoots();
      const columns = new Set(roots.map((root) => listColumnBucket(root)));
      const freshFixedRootReady = roots.some(
        (root) =>
          root.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR) &&
          !gmgnOutgoingTrenchRoots.has(root)
      );
      // GMGN's current desktop layout nests both trench columns in one PumpSub
      // root. Treat two real scroll panes inside that root as mounted; requiring
      // two outer roots makes cache-first return wait for LIST_RETURN_TRANSITION_MS.
      let nestedColumns = 0;
      if (roots.length === 1) {
        try {
          nestedColumns = [...roots[0].querySelectorAll(".gmgn-scrollbar")].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= 240 && r.height >= 200 && r.bottom > 0 && r.top < window.innerHeight;
          }).length;
        } catch (_err) {
          nestedColumns = 0;
        }
      }
      const embeddedHomeReady = roots.length === 1 && nestedColumns >= 2;
      const ready =
        freshFixedRootReady ||
        (roots.length >= 2 && columns.size >= 2) ||
        embeddedHomeReady;
      gmgnTrenchProbeCache = { at: now, roots, ready };
      return ready;
    }
    // Debot: 文档序前 80 条全是顶栏 ticker/小图标（js-mcp: first80.row=0），
    // 必须在三列 MuiPaper 里数行卡，否则 cache-first 被 LIST_RETURN_TRANSITION 挡 2.5s。
    const columns = new Set();
    const cards = new Set();
    try {
      const roots = isDebotHost() ? getDebotFixedSurfaceRoots() : [];
      const scanRoots = roots.length ? roots : [document];
      const hrefSelector = 'a[href*="/token/"][href*="0x"]';
      for (let ri = 0; ri < scanRoots.length; ri += 1) {
        const root = scanRoots[ri];
        if (!root?.querySelectorAll) continue;
        const links = root.querySelectorAll(hrefSelector);
        for (let i = 0; i < links.length; i += 1) {
          const link = links[i];
          if (!(link instanceof HTMLElement) || isDebotTickerChip(link)) continue;
          if (!isNearViewport(link, false)) continue;
          const href = link.getAttribute("href") || "";
          if (href && !isBscTokenRouteHref(href) && !isDebotRobinhoodTokenHref(href)) continue;
          const row =
            link.matches?.('a[href*="/token/"]') && isDebotTrenchRowCard(link)
              ? link
              : climbDebotListCard(link) || quickClimbCardFromTokenLink(link);
          if (!(row instanceof HTMLElement) || cards.has(row)) continue;
          const r = row.getBoundingClientRect();
          if (r.width < 180 || r.height < 56 || r.height > 420) continue;
          cards.add(row);
          columns.add(listColumnBucket(row));
          if (window.innerWidth < 900 && cards.size >= 2) return true;
          if (cards.size >= 3 && columns.size >= 2) return true;
        }
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /** Remove only token-header artifacts; never tear down list-card badges. */
  function clearTokenHeaderArtifacts() {
    const owners = new Set();
    gmgnHeaderBadgeCache = { token: "", el: null };
    try {
      document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-header="1"]`).forEach((icon) => {
        let owner = icon.parentElement;
        for (let depth = 0; owner instanceof HTMLElement && depth < 5; depth += 1) {
          if (owner.dataset.flapMount === "token-header" || owner.hasAttribute(CARD_DATA)) {
            owners.add(owner);
          }
          owner = owner.parentElement;
        }
        icon.remove();
      });
      document.querySelectorAll('[data-flap-mount="token-header"]').forEach((owner) => {
        if (owner instanceof HTMLElement) owners.add(owner);
      });
      owners.forEach((owner) => {
        delete owner.dataset.flapMount;
        delete owner.dataset[CARD_MARK];
        owner.removeAttribute(CARD_DATA);
      });
    } catch (_err) {
      // The old React subtree may already be detached.
    }
    debotHeaderBadgeOkUntil = 0;
    debotHeaderBadgeOkEl = null;
    debotHeaderFindCache = { at: 0, key: "", el: null };
  }

  function finishListReturnTransition(reason, force = false) {
    if (!listReturnTransitionUntil) return true;
    if (isTokenDetailRoute()) return false;
    if (!force && !hasMountedTrenchSurface()) return false;
    listReturnTransitionUntil = 0;
    gmgnOutgoingTrenchRoots = new WeakSet();
    if (listReturnTransitionTimer) {
      window.clearTimeout(listReturnTransitionTimer);
      listReturnTransitionTimer = null;
    }
    clearTokenHeaderArtifacts();
    armListReturnDomWatch();
    if (isGmgnHost()) {
      // Start recovery clocks from actual trench readiness. Starting them at URL
      // commit wasted every early tick when GMGN mounted columns late.
      armGmgnListReturnFastBurst();
      armGmgnListReturnFillTicks();
    } else if (isDebotHost()) {
      armDebotListReturnFastBurst();
      armDebotListReturnFillTicks();
    } else {
      armListReturnKeepAlive();
    }
    const readyKick = window.setTimeout(() => {
      spaNavScanTimers = spaNavScanTimers.filter((id) => id !== readyKick);
      if (!isExtensionContextValid() || isTokenDetailRoute()) return;
      fastPaintListReturnViewport();
      scheduleScan(0, { force: false, immediate: false, light: false });
    }, 0);
    spaNavScanTimers.push(readyKick);
    debugInfo("list-return:ready", { reason, force });
    return true;
  }

  function tryFinishListReturnTransition(reason) {
    if (!isListReturnTransitionActive()) return true;
    return finishListReturnTransition(reason, false);
  }

  function armListReturnTransition(reason) {
    finishTokenEnterTransition();
    if (!listReturnTransitionUntil && isGmgnHost()) {
      const outgoing = new WeakSet();
      try {
        document.querySelectorAll(GMGN_FIXED_TRENCH_ROOT_SELECTOR).forEach((root) => {
          if (!(root instanceof HTMLElement)) return;
          const r = root.getBoundingClientRect();
          // Token-page trench columns are compact. The current home layout replaces
          // them with viewport-width PumpSub roots after the URL has already changed.
          if (
            r.width >= 240 &&
            r.width <= window.innerWidth * 0.55 &&
            r.height >= 200 &&
            r.right > 0 &&
            r.left < window.innerWidth
          ) {
            outgoing.add(root);
          }
        });
      } catch (_err) {
        // If the outgoing subtree already detached, the next fixed root is safe.
      }
      gmgnOutgoingTrenchRoots = outgoing;
    }
    listReturnTransitionUntil = Date.now() + LIST_RETURN_TRANSITION_MS;
    gmgnTrenchProbeCache = { at: 0, roots: [], ready: false };
    gmgnTrenchRootsCache = { at: 0, roots: [] };
    gmgnPanelProbeCache = new WeakMap();
    stopListReturnDomWatch();
    scanTimerIds.forEach((id) => window.clearTimeout(id));
    scanTimerIds = [];
    scanScheduled = false;
    pendingLightScan = false;
    if (forceFullScanCoalesceTimer) {
      window.clearTimeout(forceFullScanCoalesceTimer);
      forceFullScanCoalesceTimer = null;
    }
    if (mutationDebounceTimer) {
      window.clearTimeout(mutationDebounceTimer);
      mutationDebounceTimer = null;
    }
    if (listReturnTransitionTimer) window.clearTimeout(listReturnTransitionTimer);
    listReturnTransitionTimer = window.setTimeout(() => {
      listReturnTransitionTimer = null;
      if (!isExtensionContextValid() || !isTabVisible()) return;
      if (isTokenDetailRoute()) {
        listReturnTransitionUntil = 0;
        return;
      }
      finishListReturnTransition(`${reason}:timeout`, true);
    }, LIST_RETURN_TRANSITION_MS);
  }

  function scheduleScan(delay = 250, options = {}) {
    const force = options.force === true;
    const immediate = options.immediate === true;
    const light = options.light === true;
    const bypassForceGap = options.bypassForceGap === true;
    // Avoid burning CPU/network while the tab is fully hidden (timers are frozen anyway).
    if (!isTabVisible() && !force) return;
    // chain=robinhood / 非 BSC：不扫，并清残留徽章
    if (!isScanPageAllowed()) {
      purgeMarksIfChainDisallowed();
      return;
    }
    if (shouldDeferGmgnTrenchResizeWork()) return;
    // 离场战壕冻结只挡首页扫描。K 线侧栏 PumpSub 一旦挂上就必须能扫。
    if (isTokenEnterTransitionActive()) {
      if (!isTokenDetailRoute()) return;
      if (
        isGmgnTokenPage() &&
        !document.querySelector(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
      ) {
        return;
      }
    }
    if (!tryFinishListReturnTransition("schedule-scan")) return;

    // 0.4.29: coalesce stacked force full-scans (SPA progressive + guardian + click-arm).
    if (force && !light && !bypassForceGap) {
      const gapLeft = FORCE_FULL_SCAN_MIN_GAP_MS - (Date.now() - lastForceFullScanAt);
      if (gapLeft > 0) {
        if (!forceFullScanCoalesceTimer) {
          forceFullScanCoalesceTimer = window.setTimeout(() => {
            forceFullScanCoalesceTimer = null;
            scheduleScan(0, {
              force: true,
              immediate: false,
              light: false,
              bypassForceGap: true
            });
          }, gapLeft);
        }
        return;
      }
    }

    // Non-force coalesces; force always schedules (but clear stuck flag first).
    if (scanScheduled && !force) return;
    if (force) {
      // Drop stale "scanScheduled" lock from timers that never ran while frozen.
      scanScheduled = false;
    }
    // Light scan: dialogs + side boards only (token page chart settled).
    if (light) pendingLightScan = true;
    else if (force && options.light === false) pendingLightScan = false;
    scanScheduled = true;

    const timerId = window.setTimeout(() => {
      scanTimerIds = scanTimerIds.filter((id) => id !== timerId);
      scanScheduled = false;
      if (!isTabVisible() && !force) return;
      if (!isExtensionContextValid()) return;
      if (shouldDeferGmgnTrenchResizeWork()) return;
      if (isGmgnScrollCooling() && !isOverlayFast()) return;
      if (isDebotScrollCooling() && !isOverlayFast()) return;
      const now = performance.now();
      // Light scans use shorter min interval (overlay UX).
      // GMGN list: 热路径用更短 gap，稳态 560ms 保流畅。
      const minGap = pendingLightScan
        ? 450
        : (isGmgnHost() || (isDebotHost() && isTrenchListPage())) &&
            !isTokenDetailRoute()
          ? gmgnListScanMinGapMs()
          : SCAN_INTERVAL_MS;
      if (!force && now - lastScanAt < minGap) {
        scheduleScan(minGap - (now - lastScanAt), { light: pendingLightScan });
        return;
      }
      lastScanAt = now;
      if (force && !pendingLightScan) lastForceFullScanAt = Date.now();
      // 0.4.29: force no longer implies immediate — chart needs idle slots.
      // Only explicit immediate (first SPA pass / user-visible overlay) skips idle.
      runWhenIdle(scanVisibleCards, { immediate: immediate === true });
    }, delay);
    scanTimerIds.push(timerId);
    // Bound list
    if (scanTimerIds.length > 24) {
      const old = scanTimerIds.shift();
      if (old) window.clearTimeout(old);
    }
  }

  /** Header-only retry. A missing optional badge must never trigger a K-line page scan. */
  function maybeScheduleDebotHeaderFullScan(reason) {
    if (Date.now() - lastDebotHeaderFullScanAt < DEBOT_HEADER_FULL_SCAN_GAP_MS) return;
    const token = extractTokenFromUrl();
    if (!token || !resolveEntry(token)) return;
    lastDebotHeaderFullScanAt = Date.now();
    scheduleDebotHeaderRepair(`header-retry:${reason}`, 120);
  }

  function runWhenIdle(fn, options = {}) {
    // After long background, requestIdleCallback can stay delayed; resume path wants setTimeout.
    if (options.immediate || !("requestIdleCallback" in window)) {
      window.setTimeout(fn, 0);
      return;
    }
    window.requestIdleCallback(fn, { timeout: 800 });
  }

  function resolveEntry(token) {
    if (!isBadgeAccessAllowed()) return null;
    if (modeCache.has(token)) {
      const hit = modeCache.get(token);
      maybeSoftRevalidate(token, hit);
      return hit;
    }
    if (isPersistentCacheHit(token)) {
      const entry = persistentCache.get(token);
      modeCache.set(token, entry);
      ingestFeeAndNotifyListHide(token, entry);
      maybeSoftRevalidate(token, entry);
      return entry;
    }
    return null;
  }

  function isSpaQuiet() {
    return Date.now() < spaQuietUntil;
  }

  function cardsPerScanBudget() {
    // Overlay-fast: spend budget on dialog rows only (0.4.38).
    if (isOverlayFast()) return OVERLAY_MAX_CARDS;
    // token→list soft window: smaller slices so list repaint does not freeze UI (0.4.30).
    if (isSpaListReturnSoft()) {
      return isGmgnHost() ? SPA_LIST_RETURN_CARDS_GMGN : SPA_LIST_RETURN_CARDS;
    }
    // GMGN scroll settle: tiny budget if a force/overlay scan still runs.
    if (isGmgnHost() && isGmgnScrollCooling()) return GMGN_SCROLL_CARDS_BUDGET;
    if (isDebotHost() && isDebotScrollCooling()) return DEBOT_SCROLL_CARDS_BUDGET;
    // 0.4.45 GMGN: only first-screen ~10–12 cards (was 28 → thrash + late paint).
    if (isGmgnHost()) return GMGN_STEADY_CARDS_BUDGET;
    if (isDebotHost()) return DEBOT_STEADY_CARDS_BUDGET;
    // Full budget otherwise — stable cards free; 3-col lists still finish via progressive.
    return MAX_CARDS_PER_SCAN;
  }

  /** Cap list-return candidate seeds (GMGN viewport-only; Debot denser). */
  function listReturnCandidateCap() {
    return isGmgnHost() ? SPA_LIST_RETURN_CANDIDATES_GMGN : SPA_LIST_RETURN_CANDIDATES;
  }

  /** Enough first-screen badges to stop progressive (GMGN lower threshold). */
  function listReturnEnoughBadges() {
    return isGmgnHost()
      ? SPA_LIST_RETURN_ENOUGH_BADGES_GMGN
      : SPA_LIST_RETURN_ENOUGH_BADGES;
  }

  /** GMGN only — true while columns are being scrolled (mutation scans should wait). */
  function isGmgnScrollCooling() {
    return isGmgnHost() && gmgnScrollQuietUntil > 0 && Date.now() < gmgnScrollQuietUntil;
  }

  function isGmgnTrenchResizeCooling() {
    return (
      isGmgnHost() &&
      isGmgnTokenPage() &&
      (gmgnTrenchResizeActive ||
        (gmgnTrenchResizeQuietUntil > 0 && Date.now() < gmgnTrenchResizeQuietUntil))
    );
  }

  function shouldDeferGmgnTrenchResizeWork() {
    if (!isGmgnTrenchResizeCooling()) return false;
    gmgnTrenchResizeDirty = true;
    return true;
  }

  function isGmgnForbiddenScrollTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const now = performance.now();
    const cached = gmgnForbiddenScrollTargetCache.get(target);
    const cacheTtl = cached?.forbidden === true ? 1500 : 200;
    if (cached && now - cached.at < cacheTtl) return cached.forbidden;
    const forbidden =
      isGmgnSideDockPanel(target) ||
      isGmgnWalletTrackPanel(target) ||
      isGmgnFavoritesPanel(target);
    gmgnForbiddenScrollTargetCache.set(target, { forbidden, at: now });
    return forbidden;
  }

  function wipeGmgnForbiddenPanelSubtree(node) {
    if (!(node instanceof HTMLElement)) return 0;
    let root = null;
    let p = node;
    for (let depth = 0; depth < 10 && p && p !== document.body; depth += 1) {
      if (isGmgnSideDockPanel(p) || isGmgnWalletTrackPanel(p) || isGmgnFavoritesPanel(p)) {
        root = p;
      } else if (root) {
        break;
      }
      p = p.parentElement;
    }
    if (!(root instanceof HTMLElement)) return 0;
    let removed = 0;
    root.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
      try {
        icon.remove();
        removed += 1;
      } catch (_err) {
        // ignore
      }
    });
    root.querySelectorAll(`[${CARD_DATA}]`).forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      delete card.dataset[CARD_MARK];
      card.removeAttribute(CARD_DATA);
      cardTokenCache.delete(card);
      hrefTokenCache.delete(card);
    });
    return removed;
  }

  function cancelGmgnTrenchResizeHotWork() {
    scanTimerIds.forEach((id) => window.clearTimeout(id));
    scanTimerIds = [];
    scanScheduled = false;
    pendingLightScan = false;
    if (mutationDebounceTimer) {
      window.clearTimeout(mutationDebounceTimer);
      mutationDebounceTimer = null;
    }
    if (gmgnEmbeddedDirtyTimer) {
      window.clearTimeout(gmgnEmbeddedDirtyTimer);
      gmgnEmbeddedDirtyTimer = null;
    }
    if (gmgnHeaderRepairTimer) {
      window.clearTimeout(gmgnHeaderRepairTimer);
      gmgnHeaderRepairTimer = null;
    }
    if (forceFullScanCoalesceTimer) {
      window.clearTimeout(forceFullScanCoalesceTimer);
      forceFullScanCoalesceTimer = null;
    }
  }

  function findGmgnTrenchResizeHandle(target) {
    if (!isGmgnHost() || !isGmgnTokenPage()) return null;
    let el = target instanceof Element ? target : null;
    for (let depth = 0; el && depth < 4; depth += 1) {
      if (el instanceof HTMLElement) {
        try {
          const style = window.getComputedStyle(el);
          if (style.cursor === "col-resize") {
            const r = el.getBoundingClientRect();
            if (
              r.width > 0 &&
              r.width <= 24 &&
              r.height >= Math.max(280, window.innerHeight * 0.4) &&
              r.left > 80 &&
              r.left < window.innerWidth - 80
            ) {
              return el;
            }
          }
        } catch (_err) {
          return null;
        }
      }
      el = el.parentElement;
    }
    return null;
  }

  function beginGmgnTrenchResize(event) {
    if (event?.button != null && event.button !== 0) return;
    if (!findGmgnTrenchResizeHandle(event?.target)) return;
    if (gmgnTrenchResizeSettleTimer) {
      window.clearTimeout(gmgnTrenchResizeSettleTimer);
      gmgnTrenchResizeSettleTimer = null;
    }
    gmgnTrenchResizeActive = true;
    gmgnTrenchResizeQuietUntil = 0;
    gmgnTrenchResizeDirty = true;
    cancelGmgnTrenchResizeHotWork();
  }

  function finishGmgnTrenchResize() {
    if (!gmgnTrenchResizeActive) return;
    gmgnTrenchResizeActive = false;
    gmgnTrenchResizeQuietUntil = Date.now() + GMGN_TRENCH_RESIZE_SETTLE_MS;
    if (gmgnTrenchResizeSettleTimer) {
      window.clearTimeout(gmgnTrenchResizeSettleTimer);
    }
    const flush = () => {
      const waitMs = gmgnTrenchResizeQuietUntil - Date.now();
      if (gmgnTrenchResizeActive) {
        gmgnTrenchResizeSettleTimer = null;
        return;
      }
      if (waitMs > 0) {
        gmgnTrenchResizeSettleTimer = window.setTimeout(flush, Math.max(40, waitMs));
        return;
      }
      gmgnTrenchResizeSettleTimer = null;
      gmgnTrenchResizeQuietUntil = 0;
      if (!gmgnTrenchResizeDirty) return;
      gmgnTrenchResizeDirty = false;
      gmgnEmbeddedDirtyCards.clear();
      scanRootsCache = { at: 0, roots: [] };
      if (!isExtensionContextValid() || !isTabVisible() || !isGmgnTokenPage()) return;
      try {
        tryPaintGmgnTokenHeader("trench-resize-settle");
      } catch (_err) {
        // The single settle scan below can recover a late header.
      }
      lastScanAt = 0;
      pendingLightScan = false;
      scheduleScan(0, { force: false, immediate: false, light: false });
    };
    gmgnTrenchResizeSettleTimer = window.setTimeout(
      flush,
      GMGN_TRENCH_RESIZE_SETTLE_MS
    );
  }

  // ---- 滚动中只用缓存补画（0.9.8，js-mcp 2026-11-24） ----
  // 滚动冷却期（屏蔽开着时 600ms）原本完全不画，新滑进视口的卡要等停滚，实测约 10% 卡晚 0.5s+，
  // 机器慢、连续滑动时更久。GMGN 卡片现在自带 data-trenches-token-address / -page：
  // 读属性就知道 CA，不扒 fiber、不发请求，只画 modeCache 里已有结果的卡；每 140ms 最多一轮、≤8 张、≤4ms。
  const GMGN_SCROLL_FAST_PAINT_GAP_MS = 140;
  const GMGN_SCROLL_FAST_PAINT_CARDS = 8;
  const GMGN_SCROLL_FAST_PAINT_BUDGET_MS = 4;
  let gmgnScrollFastPaintAt = 0;
  let gmgnScrollFastPaintRaf = 0;

  function scheduleGmgnScrollFastPaint(scrollTarget) {
    if (gmgnScrollFastPaintRaf) return;
    const now = performance.now();
    if (now - gmgnScrollFastPaintAt < GMGN_SCROLL_FAST_PAINT_GAP_MS) return;
    gmgnScrollFastPaintRaf = window.requestAnimationFrame(() => {
      gmgnScrollFastPaintRaf = 0;
      gmgnScrollFastPaintAt = performance.now();
      try {
        gmgnScrollFastPaint(scrollTarget);
      } catch (_fp) {
        // ignore
      }
    });
  }

  function gmgnScrollFastPaint(scrollTarget) {
    if (!isGmgnHost() || isTokenDetailRoute()) return 0;
    if (!isExtensionContextValid() || !isTabVisible() || !isBadgeAccessAllowed()) return 0;
    const root =
      scrollTarget instanceof HTMLElement && document.contains(scrollTarget) ? scrollTarget : document;
    let rootRect = null;
    try {
      rootRect = root === document ? null : root.getBoundingClientRect();
    } catch (_rr) {
      rootRect = null;
    }
    const top = rootRect ? rootRect.top : 0;
    const bottom = rootRect ? rootRect.bottom : window.innerHeight;
    const t0 = performance.now();
    let painted = 0;
    const cards = root.querySelectorAll("[data-trenches-token-address]");
    for (let i = 0; i < cards.length; i += 1) {
      if (painted >= GMGN_SCROLL_FAST_PAINT_CARDS) break;
      if (performance.now() - t0 > GMGN_SCROLL_FAST_PAINT_BUDGET_MS) break;
      const card = cards[i];
      if (!(card instanceof HTMLElement)) continue;
      const tok = String(card.getAttribute("data-trenches-token-address") || "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(tok)) continue;
      // 先查缓存（两次 Map 查找），没结果的卡不做 DOM 抓取 / 量尺寸
      if (!modeCache.has(tok) && !isPersistentCacheHit(tok)) continue;
      const icon = card.querySelector(`[${ICON_DATA}="1"]`);
      const iconMatches =
        icon instanceof HTMLElement && String(icon.dataset.feeToken || "").toLowerCase() === tok;
      if (iconMatches && icon.dataset.feeLoading !== "1") continue;
      const cached = modeCache.get(tok) || persistentCache.get(tok);
      // 已挂 ⏳ 且缓存仍是待定：重画还是 ⏳，跳过且不占 8 张名额
      if (iconMatches && isCacheEntryStillLoading(cached)) continue;
      let r = null;
      try {
        r = card.getBoundingClientRect();
      } catch (_cr) {
        continue;
      }
      if (r.bottom < top || r.top > bottom || r.height < 8) continue;
      if (!isFeeTargetToken(tok, card)) continue;
      const entry = resolveEntry(tok);
      if (!entry) continue;
      if (paintListCardFromCacheFast(card, tok, entry)) painted += 1;
    }
    return painted;
  }

  /**
   * GMGN only: mark scroll activity. Does NOT scan on every scroll (0.4.5 lesson).
   * After settle, schedule one non-force scan to fill new virtual-list rows.
   */
  function noteGmgnScrollActivity(scrollTarget = null) {
    if (!isGmgnHost()) return;
    if (!isTabVisible() || !isExtensionContextValid()) return;
    // During K→战壕 soft window, do not enter long cooling (would delay first badges).
    if (isSpaListReturnSoft()) {
      gmgnScrollQuietUntil = 0;
      return;
    }
    // K 线图表/成交区 capture scroll 会把整页打进冷却，侧栏新卡被冻 0.6s+。
    // 只对战壕 PumpSub 列滚动冷却；图表滚动不挡新卡收集。
    if (isGmgnTokenPage()) {
      const el = scrollTarget instanceof HTMLElement ? scrollTarget : null;
      const inTrench = Boolean(el && el.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR));
      if (!inTrench) return;
    }
    // 资金接收方屏蔽开着时主线程还要扛 WSS 过滤；滚动冷却略加长，少和虚拟列表抢帧
    const taxRecvOn = taxRecvHidePrefs && taxRecvHidePrefs.enabled === true;
    const coolMs = taxRecvOn ? GMGN_SCROLL_COOLDOWN_MS + 160 : GMGN_SCROLL_COOLDOWN_MS;
    const settleMs = Math.max(
      coolMs,
      taxRecvOn ? GMGN_SCROLL_RESUME_SCAN_MS + 120 : GMGN_SCROLL_RESUME_SCAN_MS
    );
    const startingWindow = !gmgnScrollResumeTimer;
    if (startingWindow) {
      gmgnScrollResumeNeedsScan = false;
      gmgnScrollResumeTarget = null;
      gmgnForbiddenScrollTarget = null;
      gmgnEmbeddedDirtyCards.clear();
      if (gmgnEmbeddedDirtyTimer) {
        window.clearTimeout(gmgnEmbeddedDirtyTimer);
        gmgnEmbeddedDirtyTimer = null;
      }
      if (mutationDebounceTimer) {
        window.clearTimeout(mutationDebounceTimer);
        mutationDebounceTimer = null;
      }
    }
    if (!isGmgnForbiddenScrollTarget(scrollTarget)) {
      gmgnScrollResumeNeedsScan = true;
      if (scrollTarget instanceof HTMLElement) gmgnScrollResumeTarget = scrollTarget;
    } else if (scrollTarget instanceof HTMLElement) {
      gmgnForbiddenScrollTarget = scrollTarget;
    }
    gmgnScrollQuietUntil = Date.now() + settleMs;
    if (!isGmgnForbiddenScrollTarget(scrollTarget)) scheduleGmgnScrollFastPaint(scrollTarget);
    // Follow one moving deadline instead of allocating and cancelling a timer
    // for every wheel/scroll event.
    if (gmgnScrollResumeTimer) return;
    const finishScroll = () => {
      const waitMs = gmgnScrollQuietUntil - Date.now();
      if (waitMs > 0) {
        gmgnScrollResumeTimer = window.setTimeout(finishScroll, Math.max(40, waitMs));
        return;
      }
      gmgnScrollResumeTimer = null;
      const needsScan = gmgnScrollResumeNeedsScan;
      const scrollTarget = gmgnScrollResumeTarget;
      const forbiddenTarget = gmgnForbiddenScrollTarget;
      gmgnScrollResumeNeedsScan = false;
      gmgnScrollResumeTarget = null;
      gmgnForbiddenScrollTarget = null;
      if (!needsScan) {
        wipeGmgnForbiddenPanelSubtree(forbiddenTarget);
        return;
      }
      if (!isGmgnHost()) return;
      if (!isTabVisible() || !isExtensionContextValid()) return;
      if (isSpaQuiet() || isNonTargetTokenPage()) return;
      // Overlay UX must stay snappy.
      if (isOverlayFast() || quickHasOpenOverlay()) {
        scheduleScan(0, { force: true, light: true, immediate: false, bypassForceGap: true });
        return;
      }
      // 0.7.5：顶栏缺失时仍扫侧栏 — 旧逻辑只 tryPaint header 后 return，
      // 导致 K 线左列（已开盘）停滚后仍长时间无徽章。
      if (isGmgnTokenPage() && !hasGmgnTokenHeaderBadge()) {
        try {
          tryPaintGmgnTokenHeader("scroll-settle");
        } catch (_h) {
          // ignore
        }
      }
      pendingLightScan = false;
      const fixedScrollRoot = scrollTarget instanceof HTMLElement
        ? scrollTarget.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
          ? scrollTarget
          : scrollTarget.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
        : null;
      if (fixedScrollRoot instanceof HTMLElement) {
        // Exact PumpSubX: repair only the column that moved. A three-column scan
        // here creates a visible main-thread spike immediately after every scroll.
        try {
          paintUnpaintedTargetViewportQuick("scroll-settle-fixed", fixedScrollRoot, true);
          scrubBadgesToHostHref(fixedScrollRoot, true);
          paintTrenchCardExtras(fixedScrollRoot);
        } catch (_vp) {
          // The follow-up remains the fallback.
        }
        window.setTimeout(() => {
          if (!fixedScrollRoot.isConnected) return;
          try {
            paintUnpaintedTargetViewportQuick("scroll-settle-fixed-followup", fixedScrollRoot, true);
            scrubBadgesToHostHref(fixedScrollRoot, true);
            paintTrenchCardExtras(fixedScrollRoot);
          } catch (_vp) {
            // ignore
          }
        }, 48);
        return;
      }
      if (isGmgnTokenPage()) {
        try {
          paintUnpaintedTargetViewportQuick("scroll-settle", scrollTarget, true);
        } catch (_vp) {
          // The regular scan below remains the fallback.
        }
      }
      scheduleScan(isGmgnTokenPage() ? 96 : 0, {
        force: false,
        immediate: false,
        light: false
      });
    };
    gmgnScrollResumeTimer = window.setTimeout(finishScroll, settleMs);
  }

  function isDebotScrollCooling() {
    return isDebotHost() && debotScrollQuietUntil > 0 && Date.now() < debotScrollQuietUntil;
  }

  /**
   * Debot/Gungnir column that actually moved. Prefer the MuiCard board that owns
   * trench rows so settle can paint one virtual list, not the whole page.
   */
  function resolveDebotScrollRoot(scrollTarget) {
    if (!(scrollTarget instanceof HTMLElement)) return null;
    if (scrollTarget === document.documentElement || scrollTarget === document.body) {
      return null;
    }
    if (scrollTarget.nodeType === 9) return null;
    const col = scrollTarget.closest?.(".MuiCard-root, .MuiPaper-root");
    if (col instanceof HTMLElement && col.querySelector?.('a[href*="/token/"]')) return col;
    if (
      scrollTarget.matches?.(".MuiCard-root, .MuiPaper-root") &&
      scrollTarget.querySelector?.('a[href*="/token/"]')
    ) {
      return scrollTarget;
    }
    if (scrollTarget.querySelector?.('a[href*="/token/"]')) return scrollTarget;
    const row = scrollTarget.closest?.('a[href*="/token/"]');
    if (row instanceof HTMLElement) {
      const parentCol = row.closest?.(".MuiCard-root, .MuiPaper-root");
      if (parentCol instanceof HTMLElement) return parentCol;
      return row.parentElement instanceof HTMLElement ? row.parentElement : row;
    }
    return null;
  }

  /**
   * Debot cache-first viewport fill for TARGET rows (7777/8888/ffff).
   * Used on scroll settle so newly recycled virtual rows do not wait SCAN_INTERVAL_MS.
   */
  function paintDebotUnpaintedViewportQuick(reason, rootHint = null, bypassGap = false) {
    if (!isDebotHost()) return 0;
    if (!isExtensionContextValid() || !isTabVisible()) return 0;
    if (isDebotScrollCooling() && !bypassGap) return 0;
    const now = Date.now();
    if (!bypassGap && now - lastViewportQuickAt < 280) return 0;
    lastViewportQuickAt = now;
    const tokenPage = isDebotTokenPage();
    const t0 = performance.now();
    let painted = 0;
    let queued = 0;
    const cap = tokenPage ? 14 : 12;
    const msCap = tokenPage ? 18 : 14;
    const hrefSelector = 'a[href*="/token/"][href*="0x"]';
    const seenCards = new Set();
    try {
      const roots =
        rootHint instanceof HTMLElement && rootHint.isConnected
          ? [rootHint]
          : getScanRoots();
      const items = [];
      const seen = new Set();
      const itemCap = 80;
      for (const root of roots) {
        if (!(root instanceof HTMLElement) || !root.isConnected) continue;
        if (root.matches?.(hrefSelector) && !seen.has(root)) {
          seen.add(root);
          items.push(root);
        }
        const nested = root.querySelectorAll?.(hrefSelector);
        if (nested) {
          for (let i = 0; i < nested.length && items.length < itemCap; i += 1) {
            const item = nested[i];
            if (seen.has(item)) continue;
            seen.add(item);
            items.push(item);
          }
        }
        if (items.length >= itemCap) break;
      }
      for (let i = 0; i < items.length; i += 1) {
        if (painted + queued >= cap) break;
        if (performance.now() - t0 > msCap) break;
        const el = items[i];
        if (!(el instanceof HTMLElement)) continue;
        const card =
          climbDebotListCard(el) || (isDebotTrenchRowCard(el) ? el : null);
        if (!(card instanceof HTMLElement) || seenCards.has(card)) continue;
        seenCards.add(card);
        if (tokenPage && isDebotTokenHeaderCard(card)) continue;
        if (!isNearViewport(card, false)) continue;
        if (isBadgeMountForbidden(card)) {
          wipeForbiddenMountBadges(card, true);
          continue;
        }
        const raw =
          card.getAttribute("href") ||
          el.getAttribute("href") ||
          "";
        const ca = extractAnyToken(raw);
        if (!ca || !isFeeTargetToken(ca, card)) continue;
        try {
          const good = findLocalBadgeForCard(card, ca);
          if (
            good instanceof HTMLElement &&
            document.contains(good) &&
            good.dataset.feeToken === ca &&
            good.dataset.feeLoading !== "1"
          ) {
            continue;
          }
        } catch (_q) {
          // ignore
        }
        try {
          const bad = findLocalBadgeForCard(card);
          if (
            bad instanceof HTMLElement &&
            bad.dataset.feeToken &&
            bad.dataset.feeToken !== ca
          ) {
            removeAllBadgesForCard(card, bad.dataset.feeToken);
          }
        } catch (_b) {
          // ignore
        }
        const entry = getEntryForCard(card, ca);
        if (entry && !isFeeLoadingEntry(entry) && !isHostFeeEntryPending(entry)) {
          try {
            card.dataset[CARD_MARK] = ca;
            card.setAttribute(CARD_DATA, ca);
          } catch (_m) {
            // ignore
          }
          if (
            paintListCardFromCacheFast(card, ca, entry) ||
            renderMode(card, ca, entry)
          ) {
            painted += 1;
          }
        } else if (paintLoadingBadgeAndQueue(card, ca, { deferFlush: true })) {
          painted += 1;
          queued += 1;
        } else {
          queueToken(ca);
          queued += 1;
        }
      }
    } catch (_err) {
      // ignore
    }
    if (queued > 0) maybeFlushRequestQueue(reason || "debot-viewport-quick");
    if (painted > 0 || queued > 0) {
      debugInfo("debot:viewport-quick", {
        reason: reason || "",
        tokenPage,
        painted,
        queued,
        ms: Math.round(performance.now() - t0)
      });
    }
    return painted;
  }

  function noteDebotScrollActivity(scrollTarget = null) {
    if (!isDebotHost()) return;
    if (!isTabVisible() || !isExtensionContextValid()) return;
    if (isDebotTokenPage()) {
      const el = scrollTarget instanceof HTMLElement ? scrollTarget : null;
      if (!el || !el.closest?.(".MuiCard-root, .MuiPaper-root, a[href*='/token/']")) {
        return;
      }
    }
    // K→战壕 soft window: do not enter long cooling (would delay first badges).
    if (isSpaListReturnSoft()) {
      debotScrollQuietUntil = 0;
      return;
    }
    const overlayKnownOpen =
      overlayDetectCache.open && Date.now() - overlayDetectCache.at < 500;
    if (isOverlayFast() || overlayKnownOpen) return;
    const settleMs = Math.max(DEBOT_SCROLL_COOLDOWN_MS, DEBOT_SCROLL_RESUME_SCAN_MS);
    const startingWindow = !debotScrollResumeTimer;
    if (startingWindow) {
      debotScrollResumeTarget = null;
      if (mutationDebounceTimer) {
        window.clearTimeout(mutationDebounceTimer);
        mutationDebounceTimer = null;
      }
    }
    if (scrollTarget instanceof HTMLElement) {
      const root = resolveDebotScrollRoot(scrollTarget);
      debotScrollResumeTarget = root instanceof HTMLElement ? root : scrollTarget;
    }
    debotScrollQuietUntil = Date.now() + settleMs;
    if (debotScrollResumeTimer) return;
    const finishScroll = () => {
      const waitMs = debotScrollQuietUntil - Date.now();
      if (waitMs > 0) {
        debotScrollResumeTimer = window.setTimeout(finishScroll, Math.max(40, waitMs));
        return;
      }
      debotScrollResumeTimer = null;
      const scrollRoot = debotScrollResumeTarget;
      debotScrollResumeTarget = null;
      if (!isDebotHost() || !isTabVisible() || !isExtensionContextValid()) return;
      if (isSpaQuiet() || isNonTargetTokenPage()) return;
      if (isDebotTokenPage() && !hasDebotTokenHeaderBadge()) {
        // 0.7.16: 修顶栏后继续下面的列表/侧栏扫（原先 return 会饿死侧栏，
        // 与 GMGN 0.7.5 scroll-settle 必扫战壕对齐）。
        tryPaintDebotTokenHeader("scroll-settle");
      }
      pendingLightScan = false;
      const columnRoot =
        scrollRoot instanceof HTMLElement && scrollRoot.isConnected
          ? resolveDebotScrollRoot(scrollRoot) || scrollRoot
          : null;
      try {
        paintDebotUnpaintedViewportQuick("scroll-settle", columnRoot, true);
        scrubBadgesToHostHref(columnRoot || document, true);
        paintTrenchCardExtras(columnRoot);
      } catch (_vp) {
        // The follow-up remains the fallback.
      }
      if (columnRoot instanceof HTMLElement) {
        window.setTimeout(() => {
          if (!columnRoot.isConnected) return;
          try {
            paintDebotUnpaintedViewportQuick("scroll-settle-followup", columnRoot, true);
            scrubBadgesToHostHref(columnRoot, true);
            paintTrenchCardExtras(columnRoot);
          } catch (_vp2) {
            // ignore
          }
        }, 48);
      }
      scheduleScan(columnRoot ? 96 : 0, {
        force: false,
        immediate: false,
        light: false
      });
    };
    debotScrollResumeTimer = window.setTimeout(finishScroll, settleMs);
  }

  /**
   * Cheap badge lookup for one card (card subtree + immediate siblings).
   * Avoids parent-children getBoundingClientRect thrash used by full countBadgesNearCard.
   */
  function findLocalBadgeForCard(card, tokenHint) {
    if (!(card instanceof HTMLElement)) return null;
    const token = tokenHint || card.dataset[CARD_MARK] || "";
    const direct = card.querySelector(`[${ICON_DATA}="1"]`);
    if (
      direct instanceof HTMLElement &&
      (!token || !direct.dataset.feeToken || direct.dataset.feeToken === token)
    ) {
      return direct;
    }
    for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
      if (!(sib instanceof HTMLElement)) continue;
      if (sib.dataset?.[ICON_MARK] !== "1" && !sib.matches?.(`[${ICON_DATA}="1"]`)) continue;
      if (token && sib.dataset.feeToken && sib.dataset.feeToken !== token) continue;
      return sib;
    }
    return null;
  }

  function countLocalBadgesForCard(card, tokenHint) {
    if (!(card instanceof HTMLElement)) return 0;
    const token = tokenHint || card.dataset[CARD_MARK] || "";
    let n = 0;
    try {
      card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((el) => {
        if (token && el.dataset.feeToken && el.dataset.feeToken !== token) return;
        n += 1;
      });
    } catch (_err) {
      // ignore
    }
    for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
      if (!(sib instanceof HTMLElement)) continue;
      if (sib.dataset?.[ICON_MARK] !== "1" && !sib.matches?.(`[${ICON_DATA}="1"]`)) continue;
      if (token && sib.dataset.feeToken && sib.dataset.feeToken !== token) continue;
      n += 1;
    }
    return n;
  }

  /**
   * GMGN mutation relevance — skip pure ticker/attr thrash.
   * Returns true when added/removed nodes likely need a badge scan.
   */
  function isExtensionOnlyMutation(record) {
    const target = record?.target;
    if (target instanceof Element && target.closest?.(`[${ICON_DATA}="1"]`)) return true;
    const changed = [...(record?.addedNodes || []), ...(record?.removedNodes || [])];
    return (
      changed.length > 0 &&
      changed.every((node) => {
        if (node instanceof Element) {
          return node.matches?.(`[${ICON_DATA}="1"]`) || !!node.closest?.(`[${ICON_DATA}="1"]`);
        }
        return node.parentElement?.closest?.(`[${ICON_DATA}="1"]`) != null;
      })
    );
  }

  /**
   * GMGN 站内代币链接（相对路径 /bsc/token/… 或 gmgn.ai 绝对地址）。
   * js-mcp 2026-12-19：搜索行里项目方填的官网可能是 `https://dex.coinmarketcap.com/token/bsc/0x…7777`，
   * 以前按 `/token/bsc/`（Debot 路由）也认，官网小图标被当成一张卡、行里多画一枚徽章。
   */
  function isGmgnSiteTokenLink(el) {
    const href = (el instanceof Element && el.getAttribute("href")) || "";
    if (!/\/bsc\/token\/0x/i.test(href)) return false;
    if (!/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(href)) return true;
    try {
      return new URL(href, location.href).hostname.endsWith("gmgn.ai");
    } catch (_u) {
      return false;
    }
  }

  /** GMGN search rows already expose an outer /bsc/token/<CA> link. */
  function findGmgnOverlayCard(node) {
    if (!(node instanceof HTMLElement)) return null;
    let link = node.closest?.("[href*='/bsc/token/0x']");
    // 外链（官网 / 浏览器）嵌在行里时继续往上找站内整行链接。
    while (link instanceof HTMLElement && !isGmgnSiteTokenLink(link)) {
      link = link.parentElement?.closest?.("[href*='/bsc/token/0x']") || null;
    }
    if (!(link instanceof HTMLElement)) return null;
    const href = link.getAttribute("href") || "";
    return isBscTaxTokenHref(href) ? link : null;
  }

  function scheduleGmgnEmbeddedDirtyPass() {
    if (shouldDeferGmgnTrenchResizeWork()) return;
    if (gmgnEmbeddedDirtyTimer) return;
    gmgnEmbeddedDirtyTimer = window.setTimeout(() => {
      gmgnEmbeddedDirtyTimer = null;
      if (
        !isExtensionContextValid() ||
        !isTabVisible() ||
        !isGmgnTokenPage() ||
        !extractTokenFromUrl()
      ) {
        gmgnEmbeddedDirtyCards.clear();
        return;
      }
      if (shouldDeferGmgnTrenchResizeWork()) return;
      // Boot/progressive scans own the unsettled phase. Once the header is stable,
      // this queue updates only changed trench rows and never wakes the chart scanner.
      if (isSpaQuiet() || quickHasOpenOverlay()) return;
      // 顶栏未稳时仍处理侧栏新卡，避免进 K 线后新创建空窗。
      if (!isTokenPageSettledWithBadge() && gmgnEmbeddedDirtyCards.size === 0) return;
      // 滚动冷却中：不丢队列，等停滚后再补（避免 180ms 空转）
      if (isGmgnScrollCooling()) {
        const wait = Math.max(
          100,
          Math.min(600, (gmgnScrollQuietUntil || 0) - Date.now() + 60)
        );
        gmgnEmbeddedDirtyTimer = window.setTimeout(() => {
          gmgnEmbeddedDirtyTimer = null;
          scheduleGmgnEmbeddedDirtyPass();
        }, wait);
        return;
      }

      const cards = Array.from(gmgnEmbeddedDirtyCards);
      gmgnEmbeddedDirtyCards.clear();
      cards.sort((a, b) => {
        const ab = a.querySelector?.(`[${ICON_DATA}="1"]`) ? 1 : 0;
        const bb = b.querySelector?.(`[${ICON_DATA}="1"]`) ? 1 : 0;
        return ab - bb;
      });
      let processed = 0;
      let painted = 0;
      let queued = 0;
      for (const card of cards) {
        if (processed >= GMGN_EMBEDDED_DIRTY_CARD_LIMIT) break;
        if (!(card instanceof HTMLElement) || !card.isConnected) continue;
        // 0.7.5：侧栏用更松视口；非侧栏仍紧门禁
        const near = isGmgnTokenTrenchSidebarEl(card)
          ? isNearGmgnTokenTrenchViewport(card)
          : isNearViewport(card, true);
        if (!near || !isVisible(card)) continue;
        processed += 1;
        let token =
          extractCardTokenFromAttrs(card) ||
          extractCardHrefToken(card) ||
          siteStrategy?.extractToken?.(card) ||
          null;
        if (token) token = String(token).toLowerCase();
        if (!token || !isFeeTargetToken(token, card)) {
          if (card.dataset[CARD_MARK] || card.querySelector?.(`[${ICON_DATA}="1"]`)) {
            clearCardIcon(card);
          }
          continue;
        }
        card.dataset[CARD_MARK] = token;
        const entry = getEntryForCard(card, token);
        if (entry) {
          if (paintListCardFromCacheFast(card, token, entry)) painted += 1;
        } else {
          if (paintLoadingBadgeAndQueue(card, token)) painted += 1;
          queued += 1;
        }
      }
      // 本批 dirty 漏掉的视口未画：再快补一轮
      debugInfo("gmgn:embedded-dirty", { cards: cards.length, processed, painted, queued });
    }, GMGN_EMBEDDED_DIRTY_DEBOUNCE_MS);
  }

  function cardFromTokenHrefTarget(el) {
    if (!(el instanceof HTMLElement)) return null;
    const href = el.getAttribute("href") || "";
    if (
      !/\/(?:bsc|robinhood)\/token\/0x/i.test(href) &&
      !/\/token\/(?:bsc|robinhood)\/0x/i.test(href)
    ) {
      return null;
    }
    if (isGmgnHost()) {
      const item = el.closest?.(GMGN_TOKEN_ITEM_SELECTOR);
      return item instanceof HTMLElement ? item : el;
    }
    return el;
  }

  /**
   * 虚拟列表换 href：立刻拆 feeToken≠当前 CA 的徽章，有缓存则按新 CA 快绘。
   * 滚动冷却也要跑（不能等 settle），禁止扒 fiber。
   */
  function reconcileCardBadgeAfterHrefSwap(card) {
    if (!(card instanceof HTMLElement) || !card.isConnected) return;
    const token = String(extractCardHrefToken(card) || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(token)) return;
    const icon =
      card.querySelector?.(`[${ICON_DATA}="1"]`) ||
      (card.previousElementSibling?.dataset?.[ICON_MARK] === "1"
        ? card.previousElementSibling
        : null) ||
      (card.nextElementSibling?.dataset?.[ICON_MARK] === "1"
        ? card.nextElementSibling
        : null);
    const fee = String((icon && icon.dataset && icon.dataset.feeToken) || "").toLowerCase();
    if (icon && fee && fee !== token) {
      removeAllBadgesForCard(card, fee);
    }
    try {
      if (card.dataset[CARD_MARK] !== token) card.dataset[CARD_MARK] = token;
      card.setAttribute(CARD_DATA, token);
    } catch (_mark) {
      // ignore
    }
    if (isPonsSkipAddr(token)) return;
    const entry = resolveEntry(token);
    if (!entry || isHostFeeEntryPending(entry) || isFeeLoadingEntry(entry)) return;
    if (
      entry.__pons_v2 !== true &&
      !entry.__geniusfun &&
      !isGeniusFunToken(token) &&
      !TARGET_TOKEN_RE.test(token)
    ) {
      return;
    }
    paintListCardFromCacheFast(card, token, entry);
  }

  function scrubHrefSwapBadgesFromMutations(records) {
    if (!records?.length) return 0;
    if (!isGmgnHost() && !isDebotHost()) return 0;
    const seen = new Set();
    let n = 0;
    for (let i = 0; i < records.length && n < 16; i += 1) {
      const rec = records[i];
      if (!rec || rec.type !== "attributes" || rec.attributeName !== "href") continue;
      const card = cardFromTokenHrefTarget(rec.target);
      if (!(card instanceof HTMLElement) || seen.has(card) || !card.isConnected) continue;
      seen.add(card);
      reconcileCardBadgeAfterHrefSwap(card);
      n += 1;
    }
    return n;
  }

  /**
   * Discover newly inserted visible GMGN cards directly from fixed trench roots.
   * This is intentionally bounded and only handles additions/href swaps; the
   * regular scanner remains responsible for initial hydration and reconciliation.
   */
  function collectGmgnNewCardMutations(records) {
    if (!isGmgnHost() || !records?.length || shouldDeferGmgnTrenchResizeWork()) return 0;
    if (isGmgnScrollCooling() && !isGmgnTokenPage()) return 0;
    const hrefSelector = GMGN_FEE_TOKEN_HREF_SELECTOR;
    const itemSelector = GMGN_TOKEN_ITEM_SELECTOR;
    const seen = new Set();
    let discovered = 0;
    // 先收集（只读 DOM），再统一量几何、最后统一画：读写交错时每张卡都会强制重排
    // （js-mcp 2026-12-22：一批新卡单次回调最长 48ms）。
    const collectCap = GMGN_NEW_CARD_LIMIT * 4;
    const picked = [];
    const tokenItemHasFeeHref = (el) => {
      if (!(el instanceof HTMLElement)) return false;
      try {
        if (el.matches?.(hrefSelector)) return true;
        return Boolean(el.querySelector?.(hrefSelector));
      } catch (_feeHref) {
        return false;
      }
    };
    const handleNode = (node) => {
      if (!(node instanceof HTMLElement) || picked.length >= collectCap) return;
      const candidates = [];
      if (node.matches(hrefSelector)) candidates.push(node);
      else if (node.matches(itemSelector) && tokenItemHasFeeHref(node)) {
        candidates.push(node);
      }
      if (node.childElementCount <= GMGN_NEW_CARD_LIMIT * 2) {
        node.querySelectorAll?.(hrefSelector).forEach((el) => {
          if (candidates.length < GMGN_NEW_CARD_LIMIT) candidates.push(el);
        });
      } else {
        const firstHref = node.querySelector?.(hrefSelector);
        if (firstHref) candidates.push(firstHref);
      }
      for (const candidate of candidates) {
        if (picked.length >= collectCap) break;
        let card = candidate.matches(itemSelector)
          ? candidate
          : candidate.closest?.(itemSelector);
        if (!(card instanceof HTMLElement)) card = quickClimbCardFromTokenLink(candidate);
        if (!(card instanceof HTMLElement) || seen.has(card) || !card.isConnected) continue;
        const trench = card.matches(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
          ? card
          : card.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR);
        if (!(trench instanceof HTMLElement)) continue;
        if (
          isGmgnSideDockPanel(card) ||
          isGmgnWalletTrackPanel(card) ||
          isGmgnFavoritesPanel(card)
        ) {
          wipeForbiddenMountBadges(card, true);
          continue;
        }
        const token =
          extractCardTokenFromAttrs(card) ||
          extractCardHrefToken(card) ||
          normalizeToken(candidate.getAttribute("href") || "");
        if (!isFeeTargetToken(token || "", card)) continue;
        seen.add(card);
        picked.push([card, token]);
      }
    };
    for (const record of records) {
      if (!record || (record.type !== "childList" && record.type !== "attributes")) continue;
      if (record.type === "attributes" && record.attributeName !== "href") continue;
      if (record.type === "childList") {
        for (const node of record.addedNodes || []) {
          handleNode(node);
          if (picked.length >= collectCap) break;
        }
      } else {
        handleNode(record.target);
      }
      if (picked.length >= collectCap) break;
    }
    discovered = picked.length;
    if (discovered > 0) queueGmgnNewCardPaint(picked);
    return discovered;
  }

  /**
   * 新卡补画放到「这一帧渲染完之后」：此时 layout 已干净，量几何不再强制同步重排
   * （MutationObserver 回调里 GMGN 刚改完 DOM，第一次 getBoundingClientRect 最长 20ms）。
   * 同一帧多次 MO 合并成一次。代价是新卡徽章晚约 1 帧。
   */
  const gmgnNewCardPending = new Map();
  let gmgnNewCardFlushArmed = false;
  function queueGmgnNewCardPaint(picked) {
    for (let i = 0; i < picked.length; i += 1) {
      gmgnNewCardPending.set(picked[i][0], picked[i][1]);
    }
    if (gmgnNewCardFlushArmed) return;
    gmgnNewCardFlushArmed = true;
    const flush = () => {
      gmgnNewCardFlushArmed = false;
      flushGmgnNewCardPaint();
    };
    if (!isTabVisible()) {
      window.setTimeout(flush, 0);
      return;
    }
    window.requestAnimationFrame(() => window.setTimeout(flush, 0));
  }

  function flushGmgnNewCardPaint() {
    const list = Array.from(gmgnNewCardPending);
    gmgnNewCardPending.clear();
    if (!list.length || !isGmgnHost() || shouldDeferGmgnTrenchResizeWork()) return;
    // 先只读：量完几何再写。
    const near = [];
    for (let i = 0; i < list.length && near.length < GMGN_NEW_CARD_LIMIT; i += 1) {
      const card = list[i][0];
      if (card.isConnected && isNearViewport(card, true)) near.push(list[i]);
    }
    let painted = 0;
    for (let i = 0; i < near.length; i += 1) {
      const [card, token] = near[i];
      if (!card.isConnected) continue;
      // 虚拟列表在这 1 帧里可能已复用成别的币：以当前 href 为准。
      const live = extractCardTokenFromAttrs(card) || extractCardHrefToken(card);
      if (live && live !== token) continue;
      painted += 1;
      const prevMark = (card.dataset[CARD_MARK] || "").toLowerCase();
      if (prevMark && prevMark !== token) {
        removeAllBadgesForCard(card, prevMark);
      }
      card.dataset[CARD_MARK] = token;
      trySeedHostFeeForCard(card, token);
      const entry =
        prevMark && prevMark !== token
          ? resolveEntry(token)
          : getEntryForCard(card, token);
      if (entry && !isHostFeeEntryPending(entry)) {
        paintListCardFromCacheFast(card, token, entry);
      } else {
        paintLoadingBadgeAndQueue(card, token, { deferFlush: true });
      }
    }
    if (painted > 0) {
      debugInfo("gmgn:new-card", { discovered: painted });
    } else if (isSpaQuiet()) {
      // 原来视口外的新卡会落到 MO 后半段：SPA 静默期只标脏，其余排一次扫描。
      spaDomDirty = true;
    } else {
      scheduleScan(120);
    }
  }

  function collectDebotNewCardMutations(records) {
    if (
      !isDebotHost() ||
      (!isTrenchListPage() && !isDebotTokenPage()) ||
      !records?.length ||
      isDebotScrollCooling() ||
      !isAllowedScanChain()
    ) {
      return 0;
    }
    const seen = new Set();
    let discovered = 0;
    const handleNode = (node) => {
      if (!(node instanceof HTMLElement) || discovered >= DEBOT_NEW_CARD_LIMIT) return;
      const candidates = [];
      if (node.matches?.(DEBOT_TRENCH_HREF_SEL)) candidates.push(node);
      if (node.querySelectorAll && node.childElementCount <= 24) {
        node.querySelectorAll(DEBOT_TRENCH_HREF_SEL).forEach((el) => {
          if (candidates.length < DEBOT_NEW_CARD_LIMIT) candidates.push(el);
        });
      } else if (node.querySelector) {
        const first = node.querySelector(DEBOT_TRENCH_HREF_SEL);
        if (first) candidates.push(first);
      }
      for (const candidate of candidates) {
        if (discovered >= DEBOT_NEW_CARD_LIMIT) break;
        const card = climbDebotListCard(candidate);
        if (!(card instanceof HTMLElement) || seen.has(card) || !card.isConnected) continue;
        if (!isNearViewport(card, true) || !isVisible(card)) continue;
        const token =
          extractCardHrefToken(card) ||
          normalizeToken(candidate.getAttribute("href") || "");
        if (!isFeeTargetToken(token || "", card)) continue;
        if (!cardHrefAllowedForScan(card) && !isDebotMixedTrenchHref(candidate.getAttribute("href") || "")) {
          continue;
        }
        seen.add(card);
        discovered += 1;
        trySeedHostFeeForCard(card, token);
        try {
          card.dataset[CARD_MARK] = token;
        } catch (_mark) {
          // ignore
        }
        const entry = getEntryForCard(card, token);
        if (entry && hostFeeCanSkipModes(entry)) {
          paintListCardFromCacheFast(card, token, entry);
          releaseQueuedTokenIfHostFeeReady(token);
        } else if (entry && !isHostFeeEntryPending(entry) && !isFeeLoadingEntry(entry)) {
          paintListCardFromCacheFast(card, token, entry);
        } else {
          paintLoadingBadgeAndQueue(card, token, { deferFlush: true });
        }
      }
    };
    for (const record of records) {
      if (!record || (record.type !== "childList" && record.type !== "attributes")) continue;
      if (record.type === "attributes" && record.attributeName !== "href") continue;
      if (record.type === "childList") {
        for (const node of record.addedNodes || []) {
          handleNode(node);
          if (discovered >= DEBOT_NEW_CARD_LIMIT) break;
        }
      } else {
        handleNode(record.target);
      }
      if (discovered >= DEBOT_NEW_CARD_LIMIT) break;
    }
    if (discovered > 0) {
      try {
        scheduleTaxRecvHideApply(40);
      } catch (_hideNc) {
        // ignore
      }
    }
    return discovered;
  }

  /** Collect GMGN TokenItem / token-href roots touched by host mutations. */
  function collectGmgnEmbeddedDirtyCards(records) {
    if (!isGmgnTokenPage() || !records?.length) return 0;
    if (!isAllowedScanChain()) return 0;
    if (shouldDeferGmgnTrenchResizeWork()) return 0;
    const selector =
      '[href*="/bsc/token/"][href*="0x"], [href*="/robinhood/token/"][href*="0x"]';
    const hrefSel = selector;
    let added = 0;
    let matched = false;
    const skipForbiddenPanelCard = (card) => {
      if (
        !(card instanceof HTMLElement) ||
        (!isGmgnSideDockPanel(card) &&
          !isGmgnWalletTrackPanel(card) &&
          !isGmgnFavoritesPanel(card))
      ) {
        return false;
      }
      wipeForbiddenMountBadges(card, true);
      return true;
    };
    const addCard = (node) => {
      if (!(node instanceof HTMLElement)) return;
      const ownHref = node.getAttribute?.("href") || "";
      if (ownHref && looksLikeNonBscHref(ownHref) && !isRobinhoodTokenRouteHref(ownHref)) {
        return;
      }
      let card = node.matches(selector) ? node : node.closest?.(selector);
      // 0.7.5：无 TokenItem 标记时，回退到侧栏 token href 宿主
      if (!(card instanceof HTMLElement)) {
        const hrefHost = node.matches?.(hrefSel)
          ? node
          : node.closest?.(hrefSel);
        if (
          hrefHost instanceof HTMLElement &&
          isGmgnTokenTrenchSidebarEl(hrefHost)
        ) {
          card = hrefHost;
        }
      }
      if (card instanceof HTMLElement && card.isConnected) {
        if (skipForbiddenPanelCard(card)) return;
        if (!isGmgnTokenTrenchSidebarEl(card) && !card.matches?.(selector)) {
          // 图表区 / 顶栏 href：不入 dirty
        } else {
          matched = true;
          if (!gmgnEmbeddedDirtyCards.has(card)) {
            gmgnEmbeddedDirtyCards.add(card);
            added += 1;
          }
        }
      }
      if (added >= GMGN_EMBEDDED_DIRTY_CARD_LIMIT) return;
      const nested = node.querySelectorAll?.(selector) || [];
      for (let i = 0; i < nested.length && added < GMGN_EMBEDDED_DIRTY_CARD_LIMIT; i += 1) {
        const item = nested[i];
        if (!(item instanceof HTMLElement) || !item.isConnected || gmgnEmbeddedDirtyCards.has(item)) {
          if (item instanceof HTMLElement && item.isConnected) matched = true;
          continue;
        }
        if (skipForbiddenPanelCard(item)) continue;
        matched = true;
        gmgnEmbeddedDirtyCards.add(item);
        added += 1;
      }
      // href 兜底：子树里新挂的侧栏 token 行
      if (added < GMGN_EMBEDDED_DIRTY_CARD_LIMIT) {
        const hrefNested = node.querySelectorAll?.(hrefSel) || [];
        for (
          let i = 0;
          i < hrefNested.length && added < GMGN_EMBEDDED_DIRTY_CARD_LIMIT;
          i += 1
        ) {
          const item = hrefNested[i];
          if (!(item instanceof HTMLElement) || !item.isConnected) continue;
          if (skipForbiddenPanelCard(item)) continue;
          if (!isGmgnTokenTrenchSidebarEl(item)) continue;
          if (gmgnEmbeddedDirtyCards.has(item)) continue;
          matched = true;
          gmgnEmbeddedDirtyCards.add(item);
          added += 1;
        }
      }
    };
    for (const record of records) {
      if (!record) continue;
      if (isGmgnTokenPage() && record.target instanceof HTMLElement) {
        const tgt = record.target;
        if (
          !tgt.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR) &&
          !tgt.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
        ) {
          if (record.type !== "attributes" || record.attributeName !== "href") continue;
        }
      }
      if (record.type === "attributes") {
        if (record.attributeName === "href" && record.target instanceof HTMLElement) {
          addCard(record.target);
        }
        if (added >= GMGN_EMBEDDED_DIRTY_CARD_LIMIT) break;
        continue;
      }
      if (record.type !== "childList" || isExtensionOnlyMutation(record)) continue;
      // 不要对 record.target（整列容器）querySelectorAll：价格跳动会把 K 线主线程打满。
      for (const node of record.addedNodes || []) {
        if (node instanceof HTMLElement) addCard(node);
        if (added >= GMGN_EMBEDDED_DIRTY_CARD_LIMIT) break;
      }
      if (added >= GMGN_EMBEDDED_DIRTY_CARD_LIMIT) break;
    }
    if (matched) scheduleGmgnEmbeddedDirtyPass();
    return added;
  }

  function gmgnMutationLooksRelevant(records) {
    if (!records || !records.length) return true;
    const interestingHref = (href) => {
      const h = String(href || "");
      if (h.length < 8) return false;
      if (h.includes("/bsc/token/") || h.includes("/robinhood/token/")) return true;
      return (
        h.includes("7777") ||
        h.includes("8888") ||
        h.includes("ffff") ||
        h.includes("FFFF")
      );
    };
    const probeEl = (el) => {
      if (!(el instanceof HTMLElement)) return false;
      const ownHref = el.getAttribute("href") || "";
      if (ownHref && looksLikeNonBscHref(ownHref) && !isRobinhoodTokenRouteHref(ownHref)) {
        return false;
      }
      // A direct extension badge insert/remove is our own feedback, not host work.
      if (el.dataset?.[ICON_MARK] === "1" || el.matches?.(`[${ICON_DATA}="1"]`)) {
        return false;
      }
      if (el.dataset?.[CARD_MARK] || el.matches?.(`[${CARD_DATA}]`)) return true;
      const tag = el.tagName;
      if (tag === "A") {
        const href = el.getAttribute("href") || "";
        if (interestingHref(href)) return true;
      }
      // Shallow: only BSC/RH fee hrefs. Generic /token/ matches SOL and freezes.
      if (
        el.querySelector?.(
          `[${ICON_DATA}="1"], a[href*="/bsc/token/"], a[href*="/robinhood/token/"], a[href*="7777"], a[href*="8888"], a[href*="ffff"]`
        )
      ) {
        return true;
      }
      // Short Tax chip text on leaf-ish nodes.
      if ((tag === "SPAN" || tag === "DIV") && el.childElementCount <= 2) {
        const t = (el.textContent || "").trim();
        if (t.length > 0 && t.length <= 48 && hasFeeTag(t)) return true;
      }
      return false;
    };
    for (let i = 0; i < records.length; i += 1) {
      const r = records[i];
      if (!r) continue;
      if (r.type === "attributes") {
        if (
          r.attributeName === "href" &&
          r.target instanceof HTMLElement &&
          interestingHref(r.target.getAttribute("href") || "")
        ) return true;
        continue;
      }
      if (r.type !== "childList") continue;
      const added = r.addedNodes;
      for (let j = 0; j < added.length; j += 1) {
        const n = added[j];
        if (n.nodeType !== 1) continue;
        if (probeEl(n)) return true;
      }
      const removed = r.removedNodes;
      for (let j = 0; j < removed.length; j += 1) {
        const n = removed[j];
        if (n.nodeType !== 1) continue;
        // Our badge removed / virtual row recycled — need rescan.
        if (probeEl(n)) return true;
      }
    }
    return false;
  }

  /**
   * Debot/Gungnir mutation relevance. Extension-only badge insert/remove records must
   * not schedule another scan; that feedback loop made virtual-list scrolling unbounded.
   */
  function debotMutationLooksRelevant(records) {
    if (!records || !records.length) return true;
    const probeEl = (el) => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.dataset?.[ICON_MARK] === "1" || el.matches?.(`[${ICON_DATA}="1"]`)) {
        return false;
      }
      const tag = el.tagName;
      if (tag === "A") {
        const href = el.getAttribute("href") || "";
        if (
          /\/token\/bsc\//i.test(href) ||
          /\/token\/robinhood\//i.test(href) ||
          /(?:7777|8888|ffff)/i.test(href)
        ) {
          return true;
        }
      }
      if (el.querySelector?.(DEBOT_TRENCH_HREF_SEL)) {
        return true;
      }
      if ((tag === "SPAN" || tag === "DIV") && el.childElementCount <= 3) {
        const text = (el.textContent || "").trim();
        if (text.length <= 64 && (TARGET_SHORT_TOKEN_RE.test(text) || hasFeeTag(text))) {
          return true;
        }
      }
      return false;
    };
    for (const record of records) {
      if (!record) continue;
      if (record.type === "attributes") {
        if (
          record.attributeName === "href" &&
          record.target instanceof HTMLElement &&
          /\/token\//i.test(record.target.getAttribute("href") || "") &&
          (/\/(?:bsc|robinhood)\/token\//i.test(record.target.getAttribute("href") || "") ||
            /\/token\/(?:bsc|robinhood)\//i.test(record.target.getAttribute("href") || "") ||
            /(?:7777|8888|ffff)/i.test(record.target.getAttribute("href") || "") ||
            isGeniusFunToken(extractAnyToken(record.target.getAttribute("href") || "")))
        ) {
          return true;
        }
        continue;
      }
      if (record.type !== "childList") continue;
      for (const node of record.addedNodes || []) {
        if (node.nodeType === 1 && probeEl(node)) return true;
      }
      for (const node of record.removedNodes || []) {
        if (node.nodeType === 1 && probeEl(node)) return true;
      }
    }
    return false;
  }

  function isSpaListReturnSoft() {
    return spaListReturnUntil > 0 && Date.now() < spaListReturnUntil && !isTokenDetailRoute();
  }

  /** GMGN needs 0.4.22-light SPA; Debot keeps denser recovery. */
  function isGmgnHost() {
    return (location.hostname || "").endsWith("gmgn.ai");
  }

  function isDebotHost() {
    const host = location.hostname || "";
    return host.endsWith("debot.ai") || host.endsWith("gungnir.bot");
  }

  function listReturnSoftDurationMs() {
    return isGmgnHost() ? SPA_LIST_RETURN_SOFT_GMGN_MS : SPA_LIST_RETURN_SOFT_MS;
  }

  function listReturnDomWatchMs() {
    return isGmgnHost() ? LIST_RETURN_DOM_WATCH_GMGN_MS : LIST_RETURN_DOM_WATCH_MS;
  }

  function isSpaListReturnCacheOnly() {
    return (
      spaListReturnCacheOnlyUntil > 0 &&
      Date.now() < spaListReturnCacheOnlyUntil &&
      !isTokenDetailRoute()
    );
  }

  /** Prev SPA key was a token detail path (GMGN/Debot/Gungnir). */
  function routeKeyWasTokenDetail(routeKey) {
    const s = String(routeKey || "");
    return /\/token\//i.test(s) || /\/bsc\/token\//i.test(s);
  }

  function routeKeyHasNonTargetToken(routeKey) {
    if (!routeKeyWasTokenDetail(routeKey)) return false;
    const token = extractAnyToken(routeKey);
    if (!token) return false;
    if (/\/robinhood\/token\//i.test(String(routeKey || "")) || /\/token\/robinhood\//i.test(String(routeKey || ""))) {
      return isPonsSkipAddr(token);
    }
    if (isGeniusFunToken(token)) return false;
    return !TARGET_TOKEN_RE.test(token);
  }

  /**
   * Cheap climb from token <a href> / Tax leaf to a card-sized host.
   * 0.4.39: NEVER return 22px vlist junk (was main GMGN return paint miss).
   */
  function quickClimbCardFromTokenLink(anchor) {
    if (!(anchor instanceof HTMLElement)) return null;
    let el = anchor;
    let best = null;
    for (let d = 0; d < 10 && el; d += 1) {
      if (!(el instanceof HTMLElement)) break;
      if (el === document.body || el === document.documentElement) break;
      try {
        const r = el.getBoundingClientRect();
        // Real trench rows ~97–140px; reject thin virtuoso shells.
        if (
          r.width >= 180 &&
          r.height >= 56 &&
          r.height <= 420 &&
          r.width < window.innerWidth * 0.95
        ) {
          best = el;
          // Prefer compact card row over taller wrappers.
          if (r.height <= 200 && r.width >= 220) return el;
        }
      } catch (_err) {
        break;
      }
      el = el.parentElement;
    }
    return best;
  }

  /** Bucket element into left / mid / right third of viewport (Debot 3-col + GMGN). */
  function listColumnBucket(el) {
    try {
      const r = el.getBoundingClientRect();
      const mid = r.left + r.width * 0.5;
      const w = window.innerWidth || 1;
      if (mid < w / 3) return 0;
      if (mid < (2 * w) / 3) return 1;
      return 2;
    } catch (_err) {
      return 1;
    }
  }

  /**
   * Bounded GMGN row signals inside one known column. Current GMGN virtual rows may
   * navigate through React handlers and expose only a short CA, so an <a> is optional.
   */
  function collectGmgnTrenchRowSignals(root, targetOnly = false, cap = 18) {
    if (!(root instanceof HTMLElement) || !root.querySelectorAll || cap <= 0) return [];
    const out = [];
    const seen = new Set();
    const push = (el) => {
      if (!(el instanceof HTMLElement) || seen.has(el) || out.length >= cap) return;
      seen.add(el);
      out.push(el);
    };
    try {
      const attrNodes = root.querySelectorAll(
        "a[href*='0x'], [title*='0x'], [aria-label*='0x'], " +
          "[data-token*='0x'], [data-address*='0x'], [data-ca*='0x'], [data-contract*='0x']"
      );
      const attrMax = Math.min(attrNodes.length, 80);
      for (let i = 0; i < attrMax && out.length < cap; i += 1) {
        const el = attrNodes[i];
        const href = el.getAttribute("href") || "";
        if (/flap\.sh|bscscan|etherscan/i.test(href)) continue;
        const values = [
          href,
          el.getAttribute("title"),
          el.getAttribute("aria-label"),
          el.getAttribute("data-token"),
          el.getAttribute("data-address"),
          el.getAttribute("data-ca"),
          el.getAttribute("data-contract")
        ];
        const token = values.map((value) => extractAnyToken(value)).find(Boolean);
        if (!token || (targetOnly && !isFeeTargetToken(token))) continue;
        push(el);
      }

      // Root-scoped and capped: covers div/span rows driven by a React onClick.
      const leaves = root.querySelectorAll("span, a, div, p");
      const leafMax = Math.min(leaves.length, 260);
      const taxFallback = [];
      for (let i = 0; i < leafMax && out.length < cap; i += 1) {
        const el = leaves[i];
        if (!(el instanceof HTMLElement) || el.childElementCount > 2) continue;
        const text = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (!text || text.length > 32) continue;
        const short = text.match(SHORT_TOKEN_RE)?.[0] || "";
        if (short && (!targetOnly || TARGET_SHORT_TOKEN_RE.test(short))) {
          push(el);
          continue;
        }
        if (targetOnly && taxFallback.length < 8 && /^Tax(?:\s|$)/i.test(text)) {
          taxFallback.push(el);
        }
      }
      if (targetOnly && out.length < cap) {
        for (const el of taxFallback) push(el);
      }
    } catch (_err) {
      return out;
    }
    return out;
  }

  /**
   * Collect one bounded seed per visible GMGN card. The cap applies after card
   * resolution, so multiple href/data attributes from one row cannot starve
   * later rows in the same column.
   */
  function collectGmgnVisibleCardSeeds(root, cap = 18) {
    if (!(root instanceof HTMLElement) || !root.querySelectorAll || cap <= 0) return [];
    const out = [];
    const seenCards = new Set();
    const add = (seed) => {
      if (!(seed instanceof HTMLElement) || out.length >= cap) return;
      if (!isNearViewport(seed, false)) return;
      const card = resolveGmgnTrenchRow(seed);
      if (!(card instanceof HTMLElement) || seenCards.has(card)) return;
      seenCards.add(card);
      out.push({ seed, card });
    };

    try {
      const attrs = root.querySelectorAll(SUFFIX_SELECTORS);
      const attrMax = Math.min(attrs.length, 120);
      for (let i = 0; i < attrMax && out.length < cap; i += 1) add(attrs[i]);

      if (
        out.length < cap &&
        (isGmgnRobinhoodPage() ||
          (isGmgnMixedChainPage() && rootHasRobinhoodTokenHref(root)))
      ) {
        const items = root.querySelectorAll('[href*="/robinhood/token/0x"]');
        const itemMax = Math.min(items.length, 40);
        for (let i = 0; i < itemMax && out.length < cap; i += 1) {
          const el = items[i];
          if (!(el instanceof HTMLElement)) continue;
          const href = el.getAttribute("href") || "";
          if (!isRobinhoodTokenRouteHref(href)) continue;
          const tok = extractAnyToken(href);
          if (!tok) continue;
          if (ponsV2AddrSet.has(tok) || scrapePonsV2FromCard(el)) add(el);
        }
      }

      if (out.length < cap) {
        const leaves = root.querySelectorAll("span, a, p");
        const leafMax = Math.min(leaves.length, 320);
        for (let i = 0; i < leafMax && out.length < cap; i += 1) {
          const leaf = leaves[i];
          if (!(leaf instanceof HTMLElement) || leaf.childElementCount > 1) continue;
          const text = (leaf.textContent || "").trim();
          if (text.length < 8 || text.length > 24 || !TARGET_SHORT_TOKEN_RE.test(text)) {
            continue;
          }
          add(leaf);
        }
      }
    } catch (_err) {
      return out;
    }
    return out;
  }

  /** Locate the compact row containing a CA/Tax signal, never a full column wrapper. */
  function resolveGmgnTrenchRow(signal) {
    if (!(signal instanceof HTMLElement)) return null;
    const card = climbGmgnListCard(signal) || quickClimbCardFromTokenLink(signal);
    if (!(card instanceof HTMLElement) || !hasShortAddress(card)) return null;
    try {
      const r = card.getBoundingClientRect();
      if (r.width < 180 || r.height < 56 || r.height > 420) return null;
    } catch (_err) {
      return null;
    }
    return card;
  }

  /**
   * Require real card rows in multiple horizontal columns. This rejects the single
   * embedded trench sidebar that can remain mounted while GMGN leaves the K-line.
   */
  function getMountedGmgnTrenchRoots() {
    const now = Date.now();
    if (
      now - gmgnTrenchRootsCache.at < GMGN_TRENCH_ROOT_CACHE_MS &&
      gmgnTrenchRootsCache.roots.length > 0 &&
      gmgnTrenchRootsCache.roots.every((root) => root?.isConnected)
    ) {
      return gmgnTrenchRootsCache.roots;
    }
    const candidates = [];
    try {
      const exact = Array.from(
        document.querySelectorAll(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
      );
      const rootNodes = exact.length
        ? exact
        : Array.from(document.querySelectorAll(GMGN_TRENCH_ROOT_SELECTOR));
      rootNodes.forEach((root) => {
        if (!(root instanceof HTMLElement)) return;
        if (isListReturnTransitionActive() && gmgnOutgoingTrenchRoots.has(root)) return;
        if (
          isGmgnSideDockPanel(root) ||
          isGmgnWalletTrackPanel(root) ||
          isGmgnFavoritesPanel(root)
        ) {
          return;
        }
        const r = root.getBoundingClientRect();
        const fixedRoot = root.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR);
        const maxWidth = fixedRoot ? window.innerWidth * 1.05 : window.innerWidth * 0.48;
        if (
          r.width < 240 ||
          r.width > maxWidth ||
          r.height < 200 ||
          r.bottom <= 0 ||
          r.top >= window.innerHeight ||
          r.right <= 0 ||
          r.left >= window.innerWidth
        ) {
          return;
        }
        let head = "";
        try {
          const kid = root.firstElementChild;
          if (kid && kid.childElementCount <= 8) {
            head = (kid.textContent || "").slice(0, 48);
          }
        } catch (_h) {
          head = "";
        }
        const titleRank = /新创建|即将打满|已开盘/.test(head) ? 1 : 0;
        candidates.push({
          root,
          titleRank,
          area: r.width * r.height,
          bucket: listColumnBucket(root)
        });
      });
    } catch (_err) {
      return [];
    }
    candidates.sort((a, b) => b.titleRank - a.titleRank || b.area - a.area);
    const byBucket = [[], [], []];
    for (const candidate of candidates) {
      const bucket = byBucket[candidate.bucket] || byBucket[1];
      if (bucket.length < 4) bucket.push(candidate);
    }
    const roots = [];
    for (let depth = 0; depth < 4 && roots.length < 3; depth += 1) {
      for (let bucket = 0; bucket < 3 && roots.length < 3; bucket += 1) {
        const candidate = byBucket[bucket][depth];
        if (!candidate) continue;
        if (roots.some((root) => root.contains(candidate.root) || candidate.root.contains(root))) {
          continue;
        }
        const signals = collectGmgnTrenchRowSignals(candidate.root, false, 8);
        if (!signals.some((signal) => resolveGmgnTrenchRow(signal))) continue;
        roots.push(candidate.root);
      }
    }
    gmgnTrenchRootsCache = { at: now, roots };
    return roots;
  }

  /**
   * Collect list-return seeds in viewport, round-robin by column.
   * 0.4.39: href tokens + Tax chips + short-CA leaves (js-mcp: href-only climb miss).
   */
  function collectListReturnAnchorsRoundRobin(options = {}) {
    const requestedCap = Number(options.cap);
    const cap =
      Number.isFinite(requestedCap) && requestedCap > 0
        ? Math.floor(requestedCap)
        : listReturnCandidateCap();
    const requestedOffset = Number(options.rowOffset);
    const rowOffset =
      Number.isFinite(requestedOffset) && requestedOffset > 0
        ? Math.floor(requestedOffset)
        : 0;
    const forceFreshRoots = options.forceFreshRoots !== false;
    // Include div[href] (GMGN TokenItem) — a-only misses 新创建 seeds (js-mcp 0.6.4).
    const linkSel = isDebotHost()
      ? DEBOT_TRENCH_HREF_SEL
      : "[href*='/token/'][href*='8888'], [href*='/token/'][href*='7777'], " +
        "[href*='/token/'][href*='ffff'], [href*='/token/'][href*='4444'], " +
        "[href*='/bsc/token/'][href*='8888'], [href*='/bsc/token/'][href*='7777'], " +
        "[href*='/bsc/token/'][href*='ffff'], [href*='/bsc/token/'][href*='4444']";
    const buckets = [[], [], []];
    const seenKey = new Set();
    const pushSeed = (el, key) => {
      if (!(el instanceof HTMLElement)) return;
      if (!isNearViewport(el, false)) return;
      const k = key || el;
      if (seenKey.has(k)) return;
      // Skip external explorer icons (flap.sh) — climb to wrong thin hosts.
      const href = (el.getAttribute && el.getAttribute("href")) || "";
      if (/flap\.sh|bscscan|etherscan/i.test(href) && !(key instanceof HTMLElement)) return;
      if (href && href.indexOf("/token/") !== -1 && !isBscTokenRouteHref(href)) {
        if (isRobinhoodTokenRouteHref(href) && (isGmgnHost() || isDebotLikeHost())) {
          if (!rhHrefAllowedInScan(href)) return;
        } else {
          return;
        }
      }
      seenKey.add(k);
      buckets[listColumnBucket(el)].push(el);
    };
    try {
      // Force fresh roots so all 3 Debot MuiCards / GMGN columns are present.
      const gmgnRoots = isGmgnHost() && forceFreshRoots ? getMountedGmgnTrenchRoots() : [];
      const roots = gmgnRoots.length ? gmgnRoots : getScanRoots(forceFreshRoots);
      for (let ri = 0; ri < roots.length; ri += 1) {
        const root = roots[ri];
        if (!root || !root.querySelectorAll) continue;
        if (isGmgnHost()) {
          const cards = collectGmgnVisibleCardSeeds(root, 18);
          for (const item of cards) pushSeed(item.seed, item.card);
          continue;
        }
        const found = root.querySelectorAll(linkSel);
        for (let i = 0; i < found.length; i += 1) {
          const a = found[i];
          if (isDebotTickerChip(a)) continue;
          // 0.9.14：Debot 每张卡里有 2–3 个 /token/ 链接（整卡、头像、底池币 WBNB/USDT 图标），
          // 以前每个都占一个候选名额，30 个名额只覆盖十来张卡；Debot 稳定后不再触发扫描，
          // 列底部的卡就一直没有徽章（js-mcp 2026-11-24：已迁移列底部 4 张）。
          // 现在内部链接归到所在的整卡上，一张卡一个名额。
          let row = a.closest?.('a[href*="/token/"]');
          if (!(row instanceof HTMLElement && isDebotTrenchRowCard(row))) {
            const up = a.parentElement?.closest?.('a[href*="/token/"]');
            row = up instanceof HTMLElement && isDebotTrenchRowCard(up) ? up : null;
          }
          const seed = row || a;
          if (isDebotTickerChip(seed)) continue;
          pushSeed(seed, seed);
        }
        if (!isGmgnHost()) {
          // Debot fallback when href seeds are thin.
          const hrefCount = buckets[0].length + buckets[1].length + buckets[2].length;
          if (hrefCount < 10) {
            const leaves = root.querySelectorAll("span, a");
            const max = Math.min(leaves.length, 160);
            let taxAdded = 0;
            for (let i = 0; i < max && taxAdded < 16; i += 1) {
              const el = leaves[i];
              if (!(el instanceof HTMLElement)) continue;
              const t = (el.textContent || "").replace(/\s+/g, " ").trim();
              if (t.length > 16) continue;
              if (/^Tax\s*\d/i.test(t) || t === "Tax") {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.width < 120 && r.height > 0 && r.height < 28) {
                  pushSeed(el, `tax:${Math.round(r.top)}:${Math.round(r.left)}`);
                  taxAdded += 1;
                }
              }
            }
          }
        }
      }
    } catch (_err) {
      // ignore
    }
    // Round-robin: col0, col1, col2, col0, ...
    const out = [];
    const maxRows = Math.max(buckets[0].length, buckets[1].length, buckets[2].length);
    const startRow = maxRows > 0 ? rowOffset % maxRows : 0;
    let visitedRows = 0;
    while (out.length < cap && visitedRows < maxRows) {
      const idx = (startRow + visitedRows) % maxRows;
      let added = false;
      for (let b = 0; b < 3; b += 1) {
        if (idx < buckets[b].length) {
          out.push(buckets[b][idx]);
          added = true;
          if (out.length >= cap) break;
        }
      }
      if (!added) break;
      visitedRows += 1;
    }
    roundRobinLastTruncated = visitedRows < maxRows;
    return out;
  }

  /** Resolve card + token from a list-return seed (href / Tax / short). */
  function resolveListReturnSeed(node) {
    if (!(node instanceof HTMLElement)) return null;
    let hrefTok = normalizeToken(
      (node.getAttribute && node.getAttribute("href")) || node.href || ""
    );
    if (!hrefTok && node.querySelector) {
      // div[href] / a[href] token routes (GMGN + Debot)
      const a = node.querySelector(
        "[href*='/token/'][href*='0x'], [href*='/bsc/token/'][href*='0x'], [href*='0x']"
      );
      if (a) {
        const h = a.getAttribute("href") || "";
        if (!/flap\.sh|bscscan|etherscan|lens\.google/i.test(h)) {
          hrefTok = normalizeToken(h);
        }
      }
    }
    // Prefer strategy findCard (Tax climb) — works when href climb fails.
    let card =
      (siteStrategy.findCard && siteStrategy.findCard(node)) ||
      (hrefTok
        ? quickClimbCardFromTokenLink(
            node.getAttribute?.("href")
              ? node
              : node.querySelector?.("[href*='0x']") || node
          )
        : null);
    if (!(card instanceof HTMLElement)) return null;
    const cr = card.getBoundingClientRect();
    if (cr.height < 56 || cr.height > window.innerHeight * 0.85) return null;
    let token = hrefTok;
    if (!token) token = siteStrategy.extractToken(card);
    if (!token) return null;
    if (!cardHrefAllowedForScan(card)) return null;
    return { card, token };
  }

  /** Visible badges per left/mid/right column. */
  function countVisibleBadgesByColumn() {
    const counts = [0, 0, 0];
    try {
      const icons = document.querySelectorAll(`[${ICON_DATA}="1"]`);
      const lim = Math.min(icons.length, 80);
      for (let i = 0; i < lim; i += 1) {
        const el = icons[i];
        if (!(el instanceof HTMLElement)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > window.innerHeight) {
          continue;
        }
        counts[listColumnBucket(el)] += 1;
      }
    } catch (_err) {
      // ignore
    }
    return counts;
  }

  /**
   * 0.4.36/0.4.39 list-return burst: cache-first, Tax+href seeds, column round-robin.
   */
  function fastPaintListReturnViewport() {
    if (isTokenDetailRoute() || !isExtensionContextValid()) return 0;
    if (!tryFinishListReturnTransition("fast-paint")) return 0;
    const t0 = performance.now();
    let painted = 0;
    let queued = 0;
    const seen = new Set();
    // GMGN first-screen denser; Debot keeps conservative 12ms/16 cards.
    const fastCards = isGmgnHost()
      ? SPA_LIST_RETURN_FAST_CARDS_GMGN
      : SPA_LIST_RETURN_FAST_CARDS;
    const fastMs = isGmgnHost() ? SPA_LIST_RETURN_FAST_MS_GMGN : SPA_LIST_RETURN_FAST_MS;
    try {
      const seeds = collectListReturnAnchorsRoundRobin();
      for (let i = 0; i < seeds.length; i += 1) {
        if (painted >= fastCards) break;
        if (performance.now() - t0 > fastMs) break;
        const resolved = resolveListReturnSeed(seeds[i]);
        if (!resolved) continue;
        const { card, token } = resolved;
        // 0.4.51: NEVER dedupe by token — GMGN/Debot 三栏可同 CA，必须各画一枚。
        // Only skip the same card element (double seed → one paint).
        if (!token || !(card instanceof HTMLElement) || seen.has(card)) continue;
        seen.add(card);
        if (!isVisible(card)) continue;
        if (!cardHrefAllowedForScan(card)) continue;
        const entry = getEntryForCard(card, token);
        if (!entry) {
          if (paintLoadingBadgeAndQueue(card, token)) painted += 1;
          queued += 1;
          continue;
        }
        // Already painted?
        const existing = findLocalBadgeForCard(card, token);
        if (existing && existing.dataset.feeToken === token) {
          const er = existing.getBoundingClientRect();
          if (er.width >= 2 && er.height >= 2) {
            // 占位 / 掉到标题下一行 / 塞进 Tax 内芯 → 必须重挂
            if (
              existing.dataset.feeLoading === "1" ||
              isGmgnTrenchMisplacedBadge(card, existing)
            ) {
              if (paintListCardFromCacheFast(card, token, entry)) painted += 1;
            } else {
              painted += 1;
            }
            continue;
          }
        }
        if (paintListCardFromCacheFast(card, token, entry)) painted += 1;
      }
    } catch (_err) {
      // ignore
    }
    if (queued > 0) maybeFlushRequestQueue("list-return-fast");
    debugInfo("list-return:fast-paint", {
      painted,
      queued,
      ms: Math.round(performance.now() - t0)
    });
    return painted;
  }

  /**
   * Debot-only keep-alive. GMGN must NOT run this (0.4.39: 7s×350ms force-scan = 卡顿).
   * 0.8.63: Debot 同样跳过，改走 cache-first burst。
   */
  function armListReturnKeepAlive() {
    if (listReturnKeepAliveId) {
      window.clearTimeout(listReturnKeepAliveId);
      listReturnKeepAliveId = null;
    }
    if (isGmgnHost() || isDebotHost()) return;

    const until = Date.now() + SPA_LIST_RETURN_KEEPALIVE_MS;
    const tick = () => {
      listReturnKeepAliveId = null;
      if (!isExtensionContextValid() || !isTabVisible()) return;
      if (isTokenDetailRoute()) return;
      if (Date.now() > until) return;
      const vis = countVisibleBadges(80);
      if (vis >= listReturnEnoughBadges() && shouldCancelSpaListProgressive()) {
        return;
      }
      spaListReturnUntil = Math.max(spaListReturnUntil, Date.now() + 700);
      spaQuietUntil = 0;
      try {
        fastPaintListReturnViewport();
      } catch (_err) {
        // ignore
      }
      // Idle force — never stack immediate longtasks every tick.
      scheduleScan(0, {
        force: true,
        immediate: false,
        light: false,
        bypassForceGap: true
      });
      listReturnKeepAliveId = window.setTimeout(tick, SPA_LIST_RETURN_KEEPALIVE_TICK_MS);
    };
    listReturnKeepAliveId = window.setTimeout(tick, 400);
  }

  // 战壕徽章补画：共享一个 rAF 队列，每帧最多跑 TRENCH_BADGE_FRAME_MS，剩下的下一帧接着画
  // （js-mcp 2026-12-22：每卡各挂一个 rAF 时，一帧里几十张卡叠加最长 29ms）。
  const TRENCH_BADGE_FRAME_MS = 6;
  const trenchBadgeQueue = new Map();
  let trenchBadgeRafId = 0;
  function scheduleTrenchBadgePaint(card, fn) {
    if (!(card instanceof HTMLElement) || typeof fn !== "function") return;
    // 排队可能跨几帧：同一张卡后到的请求覆盖旧闭包（Map.set 不改排队位置），
    // 免得虚拟列表复用后画回旧币 / 旧 entry。
    trenchBadgeQueue.set(card, fn);
    if (!trenchBadgeRafId) trenchBadgeRafId = window.requestAnimationFrame(runTrenchBadgeQueue);
  }
  function runTrenchBadgeQueue() {
    trenchBadgeRafId = 0;
    const t0 = performance.now();
    for (const [card, fn] of trenchBadgeQueue) {
      trenchBadgeQueue.delete(card);
      if (card.isConnected) {
        try {
          fn();
        } catch (_raf) {
          // ignore
        }
      }
      if (performance.now() - t0 > TRENCH_BADGE_FRAME_MS) break;
    }
    if (trenchBadgeQueue.size && !trenchBadgeRafId) {
      trenchBadgeRafId = window.requestAnimationFrame(runTrenchBadgeQueue);
    }
  }

  /** 缓存条目还画不出定案（⏳ / 预览，仍等 /modes 或 host-fee）。 */
  function isCacheEntryStillLoading(entry) {
    if (!entry) return true;
    return (
      isFeeLoadingEntry(entry) ||
      isHostFeeEntryPending(entry) ||
      (entry.__pons_v2 !== true && !hostFeeCanSkipModes(entry))
    );
  }

  /**
   * Paint list badge from in-memory fee entry.
   * MUST use site natural mount (Debot metrics / GMGN Tax) — blind card.append 会位置乱飞.
   */
  function paintListCardFromCacheFast(card, token, entry, sync) {
    if (
      sync !== true &&
      card instanceof HTMLElement &&
      !isSearchOverlayCard(card) &&
      ((isGmgnHost() && isGmgnFixedTrenchCard(card)) ||
        (isDebotHost() && isDebotTrenchRowCard(card)))
    ) {
      scheduleTrenchBadgePaint(card, () =>
        paintListCardFromCacheFast(card, token, entry, true)
      );
      return true;
    }
    if (!(card instanceof HTMLElement) || !token || !entry) return false;
    if (shouldDeferGmgnTrenchResizeWork()) return false;
    if (isBadgeMountForbidden(card)) {
      wipeForbiddenMountBadges(card, true);
      return false;
    }
    // 加载占位 / 未齐套：⏳。Genius 底池预览、Flap/Four 已有分配可先画，但仍 loading 等 /modes。
    if (isCacheEntryStillLoading(entry)) {
      if (
        entry.__pons_v2 !== true &&
        (hostFeeAllocationBps(entry) > 0 || isGeniusFeeEntry(entry, token))
      ) {
        return renderMode(card, token, entry);
      }
      // 链上空 unknown（❓️未）：不用重查（新鲜 / 退避中）就直接画缓存结果；
      // 要重查时 ⏳ 后立刻入队。以前这里只画 ⏳ 不入队，卡片重新挂载（市值筛选、
      // 即将打满列进出）后要等慢扫或退避结束，实测 27～56s。
      if (isEmptyUnknownEntry(entry)) {
        if (!tokenNeedsModesFetch(token)) return renderMode(card, token, entry);
        const shown = renderMode(card, token, FEE_LOADING_ENTRY);
        queueToken(token);
        return shown;
      }
      return renderMode(card, token, FEE_LOADING_ENTRY);
    }
    // K→战壕 / 刷新后虚拟列表复用：强制重挂，避免 Tax 旁徽章漂到卡片中部
    if (
      (isSpaListReturnSoft() || isListReturnTransitionActive()) &&
      isGmgnHost() &&
      isGmgnFixedTrenchCard(card)
    ) {
      return renderMode(card, token, entry, { forceRemount: true });
    }
    // 行 CA 必须匹配 token，禁止用缓存画错行
    const idCa = extractCardHrefToken(card);
    if (idCa && idCa !== token) return false;
    if (idCa && !isFeeTargetToken(idCa, card)) return false;
    try {
      // 与 renderMode 一致：API → DOM → 链默认，禁止硬编码 BNB 造成先错后对
      const q = resolveQuoteSymbol(card, entry);
      const presentation = computeBadgePresentation(entry, q, token);
      const { label } = presentation;
      if (!label) return false;

      if (card.dataset[CARD_MARK] !== token) card.dataset[CARD_MARK] = token;
      try {
        card.setAttribute(CARD_DATA, token);
      } catch (_err) {
        // ignore
      }

      let icon = card.querySelector(`[${ICON_DATA}="1"]`);
      if (icon instanceof HTMLElement) {
        if (isGmgnTrenchMisplacedBadge(card, icon) || searchBadgeNeedsRemount(card, icon)) {
          removeAllBadgesForCard(card, icon.dataset.feeToken || token);
          icon = null;
        } else {
          applyBadgeUi(icon, presentation, token);
          return true;
        }
      }

      const ok = renderMode(card, token, entry, { forceRemount: false });
      if (ok) return true;

      // GMGN: Tax 芯片就绪时快绘；无 Tax 时试代币名行（用户关闭 GMGN 税收展示）
      if (isGmgnHost()) {
        const taxMount = findTaxTag(card);
        if (taxMount instanceof HTMLElement) {
          removeAllBadgesForCard(card, token);
          icon = document.createElement("span");
          icon.dataset[ICON_MARK] = "1";
          icon.dataset.feePosMode = "default";
          applyBadgeUi(icon, presentation, token);
          try {
            placeGmgnListTaxBadge(taxMount, icon);
          } catch (_err2) {
            try {
              taxMount.appendChild(icon);
            } catch (_err3) {
              return false;
            }
          }
          const er = icon.getBoundingClientRect();
          return er.width >= 2 && er.height >= 2;
        }
        const nameMount = findGmgnTrenchNameMount(card);
        if (nameMount instanceof HTMLElement) {
          removeAllBadgesForCard(card, token);
          icon = document.createElement("span");
          icon.dataset[ICON_MARK] = "1";
          icon.dataset.feePosMode = "default";
          applyBadgeUi(icon, presentation, token);
          try {
            placeGmgnListNameBadge(nameMount, icon);
          } catch (_err2b) {
            try {
              nameMount.appendChild(icon);
            } catch (_err3b) {
              return false;
            }
          }
          const er = icon.getBoundingClientRect();
          return er.width >= 2 && er.height >= 2;
        }
        if (!isGmgnFixedTrenchCard(card)) {
          const fallback =
            findCompactRowMount(card) ||
            card.querySelector?.("a[href*='0x']")?.parentElement ||
            card.querySelector?.("a[href*='0x']");
          if (fallback instanceof HTMLElement) {
            removeAllBadgesForCard(card, token);
            icon = document.createElement("span");
            icon.dataset[ICON_MARK] = "1";
            icon.dataset.feePosMode = "default";
            applyBadgeUi(icon, presentation, token);
            try {
              placeBesideTaxChip(fallback, icon);
            } catch (_err4) {
              try {
                fallback.appendChild(icon);
              } catch (_err5) {
                return false;
              }
            }
            const er = icon.getBoundingClientRect();
            return er.width >= 2 && er.height >= 2;
          }
        }
      }

      // Absolute trench coords only when user enabled — never invent random top-left.
      const pos = getActiveBadgePosition(card);
      if (!pos.enabled) return false;

      removeAllBadgesForCard(card, token);
      icon = document.createElement("span");
      icon.dataset[ICON_MARK] = "1";
      applyBadgeUi(icon, presentation, token);
      ensureCardPositioning(card);
      card.appendChild(icon);
      applyAbsoluteBadgeStyles(icon, pos.x, pos.y);
      return true;
    } catch (_err) {
      return false;
    }
  }

  /**
   * Debot K→战壕：对齐 GMGN cache-first burst，禁止 keep-alive force 扫风暴。
   */
  function armDebotListReturnFastBurst() {
    if (!isDebotHost()) return;
    const ticks = [0, 40, 100, 200, 400, 700];
    ticks.forEach((ms) => {
      const timerId = window.setTimeout(() => {
        spaNavScanTimers = spaNavScanTimers.filter((id) => id !== timerId);
        if (!isDebotHost() || isTokenDetailRoute()) return;
        if (!isExtensionContextValid() || !isTabVisible()) return;
        try {
          fastPaintListReturnViewport();
        } catch (_err) {
          // ignore
        }
        if (ms >= 450 && !shouldCancelSpaListProgressive()) {
          scheduleScan(0, {
            force: true,
            immediate: false,
            light: false,
            bypassForceGap: true
          });
        }
      }, ms);
      spaNavScanTimers.push(timerId);
    });
  }

  /** Debot K→战壕列根就绪后再补洞（对齐 GMGN fill ticks）。 */
  function armDebotListReturnFillTicks() {
    if (!isDebotHost()) return;
    SPA_LIST_RETURN_FILL_DEBOT_MS.forEach((ms) => {
      const timerId = window.setTimeout(() => {
        spaNavScanTimers = spaNavScanTimers.filter((id) => id !== timerId);
        if (!isDebotHost() || isTokenDetailRoute()) return;
        if (!isExtensionContextValid() || !isTabVisible()) return;
        if (shouldCancelSpaListProgressive()) return;
        spaListReturnUntil = Math.max(spaListReturnUntil, Date.now() + 400);
        spaQuietUntil = 0;
        try {
          fastPaintListReturnViewport();
        } catch (_err) {
          // ignore
        }
        scheduleScan(0, {
          force: true,
          immediate: false,
          light: false,
          bypassForceGap: true
        });
      }, ms);
      spaNavScanTimers.push(timerId);
    });
  }

  /**
   * GMGN-only: cache-first paint ticks after K→战壕 (NO force scan / NO keep-alive).
   */
  function armGmgnListReturnFastBurst() {
    if (!isGmgnHost()) return;
    SPA_LIST_RETURN_FAST_BURST_GMGN_MS.forEach((ms) => {
      const timerId = window.setTimeout(() => {
        spaNavScanTimers = spaNavScanTimers.filter((id) => id !== timerId);
        if (!isGmgnHost() || isTokenDetailRoute()) return;
        if (!isExtensionContextValid() || !isTabVisible()) return;
        try {
          fastPaintListReturnViewport();
        } catch (_err) {
          // ignore
        }
        // If first screen incomplete after early bursts, idle force one hole-fill.
        if (ms >= 450 && !shouldCancelSpaListProgressive()) {
          scheduleScan(0, {
            force: true,
            immediate: false,
            light: false,
            bypassForceGap: true
          });
        }
      }, ms);
      spaNavScanTimers.push(timerId);
    });
  }

  /**
   * 0.4.49: late fill after host virtual-list settles (js-mcp: sometimes stuck ~10–12 for 2s).
   * Only runs while still on list; stops once multi-col density OK.
   */
  function armGmgnListReturnFillTicks() {
    if (!isGmgnHost()) return;
    SPA_LIST_RETURN_FILL_GMGN_MS.forEach((ms) => {
      const timerId = window.setTimeout(() => {
        spaNavScanTimers = spaNavScanTimers.filter((id) => id !== timerId);
        if (!isGmgnHost() || isTokenDetailRoute()) return;
        if (!isExtensionContextValid() || !isTabVisible()) return;
        if (shouldCancelSpaListProgressive()) return;
        spaListReturnUntil = Math.max(spaListReturnUntil, Date.now() + 400);
        spaQuietUntil = 0;
        try {
          fastPaintListReturnViewport();
        } catch (_err) {
          // ignore
        }
        scheduleScan(0, {
          force: true,
          immediate: false,
          light: false,
          bypassForceGap: true
        });
      }, ms);
      spaNavScanTimers.push(timerId);
    });
  }

  /** Count visible painted badges (for list progressive early-stop). */
  function countVisibleBadges(maxCheck = 40) {
    let n = 0;
    try {
      const icons = document.querySelectorAll(`[${ICON_DATA}="1"]`);
      const lim = Math.min(icons.length, maxCheck);
      for (let i = 0; i < lim; i += 1) {
        const el = icons[i];
        if (!(el instanceof HTMLElement)) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 2 && r.height >= 2 && r.bottom > 0 && r.top < window.innerHeight) {
          n += 1;
        }
      }
    } catch (_err) {
      return 0;
    }
    return n;
  }

  /** List progressive: enough first-screen badges → stop further force passes. */
  function shouldCancelSpaListProgressive() {
    if (isTokenDetailRoute()) return false;
    if (!isSpaListReturnSoft() && !spaSettleFromToken) return false;
    const enough = listReturnEnoughBadges();
    const total = countVisibleBadges(isGmgnHost() ? 40 : 80);
    if (total >= enough * 2) return true;
    // 0.4.36: do NOT stop when only left/mid columns are painted (Debot 已迁移 starve).
    const cols = countVisibleBadgesByColumn();
    const covered = cols.filter((n) => n >= SPA_LIST_RETURN_MIN_PER_COL).length;
    // Need at least 2 columns covered with min badges, or all 3 if total is modest.
    if (covered >= 3 && total >= enough) return true;
    if (covered >= 2 && total >= enough) return true;
    // 0.4.49 GMGN: require enough AND multi-column — total alone left mid/right empty for 2s.
    if (isGmgnHost() && total >= enough && covered >= 2) return true;
    return false;
  }

  /**
   * Stable SPA route key. Ignore volatile `ref=` so only real path/tab/chain changes fire.
   * js-mcp: GMGN logo → `/?chain=bsc&ref=…&tab=home` from `/bsc/token/0x…`.
   * Debot: `/token/bsc/249218_0x…` and `/token/bsc/0x…` are the same page — normalize
   * or each rewrite re-fires settle and wipe badges (resetOurDomMarks thrash).
   */
  function normalizeRoutePathname(pathname) {
    let path = String(pathname || "/");
    // Debot/Gungnir token: /token/{chain}/{optionalDigits_}{0xCA}
    path = path.replace(
      /(\/token\/[a-z0-9]+\/)\d+_(0x[a-fA-F0-9]{40})/i,
      "$1$2"
    );
    return path;
  }

  function getRouteKey() {
    try {
      const u = new URL(location.href);
      const chain = u.searchParams.get("chain") || "";
      const tab = u.searchParams.get("tab") || "";
      const path = normalizeRoutePathname(u.pathname);
      // pathname drives token↔list; chain/tab distinguish boards.
      return `${path}|c=${chain}|t=${tab}`;
    } catch (_err) {
      return `${normalizeRoutePathname(location.pathname)}${location.search}`;
    }
  }

  /** CA from a route key or path string (BSC 税币尾号；Robinhood K 线任意 0x). */
  function extractTokenFromRouteKey(keyOrPath) {
    const m = String(keyOrPath || "").match(/0x[a-fA-F0-9]{40}/i);
    if (!m) return null;
    const token = m[0].toLowerCase();
    if (/\/robinhood\/token\//i.test(String(keyOrPath || "")) || /\/token\/robinhood\//i.test(String(keyOrPath || ""))) {
      return token;
    }
    if (isGeniusFunToken(token) || TARGET_TOKEN_RE.test(token)) return token;
    return null;
  }

  /**
   * SPA: token detail ↔ list (GMGN / Debot / Gungnir) keeps the content script alive but rebuilds DOM.
   * Soft route change — NOT tab resume (no force-remount storm).
   * Work is deferred out of history.pushState stack to avoid nav jank.
   *
   * js-mcp finding: GMGN may capture native history before our wrap → pushState hook silent.
   * 0.4.27: page-world hook (postMessage) + route poller + path-poll inside scan.
   */
  function installHistoryHooks() {
    const fire = (reason) => {
      try {
        onSpaRouteChange(reason);
      } catch (_err) {
        // ignore
      }
    };
    const wrap = (type) => {
      const orig = history[type];
      if (typeof orig !== "function") return;
      history[type] = function wrappedHistory() {
        const ret = orig.apply(this, arguments);
        fire(type);
        return ret;
      };
    };
    wrap("pushState");
    wrap("replaceState");

    // Cross-world SPA signal from page-hook.js (main world).
    window.addEventListener("message", (event) => {
      try {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || data.source !== "flap-fee-info" || data.type !== "spa") return;
        fire(`page-hook:${data.reason || "spa"}`);
      } catch (_err) {
        // ignore
      }
    });
  }

  // 必须等于 page-hook.js HOOK_VER（打包脚本会校验），否则每页都会重复注入 page-hook。
  const PAGE_HOOK_VER = "297";
  const PAGE_HOOK_INJECT_LOCK_ATTR = "data-flap-page-hook-inject-at";
  let pageHookBgInjectSent = false;

  function pageHookHostFeeReady() {
    try {
      return (
        document.documentElement?.getAttribute?.("data-flap-host-fee-ver") ===
        PAGE_HOOK_VER
      );
    } catch (_ph) {
      return false;
    }
  }

  function pageHookScriptPresent() {
    try {
      return (
        document.documentElement?.getAttribute?.("data-flap-page-hook-ver") ===
        PAGE_HOOK_VER
      );
    } catch (_ps) {
      return false;
    }
  }

  function pageHookMainReady() {
    return pageHookHostFeeReady();
  }

  function requestBackgroundPageHookInject() {
    if (pageHookBgInjectSent) return;
    if (!isExtensionContextValid() || !chrome.runtime?.sendMessage) return;
    pageHookBgInjectSent = true;
    try {
      chrome.runtime.sendMessage({ type: "flap-inject-page-hook" }, () => {
        void chrome.runtime?.lastError;
      });
    } catch (_msg) {
      // ignore
    }
  }

  /** 仅当 manifest/bootstrap 都失败时由 content 单次兜底；禁止与 bootstrap 并发插 script */
  function installPageWorldSpaHook() {
    if (pageHookHostFeeReady()) return;
    if (pageHookScriptPresent()) return;
    try {
      const lockAt = Number(
        document.documentElement?.getAttribute?.(PAGE_HOOK_INJECT_LOCK_ATTR) || 0
      );
      if (lockAt && Date.now() - lockAt < 3000) return;
    } catch (_lk) {
      // ignore
    }
    if (!isExtensionContextValid() || !chrome.runtime?.getURL) return;
    try {
      document.documentElement?.setAttribute(
        PAGE_HOOK_INJECT_LOCK_ATTR,
        String(Date.now())
      );
    } catch (_m) {
      // ignore
    }
    const src = chrome.runtime.getURL("page-hook.js");
    try {
      // fee-core 必须先于 page-hook 执行（async=false 按插入顺序）。
      const core = document.createElement("script");
      core.src = chrome.runtime.getURL("fee-core.js");
      core.async = false;
      core.onload = core.onerror = () => core.remove();
      (document.documentElement || document.head || document.body).appendChild(core);
      const s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = () => {
        try {
          s.remove();
        } catch (_e) {
          // ignore
        }
      };
      s.onerror = () => {
        try {
          s.remove();
        } catch (_e2) {
          // ignore
        }
        try {
          document.documentElement?.removeAttribute(PAGE_HOOK_INJECT_LOCK_ATTR);
        } catch (_c) {
          // ignore
        }
      };
      (document.documentElement || document.head || document.body).appendChild(s);
    } catch (_err) {
      // ignore
    }
  }

  function startPageHookGuardian() {
    window.setTimeout(() => {
      if (!isExtensionContextValid()) return;
      if (pageHookHostFeeReady()) return;
      if (!pageHookScriptPresent()) installPageWorldSpaHook();
    }, 1500);
    window.setTimeout(() => {
      if (!isExtensionContextValid()) return;
      if (pageHookHostFeeReady()) return;
      requestBackgroundPageHookInject();
    }, 4500);
  }

  /** Independent of history hooks / mutation observer (survives detached roots). */
  function startRoutePoller() {
    if (routePollId) return;
    const tick = () => {
      routePollId = null;
      if (!isExtensionContextValid()) return;
      if (isTabVisible()) {
        try {
          onSpaRouteChange("route-poll");
        } catch (_err) {
          // ignore
        }
      }
      routePollId = window.setTimeout(
        tick,
        isTabVisible() ? ROUTE_POLL_MS : TOKEN_GUARDIAN_HIDDEN_MS
      );
    };
    routePollId = window.setTimeout(tick, ROUTE_POLL_MS);
  }

  /**
   * Always-on Debot/Gungnir token header painter.
   * Does NOT depend on SPA route detection — fixes browsers where history wrap is silent
   * and progressive settle never arms (user: one browser OK, another needs hard refresh).
   * 0.4.28: also paints during spa quiet; click-arm window forces work after /token/ click.
   */
  /**
   * GMGN multi-panel (战壕|K线): keep trying header address badge + side list scan.
   * Fixes browsers where first tryPaint fails and never retries (user: one OK, one empty).
   */
  /**
   * 0.5.9: Watch the official token-base-address row. GMGN React often replaces
   * children and drops our afterend badge — re-paint without full list thrash.
   */
  function nodeMatchesOrContains(node, selector) {
    if (!(node instanceof Element)) return false;
    try {
      return node.matches?.(selector) || !!node.querySelector?.(selector);
    } catch (_err) {
      return false;
    }
  }

  function gmgnHeaderMutationLooksRelevant(records, token) {
    if (!records || !records.length || !token) return false;
    const badgeSelector =
      `[${ICON_DATA}="1"][data-fee-header="1"][data-fee-token="${token}"]`;
    const addressSelector =
      `#token-base-address, [data-addr="${token}"], [data-addr="${token.toLowerCase()}"]`;
    for (const record of records) {
      const target = record?.target;
      if (nodeMatchesOrContains(target, addressSelector)) return true;
      for (const node of record?.removedNodes || []) {
        if (
          nodeMatchesOrContains(node, badgeSelector) ||
          nodeMatchesOrContains(node, addressSelector)
        ) {
          return true;
        }
      }
      for (const node of record?.addedNodes || []) {
        if (nodeMatchesOrContains(node, addressSelector)) return true;
      }
    }
    return false;
  }

  function scheduleGmgnHeaderRepair(reason, delay = 0) {
    if (shouldDeferGmgnTrenchResizeWork()) return;
    if (gmgnHeaderRepairTimer) return;
    gmgnHeaderRepairTimer = window.setTimeout(() => {
      gmgnHeaderRepairTimer = null;
      if (!isExtensionContextValid() || !isTabVisible() || !isGmgnTokenPage()) return;
      if (shouldDeferGmgnTrenchResizeWork()) return;
      if (hasGmgnTokenHeaderBadge()) return;
      tryPaintGmgnTokenHeader(reason);
    }, delay);
  }

  function armGmgnHeaderDomWatch() {
    if (!isGmgnHost() || !isGmgnTokenPage()) return;
    const urlTok = extractTokenFromUrl() || resolveUrlFeeToken();
    if (!urlTok) return;
    // The always-on document observer owns targeted header repair. Keeping a second
    // document-wide observer here doubled mutation delivery on chart-heavy token pages.
    if (!hasGmgnTokenHeaderBadge()) scheduleGmgnHeaderRepair("header-watch-arm", 80);
  }

  function stopGmgnHeaderDomWatch() {
    if (gmgnHeaderRepairTimer) {
      window.clearTimeout(gmgnHeaderRepairTimer);
      gmgnHeaderRepairTimer = null;
    }
  }

  function startGmgnTokenGuardian() {
    if (gmgnTokenGuardianId) return;
    const BASE_MS = 700;
    const scheduleNext = (ms) => {
      gmgnTokenGuardianId = window.setTimeout(tick, ms);
    };
    const tick = () => {
      gmgnTokenGuardianId = null;
      let nextMs = BASE_MS;
      try {
        if (!isExtensionContextValid()) return;
        if (!isTabVisible()) {
          scheduleNext(TOKEN_GUARDIAN_HIDDEN_MS);
          return;
        }
        const rk = getRouteKey();
        if (rk !== lastRouteKey) {
          try {
            onSpaRouteChange("gmgn-guardian-route");
          } catch (_err) {
            // ignore
          }
        }
        if (!isGmgnTokenPage()) {
          gmgnHeaderMissSince = 0;
          stopGmgnHeaderDomWatch();
          nextMs = TOKEN_GUARDIAN_HEALTHY_MS;
        } else {
          const urlTok = extractTokenFromUrl();
          if (!urlTok) {
            gmgnHeaderMissSince = 0;
          } else if (hasGmgnTokenHeaderBadge()) {
            gmgnHeaderMissSince = 0;
            armGmgnHeaderDomWatch();
            if (hasUnpaintedGmgnSidebarTargets()) {
              kickEmbeddedTrenchBadges("token-guardian");
              nextMs = 600;
            } else {
              nextMs = TOKEN_GUARDIAN_HEALTHY_MS;
            }
          } else {
            if (!gmgnHeaderMissSince) gmgnHeaderMissSince = Date.now();
            const missAge = Date.now() - gmgnHeaderMissSince;
            queueHeaderUrlToken(urlTok);
            const entry = resolveEntry(urlTok);
            if (!entry) {
              recoverStuckBatch(false);
              scheduleBatchFlush({ immediate: true, delayMs: 0 });
              nextMs = missAge > 6000 ? 4000 : 1800;
            } else if (isTokenEnterPaintGraceActive()) {
              nextMs = Math.max(100, tokenEnterPaintAfter - Date.now() + 20);
            } else {
              tryPaintGmgnTokenHeader("gmgn-guardian");
              armGmgnHeaderDomWatch();
              kickEmbeddedTrenchBadges("token-guardian-header-miss");
              if (missAge > 15000) nextMs = 2800;
              else if (missAge > 6000) nextMs = 1200;
              else nextMs = BASE_MS;
            }
          }
        }
      } catch (_err) {
        // ignore
      }
      if (isExtensionContextValid()) scheduleNext(nextMs);
    };
    scheduleNext(250);
  }

  function startDebotTokenGuardian() {
    if (debotTokenGuardianId) return;
    const scheduleNext = (ms) => {
      debotTokenGuardianId = window.setTimeout(runGuardianTick, ms);
    };
    const runGuardianTick = () => {
      debotTokenGuardianId = null;
      let nextMs = DEBOT_TOKEN_GUARDIAN_MS;
      try {
        if (!isExtensionContextValid()) return;
        if (!isTabVisible()) {
          scheduleNext(TOKEN_GUARDIAN_HIDDEN_MS);
          return;
        }
        const rk = getRouteKey();
        if (rk !== lastRouteKey) {
          onSpaRouteChange("guardian-route");
        }
        if (!isDebotTokenPage()) {
          debotHeaderMissStreak = 0;
          debotHeaderMissSince = 0;
          nextMs = TOKEN_GUARDIAN_HEALTHY_MS;
        } else {
          const urlTok = extractTokenFromUrl();
          if (!urlTok) {
            debotHeaderMissStreak = 0;
            debotHeaderMissSince = 0;
          } else if (hasDebotTokenHeaderBadge()) {
            debotHeaderMissStreak = 0;
            debotHeaderMissSince = 0;
            nextMs = TOKEN_GUARDIAN_HEALTHY_MS;
          } else {
            if (!debotHeaderMissSince) debotHeaderMissSince = Date.now();
            debotHeaderMissStreak += 1;
            const missAge = Date.now() - debotHeaderMissSince;
            // Ensure API in flight (js-mcp: 0 badge often = never queued / stuck batch).
            queueHeaderUrlToken(urlTok);
            if (debotHeaderMissStreak === 1 || debotHeaderMissStreak % 3 === 0) {
              recoverStuckBatch(false);
              scheduleBatchFlush({ immediate: true, delayMs: 0 });
            }
            const entry = resolveEntry(urlTok);
            if (!entry) {
              nextMs = missAge > 5000 ? 4000 : 1800;
            } else if (isTokenEnterPaintGraceActive()) {
              nextMs = Math.max(100, tokenEnterPaintAfter - Date.now() + 20);
            } else {
              tryPaintDebotTokenHeader("guardian");
              // Backoff while the real address row is still missing.
              if (missAge > 12000) nextMs = 4000;
              else if (missAge > 5000) nextMs = 2500;
              else nextMs = DEBOT_TOKEN_GUARDIAN_MS;
            }
          }
        }
      } catch (_err) {
        // ignore
      }
      if (isExtensionContextValid()) scheduleNext(nextMs);
    };
    scheduleNext(DEBOT_TOKEN_GUARDIAN_MS);
  }

  /**
   * Debot often navigates without history.pushState (js-mcp: eventCount=0 on click).
   * Capture token-link clicks AND card clicks that contain token hrefs (SPA activation).
   * Also accelerate list-return when clicking 战壕/meme.
   */
  function installDebotTokenClickArm() {
    const host = location.hostname || "";
    if (!host.endsWith("debot.ai") && !host.endsWith("gungnir.bot")) return;

    const armTokenPaint = (reasonPrefix) => {
      armTokenEnterTransition();
      debotTokenClickArmUntil = Date.now() + DEBOT_TOKEN_CLICK_ARM_MS;
      armDebotHeaderDomWatch();
      const kick = (ms, reason) => {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible()) return;
          try {
            onSpaRouteChange(`${reasonPrefix}:${reason}`);
          } catch (_err) {
            // ignore
          }
          if (!isDebotTokenPage()) return;
          const urlTok = extractTokenFromUrl();
          if (!urlTok) return;
          if (hasDebotTokenHeaderBadge()) {
            stopDebotHeaderDomWatch();
            return;
          }
          armDebotTokenHeaderWatch();
          tryPaintDebotTokenHeader(`${reasonPrefix}:${reason}`);
        }, ms);
      };
      // Header-only retries; the outgoing trench is left untouched.
      kick(280, "280");
      kick(700, "700");
      kick(1200, "1200");
      kick(2200, "2200");
      kick(4000, "4000");
    };

    const armListReturnPaint = () => {
      armListReturnSoftWindow("debot-list-return-click");
    };

    document.addEventListener(
      "click",
      (event) => {
        try {
          if (!isExtensionContextValid()) return;
          if (
            event instanceof MouseEvent &&
            (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          ) {
            return;
          }
          const t = event.target;
          if (!(t instanceof Element)) return;

          // --- Return to 战壕 / meme ---
          const memeA = t.closest?.('a[href*="/meme"]');
          const memeText =
            t.closest?.("a,button,[role='tab']") &&
            /战壕|meme|trench/i.test(
              (t.closest("a,button,[role='tab']")?.textContent || "").trim()
            );
          if (memeA || memeText) {
            if (isDebotTokenPage() || routeKeyWasTokenDetail(lastRouteKey)) {
              armListReturnPaint();
            }
            return;
          }

          // --- Enter token K-line ---
          let href = "";
          const a = t.closest?.('a[href*="/token/"], a[href*="0x"]');
          if (a instanceof HTMLAnchorElement) {
            href = a.getAttribute("href") || a.href || "";
          } else {
            // Card click: find nested token link (Debot often wraps whole card).
            const card = t.closest?.(
              ".MuiCard-root, .MuiPaper-root, [class*='Card'], li, article"
            );
            if (card) {
              const inner = card.querySelector?.(
                isDebotHost()
                  ? DEBOT_TRENCH_HREF_SEL
                  : 'a[href*="/token/"][href*="7777"], a[href*="/token/"][href*="8888"], a[href*="/token/"][href*="ffff"], ' +
                    'a[href*="0x"][href*="7777"], a[href*="0x"][href*="8888"], a[href*="0x"][href*="ffff"]'
              );
              if (inner) href = inner.getAttribute("href") || inner.href || "";
            }
          }
          if (!href) return;
          if (!/\/token\//i.test(href) && !/0x[a-fA-F0-9]{40}/i.test(href)) return;
          const m = href.match(/0x[a-fA-F0-9]{40}/i);
          if (m && !isFeeTargetToken(m[0].toLowerCase()) && !isRobinhoodTokenRouteHref(href)) return;
          armTokenPaint("click-arm");
        } catch (_err) {
          // ignore
        }
      },
      true
    );
  }

  /**
   * Shared list-return kick: soft window + dense fastPaint + DOM watch.
   * Used by Debot + GMGN click-arm (0.4.37 GMGN 回战壕加速).
   */
  function armListReturnSoftWindow(reason) {
    // 0.4.41: GMGN never uses soft-window kicks — pure 0.4.22 progressive via route settle.
    if (isGmgnHost()) return;
    armListReturnTransition(reason);

    const softMs = listReturnSoftDurationMs();
    spaListReturnUntil = Date.now() + softMs;
    spaListReturnCacheOnlyUntil = Date.now() + SPA_LIST_RETURN_CACHE_ONLY_MS;
    spaQuietUntil = 0;
    spaSettleFromToken = true;
    const kick = (ms, immediate) => {
      window.setTimeout(() => {
        if (!isExtensionContextValid() || !isTabVisible()) return;
        if (isTokenDetailRoute()) return;
        try {
          onSpaRouteChange(reason);
        } catch (_err) {
          // ignore
        }
        spaQuietUntil = 0;
        spaListReturnUntil = Date.now() + softMs;
        try {
          fastPaintListReturnViewport();
        } catch (_err) {
          // ignore
        }
        scheduleScan(0, {
          force: true,
          immediate: immediate === true,
          light: false,
          bypassForceGap: true
        });
      }, ms);
    };
    kick(0, true);
    kick(120, false);
    kick(400, false);
    kick(1000, false);
    kick(2000, false);
  }

  /** When war-room columns mount late after token→list, re-fastPaint (throttled). */
  function armListReturnDomWatch() {
    stopListReturnDomWatch();
    const watchMs = listReturnDomWatchMs();
    const watchStart = Date.now();
    listReturnDomObsUntil = watchStart + watchMs;
    listReturnDomObsLastAt = 0;
    // Debot: steady 200ms. GMGN: early dense (60ms) then back off (0.4.46).
    const throttleForNow = () => {
      if (!isGmgnHost()) return 200;
      const age = Date.now() - watchStart;
      return age < LIST_RETURN_DOM_WATCH_GMGN_EARLY_MS
        ? LIST_RETURN_DOM_WATCH_GMGN_EARLY_THROTTLE_MS
        : LIST_RETURN_DOM_WATCH_GMGN_THROTTLE_MS;
    };
    try {
      listReturnDomObs = new MutationObserver(() => {
        if (!isExtensionContextValid()) {
          stopListReturnDomWatch();
          return;
        }
        if (Date.now() > listReturnDomObsUntil || isTokenDetailRoute()) {
          stopListReturnDomWatch();
          return;
        }
        const now = Date.now();
        if (now - listReturnDomObsLastAt < throttleForNow()) return;
        listReturnDomObsLastAt = now;
        spaListReturnUntil = Math.max(spaListReturnUntil, now + 500);
        spaQuietUntil = 0;
        try {
          fastPaintListReturnViewport();
        } catch (_err) {
          // ignore
        }
        if (shouldCancelSpaListProgressive()) stopListReturnDomWatch();
      });
      listReturnDomObs.observe(document.documentElement, {
        childList: true,
        subtree: true
      });
      window.setTimeout(() => stopListReturnDomWatch(), watchMs + 80);
    } catch (_err) {
      listReturnDomObs = null;
    }
  }

  function stopListReturnDomWatch() {
    if (listReturnDomObs) {
      try {
        listReturnDomObs.disconnect();
      } catch (_err) {
        // ignore
      }
      listReturnDomObs = null;
    }
    listReturnDomObsLastAt = 0;
    listReturnDomObsUntil = 0;
  }

  /**
   * GMGN SPA: 0.4.41 — NO multi-kick / list-return soft storm (was remaining jank vs 0.4.22).
   * Route poll + history/page-hook already drive settle. Optional single delayed header tryPaint.
   */
  function installGmgnSpaClickArm() {
    const host = location.hostname || "";
    if (!host.endsWith("gmgn.ai")) return;

    /** K→战壕: pre-arm soft + cache paint WITHOUT Debot-style keep-alive force storm. */
    const armGmgnListReturnFromClick = () => {
      // Only when leaving a token/K-line page.
      if (!isGmgnTokenPage() && !routeKeyWasTokenDetail(lastRouteKey)) return;
      armListReturnTransition("gmgn-list-return-click");
      const softMs = listReturnSoftDurationMs();
      spaListReturnUntil = Date.now() + softMs;
      spaListReturnCacheOnlyUntil = Date.now() + SPA_LIST_RETURN_CACHE_ONLY_MS;
      spaQuietUntil = 0;
      spaSettleFromToken = true;
      // Immediate + delayed fastPaint only (0.4.46: no force scan on click — host longtask peak).
      const paintKick = (ms) => {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible()) return;
          if (isTokenDetailRoute()) return;
          try {
            onSpaRouteChange("gmgn-list-return-click");
          } catch (_err) {
            // ignore
          }
          spaQuietUntil = 0;
          spaListReturnUntil = Math.max(spaListReturnUntil, Date.now() + softMs);
          try {
            fastPaintListReturnViewport();
          } catch (_err2) {
            // ignore
          }
          // Delayed idle scan once columns exist (not immediate force).
          if (ms === 280) {
            scheduleScan(0, {
              force: true,
              immediate: false,
              light: false,
              bypassForceGap: true
            });
          }
        }, ms);
      };
      paintKick(0);
      paintKick(40);
      paintKick(120);
      paintKick(280);
    };

    document.addEventListener(
      "click",
      (event) => {
        try {
          if (!isExtensionContextValid()) return;
          if (
            event instanceof MouseEvent &&
            (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          ) {
            return;
          }
          const t = event.target;
          if (!(t instanceof Element)) return;

          // --- Return to 战壕 / home (browser back / nav tab / logo) ---
          const homeA = t.closest?.(
            'a[href="/"], a[href="/?"], a[href*="tab=home"], a[href*="chain=bsc"], a[href*="/bsc"]'
          );
          const homeText =
            t.closest?.("a,button,[role='tab'],[role='button']") &&
            /战壕|trench|home|新创建|已开盘/i.test(
              (t.closest("a,button,[role='tab'],[role='button']")?.textContent || "")
                .toString()
                .trim()
                .slice(0, 24)
            );
          // Avoid treating token-card clicks as home.
          const isTokenLink = !!t.closest?.('a[href*="/token/"]');
          if ((homeA || homeText) && !isTokenLink) {
            if (isGmgnTokenPage() || routeKeyWasTokenDetail(lastRouteKey)) {
              armGmgnListReturnFromClick();
            }
            return;
          }

          // Token enter: one delayed tryPaint only (do NOT force-scan columns).
          let href = "";
          const a = t.closest?.('a[href*="/token/"]');
          if (a instanceof HTMLAnchorElement) {
            href = a.getAttribute("href") || a.href || "";
          }
          if (!href || !/\/token\//i.test(href)) return;
          const m = href.match(/0x[a-fA-F0-9]{40}/i);
          if (m && !isFeeTargetToken(m[0].toLowerCase()) && !isRobinhoodTokenRouteHref(href)) return;
          armTokenEnterTransition();
          window.setTimeout(() => {
            if (!isExtensionContextValid() || !isTabVisible()) return;
            if (!isGmgnTokenPage()) return;
            if (hasGmgnTokenHeaderBadge()) return;
            tryPaintGmgnTokenHeader("gmgn-click-once");
          }, 280);
        } catch (_err) {
          // ignore
        }
      },
      true
    );

    // Browser Back from K-line often has no click target — popstate already handled;
    // also arm soft when history pops token→list (history hooks may lag 1 frame).
    window.addEventListener(
      "popstate",
      () => {
        try {
          if (!isExtensionContextValid()) return;
          // Defer one microtask so location is updated.
          window.setTimeout(() => {
            if (!isExtensionContextValid() || !isTabVisible()) return;
            if (isTokenDetailRoute()) return;
            if (!spaSettleFromToken && !routeKeyWasTokenDetail(lastRouteKey)) {
              // If lastRouteKey already flipped by poll, still paint if soft not armed.
              if (!isSpaListReturnSoft()) return;
            }
            if (isGmgnHost() && !isTokenDetailRoute()) {
              spaListReturnUntil = Math.max(
                spaListReturnUntil,
                Date.now() + listReturnSoftDurationMs()
              );
              spaListReturnCacheOnlyUntil = Math.max(
                spaListReturnCacheOnlyUntil,
                Date.now() + SPA_LIST_RETURN_CACHE_ONLY_MS
              );
              try {
                fastPaintListReturnViewport();
              } catch (_err) {
                // ignore
              }
            }
          }, 0);
        } catch (_err) {
          // ignore
        }
      },
      true
    );
  }

  /**
   * Pre-arm overlay-fast on search UI click (before panel fully mounts).
   * 0.4.41: GMGN only marks overlay window (no multi-kick arm); Debot keeps denser arm.
   */
  function installOverlayOpenArm() {
    document.addEventListener(
      "click",
      (event) => {
        try {
          if (!isExtensionContextValid()) return;
          const t = event.target;
          if (!(t instanceof Element)) return;
          const inp = t.closest?.(
            'input[placeholder*="搜索"], input[placeholder*="合约"], input[placeholder*="KOL"], input[type="search"]'
          );
          const searchBtn =
            t.closest?.("button, [role='button'], a") &&
            /搜索|search|历史/i.test(
              (
                t.closest("button, [role='button'], a")?.getAttribute?.("aria-label") ||
                t.closest("button, [role='button'], a")?.textContent ||
                ""
              )
                .toString()
                .slice(0, 24)
            );
          // Do NOT match bare header SVG (false positives → overlay storm on GMGN).
          if (!inp && !searchBtn) return;
          overlayFastUntil = Date.now() + OVERLAY_FAST_MS;
          overlayDetectCache = { at: 0, open: false };
          if (isGmgnHost() || isDebotHost()) {
            scheduleGmgnOverlayPaint("click-search", 150, true);
            return;
          }
          window.setTimeout(() => {
            if (!isExtensionContextValid() || !isTabVisible()) return;
            if (quickHasOpenOverlay()) armOverlayFastScan("click-search");
          }, 60);
          window.setTimeout(() => {
            if (!isExtensionContextValid() || !isTabVisible()) return;
            if (quickHasOpenOverlay()) armOverlayFastScan("click-search-late");
          }, 220);
        } catch (_err) {
          // ignore
        }
      },
      true
    );
    // Focus on search input also opens history list.
    document.addEventListener(
      "focusin",
      (event) => {
        try {
          if (!isExtensionContextValid()) return;
          const t = event.target;
          if (!(t instanceof Element)) return;
          if (
            !t.matches?.(
              'input[placeholder*="搜索"], input[placeholder*="合约"], input[placeholder*="KOL"], input[type="search"]'
            )
          ) {
            return;
          }
          overlayFastUntil = Date.now() + OVERLAY_FAST_MS;
          if (isGmgnHost() || isDebotHost()) {
            scheduleGmgnOverlayPaint("focus-search", 150, true);
            return;
          }
          window.setTimeout(() => {
            if (quickHasOpenOverlay()) armOverlayFastScan("focus-search");
          }, 80);
        } catch (_err) {
          // ignore
        }
      },
      true
    );
    document.addEventListener(
      "input",
      (event) => {
        try {
          if (!isExtensionContextValid()) return;
          if (!isGmgnHost() && !isDebotHost()) return;
          const t = event.target;
          if (!(t instanceof HTMLInputElement)) return;
          const name = String(t.getAttribute("name") || "");
          const ph = String(t.getAttribute("placeholder") || "");
          if (
            name !== "new-search-input" &&
            !/搜索代币|搜名称|合约地址|钱包/.test(ph)
          ) {
            return;
          }
          if (
            !t.closest?.(".MuiModal-root, .MuiDialog-root, [role='dialog']") &&
            name !== "new-search-input" &&
            !quickHasOpenOverlay()
          ) {
            return;
          }
          overlayFastUntil = Date.now() + OVERLAY_FAST_MS;
          overlayDetectCache = { at: 0, open: false };
          scheduleGmgnOverlayPaint("type-search", 0, true);
        } catch (_err) {
          // ignore
        }
      },
      true
    );
  }

  /** Observe DOM until Debot token header badge is painted (SPA activation chain). */
  function debotNodeHasTokenSignal(node, token) {
    if (!(node instanceof Element) || !token) return false;
    const accepts = (el) => {
      if (!(el instanceof Element)) return false;
      const values = [
        el.getAttribute("href"),
        el.getAttribute("title"),
        el.getAttribute("data-addr"),
        el.getAttribute("data-token"),
        el.getAttribute("data-address")
      ];
      if (values.some((value) => normalizeToken(value) === token)) return true;
      if (el.childElementCount <= 2) {
        const text = (el.textContent || "").trim();
        const short = text.match(SHORT_TOKEN_RE)?.[0];
        if (short && text.length <= 28 && tokenMatchesShort(token, short)) return true;
      }
      return false;
    };
    if (accepts(node)) return true;
    try {
      const candidates = node.querySelectorAll(
        'a[href*="0x"], [title*="0x"], [data-addr*="0x"], [data-token*="0x"], [data-address*="0x"]'
      );
      for (let i = 0; i < Math.min(candidates.length, 24); i += 1) {
        if (accepts(candidates[i])) return true;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  function debotHeaderMutationLooksRelevant(records, token) {
    if (!records || !records.length || !token) return false;
    const badgeSelector =
      `[${ICON_DATA}="1"][data-fee-header="1"][data-fee-token="${token}"]`;
    for (const record of records) {
      if (debotNodeHasTokenSignal(record?.target, token)) return true;
      for (const node of record?.removedNodes || []) {
        if (nodeMatchesOrContains(node, badgeSelector) || debotNodeHasTokenSignal(node, token)) {
          return true;
        }
      }
      for (const node of record?.addedNodes || []) {
        if (debotNodeHasTokenSignal(node, token)) return true;
      }
    }
    return false;
  }

  function scheduleDebotHeaderRepair(reason, delay = 0) {
    if (debotHeaderRepairTimer) return;
    debotHeaderRepairTimer = window.setTimeout(() => {
      debotHeaderRepairTimer = null;
      if (!isExtensionContextValid() || !isTabVisible() || !isDebotTokenPage()) return;
      if (hasDebotTokenHeaderBadge()) return;
      tryPaintDebotTokenHeader(reason);
    }, delay);
  }

  function armDebotHeaderDomWatch() {
    stopDebotHeaderDomWatch();
    if (!isDebotTokenPage() && !debotTokenClickArmUntil) return;
    const token = extractTokenFromUrl();
    if (!token || !resolveEntry(token)) return;
    // The always-on document observer already filters mutations to the current address.
    // A second document-wide observer multiplied chart mutation delivery, and never
    // stopped when the optional API request failed.
    scheduleDebotHeaderRepair("header-watch-arm", TOKEN_ENTER_PAINT_GRACE_MS);
  }

  function stopDebotHeaderDomWatch() {
    if (debotHeaderDomObs) {
      try {
        debotHeaderDomObs.disconnect();
      } catch (_err) {
        // ignore
      }
      debotHeaderDomObs = null;
    }
    debotHeaderDomObsLastPaintAt = 0;
    if (debotHeaderRepairTimer) {
      window.clearTimeout(debotHeaderRepairTimer);
      debotHeaderRepairTimer = null;
    }
  }

  function clearSpaNavScanTimers() {
    spaNavScanTimers.forEach((id) => window.clearTimeout(id));
    spaNavScanTimers = [];
    if (spaNavCoalesceTimer) {
      window.clearTimeout(spaNavCoalesceTimer);
      spaNavCoalesceTimer = null;
    }
  }

  function onSpaRouteChange(reason) {
    if (!isExtensionContextValid()) return;
    const nextKey = getRouteKey();
    if (nextKey === lastRouteKey) return;
    const prevKey = lastRouteKey;
    lastRouteKey = nextKey;
    // 切到 robinhood / 非 BSC：立刻卸徽章，后续 settle 也不再扫
    if (!isScanPageAllowed()) {
      try {
        stopDebotTokenHeaderWatch();
        stopDebotHeaderDomWatch();
        stopGmgnHeaderDomWatch();
        clearTokenHeaderArtifacts();
        resetOurDomMarks();
      } catch (_err) {
        // ignore
      }
      scanTimerIds.forEach((id) => window.clearTimeout(id));
      scanTimerIds = [];
      scanScheduled = false;
      clearSpaNavScanTimers();
      if (spaNavCoalesceTimer) {
        window.clearTimeout(spaNavCoalesceTimer);
        spaNavCoalesceTimer = null;
      }
      if (spaQuietFlushTimer) {
        window.clearTimeout(spaQuietFlushTimer);
        spaQuietFlushTimer = null;
      }
      debugInfo("spa:chain-off", {
        reason,
        from: prevKey.slice(0, 80),
        to: nextKey.slice(0, 80)
      });
      return;
    }
    // Cover keyboard/programmatic navigation that bypasses the card click listener.
    // Freeze immediately at route detection, before the 40ms settle coalescer runs.
    if (routeKeyWasTokenDetail(nextKey)) armTokenEnterTransition();
    if (routeKeyWasTokenDetail(prevKey) && !routeKeyWasTokenDetail(nextKey)) {
      armListReturnTransition(`${reason}:route-return`);
    }
    if (routeKeyHasNonTargetToken(nextKey)) {
      // React may reuse the old address row on token -> token navigation. Remove only
      // extension-owned header artifacts after URL commit; never wait for a new painter.
      stopDebotTokenHeaderWatch();
      stopDebotHeaderDomWatch();
      stopGmgnHeaderDomWatch();
      clearTokenHeaderArtifacts();
    }

    // SPA navigation is independent from tab lifecycle recovery.
    // Site-specific quiet: Debot/GMGN token short; list return applied in settle.
    const quietMs = spaNavQuietMs();
    spaQuietUntil = Date.now() + quietMs;
    spaDomDirty = false;

    // Drop pending scans from previous route (avoid stacking work during nav).
    scanTimerIds.forEach((id) => window.clearTimeout(id));
    scanTimerIds = [];
    scanScheduled = false;
    lastScanAt = 0;
    if (gmgnEmbeddedDirtyTimer) window.clearTimeout(gmgnEmbeddedDirtyTimer);
    gmgnEmbeddedDirtyTimer = null;
    gmgnEmbeddedDirtyCards.clear();
    gmgnTrenchResizeActive = false;
    gmgnTrenchResizeQuietUntil = 0;
    gmgnTrenchResizeDirty = false;
    if (gmgnTrenchResizeSettleTimer) {
      window.clearTimeout(gmgnTrenchResizeSettleTimer);
      gmgnTrenchResizeSettleTimer = null;
    }
    cancelGmgnOverlayPaint();
    clearSpaNavScanTimers();
    if (spaQuietFlushTimer) {
      window.clearTimeout(spaQuietFlushTimer);
      spaQuietFlushTimer = null;
    }

    debugInfo("spa:route", {
      reason,
      from: prevKey.slice(0, 80),
      to: nextKey.slice(0, 80)
    });
    try {
      if (
        isGmgnHost() &&
        isAllowedScanChain() &&
        routeKeyWasTokenDetail(prevKey) !== routeKeyWasTokenDetail(nextKey)
      ) {
        window.postMessage({ source: "flap-fee-info", type: "nc-reseat" }, "*");
      }
    } catch (_reseat) {
      // ignore
    }

    // Coalesce multi pushState/replaceState / poll hits in one navigation frame.
    if (spaNavCoalesceTimer) {
      window.clearTimeout(spaNavCoalesceTimer);
      spaNavCoalesceTimer = null;
    }
    spaNavCoalesceTimer = window.setTimeout(() => {
      spaNavCoalesceTimer = null;
      beginSpaRouteSettle(prevKey, nextKey);
    }, SPA_NAV_COALESCE_MS);

    // After quiet window: flush mutations that only set spaDomDirty (was never consumed).
    spaQuietFlushTimer = window.setTimeout(() => {
      spaQuietFlushTimer = null;
      if (!isExtensionContextValid() || !isTabVisible()) return;
      if (getRouteKey() !== lastRouteKey) return;
      spaQuietUntil = 0;
      const debotMiss =
        isDebotTokenPage() && extractTokenFromUrl() && !hasDebotTokenHeaderBadge();
      const gmgnMiss =
        isGmgnTokenPage() && extractTokenFromUrl() && !hasGmgnTokenHeaderBadge();
      if (spaDomDirty || debotMiss || gmgnMiss) {
        spaDomDirty = false;
        pendingLightScan = false;
        if (isDebotTokenPage()) tryPaintDebotTokenHeader("quiet-flush");
        if (isGmgnTokenPage()) tryPaintGmgnTokenHeader("quiet-flush");
        // Token pages use direct header painters. A page-wide scan can still hit the
        // outgoing trench while the SPA is swapping route subtrees.
        if (!isTokenDetailRoute()) {
          scheduleScan(0, {
            force: true,
            immediate: false,
            light: false,
            bypassForceGap: true
          });
        }
      }
    }, quietMs + 80);
  }

  /** Quiet window length for current route (ms). */
  function spaNavQuietMs() {
    if (isDebotTokenPage()) return SPA_NAV_QUIET_DEBOT_TOKEN_MS;
    if (isGmgnTokenPage()) return SPA_NAV_QUIET_GMGN_TOKEN_MS;
    return SPA_NAV_QUIET_MS;
  }

  /** Token detail / K-line routes need fewer progressive scans than meme boards. */
  function isTokenDetailRoute() {
    return isGmgnTokenPage() || isDebotTokenPage();
  }

  function getSpaScanOffsets(fromTokenReturn = false) {
    // Route key already updated before settle — use current location.
    if (isDebotTokenPage()) return SPA_NAV_SCAN_OFFSETS_DEBOT_TOKEN_MS;
    if (isTokenDetailRoute()) return SPA_NAV_SCAN_OFFSETS_TOKEN_MS;
    // token→list: GMGN = 0.4.22 light curve; Debot denser.
    if (fromTokenReturn) {
      return isGmgnHost()
        ? SPA_NAV_SCAN_OFFSETS_LIST_RETURN_GMGN_MS
        : SPA_NAV_SCAN_OFFSETS_LIST_RETURN_MS;
    }
    return SPA_NAV_SCAN_OFFSETS_LIST_MS;
  }

  /** Token page: header 齐且侧栏没有未画税卡，才停 progressive。 */
  function shouldCancelSpaProgressive() {
    if (!isTokenDetailRoute()) {
      return shouldCancelSpaListProgressive();
    }
    if (isNonTargetTokenPage()) return true;
    try {
      if (quickHasOpenOverlay()) return false;
      if (isGmgnTokenPage()) {
        return hasGmgnTokenHeaderBadge() && !hasUnpaintedGmgnSidebarTargets();
      }
      if (isDebotTokenPage()) {
        return hasDebotTokenHeaderBadge();
      }
      return isTokenPageSettledWithBadge();
    } catch (_err) {
      return false;
    }
  }

  /**
   * After route key stabilizes: clear old marks cheaply, rebind roots, progressive scans.
   * Must NOT run heavy DOM walks synchronously inside history hooks (was main SPA jank).
   * 0.4.11: fewer passes + only first immediate; token early-stop — fixes ~3s K-line jank.
   */
  function beginSpaRouteSettle(prevKey, nextKey) {
    if (!isExtensionContextValid() || !isTabVisible()) return;
    if (!isScanPageAllowed()) {
      purgeMarksIfChainDisallowed();
      return;
    }

    const prevTok = extractTokenFromRouteKey(prevKey);
    const nextTok = extractTokenFromRouteKey(nextKey);
    // Same 7777/8888 CA, only Debot id_ prefix or query noise — do NOT wipe badges.
    const softSameToken =
      !!prevTok &&
      !!nextTok &&
      prevTok === nextTok &&
      isDebotTokenPage();

    const fromToken = routeKeyWasTokenDetail(prevKey);
    const toList = !isTokenDetailRoute();
    const listReturn = fromToken && toList;
    const enteringToken = isTokenDetailRoute() && !softSameToken;
    if (toList) finishTokenEnterTransition();
    spaSettleFromToken = listReturn;

    // Fresh caches — virtual list reuses nodes with stale token/mount mapping.
    debotMountCache = new WeakMap();
    gmgnTaxMountCache = new WeakMap();
    cardTokenCache = new WeakMap();
    hrefTokenCache = new WeakMap();
    poolQuoteDomCache = new WeakMap();
    taxDivDomCache = new WeakMap();
    taxBasketDomCache = new WeakMap();
    scanRootsCache = { at: 0, roots: [] };
    gmgnSteadyRoundRobinRow = 0;
    gmgnTrenchProbeCache = { at: 0, roots: [], ready: false };
    gmgnTrenchRootsCache = { at: 0, roots: [] };
    gmgnPanelProbeCache = new WeakMap();
    taxRateLabelCache = { el: null, at: 0 };
    gmgnHeaderBadgeCache = { token: "", el: null };
    // GMGN scroll quiet should not block SPA progressive settle.
    if (isGmgnHost()) {
      gmgnScrollQuietUntil = 0;
      gmgnScrollResumeNeedsScan = false;
      gmgnScrollResumeTarget = null;
      gmgnForbiddenScrollTarget = null;
      gmgnForbiddenScrollTargetCache = new WeakMap();
      if (gmgnScrollResumeTimer) {
        window.clearTimeout(gmgnScrollResumeTimer);
        gmgnScrollResumeTimer = null;
      }
    }
    if (isDebotHost()) {
      debotScrollQuietUntil = 0;
      debotScrollResumeTarget = null;
      if (debotScrollResumeTimer) {
        window.clearTimeout(debotScrollResumeTimer);
        debotScrollResumeTimer = null;
      }
    }

    if (!softSameToken) {
      stopDebotTokenHeaderWatch();
      if (enteringToken) {
        armTokenEnterTransition();
        // Keep outgoing trench badges untouched. React will remove them with its old
        // subtree; synchronous removal here caused a visible reflow before K-line mount.
        debotHeaderBadgeOkUntil = 0;
        debotHeaderBadgeOkEl = null;
        debotHeaderFindCache = { at: 0, key: "", el: null };
      } else if (listReturn) {
        // Keep the old token header untouched until the real trench DOM is ready.
        // Removing it while the K-line subtree is still visible causes a flash/residual.
        debotHeaderBadgeOkUntil = 0;
        debotHeaderBadgeOkEl = null;
        debotHeaderFindCache = { at: 0, key: "", el: null };
      } else {
        // List return / non-token navigation still resets our route-owned marks.
        resetOurDomMarks();
      }
    }

    // token→list soft window:
    // - Debot 0.8.63 / GMGN 0.4.44: short soft + cache-first fastPaint；禁止 keep-alive force 扫
    if (listReturn && !isGmgnHost()) {
      spaListReturnUntil = Date.now() + listReturnSoftDurationMs();
      spaListReturnCacheOnlyUntil = Date.now() + SPA_LIST_RETURN_CACHE_ONLY_MS;
      spaQuietUntil = Date.now() + SPA_NAV_QUIET_LIST_RETURN_MS;
    } else if (listReturn && isGmgnHost()) {
      spaListReturnUntil = Date.now() + listReturnSoftDurationMs();
      spaListReturnCacheOnlyUntil = Date.now() + SPA_LIST_RETURN_CACHE_ONLY_MS;
      spaQuietUntil = Date.now() + SPA_NAV_QUIET_LIST_RETURN_MS;
      spaSettleFromToken = true;
      // Kill any leftover Debot keep-alive if host somehow shared state.
      if (listReturnKeepAliveId) {
        window.clearTimeout(listReturnKeepAliveId);
        listReturnKeepAliveId = null;
      }
    } else if (!softSameToken) {
      spaListReturnUntil = 0;
      spaListReturnCacheOnlyUntil = 0;
      stopListReturnDomWatch();
      if (listReturnKeepAliveId) {
        window.clearTimeout(listReturnKeepAliveId);
        listReturnKeepAliveId = null;
      }
    }
    if (listReturn && !isListReturnTransitionActive()) {
      armListReturnDomWatch();
      if (isDebotHost()) armDebotListReturnFastBurst();
      else if (!isGmgnHost()) armListReturnKeepAlive();
      if (isGmgnHost()) {
        const scheduleRepair = (ms) => {
          window.setTimeout(() => {
            if (!isExtensionContextValid() || !isTabVisible()) return;
            try {
              repairGmgnTrenchBadgesAfterListReturn("list-return");
            } catch (_rep) {
              // ignore
            }
          }, ms);
        };
        scheduleRepair(120);
        scheduleRepair(480);
        scheduleRepair(1200);
      }
    } else if (listReturn) {
      tryFinishListReturnTransition("route-settle");
    }

    // ALWAYS observe documentElement — list roots detach on SPA and go silent (js-mcp).
    ensureDocumentObserver();

    // Entering Debot token: prime fee fetch + DOM watch (SPA activation chain).
    if (isDebotTokenPage()) {
      const enterTok = resolveUrlFeeToken();
      if (enterTok) {
        debotHeaderMissStreak = 0;
        debotHeaderMissSince = Date.now();
        recoverStuckBatch(false);
        queueToken(enterTok);
        scheduleBatchFlush({ immediate: true, delayMs: 0 });
        // Data/DOM readiness owns painting. Do not search the outgoing header while the
        // host is switching between token routes.
        armDebotTokenHeaderWatch();
      }
    } else {
      stopDebotHeaderDomWatch();
    }

    // Entering GMGN token: 顶栏 + 侧栏战壕立刻快补（对齐首页新卡）。
    if (isGmgnTokenPage()) {
      const enterTok = resolveUrlFeeToken();
      if (enterTok) {
        recoverStuckBatch(false);
        queueToken(enterTok);
        scheduleBatchFlush({ immediate: true, delayMs: 0 });
        if (resolveEntry(enterTok)) {
          scheduleGmgnHeaderRepair("settle-enter", TOKEN_ENTER_PAINT_GRACE_MS);
        }
      }
      window.setTimeout(() => kickEmbeddedTrenchBadges("token-enter"), 0);
      [600, 1200].forEach((ms) => {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible() || !isGmgnTokenPage()) return;
          kickEmbeddedTrenchBadges(`token-enter-${ms}`);
        }, ms);
      });
    } else if (isDebotTokenPage()) {
      window.setTimeout(() => kickEmbeddedTrenchBadges("token-enter"), 0);
      [600, 1200].forEach((ms) => {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible() || !isDebotTokenPage()) return;
          kickEmbeddedTrenchBadges(`token-enter-${ms}`);
        }, ms);
      });
    }

    // Soft same-token: header already painted → skip progressive storm.
    if (softSameToken && hasDebotTokenHeaderBadge()) {
      spaQuietUntil = 0;
      return;
    }

    // Progressive: list-return snappy; token header light; cold list moderate.
    const base = softSameToken
      ? 0
      : listReturn
        ? SPA_NAV_QUIET_LIST_RETURN_MS
        : isDebotTokenPage()
          ? SPA_NAV_QUIET_DEBOT_TOKEN_MS
          : isGmgnTokenPage()
            ? SPA_NAV_QUIET_GMGN_TOKEN_MS
            : SPA_NAV_QUIET_MS;
    const offsets = getSpaScanOffsets(listReturn);

    // List-return: cache-first burst for BOTH sites.
    // Debot: dense soft path. GMGN: lightweight fastPaint (+ timed burst below).
    if (listReturn) {
      try {
        fastPaintListReturnViewport();
      } catch (_err) {
        // ignore
      }
      // GMGN recovery timers start in finishListReturnTransition, after the real
      // trench surface passes the structural gate.
    }
    offsets.forEach((offset, index) => {
      const timerId = window.setTimeout(() => {
        spaNavScanTimers = spaNavScanTimers.filter((id) => id !== timerId);
        if (!isTabVisible() || !isExtensionContextValid()) return;

        // Navigation is already committed, but the host still owns its first render slice.
        // The targeted MutationObserver may paint sooner when the real address row appears.
        if (isTokenDetailRoute() && isTokenEnterPaintGraceActive()) return;

        // Early-stop: token header settled OR list first-screen enough badges.
        if (index > 0 && shouldCancelSpaProgressive()) {
          clearSpaNavScanTimers();
          spaQuietUntil = 0;
          return;
        }

        // Drop quiet so this scan and mutations can run.
        if (Date.now() < spaQuietUntil) spaQuietUntil = 0;
        spaDomDirty = false;
        // Refresh roots each pass (home columns vs token header / Debot cards).
        // 0.4.46 GMGN list-return: NEVER force getScanRoots on pass 0 (stacks with host 500ms+ longtask).
        if (!isTokenDetailRoute() && !(isGmgnHost() && listReturn && index === 0)) {
          if (!isGmgnHost() || index === 0) {
            scanRootsCache = { at: 0, roots: [] };
            try {
              getScanRoots(true);
            } catch (_err) {
              // ignore
            }
          }
        }
        ensureDocumentObserver();

        // Debot: 顶栏 + 侧栏战壕（不要等 header 齐了才扫列）。
        if (isDebotTokenPage()) {
          tryPaintDebotTokenHeader("spa-progressive");
          kickEmbeddedTrenchBadges("spa-token-trench");
          pendingLightScan = false;
        }

        // GMGN token: 顶栏 + 侧栏战壕，对齐首页新卡。
        if (isGmgnTokenPage()) {
          tryPaintGmgnTokenHeader("spa-progressive");
          kickEmbeddedTrenchBadges("spa-token-trench");
          pendingLightScan = false;
        }

        // List-return soft burst: Debot denser; GMGN also fastPaint (0.4.44).
        if (listReturn || isSpaListReturnSoft()) {
          try {
            fastPaintListReturnViewport();
          } catch (_err) {
            // ignore
          }
          if (shouldCancelSpaListProgressive()) {
            clearSpaNavScanTimers();
            // GMGN: drop soft early once first screen filled (avoid extra force scans).
            if (isGmgnHost()) {
              spaListReturnUntil = 0;
              spaListReturnCacheOnlyUntil = 0;
            }
            return;
          }
        }

        if (isDebotTokenPage()) {
          if (!hasDebotTokenHeaderBadge()) tryPaintDebotTokenHeader("spa-progressive-later");
          kickEmbeddedTrenchBadges("spa-token-trench-later");
        } else if (isGmgnTokenPage()) {
          if (!hasGmgnTokenHeaderBadge()) tryPaintGmgnTokenHeader("spa-progressive-later");
          kickEmbeddedTrenchBadges("spa-token-trench-later");
        } else if ((listReturn || isSpaListReturnSoft()) && isGmgnHost()) {
          // 0.4.46: pass 0 = fastPaint only (no force scan during host rebuild longtask).
          // Later passes: idle force only if first screen still incomplete.
          if (index === 0) {
            // skip scheduleScan
          } else {
            scheduleScan(0, {
              force: true,
              immediate: false,
              light: false,
              bypassForceGap: true
            });
          }
        } else if (listReturn || isSpaListReturnSoft()) {
          // Debot soft list-return progressive.
          scheduleScan(0, {
            force: true,
            immediate: index === 0,
            light: false,
            bypassForceGap: index === 0
          });
        } else {
          // Cold list / non-return: classic progressive force (first immediate only).
          scheduleScan(0, {
            force: true,
            immediate: index === 0,
            light: false,
            bypassForceGap: index === 0
          });
        }

        // After first paint: cancel pending progressive if already good enough.
        if (index === 0) {
          const checkMs =
            isDebotTokenPage() || isGmgnTokenPage() ? 200 : listReturn ? 120 : 120;
          const checkId = window.setTimeout(() => {
            spaNavScanTimers = spaNavScanTimers.filter((id) => id !== checkId);
            if (shouldCancelSpaProgressive()) clearSpaNavScanTimers();
          }, checkMs);
          spaNavScanTimers.push(checkId);
        }
      }, base + offset);
      spaNavScanTimers.push(timerId);
    });

    // Debot/Gungnir meme→token: arm continuous header watch (DOM often late after SPA).
    if (isDebotTokenPage() && extractTokenFromUrl()) {
      armDebotTokenHeaderWatch();
      armDebotHeaderDomWatch();
    }
  }

  function stopDebotTokenHeaderWatch() {
    if (debotTokenHeaderWatchId) {
      window.clearInterval(debotTokenHeaderWatchId);
      debotTokenHeaderWatchId = null;
    }
    debotTokenHeaderWatchUntil = 0;
  }

  function armDebotTokenHeaderWatch() {
    stopDebotTokenHeaderWatch();
    if (!isDebotTokenPage()) return;
    const urlTok = extractTokenFromUrl();
    if (!urlTok) return; // non-8888/7777 — nothing to paint
    if (!resolveEntry(urlTok)) {
      queueHeaderUrlToken(urlTok);
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
      return;
    }
    debotTokenHeaderWatchUntil = Date.now() + DEBOT_TOKEN_HEADER_WATCH_MS;
    scheduleDebotHeaderRepair("watch-arm", TOKEN_ENTER_PAINT_GRACE_MS);
    debotTokenHeaderWatchId = window.setInterval(() => {
      if (!isExtensionContextValid()) {
        stopDebotTokenHeaderWatch();
        return;
      }
      // Pause while hidden — do NOT stop (resume must continue painting).
      if (!isTabVisible()) return;
      if (!isDebotTokenPage() || Date.now() > debotTokenHeaderWatchUntil) {
        stopDebotTokenHeaderWatch();
        return;
      }
      if (hasDebotTokenHeaderBadge()) {
        stopDebotTokenHeaderWatch();
        return;
      }
      if (!resolveEntry(urlTok)) {
        stopDebotTokenHeaderWatch();
        return;
      }
      tryPaintDebotTokenHeader("watch-tick");
    }, DEBOT_TOKEN_HEADER_TICK_MS);
  }

  function isDebotBadgeBesideCurrentAddress(icon, token) {
    if (!(icon instanceof HTMLElement) || !token) return false;
    try {
      if (isLargeTokenLinkCardNode(icon)) return false;
      const r = icon.getBoundingClientRect();
      if (
        r.width < 2 ||
        r.height < 2 ||
        r.bottom <= 0 ||
        r.top >= Math.min(window.innerHeight, 360)
      ) {
        return false;
      }

      const listCard = icon.closest?.(".MuiCard-root, .MuiPaper-root.MuiCard-root");
      if (listCard) {
        const lr = listCard.getBoundingClientRect();
        if (lr.height >= 120) return false;
      }

      const short = findDebotHeaderShortCaLeaf(token);
      if (short instanceof HTMLElement && short.isConnected) {
        if (
          icon.previousElementSibling === short ||
          short.nextElementSibling === icon ||
          icon.parentElement === short.parentElement
        ) {
          return true;
        }
        const sr = short.getBoundingClientRect();
        if (
          Math.abs(r.top - sr.top) <= 36 &&
          r.left >= sr.left - 12 &&
          r.left <= sr.right + 320
        ) {
          return true;
        }
        return false;
      }

      // Header DOM can appear one frame before the short-CA leaf. Accept only an explicit
      // token-header mount inside the current header, never a generic top-strip badge.
      const mount = icon.closest?.("[data-flap-mount]");
      const kind = mount?.dataset?.flapMount || "";
      if (!/token-header/.test(kind)) return false;
      const header = findDebotTokenHeaderCard();
      return !!(
        header &&
        (header.contains(icon) || header.parentElement?.contains(icon))
      );
    } catch (_err) {
      return false;
    }
  }

  function findDebotHeaderBadgeEl(token) {
    if (!token) return null;
    try {
      const icons = document.querySelectorAll(
        `[${ICON_DATA}="1"][data-fee-token="${token}"]`
      );
      for (let i = 0; i < icons.length; i += 1) {
        const icon = icons[i];
        if (!(icon instanceof HTMLElement) || !icon.isConnected) continue;
        if (!isDebotBadgeBesideCurrentAddress(icon, token)) continue;
        // Upgrade legacy in-page badges so later mutation recovery has an exact signal.
        icon.dataset.feeHeader = "1";
        icon.dataset.feePosMode = "default";
        return icon;
      }
    } catch (_err) {
      return null;
    }
    return null;
  }

  /** Remove only our previous token header after the new address row is confirmed. */
  function removeStaleTokenHeaderBadges(currentToken) {
    if (!currentToken) return;
    if (gmgnHeaderBadgeCache.token && gmgnHeaderBadgeCache.token !== currentToken) {
      gmgnHeaderBadgeCache = { token: "", el: null };
    }
    try {
      document
        .querySelectorAll(`[${ICON_DATA}="1"][data-fee-header="1"]`)
        .forEach((icon) => {
          if (!(icon instanceof HTMLElement)) return;
          if (icon.dataset.feeToken === currentToken) return;
          icon.remove();
        });
    } catch (_err) {
      // Optional UI cleanup must never affect the host route.
    }
  }

  /** True only if badge remains beside the current Debot/Gungnir header address. */
  function hasDebotTokenHeaderBadge() {
    try {
      const urlTok = extractTokenFromUrl();
      if (!urlTok) return false;
      if (
        Date.now() < debotHeaderBadgeOkUntil &&
        debotHeaderBadgeOkEl instanceof HTMLElement &&
        debotHeaderBadgeOkEl.isConnected &&
        debotHeaderBadgeOkEl.dataset.feeToken === urlTok &&
        isDebotBadgeBesideCurrentAddress(debotHeaderBadgeOkEl, urlTok)
      ) {
        return true;
      }
      debotHeaderBadgeOkUntil = 0;
      debotHeaderBadgeOkEl = null;
      const icon = findDebotHeaderBadgeEl(urlTok);
      if (!icon) return false;
      debotHeaderBadgeOkEl = icon;
      debotHeaderBadgeOkUntil = Date.now() + DEBOT_HEADER_BADGE_OK_CACHE_MS;
      finishTokenEnterTransition();
      return true;
    } catch (_err) {
      return false;
    }
  }

  /** 顶栏已经画了 ⏳ / ❓️未 时，brew 或 4444 的底池结果要换上去。已画出的分红不拆。 */
  function debotHeaderPoolBadgeIsStale(icon, ent) {
    if (!(icon instanceof HTMLElement) || !ent || isHostFeeEntryPending(ent)) return false;
    if (
      ent.__poolOnly !== true &&
      ent.platform !== "brew" &&
      ent.platform !== "four_pool"
    ) {
      return false;
    }
    const text = String(icon.textContent || "");
    if (
      icon.dataset.feeLoading === "1" ||
      text.indexOf("未") !== -1 ||
      text.indexOf("待加载") !== -1
    ) {
      return true;
    }
    if (hostFeeAllocationBps(ent) <= 0) return false;
    return !/[💎🎁🔥💧📈🎓💛]/.test(text) && text.indexOf("👨") === -1;
  }

  /**
   * Direct paint path for Debot/Gungnir token header (bypasses candidate starvation).
   * @returns {boolean} true if badge painted or queued with mount ready
   */
  function tryPaintDebotTokenHeader(reason) {
    if (!isDebotTokenPage() || !isExtensionContextValid()) return false;
    const urlTok = resolveUrlFeeToken();
    if (!urlTok) return false;
    if (pageUrlIsRobinhoodToken()) {
      if (!isRhKlineFeeTarget(urlTok)) {
        stripTokenHeaderBadge(urlTok);
        return false;
      }
    } else if (!isFeeTargetToken(urlTok)) {
      stripTokenHeaderBadge(urlTok);
      return false;
    }
    if (hasDebotTokenHeaderBadge()) {
      if (pageUrlIsRobinhoodToken()) {
        const icon = findDebotHeaderBadgeEl(urlTok);
        const ent = resolveEntry(urlTok);
        if (icon && icon.dataset.feeLoading === "1" && (!ent || isFeeLoadingEntry(ent))) {
          stripTokenHeaderBadge(urlTok);
        } else {
          finishTokenEnterTransition();
          return true;
        }
      } else {
        const ent = resolveEntry(urlTok);
        const icon = findDebotHeaderBadgeEl(urlTok);
        if (!debotHeaderPoolBadgeIsStale(icon, ent)) {
          finishTokenEnterTransition();
          return true;
        }
        stripTokenHeaderBadge(urlTok);
        debotHeaderBadgeOkUntil = 0;
        debotHeaderBadgeOkEl = null;
      }
    }

    // Always ensure fee data is requested (js-mcp: SPA token often never hit /modes).
    if (!pageUrlIsRobinhoodToken() && !isHostOnlyPoolAddr(urlTok)) queueToken(urlTok);
    const entry = resolveEntry(urlTok);

    let header = findDebotTokenHeaderCard();
    if (!header) {
      // Logged-in Debot: header chrome denser — use top short leaf as mount host.
      const topShort = findDebotTopShortLeaf(urlTok, document.body);
      if (topShort && !isLargeTokenLinkCardNode(topShort)) {
        header =
          (topShort.parentElement instanceof HTMLElement &&
          topShort.parentElement.parentElement instanceof HTMLElement
            ? topShort.parentElement
            : topShort.parentElement) || topShort;
      }
    }
    if (!(header instanceof HTMLElement)) {
      // No DOM yet — still flush API so entry is ready when header appears.
      recoverStuckBatch(false);
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
      return false;
    }
    // URL can already be /token/ while the clicked war-room row is still mounted.
    // Never reinterpret that outgoing row as the K-line header.
    if (isLargeTokenLinkCardNode(header)) return false;
    removeStaleTokenHeaderBadges(urlTok);

    // RH 无 /modes：没有 host-fee 就不画（含 ⏳）。BSC 才用待加载占位。
    if (!entry) {
      if (pageUrlIsRobinhoodToken() || isHostOnlyPoolAddr(urlTok)) {
        stripTokenHeaderBadge(urlTok);
        return false;
      }
      recoverStuckBatch(false);
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
      try {
        header.dataset[CARD_MARK] = urlTok;
        header.setAttribute(CARD_DATA, urlTok);
      } catch (_errMark) {
        // ignore
      }
      if (renderMode(header, urlTok, FEE_LOADING_ENTRY)) {
        finishTokenEnterTransition();
        return true;
      }
      return false;
    }

    // Prefer the compact short-CA row as card (stable mount for token-header).
    try {
      const short =
        findDebotShortAddressNode(header) ||
        (TARGET_SHORT_TOKEN_RE.test((header.textContent || "").trim()) &&
        (header.textContent || "").trim().length <= 22
          ? header
          : null);
      if (short) {
        const row = findDebotShortAddressRow(header) || short.parentElement || short;
        if (row instanceof HTMLElement) {
          const rr = row.getBoundingClientRect();
          // js-mcp: short leaf ~68px wide; parent row is the mount.
          if (rr.width >= 60 && rr.height >= 12 && rr.height <= 100) header = row;
        }
      }
    } catch (_err) {
      // keep header as-is
    }

    // Mark and paint
    header.dataset[CARD_MARK] = urlTok;
    try {
      header.setAttribute(CARD_DATA, urlTok);
    } catch (_err) {
      // ignore
    }

    // Header always natural mount — strip any absolute styles from prior list-return.
    // Prefer force-append beside short CA (absolute 91,35 on short row = invisible).
    let ok = forceAppendDebotHeaderBadge(header, urlTok, entry);
    if (!ok || !hasDebotTokenHeaderBadge()) {
      ok = renderMode(header, urlTok, entry, { forceRemount: true }) || ok;
      // If renderMode still applied absolute (old card zone miss), rewrite to after short CA.
      if (!hasDebotTokenHeaderBadge() || headerHasAbsoluteHeaderBadge(urlTok)) {
        ok = forceAppendDebotHeaderBadge(header, urlTok, entry) || ok;
      }
    }
    if (ok || hasDebotTokenHeaderBadge()) {
      finishTokenEnterTransition();
      debotHeaderMissStreak = 0;
      debotHeaderMissSince = 0;
      debugInfo("debot:header-paint", {
        reason,
        token: urlTok.slice(0, 12),
        settled: hasDebotTokenHeaderBadge()
      });
    }
    return hasDebotTokenHeaderBadge() || !!ok;
  }

  /** True if a same-token badge near top still has absolute positioning (should not on K-line). */
  function headerHasAbsoluteHeaderBadge(token) {
    if (!token) return false;
    try {
      const icons = document.querySelectorAll(
        `[${ICON_DATA}="1"][data-fee-token="${token}"]`
      );
      for (let i = 0; i < icons.length; i += 1) {
        const icon = icons[i];
        if (icon.dataset.feePosMode === "absolute") {
          const r = icon.getBoundingClientRect();
          if (r.top >= 0 && r.top < 220) return true;
        }
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  /**
   * Find pure short-CA leaf matching token near top of viewport (logged-in Debot header).
   * 0.4.47: delegate to title/ca-text first; optional scope still used for subtree refine.
   */
  function findDebotTopShortLeaf(token, scope) {
    // Global top-band fast path (works even when sidebar precedes header in DOM).
    const globalLeaf = findDebotHeaderShortCaLeaf(token);
    if (globalLeaf) {
      if (!(scope instanceof HTMLElement) || scope.contains(globalLeaf)) return globalLeaf;
    }
    if (!(scope instanceof HTMLElement) || !scope.querySelectorAll) {
      return globalLeaf;
    }
    // Scoped refine inside known header host.
    try {
      const titled = scope.querySelectorAll('[title^="0x"], [title^="0X"], [title*="0x"]');
      for (let i = 0; i < Math.min(titled.length, 20); i += 1) {
        const el = titled[i];
        if (!(el instanceof HTMLElement)) continue;
        const titleTok = normalizeToken(el.getAttribute("title") || "");
        if (token && titleTok && titleTok !== token) continue;
        const leaf =
          Array.from(el.querySelectorAll("div, span")).find((n) => {
            const t = (n.textContent || "").trim();
            return TARGET_SHORT_TOKEN_RE.test(t) && t.length <= 22;
          }) || el;
        const r = leaf.getBoundingClientRect();
        if (
          r.width > 0 &&
          r.height > 0 &&
          r.bottom > 0 &&
          r.top < Math.min(window.innerHeight, 360)
        ) {
          return leaf instanceof HTMLElement ? leaf : el;
        }
      }
      const leaves = scope.querySelectorAll("span, a, div, p, button");
      const max = Math.min(leaves.length, 200);
      for (let i = 0; i < max; i += 1) {
        const el = leaves[i];
        if (!(el instanceof HTMLElement)) continue;
        let t = (el.textContent || "").trim();
        if (t.length > 28 || t.length < 8) continue;
        if (!TARGET_SHORT_TOKEN_RE.test(t)) continue;
        if (el.children && el.children.length > 3) continue;
        if (token && !tokenMatchesShort(token, t.match(SHORT_TOKEN_RE)?.[0] || t)) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.height > 48) continue;
        if (r.bottom <= 0 || r.top >= Math.min(window.innerHeight, 360)) continue;
        return el;
      }
    } catch (_err) {
      // ignore
    }
    return globalLeaf;
  }

  /**
   * Last-resort paint: insert badge after pure short CA leaf in token header.
   * Bypasses metrics/buy mount discovery failures after SPA / login chrome.
   */
  function forceAppendDebotHeaderBadge(header, token, entry) {
    if (!(header instanceof HTMLElement) || !entry || !token) return false;
    try {
      const q = headerPoolQuoteForPaint(token, entry, header);
      const presentation = computeBadgePresentation(entry, q, token);
      const { label } = presentation;
      if (!label) return false;

      const existing = findDebotHeaderBadgeEl(token);
      if (existing) {
        applyBadgeUi(existing, presentation, token);
        existing.dataset.feeHeader = "1";
        existing.dataset.feePosMode = "default";
        debotHeaderBadgeOkEl = existing;
        debotHeaderBadgeOkUntil = Date.now() + DEBOT_HEADER_BADGE_OK_CACHE_MS;
        return true;
      }

      let short =
        findDebotShortAddressNode(header) ||
        findDebotTopShortLeaf(token, header) ||
        findDebotTopShortLeaf(token, document.body);

      const mountRow =
        (short &&
          (findDebotShortAddressRow(short.parentElement || short) ||
            short.parentElement)) ||
        header;
      const anchor = mountRow instanceof HTMLElement ? mountRow : header;

      // Header repair must stay local. removeAllBadgesForCard performs a document-wide
      // orphan pass and becomes quadratic when many cards arrive together.
      const clearLocal = (root) => {
        if (!(root instanceof HTMLElement)) return;
        root.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (n.dataset.feeToken && n.dataset.feeToken !== token) return;
          try {
            n.remove();
          } catch (_err) {
            // ignore
          }
        });
      };
      clearLocal(header);
      if (anchor !== header) clearLocal(anchor);
      // Drop only explicit stale header badges for this token. List-card badges remain.
      try {
        document
          .querySelectorAll(
            `[${ICON_DATA}="1"][data-fee-header="1"][data-fee-token="${token}"]`
          )
          .forEach((n) => {
            try {
              n.remove();
            } catch (_err) {
              // ignore
            }
          });
      } catch (_err) {
        // ignore
      }

      const icon = document.createElement("span");
      icon.dataset[ICON_MARK] = "1";
      icon.dataset.feePosMode = "default";
      icon.dataset.feeHeader = "1";
      applyBadgeUi(icon, presentation, token);

      if (short && short.isConnected) {
        // Place immediately after short CA leaf (user expects badge by address).
        short.insertAdjacentElement("afterend", icon);
      } else {
        anchor.append(icon);
      }
      if (short?.parentElement instanceof HTMLElement) {
        short.parentElement.dataset.flapMount = "token-header";
        short.parentElement.dataset[CARD_MARK] = token;
        try {
          short.parentElement.setAttribute(CARD_DATA, token);
        } catch (_err) {
          // ignore
        }
      }
      anchor.dataset.flapMount = "token-header";
      anchor.dataset[CARD_MARK] = token;
      try {
        anchor.setAttribute(CARD_DATA, token);
      } catch (_err) {
        // ignore
      }
      header.dataset[CARD_MARK] = token;
      try {
        header.setAttribute(CARD_DATA, token);
      } catch (_err) {
        // ignore
      }
      const painted = findDebotHeaderBadgeEl(token);
      if (painted !== icon) return false;
      debotHeaderBadgeOkEl = icon;
      debotHeaderBadgeOkUntil = Date.now() + DEBOT_HEADER_BADGE_OK_CACHE_MS;
      return true;
    } catch (_err) {
      return false;
    }
  }

  function sameObserverRoots(a, b) {
    return (
      a.length === b.length &&
      a.every((root, index) => root === b[index])
    );
  }

  function scheduleGmgnObserverRefresh(delay = 80) {
    if (!isGmgnHost() || gmgnObserverRefreshTimer) return;
    gmgnObserverRefreshTimer = window.setTimeout(() => {
      gmgnObserverRefreshTimer = null;
      if (!isExtensionContextValid() || !isTabVisible() || !isGmgnHost()) return;
      const wasDiscoveryOnly =
        lastObserverRoots.length === 1 &&
        lastObserverRoots[0] === document.documentElement;
      scanRootsCache = { at: 0, roots: [] };
      try {
        const roots = getScanRoots(true);
        const hasSearch = roots.some(
          (root) =>
            root.matches?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR) ||
            root.querySelector?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR)
        );
        if (hasSearch) {
          overlayDetectCache = { at: 0, open: false };
          scheduleGmgnOverlayPaint("fixed-surface-refresh", 0, true);
        } else if (wasDiscoveryOnly && roots.length) {
          scheduleScan(0, { force: false, immediate: false, light: false });
        }
      } catch (_err) {
        ensureDocumentObserver();
      }
    }, Math.max(0, delay));
  }

  function gmgnDiscoveryMutationLooksRelevant(records) {
    const selector =
      `${GMGN_FIXED_TRENCH_ROOT_SELECTOR}, ${GMGN_FIXED_SEARCH_ROOT_SELECTOR}, #token-base-address, [href*="/bsc/token/0x"], [href*="/robinhood/token/0x"]`;
    for (const record of records || []) {
      for (const node of [...(record.addedNodes || []), ...(record.removedNodes || [])]) {
        if (!(node instanceof Element)) continue;
        if (node.matches?.(selector) || node.querySelector?.(selector)) return true;
      }
    }
    return false;
  }

  function scheduleDebotObserverRefresh(delay = 80) {
    if (!isDebotHost() || debotObserverRefreshTimer) return;
    debotObserverRefreshTimer = window.setTimeout(() => {
      debotObserverRefreshTimer = null;
      if (!isExtensionContextValid() || !isTabVisible() || !isDebotHost()) return;
      const wasDiscoveryOnly =
        lastObserverRoots.length === 1 &&
        lastObserverRoots[0] === document.documentElement;
      scanRootsCache = { at: 0, roots: [] };
      try {
        const roots = getScanRoots(true);
        const hasDialog = roots.some(
          (root) =>
            isDialogRoot(root) ||
            root.closest?.(".MuiDialog-root, .MuiModal-root, [role='dialog']")
        );
        if (hasDialog) {
          overlayDetectCache = { at: 0, open: false };
          scheduleGmgnOverlayPaint("debot-surface-refresh", 0, true);
        } else if (wasDiscoveryOnly && roots.length) {
          scheduleScan(0, { force: false, immediate: false, light: false });
        }
      } catch (_err) {
        ensureDocumentObserver();
      }
    }, Math.max(0, delay));
  }

  function debotDiscoveryMutationLooksRelevant(records) {
    const selector =
      ".MuiCard-root, .MuiPaper-root, .MuiDialog-root, .MuiModal-root, a[href*='/token/']";
    for (const record of records || []) {
      for (const node of [...(record.addedNodes || []), ...(record.removedNodes || [])]) {
        if (!(node instanceof Element)) continue;
        if (node.matches?.(selector) || node.querySelector?.(selector)) return true;
      }
    }
    return false;
  }

  /**
   * GMGN observes only fixed badge surfaces. During the short boot gap where no
   * surface exists yet, documentElement is discovery-only and the callback exits
   * before card/text/layout work. Debot keeps its existing document observer.
   */
  function ensureDocumentObserver() {
    try {
      const docEl = document.documentElement;
      if (!docEl) return;
      const scoped = isGmgnHost()
        ? getGmgnFixedSurfaceRoots()
        : isDebotHost()
          ? getDebotFixedSurfaceRoots()
          : [];
      const nextRoots = scoped.length ? scoped : [docEl];
      if (sameObserverRoots(lastObserverRoots, nextRoots)) return;
      mutationObserver.disconnect();
      const observeOptions = scoped.length
        ? {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["href"]
          }
        : { childList: true, subtree: true };
      nextRoots.forEach((root) => {
        mutationObserver.observe(root, observeOptions);
      });
      lastObserverRoots = nextRoots;
    } catch (_err) {
      // ignore
    }
  }

  /** Remove all our badge marks/icons from the document (SPA leave/enter). */
  function resetOurDomMarks() {
    hideFeeTooltip();
    debotHeaderBadgeOkUntil = 0;
    debotHeaderBadgeOkEl = null;
    debotHeaderFindCache = { at: 0, key: "", el: null };
    gmgnHeaderBadgeCache = { token: "", el: null };
    // Drop GMGN Tax mount cache with marks (nodes are gone / recycled).
    gmgnTaxMountCache = new WeakMap();
    badgeForbiddenCache = new WeakMap();
    poolQuoteDomCache = new WeakMap();
    taxDivDomCache = new WeakMap();
    taxBasketDomCache = new WeakMap();
    try {
      document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
        try {
          icon.remove();
        } catch (_err) {
          // ignore
        }
      });
      document.querySelectorAll(`[${CARD_DATA}]`).forEach((card) => {
        if (card instanceof HTMLElement) delete card.dataset[CARD_MARK];
      });
      clearAllCardMarks();
    } catch (_err) {
      // ignore
    }
  }

  /** Soft prune: only disconnected / orphan icons (steady state). */
  function pruneDetachedAndForeignMarks() {
    document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
      if (!(icon instanceof HTMLElement)) return;
      if (!document.contains(icon)) {
        try {
          icon.remove();
        } catch (_err) {
          // ignore
        }
        return;
      }
      const host = icon.closest(`[${CARD_DATA}]`);
      if (!host || !document.contains(host)) {
        try {
          icon.remove();
        } catch (_err2) {
          // ignore
        }
      }
    });
  }

  /**
   * Count our badges tied to this card (descendants + adjacent siblings).
   * >1 means double-badge bug — must remount, never treat as stable.
   */
  function countBadgesNearCard(card, tokenHint) {
    if (!(card instanceof HTMLElement)) return 0;
    const token = tokenHint || card.dataset[CARD_MARK] || "";
    const found = new Set();
    card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => found.add(n));
    for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
      if (
        sib instanceof HTMLElement &&
        (sib.dataset?.[ICON_MARK] === "1" || sib.matches?.(`[${ICON_DATA}="1"]`))
      ) {
        found.add(sib);
      }
    }
    // Parent children with same token near this card (Tax climb mounts).
    const parent = card.parentElement;
    if (parent) {
      Array.from(parent.children).forEach((ch) => {
        if (!(ch instanceof HTMLElement) || ch === card) return;
        if (!ch.matches?.(`[${ICON_DATA}="1"]`) && ch.dataset?.[ICON_MARK] !== "1") return;
        if (token && ch.dataset.feeToken && ch.dataset.feeToken !== token) return;
        try {
          const cr = card.getBoundingClientRect();
          const ir = ch.getBoundingClientRect();
          if (Math.abs(ir.top - cr.top) > cr.height + 12) return;
          if (ir.right < cr.left - 12 || ir.left > cr.right + 12) return;
          found.add(ch);
        } catch (_err) {
          found.add(ch);
        }
      });
    }
    return found.size;
  }

  /** True when card already has exactly one correct badge (no extract needed). */
  function isStablePaintedCard(card, forceRemount) {
    if (forceRemount || !(card instanceof HTMLElement)) return false;
    const marked = card.dataset[CARD_MARK];
    if (!marked) return false;

    // 0.4.43 GMGN: local badge only + dataset signatures — skip parent-rect thrash & textContent.
    if (isGmgnHost()) {
      // 0.5.4: K-line header locked badge is always stable (ignore stray hrefs in header host).
      if (isGmgnHeaderMarkedCard(card) || isGmgnTokenHeaderCard(card)) {
        const locked =
          findLocalBadgeForCard(card, marked) ||
          findGmgnHeaderBadgeEl(marked) ||
          card.querySelector?.(`[${ICON_DATA}="1"][data-fee-header="1"]`);
        if (
          locked instanceof HTMLElement &&
          document.contains(locked) &&
          (!locked.dataset.feeToken || locked.dataset.feeToken === marked)
        ) {
          // ⏳ 占位不算 stable：API 回包后必须能被 post-api paint 换掉
          if (locked.dataset.feeLoading === "1") return false;
          const headerEntry = resolveEntry(marked);
          if (headerEntry && isHostFeeEntryPending(headerEntry)) return false;
          if (headerEntry && hostFeeStillNeedsModes(headerEntry)) return false;
          if (
            headerEntry &&
            isGeniusFeeEntry(headerEntry, marked) &&
            hostFeeAllocationBps(headerEntry) <= 0 &&
            !geniusPlatformOnly(headerEntry)
          ) {
            return false;
          }
          if (headerEntry && isGmgnHostFeeDomMismatch(card, headerEntry)) return false;
          if (headerEntry && isGmgnPoolDomMismatch(card, locked, headerEntry)) return false;
          return true;
        }
      }
      if (countLocalBadgesForCard(card, marked) !== 1) return false;
      const existing = findLocalBadgeForCard(card, marked);
      if (
        !existing ||
        existing.dataset.feeToken !== marked ||
        !document.contains(existing) ||
        !existing.dataset.feeSig
      ) {
        return false;
      }
      if (existing.dataset.feeLoading === "1") return false;
      if (isGmgnTrenchMisplacedBadge(card, existing)) return false;
      if (searchBadgeNeedsRemount(card, existing)) return false;
      const stableEntry = resolveEntry(marked);
      if (stableEntry && isHostFeeEntryPending(stableEntry)) return false;
      if (stableEntry && hostFeeStillNeedsModes(stableEntry)) return false;
      if (stableEntry && isGmgnHostFeeDomMismatch(card, stableEntry)) return false;
      if (stableEntry && isGmgnPoolDomMismatch(card, existing, stableEntry)) return false;
      if (stableEntry && isTrustedStockVault(stableEntry)) {
        const domN = extractBasketSymbolsFromTaxDom(card).length;
        const bagN = normalizeBasketAssets(stableEntry.basket_assets).length;
        if (domN > bagN) return false;
      }
      if (stableEntry) {
        const wantBasket = getBasketAssetsForDisplay(stableEntry).length;
        const haveBasket = Number(existing.dataset.feeBasketCount || 0);
        if (wantBasket !== haveBasket) return false;
      }
      // Text may lag dataset for a frame; prefer sig, fall back to text once.
      if (existing.textContent && existing.textContent !== existing.dataset.feeSig) {
        return false;
      }
      const want = getActiveBadgePosition(card).enabled ? "absolute" : "default";
      const have = existing.dataset.feePosMode || "default";
      if (have !== want) return false;
      if (want === "absolute") {
        const pos = getActiveBadgePosition(card);
        if (
          existing.dataset.feeOx !== String(pos.x) ||
          existing.dataset.feeOy !== String(pos.y)
        ) {
          return false;
        }
      }
      // Virtual list recycle: 行身份 CA 必须与 mark/badge 一致（CA 唯一）.
      // Skip for header (multiple 0x links in ticker/share row).
      if (!(existing.dataset.feeHeader === "1" || isGmgnHeaderMarkedCard(card))) {
        if (!cardStillMatchesToken(card, marked)) return false;
        const hrefTok =
          readHostRowToken(card) || extractCardHrefToken(card);
        // 有实心徽章时：必须能读到行身份，且 fee === marked === live
        if (!hrefTok) return false;
        if (hrefTok !== marked) return false;
        if (existing.dataset.feeToken !== hrefTok) return false;
        if (!TARGET_TOKEN_RE.test(hrefTok) && !isFeeTargetToken(hrefTok, card)) return false;
      }
      if (stableEntry && isGmgnRhTaxKindMismatch(card, stableEntry)) return false;
      if (stableEntry && !isFeeLoadingEntry(stableEntry)) {
        try {
          const q = resolveQuoteSymbol(card, stableEntry);
          const wantLabel = buildDisplayLabel(stableEntry, q, marked);
          if (wantLabel && existing.dataset.feeSig !== wantLabel) return false;
        } catch (_lb) {
          // ignore
        }
      }
      return true;
    }

    // Debot / Gungnir: 对齐 GMGN 本地徽章（卡内 + 相邻兄弟），禁止每轮 parent 几何清点。
    if (countLocalBadgesForCard(card, marked) !== 1) return false;
    const existing = findLocalBadgeForCard(card, marked);
    if (
      !existing ||
      existing.dataset.feeToken !== marked ||
      !document.contains(existing) ||
      !existing.dataset.feeSig
    ) {
      return false;
    }
    if (existing.dataset.feeLoading === "1") return false;
    if (searchBadgeNeedsRemount(card, existing)) return false;
    const debotPending = resolveEntry(marked);
    if (debotPending && isHostFeeEntryPending(debotPending)) return false;
    if (debotPending && hostFeeStillNeedsModes(debotPending)) return false;
    if (
      isDebotHost() &&
      existing.dataset.feeMountSide === "tax-col" &&
      existing.style.position !== "absolute"
    ) {
      return false;
    }
    const want = getActiveBadgePosition(card).enabled ? "absolute" : "default";
    const have = existing.dataset.feePosMode || "default";
    if (have !== want) return false;
    if (want === "absolute") {
      const pos = getActiveBadgePosition(card);
      if (
        existing.dataset.feeOx !== String(pos.x) ||
        existing.dataset.feeOy !== String(pos.y)
      ) {
        return false;
      }
    }
    if (!cardStillMatchesToken(card, marked)) return false;
    const hrefTok = readHostRowToken(card) || extractCardHrefToken(card);
    if (hrefTok) {
      if (hrefTok !== marked) return false;
      if (existing.dataset.feeToken !== hrefTok) return false;
      if (!TARGET_TOKEN_RE.test(hrefTok) && !isFeeTargetToken(hrefTok, card)) return false;
    } else if (existing.dataset.feeToken !== marked) {
      return false;
    }
    const debotEntry = resolveEntry(marked);
    if (debotEntry && !isFeeLoadingEntry(debotEntry)) {
      try {
        const q = resolveQuoteSymbol(card, debotEntry);
        const wantLabel = buildDisplayLabel(debotEntry, q, marked);
        if (wantLabel && existing.dataset.feeSig !== wantLabel) return false;
      } catch (_dlb) {
        // ignore
      }
    }
    return true;
  }

  function scanVisibleCards() {
    const scanStartedAt = performance.now();
    if (shouldDeferGmgnTrenchResizeWork()) return;
    // Also guard idle callbacks that were queued before the click transition was armed.
    if (isTokenEnterTransitionActive()) return;
    if (!tryFinishListReturnTransition("idle-scan")) return;
    if (!persistentCacheReady) {
      scheduleScan(100);
      return;
    }
    if (!isTabVisible()) return;
    // A scan that was queued before a wheel tick may reach its idle callback
    // after scrolling has started. Abort it before any root/card geometry walk.
    if ((isGmgnScrollCooling() || isDebotScrollCooling()) && !isOverlayFast()) return;
    if (!isScanPageAllowed()) {
      // Leave robinhood / 非 BSC clean — 立即卸徽章（勿隔 N 代才清）
      purgeMarksIfChainDisallowed();
      return;
    }

    try {
      if (anyTrenchMarkOn()) paintTrenchCardExtras();
    } catch (_mk) {
      // ignore
    }

    // Detect SPA path changes missed by history hooks (site may capture native history).
    const routeNow = getRouteKey();
    if (routeNow !== lastRouteKey) {
      onSpaRouteChange("path-poll");
      // Let quiet window absorb the rebuild; settle owns progressive scans.
      if (isSpaQuiet()) return;
    }

    recoverStuckBatch();
    scanGeneration += 1;

    // Capture before getCandidateNodes consumes pendingLightScan.
    // Token SPA: header 就绪后才允许 light-scan；侧栏还有未画卡时必须继续扫战壕。
    let lightScan = pendingLightScan;
    if (
      !lightScan &&
      isTokenPageSettledWithBadge() &&
      isTokenDetailRoute() &&
      !(isGmgnTokenPage() && hasUnpaintedGmgnSidebarTargets())
    ) {
      lightScan = true;
    }
    if (isDebotTokenPage() && extractTokenFromUrl() && !hasDebotTokenHeaderBadge()) {
      lightScan = false;
      pendingLightScan = false;
      tryPaintDebotTokenHeader("scan-pre");
    }
    if (isGmgnTokenPage() && resolveUrlFeeToken() && !hasGmgnTokenHeaderBadge()) {
      lightScan = false;
      pendingLightScan = false;
      tryPaintGmgnTokenHeader("scan-pre");
    }
    const listReturnSoft = isSpaListReturnSoft();
    const listReturnCacheOnly = isSpaListReturnCacheOnly();
    const overlayFast = isOverlayFast();
    // Overlay open: cache-first burst before full card loop (0.4.38).
    if (!isGmgnHost() && (overlayFast || quickHasOpenOverlay())) {
      try {
        fastPaintOverlayFromCache();
      } catch (_err) {
        // ignore
      }
    }
    const seenCards = new Set();
    const nodes = siteStrategy.getCandidateNodes();
    let touched = 0;
    let rendered = 0;
    let queued = 0;
    let skippedCached = 0;
    const budget = cardsPerScanBudget();
    // list-return / overlay / GMGN 战壕首页: tight viewport.
    // 0.7.5: GMGN K 线侧栏用 loose，避免下滑已开盘行被 40px pad 饿死。
    // Debot token side boards may use loose.
    const looseView =
      listReturnSoft || overlayFast
        ? false
        : isGmgnHost()
          ? isGmgnTokenPage() || isTokenDetailRoute()
          : lightScan || isTokenDetailRoute();

    // Expensive re-extract cleanup is rare — skip deep cleanup during list-return soft.
    // GMGN: never deep cleanup on return soft / scroll cool (DOM thrash).
    if (
      !listReturnSoft &&
      !(isGmgnHost() && isGmgnScrollCooling()) &&
      scanGeneration % CLEANUP_EVERY_N_SCANS === 0
    ) {
      cleanupMarkedCards({ deep: false });
    }

    // Collect unique visible cards first, then prioritize unpainted (Debot 右列饿死修复).
    // list-return: pair node(href) → quick climb (no Tax climbToCard).
    const allCards = [];
    /** @type {Map<Element, string>} */
    const listReturnTokenHint = new Map();
    for (const node of nodes) {
      if (!isNearViewport(node, looseView)) continue;
      let card;
      let hrefTok = null;
      if (listReturnSoft) {
        // 0.4.39: Tax/short seeds + strategy findCard first (href-only climb was dead).
        const resolved = resolveListReturnSeed(node);
        if (resolved) {
          card = resolved.card;
          hrefTok = resolved.token;
        } else {
          hrefTok = normalizeToken(
            (node.getAttribute && node.getAttribute("href")) || node.href || ""
          );
          card =
            (siteStrategy.findCard && siteStrategy.findCard(node)) ||
            (hrefTok ? quickClimbCardFromTokenLink(node) : null);
        }
      } else {
        card = siteStrategy.findCard(node);
      }
      if (!card || seenCards.has(card) || !isVisible(card)) continue;
      // Reject full-page shells (token SPA leftover / body mark).
      if (card === document.body || card === document.documentElement) continue;
      if (isBadgeMountForbidden(card)) {
        wipeForbiddenMountBadges(card, true);
        continue;
      }
      {
        const cr = card.getBoundingClientRect();
        if (cr.height > window.innerHeight * 0.85 && cr.width > window.innerWidth * 0.85) {
          continue;
        }
      }
      seenCards.add(card);
      allCards.push(card);
      if (hrefTok) listReturnTokenHint.set(card, hrefTok);
    }

    // 0.4.15: keep outermost cards only — nested climbToCard caused 2 badges on 1 visual row.
    // list-return / GMGN viewport-only: skip O(n²) contains (small n; host not nesting).
    const outerCards =
      listReturnSoft || isGmgnHost() || isDebotHost()
        ? allCards
        : allCards.filter((card) => {
            return !allCards.some((other) => other !== card && other.contains(card));
          });

    const needWork = [];
    for (const card of outerCards) {
      // Nested mark cleanup: drop CARD_MARK on discarded inner nodes.
      // (handled by only painting outerCards)
      if (isBadgeMountForbidden(card)) {
        wipeForbiddenMountBadges(card, true);
        continue;
      }

      // ★ 0.6.11：稳定正确卡走 gate 快路径；仅嫌疑卡全量 enforce（防卡顿）
      const idGate = gateCardIdentity(card);
      if (!idGate.allowed) {
        // 非目标 / 无身份：已拆徽章，不入队不绘制
        continue;
      }

      // 0.4.48 Debot absolute: skip nested marked hosts — only outermost paints.
      if (
        !listReturnSoft &&
        getActiveBadgePosition(card).enabled &&
        isNestedFeeCard(card)
      ) {
        removeAllBadgesForCard(card, card.dataset[CARD_MARK] || "");
        try {
          delete card.dataset[CARD_MARK];
          card.removeAttribute(CARD_DATA);
        } catch (_errNest) {
          // ignore
        }
        continue;
      }

      if (!listReturnSoft && isStablePaintedCard(card, false)) {
        // 0.4.10: stale feeSig may keep wrong 🪙BNB after API has 币安人生 — cheap recheck.
        const marked = card.dataset[CARD_MARK];
        const existing = marked ? findLocalBadgeForCard(card, marked) : null;
        const entry = marked ? resolveEntry(marked) : null;
        // 占位 + 已有正式 entry → 必须进 needWork 换真徽章
        if (existing && existing.dataset.feeLoading === "1" && entry) {
          needWork.push(card);
        } else if (
          existing &&
          entry &&
          !isGmgnHost() &&
          poolBadgeNeedsQuoteRefresh(existing, entry, card)
        ) {
          needWork.push(card);
        } else {
          skippedCached += 1;
          // Stable cards do NOT consume budget — left/mid columns must not starve 已开盘.
        }
      } else if (listReturnSoft) {
        // Virtual rows may retain our DOM while React swaps the underlying token.
        // Reuse only when the badge still belongs to the card's live address.
        const existing = card.querySelector(`[${ICON_DATA}="1"]`);
        if (existing) {
          const er = existing.getBoundingClientRect();
          const existingToken = existing.dataset.feeToken || "";
          const liveHref = extractCardHrefToken(card);
          // href 已是新 CA / 非目标：立刻清旧徽章，禁止「先错后对」
          if (
            liveHref &&
            (!isFeeTargetToken(liveHref, card) ||
              (existingToken && liveHref !== existingToken))
          ) {
            clearCardIcon(card);
            needWork.push(card);
            continue;
          }
          const identityOk =
            Boolean(existingToken) && cardStillMatchesToken(card, existingToken);
          // 合法 ⏳：身份仍对且尚无 entry → 保留占位，勿 clear 造成闪烁
          if (
            existing.dataset.feeLoading === "1" &&
            identityOk &&
            !resolveEntry(existingToken)
          ) {
            skippedCached += 1;
            continue;
          }
          // ⏳ 且已有正式 entry → 进 needWork 换成真徽章
          if (existing.dataset.feeLoading === "1" && identityOk && resolveEntry(existingToken)) {
            needWork.push(card);
            continue;
          }
          if (
            er.width >= 2 &&
            er.height >= 2 &&
            existingToken &&
            existing.dataset.feeLoading !== "1" &&
            identityOk
          ) {
            skippedCached += 1;
            continue;
          }
          // 身份对不上或残缺节点 → 拆掉重算
          clearCardIcon(card);
        }
        needWork.push(card);
      } else {
        needWork.push(card);
      }
    }

    // 0.4.21: unpainted first — new 战壕 rows must not starve behind remounts.
    // 0.4.36 list-return: prefer unpainted columns + cache hits (已迁移/右列优先补洞).
    if (listReturnSoft) {
      const colCounts = countVisibleBadgesByColumn();
      needWork.sort((a, b) => {
        const ca = listColumnBucket(a);
        const cb = listColumnBucket(b);
        // Columns with fewer badges first
        const colPri = colCounts[ca] - colCounts[cb];
        if (colPri !== 0) return colPri;
        const ta = listReturnTokenHint.get(a) || a.dataset[CARD_MARK] || "";
        const tb = listReturnTokenHint.get(b) || b.dataset[CARD_MARK] || "";
        const ea = ta && resolveEntry(ta) ? 0 : 1;
        const eb = tb && resolveEntry(tb) ? 0 : 1;
        return ea - eb;
      });
    } else {
      needWork.sort((a, b) => {
        const ab = a.querySelector?.(`[${ICON_DATA}="1"]`) ? 1 : 0;
        const bb = b.querySelector?.(`[${ICON_DATA}="1"]`) ? 1 : 0;
        return ab - bb;
      });
    }

    let truncated = false;
    // GMGN 常态也切片：未画的卡已排在前面，剩下的交给下一轮 idle（截断后 120ms 续扫）。
    const sliceBudgetMs = listReturnSoft
      ? SPA_LIST_RETURN_SLICE_MS
      : isGmgnHost()
        ? GMGN_SCAN_SLICE_MS
        : 0;
    // GMGN 常态按整次扫描计时（收集候选也算），回列表沿用循环内计时。
    const sliceStarted =
      sliceBudgetMs > 0 ? (listReturnSoft ? performance.now() : scanStartedAt) : 0;
    let sliceVisited = 0;
    for (const card of needWork) {
      if (touched >= budget) {
        truncated = true;
        break;
      }
      // Hard time slice — prevent single longtask ~600ms on GMGN return (js-mcp 0.4.31).
      // GMGN 常态至少看完 GMGN_SCAN_SLICE_MIN_CARDS 张，候选收集慢时也有进展。
      if (
        sliceBudgetMs > 0 &&
        (listReturnSoft || sliceVisited >= GMGN_SCAN_SLICE_MIN_CARDS) &&
        performance.now() - sliceStarted > sliceBudgetMs
      ) {
        truncated = true;
        break;
      }
      sliceVisited += 1;

      // 身份 CA 唯一：优先行自身 href，禁止 hint/short 覆盖成别的 CA
      // GMGN：TokenItem href 优先；瞬时无 href 时允许 extractToken（ffff/7777 同权，勿直接 continue 饿死）
      let token = extractCardHrefToken(card);
      if (!token || !isFeeTargetToken(token, card)) {
        if (isGmgnHost()) {
          const rawHref = card.getAttribute?.("href") || "";
          if (rawHref && rawHref.indexOf("/token/") !== -1) {
            const any = extractAnyToken(rawHref);
            if (any && !isFeeTargetToken(any, card)) {
              // 4444 等非目标：拆残留 7777 徽章
              wipeNonTargetCardBadges(card, any);
              continue;
            }
            if (any && isFeeTargetToken(any, card)) {
              token = any;
            }
          }
          if (!token || !isFeeTargetToken(token, card)) {
            // 回退 extract（仍受 identityTokenFromValue 禁社交链接约束）
            const fb = siteStrategy.extractToken(card);
            if (fb && isFeeTargetToken(fb, card)) {
              token = fb;
            } else {
              if (!listReturnSoft && !token) clearCardIcon(card);
              if (!token || !isFeeTargetToken(token, card)) continue;
            }
          }
        } else {
          token = siteStrategy.extractToken(card);
        }
      }
      // hint 仅当与身份一致时可用
      const hint = listReturnTokenHint.get(card);
      if (hint && token && hint !== token) {
        // ignore stale hint
      } else if (!token && hint && TARGET_TOKEN_RE.test(hint) && !isGmgnHost()) {
        token = hint;
      }
      if (!token) {
        // 非目标 CA（4444 等，ffff 是目标）：始终拆徽章，即使 soft 路径
        const idCa = extractCardHrefToken(card);
        if (idCa && !isFeeTargetToken(idCa, card)) {
          wipeNonTargetCardBadges(card, idCa);
          continue;
        }
        // 0.5.3: never wipe GMGN K-line header mark on transient extract miss
        // (was flash-then-gone: tryPaint mounts → scan extractToken fails → clear).
        if (!listReturnSoft && !(isGmgnHost() && isGmgnHeaderMarkedCard(card))) {
          clearCardIcon(card);
        }
        continue;
      }
      // 再强制一次：token 必须等于行 CA；并拆 feeToken≠token 的旧徽章
      const liveId = extractCardHrefToken(card);
      if (liveId && liveId !== token) {
        enforceIdentityOnCard(card);
        continue;
      }
      try {
        const stale = card.querySelector?.(`[${ICON_DATA}="1"]`);
        if (
          stale instanceof HTMLElement &&
          stale.dataset.feeToken &&
          stale.dataset.feeToken !== token
        ) {
          removeAllBadgesForCard(card, stale.dataset.feeToken);
        }
      } catch (_stale) {
        // ignore
      }

      // Cache-only wave: skip cards without in-memory fee (paint later idle slices).
      const entryEarly = resolveEntry(token);
      if (listReturnCacheOnly && !entryEarly) {
        continue;
      }

      card.dataset[CARD_MARK] = token;
      touched += 1;

      const entry = entryEarly || resolveEntry(token);
      if (entry) {
        // list-return fast paint (no Tax search / no multi-badge geometry).
        if (listReturnSoft) {
          if (paintListCardFromCacheFast(card, token, entry)) {
            rendered += 1;
            continue;
          }
        }
        // Doubles always remount (isStable may have been false but fast path still ran).
        // GMGN: local count only — full parent-rect walk is Debot double-badge path.
        if (
          !listReturnSoft &&
          (isGmgnHost()
            ? countLocalBadgesForCard(card, token) > 1
            : countBadgesNearCard(card, token) > 1)
        ) {
          renderMode(card, token, entry, { forceRemount: true });
          rendered += 1;
          continue;
        }
        // Fast path: badge already correct — zero layout remount.
        const existing = card.querySelector(`[${ICON_DATA}="1"]`);
        if (
          existing &&
          document.contains(existing) &&
          existing.dataset.feeToken === token
        ) {
          if (
            isGmgnTrenchMisplacedBadge(card, existing) ||
            searchBadgeNeedsRemount(card, existing)
          ) {
            renderMode(card, token, entry, { forceRemount: true });
            rendered += 1;
            continue;
          }
          // 正式数据已到：立刻把 ⏳待加载 换成真徽章
          if (existing.dataset.feeLoading === "1") {
            renderMode(card, token, entry, { forceRemount: false });
            rendered += 1;
            continue;
          }
          const taxKindMismatch = isGmgnRhTaxKindMismatch(card, entry);
          if (taxKindMismatch) requestRhFeeFiberRetry(token);
          // 必须用当前 entry 重算 label；禁止仅凭 feeSig 自洽就跳过（会卡在旧/错徽章）
          const quoteSymbol = resolveQuoteSymbol(card, entry);
          const presentation = computeBadgePresentation(entry, quoteSymbol, token);
          const { label, className, basketCount } = presentation;
          if (
            !taxKindMismatch &&
            label &&
            existing.dataset.feeSig === label &&
            existing.textContent === existing.dataset.feeSig &&
            String(existing.dataset.feeBasketCount || "0") === String(basketCount || 0)
          ) {
            // Keep absolute coords in sync; mode mismatch → fall through to remount.
            const pos = getActiveBadgePosition(card);
            const want = pos.enabled ? "absolute" : "default";
            const have = existing.dataset.feePosMode || "default";
            if (have === want) {
              if (
                pos.enabled &&
                (existing.dataset.feeOx !== String(pos.x) ||
                  existing.dataset.feeOy !== String(pos.y))
              ) {
                applyAbsoluteBadgeStyles(existing, pos.x, pos.y);
              }
              skippedCached += 1;
              rendered += 1;
              continue;
            }
          }
          const textEl = existing.querySelector(".gmgn-fee-mode-icon__text");
          const shown = textEl ? textEl.textContent : existing.textContent;
          const countEl = existing.querySelector(".gmgn-fee-mode-icon__count");
          const haveCount = countEl ? countEl.textContent || "" : "";
          const wantCount = (basketCount || 0) >= 3 ? String(basketCount) : "";
          const wantClick = isOpenTaxinfoEnabled();
          const wantClass = wantClick
            ? `${className} gmgn-fee-mode-icon--clickable`.trim()
            : className;
          if (
            !taxKindMismatch &&
            label &&
            shown === label &&
            existing.className === wantClass &&
            (existing.dataset.feeOpenTaxinfo === "1") === wantClick &&
            haveCount === wantCount
          ) {
            existing.dataset.feeSig = label;
            const pos = getActiveBadgePosition(card);
            if (pos.enabled) applyAbsoluteBadgeStyles(existing, pos.x, pos.y);
            else syncBadgeDragCursor(existing);
            skippedCached += 1;
            rendered += 1;
            continue;
          }
          if (label) {
            applyBadgeUi(existing, presentation, token);
            const pos = getActiveBadgePosition(card);
            if (pos.enabled) applyAbsoluteBadgeStyles(existing, pos.x, pos.y);
            else syncBadgeDragCursor(existing);
            skippedCached += 1;
            rendered += 1;
            continue;
          }
        }
        if (badgeNeedsUpdate(card, token, entry)) {
          renderMode(card, token, entry);
        }
        rendered += 1;
      } else {
        // 无缓存：先画固定「⏳待加载」，再入队 /modes（GMGN + Debot 一致）
        queued += 1;
        if (!listReturnCacheOnly) {
          if (paintLoadingBadgeAndQueue(card, token)) {
            rendered += 1;
          }
        } else {
          scheduleIncompleteModes(token);
        }
      }
    }

    // Always continue when work remains (not only SPA) — covers Debot 3-col first paint.
    // 0.4.21: keep light mode on token settled pages so chart full-scan stays off.
    // 0.7.5: GMGN K 线 settled 时禁止因 truncated 强制 light——light root 不扫三列战壕，
    // 会形成「有洞 → light 续扫 → 仍不扫侧栏 → 几十秒无徽章」。
    if (truncated) {
      const tokenTrenchNeedsFull =
        isGmgnHost() && (isGmgnTokenPage() || isTokenDetailRoute());
      const keepLight =
        !tokenTrenchNeedsFull &&
        (lightScan ||
          overlayFast ||
          isTokenPageSettledWithBadge() ||
          quickHasOpenOverlay());
      // list-return: yield to site paint (immediate:false) — 0.4.32 kill stacked longtasks.
      // 0.4.45 GMGN: short delay + stop if first screen already enough (avoid 2s@6 badges).
      if (listReturnSoft && !overlayFast) {
        if (isGmgnHost() && shouldCancelSpaListProgressive()) {
          // First screen good — drop soft window so we do not keep force-scanning.
          spaListReturnUntil = 0;
          spaListReturnCacheOnlyUntil = 0;
        } else {
          scheduleScan(listReturnCacheOnly ? 12 : isGmgnHost() ? 20 : 32, {
            force: true,
            immediate: isGmgnHost(),
            light: false,
            bypassForceGap: true
          });
        }
      } else if (overlayFast) {
        scheduleScan(40, {
          force: true,
          immediate: true,
          light: true,
          bypassForceGap: true
        });
      } else if (isGmgnHost()) {
        if (queued > 0 && requestQueue.size > 0 && !batchActive) {
          maybeFlushRequestQueue("scan-truncated");
        }
        // Steady GMGN: never immediate force storm — idle slice only.
        // token 侧栏截断：light:false + 稍后视口快补
        scheduleScan(120, {
          force: false,
          immediate: false,
          light: keepLight
        });
      } else {
        // Debot/Gungnir used to force an immediate full scan every 60ms while truncated.
        // The scan's own badge mutations retriggered the document observer and starved UI.
        scheduleScan(120, { force: false, immediate: false, light: keepLight });
      }
    } else if (queued > 0 && requestQueue.size > 0 && !batchActive && !batchTimer) {
      maybeFlushRequestQueue("scan-done");
    }

    // 0.4.51: always per-card double-badge cleanup (GMGN+Debot).
    // Never collapse same feeToken across different cards (三栏同 CA).
    if (!listReturnSoft) {
      dedupeBadgesPerCardOnly(outerCards);
    } else if (isGmgnHost() || isDebotHost()) {
      // Soft return still risks double mount on one card after forceAppend/Tax.
      dedupeBadgesPerCardOnly(outerCards);
    }

    // 视口未画 7777/8888/ffff 快补（ffff 与 7777 同权，不被 12 卡 budget 饿死数秒）
    try {
      paintUnpaintedTargetViewportQuick(truncated ? "scan-trunc" : "scan-end");
    } catch (_vp) {
      // ignore
    }

    // 0.6.5 / 0.7.1: 每扫必跑轻量 href 校验 — 拆 4444/非目标行残留、fee≠href（不依赖候选集）
    scrubBadgesToHostHref();
    scrubIdentityMismatchedBadges();

    // Tax-recv hide: re-apply after list paint (map from page-hook; no extra HTTP).
    if (taxRecvHidePrefs.enabled || taxRecvMap.size > 0) {
      scheduleTaxRecvHideApply(listReturnSoft ? 50 : 120);
    }

    debugInfo("scan", {
      site: siteStrategy.name,
      candidates: nodes.length,
      cards: outerCards.length,
      nestedDropped: allCards.length - outerCards.length,
      needWork: needWork.length,
      touched,
      rendered,
      queued,
      skippedCached,
      budget,
      truncated,
      spaQuiet: isSpaQuiet(),
      queueSize: requestQueue.size,
      batchActive
    });
  }

  function badgeDedupeScore(el) {
    let s = 0;
    if (el?.dataset?.feeHeader === "1") s += 100;
    if (el.dataset.feePosMode === "absolute") s += 4;
    if (el.closest?.(`[${CARD_DATA}]`)) s += 2;
    if (el.isConnected) s += 1;
    return s;
  }

  function keepBestBadgeOnly(icons) {
    if (!icons || icons.length <= 1) return;
    // Prefer locked header badge over anything else.
    icons.sort((a, b) => {
      const ha = a?.dataset?.feeHeader === "1" ? 100 : 0;
      const hb = b?.dataset?.feeHeader === "1" ? 100 : 0;
      if (hb !== ha) return hb - ha;
      return badgeDedupeScore(b) - badgeDedupeScore(a);
    });
    for (let i = 1; i < icons.length; i += 1) {
      if (isGmgnLockedHeaderBadge(icons[i])) continue;
      try {
        icons[i].remove();
      } catch (_err) {
        // ignore
      }
    }
  }

  /**
   * 0.4.51: at most one badge per card element.
   * Same CA on other cards is untouched (GMGN 三列 / Debot 三栏).
   * Also collapses true double-mount: card-local icons + adjacent siblings of that card.
   */
  function dedupeBadgesPerCardOnly(cards) {
    const list =
      cards && cards.length
        ? cards
        : Array.from(document.querySelectorAll(`[${CARD_DATA}]`));
    list.forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      const token = card.dataset[CARD_MARK] || card.getAttribute(CARD_DATA) || "";
      /** @type {HTMLElement[]} */
      const icons = [];
      try {
        card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          if (token && n.dataset.feeToken && n.dataset.feeToken !== token) return;
          icons.push(n);
        });
      } catch (_err) {
        // ignore
      }
      for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
        if (!(sib instanceof HTMLElement)) continue;
        if (sib.dataset?.[ICON_MARK] !== "1" && !sib.matches?.(`[${ICON_DATA}="1"]`)) {
          continue;
        }
        if (token && sib.dataset.feeToken && sib.dataset.feeToken !== token) continue;
        if (!icons.includes(sib)) icons.push(sib);
      }
      // Parent children stacked on this card only (geometry) — not other columns.
      const parent = card.parentElement;
      if (parent && icons.length <= 1) {
        Array.from(parent.children).forEach((ch) => {
          if (!(ch instanceof HTMLElement) || ch === card) return;
          if (ch.dataset?.[ICON_MARK] !== "1" && ch.getAttribute?.(ICON_DATA) !== "1") {
            return;
          }
          if (token && ch.dataset.feeToken && ch.dataset.feeToken !== token) return;
          if (icons.includes(ch)) return;
          try {
            const cr = card.getBoundingClientRect();
            const ir = ch.getBoundingClientRect();
            if (Math.abs(ir.top - cr.top) > cr.height + 8) return;
            if (ir.right < cr.left - 8 || ir.left > cr.right + 8) return;
            icons.push(ch);
          } catch (_err) {
            // ignore
          }
        });
      }
      keepBestBadgeOnly(icons);
    });
  }

  /**
   * Keep at most one badge per marked card (or per visual host).
   * Same feeToken on DIFFERENT cards (新创建/即将打满/已开盘) must all remain.
   * Only collapses true double-mount on the same card / same pixel stack.
   */
  function dedupeBadgesByToken() {
    /** @type {Map<Element, HTMLElement[]>} */
    const byCard = new Map();
    /** @type {HTMLElement[]} */
    const orphans = [];

    document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
      if (!(icon instanceof HTMLElement)) return;
      if (!icon.dataset.feeToken) {
        try {
          icon.remove();
        } catch (_err) {
          // ignore
        }
        return;
      }
      let host = icon.closest?.(`[${CARD_DATA}]`);
      if (!(host instanceof HTMLElement)) {
        const next = icon.nextElementSibling;
        const prev = icon.previousElementSibling;
        if (next instanceof HTMLElement && next.dataset?.[CARD_MARK]) host = next;
        else if (prev instanceof HTMLElement && prev.dataset?.[CARD_MARK]) host = prev;
      }
      if (host instanceof HTMLElement) {
        if (!byCard.has(host)) byCard.set(host, []);
        byCard.get(host).push(icon);
      } else {
        orphans.push(icon);
      }
    });

    byCard.forEach((icons) => keepBestBadgeOnly(icons));

    // Orphans (no card host): only merge true overlaps (same token + same screen cell).
    // Geometry in key prevents wiping another column's same-CA orphan.
    /** @type {Map<string, HTMLElement[]>} */
    const orphanCells = new Map();
    orphans.forEach((icon) => {
      let key = icon.dataset.feeToken || "";
      try {
        const r = icon.getBoundingClientRect();
        key = `${key}|${Math.round(r.top / 10)}|${Math.round(r.left / 10)}`;
      } catch (_err) {
        // If no geometry, isolate by object identity-ish left unknown — skip merge.
        key = `${key}|id:${iconsIdentity(icon)}`;
      }
      if (!orphanCells.has(key)) orphanCells.set(key, []);
      orphanCells.get(key).push(icon);
    });
    orphanCells.forEach((icons) => keepBestBadgeOnly(icons));
  }

  function iconsIdentity(el) {
    try {
      return String(el.dataset.feeSig || el.textContent || "").slice(0, 24);
    } catch (_err) {
      return "x";
    }
  }

  function isPipelineStuck(now, ageMs) {
    if (
      batchActive &&
      (ageMs >= RESUME_FORCE_MIN_AGE_MS || ageMs >= BATCH_STUCK_MS || !batchStartedAt)
    ) {
      return true;
    }
    if (
      hotLaneActive &&
      hotLaneStartedAt &&
      now - hotLaneStartedAt >= RESUME_FORCE_MIN_AGE_MS
    ) {
      return true;
    }
    if (scanScheduled && scanTimerIds.length === 0) return true;
    if (consecutiveFails > 0 && (batchActive || activeBatchTokens.length > 0)) {
      return true;
    }
    return false;
  }

  function softResumeLongHidden(now, ageMs) {
    if (
      batchActive &&
      (ageMs >= RESUME_FORCE_MIN_AGE_MS || ageMs >= BATCH_STUCK_MS || !batchStartedAt)
    ) {
      recoverStuckBatch(true, "resume-long-hidden-soft");
    }
    if (
      hotLaneActive &&
      hotLaneStartedAt &&
      now - hotLaneStartedAt >= RESUME_FORCE_MIN_AGE_MS
    ) {
      resetHotLane("resume-long-hidden-soft", true);
    }
    if (scanScheduled && scanTimerIds.length === 0) scanScheduled = false;
    debugInfo("tab:resume-soft", {
      queueSize: requestQueue.size,
      batchActive,
      batchAgeMs: ageMs || null
    });
  }

  /**
   * Full pipeline revive after long tab freeze.
   * batchActive zombies prevent scheduleBatchFlush → new tokens never show (user: must refresh).
   * Idle / queue-only resumes log as info (not warn) to avoid Chrome "Errors" spam.
   */
  function hardResetPipeline(reason, options = {}) {
    const noisy = options.noisy === true;
    const requeue = activeBatchTokens.slice();
    const payload = {
      reason,
      batchActive,
      batchAgeMs: batchStartedAt ? Date.now() - batchStartedAt : 0,
      queueSize: requestQueue.size,
      requeue: requeue.length,
      consecutiveFails
    };
    const stuck = batchActive || requeue.length > 0 || consecutiveFails > 0;
    if (noisy && stuck) {
      debugWarn("pipeline:hard-reset", payload);
    } else {
      debugInfo("pipeline:hard-reset", payload);
    }

    batchGeneration += 1;
    abortActiveRequest(reason);
    resetHotLane(reason, true);
    activeBatchTokens.forEach((token) => requestQueue.add(token));
    activeBatchTokens = [];
    batchActive = false;
    batchStartedAt = 0;
    consecutiveFails = 0;

    if (batchTimer) {
      window.clearTimeout(batchTimer);
      batchTimer = null;
    }
    incompleteModesTimers.forEach((id) => {
      try {
        window.clearTimeout(id);
      } catch (_tm) {
        // ignore
      }
    });
    incompleteModesTimers.clear();
    scanTimerIds.forEach((id) => window.clearTimeout(id));
    scanTimerIds = [];
    scanScheduled = false;
    lastScanAt = 0;
    clearSpaNavScanTimers();
    spaDomDirty = false;

    // MutationObserver can go silent after SPA document swaps / freeze.
    try {
      scanRootsCache = { at: 0, roots: [] };
      gmgnSteadyRoundRobinRow = 0;
      if (typeof mutationObserver !== "undefined" && mutationObserver) {
        rebindMutationObserver();
      }
    } catch (_err) {
      // ignore
    }
  }

  function startPipelineWatchdog() {
    if (pipelineWatchdogId) return;
    pipelineWatchdogId = window.setInterval(() => {
      if (!isExtensionContextValid()) return;
      if (!isTabVisible()) return;

      let unhealthy = false;

      // Heal stuck batch without waiting for user resume.
      if (batchActive) {
        const ageMs = batchStartedAt ? Date.now() - batchStartedAt : BATCH_STUCK_MS + 1;
        if (ageMs >= BATCH_STUCK_MS || !batchStartedAt) {
          recoverStuckBatch(true, "watchdog-batch");
          unhealthy = true;
        }
      }
      // 0.7.57: heal stuck hot lane the same way (requeue its tokens).
      if (hotLaneActive) {
        const hotAgeMs = hotLaneStartedAt
          ? Date.now() - hotLaneStartedAt
          : BATCH_STUCK_MS + 1;
        if (hotAgeMs >= BATCH_STUCK_MS) {
          resetHotLane("watchdog-hot-lane", true);
          unhealthy = true;
        }
      }

      // Queue has work but nothing is pumping.
      if (!batchActive && requestQueue.size > 0 && !batchTimer) {
        scheduleBatchFlush({ immediate: true });
        unhealthy = true;
      }

      // scanScheduled lock with no timer = dead
      if (scanScheduled && scanTimerIds.length === 0) {
        scanScheduled = false;
        unhealthy = true;
      }

      // 0.4.0 bug: force full XPath scan every 12s → 用户反馈「超级卡」. Only scan when unhealthy.
      if (unhealthy) {
        scheduleScan(0, { force: true, immediate: true });
      }
    }, PIPELINE_WATCHDOG_MS);
  }

  /**
   * Tab left in background freezes timers/fetch; coming back must unstick pipeline
   * and repaint without requiring a full page reload.
   *
   * 0.4.5: short blur / focus / popup open must NOT force-remount every badge
   * (that was the main jank vs 0.3.4). Heavy path only after long hidden.
   */
  function onTabResume(reason) {
    if (!isExtensionContextValid() || !isTabVisible()) return;
    const now = Date.now();
    // Debounce focus+visibility double fire (short).
    if (now - lastResumeAt < 600) return;
    lastResumeAt = now;

    const hiddenMs = hiddenSinceMs > 0 ? now - hiddenSinceMs : 0;
    const inferredHidden = hiddenMs > 0 ? hiddenMs : 0;
    hiddenSinceMs = 0;
    const ageMs = batchStartedAt ? now - batchStartedAt : 0;
    const longHidden = inferredHidden >= RESUME_LONG_HIDDEN_MS;
    const pipelineStuck = isPipelineStuck(now, ageMs);

    debugInfo("tab:resume", {
      reason,
      queued: requestQueue.size,
      batchActive,
      batchAgeMs: ageMs || null,
      hiddenMs: inferredHidden || null,
      longHidden,
      pipelineStuck
    });

    startPipelineWatchdog();

    // Short blur / mere focus: heal stuck batch only; soft one scan. No remount storm.
    if (!longHidden) {
      if (
        batchActive &&
        (ageMs >= RESUME_FORCE_MIN_AGE_MS || ageMs >= BATCH_STUCK_MS || !batchStartedAt)
      ) {
        recoverStuckBatch(true, "resume-old-batch");
      }
      // 0.7.57: 冻结期间挂起的热通道请求同样按龄回收。
      if (
        hotLaneActive &&
        hotLaneStartedAt &&
        now - hotLaneStartedAt >= RESUME_FORCE_MIN_AGE_MS
      ) {
        resetHotLane("resume-old-hot-lane", true);
      }
      if (scanScheduled && scanTimerIds.length === 0) scanScheduled = false;
      if (requestQueue.size > 0) scheduleBatchFlush({ immediate: true });
      // focus alone (extension popup / DevTools) → skip; visibility short return → soft scan
      if (reason !== "focus") {
        scheduleScan(80, { force: false, immediate: false });
      }
      return;
    }

    // Long freeze: hard-reset only when batch/scan truly stuck; queue backlog → soft path.
    if (pipelineStuck && now - lastHardResetAt >= HARD_RESET_RESUME_GAP_MS) {
      hardResetPipeline("resume-long-hidden", { noisy: true });
      lastHardResetAt = now;
    } else {
      softResumeLongHidden(now, ageMs);
    }
    if (requestQueue.size > 0) scheduleBatchFlush({ immediate: true });
    if (reason !== "focus") {
      scheduleScan(120, { force: false, immediate: false });
    }
  }

  function abortActiveRequest(reason) {
    if (!activeAbortController) return;
    try {
      activeAbortController.abort(reason || "aborted");
    } catch (_err) {
      // ignore
    }
    activeAbortController = null;
  }

  function recoverStuckBatch(force = false, reason = "timeout") {
    if (!batchActive) return;
    const ageMs = batchStartedAt ? Date.now() - batchStartedAt : 0;
    // Treat missing startedAt as already stuck.
    if (!force && batchStartedAt && ageMs < BATCH_STUCK_MS) return;
    if (!force && !batchStartedAt) {
      // fall through
    }
    // Prefer quiet log for forced recover; warn only for true long stuck.
    const payload = {
      force,
      reason,
      ageMs: ageMs || null,
      requeue: activeBatchTokens.length
    };
    if (force && ageMs < BATCH_STUCK_MS) {
      debugInfo("batch:recover-stuck", payload);
    } else {
      debugWarn("batch:recover-stuck", payload);
    }
    // Bump generation first so in-flight catch/finally ignore stale completion.
    batchGeneration += 1;
    abortActiveRequest(reason);
    // Tokens already removed from queue for this batch — put them back.
    activeBatchTokens.forEach((token) => requestQueue.add(token));
    activeBatchTokens = [];
    batchActive = false;
    batchStartedAt = 0;
  }

  function isAbortError(error) {
    if (!error) return false;
    if (error.name === "AbortError") return true;
    const message = String(error.message || error || "");
    return /aborted|AbortError/i.test(message);
  }

  function isTransientNetworkError(error) {
    if (isAbortError(error)) return true;
    const message = String(error?.message || error || "");
    return /Failed to fetch|NetworkError|network error|Load failed|fetch/i.test(message);
  }

  function nextRetryDelayMs() {
    const exp = Math.min(consecutiveFails, 4);
    return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** exp);
  }

  /**
   * js-mcp research (GMGN home / Debot meme):
   * - GMGN: ~3 columns `flex flex-col flex-1 … overflow-hidden`, ~13 short CAs each;
   *   full CA mostly in `a[href*='0x…7777|8888']` (~40–50 hrefs). Prefer href, skip body XPath.
   * - Debot: 3× `MuiCard-root` (新创建/即将打满/已迁移) ~9 shorts each; observe cards not whole app.
   */
  function getGmgnFixedSurfaceRoots() {
    if (!isGmgnHost() || !document.querySelectorAll) return [];
    const roots = [];
    const push = (el) => {
      if (!(el instanceof HTMLElement) || !el.isConnected || roots.includes(el)) return;
      if (roots.some((root) => root.contains(el))) return;
      for (let i = roots.length - 1; i >= 0; i -= 1) {
        if (el.contains(roots[i])) roots.splice(i, 1);
      }
      roots.push(el);
    };
    const addTrenchRoot = (el) => {
      if (!(el instanceof HTMLElement)) return;
      if (isGmgnSideDockPanel(el) || isGmgnWalletTrackPanel(el) || isGmgnFavoritesPanel(el)) return;
      try {
        if (
          !el.querySelector?.(
            '[href*="/bsc/token/"], [href*="/robinhood/token/"]'
          )
        ) {
          return;
        }
      } catch (_noFeeHref) {
        return;
      }
      const r = el.getBoundingClientRect();
      if (
        r.width < 180 ||
        r.height < 120 ||
        r.bottom <= -GMGN_TOKEN_TRENCH_VIEWPORT_PAD_TOP ||
        r.top >= window.innerHeight + GMGN_TOKEN_TRENCH_VIEWPORT_PAD_Y
      ) {
        return;
      }
      push(el);
    };

    const exactTrenches = Array.from(
      document.querySelectorAll(GMGN_FIXED_TRENCH_ROOT_SELECTOR)
    );
    exactTrenches.forEach(addTrenchRoot);
    // PumpSub 已在 DOM 但虚拟列表还没 href 时，仍观察列根，禁止退回 documentElement 吃图表。
    if (!roots.length && exactTrenches.length) {
      exactTrenches.forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        if (isGmgnSideDockPanel(el) || isGmgnWalletTrackPanel(el) || isGmgnFavoritesPanel(el)) return;
        push(el);
      });
    }

    // Compatibility fallback only when neither stable PumpSubX variant is present.
    if (!exactTrenches.length) {
      const fallback = [];
      document.querySelectorAll(GMGN_TRENCH_ROOT_SELECTOR).forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        const r = el.getBoundingClientRect();
        if (r.width >= 180 && r.height >= 160) {
          fallback.push({ el, area: r.width * r.height });
        }
      });
      fallback.sort((a, b) => b.area - a.area);
      fallback.slice(0, isGmgnTokenPage() ? 4 : 3).forEach(({ el }) => addTrenchRoot(el));
    }

    const exactSearch = Array.from(
      document.querySelectorAll(GMGN_FIXED_SEARCH_ROOT_SELECTOR)
    ).find((el) => {
      if (
        !(el instanceof HTMLElement) ||
        isExplicitlyHiddenOverlay(el) ||
        isGmgnSideDockPanel(el) ||
        isGmgnWalletTrackPanel(el) ||
        isGmgnFavoritesPanel(el)
      ) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 260 && r.height >= 100 && r.bottom > 0 && r.top < window.innerHeight;
    });
    if (exactSearch instanceof HTMLElement) {
      push(exactSearch);
    } else {
      const searchPanel = findGmgnSearchPanelRoot();
      if (
        searchPanel instanceof HTMLElement &&
        !isExplicitlyHiddenOverlay(searchPanel) &&
        !isGmgnSideDockPanel(searchPanel) &&
        !isGmgnWalletTrackPanel(searchPanel) &&
        !isGmgnFavoritesPanel(searchPanel)
      ) {
        push(searchPanel);
      }
    }

    if (isGmgnTokenPage()) {
      const address = document.querySelector("#token-base-address");
      if (address instanceof HTMLElement) {
        push(address.parentElement instanceof HTMLElement ? address.parentElement : address);
      }
    }
    return roots.slice(0, 8);
  }

  /**
   * Debot 固定表面：三列 MuiPaper + 开着的搜索 Dialog。
   * 用来 scoped observer / 扫根，避免 documentElement 吃到行情/侧栏/图表。
   */
  function getDebotFixedSurfaceRoots() {
    if (!isDebotHost() || !document.querySelectorAll) return [];
    const roots = [];
    const push = (el) => {
      if (!(el instanceof HTMLElement) || !el.isConnected || roots.includes(el)) return;
      if (roots.some((root) => root.contains(el))) return;
      for (let i = roots.length - 1; i >= 0; i -= 1) {
        if (el.contains(roots[i])) roots.splice(i, 1);
      }
      roots.push(el);
    };
    if (isDebotTokenPage()) {
      const header = findDebotTokenHeaderCard();
      if (header instanceof HTMLElement) push(header);
      document.querySelectorAll(".MuiCard-root, div.MuiPaper-root.MuiCard-root").forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        if (isDebotSideRailCard(el)) return;
        const r = el.getBoundingClientRect();
        if (
          r.width >= 200 &&
          r.height >= 160 &&
          r.bottom > 0 &&
          r.top < window.innerHeight
        ) {
          push(el);
        }
      });
    } else {
      document.querySelectorAll(".MuiCard-root, div.MuiPaper-root.MuiCard-root").forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        if (isDebotSideRailCard(el)) return;
        const r = el.getBoundingClientRect();
        if (
          r.width >= 240 &&
          r.width <= 820 &&
          r.height >= 240 &&
          r.left >= 240 &&
          r.top < window.innerHeight
        ) {
          push(el);
        }
      });
    }
    collectOpenDialogRoots(roots);
    return roots.slice(0, 6);
  }

  function getScanRoots(forceRefresh = false) {
    const now = Date.now();
    // Dialog just opened: don't wait for roots TTL (search modal must appear in same second).
    if (
      !forceRefresh &&
      document.querySelector?.('[role="dialog"], [role="alertdialog"]') &&
      scanRootsCache.roots.length > 0 &&
      !scanRootsCache.roots.some((r) => r.isConnected && isDialogRoot(r))
    ) {
      forceRefresh = true;
    }
    if (isGmgnTokenPage() && scanRootsCache.roots.length > 0) {
      const trenchN = document.querySelectorAll(GMGN_FIXED_TRENCH_ROOT_SELECTOR).length;
      let cachedTrenchN = 0;
      for (let i = 0; i < scanRootsCache.roots.length; i += 1) {
        if (scanRootsCache.roots[i]?.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)) {
          cachedTrenchN += 1;
        }
      }
      if (trenchN > cachedTrenchN) forceRefresh = true;
    }
    if (
      !forceRefresh &&
      scanRootsCache.roots.length > 0 &&
      now - scanRootsCache.at < SCAN_ROOTS_TTL_MS
    ) {
      // Drop detached roots
      const alive = scanRootsCache.roots.filter(
        (r) =>
          r.isConnected &&
          (!isGmgnHost() ||
            (!isGmgnSideDockPanel(r) &&
              !isGmgnWalletTrackPanel(r) &&
              !isGmgnFavoritesPanel(r)))
      );
      if (alive.length) {
        scanRootsCache.roots = alive;
        return alive;
      }
    }

    const roots = [];
    const host = location.hostname || "";

    if (host.endsWith("gmgn.ai")) {
      roots.push(...getGmgnFixedSurfaceRoots());
    } else if (host.endsWith("debot.ai") || host.endsWith("gungnir.bot")) {
      roots.push(...getDebotFixedSurfaceRoots());
      if (isDebotTokenPage()) {
        const header = findDebotTokenHeaderCard();
        if (header instanceof HTMLElement && !roots.includes(header)) roots.unshift(header);
        const urlTok = extractTokenFromUrl();
        if (urlTok) {
          const topShort = findDebotTopShortLeaf(urlTok, header || null);
          if (topShort?.parentElement instanceof HTMLElement) {
            roots.unshift(topShort.parentElement);
          }
        }
      }
    }

    // Open overlays only (search / history). Zero cost when closed — not full-page walk.
    collectOpenDialogRoots(roots);

    // Dedup nested roots (keep outermost-ish by area sort then filter contained)
    const uniq = [];
    roots.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return br.width * br.height - ar.width * ar.height;
    });
    for (const r of roots) {
      if (uniq.some((u) => u.contains(r) || r.contains(u))) {
        // Prefer medium columns over full-viewport wrappers; always keep dialogs.
        const rr = r.getBoundingClientRect();
        const isDlg = isDialogRoot(r);
        if (!isDlg && rr.width > window.innerWidth * 0.85) continue;
      }
      if (!uniq.includes(r)) uniq.push(r);
      if (uniq.length >= 8) break;
    }

    // GMGN / Debot 战壕不回退 body：没有列根就下一轮再认。
    const fallbackRoots =
      isGmgnHost() || (isDebotHost() && isTrenchListPage())
        ? []
        : [document.body].filter(Boolean);
    scanRootsCache = { at: now, roots: uniq.length ? uniq : fallbackRoots };
    // Observer stays on documentElement (rebindMutationObserver is a no-op keep-alive).
    ensureDocumentObserver();
    return scanRootsCache.roots;
  }

  function isDialogRoot(el) {
    if (!(el instanceof HTMLElement)) return false;
    const role = (el.getAttribute("role") || "").toLowerCase();
    return role === "dialog" || role === "alertdialog";
  }

  function isExplicitlyHiddenOverlay(el) {
    if (!(el instanceof HTMLElement)) return true;
    return (
      el.hidden ||
      el.getAttribute("aria-hidden") === "true" ||
      el.style.display === "none" ||
      el.style.visibility === "hidden" ||
      el.style.opacity === "0"
    );
  }

  /**
   * Visible open dialogs (role=dialog) + GMGN search/history panels (no role).
   * Cap total overlay roots — never whole document.
   */
  function collectOpenDialogRoots(roots) {
    if (!document.querySelectorAll) return;
    let added = 0;
    const pushIfOk = (el) => {
      if (added >= 3) return;
      if (!(el instanceof HTMLElement) || !el.isConnected) return;
      if (isExplicitlyHiddenOverlay(el)) return;
      // Wallet tracking and favorites are hard scan boundaries, even when the
      // host renders them as dialog-like panels.
      // 钱包详情弹窗：不当扫描根（不逐行爬卡、不排 /modes）。放最前，比下面的几何探测便宜。
      if (isGmgnWalletModalNode(el)) return;
      if (isGmgnSideDockPanel(el) || isGmgnWalletTrackPanel(el) || isGmgnFavoritesPanel(el)) return;
      if (roots.includes(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width < 260 || r.height < 100) return;
      if (r.width > window.innerWidth * 0.98 && r.height > window.innerHeight * 0.92) return;
      if (r.bottom < 0 || r.top > window.innerHeight) return;
      if (r.right < 0 || r.left > window.innerWidth) return;
      roots.push(el);
      added += 1;
    };

    if (isGmgnHost()) {
      document.querySelectorAll(GMGN_FIXED_SEARCH_ROOT_SELECTOR).forEach((el) => pushIfOk(el));
    }
    document.querySelectorAll('[role="dialog"], [role="alertdialog"]').forEach((el) => pushIfOk(el));

    // MUI modals (Debot/Gungnir search)
    if (added < 3) {
      document.querySelectorAll(".MuiModal-root, .MuiDialog-root").forEach((el) => {
        if (added >= 3) return;
        const paper = el.querySelector?.(".MuiPaper-root, .MuiDialog-paper") || el;
        pushIfOk(paper instanceof HTMLElement ? paper : el);
      });
    }

    // GMGN: search / 历史代币 panel — cached climb (0.4.38).
    if (added < 3 && location.hostname.endsWith("gmgn.ai")) {
      const panel = findGmgnSearchPanelRoot();
      if (panel) pushIfOk(panel);
    }
  }

  /**
   * Lightweight roots: open overlays + list side boards. Skips K-line header root.
   * Used when token header badge already settled (chart thrashing).
   */
  function getLightScanRoots() {
    const roots = [];
    collectOpenDialogRoots(roots);
    // 0.4.38 overlay-fast: dialog ONLY — do not compete with 三列战壕 (main 5s cause).
    if (isOverlayFast() && roots.length) {
      const uniqFast = [];
      for (const r of roots) {
        if (!uniqFast.includes(r) && r.isConnected) uniqFast.push(r);
        if (uniqFast.length >= 3) break;
      }
      return uniqFast;
    }
    const host = location.hostname || "";
    // 0.4.41: 图表 mutation 不要扫整页。侧栏仍有未画卡时把 PumpSub 列加进 light roots。
    if (host.endsWith("gmgn.ai") && isGmgnTokenPage()) {
      if (hasUnpaintedGmgnSidebarTargets()) {
        getGmgnFixedSurfaceRoots().forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          if (el.matches?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR)) return;
          if (!el.matches?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)) return;
          const r = el.getBoundingClientRect();
          if (r.width >= 180 && r.height >= 120 && r.top < window.innerHeight) {
            roots.push(el);
          }
        });
      }
      const uniqTok = [];
      for (const r of roots) {
        if (!uniqTok.includes(r) && r.isConnected) uniqTok.push(r);
        if (uniqTok.length >= 4) break;
      }
      return uniqTok;
    }
    if (host.endsWith("gmgn.ai")) {
      getGmgnFixedSurfaceRoots().forEach((el) => {
        if (el.matches?.(GMGN_FIXED_SEARCH_ROOT_SELECTOR)) return;
        const r = el.getBoundingClientRect();
        if (r.width >= 180 && r.height >= 120 && r.top < window.innerHeight) roots.push(el);
      });
    } else if (host.endsWith("debot.ai") || host.endsWith("gungnir.bot")) {
      getDebotFixedSurfaceRoots().forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        if (isDialogRoot(el) || el.closest?.(".MuiDialog-root, .MuiModal-root, [role='dialog']")) {
          roots.push(el);
          return;
        }
        if (!isDebotTokenPage()) roots.push(el);
      });
    }
    // Dedup
    const uniq = [];
    for (const r of roots) {
      if (!uniq.includes(r) && r.isConnected) uniq.push(r);
      if (uniq.length >= 8) break;
    }
    return uniq;
  }

  function getCandidateNodes() {
    const inView = [];
    const offscreen = [];
    const seen = new Set();
    const lightOnly = pendingLightScan;
    pendingLightScan = false;
    // 0.4.30: token→list soft — viewport only, smaller caps (jank↓, first screen still filled).
    const listReturnSoft = isSpaListReturnSoft();
    const overlayOnly = isOverlayFast();

    // 0.4.36: list-return uses column round-robin anchors only (covers 已迁移 / GMGN 右列).
    if (listReturnSoft && !overlayOnly) {
      const anchors = collectListReturnAnchorsRoundRobin();
      return anchors.slice(0, listReturnCandidateCap());
    }

    // Collect one seed per visual card across all three columns before applying
    // the cap. Advance by the real card budget so the next scan fills later rows.
    if (
      isGmgnHost() &&
      !isGmgnTokenPage() &&
      !lightOnly &&
      !overlayOnly &&
      !quickHasOpenOverlay()
    ) {
      const anchors = collectListReturnAnchorsRoundRobin({
        cap: GMGN_STEADY_CANDIDATES,
        rowOffset: gmgnSteadyRoundRobinRow,
        forceFreshRoots: false
      });
      gmgnSteadyRoundRobinRow =
        (gmgnSteadyRoundRobinRow + Math.max(1, Math.floor(GMGN_STEADY_CARDS_BUDGET / 3))) %
        1000000;
      if (anchors.length) return anchors;
    }
    if (
      isDebotHost() &&
      isTrenchListPage() &&
      !lightOnly &&
      !overlayOnly &&
      !quickHasOpenOverlay()
    ) {
      const anchors = collectListReturnAnchorsRoundRobin({
        cap: DEBOT_STEADY_CARDS_BUDGET + 6,
        rowOffset: debotSteadyRoundRobinRow,
        forceFreshRoots: false
      });
      debotSteadyRoundRobinRow =
        (debotSteadyRoundRobinRow + Math.max(1, Math.floor(DEBOT_STEADY_CARDS_BUDGET / 3))) %
        1000000;
      // 0.9.14：这一轮没覆盖完所有可见行（高屏 / 行多）→ 主动再扫一轮，
      // Debot 稳定后不会再有触发扫描的 DOM 变化，不补这一下底部的卡永远轮不到。
      if (roundRobinLastTruncated) {
        scheduleScan(400, { force: false, immediate: false });
      }
      if (anchors.length) return anchors;
    }

    const addNode = (node, priority = 0) => {
      if (!(node instanceof HTMLElement) || seen.has(node)) return;
      seen.add(node);
      // Boost unpainted: nodes whose nearest card has no badge yet (new 战壕 rows).
      let pri = priority;
      try {
        const host = node.closest?.("a, div, li, article") || node.parentElement;
        if (host && !host.querySelector?.(`[${ICON_DATA}="1"]`)) pri += 3;
        // Overlay rows always win over trench during overlay-fast.
        if (overlayOnly || isInsideOverlayDialog(node)) pri += 8;
      } catch (_err) {
        // ignore
      }
      const item = { node, priority: pri };
      // list-return / overlay-fast: never queue far offscreen.
      // 0.4.45 GMGN steady: also viewport-only (no offscreen climb/paint).
      if (
        listReturnSoft ||
        overlayOnly ||
        (isGmgnHost() && !lightOnly) ||
        (isDebotHost() && isTrenchListPage() && !lightOnly)
      ) {
        if (isNearViewport(node, false)) inView.push(item);
        return;
      }
      if (isNearViewport(node, lightOnly)) inView.push(item);
      else offscreen.push(item);
    };

    const gmgnLite = isGmgnHost() && !overlayOnly;
    const collectFromRoot = (root) => {
      if (!root || !root.querySelectorAll) return;
      const candCap = overlayOnly
        ? OVERLAY_MAX_CANDIDATES * 2
        : listReturnSoft
          ? listReturnCandidateCap()
          : lightOnly
            ? LIGHT_MAX_CANDIDATES * 2
            : gmgnLite
              ? GMGN_STEADY_CANDIDATES * 2
              : MAX_CANDIDATES_PER_SCAN * 2;
      // Prefer site token routes over external flap.sh icons (js-mcp: flap.sh 18×18 noise).
      // 0.6.4: GMGN TokenItem is div[href] — do not require <a>.
      root
        .querySelectorAll(
          overlayOnly
            ? "[href*='/bsc/token/'][href*='8888'], [href*='/bsc/token/'][href*='7777'], " +
                "[href*='/bsc/token/'][href*='ffff'], [href*='/bsc/token/'][href*='4444'], " +
                "[href*='/token/bsc/'][href*='8888'], [href*='/token/bsc/'][href*='7777'], " +
                "[href*='/token/bsc/'][href*='ffff'], [href*='/token/bsc/'][href*='4444']"
            : isDebotHost()
              ? DEBOT_TRENCH_HREF_SEL
              : "[href*='/token/'][href*='8888'], [href*='/token/'][href*='7777'], " +
                "[href*='/token/'][href*='ffff'], [href*='/token/'][href*='4444'], " +
                "[href*='/bsc/token/'][href*='8888'], [href*='/bsc/token/'][href*='7777'], " +
                "[href*='/bsc/token/'][href*='ffff'], [href*='/bsc/token/'][href*='4444']"
        )
        .forEach((n) => {
          if (overlayOnly) {
            const href = (n.getAttribute && n.getAttribute("href")) || "";
            if (href && !isBscTaxTokenHref(href)) return;
          }
          const href = (n.getAttribute && n.getAttribute("href")) || "";
          if (rhHrefLooksSkipped(href)) return;
          if (!rhHrefAllowedInScan(href)) return;
          addNode(n, 2);
        });
      // 0.4.42 GMGN: also CA hrefs (flap/site) but NEVER leaf textContent walks.
      if (gmgnLite && !listReturnSoft) {
        root.querySelectorAll("[href*='8888'], [href*='7777'], [href*='ffff'], [href*='4444']").forEach((n) => {
          const href = (n.getAttribute && n.getAttribute("href")) || "";
          if (/flap\.sh|bscscan|etherscan|lens\.google/i.test(href)) addNode(n, 1);
          else addNode(n, 2);
        });
        if (brewAddrSet.size) {
          root.querySelectorAll("[href*='6666']").forEach((n) => {
            const href = (n.getAttribute && n.getAttribute("href")) || "";
            const tok = extractAnyToken(href);
            if (tok && brewAddrSet.has(tok)) addNode(n, 2);
          });
        }
        if (
          isGmgnRobinhoodPage() ||
          (isGmgnMixedChainPage() && rootHasRobinhoodTokenHref(root))
        ) {
          root.querySelectorAll(GMGN_TOKEN_ITEM_SELECTOR).forEach((n) => {
            const href = (n.getAttribute && n.getAttribute("href")) || "";
            if (!isRobinhoodTokenRouteHref(href)) return;
            if (rhHrefLooksSkipped(href)) return;
            if (rhHrefAllowedInScan(href) || scrapePonsV2FromCard(n)) addNode(n, 2);
          });
        }
        return;
      }
      // list-return: href-only — skip SUFFIX + leaf walks.
      if (listReturnSoft && !overlayOnly) return;
      const hnEarly = location.hostname || "";
      const debotHostEarly = hnEarly.endsWith("debot.ai") || hnEarly.endsWith("gungnir.bot");
      if (debotHostEarly && !overlayOnly && inView.length >= 16) return;
      root.querySelectorAll(SUFFIX_SELECTORS).forEach((n) => {
        const href = (n.getAttribute && n.getAttribute("href")) || "";
        // Deprioritize external explorer / flap icons
        if (/flap\.sh|bscscan|etherscan/i.test(href)) addNode(n, 0);
        else addNode(n, 1);
      });
      // Short CA text in compact leaves — Debot/overlay only (GMGN href-only)。
      // Debot 混合战壕 href 种子已够时禁止 350 节点 textContent 叶扫（强制布局）。
      const leafBudget = overlayOnly
        ? OVERLAY_MAX_CANDIDATES
        : lightOnly
          ? LIGHT_MAX_CANDIDATES
          : MAX_CANDIDATES_PER_SCAN;
      const hn = location.hostname || "";
      const debotHost = hn.endsWith("debot.ai") || hn.endsWith("gungnir.bot");
      if (inView.length < leafBudget) {
        if (!debotHost && !overlayOnly) return;
        const leafSel = debotHost || overlayOnly ? "a, span, div" : "a, span";
        const leaves = root.querySelectorAll(leafSel);
        const maxCheck = Math.min(
          leaves.length,
          overlayOnly ? 200 : lightOnly ? 500 : debotHost ? 350 : 200
        );
        for (let i = 0; i < maxCheck; i += 1) {
          if (inView.length + offscreen.length >= candCap) break;
          const el = leaves[i];
          const t = (el.textContent || "").trim();
          if (t.length > 24 || t.length < 8) continue;
          if (!TARGET_SHORT_TOKEN_RE.test(t)) continue;
          if (el.tagName === "DIV" && el.children && el.children.length > 2) continue;
          addNode(el, overlayOnly ? 3 : 1);
        }
      }
    };

    // Light / overlay-fast: dialog (+ side boards only when not overlay-fast).
    const roots =
      lightOnly || overlayOnly
        ? getLightScanRoots()
        : getScanRoots();
    const maxCand = overlayOnly
      ? OVERLAY_MAX_CANDIDATES * 2
      : listReturnSoft
        ? listReturnCandidateCap()
        : lightOnly
          ? LIGHT_MAX_CANDIDATES * 2
          : gmgnLite
            ? GMGN_STEADY_CANDIDATES
            : MAX_CANDIDATES_PER_SCAN * 2;
    for (const root of roots) {
      if (inView.length + offscreen.length >= maxCand) break;
      collectFromRoot(root);
    }

    // SPA hole-fill: body once. NEVER on GMGN / Debot 战壕（body walk = jank）.
    if (
      !gmgnLite &&
      !(isDebotHost() && isTrenchListPage()) &&
      !lightOnly &&
      !overlayOnly &&
      !listReturnSoft &&
      inView.length + offscreen.length < 8 &&
      document.body
    ) {
      if (
        !(
          isTokenDetailRoute() &&
          (isTokenPageSettledWithBadge() || isNonTargetTokenPage())
        )
      ) {
        collectFromRoot(document.body);
      }
    }

    const sortPri = (a, b) => b.priority - a.priority;
    inView.sort(sortPri);
    offscreen.sort(sortPri);
    // 0.4.45: GMGN never paints offscreen candidates (virtual list will mutate on scroll).
    const offTake =
      listReturnSoft || overlayOnly || isGmgnHost()
        ? 0
        : lightOnly
          ? LIGHT_MAX_OFFSCREEN
          : 12;
    const sliceMax = overlayOnly
      ? OVERLAY_MAX_CANDIDATES
      : listReturnSoft
        ? listReturnCandidateCap()
        : lightOnly
          ? LIGHT_MAX_CANDIDATES
          : gmgnLite
            ? GMGN_STEADY_CANDIDATES
            : MAX_CANDIDATES_PER_SCAN;
    const merged = inView.concat(offscreen.slice(0, offTake)).map((x) => x.node);
    return merged.slice(0, sliceMax);
  }

  function climbToCard(node, options) {
    const minWidth = typeof options.minWidth === "number" ? options.minWidth : 260;
    const minHeight = typeof options.minHeight === "number" ? options.minHeight : 58;
    let current = node;
    for (let depth = 0; current && depth < options.maxDepth; depth += 1) {
      if (!(current instanceof HTMLElement)) break;
      // Do not climb out of a dialog into the blurred page behind it.
      if (depth > 0 && isInsideOverlayDialog(node) && !isInsideOverlayDialog(current)) break;
      const rect = current.getBoundingClientRect();
      const text = current.textContent || "";

      if (
        rect.width >= minWidth &&
        rect.height >= minHeight &&
        rect.height <= options.maxHeight &&
        hasShortAddress(current) &&
        (!options.requireFeeTag || hasFeeTag(text))
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  /**
   * Mount when there is no Tax chip (GMGN search/history rows show Fees, not Tax).
   * Prefer short-CA leaf or a compact metrics row — never whole card.
   */
  function findCompactRowMount(card) {
    if (!(card instanceof HTMLElement) || !card.querySelectorAll) return null;
    const leaves = card.querySelectorAll("span, a, div, p");
    const max = Math.min(leaves.length, 40);
    let shortLeaf = null;
    for (let i = 0; i < max; i += 1) {
      const el = leaves[i];
      const t = (el.textContent || "").trim();
      if (!TARGET_SHORT_TOKEN_RE.test(t) || t.length > 22) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.width <= 160 && r.height > 0 && r.height <= 36) {
        shortLeaf = el;
        break;
      }
    }
    if (shortLeaf) {
      const parent = shortLeaf.parentElement;
      if (parent instanceof HTMLElement) {
        const pr = parent.getBoundingClientRect();
        if (pr.width > 0 && pr.width < 420 && pr.height > 0 && pr.height <= 48) return parent;
      }
      return shortLeaf;
    }
    return null;
  }

  function isSearchOverlayCard(card) {
    return (
      card instanceof HTMLElement &&
      (card.dataset.flapOverlayCard === "1" || isInsideOverlayDialog(card))
    );
  }

  /**
   * Search rows are ~72px and often overflow:hidden. Trench absolute coords
   * (and a badge appended inside the name stack) land outside the visible box.
   */
  function searchBadgeNeedsRemount(card, icon) {
    if (!isSearchOverlayCard(card) || !(icon instanceof HTMLElement)) return false;
    if (icon.dataset.feePosMode === "absolute") return true;
    const want = isDebotHost() ? "title" : "address";
    const havePos = icon.dataset.feeOverlayPos || "";
    // GMGN 未适配弹窗的行尾兜底：已是行的直接子节点就不再重挂。
    if (!isDebotHost() && havePos === "inline") return icon.parentElement !== card;
    // GMGN：L 上方（默认）或短地址行（找不到 L 行时的退路）都算挂对了。
    // 选的列这一行没有时会退回 L，所以三种 head 都算挂对（设置改了由 replaceGmgnSearchBadges 重排）。
    const headPos = want === "address" && /^(?:l|mc|v)-head$/.test(havePos);
    if (havePos !== want && !headPos) return true;
    // GMGN：徽章必须是整行的直接子节点（挂在行内名称块里会压住短地址）。
    if (
      want === "address" &&
      icon.parentElement !== card &&
      String(card.getAttribute?.("href") || "").indexOf("/token/") !== -1
    ) {
      return true;
    }
    try {
      const ir = icon.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      // Offscreen virtual rows report 0×0. Leave them until they have a box.
      if (ir.width < 2 || ir.height < 2 || cr.width < 2) return false;
      if (ir.top < cr.top - 2 || ir.bottom > cr.bottom + 2) return true;
      if (ir.left < cr.left - 2 || ir.right > cr.right + 2) return true;
      // ⏳ → 正式文案后变宽：重新避让 MC/ATH 列。
      if (havePos === "address") {
        const placedW = Number(icon.dataset.feeOverlayW) || 0;
        if (Math.abs((icon.offsetWidth || 0) - placedW) > 2) return true;
      }
      let parent = icon.parentElement;
      while (parent && parent !== card) {
        const st = window.getComputedStyle(parent);
        if (st.overflowX === "hidden" || st.overflow === "hidden") {
          const pr = parent.getBoundingClientRect();
          if (ir.right > pr.right + 2 || ir.left < pr.left - 1) return true;
        }
        parent = parent.parentElement;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  function markGmgnOverlayAddressCard(card) {
    if (!(card instanceof HTMLElement)) return null;
    card.dataset.flapMount = "gmgn-overlay-address";
    return card;
  }

  /** Pin the badge on the short-address row, as a child of the card so the name column cannot clip it. */
  function placeOverlayBadgeOnAddress(card, icon, overlayPos) {
    if (!(card instanceof HTMLElement) || !(icon instanceof HTMLElement)) return false;
    // 先找短地址再动徽章：找不到时不能留下 overlay-pos（CSS 会给 absolute 却没有坐标，
    // 徽章落在行最左侧盖住代币名，js-mcp 2026-12 钱包详情弹窗）。
    let short = null;
    const leaves = card.querySelectorAll("span, a, div, p");
    const leafMax = Math.min(leaves.length, 80);
    for (let i = 0; i < leafMax; i += 1) {
      const el = leaves[i];
      if (el === icon || icon.contains(el)) continue;
      const text = (el.textContent || "").trim();
      if (!TARGET_SHORT_TOKEN_RE.test(text) || text.length > 22) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.width <= 160 && rect.height > 0 && rect.height <= 28) {
        short = el;
        break;
      }
    }
    if (!(short instanceof HTMLElement)) return false;
    clearAbsoluteBadgeStyles(icon);
    delete icon.dataset.feeOx;
    delete icon.dataset.feeOy;
    icon.dataset.feePosMode = "default";
    icon.dataset.feeOverlayPos = overlayPos;
    if (overlayPos === "address") {
      // 一行只留一枚（行内名称块里可能还残留旧挂载）。
      card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
        if (n !== icon) n.remove();
      });
    }
    if (icon.parentElement !== card) card.appendChild(icon);
    try {
      if (window.getComputedStyle(card).position === "static") card.style.position = "relative";
    } catch (_pos) {
      card.style.position = "relative";
    }
    const cardRect = card.getBoundingClientRect();
    const shortRect = short.getBoundingClientRect();
    let right = shortRect.right;
    const nodes = card.querySelectorAll("span, a, img, svg, div");
    const nodeMax = Math.min(nodes.length, 80);
    const midY = shortRect.top + shortRect.height / 2;
    // GMGN：只认短地址所在的名称列。没有 Tax 行的币，短地址和 MC 列的 ATH 同高，
    // 以前会把 ATH 当成地址行图标，徽章被推到 MC 列下面（js-mcp 2026-11-25，龙之队 …4444）。
    let addrCol = null;
    if (overlayPos === "address") {
      addrCol = short;
      while (addrCol && addrCol.parentElement !== card) addrCol = addrCol.parentElement;
    }
    for (let i = 0; i < nodeMax; i += 1) {
      const el = nodes[i];
      if (el === icon || icon.contains(el) || el.contains(icon)) continue;
      if (addrCol && !addrCol.contains(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4 || rect.height > 22 || rect.width > 90) continue;
      if (Math.abs(rect.top + rect.height / 2 - midY) > 8) continue;
      if (rect.left < shortRect.left - 8) continue;
      if (rect.left > cardRect.left + cardRect.width * 0.5) continue;
      if (rect.right > right) right = rect.right;
    }
    const width = Math.max(icon.offsetWidth || 0, 96);
    let left = Math.round(right - cardRect.left + 4);
    let top = Math.round(shortRect.top - cardRect.top);
    const maxLeft = Math.max(4, Math.round(cardRect.width - width - 6));
    if (left > maxLeft) left = maxLeft;
    if (top < 0) top = 0;
    const iconH = Math.max(icon.offsetHeight || 0, 18);
    const maxTop = Math.max(0, Math.round(cardRect.height - iconH));
    if (top > maxTop) top = maxTop;
    if (overlayPos === "address") {
      const realW = Math.max(icon.offsetWidth || 0, 28);
      top = gmgnOverlayBadgeFreeTop(card, short, icon, left, top, realW, iconH, maxTop);
    }
    icon.style.left = `${left}px`;
    icon.style.top = `${top}px`;
    icon.style.zIndex = "5";
    icon.dataset.feeOverlayW = String(icon.offsetWidth || 0);
    return true;
  }

  /**
   * GMGN 搜索行（72px）：短地址那一行右边只剩名称列的宽度，长徽章会盖住右边 MC/ATH、V/Fees。
   * 盖到别的列文字时，把徽章下移到这些文字下方（ATH / Fees 行底约 52px，徽章 18px 正好放下）。
   * 只按文字实际包围盒算，不改行宽、不进 flex 流。
   */
  function gmgnOverlayBadgeFreeTop(card, short, icon, left, top, width, iconH, maxTop) {
    try {
      const cardRect = card.getBoundingClientRect();
      let infoCol = short;
      while (infoCol && infoCol.parentElement !== card) infoCol = infoCol.parentElement;
      const x0 = left;
      const x1 = left + width;
      const boxes = [];
      const children = card.children;
      for (let i = 0; i < children.length && boxes.length < 80; i += 1) {
        const col = children[i];
        if (!(col instanceof HTMLElement) || col === icon || col === infoCol) continue;
        if (col.dataset?.[ICON_MARK] === "1") continue;
        const cr = col.getBoundingClientRect();
        if (cr.width < 1 || cr.right - cardRect.left <= x0 || cr.left - cardRect.left >= x1) {
          continue;
        }
        const walker = document.createTreeWalker(col, NodeFilter.SHOW_TEXT);
        let n = walker.nextNode();
        while (n && boxes.length < 80) {
          if ((n.textContent || "").trim()) {
            const range = document.createRange();
            range.selectNodeContents(n);
            const r = range.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) boxes.push(r);
          }
          n = walker.nextNode();
        }
        col.querySelectorAll("svg, img, button").forEach((el) => {
          if (boxes.length >= 80) return;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) boxes.push(r);
        });
      }
      const hits = (t) =>
        boxes.some((r) => {
          const l = r.left - cardRect.left;
          const rr = r.right - cardRect.left;
          const tp = r.top - cardRect.top;
          const bt = r.bottom - cardRect.top;
          return rr > x0 && l < x1 && bt > t + 1 && tp < t + iconH - 1;
        });
      if (!hits(top)) return top;
      let below = top;
      for (const r of boxes) {
        const l = r.left - cardRect.left;
        const rr = r.right - cardRect.left;
        const bt = Math.ceil(r.bottom - cardRect.top);
        if (rr > x0 && l < x1 && bt > below) below = bt;
      }
      // 下面放得下就下移；放不下保持在短地址行（宁可压住一点也不要被行裁掉）。
      if (below <= maxTop && !hits(below)) return below;
      return top;
    } catch (_free) {
      return top;
    }
  }


  /** 搜索框徽章位置设置：只认 "mc" / "v"，其余一律 "l"（默认，0.9.17 起的 L 上方）。 */
  function normalizeSearchBadgePos(raw) {
    return raw === "mc" || raw === "v" ? raw : "l";
  }

  /**
   * 搜索行某列的标签叶子（「MC」「V」「L」）：只认整行直接子列里的第一个文字叶子，
   * 跳过第一列（头像 + 名称 + 短地址），免得代币名 / 头像占位字恰好叫 L、V、MC。
   */
  function findGmgnOverlayColumnHead(card, icon, label) {
    let first = true;
    const cols = card.children;
    for (let c = 0; c < cols.length; c += 1) {
      const col = cols[c];
      if (!(col instanceof HTMLElement) || col === icon || col.dataset?.[ICON_MARK] === "1") continue;
      if (first) {
        first = false;
        continue;
      }
      const leaves = col.querySelectorAll("span, div, p");
      const max = Math.min(leaves.length, 24);
      for (let i = 0; i < max; i += 1) {
        const el = leaves[i];
        if (el.childElementCount !== 0) continue;
        const text = (el.textContent || "").trim();
        if (!text) continue;
        if (text === label) return el;
        break;
      }
    }
    return null;
  }

  /**
   * GMGN 搜索行：徽章放在某列标签（默认 L，可选 MC / V）上方，与标签左对齐（每行同一列）。
   * 徽章是整行的直接子节点、按行坐标绝对定位，不进格子的 flex 流；长徽章超出行右边时整体左移。
   * 找不到该列时返回 false，由调用方退回 L / 短地址行。
   */
  function placeGmgnOverlayBadgeAboveHead(card, icon, which) {
    if (!(card instanceof HTMLElement) || !(icon instanceof HTMLElement)) return false;
    const head = GMGN_SEARCH_BADGE_HEADS[which] || GMGN_SEARCH_BADGE_HEADS.l;
    const leaf = findGmgnOverlayColumnHead(card, icon, head.label);
    if (!(leaf instanceof HTMLElement)) return false;
    const cardRect = card.getBoundingClientRect();
    const leafRect = leaf.getBoundingClientRect();
    if (cardRect.width < 2 || leafRect.width < 1 || leafRect.height < 2) return false;
    clearAbsoluteBadgeStyles(icon);
    delete icon.dataset.feeOx;
    delete icon.dataset.feeOy;
    icon.dataset.feePosMode = "default";
    icon.dataset.feeOverlayPos = head.pos;
    card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
      if (n !== icon) n.remove();
    });
    if (icon.parentElement !== card) card.appendChild(icon);
    try {
      if (window.getComputedStyle(card).position === "static") card.style.position = "relative";
    } catch (_pos) {
      card.style.position = "relative";
    }
    const iconH = Math.max(icon.offsetHeight || 0, head.minH);
    const width = icon.offsetWidth || 0;
    // 按标签文字本身的左边 / 顶边算（父节点可能是整格，含按钮，不能拿来算高度）。
    let left = Math.round(leafRect.left - cardRect.left);
    const maxLeft = Math.max(4, Math.round(cardRect.width - width - 6));
    if (left > maxLeft) left = maxLeft;
    const top = Math.max(0, Math.round(leafRect.top - cardRect.top - iconH - head.gap));
    icon.style.left = `${left}px`;
    icon.style.top = `${top}px`;
    icon.style.zIndex = "5";
    return true;
  }

  /** 设置改了：把已画出的搜索行徽章按新位置原地重排（不重建、不请求）。 */
  function replaceGmgnSearchBadges() {
    if (!isGmgnHost()) return;
    document
      .querySelectorAll(`[data-flap-mount="gmgn-overlay-address"] > [${ICON_DATA}="1"]`)
      .forEach((icon) => {
        const card = icon.parentElement;
        if (card instanceof HTMLElement && icon instanceof HTMLElement) {
          placeGmgnOverlayAddressBadge(card, icon);
        }
      });
  }

  function placeGmgnOverlayAddressBadge(card, icon) {
    if (searchBadgePos !== "l" && placeGmgnOverlayBadgeAboveHead(card, icon, searchBadgePos)) return;
    if (placeGmgnOverlayBadgeAboveHead(card, icon, "l")) return;
    if (placeOverlayBadgeOnAddress(card, icon, "address")) return;
    const liquidity = findGmgnOverlayLiquidityHeadMount(card);
    if (liquidity instanceof HTMLElement && liquidity !== card) {
      clearAbsoluteBadgeStyles(icon);
      delete icon.dataset.feeOx;
      delete icon.dataset.feeOy;
      icon.dataset.feePosMode = "default";
      icon.dataset.feeOverlayPos = "liquidity-head";
      liquidity.insertAdjacentElement("afterbegin", icon);
      return;
    }
    // 没适配过的弹窗：普通排版接在行尾（可能被行裁掉，但不会盖住宿主内容）。
    // feeOverlayPos=inline 让 searchBadgeNeedsRemount 认作已挂好，避免每轮拆挂。
    clearAbsoluteBadgeStyles(icon);
    icon.dataset.feePosMode = "default";
    icon.dataset.feeOverlayPos = "inline";
    if (icon.parentElement !== card) card.appendChild(icon);
  }

  /** GMGN search overlay: mount above the L/H columns without changing row width. */
  function findGmgnOverlayLiquidityHeadMount(card) {
    if (
      !(card instanceof HTMLElement) ||
      (card.dataset.flapOverlayCard !== "1" && !isInsideOverlayDialog(card))
    ) {
      return null;
    }

    const hasLeafLabel = (scope, label) =>
      Array.from(scope.querySelectorAll("span, div, p")).some(
        (el) => el.childElementCount === 0 && (el.textContent || "").trim() === label
      );
    const directChildren = Array.from(card.children).filter(
      (el) => el instanceof HTMLElement && el.dataset?.[ICON_MARK] !== "1"
    );

    for (const column of directChildren) {
      if (!hasLeafLabel(column, "V") || !hasLeafLabel(column, "Fees")) continue;

      // Confirm the expected V/Fees -> L/H relationship without depending on class hashes.
      let sibling = column.nextElementSibling;
      let checked = 0;
      let liquidityColumn = null;
      while (sibling && checked < 2) {
        if (sibling instanceof HTMLElement && sibling.dataset?.[ICON_MARK] !== "1") {
          checked += 1;
          if (hasLeafLabel(sibling, "L")) {
            liquidityColumn = sibling;
            break;
          }
        }
        sibling = sibling.nextElementSibling;
      }
      if (!(liquidityColumn instanceof HTMLElement)) continue;

      // Search rows have a stable 72px card. Mount above L/H inside the L cell
      // so the badge does not become a new flex column between V/Fees and L.
      liquidityColumn.dataset.flapMount = "gmgn-overlay-liquidity-head";
      return liquidityColumn;
    }
    return null;
  }

  /** Match full CA against truncated UI form like 0x65...7777 */
  function tokenMatchesShort(fullToken, shortAddress) {
    if (!shortAddress) return true;
    const short = String(shortAddress).toLowerCase();
    const full = String(fullToken).toLowerCase();
    // Support "..." and Unicode ellipsis "…" (Debot logged-in header).
    const parts = short.split(/(?:\.{2,}|\u2026|\u22ef)/);
    if (parts.length < 2) {
      return full.includes(short.replace(/\.|\u2026|\u22ef/g, ""));
    }
    const head = parts[0].replace(/^0x/, "");
    const tail = parts[parts.length - 1];
    return full.startsWith(`0x${head}`) && full.endsWith(tail);
  }

  /**
   * **卡片唯一身份 = 该行自身的 token-route CA**（GMGN: TokenItem `div[href="/bsc/token/0x…"]`）。
   *
   * 规则（0.6.5 / js-mcp）：
   * 1. 自 card 向上找最近带 `/token/0x` 的 `href` —— 这就是行身份，**绝不**用别的 7777 覆盖 ffff
   * 2. 仅当上下都没有时，才在子树找第一个 token-route href
   * 3. 禁止「候选里优先 7777/8888」—— 那会把 ffff 行误认成邻近 7777 并挂徽章
   *
   * 返回任意完整 CA（含非 7777/8888）；调用方用 TARGET_TOKEN_RE 决定是否挂徽章。
   */
  function extractCardHrefToken(card) {
    if (!(card instanceof HTMLElement)) return null;
    const fromRaw = (raw) => {
      if (!raw) return null;
      const s = String(raw);
      // External icon links (flap.sh / explorers) are never row identity.
      if (/flap\.sh|bscscan|etherscan|lens\.google/i.test(s)) return null;
      // Row identity must be a token-route path (GMGN /bsc/token/0x… or /token/0x…).
      if (s.indexOf("/token/") === -1) return null;
      return extractAnyToken(s);
    };
    try {
      // 热路径：自身 href（GMGN TokenItem）。缓存必须绑定 href 签名，防虚拟列表复用串 CA。
      const selfRaw = card.getAttribute?.("href") || "";
      if (selfRaw && selfRaw.indexOf("/token/") !== -1) {
        try {
          const hit = hrefTokenCache.get(card);
          if (
            hit &&
            hit.href === selfRaw &&
            Date.now() - hit.at < HREF_TOKEN_CACHE_MS
          ) {
            return hit.token;
          }
        } catch (_c) {
          // ignore
        }
        const selfTok = fromRaw(selfRaw);
        try {
          hrefTokenCache.set(card, {
            token: selfTok,
            at: Date.now(),
            href: selfRaw
          });
        } catch (_set) {
          // ignore
        }
        return selfTok;
      }
    } catch (_self) {
      // ignore
    }
    // 祖先 / 子树：不做缓存（路径少见，且难做可靠签名）
    try {
      let el = card.parentElement;
      for (let i = 0; i < 6 && el; i += 1) {
        const raw = el.getAttribute?.("href") || "";
        if (raw && raw.indexOf("/token/") !== -1) {
          const tok = fromRaw(raw);
          if (tok) return tok;
        }
        el = el.parentElement;
      }
    } catch (_errSelf) {
      // ignore
    }
    try {
      if (card.querySelector) {
        const preferred = card.querySelector(
          "[href*='/bsc/token/'][href*='0x'], [href*='/token/'][href*='0x']"
        );
        return fromRaw(preferred?.getAttribute?.("href") || "");
      }
    } catch (_errQ) {
      // ignore
    }
    return null;
  }

  /**
   * 按完整 CA 找战壕行（身份源：href 含该 CA）。CA 唯一且固定。
   * @returns {HTMLElement[]}
   */
  function findCardsByCa(token) {
    const tok = String(token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(tok)) return [];
    const out = [];
    const seen = new Set();
    try {
      const roots =
        isGmgnHost() || isDebotHost() ? getScanRoots(false) : [document];
      const scanRoots = roots.length ? roots : [document];
      const forEachScoped = (selector, fn) => {
        for (const root of scanRoots) {
          if (!root?.querySelectorAll) continue;
          root.querySelectorAll(selector).forEach(fn);
        }
      };
      // 1) Our mark
      forEachScoped(`[${CARD_DATA}="${tok}"]`, (el) => {
        if (el instanceof HTMLElement && !seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      });
      // 2) Host TokenItem / link by href (GMGN div[href] or a[href])
      forEachScoped(`[href*="${tok}"]`, (el) => {
        if (!(el instanceof HTMLElement) || seen.has(el)) return;
        const href = (el.getAttribute("href") || "").toLowerCase();
        if (href.indexOf(tok) === -1) return;
        if (/flap\.sh|bscscan|etherscan/i.test(href)) return;
        let card = el;
        if (isGmgnHost()) {
          const item = el.closest?.(GMGN_TOKEN_ITEM_SELECTOR);
          if (item instanceof HTMLElement) card = item;
        } else if (isDebotHost()) {
          const climbed = climbDebotListCard(el);
          if (climbed instanceof HTMLElement) card = climbed;
        }
        if (seen.has(card)) return;
        const r = card.getBoundingClientRect();
        if (r.width < 80 || r.height < 36) return;
        seen.add(card);
        out.push(card);
      });
    } catch (_err) {
      // ignore
    }
    return out;
  }

  /** 非目标 CA 行：拆掉任何残留徽章（含别的 7777 复用挂上来的 4444/随机尾号）. */
  function wipeNonTargetCardBadges(card, identityCa) {
    if (!(card instanceof HTMLElement)) return;
    const id = identityCa || readHostRowToken(card) || extractCardHrefToken(card);
    if (id && isFeeTargetToken(id, card)) return;
    try {
      card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
        try {
          n.remove();
        } catch (_e) {
          // ignore
        }
      });
      for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
        if (sib instanceof HTMLElement && sib.matches?.(`[${ICON_DATA}="1"]`)) {
          try {
            sib.remove();
          } catch (_e2) {
            // ignore
          }
        }
      }
      delete card.dataset[CARD_MARK];
      card.removeAttribute(CARD_DATA);
      cardTokenCache.delete(card);
      try {
        hrefTokenCache.delete(card);
      } catch (_hc) {
        // ignore
      }
    } catch (_err) {
      // ignore
    }
  }

  /**
   * 徽章宿主行：GMGN 必须先认最近 TokenItem href（虚拟列表 mark 常滞后）。
   */
  function findBadgeHostRow(icon) {
    if (!(icon instanceof HTMLElement)) return null;
    try {
      if (isGmgnHost()) {
        const item = icon.closest?.(
          "[href*='/bsc/token/'][href*='0x'], [href*='/token/'][href*='0x']"
        );
        if (item instanceof HTMLElement) return item;
      }
    } catch (_g) {
      // ignore
    }
    const marked = findCardForBadgeIcon(icon);
    if (marked) return marked;
    try {
      const el = icon.closest?.("[href*='/token/'][href*='0x'], [href*='/bsc/token/'][href*='0x']");
      if (el instanceof HTMLElement) return el;
    } catch (_c) {
      // ignore
    }
    return null;
  }

  /**
   * 从宿主读行 CA（优先 token-route href，避免缓存）。
   */
  function readHostRowToken(host) {
    if (!(host instanceof HTMLElement)) return null;
    try {
      const raw = host.getAttribute?.("href") || "";
      if (raw && raw.indexOf("/token/") !== -1 && raw.indexOf("0x") !== -1) {
        const t = extractAnyToken(raw);
        if (t) return t;
      }
    } catch (_e) {
      // ignore
    }
    return extractCardHrefToken(host);
  }

  /**
   * ★ 每扫必跑（不节流）：徽章 feeToken 必须等于宿主 TokenItem 当前 href。
   *
   * 根因（4444 / 非 7777·8888·ffff）：
   * - 候选只扫 SUFFIX 7777/8888/ffff，瞬间刷列表时虚拟行 7777→4444 后
   *   **该行不再进 needWork**，旧徽章会留在 4444 行上。
   * - ffff 同理：若 fee 仍是邻行 7777，此处拆掉。
   * 成本：O(徽章数≤48) × closest + 字符串比，远低于全量 enforce。
   */
  function scrubBadgesToHostHref(scope = document, bypassGap = false) {
    if (shouldDeferGmgnTrenchResizeWork()) return;
    if (isGmgnScrollCooling() || isDebotScrollCooling()) return;
    const now = Date.now();
    if (!bypassGap && now - lastScrubHrefAt < SCRUB_HREF_MIN_GAP_MS) return;
    lastScrubHrefAt = now;
    try {
      const queryRoot = scope?.querySelectorAll ? scope : document;
      const icons = queryRoot.querySelectorAll(`[${ICON_DATA}="1"]`);
      const lim = Math.min(icons.length, SCRUB_HREF_MAX_ICONS);
      for (let i = 0; i < lim; i += 1) {
        const icon = icons[i];
        if (!(icon instanceof HTMLElement)) continue;
        if (icon.dataset.feeHeader === "1") continue;
        const fee = (icon.dataset.feeToken || "").toLowerCase();
        if (!fee) {
          try {
            icon.remove();
          } catch (_e0) {
            // ignore
          }
          continue;
        }
        const host = findBadgeHostRow(icon);
        if (!(host instanceof HTMLElement)) {
          try {
            icon.remove();
          } catch (_e1) {
            // ignore
          }
          continue;
        }
        // 钱包追踪 / 顶 ticker / 搜索钱包区残留。只判断徽章宿主；
        // icon 自身通常是短 chip，不能拿卡片几何规则判断。
        if (isBadgeMountForbidden(host)) {
          try {
            icon.remove();
          } catch (_ef) {
            // ignore
          }
          wipeForbiddenMountBadges(host, true);
          continue;
        }
        const idCa = readHostRowToken(host);
        // 宿主已是非目标尾号（4444 等）→ 必须拆（不论 fee 是什么）
        if (idCa && !isFeeTargetToken(idCa, host)) {
          wipeNonTargetCardBadges(host, idCa);
          try {
            if (icon.isConnected) icon.remove();
          } catch (_e2) {
            // ignore
          }
          continue;
        }
        // 无完整 CA：Debot 等靠 mark；GMGN 无 href 的徽章不可信
        if (!idCa) {
          if (isGmgnHost()) {
            try {
              icon.remove();
            } catch (_e3) {
              // ignore
            }
          }
          continue;
        }
        // fee ≠ 行身份（7777 徽章挂在 ffff / 另一 7777 行）
        if (fee !== idCa) {
          try {
            icon.remove();
          } catch (_e4) {
            // ignore
          }
          try {
            if (host.dataset[CARD_MARK] && host.dataset[CARD_MARK] !== idCa) {
              delete host.dataset[CARD_MARK];
              host.removeAttribute(CARD_DATA);
            }
            cardTokenCache.delete(host);
            hrefTokenCache.delete(host);
          } catch (_e5) {
            // ignore
          }
          // ★ 0.7.4: 拆错后立刻 cache-first 重画正确 CA，缩短 feeMatch 空窗
          tryRepaintCardAfterIdentityWipe(host, idCa);
        }
      }
    } catch (_err) {
      // ignore
    }
  }

  /**
   * scrub 拆掉错徽章后：若行身份仍是目标 CA，用内存 entry 立刻重画（无则 ⏳ 入队）。
   * 不占主扫 budget，避免「错 → 空一轮 → 才对」。
   */
  function tryRepaintCardAfterIdentityWipe(host, idCa) {
    if (!(host instanceof HTMLElement)) return;
    const tok = String(idCa || "").toLowerCase();
    if (!isFeeTargetToken(tok, host)) return;
    if (isBadgeMountForbidden(host)) {
      wipeForbiddenMountBadges(host, true);
      return;
    }
    // 再读一次宿主，防止 wipe 后 React 已换行
    const live = readHostRowToken(host) || extractCardHrefToken(host);
    if (live && live !== tok) return;
    if (live && !isFeeTargetToken(live, host)) return;
    try {
      host.dataset[CARD_MARK] = tok;
      host.setAttribute(CARD_DATA, tok);
    } catch (_m) {
      // ignore
    }
    const entry = resolveEntry(tok);
    if (entry && !isFeeLoadingEntry(entry)) {
      try {
        if (
          paintListCardFromCacheFast(host, tok, entry) ||
          renderMode(host, tok, entry)
        ) {
          return;
        }
      } catch (_p) {
        // fall through queue
      }
    }
    try {
      paintLoadingBadgeAndQueue(host, tok);
    } catch (_q) {
      try {
        queueToken(tok);
      } catch (_q2) {
        // ignore
      }
    }
  }

  /**
   * 节流版全量 scrub（Debot mark 路径等）；主纠错靠 scrubBadgesToHostHref。
   */
  function scrubIdentityMismatchedBadges() {
    if (shouldDeferGmgnTrenchResizeWork()) return;
    const now = Date.now();
    if (isGmgnScrollCooling() || isDebotScrollCooling()) return;
    if (now - lastScrubIdentityAt < SCRUB_IDENTITY_MIN_GAP_MS) return;
    lastScrubIdentityAt = now;
    // 先跑轻量
    try {
      const icons = document.querySelectorAll(`[${ICON_DATA}="1"]`);
      const lim = Math.min(icons.length, SCRUB_IDENTITY_MAX_ICONS);
      for (let i = 0; i < lim; i += 1) {
        const icon = icons[i];
        if (!(icon instanceof HTMLElement)) continue;
        if (icon.dataset.feeHeader === "1") continue;
        const fee = (icon.dataset.feeToken || "").toLowerCase();
        const host = findBadgeHostRow(icon);
        if (!(host instanceof HTMLElement)) {
          try {
            icon.remove();
          } catch (_e) {
            // ignore
          }
          continue;
        }
        let idCa = readHostRowToken(host);
        if (!idCa) {
          const mark = (host.dataset?.[CARD_MARK] || "").toLowerCase();
          if (mark && fee && fee !== mark) {
            try {
              icon.remove();
            } catch (_em) {
              // ignore
            }
          }
          continue;
        }
        if (!isFeeTargetToken(idCa, host)) {
          wipeNonTargetCardBadges(host, idCa);
          continue;
        }
        if (fee && fee !== idCa) {
          try {
            icon.remove();
          } catch (_e2) {
            // ignore
          }
          if (host.dataset[CARD_MARK] && host.dataset[CARD_MARK] !== idCa) {
            try {
              delete host.dataset[CARD_MARK];
              host.removeAttribute(CARD_DATA);
            } catch (_e3) {
              // ignore
            }
          }
          try {
            cardTokenCache.delete(host);
            hrefTokenCache.delete(host);
          } catch (_e4) {
            // ignore
          }
        }
      }
    } catch (_err) {
      // ignore
    }
  }

  /**
   * Debot 卡上常见 x.com/search?q=0x…ffff 等社交链接，内含完整 CA，
   * 但不是「行身份」——虚拟列表复用后会残留邻行 CA，导致 ffff 挂错底池（SPCXB vs NVDAB）。
   * 仅 token 路由 / 数据属性 可作身份源。
   */
  function isNoiseCaSource(value) {
    const s = String(value || "");
    if (!s || s.indexOf("0x") === -1) return false;
    // 明确的代币路由：保留
    if (/\/token\//i.test(s) || /\/bsc\/token\//i.test(s)) return false;
    // data-* 纯地址（无 URL 壳）
    if (/^0x[a-fA-F0-9]{40}$/i.test(s.trim())) return false;
    // 社交 / 浏览器搜索串常夹带 0x…ffff，不作行身份（Debot CLADY→误挂邻行 SPCXB）
    return /(?:twitter\.com|x\.com|t\.me|telegram\.|discord\.|youtube\.|tiktok\.|github\.|lens\.google|bscscan|etherscan|flap\.sh)/i.test(
      s
    );
  }

  function identityTokenFromValue(value) {
    if (!value || isNoiseCaSource(value)) return null;
    return normalizeToken(value);
  }

  function extractCardTokenFromAttrs(card) {
    const shortAddress = findCardShortAddress(card);
    const hrefToken = extractCardHrefToken(card);

    // 行身份 CA 已明确：以 token-route href 为准（非 7777/8888/ffff → 绝不挂徽章）.
    // GMGN TokenItem 自身 div[href=/bsc/token/0x…] 是唯一身份（0.6.5）；
    // short 滞后时仍信 href，禁止再扫社交/邻行 CA 覆盖 ffff。
    if (hrefToken) {
      if (!isFeeTargetToken(hrefToken, card)) {
        // 非目标尾号：清缓存 + 清残留徽章
        cardTokenCache.delete(card);
        wipeNonTargetCardBadges(card, hrefToken);
        return null;
      }
      // Debot：若 short 已明确变成另一行且与 href 冲突 → 继续向下（href 可能仍旧）
      // GMGN：始终信 TokenItem href
      if (
        !isGmgnHost() &&
        shortAddress &&
        !tokenMatchesShort(hrefToken, shortAddress)
      ) {
        // fall through — Debot short wins when href stale
      } else {
        cardTokenCache.set(card, {
          token: hrefToken,
          short: shortAddress || "",
          href: hrefToken
        });
        return hrefToken;
      }
    }

    // A visible non-target short CA is authoritative when no href.
    // Virtual lists reuse the same HTMLElement — old cache must not paint on a new row.
    if (shortAddress && !TARGET_SHORT_TOKEN_RE.test(shortAddress)) {
      cardTokenCache.delete(card);
      wipeNonTargetCardBadges(card, null);
      return null;
    }
    // Prefer short 8888/7777 presence; still allow pure full-CA cards without short UI.

    const accept = (token) => {
      if (!token) return null;
      if (shortAddress && !tokenMatchesShort(token, shortAddress)) return null;
      return token;
    };

    // Fast path: card already resolved this short form (href miss path only).
    const cached = cardTokenCache.get(card);
    if (
      cached &&
      cached.token &&
      cached.short === (shortAddress || "") &&
      (!cached.href || cached.href === (hrefToken || "")) &&
      cardStillMatchesToken(card, cached.token)
    ) {
      return cached.token;
    }

    const remember = (token) => {
      if (!token) return null;
      cardTokenCache.set(card, { token, short: shortAddress || "", href: "" });
      return token;
    };

    const direct = [
      card.getAttribute("href"),
      card.getAttribute("title"),
      card.getAttribute("aria-label"),
      card.getAttribute("data-token"),
      card.getAttribute("data-address"),
      card.getAttribute("data-ca"),
      card.getAttribute("data-contract")
    ];

    for (const value of direct) {
      const token = accept(identityTokenFromValue(value));
      if (token) return remember(token);
    }

    // 优先 data-* / token 路由，社交 href 一律跳过
    const tokenNodes = card.querySelectorAll(
      "a[href*='0x'], [title*='0x'], [aria-label*='0x'], [data-token*='0x'], [data-address*='0x'], [data-ca*='0x'], [data-contract*='0x']"
    );
    const maxNodes = Math.min(tokenNodes.length, 40);
    const routeHits = [];
    const dataHits = [];
    for (let i = 0; i < maxNodes; i += 1) {
      const node = tokenNodes[i];
      const href = node.getAttribute("href") || "";
      if (href && /\/token\//i.test(href)) {
        const token = accept(identityTokenFromValue(href));
        if (token) routeHits.push(token);
        continue;
      }
      if (href && isNoiseCaSource(href)) continue;
      const attrs = [
        node.getAttribute("title"),
        node.getAttribute("aria-label"),
        node.getAttribute("data-token"),
        node.getAttribute("data-address"),
        node.getAttribute("data-ca"),
        node.getAttribute("data-contract"),
        href && !isNoiseCaSource(href) ? href : ""
      ];
      for (const value of attrs) {
        const token = accept(identityTokenFromValue(value));
        if (token) dataHits.push(token);
      }
    }
    const uniq = (arr) => {
      const out = [];
      const seen = new Set();
      for (const t of arr) {
        if (!t || seen.has(t)) continue;
        seen.add(t);
        out.push(t);
      }
      return out;
    };
    const routes = uniq(routeHits);
    if (routes.length === 1) return remember(routes[0]);
    if (routes.length > 1) {
      // 多 token-route：与 short 一致的应只有一个；全模糊则放弃
      cardTokenCache.delete(card);
      return null;
    }
    const datas = uniq(dataHits);
    if (datas.length === 1) return remember(datas[0]);
    if (datas.length > 1) {
      cardTokenCache.delete(card);
      return null;
    }

    // Deep attribute scan only on small cards / miss (avoid querySelectorAll("*") on every scan).
    const all = card.querySelectorAll(
      "a, button, [data-token], [data-address], [data-ca], [href*='/token/']"
    );
    const maxDeep = Math.min(all.length, 60);
    const deepHits = [];
    for (let i = 0; i < maxDeep; i += 1) {
      const el = all[i];
      if (!el.attributes || el.attributes.length === 0) continue;
      for (let j = 0; j < el.attributes.length; j += 1) {
        const value = el.attributes[j].value;
        if (!value || value.length < 42 || value.indexOf("0x") === -1) continue;
        if (isNoiseCaSource(value)) continue;
        const token = accept(identityTokenFromValue(value));
        if (token) deepHits.push(token);
      }
    }
    const deeps = uniq(deepHits);
    if (deeps.length === 1) return remember(deeps[0]);
    if (deeps.length > 1) {
      cardTokenCache.delete(card);
      return null;
    }

    // Last resort: textContent only（多命中则放弃，避免 short 碰撞猜错）
    const blob = card.textContent || "";
    if (blob.length < 8000) {
      const re = /0x[a-fA-F0-9]{36}(8888|7777|ffff|4444)/gi;
      const textHits = [];
      let match = re.exec(blob);
      while (match) {
        const token = accept(match[0].toLowerCase());
        if (token) textHits.push(token);
        match = re.exec(blob);
      }
      const texts = uniq(textHits);
      if (texts.length === 1) return remember(texts[0]);
    }

    return null;
  }

  function extractAnyToken(value) {
    if (!value) return null;
    const full = String(value).match(TOKEN_RE)?.[0];
    if (!full) return null;
    return full.toLowerCase();
  }

  function normalizeToken(value) {
    const token = extractAnyToken(value);
    if (!token) return null;
    return isFeeTargetToken(token) ? token : null;
  }

  function hasFeeTag(text) {
    return /Tax\s*\d/i.test(text) || /fee/i.test(text);
  }

  function hasShortAddress(card) {
    // textContent once beats querySelectorAll("span,div,a") on every climb step.
    const text = card.textContent || "";
    if (!text) return false;
    if (text.length <= 6000) return SHORT_TOKEN_RE.test(text);
    return SHORT_TOKEN_RE.test(text.slice(0, 4000));
  }

  function findCardShortAddress(card) {
    const text = card.textContent || "";
    if (!text) return null;
    const slice = text.length > 8000 ? text.slice(0, 5000) : text;
    const targetMatch = slice.match(TARGET_SHORT_TOKEN_RE);
    if (targetMatch) return targetMatch[0];
    const anyMatch = slice.match(SHORT_TOKEN_RE);
    return anyMatch ? anyMatch[0] : null;
  }

  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom >= 0 && rect.top <= window.innerHeight;
  }

  /**
   * Near viewport — skip climb/extract on far off-screen nodes.
   * loose=true: larger margin for scrollable side boards (K-line 战壕 column).
   */
  function isNearViewport(el, loose = false) {
    if (!(el instanceof HTMLElement)) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    // 0.4.45 GMGN: tight pad — only first-screen rows (≈ top ~10 cards across 3 cols).
    // Debot keeps slightly larger pad for 3-col boards.
    let padY;
    let padTop;
    if (loose) {
      padY = 480;
      padTop = 200;
    } else if (isGmgnHost()) {
      padY = 40;
      padTop = 24;
    } else {
      padY = 100;
      padTop = 60;
    }
    return rect.bottom >= -padTop && rect.top <= window.innerHeight + padY;
  }

  /**
   * Cheap recycle guard for virtual lists (no full extractToken).
   * True when card still looks like `token`.
   *
   * **href first**: SPA/virtual list often updates `a[href]` before short-CA text.
   * Trusting stale short text first was the main cause of「先旧徽章 → 几秒后才对」.
   */
  function cardStillMatchesToken(card, token) {
    if (!card || !token) return false;
    const want = String(token).toLowerCase();
    // 徽章 token 本身必须是 7777/8888/ffff
    if (!isFeeTargetToken(want, card)) return false;

    // 1) Token-route / any 0x href — authoritative identity during recycle.
    // Prefer raw host href (bypass short TTL cache) when available.
    let hrefToken = null;
    try {
      const raw = card.getAttribute?.("href") || "";
      if (raw && raw.indexOf("/token/") !== -1 && raw.indexOf("0x") !== -1) {
        hrefToken = extractAnyToken(raw);
      }
    } catch (_rh) {
      // ignore
    }
    if (!hrefToken) hrefToken = extractCardHrefToken(card);
    if (hrefToken) {
      if (!isFeeTargetToken(hrefToken, card)) return false;
      return hrefToken === want;
    }

    // 2) data-* full CA on the card root.
    for (const value of [
      card.getAttribute("data-token"),
      card.getAttribute("data-address"),
      card.getAttribute("data-ca"),
      card.getAttribute("data-contract")
    ]) {
      const dataToken = extractAnyToken(value);
      if (dataToken) {
        if (!TARGET_TOKEN_RE.test(dataToken) && !isFeeTargetToken(dataToken, card)) return false;
        return dataToken === want;
      }
    }

    // 3) Short CA text (only when href/data missing — weaker, can lag one frame).
    const text = card.textContent || "";
    const shortSlice = text.length > 6000 ? text.slice(0, 4000) : text;
    const targetShortMatch = shortSlice.match(TARGET_SHORT_TOKEN_RE);
    if (targetShortMatch) return tokenMatchesShort(want, targetShortMatch[0]);
    // A visible short CA with a different suffix means the virtual row changed identity.
    if (SHORT_TOKEN_RE.test(shortSlice)) return false;

    // ★ 0.7.4: 无 href/short 信号时绝不认匹配。
    // 虚拟列表复用瞬间常「徽章还在、身份 DOM 暂空」——旧逻辑 return true 会 feeMatch:false。
    return false;
  }

  /**
   * @param {string} token
   * @param {"pending"|"missing"|"fail"} [reason]
   */
  function deferTokenRetry(token, reason) {
    const normalized = String(token || "").toLowerCase();
    // 已有条目（含宿主占位）不记退避：失败后靠下一条宿主推送 / 扫卡立刻重试（0.9.3 回到 0.8.323 行为）。
    // 空 unknown 被宿主占位反复覆盖的请求风暴由 hostFeeEntryShouldApply 单独挡住。
    if (!normalized || modeCache.has(normalized)) return;
    const previous = missingRetryState.get(normalized);
    const attempts = Math.min(8, (previous?.attempts || 0) + 1);
    const kind = reason === "pending" ? "pending" : reason === "fail" ? "fail" : "missing";
    const hot =
      (isGmgnHost() && isGmgnHotUnpaintedToken(normalized)) ||
      (isDebotHost() && isDebotHotUnpaintedToken(normalized));
    // GMGN / Debot 战壕：pending 用快表，避免 ⏳ 干等 15s。
    let delayMs;
    if (isGmgnHost() || isDebotHost()) {
      const early =
        kind === "pending"
          ? hot
            ? HOT_PENDING_RETRY_EARLY_MS
            : GMGN_PENDING_RETRY_EARLY_MS
          : hot
            ? HOT_MISSING_RETRY_EARLY_MS
            : GMGN_MISSING_RETRY_EARLY_MS;
      if (attempts <= early.length) {
        delayMs = early[attempts - 1];
      } else {
        const expBase = Math.max(0, attempts - 1 - early.length);
        const floor = kind === "pending" ? (hot ? 1200 : 1600) : hot ? 1800 : 2200;
        delayMs = Math.min(15000, Math.max(floor, floor * 2 ** Math.min(expBase, 3)));
      }
      if (hot && isGmgnHost()) noteGmgnHotWork();
    } else {
      const expBase = attempts - 1;
      delayMs = Math.min(MISSING_RETRY_MAX_MS, MISSING_RETRY_BASE_MS * 2 ** expBase);
    }
    missingRetryState.set(normalized, {
      attempts,
      unknownAttempts: previous?.unknownAttempts || 0,
      retryAt: Date.now() + delayMs,
      kind
    });
    if (isGmgnHost() || isDebotHost()) scheduleGmgnMissingRequeue(normalized, delayMs);
  }

  function deferEmptyUnknownRetry(token) {
    const normalized = String(token || "").toLowerCase();
    if (!normalized) return;
    const previous = missingRetryState.get(normalized);
    const used = Number(previous && previous.unknownAttempts) || 0;
    if (used >= UNKNOWN_RETRY_MAX) {
      // Genius 空 unknown 不是定案（新币曲线常要几秒才读得到），不进分钟级冷却，沿用 isFreshUnknown 的短 TTL。
      if (isGeniusFunToken(normalized) || isGeniusFeeEntry(modeCache.get(normalized), normalized)) {
        return;
      }
      // 快速重试用尽后仍是空 unknown：按 1/2/4/8 分钟退避（上限 10 分钟），
      // 期间任何入口都不再打 /modes（见 unknownCooldownActive）。
      const rounds = (Number(previous && previous.cooldownRounds) || 0) + 1;
      const delayMs = Math.min(
        UNKNOWN_COOLDOWN_MAX_MS,
        UNKNOWN_COOLDOWN_BASE_MS * 2 ** (rounds - 1)
      );
      missingRetryState.set(normalized, {
        attempts: previous?.attempts || 0,
        unknownAttempts: used,
        cooldownRounds: rounds,
        retryAt: Date.now() + delayMs,
        kind: "unknown"
      });
      return;
    }
    const attempts = used + 1;
    const delayMs = UNKNOWN_RETRY_DELAYS_MS[attempts - 1] || 2800;
    missingRetryState.set(normalized, {
      attempts: previous?.attempts || 0,
      unknownAttempts: attempts,
      retryAt: Date.now() + delayMs,
      kind: "unknown"
    });
    if (isGmgnHost() || isDebotHost()) scheduleGmgnMissingRequeue(normalized, delayMs);
  }

  /**
   * GMGN only: when miss/fail backoff ends, re-queue if the card is still marked.
   * Avoids waiting for the next list-scan tick after the lock expires.
   */
  function scheduleGmgnMissingRequeue(token, delayMs) {
    if (!token || !(isGmgnHost() || isDebotHost())) return;
    const prev = gmgnMissingRequeueTimers.get(token);
    if (prev) {
      try {
        window.clearTimeout(prev);
      } catch (_err) {
        // ignore
      }
      gmgnMissingRequeueTimers.delete(token);
    }
    // 定时器过多时丢掉最旧的（仍靠后续扫描入队）
    if (gmgnMissingRequeueTimers.size >= GMGN_MISSING_REQUEUE_MAX) {
      try {
        const oldest = gmgnMissingRequeueTimers.keys().next().value;
        if (oldest) {
          window.clearTimeout(gmgnMissingRequeueTimers.get(oldest));
          gmgnMissingRequeueTimers.delete(oldest);
        }
      } catch (_cap) {
        // ignore
      }
    }
    const wait = Math.max(40, Number(delayMs) || 0) + 30;
    const timerId = window.setTimeout(() => {
      gmgnMissingRequeueTimers.delete(token);
      if (!isExtensionContextValid() || !isTabVisible()) return;
      if (!(isGmgnHost() || isDebotHost())) return;
      const cached = modeCache.get(token);
      const retryingUnknown =
        isEmptyUnknownEntry(cached) && unknownRetryCount(token) < UNKNOWN_RETRY_MAX;
      if (
        cached &&
        cached.__needsChain !== true &&
        !isHostFeeEntryPending(cached) &&
        !retryingUnknown
      ) {
        return;
      }
      if (!cached && isPersistentCacheHit(token) && !retryingUnknown) {
        return;
      }
      const state = missingRetryState.get(token);
      if (state && Date.now() < state.retryAt) return;
      // Only requeue for cards we already discovered (no blind network storm).
      let hasMarked = false;
      try {
        hasMarked = !!document.querySelector(
          `[${CARD_DATA}="${token}"], [${ICON_DATA}="1"][data-fee-token="${token}"]`
        );
      } catch (_err) {
        hasMarked = false;
      }
      if (!hasMarked) return;
      queueToken(token);
    }, wait);
    gmgnMissingRequeueTimers.set(token, timerId);
  }

  /**
   * GMGN list: 视口上带 / 新创建列 未画正式徽章（可有 ⏳）→ 热路径。
   */
  function isDebotHotUnpaintedToken(token) {
    if (!isDebotHost() || !token) return false;
    try {
      const icon = document.querySelector(
        `[${ICON_DATA}="1"][data-fee-token="${token}"]`
      );
      if (
        icon instanceof HTMLElement &&
        icon.dataset.feeLoading === "1" &&
        document.contains(icon)
      ) {
        const r = icon.getBoundingClientRect();
        if (r.width > 2 && r.bottom > 0 && r.top < window.innerHeight + 80) return true;
      }
      if (icon instanceof HTMLElement && icon.dataset.feeLoading !== "1") return false;
      const marked = document.querySelector(`[${CARD_DATA}="${token}"]`);
      if (!(marked instanceof HTMLElement)) return false;
      return isNearViewport(marked, false);
    } catch (_err) {
      return false;
    }
  }

  function isGmgnHotUnpaintedToken(token) {
    if (!isGmgnHost() || !token) return false;
    try {
      // 已有正式徽章（非 loading）→ 非热
      const icon = document.querySelector(
        `[${ICON_DATA}="1"][data-fee-token="${token}"]`
      );
      if (
        icon instanceof HTMLElement &&
        icon.dataset.feeLoading === "1" &&
        document.contains(icon)
      ) {
        const r = icon.getBoundingClientRect();
        if (r.width > 2 && r.bottom > 0 && r.top < window.innerHeight + 80) return true;
      }
      if (
        icon instanceof HTMLElement &&
        icon.dataset.feeLoading !== "1" &&
        document.contains(icon)
      ) {
        return false;
      }
      const cards = document.querySelectorAll(`[${CARD_DATA}="${token}"]`);
      const lim = Math.min(cards.length, 4);
      const leftBand = window.innerWidth / 3;
      for (let i = 0; i < lim; i += 1) {
        const card = cards[i];
        if (!(card instanceof HTMLElement)) continue;
        const r = card.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.bottom <= 0) continue;
        // 顶区约 3～4 行
        if (r.top >= 80 && r.top < 620) return true;
        // 新创建左列可见带略放宽
        if (r.left < leftBand && r.top >= 80 && r.top < 720) return true;
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  function noteGmgnHotWork() {
    lastGmgnHotWorkAt = Date.now();
  }

  /**
   * 当前是否应使用热档（扫间隔/防抖/组批）。
   * 有热 token 或 2.5s 内刚确认过热工作 → 热；否则稳态。
   */
  function isGmgnHotPathActive() {
    if (!isGmgnHost()) return false;
    if (!isAllowedScanChain()) return false;
    try {
      for (const t of requestQueue) {
        if (isGmgnHotUnpaintedToken(t)) {
          noteGmgnHotWork();
          return true;
        }
      }
    } catch (_q) {
      // ignore
    }
    if (Date.now() - lastGmgnHotWorkAt < HOT_PATH_HOLD_MS) return true;
    return false;
  }

  function gmgnListScanMinGapMs() {
    return isGmgnHotPathActive() ? HOT_GMGN_LIST_SCAN_MIN_GAP_MS : GMGN_LIST_SCAN_MIN_GAP_MS;
  }

  function gmgnMutationDebounceMs() {
    return isGmgnHotPathActive()
      ? HOT_MUTATION_SCAN_DEBOUNCE_GMGN_MS
      : MUTATION_SCAN_DEBOUNCE_GMGN_MS;
  }

  /**
   * GMGN: pull top-viewport / unpainted marked tokens first so 新创建 is not
   * starved behind a long FIFO of offscreen CA from earlier scans.
   * Debot keeps insertion order (no sort cost / behavior change).
   */
  function orderTokensForBatch(tokens) {
    if (!isGmgnHost() || isTokenDetailRoute() || !tokens || tokens.length <= 1) {
      return tokens;
    }
    const scored = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      let score = 0;
      try {
        const icon = document.querySelector(
          `[${ICON_DATA}="1"][data-fee-token="${token}"]`
        );
        const previewOnly =
          icon instanceof HTMLElement && icon.dataset.feeLoading === "1";
        if (!icon || previewOnly) score += 40;
        if (isGeniusFunToken(token) && (!icon || previewOnly)) score += 80;
        const cards = document.querySelectorAll(`[${CARD_DATA}="${token}"]`);
        const lim = Math.min(cards.length, 3);
        for (let j = 0; j < lim; j += 1) {
          const card = cards[j];
          if (!(card instanceof HTMLElement)) continue;
          const r = card.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          if (r.top >= 0 && r.top < window.innerHeight) {
            // Higher on screen → higher priority (cap 100).
            score += Math.max(0, 100 - Math.floor(r.top / 8));
            // Left column (新创建) boost.
            if (r.left < window.innerWidth / 3) score += 50;
          }
        }
      } catch (_err) {
        // ignore
      }
      scored.push({ token, score, i });
    }
    scored.sort((a, b) => b.score - a.score || a.i - b.i);
    return scored.map((x) => x.token);
  }

  /**
   * 批策略：
   * - 稳态：≥BATCH_MIN_TOKENS(3) 立即 / 否则 BATCH_FLUSH_MS(350ms)
   * - 热路径（队列含视口未画）：≥HOT_BATCH_MIN_TOKENS(2) 立即 / 否则 HOT_BATCH_FLUSH_MS(200ms)
   * 禁止全局 delayMs:0 连打。
   */
  function maybeFlushRequestQueue(_reason) {
    if (requestQueue.size === 0) return;
    if (overlayModesQueued()) {
      kickHotLaneIfBusy();
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
      return;
    }
    let hot = false;
    if (isGmgnHost() || isDebotHost()) {
      try {
        for (const t of requestQueue) {
          if (isGmgnHotUnpaintedToken(t) || isDebotHotUnpaintedToken(t)) {
            hot = true;
            noteGmgnHotWork();
            break;
          }
        }
      } catch (_e) {
        // ignore
      }
    }
    let geniusQueued = false;
    try {
      for (const t of requestQueue) {
        if (isGeniusFunToken(t)) {
          geniusQueued = true;
          break;
        }
      }
    } catch (_gq) {
      geniusQueued = false;
    }
    const minTok = geniusQueued ? GENIUS_BATCH_MIN_TOKENS : hot ? HOT_BATCH_MIN_TOKENS : BATCH_MIN_TOKENS;
    const flushMs = geniusQueued ? GENIUS_BATCH_FLUSH_MS : hot ? HOT_BATCH_FLUSH_MS : BATCH_FLUSH_MS;
    // 主批在发 Genius 时，队列里的 Flap/Four 不必是「视口热」也走热通道（两类不互相排队）。
    let otherBehindGenius = false;
    if (batchActive && activeMainBatchKind === "genius") {
      for (const t of requestQueue) {
        if (!isGeniusFunToken(t)) {
          otherBehindGenius = true;
          break;
        }
      }
    }
    if ((hot || otherBehindGenius) && batchActive && !hotLaneActive) {
      const mainAgeMs = batchStartedAt ? Date.now() - batchStartedAt : BATCH_STUCK_MS + 1;
      if (mainAgeMs < BATCH_STUCK_MS) void flushHotLane();
    }
    if (requestQueue.size >= minTok) {
      scheduleBatchFlush({ immediate: true, delayMs: 0 });
    } else {
      scheduleBatchFlush({ delayMs: flushMs });
    }
  }

  function queueToken(token, options = {}) {
    const tok = String(token || "").toLowerCase();
    if (ponsV2AddrSet.has(tok)) {
      return;
    }
    if (!isModesQueueToken(tok)) return;
    // 非 BSC 页禁止入队（双保险）
    if (!isAllowedScanChain()) return;
    if (!isBadgeAccessAllowed()) return;
    // 自定义尾号屏蔽：不入队、不打 /modes（省 RPC）
    if (shouldHideByCustomSuffix(tok)) return;
    const cachedHit = modeCache.get(tok);
    // 搜索弹层 forceModes：不走 host-fee 快路径。其余仅在真能 skip 时丢队。
    // 0.9.22：等着重问的币（revalidateWanted）同 forceModes，别被普通扫卡的 queueToken 摘出队列。
    if (
      options.forceModes !== true &&
      !searchOverlayModesTokens.has(tok) &&
      !revalidateWanted.has(tok)
    ) {
      if (
        cachedHit &&
        ((hostFeeCanSkipModes(cachedHit) && !geniusHostNeedsRecv(cachedHit)) ||
          isFreshUnknown(cachedHit, tok))
      ) {
        requestQueue.delete(tok);
        cancelIncompleteModes(tok);
        return;
      }
      if (!cachedHit && isPersistentCacheHit(tok) && !tokenNeedsModesFetch(tok)) return;
    }
    if (requestQueue.has(tok)) return;
    const missingState = missingRetryState.get(tok);
    if (missingState && Date.now() < missingState.retryAt) return;
    requestQueue.add(tok);
    if (isGmgnHotUnpaintedToken(tok) || isDebotHotUnpaintedToken(tok)) noteGmgnHotWork();
    debugInfo("queue", { token: tok, queueSize: requestQueue.size });
    if (isGeniusFunToken(tok)) {
      let nGenius = 0;
      for (const t of requestQueue) {
        if (isGeniusFunToken(t)) nGenius += 1;
      }
      if (nGenius >= GENIUS_BATCH_MIN_TOKENS) {
        scheduleBatchFlush({ immediate: true, delayMs: 0 });
      } else {
        scheduleBatchFlush({ delayMs: GENIUS_BATCH_FLUSH_MS });
      }
      return;
    }
    if (options.deferFlush === true) return;
    maybeFlushRequestQueue("queue");
  }

  /**
   * Debot/Gungnir: host-fee 落盘后快补视口未画卡（与 GMGN paintGmgnCachedViewportCards 对齐）。
   */
  function paintDebotHostFeeViewport(reason) {
    if (!isDebotHost() || isDebotTokenPage()) return 0;
    if (!isExtensionContextValid() || !isTabVisible()) return 0;
    const t0 = performance.now();
    let painted = 0;
    const cap = 12;
    const seen = new Set();
    try {
      const seeds = [];
      const roots = getScanRoots(false);
      const seedRoots = roots.length ? roots : [];
      for (let ri = 0; ri < seedRoots.length; ri += 1) {
        const root = seedRoots[ri];
        if (!root?.querySelectorAll) continue;
        root.querySelectorAll(`[${CARD_DATA}]`).forEach((el) => {
          if (seeds.length >= cap + 6) return;
          if (el instanceof HTMLElement) seeds.push(el);
        });
        if (seeds.length >= cap + 6) break;
      }
      if (seeds.length < cap + 2) {
        const nodes = getDebotCandidateNodes().slice(0, 28);
        for (let i = 0; i < nodes.length; i += 1) {
          const card = siteStrategy?.findCard?.(nodes[i]);
          if (card instanceof HTMLElement) seeds.push(card);
        }
      }
      for (let i = 0; i < seeds.length; i += 1) {
        if (painted >= cap) break;
        if (performance.now() - t0 > 14) break;
        const card = seeds[i];
        if (!(card instanceof HTMLElement) || seen.has(card)) continue;
        seen.add(card);
        if (!isVisible(card) || isBadgeMountForbidden(card)) continue;
        const token =
          card.dataset[CARD_MARK] ||
          extractCardHrefToken(card) ||
          siteStrategy?.extractToken?.(card) ||
          "";
        const tok = String(token || "").toLowerCase();
        if (!TARGET_TOKEN_RE.test(tok) && !ponsV2AddrSet.has(tok) && !isGeniusFunToken(tok)) {
          continue;
        }
        const existing = findLocalBadgeForCard(card, tok);
        if (
          existing instanceof HTMLElement &&
          existing.dataset.feeToken === tok &&
          existing.dataset.feeLoading !== "1" &&
          isStablePaintedCard(card, false)
        ) {
          continue;
        }
        const entry = resolveEntry(tok);
        if (!entry || isFeeLoadingEntry(entry) || isHostFeeEntryPending(entry)) {
          if (paintLoadingBadgeAndQueue(card, tok, { deferFlush: true })) painted += 1;
          continue;
        }
        card.dataset[CARD_MARK] = tok;
        if (paintListCardFromCacheFast(card, tok, entry) || renderMode(card, tok, entry)) {
          painted += 1;
        }
      }
    } catch (_err) {
      // ignore
    }
    if (painted) {
      debugInfo("debot:host-fee-paint", { reason: reason || "", painted });
    }
    return painted;
  }

  /**
   * GMGN list only: after /modes returns, paint viewport cards that already have
   * modeCache (bounded time/cards). No network, no force scan — avoids waiting a
   * full scan interval for brand-new rows that just got fee data.
   */
  function paintGmgnCachedViewportCards(reason) {
    if (!isGmgnHost() || isTokenDetailRoute()) return 0;
    if (!isExtensionContextValid() || !isTabVisible()) return 0;
    if (isTokenEnterTransitionActive()) return 0;
    if (!tryFinishListReturnTransition(`post-api:${reason || "paint"}`)) return 0;
    if (isGmgnScrollCooling() && reason !== "host-fee") return 0;
    const t0 = performance.now();
    let painted = 0;
    let queued = 0;
    const seen = new Set();
    const paintCap = isGmgnHotPathActive()
      ? HOT_GMGN_POST_API_PAINT_CARDS
      : GMGN_POST_API_PAINT_CARDS;
    const paintMs = isGmgnHotPathActive()
      ? HOT_GMGN_POST_API_PAINT_MS
      : GMGN_POST_API_PAINT_MS;
    try {
      const seeds = collectListReturnAnchorsRoundRobin({
        cap: paintCap + 4,
        forceFreshRoots: false
      });
      for (let i = 0; i < seeds.length; i += 1) {
        if (painted >= paintCap) break;
        if (performance.now() - t0 > paintMs) break;
        const resolved = resolveListReturnSeed(seeds[i]);
        if (!resolved) continue;
        const { card, token } = resolved;
        if (!token || !(card instanceof HTMLElement) || seen.has(card)) continue;
        seen.add(card);
        if (!isVisible(card)) continue;
        if (isStablePaintedCard(card, false)) continue;
        const entry = getEntryForCard(card, token);
        if (!entry) {
          // host-fee 快路径：有 page-hook 时先等 grace，勿立刻 /modes
          if (card.dataset[CARD_MARK] === token) {
            queueToken(token, { deferFlush: pageHookHostFeeReady() });
            queued += 1;
          }
          continue;
        }
        card.dataset[CARD_MARK] = token;
        try {
          card.setAttribute(CARD_DATA, token);
        } catch (_errAttr) {
          // ignore
        }
        if (paintListCardFromCacheFast(card, token, entry) || renderMode(card, token, entry)) {
          painted += 1;
        }
      }
    } catch (_err) {
      // ignore
    }
    if (painted || queued) {
      debugInfo("gmgn:post-api-paint", { reason: reason || "", painted, queued });
    }
    return painted;
  }

  function scheduleBatchFlush(options = {}) {
    const immediate = options.immediate === true;
    const delayMs =
      typeof options.delayMs === "number" && options.delayMs >= 0
        ? options.delayMs
        : immediate
          ? 0
          : BATCH_FLUSH_MS;
    recoverStuckBatch(false);
    // If still active but timer-less and over budget, force recover (zombie batchActive).
    if (batchActive) {
      const ageMs = batchStartedAt ? Date.now() - batchStartedAt : BATCH_STUCK_MS + 1;
      if (ageMs >= BATCH_STUCK_MS || !batchStartedAt) {
        recoverStuckBatch(true, "flush-zombie-batch");
      } else {
        return;
      }
    }
    if (batchActive) return;
    if (batchTimer) {
      // Keep an already-sooner timer (hot 50ms must not be replaced by list 180ms).
      if (!immediate && pendingBatchDelayMs >= 0 && delayMs >= pendingBatchDelayMs) {
        return;
      }
      if (!immediate && delayMs >= BATCH_FLUSH_MS && pendingBatchDelayMs < 0) return;
      window.clearTimeout(batchTimer);
      batchTimer = null;
      pendingBatchDelayMs = -1;
    }
    pendingBatchDelayMs = delayMs;
    batchTimer = window.setTimeout(flushTokenBatch, delayMs);
  }

  function isContextInvalidError(error) {
    const message = String(error?.message || error || "");
    return (
      message.includes("Extension context invalidated") ||
      message.includes("Extension context") ||
      !isExtensionContextValid()
    );
  }

  /** /modes 回包：按徽章 data-fee-token 直接盖预览，不依赖 findCardsByCa / CARD_DATA。 */
  function applyModesResultToDom(token, entry) {
    const tok = String(token || "").toLowerCase();
    if (!tok || !entry) return 0;
    let n = 0;
    document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-token="${tok}"]`).forEach((icon) => {
      if (!(icon instanceof HTMLElement) || !document.contains(icon)) return;
      try {
        delete icon.dataset.feeSig;
      } catch (_d) {
        // ignore
      }
      let card = isGmgnHost()
        ? icon.closest?.(GMGN_TOKEN_ITEM_SELECTOR)
        : null;
      if (!(card instanceof HTMLElement) && isDebotHost()) {
        card = climbDebotListCard(icon);
      }
      if (!(card instanceof HTMLElement)) card = icon.parentElement;
      if (!(card instanceof HTMLElement)) return;
      try {
        card.dataset[CARD_MARK] = tok;
        card.setAttribute(CARD_DATA, tok);
      } catch (_m) {
        // ignore
      }
      if (renderMode(card, tok, entry, { forceRemount: false })) n += 1;
    });
    return n;
  }

  /** 页面上还在 🪙BNCB loading 的卡，立刻 force /modes（刷新后 host-fee 预览的正路）。 */
  function queueVisiblePreviewModes(reason) {
    const seen = new Set();
    document.querySelectorAll(`[${ICON_DATA}="1"][data-fee-loading="1"]`).forEach((icon) => {
      if (!(icon instanceof HTMLElement)) return;
      const tok = String(icon.dataset.feeToken || "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(tok) || seen.has(tok)) return;
      if (isHostOnlyPoolAddr(tok) || (notGeniusAddrSet.has(tok) && !TARGET_TOKEN_RE.test(tok))) {
        return;
      }
      const text = String(icon.textContent || "");
      if (text.indexOf("🪙") !== -1 || isGeniusFunToken(tok)) {
        rememberGeniusFunAddr(tok);
      }
      if (!isModesQueueToken(tok)) return;
      seen.add(tok);
      queueToken(tok, { forceModes: true, deferFlush: true });
    });
    if (seen.size) maybeFlushRequestQueue(reason || "preview-modes");
  }

  /**
   * Shared /modes response handling for both the main batch and the hot lane:
   * cache + paint confirmed results, then schedule pending/missing retries.
   */
  function processModesResponse(tokens, data, lane) {
    if (!isBadgeAccessAllowed()) return;
    debugInfo("request:ok", {
      lane,
      requested: tokens.length,
      returned: Object.keys(data.results || {}).length,
      missing: (data.missing || []).length,
      upstreamError: data.upstream_error || null
    });
    const confirmed = [];
    // 0.9.27 FAC：搭车补问的币只取 risk_level，不进 modeCache / 重试。
    const facOnly = data.__facOnly instanceof Set ? data.__facOnly : null;
    const facTouched = applyFacResponse(data);
    const revalidatingSet = new Set(
      (Array.isArray(data.revalidating) ? data.revalidating : []).map((t) => String(t).toLowerCase())
    );
    const checkedNow = Date.now();
    Object.entries(data.results || {}).forEach(([rawToken, result]) => {
      const token = String(rawToken).toLowerCase();
      if (noteFacFromResult(token, result)) facTouched.push(token);
      if (facOnly && facOnly.has(token)) return;
      if (geniusRecvAnswered.size > 5000) geniusRecvAnswered.clear();
      geniusRecvAnswered.add(token);
      if (
        isHostOnlyPoolAddr(token) ||
        (notGeniusAddrSet.has(token) && !TARGET_TOKEN_RE.test(token))
      ) {
        requestQueue.delete(token);
        cancelIncompleteModes(token);
        return;
      }
      const entry = normalizeResult(result);
      if (!entry) return;
      // 软过期从这一刻重新计时（不看 fetched_at：Worker 可能先回旧副本、后台再回源）
      entry.checked_at = checkedNow;
      // 宿主对不上触发的 refresh：在任何「宿主优先」的提前 return 之前判定 ack。
      settleHostRefresh(token, entry, revalidatingSet);
      if (
        result.platform === "geniusfun" ||
        entry.__geniusfun ||
        entry.platform === "geniusfun" ||
        isGeniusFunToken(token)
      ) {
        rememberGeniusFunAddr(token);
        entry.__geniusfun = true;
        if (!entry.platform) entry.platform = "geniusfun";
      }
      rememberPayoutSymbol(entry.dividend_token, entry.dividend_symbol);
      rememberPayoutSymbol(entry.top_payout_token, entry.top_payout_symbol);
      rememberPayoutSymbol(entry.quote_token, entry.quote_symbol);
      rememberPayoutSymbol(token, entry.tax_symbol);
      searchOverlayModesTokens.delete(token);
      const prev = modeCache.get(token);
      const selfDivIncoming =
        token && String(entry.dividend_token || "").toLowerCase() === token;
      if (prev && selfDivIncoming) {
        const qSym = compactDisplaySymbol(entry.quote_symbol || "");
        const nextDiv = compactDisplaySymbol(entry.dividend_symbol || "");
        const prevSelf = compactDisplaySymbol(
          prev.tax_symbol || prev.dividend_symbol || ""
        );
        if (!entry.tax_symbol && prev.tax_symbol) entry.tax_symbol = prev.tax_symbol;
        if (prevSelf && !sameSymbol(prevSelf, qSym) && (!nextDiv || sameSymbol(nextDiv, qSym))) {
          entry.dividend_symbol = prev.tax_symbol || prev.dividend_symbol;
        }
        if (qSym && sameSymbol(entry.top_payout_symbol || "", qSym)) {
          entry.top_payout_symbol = entry.dividend_symbol || "";
        }
      }
      if (prev && prev.source_host && prev.is_vault && !entry.is_vault) {
        const nextBag = normalizeBasketAssets(entry.basket_assets).length;
        // 宿主金库 vs 旧 KV 🔥：不要用销毁盖掉金库。
        if (nextBag === 0) return;
      }
      const emptyUnknownIncoming =
        entry.mode === "unknown" &&
        hostFeeAllocationBps(entry) <= 0 &&
        (Number(entry.buy_tax_bps) || 0) + (Number(entry.sell_tax_bps) || 0) <= 0;
      if (
        prev &&
        prev.source_host &&
        (hostFeeAllocationBps(prev) > 0 || prev.mode === "hook") &&
        emptyUnknownIncoming
      ) {
        // GMGN 已有 🔥/💎，空 unknown（旧负缓存）不得盖掉。
        noteHostPartialAnswered(token);
        return;
      }
      takeStockBasket(prev, entry);
      if (isTrustedStockVault(entry)) {
        entry.is_stocks_vault = true;
      }
      const emptyUnknown =
        entry.mode === "unknown" &&
        hostFeeAllocationBps(entry) <= 0 &&
        (Number(entry.buy_tax_bps) || 0) + (Number(entry.sell_tax_bps) || 0) <= 0;
      const fromChain = result.source === "chain" || result.source === "upstream";
      if (token) entry.address = token;
      if (prev && prev.source_host) absorbHigherBuySellTax(entry, prev);
      if (entry.__geniusfun || isGeniusFunToken(token)) {
        // chain unknown 不是定案（host-fee 仍可覆盖），但不要钉死 __needsChain，否则 6h 内无法停 /modes。
        entry.__modesSettled = !emptyUnknown;
        entry.__needsChain = emptyUnknown && !fromChain;
      } else {
        entry.__modesSettled = true;
        entry.__needsChain = false;
      }
      if (entry.__geniusfun) {
        const qTok = entry.quote_token || "";
        const q = geniusDisplayQuote(entry, null, entry.quote_symbol || "", "");
        if (q) {
          entry.quote_symbol = q;
          if (qTok) rememberPayoutSymbol(qTok, q);
          const top = formatPoolQuoteSymbol(entry.top_payout_symbol || "");
          if (
            !top ||
            quoteSymbolLooksNative(top) ||
            (top === GENIUS_NATIVE_QUOTE && q !== GENIUS_NATIVE_QUOTE)
          ) {
            entry.top_payout_symbol = q;
          }
        }
      }
      modeCache.set(token, entry);
      const tokKey = String(token).toLowerCase();
      if (emptyUnknown) {
        deferEmptyUnknownRetry(tokKey);
      } else {
        missingRetryState.delete(tokKey);
        const missTimer = gmgnMissingRequeueTimers.get(tokKey);
        if (missTimer) {
          try {
            window.clearTimeout(missTimer);
          } catch (_errT) {
            // ignore
          }
          gmgnMissingRequeueTimers.delete(tokKey);
        }
      }
      confirmed.push([token, entry]);
    });
    if (confirmed.length > 0) {
      const cardsByToken = new Map();
      document.querySelectorAll(`[${CARD_DATA}]`).forEach((card) => {
        if (!(card instanceof HTMLElement)) return;
        const marked = card.dataset[CARD_MARK] || card.getAttribute(CARD_DATA) || "";
        if (!marked) return;
        if (!cardsByToken.has(marked)) cardsByToken.set(marked, []);
        cardsByToken.get(marked).push(card);
      });
      confirmed.forEach(([token, entry]) => {
        const marked = cardsByToken.get(token) || [];
        const found = findCardsByCa(token);
        const merged = [];
        const seenC = new Set();
        for (const c of [...marked, ...found]) {
          if (!(c instanceof HTMLElement) || seenC.has(c)) continue;
          seenC.add(c);
          merged.push(c);
          try {
            const icon = findLocalBadgeForCard(c, token) || c.querySelector?.(`[${ICON_DATA}="1"]`);
            if (icon instanceof HTMLElement) delete icon.dataset.feeSig;
          } catch (_sig) {
            // ignore
          }
        }
        applyModeToKnownCards(token, entry, merged);
        applyModesResultToDom(token, entry);
        ingestFeeAndNotifyListHide(token, entry);
      });
      persistConfirmedModes(confirmed);
      broadcastBasketAddrCache(confirmed);
      if (taxRecvHidePrefs.enabled) {
        scheduleTaxRecvHideApply(40);
      }
      const currentToken = extractTokenFromUrl();
      if (currentToken && confirmed.some(([token]) => token === currentToken)) {
        if (isDebotTokenPage()) {
          scheduleDebotHeaderRepair("request-ok", 0);
        } else if (isGmgnTokenPage()) {
          scheduleGmgnHeaderRepair("request-ok", 0);
        }
      }
      // GMGN list: paint newly-cached viewport rows immediately (bounded).
      // Debot already applies via known marks; skip to avoid extra main-thread work.
      if (isGmgnHost()) {
        try {
          if (isTokenDetailRoute()) {
            paintUnpaintedTargetViewportQuick("request-ok", null, true);
          } else {
            paintGmgnCachedViewportCards("request-ok");
          }
        } catch (_errPaint) {
          // ignore
        }
      } else if (isDebotHost() && isTrenchListPage()) {
        try {
          paintDebotHostFeeViewport("request-ok");
        } catch (_errDebotPaint) {
          // ignore
        }
      }
    }
    if (facTouched.length) {
      const painted = new Set(confirmed.map(([t]) => t));
      facRepaint(facTouched.filter((t) => !painted.has(t)));
    }
    const notFacOnly = (t) => !(facOnly && facOnly.has(String(t).toLowerCase()));
    // 0.9.22：Worker 先回了旧副本、正在后台回源的币，20s 后补问一次拿新值。
    scheduleRevalidateFollowUps(
      Array.isArray(data.revalidating) ? data.revalidating.filter(notFacOnly) : data.revalidating
    );
    // Soft-miss：CF 先回缓存，miss 后台填 → pending 需更快重试；true missing 略缓。
    const pendingSet = new Set(
      (data.pending || []).filter(notFacOnly).map((t) => String(t).toLowerCase())
    );
    const missingSet = new Set(
      (data.missing || []).filter(notFacOnly).map((t) => String(t).toLowerCase())
    );
    pendingSet.forEach((t) => {
      if (!modeCache.has(t)) deferTokenRetry(t, "pending");
      else retryHostEntryPending(t);
    });
    missingSet.forEach((t) => {
      if (!modeCache.has(t) && !pendingSet.has(t)) deferTokenRetry(t, "missing");
      else if (!pendingSet.has(t) && hostVerifyAsked.has(t)) retryHostEntryPending(t);
    });
    // 请求了但结果里既无 results 也无 missing/pending
    tokens.forEach((t) => {
      const k = String(t).toLowerCase();
      if (!modeCache.has(k) && !pendingSet.has(k) && !missingSet.has(k)) {
        deferTokenRetry(k, "missing");
      }
    });
  }

  /**
   * 0.7.57: reset the hot lane (abort in-flight, optionally requeue its tokens).
   */
  function resetHotLane(reason, requeue = true) {
    hotLaneGeneration += 1;
    if (hotLaneAbortController) {
      try {
        hotLaneAbortController.abort(reason || "hot-lane-reset");
      } catch (_err) {
        // ignore
      }
      hotLaneAbortController = null;
    }
    if (requeue) hotLaneTokens.forEach((token) => requestQueue.add(token));
    hotLaneTokens = [];
    hotLaneActive = false;
    hotLaneStartedAt = 0;
  }

  /**
   * 0.7.57 热通道：主批（batchActive）在途时，把队列里的热 token（视口/新创建
   * 未画）用第二条并行 /modes 发出去，消除「新币撞上冷大批要排队」的竞态。
   * GMGN / Debot 列表页共用。主批空闲时不启用（走正常单飞路径）。
   */
  async function flushHotLane() {
    if (!isGmgnHost() && !isDebotHost()) return;
    if (!isExtensionContextValid() || !isTabVisible()) return;
    if (hotLaneActive) {
      const ageMs = hotLaneStartedAt ? Date.now() - hotLaneStartedAt : BATCH_STUCK_MS + 1;
      if (ageMs < BATCH_STUCK_MS) return;
      resetHotLane("hot-lane-stuck", true);
    }
    // 主批空闲 → 正常 flush 路径即可，热通道只做在途兜底。
    if (!batchActive) return;
    // 服务端关了热通道 / 急停 / 间隔未到：等主批回来再走正常 flush
    if (serverHotLaneOff || serverThrottleWaitMs() > 0) return;
    const hotCap = serverMaxBatch > 0 ? Math.min(HOT_LANE_MAX_TOKENS, serverMaxBatch) : HOT_LANE_MAX_TOKENS;
    // 主批在发 Genius（wait_chain 常要好几秒）：热通道只发 Flap/Four，且不限视口，
    // 两类互不排队。主批在发 Flap/Four：热通道照旧优先 Genius，其次视口热 token。
    const mainGenius = activeMainBatchKind === "genius";
    // 0.9.29：用户正在搜索 → 搜索弹层的 Flap/Four 先走热通道，不排在战壕主批后面
    // （js-mcp：搜索回包后等主批 677ms 才发）。上限放宽到一整批，搜索最多 36 枚。
    const searchCap = serverMaxBatch > 0 ? serverMaxBatch : MAX_BATCH_TOKENS;
    const searchHot = [];
    for (const token of searchOverlayModesTokens) {
      if (!requestQueue.has(token) || activeBatchTokens.includes(token)) continue;
      if (isGeniusFunToken(token) || !tokenNeedsModesFetch(token)) continue;
      searchHot.push(token);
      if (searchHot.length >= searchCap) break;
    }
    const hotTokens = [];
    for (const token of searchHot.length ? [] : requestQueue) {
      // 主批已带上的 token 不重复请求（CF/后端虽会合并，但省一份带宽）。
      if (activeBatchTokens.includes(token)) continue;
      const genius = isGeniusFunToken(token);
      if (mainGenius) {
        if (genius || !tokenNeedsModesFetch(token)) continue;
        hotTokens.push(token);
        if (hotTokens.length >= hotCap) break;
        continue;
      }
      if (
        isGmgnHotUnpaintedToken(token) ||
        isDebotHotUnpaintedToken(token) ||
        (genius && tokenNeedsModesFetch(token))
      ) {
        hotTokens.push(token);
        if (hotTokens.length >= hotCap) break;
      }
    }
    const geniusHot = mainGenius ? [] : hotTokens.filter((t) => isGeniusFunToken(t));
    const sendHot = searchHot.length ? searchHot : geniusHot.length ? geniusHot : hotTokens;
    if (sendHot.length === 0) return;
    sendHot.forEach((token) => {
      requestQueue.delete(token);
    });
    const controller = new AbortController();
    hotLaneAbortController = controller;
    const generation = (hotLaneGeneration += 1);
    hotLaneTokens = sendHot.slice();
    hotLaneActive = true;
    hotLaneStartedAt = Date.now();
    try {
      debugInfo("request:start", { tokens: sendHot, lane: "hot" });
      const data = await queryModes(sendHot, controller.signal);
      if (generation !== hotLaneGeneration) return;
      consecutiveFails = 0;
      processModesResponse(sendHot, data, "hot");
    } catch (error) {
      if (generation !== hotLaneGeneration) return;
      if (isContextInvalidError(error)) return;
      sendHot.forEach((token) => deferTokenRetry(token, "fail"));
      if (isAbortError(error)) {
        debugInfo("request:aborted", { tokens: sendHot, lane: "hot" });
      } else {
        debugInfo("request:failed", {
          tokens: sendHot,
          lane: "hot",
          error: normalizeError(error)
        });
      }
    } finally {
      if (generation === hotLaneGeneration) {
        if (hotLaneAbortController === controller) hotLaneAbortController = null;
        hotLaneTokens = [];
        hotLaneActive = false;
        hotLaneStartedAt = 0;
      }
    }
  }

  /**
   * 主批发 Genius 还是 Flap/Four（两类不混批）。
   * - 只有一类：发那一类。
   * - 两类都有：视口里有未画的 Flap/Four，或上一轮主批已经发过 Genius → 先发 Flap/Four；
   *   否则发 Genius。主批在途时热通道发另一类（flushHotLane）。
   */
  function pickGeniusForMainBatch(geniusTokens, otherTokens) {
    if (!geniusTokens.length) return false;
    if (!otherTokens.length) return true;
    if (lastMainBatchKind === "genius") return false;
    // 热通道关闭 / 节流时 Genius 只能走主批：严格轮流。
    if (serverHotLaneOff || serverThrottleWaitMs() > 0) return true;
    // 防饿死：Genius 在排队且已连续 2 轮发 Flap/Four，这轮给 Genius。
    if (mainOtherStreak >= 2) return true;
    for (let i = 0; i < otherTokens.length; i += 1) {
      const t = otherTokens[i];
      if (isGmgnHotUnpaintedToken(t) || isDebotHotUnpaintedToken(t)) return false;
    }
    return true;
  }

  async function flushTokenBatch() {
    batchTimer = null;
    pendingBatchDelayMs = -1;
    if (!isTabVisible()) return;
    recoverStuckBatch(false);
    if (batchActive) {
      const ageMs = batchStartedAt ? Date.now() - batchStartedAt : BATCH_STUCK_MS + 1;
      if (ageMs >= BATCH_STUCK_MS || !batchStartedAt) {
        recoverStuckBatch(true, "flush-start-zombie");
      } else {
        return;
      }
    }
    // 队列空或无目标 CA：绝不发 /modes
    if (batchActive || requestQueue.size === 0) return;
    // 只发 Flap/Four 尾号或已确认 geniusfun；host-fee 已可画的不再打 /modes
    for (const t of Array.from(requestQueue)) {
      if (!isModesQueueToken(t) || !tokenNeedsModesFetch(t)) {
        requestQueue.delete(t);
      }
    }
    if (requestQueue.size === 0) return;

    // Old content script after extension reload: stop all network work silently.
    if (!isExtensionContextValid()) {
      requestQueue.clear();
      batchActive = false;
      batchStartedAt = 0;
      activeBatchTokens = [];
      return;
    }

    // 服务端急停 / 最小间隔：队列留着，到点再发（不丢 token、不空转）
    const throttleWaitMs = serverThrottleWaitMs();
    if (throttleWaitMs > 0) {
      // 暂停到期时各标签页错开 0–2s，别在同一秒一起打到 Worker
      const jitterMs = serverPauseUntil > Date.now() ? Math.floor(Math.random() * 2000) : 0;
      scheduleBatchFlush({ delayMs: throttleWaitMs + 50 + jitterMs });
      return;
    }

    // Genius 单独成批：和 Flap 混打时 Worker 会把 Genius miss 丢 waitUntil，预览卡 1min。
    // 但 Genius 不能每轮都抢主批（见 lastMainBatchKind）。
    const ordered = orderTokensForBatch(Array.from(requestQueue));
    const geniusOnly = ordered.filter((t) => isGeniusFunToken(t));
    const others = ordered.filter((t) => !isGeniusFunToken(t));
    const useGenius = pickGeniusForMainBatch(geniusOnly, others);
    const pick = useGenius ? geniusOnly : others;
    const capBase = serverMaxBatch > 0 ? serverMaxBatch : MAX_BATCH_TOKENS;
    const cap = useGenius ? Math.min(24, capBase) : capBase;
    const tokens = pick.slice(0, cap);
    lastMainBatchKind = useGenius ? "genius" : "other";
    activeMainBatchKind = lastMainBatchKind;
    mainOtherStreak = useGenius || !geniusOnly.length ? 0 : mainOtherStreak + 1;
    tokens.forEach((token) => {
      requestQueue.delete(token);
    });

    // Supersede any zombie controller (should be rare after recoverStuckBatch).
    abortActiveRequest("superseded");
    const controller = new AbortController();
    activeAbortController = controller;
    const generation = (batchGeneration += 1);
    activeBatchTokens = tokens.slice();
    batchActive = true;
    batchStartedAt = Date.now();

    try {
      debugInfo("request:start", { tokens, generation });
      const data = await queryModes(tokens, controller.signal);
      if (generation !== batchGeneration) return;

      consecutiveFails = 0;
      activeBatchTokens = [];
      processModesResponse(tokens, data, "main");
    } catch (error) {
      if (generation !== batchGeneration) return;
      if (isContextInvalidError(error)) {
        activeBatchTokens = [];
        requestQueue.clear();
        batchActive = false;
        batchStartedAt = 0;
        return;
      }

      // Fail open: a badge request must never create a retry loop beside the host's
      // navigation/render work. Future scans may retry after per-token backoff.
      tokens.forEach((t) => deferTokenRetry(t, "fail"));
      activeBatchTokens = [];

      if (isAbortError(error)) {
        debugInfo("request:aborted", {
          tokens,
          error: normalizeError(error)
        });
      } else if (isTransientNetworkError(error)) {
        consecutiveFails += 1;
        debugInfo("request:failed-transient", {
          tokens,
          fails: consecutiveFails,
          error: normalizeError(error)
        });
      } else {
        consecutiveFails += 1;
        debugInfo("request:failed", {
          tokens,
          fails: consecutiveFails,
          error: normalizeError(error)
        });
      }
    } finally {
      if (generation === batchGeneration) {
        if (activeAbortController === controller) activeAbortController = null;
        activeBatchTokens = [];
        activeMainBatchKind = "";
        batchActive = false;
        batchStartedAt = 0;
        if (isExtensionContextValid() && isTabVisible() && requestQueue.size > 0) {
          if (consecutiveFails > 0) {
            scheduleBatchFlush({ delayMs: nextRetryDelayMs() });
          } else {
            maybeFlushRequestQueue("batch-finally");
          }
        }
      }
    }
  }

  async function queryModes(tokens, externalSignal, opts = {}) {
    if (!isExtensionContextValid()) {
      throw new Error("Extension context invalidated");
    }
    if (!licensePrefsReady) await waitLicensePrefs();
    if (externalSignal?.aborted) {
      const err = new Error("signal is aborted");
      err.name = "AbortError";
      throw err;
    }

    const controller = new AbortController();
    const onParentAbort = () => {
      try {
        controller.abort(externalSignal?.reason || "parent-abort");
      } catch (_err) {
        // ignore
      }
    };
    if (externalSignal) {
      externalSignal.addEventListener("abort", onParentAbort, { once: true });
    }

    const timeout = window.setTimeout(() => {
      try {
        controller.abort("timeout");
      } catch (_err) {
        // ignore
      }
    }, REQUEST_TIMEOUT_MS);

    try {
      lastModesSentAt = Date.now();
      // 0.9.12：CORS 简单请求（text/plain、不带 Authorization / X-Flap-Device-Id），
      // 浏览器不再每次先发 OPTIONS 预检，Worker 请求量减半。key 放 body；
      // URL 的 lic=1 只是给 Cloudflare WAF 规则看的标记（无 key 的请求可在 Worker 之前拦掉）。
      const refresh = opts.facOnly ? [] : takeRevalidateForSend(tokens);
      // 0.9.27 FAC：搭车补问（extras 只拿 risk_level）；facOnly = 单独的补问批。
      const facSend = opts.facOnly
        ? { need: tokens.slice(0, FAC_NEED_PER_REQ), extras: tokens.slice() }
        : takeFacNeedForSend(tokens);
      const sendTokens = opts.facOnly ? tokens : tokens.concat(facSend.extras);
      const body = {
        tokens: sendTokens,
        // null = 首次，只要版本号；之后带上次的，Worker 回增量
        fac_rev: facRev,
        platforms: Object.fromEntries(
          tokens.filter((t) => isGeniusFunToken(t)).map((t) => [t, "geniusfun"])
        ),
        tax_hints: modesTaxHints(tokens),
        // 0.9.9+：Worker 的急停 / 降频可以只管老版本（below_ver），新版本照常
        client_ver: EXTENSION_VERSION
      };
      // 0.9.22：宿主和链上缓存对不上的币（每批最多 8 个，Worker 也会再限）
      if (refresh.length) body.refresh = refresh.slice(0, 8);
      if (facSend.need.length) body.fac_need = facSend.need;
      if (licenseAccessKey) {
        body.license_key = licenseAccessKey;
        if (licenseDeviceId) body.device_id = licenseDeviceId;
      }
      const res = await fetchFlapApi(licenseAccessKey ? "/modes?lic=1" : "/modes", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store"
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        debugInfo("request:bad-response", {
          status: res.status,
          body: data
        });
        if (
          res.status === 401 &&
          data?.error &&
          String(data.error).startsWith("license_")
        ) {
          // Worker 读 KV 失败也回 401 license_*：不是授权无效，按普通失败退避并稍后重验。
          const code = String(data.error);
          if (
            code === "license_check_failed" ||
            code === "license_store_unavailable" ||
            code === "license_device_bind_failed"
          ) {
            scheduleLicenseReverify("modes-401-transient");
          } else {
            noteLicenseDeniedFromApi(data.error);
          }
        }
        const err = new Error(`batch query failed status=${res.status}`);
        if (res.status === 429) {
          err.name = "RateLimitError";
          // Push fail backoff up so a single 429 doesn't hammer the edge.
          consecutiveFails = Math.max(consecutiveFails, 3);
          noteServerPause(res, data);
        } else if (
          res.status === 503 &&
          (data?.error === "service_paused" || res.headers.get("Retry-After"))
        ) {
          err.name = "ServicePausedError";
          noteServerPause(res, data);
        }
        throw err;
      }
      noteServerClientConfig(data.client);
      if (facSend.extras.length) {
        Object.defineProperty(data, "__facOnly", { value: new Set(facSend.extras), enumerable: false });
      }
      return data;
    } catch (error) {
      // Badge lookup is optional. The batch owner applies quiet backoff; never surface an
      // extension error that could be mistaken for a host-page navigation failure.
      throw error;
    } finally {
      window.clearTimeout(timeout);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  /**
   * 紧凑展示符号：与 fee-core compactBasketSymbol 同规则（保留实际字符与大小写，最多 6 字）。
   */
  function compactDisplaySymbol(symbol) {
    return compactBasketSymbol(symbol);
  }

  function hostFeeAllocationBps(entry) {
    if (!entry) return 0;
    return (
      (Number(entry.dividend_bps) || 0) +
      (Number(entry.market_bps) || 0) +
      (Number(entry.deflation_bps) || 0) +
      (Number(entry.lp_bps) || 0) +
      (Number(entry.giggle_charity_bps) || 0) +
      (Number(entry.binance_charity_bps) || 0) +
      (Number(entry.gift_bps) || 0)
    );
  }

  /** 没有分配才 ⏳。已有 💎/👨‍🍳 先画，缺 →QQQB 仍打 /modes，不要干等几十秒。 */
  function isGeniusFeeEntry(entry, token) {
    if (entry && (entry.__geniusfun === true || entry.platform === "geniusfun")) return true;
    if (token && isGeniusFunToken(token)) return true;
    return false;
  }

  function isGeniusEmptyUnknown(entry) {
    if (!entry || entry.mode !== "unknown") return false;
    if (hostFeeAllocationBps(entry) > 0) return false;
    return (Number(entry.buy_tax_bps) || 0) + (Number(entry.sell_tax_bps) || 0) <= 0;
  }

  function isGeniusModesSettled(entry) {
    if (!entry || !isGeniusFeeEntry(entry)) return false;
    // 「只有平台费」只可能来自 /modes（platform_bps=10000）。chrome.storage 恢复的条目没有
    // __modesSettled，不认它会在刷新后一直 ⏳，而缓存命中又不再打 /modes。
    if (geniusPlatformOnly(entry)) return true;
    if (entry.__modesSettled !== true) return false;
    // 空 unknown（含 chain revert）都不能定案，等 GMGN host-fee。
    if (isGeniusEmptyUnknown(entry)) return false;
    return true;
  }

  function isHostFeeEntryPending(entry) {
    if (!entry || isFeeLoadingEntry(entry)) return false;
    if (entry && entry.__pons_v2 === true) return false;
    if (
      entry.__poolOnly === true ||
      entry.platform === "brew" ||
      entry.platform === "four_pool"
    ) {
      return false;
    }
    if (isGeniusFeeEntry(entry)) {
      if (isGeniusModesSettled(entry)) return false;
      if ((Number(entry.gift_bps) || 0) > 0) return false;
      if (!entry.is_vault && (Number(entry.market_bps) || 0) > 0) return false;
      // v3 持有人分红 / 回流 LP：宿主已给份额，先画，/modes 再补定案。
      if ((Number(entry.dividend_bps) || 0) > 0 || (Number(entry.lp_bps) || 0) > 0) return false;
      if (isGeniusEmptyUnknown(entry) && isFreshUnknown(entry, entry.address)) {
        return false;
      }
      return true;
    }
    // GMGN 标了 flap_lp_burn 的 Hook 代币：宿主条目本身就是定案（🔥LP），没有分配不算待定。
    if (entry.mode === "hook") return false;
    if (entry.source_host) return hostFeeAllocationBps(entry) <= 0;
    return false;
  }

  /** 已能画类型，但分红名/底池地址未齐，还要等 /modes。 */
  function hostFeeStillNeedsModes(entry) {
    if (!entry || isFeeLoadingEntry(entry)) return false;
    if (entry.__pons_v2 === true) return false;
    if (
      entry.__poolOnly === true ||
      entry.platform === "brew" ||
      entry.platform === "four_pool"
    ) {
      return false;
    }
    if (isGeniusFeeEntry(entry) && hostFeeAllocationBps(entry) <= 0) {
      if (geniusPlatformOnly(entry)) return false;
      if (isFreshUnknown(entry, entry.address)) return false;
      return true;
    }
    if (entry.source_host) return !hostFeeCanSkipModes(entry);
    return entry.__needsChain === true;
  }

  function normalizeResult(result) {
    if (!result || !confirmedModes.has(result.mode)) return null;
    if (typeof Core.reclassNamedTaxFund === "function") Core.reclassNamedTaxFund(result);
    if (!confirmedModes.has(result.mode)) return null;
    const label =
      typeof result.label === "string" && result.label
        ? result.label
        : modeMeta[result.mode]?.fallback || modeMeta.unknown.fallback;
    const title =
      typeof result.title === "string" && result.title
        ? result.title
        : modeMeta[result.mode]?.title || modeMeta.unknown.title;
    const topSegment =
      typeof result.top_segment === "string" && result.top_segment
        ? result.top_segment
        : "unknown";
    const topPayoutSymbol =
      typeof result.top_payout_symbol === "string" ? result.top_payout_symbol.trim() : "";
    return {
      mode: result.mode,
      label,
      title,
      dividend_bps: Number(result.dividend_bps) || 0,
      market_bps: Number(result.market_bps) || 0,
      deflation_bps: Number(result.deflation_bps) || 0,
      lp_bps: Number(result.lp_bps) || 0,
      giggle_charity_bps: Number(result.giggle_charity_bps) || 0,
      binance_charity_bps: Number(result.binance_charity_bps) || 0,
      gift_bps: Number(result.gift_bps) || 0,
      platform_bps: Number(result.platform_bps) || 0,
      platform:
        typeof result.platform === "string" ? result.platform.trim().toLowerCase() : "",
      creator_recv:
        typeof result.creator_recv === "string" ? result.creator_recv.toLowerCase() : "",
      creator_recv_kind: geniusCreatorRecvKind(result),
      is_vault: Boolean(result.is_vault),
      is_stocks_vault: Boolean(result.is_stocks_vault),
      buy_tax_bps: Number(result.buy_tax_bps) || 0,
      sell_tax_bps: Number(result.sell_tax_bps) || 0,
      top_segment: topSegment,
      top_payout_symbol: topPayoutSymbol,
      tax_symbol: typeof result.tax_symbol === "string" ? result.tax_symbol.trim() : "",
      dividend_symbol:
        typeof result.dividend_symbol === "string" ? result.dividend_symbol : "",
      dividend_token:
        typeof result.dividend_token === "string" ? result.dividend_token.toLowerCase() : "",
      quote_symbol: typeof result.quote_symbol === "string" ? result.quote_symbol : "",
      quote_token: typeof result.quote_token === "string" ? result.quote_token.toLowerCase() : "",
      vault_address:
        typeof result.vault_address === "string" ? result.vault_address.toLowerCase() : "",
      basket_assets: normalizeBasketAssets(result.basket_assets),
      hook: result.mode === "hook" ? Core.normalizeFlapHook(result.hook) : null,
      source_host: typeof result.source_host === "string" ? result.source_host : "",
      __poolOnly: result.__poolOnly === true,
      __needsChain: result.__needsChain === true,
      __awaitSecurity: result.__awaitSecurity === true,
      __basketPendingUntil:
        typeof result.__basketPendingUntil === "number" ? result.__basketPendingUntil : 0,
      fetched_at: typeof result.fetched_at === "number" ? result.fetched_at : null
    };
  }

  function applyModeToKnownCards(token, entry, knownCards = null) {
    const tok = String(token || "").toLowerCase();
    // 无卡时不要用整页 RH 顶栏门禁把 BSC 税币挡掉（/modes 与 host-fee 都走这里）。
    if (
      !isFeeTargetToken(tok) &&
      !TARGET_TOKEN_RE.test(tok) &&
      !ponsV2AddrSet.has(tok) &&
      !isGeniusFunToken(tok)
    ) {
      return;
    }
    // 0.6.5: CA 定位 — mark + href 含完整 CA 的行（不靠 climb 猜）
    const fromCa = findCardsByCa(tok);
    const fromMark = knownCards
      ? Array.from(knownCards)
      : isGmgnHost() || isDebotHost()
        ? getScanRoots(false).flatMap((root) =>
            root?.querySelectorAll
              ? Array.from(root.querySelectorAll(`[${CARD_DATA}="${tok}"]`))
              : []
          )
        : Array.from(document.querySelectorAll(`[${CARD_DATA}="${tok}"]`));
    const seen = new Set();
    const cards = [];
    for (const c of [...fromCa, ...fromMark]) {
      if (c instanceof HTMLElement && !seen.has(c)) {
        seen.add(c);
        cards.push(c);
      }
    }
    cards.forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      // 行身份 CA 必须就是 tok；否则拆掉误挂
      const idCa = extractCardHrefToken(card);
      if (idCa && idCa !== tok) {
        if (!isFeeTargetToken(idCa, card)) wipeNonTargetCardBadges(card, idCa);
        else clearCardIcon(card);
        return;
      }
      // Soft match after SPA: trust mark if short CA still matches (avoid full extract thrash).
      const live = siteStrategy.extractToken(card);
      if (live == null && (idCa === tok || cardStillMatchesToken(card, tok))) {
        renderMode(card, tok, entry);
        return;
      }
      if (live === tok) {
        renderMode(card, tok, entry);
      } else if (live != null) {
        clearCardIcon(card);
      }
    });
    // Token SPA: marks may be missing after host re-render — force header path.
    try {
      if (isDebotTokenPage()) {
        const urlTok = extractTokenFromUrl();
        const poolHost =
          entry &&
          (entry.__poolOnly === true ||
            entry.platform === "brew" ||
            entry.platform === "four_pool");
        if (urlTok && urlTok === tok && (!hasDebotTokenHeaderBadge() || poolHost)) {
          tryPaintDebotTokenHeader("api-apply");
        }
      }
      if (isGmgnTokenPage()) {
        const urlTok = extractTokenFromUrl();
        if (urlTok && urlTok === tok) {
          // Always re-assert header after fee data lands (0.5.5).
          tryPaintGmgnTokenHeader("api-apply");
        }
      }
      // Search/history overlay: paint as soon as fee returns (0.4.38).
      if (quickHasOpenOverlay()) {
        overlayFastUntil = Math.max(overlayFastUntil, Date.now() + 2000);
        if (isGmgnHost()) {
          scheduleGmgnOverlayPaint("api-apply", 0, false);
        } else {
          try {
            fastPaintOverlayFromCache();
          } catch (_err2) {
            // ignore
          }
          scheduleScan(0, {
            force: true,
            immediate: true,
            light: true,
            bypassForceGap: true
          });
        }
      }
    } catch (_err) {
      // ignore
    }
  }

  function bpsToPercentStr(bps) {
    const value = Number(bps) || 0;
    if (value % 100 === 0) return `${value / 100}%`;
    const text = (value / 100).toFixed(1).replace(/\.0$/, "");
    return `${text}%`;
  }

  /** 销毁箭头 = 本币名。不知道就空着，禁止用底池/分红（USDT）冒充。 */
  function burnPayoutSymbol(entry, quoteHint) {
    const tax = String((entry && entry.tax_symbol) || "").trim();
    const pay =
      entry && entry.top_segment === "burn"
        ? String(entry.top_payout_symbol || "").trim()
        : "";
    const src = tax || pay;
    if (!src) return "";
    const shown = tickerSymbolForArrow(src);
    if (!shown) return "";
    const q = compactDisplaySymbol(
      (entry && entry.quote_symbol) || quoteHint || ""
    );
    if (q && sameSymbol(shown, q)) return "";
    const div = compactDisplaySymbol((entry && entry.dividend_symbol) || "");
    if (div && sameSymbol(shown, div) && !sameSymbol(tax, div)) {
      return "";
    }
    return shown;
  }

  /**
   * Segment text: 100% (10000 bps) → emoji only; else emoji+percent.
   * e.g. 💎100% → 💎 ; 💎90% stays 💎90% ; arrow still allowed: 💎→BNB
   */
  function formatSegmentBase(emoji, bps) {
    const value = Number(bps) || 0;
    if (value >= 10000) return String(emoji || "");
    return `${emoji}${bpsToPercentStr(value)}`;
  }

  /** True if card is nested inside another element already marked as a fee card. */
  function isNestedFeeCard(card) {
    if (!(card instanceof HTMLElement)) return false;
    let p = card.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      if (p.dataset?.[CARD_MARK] || p.getAttribute?.(CARD_DATA)) return true;
      p = p.parentElement;
    }
    return false;
  }

  /**
   * Debot absolute mode: one visual card often has nested CARD_MARK nodes
   * (MuiCard + metrics row). Painting both → two absolute badges stacked.
   * Clear nested marks/icons under `card` so only the outermost paints.
   */
  function clearNestedFeeMarksUnder(card, tokenHint) {
    if (!(card instanceof HTMLElement)) return;
    const token =
      tokenHint ||
      card.dataset[CARD_MARK] ||
      card.getAttribute(CARD_DATA) ||
      "";
    try {
      card.querySelectorAll(`[${CARD_DATA}]`).forEach((el) => {
        if (!(el instanceof HTMLElement) || el === card) return;
        // Only strip our nested marks (not unrelated marked hosts if any).
        if (token) {
          const t = el.dataset[CARD_MARK] || el.getAttribute(CARD_DATA) || "";
          if (t && t !== token) return;
        }
        try {
          el.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
            try {
              n.remove();
            } catch (_err) {
              // ignore
            }
          });
        } catch (_err2) {
          // ignore
        }
        try {
          delete el.dataset[CARD_MARK];
          el.removeAttribute(CARD_DATA);
        } catch (_err3) {
          // ignore
        }
      });
    } catch (_err) {
      // ignore
    }
  }

  /**
   * After absolute place: drop leftover same-token icons under this card tree
   * (Tax-mode sibling mounts, nested marks). Never touch other column cards.
   */
  function purgeAbsoluteDuplicatesOnCard(card, keepIcon, token) {
    if (!(card instanceof HTMLElement) || !token) return;
    clearNestedFeeMarksUnder(card, token);
    try {
      card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
        if (n === keepIcon) return;
        try {
          n.remove();
        } catch (_err) {
          // ignore
        }
      });
    } catch (_err) {
      // ignore
    }
    // Siblings of card (placeBesideTaxChip beforebegin climbed out of inner mount).
    for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
      if (!(sib instanceof HTMLElement) || sib === keepIcon) continue;
      if (sib.dataset?.[ICON_MARK] !== "1" && !sib.matches?.(`[${ICON_DATA}="1"]`)) continue;
      if (sib.dataset.feeToken && sib.dataset.feeToken !== token) continue;
      try {
        sib.remove();
      } catch (_err) {
        // ignore
      }
    }
    // Parent children near this card with same token (Debot metrics mount outside mark).
    const parent = card.parentElement;
    if (parent) {
      Array.from(parent.children).forEach((ch) => {
        if (!(ch instanceof HTMLElement) || ch === card || ch === keepIcon) return;
        if (ch.dataset?.[ICON_MARK] !== "1" && ch.getAttribute?.(ICON_DATA) !== "1") return;
        if (ch.dataset.feeToken && ch.dataset.feeToken !== token) return;
        try {
          const cr = card.getBoundingClientRect();
          const ir = ch.getBoundingClientRect();
          if (Math.abs(ir.top - cr.top) > cr.height + 12) return;
          if (ir.right < cr.left - 12 || ir.left > cr.right + 12) return;
          ch.remove();
        } catch (_err) {
          // ignore
        }
      });
    }
  }

  /**
   * Normalize pool/quote display symbol.
   * allowCjk: keep Chinese names (API 币安人生); latin path uppercases A-Z0-9 only.
   */
  function normalizeQuoteSymbol(raw, options = {}) {
    const allowCjk = options.allowCjk === true;
    let symbol = String(raw || "").trim();
    if (!symbol) return "";

    if (allowCjk) {
      // Letters, digits, CJK — drop spaces/punctuation (流动池 suffix stripped by caller).
      symbol = symbol.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "");
      if (!symbol) return "";
      if (symbol.length > MAX_QUOTE_SYMBOL_LEN) {
        symbol = symbol.slice(0, MAX_QUOTE_SYMBOL_LEN);
      }
      // 0.9.19：保留代币实际大小写（xTENCENT）；原生报价（BNB/BTCB/USDT）统一大写。
      if (REAL_POOL_QUOTE_SYMS.has(symbol.toUpperCase())) symbol = symbol.toUpperCase();
      if (/^(BSC|LOGO)$/i.test(symbol)) return "";
      return symbol;
    }

    symbol = symbol.replace(/[^A-Za-z0-9]/g, "");
    if (!symbol) return "";
    if (symbol.length > MAX_QUOTE_SYMBOL_LEN) {
      symbol = symbol.slice(0, MAX_QUOTE_SYMBOL_LEN);
    }
    if (REAL_POOL_QUOTE_SYMS.has(symbol.toUpperCase())) symbol = symbol.toUpperCase();
    if (/^(BSC|LOGO)$/i.test(symbol)) return "";
    return symbol;
  }

  function getGmgnChainKey() {
    const chain = resolvePageChain();
    if (chain) return chain;
    if (location.hostname.endsWith("gmgn.ai")) return "bsc";
    return "";
  }

  function matchGmgnSpecialQuoteIcon(img) {
    if (!(img instanceof HTMLElement)) return "";
    const dataIcon = img.getAttribute("data-icon") || "";
    const src = img.currentSrc || img.getAttribute("src") || "";
    const hay = `${dataIcon} ${src}`;
    const hrefEl = img.closest?.("[href*='/token/']") || img;
    const href = readCardTokenHref(hrefEl) || hrefEl.getAttribute?.("href") || "";
    const rh =
      payoutContextIsRobinhood(img) ||
      isRobinhoodTokenRouteHref(href) ||
      (!isBscTokenRouteHref(href) && isGmgnRobinhoodPage());
    for (let i = 0; i < GMGN_ICON_QUOTE_RULES.length; i += 1) {
      const [re, symbol] = GMGN_ICON_QUOTE_RULES[i];
      if (!re.test(hay)) continue;
      if (/robinhoodeth|icon_robinhood/i.test(hay) && !rh) continue;
      return symbol;
    }
    return "";
  }

  function isRealPoolQuoteSymbol(sym) {
    const s = String(sym || "").toUpperCase();
    return REAL_POOL_QUOTE_SYMS.has(s);
  }

  function displayPoolQuoteSymbol(sym) {
    const s = String(sym || "").toUpperCase();
    if (s === "WBNB") return "BNB";
    return sym || "";
  }

  function isVaultPoolToken(entry) {
    return Boolean(entry && (entry.is_vault || entry.is_stocks_vault));
  }

  /** 币股篮子金库：GMGN 股票芯片不是 LP，底池固定 BNB。普通税收金库（QQQB 池）不要套这条。 */
  function forceVaultNativePoolQuote(entry) {
    return isTrustedStockVault(entry);
  }

  /** 徽章底池文案：原生报价保持 BNB/USD1/BTCB；其它显示实际字符（SPCXB、XAUt0，最多 6 字）。 */
  function formatPoolQuoteSymbol(sym) {
    const shown = displayPoolQuoteSymbol(sym);
    if (!shown) return "";
    if (isRealPoolQuoteSymbol(shown)) return displayPoolQuoteSymbol(shown).toUpperCase();
    return compactBasketSymbol(shown) || shown;
  }

  /** GMGN `/quotes/xaut0.png` 文件名 → XAUT0（文件名没有大小写，目录 title 优先） */
  function quoteSymbolFromQuotesFilename(name) {
    return normalizeQuoteSymbol(String(name || "").toUpperCase(), { allowCjk: true });
  }

  function ingestGmgnQuotesCatalog(json) {
    const configs = json && json.configs && typeof json.configs === "object" ? json.configs : null;
    if (!configs) return 0;
    const chainKey = getGmgnChainKey() || "bsc";
    gmgnQuoteByStem.clear();
    gmgnQuoteByAddr.clear();
    const chainKeys = new Set([chainKey, "bsc"]);
    if (getActiveChainSet().has("robinhood")) chainKeys.add("robinhood");
    const rows = [];
    chainKeys.forEach((k) => {
      if (Array.isArray(configs[k])) rows.push(...configs[k]);
    });
    let n = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const item = rows[i];
      if (!item || typeof item !== "object") continue;
      const title = String(item.title || "").trim();
      const ca = String(item.ca || "")
        .trim()
        .toLowerCase();
      const file = String(
        (item.config && (item.config.iconSrcDark || item.config.iconSrcLight)) || ""
      );
      const stem = (file.split("/").pop() || "").replace(/\.[a-z0-9]+$/i, "").toLowerCase();
      if (stem && title) {
        gmgnQuoteByStem.set(stem, title);
        n += 1;
      }
      // 0x0 是各链原生报价（BSC=BNB / RH=WETH），混选时后写会把 BSC 底池打成 WETH。
      if (
        ca &&
        /^0x[a-f0-9]{40}$/.test(ca) &&
        ca !== "0x0000000000000000000000000000000000000000" &&
        title
      ) {
        gmgnQuoteByAddr.set(ca, title);
      }
    }
    if (chainKeys.has("robinhood")) {
      Object.keys(ROBINHOOD_QUOTE_BY_ADDR).forEach((a) => {
        gmgnQuoteByAddr.set(a, ROBINHOOD_QUOTE_BY_ADDR[a]);
      });
    }
    gmgnQuotesCatalogChain = chainKey;
    if (n) gmgnQuotesLoadedAt = Date.now();
    return n;
  }

  function ensureGmgnQuotesCatalog() {
    if (!isGmgnHost()) return;
    const chain = getGmgnChainKey() || "bsc";
    if (gmgnQuotesCatalogChain && gmgnQuotesCatalogChain !== chain) {
      gmgnQuotesLoadedAt = 0;
      gmgnQuoteByStem.clear();
      gmgnQuoteByAddr.clear();
      payoutSymbolByAddr.clear();
      gmgnQuotesCatalogChain = "";
    }
    const now = Date.now();
    if (gmgnQuotesInflight) return;
    if (gmgnQuotesLoadedAt && now - gmgnQuotesLoadedAt < GMGN_QUOTES_TTL_MS) return;
    gmgnQuotesInflight = true;
    const url = `${location.origin}${GMGN_QUOTES_JSON_PATH}`;
    fetch(url, { credentials: "omit", cache: "force-cache" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`quotes.json ${r.status}`))))
      .then((json) => {
        ingestGmgnQuotesCatalog(json);
      })
      .catch((_err) => {
        // 目录失败时仍用文件名/DOM 角色；下次扫描再试
      })
      .finally(() => {
        gmgnQuotesInflight = false;
      });
  }

  function catalogTitleForQuoteStem(stem) {
    const key = String(stem || "")
      .trim()
      .toLowerCase();
    if (!key) return "";
    return gmgnQuoteByStem.get(key) || "";
  }

  function catalogTitleForQuoteAddr(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return "";
    if (a === "0x0000000000000000000000000000000000000000") return "";
    return gmgnQuoteByAddr.get(a) || "";
  }

  function symbolFromGmgnQuotesStem(stem) {
    const titled = catalogTitleForQuoteStem(stem);
    if (titled) return titled;
    return quoteSymbolFromQuotesFilename(stem);
  }

  function isGmgnLaunchpadLogoSrc(src) {
    const s = String(src || "");
    return /\/static\/lpp\//i.test(s) || /\/static\/img\/dex\/logo\//i.test(s);
  }

  function stockChipMatchesBasket(sym, entry) {
    const s = String(sym || "").toUpperCase();
    if (!s) return false;
    const assets = entry && Array.isArray(entry.basket_assets) ? entry.basket_assets : [];
    for (let i = 0; i < assets.length; i += 1) {
      const raw = String((assets[i] && (assets[i].symbol || assets[i].name)) || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
      if (!raw) continue;
      if (s === raw || s === `${raw}B` || s.startsWith(raw) || raw.startsWith(s)) return true;
    }
    return false;
  }

  function looksLikeStockQuoteChip(sym, entry) {
    const s = compactBasketSymbol(sym);
    if (!s || isRealPoolQuoteSymbol(s)) return false;
    // 只认本卡篮子/分红符号（虚拟列表残留内图），不靠全球股票名单。
    if (stockChipMatchesBasket(s, entry)) return true;
    const div = compactBasketSymbol(entry && entry.dividend_symbol);
    return Boolean(div && sameSymbol(s, div));
  }

  function vaultDefaultPoolQuote(card) {
    if (siteStrategy.name === "gmgn") {
      const href = card ? readCardTokenHref(card) : "";
      if (isRobinhoodTokenRouteHref(href)) return "ETH";
      if (isBscTokenRouteHref(href)) return "BNB";
      return GMGN_CHAIN_NATIVE_QUOTE[getGmgnChainKey()] || "BNB";
    }
    return "BNB";
  }

  function geniusDisplayQuote(entry, card, fromApiHint, fromAddrHint) {
    const qTok = String((entry && (entry.quote_token || entry.quote_address)) || "")
      .trim()
      .toLowerCase();
    const mapped = geniusQuoteSymbolFromAddr(qTok);
    if (mapped) return formatPoolQuoteSymbol(mapped);

    const fromDomG = card ? extractQuoteSymbolFromDom(card) : "";
    if (fromDomG && !quoteSymbolLooksNative(fromDomG) && fromDomG !== GENIUS_NATIVE_QUOTE) {
      return formatPoolQuoteSymbol(fromDomG);
    }

    const apiRaw =
      fromApiHint ||
      (entry && typeof entry.quote_symbol === "string" ? entry.quote_symbol.trim() : "");
    const fromApi = apiRaw ? formatPoolQuoteSymbol(apiRaw) : "";
    // Pancake 毕业：API/DOM 明确 BNB。曲线上 GMGN 常把 qa 写成 WBNB，仍应画 BNCB。
    if (fromApi === "BNB" || fromDomG === "BNB") return "BNB";
    if (fromApi && fromApi !== GENIUS_NATIVE_QUOTE && fromApi !== "WBNB" && !quoteSymbolLooksNative(fromApi)) {
      return fromApi;
    }

    const fromAddr = fromAddrHint || catalogTitleForQuoteAddr(qTok);
    if (fromAddr && fromAddr !== GENIUS_NATIVE_QUOTE && !quoteSymbolLooksNative(fromAddr)) {
      return formatPoolQuoteSymbol(fromAddr);
    }

    if (fromApi === GENIUS_NATIVE_QUOTE || fromDomG === GENIUS_NATIVE_QUOTE) {
      return GENIUS_NATIVE_QUOTE;
    }
    return GENIUS_NATIVE_QUOTE;
  }

  /**
   * 底池符号：稳的路径优先，不稳才回退。
   * 1) Tax 外 /static/quotes/{stem}.png 文件名（js-mcp：与 GMGN 底池芯片同源）
   * 2) quote_address → quotes.json 目录（WSS 常有地址、无 quote_symbol）
   * 3) host-fee / HTTP / 链 quote_symbol（BNB/WBNB 视为未齐）
   * 4) 有非零 quote_token 但目录未命中 → 先空着，禁止闪 BNB
   * 5) 无外图且地址为空/WBNB → GMGN 默认 BNB；Debot 战壕靠流动池 DOM，搜索等 /modes，不默认 BNB
   * 金库：Tax 内图是篮子，不当底池。
   * 已画出的 USDT/QQQB 不能被空 DOM 的默认 BNB 回退覆盖。
   */
  function pickStablePoolQuote(entry, card) {
    const apiRaw =
      entry && typeof entry.quote_symbol === "string" ? entry.quote_symbol.trim() : "";
    const fromApi = apiRaw ? normalizeQuoteSymbol(apiRaw, { allowCjk: true }) : "";
    const qTok = (entry && (entry.quote_token || entry.quote_address)) || "";
    const fromAddr = catalogTitleForQuoteAddr(qTok);

    if (forceVaultNativePoolQuote(entry)) {
      if (fromApi && isRealPoolQuoteSymbol(fromApi)) return formatPoolQuoteSymbol(fromApi);
      if (fromAddr && isRealPoolQuoteSymbol(fromAddr)) return formatPoolQuoteSymbol(fromAddr);
      return vaultDefaultPoolQuote(card);
    }

    const rhPool =
      (entry && entry.__pons_v2 === true) ||
      (card && isRobinhoodTokenRouteHref(readCardTokenHref(card)));
    if (rhPool) {
      const rh = robinhoodQuoteSymbolFromAddr(qTok);
      if (rh) return formatPoolQuoteSymbol(rh);
      if (fromAddr) return formatPoolQuoteSymbol(fromAddr);
      if (fromApi && !/^(ETH|WETH|BNB|WBNB)$/i.test(fromApi)) {
        return formatPoolQuoteSymbol(fromApi);
      }
      const fromDomRh = card ? extractQuoteSymbolFromDom(card) : "";
      if (fromDomRh && !/^(ETH|WETH)$/i.test(fromDomRh)) {
        return formatPoolQuoteSymbol(fromDomRh);
      }
      if (quoteTokenLooksNative(qTok)) {
        if (fromDomRh && /^(ETH|WETH)$/i.test(fromDomRh)) {
          return formatPoolQuoteSymbol(fromDomRh);
        }
        return "ETH";
      }
      if (fromDomRh) return formatPoolQuoteSymbol(fromDomRh);
      return fromApi ? formatPoolQuoteSymbol(fromApi) : "";
    }

    const geniusPool =
      (entry && isGeniusFeeEntry(entry, entry.address)) ||
      (entry && isGeniusFunToken(entry.address)) ||
      (card &&
        isGeniusFunToken(
          extractCardHrefToken(card) ||
            extractAnyToken(readCardTokenHref(card) || "") ||
            extractAnyToken(card.getAttribute?.(CARD_DATA) || "")
        ));
    if (geniusPool) {
      return geniusDisplayQuote(entry, card, fromApi, fromAddr);
    }

    const fromDom = card ? extractQuoteSymbolFromDom(card) : "";
    if (fromDom && !quoteSymbolLooksNative(fromDom)) {
      const leftoverStockPool =
        quoteTokenLooksNative(qTok) && looksLikeStockQuoteChip(fromDom, entry);
      if (!leftoverStockPool) return formatPoolQuoteSymbol(fromDom);
    }
    if (fromDom && isRealPoolQuoteSymbol(fromDom)) return formatPoolQuoteSymbol(fromDom);
    if (fromAddr && !quoteSymbolLooksNative(fromAddr)) return formatPoolQuoteSymbol(fromAddr);
    if (fromApi && !quoteSymbolLooksNative(fromApi)) return formatPoolQuoteSymbol(fromApi);

    if (!quoteTokenLooksNative(qTok)) {
      ensureGmgnQuotesCatalog();
      const retry =
        catalogTitleForQuoteAddr(qTok) || symbolFromKnownPayoutAddress(qTok, entry);
      if (retry && !quoteSymbolLooksNative(retry)) return formatPoolQuoteSymbol(retry);
      return "";
    }

    if (fromDom) return formatPoolQuoteSymbol(fromDom);
    if (fromApi && isRealPoolQuoteSymbol(fromApi)) return formatPoolQuoteSymbol(fromApi);
    if (siteStrategy.name === "gmgn") {
      if (quoteTokenConfirmedNative(qTok)) {
        const href = card ? readCardTokenHref(card) : "";
        if (isRobinhoodTokenRouteHref(href)) return "ETH";
        if (isBscTokenRouteHref(href)) return "BNB";
        return GMGN_CHAIN_NATIVE_QUOTE[getGmgnChainKey()] || "BNB";
      }
      if (fromApi) return formatPoolQuoteSymbol(fromApi);
      const href = card ? readCardTokenHref(card) : "";
      const hrefTok = href ? extractAnyToken(href) : "";
      if (isBscTokenRouteHref(href) && TARGET_TOKEN_RE.test(hrefTok || "")) {
        return "BNB";
      }
      return "";
    }
    if (fromApi) return formatPoolQuoteSymbol(fromApi);
    return "";
  }

  /**
   * True when painted pool segment disagrees with the quote we should show.
   */
  function poolBadgeNeedsQuoteRefresh(icon, entry, card) {
    if (!(icon instanceof HTMLElement) || !entry) return false;
    if (displayPrefs && displayPrefs.pool === false) return false;
    const want = pickStablePoolQuote(entry, card);
    if (paintedPoolLooksNonNative(icon)) {
      if (want && quoteSymbolLooksNative(want)) {
        const fromDom = extractQuoteSymbolFromDom(card);
        if (fromDom && isRealPoolQuoteSymbol(fromDom) && quoteSymbolLooksNative(fromDom)) {
          return paintedPoolDisagrees(icon, want);
        }
        return false;
      }
      if (want) return paintedPoolDisagrees(icon, want);
      return false;
    }
    if (want) return paintedPoolDisagrees(icon, want);
    if (
      !forceVaultNativePoolQuote(entry) &&
      !quoteTokenLooksNative(entry.quote_token || entry.quote_address)
    ) {
      return paintedPoolDisagrees(icon, "BNB") === false;
    }
    return false;
  }

  function expectedPoolQuote(entry, card) {
    return pickStablePoolQuote(entry, card || null);
  }

  function resolveQuoteSymbol(card, entry) {
    return pickStablePoolQuote(entry, card);
  }

  /** K 线顶栏：Genius / 无报价时不要用 BNB 填空（0xfb9f 被画成 🪙BNB | 🎁→BNB）。 */
  function headerPoolQuoteForPaint(token, entry, host) {
    let q = "";
    if (host instanceof HTMLElement) q = resolveQuoteSymbol(host, entry);
    if (!q && entry) q = formatPoolQuoteSymbol(entry.quote_symbol || "") || "";
    if (q) return q;
    const tok = String(token || "").toLowerCase();
    if (isGeniusFeeEntry(entry, tok) || isGeniusFunToken(tok)) return "";
    if (TARGET_TOKEN_RE.test(tok)) return "BNB";
    return "";
  }

  /**
   * Read quote/pool symbol from site DOM only (no chain-native default).
   * Debot: aria-label "BNB 流动池" / "币安人生 流动池" / img alt.
   * GMGN: RWA "/static/quotes/xxx.png", special icons (USD1/USDT).
   */
  function extractQuoteSymbolFromDom(card) {
    if (!card || !card.querySelector) return "";
    const now = Date.now();
    const tok = cardDomCacheTok(card);
    const hit = poolQuoteDomCache.get(card);
    if (
      hit &&
      hit.tok === tok &&
      now - hit.at < (hit.quote ? POOL_QUOTE_DOM_CACHE_MS : POOL_QUOTE_DOM_EMPTY_CACHE_MS)
    ) {
      return hit.quote;
    }
    const quote = isGmgnHost()
      ? extractGmgnPoolQuoteFromDom(card)
      : extractDebotPoolQuoteFromDom(card);
    poolQuoteDomCache.set(card, { tok, at: now, quote });
    return quote;
  }

  function extractGmgnPoolQuoteFromDom(card) {
    const gmgnBar = card.closest
      ? card.closest('[data-sentry-component="BaseInfoBar"]')
      : null;
    const quoteRoot = gmgnBar || card;
    if (!quoteRoot.querySelectorAll) return "";
    const taxWrap = quoteRoot.querySelector(GMGN_TAX_DIVIDEND_WRAP) || null;
    const hasTaxSentry = Boolean(
      taxWrap || quoteRoot.querySelector('[data-sentry-component="TaxDividendTokenIcon"]')
    );
    const href = readCardTokenHref(card);
    const rh =
      isRobinhoodTokenRouteHref(href) ||
      (!isBscTokenRouteHref(href) && isGmgnRobinhoodPage());

    const readQuotesPng = () => {
      const quoteImgs = quoteRoot.querySelectorAll(
        'img[alt$=" quote icon"], img[alt*=" quote icon"], img[src*="/static/quotes/"], img[src*="/quotes/"]'
      );
      for (let i = 0; i < quoteImgs.length; i += 1) {
        const quoteImg = quoteImgs[i];
        if (isGmgnTaxInnerQuoteImg(quoteImg)) continue;
        if (!hasTaxSentry) continue;
        const src = quoteImg.currentSrc || quoteImg.getAttribute("src") || "";
        if (isGmgnLaunchpadLogoSrc(src)) continue;
        const fromFile = gmgnQuotesStemFromImg(quoteImg);
        const alt = quoteImg.getAttribute("alt") || "";
        const fromAlt = /quote icon/i.test(alt)
          ? normalizeQuoteSymbol(alt.replace(/\s*quote\s*icon\s*$/i, ""), { allowCjk: true })
          : "";
        const sym = fromFile || fromAlt;
        if (sym) return sym;
      }
      return "";
    };

    const readSpecial = (allowRobinhoodEth) => {
      const specialImgs = quoteRoot.querySelectorAll(
        'img[data-icon], img[src*="/static/icons/icon_usd"], img[src*="/static/icons/icon_usdt"], img[src*="/static/icons/icon_usdc"], img[src*="/static/icons/icon_weth"], img[src*="icon_robinhood"]'
      );
      for (let i = 0; i < specialImgs.length; i += 1) {
        const img = specialImgs[i];
        if (isGmgnTaxInnerQuoteImg(img)) continue;
        const src = img.currentSrc || img.getAttribute("src") || "";
        if (isGmgnLaunchpadLogoSrc(src)) continue;
        const special = matchGmgnSpecialQuoteIcon(img);
        if (!special) continue;
        if (!allowRobinhoodEth && rh && /^(ETH|WETH)$/i.test(special)) continue;
        return special;
      }
      return "";
    };

    // Robinhood：每张卡都有 IconRobinhoodeth（链标）。底池是 Tax 外 /static/quotes/*.png。
    if (rh) {
      const fromFile = readQuotesPng();
      if (fromFile) return fromFile;
      const special = readSpecial(false);
      if (special) return special;
      return readSpecial(true) || "";
    }

    const cardTok =
      extractCardHrefToken(card) ||
      extractAnyToken(readCardTokenHref(card) || "") ||
      extractAnyToken(card.getAttribute?.(CARD_DATA) || "");
    if (isGeniusFunToken(cardTok)) {
      const fromFileG = readQuotesPng();
      if (fromFileG && !/^(ETH|WETH|BNB|WBNB)$/i.test(fromFileG)) return fromFileG;
      const specialG = readSpecial(false);
      if (specialG && !/^(ETH|WETH|BNB|WBNB)$/i.test(specialG)) return specialG;
      return "";
    }

    const specialFirst = readSpecial(true);
    if (specialFirst) return specialFirst;
    return readQuotesPng();
  }

  function extractDebotPoolQuoteFromDom(card) {
    const poolEl = card.querySelector(
      '[aria-label$="流动池"], [aria-label*=" 流动池"], [aria-label*="池子"]'
    );
    if (poolEl) {
      const img = poolEl.querySelector("img[alt]");
      if (img) {
        const fromAlt = normalizeQuoteSymbol(img.alt, { allowCjk: true });
        if (fromAlt) return fromAlt;
      }
      const aria = poolEl.getAttribute("aria-label") || "";
      // "BNB 流动池" / "币安人生 流动池" / "xxx 池子"
      const namePart = aria
        .replace(/\s*(流动池|池子)\s*$/u, "")
        .replace(/\s*池子\s*$/u, "")
        .trim();
      if (namePart) {
        const fromAria = normalizeQuoteSymbol(namePart, { allowCjk: true });
        if (fromAria) return fromAria;
      }
      const latin = aria.match(/[A-Za-z0-9]{1,12}/);
      if (latin) {
        const fromLatin = normalizeQuoteSymbol(latin[0]);
        if (fromLatin) return fromLatin;
      }
    }

    const coinImgs = card.querySelectorAll(
      'img[src*="/images/chain/designer-icons/coin/"], img[src*="/images/share/usdt"]'
    );
    for (let i = 0; i < coinImgs.length; i += 1) {
      const img = coinImgs[i];
      const fromAlt = normalizeQuoteSymbol(img.getAttribute("alt") || "", { allowCjk: true });
      if (fromAlt) return fromAlt;
      const src = img.currentSrc || img.getAttribute("src") || "";
      const fromPath = src.match(/\/(?:coin|bstocks)\/([^./?#]+)/i);
      if (fromPath) {
        // 文件名没有大小写信息，沿用大写
        const sym = normalizeQuoteSymbol(String(fromPath[1]).toUpperCase(), { allowCjk: true });
        if (sym) return sym;
      }
    }

    if (isRobinhoodTokenRouteHref(readCardTokenHref(card))) {
      const skipAlt = /^(robinhood|pons|pons v2|pons_v2)$/i;
      const imgs = card.querySelectorAll("img[alt]");
      for (let i = 0; i < imgs.length; i += 1) {
        const img = imgs[i];
        const alt = String(img.getAttribute("alt") || "").trim();
        if (!alt || skipAlt.test(alt)) continue;
        if ((img.width || 0) >= 40 && (img.height || 0) >= 40) continue;
        const fromAlt = normalizeQuoteSymbol(alt, { allowCjk: false });
        if (fromAlt && fromAlt.length <= 6) return fromAlt;
      }
    }

    return "";
  }

  /** 币股 vault：Tax 芯片内多枚 /quotes 图标 → 篮子 symbol（与 GMGN tooltip 同源 DOM） */
  function extractBasketSymbolsFromTaxDom(card) {
    if (!card || !card.querySelector) return [];
    if (isGmgnHost() && gmgnTaxInnerStaleAfterReuse(card)) return [];
    const now = Date.now();
    const tok = cardDomCacheTok(card);
    const hit = taxBasketDomCache.get(card);
    if (
      hit &&
      hit.tok === tok &&
      now - hit.at <
        (hit.syms && hit.syms.length ? POOL_QUOTE_DOM_CACHE_MS : POOL_QUOTE_DOM_EMPTY_CACHE_MS)
    ) {
      return hit.syms;
    }
    const syms = [];
    const seen = new Set();
    const pushSym = (raw) => {
      const sym = compactBasketSymbol(raw);
      if (!sym || sym === "BNB" || seen.has(symbolKey(sym))) return;
      seen.add(symbolKey(sym));
      syms.push(sym);
    };
    if (isDebotHost()) {
      card
        .querySelectorAll(
          'img[src*="/images/share/bstocks/"], img[src*="/images/chain/designer-icons/coin/"]'
        )
        .forEach((img) => {
          const src = img.currentSrc || img.getAttribute("src") || "";
          const fromPath = src.match(/\/(?:bstocks|coin)\/([^./?#]+)/i);
          if (fromPath) pushSym(compactStemSymbol(fromPath[1]));
          else pushSym(img.getAttribute("alt") || "");
        });
      taxBasketDomCache.set(card, { tok, at: now, syms });
      return syms;
    }
    const tax =
      card.querySelector('[data-sentry-component="TaxDividendTokenIcons"]') ||
      card.querySelector(".trenches-tax");
    if (!tax) {
      taxBasketDomCache.set(card, { tok, at: now, syms });
      return syms;
    }
    tax
      .querySelectorAll(
        '[data-sentry-component="TaxDividendTokenIcon"] img, img[src*="/quotes/"], img[src*="/static/quotes/"]'
      )
      .forEach((img) => {
        const src = img.currentSrc || img.getAttribute("src") || "";
        if (isGmgnLaunchpadLogoSrc(src)) return;
        const m = src.match(/\/quotes\/([^./?#]+)/i);
        if (m) pushSym(symbolFromGmgnQuotesStem(m[1]));
      });
    taxBasketDomCache.set(card, { tok, at: now, syms });
    return syms;
  }

  /** @deprecated use resolveQuoteSymbol — kept name for any leftover refs */
  function extractQuoteSymbol(card, entry) {
    return resolveQuoteSymbol(card, entry || null);
  }

  function normalizeDisplayPrefs(raw) {
    const out = { ...DEFAULT_DISPLAY_PREFS };
    if (raw && typeof raw === "object") {
      for (const key of Object.keys(DEFAULT_DISPLAY_PREFS)) {
        if (typeof raw[key] === "boolean") out[key] = raw[key];
      }
    }
    return out;
  }

  function normalizeBadgeTheme(raw) {
    return raw === "light" ? "light" : DEFAULT_BADGE_THEME;
  }

  function normalizePoolColorHex(raw, fallback) {
    const s = String(raw || "").trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
    }
    return fallback || "";
  }

  /** 匹配键（大写，不分大小写）：保留 QQQB；WBNB→BNB；CJK/拉丁截到徽章用量。 */
  function normalizeStyleMatch(raw) {
    const shown = formatPoolQuoteSymbol(raw);
    if (shown) return shown.toUpperCase();
    return normalizeQuoteSymbol(raw, { allowCjk: true }).toUpperCase();
  }

  function normalizeStyleAlias(raw) {
    const s = String(raw || "")
      .trim()
      .replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "");
    if (!s) return "";
    if (/[\u4e00-\u9fff]/.test(s)) return s.slice(0, 6);
    return s.toUpperCase().slice(0, 6);
  }

  function normalizeSymbolStylePrefs(raw) {
    const out = { enabled: false, syncBorder: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    out.syncBorder = raw.syncBorder === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < POOL_COLOR_MAX_RULES; i += 1) {
      const row = list[i];
      if (!row || typeof row !== "object") continue;
      const match = normalizeStyleMatch(row.match || row.name);
      if (!match || seen.has(match)) continue;
      seen.add(match);
      const color = normalizePoolColorHex(row.color, "#62adff");
      if (!color) continue;
      out.rules.push({
        id: String(row.id || `p${i}`).slice(0, 24),
        match,
        label: normalizeStyleAlias(row.label),
        color,
        enabled: row.enabled !== false
      });
    }
    return out;
  }

  function symbolStyleLookupKeys(sym) {
    const keys = new Set();
    const shown = formatPoolQuoteSymbol(sym);
    if (shown) keys.add(shown);
    const q = normalizeQuoteSymbol(sym, { allowCjk: true });
    if (q) keys.add(q);
    const d = compactDisplaySymbol(sym);
    if (d) keys.add(d);
    const b = compactBasketSymbol(sym);
    if (b) keys.add(b);
    // 0.9.19：键统一大写；≤0.9.18 存的规则是剥过尾缀 B / 版本号的名（NVDAB→NVDA、XAUT0→XAUT），仍能命中。
    [...keys].forEach((k) => {
      const u = String(k || "").toUpperCase();
      keys.delete(k);
      if (!u) return;
      keys.add(u);
      // 原生 / 稳定币报价（USD1、BTCB）不扩展，避免 USD1 命中 USD 规则
      if (REAL_POOL_QUOTE_SYMS.has(u)) return;
      const legacy = legacyStrippedKey(u);
      if (legacy) keys.add(legacy);
    });
    if (keys.has("WETH") || keys.has("ETH")) {
      keys.add("ETH");
      keys.add("WETH");
    }
    if (keys.has("WBNB") || keys.has("BNB")) {
      keys.add("BNB");
      keys.add("WBNB");
    }
    if (keys.has("QQQB") || keys.has("QQQ")) {
      keys.add("QQQ");
      keys.add("QQQB");
    }
    if (keys.has("GENI") || keys.has("GENIUS")) {
      keys.add("GENI");
      keys.add("GENIUS");
    }
    return keys;
  }

  function findSymbolStyle(prefs, symbols, extraGate) {
    if (!prefs || prefs.enabled !== true) return null;
    if (extraGate === false) return null;
    const keys = new Set();
    const list = Array.isArray(symbols) ? symbols : [symbols];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      if (!s) continue;
      const ks = symbolStyleLookupKeys(s);
      ks.forEach((k) => keys.add(k));
    }
    if (!keys.size) return null;
    const rules = prefs.rules || [];
    for (let i = 0; i < rules.length; i += 1) {
      const r = rules[i];
      if (!r || r.enabled === false) continue;
      const match = normalizeStyleMatch(r.match || r.name);
      if (match && keys.has(match)) return r;
      const shown = symbolKey(match);
      if (shown && shown !== match && keys.has(shown)) return r;
    }
    return null;
  }

  function mergeSymbolStyleFromStorage(items) {
    if (
      items &&
      Object.prototype.hasOwnProperty.call(items, SYMBOL_STYLE_KEY) &&
      items[SYMBOL_STYLE_KEY] != null
    ) {
      return normalizeSymbolStylePrefs(items[SYMBOL_STYLE_KEY]);
    }
    const pool = normalizeSymbolStylePrefs(items?.[POOL_COLOR_KEY]);
    const div = normalizeSymbolStylePrefs(items?.[DIV_COLOR_KEY]);
    const seen = new Set((pool.rules || []).map((r) => r.match));
    const rules = [...(pool.rules || [])];
    for (let i = 0; i < (div.rules || []).length; i += 1) {
      const r = div.rules[i];
      if (!r || seen.has(r.match)) continue;
      seen.add(r.match);
      rules.push(r);
    }
    return {
      enabled: pool.enabled === true || div.enabled === true,
      syncBorder: false,
      rules
    };
  }

  function stylesShareTicker(a, b) {
    if (!a || !b) return false;
    const kb = symbolStyleLookupKeys(b);
    if (!kb.size) return false;
    const ka = symbolStyleLookupKeys(a);
    for (const k of ka) {
      if (kb.has(k)) return true;
    }
    return false;
  }

  function findPoolStyle(quoteSymbol) {
    if (displayPrefs && displayPrefs.pool === false) return null;
    return findSymbolStyle(symbolStylePrefs, quoteSymbol);
  }

  function findDivStyle(symbols, quoteSymbol) {
    const list = Array.isArray(symbols) ? symbols : [symbols];
    const distinct = [];
    const shared = [];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      if (!s) continue;
      if (quoteSymbol && stylesShareTicker(s, quoteSymbol)) shared.push(s);
      else distinct.push(s);
    }
    const ownDistinct = findSymbolStyle(symbolStylePrefs, distinct);
    if (ownDistinct) return ownDistinct;
    if (isGenericStyleQuote(quoteSymbol) && distinct.length) return null;
    const ownShared = findSymbolStyle(symbolStylePrefs, shared);
    if (ownShared) return ownShared;
    if (!quoteSymbol || !symbolStylePrefs || symbolStylePrefs.enabled !== true) return null;
    if (shared.length) return findSymbolStyle(symbolStylePrefs, quoteSymbol);
    return null;
  }

  function isGenericStyleQuote(sym) {
    if (!sym) return false;
    const keys = symbolStyleLookupKeys(sym);
    for (const k of keys) {
      const u = String(k || "").toUpperCase();
      if (!u) continue;
      if (GENERIC_STYLE_QUOTES.has(u)) return true;
      if (/^USD[A-Z0-9]*$/.test(u)) return true;
    }
    return false;
  }

  function collectDivStyleSymbols(entry, extra) {
    const out = [];
    const push = (s) => {
      if (!s) return;
      out.push(s);
    };
    if (Array.isArray(extra)) {
      for (let i = 0; i < extra.length; i += 1) push(extra[i]);
    } else if (extra) {
      push(extra);
    }
    if (entry && typeof entry === "object") {
      push(entry.dividend_symbol);
      push(entry.top_payout_symbol);
    }
    return out;
  }

  function hasDistinctDividendTicker(quoteSymbol, divSymbols) {
    const list = Array.isArray(divSymbols) ? divSymbols : [divSymbols];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      if (!s) continue;
      if (!stylesShareTicker(s, quoteSymbol)) return true;
    }
    return false;
  }

  /**
   * 标准底池（BNB/ETH/USD*）配上别的分红时，整枚跟分红色；
   * 分红未设色则回退底池色。同名或 QQQ 这类特色底池仍用底池色。
   */
  function resolveBadgeTint(quoteSymbol, poolStyle, divStyle, divSymbols) {
    const poolColor = (poolStyle && poolStyle.color) || "";
    const divColor = (divStyle && divStyle.color) || "";
    if (
      isGenericStyleQuote(quoteSymbol) &&
      hasDistinctDividendTicker(quoteSymbol, divSymbols)
    ) {
      const mark = divColor || poolColor;
      return {
        poolColor: mark,
        divColor: mark,
        borderColor: mark
      };
    }
    return {
      poolColor,
      divColor,
      borderColor: poolColor || divColor
    };
  }

  function hydrateDisplayPrefs() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get(
        [DISPLAY_PREFS_KEY, UI_LANG_KEY, SYMBOL_STYLE_KEY, POOL_COLOR_KEY, DIV_COLOR_KEY],
        (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        displayPrefs = normalizeDisplayPrefs(items?.[DISPLAY_PREFS_KEY]);
        symbolStylePrefs = mergeSymbolStyleFromStorage(items);
        uiLang = items?.[UI_LANG_KEY] === "en" ? "en" : "zh";
        rerenderAllBadges();
      });
    } catch {
      // Extension reloaded mid-flight.
    }
  }

  function hydrateUiLang() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get([UI_LANG_KEY], (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        const next = items?.[UI_LANG_KEY] === "en" ? "en" : "zh";
        if (next === uiLang) return;
        uiLang = next;
        if (feeTooltipAnchor) showFeeTooltip(feeTooltipAnchor);
      });
    } catch {
      // ignore
    }
  }

  function normalizeEvmAllowAddress(raw) {
    const s = String(raw || "").trim().toLowerCase();
    const m = s.match(/0x[a-f0-9]{40}/);
    if (m) return m[0];
    const hex = s.replace(/^0x/, "").replace(/[^a-f0-9]/g, "");
    if (hex.length === 40) return `0x${hex}`;
    return "";
  }

  function taxRecvAllowSig(prefs) {
    const list = (prefs && prefs.allow) || [];
    return list
      .filter((r) => r && r.enabled !== false && r.address)
      .map((r) => r.address)
      .sort()
      .join(",");
  }

  function normalizeTaxRecvHidePrefs(raw) {
    const out = { enabled: false, thresholdPct: 100, allow: [], hideGenius: false };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    out.hideGenius = raw.hideGenius === true;
    const thr = Number(raw.thresholdPct);
    if (Number.isFinite(thr)) {
      out.thresholdPct = Math.max(0, Math.min(100, Math.round(thr)));
    }
    const list = Array.isArray(raw.allow) ? raw.allow : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.allow.length < TAX_RECV_ALLOW_MAX; i += 1) {
      const row = list[i];
      const address = normalizeEvmAllowAddress(row && (row.address || row.addr || row));
      if (!address || seen.has(address)) continue;
      seen.add(address);
      const item = {
        id: row && row.id ? String(row.id) : `a${out.allow.length}`,
        address,
        enabled: !row || row.enabled !== false
      };
      const note = String(row && typeof row === "object" ? row.note || "" : "")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, 32);
      if (note) item.note = note;
      out.allow.push(item);
    }
    return out;
  }

  /** 列表过滤是否开启（资金接收 / 自定义尾号 / 金库） */
  function isListFilterActive() {
    const recvOn = taxRecvHidePrefs && taxRecvHidePrefs.enabled === true;
    const suffixOn =
      suffixHidePrefs &&
      suffixHidePrefs.enabled === true &&
      (suffixHidePrefs.rules || []).some((r) => r && r.enabled !== false && r.suffix);
    const vaultOn = vaultHidePrefs && vaultHidePrefs.enabled === true;
    return Boolean(recvOn || suffixOn || vaultOn);
  }

  function syncGmgnShareWorkerForFilters() {
    try {
      const ownKey = "flapFeeInfo.ownedDisableShareWorker";
      if (localStorage.getItem(ownKey) === "1") {
        localStorage.removeItem("disableShareWorker");
        localStorage.removeItem(ownKey);
      }
    } catch (_sw) {
      // ignore
    }
  }

  function pushTaxRecvPrefsToPage(extra) {
    pageHookHideSent.clear();
    const prefs = {
      enabled: taxRecvHidePrefs.enabled === true,
      thresholdPct: taxRecvHidePrefs.thresholdPct,
      allow: taxRecvHidePrefs.allow || [],
      hideGenius: taxRecvHidePrefs.hideGenius === true
    };
    const payload = JSON.stringify(prefs);
    try {
      document.documentElement?.setAttribute("data-flap-tax-recv", payload);
    } catch (_attr) {
      // ignore
    }
    // 同源 localStorage：MAIN page-hook document_start 可同步读取，避免 SharedWorker 抢跑
    try {
      localStorage.setItem(TAX_RECV_HIDE_KEY, payload);
    } catch (_ls) {
      // ignore
    }
    syncGmgnShareWorkerForFilters();
    try {
      window.postMessage(
        {
          source: "flap-fee-info",
          type: "tax-recv-prefs",
          prefs,
          refresh: extra && extra.refresh === true
        },
        "*"
      );
    } catch (_err) {
      // ignore
    }
  }

  /**
   * List pages use virtual lists / rank tables.
   * GMGN：改过滤条件后整页 reload，让 page-hook 用新规则滤首包。
   * Debot：MAIN-world JSON filter + 局部重放 ranks。
   */
  function isTaxRecvListReflowPage() {
    try {
      const path = String(location.pathname || "");
      if (isGmgnHost()) {
        // home / meme trenches — not token K-line only
        if (/\/token\//i.test(path)) return false;
        return true;
      }
      if (isDebotHost()) {
        if (/\/token/i.test(path)) return false;
        return path.includes("/meme") || path === "/" || path.includes("meme");
      }
    } catch (_err) {
      // ignore
    }
    return false;
  }

  function clearAllTaxRecvDomHide() {
    try {
      document.querySelectorAll(`[${TAX_RECV_HIDE_ATTR}="1"]`).forEach((el) => {
        if (el instanceof HTMLElement) setCardTaxRecvHidden(el, false);
      });
      document.querySelectorAll(`.${TAX_RECV_HIDE_CLASS}`).forEach((el) => {
        if (el instanceof HTMLElement) setCardTaxRecvHidden(el, false);
      });
    } catch (_err) {
      // ignore
    }
  }

  function buildListFilterSig(reason) {
    const tr = taxRecvHidePrefs || {};
    const suf = suffixHidePrefs || {};
    const vault = vaultHidePrefs || {};
    const rules = (suf.rules || [])
      .map((r) => `${r.suffix || ""}:${r.enabled !== false ? 1 : 0}`)
      .join(",");
    return [
      tr.enabled ? 1 : 0,
      tr.thresholdPct ?? 0,
      suf.enabled ? 1 : 0,
      rules,
      vault.enabled ? 1 : 0,
      vault.hideTaxVault ? 1 : 0,
      vault.hideStockVault ? 1 : 0,
      vault.keepPureTaxVault ? 1 : 0,
      vault.hideVaultToWallet ? 1 : 0,
      reason || ""
    ].join("|");
  }

  /**
   * 推送 prefs 并请求 page-hook 重放 new_creation HTTP（GMGN trenches_rank / Debot ranks）。
   */
  function scheduleListFilterPartialRefresh(reason) {
    if (!isTaxRecvListReflowPage()) return;
    try {
      const sig = buildListFilterSig(reason);
      const key = "flapFeeInfo.listFilterRefresh.v1";
      const prev = sessionStorage.getItem(key) || "";
      if (prev === sig && reason !== "force") return;
      sessionStorage.setItem(key, sig);
    } catch (_ss) {
      // ignore storage — still refresh once
    }
    try {
      pushTaxRecvPrefsToPage({ refresh: true });
      pushSuffixHidePrefsToPage();
      pushVaultHidePrefsToPage();
      window.postMessage(
        {
          source: "flap-fee-info",
          type: "list-filter-refresh",
          reason: reason || ""
        },
        "*"
      );
    } catch (_err) {
      // ignore
    }
    scheduleTaxRecvHideApply(80);
  }

  /**
   * GMGN / Debot 战壕：prefs 已写入 LS 后整页刷新。
   * 懒挂载钩子拦不到已有 SharedWorker；Debot 重放 fetch 进不了 React 状态。
   */
  function scheduleGmgnListFilterReload(reason) {
    if ((!isGmgnHost() && !isDebotHost()) || !isTaxRecvListReflowPage()) return false;
    try {
      const sig = buildListFilterSig("gmgn-reload");
      const key = "flapFeeInfo.listFilterReload.v1";
      const prev = sessionStorage.getItem(key) || "";
      if (prev === sig && reason !== "force") return true;
      sessionStorage.setItem(key, sig);
    } catch (_ss) {
      // ignore — still reload once
    }
    if (gmgnFilterReloadTimer) {
      window.clearTimeout(gmgnFilterReloadTimer);
      gmgnFilterReloadTimer = 0;
    }
    gmgnFilterReloadTimer = window.setTimeout(() => {
      gmgnFilterReloadTimer = 0;
      try {
        if (typeof isExtensionContextValid === "function" && !isExtensionContextValid()) {
          return;
        }
        location.reload();
      } catch (_e) {
        // ignore
      }
    }, 150);
    return true;
  }

  /**
   * After enable/threshold/suffix/vault change.
   * GMGN / Debot 战壕整页 reload，让首包 HTTP 带过滤。
   */
  function scheduleTaxRecvListReflow(reason) {
    if (!isTaxRecvListReflowPage()) return;
    const knownReason =
      reason === "force" ||
      reason === "prefs-off" ||
      reason === "prefs-change" ||
      reason === "suffix-hide-change" ||
      reason === "vault-hide-change";
    if (!knownReason) return;
    if (scheduleGmgnListFilterReload(reason)) return;
    scheduleListFilterPartialRefresh(reason);
  }

  function normalizeLicenseDeviceId(stored) {
    const id = String(stored?.id || stored || "").trim();
    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        id
      )
    ) {
      return id.toLowerCase();
    }
    return "";
  }

  function normalizeCardMarkHexColor(raw, fallback) {
    const s = String(raw || "").trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
    }
    return fallback;
  }

  function normalizeDevCountOp(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (s === "lt" || s === "<") return "lt";
    if (s === "lte" || s === "<=" || s === "≤") return "lte";
    if (s === "eq" || s === "=" || s === "==" || s === "===") return "eq";
    if (s === "gt" || s === ">") return "gt";
    if (s === "gte" || s === ">=" || s === "≥") return "gte";
    return "";
  }

  function matchDevCountOp(count, op, min) {
    if (op === "lt") return count < min;
    if (op === "lte") return count <= min;
    if (op === "eq") return count === min;
    if (op === "gt") return count > min;
    return count >= min;
  }

  function normalizeDevCountMarkPrefs(raw) {
    const out = { enabled: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    for (let i = 0; i < list.length && out.rules.length < DEV_COUNT_MARK_MAX; i += 1) {
      const r = list[i] || {};
      const min = Math.max(0, Math.min(999999, Math.floor(Number(r.min))));
      if (!Number.isFinite(min)) continue;
      const op = normalizeDevCountOp(r.op) || (r.op == null ? "gte" : "lt");
      out.rules.push({
        id: String(r.id || `d${i}`),
        op,
        min,
        color: normalizeCardMarkHexColor(r.color, "#f59e0b"),
        enabled: r.enabled !== false
      });
    }
    return out;
  }

  function normalizeTwHandleMarkPrefs(raw) {
    const out = { enabled: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < TW_HANDLE_MARK_MAX; i += 1) {
      const r = list[i] || {};
      const handle = normalizeCardMarkHandle(r.handle);
      if (!handle || handle.length < 2 || seen.has(handle)) continue;
      seen.add(handle);
      out.rules.push({
        id: String(r.id || `t${i}`),
        handle,
        note: String(r.note || "").trim().slice(0, 16),
        color: normalizeCardMarkHexColor(r.color, "#fbbf24"),
        enabled: r.enabled !== false
      });
    }
    return out;
  }

  function cardMarkMetaAddr(raw) {
    const a = String(raw || "").trim().toLowerCase();
    return /^0x[a-f0-9]{40}$/.test(a) ? a : "";
  }

  function mergeCardMarkMetaEntries(entries) {
    if (!Array.isArray(entries) || !entries.length) return false;
    let changed = false;
    for (let i = 0; i < entries.length; i += 1) {
      const row = entries[i];
      const addr = cardMarkMetaAddr(row && row.address);
      if (!addr) continue;
      const prev = cardMarkMetaByAddr.get(addr);
      const nextCount = Math.max(0, Math.floor(Number(row.count) || 0));
      const nextTwitter = normalizeCardMarkHandle(row.twitter || "");
      const nextCreator = cardMarkMetaAddr(row.creator);
      const nextSymbol = normalizeDupSymbol(row.symbol || "");
      const nextCreated = hostCreatedAtFromRaw(row.created || row.create_time || row.created_at);
      const next = {
        count: nextCount > 0 ? nextCount : prev?.count || 0,
        twitter: nextTwitter || prev?.twitter || "",
        creator: nextCreator || prev?.creator || "",
        symbol: nextSymbol || prev?.symbol || "",
        created: nextCreated > 0 ? nextCreated : prev?.created || 0
      };
      if (
        prev &&
        prev.count === next.count &&
        prev.twitter === next.twitter &&
        prev.creator === next.creator &&
        prev.symbol === next.symbol &&
        prev.created === next.created
      ) {
        continue;
      }
      cardMarkMetaByAddr.set(addr, next);
      changed = true;
    }
    if (cardMarkMetaByAddr.size > 1200) {
      const keys = Array.from(cardMarkMetaByAddr.keys());
      for (let i = 0; i < keys.length - 800; i += 1) {
        cardMarkMetaByAddr.delete(keys[i]);
      }
    }
    return changed;
  }

  function formatDevCountChip(n) {
    if (n >= 10000) {
      const k = n / 1000;
      return `×${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
    }
    return `×${n}`;
  }

  function pickDevCountRule(count) {
    if (!devCountMarkPrefs.enabled) return null;
    const n = Math.floor(Number(count));
    // 新卡首帧常缺 creator_created_count，会被当成 0，默认 <N 会先误上色再改对。
    if (!Number.isFinite(n) || n <= 0) return null;
    const rules = devCountMarkPrefs.rules || [];
    const hits = [];
    for (let i = 0; i < rules.length; i += 1) {
      const r = rules[i];
      if (r.enabled === false) continue;
      if (matchDevCountOp(n, r.op || "lt", r.min)) hits.push(r);
    }
    if (!hits.length) return null;
    for (let i = 0; i < hits.length; i += 1) {
      if (hits[i].op === "eq") return hits[i];
    }
    hits.sort((a, b) => {
      const spec = (r) => {
        if (r.op === "gt" || r.op === "gte") return r.min;
        if (r.op === "lt" || r.op === "lte") return -r.min;
        return 0;
      };
      return spec(b) - spec(a);
    });
    return hits[0];
  }

  function pickTwHandleRule(handle) {
    if (!twHandleMarkPrefs.enabled) return null;
    const h = normalizeCardMarkHandle(handle);
    if (!h) return null;
    const rules = twHandleMarkPrefs.rules || [];
    let truncated = null;
    for (let i = 0; i < rules.length; i += 1) {
      const r = rules[i];
      if (r.enabled === false) continue;
      if (h === r.handle) return r;
      if (h.length >= 4 && r.handle.startsWith(h)) {
        if (!truncated || r.handle.length > truncated.handle.length) truncated = r;
      }
    }
    return truncated;
  }

  function anyTrenchMarkOn() {
    return (
      devCountMarkPrefs.enabled === true ||
      twHandleMarkPrefs.enabled === true ||
      symbolDupMarkPrefs.enabled === true
    );
  }

  function pushDevCountVerifyToPage() {
    try {
      window.postMessage(
        {
          source: "flap-fee-info",
          type: "dev-count-verify",
          enabled: devCountMarkPrefs.enabled === true
        },
        "*"
      );
    } catch (_push) {
      // ignore
    }
  }

  function scheduleTrenchMarkRepaint() {
    if (trenchMarkPaintRaf) return;
    trenchMarkPaintRaf = 1;
    const kick = () => {
      trenchMarkPaintRaf = 0;
      try {
        paintTrenchCardExtras();
      } catch (_p) {
        // ignore
      }
    };
    try {
      window.queueMicrotask(kick);
    } catch (_qm) {
      window.setTimeout(kick, 0);
    }
  }

  function scheduleSymbolDupRepaint() {
    if (symbolDupPaintRaf) return;
    symbolDupPaintRaf = 1;
    const kick = () => {
      symbolDupPaintRaf = 0;
      try {
        paintSymbolDupMarks();
      } catch (_p) {
        // ignore
      }
    };
    try {
      window.queueMicrotask(kick);
    } catch (_qm) {
      window.setTimeout(kick, 0);
    }
  }

  function trenchMarkCardSelector() {
    return isGmgnHost()
      ? GMGN_TOKEN_ITEM_SELECTOR
      : 'a[href*="/token/bsc/"], a[href*="/token/robinhood/"]';
  }

  function syncTrenchMarksAfterPrefs() {
    if (!anyTrenchMarkOn()) {
      clearAllCardMarks();
      clearAllSymbolDupMarks();
      return;
    }
    try {
      paintTrenchCardExtras();
    } catch (_p) {
      // ignore
    }
  }

  function normalizeSymbolDupMarkPrefs(raw) {
    const out = { ...DEFAULT_SYMBOL_DUP_MARK };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    out.waitDup = raw.waitDup !== false;
    const win = Math.floor(Number(raw.windowMin));
    out.windowMin = Number.isFinite(win) ? Math.max(1, Math.min(60, win)) : 5;
    out.color = normalizeCardMarkHexColor(raw.color, DEFAULT_SYMBOL_DUP_MARK.color);
    return out;
  }

  function normalizeDupSymbol(raw) {
    let s = String(raw || "").trim().replace(/\s+/g, "");
    if (!s) return "";
    try {
      s = s.normalize("NFKC");
    } catch (_nf) {
      // ignore
    }
    s = s.toLowerCase().slice(0, 32);
    if (!s || /^[$0-9.]+[kmb]?$/i.test(s)) return "";
    return s;
  }

  function hostCreatedAtFromRaw(raw) {
    let n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n < 1e12) n *= 1000;
    const now = Date.now();
    if (n > now + 120000 || now - n > 14 * 86400000) return 0;
    return Math.floor(n);
  }

  let symbolDupSeq = 0;

  /**
   * 排序键必须是固定元组（秒级创建时间 → 本页首次登记顺序 → 地址），保证可传递。
   * 0.9.19 及以前同秒 / 缺 created 时按「各卡上次绘制时的视口 top」比较：top 是在不同时刻量的，
   * 列表一滚动 / 新卡插入就互相颠倒，两张同名卡会轮流当第 1 个（都上色、红泡来回跳）。
   * 缺 created 时用首次看到的时间顶替；同秒靠 seq（同一轮先登记列里靠下的卡，见 paintTrenchCardExtras）。
   */
  function symbolDupSortSec(x) {
    const t = x.created > 0 ? x.created : x.at;
    return Math.floor((Number(t) || 0) / 1000);
  }

  function sortSymbolDupCas(a, b) {
    const sa = symbolDupSortSec(a);
    const sb = symbolDupSortSec(b);
    if (sa !== sb) return sa - sb;
    const qa = Number(a.seq) || 0;
    const qb = Number(b.seq) || 0;
    if (qa !== qb) return qa - qb;
    return String(a.addr || "").localeCompare(String(b.addr || ""));
  }

  function symbolDupWindowMs() {
    return Math.max(1, symbolDupMarkPrefs.windowMin || 5) * 60 * 1000;
  }

  function pruneSymbolDupMap(now) {
    const win = symbolDupWindowMs();
    const t = now || Date.now();
    for (const [key, rec] of symbolDupByKey) {
      const cas = Array.isArray(rec?.cas) ? rec.cas.filter((x) => x && t - x.at <= win) : [];
      if (!cas.length) symbolDupByKey.delete(key);
      else rec.cas = cas;
    }
    if (symbolDupByKey.size > 400) {
      const keys = Array.from(symbolDupByKey.keys());
      for (let i = 0; i < keys.length - 280; i += 1) symbolDupByKey.delete(keys[i]);
    }
  }

  function schedulePersistSymbolDupSeen() {
    if (symbolDupSeenSaveTimer) return;
    symbolDupSeenSaveTimer = window.setTimeout(() => {
      symbolDupSeenSaveTimer = 0;
      persistSymbolDupSeen();
    }, 400);
  }

  function serializeSymbolDupSeen() {
    pruneSymbolDupMap(Date.now());
    const out = {};
    for (const [key, rec] of symbolDupByKey) {
      const cas = (rec.cas || [])
        .slice(0, 24)
        .map((x) => ({ a: x.addr, t: x.at, c: x.created || 0 }))
        .filter((x) => x.a);
      if (cas.length) out[key] = cas;
    }
    return out;
  }

  function mergeSymbolDupRows(key, rows) {
    const nk = normalizeDupSymbol(key);
    if (!nk || !Array.isArray(rows) || !rows.length) return false;
    const now = Date.now();
    const win = symbolDupWindowMs();
    let rec = symbolDupByKey.get(nk);
    if (!rec) rec = { cas: [] };
    const byAddr = new Map(rec.cas.map((x) => [x.addr, x]));
    let changed = false;
    for (let i = 0; i < rows.length && byAddr.size < 24; i += 1) {
      const row = rows[i] || {};
      const addr = cardMarkMetaAddr(row.a || row.addr);
      const at = Math.floor(Number(row.t || row.at) || 0);
      const created = hostCreatedAtFromRaw(row.c || row.created);
      if (!addr || now - at > win) continue;
      const prev = byAddr.get(addr);
      if (!prev) {
        symbolDupSeq += 1;
        byAddr.set(addr, { addr, at: at || now, created, seq: symbolDupSeq });
        changed = true;
        continue;
      }
      if (at > 0 && at < prev.at) {
        prev.at = at;
        changed = true;
      }
      if (created > 0 && (!prev.created || created < prev.created)) {
        prev.created = created;
        changed = true;
      }
    }
    if (!changed) return false;
    rec.cas = Array.from(byAddr.values());
    rec.cas.sort(sortSymbolDupCas);
    symbolDupByKey.set(nk, rec);
    return true;
  }

  function persistSymbolDupSeen() {
    if (!isExtensionContextValid() || !chrome.storage?.session) return;
    try {
      chrome.storage.session.get([SYMBOL_DUP_SEEN_KEY], (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        hydrateSymbolDupSeen(items?.[SYMBOL_DUP_SEEN_KEY]);
        const out = serializeSymbolDupSeen();
        const sig = JSON.stringify(out);
        if (sig === symbolDupPersistSig) return;
        symbolDupPersistSig = sig;
        try {
          chrome.storage.session.set({ [SYMBOL_DUP_SEEN_KEY]: out });
        } catch (_st) {
          // ignore
        }
      });
    } catch (_sess) {
      // ignore
    }
  }

  function hydrateSymbolDupSeen(raw) {
    if (!raw || typeof raw !== "object") return false;
    let changed = false;
    for (const key of Object.keys(raw)) {
      if (mergeSymbolDupRows(key, raw[key])) changed = true;
    }
    return changed;
  }

  function applySymbolDupSeenFromStorage(raw) {
    const sig = JSON.stringify(raw && typeof raw === "object" ? raw : {});
    if (sig === symbolDupPersistSig) return;
    const changed = hydrateSymbolDupSeen(raw);
    const out = serializeSymbolDupSeen();
    const outSig = JSON.stringify(out);
    if (outSig !== sig) {
      // 本页还有对方没写上的 CA，合并回去，避免后台标签整表覆盖。
      schedulePersistSymbolDupSeen();
    } else {
      symbolDupPersistSig = outSig;
    }
    if (changed) {
      try {
        paintSymbolDupMarks();
      } catch (_p) {
        // ignore
      }
    }
  }

  function noteSymbolDupSeen(addr, symbol, created) {
    const key = normalizeDupSymbol(symbol);
    const a = cardMarkMetaAddr(addr);
    if (!key || !a) return;
    const now = Date.now();
    pruneSymbolDupMap(now);
    let rec = symbolDupByKey.get(key);
    if (!rec) {
      rec = { cas: [] };
      symbolDupByKey.set(key, rec);
    }
    const createdOk = created > 0 ? created : 0;
    const existing = rec.cas.find((x) => x.addr === a);
    let flipped = false;
    if (!existing) {
      symbolDupSeq += 1;
      rec.cas.push({ addr: a, at: now, created: createdOk, seq: symbolDupSeq });
      flipped = true;
    } else if (createdOk && (!existing.created || createdOk < existing.created)) {
      existing.created = createdOk;
      flipped = true;
    }
    rec.cas.sort(sortSymbolDupCas);
    if (flipped) {
      schedulePersistSymbolDupSeen();
      if (rec.cas.length >= 2) scheduleSymbolDupRepaint();
    }
  }

  function lookupSymbolDup(addr, symbol) {
    const key = normalizeDupSymbol(symbol);
    const a = cardMarkMetaAddr(addr);
    if (!key || !a) return { n: 0, total: 0 };
    const rec = symbolDupByKey.get(key);
    const cas = rec?.cas || [];
    const idx = cas.findIndex((x) => x.addr === a);
    return { n: idx >= 0 ? idx + 1 : 0, total: cas.length };
  }

  function isNewCreationMarkScopeCard(card) {
    if (!(card instanceof HTMLElement)) return false;
    if (isDebotHost()) return isDebotNewCreationColumnCard(card);
    if (!isGmgnHost()) return false;
    if (isBadgeMountForbidden(card)) return false;
    try {
      if (
        card.closest?.(
          '[role="dialog"], [role="presentation"], .MuiModal-root, [data-sentry-source-file="SearchModalDetail.tsx"]'
        )
      ) {
        return false;
      }
    } catch (_dlg) {
      // ignore
    }
    try {
      const root = card.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR);
      const cr = card.getBoundingClientRect();
      if (root instanceof HTMLElement) {
        const rr = root.getBoundingClientRect();
        if (rr.width > 0 && rr.width < 560) return true;
        if (cr.left < rr.left + rr.width * 0.38) return true;
      }
      if (cr.left >= 0 && cr.left < Math.min(560, window.innerWidth / 3 + 48)) return true;
    } catch (_g) {
      // ignore
    }
    return false;
  }

  function tickerTextLooksNoise(text) {
    const t = String(text || "").trim();
    if (!t || t.length > 32) return true;
    if (/^\$/.test(t) || /^@/.test(t)) return true;
    if (/^\d+[smhd]$/i.test(t)) return true;
    if (/^[0-9.,]+[kmb]?$/i.test(t)) return true;
    if (/^(mc|v|f|n|tx|tax|buy|卖|买)$/i.test(t)) return true;
    if (/[|]/.test(t) || /[🦋🖐️🪙💎👨🔥💧🎁]/.test(t)) return true;
    return false;
  }

  function findTickerEl(card, wantSymbol) {
    if (!(card instanceof HTMLElement)) return null;
    const want = normalizeDupSymbol(wantSymbol);
    const prev = card.querySelector(".flap-sym-first");
    if (prev instanceof HTMLElement) {
      if (!want || normalizeDupSymbol(prev.textContent || "") === want) return prev;
    }
    const cr = card.getBoundingClientRect();
    const leaves = card.querySelectorAll("div, span");
    let best = null;
    let bestScore = -1;
    const lim = Math.min(leaves.length, 80);
    for (let i = 0; i < lim; i += 1) {
      const el = leaves[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest?.(".gmgn-fee-mode-icon, [data-flap-dev-chip], [data-flap-tw-chip], [data-flap-sym-bubble]")) {
        continue;
      }
      if (el.querySelector?.("div, span")) continue;
      const t = String(el.textContent || "").trim();
      if (tickerTextLooksNoise(t)) continue;
      if (want && normalizeDupSymbol(t) === want) return el;
      let br;
      try {
        br = el.getBoundingClientRect();
      } catch (_b) {
        continue;
      }
      const top = br.top - cr.top;
      const left = br.left - cr.left;
      if (top < 0 || top > 42 || left < 36 || left > 280) continue;
      if (br.height < 12 || br.height > 36 || br.width < 8) continue;
      const fs = br.height >= 18 ? 16 : 14;
      const score = fs * 4 - top * 0.4;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  function scrapeTickerFromCard(card) {
    const el = findTickerEl(card, "");
    return el ? String(el.textContent || "").trim() : "";
  }

  function clearSymbolDupOnCard(card) {
    if (!(card instanceof HTMLElement)) return;
    card.classList.remove("flap-sym-dup");
    try {
      card.querySelectorAll(".flap-sym-first").forEach((n) => {
        n.classList.remove("flap-sym-first");
        if (n instanceof HTMLElement) n.style.removeProperty("--flap-sym-color");
      });
      card.querySelectorAll("[data-flap-sym-bubble='1']").forEach((n) => n.remove());
    } catch (_rm) {
      // ignore
    }
    try {
      symbolDupSigCache.delete(card);
    } catch (_wm) {
      // ignore
    }
  }

  function clearAllSymbolDupMarks() {
    try {
      document.querySelectorAll(".flap-sym-dup").forEach((el) => {
        if (el instanceof HTMLElement) el.classList.remove("flap-sym-dup");
      });
      document.querySelectorAll(".flap-sym-first, [data-flap-sym-bubble='1']").forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        if (el.getAttribute("data-flap-sym-bubble") === "1") el.remove();
        else {
          el.classList.remove("flap-sym-first");
          el.style.removeProperty("--flap-sym-color");
        }
      });
    } catch (_all) {
      // ignore
    }
  }

  function applySymbolDupToEl(card, token) {
    if (!(card instanceof HTMLElement) || !token || !symbolDupMarkPrefs.enabled) {
      if (card instanceof HTMLElement) clearSymbolDupOnCard(card);
      return;
    }
    if (!isScanPageAllowed() || !isNewCreationMarkScopeCard(card)) {
      clearSymbolDupOnCard(card);
      return;
    }
    const addr = String(token).toLowerCase();
    const cached = cardMarkMetaByAddr.get(addr);
    const fiber =
      isGmgnHost() && !(cached && cached.symbol)
        ? scrapeCardMarkFromFiber(card)
        : null;
    const fromFiber =
      fiber && (!fiber.address || fiber.address === addr) ? fiber.symbol || "" : "";
    const symbol = (cached && cached.symbol) || fromFiber || scrapeTickerFromCard(card) || "";
    if (!normalizeDupSymbol(symbol)) {
      clearSymbolDupOnCard(card);
      return;
    }
    const created =
      (cached && cached.created) ||
      (fiber && (!fiber.address || fiber.address === addr) ? fiber.created : 0) ||
      0;
    if (created > 0 && cached && !cached.created) cached.created = created;
    noteSymbolDupSeen(addr, symbol, created);
    const { n, total } = lookupSymbolDup(addr, symbol);
    const waitDup = symbolDupMarkPrefs.waitDup !== false;
    const showFirst = n === 1 && (!waitDup || total >= 2);
    const showBubble = waitDup && total >= 2 && n >= 2;
    const color = symbolDupMarkPrefs.color || DEFAULT_SYMBOL_DUP_MARK.color;
    const sig = `${addr}|${normalizeDupSymbol(symbol)}|${n}|${total}|${waitDup ? 1 : 0}|${color}`;
    const ticker = findTickerEl(card, symbol);
    if (symbolDupSigCache.get(card) === sig) {
      if (showBubble && ticker instanceof HTMLElement) placeSymBubble(card, ticker);
      if (showFirst && ticker?.classList.contains("flap-sym-first")) return;
      if (showBubble && card.querySelector("[data-flap-sym-bubble='1']")) return;
      if (!showFirst && !showBubble && !card.querySelector("[data-flap-sym-bubble='1']")) return;
    }
    card.classList.toggle("flap-sym-dup", showFirst || showBubble);
    card.querySelectorAll(".flap-sym-first").forEach((nEl) => {
      if (nEl !== ticker) {
        nEl.classList.remove("flap-sym-first");
        if (nEl instanceof HTMLElement) nEl.style.removeProperty("--flap-sym-color");
      }
    });
    if (ticker instanceof HTMLElement) {
      ticker.classList.toggle("flap-sym-first", showFirst);
      if (showFirst) ticker.style.setProperty("--flap-sym-color", color);
      else ticker.style.removeProperty("--flap-sym-color");
    }
    let bubble = card.querySelector("[data-flap-sym-bubble='1']");
    if (!showBubble || !(ticker instanceof HTMLElement)) {
      if (bubble) bubble.remove();
    } else {
      if (!(bubble instanceof HTMLElement)) {
        bubble = document.createElement("span");
        bubble.setAttribute("data-flap-sym-bubble", "1");
        bubble.className = "flap-sym-bubble";
        bubble.setAttribute("aria-hidden", "true");
        card.appendChild(bubble);
      } else if (bubble.parentNode !== card) {
        card.appendChild(bubble);
      }
      const label = String(n);
      if (bubble.textContent !== label) bubble.textContent = label;
      placeSymBubble(card, ticker, bubble);
    }
    symbolDupSigCache.set(card, sig);
  }

  function placeSymBubble(card, ticker, bubble) {
    const el = bubble || card.querySelector("[data-flap-sym-bubble='1']");
    if (!(el instanceof HTMLElement) || !(card instanceof HTMLElement) || !(ticker instanceof HTMLElement)) {
      return;
    }
    try {
      const cr = card.getBoundingClientRect();
      const tr = ticker.getBoundingClientRect();
      el.style.left = `${Math.round(tr.left - cr.left - 6)}px`;
      el.style.top = `${Math.round(tr.top - cr.top - 8)}px`;
    } catch (_pos) {
      el.style.left = "88px";
      el.style.top = "2px";
    }
  }

  function paintTrenchCardExtras(root = null) {
    if (!isGmgnHost() && !isDebotHost()) return;
    if (!isScanPageAllowed()) return;
    const marksOn = devCountMarkPrefs.enabled === true || twHandleMarkPrefs.enabled === true;
    const symOn = symbolDupMarkPrefs.enabled === true;
    if (!marksOn && !symOn) return;
    const scope = root instanceof HTMLElement ? root : document;
    let items;
    try {
      items = scope.querySelectorAll(trenchMarkCardSelector());
    } catch (_q) {
      return;
    }
    const vh = window.innerHeight || 800;
    let n = 0;
    const cap = 32;
    const symQueue = [];
    for (let i = 0; i < items.length && n < cap; i += 1) {
      const el = items[i];
      if (!(el instanceof HTMLElement) || !el.isConnected) continue;
      const card = resolveMarkCard(el);
      if (!card) continue;
      let top = 0;
      try {
        const r = card.getBoundingClientRect();
        top = r.top;
        if (!root) {
          if (!(r.width >= 160 && r.height >= 48 && r.bottom > -40 && r.top < vh + 80)) continue;
        }
      } catch (_g) {
        // keep
      }
      n += 1;
      const token = hrefTokenFromMarkCard(card);
      if (!token) {
        if (marksOn) clearCardMark(card);
        if (symOn) clearSymbolDupOnCard(card);
        continue;
      }
      const prev = card.getAttribute("data-flap-mark-ca") || "";
      if (prev && prev !== token) {
        clearCardMark(card);
        clearSymbolDupOnCard(card);
      }
      if (marksOn) applyCardMarkToEl(card, token);
      if (symOn) symQueue.push({ card, token, top });
    }
    if (!symQueue.length) return;
    // 同一轮里位置是同一时刻量的：先登记列里靠下（先出）的卡，同秒创建时 seq 才对。
    symQueue.sort((a, b) => b.top - a.top);
    for (let i = 0; i < symQueue.length; i += 1) {
      applySymbolDupToEl(symQueue[i].card, symQueue[i].token);
    }
  }

  function paintSymbolDupMarks(root = null) {
    if (!symbolDupMarkPrefs.enabled) return;
    paintTrenchCardExtras(root);
  }

  function paintGmgnCardMarks(root = null) {
    if (!devCountMarkPrefs.enabled && !twHandleMarkPrefs.enabled) return;
    paintTrenchCardExtras(root);
  }

  function reactFiberOfCard(el) {
    if (!el || isDebotHost()) return null;
    try {
      if (cachedReactFiberKey && cachedReactFiberKey in el) return el[cachedReactFiberKey];
      const names = Object.getOwnPropertyNames(el);
      for (let i = 0; i < names.length; i += 1) {
        if (String(names[i]).startsWith("__reactFiber")) {
          cachedReactFiberKey = names[i];
          return el[cachedReactFiberKey];
        }
      }
    } catch (_rf) {
      // ignore
    }
    return null;
  }

  function scrapeCardMarkFromFiber(root) {
    let f = reactFiberOfCard(root);
    for (let i = 0; i < 20 && f; i += 1) {
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        const bags = [p.data, p.token, p.item, p.row];
        for (let j = 0; j < bags.length; j += 1) {
          const d = bags[j];
          if (!d || typeof d !== "object") continue;
          const stats =
            d.dev_token_stats && typeof d.dev_token_stats === "object" ? d.dev_token_stats : null;
          const social =
            d.social_info && typeof d.social_info === "object" ? d.social_info : null;
          const address = cardMarkMetaAddr(
            d.address || d.a || d.contract || d.tokenAddress || d.token_address
          );
          const decision =
            Core && typeof Core.gmgnDevCreatedCount === "function"
              ? Core.gmgnDevCreatedCount(d, stats && stats.created_count)
              : null;
          const count = decision
            ? Math.floor(Number(decision.count) || 0)
            : Math.floor(
                Number(d.creator_created_count ?? d.d_ccc ?? (stats && stats.created_count)) || 0
              );
          const twitter = normalizeCardMarkHandle(
            (social && (social.twitter_screen_name || social.twitter)) ||
              d.twitter_username ||
              d.twitter ||
              d.m_x ||
              d.tu ||
              ""
          );
          const symbol = String(
            d.symbol ||
              d.s ||
              d.ticker ||
              d.token_symbol ||
              (d.meta && (d.meta.symbol || d.meta.token_symbol)) ||
              ""
          )
            .trim()
            .slice(0, 32);
          const created = hostCreatedAtFromRaw(
            (d.meta && (d.meta.create_time || d.meta.created_at || d.meta.created_timestamp)) ||
              d.create_time ||
              d.created_timestamp ||
              d.open_timestamp ||
              d.created_at ||
              d.c ||
              0
          );
          if (address || count > 0 || twitter || symbol) {
            return { address, count: count > 0 ? count : 0, twitter, symbol, created };
          }
        }
      }
      f = f.return;
    }
    return null;
  }

  function isTwitterJumpHref(href) {
    const s = String(href || "").trim();
    if (!s) return false;
    if (!/(?:^https?:\/\/)?(?:www\.)?(?:x\.com|twitter\.com)\//i.test(s)) return false;
    // GMGN 新卡常用短链 x.com/i/status/{id}，作者只在链接文字里；勿把 /i/ 一律当内部页丢掉。
    if (/\/i\/status\b/i.test(s)) return true;
    if (/\/(search|intent|i\/|home|share|explore|hashtag|compose)\b/i.test(s)) return false;
    return true;
  }

  function isDebotMetricGlyph(el, cardRect) {
    if (!(el instanceof HTMLElement)) return false;
    let br;
    try {
      br = el.getBoundingClientRect();
    } catch (_r) {
      return false;
    }
    if (br.width < 8 || br.width > 22 || br.height < 8 || br.height > 22) return false;
    const top = br.top - cardRect.top;
    return top >= 36 && top <= 84;
  }

  function findDebotMetricStrip(card) {
    if (!(card instanceof HTMLElement) || !isDebotHost()) return null;
    let cr;
    try {
      cr = card.getBoundingClientRect();
    } catch (_c) {
      return null;
    }
    const seeds = card.querySelectorAll(
      'img, a[href*="x.com"], a[href*="twitter.com"], a[href*="youtube"], a[href*="tiktok"], a[href*="douyin"]'
    );
    const lim = Math.min(seeds.length, 24);
    for (let i = 0; i < lim; i += 1) {
      const el = seeds[i];
      if (!isDebotMetricGlyph(el, cr)) continue;
      let p = el.parentElement;
      for (let d = 0; d < 6 && p && p !== card; d += 1) {
        if (!(p instanceof HTMLElement)) break;
        let pr;
        let cs;
        try {
          pr = p.getBoundingClientRect();
          cs = getComputedStyle(p);
        } catch (_p) {
          break;
        }
        const flex = cs.display === "flex" || cs.display === "inline-flex";
        if (
          flex &&
          p.children.length >= 3 &&
          pr.width >= 160 &&
          pr.height >= 14 &&
          pr.height <= 28
        ) {
          return p;
        }
        p = p.parentElement;
      }
    }
    return null;
  }

  function findDebotSecondIcon(card) {
    const strip = findDebotMetricStrip(card);
    if (!strip) return null;
    const visuals = [];
    for (let i = 0; i < strip.children.length; i += 1) {
      const child = strip.children[i];
      if (!(child instanceof HTMLElement)) continue;
      const t = String(child.textContent || "").replace(/\s+/g, "");
      if (/^\d+[smhd]\|?$/i.test(t) || t === "|") continue;
      visuals.push(child);
    }
    const cluster = visuals[1];
    if (cluster instanceof HTMLElement) {
      const nodes = cluster.querySelectorAll("a, img");
      const nlim = Math.min(nodes.length, 8);
      for (let i = 0; i < nlim; i += 1) {
        const el = nodes[i];
        if (!(el instanceof HTMLElement)) continue;
        const href =
          el.getAttribute("href") || el.closest?.("a")?.getAttribute("href") || "";
        if (/\/search\?/i.test(href)) continue;
        let br;
        try {
          br = el.getBoundingClientRect();
        } catch (_b) {
          continue;
        }
        if (br.width >= 8 && br.width <= 22 && br.height >= 8 && br.height <= 22) {
          return el.closest?.("a") instanceof HTMLElement ? el.closest("a") : el;
        }
      }
      return cluster;
    }
    return visuals[0] instanceof HTMLElement ? visuals[0] : null;
  }

  function findTwNoteAnchor(card) {
    if (!(card instanceof HTMLElement)) return null;
    if (isDebotHost()) return findDebotSecondIcon(card);
    const links = card.querySelectorAll('a[href*="x.com"], a[href*="twitter.com"]');
    let best = null;
    let bestScore = -1;
    const lim = Math.min(links.length, 12);
    for (let i = 0; i < lim; i += 1) {
      const el = links[i];
      if (!(el instanceof HTMLElement) || el === card) continue;
      const href = el.getAttribute("href") || "";
      if (!isTwitterJumpHref(href)) continue;
      let score = 10;
      const t = String(el.textContent || "").replace(/\s+/g, "");
      const isHandle = /^@[A-Za-z0-9_]{2,32}$/.test(t);
      try {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const iconish = r.width <= 28 && r.height <= 28;
        if (iconish && !isHandle) score += 60;
        else if (iconish) score += 18;
        if (isHandle) score += 6;
      } catch (_br) {
        continue;
      }
      if (/\/status\//i.test(href)) score += 18;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) return best;
    const nodes = card.querySelectorAll("div, span, a");
    const nlim = Math.min(nodes.length, 80);
    for (let i = 0; i < nlim; i += 1) {
      const el = nodes[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.querySelector?.("div, span, a")) continue;
      const t = String(el.textContent || "").trim();
      if (/^@[A-Za-z0-9_]{2,32}$/.test(t)) return el;
    }
    return null;
  }

  function twNoteInsertAfter(anchor, card) {
    if (!(anchor instanceof HTMLElement)) return null;
    let el = anchor;
    const p = el.parentElement;
    if (
      p instanceof HTMLElement &&
      p !== card &&
      !p.matches?.(GMGN_TOKEN_ITEM_SELECTOR)
    ) {
      try {
        const r = p.getBoundingClientRect();
        if (p.children.length <= 2 && r.width <= 40 && r.height <= 36) el = p;
      } catch (_wrap) {
        // keep anchor
      }
    }
    return el;
  }

  function placeGmgnTwNoteChip(card, chip, anchor) {
    if (!(chip instanceof HTMLElement) || !(card instanceof HTMLElement)) return;
    const host = twNoteInsertAfter(anchor, card);
    if (!(host instanceof HTMLElement) || !host.parentNode) return;
    if (chip.previousElementSibling !== host) host.insertAdjacentElement("afterend", chip);
  }

  function scrapeTwHandleFromDom(card) {
    if (!(card instanceof HTMLElement)) return "";
    const links = card.querySelectorAll('a[href*="x.com"], a[href*="twitter.com"]');
    const lim = Math.min(links.length, 12);
    for (let i = 0; i < lim; i += 1) {
      const el = links[i];
      if (!(el instanceof HTMLElement)) continue;
      const href = el.getAttribute("href") || "";
      const fromText = normalizeCardMarkHandle(el.textContent || "");
      if (fromText) return fromText;
      if (!isTwitterJumpHref(href)) continue;
      const fromHref = normalizeCardMarkHandle(href);
      if (fromHref) return fromHref;
    }
    const nodes = card.querySelectorAll("div, span, a");
    const nlim = Math.min(nodes.length, 80);
    for (let i = 0; i < nlim; i += 1) {
      const el = nodes[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.querySelector?.("div, span, a")) continue;
      const t = String(el.textContent || "").trim();
      if (/^@[A-Za-z0-9_]{2,32}$/.test(t)) return normalizeCardMarkHandle(t);
    }
    return "";
  }

  function placeTwNoteChip(card, chip, anchor) {
    if (!(chip instanceof HTMLElement) || !(card instanceof HTMLElement) || !isDebotHost()) {
      return;
    }
    if (chip.parentNode !== card) card.appendChild(chip);
    let x = 140;
    let y = 52;
    try {
      const cr = card.getBoundingClientRect();
      if (anchor instanceof HTMLElement) {
        const ar = anchor.getBoundingClientRect();
        x = Math.round(ar.right - cr.left + 4);
        y = Math.round(ar.top - cr.top + (ar.height - 15) / 2);
      }
    } catch (_pos) {
      // keep fallback
    }
    chip.style.left = `${Math.max(8, x)}px`;
    chip.style.top = `${Math.max(2, y)}px`;
  }

  function resolveGmgnMarkCard(el) {
    if (!(el instanceof HTMLElement)) return null;
    if (el.matches?.(GMGN_TOKEN_ITEM_SELECTOR)) return el;
    return el.closest?.(GMGN_TOKEN_ITEM_SELECTOR) || null;
  }

  function resolveDebotMarkCard(el) {
    if (!(el instanceof HTMLElement) || !isDebotHost()) return null;
    const a = el.matches?.('a[href*="/token/"]')
      ? el
      : el.closest?.('a[href*="/token/"]');
    if (!(a instanceof HTMLElement)) return null;
    const href = a.getAttribute("href") || "";
    if (!/\/token\/bsc\//i.test(href) && !isBscTokenRouteHref(href) && !isRobinhoodTokenRouteHref(href)) return null;
    if (isDebotTickerChip(a) || isDebotSideRailCard(a) || isBadgeMountForbidden(a)) return null;
    if (isDebotTokenPage() && isDebotTokenHeaderCard(a)) {
      return null;
    }
    try {
      const r = a.getBoundingClientRect();
      if (r.width < 160 || r.height < 48 || r.height > DEBOT_TRENCH_ROW_MAX_H) return null;
    } catch (_sz) {
      // ignore
    }
    return a;
  }

  function resolveMarkCard(el) {
    if (isGmgnHost()) return resolveGmgnMarkCard(el);
    if (isDebotHost()) return resolveDebotMarkCard(el);
    return null;
  }

  function clearCardMark(card) {
    if (!(card instanceof HTMLElement)) return;
    card.classList.remove("flap-card-mark", "flap-card-mark--dev", "flap-card-mark--tw");
    card.style.removeProperty("--flap-dev-color");
    card.style.removeProperty("--flap-tw-color");
    card.removeAttribute("data-flap-mark-ca");
    try {
      card.querySelectorAll("[data-flap-dev-chip='1'], [data-flap-tw-chip='1']").forEach((n) => n.remove());
      card.querySelectorAll(".flap-dev-count-host").forEach((n) => {
        n.classList.remove("flap-dev-count-host");
      });
    } catch (_rm) {
      // ignore
    }
    try {
      cardMarkSigCache.delete(card);
    } catch (_wm) {
      // ignore
    }
  }

  function clearAllCardMarks() {
    try {
      document.querySelectorAll(".flap-card-mark, [data-flap-mark-ca]").forEach((el) => {
        if (el instanceof HTMLElement) clearCardMark(el);
      });
    } catch (_all) {
      // ignore
    }
  }

  function placeDevCountChip(card, chip) {
    if (!(chip instanceof HTMLElement) || !(card instanceof HTMLElement)) return;
    if (chip.parentNode !== card) card.appendChild(chip);
    chip.style.removeProperty("left");
    chip.style.removeProperty("top");
  }

  function upsertMarkChip(card, kind, text, color, anchor) {
    const attr = kind === "dev" ? "data-flap-dev-chip" : "data-flap-tw-chip";
    const cls = kind === "dev" ? "flap-dev-count-chip" : "flap-tw-note-chip";
    let chip = card.querySelector(`[${attr}="1"]`);
    if (!text) {
      if (chip) chip.remove();
      return;
    }
    if (!(chip instanceof HTMLElement)) {
      chip = document.createElement("span");
      chip.setAttribute(attr, "1");
      chip.className = cls;
      chip.setAttribute("aria-hidden", "true");
      if (kind === "tw" && isDebotHost()) {
        card.appendChild(chip);
      } else if (kind === "tw" && anchor instanceof HTMLElement && anchor.parentNode) {
        placeGmgnTwNoteChip(card, chip, anchor);
      } else {
        card.appendChild(chip);
      }
    } else if (kind === "tw" && isDebotHost()) {
      if (chip.parentNode !== card) card.appendChild(chip);
    } else if (kind === "tw" && anchor instanceof HTMLElement) {
      placeGmgnTwNoteChip(card, chip, anchor);
    }
    if (chip.textContent !== text) chip.textContent = text;
    chip.style.setProperty("--flap-chip-color", color);
    chip.style.color = chipInkForHex(color);
    if (kind === "dev") placeDevCountChip(card, chip);
    if (kind === "tw" && isDebotHost()) placeTwNoteChip(card, chip, anchor);
  }

  function chipInkForHex(hex) {
    const s = String(hex || "");
    if (!/^#[0-9a-fA-F]{6}$/.test(s)) return "#111";
    const n = parseInt(s.slice(1), 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 148 ? "#111" : "#fff";
  }

  function applyCardMarkToEl(card, token) {
    if (!(card instanceof HTMLElement) || !token) {
      if (card instanceof HTMLElement) clearCardMark(card);
      return;
    }
    const addr = String(token).toLowerCase();
    const cached = cardMarkMetaByAddr.get(addr) || { count: 0, twitter: "" };
    const needFiber =
      isGmgnHost() &&
      ((devCountMarkPrefs.enabled && !(cached.count > 0)) ||
        (twHandleMarkPrefs.enabled && !cached.twitter));
    const fiber = needFiber ? scrapeCardMarkFromFiber(card) : null;
    const fiberOk = Boolean(fiber) && (!fiber.address || fiber.address === addr);
    const count =
      (fiberOk && fiber.count > 0 ? fiber.count : 0) ||
      (cached.count > 0 ? cached.count : 0) ||
      0;
    const twitter =
      (fiberOk && fiber.twitter) ||
      cached.twitter ||
      (twHandleMarkPrefs.enabled ? scrapeTwHandleFromDom(card) : "") ||
      "";
    const devRule = count > 0 ? pickDevCountRule(count) : null;
    const twRule = pickTwHandleRule(twitter);
    const sig = `${addr}|${devRule ? `${devRule.op}:${devRule.min}:${devRule.color}:${count}` : ""}|${
      twRule ? `${twRule.handle}:${twRule.note}:${twRule.color}` : ""
    }`;
    const hasDevChip = Boolean(card.querySelector?.("[data-flap-dev-chip='1']"));
    const hasTwChip = Boolean(card.querySelector?.("[data-flap-tw-chip='1']"));
    if (
      cardMarkSigCache.get(card) === sig &&
      card.getAttribute("data-flap-mark-ca") === addr &&
      (!devRule || hasDevChip) &&
      (!twRule || hasTwChip)
    ) {
      if (twRule) {
        const chip = card.querySelector("[data-flap-tw-chip='1']");
        const anchor = findTwNoteAnchor(card);
        if (chip instanceof HTMLElement) {
          if (isDebotHost()) placeTwNoteChip(card, chip, anchor);
          else placeGmgnTwNoteChip(card, chip, anchor);
        }
      }
      if (devRule) {
        const chip = card.querySelector("[data-flap-dev-chip='1']");
        if (chip instanceof HTMLElement) placeDevCountChip(card, chip);
      }
      return;
    }
    if (!devRule && !twRule) {
      clearCardMark(card);
      return;
    }
    card.classList.add("flap-card-mark");
    card.classList.toggle("flap-card-mark--dev", Boolean(devRule));
    card.classList.toggle("flap-card-mark--tw", Boolean(twRule));
    if (devRule) card.style.setProperty("--flap-dev-color", devRule.color);
    else card.style.removeProperty("--flap-dev-color");
    if (twRule) card.style.setProperty("--flap-tw-color", twRule.color);
    else card.style.removeProperty("--flap-tw-color");
    card.setAttribute("data-flap-mark-ca", addr);
    upsertMarkChip(
      card,
      "dev",
      devRule ? formatDevCountChip(count) : "",
      devRule ? devRule.color : "",
      null
    );
    const twAnchor = twRule ? findTwNoteAnchor(card) : null;
    upsertMarkChip(
      card,
      "tw",
      twRule ? twRule.note || `@${twRule.handle}` : "",
      twRule ? twRule.color : "",
      twAnchor
    );
    cardMarkSigCache.set(card, sig);
  }

  function hrefTokenFromMarkCard(card) {
    if (!(card instanceof HTMLElement)) return "";
    const href =
      card.getAttribute("href") ||
      card.querySelector?.("[href*='/bsc/token/0x'], [href*='/robinhood/token/0x'], [href*='/token/bsc/0x'], [href*='/token/robinhood/0x']")?.getAttribute("href") ||
      "";
    const m = String(href).match(/0x[a-fA-F0-9]{40}/i);
    return m ? m[0].toLowerCase() : "";
  }

  /** Virtual list reuses TokenItem / Debot row: href swap + inner childList wipe chips. */
  function applyCardMarksFromMutations(records) {
    if ((!isGmgnHost() && !isDebotHost()) || !records?.length) return;
    if (!anyTrenchMarkOn() || !isScanPageAllowed()) return;
    let hrefSwap = false;
    for (let i = 0; i < records.length; i += 1) {
      if (records[i] && records[i].type === "attributes" && records[i].attributeName === "href") {
        hrefSwap = true;
        break;
      }
    }
    const now = Date.now();
    if (!hrefSwap && now - cardMarkMutAt < 120) return;
    cardMarkMutAt = now;
    const marksOn = devCountMarkPrefs.enabled || twHandleMarkPrefs.enabled;
    const symOn = symbolDupMarkPrefs.enabled === true;
    const seen = new Set();
    const consider = (node) => {
      if (!(node instanceof HTMLElement) || seen.size >= 24) return;
      const card = resolveMarkCard(node);
      if (!(card instanceof HTMLElement) || !card.isConnected || seen.has(card)) return;
      seen.add(card);
      const token = hrefTokenFromMarkCard(card);
      const prev = card.getAttribute("data-flap-mark-ca") || "";
      if (prev && token && prev !== token) {
        clearCardMark(card);
        clearSymbolDupOnCard(card);
      }
      if (!token) {
        if (marksOn) clearCardMark(card);
        if (symOn) clearSymbolDupOnCard(card);
        return;
      }
      if (marksOn) applyCardMarkToEl(card, token);
      if (symOn) applySymbolDupToEl(card, token);
    };
    for (let i = 0; i < records.length && seen.size < 24; i += 1) {
      const rec = records[i];
      if (!rec) continue;
      if (rec.type === "attributes" && rec.attributeName === "href") {
        consider(rec.target);
        continue;
      }
      if (rec.type !== "childList") continue;
      consider(rec.target);
      const added = rec.addedNodes || [];
      for (let j = 0; j < added.length && seen.size < 24; j += 1) consider(added[j]);
    }
  }

  function hydrateTaxRecvHidePrefs() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get(
        [TAX_RECV_HIDE_KEY, SUFFIX_HIDE_KEY, VAULT_HIDE_KEY, SEARCH_HIDE_KEY, SEARCH_BADGE_POS_KEY, CHART_JUMP_KEY, LICENSE_KEY, DEVICE_ID_KEY, DEV_COUNT_MARK_KEY, TW_HANDLE_MARK_KEY, SYMBOL_DUP_MARK_KEY],
        (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        taxRecvHidePrefs = normalizeTaxRecvHidePrefs(items?.[TAX_RECV_HIDE_KEY]);
        suffixHidePrefs = normalizeSuffixHidePrefs(items?.[SUFFIX_HIDE_KEY]);
        vaultHidePrefs = normalizeVaultHidePrefs(items?.[VAULT_HIDE_KEY]);
        searchHidePrefs = normalizeSearchHidePrefs(items?.[SEARCH_HIDE_KEY]);
        searchBadgePos = normalizeSearchBadgePos(items?.[SEARCH_BADGE_POS_KEY]);
        chartJumpPrefs = normalizeChartJumpPrefs(items?.[CHART_JUMP_KEY]);
        pushChartJumpPrefsToPage();
        devCountMarkPrefs = normalizeDevCountMarkPrefs(items?.[DEV_COUNT_MARK_KEY]);
        twHandleMarkPrefs = normalizeTwHandleMarkPrefs(items?.[TW_HANDLE_MARK_KEY]);
        symbolDupMarkPrefs = normalizeSymbolDupMarkPrefs(items?.[SYMBOL_DUP_MARK_KEY]);
        pushDevCountVerifyToPage();
        try {
          chrome.storage.session?.get([SYMBOL_DUP_SEEN_KEY], (seenItems) => {
            if (!isExtensionContextValid() || chrome.runtime.lastError) return;
            hydrateSymbolDupSeen(seenItems?.[SYMBOL_DUP_SEEN_KEY]);
            try {
              paintTrenchCardExtras();
            } catch (_ps) {
              // ignore
            }
          });
        } catch (_sess) {
          // ignore
        }
        const lic = items?.[LICENSE_KEY];
        licenseAccessKey = String(lic?.key || "").trim();
        let devId = normalizeLicenseDeviceId(items?.[DEVICE_ID_KEY]);
        if (!devId && typeof crypto !== "undefined" && crypto.randomUUID) {
          devId = crypto.randomUUID().toLowerCase();
          chrome.storage.local.set({ [DEVICE_ID_KEY]: { id: devId } });
        }
        licenseDeviceId = devId;
        markLicensePrefsReady();
        void refreshLicenseAccessState("hydrate");
        pushTaxRecvPrefsToPage();
        pushSuffixHidePrefsToPage();
        pushVaultHidePrefsToPage();
        // Re-push after page-hook may finish loading
        window.setTimeout(() => {
          pushTaxRecvPrefsToPage();
          pushSuffixHidePrefsToPage();
          pushVaultHidePrefsToPage();
          pushChartJumpPrefsToPage();
        }, 200);
        window.setTimeout(() => {
          pushTaxRecvPrefsToPage();
          pushSuffixHidePrefsToPage();
          pushVaultHidePrefsToPage();
          pushChartJumpPrefsToPage();
        }, 1000);
        scheduleTaxRecvHideApply(0);
        try {
          paintTrenchCardExtras();
        } catch (_pm) {
          // ignore
        }
      });
    } catch {
      // ignore
    }
  }

  /**
   * Only trench / meme list cards — never token header, search overlay, top ticker,
   * Debot 钱包追踪 left rail, or absolute virtual-list rows (DOM hide → holes).
   * GMGN hide is JSON-only (see applyTaxRecvHideNow); this scope is for Debot fallback.
   */
  function isTaxRecvHideScopeCard(card) {
    if (!(card instanceof HTMLElement) || !document.contains(card)) return false;
    // Search / modal / dialog overlays
    try {
      if (
        card.closest?.(
          '[role="dialog"], [role="presentation"], .MuiModal-root, .MuiDialog-root, [data-state="open"][class*="dialog" i]'
        )
      ) {
        return false;
      }
    } catch (_err) {
      // ignore
    }
    // Our overlay badge mounts
    try {
      if (
        card.closest?.(
          '[data-flap-mount*="overlay"], [data-flap-mount="gmgn-overlay-volume"]'
        )
      ) {
        return false;
      }
    } catch (_err2) {
      // ignore
    }
    // Token detail header / K-line top tax area
    try {
      if (typeof isGmgnTokenPage === "function" && isGmgnTokenPage()) {
        if (typeof isGmgnTokenHeaderCard === "function" && isGmgnTokenHeaderCard(card)) {
          return false;
        }
        if (
          card.querySelector?.('[data-fee-header="1"]') &&
          !card.closest?.(GMGN_TRENCH_ROOT_SELECTOR)
        ) {
          return false;
        }
      }
      if (typeof isDebotTokenPage === "function" && isDebotTokenPage()) {
        if (
          typeof isDebotTokenHeaderZoneCard === "function" &&
          isDebotTokenHeaderZoneCard(card)
        ) {
          return false;
        }
      }
    } catch (_err3) {
      // ignore
    }
    // Top watchlist / ticker chips
    try {
      const r = card.getBoundingClientRect();
      if (r.top >= 0 && r.top < 88 && r.height > 0 && r.height < 44 && r.width < 220) {
        return false;
      }
    } catch (_err4) {
      // ignore
    }

    // Absolute / fixed rows: never DOM-hide (virtual list holes)
    try {
      const pos = window.getComputedStyle(card).position;
      if (pos === "absolute" || pos === "fixed") return false;
    } catch (_errPos) {
      // ignore
    }

    if (isGmgnHost()) {
      // GMGN uses JSON filter only — DOM scope unused for hide, but keep trench check
      try {
        if (card.closest?.(GMGN_TRENCH_ROOT_SELECTOR)) return true;
        if (card.closest?.("div.flex.flex-col.flex-1.overflow-hidden")) return true;
        if (card.closest?.("div.flex.flex-col.flex-1.border-line-100")) return true;
      } catch (_err5) {
        // ignore
      }
      return false;
    }

    if (isDebotHost()) {
      // Never touch 钱包追踪 / side rails
      if (isDebotSideRailCard(card)) return false;
      try {
        const r = card.getBoundingClientRect();
        // Left rail zone (js-mcp: 钱包追踪 col left=0 w≈291)
        if (r.left < 260) return false;
        // Main meme cards are ~320–360 wide
        if (r.width > 0 && r.width < 240) return false;
      } catch (_errGeom) {
        // ignore
      }
      try {
        const path = String(location.pathname || "");
        if (path.includes("/token")) {
          return false;
        }
        if (path.includes("/meme") || path === "/" || path.includes("meme")) {
          return true;
        }
      } catch (_err6) {
        // ignore
      }
      return false;
    }
    return false;
  }

  /**
   * Debot 三栏：仅「新创建」可 DOM 隐藏。
   * 优先读列头文案；几何兜底用主区最左列（排除侧栏 left&lt;260）。
   */
  function isDebotNewCreationColumnCard(card) {
    if (!(card instanceof HTMLElement) || !isDebotHost()) return false;
    const kline = isDebotTokenPage();
    try {
      const cr0 = card.getBoundingClientRect();
      // 首页三列：新创建不在最左<250（那是钱包侧栏）。K 线左侧战壕可以更靠左。
      if (!kline && (cr0.left < 250 || cr0.left >= 900)) return false;
    } catch (_band) {
      // fall through
    }
    try {
      let el = card;
      for (let d = 0; d < 10 && el; d += 1) {
        if (!(el instanceof HTMLElement)) break;
        let r = null;
        try {
          r = el.getBoundingClientRect();
        } catch (_e) {
          r = null;
        }
        if (
          r &&
          r.height > 280 &&
          r.height < 1400 &&
          r.width > 260 &&
          r.width < 780
        ) {
          const head = String((el.children && el.children[0] && el.children[0].textContent) || "")
            .replace(/\s+/g, " ")
            .slice(0, 24);
          if (/新创建/.test(head)) return true;
          if (/即将打满|已迁移|已开盘/.test(head)) return false;
        }
        el = el.parentElement;
      }
      const cr = card.getBoundingClientRect();
      if (cr.width < 2) return false;
      if (kline) return false;
      if (cr.left < 250 || cr.left >= 900) return false;
      const mainLeft = 260;
      const mainW = Math.max(300, window.innerWidth - mainLeft - 80);
      const colW = mainW / 3;
      if (cr.left >= mainLeft - 20 && cr.left < mainLeft + colW - 40) return true;
    } catch (_err) {
      // ignore
    }
    return false;
  }

  function debotListHideRoot(card) {
    if (!(card instanceof HTMLElement)) return card;
    const row = card.closest?.('a[href*="/token/"]');
    if (row instanceof HTMLElement && isDebotTrenchRowCard(row)) return row;
    try {
      const r = card.getBoundingClientRect();
      if (
        r.height >= DEBOT_TRENCH_ROW_MIN_H &&
        r.height <= DEBOT_TRENCH_ROW_MAX_H &&
        r.width >= DEBOT_TRENCH_ROW_MIN_W
      ) {
        return card;
      }
    } catch (_row) {
      // ignore
    }
    // 禁止爬到列 viewport（absolute 常是 666×1073，藏了会整列消失）
    return card;
  }

  function taxRecvHidesGeniusTokens() {
    return (
      taxRecvHidePrefs &&
      taxRecvHidePrefs.enabled === true &&
      taxRecvHidePrefs.hideGenius === true
    );
  }

  /** 「纯金库不屏蔽」勾选且本卡是纯税收金库：优先 fee 缓存，退回徽章文案（🎁 无百分比、无其它段）。 */
  function keepPureTaxVault(token, card) {
    if (!vaultHidePrefs || vaultHidePrefs.keepPureTaxVault !== true) return false;
    const fee =
      modeCache.get(token) ||
      (typeof isPersistentCacheHit === "function" && isPersistentCacheHit(token)
        ? persistentCache.get(token)
        : null);
    if (fee && typeof fee === "object" && fee.is_vault === true) return feeEntryIsPureVault(fee);
    let text = "";
    try {
      const badge = card && card.querySelector?.(".gmgn-fee-mode-icon");
      text = badge ? String(badge.textContent || "") : "";
    } catch (_b) {
      text = "";
    }
    const feePart = text.includes("|") ? text.slice(text.indexOf("|") + 1) : text;
    return /🎁(?!\d)/.test(feePart) && !/[💎🔥💧🎓💛📈]|👨‍🍳/u.test(feePart);
  }

  function shouldHideVaultCard(token, card) {
    if (!vaultHidePrefs || vaultHidePrefs.enabled !== true) return false;
    if (isGeniusFunToken(token)) return vaultHidePrefs.hideGenius === true;
    const vk = vaultKindFromFeeOrBadge(token, card);
    if (vk === "tax" && vaultHidePrefs.hideVaultToWallet === true && isVaultToWallet(token)) {
      return true;
    }
    if (vk === "stock") return vaultHidePrefs.hideStockVault === true;
    if (vk === "tax") return vaultHidePrefs.hideTaxVault === true && !keepPureTaxVault(token, card);
    return false;
  }

  function normalizeSearchHidePrefs(raw) {
    return { enabled: raw && raw.enabled === true };
  }

  function normalizeChartJumpPrefs(raw) {
    const allowed = {
      follow: 1,
      "15S": 1,
      "30S": 1,
      "1": 1,
      "5": 1,
      "60": 1,
      "240": 1,
      "1D": 1
    };
    const interval = raw && typeof raw.interval === "string" ? raw.interval : "follow";
    return {
      enabled: !raw || raw.enabled !== false,
      interval: Object.prototype.hasOwnProperty.call(allowed, interval) ? interval : "follow"
    };
  }

  function pushChartJumpPrefsToPage() {
    const prefs = normalizeChartJumpPrefs(chartJumpPrefs);
    chartJumpPrefs = prefs;
    try {
      document.documentElement?.setAttribute(
        "data-flap-chart-jump",
        (prefs.enabled ? "1" : "0") + ":" + prefs.interval
      );
    } catch (_e) {
      // ignore
    }
  }

  function isSearchHideEnabled() {
    return Boolean(
      searchHidePrefs &&
        searchHidePrefs.enabled === true &&
        isAllowedScanChain() &&
        !isGmgnRobinhoodPage()
    );
  }

  function vaultKindFromFeeOrBadge(token, card) {
    let text = "";
    try {
      const badge =
        (card && card.querySelector?.(".gmgn-fee-mode-icon")) ||
        (card && card.matches?.(".gmgn-fee-mode-icon") ? card : null);
      text = badge ? String(badge.textContent || "") : "";
    } catch (_b) {
      text = "";
    }
    if (text.includes("📈")) return "stock";
    if (text.includes("🎁")) return "tax";
    const fee =
      modeCache.get(token) ||
      (typeof isPersistentCacheHit === "function" && isPersistentCacheHit(token)
        ? persistentCache.get(token)
        : null);
    if (fee && typeof fee === "object") {
      if (fee.is_stocks_vault === true) return "stock";
      if (fee.is_vault === true) return "tax";
    }
    return null;
  }

  function chefPctFromBadge(card) {
    let text = "";
    try {
      const badge = card && card.querySelector?.(".gmgn-fee-mode-icon");
      text = badge ? String(badge.textContent || "") : "";
    } catch (_b) {
      text = "";
    }
    if (!text.includes("👨‍🍳")) return null;
    const m = text.match(/👨‍🍳\s*(\d+)\s*%/);
    if (m) return Number(m[1]);
    // Genius `🎁👨‍🍳→GENI`：👨‍🍳 只表示 Dev 有份，不是 100% 厨师。
    if (text.indexOf("🎁") >= 0 && text.indexOf("🎁") < text.indexOf("👨‍🍳")) return null;
    return 100;
  }

  /**
   * 搜索弹层的资金接收判定。
   * 有收款地址时走白名单；search_v4 / 徽章还没有地址时仍按百分比藏行，且不写 hideAddrSet。
   * 已经有地址且未命中隐藏（白名单或未过阈值）时，不再用徽章百分比把行藏回去。
   */
  function searchTaxRecvHidden(info, card, addr) {
    if (info && shouldHideTaxRecv(info, addr)) return true;
    if (info && taxRecvEntryAddrs(info).length) return false;
    if (info && info.isVault === true) return false;
    const fromInfo = info && Number(info.recvPct) > 0 ? Number(info.recvPct) : null;
    const pct = fromInfo != null ? fromInfo : chefPctFromBadge(card);
    if (pct == null) return false;
    return shouldHideTaxRecv(
      { recvPct: pct, isVault: false, source: "search" },
      addr,
      { searchWithoutAddr: true }
    );
  }

  function shouldHideSearchOverlayToken(token, card) {
    if (!isSearchHideEnabled()) return false;
    const addr = String(token || "").toLowerCase();
    if (isGeniusFunToken(addr)) {
      if (
        vaultHidePrefs &&
        vaultHidePrefs.enabled === true &&
        vaultHidePrefs.hideGenius === true
      ) {
        return true;
      }
      if (!taxRecvHidesGeniusTokens()) return false;
      return searchTaxRecvHidden(resolveTaxRecvInfo(addr), card, addr);
    }
    if (!TARGET_TOKEN_RE.test(addr)) return false;
    const vk = vaultKindFromFeeOrBadge(addr, card);
    if (
      vaultHidePrefs &&
      vaultHidePrefs.enabled === true &&
      vaultHidePrefs.hideVaultToWallet === true &&
      vk === "tax" &&
      isVaultToWallet(addr)
    ) {
      return true;
    }
    if (vaultHidePrefs && vaultHidePrefs.enabled === true && vk) {
      if (vk === "stock" && vaultHidePrefs.hideStockVault === true) return true;
      if (vk === "tax" && vaultHidePrefs.hideTaxVault === true && !keepPureTaxVault(addr, card)) {
        return true;
      }
    }
    if (taxRecvHidePrefs && taxRecvHidePrefs.enabled === true) {
      const info = resolveTaxRecvInfo(addr);
      if (vk != null) {
        if (info && info.isVault !== true && shouldHideTaxRecv(info, addr)) return true;
      } else if (searchTaxRecvHidden(info, card, addr)) {
        return true;
      }
    }
    return false;
  }

  function setCardSearchHidden(card, hide) {
    if (!(card instanceof HTMLElement)) return;
    const on = hide === true;
    const was = card.getAttribute(SEARCH_HIDE_ATTR) === "1";
    if (on === was) {
      if (on && card.style.display !== "none") card.style.display = "none";
      return;
    }
    if (on) {
      card.setAttribute(SEARCH_HIDE_ATTR, "1");
      card.style.display = "none";
      return;
    }
    card.removeAttribute(SEARCH_HIDE_ATTR);
    if (card.style.display === "none") card.style.display = "";
  }

  function collectSearchOverlayCards() {
    const out = [];
    const seen = new Set();
    const add = (card, token) => {
      if (!(card instanceof HTMLElement) || seen.has(card)) return;
      if (typeof isBadgeMountForbidden === "function" && isBadgeMountForbidden(card)) return;
      const addr = String(token || "").toLowerCase();
      seen.add(card);
      out.push({ card, token: addr });
    };
    try {
      document.querySelectorAll("[data-flap-overlay-card='1']").forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        const token =
          el.dataset[CARD_MARK] ||
          el.getAttribute(CARD_DATA) ||
          (typeof normalizeToken === "function"
            ? normalizeToken(el.getAttribute("href") || "")
            : "");
        add(el, token);
      });
    } catch (_ov) {
      // ignore
    }
    try {
      const list =
        document.querySelector('[data-sentry-source-file="SearchCoinList.tsx"]') ||
        document.querySelector('[data-sentry-source-file="SearchModalDetail.tsx"]');
      if (list) {
        list.querySelectorAll("[href*='/token/0x'], [href*='/bsc/token/0x']").forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          const card =
            (typeof findGmgnOverlayCard === "function" && findGmgnOverlayCard(el)) || el;
          const token =
            typeof normalizeToken === "function"
              ? normalizeToken(el.getAttribute("href") || "")
              : "";
          add(card, token);
        });
      }
    } catch (_list) {
      // ignore
    }
    try {
      if (typeof isDebotHost === "function" && isDebotHost()) {
        document
          .querySelectorAll(
            '.MuiDialog-root a[href*="/token/bsc/"], .MuiModal-root a[href*="/token/bsc/"], [role="dialog"] a[href*="/token/bsc/"], ' +
              '.MuiDialog-root a[href*="/token/robinhood/"], .MuiModal-root a[href*="/token/robinhood/"], [role="dialog"] a[href*="/token/robinhood/"]'
          )
          .forEach((el) => {
            if (!(el instanceof HTMLElement)) return;
            const token =
              typeof normalizeToken === "function"
                ? normalizeToken(el.getAttribute("href") || "")
                : "";
            let card = el;
            // 结果行大约 70px。内层名字链接只有约 32px，藏它藏不住整行。
            let cur = el;
            for (let depth = 0; cur && depth < 6; depth += 1) {
              if (cur.matches?.('a[href*="/token/"]')) {
                try {
                  const r = cur.getBoundingClientRect();
                  if (r.height >= 60 && r.width >= 240) {
                    card = cur;
                    break;
                  }
                } catch (_r) {
                  // ignore
                }
              }
              const parent = cur.parentElement;
              if (!(parent instanceof HTMLElement)) break;
              if (parent.matches?.('[role="dialog"], .MuiDialog-root, .MuiModal-root')) break;
              cur = parent;
            }
            add(card, token);
          });
      }
    } catch (_debot) {
      // ignore
    }
    try {
      document.querySelectorAll(`[${SEARCH_HIDE_ATTR}="1"]`).forEach((el) => {
        if (!(el instanceof HTMLElement) || seen.has(el)) return;
        const token =
          el.dataset[CARD_MARK] ||
          (typeof normalizeToken === "function"
            ? normalizeToken(el.getAttribute("href") || "")
            : "");
        add(el, token);
      });
    } catch (_hid) {
      // ignore
    }
    return out;
  }

  function isSearchOverlayUiOpen() {
    if (lastOverlayOpen) return true;
    if (typeof isOverlayFast === "function" && isOverlayFast()) return true;
    return false;
  }

  function clearSearchOverlayHidesIfAny() {
    if (!searchOverlayDidHide) return;
    try {
      document.querySelectorAll(`[${SEARCH_HIDE_ATTR}="1"]`).forEach((el) => {
        if (el instanceof HTMLElement) setCardSearchHidden(el, false);
      });
    } catch (_clr) {
      // ignore
    }
    searchOverlayDidHide = false;
  }

  function applySearchOverlayHideNow() {
    if (!isSearchOverlayUiOpen()) {
      clearSearchOverlayHidesIfAny();
      return;
    }
    const want =
      isSearchHideEnabled() &&
      Boolean(
        (taxRecvHidePrefs && taxRecvHidePrefs.enabled === true) ||
          (vaultHidePrefs && vaultHidePrefs.enabled === true)
      );
    if (!want) {
      clearSearchOverlayHidesIfAny();
      return;
    }
    const keep = new Set();
    let hid = false;
    for (const row of collectSearchOverlayCards()) {
      keep.add(row.card);
      const hide =
        TARGET_TOKEN_RE.test(row.token) || isGeniusFunToken(row.token)
          ? shouldHideSearchOverlayToken(row.token, row.card)
          : false;
      setCardSearchHidden(row.card, hide);
      if (hide) hid = true;
    }
    try {
      document.querySelectorAll(`[${SEARCH_HIDE_ATTR}="1"]`).forEach((el) => {
        if (el instanceof HTMLElement && !keep.has(el)) setCardSearchHidden(el, false);
      });
    } catch (_stale) {
      // ignore
    }
    if (hid) searchOverlayDidHide = true;
  }

  function scheduleSearchOverlayHideApply(delayMs) {
    if (!isSearchOverlayUiOpen()) {
      if (searchOverlayHideTimer) {
        window.clearTimeout(searchOverlayHideTimer);
        searchOverlayHideTimer = 0;
      }
      clearSearchOverlayHidesIfAny();
      return;
    }
    const d = Math.max(0, Number(delayMs) || 0);
    if (searchOverlayHideTimer) {
      window.clearTimeout(searchOverlayHideTimer);
      searchOverlayHideTimer = 0;
    }
    searchOverlayHideTimer = window.setTimeout(() => {
      searchOverlayHideTimer = 0;
      try {
        applySearchOverlayHideNow();
      } catch (_err) {
        // ignore
      }
    }, d);
  }

  function taxRecvAllowListActive() {
    const allow = taxRecvHidePrefs && taxRecvHidePrefs.allow;
    if (!Array.isArray(allow)) return false;
    for (let i = 0; i < allow.length; i += 1) {
      const r = allow[i];
      if (r && r.enabled !== false && r.address) return true;
    }
    return false;
  }

  function taxRecvEntryAddrs(entry) {
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.recv_addrs)) return [];
    return entry.recv_addrs;
  }

  function pushTaxRecvAddrList(out, seen, value) {
    if (out.length >= 16) return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) pushTaxRecvAddrList(out, seen, value[i]);
      return;
    }
    const addr = String(value || "")
      .trim()
      .toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(addr) || seen.has(addr)) return;
    seen.add(addr);
    out.push(addr);
  }

  /** search_v4 / ranks 的 host-fee 带 recv_addrs；/modes 结果没有，用 vault_address 兜底。 */
  function hostFeeRecvAddrsFromRaw(raw, entry) {
    const out = [];
    const seen = new Set();
    pushTaxRecvAddrList(out, seen, raw && raw.recv_addrs);
    if (!out.length) pushTaxRecvAddrList(out, seen, entry && entry.vault_address);
    if (!out.length) pushTaxRecvAddrList(out, seen, raw && raw.vault_address);
    return out;
  }

  function shouldHideTaxRecv(entry, token, opts) {
    if (!taxRecvHidePrefs || taxRecvHidePrefs.enabled !== true) return false;
    if (!entry || typeof entry !== "object") return false;
    const addr = String(token || entry.address || "").toLowerCase();
    if (addr && isGeniusFunToken(addr) && !taxRecvHidesGeniusTokens()) return false;
    // 金库始终显示
    if (entry.isVault === true) return false;
    const pct = Number(entry.recvPct);
    if (!Number.isFinite(pct) || pct <= 0) return false;
    const thr = Number(taxRecvHidePrefs.thresholdPct);
    const threshold = Number.isFinite(thr) ? thr : DEFAULT_TAX_RECV_HIDE.thresholdPct;
    const over = threshold <= 0 || pct + 1e-9 >= threshold;
    if (!over) return false;
    // 白名单开着且没有收款地址时，不要把 CA 塞进 hideAddrSet。
    // 搜索弹层可以传 searchWithoutAddr：先按百分比藏行，地址后到再按白名单放行。
    const addrs = taxRecvEntryAddrs(entry);
    if (taxRecvAllowListActive()) {
      if (!addrs.length) {
        if (!opts || opts.searchWithoutAddr !== true) return false;
      } else if (Core.taxRecvAllowHit(taxRecvHidePrefs.allow, addrs)) {
        return false;
      }
    }
    return true;
  }

  function mergeTaxRecvEntries(entries) {
    if (!Array.isArray(entries) || !entries.length) return false;
    let changed = false;
    for (const row of entries) {
      if (!row || typeof row !== "object") continue;
      const addr = String(row.address || "")
        .trim()
        .toLowerCase();
      if (!TARGET_TOKEN_RE.test(addr) && !isGeniusFunToken(addr)) continue;
      const recvPct = Number(row.recvPct);
      if (!Number.isFinite(recvPct)) continue;
      const next = {
        recvPct,
        isVault: row.isVault === true,
        source: typeof row.source === "string" ? row.source : "",
        recv_addrs: taxRecvEntryAddrs(row)
      };
      const prev = taxRecvMap.get(addr);
      if (!prev) {
        taxRecvMap.set(addr, next);
        changed = true;
        continue;
      }
      // Host list (gmgn/debot) wins over fee; vault flag latches true; recvPct takes max.
      const hostNext = next.source === "gmgn" || next.source === "debot";
      const hostPrev = prev.source === "gmgn" || prev.source === "debot";
      const mergedAddrs = [];
      const seenAddrs = new Set();
      const pushAddrs = (list) => {
        if (!Array.isArray(list)) return;
        for (let i = 0; i < list.length && mergedAddrs.length < 16; i += 1) {
          const a = String(list[i] || "").toLowerCase();
          if (!a || seenAddrs.has(a)) continue;
          seenAddrs.add(a);
          mergedAddrs.push(a);
        }
      };
      pushAddrs(prev.recv_addrs);
      pushAddrs(next.recv_addrs);
      const merged = {
        recvPct: Math.max(prev.recvPct, next.recvPct),
        isVault: Boolean(prev.isVault || next.isVault),
        source: hostNext ? next.source : hostPrev ? prev.source : next.source || prev.source,
        recv_addrs: mergedAddrs
      };
      const prevAddrSig = Array.isArray(prev.recv_addrs) ? prev.recv_addrs.join(",") : "";
      if (
        merged.recvPct !== prev.recvPct ||
        merged.isVault !== prev.isVault ||
        merged.source !== prev.source ||
        prevAddrSig !== mergedAddrs.join(",")
      ) {
        taxRecvMap.set(addr, merged);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Second data path: our /modes fee result already knows market_bps + is_vault.
   * 👨‍🍳 badges mean non-vault marketing share — use this when list hook was late.
   */
  function ingestFeeEntryForTaxRecv(token, entry) {
    if (!token || !entry) return false;
    const addr = String(token).toLowerCase();
    if (!TARGET_TOKEN_RE.test(addr) && !isGeniusFunToken(addr)) return false;
    if (isGeniusFunToken(addr) && !taxRecvHidesGeniusTokens()) return false;
    if (entry.is_vault) return false;
    const marketBps = Number(entry.market_bps) || 0;
    if (marketBps <= 0 && !entry.is_vault) {
      // no marketing share — do not invent hide signal
      return false;
    }
    const recvPct = marketBps / 100; // 10000 bps → 100%
    const recvAddrs = taxRecvEntryAddrs(entry);
    const merged = mergeTaxRecvEntries([
      {
        address: addr,
        recvPct,
        isVault: Boolean(entry.is_vault),
        source: "fee",
        recv_addrs: recvAddrs
      }
    ]);
    if (
      shouldHideTaxRecv(
        { recvPct, isVault: false, source: "fee", recv_addrs: recvAddrs },
        addr
      )
    ) {
      notifyPageHookHideAddrs([addr]);
    }
    return merged;
  }

  function notifyPageHookHideAddrs(addrs) {
    const list = [];
    for (let i = 0; i < (addrs || []).length; i += 1) {
      const tok = String(addrs[i] || "").toLowerCase();
      if ((!TARGET_TOKEN_RE.test(tok) && !isGeniusFunToken(tok)) || pageHookHideSent.has(tok)) continue;
      pageHookHideSent.add(tok);
      list.push(tok);
    }
    if (!list.length) return;
    if (pageHookHideSent.size > 2000) pageHookHideSent.clear();
    try {
      window.postMessage(
        { source: "flap-fee-info", type: "hide-addrs", addrs: list },
        "*"
      );
    } catch (_pm) {
      // ignore
    }
  }

  function entryShouldNotifyListHide(token, entry) {
    if (!entry) return false;
    const addr = String(token || "").toLowerCase();
    if (isGeniusFeeEntry(entry, addr)) {
      if (
        vaultHidePrefs &&
        vaultHidePrefs.enabled === true &&
        vaultHidePrefs.hideGenius === true
      ) {
        return true;
      }
      if (!taxRecvHidesGeniusTokens()) return false;
      if (entry.is_vault === true || entry.is_stocks_vault === true) return false;
      const pct = (Number(entry.market_bps) || 0) / 100;
      return shouldHideTaxRecv(
        {
          recvPct: pct,
          isVault: false,
          source: "fee",
          recv_addrs: taxRecvEntryAddrs(entry)
        },
        addr
      );
    }
    if (!TARGET_TOKEN_RE.test(addr)) return false;
    if (typeof shouldHideByCustomSuffix === "function" && shouldHideByCustomSuffix(addr)) {
      return true;
    }
    if (vaultHidePrefs && vaultHidePrefs.enabled === true) {
      const hideTax = vaultHidePrefs.hideTaxVault === true;
      const hideStock = vaultHidePrefs.hideStockVault === true;
      const hideGenius = vaultHidePrefs.hideGenius === true;
      const hideToWallet = vaultHidePrefs.hideVaultToWallet === true;
      const taxOn = hideTax || (!hideTax && !hideStock && !hideGenius && !hideToWallet);
      if (
        hideToWallet &&
        entry.is_vault === true &&
        entry.is_stocks_vault !== true &&
        (entry.vault_to_wallet === true || isVaultToWallet(addr))
      ) {
        return true;
      }
      if (entry.is_stocks_vault === true && hideStock) return true;
      const keepPure = vaultHidePrefs.keepPureTaxVault === true && feeEntryIsPureVault(entry);
      if (entry.is_vault === true && entry.is_stocks_vault !== true && taxOn && !keepPure) {
        return true;
      }
    }
    if (taxRecvHidePrefs && taxRecvHidePrefs.enabled === true) {
      if (entry.is_vault === true || entry.is_stocks_vault === true) return false;
      const pct = (Number(entry.market_bps) || 0) / 100;
      if (
        pct > 0 &&
        shouldHideTaxRecv(
          {
            recvPct: pct,
            isVault: false,
            source: "fee",
            recv_addrs: taxRecvEntryAddrs(entry)
          },
          addr
        )
      ) {
        return true;
      }
    }
    return false;
  }

  function ingestFeeAndNotifyListHide(token, entry) {
    try {
      ingestFeeEntryForTaxRecv(token, entry);
    } catch (_ing) {
      // ignore
    }
    try {
      if (entryShouldNotifyListHide(token, entry)) notifyPageHookHideAddrs([token]);
    } catch (_n) {
      // ignore
    }
  }

  /**
   * Climb from a token leaf toward a list card root (bounded).
   * Prefer existing fee card marks when present.
   */
  function climbTaxRecvCardRoot(el) {
    if (!(el instanceof HTMLElement)) return null;
    let cur = el;
    for (let i = 0; i < 14 && cur && cur !== document.body; i++) {
      if (cur.dataset?.[CARD_MARK] || cur.getAttribute?.(CARD_DATA)) return cur;
      cur = cur.parentElement;
    }
    cur = el;
    for (let i = 0; i < 10 && cur && cur !== document.body; i++) {
      const tag = (cur.tagName || "").toLowerCase();
      if (tag === "tr" || tag === "li" || tag === "article") return cur;
      try {
        const r = cur.getBoundingClientRect();
        if (r.height >= 48 && r.height <= 420 && r.width >= 160) {
          const cls = String(cur.className || "");
          if (
            cur.getAttribute("data-index") != null ||
            /card|row|item|token|mui/i.test(cls)
          ) {
            return cur;
          }
        }
      } catch (_err) {
        // ignore
      }
      cur = cur.parentElement;
    }
    return el.closest?.("div") || el.parentElement;
  }

  function setCardTaxRecvHidden(card, hide) {
    if (!(card instanceof HTMLElement)) return;
    const on = hide === true;
    const was = card.getAttribute(TAX_RECV_HIDE_ATTR) === "1";
    // GMGN 虚拟列表：只用 attr + reflow，避免 display:none 黑洞
    if (isGmgnHost()) {
      if (on === was) return;
      if (on) {
        card.setAttribute(TAX_RECV_HIDE_ATTR, "1");
        card.classList.remove(TAX_RECV_HIDE_CLASS);
      } else {
        card.removeAttribute(TAX_RECV_HIDE_ATTR);
        card.classList.remove(TAX_RECV_HIDE_CLASS);
        try {
          card.style.transform = "";
          card.style.visibility = "";
          card.style.height = "";
          card.style.minHeight = "";
          card.style.overflow = "";
          card.style.pointerEvents = "";
        } catch (_e) {
          // ignore
        }
      }
      return;
    }
    if (
      on === was &&
      (on
        ? card.classList.contains(TAX_RECV_HIDE_CLASS)
        : !card.classList.contains(TAX_RECV_HIDE_CLASS))
    ) {
      return;
    }
    if (on) {
      card.classList.add(TAX_RECV_HIDE_CLASS);
      card.setAttribute(TAX_RECV_HIDE_ATTR, "1");
    } else {
      card.classList.remove(TAX_RECV_HIDE_CLASS);
      card.removeAttribute(TAX_RECV_HIDE_ATTR);
    }
  }

  function resolveTaxRecvInfo(token) {
    const addr = String(token || "").toLowerCase();
    if (!addr) return null;
    const fromMap = taxRecvMap.get(addr);
    if (fromMap) return fromMap;
    const fee =
      modeCache.get(addr) ||
      (isPersistentCacheHit(addr) ? persistentCache.get(addr) : null);
    if (!fee) return null;
    const marketBps = Number(fee.market_bps) || 0;
    if (marketBps <= 0 && !fee.is_vault) return null;
    return {
      recvPct: marketBps / 100,
      isVault: Boolean(fee.is_vault),
      source: "fee",
      recv_addrs: taxRecvEntryAddrs(fee)
    };
  }

  function applyGmgnNewCreationListHide() {
    // GMGN 虚拟列表禁止 DOM hide/reflow：按 children 重写 translateY 会打乱新创建顺序，
    // K 线还会把整列 height:0。过滤只走 page-hook 数据层。
    clearAllTaxRecvDomHide();
  }

  /**
   * Apply hide/unhide.
   * Debot: DOM hide on non-absolute board cards only.
   * GMGN: **不做 DOM hide/reflow**（absolute 虚拟列表会跳动、徽章错位）。
   *        只靠 page-hook 在 HTTP + SharedWorker 数据层过滤（对齐 GMGN 原生「筛完再渲染」）。
   */
  function applyTaxRecvHideNow() {
    const recvOn = taxRecvHidePrefs && taxRecvHidePrefs.enabled === true;
    const suffixOn =
      suffixHidePrefs &&
      suffixHidePrefs.enabled === true &&
      isAllowedScanChain() &&
      (suffixHidePrefs.rules || []).some((r) => r && r.enabled !== false && r.suffix);
    const vaultOn = vaultHidePrefs && vaultHidePrefs.enabled === true;
    // Always clear when all disabled
    if (!recvOn && !suffixOn && !vaultOn) {
      clearAllTaxRecvDomHide();
      return;
    }

    if (isGmgnHost()) {
      applyGmgnNewCreationListHide();
      return;
    }

    const seen = new WeakSet();

    const applyTokenCard = (card, token) => {
      if (!(card instanceof HTMLElement) || !token) return;
      if (seen.has(card)) return;
      seen.add(card);
      const hideEl = isDebotHost() ? debotListHideRoot(card) : card;
      if (!isTaxRecvHideScopeCard(card)) {
        setCardTaxRecvHidden(card, false);
        if (hideEl !== card) setCardTaxRecvHidden(hideEl, false);
        return;
      }
      // Debot：仅「新创建」栏 DOM 隐藏；即将打满/已迁移永不藏
      if (isDebotHost() && !isDebotNewCreationColumnCard(card)) {
        setCardTaxRecvHidden(card, false);
        if (hideEl !== card) setCardTaxRecvHidden(hideEl, false);
        return;
      }
      const info = resolveTaxRecvInfo(token);
      let hideRecv = info ? shouldHideTaxRecv(info, token) : false;
      if (!hideRecv && taxRecvHidePrefs && taxRecvHidePrefs.enabled === true) {
        const vk = vaultKindFromFeeOrBadge(token, card);
        if (vk == null) {
          const pct = chefPctFromBadge(card);
          if (pct != null) {
            hideRecv = shouldHideTaxRecv({
              recvPct: pct,
              isVault: false,
              source: "badge"
            }, token);
          }
        }
      }
      const hideSuffix = shouldHideByCustomSuffix(token);
      const hideVault = shouldHideVaultCard(token, card);
      setCardTaxRecvHidden(hideEl, hideRecv || hideSuffix || hideVault);
    };

    let scopeRoots = [];
    try {
      if (isDebotHost()) {
        scopeRoots = [...document.querySelectorAll("main")].filter(Boolean);
      }
    } catch (_errScope) {
      scopeRoots = [];
    }
    if (!scopeRoots.length) scopeRoots = [document.body].filter(Boolean);

    const queryInScopes = (sel) => {
      const out = [];
      const seenEl = new Set();
      for (const root of scopeRoots) {
        if (!root || typeof root.querySelectorAll !== "function") continue;
        try {
          root.querySelectorAll(sel).forEach((el) => {
            if (seenEl.has(el)) return;
            seenEl.add(el);
            out.push(el);
          });
        } catch (_errQ) {
          // ignore
        }
      }
      return out;
    };

    queryInScopes(`[${CARD_DATA}]`).forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      const token = (
        card.dataset[CARD_MARK] ||
        card.getAttribute(CARD_DATA) ||
        ""
      ).toLowerCase();
      if (!token) return;
      applyTokenCard(card, token);
    });

    queryInScopes(`.gmgn-fee-mode-icon[data-fee-token]`).forEach((icon) => {
      if (!(icon instanceof HTMLElement)) return;
      const token = String(icon.dataset.feeToken || "").toLowerCase();
      if (!TARGET_TOKEN_RE.test(token) && !isGeniusFunToken(token)) return;
      const card =
        icon.closest?.(`[${CARD_DATA}]`) ||
        climbTaxRecvCardRoot(icon.parentElement || icon);
      applyTokenCard(card, token);
    });

    document.querySelectorAll(`[${TAX_RECV_HIDE_ATTR}="1"]`).forEach((el) => {
      if (!(el instanceof HTMLElement)) return;
      if (!isTaxRecvHideScopeCard(el)) setCardTaxRecvHidden(el, false);
    });
  }

  function scheduleTaxRecvHideApply(delayMs) {
    const d = Math.max(0, Number(delayMs) || 0);
    if (taxRecvHideApplyTimer) {
      window.clearTimeout(taxRecvHideApplyTimer);
      taxRecvHideApplyTimer = 0;
    }
    taxRecvHideApplyTimer = window.setTimeout(() => {
      taxRecvHideApplyTimer = 0;
      try {
        applyTaxRecvHideNow();
      } catch (_err) {
        // ignore
      }
      if (lastOverlayOpen || (typeof isOverlayFast === "function" && isOverlayFast())) {
        try {
          applySearchOverlayHideNow();
        } catch (_ov) {
          // ignore
        }
      }
    }, d);
  }

  function deriveHostFeeMode(raw) {
    const dividend_bps = Number(raw.dividend_bps) || 0;
    const market_bps = Number(raw.market_bps) || 0;
    const deflation_bps = Number(raw.deflation_bps) || 0;
    const lp_bps = Number(raw.lp_bps) || 0;
    const giggle_charity_bps = Number(raw.giggle_charity_bps) || 0;
    const binance_charity_bps = Number(raw.binance_charity_bps) || 0;
    const is_vault = Boolean(raw.is_vault);
    const segments = [];
    if (dividend_bps > 0) segments.push({ kind: "holder", bps: dividend_bps, pri: 0 });
    const gift_bps = effectiveGeniusGiftBps(raw);
    if (gift_bps > 0) {
      segments.push({ kind: "gift", bps: gift_bps, pri: 1 });
      if (market_bps > 0) segments.push({ kind: "creator", bps: market_bps, pri: 4 });
    } else if (market_bps > 0) {
      segments.push({
        kind: is_vault ? "gift" : "creator",
        bps: market_bps,
        pri: is_vault ? 1 : 4
      });
    }
    if (giggle_charity_bps > 0) segments.push({ kind: "giggle", bps: giggle_charity_bps, pri: 2 });
    if (binance_charity_bps > 0) {
      segments.push({ kind: "binance", bps: binance_charity_bps, pri: 3 });
    }
    if (deflation_bps > 0) segments.push({ kind: "burn", bps: deflation_bps, pri: 5 });
    if (lp_bps > 0) segments.push({ kind: "lp", bps: lp_bps, pri: 6 });
    if (!segments.length) return { mode: "unknown", top_segment: "unknown" };
    segments.sort((a, b) => b.bps - a.bps || a.pri - b.pri);
    const top_segment = segments[0].kind;
    let mode = top_segment;
    if (segments.length > 1) mode = "hybrid";
    return { mode, top_segment };
  }

  function collectBasketAddrRows(entries) {
    const rows = [];
    const seen = new Set();
    const ingest = (entry) => {
      if (!entry || !Array.isArray(entry.basket_assets)) return;
      for (const b of entry.basket_assets) {
        const a = String(b?.address || "").toLowerCase();
        const s = String(b?.symbol || b?.name || "").trim();
        if (!/^0x[a-f0-9]{40}$/.test(a) || !s || seen.has(a)) continue;
        seen.add(a);
        rows.push({ address: a, symbol: s });
      }
    };
    if (!entries) return rows;
    if (Array.isArray(entries)) {
      for (const item of entries) {
        if (Array.isArray(item) && item[1]) ingest(item[1]);
        else ingest(item);
      }
    }
    return rows;
  }

  function broadcastBasketAddrCache(entries) {
    const rows = collectBasketAddrRows(entries);
    if (!rows.length) return;
    try {
      window.postMessage({ source: "flap-fee-info", type: "basket-addr-cache", rows }, "*");
    } catch (_bc) {
      // ignore
    }
  }

  function hostFeeQuoteBecameReal(prev, entry) {
    if (!prev || !entry) return false;
    if (forceVaultNativePoolQuote(entry) && !isRealPoolQuoteSymbol(entry.quote_symbol || "")) {
      return false;
    }
    const nextQ = formatPoolQuoteSymbol(entry.quote_symbol || "");
    const prevNative = quoteSymbolLooksNative(prev.quote_symbol);
    const nextNative = quoteSymbolLooksNative(entry.quote_symbol);
    if (prevNative && !nextNative && nextQ) return true;
    const prevTok = String(prev.quote_token || "").toLowerCase();
    const nextTok = String(entry.quote_token || "").toLowerCase();
    if (
      (!prevTok || prevTok === WBNB_ADDRESS) &&
      nextTok &&
      nextTok !== WBNB_ADDRESS &&
      nextTok !== prevTok &&
      nextTok !== "0x0000000000000000000000000000000000000000"
    ) {
      return true;
    }
    return false;
  }

  function hostFeeDividendBecameReal(prev, entry) {
    if (!prev || !entry) return false;
    const prevUnresolved = dividendSymbolLooksUnresolved(prev.dividend_symbol || "");
    const nextUnresolved = dividendSymbolLooksUnresolved(entry.dividend_symbol || "");
    if (dividendPayoutLooksNative(entry)) return false;
    return prevUnresolved && !nextUnresolved;
  }

  function robinhoodExclusiveKind(entry) {
    if (!entry) return "";
    const d = Number(entry.dividend_bps) || 0;
    const m = Number(entry.market_bps) || 0;
    if (d > 0 && m <= 0) return "holder";
    if (m > 0 && d <= 0) return "creator";
    if (d > 0 && m > 0) return "hybrid";
    return "";
  }

  /** Robinhood 无 /modes 纠偏：禁止 JSON 半包把分红打成厨师；迟到分红可以纠正首帧厨师。 */
  function robinhoodHostFeeShouldApply(prev, entry) {
    if (!prev) return true;
    const prevKind = robinhoodExclusiveKind(prev);
    const nextKind = robinhoodExclusiveKind(entry);
    if (prevKind && nextKind && prevKind !== nextKind) {
      if (entry.__fromFiber === true) return true;
      // 首帧厨师 / 虚拟列表残留：后续分红包（含 JSON）可以纠正；反向仍禁止。
      if (prevKind === "creator" && nextKind === "holder") return true;
      return false;
    }
    return true;
  }

  function hostFeeEntryShouldApply(prev, entry) {
    if (!prev) return true;
    // 链上 Hook 结果（带费率 / 销毁节奏）不让宿主的「没分配」条目盖掉；宿主 Hook 条目之间按普通规则更新。
    if (
      !prev.source_host &&
      prev.mode === "hook" &&
      entry.source_host &&
      hostFeeAllocationBps(entry) <= 0
    ) {
      return false;
    }
    // 没有 s_tal 的后续 brew 包只补报价和税率，不能盖掉已经画出的分配。
    if (
      entry.platform === "brew" &&
      entry.__poolOnly === true &&
      prev.platform === "brew" &&
      hostFeeAllocationBps(prev) > 0
    ) {
      return false;
    }
    // 后来的 brew / 4444 必须能补上底池；不要反过来让 Genius stub 盖掉它们。
    if (entry.platform === "brew" || entry.platform === "four_pool" || entry.__poolOnly === true) {
      return true;
    }
    if (entry.__pons_v2 === true || prev.__pons_v2 === true) {
      return robinhoodHostFeeShouldApply(prev, entry);
    }
    // Genius v3 链上已定案「只有平台费」：宿主（GMGN 把平台份额剔掉后全 0）不能盖回 ⏳ 再打 /modes。
    if (
      !prev.source_host &&
      geniusPlatformOnly(prev) &&
      entry.source_host &&
      hostFeeAllocationBps(entry) <= 0
    ) {
      return false;
    }
    // 链上已回空 unknown，宿主又没有分配（只有 Tax 2%）：盖上去只会变回 ⏳ 并再打 /modes，
    // js-mcp 0x74c7…7777 每 0.6s 一次死循环。Genius 例外（stub 要带 platform 去问曲线）。
    if (
      !prev.source_host &&
      prev.mode === "unknown" &&
      hostFeeAllocationBps(prev) <= 0 &&
      entry.source_host &&
      hostFeeAllocationBps(entry) <= 0 &&
      entry.__geniusfun !== true &&
      !isGeniusFunToken(entry.address || prev.address || "")
    ) {
      return false;
    }
    if (
      prev.mode === "unknown" &&
      hostFeeAllocationBps(prev) <= 0 &&
      hostFeeAllocationBps(entry) > 0
    ) {
      return true;
    }
    if (
      dividendPayoutLooksNative(entry) &&
      !dividendPayoutLooksNative(prev) &&
      (Number(entry.dividend_bps) || 0) > 0 &&
      entry.source_host
    ) {
      return false;
    }
    if (
      !quoteSymbolLooksNative(prev.quote_symbol) &&
      quoteSymbolLooksNative(entry.quote_symbol) &&
      entry.source_host
    ) {
      return false;
    }
    if (hostFeeQuoteBecameReal(prev, entry)) return true;
    if (hostFeeDividendBecameReal(prev, entry)) return true;
    const prevDiv = compactBasketSymbol(prev.dividend_symbol || "");
    const nextDiv = compactBasketSymbol(entry.dividend_symbol || "");
    if (
      prevDiv &&
      nextDiv &&
      !sameSymbol(prevDiv, nextDiv) &&
      !dividendSymbolLooksUnresolved(entry.dividend_symbol) &&
      !dividendPayoutLooksNative(entry)
    ) {
      return true;
    }
    if (prev.is_stocks_vault && !entry.is_stocks_vault && !entry.is_vault) return true;
    if (entry.is_stocks_vault && !prev.is_stocks_vault) {
      if (!basketLooksLikeNativeOnly(entry.basket_assets)) return true;
    }
    // leftover 💎/QQQB 写在纯金库卡上：fiber 金库必须覆盖（15min 采样 币安商城）
    if (entry.is_vault && !prev.is_vault) return true;
    if (
      entry.is_vault &&
      (Number(entry.dividend_bps) || 0) === 0 &&
      (Number(prev.dividend_bps) || 0) > 0
    ) {
      return true;
    }
    // leftover 💎 写在创作者卡上（15min_r2 Cat of Gnosis）
    if (
      entry.source_host &&
      !entry.is_vault &&
      (Number(entry.dividend_bps) || 0) === 0 &&
      (Number(entry.market_bps) || 0) > 0 &&
      ((Number(prev.dividend_bps) || 0) > 0 || prev.is_stocks_vault)
    ) {
      return true;
    }
    const pb = normalizeBasketAssets(prev.basket_assets).length;
    const nb = normalizeBasketAssets(entry.basket_assets).length;
    if (nb > pb) return true;
    if (
      dividendPayoutLooksNative(entry) &&
      !dividendPayoutLooksNative(prev) &&
      (Number(entry.dividend_bps) || 0) > 0 &&
      entry.source_host
    ) {
      return false;
    }
    if (
      nb < pb &&
      entry.source_host &&
      (prev.is_stocks_vault || prev.is_vault)
    ) {
      const nextIsTaxVault =
        entry.is_vault && !entry.is_stocks_vault && nb === 0;
      if (nextIsTaxVault) return true;
      return false;
    }
    if (
      entry.source_host &&
      !prev.source_host &&
      prev.__needsChain !== true &&
      basketSymbolsReady(prev.basket_assets) &&
      basketSymbolsReady(entry.basket_assets) &&
      pb > 0 &&
      pb === nb
    ) {
      const prevSyms = basketDisplaySymbols(prev.basket_assets).map(symbolKey).sort().join(",");
      const nextSyms = basketDisplaySymbols(entry.basket_assets).map(symbolKey).sort().join(",");
      if (prevSyms && nextSyms && prevSyms !== nextSyms) return false;
    }
    if (entry.source_host && !prev.source_host) {
      if (nb > pb) return true;
      if (prev.mode === "unknown" && hostFeeAllocationBps(prev) <= 0) return true;
      if (prev.label && prev.__needsChain !== true) return false;
      return true;
    }
    if (entry.__needsChain !== true && prev.__needsChain === true) return true;
    if (
      entry.source_host &&
      basketSymbolsReady(entry.basket_assets) &&
      !basketSymbolsReady(prev.basket_assets)
    ) {
      return true;
    }
    if (
      !entry.source_host &&
      prev.source_host &&
      entry.dividend_symbol &&
      prev.dividend_symbol &&
      !sameSymbol(entry.dividend_symbol, prev.dividend_symbol)
    ) {
      return true;
    }
    if (prev.source_host && prev.__needsChain !== true && !entry.source_host) return false;
    return !prev.source_host || prev.__needsChain === true;
  }

  function applyHostFeeQuotePatches(patches) {
    if (!isBadgeAccessAllowed()) return;
    if (!Array.isArray(patches) || !patches.length) return;
    for (const raw of patches) {
      if (!raw || typeof raw !== "object") continue;
      const token = String(raw.address || "")
        .trim()
        .toLowerCase();
      if (!isFeeTargetToken(token)) continue;
      const prev = resolveEntry(token);
      if (!prev) continue;
      if (forceVaultNativePoolQuote(prev) && !isRealPoolQuoteSymbol(raw.quote_symbol || "")) {
        continue;
      }
      const fromAddr = catalogTitleForQuoteAddr(raw.quote_token || "");
      const nextRaw = fromAddr || String(raw.quote_symbol || "").trim();
      const nextQ = formatPoolQuoteSymbol(nextRaw);
      const curQ = formatPoolQuoteSymbol(prev.quote_symbol || "");
      const nextTok = String(raw.quote_token || "").toLowerCase();
      const geniusBncbToBnb =
        isGeniusFeeEntry(prev) &&
        curQ === GENIUS_NATIVE_QUOTE &&
        nextQ === "BNB";
      if (!nextQ || (quoteSymbolLooksNative(nextQ) && !geniusBncbToBnb)) continue;
      if (sameSymbol(curQ, nextQ) && (!nextTok || nextTok === (prev.quote_token || ""))) continue;
      const prevFakeBncb =
        curQ === GENIUS_NATIVE_QUOTE &&
        (geniusBncbToBnb ||
          (nextTok &&
            !quoteTokenLooksNative(nextTok) &&
            geniusQuoteSymbolFromAddr(nextTok) !== GENIUS_NATIVE_QUOTE));
      const prevFakeWeth =
        /^(ETH|WETH)$/i.test(curQ) &&
        isGeniusFunToken(token) &&
        nextTok &&
        !quoteTokenLooksNative(nextTok);
      if (
        !quoteSymbolLooksNative(prev.quote_symbol) &&
        curQ &&
        !sameSymbol(curQ, nextQ) &&
        !prevFakeBncb &&
        !prevFakeWeth
      ) {
        continue;
      }
      const entry = {
        ...prev,
        quote_symbol: nextQ,
        quote_token: nextTok || prev.quote_token || ""
      };
      modeCache.set(token, entry);
      persistChainEntryPatch(token, entry);
      applyModeToKnownCards(token, entry);
    }
  }

  function applyHostFeeEntries(entries) {
    if (!isBadgeAccessAllowed()) return;
    if (!Array.isArray(entries) || !entries.length) return;
    const confirmed = [];
    let hostFeeTaxRecvDirty = false;
    for (const raw of entries) {
      if (!raw || typeof raw !== "object") continue;
      const token = String(raw.address || "")
        .trim()
        .toLowerCase();
      // 平台由 page-hook 按 fee-core 注册表判定；有 platform 时以它为准推导旧标记，
      // 没有（Genius stub 等旧路径）才退回 __pons_v2 / __geniusfun。
      const platformSpec = Core.platformSpec(raw.platform);
      const platformId = platformSpec ? platformSpec.id : "";
      const ponsHost =
        platformId === "pons_v2" ||
        platformId === "longxyz" ||
        (!platformSpec && raw.__pons_v2 === true);
      const poolHost =
        platformId === "brew" || platformId === "four_pool" || platformId === "flap_cas20";
      const genius = platformId === "geniusfun" || (!platformSpec && raw.__geniusfun === true);
      if (brewAddrSet.has(token) && platformId !== "brew") continue;
      if (fourPoolAddrSet.has(token) && platformId !== "four_pool") continue;
      if (platformId === "brew") {
        rememberBoundedAddr(brewAddrSet, token);
        notGeniusAddrSet.add(token);
        geniusFunAddrSet.delete(token);
        requestQueue.delete(token);
        cancelIncompleteModes(token);
      } else if (platformId === "four_pool") {
        rememberBoundedAddr(fourPoolAddrSet, token);
        requestQueue.delete(token);
        cancelIncompleteModes(token);
      }
      if (ponsHost) rememberPonsV2Addr(token);
      if (genius) rememberGeniusFunAddr(token);
      if (!isFeeTargetToken(token)) continue;
      rememberFlapPlatformCut(token, raw.flap_platform_bps, raw.flap_cut_known === true);
      rememberHostTaxHint(token, raw.buy_tax_bps, raw.sell_tax_bps);
      // 首屏快照可能早于 page-hook 过滤：判定变化时重跑一次 DOM 屏蔽。
      if (
        rememberVaultToWallet(token, raw.vault_to_wallet) &&
        vaultHidePrefs &&
        vaultHidePrefs.hideVaultToWallet === true
      ) {
        hostFeeTaxRecvDirty = true;
      }
      const hostHookKind =
        raw.flap_hook_kind === "lp_burn" && hostFeeAllocationBps(raw) <= 0 ? "lp_burn" : "";
      const derived = hostHookKind
        ? { mode: "hook", top_segment: "hook" }
        : deriveHostFeeMode(raw);
      const tax_symbol = String(raw.tax_symbol || "").trim();
      const top_payout_symbol =
        derived.top_segment === "burn"
          ? tax_symbol
          : String(raw.top_payout_symbol || raw.dividend_symbol || "").trim();
      const payload = {
        mode: derived.mode,
        label: "",
        title: "",
        top_segment: derived.top_segment,
        top_payout_symbol,
        tax_symbol,
        dividend_bps: Number(raw.dividend_bps) || 0,
        market_bps: Number(raw.market_bps) || 0,
        deflation_bps: Number(raw.deflation_bps) || 0,
        lp_bps: Number(raw.lp_bps) || 0,
        giggle_charity_bps: Number(raw.giggle_charity_bps) || 0,
        binance_charity_bps: Number(raw.binance_charity_bps) || 0,
        gift_bps: Number(raw.gift_bps) || 0,
        is_vault: Boolean(raw.is_vault),
        is_stocks_vault: Boolean(raw.is_stocks_vault),
        buy_tax_bps: Number(raw.buy_tax_bps) || 0,
        sell_tax_bps: Number(raw.sell_tax_bps) || 0,
        dividend_symbol: String(raw.dividend_symbol || "").trim(),
        dividend_token: String(raw.dividend_token || "").toLowerCase(),
        quote_symbol: String(raw.quote_symbol || "").trim(),
        quote_token: String(raw.quote_token || raw.quote_address || "").toLowerCase(),
        vault_address: String(raw.vault_address || "").toLowerCase(),
        basket_assets: normalizeBasketAssets(raw.basket_assets),
        // GMGN 只给机制，没有费率 / 销毁节奏（params=false）；悬浮时再按需问一次链上。
        hook: hostHookKind ? { kind: hostHookKind } : null,
        __poolOnly:
          raw.__poolOnly === true || platformId === "four_pool" || platformId === "flap_cas20",
        fetched_at: Date.now()
      };
      const entry = normalizeResult(payload);
      if (!entry) continue;
      if (platformSpec) entry.platform = platformSpec.id;
      entry.__poolOnly =
        raw.__poolOnly === true || platformId === "four_pool" || platformId === "flap_cas20";
      entry.__pons_v2 = ponsHost;
      entry.__geniusfun = genius && platformId !== "brew";
      if (entry.platform === "longxyz" && token) {
        longxyzAddrSet.add(token);
        if (longxyzAddrSet.size > 400) longxyzAddrSet.delete(longxyzAddrSet.values().next().value);
      }
      if (entry.__geniusfun) {
        rememberGeniusFunAddr(token);
        if (!entry.platform) entry.platform = "geniusfun";
      }
      if (token) entry.address = token;
      if (isTrustedStockVault(entry)) entry.is_stocks_vault = true;
      if (!entry.dividend_symbol && entry.dividend_token) {
        const fromMem = symbolFromKnownPayoutAddress(entry.dividend_token, entry);
        if (fromMem) entry.dividend_symbol = fromMem;
      }
      rememberPayoutSymbol(entry.dividend_token, entry.dividend_symbol);
      entry.source_host = raw.source === "debot" ? "debot" : "gmgn";
      entry.__paintComplete = raw.__paintComplete === true || hostFeePaintComplete(entry);
      entry.__needsChain = raw.__needsChain === true;
      entry.__fromFiber = raw.__fromFiber === true;
      if (ponsHost || poolHost || entry.__poolOnly === true) entry.__needsChain = false;
      entry.__awaitSecurity = raw.__awaitSecurity === true;
      entry.__basketPendingUntil =
        typeof raw.__basketPendingUntil === "number" ? raw.__basketPendingUntil : 0;
      if (
        entry.__awaitSecurity &&
        entry.__basketPendingUntil > 0 &&
        Date.now() >= entry.__basketPendingUntil
      ) {
        if (
          basketLikelyTruncated(entry.basket_assets, entry) &&
          normalizeBasketAssets(entry.basket_assets).length >= 3
        ) {
          entry.__basketPendingUntil = Date.now() + 12000;
        } else {
          entry.__awaitSecurity = false;
          if (basketSymbolsReady(entry.basket_assets)) entry.__needsChain = false;
        }
      }
      entry.recv_addrs = hostFeeRecvAddrsFromRaw(raw, entry);
      try {
        if (ingestFeeEntryForTaxRecv(token, entry)) hostFeeTaxRecvDirty = true;
      } catch (_recv) {
        // ignore
      }
      // 0.9.10：刷新后本地缓存（chrome.storage）里已有链上结果时，宿主占位不能先占 modeCache，
      // 否则已知的币又画 ⏳、再打一次 /modes（js-mcp：首批 44 枚大多是这种）。Genius 照旧。
      const prev =
        modeCache.get(token) ||
        (!genius && !isGeniusFunToken(token) ? resolveEntry(token) : null);
      rememberThirdPartyTool(token, raw);
      // 0.9.22：宿主和链上缓存明显对不上 → 下一批 /modes 带 refresh 重查一次（闸门见函数内）。
      // 只触发重查，不用宿主数据改链上条目。
      try {
        maybeRefreshOnHostMismatch(token, prev, entry, raw);
      } catch (_rv) {
        // ignore
      }
      if (prev && !hostFeeEntryShouldApply(prev, entry)) {
        if (
          entry.platform === "brew" &&
          entry.__poolOnly === true &&
          prev.platform === "brew" &&
          hostFeeAllocationBps(prev) > 0
        ) {
          let changed = absorbHigherBuySellTax(prev, entry);
          const nextQ = String(entry.quote_symbol || "").trim();
          if (nextQ && !String(prev.quote_symbol || "").trim()) {
            prev.quote_symbol = nextQ;
            if (entry.quote_token) prev.quote_token = entry.quote_token;
            changed = true;
          }
          if (changed) {
            modeCache.set(token, prev);
            confirmed.push([token, prev]);
          }
        } else if (
          prev.mode === "unknown" &&
          !prev.source_host &&
          absorbHigherBuySellTax(prev, entry)
        ) {
          // 空 unknown 不被宿主覆盖，但悬浮窗的买卖税跟宿主合计（只改一次）。
          modeCache.set(token, prev);
          confirmed.push([token, prev]);
          persistChainEntryPatch(token, prev);
        }
        continue;
      }
      const incomingPoolHost = poolHost || entry.__poolOnly === true;
      if (!incomingPoolHost && prev && !prev.source_host && prev.__needsChain !== true) {
        const prevEmpty =
          prev.mode === "unknown" && hostFeeAllocationBps(prev) <= 0;
        const nextHasAlloc = hostFeeAllocationBps(entry) > 0;
        const prevBag = normalizeBasketAssets(prev.basket_assets).length;
        const nextBag = normalizeBasketAssets(entry.basket_assets).length;
        const stocksFill =
          prev.is_vault &&
          prevBag < 2 &&
          (entry.is_stocks_vault === true || nextBag >= 2);
        // 空 unknown 负缓存不能挡住 GMGN host-fee；空篮子金库允许 flap_stocks 补篮子。
        if (!(prevEmpty && nextHasAlloc) && !stocksFill) {
          if (absorbHigherBuySellTax(prev, entry)) {
            modeCache.set(token, prev);
            confirmed.push([token, prev]);
            persistChainEntryPatch(token, prev);
          }
          continue;
        }
      }
      takeStockBasket(prev, entry);
      if (isTrustedStockVault(entry)) entry.is_stocks_vault = true;
      if (prev && Number(prev.fetched_at) > 0) {
        entry.fetched_at = prev.fetched_at;
      }
      if (prev) {
        absorbHigherBuySellTax(entry, prev);
        if (
          incomingPoolHost &&
          !String(entry.quote_symbol || "").trim() &&
          String(prev.quote_symbol || "").trim()
        ) {
          entry.quote_symbol = prev.quote_symbol;
          entry.quote_token = prev.quote_token || entry.quote_token;
        }
        if (
          !quoteSymbolLooksNative(prev.quote_symbol) &&
          quoteSymbolLooksNative(entry.quote_symbol)
        ) {
          entry.quote_symbol = prev.quote_symbol;
          entry.quote_token = prev.quote_token || entry.quote_token;
        }
        if (!dividendPayoutLooksNative(prev) && dividendPayoutLooksNative(entry)) {
          entry.dividend_symbol = prev.dividend_symbol;
          entry.dividend_token = prev.dividend_token || entry.dividend_token;
          entry.top_payout_symbol = prev.top_payout_symbol || entry.top_payout_symbol;
          entry.top_payout_token = prev.top_payout_token || entry.top_payout_token;
        }
      }
      modeCache.set(token, entry);
      // 齐套快画；缺参等 80ms 再 /modes（防同帧补齐抖动）。
      // Genius 宿主齐套也照画，但仍要 /modes 一次拿链上创作者收款人。
      if (!hostFeeCanSkipModes(entry) || geniusHostNeedsRecv(entry)) {
        if (searchOverlayModesTokens.has(token)) {
          queueSearchOverlayModes(token);
        } else {
          scheduleIncompleteModes(token);
        }
      } else {
        releaseQueuedTokenIfHostFeeReady(token);
      }
      confirmed.push([token, entry]);
      ingestFeeAndNotifyListHide(token, entry);
    }
    if (!confirmed.length) {
      if (hostFeeTaxRecvDirty) scheduleTaxRecvHideApply(30);
      return;
    }
    broadcastBasketAddrCache(confirmed.map(([, e]) => e));
    confirmed.forEach(([token, entry]) => {
      let eff = entry;
      const cards = findCardsByCa(token);
      for (let ci = 0; ci < cards.length; ci += 1) {
        const before = eff;
        const enriched = enrichEntrySymbolsFromDom(cards[ci], eff, token);
        if (enriched !== eff) {
          eff = enriched;
          modeCache.set(token, eff);
          maybeRepaintAfterEntryEnrich(token, cards[ci], before, enriched);
        }
      }
      applyModeToKnownCards(token, eff, cards);
    });
    if (isGmgnHost()) {
      scheduleGmgnHostFeeViewportPaint();
    } else if (isDebotHost()) {
      try {
        if (isDebotTokenPage()) kickEmbeddedTrenchBadges("host-fee");
        else paintDebotHostFeeViewport("host-fee");
      } catch (_dp) {
        // ignore
      }
    }
    scheduleTaxRecvHideApply(30);
    queueVisiblePreviewModes("host-fee-preview");
    if (requestQueue.size > 0) {
      maybeFlushRequestQueue("host-fee-upgrade");
    }
  }

  /**
   * host-fee 每批（≤48 条）都会到这里；同一帧内多批只补画一次视口
   * （js-mcp 2026-12-22：逐批同步补画时单条消息最长 19–32ms）。
   */
  let gmgnHostFeeViewportRaf = 0;
  function scheduleGmgnHostFeeViewportPaint() {
    if (gmgnHostFeeViewportRaf) return;
    const run = () => {
      gmgnHostFeeViewportRaf = 0;
      try {
        paintUnpaintedTargetViewportQuick("host-fee", null, true);
        if (!isTokenDetailRoute()) {
          paintGmgnCachedViewportCards("host-fee");
        }
        if (quickHasOpenOverlay()) scheduleGmgnOverlayPaint("host-fee", 0, false);
      } catch (_p) {
        // ignore
      }
    };
    // 后台标签 rAF 不跑：直接同步画（切回来时扫卡会再补）。
    if (!isTabVisible()) {
      run();
      return;
    }
    // rAF 后再 setTimeout：在这一帧画完、layout 干净时补画，不拖这一帧。
    gmgnHostFeeViewportRaf = window.requestAnimationFrame(() => window.setTimeout(run, 0));
  }

  function installHostFeeBridge() {
    window.addEventListener("message", (event) => {
      try {
        if (event.source && event.source !== window) return;
        const data = event.data;
        if (!data || data.source !== "flap-fee-info") return;
        if (data.type === "search-overlay-tokens") {
          prefetchSearchOverlayModes(data.tokens);
          return;
        }
        if (data.type === "host-fee-ranks-done" && data.site === "debot") {
          if (requestQueue.size > 0) maybeFlushRequestQueue("ranks-done");
          return;
        }
        if (data.type === "genius-addr-map") {
          const addrs = Array.isArray(data.addrs) ? data.addrs : [];
          let n = 0;
          for (let i = 0; i < addrs.length; i += 1) {
            const a = String(addrs[i] || "").toLowerCase();
            if (!/^0x[a-f0-9]{40}$/.test(a)) continue;
            rememberGeniusFunAddr(a);
            n += 1;
          }
          if (n > 0 && isGmgnHost()) {
            try {
              paintUnpaintedTargetViewportQuick("genius-index", null, true);
              if (!isTokenDetailRoute()) paintGmgnCachedViewportCards("genius-index");
            } catch (_gp) {
              // ignore
            }
          }
          return;
        }
        if (data.type === "host-fee-quote-patch") {
          applyHostFeeQuotePatches(data.entries);
          return;
        }
        if (data.type === "card-mark-meta") {
          if (mergeCardMarkMetaEntries(data.entries) && anyTrenchMarkOn()) {
            scheduleTrenchMarkRepaint();
          }
          return;
        }
        if (data.type === "pons-skip-map") {
          applyPonsSkipAddrs(data.addrs);
          return;
        }
        if (data.type === "genius-reject-map") {
          applyNotGeniusAddrs(data.addrs);
          return;
        }
        if (data.type === "suffix-reject-map") {
          applySuffixMismatchAddrs(data.addrs);
          return;
        }
        if (data.type !== "host-fee-map") return;
        applyHostFeeEntries(data.entries);
      } catch (_err) {
        // ignore
      }
    });
    const hello = () => {
      try {
        window.postMessage(
          { source: "flap-fee-info", type: "host-fee-hello" },
          "*"
        );
      } catch (_h) {
        // ignore
      }
    };
    hello();
    window.setTimeout(hello, 120);
    window.setTimeout(hello, 400);
  }

  function installTaxRecvHideBridge() {
    window.addEventListener("message", (event) => {
      try {
        // Page main-world postMessage; some embeds use null source — still accept same-window data.
        if (event.source && event.source !== window) return;
        const data = event.data;
        if (!data || data.source !== "flap-fee-info") return;
        if (data.type !== "tax-recv-map") return;
        const changed = mergeTaxRecvEntries(data.entries);
        if (changed || taxRecvHidePrefs.enabled) {
          scheduleTaxRecvHideApply(20);
        }
      } catch (_err) {
        // ignore
      }
    });
  }

  function hydrateBadgeTheme() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get([BADGE_THEME_KEY], (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        badgeTheme = normalizeBadgeTheme(items?.[BADGE_THEME_KEY]);
        rerenderAllBadges();
      });
    } catch {
      // ignore
    }
  }

  function applyBadgeUpper(on) {
    try {
      if (on === true) document.documentElement.setAttribute("data-flap-badge-upper", "1");
      else document.documentElement.removeAttribute("data-flap-badge-upper");
    } catch (_e) {
      // ignore
    }
  }

  function hydrateBadgeUpper() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get([BADGE_UPPER_KEY], (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        applyBadgeUpper(items?.[BADGE_UPPER_KEY] === true);
      });
    } catch {
      // ignore
    }
  }

  function hydrateBadgeSolidDark() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get(
        [BADGE_SOLID_DARK_KEY, BADGE_DARK_TRANSPARENT_KEY_LEGACY],
        (items) => {
          if (!isExtensionContextValid() || chrome.runtime.lastError) return;
          if (Object.prototype.hasOwnProperty.call(items || {}, BADGE_SOLID_DARK_KEY)) {
            badgeSolidDark = items[BADGE_SOLID_DARK_KEY] === true;
          } else if (
            Object.prototype.hasOwnProperty.call(items || {}, BADGE_DARK_TRANSPARENT_KEY_LEGACY)
          ) {
            // Old "背景透明" checked → translucent (solid=false); unchecked → solid.
            badgeSolidDark = items[BADGE_DARK_TRANSPARENT_KEY_LEGACY] !== true;
          } else {
            badgeSolidDark = DEFAULT_BADGE_SOLID_DARK;
          }
          rerenderAllBadges();
        }
      );
    } catch {
      // ignore
    }
  }

  function clampBadgeOffset(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.max(BADGE_OFFSET_MIN, Math.min(BADGE_OFFSET_MAX, Math.round(v)));
  }

  function normalizeBadgeOffsets(raw) {
    const out = {
      gmgn: { ...DEFAULT_BADGE_OFFSETS.gmgn },
      debot: { ...DEFAULT_BADGE_OFFSETS.debot }
    };
    if (!raw || typeof raw !== "object") return out;
    for (const site of ["gmgn", "debot"]) {
      const o = raw[site];
      if (o && typeof o === "object") {
        out[site] = {
          enabled: o.enabled === true,
          x: clampBadgeOffset(o.x ?? DEFAULT_BADGE_OFFSETS[site].x),
          y: clampBadgeOffset(o.y ?? DEFAULT_BADGE_OFFSETS[site].y)
        };
      }
    }
    return out;
  }

  function getSiteOffsetKey() {
    return siteStrategy && siteStrategy.name === "debot" ? "debot" : "gmgn";
  }

  /**
   * Active site placement: default (Tax) or absolute vs card top-left.
   * 0.4.22: list rows on K-line side 战壕 share home coords; header stays Tax-only.
   * @param {HTMLElement|null} card
   */
  function getActiveBadgePosition(card) {
    const key = getSiteOffsetKey();
    const o = badgeOffsets[key] || DEFAULT_BADGE_OFFSETS[key];
    // Belt: Debot K-line top zone never absolute (config may have debot.enabled=true).
    if (card && isDebotTokenPage() && isDebotTokenHeaderZoneCard(card)) {
      return { enabled: false, x: 0, y: 0 };
    }
    if (!canUseTrenchAbsoluteCoords(card || null)) {
      return { enabled: false, x: 0, y: 0 };
    }
    return {
      enabled: o?.enabled === true,
      x: clampBadgeOffset(o?.x ?? 12),
      y: clampBadgeOffset(o?.y ?? 8)
    };
  }

  /**
   * Remove every badge tied to a card (inside + siblings + same-token orphans).
   * Fixes double-badge when default Tax mount left a sibling outside card.
   */
  function removeAllBadgesForCard(card, tokenHint) {
    if (!(card instanceof HTMLElement)) return;
    const token =
      tokenHint ||
      card.dataset[CARD_MARK] ||
      card.getAttribute(CARD_DATA) ||
      "";

    const canRemove = (n) => {
      // 0.5.4: locked K-line header badge is immortal until SPA leave (resetOurDomMarks).
      if (isGmgnLockedHeaderBadge(n)) return false;
      return true;
    };

    card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
      if (!canRemove(n)) return;
      try {
        n.remove();
      } catch (_err) {
        // ignore
      }
    });

    // Immediate siblings (placeBesideTaxChip beforebegin / afterend).
    for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
      if (
        sib instanceof HTMLElement &&
        (sib.dataset?.[ICON_MARK] === "1" || sib.getAttribute?.(ICON_DATA) === "1")
      ) {
        if (!canRemove(sib)) continue;
        try {
          sib.remove();
        } catch (_err) {
          // ignore
        }
      }
    }

    // Parent-level siblings near this card (climbed Tax mounts).
    const parent = card.parentElement;
    if (parent) {
      Array.from(parent.children).forEach((ch) => {
        if (!(ch instanceof HTMLElement)) return;
        if (ch === card) return;
        if (ch.dataset?.[ICON_MARK] !== "1" && ch.getAttribute?.(ICON_DATA) !== "1") return;
        if (!canRemove(ch)) return;
        const feeTok = ch.dataset?.feeToken || "";
        if (token && feeTok && feeTok !== token) return;
        // Only remove if visually adjacent to this card (same row band).
        try {
          const cr = card.getBoundingClientRect();
          const ir = ch.getBoundingClientRect();
          if (Math.abs(ir.top - cr.top) > cr.height + 8) return;
          if (ir.right < cr.left - 8 || ir.left > cr.right + 8) return;
        } catch (_err) {
          // ignore geometry
        }
        try {
          ch.remove();
        } catch (_err2) {
          // ignore
        }
      });
    }

    // Orphans with same token still in document (absolute remount leftovers).
    // 0.4.51: NEVER remove badges owned by another marked card (三栏同 CA 必留).
    // Geometry gate: only wipe orphans visually on THIS card (Tax sibling mounts).
    if (token) {
      const escapedToken = globalThis.CSS?.escape ? CSS.escape(token) : token;
      document
        .querySelectorAll(`[${ICON_DATA}="1"][data-fee-token="${escapedToken}"]`)
        .forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        if (!canRemove(n)) return;
        // Keep if already inside this card (should have been cleared above).
        if (card.contains(n)) {
          try {
            n.remove();
          } catch (_err) {
            // ignore
          }
          return;
        }
        // Belong to a different marked card → keep (multi-column same CA).
        const hostCard = n.closest?.(`[${CARD_DATA}]`);
        if (hostCard && hostCard !== card) return;
        // Sibling/orphan of this card only if geometrically on the same visual row/card.
        try {
          const cr = card.getBoundingClientRect();
          const ir = n.getBoundingClientRect();
          if (ir.width < 2 || ir.height < 2) {
            try {
              n.remove();
            } catch (_err0) {
              // ignore
            }
            return;
          }
          if (Math.abs(ir.top - cr.top) > cr.height + 12) return;
          if (ir.right < cr.left - 12 || ir.left > cr.right + 12) return;
        } catch (_err) {
          // No geometry → do not risk wiping other columns.
          return;
        }
        try {
          n.remove();
        } catch (_err2) {
          // ignore
        }
        });
    }
  }

  function ensureCardPositioning(card) {
    if (!(card instanceof HTMLElement)) return;
    try {
      const st = window.getComputedStyle(card);
      if (st.position === "static") {
        card.style.position = "relative";
        card.dataset.flapPosRel = "1";
      }
    } catch (_err) {
      card.style.position = "relative";
      card.dataset.flapPosRel = "1";
    }
  }

  function clearAbsoluteBadgeStyles(icon) {
    if (!(icon instanceof HTMLElement)) return;
    icon.style.position = "";
    icon.style.left = "";
    icon.style.top = "";
    icon.style.right = "";
    icon.style.bottom = "";
    icon.style.margin = "";
    icon.style.zIndex = "";
    icon.style.cursor = "";
    icon.classList.remove("is-dragging");
    delete icon.dataset.feePosMode;
    delete icon.dataset.feeOx;
    delete icon.dataset.feeOy;
  }

  function applyAbsoluteBadgeStyles(icon, x, y) {
    if (!(icon instanceof HTMLElement)) return;
    const cx = clampBadgeOffset(x);
    const cy = clampBadgeOffset(y);
    icon.style.position = "absolute";
    icon.style.left = `${cx}px`;
    icon.style.top = `${cy}px`;
    icon.style.right = "auto";
    icon.style.bottom = "auto";
    icon.style.margin = "0";
    icon.style.zIndex = "40";
    icon.dataset.feePosMode = "absolute";
    icon.dataset.feeOx = String(cx);
    icon.dataset.feeOy = String(cy);
    if (badgeDragEdit) icon.style.cursor = "grab";
  }

  /**
   * Place badge: default = natural Tax mount; absolute = card top-left (x,y).
   * @returns {boolean}
   */
  function placeBadgeOnCard(card, icon) {
    if (!(card instanceof HTMLElement) || !(icon instanceof HTMLElement)) return false;
    const pos = getActiveBadgePosition(card);
    const token = icon.dataset.feeToken || card.dataset[CARD_MARK] || "";

    // Defense: wipe leftovers on THIS card only (keep `icon` itself).
    // Do NOT remove same-token badges on other column cards (三栏重复 CA).
    card.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
      if (n !== icon) {
        try {
          n.remove();
        } catch (_err) {
          // ignore
        }
      }
    });
    for (const sib of [card.previousElementSibling, card.nextElementSibling]) {
      if (!(sib instanceof HTMLElement) || sib === icon) continue;
      if (sib.dataset?.[ICON_MARK] === "1" || sib.matches?.(`[${ICON_DATA}="1"]`)) {
        try {
          sib.remove();
        } catch (_err) {
          // ignore
        }
      }
    }

    if (pos.enabled) {
      // 0.4.48: wipe nested marks BEFORE append so placeIcon leftovers cannot remain.
      clearNestedFeeMarksUnder(card, token);
      ensureCardPositioning(card);
      if (icon.parentElement !== card) {
        try {
          card.appendChild(icon);
        } catch (_err) {
          return false;
        }
      }
      applyAbsoluteBadgeStyles(icon, pos.x, pos.y);
      purgeAbsoluteDuplicatesOnCard(card, icon, token);
      syncBadgeDragCursor(icon);
      return true;
    }

    // Default: beside Tax / 总税率
    clearAbsoluteBadgeStyles(icon);
    const target = siteStrategy.findIconTarget(card);
    if (!target) return false;
    siteStrategy.placeIcon(target, icon);
    icon.dataset.feePosMode = "default";
    syncBadgeDragCursor(icon);
    return true;
  }

  /** Re-apply placement for an existing icon (scan / storage / drag end). */
  function applyBadgeOffset(icon) {
    if (!(icon instanceof HTMLElement)) return;
    const card = findCardForBadgeIcon(icon);
    if (!card) return;
    const pos = getActiveBadgePosition(card);
    const want = pos.enabled ? "absolute" : "default";
    const have = icon.dataset.feePosMode || "";

    if (want === "absolute") {
      ensureCardPositioning(card);
      if (icon.parentElement !== card) {
        try {
          card.appendChild(icon);
        } catch (_err) {
          return;
        }
      }
      applyAbsoluteBadgeStyles(icon, pos.x, pos.y);
      syncBadgeDragCursor(icon);
      return;
    }

    // default mode: if was absolute, need remount via renderMode (caller forceRemount)
    if (have === "absolute") {
      // leave for remount path — only clear styles if already on tax flow parent
      clearAbsoluteBadgeStyles(icon);
      icon.dataset.feePosMode = "default";
    }
    syncBadgeDragCursor(icon);
  }

  function findCardForBadgeIcon(icon) {
    if (!(icon instanceof HTMLElement)) return null;
    // GMGN: TokenItem href 优先于可能滞后的 data mark（防 7777 徽章挂在 ffff 行上）
    try {
      if (isGmgnHost()) {
        const item = icon.closest?.(
          "[href*='/bsc/token/'][href*='0x'], [href*='/token/'][href*='0x']"
        );
        if (item instanceof HTMLElement) return item;
      }
    } catch (_g) {
      // ignore
    }
    const marked = icon.closest?.(`[${CARD_DATA}]`);
    if (marked instanceof HTMLElement) return marked;
    // Sibling of card (placeBesideTaxChip beforebegin)
    const next = icon.nextElementSibling;
    if (next instanceof HTMLElement && next.dataset?.[CARD_MARK]) return next;
    const prev = icon.previousElementSibling;
    if (prev instanceof HTMLElement && prev.dataset?.[CARD_MARK]) return prev;
    // Parent chain may hold mark
    let p = icon.parentElement;
    for (let i = 0; p && i < 8; i += 1) {
      if (p.dataset?.[CARD_MARK]) return p;
      // GMGN 上爬时遇到 TokenItem 即停
      try {
        const href = p.getAttribute?.("href") || "";
        if (href && href.indexOf("/token/") !== -1 && href.indexOf("0x") !== -1) {
          return p;
        }
      } catch (_h) {
        // ignore
      }
      p = p.parentElement;
    }
    return null;
  }

  function syncBadgeDragCursor(icon) {
    if (!(icon instanceof HTMLElement)) return;
    if (badgeDragEdit) {
      icon.style.cursor = "grab";
      icon.title = (icon.title || "").replace(/\s*\|?\s*拖拽调位置.*/, "") + " | 拖拽调位置";
    } else if (icon.style.cursor === "grab" || icon.style.cursor === "grabbing") {
      icon.style.cursor = "";
    }
  }

  function applyOffsetToAllIcons() {
    // 0.4.15: NEVER CSS-only move for mode switch — always remount once.
    // CSS-only left a Tax-mounted badge + absolute child = double on Debot.
    remountAllBadgesForPosition();
    dedupeBadgesByToken();
  }

  function remountAllBadgesForPosition() {
    invalidateBadgeSignatures();
    document.querySelectorAll(`[${CARD_DATA}]`).forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      const token = card.dataset[CARD_MARK] || card.getAttribute(CARD_DATA) || "";
      if (!token) return;
      // Absolute mode: only outermost marked card paints (Debot nested double-fix).
      const pos = getActiveBadgePosition(card);
      if (pos.enabled && isNestedFeeCard(card)) {
        removeAllBadgesForCard(card, token);
        try {
          delete card.dataset[CARD_MARK];
          card.removeAttribute(CARD_DATA);
        } catch (_err) {
          // ignore
        }
        return;
      }
      const entry =
        modeCache.get(token) ||
        (isPersistentCacheHit(token) ? persistentCache.get(token) : null);
      if (!entry) return;
      renderMode(card, token, entry, { forceRemount: true });
    });
    dedupeBadgesByToken();
  }

  function hydrateBadgeOffsets() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get([BADGE_OFFSET_KEY], (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        badgeOffsets = normalizeBadgeOffsets(items?.[BADGE_OFFSET_KEY]);
        applyOffsetToAllIcons();
      });
    } catch {
      // ignore
    }
  }

  function hydrateBadgeDragEdit() {
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.get([BADGE_DRAG_EDIT_KEY], (items) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        setBadgeDragEdit(items?.[BADGE_DRAG_EDIT_KEY] === true);
      });
    } catch {
      // ignore
    }
  }

  function setBadgeDragEdit(on) {
    badgeDragEdit = on === true;
    if (badgeDragEdit) installBadgeDragHandlers();
    else uninstallBadgeDragHandlers();
    try {
      document.documentElement.classList.toggle("flap-fee-drag-edit", badgeDragEdit);
      document.body?.classList?.toggle("flap-fee-drag-edit", badgeDragEdit);
    } catch (_err) {
      // ignore
    }
    document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => syncBadgeDragCursor(icon));
    // Turning drag on must not leave stacked badges from prior abs experiments.
    dedupeBadgesByToken();
    if (badgeDragEdit && (isTrenchListPage() || isTokenDetailRoute())) {
      scheduleScan(50, { force: true, immediate: true, light: isTokenPageSettledWithBadge() });
    }
  }

  function persistActiveSitePosition(pos) {
    const key = getSiteOffsetKey();
    const next = normalizeBadgeOffsets({
      ...badgeOffsets,
      [key]: {
        enabled: pos.enabled === true,
        x: clampBadgeOffset(pos.x),
        y: clampBadgeOffset(pos.y)
      }
    });
    badgeOffsets = next;
    if (!isExtensionContextValid() || !chrome.storage?.local) return;
    try {
      chrome.storage.local.set({ [BADGE_OFFSET_KEY]: next }, () => {
        void chrome.runtime?.lastError;
      });
    } catch (_err) {
      // ignore
    }
  }

  function installBadgeDragHandlers() {
    if (badgeDragHandlersInstalled) return;
    badgeDragHandlersInstalled = true;
    // Capture so we beat site click handlers on the card.
    document.addEventListener("pointerdown", onBadgePointerDown, true);
    document.addEventListener("pointermove", onBadgePointerMove, true);
    document.addEventListener("pointerup", onBadgePointerUp, true);
    document.addEventListener("pointercancel", onBadgePointerUp, true);
  }

  function uninstallBadgeDragHandlers() {
    if (!badgeDragHandlersInstalled) return;
    badgeDragHandlersInstalled = false;
    document.removeEventListener("pointerdown", onBadgePointerDown, true);
    document.removeEventListener("pointermove", onBadgePointerMove, true);
    document.removeEventListener("pointerup", onBadgePointerUp, true);
    document.removeEventListener("pointercancel", onBadgePointerUp, true);
    if (badgeDragState) {
      try {
        badgeDragState.icon?.classList?.remove("is-dragging");
      } catch (_err) {
        // ignore
      }
      badgeDragState = null;
    }
  }

  function onBadgePointerDown(e) {
    if (!badgeDragEdit || badgeDragState) return;
    if (e.button != null && e.button !== 0) return;
    const icon = e.target instanceof Element ? e.target.closest(`[${ICON_DATA}="1"]`) : null;
    if (!(icon instanceof HTMLElement)) return;
    const card = findCardForBadgeIcon(icon);
    if (!(card instanceof HTMLElement)) return;
    // 0.4.22: home 战壕 + K-line side list rows; never K-line header 总税率.
    if (!canUseTrenchAbsoluteCoords(card)) return;

    e.preventDefault();
    e.stopPropagation();

    // Lift current visual position into card-absolute coords (works from Tax default too).
    ensureCardPositioning(card);
    const cardRect = card.getBoundingClientRect();
    const iconRect = icon.getBoundingClientRect();
    const startX = clampBadgeOffset(iconRect.left - cardRect.left + (card.scrollLeft || 0));
    const startY = clampBadgeOffset(iconRect.top - cardRect.top + (card.scrollTop || 0));

    if (icon.parentElement !== card) {
      try {
        card.appendChild(icon);
      } catch (_err) {
        return;
      }
    }
    applyAbsoluteBadgeStyles(icon, startX, startY);
    icon.classList.add("is-dragging");
    icon.style.cursor = "grabbing";

    badgeDragState = {
      icon,
      card,
      pointerId: e.pointerId,
      grabOffsetX: e.clientX - iconRect.left,
      grabOffsetY: e.clientY - iconRect.top
    };
    try {
      icon.setPointerCapture(e.pointerId);
    } catch (_err) {
      // ignore
    }
  }

  function onBadgePointerMove(e) {
    if (!badgeDragState) return;
    if (e.pointerId !== badgeDragState.pointerId) return;
    const { icon, card, grabOffsetX, grabOffsetY } = badgeDragState;
    if (!icon.isConnected || !card.isConnected) {
      badgeDragState = null;
      return;
    }
    e.preventDefault();
    const cardRect = card.getBoundingClientRect();
    const x = clampBadgeOffset(e.clientX - grabOffsetX - cardRect.left + (card.scrollLeft || 0));
    const y = clampBadgeOffset(e.clientY - grabOffsetY - cardRect.top + (card.scrollTop || 0));
    // Live move ONLY the dragged badge (not all cards).
    icon.style.left = `${x}px`;
    icon.style.top = `${y}px`;
    icon.dataset.feeOx = String(x);
    icon.dataset.feeOy = String(y);
  }

  function onBadgePointerUp(e) {
    if (!badgeDragState) return;
    if (e.pointerId != null && e.pointerId !== badgeDragState.pointerId) return;
    const { icon, card } = badgeDragState;
    const x = clampBadgeOffset(parseInt(icon.style.left, 10) || 0);
    const y = clampBadgeOffset(parseInt(icon.style.top, 10) || 0);
    try {
      icon.releasePointerCapture?.(badgeDragState.pointerId);
    } catch (_err) {
      // ignore
    }
    icon.classList.remove("is-dragging");
    icon.style.cursor = "";
    badgeDragState = null;

    if (!canUseTrenchAbsoluteCoords(card)) {
      // Header / invalid — discard; still turn off drag.
      setBadgeDragEdit(false);
      try {
        if (isExtensionContextValid() && chrome.storage?.local) {
          chrome.storage.local.set({ [BADGE_DRAG_EDIT_KEY]: false }, () => {
            void chrome.runtime?.lastError;
          });
        }
      } catch (_err) {
        // ignore
      }
      return;
    }

    // Persist + enable absolute mode for this site (same gmgn key as home 战壕).
    persistActiveSitePosition({ enabled: true, x, y });
    // Dedup then apply absolute to every trench badge.
    if (card instanceof HTMLElement) {
      const tok = icon.dataset.feeToken || card.dataset[CARD_MARK] || "";
      removeAllBadgesForCard(card, tok);
      // Re-place the dragged visual as the single badge for this card.
      try {
        ensureCardPositioning(card);
        card.appendChild(icon);
        applyAbsoluteBadgeStyles(icon, x, y);
      } catch (_err) {
        // ignore
      }
    }
    document.querySelectorAll(`[${CARD_DATA}]`).forEach((c) => {
      if (!(c instanceof HTMLElement) || c === card) return;
      const token = c.dataset[CARD_MARK] || "";
      if (!token) return;
      const entry =
        modeCache.get(token) ||
        (isPersistentCacheHit(token) ? persistentCache.get(token) : null);
      if (!entry) return;
      renderMode(c, token, entry, { forceRemount: true });
    });
    dedupeBadgesByToken();

    // 0.4.20: auto-disable drag after one placement — re-open in popup to drag again.
    setBadgeDragEdit(false);
    try {
      if (isExtensionContextValid() && chrome.storage?.local) {
        chrome.storage.local.set({ [BADGE_DRAG_EDIT_KEY]: false }, () => {
          void chrome.runtime?.lastError;
        });
      }
    } catch (_err) {
      // ignore
    }
  }

  function watchDisplayPrefs() {
    if (!isExtensionContextValid() || !chrome.storage?.onChanged) return;
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "session") {
          if (changes[SYMBOL_DUP_SEEN_KEY]) {
            applySymbolDupSeenFromStorage(changes[SYMBOL_DUP_SEEN_KEY].newValue);
          }
          return;
        }
        if (area !== "local") return;
        let dirty = false;
        let prefsChainDirty = false;
        if (changes[DISPLAY_PREFS_KEY]) {
          displayPrefs = normalizeDisplayPrefs(changes[DISPLAY_PREFS_KEY].newValue);
          if (!isHoverTipEnabled()) hideFeeTooltip();
          stripDisabledChainBadges();
          dirty = true;
          prefsChainDirty = true;
        }
        if (changes[SYMBOL_STYLE_KEY]) {
          symbolStylePrefs = normalizeSymbolStylePrefs(changes[SYMBOL_STYLE_KEY].newValue);
          dirty = true;
        } else if (
          (changes[POOL_COLOR_KEY] || changes[DIV_COLOR_KEY]) &&
          !(symbolStylePrefs.enabled || (symbolStylePrefs.rules && symbolStylePrefs.rules.length))
        ) {
          try {
            chrome.storage.local.get(
              [SYMBOL_STYLE_KEY, POOL_COLOR_KEY, DIV_COLOR_KEY],
              (items) => {
                if (!isExtensionContextValid() || chrome.runtime.lastError) return;
                if (
                  items &&
                  Object.prototype.hasOwnProperty.call(items, SYMBOL_STYLE_KEY) &&
                  items[SYMBOL_STYLE_KEY] != null
                ) {
                  return;
                }
                symbolStylePrefs = mergeSymbolStyleFromStorage(items);
                rerenderAllBadges();
              }
            );
          } catch (_st) {
            // ignore
          }
        }
        if (changes[UI_LANG_KEY]) {
          uiLang = changes[UI_LANG_KEY].newValue === "en" ? "en" : "zh";
          dirty = true;
        }
        if (changes[BADGE_THEME_KEY]) {
          badgeTheme = normalizeBadgeTheme(changes[BADGE_THEME_KEY].newValue);
          dirty = true;
        }
        if (changes[BADGE_SOLID_DARK_KEY]) {
          badgeSolidDark = changes[BADGE_SOLID_DARK_KEY].newValue === true;
          dirty = true;
        }
        if (changes[BADGE_UPPER_KEY]) {
          applyBadgeUpper(changes[BADGE_UPPER_KEY].newValue === true);
        }
        if (changes[BADGE_OFFSET_KEY]) {
          badgeOffsets = normalizeBadgeOffsets(changes[BADGE_OFFSET_KEY].newValue);
          applyOffsetToAllIcons();
        }
        if (changes[BADGE_DRAG_EDIT_KEY]) {
          setBadgeDragEdit(changes[BADGE_DRAG_EDIT_KEY].newValue === true);
        }
        if (changes[TAX_RECV_HIDE_KEY]) {
          const prevPrefs = taxRecvHidePrefs;
          const nextPrefs = normalizeTaxRecvHidePrefs(changes[TAX_RECV_HIDE_KEY].newValue);
          const enabledNow = nextPrefs.enabled === true;
          const enabledWas = prevPrefs && prevPrefs.enabled === true;
          const thrChanged =
            Number(prevPrefs && prevPrefs.thresholdPct) !== Number(nextPrefs.thresholdPct);
          const geniusChanged =
            (prevPrefs && prevPrefs.hideGenius === true) !== (nextPrefs.hideGenius === true);
          const allowChanged = taxRecvAllowSig(prevPrefs) !== taxRecvAllowSig(nextPrefs);
          taxRecvHidePrefs = nextPrefs;
          // 备注不参与屏蔽。只改备注时不推页面，避免新创建列被重铺。
          if (thrChanged || geniusChanged || allowChanged || enabledNow !== enabledWas) {
            pushTaxRecvPrefsToPage({ refresh: enabledNow });
            if (!enabledNow) {
              // 关闭：清 DOM 标记 + 整页 reload（去掉 JSON 过滤后的残缺列表）
              clearAllTaxRecvDomHide();
              try {
                sessionStorage.removeItem("flapFeeInfo.listFilterRefresh.v1");
              } catch (_ss) {
                // ignore
              }
              if (enabledWas && isTaxRecvListReflowPage()) {
                scheduleTaxRecvListReflow("prefs-off");
                return;
              }
              scheduleTaxRecvHideApply(0);
              return;
            }
            // 开启或改阈值：清标记 + reload，document_start 即带 prefs 过滤首包
            clearAllTaxRecvDomHide();
            if (!enabledWas || thrChanged || allowChanged) {
              try {
                sessionStorage.removeItem("flapFeeInfo.listFilterRefresh.v1");
              } catch (_ss2) {
                // ignore
              }
              scheduleTaxRecvListReflow("prefs-change");
            }
            scheduleTaxRecvHideApply(0);
          }
        }
        if (changes[SUFFIX_HIDE_KEY]) {
          const wasOn = suffixHidePrefs.enabled === true;
          suffixHidePrefs = normalizeSuffixHidePrefs(changes[SUFFIX_HIDE_KEY].newValue);
          pushSuffixHidePrefsToPage();
          const nowOn = suffixHidePrefs.enabled === true;
          // 规则变化：GMGN 需 reload 让 page-hook 用新规则滤首包/WS
          if (wasOn !== nowOn || nowOn) {
            try {
              sessionStorage.removeItem("flapFeeInfo.listFilterRefresh.v1");
            } catch (_ss3) {
              // ignore
            }
            if (isTaxRecvListReflowPage()) {
              scheduleTaxRecvListReflow("suffix-hide-change");
            } else {
              scheduleTaxRecvHideApply(0);
            }
          } else {
            clearAllTaxRecvDomHide();
            scheduleTaxRecvHideApply(0);
          }
        }
        if (changes[VAULT_HIDE_KEY]) {
          const wasOn = vaultHidePrefs.enabled === true;
          vaultHidePrefs = normalizeVaultHidePrefs(changes[VAULT_HIDE_KEY].newValue);
          pushVaultHidePrefsToPage();
          const nowOn = vaultHidePrefs.enabled === true;
          if (wasOn !== nowOn || nowOn) {
            try {
              sessionStorage.removeItem("flapFeeInfo.listFilterRefresh.v1");
            } catch (_ss4) {
              // ignore
            }
            if (isTaxRecvListReflowPage()) {
              scheduleTaxRecvListReflow("vault-hide-change");
            } else {
              scheduleTaxRecvHideApply(0);
            }
          } else {
            clearAllTaxRecvDomHide();
            scheduleTaxRecvHideApply(0);
          }
        }
        if (changes[SEARCH_HIDE_KEY]) {
          searchHidePrefs = normalizeSearchHidePrefs(changes[SEARCH_HIDE_KEY].newValue);
          scheduleSearchOverlayHideApply(0);
        }
        if (changes[SEARCH_BADGE_POS_KEY]) {
          searchBadgePos = normalizeSearchBadgePos(changes[SEARCH_BADGE_POS_KEY].newValue);
          replaceGmgnSearchBadges();
        }
        if (changes[CHART_JUMP_KEY]) {
          chartJumpPrefs = normalizeChartJumpPrefs(changes[CHART_JUMP_KEY].newValue);
          pushChartJumpPrefsToPage();
        }
        if (changes[DEV_COUNT_MARK_KEY]) {
          devCountMarkPrefs = normalizeDevCountMarkPrefs(changes[DEV_COUNT_MARK_KEY].newValue);
          pushDevCountVerifyToPage();
          syncTrenchMarksAfterPrefs();
        }
        if (changes[TW_HANDLE_MARK_KEY]) {
          twHandleMarkPrefs = normalizeTwHandleMarkPrefs(changes[TW_HANDLE_MARK_KEY].newValue);
          syncTrenchMarksAfterPrefs();
        }
        if (changes[SYMBOL_DUP_MARK_KEY]) {
          symbolDupMarkPrefs = normalizeSymbolDupMarkPrefs(changes[SYMBOL_DUP_MARK_KEY].newValue);
          syncTrenchMarksAfterPrefs();
        }
        if (changes[LICENSE_KEY]) {
          licenseAccessKey = String(changes[LICENSE_KEY].newValue?.key || "").trim();
          void refreshLicenseAccessState("storage");
          restartFacWs("license-key");
        }
        if (changes[DEVICE_ID_KEY]) {
          licenseDeviceId = normalizeLicenseDeviceId(changes[DEVICE_ID_KEY].newValue);
          if (licenseAccessKey) void refreshLicenseAccessState("device-id");
          restartFacWs("device-id");
        }
        if (dirty) rerenderAllBadges();
        if (prefsChainDirty) scheduleScan(80, { light: true });
      });
    } catch {
      // ignore
    }
  }

  function stripDisabledChainBadges() {
    document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
      if (!(icon instanceof HTMLElement)) return;
      const tok = String(icon.dataset.feeToken || "").toLowerCase();
      let card = null;
      try {
        const marked = icon.closest?.(`[${CARD_DATA}]`);
        const hrefHost = icon.closest?.('[href*="/token/"]');
        card =
          marked instanceof HTMLElement
            ? marked
            : hrefHost instanceof HTMLElement
              ? hrefHost
              : null;
      } catch (_c) {
        card = null;
      }
      if (tok && isFeeTargetToken(tok, card)) return;
      try {
        icon.remove();
      } catch (_rm) {
        // ignore
      }
      if (card) {
        try {
          delete card.dataset[CARD_MARK];
          card.removeAttribute(CARD_DATA);
        } catch (_clr) {
          // ignore
        }
      }
    });
  }

  /** Re-apply badge text after popup toggles change. */
  function rerenderAllBadges() {
    invalidateBadgeSignatures();
    document.querySelectorAll(`[${CARD_DATA}]`).forEach((card) => {
      const token = card.dataset[CARD_MARK] || card.getAttribute(CARD_DATA) || "";
      if (!token) return;
      const entry =
        modeCache.get(token) ||
        (isPersistentCacheHit(token) ? persistentCache.get(token) : null);
      if (!entry) return;
      // Position mode may need remount (Tax vs absolute).
      renderMode(card, token, entry, {
        forceRemount: getActiveBadgePosition(card).enabled
      });
    });
    scheduleTaxRecvHideApply(40);
  }

  function getBasketAssetsForDisplay(entry) {
    const prefs = displayPrefs || DEFAULT_DISPLAY_PREFS;
    if (prefs.basket === false) return [];
    return normalizeBasketAssets(entry?.basket_assets);
  }

  function basketPairText(assets) {
    const syms = basketDisplaySymbols(assets);
    if (syms.length >= 2) return `${syms[0]}&${syms[1]}`;
    if (syms.length === 1) return syms[0];
    return "";
  }

  /**
   * Compact fee allocation from bps, filtered by displayPrefs.
   * When payoutArrow is on, annotate the single largest *visible* segment with →SYMBOL
   * (never omit when equals pool quote — user wants explicit payout).
   * Index vault gift: 📈 + first two basket symbols (not →IB-xxx).
   */
  function effectiveGeniusGiftBps(entry) {
    const g = Number(entry && entry.gift_bps) || 0;
    if (g > 0) return g;
    if (!entry || !isGeniusFeeEntry(entry)) return 0;
    // GMGN s_tal：金库只给 is_vault + marketing（常见 0.875），没有单独 gift_bps。
    // 旧指纹只认链上 1250/1250/200，host-fee 会把金库画成 👨‍🍳。
    if (entry.is_vault === true) {
      const m = Number(entry.market_bps) || 0;
      if (m > 0) return m;
    }
    if (
      entry.is_vault === true &&
      Number(entry.buy_tax_bps || 0) === 200 &&
      Number(entry.market_bps || 0) === 1250 &&
      Number(entry.deflation_bps || 0) === 1250 &&
      Number(entry.dividend_bps || 0) === 0
    ) {
      return 5000;
    }
    return 0;
  }

  /** Genius v3 创作者税为 0（或已到期）：/modes 回 platform_bps=10000，税只剩平台费。 */
  function geniusPlatformOnly(entry) {
    if (!entry || !isGeniusFeeEntry(entry)) return false;
    if (hostFeeAllocationBps(entry) > 0) return false;
    if ((Number(entry.platform_bps) || 0) < 10000) return false;
    return (Number(entry.buy_tax_bps) || 0) + (Number(entry.sell_tax_bps) || 0) > 0;
  }

  function buildFeeLabel(entry, domQuoteSymbol, token) {
    const prefs = displayPrefs || DEFAULT_DISPLAY_PREFS;
    // Flap CAS20 没有代币税：分配段固定写 CAS20（徽章 🦋BNB | CAS20，DOM 里画成图形标签）。
    if (entry && entry.platform === "flap_cas20" && hostFeeAllocationBps(entry) <= 0) {
      return CAS20_LABEL;
    }
    // Flap Hook 代币没有代币税：分配段写机制（🦋BNB | 🔥LP），参数在悬浮窗。
    if (entry && entry.mode === "hook") {
      return entry.hook ? Core.flapHookLabel(entry.hook) : entry.label || "HOOK";
    }
    if (
      entry &&
      (entry.platform === "four_pool" ||
        (entry.platform === "brew" && hostFeeAllocationBps(entry) <= 0) ||
        (entry.__poolOnly === true && hostFeeAllocationBps(entry) <= 0))
    ) {
      return "";
    }
    const domQuote = compactDisplaySymbol(domQuoteSymbol || "");
    const basketAssets = getBasketAssetsForDisplay(entry);
    const basketPair = basketPairText(basketAssets);
    const useStockGift = Boolean(
      entry.is_vault &&
        basketPair &&
        !basketLooksLikeNativeOnly(basketAssets) &&
        isTrustedStockVault(entry)
    );
    // Genius：主文案只显示占用最高的一段（🎁/👨‍🍳/🔥）+ →底池；比例与其它段只在 tooltip。
    if (isGeniusFeeEntry(entry, token)) {
      const giftBps = effectiveGeniusGiftBps(entry);
      const chefBps = Number(entry.market_bps) || 0;
      const burnBps = Number(entry.deflation_bps) || 0;
      // Genius v3（2026-11 GeniusConfigurableFactory）：创作者可配持有人分红 / 回流 LP。
      const holderBps = Number(entry.dividend_bps) || 0;
      const lpBps = Number(entry.lp_bps) || 0;
      const payout = compactDisplaySymbol(
        geniusDisplayQuote(entry, null, entry.quote_symbol || "", "") ||
          entry.quote_symbol ||
          domQuote ||
          ""
      );
      const parts = [];
      if (holderBps > 0 && prefs.holder !== false) {
        const divSym = compactDisplaySymbol(entry.dividend_symbol || "") || payout;
        parts.push({ kind: "holder", emoji: "💎", bps: holderBps, payout: divSym });
      }
      if (giftBps > 0 && prefs.gift !== false) {
        parts.push({ kind: "gift", emoji: GIFT_EMOJI, bps: giftBps });
      }
      if (chefBps > 0 && prefs.creator !== false) {
        parts.push({ kind: "creator", emoji: "👨‍🍳", bps: chefBps });
      }
      if (burnBps > 0 && prefs.burn !== false) {
        parts.push({ kind: "burn", emoji: "🔥", bps: burnBps });
      }
      if (lpBps > 0 && prefs.lp !== false) {
        parts.push({ kind: "lp", emoji: "💧", bps: lpBps });
      }
      if (!parts.length) {
        // v3 创作者税为 0：只有平台费，链上已定案，只画底池。
        if (geniusPlatformOnly(entry)) return "";
        if (entry.mode === "unknown" && prefs.unknown !== false) {
          return modeMeta.unknown.fallback;
        }
        return "";
      }
      parts.sort((a, b) => b.bps - a.bps);
      const lead = parts[0];
      if (lead.kind === "holder") {
        const arrowSym = lead.payout || payout;
        if (prefs.payoutArrow !== false && arrowSym) return `💎→${arrowSym}`;
        return "💎";
      }
      // 链上确认 Dev 拿创作者份额时在主段后并排 👨‍🍳（无百分比，共用箭头：都付底池币）
      // `🎁👨‍🍳→GENI`；归平台 / 宿主未确认不补。
      const devMark =
        lead.kind !== "creator" && prefs.creator !== false && geniusDevGetsTax(entry)
          ? "👨‍🍳"
          : "";
      if (lead.kind === "burn") return `🔥${devMark}`;
      const head = `${lead.emoji}${devMark}`;
      if (prefs.payoutArrow !== false && payout) return `${head}→${payout}`;
      return payout ? `${head}${payout}` : head;
    }
    const candidates = [];
    if ((entry.dividend_bps || 0) > 0 && prefs.holder !== false) {
      candidates.push({ kind: "holder", emoji: "💎", bps: entry.dividend_bps, pri: 0 });
    }
    const giftBps = effectiveGeniusGiftBps(entry);
    if (giftBps > 0 && prefs.gift !== false) {
      candidates.push({
        kind: "gift",
        emoji: useStockGift ? STOCK_EMOJI : GIFT_EMOJI,
        bps: giftBps,
        pri: 1
      });
      if ((entry.market_bps || 0) > 0 && prefs.creator !== false) {
        candidates.push({ kind: "creator", emoji: "👨‍🍳", bps: entry.market_bps, pri: 4 });
      }
    } else if ((entry.market_bps || 0) > 0) {
      if (entry.is_vault && prefs.gift !== false) {
        candidates.push({
          kind: "gift",
          emoji: useStockGift ? STOCK_EMOJI : GIFT_EMOJI,
          bps: entry.market_bps,
          pri: 1
        });
      } else if (!entry.is_vault && prefs.creator !== false) {
        candidates.push({ kind: "creator", emoji: "👨‍🍳", bps: entry.market_bps, pri: 4 });
      }
    }
    if ((entry.giggle_charity_bps || 0) > 0 && prefs.giggle !== false) {
      candidates.push({ kind: "giggle", emoji: "🎓", bps: entry.giggle_charity_bps, pri: 2 });
    }
    if ((entry.binance_charity_bps || 0) > 0 && prefs.binance !== false) {
      candidates.push({ kind: "binance", emoji: "💛", bps: entry.binance_charity_bps, pri: 3 });
    }
    if ((entry.deflation_bps || 0) > 0 && prefs.burn !== false) {
      candidates.push({ kind: "burn", emoji: "🔥", bps: entry.deflation_bps, pri: 5 });
    }
    if ((entry.lp_bps || 0) > 0 && prefs.lp !== false) {
      candidates.push({ kind: "lp", emoji: "💧", bps: entry.lp_bps, pri: 6 });
    }

    if (!candidates.length) {
      if (entry.mode === "unknown" && prefs.unknown !== false) {
        return modeMeta.unknown.fallback;
      }
      // All segments hidden by prefs — empty fee part.
      return "";
    }

    // Prefer API top_segment if still visible; else re-pick among visible.
    let top =
      entry.top_segment && entry.top_segment !== "unknown" ? entry.top_segment : null;
    if (!top || !candidates.some((c) => c.kind === top)) {
      const sorted = [...candidates].sort((a, b) => b.bps - a.bps || a.pri - b.pri);
      top = sorted[0].kind;
    }

    // Resolve →SYMBOL for the *visible* top only (don't reuse API top symbol on another kind).
    let topSym = "";
    if (prefs.payoutArrow !== false && top) {
      if (top === "gift" && useStockGift) {
        topSym = ""; // basket pair appended without arrow / IB-xxx
      } else if (top === "burn") {
        topSym = burnPayoutSymbol(entry, domQuote);
      } else if (top === "holder") {
        const src = entry.dividend_symbol || entry.top_payout_symbol || "";
        const divTok = String(entry.dividend_token || entry.top_payout_token || "")
          .trim()
          .toLowerCase();
        const selfTok = String(token || entry.address || "")
          .trim()
          .toLowerCase();
        const selfDiv = Boolean(divTok && selfTok && divTok === selfTok);
        const poolSym = compactDisplaySymbol(entry.quote_symbol || domQuote || "");
        const srcCompact = tickerSymbolForArrow(src);
        const srcIsPool = Boolean(srcCompact && poolSym && sameSymbol(srcCompact, poolSym));
        const qTok = String(entry.quote_token || "").toLowerCase();
        const divIsQuote = Boolean(divTok && qTok && divTok === qTok);
        const srcMasquerade = Boolean(srcIsPool && !divIsQuote);
        const srcUse = srcMasquerade ? "" : src;
        const remembered = selfTok && payoutSymbolByAddr.has(selfTok)
          ? payoutSymbolByAddr.get(selfTok)
          : "";
        const selfName = tickerSymbolForArrow(
          entry.tax_symbol || remembered || ""
        );
        const guessedNative =
          entry.source_host &&
          dividendPayoutLooksNative(entry) &&
          !dividendTokenIsConfirmedWbnb(entry);
        // 自分红 / 脏缓存把底池写成 dividend_symbol：禁止 →BNCB。真分红=底池仍 →QQQB。
        if (dividendTokenIsConfirmedWbnb(entry)) {
          topSym = "BNB";
        } else if (selfDiv || (srcMasquerade && selfName)) {
          const named = tickerSymbolForArrow(
            selfName || srcUse || ""
          );
          topSym =
            named && !(poolSym && sameSymbol(named, poolSym) && !divIsQuote) ? named : selfName;
        } else if (srcUse && !guessedNative) {
          topSym = tickerSymbolForArrow(srcUse);
        } else if (
          entry.__pons_v2 === true &&
          (Number(entry.dividend_bps) || 0) > 0
        ) {
          topSym =
            tickerSymbolForArrow(srcUse) ||
            robinhoodQuoteSymbolFromAddr(entry.dividend_token) ||
            (quoteTokenLooksNative(entry.dividend_token) ? "ETH" : "");
        } else if (!entry.source_host) {
          topSym = tickerSymbolForArrow(
            divIsQuote ? srcUse || entry.quote_symbol || domQuote || "" : srcUse
          );
        } else {
          topSym = "";
        }
        // 分红币就是底池币：箭头与底池同一套展示名（与 🦋AMZNB 一致）。
        if (topSym && divIsQuote && !selfDiv) {
          topSym = formatPoolQuoteSymbol(topSym) || topSym;
        }
      } else if (top === "gift") {
        const srcGift =
          entry.dividend_symbol ||
          entry.top_payout_symbol ||
          entry.quote_symbol ||
          domQuote ||
          "";
        const bagSym = basketDisplaySymbols(basketAssets)[0] || "";
        if (looksLikeIbWrapperSymbol(srcGift)) {
          topSym = bagSym ? tickerSymbolForArrow(bagSym) : "";
        } else if (forceVaultNativePoolQuote(entry) && looksLikeStockQuoteChip(srcGift, entry)) {
          topSym = compactDisplaySymbol(vaultDefaultPoolQuote());
        } else {
          topSym = tickerSymbolForArrow(srcGift);
        }
      } else if (
        top === "creator" ||
        top === "lp" ||
        top === "giggle" ||
        top === "binance"
      ) {
        const srcQ = isGeniusFeeEntry(entry, token)
          ? geniusDisplayQuote(entry, null, entry.quote_symbol || "", "") ||
            entry.quote_symbol ||
            domQuote ||
            ""
          : entry.quote_symbol || domQuote || "";
        if (
          forceVaultNativePoolQuote(entry) &&
          (looksLikeStockQuoteChip(srcQ, entry) ||
            looksLikeStockQuoteChip(compactBasketSymbol(srcQ), entry) ||
            looksLikeStockQuoteChip(compactDisplaySymbol(srcQ), entry))
        ) {
          const fallback = domQuote || vaultDefaultPoolQuote();
          topSym = looksLikeStockQuoteChip(fallback, entry)
            ? compactDisplaySymbol(vaultDefaultPoolQuote())
            : compactDisplaySymbol(fallback);
        } else {
          // 厨师/回流/慈善付的就是底池币：与 🦋底池 同一套展示名
          topSym = formatPoolQuoteSymbol(srcQ) || compactDisplaySymbol(srcQ);
        }
      } else if (top === entry.top_segment && top !== "burn") {
        topSym = compactDisplaySymbol(entry.top_payout_symbol || "");
      }
    }

    // 箭头与底池是同一枚时用同一种写法（文件名 stem 只能大写：避免 🦋XAUt0 | 💎→XAUT0）
    if (topSym && domQuoteSymbol && sameSymbol(topSym, domQuoteSymbol)) {
      topSym = preferCasedSymbol(domQuoteSymbol, topSym) || topSym;
    }
    const divStyle = findDivStyle(
      collectDivStyleSymbols(entry, [topSym]),
      domQuoteSymbol
    );
    if (divStyle && divStyle.label && topSym) topSym = divStyle.label;

    // Highest share first (leftmost); tie-break matches server SEGMENT_PRIORITY.
    candidates.sort((a, b) => b.bps - a.bps || a.pri - b.pri);

    const parts = candidates.map((c) => {
      // 0.4.48: 100% → icon only (💎 not 💎100%); partial still shows percent.
      const base = formatSegmentBase(c.emoji, c.bps);
      if (c.kind === "gift" && useStockGift) {
        return `${base}${basketPair}`;
      }
      if (c.kind === top && topSym) return `${base}→${topSym}`;
      return base;
    });
    return parts.join("");
  }

  /**
   * Badge text: {🦋|🖐️|🪙}QUOTE | fee (spaces around |), honor displayPrefs.
   * Returns empty string when everything is toggled off.
   */
  function buildDisplayLabel(entry, quoteSymbol, token) {
    return buildDisplayParts(entry, quoteSymbol, token).label;
  }

  function buildDisplayParts(entry, quoteSymbolIn, token) {
    const prefs = displayPrefs || DEFAULT_DISPLAY_PREFS;
    let quoteSymbol = quoteSymbolIn;
    // 底池 = 分红币时两处写法统一，优先带真实大小写的那个（XAUt0 而不是文件名的 XAUT0）
    const divShown = entry && (entry.dividend_symbol || entry.top_payout_symbol);
    if (quoteSymbol && divShown && sameSymbol(quoteSymbol, divShown)) {
      quoteSymbol = preferCasedSymbol(quoteSymbol, divShown) || quoteSymbol;
    }
    const fee = buildFeeLabel(entry, quoteSymbol, token);
    const showPool = prefs.pool !== false && Boolean(quoteSymbol);
    const prefix = poolPrefixForToken(token || "");
    const poolStyle = showPool ? findPoolStyle(quoteSymbol) : null;
    const poolShown = (poolStyle && poolStyle.label) || quoteSymbol || "";
    const poolPart = showPool && poolShown ? `${prefix}${poolShown}` : "";
    const feePart = fee || "";
    let label = "";
    if (poolPart && feePart) label = `${poolPart} | ${feePart}`;
    else label = poolPart || feePart;
    // 0.9.27：通过 Flap 安心认证的金库币，徽章尾部加 🛡️FAC（放不下时 🛡️）。
    const facPart = label && facPassFor(token, entry) ? facLabelFor(token) : "";
    if (facPart) label = `${label} ${facPart}`;
    const divSymbols = collectDivStyleSymbols(entry);
    const divStyle = findDivStyle(divSymbols, quoteSymbol);
    const tint = resolveBadgeTint(quoteSymbol, poolStyle, divStyle, divSymbols);
    return {
      label,
      poolPart,
      feePart,
      facPart,
      poolColor: tint.poolColor,
      divColor: tint.divColor,
      borderColor: tint.borderColor
    };
  }

  function tipT(key) {
    const pack = TIP_I18N[uiLang] || TIP_I18N.zh;
    return pack[key] != null ? pack[key] : TIP_I18N.zh[key] || key;
  }

  function bpsToPercentLabel(bps) {
    const n = Number(bps) || 0;
    if (n % 100 === 0) return `${n / 100}%`;
    const v = n / 100;
    const decimals = n % 10 === 0 ? 1 : 2;
    return `${String(v.toFixed(decimals)).replace(/0+$/, "").replace(/\.$/, "")}%`;
  }

  function geniusShareToTokenBps(shareBps, entry) {
    // 后端份额分母是「平台 + max(买, 卖)」（v3 买卖税可不同；v1/v2 两边相等）。
    const tax = Math.max(Number(entry && entry.buy_tax_bps) || 0, Number(entry && entry.sell_tax_bps) || 0);
    const share = Number(shareBps) || 0;
    if (share <= 0) return 0;
    if (tax <= 0) return share;
    return Math.round((tax * share) / 10000);
  }

  function collectTipSegments(entry, token) {
    if (!entry) return [];
    const rows = [];
    const genius = isGeniusFeeEntry(entry, token);
    const push = (emoji, key, bps) => {
      const n = Number(bps) || 0;
      if (n <= 0) return;
      const shown = genius ? geniusShareToTokenBps(n, entry) : n;
      if (shown <= 0) return;
      rows.push({
        emoji,
        key,
        text: `${emoji} ${tipT(key)}`,
        pct: bpsToPercentLabel(shown)
      });
    };
    if (genius) {
      const recvKind = geniusCreatorRecvKind(entry);
      push("💎", "holder", entry.dividend_bps);
      const giftShare = effectiveGeniusGiftBps(entry);
      push(GIFT_EMOJI, "gift", giftShare);
      push(
        "👨‍🍳",
        recvKind === "launcher" ? "creatorDev" : recvKind === "other" ? "creatorOther" : "creator",
        entry.market_bps
      );
      push("🔥", "burn", entry.deflation_bps);
      push("💧", "lp", entry.lp_bps);
      // 份额都是占总税的 bps：宿主数据没有 platform_bps 时，平台 = 其余部分
      // （v1/v2 固定 2500；v3 平台 0.5% 占比随创作者税变）。
      const plat = Number(entry.platform_bps);
      // 金库没有 gift_bps 时 giftShare 就是 market_bps，已含在 hostFeeAllocationBps 里，不能再扣。
      const rest = 10000 - hostFeeAllocationBps(entry);
      push(
        "🪙",
        recvKind === "platform" ? "platformInclCreator" : "platform",
        plat > 0 ? plat : rest > 0 && rest < 10000 ? rest : 2500
      );
      return rows;
    }
    // Flap 平台抽成：徽章按链上口径（不含平台），悬浮窗按总税还原并单列平台。
    const flapCut = token ? flapPlatformCutByToken.get(String(token).toLowerCase()) || 0 : 0;
    if (flapCut > 0 && flapCut < 10000) {
      const keep = 10000 - flapCut;
      const pushNative = push;
      const scaled = (emoji, key, bps) =>
        pushNative(emoji, key, Math.round(((Number(bps) || 0) * keep) / 10000));
      pushFlapTipRows(entry, scaled);
      // 顺序对齐 GMGN 页面：分红 → 第三方工具 → Flap 协议
      pushThirdPartyToolRows(rows, token);
      pushNative("🦋", "flapPlatform", flapCut);
      return rows;
    }
    pushFlapTipRows(entry, push);
    pushThirdPartyToolRows(rows, token);
    return rows;
  }

  /** GMGN 列出的「第三方工具」收款方：链上不认、份额为 0（GMGN 页面也写 0%），只做提示。 */
  function pushThirdPartyToolRows(rows, token) {
    const addrs = token ? thirdPartyToolByToken.get(String(token).toLowerCase()) : null;
    if (!addrs || !addrs.length) return;
    for (let i = 0; i < addrs.length; i += 1) {
      const a = addrs[i];
      rows.push({
        emoji: "🧰",
        key: "thirdPartyTool",
        text: `🧰 ${tipT("thirdPartyTool")} ${a.slice(0, 4)}…${a.slice(-4)}`,
        pct: "0%"
      });
    }
  }

  function pushFlapTipRows(entry, push) {
    push("💎", "holder", entry.dividend_bps);
    const gift = Number(entry.gift_bps) || 0;
    if (gift > 0) {
      push(GIFT_EMOJI, "gift", gift);
      push("👨‍🍳", "creator", entry.market_bps);
    } else if (entry.is_vault) {
      push(GIFT_EMOJI, "gift", entry.market_bps);
    } else {
      push("👨‍🍳", "creator", entry.market_bps);
    }
    push("🎓", "giggle", entry.giggle_charity_bps);
    push("💛", "binance", entry.binance_charity_bps);
    push("🔥", "burn", entry.deflation_bps);
    push("💧", "lp", entry.lp_bps);
  }

  function buildTipModel(entry, quoteSymbol, label, token) {
    const basket = getBasketAssetsForDisplay(entry);
    return {
      label: label || "",
      quoteSymbol: quoteSymbol || "",
      poolPrefix: poolPrefixForToken(token || ""),
      buyTax: bpsToPercentLabel(entry.buy_tax_bps),
      sellTax: bpsToPercentLabel(entry.sell_tax_bps),
      // 缺机制参数时（旧缓存）只显示 Hook 买卖手续费，不编参数。
      hook: entry.mode === "hook" ? entry.hook || null : null,
      // 宿主条目的买卖税是 GMGN 卡片合计（内盘是曲线手续费），只有链上参数才写成 Hook 手续费。
      hookMode: entry.mode === "hook" && Boolean(entry.hook && entry.hook.live === true),
      segments: collectTipSegments(entry, token),
      // 悬浮时按最新的 Flap 平台份额重算分配行（徽章文案不变就不会重画）。
      entry,
      token: String(token || "").toLowerCase(),
      titleLines: String(entry.title || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 6),
      basket
    };
  }

  /**
   * 0.9.10：宿主条目有分配、但底池名还没有、且还要等 /modes（Four RYDE 池、WTTWOX 池这类）：
   * 以前画成光秃秃的「💎」，看着像出错，等 /modes 回来才变成「🖐️RYDE | 💎→RYDE」。
   * 改画 ⏳待加载。/modes 退避 / 冷却中（不会马上有结果）时仍画宿主的半截徽章。
   */
  function hostPartialAwaitingModes(entry, quoteSymbol, tok) {
    if (!entry || !entry.source_host) return false;
    // 0.9.33：金库 / 营销宿主条目底池名齐了就直接画（0.9.31 曾强制等链上），≥ $8k 后台核对。
    if (quoteSymbol) return false;
    if (entry.__pons_v2 === true || entry.__poolOnly === true) return false;
    if (isGeniusFeeEntry(entry, tok)) return false;
    if (hostFeeAllocationBps(entry) <= 0) return false;
    if (!hostFeeStillNeedsModes(entry)) return false;
    const t = String(tok || entry.address || "").toLowerCase();
    if (!t || hostPartialAnswered.has(t)) return false;
    // 急停 / 限流 / 授权被拒：短时间内不会有结果，直接画宿主徽章。
    if (!isBadgeAccessAllowed() || serverThrottleWaitMs() > 0) return false;
    if (!tokenNeedsModesFetch(t)) return false;
    // 已有条目的币不记 missingRetryState（deferTokenRetry），所以按时间封顶：
    // 首次判定起 HOST_PARTIAL_LOADING_MAX_MS 内画 ⏳，之后退回宿主徽章，不会一直 ⏳。
    const now = Date.now();
    let since = hostPartialSince.get(t);
    if (!since) {
      since = now;
      hostPartialSince.set(t, since);
      if (hostPartialSince.size > 600) {
        hostPartialSince.delete(hostPartialSince.keys().next().value);
      }
    }
    return now - since < HOST_PARTIAL_LOADING_MAX_MS;
  }

  /** /modes 已明确回过（例如链上空 unknown 被宿主分配挡住）：不再为宿主半截徽章画 ⏳。 */
  function noteHostPartialAnswered(token) {
    const t = String(token || "").toLowerCase();
    if (!t) return;
    hostPartialAnswered.add(t);
    if (hostPartialAnswered.size > 600) {
      hostPartialAnswered.delete(hostPartialAnswered.values().next().value);
    }
  }

  function computeBadgePresentation(entry, quoteSymbol, token) {
    const theme = badgeTheme === "light" ? "light" : "dark";
    const solidDarkClass =
      theme === "dark" && badgeSolidDark ? "gmgn-fee-mode-icon--solid-dark" : "";
    const tok = String(token || "").toLowerCase();
    // 未就绪：固定 emoji + 待加载（不拼半截 fee / 错篮子，避免突变）
    if (
      isFeeLoadingEntry(entry) ||
      isHostFeeEntryPending(entry) ||
      hostPartialAwaitingModes(entry, quoteSymbol, tok)
    ) {
      const label = loadingBadgeLabel();
      const title = loadingBadgeTitle();
      const className = [
        "gmgn-fee-mode-icon",
        `gmgn-fee-mode-icon--theme-${theme}`,
        solidDarkClass,
        "gmgn-fee-mode-icon--loading",
        `gmgn-fee-mode-icon--${siteStrategy.name}`
      ]
        .filter(Boolean)
        .join(" ");
      return {
        label,
        title,
        className,
        meta: { className: "loading", fallback: label, title },
        basketCount: 0,
        tipModel: {
          label,
          quoteSymbol: "",
          poolPrefix: poolPrefixForToken(tok),
          buyTax: "",
          sellTax: "",
          titleLines: [title],
          basket: []
        },
        basketPair: null,
        isLoading: true
      };
    }
    const meta = modeMeta[entry.mode] || modeMeta.unknown;
    let colorClass = meta.className;
    if (isGeniusFeeEntry(entry, tok)) {
      const giftBps = effectiveGeniusGiftBps(entry);
      const chefBps = Number(entry.market_bps) || 0;
      const burnBps = Number(entry.deflation_bps) || 0;
      const holderBps = Number(entry.dividend_bps) || 0;
      if (holderBps > 0 && holderBps >= giftBps && holderBps >= chefBps && holderBps >= burnBps) {
        colorClass = "holder";
      } else if (giftBps > 0 && giftBps >= chefBps && giftBps >= burnBps) {
        colorClass = "gift";
      } else if (chefBps > 0 && chefBps >= burnBps) {
        colorClass = "creator";
      } else if (burnBps > 0) {
        colorClass = "burn";
      } else {
        const top = String(entry.top_segment || "");
        if (top && modeMeta[top] && top !== "hybrid" && top !== "unknown") {
          colorClass = modeMeta[top].className;
        }
      }
    }
    if (
      entry.__poolOnly === true ||
      entry.platform === "four_pool" ||
      (entry.platform === "brew" && hostFeeAllocationBps(entry) <= 0) ||
      geniusPlatformOnly(entry)
    ) {
      colorClass = "hybrid";
    }
    // K 线顶栏 / 弹层不一定走 renderMode：当前页就是这枚币时不看市值，也登记补问。
    noteFacCandidate(null, tok, entry);
    noteHostVerifyCandidate(null, tok, entry);
    const parts = buildDisplayParts(entry, quoteSymbol, tok);
    const label = parts.label;
    const basketAssets = getBasketAssetsForDisplay(entry);
    const basketCount = basketAssets.length;
    // 0.9.17：青色篮子样式只给真正的币股金库（📈）。直接分红币（💎→FXION）的 dividend_tokens
    // 也会填进 basket_assets（插件认得 FXION 地址），以前因此被染成青色，和 💎→XAUT 的绿色不一致。
    const stockBadge =
      basketCount > 0 &&
      entry.is_vault === true &&
      (entry.is_stocks_vault === true || isTrustedStockVault(entry));
    // For muted "&" between first two symbols (e.g. SPCX&TSLA).
    const pairSyms = basketDisplaySymbols(basketAssets);
    const basketPair =
      pairSyms.length >= 2 && (parts.feePart || label).includes(`${pairSyms[0]}&${pairSyms[1]}`)
        ? { left: pairSyms[0], right: pairSyms[1] }
        : null;
    const segmentCount = isGeniusFeeEntry(entry, tok)
      ? 1
      : Number((entry.dividend_bps || 0) > 0) +
        Number((entry.market_bps || 0) > 0) +
        Number((entry.giggle_charity_bps || 0) > 0) +
        Number((entry.binance_charity_bps || 0) > 0) +
        Number((entry.deflation_bps || 0) > 0) +
        Number((entry.lp_bps || 0) > 0);
    const poolColor = parts.poolColor || "";
    const divColor = parts.divColor || "";
    const borderColor = parts.borderColor || poolColor || divColor;
    const className = [
      "gmgn-fee-mode-icon",
      `gmgn-fee-mode-icon--theme-${theme}`,
      solidDarkClass,
      `gmgn-fee-mode-icon--${colorClass}`,
      `gmgn-fee-mode-icon--${siteStrategy.name}`,
      segmentCount >= 3 ? "gmgn-fee-mode-icon--wide" : "",
      segmentCount >= 2 ? "gmgn-fee-mode-icon--multi" : "",
      quoteSymbol && displayPrefs.pool !== false ? "gmgn-fee-mode-icon--with-pool" : "",
      stockBadge && basketCount >= 3 ? "gmgn-fee-mode-icon--has-count" : "",
      stockBadge ? "gmgn-fee-mode-icon--basket" : "",
      poolColor ? "gmgn-fee-mode-icon--pool-tint" : "",
      divColor ? "gmgn-fee-mode-icon--div-tint" : "",
      symbolStylePrefs.syncBorder && borderColor
        ? "gmgn-fee-mode-icon--border-tint"
        : ""
    ]
      .filter(Boolean)
      .join(" ");
    const tipModel = buildTipModel(entry, quoteSymbol, label, tok);
    tipModel.fac = Boolean(parts.facPart);
    // CAS20 分配段画成图形标签（applyBadgeUi），文字仍是 CAS20，label / feeSig 比较不受影响。
    const cas20 = entry.platform === "flap_cas20" && parts.feePart === CAS20_LABEL;
    tipModel.cas20 = cas20;
    // Legacy plain title kept for rare code paths; UI uses custom tooltip.
    const title = tipModel.titleLines.join("\n");
    const awaitChain =
      entry.__pons_v2 !== true &&
      !hostFeeCanSkipModes(entry) &&
      hostFeeAllocationBps(entry) <= 0 &&
      (Boolean(entry.source_host) || entry.__needsChain === true);
    return {
      label,
      title,
      className,
      meta,
      basketCount,
      tipModel,
      basketPair,
      poolPart: parts.poolPart,
      feePart: parts.feePart,
      facPart: parts.facPart,
      cas20,
      poolColor,
      divColor,
      borderColor,
      isLoading: awaitChain
    };
  }

  const SVG_NS = "http://www.w3.org/2000/svg";

  /** RWA（真实世界资产）主题图标：柱式建筑（屋顶 + 三根柱 + 台基），12×12 网格。 */
  const CAS20_ICON_SHAPES = [
    ["path", { d: "M6 0.8 L11.2 3.7 H0.8 Z" }],
    ["rect", { x: "1.9", y: "4.6", width: "1.6", height: "4.8" }],
    ["rect", { x: "5.2", y: "4.6", width: "1.6", height: "4.8" }],
    ["rect", { x: "8.5", y: "4.6", width: "1.6", height: "4.8" }],
    ["rect", { x: "0.8", y: "10", width: "10.4", height: "1.4", rx: "0.3" }]
  ];

  /**
   * CAS20 图形标签：RWA 柱式建筑图标 + 小号「CAS20」（BNB 黄底纹，与徽章文字同高）。
   * SVG 里不放 <title>：textContent 必须仍等于 label（稳定判断比的是文字）。
   */
  function buildCas20Chip() {
    const chip = document.createElement("span");
    chip.className = "gmgn-fee-mode-icon__cas20";
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 12 12");
    svg.setAttribute("width", "9");
    svg.setAttribute("height", "9");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    for (const [tag, attrs] of CAS20_ICON_SHAPES) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.setAttribute("fill", "currentColor");
      svg.appendChild(el);
    }
    const txt = document.createElement("span");
    txt.className = "gmgn-fee-mode-icon__cas20-text";
    txt.textContent = CAS20_LABEL;
    chip.append(svg, txt);
    return chip;
  }

  function fillFeePart(feeEl, text, presentation) {
    if (presentation && presentation.cas20 && text === CAS20_LABEL) {
      feeEl.textContent = "";
      feeEl.appendChild(buildCas20Chip());
      return;
    }
    fillBadgeLabelText(feeEl, text, (presentation && presentation.basketPair) || null);
  }

  /** Fill label node; mute "&" between basket tickers so SPCX / TSLA stand out. */
  function fillBadgeLabelText(textEl, label, basketPair) {
    textEl.textContent = "";
    const text = String(label || "");
    if (!basketPair?.left || !basketPair?.right) {
      textEl.textContent = text;
      return;
    }
    const pair = `${basketPair.left}&${basketPair.right}`;
    const idx = text.indexOf(pair);
    if (idx < 0) {
      textEl.textContent = text;
      return;
    }
    if (idx > 0) {
      textEl.appendChild(document.createTextNode(text.slice(0, idx)));
    }
    const leftEl = document.createElement("span");
    leftEl.className = "gmgn-fee-mode-icon__sym";
    leftEl.textContent = basketPair.left;
    textEl.appendChild(leftEl);
    const ampEl = document.createElement("span");
    ampEl.className = "gmgn-fee-mode-icon__amp";
    ampEl.textContent = "&";
    ampEl.setAttribute("aria-hidden", "true");
    textEl.appendChild(ampEl);
    const rightEl = document.createElement("span");
    rightEl.className = "gmgn-fee-mode-icon__sym";
    rightEl.textContent = basketPair.right;
    textEl.appendChild(rightEl);
    if (idx + pair.length < text.length) {
      textEl.appendChild(document.createTextNode(text.slice(idx + pair.length)));
    }
  }

  function isHoverTipEnabled() {
    return Boolean(displayPrefs && displayPrefs.hoverTip === true);
  }

  function ensureFeeTooltip() {
    if (feeTooltipEl && document.contains(feeTooltipEl)) return feeTooltipEl;
    const el = document.createElement("div");
    el.className = "gmgn-fee-mode-tooltip";
    el.setAttribute("role", "tooltip");
    el.hidden = true;
    (document.documentElement || document.body).appendChild(el);
    feeTooltipEl = el;
    installFeeTooltipGuards();
    return el;
  }

  function installFeeTooltipGuards() {
    if (window.__flapFeeTipGuards === 1) return;
    window.__flapFeeTipGuards = 1;
    const hideNow = () => hideFeeTooltip();
    try {
      window.addEventListener("scroll", hideNow, true);
      window.addEventListener("wheel", hideNow, { capture: true, passive: true });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) hideNow();
      });
      window.addEventListener("blur", hideNow);
    } catch (_err) {
      // ignore
    }
  }

  function scheduleHideFeeTooltip(ms) {
    if (feeTooltipHideTimer) window.clearTimeout(feeTooltipHideTimer);
    feeTooltipHideTimer = window.setTimeout(() => {
      feeTooltipHideTimer = 0;
      hideFeeTooltip();
    }, ms);
  }

  function hideFeeTooltip() {
    if (feeTooltipHideTimer) {
      window.clearTimeout(feeTooltipHideTimer);
      feeTooltipHideTimer = 0;
    }
    feeTooltipAnchor = null;
    if (!feeTooltipEl) return;
    feeTooltipEl.hidden = true;
    feeTooltipEl.innerHTML = "";
    feeTooltipEl.style.left = "-9999px";
    feeTooltipEl.style.top = "0px";
  }

  function hookIntervalLabel(seconds) {
    const s = Number(seconds) || 0;
    if (s > 0 && s % 3600 === 0) return `${s / 3600}${tipT("hourUnit")}`;
    if (s > 0 && s % 60 === 0) return `${s / 60}${tipT("minuteUnit")}`;
    return `${s}${tipT("secondUnit")}`;
  }

  /** Flap Hook 代币悬浮窗：机制 + 协议分成 + LP-BURN 节奏（实时轮次 / 销毁量在 flap.sh hookinfo 页）。 */
  function appendHookTipRows(root, hook) {
    const lpBurn = hook.kind === "lp_burn";
    appendTipKv(root, tipT("hookMech"), tipT(lpBurn ? "hookLpBurn" : "hookUnknown"));
    // 只有 GMGN 宿主标记、还没问过链上：不编参数（悬浮时已按需补问一次）。
    if (hook.params === false) return;
    if (hook.live === false) appendTipKv(root, tipT("hookFee"), tipT("hookAfterGrad"));
    else appendTipKv(root, tipT("hookProtocol"), bpsToPercentLabel(hook.protocol_share_bps));
    if (!lpBurn) return;
    appendTipKv(
      root,
      tipT("hookBurn"),
      `${tipT("every")} ${hookIntervalLabel(hook.burn_interval)} ${bpsToPercentLabel(hook.burn_bps)}`
    );
    appendTipKv(
      root,
      tipT("hookCompound"),
      `${tipT("every")} ${hookIntervalLabel(hook.compound_interval)}`
    );
  }

  function appendTipKv(parent, keyText, valueText) {
    const row = document.createElement("div");
    row.className = "gmgn-fee-mode-tooltip__row";
    const k = document.createElement("span");
    k.className = "gmgn-fee-mode-tooltip__k";
    k.textContent = keyText;
    const v = document.createElement("span");
    v.className = "gmgn-fee-mode-tooltip__v";
    v.textContent = valueText;
    row.append(k, v);
    parent.appendChild(row);
  }

  function renderFeeTooltipContent(model) {
    const theme = badgeTheme === "light" ? "light" : "dark";
    const root = ensureFeeTooltip();
    root.className = `gmgn-fee-mode-tooltip gmgn-fee-mode-tooltip--theme-${theme}`;
    root.innerHTML = "";

    const head = document.createElement("div");
    head.className = "gmgn-fee-mode-tooltip__head";
    head.textContent = model.label || tipT("taxAlloc");
    root.appendChild(head);

    if (model.quoteSymbol) {
      appendTipKv(
        root,
        tipT("pool"),
        `${model.poolPrefix || POOL_PREFIX_DEFAULT}${model.quoteSymbol}`
      );
    }
    if (model.cas20) appendTipKv(root, tipT("standard"), tipT("cas20Desc"));
    if (model.hook) appendHookTipRows(root, model.hook);

    const segs = Array.isArray(model.segments) ? model.segments : [];
    if (segs.length) {
      const sec = document.createElement("div");
      sec.className = "gmgn-fee-mode-tooltip__sec";
      const secTitle = document.createElement("div");
      secTitle.className = "gmgn-fee-mode-tooltip__sec-title";
      secTitle.textContent = tipT("taxAlloc");
      sec.appendChild(secTitle);
      for (const row of segs) {
        appendTipKv(sec, row.text, row.pct);
      }
      root.appendChild(sec);
    }

    // Hook 代币没有代币税：这一行是 Hook 买卖手续费（buy/sell_tax_bps 存的就是它）。
    appendTipKv(
      root,
      tipT(model.hookMode ? "hookFee" : "buySell"),
      `${model.buyTax} / ${model.sellTax}`
    );
    if (model.fac) appendTipKv(root, "🛡️ FAC", tipT("facPass"));

    if (model.basket && model.basket.length) {
      const sec = document.createElement("div");
      sec.className = "gmgn-fee-mode-tooltip__sec";
      const secTitle = document.createElement("div");
      secTitle.className = "gmgn-fee-mode-tooltip__sec-title";
      secTitle.textContent = `${tipT("basket")} · ${model.basket.length}`;
      sec.appendChild(secTitle);
      const list = document.createElement("ul");
      list.className = "gmgn-fee-mode-tooltip__list";
      for (const asset of model.basket) {
        const li = document.createElement("li");
        const nameEl = document.createElement("span");
        nameEl.className = "gmgn-fee-mode-tooltip__name";
        nameEl.textContent = asset.name || asset.symbol || "—";
        const symEl = document.createElement("span");
        symEl.className = "gmgn-fee-mode-tooltip__sym";
        symEl.textContent = asset.symbol || "";
        li.append(nameEl, symEl);
        list.appendChild(li);
      }
      sec.appendChild(list);
      root.appendChild(sec);
    }

    return root;
  }

  function positionFeeTooltip(anchor) {
    const tip = ensureFeeTooltip();
    if (!anchor || !document.contains(anchor)) return;
    const ar = anchor.getBoundingClientRect();
    const pad = 8;
    tip.hidden = false;
    // Measure after unhide
    const tr = tip.getBoundingClientRect();
    let left = ar.left + ar.width / 2 - tr.width / 2;
    let top = ar.bottom + 6;
    if (top + tr.height > window.innerHeight - pad) {
      top = ar.top - tr.height - 6;
    }
    left = Math.max(pad, Math.min(left, window.innerWidth - tr.width - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - tr.height - pad));
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  function showFeeTooltip(anchor) {
    if (!isHoverTipEnabled()) {
      hideFeeTooltip();
      return;
    }
    if (!(anchor instanceof HTMLElement) || !document.contains(anchor)) return;
    const data = badgeTipData.get(anchor);
    if (!data?.tipModel) return;
    if (feeTooltipHideTimer) {
      window.clearTimeout(feeTooltipHideTimer);
      feeTooltipHideTimer = 0;
    }
    feeTooltipAnchor = anchor;
    const model = data.tipModel;
    // GMGN 标的 Hook 币没有机制参数：用户悬浮看详情时才问一次链上（每币每标签页一次）。
    if (model.entry && model.token && model.entry.mode === "hook" && model.entry.source_host) {
      if (!hookParamsAsked.has(model.token)) {
        hookParamsAsked.add(model.token);
        if (hookParamsAsked.size > 2000) hookParamsAsked.delete(hookParamsAsked.values().next().value);
        wantRevalidate(model.token, false);
      }
    }
    if (model.entry && model.token) {
      model.segments = collectTipSegments(model.entry, model.token);
      if (!flapPlatformCutByToken.has(model.token)) probeFlapPlatformCut(model.token, anchor);
    }
    renderFeeTooltipContent(model);
    positionFeeTooltip(anchor);
  }

  function bindBadgeTooltip(icon) {
    if (!(icon instanceof HTMLElement) || icon.dataset.feeTipBound === "1") return;
    icon.dataset.feeTipBound = "1";
    icon.addEventListener("mouseenter", () => {
      if (!isHoverTipEnabled()) return;
      showFeeTooltip(icon);
    });
    icon.addEventListener("mouseleave", () => scheduleHideFeeTooltip(50));
  }

  function isFourTaxToken(token) {
    const ca = String(token || "").toLowerCase();
    return /^0x[a-f0-9]{36}ffff$/.test(ca);
  }

  function isFlapTaxToken(token) {
    const ca = String(token || "").toLowerCase();
    return /^0x[a-f0-9]{36}(8888|7777)$/.test(ca);
  }

  /** 底池前缀：Four 🖐️ · Flap 🦋 · 其它 🪙 */
  function poolPrefixForToken(token) {
    const ca = String(token || "").toLowerCase();
    if (isFourTaxToken(ca) || isFourPoolSuffix(ca) || fourPoolAddrSet.has(ca)) {
      return POOL_PREFIX_FOUR;
    }
    const cached = ca ? modeCache.get(ca) : null;
    if (cached && (cached.platform === "four" || cached.platform === "four_pool")) {
      return POOL_PREFIX_FOUR;
    }
    if (isFlapTaxToken(ca)) return POOL_PREFIX_FLAP;
    return POOL_PREFIX_DEFAULT;
  }

  function normalizeSuffixHideRule(raw, idx) {
    const id =
      raw && typeof raw.id === "string" && raw.id
        ? raw.id
        : `r${Date.now().toString(36)}_${idx || 0}`;
    let suffix = String(raw?.suffix || "")
      .trim()
      .toLowerCase()
      .replace(/^0x/, "");
    suffix = suffix.replace(/[^a-f0-9]/g, "").slice(0, 12);
    return {
      id,
      suffix,
      enabled: raw?.enabled !== false
    };
  }

  function normalizeSuffixHidePrefs(raw) {
    const out = { enabled: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < SUFFIX_HIDE_MAX_RULES; i++) {
      const r = normalizeSuffixHideRule(list[i], i);
      if (!r.suffix || r.suffix.length < 1) continue;
      if (seen.has(r.suffix)) continue;
      seen.add(r.suffix);
      out.rules.push(r);
    }
    return out;
  }

  /** 仅 BSC：地址是否命中自定义尾号屏蔽 */
  function shouldHideByCustomSuffix(token) {
    if (!suffixHidePrefs || suffixHidePrefs.enabled !== true) return false;
    if (ponsV2AddrSet.has(String(token || "").toLowerCase())) return false;
    if (!isAllowedScanChain()) return false;
    const addr = String(token || "")
      .trim()
      .toLowerCase();
    // DOM 兜底只管税币卡；page-hook 数据层对任意 CA 生效。
    if (!TARGET_TOKEN_RE.test(addr)) return false;
    return Core.suffixRulesMatch(suffixHidePrefs.rules, addr);
  }

  function normalizeVaultHidePrefs(raw) {
    const out = { ...DEFAULT_VAULT_HIDE };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    out.hideTaxVault = raw.hideTaxVault === true;
    out.hideStockVault = raw.hideStockVault === true;
    out.hideGenius = raw.hideGenius === true;
    out.keepPureTaxVault = raw.keepPureTaxVault === true;
    out.hideVaultToWallet = raw.hideVaultToWallet === true;
    return out;
  }

  function pushVaultHidePrefsToPage() {
    const prefs = {
      enabled: vaultHidePrefs.enabled === true,
      hideTaxVault: vaultHidePrefs.hideTaxVault === true,
      hideStockVault: vaultHidePrefs.hideStockVault === true,
      hideGenius: vaultHidePrefs.hideGenius === true,
      keepPureTaxVault: vaultHidePrefs.keepPureTaxVault === true,
      hideVaultToWallet: vaultHidePrefs.hideVaultToWallet === true
    };
    const payload = JSON.stringify(prefs);
    try {
      document.documentElement?.setAttribute("data-flap-vault-hide", payload);
    } catch (_e) {
      // ignore
    }
    try {
      localStorage.setItem(VAULT_HIDE_KEY, payload);
    } catch (_ls) {
      // ignore
    }
    syncGmgnShareWorkerForFilters();
    try {
      window.postMessage(
        {
          source: "flap-fee-info",
          type: "vault-hide-prefs",
          prefs
        },
        "*"
      );
    } catch (_e2) {
      // ignore
    }
  }

  function pushSuffixHidePrefsToPage() {
    const prefs = {
      enabled: suffixHidePrefs.enabled === true,
      rules: (suffixHidePrefs.rules || []).map((r) => ({
        suffix: r.suffix,
        enabled: r.enabled !== false
      }))
    };
    const payload = JSON.stringify(prefs);
    try {
      document.documentElement?.setAttribute("data-flap-suffix-hide", payload);
    } catch (_e) {
      // ignore
    }
    try {
      localStorage.setItem(SUFFIX_HIDE_KEY, payload);
    } catch (_ls) {
      // ignore
    }
    syncGmgnShareWorkerForFilters();
    try {
      window.postMessage(
        {
          source: "flap-fee-info",
          type: "suffix-hide-prefs",
          prefs
        },
        "*"
      );
    } catch (_e2) {
      // ignore
    }
  }

  /**
   * 徽章点击目标：
   * - Flap 8888/7777 → flap.sh taxinfo
   * - Four ffff → four.meme 代币页（用户指定 zh-TW/token/{ca}）
   * - Genius.fun → genius.fun/token/{ca}
   * - Long.xyz（RH）→ app.long.xyz/tokens/{ca}
   */
  function buildTaxDetailUrl(token) {
    const ca = String(token || "").toLowerCase();
    if (brewAddrSet.has(ca)) return "";
    const cachedPlat = modeCache.get(ca);
    if (cachedPlat && cachedPlat.platform === "brew") return "";
    if (
      fourPoolAddrSet.has(ca) ||
      isFourPoolSuffix(ca) ||
      (cachedPlat && cachedPlat.platform === "four_pool")
    ) {
      return Core.taxDetailUrl("four_pool", ca, uiLang);
    }
    // CAS20 不是税收代币，taxinfo 页只有「不是税收代币」，跳代币页。
    if (isFlapCas20Addr(ca)) return Core.taxDetailUrl("flap_cas20", ca, uiLang);
    // Hook 代币的 taxinfo 页只有「不是税收代币」，跳 hookinfo（机制 + 实时销毁轮次）。
    const hookEntry = cachedPlat || (isPersistentCacheHit(ca) ? persistentCache.get(ca) : null);
    if (hookEntry && hookEntry.mode === "hook") return Core.flapHookInfoUrl(ca, uiLang);
    let platform = "";
    if (longxyzAddrSet.has(ca)) platform = "longxyz";
    else if (isGeniusFunToken(ca)) platform = "geniusfun";
    else if (TARGET_TOKEN_RE.test(ca) && isFourTaxToken(ca)) platform = "four";
    else if (TARGET_TOKEN_RE.test(ca) && isFlapTaxToken(ca)) platform = "flap";
    return Core.taxDetailUrl(platform, ca, uiLang);
  }

  function buildFlapTaxinfoUrl(token) {
    // 兼容旧名：统一走 buildTaxDetailUrl
    return buildTaxDetailUrl(token);
  }

  function openTaxDetail(token) {
    const url = buildTaxDetailUrl(token);
    if (!url) return;
    try {
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (_err) {
      try {
        location.assign(url);
      } catch (_err2) {
        // ignore
      }
    }
  }

  function openFlapTaxinfo(token) {
    openTaxDetail(token);
  }

  function isOpenTaxinfoEnabled() {
    const prefs = displayPrefs || DEFAULT_DISPLAY_PREFS;
    return prefs.openTaxinfo !== false;
  }

  /**
   * Click / Enter → Flap taxinfo 或 Four.meme token 页。
   * 空格留给 GMGN 搜索；点击后立刻 blur，避免回页按空格再开税收。
   */
  function bindBadgeClick(icon) {
    if (!(icon instanceof HTMLElement) || icon.dataset.feeClickBound === "1") return;
    icon.dataset.feeClickBound = "1";
    let ptrDown = null;

    icon.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button != null && e.button !== 0) return;
        ptrDown = { x: e.clientX, y: e.clientY };
        // 阻止徽章抢焦点，否则切回 GMGN 按空格会再激活。拖拽定位时不要 preventDefault。
        if (!badgeDragEdit && !badgeDragState) {
          try {
            e.preventDefault();
          } catch (_pd) {
            // ignore
          }
        }
      },
      true
    );

    icon.addEventListener(
      "click",
      (e) => {
        if (!isOpenTaxinfoEnabled()) return;
        // Drag-to-position mode: never hijack navigation.
        if (badgeDragEdit || badgeDragState) return;
        if (ptrDown) {
          const dx = Math.abs((e.clientX || 0) - ptrDown.x);
          const dy = Math.abs((e.clientY || 0) - ptrDown.y);
          ptrDown = null;
          if (dx > 6 || dy > 6) return;
        }
        const token = icon.dataset.feeToken || "";
        if (!TARGET_TOKEN_RE.test(token) && !isGeniusFunToken(token)) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          icon.blur();
        } catch (_bl) {
          // ignore
        }
        openTaxDetail(token);
      },
      true
    );

    icon.addEventListener("keydown", (e) => {
      if (!isOpenTaxinfoEnabled()) return;
      if (badgeDragEdit || badgeDragState) return;
      if (e.key !== "Enter") return;
      const token = icon.dataset.feeToken || "";
      if (!TARGET_TOKEN_RE.test(token) && !isGeniusFunToken(token)) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        icon.blur();
      } catch (_bl) {
        // ignore
      }
      openTaxDetail(token);
    });
  }

  /**
   * Paint badge DOM: main label + optional basket count chip; custom tooltip (no native title).
   */
  function applyBadgeUi(icon, presentation, token) {
    if (!(icon instanceof HTMLElement) || !presentation) return;
    const { label, className, basketCount, tipModel } = presentation;
    const isLoading = presentation.isLoading === true;
    // 加载中不可点进 taxinfo，避免半截状态误导
    const clickable = !isLoading && isOpenTaxinfoEnabled();
    const finalClass = clickable
      ? `${className} gmgn-fee-mode-icon--clickable`.trim()
      : className;
    icon.className = finalClass;
    const poolColor = presentation.poolColor || "";
    const divColor = presentation.divColor || "";
    if (poolColor) icon.style.setProperty("--flap-pool-fg", poolColor);
    else icon.style.removeProperty("--flap-pool-fg");
    if (divColor) icon.style.setProperty("--flap-div-fg", divColor);
    else icon.style.removeProperty("--flap-div-fg");
    icon.style.removeProperty("--flap-tint-bg");
    const borderFg =
      symbolStylePrefs.syncBorder
        ? presentation.borderColor || poolColor || divColor
        : "";
    if (borderFg) icon.style.setProperty("--flap-border-fg", borderFg);
    else icon.style.removeProperty("--flap-border-fg");
    icon.style.removeProperty("--flap-pool-bg");
    icon.style.removeProperty("--flap-pool-ring");
    icon.dataset.feeToken = token || icon.dataset.feeToken || "";
    icon.dataset.feeSig = label || "";
    icon.dataset.feeBasketCount = String(basketCount || 0);
    icon.dataset.feeOpenTaxinfo = clickable ? "1" : "0";
    if (isLoading) icon.dataset.feeLoading = "1";
    else delete icon.dataset.feeLoading;
    icon.removeAttribute("title");
    icon.setAttribute("tabindex", "0");
    icon.setAttribute("role", clickable ? "link" : "img");
    const ariaExtra = clickable
      ? uiLang === "en"
        ? isFourTaxToken(token)
          ? " — open Four.meme tax page"
          : " — open Flap tax info"
        : isFourTaxToken(token)
          ? " — 打开 Four.meme 税收页"
          : " — 打开 Flap 税收详情"
      : "";
    icon.setAttribute("aria-label", `${label || "fee"}${ariaExtra}`);

    icon.textContent = "";
    const textEl = document.createElement("span");
    textEl.className = "gmgn-fee-mode-icon__text";
    const poolPart = presentation.poolPart || "";
    const feePart = presentation.feePart || "";
    if (poolPart && feePart) {
      const poolEl = document.createElement("span");
      poolEl.className = "gmgn-fee-mode-icon__pool";
      poolEl.textContent = poolPart;
      const sepEl = document.createElement("span");
      sepEl.className = "gmgn-fee-mode-icon__sep";
      sepEl.textContent = " | ";
      const feeEl = document.createElement("span");
      feeEl.className = "gmgn-fee-mode-icon__fee";
      fillFeePart(feeEl, feePart, presentation);
      textEl.append(poolEl, sepEl, feeEl);
    } else if (poolPart) {
      const poolEl = document.createElement("span");
      poolEl.className = "gmgn-fee-mode-icon__pool";
      poolEl.textContent = poolPart;
      textEl.appendChild(poolEl);
    } else {
      const feeEl = document.createElement("span");
      feeEl.className = "gmgn-fee-mode-icon__fee";
      fillFeePart(feeEl, presentation.facPart ? feePart || "" : label || "", presentation);
      textEl.appendChild(feeEl);
    }
    // textEl.textContent 必须等于 label（feeSig / 稳定判断都比这个）。
    const facPart = presentation.facPart || "";
    if (facPart) {
      const facEl = document.createElement("span");
      facEl.className = "gmgn-fee-mode-icon__fac";
      facEl.textContent = facPart;
      textEl.append(document.createTextNode(" "), facEl);
      if (facPart === FAC_LABEL_FULL) queueFacMeasure(icon);
    }
    icon.dataset.feeFac = facPart ? "1" : "0";
    icon.appendChild(textEl);
    if ((basketCount || 0) >= 3) {
      const countEl = document.createElement("span");
      countEl.className = "gmgn-fee-mode-icon__count";
      countEl.textContent = String(basketCount);
      countEl.setAttribute("aria-hidden", "true");
      icon.appendChild(countEl);
    }

    badgeTipData.set(icon, { tipModel: tipModel || { label, basket: [] } });
    bindBadgeTooltip(icon);
    bindBadgeClick(icon);
    if (feeTooltipAnchor === icon) {
      if (isHoverTipEnabled()) showFeeTooltip(icon);
      else hideFeeTooltip();
    } else if (feeTooltipAnchor && !document.contains(feeTooltipAnchor)) {
      hideFeeTooltip();
    }
    // GMGN 搜索行：⏳ 换成正式文案后宽度变了，原地重新避让右侧列（不重建徽章）。
    if (icon.dataset.feeOverlayPos === "address") {
      const row = icon.parentElement;
      const placedW = Number(icon.dataset.feeOverlayW) || 0;
      if (row instanceof HTMLElement && Math.abs((icon.offsetWidth || 0) - placedW) > 2) {
        const keepLeft = icon.style.left;
        const keepTop = icon.style.top;
        if (!placeOverlayBadgeOnAddress(row, icon, "address")) {
          icon.style.left = keepLeft;
          icon.style.top = keepTop;
          icon.style.zIndex = "5";
          icon.dataset.feeOverlayPos = "address";
        }
      }
    }
  }

  /** True when badge is missing, wrong token/label, or detached from preferred Debot mount. */
  function badgeNeedsUpdate(card, token, entry) {
    // Doubles / orphans near card → always remount.
    if (countBadgesNearCard(card, token) !== 1) return true;

    const existing = card.querySelector(`[${ICON_DATA}="1"]`);
    if (!existing || !document.contains(existing)) return true;
    if (existing.dataset.feeToken !== token) return true;

    // 占位 → 正式数据：必须更新
    if (existing.dataset.feeLoading === "1" && !isFeeLoadingEntry(entry)) return true;
    // 仍无数据且已是占位：稳定，不重挂
    if (existing.dataset.feeLoading === "1" && isFeeLoadingEntry(entry)) {
      const want = loadingBadgeLabel();
      const textEl = existing.querySelector(".gmgn-fee-mode-icon__text");
      const shown = textEl ? textEl.textContent : existing.textContent;
      if (shown === want) return false;
    }

    // Cheap text/class check first (avoid layout + mount search every scan).
    const quoteSymbol = isFeeLoadingEntry(entry)
      ? ""
      : resolveQuoteSymbol(card, entry);
    const presentation = computeBadgePresentation(entry, quoteSymbol, token);
    const { label, className, basketCount } = presentation;
    if (!label) return true;
    const textEl = existing.querySelector(".gmgn-fee-mode-icon__text");
    const shown = textEl ? textEl.textContent : existing.textContent;
    if (shown !== label) return true;
    const wantClick = isOpenTaxinfoEnabled();
    const wantClass = wantClick
      ? `${className} gmgn-fee-mode-icon--clickable`.trim()
      : className;
    if (existing.className !== wantClass) return true;
    if ((existing.dataset.feeOpenTaxinfo === "1") !== wantClick) return true;
    const wantCount = (basketCount || 0) >= 3 ? String(basketCount) : "";
    const countEl = existing.querySelector(".gmgn-fee-mode-icon__count");
    const haveCount = countEl ? countEl.textContent || "" : "";
    if (wantCount !== haveCount) return true;

    // Not actually painted (0×0) → remount. (single rect read)
    const er = existing.getBoundingClientRect();
    if (er.width < 2 || er.height < 2) return true;

    // Parent still in document is enough most of the time; skip expensive remount search.
    if (!existing.parentElement || !document.contains(existing.parentElement)) return true;
    return false;
  }

  function renderMode(card, token, entry, options = {}) {
    const forceRemount = options.forceRemount === true;
    if (shouldDeferGmgnTrenchResizeWork()) return false;
    // 仅 7777/8888/ffff 挂徽章；其它尾号直接清掉误挂
    const tok = String(token || "").toLowerCase();
    entry = stampSelfDividendName(entry, tok, card);
    if (!isFeeTargetToken(tok, card)) {
      try {
        removeAllBadgesForCard(card, tok);
      } catch (_e) {
        // ignore
      }
      return false;
    }
    // 钱包追踪 / 顶 ticker / 搜索钱包区：禁止挂载
    if (card instanceof HTMLElement && isBadgeMountForbidden(card)) {
      wipeForbiddenMountBadges(card, true);
      return false;
    }
    if (!isBadgeAccessAllowed()) {
      try {
        removeAllBadgesForCard(card, tok);
      } catch (_lic) {
        // ignore
      }
      return false;
    }
    // 虚拟列表复用 / 错挂：行身份 CA 必须 === tok，且必须是目标尾号
    try {
      const idCa = extractCardHrefToken(card);
      if (idCa) {
        if (!isFeeTargetToken(idCa, card)) {
          wipeNonTargetCardBadges(card, idCa);
          return false;
        }
        if (idCa !== tok) {
          removeAllBadgesForCard(card, tok);
          return false;
        }
      }
      const live = siteStrategy?.extractToken?.(card);
      if (live != null && live !== tok) {
        removeAllBadgesForCard(card, tok);
        return false;
      }
    } catch (_e2) {
      // ignore — continue paint
    }
    const quoteSymbol = isFeeLoadingEntry(entry)
      ? ""
      : resolveQuoteSymbol(card, entry);
    const presentation = computeBadgePresentation(entry, quoteSymbol, tok);
    const { label } = presentation;
    if (!presentation.isLoading) {
      noteFacCandidate(card, tok, entry);
      noteHostVerifyCandidate(card, tok, entry);
    }
    const pos = getActiveBadgePosition(card);
    const wantMode = pos.enabled ? "absolute" : "default";

    // 0.4.48 Debot absolute: nested CARD_MARK (metrics row inside MuiCard) must NOT paint.
    // Outer card owns the single absolute badge — nested paint = visual double stack.
    if (wantMode === "absolute" && isNestedFeeCard(card)) {
      removeAllBadgesForCard(card, token);
      try {
        delete card.dataset[CARD_MARK];
        card.removeAttribute(CARD_DATA);
      } catch (_err) {
        // ignore
      }
      return true;
    }

    // All toggles off or nothing to show → clear badge.（loading 占位始终有 label）
    if (!label) {
      removeAllBadgesForCard(card, token);
      return true;
    }

    // Count badges for this card/token — more than one → force remount/dedup.
    const multi = countBadgesNearCard(card, token) > 1;

    // In-place update when node still valid AND placement mode matches AND single badge.
    const existing =
      card.querySelector(`[${ICON_DATA}="1"]`) ||
      (card.previousElementSibling?.dataset?.[ICON_MARK] === "1"
        ? card.previousElementSibling
        : null);
    if (
      !forceRemount &&
      !multi &&
      existing &&
      document.contains(existing) &&
      existing.dataset.feeToken === token &&
      (existing.dataset.feePosMode || "default") === wantMode &&
      !(isInsideOverlayDialog(card) && existing.dataset.feeOverlayPos === "volume")
    ) {
      const er = existing.getBoundingClientRect();
      if (er.width >= 2 && er.height >= 2 && existing.parentElement) {
        applyBadgeUi(existing, presentation, token);
        if (wantMode === "absolute") {
          applyAbsoluteBadgeStyles(existing, pos.x, pos.y);
        }
        syncBadgeDragCursor(existing);
        return true;
      }
    }

    // Default Tax mode needs a mount target; absolute only needs the card.
    if (!pos.enabled) {
      const target = siteStrategy.findIconTarget(card);
      if (!target) {
        // Layout may not be ready right after tab resume; keep mark so next scan retries.
        return false;
      }
    }

    // Always full cleanup before (re)mount — kills double-badge.
    removeAllBadgesForCard(card, token);
    if (wantMode === "absolute") {
      clearNestedFeeMarksUnder(card, token);
    }

    const icon = document.createElement("span");
    icon.dataset[ICON_MARK] = "1";
    applyBadgeUi(icon, presentation, token);

    if (!placeBadgeOnCard(card, icon)) {
      // Absolute always succeeds if card exists; Tax path missing target.
      try {
        icon.remove();
      } catch (_err) {
        // ignore
      }
      return false;
    }
    if (wantMode === "absolute") {
      purgeAbsoluteDuplicatesOnCard(card, icon, token);
    }
    return true;
  }

  function clearCardIcon(card) {
    const token = card instanceof HTMLElement ? card.dataset[CARD_MARK] || "" : "";
    removeAllBadgesForCard(card, token);
    if (card instanceof HTMLElement) delete card.dataset[CARD_MARK];
  }

  /**
   * Soft cleanup by default (detached icons only).
   * Deep mode re-extracts tokens — only on force remount / rare tick (expensive).
   */
  function cleanupMarkedCards(options = {}) {
    const deep = options.deep === true;
    document.querySelectorAll(`[${CARD_DATA}]`).forEach((card) => {
      if (!(card instanceof HTMLElement)) return;
      if (!document.contains(card)) {
        clearCardIcon(card);
        return;
      }
      const token = card.dataset[CARD_MARK];
      if (!token) {
        clearCardIcon(card);
        return;
      }
      // 0.5.3: protect GMGN K-line header card from deep extract thrash.
      if (isGmgnHost() && isGmgnHeaderMarkedCard(card)) return;
      const icon = card.querySelector(`[${ICON_DATA}="1"]`);
      // Badge may be afterend sibling of short CA (outside marked host) — don't treat as missing.
      if (icon && !document.contains(icon)) {
        try {
          icon.remove();
        } catch (_err) {
          // ignore
        }
      }
      if (!deep) return;
      const live = siteStrategy.extractToken(card);
      // Soft after wake: attrs may lag — do NOT wipe mark/icon on temporary null extract.
      if (live == null) return;
      if (live !== token) clearCardIcon(card);
    });
  }

  /** Invalidate stable-badge short-circuit so next scan recomputes labels (prefs/theme). */
  function invalidateBadgeSignatures() {
    document.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((icon) => {
      if (icon instanceof HTMLElement) delete icon.dataset.feeSig;
    });
  }

  function findGmgnTrenchTaxHost(card) {
    if (!(card instanceof HTMLElement) || !isGmgnHost()) return null;
    const host = card.querySelector(GMGN_TRENCH_TAX_SELECTOR);
    if (!(host instanceof HTMLElement)) return null;
    try {
      const r = host.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.height > 40) return null;
    } catch (_err) {
      return null;
    }
    return host;
  }

  function resolveGmgnTaxMountHost(taxEl) {
    if (!(taxEl instanceof HTMLElement)) return taxEl;
    const dedicated = taxEl.closest?.(GMGN_TRENCH_TAX_SELECTOR);
    if (dedicated instanceof HTMLElement) return dedicated;
    return taxEl;
  }

  /** GMGN 战壕列表：徽章紧贴 .trenches-tax 右侧，避免塞进 16px 内芯或掉到下一行。 */
  function placeGmgnListTaxBadge(taxEl, icon) {
    if (!(taxEl instanceof HTMLElement) || !(icon instanceof HTMLElement)) return;
    icon.dataset.feeMountSide = "tax-after";
    const host = resolveGmgnTaxMountHost(taxEl);
    try {
      const cs = window.getComputedStyle(host);
      if (cs.position === "static") host.style.position = "relative";
      host.style.overflow = "visible";
    } catch (_pos) {
      // ignore
    }
    if (icon.parentElement !== host) {
      try {
        host.appendChild(icon);
      } catch (_ap) {
        host.insertAdjacentElement("afterend", icon);
      }
    }
  }

  /** GMGN 关闭税收展示时：挂进代币名行内部右侧（与 Tax 同视觉带）。 */
  function placeGmgnListNameBadge(nameEl, icon) {
    if (!(nameEl instanceof HTMLElement) || !(icon instanceof HTMLElement)) return;
    icon.dataset.feeMountSide = "name-after";
    if (nameEl.dataset.flapMount === "gmgn-trench-name") {
      try {
        nameEl.appendChild(icon);
        return;
      } catch (_err) {
        // fall through
      }
    }
    nameEl.insertAdjacentElement("afterend", icon);
  }

  function gmgnLeafLooksLikeTokenName(text) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (!t || t.length < 1 || t.length > 36) return false;
    if (/^Tax\s/i.test(t) || /^Fees?\s/i.test(t)) return false;
    if (/^(MC|V|L|H|F|Run|AI报告)/i.test(t)) return false;
    if (TARGET_SHORT_TOKEN_RE.test(t) || SHORT_TOKEN_RE.test(t)) return false;
    if (/^0x[a-fA-F0-9]/i.test(t)) return false;
    if (/^[\d$.,]+%?$/.test(t)) return false;
    if (/^⚡|^(BNB|SOL|ETH|WBNB)$/i.test(t)) return false;
    return true;
  }

  /**
   * GMGN 战壕 TokenItem：用户设置里关闭「税收」后无 Tax 芯片。
   * 回退到代币名行（原 Tax 左侧同一高度带），避免整卡不画徽章。
   */
  function findGmgnTrenchNameMount(card) {
    if (!(card instanceof HTMLElement) || !isGmgnHost()) return null;
    if (findTaxTag(card)) return null;

    const cached = gmgnTaxMountCache.get(card);
    if (
      cached &&
      cached.kind === "name" &&
      cached.el instanceof HTMLElement &&
      document.contains(cached.el) &&
      card.contains(cached.el) &&
      Date.now() - cached.at < GMGN_TAX_MOUNT_CACHE_MS
    ) {
      return cached.el;
    }

    const cr = card.getBoundingClientRect();
    if (cr.width < 120 || cr.height < 40) return null;

    const leaves = card.querySelectorAll("span, div, p, a");
    const max = Math.min(leaves.length, 140);
    let bestLeaf = null;
    let bestScore = Infinity;

    for (let i = 0; i < max; i += 1) {
      const el = leaves[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.matches(`[${ICON_DATA}="1"]`) || el.querySelector(`[${ICON_DATA}="1"]`)) continue;
      if (el.childElementCount > 3) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!gmgnLeafLooksLikeTokenName(text)) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.width > 220 || r.height > 36) continue;
      if (r.top > cr.top + cr.height * 0.48) continue;
      if (r.left > cr.left + cr.width * 0.78) continue;
      const score = r.top * 1000 + r.left;
      if (score < bestScore) {
        bestScore = score;
        bestLeaf = el;
      }
    }

    if (!(bestLeaf instanceof HTMLElement)) return null;

    let row = bestLeaf;
    const leafRect = bestLeaf.getBoundingClientRect();
    for (let depth = 0; depth < 4 && row.parentElement instanceof HTMLElement; depth += 1) {
      const parent = row.parentElement;
      const pr = parent.getBoundingClientRect();
      if (
        pr.height > 0 &&
        pr.height <= 44 &&
        pr.width >= leafRect.width &&
        pr.width <= cr.width * 0.92
      ) {
        row = parent;
      } else {
        break;
      }
    }

    row.dataset.flapMount = "gmgn-trench-name";
    gmgnTaxMountCache.set(card, { at: Date.now(), el: row, kind: "name" });
    return row;
  }

  function placeBesideTaxChip(target, icon) {
    if (!(target instanceof HTMLElement) || !(icon instanceof HTMLElement)) return;
    if (isGmgnHost() && !isGmgnTokenPage()) {
      placeGmgnListTaxBadge(target, icon);
      return;
    }
    let anchor = target;
    let parent = target.parentElement;
    for (let depth = 0; parent && depth < 4; depth += 1) {
      const style = window.getComputedStyle(parent);
      const overflowHidden =
        style.overflow === "hidden" ||
        style.overflowX === "hidden" ||
        style.overflowY === "hidden";
      const rect = parent.getBoundingClientRect();
      // Climb out of clipping wrappers, but stop before jumping to the whole card row.
      if (overflowHidden && rect.width < 360) {
        anchor = parent;
        parent = parent.parentElement;
        continue;
      }
      break;
    }
    anchor.insertAdjacentElement("beforebegin", icon);
  }

  /** GMGN 主战壕三列（含 K 线左侧内嵌战壕，不含搜索弹层 / 顶栏）。 */
  function isGmgnFixedTrenchCard(card) {
    if (
      !isGmgnHost() ||
      !(card instanceof HTMLElement) ||
      card.dataset.flapOverlayCard === "1" ||
      isInsideOverlayDialog(card)
    ) {
      return false;
    }
    if (!card.closest?.(GMGN_FIXED_TRENCH_ROOT_SELECTOR)) return false;
    if (isGmgnTokenPage()) return isGmgnTokenTrenchSidebarEl(card);
    return true;
  }

  function repairGmgnTrenchBadgesAfterListReturn(_reason) {
    if (!isGmgnHost() || isGmgnTokenPage()) return 0;
    let repaired = 0;
    const icons = Array.from(document.querySelectorAll(`[${ICON_DATA}="1"]`));
    for (let i = 0; i < icons.length; i += 1) {
      const icon = icons[i];
      if (!(icon instanceof HTMLElement)) continue;
      if (icon.dataset.feeHeader === "1") continue;
      const card =
        icon.closest(`[${CARD_DATA}]`) ||
        icon.closest('div[href*="/token/"]') ||
        icon.closest('a[href*="/token/"]');
      if (!(card instanceof HTMLElement)) {
        try {
          icon.remove();
          repaired += 1;
        } catch (_orphan) {
          // ignore
        }
        continue;
      }
      if (!isGmgnFixedTrenchCard(card)) continue;
      const tok = String(icon.dataset.feeToken || card.dataset[CARD_MARK] || "")
        .trim()
        .toLowerCase();
      if (!isFeeTargetToken(tok, card)) continue;
      const misplaced = isGmgnTrenchMisplacedBadge(card, icon);
      if (!misplaced) continue;
      removeAllBadgesForCard(card, tok);
      repaired += 1;
      const entry = resolveEntry(tok);
      if (entry && !isHostFeeEntryPending(entry)) {
        renderMode(card, tok, entry, { forceRemount: true });
      }
    }
    return repaired;
  }

  /** 战壕徽章必须贴在 .trenches-tax 右侧同行；name-after 在 Tax 已出现时算错位。 */
  function isGmgnTrenchMisplacedBadge(card, icon) {
    if (!isGmgnFixedTrenchCard(card)) return false;
    if (!(icon instanceof HTMLElement)) return false;
    // 绝对坐标挂在卡片根上，对不齐 Tax 几何；每轮当错位会 560ms 拆挂闪烁。
    if (icon.dataset.feePosMode === "absolute") return false;
    const taxHost = findGmgnTrenchTaxHost(card);
    if (taxHost) {
      // 已贴在该 Tax 后面：hybrid 过长换行/裁切也不能重挂（重挂解不了，只会闪）。
      if (icon.previousElementSibling === taxHost) return false;
      // placeGmgnListTaxBadge 是 appendChild 进 .trenches-tax 的（js-mcp 2026-12-22：
      // 只认兄弟节点时每张卡每轮都判错位 → renderMode 强制重挂 → MO 再排扫描，空转吃 CPU）。
      if (icon.parentElement === taxHost) return false;
      if (icon.dataset.feeMountSide !== "tax-after") return true;
      return icon.previousElementSibling !== taxHost;
    }
    if (icon.dataset.feeLoading === "1") return false;
    if (!card.contains(icon)) {
      try {
        const cr = card.getBoundingClientRect();
        const ir = icon.getBoundingClientRect();
        if (cr.width <= 0 || ir.width <= 0) return true;
        if (Math.abs(ir.top - cr.top) > cr.height * 0.65) return true;
        if (ir.left < cr.left - 8 || ir.left > cr.right + 24) return true;
      } catch (_out) {
        return true;
      }
    }
    const side = icon.dataset.feeMountSide || "";
    if (side !== "name-after") return true;
    const anchor = findGmgnTrenchNameMount(card);
    if (!(anchor instanceof HTMLElement)) return false;
    try {
      const tr = anchor.getBoundingClientRect();
      const ir = icon.getBoundingClientRect();
      if (tr.width <= 0 || ir.width <= 0) return false;
      if (Math.abs(ir.top - tr.top) > 18) return true;
      if (ir.left + 4 < tr.left) return true;
    } catch (_geo) {
      return false;
    }
    return false;
  }

  function findTaxTag(card) {
    if (!(card instanceof HTMLElement) || !card.querySelectorAll) return null;

    // 0.4.43 GMGN: reuse Tax chip mount across virtual-list scan ticks.
    if (isGmgnHost()) {
      const cached = gmgnTaxMountCache.get(card);
      if (
        cached &&
        cached.kind !== "name" &&
        cached.el instanceof HTMLElement &&
        document.contains(cached.el) &&
        card.contains(cached.el) &&
        Date.now() - cached.at < GMGN_TAX_MOUNT_CACHE_MS
      ) {
        return cached.el;
      }
      const dedicated = findGmgnTrenchTaxHost(card);
      if (dedicated) {
        dedicated.dataset.flapMount = "gmgn-trench-tax";
        gmgnTaxMountCache.set(card, { at: Date.now(), el: dedicated, kind: "tax" });
        return dedicated;
      }
    }

    // Match Tax/fee chips; "Tax 0.25%/1.25%" is often wider than 110px so do not hard-cap tightly.
    const tokenTrench = isGmgnTokenPage() && isGmgnTokenTrenchSidebarEl(card);
    const leaves = card.querySelectorAll("span, div");
    // Cap walk — huge GMGN cards under thrash; Debot cards are smaller so full walk is fine.
    const maxCheck = isGmgnHost()
      ? Math.min(leaves.length, tokenTrench ? 160 : 80)
      : leaves.length;
    const candidates = [];
    for (let i = 0; i < maxCheck; i += 1) {
      const el = leaves[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.matches(`[${ICON_DATA}="1"]`) || el.querySelector(`[${ICON_DATA}="1"]`)) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 48) continue;
      if (!hasFeeTag(text)) continue;
      if (tokenTrench && el.childElementCount > 3) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.width > 280 || rect.height > 40) continue;
      candidates.push(el);
    }

    if (candidates.length === 0) {
      // Do not cache misses — Tax chip may appear a tick later on virtual rows.
      return null;
    }

    // Smallest chip first (most specific Tax badge), but prefer the **top** metadata row.
    const cardRect = card.getBoundingClientRect();
    candidates.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const topDiff = ar.top - br.top;
      if (Math.abs(topDiff) > 6) return topDiff;
      const areaDiff = ar.width * ar.height - br.width * br.height;
      if (areaDiff !== 0) return areaDiff;
      return (a.textContent || "").length - (b.textContent || "").length;
    });
    const hit = candidates[0];
    if (isGmgnHost() && hit) {
      gmgnTaxMountCache.set(card, { at: Date.now(), el: hit, kind: "tax" });
    }
    return hit;
  }

  /**
   * Debot/Gungnir mount points (js-mcp 2026-08 research):
   *
   * List cards: Debot allows custom 买 button size (up to ~140×100). Mounting on the
   * buy row caused jumpiness because row height/layout changes and our old
   * height≤48 gate failed → fell back to random metric/sidebar nodes.
   *
   * Stable primary: bottom **metrics bar** (flex row with ≥2 `%` chips, h≤40).
   * Secondary: leaf 买 button row (size-tolerant).
   * Token page: stats stack containing 价格+流动性 (right panel).
   * Results cached ~2.5s per card to avoid getComputedStyle thrash.
   */
  function findDebotIconTarget(card) {
    const cached = debotMountCache.get(card);
    const inOverlay = isInsideOverlayDialog(card);

    // Search overlays have their own strict mount. Never reuse/fall through to an
    // older metrics or address mount because that can place the badge over host UI.
    if (inOverlay) {
      // Pin on the result row itself. The title-row sibling test misses the
      // first hit (taller row), and renderMode then keeps a trench absolute badge.
      const rowMount = markDebotMount(card, "overlay-title");
      debotMountCache.set(card, { at: Date.now(), el: rowMount });
      return rowMount;
    }

    if (
      cached &&
      cached.el &&
      document.contains(cached.el) &&
      Date.now() - cached.at < DEBOT_MOUNT_CACHE_MS &&
      !(
        (cached.el.dataset.flapMount === "metrics" && findDebotTaxChip(card)) ||
        cached.el.dataset.flapMount === "tax"
      )
    ) {
      return cached.el;
    }

    let el = null;
    if (isDebotTokenPage() && isDebotTokenHeaderCard(card)) {
      // Prefer top header row (title + short CA) — matches user arrow near name.
      const short =
        findDebotShortAddressNode(card) ||
        (findDebotTokenHeaderCard() &&
          findDebotShortAddressNode(findDebotTokenHeaderCard()));
      if (short) {
        const row =
          findDebotShortAddressRow(card) ||
          short.parentElement ||
          short;
        el = markDebotMount(row instanceof HTMLElement ? row : short, "token-header");
      }
      if (!el) {
        const tokenMount = findDebotTokenPageMount(card) || findDebotTokenPageMount(document);
        if (tokenMount) el = markDebotMount(tokenMount, "token-stats");
      }
    } else if (isDebotTokenPage()) {
      const tokenMount = findDebotTokenPageMount(card);
      if (tokenMount) el = markDebotMount(tokenMount, "token-stats");
    }

    if (!el && !isDebotTokenPage()) {
      const tax = findDebotTaxChip(card);
      if (tax) {
        const col = findDebotOverflowInfoCol(tax, card);
        el = col ? markDebotMount(col, "tax-col") : markDebotMount(tax, "tax");
      }
    }

    if (!el) {
      const metrics = findDebotMetricsBar(card);
      if (metrics) el = markDebotMount(metrics, "metrics");
    }

    if (!el) {
      const buyMount = findDebotBuyMount(card);
      if (buyMount) el = markDebotMount(buyMount.row, "buy", buyMount.buyWrap);
    }

    if (!el) {
      const shortRow = findDebotShortAddressRow(card);
      if (shortRow) el = markDebotMount(shortRow, "short");
    }

    if (!el) {
      const shortNode = findDebotShortAddressNode(card);
      if (shortNode) el = markDebotMount(shortNode, "short-leaf");
    }

    if (el) debotMountCache.set(card, { at: Date.now(), el });
    return el;
  }

  function markDebotMount(el, kind, buyWrap) {
    if (!(el instanceof HTMLElement)) return el;
    if (el.dataset.flapMount !== kind) el.dataset.flapMount = kind;
    if (buyWrap instanceof HTMLElement) {
      if (el.dataset.flapBuyId !== "1") el.dataset.flapBuyId = "1";
      if (buyWrap.dataset.flapBuyWrap !== "1") buyWrap.dataset.flapBuyWrap = "1";
    }
    return el;
  }

  /** Name/tax column is overflow:hidden (~300px). Place badge after this column. */
  function findDebotOverflowInfoCol(fromEl, card) {
    if (!(fromEl instanceof HTMLElement) || !(card instanceof HTMLElement)) return null;
    let hidden = null;
    let el = fromEl;
    try {
      const cr = card.getBoundingClientRect();
      for (let i = 0; i < 10 && el && el !== card; i += 1) {
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (
          (st.overflow === "hidden" || st.overflowX === "hidden") &&
          r.width >= 160 &&
          r.width < cr.width * 0.78 &&
          r.height >= 48 &&
          r.height <= 160
        ) {
          hidden = el;
        }
        el = el.parentElement;
      }
    } catch (_err) {
      return hidden;
    }
    return hidden;
  }

  function findDebotTaxChip(card) {
    if (!(card instanceof HTMLElement) || !card.querySelectorAll) return null;
    const nodes = card.querySelectorAll("span, div");
    const max = Math.min(nodes.length, 80);
    for (let i = 0; i < max; i += 1) {
      const el = nodes[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.matches?.(`[${ICON_DATA}="1"]`)) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!/^Tax(?:\s*\d+(?:\.\d+)?(?:%\s*\/\s*\d+(?:\.\d+)?)?%)?$/i.test(t) && !/^Tax\s+\d/i.test(t)) {
        continue;
      }
      if (t.length > 22) continue;
      try {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.width < 90 && r.height > 0 && r.height < 28) return el;
      } catch (_err) {
        // ignore
      }
    }
    return null;
  }

  /** Bottom stats strip: e.g. 3% | Run | 1% | 0% | 0% — independent of 买 size. */
  function findDebotMetricsBar(card) {
    const rows = Array.from(card.querySelectorAll("div")).filter((el) => {
      if (el.matches(`[${ICON_DATA}="1"]`)) return false;
      const st = window.getComputedStyle(el);
      if (st.display !== "flex") return false;
      if (st.flexDirection !== "row" && st.flexDirection !== "row-reverse") return false;
      const r = el.getBoundingClientRect();
      if (r.width < 160 || r.height < 14 || r.height > 42) return false;
      const text = (el.textContent || "").replace(/\s+/g, " ");
      const pct = (text.match(/%/g) || []).length;
      if (pct < 2) return false;
      // Exclude giant blocks that merely contain nested metrics.
      if (text.length > 80) return false;
      // Prefer bars in lower half of card.
      const cr = card.getBoundingClientRect();
      if (r.top < cr.top + cr.height * 0.25) return false;
      return true;
    });
    if (!rows.length) return null;
    // Bottom-most bar wins (closest to 买).
    rows.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
    return rows[0];
  }

  /**
   * Leaf 买 control only (not 464px-wide wrappers). Custom size 5 ≈ 139×100 allowed.
   * @returns {{ row: HTMLElement, buyWrap: HTMLElement } | null}
   */
  function findDebotBuyMount(card) {
    const leaves = [];
    const nodes = card.querySelectorAll("button, [class*='cursor-pointer'], div, span, a");
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (el.matches(`[${ICON_DATA}="1"]`) || el.querySelector(`[${ICON_DATA}="1"]`)) continue;
      const full = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!/^买\s*\d*$/u.test(full) && !/^Buy\s*\d*$/i.test(full)) continue;
      if (full.length > 10) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      // Drop full-width layout shells; keep leaf/custom chips (js-mcp: ~139×100 max custom).
      if (r.width > 220) continue;
      if (r.height > 120) continue;
      leaves.push({ el, area: r.width * r.height });
    }
    if (!leaves.length) return null;
    leaves.sort((a, b) => a.area - b.area);
    const buyLeaf = leaves[0].el;

    let buyWrap = buyLeaf;
    if (buyLeaf.parentElement && buyLeaf.parentElement !== card) {
      const pr = buyLeaf.parentElement.getBoundingClientRect();
      // Wrap box roughly same size as leaf (not a huge row).
      if (pr.width > 0 && pr.width <= 240 && pr.height > 0 && pr.height <= 130) {
        buyWrap = buyLeaf.parentElement;
      }
    }

    let row = buyWrap.parentElement;
    for (let depth = 0; row && depth < 6; depth += 1) {
      if (!(row instanceof HTMLElement)) break;
      const st = window.getComputedStyle(row);
      const isRowFlex =
        st.display === "flex" &&
        (st.flexDirection === "row" || st.flexDirection === "row-reverse");
      const rect = row.getBoundingClientRect();
      // Allow tall custom-buy rows (was ≤48 → missed size 5).
      if (isRowFlex && rect.width >= 80 && rect.height >= 16 && rect.height <= 140 && row.contains(buyWrap)) {
        return { row, buyWrap };
      }
      row = row.parentElement;
    }
    if (buyWrap.parentElement instanceof HTMLElement) {
      return { row: buyWrap.parentElement, buyWrap };
    }
    return null;
  }

  /** Token detail: right-side stats (价格 / 流动性 / 交易费…). */
  function findDebotTokenPageMount(card) {
    const scope = card && card.querySelectorAll ? card : document;
    const nodes = scope.querySelectorAll ? scope.querySelectorAll("div") : [];
    const list = Array.from(nodes).filter((el) => {
      const t = (el.textContent || "").replace(/\s+/g, " ");
      if (!t.includes("价格") || !t.includes("流动性")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 140 || r.width > 520) return false;
      if (r.height < 48 || r.height > 420) return false;
      if (r.top > window.innerHeight * 0.75) return false;
      // Prefer compact stats column, not whole page.
      if (t.length > 400) return false;
      return true;
    });
    if (!list.length) return null;
    list.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return ar.width * ar.height - br.width * br.height;
    });
    return list[0];
  }

  function findDebotShortAddressRow(card) {
    const shortNode = findDebotShortAddressNode(card);
    if (!shortNode) return null;
    let parent = shortNode.parentElement;
    for (let depth = 0; parent && depth < 5; depth += 1) {
      if (!(parent instanceof HTMLElement)) break;
      const rect = parent.getBoundingClientRect();
      if (rect.width >= 140 && rect.height >= 14 && rect.height <= 64) {
        return parent;
      }
      parent = parent.parentElement;
    }
    return shortNode.parentElement instanceof HTMLElement ? shortNode.parentElement : shortNode;
  }

  function findDebotShortAddressNode(card) {
    const candidates = Array.from(card.querySelectorAll("span, div, a, p, button"));
    const matched = candidates.filter((el) => {
      if (!TARGET_SHORT_TOKEN_RE.test(el.textContent || "")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.width <= 160 && rect.height > 0 && rect.height <= 36;
    });
    if (matched.length === 0) return null;
    matched.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return ar.width * ar.height - br.width * br.height;
    });
    return matched[0];
  }

  /**
   * Debot 战壕：徽章贴在 overflow 名称列右侧、与 Tax 同行。
   * 父级是 space-between（左名称列 / 右 MC+买）。徽章绝不能当 flex 中间项，
   * 否则会把右侧买按钮挤成 0 宽并漂在卡片正中。
   */
  function placeDebotTaxColBadge(col, icon) {
    if (!(col instanceof HTMLElement) || !(icon instanceof HTMLElement)) return;
    const parent = col.parentElement;
    if (!(parent instanceof HTMLElement)) {
      col.insertAdjacentElement("afterend", icon);
      return;
    }
    icon.dataset.feeMountSide = "tax-col";
    try {
      if (window.getComputedStyle(parent).position === "static") {
        parent.style.position = "relative";
      }
    } catch (_pos) {
      // ignore
    }
    if (icon.parentElement !== parent) parent.appendChild(icon);
    try {
      const pr = parent.getBoundingClientRect();
      const cr = col.getBoundingClientRect();
      let top = 0;
      const card =
        col.closest?.('a[href*="/token/"]') ||
        (col.parentElement && col.parentElement.closest?.('a[href*="/token/"]')) ||
        col;
      const tax = findDebotTaxChip(card instanceof HTMLElement ? card : col);
      if (tax) {
        top = Math.max(0, Math.round(tax.getBoundingClientRect().top - pr.top));
      }
      icon.style.position = "absolute";
      icon.style.left = `${Math.max(0, Math.round(cr.right - pr.left + 6))}px`;
      icon.style.top = `${top}px`;
      icon.style.margin = "0";
      icon.style.zIndex = "4";
    } catch (_geo) {
      col.insertAdjacentElement("afterend", icon);
    }
  }

  /**
   * Place badge:
   * - metrics / token-stats: append (stable end of row)
   * - buy: before 买 wrap
   * - short: afterend
   */
  function placeDebotIcon(target, icon) {
    const kind = target?.dataset?.flapMount || "";
    // Never leave an older badge next to the new mount point.
    if (target && target.querySelectorAll) {
      target.querySelectorAll(`[${ICON_DATA}="1"]`).forEach((n) => {
        if (n !== icon) {
          try {
            n.remove();
          } catch (_err) {
            // ignore
          }
        }
      });
    }

    if (kind === "tax-col") {
      placeDebotTaxColBadge(target, icon);
      return;
    }
    if (kind === "tax") {
      target.insertAdjacentElement("afterend", icon);
      return;
    }

    // Token header: afterend of short CA，不要 append 进名称行（Debot 会把行 innerText/HTML 写进 document.title）。
    if (kind === "token-header") {
      icon.dataset.feeMountSide = "token-header";
      const short = findDebotShortAddressNode(target);
      const leaf =
        short instanceof HTMLElement
          ? short
          : TARGET_SHORT_TOKEN_RE.test(String(target.textContent || "").trim()) &&
              String(target.textContent || "").trim().length <= 24
            ? target
            : target;
      leaf.insertAdjacentElement("afterend", icon);
      return;
    }
    if (kind === "token-stats" || kind === "overlay-title") {
      if (kind === "overlay-title") {
        const row = target.closest?.('a[href*="/token/"]');
        if (row instanceof HTMLElement && placeOverlayBadgeOnAddress(row, icon, "title")) return;
        icon.dataset.feeOverlayPos = "title";
      }
      target.append(icon);
      return;
    }

    if (kind === "buy") {
      const buyWrap =
        target.querySelector?.("[data-flap-buy-wrap='1']") || findBuyWrapInRow(target);
      if (buyWrap) {
        buyWrap.insertAdjacentElement("beforebegin", icon);
        return;
      }
    }

    if (kind === "short-leaf" || (kind === "short" && TARGET_SHORT_TOKEN_RE.test((target.textContent || "").trim()) && (target.textContent || "").trim().length <= 24)) {
      target.insertAdjacentElement("afterend", icon);
      return;
    }

    // metrics / token-stats / default: append to stable container
    let anchor = target;
    let parent = target.parentElement;
    for (let depth = 0; parent && depth < 4; depth += 1) {
      const style = window.getComputedStyle(parent);
      const overflowHidden =
        style.overflow === "hidden" ||
        style.overflowX === "hidden" ||
        style.overflowY === "hidden";
      const rect = parent.getBoundingClientRect();
      if (overflowHidden && rect.width > 0 && rect.width < 420 && kind !== "metrics" && kind !== "token-stats") {
        anchor = parent;
        parent = parent.parentElement;
        continue;
      }
      break;
    }
    anchor.append(icon);
  }

  function findBuyWrapInRow(row) {
    if (!(row instanceof HTMLElement)) return null;
    const marked = row.querySelector("[data-flap-buy-wrap='1']");
    if (marked) return marked;
    const kids = Array.from(row.children);
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i];
      if (kid.matches?.(`[${ICON_DATA}="1"]`)) continue;
      const tx = (kid.textContent || "").replace(/\s+/g, " ").trim();
      if (/^买\s*\d*$/u.test(tx) || /^Buy\s*\d*$/i.test(tx)) return kid;
      if (tx.length <= 10 && (/买\s*\d/.test(tx) || /Buy\s*\d/i.test(tx))) return kid;
    }
    return null;
  }

  function toKebab(value) {
    return value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
  }

  function debugInfo(event, payload) {
    if (!DEBUG_LOG) return;
    console.info(`${DEBUG_PREFIX} ${event} ${formatPayload(payload)}`);
  }

  function debugWarn(event, payload) {
    // Always log warns (pipeline stuck) but keep payload cheap.
    console.warn(`${DEBUG_PREFIX} ${event} ${formatPayload(payload)}`);
  }

  function debugError(event, payload) {
    console.error(`${DEBUG_PREFIX} ${event} ${formatPayload(payload)}`);
  }

  function formatPayload(payload) {
    try {
      return JSON.stringify(normalizePayload(payload));
    } catch {
      return String(payload);
    }
  }

  function normalizePayload(payload) {
    if (payload instanceof Error) return normalizeError(payload);
    if (Array.isArray(payload)) return payload.map(normalizePayload);
    if (payload && typeof payload === "object") {
      return Object.fromEntries(
        Object.entries(payload).map(([key, value]) => [key, normalizePayload(value)])
      );
    }
    return payload;
  }

  function normalizeError(error) {
    if (error instanceof Error) {
      return {
        name: error.name,
        message: error.message,
        stack: error.stack
      };
    }
    return {
      name: "NonError",
      message: String(error)
    };
  }

  function isCompleteCacheEntry(value) {
    if (
      !(
        value &&
        confirmedModes.has(value.mode) &&
        typeof value.label === "string" &&
        value.label &&
        typeof value.fetchedAt === "number"
      )
    ) {
      return false;
    }
    // 0.8.323 前的 Genius 缓存没有创作者收款人，分不出 Dev 拿不拿税：当 miss 重打 /modes。
    if (
      value.platform === "geniusfun" &&
      value.mode !== "unknown" &&
      !geniusCreatorRecvKind(value)
    ) {
      return false;
    }
    return true;
  }

  /** False after extension reload/update; old content scripts must stop using chrome.*. */
  function isExtensionContextValid() {
    try {
      return Boolean(chrome?.runtime?.id);
    } catch {
      return false;
    }
  }

  function markPersistentCacheReady() {
    persistentCacheReady = true;
    persistentCacheReadyWaiters.splice(0).forEach((resolve) => resolve());
    // 0.5.8: after storage hydrate, force header paint + list scan (refresh often races cache).
    try {
      if (isGmgnHost() && isGmgnTokenPage()) {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible()) return;
          try {
            tryPaintGmgnTokenHeader("cache-ready");
          } catch (_err) {
            // ignore
          }
          scheduleScan(0, {
            force: true,
            immediate: false,
            light: false,
            bypassForceGap: true
          });
        }, 50);
      } else {
        scheduleScan(80, { force: false, immediate: false });
      }
    } catch (_err) {
      // ignore
    }
  }

  function hydratePersistentCache() {
    if (!isExtensionContextValid() || !chrome.storage?.local) {
      markPersistentCacheReady();
      return;
    }

    try {
      chrome.storage.local.get([PERSISTENT_CACHE_KEY], (items) => {
        // Reload extension while this tab is open → context dies; callback must no-op.
        if (!isExtensionContextValid() || chrome.runtime.lastError) {
          markPersistentCacheReady();
          return;
        }
        try {
          const entries = items?.[PERSISTENT_CACHE_KEY];
          if (entries && typeof entries === "object") {
            const now = Date.now();
            Object.entries(entries).forEach(([token, value]) => {
              if (!isCompleteCacheEntry(value)) return;
              if (now - value.fetchedAt > PERSISTENT_CACHE_TTL_MS) return;
              persistentCache.set(token, {
                mode: value.mode,
                label: value.label,
                title: value.title || modeMeta[value.mode]?.title || modeMeta.unknown.title,
                dividend_bps: Number(value.dividend_bps) || 0,
                market_bps: Number(value.market_bps) || 0,
                deflation_bps: Number(value.deflation_bps) || 0,
                lp_bps: Number(value.lp_bps) || 0,
                giggle_charity_bps: Number(value.giggle_charity_bps) || 0,
                binance_charity_bps: Number(value.binance_charity_bps) || 0,
                gift_bps: Number(value.gift_bps) || 0,
                is_vault: Boolean(value.is_vault),
                buy_tax_bps: Number(value.buy_tax_bps) || 0,
                sell_tax_bps: Number(value.sell_tax_bps) || 0,
                top_segment: typeof value.top_segment === "string" ? value.top_segment : "unknown",
                top_payout_symbol:
                  typeof value.top_payout_symbol === "string" ? value.top_payout_symbol : "",
                dividend_symbol:
                  typeof value.dividend_symbol === "string" ? value.dividend_symbol : "",
                dividend_token:
                  typeof value.dividend_token === "string" ? value.dividend_token.toLowerCase() : "",
                quote_symbol: typeof value.quote_symbol === "string" ? value.quote_symbol : "",
                quote_token: typeof value.quote_token === "string" ? value.quote_token.toLowerCase() : "",
                vault_address:
                  typeof value.vault_address === "string" ? value.vault_address : "",
                basket_assets: normalizeBasketAssets(value.basket_assets),
                platform:
                  typeof value.platform === "string" ? value.platform.trim().toLowerCase() : "",
                platform_bps: Number(value.platform_bps) || 0,
                creator_recv:
                  typeof value.creator_recv === "string" ? value.creator_recv.toLowerCase() : "",
                creator_recv_kind: geniusCreatorRecvKind(value),
                hook: value.mode === "hook" ? Core.normalizeFlapHook(value.hook) : null,
                fetched_at: Math.floor(value.fetchedAt / 1000),
                // 0.9.21 及以前没有 checkedAt：按 fetchedAt 算，升级后看到的旧缓存会各问一次 /modes。
                checkedAt: Number(value.checkedAt) > 0 ? Number(value.checkedAt) : value.fetchedAt
              });
              const loaded = persistentCache.get(token);
              if (loaded && typeof Core.reclassNamedTaxFund === "function") {
                Core.reclassNamedTaxFund(loaded);
              }
              if (value.platform === "geniusfun" || value.__geniusfun === true) {
                rememberGeniusFunAddr(token);
                const cached = persistentCache.get(token);
                if (cached) cached.__geniusfun = true;
              }
              const cached = persistentCache.get(token);
              if (cached) {
                const q = compactDisplaySymbol(cached.quote_symbol || "");
                const d = compactDisplaySymbol(cached.dividend_symbol || "");
                const divTok = String(cached.dividend_token || "").toLowerCase();
                const qTok = String(cached.quote_token || "").toLowerCase();
                if (q && sameSymbol(d, q) && (!divTok || divTok !== qTok)) {
                  cached.dividend_symbol = "";
                  if (sameSymbol(cached.top_payout_symbol || "", q)) {
                    cached.top_payout_symbol = "";
                  }
                }
              }
            });
            broadcastBasketAddrCache([...persistentCache.values()]);
            reconcileHostPlaceholdersWithPersistent();
          }
        } catch (error) {
          if (!String(error?.message || error).includes("Extension context invalidated")) {
            debugWarn("cache:hydrate-failed", normalizeError(error));
          }
        }
        markPersistentCacheReady();
      });
    } catch (error) {
      if (!String(error?.message || error).includes("Extension context invalidated")) {
        debugWarn("cache:hydrate-start-failed", normalizeError(error));
      }
      markPersistentCacheReady();
    }
  }

  /**
   * 0.9.10：宿主推送比 chrome.storage 先到时，modeCache 里是宿主占位（常是 ⏳ / 半截 💎），
   * 本地缓存的链上结果被挡住，刷新后已知的币又要等一次 /modes。读完缓存后按
   * applyHostFeeEntries 的同一规则把链上结果换回来：链上优先，例外是链上空 unknown 而宿主有分配、
   * 空篮子金库等宿主补篮子、只看宿主的底池平台。Genius 不动（要 /modes 拿收款人）。
   */
  function reconcileHostPlaceholdersWithPersistent() {
    let n = 0;
    modeCache.forEach((host, tok) => {
      if (!host || !host.source_host) return;
      if (isGeniusFunToken(tok) || isGeniusFeeEntry(host, tok)) return;
      if (host.__pons_v2 === true || host.__poolOnly === true) return;
      if (host.platform === "brew" || host.platform === "four_pool") return;
      if (!isPersistentCacheHit(tok)) return;
      const chain = persistentCache.get(tok);
      if (!chain || isGeniusFeeEntry(chain, tok)) return;
      const chainEmpty = chain.mode === "unknown" && hostFeeAllocationBps(chain) <= 0;
      if (chainEmpty && hostFeeAllocationBps(host) > 0) return;
      const chainBag = normalizeBasketAssets(chain.basket_assets).length;
      const hostBag = normalizeBasketAssets(host.basket_assets).length;
      if (chain.is_vault && chainBag < 2 && (host.is_stocks_vault === true || hostBag >= 2)) return;
      absorbHigherBuySellTax(chain, host);
      modeCache.set(tok, chain);
      // 仍要重试的（例如空 unknown 的快速重试）留在队列里。
      if (!tokenNeedsModesFetch(tok)) {
        requestQueue.delete(tok);
        cancelIncompleteModes(tok);
      }
      // 屏蔽（资金接收 / 金库）按链上结果重新判定。
      ingestFeeAndNotifyListHide(tok, chain);
      n += 1;
    });
    return n;
  }

  function waitForPersistentCache() {
    if (persistentCacheReady) return Promise.resolve();
    return new Promise((resolve) => persistentCacheReadyWaiters.push(resolve));
  }

  function cacheAgeMs(entry) {
    if (typeof entry.fetchedAt === "number") return entry.fetchedAt;
    if (typeof entry.fetched_at === "number") return entry.fetched_at * 1000;
    return 0;
  }

  function isPersistentCacheHit(token) {
    const entry = persistentCache.get(token);
    if (!entry) return false;
    if (!confirmedModes.has(entry.mode) || !entry.label) {
      persistentCache.delete(token);
      return false;
    }
    const ageBase = cacheAgeMs(entry);
    if (!ageBase || Date.now() - ageBase > PERSISTENT_CACHE_TTL_MS) {
      persistentCache.delete(token);
      persistCacheSoon();
      return false;
    }
    return true;
  }

  function persistConfirmedModes(entries) {
    for (const [token, entry] of entries) {
      if (!confirmedModes.has(entry.mode) || !entry.label) continue;
      if (isGeniusFeeEntry(entry, token) && isGeniusEmptyUnknown(entry)) continue;
      const fetchedAt =
        typeof entry.fetchedAt === "number" && entry.fetchedAt > 0
          ? entry.fetchedAt
          : typeof entry.fetched_at === "number" && entry.fetched_at > 0
            ? fetchedAtMs(entry)
            : Date.now();
      persistentCache.set(token, {
        mode: entry.mode,
        label: entry.label,
        title: entry.title,
        dividend_bps: entry.dividend_bps,
        market_bps: entry.market_bps,
        deflation_bps: entry.deflation_bps,
        lp_bps: entry.lp_bps,
        giggle_charity_bps: entry.giggle_charity_bps || 0,
        binance_charity_bps: entry.binance_charity_bps || 0,
        gift_bps: entry.gift_bps || 0,
        is_vault: entry.is_vault,
        buy_tax_bps: entry.buy_tax_bps,
        sell_tax_bps: entry.sell_tax_bps,
        top_segment: entry.top_segment || "unknown",
        top_payout_symbol: entry.top_payout_symbol || "",
        dividend_symbol: entry.dividend_symbol || "",
        dividend_token: entry.dividend_token || "",
        quote_symbol: entry.quote_symbol || "",
        quote_token: entry.quote_token || "",
        vault_address: entry.vault_address || "",
        basket_assets: normalizeBasketAssets(entry.basket_assets),
        platform: entry.platform || (entry.__geniusfun ? "geniusfun" : ""),
        platform_bps: entry.platform_bps || 0,
        creator_recv: entry.creator_recv || "",
        creator_recv_kind: entry.creator_recv_kind || "",
        ...(entry.mode === "hook" && entry.hook ? { hook: entry.hook } : {}),
        __geniusfun: entry.__geniusfun === true,
        fetchedAt,
        // 上次 /modes 确认的时间（软过期看它，不看 fetched_at：Worker 回的旧副本 fetched_at 可能很早）
        checkedAt: entryCheckedAtMs(entry) || fetchedAt
      });
    }
    persistCacheSoon();
  }

  /** 宿主只补了税率 / 底池名等字段的链上条目：落盘，刷新页面后不丢（以前要等下次 /modes 才顺带写）。 */
  function persistChainEntryPatch(token, entry) {
    if (!token || !entry || entry.source_host || !entry.label) return;
    if (!confirmedModes.has(entry.mode)) return;
    persistConfirmedModes([[token, entry]]);
  }

  let persistTimer = null;
  function persistCacheSoon() {
    if (persistTimer) return;
    const delay = Math.max(500, PERSIST_MIN_INTERVAL_MS - (Date.now() - lastPersistWallMs));
    persistTimer = window.setTimeout(async () => {
      persistTimer = null;
      await waitForPersistentCache();
      if (!isExtensionContextValid() || !chrome.storage?.local) return;

      const now = Date.now();
      if (now - lastPersistWallMs < PERSIST_MIN_INTERVAL_MS * 0.5) return;
      lastPersistWallMs = now;

      // LRU trim by fetchedAt before write.
      const rows = [];
      for (const [token, entry] of persistentCache.entries()) {
        if (!confirmedModes.has(entry.mode) || !entry.label) continue;
        const fetchedAt = cacheAgeMs(entry) || now;
        if (now - fetchedAt > PERSISTENT_CACHE_TTL_MS) {
          persistentCache.delete(token);
          continue;
        }
        rows.push({ token, entry, fetchedAt });
      }
      rows.sort((a, b) => b.fetchedAt - a.fetchedAt);
      while (rows.length > PERSISTENT_CACHE_MAX_ENTRIES) {
        const drop = rows.pop();
        if (drop) persistentCache.delete(drop.token);
      }

      const serialized = {};
      for (const { token, entry, fetchedAt } of rows) {
        serialized[token] = {
          mode: entry.mode,
          label: entry.label,
          title: entry.title,
          dividend_bps: entry.dividend_bps,
          market_bps: entry.market_bps,
          deflation_bps: entry.deflation_bps,
          lp_bps: entry.lp_bps,
          giggle_charity_bps: entry.giggle_charity_bps || 0,
          binance_charity_bps: entry.binance_charity_bps || 0,
          gift_bps: entry.gift_bps || 0,
          is_vault: entry.is_vault,
          buy_tax_bps: entry.buy_tax_bps,
          sell_tax_bps: entry.sell_tax_bps,
          top_segment: entry.top_segment || "unknown",
          top_payout_symbol: entry.top_payout_symbol || "",
          dividend_symbol: entry.dividend_symbol || "",
          dividend_token: entry.dividend_token || "",
          quote_symbol: entry.quote_symbol || "",
          quote_token: entry.quote_token || "",
          vault_address: entry.vault_address || "",
          basket_assets: normalizeBasketAssets(entry.basket_assets),
          platform: entry.platform || (entry.__geniusfun ? "geniusfun" : ""),
          platform_bps: entry.platform_bps || 0,
          creator_recv: entry.creator_recv || "",
          creator_recv_kind: entry.creator_recv_kind || "",
          ...(entry.mode === "hook" && entry.hook ? { hook: entry.hook } : {}),
          fetchedAt,
          checkedAt: Number(entry.checkedAt) || fetchedAt
        };
      }

      try {
        chrome.storage.local.set({ [PERSISTENT_CACHE_KEY]: serialized }, () => {
          void chrome.runtime?.lastError;
        });
      } catch {
        // Extension reloaded mid-flight.
      }
    }, delay);
  }

  // Observe documentElement (roots detach after SPA). Chart thrash is filtered below.
  // 0.4.41 GMGN: closer to 0.4.22 — no tryPaint/overlay storm on every mut.
  // 0.4.43 GMGN: records relevance + scroll cooldown (Debot path unchanged).
  const mutationObserver = new MutationObserver((records) => {
    // Before fixed GMGN surfaces mount, documentElement is discovery-only.
    // Do not run card, text, overlay, or layout probes for unrelated page churn.
    if (
      isGmgnHost() &&
      lastObserverRoots.length === 1 &&
      lastObserverRoots[0] === document.documentElement
    ) {
      if (gmgnDiscoveryMutationLooksRelevant(records)) {
        scheduleGmgnObserverRefresh(40);
        if (isGmgnTokenPage()) collectGmgnNewCardMutations(records);
      }
      return;
    }
    if (
      isDebotHost() &&
      lastObserverRoots.length === 1 &&
      lastObserverRoots[0] === document.documentElement
    ) {
      if (debotDiscoveryMutationLooksRelevant(records)) {
        scheduleDebotObserverRefresh(40);
        if (isDebotTokenPage()) collectDebotNewCardMutations(records);
      }
      return;
    }
    // These callbacks are generated in bulk while virtual lists recycle rows.
    // Exit before any route/context checks or layout reads on the scroll hot path.
    // K 线图表滚动不得冻侧栏新卡收集。
    if (!isTokenDetailRoute() && (isGmgnScrollCooling() || isDebotScrollCooling())) {
      try {
        applyCardMarksFromMutations(records);
      } catch (_mk) {
        // ignore
      }
      try {
        scrubHrefSwapBadgesFromMutations(records);
      } catch (_href) {
        // ignore
      }
      return;
    }
    if (isGmgnTrenchResizeCooling()) {
      gmgnTrenchResizeDirty = true;
      return;
    }
    if (!isTabVisible()) return;
    if (!isExtensionContextValid()) return;
    if (!isScanPageAllowed()) return;
    try {
      applyCardMarksFromMutations(records);
    } catch (_mk) {
      // ignore
    }
    try {
      scrubHrefSwapBadgesFromMutations(records);
    } catch (_href) {
      // ignore
    }
    if (!tryFinishListReturnTransition("document-mutation")) return;

    // Header badges live inside React-owned rows. Repair only when the current address row
    // or an explicitly locked header badge was replaced; unrelated chart ticks are ignored.
    if (isGmgnTokenPage() && !isNonTargetTokenPage()) {
      const token = extractTokenFromUrl();
      if (
        token &&
        !hasGmgnTokenHeaderBadge() &&
        gmgnHeaderMutationLooksRelevant(records, token)
      ) {
        scheduleGmgnHeaderRepair("document-mutation");
        scheduleGmgnObserverRefresh(40);
      }
    } else if (isDebotTokenPage() && !isNonTargetTokenPage()) {
      const token = extractTokenFromUrl();
      if (
        token &&
        !hasDebotTokenHeaderBadge() &&
        debotHeaderMutationLooksRelevant(records, token)
      ) {
        scheduleDebotHeaderRepair("document-mutation");
      }
    }
    if (isGmgnTokenPage()) collectGmgnEmbeddedDirtyCards(records);
    // Debot header only (throttled). GMGN uses progressive/click-once — not every chart mut.
    if (
      isDebotTokenPage() &&
      !isNonTargetTokenPage() &&
      extractTokenFromUrl() &&
      !hasDebotTokenHeaderBadge()
    ) {
      const now = Date.now();
      if (now - debotHeaderMutPaintAt >= 400) {
        debotHeaderMutPaintAt = now;
        try {
          tryPaintDebotTokenHeader("mutation");
        } catch (_err) {
          // ignore
        }
      }
    }

    // 新卡独立快路径：不要被首屏 hydration 静默窗挡住。
    if (isGmgnHost() && gmgnMutationLooksRelevant(records)) {
      if (collectGmgnNewCardMutations(records) > 0) return;
    }
    if (isDebotHost() && (isTrenchListPage() || isDebotTokenPage())) {
      if (collectDebotNewCardMutations(records) > 0) return;
    }

    // During SPA rebuild: mark dirty only; progressive + quiet-end handle full paint.
    if (isSpaQuiet()) {
      spaDomDirty = true;
      return;
    }
    // 刷新首屏让宿主先画；首扫已按 GMGN_FIRST_SCAN_DELAY_MS 排队。新卡收集已在上面做完。
    if (
      isGmgnHost() &&
      !isTokenDetailRoute() &&
      Date.now() - hostListBootAt < GMGN_FIRST_SCAN_DELAY_MS
    ) {
      return;
    }
    if (
      isDebotHost() &&
      isTrenchListPage() &&
      Date.now() - hostListBootAt < DEBOT_FIRST_SCAN_DELAY_MS
    ) {
      return;
    }
    // 0.4.12: non-8888/7777 token page — chart noise must not schedule scans.
    if (isNonTargetTokenPage()) return;

    // 0.4.43 GMGN: while columns scroll, let host paint; resume timer fills badges after settle.
    // 0.4.44: do NOT block during list-return soft (K→战壕 needs mutation/DOM to fill holes).
    if (isGmgnScrollCooling() && !isOverlayFast() && !isSpaListReturnSoft()) {
      return;
    }
    if (isDebotScrollCooling() && !isOverlayFast() && !isSpaListReturnSoft()) {
      return;
    }

    // 0.4.43 GMGN: ignore pure ticker / unrelated node churn.
    if (isGmgnHost()) {
      if (!gmgnMutationLooksRelevant(records)) return;
    }
    if (isDebotHost() && (isTrenchListPage() || isDebotTokenPage())) {
      if (!debotMutationLooksRelevant(records)) return;
    } else if (isDebotHost() && !debotMutationLooksRelevant(records)) {
      return;
    }

    if (mutationDebounceTimer) return;

    // Overlay: only when already known open (cached) — avoid quickHasOpenOverlay every mut on GMGN home.
    const overlayNow = overlayDetectCache.at && Date.now() - overlayDetectCache.at < 250
      ? overlayDetectCache.open
      : quickHasOpenOverlay();
    if (overlayNow && !lastOverlayOpen) {
      lastOverlayOpen = true;
      if (isGmgnHost() || isDebotHost()) {
        scheduleGmgnOverlayPaint("mutation-open", 120, true);
      } else {
        armOverlayFastScan("mutation-open");
      }
      return;
    }
    if (!overlayNow && lastOverlayOpen) {
      lastOverlayOpen = false;
      overlayFastUntil = 0;
      try {
        clearSearchOverlayHidesIfAny();
      } catch (_clrOv) {
        // ignore
      }
      if (isGmgnHost() || isDebotHost()) {
        cancelGmgnOverlayPaint();
        if (isGmgnHost() && gmgnEmbeddedDirtyCards.size > 0) scheduleGmgnEmbeddedDirtyPass();
        if (isDebotHost()) {
          scanRootsCache = { at: 0, roots: [] };
          try {
            ensureDocumentObserver();
          } catch (_rebind) {
            // ignore
          }
        }
      }
    }

    if (overlayNow) {
      if (isGmgnHost() || isDebotHost()) {
        scheduleGmgnOverlayPaint("mutation-update", 180, false);
        return;
      }
      mutationDebounceTimer = window.setTimeout(() => {
        mutationDebounceTimer = null;
        if (!isTabVisible() || !isExtensionContextValid()) return;
        if (!quickHasOpenOverlay()) return;
        try {
          fastPaintOverlayFromCache();
        } catch (_err) {
          // ignore
        }
        scheduleScan(0, {
          force: true,
          light: true,
          immediate: true,
          bypassForceGap: true
        });
      }, MUTATION_SCAN_DEBOUNCE_HOME_OVERLAY_MS);
      return;
    }

    // Token settled: light scan. GMGN/Debot K 线图表 mutation 不扫；侧栏走 dirty/停滚补绘.
    if (isTokenPageSettledWithBadge()) {
      if (
        (isGmgnHost() && isGmgnTokenPage()) ||
        (isDebotHost() && isDebotTokenPage())
      ) {
        return;
      }
      const debounceMs = MUTATION_SCAN_DEBOUNCE_TOKEN_LIGHT_MS;
      mutationDebounceTimer = window.setTimeout(() => {
        mutationDebounceTimer = null;
        if (!isTabVisible() || !isExtensionContextValid()) return;
        if (isSpaQuiet() || isNonTargetTokenPage()) return;
        scheduleScan(0, { force: true, light: true, immediate: false });
      }, debounceMs);
      return;
    }

    // Unsettled / list: longer debounce on GMGN list thrash.
    const tokenUnsettled =
      (isDebotTokenPage() && extractTokenFromUrl() && !hasDebotTokenHeaderBadge()) ||
      (isGmgnTokenPage() && extractTokenFromUrl() && !hasGmgnTokenHeaderBadge());
    const debounceMs = tokenUnsettled
      ? 800
      : isTokenDetailRoute()
        ? MUTATION_SCAN_DEBOUNCE_TOKEN_LOADING_MS
        : isGmgnHost() || (isDebotHost() && isTrenchListPage())
          ? gmgnMutationDebounceMs()
          : MUTATION_SCAN_DEBOUNCE_MS;
    mutationDebounceTimer = window.setTimeout(() => {
      mutationDebounceTimer = null;
      if (!isTabVisible()) return;
      if (isSpaQuiet()) {
        spaDomDirty = true;
        return;
      }
      if (isNonTargetTokenPage()) return;
      // Scroll may have started during debounce window (list-return soft still runs).
      if (isGmgnScrollCooling() && !isOverlayFast() && !isSpaListReturnSoft()) return;
      if (isDebotScrollCooling() && !isOverlayFast() && !isSpaListReturnSoft()) return;
      if (isTokenPageSettledWithBadge()) {
        // 0.5.2: settled K-line still needs light/non-force scan so left 战壕 keeps badges
        // (was full skip on GMGN token → multi-panel left column starved).
        if (isGmgnHost() && isGmgnTokenPage()) {
          pendingLightScan = false;
          scheduleScan(0, { force: false, immediate: false, light: false });
          return;
        }
        scheduleScan(0, { force: true, light: true });
        return;
      }
      if (isDebotTokenPage()) {
        tryPaintDebotTokenHeader("mutation-scan");
        if (!hasDebotTokenHeaderBadge()) maybeScheduleDebotHeaderFullScan("mutation-scan");
        return;
      }
      if (isGmgnTokenPage()) {
        // 0.5.2: header paint + side 战壕 scan (was header-only return → left column never filled).
        tryPaintGmgnTokenHeader("mutation-scan");
        pendingLightScan = false;
        scheduleScan(0, { force: false, immediate: false, light: false });
        return;
      }
      // 0.4.42 / 0.4.22: GMGN list mutations use NON-force scan (SCAN_INTERVAL 900ms gate).
      // force:true every mut was continuous jank while virtual list thrash.
      pendingLightScan = false;
      if (isGmgnHost()) {
        scheduleScan(0, { force: false, immediate: false, light: false });
      } else {
        scheduleScan(0, { force: false, immediate: false, light: false });
      }
    }, debounceMs);
  });

  function rebindMutationObserver() {
    // 0.4.8: always documentElement — scoped roots detach after SPA and go silent.
    ensureDocumentObserver();
  }

  try {
    ensureDocumentObserver();
    // 0.4.42 / 0.8.63: delay root probe so first paint of host is not competing.
    if (!isGmgnHost() && !isDebotHost()) getScanRoots(true);
  } catch (_err) {
    ensureDocumentObserver();
  }

  // 0.4.5: do NOT full-scan on every scroll (was main jank vs 0.3.4).
  // Virtual-list hosts: passive scroll/wheel marks cooldown; one resume scan after settle.
  if (isGmgnHost()) {
    document.addEventListener("pointerdown", beginGmgnTrenchResize, true);
    document.addEventListener("mousedown", beginGmgnTrenchResize, true);
    window.addEventListener("pointerup", finishGmgnTrenchResize, true);
    window.addEventListener("pointercancel", finishGmgnTrenchResize, true);
    window.addEventListener("mouseup", finishGmgnTrenchResize, true);
    window.addEventListener("blur", finishGmgnTrenchResize, true);
  }

  if (isGmgnHost() || isDebotHost()) {
    const onListScroll = (event) => {
      try {
        if (isGmgnHost()) noteGmgnScrollActivity(event.target);
        else noteDebotScrollActivity(event.target);
      } catch (_err) {
        // ignore
      }
    };
    window.addEventListener("scroll", onListScroll, { passive: true, capture: true });
  }

  // GMGN search/tabs can mount outside the observed trench roots. Refresh the
  // fixed-surface registry on user interaction instead of keeping a document-wide
  // mutation observer alive for chart/ticker churn.
  if (isGmgnHost()) {
    document.addEventListener("click", () => scheduleGmgnObserverRefresh(60), true);
    document.addEventListener(
      "focusin",
      (event) => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
          scheduleGmgnObserverRefresh(20);
        }
      },
      true
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "/" || (event.ctrlKey && event.key.toLowerCase() === "k")) {
          scheduleGmgnObserverRefresh(60);
        }
      },
      true
    );
  }

  window.addEventListener(
    "hashchange",
    () => {
      onSpaRouteChange("hashchange");
    },
    { passive: true }
  );
  window.addEventListener("popstate", () => {
    onSpaRouteChange("popstate");
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenSinceMs = Date.now();
      return;
    }
    onTabResume("visibilitychange");
  });
  window.addEventListener("pageshow", (event) => {
    // bfcache restore or normal show
    if (document.visibilityState === "visible") {
      onTabResume(event.persisted ? "pageshow-bfcache" : "pageshow");
    }
  });
  // focus alone (popup / DevTools) must not remount — onTabResume short-circuits focus.
  window.addEventListener("focus", () => onTabResume("focus"));
  // Page Lifecycle API (Chrome): freeze/resume while backgrounded.
  document.addEventListener("freeze", () => {
    hiddenSinceMs = Date.now();
  });
  document.addEventListener("resume", () => {
    onTabResume("document-resume");
  });
  // Chromium: tab discarded for memory then restored — same as long background freeze.
  if ("wasDiscarded" in document && document.wasDiscarded) {
    hardResetPipeline("init-was-discarded");
  }

  // 0.5.8: GMGN token page — early header paint + scan (cache may land via markPersistentCacheReady).
  // Full-width/list still uses longer delay to avoid host hydration contention.
  if (isGmgnHost()) {
    if (isGmgnTokenPage()) {
      scheduleScan(80, { force: true, immediate: false });
      window.setTimeout(() => {
        try {
          tryPaintGmgnTokenHeader("boot-0");
        } catch (_err) {
          // ignore
        }
        kickEmbeddedTrenchBadges("boot-trench-0");
      }, 0);
      [80, 200, 600, 1200].forEach((ms) => {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible() || !isGmgnTokenPage()) return;
          try {
            tryPaintGmgnTokenHeader(`boot-${ms}`);
          } catch (_hdr) {
            // ignore
          }
          kickEmbeddedTrenchBadges(`boot-trench-${ms}`);
        }, ms);
      });
    } else {
      scheduleScan(GMGN_FIRST_SCAN_DELAY_MS, { force: false, immediate: false });
    }
  } else {
    scheduleScan(100, { force: true, immediate: true });
    if (isDebotTokenPage()) {
      [0, 80, 200].forEach((ms) => {
        window.setTimeout(() => {
          if (!isExtensionContextValid() || !isTabVisible() || !isDebotTokenPage()) return;
          kickEmbeddedTrenchBadges(`boot-trench-${ms}`);
        }, ms);
      });
    }
  }
})();
