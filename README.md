# Oche caméra (prototype)

Le téléphone filme la cible et compte les fléchettes. Prototype jetable, séparé d'[Oche](https://github.com/Iveusse/oche).

Page : https://iveusse.github.io/oche-camera/ (rien à compiler, aucune dépendance, les images restent sur le téléphone)

## Utilisation

1. Téléphone sur pied, à 50 à 100 cm, **de biais** (30 à 50°), toute la cible visible.
2. Cible vide : la page reconnaît la cible seule. Appuyer sur Calibrer, vérifier que le 20 est bien placé et que les traits suivent les fils. Sinon « Tourner le 20 », ou les 4 repères à la main.
3. Lancer. En mode test : corriger ce qui est faux, puis valider. « Résultats du test » donne le taux. « Envoyer les erreurs » exporte un zip léger : volées corrigées et incidents (lecture écartée, cible perdue), avec leurs images.

## Comment ça marche

`engine.js` : calibration collée aux fils, comparaison avant/après (recalage, lumière, ombres), recherche de l'axe et du bout de la pointe, conversion en millimètres. `finder.js` : reconnaissance de la cible par ses anneaux rouges et verts (mesure : `node sim/find.mjs DOSSIER`). `board.js` : géométrie. `worker.js` : le calcul, à part de l'écran. `app.js` : page. `store.js` : enregistrement local et zip.

## Mesures (images de SYNTHÈSE uniquement, pas une vraie cible)

| Cas | Fléchettes | Justes |
|---|---|---|
| De biais, 4K | 600 | 92,7 % |
| De biais, 1080p | 300 | 89,0 % |
| De face | 180 | 62,2 % |

Quand le moteur affiche « sûr » (83 % des lectures, de biais en 4K), il a raison dans 97,6 % des cas. Ces mesures supposent que la longueur de la pointe est déjà connue ; dans la page, elle s'apprend pendant les premières volées.

Image qui glisse de quelques pixels, exposition et couleurs qui changent (`STRESS=1 node sim/bench.mjs DOSSIER`, 100 cibles vides et 300 fléchettes) : sans recalage 33 fausses fléchettes et 66 « cible cachée », 5,7 % de justes ; avec recalage 0, 0 et 92,3 %.

Refaire les mesures (Python, OpenCV) : `python3 sim/render.py /tmp/jeu 200 777 && node sim/bench.mjs /tmp/jeu`. Tests : `npm test`.
