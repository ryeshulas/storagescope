FROM python:3.12-slim

# btrfs-progs measures snapshot space; coreutils 'stat' is already present
RUN apt-get update \
 && apt-get install -y --no-install-recommends btrfs-progs \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY VERSION .
COPY app ./app

ENV SCAN_ROOT=/scan \
    DATA_DIR=/data \
    PORT=8080 \
    PYTHONUNBUFFERED=1
EXPOSE 8080
VOLUME ["/data"]

# commit the image was built from, shown next to the version on the page
ARG BUILD_SHA=
ENV BUILD_SHA=${BUILD_SHA}

HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD python -c "import urllib.request,os;urllib.request.urlopen('http://127.0.0.1:%s/api/status'%os.environ.get('PORT','8080'))" || exit 1

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --no-access-log"]
