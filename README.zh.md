# dsh-balance-readout

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）Web UI 里显示
DeepSeek 余额、MiniMax Token Plan 额度、StepFun 订阅 Credits 和 Qwen Token Plan 额度。

[English](README.md)

![标题行与侧栏的读数](docs/pill.png)

```
DS ¥16.14 ↗ · MM 5h31%↻2h30m W32%↻5d23h ↗ · SF 93%↻29d22h ↗ · ⟳
```

- **DeepSeek**（`DS`）—— 账户余额，按币种。
- **MiniMax**（`MM`）—— 当期 5 小时窗口与本周窗口的剩余百分比，各带重置倒计时。
- **StepFun**（`SF`）—— Step Plan 订阅 Credits 剩余百分比；悬停可看到剩余/总量 Credits、
  套餐名称与到期时间。
- **Qwen**（`QW`）—— 千问国内平台 个人 Token Plan 的 5 小时、周或月度窗口，带重置倒计时。

Qwen 按固定顺序取数，常用路径保持快、慢路径只在需要时才跑：

1. 挂载的控制台 Cookie（`~/.dsh/qwen-console-cookie`）——直连；
2. LiteLLM 网关 `/quota/qwen`，供没有 Cookie 的主机使用；
3. 官方百炼 CLI（`bl usage token-plan --output json`）作为兜底。

CLI 自己维护一份控制台会话，所以 Cookie 和网关都过期后它仍能应答；界面显示为
`cli backup`，只在前面都失败时才执行，需要 `PATH` 里有 `bl`（可用
`DSH_BALANCE_BL_BIN` 覆盖）。注意 `bl usage token-plan` 需要控制台鉴权：只有
`sk-sp-...` 推理 Key 不够，且 OAuth 登录当前会被阿里云以
`Invalid code challenge method specified` 拒绝，实际可用的是
`bl auth login --console`。

宽屏标题行显示全部提供方。手机（低于 720px）只显示**当前模型 + 该提供方的余量**：
StepFun 会话显示 `stepfun · 90%↻29d22h`，DeepSeek 会话显示 `V4.1-Flash · ¥16.1`。
新会话读取输入框里暂存的模型选择，已有会话读取 DSH 的共享模型目录。

**侧栏底部始终显示全部提供方**，每家一行、信息完整展开，不受当前模型影响：

```
DeepSeek  ¥16.14          CNY · local
MiniMax   31%   5h 31% ↻2h30m · week 32% ↻5d23h · gateway
StepFun   89%   1.4B / 1.6B credits · Token Plan Plus Monthly · expires 29d22h · gateway
```

每块读数都是链接，点击打开对应平台的充值/账户页。悬停显示完整数字、重置/到期时间和数据来源；
`⟳` 强制刷新。

## 警告颜色

每个提供方各自独立判断：

| 读数 | 条件 | 颜色 |
|---|---|---|
| DeepSeek 余额 | 低于 5 | 琥珀色加粗 |
| DeepSeek 余额 | 低于 1 | 红色加粗 |
| MiniMax 窗口剩余 | ≤ 20% | 琥珀色加粗 |
| MiniMax 窗口剩余 | 0% | 红色加粗 |
| StepFun 订阅剩余 | ≤ 20% | 琥珀色加粗 |
| StepFun 订阅剩余 | 0% | 红色加粗 |

正常每 **60 秒**轮询一次；**读取失败后每 15 秒重试一次**，且重试绕过缓存拿最新数据，
直到恢复。倒计时每 30 秒走一次。

## 充值快捷入口

| 读数 | 打开 |
|---|---|
| `DS …` | `https://platform.deepseek.com/top_up` |
| `MM …` | `https://platform.minimaxi.com/console/plan` 或 `https://platform.minimax.io/console/plan` |
| `SF …` | `https://platform.stepfun.ai/account-overview` |
| `QW …` | `https://platform.qianwenai.com/home/analytics/token-plan/individual` |

链接由 Host 端随快照返回，Client 跟着实际应答的平台走。

## 前置要求

- DSH 0.2.x，且使用 Web profile（`dsh web`）。
- 余额需要 DeepSeek API Key；MiniMax 窗口需要 Token Plan Key；StepFun 订阅需要 Step Plan Key；
  Qwen Token Plan 需要千问国内控制台会话 Cookie。Qwen 推理 Key（`sk-sp-...`）读不到额度，
  控制台接口要求已登录的浏览器会话。

