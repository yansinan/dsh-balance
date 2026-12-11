# dsh-balance-readout

DeepSeek balance, MiniMax Token Plan quota, StepFun subscription credits and Qwen Token Plan quota in
the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) Web UI.

[中文说明](README.zh.md)

![Readouts in the Session header and sidebar](docs/pill.png)

```
DS ¥16.14 ↗ · MM 5h31%↻2h30m W32%↻5d23h ↗ · SF 93%↻29d22h ↗ · ⟳
```

- **DeepSeek** (`DS`) — account balance, by currency.
- **MiniMax** (`MM`) — remaining percentage of the current 5-hour and weekly
  Token Plan windows, each with a countdown to its reset.
- **StepFun** (`SF`) — remaining Step Plan subscription credits, as a percentage
  of the plan total; the tooltip also shows credits, plan name and expiry.
- **Qwen** (`QW`) — Qianwen personal Token Plan windows (5-hour, weekly or
  monthly, depending on what the console returns), with reset countdowns.

Qwen reads are tried in a fixed order, with the gateway first:

1. the LiteLLM gateway `/quota/qwen`, which forwards to the bridge container on
   the machine that owns the Qwen session;
2. the local console cookie (`~/.dsh/qwen-console-cookie`) as a host-local
   fallback;
3. the official Bailian CLI (`bl usage token-plan --output json`) as a last resort.

That keeps **one** cookie copy, on one machine. The bridge container serves it and
also carries its own CLI path, so expiry of the cookie no longer means
re-maintaining LiteLLM: fixing the file (or re-running `bl auth login --console`)
on that one host restores every client.

# dsh-balance-readout

DeepSeek balance, MiniMax Token Plan quota, StepFun subscription credits and Qwen Token Plan quota in
the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) Web UI.

[中文说明](README.zh.md)

![Readouts in the Session header and sidebar](docs/pill.png)

```
DS ¥16.14 ↗ · MM 5h31%↻2h30m W32%↻5d23h ↗ · SF 93%↻29d22h ↗ · ⟳
```

- **DeepSeek** (`DS`) — account balance, by currency.
- **MiniMax** (`MM`) — remaining percentage of the current 5-hour and weekly
  Token Plan windows, each with a countdown to its reset.
- **StepFun** (`SF`) — remaining Step Plan subscription credits, as a percentage
  of the plan total; the tooltip also shows credits, plan name and expiry.
- **Qwen** (`QW`) — Qianwen personal Token Plan windows (5-hour, weekly or
  monthly, depending on what the console returns), with reset countdowns.

Qwen reads are tried in a fixed order, so the common path stays fast and the
slow path only runs when it is needed:

1. the mounted console cookie (`~/.dsh/qwen-console-cookie`) — direct request;
2. the LiteLLM gateway `/quota/qwen`, for hosts without the cookie;
3. the official Bailian CLI (`bl usage token-plan --output json`) as a backup.

The CLI keeps its own console session, so it still answers after the cookie and
the gateway both go stale. It is reported as `cli backup` in the UI, runs only on
failure, and needs `bl` on `PATH` (override with `DSH_BALANCE_BL_BIN`). Note that
`bl usage token-plan` requires console authentication: an `sk-sp-...` key alone
is not enough, and OAuth login currently fails at Aliyun with
`Invalid code challenge method specified`, so `bl auth login --console` is the
working way to mint the backup credential.

The wide chat header shows every provider. On a phone (under 720 px) it shows
**only the current model and its provider's remaining amount**, so a StepFun
Session shows `stepfun · 90%↻29d22h` and a DeepSeek Session shows
`V4.1-Flash · ¥16.1`. New Sessions read the staged composer model; existing
Sessions read DSH's shared model directory.

The **sidebar footer always shows all providers**, one full row per provider,
independent of the selected model:

```
DeepSeek  ¥16.14          CNY · local
MiniMax   31%   5h 31% ↻2h30m · week 32% ↻5d23h · gateway
StepFun   89%   1.4B / 1.6B credits · Token Plan Plus Monthly · expires 29d22h · gateway
```

Each readout is a link to that provider's top-up or account page. Hovering shows
the full figures, reset/expiry time and data source; `⟳` forces a refresh.

