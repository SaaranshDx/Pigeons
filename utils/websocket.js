const { WebSocket } = require("ws");

function sendAgentMessage(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return false;

    ws.send(JSON.stringify(payload));
    return true;
}

function probeConnection(ws, timeoutMs) {
    return new Promise((resolve) => {
        if (ws.readyState !== WebSocket.OPEN) {
            resolve(false);
            return;
        }

        let settled = false;
        const timer = setTimeout(() => finish(false), timeoutMs);

        const finish = (alive) => {
            if (settled) return;

            settled = true;
            clearTimeout(timer);
            ws.off("pong", handlePong);
            ws.off("close", handleClose);
            resolve(alive);
        };

        const handlePong = () => finish(true);
        const handleClose = () => finish(false);

        ws.once("pong", handlePong);
        ws.once("close", handleClose);

        try {
            ws.ping();
        } catch (error) {
            finish(false);
        }
    });
}

function sendAuthenticationError(ws, code, message, protocolVersion) {
    sendAgentMessage(ws, {
        version: protocolVersion,
        type: "agent_authentication_error",
        code,
        error: code,
        message
    });
}

function startHeartbeat(wss, intervalMs) {
    const heartbeatInterval = setInterval(() => {
        for (const ws of wss.clients) {
            if (ws.isAlive === false || ws.readyState !== WebSocket.OPEN) {
                ws.terminate();
                continue;
            }

            ws.isAlive = false;

            try {
                ws.ping();
            } catch (error) {
                ws.terminate();
            }
        }
    }, intervalMs);

    heartbeatInterval.unref();
    wss.on("close", () => clearInterval(heartbeatInterval));

    return heartbeatInterval;
}

module.exports = {
    sendAgentMessage,
    probeConnection,
    sendAuthenticationError,
    startHeartbeat
};
