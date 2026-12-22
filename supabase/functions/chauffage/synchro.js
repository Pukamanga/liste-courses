// Logique de la fonction « chauffage », indépendante de Deno.
// `q(texte, parametres)` exécute une requête SQL et renvoie les lignes ; `netatmo` vient de netatmo.js.
//
// Principe de prudence : en cas d'échec de Netatmo, on ne supprime ni ne remplace rien. Le thermostat
// garde le dernier planning reçu, l'erreur est notée (état + journal) et on réessaie plus tard.
import {
  NOM_PLANNING, JOURS_FENETRE, reglagesChauffage, reglesPlanning, septJours, versNetatmo, dateParis,
  absenceLongueEnCours, prochainDepartLong, arrondiTemp, temperatures,
} from './moteur.js';
import { decalerJours } from '../_shared/calendrier.js';
import { ErreurNetatmo, analyserMaison, etatPiece, estPassagere, jetonPerime } from './netatmo.js';

const RETRY_PASSAGERE_MIN = 15; // Netatmo indisponible, quota…
const RETRY_AUTRE_MIN = 120; // configuration à corriger : on réessaie quand même de temps en temps
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function estMembre(q, email) {
  const r = await q('select 1 from public.membres where lower(email) = lower($1)', [email || '']);
  return r.length > 0;
}

async function empreinte(texte) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte));
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join('');
}

function jetonAleatoire() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function journaliser(q, action, ok, message = '') {
  console[ok ? 'log' : 'error'](`chauffage ${action} : ${ok ? 'ok' : 'erreur'} ${message}`);
  await q('insert into chauffage.journal (action, ok, message) values ($1, $2, $3)', [action, ok, String(message || '').slice(0, 1000)]);
  await q('delete from chauffage.journal where id <= (select max(id) - 300 from chauffage.journal)');
}

// ---------------------------------------------------------------------------
// Jetons Netatmo
// ---------------------------------------------------------------------------

/**
 * Jeton d'accès valide. Le jeton initial (secret NETATMO_REFRESH_TOKEN) n'est utilisé qu'une fois :
 * ensuite c'est le dernier refresh token renvoyé par Netatmo (il change à chaque fois) qui est gardé
 * dans chauffage.compte. Mettre un NOUVEAU secret le fait reprendre (après une révocation, par ex.).
 */
export async function jetonAcces(S, { forcer = false } = {}) {
  const src = S.refreshInitial ? await empreinte(S.refreshInitial) : null;
  for (let essai = 0; essai < 25; essai++) {
    const [c] = await S.q(
      `select refresh_token, access_token, source, bloque, coalesce(expire_le > now() + interval '2 minutes', false) as valide
         from chauffage.compte where id = 1`);
    const nouveauSecret = !!src && c.source !== src;
    if (!forcer && !nouveauSecret && c.access_token && c.valide) return c.access_token;
    if (c.bloque && !nouveauSecret) {
      throw new ErreurNetatmo('Netatmo a refusé le jeton : générez un nouveau jeton sur dev.netatmo.com et mettez-le dans le secret NETATMO_REFRESH_TOKEN.', { definitive: true });
    }
    const refresh = nouveauSecret ? S.refreshInitial : c.refresh_token;
    if (!refresh) throw new ErreurNetatmo('Aucun jeton Netatmo : renseignez le secret NETATMO_REFRESH_TOKEN (voir le README).', { definitive: true });

    const pris = await S.q(`update chauffage.compte set verrou_jusqu = now() + interval '30 seconds'
                             where id = 1 and verrou_jusqu < now() returning id`);
    if (!pris.length) { await pause(S.pauseMs ?? 1000); forcer = false; continue; } // rafraîchissement en cours ailleurs
    try {
      const r = await S.netatmo.rafraichir(refresh);
      // Le nouveau refresh token est enregistré AVANT toute autre chose : l'ancien ne marche plus.
      await S.q(
        `update chauffage.compte set refresh_token = $1, access_token = $2, expire_le = now() + make_interval(secs => $3),
           source = coalesce($4, source), erreur = null, bloque = false, maj_le = now(), verrou_jusqu = '-infinity'
         where id = 1`, [r.refreshToken, r.accessToken, r.expiresIn, nouveauSecret ? src : null]);
      return r.accessToken;
    } catch (e) {
      await S.q(
        `update chauffage.compte set erreur = $1, bloque = bloque or $2, source = case when $2 and $3::text is not null then $3 else source end,
           verrou_jusqu = '-infinity' where id = 1`, [e.message, !!e.definitive, nouveauSecret ? src : null]);
      throw e;
    }
  }
  throw new ErreurNetatmo('Jeton Netatmo occupé : réessayez dans un instant.', { statut: 0 });
}

