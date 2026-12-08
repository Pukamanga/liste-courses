// Appels à l'API Netatmo Connect (Energy). `fetch` est injectable pour les tests.
//
// Formats (API Energy) :
//  - jetons : POST https://api.netatmo.com/oauth2/token (formulaire) ; le refresh token CHANGE à
//    chaque rafraîchissement, il faut toujours garder le nouveau ;
//  - lectures (homesdata, homestatus) : GET avec paramètres dans l'adresse ;
//  - commandes simples (switchhomeschedule, setthermmode, setroomthermpoint) : POST formulaire ;
//  - plannings (createnewhomeschedule, synchomeschedule) : POST en JSON (timetable et zones sont
//    des tableaux), home_id / schedule_id / name aussi passés dans l'adresse ;
//  - réponse : {status: 'ok', body: {...}} ; erreur : {error: {code, message}}.
export const API = 'https://api.netatmo.com';
export const SCOPES = 'read_thermostat write_thermostat';

export class ErreurNetatmo extends Error {
  constructor(message, { statut = 0, code = null, definitive = false } = {}) {
    super(message);
    this.statut = statut;
    this.code = code; // code d'erreur Netatmo (2 : jeton invalide, 3 : jeton expiré, 26 : quota…)
    this.definitive = definitive; // jeton de rafraîchissement refusé : il faut en générer un nouveau
  }
}

// Jeton d'accès refusé : on en redemande un et on réessaie une fois
export const jetonPerime = (e) => e instanceof ErreurNetatmo && (e.code === 2 || e.code === 3 || e.statut === 401);

// Erreur passagère : quota, panne, réseau → on réessaiera plus tard
export function estPassagere(e) {
  return !(e instanceof ErreurNetatmo) || (!e.definitive &&
    (e.statut === 0 || e.statut === 429 || e.statut >= 500 || e.code === 26 || jetonPerime(e)));
}

async function lireErreur(rep) {
  const texte = await rep.text().catch(() => '');
  try {
    const j = JSON.parse(texte);
    if (j.error && typeof j.error === 'object') return { message: j.error.message || texte, code: j.error.code ?? null };
    return { message: j.error_description || j.error || texte, code: typeof j.error === 'string' ? j.error : null };
  } catch {
    return { message: texte || rep.statusText, code: null };
  }
}

