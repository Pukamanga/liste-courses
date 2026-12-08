-- ============================================================================
-- Migration : nouvelles collections du module Chauffage dans public.docs
--   maisonvide : périodes « Maison vide » {debut, heureDepart, fin, heureRetour}
--   visites    : visites {date, debut, fin, temp}
-- (les réglages du chauffage sont dans la collection existante « reglages », id « chauffage »)
--
-- À exécuter une fois dans Supabase → SQL Editor → New query → Run (AVANT supabase/chauffage.sql).
-- Ré-exécutable sans risque.
-- ============================================================================
alter table public.docs drop constraint if exists docs_coll_check;
alter table public.docs add constraint docs_coll_check
  check (coll in ('jours', 'gp', 'plats', 'menus', 'courses', 'reglages', 'maisonvide', 'visites'));
