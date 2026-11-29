const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createBackgroundHarness(options = {}) {
    const syncStore = { ...(options.sync || {}) };
    const localStore = { ...(options.local || {}) };
    const fetchCalls = [];
    const timeoutsRecorded = [];
    let onMessage = null;
    const manifestVersion = options.version || '4.0.0';

    const fetchMock = async (url, init = {}) => {
        fetchCalls.push({ url, init });
        if (options.fetch) return options.fetch(url, init, fetchCalls.length - 1);
        return { ok: true, status: 200, async json() { return {}; }, async text() { return ''; } };
    };

    const consoleStub = Object.fromEntries(
        ['log', 'warn', 'error', 'debug', 'groupCollapsed', 'groupEnd'].map(name => [name, () => {}])
    );

    const context = vm.createContext({
        console: consoleStub,
        fetch: fetchMock,
        AbortController,
        TextEncoder,
        atob,
        setTimeout(fn, ms) {
            timeoutsRecorded.push(ms);
            return setTimeout(fn, Math.min(ms, 5000));
        },
        clearTimeout,
        chrome: {
            runtime: {
                getManifest: () => ({ version: manifestVersion }),
                onMessage: { addListener: fn => { onMessage = fn; } },
                onInstalled: { addListener() {} },
                onStartup: { addListener() {} }
            },
            alarms: { create() {}, onAlarm: { addListener() {} } },
            scripting: { executeScript: async () => [] },
            storage: {
                sync: {
                    async get(keys) {
                        const list = Array.isArray(keys) ? keys : Object.keys(syncStore);
                        return Object.fromEntries(list.filter(k => k in syncStore).map(k => [k, syncStore[k]]));
                    },
                    async set(values) {
                        await new Promise(r => setImmediate(r));
                        Object.assign(syncStore, values);
                    },
                    async remove(key) {
                        delete syncStore[key];
                    }
                },
                local: {
                    get(keys, cb) {
                        const list = Array.isArray(keys) ? keys : Object.keys(localStore);
                        const result = Object.fromEntries(list.filter(k => k in localStore).map(k => [k, localStore[k]]));
                        if (typeof cb === 'function') {
                            cb(result);
                            return;
                        }
                        return Promise.resolve(result);
                    },
                    async set(values) {
                        Object.assign(localStore, values);
                    }
                }
            }
        }
    });

    context.importScripts = (...files) => {
        for (const file of files) {
            vm.runInContext(
                fs.readFileSync(path.join(__dirname, '../src/background', file), 'utf8'),
                context,
                { filename: `src/background/${file}` }
            );
        }
    };

    vm.runInContext(
        fs.readFileSync(path.join(__dirname, '../src/background/background.js'), 'utf8'),
        context,
        { filename: 'src/background/background.js' }
    );

    return { context, syncStore, localStore, fetchCalls, timeoutsRecorded, getOnMessage: () => onMessage };
}

test('extractGeminiJson ignores Gemini 4 thought parts and parses final JSON', () => {
    const { context } = createBackgroundHarness();
    const extracted = context.extractGeminiJson({
        candidates: [{
            content: {
                parts: [
                    { thought: true, text: 'Let me analyze options A, B, and C carefully...' },
                    { text: '{"correct": ["B"], "reason": "Matches theorem"}' }
                ]
            }
        }]
    });

    assert.deepEqual(JSON.parse(JSON.stringify(extracted.json)), { correct: ['B'], reason: 'Matches theorem' });
});

test('extractGeminiJson extracts JSON wrapped in markdown fences or surrounding text', () => {
    const { context } = createBackgroundHarness();
    const fenced = context.extractGeminiJson({
        candidates: [{
            content: {
                parts: [{ text: 'Here is the answer:\n```json\n{"correct": ["A"], "reason": "ok {braces}"}\n```' }]
            }
        }]
    });
    assert.deepEqual(JSON.parse(JSON.stringify(fenced.json)), { correct: ['A'], reason: 'ok {braces}' });

    const noisy = context.extractGeminiJson({
        candidates: [{
            content: {
                parts: [{ text: 'Result: {"answer": "42", "reason": "exact"} done.' }]
            }
        }]
    });
    assert.deepEqual(JSON.parse(JSON.stringify(noisy.json)), { answer: '42', reason: 'exact' });
});

test('extractGeminiJson reports promptFeedback blockReason when candidates are missing', () => {
    const { context } = createBackgroundHarness();
    assert.throws(
        () => context.extractGeminiJson({ promptFeedback: { blockReason: 'SAFETY' } }),
        /SAFETY/
    );
});

