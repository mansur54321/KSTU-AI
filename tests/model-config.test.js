const test = require('node:test');
const assert = require('node:assert/strict');

const {
    CONFIG,
    selectModels,
    getFallbackModels,
    getGenerationConfig
} = require('../src/config.js');

test('basic mode uses Gemini 4 Hydrogen with 3.5 Flash-Lite fallback', () => {
    assert.deepEqual(selectModels(), [
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite'
    ]);
});

test('pro mode defaults to Gemini 4 Neon', () => {
    assert.deepEqual(selectModels({ pro: true }), [
        'gemini-4-neon'
    ]);
});

test('disabling pro mode uses Gemini 4 Hydrogen with Flash-Lite fallback', () => {
    assert.deepEqual(selectModels({ pro: false }), [
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite'
    ]);
});

test('changing the selected pro models does not mutate the config', () => {
    const models = selectModels({ pro: true });
    models.push('test-model');

    assert.deepEqual(CONFIG.MODELS_PRO, ['gemini-4-neon']);
    assert.deepEqual(selectModels({ pro: true }), ['gemini-4-neon']);
});

test('Pro fallback uses Gemini 4 Hydrogen and 3.5 Flash-Lite', () => {
    assert.deepEqual(getFallbackModels(), [
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite'
    ]);
});

test('validation uses Gemini 4 Hydrogen', () => {
    assert.equal(CONFIG.VALIDATION_MODEL, 'gemini-4-hydrogen');
});

test('generation config omits deprecated sampling parameters', () => {
    assert.deepEqual(getGenerationConfig(), {
        responseMimeType: 'application/json'
    });
});

test('timeouts and retry policy expose expected numeric defaults', () => {
    assert.equal(CONFIG.TIMEOUTS.PRO_MS, 240000);
    assert.equal(CONFIG.TIMEOUTS.DEFAULT_MS, 120000);
    assert.equal(CONFIG.RETRY.MAX_ATTEMPTS, 3);
    assert.equal(CONFIG.RETRY.BASE_DELAY_MS, 1000);
    assert.equal(CONFIG.RETRY.BACKOFF_MULTIPLIER, 2);
});

test('stats and cache endpoints use HTTPS', () => {
    assert.match(CONFIG.STATS_SERVER_URL, /^https:\/\//);
    assert.match(CONFIG.CACHE_SERVER_URL, /^https:\/\//);
});
