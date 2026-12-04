import type { ServerResponse } from '../types/ui';

// Campi di una risposta di JSONProgress mentre il job e' ancora vivo (CORE,
// JSONProgressCommand: {progress, trackAsynchJob}, piu' millisToRestart quando
// il servizio sta per ripartire). Tutto il resto e' il risultato del comando:
// pagina rifatta, errori, domande (SXADV-6349).
const JOB_POLL_KEYS = new Set(['progress', 'trackAsynchJob', 'millisToRestart']);

/**
 * Vero se la risposta di JSONProgress dice soltanto "sto ancora lavorando".
 * progress -1 o 100 non bastano a chiudere l'attesa: il thread puo' essere
 * ancora vivo a rendere la pagina, e il risultato arriva alla risposta dopo.
 */
export function isJobStillRunning(resp: ServerResponse): boolean {
  if (!resp.trackAsynchJob) return false;
  return Object.keys(resp).every((k) => JOB_POLL_KEYS.has(k));
}
