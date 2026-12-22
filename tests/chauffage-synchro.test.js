// Fonction « chauffage » : client Netatmo (faux fetch), jetons, déclencheur SQL, envoi du planning,
// maison vide, + chaud et pilotage, testés sur un vrai Postgres (PGlite) avec un faux Netatmo.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { creerNetatmo, ErreurNetatmo, analyserMaison, etatPiece, jetonPerime, estPassagere } from '../supabase/functions/chauffage/netatmo.js';
import {
  jetonAcces, decouvrir, traiter, pilotage, boost, annulerBoost, statut, noterUrl, estMembre,
} from '../supabase/functions/chauffage/synchro.js';
import { dateParis, NOM_PLANNING } from '../supabase/functions/chauffage/moteur.js';

const lire = (f) => readFileSync(new URL(`../supabase/${f}`, import.meta.url), 'utf8');

// ---------------------------------------------------------------------------
// Client Netatmo
// ---------------------------------------------------------------------------

describe('client Netatmo', () => {
  function faux(reponses) {
    const appels = [];
    const fetch = async (url, init = {}) => {
      appels.push({ url, methode: init.method, headers: init.headers, corps: init.body?.toString() });
      const [status, corps] = reponses.shift();
      return new Response(JSON.stringify(corps), { status });
    };
    return { appels, n: creerNetatmo({ clientId: 'cid', clientSecret: 'cs', fetch }) };
  }

  it('rafraîchit le jeton et renvoie le NOUVEAU refresh token', async () => {
    const { appels, n } = faux([[200, { access_token: 'a2', refresh_token: 'r2', expires_in: 10800 }]]);
    expect(await n.rafraichir('r1')).toEqual({ accessToken: 'a2', refreshToken: 'r2', expiresIn: 10800 });
    expect(appels[0].url).toBe('https://api.netatmo.com/oauth2/token');
    expect(Object.fromEntries(new URLSearchParams(appels[0].corps))).toEqual({
      grant_type: 'refresh_token', refresh_token: 'r1', client_id: 'cid', client_secret: 'cs',
    });
  });

  it('signale un jeton refusé comme définitif', async () => {
    const { n } = faux([[400, { error: 'invalid_grant' }]]);
    const e = await n.rafraichir('r').catch((x) => x);
    expect(e).toBeInstanceOf(ErreurNetatmo);
    expect(e.definitive).toBe(true);
  });

  it('envoie le planning en JSON, avec home_id / schedule_id / name aussi dans l’adresse', async () => {
    const { appels, n } = faux([[200, { status: 'ok' }]]);
    const p = { timetable: [{ zone_id: 1, m_offset: 0 }], zones: [], hg_temp: 7, away_temp: 16 };
    await n.ecrirePlanning('tok', 'h1', 's1', NOM_PLANNING, p);
    const u = new URL(appels[0].url);
    expect(u.pathname).toBe('/api/synchomeschedule');
    expect(Object.fromEntries(u.searchParams)).toEqual({ home_id: 'h1', schedule_id: 's1', name: 'Auto – Appli' });
    expect(appels[0].headers).toMatchObject({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' });
    expect(JSON.parse(appels[0].corps)).toEqual({ home_id: 'h1', schedule_id: 's1', name: 'Auto – Appli', ...p });
  });

  it('crée un planning et lit son identifiant', async () => {
    const { appels, n } = faux([[200, { status: 'ok', body: { schedule_id: 'nouveau' } }]]);
    expect(await n.creerPlanning('tok', 'h1', NOM_PLANNING, { timetable: [], zones: [] })).toBe('nouveau');
    expect(new URL(appels[0].url).pathname).toBe('/api/createnewhomeschedule');
  });

  it('envoie les commandes simples en formulaire, heure de fin en secondes', async () => {
    const { appels, n } = faux([[200, { status: 'ok' }], [200, { status: 'ok' }], [200, { status: 'ok' }], [200, { status: 'ok' }]]);
    await n.modeMaison('tok', 'h1', 'away', Date.parse('2027-01-03T12:00:00Z'));
    await n.consignePiece('tok', 'h1', 'r1', 'manual', { temp: 21, fin: Date.parse('2026-12-08T12:00:00Z') });
    await n.consignePiece('tok', 'h1', 'r1', 'home');
    await n.activerPlanning('tok', 'h1', 's1');
    const f = (i) => [new URL(appels[i].url).pathname, Object.fromEntries(new URLSearchParams(appels[i].corps))];
    expect(f(0)).toEqual(['/api/setthermmode', { home_id: 'h1', mode: 'away', endtime: '1798977600' }]);
    expect(f(1)).toEqual(['/api/setroomthermpoint', { home_id: 'h1', room_id: 'r1', mode: 'manual', temp: '21', endtime: '1796731200' }]);
    expect(f(2)).toEqual(['/api/setroomthermpoint', { home_id: 'h1', room_id: 'r1', mode: 'home' }]);
    expect(f(3)).toEqual(['/api/switchhomeschedule', { home_id: 'h1', schedule_id: 's1' }]);
  });

  it('reconnaît un jeton d’accès expiré et une panne passagère', async () => {
    const { n } = faux([[403, { error: { code: 3, message: 'Access token expired' } }], [503, {}]]);
    const e = await n.homesdata('t').catch((x) => x);
    expect(jetonPerime(e)).toBe(true);
    const e2 = await n.homestatus('t', 'h').catch((x) => x);
    expect(estPassagere(e2)).toBe(true);
  });

  it('trouve la maison, la pièce « Salon » et les plannings', () => {
    const m = analyserMaison(MAISON(), { nomPiece: 'salon', nomPlanning: NOM_PLANNING });
    expect(m).toMatchObject({ homeId: 'h1', roomId: 'r1', roomName: 'Salon', actif: 's-def', auto: null });
    expect(m.plannings.map((p) => p.id)).toEqual(['s-def', 's-vac']); // le planning d'eau chaude est ignoré
    // sans pièce de ce nom : celle du thermostat
    expect(analyserMaison(MAISON(), { nomPiece: 'Séjour' }).roomId).toBe('r1');
    expect(etatPiece({ home: { rooms: [{ id: 'r1', therm_setpoint_temperature: 19, therm_measured_temperature: 18.5, therm_setpoint_mode: 'schedule' }] } }, 'r1'))
      .toEqual({ temperature: 18.5, consigne: 19, mode: 'schedule', fin: null });
  });
});

function MAISON() {
  return {
    homes: [{
      id: 'h1', name: 'Maison', timezone: 'Europe/Paris',
      rooms: [{ id: 'r2', name: 'Chambre' }, { id: 'r1', name: 'Salon' }],
      modules: [{ id: 'relais', type: 'NAPlug' }, { id: 'thermo', type: 'NATherm1', room_id: 'r1' }],
      schedules: [
        { id: 's-def', name: 'Mon planning', type: 'therm', selected: true },
        { id: 's-vac', name: 'Vacances', type: 'therm' },
        { id: 's-ecs', name: 'Eau chaude', type: 'electricity' },
      ],
    }],
  };
}

// Faux Netatmo : jetons qui changent à chaque rafraîchissement, maison et plannings en mémoire
function fauxNetatmo() {
  const n = {
    appels: [],
    valides: new Set(['initial']),
    compteur: 0,
    maison: MAISON(),
    plannings: {},
    consigne: 19,
    mode: null,
    piece: null,
    panne: null, // (nom) → erreur à lancer
  };
  const schedules = () => n.maison.homes[0].schedules;
  const f = {
    rafraichir: async (r) => {
      if (!n.valides.has(r)) throw new ErreurNetatmo('invalid_grant', { statut: 400, code: 'invalid_grant', definitive: true });
      n.valides.delete(r); // l'ancien refresh token ne marche plus
      const nouveau = `r${++n.compteur}`;
      n.valides.add(nouveau);
      return { accessToken: `a${n.compteur}`, refreshToken: nouveau, expiresIn: 10800 };
    },
    homesdata: async () => structuredClone(n.maison),
    homestatus: async () => ({ home: { rooms: [{ id: 'r1', therm_setpoint_temperature: n.consigne, therm_measured_temperature: 18.4, therm_setpoint_mode: 'schedule' }] } }),
    creerPlanning: async (j, h, nom, p) => {
      const id = `s-auto-${Object.keys(n.plannings).length + 1}`;
      schedules().push({ id, name: nom, type: 'therm' });
      n.plannings[id] = p;
      return id;
    },
    ecrirePlanning: async (j, h, id, nom, p) => {
      if (!schedules().some((s) => s.id === id)) throw new ErreurNetatmo('Schedule not found', { statut: 400, code: 9 });
      n.plannings[id] = p;
    },
    activerPlanning: async (j, h, id) => { for (const s of schedules()) s.selected = s.id === id; },
    modeMaison: async (j, h, mode, fin) => { n.mode = { mode, fin }; },
    consignePiece: async (j, h, r, mode, o) => { n.piece = { mode, ...o }; },
  };
  for (const [nom, fn] of Object.entries(f)) {
    n[nom] = async (...args) => {
      n.appels.push(nom);
      const e = n.panne?.(nom);
      if (e) throw e;
      return fn(...args);
    };
  }
  return n;
}

// ---------------------------------------------------------------------------
// Base de données
// ---------------------------------------------------------------------------

let db;
const q = async (texte, params = []) => (await db.query(texte, params)).rows;
const S = (netatmo, extra = {}) => ({ q, netatmo, refreshInitial: 'initial', pauseMs: 1, maintenant: new Date(), ...extra });

async function mettreDoc(coll, id, data, deleted = false) {
  await q(
    `insert into public.docs (coll, id, data, updated_at, deleted) values ($1, $2, $3::jsonb, $4, $5)
     on conflict (coll, id) do update set data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted`,
    [coll, id, JSON.stringify(data), Date.now(), deleted]);
}
const etat = async () => (await q('select * from chauffage.etat'))[0];
const compte = async () => (await q('select * from chauffage.compte'))[0];
const echoir = () => q(`update chauffage.file set pas_avant = now() - interval '1 second'`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create publication supabase_realtime;
  `);
  await db.exec(lire('schema.sql'));
  await db.exec(lire('migrations/20261208120000_collections_chauffage.sql'));
  await db.exec(lire('chauffage.sql'));
  await db.exec(lire('chauffage.sql')); // ré-exécutable
  await db.exec(lire('migrations/20261208120000_collections_chauffage.sql'));
  await db.exec(lire('migrations/20261222120000_collection_absences.sql'));
}, 60_000);

beforeEach(async () => {
  await db.exec(`
    truncate public.docs, chauffage.file, chauffage.journal;
    delete from chauffage.etat; insert into chauffage.etat (id) values (1);
    delete from chauffage.compte; insert into chauffage.compte (id) values (1);
  `);
});

describe('base de données', () => {
  it('accepte les nouvelles collections « maisonvide » et « visites », pas les autres', async () => {
    await mettreDoc('maisonvide', 'mv1', { debut: '2026-12-20', fin: '2026-12-27' });
    await mettreDoc('visites', 'v1', { date: '2026-12-12', debut: '14:00', fin: '18:00', temp: 20 });
    await mettreDoc('absences', 'a1', { qui: ['martin'], debut: '2026-12-20', fin: '2026-12-27' });
    await expect(mettreDoc('autre', 'x', {})).rejects.toThrow(/docs_coll_check/);
  });

  it('protège les jetons et l’état : aucun accès pour anon / authenticated', async () => {
    for (const role of ['anon', 'authenticated']) {
      expect((await q(`select has_schema_privilege($1, 'chauffage', 'usage') as u`, [role]))[0].u).toBe(false);
      for (const t of ['compte', 'etat', 'journal', 'file']) {
        expect((await q(`select has_table_privilege($1, $2, 'select') as s`, [role, `chauffage.${t}`]))[0].s).toBe(false);
      }
    }
    const rls = await q(`select relname, relrowsecurity from pg_class where relnamespace = 'chauffage'::regnamespace and relkind = 'r' order by 1`);
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
  });
});

describe('déclencheur', () => {
  const file = async () => (await q(`select cle, extract(epoch from pas_avant - now())::float8 as dans from chauffage.file`));

  it('demande un recalcul 5 minutes après un changement de poste, pas pour la case VTT', async () => {
    await mettreDoc('jours', '2026-12-09', { moi: 'M' });
    const [f] = await file();
    expect(f.cle).toBe('planning');
    expect(f.dans).toBeGreaterThan(290);
    expect(f.dans).toBeLessThanOrEqual(300);
    await q('truncate chauffage.file');
    await mettreDoc('jours', '2026-12-09', { moi: 'M', vtt: true });
    expect(await file()).toEqual([]);
  });

  it('regroupe : une nouvelle modification repousse l’échéance', async () => {
    await mettreDoc('jours', '2026-12-09', { moi: 'M' });
    await q(`update chauffage.file set pas_avant = now() + interval '1 minute'`);
    await mettreDoc('jours', '2026-12-09', { moi: 'S' });
    expect((await file())[0].dans).toBeGreaterThan(290);
    expect((await file()).length).toBe(1);
  });

  it('suit les grands-parents, la maison vide, les visites et les réglages utiles seulement', async () => {
    for (const [coll, id, data] of [['gp', 'g1', { debut: 'a' }], ['maisonvide', 'm', {}], ['visites', 'v', {}], ['absences', 'a', {}], ['reglages', 'chauffage', { nuit: '21:30' }], ['reglages', 'regles', { postes: {} }]]) {
      await q('truncate chauffage.file');
      await mettreDoc(coll, id, data);
      expect((await file()).length, `${coll}/${id}`).toBe(1);
    }
    await q('truncate chauffage.file');
    await mettreDoc('reglages', 'regles', { postes: {}, antiRepetitionJours: 3 }); // sans effet sur le chauffage
    await mettreDoc('menus', '2026-12-09-midi', { platId: 'x' });
    expect(await file()).toEqual([]);
  });

  it('a programmé les tâches pg_cron si l’extension existe (sinon simple avertissement)', async () => {
    // PGlite n'a pas pg_cron : le script passe quand même. On vérifie la fonction de nuit.
    await q('select chauffage.nuit()');
  });
});

describe('jetons Netatmo', () => {
  it('utilise le jeton initial une seule fois puis garde le dernier refresh token reçu', async () => {
    const n = fauxNetatmo();
    expect(await jetonAcces(S(n))).toBe('a1');
    expect((await compte()).refresh_token).toBe('r1');
    // jeton d'accès encore valide : pas de rafraîchissement
    expect(await jetonAcces(S(n))).toBe('a1');
    expect(n.appels.filter((a) => a === 'rafraichir').length).toBe(1);
    // expiré : on rafraîchit avec le jeton ENREGISTRÉ (l'initial ne marche plus)
    await q(`update chauffage.compte set expire_le = now()`);
    expect(await jetonAcces(S(n))).toBe('a2');
    expect((await compte()).refresh_token).toBe('r2');
  });

  it('bloque proprement si Netatmo refuse le jeton, et repart avec un nouveau secret', async () => {
    const n = fauxNetatmo();
    await jetonAcces(S(n));
    n.valides.clear(); // jeton révoqué
    await q(`update chauffage.compte set expire_le = now()`);
    await expect(jetonAcces(S(n))).rejects.toMatchObject({ definitive: true });
    expect((await compte()).bloque).toBe(true);
    await expect(jetonAcces(S(n))).rejects.toThrow(/nouveau jeton/);
    n.valides.add('nouveau-secret');
    expect(await jetonAcces(S(n, { refreshInitial: 'nouveau-secret' }))).toMatch(/^a/);
    expect((await compte()).bloque).toBe(false);
  });

  it('attend un rafraîchissement déjà en cours au lieu d’en lancer un second', async () => {
    const n = fauxNetatmo();
    await jetonAcces(S(n));
    await q(`update chauffage.compte set expire_le = now(), verrou_jusqu = now() + interval '1 minute'`);
    setTimeout(() => q(`update chauffage.compte set access_token = 'autre', expire_le = now() + interval '1 hour', verrou_jusqu = '-infinity'`), 20);
    expect(await jetonAcces(S(n, { pauseMs: 10 }))).toBe('autre');
    expect(n.appels.filter((a) => a === 'rafraichir').length).toBe(1);
  });

  it('demande le secret s’il n’y a aucun jeton', async () => {
    await expect(jetonAcces(S(fauxNetatmo(), { refreshInitial: null }))).rejects.toThrow(/NETATMO_REFRESH_TOKEN/);
  });
});

describe('envoi du planning', () => {
  const auj = dateParis(new Date());

  it('lit homesdata, crée « Auto – Appli » une fois, puis n’envoie que les changements', async () => {
    const n = fauxNetatmo();
    await mettreDoc('jours', auj, { moi: 'M', julie: 'S' });
    await echoir();
    const r = await traiter(S(n));
    expect(r).toMatchObject({ statut: 'fait', envoye: true, cree: true });
    const e = await etat();
    expect(e).toMatchObject({ home_id: 'h1', room_id: 'r1', room_nom: 'Salon', schedule_id: 's-auto-1', statut: 'ok' });
    const p = n.plannings['s-auto-1'];
    expect(p.timetable[0].m_offset).toBe(0);
    expect(p.zones[0].rooms).toEqual([{ id: 'r1', therm_setpoint_temperature: 19 }]);
    expect(await q('select * from chauffage.file')).toEqual([]);
    expect((await q('select action, ok from chauffage.journal'))).toEqual([{ action: 'synchro', ok: true }]);

    // Rien n'a changé : pas d'envoi
    n.appels.length = 0;
    expect(await traiter(S(n), { force: true })).toMatchObject({ statut: 'fait', envoye: false });
    expect(n.appels.filter((a) => /Planning/.test(a))).toEqual([]);

    // Un poste change : envoi (synchomeschedule) du même planning, aucun autre n'est touché
    await mettreDoc('jours', auj, { moi: 'R', julie: 'R' });
    expect(await traiter(S(n))).toEqual({ statut: 'rien' }); // pas encore à échéance (5 min)
    await echoir();
    expect(await traiter(S(n))).toMatchObject({ envoye: true, cree: false });
    expect(n.appels).toContain('ecrirePlanning');
    expect(n.appels).not.toContain('activerPlanning'); // le planning actif n'est pas changé
    expect(Object.keys(n.plannings)).toEqual(['s-auto-1']);
  });

  it('retrouve « Auto – Appli » par son nom s’il existe déjà', async () => {
    const n = fauxNetatmo();
    n.maison.homes[0].schedules.push({ id: 's-ancien', name: NOM_PLANNING, type: 'therm' });
    await traiter(S(n), { force: true });
    expect((await etat()).schedule_id).toBe('s-ancien');
    expect(n.appels).not.toContain('creerPlanning');
  });

  it('recrée le planning s’il a été supprimé dans l’app Home + Control', async () => {
    const n = fauxNetatmo();
    await traiter(S(n), { force: true });
    n.maison.homes[0].schedules = n.maison.homes[0].schedules.filter((s) => s.id !== 's-auto-1');
    await mettreDoc('jours', auj, { moi: 'M' });
    await traiter(S(n), { force: true });
    expect((await etat()).schedule_id).toBe('s-auto-2');
  });

  it('en cas de panne : rien de détruit, erreur notée, nouvel essai plus tard', async () => {
    const n = fauxNetatmo();
    await traiter(S(n), { force: true });
    const avant = structuredClone(n.plannings);
    const empAvant = (await etat()).empreinte;
    n.panne = (nom) => nom === 'ecrirePlanning' && new ErreurNetatmo('Service indisponible', { statut: 503 });
    await mettreDoc('jours', auj, { moi: 'M', julie: 'S' });
    await echoir();
    expect(await traiter(S(n))).toMatchObject({ statut: 'erreur', passagere: true });
    expect(n.plannings).toEqual(avant);
    const e = await etat();
    expect(e).toMatchObject({ statut: 'erreur', empreinte: empAvant });
    expect(e.message).toMatch(/indisponible/);
    const [f] = await q(`select extract(epoch from pas_avant - now())::float8 as dans from chauffage.file`);
    expect(f.dans).toBeGreaterThan(14 * 60);
    // Netatmo revient
    n.panne = null;
    await echoir();
    expect(await traiter(S(n))).toMatchObject({ statut: 'fait', envoye: true });
    expect((await etat()).statut).toBe('ok');
  });

  it('retire la demande traitée même avec une heure à la microseconde (comme sur Supabase)', async () => {
    const n = fauxNetatmo();
    await q(`insert into chauffage.file (cle, pas_avant) values ('planning', '2026-01-01 10:00:00.123456+00')`);
    expect(await traiter(S(n))).toMatchObject({ statut: 'fait' });
    expect(await q('select * from chauffage.file')).toEqual([]);
    expect(await traiter(S(n))).toEqual({ statut: 'rien' }); // pas de nouvelle synchro la minute suivante
  });

  it('ne lance pas deux traitements en même temps', async () => {
    await q(`update chauffage.etat set verrou_jusqu = now() + interval '1 minute'`);
    expect(await traiter(S(fauxNetatmo()), { force: true })).toEqual({ statut: 'occupe' });
  });

  it('signale une pièce introuvable', async () => {
    const n = fauxNetatmo();
    n.maison.homes[0].rooms = [{ id: 'r2', name: 'Chambre' }];
    n.maison.homes[0].modules = [];
    expect(await traiter(S(n), { force: true })).toMatchObject({ statut: 'erreur', message: expect.stringMatching(/Salon/) });
  });
});

describe('maison vide de plus de 7 jours', () => {
  const j = (n) => dateParis(new Date(), n);

  it('applique le mode absent avec une heure de fin (pilotage actif), une seule fois, et le lève si la période est supprimée', async () => {
    const n = fauxNetatmo();
    await q('update chauffage.etat set pilotage = true');
    await mettreDoc('maisonvide', 'long', { debut: j(-3), heureDepart: '08:00', fin: j(8), heureRetour: '18:00' });
    await traiter(S(n), { force: true });
    expect(n.mode.mode).toBe('away');
    expect(n.mode.fin).toBeGreaterThan(Date.now() + 7 * 86400_000);
    expect((await etat()).absence_id).toBe('long');
    n.appels.length = 0;
    await traiter(S(n), { force: true });
    expect(n.appels).not.toContain('modeMaison');
    await mettreDoc('maisonvide', 'long', { debut: j(-3), fin: j(8) }, true);
    await traiter(S(n), { force: true });
    expect(n.mode).toEqual({ mode: 'schedule', fin: undefined });
    expect((await etat()).absence_id).toBe(null);
  });

  it('ne commande pas le thermostat si le pilotage automatique est coupé', async () => {
    const n = fauxNetatmo();
    await mettreDoc('maisonvide', 'long', { debut: j(-3), fin: j(8) });
    await traiter(S(n), { force: true });
    expect(n.appels).not.toContain('modeMaison');
  });

  it('se réveille au début d’une longue période à venir', async () => {
    await mettreDoc('maisonvide', 'futur', { debut: j(2), heureDepart: '09:00', fin: j(20), heureRetour: '18:00' });
    await traiter(S(fauxNetatmo()), { force: true });
    const [f] = await q(`select cle, pas_avant from chauffage.file`);
    expect(f.cle).toBe('echeance');
    expect(+f.pas_avant).toBeGreaterThan(Date.now() + 86400_000);
  });
});

describe('commandes', () => {
  it('pilotage automatique : active « Auto – Appli » puis revient au planning d’avant', async () => {
    const n = fauxNetatmo();
    await pilotage(S(n), true);
    const sel = () => n.maison.homes[0].schedules.find((s) => s.selected)?.id;
    expect(sel()).toBe('s-auto-1');
    expect(await etat()).toMatchObject({ pilotage: true, planning_precedent: 's-def' });
    await pilotage(S(n), false);
    expect(sel()).toBe('s-def');
    expect((await etat()).pilotage).toBe(false);
    expect((await q('select action from chauffage.journal order by id')).map((l) => l.action)).toContain('pilotage');
  });

  it('+ chaud : consigne actuelle + 2 °C pendant 2 h, puis annulation', async () => {
    const n = fauxNetatmo();
    await decouvrir(S(n));
    const maintenant = new Date('2026-12-08T17:00:00Z');
    const r = await boost(S(n, { maintenant }));
    expect(n.piece).toEqual({ mode: 'manual', temp: 21, fin: +maintenant + 2 * 3600_000 });
    expect(r.temp).toBe(21);
    await mettreDoc('reglages', 'chauffage', { boost: { delta: 1.5, dureeMin: 60 } });
    await boost(S(n, { maintenant }));
    expect(n.piece).toEqual({ mode: 'manual', temp: 20.5, fin: +maintenant + 3600_000 });
    await annulerBoost(S(n));
    expect(n.piece).toEqual({ mode: 'home' });
    expect((await etat()).boost_jusqua).toBe(null);
  });

  it('statut : état lisible par l’application, sans aucun jeton', async () => {
    const n = fauxNetatmo();
    await traiter(S(n), { force: true });
    await noterUrl(q, 'https://ref.supabase.co/functions/v1/chauffage');
    const s = await statut(S(n));
    expect(s).toMatchObject({ maison: 'Maison', piece: 'Salon', planning: NOM_PLANNING, statut: 'ok', pilotage: false });
    expect(s.salon).toMatchObject({ temperature: 18.4, consigne: 19 });
    expect(s.journal.length).toBeGreaterThan(0);
    const texte = JSON.stringify(s);
    const c = await compte();
    expect(texte).not.toContain(c.refresh_token);
    expect(texte).not.toContain(c.access_token);
    expect((await etat()).url).toBe('https://ref.supabase.co/functions/v1/chauffage');
    expect(await estMembre(q, 'MOI@example.com')).toBe(true);
  });
});
