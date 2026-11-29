const POPUP_CONFIG = globalThis.KSTU_AI_CONFIG?.CONFIG;
const POPUP_API_KEY_REGEX = POPUP_CONFIG?.API_KEY_REGEX || /^(?:AIzaSy[A-Za-z0-9_-]{30,}|AQ\.[A-Za-z0-9._-]{20,})$/;

const ALLOWED_SYNC_IMPORT_KEYS = {
    isEnabled: (v) => typeof v === 'boolean',
    cfgAutoClick: (v) => typeof v === 'boolean',
    cfgMarker: (v) => typeof v === 'boolean',
    language: (v) => v === 'ru' || v === 'en',
    cfgProModels: (v) => typeof v === 'boolean',
    cfgFastMode: (v) => typeof v === 'boolean'
};

function parseApiKeys(text) {
    const keys = String(text || '')
        .split(/[\s,;]+/)
        .map(k => k.trim())
        .filter(k => POPUP_API_KEY_REGEX.test(k));
    return [...new Set(keys)];
}

function normalizeKeyLines(text) {
    return String(text || '')
        .split(/[\s,;]+/)
        .map(k => k.trim())
        .filter(Boolean)
        .join('\n');
}

function maskApiKey(key) {
    if (!key) return '';
    return key.slice(0, 5) + '************';
}

function sanitizeImportData(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Invalid backup format');
    }
    const syncSettings = {};
    for (const [key, validator] of Object.entries(ALLOWED_SYNC_IMPORT_KEYS)) {
        if (Object.prototype.hasOwnProperty.call(raw, key) && validator(raw[key])) {
            syncSettings[key] = raw[key];
        }
    }
    if (syncSettings.cfgProModels === false) {
        syncSettings.cfgFastMode = false;
    }

    let legacyKeys = null;
    if (Array.isArray(raw.geminiApiKeys)) {
        const filtered = parseApiKeys(raw.geminiApiKeys.filter(k => typeof k === 'string').join('\n'));
        if (filtered.length) legacyKeys = filtered;
    }

    if (!Object.keys(syncSettings).length && !legacyKeys) {
        throw new Error('No recognized settings in backup');
    }
    return { syncSettings, legacyKeys };
}

