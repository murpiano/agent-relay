const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const en = require('../locales/en.json');
const ru = require('../locales/ru.json');

describe('localization catalogs', () => {
  it('covers every translation call in both languages', () => {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ru).sort());
    for (const file of ['src/extension.ts', 'src/windows.ts', 'media/sessions.js', 'media/view.js']) {
      const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
      function visit(node) {
        if (ts.isCallExpression(node) && node.expression.getText(source) === 't' && ts.isStringLiteral(node.arguments[0])) {
          const key = node.arguments[0].text;
          assert.ok(en[key] && ru[key], `${file}: missing ${key}`);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    for (const key of Object.keys(en)) {
      const tokens = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
      assert.deepEqual(tokens(en[key]), tokens(ru[key]), `Interpolation mismatch: ${key}`);
    }
  });
});

describe('localization', () => {
  it('follows VS Code by default and reads a changed preference without a reload', () => {
    let setting = 'auto';
    const vscode = { env: { language: 'ru' }, workspace: { getConfiguration: () => ({ get: () => setting }) } };
    const exports = {};
    vm.runInNewContext(fs.readFileSync(path.join(root, 'dist/i18n.js'), 'utf8'), {
      exports, __dirname: path.join(root, 'dist'),
      require: name => name === 'vscode' ? vscode : require(name)
    });
    assert.equal(exports.language(), 'ru');
    setting = 'en';
    assert.equal(exports.t('ui.settings'), 'Settings');
    setting = 'ru';
    assert.equal(exports.t('ui.settings'), 'Настройки');
    setting = 'auto'; vscode.env.language = 'de';
    assert.equal(exports.language(), 'en');
    assert.equal(exports.t('chat.copy_name', { name: '$& <my chat>' }), '$& <my chat> (copy)');
  });

  it('switches browser messages and document language without translating user data', () => {
    const window = { initialLocalization: { language: 'en', languageSetting: 'auto', messages: en } };
    const document = { documentElement: {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'media/i18n.js'), 'utf8'), { window, document });
    assert.equal(window.i18n.t('ui.settings'), 'Settings');
    window.i18n.set({ language: 'ru', languageSetting: 'ru', messages: ru });
    assert.equal(document.documentElement.lang, 'ru');
    assert.equal(window.i18n.t('ui.settings'), 'Настройки');
    assert.equal(window.i18n.t('chat.copy_name', { name: 'English title' }), 'English title (копия)');
    window.i18n.set({ language: 'invalid' });
    assert.equal(window.i18n.language, 'ru');
  });
});
