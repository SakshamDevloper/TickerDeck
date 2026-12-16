FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY apps/server/prisma ./apps/server/prisma/
RUN npx prisma@6.19.3 generate --schema apps/server/prisma/schema.prisma
COPY apps/server/ ./apps/server/
RUN npm install --workspace @tickerdeck/server
RUN npm run build --workspace @tickerdeck/server
ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000
CMD ["node", "apps/server/dist/index.js"]
