#!/usr/bin/env python3
"""Assemble subway_surfers.html : jeu original + Gaming Tools intégré."""
import re, io, os

ROOT = os.path.dirname(os.path.abspath(__file__))

def read(p):
    with io.open(p, encoding='utf-8') as f:
        return f.read()

# ---------------------------------------------------------------- CSS scoping
def scope_css(css, prefix):
    """Préfixe `prefix` devant les sélecteurs commençant par une classe/mot.
    Les @keyframes et sélecteurs déjà id-és sont copiés tels quels."""
    out = []
    i, n = 0, len(css)
    while i < n:
        # commentaires
        if css.startswith('/*', i):
            j = css.find('*/', i + 2)
            j = n if j < 0 else j + 2
            out.append(css[i:j]); i = j; continue
        ws = re.match(r'\s+', css[i:])
        if ws:
            out.append(ws.group(0)); i += len(ws.group(0)); continue
        if css.startswith('@', i):
            # at-rule : on copie jusqu'à '{' puis son bloc entier
            b = css.find('{', i)
            if b < 0:
                out.append(css[i:]); break
            # at-rule sans bloc (ex: @import) se termine par ';'
            semi = css.find(';', i)
            if semi >= 0 and semi < b:
                out.append(css[i:semi + 1]); i = semi + 1; continue
            depth, j = 0, b
            while j < n:
                if css[j] == '{': depth += 1
                elif css[j] == '}':
                    depth -= 1
                    if depth == 0:
                        j += 1; break
                j += 1
            out.append(css[i:j]); i = j; continue
        # règle normale : sélecteur jusqu'à '{'
        b = css.find('{', i)
        if b < 0:
            out.append(css[i:]); break
        sel = css[i:b]
        parts = [p.strip() for p in sel.split(',')]
        scoped = []
        for p in parts:
            if p.startswith('#') or p.startswith('*') or p.startswith(':') or not p:
                scoped.append(p)
            else:
                scoped.append(prefix + ' ' + p)
        out.append(',\n'.join(scoped) + ' ' + css[b:b + 1])
        # corps de règle (pas de nested brace dans nos fichiers sauf @media — géré au-dessus)
        depth, j = 1, b + 1
        while j < n and depth > 0:
            if css[j] == '{': depth += 1
            elif css[j] == '}': depth -= 1
            j += 1
        out.append(css[b + 1:j])
        i = j
    return ''.join(out)

# ---------------------------------------------------------------- lecture
original = read(os.path.join(ROOT, 'uploads', 'subway_surfers.html'))
panel_css = read(os.path.join(ROOT, 'src', 'panel.css'))
timer_css = read(os.path.join(ROOT, 'timer_style.css'))
fps_css = read(os.path.join(ROOT, 'fps_style.css'))
kp_css = read(os.path.join(ROOT, 'kp_style.css'))
panel_html = read(os.path.join(ROOT, 'src', 'panel.html'))
core_js = read(os.path.join(ROOT, 'src', 'core.js'))
volume_js = read(os.path.join(ROOT, 'uploads', 'volumeInjected.txt'))
popup_js = read(os.path.join(ROOT, 'uploads', 'popup.txt'))

# applySave100 en verbatim (fonction autonome, sans API chrome)
a = popup_js.find('function applySave100')
b = popup_js.find('function doCleanData')
assert a > 0 and b > a, 'extraction applySave100 impossible'
save100_js = popup_js[a:b].replace('\r\n', '\n')
# le chemin de sauvegarde contient un guid propre à l'environnement :
# on le remplace par la variable découverte au runtime (core.js → discoverCloudPath)
HARDCODED_PATH = '"/idbfs/5bc32e1a17c4bdfdd5da57ab99ff0a2c/Save/cloud"'
assert HARDCODED_PATH in save100_js, 'chemin sauvegarde introuvable dans applySave100'
save100_js = save100_js.replace(
    HARDCODED_PATH,
    '(window.__gtCloudPath || "/idbfs/5bc32e1a17c4bdfdd5da57ab99ff0a2c/Save/cloud")'
)

