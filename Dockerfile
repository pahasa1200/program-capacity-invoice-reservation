FROM node:22-alpine
WORKDIR /app

# Install all deps (dev deps are needed to build TS and to run seed via ts-node).
COPY package*.json ./
RUN npm ci

# Build the app. tsconfig.build.json narrows the build to src/ so the entrypoint
# is emitted at dist/main.js (scripts/ are run separately via ts-node).
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

COPY docker/entrypoint.sh ./docker/entrypoint.sh
RUN chmod +x ./docker/entrypoint.sh

EXPOSE 3000
ENTRYPOINT ["./docker/entrypoint.sh"]
