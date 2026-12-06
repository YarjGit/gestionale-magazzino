// Prove sulle pagine della versione Angular (ng serve, configurazione development = Supabase LOCALE). MAI il database vero.
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e-angular',
  testMatch: /.*\.spec\.mjs/,
  globalSetup: './e2e/prepara.mjs',
  fullyParallel: false, workers: 1,
  timeout: 60000, expect: { timeout: 15000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4200', locale: 'it-IT', timezoneId: 'Europe/Rome', trace: 'retain-on-failure' },
  webServer: { command: 'npx ng serve --port 4200', cwd: '../frontend-angular', url: 'http://localhost:4200', reuseExistingServer: true, timeout: 240000 }
});
