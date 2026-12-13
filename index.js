const express = require("express");
const http = require("node:http");
const path = require("node:path");
const { WebSocketServer } = require("ws");
require("dotenv").config();


const { isValidToken } = require("./utils/tokens");
const { loadTokenMappings, saveTokenMappings } = require("./utils/tokenStore");
const { startHeartbeat } = require("./utils/websocket");
const { tunnels, tokens, pendingRequests } = require("./state");
const controlPlane = require("./middleware/controlPlane");
const createTunnelProxy = require("./middleware/tunnelProxy");
const attachAgentConnections = require("./middleware/agentConnection");
const pigeonSpecificRoutes = require("./routes/pigeon");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PROTOCOL_VERSION = 2;
const REQUEST_TIMEOUT_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
const CONNECTION_PROBE_TIMEOUT_MS = 2_000;
const TOKEN_DIR = path.join(__dirname, "tokens");
const TOKEN_FILE = path.join(TOKEN_DIR, "tokens.json");

loadTokenMappings({
    tokenFile: TOKEN_FILE,
    tokens,
    isValidToken
});

startHeartbeat(wss, HEARTBEAT_INTERVAL_MS);

attachAgentConnections({
    wss,
    tunnels,
    tokens,
    pendingRequests,
    protocolVersion: PROTOCOL_VERSION,
    connectionProbeTimeoutMs: CONNECTION_PROBE_TIMEOUT_MS,
    saveTokenMappings: () => saveTokenMappings({
        tokenFile: TOKEN_FILE,
        tokenDirectory: TOKEN_DIR,
        tokens
    })
});

app.use("/pigeon-specific", pigeonSpecificRoutes);
app.use(express.raw({
    type: () => true,
    limit: "10mb"
}));

app.get("/getcpserver", controlPlane);
app.all(
    "/{*path}",
    createTunnelProxy({
        tunnels,
        pendingRequests,
        protocolVersion: PROTOCOL_VERSION,
        requestTimeoutMs: REQUEST_TIMEOUT_MS
    })
);

const port = process.env.PORT || 8000;

server.listen(port, () => {
    console.log(`[pigeon] edge listening on port ${port}`);
});

module.exports = { app, tunnels };
