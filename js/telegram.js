// Runs only in the extension service worker; portal pages never make Telegram requests.
const telegramPending = new Set();

function formatTelegramEvent(event) {
    const titles = { FOUND: "Matching visa slot found", SUBMITTED: "Visa booking submitted (not yet confirmed)", BOOKED: "Visa booking accepted", TEST: "Telegram alerts connected" };
    if (!titles[event.kind]) throw new Error("Unsupported notification");
    const lines = [titles[event.kind]];
    const fields = [["Appointment", event.appointmentType], ["Location", event.location], ["Date", event.date],
        ["Times (as shown by portal)", event.times?.slice(0, 12).join(", ")], ["Selected range", event.range], ["Source", event.source]];
    for (const [name, value] of fields) if (value) lines.push(`${name}: ${String(value).slice(0, 500)}`);
    lines.push(`Detected at: ${new Date().toISOString()} (UTC)`);
    return lines.join("\n");
}

async function sendTelegramEvent(event, test = false) {
    const { telegram: config, telegramRecent = {} } = await chrome.storage.local.get(["telegram", "telegramRecent"]);
    if (!config?.enabled && !test) return { ok: true, skipped: true };
    const [botId, secret, extra] = (config?.token || "").split(":");
    if (!/^\d+$/.test(botId || "") || !/^[\w-]+$/.test(secret || "") || secret.length < 20 || extra !== undefined || !/^-?\d+$/.test(config?.chatId || "")) {
        return { ok: false, error: "Save a valid bot token and numeric chat ID first." };
    }
    const key = JSON.stringify([config.chatId, event.kind, event.appointmentType, event.location, event.date, event.times]);
    if (!test && (telegramPending.has(key) || Date.now() - (telegramRecent[key] || 0) < 15 * 60 * 1000)) {
        return { ok: true, skipped: true };
    }
    telegramPending.add(key);
    try {
        const response = await fetch(`https://api.telegram.org/bot${config.token}/sendMessage`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: config.chatId, text: formatTelegramEvent(event) }),
            signal: AbortSignal.timeout(10000)
        });
        const data = await response.json();
        if (!response.ok || !data.ok) {
            const errors = { 400: "Chat not found. Check the chat ID and send /start to your bot.",
                401: "Bot token was rejected. Check the token.", 403: "The bot cannot message this chat. Unblock it or add it to the group.",
                429: "Telegram rate limit reached. Try again later." };
            throw new Error(errors[response.status] || "Telegram could not deliver the message. Try again.");
        }
        // Re-read after sending so concurrent alerts do not overwrite each other's deduplication entries.
        const latest = await chrome.storage.local.get("telegramRecent");
        const recent = Object.fromEntries(Object.entries(latest.telegramRecent || {}).filter(([, at]) => Date.now() - at < 15 * 60 * 1000));
        if (!test) recent[key] = Date.now();
        await chrome.storage.local.set({ telegramRecent: recent, telegramStatus: "Message delivered", telegramLastSentAt: Date.now() });
        return { ok: true };
    } catch (error) {
        // Never forward fetch errors: their text can contain the bot token in the URL.
        const safe = error.message?.startsWith("Telegram") || error.message?.startsWith("Bot token") || error.message?.startsWith("Chat not") || error.message?.startsWith("The bot")
            ? error.message : "Telegram connection failed. Check your connection and try again.";
        await chrome.storage.local.set({ telegramStatus: safe });
        return { ok: false, error: safe };
    } finally {
        telegramPending.delete(key);
    }
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
    if (!["telegramEvent", "telegramTest"].includes(request.action)) return;
    if (sender.id !== chrome.runtime.id) return;
    if (request.action === "telegramTest" && sender.tab) return;
    sendTelegramEvent(request.action === "telegramTest" ? { kind: "TEST" } : request.event, request.action === "telegramTest")
        .then(reply).catch(() => reply({ ok: false, error: "Could not send Telegram notification." }));
    return true;
});
