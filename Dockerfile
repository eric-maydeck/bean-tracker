# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-slim AS runtime
LABEL org.opencontainers.image.source=https://github.com/eric-maydeck/bean-tracker
# Debian security fixes land before the node image is rebuilt (e.g. zlib CVE-2026-85091); take them so the
# release scan passes. ponytail: the layer is cached by its text, so a later fix needs a fresh base or a cache bust.
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
# --ignore-scripts: `prepare` (husky) is a devDependency-only concern and
# isn't installed under --omit=dev, so running it here fails with "husky:
# not found". No runtime dependency needs an install script either.
COPY package.json package-lock.json ./
# The runtime never calls npm; dropping it keeps its bundled dependencies out of the image (and its CVE scan).
RUN npm ci --omit=dev --ignore-scripts \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /app/build ./build
# The command line tools (docker exec ... node scripts/accounts.ts, bq-account.ts) run the TypeScript directly; they
# import only src/lib (plus prod dependencies). ponytail: whole directory, not just the files in their import graphs.
COPY --from=build /app/scripts/accounts.ts /app/scripts/bq-account.ts ./scripts/
COPY --from=build /app/src/lib ./src/lib
EXPOSE 3000
USER node
CMD ["node", "build/index.js"]
