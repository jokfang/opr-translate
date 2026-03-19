(function() {
    'use strict';

    const jsonUrl = 'https://raw.githubusercontent.com/jokfang/Johammer.github.io/refs/heads/main/public/locales/rules/common-rules.dictionary.ts';
    const sourceLang = 'en';
    const preferredTargetLangs = ['pl', 'fr'];
    const debugFracas = false;
    let enabled = true;
    let lastHoveredRuleTitle = '';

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

    function logFracas(label, payload) {
        if (!debugFracas) return;
        try {
            console.log(`[opr-fracas] ${label}`, payload);
        } catch {
            // Ignore logging failures.
        }
    }

    function describeNodeForLog(node) {
        if (!node) return null;
        if (node.nodeType === Node.TEXT_NODE) {
            return {
                type: 'text',
                text: normalizeLookupText(node.nodeValue || '')
            };
        }
        if (!(node instanceof Element)) {
            return {
                type: `node-${node.nodeType || 'unknown'}`
            };
        }

        return {
            type: node.tagName,
            id: node.id || '',
            className: node.className || '',
            role: node.getAttribute('role') || '',
            ariaLabelledBy: node.getAttribute('aria-labelledby') || '',
            text: normalizeLookupText(node.textContent || '').slice(0, 200)
        };
    }

    function shouldLogFracasText(text) {
        if (!debugFracas || typeof text !== 'string') return false;
        const v = text.toLowerCase();
        return (
            v.includes('smash') ||
            v.includes('fracas')
        );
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

    function replaceKeyTags(text, resolveKeyword, preserveTags = false) {
        if (typeof text !== 'string' || !text) return text;
        let output = text;
        const keyTagPattern = /<\s*key\s*>([^<>]*)<\s*\/\s*key\s*>/gi;

        for (let i = 0; i < 20; i++) {
            let replaced = false;
            output = output.replace(keyTagPattern, (_, rawKeyword) => {
                replaced = true;
                const keyword = String(rawKeyword || '').trim();
                if (!keyword) return preserveTags ? '<key></key>' : '';
                const resolved = typeof resolveKeyword === 'function' ? resolveKeyword(keyword) : keyword;
                const finalKeyword = typeof resolved === 'string' && resolved ? resolved : keyword;
                return preserveTags ? `<key>${finalKeyword}</key>` : finalKeyword;
            });

            if (!replaced) break;
        }

        return preserveTags ? output : output.replace(/<\s*\/?\s*key\s*>/gi, '');
    }

    function parseKeyedTemplate(text) {
        if (typeof text !== 'string' || !text) return null;
        const segments = [];
        const keyTagPattern = /<\s*key\s*>([^<>]*)<\s*\/\s*key\s*>/gi;
        let lastIndex = 0;
        let match;

        while ((match = keyTagPattern.exec(text)) !== null) {
            if (match.index > lastIndex) {
                segments.push({ type: 'text', value: text.slice(lastIndex, match.index) });
            }
            segments.push({ type: 'key', value: String(match[1] || '').trim() });
            lastIndex = match.index + match[0].length;
        }

        if (lastIndex < text.length) {
            segments.push({ type: 'text', value: text.slice(lastIndex) });
        }

        return segments.length > 0 ? segments : [{ type: 'text', value: text }];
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

    function extractRuleTitleFromContainer(container) {
        let current = container;

        for (let depth = 0; depth < 4 && current; depth++) {
            const parent = current.parentElement;
            if (!parent || !parent.children) {
                current = parent;
                continue;
            }

            const siblings = Array.from(parent.children);
            const index = siblings.indexOf(current);
            if (index > 0) {
                for (let i = index - 1; i >= 0; i--) {
                    const sibling = siblings[i];
                    const text = String(sibling?.textContent || '').trim();
                    if (!text) continue;

                    const normalized = text.replace(/\s*:\s*$/, '').trim();
                    if (normalized) return normalized;
                }
            }

            current = parent;
        }

        return '';
    }

    function getDescriptionTemplateContainers(root) {
        if (!(root instanceof HTMLElement)) return [];

        const containers = [];
        const seen = new Set();
        const add = (element) => {
            if (!(element instanceof HTMLElement)) return;
            if (!element.querySelector('span.rule-list-item')) return;
            if (seen.has(element)) return;
            seen.add(element);
            containers.push(element);
        };

        if (root.matches('.MuiTypography-root')) {
            add(root);
        }

        for (const element of root.querySelectorAll('.MuiTypography-root')) {
            add(element);
        }

        return containers;
    }

    function buildTemplateFragment(container, template) {
        const segments = parseKeyedTemplate(template);
        if (!Array.isArray(segments) || segments.length === 0) return null;

        const fragment = document.createDocumentFragment();
        const keySpans = Array.from(container.querySelectorAll('span.rule-list-item'));
        const availableKeySpans = [...keySpans];
        const fallbackKeyTemplate = keySpans[0] || null;
        const textSpanTemplate = Array.from(container.children || []).find((child) => {
            return child instanceof HTMLElement && !child.classList.contains('rule-list-item');
        });

        for (const segment of segments) {
            if (segment.type === 'text') {
                if (!segment.value) continue;
                if (textSpanTemplate instanceof HTMLElement) {
                    const textSpan = textSpanTemplate.cloneNode(false);
                    textSpan.textContent = segment.value;
                    fragment.appendChild(textSpan);
                } else {
                    fragment.appendChild(document.createTextNode(segment.value));
                }
                continue;
            }

            const keySpanIndex = availableKeySpans.findIndex((span) => {
                return String(span.textContent || '').trim() === segment.value;
            });

            const keySpan = keySpanIndex >= 0
                ? availableKeySpans.splice(keySpanIndex, 1)[0]
                : fallbackKeyTemplate instanceof HTMLElement
                    ? fallbackKeyTemplate.cloneNode(false)
                    : document.createElement('span');

            if (!keySpan.classList.contains('rule-list-item')) {
                keySpan.className = `${keySpan.className ? `${keySpan.className} ` : ''}rule-list-item`.trim();
            }
            keySpan.textContent = segment.value;
            fragment.appendChild(keySpan);
        }

        return fragment;
    }

    function applyRuleDescriptionTemplates(root, descriptionTemplatesByTitle, forcedTitle = '') {
        if (!(root instanceof HTMLElement) || !descriptionTemplatesByTitle) return;
        const containers = getDescriptionTemplateContainers(root);
        const watch = shouldLogFracasText(forcedTitle);

        if (watch) {
            logFracas('template-block-scan', {
                forcedTitle,
                containers: containers.length,
                hasTemplate: typeof descriptionTemplatesByTitle[normalizeLookupText(forcedTitle)] === 'string'
            });
        }

        for (const container of containers) {
            const keySpans = container.querySelectorAll('span.rule-list-item');
            if (!keySpans.length) continue;

            const title = forcedTitle || extractRuleTitleFromContainer(container);
            const normalizedTitle = normalizeLookupText(title);
            if (!normalizedTitle) continue;

            const template = descriptionTemplatesByTitle[normalizedTitle];
            if (typeof template !== 'string' || !template) continue;

            const expectedText = normalizeLookupText(unwrapKeyTags(template));
            const currentText = normalizeLookupText(container.textContent || '');
            if (watch) {
                logFracas('template-block-match', {
                    normalizedTitle,
                    currentText,
                    expectedText
                });
            }
            if (expectedText && currentText === expectedText) continue;

            const fragment = buildTemplateFragment(container, template);
            if (!fragment) continue;

            container.textContent = '';
            container.appendChild(fragment);
            if (watch) {
                logFracas('template-block-applied', { normalizedTitle });
            }
        }
    }

    function buildInlineTooltipDescriptionFragment(paragraph, title, template) {
        const segments = parseKeyedTemplate(template);
        if (!Array.isArray(segments) || !segments.length) return null;

        const fragment = document.createDocumentFragment();
        fragment.appendChild(document.createTextNode(`${title}: `));

        const keyTemplate = paragraph.querySelector('span');
        for (const segment of segments) {
            if (segment.type === 'text') {
                if (segment.value) {
                    fragment.appendChild(document.createTextNode(segment.value));
                }
                continue;
            }

            const keyNode = keyTemplate instanceof HTMLElement
                ? keyTemplate.cloneNode(false)
                : document.createElement('span');
            keyNode.textContent = segment.value;
            if (!(keyTemplate instanceof HTMLElement)) {
                keyNode.style.fontStyle = 'italic';
            }
            fragment.appendChild(keyNode);
        }

        return fragment;
    }

    function applyInlineTooltipDescriptions(root, descriptionTemplatesByTitle, forcedTitle = '') {
        if (!(root instanceof HTMLElement) || !descriptionTemplatesByTitle || !forcedTitle) return;

        const normalizedTitle = normalizeLookupText(forcedTitle);
        if (!normalizedTitle) return;

        const template = descriptionTemplatesByTitle[normalizedTitle];
        const watch = shouldLogFracasText(forcedTitle);
        if (watch) {
            logFracas('tooltip-inline-scan', {
                forcedTitle,
                normalizedTitle,
                hasTemplate: typeof template === 'string' && !!template,
                rootTag: root.tagName,
                rootClass: root.className || ''
            });
        }
        if (typeof template !== 'string' || !template) return;

        const paragraphs = [];
        if (root.matches('p.MuiTypography-root.MuiTypography-body2')) {
            paragraphs.push(root);
        }
        for (const paragraph of root.querySelectorAll('p.MuiTypography-root.MuiTypography-body2')) {
            paragraphs.push(paragraph);
        }
        if (watch) {
            logFracas('tooltip-inline-paragraphs', {
                forcedTitle,
                count: paragraphs.length,
                texts: paragraphs.map((paragraph) => normalizeLookupText(paragraph.textContent || ''))
            });
        }

        const expectedText = normalizeLookupText(`${forcedTitle}: ${unwrapKeyTags(template)}`);
        for (const paragraph of paragraphs) {
            const currentText = normalizeLookupText(paragraph.textContent || '');
            const startsWithTitle = currentText.startsWith(`${normalizedTitle}:`);
            if (watch) {
                logFracas('tooltip-inline-check', {
                    forcedTitle,
                    currentText,
                    startsWithTitle,
                    expectedText
                });
            }
            if (!startsWithTitle) continue;
            if (expectedText && currentText === expectedText) {
                if (watch) {
                    logFracas('tooltip-inline-skip-same', { forcedTitle, currentText });
                }
                continue;
            }

            const fragment = buildInlineTooltipDescriptionFragment(paragraph, forcedTitle, template);
            if (!fragment) {
                if (watch) {
                    logFracas('tooltip-inline-no-fragment', { forcedTitle });
                }
                continue;
            }

            paragraph.textContent = '';
            paragraph.appendChild(fragment);
            if (watch) {
                logFracas('tooltip-inline-applied', {
                    forcedTitle,
                    resultText: normalizeLookupText(paragraph.textContent || '')
                });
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
        const watch = shouldLogFracasText(text);
        if (watch) {
            logFracas('node-in', { text });
        }
        const descriptionFirst = tryReplaceText(text, descriptionReplacements, descriptionTemplateMatchers, true);
        if (typeof descriptionFirst === 'string' && descriptionFirst !== text) {
            node.nodeValue = descriptionFirst;
            if (watch) {
                logFracas('node-out-description', { from: text, to: descriptionFirst });
            }
            return;
        }

        const normalizedDescription = tryNormalizedExactReplace(text, descriptionNormalizedReplacements);
        if (typeof normalizedDescription === 'string' && normalizedDescription !== text) {
            node.nodeValue = normalizedDescription;
            if (watch) {
                logFracas('node-out-description-normalized', { from: text, to: normalizedDescription });
            }
            return;
        }

        const wordFallback = tryReplaceText(text, wordReplacements, wordTemplateMatchers, true);
        if (typeof wordFallback === 'string' && wordFallback !== text) {
            node.nodeValue = wordFallback;
            if (watch) {
                logFracas('node-out-word', { from: text, to: wordFallback });
            }
            return;
        }

        if (watch) {
            const normalized = normalizeLookupText(text);
            logFracas('node-no-match', {
                text,
                normalized,
                hasExactDescription: typeof descriptionReplacements[text] === 'string',
                hasNormalizedDescription: typeof descriptionNormalizedReplacements[normalized] === 'string',
                hasExactWord: typeof wordReplacements[text] === 'string'
            });
        }
    }

    function traverseAndReplace(
        element,
        descriptionReplacements,
        descriptionTemplateMatchers,
        descriptionNormalizedReplacements,
        descriptionTemplatesByTitle,
        wordReplacements,
        wordTemplateMatchers,
        forcedTitle = ''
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

        applyRuleDescriptionTemplates(element, descriptionTemplatesByTitle, forcedTitle);
        applyInlineTooltipDescriptions(element, descriptionTemplatesByTitle, forcedTitle);
    }

    function translateTooltipFromTrigger(
        trigger,
        descriptionReplacements,
        descriptionTemplateMatchers,
        descriptionNormalizedReplacements,
        descriptionTemplatesByTitle,
        wordReplacements,
        wordTemplateMatchers
    ) {
        if (!(trigger instanceof HTMLElement)) return;

        const labelledBy = String(trigger.getAttribute('aria-labelledby') || '').trim();
        if (!labelledBy) return;

        const forcedTitle = normalizeLookupText(trigger.textContent || '');
        if (!forcedTitle) return;
        const normalizedTitle = normalizeLookupText(forcedTitle);
        if (shouldLogFracasText(forcedTitle)) {
            logFracas('tooltip-trigger-translate', {
                forcedTitle,
                labelledBy,
                hasTemplate: typeof descriptionTemplatesByTitle[normalizedTitle] === 'string',
                template: descriptionTemplatesByTitle[normalizedTitle] || null
            });
        }

        const ids = labelledBy.split(/\s+/).filter(Boolean);
        for (const id of ids) {
            const tooltip = document.getElementById(id);
            if (!(tooltip instanceof HTMLElement)) {
                logFracas('tooltip-target-missing', { id, forcedTitle });
                continue;
            }

            logFracas('tooltip-target-found', {
                id,
                forcedTitle,
                text: normalizeLookupText(tooltip.textContent || ''),
                html: tooltip.innerHTML
            });

            traverseAndReplace(
                tooltip,
                descriptionReplacements,
                descriptionTemplateMatchers,
                descriptionNormalizedReplacements,
                descriptionTemplatesByTitle,
                wordReplacements,
                wordTemplateMatchers,
                forcedTitle
            );
        }
    }

    function translateTooltipElement(
        tooltip,
        forcedTitle,
        descriptionReplacements,
        descriptionTemplateMatchers,
        descriptionNormalizedReplacements,
        descriptionTemplatesByTitle,
        wordReplacements,
        wordTemplateMatchers
    ) {
        if (!(tooltip instanceof HTMLElement) || !forcedTitle) return;

        if (shouldLogFracasText(forcedTitle) || shouldLogFracasText(tooltip.textContent || '')) {
            logFracas('tooltip-element-translate', {
                forcedTitle,
                text: normalizeLookupText(tooltip.textContent || ''),
                html: tooltip.innerHTML
            });
        }

        traverseAndReplace(
            tooltip,
            descriptionReplacements,
            descriptionTemplateMatchers,
            descriptionNormalizedReplacements,
            descriptionTemplatesByTitle,
            wordReplacements,
            wordTemplateMatchers,
            forcedTitle
        );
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
            logFracas('target-language-explicit', { targetLang, activeSystem: getActiveSystemFromUrl() });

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
            const descriptionTemplatesByTitle = {};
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
                if (ruleKey === 'Smash') {
                    logFracas('smash-dictionary-entry-explicit', {
                        ruleKey,
                        normalizedSourceTitle,
                        normalizedTargetTitle,
                        sourceDesc: sourceDesc.map(d => ({ system: d?.system, text: unwrapKeyTags(d?.text, resolveSourceKeyword) })),
                        targetDesc: targetDesc.map(d => ({ system: d?.system, text: unwrapKeyTags(d?.text, resolveTargetKeyword) })),
                        activeSystem,
                        activeSystemText
                    });
                }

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
                    if (activeSystemRawText) {
                        if (normalizedSourceTitle) {
                            const key = normalizeLookupText(normalizedSourceTitle);
                            if (!descriptionTemplatesByTitle[key]) {
                                descriptionTemplatesByTitle[key] = replaceKeyTags(activeSystemRawText, resolveTargetKeyword, true);
                            }
                        }
                        if (normalizedTargetTitle) {
                            const key = normalizeLookupText(normalizedTargetTitle);
                            if (!descriptionTemplatesByTitle[key]) {
                                descriptionTemplatesByTitle[key] = replaceKeyTags(activeSystemRawText, resolveTargetKeyword, true);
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
                            if (normalizedSourceTitle) {
                                const key = normalizeLookupText(normalizedSourceTitle);
                                if (!descriptionTemplatesByTitle[key]) {
                                    descriptionTemplatesByTitle[key] = replaceKeyTags(translatedRawText, resolveTargetKeyword, true);
                                }
                            }
                            if (normalizedTargetTitle) {
                                const key = normalizeLookupText(normalizedTargetTitle);
                                if (!descriptionTemplatesByTitle[key]) {
                                    descriptionTemplatesByTitle[key] = replaceKeyTags(translatedRawText, resolveTargetKeyword, true);
                                }
                            }
                        }
                    }
                }
            }

            if (hasEntries(words) || hasEntries(descriptions)) {
                logFracas('dictionary-build-explicit', {
                    wordsCount: Object.keys(words).length,
                    descriptionsCount: Object.keys(descriptions).length,
                    smashTitle: words['Smash'],
                    smashDescription: descriptions['Ignores Regeneration, and against units where most models have Defense 5+ to Defense 6+, this weapon gets Blast(+3).'],
                    smashPrefix: descriptions['Ignores Regeneration, and against units where most models have '],
                    smashTemplate: descriptionTemplatesByTitle['Smash'],
                    fracasTemplate: descriptionTemplatesByTitle['Fracas']
                });
                return { words, descriptions, descriptionTemplatesByTitle };
            }
        }

        if (hasEntries(raw?.[sourceLang])) {
            const targetLang = pickTargetLanguage(raw);
            logFracas('target-language-raw', { targetLang, activeSystem: getActiveSystemFromUrl() });
            const sourceRules = raw[sourceLang] || {};
            const targetRules = raw[targetLang] || {};
            const activeSystem = getActiveSystemFromUrl();
            const words = {};
            const descriptions = {};
            const descriptionTemplatesByTitle = {};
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
                if (ruleKey === 'Smash') {
                    logFracas('smash-dictionary-entry-raw', {
                        ruleKey,
                        normalizedSourceTitle,
                        normalizedTargetTitle,
                        sourceDesc: sourceDesc.map(d => ({ system: d?.system, text: unwrapKeyTags(d?.text, resolveSourceKeyword) })),
                        targetDesc: targetDesc.map(d => ({ system: d?.system, text: unwrapKeyTags(d?.text, resolveTargetKeyword) })),
                        activeSystem,
                        activeSystemText
                    });
                }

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
                    if (activeSystemRawText) {
                        if (normalizedSourceTitle) {
                            const key = normalizeLookupText(normalizedSourceTitle);
                            if (!descriptionTemplatesByTitle[key]) {
                                descriptionTemplatesByTitle[key] = replaceKeyTags(activeSystemRawText, resolveTargetKeyword, true);
                            }
                        }
                        if (normalizedTargetTitle) {
                            const key = normalizeLookupText(normalizedTargetTitle);
                            if (!descriptionTemplatesByTitle[key]) {
                                descriptionTemplatesByTitle[key] = replaceKeyTags(activeSystemRawText, resolveTargetKeyword, true);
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
                            if (normalizedSourceTitle) {
                                const key = normalizeLookupText(normalizedSourceTitle);
                                if (!descriptionTemplatesByTitle[key]) {
                                    descriptionTemplatesByTitle[key] = replaceKeyTags(translatedRawText, resolveTargetKeyword, true);
                                }
                            }
                            if (normalizedTargetTitle) {
                                const key = normalizeLookupText(normalizedTargetTitle);
                                if (!descriptionTemplatesByTitle[key]) {
                                    descriptionTemplatesByTitle[key] = replaceKeyTags(translatedRawText, resolveTargetKeyword, true);
                                }
                            }
                        }
                    }
                }
            }

            if (hasEntries(words) || hasEntries(descriptions)) {
                logFracas('dictionary-build-raw', {
                    wordsCount: Object.keys(words).length,
                    descriptionsCount: Object.keys(descriptions).length,
                    smashTitle: words['Smash'],
                    smashDescription: descriptions['Ignores Regeneration, and against units where most models have Defense 5+ to Defense 6+, this weapon gets Blast(+3).'],
                    smashPrefix: descriptions['Ignores Regeneration, and against units where most models have '],
                    smashTemplate: descriptionTemplatesByTitle['Smash'],
                    fracasTemplate: descriptionTemplatesByTitle['Fracas']
                });
                return { words, descriptions, descriptionTemplatesByTitle };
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
            const descriptionTemplatesByTitle = {};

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

            return { words, descriptions, descriptionTemplatesByTitle };
        }

        if (raw?.words && hasEntries(raw.words[sourceLang])) {
            const words = buildPairs(raw.words[sourceLang], raw.words[targetLang] || {});
            const descContainer = raw['nom-desc'] || raw['name-desc'] || raw.descriptions || {};
            const descriptions = hasEntries(descContainer[sourceLang])
                ? buildPairs(descContainer[sourceLang], descContainer[targetLang] || {})
                : {};
            const descriptionTemplatesByTitle = {};

            return { words, descriptions, descriptionTemplatesByTitle };
        }

        return { words: {}, descriptions: {}, descriptionTemplatesByTitle: {} };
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
            logFracas('startup', { enabled, href: window.location.href });
            if (!enabled) return null;
            return fetch(jsonUrl)
                .then(response => response.text())
                .then(text => parseDictionaryPayload(text))
                .then(raw => normalizeReplacements(raw))
                .then(replacements => {
                    const descriptionReplacements = replacements.descriptions || {};
                    const descriptionTemplatesByTitle = replacements.descriptionTemplatesByTitle || {};
                    const wordReplacements = replacements.words || {};
                    const descriptionTemplateMatchers = buildTemplateMatchers(descriptionReplacements);
                    const wordTemplateMatchers = buildTemplateMatchers(wordReplacements);
                    const descriptionNormalizedReplacements = buildNormalizedReplacementMap(descriptionReplacements);

                    traverseAndReplace(
                        document.body,
                        descriptionReplacements,
                        descriptionTemplateMatchers,
                        descriptionNormalizedReplacements,
                        descriptionTemplatesByTitle,
                        wordReplacements,
                        wordTemplateMatchers
                    );

                    logFracas('tooltip-hooks-installed', {
                        bodyReady: !!document.body,
                        hasSmashTemplate: typeof descriptionTemplatesByTitle['Smash'] === 'string',
                        hasFracasTemplate: typeof descriptionTemplatesByTitle['Fracas'] === 'string'
                    });

                    const scheduleTooltipTranslation = (target) => {
                        logFracas('tooltip-event-target', describeNodeForLog(target));
                        const trigger = target instanceof Element
                            ? target.closest('span.rule-list-item[aria-labelledby]')
                            : null;
                        if (!(trigger instanceof HTMLElement)) {
                            if (target instanceof Element) {
                                const nearbyTrigger = target.closest('span.rule-list-item');
                                if (nearbyTrigger instanceof HTMLElement) {
                                    lastHoveredRuleTitle = normalizeLookupText(nearbyTrigger.textContent || '');
                                    if (shouldLogFracasText(nearbyTrigger.textContent || '')) {
                                        logFracas('tooltip-trigger-without-aria', {
                                            ...describeNodeForLog(nearbyTrigger),
                                            lastHoveredRuleTitle
                                        });
                                    }
                                }
                            }
                            return;
                        }

                        lastHoveredRuleTitle = normalizeLookupText(trigger.textContent || '');

                        logFracas('tooltip-trigger', {
                            text: normalizeLookupText(trigger.textContent || ''),
                            labelledBy: trigger.getAttribute('aria-labelledby')
                        });

                        const delays = [0, 25, 75, 150, 300];
                        for (const delay of delays) {
                            setTimeout(() => {
                                translateTooltipFromTrigger(
                                    trigger,
                                    descriptionReplacements,
                                    descriptionTemplateMatchers,
                                    descriptionNormalizedReplacements,
                                    descriptionTemplatesByTitle,
                                    wordReplacements,
                                    wordTemplateMatchers
                                );
                            }, delay);
                        }
                    };

                    document.addEventListener('mouseover', (event) => {
                        if (event.target instanceof Element) {
                            const text = normalizeLookupText(event.target.textContent || '');
                            if (shouldLogFracasText(text) || event.target.closest('span.rule-list-item')) {
                                logFracas('mouseover-captured', describeNodeForLog(event.target));
                            }
                        }
                        scheduleTooltipTranslation(event.target);
                    }, true);

                    document.addEventListener('focusin', (event) => {
                        if (event.target instanceof Element) {
                            const text = normalizeLookupText(event.target.textContent || '');
                            if (shouldLogFracasText(text) || event.target.closest('span.rule-list-item')) {
                                logFracas('focusin-captured', describeNodeForLog(event.target));
                            }
                        }
                        scheduleTooltipTranslation(event.target);
                    }, true);

                    const observer = new MutationObserver((mutations) => {
                        for (const mutation of mutations) {
                            if (mutation.type === 'childList') {
                                for (const node of mutation.addedNodes) {
                                    if (node instanceof Element) {
                                        if (
                                            node.matches('div[role="tooltip"]') ||
                                            node.querySelector('div[role="tooltip"]') ||
                                            shouldLogFracasText(node.textContent || '')
                                        ) {
                                            logFracas('mutation-added-node', describeNodeForLog(node));
                                        }
                                    }
                                    if (node.nodeType === Node.ELEMENT_NODE) {
                                                traverseAndReplace(
                                                    node,
                                                    descriptionReplacements,
                                                    descriptionTemplateMatchers,
                                                    descriptionNormalizedReplacements,
                                                    descriptionTemplatesByTitle,
                                                    wordReplacements,
                                                    wordTemplateMatchers
                                                );

                                                const tooltipNode = node.matches('div[role="tooltip"]')
                                                    ? node
                                                    : node.querySelector('div[role="tooltip"]');
                                                if (
                                                    tooltipNode instanceof HTMLElement &&
                                                    lastHoveredRuleTitle
                                                ) {
                                                    translateTooltipElement(
                                                        tooltipNode,
                                                        lastHoveredRuleTitle,
                                                        descriptionReplacements,
                                                        descriptionTemplateMatchers,
                                                        descriptionNormalizedReplacements,
                                                        descriptionTemplatesByTitle,
                                                        wordReplacements,
                                                        wordTemplateMatchers
                                                    );
                                                }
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
