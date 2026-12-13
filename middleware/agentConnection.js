const crypto = require("node:crypto");
const { WebSocket } = require("ws");

const { createToken, isValidToken } = require("../utils/tokens");
const {
    probeConnection,
    sendAgentMessage,
    sendAuthenticationError
} = require("../utils/websocket");
const { sendHttpResponse } = require("../utils/httpResponse");

function attachAgentConnections({
    wss,
    tunnels,
    tokens,
    pendingRequests,
    protocolVersion,
    connectionProbeTimeoutMs,
    saveTokenMappings
}) {
    function createUniqueToken() {
        let token;

        do {
            token = createToken();
        } while (tokens.has(token));

        return token;
    }

    wss.on("connection", (ws) => {
        let tunnelId = null;
        let token = null;
        let warnedAboutLegacyProtocol = false;

        ws.isAlive = true;
        ws.on("pong", () => {
            ws.isAlive = true;
        });

        console.log("[pigeon] agent connected");

        ws.on("message", async (data) => {
            let payload;

            try {
                payload = JSON.parse(data.toString());
            } catch (error) {
                console.error("[pigeon] invalid JSON from agent", error);
                sendAuthenticationError(
                    ws,
                    "invalid_message",
                    "Agent messages must contain valid JSON",
                    protocolVersion
                );
                return;
            }

            if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
                sendAuthenticationError(
                    ws,
                    "invalid_message",
                    "Agent messages must be JSON objects",
                    protocolVersion
                );
                return;
            }

            if (
                payload.type === "agent_register" ||
                payload.type === "agent_authenticate"
            ) {
                if (
                    payload.version < protocolVersion &&
                    !warnedAboutLegacyProtocol
                ) {
                    warnedAboutLegacyProtocol = true;

                    sendAgentMessage(ws, {
                        version: protocolVersion,
                        type: "agent_protocol_warning",
                        code: "outdated_protocol",
                        message: `Your agent uses protocol version ${payload.version}, but the server supports version ${protocolVersion}. Please update your agent.`
                    });
                }

                if (tunnelId) {
                    const repeatedToken = payload.token ?? payload.auth_token;

                    if (repeatedToken !== undefined && repeatedToken !== token) {
                        sendAuthenticationError(
                            ws,
                            "already_authenticated",
                            "This connection is already authenticated to another tunnel",
                            protocolVersion
                        );
                        return;
                    }

                    sendAgentMessage(ws, {
                        version: protocolVersion,
                        type: "agent_registered",
                        tunnel_id: tunnelId,
                        token,
                        authenticated: true,
                        resumed: true
                    });
                    return;
                }

                const suppliedToken = payload.token ?? payload.auth_token;
                const hasSuppliedToken =
                    suppliedToken !== undefined && suppliedToken !== null;

                if (payload.type === "agent_authenticate" && !hasSuppliedToken) {
                    sendAuthenticationError(
                        ws,
                        "missing_token",
                        "agent_authenticate requires a token",
                        protocolVersion
                    );
                    return;
                }

                if (hasSuppliedToken && !isValidToken(suppliedToken)) {
                    sendAuthenticationError(
                        ws,
                        "invalid_token",
                        "Token must match the format ptk_xxxxxxxxxxxxxxxx",
                        protocolVersion
                    );
                    return;
                }

                let resumed = false;

                if (hasSuppliedToken) {
                    const assignedTunnelId = tokens.get(suppliedToken);

                    if (!assignedTunnelId) {
                        sendAuthenticationError(
                            ws,
                            "unknown_token",
                            "The supplied token is not assigned to a tunnel",
                            protocolVersion
                        );
                        return;
                    }

                    const existingTunnel = tunnels.get(assignedTunnelId);

                    if (
                        existingTunnel &&
                        existingTunnel.connection !== ws &&
                        existingTunnel.connection.readyState === WebSocket.OPEN
                    ) {
                        const existingConnectionIsAlive = await probeConnection(
                            existingTunnel.connection,
                            connectionProbeTimeoutMs
                        );

                        if (existingConnectionIsAlive) {
                            sendAuthenticationError(
                                ws,
                                "token_in_use",
                                "The supplied token is already being used by an active tunnel",
                                protocolVersion
                            );
                            return;
                        }

                        console.log(
                            `[pigeon] replacing stale connection for tunnel ${assignedTunnelId}`
                        );
                        existingTunnel.connection.terminate();
                    }

                    tunnelId = assignedTunnelId;
                    token = suppliedToken;
                    resumed = true;
                } else {
                    tunnelId = `pigeon-tunnel-${crypto.randomUUID()}`;
                    token = createUniqueToken();
                }

                tunnels.set(tunnelId, {
                    connection: ws,
                    connectedAt: Date.now(),
                    token
                });
                tokens.set(token, tunnelId);
                saveTokenMappings();

                console.log(
                    `[pigeon] authenticated tunnel ${tunnelId} with token ${token}`
                );

                sendAgentMessage(ws, {
                    version: protocolVersion,
                    type: "agent_registered",
                    tunnel_id: tunnelId,
                    token,
                    authenticated: true,
                    resumed
                });

                return;
            }

            if (!tunnelId) {
                sendAuthenticationError(
                    ws,
                    "authentication_required",
                    "Authenticate with agent_register before sending tunnel messages",
                    protocolVersion
                );
                return;
            }

            if (payload.type !== "http_response") {
                return;
            }

            const pending = pendingRequests.get(payload.id);

            if (!pending) {
                console.error(`[pigeon] unknown request ID: ${payload.id}`);
                return;
            }

            if (pending.tunnelId !== tunnelId) {
                console.error("[pigeon] response came from wrong tunnel");
                return;
            }

            clearTimeout(pending.timeout);
            pendingRequests.delete(payload.id);

            try {
                sendHttpResponse(
                    pending.res,
                    payload,
                    !pending.warningAcknowledged
                );
            } catch (error) {
                console.error("[pigeon] failed to send response", error);

                if (!pending.res.headersSent) {
                    pending.res.status(502).json({
                        error: "invalid response from agent"
                    });
                }
            }
        });

        ws.on("close", () => {
            const tunnel = tunnels.get(tunnelId);
            const ownsTunnel = tunnel?.connection === ws;

            if (ownsTunnel) {
                tunnels.delete(tunnelId);

                for (const [id, pending] of pendingRequests) {
                    if (pending.tunnelId !== tunnelId) continue;

                    clearTimeout(pending.timeout);
                    pendingRequests.delete(id);

                    if (!pending.res.headersSent) {
                        pending.res.status(502).json({
                            error: "agent disconnected before returning a response"
                        });
                    }
                }
            }

            console.log("[pigeon] agent disconnected");
        });

        ws.on("error", (error) => {
            console.error("[pigeon] websocket error", error);
        });
    });
}

module.exports = attachAgentConnections;