test('askGeminiViaApi skips invalid keys across models and advances past 404 models', async () => {
    const calls = [];
    const { context, timeoutsRecorded } = createBackgroundHarness({
        fetch: async (url, init) => {
            const key = init.headers['x-goog-api-key'];
            calls.push({ url, key });
            if (url.includes('gemini-4-neon') && key === 'bad-key') {
                return { ok: false, status: 403, async text() { return 'PERMISSION_DENIED'; } };
            }
            if (url.includes('gemini-4-neon') && key === 'good-key') {
                return { ok: false, status: 404, async text() { return 'Model not found'; } };
            }
            if (url.includes('gemini-4-hydrogen') && key === 'good-key') {
                return {
                    ok: true,
                    status: 200,
                    async json() {
                        return {
                            candidates: [{
                                content: {
                                    parts: [
                                        { thought: true, text: 'reasoning...' },
                                        { text: '{"correct": ["C"], "reason": "Hydrogen solved"}' }
                                    ]
                                }
                            }]
                        };
                    }
                };
            }
            throw new Error(`Unexpected call: ${url} / ${key}`);
        }
    });

    const response = await context.askGeminiViaApi(
        [{ text: 'Q' }],
        ['bad-key', 'good-key'],
        ['gemini-4-neon', 'gemini-4-hydrogen'],
        'req-1'
    );

    assert.equal(response.model, 'gemini-4-hydrogen');
    assert.equal(response.keyUsed, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(response.result)), { correct: ['C'], reason: 'Hydrogen solved' });
    // bad-key must NOT be retried on gemini-4-hydrogen after failing with 403 on gemini-4-neon
    assert.deepEqual(calls.map(c => `${c.url.match(/models\/([^:]+)/)[1]}:${c.key}`), [
        'gemini-4-neon:bad-key',
        'gemini-4-neon:good-key',
        'gemini-4-hydrogen:good-key'
    ]);
    // Pro timeout (240s) for gemini-4-neon and standard timeout (120s) for gemini-4-hydrogen
    assert.equal(timeoutsRecorded[0], 240000);
    assert.equal(timeoutsRecorded[2], 120000);
});

test('askGeminiViaApi skips remaining keys on 404 model_not_found', async () => {
    const calls = [];
    const { context } = createBackgroundHarness({
        fetch: async (url, init) => {
            calls.push({ url, key: init.headers['x-goog-api-key'] });
            if (url.includes('gemini-4-neon')) {
                return { ok: false, status: 404, async text() { return 'Not found'; } };
            }
            return {
                ok: true,
                status: 200,
                async json() {
                    return { candidates: [{ content: { parts: [{ text: '{"correct":["A"],"reason":"ok"}' }] } }] };
                }
            };
        }
    });

    const response = await context.askGeminiViaApi(
        [{ text: 'Q' }],
        ['k1', 'k2', 'k3'],
        ['gemini-4-neon', 'gemini-4-hydrogen'],
        'req-404'
    );

    assert.equal(response.model, 'gemini-4-hydrogen');
    assert.equal(calls.filter(c => c.url.includes('gemini-4-neon')).length, 1);
});

test('validateApiKey classifies ok, rate_limited (429), invalid, format, and network errors', async () => {
    const validKey = 'AIzaSy' + 'A'.repeat(33);

    const hFormat = createBackgroundHarness();
    assert.deepEqual(JSON.parse(JSON.stringify(await hFormat.context.validateApiKey('short'))), {
        valid: false,
        status: 'invalid_format'
    });

    const hOk = createBackgroundHarness({
        fetch: async (url) => {
            assert.match(url, /gemini-4-hydrogen:generateContent$/);
            return { ok: true, status: 200 };
        }
    });
    assert.deepEqual(JSON.parse(JSON.stringify(await hOk.context.validateApiKey(validKey))), {
        valid: true,
        status: 'ok',
        httpStatus: 200
    });

    const h429 = createBackgroundHarness({
        fetch: async () => ({ ok: false, status: 429 })
    });
    assert.deepEqual(JSON.parse(JSON.stringify(await h429.context.validateApiKey(validKey))), {
        valid: true,
        status: 'rate_limited',
        httpStatus: 429
    });

    const h400 = createBackgroundHarness({
        fetch: async () => ({ ok: false, status: 400, async text() { return 'API_KEY_INVALID'; } })
    });
    assert.deepEqual(JSON.parse(JSON.stringify(await h400.context.validateApiKey(validKey))), {
        valid: false,
        status: 'invalid',
        httpStatus: 400
    });

    const hNet = createBackgroundHarness({
        fetch: async () => { throw new Error('offline'); }
    });
    assert.equal((await hNet.context.validateApiKey(validKey)).status, 'network_error');
});

test('get_update_info recomputes hasUpdate against current manifest version', async () => {
    const { getOnMessage } = createBackgroundHarness({
        version: '4.0.0',
        local: {
            updateInfo: { hasUpdate: true, latestVersion: '4.0.0', currentVersion: '3.9.0' }
        }
    });

    const onMessage = getOnMessage();
    const info = await new Promise(resolve => {
        const isAsync = onMessage({ action: 'get_update_info' }, {}, resolve);
        assert.equal(isAsync, true);
    });

    assert.equal(info.hasUpdate, false);
    assert.equal(info.currentVersion, '4.0.0');
});

test('onMessage returns false for synchronous and unknown actions', () => {
    const { getOnMessage } = createBackgroundHarness();
    const onMessage = getOnMessage();

    let modelsResp = null;
    assert.equal(onMessage({ action: 'get_models', pro: true }, {}, r => { modelsResp = r; }), false);
    assert.deepEqual(JSON.parse(JSON.stringify(modelsResp)), ['gemini-4-neon']);

    let fallbackResp = null;
    assert.equal(onMessage({ action: 'get_fallback_models' }, {}, r => { fallbackResp = r; }), false);
    assert.deepEqual(JSON.parse(JSON.stringify(fallbackResp)), ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);

    assert.equal(onMessage({ action: 'unknown_action' }, {}, () => {}), false);
});

test('concurrent solve_success logs do not drop solvedCount increments', async () => {
    const { context, syncStore } = createBackgroundHarness({
        sync: { userId: 'u-test', solvedCount: 5 },
        fetch: async () => ({ ok: true, status: 200 })
    });

    await Promise.all([
        context.sendLog('solve_success', 'gemini-4-neon'),
        context.sendLog('solve_success', 'gemini-4-neon'),
        context.sendLog('solve_success', 'gemini-4-hydrogen')
    ]);

    assert.equal(syncStore.solvedCount, 8);
});