// Appel à Netatmo avec un jeton ; un jeton d'accès refusé est renouvelé une fois
async function avecJeton(S, f) {
  try {
    return await f(await jetonAcces(S));
  } catch (e) {
    if (!jetonPerime(e)) throw e;
    return f(await jetonAcces(S, { forcer: true }));
  }
}

// ---------------------------------------------------------------------------
// Lecture des données
// ---------------------------------------------------------------------------

async function lireEtat(q) {
  const [e] = await q('select * from chauffage.etat where id = 1');
  return e;
}

async function lireReglages(q) {
  const lignes = await q(`select id, data from public.docs where coll = 'reglages' and id in ('regles', 'chauffage') and not deleted`);
  const d = Object.fromEntries(lignes.map((l) => [l.id, l.data]));
  return { R: reglesPlanning(d.regles), C: reglagesChauffage(d.chauffage) };
}

const docsDe = async (q, coll) => (await q(
  'select id, data from public.docs where coll = $1 and not deleted', [coll],
)).map((l) => ({ id: l.id, ...l.data }));

export async function contexte(q, maintenant) {
  const { R, C } = await lireReglages(q);
  const aujourdhui = dateParis(maintenant);
  const dernier = decalerJours(aujourdhui, JOURS_FENETRE - 1);
  const jours = Object.fromEntries((await q(
    `select id, data from public.docs where coll = 'jours' and id between $1 and $2 and not deleted`, [aujourdhui, dernier],
  )).map((l) => [l.id, l.data]));
  return {
    aujourdhui, R, C, jours,
    gp: await docsDe(q, 'gp'),
    absences: await docsDe(q, 'absences'),
    maisonVide: await docsDe(q, 'maisonvide'),
    visites: (await docsDe(q, 'visites')).filter((v) => v.date >= aujourdhui && v.date <= dernier),
  };
}

// ---------------------------------------------------------------------------
// Découverte de la maison (homesdata)
// ---------------------------------------------------------------------------

export async function decouvrir(S) {
  const { C } = await lireReglages(S.q);
  const m = analyserMaison(await avecJeton(S, (j) => S.netatmo.homesdata(j)), { nomPiece: C.piece, nomPlanning: NOM_PLANNING });
  if (!m.roomId) throw new ErreurNetatmo(`Pièce « ${C.piece} » introuvable dans la maison Netatmo « ${m.homeName} ».`);
  const etat = await lireEtat(S.q);
  // Planning « Auto – Appli » : celui qu'on connaît s'il existe toujours, sinon celui qui porte ce nom
  const connu = m.plannings.some((p) => p.id === etat.schedule_id) ? etat.schedule_id : m.auto;
  await S.q(
    `update chauffage.etat set home_id = $1, home_nom = $2, room_id = $3, room_nom = $4, schedule_id = $5,
       empreinte = case when schedule_id is distinct from $5 then null else empreinte end where id = 1`,
    [m.homeId, m.homeName, m.roomId, m.roomName, connu]);
  return { ...m, auto: connu };
}

// ---------------------------------------------------------------------------
// Envoi du planning
// ---------------------------------------------------------------------------

/**
 * Calcule les 7 prochains jours, crée le planning « Auto – Appli » s'il n'existe pas, et l'envoie
 * s'il a changé. Applique ou lève le mode absent des longues périodes « maison vide ».
 * → { envoye: bool, cree: bool, absence: 'appliquee'|'levee'|null }
 */
