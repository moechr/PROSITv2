# Produktions-Image für den SvelteKit/adapter-node-Client (Ebene 12 /
# Demo-Deployment, siehe docs/architecture.md und
# infra/docker-compose.demo.yml).
#
# VITE_API_BASE_URL als Build-ARG statt aus der eingecheckten
# `.env.production` -- die zeigt fest auf https://prosit.moehome.de/api
# (das echte Produktivsystem) und bleibt für dessen eigenen Build
# unangetastet. Vite überschreibt einen bereits in `process.env` gesetzten
# Wert NICHT durch eine `.env`-Datei (die füllt nur fehlende Werte auf) --
# ein hier per `--build-arg` gesetzter Wert (z. B. https://demo.moehome.de/api
# fürs Demo-Compose) gewinnt deshalb zuverlässig gegen die Datei, ohne sie
# anfassen zu müssen.
FROM node:20-alpine AS build
WORKDIR /app
ARG VITE_API_BASE_URL
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
# Gleiches Muster wie VITE_API_BASE_URL oben, gleicher Grund: der Build-Kontext
# hier ist auf apps/web beschränkt (docker-compose.demo.yml), das Repo-`.git`
# liegt außerhalb und ist innerhalb des Builds grundsätzlich nicht sichtbar --
# egal, was in .dockerignore steht. `infra/demo-deploy.sh` ermittelt den SHA
# deshalb VOR dem Build (voller Repo-Zugriff dort) und reicht ihn hier durch.
# Ohne gesetztes ARG fällt vite.config.ts auf einen lokalen `git rev-parse`
# zurück (im Container ohnehin wirkungslos mangels .git), zuletzt auf die
# bisherige zeitbasierte Kennung.
ARG GIT_SHA
ENV GIT_SHA=${GIT_SHA}
# Übungs-/Demo-Bau: Name und Farbe der installierten App (siehe vite.config.ts).
# Leer = Festbetrieb.
ARG PROSIT_INSTANZ
ENV PROSIT_INSTANZ=${PROSIT_INSTANZ}
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/build ./build
EXPOSE 5183
CMD ["node", "build/index.js"]
