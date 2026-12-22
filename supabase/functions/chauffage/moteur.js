// Moteur de règles du chauffage. Module PUR (ni réseau, ni Deno, ni navigateur) :
// utilisé par la fonction Supabase « chauffage » (envoi à Netatmo) et par l'application (aperçu).
//
// Entrées : jours du planning, séjours des grands-parents, absences individuelles, périodes « Maison vide », visites,
// réglages. Sortie : pour chaque jour, une liste de créneaux {debut 'HH:MM', min, zone, temp}
// couvrant 00:00 → 24:00, en heure locale de Paris, arrondis au quart d'heure.
//
// Les heures programmées sont celles où la température doit être ATTEINTE : le thermostat
// Netatmo anticipe lui-même la mise en chauffe.
import { VACANCES_ZONE_A, decalerJours, jourSemaineIso, jourEcole, periodeVacances, ferie } from '../_shared/calendrier.js';
import { FAMILLE, JOUR_MIN, enMinutes, plageDuJour, plagesAbsence, estDans } from '../_shared/absences.js';

export { enMinutes };

export const FUSEAU = 'Europe/Paris';
export const NOM_PLANNING = 'Auto – Appli';
export const JOURS_FENETRE = 7;
export const SEUIL_ABSENCE_LONGUE_JOURS = 7;

// Réglages du chauffage par défaut (doc reglages/chauffage, modifiables dans l'application)
export const CHAUFFAGE_DEFAUT = {
  temperatures: { confort: 19, eco: 16, nuit: 17, horsGel: 7, bonusGP: 1, visite: 20 },
  nuit: '21:00', // passage en Nuit chaque soir
  lever: { ecole: '07:00', libre: '08:00' }, // libre : mercredi, week-end, vacances, fériés
  leverPoste: { moi: '05:00', julie: '05:30' }, // lever un jour de poste du matin
  postesMatin: ['M'], // postes qui font lever tôt (et faire la sieste un jour d'école)
  seuilNuitMin: 90, // après le départ du matin, retour en Nuit si les autres dorment plus longtemps
  ecole: { debut: '08:30', fin: '16:30' }, // Martin à l'école
  siesteJusqua: '16:00', // un jour d'école, retour d'un poste du matin : sieste jusqu'à…
  maisonVide: { mode: 'eco', repriseAvantRetourH: 3 }, // mode 'eco' ou 'hg'
  boost: { delta: 2, dureeMin: 120 }, // bouton « + chaud maintenant »
  piece: 'Salon',
};

// Recopie des réglages par défaut de l'application (src/moteur/reglages.js), limitée à ce qui sert
// ici : un test vérifie qu'ils restent identiques.
export const DEFAUTS_PLANNING = {
  noms: { moi: 'Julien', julie: 'Julie', martin: 'Martin' },
  postes: {
    M: { debut: '06:15', fin: '14:15' },
    S: { debut: '13:15', fin: '21:15' },
    M2: { debut: '08:30', fin: '16:30' },
    F: { debut: '09:00', fin: '17:00' },
    R: { debut: '', fin: '' },
    CA: { debut: '', fin: '' },
  },
  trajetMin: 15,
  joursEcole: [1, 2, 4, 5],
};

export const ADULTES = ['moi', 'julie'];

