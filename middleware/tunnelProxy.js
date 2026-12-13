const crypto = require("node:crypto");
const { WebSocket } = require("ws");

const { filterHeaders } = require("../utils/filterHeaders");
const { hasAcknowledgedWarning } = require("../utils/httpResponse");

function createTunnelProxy({
    tunnels,
    pendingRequests,
    protocolVersion,
    requestTimeoutMs
}) {
    return (req, res) => {
        const hostname = req.get("x-pigeon-original-host") || req.hostname;
        const tunnelId = hostname.split(".")[0];
        const tunnel = tunnels.get(tunnelId);

        if (!tunnel || tunnel.connection.readyState !== WebSocket.OPEN) {
            return res.status(404).json({
                success: false,
                message: "Tunnel not found or wasnt even connected"
            });
        }

        const payload = {
            version: protocolVersion,
            type: "http_request",
            id: crypto.randomUUID(),
            request: {
                method: req.method,
                url: req.originalUrl,
                httpVersion: req.httpVersion,
                headers: filterHeaders(req.headers),
                body: {
                    encoding: "base64",
                    data: req.body?.toString("base64") ?? ""
                }
            }
        };

        const timeout = setTimeout(() => {
            if (!pendingRequests.has(payload.id)) {
                return;
            }

            pendingRequests.delete(payload.id);

            if (!res.headersSent) {
                res.status(504).json({
                    error: "agent did not return a response in time",
                    id: payload.id
                });
            }
        }, requestTimeoutMs);

        pendingRequests.set(payload.id, {
            res,
            timeout,
            tunnelId,
            warningAcknowledged: hasAcknowledgedWarning(req)
        });

        try {
            tunnel.connection.send(JSON.stringify(payload));
        } catch (error) {
            clearTimeout(timeout);
            pendingRequests.delete(payload.id);

            if (!res.headersSent) {
                res.status(502).json({
                    error: "failed to send request to agent",
                    id: payload.id
                });
            }
        }
    };
}

module.exports = createTunnelProxy;
