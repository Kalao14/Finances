# Tirelire

Application web installable (PWA) pour suivre ses entrées d’argent en **dollars** (ou en euros, en FCFA), converties en francs CFA et réparties automatiquement : **20 % pour les dépenses, 80 % pour l’épargne**.

**Ouvrir l’application : https://kalao14.github.io/Finances/**

## Fonctions

- **Entrées en dollars** par défaut (euros et FCFA possibles), converties automatiquement en FCFA au taux du jour donné par une API de change (ExchangeRate-API, et currency-api en secours), vérifié toutes les heures. Aucun taux n’est fixé dans l’app ; pour une entrée, on peut saisir le taux réellement obtenu.
- **Deux paniers**. Dépenses en FCFA, roubles, dollars ou euros, avec catégories et **budget mensuel** (alerte à 80 % et à 100 %).
- **Envois au pays** : montant envoyé, frais, montant reçu en FCFA et service utilisé ; l’app calcule le coût réel (frais + change).
- **Objectifs** : part du panier épargne réservée à chaque objectif, date d’atteinte estimée au rythme actuel, alarmes de rappel et messages d’encouragement.
- **Revenus réguliers** (salaire) : rappel le jour de paie, enregistrement en un geste.
- **Graphiques** : entrées des 12 derniers mois, courbe de l’épargne, bilan des envois.
- **Séries et badges** pour garder le rythme.
- **Alarmes même app fermée** (notifications push).
- **Verrouillage** par code, et par empreinte ou Face ID ; montants masquables d’un geste.
- **Synchronisation chiffrée** de bout en bout entre plusieurs appareils.
- Sauvegarde et restauration (JSON, compatible avec la première version en euros), export CSV, ajout des rappels à l’agenda.
- Fonctionne hors connexion une fois installée.

## Installer sur le téléphone

- **Android (Chrome)** : ouvrir le lien, puis « Installer l’application ».
- **iPhone (Safari)** : Partager, puis « Sur l’écran d’accueil ». Les notifications ne marchent qu’une fois l’application installée (iOS 16.4 ou plus récent).

## Confidentialité

- Les données restent sur l’appareil (IndexedDB).
- **Alarmes** : le serveur reçoit seulement le texte des rappels (nom d’objectif ou de source de revenu, message d’encouragement) et leur heure, jamais de montant.
- **Synchronisation** : les données sont chiffrées sur le téléphone (AES-GCM, clés dérivées par HKDF d’une clé de coffre aléatoire de 160 bits). Le serveur ne garde qu’un bloc illisible et l’empreinte d’une preuve d’accès. Sans la clé, personne ne peut lire les données ; si elle est perdue, le serveur ne peut pas les rendre.
- **Taux de change** : récupérés par le serveur, ou directement par le téléphone si le serveur ne répond pas, sans aucune donnée personnelle.

## Serveur (Supabase)

- Projet `tirelire` (région eu-central-1). Les tables sont dans un schéma privé `tirelire`, non exposé par l’API publique.
- Une seule fonction Edge, `tirelire` : taux du jour (gardés une heure dans `tirelire.rates`), coffre chiffré, inscription et envoi des notifications (Web Push écrit avec WebCrypto, RFC 8291 et 8292). Une tâche `pg_cron` l’appelle chaque minute quand une alarme est due.
- `supabase/functions/tirelire/` : code de la fonction. Redéployer : `supabase functions deploy tirelire --no-verify-jwt --project-ref xbttbpwzsjdyjfuqmpxz`.
- `supabase/schema.sql` : tables et tâche planifiée, pour référence.
- Les adresses autorisées à appeler la fonction sont en tête de `index.ts` (`ORIGINS`).

## Domaine personnalisé (facultatif)

1. Chez le gestionnaire DNS : un enregistrement CNAME `tirelire.groupe-kalao.com` → `kalao14.github.io` (cette adresse est déjà autorisée côté serveur ; pour une autre, l’ajouter à `ORIGINS`).
2. Sur GitHub : Settings → Pages → Custom domain, puis cocher « Enforce HTTPS ». Le fichier `docs/CNAME` créé par GitHub est conservé par `tools/build.py`.
3. Les données d’un navigateur sont liées à l’adresse du site : avant de changer, activer la synchronisation sur l’ancienne adresse, puis « J’ai déjà une clé » sur la nouvelle.

## Organisation du dépôt

- `docs/` : le site publié par GitHub Pages (généré par `tools/build.py`, à ne pas modifier à la main).
- `src/` : les sources de l’application (`core.js` calculs et données, `cloud.js` chiffrement et appels serveur, `app.js` interface, `sw.js` hors connexion et notifications).
- `supabase/` : le serveur.
- `tools/` : construction (`build.py`), tests (`core.test.cjs`, `test.py`, `serve.py`), vérification d’installation (`installable.py`), icônes (`icons.mjs`).

## Mettre à jour l’application

1. Modifier les fichiers de `src/`.
2. Reconstruire : `python3 tools/build.py --out docs` (met aussi à jour la version des fichiers).
3. Tester : `node tools/core.test.cjs`, puis `pip install playwright && python3 -m playwright install chromium && python3 tools/test.py` (le test de bout en bout simule le serveur).
4. Commit et push sur `main` : GitHub Pages republie en une à deux minutes, et l’app installée propose « Mettre à jour ».

Taux de change : [Rates By Exchange Rate API](https://www.exchangerate-api.com), et [currency-api](https://github.com/fawazahmed0/exchange-api) en secours.

Polices Inter et Space Grotesk sous licence SIL Open Font License (voir `src/fonts/`).
