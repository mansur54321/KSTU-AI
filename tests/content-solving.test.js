const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const modelPolicy = require('../src/config.js');

const contentSource = fs.readFileSync(path.join(__dirname, '../src/content/content.js'), 'utf8');

function createContentContext(overrides = {}) {
    const consoleStub = Object.fromEntries(
        ['log', 'warn', 'error', 'debug', 'groupCollapsed', 'groupEnd'].map(name => [name, () => {}])
    );
    const context = vm.createContext({
        KSTU_AI_CONFIG: modelPolicy,
        console: consoleStub,
        I18N: { t: key => key, init: async () => {}, setLang() {} },
        document: {
            readyState: 'loading',
            body: {},
            addEventListener() {},
            querySelector() { return null; },
            querySelectorAll() { return []; }
        },
        window: { addEventListener() {} },
        location: { href: 'https://example.invalid/test', pathname: '/test' },
        MutationObserver: class { observe() {} },
        AbortController,
        setTimeout,
        clearTimeout,
        chrome: {
            runtime: {
                id: 'ext-test-id',
                getManifest: () => ({ version: '4.0.0' }),
                sendMessage(msg, cb) {
                    if (msg.action === 'get_fallback_models') {
                        cb(modelPolicy.getFallbackModels());
                        return;
                    }
                    if (cb) cb({});
                }
            },
            storage: {
                sync: { get: async () => ({ isEnabled: true }), remove: async () => {} },
                local: { get: async () => ({}), set: async () => {} },
                onChanged: { addListener() {} }
            }
        }
    });
    vm.runInContext(contentSource, context, { filename: 'src/content/content.js' });
    Object.assign(context, {
        showStatus() {},
        showStealthNotify() {},
        async sleep() {},
        ...overrides
    });
    return context;
}

test('matchChoiceAnswers never matches letter A inside other option texts like Banana', () => {
    const context = createContentContext();
    const answers = [
        { id: 'A', text: 'Apple' },
        { id: 'B', text: 'Banana' },
        { id: 'C', text: 'Avocado' }
    ];

    const matched = context.matchChoiceAnswers(answers, ['A']);
    assert.deepEqual(matched.map(a => a.id), ['A']);

    const punctuated = context.matchChoiceAnswers(answers, ['B.', ' c) ']);
    assert.deepEqual(punctuated.map(a => a.id), ['B', 'C']);

    const exactText = context.matchChoiceAnswers(answers, ['Banana']);
    assert.deepEqual(exactText.map(a => a.id), ['B']);

    const strict = context.matchChoiceAnswers(answers, ['Banana'], { strictId: true });
    assert.deepEqual(strict.map(a => a.id), []);
});

test('askGeminiWithRetry retries up to RETRY.MAX_ATTEMPTS on transient failures and stops on fatal or 429 errors', async () => {
    let transientCalls = 0;
    const sleeps = [];
    const context = createContentContext({
        async sleep(ms) { sleeps.push(ms); },
        async askGeminiViaBackground() {
            transientCalls++;
            if (transientCalls < 3) throw new Error('HTTP 500: temporary server error');
            return { result: { correct: ['A'] }, model: 'gemini-4-hydrogen' };
        }
    });

    const ok = await context.askGeminiWithRetry([{ text: 'Q' }], ['k1'], ['gemini-4-hydrogen'], 'r1');
    assert.equal(transientCalls, 3);
    assert.deepEqual(sleeps, [1000, 2000]);
    assert.deepEqual(JSON.parse(JSON.stringify(ok.result)), { correct: ['A'] });

    let fatalCalls = 0;
    const fatalCtx = createContentContext({
        async askGeminiViaBackground() {
            fatalCalls++;
            throw new Error('HTTP 401: API_KEY_INVALID');
        }
    });
    await assert.rejects(() => fatalCtx.askGeminiWithRetry([{ text: 'Q' }], ['k1'], ['gemini-4-neon'], 'r2'));
    assert.equal(fatalCalls, 1);

    let rateLimitCalls = 0;
    const rlCtx = createContentContext({
        async askGeminiViaBackground() {
            rateLimitCalls++;
            throw new Error('HTTP 429: RESOURCE_EXHAUSTED');
        }
    });
    await assert.rejects(() => rlCtx.askGeminiWithRetry([{ text: 'Q' }], ['k1'], ['gemini-4-neon'], 'r3'));
    assert.equal(rateLimitCalls, 1);
});

