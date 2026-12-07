// Comportements communs des sites, ajoutés en fin de page par tools/site/premium.mjs (site d'IAM
// INVOICER, d'IAM Technology et des logiciels) : barre du haut qui tient sur une ligne, menu qui suit
// la section lue, liste des logiciels de la gamme, carte de téléchargement de l'appareil du visiteur en tête.
// Passe « Apple » (2026-12) : tout ce qui se touche répond à l'appui ; le menu replié et la liste des
// logiciels (sur téléphone) sont des panneaux menés par un ressort, qui suivent le doigt, reçoivent sa
// vitesse au lâcher, résistent aux limites et se rattrapent en plein vol (mêmes règles et mêmes
// formules que dans les applications : tools/socle/renderer/fluid.ts).
;(function () {
  var all = function (s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)) }
  var root = document.documentElement
  var reduceMq = matchMedia('(prefers-reduced-motion: reduce)')
  var reduced = function () { return reduceMq.matches }
  var clamp = function (n, min, max) { return Math.min(max, Math.max(min, n)) }

  // Appareils modestes : la barre du haut garde un fond presque plein, sans flou (premium.css)
  if ((navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2)) root.classList.add('lowend')
  // Sans cet écouteur, Safari (iPhone) n'applique pas les styles :active au toucher
  document.addEventListener('touchstart', function () {}, { passive: true })

  // ── Ressort amorti, solution exacte : écart à la cible et vitesse t secondes après un départ à
  //    l'écart x0 avec la vitesse v0. damping = 1 : aucun dépassement ; response : temps de réponse en
  //    secondes. Ce n'est pas une durée : le ressort s'arrête quand il est au repos, et on peut
  //    l'arrêter à tout moment pour repartir de la position et de la vitesse affichées. ──
  var springAt = function (x0, v0, damping, response, t) {
    var w0 = (2 * Math.PI) / response
    if (damping >= 1) {
      var c = v0 + w0 * x0, e = Math.exp(-w0 * t)
      return { value: e * (x0 + c * t), velocity: e * (c - w0 * (x0 + c * t)) }
    }
    var a = damping * w0, wd = w0 * Math.sqrt(1 - damping * damping), b = (v0 + a * x0) / wd
    var e2 = Math.exp(-a * t), cos = Math.cos(wd * t), sin = Math.sin(wd * t)
    return { value: e2 * (x0 * cos + b * sin), velocity: e2 * ((b * wd - a * x0) * cos - (a * b + x0 * wd) * sin) }
  }
  // Résistance élastique au-delà d'une limite : plus on tire, moins l'élément suit
  var rubberband = function (over, dim) { return (over * dim * 0.55) / (dim + 0.55 * Math.abs(over)) }
  // Distance encore parcourue par un geste lâché à v px/s (décélération d'un défilement)
  var project = function (v) { return ((v / 1000) * 0.998) / (1 - 0.998) }
  var animateSpring = function (o) {
    var start = performance.now(), last = { value: o.from, velocity: o.velocity || 0 }, frame = 0, over = false
    var tick = function (now) {
      if (over) return
      var t = Math.max(0, now - start) / 1000
      var s = springAt(o.from - o.to, o.velocity || 0, o.damping, o.response, t)
      // Au repos (moins d'un demi-pixel, presque immobile) ou garde-fou de durée : on pose la cible
      if ((Math.abs(s.value) < 0.5 && Math.abs(s.velocity) < 12) || t > 2.5) {
        over = true
        last = { value: o.to, velocity: 0 }
        o.onUpdate(o.to)
        if (o.onRest) o.onRest()
        return
      }
      last = { value: o.to + s.value, velocity: s.velocity }
      o.onUpdate(last.value)
      if (!over) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return { stop: function () { over = true; cancelAnimationFrame(frame); return last } }
  }

  // ── Panneau qui se tire. dir = -1 : il sort de sous la barre et y rentre par le haut (menu replié) ;
  //    dir = +1 : il monte du bas et repart par le bas (liste des logiciels sur téléphone). « u » est
  //    l'écart à la position ouverte, en pixels, vers la sortie : 0 ouvert, travel() fermé, négatif
  //    quand on le tire à contresens (élastique). Le panneau sort donc toujours par où il est entré.
  //    o.show / o.hide le rendent visible ou non, o.state(ouvert) reçoit chaque changement d'état,
  //    o.scrim (facultatif) est le voile dont l'opacité suit la position. ──
  var sheet = function (el, o) {
    var dir = o.dir, shown = false, spring = null, fade = null, at = 0, dist = 0, grab = null
    var paint = function (u) {
      at = u
      el.style.transform = 'translate3d(0,' + (dir * u).toFixed(2) + 'px,0)'
      if (o.scrim) o.scrim.style.opacity = (1 - clamp(u / Math.max(1, dist), 0, 1)).toFixed(3)
    }
    // Arrête ce qui est en cours et rend la vitesse du moment : la suite repart de ce qui est affiché
    var halt = function () {
      var v = 0
      if (spring) { v = spring.stop().velocity; spring = null }
      if (fade) { fade.onfinish = null; fade.cancel(); fade = null }
      return v
    }
    var put = function () {
      spring = null
      el.style.willChange = ''
      if (shown) return
      o.hide()
      el.style.transform = ''
      if (o.scrim) o.scrim.style.opacity = ''
    }
    var go = function (to, v0, damping, response) {
      el.style.willChange = 'transform'
      spring = animateSpring({ from: at, to: to, velocity: v0, damping: damping, response: response, onUpdate: paint, onRest: put })
    }
    // « Réduire les animations » : un fondu court, sans déplacement
    var fadeTo = function (show) {
      var parts = o.scrim ? [el, o.scrim] : [el]
      if (!el.animate) { if (!show) put(); return }
      parts.forEach(function (p, k) {
        var to = p === el ? 1 : +p.style.opacity || 1
        var a = p.animate(show ? [{ opacity: 0 }, { opacity: to }] : [{ opacity: to }, { opacity: 0 }], { duration: show ? 180 : 140, easing: 'ease', fill: show ? 'none' : 'forwards' })
        if (k) { a.onfinish = function () { a.cancel() }; return }
        fade = a
        a.onfinish = function () { fade = null; if (!show) put(); a.cancel() }
      })
    }
    var api = {
      isOpen: function () { return shown },
      open: function () {
        if (shown) return
        var v0 = halt(), fresh = o.hidden()
        shown = true
        o.show()
        dist = o.travel()
        if (o.state) o.state(true)
        if (reduced()) { paint(0); fadeTo(true); return }
        paint(fresh ? dist : at)
        go(0, fresh ? 0 : v0, 1, 0.36)
      },
      // v0 : vitesse du doigt au lâcher (px/s vers la sortie), transmise au ressort
      close: function (v0) {
        if (!shown) return
        var v = halt()
        shown = false
        dist = o.travel()
        if (o.state) o.state(false)
        if (reduced()) { fadeTo(false); return }
        go(dist, v0 == null ? v : v0, 1, 0.3)
      },
      // Fermeture immédiate, sans mouvement (changement de mise en page)
      reset: function () {
        halt()
        grab = null
        if (!shown && o.hidden()) return
        shown = false
        if (o.state) o.state(false)
        put()
      },
    }

    // Geste au doigt. Le contenu du panneau défile d'abord : on ne prend le geste que si ce défilement
    // est en butée dans ce sens ; il est alors retiré au navigateur dès le premier mouvement
    // (preventDefault), et le panneau suit le doigt 1:1 depuis l'endroit où il a été pris.
    var SLOP = 6
    var find = function (list, id) { for (var i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i]; return null }
    el.addEventListener('touchstart', function (e) {
      grab = null
      // Ouvert, ou encore en train de se refermer : on peut le rattraper en plein vol
      if ((!shown && !spring) || e.touches.length !== 1) return
      var t = e.touches[0]
      grab = { id: t.identifier, x: t.clientX, y: t.clientY, taken: false, moving: false, off: 0, u0: 0, s: [{ t: e.timeStamp, y: t.clientY }] }
    }, { passive: true })
    el.addEventListener('touchmove', function (e) {
      if (!grab) return
      var t = find(e.touches, grab.id)
      if (!t) return
      var dx = t.clientX - grab.x, dy = t.clientY - grab.y
      grab.s.push({ t: e.timeStamp, y: t.clientY })
      while (grab.s.length > 2 && e.timeStamp - grab.s[0].t > 100) grab.s.shift()
      if (!grab.taken) {
        if (!e.cancelable || Math.abs(dx) > Math.abs(dy)) { grab = null; return }
        var sc = o.scroller || el
        if (sc.scrollHeight > sc.clientHeight + 1) {
          var atStart = sc.scrollTop <= 0, atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1
          if ((dy > 0 && !atStart) || (dy < 0 && !atEnd)) { grab = null; return }
        }
        grab.taken = true
      }
      if (e.cancelable) e.preventDefault()
      if (!grab.moving) {
        // Quelques pixels d'hystérésis avant de bouger ; le panneau ne saute pas quand le geste est reconnu
        if (Math.abs(dy) < SLOP) return
        grab.moving = true
        halt()
        if (!shown) { shown = true; if (o.state) o.state(true) }
        grab.u0 = at
        grab.off = dy
        dist = o.travel()
        el.style.willChange = 'transform'
      }
      var u = grab.u0 + dir * (dy - grab.off)
      paint(u >= 0 ? u : -rubberband(-u, el.offsetHeight))
    }, { passive: false })
    var release = function (e, cancelled) {
      var g = grab
      grab = null
      if (!g || !g.moving) return
      var v = 0, s = g.s, last = s[s.length - 1], first = s[0], dt = (last.t - first.t) / 1000
      // Vitesse du doigt sur ses 100 dernières millisecondes ; nulle s'il s'est posé avant de lever
      if (!cancelled && s.length > 1 && dt > 0 && e.timeStamp - last.t < 80) v = dir * (last.y - first.y) / dt
      // La destination se décide là où le geste allait, pas là où il s'est arrêté
      var leave = at + project(v) > dist / 2
      if (reduced()) { if (leave) api.close(); else { paint(0); put() } return }
      if (leave) { api.close(v); return }
      // Retour : un léger rebond seulement s'il a été relancé d'un geste
      go(0, v, Math.abs(v) > 250 ? 0.82 : 1, 0.36)
    }
    el.addEventListener('touchend', function (e) { release(e, false) })
    el.addEventListener('touchcancel', function (e) { release(e, true) })
    return api
  }

  // ── Barre du haut : quand tout ne tient pas sur une ligne, elle s'élargit (si l'écran le permet),
  //    puis se resserre (liens plus serrés, numéro de téléphone masqué), et en dernier recours passe au
  //    menu repliable, comme sur tablette. « tiroir » dit que le menu est un panneau (bouton visible).
  //    Menu replié, les actions qui ne tiennent pas à côté du logo se retirent une à une (numéro, liens
  //    remplacés par l'icône de connexion, bouton principal) : elles restent toutes dans le panneau. ──
  var bar = document.getElementById('nav')
  var barIn = bar && bar.querySelector('.nav-in')
  var burger = bar && bar.querySelector('.menu-toggle')
  var menu = document.getElementById('menu')
  var menuSheet = null
  var fit = function () {
    if (!barIn || !burger) return
    bar.classList.remove('wide', 'tight', 'compact', 'sans-tel', 'sans-liens', 'sans-bouton')
    var panel = getComputedStyle(burger).display !== 'none'
    if (!panel) {
      // Écran large : le menu se mesure en ligne, puis redevient un panneau s'il ne tient pas
      bar.classList.remove('tiroir')
      var over = function () { return barIn.scrollWidth > barIn.clientWidth + 1 }
      var steps = ['wide', 'tight', 'compact']
      for (var i = 0; i < steps.length && over(); i++) bar.classList.add(steps[i])
      panel = bar.classList.contains('compact')
    }
    bar.classList.toggle('tiroir', panel)
    if (!panel) { if (menuSheet) menuSheet.reset(); return }
    // Le bouton du menu est le dernier de la barre : s'il dépasse le bord, quelque chose est en trop
    var out = function () {
      var edge = barIn.getBoundingClientRect().right - (parseFloat(getComputedStyle(barIn).paddingRight) || 0)
      return burger.getBoundingClientRect().right > edge + 1
    }
    var folds = ['sans-tel', 'sans-liens', 'sans-bouton']
    for (var k = 0; k < folds.length && out(); k++) bar.classList.add(folds[k])
  }

  // ── Menu replié : il sort de sous la barre et y rentre (premium.css : .menu-clip). Le bouton, un
  //    lien du menu, un appui à côté, Échap ou un geste vers le haut le referment ; un nouvel appui
  //    pendant qu'il bouge le fait repartir de là où il est. ──
  var closeMenu = function () { if (menuSheet) menuSheet.close() }
  if (bar && barIn && burger && menu) {
    var clip = document.createElement('div')
    clip.className = 'menu-clip'
    menu.parentNode.insertBefore(clip, menu)
    clip.appendChild(menu)
    menuSheet = sheet(menu, {
      dir: -1,
      // Hauteur du panneau et écart qui le sépare du milieu de la barre : fermé, il est entièrement rentré
      travel: function () { return menu.offsetHeight + (parseFloat(getComputedStyle(menu).marginTop) || 0) + 2 },
      hidden: function () { return !clip.classList.contains('on') },
      show: function () {
        var r = barIn.getBoundingClientRect()
        barIn.style.setProperty('--bar-h', r.height + 'px')
        barIn.style.setProperty('--bar-b', r.bottom + 'px')
        clip.classList.add('on')
      },
      hide: function () { clip.classList.remove('on'); menu.scrollTop = 0 },
      // Le bouton dit ce qu'il fera au prochain appui
      state: function (open) {
        menu.classList.toggle('open', open)
        burger.setAttribute('aria-expanded', String(open))
        burger.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu')
      },
    })
    burger.addEventListener('click', function () {
      if (!bar.classList.contains('tiroir')) return
      if (menuSheet.isOpen()) menuSheet.close(); else menuSheet.open()
    })
    menu.addEventListener('click', function (e) { if (e.target.closest('a')) closeMenu() })
    document.addEventListener('click', function (e) { if (menuSheet.isOpen() && !menu.contains(e.target) && !burger.contains(e.target)) closeMenu() })
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && menuSheet.isOpen()) { closeMenu(); burger.focus() } })
  }
  fit()
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit)
  addEventListener('load', fit)

  // ── Mot manuscrit des titres : il s'écrit de gauche à droite (premium.css) tant qu'il tient sur une
  //    ligne. Dès qu'il passe sur plusieurs lignes, le navigateur ne découperait que la première et
  //    le reste du mot serait coupé : il apparaît alors simplement avec son titre. ──
  var written = all('.head h2 .script, .contact-card h2 .script')
  var fitWritten = function () { written.forEach(function (s) { s.classList.toggle('plein', s.getClientRects().length > 1) }) }
  if (written.length) {
    fitWritten()
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitWritten)
    addEventListener('load', fitWritten)
    addEventListener('resize', fitWritten)
  }

  // ── Accueil : les mots qui tournent (#rot) tiennent dans la colonne du titre. La phrase la plus longue
  //    fixe une taille commune (aucun saut d'une phrase à l'autre) ; sur ordinateur, l'illustration
  //    empiète de quelques pixels sur la colonne, d'où la marge ──
  var rot = document.getElementById('rot')
  if (rot) {
    var fitRot = function () {
      rot.style.removeProperty('--rot-fit')
      var title = rot.closest('h1') || rot.parentElement
      var room = title.clientWidth - (innerWidth > 1040 ? 28 : 4)
      var widest = 0
      all('span', rot).forEach(function (s) {
        var range = document.createRange()
        range.selectNodeContents(s)
        widest = Math.max(widest, range.getBoundingClientRect().width)
      })
      if (room > 0 && widest > room) rot.style.setProperty('--rot-fit', (room / widest).toFixed(3))
    }
    fitRot()
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitRot)
    addEventListener('resize', fitRot)
  }

  // ── Menu : la section à l'écran est signalée (aria-current) ; sur ordinateur, une pastille glisse
  //    d'un lien à l'autre (elle apparaît sur place, sans venir du bord, quand elle était cachée).
  //    Seul transform est animé : la pastille prend d'un coup sa nouvelle largeur, et une mise à
  //    l'échelle inverse, qui revient à 1, donne le glissement (elle repart de ce qui est affiché). ──
  // Liens de sections seulement (pas les boutons du menu replié)
  var links = menu ? all(':scope > a[href^="#"]', menu) : []
  if (links.length && 'IntersectionObserver' in window) {
    var ind = document.createElement('span')
    ind.className = 'menu-ind'
    ind.setAttribute('aria-hidden', 'true')
    menu.appendChild(ind)
    var byId = {}
    links.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a })
    var current = null
    var place = function (a, jump) {
      var w = a.offsetWidth, x = a.offsetLeft, from = ''
      if (!jump && !reduced() && ind.offsetWidth && typeof DOMMatrixReadOnly === 'function') {
        var tf = getComputedStyle(ind).transform
        var m = new DOMMatrixReadOnly(tf === 'none' ? '' : tf)
        from = 'translateX(' + m.m41.toFixed(2) + 'px) scaleX(' + ((ind.offsetWidth * m.a) / Math.max(1, w)).toFixed(4) + ')'
      }
      ind.classList.add('jump')
      ind.style.width = w + 'px'
      ind.style.transform = from || 'translateX(' + x + 'px)'
      void ind.offsetWidth
      ind.classList.remove('jump')
      if (from) ind.style.transform = 'translateX(' + x + 'px)'
    }
    var set = function (a) {
      if (a === current) return
      if (current) current.removeAttribute('aria-current')
      if (a) { a.setAttribute('aria-current', 'true'); place(a, !current) }
      ind.classList.toggle('on', !!a)
      current = a
    }
    // Une bande fine au milieu de l'écran : la section qui la traverse est celle qu'on lit
    var spy = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) set(byId[e.target.id] || null) })
    }, { rootMargin: '-45% 0px -54% 0px' })
    all('main section[id]').forEach(function (s) { spy.observe(s) })
    addEventListener('resize', function () { fit(); if (current) place(current, true) })
  } else addEventListener('resize', fit)

  // ── La gamme (gamme.mjs) : le bouton « Nos logiciels » ouvre la liste ; Échap, un clic à côté ou un
  //    lien la referment. Dans le menu replié, « Nos autres logiciels » ferme le menu et ouvre la liste.
  //    Sur ordinateur : un panneau qui part de son bouton et y retourne (une animation que l'on
  //    inverse depuis ce qui est affiché). Sur téléphone : une feuille qui monte du bas et se tire. ──
  var appsBtn = document.querySelector('.apps-toggle')
  var gamme = document.getElementById('gamme')
  if (appsBtn && gamme) {
    var opened = false
    var scrim = document.querySelector('.gamme-scrim')
    var phone = matchMedia('(max-width: 560px)')
    // Le panneau est hors de la barre (position fixe) : il se place sous elle, aligné sur son bord droit
    var placeGamme = function () {
      if (!barIn) return
      var r = barIn.getBoundingClientRect()
      gamme.style.top = (r.bottom + 10) + 'px'
      gamme.style.right = Math.max(12, innerWidth - r.right + 8) + 'px'
    }
    addEventListener('scroll', function () { if (opened) placeGamme() }, { passive: true })
    addEventListener('resize', function () { if (opened) placeGamme() })
    var feuille = sheet(gamme, {
      dir: 1,
      scrim: scrim,
      travel: function () { return gamme.offsetHeight + 16 },
      hidden: function () { return gamme.hidden },
      show: function () { gamme.hidden = false; if (scrim) scrim.hidden = false; gamme.scrollTop = 0 },
      hide: function () { gamme.hidden = true; if (scrim) scrim.hidden = true },
      state: function (open) { opened = open; appsBtn.setAttribute('aria-expanded', String(open)) },
    })
    var pop = null
    var OUT = 'translateY(-4px) scale(.97)'
    var popover = function (show) {
      var fresh = gamme.hidden
      if (show) { placeGamme(); gamme.hidden = false }
      if (!gamme.animate) { gamme.hidden = !show; return }
      // On repart de ce qui est affiché : un second appui en cours de route inverse le mouvement
      var cs = getComputedStyle(gamme)
      var from = fresh ? { opacity: 0, transform: OUT } : { opacity: cs.opacity, transform: cs.transform }
      var to = show ? { opacity: 1, transform: 'none' } : { opacity: 0, transform: OUT }
      if (reduced()) { from = { opacity: from.opacity }; to = { opacity: to.opacity } }
      if (pop) { pop.onfinish = null; pop.cancel() }
      pop = gamme.animate([from, to], { duration: show ? 180 : 140, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' })
      pop.onfinish = function () { if (!show) gamme.hidden = true; pop.cancel(); pop = null }
    }
    var openGamme = function (show, fromKeyboard) {
      if (show === opened) return
      if (show && menuSheet && menuSheet.isOpen()) closeMenu()
      if (phone.matches) { if (show) feuille.open(); else feuille.close() }
      else { opened = show; appsBtn.setAttribute('aria-expanded', String(show)); popover(show) }
      if (show && fromKeyboard) { var first = gamme.querySelector('a'); if (first) first.focus() }
    }
    // Passage téléphone ↔ écran large pendant que la liste est ouverte : on la referme sans mouvement
    var onPhone = function () {
      feuille.reset()
      if (pop) { pop.onfinish = null; pop.cancel(); pop = null }
      opened = false
      appsBtn.setAttribute('aria-expanded', 'false')
      gamme.hidden = true
      if (scrim) scrim.hidden = true
      gamme.style.transform = ''
    }
    if (phone.addEventListener) phone.addEventListener('change', onPhone); else if (phone.addListener) phone.addListener(onPhone)
    appsBtn.addEventListener('click', function (e) { e.stopPropagation(); openGamme(!opened, e.detail === 0) })
    gamme.addEventListener('click', function (e) { if (e.target.closest('a')) openGamme(false) })
    document.addEventListener('click', function (e) { if (opened && !gamme.contains(e.target)) openGamme(false) })
    document.addEventListener('keydown', function (e) { if (opened && e.key === 'Escape') { openGamme(false); appsBtn.focus() } })
    all('[data-gamme]').forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); openGamme(true, e.detail === 0) }) })
    // Le menu replié qui s'ouvre referme la liste
    if (burger) burger.addEventListener('click', function () { if (opened) openGamme(false) })
  }

  // ── Décor : les animations en boucle d'une section sortie de l'écran sont mises en pause, et
  //    reprennent quand on y revient. Rien ne tourne pour rien pendant que l'on lit ailleurs. Seules
  //    les boucles sont concernées : une animation d'entrée (fenêtre, question) n'est jamais retenue. ──
  if ('IntersectionObserver' in window && document.body.getAnimations && typeof WeakSet === 'function') {
    var held = new WeakSet()
    var idle = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        e.target.getAnimations({ subtree: true }).forEach(function (a) {
          var t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null
          if (!t || t.iterations !== Infinity) return
          if (e.isIntersecting) { if (held.has(a)) { held.delete(a); a.play() } }
          else if (a.playState === 'running') { held.add(a); a.pause() }
        })
      })
    }, { rootMargin: '160px 0px' })
    all('main > *, body > footer').forEach(function (s) { idle.observe(s) })
  }

  // ── Téléchargements : la carte de l'appareil du visiteur passe en tête, avec « Votre appareil » ──
  var ua = navigator.userAgent
  var ext = /Android/.test(ua) ? 'apk'
    : /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ipa'
    : /Macintosh/.test(ua) ? 'dmg'
    : /Windows/.test(ua) ? 'exe'
    : /Linux|X11/.test(ua) ? 'appimage' : ''
  if (ext) all('.dl-grid').forEach(function (grid) {
    var cards = all('.dl-card', grid)
    var mine = cards.filter(function (c) {
      var href = (c.getAttribute('href') || '').toLowerCase().split(/[?#]/)[0]
      return href.slice(-ext.length - 1) === '.' + ext
    })[0]
    if (!mine) return
    mine.classList.add('mine')
    mine.insertAdjacentHTML('afterbegin', '<em class="dl-mine">Votre appareil</em>')
    grid.classList.add('has-mine')
    grid.insertBefore(mine, grid.firstChild)
    // La cascade d'apparition suit le nouvel ordre
    all('.dl-card', grid).forEach(function (c, k) { c.style.setProperty('--d', k) })
  })
})()

