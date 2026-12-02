import { CONFIG } from '../config.js';

const chromeApi = typeof browser !== "undefined" ? browser : chrome;

const logger = {
    log: (...args) => CONFIG.DEBUG && console.log("[HC INTEL LAB]", ...args),
    warn: (...args) => CONFIG.DEBUG && console.warn("[HC INTEL LAB]", ...args),
    error: (...args) => CONFIG.DEBUG && console.error("[HC INTEL LAB]", ...args),
};

/** Shows the version from manifest.json, the only place it is set. */
function showVersion() {
    const tag = document.getElementById("version-tag");
    const version = chromeApi.runtime?.getManifest?.().version;
    if (tag && version) tag.textContent = `v${version}`;
}

async function init() {
    showVersion();

    const authSection = document.getElementById("auth-section");
    const activeSection = document.getElementById("active-section");
    const apiKeyInput = document.getElementById("api-key-input");
    const verifyBtn = document.getElementById("verify-key-btn");
    const toggleVisBtn = document.getElementById("toggle-visibility-btn");
    const authStatus = document.getElementById("auth-status");
    const logoutBtn = document.getElementById("reset-key-btn");
    const autoCaptureToggle = document.getElementById("auto-capture-toggle");
    const autoCaptureStatus = document.getElementById("auto-capture-status");

    if (!apiKeyInput || !verifyBtn || !authSection || !activeSection) {
        logger.error("Missing required DOM elements.");
        return;
    }

    await initPopupState();

    apiKeyInput.addEventListener("input", () => {
        verifyBtn.disabled = !apiKeyInput.value.trim();
    });

    toggleVisBtn?.addEventListener("click", () => {
        apiKeyInput.type = apiKeyInput.type === "password" ? "text" : "password";
    });

    verifyBtn.addEventListener("click", async () => {
        const key = apiKeyInput.value.trim();
        if (!key) return;

        verifyBtn.disabled = true;
        setButtonLoading(true, "Verifying...");
        setStatus("Verifying key with endpoint...", "info");

        try {
            const response = await fetch(`${CONFIG.API_ENDPOINT}/verify`, {
                method: "GET",
                headers: { apikey: key }
            });

            if (response.ok) {
                await saveKeyAndActivate(key);
            } else if (response.status === 401 || response.status === 403) {
                setStatus("Invalid API key. Authorization denied.", "error");
                resetVerifyButton();
            } else {
                logger.warn(`Unexpected status ${response.status} during verification.`);
                setStatus(`Verification failed (server error ${response.status}). Try again.`, "error");
                resetVerifyButton();
            }
        } catch (err) {
            logger.warn("Verification request failed (network error):", err);
            setStatus("Couldn't reach server. Check your connection and try again.", "error");
            resetVerifyButton();
        }
    });

    logoutBtn?.addEventListener("click", async () => {
        try {
            await chromeApi.storage.sync.remove("hclab_apikey");
            apiKeyInput.value = "";
            setStatus("", "");
            showAuthUI(false);
        } catch (err) {
            logger.error("Failed to remove key:", err);
        }
    });

    // ---- Auto-capture toggle ----
    if (autoCaptureToggle) {
        await initAutoCaptureToggleState();

        autoCaptureToggle.addEventListener("change", async () => {
            const wantsEnabled = autoCaptureToggle.checked;
            autoCaptureToggle.disabled = true;
            setAutoCaptureStatus("", "");

            try {
                const message = wantsEnabled
                    ? { type: "HC_ENABLE_AUTO_CAPTURE" }
                    : { type: "HC_DISABLE_AUTO_CAPTURE" };

                const result = await chromeApi.runtime.sendMessage(message);

                if (result?.success) {
                    setAutoCaptureStatus(
                        wantsEnabled ? "✓ Automatic capture enabled." : "Automatic capture disabled.",
                        "success"
                    );
                } else {
                    autoCaptureToggle.checked = !wantsEnabled;
                    setAutoCaptureStatus(
                        result?.error || "Permission was not granted.",
                        "error"
                    );
                }
            } catch (err) {
                logger.error("Auto-capture toggle failed:", err);
                autoCaptureToggle.checked = !wantsEnabled;
                setAutoCaptureStatus("Something went wrong. Try again.", "error");
            } finally {
                autoCaptureToggle.disabled = false;
            }
        });
    }

    async function initAutoCaptureToggleState() {
        try {
            const state = await chromeApi.runtime.sendMessage({ type: "HC_GET_AUTO_CAPTURE_STATE" });
            autoCaptureToggle.checked = Boolean(state?.enabled);
        } catch (err) {
            logger.error("Failed to read auto-capture state:", err);
        }
    }

    function setAutoCaptureStatus(message, kind) {
        if (!autoCaptureStatus) return;
        autoCaptureStatus.textContent = message;
        autoCaptureStatus.className = kind ? `status ${kind}` : "status";
    }

    async function initPopupState() {
        try {
            const data = await chromeApi.storage.sync.get("hclab_apikey");
            showAuthUI(Boolean(data?.hclab_apikey));
            if (data?.hclab_apikey) apiKeyInput.value = data.hclab_apikey;
        } catch (err) {
            logger.error("Storage init failed:", err);
            showAuthUI(false);
        }
    }

    async function saveKeyAndActivate(key) {
        await chromeApi.storage.sync.set({ hclab_apikey: key });
        setButtonLoading(false, "✓ Authenticated");
        setStatus("✓ Authenticated successfully", "success");
        setTimeout(() => {
            showAuthUI(true);
            resetVerifyButton();
        }, 500);
    }

    function showAuthUI(isAuthenticated) {
        authSection.classList.toggle("hidden", isAuthenticated);
        activeSection.classList.toggle("hidden", !isAuthenticated);
        if (!isAuthenticated) resetVerifyButton();
    }

    function resetVerifyButton() {
        verifyBtn.disabled = !apiKeyInput.value.trim();
        setButtonLoading(false, "Verify Key");
    }

    function setButtonLoading(isLoading, text) {
        const span = verifyBtn.querySelector(".btn-text");
        const icon = verifyBtn.querySelector(".btn-icon");
        if (span) span.textContent = text;
        if (icon) {
            icon.style.display = isLoading ? "none" : "block";
        }
    }

    function setStatus(message, kind) {
        if (!authStatus) return;
        authStatus.textContent = message;
        authStatus.className = kind ? `status ${kind}` : "status";
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
} else {
    init();
}