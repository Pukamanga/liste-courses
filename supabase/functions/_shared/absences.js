// Absences individuelles (Martin chez sa grand-mère, week-end de Julie…) : source unique, utilisée
// par les repas (src/moteur/regles.js) et par le chauffage (supabase/functions/chauffage/moteur.js).
// Module pur. Une absence : { qui: ['moi'|'julie'|'martin', …], debut, heureDepart, fin, heureRetour, motif }.
// Les heures sont celles du départ de la maison et du retour à la maison.

export const FAMILLE = ['moi', 'julie', 'martin'];

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const JOUR_MIN = 1440;

export function enMinutes(h) {
  if (h === '24:00') return JOUR_MIN;
  if (!HEURE.test(h || '')) return null;
  const [a, b] = h.split(':').map(Number);
  return a * 60 + b;
}

// Plage [debut, fin) en minutes d'une période datée, restreinte au jour `date` (ou null)
export function plageDuJour(date, dDebut, hDebut, dFin, hFin) {
  if (!DATE.test(dDebut || '') || !DATE.test(dFin || '') || date < dDebut || date > dFin) return null;
  const a = date === dDebut ? (enMinutes(hDebut) ?? 0) : 0;
  const b = date === dFin ? (enMinutes(hFin) ?? JOUR_MIN) : JOUR_MIN;
  return b > a ? [a, b] : null;
}

// Plages d'absence d'une personne ce jour-là, triées et fusionnées : [[debut, fin), …] en minutes
export function plagesAbsence(date, qui, absences) {
  const plages = (absences || [])
    .filter((a) => a && !a.deleted && Array.isArray(a.qui) && a.qui.includes(qui))
    .map((a) => plageDuJour(date, a.debut, a.heureDepart, a.fin, a.heureRetour))
    .filter(Boolean)
    .sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of plages) {
    const d = out[out.length - 1];
    if (d && a <= d[1]) d[1] = Math.max(d[1], b);
    else out.push([a, b]);
  }
  return out;
}

export const estDans = (plages, min) => plages.some(([a, b]) => min >= a && min < b);
export const touche = (plages, debut, fin) => plages.some(([a, b]) => a < fin && debut < b);
export const touteLaJournee = (plages) => plages.length === 1 && plages[0][0] === 0 && plages[0][1] === JOUR_MIN;
