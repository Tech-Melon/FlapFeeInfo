# FlapFeeInfo — 开发文档（给 Agent / 后续开发者）

> 项目名：技术瓜FlapFeeInfo  
> 公开仓库：https://github.com/Tech-Melon/FlapFeeInfo（默认 **只发布插件** `extension/`）  
> 本地工作区：含后端、CF Worker、插件三层全栈代码  

本文档面向 **Agent 与开发者**，说明架构、约定与改动入口。用户安装说明见根目录 `README.md`。

---

## 1. 项目目标

在 **GMGN / Debot / Gungnir** 等 meme 列表页上，给税收代币展示 **税收分配徽章**，并尽量附带 **底池/报价** 文字：

识别一律 **链 + 平台**（禁止对任意卡扒 fiber / 打 `/modes`）：

- **Flap**（`chain=bsc` + 尾号 **`8888` / `7777`**，launchpad 有则须 flap）→ Helper `getTaxTokenInfoV2`
- **Four.meme**（`chain=bsc` + 尾号 **`ffff`**，launchpad 有则须 fourmeme）→ token 链上 Multicall
- **Genius.fun**（`chain=bsc` + `launchpad`=`geniusfun`，尾号 **`6666`** 或随机）→ host-fee 先入集合，无 `s_tal` 立刻 `POST /modes`（`platforms[ca]=geniusfun`）；冷批与 Flap/Four **同一次 eth_call**；主文案 `🪙BNCB | 🎁→BNCB` / `🪙BNB | 👨‍🍳→BNB`（比例只在 tooltip）
- **Pons V2**（`chain=robinhood` + `pons_v2`，尾号随机）→ 只用 GMGN/Debot host-fee，**不打 `/modes`**
- **Brew**（`chain=bsc` + `launchpad` 精确 `brew`，尾号常是 **`6666`**）→ 只用 GMGN host-fee，**不打 `/modes`**、不查链。无 `s_tal` 只画底池；有 `s_tal` 再画分配
- **Four 已迁移底池**（`chain=bsc` + 尾号 **`4444`**）→ 只画底池，**不打 `/modes`**，不画 ❓️ / ⏳。点击 four.meme
- **Flap CAS20**（`chain=bsc` + 地址前缀 **`0xca52` + 16 个 0**、尾号 `8888`/`7777`，BEP-702 原生代币）→ 没有代币税，只用宿主数据，**不打 `/modes`**，不画 ❓️ / ⏳。徽章 `🦋BNB | CAS20`，点击 `flap.sh/bnb/{ca}`
- **Flap Hook 代币**（`chain=bsc` + 尾号 `8888`/`7777`，flap.sh 标「HOOK」，0.9.38）→ 代币 0 税，手续费在 Pancake Infinity hook 里收。照常打 `/modes`：后端在同一次 Multicall 里读 Helper `getTokenHookInfo`，Helper 税币信息为空时回 `mode=hook`（`hook{kind, buy/sell_fee_bps, protocol_share_bps, burn_bps, burn_interval, compound_interval}`）。LP-BURN 模板徽章 `🦋BNB | 🔥LP`（没见过的模板 `HOOK`），参数在悬浮窗，点击 `flap.sh/bnb/{ca}/hookinfo`。Worker 对 ≤0.9.38 插件把 `hook` 降成原来的空 unknown（0.9.38 会把全 0 分配当未完成、⏳ 与 🔥LP 来回切，0.9.39 修）。插件里任何「分配为 0 = 还要等 /modes」的判断都要先放行 `mode=hook`。0.9.40 起先用 GMGN 源数据：战壕行 `bonus_category` / K 线 `features` 含 `flap_lp_burn`、又没有分配 → 宿主条目直接是 `mode=hook`，不打 `/modes`；机制参数悬浮时才补问一次。内盘时链上 hook 还没挂（费率 / 分成 0，`hook.live=false`），悬浮窗写「毕业后开始收取」

| 展示 | 含义 | 数据来源 |
|------|------|----------|
| 💎`N%` | 持有人分红 | 链上 `dividendBps` |
| 👨‍🍳`N%` | 创作者/营销（非 vault） | `marketBps` 且 `!isVault` |
| 🎁`N%` | vault gift（含币股等金库） | `marketBps` 且 `isVault` |
| 🎓`N%` | Giggle 慈善 | Four `rateGiggleCharity` |
| 💛`N%` | Binance 慈善 | Four `rateBinanceCharity` |
| 🔥`N%` | 销毁 | `deflationBps` |
| 💧`N%` | 回流 LP | `lpBps` |
| ❓️未 | 无有效分配 | 全 0 |
| 🦋/🖐️/🪙`QUOTE` | 底池报价（Flap=🦋、Four.meme ffff 与已迁移 4444=🖐️、brew 与其它=🪙） | 普通税币 / **税收金库**：DOM 或 Helper quote；**币股篮子金库：BNB**（股票芯片不是 LP） |

- **有值才出**；多项非零 → `mode=hybrid`，fee 段**按 bps 从高到低**（最高在左），如 `💎90%→SPCXB👨‍🍳10%`  
- **合成徽章**（有报价时）：`{🦋|🖐️|🪙}QUOTE | fee`，如 `🦋BNB | 💎90%`、`🖐️USD1 | 💎100%`（`|` 两侧有空格）  
- **买卖税率**只进 tooltip（`title`），不进主文案。GMGN 卡片「Tax N%」对齐合计税率 `total_buy_tax` / `total_sell_tax`（默认 `trenches.useTotalTax`，含池子费）。宿主合计高于链上代币税时保留宿主，链上的 0 不得把卡片上的 2% 盖成 0%  
- **不隐藏**站点原有底池小图标  
- Flap 官网：`8888` → `/feeinfo`，`7777` → `/taxinfo`；查询合约 **同一 Helper**

---

## 2. 系统架构

### 2.1 总览

```text
┌──────────────────────── 浏览器（GMGN / Debot / Gungnir 页面）────────────────────────┐
│  MAIN world                               ISOLATED world                              │
│  fee-core.js + page-hook.js  ──postMessage──▶  fee-core.js + content.js  ──▶ 徽章 DOM  │
│  （钩宿主数据：XHR/fetch、                  （扫卡、modeCache、请求队列、    popup.*   │
│   SharedWorker port、WebSocket、             渲染徽章 / 悬浮窗、             （设置，  │
│   React fiber）                              chrome.storage）               storage） │
│  tax-recv-bootstrap.js（ISOLATED，document_start）：首个列表请求前把屏蔽设置写进 PAGE      │
└──────────────────────────────────────────────┬───────────────────────────────────────┘
                                               │ POST /modes  { tokens, platforms, tax_hints }
                                               │ Authorization: Bearer <license>（有 key 时）
                                               ▼
Cloudflare Worker  cloudflare/worker.js   https://taxinfo.tech-melon.top（workers.dev 已关，2026-11-24）
    isolate 内存 → KV（FLAP_FEE_CACHE）→ miss：全 miss 时 wait_chain 直等；混批先回命中、waitUntil 后台补
    路由：POST /modes · GET /health · POST /license/verify · POST /license/rebind · POST /admin/sync-license · POST /admin/fac-sync · GET /fac/ws（WebSocket）· GET|POST /admin/fac-hub
    Durable Object FacHub（0.9.35）：fac-sync 推送时向 ≥0.9.35 插件广播 FAC 增量（Hibernation WebSocket）
    限流：MODE_RATE_LIMITER（每 IP 每 colo 100 次 / 10s）；REQUIRE_LICENSE（wrangler vars，现网 "1"）
    插件急停 / 限流：KV config:client 或 var CLIENT_THROTTLE → 503 service_paused / 回包 client（0.9.8）
                                               │ Bearer UPSTREAM_API_TOKEN（wrangler secret）
                                               │ POST /modes { tokens, wait_chain:true, platforms?, recheck? }
                                               ▼
VPS（ssh 别名 hk0）Nginx  https://api.tech-melon.top/flap-fee  →  127.0.0.1:8765
Python API  server/fee_mode_server.py（ThreadingHTTPServer，systemd flap-fee-info.service）
    内存 LRU → SQLite fee_mode_cache.sqlite3 → 链上（server/fee_mode.py）
    路由：POST /modes · GET /modes?tokens= · GET /mode?token= · GET /health
                                               │ 限速 FLAP_FEE_RPC_RPS_LIMIT
                                               ▼
BSC RPC（NodeReal 主 / 公共备用）
    冷批整表 1 次 eth_call：Multicall3 里打 Flap Helper getTaxTokenInfoV2 + Four views
    + GeniusSnap（state-override 注入 server/_genius_snap_bin.txt 的运行时字节码）
```

三层分工：

| 层 | 目录 | 职责 | 禁止 |
|----|------|------|------|
| 插件 | `extension/` | 读宿主数据、扫卡、抽地址、底池文案、批量请求、画徽章、chrome.storage | 不直连 VPS、不查链 |
| Worker | `cloudflare/` | 公网入口、CORS、许可证、限流、缓存、鉴权回源 | 不算分配 |
| 后端 | `server/` | 校验 token、限速 RPC、链上读取与分类、持久化 | 不碰 DOM |

数据有两条来源，插件会合并：

1. **宿主数据（host-fee）**：GMGN `s_tal` / `tax_allocation`、Debot `launchpad_extra`。快、免费，但字段可能不全（例如战壕「新创建」推送没有 `marketing_recipients`，见 4.2）。Pons V2 / Long.xyz / brew / 4444 只用这条。
2. **链上数据（`/modes`）**：Flap / Four / Genius 的权威分配。宿主数据缺字段或没有时才请求。

### 2.2 插件内部

脚本与执行环境（`manifest.json`，MV3，只要 `storage` 权限）：

| 文件 | world / 时机 | 作用 |
|------|--------------|------|
| `tax-recv-bootstrap.js` | ISOLATED，`document_start` | 读 chrome.storage 的资金接收 / 尾号 / 金库屏蔽设置，写到 `<html data-flap-*>` 并 postMessage，保证宿主第一个列表请求前 page-hook 已拿到设置；兜底注入 page-hook |
| `fee-core.js` | MAIN 与 ISOLATED 各加载一次 | 共享纯函数与平台注册表（4.0），也给 `tests/` 用 Node `require` |
| `page-hook.js` | MAIN，`document_start` | 钩宿主传输，产出 host-fee 条目；列表过滤（资金接收 / 金库 / 尾号屏蔽）；GMGN K 线「✦创建」跳转 |
| `content.js` | ISOLATED，`document_idle` | 站点策略、扫卡、`modeCache`、`/modes` 请求队列与退避、徽章和悬浮窗渲染、持久化缓存 |
| `popup.html/js/css` | 扩展弹窗 | 全部用户设置（写 chrome.storage，content 监听变化） |
| `style.css` | 随 content 注入 | 徽章与悬浮窗样式 |

page-hook 钩的宿主传输（都在 `installHostFeeNetworkHooks()` 下）：

| 传输 | 钩子 | 宿主 |
|------|------|------|
| XHR / fetch | `installHostFeeXhrTap` | GMGN `trenches_rank`、`token_fee_info`、`mutil_window_token_security_launchpad`、搜索；Debot REST |
| SharedWorker port | `installHostFeePortTap` | GMGN 战壕实时推送（`/_next/static/workers/gmgn.*.js`，`pumpRank-mix` 插件消息）。2026-11-24 起是 `columns-fields-v2`：`res.payload.data.columns.{NewCreations,Completing,Completed}`，`kind:"full"` 带 `data[]`，`kind:"patch"` 带 `additions[{mode,data}] / updates[{id,set}] / removals[id] / order{targetLen,replaces[{i,id}]}`，id=`${address}-bsc`；过滤走 `filterNcColumnV2InPlace`（v2 影子 `ncV2`）。旧格式 `newCreations.frame.replaces[]` 解析仍保留；Debot `sharedSocketWorker`。构造器基底取首次装钩子时的 `window.SharedWorker`（`getBaseSharedWorker`，0.9.37），链式调用其它扩展的包装，不绕过它们 |
| WebSocket | `installHostFeeWebSocketTap` | 主线程直连（GMGN 设了 `disableShareWorker`、或 Debot portal-ws） |

GMGN 列表数据的三种接收方式（js-mcp 2026-11-24，`_app` 的 `Signal.initMode` / `WorkerClient.onDegraded`）：

1. **SharedWorker**（桌面默认）：WSS（`ws.gmgn.ai/trs_ws`、`/v2/ws`）开在 Worker 里，页面只收 port 消息 `pumpRank-mix`（`columns-fields-v2`）。page-hook 靠替换 `window.SharedWorker` 构造器绑 port；构造器没被替换前 Worker 已经建好时绑不上（`data-flap-gmgn-sw-unbound="1"`），只剩 fiber 兜底。
2. **启动即主线程**：手机 UA（android/iphone/ipad/huaweibrowser…）或 `localStorage.disableShareWorker="true"`。WSS 开在页面，页面里跑同一套 Worker 代码，消息走假 port（不是 MessagePort），原始帧是 `{channel:"trenches_delta", data:{fid, v, t:[{a,c,f}]}}`，fid `bsc_nc_*` / `bsc_ncp_*` / `bsc_cp_*`；过滤和宿主数据走 JSON.parse 钩子。
3. **运行中降级**：心跳 3s 一次，超时扣 20 分，≤30 分时先 `workerReBuild(2s)`，失败就切主线程（`disableShareWorkerDegrade="true"` 可关掉降级）。page-hook 以页面里出现 `trs_ws` 连接为准（`noteGmgnTransport("main-thread-ws")`），会覆盖 shared-worker 状态并补装主线程钩子；`window.__flapFeeGmgnDegradedAt` 记降级时间。

排查用户「我这里不正常」先看 `<html data-flap-gmgn-transport>` 和 `data-flap-gmgn-sw-unbound`。
| React fiber | `installDomHostFeeReactTap` | DOM 卡片上的 `item` / `data` props，补网络钩子漏掉的卡 |

解析入口：`collectHostFeesFromJson()` → GMGN `gmgnHostFeeFromItem()`（读 `gmgnTal()`，已剔除 Flap 平台抽成；底层 `gmgnRawTal()` → `Core.gmgnPickTal`，兼容 `tax_allocation_v2` / `s_txa` 与以后的 `vN`，0.9.25）/ Debot `debotHostFeeFromRow()` → `finalizeHostFeeEntry()` → 合批 postMessage（每批 ≤48 条）。

page-hook ⇄ content 消息（`window.postMessage`，`source:"flap-fee-info"`）：

| 方向 | type | 内容 |
|------|------|------|
| hook → content | `host-fee-map` | host-fee 条目（分配 bps、买卖税、底池、篮子、`platform`、`flap_platform_bps`、`recv_addrs`） |
| hook → content | `host-fee-quote-patch` | 只补底池 / 分红名 |
| hook → content | `genius-addr-map` / `genius-reject-map` / `pons-skip-map` / `suffix-reject-map` | 平台判定结果（`suffix-reject-map`：尾号像 Flap/Four、宿主说是普通 DEX 池或别的平台，0.9.16） |
| hook → content | `card-mark-meta` | Dev 发币次数、推特、代号等卡片标记 |
| hook → content | `search-overlay-tokens` / `host-fee-ranks-done` / `spa` | 搜索弹层地址、首屏完成、SPA 路由 |
| content → hook | `host-fee-hello` | content 就绪，请求重放已有 host-fee |
| content → hook | `tax-recv-prefs` / `vault-hide-prefs` / `suffix-hide-prefs` / `hide-addrs` / `list-filter-refresh` | 屏蔽设置与要藏的地址 |
| content → hook | `basket-addr-cache` / `dev-count-verify` / `nc-reseat` / `flap-inject-page-hook` | 篮子符号、发币次数核对、新创建列重排、兜底注入 |

content 主流程：

```text
扫卡（SCAN_INTERVAL_MS=650，MutationObserver 触发 + 定时）
  → 抽 CA（href / 短地址 / fiber），按「链 + 平台」判定是否目标（4.1）
  → modeCache 有可画结果：直接画；host-fee 齐套：直接画（hostFeeCanSkipModes）
  → 否则入 requestQueue（queueToken）→ 合批（MAX_BATCH_TOKENS=48）→ POST /modes
  → 回包 normalizeResult → modeCache → 画徽章 + 悬浮窗模型（buildTipModel）
  → persistConfirmedModes → chrome.storage flapFeeInfo.modeCache.v5（7 天，800 条；checkedAt 超过 24h 后台再问一次）
  宿主条目和链上条目对不上（Core.hostChainAllocMismatch）→ 下一批 /modes 带 refresh（闸门见 4.3「重查」）
```

`/modes` 请求的重试与退避（`missingRetryState`，`queueToken` 与 `tokenNeedsModesFetch` 都会检查，**任何入口都不得绕过**）：

| 回包 | 早期重试 | 之后 |
|------|----------|------|
| `pending`（Worker 后台补链中） | GMGN 600/1400/2800ms（热区 400/900/1800ms） | 15s 起指数退避，上限 5min |
| `missing` / 请求失败 | GMGN 1000/2200/4000ms（热区 700/1500/2800ms） | 同上 |
| 空 unknown（❓️未，税 0） | 400/1200/2800ms 共 3 次 | 1→2→4→8min，上限 10min（Genius 不进冷却，按 isFreshUnknown 短 TTL 重查） |

宿主占位（只有 Tax、没有分配的 host-fee）不得覆盖链上的空 unknown（Genius 例外），否则每条宿主推送都会再打一次 `/modes`（0.9.2 修复的请求风暴）。pending / missing / 失败的退避只记给 `modeCache` 里还没有条目的币（`deferTokenRetry`）；已有宿主占位的币失败后靠下一条宿主推送或扫卡重试（0.9.3 恢复）。

### 2.3 Worker（`cloudflare/worker.js`）