// Zones : libellé, couleur dans l'aperçu, type de zone Netatmo (0 Confort, 1 Nuit, 5 Éco, 4 personnalisée)
export const ZONES = {
  confort: { libelle: 'Confort', couleur: '#e8833a' },
  eco: { libelle: 'Éco', couleur: '#5aa469' },
  nuit: { libelle: 'Nuit', couleur: '#4a5d9d' },
  gp: { libelle: 'Grands-parents', couleur: '#c0392b' },
  visite: { libelle: 'Visite', couleur: '#9b59b6' },
  absence: { libelle: 'Maison vide', couleur: '#95a5a6' },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');

export const enHeure = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const borne = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

const estObjet = (o) => o && typeof o === 'object' && !Array.isArray(o);
function fusion(def, val) {
  if (val === undefined || val === null) return def;
  if (!estObjet(def) || !estObjet(val)) return val;
  const out = { ...def };
  for (const k of Object.keys(val)) out[k] = fusion(def[k], val[k]);
  return out;
}

export function reglagesChauffage(enregistres) {
  return fusion(structuredClone(CHAUFFAGE_DEFAUT), estObjet(enregistres) ? enregistres : {});
}

// Réglages du planning (doc reglages/regles) utiles au chauffage, fusionnés avec les défauts
export function reglesPlanning(enregistres) {
  const e = estObjet(enregistres) ? enregistres : {};
  const postes = {};
  const pe = estObjet(e.postes) ? e.postes : {};
  for (const c of new Set([...Object.keys(DEFAUTS_PLANNING.postes), ...Object.keys(pe)])) {
    postes[c] = { ...(DEFAUTS_PLANNING.postes[c] || {}), ...(pe[c] || {}) };
  }
  return {
    noms: { ...DEFAUTS_PLANNING.noms, ...(estObjet(e.noms) ? e.noms : {}) },
    postes,
    trajetMin: Number.isFinite(e.trajetMin) ? e.trajetMin : DEFAUTS_PLANNING.trajetMin,
    joursEcole: Array.isArray(e.joursEcole) ? e.joursEcole : DEFAUTS_PLANNING.joursEcole,
    vacances: Array.isArray(e.vacances) ? e.vacances : VACANCES_ZONE_A,
  };
}

// Températures de chaque zone (pas de 0,5 °C, entre 7 et 30 °C comme le thermostat)
export const arrondiTemp = (x) => borne(Math.round(Number(x) * 2) / 2, 7, 30);

export function temperatures(C) {
  const t = C.temperatures;
  const r = arrondiTemp;
  return {
    confort: r(t.confort),
    eco: r(t.eco),
    nuit: r(t.nuit),
    gp: r(Number(t.confort) + Number(t.bonusGP)),
    horsGel: r(t.horsGel),
    visite: r(t.visite),
  };
}

// ---------------------------------------------------------------------------
// Présence
// ---------------------------------------------------------------------------

export function grandsParentsLe(date, periodes = []) {
  const p = (periodes || []).find((g) => g && !g.deleted && g.debut && g.fin && date >= g.debut && date <= g.fin);
  return p ? Math.max(0, Number(p.nb ?? 2)) : 0;
}

const remplir = (tab, a, b, v) => { for (let m = Math.max(0, a); m < Math.min(JOUR_MIN, b); m++) tab[m] = v; };

// Qui est éveillé à la maison, minute par minute.
// → { present: bool[1440], auLogis: bool[1440] (éveillé ou endormi), tousAbsents: bool[1440],
//     leverGeneral, premierLever, ecole, gp, ... }
export function presenceDuJour(date, jour, R, C, periodesGP, absences) {
  const ecole = jourEcole(date, R.vacances, R.joursEcole);
  const nbGP = grandsParentsLe(date, periodesGP);
  const absence = Object.fromEntries(FAMILLE.map((q) => [q, plagesAbsence(date, q, absences)]));
  const absentA = (qui, m) => estDans(absence[qui], m);
  // Sans Martin, pas de lever « jour d'école »
  const leverEcole = ecole && !absentA('martin', enMinutes(C.lever.ecole) ?? 420);
  const leverGeneral = enMinutes(leverEcole ? C.lever.ecole : C.lever.libre) ?? 420;
  const nuit = enMinutes(C.nuit) ?? 1260;
  const trajet = Number(R.trajetMin) || 0;
  const present = new Array(JOUR_MIN).fill(false);
  const auLogis = new Array(JOUR_MIN).fill(nbGP > 0);
  const leves = []; // réveils de ceux qui ont dormi à la maison
  if (nbGP > 0 || !absentA('martin', leverGeneral)) leves.push(leverGeneral);
  const details = {};

  for (const qui of ADULTES) {
    const code = jour?.[qui] || '';
    const p = R.postes[code];
    const debut = enMinutes(p?.debut);
    const fin = enMinutes(p?.fin);
    const travaille = debut != null && fin != null;
    const matin = travaille && (C.postesMatin || []).includes(code);
    const reveil = matin ? Math.min(enMinutes(C.leverPoste?.[qui]) ?? leverGeneral, leverGeneral) : leverGeneral;
    if (!absentA(qui, reveil)) leves.push(reveil);
    const moi = new Array(JOUR_MIN).fill(false);
    const la = new Array(JOUR_MIN).fill(true);
    remplir(moi, reveil, nuit, true);
    if (travaille) {
      const depart = debut - trajet;
      const retour = fin > debut ? fin + trajet : JOUR_MIN; // poste de nuit : absent jusqu'à minuit
      remplir(moi, depart, retour, false);
      remplir(la, depart, retour, false);
      // Sieste quand Martin n'est pas à la maison : à l'école, ou absent
      if (matin && (ecole || absentA('martin', retour))) remplir(moi, retour, enMinutes(C.siesteJusqua) ?? retour, false); // sieste
    }
    for (const [a, b] of absence[qui]) { remplir(moi, a, b, false); remplir(la, a, b, false); }
    details[qui] = { code, travaille, reveil };
    for (let m = 0; m < JOUR_MIN; m++) { present[m] ||= moi[m]; auLogis[m] ||= la[m]; }
  }

  // Martin : à la maison sauf à l'école (le mercredi et le week-end, il peut rester seul de 13h à
  // 14h15 : la maison est alors occupée).
  const martin = new Array(JOUR_MIN).fill(false);
  remplir(martin, leverGeneral, nuit, true);
  const martinLa = new Array(JOUR_MIN).fill(true);
  if (ecole) {
    for (const t of [martin, martinLa]) remplir(t, enMinutes(C.ecole.debut) ?? 510, enMinutes(C.ecole.fin) ?? 990, false);
  }
  for (const [a, b] of absence.martin) { remplir(martin, a, b, false); remplir(martinLa, a, b, false); }
  for (let m = 0; m < JOUR_MIN; m++) { present[m] ||= martin[m]; auLogis[m] ||= martinLa[m]; }

  // Grands-parents : à la maison toute la journée
  if (nbGP > 0) remplir(present, leverGeneral, nuit, true);

  // Toute la famille est partie (et pas de grands-parents) : la maison est vide, nuit comprise
  const tousAbsents = Array.from({ length: JOUR_MIN }, (_, m) => !nbGP && FAMILLE.every((q) => absentA(q, m)));

  return {
    present, auLogis, tousAbsents, ecole, nbGP, leverGeneral, nuit, details,
    premierLever: leves.length ? Math.min(...leves) : leverGeneral,
    absents: FAMILLE.filter((q) => absence[q].length).map((qui) => ({ qui, plages: absence[qui] })),
    vacances: !!periodeVacances(date, R.vacances), ferie: ferie(date),
  };
}

// ---------------------------------------------------------------------------
// Créneaux d'un jour
// ---------------------------------------------------------------------------

/**
 * @param {string} date 'AAAA-MM-JJ'
 * @param {object} ctx { jours: {date: {moi, julie}}, gp: [{debut, fin, nb}], absences: [{qui: [],
 *   debut, heureDepart, fin, heureRetour}], maisonVide: [{debut,
 *   heureDepart, fin, heureRetour}], visites: [{date, debut, fin, temp}], R: reglesPlanning(),
 *   C: reglagesChauffage() }
 * @returns {{date, creneaux: {debut, min, zone, temp}[], infos}}
 */
export function creneauxDuJour(date, ctx) {
  const R = ctx.R || reglesPlanning();
  const C = ctx.C || reglagesChauffage();
  const T = temperatures(C);
  const jour = ctx.jours?.[date] || {};
  const P = presenceDuJour(date, jour, R, C, ctx.gp, ctx.absences);
  const zoneOccupee = P.nbGP > 0 ? 'gp' : 'confort';

  // 1. Zones de base : Nuit, occupé (Confort ou GP), inoccupé (Éco)
  const z = new Array(JOUR_MIN);
  for (let m = 0; m < JOUR_MIN; m++) {
    if (m < P.premierLever || m >= P.nuit) z[m] = 'nuit';
    else if (P.present[m]) z[m] = zoneOccupee;
    else z[m] = m < P.leverGeneral && P.auLogis[m] ? 'trou' : 'eco'; // trou : les autres dorment
  }
  // 2. Départ du matin alors que les autres dorment : Nuit si l'écart dépasse le seuil, sinon on
  //    reste en Confort.
  for (let m = 0; m < JOUR_MIN;) {
    if (z[m] !== 'trou') { m++; continue; }
    let f = m;
    while (f < JOUR_MIN && z[f] === 'trou') f++;
    remplir(z, m, f, f - m > (Number(C.seuilNuitMin) || 0) ? 'nuit' : zoneOccupee);
    m = f;
  }
  // 3. Tous absents en même temps, puis Maison vide (prioritaires sur le planning)
  for (let m = 0; m < JOUR_MIN; m++) if (P.tousAbsents[m]) z[m] = 'absence-eco';
  const zAbsence = C.maisonVide?.mode === 'hg' ? 'absence-hg' : 'absence-eco';
  for (const v of ctx.maisonVide || []) {
    if (!v || v.deleted) continue;
    const p = plageDuJour(date, v.debut, v.heureDepart || '00:00', v.fin, v.heureRetour || '18:00');
    if (p) remplir(z, p[0], p[1], zAbsence);
  }
  // 4. Visites (prioritaires sur tout le reste)
  for (const v of ctx.visites || []) {
    if (!v || v.deleted || v.date !== date) continue;
    const a = enMinutes(v.debut), b = enMinutes(v.fin);
    if (a == null || b == null || b <= a) continue;
    const t = v.temp == null || v.temp === '' || !Number.isFinite(Number(v.temp)) ? T.visite : arrondiTemp(v.temp);
    remplir(z, a, b, `visite:${t}`);
  }

  const creneaux = arrondir(segments(z), (cle) => tempDe(cle, T)).map(([min, cle]) => {
    const [zone, extra] = cle.split(/[-:]/);
    return { debut: enHeure(min), min, zone, temp: tempDe(cle, T), ...(zone === 'absence' ? { mode: extra } : {}) };
  });
  return {
    date,
    creneaux,
    infos: {
      jourSemaine: jourSemaineIso(date), ecole: P.ecole, vacances: P.vacances, ferie: P.ferie, gp: P.nbGP,
      lever: enHeure(P.premierLever), moi: jour.moi || '', julie: jour.julie || '',
      absents: P.absents,
    },
  };
}

function tempDe(cle, T) {
  if (cle.startsWith('visite:')) return Number(cle.slice(7));
  if (cle === 'absence-hg') return T.horsGel;
  if (cle === 'absence-eco') return T.eco;
  return T[cle];
}

// [[debut, cle], …] à partir d'un tableau minute par minute
function segments(z) {
  const out = [];
  for (let m = 0; m < z.length; m++) if (m === 0 || z[m] !== z[m - 1]) out.push([m, z[m]]);
  return out;
}

// Arrondi au quart d'heure : une montée en température est avancée (quart d'heure inférieur), une
// baisse est retardée (quart d'heure supérieur), pour ne jamais avoir froid à cause de l'arrondi.
// Les créneaux devenus vides disparaissent ; deux créneaux identiques voisins sont fusionnés.
export function arrondir(segs, temp) {
  const arr = segs.map(([m, cle], i) => {
    if (i === 0) return [0, cle];
    const monte = temp(cle) > temp(segs[i - 1][1]);
    return [monte ? Math.floor(m / 15) * 15 : Math.min(JOUR_MIN, Math.ceil(m / 15) * 15), cle];
  });
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const fin = i + 1 < arr.length ? arr[i + 1][0] : JOUR_MIN;
    if (fin <= arr[i][0]) continue; // créneau absorbé par l'arrondi
    // une montée avancée peut recouvrir entièrement le créneau précédent : il disparaît
    while (out.length && out[out.length - 1][0] >= arr[i][0]) out.pop();
    if (out.length && out[out.length - 1][1] === arr[i][1]) continue;
    out.push(arr[i]);
  }
  if (!out.length || out[0][0] !== 0) out.unshift([0, segs[0][1]]);
  return out;
}

