import { dictionaries } from '../src/i18n/locales/index.ts';
import { domains as enDomains } from '../src/i18n/locales/en-US/index.ts';
import { domains as zhDomains } from '../src/i18n/locales/zh-CN/index.ts';

const problems = [];
for (const [locale, domains] of Object.entries({ 'zh-CN': zhDomains, 'en-US': enDomains })) {
  const seen = new Map();
  for (const [domain, messages] of Object.entries(domains)) {
    for (const [key, message] of Object.entries(messages)) {
      if (seen.has(key)) problems.push(`${locale}: duplicate ${key} in ${seen.get(key)} and ${domain}`);
      seen.set(key, domain);
      if (typeof message !== 'string' || !message.trim()) problems.push(`${locale}: empty or invalid ${key}`);
    }
  }
}

const placeholders = (message) => [...new Set(message.match(/\{\w+\}/g))].sort().join(' ');
const zh = dictionaries['zh-CN'];
const en = dictionaries['en-US'];
const keys = new Set([...Object.keys(zh), ...Object.keys(en)]);
if (!keys.size) problems.push('Both locale dictionaries are empty');
for (const key of keys) {
  if (!Object.hasOwn(zh, key)) problems.push(`zh-CN: missing ${key}`);
  else if (!Object.hasOwn(en, key)) problems.push(`en-US: missing ${key}`);
  else if (typeof zh[key] === 'string' && typeof en[key] === 'string' && placeholders(zh[key]) !== placeholders(en[key])) {
    problems.push(`${key}: interpolation placeholders do not match`);
  }
}

if (problems.length) {
  console.error(`i18n parity failed:\n${problems.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`i18n parity passed: ${keys.size} keys per locale, 0 missing keys, 0 empty translations`);
}
