# 🍽️ Repas de la famille

Application web (PWA) de planification des repas, pensée pour le téléphone. Elle part de nos plannings
d'infirmiers (postes M, S, M2, F, R, CA), du sport et des activités pour déduire, repas par repas :
qui mange à la maison, à quelle heure, combien de temps on a pour cuisiner, et propose des plats adaptés,
de saison, avec les restes enchaînés. Elle produit aussi la liste de courses de la semaine.

- **Planning** : grille du mois (un bouton par personne qui fait défiler M → S → M2 → F → R → CA), case VTT,
  import d'un planning en JSON, périodes « Grands-parents à la maison ».
- **Semaine** : moments de repas (heure + convives), temps de préparation, étiquettes
  (« Express 15 min », « Prêt à l'avance », « En plusieurs temps », « Jour de cuisine », « VTT », « Grands-parents »),
  proposition automatique, « Autre idée », verrouillage, notes après le repas.
- **Plats** : 55 plats de départ (avec recette Thermomix), majoritairement végétariens et équilibrés (légumes + protéine + féculent), modifiables
  (temps, étiquettes, saisons, protéine principale, ingrédients par personne). La viande n'est proposée que quand
  les grands-parents sont là.
- **Courses** : ingrédients additionnés et regroupés par rayon, cases « déjà à la maison », bouton « Copier » et
  bouton « Copier la liste avec le prompt Claude » pour que Claude remplisse le panier Leclerc Drive.
- **Réglages** : toutes les règles (horaires des postes, heures des repas, temps de cuisine, activités,
  vacances scolaires, portions…).
- Synchronisation en temps réel entre nos deux téléphones (Supabase), utilisable hors connexion.
- **Google Agenda** : nos postes envoyés automatiquement dans un agenda « Planning travail » de chacun.
- **Absences** : week-end de l'un, séjour de Martin chez sa grand-mère… saisis une fois, pris en compte dans les
  repas, les courses et le chauffage.
- **Chauffage** : le thermostat Netatmo du salon est programmé automatiquement à partir du planning
  (postes, école de Martin, grands-parents, maison vide, visites), avec un aperçu des 7 prochains jours.

---

## ✅ Ce que tu dois faire, pas à pas

Compte environ 20 minutes. Toutes les étapes se font depuis un ordinateur, sauf la dernière.

### Étape 0 — Branche principale et visibilité du dépôt

1. **Branche** : le code est sur la branche `ccr-5d67a130-q3jtmq`, qui est aujourd'hui la branche par défaut
   du dépôt. Pour plus de clarté, renomme-la en `main` : sur GitHub, onglet **Code** → bouton des branches →
   **View all branches** → icône ✏️ à côté de la branche → nom `main` → **Rename branch**.
   Le site est publié automatiquement depuis la branche par défaut, quel que soit son nom.
2. **Visibilité** : le dépôt est **privé**. GitHub Pages n'est gratuit que pour les dépôts **publics**.
   Pour un dépôt privé, il faut GitHub Pro (environ 4 $/mois). Deux options :
   - **Rendre le dépôt public** (Settings → General → tout en bas, *Danger Zone* → **Change visibility**).
     C'est sans risque pour vos données : le code ne contient aucun secret, et les données (planning,
     repas) sont dans Supabase, protégées par la connexion et la Row Level Security.
   - Ou prendre GitHub Pro et garder le dépôt privé.

### Étape 1 — Créer le projet Supabase (gratuit)

