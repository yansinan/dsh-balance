# dsh-balance

在 DeepSeek Harness（DSH）Web UI 的对话标题行里显示 DeepSeek 余额与 MiniMax Token Plan 额度。

[English](README.md)

![对话标题行的读数](docs/pill.png)

读数就在会话标题旁边：

```
¥13.78 · MM 5h 0% · week 56%
```

- **DeepSeek** —— 这个 API Key 的账户余额（按币种）。
- **MiniMax** —— Token Plan 当期 5 小时窗口与本周窗口的剩余百分比。

按剩余多少自动变色，悬停能看到每项的重置时间，点一下强制刷新，平时每分钟自刷新一次。

| 读数 | 阈值 | 颜色 |
|---|---|---|
| DeepSeek 余额 | 低于 5 | 琥珀色 |
| DeepSeek 余额 | 低于 1 | 红色 |
| MiniMax 窗口剩余 | ≤ 20% | 琥珀色 |
| MiniMax 窗口剩余 | 0% | 红色 |

## 前置要求

- DSH 0.2.x，且使用 Web profile（`dsh web`）。
- 余额需要 DeepSeek API Key；额度需要 MiniMax Key，且必须是 Token Plan 订阅 Key
  （按量付费 Key 没有窗口，会退化成显示余额）。

## 安装

1. 把这个目录放到一个长期存在的路径，例如 `~/plugins/dsh-balance`。
2. 在 DSH 的 **插件** 页面添加本地目录，或用插件管理器按绝对路径安装为 bundle：

   ```
   plugin_manager install_bundle target=/home/<you>/plugins/dsh-balance
   ```

   安装方式是目录软链，之后改这些文件即改插件行为，不需要重装。
3. 配好凭据（见下），刷新页面。

## 凭据

插件读 DSH 的凭据库（`$DSH_HOME/.credentials.yaml`）：

```yaml
refs:
  DEEPSEEK_API_KEY: sk-...
  MINIMAX_API_KEY: sk-cp-...
```

MiniMax 的 Key 属于且只属于一个平台。插件会记住上次成功的 host，否则先试国际站再试国内站，
遇到 `invalid api key` 的 host 会自动跳过。

## 实现方式

一个包里的两半：

- **Host**（`index.js`）—— 读凭据、请求两家接口、缓存 60 秒，通过 `/api/balance/snapshot`
  输出；该路由用 DSH 自己的连接准入校验，所以和 Web UI 其余请求一样需要浏览器会话 cookie。
- **Client**（`client.js`）—— 一个很小的模块，注册进
  `conversation.session.header.actions` 槽位并渲染那枚读数。

| 提供方 | 接口 |
|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` |
| MiniMax（Token Plan） | `GET {host}/v1/token_plan/remains` |
| MiniMax（按量付费） | `GET {host}/account/query_balance` |

凭据不会下发到浏览器：Client 只拿到数字。

## 限制

- MiniMax 的套餐只有「当期 5 小时窗口 + 本周窗口」，接口里没有自然日窗口。
- MiniMax 按模型族报告用量，读数只展示 `general`（文本与图片模型），不含视频模型。
- 这是 Web UI 界面元素，headless profile 里不会显示。
- 阈值是 `client.js` 顶部的三个常量（`MONEY_WARN`、`MONEY_DANGER`、`PERCENT_WARN`）。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
