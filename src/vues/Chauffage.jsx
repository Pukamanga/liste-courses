import { useEffect, useState } from 'preact/hooks';
import { mettre, supprimer } from '../store.js';
import { configure, useSync } from '../sync.js';
import { reglages } from '../calcul.js';
import { libelleAbsence } from '../moteur/absences.js';
import { libelleDate, JOURS_COURTS, depuisIso } from '../moteur/dates.js';
import {
  ZONES, NOM_PLANNING, SEUIL_ABSENCE_LONGUE_JOURS, estLongue, temperatures,
} from '../../supabase/functions/chauffage/moteur.js';
import {
  apercu, reglagesChauffageActuels, majChauffage, periodesMaisonVide, visites,
  statutChauffage, synchroniserChauffage, changerPilotage, plusChaud, annulerPlusChaud,
} from '../chauffage.js';

const dateHeure = (t) => (t ? new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const heure = (t) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
const degres = (t) => `${String(t).replace('.', ',')} °C`;
const dateCourte = (iso) => { const d = depuisIso(iso); return `${JOURS_COURTS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };

export function Chauffage() {
  const sync = useSync();
  return (
    <div>
      <div class="entete"><h1>Chauffage</h1></div>
      {configure && sync.email ? <Thermostat email={sync.email} /> : (
        <div class="carte"><p class="doux">Connectez-vous (Supabase) pour piloter le thermostat. L’aperçu reste disponible.</p></div>
      )}
      <Apercu />
      <MaisonVide />
      <Visites />
      <ReglagesChauffage />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Thermostat : statut, pilotage automatique, + chaud
// ---------------------------------------------------------------------------

function Thermostat({ email }) {
  const [etat, setEtat] = useState(null);
  const [message, setMessage] = useState(null);
  const [occupe, setOccupe] = useState(false);
  const C = reglagesChauffageActuels();

  const charger = () => statutChauffage().then(setEtat).catch((e) => setMessage({ ok: false, message: e.message }));
  useEffect(() => { charger(); }, [email]);

  const agir = async (f, ok) => {
    setOccupe(true); setMessage(null);
    try {
      const r = await f();
      if (r?.statut === 'erreur') setMessage({ ok: false, message: r.message });
      else if (r?.statut === 'occupe') setMessage({ ok: false, message: 'Une synchronisation est déjà en cours, réessayez dans un instant.' });
      else if (ok) setMessage({ ok: true, message: typeof ok === 'function' ? ok(r) : ok });
      await charger();
    } catch (e) {
      setMessage({ ok: false, message: e.message });
    } finally {
      setOccupe(false);
    }
  };

  const pret = etat?.netatmoConfigure && etat?.jeton?.present && !etat?.jeton?.bloque;
  return (
    <div class="carte">
      <div class="rangee" style="justify-content:space-between">
        <h3>Thermostat {etat?.piece ? `· ${etat.piece}` : ''}</h3>
        {etat?.salon && !etat.salon.erreur && (
          <span class="puce">{etat.salon.temperature != null ? `${degres(etat.salon.temperature)} mesurés` : ''}
            {etat.salon.consigne != null ? ` · consigne ${degres(etat.salon.consigne)}` : ''}</span>
        )}
      </div>
      {message && <p class={message.ok ? 'petit-texte' : 'erreur petit-texte'}>{message.ok ? '✓ ' : ''}{message.message}</p>}
      {!etat && !message && <p class="doux petit-texte">Lecture de l’état…</p>}
      {etat && !etat.netatmoConfigure && <p class="erreur petit-texte">Secrets NETATMO_CLIENT_ID / NETATMO_CLIENT_SECRET manquants dans Supabase (voir le README).</p>}
      {etat?.netatmoConfigure && !etat.jeton.present && <p class="erreur petit-texte">Aucun jeton Netatmo : renseignez le secret NETATMO_REFRESH_TOKEN (voir le README).</p>}
      {etat?.jeton?.bloque && <p class="erreur petit-texte">⚠️ {etat.jeton.erreur || 'Jeton Netatmo refusé'} — générez un nouveau jeton (README).</p>}

      {etat && (
        <>
          <label class="case interrupteur" style="margin:10px 0">
            <input type="checkbox" checked={etat.pilotage} disabled={occupe || !pret}
              onChange={(e) => {
                const actif = e.target.checked;
                agir(() => changerPilotage(actif), actif
                  ? `Pilotage automatique activé : le planning « ${NOM_PLANNING} » est actif.`
                  : 'Pilotage automatique coupé : retour au planning précédent.');
              }} />
            <span><b>Pilotage automatique</b><br />
              <span class="doux petit-texte">{etat.pilotage ? `Le thermostat suit le planning « ${NOM_PLANNING} ».` : 'Le thermostat suit son planning habituel.'}</span></span>
          </label>

          <div class="rangee">
            {etat.boost_jusqua
              ? <button class="btn petit" disabled={occupe || !pret} onClick={() => agir(annulerPlusChaud, 'Retour au planning.')}>
                  Annuler « + chaud » (jusqu’à {heure(etat.boost_jusqua)})</button>
              : <button class="btn petit principal" disabled={occupe || !pret}
                  onClick={() => agir(plusChaud, (r) => `${degres(r.temp)} jusqu’à ${heure(r.fin)}.`)}>
                  🔥 + chaud maintenant (+{String(C.boost.delta).replace('.', ',')} °C, {C.boost.dureeMin / 60 >= 1 ? `${String(C.boost.dureeMin / 60).replace('.', ',')} h` : `${C.boost.dureeMin} min`})</button>}
            <button class="btn petit" disabled={occupe || !pret} onClick={() => agir(synchroniserChauffage, (r) => (r?.envoye ? 'Planning envoyé au thermostat.' : 'Planning déjà à jour.'))}>Synchroniser maintenant</button>
            <button class="btn petit" disabled={occupe} onClick={charger}>Actualiser</button>
          </div>

          <p class="petit-texte" style="margin:10px 0 0">
            <b>Dernière synchro :</b>{' '}
            {etat.derniere_synchro
              ? <>{etat.statut === 'ok' ? '✓ OK' : '⚠️ Erreur'} · {dateHeure(etat.derniere_synchro)}{etat.message ? ` · ${etat.message}` : ''}</>
              : <span class="doux">jamais</span>}
            {etat.envoye_le && <><br /><span class="doux">Planning envoyé le {dateHeure(etat.envoye_le)}</span></>}
            {etat.prochaine_synchro && <><br /><span class="doux">Prochaine mise à jour vers {dateHeure(etat.prochaine_synchro)}</span></>}
            {etat.absence_fin && <><br />🧳 Mode absent jusqu’au {dateHeure(etat.absence_fin)}</>}
          </p>
          {etat.salon?.erreur && <p class="erreur petit-texte">{etat.salon.erreur}</p>}
          {etat.journal?.length > 0 && (
            <details style="margin-top:6px">
              <summary class="petit-texte">Journal</summary>
              {etat.journal.map((l, i) => (
                <div key={i} class="petit-texte" style="margin:3px 0">
                  <span class="doux">{dateHeure(l.le)}</span> {l.ok ? '✓' : '⚠️'} {l.action}{l.message ? ` : ${l.message}` : ''}
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Aperçu des 7 prochains jours
// ---------------------------------------------------------------------------

function libelleZone(c) {
  if (c.zone === 'absence') return c.mode === 'hg' ? 'Hors-gel' : 'Maison vide';
  return ZONES[c.zone]?.libelle || c.zone;
}

function Apercu() {
  const jours = apercu();
  const { noms } = reglages();
  return (
    <div class="carte">
      <h3>Les 7 prochains jours</h3>
      <p class="doux petit-texte">Heure à laquelle la température est atteinte (le thermostat anticipe la chauffe). Recalculé à chaque
        modification du planning et chaque nuit à 3h.</p>
      <div class="legende">
        {Object.entries(ZONES).map(([k, z]) => <span key={k}><i style={`background:${z.couleur}`} />{z.libelle}</span>)}
      </div>
      {jours.map((j) => (
        <div key={j.date} class="jour-chauffage">
          <div class="jour-chauffage-titre">
            <b>{libelleDate(j.date)}</b>
            <span class="doux petit-texte">
              {[j.infos.moi && `${j.infos.moi}`, j.infos.julie && `${j.infos.julie}`].filter(Boolean).join(' / ') || 'planning vide'}
              {j.infos.ecole ? ' · école' : j.infos.vacances ? ' · vacances' : j.infos.ferie ? ' · férié' : ''}
              {j.infos.gp ? ' · grands-parents' : ''}
              {j.infos.absents.map((a) => ` · ${libelleAbsence(a.qui, a.plages, noms)}`).join('')}
            </span>
          </div>
          <div class="barre" role="img" aria-label={j.creneaux.map((c) => `${c.debut} ${libelleZone(c)} ${c.temp} degrés`).join(', ')}>
            {j.creneaux.map((c, i) => {
              const fin = j.creneaux[i + 1]?.min ?? 1440;
              return <span key={i} style={`width:${((fin - c.min) / 1440) * 100}%;background:${ZONES[c.zone]?.couleur || '#999'}`} title={`${c.debut} ${libelleZone(c)} ${degres(c.temp)}`} />;
            })}
          </div>
          <div class="graduation"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>24h</span></div>
          <div class="creneaux-texte">
            {j.creneaux.map((c, i) => (
              <span key={i}><i style={`background:${ZONES[c.zone]?.couleur || '#999'}`} />{c.debut} {libelleZone(c)} {degres(c.temp)}</span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Maison vide
// ---------------------------------------------------------------------------

function MaisonVide() {
  const liste = periodesMaisonVide();
  const C = reglagesChauffageActuels();
  const vide = { debut: '', heureDepart: '09:00', fin: '', heureRetour: '18:00' };
  const [form, setForm] = useState(vide);
  const valide = form.debut && form.fin && `${form.fin}${form.heureRetour}` > `${form.debut}${form.heureDepart}`;
  const ajouter = () => {
    if (!valide) return;
    mettre('maisonvide', `mv-${Date.now()}`, { ...form });
    setForm(vide);
  };
  const T = temperatures(C);
  return (
    <div class="carte">
      <h3>🧳 Maison vide</h3>
      <p class="doux petit-texte">Quand nous partons tous. Pour l’absence d’une seule personne : onglet Planning → Absences. Pendant ces périodes : {C.maisonVide.mode === 'hg' ? `hors-gel (${degres(T.horsGel)})` : `Éco (${degres(T.eco)})`},
        puis retour au Confort à l’heure de retour. Au-delà de {SEUIL_ABSENCE_LONGUE_JOURS} jours, le thermostat passe en mode
        {C.maisonVide.mode === 'hg' ? ' hors-gel' : ' absent'} jusqu’à {C.maisonVide.repriseAvantRetourH} h avant le retour (pilotage automatique actif).</p>
      {liste.map((v) => (
        <div class="rangee" key={v.id} style="justify-content:space-between;margin:6px 0">
          <span>Du {dateCourte(v.debut)} {v.heureDepart || '00:00'} au {dateCourte(v.fin)} {v.heureRetour || '18:00'}
            {estLongue(v) && <span class="puce" style="margin-left:6px">mode {C.maisonVide.mode === 'hg' ? 'hors-gel' : 'absent'}</span>}</span>
          <button class="btn petit danger" onClick={() => supprimer('maisonvide', v.id)}>Retirer</button>
        </div>
      ))}
      <div class="rangee" style="margin-top:8px">
        <label class="champ">Départ le<input type="date" value={form.debut} onInput={(e) => setForm({ ...form, debut: e.target.value })} /></label>
        <label class="champ">à<input type="time" value={form.heureDepart} onInput={(e) => setForm({ ...form, heureDepart: e.target.value })} /></label>
        <label class="champ">Retour le<input type="date" value={form.fin} onInput={(e) => setForm({ ...form, fin: e.target.value })} /></label>
        <label class="champ">à<input type="time" value={form.heureRetour} onInput={(e) => setForm({ ...form, heureRetour: e.target.value })} /></label>
        <button class="btn" style="align-self:flex-end" onClick={ajouter} disabled={!valide}>Ajouter</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Visites
// ---------------------------------------------------------------------------

function Visites() {
  const liste = visites();
  const C = reglagesChauffageActuels();
  const vide = { date: '', debut: '14:00', fin: '18:00', temp: C.temperatures.visite };
  const [form, setForm] = useState(vide);
  const valide = form.date && form.debut && form.fin && form.fin > form.debut && Number(form.temp) >= 7 && Number(form.temp) <= 30;
  const ajouter = () => {
    if (!valide) return;
    mettre('visites', `visite-${Date.now()}`, { ...form, temp: Number(form.temp) });
    setForm(vide);
  };
  return (
    <div class="carte">
      <h3>👋 Visites</h3>
      <p class="doux petit-texte">Température choisie pendant la visite, quel que soit le reste du planning.</p>
      {liste.map((v) => (
        <div class="rangee" key={v.id} style="justify-content:space-between;margin:6px 0">
          <span>{dateCourte(v.date)} de {v.debut} à {v.fin} · {degres(v.temp ?? C.temperatures.visite)}</span>
          <button class="btn petit danger" onClick={() => supprimer('visites', v.id)}>Retirer</button>
        </div>
      ))}
      <div class="rangee" style="margin-top:8px">
        <label class="champ">Date<input type="date" value={form.date} onInput={(e) => setForm({ ...form, date: e.target.value })} /></label>
        <label class="champ">De<input type="time" value={form.debut} onInput={(e) => setForm({ ...form, debut: e.target.value })} /></label>
        <label class="champ">À<input type="time" value={form.fin} onInput={(e) => setForm({ ...form, fin: e.target.value })} /></label>
        <label class="champ">°C<input type="number" min="7" max="30" step="0.5" style="width:70px" value={form.temp} onInput={(e) => setForm({ ...form, temp: e.target.value })} /></label>
        <button class="btn" style="align-self:flex-end" onClick={ajouter} disabled={!valide}>Ajouter</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Réglages du chauffage
// ---------------------------------------------------------------------------

function Nombre({ libelle, valeur, onChange, pas = 'any', largeur = 80 }) {
  return (
    <label class="champ">{libelle}
      <input type="number" step={pas} style={`width:${largeur}px`} value={valeur}
        onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} />
    </label>
  );
}

function Heure({ libelle, valeur, onChange }) {
  return <label class="champ">{libelle}<input type="time" value={valeur || ''} onChange={(e) => e.target.value && onChange(e.target.value)} /></label>;
}

function ReglagesChauffage() {
  const C = reglagesChauffageActuels();
  const { noms } = reglages();
  const set = (cle, sous, v) => majChauffage(cle, { ...C[cle], [sous]: v });
  return (
    <details class="carte">
      <summary>Réglages du chauffage</summary>
      <h2>Températures (°C)</h2>
      <div class="rangee">
        <Nombre libelle="Confort" pas="0.5" valeur={C.temperatures.confort} onChange={(v) => set('temperatures', 'confort', v)} />
        <Nombre libelle="Éco" pas="0.5" valeur={C.temperatures.eco} onChange={(v) => set('temperatures', 'eco', v)} />
        <Nombre libelle="Nuit" pas="0.5" valeur={C.temperatures.nuit} onChange={(v) => set('temperatures', 'nuit', v)} />
        <Nombre libelle="Hors-gel" pas="0.5" valeur={C.temperatures.horsGel} onChange={(v) => set('temperatures', 'horsGel', v)} />
        <Nombre libelle="Grands-parents : Confort +" pas="0.5" valeur={C.temperatures.bonusGP} onChange={(v) => set('temperatures', 'bonusGP', v)} />
        <Nombre libelle="Visite (par défaut)" pas="0.5" valeur={C.temperatures.visite} onChange={(v) => set('temperatures', 'visite', v)} />
      </div>
      <h2>Horaires</h2>
      <div class="rangee">
        <Heure libelle="Nuit à partir de" valeur={C.nuit} onChange={(v) => majChauffage('nuit', v)} />
        <Heure libelle="Lever (jour d’école)" valeur={C.lever.ecole} onChange={(v) => set('lever', 'ecole', v)} />
        <Heure libelle="Lever (mercredi, week-end, vacances)" valeur={C.lever.libre} onChange={(v) => set('lever', 'libre', v)} />
        <Heure libelle={`Lever de ${noms.moi} (poste du matin)`} valeur={C.leverPoste.moi} onChange={(v) => set('leverPoste', 'moi', v)} />
        <Heure libelle={`Lever de ${noms.julie} (poste du matin)`} valeur={C.leverPoste.julie} onChange={(v) => set('leverPoste', 'julie', v)} />
        <Nombre libelle="Retour en Nuit après un départ matinal si les autres dorment plus de (min)" valeur={C.seuilNuitMin} onChange={(v) => majChauffage('seuilNuitMin', v)} />
      </div>
      <div class="rangee">
        <Heure libelle="École : début" valeur={C.ecole.debut} onChange={(v) => set('ecole', 'debut', v)} />
        <Heure libelle="École : fin" valeur={C.ecole.fin} onChange={(v) => set('ecole', 'fin', v)} />
        <Heure libelle="Sieste après un poste du matin jusqu’à" valeur={C.siesteJusqua} onChange={(v) => majChauffage('siesteJusqua', v)} />
      </div>
      <p class="doux petit-texte">Jours d’école, vacances scolaires et horaires des postes : onglet Réglages (communs avec les repas).</p>
      <h2>Maison vide et « + chaud »</h2>
      <div class="rangee">
        <label class="champ">Maison vide
          <select value={C.maisonVide.mode} onChange={(e) => set('maisonVide', 'mode', e.target.value)}>
            <option value="eco">Éco</option><option value="hg">Hors-gel</option>
          </select>
        </label>
        <Nombre libelle="Absence longue : reprise du planning avant le retour (h)" valeur={C.maisonVide.repriseAvantRetourH} onChange={(v) => set('maisonVide', 'repriseAvantRetourH', v)} />
        <Nombre libelle="+ chaud : °C en plus" pas="0.5" valeur={C.boost.delta} onChange={(v) => set('boost', 'delta', v)} />
        <Nombre libelle="+ chaud : durée (min)" pas="15" valeur={C.boost.dureeMin} onChange={(v) => set('boost', 'dureeMin', v)} />
      </div>
      <div class="rangee">
        <label class="champ">Pièce Netatmo
          <input type="text" style="width:140px" value={C.piece} onChange={(e) => majChauffage('piece', e.target.value.trim() || 'Salon')} />
        </label>
        <button class="btn petit danger" style="align-self:flex-end" onClick={() => { if (confirm('Revenir aux réglages du chauffage par défaut ?')) mettre('reglages', 'chauffage', {}); }}>Réglages par défaut</button>
      </div>
    </details>
  );
}
