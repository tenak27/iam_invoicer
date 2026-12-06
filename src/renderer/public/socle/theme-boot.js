// Thème posé avant le premier affichage (base commune des applications IAM : la source est
// iam-erp/tools/socle, recopiée dans chaque application par sync.mjs ; ne pas modifier ici).
//
// Chargé par index.html avant la feuille de style. Sans lui, l'écran de lancement s'afficherait
// dans les couleurs de base, puis changerait de teinte à l'arrivée de l'application ; et qui a
// choisi le mode sombre sur un appareil réglé en clair (ou l'inverse) verrait d'abord le mauvais.
// Le choix est lu là où theme.ts le range : « <application>.theme » (light ou dark ; absent =
// suivre l'appareil) et « <application>.palette » ; la palette par défaut de l'application est
// donnée par l'attribut data-palette de la balise qui charge ce fichier.
//
// Fichier gardé longtemps par le navigateur : index.html l'appelle avec un numéro (?v=…), à
// augmenter dans tools/socle/launch.mjs quand ce fichier change.
;(function () {
  var root = document.documentElement
  var script = document.currentScript
  var theme = null
  var palette = null
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i) || ''
      if (/^[a-z-]+\.theme$/.test(key)) theme = localStorage.getItem(key)
      else if (/^[a-z-]+\.palette$/.test(key)) palette = localStorage.getItem(key)
    }
  } catch (e) {
    /* stockage refusé (navigation privée stricte) : réglages de l'appareil et palette par défaut */
  }
  var dark = theme === 'dark' || (theme !== 'light' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.setAttribute('data-theme', dark ? 'dark' : 'light')
  if (!palette || !/^[a-z]{2,24}$/.test(palette)) palette = script ? script.getAttribute('data-palette') : null
  if (palette) root.setAttribute('data-palette', palette)
})()
