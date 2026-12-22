# Build context is the repository root (workspaces need protocol/).
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY protocol/package.json protocol/
COPY incident/package.json incident/
RUN npm ci --workspace incident --workspace protocol
COPY protocol protocol
COPY incident incident

FROM deps AS build
RUN npm run build -w incident

FROM nginx:1.27-alpine
COPY incident/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/incident/dist /usr/share/nginx/html
EXPOSE 80
