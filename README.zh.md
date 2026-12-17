# dsh-balance-readout

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）Web UI 里显示
各家模型的余额与额度：DeepSeek 余额、MiniMax Token Plan 窗口、StepFun 订阅 Credits、
Qwen Token Plan 额度。

[English](README.md)

![标题行与侧栏中的读数](docs/pill.png)

```
DS ¥14.40 ↗ · MM 5h31%↻2h30m W32%↻5d23h ↗ · SF 89%↻29d22h ↗ · QW 80%↻31d11h ↗ · ⟳
```

## 当前状态（v1.9.0）

| 提供方 | 显示为 | 内容 | 取数顺序 |
|---|---|---|---|
| **DeepSeek** | `DS` | 各币种账户余额 | 网关 → 本地 Key |
| **MiniMax** | `MM` | 5 小时与周窗口，各带重置倒计时 | 网关 → 本地 Key |
| **StepFun** | `SF` | Step Plan 订阅 Credits + 套餐名 + 到期 | 网关 → 本地 Key |
| **Qwen** | `QW` | Token Plan 窗口（5h / 周 / 月）+ 重置倒计时 | 网关 → 本机 Cookie → [`bl`](https://bailian.aliyun.com/cli/install.md) CLI；key 0 用尽 → Mintgreen 账号 |
| **Gemini** | `GM` | 月度人民币预算的剩余额，由网关记录的花费折算 | 网关 `/spend/gemini`（取不到时显示 `—`） |

**四家都统一走 LiteLLM 网关优先**，本地凭据只作兜底。这样凭据只在网关一处更新，
不用在每台跑 DSH 的主机上重复维护。

Qwen 有一个备用账号：先读 key 0（千问平台），剩余额度归零后自动改读百炼控制台上的
Mintgreen 账号——与 LiteLLM fallback 链的顺序一致。备用账号生效时套餐名会显示
`(Mintgreen)`。

展示位置：

- **桌面标题行** —— 四家一行显示
- **手机标题行**（< 720px）—— 只显示当前模型及其所属提供方的余量，例如
  `V4.1-Flash · ¥16.1` 或 `qwen · 80%↻31d11h`
- **侧栏底部** —— 每家一行完整信息，与当前选中的模型无关
- 每个读数都可点击跳到该提供方的充值/账户页；悬停显示完整数字、重置/到期时间与数据来源；
  `⟳` 强制刷新

轮询：正常 60 秒；失败的提供方 15 秒后重试，其他提供方仍保持各自的 60 秒缓存，
一个提供方失败不会让正常的提供方被重新读取。`⟳` 才会强制重新读取全部。
倒计时每 30 秒刷新。

## 模型别名对应

手机标题行只显示"当前模型所属提供方"的余量。匹配时先归一化（转小写；空格、点、
下划线、间隔号统一成一个连字符），先按别名精确匹配，再按子串兜底：

| 提供方 | 别名 |
|---|---|
| DeepSeek | `deepseek`、`deepseek-flash`、`DeepSeek-V4 Flash`、`DeepSeek-V4.1-Flash` |
| MiniMax | `minimax`、`MiniMax.Subscripe`、`subscripe`、`cheep` |
| StepFun | `stepfun`、`step`、`step-5`、`step-5-max` |
| Qwen | `qwen`、`QWEN4`、`qwen4-max`、`AUTO` |
| Gemini | `gemini`、`gemini-4-neon`、`gemini-4-hydrogen`、`gemini-nano-banana-3` |

未识别的模型显示 `—`，不会猜。要新增别名，改 `client.js` 顶部的 `MODEL_ALIASES`。

## 安装

前提：装好带 Web profile 的 DSH（`dsh web`），以及一台可达、且持有各家凭据的 LiteLLM 网关
（见下方「网关」）。

### 交给 agent 装（推荐）

在 DSH 会话里让 agent 调用 `plugin_manager`，安装同时会启用：

```
plugin_manager action=install_bundle target=github:yansinan/dsh-balance
```

| 目标 | 适用场景 |
|---|---|
| `github:yansinan/dsh-balance` | 直接装本仓库 |
| `/绝对路径/dsh-balance` | 本地 checkout（软链接，改文件即生效） |
| `dsh-balance-readout` | 发布到 npm 之后 |

确认已生效：

```
plugin_manager action=list_bundles
```

### 手动安装

```sh
git clone https://github.com/yansinan/dsh-balance
dsh plugin --profile web add /绝对路径/dsh-balance
```

然后在 **Plugins** 里启用一次（或 `plugin_manager action=set_bundle`）。本地目录是软链接，
改文件不用重装；client 半边禁用再启用即可重载。

### 凭据

凭据归你所有：插件不索取、也不写入。放在 DSH 凭据库
（`$DSH_HOME/.credentials.yaml`，权限 600），请求时读取，改完无需重启：

```yaml
refs:
  DEEPSEEK_API_KEY: sk-...          # 仅兜底，正常走网关
  MINIMAX_API_KEY: sk-cp-...
  STEPFUN_API_KEY: sk-...
  BAILIAN_CONSOLE_COOKIE: "<可选；优先用共享 Cookie 文件>"
  BAILIAN_CONSOLE_SECTOKEN: "<可选，同一控制台会话的 sec_token>"
```

也可以全部不配，完全靠网关。

环境变量覆盖：

| 变量 | 默认值 | 含义 |
|---|---|---|
| `DSH_BALANCE_GATEWAY` | `http://serverhome.tail2e6efb.ts.net/litellm/hermes` | 网关地址 |
| `DSH_BALANCE_QWEN_COOKIE_FILE` | `~/.dsh/qwen-console-cookie` | Qwen key 0 的千问控制台 Cookie 文件 |
| `DSH_BALANCE_QWEN_COOKIE_FILE_ALT` | `~/.dsh/qwen-console-cookie-mintgreen` | Mintgreen 备用账号的百炼控制台 Cookie |
| `DSH_BALANCE_BL_BIN` | `bl` | 千问最后的兜底 CLI |

## 网关

网关是一台 LiteLLM proxy，在 `config.yaml` 里声明 pass-through 路由（tailnet 内
`auth: false`，`os.environ/...` 由容器环境变量展开）：

```yaml
general_settings:
  pass_through_endpoints:
    - path: "/balance/deepseek"
      target: "https://api.deepseek.com/user/balance"
      methods: ["GET"]
      auth: false
      headers:
        Authorization: "Bearer os.environ/DEEPSEEK_API_KEY"
    - path: "/quota/minimax"
      target: "https://www.minimaxi.com/v1/token_plan/remains"
      methods: ["GET"]
      auth: false
      headers:
        Authorization: "Bearer os.environ/MINIMAX_API_KEY"
    - path: "/quota/stepfun"
      target: "https://api.stepfun.ai/step_plan/v1/usage"
      methods: ["GET"]
      auth: false
      headers:
        Authorization: "Bearer os.environ/STEPFUN_API_KEY"
    - path: "/quota/qwen/sectoken"
      target: "http://<桥接主机>:4101/quota/qwen/sectoken"
      methods: ["GET"]
      auth: false
    - path: "/quota/qwen"
      target: "http://<桥接主机>:4101/quota/qwen"
      methods: ["POST"]
      timeout: 30
      auth: false
```

> 这些路由由 LiteLLM 自行加载，日常改动**不需要重启**：DSH 插件禁用/启用即热加载，
> 千问桥接用 `docker compose up -d` 即生效。只有当 `path` / `target` / `methods`
> 本身变化时，才等 LiteLLM 重新读取 `config.yaml`。

### 无前缀的额度端点

同一个 LiteLLM 主机也提供不带 `/litellm/hermes` 前缀的路径，方便其他脚本和服务直接调用：

| URL | 方法 | 返回 |
|---|---|---|
| `https://litellm.tail2e6efb.ts.net/balance/deepseek` | GET | DeepSeek 余额 |
| `https://litellm.tail2e6efb.ts.net/quota/minimax` | GET | MiniMax 窗口 |
| `https://litellm.tail2e6efb.ts.net/quota/stepfun` | GET | StepFun 订阅 |
| `https://litellm.tail2e6efb.ts.net/quota/qwen` | POST | Qwen Token Plan 原始响应 |
| `https://litellm.tail2e6efb.ts.net/spend/gemini` | GET | Gemini 月度预算 |
| `https://litellm.tail2e6efb.ts.net/quota/all` | GET | 所有提供方一次的 JSON（别名 `/quota`） |

`GET /quota/all` 返回一个对象，里面是各家原始响应：

```json
{
  "fetchedAt": "2026-12-18T00:00:00.000000+00:00",
  "ok": true,
  "providers": {
    "deepseek": { "ok": true, "status": 200, "body": { "balance_infos": [] } },
    "minimax": { "ok": true, "status": 200, "body": { "model_remains": [] } },
    "stepfun": { "ok": true, "status": 200, "body": { "quota": {} } },
    "qwen": { "ok": true, "status": 200, "body": { "data": {} } },
    "gemini": { "ok": true, "status": 200, "body": { "remaining": 0 } }
  }
}
```

`body` 是各提供方的原始返回结构；`ok` 表示该提供方 HTTP 状态为 200，单个失败不影响其他
提供方。该聚合路由由 `gateway/quota_all.py` 以与 `/spend/gemini` 相同的方式挂载，因此需要
LiteLLM 容器重建（`docker compose up -d`；单纯 `docker restart` 不会应用新增文件挂载）后才会出现。
nginx 对所有额度/余额路由使用 60 秒共享缓存，
`/litellm/hermes/...` 与无前缀路径共用缓存键，所以每分钟最多回源一次；响应还会带
`X-Balance-Cache: MISS|HIT` 便于排查。

### 千问桥接容器

千问控制台接口是 form 编码，而 LiteLLM 通用 pass-through 会把表单重编码成 JSON，
控制台随即返回防刷页面。本仓库 [`gateway/`](gateway) 下的桥接保留 form 编码、
独占唯一的 Cookie 副本，并自带第二条独立通道（官方 CLI）：

| 路径 | 作用 |
|---|---|
| `GET /healthz` | `{ok, cookie, cli}`，报告哪条通道可用 |
| `GET /quota/qwen/sectoken` | 解析控制台 `sec_token` |
| `POST /quota/qwen` | 先 Cookie，失败再走 CLI |
| `GET /quota/qwen/cli` | 只走 CLI，用于诊断兜底 |

```sh
cd gateway
cp .env.example .env                                   # tailnet 绑定、Cookie 路径、uid
printf '%s' "<Cookie 头>" > ~/.dsh/qwen-console-cookie
chmod 600 ~/.dsh/qwen-console-cookie
docker compose up -d --build
curl http://127.0.0.1:4101/healthz                     # {"ok":true,"cookie":true,"cli":true}
```

镜像用 `python:3.13-slim`（`bl` 是 glibc-only 二进制），容器以非 root 运行、
`cap_drop: ALL`、只读根文件系统；`bl` 二进制只读挂载，其配置目录读写挂载，
所以宿主机重新登录后容器立即生效。实测：常驻约 17 MB，镜像约 175 MB。

`bl usage token-plan` 需要控制台鉴权：只有 `sk-sp-...` 推理 Key 会被拒
（`No console access token found`），OAuth 当前会被阿里云以
`Invalid code challenge method specified` 拒绝，实际可用的是 `bl auth login --console`。

## 告警颜色

| 读数 | 条件 | 颜色 |
|---|---|---|
| DeepSeek 余额 | 低于 5 | 琥珀加粗 |
| DeepSeek 余额 | 低于 1 | 红色加粗 |
| MiniMax / StepFun / Qwen 余量 | ≤ 20% | 琥珀加粗 |
| MiniMax / StepFun / Qwen 余量 | 0% | 红色加粗 |

阈值是 `client.js` 顶部的常量（`MONEY_WARN`、`MONEY_DANGER`、`PERCENT_WARN`）。

## 充值快捷入口

| 读数 | 打开 |
|---|---|
| `DS …` | `https://platform.deepseek.com/top_up` |
| `MM …` | `https://platform.minimaxi.com/console/plan` 或 `https://platform.minimax.io/console/plan` |
| `SF …` | `https://platform.stepfun.ai/account-overview` |
| `QW …` | `https://platform.qianwenai.com/home/analytics/token-plan/individual` |

## 实现

一个包，两半：

- **Host**（`index.js`）—— 读凭据、查网关、每个提供方各自缓存 60 秒（该提供方失败后 10 秒），
  通过 `/api/balance/snapshot` 提供数据；路由走 DSH 自己的连接准入，与 Web UI
  其余接口使用同一个浏览器会话 Cookie。
- **Client**（`client.js`）—— 注册标题行读数、新会话 leading 位读数、侧栏底部条；
  一个共享轮询循环喂所有界面。

## 安全

- 仓库内不含任何凭据；插件也不写入凭据。
- 浏览器永远拿不到 Key，只拿到 `/api/balance/snapshot` 上的数字。
- Key 只走请求头，不进 URL，因此不会落进访问日志；失败只报状态码和简短原因。
- 安装来路不明的副本前先审计：

  ```sh
  grep -rInE 'sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]\s*\S' . --exclude-dir=.git
  ```

## 发布（可选）

包名 `dsh-balance-readout`（`publishConfig.access: public`，无 `private`）。
先 bump `version`，再 `npm publish`。

## 限制

- MiniMax 只有 5 小时窗口 + 周窗口，没有自然日窗口；只显示 `general` 家族，视频模型不显示。
- StepFun 返回订阅 Credits，不是货币。
- 千问额度依赖控制台会话，Cookie 会过期；在桥接主机上更新那一份文件
  （或重跑 `bl auth login --console`），所有客户端下次轮询即恢复。
- Gemini 没有额度接口：Key 能列出模型，但 Google 不返回余额。所以这一行是**预算**而不是余额。
  `gateway/gemini_spend.py` 挂载在**现有**的 LiteLLM 进程里（与 `/metrics` 同一机制），
  路径 `/spend/gemini`：按自然月（Asia/Shanghai）汇总 `LiteLLM_SpendLogs.spend` 中
  `gemini/*` 的花费，用 `GEMINI_USD_CNY`（默认 7.2）折算人民币，与 `GEMINI_BUDGET_USD`
  （**默认 10 美元/自然月**，约 ¥72）比较。插件显示的是剩余人民币，因此沿用原有的金额
  告警阈值。
- 该路由只在容器启动时挂载，因此会在**下一次 LiteLLM 容器启动**后自动出现，其它事情都不
  需要重启。在那之前这一行回退为 `—`，悬停显示 `gateway:http-404`。
- 读数是 Web UI 界面，headless profile 下不显示。

## 许可证

MIT —— 见 [LICENSE](LICENSE)。
