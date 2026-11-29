importScripts('../config.js', 'platonus.js', 'platonus-result.js');

const {
    CONFIG,
    selectModels,
    getFallbackModels,
    getGenerationConfig
} = globalThis.KSTU_AI_CONFIG;

const GITHUB_API_URL = `https://api.github.com/repos/${CONFIG.GITHUB_REPO}/releases/latest`;
const DEBUG_PREFIX = '[KSTU-AI]';

let cachedPublicKeyPromise = null;
let cachedUserIdPromise = null;
let statsWriteChain = Promise.resolve();

function maskApiKey(key) {
    if (!key) return 'none';
    return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

function describeParts(parts) {
    return {
        total: parts.length,
        text: parts.filter(part => part.text).length,
        images: parts.filter(part => part.inline_data).length,
        textChars: parts.reduce((sum, part) => sum + (part.text?.length || 0), 0)
    };
}

function errorMessage(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    return error.message || String(error);
}

function stringifyErrorDetails(details) {
    try { return JSON.stringify(details); }
    catch (e) { return String(details); }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort('timeout'), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timeoutId);
    }
}

function findBalancedJsonObject(text) {
    let start = -1;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            if (depth === 0) start = i;
            depth++;
        } else if (ch === '}' && depth > 0) {
            depth--;
            if (depth === 0 && start !== -1) {
                return text.slice(start, i + 1);
            }
        }
    }
    return null;
}

