// Absences individuelles : règles communes avec le chauffage + libellés de l'interface.
import { touteLaJournee, JOUR_MIN } from '../../supabase/functions/_shared/absences.js';
import { enHeure } from './dates.js';

export { FAMILLE, plagesAbsence, estDans, touche, touteLaJournee } from '../../supabase/functions/_shared/absences.js';

export const accordAbsent = (qui) => (qui === 'julie' ? 'absente' : 'absent');

const moment = ([a, b]) => {
  if (a > 0 && b < JOUR_MIN) return `de ${enHeure(a)} à ${enHeure(b)}`;
  return a > 0 ? `à partir de ${enHeure(a)}` : `jusqu’à ${enHeure(b)}`;
};

// « Martin absent », « Julie absente à partir de 18:00 »
export function libelleAbsence(qui, plages, noms) {
  const base = `${noms[qui]} ${accordAbsent(qui)}`;
  return touteLaJournee(plages) ? base : `${base} ${plages.map(moment).join(' et ')}`;
}
