FROM node:18-alpine

# Set the working directory inside the container
WORKDIR /usr/src/app

# Copy package.json and package-lock.json first to leverage Docker cache
COPY package*.json ./

# Install dependencies
RUN npm install

# Copy the rest of your backend code into the container
COPY . .

# If you have a build step (like TypeScript), uncomment the line below
# RUN npm run build

# Expose the port (Cloud Run defaults to 8080)
EXPOSE 8080

# Command to start your application
CMD [ "npm", "start" ]
