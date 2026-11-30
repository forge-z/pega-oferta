FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# Janela anti-ban (horario_inicio/fim) e "envios de hoje" usam a hora local do processo
ENV TZ=America/Sao_Paulo

COPY package.json package-lock.json* ./
RUN npm install --include=dev

COPY . .
RUN npm run build

WORKDIR /app/servicos/whatsapp
RUN npm install --include=dev

WORKDIR /app
ENV NODE_ENV=production
EXPOSE 3000
CMD ["bash", "/app/docker/entrada.sh"]