// ---------------------------------------------------------------------------
// Fenêtre glissante et conversion Netatmo
// ---------------------------------------------------------------------------

export function septJours(aujourdhui, ctx, n = JOURS_FENETRE) {
  return Array.from({ length: n }, (_, i) => creneauxDuJour(decalerJours(aujourdhui, i), ctx));
}

// Identifiants (entiers) et types des zones Netatmo
const ZONES_NETATMO = {
  confort: { id: 0, type: 0, name: 'Confort' },
  nuit: { id: 1, type: 1, name: 'Nuit' },
  eco: { id: 2, type: 5, name: 'Éco' },
  gp: { id: 3, type: 4, name: 'Grands-parents' },
  horsGel: { id: 4, type: 4, name: 'Hors-gel' },
};

/**
 * Convertit les jours calculés (aujourd'hui + 6 jours) en planning hebdomadaire Netatmo.
 * La semaine type commence le lundi à 00:00 : chaque jour va dans son jour de la semaine
 * (m_offset = minutes depuis lundi 00:00, heure locale de la maison).
 * → { timetable: [{zone_id, m_offset}], zones: [{id, name, type, rooms}], hg_temp, away_temp }
 */
export function versNetatmo(jours, { roomId, C }) {
  const T = temperatures(C || reglagesChauffage());
  const zones = new Map();
  const zoneDe = (cle, def, temp) => {
    if (!zones.has(cle)) zones.set(cle, { id: def.id, name: def.name, type: def.type, rooms: [{ id: String(roomId), therm_setpoint_temperature: temp }] });
    return zones.get(cle).id;
  };
  for (const k of ['confort', 'nuit', 'eco']) zoneDe(k, ZONES_NETATMO[k], T[k]); // zones standard toujours présentes
  const visites = [];
  const idZone = (c) => {
    if (c.zone === 'absence') return c.mode === 'hg' ? zoneDe('horsGel', ZONES_NETATMO.horsGel, c.temp) : zoneDe('eco', ZONES_NETATMO.eco, T.eco);
    if (c.zone === 'visite') {
      if (!visites.includes(c.temp)) visites.push(c.temp);
      return zoneDe(`visite:${c.temp}`, { id: 10 + visites.indexOf(c.temp), type: 4, name: `Visite ${String(c.temp).replace('.', ',')} °C` }, c.temp);
    }
    return zoneDe(c.zone, ZONES_NETATMO[c.zone], c.temp);
  };

  const entrees = [];
  const vus = new Set();
  for (const j of jours) {
    const lundiZero = (jourSemaineIso(j.date) + 6) % 7; // lundi = 0
    if (vus.has(lundiZero)) throw new Error(`Deux jours tombent le même jour de la semaine (${j.date})`);
    vus.add(lundiZero);
    for (const c of j.creneaux) entrees.push({ zone_id: idZone(c), m_offset: lundiZero * JOUR_MIN + c.min });
  }
  entrees.sort((a, b) => a.m_offset - b.m_offset);
  const timetable = [];
  for (const e of entrees) {
    if (timetable.length && timetable[timetable.length - 1].zone_id === e.zone_id) continue;
    timetable.push(e);
  }
  if (!timetable.length || timetable[0].m_offset !== 0) {
    // jour manquant : la semaine doit commencer le lundi à 00:00
    timetable.unshift({ zone_id: ZONES_NETATMO.nuit.id, m_offset: 0 });
  }
  return {
    timetable,
    zones: [...zones.values()].sort((a, b) => a.id - b.id),
    hg_temp: T.horsGel,
    away_temp: T.eco,
  };
}

