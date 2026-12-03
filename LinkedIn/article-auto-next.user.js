// ==UserScript==
// @name         [LinkedIn] Article Auto Next
// @namespace    https://github.com/myouisaur/Work_Inno
// @icon         https://www.linkedin.com/favicon.ico
// @version      1.0
// @description  Shows a cancelable countdown on article lessons, then automatically moves on to the next lesson.
// @author       Xiv
// @match        *://*.linkedin.com/learning/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @run-at       document-idle
// @noframes
// @updateURL    https://myouisaur.github.io/Work_Inno/LinkedIn/article-auto-next.user.js
// @downloadURL  https://myouisaur.github.io/Work_Inno/LinkedIn/article-auto-next.user.js
// ==/UserScript==

/*
 * FEATURES
 *  - On an article lesson, a countdown card appears in the center of the screen. When it reaches zero,
 *    the script clicks the lesson's "Next" button for you.
 *  - Cancel (button or Esc) stops auto-next for that lesson. A small bar then offers Resume or Turn off.
 *  - The countdown pauses while the tab is in the background, so it never advances while you're away.
 *  - Quizzes, exams, and videos are never auto-advanced.
 *  - The on/off setting is remembered and shared between tabs.
 *
 * SAFETY
 *  - If the Next button is clicked but the page does not change (3 times in a row), auto-next stops and says why.
 *    This only triggers when something is broken; normal use is never limited.
 *
 * CONFIGURATION
 *  - Everything tunable lives in CONFIG below (for example COUNTDOWN_SECONDS).
 *  - Set DEBUG to true to see verbose logs in the browser console.
 *
 * TROUBLESHOOTING
 *  - No countdown on an article: LinkedIn may have changed the page layout. Update CONFIG.SELECTORS.
 *  - "Auto-next stopped": the Next button no longer responds to the script. Click "Try again" or update the selectors.
 *
 * KNOWN LIMITATIONS
 *  - The Next button has no stable class name, so it is found by its text ("Next") or, failing that, by position.
 *    Add other languages' words for "Next" to CONFIG.NEXT_LABELS.
 */

