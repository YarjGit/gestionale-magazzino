import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    globalSetup: ['./support/avvio-globale.js'],
    include: ['prove/**/*.test.js'],
    fileParallelism: false,        // un solo database di prova condiviso: i file di prova girano uno dopo l'altro
    testTimeout: 300000, hookTimeout: 120000
  }
});
