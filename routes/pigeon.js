const express = require("express");
const router = express.Router();

const { tunnels } = require("../index");

router.get("/tunnels", (req, res) => {
    const tunnelList = Object.fromEntries(
        [...tunnels].map(([tunnelId, tunnel]) => [tunnelId, {
            connectedAt: tunnel.connectedAt,
            authenticated: Boolean(tunnel.token)
        }])
    );

    res.json(tunnelList);
});

module.exports = router;