(function () {
    'use strict';

    // Guard against double execution (e.g. a script manager injecting twice).
    if (window.xivAutoNextInitialized) return;
    window.xivAutoNextInitialized = true;

    const DEBUG = false;

    // ==========================================
    // CONFIGURATION
    // ==========================================
    const CONFIG = {
        LOG_PREFIX: '[LinkedInAutoNext]',

        // Selectors — arrays are ordered fallback chains: the first selector that matches wins.
        SELECTORS: {
            SCOPE: ['.classroom-layout__screen', '.classroom-layout__content', 'main'],
            // Only article lessons have this paging bar, which is what keeps quizzes, exams, and videos untouched.
            PAGING: ['.classroom-multimedia__paging'],
            PAGING_BUTTON: 'button',
            EDITABLE: 'input, textarea, select, [contenteditable="true"]'
        },

        // Lowercase button texts that mean "Next". Used because the button has no stable class or ID.
        NEXT_LABELS: ['next'],

        // CSS Classes
        CLASSES: {
            ROOT: 'xiv-an-root',
            MODAL: 'xiv-an-modal',
            TITLE: 'xiv-an-title',
            NUMBER: 'xiv-an-number',
            UNIT: 'xiv-an-unit',
            TRACK: 'xiv-an-track',
            BAR: 'xiv-an-bar',
            HINT: 'xiv-an-hint',
            ACTIONS: 'xiv-an-actions',
            BTN_PRIMARY: 'xiv-an-btn-primary',
            BTN_TEXT: 'xiv-an-btn-text',
            CHIP: 'xiv-an-chip',
            CHIP_TEXT: 'xiv-an-chip-text'
        },

        // DOM IDs
        IDS: {
            STYLE: 'xiv-autonext-styles',
            MODAL_TITLE: 'xiv-an-modal-title',
            MODAL_HINT: 'xiv-an-modal-hint'
        },

        // Storage Keys
        STORAGE: {
            SETTINGS: 'xiv_autonext_settings',
            SCHEMA_VERSION: 1
        },

        // Timing
        TIMING: {
            COUNTDOWN_SECONDS: 15,
            OBSERVER_DEBOUNCE_MS: 250,
            TICK_PADDING_MS: 5,
            NAV_CONFIRM_MS: 8000
        },

        // Safety — counts failures only (Next clicked but nothing happened), never successful advances.
        SAFETY: {
            MAX_CONSECUTIVE_FAILURES: 3
        },

        // Feature Flags
        FLAGS: {
            PAUSE_WHEN_TAB_HIDDEN: true
        },

        // User-facing text
        TEXT: {
            MODAL_TITLE: 'Moving to the next lesson',
            UNIT_ONE: 'second',
            UNIT_MANY: 'seconds',
            HINT: 'Press Esc to cancel.',
            CANCEL: 'Cancel',
            TURN_OFF: 'Turn off auto-next',
            CHIP_PAUSED: 'Auto-next paused for this lesson.',
            CHIP_OFF: 'Auto-next is off.',
            CHIP_HALTED: 'Auto-next stopped because the Next button is not responding. The site layout may have changed.',
            RESUME: 'Resume',
            TURN_OFF_SHORT: 'Turn off',
            TURN_ON: 'Turn on',
            TRY_AGAIN: 'Try again'
        },

        // Action names wired to buttons through data attributes (single delegated click listener).
        ACTIONS: {
            ATTR: 'data-xiv-action',
            CANCEL: 'cancel',
            TURN_OFF: 'turn-off',
            TURN_ON: 'turn-on',
            RESUME: 'resume',
            TRY_AGAIN: 'try-again'
        },

        // Misc
        OBSERVER_OPTIONS: { childList: true, subtree: true },
        DEFAULT_SETTINGS: { version: 1, enabled: true }
    };

    const C = CONFIG.CLASSES;
    const S = CONFIG.SELECTORS;
    const T = CONFIG.TEXT;
    const A = CONFIG.ACTIONS;
    const TOTAL_MS = CONFIG.TIMING.COUNTDOWN_SECONDS * 1000;

    // The Navigation API reports SPA route changes reliably. Where it is missing (Firefox, Safari)
    // we fall back to keeping a debounced body observer alive instead.
    const SUPPORTS_NAVIGATION_API = Boolean(
        window.navigation && typeof window.navigation.addEventListener === 'function'
    );

    /*
     * Phases:
     *  idle       – nothing running
     *  counting   – countdown card visible and ticking
     *  advancing  – Next was clicked, waiting to see the page change
     *  halted     – safety stop after repeated failures
     */
    const state = {
        phase: 'idle',
        settings: { ...CONFIG.DEFAULT_SETTINGS },
        lastKey: null,
        activeKey: null,
        cancelledKey: null,
        failures: 0,
        deadline: 0,
        remainingMs: TOTAL_MS,
        scope: null,
        scopeObserver: null,
        bodyObserver: null,
        debounceTimer: 0,
        frameId: 0,
        tickTimer: 0,
        confirmTimer: 0,
        barAnimation: null,
        ui: null
    };

    // ==========================================
    // UTILITIES
    // ==========================================

    function log(moduleName, message) {
        if (!DEBUG) return;
        console.log(`${CONFIG.LOG_PREFIX}[${moduleName}] ${message}`);
    }

    function warn(moduleName, message) {
        console.warn(`${CONFIG.LOG_PREFIX}[${moduleName}] ${message}`);
    }

    function reportError(moduleName, error) {
        const detail = error && error.message ? error.message : String(error);
        console.error(
            `${CONFIG.LOG_PREFIX}[${moduleName}] Something went wrong. ` +
            `The site layout may have changed. Details: ${detail}`
        );
    }

    /**
     * Wraps a function so a failure in one feature is logged instead of crashing the others.
     * Also catches rejected Promises from async functions.
     */
    function guard(moduleName, fn) {
        return function guarded(...args) {
            try {
                const result = fn(...args);
                if (result && typeof result.catch === 'function') {
                    result.catch((error) => reportError(moduleName, error));
                }
                return result;
            } catch (error) {
                reportError(moduleName, error);
                return undefined;
            }
        };
    }

    function queryFirst(selectors, root) {
        for (let i = 0; i < selectors.length; i++) {
            const node = root.querySelector(selectors[i]);
            if (!node) continue;
            if (i > 0) log('Selectors', `Primary selector missed; using fallback "${selectors[i]}".`);
            return node;
        }
        return null;
    }

    function cleanText(value) {
        return (value || '').replace(/\s+/g, ' ').trim();
    }

    function isDisabled(button) {
        return button.disabled || button.getAttribute('aria-disabled') === 'true';
    }

    function prefersReducedMotion() {
        return typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    // ==========================================
    // SETTINGS (persisted on/off switch)
    // ==========================================

    const hasGmStorage = () => typeof GM_getValue === 'function' && typeof GM_setValue === 'function';

    /** Accepts only a well-formed settings object; anything else falls back to safe defaults. */
    function validateSettings(raw) {
        const defaults = CONFIG.DEFAULT_SETTINGS;
        if (!raw || typeof raw !== 'object') return { ...defaults };
        return {
            version: CONFIG.STORAGE.SCHEMA_VERSION,
            enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled
        };
    }

    function readStoredString() {
        if (hasGmStorage()) return GM_getValue(CONFIG.STORAGE.SETTINGS, null);
        try {
            return window.localStorage.getItem(CONFIG.STORAGE.SETTINGS);
        } catch (error) {
            log('Settings', `Storage unavailable: ${error.message}`);
            return null;
        }
    }

    function loadSettings() {
        try {
            const stored = readStoredString();
            return validateSettings(stored ? JSON.parse(stored) : null);
        } catch (error) {
            warn('Settings', 'Saved settings were unreadable, so defaults are being used.');
            return { ...CONFIG.DEFAULT_SETTINGS };
        }
    }

    function saveSettings() {
        const payload = JSON.stringify(state.settings);
        try {
            if (hasGmStorage()) GM_setValue(CONFIG.STORAGE.SETTINGS, payload);
            else window.localStorage.setItem(CONFIG.STORAGE.SETTINGS, payload);
        } catch (error) {
            warn('Settings', 'Could not save your auto-next setting. It will reset when the page reloads.');
        }
    }

    function listenForSettingChanges() {
        if (typeof GM_addValueChangeListener !== 'function') return;

        GM_addValueChangeListener(CONFIG.STORAGE.SETTINGS, guard('Settings', (name, oldValue, newValue, remote) => {
            if (!remote) return;
            try {
                state.settings = validateSettings(JSON.parse(newValue));
            } catch (error) {
                state.settings = { ...CONFIG.DEFAULT_SETTINGS };
            }
            scheduleSync();
        }));
    }

    // ==========================================
    // STYLES
    // ==========================================

    /* Sizes use `em` so the card scales with the page's text size, not LinkedIn's small root font size. */
    function buildCss() {
        return `
            .${C.ROOT} {
                --xiv-card-bg: #ffffff;
                --xiv-card-fg: #1f2937;
                --xiv-muted: #4b5563;
                --xiv-border: rgba(0, 0, 0, 0.15);
                --xiv-accent: #0a66c2;
                --xiv-accent-hover: #004182;
                --xiv-accent-fg: #ffffff;
                --xiv-track: rgba(0, 0, 0, 0.12);
                font: 400 1em/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
                color: var(--xiv-card-fg);
            }

            @media (prefers-color-scheme: dark) {
                .${C.ROOT} {
                    --xiv-card-bg: #1b1f23;
                    --xiv-card-fg: #f3f4f6;
                    --xiv-muted: #b6bcc4;
                    --xiv-border: rgba(255, 255, 255, 0.2);
                    --xiv-accent: #70b5f9;
                    --xiv-accent-hover: #9bcbfc;
                    --xiv-accent-fg: #000000;
                    --xiv-track: rgba(255, 255, 255, 0.2);
                }
            }

            .${C.MODAL}[hidden], .${C.CHIP}[hidden] { display: none; }

            /* Centered card with no backdrop, so the lesson stays readable while the timer runs. */
            .${C.MODAL} {
                position: fixed;
                inset: 0;
                z-index: 2147483000;
                margin: auto;
                inline-size: min(90vw, 22em);
                block-size: fit-content;
                padding: 1.5em;
                box-sizing: border-box;
                border: 0.0625rem solid var(--xiv-border);
                border-radius: 0.9em;
                background: var(--xiv-card-bg);
                text-align: center;
                box-shadow: 0 1em 3em rgba(0, 0, 0, 0.3);
                animation: xiv-an-pop 0.2s ease-out;
            }

            .${C.TITLE} { margin: 0 0 0.5em; font-size: 1.05em; font-weight: 600; }

            .${C.NUMBER} {
                display: block;
                font-size: 3.5em;
                font-weight: 700;
                line-height: 1.1;
                font-variant-numeric: tabular-nums;
                color: var(--xiv-accent);
            }
            .${C.UNIT} { display: block; margin-block-end: 0.9em; color: var(--xiv-muted); font-size: 0.9em; }

            .${C.TRACK} {
                overflow: hidden;
                block-size: 0.5em;
                border-radius: 999em;
                background: var(--xiv-track);
            }
            .${C.BAR} {
                block-size: 100%;
                border-radius: inherit;
                background: var(--xiv-accent);
                transform-origin: left center;
            }

            .${C.HINT} { margin: 0.9em 0 0.9em; color: var(--xiv-muted); font-size: 0.85em; }

            .${C.ACTIONS} {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: center;
                gap: 0.6em;
            }

            .${C.BTN_PRIMARY}, .${C.BTN_TEXT} {
                font: inherit;
                font-size: 0.95em;
                font-weight: 600;
                line-height: 1.2;
                cursor: pointer;
                border-radius: 999em;
                transition: background-color 0.15s ease, color 0.15s ease, transform 0.15s ease;
            }
            .${C.BTN_PRIMARY} {
                padding: 0.55em 1.4em;
                border: 0;
                background: var(--xiv-accent);
                color: var(--xiv-accent-fg);
            }
            .${C.BTN_PRIMARY}:hover { background: var(--xiv-accent-hover); }
            .${C.BTN_TEXT} {
                padding: 0.55em 0.9em;
                border: 0;
                background: transparent;
                color: var(--xiv-accent);
            }
            .${C.BTN_TEXT}:hover { background: var(--xiv-track); }
            .${C.BTN_PRIMARY}:active, .${C.BTN_TEXT}:active { transform: scale(0.97); }
            .${C.BTN_PRIMARY}:focus-visible, .${C.BTN_TEXT}:focus-visible {
                outline: 0.15em solid var(--xiv-accent-hover);
                outline-offset: 0.15em;
            }

            .${C.CHIP} {
                position: fixed;
                inset-inline: 0;
                inset-block-end: clamp(1rem, 5vh, 2.5rem);
                z-index: 2147483000;
                margin-inline: auto;
                inline-size: max-content;
                max-inline-size: min(92vw, 34em);
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: center;
                gap: 0.4em 0.9em;
                padding: 0.5em 0.6em 0.5em 1.1em;
                box-sizing: border-box;
                border: 0.0625rem solid var(--xiv-border);
                border-radius: 1.4em;
                background: var(--xiv-card-bg);
                font-size: 0.92em;
                box-shadow: 0 0.5em 1.5em rgba(0, 0, 0, 0.25);
                animation: xiv-an-pop 0.2s ease-out;
            }
            .${C.CHIP_TEXT} { color: var(--xiv-card-fg); }

            @keyframes xiv-an-pop {
                from { opacity: 0; transform: translateY(0.6em) scale(0.97); }
                to { opacity: 1; transform: none; }
            }

            @media (pointer: coarse) {
                .${C.BTN_PRIMARY}, .${C.BTN_TEXT} { min-block-size: 2.75em; }
            }

            @media (prefers-reduced-motion: reduce) {
                .${C.MODAL}, .${C.CHIP} { animation: none; }
                .${C.BTN_PRIMARY}, .${C.BTN_TEXT} { transition: none; }
            }
        `;
    }

    function injectStyles() {
        if (document.getElementById(CONFIG.IDS.STYLE)) return;

        const style = document.createElement('style');
        style.id = CONFIG.IDS.STYLE;
        style.textContent = buildCss();
        (document.head || document.documentElement).appendChild(style);
    }

    // ==========================================
    // UI (countdown card + status bar)
    // ==========================================

    function createElement(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function createActionButton(className, label, action) {
        const btn = createElement('button', className, label);
        btn.type = 'button';
        btn.setAttribute(A.ATTR, action);
        return btn;
    }

    function buildModal() {
        const modal = createElement('div', C.MODAL);
        modal.hidden = true;
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-labelledby', CONFIG.IDS.MODAL_TITLE);
        modal.setAttribute('aria-describedby', CONFIG.IDS.MODAL_HINT);

        const title = createElement('p', C.TITLE, T.MODAL_TITLE);
        title.id = CONFIG.IDS.MODAL_TITLE;

        // The ticking number is hidden from screen readers so they are not interrupted every second.
        const number = createElement('span', C.NUMBER);
        number.setAttribute('aria-hidden', 'true');
        const unit = createElement('span', C.UNIT);
        unit.setAttribute('aria-hidden', 'true');

        const track = createElement('div', C.TRACK);
        const bar = createElement('div', C.BAR);
        track.appendChild(bar);

        const hint = createElement('p', C.HINT, T.HINT);
        hint.id = CONFIG.IDS.MODAL_HINT;

        const actions = createElement('div', C.ACTIONS);
        actions.append(
            createActionButton(C.BTN_PRIMARY, T.CANCEL, A.CANCEL),
            createActionButton(C.BTN_TEXT, T.TURN_OFF, A.TURN_OFF)
        );

        modal.append(title, number, unit, track, hint, actions);
        return { modal, number, unit, bar };
    }

    function buildChip() {
        const chip = createElement('div', C.CHIP);
        chip.hidden = true;
        chip.setAttribute('role', 'status');
        chip.setAttribute('aria-live', 'polite');
        return chip;
    }

    function onRootClick(event) {
        const target = event.target.closest ? event.target.closest(`[${A.ATTR}]`) : null;
        if (!target) return;
        handleAction(target.getAttribute(A.ATTR));
    }

    function ensureUi() {
        if (state.ui && state.ui.root.isConnected) return state.ui;

        const root = createElement('div', C.ROOT);
        const parts = buildModal();
        const chip = buildChip();
        root.append(parts.modal, chip);
        root.addEventListener('click', guard('Click', onRootClick));
        document.body.appendChild(root);

        state.ui = { root, modal: parts.modal, number: parts.number, unit: parts.unit, bar: parts.bar, chip };
        return state.ui;
    }

    function showModal() {
        const ui = ensureUi();
        hideChip();
        ui.modal.hidden = false;
    }

    function hideModal() {
        if (!state.ui) return;
        state.ui.modal.hidden = true;
    }

    function animateBar(fromFraction, toFraction, durationMs) {
        const bar = state.ui && state.ui.bar;
        if (!bar) return;

        if (state.barAnimation) state.barAnimation.cancel();
        state.barAnimation = null;
        bar.style.transform = `scaleX(${fromFraction})`;

        if (typeof bar.animate !== 'function' || prefersReducedMotion()) return;
        state.barAnimation = bar.animate(
            [{ transform: `scaleX(${fromFraction})` }, { transform: `scaleX(${toFraction})` }],
            { duration: durationMs, easing: 'linear', fill: 'forwards' }
        );
    }

    function updateModal(seconds, fractionNow, fractionNext, durationMs) {
        const ui = ensureUi();
        ui.number.textContent = String(seconds);
        ui.unit.textContent = seconds === 1 ? T.UNIT_ONE : T.UNIT_MANY;
        animateBar(fractionNow, fractionNext, durationMs);
    }

    /** Replaces the status bar's message and buttons. `actions` is a list of [label, actionName] pairs. */
    function showChip(message, actions) {
        const ui = ensureUi();
        hideModal();

        // Skip rebuilding an identical bar, so repeated syncs never swap buttons out from under a click.
        if (!ui.chip.hidden && ui.chip.dataset.xivMessage === message) return;
        ui.chip.dataset.xivMessage = message;

        const buttons = actions.map(([label, action]) => createActionButton(C.BTN_TEXT, label, action));
        ui.chip.replaceChildren(createElement('span', C.CHIP_TEXT, message), ...buttons);
        ui.chip.hidden = false;
    }

    function hideChip() {
        if (!state.ui) return;
        state.ui.chip.hidden = true;
    }

    function hideAllUi() {
        hideModal();
        hideChip();
    }

    // ==========================================
    // PAGE DETECTION
    // ==========================================

    /**
     * Finds the article lesson's enabled "Next" button, or null on any other kind of page.
     * Text match first (survives layout reordering), then "second of exactly two buttons" as a fallback.
     */
    function findNextButton(scope) {
        const paging = queryFirst(S.PAGING, scope);
        if (!paging) return null;

        const buttons = Array.from(paging.querySelectorAll(S.PAGING_BUTTON));
        const byLabel = buttons.find((button) => CONFIG.NEXT_LABELS.includes(cleanText(button.textContent).toLowerCase()));
        const candidate = byLabel || (buttons.length === 2 ? buttons[1] : null);

        if (!candidate || isDisabled(candidate)) return null;
        return candidate;
    }

    function currentKey() {
        return window.location.pathname;
    }

    // ==========================================
    // COUNTDOWN
    // ==========================================

    function clearTick() {
        clearTimeout(state.tickTimer);
        state.tickTimer = 0;
    }

    function stopCountdown() {
        clearTick();
        if (state.barAnimation) state.barAnimation.cancel();
        state.barAnimation = null;
        if (state.phase === 'counting') state.phase = 'idle';
        hideModal();
    }

    function tick() {
        const remaining = Math.max(0, state.deadline - Date.now());
        state.remainingMs = remaining;
        if (remaining === 0) {
            fire();
            return;
        }

        // Wake exactly when the displayed second changes, and glide the bar to where it will be by then.
        const delay = remaining % 1000 || 1000;
        updateModal(Math.ceil(remaining / 1000), remaining / TOTAL_MS, (remaining - delay) / TOTAL_MS, delay);
        state.tickTimer = setTimeout(guard('Countdown', tick), delay + CONFIG.TIMING.TICK_PADDING_MS);
    }

    function resumeCountdown() {
        if (state.phase !== 'counting') return;
        if (CONFIG.FLAGS.PAUSE_WHEN_TAB_HIDDEN && document.hidden) return;

        clearTick();
        state.deadline = Date.now() + state.remainingMs;
        tick();
    }

    function startCountdown(key) {
        state.phase = 'counting';
        state.activeKey = key;
        state.remainingMs = TOTAL_MS;
        showModal();
        resumeCountdown();
    }

    function pauseCountdown() {
        if (state.phase !== 'counting') return;
        state.remainingMs = Math.max(0, state.deadline - Date.now());
        clearTick();
        if (state.barAnimation) state.barAnimation.pause();
    }

    // ==========================================
    // ADVANCING + SAFETY
    // ==========================================

    function fire() {
        clearTick();
        const nextButton = state.scope ? findNextButton(state.scope) : null;

        if (!nextButton) {
            warn('Advance', 'The Next button could not be found when the countdown ended. The site layout may have changed.');
            recordFailure();
            return;
        }

        state.phase = 'advancing';
        hideAllUi();
        log('Advance', 'Clicking Next.');
        nextButton.click();

        // If the page does not change soon after, treat it as a failed click.
        clearTimeout(state.confirmTimer);
        state.confirmTimer = setTimeout(guard('Advance', onAdvanceTimeout), CONFIG.TIMING.NAV_CONFIRM_MS);
    }

    function onAdvanceTimeout() {
        if (state.phase !== 'advancing') return;
        warn('Advance', 'Next was clicked but the page did not change.');
        recordFailure();
    }

    function recordFailure() {
        state.failures += 1;
        const halted = state.failures >= CONFIG.SAFETY.MAX_CONSECUTIVE_FAILURES;
        state.phase = halted ? 'halted' : 'idle';
        if (halted) warn('Advance', 'Auto-next stopped after repeated failures.');
        scheduleSync();
    }

    /** A URL change means the page moved on, either through our click or the user's own navigation. */
    function handleKeyChange(key) {
        if (key === state.lastKey) return;

        state.lastKey = key;
        state.failures = 0;
        state.cancelledKey = null;
        state.phase = 'idle';
        clearTimeout(state.confirmTimer);
        stopCountdown();
    }

    // ==========================================
    // USER ACTIONS
    // ==========================================

    function setEnabled(enabled) {
        state.settings.enabled = enabled;
        saveSettings();
        if (!enabled) stopCountdown();
        sync();
    }

    function handleAction(action) {
        if (action === A.CANCEL) {
            state.cancelledKey = state.activeKey;
            stopCountdown();
            sync();
        } else if (action === A.TURN_OFF) {
            setEnabled(false);
        } else if (action === A.TURN_ON) {
            setEnabled(true);
        } else if (action === A.RESUME) {
            state.cancelledKey = null;
            sync();
        } else if (action === A.TRY_AGAIN) {
            state.failures = 0;
            state.phase = 'idle';
            sync();
        }
    }

    function onKeydown(event) {
        if (event.key !== 'Escape' || state.phase !== 'counting') return;
        if (event.defaultPrevented || (event.target.closest && event.target.closest(S.EDITABLE))) return;

        handleAction(A.CANCEL);
    }

    // ==========================================
    // SYNC (decides what should be on screen)
    // ==========================================

    function render(key) {
        if (state.phase === 'advancing') return;

        if (state.phase === 'halted') {
            showChip(T.CHIP_HALTED, [[T.TRY_AGAIN, A.TRY_AGAIN]]);
            return;
        }
        if (!state.settings.enabled) {
            stopCountdown();
            showChip(T.CHIP_OFF, [[T.TURN_ON, A.TURN_ON]]);
            return;
        }
        if (state.cancelledKey === key) {
            stopCountdown();
            showChip(T.CHIP_PAUSED, [[T.RESUME, A.RESUME], [T.TURN_OFF_SHORT, A.TURN_OFF]]);
            return;
        }
        if (state.phase !== 'counting' || state.activeKey !== key) startCountdown(key);
    }

    function sync() {
        ensureScope();

        const key = currentKey();
        handleKeyChange(key);

        const nextButton = state.scope ? findNextButton(state.scope) : null;
        if (!nextButton && state.phase !== 'advancing') {
            // Not an article lesson (or no Next button): show nothing at all.
            stopCountdown();
            hideAllUi();
            return;
        }

        render(key);
    }

    // ==========================================
    // WATCHER (SPA-aware, idle when nothing changes)
    // ==========================================

    function hasForeignMutation(mutations) {
        return mutations.some((mutation) => {
            const target = mutation.target;
            const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
            return !(element && element.closest(`.${C.ROOT}`));
        });
    }

    function onMutations(mutations) {
        if (!hasForeignMutation(mutations)) return;
        scheduleSync();
    }

    function watchBody() {
        if (state.bodyObserver || !document.body) return;
        state.bodyObserver = new MutationObserver(guard('Observer', onMutations));
        state.bodyObserver.observe(document.body, CONFIG.OBSERVER_OPTIONS);
        log('Observer', 'Watching page for the lesson area to appear.');
    }

    function unwatchBody() {
        if (!state.bodyObserver) return;
        state.bodyObserver.disconnect();
        state.bodyObserver = null;
    }

    function attachScope(scope) {
        state.scope = scope;
        // Without the Navigation API we cannot tell when the scope is replaced,
        // so the body observer does the watching and a second observer would be redundant.
        if (!SUPPORTS_NAVIGATION_API) {
            watchBody();
            return;
        }

        state.scopeObserver = new MutationObserver(guard('Observer', onMutations));
        state.scopeObserver.observe(scope, CONFIG.OBSERVER_OPTIONS);
        unwatchBody();
        log('Observer', 'Narrowed observer to the lesson area.');
    }

    function detachScope() {
        if (state.scopeObserver) state.scopeObserver.disconnect();
        state.scopeObserver = null;
        state.scope = null;
        watchBody();
    }

    function ensureScope() {
        if (state.scope && !state.scope.isConnected) detachScope();
        if (state.scope) return;

        const scope = queryFirst(S.SCOPE, document);
        if (scope) attachScope(scope);
        else watchBody();
    }

    function scheduleSync() {
        if (document.hidden) return;

        clearTimeout(state.debounceTimer);
        state.debounceTimer = setTimeout(() => {
            cancelAnimationFrame(state.frameId);
            state.frameId = requestAnimationFrame(guard('Sync', sync));
        }, CONFIG.TIMING.OBSERVER_DEBOUNCE_MS);
    }

    function onVisibilityChange() {
        if (document.hidden) {
            if (CONFIG.FLAGS.PAUSE_WHEN_TAB_HIDDEN) pauseCountdown();
            return;
        }

        // Work skipped while hidden is caught up here; a paused countdown resumes where it stopped.
        if (state.barAnimation && state.phase === 'counting') state.barAnimation.play();
        resumeCountdown();
        scheduleSync();
    }

    // ==========================================
    // INITIALIZATION
    // ==========================================

    function init() {
        state.settings = loadSettings();

        guard('Styles', injectStyles)();
        guard('Settings', listenForSettingChanges)();

        document.addEventListener('keydown', guard('Keyboard', onKeydown));
        document.addEventListener('visibilitychange', guard('Visibility', onVisibilityChange));
        window.addEventListener('popstate', scheduleSync);

        if (SUPPORTS_NAVIGATION_API) {
            window.navigation.addEventListener('navigatesuccess', scheduleSync);
        }

        guard('Sync', sync)();
        log('Init', 'Ready.');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
