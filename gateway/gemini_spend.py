"""Gemini monthly spend aggregate, mounted inside the existing LiteLLM proxy.

Google exposes no quota API for AI Studio keys, so the budget is tracked from
what this proxy already records: ``LiteLLM_SpendLogs.spend`` (USD) per request.
The endpoint answers in CNY because the budget is set in CNY.

Mounted at /spend/gemini by ``start_litellm_with_metrics.py``, the same hook that
mounts /metrics, so no extra container or proxy hop is involved. Mounts are
created at startup: the route exists once the container has been recreated.
"""
from __future__ import annotations

import os
import time

import psycopg
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

BUDGET_CNY = float(os.environ.get('GEMINI_BUDGET_CNY', '10'))
USD_CNY = float(os.environ.get('GEMINI_USD_CNY', '7.2'))
CACHE_SECONDS = int(os.environ.get('GEMINI_SPEND_CACHE_SECONDS', '55'))

SQL = """
select
  coalesce(sum(spend) filter (where "startTime" >= date_trunc('month', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai'), 0) as month_usd,
  coalesce(sum(spend) filter (where "startTime" >= date_trunc('day', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai'), 0) as day_usd,
  count(*) filter (where "startTime" >= date_trunc('month', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') as month_calls
from "LiteLLM_SpendLogs"
where model ilike 'gemini/%%'
"""

_cache: dict[str, object] = {'at': 0.0, 'value': None}


def read_spend() -> dict:
    with psycopg.connect(os.environ['DATABASE_URL']) as conn:
        with conn.cursor() as cur:
            cur.execute(SQL)
            month_usd, day_usd, calls = cur.fetchone()
    month_cny = float(month_usd) * USD_CNY
    day_cny = float(day_usd) * USD_CNY
    remaining = max(0.0, BUDGET_CNY - month_cny)
    return {
        'provider': 'gemini',
        'currency': 'CNY',
        'budget': round(BUDGET_CNY, 2),
        'rate': USD_CNY,
        'monthSpend': round(month_cny, 2),
        'todaySpend': round(day_cny, 2),
        'remaining': round(remaining, 2),
        'percentUsed': round(0 if BUDGET_CNY <= 0 else min(100.0, month_cny / BUDGET_CNY * 100), 1),
        'calls': int(calls),
    }


async def spend(_request):
    now = time.time()
    if _cache['value'] is None or now - float(_cache['at']) > CACHE_SECONDS:
        try:
            _cache['value'] = read_spend()
            _cache['at'] = now
        except Exception as error:  # noqa: BLE001 - report a short reason only
            return JSONResponse({'error': f'{type(error).__name__}: {str(error)[:160]}'}, status_code=502)
    return JSONResponse(_cache['value'])


def mount_liteLLM_app(target) -> None:
    """Mount onto the running proxy app (same pattern as Prometheus /metrics)."""
    target.mount('/spend/gemini', Starlette(routes=[Route('/', spend, methods=['GET'])]))
