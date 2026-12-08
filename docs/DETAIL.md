# Balance and quota

Shows what the configured providers have left, in the chat header of the Web UI.

## What it shows

Two independent readouts in the Session header row, next to the Session title:

```
DS ¥13.95 ↗   ·   MM 5h 0% ↻1h3m · week 56% ↻6d10h ↗   ⟳
```

- **DeepSeek** — the account balance of the DeepSeek API key.
- **MiniMax** — the remaining percentage of each Token Plan window, followed by
  a countdown to that window's next refresh.

On a narrow header (under 720 px) the readout switches to a compact form —
one decimal, short labels, countdowns kept (`¥12.1 · 0%↻16m W56%↻6d9h`), no
arrows or refresh button — and truncates with an ellipsis rather than clipping a
glyph when even that does not fit.

Each readout carries its own warning state and links to that provider's top-up
page (DeepSeek: `platform.deepseek.com/top_up`; MiniMax: the console plan page of
the platform that answered). Hovering lists every figure with its exact reset
moment, `⟳` forces a refresh, the readout polls every 60 seconds, and a failed
read retries every 15 seconds with a fresh provider read until it recovers. The
countdowns tick every 30 seconds.

## Where the numbers come from

| Provider | Source |
|---|---|
| DeepSeek | `GET https://api.deepseek.com/user/balance` with the API key |
| MiniMax (Token Plan) | `GET {host}/v1/token_plan/remains` with the subscription key |
| MiniMax (pay-as-you-go) | `GET {host}/account/query_balance` with the API key |

Each provider is read locally first and through a LiteLLM gateway second: when
no local key is configured (or the direct call fails), the Host asks
`{gateway}/quota/minimax` and `{gateway}/balance/deepseek`. The gateway defaults
to `http://serverhome.tail2e6efb.ts.net/litellm/hermes` and can be changed with
`DSH_BALANCE_GATEWAY`; the tooltip marks such values with `(gateway)`.

The Host half of this bundle owns the credentials and performs the requests;
the browser only receives the resulting numbers through `/api/balance/snapshot`,
authorized by the same browser session cookie the rest of the Web UI uses. Keys
travel in the `Authorization` header, never in a URL, and are never logged.

## Credentials

The bundle reads the DSH credential store:

- DeepSeek: `DEEPSEEK_API_KEY`
- MiniMax: `MINIMAX_API_KEY`, then `MINIMAX_CN_API_KEY`, then `MINIMAX_SUBSCRIPTION_KEY`

Add them under `refs:` in `$DSH_HOME/.credentials.yaml`, or through any surface
that writes a credential reference.

A MiniMax key belongs to exactly one platform. The bundle tries the last host
that answered first and otherwise walks the international hosts before the
Chinese ones, skipping a host that answers "invalid api key".

## Warning colours

The readout colours itself from how much is left:

| Readout | Condition | Colour |
|---|---|---|
| DeepSeek balance | below 5 | amber (warning) |
| DeepSeek balance | below 1 | red (critical) |
| MiniMax window remaining | 20% or less | amber (warning) |
| MiniMax window remaining | 0% | red (critical) |

Each readout is tinted and bolded on its own, so a spent MiniMax window never
dims the DeepSeek number and vice versa.

## Limitations

- MiniMax reports its plan as a 5-hour window plus a weekly window; there is no
  calendar-day window in that API, so "today" is the current 5-hour window.
- MiniMax reports usage per model family; the readout shows the `general`
  family (text and image models). Video models are not shown.
- A window's remaining percentage is the provider's own figure; the used and
  total counts are kept for the tooltip only when the provider reports them.
- The readout is a Web UI surface. The headless profile has no chat header, so
  nothing is shown there.
