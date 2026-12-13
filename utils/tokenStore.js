const fs = require("node:fs");

function loadTokenMappings({ tokenFile, tokens, isValidToken }) {
    let contents;

    try {
        contents = fs.readFileSync(tokenFile, "utf8");
    } catch (error) {
        if (error.code !== "ENOENT") {
            console.error(
                `[pigeon] could not read token file ${tokenFile}: ${error.message}`
            );
        }
        return;
    }

    let storedTokens;

    try {
        storedTokens = JSON.parse(contents);
    } catch (error) {
        console.error(
            `[pigeon] could not parse token file ${tokenFile}: ${error.message}`
        );
        return;
    }

    if (!storedTokens || typeof storedTokens !== "object" || Array.isArray(storedTokens)) {
        console.error(`[pigeon] token file ${tokenFile} must contain an object`);
        return;
    }

    let loaded = 0;

    for (const [token, tunnelId] of Object.entries(storedTokens)) {
        if (!isValidToken(token) || typeof tunnelId !== "string" || !tunnelId) {
            continue;
        }

        tokens.set(token, tunnelId);
        loaded++;
    }

    if (loaded > 0) {
        console.log(`[pigeon] loaded ${loaded} token mapping(s) from ${tokenFile}`);
    }
}

function saveTokenMappings({ tokenFile, tokenDirectory, tokens }) {
    try {
        fs.mkdirSync(tokenDirectory, { recursive: true });
        fs.writeFileSync(
            tokenFile,
            `${JSON.stringify(Object.fromEntries(tokens), null, 2)}\n`,
            {
                encoding: "utf8",
                mode: 0o600
            }
        );
    } catch (error) {
        console.error(
            `[pigeon] could not save token file ${tokenFile}: ${error.message}`
        );
    }
}

module.exports = { loadTokenMappings, saveTokenMappings };
