import { setupCounter } from './counter.js';

setupCounter(document.querySelector('#counter'));

// Locale files are chosen at runtime by name.
const lang = navigator.language.startsWith('fr') ? 'fr' : 'en';
import(`./locales/${lang}.js`).then((m) => {
  document.querySelector('#hello').textContent = m.default.hello;
});
