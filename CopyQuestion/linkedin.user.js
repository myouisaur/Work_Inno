// ==UserScript==
// @name         [LinkedIn] Question Copier
// @namespace    https://github.com/myouisaur/Work_Inno
// @icon         https://www.linkedin.com/favicon.ico
// @version      1.2
// @description  Adds a one-click button to copy the current quiz or exam question, its number, and its answer choices.
// @author       Xiv
// @match        *://*.linkedin.com/learning/*
// @run-at       document-idle
// @noframes
// @updateURL    https://myouisaur.github.io/Work_Inno/CopyQuestion/linkedin.user.js
// @downloadURL  https://myouisaur.github.io/Work_Inno/CopyQuestion/linkedin.user.js
// ==/UserScript==

/*
 * FEATURES
 *  - A blue "Copy question" button appears on the "Question X of Y" row of a chapter-quiz or summative-exam question,
 *    and only while a question is on screen.
 *  - Copies: "Question X of Y", the question text, then each answer choice as a "- " bullet.
 *  - Works on both LinkedIn Learning layouts (chapter quizzes and summative exams), for single- and multiple-choice questions.
 *
 * CONFIGURATION
 *  - Everything tunable lives in CONFIG below. Set CONFIG.FLAGS.KEYBOARD_SHORTCUT to true to enable Alt+Shift+C.
 *  - Set DEBUG to true to see verbose logs in the browser console.
 *
 * TROUBLESHOOTING
 *  - Button missing on a quiz: LinkedIn may have renamed its layout classes. Update CONFIG.SELECTORS.
 *  - "Could not copy": allow clipboard access for linkedin.com in your browser's site settings.
 *
 * KNOWN LIMITATIONS
 *  - Copies one question at a time (the one whose button you click).
 *  - Selected answers are not included in the copied text.
 */

