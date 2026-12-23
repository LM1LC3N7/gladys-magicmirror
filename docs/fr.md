# MagicMirror² pour Gladys

Intégration non officielle, sans lien avec MagicMirror². Elle n'a jamais été testée sur un vrai miroir (Raspberry
Pi et écran) : seulement avec de faux serveurs et un MagicMirror² 2.38.0 avec MMM-Remote-Control 6.3.0 lancé sur
un PC, sa page dans un navigateur sans écran. Vos retours sont les bienvenus.

**Il lui faut le module tiers [MMM-Remote-Control](https://github.com/Jopyth/MMM-Remote-Control) sur le miroir.**
MagicMirror² seul ne se pilote pas.

## Préparer le miroir

1. Installez MMM-Remote-Control en suivant son propre guide (la version 6.3.0 demande MagicMirror² 2.38 ou plus).
2. Dans le `config.js` du miroir, laissez entrer Gladys. Par défaut, MagicMirror² n'écoute que lui-même :

   ```js
   address: "0.0.0.0",
   port: 8080,
   ipWhitelist: ["127.0.0.1", "::ffff:127.0.0.1", "::1", "192.168.1.10"],
   ```

   Remplacez `192.168.1.10` par l'adresse IP de la machine qui fait tourner Gladys.

3. Dans les `modules` du même fichier, déclarez MMM-Remote-Control, et `alert` si vous voulez des messages :

   ```js
   { module: "alert" },
   { module: "MMM-Remote-Control", config: { apiKey: "une-cle-inventee" } },
   ```

   La clé est facultative mais conseillée : sans elle, toute machine de la liste blanche pilote le miroir.
   Utilisez des lettres sans accent et des chiffres, sans espace.

4. Redémarrez MagicMirror².

## Configurer Gladys

1. Dans l'intégration, saisissez l'**adresse du miroir** : `192.168.1.50`, ou `192.168.1.50:8081` si le port n'est
   pas 8080. Le port est 8080 sauf si vous en tapez un, même avec `https://` (écrivez `:443` au besoin). Préférez
   l'adresse IP : les noms en `.local` peuvent être introuvables depuis l'intégration, et `localhost` désigne
   l'intégration elle-même, pas le miroir.
2. Saisissez la **clé d'API** si le miroir en a une. Elle est gardée par Gladys dans sa base, jamais réaffichée, et
   envoyée seulement au miroir. Avec une adresse en `http://`, elle circule lisible sur votre réseau, comme toute
   requête HTTP locale. Avec `https://`, le certificat doit venir d'une autorité publique ; un certificat
   auto-signé est refusé.
3. Enregistrez, cliquez sur **Tester la connexion**, puis ajoutez le miroir depuis l'onglet **Découverte**.

## L'appareil

- **État du miroir** (texte) : connecté, page non ouverte, accès refusé, MMM-Remote-Control absent, injoignable ou
  erreur.
- **Écran** : allume et éteint l'écran avec la commande de MMM-Remote-Control. Elle dépend du système du miroir
  (voir `customCommand` dans son guide). Si son état ne peut pas être lu, le reste continue de fonctionner.
- **Luminosité (%)** : celle de MMM-Remote-Control, un voile sombre sur la page. Le rétroéclairage ne change pas.
- **Présence** : dit au miroir si quelqu'un est là ; les modules qui la gèrent réagissent. Elle n'a pas de valeur
  tant que rien ne l'a réglée une première fois.
- **Module …** : affiche ou masque un module. Seuls les modules placés sur le miroir sont proposés, 50 au plus. Deux
  modules du même nom se distinguent par leur ordre dans `config.js` : si vous les échangez, les interrupteurs
  s'échangent aussi.

Après avoir ajouté des modules au miroir, relancez un scan dans l'onglet Découverte et mettez l'appareil à jour. Un
module retiré du miroir garde son interrupteur dans Gladys, sans nouvelle valeur.

Le miroir est lu chaque minute par défaut (de 30 secondes à 1 heure), et au moins toutes les 5 minutes tant qu'il
est en échec. Entre deux lectures, un changement fait sur le miroir lui-même n'est pas vu. Quand le miroir ne répond
pas, l'appareil est marqué injoignable et ses anciennes valeurs ne sont pas republiées comme actuelles ; Gladys
continue d'afficher les dernières, avec leur date.

## Dans une scène

- Les interrupteurs et la luminosité s'utilisent comme ceux de n'importe quel appareil.
- Action **Afficher un message sur le MagicMirror²** : titre (facultatif, 100 caractères au plus), message (500
  caractères au plus) et durée (de 1 à 300 secondes, 10 par défaut). Un texte plus long est coupé et finit par
  « … ». Il est affiché en texte simple par le module `alert` de MagicMirror². L'action réussit quand le miroir a
  accepté le message : elle ne sait pas si quelqu'un l'a vu, et rien n'est visible quand l'écran est éteint.

## Ce que veulent dire les erreurs

- **Rien envoyé : …** : la commande n'est pas partie (configuration, file d'attente, page non ouverte, module
  retiré…).
- **Envoyé, sans confirmation : …** : elle est partie, mais la réponse s'est perdue ou est arrivée trop tard.
  L'intégration ne la renvoie pas ; elle relit le miroir quelques secondes plus tard.
- **Le miroir a accepté la commande, mais son état relu n'a pas changé** : un autre module le maintient peut-être
  ainsi.
- **La page du miroir n'est pas ouverte** : MagicMirror² tourne, mais sa page (le navigateur du miroir) ne répond pas.
- **Le miroir refuse l'adresse de Gladys** : complétez `ipWhitelist`.
- **MMM-Remote-Control a refusé la clé d'API** : l'intégration cesse d'interroger le miroir avec cette clé, même
  après un redémarrage. Saisissez une autre clé ou une autre adresse, ou cliquez sur **Tester la connexion**, qui
  essaie de nouveau la même clé.

## Vie privée

MMM-Remote-Control répond avec toute la configuration de chaque module, qui peut contenir les clés et mots de passe
de ces modules. L'intégration ne garde que le nom, le titre, la position et la visibilité de chaque module, en
mémoire, et abandonne le reste aussitôt. Rien ne part sur internet.

Le seul fichier écrit (`/data`) contient deux marques de 8 bits d'une clé refusée avec leur sel aléatoire, jamais la
clé. Après un redémarrage, une nouvelle clé est prise pour la clé refusée une fois sur 65 536 (le bouton de test
lève alors ce refus).

## Laissé de côté volontairement

Redémarrer ou arrêter le miroir ou son ordinateur, mettre à jour, installer des modules, lancer des commandes et
changer la configuration : MMM-Remote-Control sait le faire, cette intégration n'a aucune requête de ce genre.

MagicMirror² et son logo appartiennent au projet MagicMirror² (Michael Teeuw et contributeurs). Cette intégration est
non officielle ; elle n'est ni affiliée au projet MagicMirror² ou aux auteurs de MMM-Remote-Control, ni approuvée ou
parrainée par eux.
