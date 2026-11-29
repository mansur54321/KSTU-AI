// ============================================================================
// INTERNATIONALIZATION (i18n) SYSTEM
// ============================================================================

const I18N = {
    currentLang: 'ru',

    translations: {
        ru: {
            // Status messages
            'status.thinking': 'Думаю...',
            'status.solved': 'Решено',
            'status.error': 'Ошибка',
            'status.noKeys': 'Нет ключей',
            'status.noQuestions': 'Вопросы не найдены',
            'status.checkVisuals': 'Проверь визуально!',
            'status.retrying': 'Повтор попытки...',
            'status.done': 'Готово',
            'status.check': 'Проверь',

            // Update messages
            'update.available': 'Обновление доступно',
            'update.current': 'Версия актуальна',
            'update.checking': 'Проверка...',
            'update.error': 'Ошибка проверки',
            'update.download': 'Скачать',
            'update.versionAvailable': 'доступна',
            'update.newVersion': 'Новая версия',

            // Popup
            'popup.protection.enabled': 'Защита включена',
            'popup.protection.disabled': 'Защита отключена',
            'popup.adsBlocked': 'заблокировано',
            'popup.rateLimits': 'Лимитов',
            'popup.refresh': 'Обновить',
            'popup.settings': 'Настройки',
            'popup.behavior': 'ПОВЕДЕНИЕ',
            'popup.autoClick': 'Автоклик ответа',
            'popup.showMarker': 'Показывать маркер',
            'popup.proKey': 'Pro ключ',
            'popup.fastMode': 'Fast режим',
            'popup.activeModel': 'Модель',
            'popup.languageSection': 'ЯЗЫК',
            'popup.language': 'Язык',
            'popup.apiKeys': 'API КЛЮЧИ (GEMINI)',
            'popup.apiKeysHint': 'Поддерживаются ключи AIzaSy... и AQ....',
            'popup.apiKeysPlaceholder': 'Ключи (по одному на строку)...',
            'popup.keysCount': 'ключей',
            'popup.keysLoaded': 'ключей загружено',
            'popup.save': 'Сохранить',
            'popup.check': 'Проверить',
            'popup.checkKeys': 'Проверить ключи',
            'popup.saved': 'Сохранено',
            'popup.noValidKeys': 'Нет валидных ключей',
            'popup.invalidKeyFormat': 'Неверный формат ключа (нужен AIzaSy... или AQ....)',
            'popup.valid': 'Рабочих',
            'popup.keyOk': 'OK',
            'popup.keyRateLimited': 'Лимит (429)',
            'popup.keyInvalid': 'Невалидный',
            'popup.keyUnavailable': '503',
            'popup.keyError': 'Сеть',
            'popup.backup': 'РЕЗЕРВНАЯ КОПИЯ',
            'popup.export': 'Экспорт',
            'popup.import': 'Импорт',
            'popup.imported': 'Импортировано!',
            'popup.importError': 'Ошибка импорта',
            'popup.cacheSection': 'ЛОКАЛЬНЫЙ КЕШ',
            'popup.cacheEntries': 'Ответов в кеше',
            'popup.clearCache': 'Очистить',
            'popup.cacheCleared': 'Кеш очищен',
            'popup.updatesSection': 'ОБНОВЛЕНИЯ',

            // Notifications
            'notify.solved': 'Вопрос решён',
            'notify.allSolved': 'Решено',
            'notify.alreadyAnswered': 'Уже отвечено',
            'notify.error': 'Ошибка при решении',
            'notify.rateLimit': 'Лимит запросов',
            'notify.rateLimitWait': 'Лимит запросов — подождите',
            'notify.dragDropSolved': 'Drag & Drop решён',
            'notify.answerFound': 'Ответ найден',
            'notify.textAnswered': 'Ответ введён',
            'notify.noApiKeys': 'API ключи не настроены',
            'notify.questionsNotFound': 'Вопросы не найдены'
        },
        en: {
            // Status messages
            'status.thinking': 'Thinking...',
            'status.solved': 'Solved',
            'status.error': 'Error',
            'status.noKeys': 'No Keys',
            'status.noQuestions': 'No Questions',
            'status.checkVisuals': 'Check Visuals!',
            'status.retrying': 'Retrying...',
            'status.done': 'Done',
            'status.check': 'Check',

            // Update messages
            'update.available': 'Update available',
            'update.current': 'Up to date',
            'update.checking': 'Checking...',
            'update.error': 'Check failed',
            'update.download': 'Download',
            'update.versionAvailable': 'available',
            'update.newVersion': 'New version',

            // Popup
            'popup.protection.enabled': 'Protection is enabled',
            'popup.protection.disabled': 'Protection is disabled',
            'popup.adsBlocked': 'ads blocked',
            'popup.rateLimits': 'Rate limits',
            'popup.refresh': 'Refresh',
            'popup.settings': 'Settings',
            'popup.behavior': 'BEHAVIOR',
            'popup.autoClick': 'Auto-Click Answer',
            'popup.showMarker': 'Show Visual Marker',
            'popup.proKey': 'Pro Key',
            'popup.fastMode': 'Fast Mode',
            'popup.activeModel': 'Model',
            'popup.languageSection': 'LANGUAGE',
            'popup.language': 'Language',
            'popup.apiKeys': 'API KEYS (GEMINI)',
            'popup.apiKeysHint': 'Supports AIzaSy... and AQ.... keys',
            'popup.apiKeysPlaceholder': 'Keys (one per line)...',
            'popup.keysCount': 'keys',
            'popup.keysLoaded': 'keys loaded',
            'popup.save': 'Save',
            'popup.check': 'Check',
            'popup.checkKeys': 'Check Keys',
            'popup.saved': 'Saved',
            'popup.noValidKeys': 'No valid keys',
            'popup.invalidKeyFormat': 'Invalid key format (expected AIzaSy... or AQ....)',
            'popup.valid': 'Valid',
            'popup.keyOk': 'OK',
            'popup.keyRateLimited': 'Rate limit (429)',
            'popup.keyInvalid': 'Invalid',
            'popup.keyUnavailable': '503',
            'popup.keyError': 'Network',
            'popup.backup': 'BACKUP',
            'popup.export': 'Export',
            'popup.import': 'Import',
            'popup.imported': 'Imported!',
            'popup.importError': 'Import failed',
            'popup.cacheSection': 'LOCAL CACHE',
            'popup.cacheEntries': 'Cached answers',
            'popup.clearCache': 'Clear',
            'popup.cacheCleared': 'Cache cleared',
            'popup.updatesSection': 'UPDATES',

            // Notifications
            'notify.solved': 'Question solved',
            'notify.allSolved': 'Solved',
            'notify.alreadyAnswered': 'Already answered',
            'notify.error': 'Error solving',
            'notify.rateLimit': 'Rate limit reached',
            'notify.rateLimitWait': 'Rate limit — please wait',
            'notify.dragDropSolved': 'Drag & Drop solved',
            'notify.answerFound': 'Answer found',
            'notify.textAnswered': 'Answer typed',
            'notify.noApiKeys': 'API keys not configured',
            'notify.questionsNotFound': 'No questions found'
        }
    },

    t(key) {
        return this.translations[this.currentLang]?.[key] ||
            this.translations.en?.[key] ||
            key;
    },

    setLang(lang, persist = true) {
        if (this.translations[lang]) {
            this.currentLang = lang;
            if (persist && typeof chrome !== 'undefined' && chrome.storage?.sync) {
                chrome.storage.sync.set({ language: lang });
            }
        }
    },

    async init() {
        try {
            const data = typeof chrome !== 'undefined' && chrome.storage?.sync
                ? await chrome.storage.sync.get(['language'])
                : {};
            if (data.language && this.translations[data.language]) {
                this.currentLang = data.language;
            } else {
                const browserLang = (typeof navigator !== 'undefined' ? navigator.language : 'ru').split('-')[0];
                this.currentLang = this.translations[browserLang] ? browserLang : 'ru';
            }
        } catch (e) {
            this.currentLang = 'ru';
        }
        return this;
    }
};

if (typeof globalThis !== 'undefined') {
    globalThis.I18N = I18N;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = I18N;
}
