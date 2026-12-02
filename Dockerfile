FROM node:20-slim AS web
WORKDIR /w
COPY package.json vite.config.js index.html ./
COPY main.jsx App.jsx api.js styles.css certificate.js src/
COPY . /ctx
RUN mkdir -p public && cp /ctx/logo.jpg public/ ; cp /ctx/ataturk.* public/ 2>/dev/null || true ; cp /ctx/imza.* public/ 2>/dev/null || true
RUN npm install && npm run build

FROM python:3.11-slim
WORKDIR /app/backend
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py models.py vision.py ml.py analysis.py app/
RUN touch app/__init__.py
COPY --from=web /w/dist /app/frontend/dist
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
