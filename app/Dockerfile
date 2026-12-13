# 빌드 컨텍스트는 저장소 루트입니다: docker build -f app/Dockerfile .
FROM node:24 AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY app/package.json app/
RUN npm ci -w app
COPY app app
RUN npm run build -w app

FROM node:24
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json package-lock.json ./
COPY app/package.json app/
RUN npm ci -w app --omit=dev
COPY --from=build /repo/app/dist app/dist
COPY app/migrations app/migrations
COPY app/public app/public
WORKDIR /repo/app
EXPOSE 3000
CMD ["node", "dist/main.js"]