## 安装

### 让 agent 安装（推荐）

在 DSH 会话里，agent 用 `plugin_manager` 工具即可完成安装——安装 bundle 的同时会装包并在
profile 里启用它：

```
plugin_manager action=install_bundle target=github:yansinan/dsh-balance
```

可用的 target：

| target | 适用场景 |
|---|---|
| `github:yansinan/dsh-balance` | 直接从这个仓库装 |
| `/absolute/path/to/dsh-balance` | 本机已有 checkout（软链安装，改文件即生效） |
| `dsh-balance-readout` | 发布到 npm 之后 |

装完 agent 可以这样确认装配成功：

```
plugin_manager action=list_bundles
dsh --profile web --dump-config | grep provider-balance
```

没有 `plugin_manager` 工具时，等价操作是 DSH 界面里的 **插件 → 添加插件**，把上面的 target 粘进去。
从本地目录安装是软链，之后改这些文件即改插件行为，不需要重装。

### 手工用 CLI

```sh
git clone https://github.com/yansinan/dsh-balance
dsh plugin --profile web add /absolute/path/to/dsh-balance
# 然后在「插件」页把该 bundle 启用一次（或用 plugin_manager set_bundle）
```

### 凭据

凭据**归用户所有**：插件不会索取，也不会写入。放进 DSH 的凭据库（`$DSH_HOME/.credentials.yaml`）：

```yaml
refs:
  DEEPSEEK_API_KEY: sk-...
  MINIMAX_API_KEY: sk-cp-...
  STEPFUN_API_KEY: sk-...
  BAILIAN_CONSOLE_COOKIE: "<可选；优先使用共享 Cookie 文件>"
  BAILIAN_CONSOLE_SECTOKEN: "<可选，同一控制台会话的 sec_token>"
```

凭据库在每次请求时读取且有文件监听，改完不用重启。也可以不配这些 ref，全部走下面的网关兜底。

## 实现方式

一个包里的两半：

- **Host**（`index.js`）—— 读凭据、请求提供方、缓存 60 秒（失败后 10 秒），通过
  `/api/balance/snapshot` 输出；该路由用 DSH 自己的连接准入校验，和 Web UI 其余请求一样需要
  浏览器会话 cookie。
- **Client**（`client.js`）—— 注册标题行读数、新会话顶栏读数和侧栏底部条；两块界面共用同一个轮询循环。

每个提供方都是**本地优先、网关兜底**：

1. **本地凭据** —— 直连提供方接口。
2. **LiteLLM 网关** —— 本机没有 key 或直连失败时，改问持有 key 的网关。

网关默认 `http://serverhome.tail2e6efb.ts.net/litellm/hermes`，可用 DSH 环境变量
`DSH_BALANCE_GATEWAY` 覆盖。走网关取到的值会在悬停提示里标 `(gateway)`。

| 提供方 | 直连接口 | 网关路由 |
|---|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` | `GET {gateway}/balance/deepseek` |
| MiniMax（Token Plan） | `GET {host}/v1/token_plan/remains` | `GET {gateway}/quota/minimax` |
| MiniMax（按量付费） | `GET {host}/account/query_balance` | — |
| StepFun（Step Plan） | `GET https://api.stepfun.ai/step_plan/v1/usage` | `GET {gateway}/quota/stepfun` |
| Qwen（Token Plan） | `POST https://cs-data.qianwenai.com/data/api.json` + 控制台 Cookie | `POST {gateway}/quota/qwen` → `gateway/` 桥接容器 |

### 网关兜底怎么配

网关是一台 LiteLLM proxy，在 `config.yaml` 里声明 pass-through 路由
（tailnet 内免 key，`auth: false`）。DeepSeek、MiniMax、StepFun 使用三条 GET 路由：