export async function synchroniserPlanning(S) {
  const maintenant = S.maintenant || new Date();
  let etat = await lireEtat(S.q);
  if (!etat.home_id || !etat.room_id || !etat.schedule_id) {
    await decouvrir(S);
    etat = await lireEtat(S.q);
  }
  const ctx = await contexte(S.q, maintenant);
  const planning = versNetatmo(septJours(ctx.aujourdhui, ctx), { roomId: etat.room_id, C: ctx.C });
  const emp = await empreinte(JSON.stringify({ home: etat.home_id, room: etat.room_id, planning }));
  const res = { envoye: false, cree: false, absence: null };

  if (!etat.schedule_id) {
    let id = await avecJeton(S, (j) => S.netatmo.creerPlanning(j, etat.home_id, NOM_PLANNING, planning));
    if (!id) id = (await decouvrir(S)).auto; // la réponse ne donne pas l'identifiant : on le relit
    if (!id) throw new ErreurNetatmo(`Le planning « ${NOM_PLANNING} » n’a pas pu être créé.`);
    await S.q('update chauffage.etat set schedule_id = $1, empreinte = $2, envoye_le = now() where id = 1', [id, emp]);
    res.envoye = res.cree = true;
    etat = await lireEtat(S.q);
  } else if (emp !== etat.empreinte) {
    try {
      await avecJeton(S, (j) => S.netatmo.ecrirePlanning(j, etat.home_id, etat.schedule_id, NOM_PLANNING, planning));
    } catch (e) {
      if (estPassagere(e)) throw e;
      // Planning supprimé dans l'app Home + Control ? On vérifie, et on le recrée seulement s'il a disparu.
      const m = await decouvrir(S);
      if (m.auto) throw e;
      return { ...(await synchroniserPlanning(S)), recree: true };
    }
    await S.q('update chauffage.etat set empreinte = $1, envoye_le = now() where id = 1', [emp]);
    res.envoye = true;
  }

  res.absence = await appliquerAbsence(S, etat, ctx, maintenant);
  return res;
}

// Maison vide de plus de 7 jours : mode absent (ou hors-gel) avec heure de fin, plutôt que le planning
async function appliquerAbsence(S, etat, ctx, maintenant) {
  if (!etat.pilotage) return null; // pilotage automatique coupé : on ne commande pas le thermostat
  const a = absenceLongueEnCours(ctx.maisonVide, maintenant, ctx.C);
  const finActuelle = etat.absence_fin ? +new Date(etat.absence_fin) : null;
  if (a) {
    if (etat.absence_id === a.id && finActuelle === a.fin) return null;
    await avecJeton(S, (j) => S.netatmo.modeMaison(j, etat.home_id, a.mode, a.fin));
    await S.q('update chauffage.etat set absence_id = $1, absence_fin = $2 where id = 1', [a.id, new Date(a.fin)]);
    await journaliser(S.q, 'maison vide', true, `Mode ${a.mode === 'hg' ? 'hors-gel' : 'absent'} jusqu’au ${new Date(a.fin).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}`);
    return 'appliquee';
  }
  if (!etat.absence_id) return null;
  if (finActuelle && finActuelle > +maintenant) {
    // période supprimée ou raccourcie : retour au planning tout de suite
    await avecJeton(S, (j) => S.netatmo.modeMaison(j, etat.home_id, 'schedule'));
    await journaliser(S.q, 'maison vide', true, 'Période annulée : retour au planning');
  }
  await S.q('update chauffage.etat set absence_id = null, absence_fin = null where id = 1');
  return 'levee';
}

// ---------------------------------------------------------------------------
// Verrou et file d'attente
// ---------------------------------------------------------------------------

async function avecVerrou(S, f, { attendre = false } = {}) {
  const jeton = jetonAleatoire();
  for (let i = 0; ; i++) {
    const pris = await S.q(
      `update chauffage.etat set verrou_jusqu = now() + interval '3 minutes', verrou_jeton = $1
        where id = 1 and verrou_jusqu < now() returning id`, [jeton]);
    if (pris.length) break;
    if (!attendre || i >= 20) return { statut: 'occupe' };
    await pause(S.pauseMs ?? 1000);
  }
  try {
    return await f();
  } finally {
    await S.q(`update chauffage.etat set verrou_jusqu = '-infinity' where id = 1 and verrou_jeton = $1`, [jeton]);
  }
}

