const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {files} = require('../web-assets.cjs');
const I18n = require('../i18n.js');

test('auto uses the first supported browser preference, with a manual override and English fallback', () => {
  const {resolve} = I18n;
  assert.equal(resolve(['fi-FI','es-MX','ru']), 'es');
  assert.equal(resolve(['pt-BR']), 'pt');
  assert.equal(resolve(['ru-RU'], 'ja'), 'ja');
  assert.equal(resolve(['fr-CA'], 'auto'), 'fr');
  assert.equal(resolve(['ru'], '../invalid'), 'ru');
  assert.equal(resolve(['zh-Hant-CN']), 'zh-Hant');
  assert.equal(resolve(['zh-HK']), 'zh-Hant');
  assert.equal(resolve(['zh-TW']), 'zh-Hant');
  assert.equal(resolve(['zh-Hans-TW']), 'zh');
  assert.equal(resolve(['zh-CN']), 'zh');
  assert.equal(resolve(['invalid-!', 'el-GR']), 'en');
  assert.equal(resolve([]), 'en');
});

function pack(code) {
  const file = 'locales/' + code + '.js';
  assert.ok(files.has(file), file);
  let result;
  vm.runInNewContext(fs.readFileSync(require.resolve('../'+file),'utf8'), {
    I18n: {register(id, data) { assert.equal(id,code); result = data; }},
  });
  return result;
}

test('all shipped languages cover every interface key and preserve substitution parameters', () => {
  const en = pack('en');
  const params = text => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const code of Object.keys(I18n.languages)) {
    const data = pack(code);
    assert.deepEqual(Object.keys(data).sort(),Object.keys(en).sort(),code);
    assert.equal(I18n.resolve([code]),code);
    for (const [key,value] of Object.entries(data)) {
      assert.ok(value.trim(),code + '.' + key);
      assert.equal(value.includes('₽'),en[key].includes('₽'),code + '.' + key);
      assert.deepEqual(params(value),params(en[key]),code + '.' + key);
    }
  }
  for (const file of ['index.html','game.js','world.js']) {
    const source = fs.readFileSync(require.resolve('../'+file),'utf8');
    for (const [,key] of source.matchAll(/(?:data-i18n(?:-label|-placeholder)?="|\bt\(')([\w]+)["']/g)) {
      assert.ok(en[key],file + ' ' + key);
    }
  }
  const game = require('../logic.js');
  for (const item of [...game.minerals,...game.treasures]) assert.ok(en[item.key]);
  for (const key of Object.keys(game.upgrades)) assert.ok(en[key]);
});

test('server errors localize while unknown messages remain literal', () => {
  I18n.register('en',pack('en'));
  I18n.register('ru',pack('ru'));
  assert.equal(I18n.error('Комната не найдена'), 'Mine not found');
  assert.equal(I18n.error('Образцы'), 'Образцы');
  for (const file of ['coop.js','coop-server.cjs']) {
    const source = fs.readFileSync(require.resolve('../'+file),'utf8');
    for (const [,message] of source.matchAll(/(?:error\(|reject\(|new Error\(|onConnection\(false,\s*)'([А-ЯЁ][^']+)'/gu)) {
      assert.notEqual(I18n.error(message), message);
    }
  }
  assert.equal(I18n.t('paid',{paid:12,due:90}),'Paid 12 ₽. Another 90 ₽ will come out of future sales.');
});

test('automatic selection prefers GeoIP, then browser preferences and English', () => {
  const {resolve} = I18n;
  assert.equal(resolve(['en-US'], 'auto', 'RU'), 'ru');
  assert.equal(resolve(['ru'], 'auto', 'BR'), 'pt');
  assert.equal(resolve(['ru'], 'de', 'BR'), 'de');
  assert.equal(resolve(['fr-CA','en'], 'auto', 'CA'), 'fr');
  assert.equal(resolve(['ja'], 'auto', 'CA'), 'en');
  assert.equal(resolve(['zh-CN'], 'auto', 'TW'), 'zh-Hant');
  assert.equal(resolve(['zh-TW'], 'auto', 'CN'), 'zh');
  assert.equal(resolve(['de'], 'auto', 'KZ'), 'ru');
  assert.equal(resolve(['ja'], 'auto', 'FI'), 'ja');
  assert.equal(resolve(['es'], 'auto', 'ZZ'), 'es');
  assert.equal(resolve(['fi'], 'auto', null), 'en');
});
