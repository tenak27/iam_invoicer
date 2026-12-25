// Pages légales de FASO ARTISANS : place de marché entre particuliers et artisans, et non logiciel de
// gestion. Les phrases du gabarit commun qui n'y sont pas vraies (sous-traitant, espaces, export) sont
// remplacées ici ; legal.mjs échoue si l'une d'elles ne s'y trouve plus.
// Source des affirmations : faso-artisans/src/server/services/{artisans,media,requests,blocks,twofa}.ts.
const entre = (debut, fin) => ({ debut, fin })

export const FASO = {
  confidentialite: [
    ['Dernière mise à jour : {{DATE}}', 'Dernière mise à jour : 25 décembre 2026'],
    [entre("<p><strong>Pour les données que vous saisissez dans l'application</strong>", '</p>'),
      "<p><strong>Pour les données que vous saisissez dans l'application</strong> (profil, demandes, messages, photos, avis), l'éditeur est aussi responsable du traitement : clients et artisans s'y inscrivent pour leur propre compte. L'artisan qui reçoit vos coordonnées répond de l'usage qu'il en fait.</p>"],
    [entre('<tr><td>Espace client</td>', '</tr>'),
      "<tr><td>Profil d'artisan</td><td>Métier, présentation, expérience, tarifs, ville, quartier, photos de réalisations, avis reçus</td><td>Présenter l'artisan aux clients</td></tr>\n" +
      "    <tr><td>Pièce d'identité (artisans)</td><td>Type et numéro de la pièce, photo recto et verso, seulement si vous demandez la vérification</td><td>Contrôler l'identité et attribuer le badge « Vérifié »</td></tr>\n" +
      "    <tr><td>Position</td><td>Position de votre téléphone, seulement si vous touchez le bouton prévu et donnez l'autorisation</td><td>Client : trouver les artisans proches. Artisan : placer l'atelier sur la carte</td></tr>"],
    [entre('<tr><td>Données métier</td>', '</tr>'),
      "<tr><td>Demandes et échanges</td><td>Description, photos, ville, quartier, repère du lieu, date souhaitée, devis, messages, litiges, blocages et signalements</td><td>Mettre en relation, suivre l'intervention, protéger les utilisateurs</td></tr>"],
    [entre('<tr><td>Demandes et paiements</td>', '</tr>'),
      "<tr><td>Paiements</td><td>Montant, moyen de paiement, référence de la transaction, formule de l'artisan</td><td>Suivre le règlement, activer la formule, tenir la comptabilité</td></tr>"],
    ['  <h2>3. Sur quelle base ?</h2>',
      '  <h3>Qui voit quoi ?</h3>\n  <ul>\n' +
      "    <li><strong>Fiche d'artisan</strong> : visible de tous, avec le prénom et l'initiale du nom, le métier, le quartier, les photos de réalisations, les avis et l'emplacement sur la carte. Si l'artisan a enregistré la position de son atelier, c'est elle qui apparaît ; sinon, c'est un point du quartier.</li>\n" +
      "    <li><strong>Pièce d'identité</strong> : visible seulement de l'artisan concerné et de l'administration de FASO ARTISANS. Elle n'est jamais montrée aux clients.</li>\n" +
      "    <li><strong>Position du client</strong> : elle sert à calculer les distances pendant la recherche et n'est pas enregistrée dans votre compte.</li>\n" +
      "    <li><strong>Numéro de téléphone et repère du lieu</strong> : échangés entre le client et l'artisan seulement une fois la demande acceptée.</li>\n" +
      "    <li><strong>Messages et photos d'une demande</strong> : visibles du client, de l'artisan et de l'administration, qui peut les consulter pour traiter un litige ou un signalement.</li>\n" +
      '  </ul>\n\n  <h2>3. Sur quelle base ?</h2>'],
    ["L'exécution du contrat (essai gratuit, licence, assistance) ;", "L'exécution du service que vous demandez (compte, mise en relation, formule d'artisan, assistance) ;"],
    ['Votre consentement, pour les communications commerciales', "Votre consentement, pour l'accès à la position de votre téléphone et pour les communications commerciales"],
    ['les utilisateurs que vous créez dans votre espace, selon les rôles que vous leur donnez ;', "les autres utilisateurs, dans les limites décrites à « Qui voit quoi ? » ;"],
    ["pour les SMS et messages WhatsApp que vous choisissez d'envoyer depuis l'application.", "pour les codes de vérification et les avis envoyés par SMS ou WhatsApp. Le fond de carte vient d'OpenStreetMap : quand vous ouvrez la carte, votre appareil lui transmet son adresse IP et la zone affichée."],
    ["pour l'assistance et la maintenance, avec double authentification ;", "pour la vérification des artisans, les litiges, l'assistance et la maintenance, avec double authentification ;"],
    ["double authentification obligatoire pour l'équipe de l'éditeur,", "double authentification obligatoire pour les comptes d'administration,"],
    [entre('<li>Compte et données métier', '</li>'),
      "<li>Compte, profil, demandes, messages et photos : tant que votre compte existe, puis jusqu'à 30 jours après votre demande de suppression ;</li>\n    <li>Pièce d'identité : tant que le compte de l'artisan existe ; vous pouvez en demander l'effacement plus tôt, ce qui peut entraîner le retrait du badge « Vérifié » ;</li>"],
    ['Demandes de licence et paiements : 10 ans', 'Paiements des formules et commissions : 10 ans'],
    [" (l'application propose l'export de vos données à tout moment)", ' sur simple demande'],
    [entre('<p>Certaines applications permettent', '</p>'),
      "<p>La photo d'une pièce d'identité est une donnée sensible : elle n'est consultée que pour la vérification et les litiges, et n'est transmise à aucun autre utilisateur. N'écrivez pas dans vos demandes, messages ou avis d'informations de santé ou d'autres renseignements intimes.</p>"]
  ],
  'suppression-compte': [
    ["Avant de fermer un espace, pensez à exporter vos données : l'application le permet à tout moment.", "Si vous souhaitez une copie de vos données, demandez-la avant la suppression."],
    ['Before closing a workspace, export your data: the app lets you do this at any time.', 'If you want a copy of your data, ask for it before the deletion.']
  ]
}
