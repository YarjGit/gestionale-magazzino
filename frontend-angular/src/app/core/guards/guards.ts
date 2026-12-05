import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { SedeService } from '../services/sede.service';
import { AvvisiService } from '../../shared/avvisi.service';
import { SEDI_SENZA_VENDITE } from '../layout/menu';

/** Serve l'accesso: senza sessione si va alla pagina di accesso, se non autorizzato alla pagina che lo spiega. */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.pronto();
  if (!auth.connesso()) return router.parseUrl('/accesso');
  const ok = auth.autorizzato() ?? (await auth.verificaAutorizzazione());
  return ok ? true : router.parseUrl('/non-autorizzato');
};

/** Le sedi senza vendite (Magazzino Centrale) non aprono le pagine delle vendite: si torna alla Dashboard con un avviso. */
export const venditeGuard: CanActivateFn = () => {
  const sede = inject(SedeService);
  if (!SEDI_SENZA_VENDITE.includes(sede.sedeId() ?? '')) return true;
  inject(AvvisiService).mostra(`${sede.sede()?.nome ?? 'Questa sede'} non fa vendite giornaliere (né negozio né e-commerce): si fanno dalle altre sedi`);
  return inject(Router).parseUrl('/dashboard');
};

/** Serve una sede di lavoro scelta (come la finestra "Da quale sede lavori oggi?" del prototipo). */
export const sedeGuard: CanActivateFn = () => {
  const sede = inject(SedeService);
  const router = inject(Router);
  return sede.sedeId() ? true : router.parseUrl('/scegli-sede');
};
