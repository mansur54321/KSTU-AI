const test = require('node:test');
const assert = require('node:assert/strict');

// Ensure config is loaded onto globalThis before popup.js reads it
globalThis.KSTU_AI_CONFIG = require('../src/config.js');
const {
    parseApiKeys,
    normalizeKeyLines,
    maskApiKey,
    sanitizeImportData,
    formatModelName
} = require('../src/popup/popup.js');

test('parseApiKeys accepts AIzaSy and AQ keys, deduplicates, and ignores junk', () => {
    const k1 = 'AIzaSy' + 'a'.repeat(33);
    const k2 = 'AQ.' + 'b'.repeat(25);
    const input = `  ${k1}, invalid-key\n${k2}; ${k1}\nnot-a-key  `;
    assert.deepEqual(parseApiKeys(input), [k1, k2]);
});

test('normalizeKeyLines strips separators and blank lines', () => {
    assert.equal(normalizeKeyLines('  a, b ; \n\n c  '), 'a\nb\nc');
});

test('maskApiKey keeps prefix and masks remainder', () => {
    assert.equal(maskApiKey('AIzaSy123456'), 'AIzaS************');
    assert.equal(maskApiKey(''), '');
});

test('sanitizeImportData allowlists known settings, forces fastMode off without pro, and validates legacy keys', () => {
    const validKey = 'AIzaSy' + 'Z'.repeat(33);
    const { syncSettings, legacyKeys } = sanitizeImportData({
        isEnabled: false,
        cfgAutoClick: true,
        cfgMarker: false,
        language: 'en',
        cfgProModels: false,
        cfgFastMode: true,
        maliciousExtraKey: 'should-be-dropped',
        geminiApiKeys: [validKey, 'bad-key']
    });

    assert.deepEqual(syncSettings, {
        isEnabled: false,
        cfgAutoClick: true,
        cfgMarker: false,
        language: 'en',
        cfgProModels: false,
        cfgFastMode: false
    });
    assert.deepEqual(legacyKeys, [validKey]);
});

test('sanitizeImportData rejects null, arrays, and empty/unrecognized backups', () => {
    for (const bad of [null, [], 'string', 123, { unknown: true, language: 'fr' }]) {
        assert.throws(() => sanitizeImportData(bad));
    }
});

test('formatModelName renders human-readable Gemini 4 model labels', () => {
    assert.equal(formatModelName('gemini-4-neon'), 'Gemini 4 Neon');
    assert.equal(formatModelName('gemini-4-hydrogen'), 'Gemini 4 Hydrogen');
    assert.equal(formatModelName('gemini-3.5-flash-lite'), 'Gemini 3.5 Flash-Lite');
});

test('popup DOM IDs, i18n keys, and manifest file paths stay consistent', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const root = path.join(__dirname, '..');
    const i18n = require('../src/i18n.js');
    const html = fs.readFileSync(path.join(root, 'src/popup/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(root, 'src/popup/popup.js'), 'utf8');
    const contentJs = fs.readFileSync(path.join(root, 'src/content/content.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

    const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    const jsIds = [...popupJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
    assert.deepEqual(jsIds.filter(id => !htmlIds.has(id)), []);

    const keys = new Set([
        ...[...html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)].map(m => m[1]),
        ...[...popupJs.matchAll(/\bt\(['"]([^'"]+)['"]\)/g)].map(m => m[1]),
        ...[...contentJs.matchAll(/I18N\.t\(['"]([^'"]+)['"]\)/g)].map(m => m[1])
    ]);
    for (const key of keys) {
        assert.ok(i18n.translations.ru[key], `Missing RU translation for ${key}`);
        assert.ok(i18n.translations.en[key], `Missing EN translation for ${key}`);
    }

    const manifestPaths = [
        manifest.background.service_worker,
        manifest.action.default_popup,
        ...Object.values(manifest.action.default_icon),
        ...Object.values(manifest.icons),
        ...manifest.content_scripts.flatMap(cs => [...(cs.js || []), ...(cs.css || [])])
    ];
    for (const relPath of manifestPaths) {
        assert.ok(fs.existsSync(path.join(root, relPath)), `Missing manifest asset: ${relPath}`);
    }
    assert.doesNotMatch(html, /cdnjs\.cloudflare\.com/i);
});
