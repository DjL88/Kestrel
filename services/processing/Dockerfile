# InFlight processing service. Build from the repository root so the shared maths in src/ and the RAW crate are included:
#   docker build -f services/processing/Dockerfile -t inflight-processing .
#   docker run --rm -p 127.0.0.1:8787:8080 -e INFLIGHT_PROCESSING_TOKEN=<a long random value> inflight-processing
# Nothing here deploys anything. Deployment needs the owner's approval (see services/processing/README.md).
# Analyse models (POST /v1/analyse) are baked into the image by default (owner, 1 Dec 2026: models in the package, not
# an extra download): fetched once at build time from their pinned sources and checked by SHA-256 (about 220 MB; never
# in Git). The build fails if SigLIP 2, RF-DETR or SAM 2.1 cannot be baked (INFLIGHT_BAKE_REQUIRE). BioCLIP 2 is baked
# too when the models bucket has it, and is reported unavailable until then; the app then runs it on the device.
#   docker build --build-arg INFLIGHT_BAKE_MODELS=0 ...   a smaller image with no models (the service does not analyse
#                                                         unless started with -e INFLIGHT_MODELS_FETCH=1 on a volume)

# 1. The native RAW develop (crates/kestrel-raw, bin inflight-develop16): InFlight's own pipeline, built for this
#    machine, using every core. Same 16-bit samples as the WebAssembly the app runs (services/processing/test/fast.test.ts).
FROM rust:1.91-slim-bookworm AS native
WORKDIR /build
COPY crates/kestrel-raw ./crates/kestrel-raw
RUN cd crates/kestrel-raw && cargo build --release --locked --bin inflight-develop16 --bin inflight-jpeg \
 && strip target/release/inflight-develop16 target/release/inflight-jpeg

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
# SigLIP 2's label vectors (committed, about 160 KB): only the image half of the model runs here, as on the device.
COPY src/assets/siglip2/vectors.json ./src/assets/siglip2/vectors.json
# The WebAssembly decoder stays as the fallback when the native program cannot run.
COPY src/assets/wasm/kestrel_raw.wasm ./src/assets/wasm/kestrel_raw.wasm
COPY --from=native /build/crates/kestrel-raw/target/release/inflight-develop16 /usr/local/bin/inflight-develop16
# InFlight's JPEG encoder (crates/kestrel-raw/src/jpeg_encode.rs): the same bytes as the app saves on every platform.
COPY --from=native /build/crates/kestrel-raw/target/release/inflight-jpeg /usr/local/bin/inflight-jpeg
COPY services/processing/package.json ./services/processing/
# onnxruntime-node for the analyse models: CPU only (no CUDA download), and only this platform's binaries (about 50 MB
# instead of 560 MB).
RUN cd services/processing && ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install --include=dev --no-audit --no-fund \
 && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32 \
 && rm -f node_modules/onnxruntime-node/bin/napi-v*/linux/*/libonnxruntime_providers_cuda.so node_modules/onnxruntime-node/bin/napi-v*/linux/*/libonnxruntime_providers_tensorrt.so
COPY services/processing/src ./services/processing/src
WORKDIR /app/services/processing
ARG INFLIGHT_BAKE_MODELS=1
ARG INFLIGHT_BAKE_REQUIRE="labels boxes outline"
# The baked files stay owned by root (read-only to the service user); only the folder itself is the service's, for an
# optional fetch at start.
RUN mkdir -p /models \
 && if [ "$INFLIGHT_BAKE_MODELS" = "1" ]; then INFLIGHT_MODELS_DIR=/models INFLIGHT_BAKE_REQUIRE="$INFLIGHT_BAKE_REQUIRE" NODE_USE_ENV_PROXY=1 node --import tsx src/fetchModels.ts; fi \
 && chown node:node /models
# INFLIGHT_PROCESSING_DIRECT_MB=32: Cloud Run's request limit; larger originals use the two-step upload.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 INFLIGHT_PROCESSING_DIRECT_MB=32 INFLIGHT_MODELS_DIR=/models
USER node
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/main.ts"]
