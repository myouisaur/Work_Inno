// ==UserScript==
// @name         [TalentLMS] Question Copier
// @namespace    https://github.com/myouisaur/Work_Inno
// @icon         https://www.talentlms.com/favicon.ico
// @version      1.0
// @description  Adds a one-click copy button to quiz panels to cleanly extract the question and its choices.
// @author       Xiv
// @match        *://*.talentlms.com/*
// @run-at       document-idle
// @noframes
// @updateURL    https://myouisaur.github.io/Work_Inno/CopyQuestion/talentlms.user.js
// @downloadURL  https://myouisaur.github.io/Work_Inno/CopyQuestion/talentlms.user.js
// ==/UserScript==

(function () {
    'use strict';

    // Prevent duplicate execution
    if (window.xivInitialized) return;
    window.xivInitialized = true;

    // ==========================================
    // CONFIGURATION
    // ==========================================
    const CONFIG = {
        // Selectors
        SELECTORS: {
            // Using the hashed class from the snippet, with a structural fallback in case hashes rotate
            QUESTION_SECTION: 'section.css-1fg60rk, section:has(.title-container)',
            TITLE_CONTAINER: '.title-container',
            QUESTION_TEXT: '.fr-view',
            // Looks for the radio button wrapper container
            CHOICE_CONTAINER: '.css-1yq8ovx, div:has(> div > input[type="radio"])',
            CHOICE_LABELS: 'label'
        },
        // CSS Classes
        CLASSES: {
            INJECTED: 'xiv-injected',
            BTN: 'xiv-copy-btn',
            SUCCESS: 'xiv-copy-success'
        },
        // Timing
        TIMING: {
            SUCCESS_STATE_MS: 2000,
            OBSERVER_DEBOUNCE_MS: 300
        },
        // SVGs
        ICONS: {
            COPY: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
            CHECK: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`
        }
    };

    // ==========================================
    // UTILITIES
    // ==========================================

    /**
     * Safely converts an SVG string to a DOM Element.
     */
    function createSvgIcon(svgString) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svgString, 'image/svg+xml');
        return doc.documentElement;
    }

    /**
     * Extracts and formats the text from a given question section.
     */
    function extractQuizData(sectionNode) {
        // Extract Question
        const qNode = sectionNode.querySelector(CONFIG.SELECTORS.QUESTION_TEXT);
        let questionText = qNode ? qNode.textContent.trim() : 'Question text not found';

        // Remove zero-width spaces or excessive newlines if they exist
        questionText = questionText.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\n+/g, ' ');

        // Extract Choices
        const choicesContainer = sectionNode.querySelector(CONFIG.SELECTORS.CHOICE_CONTAINER);
        let choices = [];

        if (choicesContainer) {
            const labels = choicesContainer.querySelectorAll(CONFIG.SELECTORS.CHOICE_LABELS);
            choices = Array.from(labels).map(label => {
                const text = label.textContent.trim().replace(/[\u200B-\u200D\uFEFF]/g, '');
                return `- ${text}`;
            });
        }

        if (choices.length === 0) {
            choices = ['- [Error: Could not locate choices. Layout may have changed.]'];
        }

        return `${questionText}\n${choices.join('\n')}`;
    }

    /**
     * Briefly changes the button to a success state.
     */
    function showSuccessState(btn) {
        btn.classList.add(CONFIG.CLASSES.SUCCESS);
        btn.replaceChildren(createSvgIcon(CONFIG.ICONS.CHECK));

        setTimeout(() => {
            btn.classList.remove(CONFIG.CLASSES.SUCCESS);
            btn.replaceChildren(createSvgIcon(CONFIG.ICONS.COPY));
        }, CONFIG.TIMING.SUCCESS_STATE_MS);
    }

    // ==========================================
    // CORE LOGIC
    // ==========================================

    function injectCSS() {
        if (document.getElementById('xiv-talentlms-styles')) return;

        const style = document.createElement('style');
        style.id = 'xiv-talentlms-styles';
        style.textContent = `
            .${CONFIG.CLASSES.BTN} {
                background: transparent;
                border: 1px solid transparent;
                border-radius: 6px;
                color: #6b7280;
                cursor: pointer;
                padding: 8px;
                display: flex;
                align-items: center;
                justify-content: center;
                transition: all 0.2s ease;
                flex-shrink: 0;
                margin-left: auto; /* Pushes to the right in a flex container */
            }
            .${CONFIG.CLASSES.BTN}:hover {
                background: rgba(0, 0, 0, 0.05);
                color: #111827;
            }
            .${CONFIG.CLASSES.BTN}:focus-visible {
                outline: 2px solid #3b82f6;
                outline-offset: 2px;
            }
            .${CONFIG.CLASSES.SUCCESS} {
                color: #059669 !important;
                background: rgba(5, 150, 105, 0.1) !important;
            }

            /* Ensure the title container aligns our button properly */
            .title-container {
                display: flex;
                align-items: flex-start;
                justify-content: space-between;
                width: 100%;
            }

            @media (prefers-color-scheme: dark) {
                .${CONFIG.CLASSES.BTN} { color: #9ca3af; }
                .${CONFIG.CLASSES.BTN}:hover { background: rgba(255, 255, 255, 0.1); color: #f3f4f6; }
                .${CONFIG.CLASSES.SUCCESS} { color: #34d399 !important; background: rgba(52, 211, 153, 0.15) !important; }
            }
        `;
        document.head.appendChild(style);
    }

    function processSections() {
        const sections = document.querySelectorAll(`${CONFIG.SELECTORS.QUESTION_SECTION}:not(.${CONFIG.CLASSES.INJECTED})`);

        sections.forEach(section => {
            const titleContainer = section.querySelector(CONFIG.SELECTORS.TITLE_CONTAINER);
            if (!titleContainer) return;

            // Mark as injected to prevent duplicates
            section.classList.add(CONFIG.CLASSES.INJECTED);

            // Create button
            const btn = document.createElement('button');
            btn.className = CONFIG.CLASSES.BTN;
            btn.title = 'Copy question and choices';
            btn.setAttribute('aria-label', 'Copy question and choices');
            btn.appendChild(createSvgIcon(CONFIG.ICONS.COPY));

            // Attach event listener
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();

                const textToCopy = extractQuizData(section);

                try {
                    await navigator.clipboard.writeText(textToCopy);
                    showSuccessState(btn);
                } catch (err) {
                    console.error('[TalentLMS Copier] Failed to copy text:', err);
                    alert('Could not copy to clipboard. Ensure the browser allows clipboard access.');
                }
            });

            // Append to the title container (CSS will push it to the top right)
            titleContainer.appendChild(btn);
        });
    }

    // ==========================================
    // INITIALIZATION & OBSERVER
    // ==========================================

    function init() {
        injectCSS();
        processSections();

        // TalentLMS likely acts as an SPA; observe for new questions loading
        let debounceTimer;
        const observer = new MutationObserver(() => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(processSections, CONFIG.TIMING.OBSERVER_DEBOUNCE_MS);
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });
    }

    // Run when the DOM is sufficiently ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
