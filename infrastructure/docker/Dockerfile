FROM debian:bookworm-slim AS whisper-build
ARG WHISPER_VERSION=v1.9.6
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git cmake g++ make \
    && rm -rf /var/lib/apt/lists/* \
    && git clone --depth 1 --branch "${WHISPER_VERSION}" https://github.com/ggml-org/whisper.cpp.git /src/whisper \
    && cmake -S /src/whisper -B /src/whisper/build -DCMAKE_BUILD_TYPE=Release \
       -DBUILD_SHARED_LIBS=OFF -DGGML_BACKEND_DL=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF \
    && cmake --build /src/whisper/build --target whisper-cli -j2

FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/database/package.json packages/database/
COPY packages/shared/package.json packages/shared/
COPY packages/config/package.json packages/config/
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY . .

FROM dependencies AS server
COPY --from=whisper-build /src/whisper/build/bin/whisper-cli /usr/local/bin/whisper-cli
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ffmpeg \
    && rm -rf /var/lib/apt/lists/*
RUN npm run build -w @platform/database && npm run build -w @platform/server
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "apps/server/dist/main.js"]

FROM dependencies AS web
ENV API_ORIGIN=http://server:4000
RUN npm run build -w @platform/web
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "run", "start", "-w", "@platform/web", "--", "--hostname", "0.0.0.0"]
