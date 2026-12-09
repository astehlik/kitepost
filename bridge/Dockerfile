FROM node:26-alpine AS deps
# Node.js 25 and later no longer ship corepack.
RUN npm install -g corepack@0.37.0 && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM node:26-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 STATIC_DIR="" TRUST_PROXY=1
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json server.mjs local.mjs ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
# Arguments go to the bridge, e.g. `docker run <image> --origin <url> --host 0.0.0.0` for a local bridge.
ENTRYPOINT ["node", "server.mjs"]
