// Moteur de règles du chauffage : créneaux de chaque jour et conversion en planning Netatmo.
import { describe, expect, it } from 'vitest';
import { REGLAGES_DEFAUT } from '../src/moteur/reglages.js';
import {
  creneauxDuJour, septJours, versNetatmo, reglagesChauffage, reglesPlanning, DEFAUTS_PLANNING,
  instantParis, partiesParis, dateParis, absenceLongueEnCours, prochainDepartLong, arrondir,
} from '../supabase/functions/chauffage/moteur.js';

// Semaine de référence (hors vacances) : lundi 7 → dimanche 13 décembre 2026
const LUN = '2026-12-07', MAR = '2026-12-08', MER = '2026-12-09', SAM = '2026-12-12', DIM = '2026-12-13';
const VACANCES = '2026-12-22'; // mardi des vacances de Noël

function calcul(date, jour, extra = {}) {
  const ctx = { jours: { [date]: jour }, R: reglesPlanning(extra.regles), C: reglagesChauffage(extra.chauffage), ...extra };
  return creneauxDuJour(date, ctx);
}
const resume = (j) => j.creneaux.map((c) => `${c.debut} ${c.zone} ${c.temp}`);

describe('réglages', () => {
  it('reprend les horaires des postes, le trajet et les jours d’école de l’application', () => {
    const postes = Object.fromEntries(Object.entries(REGLAGES_DEFAUT.postes).map(([c, p]) => [c, { debut: p.debut, fin: p.fin }]));
    expect(DEFAUTS_PLANNING.postes).toEqual(postes);
    expect(DEFAUTS_PLANNING.trajetMin).toBe(REGLAGES_DEFAUT.trajetMin);
    expect(DEFAUTS_PLANNING.joursEcole).toEqual(REGLAGES_DEFAUT.joursEcole);
    expect(DEFAUTS_PLANNING.noms).toEqual(REGLAGES_DEFAUT.noms);
    expect(reglesPlanning().vacances).toEqual(REGLAGES_DEFAUT.vacances);
  });

  it('fusionne les réglages enregistrés avec les valeurs par défaut', () => {
    const C = reglagesChauffage({ temperatures: { confort: 20 }, leverPoste: { julie: '05:15' } });
    expect(C.temperatures).toMatchObject({ confort: 20, eco: 16, nuit: 17 });
    expect(C.leverPoste).toEqual({ moi: '05:00', julie: '05:15' });
  });
});