async function noterResultat(S, ok, message) {
  await S.q('update chauffage.etat set derniere_synchro = now(), statut = $1, message = $2 where id = 1', [ok ? 'ok' : 'erreur', message || null]);
}

// Appelé par pg_cron (chaque minute s'il y a du travail arrivé à échéance) ou par « Synchroniser »
export async function traiter(S, { force = false } = {}) {
  return avecVerrou(S, async () => {
    const dus = await S.q(
      // pas_avant relu en texte : un Date JavaScript perdrait les microsecondes de Postgres, et la
      // demande ne serait plus reconnue au moment de la retirer (synchro relancée chaque minute)
      `select cle, pas_avant::text as pas_avant from chauffage.file where pas_avant <= now() or $1::boolean`, [force]);
    if (!dus.length && !force) return { statut: 'rien' };
    let res;
    try {
      res = await synchroniserPlanning(S);
      const msg = res.cree ? `Planning « ${NOM_PLANNING} » créé et envoyé` : res.envoye ? 'Planning envoyé' : 'Planning inchangé : rien à envoyer';
      await noterResultat(S, true, msg);
      await journaliser(S.q, 'synchro', true, msg);
    } catch (e) {
      const passagere = estPassagere(e);
      await noterResultat(S, false, e.message);
      await journaliser(S.q, 'synchro', false, e.message);
      // Rien n'est effacé chez Netatmo : on réessaiera plus tard
      await S.q(
        `insert into chauffage.file (cle, pas_avant) values ('planning', now() + make_interval(mins => $1))
         on conflict (cle) do update set pas_avant = greatest(chauffage.file.pas_avant, excluded.pas_avant)`,
        [passagere ? RETRY_PASSAGERE_MIN : RETRY_AUTRE_MIN]);
      await S.q(`delete from chauffage.file where cle <> 'planning' and pas_avant <= now()`);
      return { statut: 'erreur', message: e.message, passagere };
    }
    // Seules les demandes lues au début sont retirées : une modification arrivée entre-temps reste à traiter
    await S.q(
      `delete from chauffage.file f using jsonb_to_recordset($1::text::jsonb) as x(cle text, pas_avant timestamptz)
        where f.cle = x.cle and f.pas_avant = x.pas_avant`, [JSON.stringify(dus)]);
    // Réveil au début de la prochaine longue période « maison vide »
    const ctx = await contexte(S.q, S.maintenant || new Date());
    const depart = prochainDepartLong(ctx.maisonVide, S.maintenant || new Date());
    if (depart) {
      await S.q(`insert into chauffage.file (cle, pas_avant) values ('echeance', $1)
                 on conflict (cle) do update set pas_avant = excluded.pas_avant`, [new Date(depart)]);
    }
    return { statut: 'fait', ...res };
  });
}

// ---------------------------------------------------------------------------
// Commandes depuis l'application
// ---------------------------------------------------------------------------

// Pilotage automatique : active « Auto – Appli » ou revient au planning qui était actif avant
export async function pilotage(S, actif) {
  return avecVerrou(S, async () => {
    try {
      if (actif) {
        await synchroniserPlanning(S); // crée / met à jour « Auto – Appli » avant de l'activer
        const m = await decouvrir(S);
        const etat = await lireEtat(S.q);
        if (m.actif !== etat.schedule_id) {
          await avecJeton(S, (j) => S.netatmo.activerPlanning(j, etat.home_id, etat.schedule_id));
          await S.q('update chauffage.etat set planning_precedent = $1 where id = 1', [m.actif]);
        }
        await S.q('update chauffage.etat set pilotage = true where id = 1');
        await synchroniserPlanning(S); // applique une éventuelle longue absence en cours
        await journaliser(S.q, 'pilotage', true, `Planning « ${NOM_PLANNING} » activé`);
      } else {
        const etat = await lireEtat(S.q);
        if (etat.absence_id) await avecJeton(S, (j) => S.netatmo.modeMaison(j, etat.home_id, 'schedule'));
        const m = await decouvrir(S);
        const precedent = m.plannings.find((p) => p.id === etat.planning_precedent && p.id !== etat.schedule_id);
        if (precedent && m.actif !== precedent.id) {
          await avecJeton(S, (j) => S.netatmo.activerPlanning(j, etat.home_id, precedent.id));
        }
        await S.q('update chauffage.etat set pilotage = false, absence_id = null, absence_fin = null where id = 1');
        await journaliser(S.q, 'pilotage', true, precedent ? `Retour au planning « ${precedent.name} »` : 'Pilotage coupé (aucun planning précédent connu)');
      }
      return { ok: true };
    } catch (e) {
      await journaliser(S.q, 'pilotage', false, e.message);
      throw e;
    }
  }, { attendre: true });
}