# ---------------------------------------------------------------- découpage du HTML original
head_end = original.find('</head>')
assert head_end > 0
head = original[:head_end]
body_start = original.find('<body>')
assert body_start > 0
# on garde uniquement le chargement du jeu (master-loader), on retire l'ancien script ZQSD
loader_tag = '<script src="master-loader.js"></script>'
loader_pos = original.find(loader_tag, body_start)
assert loader_pos > 0
body_open = original[body_start:body_start + len('<body>')]  # '<body>'

# ---------------------------------------------------------------- CSS overlays scopé
css_blocks = [
    '<style>',
    '/* ===== Gaming Tools — styles du panneau ===== */',
    panel_css,
    '/* ===== Gaming Tools — styles des overlays (timer / FPS / touches) ===== */',
    scope_css(timer_css, '#speedrun-timer-overlay'),
    scope_css(fps_css, '#fps-monitor-overlay'),
    scope_css(kp_css, '#key-display-overlay'),
    '</style>',
]
injected_css = '\n'.join(css_blocks) + '\n'

# ---------------------------------------------------------------- scripts
# Contrôle de vitesse : DOIT tourner avant master-loader.js (chargement Unity)
speed_js = '''/* ===== Gaming Tools — vitesse du jeu (avant le chargement Unity) ===== */
(function () {
    var f = 1;
    try { f = parseFloat(JSON.parse(localStorage.getItem('gt_settings_v1') || '{}').gameSpeed) || 1; } catch (e) {}
    var origNow = performance.now.bind(performance);
    var origRaf = window.requestAnimationFrame.bind(window);
    window.__gtSpeed = { factor: f, origNow: origNow };
    performance.now = function () {
        var f = window.__gtSpeed.factor;
        return f === 1 ? origNow() : origNow() * f;
    };
    window.requestAnimationFrame = function (cb) {
        return origRaf(function (t) {
            return cb(window.__gtSpeed.factor === 1 ? t : t * window.__gtSpeed.factor);
        });
    };
})();'''

scripts = '\n'.join([
    '<!-- ===== Gaming Tools Suite — volume injecté ===== -->',
    '<script>',
    volume_js.replace('\r\n', '\n'),
    '</script>',
    '<!-- ===== Gaming Tools Suite — logique intégrée ===== -->',
    '<script>',
    core_js,
    '</script>',
    '<!-- ===== Gaming Tools Suite — Unlock All (sauvegarde jeu) ===== -->',
    '<script>',
    save100_js,
    '</script>',
])

# ---------------------------------------------------------------- assemblage
out = io.StringIO()
out.write(head)
out.write('\n')
out.write(injected_css)
out.write('</head>\n')
out.write(body_open)
out.write('\n')
out.write('    <!-- ===== Gaming Tools — vitesse du jeu (avant Unity) ===== -->\n')
out.write('    <script>\n' + speed_js + '\n    </script>\n')
out.write('    ' + loader_tag + '\n')
    # ancien support ZQSD remplacé par la version intégrée (configurable)
out.write('\n')
out.write(panel_html)
out.write('\n')
out.write(scripts)
out.write('\n</body>\n</html>\n')

result = out.getvalue()

# validations finales
assert result.count('__gtSpeed') >= 3, 'script de vitesse absent'
assert result.index('window.__gtSpeed') < result.index(loader_tag), 'script de vitesse après Unity'
assert '(window.__gtCloudPath || "/idbfs/' in result, 'chemin dynamique absent de applySave100'
assert 'gameSpeed' in result, 'réglage vitesse absent'
assert result.count('id="gt-gameSpeed"') == 1, 'slider vitesse dupliqué'

dest = os.path.join(ROOT, 'subway_surfers.html')
with io.open(dest, 'w', encoding='utf-8', newline='\n') as f:
    f.write(result)
print('écrit :', dest, len(result), 'octets')
