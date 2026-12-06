// Prima delle prove Playwright: Supabase locale con schema + dati finti. Dopo: di nuovo solo i dati finti (pulizia).
import { preparaLocale } from '../support/prepara-locale.mjs';
export default async function () {
  await preparaLocale({ conDati: true, log: () => {} });
  return async () => { await preparaLocale({ conDati: true, log: () => {} }); };
}
