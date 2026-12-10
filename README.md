# Tirelire

Application web installable (PWA) pour suivre ses entrées d’argent en euros, converties en francs CFA et réparties automatiquement : **20 % pour les dépenses, 80 % pour l’épargne**.

**Ouvrir l’application : https://kalao14.github.io/Finances/**

## Fonctions

- Saisie en euros, conversion immédiate en FCFA au taux fixe 1 € = 655,957 FCFA (modifiable dans les réglages).
- Deux paniers, dépenses et épargne, avec enregistrement des dépenses et des retraits.
- Objectifs avec progression, rythme conseillé, alarmes de rappel et messages d’encouragement.
- Historique par mois, recherche, sauvegarde et restauration (JSON), export CSV.
- Fonctionne hors connexion une fois installée.

## Installer sur le téléphone

- **Android (Chrome)** : ouvrir le lien, puis « Installer l’application ».
- **iPhone (Safari)** : Partager, puis « Sur l’écran d’accueil ». Les notifications ne sont disponibles qu’une fois l’application installée (iOS 16.4 ou plus récent).

## Confidentialité

Aucune donnée n’est envoyée sur internet : tout reste sur l’appareil (IndexedDB). Exporte une sauvegarde de temps en temps depuis les réglages.

## Organisation du dépôt

- `docs/` : le site publié par GitHub Pages (généré par `tools/build.py`, à ne pas modifier à la main).
- `src/` : les sources de l’application.
- `tools/` : construction (`build.py`), tests de bout en bout (`test.py`, `serve.py`, `core.test.cjs`), vérification d’installation (`installable.py`), icônes (`icons.mjs`).

## Mettre à jour l’application

1. Modifier les fichiers de `src/`.
2. Reconstruire : `python3 tools/build.py --out docs` (met aussi à jour la version des fichiers).
3. Tester : `pip install playwright && python3 -m playwright install chromium && python3 tools/test.py`.
4. Commit et push sur `main` : GitHub Pages republie en une à deux minutes, et l’app installée propose « Mettre à jour ».

Polices Inter et Space Grotesk sous licence SIL Open Font License (voir `src/fonts/`).
