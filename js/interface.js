document.addEventListener("DOMContentLoaded", async () => {
    const $ = (id) => document.getElementById(id);

    $("fpVersion").textContent = "v" + chrome.runtime.getManifest().version;

    /* ── Location lists ────────────────────────────────────────── */
    const PENDING_PREFIX = "__pending__:";
    const DEFAULT_OFC_CITIES = {
        "__pending__:chennai": "CHENNAI VAC",
        "__pending__:hyderabad": "HYDERABAD VAC",
        "__pending__:kolkata": "KOLKATA VAC",
        "__pending__:mumbai": "MUMBAI VAC",
        "__pending__:newdelhi": "NEW DELHI VAC"
    };
    const DEFAULT_CONSULAR_CITIES = {
        "__pending__:chennai": "Chennai",
        "__pending__:hyderabad": "Hyderabad",
        "__pending__:kolkata": "Kolkata",
        "__pending__:mumbai": "Mumbai",
        "__pending__:newdelhi": "New Delhi"
    };

    function normalizeCityKey(name) {
        return String(name || "").toUpperCase().replace(/\bVAC\b/g, "").replace(/[^A-Z]/g, "");
    }

    function stripVacSuffix(name) {
        return String(name || "").replace(/\bVAC\b/gi, "").replace(/\s+/g, " ").trim();
    }

    function formatCityLabel(kind, rawName) {
        const clean = stripVacSuffix(rawName);
        if (!clean) return "";
        return kind === "ofc" ? `${clean.toUpperCase()} VAC` : clean;
    }

    function makePendingId(existingMap, rawName) {
        const base = PENDING_PREFIX + (normalizeCityKey(rawName).toLowerCase() || "city");
        if (!existingMap[base]) return base;
        let idx = 2;
        while (existingMap[`${base}-${idx}`]) idx++;
        return `${base}-${idx}`;
    }

    async function ensureDefaultCityLists() {
        const s = await chrome.storage.local.get(["fp_ofcCities", "fp_consularCities"]);
        const patch = {};
        if (!s.fp_ofcCities || !Object.keys(s.fp_ofcCities).length) {
            patch.fp_ofcCities = { ...DEFAULT_OFC_CITIES };
        }
        if (!s.fp_consularCities || !Object.keys(s.fp_consularCities).length) {
            patch.fp_consularCities = { ...DEFAULT_CONSULAR_CITIES };
        }
        if (Object.keys(patch).length) await chrome.storage.local.set(patch);
    }

    function renderCityList(containerId, allCities, selected) {
        const container = $(containerId);
        if (!container) return;
        allCities = allCities || {};
        selected = Array.isArray(selected) ? selected : [];
        const ids = Object.keys(allCities);
        container.innerHTML = "";
        ids.sort((a, b) => allCities[a].localeCompare(allCities[b])).forEach(id => {
            const row = document.createElement("label");
            row.className = "city-item";
            const box = document.createElement("input");
            box.type = "checkbox";
            box.checked = selected.includes(id);
            box.dataset.cityId = id;
            const text = document.createElement("span");
            text.textContent = allCities[id];
            row.appendChild(box);
            row.appendChild(text);
            container.appendChild(row);
        });
    }

    async function notifyTab(action, value) {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action, value }).catch(() => { });
    }

    async function toggleCitySelection(selectedKey, cityId, checked) {
        let stored = await chrome.storage.local.get([selectedKey]);
        let selected = Array.isArray(stored[selectedKey]) ? stored[selectedKey].slice() : [];
        if (checked && !selected.includes(cityId)) selected.push(cityId);
        else if (!checked) selected = selected.filter(id => id !== cityId);
        await chrome.storage.local.set({ [selectedKey]: selected });
        await notifyTab("notificate", "cities");
    }

    async function addCustomCity(kind, rawName) {
        const label = formatCityLabel(kind, rawName);
        if (!label) return false;
        const citiesKey = kind === "ofc" ? "fp_ofcCities" : "fp_consularCities";
        const selectedKey = kind === "ofc" ? "fp_ofcSelectedCities" : "fp_consularSelectedCities";
        const stored = await chrome.storage.local.get([citiesKey, selectedKey]);
        const allCities = { ...(stored[citiesKey] || {}) };
        const selected = Array.isArray(stored[selectedKey]) ? stored[selectedKey].slice() : [];
        const targetNorm = normalizeCityKey(label);
        let matchId = Object.keys(allCities).find(id => normalizeCityKey(allCities[id]) === targetNorm);
        if (!matchId) {
            matchId = makePendingId(allCities, label);
            allCities[matchId] = label;
        }
        if (!selected.includes(matchId)) selected.push(matchId);
        await chrome.storage.local.set({ [citiesKey]: allCities, [selectedKey]: selected });
        await notifyTab("notificate", "cities");
        return true;
    }

    async function updateLocationsSummary() {
        const s = await chrome.storage.local.get(["fp_ofcSelectedCities", "fp_consularSelectedCities"]);
        const ofc = (s.fp_ofcSelectedCities || []).length;
        const con = (s.fp_consularSelectedCities || []).length;
        const parts = [];
        if (ofc) parts.push(ofc + " OFC");
        if (con) parts.push(con + " Consular");
        $("fpLocationsSummary").textContent = parts.length ? parts.join(" · ") : "NONE SELECTED";
    }

    async function loadCityLists() {
        await ensureDefaultCityLists();
        const s = await chrome.storage.local.get(["fp_consularCities", "fp_consularSelectedCities", "fp_ofcCities", "fp_ofcSelectedCities"]);
        renderCityList("fpOfcCityList", s.fp_ofcCities, s.fp_ofcSelectedCities);
        renderCityList("fpConsularCityList", s.fp_consularCities, s.fp_consularSelectedCities);
        await updateLocationsSummary();
    }

    await loadCityLists();

    // Quick jump links to open OFC / Consular scheduling pages
    document.querySelectorAll("[data-schedule-url]").forEach(btn => {
        btn.addEventListener("click", async () => {
            const url = btn.dataset.scheduleUrl;
            const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            if (tab) await chrome.tabs.update(tab.id, { url });
            else await chrome.tabs.create({ url });
            window.close();
        });
    });

    // Add custom city inputs in Locations card
    document.querySelectorAll(".city-add-btn[data-kind]").forEach(btn => {
        const kind = btn.dataset.kind;
        const input = $(kind === "ofc" ? "fpOfcAddInput" : "fpConsularAddInput");
        const submit = async () => {
            if (await addCustomCity(kind, input.value)) {
                input.value = "";
                await loadCityLists();
            } else {
                input.focus();
            }
        };
        btn.addEventListener("click", submit);
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); submit(); }
        });
    });

    $("fpConsularCityList").addEventListener("change", async e => {
        if (e.target?.matches('input[type="checkbox"]')) {
            await toggleCitySelection("fp_consularSelectedCities", e.target.dataset.cityId, e.target.checked);
            await updateLocationsSummary();
        }
    });
    $("fpOfcCityList").addEventListener("change", async e => {
        if (e.target?.matches('input[type="checkbox"]')) {
            await toggleCitySelection("fp_ofcSelectedCities", e.target.dataset.cityId, e.target.checked);
            await updateLocationsSummary();
        }
    });

    /* ── Collapsible location groups ───────────────────────────── */
    document.querySelectorAll(".loc-head").forEach(head => {
        const flip = () => {
            const group = head.closest(".loc-group");
            const open = group.classList.toggle("open");
            head.setAttribute("aria-expanded", open ? "true" : "false");
        };
        head.addEventListener("click", flip);
    });
    document.querySelectorAll(".loc-group").forEach(g => g.classList.add("open"));

    /* ── Hero status + power button ────────────────────────────── */
    function renderRunState(active) {
        const hero = $("fpHeroStatus");
        hero.classList.toggle("active", !!active);
        $("fpHeroText").textContent = active ? "Scanning" : "Idle";
        document.body.classList.toggle("fp-running", !!active);
        $("fpPowerLabel").textContent = active ? "Stop scanning" : "Start scanning";
    }

    /* ── Date-range hint ───────────────────────────────────────── */
    function renderDatesHint() {
        const s = $("fpStart").value, e = $("fpEnd").value;
        const el = $("fpDatesHint");
        const reversed = !!s && !!e && s > e;
        $("fpStart").setAttribute("aria-invalid", String(!s || reversed));
        $("fpEnd").setAttribute("aria-invalid", String(!e || reversed));
        $("fpEnd").setCustomValidity(reversed ? "Latest date must be on or after the earliest date." : "");
        el.classList.toggle("error", reversed);
        if (!s || !e) {
            el.textContent = "Set both dates to begin";
            el.classList.remove("ok");
        } else if (reversed) {
            el.textContent = "Latest date must be on or after earliest";
            el.classList.remove("ok");
        } else {
            const days = Math.round((new Date(e) - new Date(s)) / 86400000) + 1;
            el.textContent = `${days}-day window · Both dates included`;
            el.classList.add("ok");
        }
        return !!s && !!e && !reversed;
    }

    /* ── Account management ────────────────────────────────────── */
    const SCRAMBLE_KEY = "scramble_29k_1z";
    const SCRAMBLE_PREFIX = "__nx__";
    const SECURITY_QUESTIONS = [
        "Where did you meet your spouse?",
        "What is the name of the road/street you grew up on?",
        "What is your mother's maiden name?",
        "What was your first car?",
        "In what city or town was your first job?",
        "What is your least favorite food?",
        "What is your favorite food?",
        "What high school did you attend?",
        "What was the name of your first/current/favorite pet?",
        "Who was your childhood hero?",
        "What was the first company that you worked for?",
        "What is the name of the town/city where you were born?",
        "What is the name of a college you applied to but didnt attend?",
        "What is your sibling's middle name?"
    ];

    function scramble(value) {
        if (!value) return value;
        try {
            let out = "";
            for (let i = 0; i < value.length; i++) {
                out += String.fromCharCode(value.charCodeAt(i) ^ SCRAMBLE_KEY.charCodeAt(i % SCRAMBLE_KEY.length));
            }
            return SCRAMBLE_PREFIX + btoa(out);
        } catch {
            return value;
        }
    }

    function unscramble(value) {
        if (!value || !String(value).startsWith(SCRAMBLE_PREFIX)) return value;
        try {
            const decoded = atob(value.slice(SCRAMBLE_PREFIX.length));
            let out = "";
            for (let i = 0; i < decoded.length; i++) {
                out += String.fromCharCode(decoded.charCodeAt(i) ^ SCRAMBLE_KEY.charCodeAt(i % SCRAMBLE_KEY.length));
            }
            return out;
        } catch {
            return value;
        }
    }

    function renderAccountState(usr) {
        const clean = (usr || "").trim();
        const userEl = $("fpCurrentUser");
        const btnEl = $("fpAccountBtn");
        userEl.textContent = clean || "Not signed in";
        userEl.title = clean || "";
        userEl.classList.toggle("is-empty", !clean);
        btnEl.textContent = clean ? "Edit" : "Add account";
        btnEl.classList.toggle("is-set", !!clean);
    }

    function buildSecurityRows() {
        const list = $("fpAccSecurityList");
        if (!list || list.children.length) return;
        for (let i = 1; i <= 3; i++) {
            const row = document.createElement("div");
            row.className = "acc-sq-row";
            const sel = document.createElement("select");
            sel.id = `fpAccQ${i}`;
            sel.setAttribute("aria-label", `Security question ${i}`);
            const blank = document.createElement("option");
            blank.value = "";
            blank.textContent = `Security question ${i} (optional)`;
            sel.appendChild(blank);
            for (const q of SECURITY_QUESTIONS) {
                const opt = document.createElement("option");
                opt.value = q;
                opt.textContent = q;
                sel.appendChild(opt);
            }
            const ans = document.createElement("input");
            ans.type = "text";
            ans.id = `fpAccA${i}`;
            ans.autocomplete = "off";
            ans.placeholder = `Answer ${i}`;
            ans.setAttribute("aria-label", `Security answer ${i}`);
            row.appendChild(sel);
            row.appendChild(ans);
            list.appendChild(row);
        }
    }

    function setAccountError(msg) {
        const err = $("fpAccountError");
        err.textContent = msg || "";
        err.hidden = !msg;
    }

    let accCitiesDirty = false;

    function createCityChip(normKey, displayName, checked) {
        const chip = document.createElement("label");
        chip.className = "acc-city-chip";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = !!checked;
        box.dataset.normKey = normKey;
        box.dataset.cityName = displayName;
        const text = document.createElement("span");
        text.textContent = displayName;
        chip.appendChild(box);
        chip.appendChild(text);
        return chip;
    }

    async function renderAccountCities() {
        await ensureDefaultCityLists();
        const s = await chrome.storage.local.get([
            "fp_ofcCities", "fp_consularCities",
            "fp_ofcSelectedCities", "fp_consularSelectedCities"
        ]);
        const ofcCities = s.fp_ofcCities || {};
        const conCities = s.fp_consularCities || {};
        const ofcSel = Array.isArray(s.fp_ofcSelectedCities) ? s.fp_ofcSelectedCities : [];
        const conSel = Array.isArray(s.fp_consularSelectedCities) ? s.fp_consularSelectedCities : [];

        const cityMap = new Map();
        const addEntries = (map) => {
            Object.values(map).forEach(raw => {
                const display = stripVacSuffix(raw);
                const key = normalizeCityKey(display);
                if (key && !cityMap.has(key)) cityMap.set(key, display);
            });
        };
        // Prefer consular casing (title case) when available, then OFC
        addEntries(conCities);
        addEntries(ofcCities);

        const selectedKeys = new Set();
        ofcSel.forEach(id => { if (ofcCities[id]) selectedKeys.add(normalizeCityKey(ofcCities[id])); });
        conSel.forEach(id => { if (conCities[id]) selectedKeys.add(normalizeCityKey(conCities[id])); });

        const list = $("fpAccCityList");
        list.innerHTML = "";
        [...cityMap.entries()]
            .sort((a, b) => a[1].localeCompare(b[1]))
            .forEach(([key, display]) => {
                list.appendChild(createCityChip(key, display, selectedKeys.has(key)));
            });
        accCitiesDirty = false;
    }

    async function populateAccountModal() {
        buildSecurityRows();
        const stored = await chrome.storage.local.get(["fp_usr", "fp_pw", "fp_sq"]);
        const hasAccount = !!(stored.fp_usr || stored.fp_pw || (Array.isArray(stored.fp_sq) && stored.fp_sq.length));
        $("fpAccountModalLabel").textContent = stored.fp_usr ? "Edit account" : "Add account";
        $("fpAccUser").value = stored.fp_usr || "";
        const passInput = $("fpAccPass");
        passInput.value = "";
        passInput.type = "password";
        passInput.placeholder = stored.fp_pw ? "Leave blank to keep saved password" : "Portal password";
        const toggle = $("fpAccPassToggle");
        toggle.textContent = "Show";
        toggle.setAttribute("aria-pressed", "false");
        toggle.setAttribute("aria-label", "Show password");
        $("fpAccountClear").hidden = !hasAccount;
        $("fpAccCityAddInput").value = "";
        await renderAccountCities();

        const savedSq = Array.isArray(stored.fp_sq) ? stored.fp_sq : [];
        $("fpAccSqDetails").open = savedSq.length > 0;
        const norm = (s) => String(s || "").toLowerCase().replace(/[^\w\s]/g, "").replace(/\s+/g, " ").trim();
        for (let i = 1; i <= 3; i++) {
            const entry = savedSq[i - 1];
            const sel = $(`fpAccQ${i}`);
            const ans = $(`fpAccA${i}`);
            const matched = entry ? SECURITY_QUESTIONS.find((q) => norm(q) === norm(entry.question)) : "";
            sel.value = matched || "";
            ans.value = entry?.answer ? unscramble(entry.answer) : "";
        }
        setAccountError("");
    }

    buildSecurityRows();
    $("fpAccCityList").addEventListener("change", (e) => {
        if (e.target?.matches('input[type="checkbox"]')) accCitiesDirty = true;
    });
    const addAccountCityFromInput = () => {
        const input = $("fpAccCityAddInput");
        const display = stripVacSuffix(input.value);
        const key = normalizeCityKey(display);
        if (!key) { input.focus(); return; }
        const existing = [...$("fpAccCityList").querySelectorAll('input[type="checkbox"]')]
            .find(box => box.dataset.normKey === key);
        if (existing) {
            existing.checked = true;
        } else {
            $("fpAccCityList").appendChild(createCityChip(key, display, true));
        }
        input.value = "";
        accCitiesDirty = true;
    };
    $("fpAccCityAddBtn").addEventListener("click", addAccountCityFromInput);
    $("fpAccCityAddInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); addAccountCityFromInput(); }
    });
    $("fpAccountModal").addEventListener("show.bs.modal", () => {
        populateAccountModal();
    });
    $("fpAccountModal").addEventListener("shown.bs.modal", () => {
        $("fpAccUser").focus();
    });

    $("fpAccPassToggle").addEventListener("click", function () {
        const input = $("fpAccPass");
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        this.textContent = show ? "Hide" : "Show";
        this.setAttribute("aria-pressed", String(show));
        this.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });

    $("fpAccountForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        setAccountError("");
        const usr = $("fpAccUser").value.trim().toLowerCase();
        const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(usr) && !usr.includes("..") && !usr.includes("/") && !usr.includes("\\");
        const isUsername = /^[a-z0-9._-]{3,50}$/.test(usr);
        if (!usr || (!isEmail && !isUsername)) {
            setAccountError("Enter a valid email or username (at least 3 characters).");
            $("fpAccUser").focus();
            return;
        }

        const existing = await chrome.storage.local.get(["fp_usr", "fp_pw", "fp_ofcCities", "fp_consularCities"]);
        const rawPass = $("fpAccPass").value;
        const canReusePass = existing.fp_pw && (!existing.fp_usr || existing.fp_usr === usr);
        if (!rawPass && !canReusePass) {
            setAccountError(existing.fp_usr && existing.fp_usr !== usr
                ? "Enter the password for this account."
                : "Enter your portal password.");
            $("fpAccPass").focus();
            return;
        }
        const fp_pw = rawPass ? scramble(rawPass) : existing.fp_pw;

        const sqEntries = [];
        let partialSq = false;
        for (let i = 1; i <= 3; i++) {
            const q = $(`fpAccQ${i}`).value;
            const a = $(`fpAccA${i}`).value.trim();
            if ((q && !a) || (!q && a)) {
                partialSq = true;
                break;
            }
            if (q && a) sqEntries.push({ question: q, answer: scramble(a) });
        }
        if (partialSq || (sqEntries.length > 0 && sqEntries.length < 3)) {
            $("fpAccSqDetails").open = true;
            setAccountError("Complete all 3 security questions and answers, or leave all 3 blank.");
            return;
        }
        if (sqEntries.length === 3 && new Set(sqEntries.map((item) => item.question)).size < 3) {
            $("fpAccSqDetails").open = true;
            setAccountError("Choose 3 different security questions.");
            return;
        }

        const payload = { fp_usr: usr, fp_pw };
        if (sqEntries.length === 3) {
            payload.fp_sq = sqEntries;
            payload.fp_uc = true;
        } else {
            await chrome.storage.local.remove(["fp_sq"]);
            payload.fp_uc = false;
        }

        if (accCitiesDirty) {
            const picked = [...$("fpAccCityList").querySelectorAll('input[type="checkbox"]:checked')]
                .map(box => ({ key: box.dataset.normKey, name: box.dataset.cityName }));
            const syncKind = (map, kind) => {
                const updated = { ...(map || {}) };
                const sel = [];
                for (const item of picked) {
                    const matches = Object.keys(updated).filter(id => normalizeCityKey(updated[id]) === item.key);
                    if (matches.length) {
                        matches.forEach(id => { if (!sel.includes(id)) sel.push(id); });
                    } else {
                        const newId = makePendingId(updated, item.name);
                        updated[newId] = formatCityLabel(kind, item.name);
                        sel.push(newId);
                    }
                }
                return { updated, sel };
            };
            const ofcSynced = syncKind(existing.fp_ofcCities, "ofc");
            const conSynced = syncKind(existing.fp_consularCities, "consular");
            payload.fp_ofcCities = ofcSynced.updated;
            payload.fp_ofcSelectedCities = ofcSynced.sel;
            payload.fp_consularCities = conSynced.updated;
            payload.fp_consularSelectedCities = conSynced.sel;
        }

        await chrome.storage.local.set(payload);
        renderAccountState(usr);
        if (accCitiesDirty) {
            await loadCityLists();
            await notifyTab("notificate", "cities");
        }
        bootstrap.Modal.getInstance($("fpAccountModal"))?.hide();
    });

    $("fpAccountClear").addEventListener("click", async () => {
        await chrome.storage.local.remove(["fp_usr", "fp_pw", "fp_sq", "fp_uc"]);
        renderAccountState("");
        bootstrap.Modal.getInstance($("fpAccountModal"))?.hide();
    });

    /* ── Initial load ──────────────────────────────────────────── */
    const s0 = await chrome.storage.local.get();
    renderAccountState(s0.fp_usr);
    $("fpEnable").checked = !!s0.fp_act;
    $("fpAutobook").checked = !!s0.fp_ab;
    $("fpWake").checked = !!s0.fp_wake;
    $("fpStart").value = s0.fp_st || "";
    $("fpEnd").value = s0.fp_en || "";
    $("fpFrequencyValue").value = s0.fp_fq || 30;
    const fqType = s0.fp_fqType || "seconds";
    for (const opt of $("fpFrequencyType").options) {
        if (opt.value === fqType) { opt.selected = true; break; }
    }
    renderRunState(!!s0.fp_act);
    const initialRangeValid = renderDatesHint();
    if (s0.fp_act && !initialRangeValid) {
        await chrome.storage.local.set({ fp_act: false });
        $("fpEnable").checked = false;
        renderRunState(false);
    }

    /* ── Wire controls ─────────────────────────────────────────── */
    $("fpEnable").addEventListener("change", async function () {
        if (this.checked && !renderDatesHint()) {
            this.checked = false;
            $("fpEnd").focus();
            return;
        }
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (this.checked && (!tab || !tab.url?.includes("usvisascheduling.com"))) {
            this.checked = false;
            await chrome.storage.local.set({ fp_act: false });
            renderRunState(false);
            $("fpPowerLabel").textContent = "Open the visa portal to start";
            return;
        }
        await chrome.storage.local.set({ fp_act: this.checked });
        await chrome.runtime.sendMessage({ action: "activate", status: this.checked });
        renderRunState(this.checked);
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "notificate", value: "activate" }).catch(() => { });
    });

    $("fpAutobook").addEventListener("change", async function () {
        await chrome.storage.local.set({ fp_ab: this.checked });
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "notificate", value: "autobook" }).catch(() => { });
    });

    $("fpStart").addEventListener("change", async function () {
        await chrome.storage.local.set({ fp_st: this.value });
        const valid = renderDatesHint();
        if (!valid && $("fpEnable").checked) {
            $("fpEnable").checked = false;
            await chrome.storage.local.set({ fp_act: false });
            await chrome.runtime.sendMessage({ action: "activate", status: false });
            renderRunState(false);
        }
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "notificate", value: "from" }).catch(() => { });
    });

    $("fpEnd").addEventListener("change", async function () {
        await chrome.storage.local.set({ fp_en: this.value });
        const valid = renderDatesHint();
        if (!valid && $("fpEnable").checked) {
            $("fpEnable").checked = false;
            await chrome.storage.local.set({ fp_act: false });
            await chrome.runtime.sendMessage({ action: "activate", status: false });
            renderRunState(false);
        }
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "notificate", value: "until" }).catch(() => { });
    });

    $("fpFrequencyValue").addEventListener("change", async function () {
        const number = Number(this.value);
        const v = this.value === "" || !Number.isFinite(number) ? 30 : Math.min(3600, Math.max(1, Math.trunc(number)));
        this.value = v;
        await chrome.storage.local.set({ fp_fq: v });
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "notificate", value: "frequency" }).catch(() => { });
    });

    $("fpFrequencyType").addEventListener("change", async function () {
        await chrome.storage.local.set({ fp_fqType: this.value });
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "notificate", value: "frequencyType" }).catch(() => { });
    });

    $("fpWake").addEventListener("change", async function () {
        await chrome.storage.local.set({ fp_wake: this.checked });
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { action: "wake", value: this.checked }).catch(() => {});
    });

    $("fpReset").addEventListener("click", async (e) => {
        e.preventDefault();
        if (!window.confirm("Clear saved settings and stop scanning?")) return;
        await chrome.storage.local.set({ fp_act: false });
        await chrome.runtime.sendMessage({ action: "activate", status: false });
        await chrome.storage.local.clear();
        await chrome.storage.sync.clear();
        await chrome.storage.local.set({ fp_act: false });
        window.location.reload();
    });

    /* ── Live sync from storage ────────────────────────────────── */
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (changes.fp_st) { $("fpStart").value = changes.fp_st.newValue || ""; renderDatesHint(); }
        if (changes.fp_en) {
            $("fpEnd").value = changes.fp_en.newValue || "";
            renderDatesHint();
        }
        if (changes.fp_act) {
            $("fpEnable").checked = !!changes.fp_act.newValue;
            renderRunState(!!changes.fp_act.newValue);
        }
        if (changes.fp_ab) $("fpAutobook").checked = !!changes.fp_ab.newValue;
        if (changes.fp_wake) $("fpWake").checked = !!changes.fp_wake.newValue;
        if (changes.fp_fq) $("fpFrequencyValue").value = changes.fp_fq.newValue;
        if (changes.fp_fqType) {
            const ft = $("fpFrequencyType"), val = changes.fp_fqType.newValue;
            for (const opt of ft.options) if (opt.value === val) { opt.selected = true; break; }
        }
        if (changes.fp_usr) renderAccountState(changes.fp_usr.newValue);
        if (changes.fp_consularCities || changes.fp_consularSelectedCities || changes.fp_ofcCities || changes.fp_ofcSelectedCities) {
            loadCityLists();
        }
    });
});