function formatModelName(modelId) {
    const names = {
        'gemini-4-neon': 'Gemini 4 Neon',
        'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
        'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite'
    };
    return names[modelId] || modelId;
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', async () => {
        const mainView = document.getElementById('main-view');
        const settingsView = document.getElementById('settings-view');
        const masterSwitch = document.getElementById('master-switch');
        const masterIconOn = document.getElementById('master-icon-on');
        const masterIconOff = document.getElementById('master-icon-off');
        const openSettingsBtn = document.getElementById('open-settings');
        const backToMainBtn = document.getElementById('back-to-main');
        const currentSiteEl = document.getElementById('current-site');
        const statusTextEl = document.getElementById('status-text');
        const solveCountEl = document.getElementById('solve-count');
        const versionText = document.getElementById('version-text');
        const rateLimitText = document.getElementById('rate-limit-text');
        const keysInput = document.getElementById('apiKeysInput');
        const saveKeysBtn = document.getElementById('save-keys');
        const checkKeysBtn = document.getElementById('check-keys');
        const checkResults = document.getElementById('check-results');
        const statusMsg = document.getElementById('status-msg');
        const keyProgress = document.getElementById('keyProgress');
        const keyCountText = document.getElementById('keyCountText');
        const cfgAutoClick = document.getElementById('cfg-autoclick');
        const cfgMarker = document.getElementById('cfg-marker');
        const cfgLanguage = document.getElementById('cfg-language');
        const cfgProModels = document.getElementById('cfg-pro-models');
        const cfgFastMode = document.getElementById('cfg-fast-mode');
        const cfgFastModeRow = document.getElementById('cfg-fast-mode-row');
        const activeModelValue = document.getElementById('active-model-value');
        const exportBtn = document.getElementById('export-settings');
        const importBtn = document.getElementById('import-settings');
        const importFile = document.getElementById('import-file');
        const cacheCountText = document.getElementById('cache-count-text');
        const clearCacheBtn = document.getElementById('clear-cache');
        const updateBanner = document.getElementById('update-banner');
        const updateText = document.getElementById('update-text');
        const updateLink = document.getElementById('update-link');
        const checkUpdateBtn = document.getElementById('check-update');
        const updateStatusIcon = document.getElementById('update-status-icon');
        const updateStatusText = document.getElementById('update-status-text');

        const i18n = globalThis.I18N;
        let keysInputRaw = '';
        let statusMsgTimer = null;
        let lastUpdateInfo = null;
        let isEnabled = true;
        let rateLimitHits = 0;
        let cachedEntriesCount = 0;

        function t(key) {
            return i18n ? i18n.t(key) : key;
        }

        function setStatusMessage(text, color = '#67b279', durationMs = 2500) {
            if (statusMsgTimer) clearTimeout(statusMsgTimer);
            statusMsg.textContent = text;
            statusMsg.style.color = color;
            if (durationMs > 0) {
                statusMsgTimer = setTimeout(() => {
                    statusMsg.textContent = '';
                    statusMsgTimer = null;
                }, durationMs);
            }
        }

        async function loadApiKeys() {
            const local = await chrome.storage.local.get(['geminiApiKeys']);
            if (Array.isArray(local.geminiApiKeys)) return local.geminiApiKeys;
            const legacy = await chrome.storage.sync.get(['geminiApiKeys']);
            if (Array.isArray(legacy.geminiApiKeys) && legacy.geminiApiKeys.length) {
                await chrome.storage.local.set({ geminiApiKeys: legacy.geminiApiKeys });
                await chrome.storage.sync.remove('geminiApiKeys');
                return legacy.geminiApiKeys;
            }
            return [];
        }

        async function refreshCacheCount() {
            const local = await chrome.storage.local.get(['answerCache']);
            cachedEntriesCount = local.answerCache && typeof local.answerCache === 'object'
                ? Object.keys(local.answerCache).length
                : 0;
            cacheCountText.textContent = `${t('popup.cacheEntries')}: ${cachedEntriesCount}`;
            clearCacheBtn.disabled = cachedEntriesCount === 0;
        }

        function renderKeysInput(masked = document.activeElement !== keysInput) {
            keysInput.value = masked
                ? parseApiKeys(keysInputRaw).map(maskApiKey).join('\n')
                : keysInputRaw;
        }

        function updateKeyMeter(count) {
            keyCountText.textContent = `${count} ${t('popup.keysCount')}`;
            keyProgress.style.width = Math.min((count / 5) * 100, 100) + '%';
            keyProgress.style.background = count > 0 ? '#67b279' : '#3a3d42';
        }

        function updateMasterUI(active) {
            masterSwitch.setAttribute('aria-pressed', String(active));
            if (active) {
                masterSwitch.classList.add('active');
                masterIconOn.classList.remove('hidden');
                masterIconOff.classList.add('hidden');
                statusTextEl.textContent = t('popup.protection.enabled');
                statusTextEl.style.color = '#888';
            } else {
                masterSwitch.classList.remove('active');
                masterIconOn.classList.add('hidden');
                masterIconOff.classList.remove('hidden');
                statusTextEl.textContent = t('popup.protection.disabled');
                statusTextEl.style.color = '#ff7e67';
            }
        }

        function updateActiveModelDisplay(proEnabled) {
            const selected = globalThis.KSTU_AI_CONFIG.selectModels({ pro: !!proEnabled });
            activeModelValue.textContent = formatModelName(selected[0]);
        }

        function updateProSubOptionsVisibility(proEnabled) {
            cfgFastModeRow.style.display = proEnabled ? 'flex' : 'none';
            cfgFastMode.disabled = !proEnabled;
            if (!proEnabled) cfgFastMode.checked = false;
            updateActiveModelDisplay(proEnabled);
        }

        function applyTranslations() {
            document.querySelectorAll('[data-i18n]').forEach(el => {
                el.textContent = t(el.getAttribute('data-i18n'));
            });
            document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
                el.placeholder = t(el.getAttribute('data-i18n-placeholder'));
            });
            document.querySelectorAll('[data-i18n-title]').forEach(el => {
                el.title = t(el.getAttribute('data-i18n-title'));
            });
            updateMasterUI(isEnabled);
            rateLimitText.textContent = `${t('popup.rateLimits')}: ${rateLimitHits}`;
            updateKeyMeter(parseApiKeys(keysInputRaw).length);
            cacheCountText.textContent = `${t('popup.cacheEntries')}: ${cachedEntriesCount}`;
            if (lastUpdateInfo) displayUpdateInfo(lastUpdateInfo);
        }

        const data = await chrome.storage.sync.get([
            'isEnabled', 'solvedCount',
            'cfgAutoClick', 'cfgMarker', 'language', 'rateLimitHits', 'cfgProModels', 'cfgFastMode'
        ]);

        isEnabled = data.isEnabled !== false;
        const solvedCount = data.solvedCount || 0;
        const apiKeys = await loadApiKeys();
        const autoClick = data.cfgAutoClick !== false;
        const marker = data.cfgMarker !== false;
        const language = data.language || (i18n ? (await i18n.init()).currentLang : 'ru');
        rateLimitHits = data.rateLimitHits || 0;
        const proModels = !!data.cfgProModels;
        const fastMode = !!data.cfgFastMode;

        if (i18n) i18n.setLang(language, false);

        solveCountEl.textContent = String(solvedCount);
        keysInputRaw = apiKeys.join('\n');
        renderKeysInput(true);
        cfgAutoClick.checked = autoClick;
        cfgMarker.checked = marker;
        cfgLanguage.value = language;
        cfgProModels.checked = proModels;
        cfgFastMode.checked = fastMode && proModels;
        updateProSubOptionsVisibility(proModels);
        versionText.textContent = 'v' + chrome.runtime.getManifest().version;
        await refreshCacheCount();
        applyTranslations();

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.url && !tabs[0].url.startsWith('chrome')) {
                try { currentSiteEl.textContent = new URL(tabs[0].url).hostname; } catch (e) { }
            }
        });

        checkUpdateStatus();

        function toggleMaster() {
            isEnabled = !isEnabled;
            updateMasterUI(isEnabled);
            chrome.storage.sync.set({ isEnabled });
        }

        masterSwitch.addEventListener('click', toggleMaster);
        masterSwitch.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleMaster();
            }
        });

        openSettingsBtn.addEventListener('click', async () => {
            mainView.style.display = 'none';
            settingsView.style.display = 'block';
            await refreshCacheCount();
        });
        backToMainBtn.addEventListener('click', () => {
            settingsView.style.display = 'none';
            mainView.style.display = 'block';
            checkResults.replaceChildren();
        });

        cfgAutoClick.addEventListener('change', (e) => chrome.storage.sync.set({ cfgAutoClick: e.target.checked }));
        cfgMarker.addEventListener('change', (e) => chrome.storage.sync.set({ cfgMarker: e.target.checked }));
        cfgLanguage.addEventListener('change', (e) => {
            const lang = e.target.value;
            if (i18n) i18n.setLang(lang, true);
            else chrome.storage.sync.set({ language: lang });
            applyTranslations();
        });
        cfgProModels.addEventListener('change', (e) => {
            const enabled = e.target.checked;
            updateProSubOptionsVisibility(enabled);
            chrome.storage.sync.set({
                cfgProModels: enabled,
                cfgFastMode: enabled ? cfgFastMode.checked : false
            });
        });
        cfgFastMode.addEventListener('change', (e) => {
            chrome.storage.sync.set({ cfgFastMode: e.target.checked && cfgProModels.checked });
        });

        // Do not rewrite textarea value during typing so Enter/newlines work naturally.
        keysInput.addEventListener('input', () => {
            keysInputRaw = keysInput.value;
            updateKeyMeter(parseApiKeys(keysInputRaw).length);
        });

        keysInput.addEventListener('focus', () => {
            renderKeysInput(false);
        });

        keysInput.addEventListener('blur', () => {
            keysInputRaw = normalizeKeyLines(keysInput.value);
            renderKeysInput(true);
            updateKeyMeter(parseApiKeys(keysInputRaw).length);
        });

        saveKeysBtn.addEventListener('click', () => {
            const sourceText = document.activeElement === keysInput ? keysInput.value : keysInputRaw;
            const nonEmptyInput = sourceText.trim().length > 0;
            const keys = parseApiKeys(sourceText);
            if (nonEmptyInput && keys.length === 0) {
                setStatusMessage(t('popup.invalidKeyFormat'), '#ff7e67', 3000);
                return;
            }
            chrome.storage.local.set({ geminiApiKeys: keys }, () => {
                setStatusMessage(`${t('popup.saved')}: ${keys.length}`, '#67b279', 2000);
                updateKeyMeter(keys.length);
                keysInputRaw = keys.join('\n');
                renderKeysInput(true);
            });
        });

        function createCheckItem(mask, label, className) {
            const row = document.createElement('div');
            row.className = 'check-item';
            const keySpan = document.createElement('span');
            keySpan.textContent = mask;
            const statusSpan = document.createElement('span');
            statusSpan.className = className;
            statusSpan.textContent = label;
            row.append(keySpan, statusSpan);
            return row;
        }

        function formatKeyValidationResult(resp) {
            if (resp === true || resp?.status === 'ok') {
                return { valid: true, label: t('popup.keyOk'), className: 'check-ok' };
            }
            if (resp?.status === 'rate_limited') {
                return { valid: true, label: t('popup.keyRateLimited'), className: 'check-warn' };
            }
            if (resp?.status === 'unavailable') {
                return { valid: false, label: t('popup.keyUnavailable'), className: 'check-warn' };
            }
            if (resp?.status === 'network_error') {
                return { valid: false, label: t('popup.keyError'), className: 'check-err' };
            }
            return { valid: false, label: t('popup.keyInvalid'), className: 'check-err' };
        }

        checkKeysBtn.addEventListener('click', async () => {
            const sourceText = document.activeElement === keysInput ? keysInput.value : keysInputRaw;
            const keys = parseApiKeys(sourceText);
            if (keys.length === 0) {
                setStatusMessage(t('popup.noValidKeys'), '#f5a623', 2500);
                return;
            }

            checkResults.replaceChildren();
            const loadingDiv = document.createElement('div');
            loadingDiv.style.cssText = 'text-align:center; color:#888;';
            loadingDiv.textContent = t('update.checking');
            checkResults.appendChild(loadingDiv);

            checkKeysBtn.disabled = true;

            const results = new Array(keys.length);
            let cursor = 0;
            const workers = Math.min(3, keys.length);
            await Promise.all(Array.from({ length: workers }, async () => {
                while (cursor < keys.length) {
                    const idx = cursor++;
                    const key = keys[idx];
                    const mask = maskApiKey(key);
                    const resp = await new Promise((resolve) => {
                        chrome.runtime.sendMessage({ action: 'validate_key', key }, (response) => {
                            if (chrome.runtime.lastError) {
                                resolve({ valid: false, status: 'network_error' });
                                return;
                            }
                            resolve(response);
                        });
                    });
                    results[idx] = { mask, ...formatKeyValidationResult(resp) };
                }
            }));

            checkResults.replaceChildren();
            let validCount = 0;
            for (const item of results) {
                if (item.valid) validCount++;
                checkResults.appendChild(createCheckItem(item.mask, item.label, item.className));
            }

            checkKeysBtn.disabled = false;
            setStatusMessage(`${t('popup.valid')}: ${validCount} / ${keys.length}`, validCount > 0 ? '#67b279' : '#ff7e67', 0);
        });

        clearCacheBtn.addEventListener('click', async () => {
            await chrome.storage.local.remove('answerCache');
            await refreshCacheCount();
            setStatusMessage(t('popup.cacheCleared'), '#67b279', 2000);
        });

        exportBtn.addEventListener('click', async () => {
            const exportData = await chrome.storage.sync.get(null);
            // API keys are secrets: never write them to the export file.
            delete exportData.geminiApiKeys;
            const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `adguard-backup-${new Date().toISOString().split('T')[0]}.json`;
            a.click();
            URL.revokeObjectURL(url);
        });

        importBtn.addEventListener('click', () => importFile.click());
        importFile.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const parsed = JSON.parse(text);
                const { syncSettings, legacyKeys } = sanitizeImportData(parsed);
                if (Object.keys(syncSettings).length) {
                    await chrome.storage.sync.set(syncSettings);
                }
                if (legacyKeys) {
                    await chrome.storage.local.set({ geminiApiKeys: legacyKeys });
                    keysInputRaw = legacyKeys.join('\n');
                    renderKeysInput(true);
                    updateKeyMeter(legacyKeys.length);
                }
                if (syncSettings.isEnabled !== undefined) {
                    isEnabled = syncSettings.isEnabled;
                    updateMasterUI(isEnabled);
                }
                if (syncSettings.cfgAutoClick !== undefined) cfgAutoClick.checked = syncSettings.cfgAutoClick;
                if (syncSettings.cfgMarker !== undefined) cfgMarker.checked = syncSettings.cfgMarker;
                if (syncSettings.language) {
                    cfgLanguage.value = syncSettings.language;
                    if (i18n) i18n.setLang(syncSettings.language, false);
                }
                if (syncSettings.cfgProModels !== undefined) cfgProModels.checked = syncSettings.cfgProModels;
                if (syncSettings.cfgFastMode !== undefined) {
                    cfgFastMode.checked = syncSettings.cfgFastMode && cfgProModels.checked;
                }
                updateProSubOptionsVisibility(cfgProModels.checked);
                applyTranslations();
                setStatusMessage(t('popup.imported'), '#67b279', 2000);
            } catch (err) {
                setStatusMessage(t('popup.importError'), '#ff7e67', 2500);
            }
            importFile.value = '';
        });

        function setUpdateIcon(kind) {
            const paths = {
                ok: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
                warn: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z',
                err: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z'
            };
            updateStatusIcon.className = `update-status-icon ${kind}`;
            const pathEl = updateStatusIcon.querySelector('path');
            if (pathEl && paths[kind]) pathEl.setAttribute('d', paths[kind]);
        }

        function displayUpdateInfo(info) {
            if (!info) return;
            lastUpdateInfo = info;
            if (info.error) {
                updateBanner.classList.add('hidden');
                setUpdateIcon('err');
                updateStatusText.textContent = t('update.error');
                updateStatusText.style.color = '#ff7e67';
                return;
            }
            if (info.hasUpdate) {
                updateBanner.classList.remove('hidden');
                updateText.textContent = `v${info.latestVersion} ${t('update.versionAvailable')}`;
                updateLink.href = info.releaseUrl || 'https://github.com/mansur54321/KSTU-AI/releases';
                setUpdateIcon('warn');
                updateStatusText.textContent = `${t('update.newVersion')}: ${info.latestVersion}`;
                updateStatusText.style.color = '#f5a623';
            } else {
                updateBanner.classList.add('hidden');
                setUpdateIcon('ok');
                updateStatusText.textContent = t('update.current');
                updateStatusText.style.color = '#67b279';
            }
        }

        async function checkUpdateStatus() {
            try {
                const response = await chrome.runtime.sendMessage({ action: 'get_update_info' });
                displayUpdateInfo(response);
            } catch (e) { }
        }

        checkUpdateBtn.addEventListener('click', async () => {
            checkUpdateBtn.disabled = true;
            const icon = checkUpdateBtn.querySelector('svg');
            if (icon) icon.classList.add('spin');
            try {
                const response = await chrome.runtime.sendMessage({ action: 'check_updates' });
                displayUpdateInfo(response);
            } catch (e) {
                displayUpdateInfo({ error: e.message || 'error' });
            } finally {
                checkUpdateBtn.disabled = false;
                if (icon) icon.classList.remove('spin');
            }
        });

        document.getElementById('refresh-stats')?.addEventListener('click', async () => {
            const stats = await chrome.storage.sync.get(['solvedCount', 'rateLimitHits']);
            solveCountEl.textContent = String(stats.solvedCount || 0);
            rateLimitHits = stats.rateLimitHits || 0;
            rateLimitText.textContent = `${t('popup.rateLimits')}: ${rateLimitHits}`;
        });
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        parseApiKeys,
        normalizeKeyLines,
        maskApiKey,
        sanitizeImportData,
        formatModelName
    };
}
