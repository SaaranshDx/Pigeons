const express = require("express");
const router = express.Router();

const { tunnels } = require("../state");

const WARNING_COOKIE_NAME = "pigeon_warning_acknowledged";

router.post("/acknowledge", (req, res) => {
    const referer = req.get("referer");
    let redirectTo = "/";

    if (referer) {
        try {
            const refererURL = new URL(referer);

            redirectTo = `${refererURL.pathname}${refererURL.search}`;
        } catch {
            // Fall back to the tunnel root for malformed referrers.
        }
    }

    res.setHeader(
        "Set-Cookie",
        `${WARNING_COOKIE_NAME}=1; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax`
    );
    res.redirect(303, redirectTo);
});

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
