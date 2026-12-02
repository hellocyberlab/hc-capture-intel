import { CONFIG } from "../config.js";

const chromeApi = globalThis.browser ?? globalThis.chrome;

if (!chromeApi?.runtime?.onMessage) {
    throw new Error("HC Capture Intel: extension runtime API is unavailable.");
}

const logger = {
    log: (...args) => CONFIG.DEBUG && console.log("[HC INTEL LAB]", ...args),
    warn: (...args) => CONFIG.DEBUG && console.warn("[HC INTEL LAB]", ...args),
    error: (...args) => CONFIG.DEBUG && console.error("[HC INTEL LAB]", ...args)
};

const API_ENDPOINT = String(CONFIG.API_ENDPOINT ?? "").replace(/\/+$/, "");
const CONTEXT_MENU_ID = "hclab-save-selection";

// Tracks tabs that already have content.js injected for the current page load
const injectedTabs = new Set();

chromeApi.runtime.onInstalled.addListener(() => {
    chromeApi.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: "Save to HC Intel Lab",
        contexts: ["selection"]
    });
});

chromeApi.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) return;

    try {
        await ensureContentScriptInjected(tab.id);
        await chromeApi.tabs.sendMessage(tab.id, { type: "HC_CONTEXT_MENU_TRIGGER" });
    } catch (error) {
        logger.error("Failed to activate on tab:", error);
    }
});

async function ensureContentScriptInjected(tabId) {
    if (injectedTabs.has(tabId)) return;

    await chromeApi.scripting.insertCSS({
        target: { tabId },
        files: ["content/content.css"]
    });
    await chromeApi.scripting.executeScript({
        target: { tabId },
        files: ["content/content.js"]
    });

    injectedTabs.add(tabId);
}

chromeApi.tabs.onRemoved.addListener((tabId) => injectedTabs.delete(tabId));
chromeApi.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === "loading") injectedTabs.delete(tabId);
});

// ---- Message handling ----
chromeApi.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const type = request?.type;

    logger.log("Message received:", type, "from", sender?.tab?.url ?? sender?.id);

    if (type === "HC_SAVE_HIGHLIGHT") {
        handleSave(request.payload)
            .then((data) => sendResponse({ success: true, data }))
            .catch((error) => {
                logger.error("HC_SAVE_HIGHLIGHT error:", error);
                sendResponse({
                    success: false,
                    error: error instanceof Error ? error.message : "Failed to save highlight."
                });
            });

        return true;
    }

    if (type === "HC_GET_LINKABLE_OPTIONS") {
        fetchLinkableOptions(request.query)
            .then((data) => sendResponse({ success: true, data }))
            .catch((error) => {
                logger.error("HC_GET_LINKABLE_OPTIONS error:", error);
                sendResponse({
                    success: false,
                    error: error instanceof Error
                        ? error.message
                        : "Failed to fetch linkable options."
                });
            });

        return true;
    }

    if (type === "HC_SUGGEST_LINKS") {
        fetchLinkSuggestions(request.text)
            .then((data) => sendResponse({ success: true, data }))
            .catch((error) => {
                logger.error("HC_SUGGEST_LINKS error:", error);
                sendResponse({
                    success: false,
                    error: error instanceof Error ? error.message : "Failed to suggest links."
                });
            });

        return true;
    }

    if (type === "HC_GET_COLLECTIONS") {
        fetchUserCollections()
            .then((data) => sendResponse({ success: true, data }))
            .catch((error) => {
                logger.error("HC_GET_COLLECTIONS error:", error);
                sendResponse({
                    success: false,
                    error: error instanceof Error ? error.message : "Failed to fetch collections."
                });
            });

        return true;
    }

    logger.warn("Unrecognized message type:", type);
    return false;
});

function requireApiEndpoint() {
    if (!API_ENDPOINT) {
        throw new Error("CONFIG.API_ENDPOINT is missing.");
    }

    return API_ENDPOINT;
}

async function getApiKeyOrThrow() {
    const result = await chromeApi.storage.sync.get("hclab_apikey");
    const apiKey = String(result?.hclab_apikey ?? "").trim();

    if (!apiKey) {
        throw new Error(
            "Extension unauthenticated. Please enter your API key in HC INTEL LAB."
        );
    }

    return apiKey;
}

async function parseJsonOrThrow(response, fallbackMessage) {
    try {
        return await response.json();
    } catch {
        throw new Error(fallbackMessage);
    }
}

async function fetchUserCollections() {
    const endpoint = requireApiEndpoint();
    const apiKey = await getApiKeyOrThrow();

    const response = await fetch(`${endpoint}/collections`, {
        method: "GET",
        headers: {
            Accept: "application/json",
            apikey: apiKey
        }
    });

    if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        throw new Error(
            errorBody?.message || `Failed to fetch collections (${response.status}).`
        );
    }

    const body = await parseJsonOrThrow(
        response,
        "Server returned an invalid response for collections."
    );

    return body?.data ?? [];
}

// Suggestions are optional, so a slow server must not leave the save card waiting
const LINK_SUGGESTIONS_TIMEOUT_MS = 8000;

async function fetchLinkSuggestions(text) {
    const endpoint = requireApiEndpoint();
    const apiKey = await getApiKeyOrThrow();

    const response = await fetch(`${endpoint}/suggest-links`, {
        method: "POST",
        headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            apikey: apiKey
        },
        body: JSON.stringify({ text: String(text ?? "").slice(0, 500) }),
        signal: AbortSignal.timeout(LINK_SUGGESTIONS_TIMEOUT_MS)
    });

    if (!response.ok) {
        throw new Error(`Link suggestions failed (${response.status}).`);
    }

    const body = await parseJsonOrThrow(
        response,
        "Server returned an invalid response for link suggestions."
    );

    return body?.data ?? [];
}

