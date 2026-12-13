function controlPlane(req, res) {
    res.json({
        ws_server: process.env.WSPRODURI || "ws://cats"
    });
}

module.exports = controlPlane;