function parseJsonObject(rawText) {
    const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```\s*$/, '')
        .trim();

    const candidates = [cleaned];
    const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) candidates.push(fenced[1].trim());
    const balanced = findBalancedJsonObject(cleaned);
    if (balanced && balanced !== cleaned) candidates.push(balanced);

    let lastError = null;
    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return { text: candidate, json: parsed };
            }
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError || new Error('Gemini response did not contain a valid JSON object');
}

function extractGeminiJson(data) {
    const candidate = data?.candidates?.[0];
    if (!candidate) {
        const reason = data?.promptFeedback?.blockReason || 'no candidate';
        throw new Error(`Empty Gemini response: ${reason}`);
    }

    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const resultText = parts
        .filter(part => part && part.thought !== true && typeof part.text === 'string')
        .map(part => part.text)
        .join('')
        .trim();

    if (!resultText) {
        throw new Error(`Empty Gemini response: ${candidate?.finishReason || 'empty content'}`);
    }

    return parseJsonObject(resultText);
}

function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

function importCachePublicKey() {
    if (!cachedPublicKeyPromise) {
        const pem = CONFIG.CACHE_PUBLIC_KEY.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '');
        cachedPublicKeyPromise = crypto.subtle.importKey(
            'spki',
            base64ToArrayBuffer(pem),
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify']
        ).catch(error => {
            cachedPublicKeyPromise = null;
            throw error;
        });
    }
    return cachedPublicKeyPromise;
}

function cacheSignaturePayload(entry) {
    return [
        entry?.key || '',
        JSON.stringify(entry?.correct || []),
        JSON.stringify(entry?.correctTexts || []),
        entry?.reason || '',
        entry?.source || ''
    ].join('|');
}

async function verifyCacheSignature(entry, signature) {
    if (!signature) return false;
    try {
        const key = await importCachePublicKey();
        return await crypto.subtle.verify(
            'RSASSA-PKCS1-v1_5',
            key,
            base64ToArrayBuffer(signature),
            new TextEncoder().encode(cacheSignaturePayload(entry))
        );
    } catch (e) {
        return false;
    }
}

function getUserId() {
    if (!cachedUserIdPromise) {
        cachedUserIdPromise = (async () => {
            const data = await chrome.storage.sync.get(['userId']);
            if (data.userId) return data.userId;
            const randomPart = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `${Math.random().toString(36).substring(2, 11)}-${Date.now()}`;
            const newId = `user-${randomPart}`;
            await chrome.storage.sync.set({ userId: newId });
            return newId;
        })().catch(error => {
            cachedUserIdPromise = null;
            throw error;
        });
    }
    return cachedUserIdPromise;
}

async function migrateApiKeysToLocal() {
    try {
        const [local, sync] = await Promise.all([
            chrome.storage.local.get(['geminiApiKeys']),
            chrome.storage.sync.get(['geminiApiKeys'])
        ]);
        if (Array.isArray(sync.geminiApiKeys) && sync.geminiApiKeys.length) {
            if (!Array.isArray(local.geminiApiKeys) || !local.geminiApiKeys.length) {
                await chrome.storage.local.set({ geminiApiKeys: sync.geminiApiKeys });
            }
            await chrome.storage.sync.remove('geminiApiKeys');
        }
    } catch (e) {
        console.debug(`${DEBUG_PREFIX} Key migration skipped:`, errorMessage(e));
    }
}

function updateStatsStorage(updater) {
    const task = statsWriteChain.then(updater);
    statsWriteChain = task.catch(() => {});
    return task;
}

async function sendLog(type, model, meta = {}) {
    try {
        const userId = await getUserId();
        fetchWithTimeout(CONFIG.STATS_SERVER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                user_id: userId, event_type: type, model: model,
                timestamp: new Date().toISOString(), meta: meta
            })
        }, CONFIG.TIMEOUTS.STATS_MS).catch(() => { });

        if (type === 'solve_success') {
            await updateStatsStorage(async () => {
                const data = await chrome.storage.sync.get(['solvedCount']);
                await chrome.storage.sync.set({ solvedCount: (data.solvedCount || 0) + 1 });
            });
        }
        if (type === 'rate_limit') {
            await updateStatsStorage(async () => {
                const data = await chrome.storage.sync.get(['rateLimitHits']);
                await chrome.storage.sync.set({
                    rateLimitHits: (data.rateLimitHits || 0) + 1,
                    lastRateLimitTime: Date.now()
                });
            });
        }
    } catch (e) { console.debug('Log error:', e); }
}

function compareVersions(v1, v2) {
    const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map(part => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
    });
    const p1 = parse(v1), p2 = parse(v2);
    for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
        const a = p1[i] || 0, b = p2[i] || 0;
        if (a > b) return 1;
        if (a < b) return -1;
    }
    return 0;
}

async function checkForUpdates() {
    const currentVersion = chrome.runtime.getManifest().version;
    try {
        const response = await fetchWithTimeout(GITHUB_API_URL, {
            headers: { 'Accept': 'application/vnd.github.v3+json' }
        }, CONFIG.TIMEOUTS.UPDATE_MS);

        if (response.status === 404) {
            const info = { hasUpdate: false, currentVersion, checkedAt: Date.now() };
            await chrome.storage.local.set({ updateInfo: info });
            return info;
        }
        if (!response.ok) throw new Error(`GitHub API: ${response.status}`);

        const release = await response.json();
        const latestVersion = String(release.tag_name || '').replace(/^v/i, '');
        const info = {
            hasUpdate: compareVersions(latestVersion, currentVersion) > 0,
            latestVersion, currentVersion,
            releaseUrl: release.html_url, releaseName: release.name,
            publishedAt: release.published_at, checkedAt: Date.now()
        };
        await chrome.storage.local.set({ updateInfo: info });
        return info;
    } catch (e) {
        return { hasUpdate: false, currentVersion, error: errorMessage(e), checkedAt: Date.now() };
    }
}

function isInvalidKeyError(status, errorBody) {
    if (status === 401 || status === 403) return true;
    if (status === 400 && /API_KEY_INVALID|API key not valid|API key expired|PERMISSION_DENIED/i.test(errorBody)) {
        return true;
    }
    return false;
}

async function askGeminiViaApi(parts, apiKeys, models, requestId = 'no-id') {
    if (!apiKeys.length) throw new Error('No API keys provided');
    if (!models.length) throw new Error('No models provided');

    const requestBody = {
        contents: [{ parts: parts }],
        generationConfig: getGenerationConfig()
    };

    let lastError = null;
    let rateLimitHit = false;
    let currentKeyIndex = 0;
    const attempts = [];
    const invalidKeys = new Set();

    const stored = await chrome.storage.sync.get(['currentKeyIndex']);
    currentKeyIndex = Number.isInteger(stored.currentKeyIndex) ? stored.currentKeyIndex : 0;

    console.groupCollapsed(`${DEBUG_PREFIX} Gemini request ${requestId}`);
    console.log('Request ID:', requestId);
    console.log('Models queue:', models);
    console.log('Keys count:', apiKeys.length, 'start key index:', currentKeyIndex);
    console.log('Payload summary:', describeParts(parts));
    console.log('Generation config:', requestBody.generationConfig);

    for (const model of models) {
        if (invalidKeys.size >= apiKeys.length) break;

        for (let i = 0; i < apiKeys.length; i++) {
            const keyIndex = (currentKeyIndex + i) % apiKeys.length;
            if (invalidKeys.has(keyIndex)) continue;

            let timeoutId = null;
            try {
                const controller = new AbortController();
                const timeoutMs = CONFIG.MODELS_PRO.includes(model)
                    ? CONFIG.TIMEOUTS.PRO_MS
                    : CONFIG.TIMEOUTS.DEFAULT_MS;
                timeoutId = setTimeout(() => controller.abort('timeout'), timeoutMs);
                const requestUrl = `${CONFIG.API_BASE_URL}${model}:generateContent`;

                console.log('Trying model/key:', {
                    requestId,
                    model,
                    keyIndex,
                    key: maskApiKey(apiKeys[keyIndex]),
                    url: requestUrl,
                    timeoutMs
                });

                const res = await fetch(requestUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-goog-api-key': apiKeys[keyIndex]
                    },
                    body: JSON.stringify(requestBody),
                    signal: controller.signal
                });

                if (res.status === 429 || res.status === 503) {
                    rateLimitHit = true;
                    const errText = await res.text().catch(() => '');
                    lastError = `HTTP ${res.status}: ${errText ? errText.slice(0, 200) : 'rate limit or server unavailable'}`;
                    attempts.push({ model, keyIndex, status: res.status, outcome: 'rate_or_server_limit' });
                    console.warn('Model/key skipped by rate/server limit:', { requestId, model, keyIndex, status: res.status });
                    continue;
                }

                if (!res.ok) {
                    const errText = await res.text().catch(() => '');
                    lastError = `HTTP ${res.status}: ${errText.slice(0, 300)}`;
                    const keyInvalid = isInvalidKeyError(res.status, errText);
                    const outcome = res.status === 404
                        ? 'model_not_found'
                        : keyInvalid
                            ? 'invalid_key'
                            : 'http_error';
                    attempts.push({ model, keyIndex, status: res.status, outcome, error: errText.slice(0, 200) });
                    console.warn('Model/key failed:', { requestId, model, keyIndex, status: res.status, outcome, error: errText.slice(0, 500) });

                    if (keyInvalid) {
                        invalidKeys.add(keyIndex);
                        continue;
                    }
                    if (res.status === 404 || res.status === 400) {
                        // Model unavailable or request payload rejected for this model — try next model directly
                        break;
                    }
                    continue;
                }

                const data = await res.json();
                await chrome.storage.sync.set({ currentKeyIndex: keyIndex });
                let extracted;
                try {
                    extracted = extractGeminiJson(data);
                } catch (parseError) {
                    lastError = parseError;
                    attempts.push({ model, keyIndex, status: res.status, outcome: 'invalid_response', error: errorMessage(parseError) });
                    console.warn('Model returned invalid response:', stringifyErrorDetails({ requestId, model, keyIndex, error: errorMessage(parseError) }));
                    break;
                }
                const { text: resultText, json } = extracted;
                attempts.push({ model, keyIndex, status: res.status, outcome: 'success' });
                console.log('Model answered:', { requestId, model, keyIndex, responseChars: resultText.length, result: json });
                console.groupEnd();
                return { result: json, model: model, keyUsed: keyIndex, attempts };

            } catch (e) {
                lastError = e;
                attempts.push({ model, keyIndex, outcome: 'exception', error: errorMessage(e) });
                console.warn('Model/key exception:', stringifyErrorDetails({ requestId, model, keyIndex, error: errorMessage(e) }));
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
        }
    }

    if (rateLimitHit) {
        sendLog('rate_limit', 'all', { keys_tried: apiKeys.length });
    }

    const finalError = errorMessage(lastError);
    console.error('All models failed:', stringifyErrorDetails({ requestId, lastError: finalError, attempts }));
    console.groupEnd();
    throw new Error(`${finalError || 'All models failed'}; attempts=${stringifyErrorDetails(attempts)}`);
}

async function validateApiKey(key) {
    if (typeof key !== 'string' || !CONFIG.API_KEY_REGEX.test(key)) {
        return { valid: false, status: 'invalid_format' };
    }
    try {
        const res = await fetchWithTimeout(`${CONFIG.API_BASE_URL}${CONFIG.VALIDATION_MODEL}:generateContent`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': key
            },
            body: JSON.stringify({ contents: [{ parts: [{ text: 'Hi' }] }] })
        }, CONFIG.TIMEOUTS.VALIDATION_MS);

        if (res.ok) {
            return { valid: true, status: 'ok', httpStatus: res.status };
        }
        if (res.status === 429) {
            return { valid: true, status: 'rate_limited', httpStatus: 429 };
        }
        if (res.status === 503) {
            return { valid: false, status: 'unavailable', httpStatus: 503 };
        }
        const errText = await res.text().catch(() => '');
        if (isInvalidKeyError(res.status, errText)) {
            return { valid: false, status: 'invalid', httpStatus: res.status };
        }
        return { valid: false, status: 'http_error', httpStatus: res.status, error: errText.slice(0, 150) };
    } catch (e) {
        return { valid: false, status: 'network_error', error: errorMessage(e) };
    }
}

async function serverCacheLookup(key) {
    const res = await fetchWithTimeout(`${CONFIG.CACHE_SERVER_URL}/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
    }, CONFIG.TIMEOUTS.CACHE_MS);
    if (!res.ok) return { hit: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    if (!data.hit) return data;
    if (!await verifyCacheSignature(data.entry, data.signature)) {
        console.warn(`${DEBUG_PREFIX} Cache signature mismatch`, { key });
        return { hit: false, error: 'bad_signature' };
    }
    return data;
}

