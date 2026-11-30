# InFlight processing service. Build from the repository root so the shared maths in src/ is included:
#   docker build -f services/processing/Dockerfile -t inflight-processing .
#   docker run --rm -p 127.0.0.1:8787:8080 -e INFLIGHT_PROCESSING_TOKEN=<a long random value> inflight-processing
# Nothing here deploys anything. Deployment needs the owner's approval (see services/processing/README.md).
FROM node:22-alpine
WORKDIR /app
# The shared src/ files are ES modules with extensionless imports; without this marker Node loads them as CommonJS
# (same fix as services/cloud-runner/Dockerfile).
RUN echo '{"type":"module"}' > package.json
COPY src/core ./src/core
COPY src/v3/contract.ts ./src/v3/contract.ts
COPY src/v3/engine/helpers.ts ./src/v3/engine/helpers.ts
COPY src/providers/wasiShim.ts ./src/providers/wasiShim.ts
COPY src/assets/wasm/kestrel_raw.wasm ./src/assets/wasm/kestrel_raw.wasm
COPY services/processing/package.json ./services/processing/
RUN cd services/processing && npm install --include=dev --no-audit --no-fund
COPY services/processing/src ./services/processing/src
WORKDIR /app/services/processing
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/main.ts"]
