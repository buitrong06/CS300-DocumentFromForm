# 1. Base OS + Python runtime (slim ~150MB instead of full Debian ~1GB)
FROM python:3.12-slim

# 2. Python runtime flags: no .pyc files, flush stdout/stderr immediately for container logs
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# 2b. poppler-utils: pdftoppm rasterises Library first-page previews (PDF -> PNG).
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils \
    && rm -rf /var/lib/apt/lists/*

# 3. Working directory inside the image
WORKDIR /app

# 4. Dependency layer (cached until pyproject.toml changes)
COPY pyproject.toml ./
RUN mkdir -p app \
    && pip install --no-cache-dir ".[llm]" \
    && rm -rf app

# 5. Application source & Alembic migrations (changes frequently, placed after pip install)
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app

# 6. Least-privilege non-root user
RUN adduser --disabled-password --gecos "" appuser \
    && mkdir -p /app/storage \
    && chown -R appuser:appuser /app
USER appuser

# 7. Runtime entrypoint (exec makes uvicorn PID 1 for clean SIGTERM; $PORT supports Cloud Run)
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
