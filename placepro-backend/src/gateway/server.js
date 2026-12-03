/**
 * Load environment settings before importing the gateway app, which reads its
 * CORS and upstream URL configuration during setup. Prefer GATEWAY_PORT over
 * PORT, then use the local default; startServer supplies shared logging and
 * listener-error handling for the gateway and the individual services.
 */
require("dotenv/config");
const app = require("./app");
const { startServer } = require("../shared/start-server");

const port = Number(process.env.GATEWAY_PORT || process.env.PORT || 5000);
startServer(app, { name: "PlacePro API gateway", port });