// ---------------------------------------------------------------------------
// Heure de Paris (changements d'heure compris)
// ---------------------------------------------------------------------------

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// Date et heure à Paris d'un instant → { date 'AAAA-MM-JJ', heure 'HH:MM', min }
export function partiesParis(instant) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  const heure = `${p.hour}:${p.minute}`;
  return { date: `${p.year}-${p.month}-${p.day}`, heure, min: enMinutes(heure) };
}

export function dateParis(maintenant = new Date(), n = 0) {
  return decalerJours(partiesParis(maintenant).date, n);
}

// Instant (ms) correspondant à une date et une heure de Paris. Une heure qui n'existe pas (passage à
// l'heure d'été, 2h–3h) est décalée d'une heure plus tard ; une heure qui existe deux fois (passage à
// l'heure d'hiver, 2h–3h) prend la première.
export function instantParis(date, heure = '00:00') {
  const [a, mo, j] = date.split('-').map(Number);
  const [h, mi] = heure.split(':').map(Number);
  const voulu = Date.UTC(a, mo - 1, j, h, mi);
  let t = voulu - 2 * 3600_000; // Paris est en avance de 1 h ou 2 h sur UTC : on part du plus tôt
  for (let i = 0; i < 3; i++) {
    const p = partiesParis(t);
    const [pa, pmo, pj] = p.date.split('-').map(Number);
    const vu = Date.UTC(pa, pmo - 1, pj, Math.floor(p.min / 60), p.min % 60);
    if (vu === voulu) return t;
    t += voulu - vu;
  }
  return t;
}

