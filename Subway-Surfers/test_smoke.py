import sys
from playwright.sync_api import sync_playwright

URL = 'file:///home/user/subway_surfers.html'
errors, network_fails = [], []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1280, 'height': 800})

    INHERITED = ('Event', 'FileUtil', 'OnlineSettings', 'Kiloo')  # erreurs propres au jeu sous file://
    def on_pageerror(exc):
        s = str(exc)
        if not any(k in s for k in INHERITED):
            errors.append(s)
    page.on('pageerror', on_pageerror)
    def on_console(msg):
        if msg.type == 'error':
            t = msg.text
            if 'Failed to load resource' in t or 'net::' in t or 'ERR_' in t:
                network_fails.append(t[:160])
            elif any(k in t for k in INHERITED):
                pass
            else:
                errors.append('[console] ' + t[:300])
    page.on('console', on_console)

    page.goto(URL, wait_until='domcontentloaded')
    page.wait_for_timeout(1500)

    results = []
    def poll(fn, timeout=4000, interval=150):
        import time
        end = time.time() + timeout / 1000
        while time.time() < end:
            try:
                v = fn()
                if v:
                    return v
            except Exception:
                pass
            page.wait_for_timeout(interval)
        return None

    def check(name, ok, extra=''):
        results.append((name, ok))
        print(('  OK  ' if ok else ' FAIL '), name, ('— ' + str(extra)) if extra else '')

    # --- éléments de base ---
    check('panel présent', page.locator('#gt-panel').count() == 1)
    check('launcher présent', page.locator('#gt-launcher').count() == 1)
    check('volume injecté (channel)', page.evaluate('window.GAMING_TOOLS_VOLUME_CHANNEL === true'))
    check('handler ZQSD actif', page.evaluate('typeof window.wasdZqsdHandler === "function"'))
    check('overlays créés', page.evaluate('''() => !!document.getElementById('speedrun-timer-overlay')
        && !!document.getElementById('fps-monitor-overlay')
        && !!document.getElementById('key-display-overlay')'''))

    # --- ouverture + navigation ---
    page.click('#gt-launcher')
    page.wait_for_timeout(400)
    check('panneau ouvert', page.evaluate("document.getElementById('gt-panel').classList.contains('open')"))
    for tab in ['gt-gametools', 'gt-rankings', 'gt-style', 'gt-media', 'gt-dashboard']:
        page.click(f'.gt-nav-item[data-target="{tab}"]')
        page.wait_for_timeout(100)
        check(f'onglet {tab}', page.evaluate(f"document.getElementById('{tab}').classList.contains('active')"))

    # --- activation des 3 overlays via les switches ---
    for sw in ['gt-toggleTimerSwitch', 'gt-toggleFpsSwitch', 'gt-toggleKeypressSwitch']:
        page.click(f'label:has(#{sw})')
        page.wait_for_timeout(150)
        assert page.evaluate(f"document.getElementById('{sw}').checked"), sw + ' devrait être coché'
    check('timer visible', page.evaluate("getComputedStyle(document.getElementById('speedrun-timer-overlay')).display") != 'none')
    check('FPS visible', page.evaluate("getComputedStyle(document.getElementById('fps-monitor-overlay')).display") == 'flex')
    check('touches visibles', page.evaluate("getComputedStyle(document.getElementById('key-display-overlay')).display") != 'none')

    # --- fermeture du panneau puis tests clavier (contexte jeu) ---
    page.keyboard.press('Escape')
    page.wait_for_timeout(350)
    check('Échap ferme le panneau', page.evaluate("!document.getElementById('gt-panel').classList.contains('open')"))
    page.evaluate("document.activeElement && document.activeElement.blur()")

    # chrono : Ctrl démarre / met en pause / arrête
    page.keyboard.down('Control')
    page.wait_for_timeout(120)
    state1 = page.evaluate("document.getElementById('timer-display').className")
    page.keyboard.up('Control')
    def chrono_txt():
        t = page.evaluate("document.querySelector('#timer-display .time-main').textContent")
        return t if t and t != '0' else None  # '0' = pas encore une seconde écoulée
    txt = poll(chrono_txt, timeout=25000)
    check('Ctrl démarre le chrono', state1 == 'timer-running', state1)
    check('chrono affiche du temps', txt is not None, txt)

    page.keyboard.down('Control'); page.keyboard.up('Control')
    page.wait_for_timeout(150)
    state2 = page.evaluate("document.getElementById('timer-display').className")
    check('Ctrl met en pause', state2 == 'timer-paused', state2)

    page.keyboard.down('Control'); page.keyboard.up('Control')
    page.wait_for_timeout(250)
    state3 = page.evaluate("document.getElementById('timer-display').className")
    check('Ctrl arrête le chrono', state3 == 'timer-stopped', state3)

    # FPS boucle
    page.wait_for_timeout(600)
    fps_val = page.evaluate("document.querySelector('#fps-monitor-overlay .fps-value').textContent")
    check('FPS valeur numérique', fps_val.isdigit(), fps_val)

    # touches : ArrowUp surligné
    page.keyboard.down('ArrowUp')
    page.wait_for_timeout(150)
    active_key = page.evaluate("!!document.querySelector('#key-display-overlay .key.active')")
    page.keyboard.up('ArrowUp')
    check('touche surlignée (ArrowUp)', active_key)

    # ZQSD : Z → ArrowUp synthétique
    zqsd_ok = page.evaluate('''() => new Promise(resolve => {
        let seen = false;
        const h = (e) => { if (e.key === 'ArrowUp' && e.isTrusted === false) seen = true; };
        window.addEventListener('keydown', h);
        document.dispatchEvent(new KeyboardEvent('keydown', {key:'z', code:'KeyZ', bubbles:true}));
        setTimeout(() => { window.removeEventListener('keydown', h); resolve(seen); }, 150);
    })''')
    check('ZQSD: Z → ArrowUp synthétique', zqsd_ok)

    # persistance
    page.wait_for_timeout(400)
    stored = page.evaluate("JSON.parse(localStorage.getItem('gt_settings_v1') || '{}')")
    check('settings sauvegardés', bool(stored))
    check('timer.visible persisté', stored.get('timer', {}).get('visible') is True, stored.get('timer', {}).get('visible'))
    check('fps.visible persisté', stored.get('fps', {}).get('visible') is True)
    check('keys.visible persisté', stored.get('keys', {}).get('visible') is True)

    # --- raccourci Ctrl+Shift+G ---
    page.keyboard.down('Control'); page.keyboard.down('Shift')
    page.keyboard.press('KeyG')
    page.keyboard.up('Shift'); page.keyboard.up('Control')
    page.wait_for_timeout(350)
    check('Ctrl+Shift+G rouvre le panneau', page.evaluate("document.getElementById('gt-panel').classList.contains('open')"))

    # --- volume ---
    page.evaluate("""() => {
        const sl = document.getElementById('gt-volumeSlider');
        sl.value = 42; sl.dispatchEvent(new Event('input', {bubbles:true}));
    }""")
    def vol_ok():
        s = page.evaluate("JSON.parse(localStorage.getItem('gt_settings_v1') || '{}')")
        return s if abs(s.get('volume', 0) - 0.42) < 0.01 else None
    stored2 = poll(vol_ok)
    check('volume persisté (42%)', stored2 is not None, (stored2 or {}).get('volume'))

    # --- classements ---
    page.click('.gt-nav-item[data-target="gt-rankings"]')
    page.fill('#gt-timeInput', '1h 13m 45s')
    page.wait_for_timeout(150)
    rank_txt = page.text_content('#gt-rankResult') or ''
    check('calculateur de rang (1h 13m 45s)', 'Rang' in rank_txt, rank_txt)
    page.fill('#gt-timeInput', '1:13:45')
    page.wait_for_timeout(150)
    rank2 = page.text_content('#gt-rankResult') or ''
    check('format 1:13:45', 'Rang' in rank2, rank2)
    page.fill('#gt-timeInput', '47m')
    page.wait_for_timeout(150)
    rank3 = page.text_content('#gt-rankResult') or ''
    check('format 47m', 'Champion' in rank3, rank3)

    # --- style : layout & thème ---
    page.click('.gt-nav-item[data-target="gt-style"]')
    page.click('.gt-layout-btn[data-layout="wasd"]')
    page.click('.gt-theme-btn[data-theme="retro"]')
    page.wait_for_timeout(400)
    stored3 = page.evaluate("JSON.parse(localStorage.getItem('gt_settings_v1'))")
    check('layout WASD persisté', stored3.get('keys', {}).get('layout') == 'wasd', stored3.get('keys', {}).get('layout'))
    check('thème rétro persisté', stored3.get('keys', {}).get('theme') == 'retro', stored3.get('keys', {}).get('theme'))
    check('classe thème appliquée', page.evaluate("document.getElementById('key-display-overlay').dataset.theme") == 'retro')

    # --- customisation avancée live ---
    page.evaluate("""() => {
        const el = document.getElementById('gt-timer-bg-color');
        el.value = '#123456'; el.dispatchEvent(new Event('input', {bubbles:true}));
    }""")
    page.wait_for_timeout(300)
    timer_bg = page.evaluate("document.getElementById('speedrun-timer-overlay').style.backgroundColor")
    check('customisation timer appliquée', ('18, 52, 86' in timer_bg) or ('123456' in timer_bg), timer_bg)

    # --- bouton REC ---
    rec_label = page.text_content('#gt-recBtnLabel') or ''
    check('bouton REC présent', 'enregistrement' in rec_label, rec_label)

    # --- adblock ---
    page.click('.gt-nav-item[data-target="gt-dashboard"]')
    page.click('label:has(#gt-adblockSwitch)')
    page.wait_for_timeout(300)
    assert page.evaluate("document.getElementById('gt-adblockSwitch').checked")
    check('adblock CSS injecté', page.evaluate("!!document.getElementById('gt-adblock-style')"))
    page.click('label:has(#gt-adblockSwitch)')
    page.wait_for_timeout(200)
    assert not page.evaluate("document.getElementById('gt-adblockSwitch').checked")
    check('adblock désactivable', page.evaluate("!document.getElementById('gt-adblock-style')"))

    # --- titre du panneau / branding ---
    check('badge raccourci affiché', page.locator('.gt-hotkey-badge').count() == 1)

    # ==================== VITESSE DU JEU ====================
    page.click('.gt-nav-item[data-target="gt-gametools"]')
    page.wait_for_timeout(300)
    page.evaluate("""() => {
        const sl = document.getElementById('gt-gameSpeed');
        sl.value = '3';
        sl.dispatchEvent(new Event('input', {bubbles: true}));
    }""")
    page.wait_for_timeout(150)
    f = page.evaluate("window.__gtSpeed && window.__gtSpeed.factor")
    check('vitesse jeu ×3 (facteur)', f == 3, f)
    # mesure dans UNE seule fenêtre in-page (Date.now non scalé = référence)
    m = page.evaluate("""() => new Promise(res => {
        const t0 = performance.now(), o0 = window.__gtSpeed.origNow(), w0 = Date.now();
        setTimeout(() => res({
            scaled: performance.now() - t0,
            real: window.__gtSpeed.origNow() - o0,
            wall: Date.now() - w0
        }), 300);
    })""")
    wall = max(m['wall'], 1)
    check('performance.now accéléré (×3)', abs(m['scaled'] - wall * 3) <= wall * 0.5 + 120,
          f"{m['scaled']:.0f}ms vs {wall * 3:.0f} attendu (réel {wall}ms)")
    check('origNow en temps réel (chrono/FPS)', abs(m['real'] - wall) <= wall * 0.3 + 80,
          f"{m['real']:.0f}ms vs {wall:.0f} réels")
    gs = page.evaluate("JSON.parse(localStorage.getItem('gt_settings_v1')).gameSpeed")
    check('gameSpeed persisté (3)', gs == 3, gs)
    lbl = page.text_content('#gt-gameSpeedValue') or ''
    check('affichage valeur vitesse', lbl.strip() == '3×', lbl)
    # retour à 1× avant la suite
    page.evaluate("""() => {
        const sl = document.getElementById('gt-gameSpeed');
        sl.value = '1';
        sl.dispatchEvent(new Event('input', {bubbles: true}));
    }""")
    page.wait_for_timeout(150)
    check('retour vitesse 1×', page.evaluate("window.__gtSpeed.factor") == 1)

    # ==================== UNLOCK ALL (file://) ====================
    CLOUD_SCAN = """() => new Promise(res => {
        let done = false;
        const finish = v => { if (!done) { done = true; res(v); } };
        try {
            const req = indexedDB.open('/idbfs');
            req.onsuccess = () => {
                const db = req.result;
                try {
                    if (!db.objectStoreNames.contains('FILE_DATA')) { db.close(); finish(null); return; }
                    const tx = db.transaction('FILE_DATA', 'readonly');
                    const cr = tx.objectStore('FILE_DATA').openCursor();
                    let best = null;
                    cr.onsuccess = () => {
                        const c = cr.result;
                        if (!c) { db.close(); finish(best); return; }
                        if (typeof c.key === 'string' && c.key.endsWith('/Save/cloud')) {
                            const ts = c.value && c.value.timestamp ? new Date(c.value.timestamp).getTime() : 0;
                            if (!best || ts >= best.ts) {
                                const v = c.value && c.value.contents;
                                best = { key: c.key, ts: ts,
                                         contents: v ? Array.from(v instanceof ArrayBuffer ? new Uint8Array(v) : v) : [] };
                            }
                        }
                        c.continue();
                    };
                    cr.onerror = () => { db.close(); finish(null); };
                } catch (e) { finish(null); }
            };
            req.onerror = () => finish(null);
        } catch (e) { finish(null); }
        setTimeout(() => finish(null), 4000);
    })"""
    cloud = poll(lambda: page.evaluate(CLOUD_SCAN), timeout=90000, interval=1000)
    check('sauvegarde du jeu détectée', bool(cloud), (cloud or {}).get('key'))

    # blob attendu (extrait de popup.txt)
    import re as _re
    pj = open('uploads/popup.txt', encoding='utf-8', errors='replace').read()
    i0 = pj.index('function applySave100'); i1 = pj.index('function doCleanData')
    m = _re.search(r'new Uint8Array\(\[(.*?)\]\)', pj[i0:i1], _re.S)
    expected = [int(x) for x in m.group(1).replace('\n', ' ').split(',') if x.strip()]
    print(f'   (blob unlock : {len(expected)} octets)')

    nav_err = ''
    try:
        with page.expect_navigation(timeout=60000):
            page.click('#gt-save100')
        nav_ok = True
    except Exception as e:
        nav_ok = False
        nav_err = str(e)[:200]
    check('unlock → rechargement de la page', nav_ok, nav_err)
    if nav_ok:
        page.wait_for_timeout(2500)
        got = page.evaluate(CLOUD_SCAN)
        if isinstance(got, dict) and isinstance(got.get('contents'), list):
            same = got['contents'] == expected
            check('unlock injecté (contenu identique)', same,
                  f"{len(got['contents'])} vs {len(expected)} octets" + ('' if same else ' — diff'))
        else:
            check('unlock injecté (contenu identique)', False, str(got)[:80])

    browser.close()

print()
fails = [r for r in results if not r[1]]
print(f'RÉSULTAT : {len(results) - len(fails)}/{len(results)} tests OK')
if errors:
    print('\nERREURS JS :')
    for e in errors[:15]:
        print('  -', e[:400])
if network_fails:
    print(f'\n{len(network_fails)} erreurs réseau (CDN/jeu — non bloquantes) :')
    for e in network_fails[:3]:
        print('  -', e)
sys.exit(1 if (fails or errors) else 0)
