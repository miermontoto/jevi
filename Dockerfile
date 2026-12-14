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
COPY packages/foods/package.json packages/foods/
COPY platform/ platform/
RUN pnpm install --frozen-lockfile

# foods.sqlite (ciqual + usda, solo lectura) antes del resto: su capa solo se rehace si cambian foods o contracts.
# las fuentes (~80 MB, fijadas por sha256 en sources.json) se descargan a una caché de buildkit que sobrevive
# entre builds; nunca entran en el repo ni en la imagen
COPY packages/contracts/ packages/contracts/
COPY packages/foods/ packages/foods/
RUN --mount=type=cache,id=jevi-foods-sources,target=/foods-cache \
  pnpm foods:build --out /app/foods/foods.sqlite --cache /foods-cache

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
# fuera de /app/data: el volumen de datos taparía la base que trae cada imagen
COPY --from=build /app/foods/foods.sqlite /app/foods/foods.sqlite

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV FOODS_DB_PATH=/app/foods/foods.sqlite

# sonda con bash + /dev/tcp (la imagen slim no trae curl ni wget; /bin/sh es dash, sin /dev/tcp):
# sano = primera línea con 200; un puerto cerrado falla en el connect y un servidor colgado agota el timeout
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD bash -c 'exec 3<>/dev/tcp/127.0.0.1/${PORT:-3000} && printf "GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n" >&3 && head -1 <&3 | grep -q " 200 "'

CMD ["node", "dist/index.js"]
