/// <reference types="vitest/jsdom" />

import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach } from 'vitest';

// Vitest's jsdom bridge can leave Node's built-in storage globals in place.
// Give each test file the browser storage belonging to its own jsdom window.
const storageKeys = ['localStorage', 'sessionStorage'] as const;
const jsdomWindow = jsdom.window;
const originalStorage = storageKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
for (const key of storageKeys) {
  Object.defineProperty(globalThis, key, { configurable: true, get: () => jsdomWindow[key] });
}

afterEach(() => {
  cleanup();
  for (const key of storageKeys) jsdomWindow[key].clear();
});

afterAll(() => {
  for (const [key, descriptor] of originalStorage) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
