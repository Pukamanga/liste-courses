// Fonction Supabase « chauffage » : programme le thermostat Netatmo à partir du planning.
//
// Appels :
//   POST {action: "traiter"}                       pg_cron, chaque minute s'il y a du travail à échéance
//   POST {action: "statut" | "synchroniser" | "decouvrir" | "pilotage" (actif) | "boost" | "annuler_boost"}
//                                                  depuis l'application (jeton de session d'un membre)
//
// Secrets à définir dans Supabase (Edge Functions → Secrets) :
//   NETATMO_CLIENT_ID, NETATMO_CLIENT_SECRET : application créée sur dev.netatmo.com
//   NETATMO_REFRESH_TOKEN : jeton initial (générateur de jetons de dev.netatmo.com). Il ne sert qu'une
//     fois : ensuite le dernier refresh token renvoyé par Netatmo est gardé dans chauffage.compte.
// SUPABASE_URL, SUPABASE_ANON_KEY et SUPABASE_DB_URL sont fournis automatiquement.
// Déployée sans vérification du jeton (--no-verify-jwt) : pg_cron n'en a pas. L'application est
// authentifiée ici même ; « traiter » ne fait qu'envoyer ce qui est en attente.
import postgres from 'npm:postgres@3.4.5';
import { creerNetatmo } from './netatmo.js';
import { annulerBoost, boost, decouvrir, estMembre, noterUrl, pilotage, statut, traiter } from './synchro.js';

const env = (k: string) => Deno.env.get(k) ?? '';
const SUPABASE_URL = env('SUPABASE_URL').replace(/\/$/, '');
const URL_FONCTION = `${SUPABASE_URL}/functions/v1/chauffage`;

const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 3 });
const q = (texte: string, params: unknown[] = []) => sql.unsafe(texte, params as never[]);

const netatmoConfigure = Boolean(env('NETATMO_CLIENT_ID') && env('NETATMO_CLIENT_SECRET'));
const netatmo = creerNetatmo({ clientId: env('NETATMO_CLIENT_ID'), clientSecret: env('NETATMO_CLIENT_SECRET') });
const contexte = () => ({ q, netatmo, refreshInitial: env('NETATMO_REFRESH_TOKEN') || null, maintenant: new Date() });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Adresse e-mail de la personne connectée à l'application (vérifiée par Supabase Auth)
async function utilisateur(req: Request): Promise<string | null> {
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer .+/.test(auth)) return null;
  const rep = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: auth, apikey: req.headers.get('apikey') || env('SUPABASE_ANON_KEY') },
  });
  if (!rep.ok) return null;
  const u = await rep.json();
  return u?.email || null;
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') return json({ erreur: 'Méthode non prise en charge' }, 405);
    const corps = await req.json().catch(() => ({}));
    const action = corps?.action;

    if (action === 'traiter') {
      if (!netatmoConfigure) {
        await q(`update chauffage.file set pas_avant = now() + interval '2 hours' where pas_avant <= now()`);
        return json({ statut: 'netatmo_non_configure' });
      }
      const travail = traiter(contexte()).catch((e) => console.error('traitement', e));
      // Réponse immédiate à pg_cron ; le traitement continue en tâche de fond
      if (typeof EdgeRuntime !== 'undefined') { EdgeRuntime.waitUntil(travail); return json({ statut: 'lance' }); }
      return json(await travail);
    }

    const email = await utilisateur(req);
    if (!email) return json({ erreur: 'Connexion à l’application requise' }, 401);
    if (!(await estMembre(q, email))) return json({ erreur: 'Cette adresse n’est pas autorisée' }, 403);
    await noterUrl(q, URL_FONCTION); // pg_cron appellera cette adresse

    if (action === 'statut') {
      return json({ netatmoConfigure, ...(await statut(contexte(), { piece: netatmoConfigure })) });
    }
    if (!netatmoConfigure) return json({ erreur: 'NETATMO_CLIENT_ID / NETATMO_CLIENT_SECRET manquants dans les secrets Supabase' }, 500);
    if (action === 'decouvrir') return json(await decouvrir(contexte()));
    if (action === 'synchroniser') return json(await traiter(contexte(), { force: true }));
    if (action === 'pilotage') return json(await pilotage(contexte(), !!corps.actif));
    if (action === 'boost') return json(await boost(contexte()));
    if (action === 'annuler_boost') return json(await annulerBoost(contexte()));
    return json({ erreur: 'Action inconnue' }, 400);
  } catch (e) {
    console.error(e);
    return json({ erreur: (e as Error).message || String(e) }, 500);
  }
});
