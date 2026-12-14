"""Gemini monthly spend aggregate, mounted inside the LiteLLM proxy.

Google publishes no balance or remaining-quota endpoint for AI Studio keys, so
the only real signal is what this proxy already recorded:
``LiteLLM_SpendLogs.spend`` (USD) per request. This module turns that into the
budget readout the plugin shows.

It is mounted at ``/spend/gemini`` by ``start_litellm_with_metrics.py`` — the same
hook that mounts ``/metrics`` — so there is no extra container, no extra port,
and no nginx change. Mounts are created at startup, so the route appears the next
time the container starts.

Budget: ``GEMINI_BUDGET_USD`` (default 10 USD) per calendar month in
Asia/Shanghai. Displayed in CNY using ``GEMINI_USD_CNY`` (default 7.2).
"""
from __future__ import annotations

import os
import time

import psycopg
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

BUDGET_USD = float(os.environ.get('GEMINI_BUDGET_USD', '10'))
USD_CNY = float(os.environ.get('GEMINI_USD_CNY', '7.2'))
CACHE_SECONDS = int(os.environ.get('GEMINI_SPEND_CACHE_SECONDS', '55'))

SQL = """
select
  coalesce(sum(spend) filter (where "startTime" >= date_trunc('month', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai'), 0) as month_usd,
  coalesce(sum(spend) filter (where "startTime" >= date_trunc('day', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai'), 0) as day_usd,
  count(*) filter (where "startTime" >= date_trunc('month', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') as month_calls
from "LiteLLM_SpendLogs"
where model ilike 'gemini/%'
"""

_cache: dict[str, object] = {'at': 0.0, 'value': None}


def build_payload() -> dict:
    """Sum this calendar month's Gemini spend and express the budget in CNY."""
    import psycopg as _psycopg

    with _psycopg.connect(os.environ['DATABASE_URL']) as conn:
        with conn.cursor() as cur:
            cur.execute(SQL)
            month_usd, day_usd, calls = cur.fetchone()
    month_usd = float(month_usd)
    day_usd = float(day_usd)
    budget_cny = BUDGET_USD * USD_CNY
    spent_cny = month_usd * USD_CNY
    return {
        'provider': 'gemini',
        'currency': 'CNY',
        'budgetUsd': round(BUDGET_USD, 2),
        'budget': round(budget_cny, 2),
        'rate': USD_CNY,
        'monthSpendUsd': round(month_usd, 4),
        'monthSpend': round(spent_cny, 2),
        'todaySpend': round(day_usd * USD_CNY, 2),
        'remaining': round(max(0.0, budget_cny - spent_cny), 2),
        'percentUsed': round(0.0 if budget_cny <= 0 else min(100.0, spent_cny / budget_cny * 100), 1),
        'calls': int(calls),
    }


async def spend(_request):
    now = time.time()
    if _cache['value'] is None or now - float(_cache['at']) > CACHE_SECONDS:
        try:
            _cache['value'] = build_payload()
            _cache['at'] = now
        except Exception as error:  # noqa: BLE001 - report a short reason only
            return JSONResponse({'error': f'{type(error).__name__}: {str(error)[:160]}'}, status_code=502)
    return JSONResponse(_cache['value'])


def mount_litellm_app(target) -> None:
    """Mount onto the running proxy app (same pattern as Prometheus /metrics)."""
    target.mount('/spend/gemini', Starlette(routes=[Route('/', spend, methods=['GET'])]))
