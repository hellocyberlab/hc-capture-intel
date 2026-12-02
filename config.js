// config.js
const ENV = "development"; // Options: "development" | "production"

const ENV_CONFIG = {
    development: {
        API_ENDPOINT: "http://localhost:8000/v1/extension",
        DEBUG: true
    },
    production: {
        API_ENDPOINT: "https://api.hellocyberlab.io/v1/extension",
        DEBUG: false
    }
};

export const CONFIG = ENV_CONFIG[ENV];