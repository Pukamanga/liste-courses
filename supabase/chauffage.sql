-- ============================================================================
-- Chauffage : programmation automatique du thermostat Netatmo (fonction Supabase « chauffage »).
--
-- À exécuter une fois dans Supabase → SQL Editor → New query → Run,
-- APRÈS les fichiers de supabase/migrations/. Ré-exécutable sans risque.
--
-- Fonctionnement :
--   1. chaque modification du planning (jours, grands-parents, absences, maison vide, visites, réglages utiles)
--      est notée dans chauffage.file par un déclencheur sur public.docs, avec un délai de 5 minutes
--      (plusieurs modifications rapprochées sont regroupées en un seul envoi) ;
--   2. chaque nuit à 3h (heure de Paris), un recalcul complet est demandé ;
--   3. chaque minute, s'il y a du travail arrivé à échéance, pg_cron appelle la fonction chauffage ;
--   4. la fonction calcule les 7 prochains jours et met à jour le planning Netatmo « Auto – Appli »,
--      seulement s'il a changé.
--
-- Tout est rangé dans un schéma « chauffage » qui n'est PAS exposé par l'API : les jetons Netatmo ne
-- sont lisibles ni depuis l'application, ni depuis le web (aucun droit pour anon / authenticated).
-- ============================================================================

create schema if not exists chauffage;
revoke all on schema chauffage from public, anon, authenticated;

-- Jetons Netatmo (une seule ligne). Le refresh token change à CHAQUE rafraîchissement :
-- la fonction enregistre toujours le dernier reçu.
create table if not exists chauffage.compte (
  id            int primary key default 1 check (id = 1),
  refresh_token text,
  access_token  text,
  expire_le     timestamptz,
  source        text,         -- empreinte du jeton initial (secret NETATMO_REFRESH_TOKEN) déjà utilisé
  verrou_jusqu  timestamptz not null default '-infinity', -- un seul rafraîchissement à la fois
  erreur        text,
  bloque        boolean not null default false, -- jeton refusé : il faut en générer un nouveau
  maj_le        timestamptz
);
insert into chauffage.compte (id) values (1) on conflict do nothing;

-- État de la synchronisation (une seule ligne)
create table if not exists chauffage.etat (
  id                 int primary key default 1 check (id = 1),
  url                text,        -- adresse de la fonction (notée par la fonction elle-même)
  home_id            text,
  home_nom           text,
  room_id            text,
  room_nom           text,
  schedule_id        text,        -- planning « Auto – Appli »
  planning_precedent text,        -- planning actif avant le pilotage automatique
  pilotage           boolean not null default false,
  empreinte          text,        -- empreinte du dernier planning envoyé
  envoye_le          timestamptz, -- dernier envoi effectif du planning
  derniere_synchro   timestamptz, -- dernière tentative
  statut             text,        -- 'ok' | 'erreur'
  message            text,
  absence_id         text,        -- période « maison vide » longue appliquée par setthermmode
  absence_fin        timestamptz,
  boost_jusqua       timestamptz,
  verrou_jusqu       timestamptz not null default '-infinity',
  verrou_jeton       text
);
insert into chauffage.etat (id) values (1) on conflict do nothing;

-- Journal des synchronisations et des commandes (les 300 dernières lignes sont gardées)
create table if not exists chauffage.journal (
  id      bigserial primary key,
  le      timestamptz not null default now(),
  action  text not null,
  ok      boolean not null,
  message text
);

-- Travail à faire : « planning » (recalcul) à partir de pas_avant
create table if not exists chauffage.file (
  cle       text primary key,
  pas_avant timestamptz not null
);

alter table chauffage.compte enable row level security;
alter table chauffage.etat enable row level security;
alter table chauffage.journal enable row level security;
alter table chauffage.file enable row level security;
-- Aucune policy : aucune ligne n'est lisible ni modifiable par anon / authenticated.
revoke all on all tables in schema chauffage from public, anon, authenticated;
revoke all on all sequences in schema chauffage from public, anon, authenticated;

-- Demander un recalcul (délai en minutes ; un nouveau changement repousse l'échéance : regroupement)
create or replace function chauffage.demander(delai_min int default 5)
returns void
language sql
set search_path = chauffage
as $$
  insert into chauffage.file (cle, pas_avant) values ('planning', now() + make_interval(mins => delai_min))
  on conflict (cle) do update set pas_avant = excluded.pas_avant;
$$;
revoke all on function chauffage.demander(int) from public, anon, authenticated;

-- Déclencheur : un changement qui peut modifier le chauffage → recalcul dans 5 minutes
create or replace function chauffage.noter_changement()
returns trigger
language plpgsql
security definer
set search_path = chauffage, public
as $$
begin
  if new.coll in ('gp', 'maisonvide', 'visites', 'absences')
     or (new.coll = 'reglages' and new.id = 'chauffage') then
    if tg_op = 'INSERT' or (old.data, old.deleted) is distinct from (new.data, new.deleted) then
      perform chauffage.demander(5);
    end if;
  elsif new.coll = 'jours' then
    if tg_op = 'INSERT'
       or (old.data -> 'moi', old.data -> 'julie', old.deleted)
          is distinct from (new.data -> 'moi', new.data -> 'julie', new.deleted) then
      perform chauffage.demander(5);
    end if;
  elsif new.coll = 'reglages' and new.id = 'regles' then
    if tg_op = 'INSERT'
       or (old.data -> 'postes', old.data -> 'trajetMin', old.data -> 'joursEcole', old.data -> 'vacances', old.deleted)
          is distinct from (new.data -> 'postes', new.data -> 'trajetMin', new.data -> 'joursEcole', new.data -> 'vacances', new.deleted) then
      perform chauffage.demander(5);
    end if;
  end if;
  return null;
exception when others then
  -- Ne jamais empêcher l'application d'enregistrer
  raise warning 'chauffage : %', sqlerrm;
  return null;
end;
$$;
revoke all on function chauffage.noter_changement() from public, anon, authenticated;

drop trigger if exists chauffage_netatmo on public.docs;
create trigger chauffage_netatmo
  after insert or update on public.docs
  for each row
  when (new.coll in ('jours', 'gp', 'maisonvide', 'visites', 'absences', 'reglages'))
  execute function chauffage.noter_changement();

-- Recalcul de nuit : appelée à 1h et 2h UTC, n'agit qu'à 3h heure de Paris (été comme hiver)
create or replace function chauffage.nuit()
returns void
language plpgsql
set search_path = chauffage
as $$
begin
  if extract(hour from now() at time zone 'Europe/Paris') = 3 then
    perform chauffage.demander(0);
  end if;
end;
$$;
revoke all on function chauffage.nuit() from public, anon, authenticated;

-- Tâches planifiées (extensions pg_cron et pg_net, disponibles sur tous les projets Supabase)
do $outer$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise warning 'Extensions pg_cron / pg_net indisponibles : le chauffage ne sera pas mis à jour automatiquement.';
    return;
  end if;
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;
  perform cron.schedule('chauffage-nuit', '0 1,2 * * *', 'select chauffage.nuit()');
  perform cron.schedule('chauffage', '* * * * *', $job$
    select net.http_post(
      url := e.url,
      body := '{"action": "traiter"}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 10000
    )
    from chauffage.etat e
    where e.url is not null
      and exists (select 1 from chauffage.file where pas_avant <= now())
  $job$);
end
$outer$;
