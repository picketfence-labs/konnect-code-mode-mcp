FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS dependencies
WORKDIR /app/chat-ui
COPY chat-ui/package.json chat-ui/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
WORKDIR /app/chat-ui
COPY --from=dependencies /app/chat-ui/node_modules ./node_modules
COPY chat-ui .
COPY shared /app/shared
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
LABEL org.opencontainers.image.source="https://github.com/picketfence-labs/konnect-code-mode-mcp"
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/chat-ui/.next/standalone ./
COPY --from=build /app/chat-ui/.next/static ./chat-ui/.next/static
COPY --from=build /app/chat-ui/public ./chat-ui/public
# Private exec client must remain a real module outside the Next standalone bundle.
COPY --from=build /app/shared ./shared
USER 10001:10001
EXPOSE 3000
CMD ["node", "chat-ui/server.js"]
