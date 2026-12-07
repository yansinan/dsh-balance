# dsh-balance

DeepSeek balance and MiniMax Token Plan quota, right in the chat header of the
DeepSeek Harness (DSH) Web UI.

[中文说明](README.zh.md)

![Readout in the Session header](docs/pill.png)

The readout sits next to the Session title:

```
¥13.78 · MM 5h 0% · week 56%
```

- **DeepSeek** — the account balance of the API key, per currency.
- **MiniMax** — the remaining percentage of the Token Plan's current 5-hour
  window and its weekly window.

It colours itself from how much is left, and hovering lists every figure with
its reset time. Click it to refresh; it also refreshes every minute.

| Reading | Threshold | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber |
| DeepSeek balance | below 1 | red |
| MiniMax window remaining | 20% or less | amber |
| MiniMax window remaining | 0% | red |

## Requirements

- DSH 0.2.x with a Web profile (`dsh web`).
- A DeepSeek API key for the balance, a MiniMax key for the quota. The MiniMax
  key must be a Token Plan subscription key; pay-as-you-go keys have no windows
  and are shown as a balance instead.

## Install

1. Put this directory somewhere durable, for example `~/plugins/dsh-balance`.
2. In DSH, open **Plugins** and add the local directory, or install it as a
   bundle with the plugin manager pointing at the absolute path:

   ```
   plugin_manager install_bundle target=/home/<you>/plugins/dsh-balance
   ```

   Installation links the directory, so editing these files changes the plugin
   without reinstalling.
3. Add the credentials (see below), then reload the page.

## Credentials

The bundle reads the DSH credential store (`$DSH_HOME/.credentials.yaml`):

```yaml
refs:
  DEEPSEEK_API_KEY: sk-...
  MINIMAX_API_KEY: sk-cp-...
```

A MiniMax key belongs to exactly one platform. The bundle remembers the host
that last answered and otherwise tries the international hosts before the
Chinese ones, skipping a host that answers `invalid api key`.

## How it works

Two halves in one package:

- **Host** (`index.js`) — reads the credentials, queries the providers, caches
  the result for 60 seconds, and serves it on `/api/balance/snapshot`. The route
  authorizes the request with DSH's own connection admission, so it needs the
  same browser session cookie as the rest of the Web UI.
- **Client** (`client.js`) — a small module that registers into the
  `conversation.session.header.actions` slot and renders the pill.

| Provider | Endpoint |
|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` |
| MiniMax (Token Plan) | `GET {host}/v1/token_plan/remains` |
| MiniMax (pay-as-you-go) | `GET {host}/account/query_balance` |

Credentials never reach the browser: the Client half only receives the numbers.

## Limitations

- MiniMax reports its plan as a 5-hour window plus a weekly window; there is no
  calendar-day window in that API.
- MiniMax reports usage per model family; the readout shows the `general`
  family (text and image models). Video models are not shown.
- The readout is a Web UI surface, so the headless profile shows nothing.
- The thresholds are constants at the top of `client.js`
  (`MONEY_WARN`, `MONEY_DANGER`, `PERCENT_WARN`).

## License

MIT — see [LICENSE](LICENSE).
