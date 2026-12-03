// ==UserScript==
// @name         [LinkedIn] Question Copier
// @namespace    https://github.com/myouisaur/Work_Inno
// @icon         https://www.linkedin.com/favicon.ico
// @version      1.6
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
 *    and only while a question is on screen. On chapter quizzes it is hidden once you answer correctly,
 *    and shown again if you answered wrong or haven't answered yet.
 *  - After a question has been copied, its button turns orange and reads "Copy again", as a reminder that it was
 *    already copied (and a quick way to copy it again if your clipboard was overwritten). The reminder lasts for
 *    the browser tab's session.
 *  - The button glides in, fits its width to its current text, and glides out when it is no longer needed.
 *    A state change (width, color, text, icon) plays as one smooth motion. Motion is skipped if your system asks
 *    for reduced motion.
 *  - Copies: "Question X of Y", the question text, then each answer choice as a "- " bullet.
 *  - Works on both LinkedIn Learning layouts (chapter quizzes and summative exams), for single- and multiple-choice questions.
 *
 * CONFIGURATION
 *  - Everything tunable lives in CONFIG below. Set CONFIG.FLAGS.KEYBOARD_SHORTCUT to true to enable Alt+Shift+C.
 *  - Animation speed: CONFIG.MOTION.SCALE multiplies every animation duration. 1 is the default, 1.5 is slower
 *    and gentler, 2 is slower still.
 *  - Set DEBUG to true to see verbose logs in the browser console.
 *
 * TROUBLESHOOTING
 *  - Button missing on a quiz: LinkedIn may have renamed its layout classes. Update CONFIG.SELECTORS.
 *  - "Could not copy": allow clipboard access for linkedin.com in your browser's site settings.
 *
 * KNOWN LIMITATIONS
 *  - Copies one question at a time (the one whose button you click).
 *  - Selected answers are not included in the copied text.
 *  - The script cannot tell when you copy something else later, because reading the clipboard needs a permission
 *    prompt. "Copy again" only means this question was copied at least once in this tab.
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
            // `result-label` matters: after a wrong answer LinkedIn moves the picked choice's text into a feedback block.
            OPTION_TEXT: [
                '.exam-option__label-text',
                '.exam-option__result-label',
                '.exam-option__label',
                '.exam-option__btn',
                'label'
            ],
            QUIZ_ROOT: ['.chapter-quiz'],
            // Signs of a correct answer, language-independent. Checked inside the question...
            CORRECT_IN_QUESTION: [
                '.exam-option__feedback--correct',
                '[data-test-icon="signal-success-medium"]'
            ],
            // ...and in the whole quiz, because the blue "Next question" button lives in the footer outside the question.
            CORRECT_IN_QUIZ: ['.chapter-quiz__next-question.chapter-quiz__primary-action'],
            EDITABLE: 'input, textarea, select, [contenteditable="true"]'
        },

        // CSS Classes
        CLASSES: {
            HOST: 'xiv-copy-host',
            HOST_FLOATING: 'xiv-copy-host--floating',
            BTN: 'xiv-copy-btn',
            ICON: 'xiv-copy-icon',
            LABEL: 'xiv-copy-label',
            RING: 'xiv-copy-ring',
            TEXT: 'xiv-copy-text',
            DRAW: 'xiv-draw',
            LEAVING: 'xiv-copy-leaving',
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

        // Storage Keys — sessionStorage on purpose: the "already copied" memory is a temporary, non-critical
        // reminder, so it should clear when the tab closes.
        STORAGE: {
            COPIED_KEY: 'xiv_copier_copied',
            SCHEMA_VERSION: 1,
            MAX_ENTRIES: 200
        },

        // Timing (behavior, not animation)
        TIMING: {
            // Short on purpose so a new question's button arrives with the card instead of visibly after it.
            OBSERVER_DEBOUNCE_MS: 60,
            SUCCESS_STATE_MS: 2000,
            TOAST_VISIBLE_MS: 2800
        },

        // Motion — one shared language for every animation. Durations are in milliseconds and are all multiplied
        // by SCALE, so a single number slows everything down. There is deliberately no overshoot or bounce anywhere.
        MOTION: {
            SCALE: 1,
            STATE_MS: 450,          // width, color, text and icon change together over this long
            ENTER_MS: 600,
            LEAVE_MS: 400,
            HOVER_MS: 320,          // hover lift, and the slow release after a press
            PRESS_IN_MS: 120,
            RING_MS: 700,
            TOAST_IN_MS: 400,
            TOAST_FADE_MS: 300,
            EASE_STANDARD: 'cubic-bezier(0.4, 0, 0.2, 1)',      // gentle start and gentle finish
            EASE_DECELERATE: 'cubic-bezier(0.22, 1, 0.36, 1)'   // fast start that settles softly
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
            BUTTON_LABEL_AGAIN: 'Copy again',
            BUTTON_ARIA: 'Copy question and answer choices',
            BUTTON_ARIA_AGAIN: 'Copy question and answer choices again',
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
            // `draw` marks a stroke that animates itself in; `pathLength: 1` lets CSS treat any stroke as length 1.
            CHECK: [
                ['polyline', { points: '20 6 9 17 4 12', pathLength: 1, draw: true }]
            ],
            REPEAT: [
                ['polyline', { points: '1 4 1 10 7 10' }],
                ['path', { d: 'M3.51 15a9 9 0 1 0 2.13-9.36L1 10' }]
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
    const M = CONFIG.MOTION;

    // Applies the user's speed setting; a missing or invalid value falls back to normal speed.
    const motionScale = Math.max(0.1, Number(M.SCALE) || 1);
    const ms = (value) => Math.round(value * motionScale);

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
        resetTimers: new WeakMap(),
        copiedSet: new Set(),
        copiedOrder: []
    };

    // The three looks of the button. Each pairs an icon with its text; colors live in CSS per view.
    const VIEWS = {
        fresh: { icon: 'COPY', label: T.BUTTON_LABEL, aria: T.BUTTON_ARIA },
        success: { icon: 'CHECK', label: T.BUTTON_LABEL_DONE, aria: T.BUTTON_ARIA },
        again: { icon: 'REPEAT', label: T.BUTTON_LABEL_AGAIN, aria: T.BUTTON_ARIA_AGAIN }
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
            Object.entries(attrs).forEach(([key, value]) => {
                if (key === 'draw') node.classList.add(C.DRAW);
                else node.setAttribute(key, String(value));
            });
            svg.appendChild(node);
        });
        return svg;
    }

    function buildTooltip(view) {
        const text = VIEWS[view].aria;
        return CONFIG.FLAGS.KEYBOARD_SHORTCUT ? `${text} (${CONFIG.SHORTCUT.LABEL})` : text;
    }

    function prefersReducedMotion() {
        return typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    /** True when script-driven (Web Animations) motion should play. */
    function canAnimate(element) {
        return typeof element.animate === 'function' && !prefersReducedMotion();
    }

    /** Small, stable fingerprint so stored keys stay short no matter how long a question is. */
    function hashString(value) {
        let hash = 5381;
        for (let i = 0; i < value.length; i++) {
            hash = ((hash << 5) + hash + value.charCodeAt(i)) | 0;
        }
        return (hash >>> 0).toString(36);
    }

    // ==========================================
    // STYLES
    // ==========================================

    /*
     * Sizes use `em` on purpose: LinkedIn shrinks its root font size, which made `rem` sizes
     * render far smaller than intended. `em` scales with the quiz text the button sits in.
     * Motion sticks to transform and opacity (plus color, shadow and filter, which never move layout).
     */
    function buildCss() {
        const standard = M.EASE_STANDARD;
        const decelerate = M.EASE_DECELERATE;
        const stateMs = ms(M.STATE_MS);
        const hoverMs = ms(M.HOVER_MS);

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
                /* Blue: not copied yet. */
                --xiv-bg: #0a66c2;
                --xiv-fg: #ffffff;
                --xiv-focus: #004182;
                --xiv-shadow: rgba(10, 102, 194, 0.4);

                position: relative;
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
                background-color: var(--xiv-bg);
                color: var(--xiv-fg);
                font: inherit;
                font-size: var(--xiv-btn-size, 1.05em);
                font-weight: 600;
                line-height: 1.2;
                white-space: nowrap;
                cursor: pointer;
                transform: translateY(0);
                box-shadow: 0 0.1em 0.35em var(--xiv-shadow);
                /* One small element, so a compositing hint is cheap and keeps its movement on the GPU. */
                will-change: transform, opacity;
                /* Color changes run on the same clock and curve as the width and text, so they read as one motion. */
                transition: background-color ${stateMs}ms ${standard}, color ${stateMs}ms ${standard},
                            transform ${hoverMs}ms ${decelerate}, box-shadow ${hoverMs}ms ${standard},
                            filter ${hoverMs}ms ${standard};
                animation: xiv-enter ${ms(M.ENTER_MS)}ms ${decelerate};
            }

            /* Orange: this question was already copied. Dark text keeps contrast high on the bright fill. */
            .${C.BTN}[data-xiv-view="again"] {
                --xiv-bg: #f28c28;
                --xiv-fg: #1b1305;
                --xiv-focus: #8a4b00;
                --xiv-shadow: rgba(223, 122, 20, 0.45);
            }

            /* Green: just copied (a short confirmation, then it settles to orange). */
            .${C.BTN}[data-xiv-view="success"] {
                --xiv-bg: #057642;
                --xiv-fg: #ffffff;
                --xiv-focus: #04502c;
                --xiv-shadow: rgba(5, 118, 66, 0.45);
            }

            .hue-web-color-scheme--dark .${C.BTN} {
                --xiv-bg: #70b5f9;
                --xiv-fg: #000000;
                --xiv-focus: #9bcbfc;
                --xiv-shadow: rgba(112, 181, 249, 0.35);
            }
            .hue-web-color-scheme--dark .${C.BTN}[data-xiv-view="again"] {
                --xiv-bg: #ffa94d;
                --xiv-fg: #1b1305;
                --xiv-focus: #ffd8a8;
                --xiv-shadow: rgba(255, 169, 77, 0.35);
            }
            .hue-web-color-scheme--dark .${C.BTN}[data-xiv-view="success"] {
                --xiv-bg: #7fe0a6;
                --xiv-fg: #000000;
                --xiv-focus: #b6f0cd;
                --xiv-shadow: rgba(127, 224, 166, 0.35);
            }

            .${C.HOST_FLOATING} .${C.BTN} {
                position: absolute;
                inset-block-start: 0.75em;
                inset-inline-end: 0.75em;
                margin: 0;
            }

            /* Hover darkens with a filter, so it never fights the state color transition. */
            .${C.BTN}:hover {
                filter: brightness(0.93);
                transform: translateY(-0.1em);
                box-shadow: 0 0.3em 0.8em var(--xiv-shadow);
            }
            /* Pressing in is quick; letting go eases back out at the slower hover speed. */
            .${C.BTN}:active {
                transform: translateY(0) scale(0.96);
                box-shadow: 0 0.05em 0.2em var(--xiv-shadow);
                transition-duration: ${ms(M.PRESS_IN_MS)}ms;
            }
            .${C.BTN}:focus-visible {
                outline: 0.15em solid var(--xiv-focus);
                outline-offset: 0.15em;
            }

            /* The icon slot stacks two icons in one cell so the old and new icons can cross-fade in place. */
            .${C.ICON} {
                display: inline-grid;
                inline-size: 1.25em;
                block-size: 1.25em;
                flex-shrink: 0;
                transition: transform ${hoverMs}ms ${decelerate};
            }
            .${C.ICON} svg { grid-area: 1 / 1; inline-size: 100%; block-size: 100%; overflow: visible; }
            .${C.TOAST_ICON} svg { inline-size: 100%; block-size: 100%; overflow: visible; }
            .${C.BTN}:hover .${C.ICON} { transform: scale(1.1) rotate(-6deg); }

            /* The label stacks old and new text in one cell for the same reason. It is as wide as its text, and it
               clips while its width animates, so text never spills out of the pill. */
            .${C.LABEL} {
                display: inline-grid;
                justify-items: center;
                align-items: center;
                overflow: hidden;
                white-space: nowrap;
            }
            .${C.TEXT} { grid-area: 1 / 1; }

            /* Expanding ring on a successful copy, driven from script so every click replays it. */
            .${C.RING} {
                position: absolute;
                inset: 0;
                border: 0.14em solid var(--xiv-bg);
                border-radius: inherit;
                opacity: 0;
                pointer-events: none;
            }

            /* A check mark that draws itself. The base state is fully drawn, so it is safe without animation. */
            .${C.DRAW} { animation: xiv-draw ${ms(M.STATE_MS)}ms ${decelerate} ${ms(120)}ms backwards; }

            .${C.BTN}.${C.LEAVING} {
                pointer-events: none;
                animation: xiv-leave ${ms(M.LEAVE_MS)}ms ${standard} forwards;
            }

            @keyframes xiv-enter {
                from { opacity: 0; transform: translateX(1em) scale(0.9); }
                to { opacity: 1; transform: translateX(0) scale(1); }
            }
            @keyframes xiv-leave {
                from { opacity: 1; transform: translateX(0) scale(1); }
                to { opacity: 0; transform: translateX(0.8em) scale(0.9); }
            }
            @keyframes xiv-draw {
                from { stroke-dasharray: 1; stroke-dashoffset: 1; }
                to { stroke-dasharray: 1; stroke-dashoffset: 0; }
            }

            @media (pointer: coarse) {
                .${C.BTN} { min-block-size: 2.75em; padding-inline: 1.25em; }
            }

            /* On narrow screens keep only the icon; the aria-label still names the action. */
            @media (max-width: 40rem) {
                .${C.HOST}.${C.HOST_FLOATING} { padding-inline-end: 4em; }
                .${C.LABEL} {
                    position: absolute;
                    inline-size: 0.0625rem;
                    block-size: 0.0625rem;
                    clip-path: inset(50%);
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
                transform: translateY(0.8em);
                pointer-events: none;
                transition: opacity ${ms(M.TOAST_FADE_MS)}ms ${standard}, transform ${ms(M.TOAST_IN_MS)}ms ${decelerate},
                            visibility ${ms(M.TOAST_FADE_MS)}ms ${standard};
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

            /* Reduced motion: keep gentle color changes, drop movement. */
            @media (prefers-reduced-motion: reduce) {
                .${C.BTN} { animation: none; will-change: auto; transition: background-color 0.15s ease, color 0.15s ease; }
                .${C.BTN}:hover, .${C.BTN}:active { transform: none; }
                .${C.BTN}:hover .${C.ICON} { transform: none; }
                .${C.ICON}, .${C.DRAW}, .${C.BTN}.${C.LEAVING} { animation: none; transition: none; }
                .${C.TOAST} { transform: none; transition: opacity 0.15s ease, visibility 0.15s ease; }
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

    /** The parts that identify a question: its "Question X of Y" label and its text. */
    function readIdentity(questionEl) {
        const labelEl = queryFirst(S.QUESTION_NUMBER, questionEl);
        const textEl = queryFirst(S.QUESTION_TEXT, questionEl);

        return {
            label: cleanText(readTextWithoutButton(labelEl)),
            text: cleanText(textEl ? textEl.textContent : '')
        };
    }

    function readQuestion(questionEl) {
        return { ...readIdentity(questionEl), choices: readChoices(questionEl) };
    }

    /** A per-question key: the lesson address plus label and text, so the same text elsewhere does not collide. */
    function buildQuestionKey({ label, text }) {
        if (!text) return null;
        return hashString(`${window.location.pathname}\n${label}\n${text}`);
    }

    function getQuestionKey(questionEl) {
        return buildQuestionKey(readIdentity(questionEl));
    }

    // ==========================================
    // COPIED MEMORY (which questions were already copied in this tab)
    // ==========================================

    /** Accepts only a well-formed list of strings; anything else is treated as "nothing copied yet". */
    function validateCopiedKeys(raw) {
        if (!raw || !Array.isArray(raw.keys)) return [];
        return raw.keys.filter((key) => typeof key === 'string').slice(-CONFIG.STORAGE.MAX_ENTRIES);
    }

    function loadCopied() {
        try {
            const stored = window.sessionStorage.getItem(CONFIG.STORAGE.COPIED_KEY);
            state.copiedOrder = validateCopiedKeys(stored ? JSON.parse(stored) : null);
        } catch (error) {
            log('Copied', `Could not read saved copy history, starting fresh: ${error.message}`);
            state.copiedOrder = [];
        }
        state.copiedSet = new Set(state.copiedOrder);
    }

    function persistCopied() {
        try {
            const payload = { version: CONFIG.STORAGE.SCHEMA_VERSION, keys: state.copiedOrder };
            window.sessionStorage.setItem(CONFIG.STORAGE.COPIED_KEY, JSON.stringify(payload));
        } catch (error) {
            // Not fatal: the reminder still works until the page reloads.
            log('Copied', `Could not save copy history: ${error.message}`);
        }
    }

    function hasCopied(key) {
        return Boolean(key) && state.copiedSet.has(key);
    }

    function markCopied(key) {
        if (!key || state.copiedSet.has(key)) return;

        state.copiedSet.add(key);
        state.copiedOrder.push(key);
        // Drop the oldest entries so the list can never grow without limit.
        while (state.copiedOrder.length > CONFIG.STORAGE.MAX_ENTRIES) {
            state.copiedSet.delete(state.copiedOrder.shift());
        }
        persistCopied();
    }

    // ==========================================
    // BUTTON UI
    // ==========================================

    function buildIconSlot(iconName) {
        const icon = document.createElement('span');
        icon.className = C.ICON;
        icon.setAttribute('aria-hidden', 'true');
        icon.appendChild(createIcon(iconName));
        return icon;
    }

    function createButton(view) {
        const config = VIEWS[view];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = C.BTN;
        btn.dataset.xivView = view;
        btn.title = buildTooltip(view);
        btn.setAttribute('aria-label', config.aria);

        const label = document.createElement('span');
        label.className = C.LABEL;
        label.appendChild(createTextLayer(config.label));

        const ring = document.createElement('span');
        ring.className = C.RING;
        ring.setAttribute('aria-hidden', 'true');

        btn.append(buildIconSlot(config.icon), label, ring);
        return btn;
    }

    function createTextLayer(text) {
        const layer = document.createElement('span');
        layer.className = C.TEXT;
        layer.textContent = text;
        return layer;
    }

    /**
     * Ends any half-finished swap: cancels running animations, drops all but the newest layer, and returns it.
     * This keeps rapid state changes from piling up stray layers.
     */
    function settleLayers(container, selector) {
        const layers = Array.from(container.querySelectorAll(selector));
        layers.forEach((layer) => {
            if (typeof layer.getAnimations === 'function') layer.getAnimations().forEach((a) => a.cancel());
        });
        layers.slice(0, -1).forEach((layer) => layer.remove());
        return layers[layers.length - 1] || null;
    }

    /** The shared timing for a state change, so icon, text, and width all move on one clock. */
    function stateTiming(extra = {}) {
        return { duration: ms(M.STATE_MS), easing: M.EASE_STANDARD, ...extra };
    }

    /** Cross-fades the old icon into the new one, turning slightly as they swap. */
    function swapIcon(btn, iconName, animate) {
        const slot = btn.querySelector(`.${C.ICON}`);
        const outgoing = settleLayers(slot, 'svg');
        const incoming = createIcon(iconName);

        if (!animate || !canAnimate(incoming)) {
            slot.replaceChildren(incoming);
            return;
        }

        slot.appendChild(incoming);
        incoming.animate(
            [{ opacity: 0, transform: 'rotate(-25deg) scale(0.6)' }, { opacity: 1, transform: 'rotate(0deg) scale(1)' }],
            stateTiming({ fill: 'backwards' })
        );
        if (!outgoing) return;

        outgoing.animate(
            [{ opacity: 1, transform: 'rotate(0deg) scale(1)' }, { opacity: 0, transform: 'rotate(25deg) scale(0.6)' }],
            stateTiming({ fill: 'forwards' })
        ).finished.then(() => outgoing.remove()).catch(() => {
            // A newer swap cancelled this one and removes the leftovers itself.
        });
    }

    /**
     * Cross-fades the old text into the new text while the label's width glides between the two text widths,
     * so the whole button resizes as one motion. A later swap cancels an earlier one.
     */
    function swapLabel(btn, text, animate) {
        const label = btn.querySelector(`.${C.LABEL}`);

        // Read the width before settling so a swap interrupted mid-resize continues from where it was.
        const fromWidth = label.getBoundingClientRect().width;
        if (typeof label.getAnimations === 'function') label.getAnimations().forEach((a) => a.cancel());
        const outgoing = settleLayers(label, `.${C.TEXT}`);
        const incoming = createTextLayer(text);

        if (!animate || !canAnimate(label)) {
            label.replaceChildren(incoming);
            return;
        }

        label.appendChild(incoming);
        const toWidth = incoming.getBoundingClientRect().width;

        incoming.animate(
            [{ opacity: 0, transform: 'translateY(0.25em)' }, { opacity: 1, transform: 'translateY(0)' }],
            stateTiming({ fill: 'backwards' })
        );

        // Width is a layout property, animated here on purpose and only on this one small label, once per state change.
        if (fromWidth > 2 && toWidth > 2 && Math.abs(fromWidth - toWidth) > 0.5) {
            label.animate([{ width: `${fromWidth}px` }, { width: `${toWidth}px` }], stateTiming());
        }

        if (!outgoing) return;
        outgoing.animate(
            [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-0.25em)' }],
            stateTiming({ fill: 'forwards' })
        ).finished.then(() => outgoing.remove()).catch(() => {
            // A newer swap cancelled this one and removes the leftovers itself.
        });
    }

    function setButtonView(btn, view, animate = true) {
        if (btn.dataset.xivView === view) return;

        const config = VIEWS[view];
        btn.dataset.xivView = view;
        btn.title = buildTooltip(view);
        btn.setAttribute('aria-label', config.aria);
        swapIcon(btn, config.icon, animate);
        swapLabel(btn, config.label, animate);
    }

    function playRing(btn) {
        const ring = btn.querySelector(`.${C.RING}`);
        if (!ring || !canAnimate(ring)) return;

        ring.animate(
            [{ transform: 'scale(1)', opacity: 0.45 }, { transform: 'scale(1.3, 1.6)', opacity: 0 }],
            { duration: ms(M.RING_MS), easing: M.EASE_DECELERATE }
        );
    }

    /** The look a question's button should rest in: orange if it was copied before, otherwise blue. */
    function resolveRestingView(question) {
        return hasCopied(getQuestionKey(question)) ? 'again' : 'fresh';
    }

    function restoreResting(btn) {
        if (!btn.isConnected) return;
        const question = closestFirst(S.QUESTION, btn);
        setButtonView(btn, question ? resolveRestingView(question) : 'fresh');
    }

    function flashSuccess(btn) {
        clearTimeout(state.resetTimers.get(btn));
        setButtonView(btn, 'success');
        playRing(btn);
        state.resetTimers.set(btn, setTimeout(() => restoreResting(btn), CONFIG.TIMING.SUCCESS_STATE_MS));
    }

    /** True once the question has been answered correctly (the only state where the button is hidden). */
    function isAnsweredCorrectly(question) {
        if (S.CORRECT_IN_QUESTION.some((selector) => question.querySelector(selector))) return true;

        const quizRoot = closestFirst(S.QUIZ_ROOT, question);
        if (!quizRoot) return false;
        return S.CORRECT_IN_QUIZ.some((selector) => quizRoot.querySelector(selector));
    }

    /** Shrinks the button away, then removes it and restores the row's original layout. */
    function removeButton(host) {
        const btn = host.querySelector(`.${C.BTN}:not(.${C.LEAVING})`);
        if (!btn) {
            if (!host.querySelector(`.${C.BTN}`)) host.classList.remove(C.HOST, C.HOST_FLOATING);
            return;
        }

        clearTimeout(state.resetTimers.get(btn));
        btn.classList.add(C.LEAVING);

        const finish = () => {
            btn.remove();
            if (!host.querySelector(`.${C.BTN}`)) host.classList.remove(C.HOST, C.HOST_FLOATING);
        };
        if (prefersReducedMotion()) {
            finish();
            return;
        }
        btn.addEventListener('animationend', finish, { once: true });
        // Safety net in case the animation never reports an end (for example in a background tab).
        setTimeout(finish, ms(M.LEAVE_MS) + 150);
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
     * Adds a button to every unanswered or wrongly answered question that lacks one, on the "Question X of Y" row
     * when possible, and removes it from correctly answered questions. The button lives inside the question node,
     * so it disappears with the question — that is what keeps it from showing on non-quiz screens.
     */
    function injectButtons(scope) {
        queryAllFirst(S.QUESTION, scope).forEach((question) => {
            const labelRow = queryFirst(S.QUESTION_NUMBER, question);
            const host = labelRow || queryFirst(S.HEADER, question) || question;

            if (isAnsweredCorrectly(question)) {
                removeButton(host);
                return;
            }

            host.classList.add(C.HOST);
            host.classList.toggle(C.HOST_FLOATING, !labelRow);

            let btn = host.querySelector(`.${C.BTN}:not(.${C.LEAVING})`);
            if (!btn) {
                btn = createButton(resolveRestingView(question));
                host.appendChild(btn);
            } else if (btn.dataset.xivView !== 'success') {
                // The site may reuse this question node for the next question, so re-check what it should show.
                setButtonView(btn, resolveRestingView(question));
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

        // Remembered before the flash so the button settles into "Copy again" afterwards.
        markCopied(buildQuestionKey(data));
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

        const btn = state.scope ? state.scope.querySelector(`.${C.BTN}:not(.${C.LEAVING})`) : null;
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
        guard('Copied', loadCopied)();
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
