// Prove sulle pagine vere del prototipo (Chromium), contro il Supabase LOCALE su Docker. MAI il database vero.
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.mjs/,
  globalSetup: './e2e/prepara.mjs',
  fullyParallel: false, workers: 1,           // un solo database condiviso: le prove vanno una dopo l'altra
  timeout: 60000, expect: { timeout: 10000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:8090', locale: 'it-IT', timezoneId: 'Europe/Rome', trace: 'retain-on-failure' },
  webServer: { command: 'node e2e/server-statico.mjs', url: 'http://localhost:8090/login.html', reuseExistingServer: true, timeout: 20000 }
});
