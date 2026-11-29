# tpEVI_GP - imagen de la API/frontend Node.js
# Version fija (no :latest) para que el despliegue sea reproducible.
FROM node:22.23-alpine3.24

WORKDIR /app

# 1) Dependencias primero: aprovecha la cache de capas de Docker.
#    package-lock.json permite usar npm ci (instalacion determinista).
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# 2) Codigo de la aplicacion.
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public

ENV NODE_ENV=production \
    PORT=3000

# El proceso NO corre como root dentro del contenedor.
USER node

EXPOSE 3000

STOPSIGNAL SIGTERM

CMD ["node", "src/server.js"]
