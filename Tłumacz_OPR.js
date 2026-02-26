(function() {
    'use strict';

    const jsonUrl = 'https://raw.githubusercontent.com/jokfang/Johammer.github.io/refs/heads/main/public/locales/rules/common-rules.dictionary.ts';
    const sourceLang = 'en';
    const preferredTargetLangs = ['pl', 'fr'];
    const enabled = (typeof isEnabled === 'boolean') ? isEnabled : true;

    function escapeRegExp(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function processTextNode(node, replacements, wordsRegex) {
        if (!enabled) return;
        let text = node.nodeValue;
        const originalText = text;

        for (const originalDescription in replacements.descriptions) {
            if (text.includes(originalDescription)) {
                text = text.replaceAll(
                    originalDescription,
                    replacements.descriptions[originalDescription]
                );
            }
        }

        if (wordsRegex) {
            text = text.replace(wordsRegex, (matchedWord) => {
                return replacements.words[matchedWord.toLowerCase()] || matchedWord;
            });
        }

        if (text !== originalText) {
            node.nodeValue = text;
        }
    }

    function traverseAndReplace(element, replacements, wordsRegex) {
        const walker = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT
        );

        let node;
        while (node = walker.nextNode()) {
            processTextNode(node, replacements, wordsRegex);
        }
    }

    function parseObjectFromText(text) {
        const firstBrace = text.indexOf('{');
        const lastBrace = text.lastIndexOf('}');

        if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
            throw new Error('Impossible de trouver un objet dans la source distante.');
        }

        const objectLiteral = text.slice(firstBrace, lastBrace + 1);
        const jsonLike = objectLiteral
            .replace(/,\s*([}\]])/g, '$1')
            .replace(/([\{\s,])([A-Za-z_][A-Za-z0-9_-]*)\s*:/g, '$1"$2":');

        return JSON.parse(jsonLike);
    }

    function parseDictionaryPayload(text) {
        try {
            return JSON.parse(text);
        } catch {
            return parseObjectFromText(text);
        }
    }

    function hasEntries(obj) {
        return !!obj && typeof obj === 'object' && Object.keys(obj).length > 0;
    }

    function pickTargetLanguage(raw) {
        if (raw && typeof raw === 'object' && hasEntries(raw[sourceLang])) {
            for (const lang of preferredTargetLangs) {
                if (hasEntries(raw[lang])) return lang;
            }

            for (const lang of Object.keys(raw)) {
                if (lang !== sourceLang && hasEntries(raw[lang])) return lang;
            }
        }

        if (raw?.words && typeof raw.words === 'object' && hasEntries(raw.words[sourceLang])) {
            for (const lang of preferredTargetLangs) {
                if (hasEntries(raw.words[lang])) return lang;
            }

            for (const lang of Object.keys(raw.words)) {
                if (lang !== sourceLang && hasEntries(raw.words[lang])) return lang;
            }
        }

        return preferredTargetLangs[0];
    }

    function buildPairs(sourceMap, targetMap) {
        const out = {};

        for (const key of Object.keys(sourceMap || {})) {
            const sourceText = sourceMap[key];
            const targetText = targetMap?.[key];

            if (
                typeof sourceText === 'string' &&
                sourceText &&
                typeof targetText === 'string' &&
                targetText
            ) {
                out[sourceText] = targetText;
            }
        }

        return out;
    }

    function normalizeReplacements(raw) {
        if (raw?.words && raw?.descriptions) {
            return {
                words: raw.words,
                descriptions: raw.descriptions
            };
        }

        const targetLang = pickTargetLanguage(raw);

        if (hasEntries(raw?.[sourceLang])) {
            const sourceDict = raw[sourceLang];
            const targetDict = raw[targetLang] || {};
            const words = {};
            const descriptions = {};

            for (const key of Object.keys(sourceDict)) {
                const sourceText = sourceDict[key];
                const targetText = targetDict[key];

                if (
                    typeof sourceText !== 'string' ||
                    !sourceText ||
                    typeof targetText !== 'string' ||
                    !targetText
                ) {
                    continue;
                }

                if (key.endsWith('-desc')) {
                    descriptions[sourceText] = targetText;
                } else {
                    words[sourceText] = targetText;
                }
            }

            return { words, descriptions };
        }

        if (raw?.words && hasEntries(raw.words[sourceLang])) {
            const words = buildPairs(raw.words[sourceLang], raw.words[targetLang] || {});
            const descContainer = raw['nom-desc'] || raw['name-desc'] || raw.descriptions || {};
            const descriptions = hasEntries(descContainer[sourceLang])
                ? buildPairs(descContainer[sourceLang], descContainer[targetLang] || {})
                : {};

            return { words, descriptions };
        }

        return { words: {}, descriptions: {} };
    }

    fetch(jsonUrl)
        .then(response => response.text())
        .then(text => parseDictionaryPayload(text))
        .then(raw => normalizeReplacements(raw))
        .then(replacements => {
            const wordKeys = Object.keys(replacements.words || {});
            const wordsRegex = wordKeys.length > 0
                ? new RegExp(`\\b(${wordKeys.map(escapeRegExp).join('|')})\\b`, 'gi')
                : null;

            const lowercasedWords = {};
            for (const key of wordKeys) {
                lowercasedWords[key.toLowerCase()] = replacements.words[key];
            }
            replacements.words = lowercasedWords;

            traverseAndReplace(document.body, replacements, wordsRegex);

            const observer = new MutationObserver((mutations) => {
                for (const mutation of mutations) {
                    if (mutation.type === 'childList') {
                        for (const node of mutation.addedNodes) {
                            if (node.nodeType === Node.ELEMENT_NODE) {
                                traverseAndReplace(node, replacements, wordsRegex);
                            }
                        }
                    } else if (mutation.type === 'characterData') {
                        processTextNode(mutation.target, replacements, wordsRegex);
                    }
                }
            });

            observer.observe(document.body, {
                childList: true,
                subtree: true,
                characterData: true
            });
        })
        .catch(error => {
            console.error('Erreur pendant le chargement du dictionnaire:', error);
        });
})();
