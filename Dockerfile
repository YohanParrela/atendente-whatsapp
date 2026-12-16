FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# O build só importa os módulos, não conecta no banco.
RUN DATABASE_URL=postgres://build npm run build
ENV NODE_ENV=production
USER node
