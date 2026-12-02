const chromeApi = globalThis.browser ?? globalThis.chrome;

if (!chromeApi?.runtime?.sendMessage) {
    throw new Error("HC Capture Intel: extension runtime API is unavailable.");
}

const MAX_HIGHLIGHT_CHARS = 500;
const MAX_COMMENT_CHARS = 1000;
const MIN_COMMENT_CHARS = 1;
const SEARCH_DEBOUNCE_MS = 300;

let activeFloatingBar = null;
let activeExpandedCard = null;
let currentSelectionData = null;

let searchResultsGrouped = [];
let selectedObjectsMap = new Map();
let searchDebounceTimer = null;
let latestSearchRequestId = 0;

let linkSuggestions = [];
let isLoadingLinkSuggestions = false;

let tagsList = [];
let collectionsList = [];
let selectedCollectionId = null;

function escapeHtml(value = "") {
    const element = document.createElement("div");
    element.textContent = String(value);
    // innerHTML leaves quotes alone, and this output also lands in attributes
    return element.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function encodeDataValue(value = "") {
    return encodeURIComponent(String(value));
}

function decodeDataValue(value = "") {
    try {
        return decodeURIComponent(value);
    } catch {
        return "";
    }
}

function clampText(value, maxLength) {
    return String(value ?? "").slice(0, maxLength);
}

function setButtonSaving(button, isSaving) {
    button.disabled = isSaving;

    if (isSaving) {
        button.innerHTML = "<span>Saving...</span>";
        return;
    }

    button.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 0 2 2z"></path>
      <polyline points="17 21 17 13 7 13 7 21"></polyline>
      <polyline points="7 3 7 8 15 8"></polyline>
    </svg>
    <span>Save highlight</span>
  `;
}

function sendMessage(message) {
    return new Promise((resolve, reject) => {
        try {
            chromeApi.runtime.sendMessage(message, (response) => {
                const error = chromeApi.runtime.lastError;

                if (error) {
                    reject(new Error(error.message));
                    return;
                }

                resolve(response);
            });
        } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
        }
    });
}

function normalizeResponse(response, fallbackMessage) {
    if (!response?.success) {
        throw new Error(response?.error || fallbackMessage);
    }

    return response.data;
}

async function fetchCollections() {
    const response = await sendMessage({
        type: "HC_GET_COLLECTIONS"
    });

    return normalizeResponse(response, "Failed to fetch collections.");
}

async function fetchLinkableOptions(query) {
    const normalizedQuery = String(query ?? "").trim();

    if (!normalizedQuery) {
        return [];
    }

    const response = await sendMessage({
        type: "HC_GET_LINKABLE_OPTIONS",
        query: normalizedQuery,
    });

    return normalizeResponse(response, "Failed to fetch linkable options.");
}

async function fetchLinkSuggestions(text) {
    const response = await sendMessage({
        type: "HC_SUGGEST_LINKS",
        text,
    });

    return normalizeResponse(response, "Failed to suggest links.");
}

async function saveHighlight(payload) {
    const response = await sendMessage({
        type: "HC_SAVE_HIGHLIGHT",
        payload,
    });

    return normalizeResponse(response, "Failed to save highlight.");
}

function getSelectionData(eventTarget) {
    let selectedText = "";
    let rect = null;

    if (
        eventTarget instanceof HTMLInputElement ||
        eventTarget instanceof HTMLTextAreaElement
    ) {
        const start = eventTarget.selectionStart;
        const end = eventTarget.selectionEnd;

        if (
            typeof start === "number" &&
            typeof end === "number" &&
            start !== end
        ) {
            selectedText = eventTarget.value.slice(start, end).trim();
            rect = eventTarget.getBoundingClientRect();
        }
    } else {
        const selection = window.getSelection();

        if (selection && selection.rangeCount > 0) {
            selectedText = selection.toString().trim();

            if (selectedText) {
                rect = selection.getRangeAt(0).getBoundingClientRect();
            }
        }
    }

    if (!selectedText || !rect) {
        return null;
    }

    const wasTruncated = selectedText.length > MAX_HIGHLIGHT_CHARS;
    const text = clampText(selectedText, MAX_HIGHLIGHT_CHARS);

    return {
        text,
        wasTruncated,
        url: window.location.href,
        domain: window.location.hostname.replace(/^www\./i, ""),
        title: document.title || "Untitled page",
        timestamp: new Date().toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
        }),
        rect,
    };
}

document.addEventListener("mouseup", (event) => {
    if (
        activeFloatingBar?.contains(event.target) ||
        activeExpandedCard?.contains(event.target)
    ) {
        return;
    }

    const selectionData = getSelectionData(event.target);

    if (!selectionData) {
        removeAllPopovers();
        return;
    }

    currentSelectionData = selectionData;
    showFloatingBar(selectionData.rect);
});

function showFloatingBar(rect) {
    removeAllPopovers();

    const bar = document.createElement("div");
    bar.id = "hclab-floating-bar";

    const top = rect.bottom + window.scrollY + 6;
    const left = Math.max(
        16,
        Math.min(rect.left + window.scrollX, window.innerWidth - 220)
    );

    bar.style.top = `${top}px`;
    bar.style.left = `${left}px`;

    bar.innerHTML = `
    <button id="hclab-btn-save-nb" class="hclab-bar-btn flex-main" type="button">
      <svg class="hclab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 0 2 2z"></path>
        <polyline points="17 21 17 13 7 13 7 21"></polyline>
        <polyline points="7 3 7 8 15 8"></polyline>
      </svg>
      <span>Save to notebook</span>
    </button>
    <div class="hclab-divider"></div>
    <button id="hclab-btn-copy" class="hclab-bar-btn icon-only" type="button" title="Copy text">
      <svg class="hclab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
    </button>
  `;

    document.body.appendChild(bar);
    activeFloatingBar = bar;

    bar.querySelector("#hclab-btn-save-nb").addEventListener("click", (event) => {
        event.stopPropagation();
        showExpandedCard(rect);
    });

    bar.querySelector("#hclab-btn-copy").addEventListener("click", async (event) => {
        event.stopPropagation();

        try {
            await navigator.clipboard.writeText(currentSelectionData?.text ?? "");
            const button = bar.querySelector("#hclab-btn-copy");
            button.style.color = "#10b981";
            setTimeout(removeAllPopovers, 600);
        } catch (error) {
            console.warn("[HC INTEL LAB] Clipboard write failed:", error);
        }
    });
}

function showExpandedCard(rect) {
    if (!currentSelectionData) {
        return;
    }

    removeAllPopovers();

    const card = document.createElement("div");
    card.id = "hclab-expanded-card";

    const top = rect.bottom + window.scrollY + 8;
    const left = Math.max(
        16,
        Math.min(rect.left + window.scrollX, window.innerWidth - 520)
    );

    card.style.top = `${top}px`;
    card.style.left = `${left}px`;

    const quote =
        currentSelectionData.text.length > 120
            ? `"${currentSelectionData.text.slice(0, 115)}..."`
            : `"${currentSelectionData.text}"`;

    const truncationNotice = currentSelectionData.wasTruncated
        ? `
      <div class="hclab-truncation-note">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <span>Highlight exceeded ${MAX_HIGHLIGHT_CHARS} characters; only the first ${MAX_HIGHLIGHT_CHARS} characters will be saved.</span>
      </div>
    `
        : "";

    card.innerHTML = `
    <div class="hclab-card-header">
      <div class="hclab-source-meta">
        <svg class="hclab-globe-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="2" y1="12" x2="22" y2="12"></line>
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
        </svg>
        <span class="hclab-domain">${escapeHtml(currentSelectionData.domain)}</span>
      </div>
      <button class="hclab-card-close" type="button" aria-label="Close">&times;</button>
    </div>

    <div class="hclab-doc-title">
      ${escapeHtml(currentSelectionData.title)} · ${escapeHtml(currentSelectionData.timestamp)}
    </div>

    <div class="hclab-quote-box">${escapeHtml(quote)}</div>
    ${truncationNotice}

    <div class="hclab-input-group">
      <textarea
        id="hclab-note-text"
        placeholder="Add analyst observation or key takeaways..."
        rows="2"
        maxlength="${MAX_COMMENT_CHARS}"
      ></textarea>
      <div class="hclab-field-footer">
        <span id="hclab-comment-error" class="hclab-field-error"></span>
        <span id="hclab-comment-counter" class="hclab-char-counter">
          0 / ${MAX_COMMENT_CHARS}
        </span>
      </div>
    </div>

    <div class="hclab-section-label">
      <svg class="hclab-label-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
      </svg>
      <span>Collection</span>
    </div>
    <div class="hclab-input-group">
      <select id="hclab-collection-select" class="hclab-select">
        <option value="">No Collection (Unassigned)</option>
      </select>
    </div>

    <div class="hclab-section-label">
      <svg class="hclab-label-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
      </svg>
      <span>Link objects</span>
    </div>
    <div class="hclab-objects-container">
      <div id="hclab-selected-chips" class="hclab-chips-row"></div>
      <div id="hclab-link-suggestions" class="hclab-link-suggestions"></div>
      <input
        id="hclab-object-search"
        type="text"
        placeholder="Search entities..."
        autocomplete="off"
      />
      <div id="hclab-objects-list" class="hclab-objects-list"></div>
    </div>

    <div class="hclab-section-label">
      <svg class="hclab-label-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
        <line x1="7" y1="7" x2="7.01" y2="7"></line>
      </svg>
      <span>Tags</span>
    </div>
    <div class="hclab-input-group hclab-tags-container">
      <div id="hclab-tags-chips" class="hclab-chips-row"></div>
      <input
        id="hclab-tags-input"
        type="text"
        placeholder="Type a tag and press space..."
        autocomplete="off"
      />
    </div>

    <button id="hclab-submit-highlight" class="hclab-save-btn" type="button" disabled>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 0 2 2z"></path>
        <polyline points="17 21 17 13 7 13 7 21"></polyline>
        <polyline points="7 3 7 8 15 8"></polyline>
      </svg>
      <span>Save highlight</span>
    </button>

    <div id="hclab-card-status" role="status"></div>
  `;

    document.body.appendChild(card);
    activeExpandedCard = card;

    const noteInput = card.querySelector("#hclab-note-text");
    const collectionSelect = card.querySelector("#hclab-collection-select");
    const searchInput = card.querySelector("#hclab-object-search");
    const tagInput = card.querySelector("#hclab-tags-input");
    const saveButton = card.querySelector("#hclab-submit-highlight");

    card.querySelector(".hclab-card-close").addEventListener("click", removeAllPopovers);

    loadLinkSuggestions(card, currentSelectionData.text);

    // Fetch and populate collections
    fetchCollections()
        .then((collections) => {
            collectionsList = collections;
            collectionSelect.innerHTML = `
                <option value="">No Collection (Unassigned)</option>
                ${collections.map(c => `<option value="${escapeHtml(c.collectionId)}">${escapeHtml(c.name)}</option>`).join('')}
            `;
        })
        .catch((err) => {
            console.warn("[HC INTEL LAB] Failed to load collections:", err);
        });

    collectionSelect.addEventListener("change", (e) => {
        selectedCollectionId = e.target.value || null;
    });

    noteInput.addEventListener("input", () => {
        if (noteInput.value.length > MAX_COMMENT_CHARS) {
            noteInput.value = noteInput.value.slice(0, MAX_COMMENT_CHARS);
        }

        updateCommentState();
        updateSaveButtonState();
    });

    searchInput.addEventListener("input", () => {
        const query = searchInput.value.trim();

        clearTimeout(searchDebounceTimer);

        if (!query) {
            searchResultsGrouped = [];
            renderGroupedObjects([]);
            return;
        }

        const listContainer = card.querySelector("#hclab-objects-list");
        listContainer.innerHTML = '<div class="hclab-loading-text">Searching...</div>';

        const requestId = ++latestSearchRequestId;

        searchDebounceTimer = setTimeout(async () => {
            try {
                const rawData = await fetchLinkableOptions(query);

                if (
                    requestId !== latestSearchRequestId ||
                    activeExpandedCard !== card ||
                    searchInput.value.trim() !== query
                ) {
                    return;
                }

                searchResultsGrouped = Array.isArray(rawData) ? rawData.flat(1) : [];
                renderGroupedObjects(searchResultsGrouped);
            } catch (error) {
                if (requestId !== latestSearchRequestId || activeExpandedCard !== card) {
                    return;
                }

                const container = card.querySelector("#hclab-objects-list");
                container.innerHTML = `<div class="hclab-loading-error">${escapeHtml(
                    error.message || "Failed to fetch options."
                )}</div>`;
            }
        }, SEARCH_DEBOUNCE_MS);
    });

    tagInput.addEventListener("keydown", (event) => {
        if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            commitTag(tagInput.value);
            tagInput.value = "";
            return;
        }

        if (
            event.key === "Backspace" &&
            !tagInput.value &&
            tagsList.length > 0
        ) {
            tagsList.pop();
            renderTagChips();
        }
    });

    saveButton.addEventListener("click", async () => {
        const status = card.querySelector("#hclab-card-status");
        const comment = clampText(noteInput.value.trim(), MAX_COMMENT_CHARS);

        if (!isFormValid(comment)) {
            updateCommentState();
            updateSaveButtonState();
            return;
        }

        if (tagInput.value.trim()) {
            commitTag(tagInput.value);
            tagInput.value = "";
        }

        const linkedObjects = {
            ThreatActors: [],
            Software: [],
            Techniques: [],
            entity: [],
        };

        for (const object of selectedObjectsMap.values()) {
            const value = String(object?.value ?? "");

            if (value.startsWith("TA-")) {
                linkedObjects.ThreatActors.push(value);
            } else if (value.startsWith("MAL-") || value.startsWith("TOOL-")) {
                linkedObjects.Software.push(value);
            } else if (value.startsWith("TECH-")) {
                linkedObjects.Techniques.push(value);
            } else if (value.startsWith("ent_")) {
                linkedObjects.entity.push(value);
            }
        }

        const payload = {
            comment,
            highlight_text: currentSelectionData.text,
            source_title: currentSelectionData.title,
            source_domain: currentSelectionData.domain,
            source_url: currentSelectionData.url,
            collectionId: selectedCollectionId,
            tags: [...tagsList],
            linkedObjects,
        };

        setButtonSaving(saveButton, true);
        status.textContent = "";
        status.className = "";

        try {
            await saveHighlight(payload);

            status.className = "hclab-status-success";
            status.textContent = "✓ Saved to notebook";
            setTimeout(removeAllPopovers, 1000);
        } catch (error) {
            setButtonSaving(saveButton, false);
            status.className = "hclab-status-error";
            status.textContent = error.message || "Failed to save highlight.";
        }
    });

    renderTagChips();
    updateCommentState();
    updateSaveButtonState();
}

function isFormValid(comment) {
    return (
        typeof comment === "string" &&
        comment.trim().length >= MIN_COMMENT_CHARS &&
        comment.length <= MAX_COMMENT_CHARS &&
        currentSelectionData?.text?.length > 0 &&
        currentSelectionData.text.length <= MAX_HIGHLIGHT_CHARS
    );
}

function updateCommentState() {
    const card = activeExpandedCard;
    if (!card) {
        return;
    }

    const input = card.querySelector("#hclab-note-text");
    const counter = card.querySelector("#hclab-comment-counter");
    const error = card.querySelector("#hclab-comment-error");
    const length = input.value.length;

    counter.textContent = `${length} / ${MAX_COMMENT_CHARS}`;
    counter.classList.remove(
        "hclab-char-counter-warning",
        "hclab-char-counter-error"
    );

    if (!input.value.trim()) {
        input.classList.add("hclab-input-error");
        error.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
            <span>Observation is required.</span>
        `;
    } else if (length >= MAX_COMMENT_CHARS) {
        input.classList.add("hclab-input-error");
        counter.classList.add("hclab-char-counter-error");
        error.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
            <span>Comment cannot exceed ${MAX_COMMENT_CHARS} characters.</span>
        `;
    } else {
        input.classList.remove("hclab-input-error");
        if (length >= MAX_COMMENT_CHARS * 0.9) {
            counter.classList.add("hclab-char-counter-warning");
        }
        error.innerHTML = "";
    }
}

function updateSaveButtonState() {
    const card = activeExpandedCard;
    if (!card) {
        return;
    }

    const input = card.querySelector("#hclab-note-text");
    const button = card.querySelector("#hclab-submit-highlight");

    if (!button.disabled || button.textContent !== "Saving...") {
        button.disabled = !isFormValid(input.value.trim());
    }
}

function commitTag(rawValue) {
    const tag = String(rawValue ?? "").trim();

    if (!tag || tagsList.includes(tag)) {
        return;
    }

    tagsList.push(tag);
    renderTagChips();
}

function renderTagChips() {
    const container = activeExpandedCard?.querySelector("#hclab-tags-chips");

    if (!container) {
        return;
    }

    container.innerHTML = tagsList
        .map(
            (tag) => `
    <span class="hclab-chip">
      <span>${escapeHtml(tag)}</span>
      <button
        class="hclab-chip-remove"
        type="button"
        data-tag="${encodeDataValue(tag)}"
        aria-label="Remove ${escapeHtml(tag)}"
      >&times;</button>
    </span>
  `
        )
        .join("");

    container.querySelectorAll(".hclab-chip-remove").forEach((button) => {
        button.addEventListener("click", () => {
            const tag = decodeDataValue(button.dataset.tag);
            tagsList = tagsList.filter((item) => item !== tag);
            renderTagChips();
        });
    });
}

async function loadLinkSuggestions(card, text) {
    linkSuggestions = [];
    isLoadingLinkSuggestions = true;
    renderLinkSuggestions();

    let suggestions = [];
    try {
        suggestions = await fetchLinkSuggestions(text);
    } catch (error) {
        // Suggestions are a convenience: manual search still works without them
        console.warn("[HC INTEL LAB] Failed to load link suggestions:", error);
    }

    if (activeExpandedCard !== card) {
        return;
    }

    isLoadingLinkSuggestions = false;

    for (const suggestion of Array.isArray(suggestions) ? suggestions : []) {
        if (selectedObjectsMap.has(suggestion.value)) {
            continue;
        }

        if (suggestion.confidence === "high") {
            selectedObjectsMap.set(suggestion.value, { ...suggestion, isAutoLinked: true });
        } else {
            linkSuggestions.push(suggestion);
        }
    }

    renderGroupedObjects(searchResultsGrouped);
}

const MAX_NOTE_VALUE_CHARS = 28;
const MAX_NOTE_OBSERVABLES = 2;

/** Keeps both ends of a long hash or URL readable: "7d793037a076…0282f2f435e7" */
function shortenNoteValue(value) {
    const text = String(value ?? "");

    if (text.length <= MAX_NOTE_VALUE_CHARS) {
        return text;
    }

    const keep = Math.floor((MAX_NOTE_VALUE_CHARS - 1) / 2);
    return `${text.slice(0, keep)}…${text.slice(-keep)}`;
}

/**
 * Says why something was suggested: "matches observable domain.com" for an entity, "matched
 * Cozy Bear" when the highlight used a different name than the object's own.
 */
function linkMatchNote(object) {
    const observables = Array.isArray(object?.observables) ? object.observables : [];

    if (observables.length) {
        const shown = observables
            .slice(0, MAX_NOTE_OBSERVABLES)
            .map((o) => shortenNoteValue(o.value))
            .join(", ");
        const more = observables.length - MAX_NOTE_OBSERVABLES;
        const via = observables.length === 1 && observables[0].via
            ? ` via ${shortenNoteValue(observables[0].via)}`
            : "";
        const fullText = observables
            .map((o) => (o.via ? `${o.value} (via ${o.via})` : o.value))
            .join(", ");

        return `<span class="hclab-link-matched" title="${escapeHtml(fullText)}">matches observable${observables.length > 1 ? "s" : ""} ${escapeHtml(shown)}${more > 0 ? ` +${more}` : ""}${escapeHtml(via)}</span>`;
    }

    const matched = String(object?.matched ?? "");

    if (!matched || matched.toLowerCase() === String(object?.label ?? "").toLowerCase()) {
        return "";
    }

    return `<span class="hclab-link-matched">matched ${escapeHtml(matched)}</span>`;
}

function renderLinkSuggestions() {
    const card = activeExpandedCard;
    const container = card?.querySelector("#hclab-link-suggestions");

    if (!container) {
        return;
    }

    if (isLoadingLinkSuggestions) {
        container.innerHTML = `<div class="hclab-link-suggestions-note">Looking for mentions...</div>`;
        return;
    }

    const pending = linkSuggestions.filter((s) => !selectedObjectsMap.has(s.value));
    const hasAutoLinked = Array.from(selectedObjectsMap.values()).some((o) => o.isAutoLinked);
    const autoLinkedNote = hasAutoLinked
        ? `<div class="hclab-link-suggestions-note">Linked automatically. Remove any that don't fit.</div>`
        : "";

    container.innerHTML = pending.length
        ? `
      ${autoLinkedNote}
      <div class="hclab-link-suggestions-note">Possible matches, click to link:</div>
      <div class="hclab-chips-row">
        ${pending.map((suggestion) => `
          <button
            class="hclab-link-suggestion"
            type="button"
            data-value="${encodeDataValue(suggestion.value)}"
          >
            <span class="hclab-chip-icon">${getIconForValue(suggestion.value)}</span>
            <span>${escapeHtml(suggestion.label)}</span>
            ${linkMatchNote(suggestion)}
          </button>
        `).join("")}
      </div>
    `
        : autoLinkedNote;

    container.querySelectorAll(".hclab-link-suggestion").forEach((button) => {
        button.addEventListener("click", () => {
            const value = decodeDataValue(button.dataset.value);
            const suggestion = linkSuggestions.find((s) => s.value === value);

            if (suggestion) {
                selectedObjectsMap.set(value, suggestion);
                renderGroupedObjects(searchResultsGrouped);
            }
        });
    });
}

function renderGroupedObjects(items) {
    const card = activeExpandedCard;
    if (!card) {
        return;
    }

    const chipsContainer = card.querySelector("#hclab-selected-chips");
    const listContainer = card.querySelector("#hclab-objects-list");
    const searchInput = card.querySelector("#hclab-object-search");

    const selectedItems = Array.from(selectedObjectsMap.values());

    chipsContainer.innerHTML = selectedItems
        .map(
            (object) => `
    <span class="hclab-chip">
      <span class="hclab-chip-icon">${getIconForValue(object.value)}</span>
      <span>${escapeHtml(object.label)}</span>
      ${linkMatchNote(object)}
      <button
        class="hclab-chip-remove"
        type="button"
        data-value="${encodeDataValue(object.value)}"
        aria-label="Remove ${escapeHtml(object.label)}"
      >&times;</button>
    </span>
  `
        )
        .join("");

    chipsContainer.querySelectorAll(".hclab-chip-remove").forEach((button) => {
        button.addEventListener("click", () => {
            const value = decodeDataValue(button.dataset.value);
            const removed = selectedObjectsMap.get(value);
            selectedObjectsMap.delete(value);

            // An automatic link the user removes stays one click away
            if (removed?.isAutoLinked && !linkSuggestions.some((s) => s.value === value)) {
                linkSuggestions.push(removed);
            }

            renderGroupedObjects(items);
        });
    });

    renderLinkSuggestions();

    if (!searchInput.value.trim()) {
        listContainer.innerHTML = "";
        return;
    }

    const flatItems = Array.isArray(items) ? items.flat(Infinity) : [];
    const selectableItems = new Map();
    const html = [];

    for (const item of flatItems) {
        if (!item || typeof item !== "object") {
            continue;
        }

        if (item.type === "label") {
            html.push(
                `<div class="hclab-category-header">${escapeHtml(item.label)}</div>`
            );
            continue;
        }

        if (!item.value) {
            continue;
        }

        const value = String(item.value);
        const label = String(item.label ?? value);
        const checked = selectedObjectsMap.has(value) ? "checked" : "";

        selectableItems.set(value, { ...item, value, label });

        html.push(`
      <label class="hclab-object-item ${checked ? "selected" : ""}">
        <input
          type="checkbox"
          data-value="${encodeDataValue(value)}"
          ${checked}
        />
        <span class="hclab-item-icon">${getIconForValue(value)}</span>
        <span class="hclab-item-name">${escapeHtml(label)}</span>
      </label>
    `);
    }

    listContainer.innerHTML = html.length
        ? html.join("")
        : `<div class="hclab-empty-text">No matching objects found</div>`;

    listContainer
        .querySelectorAll('input[type="checkbox"]')
        .forEach((checkbox) => {
            checkbox.addEventListener("change", () => {
                const value = decodeDataValue(checkbox.dataset.value);
                const object = selectableItems.get(value);

                if (checkbox.checked && object) {
                    selectedObjectsMap.set(value, object);
                } else {
                    selectedObjectsMap.delete(value);
                }

                renderGroupedObjects(items);
            });
        });
}

function getIconForValue(value = "") {
    const attrs = `
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
  `;

    // Threat Actors -> Venetian Mask (i-lucide-venetian-mask)
    if (value.startsWith("TA-")) {
        return `
      <svg ${attrs} class="hclab-icon-ta">
        <path d="M2 12a5 5 0 0 0 5 5 8 8 0 0 1 5 2 8 8 0 0 1 5-2 5 5 0 0 0 5-5V7h-3a8 8 0 0 0-7 4 8 8 0 0 0-7-4H2z"></path>
        <path d="M6 11c1.5 0 3 .5 3 2s-1.5 2-3 2-3-.5-3-2 1.5-2 3-2z"></path>
        <path d="M18 11c1.5 0 3 .5 3 2s-1.5 2-3 2-3-.5-3-2 1.5-2 3-2z"></path>
      </svg>
    `;
    }

    // Software -> Package (i-lucide-package)
    if (value.startsWith("MAL-") || value.startsWith("TOOL-")) {
        return `
      <svg ${attrs}>
        <path d="m7.5 4.27 9 5.15"></path>
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"></path>
        <path d="m3.3 7 8.7 5 8.7-5"></path>
        <path d="M12 22V12"></path>
      </svg>
    `;
    }

    // ATT&CK techniques -> Crosshair (i-lucide-crosshair)
    if (value.startsWith("TECH-")) {
        return `
      <svg ${attrs}>
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="22" x2="18" y1="12" y2="12"></line>
        <line x1="6" x2="2" y1="12" y2="12"></line>
        <line x1="12" x2="12" y1="6" y2="2"></line>
        <line x1="12" x2="12" y1="22" y2="18"></line>
      </svg>
    `;
    }

    // Entities -> Orbit (i-lucide-orbit)
    if (value.startsWith("ent_")) {
        return `
      <svg ${attrs}>
        <circle cx="12" cy="12" r="3"></circle>
        <circle cx="19" cy="5" r="2"></circle>
        <circle cx="5" cy="19" r="2"></circle>
        <path d="M10.4 21.9a10 10 0 0 0 9.941-15.416"></path>
        <path d="M13.5 2.1a10 10 0 0 0-9.841 15.416"></path>
      </svg>
    `;
    }

    return `<svg ${attrs}><circle cx="12" cy="12" r="8"/></svg>`;
}

function removeAllPopovers() {
    clearTimeout(searchDebounceTimer);
    latestSearchRequestId += 1;

    activeFloatingBar?.remove();
    activeExpandedCard?.remove();

    activeFloatingBar = null;
    activeExpandedCard = null;

    searchResultsGrouped = [];
    selectedObjectsMap.clear();
    linkSuggestions = [];
    isLoadingLinkSuggestions = false;
    tagsList = [];
    selectedCollectionId = null;
}