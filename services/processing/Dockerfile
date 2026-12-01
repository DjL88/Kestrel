# InFlight processing service. Build from the repository root so the shared maths in src/ and the RAW crate are included:
#   docker build -f services/processing/Dockerfile -t inflight-processing .
#   docker run --rm -p 127.0.0.1:8787:8080 -e INFLIGHT_PROCESSING_TOKEN=<a long random value> inflight-processing
# Nothing here deploys anything. Deployment needs the owner's approval (see services/processing/README.md).

# 1. The native RAW develop (crates/kestrel-raw, bin inflight-develop16): InFlight's own pipeline, built for this
#    machine, using every core. Same 16-bit samples as the WebAssembly the app runs (services/processing/test/fast.test.ts).
FROM rust:1.91-slim-bookworm AS native
WORKDIR /build
COPY crates/kestrel-raw ./crates/kestrel-raw
RUN cd crates/kestrel-raw && cargo build --release --locked --bin inflight-develop16 \
 && strip target/release/inflight-develop16

# 2. The service (Node 22, glibc to match the native program).
FROM node:22-bookworm-slim
WORKDIR /app
# The shared src/ files are ES modules with extensionless imports; without this marker Node loads them as CommonJS
# (same fix as services/cloud-runner/Dockerfile).
RUN echo '{"type":"module"}' > package.json
COPY src/core ./src/core
# src/core reaches one engine guard (autoRenderSupervisor -> regionalDetailGuard); without it the image does not start.
COPY src/engine/regionalDetailGuard.ts ./src/engine/regionalDetailGuard.ts
COPY src/v3/contract.ts ./src/v3/contract.ts
COPY src/v3/engine/helpers.ts ./src/v3/engine/helpers.ts
COPY src/providers/wasiShim.ts ./src/providers/wasiShim.ts
# The WebAssembly decoder stays as the fallback when the native program cannot run.
COPY src/assets/wasm/kestrel_raw.wasm ./src/assets/wasm/kestrel_raw.wasm
COPY --from=native /build/crates/kestrel-raw/target/release/inflight-develop16 /usr/local/bin/inflight-develop16
COPY services/processing/package.json ./services/processing/
RUN cd services/processing && npm install --include=dev --no-audit --no-fund
COPY services/processing/src ./services/processing/src
WORKDIR /app/services/processing
# INFLIGHT_PROCESSING_DIRECT_MB=32: Cloud Run's request limit; larger originals use the two-step upload.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 INFLIGHT_PROCESSING_DIRECT_MB=32
USER node
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/main.ts"]