// ── Mascotte : elle le matin et le soir, lui l'après-midi et la nuit. Elle joue des scènes qui s'enchaînent
//    (salut, au travail devant l'ordinateur, danse, téléphone) : chaque scène alterne ses images et a son
//    mouvement (premium.css). Un clic passe à la scène suivante avec un mot dans une bulle ; elle se penche
//    vers le pointeur. Mouvement réduit demandé : image fixe, la scène ne change qu'au clic. ──
;(function () {
  var imgs = Array.prototype.slice.call(document.querySelectorAll('img.mascotte'))
  if (!imgs.length) return
  var h = new Date().getHours()
  var g = (h >= 6 && h < 12) || h >= 18 ? 'f' : 'h'
  // Les images sont servies avec un cache long : elles portent le numéro posé à la construction (premium.mjs)
  var ver = (/\?.*$/.exec(imgs[0].getAttribute('src') || '') || [''])[0]
  var src = function (p) { return 'assets/mascotte/' + g + '-' + p + '.webp' + ver }
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  var hello = h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir'
  var demo = document.querySelector('a[href*="demo"], [data-demo]')
  // Scène : images [nom, durée en ms], durée de la scène, mot dit au clic
  var SCENES = [
    { name: 'salut', frames: [['salut', 2600], ['ok', 1500], ['salut', 2200], ['montre', 1600]], last: 11000, say: demo ? 'Essayez la version démo, sans créer de compte' : 'Découvrez nos dix logiciels' },
    { name: 'ordi', frames: [['ordi1', 3400], ['ordi2', 1500]], last: 12000, say: 'Au travail : tout se suit au même endroit' },
    { name: 'danse', frames: [['danse1', 560], ['danse2', 560]], last: 7000, say: 'Une tâche de moins, ça se fête' },
    { name: 'tel', frames: [['tel1', 3200], ['tel2', 1700]], last: 11000, say: 'Tout se suit aussi depuis le téléphone' },
  ]
  // Images chargées à l'avance scène par scène (la scène en cours et la suivante), une fois la page
  // arrivée : sur une connexion lente, elles ne passent pas devant le texte et les polices. Une image
  // n'est affichée qu'une fois chargée : en attendant, le personnage garde sa pose.
  var ready = {}, waiting = {}
  var load = function (url, then) {
    if (ready[url]) { if (then) then(); return }
    if (then) (waiting[url] = waiting[url] || []).push(then)
    if (ready[url] === false) return
    ready[url] = false
    var im = new Image()
    im.onload = function () {
      ready[url] = true
      var todo = waiting[url] || []
      delete waiting[url]
      todo.forEach(function (f) { f() })
    }
    im.onerror = function () { delete ready[url]; delete waiting[url] }
    im.src = url
  }
  var loaded = document.readyState === 'complete'
  var preload = function (k) {
    if (!loaded) return
    SCENES[k % SCENES.length].frames.forEach(function (f) { load(src(f[0])) })
  }
  imgs.forEach(function (img, n) {
    var scene = 0, frame = 0, started = 0, timer, hide, wanted = ''
    // L'après-midi et la nuit, c'est lui : l'image de la page (elle) est remplacée avant d'être vue
    if (img.getAttribute('src') !== src('salut')) img.src = src('salut')
    // Fondu entre deux images : l'ancienne reste dessous (calque jumeau) le temps que la nouvelle apparaisse
    var ghost = img.cloneNode(false)
    ghost.classList.add('mascotte-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    img.parentNode.insertBefore(ghost, img)
    var show = function (url) {
      wanted = url
      if (img.getAttribute('src') === url) return
      if (!ready[url]) { load(url, function () { if (wanted === url) show(url) }); return }
      if (reduce || !img.animate) { img.src = url; return }
      ghost.src = img.src
      img.src = url
      // Danse : poses très différentes, le fondu reste bref pour ne pas dédoubler le personnage
      var quick = SCENES[scene].name === 'danse'
      ghost.animate([{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }], { duration: quick ? 130 : 380, fill: 'forwards' })
      img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: quick ? 90 : 280, easing: 'ease-out' })
    }
    var bulle = document.createElement('span')
    bulle.className = 'mascotte-bulle'
    img.parentNode.insertBefore(bulle, img.nextSibling)
    var say = function (text) {
      bulle.textContent = text
      var left = img.offsetLeft - 100
      if (left >= 70) {
        // Assez de place à côté du personnage : la bulle se pose à hauteur de sa tête
        bulle.style.left = left + 'px'
        bulle.style.top = Math.max(8, img.offsetTop + img.offsetHeight * 0.08) + 'px'
      } else {
        // Écran étroit, personnage au milieu : la bulle ne doit pas cacher son visage. Elle passe
        // au-dessus de sa tête s'il y a la place, sinon à hauteur de ses jambes
        bulle.style.left = '0px'
        var room = img.parentNode.clientWidth, bw = bulle.offsetWidth, bh = bulle.offsetHeight
        var above = img.offsetTop - bh - 4
        if (above >= 36) {
          bulle.style.left = Math.max(8, Math.min(room - bw - 8, img.offsetLeft + (img.offsetWidth - bw) / 2)) + 'px'
          bulle.style.top = above + 'px'
        } else {
          bulle.style.left = Math.max(8, room - bw - 8) + 'px'
          bulle.style.top = (img.offsetTop + img.offsetHeight * 0.6) + 'px'
        }
      }
      bulle.classList.add('on')
      clearTimeout(hide)
      hide = setTimeout(function () { bulle.classList.remove('on') }, 5200)
    }
    var step = function () {
      var s = SCENES[scene]
      show(src(s.frames[frame][0]))
      if (reduce) return
      timer = setTimeout(function () {
        // Onglet en arrière-plan : la scène attend
        if (document.hidden) { step(); return }
        frame += 1
        if (frame >= s.frames.length) {
          frame = 0
          if (Date.now() - started > s.last) { play(scene + 1); return }
        }
        step()
      }, document.hidden ? 1500 : s.frames[frame][1])
    }
    var play = function (k, talk) {
      clearTimeout(timer)
      SCENES.forEach(function (s) { img.classList.remove('sc-' + s.name); ghost.classList.remove('sc-' + s.name) })
      scene = k % SCENES.length
      frame = 0
      started = Date.now()
      img.classList.add('sc-' + SCENES[scene].name)
      ghost.classList.add('sc-' + SCENES[scene].name)
      if (!reduce && img.animate) img.animate([{ scale: 0.93 }, { scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2, .9, .3, 1.2)' })
      if (talk) say(SCENES[scene].say)
      preload(scene)
      if (!reduce) preload(scene + 1)
      step()
    }
    img.addEventListener('click', function () { play(scene + 1, true) })
    // Le premier personnage salue à l'arrivée ; le second commence au travail, quand on arrive à lui
    var begin = function () {
      play(n === 0 ? 0 : 1)
      if (n === 0) setTimeout(function () { say(hello + ' et bienvenue') }, 1400)
    }
    if (n === 0 || !('IntersectionObserver' in window)) begin()
    else {
      var near = new IntersectionObserver(function (es) {
        if (es.some(function (e) { return e.isIntersecting })) { near.disconnect(); begin() }
      }, { rootMargin: '300px 0px' })
      near.observe(img)
    }
    if (!loaded) addEventListener('load', function () { loaded = true; if (started) { preload(scene); if (!reduce) preload(scene + 1) } })
    if (reduce) return
    addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return
      var r = img.getBoundingClientRect()
      if (r.bottom < 0 || r.top > innerHeight) return
      var dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 600))
      ;[img, ghost].forEach(function (el) {
        el.style.setProperty('--mr', (dx * 3).toFixed(2) + 'deg')
        el.style.setProperty('--mx', (dx * 8).toFixed(1) + 'px')
      })
    }, { passive: true })
  })
})()