```yaml
general_settings:
  pass_through_endpoints:
    - path: "/quota/minimax"
      target: "https://www.minimaxi.com/v1/token_plan/remains"
      methods: ["GET"]
      timeout: 15
      auth: false
      headers:
        Authorization: "Bearer os.environ/MINIMAX_API_KEY"
        accept: application/json
    - path: "/balance/deepseek"
      target: "https://api.deepseek.com/user/balance"
      methods: ["GET"]
      timeout: 15
      auth: false
      headers:
        Authorization: "Bearer os.environ/DEEPSEEK_API_KEY"
        accept: application/json
    - path: "/quota/stepfun"
      target: "https://api.stepfun.ai/step_plan/v1/usage"
      methods: ["GET"]
      timeout: 15
      auth: false
      headers:
        Authorization: "Bearer os.environ/STEPFUN_API_KEY"
        accept: application/json
```

配好之后，主机上**一把提供方 key 都不需要**：本地读不到就走网关。

Qwen 需要一个极小的桥接服务：控制台接口只认 `application/x-www-form-urlencoded`，
而 LiteLLM 通用 pass-through 会把表单重新编码成 JSON，控制台随即返回防刷页面。
桥接代码就在本仓库 `gateway/` 下，作为独立容器跑在持有 Qwen 会话的机器上
（镜像 17 MB、常驻内存约 14 MB、只用 Python 标准库）：

```sh
cd gateway
cp .env.example .env           # tailnet 监听地址、cookie 文件路径、uid
printf '%s' "<Cookie 头>" > /home/dr/.dsh/qwen-console-cookie
chmod 600 /home/dr/.dsh/qwen-console-cookie
docker compose up -d --build
curl http://127.0.0.1:4101/healthz    # {"ok":true,"cookie":true}
```

之后 LiteLLM 只负责转发，`config.yaml` 保存即热加载，不用重启：

```yaml
    - path: "/quota/qwen/sectoken"
      target: "http://100.66.66.249:4101/quota/qwen/sectoken"
      methods: ["GET"]
      timeout: 15
      auth: false
    - path: "/quota/qwen"
      target: "http://100.66.66.249:4101/quota/qwen"
      methods: ["POST"]
      timeout: 30
      auth: false
```

桥接自己取 `sec_token`、原样保留表单编码，并且不回显、不记录 Cookie。请只绑定
tailnet 地址；如需再加一层共享密钥，设置 `QWEN_BRIDGE_TOKEN`，并在两条路由里加
`x-qwen-bridge-token: "os.environ/..."`。

插件发送控制台表单，网关补会话 Cookie。本地和网关都没有 Cookie 时，Qwen 显示为
`unconfigured / console-auth-required`，不会报成红色故障。

## 安全

- **仓库里没有任何凭据**：所有 Key 只存在于 DSH 凭据库或运行 DSH 那台机器的环境里。
- **浏览器永远拿不到 Key**：请求由 Host 发起，`/api/balance/snapshot` 只返回数字。
- Key 走 `Authorization` 头、不进 URL，不会落在访问日志里；错误只回状态码加简短原因。
- 从陌生来源安装前，可以先审一遍：

  ```sh
  grep -rInE 'sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]\s*\S' . --exclude-dir=.git
  ```

  干净的 checkout 不会有任何输出。

## 发布到 npm（可选）

包名 `dsh-balance-readout` 已经可以直接发布（`publishConfig.access: public`，没有 `private` 标记）。
`npm login` 之后：

```sh
npm publish
```

发布后所有 DSH 实例的安装 target 就可以写成 `dsh-balance-readout`。每次发布前记得改
`package.json` 的 `version`。

## 限制

- MiniMax 的套餐只有「当期 5 小时窗口 + 本周窗口」，接口里没有自然日窗口。
- MiniMax 按模型族报告用量，读数只展示 `general`（文本与图片模型），不含视频模型。
- StepFun 返回的是订阅 Credits，不是货币；悬停显示剩余与总量 Credits。
- Qwen 个人 Token Plan 额度只认控制台会话 Cookie，推理 Key 读不到；Cookie 会过期，
  提示登录失效时重写 `~/.dsh/qwen-console-cookie` 即可，插件本地读取与网关桥接共用
  这一份文件，下一次轮询就会生效。
- 手机顶栏的模型映射：`step*` → StepFun，`deepseek*` → DeepSeek，
  `minimax`/`cheep`/`subscripe` → MiniMax，`qwen*` → Qwen；未知模型不猜，显示 `—`。
- 这是 Web UI 界面元素，headless profile 里不会显示。
- 阈值是 `client.js` 顶部的三个常量（`MONEY_WARN`、`MONEY_DANGER`、`PERCENT_WARN`）。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