describe('créneaux d’un jour', () => {
  it('jour d’école, un M + un S : Éco de 13h à 16h, Confort le reste de la journée, Nuit la nuit', () => {
    expect(resume(calcul(LUN, { moi: 'M', julie: 'S' }))).toEqual([
      '00:00 nuit 17', '05:00 confort 19', '13:00 eco 16', '16:00 confort 19', '21:00 nuit 17',
    ]);
    // Julie du matin : lever à 5h30 ; départ à 6h, les autres se lèvent à 7h (1 h < 1h30) → Confort
    expect(resume(calcul(MAR, { moi: 'S', julie: 'M' }))).toEqual([
      '00:00 nuit 17', '05:30 confort 19', '13:00 eco 16', '16:00 confort 19', '21:00 nuit 17',
    ]);
  });

  it('mercredi, un M + un S : pas d’Éco (Martin à la maison)', () => {
    const j = calcul(MER, { moi: 'M', julie: 'S' });
    expect(j.creneaux.some((c) => c.zone === 'eco')).toBe(false);
    // lever des autres à 8h : 2 h après le départ (> 1h30) → Nuit entre les deux
    expect(resume(j)).toEqual(['00:00 nuit 17', '05:00 confort 19', '06:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
  });

  it('week-end travaillé : Martin seul de 13h à 14h30, la maison reste occupée', () => {
    expect(resume(calcul(SAM, { moi: 'M', julie: 'S' }))).toEqual([
      '00:00 nuit 17', '05:00 confort 19', '06:00 nuit 17', '08:00 confort 19', '21:00 nuit 17',
    ]);
    expect(resume(calcul(DIM, { moi: 'S', julie: 'R' }))).toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
  });

  it('moi du matin un jour d’école : Confort dès 5h00 sans interruption', () => {
    expect(resume(calcul(LUN, { moi: 'M', julie: 'R' }))).toEqual(['00:00 nuit 17', '05:00 confort 19', '21:00 nuit 17']);
  });

  it('Julie du matin un samedi : Confort 5h30–6h00, Nuit 6h00–8h00, Confort ensuite', () => {
    expect(resume(calcul(SAM, { moi: 'R', julie: 'M' }))).toEqual([
      '00:00 nuit 17', '05:30 confort 19', '06:00 nuit 17', '08:00 confort 19', '21:00 nuit 17',
    ]);
  });

  it('le seuil de retour en Nuit est réglable', () => {
    expect(resume(calcul(SAM, { moi: 'R', julie: 'M' }, { chauffage: { seuilNuitMin: 150 } }))).toEqual([
      '00:00 nuit 17', '05:30 confort 19', '21:00 nuit 17',
    ]);
  });

  it('jour d’école M2 + S : Éco de 13h00 au retour de Martin (16h30)', () => {
    expect(resume(calcul(LUN, { moi: 'M2', julie: 'S' }))).toEqual([
      '00:00 nuit 17', '07:00 confort 19', '13:00 eco 16', '16:30 confort 19', '21:00 nuit 17',
    ]);
  });

  it('repos des deux : lever à 7h un jour d’école, 8h le mercredi et le week-end', () => {
    expect(resume(calcul(LUN, { moi: 'R', julie: 'R' }))).toEqual(['00:00 nuit 17', '07:00 confort 19', '21:00 nuit 17']);
    expect(resume(calcul(MER, { moi: 'R', julie: 'CA' }))).toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
    expect(resume(calcul(DIM, {}))).toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
  });

  it('vacances scolaires : lever à 8h, Martin à la maison, pas d’Éco ni de sieste', () => {
    const j = calcul(VACANCES, { moi: 'M', julie: 'S' });
    expect(j.infos).toMatchObject({ ecole: false, vacances: true });
    expect(resume(j)).toEqual(['00:00 nuit 17', '05:00 confort 19', '06:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
  });

  it('jour férié un lundi : pas d’école', () => {
    const j = calcul('2027-04-26', { moi: 'M', julie: 'S' }); // pas un férié, juste après les vacances : école
    expect(j.infos.ecole).toBe(true);
    const f = calcul('2027-05-17', { moi: 'M', julie: 'S' }); // lundi de Pentecôte
    expect(f.infos).toMatchObject({ ecole: false, ferie: 'Lundi de Pentecôte' });
    expect(f.creneaux.some((c) => c.zone === 'eco')).toBe(false);
  });

  describe('séjour des grands-parents', () => {
    const gp = [{ debut: LUN, fin: '2026-12-11', nb: 2 }];
    it('Confort + 1 °C (20 °C) toute la journée, même si nous partons tous les deux', () => {
      expect(resume(calcul(MAR, { moi: 'S', julie: 'S' }, { gp }))).toEqual(['00:00 nuit 17', '07:00 gp 20', '21:00 nuit 17']);
    });
    it('M + M : le lever le plus tôt compte', () => {
      const j = calcul(LUN, { moi: 'M', julie: 'M' }, { gp });
      expect(resume(j)).toEqual(['00:00 nuit 17', '05:00 gp 20', '21:00 nuit 17']);
      expect(j.infos.gp).toBe(2);
    });
    it('M + M un samedi : retour en Nuit jusqu’au lever des grands-parents', () => {
      const gpSam = [{ debut: SAM, fin: DIM, nb: 1 }];
      expect(resume(calcul(SAM, { moi: 'M', julie: 'M' }, { gp: gpSam }))).toEqual([
        '00:00 nuit 17', '05:00 gp 20', '06:00 nuit 17', '08:00 gp 20', '21:00 nuit 17',
      ]);
    });
  });

  describe('maison vide', () => {
    const maisonVide = [{ id: 'mv1', debut: '2026-12-05', heureDepart: '09:00', fin: LUN, heureRetour: '17:30' }];
    it('Éco pendant l’absence, Confort à l’heure de retour', () => {
      expect(resume(calcul('2026-12-05', {}, { maisonVide }))).toEqual(['00:00 nuit 17', '08:00 confort 19', '09:00 absence 16']);
      expect(resume(calcul('2026-12-06', {}, { maisonVide }))).toEqual(['00:00 absence 16']);
      expect(resume(calcul(LUN, { moi: 'CA', julie: 'CA' }, { maisonVide }))).toEqual([
        '00:00 absence 16', '17:30 confort 19', '21:00 nuit 17',
      ]);
    });
    it('hors-gel au choix dans les réglages', () => {
      const j = calcul('2026-12-06', {}, { maisonVide, chauffage: { maisonVide: { mode: 'hg' } } });
      expect(j.creneaux).toEqual([{ debut: '00:00', min: 0, zone: 'absence', temp: 7, mode: 'hg' }]);
    });
    it('une période supprimée ne compte plus', () => {
      expect(resume(calcul('2026-12-06', {}, { maisonVide: [{ ...maisonVide[0], deleted: true }] })))
        .toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
    });
  });

  describe('visites', () => {
    it('zone spéciale à la température choisie, 20 °C par défaut', () => {
      const visites = [{ date: SAM, debut: '14:00', fin: '18:00', temp: 21 }, { date: SAM, debut: '20:00', fin: '23:00' }];
      expect(resume(calcul(SAM, { moi: 'R', julie: 'R' }, { visites }))).toEqual([
        '00:00 nuit 17', '08:00 confort 19', '14:00 visite 21', '18:00 confort 19', '20:00 visite 20', '23:00 nuit 17',
      ]);
    });
    it('une visite l’après-midi d’un jour d’Éco', () => {
      const visites = [{ date: LUN, debut: '14:10', fin: '15:20', temp: 20 }];
      expect(resume(calcul(LUN, { moi: 'M', julie: 'S' }, { visites }))).toEqual([
        '00:00 nuit 17', '05:00 confort 19', '13:00 eco 16', '14:00 visite 20', '15:30 eco 16', '16:00 confort 19', '21:00 nuit 17',
      ]);
    });
  });

  it('arrondit au quart d’heure : montée avancée, baisse retardée', () => {
    // poste à 06:10 → départ 5h55 ; retour 14h25 ; lever réglé à 5h10
    const j = calcul(LUN, { moi: 'M', julie: 'S' }, {
      regles: { postes: { M: { debut: '06:10', fin: '14:10' }, S: { debut: '13:22', fin: '21:15' } } },
      chauffage: { leverPoste: { moi: '05:10' } },
    });
    expect(resume(j)).toEqual(['00:00 nuit 17', '05:00 confort 19', '13:15 eco 16', '16:00 confort 19', '21:00 nuit 17']);
    for (const c of j.creneaux) expect(c.min % 15).toBe(0);
    const temp = { a: 1, b: 2 };
    // une courte montée dure au moins un quart d'heure ; une courte baisse disparaît
    expect(arrondir([[0, 'a'], [600, 'b'], [605, 'a']], (k) => temp[k])).toEqual([[0, 'a'], [600, 'b'], [615, 'a']]);
    expect(arrondir([[0, 'b'], [600, 'a'], [605, 'b']], (k) => temp[k])).toEqual([[0, 'b']]);
  });
});

describe('changements d’heure', () => {
  it('passage à l’heure d’été (28 mars 2027) : le jour garde ses heures locales', () => {
    expect(resume(calcul('2027-03-28', { moi: 'R', julie: 'R' }))).toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
    expect(new Date(instantParis('2027-03-27', '08:00')).toISOString()).toBe('2027-03-27T07:00:00.000Z');
    expect(new Date(instantParis('2027-03-28', '08:00')).toISOString()).toBe('2027-03-28T06:00:00.000Z');
    expect(new Date(instantParis('2027-03-28', '02:30')).toISOString()).toBe('2027-03-28T01:30:00.000Z'); // 3h30 réelle
    expect(dateParis(new Date('2027-03-27T23:30:00Z'))).toBe('2027-03-28');
    expect(partiesParis(Date.parse('2027-03-28T01:00:00Z'))).toMatchObject({ date: '2027-03-28', heure: '03:00' });
  });

  it('passage à l’heure d’hiver (25 octobre 2026)', () => {
    expect(new Date(instantParis('2026-10-24', '21:00')).toISOString()).toBe('2026-10-24T19:00:00.000Z');
    expect(new Date(instantParis('2026-10-25', '21:00')).toISOString()).toBe('2026-10-25T20:00:00.000Z');
    expect(new Date(instantParis('2026-10-25', '02:30')).toISOString()).toBe('2026-10-25T00:30:00.000Z'); // la première
    expect(dateParis(new Date('2026-10-25T22:59:00Z'))).toBe('2026-10-25');
    expect(dateParis(new Date('2026-10-25T23:00:00Z'))).toBe('2026-10-26');
  });

  it('la semaine glissante qui contient un changement d’heure garde le bon jour de la semaine', () => {
    const jours = septJours('2026-10-22', { jours: {} }); // jeudi → mercredi, avec le dimanche 25
    const n = versNetatmo(jours, { roomId: 'r', C: reglagesChauffage() });
    // dimanche (6e jour de la semaine Netatmo) : Confort à 8h
    expect(n.timetable).toContainEqual({ zone_id: 0, m_offset: 6 * 1440 + 480 });
  });

  it('maison vide longue à cheval sur le changement d’heure : fin du mode absent en heure de Paris', () => {
    const C = reglagesChauffage();
    const v = [{ id: 'long', debut: '2027-03-20', heureDepart: '10:00', fin: '2027-04-02', heureRetour: '18:00' }];
    const a = absenceLongueEnCours(v, Date.parse('2027-03-29T12:00:00Z'), C);
    expect(a).toEqual({ id: 'long', mode: 'away', fin: Date.parse('2027-04-02T13:00:00Z') }); // 15h à Paris (retour − 3 h)
  });
});

describe('maison vide de plus de 7 jours', () => {
  const C = reglagesChauffage();
  const longue = { id: 'l', debut: '2026-12-19', heureDepart: '08:00', fin: '2027-01-03', heureRetour: '16:00' };
  const courte = { id: 'c', debut: '2026-12-10', heureDepart: '08:00', fin: '2026-12-14', heureRetour: '16:00' };
  it('détecte la période en cours et le mode (absent ou hors-gel)', () => {
    expect(absenceLongueEnCours([courte, longue], Date.parse('2026-12-12T12:00:00Z'), C)).toBe(null);
    expect(absenceLongueEnCours([courte, longue], Date.parse('2026-12-25T12:00:00Z'), C))
      .toEqual({ id: 'l', mode: 'away', fin: Date.parse('2027-01-03T12:00:00Z') });
    expect(absenceLongueEnCours([longue], Date.parse('2026-12-25T12:00:00Z'), reglagesChauffage({ maisonVide: { mode: 'hg' } })).mode).toBe('hg');
    expect(absenceLongueEnCours([longue], Date.parse('2027-01-03T12:30:00Z'), C)).toBe(null); // le planning a repris
  });
  it('donne l’heure du prochain départ pour réveiller la synchronisation', () => {
    expect(prochainDepartLong([courte, longue], Date.parse('2026-12-08T12:00:00Z'))).toBe(Date.parse('2026-12-19T07:00:00Z'));
    expect(prochainDepartLong([courte, longue], Date.parse('2026-12-20T12:00:00Z'))).toBe(null);
  });
});

describe('conversion en planning Netatmo', () => {
  const jours = { [LUN]: { moi: 'M', julie: 'S' }, '2026-12-14': { moi: 'M', julie: 'S' } };
  const C = reglagesChauffage();

  it('place chaque jour des 7 prochains jours dans son jour de la semaine (lundi 00:00 = 0)', () => {
    // aujourd'hui : mercredi 9 → mardi 15 ; le lundi de la semaine type est donc le lundi 14
    const sept = septJours(MER, { jours, C });
    expect(sept.map((j) => j.date)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15']);
    const n = versNetatmo(sept, { roomId: '1234', C });
    expect(n.timetable.slice(0, 5)).toEqual([
      { zone_id: 1, m_offset: 0 }, // lundi 14, 00:00 Nuit
      { zone_id: 0, m_offset: 300 }, // 05:00 Confort
      { zone_id: 2, m_offset: 780 }, // 13:00 Éco
      { zone_id: 0, m_offset: 960 }, // 16:00 Confort
      { zone_id: 1, m_offset: 1260 }, // 21:00 Nuit
    ]);
    // mercredi 9 (R/R par défaut ici : rien de saisi) → Confort à 8h le mercredi (jour 2)
    expect(n.timetable).toContainEqual({ zone_id: 0, m_offset: 2 * 1440 + 480 });
    // les Nuits qui se suivent d'un jour à l'autre sont fusionnées
    expect(n.timetable.filter((e) => e.m_offset % 1440 === 0)).toEqual([{ zone_id: 1, m_offset: 0 }]);
    const offs = n.timetable.map((e) => e.m_offset);
    expect([...offs].sort((a, b) => a - b)).toEqual(offs);
    expect(Math.max(...offs)).toBeLessThan(7 * 1440);
  });

  it('décrit les zones avec la pièce et ses températures', () => {
    const sept = septJours(MER, {
      jours, C,
      gp: [{ debut: '2026-12-12', fin: '2026-12-12', nb: 2 }],
      visites: [{ date: '2026-12-10', debut: '18:00', fin: '20:00', temp: 21.3 }],
      maisonVide: [{ debut: '2026-12-11', heureDepart: '09:00', fin: '2026-12-11', heureRetour: '18:00' }],
    });
    const n = versNetatmo(sept, { roomId: 1234, C: reglagesChauffage({ maisonVide: { mode: 'hg' } }) });
    expect(n.zones).toEqual([
      { id: 0, name: 'Confort', type: 0, rooms: [{ id: '1234', therm_setpoint_temperature: 19 }] },
      { id: 1, name: 'Nuit', type: 1, rooms: [{ id: '1234', therm_setpoint_temperature: 17 }] },
      { id: 2, name: 'Éco', type: 5, rooms: [{ id: '1234', therm_setpoint_temperature: 16 }] },
      { id: 3, name: 'Grands-parents', type: 4, rooms: [{ id: '1234', therm_setpoint_temperature: 20 }] },
      { id: 10, name: 'Visite 21,5 °C', type: 4, rooms: [{ id: '1234', therm_setpoint_temperature: 21.5 }] },
    ]);
    expect(n.hg_temp).toBe(7);
    expect(n.away_temp).toBe(16);
  });

  it('refuse deux jours qui tomberaient le même jour de la semaine', () => {
    expect(() => versNetatmo(septJours(LUN, {}, 8), { roomId: 'r', C })).toThrow(/même jour/);
  });
});

describe('absences individuelles', () => {
  const abs = (qui, debut, heureDepart, fin, heureRetour) => ({ absences: [{ qui: [].concat(qui), debut, heureDepart, fin, heureRetour }] });

  it('Martin absent un jour de vacances : Éco quand les deux parents travaillent', () => {
    const e = abs('martin', '2026-12-20', '09:00', '2026-12-26', '18:00');
    expect(resume(calcul(VACANCES, { moi: 'M2', julie: 'S' }, e))).toEqual([
      '00:00 nuit 17', '08:00 confort 19', '13:00 eco 16', '16:45 confort 19', '21:00 nuit 17',
    ]);
  });

  it('Martin absent un jour d’école : lever « libre »', () => {
    const e = abs('martin', '2026-12-05', '09:00', '2026-12-09', '18:00');
    expect(resume(calcul(LUN, { moi: 'R', julie: 'R' }, e))).toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
  });

  it('Julie absente : son lever de poste ne compte pas, la maison reste occupée par les autres', () => {
    const e = abs('julie', '2026-12-11', '18:00', DIM, '18:00');
    expect(resume(calcul(SAM, { moi: 'R', julie: 'M' }, e))).toEqual(['00:00 nuit 17', '08:00 confort 19', '21:00 nuit 17']);
  });

  it('seul à la maison et du matin : Éco dès le départ, personne ne dort encore', () => {
    const e = abs(['julie', 'martin'], '2026-12-11', '18:00', DIM, '18:00');
    expect(resume(calcul(SAM, { moi: 'M', julie: 'R' }, e))).toEqual([
      '00:00 nuit 17', '05:00 confort 19', '06:00 eco 16', '16:00 confort 19', '21:00 nuit 17',
    ]);
  });

  it('tous absents en même temps : maison vide, nuit comprise, jusqu’au premier retour', () => {
    const absences = [
      { qui: ['martin'], debut: '2026-12-11', heureDepart: '18:00', fin: '2026-12-14', heureRetour: '18:00' },
      { qui: ['moi', 'julie'], debut: '2026-12-11', heureDepart: '19:00', fin: DIM, heureRetour: '17:00' },
    ];
    expect(resume(calcul(SAM, { moi: 'R', julie: 'R' }, { absences }))).toEqual(['00:00 absence 16']);
    expect(resume(calcul(DIM, { moi: 'R', julie: 'R' }, { absences }))).toEqual(['00:00 absence 16', '17:00 confort 19', '21:00 nuit 17']);
    // grands-parents à la maison : elle n'est pas vide
    const gp = [{ debut: SAM, fin: SAM, nb: 2 }];
    expect(resume(calcul(SAM, { moi: 'R', julie: 'R' }, { absences, gp }))).toEqual(['00:00 nuit 17', '08:00 gp 20', '21:00 nuit 17']);
  });
});
