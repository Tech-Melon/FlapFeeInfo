/**
 * PAGE main world · document_start（早于页面脚本）
 *
 * 通道分流（0.8.206）：
 *   · SharedWorker 只钩该 worker 的 port（过滤也绑这一条，不改 MessagePort/JSON.parse/WS 原型）
 *   · MAIN_THREAD 才装 JSON.parse + 列表 WS
 *   · SOL / 非税币页不装过滤钩子
 *   · 禁止改 Object.prototype（0.8.123 挂 onmessage 导致 GMGN 打不开）
 * ★ 链+平台 host-fee：BSC Flap/Four 尾号、BSC geniusfun、RH pons_v2、
 *   brew（GMGN 宿主，不打 /modes）、Four 已迁移 4444（只画底池）
 */
(() => {
  const HOOK_VER = 297;
  // 0.9.11：GMGN 新构建没有 data-sentry-*，卡片认 data-testid="trench-token-card"。
  const GMGN_TOKEN_ITEM_SEL =
    '[data-sentry-source-file="TokenItem.tsx"], [data-testid="trench-token-card"]';
  // fee-core.js 必须先于本文件进 MAIN world（manifest 与所有兜底注入都按此顺序）。
  const Core = window.__flapFeeCore;
  if (!Core) return;
  /** @type {""|"shared-worker"|"main-thread"} */
  let gmgnLiveTransport = "";
  let gmgnFiberNoted = false;
  let jsonParseHookTimer = 0;
  let taxRecvMainThreadTimer = 0;
  let taxRecvWantMainThreadHooks = false;
  /** 钩子安装前的原生 parse；内部 clone 禁止走已包装的 JSON.parse。 */
  const NATIVE_JSON_PARSE = JSON.parse.bind(JSON);
  try {
    if (window.__flapFeeInfoPageHook === HOOK_VER) return;
    window.__flapFeeInfoPageHook = HOOK_VER;
    if (document.documentElement) {
      document.documentElement.setAttribute("data-flap-page-hook-ver", String(HOOK_VER));
    }
  } catch (_bootMark) {
    // ignore
  }
  try {
    uninstallMainThreadProtoTap();
  } catch (_undo123) {
    // ignore
  }
  /** 仅当列表过滤开启时，由插件临时写入，关闭时清理 */
  const OWNED_DISABLE_SW = "flapFeeInfo.ownedDisableShareWorker";
  const PREFS_ATTR = "data-flap-tax-recv";
  const LS_KEY = "flapFeeInfo.taxRecvHide.v1";
  const SUFFIX_ATTR = "data-flap-suffix-hide";
  const SUFFIX_LS_KEY = "flapFeeInfo.suffixHide.v1";
  const VAULT_HIDE_ATTR = "data-flap-vault-hide";
  const VAULT_HIDE_LS_KEY = "flapFeeInfo.vaultHide.v1";
  const SUFFIX_MAX_RULES = 24;
  /** Flap 8888/7777 + Four.meme ffff；Genius.fun 6666 另走后缀（fee-core 单一来源） */
  const TARGET_TOKEN_RE = Core.TARGET_TOKEN_RE;
  const {
    ratioToBps,
    pctToBps,
    compactBasketSymbol,
    compactStemSymbol,
    sameSymbol,
    basketSymbolMatchesDom,
    normalizeCardMarkHandle,
    isGeniusFunSuffix,
    isFourPoolSuffix,
    isFlapCas20Addr,
    dedupeBasketAssets,
    basketSymbolsReady,
    basketLikelyTruncated,
    isSingleAssetStockVault,
    mergeBasketWithTaxDomSymbols
  } = Core;
  /**
   * 新创建保留池（仅过滤开启时）：
   * - 宿主 API 常在 ~2 分钟后把币移出 new_creation。
   * - 本池记住已见过的非屏蔽行：最多保留 NC_KEEP_MAX_AGE_MS，展示上限 NC_KEEP_MAX_CARDS。
   * - 满卡时优先保留更新鲜的（按 lastSeen）；超时一律丢弃。不再无限垫 1h 旧币。
   */
  const NC_KEEP_MAX_AGE_MS = 10 * 60 * 1000;
  const NC_KEEP_MAX_CARDS = 40;
  /** GMGN 战壕「新创建」时间筛选（毫秒）；0 = 未检测到，用默认 10min */
  let gmgnNewCreationMaxAgeMs = 0;

  /**
   * @type {Map<string, { item: object, firstSeen: number, lastSeen: number, kind: string }>}
   */
  const ncKeepPool = new Map();
  /** 已判定应屏蔽的 CA：后续无 s_tal 的 PATCH 也删，且 keep-pool 不得回填 */
  const hideAddrSet = new Set();
  /**
   * pumpRank 新创建双影子（js-mcp 0.8.104）：
   * Worker 的 PATCH 下标相对「未过滤」order；宿主 apply 是截尾 + replaces。
   * 不能只丢本帧 replace / 减 targetLen（会砍队尾、中间 👨‍🍳🎁 留着）。
   * ncServer = Worker 未过滤；发给宿主的帧按 ncHost 重写。
   */
  const ncServer = {
    order: /** @type {string[]} */ [],
    map: /** @type {Map<string, object>} */ new Map(),
    lastSeq: -1,
    ready: false,
    awaitingFullAt: 0
  };
  const ncHost = {
    order: /** @type {string[]} */ [],
    lastSeq: -1,
    ready: false
  };
  const ncRewrittenFrames = new WeakSet();
  /** SPA 重挂后宿主先吃未过滤 order；js-mcp：一次性 reseat 打在旧树上，随后心跳截尾漏 🎁。 */
  let ncReseatUntil = 0;
  const NC_RESEAT_MS = 8000;

  function markNcReseat() {
    ncReseatUntil = Date.now() + NC_RESEAT_MS;
  }

  function shouldNcReseat() {
    return ncReseatUntil > 0 && Date.now() < ncReseatUntil;
  }

  function resetNcPumpShadows() {
    ncReseatUntil = 0;
    ncServer.order = [];
    ncServer.map = new Map();
    ncServer.lastSeq = -1;
    ncServer.ready = false;
    ncServer.awaitingFullAt = 0;
    ncHost.order = [];
    ncHost.lastSeq = -1;
    ncHost.ready = false;
  }

  const NativeWebSocket = window.WebSocket;
  const NativeSharedWorker = window.SharedWorker;
  // 其它扩展（如盯盘伴侣）可能在本脚本顶层之后、本脚本装钩子之前包装 SharedWorker。
  // 首次装钩子时再取当前构造函数，链式调用而不是绕过它们；本脚本自己的两个包装共用同一个基底，互不嵌套。
  let baseSharedWorker = null;
  function getBaseSharedWorker() {
    if (!baseSharedWorker) {
      const current = window.SharedWorker;
      const ownWrapper = current && (current.__flapFeeHostFeeSw || current.__flapFeeTaxRecv);
      baseSharedWorker = typeof current === "function" && !ownWrapper ? current : NativeSharedWorker;
    }
    return baseSharedWorker;
  }
  const NativeMessagePortOnmessage = Object.getOwnPropertyDescriptor(
    MessagePort.prototype,
    "onmessage"
  );
  const NativeMessagePortAdd = MessagePort.prototype.addEventListener;
  const NativeMessagePortRm = MessagePort.prototype.removeEventListener;
  const NativeMessagePortStart = MessagePort.prototype.start;
  const NativeWebSocketOnmessage = Object.getOwnPropertyDescriptor(
    NativeWebSocket.prototype,
    "onmessage"
  );
  const NativeWebSocketAdd = NativeWebSocket.prototype.addEventListener;
  const NativeWebSocketRm = NativeWebSocket.prototype.removeEventListener;

  function writeGmgnTransportAttr() {
    try {
      const parts = [];
      if (gmgnLiveTransport) parts.push(gmgnLiveTransport);
      if (gmgnFiberNoted) parts.push("fiber");
      const el = document.documentElement;
      if (!el) return;
      // 同值 setAttribute 也会叫醒整页的 MutationObserver。
      const next = parts.join(",");
      const prev = el.getAttribute("data-flap-gmgn-transport");
      if (next && prev !== next) el.setAttribute("data-flap-gmgn-transport", next);
      else if (!next && prev != null) el.removeAttribute("data-flap-gmgn-transport");
    } catch (_tr) {
      // ignore
    }
  }

  function noteGmgnTransport(kind) {
    const k = String(kind || "").trim();
    if (!k) return;
    if (k === "fiber") {
      gmgnFiberNoted = true;
      writeGmgnTransportAttr();
      return;
    }
    if (k === "shared-worker") {
      gmgnLiveTransport = "shared-worker";
      if (jsonParseHookTimer) {
        window.clearTimeout(jsonParseHookTimer);
        jsonParseHookTimer = 0;
      }
      if (taxRecvMainThreadTimer) {
        window.clearTimeout(taxRecvMainThreadTimer);
        taxRecvMainThreadTimer = 0;
      }
      try {
        unwrapJsonParseTaxRecvHook();
      } catch (_un1) {
        // ignore
      }
      try {
        unwrapJsonParseHostFeeHook();
      } catch (_un2) {
        // ignore
      }
      // 拆了 JSON.parse 钩子就要清标记：GMGN 重建 Worker 后又降级时才能重新装上。
      try {
        window.__flapFeeTaxRecvMainThread = 0;
      } catch (_mtf) {
        // ignore
      }
      writeGmgnTransportAttr();
      return;
    }
    // GMGN 运行中降级（js-mcp 2026-11-24，_app WorkerClient.onDegraded）：心跳每 3s 一次，
    // 超时扣 20 分、≤30 分（约 4 次没心跳）先 workerReBuild(2s)，失败就 changeMode(MAIN_THREAD)，
    // 之后列表 WS（ws.gmgn.ai/trs_ws）改在页面里开。卡顿 / 后台节流 / 多开的电脑常见。
    // 旧逻辑把 shared-worker 当终态，降级后 JSON.parse 钩子已被拆、不再装，过滤和宿主数据全失效。
    if (k === "main-thread-ws") {
      if (gmgnLiveTransport === "main-thread") return;
      const wasShared = gmgnLiveTransport === "shared-worker";
      gmgnLiveTransport = "main-thread";
      try {
        if (wasShared) window.__flapFeeGmgnDegradedAt = Date.now();
      } catch (_dg) {
        // ignore
      }
      writeGmgnTransportAttr();
      installMainThreadTaps();
      return;
    }
    if (
      k === "main-thread-flag" ||
      k === "main-thread-ua" ||
      k === "main-thread-timeout"
    ) {
      if (gmgnLiveTransport === "shared-worker") return;
      gmgnLiveTransport = "main-thread";
      writeGmgnTransportAttr();
      installMainThreadTaps();
    }
  }

  /** MAIN_THREAD：宿主数据走 JSON.parse 钩子；开了过滤再装过滤钩子（同一个 JSON.parse 包装里也收宿主数据）。 */
  function installMainThreadTaps() {
    if (!isFeePageContext()) return;
    try {
      ensureJsonParseHostFeeHook();
    } catch (_jp) {
      // ignore
    }
    if (!anyFilterEnabled()) return;
    taxRecvWantMainThreadHooks = true;
    try {
      installTaxRecvNetworkHooks();
    } catch (_mt) {
      // ignore
    }
  }

  function noteDebotTransport(kind) {
    const k = String(kind || "").trim();
    if (!k) return;
    try {
      const el = document.documentElement;
      const prev = String(el.getAttribute("data-flap-debot-transport") || "");
      const set = new Set(prev.split(/[,\s]+/).filter(Boolean));
      // 每条推送都会进来；同值 setAttribute 也会叫醒整页的 MutationObserver。
      if (set.has(k)) return;
      set.add(k);
      el.setAttribute("data-flap-debot-transport", Array.from(set).sort().join(","));
    } catch (_tr) {
      // ignore
    }
  }

  /** GMGN 战壕 WS 只在 MAIN_THREAD 模式下由页面自己开；SharedWorker 模式开在 Worker 里。 */
  function isGmgnTrenchPageWsUrl(url) {
    return /\/\/ws\.gmgn\.ai\/trs_ws/i.test(String(url || ""));
  }

  function shouldHookWsUrl(url) {
    const u = String(url || "");
    if (!u || !/wss?:\/\//i.test(u)) return false;
    if (/latency|rtt|health|speed-test|sub-tx-hash|helius|rpc|kline|candle|trade/i.test(u)) {
      return false;
    }
    if (/portal-ws/i.test(u) && /debot\.ai|gungnir/i.test(u)) return true;
    if (/sgws\.debot\.ai/i.test(u)) return true;
    // SharedWorker 已接管列表时，页面 WS 是行情/成交，不要逐帧 ingest。
    if (gmgnLiveTransport === "shared-worker") return false;
    if (/gmgn\.ai|wenmoon\.cc/i.test(u) && /socket\.io|trench|rank|pump/i.test(u)) {
      return true;
    }
    return false;
  }

  function sharedWorkerUrlLooksUseful(scriptURL) {
    const u = String(scriptURL || "");
    return (
      /\/workers\/gmgn/i.test(u) ||
      /\/_next\/static\/workers\/gmgn/i.test(u) ||
      /sharedSocketWorker/i.test(u) ||
      /portal-ws/i.test(u)
    );
  }
  const TAX_RECV_ALLOW_MAX = 24;
  let taxRecvPrefs = { enabled: false, thresholdPct: 100, allow: [], hideGenius: false };
  let taxRecvEnabled = false;
  let taxRecvAllow = new Set();
  /** @type {{ enabled: boolean, rules: Array<{suffix:string, enabled:boolean}> }} */
  let suffixHidePrefs = { enabled: false, rules: [] };
  let suffixHideEnabled = false;
  /** @type {{ enabled: boolean, hideTaxVault: boolean, hideStockVault: boolean, hideGenius: boolean, keepPureTaxVault: boolean }} */
  let vaultHidePrefs = {
    enabled: false,
    hideTaxVault: false,
    hideStockVault: false,
    hideGenius: false,
    keepPureTaxVault: false,
    hideVaultToWallet: false
  };
  let vaultHideEnabled = false;

  let lastGmgnTrench = null;
  /** @type {string[]} */
  let lastDebotRanksUrls = [];

  function gmgnItemAgeMs(item) {
    if (!item || typeof item !== "object") return null;
    const raw =
      item.open_timestamp ??
      item.create_time ??
      item.created_at ??
      item.t ??
      item.f?.t ??
      item.f?.open_timestamp;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    const ms = n < 1e12 ? n * 1000 : n;
    return Math.max(0, Date.now() - ms);
  }

  /**
   * 从 GMGN trenches_rank POST body 推断「新创建」最大币龄（与用户 UI 1m/3m 对齐）。
   * @returns {number|null} ms
   */
  function parseGmgnNewCreationMaxAgeMs(bodyRaw) {
    if (!bodyRaw) return null;
    try {
      const body = typeof bodyRaw === "string" ? JSON.parse(bodyRaw) : bodyRaw;
      if (!body || typeof body !== "object") return null;
      const directMin = Number(
        body.max_create_age_minutes ??
          body.create_age_minutes ??
          body.nc_age_minutes ??
          body.new_creation_age_minutes
      );
      if (Number.isFinite(directMin) && directMin > 0) {
        return Math.round(directMin * 60 * 1000);
      }
      const directSec = Number(
        body.max_create_age_sec ??
          body.max_age_sec ??
          body.age_sec ??
          body.max_open_age ??
          body.open_age
      );
      if (Number.isFinite(directSec) && directSec > 0) {
        return Math.round(directSec * 1000);
      }
      const minTs = Number(
        body.open_timestamp_from ??
          body.min_open_timestamp ??
          body.open_timestamp_gte ??
          body.from_open_timestamp
      );
      if (Number.isFinite(minTs) && minTs > 0) {
        const ms = minTs < 1e12 ? minTs * 1000 : minTs;
        return Math.max(60 * 1000, Date.now() - ms);
      }
      const filters = []
        .concat(body.filters, body.filter, body.new_creation_filters)
        .flat()
        .filter(Boolean);
      for (let i = 0; i < filters.length; i++) {
        const s = String(filters[i]).toLowerCase();
        let m = s.match(/(\d+)\s*m(?:in(?:ute)?s?)?/);
        if (m) return Number(m[1]) * 60 * 1000;
        m = s.match(/(\d+)\s*s(?:ec(?:onds?)?)?/);
        if (m) return Number(m[1]) * 1000;
        if (s === "1m" || s.includes("created_1m") || s.includes("1_min")) {
          return 60 * 1000;
        }
        if (s.includes("3m") || s.includes("3_min")) return 3 * 60 * 1000;
        if (s.includes("5m") || s.includes("5_min")) return 5 * 60 * 1000;
      }
      const dur = body.duration || body.new_creation_duration || body.age_filter;
      if (dur && typeof dur === "object") {
        const mins = Number(dur.minutes ?? dur.min ?? dur.m);
        if (Number.isFinite(mins) && mins > 0) return mins * 60 * 1000;
        const sec = Number(dur.seconds ?? dur.sec ?? dur.s);
        if (Number.isFinite(sec) && sec > 0) return sec * 1000;
      }
    } catch (_e) {
      return null;
    }
    return null;
  }

  function rememberGmgnTrenchRequest(bodyRaw) {
    const cap = parseGmgnNewCreationMaxAgeMs(bodyRaw);
    if (cap != null && cap > 0) {
      gmgnNewCreationMaxAgeMs = cap;
      try {
        window.__flapFeeGmgnNcAgeMs = cap;
      } catch (_w) {
        // ignore
      }
    }
  }

  /** 保留池有效时长：min(插件 10min, GMGN 用户时间筛选) */
  function getNcKeepMaxAgeMs() {
    if (gmgnNewCreationMaxAgeMs > 0) {
      return Math.min(NC_KEEP_MAX_AGE_MS, gmgnNewCreationMaxAgeMs);
    }
    return NC_KEEP_MAX_AGE_MS;
  }

  function itemWithinNcKeepAge(item) {
    const maxAge = getNcKeepMaxAgeMs();
    const age = gmgnItemAgeMs(item);
    if (age == null) return true;
    return age <= maxAge;
  }

  // ---------- prefs ----------
  function clampTaxRecvThreshold(raw) {
    const thr = Number(raw);
    if (!Number.isFinite(thr)) return 100;
    return Math.max(0, Math.min(100, Math.round(thr)));
  }

  /** 阈值 0 = 严格 >0%（有 dev 份额就挡）；>0 的阈值仍按 ≥ 比较。 */
  function hostFeeEntryShouldHide(entry) {
    if (!entry || !anyFilterEnabled()) return false;
    const addr = String(entry.address || "").toLowerCase();
    if (shouldHideByCustomSuffix(addr)) return true;
    if (entry.__geniusfun === true) {
      if (vaultHideEnabled && vaultHidePrefs.hideGenius === true) return true;
      if (!taxRecvEnabled || taxRecvPrefs.hideGenius !== true) return false;
      if (entry.is_vault === true || entry.is_stocks_vault === true) return false;
      return hostFeeChefHidden(entry);
    }
    if (vaultHideEnabled) {
      if (
        entry.vault_to_wallet === true &&
        entry.is_vault === true &&
        entry.is_stocks_vault !== true &&
        vaultHidePrefs.hideVaultToWallet === true
      ) {
        return true;
      }
      if (entry.is_stocks_vault === true && vaultHidePrefs.hideStockVault === true) {
        return true;
      }
      if (
        entry.is_vault === true &&
        entry.is_stocks_vault !== true &&
        vaultHidePrefs.hideTaxVault === true &&
        !(vaultHidePrefs.keepPureTaxVault === true && Core.feeEntryIsPureVault(entry))
      ) {
        return true;
      }
    }
    if (!taxRecvEnabled) return false;
    if (entry.is_vault === true || entry.is_stocks_vault === true) return false;
    return hostFeeChefHidden(entry);
  }

  function hostFeeRecvAddrs(entry) {
    if (!entry || typeof entry !== "object") return [];
    if (Array.isArray(entry.recv_addrs) && entry.recv_addrs.length) return entry.recv_addrs;
    if (entry.vault_address) return [entry.vault_address];
    return [];
  }

  /** 只豁免资金接收（👨‍🍳）。尾号 / 金库在调用前已经 return。 */
  function hostFeeChefHidden(entry) {
    const pct = (Number(entry.market_bps) || 0) / 100;
    if (!(pct > 0)) return false;
    if (isTaxRecvAllowlisted(hostFeeRecvAddrs(entry))) return false;
    return exceedsTaxRecvThreshold(pct, taxRecvPrefs.thresholdPct);
  }

  function exceedsTaxRecvThreshold(pct, thr) {
    if (!Number.isFinite(pct) || pct <= 0) return false;
    const t = Number(thr);
    const threshold = Number.isFinite(t) ? t : 100;
    if (threshold <= 0) return true;
    return pct + 1e-9 >= threshold;
  }

  function normalizeEvmAddress(raw) {
    const s = String(raw || "").trim().toLowerCase();
    const m = s.match(/0x[a-f0-9]{40}/);
    if (m) return m[0];
    const hex = s.replace(/^0x/, "").replace(/[^a-f0-9]/g, "");
    if (hex.length === 40) return `0x${hex}`;
    return "";
  }

  function normalizeTaxRecvAllow(list) {
    const out = [];
    const seen = new Set();
    const arr = Array.isArray(list) ? list : [];
    for (let i = 0; i < arr.length && out.length < TAX_RECV_ALLOW_MAX; i += 1) {
      const raw = arr[i];
      const address = normalizeEvmAddress(raw && (raw.address || raw.addr || raw));
      if (!address || seen.has(address)) continue;
      seen.add(address);
      const item = {
        address,
        enabled: !raw || raw.enabled !== false
      };
      const note = String(raw && typeof raw === "object" ? raw.note || "" : "")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, 32);
      if (note) item.note = note;
      out.push(item);
    }
    return out;
  }

  function rebuildTaxRecvAllowSet() {
    taxRecvAllow = new Set();
    const list = taxRecvPrefs.allow || [];
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (r && r.enabled !== false && r.address) taxRecvAllow.add(r.address);
    }
  }

  function isTaxRecvAllowlisted(addrs) {
    return Core.taxRecvAllowHit(taxRecvAllow, addrs);
  }

  function gmgnRecvAddresses(item, tal) {
    return Core.taxRecvAddresses(item, tal);
  }

  function taxRecvAllowSig() {
    const list = taxRecvPrefs.allow || [];
    const parts = [];
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (r && r.enabled !== false && r.address) parts.push(r.address);
    }
    parts.sort();
    return parts.join(",");
  }

  function applyPrefsObject(p) {
    if (!p || typeof p !== "object") return;
    taxRecvPrefs = {
      enabled: p.enabled === true,
      thresholdPct: clampTaxRecvThreshold(p.thresholdPct),
      allow: normalizeTaxRecvAllow(p.allow),
      hideGenius: p.hideGenius === true
    };
    taxRecvEnabled = taxRecvPrefs.enabled === true;
    rebuildTaxRecvAllowSet();
  }

  function applySuffixHideObject(p) {
    const out = { enabled: false, rules: [] };
    if (!p || typeof p !== "object") {
      suffixHidePrefs = out;
      suffixHideEnabled = false;
      return;
    }
    out.enabled = p.enabled === true;
    const list = Array.isArray(p.rules) ? p.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < SUFFIX_MAX_RULES; i++) {
      const raw = list[i];
      let suffix = String(raw?.suffix || "")
        .trim()
        .toLowerCase()
        .replace(/^0x/, "")
        .replace(/[^a-f0-9]/g, "")
        .slice(0, 12);
      if (!suffix || seen.has(suffix)) continue;
      seen.add(suffix);
      out.rules.push({
        suffix,
        enabled: raw?.enabled !== false
      });
    }
    suffixHidePrefs = out;
    suffixHideEnabled =
      out.enabled === true && out.rules.some((r) => r && r.enabled !== false && r.suffix);
  }

  function readPrefsSync() {
    try {
      let raw =
        (document.documentElement && document.documentElement.getAttribute(PREFS_ATTR)) ||
        "";
      if (!raw) {
        try {
          raw = localStorage.getItem(LS_KEY) || "";
        } catch (_ls) {
          raw = "";
        }
      }
      if (raw) applyPrefsObject(JSON.parse(raw));
    } catch (_e) {
      // ignore
    }
    try {
      let sraw =
        (document.documentElement && document.documentElement.getAttribute(SUFFIX_ATTR)) ||
        "";
      if (!sraw) {
        try {
          sraw = localStorage.getItem(SUFFIX_LS_KEY) || "";
        } catch (_ls2) {
          sraw = "";
        }
      }
      if (sraw) applySuffixHideObject(JSON.parse(sraw));
    } catch (_e2) {
      // ignore
    }
    try {
      let vraw =
        (document.documentElement && document.documentElement.getAttribute(VAULT_HIDE_ATTR)) ||
        "";
      if (!vraw) {
        try {
          vraw = localStorage.getItem(VAULT_HIDE_LS_KEY) || "";
        } catch (_ls3) {
          vraw = "";
        }
      }
      if (vraw) applyVaultHideObject(JSON.parse(vraw));
    } catch (_e3) {
      // ignore
    }
  }

  let lastAttrSyncAt = 0;

  let gmgnSelectedChainsCache = { at: 0, href: "", list: null };

  function gmgnSelectedChains() {
    const href = String(location.href || "");
    const now = Date.now();
    if (
      gmgnSelectedChainsCache.list &&
      gmgnSelectedChainsCache.href === href &&
      now - gmgnSelectedChainsCache.at < 400
    ) {
      return gmgnSelectedChainsCache.list;
    }
    let list = [];
    try {
      const q = String(new URL(href).searchParams.get("chain") || "").toLowerCase();
      if (q) list = q.split(/[,|]/).map((s) => s.trim()).filter(Boolean);
    } catch (_url) {
      // ignore
    }
    const urlIsConcrete =
      list.length >= 1 &&
      list.every((c) => c !== "all" && c !== "multi");
    // URL ?chain=sol 就是当前页；不要被混选 localStorage 里的 bsc 盖成税币页。
    if (!urlIsConcrete) {
      try {
        const raw = localStorage.getItem("chain-multi-select");
        if (raw) {
          const g = JSON.parse(raw)?.selections?.global;
          if (Array.isArray(g) && g.length) {
            list = g.map((s) => String(s || "").toLowerCase()).filter(Boolean);
          }
        }
      } catch (_ls) {
        // ignore
      }
    }
    gmgnSelectedChainsCache = { at: now, href, list };
    return list;
  }

  /**
   * 仅 BSC 过滤列表/WS.
   * - GMGN: ?chain=bsc | 混选含 bsc | /bsc/token/…
   * - Debot 双站 debot.ai / gungnir.bot: /meme?chain=bsc | /token/bsc/…
   * - robinhood / sol 等：完全不碰
   */
  function isBscPageContext() {
    try {
      const u = new URL(location.href);
      const q = String(u.searchParams.get("chain") || "").toLowerCase();
      const path = String(u.pathname || "");
      // GMGN / Debot K 线路径优先
      if (/^\/bsc(\/|$)/i.test(path) || /\/bsc\/token\//i.test(path)) return true;
      if (/\/token\/bsc(?:\/|$)/i.test(path)) return true;
      if (
        /^\/(sol|eth|base|tron|monad|blast)(\/|$)/i.test(path) &&
        !/\/bsc\/token\//i.test(path)
      ) {
        return false;
      }
      const selected = gmgnSelectedChains();
      if (selected.indexOf("bsc") !== -1) return true;
      if (q === "bsc") return true;
      // all/multi = 融合战壕：页级仍处理，行上 row.chain / /token/bsc 再筛
      if (q && q !== "all" && q !== "multi" && selected.length <= 1) return false;
      if (/\/token\/[a-z0-9_-]+(?:\/|$)/i.test(path) && !/\/token\/bsc(?:\/|$)/i.test(path)) {
        return false;
      }
      const host = String(u.hostname || "").toLowerCase();
      // Debot/Gungnir 战壕 /meme 无 chain 时默认 BSC。GMGN 首页常是 SOL，不再默认 BSC。
      if (host.endsWith("debot.ai") || host.endsWith("gungnir.bot")) {
        if (path === "/" || path === "" || /^\/meme/i.test(path)) return true;
      }
      return false;
    } catch (_e) {
      return false;
    }
  }

  /** GMGN Robinhood：host-fee / 卡片标记要跑；列表过滤（资金接收/尾号）仍只认 BSC。 */
  function isRobinhoodPageContext() {
    try {
      const u = new URL(location.href);
      const q = String(u.searchParams.get("chain") || "").toLowerCase();
      const selected = gmgnSelectedChains();
      if (selected.indexOf("robinhood") !== -1) return true;
      if (q === "robinhood") return true;
      const path = String(u.pathname || "");
      return (
        /\/robinhood\/token\//i.test(path) ||
        /^\/robinhood(\/|$)/i.test(path) ||
        /\/token\/robinhood(?:\/|$)/i.test(path)
      );
    } catch (_e) {
      return false;
    }
  }

  function isFeePageContext() {
    return isBscPageContext() || isRobinhoodPageContext();
  }

  function applyVaultHideObject(p) {
    vaultHidePrefs = {
      enabled: p?.enabled === true,
      hideTaxVault: p?.hideTaxVault === true,
      hideStockVault: p?.hideStockVault === true,
      hideGenius: p?.hideGenius === true,
      keepPureTaxVault: p?.keepPureTaxVault === true,
      hideVaultToWallet: p?.hideVaultToWallet === true
    };
    vaultHideEnabled = vaultHidePrefs.enabled === true;
  }

  /** 任一侧列表过滤开启（资金接收 / 金库 / 自定义尾号） */
  function anyFilterEnabled() {
    return taxRecvEnabled || vaultHideEnabled || suffixHideEnabled;
  }

  function prefsOn() {
    if (!isBscPageContext()) return false;
    if (anyFilterEnabled()) return true;
    const now = Date.now();
    if (now - lastAttrSyncAt >= 80) {
      lastAttrSyncAt = now;
      readPrefsSync();
    }
    return anyFilterEnabled();
  }

  /** 地址是否命中自定义尾号屏蔽（调用方保证 BSC + enabled） */
  function shouldHideByCustomSuffix(addr) {
    if (!suffixHideEnabled) return false;
    return Core.suffixRulesMatch(suffixHidePrefs.rules, addr);
  }

  /** 最近误杀排查用：最多保留 40 条被滤地址 + s_tal 摘要 */
  const lastRemovedRing = [];
  function noteRemovedSample(addr, tal, channel) {
    try {
      const a = String(addr || "").toLowerCase();
      if (!a) return;
      const s =
        tal && typeof tal === "object"
          ? {
              m: tal.marketing,
              d: tal.dividend,
              v: tal.is_vault,
              ma: Boolean(tal.market_address)
            }
          : null;
      lastRemovedRing.push({ a: a.slice(-12), s, ch: channel || "", t: Date.now() });
      if (lastRemovedRing.length > 40) lastRemovedRing.shift();
      window.__flapFeeLastRemoved = lastRemovedRing.slice(-12);
    } catch (_e) {
      // ignore
    }
  }

  function noteFilter(meta) {
    try {
      window.__flapFeeLastFilter = { ...meta, t: Date.now() };
    } catch (_e) {
      // ignore
    }
  }

  // ---------- token rules ----------
  function sameAddr(a, b) {
    const x = String(a || "")
      .trim()
      .toLowerCase();
    const y = String(b || "")
      .trim()
      .toLowerCase();
    return Boolean(x && y && x.length >= 10 && x === y);
  }

  function mktToPct(m) {
    if (m == null || m === "") return null;
    const n = Number(m);
    if (!Number.isFinite(n)) return null;
    // GMGN: marketing 1 = 100%, 0.5 = 50%；也兼容 100 / 50 百分数
    const pct = n > 1.0001 ? n : n * 100;
    if (pct >= 99.9) return 100;
    return pct;
  }

  /**
   * 取税分配对象。
   * HTTP trenches_rank: token.s_tal
   * WSS trenches_delta: data.t[i] = { c, a, f: { s_tal, ... } }
   */
  function gmgnRawTal(item) {
    if (!item || typeof item !== "object") return null;
    // 2026-12-22 起战壕只给 tax_allocation_v2（s_txa），Core 按版本挑并转成 v1 形状。
    const own = Core.gmgnPickTal(item);
    if (own) return own;
    const f = item.f;
    if (f && typeof f === "object") return Core.gmgnPickTal(f);
    return null;
  }

  /** CA → 见过的 Flap 平台抽成 bps（WSS 半包缺 marketing_recipients 时兜底）。 */
  const flapPlatformCutByAddr = new Map();
  const FLAP_PLATFORM_CUT_MAX = 2000;

  /**
   * 取税分配对象（已去掉 Flap 平台抽成，口径对齐链上 /modes）。
   * 平台份额留在 flap_platform_bps，悬浮窗按总税还原展示。
   */
  function gmgnTal(item) {
    const raw = gmgnRawTal(item);
    if (!raw) return null;
    const addr = gmgnAddr(item);
    const known = addr ? flapPlatformCutByAddr.get(addr) || 0 : 0;
    if (!known && !Array.isArray(raw.marketing_recipients)) return raw;
    // Flap 尾号币再并回「第三方工具」份额（0xdd80…7777 这类，见 fee-core foldThirdPartyToolTal）。
    // Genius / Four 的收款方结构不同（Genius 平台也不等于 market_address），不走这一步。
    const flapSuffix = /^0x[a-f0-9]{36}(8888|7777)$/.test(addr) && gmgnNormalizePlatform(item) !== "geniusfun";
    const tal = flapSuffix
      ? Core.normalizeFlapGmgnTal(raw, known)
      : Core.stripFlapPlatformTal(raw, known);
    const cut = tal && Number(tal.flap_platform_bps);
    if (addr && cut > 0 && cut !== known) {
      flapPlatformCutByAddr.delete(addr);
      flapPlatformCutByAddr.set(addr, cut);
      if (flapPlatformCutByAddr.size > FLAP_PLATFORM_CUT_MAX) {
        flapPlatformCutByAddr.delete(flapPlatformCutByAddr.keys().next().value);
      }
    }
    return tal;
  }

  /**
   * 「🎁 其实给钱包」：s_tal.vault_factory 是 GMGN「分配税收金库」（Split Vault），
   * 税进这个金库后直接转给钱包，等于给了税收钱包。只看 WSS / 宿主已有字段，不发请求。
   * 「即将打满」列部分推送不带 vault_factory，按 CA 记住见过的结果。
   */
  const vaultToWalletAddrs = new Map();
  const VAULT_TO_WALLET_ADDR_MAX = 4000;
  let splitVaultNames = new Set();
  let splitVaultNamesAt = 0;
  /** GMGN 自己缓存的工厂名单（flap_vault_factory_names_v1）里 en="Split Vault" 的工厂；不发请求。 */
  function splitVaultFactoryNamesFromHost() {
    const now = Date.now();
    if (now - splitVaultNamesAt < 60000) return splitVaultNames;
    splitVaultNamesAt = now;
    const next = new Set();
    try {
      const raw = JSON.parse(localStorage.getItem("flap_vault_factory_names_v1") || "null");
      const chains = raw && typeof raw === "object" ? Object.values(raw) : [];
      for (let i = 0; i < chains.length; i += 1) {
        const map = chains[i];
        if (!map || typeof map !== "object") continue;
        for (const [addr, name] of Object.entries(map)) {
          if (name && /^split vault$/i.test(String(name.en || "").trim())) {
            next.add(String(addr).toLowerCase());
          }
        }
      }
    } catch (_ls) {
      // ignore
    }
    splitVaultNames = next;
    return next;
  }
  function gmgnVaultPaysWallet(tal, addr) {
    const a = String(addr || "").toLowerCase();
    if (tal && typeof tal === "object" && tal.vault_factory) {
      const yes = Core.isSplitVaultFactory(tal.vault_factory, splitVaultFactoryNamesFromHost());
      if (a) {
        vaultToWalletAddrs.delete(a);
        vaultToWalletAddrs.set(a, yes);
        if (vaultToWalletAddrs.size > VAULT_TO_WALLET_ADDR_MAX) {
          vaultToWalletAddrs.delete(vaultToWalletAddrs.keys().next().value);
        }
      }
      return yes;
    }
    // HTTP token_fee_info 是完整记录（带 dev_fee）：没有 vault_factory 就确定不是。
    if (tal && typeof tal === "object" && "dev_fee" in tal && tal.is_vault === true) {
      if (a) {
        vaultToWalletAddrs.delete(a);
        vaultToWalletAddrs.set(a, false);
      }
      return false;
    }
    if (!a || !vaultToWalletAddrs.has(a)) return null;
    return vaultToWalletAddrs.get(a) === true;
  }

  function gmgnAddr(item) {
    if (!item || typeof item !== "object") return "";
    const a = item.a || item.address;
    if (a) return String(a).toLowerCase();
    const f = item.f;
    if (f && typeof f === "object") {
      const fa = f.a || f.address;
      if (fa) return String(fa).toLowerCase();
    }
    return "";
  }

  function isTargetTaxTokenAddr(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    return TARGET_TOKEN_RE.test(a);
  }

  function gmgnNormalizePlatform(item) {
    const lp = gmgnLaunchpadFamily(item);
    if (!lp) return "";
    return Core.platformFromLaunchpad(lp) || lp;
  }

  function gmgnItemIsBsc(item) {
    if (gmgnItemIsRobinhood(item)) return false;
    const chain = String(
      item.chain || item.network || (item.f && (item.f.chain || item.f.network)) || ""
    ).toLowerCase();
    if (chain === "bsc") return true;
    if (chain) return false;
    const href = String(item.href || item.url || item.link || "");
    if (/\/bsc\/token\//i.test(href) || /\/token\/bsc\//i.test(href)) return true;
    if (/\/robinhood\/token\//i.test(href) || /\/token\/robinhood\//i.test(href)) {
      return false;
    }
    const plat = gmgnNormalizePlatform(item);
    // 无链字段时只信 BSC 平台，禁止把整页当 BSC 去判断任意卡。
    if (plat === "geniusfun" || plat === "flap" || plat === "four" || plat === "brew") {
      return true;
    }
    const addr = gmgnAddr(item);
    if (addr && (brewAddrSet.has(addr) || isFourPoolSuffix(addr))) return true;
    return false;
  }

  function isFlapFourSuffixAddr(addr) {
    const a = String(addr || "").toLowerCase();
    return TARGET_TOKEN_RE.test(a);
  }

  const geniusFunAddrSet = new Set();

  function rememberGeniusFunAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return;
    geniusFunAddrSet.add(a);
    if (geniusFunAddrSet.size <= 400) return;
    const first = geniusFunAddrSet.keys().next().value;
    if (first) geniusFunAddrSet.delete(first);
  }

  /** brew 尾号常是 6666，但不能走 Genius /modes。上限与其它集合一样 FIFO。 */
  const brewAddrSet = new Set();

  function rememberBrewAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return;
    brewAddrSet.add(a);
    geniusFunAddrSet.delete(a);
    if (brewAddrSet.size <= 400) return;
    const first = brewAddrSet.keys().next().value;
    if (first) brewAddrSet.delete(first);
  }

  /** 尾号 6666 但宿主明确给了别的 launchpad（Debot cheesepad_melt、brew 等）：不是 Genius。 */
  const notGeniusAddrSet = new Set();
  const notGeniusPending = [];
  let notGeniusFlushTimer = 0;

  function flushNotGeniusPending() {
    notGeniusFlushTimer = 0;
    if (!notGeniusPending.length) return;
    const addrs = notGeniusPending.splice(0, 64);
    try {
      window.postMessage({ source: "flap-fee-info", type: "genius-reject-map", addrs }, "*");
    } catch (_pm) {
      // ignore
    }
    if (notGeniusPending.length) {
      notGeniusFlushTimer = window.setTimeout(flushNotGeniusPending, 0);
    }
  }

  function rememberNotGeniusAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!isGeniusFunSuffix(a) || notGeniusAddrSet.has(a)) return;
    notGeniusAddrSet.add(a);
    geniusFunAddrSet.delete(a);
    if (notGeniusAddrSet.size > 400) {
      const first = notGeniusAddrSet.keys().next().value;
      if (first) notGeniusAddrSet.delete(first);
    }
    notGeniusPending.push(a);
    if (!notGeniusFlushTimer) notGeniusFlushTimer = window.setTimeout(flushNotGeniusPending, 0);
  }

  function replayNotGeniusAddrs() {
    if (!notGeniusAddrSet.size) return;
    const addrs = [];
    notGeniusAddrSet.forEach((a) => addrs.push(a));
    for (let i = 0; i < addrs.length; i += 64) {
      try {
        window.postMessage(
          { source: "flap-fee-info", type: "genius-reject-map", addrs: addrs.slice(i, i + 64) },
          "*"
        );
      } catch (_pm) {
        // ignore
      }
    }
  }

  /**
   * 尾号 8888/7777（Flap）、ffff（Four）只是快路径。宿主明确说是普通 DEX 池子（pool_pancake / pool_uniswap…）
   * 或别的已登记平台（Genius / brew / pons…）时，不是税币目标：不画、不打 /modes。
   * js-mcp 2026-11-25：GMGN 搜索「龙」里 `0xfc92…4c8888` 是 pool_pancake（launchpad 空），Tax 99%，
   * 链上 ❓未，插件一直 ⏳ 并每 ~20s 重打 /modes。迁移过的 Flap / Four 币 launchpad 仍是 flap / fourmeme，不受影响；
   * 没见过的 launchpad（gang、binance_agent…）不知道底细，照旧当目标。
   */
  const suffixMismatchAddrSet = new Set();
  const suffixMismatchPending = [];
  let suffixMismatchFlushTimer = 0;

  function gmgnLaunchpadRaws(item) {
    if (!item || typeof item !== "object") return [];
    const f = item.f && typeof item.f === "object" ? item.f : null;
    const out = [];
    const push = (v) => {
      if (typeof v !== "string") return;
      const s = v.trim().toLowerCase();
      if (s && out.indexOf(s) === -1) out.push(s);
    };
    for (const src of [item, f]) {
      if (!src) continue;
      push(src.launchpad);
      push(src.launchpad_platform);
      push(src.lpp);
      push(src.launchpad_platform_name);
      push(src.lp);
    }
    return out;
  }

  function gmgnSuffixPlatformMismatch(item, addr) {
    const a = String(addr || "").toLowerCase();
    if (!TARGET_TOKEN_RE.test(a)) return false;
    // Robinhood（pons_v2 / longxyz）尾号随机，可能碰巧是 7777，不归这条规则管。
    if (gmgnItemIsRobinhood(item)) return false;
    return Core.suffixLaunchpadMismatch(a, gmgnLaunchpadRaws(item));
  }

  function flushSuffixMismatchPending() {
    suffixMismatchFlushTimer = 0;
    if (!suffixMismatchPending.length) return;
    const addrs = suffixMismatchPending.splice(0, 64);
    try {
      window.postMessage({ source: "flap-fee-info", type: "suffix-reject-map", addrs }, "*");
    } catch (_pm) {
      // ignore
    }
    if (suffixMismatchPending.length) {
      suffixMismatchFlushTimer = window.setTimeout(flushSuffixMismatchPending, 0);
    }
  }

  function rememberSuffixMismatchAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!TARGET_TOKEN_RE.test(a) || suffixMismatchAddrSet.has(a)) return;
    suffixMismatchAddrSet.add(a);
    if (suffixMismatchAddrSet.size > 400) {
      const first = suffixMismatchAddrSet.keys().next().value;
      if (first) suffixMismatchAddrSet.delete(first);
    }
    suffixMismatchPending.push(a);
    // 同步发：搜索回包后紧接着就是 search-overlay-tokens / 结果行 DOM，要赶在它们前面。
    flushSuffixMismatchPending();
  }

  function replaySuffixMismatchAddrs() {
    if (!suffixMismatchAddrSet.size) return;
    const addrs = [];
    suffixMismatchAddrSet.forEach((a) => addrs.push(a));
    for (let i = 0; i < addrs.length; i += 64) {
      try {
        window.postMessage(
          { source: "flap-fee-info", type: "suffix-reject-map", addrs: addrs.slice(i, i + 64) },
          "*"
        );
      } catch (_pm) {
        // ignore
      }
    }
  }

  function isGeniusFunAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (notGeniusAddrSet.has(a) || brewAddrSet.has(a)) return false;
    if (geniusFunAddrSet.has(a)) return true;
    if (!isGeniusFunSuffix(a)) return false;
    // Debot K 线裸 6666 先等纤维认出 launchpad。先记成 Genius 会打 /modes，空结果变成 ❓️未。
    const path = String(location.pathname || "");
    const um = path.match(/0x[a-fA-F0-9]{40}/i);
    if (
      um &&
      um[0].toLowerCase() === a &&
      /\/token\/bsc\//i.test(path) &&
      /debot\.ai|gungnir\.bot/i.test(location.hostname || "")
    ) {
      return false;
    }
    rememberGeniusFunAddr(a);
    return true;
  }

  let geniusAddrFlushTimer = 0;

  function flushGeniusAddrIndex() {
    if (geniusAddrFlushTimer) {
      window.clearTimeout(geniusAddrFlushTimer);
      geniusAddrFlushTimer = 0;
    }
    if (!hostFeeClientReady || geniusFunAddrSet.size === 0) return;
    const addrs = [];
    geniusFunAddrSet.forEach((a) => addrs.push(a));
    try {
      window.postMessage(
        { source: "flap-fee-info", type: "genius-addr-map", addrs },
        "*"
      );
    } catch (_pm) {
      // ignore
    }
  }

  function scheduleGeniusAddrIndexFlush() {
    if (!hostFeeClientReady) return;
    if (geniusAddrFlushTimer) return;
    geniusAddrFlushTimer = window.setTimeout(() => {
      geniusAddrFlushTimer = 0;
      flushGeniusAddrIndex();
    }, 0);
  }

  function isHostFeeTargetItem(item) {
    const addr = gmgnAddr(item);
    if (!addr) return false;
    const plat = gmgnNormalizePlatform(item);
    if (gmgnItemIsRobinhood(item)) return plat === "pons_v2";
    if (!gmgnItemIsBsc(item)) return false;
    if (plat === "brew" || brewAddrSet.has(addr)) return true;
    if (plat === "geniusfun") return true;
    if (plat === "four") return /ffff$/i.test(addr) || isFourPoolSuffix(addr);
    if (plat === "flap") return /(8888|7777)$/i.test(addr);
    if (plat) return false;
    return isFlapFourSuffixAddr(addr) || isFourPoolSuffix(addr) || isGeniusFunSuffix(addr);
  }

  function isDomFeeTargetAddr(addr, href) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return false;
    const h = String(href || "").toLowerCase();
    if (/\/robinhood\/token\//i.test(h) || /\/token\/robinhood\//i.test(h)) {
      return true;
    }
    if (isFourPoolSuffix(a) || brewAddrSet.has(a)) return true;
    if (/\/bsc\/token\//i.test(h) || /\/token\/bsc\//i.test(h)) {
      if (isFlapFourSuffixAddr(a)) return true;
      if (notGeniusAddrSet.has(a)) return false;
      const path = String(location.pathname || "");
      const m = path.match(/0x[a-fA-F0-9]{40}/i);
      if (m && m[0].toLowerCase() === a) return true;
      return isGeniusFunAddr(a);
    }
    if (isFlapFourSuffixAddr(a) || isGeniusFunAddr(a)) return true;
    const path = String(location.pathname || "");
    if (!/\/bsc\/token\//i.test(path) && !/\/token\/bsc\//i.test(path)) return false;
    const m = path.match(/0x[a-fA-F0-9]{40}/i);
    return Boolean(m && m[0].toLowerCase() === a);
  }

  function isGmgnTokenItem(item) {
    if (!item || typeof item !== "object") return false;
    const addr = gmgnAddr(item);
    // 非 7777/8888：不当作可过滤 token（避免误删其它 CA）
    if (!isTargetTaxTokenAddr(addr)) return false;
    return Boolean(gmgnTal(item));
  }

  function debotRowExtra(item) {
    if (!item || typeof item !== "object") return null;
    const meta = item.meta && typeof item.meta === "object" ? item.meta : null;
    const extra = (meta && meta.launchpad_extra) || item.launchpad_extra;
    return extra && typeof extra === "object" ? extra : null;
  }

  function debotFirstPositivePct(extra, keys) {
    if (!extra || typeof extra !== "object" || !keys) return 0;
    for (let i = 0; i < keys.length; i += 1) {
      const n = Number(extra[keys[i]]);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return 0;
  }

  /** 资金接收 / 👨‍🍳：不能用 founder_pct_vault??founder_pct（vault 字段常是 0）。 */
  function debotChefPct(extra) {
    return debotFirstPositivePct(extra, [
      "founder_pct_dev",
      "founder_pct_other",
      "founder_pct",
      "marketing_pct"
    ]);
  }

  function debotVaultMarketPct(extra) {
    return debotFirstPositivePct(extra, ["founder_pct_vault", "marketing_pct_vault"]);
  }

  /** brew 有分红/厨师/金库/销毁/回流才画分配；否则只画底池。 */
  function debotExtraHasAllocation(extra) {
    if (!extra || typeof extra !== "object") return false;
    if (extra.is_vault === true || extra.is_stocks_vault === true) return true;
    return (
      pctToBps(extra.dividend_pct ?? extra.holder_pct) > 0 ||
      debotChefPct(extra) > 0 ||
      debotVaultMarketPct(extra) > 0 ||
      pctToBps(extra.burn_pct) > 0 ||
      pctToBps(extra.liquidity_pct ?? extra.lp_pct) > 0 ||
      pctToBps(extra.giggle_charity_pct ?? extra.giggle_pct ?? extra.rate_giggle_charity) > 0 ||
      pctToBps(extra.binance_charity_pct ?? extra.binance_pct ?? extra.rate_binance_charity) > 0
    );
  }

  function isDebotTokenItem(item) {
    if (!item || typeof item !== "object" || typeof item.contract !== "string") {
      return false;
    }
    if (debotRowIsGeniusFun(item) && debotRowIsBsc(item)) return true;
    if (!debotRowExtra(item)) return false;
    return isTargetTaxTokenAddr(item.contract);
  }

  /**
   * 金库 / vault 真值（GMGN 可能给 true/1/"true"）。
   * 金库 gift（币股篮子等）永远不进「资金接收方」屏蔽。
   */
  function isGmgnVaultTal(tal) {
    if (!tal || typeof tal !== "object") return false;
    const v = tal.is_vault;
    if (v === true || v === 1 || v === "1" || v === "true" || v === "True") {
      return true;
    }
    if (
      tal.is_stocks_vault === true ||
      tal.is_stocks_vault === 1 ||
      tal.is_stocks_vault === "true"
    ) {
      return true;
    }
    return false;
  }

  function gmgnHasBasketTokens(tal) {
    // 单枚 dividend_tokens 是 💎 分红币（如 NVDAB），不是币股篮子。
    return coerceDividendTokenList(tal?.dividend_tokens).length >= 2;
  }

  function gmgnLaunchpadFamily(item) {
    // trenches_rank 缩写：lpp=flap_stocks|flap；lp 始终是 flap，不能用来区分币股。
    const pool = item?.pool && typeof item.pool === "object" ? item.pool : null;
    const raw =
      item?.launchpad_platform ||
      item?.lpp ||
      item?.launchpad_platform_name ||
      item?.f?.launchpad_platform ||
      item?.f?.lpp ||
      item?.f?.launchpad_platform_name ||
      item?.launchpad ||
      item?.f?.launchpad ||
      "";
    if (raw) return String(raw).toLowerCase();
    const migrated = String(
      item?.migrated_pool_exchange ||
        item?.f?.migrated_pool_exchange ||
        (pool && pool.migrated_pool_exchange) ||
        ""
    ).toLowerCase();
    // 精确等于 brew，避免 homebrew 一类误伤。
    if (migrated === "brew") return "brew";
    const poolEx = String(
      (pool && (pool.exchange || pool.pool_type || pool.launchpad)) ||
        item?.exchange ||
        ""
    ).toLowerCase();
    if (poolEx === "brew") return "brew";
    if (/genius|flap|four|pons/.test(poolEx)) return poolEx;
    return "";
  }

  /**
   * Long.xyz（RH，Uniswap v4 hook 动态费）：只用 GMGN 原始 tax_allocation，与 Pons v2 同一条
   * host-fee 通道（不打 /modes、不画 ⏳）。js-mcp 2026-09：GMGN 尚未给 longxyz 带 tax_allocation → 不画。
   */
  function gmgnIsLongxyzWithTal(item) {
    if (!item || typeof item !== "object") return false;
    if (gmgnLaunchpadFamily(item).indexOf("longxyz") === -1) return false;
    const chain = String(
      item.chain || item.network || (item.f && (item.f.chain || item.f.network)) || ""
    ).toLowerCase();
    // Long.xyz 也在 Base；只接 Robinhood。
    if (chain && chain !== "robinhood" && chain !== "rh") return false;
    const tal = gmgnTal(item);
    return Boolean(tal && Object.keys(tal).length > 0);
  }

  function gmgnIsPonsV2(item) {
    const lp = gmgnLaunchpadFamily(item);
    if (lp === "pons_v2" || lp.indexOf("pons_v2") !== -1) return true;
    return gmgnIsLongxyzWithTal(item);
  }

  /** 这条 token 是不是 Robinhood。混链不能用整页 isRobinhoodPageContext。 */
  function gmgnItemIsRobinhood(item) {
    if (!item || typeof item !== "object") return false;
    const chain = String(
      item.chain || item.network || (item.f && (item.f.chain || item.f.network)) || ""
    ).toLowerCase();
    if (chain === "robinhood" || chain === "rh") return true;
    if (chain) return false;
    const href = String(item.href || item.url || item.link || "");
    if (/\/robinhood\/token\//i.test(href) || /\/token\/robinhood\//i.test(href)) return true;
    if (/\/bsc\/token\//i.test(href) || /\/token\/bsc\//i.test(href)) return false;
    if (gmgnIsPonsV2(item)) return true;
    const lp = gmgnLaunchpadFamily(item);
    if (lp.indexOf("flap") !== -1 || lp.indexOf("four") !== -1 || lp.indexOf("genius") !== -1) {
      return false;
    }
    // BSC K 线页自身 token（token_fee_info.launchpad 等无 chain 字段）：战壕全局选了 HOOD 也不是 RH。
    const urlBsc = String(location.pathname || "").match(/\/bsc\/token\/(0x[a-fA-F0-9]{40})/i);
    if (urlBsc && gmgnAddr(item) === urlBsc[1].toLowerCase()) return false;
    if (gmgnSelectedChains().length > 1) return false;
    return isRobinhoodPageContext();
  }

  function gmgnIsFlapStocksLaunchpad(item) {
    const lp = gmgnLaunchpadFamily(item);
    return lp.includes("flap_stock") || lp.includes("flap_stocks");
  }

  function gmgnAddrIsNativeQuote(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    return (
      !a ||
      a === WBNB_ADDR ||
      a === "0x0000000000000000000000000000000000000000"
    );
  }

  function gmgnDomLooksLikeFlapStocks(el) {
    if (!(el instanceof HTMLElement)) return false;
    try {
      const imgs = el.querySelectorAll(
        'img[src*="lpp"], img[src*="flap"], img[alt*="Flap"], img[alt*="币股"]'
      );
      for (let i = 0; i < imgs.length; i += 1) {
        const src = String(imgs[i].currentSrc || imgs[i].getAttribute("src") || "");
        const alt = String(imgs[i].getAttribute("alt") || "");
        if (/flap_stock|Flap Stocks|币股/i.test(`${src} ${alt}`)) return true;
      }
      const tags = el.querySelector('[data-sentry-component="TokenTags"]');
      if (tags && /币股|Flap Stocks/i.test(tags.textContent || "")) return true;
    } catch (_dom) {
      // ignore
    }
    return false;
  }

  function gmgnTalLooksLikeStocksVault(tal) {
    const list = coerceDividendTokenList(tal?.dividend_tokens);
    if (!list.length) return false;
    let vaultish = 0;
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i];
      const dt = String((t && t.distribution_type) || "").toLowerCase();
      if (dt === "vault") vaultish += 1;
    }
    return vaultish === list.length;
  }

  /**
   * GMGN s_tal 金库分型：stock=币股篮子金库；tax=税收金库（纯 🎁 vault）。
   * Four ffff 的 marketing+market_address 是「税收钱包」，不是 is_vault 金库 → 返回 null。
   * js-mcp：币股 lpp=flap_stocks 且 dividend_tokens.distribution_type=vault；
   * 税收金库 lpp=flap 且 type=direct / 空篮子。
   */
  function gmgnVaultKind(tal, item) {
    if (gmgnIsFlapStocksLaunchpad(item)) return "stock";
    if (!tal || typeof tal !== "object") return null;
    if (gmgnHasBasketTokens(tal) || gmgnTalLooksLikeStocksVault(tal)) return "stock";
    if (isGmgnVaultTal(tal)) {
      const list = coerceDividendTokenList(tal.dividend_tokens);
      const div = ratioToBps(
        pickTalField(tal, [
          "dividend",
          "dvtx",
          "dividend_tax",
          "holder_tax",
          "holder",
          "dividend_pct",
          "dividend_rate"
        ])
      );
      // 单枚 NVDA/QQQB 是税收金库分红币，不是币股篮子。有持有人分红更不可能是指数。
      if (div > 0 && list.length <= 1) return "tax";
      if (tal.is_stocks_vault === true && list.length === 1 && div <= 0) return "stock";
      return "tax";
    }
    return null;
  }

  function debotVaultKind(extra) {
    if (!extra || typeof extra !== "object") return null;
    if (extra.is_stocks_vault === true) return "stock";
    // js-mcp：币股 launchpad_extra.vault_tokens + is_stocks_vault；税收金库走 vault_shares。
    if (Array.isArray(extra.vault_tokens) && extra.vault_tokens.length >= 1) return "stock";
    const basket = extra.basket_assets || extra.rwa_assets || extra.stock_assets;
    if (Array.isArray(basket) && basket.length >= 2) return "stock";
    if (extra.is_vault === true) return "tax";
    const founder = extra.founder_address || extra.fee_receiver;
    const vault = extra.vault_address;
    if (founder && vault && sameAddr(founder, vault)) return "tax";
    return null;
  }

  /** GMGN s_tal 纯税收金库：marketing≈100% 且分红/销毁/回流/慈善全 0（🎁→CYPH）。 */
  function gmgnTalIsPureVault(tal) {
    if (!tal || typeof tal !== "object") return false;
    const bps = (keys) => ratioToBps(pickTalField(tal, keys));
    const others =
      bps(["dividend", "dvtx", "dividend_tax", "holder_tax", "holder", "dividend_pct", "dividend_rate"]) +
      bps(["burn", "burn_rate", "brtx", "deflation"]) +
      bps(["liquidity", "lp", "lp_tax", "lqtx", "liquidity_tax"]) +
      bps(["giggle_charity_tax", "giggle_charity", "giggle"]) +
      bps(["binance_charity_tax", "binance_charity", "binance"]);
    return Core.isPureVaultShares(bps(["marketing", "marketing_tax", "mktx"]), others);
  }

  function debotExtraIsPureVault(extra) {
    if (!extra || typeof extra !== "object") return false;
    const others =
      pctToBps(extra.dividend_pct ?? extra.holder_pct) +
      pctToBps(extra.burn_pct) +
      pctToBps(extra.liquidity_pct ?? extra.lp_pct) +
      pctToBps(extra.giggle_charity_pct ?? extra.giggle_pct) +
      pctToBps(extra.binance_charity_pct ?? extra.binance_pct);
    return Core.isPureVaultShares(pctToBps(debotVaultMarketPct(extra)), others);
  }

  function shouldHideVaultKind(kind, pureVault) {
    if (!vaultHideEnabled || !kind) return false;
    if (kind === "tax" && pureVault === true && vaultHidePrefs.keepPureTaxVault === true) {
      return false;
    }
    const hideTax = vaultHidePrefs.hideTaxVault === true;
    const hideStock = vaultHidePrefs.hideStockVault === true;
    const hideGenius = vaultHidePrefs.hideGenius === true;
    const hideToWallet = vaultHidePrefs.hideVaultToWallet === true;
    // 总开关开了但子项都没勾：默认按税收金库屏蔽（96%🎁+4%💎 也算）
    if (!hideTax && !hideStock && !hideGenius && !hideToWallet) {
      return kind === "tax";
    }
    if (kind === "stock") return hideStock;
    if (kind === "tax") return hideTax;
    return false;
  }

  // ---------- host fee fast-path (GMGN s_tal / Debot launchpad_extra) ----------
  /** @type {Map<string, object>} */
  const hostFeeDedupe = new Map();
  /** Latest host-fee per CA for content.js boot replay (refresh loses early postMessage). */
  const hostFeeReplay = new Map();
  /** @type {object[]} */
  let hostFeePending = [];
  let hostFeeFlushTimer = 0;
  const HOST_FEE_DEDUPE_MS = 8000;
  const HOST_FEE_REPLAY_MAX = 120;
  let hostFeeClientReady = false;
  let hostFeeHelloWaitTimer = 0;
  const HOST_FEE_HELLO_WAIT_MS = 2500;

  function scheduleHostFeeIngest(fn) {
    if (typeof fn !== "function") return;
    if (prefsOn()) {
      try {
        fn();
      } catch (_sync) {
        // ignore
      }
      return;
    }
    try {
      queueMicrotask(fn);
    } catch (_qm) {
      try {
        fn();
      } catch (_fb) {
        // ignore
      }
    }
  }

  function markHostFeeClientReady(reason) {
    hostFeeClientReady = true;
    if (hostFeeHelloWaitTimer) {
      window.clearTimeout(hostFeeHelloWaitTimer);
      hostFeeHelloWaitTimer = 0;
    }
    try {
      window.__flapFeeHostFeeClientReady = String(reason || "hello");
    } catch (_m) {
      // ignore
    }
    hostFeePending.length = 0;
    if (hostFeeFlushTimer) {
      window.clearTimeout(hostFeeFlushTimer);
      hostFeeFlushTimer = 0;
    }
    replayNotGeniusAddrs();
    replaySuffixMismatchAddrs();
    flushHostFeeReplayToContent();
    flushGeniusAddrIndex();
  }

  function rememberHostFeeReplay(entry) {
    const addr = String((entry && entry.address) || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(addr) || !entry) return;
    hostFeeReplay.set(addr, entry);
    if (hostFeeReplay.size <= HOST_FEE_REPLAY_MAX) return;
    const first = hostFeeReplay.keys().next().value;
    if (first) hostFeeReplay.delete(first);
  }

  function flushHostFeeReplayToContent() {
    const entries = [];
    hostFeeReplay.forEach((row) => {
      if (row && row.address) entries.push(row);
    });
    if (!entries.length) return;
    for (let i = 0; i < entries.length; i += 48) {
      try {
        window.postMessage(
          {
            source: "flap-fee-info",
            type: "host-fee-map",
            entries: entries.slice(i, i + 48)
          },
          "*"
        );
      } catch (_pm) {
        // ignore
      }
    }
  }

  function pickTalField(tal, keys) {
    if (!tal || typeof tal !== "object") return null;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (tal[k] != null && tal[k] !== "") return tal[k];
    }
    return null;
  }

  /** WBNB / 零地址等常见分红代币 → 展示符号 */
  function symbolFromKnownTokenAddress(addr, rhHint) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    if (!a) return "";
    // USDG/WETH 等 RH 专用 CA：按地址查，不看整页 chain（Debot 混合战壕）
    if (ROBINHOOD_QUOTE_BY_ADDR[a]) {
      return ROBINHOOD_QUOTE_BY_ADDR[a];
    }
    if (a === "0x0000000000000000000000000000000000000000") {
      return rhHint ? "ETH" : "BNB";
    }
    if (a === WBNB_ADDR) return "BNB";
    if (a === "0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c") return "BTCB";
    if (a === "0xce7de646e7208a4ef112cb6ed5038fa6cc6b12e3") return "TRX";
    if (a === "0x55d398326f99059ff775485246999027b3197955") return "USDT";
    if (a === "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d") return "USDC";
    if (a === "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d") return "USD1";
    if (a === "0x4902c5ebc598265ed2212b559b042de8a5eeec3f") return "BNCB";
    if (a === "0x1f12b85aac097e43aa1555b2881e98a51090e9a6") return "GENIUS";
    if (a === "0x46ceefda28dd7207059ed19b0acdc026955bb15c") return "GMEB";
    if (a === "0x96e7d606e229448ef817a7f35fd7394c3e15d00c") return "AMCB";
    return "";
  }

  /** 只在明确知道分红代币时才给符号：地址=CA 用发射名；WBNB/TRX/… 用已知表；否则空，等 /modes。 */
  function resolveKnownDividendSymbol(divAddr, tokenAddr, selfSym, rhHint) {
    const a = String(divAddr || "")
      .trim()
      .toLowerCase();
    if (!a) return "";
    const tok = String(tokenAddr || "")
      .trim()
      .toLowerCase();
    if (tok && a === tok) return String(selfSym || "").trim();
    return (
      symbolFromKnownTokenAddress(a, rhHint) ||
      symbolFromKnownStockAddress(a) ||
      ""
    );
  }

  const VAULT_STOCK_ADDR_LS = "flapFeeInfo.basketAddr.v1";
  /** Flap 币股 vault 篮子成分 address → 链上 symbol（GMGN 芯片名勿硬编码；/modes 可回填扩展） */
  const KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR = {
    "0x02fca66c1d1afb4e2a7884261eb00f63598a7436": "NVDA",
    "0x9b8e987e6fec8cf1380c4dca7071e2c7853aeea1": "FXIO",
    "0x205812cdbed920aff76c6580abd681a46d11efc7": "QQQB",
    "0xa9ee28c80f960b889dfbd1902055218cba016f75": "NVDA",
    "0x390a684ef9cade28a7ad0dfa61ab1eb3842618c4": "AAPL",
    "0x2494b603319d4d9f9715c9f4496d9e0364b59d93": "TSLA",
    "0x5b1910eaad6450e50f816082aa078c41f10c292f": "TSLA",
    "0x6bfe75d1ad432050ea973c3a3dcd88f02e2444c3": "MSFT",
    "0x091fc7778e6932d4009b087b191d1ee3bac5729a": "GOOG",
    "0xd0a58bc9d88d3ff48c0294cb7e45937d0e41a928": "SPCX",
    "0x0cde6936d305d5b34667fc46425e852efd73559a": "QQQO",
    "0x6a708ead771238919d85930b5a0f10454e1c331a": "SPYO",
    "0xbe9d156892e55e7154bcd3cb0fea677f9d3103e1": "SPCX",
    "0xcdf2f3e0fa43c47a6662a91c9e4a7c5f69762699": "MUB",
    "0x75fd4cf6f8392e41e70391d60c90c0d5211603a1": "AMDB",
    "0x431a3bee82e2ca41e49895cbece5bb0f76a89b7a": "AAPL",
    "0x7138b48df7d98d7e3cc221bfe7192d0a178182d8": "SPYB",
    "0x3f53de71c126bdabae20f9cd64848d317f6c3238": "GOOG",
    "0xd6829ea836b6fa224d099d40e54b31262f874631": "NFLX",
    "0xf2ec508422174ee564de98187db9359d318afb6b": "DJTB"
  };

  function loadVaultStockAddrCache() {
    try {
      const raw = localStorage.getItem(VAULT_STOCK_ADDR_LS);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object") return;
      for (const [a, s] of Object.entries(obj)) {
        const addr = String(a || "")
          .trim()
          .toLowerCase();
        const sym = String(s || "").trim();
        if (/^0x[a-f0-9]{40}$/.test(addr) && sym) {
          KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR[addr] = sym;
        }
      }
    } catch (_ls) {
      // ignore
    }
  }

  function saveVaultStockAddrCache() {
    try {
      localStorage.setItem(
        VAULT_STOCK_ADDR_LS,
        JSON.stringify(KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR)
      );
    } catch (_ls) {
      // ignore
    }
  }

  function learnVaultStockSymbols(rows) {
    if (!Array.isArray(rows) || !rows.length) return false;
    let changed = false;
    for (const row of rows) {
      const a = String(row?.address || "")
        .trim()
        .toLowerCase();
      const s = String(row?.symbol || row?.name || "").trim();
      if (!/^0x[a-f0-9]{40}$/.test(a) || !s) continue;
      if (/[\u4e00-\u9fff]/.test(s) && !/[A-Za-z]/.test(s)) continue;
      if (KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR[a] !== s) {
        KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR[a] = s;
        changed = true;
      }
    }
    if (changed) saveVaultStockAddrCache();
    return changed;
  }

  loadVaultStockAddrCache();

  function resolveStockBasketSymbol(sym, address) {
    const a = String(address || "")
      .trim()
      .toLowerCase();
    if (a && KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR[a]) {
      return compactBasketSymbol(KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR[a]);
    }
    return compactBasketSymbol(sym);
  }

  /** 新创建 WS 常把发射币中文名塞进 name；那不是 ticker，不当分红符号。 */
  function symbolLooksLikeLatinTicker(sym) {
    const s = String(sym || "").trim();
    if (!s || /[\u4e00-\u9fff]/.test(s)) return false;
    return /[A-Za-z]/.test(s);
  }

  function pickLatinTokenSymbol(t) {
    if (!t || typeof t !== "object") return "";
    const cands = [t.symbol, t.ticker, t.token_symbol, t.sym, t.name];
    for (let i = 0; i < cands.length; i += 1) {
      const s = String(cands[i] || "").trim();
      if (symbolLooksLikeLatinTicker(s)) return s;
    }
    return "";
  }

  function gmgnTokenRowSymbol(t, multi) {
    if (!t || typeof t !== "object") return "";
    let sym = pickLatinTokenSymbol(t);
    const address = String(t.address || t.token || "").toLowerCase();
    if (!sym && t.token && typeof t.token === "object") {
      sym = pickLatinTokenSymbol(t.token);
    }
    if (!sym) {
      const icon = String(t.logo || t.icon || t.image || t.img || "");
      const m = icon.match(/\/quotes\/([^./?#]+)/i);
      if (m) sym = compactStemSymbol(m[1]);
    }
    if (!sym && address) sym = symbolFromKnownStockAddress(address);
    if (!sym && !multi && address) sym = symbolFromKnownStockAddress(address);
    if (!sym && !multi) {
      const cjk = String(t.name || t.symbol || "").trim();
      if (cjk && /[\u4e00-\u9fff]/.test(cjk)) return compactBasketSymbol(cjk) || cjk.slice(0, 6);
    }
    return resolveStockBasketSymbol(sym, address);
  }

  function hostFeeBasketNeedsHydration(basket_assets, isStockVault, entry) {
    if (!isStockVault) return false;
    if (!Array.isArray(basket_assets) || !basket_assets.length) return true;
    if (basketLikelyTruncated(basket_assets, entry || {})) return true;
    return !basketSymbolsReady(basket_assets);
  }

  function hostFeeBasketIsNativeOnly(basket_assets) {
    const rows = Array.isArray(basket_assets) ? basket_assets : [];
    if (!rows.length) return true;
    return rows.every(
      (a) =>
        gmgnAddrIsNativeQuote(a && a.address) ||
        /^(BNB|WBNB)$/i.test(String((a && a.symbol) || ""))
    );
  }

  /**
   * GMGN 能稳定给出的：普通 💎/👨‍🍳、已带非原生成分的币股 📈 → 快路径。
   * 空金库 / 币股发射台无成分 / 无分配 → /modes（底池 QQQB/SPCX、📈 vs 🎁）。
   */
  function hostFeeShouldAskChain(entry, item) {
    if (!entry) return true;
    if (entry.__geniusfun === true) {
      if ((Number(entry.gift_bps) || 0) > 0) return false;
      if (!entry.is_vault && (Number(entry.market_bps) || 0) > 0) return false;
      return true;
    }
    const n = Array.isArray(entry.basket_assets) ? entry.basket_assets.length : 0;
    const nativeOnly = hostFeeBasketIsNativeOnly(entry.basket_assets);
    const stocksLp = gmgnIsFlapStocksLaunchpad(item);
    const total =
      (Number(entry.dividend_bps) || 0) +
      (Number(entry.market_bps) || 0) +
      (Number(entry.deflation_bps) || 0) +
      (Number(entry.lp_bps) || 0) +
      (Number(entry.giggle_charity_bps) || 0) +
      (Number(entry.binance_charity_bps) || 0);
    if (total <= 0) return true;
    if (entry.is_stocks_vault || stocksLp || n >= 2) {
      if (n >= 1 && !nativeOnly) return false;
      return true;
    }
    if (entry.is_vault) return true;
    return false;
  }

  /** 最大份额段的 → 符号。销毁永远是本币，禁止用分红/底池（USDT）冒充。 */
  function hostFeeTopPayoutSymbol(p) {
    const div = Number(p && p.dividend_bps) || 0;
    const mkt = Number(p && p.market_bps) || 0;
    const gift = Number(p && p.gift_bps) || 0;
    const burn = Number(p && p.deflation_bps) || 0;
    const lp = Number(p && p.lp_bps) || 0;
    const giggle = Number(p && p.giggle_charity_bps) || 0;
    const binance = Number(p && p.binance_charity_bps) || 0;
    const segs = [];
    if (div > 0) segs.push({ k: "holder", b: div, p: 0, s: p.dividend_symbol });
    if (gift > 0) {
      segs.push({ k: "gift", b: gift, p: 1, s: p.quote_symbol || p.dividend_symbol });
      if (mkt > 0) segs.push({ k: "creator", b: mkt, p: 4, s: p.quote_symbol });
    } else if (mkt > 0) {
      segs.push({
        k: p.is_vault ? "gift" : "creator",
        b: mkt,
        p: p.is_vault ? 1 : 4,
        s: p.is_vault ? p.dividend_symbol || p.quote_symbol : p.quote_symbol
      });
    }
    if (giggle > 0) segs.push({ k: "giggle", b: giggle, p: 2, s: p.quote_symbol });
    if (binance > 0) segs.push({ k: "binance", b: binance, p: 3, s: p.quote_symbol });
    if (burn > 0) segs.push({ k: "burn", b: burn, p: 5, s: p.tax_symbol });
    if (lp > 0) segs.push({ k: "lp", b: lp, p: 6, s: p.quote_symbol });
    if (!segs.length) return "";
    segs.sort((a, b) => b.b - a.b || a.p - b.p);
    return String(segs[0].s || "").trim();
  }

  function hostFeeBurnIsTop(entry) {
    const burn = Number(entry && entry.deflation_bps) || 0;
    if (burn <= 0) return false;
    return (
      burn >
      Math.max(
        Number(entry.dividend_bps) || 0,
        Number(entry.market_bps) || 0,
        Number(entry.lp_bps) || 0,
        Number(entry.giggle_charity_bps) || 0,
        Number(entry.binance_charity_bps) || 0
      )
    );
  }

  function symbolFromKnownStockAddress(addr) {
    const a = String(addr || "")
      .trim()
      .toLowerCase();
    return KNOWN_VAULT_STOCK_SYMBOL_BY_ADDR[a] || "";
  }

  /** GMGN dividend_tokens 可能是数组，也可能是 { address: token } 映射 */
  function coerceDividendTokenList(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    if (typeof raw === "object") {
      const vals = Object.values(raw);
      if (vals.length && typeof vals[0] === "object") return vals;
    }
    return [];
  }

  /** HTTP trenches_rank 用 qa/qs；WSS/fiber 可能是 quote_address。不要用 lp。 */
  function gmgnItemQuoteFields(item) {
    if (!item || typeof item !== "object") return { symbol: "", address: "" };
    const pool = item.pool && typeof item.pool === "object" ? item.pool : null;
    const data = item.data && typeof item.data === "object" ? item.data : null;
    const f = item.f && typeof item.f === "object" ? item.f : null;
    const fp = f && f.pool && typeof f.pool === "object" ? f.pool : null;
    const address = String(
      item.qa ||
        item.quote_address ||
        item.quote_token ||
        item.launch_quote_address ||
        (pool && (pool.qa || pool.quote_address || pool.quote_token)) ||
        (data && (data.qa || data.quote_address || data.quote_token)) ||
        (f && (f.qa || f.quote_address || f.quote_token)) ||
        (fp && (fp.qa || fp.quote_address)) ||
        ""
    )
      .trim()
      .toLowerCase();
    const cands = [
      item.qs,
      item.quote_symbol,
      item.quote,
      pool && (pool.qs || pool.quote_symbol || pool.quote),
      data && (data.qs || data.quote_symbol),
      f && (f.qs || f.quote_symbol || f.quote),
      fp && (fp.qs || fp.quote_symbol)
    ];
    let nativeHit = "";
    let symbol = "";
    for (let i = 0; i < cands.length; i += 1) {
      const s = String(cands[i] || "").trim();
      if (!s || s.length > 16) continue;
      if (/^(BNB|WBNB)$/i.test(s)) {
        if (gmgnItemIsRobinhood(item)) continue;
        if (!nativeHit) nativeHit = s === "WBNB" ? "BNB" : s;
        continue;
      }
      if (/^WETH$/i.test(s) && gmgnItemIsRobinhood(item)) {
        if (!nativeHit) nativeHit = "WETH";
        continue;
      }
      if (/^ETH$/i.test(s) && gmgnItemIsRobinhood(item)) {
        if (!nativeHit) nativeHit = "ETH";
        continue;
      }
      if (/^[A-Za-z][A-Za-z0-9]{1,15}$/.test(s)) {
        symbol = s;
        break;
      }
    }
    if (!symbol && /^0x[a-f0-9]{40}$/.test(address)) {
      symbol =
        symbolFromKnownTokenAddress(address, gmgnItemIsRobinhood(item)) ||
        symbolFromKnownStockAddress(address) ||
        "";
    }
    if (!symbol) symbol = nativeHit;
    return { symbol, address };
  }

  function gmgnResolveQuoteSymbol(item, tal) {
    const fields = gmgnItemQuoteFields(item);
    if (fields.symbol && !/^(BNB|WBNB)$/i.test(fields.symbol)) return fields.symbol;
    const fromTal = String((tal && (tal.quote_symbol || tal.quote)) || "").trim();
    if (fromTal && !/^(BNB|WBNB)$/i.test(fromTal) && fromTal.length <= 16) return fromTal;
    return fields.symbol || "";
  }

  function gmgnDividendSymbolFromTal(tal) {
    if (!tal || typeof tal !== "object") return "";
    const direct = String(
      tal.dividend_symbol || tal.dividend_token_symbol || tal.ds || ""
    ).trim();
    if (direct) return direct;
    const dt = tal.dividend_token;
    if (dt && typeof dt === "object") {
      const sym = gmgnTokenRowSymbol(dt, false);
      if (sym) return sym;
    }
    const dts = coerceDividendTokenList(tal.dividend_tokens);
    if (dts.length === 1) {
      const sym = gmgnTokenRowSymbol(dts[0], false);
      if (sym) return sym;
    }
    if (dts.length > 1) return "";
    const dtAddr =
      typeof dt === "string" ? dt : dt && typeof dt === "object" ? dt.address : "";
    if (!dtAddr) return "";
    return symbolFromKnownTokenAddress(dtAddr) || symbolFromKnownStockAddress(dtAddr) || "";
  }

  function gmgnItemSelfSymbol(item) {
    if (!item || typeof item !== "object") return "";
    const f = item.f && typeof item.f === "object" ? item.f : null;
    const raw = String(
      item.symbol ||
        item.s ||
        item.name ||
        item.n ||
        item.sn ||
        item.token_symbol ||
        (f && (f.symbol || f.s || f.name || f.n)) ||
        ""
    ).trim();
    if (!raw) return "";
    return compactBasketSymbol(raw) || raw.slice(0, 6);
  }

  function gmgnDividendTokenAddr(tal) {
    if (!tal || typeof tal !== "object") return "";
    const dt = tal.dividend_token;
    if (typeof dt === "string" && dt) return dt.trim().toLowerCase();
    if (dt && typeof dt === "object") {
      const a = String(dt.address || dt.token || "").trim().toLowerCase();
      if (a) return a;
    }
    const dts = coerceDividendTokenList(tal.dividend_tokens);
    if (dts.length === 1) {
      const t = dts[0];
      if (typeof t === "string") return t.trim().toLowerCase();
      return String((t && (t.address || t.token)) || "")
        .trim()
        .toLowerCase();
    }
    return "";
  }

  function gmgnResolveDividendSymbol(item, tal, basket_assets) {
    if (basket_assets && basket_assets.length >= 2) return "";
    const first = basket_assets && basket_assets[0];
    if (first && first.address) {
      const fromAddr = symbolFromKnownTokenAddress(first.address);
      if (fromAddr) return fromAddr;
    }
    if (
      first?.symbol &&
      !gmgnAddrIsNativeQuote(first.address) &&
      !/^(BNB|WBNB)$/i.test(first.symbol)
    ) {
      return first.symbol;
    }
    const fromTal = gmgnDividendSymbolFromTal(tal);
    if (fromTal) return fromTal;
    const f = item?.f;
    if (f && typeof f === "object") {
      const fs = gmgnDividendSymbolFromTal(f);
      if (fs) return fs;
    }
    return "";
  }

  function hostFeeUrlLooksUseful(url) {
    const u = String(url || "");
    if (!u) return false;
    return (
      u.includes("trenches_rank") ||
      /meme\/v\d+\/ranks/i.test(u) ||
      u.includes("mutil_window_token_info") ||
      u.includes("mutil_window_token_security_launchpad") ||
      u.includes("multi_token_info") ||
      u.includes("token_info_brief") ||
      u.includes("token_fee_info") ||
      // 只取 Flap CAS20（collectHostFeesFromHttp 开头单独处理，不进通用解析）
      u.includes("token_full_info") ||
      u.includes("/api/dashboard/token/detail")
    );
  }

  function searchOverlayUrlLooksUseful(url) {
    const u = String(url || "");
    if (!u) return false;
    if (/search_v3|search_v2/i.test(u)) return true;
    if (/\/vas\/api\/v1\/search/i.test(u)) return true;
    if (/meme\/v\d+\/search/i.test(u)) return true;
    if (/\/search\/(token|coin|meme)/i.test(u)) return true;
    // Debot 搜索弹层：输入后的结果，以及打开弹层时的热门列表。不要把代币详情 progress 算进来。
    if (/\/api\/market\/search/i.test(u)) return true;
    // 2026-12 起 Debot 输入搜索改成 POST /api/search（data.tokens[].meta.address）
    if (/\/api\/search(?:[?#]|$)/i.test(u)) return true;
    if (/dashboard\/chain\/recommend\/hot_token/i.test(u)) return true;
    return false;
  }

  /**
   * GMGN 搜索弹层的「Flap Tax」筛选只带 launchpad_platforms ["flap","flap_stocks"]，
   * Flap CAS20 的 launchpad_platform 是 flap_pve，整条被服务端排除
   * （js-mcp 2026-12-29：开着 Flap Tax 搜 FFE900，结果里 0 个 0xca52…，找不到 …adfaa75f6398127777）。
   * 筛选里有 flap 就补上 flap_pve；其它请求体原样返回。
   */
  function gmgnSearchBodyWithCas20(url, body) {
    if (typeof body !== "string" || body.indexOf("launchpad_platforms") === -1) return body;
    if (!/\/search_v\d+/i.test(String(url || ""))) return body;
    try {
      const json = nativeJsonParse(body);
      const bsc = json && json.chain_filters && json.chain_filters.bsc;
      const list = bsc && bsc.launchpad_platforms;
      if (!Array.isArray(list) || list.indexOf("flap") === -1 || list.indexOf("flap_pve") !== -1) {
        return body;
      }
      bsc.launchpad_platforms = list.concat("flap_pve");
      return JSON.stringify(json);
    } catch (_e) {
      return body;
    }
  }

  /**
   * 只补请求不够：GMGN 前端拿到回包后还会按自己的筛选状态再过一遍
   * （`launchpad_platforms.includes(coin.launchpad_platform)`），flap_pve 照样被丢。
   * 补过请求的那一个 XHR，把回包里 Flap CAS20 的 launchpad_platform 改成 flap。
   */
  /** 原地改 json.data.coins，返回有没有改动。 */
  function gmgnSearchMarkCas20AsFlap(json) {
    const coins = json && json.data && json.data.coins;
    if (!Array.isArray(coins)) return false;
    let changed = false;
    for (let i = 0; i < coins.length; i += 1) {
      const c = coins[i];
      if (c && c.launchpad_platform === "flap_pve" && isFlapCas20Addr(c.address)) {
        c.launchpad_platform = "flap";
        changed = true;
      }
    }
    return changed;
  }

  function gmgnSearchTextWithCas20(text) {
    if (typeof text !== "string" || text.indexOf("flap_pve") === -1) return text;
    try {
      const json = nativeJsonParse(text);
      return gmgnSearchMarkCas20AsFlap(json) ? JSON.stringify(json) : text;
    } catch (_e) {
      return text;
    }
  }

  /** 实例上覆盖 responseText / response，只影响这一个搜索 XHR；底层仍走原型 getter（可能已是过滤后的文本）。 */
  function overrideGmgnSearchXhrResponse(xhr) {
    const proto = XMLHttpRequest.prototype;
    const rtDesc = Object.getOwnPropertyDescriptor(proto, "responseText");
    const respDesc = Object.getOwnPropertyDescriptor(proto, "response");
    if (!rtDesc || typeof rtDesc.get !== "function") return;
    let cachedRaw = null;
    let cachedText = null;
    const patchedText = () => {
      const raw = rtDesc.get.call(xhr);
      if (xhr.readyState < 4 || typeof raw !== "string") return raw;
      if (raw !== cachedRaw) {
        cachedRaw = raw;
        cachedText = gmgnSearchTextWithCas20(raw);
      }
      return cachedText;
    };
    try {
      Object.defineProperty(xhr, "responseText", {
        configurable: true,
        get: patchedText
      });
      if (respDesc && typeof respDesc.get === "function") {
        Object.defineProperty(xhr, "response", {
          configurable: true,
          get: function () {
            const rt = xhr.responseType || "";
            if (rt === "json") {
              const orig = respDesc.get.call(xhr);
              if (xhr.readyState < 4 || !orig || typeof orig !== "object") return orig;
              try {
                gmgnSearchMarkCas20AsFlap(orig);
              } catch (_j) {
                // ignore
              }
              return orig;
            }
            if (rt && rt !== "text") return respDesc.get.call(xhr);
            return patchedText();
          }
        });
      }
    } catch (_d) {
      // ignore
    }
  }

  function hostFeeItemIsDebotRow(item) {
    if (!item || typeof item !== "object") return false;
    // GMGN 搜索币带 s_tal，必须留在 GMGN 路径。
    if (Core.gmgnHasTal(item)) return false;
    const meta = item.meta && typeof item.meta === "object" ? item.meta : null;
    const extra = (meta && meta.launchpad_extra) || item.launchpad_extra;
    if (!extra || typeof extra !== "object") return false;
    const addr = String(
      item.contract || item.address || item.token_address || item.tokenAddress || ""
    ).trim();
    return /^0x[a-fA-F0-9]{40}$/i.test(addr);
  }

  function collectBscTaxSearchTokens(json) {
    const out = [];
    const seen = new Set();
    // 0.9.31：宿主数据每条都要收（尾号 4444 / brew 只靠它画徽章），只给 /modes 预取的 out 封顶 36。
    // 原先满 36 就整段停：搜索 86 条时第 37 个税币之后的 4444 一个徽章都不画（js-mcp：Horse 搜索「哭哭马」）。
    const OUT_MAX = 36;
    const visit = (raw) => {
      if (!raw || typeof raw !== "object") return;
      // Debot 新搜索 POST /api/search：地址和链只在 meta 里（{meta:{chain,address,launchpad,…},tags,…}），
      // 补到顶层，后面的 Debot 行解析（debotHostFeeFromRow 等）都读顶层地址。
      const rawMeta = raw.meta && typeof raw.meta === "object" ? raw.meta : null;
      const c =
        rawMeta && !raw.address && !raw.contract && !raw.tokenAddress && !raw.token_address && rawMeta.address
          ? Object.assign({}, raw, {
              address: rawMeta.address,
              chain: raw.chain || rawMeta.chain || ""
            })
          : raw;
      const chain = String(c.chain || c.network || c.chain_id || "").toLowerCase();
      if (chain && chain !== "bsc" && chain !== "56") return;
      if (!chain && !isBscPageContext()) return;
      const addr = String(
        c.address ||
          c.contract ||
          c.tokenAddress ||
          c.token_address ||
          c.ca ||
          ""
      ).toLowerCase();
      if (!addr || seen.has(addr)) return;
      const meta = c.meta && typeof c.meta === "object" ? c.meta : null;
      const lp = String(
        c.launchpad_platform ||
          c.launchpad ||
          c.lpp ||
          (meta && (meta.launchpad || meta.launchpad_platform)) ||
          (c.pool && c.pool.exchange) ||
          ""
      ).toLowerCase();
      const genius = lp.indexOf("genius") !== -1;
      const platId = Core.platformFromLaunchpad(lp);
      const brew = platId === "brew";
      const fourPool =
        (isFourPoolSuffix(addr) && (!lp || platId === "four" || platId === "four_pool")) ||
        isFlapCas20Addr(addr);
      const pushSearchHostFee = () => {
        try {
          if (hostFeeItemIsDebotRow(c)) collectHostFeesFromDebotRow(c);
          else collectHostFeesFromGmgnItem(c);
        } catch (_host) {
          // ignore
        }
      };
      if (brew || fourPool) {
        if (brew) {
          rememberBrewAddr(addr);
          rememberNotGeniusAddr(addr);
        }
        seen.add(addr);
        pushSearchHostFee();
        return;
      }
      if (lp && !genius) rememberNotGeniusAddr(addr);
      if (!hostFeeItemIsDebotRow(c) && gmgnSuffixPlatformMismatch(c, addr)) {
        rememberSuffixMismatchAddr(addr);
        seen.add(addr);
        return;
      }
      const suffixGenius = !lp && !brewAddrSet.has(addr) && isGeniusFunAddr(addr);
      if (!TARGET_TOKEN_RE.test(addr) && !genius && !suffixGenius) return;
      if (genius || suffixGenius) rememberGeniusFunAddr(addr);
      pushSearchHostFee();
      seen.add(addr);
      if (out.length < OUT_MAX) out.push(addr);
    };
    try {
      const data = json && json.data;
      const bags = [];
      if (data && Array.isArray(data.coins)) bags.push(data.coins);
      if (data && Array.isArray(data.list)) bags.push(data.list);
      if (data && Array.isArray(data.tokens)) bags.push(data.tokens);
      if (Array.isArray(data)) bags.push(data);
      for (let b = 0; b < bags.length; b += 1) {
        const bag = bags[b];
        for (let i = 0; i < bag.length && i < 200; i += 1) visit(bag[i]);
      }
    } catch (_walk) {
      // ignore
    }
    return out;
  }

  function collectSearchOverlayTokensFromHttp(url, text) {
    if (!searchOverlayUrlLooksUseful(url) || !text || text.length < 40) return;
    try {
      const json = nativeJsonParse(text);
      const tokens = collectBscTaxSearchTokens(json);
      // 先把 brew / 合计税率送到 content，再让搜索去打 /modes。
      flushHostFeePendingNow();
      if (!tokens.length) return;
      window.postMessage(
        { source: "flap-fee-info", type: "search-overlay-tokens", tokens },
        "*"
      );
    } catch (_e) {
      // ignore
    }
  }

  const WBNB_ADDR = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
  const ROBINHOOD_QUOTE_BY_ADDR = {
    "0x5fc5360d0400a0fd4f2af552add042d716f1d168": "USDG",
    "0xc08751e47611f035b958889557edbbe33d4a8bce": "WETH",
    "0x117cc2133c37b721f49de2a7a74833232b3b4c0c": "SPY",
    "0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea": "SPCX"
  };
  let hostFeeQuotePatchTimer = 0;
  const hostFeeQuotePatchPending = [];
  const hostFeeQuotePatchDedupe = new Map();

  function gmgnQuoteLooksNative(sym, addr, rh) {
    const s = String(sym || "").trim().toUpperCase();
    const a = String(addr || "").trim().toLowerCase();
    const nativeSym =
      !s ||
      s === "BNB" ||
      s === "WBNB" ||
      (rh && (s === "ETH" || s === "WETH"));
    const nativeAddr =
      !a ||
      a === WBNB_ADDR ||
      a === "0x0000000000000000000000000000000000000000";
    return nativeSym && nativeAddr;
  }

  function gmgnQuotePatchFromItem(item) {
    if (!item || typeof item !== "object") return null;
    const addr = gmgnAddr(item);
    if (!isHostFeeTargetItem(item)) return null;
    const q = gmgnItemQuoteFields(item);
    const quote_symbol = q.symbol;
    const quote_token = q.address;
    if (gmgnQuoteLooksNative(quote_symbol, quote_token, gmgnItemIsRobinhood(item))) {
      return null;
    }
    if (!quote_symbol && !/^0x[a-f0-9]{40}$/.test(quote_token)) return null;
    return { address: addr, quote_symbol, quote_token };
  }

  function queueHostFeeQuotePatch(patch) {
    if (!patch || !patch.address) return;
    const key = `${patch.address}|${patch.quote_symbol}|${patch.quote_token}`;
    const now = Date.now();
    const prev = hostFeeQuotePatchDedupe.get(patch.address);
    if (prev && prev.key === key && now - prev.at < HOST_FEE_DEDUPE_MS) return;
    hostFeeQuotePatchDedupe.set(patch.address, { key, at: now });
    hostFeeQuotePatchPending.push(patch);
    if (hostFeeQuotePatchTimer) return;
    hostFeeQuotePatchTimer = window.setTimeout(() => {
      hostFeeQuotePatchTimer = 0;
      const batch = hostFeeQuotePatchPending.splice(0, 48);
      if (!batch.length) return;
      try {
        window.postMessage(
          { source: "flap-fee-info", type: "host-fee-quote-patch", entries: batch },
          "*"
        );
      } catch (_pm) {
        // ignore
      }
    }, 0);
  }

  function collectGmgnPoolQuotesFromJson(json) {
    if (!json || typeof json !== "object") return;
    const data = json.data;
    let rows = null;
    if (Array.isArray(data)) rows = data;
    else if (data && Array.isArray(data.tokens)) rows = data.tokens;
    else if (Array.isArray(json.tokens)) rows = json.tokens;
    if (!rows || !rows.length) return;
    for (let i = 0; i < rows.length; i += 1) {
      const patch = gmgnQuotePatchFromItem(rows[i]);
      if (patch) queueHostFeeQuotePatch(patch);
    }
  }

  function gmgnIsFourmeme(item, tal) {
    const lp = gmgnLaunchpadFamily(item);
    if (lp.includes("fourmeme") || lp.includes("four_meme") || lp === "four") return true;
    const addr = gmgnAddr(item);
    return /ffff$/i.test(addr);
  }

  /** Four ffff：marketing+market_address 是税收钱包，不是 👨‍🍳 创作者 */
  function gmgnIsFourTaxWallet(tal, item) {
    if (!tal || typeof tal !== "object") return false;
    if (!gmgnIsFourmeme(item, tal)) return false;
    const mkt = mktToPct(tal.marketing);
    return mkt != null && mkt > 0;
  }

  function normalizeGmgnBasket(tokens) {
    const list = coerceDividendTokenList(tokens);
    const out = [];
    const multi = list.length > 1;
    for (let i = 0; i < list.length && out.length < 12; i += 1) {
      let t = list[i];
      if (typeof t === "string") t = { address: t };
      if (!t || typeof t !== "object") continue;
      const address = String(t.address || t.token || "").toLowerCase();
      const sym = gmgnTokenRowSymbol(t, multi);
      if (!sym) continue;
      out.push({
        address,
        symbol: sym.slice(0, 16),
        name: String(t.name || sym).trim().slice(0, 32)
      });
    }
    return out;
  }

  function normalizeDebotBasket(extra) {
    if (!extra || typeof extra !== "object") return [];
    let raw =
      extra.basket_assets || extra.rwa_assets || extra.stock_assets || extra.basket || [];
    if ((!Array.isArray(raw) || raw.length === 0) && Array.isArray(extra.vault_tokens)) {
      raw = extra.vault_tokens.map((addr, idx) => ({
        address: addr,
        share: Array.isArray(extra.vault_shares) ? extra.vault_shares[idx] : undefined
      }));
    }
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (let i = 0; i < raw.length && out.length < 12; i++) {
      const t = raw[i];
      if (!t || typeof t !== "object") continue;
      const address = String(t.address || t.token || "").toLowerCase();
      let sym = String(t.symbol || t.name || t.ticker || "").trim();
      if (!sym && address) {
        sym = symbolFromKnownStockAddress(address) || symbolFromKnownTokenAddress(address);
      }
      if (!sym) continue;
      sym = resolveStockBasketSymbol(sym, address);
      out.push({
        address,
        symbol: sym.slice(0, 16),
        name: String(t.name || sym).trim().slice(0, 32)
      });
    }
    return out;
  }

  const gmgnTaxInnerReuseState = new WeakMap();

  function gmgnTaxInnerStemSig(el) {
    if (!(el instanceof HTMLElement)) return "";
    const tax = el.querySelector?.(".trenches-tax") || el;
    const stems = [];
    const imgs = tax.querySelectorAll?.('img[src*="/quotes/"], img[src*="/static/quotes/"]') || [];
    for (let i = 0; i < imgs.length; i += 1) {
      const src = imgs[i].currentSrc || imgs[i].getAttribute("src") || "";
      const m = src.match(/\/quotes\/([^./?#]+)/i);
      if (m) stems.push(String(m[1] || "").toLowerCase());
    }
    return stems.join(",");
  }

  function gmgnTaxInnerStaleAfterReuse(el) {
    if (!(el instanceof HTMLElement)) return false;
    const href = gmgnAddrFromCard(el) || String(el.getAttribute("href") || "").toLowerCase();
    const step = Core.taxInnerReuseStep(gmgnTaxInnerReuseState.get(el), href, gmgnTaxInnerStemSig(el));
    gmgnTaxInnerReuseState.set(el, step.next);
    return step.stale;
  }

  function gmgnInnerInfosMatchTal(infos, tal) {
    if (!Array.isArray(infos) || !infos.length || !tal) return false;
    const dts = coerceDividendTokenList(tal.dividend_tokens);
    const addrs = new Set();
    for (let i = 0; i < dts.length; i += 1) {
      const t = dts[i];
      const a = String((t && (t.address || t.token)) || t || "").toLowerCase();
      if (/^0x[a-f0-9]{40}$/.test(a)) addrs.add(a);
    }
    const dt = tal.dividend_token;
    const dta = String((dt && typeof dt === "object" && (dt.address || dt.token)) || dt || "").toLowerCase();
    if (/^0x[a-f0-9]{40}$/.test(dta)) addrs.add(dta);
    if (!addrs.size) return false;
    return infos.every((t) => {
      const a = String(t && t.address || "").toLowerCase();
      return !a || addrs.has(a);
    });
  }

  function stockSymbolsFromTaxDom(el, source) {
    if (!(el instanceof HTMLElement)) return [];
    if (source !== "debot" && gmgnTaxInnerStaleAfterReuse(el)) return [];
    const syms = [];
    const seen = new Set();
    const pushSym = (raw) => {
      const sym = compactBasketSymbol(raw);
      const key = sym.toUpperCase();
      if (!sym || sym === "BNB" || seen.has(key)) return;
      seen.add(key);
      syms.push(sym);
    };
    if (source === "debot") {
      el.querySelectorAll(
        'img[src*="/images/share/bstocks/"], img[src*="/images/chain/designer-icons/coin/"]'
      ).forEach((img) => {
        const src = img.currentSrc || img.getAttribute("src") || "";
        const fromPath = src.match(/\/(?:bstocks|coin)\/([^./?#]+)/i);
        if (fromPath) pushSym(compactStemSymbol(fromPath[1]));
        else pushSym(img.getAttribute("alt") || "");
      });
      return syms;
    }
    const tax = el.querySelector(".trenches-tax");
    if (!tax) return syms;
    tax.querySelectorAll('img[src*="/quotes/"], img[src*="/static/quotes/"]').forEach((img) => {
      const src = img.currentSrc || img.getAttribute("src") || "";
      const m = src.match(/\/quotes\/([^./?#]+)/i);
      if (m) pushSym(compactStemSymbol(m[1]));
    });
    return syms;
  }

  function hydrateHostFeeBasket(entry, scopeEl, source) {
    if (!entry || !entry.is_vault) return entry;
    const assets = Array.isArray(entry.basket_assets) ? entry.basket_assets : [];
    if (
      isSingleAssetStockVault(entry) &&
      assets.length === 1 &&
      compactBasketSymbol(assets[0]?.symbol || "")
    ) {
      return entry;
    }
    // 空篮子一律不从 Tax DOM 发明成分（含 flap_stocks 尚未推到 dividend_tokens）
    if (assets.length === 0) return entry;
    const domSyms = stockSymbolsFromTaxDom(scopeEl, source)
      .map((s) => compactBasketSymbol(s))
      .filter(Boolean);
    if (!domSyms.length) {
      // 无 DOM 时仍可用已知地址补符号
      let changed = false;
      const next = assets.map((row) => {
        if (!row || typeof row !== "object" || row.symbol) return row;
        const fromAddr = symbolFromKnownStockAddress(row.address);
        if (!fromAddr) return row;
        changed = true;
        const sym = resolveStockBasketSymbol(fromAddr, row.address);
        return { ...row, symbol: sym, name: row.name || sym };
      });
      if (!changed) return entry;
      const out = { ...entry, basket_assets: dedupeBasketAssets(next) };
      if (out.__needsChain && basketSymbolsReady(next) && !basketLikelyTruncated(next, out)) {
        out.__needsChain = false;
      }
      return out;
    }
    const next = mergeBasketWithTaxDomSymbols(assets, domSyms, entry);
    const out = {
      ...entry,
      basket_assets: next,
      is_stocks_vault: entry.is_stocks_vault === true || next.length >= 2
    };
    if (out.__needsChain && basketSymbolsReady(next) && !basketLikelyTruncated(next, out)) {
      out.__needsChain = false;
    }
    return out;
  }

  /** 首帧粗判（需报价地址）；content 同名函数另认 WBNB 分红/报价名就绪，两者有意不同，勿合并。 */
  function hostFeePaintComplete(entry) {
    if (!entry) return false;
    if (entry.__poolOnly === true || entry.platform === "four_pool") {
      return Boolean(String(entry.quote_symbol || "").trim());
    }
    const bps =
      (Number(entry.dividend_bps) || 0) +
      (Number(entry.market_bps) || 0) +
      (Number(entry.gift_bps) || 0) +
      (Number(entry.deflation_bps) || 0) +
      (Number(entry.lp_bps) || 0) +
      (Number(entry.giggle_charity_bps) || 0) +
      (Number(entry.binance_charity_bps) || 0);
    if (bps <= 0) return false;
    const qTok = String(entry.quote_token || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(qTok)) return false;
    if ((Number(entry.dividend_bps) || 0) > 0 && !String(entry.dividend_symbol || "").trim()) {
      return false;
    }
    if (entry.is_stocks_vault && !basketSymbolsReady(entry.basket_assets)) return false;
    return true;
  }

  function finalizeHostFeeEntry(entry) {
    if (!entry) return entry;
    // giggle fund / Binance Charity 的 market 份额改成 🎓/💛，别画成 👨‍🍳。
    if (typeof Core.reclassNamedTaxFund === "function") Core.reclassNamedTaxFund(entry);
    const isStockVault =
      entry.is_stocks_vault === true ||
      (Array.isArray(entry.basket_assets) && entry.basket_assets.length >= 2);
    if (hostFeeBasketNeedsHydration(entry.basket_assets, isStockVault, entry)) {
      entry.__needsChain = true;
    } else if (isStockVault && basketSymbolsReady(entry.basket_assets)) {
      entry.__needsChain = false;
      entry.__awaitSecurity = false;
    }
    if (basketLikelyTruncated(entry.basket_assets, entry)) {
      const n = Array.isArray(entry.basket_assets) ? entry.basket_assets.length : 0;
      if (n >= 3) {
        entry.__awaitSecurity = true;
        entry.__basketPendingUntil = Date.now() + 12000;
      }
    } else if (!entry.__needsChain) {
      entry.__awaitSecurity = false;
      entry.__basketPendingUntil = 0;
    }
    entry.__paintComplete = hostFeePaintComplete(entry);
    if (
      entry.__poolOnly === true ||
      entry.platform === "brew" ||
      entry.platform === "four_pool" ||
      entry.__pons_v2 === true
    ) {
      entry.__needsChain = false;
    }
    return entry;
  }

  function gmgnSecurityTaxBps(item) {
    const bags = [];
    const push = (obj) => {
      if (obj && typeof obj === "object") bags.push(obj);
    };
    // item.s 在战壕里经常是 symbol 字符串，不能当 security。
    push(item);
    push(item && item.f);
    push(item && item.security);
    push(item && item.s);
    const f = item && item.f;
    push(f && f.security);
    push(f && f.s);
    const tax = Core.gmgnDisplayedTaxBps(bags);
    return { buy: tax.buy_tax_bps, sell: tax.sell_tax_bps };
  }

  function hostFeeSig(entry) {
    if (!entry) return "";
    return [
      entry.dividend_bps || 0,
      entry.market_bps || 0,
      entry.gift_bps || 0,
      entry.deflation_bps || 0,
      entry.lp_bps || 0,
      entry.giggle_charity_bps || 0,
      entry.binance_charity_bps || 0,
      entry.is_vault ? 1 : 0,
      entry.buy_tax_bps || 0,
      entry.sell_tax_bps || 0,
      (entry.basket_assets || []).length,
      (entry.basket_assets || []).map((b) => b.symbol).join("+"),
      entry.quote_symbol || "",
      entry.quote_token || "",
      entry.dividend_symbol || "",
      entry.tax_symbol || "",
      entry.platform || "",
      entry.__poolOnly ? 1 : 0,
      entry.flap_hook_kind || "",
      entry.flap_platform_bps || 0,
      entry.flap_cut_known ? 1 : 0,
      (entry.third_party_tool_addrs || []).join("+"),
      entry.vault_to_wallet === true ? 1 : entry.vault_to_wallet === false ? 0 : -1
    ].join("|");
  }

  function hostFeeKind(entry) {
    const d = Number(entry && entry.dividend_bps) || 0;
    const m = Number(entry && entry.market_bps) || 0;
    if (d > 0 && m <= 0) return "holder";
    if (m > 0 && d <= 0) return "creator";
    if (d > 0 && m > 0) return "hybrid";
    return "";
  }

  function flushHostFeePendingNow() {
    if (hostFeeFlushTimer) {
      window.clearTimeout(hostFeeFlushTimer);
      hostFeeFlushTimer = 0;
    }
    while (hostFeePending.length > 0) {
      const batch = hostFeePending.splice(0, 48);
      if (!batch.length) break;
      try {
        window.postMessage(
          { source: "flap-fee-info", type: "host-fee-map", entries: batch },
          "*"
        );
      } catch (_pm) {
        // ignore
      }
    }
  }

  function queueHostFeeEntry(entry) {
    if (!entry || !entry.address) return;
    const pons = entry.__pons_v2 === true;
    const genius = entry.__geniusfun === true;
    const plat = String(entry.platform || "");
    const poolHost = plat === "brew" || plat === "four_pool" || entry.__poolOnly === true;
    if (!TARGET_TOKEN_RE.test(entry.address) && !pons && !genius && !poolHost) return;
    const addr = String(entry.address).toLowerCase();
    if (plat === "brew") {
      rememberBrewAddr(addr);
      rememberNotGeniusAddr(addr);
    }
    if (genius && plat !== "brew") rememberGeniusFunAddr(addr);
    if (pons) {
      rhFeeDone.add(addr);
      if (rhFeeDone.size > 400) {
        const first = rhFeeDone.keys().next().value;
        if (first) rhFeeDone.delete(first);
      }
    }
    const sig = hostFeeSig(entry);
    const prev = hostFeeDedupe.get(addr);
    const now = Date.now();
    rememberHostFeeReplay(entry);
    if (prev && prev.sig === sig && now - prev.at < HOST_FEE_DEDUPE_MS) return;
    hostFeeDedupe.set(addr, { sig, at: now, kind: hostFeeKind(entry) });
    hostFeePending.push(entry);
    try {
      if (hostFeeEntryShouldHide(entry)) {
        hideAddrSet.add(addr);
        ncKeepPool.delete(addr);
      } else if (isTaxRecvAllowlisted(hostFeeRecvAddrs(entry))) {
        // 后到的收款地址命中白名单：去掉此前按厨师比例塞进集合的 CA
        hideAddrSet.delete(addr);
      }
    } catch (_hide) {
      // ignore
    }
    try {
      window.__flapFeeLastHostFeeQ = {
        t: now,
        addr,
        div: Number(entry.dividend_bps) || 0,
        mkt: Number(entry.market_bps) || 0,
        vault: entry.is_vault === true,
        needs: entry.__needsChain === true,
        src: entry.source || ""
      };
    } catch (_q) {
      // ignore
    }
    if (!hostFeeClientReady) {
      if (!hostFeeHelloWaitTimer) {
        hostFeeHelloWaitTimer = window.setTimeout(() => {
          hostFeeHelloWaitTimer = 0;
          markHostFeeClientReady("timeout");
        }, HOST_FEE_HELLO_WAIT_MS);
      }
      return;
    }
    if (hostFeeFlushTimer) return;
    hostFeeFlushTimer = window.setTimeout(() => {
      hostFeeFlushTimer = 0;
      flushHostFeePendingNow();
    }, 0);
  }

  function gmgnGeniusRecipientKind(row, tal) {
    if (!row || typeof row !== "object") return "creator";
    if (row.is_vault === true || row.is_vault === 1 || row.is_vault === "true") {
      return "gift";
    }
    const alias = String(
      (row.alias && (row.alias.zhCN || row.alias.en || row.alias.zhTW)) ||
        row.name ||
        row.role ||
        ""
    );
    if (/vault|金库|金庫|foundation|基金/i.test(alias)) return "gift";
    if (/platform|平台/i.test(alias)) return "platform";
    if (/dev|chef|creator|创始|营销/i.test(alias)) return "creator";
    const addr = String(row.address || "").toLowerCase();
    const vaultAddr = String((tal && (tal.market_address || tal.vault_address)) || "").toLowerCase();
    if (addr && vaultAddr && addr === vaultAddr && isGmgnVaultTal(tal)) return "gift";
    return "creator";
  }

  /**
   * js-mcp：Genius s_tal.marketing 是税内营销桶（常见 0.875），burn_rate=0.125。
   * marketing_recipients.share 是桶内占比：
   *   金库 Foundation Vault 4/7 → gift 50%
   *   Dev 1/7 → 👨‍🍳 12.5%（无金库时 Dev 5/7 → 62.5%）
   *   Genius Platform 2/7 → 平台 25%，不进徽章
   */
  function gmgnGeniusSplitFromTal(tal) {
    const marketing = ratioToBps(
      pickTalField(tal, ["marketing", "marketing_tax", "mktx"])
    );
    const burn = ratioToBps(
      pickTalField(tal, ["burn", "burn_rate", "brtx", "deflation"])
    );
    const recs = Array.isArray(tal && tal.marketing_recipients)
      ? tal.marketing_recipients
      : [];
    let gift_bps = 0;
    let market_bps = 0;
    let is_vault = isGmgnVaultTal(tal);
    if (recs.length) {
      for (let i = 0; i < recs.length; i += 1) {
        const row = recs[i];
        const share = Number(row && row.share);
        if (!(share > 0) || !Number.isFinite(share)) continue;
        const part = Math.round(marketing * share);
        if (part <= 0) continue;
        const kind = gmgnGeniusRecipientKind(row, tal);
        if (kind === "gift") {
          gift_bps += part;
          is_vault = true;
        } else if (kind === "platform") {
          // 平台税不进徽章（对齐链上 platform_bps）
        } else {
          market_bps += part;
        }
      }
    } else if (is_vault) {
      gift_bps = marketing;
    } else {
      market_bps = marketing;
    }
    const vtx = ratioToBps(pickTalField(tal, ["vtx", "vault_tax"]));
    if (vtx > 0 && gift_bps <= 0) {
      gift_bps = vtx;
      is_vault = true;
      if (market_bps >= vtx) market_bps -= vtx;
    }
    return {
      gift_bps,
      market_bps,
      deflation_bps: burn,
      is_vault,
      splitReady: recs.length >= 2 || gift_bps > 0
    };
  }

  function gmgnGeniusStubFromItem(item, addr) {
    const tax = gmgnSecurityTaxBps(item);
    const quote_symbol = gmgnResolveQuoteSymbol(item, null);
    const quote_token = String(
      item.launch_quote_address ||
        item.qa ||
        item.quote_address ||
        (item.pool && (item.pool.quote_address || item.pool.token1_address)) ||
        ""
    ).toLowerCase();
    return {
      address: addr,
      source: "gmgn",
      dividend_bps: 0,
      market_bps: 0,
      deflation_bps: 0,
      lp_bps: 0,
      giggle_charity_bps: 0,
      binance_charity_bps: 0,
      is_vault: false,
      is_stocks_vault: false,
      buy_tax_bps: tax.buy,
      sell_tax_bps: tax.sell,
      quote_symbol,
      quote_token,
      __geniusfun: true,
      __needsChain: true
    };
  }

  /**
   * CAS20 的 Flap 池子就是发射报价（曲线和迁移后的 V4 池同一种币）。
   * GMGN 搜索的 quote_address 是当前主交易对（js-mcp：吉祥羊 …f367777 搜索里是 USDT，战壕是 BNB），优先 launch_quote_address。
   */
  function cas20QuoteFields(item) {
    const base = gmgnItemQuoteFields(item);
    const f = item && item.f && typeof item.f === "object" ? item.f : null;
    const lqa = String(
      (item && item.launch_quote_address) || (f && f.launch_quote_address) || ""
    ).toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(lqa) || /^0x0{40}$/.test(lqa) || base.address === lqa) {
      return base;
    }
    if (lqa === WBNB_ADDR) return { symbol: "BNB", address: lqa };
    return {
      symbol: symbolFromKnownTokenAddress(lqa, false) || symbolFromKnownStockAddress(lqa) || "",
      address: lqa
    };
  }

  function gmgnPoolOnlyFromItem(item, addr, platform) {
    const q = platform === "flap_cas20" ? cas20QuoteFields(item) : gmgnItemQuoteFields(item);
    const tax = gmgnSecurityTaxBps(item);
    return finalizeHostFeeEntry({
      address: addr,
      source: "gmgn",
      dividend_bps: 0,
      market_bps: 0,
      gift_bps: 0,
      deflation_bps: 0,
      lp_bps: 0,
      giggle_charity_bps: 0,
      binance_charity_bps: 0,
      is_vault: false,
      is_stocks_vault: false,
      buy_tax_bps: tax.buy,
      sell_tax_bps: tax.sell,
      basket_assets: [],
      quote_symbol: q.symbol,
      quote_token: q.address,
      dividend_symbol: "",
      tax_symbol: gmgnItemSelfSymbol(item),
      __needsChain: false,
      __poolOnly: true,
      __pons_v2: false,
      __geniusfun: false,
      platform
    });
  }

  function gmgnHostFeeFromItem(item) {
    const addr = gmgnAddr(item);
    if (addr && gmgnSuffixPlatformMismatch(item, addr)) {
      rememberSuffixMismatchAddr(addr);
      return null;
    }
    const pons = gmgnIsPonsV2(item);
    const plat = gmgnNormalizePlatform(item);
    const knownBrew = Boolean(addr) && (plat === "brew" || brewAddrSet.has(addr));
    const fourPool =
      Boolean(addr) &&
      isFourPoolSuffix(addr) &&
      !gmgnItemIsRobinhood(item) &&
      (!plat || plat === "four" || plat === "four_pool");
    if (fourPool) return gmgnPoolOnlyFromItem(item, addr, "four_pool");
    // Flap CAS20：没有代币税，只画底池 + CAS20，不打 /modes。
    if (addr && isFlapCas20Addr(addr) && !gmgnItemIsRobinhood(item)) {
      return gmgnPoolOnlyFromItem(item, addr, "flap_cas20");
    }
    // Flap Hook 代币（0.9.40）：GMGN 标了 flap_lp_burn、又没有代币税分配 → 直接画 🔥LP，不打 /modes。
    // 机制参数（费率 / 销毁节奏）只在链上，悬浮时再按需问一次。
    const hookKind = addr && TARGET_TOKEN_RE.test(addr) ? Core.gmgnFlapHookKind(item) : "";
    if (hookKind && !gmgnItemIsRobinhood(item) && !Core.gmgnHasTal(item)) {
      const entry = gmgnPoolOnlyFromItem(item, addr, "flap");
      entry.__poolOnly = false;
      entry.flap_hook_kind = hookKind;
      return entry;
    }
    if (knownBrew) {
      rememberBrewAddr(addr);
      rememberNotGeniusAddr(addr);
    }
    const genius =
      !knownBrew &&
      ((plat === "geniusfun" && gmgnItemIsBsc(item)) ||
        (!plat && !brewAddrSet.has(addr) && isGeniusFunAddr(addr)));
    if (pons) {
      if (!addr) return null;
    } else if (knownBrew || genius) {
      if (!addr) return null;
    } else if (!TARGET_TOKEN_RE.test(addr)) {
      return null;
    }
    const tal = gmgnTal(item);
    if (knownBrew && (!tal || typeof tal !== "object")) {
      return gmgnPoolOnlyFromItem(item, addr, "brew");
    }
    if (genius && (!tal || typeof tal !== "object")) {
      return gmgnGeniusStubFromItem(item, addr);
    }
    if (!tal || typeof tal !== "object") {
      // 搜索和首帧经常没有 s_tal，但卡片 Tax 已经是合计税率。先记下，/modes 不能把它盖小。
      const taxOnly = gmgnSecurityTaxBps(item);
      if ((taxOnly.buy > 0 || taxOnly.sell > 0) && TARGET_TOKEN_RE.test(addr)) {
        return finalizeHostFeeEntry({
          address: addr,
          source: "gmgn",
          dividend_bps: 0,
          market_bps: 0,
          gift_bps: 0,
          deflation_bps: 0,
          lp_bps: 0,
          giggle_charity_bps: 0,
          binance_charity_bps: 0,
          is_vault: false,
          is_stocks_vault: false,
          buy_tax_bps: taxOnly.buy,
          sell_tax_bps: taxOnly.sell,
          basket_assets: [],
          quote_symbol: gmgnResolveQuoteSymbol(item, null),
          quote_token: gmgnItemQuoteFields(item).address,
          dividend_symbol: "",
          tax_symbol: gmgnItemSelfSymbol(item),
          __needsChain: true,
          __poolOnly: false,
          __pons_v2: false,
          __geniusfun: false,
          platform: Core.platformFromSuffix(addr)
        });
      }
      return null;
    }
    let dividend_bps = ratioToBps(
      pickTalField(tal, [
        "dividend",
        "dvtx",
        "dividend_tax",
        "holder_tax",
        "holder",
        "dividend_pct",
        "dividend_rate"
      ])
    );
    let market_bps = 0;
    let deflation_bps = 0;
    let gift_bps = 0;
    let geniusSplitReady = false;
    if (genius) {
      const split = gmgnGeniusSplitFromTal(tal);
      gift_bps = split.gift_bps;
      market_bps = split.market_bps;
      deflation_bps = split.deflation_bps;
      geniusSplitReady = split.splitReady;
    } else {
      market_bps = ratioToBps(
        pickTalField(tal, [
          "marketing",
          "marketing_tax",
          "mktx",
          "dev_tax",
          "dev",
          "market",
          "founder"
        ])
      );
      deflation_bps = ratioToBps(
        pickTalField(tal, ["burn", "burn_rate", "brtx", "deflation"])
      );
    }
    const lp_bps = ratioToBps(
      pickTalField(tal, ["liquidity", "lp", "lp_tax", "lqtx", "liquidity_tax"])
    );
    const giggle_charity_bps = ratioToBps(
      pickTalField(tal, ["giggle_charity_tax", "giggle_charity", "giggle"])
    );
    const binance_charity_bps = ratioToBps(
      pickTalField(tal, ["binance_charity_tax", "binance_charity", "binance"])
    );
    let basket_assets = normalizeGmgnBasket(tal.dividend_tokens);
    const vaultKind = gmgnVaultKind(tal, item);
    let is_vault =
      isGmgnVaultTal(tal) ||
      vaultKind === "stock" ||
      vaultKind === "tax" ||
      (genius && gift_bps > 0);
    let is_stocks_vault = vaultKind === "stock" || basket_assets.length >= 2;
    const nativeOnlyBasket =
      basket_assets.length > 0 &&
      basket_assets.every(
        (a) =>
          gmgnAddrIsNativeQuote(a && a.address) ||
          /^(BNB|WBNB)$/i.test(String((a && a.symbol) || ""))
      );
    if (nativeOnlyBasket && !gmgnIsFlapStocksLaunchpad(item)) {
      is_stocks_vault = false;
      if (is_vault) basket_assets = [];
    }
    // 币股常把 FXION 写在 dividend_tokens / dividend，宿主 tooltip 仍是「税收钱包-金库」
    if (is_stocks_vault && market_bps <= 0 && dividend_bps > 0) {
      market_bps = dividend_bps;
      dividend_bps = 0;
      is_vault = true;
    }
    const tax = gmgnSecurityTaxBps(item);
    const quote_symbol = gmgnResolveQuoteSymbol(item, tal);
    const divAddr = gmgnDividendTokenAddr(tal);
    const selfSym = gmgnItemSelfSymbol(item);
    let dividend_symbol = "";
    if (!is_stocks_vault) {
      dividend_symbol = resolveKnownDividendSymbol(
        divAddr,
        addr,
        selfSym,
        gmgnItemIsRobinhood(item)
      );
      if (!dividend_symbol) {
        const fromTal = gmgnResolveDividendSymbol(item, tal, basket_assets);
        const fromTalCompact = compactBasketSymbol(fromTal);
        const selfCompact = compactBasketSymbol(selfSym);
        const nativeDiv =
          !divAddr ||
          divAddr === WBNB_ADDR ||
          divAddr === "0x0000000000000000000000000000000000000000";
        // 任意分红币：拉丁 ticker 或中文名都可以；WBNB 不要用发射中文名冒充。
        if (fromTal && fromTalCompact && (!sameSymbol(fromTalCompact, selfCompact) || !nativeDiv)) {
          dividend_symbol = fromTal;
        }
      }
    }
    const totalBps =
      dividend_bps +
      market_bps +
      deflation_bps +
      lp_bps +
      giggle_charity_bps +
      binance_charity_bps;
    const isStockVault = is_stocks_vault || basket_assets.length >= 2;
    const ask = hostFeeShouldAskChain(
      {
        dividend_bps,
        market_bps,
        gift_bps,
        deflation_bps,
        lp_bps,
        giggle_charity_bps,
        binance_charity_bps,
        is_vault,
        is_stocks_vault,
        basket_assets,
        __geniusfun: genius
      },
      item
    );
    const dividendNeedsChain =
      dividend_bps > 0 && !is_vault && !is_stocks_vault && !dividend_symbol;
    const vaultNeedsBasket = is_stocks_vault && !basketSymbolsReady(basket_assets);
    const needsChain = pons
      ? false
      : totalBps <= 0 ||
        dividendNeedsChain ||
        vaultNeedsBasket ||
        ask ||
        // 有第三方工具收款方、却没有分红可并：宿主口径不可信，交给 /modes。
        tal.third_party_tool_unresolved === true ||
        hostFeeBasketNeedsHydration(basket_assets, isStockVault, {
          is_vault,
          is_stocks_vault,
          market_bps,
          dividend_bps
        });
    return finalizeHostFeeEntry({
      address: addr,
      source: "gmgn",
      dividend_bps,
      market_bps,
      gift_bps,
      deflation_bps,
      lp_bps,
      giggle_charity_bps,
      binance_charity_bps,
      is_vault,
      is_stocks_vault,
      buy_tax_bps: tax.buy,
      sell_tax_bps: tax.sell,
      basket_assets,
      vault_address: String(tal.market_address || tal.vault_address || "")
        .trim()
        .toLowerCase(),
      recv_addrs: Core.taxRecvAddresses(item, tal),
      flap_platform_bps: Number(tal.flap_platform_bps) || 0,
      // 第三方工具：份额已并回分红（链上口径），地址只给悬浮窗展示。
      third_party_tool_bps: Number(tal.third_party_tool_bps) || 0,
      third_party_tool_addrs: Array.isArray(tal.third_party_tool_addrs)
        ? tal.third_party_tool_addrs.slice(0, 4)
        : [],
      // 这包能否确定平台份额：剔过平台、带收款方列表、或 HTTP 完整记录（dev_fee）。
      // 「新创建」推送不带收款方，不能当成「没有平台份额」。
      flap_cut_known:
        tal.flap_platform_bps != null ||
        Array.isArray(gmgnRawTal(item) && gmgnRawTal(item).marketing_recipients) ||
        "dev_fee" in tal,
      // 只有 🎁 金库币才有这个标记；非金库给 null，不写缓存。
      vault_to_wallet: tal.is_vault === true ? gmgnVaultPaysWallet(tal, addr) : null,
      quote_symbol,
      quote_token: gmgnItemQuoteFields(item).address,
      dividend_token: divAddr,
      dividend_symbol,
      tax_symbol: selfSym,
      top_payout_symbol: hostFeeTopPayoutSymbol({
        dividend_bps,
        market_bps,
        gift_bps,
        deflation_bps,
        lp_bps,
        giggle_charity_bps,
        binance_charity_bps,
        is_vault,
        dividend_symbol,
        quote_symbol,
        tax_symbol: selfSym
      }),
      __needsChain: knownBrew ? false : genius ? !geniusSplitReady : needsChain,
      __poolOnly: false,
      __pons_v2: pons,
      __geniusfun: knownBrew ? false : genius,
      // 平台只在 page-hook 判定一次；content 以 entry.platform 为准（点击跳转 / 平台集合）
      platform: knownBrew
        ? "brew"
        : pons
          ? gmgnIsLongxyzWithTal(item)
            ? "longxyz"
            : "pons_v2"
          : genius
            ? "geniusfun"
            : Core.platformSpec(plat)
              ? plat
              : Core.platformFromSuffix(addr)
    });
  }

  function debotRowSelfSymbol(row, meta) {
    const extra = (meta && meta.launchpad_extra) || row?.launchpad_extra || {};
    const raw = String(
      row?.symbol ||
        row?.name ||
        meta?.symbol ||
        meta?.name ||
        extra.symbol ||
        extra.name ||
        ""
    ).trim();
    if (!raw) return "";
    return compactBasketSymbol(raw) || raw.slice(0, 6);
  }

  function debotDividendTokenAddr(extra) {
    if (!extra || typeof extra !== "object") return "";
    return String(
      extra.dividend_token || extra.holder_token || extra.reward_token || ""
    )
      .trim()
      .toLowerCase();
  }

  function debotRowChain(row) {
    if (!row || typeof row !== "object") return "";
    const direct = String(row.chain || "").trim().toLowerCase();
    if (direct) return direct;
    const meta = row.meta && typeof row.meta === "object" ? row.meta : null;
    return String(meta?.chain || "").trim().toLowerCase();
  }

  function debotRowIsBsc(row) {
    const chain = debotRowChain(row);
    if (chain === "bsc") return true;
    if (chain && chain !== "bsc") return false;
    const href = String(row.href || row.url || row.path || row.token_url || row.link || "");
    if (/\/token\/bsc\/|\/bsc\/token\//i.test(href)) return true;
    if (/\/token\/robinhood\/|\/robinhood\/token\//i.test(href)) return false;
    if (debotRowIsGeniusFun(row)) return true;
    const addr = String(
      row.contract || row.tokenAddress || row.token_address || row.address || ""
    )
      .trim()
      .toLowerCase();
    if (isFourPoolSuffix(addr)) return true;
    if (Core.platformFromLaunchpad(debotRowLaunchpad(row)) === "brew") return true;
    return TARGET_TOKEN_RE.test(addr) || isGeniusFunSuffix(addr);
  }

  function debotRowLaunchpad(row) {
    if (!row || typeof row !== "object") return "";
    const meta = row.meta && typeof row.meta === "object" ? row.meta : null;
    return String((meta && meta.launchpad) || row.launchpad || "")
      .trim()
      .toLowerCase();
  }

  function debotRowIsPonsV2(row) {
    const lp = debotRowLaunchpad(row);
    return lp === "pons_v2" || lp.indexOf("pons_v2") !== -1;
  }

  const DEBOT_RH_SKIP_TTL_MS = 45000;
  const debotRhSkipAt = new Map();
  /** ranks/host-fee 已处理过的 RH 卡：DOM tap 不再扒 fiber */
  const rhFeeDone = new Set();
  /** 已处理则跳过。首帧厨师在 12s 内再扫，接住迟到分红（刷新才对的那类）。
   *  content 发现 TaxAllocationIcon 与 kind 对打时可 force 清 rhFeeDone 再扫。 */
  function rhFeeScanSkip(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a) || !rhFeeDone.has(a)) return false;
    const prev = hostFeeDedupe.get(a);
    if (!prev || prev.kind !== "creator") return true;
    const at = typeof prev.at === "number" ? prev.at : 0;
    if (!at) return true;
    const age = Date.now() - at;
    if (age < 400) return true;
    if (age > 12000) return true;
    return false;
  }
  const ponsSkipPending = [];
  const ponsSkipPendingSeen = new Set();
  let ponsSkipFlushTimer = 0;

  function flushPonsSkipPending() {
    ponsSkipFlushTimer = 0;
    if (!ponsSkipPending.length) return;
    const addrs = ponsSkipPending.splice(0, 64);
    try {
      window.postMessage(
        { source: "flap-fee-info", type: "pons-skip-map", addrs },
        "*"
      );
    } catch (_pm) {
      // ignore
    }
    if (ponsSkipPending.length) {
      ponsSkipFlushTimer = window.setTimeout(flushPonsSkipPending, 0);
    }
  }

  function queuePonsSkipAddr(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a) || rhFeeDone.has(a)) return;
    if (brewAddrSet.has(a) || isFourPoolSuffix(a)) return;
    if (TARGET_TOKEN_RE.test(a) || isGeniusFunAddr(a)) return;
    debotRememberRhSkip(addr);
    if (ponsSkipPendingSeen.has(a)) return;
    ponsSkipPendingSeen.add(a);
    ponsSkipPending.push(a);
    if (ponsSkipFlushTimer) return;
    ponsSkipFlushTimer = window.setTimeout(flushPonsSkipPending, 0);
  }

  function debotRememberRhSkip(addr) {
    const a = String(addr || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(a)) return;
    debotRhSkipAt.set(a, Date.now());
    if (debotRhSkipAt.size <= 400) return;
    const now = Date.now();
    for (const [k, t] of debotRhSkipAt) {
      if (now - t > DEBOT_RH_SKIP_TTL_MS) debotRhSkipAt.delete(k);
      if (debotRhSkipAt.size <= 300) break;
    }
  }

  function debotRhSkipFresh(addr) {
    const a = String(addr || "").toLowerCase();
    const t = debotRhSkipAt.get(a);
    if (!t) return false;
    if (Date.now() - t > DEBOT_RH_SKIP_TTL_MS) {
      debotRhSkipAt.delete(a);
      return false;
    }
    return true;
  }

  function debotClearRhSkip(addr) {
    const a = String(addr || "").toLowerCase();
    if (!a) return;
    debotRhSkipAt.delete(a);
    ponsSkipPendingSeen.delete(a);
  }

  const DEBOT_REAL_POOL_QUOTE = new Set([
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

  function debotRealPoolQuoteSymbol(raw) {
    const s = String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (!s || !DEBOT_REAL_POOL_QUOTE.has(s)) return "";
    return s === "WBNB" ? "BNB" : s;
  }

  function debotRowIsGeniusFun(row) {
    const lp = debotRowLaunchpad(row);
    return lp.indexOf("genius") !== -1;
  }

  function debotPoolOnlyFromRow(row, addr, platform) {
    const meta = row.meta && typeof row.meta === "object" ? row.meta : null;
    const extra = (meta && meta.launchpad_extra) || row.launchpad_extra;
    const ex = extra && typeof extra === "object" ? extra : {};
    const quote_token = String(
      ex.base_token || ex.quote_token || ex.quote_address || row.quote_address || row.base_token || ""
    )
      .trim()
      .toLowerCase();
    let quote_symbol = String(
      ex.base_token_symbol || ex.quote_symbol || row.quote_symbol || ""
    ).trim();
    if (/\.png|\.jpg|https?:/i.test(quote_symbol)) quote_symbol = "";
    if (!quote_symbol && /^0x[a-f0-9]{40}$/.test(quote_token)) {
      quote_symbol = symbolFromKnownTokenAddress(quote_token, false) || "";
    }
    if (/^WBNB$/i.test(quote_symbol)) quote_symbol = "BNB";
    const tax = Core.debotDisplayedTaxBps(row, ex);
    return finalizeHostFeeEntry({
      address: addr,
      source: "debot",
      dividend_bps: 0,
      market_bps: 0,
      gift_bps: 0,
      deflation_bps: 0,
      lp_bps: 0,
      giggle_charity_bps: 0,
      binance_charity_bps: 0,
      is_vault: false,
      is_stocks_vault: false,
      buy_tax_bps: tax.buy_tax_bps,
      sell_tax_bps: tax.sell_tax_bps,
      basket_assets: [],
      quote_symbol,
      quote_token,
      dividend_symbol: "",
      tax_symbol: debotRowSelfSymbol(row, meta),
      __needsChain: false,
      __poolOnly: true,
      __pons_v2: false,
      __geniusfun: false,
      platform
    });
  }

  function debotHostFeeFromRow(row) {
    if (!row || typeof row !== "object") return null;
    const pons = debotRowIsPonsV2(row);
    const rhRow = debotRowChain(row) === "robinhood" || pons;
    if (!debotRowIsBsc(row) && !pons) return null;
    const addr = String(
      row.contract || row.tokenAddress || row.token_address || row.address || ""
    )
      .trim()
      .toLowerCase();
    const lp = debotRowLaunchpad(row);
    const platId = Core.platformFromLaunchpad(lp);
    const brew = platId === "brew";
    const fourPool =
      isFourPoolSuffix(addr) && (!lp || platId === "four" || platId === "four_pool");
    if (debotRowIsBsc(row) && isFlapCas20Addr(addr)) {
      return debotPoolOnlyFromRow(row, addr, "flap_cas20");
    }
    if ((brew || fourPool) && /^0x[a-f0-9]{40}$/.test(addr)) {
      if (brew) {
        rememberBrewAddr(addr);
        rememberNotGeniusAddr(addr);
      }
      const poolMeta = row.meta && typeof row.meta === "object" ? row.meta : null;
      const poolExtra = (poolMeta && poolMeta.launchpad_extra) || row.launchpad_extra;
      const poolEx = poolExtra && typeof poolExtra === "object" ? poolExtra : {};
      // 4444 只画底池。brew 没有分配时同样只画底池；有 *_pct 再往下画分红。
      if (fourPool || !debotExtraHasAllocation(poolEx)) {
        return debotPoolOnlyFromRow(row, addr, brew ? "brew" : "four_pool");
      }
    }
    const genius =
      (debotRowIsGeniusFun(row) && debotRowIsBsc(row)) ||
      (!brewAddrSet.has(addr) && isGeniusFunAddr(addr));
    if (pons) {
      if (!/^0x[a-f0-9]{40}$/.test(addr)) return null;
    } else if (genius) {
      if (!/^0x[a-f0-9]{40}$/.test(addr)) return null;
    } else if (!TARGET_TOKEN_RE.test(addr) && !brew) {
      return null;
    }
    const meta = row.meta && typeof row.meta === "object" ? row.meta : null;
    const extra = (meta && meta.launchpad_extra) || row.launchpad_extra;
    if (genius) {
      const ex = extra && typeof extra === "object" ? extra : {};
      const quote_token = String(
        ex.base_token || ex.quote_token || ex.quote_address || ""
      )
        .trim()
        .toLowerCase();
      let quote_symbol = String(ex.base_token_symbol || ex.quote_symbol || "").trim();
      if (/\.png|\.jpg|https?:/i.test(quote_symbol)) quote_symbol = "";
      return {
        address: addr,
        source: "debot",
        dividend_bps: 0,
        market_bps: 0,
        deflation_bps: 0,
        lp_bps: 0,
        giggle_charity_bps: 0,
        binance_charity_bps: 0,
        gift_bps: 0,
        is_vault: false,
        is_stocks_vault: false,
        buy_tax_bps: Core.debotDisplayedTaxBps(row, ex).buy_tax_bps,
        sell_tax_bps: Core.debotDisplayedTaxBps(row, ex).sell_tax_bps,
        quote_token,
        quote_symbol,
        __geniusfun: true,
        __needsChain: true
      };
    }
    if (!extra || typeof extra !== "object") return null;
    const dividend_bps = pctToBps(extra.dividend_pct ?? extra.holder_pct);
    const is_vault_early =
      extra.is_vault === true ||
      extra.is_stocks_vault === true ||
      debotVaultKind(extra) === "tax" ||
      debotVaultKind(extra) === "stock";
    const market_bps = pctToBps(
      is_vault_early ? debotVaultMarketPct(extra) : debotChefPct(extra)
    );
    const deflation_bps = pctToBps(extra.burn_pct);
    const lp_bps = pctToBps(extra.liquidity_pct ?? extra.lp_pct);
    const giggle_charity_bps = pctToBps(
      extra.giggle_charity_pct ?? extra.giggle_pct ?? extra.rate_giggle_charity
    );
    const binance_charity_bps = pctToBps(
      extra.binance_charity_pct ?? extra.binance_pct ?? extra.rate_binance_charity
    );
    const is_vault =
      extra.is_vault === true ||
      extra.is_stocks_vault === true ||
      debotVaultKind(extra) === "tax" ||
      debotVaultKind(extra) === "stock";
    const basket_assets = normalizeDebotBasket(extra);
    const is_stocks_vault = extra.is_stocks_vault === true || basket_assets.length >= 2;
    const shownTax = Core.debotDisplayedTaxBps(row, extra);
    const buy_tax_bps = shownTax.buy_tax_bps;
    const sell_tax_bps = shownTax.sell_tax_bps;
    const quote_token = String(
      extra.quote_token ||
        extra.quote_address ||
        extra.base_token ||
        row.quote_token ||
        row.quote_address ||
        row.base_token ||
        row.base_token_address ||
        ""
    )
      .trim()
      .toLowerCase();
    let quote_symbol = String(row.quote_symbol || extra.quote_symbol || "").trim();
    if (!quote_symbol && /^0x[a-f0-9]{40}$/.test(quote_token)) {
      quote_symbol =
        (rhRow && ROBINHOOD_QUOTE_BY_ADDR[quote_token]) ||
        symbolFromKnownTokenAddress(quote_token, rhRow) ||
        symbolFromKnownStockAddress(quote_token) ||
        "";
    }
    if (rhRow && !quote_symbol) {
      const qn = String(quote_token || "")
        .trim()
        .toLowerCase();
      if (!qn || qn === WBNB_ADDR || qn === "0x0000000000000000000000000000000000000000") {
        quote_symbol = "ETH";
      }
    }
    if (!quote_symbol) {
      const fromPair = debotRealPoolQuoteSymbol(
        row.tokenPair || row.base_token_symbol || extra.base_token_symbol
      );
      if (fromPair) quote_symbol = fromPair;
    }
    const selfSym = debotRowSelfSymbol(row, meta);
    const divAddr = debotDividendTokenAddr(extra);
    let dividend_symbol = "";
    if (is_stocks_vault && basket_assets.length >= 2) {
      dividend_symbol = "";
    } else {
      dividend_symbol = resolveKnownDividendSymbol(divAddr, addr, selfSym, rhRow);
      if (!dividend_symbol) {
        const extraName = String(
          extra.dividend_token_symbol ||
            extra.dividend_symbol ||
            extra.holder_token_symbol ||
            extra.reward_token_symbol ||
            ""
        ).trim();
        const nativeDiv =
          !divAddr ||
          divAddr === WBNB_ADDR ||
          divAddr === "0x0000000000000000000000000000000000000000";
        const selfCompact = compactBasketSymbol(selfSym);
        const extraCompact = compactBasketSymbol(extraName);
        if (extraName && (!nativeDiv || !sameSymbol(extraCompact, selfCompact))) {
          dividend_symbol = extraName;
        }
      }
      if (!dividend_symbol && quote_symbol && divAddr && divAddr === quote_token) {
        dividend_symbol = quote_symbol;
      }
      if (!dividend_symbol && basket_assets[0] && !is_stocks_vault) {
        const baddr = String(basket_assets[0].address || "").toLowerCase();
        const bsym = String(basket_assets[0].symbol || "").trim();
        const fromAddr = symbolFromKnownTokenAddress(baddr, rhRow);
        const selfCompact = compactBasketSymbol(selfSym);
        const nativeDiv =
          !divAddr ||
          divAddr === WBNB_ADDR ||
          divAddr === "0x0000000000000000000000000000000000000000";
        if (fromAddr) dividend_symbol = fromAddr;
        else if (bsym && !sameSymbol(bsym, selfCompact) && !nativeDiv) {
          dividend_symbol = bsym;
        }
      }
    }
    if (pons && dividend_bps > 0 && !dividend_symbol && quote_symbol) {
      dividend_symbol = quote_symbol;
    }
    const totalBps =
      dividend_bps +
      market_bps +
      deflation_bps +
      lp_bps +
      giggle_charity_bps +
      binance_charity_bps;
    const isStockVault = is_stocks_vault || basket_assets.length >= 2;
    const ask = hostFeeShouldAskChain(
      {
        dividend_bps,
        market_bps,
        deflation_bps,
        lp_bps,
        giggle_charity_bps,
        binance_charity_bps,
        is_vault,
        is_stocks_vault,
        basket_assets
      },
      null
    );
    const dividendNeedsChain =
      dividend_bps > 0 && !is_vault && !is_stocks_vault && !dividend_symbol;
    const vaultNeedsBasket = is_stocks_vault && !basketSymbolsReady(basket_assets);
    const needsChain =
      totalBps <= 0 ||
      dividendNeedsChain ||
      vaultNeedsBasket ||
      ask ||
      hostFeeBasketNeedsHydration(basket_assets, isStockVault, {
        is_vault,
        is_stocks_vault,
        market_bps,
        dividend_bps
      });
    return finalizeHostFeeEntry({
      address: addr,
      source: "debot",
      dividend_bps,
      market_bps,
      deflation_bps,
      lp_bps,
      giggle_charity_bps,
      binance_charity_bps,
      is_vault,
      is_stocks_vault,
      buy_tax_bps,
      sell_tax_bps,
      basket_assets,
      vault_address: String(extra.vault_address || extra.fee_receiver || "")
        .trim()
        .toLowerCase(),
      recv_addrs: Core.taxRecvAddresses(row, extra),
      quote_symbol,
      quote_token,
      dividend_token: divAddr,
      dividend_symbol,
      tax_symbol: selfSym,
      top_payout_symbol: hostFeeTopPayoutSymbol({
        dividend_bps,
        market_bps,
        deflation_bps,
        lp_bps,
        giggle_charity_bps,
        binance_charity_bps,
        is_vault,
        dividend_symbol,
        quote_symbol,
        tax_symbol: selfSym
      }),
      __pons_v2: pons,
      __geniusfun: genius,
      __needsChain: genius ? true : pons ? false : needsChain,
      platform: genius
        ? "geniusfun"
        : Core.platformFromLaunchpad(debotRowLaunchpad(row)) || Core.platformFromSuffix(addr)
    });
  }

  function collectHostFeesFromGmgnItem(item) {
    try {
      const plat = gmgnNormalizePlatform(item);
      if (plat && plat !== "geniusfun") rememberNotGeniusAddr(gmgnAddr(item));
    } catch (_ng) {
      // ignore
    }
    try {
      if (gmgnItemIsRobinhood(item)) {
        const addr = gmgnAddr(item);
        const lp = gmgnLaunchpadFamily(item);
        if (addr && lp) {
          if (gmgnIsPonsV2(item)) debotClearRhSkip(addr);
          else queuePonsSkipAddr(addr);
        }
      }
    } catch (_skip) {
      // ignore
    }
    try {
      const entry = gmgnHostFeeFromItem(item);
      if (entry) queueHostFeeEntry(entry);
    } catch (_e) {
      // ignore
    }
  }

  const CARD_MARK_ADDR_RE = /^0x[a-f0-9]{40}$/;
  const cardMarkPending = [];
  const cardMarkDedupe = new Map();
  let cardMarkFlushTimer = 0;

  function gmgnDevCountChain(nested) {
    const raw = String((nested && (nested.chain || nested.network)) || "")
      .trim()
      .toLowerCase();
    if (raw === "rh") return "robinhood";
    if (raw === "bsc" || raw === "robinhood" || raw === "eth" || raw === "base") return raw;
    return "";
  }

  function pickCardMarkMeta(item, addrHint) {
    if (!item || typeof item !== "object") item = {};
    const nested =
      item.token && typeof item.token === "object" && !item.contract && !item.address
        ? item.token
        : item;
    const stats =
      nested.dev_token_stats && typeof nested.dev_token_stats === "object"
        ? nested.dev_token_stats
        : null;
    const social =
      nested.social_info && typeof nested.social_info === "object" ? nested.social_info : null;
    const meta = nested.meta && typeof nested.meta === "object" ? nested.meta : null;
    const addr = String(
      addrHint ||
        nested.address ||
        nested.a ||
        nested.contract ||
        nested.tokenAddress ||
        nested.token_address ||
        ""
    )
      .trim()
      .toLowerCase();
    if (!CARD_MARK_ADDR_RE.test(addr)) return null;
    const decision =
      Core && typeof Core.gmgnDevCreatedCount === "function"
        ? Core.gmgnDevCreatedCount(nested, stats && stats.created_count)
        : null;
    const count = decision
      ? decision.count
      : Math.floor(
          Number(nested.creator_created_count ?? nested.d_ccc ?? (stats && stats.created_count))
        );
    const twitter = normalizeCardMarkHandle(
      (social && (social.twitter_screen_name || social.twitter)) ||
        nested.twitter_username ||
        nested.twitter ||
        nested.m_x ||
        nested.tu ||
        ""
    );
    const creator = String(
      nested.creator || nested.d_ct || (meta && meta.dev_address) || ""
    )
      .trim()
      .toLowerCase();
    const creatorOk = CARD_MARK_ADDR_RE.test(creator) ? creator : "";
    const symbol = String(
      nested.symbol ||
        nested.s ||
        nested.ticker ||
        nested.token_symbol ||
        (meta && (meta.symbol || meta.token_symbol)) ||
        ""
    )
      .trim()
      .slice(0, 32);
    const created = createdAtFromHostRow(nested, meta);
    if (!(Number.isFinite(count) && count > 0) && !twitter && !creatorOk && !symbol) return null;
    const pub = {
      address: addr,
      count: Number.isFinite(count) && count > 0 ? count : 0,
      twitter,
      creator: creatorOk,
      symbol,
      created
    };
    const chain = gmgnDevCountChain(nested);
    return {
      pub,
      verify: Boolean(decision && decision.verify && creatorOk && chain),
      raw: decision && decision.raw > 0 ? decision.raw : pub.count,
      chain
    };
  }

  function createdAtFromHostRow(nested, meta) {
    const raw =
      (meta && (meta.create_time || meta.created_at || meta.created_timestamp)) ||
      nested.create_time ||
      nested.created_timestamp ||
      nested.open_timestamp ||
      nested.created_at ||
      nested.c ||
      nested.ctime ||
      0;
    let n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n < 1e12) n *= 1000;
    return Math.floor(n);
  }

  function flushCardMarkPending() {
    cardMarkFlushTimer = 0;
    while (cardMarkPending.length > 0) {
      const batch = cardMarkPending.splice(0, 64);
      if (!batch.length) break;
      try {
        window.postMessage(
          { source: "flap-fee-info", type: "card-mark-meta", entries: batch },
          "*"
        );
      } catch (_pm) {
        // ignore
      }
    }
  }

  function queueCardMarkMeta(meta) {
    if (!meta || !meta.address) return;
    const sig = `${meta.count}|${meta.twitter}|${meta.creator}|${meta.symbol || ""}|${meta.created || 0}`;
    const prev = cardMarkDedupe.get(meta.address);
    const now = Date.now();
    if (prev && prev.sig === sig && now - prev.at < 30000) return;
    cardMarkDedupe.set(meta.address, { sig, at: now });
    if (cardMarkDedupe.size > 800) {
      const old = now - 120000;
      for (const [k, v] of cardMarkDedupe) {
        if (v.at < old) cardMarkDedupe.delete(k);
      }
    }
    cardMarkPending.push(meta);
    if (!cardMarkFlushTimer) {
      cardMarkFlushTimer = window.setTimeout(flushCardMarkPending, 80);
    }
  }

  /** 只发代号 + 创建时间（count/twitter/creator 留空，content 合并时保留旧值）。 */
  function queueCardMarkSymbolCreated(addr, item) {
    try {
      const a = String(addr || "").toLowerCase();
      if (!CARD_MARK_ADDR_RE.test(a) || !item || typeof item !== "object") return;
      const meta = item.meta && typeof item.meta === "object" ? item.meta : null;
      const symbol = String(
        item.symbol || item.s || item.ticker || item.token_symbol || (meta && meta.symbol) || ""
      )
        .trim()
        .slice(0, 32);
      const created = createdAtFromHostRow(item, meta);
      if (!symbol || !(created > 0)) return;
      const prev = cardMarkLastByAddr.get(a);
      queueCardMarkMeta({
        address: a,
        count: prev ? prev.count || 0 : 0,
        twitter: prev ? prev.twitter || "" : "",
        creator: prev ? prev.creator || "" : "",
        symbol,
        created
      });
    } catch (_q) {
      // ignore
    }
  }

  /**
   * GMGN columns-fields-v2 的 TokenItem 祖先 props.data 只剩 11 个字段（无 symbol / 创建时间），
   * 创建时间在子节点 TrenchesTokenTaxCell 等的 props.createdTimestamp（秒）。
   * js-mcp 2026-11-30：从卡片 fiber 往下约 113–121 个节点命中。
   */
  const gmgnCardCreatedByAddr = new Map();
  function scrapeGmgnCardSymbolCreated(card, addr) {
    const a = String(addr || "").toLowerCase();
    if (!a) return null;
    const hit = gmgnCardCreatedByAddr.get(a);
    if (hit) return hit;
    const root = reactFiberOf(card);
    if (!root) return null;
    const stack = [root.child];
    let n = 0;
    let symbol = "";
    let createdSec = 0;
    while (stack.length && n < 400) {
      const f = stack.pop();
      if (!f) continue;
      n += 1;
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        const pa = typeof p.address === "string" ? p.address.toLowerCase() : "";
        if (!pa || pa === a) {
          if (!createdSec && typeof p.createdTimestamp === "number" && p.createdTimestamp > 0) {
            createdSec = p.createdTimestamp;
          }
          if (!symbol && pa === a && typeof p.symbol === "string" && p.symbol.trim()) {
            symbol = p.symbol.trim().slice(0, 32);
          }
        }
        if (createdSec && symbol) break;
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    if (!createdSec) return symbol ? { symbol, created_timestamp: 0 } : null;
    const out = { symbol, created_timestamp: createdSec };
    if (symbol) {
      gmgnCardCreatedByAddr.set(a, out);
      if (gmgnCardCreatedByAddr.size > 800) {
        const extra = gmgnCardCreatedByAddr.size - 600;
        let k = 0;
        for (const key of gmgnCardCreatedByAddr.keys()) {
          gmgnCardCreatedByAddr.delete(key);
          k += 1;
          if (k >= extra) break;
        }
      }
    }
    return out;
  }

  function queueCardMarkFromItem(item, addrHint) {
    try {
      const picked = pickCardMarkMeta(item, addrHint);
      if (!picked || !picked.pub) return;
      queueCardMarkMeta(picked.pub);
      if (picked.verify) noteGmgnDevCreatedVerify(picked);
    } catch (_q) {
      // ignore
    }
  }

  const devCreatedSlots = new Map();
  const cardMarkLastByAddr = new Map();
  const devCreatedVerifyCache = new Map();
  const devCreatedVerifyQueued = new Set();
  const devCreatedVerifyQueue = [];
  let devCreatedVerifyActive = 0;
  // GMGN 按 IP 限流，429 时 K 线接口也会一起失败。被限流后所有核对一起停一段，越限越久。
  let devCreatedCooldownUntil = 0;
  let devCreatedCooldownMs = 0;
  let devCreatedPumpTimer = 0;
  let devCountVerifyOn = false;

  function isGmgnDevCountHost() {
    return /(^|\.)gmgn\.ai$/i.test(location.hostname || "");
  }

  function rememberCardMarkPub(pub) {
    if (!pub || !pub.address) return;
    cardMarkLastByAddr.set(pub.address, pub);
    if (cardMarkLastByAddr.size <= 800) return;
    const extra = cardMarkLastByAddr.size - 600;
    let n = 0;
    for (const key of cardMarkLastByAddr.keys()) {
      cardMarkLastByAddr.delete(key);
      n += 1;
      if (n >= extra) break;
    }
  }

  function applyGmgnDevCreatedCount(key, count) {
    const slot = devCreatedSlots.get(key);
    if (!slot || !(count > 0)) return;
    for (const addr of slot.addrs) {
      const prev = cardMarkLastByAddr.get(addr);
      if (!prev || prev.count === count) continue;
      const next = {
        address: prev.address,
        count,
        twitter: prev.twitter,
        creator: prev.creator,
        symbol: prev.symbol,
        created: prev.created
      };
      cardMarkLastByAddr.set(addr, next);
      queueCardMarkMeta(next);
    }
  }

  function noteGmgnDevCreatedVerify(picked) {
    const pub = picked && picked.pub;
    if (!pub) return;
    rememberCardMarkPub(pub);
    const chain = picked.chain;
    const creator = pub.creator;
    if (!chain || !creator || !isGmgnDevCountHost()) return;
    const key = `${chain}|${creator}`;
    let slot = devCreatedSlots.get(key);
    if (!slot) {
      slot = { chain, creator, raw: picked.raw, tries: 0, addrs: new Set() };
      devCreatedSlots.set(key, slot);
      if (devCreatedSlots.size > 300) {
        const oldest = devCreatedSlots.keys().next().value;
        if (oldest) devCreatedSlots.delete(oldest);
      }
    }
    slot.raw = picked.raw;
    slot.addrs.add(pub.address);
    const hit = devCreatedVerifyCache.get(key);
    if (hit && Date.now() - hit.at < hit.ttl && hit.count > 0) {
      applyGmgnDevCreatedCount(key, hit.count);
      return;
    }
    if (devCountVerifyOn) scheduleGmgnDevCreatedVerify(key);
  }

  function scheduleGmgnDevCreatedVerify(key) {
    if (!devCountVerifyOn || !isGmgnDevCountHost() || !devCreatedSlots.has(key)) return;
    if (devCreatedVerifyQueued.has(key)) return;
    const hit = devCreatedVerifyCache.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) {
      if (hit.count > 0) applyGmgnDevCreatedCount(key, hit.count);
      return;
    }
    devCreatedVerifyQueued.add(key);
    devCreatedVerifyQueue.push(key);
    pumpGmgnDevCreatedVerify();
  }

  function pumpGmgnDevCreatedVerify() {
    const wait = devCreatedCooldownUntil - Date.now();
    if (wait > 0) {
      if (!devCreatedPumpTimer) {
        devCreatedPumpTimer = window.setTimeout(() => {
          devCreatedPumpTimer = 0;
          pumpGmgnDevCreatedVerify();
        }, wait);
      }
      return;
    }
    while (devCreatedVerifyActive < 2 && devCreatedVerifyQueue.length > 0) {
      const key = devCreatedVerifyQueue.shift();
      devCreatedVerifyQueued.delete(key);
      if (!key || !devCreatedSlots.has(key)) continue;
      devCreatedVerifyActive += 1;
      verifyGmgnDevCreated(key).finally(() => {
        devCreatedVerifyActive -= 1;
        pumpGmgnDevCreatedVerify();
      });
    }
  }

  function verifyGmgnDevCreated(key) {
    const slot = devCreatedSlots.get(key);
    if (!slot) return Promise.resolve();
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 2500);
    return fetch(`/api/v1/dev_created_tokens/${slot.chain}/${slot.creator}`, {
      credentials: "include",
      signal: ctrl.signal
    })
      .then((res) => {
        if (res && res.status === 429) {
          devCreatedCooldownMs = Math.min(Math.max(devCreatedCooldownMs * 2, 60000), 600000);
          devCreatedCooldownUntil = Date.now() + devCreatedCooldownMs;
          throw new Error("429");
        }
        if (!res || !res.ok) throw new Error("status");
        return res.json();
      })
      .then((body) => {
        const data = body && typeof body.data === "object" && body.data ? body.data : null;
        const total =
          Core && typeof Core.gmgnDevCreatedCountFromApi === "function"
            ? Core.gmgnDevCreatedCountFromApi(data && data.inner_count, data && data.open_count)
            : 0;
        devCreatedCooldownMs = 0;
        if (!(total > 0)) throw new Error("empty");
        devCreatedVerifyCache.set(key, { count: total, at: Date.now(), ttl: 600000 });
        slot.tries = 0;
        applyGmgnDevCreatedCount(key, total);
      })
      .catch(() => {
        slot.tries = (slot.tries || 0) + 1;
        // 卡片数据每次刷新都会重新排队，失败缓存必须盖住；三次都失败就十分钟内不再问。
        const ttl = slot.tries >= 3 ? 600000 : Math.max(16000, devCreatedCooldownUntil - Date.now());
        devCreatedVerifyCache.set(key, { count: 0, at: Date.now(), ttl });
        if (slot.tries < 3 && devCountVerifyOn) {
          window.setTimeout(() => scheduleGmgnDevCreatedVerify(key), ttl + 500);
        }
      })
      .finally(() => {
        window.clearTimeout(timer);
      });
  }

  function flushGmgnDevCreatedVerify() {
    if (!devCountVerifyOn) return;
    for (const key of devCreatedSlots.keys()) scheduleGmgnDevCreatedVerify(key);
  }

  function collectHostFeesFromDebotRow(row) {
    try {
      if (debotRowIsBsc(row) || debotRowChain(row) === "robinhood") {
        queueCardMarkFromItem(row);
      }
    } catch (_q) {
      // ignore
    }
    try {
      const addr = String(
        row.contract || row.tokenAddress || row.token_address || row.address || ""
      )
        .trim()
        .toLowerCase();
      const href = String(row.href || row.url || row.path || row.token_url || row.link || "");
      const rh =
        debotRowChain(row) === "robinhood" || /\/token\/robinhood\/|\/robinhood\/token\//i.test(href);
      const lp = debotRowLaunchpad(row);
      const pons = debotRowIsPonsV2(row);
      if (!rh && lp && !debotRowIsGeniusFun(row)) rememberNotGeniusAddr(addr);
      if (rh && addr) {
        if (pons) debotClearRhSkip(addr);
        else if (lp) queuePonsSkipAddr(addr);
      }
    } catch (_skip) {
      // ignore
    }
    try {
      const entry = debotHostFeeFromRow(row);
      if (entry) queueHostFeeEntry(entry);
    } catch (_e) {
      // ignore
    }
  }

  function collectHostFeesFromGmgnTokens(arr) {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) collectHostFeesFromGmgnItem(arr[i]);
  }

  function gmgnItemLooksLikeFeeTarget(item) {
    const addr = gmgnAddr(item);
    if (!addr) return false;
    if (isFlapFourSuffixAddr(addr) || isFourPoolSuffix(addr) || brewAddrSet.has(addr)) return true;
    const lp = gmgnLaunchpadFamily(item);
    if (!lp) return isGeniusFunAddr(addr);
    if (lp === "brew" || Core.platformFromLaunchpad(lp) === "brew") return true;
    if (notGeniusAddrSet.has(addr)) return false;
    return lp.indexOf("genius") !== -1 || lp.indexOf("pons_v2") !== -1 || isGeniusFunAddr(addr);
  }

  /**
   * mode "index": SNAP_SHOT / 全量帧只记平台（Genius CA），不组 stub、不发卡标记。
   * mode "full": PATCH 新卡才走 host-fee / card-mark。
   */
  function ingestGmgnTokenLike(row, mode) {
    if (!row || typeof row !== "object") return;
    const tok = unwrapGmgnTokenRow(row);
    const addr = gmgnAddr(tok);
    if (!addr) return;
    const suffix = isFlapFourSuffixAddr(addr);
    const lp = gmgnLaunchpadFamily(tok);
    const platId = Core.platformFromLaunchpad(lp);
    let brew = platId === "brew" || brewAddrSet.has(addr);
    const fourPool =
      isFourPoolSuffix(addr) && (!lp || platId === "four" || platId === "four_pool");
    let genius = false;
    let pons = false;
    if (brew) {
      rememberBrewAddr(addr);
      rememberNotGeniusAddr(addr);
    } else if (fourPool) {
      // 4444 只画底池，不记 Genius。
    } else if (!suffix) {
      if (lp) {
        if (lp.indexOf("genius") !== -1 && !notGeniusAddrSet.has(addr)) genius = true;
        else if (lp.indexOf("pons_v2") !== -1) pons = true;
        else if (isGeniusFunSuffix(addr)) rememberNotGeniusAddr(addr);
      } else if (isGeniusFunSuffix(addr) && !notGeniusAddrSet.has(addr) && !brewAddrSet.has(addr)) {
        genius = true;
      }
    }
    if (genius) {
      rememberGeniusFunAddr(addr);
      scheduleGeniusAddrIndexFlush();
    }
    if (mode === "index") {
      // 全量帧不做 Dev 次数核对，但重复代号要靠 created 排先后，只补代号 + 创建时间。
      queueCardMarkSymbolCreated(addr, tok);
      if (suffix || pons || brew || fourPool) collectHostFeesFromGmgnItem(tok);
      return;
    }
    queueCardMarkFromItem(tok);
    if (suffix || genius || pons || brew || fourPool) {
      collectHostFeesFromGmgnItem(tok);
    }
  }

  function pumpRankFrameIsSnapshot(frame) {
    if (!frame || typeof frame !== "object") return false;
    const kind = frame.kind;
    if (kind === 2 || String(kind || "").toUpperCase() === "SNAP_SHOT") return true;
    const nData = Array.isArray(frame.data) ? frame.data.length : 0;
    const nRep = Array.isArray(frame.replaces) ? frame.replaces.length : 0;
    return nData >= 8 && nRep === 0;
  }

  /** PATCH frame.replaces[].data / Full frame.data */
  function ingestPumpRankFrame(frame) {
    if (!frame || typeof frame !== "object") return;
    if (Array.isArray(frame.data)) {
      const dataMode =
        pumpRankFrameIsSnapshot(frame) || frame.data.length >= 8 ? "index" : "full";
      for (let i = 0; i < frame.data.length; i += 1) {
        ingestGmgnTokenLike(frame.data[i], dataMode);
      }
    }
    if (Array.isArray(frame.replaces)) {
      for (let i = 0; i < frame.replaces.length; i += 1) {
        const rep = frame.replaces[i];
        if (rep && rep.data) ingestGmgnTokenLike(rep.data, "full");
      }
    }
  }

  const pumpRankDataSeen = new WeakSet();

  /**
   * SharedWorker pumpRank-bsc 推送外壳：
   * { type:"message", pluginName:"pumpRank-bsc", res:{ data:{ newCreations:{ frame:{ data|upserts } } } } }
   * WSS=PATCH/frame；漏推后 Worker 会 SNAP_SHOT（等价 HTTP trenches_rank）。
   */
  function collectPumpRankData(data) {
    if (!data || typeof data !== "object") return;
    if (pumpRankDataSeen.has(data)) return;
    pumpRankDataSeen.add(data);
    // columns-fields-v2：{ columns:{ NewCreations|Completing|Completed:{ kind, data|additions } } }
    if (data.columns && typeof data.columns === "object") {
      for (const key of ["NewCreations", "Completing", "Completed"]) {
        const col = data.columns[key];
        if (!col || typeof col !== "object") continue;
        if (Array.isArray(col.data)) {
          const mode = col.data.length >= 8 ? "index" : "full";
          for (let j = 0; j < col.data.length; j += 1) ingestGmgnTokenLike(col.data[j], mode);
        }
        if (Array.isArray(col.additions)) {
          for (let j = 0; j < col.additions.length; j += 1) {
            const a = col.additions[j];
            if (a && a.data) ingestGmgnTokenLike(a.data, "full");
          }
        }
      }
    }
    const cols = [
      "newCreations",
      "new_creation",
      "new_creations",
      "completing",
      "completed"
    ];
    for (let i = 0; i < cols.length; i += 1) {
      const block = data[cols[i]];
      if (!block) continue;
      if (Array.isArray(block)) {
        const mode = block.length >= 8 ? "index" : "full";
        for (let j = 0; j < block.length; j += 1) ingestGmgnTokenLike(block[j], mode);
        continue;
      }
      if (typeof block !== "object") continue;
      ingestPumpRankFrame(block.frame);
      const lists = block.frame
        ? [block.tokens, block.upserts]
        : [block.tokens, block.data, block.upserts, Array.isArray(block.frame) ? block.frame : null];
      for (let k = 0; k < lists.length; k += 1) {
        let list = lists[k];
        if (!list) continue;
        if (!Array.isArray(list) && typeof list === "object") list = Object.values(list);
        if (!Array.isArray(list)) continue;
        const mode = list.length >= 8 ? "index" : "full";
        for (let j = 0; j < list.length; j += 1) ingestGmgnTokenLike(list[j], mode);
      }
    }
  }

  function collectPumpRankEnvelope(msg) {
    if (!msg || typeof msg !== "object") return 0;
    let n = 0;
    const res = msg.res || msg.payload?.res || msg.data?.res || null;
    const inner =
      (res && typeof res === "object" && (res.data || res.payload || res)) ||
      null;
    if (inner && typeof inner === "object") {
      collectPumpRankData(inner);
      n += 1;
      if (inner.data && inner.data !== inner) collectPumpRankData(inner.data);
    }
    if (msg.data && typeof msg.data === "object" && msg.data !== msg) {
      collectPumpRankData(msg.data);
      n += 1;
    }
    // SharedWorker RPC：{ type:"request_plugin", response:{ body:{ newCreations } } }
    const rpc = msg.response;
    if (rpc && typeof rpc === "object" && rpc !== msg) {
      const body = rpc.body || rpc.payload;
      if (body && typeof body === "object") {
        collectPumpRankData(body);
        n += 1;
        if (body.data && body.data !== body) collectPumpRankData(body.data);
      }
    }
    return n;
  }

  function unwrapGmgnTokenRow(row) {
    if (!row || typeof row !== "object") return row;
    if (row.value && typeof row.value === "object" && (row.value.address || row.value.a)) {
      return row.value;
    }
    if (row.token && typeof row.token === "object" && (row.token.address || row.token.a)) {
      return row.token;
    }
    // pumpRank Map 增量：{ key, data: token }
    if (row.data && typeof row.data === "object" && (row.data.address || row.data.a)) {
      return row.data;
    }
    return row;
  }

  /** 全量列才允许 keep-pool 回填；upserts/PATCH 只记不垫，避免旧币插进增量打乱新→旧。 */
  function looksLikeNcSnapshotList(list) {
    return Array.isArray(list) && list.length >= 8;
  }

  function filterAndRememberNcList(list, pad) {
    if (!Array.isArray(list) || !list.length) return 0;
    const sample = unwrapGmgnTokenRow(list[0]);
    if (!sample || typeof sample !== "object") return 0;
    if (!gmgnAddr(sample) && !gmgnTal(sample)) return 0;
    if (pad || looksLikeNcSnapshotList(list)) {
      try {
        seedNcServerFromSnapshotList(list);
      } catch (_seed) {
        // ignore
      }
    }
    const removed = filterTokenArrayInPlace(list, "gmgn");
    if (pad) rememberAndPadNewCreation(list, "gmgn");
    else rememberNewCreationItems(list, "gmgn");
    return removed;
  }

  function appendHideAddrsToRemoveList(list) {
    if (!Array.isArray(list) || !hideAddrSet.size) return 0;
    const have = new Set();
    for (let i = 0; i < list.length; i += 1) {
      const a = String(list[i] || "").trim().toLowerCase();
      if (a) have.add(a);
    }
    let added = 0;
    for (const addr of hideAddrSet) {
      if (have.has(addr)) continue;
      list.push(addr);
      have.add(addr);
      added += 1;
    }
    return added;
  }

  function upsertRowKey(row) {
    if (!row || typeof row !== "object") return "";
    if (row.key != null && String(row.key).length >= 8) return String(row.key);
    return gmgnAddr(unwrapGmgnTokenRow(row));
  }

  /** js-mcp：虚拟列表 itemKey = `${address}-bsc`，裸 0x 删不掉 Map。 */
  function hideKeysForAddr(addr, row) {
    const keys = [];
    const fromRow = upsertRowKey(row);
    if (fromRow) keys.push(fromRow);
    const a = String(addr || "").trim().toLowerCase();
    if (!a) return keys;
    keys.push(a);
    if (a.indexOf("-") === -1) {
      keys.push(`${a}-bsc`);
      keys.push(`${a}-BSC`);
    }
    return keys;
  }

  /** 有 s_tal 才能按白名单重判。Genius 随机尾号也算；瘦行继续信任 hideAddrSet。 */
  function gmgnRowHasTax(t) {
    if (!t || typeof t !== "object" || !gmgnTal(t)) return false;
    if (gmgnNormalizePlatform(t) === "geniusfun") return true;
    return isTargetTaxTokenAddr(gmgnAddr(t));
  }

  function gmgnStickyHide(addr, raw) {
    if (!addr) return false;
    if (shouldHideByCustomSuffix(addr)) {
      hideAddrSet.add(addr);
      return true;
    }
    const t = unwrapGmgnTokenRow(raw);
    if (gmgnRowHasTax(t)) {
      if (gmgnTokenHide(t)) {
        hideAddrSet.add(addr);
        ncKeepPool.delete(addr);
        return true;
      }
      // 半包 s_tal 看起来像纯分红时不要把已藏厨师放回来。只有白名单命中才放行。
      if (hideAddrSet.has(addr) && isTaxRecvAllowlisted(gmgnRecvAddresses(t, gmgnTal(t)))) {
        hideAddrSet.delete(addr);
        return false;
      }
      if (hideAddrSet.has(addr)) return true;
      return false;
    }
    return hideAddrSet.has(addr);
  }

  function debotRowCanRetrial(row) {
    if (!row || typeof row !== "object" || !debotRowExtra(row)) return false;
    if (debotRowIsGeniusFun(row)) return true;
    return isTargetTaxTokenAddr(String(row.contract || ""));
  }

  function debotStickyHide(addr, row) {
    if (!addr) return false;
    if (shouldHideByCustomSuffix(addr)) {
      hideAddrSet.add(addr);
      return true;
    }
    if (debotRowCanRetrial(row)) {
      if (debotRowHide(row)) {
        hideAddrSet.add(addr);
        ncKeepPool.delete(addr);
        return true;
      }
      if (
        hideAddrSet.has(addr) &&
        isTaxRecvAllowlisted(Core.taxRecvAddresses(row, debotRowExtra(row)))
      ) {
        hideAddrSet.delete(addr);
        return false;
      }
      if (hideAddrSet.has(addr)) return true;
      return false;
    }
    return hideAddrSet.has(addr);
  }

  function takeHiddenUpsertKeys(list) {
    const keys = [];
    if (!Array.isArray(list)) return keys;
    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      const t = unwrapGmgnTokenRow(row);
      const addr = gmgnAddr(t);
      if (!addr || !gmgnStickyHide(addr, t)) continue;
      const ks = hideKeysForAddr(addr, row);
      for (let k = 0; k < ks.length; k += 1) keys.push(ks[k]);
    }
    return keys;
  }

  function pushRemovals(block, keys) {
    if (!block || typeof block !== "object" || !keys || !keys.length) return 0;
    if (!Array.isArray(block.removals)) block.removals = [];
    const have = new Set();
    for (let i = 0; i < block.removals.length; i += 1) {
      have.add(String(block.removals[i] || "").trim().toLowerCase());
    }
    let added = 0;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (!key) continue;
      const lk = String(key).trim().toLowerCase();
      if (have.has(lk)) continue;
      block.removals.push(key);
      have.add(lk);
      added += 1;
    }
    return added;
  }

  /**
   * js-mcp：GMGN 用 Map + `{ upserts:[{key,data}], removals:[key] }`，
   * key 是 `0x…-bsc`。写 `r` 或裸地址宿主都不会 delete。
   */
  function injectHideAddrRemovesOnNcBlock(block) {
    if (!block || typeof block !== "object" || !hideAddrSet.size) return 0;
    const keys = [];
    for (const addr of hideAddrSet) {
      const ks = hideKeysForAddr(addr, null);
      for (let i = 0; i < ks.length; i += 1) keys.push(ks[i]);
    }
    let added = pushRemovals(block, keys);
    if (block.frame && typeof block.frame === "object") {
      added += pushRemovals(block.frame, keys);
    }
    return added;
  }

  function addrFromPatchId(id) {
    const m = String(id || "")
      .trim()
      .toLowerCase()
      .match(/0x[a-f0-9]{40}/);
    return m ? m[0] : "";
  }

  function ncItemId(tok, fallback) {
    if (fallback != null && String(fallback).length >= 8) return String(fallback);
    if (tok && tok.__key) return String(tok.__key);
    const addr = gmgnAddr(tok);
    if (!addr) return "";
    return `${addr}-bsc`;
  }

  function ncMarkHidden(addr, tok, channel) {
    if (!addr) return;
    hideAddrSet.add(addr);
    ncKeepPool.delete(addr);
    noteRemovedSample(addr, gmgnTal(unwrapGmgnTokenRow(tok)), channel || "nc-shadow");
  }

  function ncRowShouldHide(tok, id) {
    const t = unwrapGmgnTokenRow(tok);
    const addr = gmgnAddr(t) || addrFromPatchId(id);
    if (!addr) return false;
    return gmgnStickyHide(addr, t);
  }

  function patchReplaceShouldHide(rep) {
    if (!rep || typeof rep !== "object") return false;
    const tok = unwrapGmgnTokenRow(rep.data);
    const addr = gmgnAddr(tok) || addrFromPatchId(rep.id);
    if (!addr) return false;
    return gmgnStickyHide(addr, tok);
  }

  function filterNcServerToHost() {
    const nextOrder = [];
    const nextMap = new Map();
    let removed = 0;
    const order = ncServer.order;
    for (let i = 0; i < order.length; i += 1) {
      const id = order[i];
      if (!id) continue;
      const data = ncServer.map.get(id);
      if (ncRowShouldHide(data, id)) {
        ncMarkHidden(gmgnAddr(unwrapGmgnTokenRow(data)) || addrFromPatchId(id), data, "nc-shadow");
        removed += 1;
        continue;
      }
      nextOrder.push(id);
      if (data) nextMap.set(id, data);
    }
    return { nextOrder, nextMap, removed };
  }

  function noteNcAfter(mode, removed, frame, extra) {
    try {
      window.__flapFeeLastNcAfter = {
        t: Date.now(),
        mode: mode || "",
        removed: Number(removed) || 0,
        kind: frame && frame.kind != null ? frame.kind : "",
        nRep: frame && Array.isArray(frame.replaces) ? frame.replaces.length : -1,
        nData: frame && Array.isArray(frame.data) ? frame.data.length : -1,
        targetLen: frame && frame.targetLen != null ? frame.targetLen : -1,
        serverLen: ncServer.order.length,
        hostLen: ncHost.order.length,
        ready: ncServer.ready ? 1 : 0,
        ...(extra || {})
      };
      window.__flapFeeNcShadow = {
        server: ncServer.order.length,
        host: ncHost.order.length,
        hide: hideAddrSet.size,
        seq: ncServer.lastSeq
      };
    } catch (_after) {
      // ignore
    }
  }

  function pokeNcRequestFull(frame) {
    const now = Date.now();
    if (ncServer.awaitingFullAt && now - ncServer.awaitingFullAt < 2000) return false;
    ncServer.awaitingFullAt = now;
    const tl = Number(frame.targetLen);
    const cap = Number.isFinite(tl) && tl >= 0 ? tl : 0;
    frame.kind = 1;
    frame.replaces = [{ i: cap, id: "0", data: null }];
    if (Number.isFinite(tl)) frame.targetLen = tl;
    return true;
  }

  function seedNcServerFromDensePatch(frame) {
    const tl = Number(frame.targetLen);
    const reps = frame.replaces;
    if (!Number.isFinite(tl) || tl <= 0 || !Array.isArray(reps) || reps.length < tl) {
      return false;
    }
    const slots = new Array(tl);
    for (let i = 0; i < reps.length; i += 1) {
      const rep = reps[i];
      const idx = Number(rep && rep.i);
      if (!Number.isFinite(idx) || idx < 0 || idx >= tl) continue;
      const id = String((rep && rep.id) || "");
      if (!id || !rep.data) continue;
      slots[idx] = { id, data: unwrapGmgnTokenRow(rep.data) || rep.data };
    }
    for (let i = 0; i < tl; i += 1) {
      if (!slots[i]) return false;
    }
    const map = new Map();
    const order = [];
    for (let i = 0; i < tl; i += 1) {
      order.push(slots[i].id);
      map.set(slots[i].id, slots[i].data);
    }
    ncServer.order = order;
    ncServer.map = map;
    ncServer.lastSeq = Number(frame.seq);
    ncServer.ready = true;
    ncServer.awaitingFullAt = 0;
    return true;
  }

  function applyIncomingNcPatch(frame) {
    const seq = Number(frame.seq);
    const targetLen = Number(frame.targetLen);
    const replaces = Array.isArray(frame.replaces) ? frame.replaces : [];
    if (!Number.isFinite(seq) || !Number.isFinite(targetLen) || targetLen < 0) {
      return { ok: false, reason: "tl" };
    }
    const baseSeq = seq === 0 ? -1 : ncServer.lastSeq;
    if (seq <= baseSeq) return { ok: false, reason: "seq" };
    if (replaces.length === 0 && targetLen === ncServer.order.length) {
      return { ok: true, heartbeat: true };
    }
    const order = ncServer.order.slice();
    const map = new Map(ncServer.map);
    if (targetLen < order.length) order.length = targetLen;
    else if (targetLen > order.length) {
      for (let i = order.length; i < targetLen; i += 1) order[i] = "";
    }
    for (let i = 0; i < replaces.length; i += 1) {
      const rep = replaces[i];
      if (!rep) continue;
      const idx = Number(rep.i);
      if (!Number.isFinite(idx) || idx < 0 || idx >= targetLen) {
        return { ok: false, reason: "idx" };
      }
      const id = String(rep.id || "");
      if (!id) return { ok: false, reason: "id" };
      if (rep.data) map.set(id, unwrapGmgnTokenRow(rep.data) || rep.data);
      else if (!map.has(id)) return { ok: false, reason: "missing" };
      order[idx] = id;
    }
    const seen = new Set();
    for (let i = 0; i < order.length; i += 1) {
      const id = order[i];
      if (!id || seen.has(id) || !map.has(id)) return { ok: false, reason: "order" };
      seen.add(id);
    }
    for (const key of [...map.keys()]) {
      if (!seen.has(key)) map.delete(key);
    }
    ncServer.order = order;
    ncServer.map = map;
    ncServer.lastSeq = seq;
    ncServer.ready = true;
    ncServer.awaitingFullAt = 0;
    return { ok: true, heartbeat: false };
  }

  function buildHostPatchReplaces(prev, next, map) {
    const replaces = [];
    const prevSet = new Set(prev);
    const n = next.length;
    const p = prev.length;
    const lim = Math.min(p, n);
    for (let i = 0; i < lim; i += 1) {
      if (prev[i] === next[i]) continue;
      const id = next[i];
      const rec = { i, id };
      const data = map.get(id);
      if (data) rec.data = data;
      else if (!prevSet.has(id)) return { ok: false, replaces: [] };
      replaces.push(rec);
    }
    for (let i = p; i < n; i += 1) {
      const id = next[i];
      const data = map.get(id);
      if (!data && !prevSet.has(id)) return { ok: false, replaces: [] };
      const rec = { i, id };
      if (data) rec.data = data;
      replaces.push(rec);
    }
    return { ok: true, replaces };
  }

  function writeHostPatchFrame(frame, nextOrder, replaces) {
    frame.kind = 1;
    frame.targetLen = nextOrder.length;
    frame.replaces = Array.isArray(replaces) ? replaces : [];
    if ("data" in frame) delete frame.data;
  }

  /** Live 帧宿主只认 PATCH：先截到 targetLen，再 order[i]=id。
   * 空 replaces + 截尾 = 未过滤列的前 N 张（SPA 漏 🎁）。
   * 每一帧都把 0..n-1 写成过滤后的槽；targetLen=0 只在 server 非空且全部该藏时才发。
   * SPA 重挂会从 SharedWorker 内存读未过滤 60 条，且同 seq 心跳 PATCH 会被新树丢掉；
   * 窗口内改发 kind=2 过滤全量，让新侧栏整列替换而不是截未过滤前 N 张。 */
  function emitHostNcFrame(frame, seq, nextOrder, nextMap, origReplaces) {
    frame.seq = seq;
    if (shouldNcReseat()) {
      return emitHostFullFrame(frame, seq, nextOrder, nextMap);
    }
    if (nextOrder.length > 0) {
      return emitHostReseatFrame(frame, seq, nextOrder, nextMap);
    }
    if (ncServer.order.length > 0) {
      writeHostPatchFrame(frame, [], []);
      ncHost.order = [];
      ncHost.lastSeq = seq;
      ncHost.ready = true;
      return 1;
    }
    frame.kind = 1;
    frame.replaces = [];
    if ("data" in frame) delete frame.data;
    return 1;
  }

  function emitHostFullFrame(frame, seq, nextOrder, nextMap) {
    const data = [];
    for (let i = 0; i < nextOrder.length; i += 1) {
      const id = nextOrder[i];
      if (!id) continue;
      const tok = nextMap.get(id);
      if (tok) data.push(tok);
    }
    frame.kind = 2;
    frame.data = data;
    frame.replaces = [];
    frame.targetLen = data.length;
    frame.seq = seq;
    ncHost.order = nextOrder.slice();
    ncHost.lastSeq = seq;
    ncHost.ready = true;
    return 1;
  }

  function emitHostReseatFrame(frame, seq, nextOrder, nextMap) {
    const reps = [];
    for (let i = 0; i < nextOrder.length; i += 1) {
      const id = nextOrder[i];
      if (!id) continue;
      const rec = { i, id };
      const data = nextMap.get(id);
      if (data) rec.data = data;
      reps.push(rec);
    }
    frame.seq = seq;
    writeHostPatchFrame(frame, nextOrder, reps);
    ncHost.order = nextOrder.slice();
    ncHost.lastSeq = seq;
    ncHost.ready = true;
    return 1;
  }

  function emitHostHeartbeat(frame) {
    if (!ncHost.ready) {
      // js-mcp 0.8.112：影子未就绪时写 targetLen=0，宿主截尾把「新创建」砍成「暂无数据」。
      frame.kind = 1;
      frame.replaces = [];
      if ("data" in frame) delete frame.data;
      return 1;
    }
    writeHostPatchFrame(frame, ncHost.order, []);
    frame.seq = ncHost.lastSeq >= 0 ? ncHost.lastSeq : Number(frame.seq) || 0;
    return 1;
  }

  /** HTTP / SNAP 全量在过滤前写入 ncServer（未过滤 order），否则 live PATCH 一直 unready。 */
  function seedNcServerFromSnapshotList(list) {
    if (ncServer.ready && ncServer.order.length >= 3) return false;
    if (!Array.isArray(list) || list.length < 3) return false;
    const order = [];
    const map = new Map();
    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      const tok = unwrapGmgnTokenRow(row);
      const id = ncItemId(tok, (row && (row.__key || row.key)) || (tok && tok.__key));
      if (!id || map.has(id)) continue;
      order.push(id);
      map.set(id, tok || row);
    }
    if (order.length < 3) return false;
    ncServer.order = order;
    ncServer.map = map;
    ncServer.lastSeq = -1;
    ncServer.ready = true;
    ncServer.awaitingFullAt = 0;
    const { nextOrder, removed } = filterNcServerToHost();
    ncHost.order = nextOrder.slice();
    ncHost.lastSeq = -1;
    ncHost.ready = true;
    noteNcAfter("http-seed", removed, {
      kind: 2,
      replaces: [],
      data: nextOrder,
      targetLen: nextOrder.length
    });
    return true;
  }

  function rewriteNcFullFrame(frame) {
    const raw = Array.isArray(frame.data) ? frame.data : [];
    const order = [];
    const map = new Map();
    for (let i = 0; i < raw.length; i += 1) {
      const row = raw[i];
      const tok = unwrapGmgnTokenRow(row);
      const id = ncItemId(tok, (row && row.__key) || (tok && tok.__key));
      if (!id || map.has(id)) continue;
      order.push(id);
      map.set(id, tok || row);
    }
    ncServer.order = order;
    ncServer.map = map;
    ncServer.lastSeq = Number(frame.seq);
    ncServer.ready = true;
    ncServer.awaitingFullAt = 0;
    const { nextOrder, nextMap, removed } = filterNcServerToHost();
    const data = [];
    for (let i = 0; i < nextOrder.length; i += 1) {
      const tok = nextMap.get(nextOrder[i]);
      if (tok) data.push(tok);
    }
    frame.kind = 2;
    frame.data = data;
    frame.replaces = [];
    frame.targetLen = data.length;
    ncHost.order = nextOrder.slice();
    ncHost.lastSeq = ncServer.lastSeq;
    ncHost.ready = true;
    noteNcAfter("full", removed, frame);
    return raw.length !== data.length ? Math.max(removed, 1) : removed;
  }

  /**
   * PATCH：先按 Worker 语义喂 ncServer，再按宿主当前 order 重写帧。
   * 心跳也要把 targetLen 改成宿主长度，否则 30≠23 会 shouldRequestFull。
   */
  function rewriteNcPatchFrame(frame) {
    const origReplaces = Array.isArray(frame.replaces) ? frame.replaces.slice() : [];
    const seq = Number(frame.seq);
    if (!ncServer.ready) {
      if (seedNcServerFromDensePatch(frame)) {
        const { nextOrder, nextMap, removed } = filterNcServerToHost();
        const mutated = emitHostNcFrame(frame, seq, nextOrder, nextMap, origReplaces);
        noteNcAfter("dense", removed, frame);
        return Math.max(removed, mutated);
      }
      if (pokeNcRequestFull(frame)) {
        noteNcAfter("poke-full", 0, frame);
        return 1;
      }
      emitHostHeartbeat(frame);
      noteNcAfter("hb-unready", 0, frame);
      return 1;
    }
    const applied = applyIncomingNcPatch(frame);
    if (!applied.ok) {
      if (applied.reason === "seq") {
        emitHostHeartbeat(frame);
        noteNcAfter("hb-seq", 0, frame);
        return 1;
      }
      if (pokeNcRequestFull(frame)) {
        ncServer.ready = false;
        noteNcAfter("apply-fail", 0, frame, { reason: applied.reason });
        return 1;
      }
      emitHostHeartbeat(frame);
      noteNcAfter("hb-apply-fail", 0, frame, { reason: applied.reason });
      return 1;
    }
    if (applied.heartbeat) ncServer.lastSeq = seq;
    const { nextOrder, nextMap, removed } = filterNcServerToHost();
    const mutated = emitHostNcFrame(frame, seq, nextOrder, nextMap, origReplaces);
    noteNcAfter(applied.heartbeat ? "hb" : "patch", removed, frame);
    return Math.max(removed, mutated);
  }

  function filterPumpRankFrameInPlace(frame) {
    if (!frame || typeof frame !== "object") return 0;
    if (ncRewrittenFrames.has(frame)) return 0;
    ncRewrittenFrames.add(frame);
    const kind = Number(frame.kind);
    if (kind === 2 || (Array.isArray(frame.data) && !Array.isArray(frame.replaces))) {
      return rewriteNcFullFrame(frame);
    }
    if (kind === 1 || Array.isArray(frame.replaces)) {
      return rewriteNcPatchFrame(frame);
    }
    if (Array.isArray(frame.data)) {
      return rewriteNcFullFrame(frame);
    }
    return 0;
  }

  // ---------- GMGN pumpRank-mix「columns-fields-v2」（js-mcp 2026-11-24） ----------
  // res.payload.data.columns.NewCreations =
  //   { kind:"full", seq, data:[token…] }
  //   { kind:"patch", seq, baseSeq, additions:[{mode,data}], updates:[{id,set}],
  //     removals:[id], order:{ targetLen, replaces:[{i,id}] }, observations:[{id}] }
  // id = `${address}-bsc`。旧版 newCreations.frame 解析认不出这层，过滤和宿主数据都失效。
  const NC_V2_RECENT_MAX = 120;
  const ncV2 = {
    order: /** @type {string[]} */ [],
    tokens: /** @type {Map<string, object>} */ new Map(),
    /** 刚离开 order 的卡：回到 order 却不带 additions 时用它补真实数据（不留空卡）。 */
    recent: /** @type {Map<string, object>} */ new Map(),
    /** 宿主现在手里的 id（过滤后发给宿主的 order） */
    hostIds: /** @type {Set<string>} */ new Set(),
    /** 当前被藏的 id（只为新藏的记样本，避免每帧刷满 40 条样本环） */
    hiddenIds: /** @type {Set<string>} */ new Set(),
    ready: false
  };
  const ncV2Seen = new WeakSet();

  function ncV2RowToken(row) {
    return unwrapGmgnTokenRow(row) || row;
  }

  function ncV2RowId(row) {
    const tok = ncV2RowToken(row);
    return tok && typeof tok === "object" ? ncItemId(tok, (row && row.__key) || tok.__key) : "";
  }

  function ncV2Addr(id, tok) {
    return gmgnAddr(tok) || addrFromPatchId(id);
  }

  function ncV2Hidden(id) {
    const tok = ncV2.tokens.get(id);
    const addr = ncV2Addr(id, tok);
    if (!addr) return false;
    if (gmgnStickyHide(addr, tok && tok.__ncV2Stub ? null : tok)) {
      ncKeepPool.delete(addr);
      return true;
    }
    return false;
  }

  function ncV2Remember(id, tok) {
    if (!id || !tok || tok.__ncV2Stub) return;
    ncV2.recent.delete(id);
    ncV2.recent.set(id, tok);
    while (ncV2.recent.size > NC_V2_RECENT_MAX) {
      ncV2.recent.delete(ncV2.recent.keys().next().value);
    }
  }

  function ncV2NoteHidden(hidden, channel) {
    for (const id of hidden) {
      if (ncV2.hiddenIds.has(id)) continue;
      const tok = ncV2.tokens.get(id);
      noteRemovedSample(ncV2Addr(id, tok), tok && !tok.__ncV2Stub ? gmgnTal(tok) : null, channel);
    }
    ncV2.hiddenIds = new Set(hidden);
  }

  function ncV2ApplyFull(col) {
    const order = [];
    const tokens = new Map();
    const rows = Array.isArray(col.data) ? col.data : [];
    for (let i = 0; i < rows.length; i += 1) {
      const id = ncV2RowId(rows[i]);
      if (!id || tokens.has(id)) continue;
      order.push(id);
      tokens.set(id, ncV2RowToken(rows[i]));
    }
    for (const [id, tok] of ncV2.tokens) if (!tokens.has(id)) ncV2Remember(id, tok);
    ncV2.order = order;
    ncV2.tokens = tokens;
    ncV2.ready = true;
  }

  /**
   * 按 Worker 语义喂影子；失败返回 false（调用方只按 hideAddrSet 剥这一帧）。
   * order.replaces 是满的（实测每帧 0..targetLen-1 全给）时可从这一帧自愈；
   * 影子里没有、最近离开表里也没有的 id 才记占位（只按 hideAddrSet 判）。
   */
  function ncV2ApplyPatch(col) {
    const ord0 = col.order;
    const dense =
      ord0 &&
      Array.isArray(ord0.replaces) &&
      Number(ord0.targetLen) >= 0 &&
      ord0.replaces.length === Number(ord0.targetLen);
    if (!ncV2.ready && !dense) return false;
    // 失败后自愈也保留旧 tokens：被藏的卡仍有 s_tal，白名单放行照常工作。
    const tokens = new Map(ncV2.tokens);
    const adds = Array.isArray(col.additions) ? col.additions : [];
    for (let i = 0; i < adds.length; i += 1) {
      const a = adds[i];
      const tok = a && a.data ? ncV2RowToken(a.data) : null;
      const id = tok ? ncV2RowId(a.data) : "";
      if (!id) continue;
      const prev = tokens.get(id) || ncV2.recent.get(id);
      const full = !a.mode || a.mode === "all";
      tokens.set(id, full || !prev || prev.__ncV2Stub ? tok : { ...prev, ...tok });
    }
    const ups = Array.isArray(col.updates) ? col.updates : [];
    for (let i = 0; i < ups.length; i += 1) {
      const u = ups[i];
      const id = u && String(u.id || "");
      if (!id || !u.set || typeof u.set !== "object") continue;
      const prev = tokens.get(id);
      if (prev && !prev.__ncV2Stub) tokens.set(id, { ...prev, ...u.set });
    }
    const rems = Array.isArray(col.removals) ? col.removals : [];
    for (let i = 0; i < rems.length; i += 1) {
      const id = String(rems[i] || "");
      ncV2Remember(id, tokens.get(id));
      tokens.delete(id);
    }
    let order = ncV2.ready ? ncV2.order.slice() : [];
    const ord = col.order;
    if (ord && typeof ord === "object") {
      const tl = Number(ord.targetLen);
      if (!Number.isFinite(tl) || tl < 0) return false;
      if (tl < order.length) order.length = tl;
      else for (let i = order.length; i < tl; i += 1) order[i] = "";
      const reps = Array.isArray(ord.replaces) ? ord.replaces : [];
      for (let i = 0; i < reps.length; i += 1) {
        const idx = Number(reps[i] && reps[i].i);
        const id = String((reps[i] && reps[i].id) || "");
        if (!Number.isFinite(idx) || idx < 0 || idx >= tl || !id) return false;
        order[idx] = id;
      }
    } else {
      order = order.filter((id) => tokens.has(id));
    }
    for (let i = 0; i < order.length; i += 1) {
      const id = order[i];
      if (!id) return false;
      if (tokens.has(id)) continue;
      const back = ncV2.recent.get(id);
      if (back) {
        tokens.set(id, back);
        continue;
      }
      if (!dense) return false;
      tokens.set(id, { __ncV2Stub: true, address: addrFromPatchId(id) });
    }
    const keep = new Set(order);
    for (const [id, tok] of [...tokens]) {
      if (keep.has(id)) continue;
      ncV2Remember(id, tok);
      tokens.delete(id);
    }
    if (!ncV2.ready) ncV2.hostIds = new Set(order);
    ncV2.order = order;
    ncV2.tokens = tokens;
    ncV2.ready = true;
    return true;
  }

  /**
   * 影子对不上的那一帧：不重写 order。新增行按自己的 s_tal 判（并记进 recent，
   * 下一帧自愈时有真实数据，不会变成只认 hideAddrSet 的占位）；更新 / 观测只剥 hideAddrSet 命中的。
   */
  function ncV2StripKnownHidden(col) {
    const isHid = (id) => {
      const a = addrFromPatchId(id);
      return Boolean(a) && hideAddrSet.has(a);
    };
    let n = 0;
    if (Array.isArray(col.additions)) {
      const before = col.additions.length;
      col.additions = col.additions.filter((a) => {
        const row = a && a.data;
        const id = ncV2RowId(row);
        if (!id) return true;
        const tok = ncV2RowToken(row);
        if (!a.mode || a.mode === "all") ncV2Remember(id, tok);
        const addr = gmgnAddr(tok) || addrFromPatchId(id);
        return !(addr && gmgnStickyHide(addr, tok));
      });
      n += before - col.additions.length;
    }
    if (!hideAddrSet.size) return n;
    if (Array.isArray(col.updates)) col.updates = col.updates.filter((u) => !isHid(String(u && u.id)));
    if (Array.isArray(col.observations)) {
      col.observations = col.observations.filter((o) => !isHid(String(o && o.id)));
    }
    return n;
  }

  function filterNcColumnV2InPlace(col) {
    if (!col || typeof col !== "object" || ncV2Seen.has(col)) return 0;
    ncV2Seen.add(col);
    const kind = String(col.kind || "").toLowerCase();
    if (kind === "full" || (Array.isArray(col.data) && !col.order)) {
      ncV2ApplyFull(col);
      const rows = Array.isArray(col.data) ? col.data : [];
      const hidden = new Set();
      for (let i = 0; i < ncV2.order.length; i += 1) {
        if (ncV2Hidden(ncV2.order[i])) hidden.add(ncV2.order[i]);
      }
      // 写回原始行（保持宿主期望的包装形状），只去掉被藏的。
      const kept = rows.filter((row) => {
        const id = ncV2RowId(row);
        return !id || !hidden.has(id);
      });
      ncV2.hostIds = new Set(kept.map((row) => ncV2RowId(row)).filter(Boolean));
      ncV2NoteHidden(hidden, "nc-v2-full");
      if (hidden.size > 0) col.data = kept;
      noteNcAfter("v2-full", hidden.size, { kind: 2, data: kept, targetLen: kept.length });
      return hidden.size;
    }
    if (kind !== "patch") return 0;
    const wasReady = ncV2.ready;
    let prevHost = ncV2.hostIds;
    if (!ncV2ApplyPatch(col)) {
      ncV2.ready = false;
      const stripped = ncV2StripKnownHidden(col);
      noteNcAfter("v2-patch-unready", stripped, { kind: 1 });
      return stripped;
    }
    const hidden = new Set();
    for (let i = 0; i < ncV2.order.length; i += 1) {
      if (ncV2Hidden(ncV2.order[i])) hidden.add(ncV2.order[i]);
    }
    const filtered = ncV2.order.filter((id) => !hidden.has(id));
    const filteredSet = new Set(filtered);
    if (!wasReady) {
      // 自愈帧：ncV2ApplyPatch 已把 hostIds 设成本帧之后的完整 order。宿主帧前持有的
      // 只能估：去掉 Worker 本帧新增的、补回 Worker 本帧删掉的。估错时宿主照旧要一帧 full。
      const est = new Set(ncV2.hostIds);
      const adds = Array.isArray(col.additions) ? col.additions : [];
      for (let i = 0; i < adds.length; i += 1) est.delete(ncV2RowId(adds[i] && adds[i].data));
      const rems0 = Array.isArray(col.removals) ? col.removals : [];
      for (let i = 0; i < rems0.length; i += 1) {
        const id = String(rems0[i] || "");
        if (id) est.add(id);
      }
      prevHost = est;
    }
    // 影子里只有占位、补不了数据的 id 也记进 hostIds：这帧宿主会拒收并要 full，
    // ncV2ApplyFull 会重设 hostIds，偏差不会延续。
    ncV2.hostIds = filteredSet;
    ncV2NoteHidden(hidden, "nc-v2-patch");
    const sane = ncV2SanitizePatchForHost(col, prevHost, filtered, filteredSet);
    // 有被藏卡时 order 一定和 Worker 的不同（字符串通道要靠返回值决定是否重新序列化）。
    if (!sane.changed && hidden.size === 0) return 0;
    noteNcAfter("v2-patch", hidden.size, {
      kind: 1,
      replaces: col.order.replaces,
      targetLen: filtered.length,
      fixedRem: sane.fixedRem,
      fixedAdd: sane.fixedAdd
    });
    return Math.max(1, hidden.size);
  }
  /**
   * js-mcp 2026-12（GMGN `_app` 列 store 的 patch 校验）：removals 必须是宿主 map 里有的 id、
   * additions 不能是宿主已有的、updates / observations / order 只能引用宿主 map，order 必须是
   * 宿主 map 的完整排列。任何一条不满足 → `rejected` + `requestFull`，Worker 回一帧 full，
   * 列表整页重建；空格 / 悬停暂停也挡不住重建（用户看到「暂停了还跳 CA」）。
   * 旧逻辑把 Worker 对「被藏卡」的 removals（宿主从没拿到过）原样透传，开屏蔽后几乎每离开
   * 一张被藏卡就触发一次 full。这里按宿主实际持有的 id 重写整帧，保证宿主一定接受。
   * 宿主持有 = 上一帧 hostIds；本帧之后宿主持有 = filtered。
   */
  function ncV2SanitizePatchForHost(col, prevHost, filtered, filteredSet) {
    const before = ncV2PatchSig(col);
    // 1) removals：宿主有、但这帧之后不该再有的（离开 order 的 + 被藏的）。
    const rems = [];
    for (const id of prevHost) if (!filteredSet.has(id)) rems.push(id);
    const remSet = new Set(rems);
    const kept = new Set();
    for (const id of prevHost) if (!remSet.has(id)) kept.add(id);
    // 2) additions：每个宿主还没有、要显示的 id 恰好一条。
    const workerAdds = new Map();
    const srcAdds = Array.isArray(col.additions) ? col.additions : [];
    for (let i = 0; i < srcAdds.length; i += 1) {
      const a = srcAdds[i];
      const id = ncV2RowId(a && a.data);
      if (!id || !filteredSet.has(id)) continue;
      const prev = workerAdds.get(id);
      const full = !a.mode || a.mode === "all";
      if (!prev || (full && prev.mode && prev.mode !== "all")) workerAdds.set(id, a);
    }
    const additions = [];
    let fixedAdd = 0;
    for (let i = 0; i < filtered.length; i += 1) {
      const id = filtered[i];
      const wa = workerAdds.get(id);
      if (kept.has(id)) {
        // 宿主已有（之前由插件补过数据）而 Worker 又发了 addition：先移再加，数据用 Worker 新的。
        if (wa) {
          // 部分字段行（index 等）不能顶掉宿主手里的完整行：改用影子完整行，没有就不动。
          let row = wa;
          if (wa.mode && wa.mode !== "all") {
            const tok = ncV2.tokens.get(id);
            row = tok && !tok.__ncV2Stub ? { mode: "all", data: tok } : null;
          }
          if (row) {
            rems.push(id);
            kept.delete(id);
            additions.push(row);
          }
        }
        continue;
      }
      if (wa) {
        additions.push(wa);
        continue;
      }
      const tok = ncV2.tokens.get(id);
      if (tok && !tok.__ncV2Stub) {
        additions.push({ mode: "all", data: tok });
        fixedAdd += 1;
      }
      // 影子里也没有数据（极少：自愈占位）：不补，让宿主按原机制要一帧 full。
    }
    const hostNext = new Set(kept);
    for (let i = 0; i < additions.length; i += 1) hostNext.add(ncV2RowId(additions[i].data));
    const srcRems = Array.isArray(col.removals) ? col.removals : [];
    let fixedRem = 0;
    for (let i = 0; i < srcRems.length; i += 1) {
      if (!prevHost.has(String(srcRems[i] || ""))) fixedRem += 1;
    }
    col.removals = rems;
    col.additions = additions;
    if (Array.isArray(col.updates)) {
      const seenUp = new Set();
      col.updates = col.updates.filter((u) => {
        const id = String((u && u.id) || "");
        if (!hostNext.has(id) || seenUp.has(id)) return false;
        seenUp.add(id);
        return true;
      });
    }
    if (Array.isArray(col.observations)) {
      col.observations = col.observations.filter((o) => hostNext.has(String((o && o.id) || "")));
    }
    col.order = {
      ...(col.order && typeof col.order === "object" ? col.order : {}),
      targetLen: filtered.length,
      replaces: filtered.map((id, i) => ({ i, id }))
    };
    return { changed: ncV2PatchSig(col) !== before, fixedRem, fixedAdd };
  }
  /**
   * 只比较成员（排序后的 id 集合），不比顺序、不比 order 写法：Worker 的合法帧被改写成
   * 等价的稠密 order 不算「改过」，调用方就不会每帧重新序列化 / 记过滤统计。
   * order 只在有卡被藏或成员变了时才会和 Worker 的不等价，这两种情况上面的集合都会变。
   */
  function ncV2PatchSig(col) {
    const ids = (list, pick) =>
      Array.isArray(list) ? list.map(pick).sort().join(",") : "";
    return [
      ids(col.removals, (x) => String(x)),
      ids(col.additions, (a) => ncV2RowId(a && a.data) + ":" + String((a && a.mode) || "all")),
      ids(col.updates, (u) => String(u && u.id)),
      ids(col.observations, (o) => String(o && o.id))
    ].join("|");
  }

  /** 与 collectPumpRankData 同一套 newCreations 列；即将打满/已开盘不滤。 */
  function filterPumpRankDataInPlace(data) {
    if (!prefsOn() || !data || typeof data !== "object") return 0;
    let removed = 0;
    if (data.columns && typeof data.columns === "object" && data.columns.NewCreations) {
      removed += filterNcColumnV2InPlace(data.columns.NewCreations);
    }
    const dut = data.dataUpdateType;
    if (
      (dut === 2 || dut === "SNAP_SHOT" || String(dut).toUpperCase() === "SNAP_SHOT") &&
      data.data &&
      data.data !== data &&
      typeof data.data === "object"
    ) {
      try {
        noteGmgnTransport("main-thread");
      } catch (_mt) {
        // ignore
      }
      removed += filterPumpRankDataInPlace(data.data);
    }
    const cols = ["newCreations", "new_creation", "new_creations"];
    for (let i = 0; i < cols.length; i += 1) {
      const block = data[cols[i]];
      if (!block) continue;
      if (Array.isArray(block)) {
        removed += filterAndRememberNcList(block, true);
        continue;
      }
      if (typeof block !== "object") continue;
      if (Array.isArray(block.frame)) {
        removed += filterAndRememberNcList(block.frame, true);
      } else if (block.frame && typeof block.frame === "object") {
        removed += filterPumpRankFrameInPlace(block.frame);
      }
      if (Array.isArray(block.tokens)) {
        removed += filterAndRememberNcList(block.tokens, true);
      }
      const deltas = [
        block.upserts,
        block.frame && block.frame.upserts
      ];
      for (let k = 0; k < deltas.length; k += 1) {
        const list = deltas[k];
        const hiddenKeys = takeHiddenUpsertKeys(list);
        removed += filterAndRememberNcList(list, false);
        const target = k === 0 ? block : block.frame;
        removed += pushRemovals(target, hiddenKeys);
        if (target !== block) removed += pushRemovals(block, hiddenKeys);
      }
      const maybeSnap = [
        Array.isArray(block.data) ? block.data : null,
        block.frame && Array.isArray(block.frame.data) ? block.frame.data : null
      ];
      for (let k = 0; k < maybeSnap.length; k += 1) {
        const list = maybeSnap[k];
        if (!list || list === block.tokens) continue;
        removed += filterAndRememberNcList(list, looksLikeNcSnapshotList(list));
      }
      // PATCH 宿主只认 frame.replaces；不要每帧把 hideAddr 灌进 removals。
      if (!(block.frame && Array.isArray(block.frame.replaces))) {
        removed += injectHideAddrRemovesOnNcBlock(block);
      }
      try {
        const prev = window.__flapFeeLastNcAfter;
        const fr = block.frame;
        window.__flapFeeLastNcAfter = {
          ...(prev && typeof prev === "object" ? prev : {}),
          t: Date.now(),
          removed,
          frLen: Array.isArray(fr) ? fr.length : -1,
          nRem: Array.isArray(block.removals) ? block.removals.length : -1,
          rem0: Array.isArray(block.removals) && block.removals[0]
            ? String(block.removals[0]).slice(0, 72)
            : "",
          kind: fr && fr.kind != null ? fr.kind : (prev && prev.kind),
          nRep: fr && Array.isArray(fr.replaces) ? fr.replaces.length : (prev && prev.nRep),
          hostLen: ncHost.order.length,
          serverLen: ncServer.order.length
        };
      } catch (_after) {
        // ignore
      }
    }
    return removed;
  }

  function filterPumpRankEnvelopeInPlace(msg) {
    if (!prefsOn() || !msg || typeof msg !== "object") return 0;
    let removed = 0;
    const seen = new Set();
    const walk = (obj, depth) => {
      if (!obj || typeof obj !== "object" || depth > 6 || seen.has(obj)) return;
      seen.add(obj);
      removed += filterPumpRankDataInPlace(obj);
      // 必须含 response：刷新/多开时 getFullFrame 是
      // { type:"request_plugin", response:{ body:{ newCreations:{ frame } } } }
      // 旧键表拆不到 body，未过滤 60 条会直接 publishState。
      const keys = [
        "res",
        "payload",
        "data",
        "body",
        "message",
        "frame",
        "result",
        "response"
      ];
      for (let i = 0; i < keys.length; i += 1) {
        const inner = obj[keys[i]];
        if (inner && typeof inner === "object") walk(inner, depth + 1);
      }
    };
    walk(msg, 0);
    return removed;
  }

  const hostFeeJsonSeen = new WeakSet();

  /** 只扫已知宿主路径，避免全树 walk（HTTP/WS 热路径降载）。 */
  function collectHostFeesFromJson(json, depth) {
    const d = depth || 0;
    if (!isFeePageContext() || !json || typeof json !== "object") return;
    if (d > 4) return;
    if (d === 0) {
      if (hostFeeJsonSeen.has(json)) return;
      hostFeeJsonSeen.add(json);
    }
    let handled = false;
    try {
      const portEv = unwrapDebotPortalPort(json);
      if (portEv) {
        noteDebotTransport("shared-worker");
        if (/^meme:/i.test(portEv.event)) {
          for (let i = 0; i < portEv.args.length; i += 1) {
            collectHostFeesFromDebotArg(portEv.args[i]);
          }
        }
        handled = true;
      }
      const pumpTouched = collectPumpRankEnvelope(json);
      if (!pumpTouched) {
        collectPumpRankData(json);
        if (json.data && json.data !== json) collectPumpRankData(json.data);
      }
      collectGmgnPoolQuotesFromJson(json);
      // GMGN WS delta / update
      if (
        json.channel === "trenches_delta" ||
        json.channel === "trenches_update"
      ) {
        const data = json.data;
        if (data && Array.isArray(data.t)) collectHostFeesFromGmgnTokens(data.t);
        handled = true;
      }
      if (Array.isArray(json.t)) {
        collectHostFeesFromGmgnTokens(json.t);
        handled = true;
      }

      // Debot Socket.IO: ["meme:new", { token }]
      if (
        Array.isArray(json) &&
        json.length >= 2 &&
        typeof json[0] === "string" &&
        /meme:/i.test(json[0])
      ) {
        const payload = json[1];
        const tok =
          payload && typeof payload === "object"
            ? payload.token || payload
            : null;
        if (tok) collectHostFeesFromDebotRow(tok);
        handled = true;
      }

      const tryGmgnNcBlock = (block) => {
        if (block && Array.isArray(block.tokens)) {
          collectHostFeesFromGmgnTokens(block.tokens);
          handled = true;
        }
      };

      tryGmgnNcBlock(json.new_creation);
      const data = json.data;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        tryGmgnNcBlock(data.new_creation);
        if (Array.isArray(data.new_creations)) {
          for (let i = 0; i < data.new_creations.length; i++) {
            collectHostFeesFromDebotRow(data.new_creations[i]);
          }
          handled = true;
        }
        for (const debotCol of ["completing", "completed"]) {
          const col = data[debotCol];
          if (!Array.isArray(col)) continue;
          for (let i = 0; i < col.length; i++) {
            collectHostFeesFromDebotRow(col[i]);
          }
          handled = true;
        }
        if (data.channel === "trenches_delta" || data.channel === "trenches_update") {
          if (Array.isArray(data.t)) collectHostFeesFromGmgnTokens(data.t);
          if (data.data && Array.isArray(data.data.t)) {
            collectHostFeesFromGmgnTokens(data.data.t);
          }
          handled = true;
        }
        for (const k of Object.keys(data)) {
          if (isGmgnNewCreationColumnKey(k)) tryGmgnNcBlock(data[k]);
        }
      }
      for (const k of Object.keys(json)) {
        if (k === "data" || k === "new_creation") continue;
        if (isGmgnNewCreationColumnKey(k)) tryGmgnNcBlock(json[k]);
      }

      // SharedWorker 外壳：{ type, payload/data/message/body/response: { channel, data } }
      if (!handled && d < 3) {
        for (const k of ["payload", "data", "body", "message", "res", "response"]) {
          const inner = json[k];
          if (inner && typeof inner === "object" && inner !== json) {
            collectHostFeesFromJson(inner, d + 1);
          }
        }
      }
    } catch (_e) {
      // ignore
    }
  }

  function nativeJsonParse(text, reviver) {
    return reviver !== undefined
      ? NATIVE_JSON_PARSE(text, reviver)
      : NATIVE_JSON_PARSE(text);
  }

  function collectHostFeesFromHttp(url, text) {
    const u = String(url || "");
    // K 线详情：只取「只用宿主数据」的币（CAS20 / 4444 / brew），不进通用解析，
    // 避免改变 Flap / Four 税币在 K 线上的数据来源（它们照旧等 /modes）。
    const gmgnFull = u.includes("token_full_info");
    const debotDetail = u.includes("/api/dashboard/token/detail");
    if (gmgnFull || debotDetail) {
      if (typeof text !== "string" || text.length < 40) return;
      try {
        const full = nativeJsonParse(text);
        const data = full?.data && typeof full.data === "object" ? full.data : null;
        if (data && gmgnFull) collectHostOnlyFromGmgnFullInfo(data);
        if (data && debotDetail) collectHostOnlyFromDebotDetail(data);
      } catch (_full) {
        // ignore
      }
      return;
    }
    if (!hostFeeUrlLooksUseful(u)) {
      return;
    }
    if (!text || text.length < 40) return;
    try {
      const json = nativeJsonParse(text);
      collectHostFeesFromJson(json);
      collectGmgnPoolQuotesFromJson(json);
      if (
        /mutil_window_token_info|multi_token_info|token_info_brief/i.test(u) &&
        Array.isArray(json?.data)
      ) {
        const rows = json.data;
        const lim = Math.min(rows.length, 24);
        for (let i = 0; i < lim; i += 1) {
          ingestGmgnTokenLike(rows[i], "full");
          noteGmgnChartCreatedAt(rows[i]);
        }
      } else if (
        /mutil_window_token_info|multi_token_info|token_info_brief/i.test(u) &&
        json?.data &&
        typeof json.data === "object"
      ) {
        noteGmgnChartCreatedAt(json.data);
      }
      if (/meme\/v\d+\/ranks/i.test(u)) {
        flushHostFeePendingNow();
        try {
          window.postMessage(
            { source: "flap-fee-info", type: "host-fee-ranks-done", site: "debot" },
            "*"
          );
        } catch (_rd) {
          // ignore
        }
      }
      if (
        u.includes("mutil_window_token_security_launchpad") ||
        u.includes("token_fee_info")
      ) {
        const lp = json?.data?.launchpad;
        const sec = json?.data?.security || json?.data?.token?.security;
        const tal = Core.gmgnPickTal(sec) || Core.gmgnPickTal(json?.data);
        const ca = String(
          json?.data?.address || sec?.address || lp?.address || ""
        ).toLowerCase();
        const dataBag = json?.data && typeof json.data === "object" ? json.data : {};
        const lpObj = lp && typeof lp === "object" ? lp : null;
        // 发射台可能在 launchpad / lpp / pool.exchange，不能只看 data.launchpad。
        const lpItem = {
          launchpad_platform:
            dataBag.launchpad_platform ||
            dataBag.lpp ||
            (lpObj && (lpObj.launchpad_platform || lpObj.lpp)) ||
            "",
          lpp: dataBag.lpp || (lpObj && lpObj.lpp) || "",
          launchpad:
            (typeof lp === "string" ? lp : "") ||
            (lpObj && lpObj.launchpad) ||
            dataBag.launchpad ||
            "",
          pool: dataBag.pool || (lpObj && lpObj.pool) || null,
          migrated_pool_exchange:
            dataBag.migrated_pool_exchange || (lpObj && lpObj.migrated_pool_exchange) || "",
          exchange: dataBag.exchange || ""
        };
        const plat = Core.platformFromLaunchpad(gmgnLaunchpadFamily(lpItem));
        const quoteAddr = String(
          (lp && typeof lp === "object" && (lp.launch_quote_address || lp.qa || lp.quote_address)) ||
            dataBag.launch_quote_address ||
            dataBag.quote_address ||
            dataBag.qa ||
            ""
        ).toLowerCase();
        const feeItem = {
          a: ca,
          s_tal: tal,
          tax_allocation: tal,
          security: sec,
          buy_tax: dataBag.buy_tax,
          sell_tax: dataBag.sell_tax,
          total_buy_tax: dataBag.total_buy_tax,
          total_sell_tax: dataBag.total_sell_tax,
          qa: quoteAddr,
          quote_address: quoteAddr,
          launch_quote_address: quoteAddr,
          pool: dataBag.pool,
          symbol: dataBag.symbol || dataBag.name
        };
        if (ca && plat === "brew") {
          rememberBrewAddr(ca);
          rememberNotGeniusAddr(ca);
          collectHostFeesFromGmgnItem({
            ...feeItem,
            launchpad: "brew",
            launchpad_platform: "brew",
            f: { launchpad: "brew", launchpad_platform: "brew" }
          });
        } else if (
          ca &&
          isFourPoolSuffix(ca) &&
          (!plat || plat === "four" || plat === "four_pool")
        ) {
          collectHostFeesFromGmgnItem({
            ...feeItem,
            launchpad: lpItem.launchpad || "fourmeme",
            launchpad_platform: lpItem.launchpad_platform || "fourmeme",
            f: {
              launchpad: lpItem.launchpad || "fourmeme",
              launchpad_platform: lpItem.launchpad_platform || "fourmeme"
            }
          });
        } else if (ca && plat && plat !== "geniusfun" && isGeniusFunSuffix(ca)) {
          rememberNotGeniusAddr(ca);
        } else if (ca && plat === "geniusfun") {
          rememberGeniusFunAddr(ca);
          collectHostFeesFromGmgnItem({
            ...feeItem,
            launchpad: "geniusfun",
            launchpad_platform: "geniusfun",
            f: { launchpad: "geniusfun", launchpad_platform: "geniusfun" }
          });
        } else if (tal && (TARGET_TOKEN_RE.test(ca) || gmgnIsPonsV2(lpItem))) {
          collectHostFeesFromGmgnItem({
            ...feeItem,
            launchpad: lpItem.launchpad,
            launchpad_platform: lpItem.launchpad_platform,
            f: {
              launchpad: lpItem.launchpad,
              launchpad_platform: lpItem.launchpad_platform
            }
          });
        }
      }
    } catch (_e) {
      // ignore
    }
  }

  /** 只用宿主数据、K 线顶栏没有 /modes 可等的币：Flap CAS20、Four 已迁移 4444、brew。 */
  function isHostOnlyDetailToken(ca, launchpads) {
    if (!/^0x[a-f0-9]{40}$/.test(ca)) return false;
    if (isFlapCas20Addr(ca)) return true;
    let plat = "";
    for (let i = 0; i < launchpads.length && !plat; i += 1) {
      plat = Core.platformFromLaunchpad(launchpads[i]);
    }
    if (plat === "brew") return true;
    return isFourPoolSuffix(ca) && (!plat || plat === "four");
  }

  /**
   * GMGN K 线（2026-12 起）用 mrwapi/v2/token_full_info 拉代币详情，不再打 token_fee_info，
   * 只用宿主数据的币（CAS20 / 4444 / brew）顶栏因此一直没有徽章。别的币仍走 /modes，不动。
   */
  function collectHostOnlyFromGmgnFullInfo(data) {
    // K 线「✦创建」：GMGN K 线页不再拉 mutil_window_token_info，创建时间只剩这里的 create_timestamp。
    try {
      noteGmgnChartCreatedAt(data);
    } catch (_birth) {
      // ignore
    }
    const ca = String(data.address || "").toLowerCase();
    const launchpad = String(data.launchpad || "");
    const launchpadPlatform = String(data.launchpad_platform || "");
    if (!isHostOnlyDetailToken(ca, [launchpadPlatform, launchpad])) return;
    const chain = String(data.chain || "bsc").toLowerCase();
    if (chain !== "bsc") return;
    const feat = data.feature && typeof data.feature === "object" ? data.feature : {};
    const tal = Core.gmgnPickTal(feat);
    const pool = data.main_pool && typeof data.main_pool === "object" ? data.main_pool : {};
    const launchQa = String(data.launch_quote_address || "").toLowerCase();
    const qa =
      launchQa && !/^0x0{40}$/.test(launchQa)
        ? launchQa
        : String(pool.quote_address || "").toLowerCase();
    if (String(launchpadPlatform || launchpad).toLowerCase() === "brew") {
      rememberBrewAddr(ca);
      rememberNotGeniusAddr(ca);
    }
    collectHostFeesFromGmgnItem({
      a: ca,
      chain: "bsc",
      launchpad,
      launchpad_platform: launchpadPlatform,
      // brew 有分配时要画分配（与 token_fee_info 同字段）
      s_tal: tal,
      tax_allocation: tal,
      security: feat.security,
      buy_tax: feat.buy_tax,
      sell_tax: feat.sell_tax,
      qa,
      quote_address: qa,
      launch_quote_address: qa,
      // 只在 qa 是主池报价时才借主池的名字（WBNB → BNB），发射报价走地址目录。
      pool: qa === String(pool.quote_address || "").toLowerCase() ? { quote_symbol: pool.quote_symbol } : null,
      symbol: data.symbol || data.name,
      f: { launchpad, launchpad_platform: launchpadPlatform }
    });
    flushHostFeePendingNow();
  }

  /**
   * Debot K 线顶栏的纤维只有 {chain,address}，只用宿主数据的币（CAS20 / 4444 / brew）
   * 没有 /modes 可等，只能读 /api/dashboard/token/detail。
   * data.token.meta 与战壕行同形（launchpad_extra.base_token）；底池名在 data.pair.base_token_symbol。
   */
  function collectHostOnlyFromDebotDetail(data) {
    const token = data.token && typeof data.token === "object" ? data.token : null;
    const meta = token && token.meta && typeof token.meta === "object" ? token.meta : null;
    if (!meta) return;
    const ca = String(meta.address || "").toLowerCase();
    const pair = data.pair && typeof data.pair === "object" ? data.pair : {};
    // K 线「✦创建」：Debot 的创建时间只在 K 线详情里（meta.creation_timestamp / pair.createTimestamp）。
    try {
      noteGmgnChartCreatedAt({
        address: meta.address,
        creation_timestamp: meta.creation_timestamp || pair.createTimestamp
      });
    } catch (_birth) {
      // ignore
    }
    if (!isHostOnlyDetailToken(ca, [String(meta.launchpad || "")])) return;
    const extra = meta.launchpad_extra && typeof meta.launchpad_extra === "object" ? meta.launchpad_extra : {};
    const launchpadExtra = { ...extra };
    if (!launchpadExtra.base_token_symbol && pair.base_token_symbol) {
      launchpadExtra.base_token_symbol = pair.base_token_symbol;
    }
    collectHostFeesFromDebotRow({
      ...token,
      contract: ca,
      chain: String(meta.chain || "bsc").toLowerCase(),
      meta: { ...meta, launchpad_extra: launchpadExtra }
    });
    flushHostFeePendingNow();
  }

  function textMightBeHostFeeFeed(text) {
    if (typeof text !== "string" || text.length < 40) return false;
    const c0 = text.charCodeAt(0);
    if (c0 !== 123 && c0 !== 91) return false;
    return (
      text.indexOf("s_tal") !== -1 ||
      text.indexOf("s_txa") !== -1 ||
      text.indexOf("tax_allocation") !== -1 ||
      text.indexOf("launchpad_extra") !== -1 ||
      text.indexOf("trenches_delta") !== -1 ||
      text.indexOf("trenches_update") !== -1 ||
      text.indexOf("trenches_rank") !== -1 ||
      text.indexOf("meme:new") !== -1 ||
      text.indexOf("pons_v2") !== -1 ||
      text.indexOf("geniusfun") !== -1 ||
      text.indexOf("genius.fun") !== -1 ||
      text.indexOf("fourmeme") !== -1 ||
      text.indexOf('"brew"') !== -1 ||
      text.indexOf("pumpRank") !== -1
    );
  }

  function payloadMightBeHostFee(data) {
    if (data == null) return false;
    if (typeof data === "string") return textMightBeHostFeeFeed(data);
    if (typeof data !== "object") return false;
    if (data.launchpad_extra || Core.gmgnHasTal(data)) return true;
    const pn = data.pluginName || (data.payload && data.payload.pluginName);
    if (pn && /pumpRank|trench|meme/i.test(String(pn))) return true;
    const ch = data.channel || (data.data && data.data.channel);
    if (ch && /trenches_|ranks/i.test(String(ch))) return true;
    const typ = data.type || data.event;
    if (typ === "socket-event" || typ === "meme:new" || typ === "request_plugin") {
      return true;
    }
    if (data.newCreations || data.new_creation) return true;
    if (data.res && data.res.data) return true;
    return false;
  }

  /** GMGN SharedWorker / MessagePort 帧：与 HTTP 一样提取 s_tal（过滤关时也要跑） */
  function unwrapSocketIoText(text) {
    if (typeof text !== "string") return text;
    const t = text.trim();
    if (!t) return t;
    const m = t.match(/^\d+(\[.*\])$/s);
    if (m) return m[1];
    return t;
  }

  function tapHostFeePortData(data) {
    if (!isFeePageContext() || data == null) return;
    if (!payloadMightBeHostFee(data)) return;
    try {
      if (typeof data === "string") {
        const payload = unwrapSocketIoText(data);
        const c0 = payload.charAt(0);
        if (c0 !== "{" && c0 !== "[") return;
        collectHostFeesFromJson(NATIVE_JSON_PARSE(payload));
      } else if (typeof data === "object") {
        collectHostFeesFromJson(data);
      }
    } catch (_tap) {
      // ignore
    }
  }

  function gmgnSymbolFromPoolDom(el) {
    if (!(el instanceof HTMLElement)) return "";
    const bar = el.closest('[data-sentry-component="BaseInfoBar"]') || el;
    const imgs = bar.querySelectorAll(
      'img[src*="/static/quotes/"], img[src*="/quotes/"]'
    );
    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
      if (
        img.closest?.(
          '.trenches-tax, [data-sentry-component="TaxDividendTokenIcon"], [data-sentry-component="TaxDividendTokenIcons"], [data-sentry-component="ListTaxInfo"]'
        )
      ) {
        continue;
      }
      const src = img.currentSrc || img.getAttribute("src") || "";
      if (/\/static\/lpp\//i.test(src)) continue;
      const m = src.match(/\/quotes\/([^./?#]+)/i);
      if (!m) continue;
      // 文件名没有大小写信息，沿用大写；0.9.19 起不再剥版本号（XAUT0 原样显示）
      const file = String(m[1] || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
      const sym = compactBasketSymbol(file);
      if (sym) return sym;
    }
    return "";
  }

  /** React 把 __reactFiber$ 设成不可枚举，Object.keys 永远拿不到。 */
  function reactFiberOf(el) {
    if (!el) return null;
    try {
      const names = Object.getOwnPropertyNames(el);
      for (let i = 0; i < names.length; i += 1) {
        if (String(names[i]).startsWith("__reactFiber")) return el[names[i]];
      }
    } catch (_rf) {
      // ignore
    }
    return null;
  }

  function scrapeTokenInfoFromEl(el) {
    if (!(el instanceof HTMLElement)) return null;
    let f = reactFiberOf(el);
    for (let i = 0; i < 12 && f; i += 1) {
      const p = f.memoizedProps || f.pendingProps;
      const ti = p && p.tokenInfo;
      if (ti && typeof ti === "object") {
        const address = String(ti.address || ti.token || "")
          .trim()
          .toLowerCase();
        const symbol = String(ti.symbol || ti.name || ti.ticker || "").trim();
        if (symbol || address) return { address, symbol };
      }
      f = f.return;
    }
    return null;
  }

  function gmgnDividendTokenInfosFromDom(el) {
    if (!(el instanceof HTMLElement)) return [];
    const icons = el.querySelectorAll('[data-sentry-component="TaxDividendTokenIcon"]');
    const out = [];
    const seen = new Set();
    for (let i = 0; i < icons.length; i += 1) {
      const ti = scrapeTokenInfoFromEl(icons[i]);
      if (!ti) continue;
      const key = `${ti.address}|${ti.symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ti);
    }
    return out;
  }

  function gmgnSymbolFromTaxDom(el) {
    if (!(el instanceof HTMLElement)) return "";
    if (gmgnTaxInnerStaleAfterReuse(el)) return "";
    const infos = gmgnDividendTokenInfosFromDom(el);
    const tal = scrapeGmgnTaxAllocationFromFiber(el);
    const dts = coerceDividendTokenList(tal && tal.dividend_tokens);
    if (infos.length === 1 && infos[0].symbol) {
      if (dts.length && !gmgnInnerInfosMatchTal(infos, tal)) return "";
      const fromAddr = symbolFromKnownTokenAddress(infos[0].address);
      return compactBasketSymbol(fromAddr || infos[0].symbol);
    }
    if (dts.length > 0) return "";
    const tax = el.querySelector(".trenches-tax");
    if (!tax) return "";
    const img = tax.querySelector('img[src*="/static/quotes/"]');
    if (img) {
      const src = img.currentSrc || img.getAttribute("src") || "";
      const m = src.match(/\/quotes\/([^./?#]+)/i);
      if (m) return compactStemSymbol(m[1]);
    }
    // BNB/WBNB 分红：GMGN 用 external-res 或 BNB 图标，无 /static/quotes/
    const hasReferral = tax.querySelector(
      'svg[data-icon="IconReferral16pxRegular"]'
    );
    if (hasReferral) {
      const tal = scrapeGmgnTaxAllocationFromFiber(el);
      const sym = gmgnDividendSymbolFromTal(tal);
      if (sym) return sym;
      return "";
    }
    return "";
  }

  function debotSymbolFromPoolDom(el) {
    if (!(el instanceof HTMLElement)) return "";
    const pool = el.querySelector(
      '[aria-label$="流动池"], [aria-label*=" 流动池"], [aria-label*="池子"]'
    );
    if (!pool) return "";
    const img = pool.querySelector("img[alt]");
    if (img) {
      const alt = String(img.getAttribute("alt") || "").trim();
      const name = alt.replace(/\s*(流动池|池子)\s*$/u, "").trim();
      if (name && /^[A-Za-z0-9]{1,12}$/.test(name)) return compactBasketSymbol(name);
    }
    const aria = pool.getAttribute("aria-label") || "";
    const part = aria
      .replace(/\s*(流动池|池子)\s*$/u, "")
      .trim();
    if (part && /^[A-Za-z0-9]{1,12}$/.test(part)) return compactBasketSymbol(part);
    return "";
  }

  function applyDomSymbolsToHostFee(entry, scopeEl, source) {
    if (!entry || !(scopeEl instanceof HTMLElement)) return entry;
    if (source === "gmgn") {
      const infos = gmgnDividendTokenInfosFromDom(scopeEl);
      if (infos.length) learnVaultStockSymbols(infos);
      const divSym = gmgnSymbolFromTaxDom(scopeEl);
      const poolSym = compactBasketSymbol(
        entry.quote_symbol || gmgnSymbolFromPoolDom(scopeEl) || ""
      );
      const tal = scrapeGmgnTaxAllocationFromFiber(scopeEl, entry.address);
      const innerMatchesTal = gmgnInnerInfosMatchTal(infos, tal);
      // 虚拟列表复用：Tax 内图可能仍是上一张卡。fiber 对不上或外图已换时不写分红。
      if (!entry.dividend_symbol && entry.dividend_bps > 0 && divSym) {
        const dtsLen = coerceDividendTokenList(tal && tal.dividend_tokens).length;
        const leftoverInner =
          (poolSym && poolSym !== "BNB" && !sameSymbol(divSym, poolSym) && divSym !== "BNB") ||
          (infos.length > 0 && tal && dtsLen > 0 && !innerMatchesTal) ||
          (infos.length > 0 && dtsLen === 0 && infos.some((t) => t && t.address));
        if (!leftoverInner) entry.dividend_symbol = divSym;
      }
      if (!entry.quote_symbol) {
        const fromPool = gmgnSymbolFromPoolDom(scopeEl);
        if (fromPool) entry.quote_symbol = fromPool;
      }
      const staleInner = gmgnTaxInnerStaleAfterReuse(scopeEl);
      const stockInfos = infos.filter((t) => t && (t.symbol || t.address));
      // 币股金库：fiber 空篮子时，仅在内图未残留且是股票芯片时补 1+ 成分（地推币 FXION）
      if (
        entry.is_vault &&
        (entry.is_stocks_vault === true || gmgnDomLooksLikeFlapStocks(scopeEl)) &&
        (!entry.basket_assets || !entry.basket_assets.length) &&
        !staleInner &&
        stockInfos.length >= 1 &&
        coerceDividendTokenList(tal && tal.dividend_tokens).length === 0
      ) {
        entry.basket_assets = stockInfos.map((t) => ({
          address: t.address || "",
          symbol: compactBasketSymbol(t.symbol) || t.symbol,
          name: t.symbol || ""
        }));
        entry.is_stocks_vault = true;
        if ((Number(entry.market_bps) || 0) <= 0 && (Number(entry.dividend_bps) || 0) > 0) {
          entry.market_bps = entry.dividend_bps;
          entry.dividend_bps = 0;
          entry.dividend_symbol = "";
        }
      } else if (
        entry.is_stocks_vault === true &&
        Array.isArray(entry.basket_assets) &&
        entry.basket_assets.length >= 1 &&
        infos.length >= 1 &&
        innerMatchesTal
      ) {
        const haveSym = entry.basket_assets.filter((a) => a && a.symbol).length;
        if (haveSym < entry.basket_assets.length) {
          entry.basket_assets = infos.map((t) => ({
            address: t.address || "",
            symbol: compactBasketSymbol(t.symbol) || t.symbol,
            name: t.symbol || ""
          }));
        }
      }
      if (!entry.top_payout_symbol) {
        entry.top_payout_symbol = hostFeeBurnIsTop(entry)
          ? entry.tax_symbol || ""
          : entry.dividend_symbol || entry.quote_symbol || "";
      }
      return entry;
    }
    const domSym = debotSymbolFromPoolDom(scopeEl);
    if (domSym && !entry.quote_symbol) entry.quote_symbol = domSym;
    if (!entry.top_payout_symbol) {
      entry.top_payout_symbol = hostFeeBurnIsTop(entry)
        ? entry.tax_symbol || ""
        : entry.dividend_symbol || "";
    }
    return entry;
  }

  function pickGmgnTalFromProps(p) {
    if (!p || typeof p !== "object") return null;
    const bags = [p, p.data, p.token, p.item, p.fallbackToken, p.security];
    for (let i = 0; i < bags.length; i += 1) {
      const bag = bags[i];
      if (!bag || typeof bag !== "object") continue;
      const tal = Core.gmgnPickTal(bag);
      if (tal) return tal;
    }
    return null;
  }

  /** 战壕 TokenItem 的 tax_allocation 在祖先 fiber 的 props.data 上，不在子节点。
   *  Robinhood 虚拟列表：父行可能还是上一张卡的 s_tal，必须跟 href CA 对齐。
   *  wantAddr 有值时，缺地址或地址不一致都丢掉（否则会把上一张 Dev 的 marketing 写到新卡上）。 */
  function scrapeGmgnTokenRowFromFiber(root, wantAddr) {
    const want = String(wantAddr || "").toLowerCase();
    let f = reactFiberOf(root);
    for (let i = 0; i < 24 && f; i += 1) {
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        const bags = [p.data, p.token];
        for (let j = 0; j < bags.length; j += 1) {
          const d = bags[j];
          if (!d || typeof d !== "object") continue;
          if (!Core.gmgnHasTal(d)) continue;
          const a = gmgnAddr(d);
          if (want && a !== want) continue;
          return d;
        }
      }
      f = f.return;
    }
    return null;
  }

  function scrapeGmgnLaunchpadFromFiber(root, wantAddr) {
    const row = scrapeGmgnTokenRowFromFiber(root, wantAddr);
    const fromRow = String(
      (row &&
        (row.launchpad_platform ||
          row.lpp ||
          row.launchpad_platform_name ||
          row.launchpad)) ||
        ""
    ).trim();
    if (fromRow) return fromRow;
    let f = reactFiberOf(root);
    for (let i = 0; i < 18 && f; i += 1) {
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        const s = String(
          p.launchpad_platform ||
            p.lpp ||
            p.launchpad_platform_name ||
            p.launchpad ||
            p.token?.launchpad_platform ||
            p.token?.lpp ||
            p.data?.launchpad_platform ||
            p.data?.lpp ||
            p.data?.launchpad_platform_name ||
            p.data?.launchpad ||
            ""
        ).trim();
        if (s) return s;
      }
      f = f.return;
    }
    return "";
  }

  function scrapeGmgnQuoteFromFiber(root) {
    const row = scrapeGmgnTokenRowFromFiber(root);
    if (row && typeof row === "object") {
      const q = gmgnItemQuoteFields(row);
      if (/^0x[a-f0-9]{40}$/.test(q.address) || q.symbol) {
        return { address: q.address, symbol: q.symbol };
      }
    }
    return { address: "", symbol: "" };
  }

  function scrapeGmgnTokenDataLoose(root) {
    let f = reactFiberOf(root);
    for (let i = 0; i < 24 && f; i += 1) {
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        const bags = [p.data, p.token, p.item];
        for (let j = 0; j < bags.length; j += 1) {
          const d = bags[j];
          if (!d || typeof d !== "object") continue;
          if (
            d.address ||
            d.a ||
            d.creator_created_count != null ||
            d.d_ccc != null ||
            d.twitter_username ||
            d.twitter ||
            d.m_x
          ) {
            return d;
          }
        }
      }
      f = f.return;
    }
    return null;
  }

  function scrapeGmgnTaxAllocationFromFiber(root, wantAddr) {
    const row = scrapeGmgnTokenRowFromFiber(root, wantAddr);
    if (row) {
      const tal = Core.gmgnPickTal(row);
      if (tal) return tal;
    }
    if (wantAddr) return null;
    let f = reactFiberOf(root);
    for (let i = 0; i < 24 && f; i += 1) {
      const tal = pickGmgnTalFromProps(f.memoizedProps);
      if (tal) return tal;
      f = f.return;
    }
    return null;
  }

  function debotRowFromLaunchpadProps(p) {
    if (!p || typeof p !== "object") return null;
    const bags = [p, p.data, p.token, p.row, p.item];
    for (let i = 0; i < bags.length; i += 1) {
      const bag = bags[i];
      if (!bag || typeof bag !== "object") continue;
      const extra = bag.launchpad_extra || (bag.meta && bag.meta.launchpad_extra);
      if (!extra || typeof extra !== "object") continue;
      const meta =
        bag.meta && typeof bag.meta === "object" && bag.meta.launchpad_extra
          ? bag.meta
          : { launchpad_extra: extra };
      return {
        contract: String(
          bag.contract || bag.address || bag.token_address || p.contract || p.address || ""
        ).toLowerCase(),
        symbol: String(bag.symbol || bag.token_symbol || meta.symbol || "").trim(),
        name: String(bag.name || meta.name || "").trim(),
        quote_symbol: String(bag.quote_symbol || extra.quote_symbol || "").trim(),
        quote_token: String(
          bag.quote_token || bag.quote_address || extra.quote_token || extra.base_token || ""
        ).toLowerCase(),
        chain: String(bag.chain || meta.chain || "").toLowerCase(),
        launchpad: String(bag.launchpad || meta.launchpad || "").toLowerCase(),
        meta
      };
    }
    return null;
  }

  function scrapeDebotLaunchpadFromFiber(root) {
    let f = reactFiberOf(root);
    for (let i = 0; i < 22 && f; i += 1) {
      const row = debotRowFromLaunchpadProps(f.memoizedProps);
      if (row) return row;
      f = f.return;
    }
    return null;
  }

  function resolveGmgnCardElement(node) {
    if (!(node instanceof HTMLElement)) return null;
    if (node.matches?.(GMGN_TOKEN_ITEM_SEL)) return node;
    return (
      node.closest?.(GMGN_TOKEN_ITEM_SEL) ||
      node.closest?.('[href*="/bsc/token/0x"]') ||
      node.closest?.('[href*="/robinhood/token/0x"]') ||
      null
    );
  }

  function gmgnAddrFromCard(card) {
    if (!(card instanceof HTMLElement)) return "";
    const dataLeaf =
      card.querySelector?.("#token-base-address, [data-addr]") ||
      (card.matches?.("#token-base-address, [data-addr]") ? card : null);
    if (dataLeaf instanceof HTMLElement) {
      const raw =
        dataLeaf.getAttribute?.("data-addr") ||
        dataLeaf.getAttribute?.("title") ||
        dataLeaf.textContent ||
        "";
      const dm = String(raw).match(/0x[a-fA-F0-9]{40}/i);
      if (dm) return dm[0].toLowerCase();
    }
    const href =
      card.getAttribute("href") ||
      card.querySelector?.("[href*='/bsc/token/0x'], [href*='/robinhood/token/0x']")?.getAttribute("href") ||
      "";
    const m = href.match(/0x[a-fA-F0-9]{40}/i);
    return m ? m[0].toLowerCase() : "";
  }

  function resolveDebotCardElement(node) {
    if (!(node instanceof HTMLElement)) return null;
    const hrefRow = node.closest?.('a[href*="/token/"]');
    if (hrefRow instanceof HTMLElement) {
      try {
        const r = hrefRow.getBoundingClientRect();
        if (r.width >= 280 && r.height >= 70 && r.height <= 200) return hrefRow;
      } catch (_el) {
        // ignore
      }
    }
    let cur = node;
    for (let depth = 0; cur && depth < 14; depth += 1) {
      if (
        cur.querySelector?.('[aria-label*="流动池"]') &&
        /0x[a-fA-F0-9]{4,}/.test(cur.textContent || "")
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return node.closest?.("div") || node;
  }

  function debotAddrFromCard(card) {
    if (!(card instanceof HTMLElement)) return "";
    const fromAttr =
      card.getAttribute("data-contract") ||
      card.getAttribute("data-address") ||
      card.dataset?.contract ||
      card.dataset?.address ||
      "";
    if (/^0x[a-fA-F0-9]{40}$/i.test(fromAttr)) return String(fromAttr).toLowerCase();
    const href =
      card.querySelector?.("a[href*='0x']")?.getAttribute("href") ||
      card.getAttribute("href") ||
      "";
    const m = href.match(/0x[a-fA-F0-9]{40}/i);
    if (m) return m[0].toLowerCase();
    const clip = card.querySelector?.("[data-clipboard-text], [data-address]");
    const clipVal =
      clip?.getAttribute?.("data-clipboard-text") ||
      clip?.getAttribute?.("data-address") ||
      "";
    const cm = String(clipVal).match(/0x[a-fA-F0-9]{40}/i);
    if (cm) return cm[0].toLowerCase();
    return "";
  }

  function processGmgnReactTaxCard(card) {
    if (!(card instanceof HTMLElement)) return;
    const href = String(card.getAttribute?.("href") || "");
    const addr = gmgnAddrFromCard(card);
    if (!isDomFeeTargetAddr(addr, href) && !/\/robinhood\/token\//i.test(href)) {
      return;
    }
    noteGmgnTransport("fiber");
    const row = scrapeGmgnTokenRowFromFiber(card, addr);
    const loose = scrapeGmgnTokenDataLoose(card);
    if (addr) {
      let markSrc = row || loose;
      const srcCreated = markSrc ? createdAtFromHostRow(markSrc, markSrc.meta) : 0;
      if (!markSrc || !markSrc.symbol || !(srcCreated > 0)) {
        const sc = scrapeGmgnCardSymbolCreated(card, addr);
        if (sc) {
          markSrc = {
            ...(markSrc || {}),
            symbol: (markSrc && markSrc.symbol) || sc.symbol,
            created_timestamp: srcCreated > 0 ? srcCreated : sc.created_timestamp
          };
        }
      }
      queueCardMarkFromItem(markSrc, addr);
    }
    const rhHref = /\/robinhood\/token\//i.test(href);
    let rowPlat = gmgnNormalizePlatform(row || {});
    if (!rowPlat && !rhHref) {
      const path = String(location.pathname || "");
      const um = path.match(/0x[a-fA-F0-9]{40}/i);
      if (um && um[0].toLowerCase() === String(addr || "").toLowerCase()) {
        const lp = scrapeGmgnLaunchpadFromFiber(card, addr);
        if (lp) {
          rowPlat = gmgnNormalizePlatform({ launchpad: lp, launchpad_platform: lp });
        }
      }
    }
    const geniusCard =
      rowPlat === "geniusfun" || isGeniusFunAddr(addr);
    if (geniusCard && !rhHref && gmgnItemIsBsc(row || { a: addr, href, launchpad: rowPlat })) {
      rememberGeniusFunAddr(addr);
    }
    if (
      !TARGET_TOKEN_RE.test(addr) &&
      !(rhHref && gmgnIsPonsV2(row || {})) &&
      !geniusCard
    ) {
      if (!rhHref) return;
      const lp = scrapeGmgnLaunchpadFromFiber(card, addr);
      if (
        addr &&
        gmgnAddr(row) === addr &&
        lp &&
        String(lp).toLowerCase().indexOf("pons_v2") === -1
      ) {
        queuePonsSkipAddr(addr);
      }
      if (String(lp || "").toLowerCase().indexOf("pons_v2") === -1) {
        return;
      }
    }
    const rowAddr = gmgnAddr(row);
    if (rhHref && (!addr || !rowAddr || rowAddr !== addr)) return;
    const tal =
      (row && Core.gmgnPickTal(row)) || scrapeGmgnTaxAllocationFromFiber(card, addr);
    if (!tal) return;
    const pool = row && row.pool && typeof row.pool === "object" ? row.pool : null;
    let launchpad_platform = String(
      (row &&
        (row.launchpad_platform ||
          row.lpp ||
          row.launchpad_platform_name ||
          row.launchpad)) ||
        scrapeGmgnLaunchpadFromFiber(card, addr) ||
        ""
    ).trim();
    if (
      !/flap_stock/i.test(launchpad_platform) &&
      gmgnDomLooksLikeFlapStocks(card)
    ) {
      launchpad_platform = "flap_stocks";
    }
    const quote = scrapeGmgnQuoteFromFiber(card);
    const rowQuote = row ? gmgnItemQuoteFields(row) : { symbol: "", address: "" };
    let quote_symbol = String(
      quote.symbol || rowQuote.symbol || (pool && pool.quote_symbol) || ""
    ).trim();
    const quote_address = String(
      quote.address ||
        rowQuote.address ||
        (row && (row.qa || row.quote_address)) ||
        (pool && pool.quote_address) ||
        ""
    )
      .trim()
      .toLowerCase();
    if (!quote_symbol || /^(BNB|WBNB)$/i.test(quote_symbol)) {
      const fromOuter = gmgnSymbolFromPoolDom(card);
      if (fromOuter) quote_symbol = fromOuter;
    }
    const selfName = String((row && (row.symbol || row.name)) || "").trim();
    let entry = gmgnHostFeeFromItem({
      a: addr,
      symbol: selfName,
      name: selfName,
      tax_allocation: tal,
      s_tal: tal,
      launchpad: launchpad_platform,
      launchpad_platform,
      quote_symbol,
      quote_address,
      buy_tax: row?.buy_tax ?? row?.buy_tax_rate,
      sell_tax: row?.sell_tax ?? row?.sell_tax_rate,
      total_buy_tax: row?.total_buy_tax,
      total_sell_tax: row?.total_sell_tax,
      security: {
        buy_tax: row?.buy_tax ?? row?.buy_tax_rate,
        sell_tax: row?.sell_tax ?? row?.sell_tax_rate,
        total_buy_tax: row?.total_buy_tax,
        total_sell_tax: row?.total_sell_tax
      },
      f: {
        launchpad_platform,
        launchpad: launchpad_platform,
        symbol: selfName,
        name: selfName
      }
    });
    if (!entry) return;
    entry = applyDomSymbolsToHostFee(entry, card, "gmgn");
    entry = hydrateHostFeeBasket(entry, card, "gmgn");
    entry.__fromFiber = true;
    queueHostFeeEntry(finalizeHostFeeEntry(entry));
  }

  function processDebotReactTaxCard(card) {
    if (!(card instanceof HTMLElement)) return;
    const href = String(card.getAttribute?.("href") || "");
    const hrefAddr = (href.match(/0x[a-fA-F0-9]{40}/i) || [])[0];
    if (/\/token\/robinhood\//i.test(href) && debotRhSkipFresh(hrefAddr)) return;
    // 顶栏滚动条的 launchpad 挂在小 <a> 自己的 fiber 上。先 resolve 会离开这个节点。
    let scraped = scrapeDebotLaunchpadFromFiber(card);
    const scope = resolveDebotCardElement(card);
    if (!scraped && scope && scope !== card) {
      scraped = scrapeDebotLaunchpadFromFiber(scope);
    }
    const addr =
      String(hrefAddr || "").toLowerCase() ||
      debotAddrFromCard(card) ||
      debotAddrFromCard(scope) ||
      String(scraped?.contract || "").toLowerCase();
    if (!scraped) return;
    const scrapedAddr = String(scraped.contract || "").toLowerCase();
    if (/\/token\/robinhood\//i.test(href) && (!scrapedAddr || scrapedAddr !== addr)) return;
    if (scrapedAddr && addr && scrapedAddr !== addr) return;
    const row = { ...scraped, contract: addr };
    const pons = debotRowIsPonsV2(row);
    const genius = debotRowIsGeniusFun(row) && debotRowIsBsc(row);
    const lpId = Core.platformFromLaunchpad(debotRowLaunchpad(row));
    const brewCard = lpId === "brew";
    const fourPoolCard =
      isFourPoolSuffix(addr) && (!lpId || lpId === "four" || lpId === "four_pool");
    if (!TARGET_TOKEN_RE.test(addr) && !pons && !genius && !brewCard && !fourPoolCard) {
      const lp = debotRowLaunchpad(row);
      if (/\/token\/robinhood\//i.test(href) && addr && lp && !pons) {
        queuePonsSkipAddr(addr);
      }
      return;
    }
    if (genius && addr) rememberGeniusFunAddr(addr);
    if (pons && addr) debotClearRhSkip(addr);
    let entry = debotHostFeeFromRow(row);
    if (!entry) return;
    const paintOn = card;
    entry = applyDomSymbolsToHostFee(entry, paintOn, "debot");
    entry = hydrateHostFeeBasket(entry, paintOn, "debot");
    queueHostFeeEntry(finalizeHostFeeEntry(entry));
  }

  const GMGN_HOST_FEE_ROOT_SEL =
    '[data-sentry-source-file="PumpSubX.tsx"], [data-sentry-source-file="PumpSubAX.tsx"], ' +
    '[data-testid="trenchesNewCreations"], [data-testid="trenchesCompleting"], [data-testid="trenchesCompleted"], ' +
    'div.flex.flex-col.flex-1.overflow-hidden';
  const DEBOT_HOST_FEE_ROOT_SEL =
    '.MuiStack-root, [class*="MuiGrid"], div[class*="overflow-y"], div[class*="overflow-auto"]';
  const HOST_FEE_OBSERVE_MAX_ROOTS = 8;
  const HOST_FEE_SCAN_MAX_NODES = 40;

  function collectHostFeeObserveRoots() {
    const host = location.hostname || "";
    const path = location.pathname || "";
    const roots = [];
    const seen = new Set();
    const push = (el) => {
      if (!(el instanceof HTMLElement) || !el.isConnected || seen.has(el)) return;
      seen.add(el);
      roots.push(el);
    };
    if (/debot\.ai|gungnir\.bot/i.test(host)) {
      if (/\/token\//i.test(path)) {
        const pathCa = (String(path).match(/0x[a-fA-F0-9]{40}/i) || [])[0];
        if (pathCa) {
          const link = document.querySelector(`a[href*="${pathCa}"]`);
          if (link instanceof HTMLElement) push(link);
        }
        const header = document.querySelector(
          "[title^='0x'], [data-clipboard-text^='0x'], .ca-text"
        );
        if (header instanceof HTMLElement) {
          const box =
            header.closest?.(".MuiBox-root, .MuiCard-root, .MuiStack-root") ||
            header.parentElement;
          if (box instanceof HTMLElement) push(box);
        }
      } else if (/\/meme/i.test(path) || path === "/" || path === "") {
        document.querySelectorAll(DEBOT_HOST_FEE_ROOT_SEL).forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          const r = el.getBoundingClientRect();
          if (r.width >= 200 && r.height >= 280 && r.top < window.innerHeight + 200) {
            push(el);
          }
        });
        const sample = document.querySelector("[data-contract]");
        const col = sample?.closest?.(".MuiStack-root, [class*='overflow']");
        if (col instanceof HTMLElement) push(col);
      }
    } else if (/gmgn\.ai/i.test(host)) {
      if (/\/token\//i.test(path)) {
        const header = document.querySelector(
          '#token-base-address, [data-addr], [title^="0x"], [data-clipboard-text^="0x"]'
        );
        if (header instanceof HTMLElement) {
          const box =
            header.closest?.("div.flex, header, main, [class*='token']") ||
            header.parentElement;
          if (box instanceof HTMLElement) push(box);
        }
      } else {
        document.querySelectorAll(GMGN_HOST_FEE_ROOT_SEL).forEach((el) => push(el));
        if (!roots.length) {
          const sample = document.querySelector(
            '[href*="/bsc/token/0x"], [href*="/robinhood/token/0x"], [href*="/token/bsc/0x"], [href*="/token/robinhood/0x"]'
          );
          const col = sample?.closest?.("div.flex.flex-col");
          if (col instanceof HTMLElement) push(col);
        }
      }
    }
    return roots.slice(0, HOST_FEE_OBSERVE_MAX_ROOTS);
  }

  function installDomHostFeeReactTap() {
    if (window.__flapFeeDomReactTap === HOOK_VER) return;
    if (!isFeePageContext()) return;
    window.__flapFeeDomReactTap = HOOK_VER;
    const pendingGmgn = new Set();
    const pendingDebot = new Set();
    let pendingFlushTimer = 0;
    const PENDING_FLUSH_MS = 80;
    const PENDING_PER_FLUSH = 6;
    const DOM_BOOT_QUIET_MS = 1600;
    const domTapBootAt = Date.now();
    const flushPendingCards = () => {
      pendingFlushTimer = 0;
      let n = 0;
      const take = (set, kind) => {
        for (const card of set) {
          if (n >= PENDING_PER_FLUSH) break;
          set.delete(card);
          if (!(card instanceof HTMLElement) || !card.isConnected) continue;
          n += 1;
          try {
            if (kind === "debot") processDebotReactTaxCard(card);
            else processGmgnReactTaxCard(card);
          } catch (_pr) {
            // ignore
          }
        }
      };
      take(pendingGmgn, "gmgn");
      take(pendingDebot, "debot");
      if (pendingGmgn.size || pendingDebot.size) {
        pendingFlushTimer = window.setTimeout(flushPendingCards, 32);
      }
    };
    const schedule = (card, kind) => {
      if (!(card instanceof HTMLElement)) return;
      if (kind === "gmgn") {
        const href = String(card.getAttribute?.("href") || "");
        const hrefAddr = (href.match(/0x[a-fA-F0-9]{40}/i) || [])[0];
        if (rhFeeScanSkip(hrefAddr)) return;
      }
      if (kind === "debot") pendingDebot.add(card);
      else pendingGmgn.add(card);
      if (!pendingFlushTimer) {
        pendingFlushTimer = window.setTimeout(flushPendingCards, PENDING_FLUSH_MS);
      }
    };
    const hostIsDebot = () => /debot\.ai|gungnir\.bot/i.test(location.hostname || "");
    const scanRoot = (root) => {
      if (!(root instanceof HTMLElement)) return;
      if (!isFeePageContext()) return;
      const debot = hostIsDebot();
      let budget = HOST_FEE_SCAN_MAX_NODES;
      if (debot) {
        const cards = root.matches?.(
          "a[href*='/token/bsc/'], a[href*='/token/robinhood/']"
        )
          ? [root]
          : root.querySelectorAll?.(
              "a[href*='/token/bsc/'], a[href*='/token/robinhood/']"
            );
        cards?.forEach?.((el) => {
          if (budget <= 0) return;
          const href = String(el.getAttribute?.("href") || "");
          const hrefAddr = (href.match(/0x[a-fA-F0-9]{40}/i) || [])[0];
          if (!isDomFeeTargetAddr(hrefAddr, href) && !/\/token\/robinhood\//i.test(href)) {
            return;
          }
          if (/\/token\/robinhood\//i.test(href)) {
            if (debotRhSkipFresh(hrefAddr)) return;
          }
          budget -= 1;
          schedule(el, "debot");
        });
        return;
      }
      const card = resolveGmgnCardElement(root);
      if (card) {
        const rootHref = String(card.getAttribute?.("href") || "");
        const rootAddr = gmgnAddrFromCard(card);
        if (isDomFeeTargetAddr(rootAddr, rootHref) || /\/robinhood\/token\//i.test(rootHref)) {
          schedule(card, "gmgn");
        }
      }
      root
        .querySelectorAll?.(
          '[href*="/bsc/token/0x"], [href*="/robinhood/token/0x"]'
        )
        .forEach((el) => {
          if (budget <= 0) return;
          const href = String(el.getAttribute?.("href") || "");
          const hrefAddr = (href.match(/0x[a-fA-F0-9]{40}/i) || [])[0];
          if (rhFeeScanSkip(hrefAddr)) return;
          if (/\/robinhood\/token\//i.test(href) && debotRhSkipFresh(hrefAddr)) return;
          if (
            href &&
            /\/token\//i.test(href) &&
            !/\/bsc\/token\//i.test(href) &&
            !/\/robinhood\/token\//i.test(href)
          ) {
            return;
          }
          if (!isDomFeeTargetAddr(hrefAddr, href) && !/\/robinhood\/token\//i.test(href)) {
            return;
          }
          budget -= 1;
          const c = resolveGmgnCardElement(el);
          if (c) schedule(c, "gmgn");
        });
    };
    const onScanToken = (ev) => {
      try {
        const token = String(ev?.detail?.token || "")
          .trim()
          .toLowerCase();
        if (!/^0x[a-f0-9]{40}$/.test(token)) return;
        if (ev?.detail?.force === true) {
          rhFeeDone.delete(token);
        }
        if (
          !TARGET_TOKEN_RE.test(token) &&
          !isGeniusFunAddr(token) &&
          !isRobinhoodPageContext()
        ) {
          // Debot 混合战壕：pons CA 尾号随机，不能用页级 chain 挡掉
          if (!/debot\.ai|gungnir\.bot/i.test(location.hostname || "")) return;
        }
        const short = token.slice(-8);
        const roots = collectHostFeeObserveRoots();
        const scope = roots.length ? roots : [document.documentElement];
        let hits = 0;
        try {
          const path = String(location.pathname || "").toLowerCase();
          if (hostIsDebot() && path.indexOf(token) !== -1) {
            const link = document.querySelector(`a[href*="${token}"]`);
            if (link instanceof HTMLElement) {
              schedule(link, "debot");
              hits += 1;
            }
          } else if (!hostIsDebot() && path.indexOf(token) !== -1) {
            const leaf = document.querySelector("#token-base-address");
            if (leaf instanceof HTMLElement) {
              schedule(leaf, "gmgn");
              hits += 1;
            }
          }
        } catch (_hdr) {
          // ignore
        }
        for (let ri = 0; ri < scope.length && hits < 6; ri += 1) {
          const root = scope[ri];
          if (!root?.querySelectorAll) continue;
          root
            .querySelectorAll(`[href*="${short}"], [data-contract="${token}"]`)
            .forEach((el) => {
              if (hits >= 6) return;
              if (!(el instanceof HTMLElement)) return;
              hits += 1;
              if (hostIsDebot()) {
                schedule(el, "debot");
              } else {
                const c = resolveGmgnCardElement(el);
                if (c) schedule(c, "gmgn");
              }
            });
        }
      } catch (_st) {
        // ignore
      }
    };
    try {
      window.addEventListener("flap-fee-scan-card", onScanToken);
    } catch (_ev) {
      // ignore
    }
    const observedRoots = new WeakSet();
    let rootMo = null;
    const attachObservers = () => {
      const roots = collectHostFeeObserveRoots();
      if (!roots.length || !rootMo) return false;
      for (let i = 0; i < roots.length; i += 1) {
        const root = roots[i];
        if (observedRoots.has(root)) continue;
        observedRoots.add(root);
        try {
          rootMo.observe(root, { childList: true, subtree: true });
        } catch (_ob) {
          // ignore
        }
        scanRoot(root);
      }
      return roots.length > 0;
    };
    try {
      const dirtyAdded = new Set();
      let mutFlushTimer = 0;
      const flushDirtyAdded = () => {
        mutFlushTimer = 0;
        if (!isFeePageContext() || gmgnLiveTransport === "shared-worker") {
          dirtyAdded.clear();
          return;
        }
        const burst = dirtyAdded.size;
        const nodes = [];
        dirtyAdded.forEach((n) => nodes.push(n));
        dirtyAdded.clear();
        const quiet = Date.now() - domTapBootAt < DOM_BOOT_QUIET_MS;
        if (quiet) {
          const cap = Math.min(nodes.length, 8);
          for (let i = 0; i < cap; i += 1) {
            const n = nodes[i];
            if (
              n instanceof HTMLElement &&
              n.matches?.(
                '[data-sentry-source-file="TokenItem.tsx"], [data-testid="trench-token-card"], [href*="/bsc/token/0x"], [href*="/token/bsc/"], [href*="/token/robinhood/"], [data-contract]'
              )
            ) {
              scanRoot(n);
            }
          }
          return;
        }
        if (burst >= 24) {
          if (gmgnLiveTransport === "shared-worker") return;
          const roots = collectHostFeeObserveRoots();
          for (let i = 0; i < roots.length; i += 1) scanRoot(roots[i]);
          return;
        }
        const cap = Math.min(nodes.length, 16);
        for (let i = 0; i < cap; i += 1) scanRoot(nodes[i]);
      };
      rootMo = new MutationObserver((records) => {
        if (!isFeePageContext()) return;
        let taxDirty = null;
        for (let i = 0; i < records.length; i += 1) {
          const rec = records[i];
          rec.addedNodes.forEach((n) => {
            if (!(n instanceof HTMLElement)) return;
            const href = String(n.getAttribute?.("href") || "");
            if (
              href &&
              /\/token\//i.test(href) &&
              !/\/bsc\/token\//i.test(href) &&
              !/\/robinhood\/token\//i.test(href) &&
              !/\/token\/bsc\//i.test(href) &&
              !/\/token\/robinhood\//i.test(href)
            ) {
              return;
            }
            dirtyAdded.add(n);
          });
          if (
            rec.target instanceof HTMLElement &&
            (rec.target.closest?.(".trenches-tax") ||
              rec.target.matches?.('[aria-label*="流动池"]'))
          ) {
            taxDirty = rec.target;
          }
        }
        if (taxDirty) {
          if (hostIsDebot()) {
            schedule(resolveDebotCardElement(taxDirty) || taxDirty, "debot");
          } else {
            const c = resolveGmgnCardElement(taxDirty);
            if (c) schedule(c, "gmgn");
          }
        }
        if (dirtyAdded.size && !mutFlushTimer) {
          mutFlushTimer = window.setTimeout(flushDirtyAdded, 80);
        }
      });
      if (gmgnLiveTransport !== "shared-worker" && !attachObservers()) {
        window.setTimeout(() => attachObservers(), 400);
      }
      if (gmgnLiveTransport !== "shared-worker") {
        window.setTimeout(() => attachObservers(), 1200);
      }
    } catch (_mo) {
      // ignore
    }
  }

  function installHostFeePortTap() {
    if (window.__flapFeeHostFeePortTap === HOOK_VER) return;
    window.__flapFeeHostFeePortTap = HOOK_VER;
    // 只钩 GMGN/Debot 列表 SharedWorker 的 port。不要改 MessagePort 原型：
    // 全站 Port/start 会把行情、分析、其它 worker 的每条消息都 ingest 一遍。
    const HostFeeBaseSharedWorker = getBaseSharedWorker();
    if (typeof HostFeeBaseSharedWorker === "function" && !window.SharedWorker.__flapFeeHostFeeSw) {
      function FlapHostFeeSharedWorker(scriptURL, options) {
        const sw =
          options !== undefined
            ? new HostFeeBaseSharedWorker(scriptURL, options)
            : new HostFeeBaseSharedWorker(scriptURL);
        const useful = sharedWorkerUrlLooksUseful(scriptURL);
        if (!useful) return sw;
        try {
          const u = String(scriptURL || "");
          const list = (window.__flapFeeWorkersCreated =
            window.__flapFeeWorkersCreated || []);
          list.push({ u: u.slice(0, 160), kind: "shared", ver: HOOK_VER });
          if (list.length > 20) list.shift();
          if (/gmgn/i.test(u)) noteGmgnTransport("shared-worker");
          if (/sharedSocketWorker|portal-ws/i.test(u)) {
            noteDebotTransport("shared-worker");
          }
        } catch (_e) {
          // ignore
        }
        try {
          if (sw.port) {
            sw.port.__flapFeeGmgnPort = HOOK_VER;
            try {
              NativeMessagePortAdd.call(sw.port, "message", (ev) => {
                if (prefsOn()) return;
                if (!ev || ev.data == null || !payloadMightBeHostFee(ev.data)) return;
                scheduleHostFeeIngest(() => tapHostFeePortData(ev.data));
              });
            } catch (_add) {
              // ignore
            }
            try {
              const send = sw.port.postMessage.bind(sw.port);
              sw.port.postMessage = function flapFeeSwPortSend(msg) {
                try {
                  if (msg && typeof msg === "object") {
                    const act = String(msg.action || msg.type || "");
                    if (
                      act === "update_plugins_params" &&
                      msg.payload &&
                      /pumpRank/i.test(String(msg.payload.pluginName || ""))
                    ) {
                      window.__flapFeePumpRankParams = msg.payload.params || null;
                    }
                  }
                } catch (_rm) {
                  // ignore
                }
                return send.apply(this, arguments);
              };
            } catch (_wrapSend) {
              // ignore
            }
            try {
              sw.port.start();
            } catch (_ps) {
              // ignore
            }
          }
        } catch (_p) {
          // ignore
        }
        return sw;
      }
      try {
        FlapHostFeeSharedWorker.prototype = HostFeeBaseSharedWorker.prototype;
        Object.setPrototypeOf(FlapHostFeeSharedWorker, HostFeeBaseSharedWorker);
      } catch (_p) {
        // ignore
      }
      FlapHostFeeSharedWorker.__flapFeeHostFeeSw = HOOK_VER;
      try {
        if (!window.SharedWorker.__flapFeeTaxRecv) {
          window.SharedWorker = FlapHostFeeSharedWorker;
        }
      } catch (_e) {
        // ignore
      }
    }
    try {
      uninstallMainThreadProtoTap();
      noteMainThreadTransportHints();
    } catch (_mt) {
      // ignore
    }
  }

  function installHostFeeWebSocketTap() {
    if (window.__flapFeeHostFeeWsTap === HOOK_VER) return;
    window.__flapFeeHostFeeWsTap = HOOK_VER;
    const OrigWebSocket = window.WebSocket;
    if (typeof OrigWebSocket === "function" && !OrigWebSocket.__flapFeeHostFeeWsCtor) {
      function FlapHostFeeWebSocket(url, protocols) {
        const ws =
          protocols !== undefined
            ? new OrigWebSocket(url, protocols)
            : new OrigWebSocket(url);
        try {
          if (isGmgnTrenchPageWsUrl(url)) noteGmgnTransport("main-thread-ws");
        } catch (_mtw) {
          // ignore
        }
        try {
          if (shouldHookWsUrl(url)) {
            ws.__flapFeeHostFeeWs = HOOK_VER;
            if (/gmgn\.ai|wenmoon\.cc/i.test(String(url || ""))) {
              noteGmgnTransport("page-ws");
            }
            NativeWebSocketAdd.call(ws, "message", (ev) => {
              if (!ev || ev.data == null || !payloadMightBeHostFee(ev.data)) return;
              scheduleHostFeeIngest(() => tapHostFeePortData(ev.data));
            });
          }
        } catch (_e) {
          // ignore
        }
        return ws;
      }
      try {
        FlapHostFeeWebSocket.prototype = OrigWebSocket.prototype;
        Object.setPrototypeOf(FlapHostFeeWebSocket, OrigWebSocket);
        FlapHostFeeWebSocket.CONNECTING = OrigWebSocket.CONNECTING;
        FlapHostFeeWebSocket.OPEN = OrigWebSocket.OPEN;
        FlapHostFeeWebSocket.CLOSING = OrigWebSocket.CLOSING;
        FlapHostFeeWebSocket.CLOSED = OrigWebSocket.CLOSED;
      } catch (_p) {
        // ignore
      }
      FlapHostFeeWebSocket.__flapFeeHostFeeWsCtor = HOOK_VER;
      try {
        if (!window.WebSocket.__flapFeeTaxRecv) {
          window.WebSocket = FlapHostFeeWebSocket;
        }
      } catch (_e) {
        // ignore
      }
    }
  }

  function installHostFeeXhrTap() {
    if (window.__flapFeeHostFeeXhrTap === HOOK_VER) return;
    const XO = XMLHttpRequest.prototype.open;
    const XS = XMLHttpRequest.prototype.send;
    if (!XO || !XS || XS.__flapFeeHostFeeXhr === HOOK_VER) return;
    window.__flapFeeHostFeeXhrTap = HOOK_VER;

    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        this.__flapFeeHostFeeUrl = url != null ? String(url) : "";
      } catch (_e) {
        this.__flapFeeHostFeeUrl = "";
      }
      return XO.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function (body) {
      const xhr = this;
      const url = xhr.__flapFeeHostFeeUrl || xhr.__flapFeeUrl || "";
      const wantHost = hostFeeUrlLooksUseful(url);
      const wantSearch = searchOverlayUrlLooksUseful(url);
      if (wantHost || wantSearch) {
        xhr.addEventListener(
          "loadend",
          function flapFeeHostFeeXhrDone() {
            try {
              if (xhr.readyState < 4 || xhr.status < 200 || xhr.status >= 300) return;
              let text = "";
              try {
                const rt = xhr.responseType || "";
                if (!rt || rt === "text" || rt === "") {
                  text = typeof xhr.responseText === "string" ? xhr.responseText : "";
                } else if (rt === "json" && xhr.response && typeof xhr.response === "object") {
                  if (
                    wantHost &&
                    (String(url).includes("token_full_info") ||
                      String(url).includes("/api/dashboard/token/detail"))
                  ) {
                    const full = xhr.response;
                    const debotDetail = String(url).includes("/api/dashboard/token/detail");
                    scheduleHostFeeIngest(() => {
                      if (!full.data || typeof full.data !== "object") return;
                      if (debotDetail) collectHostOnlyFromDebotDetail(full.data);
                      else collectHostOnlyFromGmgnFullInfo(full.data);
                    });
                  } else if (wantHost) {
                    scheduleHostFeeIngest(() => collectHostFeesFromJson(xhr.response));
                  }
                  if (wantSearch) {
                    const tokens = collectBscTaxSearchTokens(xhr.response);
                    flushHostFeePendingNow();
                    if (tokens.length) {
                      window.postMessage(
                        { source: "flap-fee-info", type: "search-overlay-tokens", tokens },
                        "*"
                      );
                    }
                  }
                  return;
                }
              } catch (_rt) {
                // ignore
              }
              if (text && text.length >= 40) {
                if (wantHost) {
                  scheduleHostFeeIngest(() => collectHostFeesFromHttp(url, text));
                }
                if (wantSearch) collectSearchOverlayTokensFromHttp(url, text);
              }
            } catch (_e) {
              // ignore
            }
          },
          { once: true }
        );
      }
      if (wantSearch) {
        const patched = gmgnSearchBodyWithCas20(url, body);
        if (patched !== body) {
          overrideGmgnSearchXhrResponse(this);
          return XS.call(this, patched);
        }
      }
      return XS.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send.__flapFeeHostFeeXhr = HOOK_VER;
  }

  /**
   * GMGN s_tal → 资金接收方（非 vault 的 marketing/创作者）占比 %。
   *
   * 规则：
   * 1) vault / 币股金库 → null（永不按 marketing 屏蔽）
   * 2) 仅认明确 marketing 且 >0（0/"0"/缺省 = 无 👨‍🍳 信号）
   * 3) hybrid（如 💎50%👨‍🍳50%）也返回 marketing%，由阈值决定是否屏蔽
   *    （旧逻辑「div≥mkt 且 div≥50 → 不屏蔽」会把 50/50 整段放行，已废止）
   * 4) 不做 market_address-only→100%（半包误杀纯 💎）
   */
  function gmgnCreatorRecvPct(tal, item) {
    if (!tal || typeof tal !== "object") return null;
    if (isGmgnVaultTal(tal)) return null;
    // 收款地址是 giggle fund / Binance Charity 时，份额属于慈善，不按厨师屏蔽。
    if (
      typeof Core.namedTaxFundKind === "function" &&
      Core.namedTaxFundKind(tal.market_address || tal.vault_address)
    ) {
      return null;
    }
    // Four ffff：marketing/founder 是创建税（链上 rateFounder），不是金库；按资金接收屏蔽。
    // 例 0x9dc02fbe…ffff → 👨‍🍳→BNB，不能再因 gmgnIsFourTaxWallet 整段豁免。
    const mkt = mktToPct(
      tal.marketing != null && tal.marketing !== ""
        ? tal.marketing
        : pickTalField(tal, ["founder", "dev", "marketing_tax", "mktx", "dev_tax"])
    );
    if (mkt == null || mkt <= 0) return null;
    return mkt;
  }

  function gmgnTokenHide(t) {
    if (!t || typeof t !== "object") return false;
    const addr = gmgnAddr(t);
    // 自定义尾号：任意 CA（不限 7777/8888/ffff）
    if (shouldHideByCustomSuffix(addr)) return true;
    if (gmgnNormalizePlatform(t) === "geniusfun") {
      if (vaultHideEnabled && vaultHidePrefs.hideGenius === true) return true;
      if (!taxRecvEnabled || taxRecvPrefs.hideGenius !== true) return false;
      const tal = gmgnTal(t);
      if (!tal || typeof tal !== "object") return false;
      const chefPct = gmgnCreatorRecvPct(tal, t);
      if (chefPct == null) return false;
      if (isTaxRecvAllowlisted(gmgnRecvAddresses(t, tal))) return false;
      return exceedsTaxRecvThreshold(chefPct, taxRecvPrefs.thresholdPct);
    }
    const tal = gmgnTal(t);
    if (vaultHideEnabled) {
      const vKind = gmgnVaultKind(tal, t);
      if (
        vaultHidePrefs.hideVaultToWallet === true &&
        vKind === "tax" &&
        gmgnVaultPaysWallet(tal, addr)
      ) {
        return true;
      }
      if (shouldHideVaultKind(vKind, vKind === "tax" && gmgnTalIsPureVault(tal))) return true;
    }
    // 资金接收方：仅目标税币 + s_tal
    if (!taxRecvEnabled) return false;
    // 双保险：无尾号不屏蔽
    if (!isTargetTaxTokenAddr(addr)) return false;
    if (!tal || typeof tal !== "object") return false;
    if (isGmgnVaultTal(tal)) return false;

    const divOnly = mktToPct(tal.dividend);
    const chefPct = gmgnCreatorRecvPct(tal, t);
    const mktOnly = chefPct;
    // 纯 💎：dividend≈100% 且无创作者份额 → 永不屏蔽
    if (divOnly != null && divOnly + 1e-9 >= 99 && (mktOnly == null || mktOnly <= 0)) {
      return false;
    }
    // 有 dividend、完全无创作者份额 → 持有人向，不屏蔽
    if (divOnly != null && divOnly > 0 && (mktOnly == null || mktOnly <= 0)) {
      return false;
    }

    const pct = chefPct;
    if (pct == null) return false;
    if (isTaxRecvAllowlisted(gmgnRecvAddresses(t, tal))) return false;
    // marketing% 达阈值 → 屏蔽（含 hybrid；0 = 严格 >0%，不是 ≥0%）
    return exceedsTaxRecvThreshold(pct, taxRecvPrefs.thresholdPct);
  }

  /**
   * 历史：曾用「a[] 里 7777/8888 必须仍在 t[] 才保留」同步 add 列表。
   * 实测有害：GMGN 常把新地址只放 a[]，本帧 t[] 仅含部分详情/字段更新；
   * 误删后 delta 无法堆积，开启屏蔽时列表只剩首包过滤后的少量卡，
   * 关屏蔽（SharedWorker 累积）则能看到数分钟前的币。
   *
   * 现逻辑：a[] 只在 filterGmgnTrenchesDeltaInPlace 里按 hideAddrs 剔除，
   * 本函数保留为空操作（调用点多，避免漏改）。
   */
  function scrubGmgnDeltaAddList(_root) {
    // no-op — see comment above
  }

  function debotRowHide(row) {
    if (!row || typeof row !== "object") return false;
    if (!debotRowIsBsc(row)) return false;
    const contract = String(row.contract || "").toLowerCase();
    // 自定义尾号：任意 CA
    if (shouldHideByCustomSuffix(contract)) return true;
    if (debotRowIsGeniusFun(row)) {
      if (vaultHideEnabled && vaultHidePrefs.hideGenius === true) return true;
      if (!taxRecvEnabled || taxRecvPrefs.hideGenius !== true) return false;
      const extra = debotRowExtra(row);
      if (!extra) return false;
      const fp = debotChefPct(extra);
      if (!(fp > 0)) return false;
      if (!exceedsTaxRecvThreshold(fp, taxRecvPrefs.thresholdPct)) return false;
      if (isTaxRecvAllowlisted(Core.taxRecvAddresses(row, extra))) return false;
      return true;
    }
    const extra = debotRowExtra(row);
    if (vaultHideEnabled && extra) {
      const vKind = debotVaultKind(extra);
      if (shouldHideVaultKind(vKind, vKind === "tax" && debotExtraIsPureVault(extra))) return true;
    }
    if (!taxRecvEnabled) return false;
    if (!isTargetTaxTokenAddr(contract)) return false;
    if (!extra) return false;
    const vaultAddr = extra.vault_address;
    const recvAddr = extra.fee_receiver || extra.founder_address;
    const isVault =
      extra.is_vault === true ||
      extra.is_stocks_vault === true ||
      debotVaultKind(extra) === "tax" ||
      debotVaultKind(extra) === "stock" ||
      (vaultAddr && recvAddr && sameAddr(vaultAddr, recvAddr));
    if (isVault) return false;
    if (
      typeof Core.namedTaxFundKind === "function" &&
      (Core.namedTaxFundKind(recvAddr) || Core.namedTaxFundKind(vaultAddr))
    ) {
      return false;
    }
    const fp = debotChefPct(extra);
    if (!(fp > 0)) return false;
    const pct = fp >= 99.9 && fp <= 100.0001 ? 100 : fp;
    if (!exceedsTaxRecvThreshold(pct, taxRecvPrefs.thresholdPct)) return false;
    if (isTaxRecvAllowlisted(Core.taxRecvAddresses(row, extra))) return false;
    return true;
  }

  /**
   * Debot SharedWorker portal-ws-shared 端口帧（js-mcp 0.8.65）：
   * { type:"socket-event", kind:"portal"|"main", event:"meme:new", args:[payload] }
   * 真 WebSocket 在 Worker 里，页面只能看到 MessagePort。
   */
  function unwrapDebotPortalPort(data) {
    if (!data || typeof data !== "object") return null;
    if (String(data.type || "") !== "socket-event") return null;
    const kind = String(data.kind || "");
    if (kind !== "portal" && kind !== "main") return null;
    return {
      kind,
      event: String(data.event || ""),
      args: Array.isArray(data.args) ? data.args : []
    };
  }

  function isDebotNewCreationSocketEvent(event) {
    const e = String(event || "").toLowerCase();
    return e === "meme:new" || e === "meme:new_creations";
  }

  function collectHostFeesFromDebotArg(arg) {
    if (!arg || typeof arg !== "object") return;
    collectHostFeesFromDebotRow(arg);
    if (arg.token && typeof arg.token === "object") {
      collectHostFeesFromDebotRow(arg.token);
    }
    if (arg.data && typeof arg.data === "object") {
      collectHostFeesFromDebotArg(arg.data);
    }
    if (Array.isArray(arg.tokens)) {
      for (let i = 0; i < arg.tokens.length; i += 1) {
        collectHostFeesFromDebotRow(arg.tokens[i]);
      }
    }
  }

  function debotSocketArgShouldHide(arg) {
    if (!arg || typeof arg !== "object") return false;
    const ca = String(arg.contract || arg.token?.contract || "")
      .trim()
      .toLowerCase();
    if (arg.contract && ca && debotStickyHide(ca, arg)) return true;
    if (arg.token && typeof arg.token === "object") {
      const tca = String(arg.token.contract || ca || "")
        .trim()
        .toLowerCase();
      if (tca && debotStickyHide(tca, arg.token)) return true;
    }
    if (!arg.contract && !arg.token && ca && hideAddrSet.has(ca)) return true;
    if (arg.data && typeof arg.data === "object") {
      if (debotSocketArgShouldHide(arg.data)) return true;
    }
    if (Array.isArray(arg.tokens) && arg.tokens.length) {
      const before = arg.tokens.length;
      filterTokenArrayInPlace(arg.tokens, "debot");
      return arg.tokens.length === 0 && before > 0;
    }
    return false;
  }

  function tokenShouldHide(item) {
    // gmgnTokenHide / debotRowHide 已内含自定义尾号
    if (item && typeof item === "object") {
      if (gmgnAddr(item) && gmgnTokenHide(item)) return true;
      if (typeof item.contract === "string" && debotRowHide(item)) return true;
    }
    return false;
  }

  /** 浅检：避免对无关 MessagePort / WS 帧做深 walk */
  function quickMightBeTokenFeed(root) {
    if (!root || typeof root !== "object") return false;
    if (isGmgnTokenItem(root) || isDebotTokenItem(root)) return true;
    if (Array.isArray(root)) {
      const n = Math.min(root.length, 8);
      for (let i = 0; i < n; i++) {
        const it = root[i];
        if (isGmgnTokenItem(it) || isDebotTokenItem(it)) return true;
        if (it && typeof it === "object") {
          if (it.launchpad_extra || Core.gmgnHasTal(it)) return true;
          if (it.f && Core.gmgnHasTal(it.f)) return true;
          if (Array.isArray(it.tokens) && it.tokens[0]) {
            const t0 = it.tokens[0];
            if (isGmgnTokenItem(t0) || isDebotTokenItem(t0)) return true;
          }
        }
      }
      return false;
    }
    // 常见壳：{type, data} / {updates:[]} / {new_creation:{tokens}} / trenches columns
    if (root.launchpad_extra || Core.gmgnHasTal(root)) return true;
    if (root.new_creation || root.near_completion || root.completed) return true;
    if (root.tokens && Array.isArray(root.tokens)) return true;
    // GMGN WS trenches_delta / trenches_update
    if (Array.isArray(root.updates) && root.updates[0]) {
      const u0 = root.updates[0];
      if (u0 && typeof u0 === "object" && (u0.a || u0.address || Core.gmgnHasTal(u0))) {
        return true;
      }
    }
    try {
      const keys = Object.keys(root);
      for (let i = 0; i < Math.min(keys.length, 16); i++) {
        const v = root[keys[i]];
        if (!v || typeof v !== "object") continue;
        if (isGmgnTokenItem(v) || isDebotTokenItem(v)) return true;
        if (Array.isArray(v)) {
          const t0 = v[0];
          if (isGmgnTokenItem(t0) || isDebotTokenItem(t0)) return true;
          if (t0 && typeof t0 === "object" && Core.gmgnHasTal(t0) && (t0.a || t0.address)) {
            return true;
          }
        } else if (Array.isArray(v.tokens)) {
          const t0 = v.tokens[0];
          if (isGmgnTokenItem(t0) || isDebotTokenItem(t0)) return true;
        } else if (Array.isArray(v.updates)) {
          return true;
        }
      }
    } catch (_e) {
      return false;
    }
    return false;
  }

  function payloadLooksLikeTokenFeed(root) {
    if (!quickMightBeTokenFeed(root)) return false;
    let found = false;
    const walk = (o, depth) => {
      if (found || !o || depth > 8) return;
      if (Array.isArray(o)) {
        for (let i = 0; i < o.length && i < 48; i++) {
          const it = o[i];
          if (isGmgnTokenItem(it) || isDebotTokenItem(it)) {
            found = true;
            return;
          }
          if (it && typeof it === "object") walk(it, depth + 1);
          if (found) return;
        }
        return;
      }
      if (typeof o === "object") {
        if (isGmgnTokenItem(o) || isDebotTokenItem(o)) {
          found = true;
          return;
        }
        for (const v of Object.values(o)) {
          walk(v, depth + 1);
          if (found) return;
        }
      }
    };
    try {
      walk(root, 0);
    } catch (_e) {
      return false;
    }
    return found;
  }

  /**
   * 资金接收方屏蔽范围：仅「新创建」栏。
   * GMGN HTTP: new_creation.tokens；fid 如 bsc_nc_*（不含 bsc_ncp_ / bsc_cp_）
   * Debot HTTP: ranks?column=new（completing/completed 整响应跳过）
   * Debot WS meme:new upsert：新币插入，仍过滤
   */
  function isGmgnNewCreationColumnKey(key) {
    const k = String(key || "")
      .trim()
      .toLowerCase();
    return (
      k === "new_creation" ||
      k === "newcreation" ||
      k === "newcreations" ||
      k === "new_creations"
    );
  }

  function isGmgnNewCreationFilterId(fid) {
    const s = String(fid || "")
      .trim()
      .toLowerCase();
    if (!s) return false;
    // near_completion = ncp；completed = cp；new_creation = nc
    if (/(^|_)ncp(_|$)/.test(s)) return false;
    if (/(^|_)cp(_|$)/.test(s) && !/(^|_)nc(_|$)/.test(s)) return false;
    if (/(^|_)nc(_|$)/.test(s)) return true;
    if (s.includes("new_creation") || s.includes("newcreation")) return true;
    return false;
  }

  function isDebotNewCreationColumnValue(col) {
    const c = String(col || "")
      .trim()
      .toLowerCase();
    return c === "new" || c === "new_creation" || c === "newcreation";
  }

  /**
   * 从 Debot ranks POST body 取 column。
   * v3 常把 column 放 query；v4 改为 JSON body：{"column":"new",...}
   */
  function parseDebotColumnFromBody(body) {
    if (body == null || body === "") return "";
    try {
      if (typeof body === "string") {
        const s = body.trim();
        if (!s) return "";
        if (s.startsWith("{")) {
          const j = JSON.parse(s);
          if (j && typeof j === "object") {
            return String(j.column || "").trim().toLowerCase();
          }
          return "";
        }
        // form / querystring
        const m = s.match(/(?:^|&)column=([^&]*)/i);
        if (m) {
          try {
            return decodeURIComponent(m[1] || "")
              .trim()
              .toLowerCase();
          } catch (_d) {
            return String(m[1] || "")
              .trim()
              .toLowerCase();
          }
        }
      }
    } catch (_e) {
      // ignore
    }
    return "";
  }

  /** URL query 上的 column（v3 兼容） */
  function parseDebotColumnFromUrl(url) {
    const u = String(url || "");
    if (!u) return "";
    try {
      const parsed = new URL(u, "https://debot.ai");
      return String(parsed.searchParams.get("column") || "")
        .trim()
        .toLowerCase();
    } catch (_e) {
      // ignore
    }
    const m = u.match(/[?&]column=([^&]*)/i);
    if (m) {
      try {
        return decodeURIComponent(m[1] || "")
          .trim()
          .toLowerCase();
      } catch (_d2) {
        return String(m[1] || "")
          .trim()
          .toLowerCase();
      }
    }
    return "";
  }

  /**
   * 是否「新创建」ranks 请求。
   * v4：column 仅在 POST JSON body，URL 只有 request_id。
   */
  function isDebotNewCreationRanksUrl(url, body) {
    const colUrl = parseDebotColumnFromUrl(url);
    if (colUrl) return isDebotNewCreationColumnValue(colUrl);
    const colBody = parseDebotColumnFromBody(body);
    if (colBody) return isDebotNewCreationColumnValue(colBody);
    // 无 column 信息时不猜测（避免误滤即将打满/已迁移）
    return false;
  }

  /**
   * 响应侧兜底：v4 包体常带 data.new_creations / completing / completed。
   * 仅当 new_creations 有数据且另两列为空时，可判定为本请求是新创建列。
   */
  function responseLooksLikeDebotNewCreationOnly(json) {
    try {
      const d = json && json.data;
      if (!d || typeof d !== "object") return false;
      const nc = d.new_creations;
      const cp = d.completing;
      const cd = d.completed;
      const nNc = Array.isArray(nc) ? nc.length : -1;
      const nCp = Array.isArray(cp) ? cp.length : 0;
      const nCd = Array.isArray(cd) ? cd.length : 0;
      return nNc > 0 && nCp === 0 && nCd === 0;
    } catch (_e) {
      return false;
    }
  }

  function filterTokenArrayInPlace(arr, kind) {
    if (!Array.isArray(arr)) return 0;
    const hideFn = (item) => {
      if (kind === "gmgn") {
        const t = unwrapGmgnTokenRow(item);
        const addr = gmgnAddr(t);
        if (!addr) return false;
        return gmgnStickyHide(addr, t);
      }
      if (kind === "debot") {
        const c = String(item?.contract || "").toLowerCase();
        if (!c) return debotRowHide(item);
        return debotStickyHide(c, item);
      }
      return tokenShouldHide(item);
    };
    const isTok = (item) => {
      if (kind === "gmgn") {
        const t = unwrapGmgnTokenRow(item);
        return Boolean(gmgnAddr(t)) || isGmgnTokenItem(t);
      }
      if (kind === "debot") {
        return Boolean(item && typeof item.contract === "string") || isDebotTokenItem(item);
      }
      return (
        Boolean(gmgnAddr(item)) ||
        Boolean(item && typeof item.contract === "string") ||
        isGmgnTokenItem(item) ||
        isDebotTokenItem(item)
      );
    };
    let removed = 0;
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (isTok(item) && hideFn(item)) {
        removed += 1;
        try {
          const gone = String(gmgnAddr(item) || item.contract || "")
            .trim()
            .toLowerCase();
          if (gone) {
            ncKeepPool.delete(gone);
            hideAddrSet.add(gone);
          }
          noteRemovedSample(gmgnAddr(item) || item.contract, gmgnTal(item), "col");
        } catch (_nr) {
          // ignore
        }
        continue;
      }
      arr[w++] = item;
      // 不深 walk 子数组：列 tokens 已是叶子列表
    }
    arr.length = w;
    return removed;
  }

  function ncItemAddr(item, kind) {
    if (!item || typeof item !== "object") return "";
    if (kind === "debot") {
      return String(item.contract || "")
        .trim()
        .toLowerCase();
    }
    const t = unwrapGmgnTokenRow(item);
    return String(gmgnAddr(t) || t.contract || t.address || "")
      .trim()
      .toLowerCase();
  }

  function cloneNcItem(item) {
    try {
      return NATIVE_JSON_PARSE(JSON.stringify(item));
    } catch (_e) {
      return item;
    }
  }

  function pruneNcKeepPool() {
    const now = Date.now();
    const maxAge = getNcKeepMaxAgeMs();
    for (const [addr, ent] of [...ncKeepPool.entries()]) {
      if (!ent || now - ent.firstSeen > maxAge) {
        ncKeepPool.delete(addr);
        continue;
      }
      if (ent.item && !itemWithinNcKeepAge(ent.item)) {
        ncKeepPool.delete(addr);
        continue;
      }
      // 偏好变更后：池内项若已应屏蔽则丢掉
      try {
        const item = ent.item;
        if (!item) {
          ncKeepPool.delete(addr);
          continue;
        }
        if (shouldHideByCustomSuffix(addr)) {
          ncKeepPool.delete(addr);
          continue;
        }
        if (ent.kind === "debot") {
          if (debotRowHide(item)) ncKeepPool.delete(addr);
        } else if (isGmgnTokenItem(item) && gmgnTokenHide(item)) {
          ncKeepPool.delete(addr);
        }
      } catch (_p) {
        // ignore single entry
      }
    }
    // 硬顶：池过大时丢掉最早 firstSeen
    if (ncKeepPool.size > NC_KEEP_MAX_CARDS * 2) {
      const ordered = [...ncKeepPool.entries()].sort(
        (a, b) => (a[1]?.firstSeen || 0) - (b[1]?.firstSeen || 0)
      );
      while (ncKeepPool.size > NC_KEEP_MAX_CARDS * 2 && ordered.length) {
        const [addr] = ordered.shift();
        ncKeepPool.delete(addr);
      }
    }
  }

  /**
   * 只记入保留池（delta 瘦身行 / 存活帧）。不改 arr。
   * 若对象字段很少（纯 delta），仅刷新 lastSeen，不覆盖已有完整 item。
   */
  function rememberNewCreationItems(arr, kind) {
    if (!Array.isArray(arr) || !prefsOn()) return;
    const now = Date.now();
    const k = kind === "debot" ? "debot" : "gmgn";
    const maxAge = getNcKeepMaxAgeMs();
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const addr = ncItemAddr(item, kind);
      if (!addr || !/^0x[a-f0-9]{40}$/.test(addr)) continue;
      if (k === "gmgn" && !itemWithinNcKeepAge(item)) continue;
      const prevEnt = ncKeepPool.get(addr);
      const keys = item && typeof item === "object" ? Object.keys(item).length : 0;
      // HTTP 全量行通常字段多；delta 常只有 c/a/f 等
      const looksFull = keys >= 6;
      if (prevEnt && !looksFull) {
        prevEnt.lastSeen = now;
        continue;
      }
      ncKeepPool.set(addr, {
        item: cloneNcItem(item),
        firstSeen: prevEnt && Number.isFinite(prevEnt.firstSeen) ? prevEnt.firstSeen : now,
        lastSeen: now,
        kind: k
      });
    }
    pruneNcKeepPool();
  }

  function ncItemCreatedMs(item, kind) {
    const row = kind === "debot" ? item : unwrapGmgnTokenRow(item) || item;
    if (!row || typeof row !== "object") return 0;
    const raw =
      row.open_timestamp ??
      row.create_time ??
      row.created_at ??
      row.t ??
      (row.f && row.f.t) ??
      (row.f && row.f.open_timestamp);
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? n * 1000 : n;
  }

  /** 按创建时间插入（新在前），不要 push 到列尾把旧币插进新创建中间。 */
  function insertNcItemNewestFirst(arr, item, kind) {
    const ts = ncItemCreatedMs(item, kind);
    if (!ts) {
      arr.push(cloneNcItem(item));
      return;
    }
    let i = 0;
    for (; i < arr.length; i += 1) {
      const other = ncItemCreatedMs(arr[i], kind);
      if (other && other < ts) break;
    }
    arr.splice(i, 0, cloneNcItem(item));
  }

  /**
   * 按 10 分钟 / 满 NC_KEEP_MAX_CARDS 回填到 HTTP/SNAP 全量 tokens 数组。
   * 只用于全量列，禁止对 upserts 调用。
   * @returns {number} padded count
   */
  function padNewCreationArray(arr, kind) {
    if (!Array.isArray(arr) || !prefsOn()) return 0;
    rememberNewCreationItems(arr, kind);
    pruneNcKeepPool();
    const now = Date.now();
    const maxAge = getNcKeepMaxAgeMs();
    const have = new Set();
    for (let i = 0; i < arr.length; i++) {
      const a = ncItemAddr(arr[i], kind);
      if (a) have.add(a);
    }
    const k = kind === "debot" ? "debot" : "gmgn";
    const cands = [];
    for (const [addr, ent] of ncKeepPool) {
      if (have.has(addr)) continue;
      if (hideAddrSet.has(addr)) continue;
      if (ent.kind && ent.kind !== k) continue;
      if (now - ent.firstSeen > maxAge) continue;
      if (ent.item && !itemWithinNcKeepAge(ent.item)) continue;
      // 缺完整快照的不垫（delta 瘦行无法当卡片）
      if (!ent.item || Object.keys(ent.item).length < 4) continue;
      cands.push([addr, ent]);
    }
    cands.sort(
      (a, b) =>
        ncItemCreatedMs(b[1].item, kind) - ncItemCreatedMs(a[1].item, kind)
    );
    let padded = 0;
    for (let i = 0; i < cands.length; i++) {
      if (arr.length >= NC_KEEP_MAX_CARDS) break;
      const [addr, ent] = cands[i];
      insertNcItemNewestFirst(arr, ent.item, kind);
      have.add(addr);
      padded += 1;
    }
    try {
      window.__flapFeeNcKeep = {
        pool: ncKeepPool.size,
        padded,
        maxAgeMs: getNcKeepMaxAgeMs(),
        gmgnCapMs: gmgnNewCreationMaxAgeMs,
        maxCards: NC_KEEP_MAX_CARDS,
        t: now
      };
    } catch (_dbg) {
      // ignore
    }
    return padded;
  }

  /** HTTP 全量：先记再垫 */
  function rememberAndPadNewCreation(arr, kind) {
    return padNewCreationArray(arr, kind);
  }

  /** delta.r 移除列表：仍在保留期内的 CA 不让宿主删掉 */
  function filterNcDeltaRemovesInPlace(data) {
    if (!data || !Array.isArray(data.r) || data.r.length === 0) return 0;
    if (ncKeepPool.size === 0) return 0;
    pruneNcKeepPool();
    const now = Date.now();
    const maxAge = getNcKeepMaxAgeMs();
    let kept = 0;
    let w = 0;
    for (let i = 0; i < data.r.length; i++) {
      const addr = String(data.r[i] || "")
        .trim()
        .toLowerCase();
      if (addr && hideAddrSet.has(addr)) {
        data.r[w++] = data.r[i];
        continue;
      }
      if (addr && ncKeepPool.has(addr)) {
        const ent = ncKeepPool.get(addr);
        if (ent && now - ent.firstSeen <= maxAge && itemWithinNcKeepAge(ent.item)) {
          kept += 1;
          continue;
        }
      }
      data.r[w++] = data.r[i];
    }
    data.r.length = w;
    return kept;
  }

  /**
   * GMGN trenches_rank HTTP：只滤 new_creation.tokens，不动即将打满/已开盘。
   */
  function filterGmgnHttpNewCreationInPlace(json) {
    if (!json || typeof json !== "object") return 0;
    let removed = 0;
    const seen = new Set();
    const tryBlock = (block) => {
      if (!block || typeof block !== "object" || seen.has(block)) return;
      seen.add(block);
      if (Array.isArray(block.tokens)) {
        // 必须在 splice 前种 ncServer：live pumpRank 心跳是空 replaces + targetLen=60。
        // 不种影子 → hb-unready 原样放行未过滤 60 条（刷新先正常、几秒后 🎁 漏出）。
        try {
          seedNcServerFromSnapshotList(block.tokens);
        } catch (_seedHttp) {
          // ignore
        }
        removed += filterTokenArrayInPlace(block.tokens, "gmgn");
        rememberAndPadNewCreation(block.tokens, "gmgn");
      }
    };
    const tryObj = (o, depth) => {
      if (!o || typeof o !== "object" || depth > 6) return;
      if (Array.isArray(o)) {
        for (let i = 0; i < Math.min(o.length, 8); i++) tryObj(o[i], depth + 1);
        return;
      }
      if (o.new_creation) tryBlock(o.new_creation);
      for (const k of Object.keys(o)) {
        if (isGmgnNewCreationColumnKey(k)) tryBlock(o[k]);
      }
      // data.0 / data[0]
      if (o.data && typeof o.data === "object") {
        tryObj(o.data, depth + 1);
        if (o.data["0"]) tryObj(o.data["0"], depth + 1);
        if (o.data[0]) tryObj(o.data[0], depth + 1);
      }
    };
    tryObj(json, 0);
    return removed;
  }

  /**
   * GMGN WSS trenches_delta 专用：
   * { channel, data: { fid, v, a:[addr], r:[addr], t:[{c,a,f:{s_tal}}] } }
   * 仅当 fid 属新创建（bsc_nc_*）时过滤；ncp/cp 原样放行。
   * @returns {number} removed
   */
  function filterGmgnTrenchesDeltaInPlace(root) {
    if (!root || typeof root !== "object") return 0;
    // 允许根即 data，或 {channel,data}
    const nodes = [];
    if (root.channel === "trenches_delta" || root.channel === "trenches_update") {
      if (root.data && typeof root.data === "object") nodes.push(root.data);
    } else if (Array.isArray(root.t) || Array.isArray(root.a)) {
      nodes.push(root);
    } else if (root.data && typeof root.data === "object" && Array.isArray(root.data.t)) {
      nodes.push(root.data);
    }
    let removed = 0;
    for (let n = 0; n < nodes.length; n++) {
      const data = nodes[n];
      if (!data || !Array.isArray(data.t)) continue;
      const fid = data.fid || data.filter_id || data.filterId || "";
      // 无 fid 时：保守不滤（避免误伤即将打满/已开盘增量）
      // 有 fid 时：仅新创建
      if (fid) {
        if (!isGmgnNewCreationFilterId(fid)) continue;
      } else {
        // 部分帧只有 t/a 无 fid：若 channel 外壳带 fid 则用外壳
        const outerFid =
          root.fid ||
          root.filter_id ||
          (root.data && (root.data.fid || root.data.filter_id)) ||
          "";
        if (outerFid && !isGmgnNewCreationFilterId(outerFid)) continue;
        if (!outerFid && !fid) {
          // 无法判定列 → 不滤 delta（HTTP 首包已管新创建）
          continue;
        }
      }
      const hideAddrs = new Set();
      let w = 0;
      for (let i = 0; i < data.t.length; i++) {
        const row = data.t[i];
        const addr = gmgnAddr(row);
        if (!addr) {
          data.t[w++] = row;
          continue;
        }
        const bySuffix = shouldHideByCustomSuffix(addr);
        if (gmgnStickyHide(addr, row)) {
          removed += 1;
          hideAddrs.add(addr);
          noteRemovedSample(addr, gmgnTal(row), bySuffix ? "delta-suffix" : "delta-nc");
          continue;
        }
        data.t[w++] = row;
      }
      data.t.length = w;
      // 存活增量只记地址/刷新 lastSeen，不 pad 进 delta.t（避免污染增量语义）
      if (data.t.length > 0) {
        rememberNewCreationItems(data.t, "gmgn");
      }
      // a = 本帧 add 列表：剔除屏蔽地址（尾号规则可拦任意 CA）
      if (Array.isArray(data.a) && (hideAddrs.size > 0 || suffixHideEnabled || hideAddrSet.size > 0)) {
        let wa = 0;
        for (let i = 0; i < data.a.length; i++) {
          const addr = String(data.a[i] || "")
            .trim()
            .toLowerCase();
          if (
            addr &&
            (hideAddrs.has(addr) ||
              hideAddrSet.has(addr) ||
              shouldHideByCustomSuffix(addr))
          ) {
            continue;
          }
          data.a[wa++] = data.a[i];
        }
        data.a.length = wa;
      }
      // fiber 后知该藏：写进 r，让宿主卸已渲染的卡
      if (hideAddrSet.size) {
        if (!Array.isArray(data.r)) data.r = [];
        const haveR = new Set();
        for (let i = 0; i < data.r.length; i += 1) {
          const a = String(data.r[i] || "").trim().toLowerCase();
          if (a) haveR.add(a);
        }
        for (const addr of hideAddrSet) {
          if (haveR.has(addr)) continue;
          data.r.push(addr);
          haveR.add(addr);
          removed += 1;
        }
      }
      // r = 宿主要移除的地址：保留期内的 CA 吞掉，避免 ~2 分钟被踢出新创建
      const rBlocked = filterNcDeltaRemovesInPlace(data);
      // 让上游 changed 判定生效（仅吞 r 也算修改）
      if (rBlocked > 0) removed += rBlocked;
    }
    return removed;
  }

  /**
   * 原地从数组/对象属性中删除应藏 token。
   * GMGN：只动 new_creation（HTTP）+ 已判定为 nc 的 delta；不扫即将打满/已开盘。
   * Debot：优先只滤 data.new_creations（v3/v4）；否则深 walk（旧形态）。
   * @returns {number} removed
   */
  function filterJsonInPlace(json, kind) {
    // 必须用 prefsOn：热路径上 taxRecvEnabled 可能尚未从 attr 同步
    if (!prefsOn() || !json || typeof json !== "object") return 0;
    let removed = 0;
    // GMGN / auto：delta(nc) + HTTP 仅 new_creation
    if (kind === "gmgn" || kind === "auto") {
      removed += filterGmgnTrenchesDeltaInPlace(json);
      removed += filterGmgnHttpNewCreationInPlace(json);
      removed += filterPumpRankEnvelopeInPlace(json);
      // Debot WS upsert 等 auto 路径：顺带处理 meme:new
      try {
        removed += neutralizeDebotUpsertMessages(json);
      } catch (_n) {
        // ignore
      }
      return removed;
    }
    // Debot ranks：只动 new_creations，绝不碰 completing / completed
    try {
      const d = json.data;
      if (d && typeof d === "object" && Array.isArray(d.new_creations)) {
        removed += filterTokenArrayInPlace(d.new_creations, "debot");
        rememberNewCreationItems(d.new_creations, "debot");
        return removed;
      }
    } catch (_nc) {
      // fallthrough deep walk
    }
    // 旧形态兜底：深 walk 删 hide token（含自定义尾号）
    const hideFn = (item) => {
      if (!item || typeof item !== "object") return false;
      const c = String(item.contract || "").toLowerCase();
      if (c && shouldHideByCustomSuffix(c)) return true;
      return isDebotTokenItem(item) && debotRowHide(item);
    };
    const isTok = (item) =>
      Boolean(item && typeof item.contract === "string") || isDebotTokenItem(item);
    const walk = (o, depth) => {
      if (!o || depth > 12) return;
      if (Array.isArray(o)) {
        let w = 0;
        for (let i = 0; i < o.length; i++) {
          const item = o[i];
          if (isTok(item) && hideFn(item)) {
            removed += 1;
            try {
              noteRemovedSample(item.contract, null, "debot-walk");
            } catch (_nr) {
              // ignore
            }
            continue;
          }
          o[w++] = item;
          if (item && typeof item === "object") walk(item, depth + 1);
        }
        o.length = w;
        return;
      }
      if (typeof o === "object") {
        // 显式跳过非新创建桶，防误伤
        for (const k of Object.keys(o)) {
          if (k === "completing" || k === "completed" || k === "near_completion") {
            continue;
          }
          const v = o[k];
          if (!v || typeof v !== "object") continue;
          if (isTok(v) && hideFn(v)) {
            try {
              delete o[k];
            } catch (_d) {
              try {
                o[k] = null;
              } catch (_n) {
                // ignore
              }
            }
            removed += 1;
            continue;
          }
          walk(v, depth + 1);
        }
      }
    };
    walk(json, 0);
    return removed;
  }

  /**
   * SharedWorker / port 对象消息（不必先 payloadLooksLike）。
   * 兼容：直接 delta、外层再包一层、Debot 风格 token 嵌套。
   */
  function filterLiveObject(data, channel) {
    if (data == null || typeof data !== "object") {
      return { data, changed: false, drop: false };
    }
    const portEv = unwrapDebotPortalPort(data);
    if (portEv) {
      const isMemeEv = /^meme:/i.test(portEv.event);
      if (!isMemeEv) {
        return { data, changed: false, drop: false };
      }
      try {
        noteDebotTransport("shared-worker");
        const a0 = portEv.args[0];
        window.__flapFeeLastDebotSock = {
          t: Date.now(),
          event: portEv.event,
          kind: portEv.kind,
          argN: portEv.args.length,
          arg0Keys:
            a0 && typeof a0 === "object" ? Object.keys(a0).slice(0, 24) : [],
          contract: a0 && a0.contract,
          action: a0 && a0.action,
          hasMetaExtra: Boolean(a0 && a0.meta && a0.meta.launchpad_extra),
          hasRowExtra: Boolean(a0 && a0.launchpad_extra),
          hasToken: Boolean(a0 && a0.token && a0.token.contract),
          tokenCa: a0 && a0.token && a0.token.contract,
          tokenExtra: (function () {
            const tok = a0 && a0.token;
            const ex =
              (tok && tok.meta && tok.meta.launchpad_extra) ||
              (tok && tok.launchpad_extra) ||
              null;
            if (!ex || typeof ex !== "object") return null;
            return {
              div: ex.dividend_pct,
              chef: ex.founder_pct_dev,
              fp: ex.founder_pct,
              vaultPct: ex.founder_pct_vault,
              is_vault: ex.is_vault
            };
          })()
        };
        for (let i = 0; i < portEv.args.length; i += 1) {
          collectHostFeesFromDebotArg(portEv.args[i]);
        }
        flushHostFeePendingNow();
      } catch (_hf) {
        // ignore
      }
      if (
        prefsOn() &&
        isDebotNewCreationSocketEvent(portEv.event)
      ) {
        let removed = 0;
        const kept = [];
        for (let i = 0; i < portEv.args.length; i += 1) {
          const arg = portEv.args[i];
          if (debotSocketArgShouldHide(arg)) {
            removed += 1;
            continue;
          }
          kept.push(arg);
        }
        if (removed > 0) {
          data.args = kept;
          noteFilter({
            channel: channel || "port",
            removed,
            thr: taxRecvPrefs.thresholdPct,
            shape: "debot-port"
          });
          if (kept.length === 0) {
            return { data: null, changed: true, drop: true };
          }
          return { data, changed: true, drop: false };
        }
      }
      return { data, changed: false, drop: false };
    }
    if (!prefsOn()) {
      return { data, changed: false, drop: false };
    }
    try {
      const pumpRemoved = filterPumpRankEnvelopeInPlace(data);
      if (pumpRemoved > 0) {
        noteFilter({
          channel: channel || "port",
          removed: pumpRemoved,
          thr: taxRecvPrefs.thresholdPct,
          shape: "pumpRank"
        });
        return { data, changed: true, drop: false };
      }
    } catch (_pr) {
      // ignore
    }
    if (tokenShouldHide(data)) {
      noteFilter({ channel, drop: 1, thr: taxRecvPrefs.thresholdPct });
      return { data: null, changed: true, drop: true };
    }

    // 1) GMGN trenches_delta 优先（SharedWorker 主路径）
    try {
      let removedDelta = filterGmgnTrenchesDeltaInPlace(data);
      if (removedDelta <= 0 && data && typeof data === "object") {
        // 常见外壳：{ type, payload } / { data: { channel, data } }
        for (const k of ["payload", "data", "body", "message"]) {
          const inner = data[k];
          if (inner && typeof inner === "object") {
            removedDelta += filterGmgnTrenchesDeltaInPlace(inner);
          }
        }
      }
      if (removedDelta > 0) {
        scrubGmgnDeltaAddList(data);
        noteFilter({
          channel: channel || "port",
          removed: removedDelta,
          thr: taxRecvPrefs.thresholdPct,
          shape: "delta"
        });
        return { data, changed: true, drop: false };
      }
    } catch (_d) {
      // ignore
    }

    // 2) Debot 单 token upsert 嵌在对象里
    try {
      const dropDebot = neutralizeDebotUpsertMessages(data);
      if (dropDebot > 0) {
        noteFilter({
          channel: channel || "port",
          removed: dropDebot,
          thr: taxRecvPrefs.thresholdPct,
          shape: "debot-upsert"
        });
        return { data, changed: true, drop: false };
      }
    } catch (_db) {
      // ignore
    }

    if (!payloadLooksLikeTokenFeed(data) && !quickMightBeTokenFeed(data)) {
      return { data, changed: false, drop: false };
    }
    try {
      const removed = filterJsonInPlace(data, "auto");
      const padded =
        (window.__flapFeeNcKeep && Number(window.__flapFeeNcKeep.padded)) || 0;
      if (removed > 0 || padded > 0) {
        scrubGmgnDeltaAddList(data);
        noteFilter({
          channel,
          removed,
          padded,
          thr: taxRecvPrefs.thresholdPct,
          kind: "auto"
        });
        return { data, changed: true, drop: false };
      }
    } catch (_e) {
      try {
        const clone = NATIVE_JSON_PARSE(JSON.stringify(data));
        const removed = filterJsonInPlace(clone, "auto");
        const padded =
          (window.__flapFeeNcKeep && Number(window.__flapFeeNcKeep.padded)) || 0;
        if (removed > 0 || padded > 0) {
          scrubGmgnDeltaAddList(clone);
          noteFilter({
            channel,
            removed,
            padded,
            thr: taxRecvPrefs.thresholdPct,
            kind: "auto-clone"
          });
          return { data: clone, changed: true, drop: false };
        }
      } catch (_e2) {
        // ignore
      }
    }
    return { data, changed: false, drop: false };
  }

  /**
   * Debot WSS: 42["meme:new",{ action:"upsert", token:{ contract, meta.launchpad_extra } }, ack?]
   * 应藏则去掉 token / 改 noop，避免增量又把纯 👨‍🍳 插回列表。
   * @returns {number}
   */
  function neutralizeDebotUpsertMessages(root) {
    if (!root || typeof root !== "object") return 0;
    let removed = 0;
    const tryOne = (msg) => {
      if (!msg || typeof msg !== "object") return;
      const tok = msg.token;
      if (tok && debotRowHide(tok)) {
        try {
          msg.action = "noop";
          delete msg.token;
        } catch (_e) {
          try {
            msg.token = null;
          } catch (_e2) {
            // ignore
          }
        }
        removed += 1;
        return;
      }
      // 列表形态
      if (Array.isArray(msg.tokens)) {
        let w = 0;
        for (let i = 0; i < msg.tokens.length; i++) {
          const row = msg.tokens[i];
          if (debotRowHide(row)) {
            removed += 1;
            continue;
          }
          msg.tokens[w++] = row;
        }
        msg.tokens.length = w;
      }
    };
    if (Array.isArray(root)) {
      for (let i = 0; i < root.length; i++) {
        if (root[i] && typeof root[i] === "object") tryOne(root[i]);
      }
      return removed;
    }
    tryOne(root);
    // 深一层外壳
    for (const k of ["payload", "data", "body", "message"]) {
      const inner = root[k];
      if (inner && typeof inner === "object") {
        if (Array.isArray(inner)) {
          for (let i = 0; i < inner.length; i++) tryOne(inner[i]);
        } else tryOne(inner);
      }
    }
    return removed;
  }

  function patchEventData(ev, value) {
    try {
      Object.defineProperty(ev, "data", {
        configurable: true,
        enumerable: true,
        writable: false,
        value
      });
      // 校验是否写上（部分浏览器 MessageEvent.data 不可覆写）
      try {
        if (ev.data === value) return true;
      } catch (_r) {
        return true;
      }
      return ev.data === value;
    } catch (_e) {
      return false;
    }
  }

  function deliverWsMessage(fn, ev, nextData) {
    if (typeof fn !== "function") return undefined;
    if (nextData == null || nextData === ev.data) {
      return fn.call(this, ev);
    }
    if (patchEventData(ev, nextData)) {
      return fn.call(this, ev);
    }
    // patch 失败：构造新 MessageEvent 交给业务
    try {
      const fake = new MessageEvent("message", {
        data: nextData,
        origin: ev.origin || "",
        lastEventId: ev.lastEventId || "",
        source: ev.source || null,
        ports: ev.ports ? Array.from(ev.ports) : []
      });
      return fn.call(this, fake);
    } catch (_e2) {
      try {
        return fn.call(this, { data: nextData, type: "message" });
      } catch (_e3) {
        return fn.call(this, ev);
      }
    }
  }

  /**
   * GMGN MAIN_THREAD（手机 / disableShareWorker / Worker 降级）不 new SharedWorker，
   * 假 port 不是 MessagePort，不能靠 prototype 钩。
   * 0.8.123 曾在 Object.prototype 上挂 onmessage，导致 `'onmessage' in {}` 为 true，
   * GMGN 直接打不开。禁止再碰 Object.prototype。
   * MAIN_THREAD 的 SNAP_SHOT 仍走页面 JSON.parse / Response.json / fetch / WS。
   */
  function uninstallMainThreadProtoTap() {
    try {
      if (Object.prototype.hasOwnProperty.call(Object.prototype, "onmessage")) {
        delete Object.prototype.onmessage;
      }
    } catch (_d1) {
      // ignore
    }
    try {
      delete Object.prototype.__flapFeeFakePortOm;
    } catch (_d2) {
      // ignore
    }
  }

  function noteMainThreadTransportHints() {
    try {
      if (localStorage.getItem("disableShareWorker") === "true") {
        noteGmgnTransport("main-thread-flag");
      }
    } catch (_ls) {
      // ignore
    }
    try {
      const ua = String(navigator.userAgent || "").toLowerCase();
      if (
        /android|webos|iphone|ipad|ipod|blackberry|huaweibrowser|iemobile|opera mini/.test(
          ua
        )
      ) {
        noteGmgnTransport("main-thread-ua");
      }
    } catch (_ua) {
      // ignore
    }
  }

  // ---------- HTTP（对齐原生：筛完的列表再进 React）----------
  function urlLooksUseful(url) {
    const u = String(url || "");
    if (!u) return false;
    if (u.includes("trenches_rank")) return "gmgn";
    // Debot / Gungnir ranks：v3 → v4（2026-08 起页面只打 v4），兼容更高版本号
    if (/\/dashboard\/meme\/v\d+\/ranks/i.test(u) || /meme\/v\d+\/ranks/i.test(u)) {
      return "debot";
    }
    // 历史精确串
    if (u.includes("/dashboard/meme/v3/ranks") || u.includes("meme/v3/ranks")) {
      return "debot";
    }
    if (u.includes("/dashboard/meme/v4/ranks") || u.includes("meme/v4/ranks")) {
      return "debot";
    }
    return false;
  }

  /**
   * 只记新创建 ranks（含 body），softRefresh 不误拉即将打满/已迁移。
   * @type {{ url: string, body: string }[]}
   */
  let lastDebotRanksReqs = [];

  function rememberDebotUrl(url, body) {
    const u = String(url || "");
    if (!u) return;
    const b = typeof body === "string" ? body : "";
    if (!isDebotNewCreationRanksUrl(u, b)) return;
    lastDebotRanksReqs = lastDebotRanksReqs.filter((x) => x && x.url !== u);
    lastDebotRanksReqs.unshift({ url: u, body: b });
    if (lastDebotRanksReqs.length > 8) lastDebotRanksReqs.length = 8;
    // 兼容旧字段（调试）
    lastDebotRanksUrls = lastDebotRanksReqs.map((x) => x.url);
  }

  /**
   * 处理列表响应：只删 hide token，不垫旧币、不改请求体。
   *
   * 历史坑：
   * - keepPool 回填会把 1h 前的 CA 塞进「新创建」，时序错乱
   * - expand limit / softRefresh 重放旧 body 会冲掉 GMGN 原生筛选条件
   * - Debot v4：URL 无 column，必须读 POST body；漏匹配则整段不滤
   *
   * @param {string} url
   * @param {string} text
   * @param {string} [reqBody]
   */
  function processBody(url, text, reqBody) {
    const kind = urlLooksUseful(url);
    if (!kind || !text || text.length < 2) return null;
    if (!prefsOn()) return null;
    let json;
    try {
      json = NATIVE_JSON_PARSE(text);
    } catch (_e) {
      return null;
    }
    // Debot：三列分请求；仅 column=new（新创建）过滤
    // v4 body 带 column；若 body 未捕获，响应侧 new_creations-only 兜底
    if (kind === "debot") {
      const isNew =
        isDebotNewCreationRanksUrl(url, reqBody) ||
        responseLooksLikeDebotNewCreationOnly(json);
      if (!isNew) return null;
    }
    try {
      let colStats = null;
      if (kind === "gmgn") {
        try {
          const root = json && json.data && (json.data["0"] || json.data[0] || json.data);
          if (root && typeof root === "object") {
            colStats = {};
            const tokens = root.new_creation && root.new_creation.tokens;
            if (Array.isArray(tokens)) colStats.new_creation = { before: tokens.length };
          }
        } catch (_s) {
          colStats = null;
        }
      }
      if (kind === "debot") {
        try {
          const nc = json && json.data && json.data.new_creations;
          if (Array.isArray(nc)) {
            colStats = { new_creations: { before: nc.length } };
          }
        } catch (_ds) {
          colStats = null;
        }
      }
      const removed = filterJsonInPlace(json, kind);
      const padded =
        (window.__flapFeeNcKeep && Number(window.__flapFeeNcKeep.padded)) || 0;
      if (colStats) {
        try {
          if (kind === "debot" && colStats.new_creations) {
            const nc = json && json.data && json.data.new_creations;
            colStats.new_creations.after = Array.isArray(nc) ? nc.length : -1;
          } else {
            const root = json && json.data && (json.data["0"] || json.data[0] || json.data);
            for (const col of Object.keys(colStats)) {
              const tokens = root && root[col] && root[col].tokens;
              colStats[col].after = Array.isArray(tokens) ? tokens.length : -1;
            }
          }
          window.__flapFeeTrenchColStats = {
            ...colStats,
            removed,
            padded,
            keepPool: (window.__flapFeeNcKeep && window.__flapFeeNcKeep.pool) || 0,
            t: Date.now()
          };
        } catch (_s2) {
          // ignore
        }
      }
      noteFilter({
        enabled: true,
        kind,
        channel: "http",
        removed,
        padded,
        rawLen: text.length,
        thr: taxRecvPrefs.thresholdPct,
        cols: colStats || undefined,
        debotV: (/meme\/v(\d+)\/ranks/i.exec(String(url || "")) || [])[1] || ""
      });
      // 有删除或保留池回填时都要改写响应（仅 pad 也必须 stringify）
      if (removed <= 0 && padded <= 0) return null;
      return JSON.stringify(json);
    } catch (_e2) {
      return null;
    }
  }

  /**
   * 设置变更后局部重放最近一次 new_creation 请求（不重载整页）。
   * GMGN：trenches_rank（body 含用户原生时间筛选）；Debot v4：meme/v{n}/ranks POST。
   */
  function softRefreshGmgnNewCreation() {
    try {
      const req = lastGmgnTrench;
      if (!req || !req.url) return;
      const init = {
        credentials: "include",
        cache: "no-store",
        method: req.method || "POST"
      };
      if (req.body) {
        init.headers = { "content-type": "application/json" };
        init.body = req.body;
      }
      window.fetch(req.url, init).catch(() => {});
    } catch (_g) {
      // ignore
    }
  }

  function softRefreshLists() {
    softRefreshGmgnNewCreation();
    try {
      for (const req of lastDebotRanksReqs.slice(0, 4)) {
        if (!req || !req.url) continue;
        if (!isDebotNewCreationRanksUrl(req.url, req.body)) continue;
        const init = {
          credentials: "include",
          cache: "no-store",
          method: "POST",
          headers: { "content-type": "application/json" }
        };
        if (req.body) init.body = req.body;
        window.fetch(req.url, init).catch(() => {});
      }
    } catch (_e2) {
      // ignore
    }
  }

  // ---------- SPA ----------
  if (!window.__flapFeeInfoSpaHook) {
    window.__flapFeeInfoSpaHook = 1;
    let lastSpaPath = String(location.pathname || "");
    let lastSpaFireKey = "";
    const spaRouteKey = () => {
      const path = String(location.pathname || "");
      let chain = "";
      let tab = "";
      try {
        const u = new URL(location.href);
        chain = u.searchParams.get("chain") || "";
        tab = u.searchParams.get("tab") || "";
      } catch (_u) {
        // ignore
      }
      return `${path}|c=${chain}|t=${tab}`;
    };
    const fireSpa = (reason) => {
      const path = String(location.pathname || "");
      const wasToken = /\/token\//i.test(lastSpaPath);
      const nowToken = /\/token\//i.test(path);
      if (path !== lastSpaPath && wasToken !== nowToken) {
        markNcReseat();
      }
      lastSpaPath = path;
      const key = spaRouteKey();
      if (key === lastSpaFireKey) return;
      lastSpaFireKey = key;
      try {
        window.postMessage(
          {
            source: "flap-fee-info",
            type: "spa",
            reason: String(reason || "history"),
            href: String(location.href || ""),
            path: String(location.pathname || "")
          },
          "*"
        );
      } catch (_e) {
        // ignore
      }
      try {
        if (typeof ensureTaxRecvRuntime === "function") {
          ensureTaxRecvRuntime("spa");
        }
      } catch (_rt) {
        // ignore
      }
    };
    const wrapHistory = (type) => {
      try {
        const orig = history[type];
        if (typeof orig !== "function") return;
        history[type] = function flapFeeHistory() {
          const ret = orig.apply(this, arguments);
          fireSpa(type);
          return ret;
        };
      } catch (_e) {
        // ignore
      }
    };
    wrapHistory("pushState");
    wrapHistory("replaceState");
    try {
      window.addEventListener("popstate", () => fireSpa("popstate"), true);
    } catch (_e) {
      // ignore
    }
  }

  // prefs bridge（content/bootstrap postMessage 的 source 往往 !== window）
  try {
    window.addEventListener("message", (event) => {
      try {
        const data = event.data;
        if (!data || data.source !== "flap-fee-info") return;
        if (data.type === "host-fee-hello") {
          markHostFeeClientReady("hello");
          return;
        }
        if (data.type === "basket-addr-cache") {
          learnVaultStockSymbols(data.rows);
          return;
        }
        if (data.type === "nc-reseat") {
          markNcReseat();
          return;
        }
        if (data.type === "hide-addrs" && Array.isArray(data.addrs)) {
          for (let i = 0; i < data.addrs.length; i += 1) {
            const addr = String(data.addrs[i] || "").trim().toLowerCase();
            if (!addr || !/^0x[a-f0-9]{40}$/.test(addr)) continue;
            hideAddrSet.add(addr);
            ncKeepPool.delete(addr);
          }
          return;
        }
        if (data.type === "tax-recv-prefs") {
          const prevAllowSig = taxRecvAllowSig();
          const was = anyFilterEnabled();
          applyPrefsObject(data.prefs || {});
          const allowChanged = prevAllowSig !== taxRecvAllowSig();
          // 地址一旦进 hideAddrSet，后续帧不再看白名单。名单变了先清掉。
          if (allowChanged) hideAddrSet.clear();
          try {
            const payload = JSON.stringify({
              enabled: taxRecvPrefs.enabled,
              thresholdPct: taxRecvPrefs.thresholdPct,
              allow: taxRecvPrefs.allow || []
            });
            document.documentElement?.setAttribute(PREFS_ATTR, payload);
            localStorage.setItem(LS_KEY, payload);
          } catch (_a) {
            // ignore
          }
          // 懒挂载：开启时装网络钩子；关闭清 owned（钩子随 reload 卸掉）
          if (typeof ensureTaxRecvRuntime === "function") {
            ensureTaxRecvRuntime(anyFilterEnabled() ? "prefs-on" : "prefs-off");
          }
          if (anyFilterEnabled() && (!was || data.refresh === true)) {
            resetNcPumpShadows();
            queueMicrotask(softRefreshLists);
          }
        }
        if (data.type === "suffix-hide-prefs") {
          const prevSig = JSON.stringify({
            enabled: suffixHidePrefs.enabled === true,
            rules: (suffixHidePrefs.rules || []).map((r) => ({
              suffix: r.suffix,
              enabled: r.enabled !== false
            }))
          });
          applySuffixHideObject(data.prefs || {});
          const nextSig = JSON.stringify({
            enabled: suffixHidePrefs.enabled === true,
            rules: (suffixHidePrefs.rules || []).map((r) => ({
              suffix: r.suffix,
              enabled: r.enabled !== false
            }))
          });
          try {
            document.documentElement?.setAttribute(SUFFIX_ATTR, nextSig);
            localStorage.setItem(SUFFIX_LS_KEY, nextSig);
          } catch (_a2) {
            // ignore
          }
          if (typeof ensureTaxRecvRuntime === "function") {
            ensureTaxRecvRuntime(anyFilterEnabled() ? "suffix-on" : "suffix-off");
          }
          // js-mcp：content hydrate 会在 0/200/1000ms 重推相同 suffix。
          // 旧逻辑「只要过滤开着就 resetNcPumpShadows」把 HTTP 种好的影子清掉，
          // live 心跳 hb-unready + targetLen=60 → 几秒后 🎁 漏回。规则没变不重置。
          if (prevSig !== nextSig && anyFilterEnabled()) {
            resetNcPumpShadows();
            queueMicrotask(softRefreshLists);
          }
        }
        if (data.type === "dev-count-verify") {
          const nextOn = data.enabled === true;
          const wasOn = devCountVerifyOn;
          devCountVerifyOn = nextOn;
          if (nextOn && !wasOn) flushGmgnDevCreatedVerify();
        }
        if (data.type === "vault-hide-prefs") {
          const was = anyFilterEnabled();
          applyVaultHideObject(data.prefs || {});
          try {
            const payload = JSON.stringify({
              enabled: vaultHidePrefs.enabled === true,
              hideTaxVault: vaultHidePrefs.hideTaxVault === true,
              hideStockVault: vaultHidePrefs.hideStockVault === true,
              hideGenius: vaultHidePrefs.hideGenius === true,
              keepPureTaxVault: vaultHidePrefs.keepPureTaxVault === true,
              hideVaultToWallet: vaultHidePrefs.hideVaultToWallet === true
            });
            document.documentElement?.setAttribute(VAULT_HIDE_ATTR, payload);
            localStorage.setItem(VAULT_HIDE_LS_KEY, payload);
          } catch (_a3) {
            // ignore
          }
          if (typeof ensureTaxRecvRuntime === "function") {
            ensureTaxRecvRuntime(anyFilterEnabled() ? "vault-on" : "vault-off");
          }
          if (anyFilterEnabled() && (!was || data.refresh === true)) {
            resetNcPumpShadows();
            queueMicrotask(softRefreshLists);
          }
        }
        if (data.type === "tax-recv-refresh" || data.type === "list-filter-refresh") {
          resetNcPumpShadows();
          queueMicrotask(softRefreshLists);
        }
      } catch (_e) {
        // ignore
      }
    });
  } catch (_e) {
    // ignore
  }

  function syncGmgnShareWorkerMode() {
    try {
      // 统一走 GMGN 默认 SharedWorker。若旧版插件写过 disableShareWorker，清掉。
      if (localStorage.getItem(OWNED_DISABLE_SW) === "1") {
        localStorage.removeItem("disableShareWorker");
        localStorage.removeItem(OWNED_DISABLE_SW);
      }
    } catch (_e) {
      // ignore
    }
  }

  /**
   * 仅屏蔽开启时安装网络过滤钩子（幂等）。
   * 关闭后 content 会 reload，下一跳不会进入此函数。
   */
  function installTaxRecvNetworkHooks() {
    if (
      window.__flapFeeTaxRecvNetHooks === HOOK_VER &&
      (!taxRecvWantMainThreadHooks ||
        window.__flapFeeTaxRecvMainThread === HOOK_VER ||
        gmgnLiveTransport === "shared-worker")
    ) {
      return;
    }
    if (window.__flapFeeTaxRecvNetHooks !== HOOK_VER) {
      window.__flapFeeTaxRecvNetHooks = HOOK_VER;
    }
    try {
      window.__flapFeeTaxRecvNetHooksAt = Date.now();
    } catch (_t) {
      // ignore
    }
    // 清掉历史 keepPool session 残留；内存池由本版 10min/40 卡逻辑管理
    try {
      sessionStorage.removeItem("flapFeeInfo.taxKeepPool.v1");
    } catch (_ss) {
      // ignore
    }
    try {
      ncKeepPool.clear();
    } catch (_clr) {
      // ignore
    }
    try {
      uninstallMainThreadProtoTap();
    } catch (_mt) {
      // ignore
    }

    // ============================================================
    // MessagePort：只绑 SharedWorker port，不改原型
    // 源码: new SharedWorker(...gmgn.js); this.port.onmessage = this.onMessage
    // 只包原型 setter，不依赖 SharedWorker 构造时机；非 token 帧零深 walk
    // ============================================================
    const portFnWrapMap = new WeakMap();

    function wrapPortMessageFn(fn, channel) {
      if (typeof fn !== "function") return fn;
      let wrapped = portFnWrapMap.get(fn);
      if (wrapped) return wrapped;
      wrapped = function flapFeePortOm(ev) {
        try {
          if (ev && ev.data != null) tapHostFeePortData(ev.data);
        } catch (_hft) {
          // ignore
        }
        try {
          if (!prefsOn() || !ev || ev.data == null) {
            return fn.apply(this, arguments);
          }
          // SharedWorker 可能推 string(JSON) 或 object
          if (typeof ev.data === "string") {
            const next = filterLiveText(ev.data, channel || "port-str");
            if (next !== ev.data) {
              if (patchEventData(ev, next)) return fn.apply(this, arguments);
              try {
                return fn.call(this, { data: next, type: "message" });
              } catch (_s) {
                // fallthrough
              }
            }
          } else if (typeof ev.data === "object") {
            const r = filterLiveObject(ev.data, channel || "port");
            if (r.drop) return undefined;
            if (r.changed && r.data !== ev.data) {
              if (!patchEventData(ev, r.data)) {
                try {
                  return fn.call(this, { data: r.data, type: "message" });
                } catch (_d) {
                  // fallthrough
                }
              }
            }
          }
        } catch (_fe) {
          // ignore — 原样交给业务
        }
        return fn.apply(this, arguments);
      };
      portFnWrapMap.set(fn, wrapped);
      return wrapped;
    }

    function bindTaxRecvPort(port) {
      if (!port || port.__flapFeeTaxRecvBound === HOOK_VER) return;
      port.__flapFeeTaxRecvBound = HOOK_VER;
      const desc = NativeMessagePortOnmessage;
      try {
        if (desc && typeof desc.set === "function") {
          Object.defineProperty(port, "onmessage", {
            configurable: true,
            enumerable: true,
            get: function () {
              return this.__flapFeePortOmUser || null;
            },
            set: function (fn) {
              this.__flapFeePortOmUser = fn;
              if (typeof fn !== "function") {
                try {
                  desc.set.call(this, fn);
                } catch (_e) {
                  // ignore
                }
                return;
              }
              try {
                desc.set.call(this, wrapPortMessageFn(fn, "sw-om"));
              } catch (_e2) {
                try {
                  desc.set.call(this, fn);
                } catch (_e3) {
                  // ignore
                }
              }
            }
          });
        }
      } catch (_om) {
        // ignore
      }
      try {
        const add = port.addEventListener.bind(port);
        const rm = port.removeEventListener.bind(port);
        port.addEventListener = function (type, listener, opt) {
          if (type === "message" && typeof listener === "function") {
            return add.call(this, type, wrapPortMessageFn(listener, "sw-add"), opt);
          }
          return add.call(this, type, listener, opt);
        };
        port.removeEventListener = function (type, listener, opt) {
          if (type === "message" && typeof listener === "function") {
            const w = portFnWrapMap.get(listener);
            if (w) return rm.call(this, type, w, opt);
          }
          return rm.call(this, type, listener, opt);
        };
      } catch (_add) {
        // ignore
      }
    }

    // SharedWorker：只绑 gmgn/portal-ws 这一条 port，不改 MessagePort 原型。
    const TaxRecvBaseSharedWorker = getBaseSharedWorker();
    if (typeof TaxRecvBaseSharedWorker === "function") {
      function FlapSharedWorker(scriptURL, options) {
        const sw =
          options !== undefined
            ? new TaxRecvBaseSharedWorker(scriptURL, options)
            : new TaxRecvBaseSharedWorker(scriptURL);
        try {
          const u = String(scriptURL || "");
          if (sharedWorkerUrlLooksUseful(u)) {
            const list = (window.__flapFeeWorkersCreated =
              window.__flapFeeWorkersCreated || []);
            list.push({ u: u.slice(0, 160), kind: "shared", ver: HOOK_VER });
            if (list.length > 20) list.shift();
            if (/gmgn/i.test(u)) noteGmgnTransport("shared-worker");
            if (/sharedSocketWorker|portal-ws/i.test(u)) {
              noteDebotTransport("shared-worker");
            }
            try {
              if (sw.port) {
                sw.port.__flapFeeGmgnPort = HOOK_VER;
                bindTaxRecvPort(sw.port);
              }
            } catch (_p) {
              // ignore
            }
          }
        } catch (_e) {
          // ignore
        }
        return sw;
      }
      try {
        FlapSharedWorker.prototype = TaxRecvBaseSharedWorker.prototype;
        Object.setPrototypeOf(FlapSharedWorker, TaxRecvBaseSharedWorker);
      } catch (_p) {
        // ignore
      }
      FlapSharedWorker.__flapFeeTaxRecv = HOOK_VER;
      try {
        window.SharedWorker = FlapSharedWorker;
      } catch (_e) {
        // ignore
      }
    }

    // ============================================================
    // WebSocket
    //   Debot: portal-ws / sgws · Engine.IO 42
    //   GMGN:  ws.gmgn.ai / ws.wenmoon.cc · 纯 JSON
    //          （localStorage.disableShareWorker=true 时走主线程，不 new SharedWorker）
    // ============================================================
    function textMightBeTaxFeed(text) {
      return (
        text.indexOf("founder_pct") !== -1 ||
        text.indexOf("tax_allocation") !== -1 ||
        text.indexOf("launchpad_extra") !== -1 ||
        text.indexOf("launchpadExtra") !== -1 ||
        text.indexOf('"s_tal"') !== -1 ||
        text.indexOf("s_tal") !== -1 ||
        text.indexOf("marketing") !== -1 ||
        text.indexOf("trenches_delta") !== -1 ||
        text.indexOf("trenches_update") !== -1 ||
        text.indexOf("meme:new") !== -1 ||
        text.indexOf("meme:update") !== -1 ||
        text.indexOf("socket-event") !== -1 ||
        text.indexOf("pumpRank") !== -1 ||
        text.indexOf("newCreations") !== -1
      );
    }

    const NativeJSONParse =
      (JSON.parse && JSON.parse.__flapFeeNative) || JSON.parse.bind(JSON);

    function filterParsedFeed(parsed, channel, prefix) {
      if (!parsed || typeof parsed !== "object") return null;
      if (unwrapDebotPortalPort(parsed)) {
        const r = filterLiveObject(parsed, channel || "port");
        if (r.drop) return (prefix || "") + JSON.stringify({ type: "socket-event", kind: parsed.kind, event: "noop", args: [] });
        if (r.changed) return (prefix || "") + JSON.stringify(r.data || parsed);
        return null;
      }
      // delta 不依赖 quickMight — 直接专用过滤
      const isDelta =
        parsed.channel === "trenches_delta" ||
        parsed.channel === "trenches_update" ||
        (parsed.data && Array.isArray(parsed.data.t));
      // Debot Socket.IO: ["meme:new", { action, token }]
      const isDebotSock =
        Array.isArray(parsed) &&
        parsed.length >= 2 &&
        typeof parsed[0] === "string" &&
        /meme:|token:|rank/i.test(parsed[0]);
      const pumpRemovedEarly = filterPumpRankEnvelopeInPlace(parsed);
      if (pumpRemovedEarly > 0) {
        noteFilter({
          channel: channel || "ws",
          removed: pumpRemovedEarly,
          thr: taxRecvPrefs.thresholdPct,
          shape: "pumpRank"
        });
        return (prefix || "") + JSON.stringify(parsed);
      }
      if (
        !isDelta &&
        !isDebotSock &&
        !payloadLooksLikeTokenFeed(parsed) &&
        !quickMightBeTokenFeed(parsed)
      ) {
        return null;
      }
      try {
        const clone = NATIVE_JSON_PARSE(JSON.stringify(parsed));
        let removed = 0;
        let shape = "feed";
        let padded = 0;
        if (isDelta) {
          removed = filterGmgnTrenchesDeltaInPlace(clone);
          if (removed > 0) shape = "delta";
        }
        if (removed <= 0 && (isDebotSock || Array.isArray(clone))) {
          removed = neutralizeDebotUpsertMessages(clone);
          if (removed > 0) shape = "debot-upsert";
        }
        if (removed <= 0) {
          removed = filterJsonInPlace(clone, "auto");
          padded =
            (window.__flapFeeNcKeep && Number(window.__flapFeeNcKeep.padded)) || 0;
          if (removed > 0 || padded > 0) {
            scrubGmgnDeltaAddList(clone);
            shape = isDelta ? "delta" : "feed";
          }
        }
        if (removed <= 0 && padded <= 0) return null;
        noteFilter({
          channel: channel || "ws",
          removed,
          padded,
          thr: taxRecvPrefs.thresholdPct,
          shape
        });
        return (prefix || "") + JSON.stringify(clone);
      } catch (_e) {
        return null;
      }
    }

    function filterLiveText(text, channel) {
      if (!prefsOn() || typeof text !== "string" || text.length < 40) return text;
      if (!textMightBeTaxFeed(text)) return text;

      // --- GMGN：纯 JSON 帧（deserializer: JSON.parse）---
      const c0 = text.charAt(0);
      if (c0 === "{" || c0 === "[") {
        try {
          const parsed = NativeJSONParse(text);
          const next = filterParsedFeed(parsed, channel || "ws-gmgn", "");
          return next != null ? next : text;
        } catch (_e) {
          return text;
        }
      }

      // --- Debot：Engine.IO / Socket.IO 事件帧 42... ---
      if (text.charCodeAt(0) !== 52 || text.charCodeAt(1) !== 50) return text;
      try {
        let rest = text.slice(2);
        let prefix = "42";
        if (rest.charAt(0) === "/") {
          const comma = rest.indexOf(",");
          if (comma > 0) {
            prefix = "42" + rest.slice(0, comma + 1);
            rest = rest.slice(comma + 1);
          }
        }
        if (!rest || (rest.charAt(0) !== "[" && rest.charAt(0) !== "{")) return text;
        const parsed = NativeJSONParse(rest);
        const next = filterParsedFeed(parsed, channel || "ws-debot", prefix);
        return next != null ? next : text;
      } catch (_e) {
        return text;
      }
    }

    /**
     * MAIN_THREAD 兜底：SharedWorker 已接通时不要包 JSON.parse / WS 原型。
     */
    if (
      taxRecvWantMainThreadHooks &&
      gmgnLiveTransport !== "shared-worker" &&
      window.__flapFeeTaxRecvMainThread !== HOOK_VER
    ) {
    window.__flapFeeTaxRecvMainThread = HOOK_VER;
    try {
      if (JSON.parse.__flapFeeTaxRecv !== HOOK_VER) {
        const wrappedParse = function flapFeeJsonParse(text, reviver) {
          if (typeof text !== "string" || text.length < 40) {
            return NativeJSONParse(text, reviver);
          }
          const mightFilter =
            prefsOn() &&
            (text.charAt(0) === "{" || text.charAt(0) === "[") &&
            (text.indexOf("trenches_delta") !== -1 ||
              text.indexOf("trenches_update") !== -1 ||
              text.indexOf("pumpRank") !== -1 ||
              text.indexOf("newCreations") !== -1 ||
              ((text.indexOf("s_tal") !== -1 || text.indexOf("s_txa") !== -1) &&
                text.indexOf("marketing") !== -1));
          // 这个包装会顶掉 host-fee 的 JSON.parse 钩子，所以宿主数据也要在这里收。
          const wantHost =
            gmgnLiveTransport !== "shared-worker" &&
            text.length < 800000 &&
            textMightBeHostFeeFeed(text);
          const ingestHost = (o) => {
            if (!wantHost || !o || typeof o !== "object") return;
            scheduleHostFeeIngest(() => {
              try {
                collectHostFeesFromJson(o);
              } catch (_hf) {
                // ignore
              }
            });
          };
          if (!mightFilter) {
            const plain = NativeJSONParse(text, reviver);
            ingestHost(plain);
            return plain;
          }
          try {
            const obj = NativeJSONParse(text);
            if (!obj || typeof obj !== "object") {
              return NativeJSONParse(text, reviver);
            }
            ingestHost(obj);
            let pumpRemoved = 0;
            try {
              pumpRemoved = filterPumpRankEnvelopeInPlace(obj);
            } catch (_pr) {
              pumpRemoved = 0;
            }
            if (pumpRemoved > 0) {
              noteFilter({
                channel: "json-parse",
                removed: pumpRemoved,
                thr: taxRecvPrefs.thresholdPct,
                shape: "pumpRank"
              });
              if (reviver !== undefined) {
                return NATIVE_JSON_PARSE(JSON.stringify(obj), reviver);
              }
              return obj;
            }
            let removed = filterGmgnTrenchesDeltaInPlace(obj);
            let padded = 0;
            if (removed <= 0) {
              removed = filterJsonInPlace(obj, "auto");
              padded =
                (window.__flapFeeNcKeep && Number(window.__flapFeeNcKeep.padded)) ||
                0;
              if (removed > 0 || padded > 0) scrubGmgnDeltaAddList(obj);
            }
            if (removed > 0 || padded > 0) {
              noteFilter({
                channel: "json-parse",
                removed,
                padded,
                thr: taxRecvPrefs.thresholdPct,
                shape:
                  obj.channel === "trenches_delta" || obj.channel === "trenches_update"
                    ? "delta"
                    : "feed"
              });
              if (reviver !== undefined) {
                return NATIVE_JSON_PARSE(JSON.stringify(obj), reviver);
              }
              return obj;
            }
            return reviver !== undefined
              ? NATIVE_JSON_PARSE(JSON.stringify(obj), reviver)
              : obj;
          } catch (_fe) {
            return NativeJSONParse(text, reviver);
          }
        };
        wrappedParse.__flapFeeTaxRecv = HOOK_VER;
        wrappedParse.__flapFeeNative = NativeJSONParse;
        JSON.parse = wrappedParse;
      }
    } catch (_jp) {
      // ignore
    }

    try {
      const respProto = Response.prototype;
      if (typeof respProto.json === "function" && respProto.json.__flapFeeTaxRecv !== HOOK_VER) {
        const nativeRespJson = respProto.json;
        const wrappedRespJson = async function flapFeeResponseJson() {
          const data = await nativeRespJson.apply(this, arguments);
          if (!prefsOn() || data == null || typeof data !== "object") return data;
          try {
            const pump = filterPumpRankEnvelopeInPlace(data);
            let removed = pump;
            if (removed <= 0) removed = filterGmgnTrenchesDeltaInPlace(data);
            if (removed <= 0) {
              removed = filterJsonInPlace(data, "auto");
              const padded =
                (window.__flapFeeNcKeep && Number(window.__flapFeeNcKeep.padded)) ||
                0;
              if (removed > 0 || padded > 0) scrubGmgnDeltaAddList(data);
            }
            if (removed > 0) {
              noteFilter({
                channel: "response-json",
                removed,
                thr: taxRecvPrefs.thresholdPct,
                shape: pump > 0 ? "pumpRank" : "feed"
              });
            }
          } catch (_rj) {
            // ignore
          }
          return data;
        };
        wrappedRespJson.__flapFeeTaxRecv = HOOK_VER;
        respProto.json = wrappedRespJson;
      }
    } catch (_respJson) {
      // ignore
    }

    if (typeof NativeWebSocket === "function") {
      const nativeWsOm = Object.getOwnPropertyDescriptor(
        NativeWebSocket.prototype,
        "onmessage"
      );

      function wrapWsFn(fn, channel) {
        if (typeof fn !== "function") return fn;
        if (fn.__flapFeeWsWrap === HOOK_VER) return fn;
        const wrapped = function (ev) {
          try {
            if (ev && ev.data != null) tapHostFeePortData(ev.data);
          } catch (_hft) {
            // ignore
          }
          try {
            if (prefsOn() && ev && typeof ev.data === "string") {
              const next = filterLiveText(ev.data, channel);
              if (next !== ev.data) {
                return deliverWsMessage.call(this, fn, ev, next);
              }
            } else if (prefsOn() && ev && ev.data && typeof ev.data === "object") {
              const r = filterLiveObject(ev.data, channel || "ws-obj");
              if (r.drop) return undefined;
              if (r.changed && r.data !== ev.data) {
                return deliverWsMessage.call(this, fn, ev, r.data);
              }
            }
          } catch (_e) {
            // ignore
          }
          return fn.apply(this, arguments);
        };
        wrapped.__flapFeeWsWrap = HOOK_VER;
        return wrapped;
      }

      function FlapWebSocket(url, protocols) {
        const ws =
          protocols !== undefined
            ? new NativeWebSocket(url, protocols)
            : new NativeWebSocket(url);
        try {
          if (isGmgnTrenchPageWsUrl(url)) noteGmgnTransport("main-thread-ws");
        } catch (_mtw) {
          // ignore
        }
        try {
          const hook = shouldHookWsUrl(url);
          ws.__flapFeeFilterWs = hook ? 1 : 0;
          ws.__flapFeeWsChannel = /sgws/i.test(String(url || ""))
            ? "ws-sgws"
            : "ws-portal";
        } catch (_e) {
          // ignore
        }
        return ws;
      }
      try {
        FlapWebSocket.prototype = NativeWebSocket.prototype;
        Object.setPrototypeOf(FlapWebSocket, NativeWebSocket);
        FlapWebSocket.CONNECTING = NativeWebSocket.CONNECTING;
        FlapWebSocket.OPEN = NativeWebSocket.OPEN;
        FlapWebSocket.CLOSING = NativeWebSocket.CLOSING;
        FlapWebSocket.CLOSED = NativeWebSocket.CLOSED;
      } catch (_p) {
        // ignore
      }
      FlapWebSocket.__flapFeeTaxRecv = HOOK_VER;

      // 主线程钩子可能因降级 / SPA 再装一次：原型只包一层，否则 onmessage getter 拿到的是包装函数。
      const wsProtoDone = NativeWebSocket.prototype.__flapFeeTaxRecvWsProto === HOOK_VER;
      try {
        if (!wsProtoDone) NativeWebSocket.prototype.__flapFeeTaxRecvWsProto = HOOK_VER;
      } catch (_mark) {
        // ignore
      }

      if (!wsProtoDone && nativeWsOm && typeof nativeWsOm.set === "function") {
        try {
          Object.defineProperty(NativeWebSocket.prototype, "onmessage", {
            configurable: true,
            enumerable: true,
            get: function () {
              return this.__flapFeeWsOmUser || null;
            },
            set: function (fn) {
              this.__flapFeeWsOmUser = fn;
              if (!this.__flapFeeFilterWs || typeof fn !== "function") {
                nativeWsOm.set.call(this, fn);
                return;
              }
              nativeWsOm.set.call(
                this,
                wrapWsFn(fn, this.__flapFeeWsChannel || "ws")
              );
            }
          });
        } catch (_e) {
          // ignore
        }
      }

      try {
        const nativeAdd = NativeWebSocket.prototype.addEventListener;
        if (!wsProtoDone && typeof nativeAdd === "function") {
          NativeWebSocket.prototype.addEventListener = function (type, fn, opt) {
            if (
              type === "message" &&
              this.__flapFeeFilterWs &&
              typeof fn === "function"
            ) {
              return nativeAdd.call(
                this,
                type,
                wrapWsFn(fn, this.__flapFeeWsChannel || "ws"),
                opt
              );
            }
            return nativeAdd.call(this, type, fn, opt);
          };
        }
      } catch (_e) {
        // ignore
      }

      try {
        window.WebSocket = FlapWebSocket;
      } catch (_e) {
        // ignore
      }
    }
    }

    // ============================================================
    // HTTP XHR / fetch
    // ============================================================
    try {
      const origFetch = window.fetch;
      if (typeof origFetch === "function" && origFetch.__flapFeeTaxRecv !== HOOK_VER) {
        const wrapped = function flapFeeFetch() {
          const args = arguments;
          const input = args[0];
          const init = args[1];
          let url = "";
          let reqBody = "";
          try {
            if (typeof input === "string") url = input;
            else if (input && typeof input.url === "string") url = input.url;
          } catch (_e) {
            url = "";
          }
          try {
            if (init && init.body != null && typeof init.body === "string") {
              reqBody = init.body;
            } else if (input && typeof input === "object" && typeof input.clone === "function") {
              // Request 对象 body 不便同步读；依赖 URL / 响应兜底
              reqBody = "";
            }
          } catch (_b) {
            reqBody = "";
          }
          const kind = urlLooksUseful(url);
          if (kind === "debot") rememberDebotUrl(url, reqBody);
          // 不改写请求体（保留 GMGN 原生筛选/limit）
          if (kind === "gmgn") {
            rememberGmgnTrenchRequest(reqBody);
            try {
              lastGmgnTrench = {
                url,
                body: reqBody || lastGmgnTrench?.body || "{}",
                method: "POST"
              };
            } catch (_e) {
              // ignore
            }
          }
          const p = origFetch.apply(this, args);
          if (!kind || !p || typeof p.then !== "function") return p;
          return p.then(async (res) => {
            try {
              if (!res || !res.ok || typeof res.clone !== "function") return res;
              const text = await res.clone().text();
              collectHostFeesFromHttp(url, text);
              const next = processBody(url, text, reqBody);
              if (next == null) return res;
              return new Response(next, {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers
              });
            } catch (_e) {
              return res;
            }
          });
        };
        wrapped.__flapFeeTaxRecv = HOOK_VER;
        window.fetch = wrapped;
      }
    } catch (_e) {
      // ignore
    }

    try {
      const XO = XMLHttpRequest.prototype.open;
      const XS = XMLHttpRequest.prototype.send;
      if (XS.__flapFeeTaxRecv !== HOOK_VER) {
        const rtDesc = Object.getOwnPropertyDescriptor(
          XMLHttpRequest.prototype,
          "responseText"
        );
        const respDesc = Object.getOwnPropertyDescriptor(
          XMLHttpRequest.prototype,
          "response"
        );
        const rawText = (xhr) => {
          try {
            if (rtDesc && typeof rtDesc.get === "function") return rtDesc.get.call(xhr);
          } catch (_e) {
            // ignore
          }
          return "";
        };
        const cacheKey = () => {
          const suf = (suffixHidePrefs.rules || [])
            .filter((r) => r && r.enabled !== false && r.suffix)
            .map((r) => r.suffix)
            .join(",");
          const allow = (taxRecvPrefs.allow || [])
            .filter((r) => r && r.enabled !== false && r.address)
            .map((r) => r.address)
            .join(",");
          return `${taxRecvEnabled ? 1 : 0}:${taxRecvPrefs.thresholdPct}:a${allow}|s${
            suffixHideEnabled ? 1 : 0
          }:${suf}|v${vaultHideEnabled ? 1 : 0}:${
            vaultHidePrefs.hideTaxVault ? 1 : 0
          }:${vaultHidePrefs.hideStockVault ? 1 : 0}:${vaultHidePrefs.keepPureTaxVault ? 1 : 0}:${
            vaultHidePrefs.hideVaultToWallet ? 1 : 0
          }`;
        };

        const filteredText = (xhr) => {
          try {
            const u = xhr.__flapFeeUrl || "";
            if (!urlLooksUseful(u) || xhr.readyState < 4) return null;
            const key = cacheKey();
            if (xhr.__flapFeeFilteredText != null && xhr.__flapFeeFilterKey === key) {
              return xhr.__flapFeeFilteredText;
            }
            const raw = rawText(xhr);
            if (typeof raw !== "string" || raw.length < 2) return null;
            const next = processBody(u, raw, xhr.__flapFeeBody || "");
            xhr.__flapFeeFilterKey = key;
            xhr.__flapFeeFilteredText = next != null ? next : raw;
            xhr.__flapFeeDidFilter = next != null;
            return xhr.__flapFeeFilteredText;
          } catch (_e) {
            return null;
          }
        };

        if (rtDesc && rtDesc.configurable !== false) {
          Object.defineProperty(XMLHttpRequest.prototype, "responseText", {
            configurable: true,
            enumerable: rtDesc.enumerable,
            get: function () {
              const f = filteredText(this);
              if (f != null) return f;
              return rawText(this);
            }
          });
        }
        if (respDesc && respDesc.configurable !== false) {
          Object.defineProperty(XMLHttpRequest.prototype, "response", {
            configurable: true,
            enumerable: respDesc.enumerable,
            get: function () {
              let rt = "";
              try {
                rt = this.responseType || "";
              } catch (_e) {
                rt = "";
              }
              if (rt === "json") {
                const f = filteredText(this);
                if (f != null) {
                  try {
                    return NATIVE_JSON_PARSE(f);
                  } catch (_p) {
                    // fallthrough
                  }
                }
                try {
                  return respDesc.get.call(this);
                } catch (_e2) {
                  return null;
                }
              }
              if (rt && rt !== "" && rt !== "text") {
                try {
                  return respDesc.get.call(this);
                } catch (_e3) {
                  return null;
                }
              }
              const f = filteredText(this);
              if (f != null) return f;
              try {
                return respDesc.get.call(this);
              } catch (_e4) {
                return rawText(this);
              }
            }
          });
        }

        XMLHttpRequest.prototype.open = function (method, url) {
          try {
            this.__flapFeeUrl = url != null ? String(url) : "";
            this.__flapFeeMethod = method != null ? String(method) : "GET";
            this.__flapFeeBody = "";
            this.__flapFeeFilteredText = null;
            this.__flapFeeFilterKey = "";
            this.__flapFeeDidFilter = false;
          } catch (_e) {
            this.__flapFeeUrl = "";
          }
          return XO.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function (body) {
          try {
            const u = this.__flapFeeUrl || "";
            const bodyStr = typeof body === "string" ? body : "";
            try {
              this.__flapFeeBody = bodyStr;
            } catch (_bb) {
              // ignore
            }
            const kind = urlLooksUseful(u);
            if (kind === "gmgn") {
              rememberGmgnTrenchRequest(bodyStr);
              // 原样记录，不改 body
              lastGmgnTrench = {
                url: u,
                body: bodyStr || lastGmgnTrench?.body || "{}",
                method: this.__flapFeeMethod || "POST"
              };
            }
            if (kind === "debot") rememberDebotUrl(u, bodyStr);
            const xhr = this;
            xhr.addEventListener("loadend", function () {
              try {
                const u = xhr.__flapFeeUrl || "";
                if (hostFeeUrlLooksUseful(u)) {
                  let text = "";
                  try {
                    text = rawText(xhr);
                  } catch (_rt) {
                    text = "";
                  }
                  if (text && text.length >= 40) {
                    scheduleHostFeeIngest(() => collectHostFeesFromHttp(u, text));
                  }
                }
                if (urlLooksUseful(u)) void xhr.responseText;
              } catch (_e) {
                // ignore
              }
            });
          } catch (_e) {
            // ignore
          }
          return XS.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send.__flapFeeTaxRecv = HOOK_VER;
      }
    } catch (_e) {
      // ignore
    }
  }

  function ensureTaxRecvRuntime(reason) {
    syncGmgnShareWorkerMode();
    // 主线程模式：宿主数据钩子与过滤无关，SPA 从非税币页切进来也要补上（过滤关着时下面会 return）。
    if (gmgnLiveTransport === "main-thread" && isFeePageContext()) {
      try {
        ensureJsonParseHostFeeHook();
      } catch (_hostJp) {
        // ignore
      }
    }
    if (!anyFilterEnabled() || !isFeePageContext()) {
      try {
        unwrapJsonParseTaxRecvHook();
      } catch (_un) {
        // ignore
      }
      // 拆了就清标记，之后切回税币页 / 再开过滤能重新装。
      try {
        window.__flapFeeTaxRecvMainThread = 0;
      } catch (_mtf) {
        // ignore
      }
      if (gmgnLiveTransport === "main-thread" && isFeePageContext()) {
        try {
          ensureJsonParseHostFeeHook();
        } catch (_hostJp2) {
          // ignore
        }
      }
      return;
    }
    try {
      installTaxRecvNetworkHooks();
    } catch (_inst) {
      try {
        window.__flapFeeTaxRecvNetHooksErr = String(
          (_inst && _inst.message) || _inst
        );
      } catch (_e) {
        // ignore
      }
    }
    if (gmgnLiveTransport === "shared-worker") return;
    if (taxRecvMainThreadTimer) return;
    taxRecvMainThreadTimer = window.setTimeout(() => {
      taxRecvMainThreadTimer = 0;
      if (gmgnLiveTransport === "shared-worker") return;
      if (!anyFilterEnabled() || !isFeePageContext()) return;
      taxRecvWantMainThreadHooks = true;
      try {
        installTaxRecvNetworkHooks();
      } catch (_mt) {
        // ignore
      }
    }, 1800);
  }

  function gmgnLikelyMainThread() {
    try {
      if (localStorage.getItem("disableShareWorker") === "true") return true;
    } catch (_ls) {
      // ignore
    }
    try {
      const ua = String(navigator.userAgent || "");
      if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS|HuaweiBrowser/i.test(ua)) {
        return true;
      }
    } catch (_ua) {
      // ignore
    }
    if (typeof SharedWorker !== "function") return true;
    return false;
  }

  function unwrapJsonParseTaxRecvHook() {
    try {
      const cur = JSON.parse;
      if (cur && cur.__flapFeeTaxRecv && cur.__flapFeeNative) {
        JSON.parse = cur.__flapFeeNative;
      }
    } catch (_un) {
      // ignore
    }
  }

  function unwrapJsonParseHostFeeHook() {
    try {
      const cur = JSON.parse;
      if (
        cur &&
        cur.__flapFeeHostFee &&
        cur.__flapFeeNative &&
        !cur.__flapFeeTaxRecv
      ) {
        JSON.parse = cur.__flapFeeNative;
      }
    } catch (_un) {
      // ignore
    }
  }

  function ensureJsonParseHostFeeHook() {
    if (gmgnLiveTransport === "shared-worker") return;
    try {
      if (JSON.parse.__flapFeeHostFee || JSON.parse.__flapFeeTaxRecv) return;
    } catch (_has) {
      return;
    }
    const NativeJSONParse =
      (JSON.parse && JSON.parse.__flapFeeNative) || JSON.parse.bind(JSON);
    try {
      const wrappedParse = function flapFeeHostJsonParse(text, reviver) {
        if (
          typeof text !== "string" ||
          text.length < 40 ||
          text.length >= 800000 ||
          !textMightBeHostFeeFeed(text)
        ) {
          return NativeJSONParse(text, reviver);
        }
        const obj = NativeJSONParse(text, reviver);
        if (obj && typeof obj === "object") {
          scheduleHostFeeIngest(() => {
            try {
              collectHostFeesFromJson(obj);
            } catch (_hf) {
              // ignore
            }
          });
        }
        return obj;
      };
      wrappedParse.__flapFeeHostFee = HOOK_VER;
      wrappedParse.__flapFeeNative = NativeJSONParse;
      JSON.parse = wrappedParse;
    } catch (_jp) {
      // ignore
    }
  }

  function scheduleMainThreadJsonParseFallback() {
    if (jsonParseHookTimer || gmgnLiveTransport === "shared-worker") return;
    if (gmgnLikelyMainThread()) {
      noteGmgnTransport("main-thread-ua");
      return;
    }
    jsonParseHookTimer = window.setTimeout(() => {
      jsonParseHookTimer = 0;
      if (gmgnLiveTransport === "shared-worker") return;
      // GMGN 的 SharedWorker 脚本已加载、却没经过我们的构造器：page-hook 注入晚于 Worker 创建
      // （扩展多 / 机器慢时的兜底注入）。port 绑不上，只剩 fiber 兜底。只留诊断标记，便于用户反馈时排查。
      try {
        const swLoaded = performance
          .getEntriesByType("resource")
          .some((e) => /\/workers\/gmgn/i.test(String(e.name || "")));
        if (swLoaded) {
          window.__flapFeeGmgnSwUnbound = Date.now();
          document.documentElement?.setAttribute("data-flap-gmgn-sw-unbound", "1");
          // 列表数据在 Worker 里，页面 JSON.parse 收不到，不装无用的主线程钩子。
          return;
        }
      } catch (_sw) {
        // ignore
      }
      noteGmgnTransport("main-thread-timeout");
    }, 1800);
  }

  /**
   * BSC / GMGN Robinhood 页安装：s_tal host-fee（Robinhood pons v2 不打 /modes）。
   * SharedWorker 页：Port + 列表 HTTP。MAIN_THREAD 才补 JSON.parse。
   */
  function installHostFeeNetworkHooks() {
    if (window.__flapFeeHostFeeHooks === HOOK_VER) return;
    if (!isFeePageContext()) return;
    window.__flapFeeHostFeeHooks = HOOK_VER;
    try {
      document.documentElement?.setAttribute("data-flap-host-fee-ver", String(HOOK_VER));
    } catch (_attr) {
      // ignore
    }
    try {
      const origFetch = window.fetch;
      if (typeof origFetch === "function" && !origFetch.__flapFeeHostFee) {
        const wrappedFetch = function flapFeeHostFetch() {
          const args = arguments;
          const input = args[0];
          let url = "";
          try {
            if (typeof input === "string") url = input;
            else if (input && typeof input.url === "string") url = input.url;
          } catch (_u) {
            url = "";
          }
          const p = origFetch.apply(this, args);
          const u = String(url || "");
          const wantHost = hostFeeUrlLooksUseful(u);
          const wantSearch = searchOverlayUrlLooksUseful(u);
          if (!p || typeof p.then !== "function" || (!wantHost && !wantSearch)) {
            return p;
          }
          return p.then(async (res) => {
            try {
              if (res && res.ok && typeof res.clone === "function") {
                const text = await res.clone().text();
                if (wantHost) {
                  scheduleHostFeeIngest(() => collectHostFeesFromHttp(url, text));
                }
                if (wantSearch) collectSearchOverlayTokensFromHttp(url, text);
              }
            } catch (_e) {
              // ignore
            }
            return res;
          });
        };
        wrappedFetch.__flapFeeHostFee = HOOK_VER;
        window.fetch = wrappedFetch;
      }
    } catch (_f) {
      // ignore
    }
    try {
      installHostFeeXhrTap();
    } catch (_xt) {
      // ignore
    }
    try {
      installHostFeeWebSocketTap();
    } catch (_wt) {
      // ignore
    }
    try {
      installHostFeePortTap();
    } catch (_pt) {
      // ignore
    }
    try {
      scheduleMainThreadJsonParseFallback();
    } catch (_fb) {
      // ignore
    }
  }

  // ---------- GMGN K 线：跳到创建时刻 / 回到当前 ----------
  // 只换周期、摆视口，不改 K 线取数，也不往序列里塞柱。序列右端始终是「现在」：
  // 往左的历史由图表自己翻页，实时柱接在末尾，向右拖也交给图表。
  const gmgnChartCreatedAt = new Map();
  const gmgnChartJumpStart = new Map();
  let gmgnChartViewMemory = null;
  let gmgnChartJumpGen = 0;
  let gmgnChartJumpWhenReady = false;
  let gmgnChartJumpBusy = false;
  let gmgnChartLandedRes = "";
  let gmgnChartJumpCa = "";
  let gmgnChartJumpFrame = "";
  let gmgnChartLastClick = 0;

  function gmgnNormalizeTokenId(raw) {
    const text = String(raw || "").trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(text)) return text.toLowerCase();
    if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(text)) return text;
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) return text;
    return "";
  }

  function gmgnChartTimeSec(value) {
    let ts = Number(value);
    if (!Number.isFinite(ts)) return 0;
    if (ts > 1e12) ts = Math.floor(ts / 1000);
    if (ts < 1500000000) return 0;
    if (ts > Math.floor(Date.now() / 1000) + 86400) return 0;
    return ts;
  }

  function noteGmgnChartCreatedAt(row) {
    if (!row || typeof row !== "object") return;
    const addr = gmgnNormalizeTokenId(
      row.address || row.token_address || row.tokenAddress || row.ca || ""
    );
    // mutil_window_token_info 用 pool / creation_timestamp；token_full_info（GMGN K 线 2026-12 起）用
    // main_pool / create_timestamp。
    const rawPool = row.pool || row.main_pool;
    const pool = rawPool && typeof rawPool === "object" ? rawPool : null;
    const times = [
      gmgnChartTimeSec(row.creation_timestamp),
      gmgnChartTimeSec(row.created_timestamp),
      gmgnChartTimeSec(row.create_timestamp),
      gmgnChartTimeSec(row.open_timestamp),
      gmgnChartTimeSec(row.migrated_timestamp),
      pool ? gmgnChartTimeSec(pool.open_timestamp) : 0,
      pool ? gmgnChartTimeSec(pool.creation_timestamp) : 0,
      pool ? gmgnChartTimeSec(pool.create_timestamp) : 0
    ].filter((item) => item > 0);
    const birthMarks = [
      gmgnChartTimeSec(row.creation_timestamp),
      gmgnChartTimeSec(row.created_timestamp),
      gmgnChartTimeSec(row.create_timestamp)
    ].filter((item) => item > 0);
    // 跳转起点用创建时间，周期也按创建到现在的根数选。落点再取那之后的第一根 K 线，不跳到几天后的迁移大涨。
    const ageTs = times.length ? Math.max.apply(null, times) : 0;
    const startTs = birthMarks.length
      ? Math.min.apply(null, birthMarks)
      : (times.length ? Math.min.apply(null, times) : 0);
    if (!addr || !ageTs) return;
    const known = gmgnChartCreatedAt.get(addr) === ageTs && gmgnChartJumpStart.get(addr) === startTs;
    gmgnChartCreatedAt.set(addr, ageTs);
    if (startTs) gmgnChartJumpStart.set(addr, startTs);
    if (gmgnChartJumpWhenReady && addr === gmgnTokenIdFromLocation()) {
      gmgnChartJumpWhenReady = false;
      setTimeout(() => {
        try {
          gmgnChartJumpToCreation();
        } catch (_jump) {
          // ignore
        }
      }, 0);
    }
    if (known) return;
    if (gmgnChartCreatedAt.size > 80) {
      const keep = gmgnTokenIdFromLocation();
      for (const key of gmgnChartCreatedAt.keys()) {
        if (key === keep) continue;
        gmgnChartCreatedAt.delete(key);
        gmgnChartJumpStart.delete(key);
        if (gmgnChartCreatedAt.size <= 60) break;
      }
    }
  }

  function gmgnChartBirthAt() {
    const id = gmgnTokenIdFromLocation();
    return gmgnChartJumpStart.get(id) || gmgnChartCreatedAt.get(id) || 0;
  }

  function chartJumpHostKind() {
    const host = String(location.hostname || "").toLowerCase();
    if (/(^|\.)gmgn\.ai$/.test(host)) return "gmgn";
    if (host.endsWith("debot.ai") || host.endsWith("gungnir.bot")) return "debot";
    return "";
  }

  function gmgnTokenIdFromLocation() {
    // GMGN：/{chain}/token/{ca}；Debot / Gungnir：/token/{chain}/{ca}
    const debot = chartJumpHostKind() === "debot";
    const match = debot
      ? location.pathname.match(/\/token\/[^/?#]+\/([^/?#]+)/)
      : location.pathname.match(/\/token\/([^/?#]+)/);
    if (!match) return "";
    let segment = match[1];
    try {
      segment = decodeURIComponent(segment);
    } catch (_dec) {
      // ignore
    }
    const parts = segment.split("_");
    return gmgnNormalizeTokenId(debot ? parts[parts.length - 1] : parts[0]);
  }

  function gmgnTradingViewFrame() {
    const iframe = document.querySelector('iframe[id^="tradingview"]');
    if (!iframe) return null;
    let cw = null;
    let doc = null;
    try {
      doc = iframe.contentDocument;
      cw = iframe.contentWindow && iframe.contentWindow.chartWidget;
    } catch (_e) {
      return null;
    }
    if (!doc || !cw || typeof cw.setResolution !== "function" || typeof cw.model !== "function") {
      return null;
    }
    return { iframe, doc, cw };
  }

  // 视口超出已加载范围时，图表会自己往左要历史，直到盖住 from 或接口说没有更早的数据。
  function gmgnApplyVisibleRange(cw, from, to) {
    const model = cw.model();
    const series = model && model.mainSeries && model.mainSeries();
    const source = series && series.seriesSource && series.seriesSource();
    const session = cw._chartSession;
    const api = session && session._getChartApi && session._getChartApi();
    if (!source || !session || !api || typeof api.setVisibleTimeRange !== "function") return false;
    if (typeof source.instanceId !== "function" || typeof source.turnaround !== "function") return false;
    api.setVisibleTimeRange(
      session.sessionId(),
      source.instanceId(),
      source.turnaround(),
      from,
      to,
      true,
      {},
      null,
      undefined,
      null
    );
    return true;
  }

  function gmgnResolutionSeconds(res) {
    const text = String(res || "");
    if (text === "1D" || text === "D") return 86400;
    if (text === "1W" || text === "W") return 604800;
    const seconds = /^(\d+)S$/i.exec(text);
    if (seconds) return Number(seconds[1]);
    const hours = /^(\d+)H$/i.exec(text);
    if (hours) return Number(hours[1]) * 3600;
    if (/^\d+$/.test(text)) return Number(text) * 60;
    return 0;
  }

  function gmgnSameResolution(a, b) {
    if (String(a || "") === String(b || "")) return true;
    const left = gmgnResolutionSeconds(a);
    const right = gmgnResolutionSeconds(b);
    return left > 0 && left === right;
  }

  function gmgnChartJumpPrefs() {
    let raw = "";
    try {
      raw = document.documentElement.getAttribute("data-flap-chart-jump") || "";
    } catch (_attr) {
      raw = "";
    }
    if (!raw) return { enabled: true, interval: "follow" };
    const cut = raw.indexOf(":");
    const flag = cut >= 0 ? raw.slice(0, cut) : raw;
    const interval = cut >= 0 ? raw.slice(cut + 1) : "follow";
    return {
      enabled: flag !== "0",
      interval: gmgnResolutionSeconds(interval) > 0 ? interval : "follow"
    };
  }

  function gmgnChartJumpTarget(cw) {
    const prefs = gmgnChartJumpPrefs();
    if (prefs.interval !== "follow" && gmgnResolutionSeconds(prefs.interval) > 0) return prefs.interval;
    // 跟随当前只看这一下点击时图表上的周期，不用上一次跳转记下的周期。
    return gmgnChartResolution(cw) || (gmgnChartViewMemory && gmgnChartViewMemory.resolution) || "1S";
  }

  function gmgnChartFirstBar(cw) {
    try {
      const bars = cw.model().mainSeries().bars();
      const row = bars.valueAt(bars.firstIndex());
      return Array.isArray(row) ? Number(row[0]) : null;
    } catch (_bar) {
      return null;
    }
  }

  function gmgnChartLoading(cw) {
    try {
      return Boolean(cw.model().mainSeries().isLoading());
    } catch (_load) {
      return false;
    }
  }

  function gmgnChartResolution(cw) {
    try {
      return String(cw.getResolution() || "");
    } catch (_res) {
      return "";
    }
  }

  function gmgnChartSeriesStable(cw, res) {
    try {
      const series = cw.model().mainSeries();
      const src = series && series.seriesSource();
      if (!src || typeof src.instanceId !== "function") return false;
      if (res && !gmgnSameResolution(src._resolution, res)) return false;
      if (src._status !== 3) return false;
      if (series.isLoading()) return false;
      if (src.instanceId() == null) return false;
      const bars = series.bars();
      const size = bars && typeof bars.size === "function" ? Number(bars.size()) : 0;
      return size > 0;
    } catch (_stable) {
      return false;
    }
  }

  function gmgnChartBarTime(bars, index) {
    if (!Number.isFinite(index)) return null;
    try {
      const row = bars.valueAt(index);
      return Array.isArray(row) ? Number(row[0]) : null;
    } catch (_row) {
      return null;
    }
  }

  function gmgnCaptureChartView(cw) {
    const view = {
      resolution: gmgnChartResolution(cw),
      spacing: 0,
      atRealtime: true,
      left: null,
      right: null
    };
    try {
      const bars = cw.model().mainSeries().bars();
      const scale = cw.model().timeScale();
      const range = scale.visibleBarsStrictRange();
      const lastIdx = bars.lastIndex();
      const leftIdx = range && range.firstBar();
      const rightIdx = range && range.lastBar();
      view.spacing = Number(scale.barSpacing()) || 0;
      view.left = gmgnChartBarTime(bars, leftIdx);
      view.right = gmgnChartBarTime(
        bars,
        Number.isFinite(rightIdx) && Number.isFinite(lastIdx) ? Math.min(rightIdx, lastIdx) : rightIdx
      );
      view.atRealtime = Number.isFinite(rightIdx) && Number.isFinite(lastIdx) && rightIdx >= lastIdx - 2;
    } catch (_view) {
      // 记不到视口时，恢复仍按周期滚到最新。
    }
    return view;
  }

  function gmgnApplySavedView(cw, saved) {
    const scale = cw.model().timeScale();
    if (saved && saved.spacing > 0) {
      try {
        scale.setBarSpacing(saved.spacing);
      } catch (_space) {
        // ignore
      }
    }
    if (saved && !saved.atRealtime && saved.left && saved.right && saved.right > saved.left) {
      try {
        if (!gmgnApplyVisibleRange(cw, saved.left, saved.right)) scale.scrollToRealtime();
      } catch (_range) {
        // ignore
      }
      return;
    }
    try {
      scale.scrollToRealtime();
    } catch (_now) {
      // ignore
    }
  }

  // 开盘时间戳可能比第一根成交柱早几分钟。再早的是发射阶段，不算正常交易。
  function gmgnOpenSlack(sec) {
    return Math.max((sec || 60) * 3, 120);
  }

  function gmgnFirstSeriesBarFrom(bars, floor) {
    const first = bars && bars.firstIndex();
    const last = bars && bars.lastIndex();
    if (!Number.isFinite(first) || !Number.isFinite(last)) return null;
    const stop = Math.min(last, first + 200000);
    for (let i = first; i <= stop; i += 1) {
      const row = bars.valueAt(i);
      const t = row && row[0];
      if (t && t >= floor) return { index: i, time: t };
    }
    return null;
  }

  // 视口还停在插件放下的创建窗、而且没拉到最近时，算「在创建窗里」。
  function gmgnChartOnCreationView(cw) {
    const created = gmgnChartBirthAt();
    if (!created) return false;
    try {
      const bars = cw.model().mainSeries().bars();
      const scale = cw.model().timeScale();
      const range = scale.visibleBarsStrictRange();
      const left = gmgnChartBarTime(bars, range && range.firstBar());
      const rightIdx = range && range.lastBar();
      const lastIdx = bars.lastIndex();
      const right = gmgnChartBarTime(
        bars,
        Number.isFinite(rightIdx) && Number.isFinite(lastIdx) ? Math.min(rightIdx, lastIdx) : rightIdx
      );
      if (left == null) return false;
      const now = Math.floor(Date.now() / 1000);
      if (right != null && right > now - 36 * 3600) return false;
      return left < created + 21 * 86400;
    } catch (_view) {
      return false;
    }
  }

  // GMGN 一次最多回 9991 根。超过就截断，图表接着问截断点之前拿到 noData，更早的再也不取。
  const GMGN_ONE_REQUEST_BARS = 9000;

  // 从创建到现在一次请求就能拿全的最细周期：约 2.5 小时内 1 秒，37 小时内 15 秒，3 天内 30 秒，
  // 6 天内 1 分钟，31 天内 5 分钟，93 天内 15 分钟，187 天内 30 分钟，375 天内 1 小时，4 年内 4 小时。
  // 用户已经在更粗的档上时，保持他正在看的周期。
  function gmgnCreationResolution(target, span) {
    const fits = (res) => span / (gmgnResolutionSeconds(res) || 60) <= GMGN_ONE_REQUEST_BARS;
    if (fits(target)) return target;
    const sec = gmgnResolutionSeconds(target) || 60;
    const ladder = ["15S", "30S", "1", "5", "15", "30", "60", "240", "1D"];
    for (let i = 0; i < ladder.length; i += 1) {
      if (gmgnResolutionSeconds(ladder[i]) > sec && fits(ladder[i])) return ladder[i];
    }
    return "1D";
  }

  // 跳转途中用户在图上拖、滚轮或按键，就不再摆视口。
  function gmgnWatchChartGesture(doc, onGesture) {
    if (!doc) return () => {};
    const kinds = ["pointerdown", "wheel", "touchstart", "keydown"];
    const handler = (event) => {
      const node = event && event.target;
      const el = node && node.nodeType === 1 ? node : (node && node.parentElement);
      if (el && typeof el.closest === "function" && el.closest("#flap-chart-jump")) return;
      onGesture();
    };
    for (let i = 0; i < kinds.length; i += 1) doc.addEventListener(kinds[i], handler, true);
    return () => {
      for (let i = 0; i < kinds.length; i += 1) doc.removeEventListener(kinds[i], handler, true);
    };
  }

  function gmgnWaitChartResolution(cw, gen, res, done) {
    if (!gmgnSameResolution(gmgnChartResolution(cw), res)) {
      try {
        cw.setResolution(res);
      } catch (_res) {
        done(false);
        return;
      }
    }
    const deadline = Date.now() + 10000;
    const tick = () => {
      if (gen !== gmgnChartJumpGen) return;
      if (gmgnSameResolution(gmgnChartResolution(cw), res) && gmgnChartSeriesStable(cw, res)) {
        done(true);
        return;
      }
      if (Date.now() >= deadline) {
        done(false);
        return;
      }
      setTimeout(tick, 120);
    };
    setTimeout(tick, 60);
  }

  // 让图表自己往左翻到创建时刻。周期已按一次请求选好，通常一次就到；每次仍不超过 GMGN_ONE_REQUEST_BARS。
  // 某次之后左沿不再动，就是已经到了第一根。
  function gmgnLoadHistoryTo(cw, gen, res, created, done) {
    const sec = gmgnResolutionSeconds(res) || 60;
    const floor = created - gmgnOpenSlack(sec);
    const deadline = Date.now() + 30000;
    let asks = 0;
    let firstAtAsk = null;
    let seen = null;
    let quietSince = 0;
    const ask = () => {
      asks += 1;
      firstAtAsk = gmgnChartFirstBar(cw);
      quietSince = Date.now();
      const edge = firstAtAsk != null ? firstAtAsk : Math.floor(Date.now() / 1000);
      const from = Math.max(floor, edge - sec * GMGN_ONE_REQUEST_BARS);
      const to = from + Math.max(sec * 120, 1800);
      try {
        gmgnApplyVisibleRange(cw, from, to);
      } catch (_ask) {
        // ignore
      }
    };
    const tick = () => {
      if (gen !== gmgnChartJumpGen) return;
      if (!gmgnSameResolution(gmgnChartResolution(cw), res)) {
        done(false);
        return;
      }
      const first = gmgnChartFirstBar(cw);
      if (gmgnChartLoading(cw) || first !== seen) {
        seen = first;
        quietSince = Date.now();
      }
      if (Date.now() - quietSince < 900 && Date.now() < deadline) {
        setTimeout(tick, 150);
        return;
      }
      if (first != null && first <= floor + sec) {
        done(true);
        return;
      }
      if (first === firstAtAsk || asks >= 16 || Date.now() >= deadline) {
        done(first != null);
        return;
      }
      ask();
      setTimeout(tick, 150);
    };
    ask();
    setTimeout(tick, 150);
  }

  // 落在创建后的第一根，按根数摆视口。成交稀的币按时间摆，一屏只剩几根粗柱。
  function gmgnShowFromCreation(cw, res, created, spacing) {
    const sec = gmgnResolutionSeconds(res) || 60;
    const bars = cw.model().mainSeries().bars();
    const scale = cw.model().timeScale();
    if (typeof scale.zoomToBarsRange !== "function") return false;
    const hit = gmgnFirstSeriesBarFrom(bars, created - gmgnOpenSlack(sec));
    const origin = hit ? hit.index : bars.firstIndex();
    const last = bars.lastIndex();
    if (!Number.isFinite(origin) || !Number.isFinite(last)) return false;
    const width = Number(scale.width()) || 1200;
    const px = spacing >= 4 ? Math.min(spacing, 24) : 8;
    const shown = Math.max(20, Math.round(width / px));
    const left = origin - 2;
    let right = Math.min(last + 3, left + shown);
    // 粗周期整段只有几根时，不要把几根柱摊满整屏。
    if (right - left < 40) right = left + Math.min(shown, 40);
    scale.zoomToBarsRange(left, right);
    return true;
  }

  function gmgnChartJumpToCreation() {
    if (!gmgnChartJumpPrefs().enabled) return;
    if (gmgnChartJumpBusy) return;
    const frame = gmgnTradingViewFrame();
    if (!frame) return;
    const birth = gmgnChartBirthAt();
    if (!birth) {
      gmgnChartJumpWhenReady = true;
      return;
    }
    gmgnChartJumpWhenReady = false;
    const cw = frame.cw;
    const span = Math.max(0, Math.floor(Date.now() / 1000) - birth);
    const live = gmgnChartResolution(cw);
    const current = gmgnCaptureChartView(cw);
    // 还停在刚放下的创建窗、周期也没变时，↩当前继续回到更早的那张图。
    const landedHere = gmgnChartViewMemory
      && gmgnChartLandedRes
      && gmgnSameResolution(gmgnChartLandedRes, live)
      && gmgnChartOnCreationView(cw);
    if (!landedHere) gmgnChartViewMemory = current;
    const target = gmgnCreationResolution(gmgnChartJumpTarget(cw), span);
    if (!gmgnResolutionSeconds(target)) return;
    const gen = ++gmgnChartJumpGen;
    gmgnChartJumpBusy = true;
    gmgnChartLandedRes = "";
    let touched = false;
    const unwatch = gmgnWatchChartGesture(frame.doc, () => {
      touched = true;
    });
    const finish = () => {
      unwatch();
      if (gen === gmgnChartJumpGen) gmgnChartJumpBusy = false;
    };
    gmgnWaitChartResolution(cw, gen, target, (ready) => {
      if (gen !== gmgnChartJumpGen || !ready) {
        finish();
        return;
      }
      gmgnLoadHistoryTo(cw, gen, target, birth, (loaded) => {
        if (gen === gmgnChartJumpGen && loaded && !touched) {
          try {
            if (gmgnShowFromCreation(cw, target, birth, current.spacing)) gmgnChartLandedRes = target;
          } catch (_show) {
            // ignore
          }
        }
        finish();
      });
    });
  }

  function gmgnChartRestoreNow() {
    const frame = gmgnTradingViewFrame();
    if (!frame) return;
    const cw = frame.cw;
    const saved = gmgnChartViewMemory;
    gmgnChartViewMemory = null;
    gmgnChartLandedRes = "";
    gmgnChartJumpBusy = false;
    const gen = ++gmgnChartJumpGen;
    const paint = () => {
      if (gen !== gmgnChartJumpGen) return;
      try {
        gmgnApplySavedView(cw, saved);
      } catch (_paint) {
        // ignore
      }
    };
    const want = saved && gmgnResolutionSeconds(saved.resolution) ? saved.resolution : "";
    if (!want || gmgnSameResolution(gmgnChartResolution(cw), want)) {
      paint();
      return;
    }
    gmgnWaitChartResolution(cw, gen, want, paint);
  }

  function gmgnEnsureChartJumpButtons() {
    const frame = gmgnTradingViewFrame();
    if (!frame) return;
    if (!gmgnChartJumpPrefs().enabled) {
      const old = frame.doc.getElementById("flap-chart-jump");
      if (old && old.parentNode) old.parentNode.removeChild(old);
      return;
    }
    const range = frame.doc.querySelector('[class*="dateRangeWrapper"]:not([class*="collapsed"])');
    const bar = range && range.parentElement;
    if (!bar) return;
    let box = frame.doc.getElementById("flap-chart-jump");
    if (!box) {
      box = frame.doc.createElement("div");
      box.id = "flap-chart-jump";
      const add = (label, title, fn, kind) => {
        const button = frame.doc.createElement("button");
        button.type = "button";
        button.dataset.flapChart = kind;
        button.textContent = label;
        button.title = title;
        const amber = kind === "create";
        button.style.cssText = [
          "height:22px",
          "margin:0 0 0 6px",
          "padding:0 9px",
          "border-radius:999px",
          "cursor:pointer",
          "font:600 12px/20px Segoe UI,PingFang SC,sans-serif",
          "border:1px solid " + (amber ? "#ffca45" : "#27e984"),
          "background:" + (amber ? "rgba(255,184,52,.24)" : "rgba(37,211,102,.22)"),
          "color:" + (amber ? "#ffca45" : "#27e984"),
          "box-shadow:0 0 8px " + (amber ? "rgba(255,184,52,.28)" : "rgba(39,233,132,.24)"),
        ].join(";");
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          // 每切一次周期 GMGN 要重拉 K 线等 6 个接口，连点容易被 429 限流，K 线停在加载中。
          const now = Date.now();
          if (now - gmgnChartLastClick < 800) return;
          gmgnChartLastClick = now;
          fn();
        });
        box.appendChild(button);
      };
      add("✦创建", "跳到代币创建时的K线", gmgnChartJumpToCreation, "create");
      add("↩当前", "回到跳转前的周期和画面", gmgnChartRestoreNow, "now");
      bar.appendChild(box);
    }
    const barRect = bar.getBoundingClientRect();
    const rangeRect = range.getBoundingClientRect();
    box.style.position = "absolute";
    box.style.left = Math.max(0, Math.round(rangeRect.right - barRect.left + 4)) + "px";
    box.style.top = "0";
    box.style.height = "38px";
    box.style.display = "flex";
    box.style.alignItems = "center";
    box.style.zIndex = "3";
  }

  // Debot / Gungnir 同样是 TradingView iframe + chartWidget（2026-12-31 js-mcp）：取数按 countBack 不截断、
  // 支持 1S/5S/15S/30S 秒级，所以周期阶梯、翻历史、摆视口整套复用。
  function installGmgnChartJump() {
    if (!chartJumpHostKind()) return;
    setInterval(() => {
      try {
        const ca = gmgnTokenIdFromLocation();
        const frame = document.querySelector('iframe[id^="tradingview"]');
        const frameId = frame ? frame.id : "";
        if (ca !== gmgnChartJumpCa || frameId !== gmgnChartJumpFrame) {
          gmgnChartJumpCa = ca;
          gmgnChartJumpFrame = frameId;
          gmgnChartViewMemory = null;
          gmgnChartLandedRes = "";
          gmgnChartJumpBusy = false;
          gmgnChartJumpGen += 1;
          gmgnChartJumpWhenReady = false;
        }
        if (!ca) return;
        gmgnEnsureChartJumpButtons();
      } catch (_tick) {
        // ignore
      }
    }, 1000);
  }

  // ---------- boot：SPA 已装；host-fee 按通道装；过滤 enabled 时装网络过滤 ----------
  readPrefsSync();
  try {
    uninstallMainThreadProtoTap();
    noteMainThreadTransportHints();
  } catch (_mtBoot) {
    // ignore
  }
  installHostFeeNetworkHooks();
  try {
    installGmgnChartJump();
  } catch (_chartJump) {
    // ignore
  }
  try {
    installDomHostFeeReactTap();
  } catch (_rt) {
    // ignore
  }
  ensureTaxRecvRuntime("boot");

  try {
    if (typeof MutationObserver === "function" && document.documentElement) {
      new MutationObserver(() => {
        try {
          const before = anyFilterEnabled();
          readPrefsSync();
          if (anyFilterEnabled() !== before) {
            ensureTaxRecvRuntime("attr");
          }
        } catch (_e) {
          // ignore
        }
      }).observe(document.documentElement, {
        attributes: true,
        attributeFilter: [PREFS_ATTR, SUFFIX_ATTR, VAULT_HIDE_ATTR]
      });
    }
  } catch (_mo) {
    // ignore
  }

  try {
    if (window.__flapFeeHostFeeHooks === HOOK_VER && document.documentElement) {
      document.documentElement.setAttribute("data-flap-host-fee-ver", String(HOOK_VER));
    }
  } catch (_fin) {
    // ignore
  }
})();
