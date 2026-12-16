# 🎯 Chasseur 3090 — veille Leboncoin pour ton PC d'IA locale

Le Chasseur 3090 surveille Leboncoin pour toi et te prévient dès qu'une
**RTX 3090 d'occasion (24 Go de mémoire vidéo)** intéressante est publiée :
sur ton **téléphone** (par Discord) et sur ton **ordinateur** (petite fenêtre
de notification).

- Budget : **1 200 € maximum** (modifiable).
- Annonces de **moins de 2 mois** seulement.
- Au démarrage, il te fait un **bilan** des bonnes annonces des 2 derniers mois.
- Ensuite, il regarde les nouvelles annonces **toutes les 10 minutes**.
- Il écarte tout seul les annonces sans intérêt (cartes en panne, « je
  recherche… », boîtes vides…) et signale les annonces louches 🚩.

> 🧭 **Pas besoin de savoir programmer.** Tout se fait en cliquant, en
> 15 minutes environ. Suis les étapes dans l'ordre.

---

## ✅ La liste à cocher

- [ ] [Installer l'extension Tampermonkey](#2-installer-tampermonkey) (et, sur Chrome ou Edge, autoriser les scripts)
- [ ] [Installer le script Chasseur 3090](#3-installer-le-script)
- [ ] [Créer l'adresse Discord qui recevra les alertes](#4-créer-ladresse-discord-qui-recevra-les-alertes)
- [ ] [Coller cette adresse dans le panneau, tester, enregistrer](#5-lancer-la-surveillance)
- [ ] [Cliquer sur « Surveiller cette recherche »](#5-lancer-la-surveillance)
- [ ] [Empêcher le navigateur et l'ordinateur de s'endormir](#6-laisser-tourner-la-surveillance)
- [ ] Lire [la fiche anti-arnaque](#7-avant-dacheter--la-fiche-anti-arnaque) **avant** d'acheter

## Sommaire

1. [Ce que fait le Chasseur 3090](#1-ce-que-fait-le-chasseur-3090)
2. [Installer Tampermonkey](#2-installer-tampermonkey)
3. [Installer le script](#3-installer-le-script)
4. [Créer l'adresse Discord qui recevra les alertes](#4-créer-ladresse-discord-qui-recevra-les-alertes)
5. [Lancer la surveillance](#5-lancer-la-surveillance)
6. [Laisser tourner la surveillance](#6-laisser-tourner-la-surveillance)
7. [Avant d'acheter : la fiche anti-arnaque](#7-avant-dacheter--la-fiche-anti-arnaque)
8. [Lire les alertes](#8-lire-les-alertes)
9. [Les réglages](#9-les-réglages)
10. [Dépannage : ça ne marche pas](#10-dépannage--ça-ne-marche-pas)
11. [Mettre à jour, arrêter, désinstaller](#11-mettre-à-jour-arrêter-désinstaller)
12. [Pour les curieux : comment ça marche](#12-pour-les-curieux--comment-ça-marche)

---

## 1. Ce que fait le Chasseur 3090

Le Chasseur 3090 est un **script** : un petit programme qui s'ajoute à ton
navigateur (Chrome, Edge ou Firefox) et qui travaille **dans un onglet
Leboncoin**, exactement comme si tu appuyais toi-même sur « actualiser »
toutes les 10 minutes.

À chaque passage, il lit la liste des annonces affichée, les trie, et
t'envoie seulement celles qui valent le coup.

### Ce qu'il faut savoir avant de commencer

- 💻 **Ton ordinateur doit rester allumé**, avec le navigateur ouvert et
  l'onglet Leboncoin ouvert. Si tu éteins l'ordinateur, la surveillance
  s'arrête. Quand tu le rallumes, elle reprend et t'envoie ce que tu as raté.
- 🧩 **Leboncoin peut parfois demander un captcha** (une petite épreuve pour
  prouver que tu es humain). Le script ne le contourne **jamais** : il se met
  en pause et te prévient sur Discord. Tu le résous, et la surveillance repart.
- ⚖️ **Zone grise** : Leboncoin n'autorise pas officiellement les robots. Le
  script reste très discret (une seule page toutes les 10 minutes, depuis ton
  propre navigateur) et ne sert qu'à toi. Le risque réaliste, c'est d'avoir
  plus souvent un captcha.
- 🔒 **Tes données restent chez toi.** Le script n'envoie rien à personne, à
  part les alertes vers **ton** salon Discord. Il ne demande jamais ton mot de
  passe Leboncoin.
- 🛠️ Si Leboncoin change la présentation de son site, le script peut ne plus
  réussir à lire les annonces. Il te prévient alors, et la
  [section Dépannage](#10-dépannage--ça-ne-marche-pas) explique quoi faire.

---

## 2. Installer Tampermonkey

**Tampermonkey** est une **extension** (un module gratuit qui s'ajoute au
navigateur). C'est lui qui fait tourner le script.

1. Ouvre la page de Tampermonkey pour ton navigateur :
   - **Chrome** : [Tampermonkey sur le Chrome Web Store](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo)
   - **Edge** : [Tampermonkey sur le site des modules Edge](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd)
   - **Firefox** : [Tampermonkey sur le site des modules Firefox](https://addons.mozilla.org/fr/firefox/addon/tampermonkey/)
   - Si un lien ne marche pas : va sur [tampermonkey.net](https://www.tampermonkey.net/), qui donne le bon lien pour chaque navigateur.
2. Clique sur **« Ajouter à Chrome »** (ou « Obtenir » sur Edge, « Ajouter à
   Firefox » sur Firefox).
3. Confirme avec **« Ajouter l'extension »**.

### ⚠️ Chrome et Edge : une étape de plus, obligatoire

Sur Chrome et Edge, il faut autoriser Tampermonkey à faire tourner des
scripts. Sans ça, **rien ne se passe** (le panneau n'apparaît jamais).

**Sur Chrome :**

1. Dans la barre d'adresse (tout en haut), tape `chrome://extensions` puis
   appuie sur **Entrée**.
2. Sur la carte **Tampermonkey**, clique sur **« Détails »**.
3. Active l'interrupteur **« Autoriser les scripts utilisateur »**.
4. Tu ne vois pas cet interrupteur ? Ta version de Chrome est plus ancienne :
   reviens sur `chrome://extensions` et active **« Mode développeur »**, en
   haut à droite.

**Sur Edge :**

1. Dans la barre d'adresse, tape `edge://extensions` puis **Entrée**.
2. Sur la carte **Tampermonkey**, clique sur **« Détails »** et active
   **« Autoriser les scripts utilisateur »** s'il existe.
3. Sinon, active **« Mode développeur »** dans la colonne de gauche.

**Sur Firefox :** rien à faire de plus.

---

## 3. Installer le script

1. Clique sur ce lien :
   **[👉 Installer le Chasseur 3090](https://raw.githubusercontent.com/mursly/bot/HEAD/chasseur-3090/chasseur-3090.user.js)**
2. Tampermonkey ouvre une page d'installation qui montre le nom
   « Chasseur 3090 — veille Leboncoin ». Clique sur **« Installer »**.
3. C'est tout. Le script se mettra à jour tout seul quand une nouvelle version
   sortira.

> 🔗 **Le lien affiche « 404: Not Found » ?** Le script n'est pas encore sur la
> branche principale du projet. Utilise ce lien-ci à la place :
> [installer depuis la branche de travail](https://raw.githubusercontent.com/mursly/bot/claude/keen-hawking-t1ggo5/chasseur-3090/chasseur-3090.user.js).

---

## 4. Créer l'adresse Discord qui recevra les alertes

Le script envoie ses alertes dans un **salon Discord** grâce à un **webhook** :
une adresse secrète qui permet de poster des messages dans un salon précis.
C'est comme une boîte aux lettres réservée à ce salon.

### 4.1 Avoir un serveur Discord à toi

Si tu as déjà un serveur Discord à toi, passe à l'étape 4.2. Sinon :

1. Ouvre Discord (l'application ou [discord.com/app](https://discord.com/app)).
2. Dans la colonne de gauche, clique sur le **« + »** (« Ajouter un serveur »).
3. Choisis **« Créer le mien »**, puis **« Pour moi et mes amis »**.
4. Donne-lui un nom (par exemple « PC IA ») et clique sur **« Créer »**.

### 4.2 Créer le webhook

1. Sur ton serveur, passe la souris sur le salon `#général` (ou crée un salon
   `alertes-3090`) et clique sur la petite **roue dentée** ⚙️ à côté de son nom
   (« Modifier le salon »).
2. Dans le menu de gauche, clique sur **« Intégrations »**.
3. Clique sur **« Créer un webhook »** (ou **« Voir les webhooks »** puis
   **« Nouveau webhook »**).
4. Un webhook apparaît (Discord lui donne un nom au hasard, comme « Captain
   Hook »). Clique dessus, renomme-le **« Chasseur 3090 »** si tu veux.
5. Clique sur **« Copier l'URL du webhook »**. L'adresse est maintenant
   copiée, comme après un Ctrl+C.
6. Clique sur **« Enregistrer les modifications »** si Discord le propose.

> 🔐 **Cette adresse est secrète.** Toute personne qui la connaît peut écrire
> dans ton salon. Ne la colle **jamais** dans GitHub, dans un message, sur un
> forum ou dans une conversation (même avec Claude). Tu vas la coller à un
> seul endroit : le panneau du script, à l'étape suivante.
> Si elle a fuité : supprime le webhook dans Discord et crées-en un autre.

### 4.3 Recevoir les alertes sur ton téléphone

1. Installe l'application **Discord** sur ton téléphone et connecte-toi.
2. Appuie longuement sur l'icône de ton serveur, puis sur
   **« Paramètres de notification »**.
3. Choisis **« Tous les messages »**.

---

## 5. Lancer la surveillance

### 5.1 Ouvrir la recherche conseillée

Ouvre ce lien dans le navigateur où tu as installé Tampermonkey :
**[🔎 RTX 3090 de 300 à 1 200 €, les plus récentes d'abord](https://www.leboncoin.fr/recherche?text=3090&price=300-1200&sort=time&order=desc)**

Un cadre **« 🎯 Chasseur 3090 »** apparaît **en bas à droite** de la page :

<img src="images/panneau-arrete.png" width="340" alt="Le panneau du Chasseur 3090 quand la surveillance est arrêtée">

> Le panneau n'apparaît que sur les pages de **résultats de recherche** de
> Leboncoin (l'adresse contient `/recherche`), pas sur la page d'accueil.
> Tu ne le vois pas ? Va voir le [Dépannage](#10-dépannage--ça-ne-marche-pas).

### 5.2 Coller l'adresse Discord

1. Dans le panneau, clique sur **« ⚙ Réglages »**.
2. Clique dans la case **« Adresse du webhook Discord »** et colle l'adresse
   (**Ctrl+V**, ou **Cmd+V** sur Mac). Elle s'affiche en points ●●●● : c'est
   normal, elle est cachée exprès.
3. Clique sur **« 📨 Tester Discord »**. Dans ton salon Discord, un message
   doit arriver : « ✅ Le Chasseur 3090 est bien relié à ce salon. »
4. Clique sur **« 💾 Enregistrer »**.

<img src="images/panneau-reglages.png" width="340" alt="Les réglages du Chasseur 3090">

### 5.3 Démarrer

1. Clique sur **« ▶ Surveiller cette recherche »**. La page se recharge.
2. Le panneau affiche « Lecture des annonces plus anciennes : page 2… ».
   Le script lit tranquillement les annonces des 2 derniers mois, avec une
   pause de 15 secondes entre chaque page. **Ça peut prendre quelques
   minutes** : laisse faire.
3. Tu reçois sur Discord le **📋 Bilan de départ** : les annonces
   intéressantes publiées ces 2 derniers mois.
4. Ensuite, l'onglet se recharge **tout seul toutes les 10 minutes**, et tu es
   prévenu dès qu'une nouvelle annonce intéressante apparaît.

<img src="images/panneau-actif.png" width="340" alt="Le panneau pendant la surveillance, avec les annonces repérées">

> 👉 **Laisse cet onglet ouvert et navigue dans un AUTRE onglet.** Si tu
> cliques sur une annonce dans l'onglet surveillé, la surveillance attend que
> tu reviennes sur la recherche (bouton « ↩ Revenir à la recherche suivie »).

> 💡 Tu peux aussi surveiller **ta propre recherche** (avec ta ville, un rayon,
> etc.) : fais ta recherche sur Leboncoin, trie par **« Plus récentes »**, puis
> clique sur « ▶ Surveiller cette recherche ».

---

## 6. Laisser tourner la surveillance

Pour ne rien rater, il faut que ton ordinateur et ton navigateur restent
éveillés.

### 6.1 Empêcher le navigateur d'endormir l'onglet

Les navigateurs « endorment » les onglets inutilisés pour économiser la
mémoire. Un onglet endormi ne surveille plus rien.

**Chrome :**

1. Clique sur les **trois points ⋮** en haut à droite, puis **« Paramètres »**.
2. Dans la colonne de gauche, clique sur **« Performances »**.
3. Dans la partie **« Économiseur de mémoire »**, trouve
   **« Toujours laisser ces sites actifs »** et clique sur **« Ajouter »**.
4. Tape `leboncoin.fr` et clique sur **« Ajouter »**.

**Edge :**

1. Clique sur les **trois points …** en haut à droite, puis **« Paramètres »**.
2. Clique sur **« Système et performances »**.
3. Dans **« Onglets en veille »**, à côté de
   **« Ne jamais mettre ces sites en veille »**, clique sur **« Ajouter »**.
4. Tape `leboncoin.fr` et clique sur **« Ajouter »**.

**Firefox :** rien à faire en général.

### 6.2 Empêcher l'ordinateur de se mettre en veille

L'écran peut s'éteindre, mais l'ordinateur ne doit pas « dormir ».

- **Windows 11** : menu Démarrer → **« Paramètres »** → **« Système »** →
  **« Alimentation »** (ou « Alimentation et batterie ») → partie
  **« Écran et mise en veille »** → pour la mise en veille de l'appareil,
  choisis **« Jamais »** (au moins quand il est branché).
- **Mac** : clique sur le menu **Pomme** (en haut à gauche de l'écran) →
  **« Réglages Système »** → **« Batterie »** → **« Options… »** (ou
  **« Écrans »** → **« Avancé… »**, selon la version) → active
  **« Empêcher la suspension d'activité automatique… lorsque l'écran est
  éteint »**.

### 6.3 Après un redémarrage

Rouvre ton navigateur et l'onglet Leboncoin surveillé (Chrome peut les rouvrir
tout seul : **Paramètres** → **« Au démarrage »** → **« Continuer là où vous
vous étiez arrêté »**). **Clique une fois sur l'onglet** pour le réveiller.
Le script reprend et t'envoie ce qui est sorti pendant la coupure (sous forme
de **🕒 rattrapage** s'il y a plusieurs annonces).

---

## 7. Avant d'acheter : la fiche anti-arnaque

Les RTX 3090 sont chères et très demandées : les arnaques sont nombreuses.
Garde cette fiche sous la main.

### Les règles d'or

1. **Ne paie jamais avant d'avoir vu la carte fonctionner.** Le mieux : une
   **remise en main propre**, chez le vendeur, carte installée dans son PC.
2. **Reste dans la messagerie Leboncoin.** Un vendeur qui veut continuer sur
   WhatsApp, Telegram ou par e-mail : c'est **le** grand classique des
   arnaques. Refuse.
3. **Ne clique jamais sur un lien de paiement** reçu par SMS, WhatsApp ou
   e-mail, même s'il ressemble à Leboncoin. Les fausses pages « Leboncoin »
   servent à voler ta carte bancaire.
4. **Paiements interdits** : PayPal « entre proches », Western Union, mandat
   cash, coupons (PCS, Transcash, Neosurf), crypto. En cas de souci, tu ne
   récupères jamais ton argent.
   - **En main propre** : espèces ou virement instantané, **après** le test.
   - **Par envoi** (à éviter) : uniquement le **paiement sécurisé Leboncoin**,
     sur le site ou l'application, jamais par un lien.
5. **Prix trop beau = arnaque.** Sous **600 €**, c'est presque toujours une
   arnaque (le script le marque 🚩).

### Repères de prix (fin 2026)

- Prix courant d'une 3090 d'occasion : **autour de 1 200 €**.
- Bonne affaire : **sous 1 050 €** (le script la marque 🔥).
- Les prix bougent : si le marché change, ajuste les [réglages](#9-les-réglages).

### Le test sur place (15 minutes)

Demande au vendeur de préparer son PC avec la carte installée, puis :

1. **Vérifie que c'est bien une 3090 avec 24 Go** : lance **GPU-Z** (logiciel
   gratuit qui décrit la carte graphique). Tu dois lire
   « NVIDIA GeForce RTX 3090 » et « Memory Size : **24576 MB** » (= 24 Go).
2. **Fais-la travailler à fond 10 minutes** avec **OCCT** ou **FurMark**
   (logiciels gratuits de test). Pendant ce temps :
   - pas de points de couleur, de lignes ou de clignotements à l'écran
     (on appelle ça des « artefacts ») ;
   - pas de plantage ni d'écran noir ;
   - les ventilateurs tournent tous, sans bruit de frottement.
3. **Regarde les températures** avec **HWiNFO** (logiciel gratuit) :
   - « GPU Temperature » : de préférence **sous 85 °C** ;
   - « Memory Junction Temperature » (la température de la mémoire, point
     faible connu des 3090) : de préférence **sous 100 °C**. Au-dessus de
     105 °C, méfiance (ou prévois de changer les « pads thermiques »).
4. **Inspecte la carte** (PC éteint) :
   - les prises d'alimentation : pas de trace noire ou de plastique fondu ;
   - pas de vis manquantes, pas de carte tordue ;
   - le numéro de série sur la carte correspond à celui de la boîte ou de la
     facture (s'il y en a une).

### Pour ton PC d'IA

- La 3090 est **grosse** (souvent 3 emplacements et 30 cm de long) : vérifie
  qu'elle rentre dans ton boîtier.
- Prévois une **alimentation de 850 W** de bonne qualité pour un PC avec
  une 3090.
- Une carte qui a servi au **minage** (fabrication de cryptomonnaie) n'est
  pas forcément mauvaise, mais vérifie bien les ventilateurs et la
  température de la mémoire.

---

## 8. Lire les alertes

### Les différents messages

| Message | Ce que ça veut dire |
|---|---|
| 📋 **Bilan de départ** | Au démarrage : les bonnes annonces des 2 derniers mois. |
| 🔔 **Nouvelle 3090 intéressante !** | Une annonce vient d'être publiée. |
| 💸 **Baisse de prix** | Une annonce déjà signalée a baissé d'au moins 30 €. |
| 🕒 **Pendant que la surveillance était coupée…** | Ce qui est sorti pendant que l'ordinateur était éteint. |
| ⚠️ **Leboncoin demande un captcha** | Va sur l'onglet Leboncoin et résous le captcha. |
| ▶️ **Surveillance reprise** | Le captcha est résolu, tout repart. |

Une même annonce n'est **jamais** signalée deux fois (sauf si son prix baisse).

### Les pastilles

| Pastille | Signification |
|---|---|
| 🔥 | **Très bonne affaire** : 1 050 € ou moins. |
| ✅ | **Dans ton budget** : 1 200 € ou moins. |
| 🚩 | **À vérifier de près** : prix anormalement bas, ou plusieurs signaux d'arnaque (envoi uniquement, WhatsApp, paiement risqué…). |

Dans chaque alerte, le script ajoute aussi :

- 👍 les **points rassurants** (remise en main propre, facture, garantie…) ;
- ⚠️ les **points d'attention** (envoi uniquement, contact hors Leboncoin…) ;
- ℹ️ des **infos utiles** (Founders Edition, minage, PC complet…).

### Ce qui est écarté automatiquement

- les annonces de personnes qui **cherchent** une 3090 (« Recherche RTX 3090 ») ;
- les cartes **en panne** ou vendues **pour pièces** ;
- les **accessoires** seuls (boîte vide, waterblock, ventilateur…) ;
- les **PC portables** (il n'existe pas de vraie 3090 24 Go pour portable) ;
- les prix **au-dessus de ton budget** ou **irréalistes** (moins de 250 €) ;
- les annonces de **plus de 2 mois**.

Les **PC complets** avec une 3090 sont signalés (avec la mention ℹ️ « PC
complet »), car ils peuvent servir de base à ton PC d'IA. Tu peux les écarter
dans les réglages.

> 👀 Pour comprendre pourquoi une annonce a été écartée : sur une page de
> recherche, clique sur **« 👀 Aperçu de cette page »**, puis passe la souris
> sur une annonce de la liste.

---

## 9. Les réglages

Clique sur **« ⚙ Réglages »** dans le panneau, change ce que tu veux, puis
**« 💾 Enregistrer »**.

| Réglage | Valeur de départ | À quoi ça sert |
|---|---|---|
| Adresse du webhook Discord | (vide) | Où envoyer les alertes. Vide = pas de Discord. |
| Budget maximum pour une 3090 | 1 200 € | Au-dessus, l'annonce est écartée. |
| « Très bonne affaire » en dessous de | 1 050 € | En dessous, l'annonce est marquée 🔥. |
| « Trop beau pour être vrai » en dessous de | 600 € | En dessous, l'annonce est marquée 🚩. |
| Âge maximum d'une annonce | 60 jours | Les annonces plus vieilles sont écartées. |
| Vérifier toutes les | 10 minutes | 5 minutes minimum. Plus c'est court, plus le risque de captcha monte. |
| Compter aussi les 3090 Ti | oui | La 3090 Ti a aussi 24 Go, en un peu plus rapide. |
| Signaler aussi les PC complets avec une 3090 | oui | Décoche pour ne recevoir que des cartes seules. |
| Notifications sur l'ordinateur | oui | La petite fenêtre qui s'affiche sur l'ordinateur. |

Le bouton **« 🧹 Oublier les annonces vues »** remet la mémoire à zéro : au
prochain passage, tu recevras un nouveau bilan de départ.

---

## 10. Dépannage : ça ne marche pas

**Le panneau n'apparaît pas.**

1. Vérifie que tu es sur une page de **résultats de recherche** (l'adresse
   contient `/recherche`).
2. Sur Chrome ou Edge, vérifie la partie « Chrome et Edge : une étape de plus,
   obligatoire » de l'[étape 2](#2-installer-tampermonkey).
3. Clique sur l'icône de Tampermonkey (en haut à droite, parfois cachée
   derrière l'icône 🧩 « Extensions ») : « Chasseur 3090 » doit être activé.
4. Recharge la page (touche **F5**).

**« Leboncoin demande un captcha ».** Va sur l'onglet Leboncoin surveillé et
résous le captcha. La surveillance repart toute seule. Si ça arrive souvent,
mets **« Vérifier toutes les »** à 15 ou 20 minutes.

**« Le Chasseur 3090 n'arrive plus à lire les annonces ».** Leboncoin a sans
doute changé sa page. Dans le panneau, clique sur **« 📋 Copier le
diagnostic »** (en bas), puis colle-le (Ctrl+V) dans ta conversation avec
Claude pour qu'il corrige le script. Le diagnostic ne contient que la
**structure** de la page : ni annonces, ni ville, ni adresse Discord.

**Rien n'arrive sur Discord.**

- Ouvre **« ⚙ Réglages »** et clique sur **« 📨 Tester Discord »**.
- Le panneau dit « Discord ne reconnaît pas l'adresse » : le webhook a été
  supprimé. Crée-en un nouveau ([étape 4.2](#42-créer-le-webhook)) et colle-le
  dans les réglages.
- Rien sur le téléphone, mais les messages sont bien dans le salon : vérifie
  l'[étape 4.3](#43-recevoir-les-alertes-sur-ton-téléphone). Discord peut
  aussi retenir les notifications du téléphone tant que tu es actif sur
  Discord sur l'ordinateur.

**Pas de notification sur l'ordinateur.**

- **Windows** : **« Paramètres »** → **« Système »** → **« Notifications »** :
  les notifications doivent être activées pour ton navigateur, et le mode
  « Ne pas déranger » coupé.
- **Mac** : menu **Pomme** → **« Réglages Système »** →
  **« Notifications »** → ton navigateur → **« Autoriser les notifications »**.

**« La surveillance tourne dans un autre onglet ».** C'est normal si tu as
plusieurs onglets Leboncoin : un seul surveille. Si tu as fermé l'onglet
surveillé, ouvre la recherche dans un nouvel onglet et clique sur
**« ▶ Surveiller dans cet onglet »** (ou attends 15 minutes : il prend le
relais tout seul).

**« Ta recherche n'est pas triée par date ».** Dans Leboncoin, choisis le tri
**« Plus récentes »**, puis reclique sur **« ▶ Surveiller cette recherche »**.

---

## 11. Mettre à jour, arrêter, désinstaller

- **Mettre à jour** : c'est automatique. Pour forcer, rouvre le
  [lien d'installation](https://raw.githubusercontent.com/mursly/bot/HEAD/chasseur-3090/chasseur-3090.user.js)
  et clique sur **« Mettre à jour »**.
- **Mettre en pause** : clique sur **« ⏸ Arrêter »** dans le panneau. Tes
  réglages et la mémoire des annonces vues sont gardés.
- **Désinstaller** : clique sur l'icône de Tampermonkey → **« Tableau de
  bord »** → clique sur la **corbeille** 🗑️ à côté de « Chasseur 3090 ».
  Pense aussi à supprimer le webhook dans Discord (roue dentée du salon →
  « Intégrations » → « Webhooks » → « Supprimer le webhook »).

---

## 12. Pour les curieux : comment ça marche

- Le script tourne **uniquement dans ton navigateur**. Il lit la liste
  d'annonces que Leboncoin envoie déjà à la page (les mêmes informations que
  tu vois à l'écran), sans passer par une porte dérobée.
- Au démarrage, il lit jusqu'à **10 pages** de résultats, avec **15 secondes**
  de pause entre deux pages, pour remonter 2 mois en arrière. Ensuite, il ne
  lit plus que la **première page**, toutes les 10 minutes.
- Il se souvient des annonces déjà vues (pendant 4 mois au maximum) dans la
  mémoire de Tampermonkey, **sur ton ordinateur**.
- Il ne contourne jamais un captcha et n'utilise aucun accès caché de
  Leboncoin.

### Les fichiers

| Fichier | Rôle |
|---|---|
| `chasseur-3090.user.js` | Le script (tout est dedans). |
| `tests/analyse.test.js` | 37 tests du tri des annonces, des prix, des dates et des messages. |
| `tests/navigateur.test.js` | 5 scénarios complets dans un vrai navigateur, sur une **fausse** page Leboncoin (aucune requête vers le vrai site ni vers Discord). |
| `images/` | Les captures d'écran de ce guide. |

### Lancer les tests (pour les développeurs)

Il faut [Node.js](https://nodejs.org/) 20 ou plus récent. Les scénarios dans
le navigateur demandent aussi [Playwright](https://playwright.dev/) (ils sont
ignorés s'il n'est pas installé).

```bash
cd chasseur-3090
npm test                 # le tri des annonces
npm run test:navigateur  # les scénarios dans le navigateur
```
