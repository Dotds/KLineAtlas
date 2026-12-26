FROM node:22-bookworm-slim AS node
FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libstdc++6 tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 atlas
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /opt/atlas/service
COPY service/requirements.lock ./
RUN python -m pip install --no-cache-dir --requirement requirements.lock && node --version
COPY engine.js chart.js studies.js /opt/atlas/
COPY service/atlas_service/ ./atlas_service/
USER atlas
RUN python -m atlas_service.cli --help >/dev/null && test -s atlas_service/static/desk.js \
    && test -s atlas_service/static/desk.html \
    && test -s atlas_service/static/subscription.js && node --check atlas_service/subscription.cjs \
    && test -s atlas_service/migrations/008_worker_health.sql \
    && echo '{"rows":[],"tick":1}' | node atlas_service/structure.cjs
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request as u;u.urlopen('http://127.0.0.1:8080/healthz',timeout=3).close()"
CMD ["python","-m","uvicorn","atlas_service.main:app","--host","0.0.0.0","--port","8080","--no-server-header","--no-access-log"]
