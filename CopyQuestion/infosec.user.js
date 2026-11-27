// ==UserScript==
// @name         [InfoSec] Question Copier
// @namespace    https://github.com/myouisaur/Work_Inno
// @icon         https://www.infosecinstitute.com/favicon.ico
// @version      1.2
// @description  Lets you copy the current assessment question and its answer choices to your clipboard with one click.
// @author       Xiv
// @match        *://*.infosecinstitute.com/*
// @run-at       document-idle
// @noframes
// @updateURL    https://myouisaur.github.io/Work_Inno/CopyQuestion/infosec.user.js
// @downloadURL  https://myouisaur.github.io/Work_Inno/CopyQuestion/infosec.user.js
// ==/UserScript==

(function () {
    'use strict';

    // Prevent duplicate execution (e.g. userscript manager re-injection).
    if (window.xivIsiCopyQuestionInitialized) return;
    window.xivIsiCopyQuestionInitialized = true;

    // ---------------------------------------------------------------------
    // CONFIG
    // ---------------------------------------------------------------------
    const CONFIG = {
        // Selectors (primary + fallbacks for resilience against site changes)
        Selectors: {
            modal: ['.isi-assessment-exam-wrapper'],
            heading: ['#q-heading'],
            counter: ['.counter'],
            questionText: ['.question p', '.question'],
            answerWrapper: ['.answer-wrapper'],
            answerOption: ['.answer-option'],
            answerIgnoredChildren: ['.offscreen', 'svg'],
        },
        // CSS Classes / IDs owned by this script
        Classes: {
            button: 'xiv-copy-question-btn',
            buttonSuccess: 'xiv-copy-question-btn--success',
            buttonError: 'xiv-copy-question-btn--error',
        },
        // Timing
        Timing: {
            observerDebounceMs: 150,
            feedbackResetMs: 2000,
        },
        // Feature Flags
        Flags: {
            debug: false,
        },
    };

    // ---------------------------------------------------------------------
    // Logging
    // ---------------------------------------------------------------------
    const Logger = {
        log(module, message, ...rest) {
            if (!CONFIG.Flags.debug) return;
            console.log(`[ISI Copy Question][${module}] ${message}`, ...rest);
        },
        warn(module, message, ...rest) {
            console.warn(`[ISI Copy Question][${module}] ${message}`, ...rest);
        },
        error(module, message, ...rest) {
            console.error(`[ISI Copy Question][${module}] ${message}`, ...rest);
        },
    };

    // ---------------------------------------------------------------------
    // DOM Utils
    // ---------------------------------------------------------------------
    const DomUtils = {
        querySelectorWithFallback(root, selectors, moduleName) {
            if (!root) return null;
            for (let i = 0; i < selectors.length; i++) {
                const found = root.querySelector(selectors[i]);
                if (found) {
                    if (i > 0) {
                        Logger.warn(moduleName, `Primary selector failed, used fallback: "${selectors[i]}"`);
                    }
                    return found;
                }
            }
            return null;
        },

        queryAllWithFallback(root, selectors, moduleName) {
            if (!root) return [];
            for (let i = 0; i < selectors.length; i++) {
                const found = root.querySelectorAll(selectors[i]);
                if (found && found.length > 0) {
                    if (i > 0) {
                        Logger.warn(moduleName, `Primary selector failed, used fallback: "${selectors[i]}"`);
                    }
                    return Array.from(found);
                }
            }
            return [];
        },

        extractAnswerText(optionEl) {
            const clone = optionEl.cloneNode(true);
            CONFIG.Selectors.answerIgnoredChildren.forEach((sel) => {
                clone.querySelectorAll(sel).forEach((el) => el.remove());
            });
            return clone.textContent.trim();
        },
    };

    // ---------------------------------------------------------------------
    // Question Extractor
    // ---------------------------------------------------------------------
    const QuestionExtractor = {
        extract(modalEl) {
            const heading = DomUtils.querySelectorWithFallback(modalEl, CONFIG.Selectors.heading, 'Extractor');
            if (!heading) {
                Logger.warn('Extractor', 'Could not find the question heading. The site layout may have changed.');
                return null;
            }

            const counterEl = DomUtils.querySelectorWithFallback(heading, CONFIG.Selectors.counter, 'Extractor');
            const questionEl = DomUtils.querySelectorWithFallback(heading, CONFIG.Selectors.questionText, 'Extractor');
            const answerWrapper = DomUtils.querySelectorWithFallback(modalEl, CONFIG.Selectors.answerWrapper, 'Extractor');

            if (!questionEl || !answerWrapper) {
                Logger.warn('Extractor', 'Could not find the question text or answer choices. The site layout may have changed.');
                return null;
            }

            const options = DomUtils.queryAllWithFallback(answerWrapper, CONFIG.Selectors.answerOption, 'Extractor');
            if (options.length === 0) {
                Logger.warn('Extractor', 'No answer choices were found.');
                return null;
            }

            const counterText = counterEl ? counterEl.textContent.trim() : '';
            const questionText = questionEl.textContent.trim();
            const choices = options.map((opt) => DomUtils.extractAnswerText(opt)).filter(Boolean);

            if (!questionText || choices.length === 0) {
                Logger.warn('Extractor', 'Extracted question or choices were empty.');
                return null;
            }

            return { counterText, questionText, choices };
        },

        format({ counterText, questionText, choices }) {
            const lines = [];
            if (counterText) lines.push(counterText, '');
            lines.push(questionText, '');
            choices.forEach((choice) => lines.push(`- ${choice}`));
            return lines.join('\n');
        },
    };

    // ---------------------------------------------------------------------
    // Clipboard
    // ---------------------------------------------------------------------
    const Clipboard = {
        async copy(text) {
            if (navigator.clipboard && window.isSecureContext) {
                try {
                    await navigator.clipboard.writeText(text);
                    return true;
                } catch (err) {
                    Logger.warn('Clipboard', 'navigator.clipboard failed, falling back.', err);
                }
            }
            return this.fallbackCopy(text);
        },

        fallbackCopy(text) {
            try {
                const textarea = document.createElement('textarea');
                textarea.value = text;
                textarea.style.position = 'fixed';
                textarea.style.opacity = '0';
                textarea.style.pointerEvents = 'none';
                document.body.appendChild(textarea);
                textarea.focus();
                textarea.select();
                const succeeded = document.execCommand('copy');
                textarea.remove();
                return succeeded;
            } catch (err) {
                Logger.error('Clipboard', 'Fallback copy method failed.', err);
                return false;
            }
        },
    };

    // ---------------------------------------------------------------------
    // Styles
    // ---------------------------------------------------------------------
    function injectStyles() {
        if (document.getElementById('xiv-copy-question-styles')) return;

        const style = document.createElement('style');
        style.id = 'xiv-copy-question-styles';
        style.textContent = `
            .${CONFIG.Classes.button} {
                display: inline-flex;
                align-items: center;
                vertical-align: middle;
                gap: clamp(0.25rem, 0.4vw, 0.35rem);
                margin-left: clamp(0.5rem, 1vw, 0.75rem);
                padding: clamp(0.15rem, 0.4vw, 0.3rem) clamp(0.5rem, 1vw, 0.65rem);
                font-size: clamp(0.7rem, 0.9vw, 0.78rem);
                font-family: inherit;
                font-weight: 600;
                line-height: 1.4;
                color: #0b5f8a;
                background: #f2f8fc;
                border: 0.0625rem solid #0b5f8a;
                border-radius: 1rem;
                cursor: pointer;
                transition: background-color 0.15s ease, color 0.15s ease, transform 0.1s ease;
                user-select: none;
                white-space: nowrap;
            }
            .${CONFIG.Classes.button}:hover {
                background: #0b5f8a;
                color: #ffffff;
            }
            .${CONFIG.Classes.button}:focus-visible {
                outline: 0.125rem solid #0b5f8a;
                outline-offset: 0.125rem;
            }
            .${CONFIG.Classes.button}:active {
                transform: scale(0.96);
            }
            .${CONFIG.Classes.button}.${CONFIG.Classes.buttonSuccess} {
                background: #1e8e3e;
                border-color: #1e8e3e;
                color: #ffffff;
            }
            .${CONFIG.Classes.button}.${CONFIG.Classes.buttonError} {
                background: #d93025;
                border-color: #d93025;
                color: #ffffff;
            }
            @media (prefers-color-scheme: dark) {
                .${CONFIG.Classes.button} {
                    background: #1f1f1f;
                    color: #6cc2f2;
                    border-color: #6cc2f2;
                }
                .${CONFIG.Classes.button}:hover {
                    background: #6cc2f2;
                    color: #1f1f1f;
                }
            }
        `;
        document.head.appendChild(style);
    }

    // ---------------------------------------------------------------------
    // Copy Button UI
    // ---------------------------------------------------------------------
    const CopyButton = {
        create() {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = CONFIG.Classes.button;
            button.textContent = 'Copy Question';
            button.setAttribute('aria-label', 'Copy current question and answer choices to clipboard');
            button.addEventListener('click', this.handleClick.bind(this));
            return button;
        },

        async handleClick(event) {
            const button = event.currentTarget;
            const modalEl = DomUtils.querySelectorWithFallback(document, CONFIG.Selectors.modal, 'CopyButton');

            if (!modalEl) {
                this.showFeedback(button, false, 'Modal not found');
                return;
            }

            const data = QuestionExtractor.extract(modalEl);
            if (!data) {
                this.showFeedback(button, false, 'Could not read question. Layout may have changed.');
                return;
            }

            const text = QuestionExtractor.format(data);
            const succeeded = await Clipboard.copy(text);
            this.showFeedback(button, succeeded, succeeded ? null : 'Copy failed. Try again.');
        },

        showFeedback(button, success, errorMessage) {
            if (!button || !button.isConnected) return;

            const originalLabel = 'Copy Question';
            button.classList.remove(CONFIG.Classes.buttonSuccess, CONFIG.Classes.buttonError);

            if (success) {
                button.classList.add(CONFIG.Classes.buttonSuccess);
                button.textContent = '✓ Copied';
            } else {
                button.classList.add(CONFIG.Classes.buttonError);
                button.textContent = '✕ ' + (errorMessage || 'Copy failed');
                Logger.warn('CopyButton', errorMessage || 'Copy failed for an unknown reason.');
            }

            setTimeout(() => {
                if (!button.isConnected) return;
                button.classList.remove(CONFIG.Classes.buttonSuccess, CONFIG.Classes.buttonError);
                button.textContent = originalLabel;
            }, CONFIG.Timing.feedbackResetMs);
        },
    };

    // ---------------------------------------------------------------------
    // Injector — inserts/removes the button based on modal presence
    // ---------------------------------------------------------------------
    const Injector = {
        sync() {
            const modalEl = DomUtils.querySelectorWithFallback(document, CONFIG.Selectors.modal, 'Injector');

            if (!modalEl) {
                return;
            }

            const heading = DomUtils.querySelectorWithFallback(modalEl, CONFIG.Selectors.heading, 'Injector');
            if (!heading) {
                Logger.warn('Injector', 'Could not find the question heading to anchor the button. The site layout may have changed.');
                return;
            }

            const existingButton = modalEl.querySelector(`.${CONFIG.Classes.button}`);
            if (existingButton) {
                return; // Already injected and still present (survived re-render).
            }

            const counterEl = DomUtils.querySelectorWithFallback(heading, CONFIG.Selectors.counter, 'Injector');
            const anchor = counterEl || heading;

            try {
                injectStyles();
                const button = CopyButton.create();
                anchor.insertAdjacentElement('afterend', button);
                Logger.log('Injector', 'Copy button injected.');
            } catch (err) {
                Logger.error('Injector', 'Failed to inject copy button.', err);
            }
        },
    };

    // ---------------------------------------------------------------------
    // Observer — watches for the modal appearing, disappearing, or re-rendering
    // ---------------------------------------------------------------------
    const ObserverModule = {
        debounceTimer: null,
        observer: null,

        start() {
            if (this.observer) return;

            this.observer = new MutationObserver(() => {
                clearTimeout(this.debounceTimer);
                this.debounceTimer = setTimeout(() => {
                    try {
                        Injector.sync();
                    } catch (err) {
                        Logger.error('Observer', 'Error while syncing button state.', err);
                    }
                }, CONFIG.Timing.observerDebounceMs);
            });

            this.observer.observe(document.body, { childList: true, subtree: true });
            Logger.log('Observer', 'Started observing for modal changes.');
        },

        stop() {
            if (!this.observer) return;
            this.observer.disconnect();
            this.observer = null;
            clearTimeout(this.debounceTimer);
            Logger.log('Observer', 'Stopped observing.');
        },
    };

    // ---------------------------------------------------------------------
    // Init
    // ---------------------------------------------------------------------
    function init() {
        try {
            Injector.sync();
            ObserverModule.start();
        } catch (err) {
            Logger.error('Init', 'Failed to initialize script.', err);
        }
    }

    init();
})();