- **缓存**：isolate 内存（10000 条）→ KV（7 天，0.9.22 前 30 天）。空 unknown 只进内存（6h），从不写 KV。KV 只写本次 miss 的 key，以及后台回源（revalidate）拿到的新结果。
- **软过期 / refresh（0.9.22）**：命中的结果超过 24h（`SOFT_TTL_SECONDS`），或插件 `refresh` 且超过 1h（`REFRESH_MIN_AGE_SECONDS`）：先回旧值，`ctx.waitUntil` 带 `revalidate` 回源，回包 `revalidating` 列出这些币。内存条目到期时先读 KV（别的 isolate 更新过就用 KV 的）。闸门：每 isolate 每币 10 分钟一次（成功失败都算）、每请求 ≤8、每 isolate 每分钟 ≤60、每授权 key（无 key 按 IP）每 10 分钟 ≤20 个 refresh；`refresh` 只认本批里的尾号币；回源拿到空 unknown 不覆盖已有分配。
- **回源**：全部 miss（或剩下的全是 Genius）时 `wait_chain` 直等；混批先回命中，miss 进 `pending` 并 `ctx.waitUntil` 后台补。回源总预算 18s，429/5xx/网络错误按 200/500ms 重试，只重试缺的 token。
- **负缓存纠错**：插件 `tax_hints` 表示宿主显示有税。空 unknown 且缓存 ≥120s 时当 miss，并在回源请求里带 `recheck`（`staleNegativeByHint`）。
- **完整性**：缺 label / bps / `top_payout_*` 的旧条目、vault gift 旧 →BNB、Genius 缺 `creator_recv_kind` 都当 miss（4.3）。
- **许可证**：`REQUIRE_LICENSE="1"` 时 `/modes` 需要 KV `license:<key>`；运营见 `ENABLE_FLAP_MONETIZATION.md`。
- **插件限流 / 急停（0.9.8）**：`loadClientConfig` 读 KV `config:client`（键存在即为准，`{}` 可放开 env 急停），没有则用 var `CLIENT_THROTTLE`（JSON）；isolate 缓存 60s，KV 失败沿用上一份、10s 后重试。字段 `disabled`（/modes 最先返回 503 `service_paused` + `Retry-After`，不查授权 / 限流 / KV / 后端）、`retry_after_sec`（10–3600，默认 300）、`min_interval_ms`（≤60000）、`max_batch`（8–48）、`hot_lane:false`、`below_ver`（0.9.9：只管 body `client_ver` < 它的插件和不报版本的 ≤0.9.8；不填 = 所有版本；`tools/client_throttle.py` 默认填当前 manifest 版本，`--all` 全量）。命中版本的 200 / 429 回包带 `client`（不含 `below_ver`），没命中的不带。body 在急停判断前解析（≤64KB）。CORS `Access-Control-Expose-Headers: Retry-After`。急停后插件仍会在每段暂停结束时各发 1 次请求（Worker 请求照样计费，但不读 KV、不回源）。操作：`python tools/client_throttle.py show|pause|slow|release|clear`（见 `cloudflare/README.md`）
- **授权位置（0.9.12）**：`Authorization: Bearer` + `X-Flap-Device-Id` 头（≤0.9.11、弹窗）或 body `license_key` + `device_id`（0.9.12+ 插件，简单请求免 OPTIONS 预检）。头优先。
- **无 key 请求省计费**：Worker 一旦被调用就计费，401 也算；只有 Worker 之前的 WAF / 限速规则拦掉的请求不计（[Workers 指标文档](https://developers.cloudflare.com/workers/observability/metrics-and-analytics)）。无 key 的 `/modes` 来自 0.7.99 之前的老插件（不认授权，401 后 0.9–12s 重试，`wrangler tail` 2026-11-24 约占全部 Worker 请求一半）。zone `tech-melon.top` → Security → WAF → Custom rules 加 Block 规则：`(http.host eq "taxinfo.tech-melon.top" and http.request.uri.path eq "/modes" and ((http.request.method eq "POST" and not any(http.request.headers.names[*] eq "authorization") and not http.request.uri.query contains "lic=1") or (http.request.method eq "OPTIONS" and not any(lower(http.request.headers["access-control-request-headers"][*])[*] contains "authorization"))))`。老插件遇到 403 会改走 `*.workers.dev`（WAF 管不到），所以要同时在 `wrangler.jsonc` 关 `workers_dev`（0.9.12+ 只在主域名网络失败时才会用它）
- **WAF 规则现状（2026-11-24 已上线）**：zone `tech-melon.top`（`49459d41…1655`，Free）自定义规则 ref `flap_block_nokey_modes`（rule id `c46135b4ce864f31803463826a2ec6e2`，ruleset `259489c8…ad22`），动作 Block，表达式同上。操作脚本 `_archive/2026-11-24/_run_cf_waf.py show|enable|disable`（Token 读 `cloudflare/.cf-waf-token`，权限 Zone WAF Edit + Zone Read + Analytics Read，只限这个 zone，不进 git）。回退：`disable`，或后台 Security → WAF → Custom rules 关掉。上线前用 `wrangler tail` 按同一逻辑模拟：付费请求 0 命中。
- **workers.dev 已关（2026-11-24）**：`wrangler.jsonc` `workers_dev: false`，请求在边缘回 404 / 1042，不调用 Worker。关之前 tail 90 秒：35 个付费设备里 3 个只走 workers.dev（≤0.9.8），无 key 的老插件大多也在打它。≤0.8.233 的插件只认 workers.dev，必须升级。WAF 表达式里头名、预检头列表都按 `lower()` 比较（HTTP/1.1 客户端可能发大写 `Authorization`）。Cloudflare 的 Browser Integrity Check 会拦没有浏览器 UA 的脚本请求（403 / 1010），用脚本测主域名要带浏览器 UA
- **FAC 实时下发（0.9.35）**：Durable Object `FacHub`（`wrangler.jsonc` binding `FAC_HUB`，migration `v1-fac-hub`，SQLite 后端，全局 `idFromName("global")`）。`/admin/fac-sync` 写 KV 后转给 `FacHub`：状态存 DO 存储（空时从 KV `config:fac` 起步），给每条连接发它没收到的增量，消息 `{t:"fac", fac_rev, fac_epoch, fac_items, fac_gap}` 与 `/modes` 回包同口径。插件 `GET /fac/ws?v=&rev=`，授权在 `Sec-WebSocket-Protocol`（`flapfac.v1, k.<key>, d.<device>`），Worker 依次判版本（`FAC_WS_MIN_VER` 0.9.35，老插件 426、不下发）、急停、授权、每 IP 限流（`facws:<ip>`）后进 DO。`"ping"` → `"pong"` 走 `setWebSocketAutoResponse`，不唤醒 DO。运维：`GET /admin/fac-hub`（连接数 / 版本分布）、`POST /admin/fac-hub`（广播 `{t:"probe"}`），Bearer = `FAC_SYNC_TOKEN`。插件侧见 4.3 FAC
- **测试**：`cloudflare/*.test.mjs`（Node 24 要列文件：`node --test cloudflare/*.test.mjs`），改 Worker 后先跑。

### 2.4 后端（`server/`）

| 文件 | 作用 |
|------|------|
| `fee_mode_server.py` | HTTP、token 校验与限额（单批 200）、HTTP 并发槽、内存 LRU + SQLite、`wait_chain` 槽位、5s 响应缓存与同批合并、负缓存与 `recheck`、定期清理 |
| `fee_mode.py` | 链上读取：`get_tax_allocations()` 整批（Flap Helper + Four + GeniusSnap 一次 Multicall3）、`build_allocation()` 分类与 label、符号解析、篮子金库成分 |
| `GeniusSnap.sol` → `_genius_snap_bin.txt` | Genius 批量读取合约（只用于 state-override，不上链）。改 `.sol` 后跑 `python tools/compile_genius_snap.py` 重新生成 |
| `fac_watch.py` | FAC（0.9.27）：WSS 订阅 VaultPortal 审计 / 工厂事件 + 每 10 分钟 `getLogs` 补漏 → 重读链写回缓存 → 推 Worker `/admin/fac-sync`。`/health` 的 `fac` 看连接、游标、rev、推送结果。`FLAP_FEE_FAC_WATCH=0` 关；`FLAP_FEE_BSC_WSS` 覆盖 WSS（默认由 NodeReal https 地址推出），没有 WSS 时每 60s 轮询 |
| `env_loader.py` | 读 `.env` |
| `flap-fee-info.service` / `flap-fee-info-watchdog.*` | systemd 主服务与每 30s 健康检查 |
| `nginx-*.conf` / `deploy-hk0.md` | 反代与部署说明 |
| `_probe_*.py` / `_test_*_inline.py` / `_dump_raw_helper.py` | 只读调研脚本（不部署），按需 `uv run python _probe_xxx.py` |

SQLite 表 `fee_modes(token, mode, fetched_at, payload)`，`payload` 存完整 JSON；无 payload 的旧行当 miss。正常结果 7 天（`FLAP_FEE_CACHE_TTL_SECONDS`，0.9.22 前 30 天），空 unknown 6 小时。Worker 转来的 `revalidate`（60s 有效）：缓存超过 `FLAP_FEE_REVALIDATE_MIN_AGE_SECONDS`（默认 600）才跳过内存 / SQLite 查链；查链失败不动旧缓存；查到空 unknown 而旧缓存有分配时保留旧值、不写负缓存。

---

## 3. 目录结构

```text
FlapFeeInfo/
├── AGENTS.md                     # Agent 入口，指向本文件            （公开）
├── CLAUDE.md                     # 本文件：架构与开发约定            （公开）
├── CHANGELOG.md                  # 逐版本实现备注，新版本加在顶部    （公开）
├── README.md                     # 用户向：安装与图标说明            （公开）
├── ENABLE_FLAP_MONETIZATION.md   # 收费启用运行手册                  （公开）
├── .gitignore                    # 默认忽略全部，只放行上面几份文档 + extension/
├── extension/                    # ★ 浏览器插件（公开包）
│   ├── manifest.json             # MV3；version 即插件版本
│   ├── fee-core.js               # 共享纯逻辑（CORE_VER）
│   ├── page-hook.js              # MAIN world 宿主数据钩子（HOOK_VER）
│   ├── content.js                # ISOLATED 主逻辑（PAGE_HOOK_VER 必须等于 HOOK_VER）
│   ├── tax-recv-bootstrap.js     # document_start 推屏蔽设置（PAGE_HOOK_VER 同上）
│   ├── popup.html / popup.js / popup.css
│   ├── style.css
│   └── icons/
├── private/clip-jump/            # 完整包 overlay：剪切板跳转 / 复制即搜 / 文章重点样式（不公开）
│   ├── overlay.json              # 叠加到 manifest 的权限、background、content_scripts、popup 脚本
│   ├── background.js             # service worker：定链（search_v3）、标签切换
│   ├── offscreen.* / clip-read.* / clip-focus.html / clip-offscreen-worker.js  # 后台读剪切板
│   ├── clip-content.js / clip-relay.js / clip-spa.js / page-hook-clip.js     # 页内监听与 SPA 跳转
│   ├── clip-search.js / clipboard-util.js / clip-popup.*                     # 复制即搜、工具、弹窗区块
│   ├── clip-article.js / clip-highlight.js / clip-nouns.js                   # 文章重点样式
│   └── README.md
├── cloudflare/                   # Worker（不公开）
│   ├── worker.js
│   ├── wrangler.jsonc            # 域名、KV、限流、REQUIRE_LICENSE
│   ├── *.test.mjs                # Worker 单测
│   └── README.md
├── server/                       # Python 后端（不公开），见 2.4
│   ├── fee_mode_server.py / fee_mode.py / env_loader.py
│   ├── GeniusSnap.sol / _genius_snap_bin.txt
│   ├── pyproject.toml / uv.lock  # uv；入口 flap-fee-server
│   ├── .env（本机密钥，勿提交）/ .env.example
│   ├── fee_mode_cache.sqlite3    # 本地缓存（勿提交）
│   ├── flap-fee-info*.service / *.timer / *-watchdog.sh
│   ├── nginx-*.conf / deploy-hk0.md / README.md
│   └── _probe_*.py 等            # 调研脚本
├── tests/fee-core.test.js        # node --test：fee-core 样本 + 结构守护（打包前自动跑）
├── tests/page-hook-v2-sanitize.test.js  # 开屏蔽后改写的 GMGN v2 patch 必须过宿主校验（0.9.21，打包前自动跑）
├── tools/                        # 长期使用的工具（不公开）
│   ├── ctl.py                    # 远端运维：status/health/test/deploy/logs/restart/watchdog-*（无参数进菜单）
│   ├── pack_extension.py         # 打包：校验版本号 → 跑 tests → 公开包 + 完整包 + dist/unpacked-full
│   └── compile_genius_snap.py    # solc 0.8.26 编译 GeniusSnap.sol → server/_genius_snap_bin.txt
├── image/                        # README 用图
├── dist/                         # 打包产物、release notes、调试导出（忽略）
├── _archive/YYYY-MM-DD/          # 用过的一次性脚本与临时数据（忽略，需要时可找回）
└── _run_*.py                     # 当次任务的一次性命令封装（忽略）；用完移到 _archive/
```

脚本放置约定：

- **长期复用**（打包、编译、运维）放 `tools/`，不用 `_run_` 前缀。
- **一次性**（某次部署、发版、调研的命令封装）用根目录 `_run_*.py`；任务结束移到 `_archive/<当天日期>/`。临时数据用 `_tmp_*`，同样归档。
- 根目录 `_*` 文件和 `_archive/` 都不进 git，所以**不要直接删除**（删了无法恢复），统一归档。

---

## 4. 关键实现约定

### 4.0 共享逻辑 `fee-core.js`（单一来源）

- **平台注册表** `PLATFORMS`：`flap / four / geniusfun`（source=modes）、`pons_v2 / longxyz / brew / four_pool / flap_cas20`（source=host，只用网站原始数据。`brew` 精确匹配 launchpad，不占 6666；`four_pool` 只认尾号 4444，不设 launchpad，避免抢走 ffff 的 four；`flap_cas20` 只认 CAS20 地址前缀，不设 launchpad、排在 flap 前面）。新增平台先改这里（launchpad 匹配、尾号提示、点击链接），再补 `tests/fee-core.test.js` 样本。
- **平台只在 page-hook 判定一次**：host-fee entry 带 `platform`，content 以它为准（点击跳转、longxyz 集合）；content 不再按尾号/fiber 自猜新平台。`__pons_v2` / `__geniusfun` 仍保留兼容。
- 已收敛的纯函数：`ratioToBps`（GMGN 比例）、`pctToBps`（Debot 百分比）、`gmgnDisplayedTaxBps`（卡片 Tax 跟合计税率）、`feeEntryIsPureVault`、`compactBasketSymbol`（展示名：实际字符与大小写，最多 6 字）/ `compactStemSymbol` / `symbolKey` / `sameSymbol`（比较两个符号一律用它，不分大小写）、`basketSymbolMatchesDom`、`normalizeCardMarkHandle`、`isGeniusFunSuffix`、`isFourPoolSuffix`、`taxDetailUrl`；Flap Hook `normalizeFlapHook` / `flapHookLabel` / `flapHookInfoUrl`；篮子 `normalizeBasketAssets` / `dedupeBasketAssets`（剥 `<>`）/ `basketDisplaySymbols` / `basketSymbolsReady` / `basketLikelyTruncated` / `isSingleAssetStockVault` / `mergeBasketWithTaxDomSymbols`；`suffixRulesMatch`（尾号规则，门禁各自做）；`isFlapPlatformRecipient` / `flapPlatformCutBps` / `stripFlapPlatformTal`（GMGN Flap 平台抽成，见 4.2）；`taxInnerReuseStep`（虚拟列表复用残留内图状态机）。**禁止**在 content/page-hook 重新声明（测试会拦）。
- `CORE_VER`：fee-core API 变更必须 +1（插件重载不刷页时 MAIN world 留旧版，同版号会跳过）。
- 加载顺序：manifest `["fee-core.js","page-hook.js"]` / `["fee-core.js","content.js"]`；bootstrap、content、完整包 background 的 page-hook 兜底注入都先注 fee-core（测试守护）。`fee-core.js` 在 `web_accessible_resources`。
- content 收 host-fee：`entry.platform` 为准推导 `__pons_v2`（source=host）/ `__geniusfun`；无 platform 的旧路径（Genius stub）才退回旧标记。
- 两边**有意**保留的同名函数（DOM / 语义不同，勿合并）：`hostFeePaintComplete`（page-hook 首帧粗判需报价地址，content 另认 WBNB 分红/报价名就绪）、`gmgnTaxInnerStemSig`（两边 DOM 查找范围不同）、`gmgnTaxInnerStaleAfterReuse` / `shouldHideByCustomSuffix`（外壳各自取 DOM/门禁，核心走 fee-core）。

### 4.1 Token 过滤

Flap/Four 三层统一正则（概念上）：

```text
^0x[a-fA-F0-9]{36}(8888|7777|ffff)$
```

Genius.fun 尾号（不进上面这条，避免走 Flap Helper）：

```text
^0x[a-fA-F0-9]{36}6666$
```

改尾号规则时：**extension + worker + fee_mode_server + fee_mode** 必须同步。

其它平台 **不扩这条正则**，一律 **链 + 平台**：

| 链 | 平台 | 识别 | `/modes` |
|----|------|------|----------|
| BSC | Flap | href `/bsc/token` + 尾号 8888/7777；launchpad 有则须 flap | Helper |
| BSC | Four.meme | href `/bsc/token` + 尾号 ffff；launchpad 有则须 fourmeme | Multicall |
| BSC | Genius.fun | host-fee/API `launchpad`/`lpp`/`pool.exchange` = `geniusfun`（尾号随机）。禁止扫任意 BSC 卡扒 fiber | 仅已标记 CA，`platforms[ca]=geniusfun` |
| Robinhood | Pons V2 | href `/robinhood/token` + `pons_v2`（旧 id `pons` 是 v1） | 不打 |
| Robinhood | Long.xyz | `launchpad_platform=longxyz` **且** GMGN 带非空 `tax_allocation`（与 Pons V2 同一条 host-fee 通道，`__longxyz` 仅用于点击跳 `app.long.xyz/tokens/{ca}`）；缺数据不画、不 ⏳ | 不打 |
| BSC | Brew | `launchpad` 精确 `brew`（尾号常 6666，不得当 Genius） | 不打。GMGN host-fee：无 `s_tal` 只画底池，有 `s_tal` 再画分配 |
| BSC | Four 已迁移底池 | 尾号 `4444`（launchpad 仍可是 fourmeme） | 不打。只画 🖐️ 底池，不画 ❓️ / ⏳；点击 four.meme |
| BSC | Flap CAS20 | 地址 `^0xca520000000000000000[0-9a-f]{16}(8888\|7777)$`（`Core.isFlapCas20Addr`；仍在上面的 Flap 正则里，靠 `isHostOnlyPoolAddr` 挡掉 `/modes`）。宿主旁证：GMGN `standard:"cas20"`、Debot `tags` 含 `cas20` | 不打。`🦋{底池} \| CAS20`（分配段是 SVG 图形标签 `buildCas20Chip`：RWA 柱式建筑图标 + 小号 CAS20，无边框 12px 高，与徽章文字中线对齐；文字仍是 CAS20）；底池优先 `launch_quote_address`（GMGN 搜索的 `quote_address` 是当前主交易对）。GMGN 平台名是 `flap_pve`：搜索弹层开「Flap Tax」时 page-hook 给 `search_v4` 请求补 `flap_pve`、回包里 CAS20 改报 `flap`，否则搜不到（0.9.36） |

K 线顶栏的宿主数据（0.9.32）：CAS20 / 4444 / brew 没有 `/modes` 可等。GMGN K 线拉 `mrwapi/v2/token_full_info`（不再打 `token_fee_info`），Debot 顶栏纤维只有 `{chain,address}`，所以 page-hook 单独解析这两个响应：`collectHostOnlyFromGmgnFullInfo` / `collectHostOnlyFromDebotDetail`（`/api/dashboard/token/detail`），只处理 `isHostOnlyDetailToken`（CAS20、4444、`launchpad=brew`），不进通用解析，Flap / Four 税币照旧等 `/modes`。

Flap CAS20 调研（js-mcp 2026-12-28）：BEP-702 代币是链上预编译，地址 = `0xCA52` + 8 个零字节 + 类型字节（`00` Asset）+ 9 字节指纹，Flap 把尾号刷成 7777。flap.sh `newCas20HookToken` 没有税率参数，taxinfo 页「不是税收代币」，代币页「总税收 0%/0%、0.25% Hook 手续费」，毕业进 Pancake V4（hook `0x0000cfc8…f00000`）。Helper `getTaxTokenInfoV2` 回空。Worker / 后端的伪造地址过滤会把这种地址判成 `invalid`（中间 16 个 0），所以插件一定不能把它送进 `/modes`。

Long.xyz 调研（js-mcp 2026-09）：地址多为 `…1e18` 靓号；Uniswap v4 hook 动态费（`pool_type: v4_rehype`，`fee_params` 从高衰减到 ~1.6%），代币本身 `buy_tax/sell_tax=0`；GMGN 列表与 `token_fee_info` **都没有 `tax_allocation`**，所以当前一律不画。手续费去向只在 Long.xyz 自家 API（`token_fee_receiver_address`，默认=创建者），按约定不用。底池名来自 GMGN `quotes.json`（如 `0xc0d6…`→META）。Long.xyz 也在 Base，只接 Robinhood。

Worker / Python **只在插件已标 `geniusfun` 时** 放行非尾号 CA，并链上校验 `curve.factory()` ∈ { `0x78EAE953…8138afe31`（v1，原生 BNB/BNCB）, `0x37ee8aee…79928a37`（v2，AMCB/AGPUB 等代币报价，同 owner `0xe7c7…fd98`）, `0x52609d5d…0878ab67`（v3 `GeniusConfigurableFactory`，2026-11，见 4.2）}。

尾号 `8888` / `7777` / `ffff` 同样只是快路径（0.9.16，`Core.suffixLaunchpadMismatch`）：GMGN 的 launchpad 字段（`launchpad` / `launchpad_platform` / `lpp` / `lp`）里没有对应平台，却明确是普通 DEX 池（`pool_*` / `pancake*` / `uniswap*` / `thena*`）或别的已登记平台时，page-hook 记入 suffix-reject 集合并通知 content，**不画、不打 `/modes`**。迁移过的 Flap / Four 币 launchpad 仍是 flap / fourmeme；字段全空或是没见过的 launchpad（gang、binance_agent…）照旧当目标。Robinhood 不归这条。Debot 暂不套用。

尾号 `6666` 只是 Genius 快路径：宿主明确给了别的 launchpad（如 Debot `cheesepad_melt`）时 page-hook 记入 not-genius 集合并通知 content，**不画、不打 `/modes`**。`launchpad=brew` 同样不当 Genius：用 GMGN 画底池/分配，**不打 `/modes`**。尾号 `4444` 与 brew **不进**上面的 Flap/Four 正则，也不进 Worker / Python。

### 4.2 链上 Helper

- 地址：`0x53841c73217735F37BC1775538b03b23feFD8346`
- 方法：`getTaxTokenInfoV2(address)`
- 实现：`server/fee_mode.py` → `get_tax_allocation()` / 兼容 `get_fee_mode()`
- Genius.fun：`get_tax_allocations()` 整批 **1 次 eth_call**（Flap Helper + Four views + GeniusSnap state-override）。Snap 失败才回退 2 次 Multicall3。主文案 `🎁→GMEB` / `👨‍🍳→BNB`（Flap 箭头，比例只在 tooltip）
- Genius 创作者份额（税内 12.5%）收款人 = 曲线 `deployer()`，发币人 = 代币 `deployer()`（Snap 前 9 字，v3 共 22 字）。`creator_recv_kind`：`launcher`（发币人自己）/ `platform`（`0xe7c7…fd98`，份额并进 `platform_bps`=3750，`market_bps`=0）/ `other`（发币时填的别的地址）。采样 135 枚约 56% / 30% / 13%，与工厂版本无关。GMGN `s_tal` 的「Dev / 其它」标签不可信（两种都标反过），插件只认 `/modes`。主文案链上确认 Dev 有份才在 🎁 旁并排 👨‍🍳：`🎁👨‍🍳→GENI`；归平台是 `🎁→GENI`
- Genius v3（js-mcp 2026-11，工厂 `0x52609d5d…ab67`，源码在 Sourcify）：代币 / 曲线（`GeniusConfigurableCurve`）/ `GeniusEconomicsProcessor` 都是 EIP-1167 克隆。税 = 平台 `platformBps`（0.5%，收款 `0xe7c7…fd98`）+ 创作者 `buyBps`/`sellBps`（0–10%，发币人配）。创作者税先扣 integrator 抽成，再按 `allocation{recipient, burn, rewards, liquidity}`（和 = 10000）分：recipient → 👨‍🍳（`recipients[]` 最多 10 个钱包；有 `templateVault` / `revenueTemplate.factory` 时记 🎁），rewards → 💎（分红币 `rewardAsset`），burn → 🔥，liquidity → 💧。曲线没有 `toFoundation()`，`feeBps` 只是平台费；全量策略走 `factory.policyOf(token)`。Snap 每枚 22 字（第 9–21 字是 v3 策略），份额仍按占总税 bps，平台 + integrator 进 `platform_bps`。创作者税为 0 / `expiresAt` 已过：`mode=unknown` 但买卖税 = 平台费、`platform_bps=10000`，三层都当定案；插件只画底池。开盘 15 秒防狙击税（99% 递减）不进分配
- GMGN 对 v3 的 `tax_allocation` 按总税拆：`dividend 0.667 + marketing 0.333`（`marketing_recipients` 仅 `Genius Platform 0xe7c7…`）。page-hook `gmgnGeniusSplitFromTal` 把平台剔掉，插件悬浮窗按「1 − 其它份额」还原平台行

分类规则（`build_allocation`）：

```text
segments = []
if dividendBps > 0:        💎
if gift_bps > 0:           🎁，且 marketBps>0 时并列 👨‍🍳（Genius 金库+厨师）
elif marketBps > 0:        🎁 if is_vault else 👨‍🍳
if giggle_charity_bps > 0: 🎓
if binance_charity_bps > 0:💛
if deflationBps > 0:       🔥
if lpBps > 0:              💧

0 段 → unknown
1 段 → 单标签 mode（holder/creator/gift/giggle/binance/burn/lp）
多段 → mode=hybrid

最大份额段始终标注 →SYMBOL（与池子 quote 相同也不省略）
  holder → dividendToken（空则 quote/WBNB）
  gift（vault）→ dividendToken（税info「分红 Token」；空则 quote/WBNB）
  creator/lp/giggle/binance → quoteToken（空则 WBNB）
  burn → taxToken 自身
  并列 bps 时优先级: holder > gift > giggle > binance > creator > burn > lp
  注：币股篮子成分（NVDA/SPCX）属 vault 内部，不进 →SYMBOL
```

插件侧可用 bps **本地再拼紧凑 label**（去空格）+ `top_payout_symbol` 补 `→`；后端 `label`/`title` 仍以 API 为准。

Flap 平台抽成（js-mcp 2026-11）：GMGN s_tal 对部分**已迁移外盘** Flap 币单列平台 10%（`marketing` 0.1 + `marketing_recipients` 仅一条 Flap Platform `0x8a08d98c…ab0e`）。内盘未见；同样已迁移、分红 100% 的币多数没有这一条，所以按收款方识别，不按内外盘门禁。链上 Helper 不含这份（`dividend_bps=10000`）。page-hook `gmgnTal()` 统一走 `Core.stripFlapPlatformTal`：剔除平台 → 其余 ÷(1-平台) 回到链上口径，`flap_platform_bps` 随 host-fee 传给 content；悬浮窗按总税还原并单列「🦋 Flap 平台」。WSS 半包缺收款方时按同 CA 已见平台份额兜底。**战壕「新创建」列（`newCreations`）的 s_tal 永远不带 `marketing_recipients`**（内盘同样有平台 10%，HTTP `token_fee_info` 才有），所以 content 悬浮时 `probeFlapPlatformCut` 按需拉 `token_fee_info`（只在悬浮、且推送 / 被动 XHR / 缓存都没有份额时；缓存见 10 节 `hostFacts.v1`），tooltip 分配行每次悬浮重算。徽章本身不按代币发 HTTP。服务端 / Worker 不改。

GMGN「第三方工具」收款方（js-mcp 2026-12，`0xdd80…7777` / `0x1392…7777`）：s_tal `marketing_recipients` 除了 Flap 平台，还有普通钱包 `0x7eaf…4837`（总税 5.4%）。链上 Helper `dividend_bps=10000`、`market_bps=0`；GMGN 前端对这两个币写死「分红 90% / 第三方工具 0% / Flap 协议 10%」。fee-core `foldThirdPartyToolTal`（page-hook `gmgnTal` 对 Flap 尾号走 `Core.normalizeFlapGmgnTal` = 剔平台 + 并工具）：非金库、收款方不是平台 / 金库、地址不等于 `market_address` / `vault_address` → 份额并回分红；没有分红就标 `third_party_tool_unresolved` 交给 `/modes`。工具地址不进 `recv_addrs`，悬浮窗显示「🧰 第三方工具 0x7e…4837 0%」。徽章 `🦋BNCB | 💎→BNCB`。

Flap 命名基金（`isVault=false`，收款地址在 v1 `marketingWallet`、v2 `vaultInfo.addr`）：`0xc7f501…f4a4` giggle fund 把 `marketBps` 挪进 🎓；`0x8b99f3…517d` Binance Charity 挪进 💛。CZ `0x28816c…9307` 仍是 👨‍🍳。旧缓存里基金地址仍挂着 `market_bps` 且慈善段为 0 时当 miss。

### 4.3 API 响应（`POST /modes`）

```json
{
  "ok": true,
  "results": {
    "0x...7777": {
      "mode": "hybrid",
      "label": "💎90%→SPCXB 👨‍🍳10%",
      "title": "税收分配: ...\n买税 1% | 卖税 1%\n最大份额(持有人分红): →SPCXB (...)",
      "dividend_bps": 9000,
      "market_bps": 1000,
      "deflation_bps": 0,
      "lp_bps": 0,
      "giggle_charity_bps": 0,
      "binance_charity_bps": 0,
      "is_vault": false,
      "buy_tax_bps": 100,
      "sell_tax_bps": 100,
      "dividend_token": "0x...",
      "quote_token": "0x...",
      "dividend_symbol": "SPCXB",
      "quote_symbol": "SPCXB",
      "tax_symbol": "...",
      "top_segment": "holder",
      "top_payout_token": "0x...",
      "top_payout_symbol": "SPCXB",
      "fetched_at": 1730000000,
      "source": "chain|memory|sqlite|cf-memory|cf-kv"
    }
  },
  "missing": [],
  "invalid": []
}
```

Hook 代币（0.9.38）：`mode=hook`，分配 bps 全 0，`buy/sell_tax_bps` 是 Hook 手续费，多带 `hook{kind:"lp_burn"|"unknown", buy_fee_bps, sell_fee_bps, protocol_share_bps, burn_bps, burn_interval, compound_interval}`（数据来自 Helper `getTokenHookInfo`，`hookSlot` `0x8484a4…1d00` = LP_BURN、`0x2172f9…5300` = CAS20 不改）。后端 Flap 空 unknown 带 `hook_rev`，没有的旧行当 miss 重查一次。Worker 对 `client_ver` < 0.9.39（`HOOK_MODE_MIN_VER`，或不报）的插件把 hook 结果换成空 unknown（`downgradeHookResultsForClient`），否则老插件 `normalizeResult` 回 null、当 missing 一直重试。

FAC（0.9.27）：Flap 金库币结果多带 `risk_level`（`1` = 通过 Flap 安心认证，= taxinfo「通过FAC」）和 `vault_factory`；非金库没有这两个键。三层都不把缺这两个键的旧条目当 miss。插件请求带 `fac_rev`（首次 `null`）/ `fac_need`（≤8），回包多 `fac_rev`、`fac_items[{rev,k:"t"|"f",a,l}]`、`fac_gap`。细节见 CHANGELOG 0.9.27。

FAC 下发（0.9.35）：搭 `/modes` 回包只是兜底（0.9.34 起战壕几乎不发 `/modes`，变更要刷新才到）。插件读完 `flapFeeInfo.fac.v1` 后连 Worker `/fac/ws`，收到 `{t:"fac",…}` 走 `applyFacResponse` → `facRepaint`。**不轮询、不定时心跳**：切回标签页 / `online` 时发一次 `"ping"`，5s 没 `"pong"` 重连；断线 2s/5s/15s/60s/5min + 抖动重连，带本地 rev 补齐；隐藏 5 分钟断开。排查看 `<html data-flap-fac-ws>`（connecting / open / closed / off）和 `data-flap-fac-rev`，服务端看 `GET /admin/fac-hub`。

缓存：

- 后端：内存 + SQLite `payload` JSON；**无完整 payload 的旧行当 miss**；连接按事务显式关闭，过期行默认每 6 小时清理，短批次响应缓存上限 128；HTTP 槽位满时默认短等 250ms 再决定是否返回 503
- Worker：isolate 内存 + KV；**缺 label/bps/top_payout_* 的旧条目当 miss**；vault gift 仍 `top_payout≠dividend_token` 的旧 →BNB 行当 miss；回源结果用 `ctx.waitUntil()` 异步落 KV（**仅 miss 的 key**，已命中不重写）；18s 回源预算内对瞬时 429/5xx/网络失败及部分 `missing` 做 200/500ms 温和重试，且只重试缺失 token
- 后端 SQLite：同上 stale gift 规则强制回源
- Genius 空 unknown（税 0）先退避再封顶：后端第 N 次空结果距今满 `FLAP_FEE_GENIUS_EMPTY_RECHECK_DELAYS`（默认 `15,60,300` 秒）第 N 档才回源，3 次重查后仍空就按普通 6h 负缓存。计数 `genius_empty_n` 随 payload 进 SQLite（重启接着数）；`genius_rev` 是工厂白名单指纹（`fee_mode.GENIUS_RULES_REV`），加新工厂部署后旧负缓存满 15s 即重查。2026-11-24 v3 工厂未识别时没有这道闸：6 小时 5.3 万次链上重查，`wait_chain` 12 槽占满，Flap 新币跟着降级成 pending（⏳待加载）、319 次 503
- **空结果 ≠ 请求失败**（后端）：空结果是链上确定答案（没有曲线 / 工厂不在白名单 / 合约 revert），会缓存并按上一条计次数。请求失败（RPC 超时、5xx、整批异常，以及「有曲线却读不到 `factory()` / 必需 view」「v3 `policyOf` 瞬时失败」）没有答案：不写缓存、不计空结果次数、不重置计数，只按 token 退避 `FLAP_FEE_CHAIN_FAIL_BACKOFF`（默认 `2,5,15,30,60` 秒，封顶 60s、不放弃），退避期内该 token 回 pending / missing。`/health` 的 `chain_fail_backoff_tokens` 是当前在退避里的数量
- Genius v3 创作者税有期限（`feeDuration`，至少 1 年）：结果带 `creator_expires_at`，后端 / Worker 过期即当 miss 回源（到期后只剩平台费）。插件本地缓存不看这个字段（24h 软过期 / 7 天硬过期会随 `/modes` 刷新）
- Genius v3 买卖税可不同：份额分母是「平台 + max(买, 卖)」，插件 `geniusShareToTokenBps` 同口径
- Genius（`platform=geniusfun`、非 unknown）缺 `creator_recv_kind` 键：后端 / Worker / 插件 `chrome.storage` 三层都当 miss（等同删除，谁看谁回源，不主动扫）

- 插件：`chrome.storage` key `flapFeeInfo.modeCache.v5`（7 天，最多 800 条；条目带 `checkedAt` = 上次 `/modes` 确认时间）
- **重查（0.9.22）**：三层硬过期都是 7 天。另有两条重查入口，最后都只是「下一批 `/modes` 带上这个币」，不单独发请求：
  - 软过期：插件条目 `checkedAt` 超过 24h，照常先画、后台问一次（每币每标签页 24h 一次，每分钟 ≤24 个）。Worker 自己的副本也超过 24h 才回源，回包 `revalidating` 时插件 20s 后补问一次（每币 10 分钟一次）
  - 宿主对不上：`applyHostFeeEntries` 用 `Core.hostChainAllocMismatch` 比链上条目和宿主条目的四个桶（分红 / 收款 = 厨师 + 金库 + 慈善 / 销毁 / 回流，差 >3%；链上空 unknown 而宿主有分配也算），对不上就带 `refresh`。**只触发重查，宿主数据不写进链上条目**。不参与：Genius、host-only 平台、金库 / 币股、宿主 `__needsChain`、Flap 不带收款方的半包（`flap_cut_known` 不为真）。Four / fiber 要同一签名隔 ≥3s 见两次
  - 防无限重查（GMGN 和后端口径永久不同时）：`Core.refreshGate` 三道闸（重查后链上刚查过仍对不上 → ack 这对签名 7 天；每币 6h 一次；每币 7 天 ≤3 次）存 `flapFeeInfo.revalidate.v1`，另加每标签页令牌桶（3 个，2 分钟补 1）和每币一个在途 refresh。改这块逻辑先补 `tests/fee-core.test.js` 的 refreshGate 样本

### 4.4 插件站点策略

| 域名 | 策略名 | 说明 |
|------|--------|------|
| `*.gmgn.ai` | gmgn | BSC 税币徽章；**Robinhood pons v2** 同挂 Tax 外侧（不打 `/modes`） |
| `*.debot.ai` | debot | 指标行挂载 |
| `*.gungnir.bot` | debot | **与 Debot 同站不同域名**（同 Vite / 同 API）。测 Debot 即覆盖，不必单独开 Gungnir |

Debot 混合战壕按**卡 href** 认链（`/token/bsc/` vs `/token/robinhood/`），不是整页一条链。扫卡必须同时收两种 href（不能只用 8888/7777/ffff 选择器）。Robinhood 列只画 **pons_v2**（不打 `/modes`）；同页 BSC 税币仍走 `/modes`。longxyz / bankr / pons v1 不画。Gungnir=Debot。

底池前缀：Flap=🦋、Four=🖐️、pons v2 / 其它=🪙。Robinhood 默认报价 **ETH**（`icon_robinhoodeth` 或空地址）；QQQ/SPY 走 Tax 外 `/static/quotes` + `quotes.json` 的 `configs.robinhood`。

新增站点：

1. `manifest.json` → `content_scripts.matches`  
2. `content.js` → `createSiteStrategy()`  
3. 用 js-mcp 对比 DOM/资源哈希，能复用则复用  

注意：`Extension context invalidated` 出现在「重载扩展但未刷新页面」；`content.js` 已做 context 校验，仍应提示用户刷新页。

#### 底池 / 报价文案（`extractQuoteSymbol`，纯 DOM）

| 站点 | 识别方式 |
|------|----------|
| Debot / Gungnir | 战壕 `[aria-label*="流动池"]` / `img[alt]`（如 `BNB 流动池`）；**搜索弹层不走 host-fee / tokenPair 快路径，只等 `/modes`**（只用宿主数据的 CAS20 / 4444 / brew 除外；Debot 输入搜索 2026-12 起是 `POST /api/search`，地址在 `data.tokens[].meta.address`，0.9.36 起认；GMGN 搜索 0.9.16 起相反：`search_v4` 的 `tax_allocation` 齐套就不打 `/modes`；0.9.29 起零地址底池 `0x0…0` 在搜索里按 BNB 算齐套（0.9.30 起战壕也一样，`hostZeroQuoteReady`；只认 GMGN）；0.9.34 起 Flap 币宿主有营销份额或标了金库的先画宿主数据、不画 ⏳、不打 `/modes`（`hostFlapVaultLike` / `hostVaultPaintable`），卡片市值 ≥ $8k 或就是当前 K 线页的币再后台核对一次（`noteHostVerifyCandidate` + `sweepHostVerifyCandidates`，`wantRevalidate`，pending / missing 按 600/1400/2800ms 补问），链上结果覆盖宿主条目；0.9.31–0.9.33 曾一律等 `/modes` 画 ⏳（新创建列每枚多等 0.7–1.2s、几千刀的新币也全打后端）；搜索的 `/modes` 走热通道不排在战壕主批后面）。已画出的非 BNB 底池不得被空 DOM 默认 BNB 回退 |
| GMGN RWA/美股 | `img[alt$=" quote icon"]` 或 `/static/quotes/{sym}.png` |
| GMGN 特殊报价 | `data-icon` / `/static/icons/icon_usd1_*` 等 → `USD1` / `USDT` / `USDC` / `WETH`；Robinhood `icon_robinhoodeth` → `ETH` |
| GMGN 默认 BNB 池 | **常无图标**（`quote_address=0x0`）；BSC 上无特殊报价时默认 `BNB` |
| GMGN Robinhood 默认 ETH 池 | 空地址 / 仅 ETH 小标 → `ETH`（`GMGN_CHAIN_NATIVE_QUOTE.robinhood`） |
| GMGN 税收分红图 | `TaxDividendTokenIcon`（`TaxDividendTokenIcons.tsx`）：`/static/quotes/{title}.png` 或 `external-res` logo；fiber `tokenInfo.{address,symbol}` |
| GMGN 底池图 | Tax **外** `LaunchpadImageIcon` 的 `/static/quotes/`；**不是** `/static/lpp/` 发射台 logo |
| GMGN 报价目录 | 同源 `/static/config/quotes.json`（`v`+`configs.{chain}[]`：`ca/title/iconSrcDark`）；新池子随 GMGN 更新，插件启动拉取 |
| GMGN 非 vault 底池 | Tax 外 quotes 芯片 + `quote_address` 目录映射（`SPCXB`→`SPCX`、`QQQB`、`XAUT0`）；禁止当股票芯片回退 BNB |
| **币股篮子金库** | 忽略 Tax 内篮子芯片；底池固定 `BNB`（Helper quote 空则 WBNB） |
| **税收金库（无篮子）** | 跟 Pancake/Helper quote（如已迁池 `QQQB`），不要因为 `is_vault` 就画 BNB |

- 扫卡间隔：`SCAN_INTERVAL_MS = 650`  
- Tab 恢复：仅 in-flight ≥12s 才 force recover，避免 Abort 风暴（`0.2.7+`）  
- 强制 recover 时用 `activeBatchTokens` 回填队列，防止丢 token  

### 4.5 验收样本

| CA / 场景 | 期望 |
|-----------|------|
| `0x556f0944357fb9a789c4a374095d3ce9ffba7777` | fee `💎90%👨‍🍳10%` hybrid；有报价时 `🪙… \| 💎90%👨‍🍳10%` |
| `0x789476401ce0df8805f6e8a9a1e7439aac117777` | `🎁100%` gift（币股 vault） |
| `0x7f048908f1fcc57d836c258143004c4597937777` | 币股 `🦋BNB \| 📈NVDAB&FXION`（底池是 BNB；0.9.18 及以前剥 B 显示 `NVDA`） |
| `0x78471d87a30d2b073d1a775eccee299393157777` | 非 vault SPCXB 底池 `🦋SPCXB \| 💎→SPCXB`（`Glorb/SPCXB`，禁止回退 BNB） |
| `0x28e9053bd9c4057da73e99282818cc5c4bc07777` | 币股 `🦋BNB \| 📈FXION`（底池是 BNB；0.9.9 及以前是截 4 字的 `FXIO`） |
| `0x83f2a3e66396a5489ecc9c1cbc67aee524af7777` | 税收金库已迁 Pancake `🦋QQQB \| 🎁→QQQB`（不要画成 `🦋BNB`） |
| `0xbd6bfe956474f156ad4545bbe83b33cf767c7777` | SPCXB 底池税收金库 `🦋SPCXB \| 🎁70%→SPCXB💎30%`（不要 `🦋BNB` / `📈SPCXB`） |
| `0x28b8aa38bbcb083a481383151c03074463ceffff` | Four v2 慈善 `🎓50%💛50%` hybrid；有报价时 `🖐️GMEB \| 🎓50%→GMEB💛50%` |
| GMGN BSC 默认 BNB 池 7777/8888 | `🪙BNB \| …` |
| GMGN USD1 池（`IconUsd116pxS`） | `🪙USD1 \| …` |
| GMGN Robinhood pons v2 + QQQ 分红 | `🪙QQQ \| 💎→QQQ`（`launchpad=pons_v2`，不打 `/modes`；底池不要画成 ETH） |
| GMGN Robinhood pons v2 + USDG 分红 | `🪙USDG \| 💎→USDG`（`qa=0x5fc5360…`，不要画成 `🪙ETH`） |
| GMGN Robinhood pons v2 + WETH 底池 | `🪙WETH \| …`（`qa=0xc08751e4…`，不要收成 ETH 或藏箭头） |
| GMGN Robinhood pons v2 + ETH 厨师 | `🪙ETH \| 👨‍🍳`（已开盘列仍是 `pons_v2`） |
| GMGN Robinhood longxyz / bankr / pons v1 | **不画徽章**（longxyz 例外：GMGN 日后带 `tax_allocation` 则按 Pons V2 画，如 `🪙META \| 👨‍🍳→META`） |
| Debot `?chain=bsc` 或 `?chain=robinhood` 混合三列 `/token/bsc/…7777` | 现有 BSC 徽章，打 `/modes`；底池 🦋/BNB 等跟卡走 |
| Debot 同页 `/token/robinhood/` + `meta.launchpad=pons_v2` | 💎/👨‍🍳 + 🪙ETH/USDG/SPY；**不打** `/modes` |
| Debot `/token/bsc/…` + `meta.launchpad=geniusfun` | stub 先 `🪙BNCB`/`🪙GMEB`，再 `/modes` 成 `🎁→`/`👨‍🍳→`；**禁止** `founder_pct≈83%` 画 👨‍🍳 |
| Debot 同页 robinhood long / bankr / pons v1 | **不画** |
| GMGN BSC Genius.fun `0x69838bdf075242ce6578e48276d7e9e02b44794f` | `launchpad=geniusfun` 才扫/入队；主文案 `🪙BNCB \| 🎁→BNCB`（创作者 `🪙BNB \| 👨‍🍳→BNB`）；`🎁50%👨‍🍳12.5%🔥12.5%` + 平台 0.5% 只在 tooltip；点击 genius.fun；非 geniusfun 的 BSC 卡不打 `/modes` |
| GMGN Genius `0xe7f0fc2e…6666`（AMCB 池，v2 factory） | `/modes` = `🎁→AMCB`（金库 50%/Dev 12.5%/🔥12.5%）；K 线顶栏 `🪙AMCB \| 🎁→AMCB`（战壕全局选 HOOD 时也要出），禁止 `🪙WETH \| ❓️未` 或空白 |
| Debot `0x2aaa8077…89187777`（Rat Lab） | `🦋AMZN \| 💎99%→AMZN👨‍🍳1%`（Debot `founder_pct_other:1` 是 1%，禁止 `👨‍🍳→AMZN💎99%`） |
| Debot `0xc2cd1ee1…9fa96666`（`cheesepad_melt`） | **不画**（尾号 6666 但不是 Genius） |
| Genius `0x58bbeed8…5e91`（创作者份额=发币人 `0x7c85…`，GMGN 误标「其它」） | `🪙GENIUS \| 🎁👨‍🍳→GENI`；tooltip 👨‍🍳 Dev（发币人）0.25% |
| Genius `0x6c0b0084…585c`（创作者份额归平台 `0xe7c7…`，GMGN 误标「Dev」） | `🪙GENIUS \| 🎁→GENI`（无 👨‍🍳）；tooltip 平台 0.75%（含创作者份额） |
| Genius `0x5562a7f1…25b2`（创作者收款 `0x6b77…`≠发币人） | `🪙GENIUS \| 🎁👨‍🍳→GENI`；tooltip「创作者（非发币人地址）」 |
| GMGN Genius v3 `0xfc6cb23ea6f3e334f416b7ef2307f8a8ee8a6666`（创作者 1% 全给持有人分红，ANTB 池） | `🪙ANTB \| 💎→ANTB`；悬浮窗 💎 1% + 平台 0.5%，买卖税 1.5% / 1.5%；`/modes` `dividend_bps=6667`、`platform_bps=3333` |
| GMGN Genius v3 `0x846ad62ecb2e9862a95298cd4e8b09adc83b6666`（创作者税 0） | 只画 `🪙ANTB`，不画 ❓️ / ⏳；`/modes` 回 `unknown` + 买卖税 0.5%、`platform_bps=10000`，之后不再重打 |
| GMGN Genius `0x61f5e76c…0d07` GENGO 已迁 Pancake | 主文案 `🪙BNB \| 👨‍🍳→BNB`（62.5% 最大）；`🔥12.5%` 只在 tooltip；曲线 HNSR 仍 `🪙BNCB \| 👨‍🍳→BNCB` |
| GMGN Flap `0x7b5fba98…7777` 混选 HOOD | 空 qa 是 BSC 默认 BNB，禁止 `🦋WETH \| 💎→BNB` |
| GMGN Flap `0xabeb19a5…7777` 人生好物 | 底池 `🦋BNCB`；分红是本币，徽章 `🦋BNCB \| 💎→人生好物`（或无发射名时 `🦋BNCB \| 💎`），禁止 `💎→BNCB` |
| GMGN Four 已迁移 `0x366385bbfb24bd6e58ebd486d150cdaff4114444` | 只画 `🖐️BNCB`，不打 `/modes`，不画 ❓️ / ⏳；tooltip 买卖税 0.25% / 0.25%；点击 four.meme。K 线顶栏 GMGN / Debot 也出（0.9.32 前是空的） |
| GMGN / Debot Flap CAS20 `0xca520000000000000000001775a95899ec007777`（中国神羊，FXION 池） | `🦋FXION \| CAS20`（Debot `🦋FXIon \| CAS20`），战壕、搜索、K 线顶栏都出；不打 `/modes`，不画 ⏳；点击 `flap.sh/bnb/{ca}` |
| GMGN 搜索 CAS20 `0xca520000000000000000002369a2fb014f367777`（吉祥羊） | `🦋BNB \| CAS20`（搜索 `quote_address` 是 USDT，必须按 `launch_quote_address`） |
| GMGN 搜索弹层开「Flap Tax」搜 `FFE900`；Debot 搜 `FFE900` | `0xca52000000000000000000adfaa75f6398127777` 在结果里、`🦋BNB \| CAS20`（GMGN 开筛选时 0.9.36 前 0 个 CAS20；Debot 0.9.36 前没在战壕见过的 CAS20 无徽章） |
| GMGN / Debot Flap Hook 代币 `0xffb1ccd23de0260c8c45dbfc480c0667b0ee7777`（火羊，LP-BURN） | `🦋BNB \| 🔥LP`；悬浮窗 Hook 机制 LP-BURN、协议分成 25%、每 1 小时销毁池内代币 0.08%、手续费每 24 小时复投 LP、Hook 买卖手续费 1% / 1%；点击 `flap.sh/bnb/{ca}/hookinfo`。0.9.38 前是 `🦋BNB \| ❓️未` |
| GMGN brew `0xb1b798c76a9f7bc6f5002dd72c23cf0d64b76666` | `🪙BNB`。无 `s_tal` 不画分红、不打 `/modes`、不跳转；尾号 6666 且 `launchpad=brew`，不是 Genius |
| GMGN Flap 外盘 `0x1501ee216eed4470ae89d0ae6310954c1e617777`（s_tal `dividend 0.9 / marketing 0.1` + `marketing_recipients`=Flap Platform `0x8a08…ab0e`） | `🦋FXION \| 💎→FXION`（对齐链上 10000）；悬浮窗 💎 90% + 🦋 Flap 平台 10%；禁止 `👨‍🍳10%`，资金接收屏蔽不得藏 |
| GMGN Flap 外盘 `0xa45823a5f8013413bfa4082e352aa65b115f7777` / `0x24da547856f292b22b5f36fa05341e85de0e7777`（WSS 数字格式） | `🦋NVDAB \| 💎→NVDAB` / `🦋XAUt0 \| 💎→XAUt0`（实际代币名；0.9.18 及以前剥成 NVDA / XAUT）；悬浮窗同上 |
| GMGN Flap 内盘 `0x9d49645484d909403f223bbd2da0ac7c019f7777`（一苇渡江，新创建列推送只有 `dividend 1`） | 徽章 `🦋FXION \| 💎→FXION`；不点进 K 线，悬浮约 0.3s 内变成 💎 90% + 🦋 Flap 平台 10% |
| GMGN `0x74c7f7cdafc5f45f1102a9a73ebeec69c8b97777`（`flap_pool_launch`，曾被 6h 负缓存成 ❓️未） | `🦋BNB \| 🎁89.2%→BNB…`（🔥7.2% 💧3.6%）；买 2% / 卖 3%。链上仍空时 K 线页 `/modes` 不得每秒请求（加载后约 5 次，之后按分钟退避） |
| GMGN 分配税收金库 `0x93b2f84e85b08d557fada911a62b864143be7777`（`vault_factory`=`0xfab75dc7…52345f`，HTTP split_recipients 100% → `0xad3c…1e75`） | 金库屏蔽只勾「屏蔽「🎁 其实给钱包」」时从「新创建」列删掉；自动分红金库（工厂 `0x17ca49…`）、礼物金库（`0x025549…`）不受影响 |
| GMGN 卡片「Tax 2%」且 `buy_tax=0`、`total_buy_tax=0.02` | 悬浮窗买卖税 2% / 2%。`/modes` 代币税为 0 或更小不得盖掉宿主合计 |

#### 卡片标记（Robinhood）

TokenItem 字段与 BSC 同套，开 Robinhood 扫卡门禁后三项都能用（不限 pons_v2，战壕行卡即可）：

| 功能 | 数据 | 兼容 |
|------|------|------|
| Dev 发币次数 | GMGN `creator_created_count`；inner=1 且已有开盘时改对 `dev_created_tokens` 的 inner+open（迁移后卡片 inner 会多 1）。Debot `dev_token_stats.created_count` | **可**。缺/0 仍不上色 |
| 推特备注 | fiber `twitter` 或 DOM `x.com/{handle}` / `@handle` | **可**。`normalizeCardMarkHandle` 取 path 第一段 |
| 新创建重复代号 | `symbol`/`s`；仅「新创建」列 | **可**。已开盘列不标 |
| 资金接收 / 自定义尾号屏蔽 | 仍仅 BSC | **不扩** Robinhood |

### 4.6 剪切板跳转 K 线（本机 overlay，不进公开仓）

**公开 `extension/` 不含此功能**（无 `clipboardRead` / background / offscreen）。完整能力在 `private/clip-jump/`，打包叠到 `dist/unpacked-full`。

弹窗独立区块，**默认折叠且默认关闭**。开启流程：安全提醒 → 二次确认 → `optional_permissions: clipboardRead`（iOS 跳过后台权限，只做手势读取）。

| 平台 | 行为 |
|------|------|
| Windows / 桌面 Chrome | 授权后 offscreen 读文本，**只抽出地址**后立刻丢原文 |
| iOS / iPadOS | 系统禁止后台静默读剪切板；只提供「立即检测」和输入框粘贴 |
| 关闭功能 | 停止 offscreen，并 `permissions.remove(clipboardRead)` |

识别（本地、不上传、不改写剪切板；扫描上限 8KB）：

- 文中**第一个** EVM / Solana 地址才作为跳转候选（句子/推文中间可以）
- EVM：`0x` + 40 hex；Solana：32 字节 base58（含 `…pump`）
- 已知代币 URL 带链名时尊重链（`gmgn.ai/base/token/...` → base）；`fromUrl` 直接当代币
- 裸 EVM（含 `7777` / `8888` / `ffff`）不靠尾号定链。占位 `chain:"bsc"` 且 `resolved:false`，走下面同一条 `search_v3`。链接里已经写了链（`gmgn.ai/robinhood/token/…7777`、`/bsc/token/…ffff`）仍按链接，不搜索
- 其它裸 EVM：后台先打 `search_v3`（不依赖当前标签是不是 GMGN）。`coins` **精确匹配**才当代币，链用返回的 `chain`（longxyz → `robinhood`，K 线 `/robinhood/token/{ca}`）。brief 空包或 403、以及页内把空 brief 当成钱包，都不能挡住这次 search。search 没有定论时再看 SW brief（空包当 fail 不当钱包），最后才问已开的 GMGN 页，并且只接受页内的 `token`。只出现在 `wallets`、或 coins 是「拿钱包地址当名字的山寨币」→ **不开 K 线**
- 搜索失败 / 超时同样不开 K 线（避免钱包被默认成 BSC 代币）；普通 fail **2s** 退避，429/403 **20s**。同一段连续失败 **3** 次后改为 **15s** 再试，不把剪切板记成已处理。未确认是代币前不聚焦、不切标签。人在别的软件里时，用页面有没有焦点判断（不用 `chrome.windows.focused`，Windows 切走后经常仍是 true）。确认是代币后：当前标签已是允许的站点就在该站打开；否则切到已开的目标站（默认 GMGN，没有就新建）并拉到前台
- 定链缓存 `chainCache.v2` 只存已确认代币（`kind=token`）；非代币仅内存记 10 分钟
- 只把 `{kind,address,chain}` 传给后台，**原文不进 SW / storage / 日志**
- 复制即搜仍要求整段短文本且字数在范围内；文中已有 CA 时走跳转分流（再由 search_v3 过滤钱包）

跳转：

- **主路径（推荐）**：GMGN/Debot 标签里的 content script 常驻。页可见且聚焦时轮询剪切板；切回该标签立刻读一次（未变则不跳）。定链可走同源 `search_v3`，真正导航交给后台（负责聚焦标签）。
- **offscreen 后台**：人不在 GMGN/Debot 时轮询剪切板；先 `execCommand('paste')`（offscreen 不能聚焦，`readText` 常失败）。剪贴板变化且页面没有焦点时才开一次读窗，窗口不钉在屏幕左上角。确认是代币后只 `windows.update` 拉已有窗口，**不再**创建左上角 `clip-focus` 小窗。当前标签已是允许的站点就用它，否则用已开的目标站（默认 GMGN）。钱包 / 超时 / 非代币**禁止**抢焦点。SW 用 offscreen 长连接保活。页内定链 `fail` 不否决整次查找。
- **禁止** `chrome.tabs.update` 换地址栏（整页重载很慢）
- 同一地址：切标签 / 轮询 / `clipboardchange` **不重复跳**；仅页内 copy/cut/writeText 可再跳，且 2.5s 内不连跳

可选「复制即搜」（默认关，完整包独立区块，**GMGN 或 Debot 二选一**，下面以 GMGN 为例；Debot 见本节末表）：与跳转 K 线**共用一条剪切板通道**（页内 copy/cut + `clipboardchange` + 前台轮询；**offscreen 同样分流**）。读到内容后三分流：文中第一个 EVM/Sol 地址且 search_v3 确认为代币 → 跳 K 线（若已开）；整段短文本且字数在设定范围内 → 切到已开的 GMGN 标签并打开搜索、填入 `input[name=new-search-input]`；钱包地址 / 超范围 / 含空格 / 网址 → **不跳不搜**。不必先点 GMGN。两个开关独立，但只挂一套监听。同一段只处理一次，再复制才再动。默认 2–8 字，上下限可单独改（1–32）。字数按 Unicode 字形计：**中文一字 = 英文一字母 = 1**（`生米`=2，`PEPE`=4）。剥前缀 `$`/`@`/包裹引号。开启同样要确认 + `clipboardRead`；与跳转共用权限、offscreen 与 `clipJump.seen.v1` 去重，两个都关才撤回权限 / 关掉 offscreen。

可选「文章重点样式」（默认关，完整包独立区块）：源自微博监控 `formatAiText` 的阅读强调（引号 / `$ticker` / 大写缩写 / 百分比 / 中英实体）。圆角胶囊；引号后固定跟「复制」。中文实体三通道（`0.7.54`）：词典整词（≥3 字）、Segmenter 单字碎片合并（重建未登录词：美联储/鲍威尔/比特币/降息）、音译字连串（卡尔达舍夫/泽连斯基）；内置词表 + 自定义词为最高优先兜底。英文：驼峰/全大写/句中首字母大写专名；**句首大写不算信号**（短推文或紧跟第二个大写词的全名除外），全名跨空格合并（Bill Gates）。`@handle` 与金额不标；孤词抑制只作用于大写/百分比/$ 等形态类命中。只对已填站点注入：主机名覆盖全站，带路径（如 `debot.ai/popout/xTracker`）只作用于该路径前缀。GMGN / Debot 只扫推文正文（GMGN `CollapsibleTextContent` / `div.whitespace-pre-line…`；Debot `[data-twitter-token-address-card] div > span[style*=pre-wrap]`，含中文译文），交易页其它 DOM 不碰，所以 Debot 填 `debot.ai` 也覆盖首页侧栏和 K 线页推文（0.9.41 前 Debot 选择器一个都对不上、交易页要写路径）。

Debot 对齐（0.9.41，js-mcp 2026-12-31）：

| 功能 | Debot 现状 | 插件做法 |
|------|-----------|----------|
| 复制即搜 | 顶栏搜索是 `header [role=button]`（文字「搜索代币」），不再是 readOnly input；弹窗 `.MuiModal-root` 里 `input[placeholder*=搜索代币]` | 点顶栏按钮，找不到就发 `/` 快捷键 |
| 覆盖网站 CA 样式 | 推文里识别出的 CA 是卡片内 `<a>`（href `#` 或 `/token/bsc/{id}_{ca}`），悬浮弹 MUI Tooltip（复制 / 推特搜 / Debot 搜），点击进 K 线 | 整段文字是地址的 `a` 打 `data-flap-host-ca="1"`，与 GMGN `[data-ca]` 同一套：黄底、挡悬浮、点击只复制 |
| K 线「✦创建」 | 同为 TradingView iframe + `chartWidget`；`/api/market/v4` 按 `countBack` 取数不截断，支持 1S/5S/15S/30S | 整套复用；创建时间读 `/api/dashboard/token/detail` 的 `meta.creation_timestamp`；路径 `/token/{chain}/{ca}` |

---

## 5. 环境与运行

### 5.1 后端（server）

依赖：**Python ≥3.11 + uv + web3**，勿用裸 pip/venv。

```powershell
cd server
# 配置 .env（见 .env.example / deploy-hk0.md）
uv run flap-fee-server
# 或: uv run python fee_mode_server.py
```

关键环境变量：

| 变量 | 含义 |
|------|------|
| `FLAP_FEE_HOST` / `PORT` | 默认 `127.0.0.1:8765` |
| `FLAP_FEE_BSC_RPC_NR` | NodeReal 主 RPC（优先） |
| `FLAP_FEE_BSC_RPC_QN` | 旧键；仅当 URL 不是 QuickNode 时兼容（现网已是 NodeReal） |
| `FLAP_FEE_BSC_RPC` | 备用 / 公共 seed |
| `FLAP_FEE_RPC_RPS_LIMIT` | 主 RPC 限速（生产 **30**/s）。NodeReal **Growth** 套餐：**700 CUPS**、**500M CU/月**、15 API Key；调高前先看 NodeReal 后台 CU 用量与限流，勿照搬旧 QuickNode 时代的 100。2026-12-26 实测 hk0 到 NodeReal 单次 RPC 往返约 230ms（解析到美东），查链耗时主要看串行 RPC 次数，不是这个限速；新增查链逻辑要整批 Multicall，别逐币 `.call()` |
| `FLAP_FEE_MAX_FETCH_WORKERS` | 并发（生产 **48**；受上面 rps 限速约束，不会超 CUPS） |
| `FLAP_FEE_API_TOKEN` | Bearer；生产必开 |

单 token 调试：

```powershell
cd server
uv run python fee_mode.py 0x556f0944357fb9a789c4a374095d3ce9ffba7777
```

### 5.2 Worker

```powershell
cd cloudflare
# 密钥（勿写进仓库）
wrangler secret put UPSTREAM_API_TOKEN
wrangler deploy
```

`wrangler.jsonc`：`UPSTREAM_BASE_URL=https://api.tech-melon.top/flap-fee`，KV binding `FLAP_FEE_CACHE`。

### 5.3 插件

1. Chrome → `chrome://extensions` → 开发者模式  
2. 加载已解压：`extension/`  
3. 改代码后点 **重新加载**，并 **刷新** 目标页  

打包（**每次都打公开包 + 完整包**）：

```powershell
node --test tests/fee-core.test.js                 # 打包脚本会先跑；失败不打包
python tools/pack_extension.py
# → dist/FlapFeeInfo-extension-vX.Y.Z.zip          公开（仅徽章）
# → dist/FlapFeeInfo-extension-clip-vX.Y.Z.zip     完整（叠 clip-jump）
# → dist/unpacked-full                             本机加载用
```

### 5.4 运维 ctl

```powershell
python tools/ctl.py status|health|test|deploy|logs|restart ...
# 交互菜单：python tools/ctl.py
```

`deploy`：scp 核心 py 文件 + watchdog 单元 + `uv sync` + systemd restart/enable。`health` / `test` 的 token 只在远端 shell 里展开，输出不含明文（2026-12-03）。

SQLite 删大量行后文件不会变小（`auto_vacuum=0`）。2026-12-03 TTL 改 7 天后删了 31 万行，文件 1.6GB 里 1.48GB 是空页；停看门狗 + 服务 → 备份 → `VACUUM` → 拉起，停机 17s，变成 168MB（脚本 `_archive/2026-12-03/_run_vacuum_db.py`，备份 `server/_bak_db_20261203-212228.sqlite3`）。

**抗挂死：**

| 单元 | 作用 |
|------|------|
| `flap-fee-info.service` | `Restart=always`、`StartLimitIntervalSec=0`、开机自启 |
| `flap-fee-info-watchdog.timer` | 每 30s curl 本机 `/health`，失败则 restart 主服务 |

```powershell
python tools/ctl.py watchdog-status
python tools/ctl.py watchdog-run
```

---

## 6. 部署清单（改完对应层再部署）

| 改动范围 | 动作 |
|----------|------|
| `server/*` | `python tools/ctl.py deploy` |
| `cloudflare/*` | `node --test cloudflare/` → `cd cloudflare; wrangler deploy` |
| `extension/*` | 本地重载插件；需要时 commit 公开仓 + 打 zip |
| 仅文档 | commit 即可 |

**顺序建议**：先后端 → 再 Worker → 最后插件（插件依赖 API 字段）。

---

## 7. 公开 Git 策略

根目录 `.gitignore`：**默认忽略全部**，仅放行：

- `README.md`、`CLAUDE.md`、`AGENTS.md`、`ENABLE_FLAP_MONETIZATION.md`
- `CHANGELOG.md`（逐版本实现备注；新版本在顶部追加，**不要**再写回 `content.js` 头部）
- `extension/**`

因此 **server / cloudflare / tools / tests / private / _archive 默认不会 push 到公开 GitHub**，全栈代码只在开发者本机完整目录维护（没有远端备份，删文件前先归档）。本文件是公开的，**不要写密钥、token、RPC key**。

提交插件时只 stage 上述放行路径；勿提交 `.env`、sqlite、`_run_*.py`、`dist/`。

---

## 8. Agent 开发约束（本仓库）

1. **语言**：与用户交互用中文；代码注释可中英，标识符英文。  
2. **KISS**：只改需求相关文件，禁止无关重构。  
3. **Windows 命令**：敏感参数走 `_run_*.py` + `subprocess`（UAC 启发式），终端只跑 `python _run_xxx.py`。用完移到 `_archive/<日期>/`；长期工具放 `tools/`（见第 3 节）。  
4. **依赖**：Python 侧用 **uv**；格式化优先 **ruff**。  
5. **异常**：禁止裸 `except:`。  
6. **时间**：监控/限流用绝对时间，勿用 sleep 累加当授时。  
7. **密钥**：永不 commit `FLAP_FEE_API_TOKEN` / RPC key / wrangler secret。  
8. **改分类语义**：同步后端、Worker 缓存完整性判断、插件 `confirmedModes` 与样式。  
9. **改域名白名单**：`manifest.json` matches + `createSiteStrategy`。  
10. **用户可见部署**：扩展需用户「重新加载」；服务端/Worker 你方可 `deploy`。

---

## 9. 常见问题

| 现象 | 原因 | 处理 |
|------|------|------|
| `Extension context invalidated` | 重载扩展未刷页面 | 刷新 Debot/GMGN/Gungnir |
| 后台久置再切回徽章消失 | 定时器/fetch 被冻结、`batchActive` 卡住、DOM 回收 | `0.2.7+` resume 不乱杀年轻请求 + reapply 缓存；仍异常再刷新 |
| 控制台 AbortError / recover-stuck 刷屏 | 旧版 focus 强制 abort in-flight | 升到 `0.2.7+` |
| 徽章被裁半截 | 挂在 Tax 芯片内 / overflow | 外侧挂载 + CSS `min-width:max-content`（已做） |
| 只有 mode 无比例 | 命中旧缓存 | 清 storage 或等 miss；schema 已强制完整 payload |
| GMGN 无 🪙BNB / 🪙USD1 | 未识别特殊 icon / 默认 BNB | 升到 `0.2.9+`；确认 `chain=bsc` |
| Worker 403 | 无 UA / 边缘防护 | 浏览器正常；脚本请求带浏览器 UA；插件走 `taxinfo.tech-melon.top` |
| KV Write 日账单 ≈$5 尖峰 | 冷 isolate 把 stale gift KV 当 miss 反复 `put`；旧版还会重写已命中 key | Worker **先返回 stale KV、isolate 只刷新一次** + 0.7.65 只写 miss；`wrangler deploy` |
| Worker 仪表盘「错误」~数万/天 | 跨请求 await 共享 inflight Promise，插件 Abort 后 hang detector | 升 Worker **0.7.66+**；点 Errors→Invocation Statuses 应见 hung/exception 下降 |
| 7777 无图标 | 未重载 0.2.x 插件 | 确认 manifest version |
| K 线侧栏下滑徽章几十秒不更新 | settled 后 light 续扫不扫战壕；短地址未爬卡；滚动热路径过重 | 升到 **0.7.9+**；扩展重载 + 硬刷页 |
| 钱包追踪 / 收藏栏误挂徽章 | 禁区识别不全 | **0.7.7+** 禁钱包追踪+收藏；主战壕/搜索/K 线侧栏应仍有徽章 |
| 点钱包地址弹出的详情窗里，徽章盖住代币名 / 代币名消失 | 弹窗是 `role=dialog`，被当成搜索弹层；行里没有短地址和 L 列，徽章成了没坐标的 absolute，落在行最左侧 | 升到 **0.9.23+**：钱包详情弹窗（`page-modal-wallet-content`）整窗不扫、不画、不打 `/modes` |
| 点收藏卡死 / SOL 战壕网页无响应 | 收藏探测读大节点 `textContent`；混选含 BSC 时把 SOL 列当税币页 | 升到 **0.8.202+**；重载插件并硬刷页 |
| Genius K 线顶栏 `🪙BNB \| 🎁→BNB`（页上是币安人生/BNCB） | 顶栏无 quotes 图时 `\|\| "BNB"` 填空 | 升到 **0.8.202+**；认 `IconBianrensheng`，Genius 禁止默认 BNB |
| Genius 新创建 `🪙→BNB` / 悬浮只有买卖税 | 链上 native quote 写成 BNB，插件丢掉底池；tooltip 不渲染分配段 | 升到 **0.8.204+**；原生报价画 BNCB，悬浮列出 🎁/👨‍🍳/🔥/平台 |
| 开着资金接收时 SOL 仍卡 / JSON.parse 被包 | 过滤钩子不看当前链，且改了全站 Port/JSON.parse 原型 | 升到 **0.8.206+**；只绑 SharedWorker port，SOL 不装 |
| K 线开战壕刷新要几十秒才出界面 | 顶栏查找对 `main`/`body` 的 `span,div` 做 textContent，K 线页 O(n²) | 升到 **0.8.207+**；只扫 BaseInfoBar |
| Genius 卡长期 `🪙BNCB` loading、Flap 只有 `💎` | 0.8.206 把 host-fee stub 的 `mode=unknown` 当 6h 负缓存，Genius 不再打 `/modes`；非原生 qa 默认 BNCB；缺展示名的报价地址被当成齐套 | 升到 **0.8.208+**；重载完整包并硬刷 BSC 战壕 |
| Genius 要几十秒才从 `🪙BNCB` 变成 `🎁`；已开盘列更慢 | `forceModes` 对每张卡 `delayMs:0` 立刷，`/modes` 1 条 wait_chain 串行（js-mcp pending_map≈40） | 升到 **0.8.209+**；Genius 150ms/2 张组批 |
| Genius 卡 `🪙BNCB \| ❓️未` 但链上是金库 | 空 unknown（买税 0）被 6h 负缓存，没带 `platforms` 时 Helper 直接 ❓️，挡住曲线 | 升到 **0.8.210+**；重载插件；服务端/Worker 已丢弃这类负缓存 |
| 刷新后 Genius 只有 `🪙BNCB`、没有 🎁/👨‍🍳 | host-fee 先画底池预览；空 unknown 被当成定案，顶栏/Debot stable 不再换 `/modes` 结果 | 升到 **0.8.211+**；只有底池保持 pending，等曲线 🎁 |
| K 线左侧战壕刷新后一直 `🪙BNCB` | `/modes` 回了 🎁，但补画把预览当已画跳过；短 CA 行 16px 进不了 findCardsByCa | 升到 **0.8.212+**；重载插件并硬刷 K 线 |
| 刷新后 Genius 新卡一直只有 `🪙BNCB`（Debot TEST / GMGN NOTAGENIUS） | 0.8.211 把 Flap 空 unknown 也标 `__needsChain`，cf-memory ❓️ 连打 `/modes`，Genius 排队饿死 | 升到 **0.8.213+**；重载插件并硬刷战壕 |
| 两枚 BNB🦋 Flap 只有 `💎`、Genius 徽章灰白 | 底池是另一枚 7777，Helper 没 symbol；Genius `mode=hybrid` 走灰样式 | 升到 **0.8.214+**；服务端补 quote symbol；徽章跟 🎁/👨‍🍳 配色 |
| 刷新战壕 Genius 一直 `🪙BNCB`/`🪙QQQB` 约 1min | host-fee 先画底池；`/modes` 和 Flap 混批，Worker 把 Genius 丢 waitUntil 后台 | 升到 **0.8.215+**；Genius 单独成批；重载插件硬刷 |
| K 线侧栏 Genius 几分钟仍只有 `🪙BNCB` | `/modes` 回了但找不到 TokenItem；预览卡不再入队 | 升到 **0.8.216+**；回包按徽章 token 盖；loading 立刻 forceModes |
| Genius 刷新后像成品的 `🪙BNCB` 要等很久才出 🎁 | 未回包就把底池当徽章画了 | 升到 **0.8.217+**；未回包只显示 ⏳，回包再画完整 |
| 混合战壕勾 SOL 后卡顿；SOL K 线侧栏也卡 | 扫卡/fiber 用全量 TokenItem，SOL 新卡+价格 Mutation 把主线程打满 | 升到 **0.8.218+**；只扫 BSC/RH href；SOL 页停扫 |
| 钱包追踪「加仓」卡误挂徽章 | 新面板 Tracking.tsx，标题在工具栏，虚拟列表行读不到「钱包追踪」 | 升到 **0.8.219+**；认 Tracking/FollowWallet + 窄栏「钱包追踪」 |
| Debot 混链/钱包追踪卡顿或漏对齐 Genius | 扫卡仍认全部 `/token/`；侧栏探测读整卡 textContent | 升到 **0.8.220+**；Debot 只扫 bsc/rh；侧栏用工具栏文案 |
| 战壕点进非 7777/Genius CA 卡死 | `extractTokenFromUrl`↔`scrapeLaunchpad` 递归 | 升到 **0.8.223+**；非税币 K 线热路径不再刮 launchpad |
| K 线侧栏 Genius 5min 仍只有 `🪙BNCB` | `/modes` 回了但找不到 TokenItem（短 CA 16px）；预览卡不再入队 | 升到 **0.8.216+**；回包按徽章 token 盖；loading 立刻 forceModes |
| 不同浏览器占用差很多 / 刷新卡顿 | Chrome 走 SharedWorker，其它走 MAIN_THREAD JSON.parse；旧钩子把全站 Port/WS 原型都包了 | 升到 **0.8.203+**；重载插件并硬刷页 |
| 拖 K 线分隔条时卡顿 | 拖动中仍扫 DOM | **0.7.6+** 拖动 pause，松手 settle 再扫 |
| 开资金接收后新创建只剩很少卡 | 宿主 ~2 分钟轮出 + 屏蔽砍 👨‍🍳 + 无 SW 累积 | **0.7.4+** 保留池 10 分钟/40 卡；网页筛选+阈值配合 |
| 抽样 feeMatch:false（行 CA≠徽章） | 虚拟列表复用短窗 | **0.7.4+** 无身份不 stable + scrub 后 cache 重画 |
| 剪切板是钱包地址时，别的输入框打不了字 | 定链失败不记已处理，每 200ms 重试并把 Chrome 窗口抢到前台 | 升到 **0.8.254+** 完整包并重载。未确认是代币前不再聚焦 |
| 不在 GMGN 上、从别的软件复制 CA 不跳 | Windows 把最后一个 Chrome 窗口当成仍在前台，读窗和拉前台都被跳过 | 升到 **0.8.257+** 完整包并重载。确认是代币后，当前标签不是允许的站点就切到已开的 GMGN |
| 别的网页复制 CA 不跳，longxyz（`…1e18`）也不跳；左上角闪一下小窗 | brief 空包/403 把 `search_v3` 停掉，页内还会把空 brief 记成钱包；跳转时在 (0,0) 开 `clip-focus` | 升到 **0.8.258+** 完整包并重载。longxyz 走 `/robinhood/token/…`。不再开左上角小窗 |
| 搜索框已勾选屏蔽，厨师行仍在 | `/modes` 没有收款地址，白名单把搜索行放过；`search_v4` 的地址又被已有链上缓存丢掉 | 升到 **0.8.255+**。资金接收或金库的「启用」也要开着。有地址按白名单，没地址先按 👨‍🍳 百分比藏行 |
| 剪切板跳转不生效 | 未授权 / iOS 禁后台读 / 文本过长或不像地址 | 弹窗里确认开启；Windows 允许读取剪切板；iOS 用「立即检测」或粘贴框 |
| 别处复制 CA 很慢 / 不跳 / 战壕跟着卡 | 定链串行超时、SW 空包当钱包、失败每 200ms 扫 GMGN 标签 | 升到 **0.8.182+** 完整包；重载插件。Chrome 完全最小化时系统仍可能不让后台读剪贴板 |
| GMGN 在后台、当前在 X 等标签复制 CA 不跳，切回 GMGN 才跳 | 页内监听要求 GMGN 有焦点；其它标签没有复制中继 | 升到 **0.8.183+** 完整包；打开弹窗允许访问所有网站；重载插件并硬刷 X/GMGN |
| GMGN「✦创建」闪过粗周期后又回到最近的 1 秒图，或停在 1 小时/日线 | 0.8.270 把换档的第一次默认 `getBars` 当成已经到达创建时间，数据还没落地就切走 | 升到 **0.8.271+**。粗周期要先拉到开盘，再回到跳之前的周期（或弹窗选定的档）的创建位置 |
| 复制裸 `7777` / `8888` / `ffff` 打开了 BSC K 线 | 尾号被当成已经定链，跳过 `search_v3` | 升到 **0.8.264+** 完整包。裸地址走 GMGN 搜索；链接里已写链、Solana 仍直接跳 |
| 复制几遍才跳对 K 线 / 搜索不灵 | 0.8.138 点短地址 copy 先读到旧剪贴板并开跳 | 升到 **0.8.142+** 完整包；重载插件并硬刷 GMGN/Debot |
| 别处复制 CA 要点 GMGN 标签才跳 | 后台读到后 SPA 仍要求页有焦点（`not-front`） | 升到 **0.8.143+** 完整包；重载插件并硬刷页 |
| 复制短名没有弹出 GMGN 搜索 | 未开「复制即搜」/ 未授权 / 不在 GMGN 前台 / 字数超出或含空格 / 已搜过这段 | 完整包弹窗开启并刷新 GMGN；再复制一次才再搜 |
| 文章重点样式没出现 | 未开开关 / 站点未加入 / 未授权 / 只加了路径但当前不在该路径 | 完整包弹窗添加主机名或 `debot.ai/popout/xTracker` 并允许访问；刷新目标页 |
| GMGN 整页打不开 / 白屏 | 0.8.123 在 `Object.prototype` 上挂了 `onmessage` | **0.8.124+** 重载插件并硬刷页；不要停留在 0.8.123 |
| 资金接收/金库我这边正常、部分用户没有 | GMGN 手机或 Worker 降级走 MAIN_THREAD：假 MessagePort + SNAP_SHOT，旧钩子只拦 SharedWorker PATCH | **0.8.124+**（勿用 0.8.123，会把 Object.prototype.onmessage 挂上导致打不开）；对方重载插件并硬刷 GMGN |
| 刷新或多开 GMGN 新创建无法屏蔽 | SharedWorker 已有约 60 条，新页不打 HTTP，改走 `getFullFrame` RPC（`request_plugin.response.body`）；旧钩子不拆 `response` | **0.8.125+** 重载插件并硬刷每个 GMGN 标签 |
| Robinhood 徽章一直 ⏳待加载 | 0.8.148 把缺 quote/分红名的 host-fee 当 pending，又不能打 `/modes` | 升到 **0.8.149+**；重载完整包并硬刷页 |
| RH K 线 Long.xyz / bankr 挂 ⏳ | 顶栏在确认 pons 前就画待加载 | 升到 **0.8.185+**；非 pons 不画，未知也不占位 |
| Debot brew K 线一直 ⏳；悬浮买卖税是 0% 但卡片是 Tax 3% | 纤维丢掉 brew/4444；买卖税没读 `meta.total_buy_tax` | 升到 **0.8.259+**；重载插件并硬刷 Debot |
| 搜索「币安公主」徽章看不见，或 Debot 第一条压在名称上 | GMGN 把战壕绝对坐标套到 72px 搜索行；Debot 第一条对不上标题挂点，战壕坐标（如 92,34）留在名称上 | 升到 **0.8.262+**；重载插件并硬刷。徽章在短地址右侧，整枚都在结果行里 |
| Debot brew K 线 `🪙BNB \| ❓️未`（NOEL）；搜索框 Dev 屏蔽没藏行 | 顶栏 launchpad 在滚动条小链接，纤维不读 `address`，裸 6666 被当成 Genius 打 `/modes`。搜索不认 `/api/market/search` 和 `hot_token`，输入结果的地址是 `tokenAddress` | 升到 **0.8.260+**；重载插件并硬刷 Debot。无分配只画底池。搜索要开「搜索框结果也屏蔽」和资金接收「启用」 |
| 新创建 7777 ⏳ 几十秒，鼠标移上去才出 💎→QQQB | 185 无 href 税币误走 RH 门禁；host-fee 缺分红名一直当 pending | 升到 **0.8.186+**；有分配先画，/modes 再补箭头 |
| 点徽章看税收后回 GMGN 按空格又打开税收 | 徽章 tabindex 抢焦点，空格当再次点击 | 升到 **0.8.187+**；点击后 blur，空格不再开税收 |
| Robinhood 新创建 👨‍🍳/💎 闪变 | BSC leftover💎 / dividendBecameReal 把 JSON 半包盖到 fiber 厨师上 | 升到 **0.8.150+**；Robinhood 禁止类型对打，BSC 合并逻辑不动 |
| Robinhood 💎→USDG / 🪙WETH 不显示 | quotes.json 无 USDG/WETH；0x0 当 BNB 把 ETH 分红藏掉 | 升到 **0.8.151+**；重载完整包并硬刷页 |
| Genius `6666` K 线 `🪙WETH \| ❓️未` | Helper 对新曲线 revert 成 unknown；`/modes` 负缓存挡住后续 `token_fee_info` 金库分配；顶栏把 WETH 图标当底池 | 升到 **0.8.243+**；重载插件并硬刷页（清 unknown 后走 GMGN s_tal，底池 AMCB） |
| Flap `人生好物` `🦋BNCB \| 💎→BNCB` | 自分红地址=本币、GMGN `dividend_tokens.symbol` 为空，脏缓存把底池写成分红名 | 升到 **0.8.245+**；顶栏刮发射名 `💎→人生好物` |
| Genius GENGO 已迁 Pancake `🪙BNCB` | API `quote_symbol=BNB` 被默认改成 BNCB | 升到 **0.8.246+**；明确 BNB 才画 `🪙BNB`，曲线 WBNB 仍 BNCB |
| 混选 BSC+HOOD 底池变 `🪙WETH` | `quotes.json` robinhood `0x0=WETH` 写入共用目录，盖掉 BSC `0x0=BNB` | 升到 **0.8.247+**；0x0 不进 quotes 地址表 |
| Genius 徽章变成 `👨‍🍳62.5%🔥12.5%` | 0.8.246 误把 Flap 多段拼进 Genius 主文案 | 升到 **0.8.248+**；主文案只显示占用最高的一段，比例在 tooltip |
| Genius v2（AMCB/AGPUB 池）`/modes` 全是 `❓️未` | 后端只认 v1 factory `0x78EAE…` | 后端已认 v2 `0x37ee…`；`python tools/ctl.py deploy` |
| 战壕切过 HOOD 后，BSC Genius K 线顶栏无徽章 | `chain-multi-select=["robinhood"]` 让无 chain 字段的 `token_fee_info` 被当 RH 非 pons → pons-skip 挡掉 | 升到 **0.8.249+**；Genius 不进 pons-skip，URL 自身 BSC token 不当 RH |
| Debot 1% 厨师画成 `👨‍🍳→X💎99%` | Debot `*_pct` 是百分比，`ratioToBps(1)` 按比例猜成 100% | 升到 **0.8.249+**；Debot 走 `pctToBps` |
| 每页 page-hook 注入两次 | content/bootstrap 的 `PAGE_HOOK_VER`（202/197）≠ page-hook `HOOK_VER`（203），ready 检测永远失败 | 升到 **0.8.249+**；三处同为 204，打包脚本校验 |
| Robinhood 底池总是 🪙ETH | 每张卡都有 `IconRobinhoodeth` 链标，旧逻辑当底池，盖住 QQQ/SPY quotes 图 | 升到 **0.8.152+**；重载完整包并硬刷页 |
| Robinhood 改完 BSC 底池/分红变了 | USDG/WETH 地址表曾写入共用 quotes 目录 | 升到 **0.8.153+**；BSC 与 RH 目录按链隔离 |
| Debot `?chain=robinhood` 无徽章 | 旧版整页当非 BSC 清掉；混合战壕要按卡 `/token/robinhood/` + pons_v2 | 升到 **0.8.154+**；重载完整包并硬刷 Debot |
| Debot 混合战壕只有 BSC 徽章、RH 卡空白 | 扫卡选择器仍只认 8888/7777/ffff，随机尾号 pons 进不了种子 | 升到 **0.8.155+**；重载完整包并硬刷 Debot |
| Debot 混合战壕卡顿 / 源站变慢 | 0.8.155 把 long/bankr 也推进扫卡并反复扒 fiber | 升到 **0.8.158+**；重载完整包并硬刷 Debot |
| 复制钱包地址后切走标签又被拽回 GMGN/Debot | 0.8.144 定链未完成就 warmup 切标签；钱包 `not-token` 不记 seen，offscreen 每 200ms 再抢焦点 | 升到 **0.8.157+** 完整包；重载插件（公开包无此功能） |
| 复制代币 CA 有时不跳 K 线 | 0.8.157 把 search_v3 超时/空包也当成钱包记 seen | 升到 **0.8.159+** 完整包；重载插件并硬刷 GMGN |
| 复制 CA 后台跳了 K 线但不切到 GMGN/Debot | 0.8.159 轮询把 forceFocus 关了，确认后也不激活标签 | 升到 **0.8.160+** 完整包；重载插件 |
| 切到其它标签又跳回同一条 K 线 | 把 clipboardchange / 切页当成再次复制 | 升到 **0.8.160+**；同一段 CA 切页不跳 |
| 复制即搜不弹 GMGN 搜索 | 0.8.160 只认页内 copy；失败还把内容记 seen，offscreen 不再搜 | 升到 **0.8.161+** 完整包；重载并硬刷 GMGN |
| GMGN 复制 CA 先转圈、再整页刷新到 K 线 | GMGN 改成 Vite + React Router 8，没有 `window.next.router`，站内跳转失败后退回 `chrome.tabs.update` | 升到 **0.9.38+** 完整包；GMGN 走 React Router `navigator.push`。重载插件并刷新 GMGN |
| 复制 CA 不跳 K 线（页已在 GMGN） | 0.8.160 去掉页内 SPA，全走 MV3 Service Worker，休眠后 sendMessage 丢 | 升到 **0.8.162+** 完整包；重载并硬刷页 |
| 别处复制 CA 已切到 GMGN，K 线要等鼠标移入才变 | 标签已激活但文档无焦点，合成 click / 过早 router.push 被挂起 | 升到 **0.8.163+** 完整包；重载并硬刷页 |
| 浏览器在后台、其它应用复制 CA 不跳 | 页内无焦点读不了剪贴板；offscreen 被冻住；Windows 不允许后台抢前台 | 升到 **0.8.164+** 完整包；重载插件（不必开着 GMGN 标签在前台） |
| 复制 CA 后 GMGN `search_v3` 429 / Just a moment | 后台 Worker 用 `credentials:omit` 且失败后每 200ms 连打 | 升到 **0.8.165+** 完整包；定链改走页内 `token_info_brief_multi_chain` |
| 点 CA 跳转变慢、左上角小窗连闪 | 0.8.164 抢前台小窗被 offscreen 连开多次 | 升到 **0.8.166+** 完整包；页内/已前台不再开小窗 |
| Pons v2 宿主写「分红 / WETH」徽章却是 👨‍🍳 | TokenItem 复用：父 fiber 还是上一张 Dev 的 `s_tal`，缺地址也被当成当前卡；`rhFeeDone` 不再重扫 | 升到 **0.8.167+**；重载插件并硬刷 Robinhood |
| GMGN 勾了 BSC+Robinhood 徽章全没 / 只对一条链 | 混选后 URL 仍是 `?chain=` 单条，整页当单一链 | 升到 **0.8.168+**；按卡 `/bsc/token` 与 `/robinhood/token` |
| 升 0.8.167/168 后 GMGN 卡死崩溃 | 去掉 `rhFeeDone` 跳过，徽章 Mutation 反复扒全部 fiber | 升到 **0.8.169+**；重载插件并硬刷页 |
| 混选 BSC+RH 后 BSC 7777 没徽章 / 底池变 ETH | page-hook 整页当 Robinhood，非 pons 进 skip、0x0 当 ETH | 升到 **0.8.171+**；按卡认链 |
| 已开盘 Pons Dev 闪 💎 / 分红闪 👨‍🍳 | 滚动冷却不处理 TokenItem href 换卡，虚拟列表残留上一张徽章；毕业后 JSON 不能把厨师改成分红 | 升到 **0.8.172+**；重载插件并硬刷 Robinhood |
| 点 RH K 线后侧栏 BSC 7777 徽章消失 | URL `/robinhood/token` 把整页当 RH，BSC 卡被当非目标拆掉，还可能写入 pons-skip | 升到 **0.8.173+**；按卡 href 认链 |
| Debot 点 `/token/robinhood` 后 BSC 徽章消失 | page-hook 不认 Debot RH K 线路径，整页 host-fee/门禁偏掉 | 升到 **0.8.174+** |
| 卡片标记（发币次数/推特备注）没出现 | 未开开关 / 没加规则 / GMGN 新币 count 仍为 0 / 非战壕行卡 | **0.8.130+** 弹窗启用并加规则；Debot 看 ranks `created_count`；Robinhood 战壕 **0.8.148+** 与 BSC 同套字段 |
| GMGN 发币次数比实际多 1（HIPPO/MINT ×2，卡片文案是 1/2） | 战壕 `creator_created_count` 把已迁移代币留在 inner | 升到 **0.8.263+**；重载插件并硬刷。Debot 仍用 `created_count`，不减 `migrated_count` |
| 推特备注只标部分同 handle 卡 | 新卡 twitter 常是 `i/status/{id}`，旧逻辑把 `/i/` 当无效链丢掉 | 升到 **0.8.147+**；重载插件并硬刷页 |
| 新卡先闪一下发币次数色条/`×0` 再变对 | 缺次数时被当成 0，默认 `<N` 先命中 | 升到 **0.8.146+**；没拿到正数次数不上色 |
| 新创建重复代号没高亮 | 未开开关 / 窗口内只有 1 个且开了「等相同代号」 / 不在新创建列 | **0.8.131+** 弹窗「卡片标记 → 新创建重复代号」；关「等相同」则首次立刻上色 |
| 新创建重复代号错乱：同名两张卡都上色 / 红泡在两张之间跳 / 两个标签页编号不同 | 排序按各卡上次绘制时的视口 top 比较（时刻不同、一滚动就颠倒）；全量帧和 v2 fiber 都拿不到 created | 升到 **0.9.20+**；重载插件并硬刷页 |
| 新创建重复代号标反（红泡在先出的那张） | 旧版用卡片「2m」/先扫到的当第 1 个；同秒 CA 分不开；多标签 session 整表覆盖 | 升到 **0.8.145+**；重载插件并硬刷页（会丢旧 session 计数） |
| 卡片标记上下滑就消失 | 虚拟列表复用 TokenItem：改 href + 拆内部 DOM；旧版停滚只补徽章不重画标记 | **0.8.127+** 重载插件并硬刷 GMGN |
| 开卡片标记后战壕卡顿 | 旧版关着也会 clearAll 全页扫；开着会 fiber + innerText 强制布局 | **0.8.134+** 关着不扫；Debot 禁 fiber/innerText；Mutation 节流 |

---

## 10. 版本与变更提示

- 插件版本：`extension/manifest.json` → `version`（发布前递增）；逐版本实现备注写根目录 `CHANGELOG.md` 顶部  
- 近期能力：  
  - `0.2.x`：结构化分配 + 7777 + hybrid + Gungnir  
  - `0.2.6+`：底池报价合成 `🪙QUOTE | fee`  
  - `0.2.9`：`|` 两侧空格；GMGN USD1 icon + BSC 默认 BNB  
  - `0.3.0`：最大份额段始终 `→SYMBOL`（与池子 quote 相同也不省略）  
  - `0.3.1`：点击扩展图标可勾选显示项（底池/💎/👨‍🍳/🎁/🔥/💧/→/未知，默认全开）  
  - `0.3.2`：Debot「即将打满」等卡片徽章漏挂修复（更高卡片、放宽 metric 挂载、完整 CA 深扫）  
  - `0.3.3`：Debot 徽章挂到「买」按钮 flex 行 + 幂等更新，消除 500ms 扫描跳闪  
  - `0.3.4`：多分类 label 按 bps 从高到低排序（最高份额在最左）  
  - `0.3.5`：GMGN 后台久置切回徽章丢失 — resume 强制重挂 + 软 cleanup + 错峰扫描  
  - `0.3.6`：徽章字体跨平台统一（拉丁优先 + emoji 回退，修 macOS 字距/裁切）  
  - `0.3.7`：徽章深色/浅色主题切换（默认 dark；storage `flapFeeInfo.badgeTheme.v1`）  
  - `0.3.8`：Debot 挂载改为底部指标行优先（抗自定义买按钮尺寸跳变）；忽略侧栏；token 页挂 stats  
  - `0.3.9`：GMGN 代币详情页 `/…/token/0x…` 在「总税率」旁展示徽章（URL 抽 CA）  
  - `0.4.0`：后台久置后整管线假死修复（hardReset + batchActive 僵尸 + 12s 看门狗）  
  - `0.4.1`：降 0.4.0 卡顿（看门狗仅异常时扫；resume 少扫；idle hard-reset 不 warn）  
  - `0.4.2`：宿主性能：扫描 1s/48 卡、弱化 XPath、CA/挂载缓存、mutation 400ms、storage LRU  
  - `0.4.3`：GMGN SPA token↔home 轻量路由（安静窗吞 mutation、分片扫、禁 force remount 风暴）  
  - `0.4.4`：js-mcp 根因优化 — 扫描/Observer 限定列表列/Card；href 优先；稳态 1.2s/28 卡  
  - `0.4.5`：稳态流畅（去 scroll 扫、稳定徽章不重算、短 blur 不 remount）  
  - `0.4.6`：稳定卡不占 budget（Debot 右列饿死修复）；未画优先；即时性参数回调  
  - `0.4.7`：SPA 渐进补扫 + 禁 height>200 误清列表卡  
  - `0.4.8`：js-mcp 复现 token→home 0 徽章 — 独立路由轮询、Observer 永挂 documentElement、禁 body mark、token 链优先  
  - `0.4.43`：GMGN-only 流畅 — 滚动冷却 + mutation 相关性过滤 + 稳定卡/Tax 挂载缓存（Debot 逻辑不变）  
  - `0.4.44`：GMGN K→战壕即时徽章 — 轻量 soft + cache-first fastPaint + 紧 progressive（无 keep-alive；Debot 不变）  
  - `0.4.45`：GMGN 仅首屏可视 ~10–12 卡（禁屏外/Tax 叶扫/dedupe）；回战壕 <1s 铺满；Debot 不变  
  - `0.4.46`：GMGN 回战壕对标 Debot — 首扫禁 force（避 host 500ms+ longtask）+ rAF/DOM-watch 密快绘  
  - `0.4.47`：Debot K 线顶栏徽章修复 — 登录侧栏导致 short CA 漏扫，改 title/ca-text 顶栏定位  
  - `0.4.48`：Debot 坐标模式嵌套双徽章去重；100% 份额只显示类型图标（💎 而非 💎100%）  
  - `0.4.49`：GMGN K 线徽章挂 short CA 旁；回战壕防 early-stop 卡 10~12 枚 + 600/1200/2000 补洞  
  - `0.4.50`：GMGN K 线强制 short CA afterend（禁总税率兜底；税率旁已挂则迁移到地址旁）  
  - `0.4.51`：GMGN/Debot 三列同 CA 各显徽章（list-return 禁 token 级 dedupe）；单卡仍防双徽章  
  - `0.5.0`：里程碑 — GMGN 战壕流畅与 K 线地址旁挂载、三列同 CA 各显；Debot K 线顶栏/坐标双徽章；100% 仅类型图标；回战壕 ~0.5s 铺满  
  - `0.5.1`：GMGN 多栏布局 short CA 中位 — 放宽地址 left 带  
  - `0.5.2`：GMGN token 多栏同时扫顶栏+左侧战壕（对齐 0.4.24，修 settled 死锁）  
  - `0.5.3`–`0.5.4`：K 线顶栏防闪没（`data-fee-header` 锁 + 列表扫勿 clear）  
  - `0.5.5`：token 页 guardian 续画 + insert 成功即算挂载成功  
  - `0.5.6`–`0.5.7`：内联战壕开时勿误选左侧 short CA；全宽恢复顶栏地址  
  - `0.5.8`：顶栏成功仅认真锁，左侧同 CA 列表徽章不冒充顶栏  
  - `0.5.9`：优先 `#token-base-address`/`data-addr`；地址行 DOM 重绘后 observer 补挂  
  - `0.5.10`：GMGN/Debot/Gungnir K 线地址行徽章加 header lock 与锚点校验；React 整行替换后定向即时补挂
  - `0.5.11`：Debot/Gungnir 三列虚拟列表滚动冷却；过滤插件自身 Mutation 反馈环；续扫与去重改为低成本局部路径
  - `0.5.12`：Debot/GMGN 进入 K 线时冻结离场战壕 DOM；真实地址行挂载后再绘制 header 徽章；token 路由取消 full scan
  - `0.5.13`：K 线返回战壕增加真实列表 DOM 门禁；健康 guardian/后台恢复取消周期性列表扫描与全量 remount
  - `0.5.14`：修复 Debot/GMGN 虚拟列表将卡片复用为非 7777/8888 地址后旧徽章残留；返回快绘复用前强校验当前卡片地址
  - `0.5.15`：Debot/GMGN token→token 改为原站路由提交后再绘制；请求失败静默退避且无数据不扫 DOM；新地址就绪后清理旧 header 徽章
  - `0.5.16`：GMGN 启用 main-world 路由提交通知；战壕门禁不再依赖 7777/8888 分布且从真实就绪时启动补绘；目标 token 切到非目标 token 时同步清理旧 header
  - `0.5.17`：GMGN 回战壕门禁识别无 token `<a>` 的虚拟卡片；三列短 CA/Tax row 就绪即按列 cache-first 快绘
  - `0.5.18`：GMGN K 线内嵌战壕改为 `TokenItem` dirty-card 定向更新（最多 16 张可见卡），并过滤常驻隐藏 dialog / 顶部搜索框造成的弹层误判；搜索弹层取消 fastPaint + full scan 重复遍历，徽章固定挂在短 CA 旁
  - `0.5.19`：GMGN 搜索徽章改挂 `V/Fees` 列后；Debot/Gungnir 搜索徽章改挂代币名称行末尾；严格定位失败时不回退到其他挂载点
  - `0.5.20`：GMGN 常规战壕候选按三列与视觉卡片 round-robin 去重；用跨轮次行游标覆盖「已开盘」下方卡片，同时维持每轮 12 卡预算
  - `0.5.21`：GMGN-only 新卡徽章时效 — mutation 防抖 380ms、列表扫间隔 560ms、batch 180ms、miss 前两次 2s/5s + 到期自动重入队、/modes 回包后有界 cache-first 视口补画；Debot/Gungnir 不变
  - `0.5.22`：GMGN-only 请求队列 — 顶区未画 token 50ms 优先 flush、batch 按视口/左列排序、截断扫描也触发 flush；Debot 不变
  - `0.6.0`：税收接收方隐藏 + 新币 ⏳待加载（无 /modes 不画真徽章）
  - `0.6.3`：新币徽章时序 — href 优先于 short CA，禁虚拟列表复用旧徽章；feeSig 必须对应当前 entry 才跳过重绘
  - `0.6.4`：js-mcp 实锤 GMGN TokenItem 为 `div[href=/bsc/token/…]`（非 `<a>`）— 身份提取读任意 `[href]`，修新创建错徽章残留
  - `0.6.5`：行身份=自身 CA（禁多 href 优先 7777）；ffff 等非目标永不挂徽章；`findCardsByCa`；新创建 miss 重试 400ms/1.2s
  - `0.6.6`：CF/后端 async-cache-first（缓存秒回 + 后台填 + pending 去重/5min·500 清理）；插件 poll pending
  - `0.6.7`：后端 QN 走 httpx keep-alive；扫卡 `enforceIdentity` 严禁错徽章（fee≠行 CA 立刻拆）
  - `0.6.9`：仅 BSC 生效（`?chain=bsc` / `/bsc/token` / Debot `/token/bsc`）；robinhood 等立即清徽章；K 线+内嵌战壕保留
  - `0.6.10`：Debot 双站 `debot.ai` + `gungnir.bot` 对齐 `/meme?chain=bsc` 与 `/token/bsc` 门控
  - `0.6.11`：流畅优化 — mutation/扫卡/miss 重试对齐 0.6.2；`gateCardIdentity` 快路径 + href 短缓存 + scrub 节流；保留防错徽章
  - `0.6.12`：`pending`/`missing` 分轨重试（pending 0.6/1.4/2.8s，missing 1/2.2/4s）；requeue 定时器上限 24
  - `0.6.13`：Hot/Steady 双轨（热：批 1/120ms、防抖 220、扫 gap 360、pending 0.4s 起）；仅 BSC（他链含 robinhood 全关）
  - `0.6.14`：Four.meme `ffff` 税币 — 后端 Multicall 链上读 + 与 Flap 同 payload；插件/CF 尾号放行
  - `0.6.15`：ffff 徽章点击 → four.meme/zh-TW/token/{ca}；Flap 仍 flap.sh taxinfo
  - `0.6.16`：自定义多规则 CA 尾号屏蔽（仅 BSC，战壕「新创建」列；storage `flapFeeInfo.suffixHide.v1`）；底池前缀 Flap=🦋 Four=🖐️
  - `0.6.16b`：Debot 列表 API `meme/v3/ranks`→`meme/v4/ranks`（column 改 POST JSON body）；page-hook 补匹配，否则资金接收屏蔽整段不滤
  - `0.7.0`：里程碑 — Debot v4 资金接收屏蔽修复 + 自定义尾号屏蔽 + 底池 🦋/🖐️；page-hook HOOK_VER 49
  - `0.7.1`：GMGN/Debot 错徽章与身份加固（并入 0.7.2）
  - `0.7.2`：ffff 视口未画快补 ⏳/入队（与 7777 同权）；4444 等非目标行残留 7777 必拆；GMGN 扫卡/热批/回列表降负载；底池 DOM 优先
  - `0.7.3`：禁挂徽章场景 — 钱包追踪侧栏/弹层（GMGN+Debot）、GMGN 顶 ticker、搜索弹层「钱包」区；主战壕/币种结果不变
  - `0.7.4`：feeMatch 加固（无身份信号不 stable；scrub 拆错后 cache 重画）；新创建保留池 10 分钟 / 满 40 卡（page-hook HOOK_VER 50，仅过滤开启时）
  - `0.7.5`：GMGN K 线侧栏下滑徽章饥饿 — truncated 禁止 settled→light 死循环；token 页视口快补侧栏；scroll-settle 必扫战壕；embedded dirty href 兜底 + 松视口
  - `0.7.6`：K 线分隔条（col-resize）拖动期间暂停扫/画；松手 settle 后单次恢复扫 + 顶栏 tryPaint
  - `0.7.7`：GMGN 钱包追踪 + **收藏面板** 禁徽章（标题+表头双条件）；搜索/主战壕/K 线侧栏仍显示
  - `0.7.8`：滚动热路径降载 — 单 deadline 停滚定时器；禁区滚动不 resume 扫；viewport-quick / scrub 节流（900ms / 1.4s / 1.8s）；`isBadgeMountForbidden` 短缓存
  - `0.7.9`：K 线战壕短地址行先爬真实卡片再几何门禁；停滚分片补绘（quick×2 + light:false scan）；候选限 scan roots 内
  - `0.7.10`–`0.7.15`：GMGN 固定 trench/search 根 + scoped observer、TokenItem href swap 监听、新卡独立组批窗（详见 `content.js` 头部注释）
  - `0.7.16`：ffff 候选选择器补齐（主扫/lite/list-return/mutation 相关性/click-arm/搜索 anchor 共 7 处）；新卡组批只挡新卡不阻塞整队 flush；Debot K 线停滚 settle 修顶栏后恢复侧栏扫；清理漂移注释（watchdog/热轨参数/仅7777 字样）
  - `0.7.17`：资金接收阈值下限 1→0（只要分给了 dev/marketing 就屏蔽；0% 本身不挡）；page-hook HOOK_VER 51
  - `0.7.18`：阈值 0 = 严格 >0%（有 dev 分配才挡，不是 ≥0%）；page-hook HOOK_VER 52
  - `0.7.19`：可选剪切板跳转 K 线（默认关，需确认+授权；Windows 后台读 / iOS 仅手势粘贴）；弹窗已有功能默认折叠
  - `0.7.20`：剪切板区块默认折叠；只抽 EVM/Solana CA（可在一行文字中间）；GMGN/Debot 走站内 SPA，其它页才按设置新开标签
  - `0.7.21`：站内跳转不再读 `tab.url`（无 host 权限时为空会误开新标签）；向当前标签 content 探活并注入 `clip-spa.js`
  - `0.7.22`：裸 EVM CA 先走 GMGN `/vas/api/v1/search_v3` 定链（bsc/base/eth…），再站内跳对应链 K 线
  - `0.7.23`：剪切板漏检 — 读失败不覆盖、同 CA 2.5s 冷却而非永久去重、offscreen 30s 保活、页内 copy 快路径
  - `0.7.24`：剪切板主路径改 GMGN/Debot 页内常驻（聚焦轮询 + 切回前台立刻读），不再把监听押在会睡的 SW/offscreen
  - `0.7.25`：剪切板与徽章隔离 — 默认关不挂监听；页内禁止 execCommand paste（避免抢交易/搜索焦点）
  - `0.7.26`：剪切板内容未变则切页/回前台不再二次跳转（按文本签名去重，session 持久）
  - `0.7.27`：浏览器无剪切板修改时间；再次复制同一 CA（copy / writeText）视为新操作可跳，纯切页仍不跳
  - `0.7.28`：用 `clipboardchange` 识别任意应用里再次复制同一段文字；page-hook 早钩 writeText；切页仍不跳
  - `0.7.29`：同一 CA 定链本地缓存（内存 + storage，7 天 / 最多 300 条），命中不再打 search_v3
  - `0.7.30`：剪切板跳转拆到 `private/clip-jump` overlay；公开 `extension/` 只含徽章
  - `0.7.31`：完整包剪切板仅当前活动标签跳转（多开网页不再一起跳）
  - `0.7.32`：Four.meme `rateGiggleCharity` / `rateBinanceCharity` → 🎓/💛；旧 ffff 模板无此 view（multicall allowFailure）；modeCache.v4
  - `0.7.33`：完整包剪切板「使用站点」仅 GMGN / 仅 Debot / 二者都用（Gungnir 算 Debot）
  - `0.7.34`：币股 vault 底池固定 BNB（忽略 GMGN NVDAB/FXION 股票芯片；Helper 空 quote 回填 WBNB）
  - `0.7.35`：完整包剪切板切页不复跳；可选「复用已开站点标签」（默认关，GMGN/Debot 都支持）
  - `0.7.36`：完整包可选高亮页面 EVM/Sol CA（默认关；CSS Highlight 不改宿主 DOM；点击复制并跳转）
  - `0.7.37`：高亮 CA 开启时申请全站 host 权限并动态注入，X/其它站点可点跳（公开包不加）
  - `0.7.38`：完整包可选覆盖站点自带 CA 样式（默认关；去掉 GMGN 粉色 CA/搜索条，改用插件底纹+跳转）
  - `0.7.39`：高亮 CA 点击只复制，不再直跳；由剪切板监听负责打开 K 线
  - `0.7.40`：完整包剪切板轮询 350ms（前台 + offscreen）
  - `0.7.41`：完整包可选文章重点样式（默认关；域名白名单注入；引号/$ticker/ALLCAPS/百分比可复制）
  - `0.7.42`：文章样式改圆角胶囊，引号后固定跟「复制」
  - `0.7.43`：文章样式只处理变化节点，滚动不再整页重扫
  - `0.7.44`：文章样式中文专名（词表最长匹配 + 复合 + 自定义词）
  - `0.7.45`：文章样式跳过孤词与金额（GMGN 列表 36.6K 不再胶囊化）
  - `0.7.46`：句中名词用 Intl.Segmenter + 虚词过滤，不再只靠地名表
  - `0.7.47`：英文专名同样分词（首字母大写 / 驼峰；until further notice 不标）
  - `0.7.48`：文章样式收成重点专名；英文按句子上下文避免拆 span 漏标
  - `0.7.49`：GMGN 跟单/战壕列表不改文章样式，只标推特监控卡片
  - `0.7.50`：跟单列表禁止包胶囊；推文英文走 CSS Highlight（不拆 data-word）
  - `0.7.51`：推特卡整卡插入后补扫正文；文章样式需弹窗开开关并添加 gmgn.ai
  - `0.7.52`：英文 CSS Highlight 按全部推文正文刷新，不再被中文重扫清空
  - `0.7.53`：英文专名改为深青绿底 + 浅字，深色主题可读
  - `0.7.54`：js-mcp 实测重构文章样式识别层 — 中文实体三通道（词典整词≥3字 + 单字碎片合并重建未登录词「美联储/鲍威尔/比特币」+ 音译字连串「卡尔达舍夫」），词表降为加分兜底；英文句首大写不再误标（Advancement 类噪音），全名跨空格合并（Bill Gates）；修整数百分比不高亮、英文高亮全页 64 上限改按卡片、@handle 不标、去 extendNoun 盲吞
  - `0.7.64`：句子取第一个 EVM/Sol CA 跳 K 线；GMGN search_v3 的 `coins` 精确匹配才当代币，钱包地址不开 K 线；chainCache.v2
  - `0.7.63`：剪切板三分流收紧 — 整段是 CA 才跳 K 线，字数在设定范围内才搜，句子/超范围不再误跳
  - `0.7.62`：offscreen 在 `chrome.storage` 未注入时不再崩（改守卫 + 向 SW 拉配置）
  - `0.7.61`：复制即搜走与跳转相同的 offscreen 通道 — 在 Telegram 等处复制短文本后直接打开 GMGN 搜索，不必先点页面
  - `0.7.60`：修合并监听后跳转开关未写入的回归；offscreen 不再把非 CA 写入共享 seen（避免 Telegram 复制短名被当成已处理）；复制即搜只在刚开启时忽略当前剪切板，切回 GMGN 仍搜
  - `0.7.59`：复制即搜与跳转 K 线合并为一条剪切板监听，按内容分流（CA→K 线，短文本→GMGN 搜索）
  - `0.7.58`：完整包可选「复制即搜」— 仅 GMGN；默认关；复制短文本自动打开搜索并填入；默认 2–8 字（上下限可调）；字形计中英都算 1；同文只搜一次直到下次复制
  - `0.7.69`：许可证骨架（默认免费）— 弹窗可存密钥；请求可选带 `Authorization: Bearer`；Worker `REQUIRE_LICENSE=0` 不强制
  - `0.7.70`：单设备绑定 — `deviceId` + `X-Flap-Device-Id`（收费开启时 Worker 校验）
  - `0.7.71`：恢复免费模式文案；保留许可证/设备 ID 预埋（`REQUIRE_LICENSE=0`）
  - `0.7.68`：Worker 限流（每 IP 每 colo **100 次 / 10s** POST `/modes`）+ KV 命中后不再并行 wait_chain + 空 unknown 负缓存 6h + body 64KB 封顶；插件遇 429 拉长退避
  - `0.7.67`：Worker/后端拒收探测 CA（全 0 尾、`abcdef`/`deadbeef` 等占位、低熵重复块）→ `invalid`，不读不写 KV；空 `unknown` 也不落 KV
  - `0.7.66`：Worker 错误修复 — 去掉跨请求共享 upstream Promise（插件 Abort 后 joiner 挂死 → hang detector → 仪表盘「错误」暴涨）；KV 仍只写 miss
  - `0.7.65`：Worker KV 账单修复 — 并行回源后**只对真正 KV miss 的 key `put`**；KV 全命中不再重写（此前冷 isolate 每次 mem miss 都会把已缓存 CA 再写一遍，单日可达 ~100 万次 Write ≈ $5）
  - `0.7.57`：热通道并行请求 — 主批 /modes 在途时，GMGN 列表页热 token（视口/新创建未画，上限 12）走第二条并行 /modes，不再被单飞 `batchActive` 锁排队；共享 `processModesResponse`；watchdog/resume/hardReset 同步回收热通道。Worker 同步：mem miss 后 **KV 读与回源并行**（js-mcp 实测 KV 冷读 ~250ms 且新币必 miss；新卡 ⏳→徽章 p50 1107→943ms）
 - `0.7.56`：新币徽章提速 — 插件新卡组批窗 500→200ms（满 2 张即发）、热路径单 token 组批 200→120ms；Worker `DIRECT_FILL_CAP` 12→24（首屏冷批一轮 wait_chain 回齐）；后端 `FLAP_FEE_RPC_RPS_LIMIT` 30→40（QN 24h 零 429，有余量）
 - `0.7.55`：文章样式降载与可调 — GMGN 上 observer 不订阅 characterData（战壕价格跳动不再进回调）；禁区全页清扫仅路由变化时执行；长文（>400 字）词典整词只出现一次的不标（词频降噪，复用已收集命中不加遍历）；屏蔽词（弹窗管理 + 双击胶囊即屏蔽，`skips` 存入 articleStyle.v1，覆盖词表/大写/英文高亮全通道）；胶囊配色跟随 badgeTheme 深浅主题；清 CSS.highlights 死代码；句首全名 lookahead 容忍 1–2 个空格
 - `0.8.10`：GMGN 战壕徽章挂 `.trenches-tax` 右侧同行；K 线返回后 name-after / Tax 内芯错位强制重挂
 - `0.8.11`：新创建 host-fee 分红仍是 BNB 时先 ⏳；host-fee 不再取消 /modes；Tax 股票芯片不当底池
 - `0.8.12`：K 线顶栏底池与战壕同一过滤；👨‍🍳 箭头忽略 NVDAB/NVDA 股票芯片
 - `0.8.13`：K 线内嵌战壕新卡走首页同一快路径；host-fee/modes/guardian 视口快补侧栏
 - `0.8.14`：K 线刷新后按 TokenItem 列轮询补画新创建（不再被顶栏 href / 8ms 预算饿死）
 - `0.8.15`：顶栏 settled 后侧栏仍有未画卡则禁止 light-scan，继续扫 PumpSub 新创建
 - `0.8.16`：非 vault 底池认 Tax 外芯片 / API quote（SPCX/QQQ 等），不再误判股票后回退 BNB；vault 仍 BNB
 - `0.8.17`：GMGN 底池/税收图按 `TaxDividendTokenIcon` vs Tax 外 `/static/quotes` 角色解析；启动拉 `quotes.json` 预留新 quote；分红可读 `tokenInfo`（含 external-res 新代币）
 - `0.8.18`：tooltip 篮子 name/底池/买卖税改 textContent；`basket_assets.name` 剥 `<>`（issue #1）
 - `0.8.19`：Debot 战壕按 666×129 行卡局部扫 + Tax 旁挂载；pending 快重试/热通道/新卡 mutation（对齐 GMGN）
 - `0.8.20`：Debot 徽章改挂 overflow:hidden 名称列外侧，长标题/待加仓不再裁掉
 - `0.8.21`：host-fee 分红仍是 BNB 时 `__needsChain` 保持并继续 `/modes`，新创建不再卡 ⏳
 - `0.8.22`：金库 preview 空篮子先 ⏳；后续 WS/Tax 图标篮子可覆盖链上空 🎁
 - `0.8.23`：Debot 停滚对当前列 cache-first 补画 + href scrub（对齐 GMGN PumpSub settle）；K→战壕 soft 窗不再进入滚动冷却
 - `0.8.24`：文章样式域名可带路径（`debot.ai/popout/xTracker`）；注入/权限/运行时按路径前缀匹配，不再剥成整站
 - `0.8.25`：GMGN `mutil_window_token_info` 的 `pool.quote_symbol`（NVDAB）补丁升级默认 BNB；单枚 dividend_tokens 不再当币股 vault（避免把 NVDA 池打成 BNB）；Tax 外池芯片与徽章不一致则重挂
 - `0.8.26`：许可证新设备换绑 — 验证 `device_mismatch` 时先保存密钥并显示「换绑到此设备」（不再要求 storage 里已有 key）
 - `0.8.27`：底池符号稳妥回退 — Tax 外 quotes 文件名 → quote_address 目录 → 非 BNB 的 WSS/HTTP 符号 → 确认空地址才默认 BNB；Tax 内多枚图不当单一分红
 - `0.8.28`：资金接收方白名单 — GMGN `market_address`/`creator`、Debot `fee_receiver`/`founder_address` 命中则不屏蔽
 - `0.8.29`：0.8.27 底池回退热路径降载 — 稳定卡跳过 quotes DOM；站点分离 + WeakMap 短缓存
 - `0.8.30`：Worker 强制鉴权（`REQUIRE_LICENSE=1`）；弹窗提示「即将收费，请先填密钥」
 - `0.8.31`：GMGN hybrid 长徽章 — 绝对坐标/Tax 几何不再每轮当错位拆挂
 - `0.8.32`：文章样式禁止改 `<title>`；Debot 交易页（dex-swap/K线/战壕）整站域名不扫；顶栏徽章不进名称行
 - `0.8.33`：徽章悬停详情浮窗（`displayPrefs.hoverTip`，默认关）；浮窗不接收指针，滚动/SPA/锚点丢失必关
 - `0.8.34`：文章重点样式独立暗色/浅色两套主题（暗色页实心荧光笔，浅色页淡底深字）
 - `0.8.35`：GMGN `/follow?popout=true&target=xTracker` 不在本窗跳 K 线/搜索，改去其它 GMGN 标签
 - `0.8.36`：Debot/Gungnir `/popout/xTracker` 同样不在本窗跳 K 线/搜索
 - `0.8.37`：新卡 Tax 内 quotes 不当底池；中文 name 不当分红 ticker；host-fee 分红未齐短窗后仍画，避免永远 ⏳；WeakMap 绑 href
 - `0.8.38`：host-fee 已有分配 bps 时不再因 `__needsChain` 把 ⏳ 拖到 `/modes`（约 30s）
 - `0.8.39`：GMGN 新卡从 TokenItem 祖先 fiber `props.data.tax_allocation` 提取分配（修 Object.keys 读不到 __reactFiber）；不依赖页面 WSS/SharedWorker
 - `0.8.40`：虚拟列表复用时 Tax 内图滞后会导致 💎→SPCX 锁在新卡上；href 切换先拆徽章，分红以 fiber 地址/底池外图为准
 - `0.8.41`：解析 SharedWorker `pumpRank-bsc` 推送外壳（WSS PATCH / HTTP SNAP_SHOT）；页面无裸 WSS
 - `0.8.42`：双通道 — SharedWorker Port + 页面 WSS（无 SW / disableShareWorker）+ HTTP 快照 + 卡片 fiber
 - `0.8.43`：宿主 tooltip 分红是中文名时徽章出 →牛来；Tax 内拉丁图仍覆盖中文发射名
 - `0.8.44`：纯税收金库（tooltip「税收钱包-金库」）禁止用虚拟列表残留 Tax 内股票图升成 📈；空篮子直接 🎁
 - `0.8.45`：虚拟列表换卡后 Tax 内图未刷新视为残留（💎/📈 都不信）；禁止 DOM 发明篮子；flap_stocks 空篮子等 fiber；Debot 底池不用 bstocks
 - `0.8.46`：Flap Stocks 单成分金库（宿主「税收钱包-金库 FXION 100%」）识别为 📈FXIO，不再画成 💎→XAUT / 📈→BNB
 - `0.8.47`：快路径只信 fiber 分配；空篮子不再永远 ⏳；纯金库覆盖 leftover 📈；BNB 池不把残留 QQQB/FXIO 当底池/分红
 - `0.8.48`：15min 新创建采样 — 去掉 marketing+market_address⇒🎁；fiber 金库覆盖 leftover 💎QQQB
 - `0.8.49`：新卡 ⏳ 满 1s 仍无真徽章则立刻 flush `/modes`（host-fee 短窗同步收到 1s）
 - `0.8.50`：二次 15min 采样 — fiber 创作者覆盖 leftover 💎QQQB
 - `0.8.51`：刷新卡顿降载 — host-fee Mutation 合并扫描、JSON.parse 禁止 stringify 再解析、同对象只收集一次、GMGN 首扫不 force
 - `0.8.52`：三次 15min 采样 — 金库 WBNB 分红篮子不当 📈；BNB-only 不升币股（雪球太空猫 🎁→📈）
 - `0.8.53`：fiber 空篮子金库仍打 `/modes`；Helper 单成分 📈FXIO；宿主金库可覆盖旧 KV 🔥（张停/FXION）
 - `0.8.54`：普通税收金库底池跟 Helper/Pancake quote（狗屎蛙 `🦋QQQB | 🎁→QQQB`）；仅币股篮子仍固定 BNB
 - `0.8.55`：篮子若只是底池报价（SPCXB）仍画税收金库 `🦋SPCX | 🎁70%→SPCX`，不要 📈 也不要强制 BNB
 - `0.8.56`：金库 / 股票名报价 / 单成分篮子 fiber 不定案，⏳ 等 `/modes`；链上结果不被 host-fee 覆盖
 - `0.8.57`：15min 新创建 — 稳的 💎/👨‍🍳/已出成分 📈 快路径；空金库与无成分币股走 `/modes`；降扫卡 debounce
 - `0.8.58`：刷新卡顿 — `JSON.parse` 先判 s_tal 再解析；hydration 1.6s 内不整列扫 fiber；K 线 boot 少两次视口扫
 - `0.8.59`：GMGN 列表过滤（资金接收/金库/尾号）改条件后整页 reload，首包走已挂钩 HTTP；Debot 仍局部刷新
 - `0.8.60`：可选「搜索框结果也屏蔽」（默认关）；仅弹层打开时扫；search_v3 无 s_tal，按徽章/fee 缓存 DOM 隐藏
 - `0.8.62`：Debot 列表/搜索过滤对齐 GMGN — 改条件整页 reload；搜索弹层可屏蔽 👨‍🍳/🎁/📈；金库 DOM 兜底
 - `0.8.63`：Debot 对齐 GMGN 扫描架构 — 砍 keep-alive force 扫、列根 scoped observer、K 线 settled 不 light 扫；新创建 👨‍🍳 HTTP 字段补齐 + 徽章兜底；隐藏行卡而非整列
 - `0.8.64`：Debot 10min 实采 — `founder_pct_vault:0` 挡住 `founder_pct_dev`；稳的 💎/👨‍🍳 走快路径不打 /modes；HTTP/WS 过滤同一套 pct
 - `0.8.65`：Debot 新卡走 SharedWorker `portal-ws-shared`（页面看不见 WSS）；过滤 Port `{type:socket-event,event:meme:new,args}`；`disableShareWorker` 仅 GMGN
 - `0.8.66`：Debot /modes 降频 — 新卡 200ms/2 张组批（对齐 GMGN）；host-fee 就绪即出队；扫卡只取三列视口
 - `0.8.67`：Debot Port 抽到 extra 后立刻 postMessage host-fee，避免 MO 入队后再打 /modes
 - `0.8.68`：Debot `/modes` 每秒单打 — 空金库改 1.6s/2 张组批，禁热通道与 1s kick 立刻 flush；扫/更新限定三列 MuiPaper（对齐 GMGN 局部扫 + 按 CA 定向画）
 - `0.8.69`：Debot 只扫 BSC 卡（href `/token/bsc` + ranks `chain:bsc`）；K→战壕改列根门禁 + cache-first burst/fill（修 first80 ticker 挡住 2.5s）
 - `0.8.70`：Debot 回战壕首波快绘 16→28，避免三列 22 张目标漏 5；burst 更密
 - `0.8.71`：Debot 徽章贴 Tax 列外侧绝对定位，不再进 space-between 挤掉 MC/买；列表扫间隔/mutation debounce 对齐 GMGN
 - `0.8.72`：Debot 自分红 — ranks `dividend_token=WBNB` 不再画 `💎→BNB` 并 skip `/modes`；先用发射名/⏳，链上结果纠正
 - `0.8.73`：GMGN 对齐 Debot — `dividend_tokens=[WBNB]` 不再画 `💎→BNB` 并 skip `/modes`；发射名暂显，链上纠正
 - `0.8.74`：分红箭头只在明确知道代币时写入（WBNB→BNB / TRX / 地址=CA）；禁止默认成本币名（指甲刀、我的前女友A）
 - `0.8.75`：搜索弹层 cache-first，未命中立刻 `/modes`（不等等 host-fee / Debot 1.6s 新卡组批）
 - `0.8.76`：搜索框输入立刻快绘；Debot 弹层识别 MuiModal，结果换行后再补绘
 - `0.8.77`：Debot 搜索无流动池 DOM 时 BSC 默认 `🦋BNB`；搜索 API `tokenPair` 仅 USDT/USD1/BNB 等真底池才用（`QQQB` 分红币不当底池）
 - `0.8.78`：搜索（GMGN+Debot）放弃 host-fee 快路径，只画 `/modes`；host-fee 的 `💎→BNB` 不再 skip 链；已确认 USDT/TRX 不被空 DOM 默认 BNB 回退覆盖
 - `0.8.79`：单枚 NVDA/QQQB 分红的税收金库不再标 📈；确认 WBNB 才画 `💎→BNB`；金库屏蔽按类型（不看分红比例），总开关未勾子项时默认屏蔽税收金库
 - `0.8.80`：任意分红代币都画 `→`（含中文名「币安人生」）；GMGN `dividend_tokens` 只给地址时走 quotes 目录 + `/modes`；不再把中文分红名一律丢掉
 - `0.8.81`：Four.meme 税收钱包（marketing+market_address）不当 👨‍🍳；ffff 等 `/modes` 看 rateFounder
 - `0.8.82`：Four.meme 税收钱包 `marketing:1` 恢复 👨‍🍳（0.8.81 误藏分类）；税详情「税收钱包 100%」= 👨‍🍳
 - `0.8.83`：稳的 💎/👨‍🍳 立刻画，不再因补分红名 ⏳ 8s；`/modes` 后补 →景甜；同分红地址会话内复用
 - `0.8.84`：新卡底池/币股判定不再用 NVDA/QQQ 名单；残留内图只对照本卡篮子/分红；税收金库 vs 币股看 launchpad/篮子数量；删掉未再调用的股票 ticker 正则（防以后误当分类）
 - `0.8.85`：销毁为最大份额时 `→` 只用本币（tax_symbol）；禁止用底池/分红 USDT 冒充；host-fee 的 burn-top 仍打 `/modes`
 - `0.8.86`：单枚 FXIO 币股（100%金库+0分红）显示 📈FXIO；`IBCOCO` 包装币不当 `🎁→IBCO`
 - `0.8.87`：金库屏蔽认 GMGN `lpp=flap_stocks` 与 Debot `vault_tokens`/`is_stocks_vault`；币股分红默认不屏蔽
 - `0.8.88`：GMGN HTTP/WS/fiber 统一读 `qa` 报价地址；USDT 池无芯片时不再默认 BNB
 - `0.8.89`：新卡只认首帧齐套（s_tal+qa+分红名）；缺任一立刻 `/modes` 回包即画，不等 HTTP/WSS 补洞
 - `0.8.90`：不再写入 GMGN `disableShareWorker`；旧 owned 标记启动时清掉。Gungnir=Debot，不单独测
 - `0.8.91`：齐套才快画；缺参等 80ms 再 `/modes`。拆掉 1s grace / 2.5s 首包门禁 / Debot 1.6s 组批 / 8s defer / GMGN security HTTP 补洞
 - `0.8.92`：快路径只认新卡首帧底池+分红（GMGN `qa`/`s_tal`，Debot `base_token`/`dividend_token`）；去掉「可信底池地址」白名单；新卡 mutation 不再被首屏 700–800ms 静默窗挡住
 - `0.8.93`：K 线内嵌战壕与首页对齐立刻快画（不再 header-only progressive / 等 1.4s boot / Debot 顶栏齐了才扫列）；Debot K 线同样修
 - `0.8.94`：js-mcp 实锤 — 停写 `disableShareWorker` 后新创建走 SharedWorker `pumpRank-bsc`，host-fee 已抽、列表过滤仍只认 `trenches_delta`/HTTP → 👨‍🍳/🎁 漏进新创建；Port 过滤补齐 pumpRank `newCreations` frame/upserts。Debot `meme:new` 路径保持
 - `0.8.95`：js-mcp 实锤 K 线 ~2s — 图表 capture `scroll` 把整页打进冷却；K 线只冷却 PumpSub 列滚动。屏蔽 hideAddr 禁回填 + 新创建列 DOM 重排兜底
 - `0.8.96`：js-mcp K 线「新创建」整列空白 — DOM hide 把 13 张卡 height:0；K 线禁止 DOM hide/reflow，过滤只走 pumpRank 数据层
 - `0.8.97`：新创建错序 — 禁止对 pumpRank upserts 做 keep-pool 回填，全量列按创建时间插入；GMGN 全面停 DOM reflow（children 重写 translateY 会打乱顺序）。K 线卡顿/新卡晚 ~2s — 顶栏齐后不再 200ms 扫列，mutation 不扫整列容器
 - `0.8.98`：js-mcp SPA 进 K 线侧栏 48s 无徽章 — 侧栏挂载中不取消 progressive；PumpSub 出现后允许扫描；600/1200ms kick；hideAddr 写入 pumpRank/delta `r[]` 且 keep-pool 不吞删除
 - `0.8.99`：js-mcp 实锤 GMGN 列是 Map：`upserts:[{key,data}]` + `removals`；原先不拆 `data` 导致过滤/host-fee 都落空，误写 `r` 宿主不删。解开 data + 写 removals
 - `0.8.100`：js-mcp 虚拟列表 itemKey=`${address}-bsc`；0.8.99 往 removals 写裸 0x，Map.delete 对不上，新创建厨师仍在。splice 前记下 key，removals 同时写 `0x` 与 `0x-bsc`
 - `0.8.101`：js-mcp 137 实锤 `newCreations` 只有 `{frame: Token[]}`，宿主 `nextData` 吃这份数组；外层 removals 无效。原地 splice `frame` + 对 `frame[]` 做 host-fee ingest（过滤 + K 线 2s 同一根因）
 - `0.8.102`：js-mcp K 线 2min 对照 — 首页 card→badge p50 120ms（有 host-fee），K 线 p50 1508ms 且 nHost=0。live 帧是 PATCH `{kind,seq,targetLen,replaces:[{i,id,data}]}`。ingest `replaces[].data`；过滤丢掉该藏 replace 并压缩 i / targetLen
 - `0.8.103`：新卡插入列闪烁 — 热路径禁止 forceRemount/拆徽章；GMGN 战壕徽章绝对定位；插入 rAF；PATCH 不再每帧灌 hideAddr removals
 - `0.8.104`：js-mcp 实锤新创建 👨‍🍳/🎁 漏网 — Worker PATCH 下标相对未过滤 order，宿主 apply 是截尾不是按 i 删。page-hook 镜像 ncServer/ncHost，把隐藏 id 从中间抽出后按宿主当前长度重写帧（心跳也改 targetLen）；尾号走同一条
 - `0.8.105`：新卡税收钱包半包 — GMGN 首帧常只有 dividend、market_address 已在，marketing/is_vault 后到；快路径误画 💎（偶发 →QQQB）。未填 marketing 的钱包地址不算齐套，走 /modes；K 线 `token_fee_info` 补 ingest
 - `0.8.106`：分红半包改按份额核验 — 只有分红且 <99% 必 /modes；=100% 但 s_tal 未带 marketing/is_vault 也核验（首帧 dividend:1 占坑）。完整包 marketing:0 才快画 💎。不再用 market_address 当信号（真 💎 也有这个地址）
 - `0.8.107`：s_tal 已有 金库+分红（🎁+💎）或 创作者+分红（👨‍🍳+💎）则快画、不打 /modes；币股篮子仍回源
 - `0.8.108`：刷新徽章慢 — 100% 分红半包先画 💎，后台 /modes 纠金库占坑，不再整页 ⏳。Four 仅纯税收钱包（marketing≈100%无分红）豁免资金接收；`ffff` hybrid（如 💎50%👨‍🍳20%）按阈值屏蔽
 - `0.8.109`：撤回 0.8.105–108 半包 /modes 门禁与 Four 屏蔽改动（拖慢刷新、打乱 0.8.104 快画/过滤）。恢复 0.8.104 宿主快路径；PATCH 双影子过滤保留；仅留 token_fee_info ingest
 - `0.8.110`：Debot 新创建对齐 GMGN — ranks 只滤不垫 keep-pool；hideAddrSet 贯穿 HTTP/socket；补 NFLX/DJTB 报价快画；战壕徽章 rAF、禁止无谓 remount
 - Worker 搜索混合批：KV 已命中的 CA 立刻返回，缺的后台 wait_chain（js-mcp：QQQB 16 KV+1 链把 TTFB 卡到 2.07s）
 - `0.8.111`：搜索压缩 — `search_v3` 回包即预打 /modes（与 DOM 并行）；只收 BSC 且尾号 8888/7777/ffff，他链/非税币不组批。QN `FLAP_FEE_RPC_RPS_LIMIT=100`、workers=48
 - `0.8.112`：新创建屏蔽 — live 宿主只认 PATCH 截尾+按下标替换。原先 diff>8 改发 Full / 只减 targetLen，等于砍队尾、厨师卡留在原位（刷新 HTTP 全量正常，随后一张屏蔽新卡把整列屏蔽打坏；再来一张可见卡 Full 又「修好」）。改成按宿主 order 重写 replaces；禁止把未过滤原帧放行；`/modes` 确认后补 hide-addrs
 - `0.8.113`：js-mcp 实锤 0.8.112 `hb-unready` + `targetLen=0` 把新创建砍成「暂无数据」（shadow ready=0/hostLen=0）。未就绪心跳保留原 targetLen；HTTP 全量过滤前种 ncServer，live PATCH 才能抽槽
 - `0.8.114`：js-mcp 首页→K 线侧栏漏 🎁 — SPA 重挂读 Worker 未过滤 60 条，心跳只截 targetLen=7 变成前 7 张未过滤。下一帧把 0..n-1 全部写成过滤后的槽。ffff `0x9dc02fbe…` 链上 👨‍🍳→BNB：资金接收不再豁免 Four marketing/founder
 - `0.8.115`：js-mcp 多切 K↔首页 — 一次性 reseat 打在旧列表，重挂后再心跳 `nRep=0` 截未过滤前 N 张（🎁96%/👨‍🍳 漏出）。改为 SPA 后 8s 内每帧整槽重铺
 - `0.8.116`：8s 窗口过期后再切仍漏；心跳 `nRep=0` 会截空。改为每一帧都把 0..n-1 写成过滤槽；仅 server 非空且全部该藏才 targetLen=0
 - `0.8.117`：js-mcp 回首页 t=200 已过滤 2 张，t=341 未过滤 9 张闪出（seq 不变，非 PATCH），t=702 才重铺。SPA 切列 750ms 隐「新创建」列，避免闪厨师
 - `0.8.118`：0.8.117 的 `opacity:0` + retag `removeAttribute` 让新侧栏吃到未过滤 60 条，同 seq 心跳 PATCH 不落地（js-mcp 首页→K：t=1172 n=13 leak=13 host=1）。改遮罩、pending 期间不剥列标记、SPA 8s 窗口发 kind=2 过滤全量
 - `0.8.119`：js-mcp 遮罩把已过滤列盖住 1.4–2s。token→token 列数据未丢只被 cover；K→战壕 t=240 已有过滤卡仍等到 t=1453。去掉 pending 遮罩；仅 token↔列表 reseat（kind=2）
 - `0.8.120`：列表过滤文案改为「首页战壕与 K 线左侧新创建」，避免读成不含 K 线
 - `0.8.121`：js-mcp 刷新后 `hide=72` 但 `server=0/hb-unready/targetLen=60`，几秒内漏 12 张 🎁。HTTP 滤 tokens 未种 ncServer，SharedWorker 空心跳把未过滤 60 条交回宿主。首包 seed 后再 splice
 - `0.8.122`：js-mcp 实锤 content hydrate 0/200/1000ms 重推 `suffix-hide-prefs` 无条件 `resetNcPumpShadows`（尾号关着也会清）。影子清空 → hb-unready `targetLen=60` → leak=11。规则未变不重置。0.8.86 用户觉得正常是因为当时 `disableShareWorker`、无双影子
 - `0.8.123`：js-mcp 实锤 GMGN 双通道 — SharedWorker 走 PATCH + 真 MessagePort；MAIN_THREAD（手机 UA / `disableShareWorker` / Worker 心跳降级）走假 port + SNAP_SHOT 数组。假 port 不是 `window.MessagePort`，旧钩子看不见。拦 `onmessage` 赋值 + `Response.json` / `JSON.parse` 补 SNAP_SHOT，资金接收/金库在主线程也能滤
 - `0.8.124`：撤回 0.8.123 的 `Object.prototype.onmessage`（`'onmessage' in {}` 变 true，GMGN 整页打不开）。MAIN_THREAD 过滤只保留 JSON.parse / Response.json / fetch / WS
 - `0.8.125`：刷新/多开 GMGN 无法屏蔽 — `getFullFrame` 是 `{ type:request_plugin, response:{ body } }`，信封 walk 补 `response`，全量帧才能种影子并滤掉厨师/金库
 - `0.8.126`：GMGN 卡片标记 — Dev `creator_created_count` 左侧光条+头像旁 ×N（自定义选色，≥min 取最高）；指定推特 handle 备注胶囊（如何一）+ 描边外发光（对齐站点关注 dev 金边）。仅 TokenItem，不改整卡底色。新币 count 常为 0
 - `0.8.127`：发币次数比较符可选 `< ≤ = ≥ >`（默认 `<`，旧规则无 op 仍当 ≥）；推特备注改卡片右上大胶囊+内描边；js-mcp 实锤虚拟列表复用 TokenItem（href 换、内 DOM 拆），滚动冷却/停滚立刻按当前 href 重画标记
 - `0.8.128`：推特备注改挂在 handle 链接旁（小胶囊、半透明）；卡片描边改为 1px 淡内框，不再铺厚橙边
 - `0.8.129`：推特备注改为右侧色条（对左侧发币次数），链接旁实心小备注；一眼分「次数 / 关注号」
 - `0.8.130`：Debot/Gungnir 战壕也画卡片标记。次数来自 ranks `dev_token_stats.created_count`（新创建列已有值，不像 GMGN 常为 0）；推特来自 `social_info.twitter_screen_name`，备注挂在 `@handle` 文本旁（不要认 x.com/search）
 - `0.8.131`：新创建重复 symbol — 默认 5 分钟窗口；「等相同代号」默认开（第 2 个出现才给第 1 个上色，2/3/4… 旁红泡）；关掉则首次立刻上色。Debot 挂 16px 代号节点，数据来自 ranks `meta.symbol`
 - `0.8.132`：重复 symbol 按发布时间最早的上色（新创建列新币在上会误把后发当第 1）；红泡改挂行卡、对准代号左上角，避免被右侧图标裁切
 - `0.8.133`：推特备注挂可跳转的 x.com/twitter 链接右侧（Debot 是 14px 推文图标，不是下面的 @handle 文本；跳过 search）
 - `0.8.134`：三项卡片标记热路径降载 — 关闭时不扫 DOM；Debot 禁 fiber/innerText；Mutation 约 120ms 节流（href 换卡立刻重画）
 - `0.8.135`：Debot 推特备注改挂指标行第 2 个小图标后（避开 overflow 裁切，不再压住徽章）
 - `0.8.136`：弹窗顶栏导入/导出全部设置；文章重点样式可改字体色/背景色并单独开关（专名、CAPS、$TICK、引号）
 - `0.8.137`：发币次数 ×N 放到头像左侧，不再叠在头像角上
 - `0.8.138`：发币次数贴头像左缘（不挤开排版）；复制 CA / 复制即搜不再被短地址 copy 事件挡住，页内已有代币链接时跳过 search_v3
 - `0.8.139`：发币次数 ×N 挂到头像容器上（提高层级），修被头像盖住不显示
 - `0.8.140`：发币次数 ×N 贴卡片左侧色条旁（不挂头像、不挤开排版）
 - `0.8.141`：GMGN 推特备注挂到推特预览小图标右侧（不再跟 @handle 掉行）
 - `0.8.142`：剪切板跳转/复制即搜 — 不再用 copy 时的旧剪贴板抢跳；writeText 优先；clipboardchange 新内容可搜；SPA 只认最新一次
 - `0.8.143`：别处复制 CA 立即跳 K 线；多开 GMGN/Debot 时跳最近用过的那个标签（不用 sticky/最小 tabId）
 - `0.8.144`：跳转提速 — search_v3 超时 2.5s→0.9s；定链与切标签并行；已在目标页不再空等 120ms
 - `0.8.145`：新创建重复代号 — 不用 DOM「2m」排序；同秒 CA 按列里上下位置（下=先出）；session 多标签合并而非整表覆盖（`symbolDupSeen.v2`）
 - `0.8.146`：新卡发币次数未到（0/缺字段）不上色，避免默认 `<N` 先闪错误色条
 - `0.8.147`：GMGN 推特短链 `x.com/i/status/{id}` 也能打备注（作者在链接文字；旧逻辑误丢 `/i/`）
 - `0.8.148`：GMGN Robinhood **pons v2** 徽章（host-fee，不打 `/modes`）；底池 🪙ETH/QQQ/SPY；卡片标记三项可兼容
 - `0.8.149`：Robinhood 有 host-fee 分配即画，不再因缺 quote/分红名卡 ⏳（无 `/modes` 可等）
 - `0.8.150`：Robinhood 厨师/分红闪变 — 只拦 RH 类型对打；BSC `hostFeePaintComplete` / leftover 启发式不动
 - `0.8.151`：Robinhood 底池/分红显示 USDG、WETH；ETH/USDG 分红不再被当成 BNB 藏掉
 - `0.8.152`：Robinhood 底池认 `quote_address` / quotes.png；`IconRobinhoodeth` 是链标不是底池
 - `0.8.153`：Robinhood USDG/WETH 地址表、quotes 种子、链标匹配只在 `?chain=robinhood`；BSC `pickStablePoolQuote` leftover / `/modes` 齐套不动
 - `0.8.154`：Debot 混合战壕按卡 href 认链；Robinhood 只画 pons_v2 host-fee；同页 BSC 7777/8888/ffff 仍打 `/modes`
 - `0.8.155`：Debot 混合三列按 href 收 BSC+Robinhood 卡（不再用尾号选择器漏 pons）；`0x0` 原生报价跟卡（RH=ETH / BSC=BNB），不看整页 `?chain=`
 - `0.8.156`：混合战壕降载 — 非 pons 负缓存、Debot 跳过叶扫与 O(n²) contains、稳定卡不再每轮 enrich DOM
 - `0.8.157`：完整包剪切板 — 未确认代币不提前切标签；钱包 `not-token` 记 seen，避免切走其它页被拽回 GMGN/Debot
 - `0.8.158`：混合战壕 — ranks 先标非 Pons 跳过；扫卡只收已确认 Pons，host-fee 定向画卡；GMGN fiber 每 200ms 最多 2 张
 - `0.8.159`：完整包剪切板 — search_v3 超时/空包可重试；不再误判钱包后 10 分钟不跳
 - `0.8.160`：完整包剪切板 — 确认代币后聚焦 GMGN/Debot；切标签/同一段 CA 不重复跳（仅页内 copy 可再跳）
 - `0.8.161`：完整包 — 复制即搜：新内容（含 clipboardchange/轮询）即可搜；失败不记 seen；只开搜索时页内也会轮询
 - `0.8.162`：完整包 — 已在 GMGN/Debot 时复制 CA 先页内 SPA（js-mcp：`clip-spa-nav` + `next.router.push` 可用；不依赖休眠 SW）
 - `0.8.163`：完整包 — 别处复制后标签已前台、K 线等鼠标才变：未聚焦不用合成 click，唤醒后再 `router.push`，并在 pointerenter 补一次
 - `0.8.164`：完整包 — Chrome 在后台时从其它应用复制 CA：offscreen 心跳保活 + 最小化恢复 + 小窗抢 Windows 前台锁
 - `0.8.165`：完整包 — CA 定链优先 GMGN 页内 `POST /api/v1/token_info_brief_multi_chain`（js-mcp：无 chain 也能返回 bsc/sol；钱包空数组）；`search_v3` 仅兜底且 429 冷却 20s
 - `0.8.166`：完整包 — 页内点 CA 不再闪抢焦点小窗（只在 Chrome 确在后台时开一次）；前台跳转不再空等切窗
 - `0.8.167`：Pons v2 持有人分红被画成 👨‍🍳 — fiber `s_tal` 必须对齐 href CA；fiber 可纠正旧类型；扫卡不再因 `rhFeeDone` 跳过已见 CA
 - `0.8.168`：GMGN 多链混选 — 整页 `?chain=` 只是当前条；按卡 `/bsc/token` vs `/robinhood/token` 认链（对齐 Debot 混合战壕）
 - `0.8.169`：修 0.8.167 扫卡反馈环卡死 — 已处理 CA 恢复跳过，仅 0.5–10s 窗口再扫分红迟到
 - `0.8.170`：混链热路径降载 — 链集合 400ms 缓存；仅厨师首帧 4s 内再扫；无 RH 列不扫 TokenItem；BSC 单选不灌 RH quotes
 - `0.8.171`：混链 page-hook 按卡认 RH，禁止整页 pons-skip / 0x0→ETH 误伤 BSC 税币
 - `0.8.172`：已开盘 Pons 虚拟列表换卡立刻拆错徽章；`TaxAllocationIcon` 与 host-fee 类型对打时可强制再扫 fiber（JSON 仍不能 chef↔holder 对打）
 - `0.8.173`：点进 RH K 线不得整页当 Robinhood — 侧栏 BSC 税币仍按卡 href 画/打 `/modes`；7777 禁止写入 pons-skip
 - `0.8.174`：Debot `/token/robinhood` 与 GMGN 一样按卡 href；弹窗「底池着色」按截断后的底池名给整枚徽章自定义颜色
 - `0.8.175`：底池/分红可自定义显示名；颜色只涂左底池/右分红，外框仍跟 💎/👨‍🍳
 - `0.8.176`：底池与分红合成一套规则；同名代币共用底池色/显示名；可选「边框颜色一起变更」（默认关）
 - `0.8.177`：BNB / ETH / USD* 底池且分红是别的代币时，整枚徽章跟分红色（含边框），不再用底池色当身份
 - `0.8.178`：分红未设色时回退底池色（`BNB | →ASTE` 未配 ASTE 仍跟 BNB）
 - `0.8.179`：GMGN 刷新降载 — 首包 pumpRank 过滤后不再 JSON.stringify 回炉；内部 clone 走原生 parse
 - `0.8.180`：新创建跳闪 — Port 恢复先 tap 原文再过滤，避免心跳 reseat 把 2 张卡当新 host-fee 狂推
 - `0.8.181`：完整包复制即搜 — 只填 GMGN 可见搜索弹层，覆盖 `/` 快捷键残留，避免填进顶栏旧内容
 - `0.8.182`：完整包剪切板 — 别处复制跳 K 线提速：税币尾号跳过定链、页内查找并行、SW 空包不当钱包、失败 2s 退避；offscreen 先 paste
 - `0.8.183`：完整包剪切板 — GMGN 在后台时，X/其它标签复制 CA 立刻跳（全站 copy 中继 + 读失败短时补读）；不再等切回 GMGN
 - `0.8.184`：显示项可单独开关 BSC / Robinhood 链 CA 徽章（默认都开；关掉立刻拆该链徽章）
 - `0.8.185`：RH K 线非 pons（Long.xyz / bankr / pons v1）不挂 ⏳；顶栏只画已确认 pons_v2
 - `0.8.186`：新创建 7777 有 host-fee 分配即画 💎，不再因缺 →QQQB 卡 ⏳ 几十秒；仍打 /modes 补箭头；无 href 税币不走 RH 顶栏门禁
 - `0.8.187`：点徽章开税收后不再占焦点，空格留给 GMGN 搜索；换绑成功不再被 KV 延迟读误判失败
 - `0.8.188`：Genius.fun — 只认 BSC+geniusfun；Flap/Four/Pons 对齐链+平台；DOM 扫卡不再对任意 TokenItem 扒 fiber；`/modes` 带 `platforms`
 - `0.8.189`：Genius 新创建卡 ⏳ 卡死 — flush `/modes` 把非 8888/7777/ffff 从队列删掉
 - `0.8.190`：js-mcp — Worker 漏 `gift_bps` 画成 🎁12.5%；Genius 冷批 1 条 KV 把其余推进后台；curve 改 Multicall
 - `0.8.191`：Genius 主文案紧凑 `🪙QUOTE|🎁/👨‍🍳`；金库屏蔽可勾 Genius（默认关，不吃税收/厨师规则）；新卡先画报价并立刻 `/modes`
 - `0.8.192`：Genius 主文案 `🪙GMEB \| 🎁GMEB`（参考 Flap 身份，不用「几成」）；后端 `/modes` 整批 2～3 次 Multicall3，不再每 CA 串行 curve/views/symbol
 - `0.8.193`：Genius 主文案改 Flap 箭头 `🪙BNCB \| 🎁→BNCB`；BSC 冷批 Flap/Four/Genius **1 次 eth_call**（GeniusSnap state-override）
 - `0.8.194`：刷新 Genius 徽章卡住 — SharedWorker 首包在 content 监听前 postMessage，8s 去重不再补发；`host-fee-hello` 回放 + SNAP_SHOT 只 ingest 税平台
 - `0.8.195`：第一刀流畅 — 过滤关时 Port/WS/JSON.parse 先给宿主再 ingest；content hello 前不 postMessage（2.5s 兜底）
 - `0.8.196`：资金接收 / 金库两处独立勾选 Genius.fun（默认不挡；厨师走阈值，🎁 走金库总开关）
 - `0.8.197`：SNAP_SHOT 只记 Genius CA 索引（不组 stub / 不扫三遍）；出卡后再画；PATCH 新卡仍走 host-fee
 - `0.8.198`：Genius 仅底池不算就绪（`isHostFeeEntryPending`）；预览带 loading，`/modes` 后必换 🎁/👨‍🍳
 - `0.8.199`：Flap/Four 与 Genius 同一套「预览≠齐套」：`quote_token=0x0` / 缺底池必须 `/modes`；BSC 7777/8888/ffff 无芯片才默认 BNB
 - `0.8.200`：Debot ranks `bsc:geniusfun` 走 stub+`/modes`（`base_token_symbol` 当底池）；禁止把 `founder_pct≈83%` 画成 👨‍🍳
 - `0.8.201`：Debot 扫卡/Mutation 收 `/token/bsc/`（Genius 随机尾号）；`isDebotTokenItem` 认 geniusfun
 - `0.8.202`：收藏/SOL 卡死 — 禁区探测只读标题栏、SOL 列不挂 observer、`?chain=sol` 不被混选 BSC 盖住；Genius 顶栏禁止 `\|\| BNB`，认币安人生芯片
 - `0.8.203`：host-fee 按传输通道分流 — Chrome SharedWorker 只钩该 port；MAIN_THREAD 才装 JSON.parse；去掉全站 MessagePort/WebSocket 原型与热路径 Object.keys
 - `0.8.204`：Genius 原生报价画 `BNCB`（不要 `BNB`）；悬浮窗列出 🎁/👨‍🍳/🔥/平台 占比
 - `0.8.205`：悬浮 25bps 显示 0.25%（不要收成 0.3%）
 - `0.8.206`：过滤只绑 SharedWorker port（SOL/已接通 SW 不包 JSON.parse）；unknown 负缓存 6h；Genius 先画 BNCB 再等 /modes
 - `0.8.207`：K 线开战壕首屏 — 禁止对 main/body `span,div` 做 textContent（js-mcp 单次 longtask 24s）
 - `0.8.208`：Genius stub 不当 6h unknown 负缓存（js-mcp：15 张 `🪙BNCB` loading，`/modes` 全是 7777）；非原生 qa 禁止默认 BNCB；缺展示名的报价地址不算齐套
 - `0.8.209`：Genius `/modes` 组批（禁止 forceModes 1 条立刷）；Flap 缺底池符号仍打 `/modes`；Genius unknown 出 ❓️；已有 💎 不再挂 loading
 - `0.8.210`：Genius 空 unknown（买税 0）不当 6h 负缓存；链上曲线能查到 🎁（js-mcp：`0x9984…`/`0xca34…`）；服务端/Worker 同步丢弃挡曲线的空 unknown，并持久化 `gift_bps`
 - `0.8.211`：Genius 只有底池不算定案 — host stub / cf-memory 空 unknown 保持 pending（刷新后不再卡 `🪙BNCB`）；K 线顶栏/Debot stable 也不跳过
 - `0.8.212`：K 线侧栏 `/modes` 后仍卡 `🪙BNCB` — 预览不当已画跳过；`findCardsByCa` 从 16px 短 CA 爬到 TokenItem
 - `0.8.213`：空 unknown 的 `__needsChain` 只给 Genius（js-mcp：Flap `0x5585…7777` cf-memory ❓️ 连打，pending_map≈33，NOTAGENIUS 一直 `🪙BNCB`）
 - `0.8.214`：Genius 配色跟 top_segment（🎁 琥珀 / 👨‍🍳 蓝，不再 hybrid 灰）；Flap 另一枚 7777 当底池时补 ERC20 symbol（js-mcp：`💎` 无 🦋）
 - `0.8.215`：刷新战壕 Genius 预览 1min — `/modes` 禁止与 Flap 混批（Worker 把 Genius miss 丢后台）；loading 预览当未画优先 + 热通道
 - `0.8.216`：刷新后 loading 预览立刻 force `/modes`；回包按 `data-fee-token` 盖徽章（K 线侧栏不依赖 findCardsByCa）
 - `0.8.217`：Genius 主路径认 CA→⏳→`/modes`→按 token 盖完整徽章；禁止 🪙BNCB 预览当成品
 - `0.8.218`：混合勾 SOL/ETH/Base 卡顿 — 禁止全量 TokenItem；只扫 `/bsc/token` `/robinhood/token`；SOL K 线停扫
 - `0.8.219`：GMGN 钱包追踪跟单卡（Tracking.tsx / 加仓）禁徽章；标题在工具栏不在虚拟列表行
 - `0.8.220`：Debot 对齐 0.8.187–219 — 扫卡只认 `/token/bsc` `/token/robinhood`；钱包追踪禁整卡 textContent；Genius loading 进热通道
 - `0.8.221`：复查 Debot — host-fee 视口对 Genius pending 画 ⏳；行卡几何收全部 `/token/bsc`（随机尾号）；侧栏去掉易误伤战壕的宽卡几何
 - `0.8.222`：Debot 列表过滤补齐 — K 线左侧「新创建」也能 DOM hide；搜索弹层滤 Genius
 - `0.8.223`：点进非税币 K 线卡死 — `scrapeLaunchpad` 禁止再调 `extractTokenFromUrl`（递归打满主线程）
 - `0.8.224`：Mutation 热路径不再刮 launchpad；Debot 顶栏禁止 body 全量叶扫；战壕列种子禁整列 textContent
 - `0.8.225`：许可证/徽章 API 改 `https://taxinfo.tech-melon.top`；弹窗区分密钥无效/网络拦截；粘贴 TG 整段也能抽出 12 位密钥；`license_invalid` 短重试
 - `0.8.226`：`taxinfo` 连不上回退 `workers.dev`；验证失败带错误码，避免都显示成「检查密钥或网络」
 - `0.8.227`：Genius 金库 — GMGN `s_tal.is_vault`+`marketing` 不再画 👨‍🍳；未 `/modes` 结算前不 skip
 - `0.8.228`：Genius 对齐 Flap — host-fee 拆 `marketing_recipients`（金库 50%/Dev 12.5%/平台不进徽章）；齐套 skip `/modes`
 - `0.8.229`：K 线降载 — `replaceState` 同路由不 postMessage；PumpSub 无 href 仍观察列根；侧栏门禁去掉 getBoundingClientRect
 - `0.8.230`：底栏抽屉禁徽章 — `AttachContainer`/`CustomRndView`（收藏/追踪/持仓/社媒/热门/盈亏/信号/喊单）；收藏不再要求「币种/交易数」表头
 - `0.8.231`：底池/分红色曾覆盖类型底色（眼花，0.8.232 撤回底纹）
 - `0.8.232`：着色只改左右文字；底纹/默认边框仍跟 💎/👨‍🍳；`BNCB↔BNB`、`QQQB↔QQQ` 匹配保留
 - `0.8.233`：Flap 空 unknown 负缓存不得盖 GMGN host-fee 🔥（EMBERCAT `burn_rate=1`）
 - `0.8.234`：空 unknown 先按 400/1200/2800ms 重试 3 次，仍空再进负缓存
 - `0.8.235`：BNB 着色不再误伤 BNCB；Genius `GENIUS` 规则可命中徽章上的 `GENI`
 - `0.8.236`：`flap_stocks` 双成分篮子不被 Helper 空篮子 🎁 盖掉（小浣熊 `📈FXIO&SPCX`）
 - `0.8.237`：底池/箭头展示名拉丁最多 6 字（`GENIUS` 不再截成 `GENI`）
 - `0.8.238`：Robinhood 迟到分红可纠正首帧厨师（再扫窗 4s→12s；JSON 禁止厨师盖分红）
 - `0.8.239`：复制即搜等 `writeText` 成功后再开搜索（点 symbol 不再复制失败）
 - `0.8.240`：Genius.fun 尾号 `6666` 当税币（K 线顶栏不再 `🪙WETH | ❓️未`）
 - `0.8.241`：Genius 仍按 GMGN `launchpad=geniusfun` 认卡（6666 只是快路径）；s_tal 齐套 skip `/modes`
 - `0.8.242`：Genius 底池跟 `qa`（GENIUS/AMCB/GMEB）；非 BNCB 地址禁止默认 `BNCB`
 - `0.8.243`：Genius 链上 unknown 不得挡住 GMGN `token_fee_info`；AMCB 写入报价表；K 线顶栏扫 header
 - `0.8.244`：自分红（`dividend_token=CA`）禁止用底池 quote 画 `💎→BNCB`（人生好物）
 - `0.8.245`：自分红用发射名；丢掉 `dividend_symbol=底池` 脏缓存；K 线顶栏刮「人生好物」
 - `0.8.246`：Genius 已迁 Pancake（明确 BNB）画 `🪙BNB`，曲线 WBNB 仍 BNCB；徽章走多段（含 🔥12.5%），默认 BNCB 不再 skip `/modes`
 - `0.8.247`：混选 HOOD 时 `quotes.json` 的 `0x0=WETH` 不得覆盖 BSC `0x0=BNB`（GENGO / Flap 7777 误画 WETH）
 - `0.8.248`：Genius 主文案恢复「主要占用是谁就显示谁」：`🪙BNB | 👨‍🍳→BNB`，`🎁50%👨‍🍳12.5%🔥12.5%` 只在 tooltip
 - `0.8.249`：js-mcp 全面体检 — 战壕选 HOOD 后 BSC Genius K 线顶栏被 pons-skip 挡掉（Genius 不进 pons-skip、URL 自身 BSC token 不当 RH）；Debot `*_pct` 按百分比（1% 厨师不再变 100%）；尾号 6666 但宿主 launchpad≠geniusfun 不画；分红=底池时箭头与底池同名（AMZNB/XAUT0→AMZN/XAUT）；`PAGE_HOOK_VER` 三处对齐 204，不再每页重复注入 page-hook。后端同步：Genius v2 factory、Four/Genius/Flap 底池 symbol 先进缓存再拼 label（`🎓50%→GMEB`、`💎90%→SPCXB`）
 - `0.8.250`：`fee-core.js` 共享纯逻辑（平台注册表 + 单位换算/纯金库/篮子/尾号规则/复用状态机），`tests/` 17 项样本+结构守护，打包前必跑；平台只在 page-hook 判定，content 以 `entry.platform` 为准；金库屏蔽「纯金库不屏蔽」选项（`keepPureTaxVault`）；Long.xyz 预留（GMGN 带 `tax_allocation` 才画，点击 app.long.xyz）；厨师/慈善/回流箭头与底池同名（`💛→MRNAB`→`💛→MRNA`）；bootstrap 发金库 prefs 不再丢 `hideGenius`
 - `0.8.251`：资金接收白名单同时认 `marketing_recipients` / Dev / founder。host-fee 与 `/modes` 的 hide-addrs 不再绕过白名单；`hideAddrSet` 在有完整税字段时按当前名单重判，名单变化清空集合。尾号与金库不豁免
 - `0.8.252`：资金接收白名单每条地址可写备注（`allow[].note`，最多 32 字）。备注只给自己看，不参与匹配；只改备注不推页面、不清 `hideAddrSet`
 - `0.9.41`：Debot 对齐 GMGN（复制即搜打开新版顶栏搜索、覆盖 CA 样式、文章重点样式只扫推文、K 线「✦创建」）；修 GMGN「✦创建」不动（K 线改拉 `token_full_info`，创建时间字段是 `create_timestamp`）、GMGN 英文推文重点词看不清（CSS `!important` 少分号）。`HOOK_VER` 297
 - `0.9.25`：GMGN 战壕改推 `tax_allocation_v2`（`s_txa`，`token_feature_v2:true`，不再带 `s_tal`），资金接收屏蔽失效。fee-core `gmgnTalV2ToV1` / `gmgnPickTal` / `gmgnHasTal` 照 GMGN `OL()` 转回 v1，对以后的 `vN` 取最大版本，page-hook / content 不再直接读 `s_tal` / `tax_allocation`（测试守护）。战壕扫卡：修 `isGmgnTrenchMisplacedBadge` 每轮误判重挂、常态扫描 12ms 切片、新卡 / host-fee 补画挪到帧后合并、徽章补画共享 rAF 队列每帧 6ms。`CORE_VER` 15，`HOOK_VER` 291
 - `0.9.24`：GMGN 搜索行只认站内代币链接（`isGmgnSiteTokenLink`：相对 `/bsc/token/…` 或 `gmgn.ai`）。官网填 `dex.coinmarketcap.com/token/bsc/<CA>` 时不再被 Debot 路由选择器当成一张卡、在官网图标旁多画一枚
 - `0.9.23`：GMGN 钱包详情弹窗禁徽章（`isGmgnWalletModalNode`：`[data-testid="page-modal-wallet-content"]`，行级兜底 `recent-pnl-watch-star`；`computeBadgeMountForbidden` 与 `collectOpenDialogRoots` 最先判断）。搜索弹层挂载兜底：先找到短地址再动徽章，全部失败时 `feeOverlayPos="inline"` 走普通排版。搜索框徽章位置可选 L（默认）/ MC / V 上方（`flapFeeInfo.searchBadgePos.v1`，`placeGmgnOverlayBadgeAboveHead`，选的列没有时退回 L）
 - `0.9.21`：开屏蔽后 GMGN 快捷键空格暂停被打断。GMGN 列 store 严格校验 patch（removals / updates / observations / order 只能引用宿主 map，additions 不能重复，order 必须是完整排列），不过就 `requestFull`，full 重建无视暂停。`filterNcColumnV2InPlace` 每帧走 `ncV2SanitizePatchForHost`，按上一帧 `ncV2.hostIds` 重写整帧；旧逻辑透传 Worker 对被藏卡的 removals，被藏卡一离开就触发 full。`HOOK_VER` / `PAGE_HOOK_VER` 289
 - `0.9.20`：新创建重复代号排序改成固定元组（秒级 `created`，缺则首见时间 → 本页登记顺序 `seq` → 地址），不再用视口 top；每轮先登记列里靠下的卡。page-hook 全量帧（`index`）补发代号 + 创建时间（`queueCardMarkSymbolCreated`，不做 Dev 核对），fiber 路径从卡片往下找 `props.createdTimestamp`（`scrapeGmgnCardSymbolCreated`，v2 祖先 `props.data` 只剩 11 个字段）。`HOOK_VER` / `PAGE_HOOK_VER` 288
 - `0.9.19`：展示名一律按代币实际字符显示，最多 6 字，保留大小写（`KSTRB` 不再剥成 `KSTR`，`xTENCENT` → `xTENCE`，`XAUt0` 不再剥版本号）。只去空格 / 标点；`WBNB→BNB`，原生 / 稳定币报价（BNB/USDT/USD1/BTCB/ETH…）统一大写；保留旧缓存残名 `FXIO→FXION`，去掉 `NVDAON→NVDA`。比较两个符号改用 `Core.sameSymbol` / `symbolKey`（不分大小写），`basketSymbolMatchesDom` 仍认旧缓存剥过 B 的名；GMGN `/quotes/*.png` 文件名没有大小写，走 `compactStemSymbol` 大写。服务端 `compact_display_symbol` / `resolve_token_symbol` 同规则（不再 `.upper()`）。自定义颜色规则键大写匹配，旧规则（存的是剥过 B / 版本号的名）仍能命中。旧缓存（KV / SQLite / 本地 30 天）里已大写的名要等重查后才显示大小写。`CORE_VER` 13
 - `0.9.18`：`paintListCardFromCacheFast` 遇链上空 unknown（`isEmptyUnknownEntry`）：`tokenNeedsModesFetch` 为假（新鲜 / 退避中）直接 `renderMode` 画 `❓️未`；为真则画 ⏳ 后立刻 `queueToken`。修复卡片重新挂载（市值筛选 / 即将打满进出）后 ⏳ 卡 27–56s、期间不发请求
 - `0.9.17`：GMGN 搜索快路径（`searchOverlayHostReady`）保留不变，金库 / 缺字段仍走 `/modes`。「深色背景」实心底改成按类型着色的不透明底：`--flap-solid-tint` 以 22% 混进 `#0d1110`（`color-mix`，先写纯 `#0d1110` 兜底），开「边框颜色一起变更」时跟 `--flap-border-fg`；浅色主题不变。`--basket` / `--has-count` 只给 `is_vault` 且（`is_stocks_vault` 或 `isTrustedStockVault`）的币，直接分红 `💎→FXION` 不再染青色。搜索徽章从 MC 上方改到「L」上方（`placeGmgnOverlayBadgeAboveL`，`data-fee-overlay-pos="l-head"`）：整行直接子节点、按「L」文字左边 / 顶边绝对定位，正常 18px 高（去掉 mc-head 的 16px 压缩），超出行右边时整体左移；找不到「L」退回短地址行
 - `0.9.16`：识别规则补上「launchpad 有则须对应平台」（`suffixLaunchpadMismatch`，见 4.1；CORE_VER 12、HOOK_VER 286）。GMGN 搜索弹层先用宿主数据：`search_v4` 的 coin 带 `tax_allocation`（与战壕 s_tal 同口径），`searchOverlayHostReady`（`source_host=gmgn` 且 `hostFeeCanSkipModes`、Genius 不缺收款人）为真就直接画、不打 `/modes`；没有 `tax_allocation`、金库、缺分红币 / 底池名时照旧 `/modes`。Debot 搜索仍只认 `/modes`。位置：`canUseTrenchAbsoluteCoords` 对 GMGN `role=dialog` 内的卡不用战壕坐标；弹层里的挂点统一是整行 TokenItem（不挂行内「头像+名称」块）；徽章放 MC 列上方、与 MC 左对齐（`placeGmgnOverlayBadgeAboveMc`，`data-fee-overlay-pos="mc-head"`，16px 高）。没有 MC 列时退回短地址行：地址行右侧图标只在名称列里找，盖到 MC/ATH、V/Fees 文字时下移（`gmgnOverlayBadgeFreeTop`），⏳ 变正式文案后按新宽度重排（`data-fee-overlay-w`）。0.8.243 的 L/H 上方（`liquidity-head`）只剩约 184px 宽，长徽章压买入按钮 / 被裁，不再用
 - `0.9.15`：`queryModes` 等 `licensePrefsReady`（storage 授权 key 读完，最多 2.5s）再发，避免首批无 key 被 WAF 拦；完整包 `clip-article.js` 的 GMGN 推文根改认 `div.whitespace-pre-line.break-words.overflow-wrap.cursor-text`（sentry 属性已没了）
 - `0.9.14`：Debot 轮转候选里卡内小链接（头像 / 底池币图标）归到所在整卡 `a[href*=/token/]`（`isDebotTrenchRowCard`），一卡一个名额；`roundRobinLastTruncated` 为真时 Debot 稳定扫描 400ms 后补扫一轮
 - `0.9.13`：`API_BASES` / `LICENSE_API_BASES` 只剩主域名，manifest 去掉 workers.dev host 权限；Worker `workers_dev: false`；主域名 WAF `flap_block_nokey_modes`（只管 `/modes`，登录 / 换绑不拦）
 - `0.9.12`：`/modes`、`/license/verify` 改 CORS 简单请求（`text/plain`，无自定义头，key / 设备 id 放 body `license_key` / `device_id`，有 key 时 `?lic=1`），省掉每次 OPTIONS 预检；Worker `extractClientLicenseKey(request, body)` / `extractDeviceId(request, body)` 头优先、body 兜底。`isGmgnTokenTrenchSidebarEl` 兜底认 `[data-trenches-token-page]`
 - `0.9.11`（并入 0.9.12）：GMGN 新构建去掉了全部 `data-sentry-*` 属性。`GMGN_FIXED_TRENCH_ROOT_SELECTOR` 加 `[data-testid="trenchesNewCreations|trenchesCompleting|trenchesCompleted"]`，卡片用 `GMGN_TOKEN_ITEM_SELECTOR`（content）/ `GMGN_TOKEN_ITEM_SEL`（page-hook）= sentry `TokenItem.tsx` 或 `[data-testid="trench-token-card"]`。卡片属性 `data-trenches-token-address` / `data-trenches-token-page` 也可用。新增 GMGN 选择器优先用 `data-testid`，sentry 属性随构建可能消失
 - `0.9.10`：刷新后徽章及时出。宿主占位不再遮住 chrome.storage 里的链上结果（`applyHostFeeEntries` 先 `resolveEntry`，读完缓存后 `reconcileHostPlaceholdersWithPersistent` 换回）；主批 Genius / Flap 轮流（`lastMainBatchKind`、`pickGeniusForMainBatch`），主批在发 Genius 时热通道不限视口发 Flap/Four；宿主半截徽章（有分配、无底池名、还要 `/modes`）画 ⏳（`hostPartialAwaitingModes`）；`/license/verify` 429/5xx/403/读 KV 失败不再当拒绝（`scheduleLicenseReverify` 5s/15s/60s/5min）。展示名：服务端 `compact_display_symbol` 截 4 字 → 与插件同规则（剥 Flap 尾缀 B，最多 6 字）；`STOCK_CHIP_ALIASES` 去掉 `FXION→FXIO`，旧缓存 `FXIO` 还原成 `FXION`。`CORE_VER` 11
 - `0.9.9`：`/modes` body 带 `client_ver`（`EXTENSION_VERSION` = manifest 版本）。Worker 急停 / 降频按 `below_ver` 只管老版本，新版本不受限。page-hook / fee-core 未改
 - `0.9.8`：GMGN 滚动中缓存补画 `gmgnScrollFastPaint`（`noteGmgnScrollActivity` 里 rAF 调度，140ms 一轮、≤8 张、≤4ms；按 `data-trenches-token-address` 取 CA，先查 `modeCache` / `persistentCache`，无缓存不碰 DOM，不发请求；已挂 ⏳ 且缓存仍待定 `isCacheEntryStillLoading` 跳过）。服务端限流客户端：`noteServerClientConfig`（200 回包 `client`，没带即恢复默认）、`noteServerPause`（429 / 503 `service_paused`，`Retry-After` 或 `retry_after_sec`，5s–1h）、`serverThrottleWaitMs`（暂停 + `min_interval_ms`），`flushTokenBatch` 到点重排（暂停到期加 0–2s 抖动）、`flushHotLane` 让路；`max_batch` 压单批；状态存 `flapFeeInfo.serverThrottle.v1`，跨标签页 `pauseUntil` 取大，超过「现在 + 1h」视为时钟回拨作废。Worker 见 2.3「插件限流」。page-hook / fee-core 未改
 - `0.9.7`：GMGN `columns-fields-v2` 影子（`ncV2`：full / patch 合并、`filterNcColumnV2InPlace`、重写 `order`）；SharedWorker 运行中降级主线程（`trs_ws` 出现即 `noteGmgnTransport("main-thread-ws")` 并装主线程钩子）；`data-flap-gmgn-sw-unbound` 诊断。`HOOK_VER` / `PAGE_HOOK_VER` 284
  - `0.9.6`：Genius v3（`GeniusConfigurableFactory` `0x52609d5d…ab67`）。后端 `GENIUS_FACTORIES` 加 v3，GeniusSnap 22 字（v3 走 `policyOf`），`_build_genius_v3_alloc` 按占总税 bps 出 💎/👨‍🍳/🎁/🔥/💧，平台 + integrator 进 `platform_bps`；创作者税 0 回带税 unknown 当定案。插件 `buildFeeLabel` Genius 分支加 💎/💧，`geniusPlatformOnly` 只画底池并挡宿主全 0 占位，tooltip 平台行按 1 − 其它份额。Worker、page-hook、fee-core 未改
 - `0.9.5`：弹窗「按税收去向屏蔽」合并两区（`flowHide`）。弹窗层换算：`taxRecv.enabled = master && chef`，`vault.enabled = master && 任一金库项`；税收金库三选一 none / mixed（= hideTaxVault + keepPureTaxVault）/ all（= hideTaxVault）。新 key `flapFeeInfo.filterUi.v1` = `{ set, master, chef }`（只给弹窗用）；`set=false` 时按旧设置推导（`deriveFilterUi`）。`scheduleSaveFlow` 一次写三份 key。页面与 page-hook 不变
 - `0.9.4`：宿主事实统一缓存 `hostFacts.v1`（`rememberFlapPlatformCut(token, bps, known)` / `rememberVaultToWallet`）。page-hook 条目带 `flap_cut_known`（剔过平台 / 带收款方 / HTTP 有 `dev_fee`），`vault_to_wallet` 三态（true / false / null=这包没带）；只有确定结果回写。`HOOK_VER` / `PAGE_HOOK_VER` 283
 - `0.9.3`：金库屏蔽 `hideVaultToWallet`（「🎁 其实给钱包」）。只对 🎁 税收金库卡生效：page-hook `gmgnTokenHide` 要求 `gmgnVaultKind=tax` 且 `gmgnVaultPaysWallet(tal, addr)`（`s_tal.vault_factory` → `Core.isSplitVaultFactory`，内置 `0xfab75dc7…52345f` + GMGN localStorage `flap_vault_factory_names_v1` 里 en=Split Vault；按 CA 记住）；host-fee 条目带 `vault_to_wallet`，content `vaultToWalletAddrSet` 做 DOM / 搜索框屏蔽，同样要求徽章是 🎁。独立于 `hideTaxVault`。**徽章不得按代币发 HTTP**（只用宿主推送 / 被动 XHR + `/modes` 批量）；唯一例外是悬浮窗 `probeFlapPlatformCut`：仅悬浮且无份额时问一次 `token_fee_info`，结果存 `chrome.storage` `flapFeeInfo.hostFacts.v1`（有份额 7 天 / 没有 6 小时 / 失败 2 分钟 / 429 全局 60 秒 / 请求中去重）。`deferTokenRetry` 回到「有缓存条目就不退避」；Genius 空 unknown 不进 `UNKNOWN_COOLDOWN_*`。`CORE_VER` 10，`HOOK_VER` / `PAGE_HOOK_VER` 282
 - `0.9.2`：`/modes` 请求风暴修复。空 unknown 快速重试（`UNKNOWN_RETRY_DELAYS_MS`）用完后进入 `UNKNOWN_COOLDOWN_*` 退避（1→10min），`tokenNeedsModesFetch` 先查 `unknownCooldownActive`；`hostFeeEntryShouldApply` 不让「无分配的宿主占位」盖链上空 unknown（Genius 例外）；`deferTokenRetry` 对宿主占位也记退避。插件 `/modes` 带 `tax_hints`（`hostTaxHintByToken`），Worker `staleNegativeByHint` / 后端 `_stale_negative_by_hint`：空 unknown 且宿主有税、缓存 ≥120s → 当 miss，Worker 转发 `recheck` 给后端；后端 recheck 批次跳过 5s 响应缓存（`_recheck_pending`）
 - `0.9.1`：内盘 Flap 悬浮窗补平台 10%。`newCreations` 推送不带收款方 → 悬浮时按需 `token_fee_info`（`probeFlapPlatformCut`，10min/枚）；tooltip `segments` 在 `showFeeTooltip` 里按最新 `flapPlatformCutByToken` 重算
 - `0.9.0`：GMGN Flap 平台抽成兼容。s_tal 的 `marketing_recipients` 有 Flap Platform（`0x8a08…ab0e`）时，`gmgnTal()` 经 `Core.stripFlapPlatformTal` 剔除平台并按链上口径放大，徽章不再出 `👨‍🍳10%`、资金接收不再误藏；悬浮窗按总税单列「🦋 Flap 平台」（content `flapPlatformCutByToken`）。HTTP 字符串 / WSS 数字都认，WSS 半包按同 CA 已见份额兜底。`CORE_VER` 9，`HOOK_VER` / `PAGE_HOOK_VER` 281
 - `0.8.323`：Genius 区分 Dev 拿不拿税。GeniusSnap 每枚 9 字（+曲线 `deployer()` 创作者收款人、代币 `deployer()` 发币人）；`/modes` 加 `creator_recv` / `creator_recv_kind`，归平台时 `market_bps`=0、`platform_bps`=3750。主文案链上确认 Dev 有份才在 🎁 旁并排 👨‍🍳（`🎁👨‍🍳→GENI`），宿主数据不补。Genius 宿主齐套仍照画，但再打一次 `/modes` 拿收款人（`geniusHostNeedsRecv`，回过包即停）。旧缓存三层都回源。`CORE_VER` 8
 - `0.8.322`：Flap 命名基金收款 — giggle fund `0xc7f501…f4a4` 的 market 份额画 🎓，Binance Charity `0x8b99f3…517d` 画 💛（js-mcp：BOSS `0x21f8…7777` 与 `0x9461…7777` 都是 100% marketBps，v1 `marketingWallet` = v2 `vaultInfo.addr`，`isVault=false`；GMGN `giggle_charity=1`）。CZ `0x28816c…9307` 仍是 👨‍🍳。旧缓存 `market_bps>0` 且慈善段为 0 当 miss。资金接收不按这两只基金地址屏蔽。`CORE_VER` 7，`HOOK_VER` / `PAGE_HOOK_VER` 280
 - `0.8.321`：降载 — `<html>` 传输标记值不变不写（js-mcp：Debot `data-flap-debot-transport` 每条推送重写，约 50 次/秒叫醒整页 MutationObserver）；`dev_created_tokens` 成功缓存 10min；`card-mark-meta` 同签名 30s 内不重发；content `hide-addrs` 已发地址不重发（`pageHookHideSent`，推送资金接收设置时清空）。`HOOK_VER` / `PAGE_HOOK_VER` 279
 - `0.8.320`：`dev_created_tokens` 429 全局退避（60s 起翻倍，上限 10min）；失败 3 次缓存 10min（旧 15s 缓存被卡片刷新反复重排，js-mcp 4 分钟 52 次）。GMGN 按 IP 限流会连带 `token_mcap_candles`（K 线）失败。图表按钮 800ms 防连点（js-mcp：每次 `setResolution` GMGN 重拉 6 个接口）。粗周期创建窗一屏至少 40 根。`HOOK_VER` / `PAGE_HOOK_VER` 278
 - `0.8.319`：创建跳转只发一次请求。`gmgnCreationResolution` 按 `(now - creation) / 周期秒数 ≤ 9000` 选最细档（`GMGN_ONE_REQUEST_BARS`），不再按开盘年龄。js-mcp 实测：GMGN `getBars` 单次上限 9991 根；SUMMER 15 分钟整段 1 次 5591 根 1.1s；只取创建后 2 小时 0.17s。TradingView 只会往左取数，没有往右补中间缺口的入口，「只加载创建附近 + 当前、中间拖到再取」做不到（0.8.286–0.8.316 已证）；要细周期只能自己用 `resetData` 做窗口模式（未做）。`HOOK_VER` / `PAGE_HOOK_VER` 277
 - `0.8.318`：创建跳转分段往左翻（每次 ≤6000 根）。GMGN `getBars` 一次最多约 1 万根，`setVisibleTimeRange` 一次要满缺口会被截断，接着问截断点之前得到 `noData`，序列从此不再往前取（js-mcp：SUMMER `0xeeb3…7777` 1 分钟 cb=98566 只回 9991 根，停在 08-30 而非 08-01）。升档按整段 ≤约 3 万根：20 天 1m / 100 天 5m / 300 天 15m / 600 天 30m / 更久 60。`HOOK_VER` / `PAGE_HOOK_VER` 276
 - `0.8.317`：K 线创建跳转重写。只换周期（按币龄下限抬档）、调 `setVisibleTimeRange` 让图表自己往左翻到创建时刻，再按根数 `zoomToBarsRange` 一次；不包 `getBars`、不 `bars.merge/remove`、不 `setBaseIndex`，去掉钉视口/空洞限位/隔段吸附/往后补页。0.8.286–0.8.316 把第一次取数改成创建窗，序列右端落在过去：实时柱被写进中间、终点卡住右拖、补页和吸附互相拽视口（js-mcp：`0x315c…7777` 卡在 131 分钟缺口，`0xfe0b…7777` 终点钉在第 8 根、每秒补一页 5 小时）。「↩当前」只恢复周期、柱距和视口。`HOOK_VER` / `PAGE_HOOK_VER` 275
 - `0.8.285`：「↩当前」不再借 1 小时/4 小时。周期不同直接切回；相同则拉回保存的时间窗。整段寿命不超过 9000 根时一次拉全。`HOOK_VER` / `PAGE_HOOK_VER` 233
 - `0.8.284`：创建跳转不再先用粗周期扫整段寿命。`gmgnSeekChart` 在目标周期序列出现后立刻 `modifySeries` 拉开盘窗口，左沿到达即停，不再等创建时间之前的空档探测。`HOOK_VER` / `PAGE_HOOK_VER` 232
 - `0.8.283`：创建跳转的自动升档停在能看清开盘的周期。6 小时内 1 秒，36 小时内最细 15 秒，3 天内最细 30 秒，90 天内最细 1 分钟，更久最细 5 分钟。用户已在 5 分钟或更粗则不动。请求窗口最多约 2400 根，视口最多约 480 根，不再把 40 天铺满一屏。`HOOK_VER` / `PAGE_HOOK_VER` 231
 - `0.8.282`：创建跳转不再 `gmgnTrimSeriesGap`，也不再包 `getBars`。GMGN 原生往左翻在 SpaceXSI（约 5.3 天）上：1 秒翻到 4.9 小时仍连续，15 秒翻到 32 小时仍连续，30 秒 8738 根翻到开盘，最大缺口 56 分钟是没成交。`HOOK_VER` / `PAGE_HOOK_VER` 230
 - `0.8.281`：创建跳转若 `age / 周期秒数 > 9000`，落到 `15S/30S/1/5/15/60/240/1D` 里还能一次覆盖开盘到现在的最细档，避免 1 秒片段后接实时尾巴形成多天空洞。落地请求根数提高到能盖住币龄（上限 1 万）。`HOOK_VER` / `PAGE_HOOK_VER` 229
 - `0.8.280`：✦创建每次点击都重新量当前周期和底部间隔。同一周期来回切换后不再沿用第一次进入时的 `axisStep` / `axisFit`。只有视口仍在本次创建窗且周期未变时，↩当前才保留更早的快照。用户中途改周期会清掉创建窗标记。`HOOK_VER` / `PAGE_HOOK_VER` 228
 - `0.8.279`：创建跳转的底部间隔改为分组平均（每 4 个标签一组，再加 4 段），不再把相邻差收成 1 分钟。柱距 = 标签像素间距 × K 线秒数 / 平均间隔。1 秒图因此不会被 16px 缩成每秒一格。超过 30 天且细于 15 秒时，在 15 秒、30 秒、1 分钟、5 分钟里选还能放下同一间隔的最细档。`HOOK_VER` / `PAGE_HOOK_VER` 227
 - `0.8.278`：底部刻度只使用图表能稳住的档。15 秒连续 K 线：柱距 16 为整 1 分钟，柱距 5 为整 5 分钟；30 秒柱距 8 为整 5 分钟。2 分钟会在 2 分钟和 3 分钟之间晃，不作为目标。超过 30 天且细于 15 秒时，刻度 ≤1 分钟用 `15S`，更粗用 `30S`。弹窗只留跟随当前、15 秒、30 秒、1 分钟、5 分钟、1 小时、4 小时、1 日。`HOOK_VER` / `PAGE_HOOK_VER` 226
 - `0.8.275`：创建窗沿用用户当前柱距。币龄 ≥30 天且周期小于 15 秒时，创建位置用 `15S`，`↩当前` 仍回原周期。`gmgnTrimSeriesGap` 剪掉超过 6 小时的实时尾部，落地多预取一段（15 秒及以上 4000 根）。用户中途改周期则 `gmgnLoadRecentWindow`，不再把创建跨度套到新周期上。`HOOK_VER` / `PAGE_HOOK_VER` 223
 - `0.8.273`：创建窗落地后 400/1200/2500/4500ms 再摆一次视口，避免数据到达把画面拽回现在。图表里出现 pointerdown、wheel、touchstart、keydown 就取消后续摆正。「↩当前」的补摆同样停。`HOOK_VER` / `PAGE_HOOK_VER` 221
 - `0.8.272`：「跟随当前」用点击时的 `getResolution()`，不再用上一次 `gmgnChartViewMemory`。用户换周期后再点「✦创建」，落点跟着新周期；这份新画面也是「↩当前」的恢复点。跳转未完成时忽略连点，避免把临时 4 小时记成原周期。`HOOK_VER` / `PAGE_HOOK_VER` 220
 - `0.8.271`：创建跳转等粗周期的左沿真正到 `creation_timestamp` 附近，再 `setResolution` 回目标档，并用 `modifySeries` 把该档窗口放在创建时刻。不再把换档的第一次默认 `getBars` 当成完成。同档「↩当前」先借 1 小时再切回，避免序列粘在开盘。`HOOK_VER` / `PAGE_HOOK_VER` 219
 - `0.8.270`：创建跳转不再 `stop` 序列。活着的序列只改 `getBars` 窗口；`stop/start` 会停在非 Active，下一次 `setResolution` 把图停空。指定档从渡船第一根往右取。`HOOK_VER` / `PAGE_HOOK_VER` 218。实测仍会在数据落地前切走并回到最近画面，以 0.8.271 为准
 - `0.8.269`：指定档创建跳转不再停空。渡船没到 `creation_timestamp` 附近不落地；探针只盖住渡船那一桶，不把 5 分钟拉成可见根数那么宽的「现在」。加载中不 `stop`。失败则回到目标档的普通画面。`HOOK_VER` / `PAGE_HOOK_VER` 217
 - `0.8.268`：GMGN「✦创建」最终停在目标周期的创建 K 线。目标默认是点击时的周期；弹窗 `flapFeeInfo.chartJump.v1` 默认开，也可指定 1s/3s/5s/15s/30s/1m/3m/5m/15m/30m/1H/4H/12H/1D。币龄超过该档约 9000 根时，先借更粗周期找到第一根，再重开目标档并把第一次 `getBars` 的右沿指到那段。关掉开关会拆掉按钮。`HOOK_VER` / `PAGE_HOOK_VER` 216
 - `0.8.267`：GMGN 图表按钮记住跳之前的分辨率、barSpacing 和可见时间。换周期后数据到达会改视口，所以「↩当前」在 K 线就绪后连放三次画面。地址不再只认 `0x`，Solana / Tron / 各 EVM 链的 `/token/` 都能跳。按钮改成插件胶囊（琥珀 ✦创建、绿色 ↩当前），不再抄 GMGN 工具条。`HOOK_VER` / `PAGE_HOOK_VER` 215
 - `0.8.266`：GMGN「创建」不再固定切 1 分钟。图表大约只回 1 万根，按币龄选能盖住 `creation_timestamp` 的最细周期（约一年用 `60`，几小时用 `5S`/`1`，40 分钟内保持当前周期并看到现在）。换周期须等 K 线加载完再移动视口，避免空图。视口 8 秒内到不了创建则再粗一档，最多两次。「当前」等原周期加载完再 `scrollToRealtime`。`HOOK_VER` / `PAGE_HOOK_VER` 214
 - `0.8.265`：GMGN K 线底部「创建 / 当前」。创建时间取 `mutil_window_token_info.creation_timestamp`。币龄超过 20 分钟先切 1 分钟再 `setVisibleTimeRange` 到创建后约 40 分钟（1 秒图历史不够）。「当前」恢复原周期并 `scrollToRealtime`。`HOOK_VER` / `PAGE_HOOK_VER` 213
 - `0.8.264`：完整包剪切板。裸 EVM 不靠尾号定链，`7777` / `8888` / `ffff` 都走现有 `search_v3`。链接里已写链、Solana、钱包拒绝、搜索失败不开 K 线都不变。徽章扫描与 `/modes` 尾号规则不改
 - `0.8.263`：GMGN 发币次数。inner=1 且已开盘（`created = inner + open`，open≤40）时先画 open，再按 chain+creator 缓存请求 `dev_created_tokens`，用 `inner_count+open_count`。HIPPO/MINT ×2→1，PONS100 ×3→2。SPEEDRUN（inner≥2）、LUMPY（inner=0）、纯内盘、大户、Debot `created_count` 不改。`CORE_VER` 6，`HOOK_VER` / `PAGE_HOOK_VER` 212
 - `0.8.262`：Debot 搜索第一条不再吃战壕绝对坐标。对话框内的卡禁止坐标模式；挂点改为结果行本身，短地址右侧。
 - `0.8.261`：搜索弹层徽章挂在短地址行右侧，父级是结果行而不是 overflow 名称列。GMGN 不再把战壕绝对坐标套到 72px 搜索行上（往下滚徽章被裁没）。Debot 标题行不再把 `🦋…→…` 裁成半截。
 - `0.8.260`：Debot brew K 线（NOEL `0x673a66dc…b76666`）顶栏从小链接 fiber 读 `launchpad=brew` + `address`，无分配只画 `🪙BNB`，不再当 Genius 打 `/modes` 变成 `🪙BNB \| ❓️未`。已画出的 ⏳/❓️未 会被底池徽章换掉。搜索弹层认 `/api/market/search`（`tokenAddress`）与 `hot_token`（`address`），Debot 行用 `launchpad_extra` 写 `recv_addrs`；白名单开着按地址放行，没地址按 👨‍🍳 百分比只藏约 70px 的结果行。`HOOK_VER` / `PAGE_HOOK_VER` 211
 - `0.8.259`：Debot 对齐。悬浮买卖税读 `meta.total_buy_tax`（卡片 Tax，含池子费）；`buy_tax_bps` 已是 bps，没有合计时再加 `buy_fee_bps`。K 线纤维放行 brew / 4444（NOEL 不再停在 ⏳）。4444 只画底池。brew 有 `*_pct` 才画分配，否则只画底池且不打 `/modes`。搜索里的 Debot 行走 `debotHostFeeFromRow`。`CORE_VER` 5，`HOOK_VER` / `PAGE_HOOK_VER` 210
 - `0.8.258`：完整包剪切板。后台先打 `search_v3`，brief 空包/403 和页内「空 brief=钱包」都不能挡住。longxyz 打开 Robinhood K 线。确认代币后不再创建左上角小窗，只激活已有窗口。选站、钱包不跳、失败重试不变
 - `0.8.257`：完整包剪切板。外部复制的前台判断改看页面焦点，不用 `windows.focused`。当前标签已是允许的站点仍在该站打开；否则切到已开目标站（默认 GMGN）并拉到前台。钱包 / 定链重试 / 去重不变
 - `0.8.256`：完整包剪切板。不在前台时读空开一次读窗；确认代币后才聚焦 GMGN。页内定链失败交给后台。失败 3 次后 15s 再试，不把剪切板记死
 - `0.8.255`：搜索弹层屏蔽。厨师行用搜索回包 `recv_addrs` 对白名单；没有地址时按 👨‍🍳 百分比先藏，命中白名单后再显示。🎁 只走金库开关。`hideAddrSet` 仍要求有收款地址
 - `0.8.254`：完整包剪切板。钱包地址 / 定链失败不再抢其它输入框焦点；同一段 GMGN 定链最多 3 次（2s / 20s），之后停住。确认钱包仍不打开 K 线
 - `0.8.253`：悬浮窗买卖税对齐 GMGN 合计税率（`total_buy_tax`，含池子费；宿主更高则保留）。战壕纤维、搜索和 K 线同一套。尾号 4444 只画底池（`🖐️`，不打 `/modes`）。brew 只用 GMGN 宿主数据，有 `s_tal` 再画分配，不打 `/modes`；无分配的后续包不盖已画出的分红。K 线先认 launchpad，裸 6666 未确认前不打 `/modes`，认出 brew 后丢掉 Genius 缓存。`CORE_VER` 4，`HOOK_VER` / `PAGE_HOOK_VER` 209
- 插件当前版本：见 `extension/manifest.json`（**0.9.25**，公开无剪切板）
- page-hook：`HOOK_VER` **291**；fee-core `CORE_VER` **15**（公开无 writeText 钩；完整包另注 `page-hook-clip.js`）；`content.js` / `tax-recv-bootstrap.js` 的 `PAGE_HOOK_VER` 必须相同（`tools/pack_extension.py` 会校验）
- 底池与分红着色：`flapFeeInfo.symbolStyle.v1` = `{ enabled, syncBorder, rules:[{id,match,label,color,enabled}] }`（最多 24；match 对展示名，label 可选如纳指；左右半边文字上色；`syncBorder` 默认关，开则边框跟代币色、底色仍跟 💎/👨‍🍳；同 ticker 分红复用底池规则；**BNB/ETH/USD* 底池且分红是别的代币时整枚跟分红色，分红未设色则回退底池色**。读时合并旧 `poolColor.v1` / `divColor.v1`）
- 定链缓存：`flapFeeInfo.clipJump.chainCache.v2` = `{ [ca]: { chain, kind:"token", at } }`（仅完整包；只存已确认代币）
- 缓存 key 升级：改持久化字段时 bump `flapFeeInfo.modeCache.vN`（当前 `v5`）
- 重查闸门：`flapFeeInfo.revalidate.v1` = `{ [ca]: { rt:[ms…], ack?:[宿主签名…], cs?:链上签名, at? } }`（`rt`=最近 7 天的 refresh 时间，≤3 个；`ack`/`cs`/`at`=重查后仍对不上的签名对，7 天；最多 1500 个币；多标签页写盘时合并）
- 宿主事实：`flapFeeInfo.hostFacts.v1` = `{ [ca]: { c?, ca?, n?, w?, wa? } }`（`c`=Flap 平台占总税 bps、`ca` 写入时间，7 天；`n`=确定没有平台份额的时间，6 小时；`w`=🎁 其实给钱包 1/0、`wa` 写入时间，7 天）。WSS 推送、被动 XHR、悬浮补查拿到**确定**结果都回写（值变立刻写，值不变 12h 刷新时间）；「新创建」推送不带收款方 / 不带 `vault_factory` 时不动缓存。徽章、悬浮窗、屏蔽先读这里。旧 key `flapPlatformCut.v1` 读后迁移删除  
- 显示偏好：`flapFeeInfo.displayPrefs.v1`（popup + content 共享；`hoverTip` 默认 `false`；`chainBsc`/`chainRh` 默认 `true`，关则不画该链 CA 徽章）  
- 徽章主题：`flapFeeInfo.badgeTheme.v1` = `dark`（默认）| `light`  
- 尾号屏蔽：`flapFeeInfo.suffixHide.v1` = `{ enabled, rules:[{id,suffix,enabled}] }`（最多 24 条 hex 1–12 位）
- 资金接收：`flapFeeInfo.taxRecvHide.v1` = `{ enabled, thresholdPct, hideGenius, allow:[{id,address,enabled,note?}] }`（`hideGenius` 默认 false；勾选后 Genius 👨‍🍳 按阈值挡，🎁 仍走金库开关。`note` 最多 32 字，只用于弹窗辨认，不参与匹配）
- 金库屏蔽：`flapFeeInfo.vaultHide.v1` = `{ enabled, hideTaxVault, hideStockVault, hideGenius, keepPureTaxVault, hideVaultToWallet }`（`hideVaultToWallet` 默认 false：徽章是 🎁 且 GMGN `s_tal.vault_factory` 是分配税收金库 / Split Vault（税直接转给钱包）时屏蔽，独立于 hideTaxVault）（`keepPureTaxVault` 默认 false；勾选后税收 **100% 进金库**（🎁→X，分红/销毁/回流/慈善全 0）的税收金库不屏蔽，🎁50%🔥50%、🎁96%💎4% 仍屏蔽；只作用于税收金库，不影响币股/Genius。page-hook `gmgnTalIsPureVault` / `debotExtraIsPureVault` / `hostFeeEntryIsPureVault`，content `keepPureTaxVault` 兜底 DOM）
- 弹窗过滤界面：`flapFeeInfo.filterUi.v1` = `{ set, master, chef }`（「按税收去向屏蔽」总开关与 👨‍🍳 那一项；页面不读，页面只看由它推导出的 `taxRecvHide.v1.enabled` / `vaultHide.v1.enabled`）
- 搜索框也屏蔽：`flapFeeInfo.searchHide.v1` = `{ enabled:false }`（默认关；开启后把已启用的资金接收/金库规则套到搜索弹层。厨师行优先用搜索回包的收款地址对白名单；没有地址时按 👨‍🍳 百分比藏行，地址命中白名单后再显示。🎁 只走金库开关）
- 搜索框徽章位置：`flapFeeInfo.searchBadgePos.v1` = `"l"`（默认，L 上方）| `"mc"` | `"v"`（MC / V 上方，徽章压成 16px 高）。只作用于 GMGN 搜索弹层；这一行没有选的列时退回 L，再退回短地址行。改设置后已画的徽章原地重排
- K 线创建跳转：`flapFeeInfo.chartJump.v1` = `{ enabled:true, interval:"follow" }`（默认开。`interval` 为 `follow` 或 `15S|30S|1|5|60|240|1D`。旧的 1 秒/3 秒/12 小时等读出来当跟随当前。content 写到 `data-flap-chart-jump`。只影响 GMGN 图表按钮，不刷新战壕）
- Dev 发币次数标记：`flapFeeInfo.devCountMark.v1` = `{ enabled, rules:[{id,op,min,color,enabled}] }`（`op` 为 `lt|lte|eq|gte|gt`，缺省按 `gte`；最多 12 条；默认关。GMGN 在 inner=1 且已开盘时按创作者核对 `dev_created_tokens`；Debot 仍用 `created_count`）
- 推特备注描边：`flapFeeInfo.twHandleMark.v1` = `{ enabled, rules:[{id,handle,note,color,enabled}] }`（最多 24 条 handle，备注如「何一」；默认关）
- 新创建重复代号：`flapFeeInfo.symbolDupMark.v1` = `{ enabled, waitDup:true, windowMin:5, color:"#facc15" }`（默认关；`waitDup` 默认开；session 计数 `symbolDupSeen.v2`，按 CA 合并；排序 `(created 秒 || 首见秒, seq, addr)`，0.9.20 起不用视口 top）
- 剪切板跳转：`flapFeeInfo.clipJump.v1` = `{ enabled:false, target:"gmgn"|"debot", sites:"both"|"gmgn"|"debot", activeTabOnly:true, reuseSiteTab:false, pageMarkCa:false, overrideHostCa:false }`（默认关；开启需确认 + `clipboardRead` 可选权限）
- 许可证（可选，默认免费）：`flapFeeInfo.license.v1` = `{ key:"" }`；有 key 时 content 带 `Authorization: Bearer`；Worker `REQUIRE_LICENSE`（`wrangler.jsonc` vars，现网 `"1"`；免费期设 `"0"`）；开启付费时设 `1` 并写入 KV `license:<key>` → `{ exp, plan:"flap", flap_perm?:1 }`；**发卡**：TG Bot `flap_fee` **0.01 BNB/月**（动态尾数 0.009501~0.010100）；详见 `ENABLE_FLAP_MONETIZATION.md`
- 复制即搜（仅完整包 / GMGN 或 Debot）：`flapFeeInfo.clipSearch.v1` = `{ enabled:false, minChars:2, maxChars:8, site:"gmgn"|"debot" }`（默认关；开启需确认 + `clipboardRead`；与跳转共用 `clipJump.seen.v1` 去重）
- 文章重点样式（仅完整包）：`flapFeeInfo.articleStyle.v1` = `{ enabled:false, theme:"dark"|"light", domains, nouns, skips, styles:{ noun|caps|ticker|quote: {enabled, fg, bg} } }`（默认关；`theme` 默认 `dark`；每种高亮可单独开关并改字体色/背景色）

---

## 11. 相关文档索引

| 文件 | 内容 |
|------|------|
| `README.md` | 用户安装与图标说明 |
| `ENABLE_FLAP_MONETIZATION.md` | **收费启用运行手册**（Agent 按步骤开 REQUIRE_LICENSE + KV 发卡） |
| `server/README.md` | 本地 API / 响应示例 |
| `server/deploy-hk0.md` | VPS 部署 |
| `cloudflare/README.md` | Worker secret / deploy |
| `tools/ctl.py` | 远端运维入口 |

---

*维护原则：架构变更（层、字段、域名、Helper）必须先改本文档对应章节，再改代码。*