export function creerNetatmo({ clientId, clientSecret, fetch = globalThis.fetch }) {
  async function appel(url, init) {
    try {
      return await fetch(url, init);
    } catch (e) {
      throw new ErreurNetatmo(`Netatmo injoignable (${e.message})`, { statut: 0 });
    }
  }

  async function api(jeton, methode, endpoint, { query, form, json } = {}) {
    const url = new URL(`${API}/api/${endpoint}`);
    for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, String(v));
    const headers = { Authorization: `Bearer ${jeton}`, Accept: 'application/json' };
    let body;
    if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    else if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
      body = new URLSearchParams(Object.entries(form).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
    }
    const rep = await appel(url.toString(), { method: methode, headers, body });
    if (!rep.ok) {
      const e = await lireErreur(rep);
      throw new ErreurNetatmo(`Netatmo (${endpoint}) : ${e.message}`, { statut: rep.status, code: e.code });
    }
    const r = await rep.json().catch(() => ({}));
    if (r.status && r.status !== 'ok') throw new ErreurNetatmo(`Netatmo (${endpoint}) : réponse « ${r.status} »`, { statut: rep.status });
    return r;
  }

  return {
    // → { accessToken, refreshToken (le NOUVEAU, à enregistrer), expiresIn (s) }
    async rafraichir(refreshToken) {
      const rep = await appel(`${API}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }),
      });
      if (!rep.ok) {
        const e = await lireErreur(rep);
        throw new ErreurNetatmo(`Netatmo a refusé le jeton (${e.message})`, {
          statut: rep.status, code: e.code, definitive: e.code === 'invalid_grant' || e.code === 'invalid_client',
        });
      }
      const r = await rep.json();
      if (!r.access_token) throw new ErreurNetatmo('Netatmo n’a pas renvoyé de jeton d’accès', { statut: rep.status });
      return { accessToken: r.access_token, refreshToken: r.refresh_token || refreshToken, expiresIn: Number(r.expires_in) || 10800 };
    },

    async homesdata(jeton) {
      return (await api(jeton, 'GET', 'homesdata')).body || {};
    },

    async homestatus(jeton, homeId) {
      return (await api(jeton, 'GET', 'homestatus', { query: { home_id: homeId } })).body || {};
    },

    // Crée un planning hebdomadaire → identifiant du planning (ou null si la réponse ne le donne pas)
    async creerPlanning(jeton, homeId, nom, planning) {
      const r = await api(jeton, 'POST', 'createnewhomeschedule', {
        query: { home_id: homeId, name: nom },
        json: { home_id: homeId, name: nom, ...planning },
      });
      return r.body?.schedule_id || r.schedule_id || null;
    },

    // Remplace le contenu d'un planning existant (actif ou non). Ne touche à aucun autre planning.
    async ecrirePlanning(jeton, homeId, scheduleId, nom, planning) {
      await api(jeton, 'POST', 'synchomeschedule', {
        query: { home_id: homeId, schedule_id: scheduleId, name: nom },
        json: { home_id: homeId, schedule_id: scheduleId, name: nom, ...planning },
      });
    },

    async activerPlanning(jeton, homeId, scheduleId) {
      await api(jeton, 'POST', 'switchhomeschedule', { form: { home_id: homeId, schedule_id: scheduleId } });
    },

    // mode : 'schedule' | 'away' | 'hg' ; fin : instant (ms) de retour au planning
    async modeMaison(jeton, homeId, mode, fin = null) {
      await api(jeton, 'POST', 'setthermmode', {
        form: { home_id: homeId, mode, endtime: fin && mode !== 'schedule' ? Math.floor(fin / 1000) : null },
      });
    },

    // mode : 'manual' (avec temp et fin) | 'home' (retour au planning)
    async consignePiece(jeton, homeId, roomId, mode, { temp = null, fin = null } = {}) {
      await api(jeton, 'POST', 'setroomthermpoint', {
        form: { home_id: homeId, room_id: roomId, mode, temp: mode === 'manual' ? temp : null, endtime: fin ? Math.floor(fin / 1000) : null },
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Lecture de homesdata / homestatus (pur)
// ---------------------------------------------------------------------------

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const THERMOSTATS = ['NATherm1', 'NRV', 'OTM', 'BNS'];

/**
 * Trouve la maison, la pièce (nommée `nomPiece`, sinon celle du thermostat) et les plannings.
 * → { homeId, homeName, timezone, roomId, roomName, plannings: [{id, name, selected}],
 *     actif (id du planning sélectionné), auto (id du planning nommé `nomPlanning`), thermMode }
 */
export function analyserMaison(homesdata, { nomPiece = 'Salon', nomPlanning } = {}) {
  const homes = homesdata?.homes || [];
  const piece = (h) => (h.rooms || []).find((r) => norm(r.name) === norm(nomPiece));
  const pieceThermostat = (h) => {
    const m = (h.modules || []).find((x) => THERMOSTATS.includes(x.type) && x.room_id);
    return m ? (h.rooms || []).find((r) => r.id === m.room_id) : null;
  };
  const home = homes.find(piece) || homes.find(pieceThermostat) || homes[0];
  if (!home) throw new ErreurNetatmo('Aucune maison trouvée sur ce compte Netatmo', { definitive: false });
  const room = piece(home) || pieceThermostat(home) || null;
  const plannings = (home.schedules || [])
    .filter((s) => !s.type || s.type === 'therm')
    .map((s) => ({ id: s.id, name: s.name, selected: !!s.selected }));
  return {
    homeId: home.id,
    homeName: home.name || '',
    timezone: home.timezone || '',
    roomId: room?.id || null,
    roomName: room?.name || null,
    plannings,
    actif: plannings.find((s) => s.selected)?.id || null,
    auto: nomPlanning ? plannings.find((s) => s.name === nomPlanning)?.id || null : null,
    thermMode: home.therm_mode || null,
  };
}

// État de la pièce dans homestatus → { temperature, consigne, mode, fin (ms) }
export function etatPiece(homestatus, roomId) {
  const r = (homestatus?.home?.rooms || []).find((x) => String(x.id) === String(roomId));
  if (!r) return null;
  return {
    temperature: r.therm_measured_temperature ?? null,
    consigne: r.therm_setpoint_temperature ?? null,
    mode: r.therm_setpoint_mode || null,
    fin: r.therm_setpoint_end_time ? r.therm_setpoint_end_time * 1000 : null,
  };
}
