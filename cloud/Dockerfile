# The online copy: the app, its server and the simulated drones in one small container.
# The build context is the repository root:  docker build -f cloud/Dockerfile -t live-incident .
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY protocol/package.json protocol/
COPY backend/package.json backend/
COPY simulator/package.json simulator/
COPY incident/package.json incident/
RUN npm ci --workspace backend --workspace simulator --workspace incident --workspace protocol
COPY protocol protocol
COPY backend backend
COPY simulator simulator
COPY incident incident
COPY cloud cloud
RUN VITE_PUBLIC_DEMO=1 npm run build -w incident
RUN for p in backend/src/index.ts:backend simulator/src/index.ts:simulator cloud/practice.ts:practice; do \
      npx esbuild "${p%%:*}" --bundle --platform=node --target=node20 --format=esm --outfile="out/${p##*:}.mjs" \
        --external:bufferutil --external:utf-8-validate \
        --banner:js="import{createRequire as __r}from'node:module';const require=__r(import.meta.url);" || exit 1; \
    done
# The same rules as at home: whatever incident/nginx.conf does not open stays closed here too.
RUN { printf 'worker_processes 1;\npid /tmp/nginx.pid;\nerror_log /dev/stderr warn;\nevents { worker_connections 512; }\nhttp {\ninclude /etc/nginx/mime.types;\nlimit_req_zone $http_x_forwarded_for zone=each:2m rate=30r/s;\nlimit_req zone=each burst=200 nodelay;\naccess_log off;\nsendfile on;\n'; \
      sed -e 's/listen 80;/listen __PORT__;/' -e '/resolver 127/d' -e 's#http://backend:4000#http://127.0.0.1:4000#' incident/nginx.conf; \
      printf '}\n'; } > out/nginx.conf && grep -q 'listen __PORT__' out/nginx.conf && grep -q '127.0.0.1:4000' out/nginx.conf

FROM node:20-alpine
RUN apk add --no-cache nginx
WORKDIR /app
COPY --from=build /app/out/ ./
COPY --from=build /app/incident/dist /usr/share/nginx/html
COPY video/samples /samples
COPY cloud/start.sh ./
ENV DATA_DIR=/data VIDEO_CLIPS=true SIM_URL=http://127.0.0.1:4100 SIM_CONTROL_PORT=4100 CLOSE_EMPTY_AFTER_HOURS=6 NODE_ENV=production
EXPOSE 10000
CMD ["sh", "start.sh"]
