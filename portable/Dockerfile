FROM node:22.19.0-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && node portable/assets.mjs seal
# Both inference adapters import existing TS collectors. Keep the locked tsx runtime.
RUN mkdir -p /adapters && cd backend/src && find . -name '*.ts' ! -name '*.test.ts' -exec cp --parents {} /adapters/ \;

FROM python:3.12.14-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 libgomp1 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY ml/requirements.txt ml/
RUN pip install --no-cache-dir --only-binary=:all: -r ml/requirements.txt && pip check
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/contracts packages/contracts
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /adapters backend/src
COPY --from=build /app/frontend/dist frontend/dist
COPY --from=build /app/assets.json ./
COPY package.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY ml ml
COPY portable portable
ENV TZ=UTC PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 NBA_WORK_DIR=/state/work
USER 10001:10001
RUN node portable/assets.mjs verify && node --import tsx -e "require('express')" && python -c "from portable.bundle import runtime; runtime(); import sklearn, scipy" && test ! -e ml/work
CMD ["python","portable/run.py"]
