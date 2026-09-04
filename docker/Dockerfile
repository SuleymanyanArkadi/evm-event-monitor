# Multi-stage build: compile TypeScript once, ship only the runtime output.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npx prisma generate
RUN npm run build
# tsc doesn't copy non-.ts files — the ABI JSON files load at runtime from
# ../abis relative to the compiled module, so they need to sit next to dist/.
RUN cp -r src/abis dist/abis

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# `npm ci --omit=dev` above installs @prisma/client fresh (ungenerated) since
# `prisma generate`'s CLI is a devDependency — overwrite it with the build
# stage's already-generated client instead of running generate again here.
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY prisma ./prisma

# Entrypoint (run-indexer.js / run-api.js / run-bot.js) is chosen per service in
# docker-compose.yml's `command:` — this image is shared across all three.
CMD ["node", "dist/run-api.js"]
