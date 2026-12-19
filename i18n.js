'use strict';

const I18n = (() => {
  const languages = {
    en:'English', ru:'Русский', es:'Español', pt:'Português', fr:'Français', de:'Deutsch',
    it:'Italiano', pl:'Polski', uk:'Українська', tr:'Türkçe', ar:'العربية', hi:'हिन्दी',
    nl:'Nederlands', sv:'Svenska', fa:'فارسی', ur:'اردو', bn:'বাংলা', vi:'Tiếng Việt', th:'ไทย',
    id:'Bahasa Indonesia', zh:'简体中文', 'zh-Hant':'繁體中文', ja:'日本語', ko:'한국어',
  };
  const storageKey = 'depth-signal-language';
  const packs = new Map();
  const errors = new Map();
  let active = 'en', locale = 'en', preference = 'auto';

  // The first language is the default when no browser preference matches a local language.
  const multilingual = {
    CA:['en','fr'], BE:['nl','fr','de'], CH:['de','fr','it'], LU:['fr','de'],
    IN:['hi','en','bn','ur'], PK:['ur','en'], SG:['en','zh'], HK:['zh-Hant','en'],
    MO:['zh-Hant','pt'], MA:['ar','fr'], DZ:['ar','fr'], TN:['ar','fr'], LB:['ar','fr','en'],
    AE:['ar','en'], QA:['ar','en'], PH:['en'], CM:['fr','en'], FI:['fi','sv'],
  };

  function browserMatch(preferences, choices) {
    for (const tag of preferences) {
      try {
        const lang = new Intl.Locale(tag);
        if (!Object.hasOwn(languages,lang.language)) continue;
        const traditional = lang.language === 'zh' && lang.maximize().script === 'Hant';
        const code = traditional ? 'zh-Hant' : lang.language;
        if (!choices || choices.includes(code)) return {code,tag:lang.baseName};
      } catch { /* Skip malformed language tags. */ }
    }
  }

  function match(preferences, override, country) {
    if (Object.hasOwn(languages,override)) return {code:override,tag:override};
    if (typeof country === 'string' && /^[A-Z]{2}$/.test(country) && country !== 'ZZ') {
      const choices = multilingual[country];
      const preferred = choices && browserMatch(preferences,choices);
      if (preferred) return preferred;
      // Use the browser's CLDR likely subtags for the primary language and script.
      const regional = new Intl.Locale('und-' + country).maximize();
      const code = choices?.[0] ?? (['BY','KZ','KG'].includes(country) ? 'ru' :
        regional.script === 'Hant' ? 'zh-Hant' : regional.language);
      if (Object.hasOwn(languages,code)) return {code,tag:code + '-' + country};
    }
    return browserMatch(preferences) ?? {code:'en',tag:'en'};
  }

  async function detectCountry() {
    if (!['https:','http:'].includes(location.protocol)) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),1000);
    try {
      const socket = document.querySelector('meta[name="coop-socket"]')?.content;
      const url = new URL('/country',socket || location.href);
      if (url.protocol === 'wss:') url.protocol = 'https:';
      if (url.protocol === 'ws:') url.protocol = 'http:';
      const response = await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',
        referrerPolicy:'no-referrer',signal:controller.signal});
      if (!response.ok) return null;
      const {country} = await response.json();
      return typeof country === 'string' && /^[A-Z]{2}$/.test(country) ? country : null;
    } catch { return null; }
    finally { clearTimeout(timeout); }
  }

  let lookup;
  if (typeof document !== 'undefined') {
    try {
      const stored = localStorage.getItem(storageKey);
      if (Object.hasOwn(languages,stored)) preference = stored;
    } catch {}
    // Start the lookup while the game scripts load. Never contact the server in manual mode.
    if (preference === 'auto') lookup = detectCountry();
  }

  function register(code, messages) {
    packs.set(code,messages);
    // Existing co-op servers send Russian error messages. Only translate known errors.
    if (code === 'ru') {
      for (const key of ['socket','disconnect','otherTab','timeout','offline','pending','tooMany','missing',
        'nameText','nameLength','roomFull','profiles','joinFirst','tooLong','empty','fast']) errors.set(messages[key],key);
    }
  }

  function t(key, params) {
    const text = packs.get(active)?.[key] ?? packs.get('en')?.[key] ?? packs.get('ru')?.[key] ?? key;
    return params ? text.replace(/\{(\w+)\}/g, (token,name) => params[name] ?? token) : text;
  }

  function load(code) {
    if (packs.has(code)) return Promise.resolve();
    // Classic scripts also work for standalone file:// games.
    return new Promise(resolve => {
      const script = document.createElement('script');
      const finish = () => { clearTimeout(timer); script.remove(); resolve(); };
      const timer = setTimeout(finish,4500);
      script.src = 'locales/' + code + '.js?v=' + document.querySelector('meta[name="game-release"]').content;
      script.onload = script.onerror = finish;
      document.head.append(script);
    });
  }

  function translate(params, automatic) {
    document.documentElement.lang = locale;
    document.documentElement.dir = ['ar','fa','ur'].includes(active) ? 'rtl' : 'ltr';
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n,params);
    for (const el of document.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label',t(el.dataset.i18nLabel,params));
    for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
    document.querySelector('#chat-log').dataset.empty = t('emptyChat');
    for (const select of document.querySelectorAll('.language-select')) {
      select.options[0].text = automatic ? t('auto') + ' · ' + languages[automatic] : t('auto');
      select.value = preference;
    }
  }

  async function start(params, onChange) {
    const selects = [...document.querySelectorAll('.language-select')];
    const browser = () => navigator.languages?.length ? navigator.languages : [navigator.language];
    async function apply(choice, initial = false) {
      for (const select of selects) select.disabled = true;
      const automatic = choice === 'auto';
      const country = automatic ? await (lookup ??= detectCountry()) : null;
      const {code,tag} = match(browser(),choice,country);
      for (const credit of document.querySelectorAll('.geo-credit')) credit.hidden = !country;
      await load(code);
      active = packs.has(code) ? code : 'en';
      locale = active === code ? tag : active;
      preference = choice === 'auto' ? 'auto' : active;
      translate(params, automatic ? active : null);
      if (!initial) {
        if (active === code) {
          try { localStorage.setItem(storageKey, preference); } catch {}
        }
        onChange();
      }
      for (const select of selects) select.disabled = false;
    }
    for (const select of selects) {
      select.add(new Option('Auto','auto'));
      for (const [code,name] of Object.entries(languages)) {
        const option = new Option(name,code);
        option.lang = code;
        option.dir = 'auto';
        select.add(option);
      }
      select.addEventListener('change', () => apply(select.value));
    }
    await apply(preference,true);
    document.documentElement.classList.remove('loading-language');
  }

  return {languages,register,t,start,resolve:(list,choice,country) => match(list,choice,country).code,
    error:message => errors.has(message) ? t(errors.get(message)) : message,
    get locale() { return locale; }};
})();

if (typeof module !== 'undefined') module.exports = I18n;
