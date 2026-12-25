# syntax=docker/dockerfile:1
#
# The moot image. Build it from the repository root:
#   docker build -f deploy/docker/Dockerfile -t moot .

ARG BUN_VERSION=1.4.5
ARG DEBIAN_RELEASE=trixie

# ---- the binary, with the web app inside
FROM oven/bun:${BUN_VERSION}-slim AS build
WORKDIR /src
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
RUN bun scripts/build.ts --out /out/moot

# ---- what runs
FROM debian:${DEBIAN_RELEASE}-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 moot \
 && useradd --system --uid 10001 --gid moot --home-dir /data --shell /usr/sbin/nologin moot \
 && install -d -o moot -g moot -m 0700 /data
COPY --from=build --chmod=0755 /out/moot /usr/local/bin/moot
ENV MOOT_ADDR=0.0.0.0:8484 MOOT_DATA=/data HOME=/data
WORKDIR /data
VOLUME /data
USER 10001:10001
EXPOSE 8484
# No curl in the image: bash can open a socket itself.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8484 && printf 'GET /healthz HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && head -n1 <&3 | grep -q ' 200 '"]
ENTRYPOINT ["/usr/local/bin/moot"]
CMD ["serve"]