Every provider now resolves through the LiteLLM gateway first, falling back to a
local key or the CLI only when the gateway cannot answer.

## Warning colours

Each provider carries its own warning state:

| Readout | Condition | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber, bold |
| DeepSeek balance | below 1 | red, bold |
| MiniMax window remaining | 20% or less | amber, bold |
| MiniMax window remaining | 0% | red, bold |
| StepFun subscription remaining | 20% or less | amber, bold |
| StepFun subscription remaining | 0% | red, bold |

The readout polls every 60 seconds. After a failed read it retries every 15
seconds with a fresh provider read (not the cached failure) until it recovers.
Countdowns update every 30 seconds.

## Top-up shortcuts

| Readout | Opens |
|---|---|
| `DS …` | `https://platform.deepseek.com/top_up` |
| `MM …` | `https://platform.minimaxi.com/console/plan` or `https://platform.minimax.io/console/plan` |
| `SF …` | `https://platform.stepfun.ai/account-overview` |
| `QW …` | `https://platform.qianwenai.com/home/analytics/token-plan/individual` |

The Host reports the URLs in the snapshot, so the Client follows whichever
platform answered the quota query.

## Requirements

- DSH 0.2.x with a Web profile (`dsh web`).
- A DeepSeek API key for the balance, a MiniMax Token Plan key for the windows,
  a StepFun Step Plan key for the subscription, and a Qianwen console session
  cookie for Qwen Token Plan quota. The Qwen inference key (`sk-sp-...`) cannot
  read quota; the console API requires a logged-in browser session.

## Install

### With an agent (recommended)

Inside a DSH session the agent installs this bundle with its `plugin_manager`
tool — installing a bundle also installs the package and selects it in the
profile:

```
plugin_manager action=install_bundle target=github:yansinan/dsh-balance
```

Other accepted targets:

| Target | When |
|---|---|
| `github:yansinan/dsh-balance` | straight from this repository |
| `/absolute/path/to/dsh-balance` | a local checkout (linked, so edits are live) |
| `dsh-balance-readout` | after it is published to npm |

The agent can confirm the row is live:

```
plugin_manager action=list_bundles
dsh --profile web --dump-config | grep provider-balance
```

Without the `plugin_manager` tool, use **Plugins → Add plugin** in the DSH UI and
paste one of the targets above. A local directory is linked, so editing the
files changes the plugin without reinstalling.

### By hand, with the CLI

```sh
git clone https://github.com/yansinan/dsh-balance
dsh plugin --profile web add /absolute/path/to/dsh-balance
# then enable the bundle once in Plugins (or with plugin_manager set_bundle)
```

### Credentials

Credentials are **user-owned**: the plugin never asks for them and never writes
them. Put them in the DSH credential store (`$DSH_HOME/.credentials.yaml`):

```yaml
refs:
  DEEPSEEK_API_KEY: sk-...
  MINIMAX_API_KEY: sk-cp-...
  STEPFUN_API_KEY: sk-...
  BAILIAN_CONSOLE_COOKIE: "<optional; the shared cookie file is preferred>"
  BAILIAN_CONSOLE_SECTOKEN: "<optional sec_token from the same console session>"
```

The store is read at request time and watched for edits, so a new value applies
without a restart. A host may also leave these refs unset and use the gateway
fallback below.

## How it works

One package, two halves:

- **Host** (`index.js`) — reads credentials, queries the providers, caches the
  result for 60 seconds (10 seconds after a failure), and serves
  `/api/balance/snapshot`. The route uses DSH's own connection admission, so it
  takes the same browser session cookie as the rest of the Web UI.
- **Client** (`client.js`) — registers the chat-header readout, the New Session
  leading-seat readout and the sidebar footer strip. One shared poll loop feeds
  both surfaces.

Each provider is read **locally first, through the gateway second**:

1. **Local credential** — the provider API is queried directly.
2. **LiteLLM gateway** — when no local key is configured or the direct call
   fails, the Host asks a gateway that holds its own key.

The default gateway is `http://serverhome.tail2e6efb.ts.net/litellm/hermes`;
set `DSH_BALANCE_GATEWAY` in the DSH environment to use another one. The tooltip
marks gateway-sourced values with `(gateway)`.