// « + chaud maintenant » : consigne actuelle + delta pendant la durée réglée
export async function boost(S) {
  const maintenant = +(S.maintenant || new Date());
  const { C } = await lireReglages(S.q);
  let etat = await lireEtat(S.q);
  if (!etat.room_id) { await decouvrir(S); etat = await lireEtat(S.q); }
  try {
    const p = etatPiece(await avecJeton(S, (j) => S.netatmo.homestatus(j, etat.home_id)), etat.room_id);
    const base = Number.isFinite(p?.consigne) ? p.consigne : temperatures(C).confort;
    const temp = arrondiTemp(base + Number(C.boost.delta || 2));
    const fin = maintenant + Number(C.boost.dureeMin || 120) * 60_000;
    await avecJeton(S, (j) => S.netatmo.consignePiece(j, etat.home_id, etat.room_id, 'manual', { temp, fin }));
    await S.q('update chauffage.etat set boost_jusqua = $1 where id = 1', [new Date(fin)]);
    await journaliser(S.q, '+ chaud', true, `${temp} °C jusqu’à ${new Date(fin).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}`);
    return { ok: true, temp, fin };
  } catch (e) {
    await journaliser(S.q, '+ chaud', false, e.message);
    throw e;
  }
}

export async function annulerBoost(S) {
  const etat = await lireEtat(S.q);
  try {
    await avecJeton(S, (j) => S.netatmo.consignePiece(j, etat.home_id, etat.room_id, 'home'));
    await S.q('update chauffage.etat set boost_jusqua = null where id = 1');
    await journaliser(S.q, '+ chaud', true, 'Annulé : retour au planning');
    return { ok: true };
  } catch (e) {
    await journaliser(S.q, '+ chaud', false, e.message);
    throw e;
  }
}

// État affiché dans l'application (jamais les jetons)
export async function statut(S, { piece = true } = {}) {
  const e = await lireEtat(S.q);
  const [c] = await S.q('select refresh_token is not null as a_jeton, bloque, erreur, maj_le from chauffage.compte where id = 1');
  const journal = await S.q('select le, action, ok, message from chauffage.journal order by id desc limit 15');
  const [f] = await S.q(`select min(pas_avant) as prochaine from chauffage.file`);
  let etatSalon = null;
  if (piece && e.home_id && e.room_id && (c.a_jeton || S.refreshInitial) && !c.bloque) {
    try {
      etatSalon = etatPiece(await avecJeton(S, (j) => S.netatmo.homestatus(j, e.home_id)), e.room_id);
    } catch (x) {
      etatSalon = { erreur: x.message };
    }
  }
  const boostActif = e.boost_jusqua && +new Date(e.boost_jusqua) > +(S.maintenant || new Date());
  return {
    jeton: { present: !!c.a_jeton || !!S.refreshInitial, bloque: c.bloque, erreur: c.erreur, rafraichi_le: c.maj_le },
    maison: e.home_nom, piece: e.room_nom, planning: e.schedule_id ? NOM_PLANNING : null,
    pilotage: e.pilotage,
    derniere_synchro: e.derniere_synchro, envoye_le: e.envoye_le, statut: e.statut, message: e.message,
    absence_fin: e.absence_fin, boost_jusqua: boostActif ? e.boost_jusqua : null,
    prochaine_synchro: f?.prochaine || null,
    salon: etatSalon,
    journal,
  };
}

// L'application note l'adresse de la fonction : pg_cron l'appelle ensuite
export async function noterUrl(q, url) {
  await q('update chauffage.etat set url = $1 where id = 1 and url is distinct from $1', [url]);
}
