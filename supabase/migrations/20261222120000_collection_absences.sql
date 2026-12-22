-- ============================================================================
-- Migration : nouvelle collection « absences » dans public.docs
--   absences : absences individuelles {qui: ['moi'|'julie'|'martin', …], debut, heureDepart, fin,
--              heureRetour, motif}
--
-- À exécuter une fois dans Supabase → SQL Editor → New query → Run, puis ré-exécuter
-- supabase/chauffage.sql (son déclencheur suit maintenant les absences). Ré-exécutable sans risque.
-- ============================================================================
alter table public.docs drop constraint if exists docs_coll_check;
alter table public.docs add constraint docs_coll_check
  check (coll in ('jours', 'gp', 'plats', 'menus', 'courses', 'reglages', 'maisonvide', 'visites', 'absences'));