// Bandeau cookies (tools/site/legal.mjs) : affiché une fois, mémorisé dans le navigateur. Ces sites ne
// posent aucun traceur ; le bandeau informe et laisse consulter la politique.
;(function () {
  var note = document.getElementById('cookie-note')
  if (!note) return
  var KEY = 'iam.cookies.v1'
  var seen = false
  try { seen = localStorage.getItem(KEY) === 'ok' } catch (e) {}
  if (seen) return
  note.hidden = false
  requestAnimationFrame(function () { note.classList.add('on') })
  var ok = note.querySelector('[data-cookie-ok]')
  if (ok) ok.addEventListener('click', function () {
    try { localStorage.setItem(KEY, 'ok') } catch (e) {}
    note.classList.remove('on')
    setTimeout(function () { note.hidden = true }, 300)
  })
})()

// Contact WhatsApp (bouton flottant posé par premium.mjs, « Commander » des cartes de tarifs) : message
// prérempli au nom du logiciel et de la formule. Sur un site servi par son application, le numéro suit les
// coordonnées de vente réglées dans la console (/api/socle/vendor) ; sinon le numéro inscrit à la construction.
;(function () {
  var links = Array.prototype.slice.call(document.querySelectorAll('[data-wa]'))
  if (!links.length) return
  var btn = document.getElementById('wa-cta')
  var produit = btn ? btn.getAttribute('data-produit') : ''
  var apply = function (base) {
    links.forEach(function (a) {
      var plan = a.getAttribute('data-wa')
      var text = !produit
        ? 'Bonjour, je souhaite des renseignements sur vos solutions.'
        : plan
          ? 'Bonjour, je souhaite commander ' + produit + ', formule ' + plan + '. Pouvez-vous me renseigner ?'
          : 'Bonjour, je suis intéressé(e) par ' + produit + '. Pouvez-vous me renseigner ?'
      a.href = base + '?text=' + encodeURIComponent(text)
    })
  }
  apply(links[0].getAttribute('href').split('?')[0])
  if (btn && btn.hasAttribute('data-coord') && window.fetch) {
    fetch('/api/socle/vendor').then(function (r) { return r.ok ? r.json() : null }).then(function (j) {
      var l = j && j.data && j.data.vendor && j.data.vendor.whatsapp_link
      if (l && /^https:\/\/wa\.me\/\d{8,15}$/.test(l)) apply(l)
    }).catch(function () {})
  }
  // Le bouton flottant arrive après le premier écran (l'accueil a déjà ses propres boutons)
  if (btn) {
    var shown = false
    var check = function () {
      var on = scrollY > innerHeight * 0.5
      if (on !== shown) { shown = on; btn.classList.toggle('on', on) }
    }
    addEventListener('scroll', check, { passive: true })
    check()
  }
})()
