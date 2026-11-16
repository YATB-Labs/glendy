# The media processor for video to carousel: ffmpeg behind a small HTTP server. Built and deployed by Wrangler
# (`containers` in wrangler.jsonc); the MediaProcessor Durable Object in src/server/carousel/processor.ts runs it.
FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.mjs .

ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]
