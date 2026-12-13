const WARNING_COOKIE_NAME = "pigeon_warning_acknowledged";

function hasAcknowledgedWarning(req) {
    const cookies = req.headers.cookie || "";

    return cookies.split(";").some((cookie) => {
        const [name, value] = cookie.trim().split("=", 2);
        return name === WARNING_COOKIE_NAME && value === "1";
    });
}

function createWarningMarkup() {
    return `<aside id="pigeon-host-warning" role="alert" style="box-sizing:border-box;position:relative;z-index:2147483647;width:100%;padding:12px 16px;background:#fff3cd;color:#664d03;border-bottom:1px solid #ffecb5;font:14px/1.4 system-ui,sans-serif;text-align:center;">
    <strong>Warning:</strong> This website is hosted on Pigeon and is running on someone else's machine. Beware of phishing and other scams.
    <button id="pigeon-host-warning-dismiss" type="button" style="margin-left:12px;padding:4px 10px;cursor:pointer;">I understand</button>
</aside>
<script>
(() => {
    const warning = document.getElementById("pigeon-host-warning");
    const dismiss = document.getElementById("pigeon-host-warning-dismiss");

    dismiss?.addEventListener("click", () => {
        document.cookie = "${WARNING_COOKIE_NAME}=1; Max-Age=31536000; Path=/; SameSite=Lax";
        warning.hidden = true;
    });
})();
</script>`;
}

function addWarningToHtml(body) {
    const html = body.toString("utf8");
    const warning = createWarningMarkup();
    const closingBody = html.search(/<\/body\s*>/i);

    if (closingBody !== -1) {
        return Buffer.from(
            `${html.slice(0, closingBody)}${warning}${html.slice(closingBody)}`
        );
    }

    const closingHtml = html.search(/<\/html\s*>/i);

    if (closingHtml !== -1) {
        return Buffer.from(
            `${html.slice(0, closingHtml)}${warning}${html.slice(closingHtml)}`
        );
    }

    return Buffer.from(`${warning}${html}`);
}

function sendHttpResponse(res, responsePayload, showWarning) {
    const response = responsePayload?.response;
    const status = Number(response?.status);

    if (!Number.isInteger(status) || status < 200 || status > 599) {
        return res.status(502).json({
            error: "agent returned an invalid HTTP response"
        });
    }

    const headers = response.headers || {};
    const contentType = Object.entries(headers).find(
        ([name]) => name.toLowerCase() === "content-type"
    )?.[1];
    const isHtml = typeof contentType === "string" &&
        /^text\/html(?:\s*;|$)/i.test(contentType);

    let body = response.body?.data
        ? Buffer.from(
            response.body.data,
            response.body.encoding || "base64"
        )
        : Buffer.alloc(0);
    const shouldInjectWarning = showWarning && isHtml;

    if (shouldInjectWarning) {
        body = addWarningToHtml(body);
    }

    for (const [name, value] of Object.entries(headers)) {
        const normalizedName = name.toLowerCase();

        if ([
            "connection",
            "keep-alive",
            "transfer-encoding",
            "content-length",
            "upgrade",
            "trailer",
            ...(shouldInjectWarning ? ["content-encoding", "etag"] : [])
        ].includes(normalizedName)) {
            continue;
        }

        res.setHeader(name, value);
    }

    res.status(status).end(body);
}

module.exports = {
    WARNING_COOKIE_NAME,
    hasAcknowledgedWarning,
    addWarningToHtml,
    sendHttpResponse
};
