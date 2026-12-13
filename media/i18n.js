(function () {
  let current = window.initialLocalization;
  function set(value) {
    if (!value || !['en', 'ru'].includes(value.language) || !value.messages) return;
    current = value;
    document.documentElement.lang = current.language;
  }
  window.i18n = {
    set,
    get language() { return current.language; },
    get setting() { return current.languageSetting; },
    get locale() { return current.language === 'ru' ? 'ru-RU' : 'en-US'; },
    t(key, values = {}) {
      return (current.messages[key] || key).replace(/\{(\w+)\}/g, (match, name) => String(values[name] ?? match));
    }
  };
  set(current);
})();
