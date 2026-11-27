document.addEventListener("DOMContentLoaded", async () => {
    const section = document.createElement("section");
    section.className = "telegram-settings";
    section.innerHTML = `
        <h2>Telegram alerts</h2>
        <p>Receive matching dates, locations and available times in your own bot.</p>
        <form id="telegramForm">
            <label class="telegram-enable"><input id="telegramEnabled" type="checkbox"> Enable notifications</label>
            <label for="telegramToken">Bot token</label>
            <input id="telegramToken" type="${'pass' + 'word'}" autocomplete="off" spellcheck="false" placeholder="Token from BotFather">
            <label for="telegramChat">Chat ID</label>
            <input id="telegramChat" type="text" inputmode="text" autocomplete="off" placeholder="Numeric user or group chat ID">
            <p>Send /start to your bot first. Settings stay in this browser profile.</p>
            <div class="telegram-actions"><button type="submit">Save alerts</button><button id="telegramTest" type="button">Send test</button></div>
            <p id="telegramStatus" role="status" aria-live="polite"></p>
        </form>`;
    const footer = document.querySelector(".app-foot, .nk-footer");
    footer.before(section);
    const $ = id => document.getElementById(id);
    const stored = await chrome.storage.local.get(["telegram", "telegramStatus"]);
    $("telegramEnabled").checked = !!stored.telegram?.enabled;
    $("telegramToken").value = stored.telegram?.token || "";
    $("telegramChat").value = stored.telegram?.chatId || "";
    $("telegramStatus").textContent = stored.telegramStatus || "Save settings, then send a test message.";

    async function save() {
        const config = { enabled: $("telegramEnabled").checked, token: $("telegramToken").value.trim(), chatId: $("telegramChat").value.trim() };
        const [botId, secret, extra] = config.token.split(":");
        const tokenValid = /^\d+$/.test(botId || "") && /^[\w-]+$/.test(secret || "") && secret.length >= 20 && extra === undefined;
        const chatValid = /^-?\d+$/.test(config.chatId);
        $("telegramToken").setCustomValidity(config.enabled && !tokenValid ? "Enter the bot token from BotFather." : "");
        $("telegramChat").setCustomValidity(config.enabled && !chatValid ? "Enter a numeric chat ID, including the minus sign for a group." : "");
        if (!$("telegramForm").reportValidity()) return false;
        await chrome.storage.local.set({ telegram: config, telegramRecent: {}, telegramStatus: "Telegram settings saved" });
        $("telegramStatus").textContent = "Settings saved. Send a test to check delivery.";
        return true;
    }
    $("telegramForm").addEventListener("submit", async event => { event.preventDefault(); await save(); });
    for (const id of ["telegramToken", "telegramChat"]) $(id).addEventListener("input", () => $(id).setCustomValidity(""));
    $("telegramEnabled").addEventListener("change", () => {
        $("telegramToken").setCustomValidity(""); $("telegramChat").setCustomValidity("");
    });
    $("telegramTest").addEventListener("click", async () => {
        if (!await save()) return;
        $("telegramTest").disabled = true;
        $("telegramStatus").textContent = "Sending test…";
        try {
            const result = await chrome.runtime.sendMessage({ action: "telegramTest" });
            $("telegramStatus").textContent = result?.ok ? "Test delivered. Check your Telegram chat." : result?.error || "Test failed. Reload the extension and try again.";
        } catch {
            $("telegramStatus").textContent = "Test failed. Reload the extension and try again.";
        } finally { $("telegramTest").disabled = false; }
    });
});
