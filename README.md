# Multi-Source LRC21 Structure Scanner

这是从本机 cTrader scanner 独立复刻出的只读行情扫描器，可在 dashboard 中切换 `Bybit`、`Binance USDⓈ-M Futures` 与 `OKX USDT Perpetual`。原项目 `E:\ctradermcp\site` 不会被修改；本版本默认监听另一个端口 `8788`。

扫描逻辑：

- 日线和 `4H` 的 `LRC21` 必须同向，作为交易方向基准
- 分别扫描 `15m`、`1H` 的 `LRC21`（收盘价、窗口最高最低价标准化），不再使用 `LRC100`
- 机会周期的当前 `LRC21` 必须与日线及4H方向相反，且绝对角度必须大于 `20°`
- 最新已收盘的 LRC21 必须与上一根同向，且绝对角度严格缩小。只比较这两根。
- 以 LRC21 正负分段，零值结束当前段。空头要求最近负段最低价低于上一负段（LL），多头要求最近正段最高价高于上一正段（HH）。仅比较最近两段，首段或相等不入选。
- `15m` 机会还要求 `1H LRC21` 与日线、4H及交易方向一致；例如15m空头机会要求1H LRC21小于0
- 空头要求机会周期最新收盘价严格低于 LL 之前最近正段的最高价，HH、LH 均可。多头要求收盘价严格高于 HH 之前最近负段的最低价。
- 多头连接最近两个已结束负段的最低点，空头连接最近两个已结束正段的最高点。按极值时间延伸至最新已收盘 K 线，收盘价须在支撑线上或上方（多）或阻力线上或下方（空）。缺少两个已结束波段时排除。
- `15m`、`1H` 都可以产生机会；15m 需要 1H 同向确认，因此两类机会互斥
- 日线 LRC21 只作为内部方向过滤；dashboard会显示4H基准角度，但通知不展示日线数据
- 不使用 `EMA21`、`LRC6`、`LRC100`、近5根K线或低一级周期确认；15m只使用1H作上一级方向确认
- 扫描结果默认按机会周期从大到小排列
- 只使用已经收盘的 K 线，所有未收盘 K 线都会被过滤
- dashboard 不再绘制日线 K 线图，结果详情只保留筛选所需指标
- 数据来自 Bybit V5、Binance USDⓈ-M Futures 或 OKX 公共行情接口，不需要 API Key，也不会调用交易接口

## 数据源

- `Bybit`：使用 `api.bybit.com/v5/market/*`
- `Binance Futures`：使用 `fapi.binance.com/fapi/v1/*`
- `OKX Perpetual`：使用 `openapi.okx.com/api/v5/*`，日线采用 UTC 日界线 `1Dutc`
- Binance 模式会读取官方 `exchangeInfo`，只扫描配置清单中当前状态为 `TRADING`、合约类型为 `PERPETUAL`、报价资产为 `USDT` 的品种
- OKX 模式会读取官方 `SWAP` 合约清单，只扫描当前 `live`、以 USDT 结算的永续合约；常见的千倍币命名会自动映射到 OKX 标的
- 当前数据源不存在的配置品种会被计为“不可用并跳过”，不会被误记为扫描失败
- 三个数据源使用相同的日线/4H LRC21 基准、低周期反向结构判断和最大机会周期规则

## 交易对配置

编辑 `config/symbols.json`。当前清单已经按 `TradFi & Commodities` 和 `Crypto` 分组；原始输入保存在 `config/requested-symbols.txt`，无法在 Bybit 当前 linear Trading 清单中匹配的项目记录在 `config/unavailable-symbols.json`。

本次用户清单共 156 项，去重后 154 项；当前启用 147 个 Bybit 合约（Crypto 88、TradFi & Commodities 59），另有 7 项未找到可交易合约并保留在审计文件中。

```json
{
  "market": "linear",
  "groups": [
    {
      "name": "My List",
      "symbols": ["BTCUSDT", "ETHUSDT"]
    }
  ]
}
```

`market` 支持 `linear`、`inverse`、`spot`；分组名用于 dashboard 左侧筛选。TradingView 的 `.P` 后缀会自动移除。也支持旧版 `symbols` 数组格式。

