# The bridge needs nothing beyond the Python standard library, so the whole
# image is a slim interpreter plus the single script. Roughly 65 MB unpacked.
FROM python:3.13-alpine

RUN apk add --no-cache ca-certificates

WORKDIR /app
COPY --chmod=644 qwen-quota-bridge.py /app/qwen_quota_bridge.py

ENV PYTHONUNBUFFERED=1 \
    QWEN_BRIDGE_PORT=4101 \
    QWEN_BRIDGE_BIND=0.0.0.0 \
    QWEN_BRIDGE_COOKIE_FILE=/run/qwen-bridge/cookie

EXPOSE 4101

HEALTHCHECK --interval=60s --timeout=5s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:4101/healthz',timeout=4)" || exit 1

CMD ["python", "/app/qwen_quota_bridge.py"]
