// Chauffage : aperçu calculé dans l'application (même moteur que la fonction Supabase) et dialogue
// avec la fonction « chauffage », seule à parler à Netatmo (aucun jeton Netatmo dans l'application).
import { supabase } from './sync.js';
import { donnees, doc, mettre } from './store.js';
import { reglages } from './calcul.js';
import { reglagesChauffage, septJours, dateParis } from '../supabase/functions/chauffage/moteur.js';

const FONCTION = 'chauffage';

export function reglagesChauffageActuels() {
  return reglagesChauffage(doc('reglages', 'chauffage'));
}

// Enregistre une clé de premier niveau des réglages du chauffage
export function majChauffage(cle, valeur) {
  mettre('reglages', 'chauffage', { ...(doc('reglages', 'chauffage') || {}), [cle]: valeur });
}

const liste = (coll) => Object.entries(donnees(coll)).map(([id, d]) => ({ id, ...d }));
export const periodesMaisonVide = () => liste('maisonvide').sort((a, b) => (a.debut || '').localeCompare(b.debut || ''));
export const visites = () => liste('visites').sort((a, b) => `${a.date}${a.debut}`.localeCompare(`${b.date}${b.debut}`));

// Les 7 prochains jours tels qu'ils seront envoyés au thermostat
export function apercu(maintenant = new Date()) {
  return septJours(dateParis(maintenant), {
    jours: donnees('jours'),
    gp: liste('gp'),
    absences: liste('absences'),
    maisonVide: liste('maisonvide'),
    visites: liste('visites'),
    R: reglages(),
    C: reglagesChauffageActuels(),
  });
}

async function appeler(action, extra = {}) {
  if (!supabase) throw new Error('Supabase n’est pas configuré (mode local).');
  const { data, error } = await supabase.functions.invoke(FONCTION, { body: { action, ...extra } });
  if (error) {
    let message = error.message;
    try { message = (await error.context.json()).erreur || message; } catch { /* réponse non JSON */ }
    if (/Failed to send|NOT_FOUND|404/i.test(`${message} ${error.context?.status || ''}`)) {
      message = 'La fonction « chauffage » n’est pas encore déployée sur Supabase (voir le README).';
    }
    throw new Error(message);
  }
  return data;
}

export const statutChauffage = () => appeler('statut');
export const synchroniserChauffage = () => appeler('synchroniser');
export const decouvrirMaison = () => appeler('decouvrir');
export const changerPilotage = (actif) => appeler('pilotage', { actif });
export const plusChaud = () => appeler('boost');
export const annulerPlusChaud = () => appeler('annuler_boost');