async function fetchLinkableOptions(query) {
    const normalizedQuery = String(query ?? "").trim();

    if (!normalizedQuery) {
        throw new Error("A valid search query is required.");
    }

    const endpoint = requireApiEndpoint();
    const apiKey = await getApiKeyOrThrow();

    const url = new URL(`${endpoint}/linkable-options`);
    url.searchParams.set("q", normalizedQuery);

    const response = await fetch(url, {
        method: "GET",
        headers: {
            Accept: "application/json",
            apikey: apiKey
        }
    });

    if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        throw new Error(
            errorBody?.message ||
            `Search request failed (${response.status}).`
        );
    }

    const body = await parseJsonOrThrow(
        response,
        "Server returned an invalid response for linkable options."
    );

    return body?.data ?? [];
}

function validateHighlightPayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("Missing or invalid highlight data.");
    }

    const comment = String(payload.comment ?? "").trim();
    const highlightText = String(payload.highlight_text ?? "").trim();

    if (!comment) {
        throw new Error("Observation is required.");
    }

    if (comment.length > 1000) {
        throw new Error("Comment cannot exceed 1000 characters.");
    }

    if (!highlightText) {
        throw new Error("Highlight text is required.");
    }

    if (highlightText.length > 500) {
        throw new Error("Highlight text cannot exceed 500 characters.");
    }

    // Optional: Standardize collection ID on the payload object before sending
    // payload.collectionId = payload.collectionId || payload.collection_id || null;
}

async function handleSave(payload) {
    validateHighlightPayload(payload);

    const endpoint = requireApiEndpoint();
    const apiKey = await getApiKeyOrThrow();

    const response = await fetch(`${endpoint}/create`, {
        method: "POST",
        headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            apikey: apiKey
        },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        const errorBody = await response.json().catch(() => null);

        throw new Error(
            errorBody?.message ||
            `Request failed (${response.status}): Could not save highlight.`
        );
    }

    return parseJsonOrThrow(
        response,
        "Server returned an invalid response after saving the highlight."
    );
}

// ---- Automatic capture mode ----

const DYNAMIC_SCRIPT_ID = "hclab-auto-capture";
const AUTO_CAPTURE_STORAGE_KEY = "hclab_auto_capture_enabled";

async function enableAutoCapture() {
    const granted = await chromeApi.permissions.request({ origins: ["<all_urls>"] });
    if (!granted) {
        return { success: false, error: "Permission was not granted." };
    }

    await registerAutoCaptureScript();
    await chromeApi.storage.sync.set({ [AUTO_CAPTURE_STORAGE_KEY]: true });
    return { success: true };
}

async function disableAutoCapture() {
    await unregisterAutoCaptureScript();
    await chromeApi.permissions.remove({ origins: ["<all_urls>"] });
    await chromeApi.storage.sync.set({ [AUTO_CAPTURE_STORAGE_KEY]: false });
    return { success: true };
}

async function registerAutoCaptureScript() {
    const existing = await chromeApi.scripting.getRegisteredContentScripts({
        ids: [DYNAMIC_SCRIPT_ID]
    });
    if (existing.length > 0) return;

    await chromeApi.scripting.registerContentScripts([
        {
            id: DYNAMIC_SCRIPT_ID,
            matches: ["<all_urls>"],
            js: ["content/content.js"],
            css: ["content/content.css"],
            runAt: "document_idle"
        }
    ]);
}

async function unregisterAutoCaptureScript() {
    const existing = await chromeApi.scripting.getRegisteredContentScripts({
        ids: [DYNAMIC_SCRIPT_ID]
    });
    if (existing.length === 0) return;

    await chromeApi.scripting.unregisterContentScripts({ ids: [DYNAMIC_SCRIPT_ID] });
}

async function syncAutoCaptureState() {
    const { [AUTO_CAPTURE_STORAGE_KEY]: wantsAutoCapture } =
        await chromeApi.storage.sync.get(AUTO_CAPTURE_STORAGE_KEY);

    const hasPermission = await chromeApi.permissions.contains({ origins: ["<all_urls>"] });

    if (wantsAutoCapture && hasPermission) {
        await registerAutoCaptureScript();
    } else {
        await unregisterAutoCaptureScript();
        if (wantsAutoCapture && !hasPermission) {
            await chromeApi.storage.sync.set({ [AUTO_CAPTURE_STORAGE_KEY]: false });
        }
    }
}

chromeApi.runtime.onStartup.addListener(syncAutoCaptureState);
chromeApi.runtime.onInstalled.addListener(syncAutoCaptureState);

chromeApi.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request?.type === "HC_ENABLE_AUTO_CAPTURE") {
        enableAutoCapture().then(sendResponse);
        return true;
    }
    if (request?.type === "HC_DISABLE_AUTO_CAPTURE") {
        disableAutoCapture().then(sendResponse);
        return true;
    }
    if (request?.type === "HC_GET_AUTO_CAPTURE_STATE") {
        chromeApi.storage.sync.get(AUTO_CAPTURE_STORAGE_KEY)
            .then((r) => sendResponse({ enabled: Boolean(r[AUTO_CAPTURE_STORAGE_KEY]) }));
        return true;
    }
});