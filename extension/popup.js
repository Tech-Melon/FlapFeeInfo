(() => {
  const PREFS_KEY = "flapFeeInfo.displayPrefs.v1";
  const THEME_KEY = "flapFeeInfo.badgeTheme.v1";
  const SOLID_DARK_KEY = "flapFeeInfo.badgeSolidDark.v1";
  const BADGE_UPPER_KEY = "flapFeeInfo.badgeUpper.v1";
  const DARK_TRANSPARENT_KEY_LEGACY = "flapFeeInfo.badgeDarkTransparent.v1";
  const OFFSET_KEY = "flapFeeInfo.badgeOffset.v2";
  const DRAG_KEY = "flapFeeInfo.badgeDragEdit.v1";
  const UI_LANG_KEY = "flapFeeInfo.uiLang.v1";
  const TAX_RECV_HIDE_KEY = "flapFeeInfo.taxRecvHide.v1";
  const SUFFIX_HIDE_KEY = "flapFeeInfo.suffixHide.v1";
  const VAULT_HIDE_KEY = "flapFeeInfo.vaultHide.v1";
  /** 弹窗专用：总开关 + 👨‍🍳 那一项（页面只读 taxRecvHide / vaultHide 里推导出的 enabled） */
  const FILTER_UI_KEY = "flapFeeInfo.filterUi.v1";
  const SEARCH_HIDE_KEY = "flapFeeInfo.searchHide.v1";
  const CHART_JUMP_KEY = "flapFeeInfo.chartJump.v1";
  const DEFAULT_CHART_JUMP = { enabled: true, interval: "follow" };
  const CHART_JUMP_CHOICES = [
    ["follow", "chartJumpFollow"],
    ["15S", "chartJump15S"],
    ["30S", "chartJump30S"],
    ["1", "chartJump1m"],
    ["5", "chartJump5m"],
    ["60", "chartJump1H"],
    ["240", "chartJump4H"],
    ["1D", "chartJump1D"]
  ];
  const DEV_COUNT_MARK_KEY = "flapFeeInfo.devCountMark.v1";
  const TW_HANDLE_MARK_KEY = "flapFeeInfo.twHandleMark.v1";
  const SYMBOL_DUP_MARK_KEY = "flapFeeInfo.symbolDupMark.v1";
  const POOL_COLOR_KEY = "flapFeeInfo.poolColor.v1";
  const DIV_COLOR_KEY = "flapFeeInfo.divColor.v1";
  const SYMBOL_STYLE_KEY = "flapFeeInfo.symbolStyle.v1";
  const LICENSE_KEY = "flapFeeInfo.license.v1";
  const DEVICE_ID_KEY = "flapFeeInfo.deviceId.v1";
  // 0.9.13：workers.dev 已关，只用主域名（见 content.js API_BASES）。
  const LICENSE_API_BASES = ["https://taxinfo.tech-melon.top"];
  let licenseApiBase = LICENSE_API_BASES[0];
  const LICENSE_PURCHASE_URL = "https://t.me/TechMelon_Pay_bot?start=flap";
  const DEFAULT_THEME = "dark";
  const DEFAULT_TAX_RECV_HIDE = {
    enabled: false,
    thresholdPct: 100,
    allow: [],
    hideGenius: false
  };
  const TAX_RECV_ALLOW_MAX = 24;
  const TAX_RECV_NOTE_MAX = 32;
  const DEFAULT_SUFFIX_HIDE = { enabled: false, rules: [] };
  const DEFAULT_VAULT_HIDE = {
    enabled: false,
    hideTaxVault: false,
    hideStockVault: false,
    hideVaultToWallet: false,
    hideGenius: false,
    keepPureTaxVault: false
  };
  const DEFAULT_SEARCH_HIDE = { enabled: false };
  const DEFAULT_DEV_COUNT_MARK = { enabled: false, rules: [] };
  const DEFAULT_TW_HANDLE_MARK = { enabled: false, rules: [] };
  const DEFAULT_POOL_COLOR = { enabled: false, syncBorder: false, rules: [] };
  const POOL_COLOR_MAX = 24;
  const DEFAULT_SYMBOL_DUP_MARK = {
    enabled: false,
    waitDup: true,
    windowMin: 5,
    color: "#facc15"
  };
  const DEV_COUNT_MARK_MAX = 12;
  const TW_HANDLE_MARK_MAX = 24;
  const DEFAULT_LICENSE = { key: "" };
  const SUFFIX_HIDE_MAX_RULES = 24;
  const DEFAULT_OFFSETS = {
    gmgn: { enabled: false, x: 12, y: 8 },
    debot: { enabled: false, x: 12, y: 8 }
  };
  const OFFSET_MIN = -40;
  const OFFSET_MAX = 640;

  const I18N = {
    zh: {
      appTitle: "技术瓜FlapFeeInfo",
      appSub: "税收徽章 · 许可证 · 设置",
      backupBtn: "导入/导出",
      backupTitle: "导入 / 导出配置",
      backupHint:
        "导出当前设置（徽章、过滤、标记、许可证、完整包工具）。换浏览器导入即可。不含徽章缓存和设备 ID；导入密钥后可能要换绑。",
      backupExport: "导出",
      backupImport: "导入",
      backupExportOk: "已导出",
      backupImportOk: "已导入，正在刷新",
      backupImportBad: "文件无效，请选择本插件导出的 JSON",
      backupFail: "操作失败",
      catTools: "增强工具",
      catToolsDesc: "剪切板 · 搜索 · 阅读",
      catBadge: "徽章外观",
      catBadgeDesc: "主题、显示项、链、底池/分红着色",
      catFilter: "列表过滤",
      catFilterDesc: "首页与 K 线左侧「新创建」",
      catMark: "卡片标记",
      catMarkDesc: "发币次数 · 推特备注 · 重复代号",
      devCountSection: "Dev 发币次数",
      devCountHint:
        "仅 GMGN / Debot 战壕卡。GMGN 用创作者真实发币数：迁移后卡片 inner 有时多记 1，开启后按创作者再核对一次。Debot 仍用 ranks 的 created_count。左侧光条 + 「×次数」。比较符可选 < ≤ = ≥ >（默认 <）。多条命中时精确相等优先。",
      devCountEnableTitle: "启用发币次数标记",
      devCountEnableDesc: "左侧光条颜色自定义；次数贴在左侧色条旁",
      devCountMinPh: "次数",
      devCountHint2: "例：<10 绿色、=1 蓝色、>100 红色。最多 12 条。",
      devCountEmpty: "暂无规则，填写次数并选色后添加",
      twHandleSection: "推特备注（右侧色条）",
      twHandleHint:
        "仅 GMGN / Debot 战壕卡。扫一眼：左侧色条+×次数 = 发币次数；右侧色条 = 关注的号。GMGN 备注挂在推特预览图标右侧；Debot 挂在指标行第 2 个小图标后面。",
      twHandleEnableTitle: "启用推特标记",
      twHandleEnableDesc: "右侧色条颜色 + 预览图标旁备注名",
      twHandlePh: "@handle",
      twHandleNotePh: "备注·何一",
      twHandleHint2: "handle 不区分大小写，可带 @。最多 24 条。",
      twHandleEmpty: "暂无规则，填写 handle 与备注后添加",
      twHandleInvalid: "请填写有效 handle",
      twHandleDup: "已添加过",
      symbolDupSection: "新创建重复代号",
      symbolDupHint:
        "仅「新创建」列。按发布时间：先发的 symbol 上色（参考价值更高）。默认要等到出现第 2 个相同 symbol 才给最早那个上色，并在后发的代号左上角加红泡。",
      symbolDupEnableTitle: "启用重复代号标记",
      symbolDupEnableDesc: "只作用于 GMGN / Debot 新创建列",
      symbolDupWaitTitle: "等出现相同代号再标记",
      symbolDupWaitDesc: "默认开。关掉则第一次出现立刻上色，不再画红泡",
      symbolDupWindowLabel: "计数窗口（分钟）",
      symbolDupColorLabel: "首次颜色",
      searchHideTitle: "搜索框结果也屏蔽",
      searchHideDesc: "默认关。开启后，「按税收去向屏蔽」的规则同样作用于搜索弹层",
      chartJumpSection: "K线创建跳转",
      chartJumpHint:
        "GMGN K 线底部「✦创建」。默认跟随正在看的周期。周期取一次请求就能从创建拿到现在的最细档（GMGN 一次最多约 1 万根），从创建算起：2.5 小时内可留 1 秒，37 小时内 15 秒，3 天内 30 秒，6 天内 1 分钟，31 天内 5 分钟，93 天内 15 分钟，187 天内 30 分钟，375 天内 1 小时，更久 4 小时。已经更粗则保持。下拉里选了更细的档也会按这个下限抬高。落在代币最开始有 K 线的地方，用来看创建时的成交；后面的迁移大涨不会被当成起点。之后可以一直向右拖到现在，实时 K 线照常更新。「↩当前」回到跳之前的周期和画面。",
      chartJumpEnableTitle: "启用创建跳转",
      chartJumpEnableDesc: "关掉后不显示按钮",
      chartJumpIntervalLabel: "跳转后的周期",
      chartJumpFollow: "跟随当前",
      chartJump1S: "1秒",
      chartJump3S: "3秒",
      chartJump5S: "5秒",
      chartJump15S: "15秒",
      chartJump30S: "30秒",
      chartJump1m: "1分钟",
      chartJump3m: "3分钟",
      chartJump5m: "5分钟",
      chartJump15m: "15分钟",
      chartJump30m: "30分钟",
      chartJump1H: "1小时",
      chartJump4H: "4小时",
      chartJump12H: "12小时",
      chartJump1D: "1日",
      catPosition: "徽章位置",
      catPositionDesc: "坐标与拖拽",
      themeSection: "颜色主题",
      themeDark: "深色",
      themeDefault: "默认",
      themeHighContrast: "高对比",
      solidDarkTitle: "深色背景",
      solidDarkDesc: "仅「深色」主题可调：勾选=实心深底；默认=半透明配色",
      badgeUpperTitle: "代币名大写",
      badgeUpperDesc: "徽章里的代币名全部大写显示（如 FXion → FXION）；默认关",
      themeHintDefault: "深色可调背景；「高对比」固定实心深底+彩色字（不可调透明）。",
      themeHintDarkSolid: "深色 + 深色背景：实心深底（贴近卡片底色），彩色字边。",
      themeHintDarkTranslucent: "深色默认：半透明色底 + 彩色字（经典样式，无渐变）。",
      themeHintHighContrast: "高对比：固定实心深底 + 彩色字（不可调透明，保证清晰）。",
      prefSection: "显示项（默认全部开启）",
      prefSectionExpand: "显示项 · 点击展开",
      prefSectionCollapse: "显示项 · 点击收起",
      btnAllOn: "全部开启",
      btnAllOff: "全部关闭",
      pref_chainBsc_title: "BSC 链徽章",
      pref_chainBsc_desc: "Flap 8888/7777、Four.meme ffff 税币",
      pref_chainRh_title: "Robinhood 链徽章",
      pref_chainRh_desc: "GMGN / Debot 的 pons v2",
      posSection: "徽章位置",
      searchBadgePosLabel: "GMGN 搜索框徽章",
      searchBadgePosL: "L 上方（默认）",
      searchBadgePosMc: "MC 上方",
      searchBadgePosV: "V 上方",
      offsetHintHtml:
        "<strong>默认</strong>：贴合税率（Tax）旁，无需配置。<br />" +
        "<strong>卡片坐标 / 拖拽</strong>：GMGN 首页战壕与 <strong>K 线页左侧战壕列表</strong>共用同一套坐标；Debot/Gungnir /meme 另存。" +
        "<strong>K 线顶栏总税率</strong>始终贴合，不走坐标。<br />" +
        "坐标相对小卡片左上角。Robinhood 等非 bsc 链不扫描。",
      dragTitle: "页面内拖拽定位",
      dragDesc: "开启后拖一次徽章；松手写入坐标、同步全站并自动关闭拖拽",
      useCardCoords: "使用卡片坐标",
      btnResetOffset: "恢复默认（贴税率旁）",
      footerHint: "主题/显示项即时刷新。坐标模式关闭时徽章贴 Tax；开启后相对卡片左上角绝对定位。",
      statusGmgnTax: "GMGN 贴税率",
      statusGmgnCoord: "GMGN 坐标",
      statusDebotTax: "Debot 贴税率",
      statusDebotCoord: "Debot 坐标",
      statusDragging: "拖拽中",
      statusReset: "已恢复默认（贴税率旁）",
      pref_pool_title: "底池报价",
      pref_pool_desc: "🦋Flap / 🖐️Four / 🪙其它",
      poolColorSection: "底池与分红着色",
      poolColorHint:
        "一条规则同时用于底池（左）和分红（右）。同一代币共用颜色。BNB / ETH / USD* 底池且分红是别的币时，整枚文字跟分红色；分红没设色则仍用底池色。底纹仍跟 💎/👨‍🍳。BNCB 与 BNB 分开匹配。",
      poolColorSyncBorderTitle: "边框颜色一起变更",
      poolColorSyncBorderDesc: "默认关：外框仍跟 💎/👨‍🍳。开启后边框跟代币色，底纹仍跟类型",
      poolColorEnableTitle: "启用着色",
      poolColorEnableDesc: "命中后改显示名，并给对应半边文字上色",
      poolColorNamePh: "QQQB / BNB",
      poolColorLabelPh: "纳指（可空）",
      poolColorHint2: "最多 24 条。同名只保留一条。QQQ 这类特色底池仍用底池色。关掉「底池报价」则不改左边。",
      poolColorEmpty: "暂无规则，输入原名、可选显示名并选颜色后添加",
      poolColorInvalid: "输入 QQQB、BNB、USD1 等代币原名",
      poolColorDup: "该名称已添加",
      pref_holder_title: "持有人分红",
      pref_holder_desc: "dividend 分配",
      pref_creator_title: "创作者/营销",
      pref_creator_desc: "非 vault 的 market",
      pref_gift_title: "金库 vault",
      pref_gift_desc: "gift / 币股等",
      pref_giggle_title: "Giggle 慈善",
      pref_giggle_desc: "Four.meme Giggle Academy",
      pref_binance_title: "Binance 慈善",
      pref_binance_desc: "Four.meme Binance charity",
      pref_basket_title: "币股分红资产",
      pref_basket_desc: "📈 展示篮子成分（SPCX&TSLA…）",
      pref_openTaxinfo_title: "点击徽章打开详情",
      pref_openTaxinfo_desc: "Flap→flap.sh；Four ffff→four.meme 代币页",
      pref_hoverTip_title: "悬停显示详细信息",
      pref_hoverTip_desc: "默认关闭；勾选后鼠标停在徽章上弹出浮窗",
      pref_burn_title: "销毁",
      pref_burn_desc: "deflation",
      pref_lp_title: "回流 LP",
      pref_lp_desc: "加池流动性",
      pref_payoutArrow_title: "分发币种标注",
      pref_payoutArrow_desc: "最大份额 →SYMBOL",
      pref_unknown_title: "未知/未分配",
      pref_unknown_desc: "链上无有效分配时",
      taxRecvThresholdLabel: "Dev 份额 ≥",
      taxRecvThresholdLabelGt: "Dev 份额 >",
      taxRecvAllowLabel: "收款地址白名单",
      taxRecvAllowPh: "0x… 收款地址",
      taxRecvAllowHint:
        "税打到这些地址的币，👨‍🍳 那一项不挡（信任的项目方钱包可以放这里）。备注只给自己看。最多 24 条。",
      taxRecvAllowNotePh: "备注",
      taxRecvAllowEmpty: "还没有白名单地址。",
      taxRecvAllowInvalid: "请粘贴完整 0x 地址（40 位 hex）",
      taxRecvAllowDup: "已添加过",
      vaultHideToWalletTitle: "🎁 其实给钱包",
    vaultHideToWalletDesc: "徽章是 🎁，但 GMGN 写「分配税收金库」：税进去后马上转给钱包",
    vaultHideStockTitle: "币股金库",
      vaultHideStockDesc: "Flap 币股（NVDA / FXION 等股票篮子）",
      vaultHideGeniusTitle: "Genius.fun 全部隐藏",
    flowHideSection: "按税收去向屏蔽",
    flowHideHint: "看每个币的税最后流到哪里：给钱包的可以挡掉，给金库合约的可以留下。只作用于首页战壕和 K 线左侧「新创建」列；搜索框要另开上面「搜索框结果也屏蔽」。默认关闭，改设置后 GMGN 会刷新页面。",
    flowHideEnableTitle: "启用",
    flowHideEnableDesc: "总开关。关掉后下面的设置都保留，只是暂停生效",
    flowPresetLabel: "快速选择",
    flowPresetWallet: "只挡给钱包的（推荐）",
    flowPresetAll: "金库也挡",
    flowPresetCustom: "自定义",
    flowWalletTitle: "税给钱包 · 建议屏蔽",
    flowChefTitle: "税给 Dev / 营销钱包",
    flowChefDesc: "徽章里有 👨‍🍳。下面设 Dev 份额多少才挡",
    flowChefThresholdHint: "0% = 只要有 Dev 份额就挡；比如设 30%，Dev 拿 10% 的不挡。纯 💎 分红从来不挡。",
    flowGeniusChefTitle: "Genius 的 👨‍🍳 也挡",
    flowGeniusChefDesc: "Genius.fun 币的 Dev 份额也按上面的比例挡；它的 🎁 金库不受影响",
    flowVaultTitle: "税给金库合约 · 默认不挡",
    flowTaxVaultLabel: "🎁 税收金库（分红 / 回购 / 礼物等）",
    flowTaxVaultNone: "不挡",
    flowTaxVaultMixed: "只挡混合的",
    flowTaxVaultAll: "全挡",
    flowTaxVaultHint: "「只挡混合的」：税没有全进金库（如 🎁70%💎30%、🎁50%🔥50%）才挡；100% 进金库的（🎁→X）保留。",
      vaultHideGeniusDesc:
        "不管税给谁，Genius 的卡全都不显示",
      suffixHideSection: "自定义尾号屏蔽",
      suffixHideHint:
        "仅 BSC。隐藏指定十六进制尾号的 CA（可多条）。首页战壕与 K 线左侧「新创建」数据层过滤。默认关闭。改开关后 GMGN 会刷新页面。",
      suffixHideEnableTitle: "启用尾号屏蔽",
      suffixHideEnableDesc: "开启后按下方规则过滤列表",
      suffixAddPlaceholder: "如 0000 / dead",
      suffixAddBtn: "添加",
      suffixHideHint2: "例：添加 dead → 屏蔽所有以 dead 结尾的 0x 地址。最多 24 条；仅 hex 字符。",
      suffixRuleDel: "删除",
      suffixEmpty: "暂无规则，在下方输入尾号后添加",
      licenseGetKeyBtn: "去 TG Bot 获取密钥",
      licenseSection: "访问许可证",
      licenseHeroTitle: "访问许可证",
      licenseHeroSub: "即将收费，请先填密钥",
      licensePillFree: "未配置",
      licensePillActive: "已配置",
      licenseHint:
        "服务端已开启付费鉴权：未填密钥将无法显示徽章。在 TG Bot 购买 Flap 套餐（0.01 BNB/月）后粘贴密钥；一钥绑定本 Chrome 配置，换机可点「换绑到此设备」。",
      licenseKeyLabel: "访问密钥",
      licenseKeyPlaceholder: "粘贴 TG Bot 发来的密钥",
      licenseSaveBtn: "验证并保存",
      licenseClearBtn: "清除",
      licenseRebindBtn: "换绑到此设备",
      licenseSaved: "验证通过，已保存",
      licenseCleared: "已清除",
      licenseEmpty: "未填写密钥",
      licenseInvalid: "密钥格式无效",
      licenseNotFound: "密钥无效或未开通 Flap，请粘贴 Bot 发的 12 位密钥",
      licenseBlocked: "许可证请求被拦截，请关闭广告拦截后重试",
      licenseNetwork: "连不上许可证服务，请检查网络后重试",
      licenseUnavailable: "许可证服务暂时不可用，请稍后重试",
      licenseVerifying: "正在验证…",
      licenseVerifyFail: "验证失败，请检查密钥或网络",
      licenseSaveFail: "验证通过，但本机保存失败，请重试",
      licenseExpired: "密钥已过期",
      licenseNoPerm: "密钥无 Flap 权限",
      licenseDeviceMismatch: "此密钥已绑定其它设备，可点「换绑到此设备」",
      licenseRebinding: "正在换绑…",
      licenseRebound: "已换绑到本设备",
      licenseRebindFail: "换绑失败，请稍后重试",
      licensePillVerified: "已验证",
      licenseHeroSubVerified: "密钥有效 · 点击展开可换绑或清除",
      licenseHeroSubFree: "即将收费，请先填密钥",
      licenseHeroSubActive: "已保存密钥 · 点击展开管理",
      suffixDup: "该尾号已存在",
      suffixInvalid: "请输入 1–12 位十六进制字符",
    },
    en: {
      appTitle: "TechMelon FlapFeeInfo",
      appSub: "Tax badges · License · Settings",
      backupBtn: "Backup",
      backupTitle: "Import / export settings",
      backupHint:
        "Export badge, filter, mark, license, and full-pack tools. Import on another browser. Cache and device ID are skipped; you may need to rebind the license key.",
      backupExport: "Export",
      backupImport: "Import",
      backupExportOk: "Exported",
      backupImportOk: "Imported — refreshing",
      backupImportBad: "Invalid file. Pick a JSON exported by this extension.",
      backupFail: "Could not complete",
      catTools: "Productivity",
      catToolsDesc: "Clipboard · Search · Reading",
      catBadge: "Badge look",
      catBadgeDesc: "Theme, display, chains, pool/dividend colors",
      catFilter: "List filters",
      catFilterDesc: "Home & K-line left New creation",
      catMark: "Card marks",
      catMarkDesc: "Dev count · Twitter notes · Repeat ticker",
      devCountSection: "Dev launch count",
      devCountHint:
        "GMGN and Debot trench cards. GMGN uses the creator's real launch count; a migrated token sometimes stays in the card inner count, so the chip checks once per creator. Debot still uses ranks created_count. Left bar + ×count. Choose < ≤ = ≥ > (default <). Exact match wins, then the tighter threshold.",
      devCountEnableTitle: "Mark by launch count",
      devCountEnableDesc: "Custom bar color; count chip beside the left bar",
      devCountMinPh: "count",
      devCountHint2: "e.g. <10 green, =1 blue, >100 red. Max 12 rules.",
      devCountEmpty: "No rules yet. Enter a count and pick a color.",
      twHandleSection: "Twitter note (right bar)",
      twHandleHint:
        "GMGN and Debot trench cards. Left bar + ×count = launch count; right bar = watched handle. On GMGN the note sits after the Twitter preview icon; on Debot after the second small icon in the stats row.",
      twHandleEnableTitle: "Mark Twitter handles",
      twHandleEnableDesc: "Right-bar color + note beside the preview icon",
      twHandlePh: "@handle",
      twHandleNotePh: "note",
      twHandleHint2: "Case-insensitive; @ optional. Max 24.",
      twHandleEmpty: "No rules yet. Add a handle and a note.",
      twHandleInvalid: "Enter a valid handle",
      twHandleDup: "Already added",
      symbolDupSection: "Repeat ticker on new creations",
      symbolDupHint:
        "New-creation column only. The earliest published ticker is highlighted (more useful as a reference). By default it waits for a 2nd same symbol, then colors the earliest and puts a red bubble on the later copies' top-left.",
      symbolDupEnableTitle: "Mark repeat tickers",
      symbolDupEnableDesc: "GMGN / Debot new-creation column only",
      symbolDupWaitTitle: "Wait for a duplicate before marking",
      symbolDupWaitDesc: "On by default. Off: color the first hit immediately, no red bubbles",
      symbolDupWindowLabel: "Window (minutes)",
      symbolDupColorLabel: "First-hit color",
      searchHideTitle: "Also hide in search",
      searchHideDesc: "Off by default. When on, the \"Hide by where tax goes\" rules also apply to the search overlay",
      chartJumpSection: "Jump to creation",
      chartJumpHint:
        "GMGN chart buttons. Follows the interval you are viewing. 1s is kept within 6 hours; finest is 15s within 36 hours, 30s within 3 days, 1m within 90 days, 5m until 180 days, 15m until 1 year, and 30m after that. A coarser interval stays. Picking a finer preset is raised the same way, so 1m on a token older than a year lands on 30m. The view lands on the earliest candles, so the opening trades are visible. A later migration pump is not the start. Right-drag in the creation view loads the next page. Back restores the previous interval and view.",
      chartJumpEnableTitle: "Enable creation jump",
      chartJumpEnableDesc: "Off hides the buttons",
      chartJumpIntervalLabel: "Interval after jump",
      chartJumpFollow: "Follow current",
      chartJump1S: "1s",
      chartJump3S: "3s",
      chartJump5S: "5s",
      chartJump15S: "15s",
      chartJump30S: "30s",
      chartJump1m: "1m",
      chartJump3m: "3m",
      chartJump5m: "5m",
      chartJump15m: "15m",
      chartJump30m: "30m",
      chartJump1H: "1H",
      chartJump4H: "4H",
      chartJump12H: "12H",
      chartJump1D: "1D",
      catPosition: "Badge position",
      catPositionDesc: "Coords & drag",
      themeSection: "Color theme",
      themeDark: "Dark",
      themeDefault: "Default",
      themeHighContrast: "High contrast",
      solidDarkTitle: "Solid dark fill",
      solidDarkDesc: "Dark theme only: on = solid card-like fill; off = translucent accents",
      badgeUpperTitle: "Uppercase token names",
      badgeUpperDesc: "Show token names in badges in uppercase (FXion → FXION); off by default",
      themeHintDefault:
        "Dark theme: optional solid fill. High contrast: always solid dark chip (no transparent).",
      themeHintDarkSolid: "Dark + solid fill: opaque chip near card background, accent text.",
      themeHintDarkTranslucent: "Dark default: translucent accent fill + colored text (no gradient).",
      themeHintHighContrast: "High contrast: fixed solid dark chip + colored text (not adjustable).",
      prefSection: "Display items (all on by default)",
      prefSectionExpand: "Display items · expand",
      prefSectionCollapse: "Display items · collapse",
      btnAllOn: "Enable all",
      btnAllOff: "Disable all",
      posSection: "Badge position",
      searchBadgePosLabel: "GMGN search badge",
      searchBadgePosL: "Above L (default)",
      searchBadgePosMc: "Above MC",
      searchBadgePosV: "Above V",
      offsetHintHtml:
        "<strong>Default</strong>: beside Tax chip, no setup.<br />" +
        "<strong>Card coords / drag</strong>: GMGN home trenches and <strong>K-line side trench list</strong> share one offset; Debot/Gungnir /meme stored separately. " +
        "<strong>K-line header tax rate</strong> always sticks, never uses coords.<br />" +
        "Offsets are px from the card top-left. Non-BSC chains (e.g. Robinhood) are not scanned.",
      dragTitle: "Drag to position",
      dragDesc: "Enable, drag one badge once; on release saves coords, syncs all, and turns drag off",
      useCardCoords: "Use card coords",
      btnResetOffset: "Reset (beside Tax)",
      footerHint:
        "Theme / display apply live. Coords off = beside Tax; on = absolute from card top-left.",
      statusGmgnTax: "GMGN beside Tax",
      statusGmgnCoord: "GMGN coords",
      statusDebotTax: "Debot beside Tax",
      statusDebotCoord: "Debot coords",
      statusDragging: "dragging",
      statusReset: "Reset to default (beside Tax)",
      pref_chainBsc_title: "BSC badges",
      pref_chainBsc_desc: "Flap 8888/7777 and Four.meme ffff tax tokens",
      pref_chainRh_title: "Robinhood badges",
      pref_chainRh_desc: "pons v2 on GMGN / Debot",
      pref_pool_title: "Pool quote",
      pref_pool_desc: "🦋Flap / 🖐️Four / 🪙other",
      poolColorSection: "Pool & dividend colors",
      poolColorHint:
        "One rule covers pool (left) and dividend (right). Same token shares color. BNB / ETH / USD* pools with a different payout take the dividend text color; if unset, fall back to the pool color. Fill still follows 💎/👨‍🍳. BNCB is not BNB.",
      poolColorSyncBorderTitle: "Also change border color",
      poolColorSyncBorderDesc: "Off: frame stays 💎/👨‍🍳. On: border follows token color; fill still follows fee type",
      poolColorEnableTitle: "Enable coloring",
      poolColorEnableDesc: "Rename and tint the matching half of the badge",
      poolColorNamePh: "QQQB / BNB",
      poolColorLabelPh: "alias (optional)",
      poolColorHint2: "Max 24 rules. Duplicate match names are ignored. Distinctive pools such as QQQ still use the pool color. Off if Pool quote display is hidden.",
      poolColorEmpty: "No rules yet — original name, optional alias, then color",
      poolColorInvalid: "Enter a ticker such as QQQB, BNB, USD1",
      poolColorDup: "That name is already added",
      pref_holder_title: "Holder dividend",
      pref_holder_desc: "dividend share",
      pref_creator_title: "Creator / marketing",
      pref_creator_desc: "non-vault market",
      pref_gift_title: "Vault gift",
      pref_gift_desc: "gift / equity, etc.",
      pref_giggle_title: "Giggle charity",
      pref_giggle_desc: "Four.meme Giggle Academy",
      pref_binance_title: "Binance charity",
      pref_binance_desc: "Four.meme Binance charity",
      pref_basket_title: "Equity basket",
      pref_basket_desc: "📈 show underlyings (SPCX&TSLA…)",
      pref_openTaxinfo_title: "Click badge to open",
      pref_openTaxinfo_desc: "Flap→flap.sh; Four ffff→four.meme token page",
      pref_hoverTip_title: "Hover details",
      pref_hoverTip_desc: "Off by default; show a popup when hovering a badge",
      pref_burn_title: "Burn",
      pref_burn_desc: "deflation",
      pref_lp_title: "LP recirculate",
      pref_lp_desc: "add liquidity",
      pref_payoutArrow_title: "Payout symbol",
      pref_payoutArrow_desc: "largest share →SYMBOL",
      pref_unknown_title: "Unknown",
      pref_unknown_desc: "no valid on-chain split",
      taxRecvThresholdLabel: "Dev share ≥",
      taxRecvThresholdLabelGt: "Dev share >",
      taxRecvAllowLabel: "Recipient allowlist",
      taxRecvAllowPh: "0x… recipient",
      taxRecvAllowHint:
        "Tokens paying tax to these addresses are not hidden for 👨‍🍳 (put trusted project wallets here). Notes are only for you. Up to 24.",
      taxRecvAllowNotePh: "note",
      taxRecvAllowEmpty: "No allowlist addresses yet.",
      taxRecvAllowInvalid: "Paste a full 0x address (40 hex chars)",
      taxRecvAllowDup: "Already added",
      vaultHideToWalletTitle: "🎁 that pays a wallet",
    vaultHideToWalletDesc: "Badge shows 🎁, but GMGN lists a Split Vault: tax is passed straight to a wallet",
    vaultHideStockTitle: "Equity vaults",
      vaultHideStockDesc: "Flap stock baskets (NVDA / FXION etc.)",
      vaultHideGeniusTitle: "Hide all Genius.fun",
    flowHideSection: "Hide by where tax goes",
    flowHideHint: "Looks at where each token's tax ends up: hide the ones paying wallets, keep the ones paying vault contracts. Applies to the home trenches and the K-line left New creation list; turn on \"Also hide in search\" above for search. Off by default; GMGN reloads after changes.",
    flowHideEnableTitle: "Enable",
    flowHideEnableDesc: "Master switch. Turning it off keeps the settings below and just pauses them",
    flowPresetLabel: "Quick pick",
    flowPresetWallet: "Only tax to wallets (recommended)",
    flowPresetAll: "Vaults too",
    flowPresetCustom: "Custom",
    flowWalletTitle: "Tax to wallets · hide",
    flowChefTitle: "Tax to Dev / marketing wallet",
    flowChefDesc: "Badge has 👨‍🍳. Set below how big the Dev share must be",
    flowChefThresholdHint: "0% = hide whenever Dev gets anything; e.g. 30% keeps a token where Dev gets 10%. Pure 💎 holder rewards are never hidden.",
    flowGeniusChefTitle: "Also Genius 👨‍🍳",
    flowGeniusChefDesc: "Genius.fun Dev shares use the same threshold; its 🎁 vaults are unaffected",
    flowVaultTitle: "Tax to vault contracts · kept by default",
    flowTaxVaultLabel: "🎁 Tax vaults (dividend / buyback / gift…)",
    flowTaxVaultNone: "Keep",
    flowTaxVaultMixed: "Hide mixed only",
    flowTaxVaultAll: "Hide all",
    flowTaxVaultHint: "\"Hide mixed only\": hide when not all tax goes to the vault (🎁70%💎30%, 🎁50%🔥50%); 100% vault (🎁→X) stays.",
      vaultHideGeniusDesc:
        "Hide every Genius card, whoever gets the tax",
      suffixHideSection: "Custom CA suffix hide",
      suffixHideHint:
        "BSC only. Hide CAs ending with a hex suffix (multi-rule). Filters home trench and K-line left New creation. Off by default. GMGN reloads when this changes.",
      suffixHideEnableTitle: "Enable suffix hide",
      suffixHideEnableDesc: "Filter list by rules below",
      suffixAddPlaceholder: "e.g. 0000 / dead",
      suffixAddBtn: "Add",
      suffixHideHint2:
        "E.g. add dead → hide all 0x addresses ending in dead. Max 24 rules; hex only.",
      suffixRuleDel: "Del",
      suffixEmpty: "No rules yet — type a suffix below and add",
      licenseGetKeyBtn: "Get key from TG Bot",
      licenseSection: "License",
      licenseHeroTitle: "Access license",
      licenseHeroSub: "Paid mode — paste your TG bot key",
      licensePillFree: "Not set",
      licensePillActive: "Configured",
      licenseHint:
        "License is required to load badges. Buy the Flap plan in TG Bot (0.01 BNB/mo), paste the key here; one key per Chrome profile. Use Rebind on a new device.",
      licenseKeyLabel: "Access key",
      licenseKeyPlaceholder: "Paste key from TG Bot",
      licenseSaveBtn: "Verify & save",
      licenseClearBtn: "Clear",
      licenseRebindBtn: "Rebind to this device",
      licenseSaved: "Verified and saved",
      licenseCleared: "Cleared",
      licenseEmpty: "No key saved",
      licenseInvalid: "Invalid key format",
      licenseNotFound: "Key not found or Flap plan not active — paste the 12-char bot key",
      licenseBlocked: "License request blocked — disable ad blockers and retry",
      licenseNetwork: "Cannot reach license service — check your network",
      licenseUnavailable: "License service is temporarily unavailable — retry later",
      licenseVerifying: "Verifying…",
      licenseVerifyFail: "Verification failed — check key or network",
      licenseSaveFail: "Verified, but saving on this device failed — retry",
      licenseExpired: "Key expired",
      licenseNoPerm: "Key has no Flap permission",
      licenseDeviceMismatch: "Key bound to another device — use Rebind",
      licenseRebinding: "Rebinding…",
      licenseRebound: "Rebound to this device",
      licenseRebindFail: "Rebind failed — try again later",
      licensePillVerified: "Verified",
      licenseHeroSubVerified: "Key valid · expand to rebind or clear",
      licenseHeroSubFree: "Paid mode — paste your TG bot key",
      licenseHeroSubActive: "Key saved · expand to manage",
      suffixDup: "Suffix already exists",
      suffixInvalid: "Enter 1–12 hex characters",
    }
  };

  const PREF_KEYS = [
    "chainBsc",
    "chainRh",
    "pool",
    "holder",
    "creator",
    "gift",
    "giggle",
    "binance",
    "basket",
    "openTaxinfo",
    "hoverTip",
    "burn",
    "lp",
    "payoutArrow",
    "unknown"
  ];
  const PREF_EMOJI = {
    chainBsc: "🟡",
    chainRh: "🟢",
    pool: "🦋",
    holder: "💎",
    creator: "👨‍🍳",
    gift: "🎁",
    giggle: "🎓",
    binance: "💛",
    basket: "📈",
    openTaxinfo: "🔗",
    hoverTip: "💬",
    burn: "🔥",
    lp: "💧",
    payoutArrow: "→",
    unknown: "❓️"
  };

  const DEFAULT_PREFS = Object.fromEntries(
    PREF_KEYS.map((k) => [k, k === "hoverTip" ? false : true])
  );

  const listEl = document.getElementById("prefList");
  const btnAllOn = document.getElementById("btnAllOn");
  const btnAllOff = document.getElementById("btnAllOff");
  const themeDark = document.getElementById("themeDark");
  const themeLight = document.getElementById("themeLight");
  const solidDarkToggle = document.getElementById("solidDarkToggle");
  const solidDarkRow = document.getElementById("solidDarkRow");
  const badgeUpperToggle = document.getElementById("badgeUpperToggle");
  // 代币名大写：独立开关，只读写自己的键。
  try {
    chrome.storage.local.get([BADGE_UPPER_KEY], (items) => {
      void chrome.runtime?.lastError;
      if (badgeUpperToggle) badgeUpperToggle.checked = items?.[BADGE_UPPER_KEY] === true;
    });
  } catch {
    // ignore
  }
  badgeUpperToggle?.addEventListener("change", () => {
    try {
      chrome.storage.local.set({ [BADGE_UPPER_KEY]: badgeUpperToggle.checked === true }, () => {
        void chrome.runtime?.lastError;
      });
    } catch {
      // ignore
    }
  });
  const themeHint = document.getElementById("themeHint");
  const offsetHint = document.getElementById("offsetHint");
  const btnOffsetReset = document.getElementById("btnOffsetReset");
  const offsetStatus = document.getElementById("offsetStatus");
  const dragEditToggle = document.getElementById("dragEditToggle");
  const langToggle = document.getElementById("langToggle");
  const prefCollapseBtn = document.getElementById("prefCollapseBtn");
  const prefCollapseBody = document.getElementById("prefCollapseBody");
  const prefChevron = document.getElementById("prefChevron");
  const offsetInputs = Array.from(document.querySelectorAll(".offset-input"));
  const offsetEnables = Array.from(document.querySelectorAll(".offset-enable-input"));
  const offsetSteps = Array.from(document.querySelectorAll(".btn-step"));
  const offsetSites = Array.from(document.querySelectorAll(".offset-site"));
  const taxRecvEnabled = document.getElementById("taxRecvEnabled");
  const taxRecvHideGenius = document.getElementById("taxRecvHideGenius");
  const taxRecvHideGeniusRow = document.getElementById("taxRecvHideGeniusRow");
  const taxRecvThreshold = document.getElementById("taxRecvThreshold");
  const taxRecvThresholdRange = document.getElementById("taxRecvThresholdRange");
  const taxRecvThresholdRow = document.getElementById("taxRecvThresholdRow");
  const taxRecvAllowWrap = document.getElementById("taxRecvAllowWrap");
  const taxRecvAllowList = document.getElementById("taxRecvAllowList");
  const taxRecvAllowInput = document.getElementById("taxRecvAllowInput");
  const taxRecvAllowAdd = document.getElementById("taxRecvAllowAdd");
  const suffixHideEnabled = document.getElementById("suffixHideEnabled");
  const suffixRulesWrap = document.getElementById("suffixRulesWrap");
  const suffixRulesList = document.getElementById("suffixRulesList");
  const suffixAddInput = document.getElementById("suffixAddInput");
  const suffixAddBtn = document.getElementById("suffixAddBtn");
  const searchHideEnabled = document.getElementById("searchHideEnabled");
  const chartJumpEnabled = document.getElementById("chartJumpEnabled");
  const chartJumpInterval = document.getElementById("chartJumpInterval");
  const vaultHideStock = document.getElementById("vaultHideStock");
  const vaultHideGenius = document.getElementById("vaultHideGenius");
  const vaultHideToWallet = document.getElementById("vaultHideToWallet");
  const flowHideEnabled = document.getElementById("flowHideEnabled");
  const flowWalletGroup = document.getElementById("flowWalletGroup");
  const flowVaultGroup = document.getElementById("flowVaultGroup");
  const flowPresetInputs = [...document.querySelectorAll('input[name="flowPreset"]')];
  const taxVaultModeInputs = [...document.querySelectorAll('input[name="taxVaultMode"]')];
  const devCountEnabled = document.getElementById("devCountEnabled");
  const devCountRulesWrap = document.getElementById("devCountRulesWrap");
  const devCountRulesList = document.getElementById("devCountRulesList");
  const devCountMinInput = document.getElementById("devCountMinInput");
  const devCountOpSelect = document.getElementById("devCountOp");
  const devCountColorInput = document.getElementById("devCountColorInput");
  const devCountAddBtn = document.getElementById("devCountAddBtn");
  const twHandleEnabled = document.getElementById("twHandleEnabled");
  const twHandleRulesWrap = document.getElementById("twHandleRulesWrap");
  const twHandleRulesList = document.getElementById("twHandleRulesList");
  const twHandleInput = document.getElementById("twHandleInput");
  const twHandleNoteInput = document.getElementById("twHandleNoteInput");
  const twHandleColorInput = document.getElementById("twHandleColorInput");
  const twHandleAddBtn = document.getElementById("twHandleAddBtn");
  const poolColorSyncBorder = document.getElementById("poolColorSyncBorder");
  const poolColorEnabled = document.getElementById("poolColorEnabled");
  const poolColorRulesWrap = document.getElementById("poolColorRulesWrap");
  const poolColorRulesList = document.getElementById("poolColorRulesList");
  const poolColorNameInput = document.getElementById("poolColorNameInput");
  const poolColorPicker = document.getElementById("poolColorPicker");
  const poolColorAddBtn = document.getElementById("poolColorAddBtn");
  const poolColorLabelInput = document.getElementById("poolColorLabelInput");
  const symbolDupEnabled = document.getElementById("symbolDupEnabled");
  const symbolDupRulesWrap = document.getElementById("symbolDupRulesWrap");
  const symbolDupWait = document.getElementById("symbolDupWait");
  const symbolDupWindow = document.getElementById("symbolDupWindow");
  const symbolDupColor = document.getElementById("symbolDupColor");

  /** @type {{ gmgn: {enabled:boolean,x:number,y:number}, debot: {enabled:boolean,x:number,y:number} }} */
  let offsets = {
    gmgn: { ...DEFAULT_OFFSETS.gmgn },
    debot: { ...DEFAULT_OFFSETS.debot }
  };
  let dragEdit = false;
  let solidDark = false;
  let currentTheme = DEFAULT_THEME;
  let uiLang = "zh";
  let prefsState = { ...DEFAULT_PREFS };
  let prefsExpanded = false;
  let saveTimer = null;
  let taxRecvState = { ...DEFAULT_TAX_RECV_HIDE };
  /** { set, master, chef }：set=false 表示还没在新界面保存过（按旧设置推导） */
  let filterUiState = { set: false, master: false, chef: true };
  let taxRecvSaveTimer = null;
  let taxRecvSaveGen = 0;
  /** @type {{ enabled: boolean, rules: Array<{id:string, suffix:string, enabled:boolean}> }} */
  let suffixHideState = { enabled: false, rules: [] };
  let suffixHideSaveTimer = null;
  let vaultHideState = { ...DEFAULT_VAULT_HIDE };
  let searchHideState = { ...DEFAULT_SEARCH_HIDE };
  let searchHideSaveTimer = null;
  let chartJumpState = { ...DEFAULT_CHART_JUMP };
  let chartJumpSaveTimer = null;
  let devCountMarkState = { ...DEFAULT_DEV_COUNT_MARK };
  let devCountSaveTimer = null;
  let twHandleMarkState = { ...DEFAULT_TW_HANDLE_MARK };
  let poolColorState = { ...DEFAULT_POOL_COLOR };
  let poolColorSaveTimer = null;
  let twHandleSaveTimer = null;
  let symbolDupMarkState = { ...DEFAULT_SYMBOL_DUP_MARK };
  let symbolDupSaveTimer = null;

  function t(key) {
    const pack = I18N[uiLang] || I18N.zh;
    return pack[key] != null ? pack[key] : I18N.zh[key] || key;
  }

  function clampOffset(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.max(OFFSET_MIN, Math.min(OFFSET_MAX, Math.round(v)));
  }

  function normalizePrefs(raw) {
    const out = { ...DEFAULT_PREFS };
    if (raw && typeof raw === "object") {
      for (const key of PREF_KEYS) {
        if (typeof raw[key] === "boolean") out[key] = raw[key];
      }
    }
    return out;
  }

  function normalizeTheme(raw) {
    return raw === "light" ? "light" : DEFAULT_THEME;
  }

  function normalizeLang(raw) {
    return raw === "en" ? "en" : "zh";
  }

  function normalizeEvmAllowAddress(raw) {
    const s = String(raw || "").trim().toLowerCase();
    const m = s.match(/0x[a-f0-9]{40}/);
    if (m) return m[0];
    const hex = s.replace(/^0x/, "").replace(/[^a-f0-9]/g, "");
    if (hex.length === 40) return `0x${hex}`;
    return "";
  }

  function shortAllowAddress(addr) {
    const a = String(addr || "");
    if (a.length < 12) return a;
    return `${a.slice(0, 6)}…${a.slice(-4)}`;
  }

  function normalizeAllowNote(raw) {
    return String(raw == null ? "" : raw)
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, TAX_RECV_NOTE_MAX);
  }

  function normalizeTaxRecvHide(raw) {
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
      const note = normalizeAllowNote(row && typeof row === "object" ? row.note : "");
      if (note) item.note = note;
      out.allow.push(item);
    }
    return out;
  }

  function normalizeSuffixRule(raw, idx) {
    const id =
      raw && typeof raw.id === "string" && raw.id
        ? raw.id
        : `r${Date.now().toString(36)}_${idx || 0}`;
    let suffix = String(raw?.suffix || "")
      .trim()
      .toLowerCase()
      .replace(/^0x/, "")
      .replace(/[^a-f0-9]/g, "")
      .slice(0, 12);
    return {
      id,
      suffix,
      enabled: raw?.enabled !== false
    };
  }

  function normalizeVaultHide(raw) {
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

  function normalizeSearchHide(raw) {
    return { enabled: raw && raw.enabled === true };
  }

  function normalizeChartJump(raw) {
    const interval = raw && typeof raw.interval === "string" ? raw.interval : "follow";
    const known = CHART_JUMP_CHOICES.some((row) => row[0] === interval);
    return {
      enabled: !raw || raw.enabled !== false,
      interval: known ? interval : "follow"
    };
  }

  function normalizeHexColor(raw, fallback) {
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

  function devCountOpLabel(op) {
    if (op === "lt") return "<";
    if (op === "lte") return "≤";
    if (op === "eq") return "=";
    if (op === "gt") return ">";
    return "≥";
  }

  function normalizeDevCountMark(raw) {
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
        id: String(r.id || `d${Date.now().toString(36)}_${i}`),
        op,
        min,
        color: normalizeHexColor(r.color, "#f59e0b"),
        enabled: r.enabled !== false
      });
    }
    return out;
  }

  function normalizePoolColorName(raw) {
    let s = String(raw || "").trim().replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "");
    if (!s) return "";
    if (/[\u4e00-\u9fff]/.test(s)) return s.slice(0, 6);
    // 匹配键不分大小写；0.9.19 起不剥尾缀 B / 版本号（插件按实际字符显示，旧规则仍兼容）
    s = s.toUpperCase();
    if (s === "WBNB") s = "BNB";
    return s.slice(0, 6);
  }

  function normalizeStyleAlias(raw) {
    const s = String(raw || "")
      .trim()
      .replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "");
    if (!s) return "";
    if (/[\u4e00-\u9fff]/.test(s)) return s.slice(0, 6);
    return s.toUpperCase().slice(0, 6);
  }

  function normalizePoolColor(raw) {
    const out = { enabled: false, syncBorder: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    out.syncBorder = raw.syncBorder === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < POOL_COLOR_MAX; i += 1) {
      const r = list[i] || {};
      const match = normalizePoolColorName(r.match || r.name);
      if (!match || seen.has(match)) continue;
      seen.add(match);
      out.rules.push({
        id: String(r.id || `p${Date.now().toString(36)}_${i}`),
        match,
        label: normalizeStyleAlias(r.label),
        color: normalizeHexColor(r.color, "#f0b90b"),
        enabled: r.enabled !== false
      });
    }
    return out;
  }

  function mergeSymbolStyleFromStorage(items) {
    if (
      items &&
      Object.prototype.hasOwnProperty.call(items, SYMBOL_STYLE_KEY) &&
      items[SYMBOL_STYLE_KEY] != null
    ) {
      return normalizePoolColor(items[SYMBOL_STYLE_KEY]);
    }
    const pool = normalizePoolColor(items?.[POOL_COLOR_KEY]);
    const div = normalizePoolColor(items?.[DIV_COLOR_KEY]);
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

  function normalizeTwHandle(raw) {
    return String(raw || "")
      .trim()
      .replace(/^https?:\/\/(www\.)?(twitter\.com|x\.com)\//i, "")
      .replace(/^@/, "")
      .split(/[/?#]/)[0]
      .replace(/\u2026|\.{2,}$/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "")
      .slice(0, 32);
  }

  function normalizeTwHandleMark(raw) {
    const out = { enabled: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < TW_HANDLE_MARK_MAX; i += 1) {
      const r = list[i] || {};
      const handle = normalizeTwHandle(r.handle);
      if (!handle || handle.length < 2 || seen.has(handle)) continue;
      seen.add(handle);
      const note = String(r.note || "").trim().slice(0, 16);
      out.rules.push({
        id: String(r.id || `t${Date.now().toString(36)}_${i}`),
        handle,
        note,
        color: normalizeHexColor(r.color, "#fbbf24"),
        enabled: r.enabled !== false
      });
    }
    return out;
  }

  function normalizeSymbolDupMark(raw) {
    const out = { ...DEFAULT_SYMBOL_DUP_MARK };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    out.waitDup = raw.waitDup !== false;
    const win = Math.floor(Number(raw.windowMin));
    out.windowMin = Number.isFinite(win) ? Math.max(1, Math.min(60, win)) : 5;
    out.color = normalizeHexColor(raw.color, DEFAULT_SYMBOL_DUP_MARK.color);
    return out;
  }

  function normalizeSuffixHide(raw) {
    const out = { enabled: false, rules: [] };
    if (!raw || typeof raw !== "object") return out;
    out.enabled = raw.enabled === true;
    const list = Array.isArray(raw.rules) ? raw.rules : [];
    const seen = new Set();
    for (let i = 0; i < list.length && out.rules.length < SUFFIX_HIDE_MAX_RULES; i++) {
      const r = normalizeSuffixRule(list[i], i);
      if (!r.suffix || r.suffix.length < 1) continue;
      if (seen.has(r.suffix)) continue;
      seen.add(r.suffix);
      out.rules.push(r);
    }
    return out;
  }


  function normalizeOffsets(raw) {
    const out = {
      gmgn: { ...DEFAULT_OFFSETS.gmgn },
      debot: { ...DEFAULT_OFFSETS.debot }
    };
    if (!raw || typeof raw !== "object") return out;
    for (const site of ["gmgn", "debot"]) {
      const o = raw[site];
      if (o && typeof o === "object") {
        out[site] = {
          enabled: o.enabled === true,
          x: clampOffset(o.x ?? DEFAULT_OFFSETS[site].x),
          y: clampOffset(o.y ?? DEFAULT_OFFSETS[site].y)
        };
      }
    }
    return out;
  }

  function extractLicenseKey(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return "";
    const hex12 = text.match(/\b[0-9a-fA-F]{12}\b/);
    if (hex12) return hex12[0].toLowerCase();
    const cleaned = text
      .replace(/🔑/g, " ")
      .replace(/密钥\s*[：:]/g, " ")
      .replace(/access\s*key\s*[：:]/gi, " ");
    const compact = cleaned.replace(/\s+/g, "");
    if (/^[A-Za-z0-9._~\-]{8,128}$/.test(compact)) return compact;
    const token = cleaned.match(/[A-Za-z0-9._~\-]{8,128}/);
    return token ? token[0] : "";
  }

  function normalizeLicense(raw) {
    const leftover = String(raw?.key || raw || "").trim();
    const key = extractLicenseKey(leftover);
    if (!key) return leftover ? null : { ...DEFAULT_LICENSE };
    return { key };
  }

  function saveLicense(state) {
    const normalized = normalizeLicense(state);
    if (!normalized) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [LICENSE_KEY]: normalized }, () => {
          resolve(chrome.runtime.lastError ? null : normalized);
        });
      } catch {
        resolve(null);
      }
    });
  }

  let licenseState = { ...DEFAULT_LICENSE };
  let licenseVerified = false;
  let licenseDeviceMismatch = false;
  let licenseCollapsed = false;
  let licenseBusy = false;
  const licenseHero = document.getElementById("licenseHero");
  const licenseToggle = document.getElementById("licenseToggle");
  const licenseChevron = document.getElementById("licenseChevron");
  const licenseBody = document.getElementById("licenseBody");
  const licenseHeroSub = document.getElementById("licenseHeroSub");
  const licenseKeyInput = document.getElementById("licenseKeyInput");
  const licenseSaveBtn = document.getElementById("licenseSaveBtn");
  const licenseClearBtn = document.getElementById("licenseClearBtn");
  const licenseRebindBtn = document.getElementById("licenseRebindBtn");
  const licenseStatus = document.getElementById("licenseStatus");
  const licensePill = document.getElementById("licensePill");
  const licenseGetKeyBtn = document.getElementById("licenseGetKeyBtn");

  function normalizeDeviceId(raw) {
    const id = String(raw?.id || raw || "")
      .trim()
      .toLowerCase();
    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
    ) {
      return id;
    }
    return "";
  }

  function ensureDeviceId() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([DEVICE_ID_KEY], (items) => {
          if (chrome.runtime.lastError) {
            resolve("");
            return;
          }
          let id = normalizeDeviceId(items?.[DEVICE_ID_KEY]);
          if (!id && typeof crypto !== "undefined" && crypto.randomUUID) {
            id = crypto.randomUUID().toLowerCase();
            chrome.storage.local.set({ [DEVICE_ID_KEY]: { id } });
          }
          resolve(id || "");
        });
      } catch {
        resolve("");
      }
    });
  }

  function licenseHeaders(key, deviceId) {
    const headers = { "Content-Type": "application/json" };
    if (key) headers.Authorization = `Bearer ${key}`;
    if (deviceId) headers["X-Flap-Device-Id"] = deviceId;
    return headers;
  }

  function mapLicenseError(code) {
    if (code === "license_expired") return t("licenseExpired");
    if (code === "license_no_flap_perm") return t("licenseNoPerm");
    if (code === "license_device_mismatch") return t("licenseDeviceMismatch");
    if (code === "license_invalid") return t("licenseNotFound");
    if (code === "license_blocked") return t("licenseBlocked");
    if (code === "license_network") return t("licenseNetwork");
    if (code === "license_check_failed" || code === "license_store_unavailable") {
      return t("licenseUnavailable");
    }
    if (
      code === "license_device_bind_failed" ||
      code === "license_device_required" ||
      code === "license_rebind_failed"
    ) {
      return t("licenseRebindFail");
    }
    if (code === "license_verify_failed") {
      return `${t("licenseVerifyFail")}（verify_failed）`;
    }
    return `${t("licenseVerifyFail")}（${code || "unknown"}）`;
  }

  function classifyLicenseHttpError(res, text, data) {
    if (data && typeof data === "object") {
      if (data.error_code === 1010 || data.error_name === "browser_signature_banned") {
        return "license_blocked";
      }
      if (data.error) return String(data.error);
    }
    const blob = String(text || "");
    if (
      res?.status === 403 ||
      /1010|just a moment|cloudflare|access denied/i.test(blob)
    ) {
      return "license_blocked";
    }
    return "license_network";
  }

  function isLicenseTransportError(code) {
    return code === "license_network" || code === "license_blocked";
  }

  let lastLicenseApiCallAt = 0;
  const LICENSE_API_MIN_INTERVAL_MS = 1000;

  async function callLicenseApi(path, key, deviceId, base) {
    const waitMs = lastLicenseApiCallAt + LICENSE_API_MIN_INTERVAL_MS - Date.now();
    if (waitMs > 0) {
      await sleepMs(waitMs);
    }
    lastLicenseApiCallAt = Date.now();
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: licenseHeaders(key, deviceId),
      body: "{}",
      cache: "no-store"
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!data || typeof data !== "object") {
      return {
        res,
        data: { ok: false, error: classifyLicenseHttpError(res, text, null) }
      };
    }
    if (!res.ok && !data.error) {
      data = { ...data, ok: false, error: classifyLicenseHttpError(res, text, data) };
    }
    return { res, data };
  }

  function sleepMs(ms) {
    return new Promise((resolve) => {
      window.setTimeout(resolve, ms);
    });
  }

  async function verifyLicenseKeyOnce(key, deviceId) {
    const bases = [
      licenseApiBase,
      ...LICENSE_API_BASES.filter((item) => item !== licenseApiBase)
    ];
    let last = {
      ok: false,
      error: "license_network",
      deviceMismatch: false
    };
    for (let i = 0; i < bases.length; i += 1) {
      const base = bases[i];
      try {
        const { res, data } = await callLicenseApi("/license/verify", key, deviceId, base);
        if (!res.ok || !data?.ok) {
          last = {
            ok: false,
            error: data?.error || "license_verify_failed",
            deviceMismatch: data?.error === "license_device_mismatch"
          };
          if (isLicenseTransportError(last.error) && i < bases.length - 1) continue;
          return last;
        }
        licenseApiBase = base;
        if (key && data.device_bound && data.device_match === false) {
          return { ok: false, error: "license_device_mismatch", deviceMismatch: true };
        }
        return { ok: true, data };
      } catch {
        last = { ok: false, error: "license_network", deviceMismatch: false };
        if (i < bases.length - 1) continue;
      }
    }
    return last;
  }

  function shouldRetryLicenseVerify(result) {
    const err = result?.error;
    return (
      err === "license_invalid" ||
      err === "license_network" ||
      err === "license_check_failed" ||
      err === "license_store_unavailable"
    );
  }

  async function verifyLicenseKey(key, deviceId) {
    const delays = [0, 400, 1200];
    let last = { ok: false, error: "license_verify_failed", deviceMismatch: false };
    for (let i = 0; i < delays.length; i += 1) {
      if (delays[i]) await sleepMs(delays[i]);
      try {
        last = await verifyLicenseKeyOnce(key, deviceId);
      } catch {
        last = { ok: false, error: "license_network", deviceMismatch: false };
      }
      if (last.ok) return last;
      if (!shouldRetryLicenseVerify(last)) return last;
    }
    return last;
  }

  async function rebindLicenseKey(key, deviceId) {
    const bases = [
      licenseApiBase,
      ...LICENSE_API_BASES.filter((item) => item !== licenseApiBase)
    ];
    let last = { ok: false, error: "license_rebind_failed" };
    for (let i = 0; i < bases.length; i += 1) {
      try {
        const { res, data } = await callLicenseApi("/license/rebind", key, deviceId, bases[i]);
        if (!res.ok || !data?.ok) {
          last = { ok: false, error: data?.error || "license_rebind_failed" };
          if (isLicenseTransportError(last.error) && i < bases.length - 1) continue;
          return last;
        }
        licenseApiBase = bases[i];
        return { ok: true, data };
      } catch {
        last = { ok: false, error: "license_network" };
        if (i < bases.length - 1) continue;
      }
    }
    return last;
  }

  function setLicenseStatus(msg, kind) {
    if (!licenseStatus) return;
    licenseStatus.textContent = msg || "";
    licenseStatus.classList.toggle("is-ok", kind === "ok");
    licenseStatus.classList.toggle("is-error", kind === "error");
  }

  function setLicenseCollapsed(on) {
    licenseCollapsed = on === true;
    if (licenseHero) licenseHero.classList.toggle("is-collapsed", licenseCollapsed);
    if (licenseToggle) licenseToggle.setAttribute("aria-expanded", licenseCollapsed ? "false" : "true");
    if (licenseChevron) licenseChevron.textContent = licenseCollapsed ? "▸" : "▾";
  }

  function toggleLicenseCollapsed() {
    setLicenseCollapsed(!licenseCollapsed);
  }

  function currentLicenseKey() {
    return String(licenseKeyInput?.value || licenseState.key || "").trim();
  }

  function updateLicenseRebindVisibility() {
    if (!licenseRebindBtn) return;
    const typed = currentLicenseKey();
    const show = Boolean(typed) && licenseDeviceMismatch === true;
    licenseRebindBtn.hidden = !show;
    const wrap = document.getElementById("licenseExtraActions");
    if (wrap) wrap.hidden = !show;
  }

  function updateLicenseHeroSub() {
    if (!licenseHeroSub) return;
    if (!licenseState.key) {
      licenseHeroSub.textContent = t("licenseHeroSubFree");
      return;
    }
    if (licenseVerified) {
      licenseHeroSub.textContent = t("licenseHeroSubVerified");
      return;
    }
    licenseHeroSub.textContent = t("licenseHeroSubActive");
  }

  function updateLicensePill() {
    if (!licensePill) return;
    if (!licenseState.key) {
      licensePill.dataset.state = "free";
      licensePill.textContent = t("licensePillFree");
      return;
    }
    if (licenseVerified) {
      licensePill.dataset.state = "verified";
      licensePill.textContent = t("licensePillVerified");
      return;
    }
    licensePill.dataset.state = "active";
    licensePill.textContent = t("licensePillActive");
  }

  function openLicensePurchasePage() {
    const url = LICENSE_PURCHASE_URL;
    try {
      if (chrome?.tabs?.create) {
        chrome.tabs.create({ url, active: true });
        return;
      }
    } catch (_tabs) {
      // ignore
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function setLicenseBusy(on) {
    licenseBusy = on === true;
    if (licenseSaveBtn) licenseSaveBtn.disabled = licenseBusy;
    if (licenseClearBtn) licenseClearBtn.disabled = licenseBusy;
    if (licenseRebindBtn) licenseRebindBtn.disabled = licenseBusy;
  }

  function renderLicenseUI(state, opts = {}) {
    licenseState = normalizeLicense(state) || { ...DEFAULT_LICENSE };
    if (licenseKeyInput && document.activeElement !== licenseKeyInput) {
      licenseKeyInput.value = licenseState.key || "";
    }
    if (opts.verified === true) licenseVerified = true;
    if (opts.verified === false) licenseVerified = false;
    if (opts.deviceMismatch === true) licenseDeviceMismatch = true;
    if (opts.deviceMismatch === false) licenseDeviceMismatch = false;
    updateLicensePill();
    updateLicenseHeroSub();
    updateLicenseRebindVisibility();
    if (!licenseState.key) {
      setLicenseStatus(t("licenseEmpty"));
      setLicenseCollapsed(false);
    }
  }

  async function applyLicenseVerificationResult(key, result, { collapseOnSuccess = true } = {}) {
    if (!result.ok) {
      licenseVerified = false;
      licenseDeviceMismatch = result.deviceMismatch === true;
      // 新设备验证冲突：先把密钥留在本机，才能显示并点击「换绑到此设备」
      if (licenseDeviceMismatch && key) {
        const saved = await saveLicense({ key });
        if (saved) licenseState = saved;
      }
      updateLicensePill();
      updateLicenseHeroSub();
      updateLicenseRebindVisibility();
      setLicenseStatus(mapLicenseError(result.error), "error");
      setLicenseCollapsed(false);
      return false;
    }

    licenseVerified = Boolean(key);
    licenseDeviceMismatch = false;
    const saved = await saveLicense(key ? { key } : { key: "" });
    if (!saved && key) {
      setLicenseStatus(t("licenseSaveFail"), "error");
      return false;
    }
    if (saved) licenseState = saved;
    updateLicensePill();
    updateLicenseHeroSub();
    updateLicenseRebindVisibility();
    if (key) {
      setLicenseStatus(t("licenseSaved"), "ok");
      if (collapseOnSuccess) setLicenseCollapsed(true);
    } else {
      setLicenseStatus(t("licenseEmpty"));
      setLicenseCollapsed(false);
    }
    return true;
  }

  async function onLicenseSave() {
    if (licenseBusy) return;
    const raw = licenseKeyInput?.value || "";
    const next = normalizeLicense({ key: raw });
    if (!next) {
      setLicenseStatus(t("licenseInvalid"), "error");
      setLicenseCollapsed(false);
      return;
    }

    if (!next.key) {
      await applyLicenseVerificationResult("", { ok: true, data: { free: true } });
      return;
    }

    setLicenseBusy(true);
    setLicenseStatus(t("licenseVerifying"));
    try {
      const deviceId = await ensureDeviceId();
      const result = await verifyLicenseKey(next.key, deviceId);
      await applyLicenseVerificationResult(next.key, result, { collapseOnSuccess: true });
    } catch {
      setLicenseStatus(t("licenseNetwork"), "error");
      setLicenseCollapsed(false);
    } finally {
      setLicenseBusy(false);
    }
  }

  async function onLicenseRebind() {
    if (licenseBusy) return;
    const key = String(licenseKeyInput?.value || licenseState.key || "").trim();
    const next = normalizeLicense({ key });
    if (!next?.key) {
      setLicenseStatus(t("licenseInvalid"), "error");
      return;
    }

    setLicenseBusy(true);
    setLicenseStatus(t("licenseRebinding"));
    try {
      const deviceId = await ensureDeviceId();
      if (!deviceId) {
        setLicenseStatus(t("licenseRebindFail"), "error");
        return;
      }
      const rebound = await rebindLicenseKey(next.key, deviceId);
      if (!rebound.ok) {
        setLicenseStatus(mapLicenseError(rebound.error) || t("licenseRebindFail"), "error");
        return;
      }
      // KV 读可能短暂落后于 put；换绑接口已成功就把本机当已绑定，避免误报失败。
      licenseDeviceMismatch = false;
      await applyLicenseVerificationResult(
        next.key,
        { ok: true, data: rebound.data || { device_rebound: true } },
        { collapseOnSuccess: true }
      );
      setLicenseStatus(t("licenseRebound"), "ok");
    } catch {
      setLicenseStatus(t("licenseRebindFail"), "error");
    } finally {
      setLicenseBusy(false);
    }
  }

  async function onLicenseClear() {
    if (licenseBusy) return;
    if (licenseKeyInput) licenseKeyInput.value = "";
    await saveLicense({ key: "" });
    licenseState = { ...DEFAULT_LICENSE };
    licenseVerified = false;
    licenseDeviceMismatch = false;
    updateLicensePill();
    updateLicenseHeroSub();
    updateLicenseRebindVisibility();
    setLicenseStatus(t("licenseCleared"), "ok");
    setLicenseCollapsed(false);
  }

  async function refreshStoredLicense() {
    if (!licenseState.key) {
      renderLicenseUI(licenseState);
      return;
    }
    setLicenseBusy(true);
    try {
      const deviceId = await ensureDeviceId();
      const result = await verifyLicenseKey(licenseState.key, deviceId);
      if (result.ok) {
        licenseVerified = true;
        licenseDeviceMismatch = false;
        updateLicensePill();
        updateLicenseHeroSub();
        updateLicenseRebindVisibility();
        setLicenseCollapsed(true);
      } else {
        licenseVerified = false;
        licenseDeviceMismatch = result.deviceMismatch === true;
        updateLicensePill();
        updateLicenseHeroSub();
        updateLicenseRebindVisibility();
        setLicenseStatus(mapLicenseError(result.error), "error");
        setLicenseCollapsed(false);
      }
    } catch {
      licenseVerified = false;
      updateLicensePill();
      updateLicenseHeroSub();
      setLicenseStatus(t("licenseNetwork"), "error");
      setLicenseCollapsed(false);
    } finally {
      setLicenseBusy(false);
    }
  }

  if (licenseToggle) licenseToggle.addEventListener("click", () => toggleLicenseCollapsed());
  if (licenseGetKeyBtn) {
    licenseGetKeyBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openLicensePurchasePage();
    });
  }
  if (licenseSaveBtn) licenseSaveBtn.addEventListener("click", () => void onLicenseSave());
  if (licenseClearBtn) licenseClearBtn.addEventListener("click", () => void onLicenseClear());
  if (licenseRebindBtn) licenseRebindBtn.addEventListener("click", () => void onLicenseRebind());
  if (licenseKeyInput) {
    licenseKeyInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void onLicenseSave();
      }
    });
    licenseKeyInput.addEventListener("input", () => {
      const typed = String(licenseKeyInput.value || "").trim();
      if (typed !== String(licenseState.key || "").trim()) {
        licenseDeviceMismatch = false;
      }
      updateLicenseRebindVisibility();
    });
  }

  const BACKUP_SKIP = new Set([
    DEVICE_ID_KEY,
    "flapFeeInfo.modeCache.v5",
    "flapFeeInfo.symbolDupSeen.v1",
    "flapFeeInfo.symbolDupSeen.v2",
    "flapFeeInfo.clipJump.chainCache.v2",
    "flapFeeInfo.clipJump.seen.v1",
    "flapFeeInfo.badgeDragEdit.v1",
    "flapFeeInfo.ownedDisableShareWorker",
    "flapFeeInfo.listFilterRefresh.v1",
    "flapFeeInfo.listFilterReload.v1",
    "flapFeeInfo.badgeDarkTransparent.v1"
  ]);

  function isBackupSettingKey(key) {
    if (typeof key !== "string" || !key.startsWith("flapFeeInfo.")) return false;
    if (BACKUP_SKIP.has(key)) return false;
    if (key.startsWith("flapFeeInfo.modeCache")) return false;
    return true;
  }

  function setBackupStatus(msg) {
    const el = document.getElementById("backupStatus");
    if (el) el.textContent = msg || "";
  }

  function backupStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  }

  function exportSettings() {
    try {
      chrome.storage.local.get(null, (all) => {
        if (chrome.runtime.lastError) {
          setBackupStatus(t("backupFail"));
          return;
        }
        const settings = {};
        const src = all && typeof all === "object" ? all : {};
        for (const key of Object.keys(src)) {
          if (!isBackupSettingKey(key)) continue;
          settings[key] = src[key];
        }
        const payload = {
          app: "FlapFeeInfo",
          format: 1,
          exportedAt: Date.now(),
          settings
        };
        const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], {
          type: "application/json"
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `FlapFeeInfo-settings-${backupStamp()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        setBackupStatus(t("backupExportOk"));
      });
    } catch {
      setBackupStatus(t("backupFail"));
    }
  }

  function importSettingsFromText(text) {
    let data;
    try {
      data = JSON.parse(String(text || ""));
    } catch {
      setBackupStatus(t("backupImportBad"));
      return;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      setBackupStatus(t("backupImportBad"));
      return;
    }
    if (data.app && data.app !== "FlapFeeInfo") {
      setBackupStatus(t("backupImportBad"));
      return;
    }
    const settings =
      data.settings && typeof data.settings === "object" && !Array.isArray(data.settings)
        ? data.settings
        : null;
    if (!settings) {
      setBackupStatus(t("backupImportBad"));
      return;
    }
    const next = {};
    for (const key of Object.keys(settings)) {
      if (!isBackupSettingKey(key)) continue;
      next[key] = settings[key];
    }
    if (!Object.keys(next).length) {
      setBackupStatus(t("backupImportBad"));
      return;
    }
    try {
      chrome.storage.local.set(next, () => {
        if (chrome.runtime.lastError) {
          setBackupStatus(t("backupFail"));
          return;
        }
        setBackupStatus(t("backupImportOk"));
        window.setTimeout(() => window.location.reload(), 400);
      });
    } catch {
      setBackupStatus(t("backupFail"));
    }
  }

  const backupMenuBtn = document.getElementById("backupMenuBtn");
  const backupMenu = document.getElementById("backupMenu");
  const backupExportBtn = document.getElementById("backupExportBtn");
  const backupImportBtn = document.getElementById("backupImportBtn");
  const backupImportFile = document.getElementById("backupImportFile");

  function setBackupMenuOpen(open) {
    const next = open === true;
    if (backupMenu) backupMenu.hidden = !next;
    if (backupMenuBtn) backupMenuBtn.setAttribute("aria-expanded", next ? "true" : "false");
  }

  backupMenuBtn?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const open = backupMenuBtn.getAttribute("aria-expanded") !== "true";
    setBackupMenuOpen(open);
  });
  document.addEventListener("click", (ev) => {
    if (!backupMenu || backupMenu.hidden) return;
    const node = ev.target;
    if (backupMenu.contains(node) || backupMenuBtn?.contains(node)) return;
    setBackupMenuOpen(false);
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    if (backupMenu && !backupMenu.hidden) setBackupMenuOpen(false);
  });
  backupExportBtn?.addEventListener("click", () => exportSettings());
  backupImportBtn?.addEventListener("click", () => backupImportFile?.click());
  backupImportFile?.addEventListener("change", () => {
    const file = backupImportFile.files && backupImportFile.files[0];
    backupImportFile.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => importSettingsFromText(String(reader.result || ""));
    reader.onerror = () => setBackupStatus(t("backupFail"));
    reader.readAsText(file, "utf-8");
  });

  function loadAll() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(
          [
            PREFS_KEY,
            THEME_KEY,
            SOLID_DARK_KEY,
            DARK_TRANSPARENT_KEY_LEGACY,
            OFFSET_KEY,
            DRAG_KEY,
            UI_LANG_KEY,
            TAX_RECV_HIDE_KEY,
            SUFFIX_HIDE_KEY,
            VAULT_HIDE_KEY,
            FILTER_UI_KEY,
            SEARCH_HIDE_KEY,
            CHART_JUMP_KEY,
            LICENSE_KEY,
            DEV_COUNT_MARK_KEY,
            TW_HANDLE_MARK_KEY,
            SYMBOL_DUP_MARK_KEY,
            SYMBOL_STYLE_KEY,
            POOL_COLOR_KEY,
            DIV_COLOR_KEY,
          ],
          (items) => {
            if (chrome.runtime.lastError) {
              resolve({
                prefs: { ...DEFAULT_PREFS },
                theme: DEFAULT_THEME,
                solidDark: false,
                offsets: normalizeOffsets(null),
                dragEdit: false,
                lang: "zh",
                taxRecv: { ...DEFAULT_TAX_RECV_HIDE },
                suffixHide: { ...DEFAULT_SUFFIX_HIDE },
                vaultHide: { ...DEFAULT_VAULT_HIDE },
                searchHide: { ...DEFAULT_SEARCH_HIDE },
                chartJump: { ...DEFAULT_CHART_JUMP },
                license: { ...DEFAULT_LICENSE },
                devCountMark: { ...DEFAULT_DEV_COUNT_MARK },
                twHandleMark: { ...DEFAULT_TW_HANDLE_MARK },
                symbolDupMark: { ...DEFAULT_SYMBOL_DUP_MARK },
                poolColor: { ...DEFAULT_POOL_COLOR },
              });
              return;
            }
            let solid = false;
            if (Object.prototype.hasOwnProperty.call(items || {}, SOLID_DARK_KEY)) {
              solid = items[SOLID_DARK_KEY] === true;
            } else if (
              Object.prototype.hasOwnProperty.call(items || {}, DARK_TRANSPARENT_KEY_LEGACY)
            ) {
              solid = items[DARK_TRANSPARENT_KEY_LEGACY] !== true;
            }
            resolve({
              prefs: normalizePrefs(items?.[PREFS_KEY]),
              theme: normalizeTheme(items?.[THEME_KEY]),
              solidDark: solid,
              offsets: normalizeOffsets(items?.[OFFSET_KEY]),
              dragEdit: items?.[DRAG_KEY] === true,
              lang: normalizeLang(items?.[UI_LANG_KEY]),
              taxRecv: normalizeTaxRecvHide(items?.[TAX_RECV_HIDE_KEY]),
              suffixHide: normalizeSuffixHide(items?.[SUFFIX_HIDE_KEY]),
              vaultHide: normalizeVaultHide(items?.[VAULT_HIDE_KEY]),
              filterUi: items?.[FILTER_UI_KEY] || null,
              searchHide: normalizeSearchHide(items?.[SEARCH_HIDE_KEY]),
              chartJump: normalizeChartJump(items?.[CHART_JUMP_KEY]),
              license: normalizeLicense(items?.[LICENSE_KEY]) || { ...DEFAULT_LICENSE },
              devCountMark: normalizeDevCountMark(items?.[DEV_COUNT_MARK_KEY]),
              twHandleMark: normalizeTwHandleMark(items?.[TW_HANDLE_MARK_KEY]),
              symbolDupMark: normalizeSymbolDupMark(items?.[SYMBOL_DUP_MARK_KEY]),
              poolColor: mergeSymbolStyleFromStorage(items),
            });
          }
        );
      } catch {
        resolve({
          prefs: { ...DEFAULT_PREFS },
          theme: DEFAULT_THEME,
          solidDark: false,
          offsets: normalizeOffsets(null),
          dragEdit: false,
          lang: "zh",
          taxRecv: { ...DEFAULT_TAX_RECV_HIDE },
          suffixHide: { ...DEFAULT_SUFFIX_HIDE },
          vaultHide: { ...DEFAULT_VAULT_HIDE },
          searchHide: { ...DEFAULT_SEARCH_HIDE },
          chartJump: { ...DEFAULT_CHART_JUMP },
          license: { ...DEFAULT_LICENSE },
          devCountMark: { ...DEFAULT_DEV_COUNT_MARK },
          twHandleMark: { ...DEFAULT_TW_HANDLE_MARK },
          symbolDupMark: { ...DEFAULT_SYMBOL_DUP_MARK },
          poolColor: { ...DEFAULT_POOL_COLOR },
        });
      }
    });
  }

  function saveTaxRecvHide(state) {
    const normalized = normalizeTaxRecvHide(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [TAX_RECV_HIDE_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function taxRecvNoteInputFocused() {
    const el = document.activeElement;
    return !!(
      el &&
      el.classList &&
      el.classList.contains("tax-recv-note-input") &&
      taxRecvAllowList &&
      taxRecvAllowList.contains(el)
    );
  }

  function scheduleSaveTaxRecv(delayMs) {
    const gen = ++taxRecvSaveGen;
    if (taxRecvSaveTimer) window.clearTimeout(taxRecvSaveTimer);
    const wait = delayMs == null ? 120 : delayMs;
    taxRecvSaveTimer = window.setTimeout(async () => {
      taxRecvSaveTimer = null;
      taxRecvState.enabled = filterUiState.master === true && filterUiState.chef === true;
      const saved = await saveTaxRecvHide(taxRecvState);
      if (gen !== taxRecvSaveGen) return;
      if (taxRecvNoteInputFocused()) return;
      taxRecvState = saved;
      renderTaxRecvUI(taxRecvState);
    }, wait);
  }

  function syncTaxRecvThresholdLabel() {
    const el = document.querySelector('[data-i18n="taxRecvThresholdLabel"]');
    if (!el) return;
    el.textContent =
      Number(taxRecvState.thresholdPct) <= 0 ? t("taxRecvThresholdLabelGt") : t("taxRecvThresholdLabel");
  }

  function renderTaxRecvUI(state) {
    taxRecvState = normalizeTaxRecvHide(state);
    if (taxRecvEnabled) taxRecvEnabled.checked = filterUiState.chef === true;
    if (taxRecvHideGenius) taxRecvHideGenius.checked = taxRecvState.hideGenius === true;
    if (taxRecvHideGeniusRow) {
      taxRecvHideGeniusRow.classList.toggle("is-disabled", filterUiState.chef !== true);
    }
    renderFlowCommonUI();
    const thr = String(taxRecvState.thresholdPct);
    if (taxRecvThreshold) taxRecvThreshold.value = thr;
    if (taxRecvThresholdRange) taxRecvThresholdRange.value = thr;
    if (taxRecvThresholdRow) {
      taxRecvThresholdRow.classList.toggle("is-disabled", filterUiState.chef !== true);
    }
    syncTaxRecvThresholdLabel();
    if (!taxRecvAllowList) return;
    taxRecvAllowList.innerHTML = "";
    const allow = taxRecvState.allow || [];
    if (!allow.length) {
      const empty = document.createElement("div");
      empty.className = "suffix-empty";
      empty.textContent = t("taxRecvAllowEmpty");
      taxRecvAllowList.appendChild(empty);
      return;
    }
    for (const rule of allow) {
      const row = document.createElement("div");
      row.className = "suffix-rule-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = rule.enabled !== false;
      cb.title = rule.address;
      cb.addEventListener("change", () => {
        const r = taxRecvState.allow.find((x) => x.id === rule.id);
        if (!r) return;
        r.enabled = cb.checked === true;
        scheduleSaveTaxRecv();
      });
      const text = document.createElement("span");
      text.className = "suffix-rule-text tax-recv-addr" + (rule.enabled === false ? " is-off" : "");
      text.textContent = shortAllowAddress(rule.address);
      text.title = rule.address;
      const note = document.createElement("input");
      note.type = "text";
      note.className = "tax-recv-note-input";
      note.maxLength = TAX_RECV_NOTE_MAX;
      note.spellcheck = false;
      note.autocomplete = "off";
      note.placeholder = t("taxRecvAllowNotePh");
      note.title = t("taxRecvAllowNotePh");
      note.value = rule.note || "";
      note.setAttribute("data-rule-id", rule.id);
      note.addEventListener("input", () => {
        const r = taxRecvState.allow.find((x) => x.id === rule.id);
        if (!r) return;
        r.note = note.value;
        scheduleSaveTaxRecv();
      });
      note.addEventListener("blur", () => {
        const r = taxRecvState.allow.find((x) => x.id === rule.id);
        if (!r) return;
        const cleaned = normalizeAllowNote(note.value);
        r.note = cleaned;
        if (note.value !== cleaned) note.value = cleaned;
        scheduleSaveTaxRecv(0);
      });
      note.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") ev.preventDefault();
      });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "suffix-rule-del";
      del.textContent = t("suffixRuleDel");
      del.addEventListener("click", () => {
        taxRecvState.allow = taxRecvState.allow.filter((x) => x.id !== rule.id);
        scheduleSaveTaxRecv();
      });
      row.append(cb, text, note, del);
      taxRecvAllowList.appendChild(row);
    }
  }

  function readTaxRecvFromUI() {
    const thrRaw = Number(taxRecvThreshold?.value ?? taxRecvThresholdRange?.value ?? 100);
    filterUiState.chef = taxRecvEnabled?.checked === true;
    return normalizeTaxRecvHide({
      enabled: filterUiState.master === true && filterUiState.chef === true,
      thresholdPct: thrRaw,
      allow: taxRecvState.allow,
      hideGenius: taxRecvHideGenius?.checked === true
    });
  }

  function tryAddTaxRecvAllow() {
    if (!taxRecvAllowInput) return;
    const address = normalizeEvmAllowAddress(taxRecvAllowInput.value);
    if (!address) {
      taxRecvAllowInput.placeholder = t("taxRecvAllowInvalid");
      taxRecvAllowInput.value = "";
      return;
    }
    const exists = (taxRecvState.allow || []).some((r) => r.address === address);
    if (exists) {
      taxRecvAllowInput.placeholder = t("taxRecvAllowDup");
      taxRecvAllowInput.value = "";
      return;
    }
    if ((taxRecvState.allow || []).length >= TAX_RECV_ALLOW_MAX) return;
    taxRecvState.allow = [
      ...(taxRecvState.allow || []),
      { id: `a${Date.now().toString(36)}`, address, enabled: true }
    ];
    taxRecvAllowInput.value = "";
    taxRecvAllowInput.placeholder = t("taxRecvAllowPh");
    scheduleSaveTaxRecv();
  }

  function saveSuffixHide(state) {
    const normalized = normalizeSuffixHide(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [SUFFIX_HIDE_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSaveSuffixHide() {
    if (suffixHideSaveTimer) window.clearTimeout(suffixHideSaveTimer);
    suffixHideSaveTimer = window.setTimeout(async () => {
      suffixHideSaveTimer = null;
      suffixHideState = await saveSuffixHide(suffixHideState);
      renderSuffixHideUI(suffixHideState);
    }, 120);
  }

  function saveSearchHide(state) {
    const normalized = normalizeSearchHide(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [SEARCH_HIDE_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSaveSearchHide() {
    if (searchHideSaveTimer) window.clearTimeout(searchHideSaveTimer);
    searchHideSaveTimer = window.setTimeout(async () => {
      searchHideSaveTimer = null;
      searchHideState = await saveSearchHide(searchHideState);
      renderSearchHideUI(searchHideState);
    }, 120);
  }

  function renderSearchHideUI(state) {
    searchHideState = normalizeSearchHide(state);
    if (searchHideEnabled) searchHideEnabled.checked = searchHideState.enabled === true;
  }

  function saveChartJump(state) {
    const normalized = normalizeChartJump(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [CHART_JUMP_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSaveChartJump() {
    if (chartJumpSaveTimer) window.clearTimeout(chartJumpSaveTimer);
    chartJumpSaveTimer = window.setTimeout(async () => {
      chartJumpSaveTimer = null;
      chartJumpState = await saveChartJump(chartJumpState);
      renderChartJumpUI(chartJumpState);
    }, 120);
  }

  function renderChartJumpUI(state) {
    chartJumpState = normalizeChartJump(state);
    if (chartJumpEnabled) chartJumpEnabled.checked = chartJumpState.enabled === true;
    if (chartJumpInterval) {
      chartJumpInterval.textContent = "";
      CHART_JUMP_CHOICES.forEach((row) => {
        const option = document.createElement("option");
        option.value = row[0];
        option.textContent = t(row[1]);
        chartJumpInterval.appendChild(option);
      });
      chartJumpInterval.value = CHART_JUMP_CHOICES.some((row) => row[0] === chartJumpState.interval)
        ? chartJumpState.interval
        : "follow";
      chartJumpInterval.disabled = chartJumpState.enabled !== true;
    }
  }

  function renderVaultHideUI(state) {
    vaultHideState = normalizeVaultHide(state);
    if (vaultHideStock) vaultHideStock.checked = vaultHideState.hideStockVault === true;
    if (vaultHideGenius) vaultHideGenius.checked = vaultHideState.hideGenius === true;
    if (vaultHideToWallet) vaultHideToWallet.checked = vaultHideState.hideVaultToWallet === true;
    const mode = taxVaultModeOf(vaultHideState);
    taxVaultModeInputs.forEach((el) => {
      el.checked = el.value === mode;
    });
    renderFlowCommonUI();
  }

  function readVaultHideFromUI() {
    const mode = (taxVaultModeInputs.find((el) => el.checked) || {}).value || "none";
    const next = {
      hideTaxVault: mode !== "none",
      keepPureTaxVault: mode === "mixed",
      hideStockVault: vaultHideStock?.checked === true,
      hideGenius: vaultHideGenius?.checked === true,
      hideVaultToWallet: vaultHideToWallet?.checked === true
    };
    next.enabled = filterUiState.master === true && vaultHasAnyRule(next);
    return normalizeVaultHide(next);
  }

  // ---------------- 按税收去向屏蔽：弹窗层换算 ----------------
  // 页面只认 taxRecvHide.v1 / vaultHide.v1。这里把「总开关 + 各项」换算成两份设置：
  //   taxRecv.enabled = 总开关 && 👨‍🍳 那一项；vault.enabled = 总开关 && 任一金库项。
  //   税收金库三选一：不挡 = hideTaxVault 关；只挡混合 = 开 + keepPureTaxVault；全挡 = 开。
  function taxVaultModeOf(v) {
    if (!v || v.hideTaxVault !== true) return "none";
    return v.keepPureTaxVault === true ? "mixed" : "all";
  }

  function vaultHasAnyRule(v) {
    return Boolean(
      v &&
        (v.hideVaultToWallet === true ||
          v.hideTaxVault === true ||
          v.hideStockVault === true ||
          v.hideGenius === true)
    );
  }

  /** 还没在新界面保存过：按旧设置推导，行为保持不变。 */
  function deriveFilterUi(raw, tax, vault) {
    if (raw && typeof raw === "object" && raw.set === true) {
      return { set: true, master: raw.master === true, chef: raw.chef !== false };
    }
    // 旧规则：金库总开关开着但子项都没勾时按「税收金库全挡」处理，换算成显式选项。
    if (vault.enabled === true && !vaultHasAnyRule(vault)) {
      vault.hideTaxVault = true;
      vault.keepPureTaxVault = false;
    }
    // 旧金库总开关关着：子项当时都不生效，新界面里也按「都不挡」显示，免得保存后突然开始挡。
    if (vault.enabled !== true) {
      vault.hideTaxVault = false;
      vault.keepPureTaxVault = false;
      vault.hideStockVault = false;
      vault.hideGenius = false;
      vault.hideVaultToWallet = false;
    }
    const master = tax.enabled === true || vault.enabled === true;
    return { set: false, master, chef: master ? tax.enabled === true : true };
  }

  function flowPresetOf() {
    const v = vaultHideState;
    const base =
      filterUiState.chef === true &&
      v.hideVaultToWallet === true &&
      taxRecvState.hideGenius === true &&
      v.hideGenius !== true;
    if (!base) return "custom";
    const mode = taxVaultModeOf(v);
    if (mode === "none" && v.hideStockVault !== true) return "wallet";
    if (mode === "all" && v.hideStockVault === true) return "all";
    return "custom";
  }

  function applyFlowPreset(name) {
    if (name !== "wallet" && name !== "all") return;
    filterUiState.chef = true;
    taxRecvState.hideGenius = true;
    vaultHideState.hideVaultToWallet = true;
    vaultHideState.hideGenius = false;
    vaultHideState.hideTaxVault = name === "all";
    vaultHideState.keepPureTaxVault = false;
    vaultHideState.hideStockVault = name === "all";
  }

  function renderFlowCommonUI() {
    const on = filterUiState.master === true;
    if (flowHideEnabled) flowHideEnabled.checked = on;
    if (flowWalletGroup) flowWalletGroup.classList.toggle("is-disabled", !on);
    if (flowVaultGroup) flowVaultGroup.classList.toggle("is-disabled", !on);
    const preset = flowPresetOf();
    flowPresetInputs.forEach((el) => {
      el.checked = el.value === preset;
    });
  }

  /** 两份设置 + 弹窗状态一次写入（GMGN 只刷新一次页面）。 */
  let flowSaveTimer = null;
  function scheduleSaveFlow() {
    taxRecvState = normalizeTaxRecvHide({
      ...taxRecvState,
      enabled: filterUiState.master === true && filterUiState.chef === true
    });
    vaultHideState = normalizeVaultHide({
      ...vaultHideState,
      enabled: filterUiState.master === true && vaultHasAnyRule(vaultHideState)
    });
    filterUiState.set = true;
    renderTaxRecvUI(taxRecvState);
    renderVaultHideUI(vaultHideState);
    if (flowSaveTimer) window.clearTimeout(flowSaveTimer);
    flowSaveTimer = window.setTimeout(() => {
      flowSaveTimer = null;
      try {
        chrome.storage.local.set(
          {
            [TAX_RECV_HIDE_KEY]: taxRecvState,
            [VAULT_HIDE_KEY]: vaultHideState,
            [FILTER_UI_KEY]: { ...filterUiState }
          },
          () => void chrome.runtime?.lastError
        );
      } catch {
        // ignore
      }
    }, 120);
  }

  function onFlowControlChange() {
    taxRecvState = readTaxRecvFromUI();
    vaultHideState = readVaultHideFromUI();
    scheduleSaveFlow();
  }

  function renderSuffixHideUI(state) {
    suffixHideState = normalizeSuffixHide(state);
    if (suffixHideEnabled) {
      suffixHideEnabled.checked = suffixHideState.enabled === true;
    }
    if (suffixRulesWrap) {
      suffixRulesWrap.classList.toggle("is-disabled", suffixHideState.enabled !== true);
    }
    if (!suffixRulesList) return;
    suffixRulesList.innerHTML = "";
    const rules = suffixHideState.rules || [];
    if (!rules.length) {
      const empty = document.createElement("div");
      empty.className = "suffix-empty";
      empty.textContent = t("suffixEmpty");
      suffixRulesList.appendChild(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement("div");
      row.className = "suffix-rule-row";
      row.dataset.id = rule.id;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = rule.enabled !== false;
      cb.title = rule.suffix;
      cb.addEventListener("change", () => {
        const r = suffixHideState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.enabled = cb.checked === true;
        scheduleSaveSuffixHide();
      });

      const text = document.createElement("span");
      text.className = "suffix-rule-text" + (rule.enabled === false ? " is-off" : "");
      text.textContent = `…${rule.suffix}`;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "suffix-rule-del";
      del.textContent = t("suffixRuleDel");
      del.addEventListener("click", () => {
        suffixHideState.rules = suffixHideState.rules.filter((x) => x.id !== rule.id);
        scheduleSaveSuffixHide();
      });

      row.append(cb, text, del);
      suffixRulesList.appendChild(row);
    }
  }

  function tryAddSuffixRule() {
    if (!suffixAddInput) return;
    let raw = String(suffixAddInput.value || "")
      .trim()
      .toLowerCase()
      .replace(/^0x/, "")
      .replace(/[^a-f0-9]/g, "")
      .slice(0, 12);
    if (!raw) {
      suffixAddInput.placeholder = t("suffixInvalid");
      return;
    }
    const exists = (suffixHideState.rules || []).some((r) => r.suffix === raw);
    if (exists) {
      suffixAddInput.placeholder = t("suffixDup");
      suffixAddInput.value = "";
      return;
    }
    if ((suffixHideState.rules || []).length >= SUFFIX_HIDE_MAX_RULES) return;
    suffixHideState.rules = [
      ...(suffixHideState.rules || []),
      { id: `r${Date.now().toString(36)}`, suffix: raw, enabled: true }
    ];
    // 添加规则时自动开启总开关，避免用户漏勾
    if (!suffixHideState.enabled) {
      suffixHideState.enabled = true;
      if (suffixHideEnabled) suffixHideEnabled.checked = true;
    }
    suffixAddInput.value = "";
    suffixAddInput.placeholder = t("suffixAddPlaceholder");
    scheduleSaveSuffixHide();
  }

  function saveDevCountMark(state) {
    const normalized = normalizeDevCountMark(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [DEV_COUNT_MARK_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSaveDevCountMark() {
    if (devCountSaveTimer) window.clearTimeout(devCountSaveTimer);
    renderDevCountMarkUI(devCountMarkState);
    devCountSaveTimer = window.setTimeout(() => {
      devCountSaveTimer = null;
      void saveDevCountMark(devCountMarkState);
    }, 120);
  }

  function renderDevCountMarkUI(state) {
    devCountMarkState = normalizeDevCountMark(state);
    if (devCountEnabled) {
      devCountEnabled.checked = devCountMarkState.enabled === true;
    }
    if (devCountRulesWrap) {
      devCountRulesWrap.classList.toggle("is-disabled", devCountMarkState.enabled !== true);
    }
    if (!devCountRulesList) return;
    devCountRulesList.innerHTML = "";
    const rules = devCountMarkState.rules || [];
    if (!rules.length) {
      const empty = document.createElement("div");
      empty.className = "suffix-empty";
      empty.textContent = t("devCountEmpty");
      devCountRulesList.appendChild(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement("div");
      row.className = "suffix-rule-row";
      row.dataset.id = rule.id;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = rule.enabled !== false;
      cb.addEventListener("change", () => {
        const r = devCountMarkState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.enabled = cb.checked === true;
        scheduleSaveDevCountMark();
      });

      const swatch = document.createElement("span");
      swatch.className = "mark-rule-swatch";
      swatch.style.background = rule.color;

      const color = document.createElement("input");
      color.type = "color";
      color.className = "mark-color-input";
      color.value = rule.color;
      color.addEventListener("input", () => {
        const r = devCountMarkState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.color = normalizeHexColor(color.value, r.color);
        swatch.style.background = r.color;
        scheduleSaveDevCountMark();
      });

      const text = document.createElement("span");
      text.className = "suffix-rule-text mark-rule-label" + (rule.enabled === false ? " is-off" : "");
      text.textContent = `${devCountOpLabel(rule.op)} ${rule.min}`;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "suffix-rule-del";
      del.textContent = t("suffixRuleDel");
      del.addEventListener("click", () => {
        devCountMarkState.rules = devCountMarkState.rules.filter((x) => x.id !== rule.id);
        scheduleSaveDevCountMark();
      });

      row.append(cb, swatch, text, color, del);
      devCountRulesList.appendChild(row);
    }
  }

  function tryAddDevCountRule() {
    const min = Math.max(0, Math.min(999999, Math.floor(Number(devCountMinInput?.value))));
    if (!Number.isFinite(min)) return;
    const op = normalizeDevCountOp(devCountOpSelect?.value) || "lt";
    const color = normalizeHexColor(devCountColorInput?.value, "#f59e0b");
    const exists = (devCountMarkState.rules || []).some((r) => r.min === min && r.op === op);
    if (exists) return;
    if ((devCountMarkState.rules || []).length >= DEV_COUNT_MARK_MAX) return;
    devCountMarkState.rules = [
      ...(devCountMarkState.rules || []),
      { id: `d${Date.now().toString(36)}`, op, min, color, enabled: true }
    ];
    if (!devCountMarkState.enabled) {
      devCountMarkState.enabled = true;
      if (devCountEnabled) devCountEnabled.checked = true;
    }
    scheduleSaveDevCountMark();
  }

  function saveTwHandleMark(state) {
    const normalized = normalizeTwHandleMark(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [TW_HANDLE_MARK_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSaveTwHandleMark() {
    if (twHandleSaveTimer) window.clearTimeout(twHandleSaveTimer);
    renderTwHandleMarkUI(twHandleMarkState);
    twHandleSaveTimer = window.setTimeout(() => {
      twHandleSaveTimer = null;
      void saveTwHandleMark(twHandleMarkState);
    }, 120);
  }

  function renderTwHandleMarkUI(state) {
    twHandleMarkState = normalizeTwHandleMark(state);
    if (twHandleEnabled) {
      twHandleEnabled.checked = twHandleMarkState.enabled === true;
    }
    if (twHandleRulesWrap) {
      twHandleRulesWrap.classList.toggle("is-disabled", twHandleMarkState.enabled !== true);
    }
    if (!twHandleRulesList) return;
    twHandleRulesList.innerHTML = "";
    const rules = twHandleMarkState.rules || [];
    if (!rules.length) {
      const empty = document.createElement("div");
      empty.className = "suffix-empty";
      empty.textContent = t("twHandleEmpty");
      twHandleRulesList.appendChild(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement("div");
      row.className = "suffix-rule-row";
      row.dataset.id = rule.id;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = rule.enabled !== false;
      cb.addEventListener("change", () => {
        const r = twHandleMarkState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.enabled = cb.checked === true;
        scheduleSaveTwHandleMark();
      });

      const swatch = document.createElement("span");
      swatch.className = "mark-rule-swatch";
      swatch.style.background = rule.color;

      const color = document.createElement("input");
      color.type = "color";
      color.className = "mark-color-input";
      color.value = rule.color;
      color.addEventListener("input", () => {
        const r = twHandleMarkState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.color = normalizeHexColor(color.value, r.color);
        swatch.style.background = r.color;
        scheduleSaveTwHandleMark();
      });

      const text = document.createElement("span");
      text.className = "suffix-rule-text mark-rule-label" + (rule.enabled === false ? " is-off" : "");
      const note = rule.note ? ` · ${rule.note}` : "";
      text.textContent = `@${rule.handle}${note}`;
      text.title = text.textContent;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "suffix-rule-del";
      del.textContent = t("suffixRuleDel");
      del.addEventListener("click", () => {
        twHandleMarkState.rules = twHandleMarkState.rules.filter((x) => x.id !== rule.id);
        scheduleSaveTwHandleMark();
      });

      row.append(cb, swatch, text, color, del);
      twHandleRulesList.appendChild(row);
    }
  }

  function tryAddTwHandleRule() {
    const handle = normalizeTwHandle(twHandleInput?.value);
    if (!handle || handle.length < 2) {
      if (twHandleInput) twHandleInput.placeholder = t("twHandleInvalid");
      return;
    }
    const exists = (twHandleMarkState.rules || []).some((r) => r.handle === handle);
    if (exists) {
      if (twHandleInput) {
        twHandleInput.placeholder = t("twHandleDup");
        twHandleInput.value = "";
      }
      return;
    }
    if ((twHandleMarkState.rules || []).length >= TW_HANDLE_MARK_MAX) return;
    const note = String(twHandleNoteInput?.value || "").trim().slice(0, 16);
    const color = normalizeHexColor(twHandleColorInput?.value, "#fbbf24");
    twHandleMarkState.rules = [
      ...(twHandleMarkState.rules || []),
      { id: `t${Date.now().toString(36)}`, handle, note, color, enabled: true }
    ];
    if (!twHandleMarkState.enabled) {
      twHandleMarkState.enabled = true;
      if (twHandleEnabled) twHandleEnabled.checked = true;
    }
    if (twHandleInput) {
      twHandleInput.value = "";
      twHandleInput.placeholder = t("twHandlePh");
    }
    if (twHandleNoteInput) twHandleNoteInput.value = "";
    scheduleSaveTwHandleMark();
  }

  function savePoolColor(state) {
    const normalized = normalizePoolColor(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [SYMBOL_STYLE_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSavePoolColor() {
    if (poolColorSaveTimer) window.clearTimeout(poolColorSaveTimer);
    renderPoolColorUI(poolColorState);
    poolColorSaveTimer = window.setTimeout(() => {
      poolColorSaveTimer = null;
      void savePoolColor(poolColorState);
    }, 120);
  }

  function renderPoolColorUI(state) {
    poolColorState = normalizePoolColor(state);
    if (poolColorSyncBorder) {
      poolColorSyncBorder.checked = poolColorState.syncBorder === true;
    }
    if (poolColorEnabled) {
      poolColorEnabled.checked = poolColorState.enabled === true;
    }
    if (poolColorRulesWrap) {
      poolColorRulesWrap.classList.toggle("is-disabled", poolColorState.enabled !== true);
    }
    if (!poolColorRulesList) return;
    poolColorRulesList.innerHTML = "";
    const rules = poolColorState.rules || [];
    if (!rules.length) {
      const empty = document.createElement("div");
      empty.className = "suffix-empty";
      empty.textContent = t("poolColorEmpty");
      poolColorRulesList.appendChild(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement("div");
      row.className = "suffix-rule-row";
      row.dataset.id = rule.id;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = rule.enabled !== false;
      cb.addEventListener("change", () => {
        const r = poolColorState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.enabled = cb.checked === true;
        scheduleSavePoolColor();
      });

      const swatch = document.createElement("span");
      swatch.className = "mark-rule-swatch";
      swatch.style.background = rule.color;

      const color = document.createElement("input");
      color.type = "color";
      color.className = "mark-color-input";
      color.value = rule.color;
      color.addEventListener("input", () => {
        const r = poolColorState.rules.find((x) => x.id === rule.id);
        if (!r) return;
        r.color = normalizeHexColor(color.value, r.color);
        swatch.style.background = r.color;
        scheduleSavePoolColor();
      });

      const text = document.createElement("span");
      text.className = "suffix-rule-text mark-rule-label" + (rule.enabled === false ? " is-off" : "");
      text.textContent = rule.label ? `${rule.match} → ${rule.label}` : rule.match;
      text.title = text.textContent;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "suffix-rule-del";
      del.textContent = t("suffixRuleDel");
      del.addEventListener("click", () => {
        poolColorState.rules = poolColorState.rules.filter((x) => x.id !== rule.id);
        scheduleSavePoolColor();
      });

      row.append(cb, swatch, text, color, del);
      poolColorRulesList.appendChild(row);
    }
  }

  function tryAddPoolColorRule() {
    const match = normalizePoolColorName(poolColorNameInput?.value);
    if (!match) {
      if (poolColorNameInput) poolColorNameInput.placeholder = t("poolColorInvalid");
      return;
    }
    const exists = (poolColorState.rules || []).some((r) => r.match === match);
    if (exists) {
      if (poolColorNameInput) {
        poolColorNameInput.placeholder = t("poolColorDup");
        poolColorNameInput.value = "";
      }
      return;
    }
    if ((poolColorState.rules || []).length >= POOL_COLOR_MAX) return;
    const color = normalizeHexColor(poolColorPicker?.value, "#f0b90b");
    const label = normalizeStyleAlias(poolColorLabelInput?.value);
    poolColorState.rules = [
      ...(poolColorState.rules || []),
      { id: `p${Date.now().toString(36)}`, match, label, color, enabled: true }
    ];
    if (!poolColorState.enabled) {
      poolColorState.enabled = true;
      if (poolColorEnabled) poolColorEnabled.checked = true;
    }
    if (poolColorNameInput) {
      poolColorNameInput.value = "";
      poolColorNameInput.placeholder = t("poolColorNamePh");
    }
    if (poolColorLabelInput) poolColorLabelInput.value = "";
    scheduleSavePoolColor();
  }

  function saveSymbolDupMark(state) {
    const normalized = normalizeSymbolDupMark(state);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [SYMBOL_DUP_MARK_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function scheduleSaveSymbolDupMark() {
    if (symbolDupSaveTimer) window.clearTimeout(symbolDupSaveTimer);
    renderSymbolDupMarkUI(symbolDupMarkState);
    symbolDupSaveTimer = window.setTimeout(() => {
      symbolDupSaveTimer = null;
      void saveSymbolDupMark(symbolDupMarkState);
    }, 120);
  }

  function renderSymbolDupMarkUI(state) {
    symbolDupMarkState = normalizeSymbolDupMark(state);
    if (symbolDupEnabled) {
      symbolDupEnabled.checked = symbolDupMarkState.enabled === true;
    }
    if (symbolDupRulesWrap) {
      symbolDupRulesWrap.classList.toggle("is-disabled", symbolDupMarkState.enabled !== true);
    }
    if (symbolDupWait) symbolDupWait.checked = symbolDupMarkState.waitDup !== false;
    if (symbolDupWindow) symbolDupWindow.value = String(symbolDupMarkState.windowMin);
    if (symbolDupColor) symbolDupColor.value = symbolDupMarkState.color;
  }

  function savePrefs(prefs) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [PREFS_KEY]: prefs }, () => {
          void chrome.runtime?.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function saveTheme(theme) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [THEME_KEY]: normalizeTheme(theme) }, () => {
          void chrome.runtime?.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function saveSolidDark(on) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [SOLID_DARK_KEY]: on === true }, () => {
          void chrome.runtime?.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function saveLang(lang) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [UI_LANG_KEY]: normalizeLang(lang) }, () => {
          void chrome.runtime?.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function saveOffsets(next) {
    const normalized = normalizeOffsets(next);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [OFFSET_KEY]: normalized }, () => {
          void chrome.runtime?.lastError;
          resolve(normalized);
        });
      } catch {
        resolve(normalized);
      }
    });
  }

  function saveDragEdit(on) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [DRAG_KEY]: on === true }, () => {
          void chrome.runtime?.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  function scheduleSaveOffsets() {
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      saveTimer = null;
      offsets = await saveOffsets(offsets);
      updateStatus();
    }, 160);
  }

  function applyStaticI18n() {
    document.documentElement.lang = uiLang === "en" ? "en" : "zh-CN";
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (!key) return;
      const val = t(key);
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        el.placeholder = val;
      } else {
        el.textContent = val;
      }
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      if (!key) return;
      el.placeholder = t(key);
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const key = el.getAttribute("data-i18n-title");
      if (!key) return;
      el.title = t(key);
    });
    if (langToggle) langToggle.textContent = uiLang === "zh" ? "EN" : "中文";
    if (offsetHint) offsetHint.innerHTML = t("offsetHintHtml");
    syncTaxRecvThresholdLabel();
    updatePrefCollapseLabel();
    updateLicensePill();
    updateStatus();
  }

  function updatePrefCollapseLabel() {
    const titleEl = prefCollapseBtn?.querySelector("[data-i18n='prefSection']");
    if (titleEl) {
      titleEl.textContent = prefsExpanded ? t("prefSectionCollapse") : t("prefSectionExpand");
    }
    if (prefChevron) prefChevron.textContent = prefsExpanded ? "▾" : "▸";
    if (prefCollapseBtn) {
      prefCollapseBtn.setAttribute("aria-expanded", prefsExpanded ? "true" : "false");
    }
  }

  function setSectionExpanded(name, on) {
    const btn = document.querySelector(`[data-collapse="${name}"]`);
    const body = document.getElementById(`${name}CollapseBody`);
    const expanded = on === true;
    if (btn) btn.setAttribute("aria-expanded", expanded ? "true" : "false");
    if (body) body.hidden = !expanded;
    if (btn) btn.classList.toggle("is-expanded", expanded);
    const chevron = btn?.querySelector(".collapse-chevron");
    if (chevron) chevron.textContent = expanded ? "▾" : "▸";
    if (name === "pref") {
      prefsExpanded = expanded;
      updatePrefCollapseLabel();
    }
  }

  function setPrefsExpanded(on) {
    setSectionExpanded("pref", on);
  }

  function bindCollapseHeads() {
    document.querySelectorAll("[data-collapse]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.getAttribute("data-collapse");
        if (!name) return;
        const expanded = btn.getAttribute("aria-expanded") === "true";
        setSectionExpanded(name, !expanded);
      });
    });
  }

  function updateStatus() {
    if (!offsetStatus) return;
    const g = offsets.gmgn;
    const d = offsets.debot;
    const parts = [];
    parts.push(
      g.enabled ? `${t("statusGmgnCoord")}(${g.x},${g.y})` : t("statusGmgnTax")
    );
    parts.push(
      d.enabled ? `${t("statusDebotCoord")}(${d.x},${d.y})` : t("statusDebotTax")
    );
    if (dragEdit) parts.push(t("statusDragging"));
    offsetStatus.textContent = parts.join(" · ");
  }

  function fillOffsetUI(data) {
    for (const input of offsetInputs) {
      const site = input.dataset.site;
      const axis = input.dataset.axis;
      if (!site || !axis || !data[site]) continue;
      input.value = String(data[site][axis] ?? 0);
    }
    for (const cb of offsetEnables) {
      const site = cb.dataset.site;
      if (!site || !data[site]) continue;
      cb.checked = data[site].enabled === true;
    }
    for (const box of offsetSites) {
      const site = box.dataset.site;
      if (!site || !data[site]) continue;
      box.classList.toggle("is-disabled", data[site].enabled !== true);
    }
  }

  function readOffsetsFromUI() {
    const next = {
      gmgn: { ...offsets.gmgn },
      debot: { ...offsets.debot }
    };
    for (const cb of offsetEnables) {
      const site = cb.dataset.site;
      if (!site || !next[site]) continue;
      next[site].enabled = cb.checked === true;
    }
    for (const input of offsetInputs) {
      const site = input.dataset.site;
      const axis = input.dataset.axis;
      if (!site || !axis || !next[site]) continue;
      next[site][axis] = clampOffset(input.value);
      input.value = String(next[site][axis]);
    }
    return next;
  }

  function renderTheme(theme) {
    const th = normalizeTheme(theme);
    currentTheme = th;
    themeDark.classList.toggle("is-active", th === "dark");
    themeLight.classList.toggle("is-active", th === "light");
    themeDark.setAttribute("aria-pressed", th === "dark" ? "true" : "false");
    themeLight.setAttribute("aria-pressed", th === "light" ? "true" : "false");
    const solidOnlyDark = th === "dark";
    if (solidDarkRow) {
      solidDarkRow.classList.toggle("is-disabled", !solidOnlyDark);
      solidDarkRow.hidden = !solidOnlyDark;
    }
    if (solidDarkToggle) solidDarkToggle.disabled = !solidOnlyDark;
    if (themeHint) {
      if (th === "dark") {
        themeHint.textContent = solidDark
          ? t("themeHintDarkSolid")
          : t("themeHintDarkTranslucent");
      } else {
        themeHint.textContent = t("themeHintHighContrast");
      }
    }
  }

  function renderPrefs(prefs) {
    prefsState = normalizePrefs(prefs);
    listEl.innerHTML = "";
    for (const key of PREF_KEYS) {
      const row = document.createElement("label");
      row.className = "row";
      row.htmlFor = `pref-${key}`;

      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = `pref-${key}`;
      input.checked = Boolean(prefsState[key]);
      input.dataset.key = key;

      const emoji = document.createElement("span");
      emoji.className = "emoji";
      emoji.textContent = PREF_EMOJI[key] || "";

      const label = document.createElement("div");
      label.className = "label";
      label.innerHTML = `<strong></strong><span></span>`;
      label.querySelector("strong").textContent = t(`pref_${key}_title`);
      label.querySelector("span").textContent = t(`pref_${key}_desc`);

      row.append(input, emoji, label);
      listEl.appendChild(row);

      input.addEventListener("change", async () => {
        prefsState[key] = input.checked;
        await savePrefs(prefsState);
      });
    }
  }

  async function setAll(value) {
    const next = Object.fromEntries(PREF_KEYS.map((k) => [k, value]));
    prefsState = next;
    await savePrefs(next);
    renderPrefs(next);
  }

  themeDark.addEventListener("click", async () => {
    await saveTheme("dark");
    renderTheme("dark");
  });
  themeLight.addEventListener("click", async () => {
    await saveTheme("light");
    renderTheme("light");
  });

  solidDarkToggle?.addEventListener("change", async () => {
    solidDark = solidDarkToggle.checked === true;
    await saveSolidDark(solidDark);
    renderTheme(currentTheme);
  });

  btnAllOn.addEventListener("click", () => setAll(true));
  btnAllOff.addEventListener("click", () => setAll(false));

  dragEditToggle?.addEventListener("change", async () => {
    dragEdit = dragEditToggle.checked === true;
    await saveDragEdit(dragEdit);
    updateStatus();
  });

  langToggle?.addEventListener("click", async () => {
    uiLang = uiLang === "zh" ? "en" : "zh";
    await saveLang(uiLang);
    applyStaticI18n();
    renderTheme(currentTheme);
    renderPrefs(prefsState);
    renderTaxRecvUI(taxRecvState);
    renderSuffixHideUI(suffixHideState);
    renderVaultHideUI(vaultHideState);
  });

  flowHideEnabled?.addEventListener("change", () => {
    const turningOn = flowHideEnabled.checked === true;
    filterUiState.master = turningOn;
    // 第一次打开：什么都没设过就按「只挡给钱包的」，Dev 份额从默认 100% 改成 0%（有就挡）。
    if (turningOn && filterUiState.set !== true && !vaultHasAnyRule(vaultHideState)) {
      applyFlowPreset("wallet");
      if (Number(taxRecvState.thresholdPct) === 100) taxRecvState.thresholdPct = 0;
    }
    scheduleSaveFlow();
  });
  flowPresetInputs.forEach((el) => {
    el.addEventListener("change", () => {
      if (!el.checked) return;
      if (el.value === "custom") {
        renderFlowCommonUI();
        return;
      }
      applyFlowPreset(el.value);
      if (!filterUiState.master) filterUiState.master = true;
      scheduleSaveFlow();
    });
  });
  taxVaultModeInputs.forEach((el) => el.addEventListener("change", onFlowControlChange));
  taxRecvEnabled?.addEventListener("change", onFlowControlChange);
  taxRecvHideGenius?.addEventListener("change", onFlowControlChange);

  const syncTaxRecvThreshold = (fromRange) => {
    if (fromRange && taxRecvThresholdRange && taxRecvThreshold) {
      taxRecvThreshold.value = taxRecvThresholdRange.value;
    } else if (!fromRange && taxRecvThreshold && taxRecvThresholdRange) {
      taxRecvThresholdRange.value = taxRecvThreshold.value;
    }
    taxRecvState = readTaxRecvFromUI();
    renderTaxRecvUI(taxRecvState);
    scheduleSaveTaxRecv();
  };
  taxRecvThreshold?.addEventListener("change", () => syncTaxRecvThreshold(false));
  taxRecvThreshold?.addEventListener("input", () => syncTaxRecvThreshold(false));
  taxRecvThresholdRange?.addEventListener("input", () => syncTaxRecvThreshold(true));
  taxRecvThresholdRange?.addEventListener("change", () => syncTaxRecvThreshold(true));
  taxRecvAllowAdd?.addEventListener("click", () => tryAddTaxRecvAllow());
  taxRecvAllowInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddTaxRecvAllow();
    }
  });

  suffixHideEnabled?.addEventListener("change", () => {
    suffixHideState = normalizeSuffixHide({
      ...suffixHideState,
      enabled: suffixHideEnabled.checked === true
    });
    renderSuffixHideUI(suffixHideState);
    scheduleSaveSuffixHide();
  });

  searchHideEnabled?.addEventListener("change", () => {
    searchHideState = normalizeSearchHide({
      enabled: searchHideEnabled.checked === true
    });
    renderSearchHideUI(searchHideState);
    scheduleSaveSearchHide();
  });

  chartJumpEnabled?.addEventListener("change", () => {
    chartJumpState = normalizeChartJump({
      ...chartJumpState,
      enabled: chartJumpEnabled.checked === true
    });
    renderChartJumpUI(chartJumpState);
    scheduleSaveChartJump();
  });
  chartJumpInterval?.addEventListener("change", () => {
    chartJumpState = normalizeChartJump({
      ...chartJumpState,
      interval: chartJumpInterval.value
    });
    renderChartJumpUI(chartJumpState);
    scheduleSaveChartJump();
  });

  vaultHideToWallet?.addEventListener("change", onFlowControlChange);
  vaultHideStock?.addEventListener("change", onFlowControlChange);
  vaultHideGenius?.addEventListener("change", onFlowControlChange);

  suffixAddBtn?.addEventListener("click", () => tryAddSuffixRule());
  suffixAddInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddSuffixRule();
    }
  });
  suffixAddInput?.addEventListener("input", () => {
    // 仅允许 hex
    const cleaned = String(suffixAddInput.value || "")
      .toLowerCase()
      .replace(/^0x/, "")
      .replace(/[^a-f0-9]/g, "")
      .slice(0, 12);
    if (suffixAddInput.value !== cleaned) suffixAddInput.value = cleaned;
  });

  devCountEnabled?.addEventListener("change", () => {
    devCountMarkState.enabled = devCountEnabled.checked === true;
    scheduleSaveDevCountMark();
  });
  devCountAddBtn?.addEventListener("click", () => tryAddDevCountRule());
  devCountMinInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddDevCountRule();
    }
  });
  twHandleEnabled?.addEventListener("change", () => {
    twHandleMarkState.enabled = twHandleEnabled.checked === true;
    scheduleSaveTwHandleMark();
  });
  twHandleAddBtn?.addEventListener("click", () => tryAddTwHandleRule());
  poolColorSyncBorder?.addEventListener("change", () => {
    poolColorState.syncBorder = poolColorSyncBorder.checked === true;
    scheduleSavePoolColor();
  });
  poolColorEnabled?.addEventListener("change", () => {
    poolColorState.enabled = poolColorEnabled.checked === true;
    scheduleSavePoolColor();
  });
  poolColorAddBtn?.addEventListener("click", () => tryAddPoolColorRule());
  poolColorNameInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddPoolColorRule();
    }
  });
  poolColorLabelInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddPoolColorRule();
    }
  });
  twHandleInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddTwHandleRule();
    }
  });
  twHandleNoteInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      tryAddTwHandleRule();
    }
  });
  symbolDupEnabled?.addEventListener("change", () => {
    symbolDupMarkState.enabled = symbolDupEnabled.checked === true;
    scheduleSaveSymbolDupMark();
  });
  symbolDupWait?.addEventListener("change", () => {
    symbolDupMarkState.waitDup = symbolDupWait.checked === true;
    scheduleSaveSymbolDupMark();
  });
  symbolDupWindow?.addEventListener("change", () => {
    const n = Math.floor(Number(symbolDupWindow.value));
    symbolDupMarkState.windowMin = Number.isFinite(n) ? Math.max(1, Math.min(60, n)) : 5;
    scheduleSaveSymbolDupMark();
  });
  symbolDupColor?.addEventListener("input", () => {
    symbolDupMarkState.color = normalizeHexColor(symbolDupColor.value, DEFAULT_SYMBOL_DUP_MARK.color);
    scheduleSaveSymbolDupMark();
  });


  for (const cb of offsetEnables) {
    cb.addEventListener("change", () => {
      offsets = readOffsetsFromUI();
      fillOffsetUI(offsets);
      scheduleSaveOffsets();
    });
  }

  for (const input of offsetInputs) {
    input.addEventListener("change", () => {
      offsets = readOffsetsFromUI();
      const site = input.dataset.site;
      if (site && offsets[site]) offsets[site].enabled = true;
      fillOffsetUI(offsets);
      scheduleSaveOffsets();
    });
    input.addEventListener("input", () => {
      offsets = readOffsetsFromUI();
      const site = input.dataset.site;
      if (site && offsets[site]) offsets[site].enabled = true;
      fillOffsetUI(offsets);
      scheduleSaveOffsets();
    });
  }

  for (const btn of offsetSteps) {
    btn.addEventListener("click", () => {
      const site = btn.dataset.site;
      const axis = btn.dataset.axis;
      const delta = Number(btn.dataset.delta) || 0;
      if (!site || !axis || !offsets[site]) return;
      offsets[site][axis] = clampOffset((Number(offsets[site][axis]) || 0) + delta);
      offsets[site].enabled = true;
      fillOffsetUI(offsets);
      scheduleSaveOffsets();
    });
  }

  btnOffsetReset?.addEventListener("click", async () => {
    offsets = normalizeOffsets(null);
    fillOffsetUI(offsets);
    await saveOffsets(offsets);
    updateStatus();
    if (offsetStatus) offsetStatus.textContent = t("statusReset");
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[OFFSET_KEY]) {
        offsets = normalizeOffsets(changes[OFFSET_KEY].newValue);
        fillOffsetUI(offsets);
        updateStatus();
      }
      if (changes[DRAG_KEY]) {
        dragEdit = changes[DRAG_KEY].newValue === true;
        if (dragEditToggle) dragEditToggle.checked = dragEdit;
        updateStatus();
      }
      if (changes[THEME_KEY]) {
        renderTheme(normalizeTheme(changes[THEME_KEY].newValue));
      }
      if (changes[SOLID_DARK_KEY]) {
        solidDark = changes[SOLID_DARK_KEY].newValue === true;
        if (solidDarkToggle) solidDarkToggle.checked = solidDark;
        renderTheme(currentTheme);
      }
      if (changes[UI_LANG_KEY]) {
        uiLang = normalizeLang(changes[UI_LANG_KEY].newValue);
        applyStaticI18n();
        renderTheme(currentTheme);
        renderPrefs(prefsState);
        renderTaxRecvUI(taxRecvState);
        renderSuffixHideUI(suffixHideState);
        renderVaultHideUI(vaultHideState);
        renderSearchHideUI(searchHideState);
        renderChartJumpUI(chartJumpState);
        renderDevCountMarkUI(devCountMarkState);
        renderTwHandleMarkUI(twHandleMarkState);
        renderSymbolDupMarkUI(symbolDupMarkState);
        renderPoolColorUI(poolColorState);
      }
      if (changes[TAX_RECV_HIDE_KEY]) {
        if (!taxRecvSaveTimer && !taxRecvNoteInputFocused()) {
          taxRecvState = normalizeTaxRecvHide(changes[TAX_RECV_HIDE_KEY].newValue);
          renderTaxRecvUI(taxRecvState);
        }
      }
      if (changes[SUFFIX_HIDE_KEY]) {
        suffixHideState = normalizeSuffixHide(changes[SUFFIX_HIDE_KEY].newValue);
        renderSuffixHideUI(suffixHideState);
      }
      if (changes[VAULT_HIDE_KEY] && !flowSaveTimer) {
        vaultHideState = normalizeVaultHide(changes[VAULT_HIDE_KEY].newValue);
        renderVaultHideUI(vaultHideState);
      }
      if (changes[FILTER_UI_KEY] && !flowSaveTimer) {
        filterUiState = deriveFilterUi(changes[FILTER_UI_KEY].newValue, taxRecvState, vaultHideState);
        renderTaxRecvUI(taxRecvState);
        renderVaultHideUI(vaultHideState);
      }
      if (changes[SEARCH_HIDE_KEY]) {
        searchHideState = normalizeSearchHide(changes[SEARCH_HIDE_KEY].newValue);
        renderSearchHideUI(searchHideState);
      }
      if (changes[CHART_JUMP_KEY]) {
        if (!chartJumpSaveTimer) {
          chartJumpState = normalizeChartJump(changes[CHART_JUMP_KEY].newValue);
          renderChartJumpUI(chartJumpState);
        }
      }
      if (changes[DEV_COUNT_MARK_KEY]) {
        devCountMarkState = normalizeDevCountMark(changes[DEV_COUNT_MARK_KEY].newValue);
        renderDevCountMarkUI(devCountMarkState);
      }
      if (changes[TW_HANDLE_MARK_KEY]) {
        twHandleMarkState = normalizeTwHandleMark(changes[TW_HANDLE_MARK_KEY].newValue);
        renderTwHandleMarkUI(twHandleMarkState);
      }
      if (changes[SYMBOL_DUP_MARK_KEY]) {
        symbolDupMarkState = normalizeSymbolDupMark(changes[SYMBOL_DUP_MARK_KEY].newValue);
        renderSymbolDupMarkUI(symbolDupMarkState);
      }
      if (changes[SYMBOL_STYLE_KEY]) {
        poolColorState = normalizePoolColor(changes[SYMBOL_STYLE_KEY].newValue);
        renderPoolColorUI(poolColorState);
      } else if (changes[POOL_COLOR_KEY] || changes[DIV_COLOR_KEY]) {
        if (!(poolColorState.enabled || (poolColorState.rules && poolColorState.rules.length))) {
          try {
            chrome.storage.local.get(
              [SYMBOL_STYLE_KEY, POOL_COLOR_KEY, DIV_COLOR_KEY],
              (items) => {
                if (chrome.runtime.lastError) return;
                if (
                  items &&
                  Object.prototype.hasOwnProperty.call(items, SYMBOL_STYLE_KEY) &&
                  items[SYMBOL_STYLE_KEY] != null
                ) {
                  return;
                }
                poolColorState = mergeSymbolStyleFromStorage(items);
                renderPoolColorUI(poolColorState);
              }
            );
          } catch (_st) {
            // ignore
          }
        }
      }
      if (changes[PREFS_KEY]) {
        prefsState = normalizePrefs(changes[PREFS_KEY].newValue);
        if (prefsExpanded) renderPrefs(prefsState);
      }
    });
  } catch {
    // ignore
  }

  loadAll().then(
    ({
      prefs,
      theme,
      solidDark: loadedSolid,
      offsets: loadedOffsets,
      dragEdit: loadedDrag,
      lang,
      taxRecv: loadedTaxRecv,
      suffixHide: loadedSuffixHide,
      vaultHide: loadedVaultHide,
      filterUi: loadedFilterUi,
      searchHide: loadedSearchHide,
      chartJump: loadedChartJump,
      license: loadedLicense,
      devCountMark: loadedDevCount,
      twHandleMark: loadedTwHandle,
      symbolDupMark: loadedSymbolDup,
      poolColor: loadedPoolColor,
    }) => {
      uiLang = lang;
      solidDark = loadedSolid === true;
      if (solidDarkToggle) solidDarkToggle.checked = solidDark;
      offsets = loadedOffsets;
      dragEdit = loadedDrag;
      if (dragEditToggle) dragEditToggle.checked = dragEdit;
      prefsState = prefs;
      taxRecvState = normalizeTaxRecvHide(loadedTaxRecv);
      suffixHideState = normalizeSuffixHide(loadedSuffixHide);
      vaultHideState = normalizeVaultHide(loadedVaultHide);
      filterUiState = deriveFilterUi(loadedFilterUi, taxRecvState, vaultHideState);
      searchHideState = normalizeSearchHide(loadedSearchHide);
      chartJumpState = normalizeChartJump(loadedChartJump);
      devCountMarkState = normalizeDevCountMark(loadedDevCount);
      twHandleMarkState = normalizeTwHandleMark(loadedTwHandle);
      symbolDupMarkState = normalizeSymbolDupMark(loadedSymbolDup);
      poolColorState = normalizePoolColor(loadedPoolColor);
      applyStaticI18n();
      renderTheme(theme);
      renderPrefs(prefs);
      renderTaxRecvUI(taxRecvState);
      renderSuffixHideUI(suffixHideState);
      renderVaultHideUI(vaultHideState);
      renderSearchHideUI(searchHideState);
      renderChartJumpUI(chartJumpState);
      renderDevCountMarkUI(devCountMarkState);
      renderTwHandleMarkUI(twHandleMarkState);
      renderSymbolDupMarkUI(symbolDupMarkState);
      renderPoolColorUI(poolColorState);
      renderLicenseUI(loadedLicense);
      void refreshStoredLicense();
      bindCollapseHeads();
      setSectionExpanded("chartJump", false);
      setSectionExpanded("theme", false);
      setSectionExpanded("taxRecv", false);
      setSectionExpanded("vaultHide", false);
      setSectionExpanded("suffixHide", false);
      setSectionExpanded("devCount", false);
      setSectionExpanded("twHandle", false);
      setSectionExpanded("symbolDup", false);
      setSectionExpanded("pref", false);
      setSectionExpanded("poolColor", false);
      setSectionExpanded("pos", false);
      fillOffsetUI(offsets);
      updateStatus();
    }
  );

  // GMGN 搜索框徽章位置：L / MC / V 上方（默认 L）。content 监听同一 key 即时重排。
  const SEARCH_BADGE_POS_KEY = "flapFeeInfo.searchBadgePos.v1";
  const searchBadgePosSelect = document.getElementById("searchBadgePos");
  const normalizeSearchBadgePos = (raw) => (raw === "mc" || raw === "v" ? raw : "l");
  if (searchBadgePosSelect) {
    try {
      chrome.storage.local.get([SEARCH_BADGE_POS_KEY], (items) => {
        if (chrome.runtime.lastError) return;
        searchBadgePosSelect.value = normalizeSearchBadgePos(items?.[SEARCH_BADGE_POS_KEY]);
      });
    } catch {
      // ignore
    }
    searchBadgePosSelect.addEventListener("change", () => {
      const value = normalizeSearchBadgePos(searchBadgePosSelect.value);
      searchBadgePosSelect.value = value;
      try {
        chrome.storage.local.set({ [SEARCH_BADGE_POS_KEY]: value }, () => {
          // 读一次 lastError，避免控制台报 Unchecked runtime.lastError。
          void chrome.runtime.lastError;
        });
      } catch {
        // ignore
      }
    });
  }
})();
