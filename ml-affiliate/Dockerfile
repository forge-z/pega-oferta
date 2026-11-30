FROM mcr.microsoft.com/playwright:v1.59.1-jammy
WORKDIR /app
COPY package.json ./
RUN npm install --omit=optional
COPY index.js ./
RUN mkdir -p /app/user_data
EXPOSE 3200
CMD ["node", "index.js"]
