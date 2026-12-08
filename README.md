# dsh-balance-readout

DeepSeek balance and MiniMax Token Plan quota, right in the chat header of the
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) Web UI.

[中文说明](README.zh.md)

![Readout in the Session header](docs/pill.png)

Two independent readouts sit next to the Session title:

```
DS ¥12.87 ↗   ·   MM 5h 0% ↻1h3m · week 56% ↻6d10h ↗   ⟳
```

- **DeepSeek** (`DS`) — the account balance of the API key, by currency.
- **MiniMax** (`MM`) — the remaining percentage of each Token Plan window
  (current 5-hour window and weekly window), with a countdown to the next
  refresh (`↻1h3m` = 1 hour 3 minutes left in that window).

Each readout carries **its own warning state**, so a spent MiniMax window never
dims the DeepSeek number and vice versa:

| Readout | Condition | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber, bold |
| DeepSeek balance | below 1 | red, bold |
| MiniMax window remaining | 20% or less | amber, bold |
| MiniMax window remaining | 0% | red, bold |

On a narrow header — a phone, under 720 px — the readout drops to one decimal,
short labels and keeps the countdowns: `¥12.1 · 0%↻16m W56%↻6d9h` (Chinese UI:
`周56%↻6d9h`), without arrows or the refresh button; both readouts stay links. A
header too narrow even for that truncates with an ellipsis instead of clipping a
glyph.

Each readout is a **link**: clicking it opens that provider's top-up page in a
new tab. Hovering shows every figure with its exact reset moment, `⟳` forces a
refresh. The readout polls every 60 seconds, and after a failed read it retries
every 15 seconds — with a fresh provider read, not the cached failure — until it
recovers. Countdowns update every 30 seconds.

### Top-up shortcuts

| Readout | Opens |
|---|---|
| `DS …` | `https://platform.deepseek.com/top_up` |
| `MM …` | the MiniMax console plan page — `https://platform.minimaxi.com/console/plan` for the Chinese platform, `https://platform.minimax.io/console/plan` for the international one |

The Host reports both URLs in the snapshot, so the Client hardcodes no platform
domain and follows whichever platform answered the quota query.

## Requirements

- DSH 0.2.x with a Web profile (`dsh web`).
- A DeepSeek API key for the balance and a MiniMax key for the quota. The
  MiniMax key must be a **Token Plan** subscription key; a pay-as-you-go key has
  no windows and is shown as a balance instead.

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

The agent can then confirm the row is live and see the readout in a session:

```
plugin_manager action=list_bundles            # the bundle appears as enabled
dsh --profile web --dump-config | grep provider-balance
```

Without the `plugin_manager` tool, the same install is **Plugins → Add plugin**
in the DSH UI: paste one of the targets above. Installing from a local directory
links it, so editing the files changes the plugin without reinstalling.

### By hand, with the CLI

```sh
# a checkout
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
```

The credential store is read at request time and watched for edits, so a new
value applies without a restart. A MiniMax key belongs to one platform only;
the bundle remembers the host that last answered and otherwise tries the
international hosts before the Chinese ones, skipping a host that answers
`invalid api key`.

## How it works

One package, two halves:

- **Host** (`index.js`) — reads the credentials, queries the providers, caches
  the result for 60 seconds, and serves it on `/api/balance/snapshot`. The route
  authorizes the request with DSH's own connection admission, so it takes the
  same browser session cookie as the rest of the Web UI.
- **Client** (`client.js`) — a small module registering into the
  `conversation.session.header.actions` slot, rendering the two readouts.

Each provider is read **locally first, through the gateway second**:

1. **Local credential** — the provider API is queried directly.
2. **LiteLLM gateway** — when no local key is configured or the direct call
   fails, the Host asks a gateway that holds its own key:
   `GET {gateway}/quota/minimax` and `GET {gateway}/balance/deepseek`.

The default gateway is `http://serverhome.tail2e6efb.ts.net/litellm/hermes`;
set `DSH_BALANCE_GATEWAY` in the DSH environment to use another one. The tooltip
marks gateway-sourced values with `(gateway)`.

| Provider | Direct endpoint | Gateway route |
|---|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` | `GET {gateway}/balance/deepseek` |
| MiniMax (Token Plan) | `GET {host}/v1/token_plan/remains` | `GET {gateway}/quota/minimax` |
| MiniMax (pay-as-you-go) | `GET {host}/account/query_balance` | — |

### Gateway fallback setup

The gateway is a LiteLLM proxy whose `config.yaml` declares two pass-through
routes (keyless inside the tailnet, `auth: false`):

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
```

With that in place a host needs **no provider key at all**: the local read fails
or is skipped, and the gateway answers.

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
- The readout is a Web UI surface, so a headless profile shows nothing.
- Thresholds are constants at the top of `client.js` (`MONEY_WARN`,
  `MONEY_DANGER`, `PERCENT_WARN`).

## License

MIT — see [LICENSE](LICENSE).