(function () {
    'use strict';

    // Guard against double execution (e.g. a script manager injecting twice).
    if (window.xivLinkedInLearningCopierInitialized) return;
    window.xivLinkedInLearningCopierInitialized = true;

    const DEBUG = false;

    // ==========================================
    // CONFIGURATION
    // ==========================================
    const CONFIG = {
        LOG_PREFIX: '[LinkedInLearningCopier]',

        // Selectors — each entry is an ordered fallback chain: the first selector that matches wins.
        SELECTORS: {
            // The page region that hosts lesson content. Stable across lessons inside the classroom.
            SCOPE: ['.classroom-layout__screen', '.summative-exam-body', '.classroom-layout__content', 'main'],
            QUESTION: [
                '.chapter-quiz-question',
                '.exams-question',
                '[data-live-test-chapter-quiz-question]',
                '[role="group"][aria-labelledby^="chapter-quiz-question-text"]'
            ],
            HEADER: ['.chapter-quiz-question__header', '.exams-question__question-text'],
            QUESTION_NUMBER: [
                '.chapter-quiz-question__question-number',
                '.exams-question__number',
                '[class*="question-number"]'
            ],
            QUESTION_TEXT: [
                '.chapter-quiz-question__display-content-text',
                '.exams-question__content-text',
                '.chapter-quiz-question__question-text',
                '[id^="chapter-quiz-question-text"]'
            ],
            OPTION: ['.exam-option', '.exam-options__option-container', '.exam-options > li'],
            OPTION_TEXT: ['.exam-option__label-text', '.exam-option__label', '.exam-option__btn', 'label'],
            EDITABLE: 'input, textarea, select, [contenteditable="true"]'
        },

        // CSS Classes
        CLASSES: {
            HOST: 'xiv-copy-host',
            HOST_FLOATING: 'xiv-copy-host--floating',
            BTN: 'xiv-copy-btn',
            ICON: 'xiv-copy-icon',
            LABEL: 'xiv-copy-label',
            SUCCESS: 'xiv-copy-success',
            TOAST: 'xiv-toast',
            TOAST_VISIBLE: 'xiv-toast--visible',
            TOAST_ICON: 'xiv-toast-icon',
            TOAST_TEXT: 'xiv-toast-text',
            OFFSCREEN: 'xiv-offscreen'
        },

        // DOM IDs
        IDS: {
            STYLE: 'xiv-linkedin-copier-styles'
        },

        // Timing
        TIMING: {
            OBSERVER_DEBOUNCE_MS: 250,
            SUCCESS_STATE_MS: 2000,
            TOAST_VISIBLE_MS: 2600
        },

        // Feature Flags
        FLAGS: {
            // Off by default so the script never competes with the site's own shortcuts.
            KEYBOARD_SHORTCUT: false
        },

        // Keyboard shortcut (only used when the flag above is on). `code` is layout-independent,
        // which matters because Alt+C produces a different character on macOS.
        SHORTCUT: {
            CODE: 'KeyC',
            LABEL: 'Alt+Shift+C'
        },

        // User-facing text
        TEXT: {
            BUTTON_LABEL: 'Copy question',
            BUTTON_LABEL_DONE: 'Copied',
            BUTTON_ARIA: 'Copy question and answer choices',
            TOAST_COPIED: 'Question and answer choices copied.',
            TOAST_NO_CHOICES: 'Copied the question, but the answer choices could not be found. The site layout may have changed.',
            ERROR_NO_QUESTION: 'Could not find the question text. The site layout may have changed.',
            ERROR_COPY_BLOCKED: 'Could not copy. Please allow clipboard access for this site and try again.'
        },

        // Icons are described as data and built with DOM APIs (no innerHTML, CSP-safe).
        ICONS: {
            COPY: [
                ['rect', { x: 9, y: 9, width: 13, height: 13, rx: 2, ry: 2 }],
                ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]
            ],
            CHECK: [
                ['polyline', { points: '20 6 9 17 4 12' }]
            ],
            WARN: [
                ['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
                ['line', { x1: 12, y1: 9, x2: 12, y2: 13 }],
                ['line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }]
            ]
        },

        // Sizing — the button is sized from the question text so it looks the same on every layout,
        // even when the "Question X of Y" heading is much larger (exam) or smaller (quiz) than the body text.
        SIZING: {
            BUTTON_TO_TEXT_RATIO: 0.95,
            SIZE_VAR: '--xiv-btn-size'
        },

        // Misc
        SVG_NS: 'http://www.w3.org/2000/svg',
        ZERO_WIDTH_PATTERN: /[\u200B-\u200D\uFEFF]/g,
        OBSERVER_OPTIONS: { childList: true, subtree: true }
    };

    const C = CONFIG.CLASSES;
    const S = CONFIG.SELECTORS;
    const T = CONFIG.TEXT;

    // The Navigation API reports SPA route changes reliably. Where it is missing (Firefox, Safari)
    // we fall back to keeping a debounced body observer alive instead.
    const SUPPORTS_NAVIGATION_API = Boolean(
        window.navigation && typeof window.navigation.addEventListener === 'function'
    );

    const state = {
        scope: null,
        scopeObserver: null,
        bodyObserver: null,
        debounceTimer: 0,
        frameId: 0,
        toastTimer: 0,
        toastEl: null,
        resetTimers: new WeakMap()
    };

    // ==========================================
    // UTILITIES (pure helpers, no site-specific state)
    // ==========================================

    function log(moduleName, message) {
        if (!DEBUG) return;
        console.log(`${CONFIG.LOG_PREFIX}[${moduleName}] ${message}`);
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

    /** Returns every match of the first selector in the chain that matches anything. */
    function queryAllFirst(selectors, root) {
        for (let i = 0; i < selectors.length; i++) {
            const nodes = root.querySelectorAll(selectors[i]);
            if (nodes.length === 0) continue;
            if (i > 0) log('Selectors', `Primary selector missed; using fallback "${selectors[i]}".`);
            return Array.from(nodes);
        }
        return [];
    }

    function queryFirst(selectors, root) {
        return queryAllFirst(selectors, root)[0] || null;
    }

    function closestFirst(selectors, element) {
        for (const selector of selectors) {
            const match = element.closest(selector);
            if (match) return match;
        }
        return null;
    }

    function cleanText(value) {
        return (value || '')
            .replace(CONFIG.ZERO_WIDTH_PATTERN, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Builds the clipboard text.
     * Example:
     *   Question 1 of 5
     *   What is a primary capability of NLP?
     *   - Increase battery life.
     *   - Understand and generate language.
     */
    function formatQuestion({ label, text, choices }) {
        const lines = [];
        if (label) lines.push(label);
        lines.push(text);
        choices.forEach((choice) => lines.push(`- ${choice}`));
        return lines.join('\n');
    }

    function createIcon(name) {
        const svg = document.createElementNS(CONFIG.SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('focusable', 'false');
        svg.setAttribute('aria-hidden', 'true');

        CONFIG.ICONS[name].forEach(([tag, attrs]) => {
            const node = document.createElementNS(CONFIG.SVG_NS, tag);
            Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
            svg.appendChild(node);
        });
        return svg;
    }

    function buildTooltip() {
        return CONFIG.FLAGS.KEYBOARD_SHORTCUT
            ? `${T.BUTTON_ARIA} (${CONFIG.SHORTCUT.LABEL})`
            : T.BUTTON_ARIA;
    }

    // ==========================================
    // STYLES
    // ==========================================

    /*
     * Sizes use `em` on purpose: LinkedIn shrinks its root font size, which made `rem` sizes
     * render far smaller than intended. `em` scales with the quiz text the button sits in.
     */
    function buildCss() {
        return `
            /* Preferred layout: the button shares the "Question X of Y" row, so it follows the card's own padding. */
            .${C.HOST} {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 0.75em;
            }

            /* Fallback layout when the "Question X of Y" row cannot be found. */
            .${C.HOST}.${C.HOST_FLOATING} {
                display: block;
                position: relative;
                padding-inline-end: 9em;
            }

            .${C.BTN} {
                --xiv-bg: #0a66c2;
                --xiv-fg: #ffffff;
                --xiv-hover-bg: #004182;
                --xiv-ok-bg: #057642;
                --xiv-ok-fg: #ffffff;
                --xiv-focus: #004182;

                display: inline-flex;
                align-items: center;
                justify-content: center;
                flex-shrink: 0;
                gap: 0.5em;
                margin-block: -0.45em;
                margin-inline-start: auto;
                min-block-size: 2.4em;
                padding: 0.5em 1.1em;
                border: 0;
                border-radius: 999em;
                background: var(--xiv-bg);
                color: var(--xiv-fg);
                font: inherit;
                font-size: var(--xiv-btn-size, 1.05em);
                font-weight: 600;
                line-height: 1.2;
                white-space: nowrap;
                cursor: pointer;
                box-shadow: 0 0.1em 0.35em rgba(0, 0, 0, 0.25);
                transition: background-color 0.15s ease, color 0.15s ease, transform 0.15s ease;
            }

            .${C.HOST_FLOATING} .${C.BTN} {
                position: absolute;
                inset-block-start: 0.75em;
                inset-inline-end: 0.75em;
                margin: 0;
            }

            .hue-web-color-scheme--dark .${C.BTN} {
                --xiv-bg: #70b5f9;
                --xiv-fg: #000000;
                --xiv-hover-bg: #9bcbfc;
                --xiv-ok-bg: #7fe0a6;
                --xiv-ok-fg: #000000;
                --xiv-focus: #9bcbfc;
            }

            .${C.BTN}:hover { background: var(--xiv-hover-bg); }
            .${C.BTN}:active { transform: scale(0.97); }
            .${C.BTN}:focus-visible {
                outline: 0.15em solid var(--xiv-focus);
                outline-offset: 0.15em;
            }

            /* Success is shown with a check icon and the word "Copied", not by color alone. */
            .${C.BTN}.${C.SUCCESS} {
                background: var(--xiv-ok-bg);
                color: var(--xiv-ok-fg);
            }

            .${C.ICON} {
                display: inline-flex;
                inline-size: 1.25em;
                block-size: 1.25em;
                flex-shrink: 0;
            }
            .${C.ICON} svg, .${C.TOAST_ICON} svg { inline-size: 100%; block-size: 100%; }

            @media (pointer: coarse) {
                .${C.BTN} { min-block-size: 3em; padding-inline: 1.25em; }
            }

            /* On narrow screens keep only the icon; the aria-label still names the action. */
            @media (max-width: 40rem) {
                .${C.HOST}.${C.HOST_FLOATING} { padding-inline-end: 4em; }
                .${C.LABEL} {
                    position: absolute;
                    inline-size: 0.0625rem;
                    block-size: 0.0625rem;
                    overflow: hidden;
                    clip-path: inset(50%);
                    white-space: nowrap;
                }
            }

            .${C.TOAST} {
                position: fixed;
                inset-inline: 0;
                inset-block-end: clamp(1rem, 5vh, 2.5rem);
                z-index: 2147483000;
                margin-inline: auto;
                inline-size: max-content;
                max-inline-size: min(90vw, 28em);
                display: flex;
                align-items: center;
                gap: 0.7em;
                padding: 0.7em 1.1em;
                border-radius: 0.55em;
                background: #1f2937;
                color: #ffffff;
                font: 400 1em/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
                box-shadow: 0 0.5em 1.5em rgba(0, 0, 0, 0.3);
                opacity: 0;
                visibility: hidden;
                transform: translateY(0.5em);
                pointer-events: none;
                transition: opacity 0.2s ease, transform 0.2s ease, visibility 0.2s ease;
            }
            .${C.TOAST}.${C.TOAST_VISIBLE} {
                opacity: 1;
                visibility: visible;
                transform: translateY(0);
            }
            .${C.TOAST_ICON} { display: inline-flex; inline-size: 1.4em; block-size: 1.4em; flex-shrink: 0; }

            .${C.OFFSCREEN} {
                position: fixed;
                inset: 0 auto auto 0;
                opacity: 0;
                pointer-events: none;
            }

            @media (prefers-reduced-motion: reduce) {
                .${C.BTN}, .${C.TOAST} { transition: none; }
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
    // CLIPBOARD
    // ==========================================

    /** Last-resort copy for browsers or contexts where the async Clipboard API is blocked. */
    function legacyCopy(text) {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.className = C.OFFSCREEN;
        document.body.appendChild(area);
        area.select();

        let copied = false;
        try {
            copied = document.execCommand('copy');
        } catch (error) {
            log('Clipboard', `Legacy copy failed: ${error.message}`);
        } finally {
            area.remove();
        }
        return copied;
    }

    async function writeClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            } catch (error) {
                log('Clipboard', `Clipboard API refused: ${error.message}`);
            }
        }
        return legacyCopy(text);
    }

    // ==========================================
    // TOAST (replaces blocking alert() popups)
    // ==========================================

    function ensureToast() {
        if (state.toastEl && state.toastEl.isConnected) return state.toastEl;

        const toast = document.createElement('div');
        toast.className = C.TOAST;
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');

        const icon = document.createElement('span');
        icon.className = C.TOAST_ICON;
        icon.setAttribute('aria-hidden', 'true');

        const text = document.createElement('span');
        text.className = C.TOAST_TEXT;

        toast.append(icon, text);
        document.body.appendChild(toast);
        state.toastEl = toast;
        return toast;
    }

    function showToast(message, iconName) {
        const toast = ensureToast();
        toast.querySelector(`.${C.TOAST_ICON}`).replaceChildren(createIcon(iconName));
        toast.querySelector(`.${C.TOAST_TEXT}`).textContent = message;

        requestAnimationFrame(() => toast.classList.add(C.TOAST_VISIBLE));

        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => {
            toast.classList.remove(C.TOAST_VISIBLE);
        }, CONFIG.TIMING.TOAST_VISIBLE_MS);
    }

    // ==========================================
    // QUESTION EXTRACTION
    // ==========================================

    function readChoices(questionEl) {
        return queryAllFirst(S.OPTION, questionEl)
            .map((option) => {
                const textEl = queryFirst(S.OPTION_TEXT, option);
                return cleanText(textEl ? textEl.textContent : option.textContent);
            })
            .filter(Boolean);
    }

    /** Reads an element's text without our own button, which now sits inside the label row. */
    function readTextWithoutButton(element) {
        if (!element) return '';
        const copy = element.cloneNode(true);
        copy.querySelectorAll(`.${C.BTN}`).forEach((node) => node.remove());
        return copy.textContent;
    }

    function readQuestion(questionEl) {
        const labelEl = queryFirst(S.QUESTION_NUMBER, questionEl);
        const textEl = queryFirst(S.QUESTION_TEXT, questionEl);

        return {
            label: cleanText(readTextWithoutButton(labelEl)),
            text: cleanText(textEl ? textEl.textContent : ''),
            choices: readChoices(questionEl)
        };
    }

    // ==========================================
    // BUTTON UI
    // ==========================================

    function createButton() {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = C.BTN;
        btn.title = buildTooltip();
        btn.setAttribute('aria-label', T.BUTTON_ARIA);

        const icon = document.createElement('span');
        icon.className = C.ICON;
        icon.setAttribute('aria-hidden', 'true');
        icon.appendChild(createIcon('COPY'));

        const label = document.createElement('span');
        label.className = C.LABEL;
        label.textContent = T.BUTTON_LABEL;

        btn.append(icon, label);
        return btn;
    }

    function setButtonState(btn, isSuccess) {
        btn.classList.toggle(C.SUCCESS, isSuccess);
        btn.querySelector(`.${C.ICON}`).replaceChildren(createIcon(isSuccess ? 'CHECK' : 'COPY'));
        btn.querySelector(`.${C.LABEL}`).textContent = isSuccess ? T.BUTTON_LABEL_DONE : T.BUTTON_LABEL;
    }

    function flashSuccess(btn) {
        clearTimeout(state.resetTimers.get(btn));
        setButtonState(btn, true);
        state.resetTimers.set(btn, setTimeout(() => setButtonState(btn, false), CONFIG.TIMING.SUCCESS_STATE_MS));
    }

    /**
     * Matches the button's text size to the question text. The value is derived from the page at runtime
     * (not a hardcoded size), and re-applied on resize so it follows the site's responsive typography.
     */
    function applyButtonSize(btn, question) {
        const textEl = queryFirst(S.QUESTION_TEXT, question);
        if (!textEl) return;

        const size = parseFloat(window.getComputedStyle(textEl).fontSize);
        if (!Number.isFinite(size) || size <= 0) return;

        btn.style.setProperty(CONFIG.SIZING.SIZE_VAR, `${(size * CONFIG.SIZING.BUTTON_TO_TEXT_RATIO).toFixed(2)}px`);
    }

    /**
     * Adds a button to every question that lacks one, on the "Question X of Y" row when possible. The button lives inside the question node,
     * so it disappears with the question — that is what keeps it from showing on non-quiz screens.
     */
    function injectButtons(scope) {
        queryAllFirst(S.QUESTION, scope).forEach((question) => {
            const labelRow = queryFirst(S.QUESTION_NUMBER, question);
            const host = labelRow || queryFirst(S.HEADER, question) || question;
            host.classList.add(C.HOST);
            host.classList.toggle(C.HOST_FLOATING, !labelRow);

            let btn = host.querySelector(`.${C.BTN}`);
            if (!btn) {
                btn = createButton();
                host.appendChild(btn);
            }
            applyButtonSize(btn, question);
        });
    }

    // ==========================================
    // COPY ACTION
    // ==========================================

    async function copyQuestionFor(btn) {
        const questionEl = closestFirst(S.QUESTION, btn);
        const data = questionEl ? readQuestion(questionEl) : null;

        if (!data || !data.text) {
            console.warn(`${CONFIG.LOG_PREFIX}[Extractor] ${T.ERROR_NO_QUESTION}`);
            showToast(T.ERROR_NO_QUESTION, 'WARN');
            return;
        }

        const copied = await writeClipboard(formatQuestion(data));
        if (!copied) {
            showToast(T.ERROR_COPY_BLOCKED, 'WARN');
            return;
        }

        flashSuccess(btn);
        if (data.choices.length === 0) {
            console.warn(`${CONFIG.LOG_PREFIX}[Extractor] ${T.TOAST_NO_CHOICES}`);
            showToast(T.TOAST_NO_CHOICES, 'WARN');
            return;
        }
        showToast(T.TOAST_COPIED, 'CHECK');
    }

    // One delegated listener covers every button, including ones the site re-renders later.
    function onDocumentClick(event) {
        const btn = event.target.closest ? event.target.closest(`.${C.BTN}`) : null;
        if (!btn) return;

        event.preventDefault();
        event.stopPropagation();
        copyQuestionFor(btn);
    }

    function onKeydown(event) {
        if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
        if (event.code !== CONFIG.SHORTCUT.CODE) return;
        if (event.target.closest && event.target.closest(S.EDITABLE)) return;

        const btn = state.scope ? state.scope.querySelector(`.${C.BTN}`) : null;
        if (!btn) return;

        event.preventDefault();
        copyQuestionFor(btn);
    }

    // ==========================================
    // WATCHER (SPA-aware, idle when nothing changes)
    // ==========================================

    function hasForeignMutation(mutations) {
        return mutations.some((mutation) => {
            const target = mutation.target;
            const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
            return !(element && element.closest(`.${C.BTN}`));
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
        // so the body observer stays active and a second observer would be redundant.
        if (!SUPPORTS_NAVIGATION_API) return;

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

    function sync() {
        if (state.scope && !state.scope.isConnected) detachScope();

        if (!state.scope) {
            const scope = queryFirst(S.SCOPE, document);
            if (scope) attachScope(scope);
            else watchBody();
        }

        if (state.scope) injectButtons(state.scope);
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
        // Work skipped while the tab was hidden is caught up here.
        if (!document.hidden) scheduleSync();
    }

    // ==========================================
    // INITIALIZATION
    // ==========================================

    function init() {
        guard('Styles', injectStyles)();

        document.addEventListener('click', guard('Click', onDocumentClick), true);
        document.addEventListener('visibilitychange', guard('Visibility', onVisibilityChange));
        window.addEventListener('popstate', scheduleSync);
        window.addEventListener('resize', scheduleSync);

        if (SUPPORTS_NAVIGATION_API) {
            window.navigation.addEventListener('navigatesuccess', scheduleSync);
        }
        if (CONFIG.FLAGS.KEYBOARD_SHORTCUT) {
            document.addEventListener('keydown', guard('Shortcut', onKeydown));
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