// ---------------------------------------------------------------------------
// Maison vide longue (> 7 jours) : mode absent / hors-gel avec heure de fin
// ---------------------------------------------------------------------------

export function bornesAbsence(v) {
  if (!v || v.deleted || !DATE.test(v.debut || '') || !DATE.test(v.fin || '')) return null;
  const depart = instantParis(v.debut, v.heureDepart || '00:00');
  const retour = instantParis(v.fin, v.heureRetour || '18:00');
  return retour > depart ? { depart, retour } : null;
}

export function estLongue(v) {
  const b = bornesAbsence(v);
  return !!b && b.retour - b.depart > SEUIL_ABSENCE_LONGUE_JOURS * 86400_000;
}

/**
 * Période longue en cours à `maintenant` → { id, mode: 'away'|'hg', fin (ms) }, sinon null.
 * Le mode se termine un peu avant le retour (repriseAvantRetourH) : le planning reprend alors la
 * main (Éco jusqu'au retour, puis Confort à l'heure du retour, que le thermostat anticipe).
 */
export function absenceLongueEnCours(periodes, maintenant, C) {
  const t = +maintenant;
  const reprise = (Number(C.maisonVide?.repriseAvantRetourH) || 0) * 3600_000;
  for (const v of periodes || []) {
    if (!estLongue(v)) continue;
    const b = bornesAbsence(v);
    const fin = Math.max(b.depart, b.retour - reprise);
    if (t >= b.depart && t < fin) return { id: v.id, mode: C.maisonVide?.mode === 'hg' ? 'hg' : 'away', fin };
  }
  return null;
}

// Prochain début d'une période longue (ms), pour réveiller la synchronisation à ce moment-là
export function prochainDepartLong(periodes, maintenant) {
  const t = +maintenant;
  const departs = (periodes || []).filter(estLongue).map((v) => bornesAbsence(v).depart).filter((d) => d > t);
  return departs.length ? Math.min(...departs) : null;
}
