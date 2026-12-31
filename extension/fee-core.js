/**
 * FlapFeeInfo 共享纯逻辑：平台注册表 + 无副作用工具函数。
 * 同一份文件在 ISOLATED（content.js 之前）与 MAIN（page-hook.js 之前）各加载一次，
 * 也被 tests/ 用 Node 直接 require。禁止碰 DOM / chrome.* / 网络。
 */
(function (root) {
  // API 变更必须 +1：插件重载不刷页时 MAIN world 里还留着旧版，同版号会跳过加载。
  const CORE_VER = 18;
  if (root.__flapFeeCore && root.__flapFeeCore.ver === CORE_VER) return;

  const TARGET_TOKEN_RE = /^0x[a-fA-F0-9]{36}(8888|7777|ffff)$/i;
  const GENIUS_FUN_SUFFIX_RE = /^0x[a-fA-F0-9]{36}6666$/i;
  // 已迁移 Four 底池（四公主）。只画底池，不进 TARGET、不打 /modes。
  const FOUR_POOL_SUFFIX_RE = /^0x[a-fA-F0-9]{36}4444$/i;
  // Flap CAS20（BEP-702）：地址前 10 字节固定 0xCA52 + 8 个 0，尾号仍刷成 8888/7777。
  // 代币是链上预编译、没有税（flap.sh「不是税收代币」，只收 0.25% Hook 费），只画底池 + CAS20。
  const FLAP_CAS20_RE = /^0xca520000000000000000[a-fA-F0-9]{16}(8888|7777)$/i;

  /**
   * 平台注册表：识别一律「链 + 平台」。
   * - source: "modes" 走后端链上；"host" 只用网站原始数据（缺数据不画、不打 /modes）
   * - launchpad: 匹配宿主 launchpad / launchpad_platform（小写）；数组顺序即优先级
   * - suffix: 尾号快路径（仅提示，宿主给了别的 launchpad 时以宿主为准）
   */
  const PLATFORMS = [
    {
      id: "pons_v2",
      chain: "robinhood",
      source: "host",
      launchpad: /pons_v2/,
      detailUrl: null
    },
    {
      id: "geniusfun",
      chain: "bsc",
      source: "modes",
      launchpad: /genius/,
      suffix: GENIUS_FUN_SUFFIX_RE,
      detailUrl: (ca) => `https://genius.fun/token/${ca}`
    },
    {
      // 精确匹配，避免 homebrew / cheesepad 误伤。尾号常是 6666，不能占 suffix。
      id: "brew",
      chain: "bsc",
      source: "host",
      launchpad: /^brew$/,
      detailUrl: null
    },
    {
      id: "four",
      chain: "bsc",
      source: "modes",
      launchpad: /four/,
      suffix: /^0x[a-fA-F0-9]{36}ffff$/i,
      detailUrl: (ca) => `https://four.meme/zh-TW/token/${ca}`
    },
    {
      // 不设 launchpad：/four/ 必须仍落到上面的 four（ffff 税币打 /modes）。
      id: "four_pool",
      chain: "bsc",
      source: "host",
      suffix: FOUR_POOL_SUFFIX_RE,
      detailUrl: (ca) => `https://four.meme/zh-TW/token/${ca}`
    },
    {
      // 不设 launchpad：/flap/ 必须仍落到下面的 flap。只靠地址前缀认，要排在 flap 前面。
      id: "flap_cas20",
      chain: "bsc",
      source: "host",
      suffix: FLAP_CAS20_RE,
      detailUrl: (ca) => `https://flap.sh/bnb/${ca}`
    },
    {
      id: "flap",
      chain: "bsc",
      source: "modes",
      launchpad: /flap/,
      suffix: /^0x[a-fA-F0-9]{36}(8888|7777)$/i,
      detailUrl: (ca, lang) =>
        `https://flap.sh/bnb/${ca}/taxinfo?lang=${lang === "en" ? "en" : "zh"}`
    },
    {
      id: "longxyz",
      chain: "robinhood",
      source: "host",
      // GMGN 带 tax_allocation 才画（js-mcp 2026-09 尚未提供）
      requiresHostAllocation: true,
      launchpad: /longxyz/,
      detailUrl: (ca) => `https://app.long.xyz/tokens/${ca}`
    }
  ];

  const PLATFORM_BY_ID = new Map(PLATFORMS.map((p) => [p.id, p]));

  /** 宿主 launchpad 串 → 平台 id；未知返回 ""（调用方可保留原串）。 */
  function platformFromLaunchpad(raw) {
    const lp = String(raw || "").trim().toLowerCase();
    if (!lp) return "";
    for (let i = 0; i < PLATFORMS.length; i += 1) {
      const re = PLATFORMS[i].launchpad;
      if (re && re.test(lp)) return PLATFORMS[i].id;
    }
    return "";
  }

  function platformSpec(id) {
    return PLATFORM_BY_ID.get(String(id || "")) || null;
  }

  /** 按尾号猜平台（仅快路径提示）。 */
  function platformFromSuffix(addr) {
    const a = String(addr || "");
    for (let i = 0; i < PLATFORMS.length; i += 1) {
      const re = PLATFORMS[i].suffix;
      if (re && re.test(a)) return PLATFORMS[i].id;
    }
    return "";
  }

  const DEX_POOL_LAUNCHPAD_RE = /^pool_|^pancake|^uniswap|^thena/;

  /**
   * 尾号 8888/7777（Flap）、ffff（Four）只是快路径：宿主给的 launchpad 串里没有对应平台，
   * 却明确是普通 DEX 池（pool_pancake…）或别的已登记平台时，返回 true（不是税币目标）。
   * 没见过的 launchpad（gang、binance_agent…）不下结论，返回 false。
   */
  function suffixLaunchpadMismatch(addr, launchpads) {
    let want = platformFromSuffix(addr);
    // CAS20 也是 Flap 发的：宿主明确说是别的平台 / 普通池时照样排除。
    if (want === "flap_cas20") want = "flap";
    if (want !== "flap" && want !== "four") return false;
    const raws = Array.isArray(launchpads) ? launchpads : [];
    let other = false;
    for (let i = 0; i < raws.length; i += 1) {
      const lp = String(raws[i] || "").trim().toLowerCase();
      if (!lp) continue;
      const plat = platformFromLaunchpad(lp);
      if (plat === want) return false;
      if (plat || DEX_POOL_LAUNCHPAD_RE.test(lp)) other = true;
    }
    return other;
  }

  function taxDetailUrl(platformId, ca, lang) {
    const spec = platformSpec(platformId);
    const addr = String(ca || "").toLowerCase();
    if (!spec || !spec.detailUrl || !/^0x[a-f0-9]{40}$/.test(addr)) return "";
    return spec.detailUrl(addr, lang);
  }

  /** GMGN s_tal 比例（0.99 / 1）或百分数（99）→ bps；≤1 按比例（GMGN 语义）。 */
  function ratioToBps(v) {
    if (v == null || v === "") return 0;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const pct = n > 1.0001 ? n : n * 100;
    return Math.round(Math.min(100, pct) * 100);
  }

  /** Debot launchpad_extra.*_pct 恒为百分比（99 / 1 / 83.33）；1 是 1%。 */
  function pctToBps(v) {
    if (v == null || v === "") return 0;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(Math.min(100, n) * 100);
  }

  /**
   * Flap 税收页「接收地址」名单（flap.sh 2026-10-15，js-mcp）。
   * 链上仍是 marketBps + vaultInfo.addr / marketingWallet，不是新的 bps 字段。
   * giggle fund → 🎓，Binance Charity → 💛。CZ 仍是厨师钱包，只是有名字。
   */
  const NAMED_TAX_FUNDS = {
    "0xc7f501d25ea088aefca8b4b3ebd936aae12bf4a4": "giggle",
    "0x8b99f3660622e21f2910ecca7fbe51d654a1517d": "binance"
  };

  function namedTaxFundKind(addr) {
    return NAMED_TAX_FUNDS[String(addr || "").trim().toLowerCase()] || "";
  }

  /**
   * 非金库、且收款地址是上面的基金时，把 market 份额挪到对应慈善段。
   * 慈善段已经有数则不动，避免和 GMGN giggle_charity 叠两次。
   * 改原对象，返回是否改过。
   */
  function reclassNamedTaxFund(entry) {
    if (!entry || typeof entry !== "object" || entry.is_vault) return false;
    const kind = namedTaxFundKind(entry.vault_address || entry.market_address);
    if (kind !== "giggle" && kind !== "binance") return false;
    const market = Number(entry.market_bps) || 0;
    if (market <= 0) return false;
    const giggle = Number(entry.giggle_charity_bps) || 0;
    const binance = Number(entry.binance_charity_bps) || 0;
    if (kind === "giggle" && giggle > 0) return false;
    if (kind === "binance" && binance > 0) return false;
    if (kind === "giggle") entry.giggle_charity_bps = giggle + market;
    else entry.binance_charity_bps = binance + market;
    entry.market_bps = 0;
    const emoji = kind === "giggle" ? "🎓" : "💛";
    const zh = kind === "giggle" ? "Giggle 慈善" : "Binance 慈善";
    if (entry.top_segment === "creator") entry.top_segment = kind;
    if (entry.mode === "creator") entry.mode = kind;
    if (typeof entry.label === "string" && entry.label.indexOf("👨‍🍳") >= 0) {
      entry.label = entry.label.split("👨‍🍳").join(emoji);
    }
    if (typeof entry.title === "string" && entry.title) {
      entry.title = entry.title.split("👨‍🍳").join(emoji).split("创作者/营销").join(zh);
    }
    return true;
  }

  /** 金库份额≈100% 且其它段全 0（🎁→CYPH）；🎁50%🔥50% / 🎁96%💎4% 不算。 */
  function isPureVaultShares(vaultBps, otherBps) {
    return vaultBps >= 9990 && otherBps <= 0;
  }

  /** fee entry（host-fee 或 /modes）是否纯税收金库；Genius gift_bps>0 时 market_bps 是厨师段。 */
  function feeEntryIsPureVault(entry) {
    if (!entry || typeof entry !== "object") return false;
    const n = (k) => Number(entry[k]) || 0;
    const gift = n("gift_bps");
    const others =
      n("dividend_bps") +
      n("deflation_bps") +
      n("lp_bps") +
      n("giggle_charity_bps") +
      n("binance_charity_bps") +
      (gift > 0 ? n("market_bps") : 0);
    return isPureVaultShares(Math.max(gift, n("market_bps")), others);
  }

  /**
   * Genius 创作者份额收款人（/modes 链上 curve.deployer()）：
   * launcher=发币人自己 / platform=归 Genius 平台 / other=发币时填的别的地址；未知 ""。
   * 宿主（GMGN s_tal）的 Dev / 其它 标签不可信（js-mcp 2026-10：两种都标反过），不进这里。
   */
  function geniusCreatorRecvKind(entry) {
    const k = String((entry && entry.creator_recv_kind) || "").trim().toLowerCase();
    return k === "launcher" || k === "platform" || k === "other" ? k : "";
  }

  /** 链上确认 Dev 一侧（发币人或其指定地址）拿到创作者份额 → 主文案补 👨‍🍳 尾巴。 */
  function geniusDevGetsTax(entry) {
    const k = geniusCreatorRecvKind(entry);
    return (k === "launcher" || k === "other") && (Number(entry.market_bps) || 0) > 0;
  }

  /**
   * 展示名别名（只修旧缓存残名，不改真实代币名）。
   * FXIO：0.9.9 及以前服务端一律截 4 字留下的 FXION 残名（KV / SQLite / 本地缓存最长 30 天），
   * 还原成 GMGN 卡上显示的 FXION。
   */
  const STOCK_CHIP_ALIASES = {
    FXIO: "FXION"
  };

  /** 原生 / 稳定币报价统一大写（常量比较 "BNB" / "USDT" 依赖这条）。 */
  const CANONICAL_UPPER_SYMBOLS = new Set([
    "BNB",
    "USD1",
    "USDT",
    "USDC",
    "BUSD",
    "BTCB",
    "WETH",
    "ETH",
    "USDG",
    "SOL",
    "TRX",
    "BNCB"
  ]);

  const DISPLAY_SYMBOL_MAX = 6;

  /**
   * 展示名（0.9.19）：保留代币实际字符与大小写（xTENCENT → xTENCE、KSTRB 不剥 B），最多 6 字。
   * 只剥空格 / 标点；WBNB→BNB；原生报价统一大写。比较两个符号请用 sameSymbol / symbolKey。
   */
  function compactBasketSymbol(symbol) {
    const s = String(symbol || "").trim();
    if (!s) return "";
    const cleaned = s.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "");
    if (!cleaned) return "";
    const upper = cleaned.toUpperCase();
    if (upper === "WBNB") return "BNB";
    if (CANONICAL_UPPER_SYMBOLS.has(upper)) return upper;
    const aliased = STOCK_CHIP_ALIASES[upper];
    const out = aliased || cleaned;
    return out.length > DISPLAY_SYMBOL_MAX ? out.slice(0, DISPLAY_SYMBOL_MAX) : out;
  }

  /** 文件名 stem（/quotes/nvdab.png）没有大小写信息：统一大写后再压缩。 */
  function compactStemSymbol(stem) {
    return compactBasketSymbol(String(stem || "").toUpperCase());
  }

  /** 比较键：展示名的大写形式（不同来源大小写可能不一致）。 */
  function symbolKey(symbol) {
    return compactBasketSymbol(symbol).toUpperCase();
  }

  function sameSymbol(a, b) {
    const ka = symbolKey(a);
    return Boolean(ka) && ka === symbolKey(b);
  }

  /** ≤0.9.18 的旧展示名：剥尾缀 B（NVDAB→NVDA）、剥版本号（XAUT0→XAUT）、NVDAON→NVDA。 */
  function legacyStrippedKey(key) {
    const k = String(key || "");
    if (!k || CANONICAL_UPPER_SYMBOLS.has(k)) return "";
    if (k === "NVDAON") return "NVDA";
    if (k.length >= 5 && k.endsWith("B")) return k.slice(0, -1);
    const ver = k.match(/^([A-Z]{2,8})\d+$/);
    return ver ? ver[1] : "";
  }

  /** 同一枚：不分大小写；或一边是 ≤0.9.18 缓存里剥过的旧名（NVDA ↔ NVDAB、XAUT ↔ XAUT0）。 */
  function basketSymbolMatchesDom(domSym, rowSym) {
    const d = symbolKey(domSym);
    const r = symbolKey(rowSym);
    if (!d || !r) return false;
    if (d === r) return true;
    return legacyStrippedKey(d) === r || legacyStrippedKey(r) === d;
  }

  /** 两个同名符号（sameSymbol）挑带小写的那个（文件名 stem 只能大写，目录 / 链上名有真实大小写）。 */
  function preferCasedSymbol(a, b) {
    const sa = compactBasketSymbol(a);
    const sb = compactBasketSymbol(b);
    if (!sa) return sb;
    if (!sb || !sameSymbol(sa, sb)) return sa;
    return /[a-z]/.test(sa) || !/[a-z]/.test(sb) ? sa : sb;
  }

  function normalizeCardMarkHandle(raw) {
    let s = String(raw || "").trim();
    if (!s) return "";
    s = s.replace(/^https?:\/\/(www\.)?(twitter\.com|x\.com)\//i, "");
    s = s.replace(/^@+/, "");
    s = s.split(/[/?#\s]/)[0] || "";
    s = s.replace(/\u2026|\.{2,}$/g, "");
    s = s.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);
    if (
      !s ||
      s === "search" ||
      s === "intent" ||
      s === "i" ||
      s === "home" ||
      s === "share" ||
      s === "explore"
    ) {
      return "";
    }
    return s;
  }

  function isGeniusFunSuffix(addr) {
    return GENIUS_FUN_SUFFIX_RE.test(String(addr || ""));
  }

  function isFourPoolSuffix(addr) {
    return FOUR_POOL_SUFFIX_RE.test(String(addr || ""));
  }

  function isFlapCas20Addr(addr) {
    return FLAP_CAS20_RE.test(String(addr || ""));
  }

  // Flap Hook 代币（0.9.38，/modes mode=hook）：代币本身 0 税，手续费在 Pancake Infinity hook 里收。
  // 后端读 Helper.getTokenHookInfo；kind 来自 hookSlot（lp_burn = LP-BURN 模板，其它 = unknown）。
  const FLAP_HOOK_NUM_KEYS = [
    "buy_fee_bps",
    "sell_fee_bps",
    "protocol_share_bps",
    "burn_bps",
    "burn_interval",
    "compound_interval"
  ];

  function normalizeFlapHook(raw) {
    if (!raw || typeof raw !== "object") return null;
    const out = { kind: raw.kind === "lp_burn" ? "lp_burn" : "unknown" };
    for (const k of FLAP_HOOK_NUM_KEYS) {
      const n = Number(raw[k]);
      out[k] = Number.isFinite(n) && n >= 0 ? n : 0;
    }
    // 宿主（GMGN）只说「是 LP-BURN」，没有费率 / 销毁节奏：params=false，悬浮窗不编数字。
    out.params = FLAP_HOOK_NUM_KEYS.some((k) => raw[k] != null && raw[k] !== "");
    // 内盘（还没毕业）链上 hook 地址为空，买卖费 / 协议分成都是 0：Hook 还没开始收费。
    out.live =
      out.params && raw.live !== false && out.buy_fee_bps + out.sell_fee_bps + out.protocol_share_bps > 0;
    return out;
  }

  /**
   * GMGN 宿主数据里的 Flap Hook 机制（js-mcp 2026-12-31）：战壕推送行 `bonus_category: ["flap_lp_burn"]`，
   * K 线 token_full_info `features: [{key: "flap_lp_burn"}]`。抽样 112 行 21 枚带标记，链上全是 LP_BURN。
   */
  function gmgnFlapHookKind(item) {
    if (!item || typeof item !== "object") return "";
    const bc = item.bonus_category;
    if (Array.isArray(bc) ? bc.includes("flap_lp_burn") : bc === "flap_lp_burn") return "lp_burn";
    const feats = item.features;
    if (Array.isArray(feats) && feats.some((f) => f && (f === "flap_lp_burn" || f.key === "flap_lp_burn"))) {
      return "lp_burn";
    }
    return "";
  }

  /** 徽章分配段：LP-BURN → 🔥LP；没见过的 Hook 模板 → HOOK。 */
  function flapHookLabel(hook) {
    return hook && hook.kind === "lp_burn" ? "🔥LP" : "HOOK";
  }

  function flapHookInfoUrl(ca, lang) {
    const addr = String(ca || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(addr)) return "";
    return `https://flap.sh/bnb/${addr}/hookinfo?lang=${lang === "en" ? "en" : "zh"}`;
  }

  /**
   * GMGN 卡片「Tax N%」跟合计税率（默认 trenches.useTotalTax）。
   * bags 按优先级；任一侧出现 total_*（含 "0"）就只用合计，不回落到 buy_tax。
   * 别名：s_tbt/s_tst、totalBuyTax/totalSellTax、s_bt/s_st。
   */
  function gmgnDisplayedTaxBps(bags) {
    const list = Array.isArray(bags) ? bags : [];
    const totalBuyKeys = ["total_buy_tax", "s_tbt", "totalBuyTax"];
    const totalSellKeys = ["total_sell_tax", "s_tst", "totalSellTax"];
    const buyKeys = ["buy_tax", "s_bt", "buyTax"];
    const sellKeys = ["sell_tax", "s_st", "sellTax"];
    const pick = (obj, keys) => {
      if (!obj || typeof obj !== "object") return null;
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        const v = obj[k];
        if (v == null || v === "") continue;
        return ratioToBps(v);
      }
      return null;
    };
    for (let i = 0; i < list.length; i += 1) {
      const bag = list[i];
      const tb = pick(bag, totalBuyKeys);
      const ts = pick(bag, totalSellKeys);
      if (tb == null && ts == null) continue;
      return { buy_tax_bps: tb == null ? 0 : tb, sell_tax_bps: ts == null ? 0 : ts };
    }
    for (let i = 0; i < list.length; i += 1) {
      const bag = list[i];
      const b = pick(bag, buyKeys);
      const s = pick(bag, sellKeys);
      if (b == null && s == null) continue;
      return { buy_tax_bps: b == null ? 0 : b, sell_tax_bps: s == null ? 0 : s };
    }
    return { buy_tax_bps: 0, sell_tax_bps: 0 };
  }

  function bagHasDisplayedTotal(bag) {
    if (!bag || typeof bag !== "object") return false;
    const keys = [
      "total_buy_tax",
      "s_tbt",
      "totalBuyTax",
      "total_sell_tax",
      "s_tst",
      "totalSellTax"
    ];
    for (let i = 0; i < keys.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(bag, keys[i])) continue;
      const v = bag[keys[i]];
      if (v != null && v !== "") return true;
    }
    return false;
  }

  /** extra.*_bps 已是 bps。买税 = 代币税 + 平台费（XULTURE 190+100=290）。 */
  function debotBpsSum(obj, keys) {
    if (!obj || typeof obj !== "object") return 0;
    let sum = 0;
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      const n = Number(obj[k]);
      if (!Number.isFinite(n) || n <= 0) continue;
      sum += n;
    }
    return sum > 0 ? Math.round(Math.min(10000, sum)) : 0;
  }

  /**
   * Debot 卡片「Tax N%」。
   * 合计税率在 row.meta.total_*（比例，含池子费）；没有合计时才用 extra 的 bps+fee。
   * buy_tax_bps:300 是 3%，不能再走 ratioToBps。
   */
  function debotDisplayedTaxBps(row, extra) {
    const meta =
      row && typeof row === "object" && row.meta && typeof row.meta === "object" ? row.meta : null;
    const ex = extra && typeof extra === "object" ? extra : null;
    const bags = [row, meta, ex];
    const shown = gmgnDisplayedTaxBps(bags);
    let sawTotal = false;
    for (let i = 0; i < bags.length; i += 1) {
      if (bagHasDisplayedTotal(bags[i])) sawTotal = true;
    }
    if (sawTotal) return shown;
    const sources = [ex, meta && meta.launchpad_extra, row && row.launchpad_extra];
    let buy = shown.buy_tax_bps;
    let sell = shown.sell_tax_bps;
    for (let i = 0; i < sources.length; i += 1) {
      const src = sources[i];
      if (!src || typeof src !== "object") continue;
      const b = debotBpsSum(src, ["buy_tax_bps", "buy_fee_bps"]);
      const s = debotBpsSum(src, ["sell_tax_bps", "sell_fee_bps"]);
      if (b > buy) buy = b;
      if (s > sell) sell = s;
    }
    return { buy_tax_bps: buy, sell_tax_bps: sell };
  }

  // ---------- 币股篮子（host-fee / 链上 basket_assets 与 Tax 内图对齐） ----------

  function dedupeBasketAssets(rows) {
    const out = [];
    const seenAddr = new Set();
    for (const row of rows || []) {
      if (!row || typeof row !== "object") continue;
      const address = String(row.address || "").toLowerCase();
      const symbol = compactBasketSymbol(row.symbol || row.name || "");
      // basket name 会进 tooltip：剥 <>（issue #1）
      const name = String(row.name || symbol || "")
        .replace(/[<>]/g, "")
        .trim()
        .slice(0, 48);
      if (!symbol && !name) continue;
      if (address) {
        if (seenAddr.has(address)) continue;
        seenAddr.add(address);
      }
      // 无 address 时不按 symbol 去重：同 symbol 双成分只能靠 address 区分
      out.push({ address, symbol: symbol || compactBasketSymbol(name), name: name || symbol });
    }
    return out;
  }

  function normalizeBasketAssets(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const row of raw) {
      if (!row || typeof row !== "object") continue;
      const address = typeof row.address === "string" ? row.address.toLowerCase() : "";
      const symbol = compactBasketSymbol(row.symbol || row.name || "");
      const name = String(row.name || symbol || "")
        .replace(/[<>]/g, "")
        .trim()
        .slice(0, 48);
      if (!symbol && !name) continue;
      out.push({ address, symbol: symbol || compactBasketSymbol(name), name: name || symbol });
    }
    return dedupeBasketAssets(out);
  }

  function basketDisplaySymbols(assets) {
    return (assets || []).map((a) => compactBasketSymbol(a && a.symbol)).filter(Boolean);
  }

  /** 篮子成分名已齐：单成分有 symbol；多成分前两枚可区分。 */
  function basketSymbolsReady(assets) {
    const rows = normalizeBasketAssets(assets);
    if (!rows.length) return false;
    if (rows.length < 2) return Boolean(rows[0] && rows[0].symbol);
    const syms = basketDisplaySymbols(rows);
    if (syms.length < 2) return false;
    return !sameSymbol(syms[0], syms[1]);
  }

  /** GMGN 首帧常只给 3–4 枚成分（≥90% 金库/分红）：视为截断，等补齐。 */
  function basketLikelyTruncated(assets, entry) {
    if (!entry || !entry.is_vault) return false;
    const stockish =
      entry.is_stocks_vault === true || (Array.isArray(assets) && assets.length >= 2);
    if (!stockish) return false;
    const n = normalizeBasketAssets(assets).length;
    if (n < 3 || n > 4) return false;
    const mkt = Number(entry.market_bps) || 0;
    const div = Number(entry.dividend_bps) || 0;
    return mkt >= 9000 || div >= 9000;
  }

  function isSingleAssetStockVault(entry) {
    if (!entry || !entry.is_vault) return false;
    if (normalizeBasketAssets(entry.basket_assets).length !== 1) return false;
    return (Number(entry.market_bps) || 0) >= 10000 && (Number(entry.dividend_bps) || 0) === 0;
  }

  /** 篮子成分按 Tax 内图顺序对齐；禁止用 Tax 残留图发明新成分。 */
  function mergeBasketWithTaxDomSymbols(assets, domSyms, entry) {
    const rows = normalizeBasketAssets(assets);
    if (!domSyms || !domSyms.length) return rows;
    if (basketLikelyTruncated(rows, entry)) return rows;
    if (rows.length >= 5 && domSyms.length < rows.length) return rows;
    const usedAddr = new Set();
    const usedSym = new Set();
    const next = [];
    for (const sym of domSyms) {
      if (usedSym.has(symbolKey(sym))) continue;
      const matched =
        rows.find(
          (a) =>
            a &&
            basketSymbolMatchesDom(sym, a.symbol) &&
            (!a.address || !usedAddr.has(a.address))
        ) ||
        rows.find((a) => a && a.address && !usedAddr.has(a.address) && !a.symbol) ||
        null;
      if (!(matched && matched.address) && rows.length >= 5) continue;
      usedSym.add(symbolKey(sym));
      if (matched && matched.address) usedAddr.add(matched.address);
      if (matched) {
        const msym = compactBasketSymbol(matched.symbol) || sym;
        usedSym.add(symbolKey(msym));
        next.push({ address: matched.address || "", symbol: msym, name: matched.name || msym });
        continue;
      }
      // 地推币纯金库 leftover FXIO 不得变 📈：只有确认币股且无成分时才用图补
      if (entry && entry.is_stocks_vault === true && rows.length === 0) {
        next.push({ address: "", symbol: sym, name: sym });
      }
    }
    for (const row of rows) {
      if (isSingleAssetStockVault(entry) && domSyms.length === 1) break;
      const sym = symbolKey(row.symbol);
      const addr = String(row.address || "").toLowerCase();
      if (addr && usedAddr.has(addr)) continue;
      if (!addr && sym && usedSym.has(sym)) continue;
      if (addr) usedAddr.add(addr);
      else if (sym) usedSym.add(sym);
      next.push(row);
    }
    return dedupeBasketAssets(next);
  }

  // ---------- 其它共享规则 ----------

  function readDevCount(raw) {
    if (raw == null || raw === "") return null;
    const n = Math.floor(Number(raw));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  /**
   * GMGN 战壕 creator_created_count = inner + open。
   * 代币迁出后，dev_created_tokens 的 inner 已是 0，卡片有时仍留 inner=1
   * （HIPPO/MINT：卡片 2 = 1+1，列表只有 1 个已开盘）。
   * 只在 inner===1 且 open 为 1..40 且三者相加成立时，先用 open，并让调用方按创作者核对。
   * Debot 只有 created_count、纯内盘、inner>=2、大户总数都不改。
   * @returns {{ count: number, raw: number, verify: boolean }}
   */
  function gmgnDevCreatedCount(row, createdFallback) {
    const src = row && typeof row === "object" ? row : {};
    const createdField = src.creator_created_count != null ? src.creator_created_count : src.d_ccc;
    const created = readDevCount(createdField != null ? createdField : createdFallback);
    const inner = readDevCount(
      src.creator_created_inner_count != null ? src.creator_created_inner_count : src.d_cic
    );
    const open = readDevCount(
      src.creator_created_open_count != null ? src.creator_created_open_count : src.d_coc
    );
    const raw = created != null && created > 0 ? created : 0;
    if (inner === 1 && open != null && open >= 1 && open <= 40 && created != null && created === inner + open) {
      return { count: open, raw, verify: true };
    }
    return { count: raw, raw, verify: false };
  }

  /** dev_created_tokens 的 inner_count + open_count。缺字段或合计为 0 → 0（调用方保持原值）。 */
  function gmgnDevCreatedCountFromApi(innerCount, openCount) {
    const inner = readDevCount(innerCount);
    const open = readDevCount(openCount);
    if (inner == null || open == null) return 0;
    const sum = inner + open;
    return sum > 0 ? sum : 0;
  }

  /** 自定义尾号规则匹配（门禁各自在 content / page-hook 做）。 */
  function suffixRulesMatch(rules, addr) {
    const a = String(addr || "").trim().toLowerCase();
    if (!a.startsWith("0x") || a.length < 6 || !Array.isArray(rules)) return false;
    for (let i = 0; i < rules.length; i += 1) {
      const r = rules[i];
      if (!r || r.enabled === false) continue;
      const s = String(r.suffix || "").toLowerCase();
      if (s && a.endsWith(s)) return true;
    }
    return false;
  }

  /**
   * 虚拟列表复用 TokenItem：href 换了但 Tax 内图签名没变 → 内图是上一张卡的残留。
   * 纯状态机；DOM 取 href / sig 由调用方做。返回 { stale, next }，next 写回各自的 WeakMap。
   */
  function evmAddr40(raw) {
    const m = String(raw || "")
      .toLowerCase()
      .match(/0x[a-f0-9]{40}/);
    return m ? m[0] : "";
  }

  function pushTaxRecvAddr(out, seen, raw) {
    if (out.length >= 16) return;
    const a = evmAddr40(raw);
    if (!a || seen.has(a)) return;
    seen.add(a);
    out.push(a);
  }

  // ---------- Flap 平台抽成（GMGN 2026-11 起在 s_tal 里单列） ----------
  // js-mcp：部分已迁移外盘 Flap 币 s_tal 变成 dividend 0.9 + marketing 0.1，
  // marketing_recipients 只有一条 Flap Platform（share 1）。链上 Helper 的分配不含这份，
  // 仍是 dividend 10000。内盘与没有该收款方的币（如真厨师 0x556f…7777）不受影响。
  const FLAP_PLATFORM_RECV = "0x8a08d98cbb218fceb318ecf3abc1ba43d8a7ab0e";
  const TAL_BUCKET_KEYS = [
    ["dividend", "dvtx", "dividend_tax", "holder_tax", "holder", "dividend_pct", "dividend_rate"],
    ["marketing", "marketing_tax", "mktx"],
    ["dev_fee"],
    ["burn", "burn_rate", "brtx", "deflation"],
    ["liquidity", "lp", "lp_tax", "lqtx", "liquidity_tax"],
    ["giggle_charity_tax", "giggle_charity", "giggle"],
    ["binance_charity_tax", "binance_charity", "binance"]
  ];
  const MARKETING_KEYS = TAL_BUCKET_KEYS[1];

  function recipientAliasText(row) {
    const al = row && row.alias;
    if (typeof al === "string") return al;
    if (al && typeof al === "object") return String(al.en || al.zhCN || al.zhTW || "");
    return "";
  }

  /**
   * GMGN marketing_recipients 里的 Flap 平台收款方（地址、别名或 role 命中其一）。
   * js-mcp 2026-12：GMGN 给平台这一条加了 role:"platform_protocol"（前端按 role==="protocol" 认），
   * 部分币（0x1392…7777）还没有这个字段，所以地址 / 别名照旧认。
   */
  function isFlapPlatformRecipient(row) {
    if (!row) return false;
    if (typeof row !== "object") return evmAddr40(row) === FLAP_PLATFORM_RECV;
    if (evmAddr40(row.address || row.addr || row.wallet) === FLAP_PLATFORM_RECV) return true;
    const alias = recipientAliasText(row).trim();
    if (/^flap\s*platform$/i.test(alias) || /^flap\s*平台$/i.test(alias)) return true;
    // role 是通用的「协议方」标记，Genius 平台也可能带：只在没有别名、或别名是 Flap 时认。
    const role = String(row.role || "").trim().toLowerCase();
    return role === "platform_protocol" && (!alias || /flap/i.test(alias));
  }

  function recipientShare(row) {
    const n = Number(row && typeof row === "object" ? row.share : NaN);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 1.0001 ? Math.min(1, n / 100) : Math.min(1, n);
  }

  function talMarketingBps(tal) {
    for (let i = 0; i < MARKETING_KEYS.length; i += 1) {
      const v = tal[MARKETING_KEYS[i]];
      if (v != null && v !== "") return ratioToBps(v);
    }
    return 0;
  }

  /** s_tal 里 Flap 平台占总税的 bps（无该收款方 → 0）。 */
  function flapPlatformCutBps(tal) {
    if (!tal || typeof tal !== "object") return 0;
    const recs = tal.marketing_recipients;
    if (!Array.isArray(recs) || !recs.length) return 0;
    let share = 0;
    for (let i = 0; i < recs.length; i += 1) {
      if (isFlapPlatformRecipient(recs[i])) share += recipientShare(recs[i]);
    }
    if (share <= 0) return 0;
    return Math.round(talMarketingBps(tal) * Math.min(1, share));
  }

  const strippedTalCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;

  /**
   * 去掉 Flap 平台抽成并把其余份额放大回链上口径（÷(1-平台)）。
   * 返回新对象并带 flap_platform_bps；没有平台份额时原样返回（不复制）。
   * knownCutBps：同 CA 之前见过的平台份额。WSS 半包只带 marketing、不带收款方时，
   * marketing 与它一致才当平台份额，避免徽章在 💎→X 和 👨‍🍳10% 之间跳。
   */
  function stripFlapPlatformTal(tal, knownCutBps) {
    if (!tal || typeof tal !== "object" || tal.flap_platform_bps != null) return tal;
    const recs = Array.isArray(tal.marketing_recipients) ? tal.marketing_recipients : null;
    let cut = recs && recs.length ? flapPlatformCutBps(tal) : 0;
    const fromRecipients = cut > 0;
    if (!fromRecipients) {
      const known = Number(knownCutBps) || 0;
      if (!(known > 0) || (recs && recs.length)) return tal;
      if (Math.abs(talMarketingBps(tal) - known) > 1) return tal;
      cut = known;
    }
    if (fromRecipients && strippedTalCache) {
      const hit = strippedTalCache.get(tal);
      if (hit) return hit;
    }
    const keep = 10000 - cut;
    const out = { ...tal };
    const oldMkt = talMarketingBps(tal);
    for (let g = 0; g < TAL_BUCKET_KEYS.length; g += 1) {
      const keys = TAL_BUCKET_KEYS[g];
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        const v = out[k];
        if (v == null || v === "") continue;
        let bps = ratioToBps(v);
        if (g === 1) bps = Math.max(0, bps - cut);
        const scaled = keep > 0 ? Math.min(10000, Math.round((bps * 10000) / keep)) : bps;
        out[k] = scaled / 10000;
      }
    }
    if (recs) {
      const newMkt = Math.max(0, oldMkt - cut);
      const rest = [];
      for (let i = 0; i < recs.length; i += 1) {
        const row = recs[i];
        if (isFlapPlatformRecipient(row)) continue;
        if (row && typeof row === "object" && newMkt > 0) {
          const s = recipientShare(row);
          rest.push({ ...row, share: Math.min(1, (s * oldMkt) / newMkt) });
        } else {
          rest.push(row);
        }
      }
      if (rest.length) out.marketing_recipients = rest;
      else delete out.marketing_recipients;
    }
    out.flap_platform_bps = cut;
    if (fromRecipients && strippedTalCache) strippedTalCache.set(tal, out);
    return out;
  }

  // ---------- GMGN「第三方工具」收款方（js-mcp 2026-12） ----------
  // 0x1392…7777 / 0xdd80…7777：s_tal 是 dividend 0.846 + marketing 0.154，marketing_recipients 里
  // 除了 Flap 平台（总税 10%），还有一个普通钱包 0x7eaf…4837（总税 5.4%）。链上 Helper 不认这份
  // （market_bps=0，营销钱包 = market_address 拿 0），GMGN 前端也把这两个币写死成
  // 「分红 90% / 第三方工具 0% / Flap 协议 10%」。不处理的话宿主数据是 💎94%👨‍🍳6%：
  // 战壕没缓存时画错，资金接收屏蔽还会把它误藏。
  // 识别：非金库；收款方不是 Flap 平台、不是金库、地址不等于 market_address / vault_address。
  // 有分红：并回分红（与链上、GMGN 页面一致）。没有分红：不猜，标 unresolved 交给 /modes。
  const foldedToolCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;

  function talBucketKey(tal, keys) {
    for (let i = 0; i < keys.length; i += 1) {
      const v = tal[keys[i]];
      if (v != null && v !== "") return keys[i];
    }
    return "";
  }

  function foldThirdPartyToolTal(tal) {
    if (!tal || typeof tal !== "object" || tal.third_party_tool_bps != null) return tal;
    if (tal.is_vault === true || tal.vault_factory) return tal;
    const recs = Array.isArray(tal.marketing_recipients) ? tal.marketing_recipients : null;
    if (!recs || !recs.length) return tal;
    if (foldedToolCache) {
      const hit = foldedToolCache.get(tal);
      if (hit) return hit;
    }
    const own = new Set();
    const m = evmAddr40(tal.market_address);
    const v = evmAddr40(tal.vault_address);
    if (m) own.add(m);
    if (v) own.add(v);
    // 没有营销钱包可以对照，不判（否则真厨师会被当成工具）。
    if (!own.size) return tal;
    let toolShare = 0;
    const toolAddrs = [];
    const rest = [];
    for (let i = 0; i < recs.length; i += 1) {
      const row = recs[i];
      const a = row && typeof row === "object" ? evmAddr40(row.address || row.addr || row.wallet) : "";
      const s = row && typeof row === "object" ? recipientShare(row) : 0;
      if (!a || s <= 0 || isFlapPlatformRecipient(row) || row.is_vault === true || own.has(a)) {
        rest.push(row);
        continue;
      }
      toolShare += s;
      if (toolAddrs.length < 4) toolAddrs.push(a);
    }
    if (!(toolShare > 0)) return tal;
    const mkt = talMarketingBps(tal);
    const tool = Math.min(mkt, Math.round(mkt * Math.min(1, toolShare)));
    if (!(tool > 0)) return tal;
    const divKey = talBucketKey(tal, TAL_BUCKET_KEYS[0]);
    const div = divKey ? ratioToBps(tal[divKey]) : 0;
    const out = { ...tal, third_party_tool_addrs: toolAddrs };
    if (!(div > 0)) {
      out.third_party_tool_bps = 0;
      out.third_party_tool_unresolved = true;
    } else {
      const mktKey = talBucketKey(tal, MARKETING_KEYS);
      const newMkt = Math.max(0, mkt - tool);
      out[divKey] = Math.min(10000, div + tool) / 10000;
      if (mktKey) out[mktKey] = newMkt / 10000;
      const kept = [];
      for (let i = 0; i < rest.length; i += 1) {
        const row = rest[i];
        if (row && typeof row === "object" && newMkt > 0) {
          kept.push({ ...row, share: Math.min(1, (recipientShare(row) * mkt) / newMkt) });
        } else if (newMkt > 0) {
          kept.push(row);
        }
      }
      if (kept.length) out.marketing_recipients = kept;
      else delete out.marketing_recipients;
      out.third_party_tool_bps = tool;
    }
    if (foldedToolCache) foldedToolCache.set(tal, out);
    return out;
  }

  /**
   * GMGN s_tal → 链上口径：先剔 Flap 平台抽成，再并回第三方工具份额。
   * 只给 Flap 尾号币用（Genius / Four 的收款方结构不同，调用方自己门禁）。
   */
  function normalizeFlapGmgnTal(raw, knownCutBps) {
    return foldThirdPartyToolTal(stripFlapPlatformTal(raw, knownCutBps));
  }

  // ---------- GMGN 税收分配多版本（js-mcp 2026-12-22） ----------
  // 战壕推送不再带 tax_allocation（s_tal），改成 tax_allocation_v2（短键 s_txa）+ token_feature_v2:true。
  // v2：份额字段带 _share 后缀、数值是字符串，收款方带 role / display_type / is_vault / vault_info，
  // 没有 market_address / is_vault / vault_factory。GMGN 前端用 OL()（chunk 257073）转回 v1 再画，
  // 这里照它的口径转，后面的解析（平台抽成、金库、白名单）全部不用改。
  // 以后出 v3 / v4：按「tax_allocation_vN / s_txaN 取最大 N」挑，内层先按 v2 规则转；
  // 认不出的结构返回 null（退回 v1 或交给 /modes），不瞎猜。
  const TAL_V2_SHARE_KEYS = {
    holder_dividend_share: "dividend",
    burn_share: "burn_rate",
    add_liquidity_share: "liquidity",
    marketing_share: "marketing",
    giggle_charity_share: "giggle_charity",
    binance_charity_share: "binance_charity"
  };
  // GMGN 详情流里同一结构的短键（_app 的 tax_allocation 解码：hds/bns/als/mks/gcs/bcs/mr/dt…）
  const TAL_V2_SHORT_KEYS = {
    aty: "type",
    mt: "marketing_title",
    dhg: "dividend_holder_groups",
    hds: "holder_dividend_share",
    bns: "burn_share",
    als: "add_liquidity_share",
    gcs: "giggle_charity_share",
    bcs: "binance_charity_share",
    mks: "marketing_share",
    mr: "marketing_recipients",
    dt: "dividend_tokens"
  };
  const TAL_V1_HINT_KEYS = ["marketing", "dividend", "burn_rate", "liquidity", "dev_fee"];
  const talV2Cache = typeof WeakMap !== "undefined" ? new WeakMap() : null;

  function shareNum(v) {
    if (v == null || v === "") return 0;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /** display_name {en, zh_cn, zh_tw} → v1 alias {en, zhCN, zhTW}。 */
  function v2Alias(dn) {
    if (!dn) return undefined;
    if (typeof dn === "string") return dn;
    if (typeof dn !== "object") return undefined;
    return { en: dn.en, zhCN: dn.zh_cn ?? dn.zhCN, zhTW: dn.zh_tw ?? dn.zhTW };
  }

  function v2Recipient(r) {
    if (!r || typeof r !== "object") return r;
    const out = {
      address: String(r.address ?? r.a ?? r.addr ?? "").trim(),
      share: shareNum(r.share ?? r.sh)
    };
    if (r.is_vault !== undefined) out.is_vault = r.is_vault === true;
    const alias = v2Alias(r.display_name) || v2Alias(r.alias);
    if (alias) out.alias = alias;
    if (r.role) out.role = r.role;
    if (r.display_type) out.display_type = r.display_type;
    if (r.platform) out.platform = r.platform;
    if (r.vault_info && typeof r.vault_info === "object") out.vault_info = r.vault_info;
    return out;
  }

  /** 发币人 / 金库这类「自己的」收款方（对照 GMGN OL()：developer/dev → dev，vault 类 → vault）。 */
  function v2RecipientIsOwn(r) {
    if (r.is_vault === true) return true;
    const dt = String(r.display_type || "").toLowerCase();
    if (dt === "dev" || dt === "vault") return true;
    const role = String(r.role || "").toLowerCase();
    return (
      role === "developer" ||
      role === "dev" ||
      role === "vault" ||
      role === "staking_vault" ||
      role === "foundation_vault"
    );
  }

  function v2DividendTokens(list) {
    if (!Array.isArray(list)) return list;
    return list.map((t) =>
      t && typeof t === "object" && t.share != null ? { ...t, share: shareNum(t.share) } : t
    );
  }

  /** 已是 v1 形状（以后的版本沿用旧字段名）就不用转。 */
  function looksLikeTalV1(o) {
    for (let i = 0; i < TAL_V1_HINT_KEYS.length; i += 1) {
      if (o[TAL_V1_HINT_KEYS[i]] != null) return true;
    }
    return false;
  }

  /**
   * GMGN tax_allocation_v2（及之后同构版本）→ v1 形状（数值为数字）。认不出返回 null。
   * 同一宿主对象走 WeakMap 缓存，返回值引用稳定（下游 strip / fold 也按引用缓存）。
   */
  function gmgnTalV2ToV1(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (talV2Cache) {
      const hit = talV2Cache.get(raw);
      if (hit !== undefined) return hit;
    }
    let src = raw;
    for (const k in TAL_V2_SHORT_KEYS) {
      if (raw[k] !== undefined && raw[TAL_V2_SHORT_KEYS[k]] === undefined) {
        if (src === raw) src = { ...raw };
        src[TAL_V2_SHORT_KEYS[k]] = raw[k];
      }
    }
    let hasShare = false;
    const out = {};
    for (const k in src) {
      if (!/_share$/.test(k)) continue;
      hasShare = true;
      // 已知桶按表改名；以后新增的 xxx_share 去掉后缀放着（下游不认就忽略）。
      out[TAL_V2_SHARE_KEYS[k] || k.slice(0, -6)] = shareNum(src[k]);
    }
    const recsRaw = Array.isArray(src.marketing_recipients) ? src.marketing_recipients : null;
    let result = null;
    if (hasShare || recsRaw) {
      if (src.type != null) out.type = src.type;
      const recs = recsRaw ? recsRaw.map(v2Recipient) : [];
      if (recsRaw) out.marketing_recipients = recs;
      // 只有带收款方时才知道是不是金库；WSS 半包没有收款方就不写，别把旧值盖成 false。
      if (recsRaw) out.is_vault = recs.some((r) => r && r.is_vault === true);
      // GMGN OL() 取份额最大的收款方，但插件拿 market_address 判「第三方工具」：
      // 平台份额比 Dev 大时会选成平台，Dev 被当成工具并回分红（徽章变纯 💎、Dev 屏蔽漏掉）。
      // 所以不算 Flap 平台；Dev / 金库优先，其次份额最大的普通钱包。
      let best = null;
      let bestPri = -1;
      for (let i = 0; i < recs.length; i += 1) {
        const r = recs[i];
        if (!r || !r.address || !(r.share > 0) || isFlapPlatformRecipient(r)) continue;
        const pri = v2RecipientIsOwn(r) ? 1 : 0;
        if (pri > bestPri || (pri === bestPri && r.share > best.share)) {
          best = r;
          bestPri = pri;
        }
      }
      if (best) out.market_address = best.address;
      const vaultRec = recs.find((r) => r && r.is_vault === true && r.vault_info);
      const factory = vaultRec && vaultRec.vault_info.factory;
      if (factory) out.vault_factory = factory;
      if (src.dividend_tokens !== undefined) out.dividend_tokens = v2DividendTokens(src.dividend_tokens);
      if (src.dividend_holder_groups !== undefined) {
        out.dividend_holder_groups = src.dividend_holder_groups;
      }
      result = out;
    } else if (looksLikeTalV1(src)) {
      result = src;
    }
    if (talV2Cache) talV2Cache.set(raw, result);
    return result;
  }

  const TAL_VER_KEY_RE = /^(?:tax_allocation_v|s_txa)(\d*)$/;

  /** 对象上最高版本的 tax_allocation_vN / s_txaN（s_txa 无数字 = v2）。没有 → null。 */
  function gmgnVersionedTalRaw(obj) {
    let best = null;
    let bestVer = 1;
    for (const k in obj) {
      const c = k.charCodeAt(0);
      if (c !== 116 && c !== 115) continue; // 't' / 's'
      const m = TAL_VER_KEY_RE.exec(k);
      if (!m) continue;
      const v = obj[k];
      if (!v || typeof v !== "object") continue;
      const ver = m[1] ? Number(m[1]) : 2;
      if (ver > bestVer) {
        best = v;
        bestVer = ver;
      }
    }
    return best;
  }

  /**
   * 从 GMGN 行（HTTP / WSS / port / fiber props）取 v1 形状的税收分配。
   * 规则对齐 GMGN 前端：token_feature_v2 为 true 或没有 v1 时用新版本，否则用 v1。
   */
  function gmgnPickTal(obj) {
    if (!obj || typeof obj !== "object") return null;
    let v1 = obj.s_tal || obj.tax_allocation || obj.taxAllocation;
    if (!v1 || typeof v1 !== "object") v1 = null;
    if (v1 && obj.token_feature_v2 !== true && obj.tfv2 !== true) return v1;
    const vn = gmgnVersionedTalRaw(obj);
    if (vn) {
      const conv = gmgnTalV2ToV1(vn);
      if (conv) return conv;
    }
    return v1;
  }

  /** 便宜的存在性判断（过滤前置 / 文本嗅探用），不做转换。 */
  function gmgnHasTal(obj) {
    if (!obj || typeof obj !== "object") return false;
    if (obj.s_tal || obj.tax_allocation || obj.taxAllocation) return true;
    if (obj.s_txa || obj.tax_allocation_v2) return true;
    return gmgnVersionedTalRaw(obj) != null;
  }

  // ---------- 宿主数据 vs 链上缓存：对不上时触发一次链上重查（0.9.22） ----------
  // 只比四个桶：分红 / 收款（厨师 + 金库 + 慈善合并，避免金库 / 慈善归类口径不同）/ 销毁 / 回流。
  const ALLOC_MISMATCH_TOL_BPS = 300;

  function allocBuckets(e) {
    const n = (k) => Math.max(0, Math.round(Number(e && e[k]) || 0));
    return {
      d: n("dividend_bps"),
      r: n("market_bps") + n("gift_bps") + n("giggle_charity_bps") + n("binance_charity_bps"),
      b: n("deflation_bps"),
      l: n("lp_bps")
    };
  }

  /** 桶签名（按 100 bps 取整，吸收 GMGN 0.297/0.109 这类小数误差）。 */
  function allocSig(e) {
    const b = allocBuckets(e);
    const r = (x) => Math.round(x / 100);
    return `d${r(b.d)}r${r(b.r)}b${r(b.b)}l${r(b.l)}`;
  }

  /**
   * 宿主分配与链上缓存是否「明显」对不上。
   * 宿主没分配（只有 Tax 的占位）→ 不算；链上空 unknown 而宿主有分配 → 算；
   * 否则任一桶差超过 tol（默认 3%）才算。
   */
  function hostChainAllocMismatch(chain, host, tolBps) {
    if (!chain || !host) return false;
    const tol = Number.isFinite(Number(tolBps)) ? Number(tolBps) : ALLOC_MISMATCH_TOL_BPS;
    const h = allocBuckets(host);
    const c = allocBuckets(chain);
    const hostTotal = h.d + h.r + h.b + h.l;
    if (hostTotal <= 0) return false;
    if (c.d + c.r + c.b + c.l <= 0) return true;
    return (
      Math.abs(h.d - c.d) > tol ||
      Math.abs(h.r - c.r) > tol ||
      Math.abs(h.b - c.b) > tol ||
      Math.abs(h.l - c.l) > tol
    );
  }

  /**
   * 重查闸门（纯函数，状态由调用方持久化）。防无限重查的三道闸：
   *  1) 已确认过的分歧：重查后链上仍是 chainSig、宿主仍是 hostSig → 记 ack，ackTtl 内同一对不再查。
   *     GMGN 与后端解析口径永久不同（平台抽成、第三方工具、取整、Genius 标签……）就停在这里。
   *     ack 最多记 4 个宿主签名，宿主在几种半包之间来回跳也不会轮流触发。
   *  2) 每个币 cooldown 内最多 1 次。
   *  3) 每个币 window 内最多 maxPerWindow 次（硬上限，不管签名怎么变）。
   * row: { rt?: number[], ack?: string[], cs?: string, at?: number }
   */
  const REFRESH_GATE_DEFAULTS = Object.freeze({
    cooldownMs: 6 * 60 * 60 * 1000,
    windowMs: 7 * 24 * 60 * 60 * 1000,
    maxPerWindow: 3,
    ackTtlMs: 7 * 24 * 60 * 60 * 1000,
    ackMax: 4
  });

  function refreshGateOpts(opts) {
    return { ...REFRESH_GATE_DEFAULTS, ...(opts && typeof opts === "object" ? opts : {}) };
  }

  function refreshGate(row, now, hostSig, chainSig, opts) {
    const o = refreshGateOpts(opts);
    const r = row && typeof row === "object" ? row : {};
    if (
      r.cs === chainSig &&
      Array.isArray(r.ack) &&
      r.ack.indexOf(hostSig) !== -1 &&
      now - (Number(r.at) || 0) < o.ackTtlMs
    ) {
      return { ok: false, reason: "acked" };
    }
    const rts = (Array.isArray(r.rt) ? r.rt : []).filter(
      (t) => Number(t) > 0 && now - Number(t) < o.windowMs
    );
    if (rts.length >= o.maxPerWindow) return { ok: false, reason: "cap" };
    const last = rts.length ? Math.max(...rts) : 0;
    if (last && now - last < o.cooldownMs) return { ok: false, reason: "cooldown" };
    return { ok: true, reason: "" };
  }

  function noteRefreshSent(row, now, opts) {
    const o = refreshGateOpts(opts);
    const r = row && typeof row === "object" ? { ...row } : {};
    const rts = (Array.isArray(r.rt) ? r.rt : []).filter(
      (t) => Number(t) > 0 && now - Number(t) < o.windowMs
    );
    rts.push(now);
    r.rt = rts.slice(-o.maxPerWindow);
    return r;
  }

  function noteRefreshAck(row, now, hostSig, chainSig, opts) {
    const o = refreshGateOpts(opts);
    const r = row && typeof row === "object" ? { ...row } : {};
    const same = r.cs === chainSig && now - (Number(r.at) || 0) < o.ackTtlMs;
    const list = same && Array.isArray(r.ack) ? r.ack.filter((s) => s !== hostSig) : [];
    list.push(hostSig);
    r.ack = list.slice(-o.ackMax);
    r.cs = chainSig;
    r.at = now;
    return r;
  }

  // ---------- Flap 分配税收金库（Split Vault） ----------
  // js-mcp 2026-11：GMGN s_tal（WSS 与 HTTP 都有）带 vault_factory；GMGN 用
  // /api/v1/flap_vault_factory_names 把它译成「分配税收金库」（en "Split Vault"）。
  // 这种金库由管理员把税分给任意 EVM 地址（HTTP flap_tax_vault.split_recipients），
  // 实际等于给税收钱包。分给谁只有 HTTP 有，这里只认金库类型。
  const SPLIT_VAULT_FACTORIES = new Set(["0xfab75dc774cb9b38b91749b8833360b46a52345f"]);

  /** extra：宿主名单里 en="Split Vault" 的工厂（GMGN 新增工厂时不用发版）。 */
  function isSplitVaultFactory(addr, extra) {
    const a = evmAddr40(addr);
    if (!a) return false;
    if (SPLIT_VAULT_FACTORIES.has(a)) return true;
    return Boolean(extra && typeof extra.has === "function" && extra.has(a));
  }

  /** 收款钱包：market/fee/dev/founder/creator，以及 marketing_recipients。不收代币 CA。 */
  function collectTaxRecvFields(out, seen, obj) {
    if (!obj || typeof obj !== "object") return;
    pushTaxRecvAddr(out, seen, obj.market_address);
    pushTaxRecvAddr(out, seen, obj.fee_receiver);
    pushTaxRecvAddr(out, seen, obj.vault_address);
    pushTaxRecvAddr(out, seen, obj.dev_address);
    pushTaxRecvAddr(out, seen, obj.founder_address);
    pushTaxRecvAddr(out, seen, obj.creator);
    pushTaxRecvAddr(out, seen, obj.creator_address);
    pushTaxRecvAddr(out, seen, obj.d_ct);
    const recs = obj.marketing_recipients;
    if (!Array.isArray(recs)) return;
    for (let i = 0; i < recs.length; i += 1) {
      const row = recs[i];
      // Flap 平台抽成不是资金接收方，不进白名单/黑名单匹配。
      if (isFlapPlatformRecipient(row)) continue;
      if (!row || typeof row !== "object") {
        pushTaxRecvAddr(out, seen, row);
        continue;
      }
      pushTaxRecvAddr(out, seen, row.address);
      pushTaxRecvAddr(out, seen, row.addr);
      pushTaxRecvAddr(out, seen, row.wallet);
    }
  }

  function taxRecvAddresses(item, talOrExtra) {
    const out = [];
    const seen = new Set();
    collectTaxRecvFields(out, seen, talOrExtra);
    collectTaxRecvFields(out, seen, item);
    if (item && typeof item === "object") {
      collectTaxRecvFields(out, seen, item.f);
      collectTaxRecvFields(out, seen, item.meta);
      if (item.launchpad_extra && item.launchpad_extra !== talOrExtra) {
        collectTaxRecvFields(out, seen, item.launchpad_extra);
      }
      const meta = item.meta;
      if (
        meta &&
        typeof meta === "object" &&
        meta.launchpad_extra &&
        meta.launchpad_extra !== talOrExtra
      ) {
        collectTaxRecvFields(out, seen, meta.launchpad_extra);
      }
    }
    return out;
  }

  /** allow 为 Set（已规范化）或 {address,enabled}[]。空名单 / 规则关闭 → false。 */
  function taxRecvAllowHit(allow, addrs) {
    if (!allow || addrs == null) return false;
    const list = Array.isArray(addrs) ? addrs : [addrs];
    if (!list.length) return false;
    const asSet = typeof Set !== "undefined" && allow instanceof Set;
    if (asSet) {
      if (!allow.size) return false;
    } else if (!Array.isArray(allow) || !allow.length) {
      return false;
    }
    for (let i = 0; i < list.length; i += 1) {
      const a = evmAddr40(list[i]);
      if (!a) continue;
      if (asSet) {
        if (allow.has(a)) return true;
        continue;
      }
      for (let j = 0; j < allow.length; j += 1) {
        const r = allow[j];
        if (r && typeof r === "object" && r.enabled === false) continue;
        const raw = r && typeof r === "object" ? r.address || r.addr : r;
        if (evmAddr40(raw) === a) return true;
      }
    }
    return false;
  }

  function taxInnerReuseStep(prev, href, sig) {
    if (prev && prev.href && href && prev.href !== href) {
      const stale = Boolean(sig) && sig === prev.sig;
      return { stale, next: { href, sig: stale ? prev.sig : sig, frozen: stale } };
    }
    if (prev && prev.frozen && prev.href === href) {
      if (sig === prev.sig) return { stale: true, next: prev };
      return { stale: false, next: { href, sig, frozen: false } };
    }
    return { stale: false, next: { href, sig, frozen: false } };
  }

  const api = Object.freeze({
    ver: CORE_VER,
    TARGET_TOKEN_RE,
    GENIUS_FUN_SUFFIX_RE,
    FOUR_POOL_SUFFIX_RE,
    FLAP_CAS20_RE,
    PLATFORMS,
    platformFromLaunchpad,
    platformSpec,
    platformFromSuffix,
    suffixLaunchpadMismatch,
    taxDetailUrl,
    ratioToBps,
    pctToBps,
    isPureVaultShares,
    feeEntryIsPureVault,
    geniusCreatorRecvKind,
    geniusDevGetsTax,
    namedTaxFundKind,
    reclassNamedTaxFund,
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
    normalizeFlapHook,
    gmgnFlapHookKind,
    flapHookLabel,
    flapHookInfoUrl,
    gmgnDisplayedTaxBps,
    debotDisplayedTaxBps,
    dedupeBasketAssets,
    normalizeBasketAssets,
    basketDisplaySymbols,
    basketSymbolsReady,
    basketLikelyTruncated,
    isSingleAssetStockVault,
    mergeBasketWithTaxDomSymbols,
    suffixRulesMatch,
    gmgnDevCreatedCount,
    gmgnDevCreatedCountFromApi,
    taxRecvAddresses,
    taxRecvAllowHit,
    isFlapPlatformRecipient,
    flapPlatformCutBps,
    stripFlapPlatformTal,
    foldThirdPartyToolTal,
    normalizeFlapGmgnTal,
    gmgnTalV2ToV1,
    gmgnPickTal,
    gmgnHasTal,
    allocBuckets,
    allocSig,
    hostChainAllocMismatch,
    refreshGate,
    noteRefreshSent,
    noteRefreshAck,
    REFRESH_GATE_DEFAULTS,
    isSplitVaultFactory,
    taxInnerReuseStep
  });
  try {
    Object.defineProperty(root, "__flapFeeCore", {
      value: api,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } catch (_def) {
    root.__flapFeeCore = api;
  }
  if (typeof module === "object" && module && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