test('askGeminiWithProFallback falls back from Neon to Hydrogen on 429 or 404, skips fatal errors, and avoids duplicate basic retries', async () => {
    const modelCalls = [];
    const proCtx = createContentContext({
        async askGeminiViaBackground(parts, apiKeys, models) {
            modelCalls.push(JSON.parse(JSON.stringify(models)));
            if (models.includes('gemini-4-neon')) {
                throw new Error('HTTP 429: rate limit exceeded on Pro');
            }
            return { result: { correct: ['B'] }, model: 'gemini-4-hydrogen' };
        }
    });

    const proRes = await proCtx.askGeminiWithProFallback([{ text: 'Q' }], ['k1'], ['gemini-4-neon'], 'p1');
    assert.equal(proRes.model, 'gemini-4-hydrogen');
    assert.deepEqual(modelCalls, [
        ['gemini-4-neon'],
        ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
    ]);

    const basicCalls = [];
    const basicCtx = createContentContext({
        async askGeminiViaBackground(parts, apiKeys, models) {
            basicCalls.push(JSON.parse(JSON.stringify(models)));
            throw new Error('HTTP 429: rate limit exceeded');
        }
    });
    await assert.rejects(() => basicCtx.askGeminiWithProFallback(
        [{ text: 'Q' }],
        ['k1'],
        ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        'b1'
    ));
    assert.equal(basicCalls.length, 1);

    const authCalls = [];
    const authCtx = createContentContext({
        async askGeminiViaBackground(parts, apiKeys, models) {
            authCalls.push(JSON.parse(JSON.stringify(models)));
            throw new Error('HTTP 403: PERMISSION_DENIED');
        }
    });
    await assert.rejects(() => authCtx.askGeminiWithProFallback([{ text: 'Q' }], ['k1'], ['gemini-4-neon'], 'a1'));
    assert.equal(authCalls.length, 1);
});

test('buildApiParts adapts selection guidance for single-choice vs multi-select questions', async () => {
    const context = createContentContext();
    const single = await context.buildApiParts({
        type: 'choice',
        text: '2 + 2 = ?',
        isMultiSelect: false,
        answers: [{ id: 'A', text: '4' }, { id: 'B', text: '5' }]
    });
    assert.match(single.parts[0].text, /ONLY ONE/);

    const multi = await context.buildApiParts({
        type: 'choice',
        text: 'Even numbers?',
        isMultiSelect: true,
        answers: [{ id: 'A', text: '2' }, { id: 'B', text: '4' }]
    });
    assert.match(multi.parts[0].text, /ALL correct/);
});

test('processImageSource preserves data URL MIME types and skips unsupported SVG images', async () => {
    const context = createContentContext();
    const png = await context.processImageSource('data:image/png;base64,iVBORw0KGgo=');
    assert.deepEqual(JSON.parse(JSON.stringify(png)), {
        inline_data: { mime_type: 'image/png', data: 'iVBORw0KGgo=' }
    });

    const svg = await context.processImageSource('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
    assert.equal(svg, null);
});

test('runWithConcurrency caps active workers while preserving result order', async () => {
    const context = createContentContext();
    let active = 0;
    let peak = 0;
    const results = await context.runWithConcurrency([1, 2, 3, 4, 5, 6], async (item) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise(r => setTimeout(r, 5));
        active--;
        return item * 10;
    }, 3);

    assert.equal(peak, 3);
    assert.deepEqual(Array.from(results), [10, 20, 30, 40, 50, 60]);
});