| Provider | Direct endpoint | Gateway route |
|---|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` | `GET {gateway}/balance/deepseek` |
| MiniMax (Token Plan) | `GET {host}/v1/token_plan/remains` | `GET {gateway}/quota/minimax` |
| MiniMax (pay-as-you-go) | `GET {host}/account/query_balance` | — |
| StepFun (Step Plan) | `GET https://api.stepfun.ai/step_plan/v1/usage` | `GET {gateway}/quota/stepfun` |
| Qwen (Token Plan) | `POST https://cs-data.qianwenai.com/data/api.json` with console Cookie | `POST {gateway}/quota/qwen` → the `gateway/` bridge container |

### Gateway fallback setup

The gateway is a LiteLLM proxy whose `config.yaml` declares pass-through routes
(keyless inside the tailnet, `auth: false`). DeepSeek, MiniMax and StepFun use
three GET routes:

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

With that in place a host needs **no provider key at all**: the local read fails
or is skipped, and the gateway answers.

Qwen needs a small bridge because its console API is form-encoded, and
LiteLLM's generic pass-through re-encodes a form body as JSON — the console then
answers with an anti-bot page. The bridge lives in this repository under
[`gateway/`](gateway) and runs as its own container on the machine that holds the
Qwen session (17 MB image, ~14 MB RAM, standard library only):

```sh
cd gateway
cp .env.example .env           # tailnet bind address, cookie path, uid
printf '%s' "<cookie header>" > /home/dr/.dsh/qwen-console-cookie
chmod 600 /home/dr/.dsh/qwen-console-cookie
docker compose up -d --build
curl http://127.0.0.1:4101/healthz    # {"ok":true,"cookie":true}
```

LiteLLM then only forwards to it, and `config.yaml` hot-reloads on save — no
LiteLLM restart:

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

The bridge resolves `sec_token` itself, keeps the form encoding intact, and
never echoes or logs the cookie. Bind it to a tailnet address; optionally set
`QWEN_BRIDGE_TOKEN` and add an `x-qwen-bridge-token: "os.environ/..."` header to
both routes to require a shared secret.

Without either a local cookie or this route, Qwen is shown as `unconfigured`
with `console-auth-required` instead of a scary failed state.

## Security

- **No credential is stored in this repository.** Every key lives in the DSH
  credential store or the environment of the machine running DSH.
- The browser **never receives a key**: the Host performs the provider requests
  and sends only the numbers on `/api/balance/snapshot`.
- Keys travel in the `Authorization` header, never in a URL, so they cannot end
  up in access logs; errors are reported as a status code plus a short reason.
- Audit a copy of this repository before installing from an unknown source:

  ```sh
  grep -rInE 'sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]\s*\S' . --exclude-dir=.git
  ```

  A clean checkout prints nothing.

## Publishing (optional)

The package is publishable as `dsh-balance-readout` (`publishConfig.access:
public`, no `private` flag). After `npm login`:

```sh
npm publish
```

Then the install target becomes `dsh-balance-readout` for every DSH instance.
Bump `version` in `package.json` before each publish.

## Limitations

- MiniMax reports its plan as a 5-hour window plus a weekly window; there is no
  calendar-day window in that API.
- MiniMax reports usage per model family; the readout shows the `general`
  family (text and image models). Video models are not shown.
- StepFun reports subscription credits, not currency; the tooltip shows the
  credit total and remaining amount.
- Qwen personal Token Plan quota is console-authenticated. The inference key
  cannot read it, and console cookies expire; rewrite
  `~/.dsh/qwen-console-cookie` when the provider reports login required. Both the
  plugin's local read and every host behind the gateway pick the new value up on
  the next poll.
- The mobile header maps model ids to providers: `step*` → StepFun,
  `deepseek*` → DeepSeek, `minimax`/`cheep`/`subscripe` → MiniMax, `qwen*` →
  Qwen. An unknown model shows no quota rather than guessing.
- The readouts are Web UI surfaces, so a headless profile shows nothing.
- Thresholds are constants at the top of `client.js` (`MONEY_WARN`,
  `MONEY_DANGER`, `PERCENT_WARN`).

## License

MIT — see [LICENSE](LICENSE).