验证原始交易对清单是否仍在 Bybit Trading 状态：

```powershell
node .\scripts\validate-symbols.mjs
```

连同本地服务执行完整端到端扫描：

```powershell
node .\scripts\validate-symbols.mjs --scan
```

对 Binance 数据源执行端到端扫描：

```powershell
node .\scripts\validate-symbols.mjs --scan --source=binance
```

对 OKX 数据源执行端到端扫描：

```powershell
node .\scripts\validate-symbols.mjs --scan --source=okx
```

## 启动

电脑重启后，直接双击本目录的 `打开Bybit Scanner.cmd`。脚本会自动：

1. 检查 Scanner 是否已经运行；
2. 未运行时在后台启动服务；
3. 等待服务就绪后打开默认浏览器。

服务日志保存在 `scanner-site/logs`。

也可以在本目录手动以前台方式运行：

```powershell
.\start-scanner.ps1
```

然后打开 [http://127.0.0.1:8788](http://127.0.0.1:8788)。也可以在 Node.js 20+ 环境运行 `npm start`。

## 验证

```powershell
.\test-scanner.ps1
```

可选环境变量：

- `PORT`：本地网页端口，默认 `8788`
- `HOST`：监听地址，默认 `127.0.0.1`；容器或云端运行时设为 `0.0.0.0`
- `BYBIT_API_BASE`：Bybit API 根地址，默认 `https://api.bybit.com`
- `BINANCE_API_BASE`：Binance USDⓈ-M Futures API 根地址，默认 `https://fapi.binance.com`
- `OKX_API_BASE`：OKX API 根地址，默认 `https://openapi.okx.com`
- `BYBIT_SYMBOLS_FILE`：自定义交易对 JSON 文件绝对路径
- `BYBIT_SCAN_CONCURRENCY`：并发品种数，默认 `4`，最大 `8`
- `BYBIT_REQUEST_TIMEOUT_MS`：单次请求超时，默认 `20000`
- `BYBIT_REQUEST_GAP_MS`：Bybit 请求起始间隔，默认 `125` 毫秒
- `BYBIT_RATE_LIMIT_RETRIES`：遇到 `10006`/HTTP 429 时的最大重试次数，默认 `6`

服务只绑定 `127.0.0.1`，不会暴露到局域网。

## Docker / 云端运行

项目包含独立的 `Dockerfile`。本地构建并运行：

```powershell
docker build -t my-bybit-scanner .
docker run --rm -p 8788:8788 my-bybit-scanner
```

容器内会自动设置 `HOST=0.0.0.0`。部署平台的启动命令也可以直接使用 `npm start`，并将 `HOST` 设置为 `0.0.0.0`。云端网络策略需要允许所选数据源域名：`api.bybit.com`、`fapi.binance.com`、`openapi.okx.com`。

## GitHub Actions 自动监控

`.github/workflows/okx-hourly.yml` 在 GitHub 云端以每小时第 `59` 分钟作为主扫描时间，不要求本机开机。由于 GitHub 可能延迟或丢弃 cron 事件，工作流会在每小时第 `14` 分钟进行一次补跑检查；如果 45 分钟内已有成功扫描，补跑会直接结束，不会重复扫描或推送：

- 每次运行都执行 OKX 全量扫描，并把最新状态保存到专用 `automation-state` 分支；
- 所有符合 LRC21 反向、角度大于20°且前一波段符合 LL / HH规则的机会都会进入通知；没有机会时不会发送；
- 结果会追加到仓库的 `OKX LRC21 结构机会` Issue；
- 配置 `TELEGRAM_BOT_TOKEN` 和 `TELEGRAM_CHAT_ID` 两个 Repository Actions Secrets 后，同一结果也会发送到 Telegram；未配置时会安全跳过 Telegram，不影响扫描；
- 可在 Actions 页面使用 `Run workflow` 随时手动执行一次完整扫描。

Telegram 凭据只能存放在仓库的 `Settings → Secrets and variables → Actions`，不要写入代码或 workflow 文件。Telegram 消息按长度自动分段，只列出机会周期、交易方向及该周期当前 LRC21 和结构标签，不展示日线数据。