1. Va sur <https://supabase.com>, crée un compte puis **New project** :
   - nom : `repas-famille` ; région : **West EU (Paris)** ou **Central EU (Frankfurt)** ;
   - un mot de passe de base de données (garde-le, il ne servira pas à l'application).
2. Attends 1 à 2 minutes que le projet soit prêt.

### Étape 2 — Créer la base (script SQL)

1. Ouvre le fichier [`supabase/schema.sql`](supabase/schema.sql) de ce dépôt et copie tout son contenu.
2. Dans Supabase : menu de gauche **SQL Editor** → **New query** → colle le script.
3. **Remplace les deux adresses** `moi@example.com` et `julie@example.com` par vos vraies adresses
   (section « 1. Adresses autorisées »).
4. Clique **Run**. Le message attendu est « Success. No rows returned ».

Le script crée :
- la table `membres` (les deux adresses autorisées, illisible depuis l'application) ;
- la table `docs` (toutes les données), protégée par la Row Level Security : seule une personne connectée
  dont l'e-mail figure dans `membres` peut lire ou écrire, et personne ne peut supprimer ;
- une règle « la dernière modification gagne » et l'activation du temps réel.

> Pour ajouter ou changer une adresse plus tard : **Table Editor** → `membres`.

### Étape 3 — Configurer la connexion par e-mail

Dans Supabase, menu **Authentication** :

1. **Sign In / Providers** (ou **Providers**) : vérifie que **Email** est activé. Puis **désactive
   « Allow new users to sign up »**, pour que personne d'autre ne puisse créer de compte.
2. **Users** → **Add user** → **Create new user** : crée vos deux comptes (ton e-mail puis celui de Julie),
   avec n'importe quel mot de passe et la case **Auto Confirm User** cochée.
   Le mot de passe ne sert à rien : la connexion se fait par e-mail.
3. **URL Configuration** :
   - **Site URL** : `https://pukamanga.github.io/liste-courses/`
   - **Redirect URLs** → **Add URL** : `https://pukamanga.github.io/liste-courses/`
     (et, si tu veux tester en local, `http://localhost:5173/`)
4. **Envoi des e-mails par Gmail (obligatoire).** Sans serveur d'envoi personnel (« SMTP »), Supabase
   bloque la modification des modèles d'e-mail, n'envoie qu'aux membres de l'équipe du projet (donc pas à
   Julie) et pas plus de 2 e-mails par heure. Pour utiliser ton adresse Gmail :
   1. Dans ton compte Google, active la **validation en deux étapes** (Sécurité), puis ouvre
      <https://myaccount.google.com/apppasswords>, crée un mot de passe d'application nommé « Supabase » et
      copie les 16 caractères.
   2. Dans Supabase : **Authentication** → **Emails** → onglet **SMTP Settings** (selon la version, c'est
      dans **Project Settings** → **Authentication**) → active **Enable custom SMTP** et remplis :
      - Sender email : ton adresse Gmail ; Sender name : `Repas de la famille`
      - Host : `smtp.gmail.com` ; Port : `465`
      - Username : ton adresse Gmail ; Password : le mot de passe d'application (sans espaces)

      Puis clique **Save**.
5. **Emails** → **Templates** → **Magic Link** (modifiable une fois le SMTP enregistré) : remplace le
   contenu par celui-ci, qui ajoute un **code à 6 chiffres** (indispensable pour l'app installée sur
   iPhone, voir l'étape 6) :

   ```html
   <h2>Connexion à Repas de la famille</h2>
   <p>Ton code : <strong style="font-size:24px">{{ .Token }}</strong></p>
   <p>Ou touche ce lien : <a href="{{ .ConfirmationURL }}">me connecter</a></p>
   ```

   Clique **Save**.

> ℹ️ Gmail accepte plusieurs centaines d'envois par jour, largement assez pour deux personnes dont la
> session reste ouverte des semaines.

### Étape 4 — Ajouter les secrets dans GitHub

1. Dans Supabase : **Project Settings** (roue dentée) → **Data API** (ou **API**) : copie la **Project URL**
   (`https://xxxx.supabase.co`).
2. **Project Settings** → **API Keys** : copie la clé **publique**, c'est-à-dire la clé `anon` `public` ou
   la clé **publishable** (`sb_publishable_…`).
   ⚠️ **Jamais** la clé `service_role` ni une clé `sb_secret_…`. La construction du site s'arrête toute
   seule si on lui en donne une.
3. Sur GitHub, dans le dépôt : **Settings** → **Secrets and variables** → **Actions** →
   **New repository secret**, deux fois :
   - nom `SUPABASE_URL`, valeur : la Project URL ;
   - nom `SUPABASE_ANON_KEY`, valeur : la clé publique.

> La clé publique est faite pour être visible dans une application web. Ce qui protège les données, ce
> sont la connexion et la Row Level Security.

### Étape 5 — Activer GitHub Pages

1. Sur GitHub : **Settings** → **Pages** → **Build and deployment** → **Source** : **GitHub Actions**.
2. Onglet **Actions** → workflow **Tests et déploiement** → **Run workflow** (ou pousse un commit sur la
   branche par défaut).
3. Après 1 à 2 minutes, l'application est en ligne sur **<https://pukamanga.github.io/liste-courses/>**.

Le workflow lance d'abord les tests unitaires, puis construit le site et le publie. Si les secrets
manquent, le site est quand même publié, mais en « mode local » sans synchronisation (un avertissement
s'affiche dans Actions).

### Étape 6 — Installer l'application sur vos téléphones

**Android (Chrome)**
1. Ouvre `https://pukamanga.github.io/liste-courses/`.
2. Menu ⋮ → **Installer l'application** (ou **Ajouter à l'écran d'accueil**).
3. Ouvre l'app depuis l'écran d'accueil, saisis ton e-mail, puis touche le lien reçu ou tape le code.

**iPhone (Safari obligatoirement)**
1. Ouvre `https://pukamanga.github.io/liste-courses/` dans **Safari**.
2. Bouton **Partager** → **Sur l'écran d'accueil** → **Ajouter**.
3. Ouvre l'app **depuis l'écran d'accueil**, saisis ton e-mail, puis **tape le code à 6 chiffres** reçu.
   Sur iPhone, le lien de l'e-mail s'ouvre dans Safari et non dans l'app installée, d'où le code.

Faites-le chacun sur votre téléphone. Une fois connecté, on reste connecté. L'app marche hors connexion :
les modifications sont envoyées au retour du réseau.

---

## 📝 Utilisation

### Saisir le planning du mois
- Onglet **Planning** : touche la case de chaque personne pour faire défiler M → S → M2 → F → R → CA → vide.
  Un ⚠️ apparaît si vous êtes tous les deux en M ou tous les deux en S hors période grands-parents. C'est
  un avertissement, la saisie n'est pas bloquée.
- Case 🚵 : le VTT du mardi (d'avril à novembre) est automatique. Touche la case pour l'annuler un mardi
  donné, ou pour ajouter du VTT un jour de repos. Une case barrée signifie que le VTT tombe pendant un poste
  et sera donc ignoré.
- **Importer** : colle le JSON produit par Claude, puis **Vérifier** (erreurs, avertissements, jours
  manquants), puis **Valider l'import**.

**Prompt à donner à Claude avec la photo des plannings :**

> Voici nos plannings du mois de novembre 2026 (moi et Julie). Produis uniquement un JSON au format
> `{"mois":"2026-11","jours":{"2026-11-01":{"moi":"M","julie":"S"}, …}}` avec un objet pour chaque jour du mois,
> et uniquement les codes M, S, M2, F, R, CA.

### Les absences
Quand l'un de nous part sans les autres (Martin chez sa grand-mère, week-end de Julie…) : onglet **Planning** →
**🧳 Absences** → qui part, jour et heure de départ, jour et heure de retour à la maison → **Ajouter**. Ensuite :
- **Repas et courses** : la personne est retirée des repas pris pendant son absence (elle dîne à la maison si elle
  rentre avant l'heure du repas), les quantités de la liste de courses baissent, et elle ne compte plus comme cuisinier.
  Dans les semaines déjà proposées, les plats non verrouillés des repas où il n'y a plus personne sont retirés.
- **Chauffage** : elle ne compte plus comme présente. Si tout le monde est absent en même temps, la maison passe en
  Éco (jour et nuit) jusqu'au premier retour.
- **Garde de Martin** : ⚠️ si l'un est en M ou en S pendant l'absence de l'autre ; aucun avertissement si Martin est absent.

Pour un départ de toute la famille, utilise de préférence **Chauffage → Maison vide** (hors-gel possible, mode absent
au-delà de 7 jours) ; cette période-là ne change pas les repas.

> **Mise en place, une seule fois** (application déjà installée) : dans Supabase → **SQL Editor** → **New query**, colle
> [`supabase/migrations/20261222120000_collection_absences.sql`](supabase/migrations/20261222120000_collection_absences.sql)
> → **Run**, puis de nouveau tout [`supabase/chauffage.sql`](supabase/chauffage.sql) → **Run**. Tant que ce n'est pas
> fait, les absences restent sur le téléphone où elles sont saisies (un bandeau le signale).

### La semaine
- **Proposer** remplit la semaine. Les repas verrouillés 🔒 et ceux déjà notés sont conservés.
- **🎲 Autre idée** remplace un plat (le plat refusé n'est plus reproposé pour ce repas), **Choisir…**
  permet de prendre un plat précis ou d'indiquer « Pas de repas à prévoir ».
- ♻️ indique des restes. Le plat d'origine affiche « Cuisiner en double : aussi pour … ».
- Après le repas : **👍 À refaire**, **😐 Bof**, **😋 Martin a aimé**. Ces notes pèsent dans les
  propositions suivantes.

### Choisir les menus avec Claude
Pour choisir les plats avec Claude (projet Claude « Menus de la semaine », voir le dossier
[`claude-cowork/`](claude-cowork/)) à partir de ce qu'il reste à la maison :
- Onglet **Semaine**, sur la semaine à prévoir : **🤖 Choisir les menus avec Claude**.
- Notez le congélateur, le frigo (⚠️ devant ce qui doit être mangé vite), les fruits et légumes, le placard et
  vos envies. Le stock est partagé entre les deux téléphones et gardé d'une semaine à l'autre : il suffit de le
  mettre à jour.
- **📋 Copier le message pour Claude** : copie les repas à prévoir (jours, heures, convives, temps de cuisine,
  étiquettes, plats déjà verrouillés), le stock et les notes des repas des deux dernières semaines. Collez-le
  dans le projet, puis saisissez les plats retenus avec **Choisir…**.

### Le planning dans le projet Claude « Sport »
Claude lit directement le planning (postes, VTT, volley) dans Supabase, en **lecture seule** : rien à copier,
il voit toujours la dernière version saisie dans l'app. À faire une seule fois, depuis un ordinateur (~10 min) :

1. **Créer la vue lisible** : Supabase → **SQL Editor** → **New query**, colle le contenu de
   [`supabase/vue-sport.sql`](supabase/vue-sport.sql), puis **Run**. Elle présente un jour par ligne
   (poste, horaires, activités maintenues ou annulées). Elle est dans un schéma `sport` que l'API de l'app
   n'expose pas : ni le web ni l'application ne peuvent la lire.
2. **Récupérer l'identifiant du projet** : c'est le début de l'adresse Supabase
   (`https://IDENTIFIANT.supabase.co`), aussi visible dans **Project Settings → General → Project ID**.
3. **Ajouter le connecteur dans Claude** : claude.ai → **Paramètres → Connecteurs → Ajouter un connecteur
   personnalisé** :
   - nom : `Supabase repas (lecture)` ;
   - URL : `https://mcp.supabase.com/mcp?project_ref=IDENTIFIANT&read_only=true&features=database`
   - **Ajouter**, puis **Se connecter** : connecte-toi à Supabase et choisis l'organisation du projet.

   `read_only=true` interdit toute modification et `project_ref` limite l'accès à ce seul projet. Préfère ce
   connecteur personnalisé à la version « Supabase » de l'annuaire : c'est l'adresse ci-dessus qui garantit
   ces deux restrictions.
4. **Instructions du projet Sport** : ajoute le texte de
   [`claude-sport/instructions-planning.md`](claude-sport/instructions-planning.md) aux instructions du projet.
5. **Dans une conversation du projet** : menu **+** → active le connecteur `Supabase repas (lecture)`, puis
   par exemple « Planifie mes séances des deux prochaines semaines ». La première fois, Claude demande
   l'autorisation d'exécuter la requête (`execute_sql`) : tu peux choisir **Toujours autoriser**.

> Si les règles de l'app changent (horaires des postes, activités), la vue en tient compte toute seule.
> Seules des règles **par défaut** modifiées dans le code demandent de ré-exécuter `vue-sport.sql`.

### Le planning dans Google Agenda
Les postes de Julien et de Julie (M, S, M2, F, avec leurs horaires) sont envoyés automatiquement dans un agenda
**« Planning travail »** créé dans le compte Google de chacun : chacun voit ses postes et ceux de l'autre.
Repos et Congé n'y apparaissent pas, ni le sport. C'est Supabase qui envoie les mises à jour, environ une minute
après chaque modification, même si les téléphones sont éteints.

L'application n'a accès qu'à cet agenda dédié : elle ne voit ni ne modifie vos autres agendas. Les événements
n'ont pas de rappel. Ne les modifiez pas dans Google Agenda : la prochaine modification du planning dans l'app
les remplacera.

**Mise en place, une seule fois, depuis un ordinateur (~25 min) :**

*A. Google Cloud* — sur [console.cloud.google.com](https://console.cloud.google.com), connecté avec ton compte Google :
1. Crée un projet (menu en haut à gauche → **Nouveau projet**), par exemple `Repas famille`.
2. **API et services → Bibliothèque** → cherche **Google Calendar API** → **Activer**.
3. **API et services → Écran de consentement OAuth** (« Google Auth Platform ») → **Commencer** :
   nom de l'application `Repas de la famille`, ton adresse comme e-mail d'assistance, audience **Externe**,
   ton adresse comme contact → **Créer**. Puis dans **Branding** (« Image de marque ») :
   - page d'accueil : `https://pukamanga.github.io/liste-courses/`
   - règles de confidentialité : `https://pukamanga.github.io/liste-courses/confidentialite.html`
   - conditions d'utilisation : `https://pukamanga.github.io/liste-courses/conditions.html`
   - domaines autorisés : `pukamanga.github.io` et `supabase.co`
4. **Accès aux données** → **Ajouter ou supprimer des champs d'application** → dans « Ajouter manuellement »,
   colle `https://www.googleapis.com/auth/calendar.app.created` → **Ajouter au tableau**, coche aussi `openid`
   et `…/auth/userinfo.email` → **Mettre à jour** → **Enregistrer**.
5. **Audience** → **Publier l'application** → confirme : l'état passe à **En production**.
   ⚠️ Indispensable : en mode « Test », Google retire l'accès au bout de 7 jours. **Ne demande pas** la
   validation de Google : elle est inutile pour nous deux.
6. **Clients** → **Créer un client** → type **Application Web** → dans **URI de redirection autorisés**, ajoute
   `https://IDENTIFIANT.supabase.co/functions/v1/agenda-google` (IDENTIFIANT : voir la section précédente)
   → **Créer**. Garde l'**ID client** et le **Code secret du client**.

*B. Supabase* :
1. **SQL Editor** → **New query** → colle le contenu de [`supabase/agenda-google.sql`](supabase/agenda-google.sql)
   → **Run**. Il crée la file d'attente, le déclencheur sur le planning et la tâche planifiée (`pg_cron`, chaque minute).
2. **Edge Functions → Secrets** : ajoute `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` (valeurs de l'étape A6).

*C. GitHub* (pour que la fonction soit déployée avec le site) :
1. Sur [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens) → **Generate new token**
   → copie-le.
2. Dans le dépôt GitHub : **Settings → Secrets and variables → Actions** → ajoute `SUPABASE_ACCESS_TOKEN` (le jeton)
   et `SUPABASE_PROJECT_REF` (l'IDENTIFIANT du projet).
3. **Actions → Tests et déploiement → Run workflow** : le job « fonction-agenda » déploie la fonction `agenda-google`.

*D. Sur chaque téléphone* (Julien puis Julie) : **Réglages → Agenda Google → Connecter mon agenda Google** →
choisis ton compte Google. Google affiche « Google n'a pas validé cette application » : c'est normal (c'est
la nôtre) → **Paramètres avancés** → **Accéder à Repas de la famille** → **Continuer**. De retour dans l'app,
l'agenda « Planning travail » apparaît dans Google Agenda et se remplit en une ou deux minutes (postes depuis
un mois en arrière, et tous ceux déjà saisis pour la suite).

> **Déconnecter mon agenda** (Réglages) supprime l'agenda « Planning travail » du compte Google et retire l'accès.
> Si Google retire l'accès (mot de passe changé, accès révoqué), les Réglages affichent ⚠️ et un bouton
> **Reconnecter** : tout est renvoyé à la reconnexion.

### Le chauffage (thermostat Netatmo)

L'onglet **🔥 Chauffage** programme le thermostat Netatmo du salon (installation relais + thermostat de
l'app Home + Control) à partir du planning déjà saisi. Rien d'autre à saisir au quotidien : changer un poste,
un séjour des grands-parents, une période « maison vide » ou une visite met le thermostat à jour environ
5 minutes plus tard (plusieurs modifications rapprochées sont regroupées), et tout est recalculé chaque nuit
à 3h. C'est Supabase qui parle à Netatmo, même téléphones éteints.

- **Aperçu** : les 7 prochains jours en barres colorées (Confort, Éco, Nuit, Grands-parents, Visite, Maison vide)
  avec l'heure de chaque changement. C'est l'heure à laquelle la température doit être **atteinte** : le thermostat
  anticipe lui-même la chauffe.
- **Pilotage automatique** : active le planning Netatmo dédié « **Auto – Appli** ». Le couper remet le planning qui
  était actif avant. Les autres plannings Netatmo ne sont jamais modifiés.
- **🔥 + chaud maintenant** : +2 °C pendant 2 h (réglable), puis retour automatique au planning. **Annuler** y revient
  tout de suite.
- **🧳 Maison vide** (vacances, week-end…) : Éco (ou hors-gel, au choix dans les réglages) du départ au retour, puis
  Confort à l'heure de retour. Au-delà de 7 jours, le thermostat est mis en mode « absent » (ou « hors-gel ») avec
  une heure de fin, 3 h avant le retour (réglable), pour que le planning reprenne et chauffe à temps.
- **👋 Visites** : date, de… à…, température (20 °C par défaut), prioritaire sur le reste du planning.
- **Statut** : dernière synchronisation (OK ou erreur, date), température mesurée, consigne, journal.

**Les règles** (toutes réglables dans *Réglages du chauffage*, en bas de l'onglet) :

| Règle | Fonctionnement |
|---|---|
| Températures | Confort 19 °C, Éco 16 °C, Nuit 17 °C ; grands-parents présents : Confort + 1 °C (20 °C) toute la journée. |
| Nuit | À partir de 21h00 et jusqu'au premier lever. |
| Lever | 7h00 les jours d'école (lundi, mardi, jeudi, vendredi) ; 8h00 le mercredi, le week-end, les vacances et les jours fériés. |
| Poste du matin (M) | Confort dès le lever de la personne (Julien 5h00, Julie 5h30 ; le plus tôt si vous êtes tous les deux du matin). Après son départ (6h00), retour en Nuit jusqu'au lever des autres seulement si l'écart dépasse 1h30, sinon on reste en Confort. |
| Trajet | Départ 15 min avant le poste, retour 15 min après (réglage « Trajet » des repas). |
| Martin | À l'école de 8h30 à 16h30 les jours d'école ; sinon à la maison (le mercredi et le week-end, il peut rester seul de 13h à 14h15 : la maison est occupée). |
| Sieste | Un jour d'école, celui qui rentre d'un poste du matin dort jusqu'à 16h00 : il ne compte pas comme présent. |
| Absences | Une personne absente (Planning → Absences) ne compte pas : ni présence, ni lever de poste. Sans Martin : lever de 8h00 même un jour d'école, et sieste après un poste du matin. Tous absents en même temps : Éco jour et nuit. |
| Occupation | La maison est occupée si au moins une personne éveillée y est (adulte, Martin, grands-parents) : Confort ; sinon Éco. |
| Arrondi | Au quart d'heure : une montée en température est avancée, une baisse retardée. |

Exemple : un lundi « un M + un S » → Nuit jusqu'à 5h00, Confort, **Éco de 13h00 à 16h00**, Confort, Nuit à 21h00.

**Mise en place, une seule fois, depuis un ordinateur (~20 min) :**

*A. Créer l'application Netatmo* — sur [dev.netatmo.com](https://dev.netatmo.com) :
1. **Log in** avec le compte Netatmo qui pilote le thermostat dans l'app Home + Control (même adresse, même mot de passe).
2. Menu de ton compte → **My apps** → **Create** (ou « Create an app »). Remplis :
   - **App name** : `Chauffage famille` ; **Description** : `Programmation du thermostat depuis notre planning` ;
   - **Data Protection Officer name / email** : ton nom et ton adresse ;
   - laisse vides *Redirect URI* et *Webhook URL* ; coche l'acceptation des conditions → **Save**.
3. La page de l'application affiche **client ID** et **client secret** : garde-les pour l'étape C.

*B. Obtenir le jeton (générateur de jetons)* — sur la même page de l'application, section **Token generator** :
1. Choisis les scopes **`read_thermostat`** et **`write_thermostat`** (et rien d'autre).
2. **Generate Token** → Netatmo demande d'autoriser l'application → **Yes, I accept**.
3. Deux valeurs s'affichent : *Access Token* et *Refresh Token*. Copie le **Refresh Token** (l'autre ne sert pas).

   Ce jeton ne sert qu'au premier démarrage : Netatmo en donne un nouveau à chaque rafraîchissement (toutes les
   3 h environ), et la fonction garde toujours le dernier dans une table privée de Supabase. Il n'est jamais
   envoyé aux téléphones.

*C. Supabase* :
1. **SQL Editor** → **New query** → colle le contenu de
   [`supabase/migrations/20261208120000_collections_chauffage.sql`](supabase/migrations/20261208120000_collections_chauffage.sql)
   → **Run** (ajoute les collections « maison vide » et « visites »), puis de même avec
   [`20261222120000_collection_absences.sql`](supabase/migrations/20261222120000_collection_absences.sql) (« absences »).
2. **New query** → colle le contenu de [`supabase/chauffage.sql`](supabase/chauffage.sql) → **Run**. Il crée le
   schéma privé `chauffage` (jetons, état, journal), le déclencheur sur le planning et les tâches planifiées
   (`chauffage` chaque minute s'il y a du travail, `chauffage-nuit` pour 3h).
3. **Edge Functions → Secrets** → ajoute :
   - `NETATMO_CLIENT_ID` : le client ID (étape A3) ;
   - `NETATMO_CLIENT_SECRET` : le client secret (étape A3) ;
   - `NETATMO_REFRESH_TOKEN` : le Refresh Token (étape B3).

*D. Déployer* : les secrets GitHub `SUPABASE_ACCESS_TOKEN` et `SUPABASE_PROJECT_REF` sont ceux de l'agenda Google
(sinon, voir *Le planning dans Google Agenda*, étape C). Fusionne la branche dans la branche principale, ou
**Actions → Tests et déploiement → Run workflow** : le job « fonction-chauffage » déploie la fonction `chauffage`,
et le site est republié avec le nouvel onglet.

*E. Tester* :
1. Dans l'app, onglet **🔥 Chauffage**. Ouvrir cet écran **une première fois est indispensable** : la fonction y
   note son adresse, que la tâche planifiée utilise ensuite. La carte *Thermostat* doit afficher « Salon » et la
   température mesurée. Si la pièce s'appelle autrement dans Home + Control, corrige *Pièce Netatmo* dans
   *Réglages du chauffage*.
2. **Synchroniser maintenant** → « Planning envoyé au thermostat ». Dans l'app **Home + Control** → thermostat →
   plannings : un planning **« Auto – Appli »** est apparu (pas encore actif). Vérifie ses horaires jour par jour
   avec l'aperçu.
3. Active **Pilotage automatique** : « Auto – Appli » devient le planning actif dans Home + Control. Coupe-le puis
   réactive-le pour vérifier le retour à ton planning habituel.
4. **+ chaud maintenant** : la consigne monte de 2 °C dans Home + Control ; **Annuler** la remet.
5. Change un poste dans l'onglet Planning : l'aperçu change tout de suite, et environ 5 minutes plus tard la
   carte affiche une nouvelle synchronisation.
6. En cas de doute, le journal est dans la carte *Thermostat* ; dans Supabase → SQL Editor :
   `select * from chauffage.journal order by id desc limit 20;` et `select jobname, schedule from cron.job;`.

> **Jeton refusé** (mot de passe Netatmo changé, accès retiré sur dev.netatmo.com…) : la carte affiche ⚠️. Génère un
> nouveau jeton (étape B), remplace le secret `NETATMO_REFRESH_TOKEN`, puis **Synchroniser maintenant**.
>
> **En cas de panne** de Netatmo ou de Supabase, rien n'est effacé : le thermostat garde le dernier planning reçu
> (une semaine type qui se répète) et la synchronisation réessaie toute seule.

### Courses
En haut de la liste, réponds aux questions de la semaine : « Reste-t-il de quoi faire les petits-déjeuners ? »,
« … les goûters ? », « … des bananes ? », et le rappel « As-tu pensé aux yaourts de Martin ? ». « Non, à racheter » ajoute les articles correspondants dans les bons rayons
(les fruits du goûter sont ceux de saison). La copie n'est possible qu'une fois les questions répondues. Questions et
articles se modifient dans **Réglages → Questions avant les courses**.

Coche ce que vous avez déjà, ajoute des articles en plus si besoin, puis :
- **📋 Copier** : la liste (un article par ligne), à coller dans la liste de courses de l'app Leclerc Drive ;
- **🤖 Copier la liste avec le prompt Claude** : un texte complet à coller dans Claude, qui doit pouvoir piloter
  le navigateur (extension **Claude dans Chrome**). Claude ouvre Leclerc Drive et remplit le panier en privilégiant
  le bio (Bio Village), les Nutri-Score A/B et les produits sans additifs à risque. Il s'arrête au panier :
  **il ne valide pas la commande**, et il termine par un récapitulatif (prix, bio, Nutri-Score, remplacements).
  Indique ton magasin et d'éventuelles consignes (budget, lait végétal…) dans **Réglages → Courses Leclerc Drive**.

> Le score Yuka n'est pas affiché sur Leclerc Drive : le prompt demande à Claude d'appliquer les mêmes critères
> (Nutri-Score, bio, additifs à risque, produit peu transformé) en lisant les fiches produits.

---

## 🧠 Comment les règles sont appliquées

Toutes les valeurs ci-dessous se modifient dans **Réglages**.

| Règle | Fonctionnement |
|---|---|
| Midi | M, M2, F : au travail. S : à la maison à **12h00** (départ 12h45). R, CA : à la maison à **12h30**. |
| Soir | S : au travail. Les autres : à la maison à **19h30**. |
| Martin | Cantine les lundi, mardi, jeudi et vendredi. À la maison le mercredi, le week-end, pendant les vacances scolaires (zone A) et les jours fériés. Dîne toujours à la maison. |
| Absences | Périodes saisies dans **Planning → Absences**, et cases « Julien absent », « Julie absente », « Martin absent » sur chaque repas : la personne est retirée des convives et ne compte plus comme cuisinier (un jour de cuisine dont le cuisinier est absent au dîner n'en est plus un). |
| Mercredi | Théâtre puis cité des arts (hors vacances) : déjeuner à **12h15**, 15 min de cuisine au plus → « Express 15 min ». |
| Mardi | Julie dîne vers 20h30 (danse, réglée par défaut de 19h00 à 20h15), moi vers 22h45 (volley). |
| Jeudi | Moi : volley de 20h à 22h, dîner vers 22h15. |
| Activité ignorée | Si son horaire chevauche le poste de la personne (ex. volley un jour en S, VTT un jour en M). |
| Dîner en plusieurs temps | Plusieurs heures de dîner (écart supérieur à 15 min) → étiquette « En plusieurs temps », plat obligatoirement réchauffable. |
| Temps de cuisine | Calculé depuis l'heure de retour (fin du poste + 15 min de trajet) jusqu'au repas, sans compter les activités, avec un plafond : 45 min le soir, 120 min un jour de cuisine, 45 min le midi (30 min si seule la personne en S est là). Moins de 10 min → « Prêt à l'avance », 20 min ou moins → « Express 15 min ». |
| Jour de cuisine | L'un de vous est en R, CA ou M. Les plats longs et « en double » sont favorisés, et un plat en double remplit 1 ou 2 créneaux des 2 jours suivants (en priorité les soirs en plusieurs temps, puis ceux « prêt à l'avance » ou « express »). |
| VTT | Mardi matin (avril–novembre) ou case cochée : repas « consistants » favorisés, portion +30 %. |
| Grands-parents | Ajoutés à tous les repas à la maison (2 par défaut), peuvent garder Martin : pas d'avertissement M/S ni « aucun adulte avec Martin ». |
| Viande et équilibre | Les plats « viande » ne sont proposés que pendant une période grands-parents (réglable). D'un repas à l'autre, la source de protéines varie (légumineuses, œufs, fromage, soja, poisson). |
| Proposition | Score sans IA : saison du plat et des fruits et légumes du mois (calendrier France inclus), notes, préférences de Martin, consistant les jours de VTT, plats en double les jours de cuisine. Pas le même plat deux fois en 10 jours (hors restes). Un léger hasard, identique sur les deux téléphones, varie les semaines. |

---

## 🛠️ Développement

```bash
npm install
npm test          # tests unitaires (Vitest), dont la synchro Google sur un Postgres en mémoire (PGlite)
npm run dev       # http://localhost:5173 (mode local sans Supabase)
npm run build
```

Pour tester la synchronisation en local, copie `.env.example` en `.env.local` et renseigne l'URL et la clé
**publique**.

### Organisation du code

```
src/moteur/          ← logique pure, sans interface, entièrement testée
  regles.js          qui mange où et quand, temps de cuisine, étiquettes, avertissements
  proposition.js     score, filtres, anti-répétition, enchaînement des restes
  saisons.js         calendrier des fruits et légumes de France
  vacances.js        vacances zone A + jours fériés (calcul de Pâques)
  courses.js         agrégation des ingrédients par rayon
  menus-claude.js    message « Menus avec Claude » (repas à prévoir + stock)
  import.js          lecture du JSON de planning
  reglages.js        règles par défaut (modifiables dans l'app)
  plats-depart.js    les 55 plats de départ (VERSION_PLATS à incrémenter quand on les change)
src/store.js         stockage local-first (localStorage) + file d'envoi
src/sync.js          Supabase : connexion, envoi, lecture, temps réel
src/agenda.js        connexion / état de l'agenda Google (appelle la fonction agenda-google)
src/vues/            écrans (Preact)
public/sw.js         service worker (hors connexion)
public/confidentialite.html, conditions.html  pages demandées par Google pour l'écran d'autorisation
supabase/schema.sql  tables, RLS, temps réel
supabase/vue-sport.sql  vue en lecture seule du planning pour le projet Claude « Sport »
supabase/agenda-google.sql  file d'attente, déclencheur et tâche planifiée de la synchro Google Agenda
supabase/functions/agenda-google/  fonction Supabase (Deno) qui écrit dans Google Agenda
  planning.js        calcul des événements (pur, testé)
  synchro.js         connexion OAuth, file d'attente, envoi des différences
  google.js          appels à l'API Google
supabase/functions/_shared/absences.js  absences individuelles (source unique, repas et chauffage)
supabase/functions/_shared/calendrier.js  vacances scolaires zone A et jours fériés (source unique,
                     utilisée aussi par l'application) : c'est ici qu'on ajoute une année scolaire
supabase/functions/chauffage/      fonction Supabase (Deno) qui programme le thermostat Netatmo
  moteur.js          règles de chauffage → créneaux par jour → planning Netatmo (pur, testé, utilisé aussi par l'app)
  synchro.js         jetons, découverte de la maison, envoi du planning, maison vide, + chaud, pilotage
  netatmo.js         appels à l'API Netatmo Energy
supabase/chauffage.sql  schéma privé, déclencheur et tâches planifiées du chauffage
supabase/migrations/  modifications de schéma d'un projet existant (à exécuter dans l'ordre)
src/chauffage.js     aperçu et dialogue avec la fonction chauffage ; src/vues/Chauffage.jsx : l'écran
tests/               tests unitaires
```

---

## ⚠️ Limites connues

- **Chauffage — API Netatmo** : la documentation de dev.netatmo.com n'était pas accessible pendant le
  développement ; les formats suivent la bibliothèque de référence `pyatmo` (utilisée par Home Assistant). Ils ont été
  validés sur le vrai thermostat le 8 décembre 2026 (création et mise à jour du planning, pilotage automatique,
  « + chaud »). Le mode absent des maisons vides de plus de 7 jours n'a pas encore servi en réel : en cas d'erreur,
  le message de Netatmo est dans le journal.
- **Chauffage — semaine type** : Netatmo ne connaît qu'une semaine qui se répète. Les 7 prochains jours y sont
  réécrits chaque nuit ; si la synchronisation s'arrête plus d'une semaine, l'ancienne semaine se répète.
- **Chauffage — pilotage** : si quelqu'un change le planning actif ou passe en mode manuel dans l'app Home + Control,
  l'application ne le remet pas d'elle-même (réactiver le pilotage le fait). La maison vide de plus de 7 jours n'est
  appliquée que si le pilotage automatique est actif.
- **Chauffage — règles non prises en compte** : absences ponctuelles aux repas (cases « absent » de l'onglet Semaine ;
  les périodes de Planning → Absences, elles, sont prises en compte), postes de nuit
  (traités comme une absence jusqu'à minuit), sieste en dehors des jours d'école (inutile : Martin est à la maison).
- **Absences** : la vue du projet Claude « Sport » et Google Agenda ne les connaissent pas (ils montrent les postes).
- **Vacances scolaires** : les dates de la zone A (2025-2026 et 2026-2027) sont dans le code
  ([`supabase/functions/_shared/calendrier.js`](supabase/functions/_shared/calendrier.js), utilisé par les repas et le
  chauffage) et ont été vérifiées. Pour une nouvelle année scolaire, ajoute ses dates dans ce fichier (calendrier
  officiel sur education.gouv.fr) ou dans **Réglages → Vacances scolaires**.
- **Horaire de la danse** : le début est supposé à 19h00. Ajuste-le dans **Réglages → Activités** s'il est
  différent : il détermine si Julie est là pour préparer le dîner le mardi.
- **Synchronisation** : la règle est « la dernière modification gagne », document par document. Si vous
  modifiez **le même** repas au même moment sur deux téléphones, une seule des deux modifications est
  gardée. L'ordre repose sur l'horloge des téléphones.
- **Supabase gratuit** : le projet est mis en pause après 7 jours sans aucune activité. Il suffit de le
  relancer depuis le tableau de bord Supabase. Les données restent aussi sur chaque téléphone.
- Pas de week-end travaillé « un sur deux » calculé automatiquement : c'est la grille saisie qui fait foi.
- Les plats de départ sont identiques sur les deux téléphones et ne sont envoyés à Supabase qu'une fois
  modifiés. Quand une nouvelle version de la base est publiée, les plats de départ jamais modifiés sont
  remplacés automatiquement ; ceux que vous avez modifiés ou créés sont conservés.
- Les articles des questions avant les courses ont des quantités fixes (à ajuster dans les réglages) : elles ne
  sont pas calculées selon le nombre de convives.
- Pas de photos ni de recettes détaillées dans les fiches plats (nom, temps, étiquettes et ingrédients
  seulement).
