(function() {
    'use strict';

    const jsonUrl = 'https://raw.githubusercontent.com/jokfang/Johammer.github.io/refs/heads/main/public/locales/rules/common-rules.dictionary.ts';
    const sourceLang = 'en';
    const preferredTargetLangs = ['pl', 'fr'];
    const enabled = (typeof isEnabled === 'boolean') ? isEnabled : true;

    function escapeRegExp(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function applyTemplateReplacement(text, templateMatchers) {
        for (const matcher of templateMatchers) {
            const matches = text.match(matcher.pattern);
            if (!matches) continue;

            const dynamicSuffix = matches
                .slice(1)
                .filter(value => typeof value === 'string' && value.length > 0)
                .map(value => `(${value})`)
                .join('');

            const targetBase = matcher.targetTemplate.replace(/\(X\)/g, '').trimEnd();
            const replaced = `${targetBase}${dynamicSuffix}`;

            return replaced;
        }

        return null;
    }

    function applyBaseWithSuffixReplacement(text, exactReplacements) {
        // Matches "Base(2)", "Base (2)", "Base(2)(3)", etc. and keeps suffix as-is.
        const match = text.match(/^(.*?)(\s*(?:\([^()]+\)\s*)+)$/);
        if (!match) return null;

        const base = match[1].trim();
        const suffix = match[2];
        if (!base || !suffix) return null;

        const translatedBase = exactReplacements[base];
        if (typeof translatedBase !== 'string') return null;

        return `${translatedBase}${suffix}`;
    }

    function processTextNode(node, exactReplacements, templateMatchers) {
        if (!enabled) return;
        const text = node.nodeValue;
        const exactMatch = exactReplacements[text];
        if (typeof exactMatch === 'string' && exactMatch !== text) {
            node.nodeValue = exactMatch;
            return;
        }

        const templateMatch = applyTemplateReplacement(text, templateMatchers);
        if (typeof templateMatch === 'string' && templateMatch !== text) {
            node.nodeValue = templateMatch;
            return;
        }

        const suffixMatch = applyBaseWithSuffixReplacement(text, exactReplacements);
        if (typeof suffixMatch === 'string' && suffixMatch !== text) {
            node.nodeValue = suffixMatch;
            return;
        }

        const trimmed = text.trim();
        if (!trimmed) return;

        const trimmedMatch = exactReplacements[trimmed];
        if (typeof trimmedMatch === 'string') {
            const start = text.indexOf(trimmed);
            const end = start + trimmed.length;
            const nextText = text.slice(0, start) + trimmedMatch + text.slice(end);
            if (nextText !== text) {
                node.nodeValue = nextText;
            }
            return;
        }

        const trimmedTemplateMatch = applyTemplateReplacement(trimmed, templateMatchers);
        if (typeof trimmedTemplateMatch === 'string') {
            const start = text.indexOf(trimmed);
            const end = start + trimmed.length;
            const nextText = text.slice(0, start) + trimmedTemplateMatch + text.slice(end);
            if (nextText !== text) {
                node.nodeValue = nextText;
            }
            return;
        }

        const trimmedSuffixMatch = applyBaseWithSuffixReplacement(trimmed, exactReplacements);
        if (typeof trimmedSuffixMatch === 'string') {
            const start = text.indexOf(trimmed);
            const end = start + trimmed.length;
            const nextText = text.slice(0, start) + trimmedSuffixMatch + text.slice(end);
            if (nextText !== text) {
                node.nodeValue = nextText;
            }
        }
    }

    function traverseAndReplace(element, exactReplacements, templateMatchers) {
        const walker = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT
        );

        let node;
        while (node = walker.nextNode()) {
            processTextNode(node, exactReplacements, templateMatchers);
        }
    }

    function parseObjectFromText(text) {
        const commonRulesMatch = text.match(
            /export\s+const\s+commonRules(?:\s*:\s*[^=]+)?\s*=\s*(\{[\s\S]*\})\s*;?/
        );

        const objectLiteral = commonRulesMatch?.[1] || text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
        if (!objectLiteral || objectLiteral === text) {
            throw new Error('Impossible de trouver un objet dans la source distante.');
        }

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

    function getBrowserLanguageCandidates() {
        const result = [];
        const seen = new Set();
        const browserLangs = Array.isArray(navigator.languages) && navigator.languages.length > 0
            ? navigator.languages
            : [navigator.language];

        for (const lang of browserLangs) {
            if (typeof lang !== 'string' || !lang) continue;
            const normalized = lang.toLowerCase();
            const base = normalized.split('-')[0];

            for (const candidate of [normalized, base]) {
                if (!candidate || seen.has(candidate)) continue;
                seen.add(candidate);
                result.push(candidate);
            }
        }

        return result;
    }

    function getUrlGameSystemValue() {
        try {
            const url = new URL(window.location.href);
            const direct = url.searchParams.get('gameSystem');
            if (direct) return direct;

            const hash = url.hash || '';
            const queryInHash = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
            if (queryInHash) {
                const hashParams = new URLSearchParams(queryInHash);
                const fromHash = hashParams.get('gameSystem');
                if (fromHash) return fromHash;
            }
        } catch {
            // Ignore malformed URLs and fallback to no system.
        }

        return null;
    }

    function getActiveSystemFromUrl() {
        const gameSystem = getUrlGameSystemValue();
        if (!gameSystem) return null;

        const systemMap = {
            '4': 'aof'
        };

        return systemMap[gameSystem] || null;
    }

    function pickTargetLanguage(raw) {
        if (raw && typeof raw === 'object' && hasEntries(raw[sourceLang])) {
            const browserCandidates = getBrowserLanguageCandidates();
            const available = Object.keys(raw).filter(lang => lang !== sourceLang && hasEntries(raw[lang]));

            for (const candidate of browserCandidates) {
                const found = available.find(lang => lang.toLowerCase() === candidate);
                if (found) return found;
            }

            for (const lang of preferredTargetLangs) {
                if (hasEntries(raw[lang])) return lang;
            }

            for (const lang of Object.keys(raw)) {
                if (lang !== sourceLang && hasEntries(raw[lang])) return lang;
            }
        }

        if (raw?.words && typeof raw.words === 'object' && hasEntries(raw.words[sourceLang])) {
            const browserCandidates = getBrowserLanguageCandidates();
            const available = Object.keys(raw.words).filter(lang => lang !== sourceLang && hasEntries(raw.words[lang]));

            for (const candidate of browserCandidates) {
                const found = available.find(lang => lang.toLowerCase() === candidate);
                if (found) return found;
            }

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
        if (hasEntries(raw?.[sourceLang])) {
            const targetLang = pickTargetLanguage(raw);
            const sourceRules = raw[sourceLang] || {};
            const targetRules = raw[targetLang] || {};
            const activeSystem = getActiveSystemFromUrl();
            const words = {};
            const descriptions = {};

            for (const ruleKey of Object.keys(sourceRules)) {
                const sourceEntry = sourceRules[ruleKey];
                const targetEntry = targetRules[ruleKey];
                if (!sourceEntry || !targetEntry) continue;

                if (
                    typeof sourceEntry.title === 'string' &&
                    sourceEntry.title &&
                    typeof targetEntry.title === 'string' &&
                    targetEntry.title
                ) {
                    words[sourceEntry.title] = targetEntry.title;
                }

                const sourceDesc = Array.isArray(sourceEntry.description) ? sourceEntry.description : [];
                const targetDesc = Array.isArray(targetEntry.description) ? targetEntry.description : [];
                const targetBySystem = {};

                for (const entry of targetDesc) {
                    if (entry && typeof entry.system === 'string' && typeof entry.text === 'string') {
                        targetBySystem[entry.system] = entry.text;
                    }
                }

                const activeSystemText =
                    activeSystem && typeof targetBySystem[activeSystem] === 'string' && targetBySystem[activeSystem]
                        ? targetBySystem[activeSystem]
                        : null;

                if (activeSystemText) {
                    for (const sourceDescEntry of sourceDesc) {
                        if (sourceDescEntry && typeof sourceDescEntry.text === 'string' && sourceDescEntry.text) {
                            descriptions[sourceDescEntry.text] = activeSystemText;
                        }
                    }
                    continue;
                }

                for (let i = 0; i < sourceDesc.length; i++) {
                    const sourceDescEntry = sourceDesc[i];
                    if (!sourceDescEntry || typeof sourceDescEntry.text !== 'string' || !sourceDescEntry.text) {
                        continue;
                    }

                    const bySystem =
                        typeof sourceDescEntry.system === 'string'
                            ? targetBySystem[sourceDescEntry.system]
                            : undefined;

                    const fallbackByIndex = targetDesc[i]?.text;
                    const translatedText =
                        typeof bySystem === 'string' && bySystem
                            ? bySystem
                            : typeof fallbackByIndex === 'string' && fallbackByIndex
                                ? fallbackByIndex
                                : null;

                    if (translatedText) {
                        descriptions[sourceDescEntry.text] = translatedText;
                    }
                }
            }

            if (hasEntries(words) || hasEntries(descriptions)) {
                return { words, descriptions };
            }
        }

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

    function buildExactReplacementMap(replacements) {
        return {
            ...(replacements.words || {}),
            ...(replacements.descriptions || {})
        };
    }

    function buildTemplateMatchers(exactReplacements) {
        const matchers = [];

        for (const sourceTemplate of Object.keys(exactReplacements)) {
            const targetTemplate = exactReplacements[sourceTemplate];
            if (
                typeof sourceTemplate !== 'string' ||
                typeof targetTemplate !== 'string' ||
                !sourceTemplate.includes('(X)')
            ) {
                continue;
            }

            const pattern = new RegExp(
                `^${escapeRegExp(sourceTemplate).replace(/\\\(X\\\)/g, '\\\\(([^)]+)\\\\)')}$`
            );

            matchers.push({
                pattern,
                targetTemplate
            });
        }

        return matchers;
    }

    fetch(jsonUrl)
        .then(response => response.text())
        .then(text => parseDictionaryPayload(text))
        .then(raw => normalizeReplacements(raw))
        .then(replacements => {
            const exactReplacements = buildExactReplacementMap(replacements);
            const templateMatchers = buildTemplateMatchers(exactReplacements);

            traverseAndReplace(document.body, exactReplacements, templateMatchers);

            const observer = new MutationObserver((mutations) => {
                for (const mutation of mutations) {
                    if (mutation.type === 'childList') {
                        for (const node of mutation.addedNodes) {
                            if (node.nodeType === Node.ELEMENT_NODE) {
                                traverseAndReplace(node, exactReplacements, templateMatchers);
                            }
                        }
                    } else if (mutation.type === 'characterData') {
                        processTextNode(mutation.target, exactReplacements, templateMatchers);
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
