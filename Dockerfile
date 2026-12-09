FROM node:22-slim AS build
WORKDIR /app

# dependencias de compilación para better-sqlite3
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

# instalar dependencias (platform/ = submódulo con los paquetes @platform/* en fuente ts)
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
# pnpm por corepack: la versión del packageManager de package.json, la misma que en local
RUN corepack enable && corepack install
# un COPY por package.json del workspace: si falta uno, el install congelado no casa con el lockfile
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/metrics/package.json packages/metrics/
COPY platform/ platform/
RUN pnpm install --frozen-lockfile

COPY . .

# build web → static → api (el script build de la raíz)
RUN pnpm build

# --- producción ---
FROM node:22-slim AS production
WORKDIR /app/packages/api

COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/packages/api/node_modules node_modules
COPY --from=build /app/packages/api/dist dist
COPY --from=build /app/packages/api/static static

RUN mkdir -p /app/data

ENV NODE_ENV=production

# sonda con bash + /dev/tcp (la imagen slim no trae curl ni wget; /bin/sh es dash, sin /dev/tcp):
# sano = primera línea con 200; un puerto cerrado falla en el connect y un servidor colgado agota el timeout
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD bash -c 'exec 3<>/dev/tcp/127.0.0.1/${PORT:-3000} && printf "GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n" >&3 && head -1 <&3 | grep -q " 200 "'

CMD ["node", "dist/index.js"]