async function serverCacheStore(payload) {
    const res = await fetchWithTimeout(`${CONFIG.CACHE_SERVER_URL}/store`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    }, CONFIG.TIMEOUTS.CACHE_MS);
    if (!res.ok) return { status: 'error', error: `HTTP ${res.status}` };
    return res.json();
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || typeof request.action !== 'string') return false;

    if (request.action === 'get_platonus_result') {
        if (!Number.isInteger(sender.tab?.id)) {
            sendResponse({ error: 'Platonus tab is unavailable' });
            return true;
        }
        chrome.scripting.executeScript({
            target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] },
            world: 'MAIN',
            func: globalThis.KSTU_READ_PLATONUS_RESULT
        })
            .then(results => sendResponse(results[0]?.result || { ready: false }))
            .catch(error => sendResponse({ error: errorMessage(error) }));
        return true;
    }

    if (request.action === 'get_platonus_questions') {
        if (!Number.isInteger(sender.tab?.id)) {
            sendResponse({ error: 'Platonus tab is unavailable' });
            return true;
        }
        chrome.scripting.executeScript({
            target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] },
            world: 'MAIN',
            func: globalThis.KSTU_READ_PLATONUS_QUESTIONS,
            args: [request.stateOnly === true]
        })
            .then(results => sendResponse(results[0]?.result || { error: 'Platonus question data is unavailable' }))
            .catch(error => sendResponse({ error: errorMessage(error) }));
        return true;
    }

    if (request.action === 'log_event') {
        sendLog(request.type, request.model, request.meta);
        sendResponse({ status: 'logged' });
        return false;
    }

    if (request.action === 'ask_gemini') {
        if (!Array.isArray(request.parts) || !Array.isArray(request.apiKeys) || !Array.isArray(request.models)) {
            sendResponse({ error: 'Invalid request shape', requestId: request.requestId });
            return false;
        }
        askGeminiViaApi(request.parts, request.apiKeys, request.models, request.requestId)
            .then(sendResponse)
            .catch(e => sendResponse({ error: errorMessage(e), requestId: request.requestId }));
        return true;
    }

    if (request.action === 'validate_key') {
        validateApiKey(request.key).then(sendResponse);
        return true;
    }

    if (request.action === 'check_updates') {
        checkForUpdates().then(sendResponse);
        return true;
    }

    if (request.action === 'get_update_info') {
        chrome.storage.local.get(['updateInfo'], (data) => {
            const currentVersion = chrome.runtime.getManifest().version;
            const info = data.updateInfo;
            if (!info) {
                sendResponse({ hasUpdate: false, currentVersion });
                return;
            }
            const hasUpdate = info.latestVersion
                ? compareVersions(info.latestVersion, currentVersion) > 0
                : false;
            sendResponse({ ...info, currentVersion, hasUpdate });
        });
        return true;
    }

    if (request.action === 'screenshot') {
        const windowId = Number.isInteger(sender.tab?.windowId) ? sender.tab.windowId : null;
        chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 85 }, (dataUrl) => {
            if (chrome.runtime.lastError || !dataUrl) {
                sendResponse({ error: chrome.runtime.lastError?.message || 'capture failed' });
                return;
            }
            sendResponse({ dataUrl });
        });
        return true;
    }

    if (request.action === 'get_models') {
        const selectedModels = selectModels({ pro: request.pro === true });
        console.log(`${DEBUG_PREFIX} Selected ${request.pro ? 'PRO' : 'basic'} models:`, selectedModels);
        sendResponse(selectedModels);
        return false;
    }

    if (request.action === 'get_fallback_models') {
        sendResponse(getFallbackModels());
        return false;
    }

    if (request.action === 'cache_lookup') {
        if (typeof request.key !== 'string' || !request.key) {
            sendResponse({ hit: false, error: 'invalid key' });
            return false;
        }
        serverCacheLookup(request.key)
            .then(sendResponse)
            .catch(e => sendResponse({ hit: false, error: errorMessage(e) }));
        return true;
    }

    if (request.action === 'cache_store') {
        if (typeof request.key !== 'string' || !request.key) {
            sendResponse({ status: 'error', error: 'invalid key' });
            return false;
        }
        serverCacheStore({
            key: request.key,
            question_preview: request.question_preview,
            correct: request.correct,
            correctTexts: request.correctTexts,
            reason: request.reason,
            source: request.source
        })
            .then(sendResponse)
            .catch(e => sendResponse({ status: 'error', error: errorMessage(e) }));
        return true;
    }

    return false;
});

chrome.runtime.onInstalled.addListener((details) => {
    migrateApiKeysToLocal();
    sendLog('install', 'system', { version: chrome.runtime.getManifest().version, reason: details.reason });
    chrome.alarms.create('updateCheck', { periodInMinutes: 360 });
    checkForUpdates();
});

chrome.runtime.onStartup.addListener(() => {
    migrateApiKeysToLocal();
    chrome.alarms.create('updateCheck', { periodInMinutes: 360 });
    checkForUpdates();
});

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'updateCheck') checkForUpdates();
});
