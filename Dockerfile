FROM node:18-alpine

# Create app directory
WORKDIR /usr/src/app

# Install dependencies
COPY package.json package-lock.json* ./
RUN npm ci --only=production || npm install --only=production

# Copy source
COPY . .

# Ensure uploads/data dirs exist
RUN mkdir -p /data/uploads /usr/src/app/data

# Use environment variable DATA_DIR if provided; otherwise app defaults will be used
ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD [ "node", "server.js" ]
