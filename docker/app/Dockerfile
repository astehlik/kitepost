# syntax=docker/dockerfile:1

FROM rust:1.100-slim@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578 AS wasm-toolchain
# ring and SQLite are compiled to wasm32 with clang. Installing it from the Debian snapshot the
# base image was built from (noted above each URIs line) pins its version to the image digest.
RUN sed -i -e '/^# http:\/\/snapshot.debian.org\//{s/^# /URIs: /;h;d}' -e '/^URIs: http:\/\/deb.debian.org\//g' \
      /etc/apt/sources.list.d/debian.sources \
 && ! grep -q deb.debian.org /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends clang llvm && rm -rf /var/lib/apt/lists/*
ENV CC_wasm32_unknown_unknown=clang AR_wasm32_unknown_unknown=llvm-ar
WORKDIR /src
COPY core/rust-toolchain.toml core/Cargo.toml core/
COPY scripts/wasm-bindgen-version.sh scripts/
RUN cd core && rustup toolchain install \
 && cargo install wasm-bindgen-cli --version "$(../scripts/wasm-bindgen-version.sh)" --locked

FROM wasm-toolchain AS wasm
COPY build-wasm.sh ./
COPY core/ core/
RUN ./build-wasm.sh

FROM node:26-alpine AS web
# Node.js 25 and later no longer ship corepack.
RUN npm install -g corepack@0.37.0 && corepack enable
WORKDIR /src/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
COPY --from=wasm /src/web/src/wasm src/wasm
# For build.json; the context has no .git.
ARG POSTMAENNCHE_COMMIT POSTMAENNCHE_REPOSITORY
RUN pnpm run build
# The CSP allows the inline scripts of index.html by their hashes; the webxdc apps get their own.
COPY docker/app/default.conf.template /src/
RUN node -e "const fs = require('fs'); const f = '/src/default.conf.template'; \
  const { inlineScriptHashes: hashes, webxdcCsp } = require('./dist/build.json'); \
  if (!hashes?.length || !webxdcCsp || webxdcCsp.includes('\"')) process.exit(1); \
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('__INLINE_SCRIPT_HASHES__', hashes.map(h => \"'\" + h + \"'\").join(' ')) \
    .replace('__WEBXDC_CSP__', webxdcCsp))"

# docker buildx build --target web-out --output <dir> exports the web client for comparison.
FROM scratch AS web-out
COPY --from=web /src/web/dist /

FROM nginxinc/nginx-unprivileged:1.31-alpine
ENV BRIDGE_URL=../bridge \
    DEFAULT_RELAY= \
    HANDOFF_URL=../join/ \
    SIGNUP=open \
    LOCAL_BRIDGE=0 \
    CONNECT_SRC=""
COPY --from=web /src/default.conf.template /etc/nginx/templates/default.conf.template
COPY --chmod=0755 docker/app/16-local-bridge.envsh /docker-entrypoint.d/
COPY --from=web /src/web/dist /usr/share/nginx/html
EXPOSE 8080
