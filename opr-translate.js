(function() {
    'use strict';

    const jsonUrl = 'https://raw.githubusercontent.com/jokfang/Johammer.github.io/refs/heads/main/public/locales/rules/common-rules.dictionary.ts';
    const sourceLang = 'en';
    const preferredTargetLangs = ['pl', 'fr'];
    let enabled = true;

    function loadEnabledState() {
        return new Promise((resolve) => {
            try {
                if (!chrome?.storage?.sync?.get) {
                    resolve((typeof isEnabled === 'boolean') ? isEnabled : true);
                    return;
                }

                chrome.storage.sync.get(['enabled'], (result) => {
                    if (chrome.runtime?.lastError) {
                        resolve((typeof isEnabled === 'boolean') ? isEnabled : true);
                        return;
                    }
                    resolve(result?.enabled ?? true);
                });
            } catch {
                resolve((typeof isEnabled === 'boolean') ? isEnabled : true);
            }
        });
    }

    function escapeRegExp(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function normalizeLookupText(text) {
        if (typeof text !== 'string') return '';
        return text
            .replace(/\u00A0/g, ' ')
            .replace(/[\u2018\u2019\u201A\u201B\u2032\u0060\u00B4]/g, "'")
            .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
            .replace(/[\u2013\u2014\u2212]/g, '-')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function stripKeySegments(text) {
        if (typeof text !== 'string' || !text) return '';
        let output = text;
        const innerKeyPattern = /<\s*key\s*>[^<>]*<\s*\/\s*key\s*>/gi;

        for (let i = 0; i < 20; i++) {
            const next = output.replace(innerKeyPattern, '');
            if (next === output) break;
            output = next;
        }

        return output
            .replace(/<\s*\/?\s*key\s*>/gi, '')
            .replace(/\s+/g, ' ')
            .replace(/\s+([,.;:!?])/g, '$1')
            .trim();
    }

    function getOutsideKeyTextChunks(text) {
        if (typeof text !== 'string' || !text) return [''];
        const chunks = [];
        let current = '';
        let depth = 0;
        let lastIndex = 0;
        const keyTagPattern = /<\s*\/?\s*key\s*>/gi;
        let match;

        while ((match = keyTagPattern.exec(text)) !== null) {
            const segment = text.slice(lastIndex, match.index);
            if (depth === 0) {
                current += segment;
            }

            const isClosing = /^<\s*\//i.test(match[0]);
            if (!isClosing) {
                if (depth === 0) {
                    chunks.push(current);
                    current = '';
                }
                depth++;
            } else {
                depth = Math.max(0, depth - 1);
            }

            lastIndex = match.index + match[0].length;
        }

        if (depth === 0) {
            current += text.slice(lastIndex);
        }
        chunks.push(current);

        return chunks;
    }

    function addDescriptionChunkMappings(descriptions, sourceText, targetText) {
        const sourceChunks = getOutsideKeyTextChunks(sourceText);
        const targetChunks = getOutsideKeyTextChunks(targetText);
        if (sourceChunks.length !== targetChunks.length) return;

        for (let i = 0; i < sourceChunks.length; i++) {
            const sourceChunk = sourceChunks[i];
            const targetChunk = targetChunks[i];
            if (
                typeof sourceChunk !== 'string' ||
                typeof targetChunk !== 'string' ||
                !sourceChunk.trim() ||
                sourceChunk === targetChunk
            ) {
                continue;
            }

            if (!descriptions[sourceChunk]) {
                descriptions[sourceChunk] = targetChunk;
            }
        }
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

    function tryReplaceText(text, exactReplacements, templateMatchers, includeSuffix) {
        const exactMatch = exactReplacements[text];
        if (typeof exactMatch === 'string' && exactMatch !== text) {
            return exactMatch;
        }

        const templateMatch = applyTemplateReplacement(text, templateMatchers);
        if (typeof templateMatch === 'string' && templateMatch !== text) {
            return templateMatch;
        }

        if (includeSuffix) {
            const suffixMatch = applyBaseWithSuffixReplacement(text, exactReplacements);
            if (typeof suffixMatch === 'string' && suffixMatch !== text) {
                return suffixMatch;
            }
        }

        const trimmed = text.trim();
        if (!trimmed) return null;

        const trimmedMatch = exactReplacements[trimmed];
        if (typeof trimmedMatch === 'string') {
            const start = text.indexOf(trimmed);
            const end = start + trimmed.length;
            return text.slice(0, start) + trimmedMatch + text.slice(end);
        }

        const trimmedTemplateMatch = applyTemplateReplacement(trimmed, templateMatchers);
        if (typeof trimmedTemplateMatch === 'string') {
            const start = text.indexOf(trimmed);
            const end = start + trimmed.length;
            return text.slice(0, start) + trimmedTemplateMatch + text.slice(end);
        }

        if (includeSuffix) {
            const trimmedSuffixMatch = applyBaseWithSuffixReplacement(trimmed, exactReplacements);
            if (typeof trimmedSuffixMatch === 'string') {
                const start = text.indexOf(trimmed);
                const end = start + trimmed.length;
                return text.slice(0, start) + trimmedSuffixMatch + text.slice(end);
            }
        }

        return null;
    }

    function tryNormalizedExactReplace(text, normalizedReplacements) {
        const normalizedText = normalizeLookupText(text);
        if (normalizedText && typeof normalizedReplacements[normalizedText] === 'string') {
            const translated = normalizedReplacements[normalizedText];
            if (translated && translated !== text) return translated;
        }

        const trimmed = text.trim();
        if (!trimmed || trimmed === text) return null;

        const normalizedTrimmed = normalizeLookupText(trimmed);
        if (!normalizedTrimmed) return null;

        const translatedTrimmed = normalizedReplacements[normalizedTrimmed];
        if (typeof translatedTrimmed !== 'string' || !translatedTrimmed) return null;

        const start = text.indexOf(trimmed);
        const end = start + trimmed.length;
        const candidate = text.slice(0, start) + translatedTrimmed + text.slice(end);
        return candidate !== text ? candidate : null;
    }

    function processTextNode(
        node,
        descriptionReplacements,
        descriptionTemplateMatchers,
        descriptionNormalizedReplacements,
        wordReplacements,
        wordTemplateMatchers
    ) {
        if (!enabled) return;
        const text = node.nodeValue;
        const descriptionFirst = tryReplaceText(text, descriptionReplacements, descriptionTemplateMatchers, true);
        if (typeof descriptionFirst === 'string' && descriptionFirst !== text) {
            node.nodeValue = descriptionFirst;
            return;
        }

        const normalizedDescription = tryNormalizedExactReplace(text, descriptionNormalizedReplacements);
        if (typeof normalizedDescription === 'string' && normalizedDescription !== text) {
            node.nodeValue = normalizedDescription;
            return;
        }

        const wordFallback = tryReplaceText(text, wordReplacements, wordTemplateMatchers, true);
        if (typeof wordFallback === 'string' && wordFallback !== text) {
            node.nodeValue = wordFallback;
        }
    }

    function traverseAndReplace(
        element,
        descriptionReplacements,
        descriptionTemplateMatchers,
        descriptionNormalizedReplacements,
        wordReplacements,
        wordTemplateMatchers
    ) {
        const walker = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT
        );

        let node;
        while (node = walker.nextNode()) {
            processTextNode(
                node,
                descriptionReplacements,
                descriptionTemplateMatchers,
                descriptionNormalizedReplacements,
                wordReplacements,
                wordTemplateMatchers
            );
        }
    }

    function buildNormalizedReplacementMap(replacements) {
        const out = {};
        for (const [sourceText, targetText] of Object.entries(replacements || {})) {
            if (typeof sourceText !== 'string' || typeof targetText !== 'string' || !targetText) continue;
            const normalizedSource = normalizeLookupText(sourceText);
            if (!normalizedSource || typeof out[normalizedSource] === 'string') continue;
            out[normalizedSource] = targetText;
        }
        return out;
    }

    function extractObjectLiteralByName(text, objectName) {
        const assignMatch = new RegExp(
            `export\\s+const\\s+${escapeRegExp(objectName)}(?:\\s*:\\s*[^=]+)?\\s*=`,
            'm'
        ).exec(text);

        if (!assignMatch) return null;
        const assignEnd = assignMatch.index + assignMatch[0].length;
        const objectStart = text.indexOf('{', assignEnd);
        if (objectStart === -1) return null;

        let depth = 0;
        let inString = false;
        let stringQuote = '';
        let escaped = false;

        for (let i = objectStart; i < text.length; i++) {
            const char = text[i];

            if (inString) {
                if (escaped) {
                    escaped = false;
                    continue;
                }
                if (char === '\\') {
                    escaped = true;
                    continue;
                }
                if (char === stringQuote) {
                    inString = false;
                    stringQuote = '';
                }
                continue;
            }

            if (char === '"' || char === "'") {
                inString = true;
                stringQuote = char;
                continue;
            }

            if (char === '{') {
                depth++;
                continue;
            }

            if (char === '}') {
                depth--;
                if (depth === 0) {
                    return text.slice(objectStart, i + 1);
                }
            }
        }

        return null;
    }

    function parseObjectFromText(text) {
        function quoteUnquotedObjectKeys(literal) {
            if (typeof literal !== 'string' || !literal) return literal;

            let out = '';
            let i = 0;
            let inString = false;
            let stringQuote = '';
            let escaped = false;
            let expectingKey = false;

            while (i < literal.length) {
                const char = literal[i];

                if (inString) {
                    out += char;
                    if (escaped) {
                        escaped = false;
                    } else if (char === '\\') {
                        escaped = true;
                    } else if (char === stringQuote) {
                        inString = false;
                        stringQuote = '';
                    }
                    i++;
                    continue;
                }

                if (char === '"' || char === "'") {
                    inString = true;
                    stringQuote = char;
                    out += char;
                    i++;
                    continue;
                }

                if (char === '{' || char === ',') {
                    expectingKey = true;
                    out += char;
                    i++;
                    continue;
                }

                if (expectingKey) {
                    if (/\s/.test(char)) {
                        out += char;
                        i++;
                        continue;
                    }

                    if (char === '"') {
                        expectingKey = false;
                        out += char;
                        i++;
                        continue;
                    }

                    if (/[A-Za-z_$]/.test(char)) {
                        let j = i + 1;
                        while (j < literal.length && /[A-Za-z0-9_$]/.test(literal[j])) {
                            j++;
                        }

                        let k = j;
                        while (k < literal.length && /\s/.test(literal[k])) {
                            k++;
                        }

                        if (literal[k] === ':') {
                            const key = literal.slice(i, j);
                            out += `"${key}"`;
                            i = j;
                            expectingKey = false;
                            continue;
                        }
                    }

                    expectingKey = false;
                }

                out += char;
                i++;
            }

            return out;
        }

        function parseObjectLiteral(literal) {
            if (!literal) return null;
            const normalized = literal.replace(/,\s*([}\]])/g, '$1');

            try {
                return JSON.parse(normalized);
            } catch {
                const quotedKeys = quoteUnquotedObjectKeys(normalized);
                return JSON.parse(quotedKeys);
            }
        }

        const commonRulesLiteral = extractObjectLiteralByName(text, 'commonRules');
        const commonSpellsLiteral = extractObjectLiteralByName(text, 'commonSpells');

        if (commonRulesLiteral || commonSpellsLiteral) {
            const commonRules = parseObjectLiteral(commonRulesLiteral);
            const commonSpells = parseObjectLiteral(commonSpellsLiteral);

            if (commonRules && commonSpells) {
                return { commonRules, commonSpells };
            }

            if (commonRules) return commonRules;
            if (commonSpells) return commonSpells;
        }

        const objectLiteral = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
        if (!objectLiteral || objectLiteral === text) {
            throw new Error('Impossible de trouver un objet dans la source distante.');
        }

        return parseObjectLiteral(objectLiteral);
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

    function unwrapKeyTags(text, resolveKeyword) {
        if (typeof text !== 'string' || !text) return text;
        let output = text;
        const keyTagPattern = /<\s*key\s*>([^<>]*)<\s*\/\s*key\s*>/gi;

        for (let i = 0; i < 20; i++) {
            let replaced = false;
            output = output.replace(keyTagPattern, (_, rawKeyword) => {
                replaced = true;
                const keyword = String(rawKeyword || '').trim();
                if (!keyword) return '';
                if (typeof resolveKeyword === 'function') {
                    const resolved = resolveKeyword(keyword);
                    return typeof resolved === 'string' && resolved ? resolved : keyword;
                }
                return keyword;
            });

            if (!replaced) break;
        }

        return output
            .replace(/<\s*\/?\s*key\s*>/gi, '')
            .trim();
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
        const explicitRules = raw?.commonRules;
        const explicitSpells = raw?.commonSpells;

        if (hasEntries(explicitRules?.[sourceLang]) || hasEntries(explicitSpells?.[sourceLang])) {
            const targetLang = hasEntries(explicitRules?.[sourceLang])
                ? pickTargetLanguage(explicitRules)
                : pickTargetLanguage(explicitSpells);

            const sourceRules = {
                ...(explicitRules?.[sourceLang] || {}),
                ...(explicitSpells?.[sourceLang] || {})
            };
            const targetRules = {
                ...(explicitRules?.[targetLang] || {}),
                ...(explicitSpells?.[targetLang] || {})
            };
            const activeSystem = getActiveSystemFromUrl();
            const words = {};
            const descriptions = {};
            const sourceTitleToRuleKey = {};
            const sourceRuleTitlesByKey = {};

            for (const ruleKey of Object.keys(sourceRules)) {
                const sourceEntry = sourceRules[ruleKey];
                if (!sourceEntry) continue;
                const sourceTitle = unwrapKeyTags(sourceEntry.title);
                if (typeof sourceTitle === 'string' && sourceTitle) {
                    sourceTitleToRuleKey[sourceTitle] = ruleKey;
                    sourceRuleTitlesByKey[ruleKey] = sourceTitle;
                }
            }

            for (const ruleKey of Object.keys(sourceRules)) {
                const sourceEntry = sourceRules[ruleKey];
                const targetEntry = targetRules[ruleKey];
                if (!sourceEntry || !targetEntry) continue;

                const resolveSourceKeyword = (keyword) => {
                    if (sourceRuleTitlesByKey[keyword]) return sourceRuleTitlesByKey[keyword];
                    const byTitleKey = sourceTitleToRuleKey[keyword];
                    return byTitleKey ? sourceRuleTitlesByKey[byTitleKey] || keyword : keyword;
                };

                const resolveTargetKeyword = (keyword) => {
                    if (targetRules[keyword]?.title) return unwrapKeyTags(targetRules[keyword].title);
                    const byTitleKey = sourceTitleToRuleKey[keyword];
                    if (byTitleKey && targetRules[byTitleKey]?.title) {
                        return unwrapKeyTags(targetRules[byTitleKey].title);
                    }
                    return words[keyword] || keyword;
                };

                const normalizedSourceTitle = unwrapKeyTags(sourceEntry.title, resolveSourceKeyword);
                const normalizedTargetTitle = unwrapKeyTags(targetEntry.title, resolveTargetKeyword);

                if (
                    typeof normalizedSourceTitle === 'string' &&
                    normalizedSourceTitle &&
                    typeof normalizedTargetTitle === 'string' &&
                    normalizedTargetTitle
                ) {
                    words[normalizedSourceTitle] = normalizedTargetTitle;
                }

                const sourceDesc = Array.isArray(sourceEntry.description) ? sourceEntry.description : [];
                const targetDesc = Array.isArray(targetEntry.description) ? targetEntry.description : [];
                const targetBySystem = {};
                const targetRawBySystem = {};

                for (const entry of targetDesc) {
                    if (entry && typeof entry.system === 'string' && typeof entry.text === 'string') {
                        targetRawBySystem[entry.system] = entry.text;
                        targetBySystem[entry.system] = unwrapKeyTags(entry.text, resolveTargetKeyword);
                    }
                }

                const activeSystemText =
                    activeSystem && typeof targetBySystem[activeSystem] === 'string' && targetBySystem[activeSystem]
                        ? targetBySystem[activeSystem]
                        : null;
                const activeSystemRawText =
                    activeSystem && typeof targetRawBySystem[activeSystem] === 'string' && targetRawBySystem[activeSystem]
                        ? targetRawBySystem[activeSystem]
                        : null;

                if (activeSystemText) {
                    for (const sourceDescEntry of sourceDesc) {
                        if (sourceDescEntry && typeof sourceDescEntry.text === 'string' && sourceDescEntry.text) {
                            const sourceText = unwrapKeyTags(sourceDescEntry.text, resolveSourceKeyword);
                            if (sourceText) {
                                descriptions[sourceText] = activeSystemText;
                            }

                            if (activeSystemRawText) {
                                addDescriptionChunkMappings(descriptions, sourceDescEntry.text, activeSystemRawText);
                            }
                        }
                    }
                    continue;
                }

                for (let i = 0; i < sourceDesc.length; i++) {
                    const sourceDescEntry = sourceDesc[i];
                    if (!sourceDescEntry || typeof sourceDescEntry.text !== 'string' || !sourceDescEntry.text) {
                        continue;
                    }

                    const sourceText = unwrapKeyTags(sourceDescEntry.text, resolveSourceKeyword);
                    if (!sourceText) continue;

                    const bySystem =
                        typeof sourceDescEntry.system === 'string'
                            ? targetBySystem[sourceDescEntry.system]
                            : undefined;
                    const bySystemRaw =
                        typeof sourceDescEntry.system === 'string'
                            ? targetRawBySystem[sourceDescEntry.system]
                            : undefined;

                    const fallbackByIndex = unwrapKeyTags(targetDesc[i]?.text, resolveTargetKeyword);
                    const fallbackRawByIndex = targetDesc[i]?.text;
                    const translatedText =
                        typeof bySystem === 'string' && bySystem
                            ? bySystem
                            : typeof fallbackByIndex === 'string' && fallbackByIndex
                                ? fallbackByIndex
                                : null;
                    const translatedRawText =
                        typeof bySystemRaw === 'string' && bySystemRaw
                            ? bySystemRaw
                            : typeof fallbackRawByIndex === 'string' && fallbackRawByIndex
                                ? fallbackRawByIndex
                                : null;

                    if (translatedText) {
                        descriptions[sourceText] = translatedText;

                        const strippedSourceText = stripKeySegments(sourceDescEntry.text);
                        if (strippedSourceText && !descriptions[strippedSourceText]) {
                            descriptions[strippedSourceText] = translatedText;
                        }

                        if (translatedRawText) {
                            addDescriptionChunkMappings(descriptions, sourceDescEntry.text, translatedRawText);
                        }
                    }
                }
            }

            if (hasEntries(words) || hasEntries(descriptions)) {
                return { words, descriptions };
            }
        }

        if (hasEntries(raw?.[sourceLang])) {
            const targetLang = pickTargetLanguage(raw);
            const sourceRules = raw[sourceLang] || {};
            const targetRules = raw[targetLang] || {};
            const activeSystem = getActiveSystemFromUrl();
            const words = {};
            const descriptions = {};
            const sourceTitleToRuleKey = {};
            const sourceRuleTitlesByKey = {};

            for (const ruleKey of Object.keys(sourceRules)) {
                const sourceEntry = sourceRules[ruleKey];
                if (!sourceEntry) continue;
                const sourceTitle = unwrapKeyTags(sourceEntry.title);
                if (typeof sourceTitle === 'string' && sourceTitle) {
                    sourceTitleToRuleKey[sourceTitle] = ruleKey;
                    sourceRuleTitlesByKey[ruleKey] = sourceTitle;
                }
            }

            for (const ruleKey of Object.keys(sourceRules)) {
                const sourceEntry = sourceRules[ruleKey];
                const targetEntry = targetRules[ruleKey];
                if (!sourceEntry || !targetEntry) continue;

                const resolveSourceKeyword = (keyword) => {
                    if (sourceRuleTitlesByKey[keyword]) return sourceRuleTitlesByKey[keyword];
                    const byTitleKey = sourceTitleToRuleKey[keyword];
                    return byTitleKey ? sourceRuleTitlesByKey[byTitleKey] || keyword : keyword;
                };

                const resolveTargetKeyword = (keyword) => {
                    if (targetRules[keyword]?.title) return unwrapKeyTags(targetRules[keyword].title);
                    const byTitleKey = sourceTitleToRuleKey[keyword];
                    if (byTitleKey && targetRules[byTitleKey]?.title) {
                        return unwrapKeyTags(targetRules[byTitleKey].title);
                    }
                    return words[keyword] || keyword;
                };

                const normalizedSourceTitle = unwrapKeyTags(sourceEntry.title, resolveSourceKeyword);
                const normalizedTargetTitle = unwrapKeyTags(targetEntry.title, resolveTargetKeyword);

                if (
                    typeof normalizedSourceTitle === 'string' &&
                    normalizedSourceTitle &&
                    typeof normalizedTargetTitle === 'string' &&
                    normalizedTargetTitle
                ) {
                    words[normalizedSourceTitle] = normalizedTargetTitle;
                }

                const sourceDesc = Array.isArray(sourceEntry.description) ? sourceEntry.description : [];
                const targetDesc = Array.isArray(targetEntry.description) ? targetEntry.description : [];
                const targetBySystem = {};
                const targetRawBySystem = {};

                for (const entry of targetDesc) {
                    if (entry && typeof entry.system === 'string' && typeof entry.text === 'string') {
                        targetRawBySystem[entry.system] = entry.text;
                        targetBySystem[entry.system] = unwrapKeyTags(entry.text, resolveTargetKeyword);
                    }
                }

                const activeSystemText =
                    activeSystem && typeof targetBySystem[activeSystem] === 'string' && targetBySystem[activeSystem]
                        ? targetBySystem[activeSystem]
                        : null;
                const activeSystemRawText =
                    activeSystem && typeof targetRawBySystem[activeSystem] === 'string' && targetRawBySystem[activeSystem]
                        ? targetRawBySystem[activeSystem]
                        : null;

                if (activeSystemText) {
                    for (const sourceDescEntry of sourceDesc) {
                        if (sourceDescEntry && typeof sourceDescEntry.text === 'string' && sourceDescEntry.text) {
                            const sourceText = unwrapKeyTags(sourceDescEntry.text, resolveSourceKeyword);
                            if (sourceText) {
                                descriptions[sourceText] = activeSystemText;
                            }

                            if (activeSystemRawText) {
                                addDescriptionChunkMappings(descriptions, sourceDescEntry.text, activeSystemRawText);
                            }
                        }
                    }
                    continue;
                }

                for (let i = 0; i < sourceDesc.length; i++) {
                    const sourceDescEntry = sourceDesc[i];
                    if (!sourceDescEntry || typeof sourceDescEntry.text !== 'string' || !sourceDescEntry.text) {
                        continue;
                    }

                    const sourceText = unwrapKeyTags(sourceDescEntry.text, resolveSourceKeyword);
                    if (!sourceText) continue;

                    const bySystem =
                        typeof sourceDescEntry.system === 'string'
                            ? targetBySystem[sourceDescEntry.system]
                            : undefined;
                    const bySystemRaw =
                        typeof sourceDescEntry.system === 'string'
                            ? targetRawBySystem[sourceDescEntry.system]
                            : undefined;

                    const fallbackByIndex = unwrapKeyTags(targetDesc[i]?.text, resolveTargetKeyword);
                    const fallbackRawByIndex = targetDesc[i]?.text;
                    const translatedText =
                        typeof bySystem === 'string' && bySystem
                            ? bySystem
                            : typeof fallbackByIndex === 'string' && fallbackByIndex
                                ? fallbackByIndex
                                : null;
                    const translatedRawText =
                        typeof bySystemRaw === 'string' && bySystemRaw
                            ? bySystemRaw
                            : typeof fallbackRawByIndex === 'string' && fallbackRawByIndex
                                ? fallbackRawByIndex
                                : null;

                    if (translatedText) {
                        descriptions[sourceText] = translatedText;

                        const strippedSourceText = stripKeySegments(sourceDescEntry.text);
                        if (strippedSourceText && !descriptions[strippedSourceText]) {
                            descriptions[strippedSourceText] = translatedText;
                        }

                        if (translatedRawText) {
                            addDescriptionChunkMappings(descriptions, sourceDescEntry.text, translatedRawText);
                        }
                    }
                }
            }

            if (hasEntries(words) || hasEntries(descriptions)) {
                return { words, descriptions };
            }
        }

        if (raw?.words && raw?.descriptions) {
            return {
                words: Object.fromEntries(
                    Object.entries(raw.words).map(([sourceText, targetText]) => [
                        unwrapKeyTags(sourceText),
                        unwrapKeyTags(targetText)
                    ]).filter(([sourceText, targetText]) => sourceText && targetText)
                ),
                descriptions: Object.fromEntries(
                    Object.entries(raw.descriptions).map(([sourceText, targetText]) => [
                        unwrapKeyTags(sourceText),
                        unwrapKeyTags(targetText)
                    ]).filter(([sourceText, targetText]) => sourceText && targetText)
                )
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

                const normalizedSourceText = unwrapKeyTags(sourceText);
                const normalizedTargetText = unwrapKeyTags(targetText);
                if (!normalizedSourceText || !normalizedTargetText) continue;

                if (key.endsWith('-desc')) {
                    descriptions[normalizedSourceText] = normalizedTargetText;
                } else {
                    words[normalizedSourceText] = normalizedTargetText;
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

    loadEnabledState()
        .then((isEnabledValue) => {
            enabled = isEnabledValue;
            if (!enabled) return null;
            return fetch(jsonUrl)
                .then(response => response.text())
                .then(text => parseDictionaryPayload(text))
                .then(raw => normalizeReplacements(raw))
                .then(replacements => {
                    const descriptionReplacements = replacements.descriptions || {};
                    const wordReplacements = replacements.words || {};
                    const descriptionTemplateMatchers = buildTemplateMatchers(descriptionReplacements);
                    const wordTemplateMatchers = buildTemplateMatchers(wordReplacements);
                    const descriptionNormalizedReplacements = buildNormalizedReplacementMap(descriptionReplacements);

                    traverseAndReplace(
                        document.body,
                        descriptionReplacements,
                        descriptionTemplateMatchers,
                        descriptionNormalizedReplacements,
                        wordReplacements,
                        wordTemplateMatchers
                    );

                    const observer = new MutationObserver((mutations) => {
                        for (const mutation of mutations) {
                            if (mutation.type === 'childList') {
                                for (const node of mutation.addedNodes) {
                                    if (node.nodeType === Node.ELEMENT_NODE) {
                                        traverseAndReplace(
                                            node,
                                            descriptionReplacements,
                                            descriptionTemplateMatchers,
                                            descriptionNormalizedReplacements,
                                            wordReplacements,
                                            wordTemplateMatchers
                                        );
                                    }
                                }
                            } else if (mutation.type === 'characterData') {
                                processTextNode(
                                    mutation.target,
                                    descriptionReplacements,
                                    descriptionTemplateMatchers,
                                    descriptionNormalizedReplacements,
                                    wordReplacements,
                                    wordTemplateMatchers
                                );
                            }
                        }
                    });

                    observer.observe(document.body, {
                        childList: true,
                        subtree: true,
                        characterData: true
                    });
                });
        })
        .catch(error => {
            console.error('Erreur pendant le chargement du dictionnaire:', error);
        });
})();
