/* ============================================================================
   GAMING TOOLS SUITE — Intégration in-page de l'extension
   Port des scripts content.js / popup.js / background.js / volumeInjected.js
   sans aucune API chrome.* : tout vit dans la page (localStorage).
   ============================================================================ */
'use strict';
(function () {

    /* ========================== OUTILS DE BASE ========================== */
    const $ = (sel, root) => (root || document).querySelector(sel);
    const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
    const clone = (o) => JSON.parse(JSON.stringify(o));

    /* ============================ TOAST ============================ */
    const toastEl = $('#gt-toast');
    let toastTimer = null;
    function toast(msg, ok) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.classList.toggle('gt-ok', ok !== false);
        toastEl.classList.toggle('gt-err', ok === false);
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
    }

    /* ============================ STORE ============================ */
    const GT_KEY = 'gt_settings_v1';
    const DEFAULTS = {
        seen: false,
        hotkey: 'Control',
        tab: 'dashboard',
        timer: {
            visible: false, position: null, size: null,
            colors: { stopped: '#FFFFFF', running: '#FFFFFF', paused: '#FFFFFF' }
        },
        fps: { visible: false, position: null, size: null },
        keys: { visible: false, size: 1, layout: 'arrows', theme: 'default', position: null },
        zqsd: { active: true, keys: { up: 'Z', left: 'Q', down: 'S', right: 'D' } },
        volume: 1,
        gameSpeed: 1,
        adblock: { active: false, session: 0, total: 0 },
        resolution: { active: false, mode: '608x1080', blackBars: true, barsColor: '#000000' },
        triple: { active: false, key: 'KeyF' },
        style: null,
        backgrounds: { timer: null, fps: null, keys: null, keysActive: null },
        bestTime: null,
        soundcloudUrl: 'https://soundcloud.com/bdwx/sets/u7j3r9nbxpeu'
    };

    function deepMerge(base, ext) {
        if (!ext || typeof ext !== 'object') return base;
        for (const k of Object.keys(ext)) {
            const bv = base[k], ev = ext[k];
            if (ev && typeof ev === 'object' && !Array.isArray(ev) && bv && typeof bv === 'object' && !Array.isArray(bv)) {
                deepMerge(bv, ev);
            } else if (ev !== undefined) {
                base[k] = ev;
            }
        }
        return base;
    }
    function loadSettings() {
        try {
            const raw = localStorage.getItem(GT_KEY);
            if (!raw) return clone(DEFAULTS);
            return deepMerge(clone(DEFAULTS), JSON.parse(raw));
        } catch (e) { return clone(DEFAULTS); }
    }
    let S = loadSettings();

    /* Temps RÉEL pour nos mesures (chrono/FPS) : le script précoce de vitesse
       mis à l'échelle performance.now() pour le jeu — nos compteurs doivent
       rester en temps réel via l'original enregistré. */
    const gtNow = (window.__gtSpeed && window.__gtSpeed.origNow) || (() => performance.now());
    let saveQueued = null, quotaWarned = false;
    function save() {
        clearTimeout(saveQueued);
        saveQueued = setTimeout(() => {
            try { localStorage.setItem(GT_KEY, JSON.stringify(S)); }
            catch (e) {
                if (!quotaWarned) { quotaWarned = true; toast('Stockage plein : réduisez la taille des images de fond.', false); }
            }
        }, 120);
    }

    /* Ignore les raccourcis quand on tape dans le panneau ouvert */
    function inUI(e) {
        const t = e.target;
        if (!t) return false;
        if (t.closest && t.closest('#gt-panel')) return panelIsOpen();
        if (t.closest && t.closest('#gt-launcher')) return true;
        const tag = (t.tagName || '').toUpperCase();
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
    }
    function panelIsOpen() { return panel.classList.contains('open'); }


    /* ============================ PANNEAU ============================ */
    const panel = $('#gt-panel'), backdrop = $('#gt-backdrop');
    function openPanel(tab) {
        if (tab) switchTab(tab);
        panel.classList.add('open');
        backdrop.classList.add('open');
    }
    function closePanel() {
        panel.classList.remove('open');
        backdrop.classList.remove('open');
    }
    function togglePanel() { panel.classList.contains('open') ? closePanel() : openPanel(); }
    function switchTab(id) {
        $$('.gt-nav-item', panel).forEach(n => n.classList.toggle('active', n.dataset.target === id));
        $$('.gt-view', panel).forEach(v => v.classList.toggle('active', v.id === id));
        S.tab = id.replace(/^gt-/, '');
        save();
    }
    $('#gt-launcher').addEventListener('click', togglePanel);
    $('#gt-closePanel').addEventListener('click', closePanel);
    backdrop.addEventListener('click', closePanel);
    $$('.gt-nav-item', panel).forEach(n => n.addEventListener('click', () => switchTab(n.dataset.target)));

    /* Raccourci clavier du panneau : Ctrl+Shift+G, fermeture Échap */
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && panel.classList.contains('open')) {
            e.stopPropagation();
            e.stopImmediatePropagation();
            closePanel();
            return;
        }
        if ((e.key === 'G' || e.key === 'g') && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            togglePanel();
        }
    }, true);

    /* Empêche les touches du jeu d'atteindre Unity quand on tape dans le panneau */
    panel.addEventListener('keydown', (e) => {
        const tag = (e.target.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) e.stopPropagation();
    }, false);

    /* ================= DRAG / RESIZE GÉNÉRIQUES ================= */
    function throttled(fn, ms) {
        let t = null;
        return {
            trigger() { if (t !== null) return; t = setTimeout(() => { t = null; fn(); }, ms); },
            flush() { if (t !== null) { clearTimeout(t); t = null; } fn(); }
        };
    }
    function makeDraggable(el, opts) {
        opts = opts || {};
        const onChange = opts.onChange || function () {};
        const inv = throttled(onChange, 180);
        el.addEventListener('mousedown', (e) => {
            if (e.target.classList.contains('resize-handle') || e.target.classList.contains('key-resize-handle')) return;
            e.preventDefault();
            let lastX = e.clientX, lastY = e.clientY;
            const move = (ev) => {
                ev.preventDefault();
                const dx = lastX - ev.clientX, dy = lastY - ev.clientY;
                lastX = ev.clientX; lastY = ev.clientY;
                const nl = Math.max(0, Math.min((el.offsetLeft || 0) - dx, window.innerWidth - el.offsetWidth));
                const nt = Math.max(0, Math.min((el.offsetTop || 0) - dy, window.innerHeight - el.offsetHeight));
                el.style.left = nl + 'px';
                el.style.top = nt + 'px';
                el.style.right = 'auto';
                el.style.bottom = 'auto';
                inv.trigger();
            };
            const up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                inv.flush();
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        });
    }
    function makeResizable(el, cfg) {
        cfg = cfg || {};
        const minW = cfg.minW || 100, maxW = cfg.maxW || 4000;
        const minH = cfg.minH || 40, maxH = cfg.maxH || 2000;
        const onResize = cfg.onResize || function () {};
        const onDone = cfg.onDone || function () {};
        const indicator = el.querySelector('.size-indicator');
        $$('.resize-handle', el).forEach(h => h.addEventListener('mousedown', (e) => {
            e.preventDefault(); e.stopPropagation();
            const dir = e.target.dataset.direction;
            const rect = el.getBoundingClientRect();
            const startX = e.clientX, startY = e.clientY;
            const w0 = rect.width, h0 = rect.height, l0 = rect.left, t0 = rect.top;
            let active = true;
            el.classList.add('resizing');
            const move = (ev) => {
                if (!active) return;
                ev.preventDefault();
                const dx = ev.clientX - startX, dy = ev.clientY - startY;
                let w = w0, h = h0, l = l0, t = t0;
                if (dir.includes('e')) w = Math.max(minW, Math.min(maxW, w0 + dx));
                if (dir.includes('w')) { w = Math.max(minW, Math.min(maxW, w0 - dx)); l = l0 + (w0 - w); }
                if (dir.includes('s')) h = Math.max(minH, Math.min(maxH, h0 + dy));
                if (dir.includes('n')) { h = Math.max(minH, Math.min(maxH, h0 - dy)); t = t0 + (h0 - h); }
                el.style.width = w + 'px'; el.style.height = h + 'px';
                el.style.left = l + 'px'; el.style.top = t + 'px';
                el.style.right = 'auto'; el.style.bottom = 'auto';
                onResize(w, h);
                if (indicator) { indicator.textContent = Math.round(w) + 'px × ' + Math.round(h) + 'px'; indicator.style.opacity = '1'; }
            };
            const up = () => {
                if (!active) return;
                active = false;
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                el.classList.remove('resizing');
                if (indicator) indicator.style.opacity = '0';
                onDone();
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        }));
    }

    /* ============================ TIMER ============================ */
    let timerOverlay = null, timerDisplayEl = null, timerMainEl = null, timerDecimalsEl = null;
    let timerState = 'stopped', startTime = null, currentTime = 0, timerInterval = null;
    let timerVisible = false, lastMain = '', lastDec = '';
    let timerColors = clone(DEFAULTS.timer.colors);

    const rankTiers = [
        { name: 'Interstellar', minTime: 90 * 60 * 1000 },
        { name: 'Suprême', minTime: 73 * 60 * 1000 },
        { name: 'Grand Champion', minTime: 55 * 60 * 1000 },
        { name: 'Champion', minTime: 47 * 60 * 1000 },
        { name: 'Grand Master', minTime: 41 * 60 * 1000 },
        { name: 'Master +', minTime: 35 * 60 * 1000 },
        { name: 'Master', minTime: 28 * 60 * 1000 },
        { name: 'Élite', minTime: (23 * 60 * 1000) + 1000 },
        { name: 'Diamant 3', minTime: 23 * 60 * 1000 },
        { name: 'Diamant 2', minTime: 19 * 60 * 1000 },
        { name: 'Diamant 1', minTime: (15 * 60 * 1000) + 1000 },
        { name: 'Platine 3', minTime: 15 * 60 * 1000 },
        { name: 'Platine 2', minTime: 12 * 60 * 1000 },
        { name: 'Platine 1', minTime: (9 * 60 * 1000) + 1000 },
        { name: 'Gold 3', minTime: 9 * 60 * 1000 },
        { name: 'Gold 2', minTime: 7 * 60 * 1000 },
        { name: 'Gold 1', minTime: 5 * 60 * 1000 },
        { name: 'Argent 3', minTime: 4 * 60 * 1000 },
        { name: 'Argent 2', minTime: 3 * 60 * 1000 },
        { name: 'Argent 1', minTime: 2 * 60 * 1000 },
        { name: 'Bronze 3', minTime: 90 * 1000 },
        { name: 'Bronze 2', minTime: 60 * 1000 },
        { name: 'Bronze 1', minTime: 30 * 1000 },
        { name: 'Unranked', minTime: 0 }
    ].sort((a, b) => b.minTime - a.minTime);

    function rankOf(ms) { return rankTiers.find(r => ms >= r.minTime) || rankTiers[rankTiers.length - 1]; }

    function formatTime(ms) {
        const totalSeconds = Math.floor(ms / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        const centis = Math.floor((ms % 1000) / 10);
        const dec = String(centis).padStart(2, '0');
        const main = hours > 0
            ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
            : minutes > 0
                ? `${minutes}:${String(seconds).padStart(2, '0')}`
                : `${seconds}`;
        return { main, dec };
    }

    function setTimerText(main, dec) {
        if (!timerMainEl || !timerDecimalsEl) return;
        if (lastMain !== main) { timerMainEl.textContent = main; lastMain = main; }
        if (lastDec !== dec) { timerDecimalsEl.textContent = dec; lastDec = dec; }
    }

    function applyTimerColor() {
        if (!timerDisplayEl) return;
        const c = timerState === 'running' ? timerColors.running : timerState === 'paused' ? timerColors.paused : timerColors.stopped;
        timerDisplayEl.style.color = c;
    }

    function updateRankDisplay(time) {
        if (!timerOverlay) return;
        let rd = timerOverlay.querySelector('#gt-rank-display');
        if (!rd) {
            rd = document.createElement('div');
            rd.id = 'gt-rank-display';
            Object.assign(rd.style, {
                color: '#fff', fontSize: '15px', fontWeight: 'bold', position: 'absolute',
                top: '-20px', left: '0px', textShadow: '1px 1px 2px rgba(0,0,0,0.7)', zIndex: '1'
            });
            const tc = timerOverlay.querySelector('#timer-content');
            if (tc) tc.insertBefore(rd, tc.firstChild);
        }
        const r = rankOf(time);
        rd.textContent = r && r.name !== 'Unranked' ? '🏅 ' + r.name : '';
    }

    function updateTimer() {
        if (!timerOverlay || !timerVisible || timerState !== 'running') return;
        currentTime = gtNow() - startTime;
        updateRankDisplay(currentTime);
        const { main, dec } = formatTime(currentTime);
        setTimerText(main, '.' + dec);
    }

    function updateFontSize(width, height) {
        if (!timerDisplayEl) return;
        const scale = Math.min(width / 225, height / 50);
        const fs = Math.max(18, Math.min(120, 43 * scale)) * ((S.style && S.style.timer && S.style.timer.fontScale) || 1);
        timerDisplayEl.style.fontSize = fs + 'px';
        timerDisplayEl.style.letterSpacing = '0px';
        timerDisplayEl.style.lineHeight = '1';
        timerDisplayEl.style.padding = '8px 12px';
        timerDisplayEl.style.textAlign = 'right';
        if (timerDecimalsEl) timerDecimalsEl.style.fontSize = '0.7em';
    }

    function recordBestTime(finalMs) {
        if (!finalMs || finalMs < 5000) return;
        if (S.bestTime && finalMs >= S.bestTime) return;
        S.bestTime = Math.round(finalMs);
        save();
        refreshBestRecord();
        const { main, dec } = formatTime(finalMs);
        toast('🏆 Nouveau record : ' + main + '.' + dec + ' (' + rankOf(finalMs).name + ')');
    }

    function controlTimer() {
        if (!timerVisible || !timerDisplayEl) return;
        if (timerState === 'stopped') {
            startTime = gtNow(); currentTime = 0;
            timerState = 'running';
            timerDisplayEl.className = 'timer-running';
            applyTimerColor(); setTimerText('0', '.00');
            const loop = () => {
                if (timerState === 'running') { updateTimer(); timerInterval = requestAnimationFrame(loop); }
            };
            timerInterval = requestAnimationFrame(loop);
        } else if (timerState === 'running') {
            cancelAnimationFrame(timerInterval); timerInterval = null;
            currentTime = gtNow() - startTime;
            timerState = 'paused';
            timerDisplayEl.className = 'timer-paused';
            applyTimerColor();
            const { main, dec } = formatTime(currentTime);
            setTimerText(main, '.' + dec);
        } else {
            cancelAnimationFrame(timerInterval); timerInterval = null;
            const finalMs = currentTime;
            timerState = 'stopped';
            timerDisplayEl.className = 'timer-stopped';
            applyTimerColor();
            setTimerText('0', '.00');
            recordBestTime(finalMs);
            updateRankDisplay(0);
        }
    }

    function toggleTimerVisibility() {
        if (!timerOverlay) createTimerOverlay();
        timerVisible = !timerVisible;
        S.timer.visible = timerVisible;
        timerOverlay.style.display = timerVisible ? 'block' : 'none';
        if (timerVisible) {
            if (timerState === 'running') updateTimer();
            else {
                const t = timerState === 'paused' ? currentTime : 0;
                const { main, dec } = formatTime(t);
                setTimerText(main, '.' + dec);
            }
            const r = timerOverlay.getBoundingClientRect();
            updateFontSize(r.width, r.height);
        }
        syncSwitches();
        save();
    }

    function saveTimerGeom() {
        if (!timerOverlay || !timerVisible) return;
        const r = timerOverlay.getBoundingClientRect();
        S.timer.position = { x: Math.round(r.left), y: Math.round(r.top) };
        S.timer.size = { width: Math.round(r.width), height: Math.round(r.height) };
        save();
    }

    function createTimerOverlay() {
        if (timerOverlay) return;
        timerOverlay = document.createElement('div');
        timerOverlay.id = 'speedrun-timer-overlay';
        timerOverlay.innerHTML = `
            <div id="timer-content">
                <div id="timer-display" class="timer-stopped">
                    <span class="time-main">0</span><span class="time-decimals">.00</span>
                </div>
            </div>
            <div class="resize-handle resize-nw" data-direction="nw"></div>
            <div class="resize-handle resize-ne" data-direction="ne"></div>
            <div class="resize-handle resize-sw" data-direction="sw"></div>
            <div class="resize-handle resize-se" data-direction="se"></div>
            <div class="resize-handle resize-n" data-direction="n"></div>
            <div class="resize-handle resize-s" data-direction="s"></div>
            <div class="resize-handle resize-w" data-direction="w"></div>
            <div class="resize-handle resize-e" data-direction="e"></div>
            <div class="size-indicator">225px × 50px</div>`;
        timerDisplayEl = $('#timer-display', timerOverlay);
        timerMainEl = $('.time-main', timerOverlay);
        timerDecimalsEl = $('.time-decimals', timerOverlay);
        lastMain = timerMainEl.textContent; lastDec = timerDecimalsEl.textContent;
        document.documentElement.appendChild(timerOverlay);

        if (S.timer.position) {
            timerOverlay.style.left = S.timer.position.x + 'px';
            timerOverlay.style.top = S.timer.position.y + 'px';
            timerOverlay.style.right = 'auto';
        }
        if (S.timer.size) {
            timerOverlay.style.width = S.timer.size.width + 'px';
            timerOverlay.style.height = S.timer.size.height + 'px';
        }
        timerColors = clone(S.timer.colors);
        applyThemeToTimer();
        makeDraggable(timerOverlay, { onChange: saveTimerGeom });
        makeResizable(timerOverlay, {
            minW: 180, maxW: 800, minH: 40, maxH: 200,
            onResize: (w, h) => updateFontSize(w, h),
            onDone: saveTimerGeom
        });
        if (S.timer.visible) {
            timerVisible = true;
            timerOverlay.style.display = 'block';
            const r = timerOverlay.getBoundingClientRect();
            updateFontSize(r.width, r.height);
        }
    }

    function applyThemeToTimer() {
        if (!timerOverlay || !timerDisplayEl) return;
        Object.assign(timerOverlay.style, {
            background: '#000', border: 'none', borderRadius: '0', boxShadow: 'none',
            backdropFilter: 'none', padding: '0'
        });
        Object.assign(timerDisplayEl.style, {
            fontFamily: "'Calibri','Segoe UI',Arial,sans-serif", fontWeight: 'bold', textShadow: 'none',
            letterSpacing: '0', textAlign: 'right', padding: '8px 12px', lineHeight: '1',
            position: 'relative', transform: 'none', top: 'auto', left: 'auto',
            width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'flex-end'
        });
        applyTimerColor();
        const r = timerOverlay.getBoundingClientRect();
        updateFontSize(r.width || 225, r.height || 50);
    }

    /* ============================ FPS ============================ */
    let fpsOverlay = null, fpsVisible = false, fpsAnim = null, fpsLastTs = null, fpsSamples = [];
    let fpsSettings = { position: { x: 20, y: 100 }, size: null };

    function updateFpsFontSize(width, height) {
        if (!fpsOverlay) return;
        const value = $('.fps-value', fpsOverlay), label = $('.fps-label', fpsOverlay);
        if (!value || !label) return;
        const scale = Math.min(width / 120, height / 70);
        const fs = ((S.style && S.style.fps && S.style.fps.fontScale) || 1);
        value.style.fontSize = Math.max(12, 36 * scale * fs) + 'px';
        label.style.fontSize = Math.max(6, 10 * scale) + 'px';
    }

    function saveFpsGeom() {
        if (!fpsOverlay || !fpsVisible) return;
        const r = fpsOverlay.getBoundingClientRect();
        fpsSettings.position = { x: Math.round(r.left), y: Math.round(r.top) };
        fpsSettings.size = { width: Math.round(r.width), height: Math.round(r.height) };
        S.fps.position = fpsSettings.position;
        S.fps.size = fpsSettings.size;
        save();
    }

    function createFpsOverlay() {
        if (fpsOverlay) return;
        fpsOverlay = document.createElement('div');
        fpsOverlay.id = 'fps-monitor-overlay';
        fpsOverlay.innerHTML = `
            <div class="fps-label">Frames per second</div>
            <div class="fps-value">--</div>
            <div class="resize-handle resize-nw" data-direction="nw"></div>
            <div class="resize-handle resize-ne" data-direction="ne"></div>
            <div class="resize-handle resize-sw" data-direction="sw"></div>
            <div class="resize-handle resize-se" data-direction="se"></div>
            <div class="resize-handle resize-n" data-direction="n"></div>
            <div class="resize-handle resize-s" data-direction="s"></div>
            <div class="resize-handle resize-w" data-direction="w"></div>
            <div class="resize-handle resize-e" data-direction="e"></div>
            <div class="size-indicator"></div>`;
        document.documentElement.appendChild(fpsOverlay);

        if (S.fps.position) {
            fpsOverlay.style.left = S.fps.position.x + 'px';
            fpsOverlay.style.top = S.fps.position.y + 'px';
        }
        if (S.fps.size) {
            fpsOverlay.style.width = S.fps.size.width + 'px';
            fpsOverlay.style.height = S.fps.size.height + 'px';
        }
        makeDraggable(fpsOverlay, { onChange: saveFpsGeom });
        makeResizable(fpsOverlay, {
            minW: 100, minH: 50,
            onResize: (w, h) => updateFpsFontSize(w, h),
            onDone: saveFpsGeom
        });
        if (S.fps.visible) {
            fpsVisible = true;
            fpsOverlay.style.display = 'flex';
            startFpsLoop();
        }
    }

    function startFpsLoop() {
        if (fpsAnim) return;
        fpsLastTs = null; fpsSamples = [];
        let frames = 0;
        const loop = () => {
            if (!fpsVisible) { fpsAnim = null; return; }
            const ts = gtNow();
            if (fpsLastTs !== null) {
                const dt = ts - fpsLastTs;
                if (dt > 0) {
                    fpsSamples.push(1000 / dt);
                    if (fpsSamples.length > 30) fpsSamples.shift();
                    frames++;
                    if (frames % 5 === 0) {
                        const avg = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;
                        updateFpsDisplay(avg);
                    }
                }
            }
            fpsLastTs = ts;
            fpsAnim = requestAnimationFrame(loop);
        };
        fpsAnim = requestAnimationFrame(loop);
    }
    function stopFpsLoop() {
        if (fpsAnim) cancelAnimationFrame(fpsAnim);
        fpsAnim = null; fpsLastTs = null; fpsSamples = [];
    }
    function updateFpsDisplay(fps) {
        if (!fpsOverlay) return;
        const v = $('.fps-value', fpsOverlay);
        if (!v) return;
        v.classList.remove('low', 'medium', 'high');
        if (typeof fps !== 'number' || !isFinite(fps)) { v.textContent = '--'; v.classList.add('medium'); return; }
        const r = Math.max(0, Math.round(fps));
        v.textContent = String(r);
        v.classList.add(r >= 55 ? 'high' : r >= 30 ? 'medium' : 'low');
    }
    function toggleFpsOverlay() {
        if (!fpsOverlay) createFpsOverlay();
        fpsVisible = !fpsVisible;
        S.fps.visible = fpsVisible;
        fpsOverlay.style.display = fpsVisible ? 'flex' : 'none';
        if (fpsVisible) startFpsLoop(); else { stopFpsLoop(); updateFpsDisplay(null); }
        save();
        return fpsVisible;
    }

    /* ====================== AFFICHAGE DES TOUCHES ====================== */
    const KEY_LAYOUTS = {
        arrows: {
            rows: [
                [{ id: 'key-up', label: '↑', matches: ['arrowup'] }],
                [
                    { id: 'key-left', label: '←', matches: ['arrowleft'] },
                    { id: 'key-down', label: '↓', matches: ['arrowdown'] },
                    { id: 'key-right', label: '→', matches: ['arrowright'] }
                ]
            ]
        },
        wasd: {
            rows: [
                [{ id: 'key-up', label: 'W', matches: ['w', 'keyw', 'z', 'keyz', 'arrowup'] }],
                [
                    { id: 'key-left', label: 'A', matches: ['a', 'keya', 'q', 'keyq', 'arrowleft'] },
                    { id: 'key-down', label: 'S', matches: ['s', 'keys', 'arrowdown'] },
                    { id: 'key-right', label: 'D', matches: ['d', 'keyd', 'arrowright'] }
                ]
            ]
        },
        zqsd: {
            rows: [
                [{ id: 'key-up', label: 'Z', matches: ['z', 'keyz', 'w', 'keyw', 'arrowup'] }],
                [
                    { id: 'key-left', label: 'Q', matches: ['q', 'keyq', 'a', 'keya', 'arrowleft'] },
                    { id: 'key-down', label: 'S', matches: ['s', 'keys', 'arrowdown'] },
                    { id: 'key-right', label: 'D', matches: ['d', 'keyd', 'arrowright'] }
                ]
            ]
        }
    };
    const KEY_THEMES = ['default', 'classic', 'minimal', 'block', 'block-white', 'retro'];

    let kpOverlay = null, kpVisible = false, kpKeyMap = {}, kpElements = {}, kpActive = new Set();

    function clampScale(v) {
        const n = typeof v === 'number' ? v : parseFloat(v);
        if (isNaN(n)) return 1;
        return Math.min(1.6, Math.max(0.6, n));
    }

    function createKeypressOverlay() {
        if (kpOverlay) return kpOverlay;
        kpOverlay = document.createElement('div');
        kpOverlay.id = 'key-display-overlay';
        kpOverlay.style.setProperty('--key-scale', String(clampScale(S.keys.size)));
        const container = document.createElement('div');
        container.className = 'key-container';
        kpOverlay.appendChild(container);
        const handle = document.createElement('div');
        handle.className = 'key-resize-handle';
        kpOverlay.appendChild(handle);
        const indicator = document.createElement('div');
        indicator.className = 'key-size-indicator';
        kpOverlay.appendChild(indicator);
        document.documentElement.appendChild(kpOverlay);

        handle.addEventListener('mousedown', (e) => {
            e.preventDefault(); e.stopPropagation();
            const rect = kpOverlay.getBoundingClientRect();
            const state = {
                startX: e.clientX, startY: e.clientY,
                diag: Math.hypot(rect.width, rect.height) || 1,
                scale: S.keys.size
            };
            kpOverlay.classList.add('resizing');
            const move = (ev) => {
                ev.preventDefault();
                // redimensionnement proportionnel via la diagonale
                const d2 = Math.hypot(ev.clientX - state.startX, ev.clientY - state.startY);
                const sign = (ev.clientX - state.startX) + (ev.clientY - state.startY) >= 0 ? 1 : -1;
                applyKeypressSize(clampScale(state.scale * (1 + sign * (d2 / state.diag))));
            };
            const up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                kpOverlay.classList.remove('resizing');
                save();
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        });

        makeDraggable(kpOverlay, { onChange: saveKeypressGeom });
        applyKeypressTheme(S.keys.theme);
        renderKeypressLayout(S.keys.layout);
        if (S.keys.position) applyKeypressPosition(S.keys.position);
        if (S.keys.visible) {
            kpVisible = true;
            kpOverlay.style.display = 'block';
        }
        return kpOverlay;
    }

    function renderKeypressLayout(layout) {
        if (!kpOverlay) return;
        const box = $('.key-container', kpOverlay);
        if (!box) return;
        const def = KEY_LAYOUTS[layout] || KEY_LAYOUTS.arrows;
        kpKeyMap = {}; kpElements = {}; kpActive.clear();
        box.innerHTML = '';
        def.rows.forEach(row => {
            const rowEl = document.createElement('div');
            rowEl.className = 'key-row';
            row.forEach(k => {
                const keyEl = document.createElement('div');
                keyEl.className = 'key';
                keyEl.id = k.id;
                const span = document.createElement('span');
                span.textContent = k.label;
                keyEl.appendChild(span);
                k.matches.map(m => m.toLowerCase()).forEach(m => {
                    kpKeyMap[m] = k.id;
                    keyEl.dataset.matches = k.matches.join(',');
                });
                kpElements[k.id] = keyEl;
                rowEl.appendChild(keyEl);
            });
            box.appendChild(rowEl);
        });
        kpOverlay.dataset.layout = layout;
        // ré-applique le style custom éventuel sur les touches fraîches
        if (S.style && S.style.keys) applyAdvancedStyle(S.style);
    }

    function applyKeypressTheme(theme) {
        if (!kpOverlay) return;
        const t = KEY_THEMES.includes(theme) ? theme : 'default';
        KEY_THEMES.forEach(k => kpOverlay.classList.toggle('key-theme-' + k, k === t));
        kpOverlay.dataset.theme = t;
    }
    function setKeypressTheme(theme) {
        const t = KEY_THEMES.includes(theme) ? theme : 'default';
        S.keys.theme = t;
        applyKeypressTheme(t);
        save();
    }
    function setKeypressLayout(layout) {
        const l = KEY_LAYOUTS[layout] ? layout : 'arrows';
        S.keys.layout = l;
        if (kpOverlay && kpOverlay.dataset.layout !== l) renderKeypressLayout(l);
        save();
    }
    function applyKeypressSize(scale) {
        const s = clampScale(scale);
        S.keys.size = s;
        if (kpOverlay) {
            kpOverlay.style.setProperty('--key-scale', String(s));
            if (kpVisible) keepKpInBounds();
        }
        const slider = $('#gt-keys-size-scale');
        if (slider) {
            slider.value = Math.round(s * 100);
            const lbl = $('#gt-val-keys-size');
            if (lbl) lbl.textContent = Math.round(s * 100) + '%';
        }
        save();
    }
    function kpRect() {
        if (!kpOverlay) return { left: 0, top: 0, width: 0, height: 0 };
        const restore = [];
        const cs = getComputedStyle(kpOverlay);
        if (cs.display === 'none') {
            restore.push(kpOverlay.style.display);
            kpOverlay.style.visibility = 'hidden';
            kpOverlay.style.display = 'block';
        }
        const r = kpOverlay.getBoundingClientRect();
        if (restore.length) {
            kpOverlay.style.display = restore[0];
            kpOverlay.style.visibility = '';
        }
        return r;
    }
    function applyKeypressPosition(pos) {
        if (!kpOverlay) return;
        const r = kpRect();
        const w = r.width || kpOverlay.offsetWidth || 180;
        const h = r.height || kpOverlay.offsetHeight || 180;
        let p;
        if (pos && isFinite(pos.x) && isFinite(pos.y)) p = { x: pos.x, y: pos.y };
        else p = { x: Math.max(10, window.innerWidth - w - 30), y: Math.max(10, window.innerHeight - h - 30) };
        p.x = Math.max(0, Math.min(window.innerWidth - w, p.x));
        p.y = Math.max(0, Math.min(window.innerHeight - h, p.y));
        kpOverlay.style.left = Math.round(p.x) + 'px';
        kpOverlay.style.top = Math.round(p.y) + 'px';
        kpOverlay.style.right = 'auto';
        kpOverlay.style.bottom = 'auto';
        S.keys.position = { x: Math.round(p.x), y: Math.round(p.y) };
    }
    function saveKeypressGeom() {
        if (!kpOverlay) return;
        const x = parseFloat(kpOverlay.style.left), y = parseFloat(kpOverlay.style.top);
        if (isFinite(x) && isFinite(y)) {
            S.keys.position = { x: Math.round(x), y: Math.round(y) };
            save();
        }
    }
    function keepKpInBounds() {
        if (!kpOverlay || !kpVisible) return;
        const r = kpOverlay.getBoundingClientRect();
        let x = r.left, y = r.top;
        x = Math.max(0, Math.min(window.innerWidth - r.width, x));
        y = Math.max(0, Math.min(window.innerHeight - r.height, y));
        kpOverlay.style.left = Math.round(x) + 'px';
        kpOverlay.style.top = Math.round(y) + 'px';
        kpOverlay.style.right = 'auto';
        kpOverlay.style.bottom = 'auto';
    }
    function kpLookup(e) {
        const k = (e.key || '').toLowerCase();
        const c = e.code ? e.code.toLowerCase() : null;
        return kpKeyMap[k] || (c ? kpKeyMap[c] : null);
    }
    function kpDown(e) {
        if (!kpVisible || !kpOverlay) return;
        const id = kpLookup(e);
        if (!id || kpActive.has(id)) return;
        const el = kpElements[id];
        if (!el) return;
        kpActive.add(id);
        el.classList.add('active');
        if (S.backgrounds.keysActive) el.style.setProperty('background-image', `url(${S.backgrounds.keysActive})`);
    }
    function kpUp(e) {
        if (!kpVisible || !kpOverlay) return;
        const id = kpLookup(e);
        if (!id) return;
        kpActive.delete(id);
        const el = kpElements[id];
        if (!el) return;
        el.classList.remove('active');
        if (S.backgrounds.keys) el.style.setProperty('background-image', `url(${S.backgrounds.keys})`);
        else el.style.removeProperty('background-image');
    }
    function toggleKeypress() {
        createKeypressOverlay();
        kpVisible = !kpVisible;
        S.keys.visible = kpVisible;
        if (kpVisible) {
            applyKeypressTheme(S.keys.theme);
            renderKeypressLayout(S.keys.layout);
            applyKeypressSize(S.keys.size);
            kpOverlay.style.display = 'block';
            applyKeypressPosition(S.keys.position);
            keepKpInBounds();
        } else {
            kpOverlay.style.display = 'none';
        }
        kpActive.clear();
        $$('.key', kpOverlay).forEach(k => k.classList.remove('active'));
        save();
        return kpVisible;
    }
    document.addEventListener('keydown', kpDown, true);
    document.addEventListener('keyup', kpUp, true);
    window.addEventListener('resize', keepKpInBounds);

    /* ====================== ZQSD / WASD ====================== */
    let zqsdHandler = null;
    function buildZqsdMap() {
        const custom = S.zqsd.keys || {};
        const map = {
            'W': ['ArrowUp', 38], 'A': ['ArrowLeft', 37],
            'S': ['ArrowDown', 40], 'D': ['ArrowRight', 39],
            'Z': ['ArrowUp', 38], 'Q': ['ArrowLeft', 37]
        };
        const put = (v, target) => {
            if (!v) return;
            const key = String(v).trim().toUpperCase();
            if (key) map[key] = target;
        };
        put(custom.up, ['ArrowUp', 38]);
        put(custom.left, ['ArrowLeft', 37]);
        put(custom.down, ['ArrowDown', 40]);
        put(custom.right, ['ArrowRight', 39]);
        return map;
    }
    function activateZqsd() {
        if (window.wasdZqsdHandler) return;
        const targets = () => [document, window, document.activeElement, document.querySelector('canvas')].filter(Boolean);
        const map = buildZqsdMap();
        const handler = (event) => {
            if (inUI(event)) return;
            let key = (event.code === 'Space' || event.key === ' ') ? 'SPACE' : String(event.key || '').toUpperCase();
            if (event.key === '1') {
                event.preventDefault(); event.stopImmediatePropagation();
                targets().forEach(t => t.dispatchEvent(new KeyboardEvent(event.type, { key: ' ', code: 'Space', keyCode: 32, which: 32, bubbles: true })));
                return;
            }
            const mapped = map[key];
            if (mapped) {
                event.preventDefault(); event.stopImmediatePropagation();
                targets().forEach(t => t.dispatchEvent(new KeyboardEvent(event.type, { key: mapped[0], code: mapped[0], keyCode: mapped[1], which: mapped[1], bubbles: true })));
            }
        };
        // Les écouteurs sont branchés par le dispatcher global (keydown/keyup)
        window.wasdZqsdHandler = handler;
        zqsdHandler = handler;
    }
    function deactivateZqsd() {
        window.wasdZqsdHandler = null;
        zqsdHandler = null;
    }

    /* ====================== RACCOURCI CHRONO ====================== */
    function handleTimerHotkey(e) {
        const hk = S.hotkey;
        if (hk === 'Space') {
            const isSpace = e.key === ' ' || e.code === 'Space' || e.keyCode === 32;
            if (!isSpace) return false;
            if (e.ctrlKey || e.altKey || e.metaKey) return false;
            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
            if (e.shiftKey) toggleTimerVisibility(); else controlTimer();
            return true;
        }
        if (['Shift', 'Control', 'Alt', 'Meta'].includes(hk)) {
            const keyIsHotkey = e.key === hk ||
                (hk === 'Control' && (e.key === 'Control' || e.code === 'ControlLeft' || e.code === 'ControlRight')) ||
                (hk === 'Shift' && (e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight')) ||
                (hk === 'Alt' && (e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight')) ||
                (hk === 'Meta' && (e.key === 'Meta' || e.code === 'MetaLeft' || e.code === 'MetaRight'));
            if (!keyIsHotkey) return false; // les combos (Ctrl+C…) passent librement
            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
            if (e.shiftKey) toggleTimerVisibility(); else controlTimer();
            return true;
        }
        // touche personnalisée (ex. KeyK)
        const codeOk = e.code === hk;
        const keyOk = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === hk || e.code === hk);
        if (keyOk) {
            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
            controlTimer();
            return true;
        }
        if (codeOk && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
            toggleTimerVisibility();
            return true;
        }
        return false;
    }

    /* ====================== TRIPLE CLIC ====================== */
    let lastMouseX = 0, lastMouseY = 0;
    document.addEventListener('mousemove', (e) => { lastMouseX = e.clientX; lastMouseY = e.clientY; }, { passive: true });

    function showClickIndicator(x, y) {
        const dot = document.createElement('div');
        dot.style.cssText = 'position:fixed;width:30px;height:30px;border-radius:50%;pointer-events:none;z-index:2147483646;transform:translate(-50%,-50%);background:#10b981;box-shadow:0 0 15px #10b981;';
        dot.style.left = x + 'px'; dot.style.top = y + 'px';
        document.documentElement.appendChild(dot);
        setTimeout(() => dot.remove(), 300);
    }
    function doTripleClick() {
        const clickX = lastMouseX, clickY = lastMouseY;
        showClickIndicator(clickX, clickY);
        const canvas = document.querySelector('canvas');
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const init = {
            bubbles: true, cancelable: true, view: window,
            clientX: clickX, clientY: clickY,
            screenX: clickX + window.screenX, screenY: clickY + window.screenY,
            pageX: clickX + window.scrollX, pageY: clickY + window.scrollY,
            offsetX: clickX - rect.left, offsetY: clickY - rect.top,
            button: 0, buttons: 1, detail: 1
        };
        const fire = () => {
            canvas.dispatchEvent(new MouseEvent('mousedown', init));
            canvas.dispatchEvent(new MouseEvent('mouseup', init));
            canvas.dispatchEvent(new MouseEvent('click', init));
        };
        fire();
        setTimeout(fire, 80);
        setTimeout(fire, 160);
    }

    /* ====================== ÉCOUTEUR CLAVIER GLOBAL ====================== */
    document.addEventListener('keydown', (e) => {
        if (inUI(e)) return;
        // Triple clic
        if (S.triple.active && S.triple.key && e.code === S.triple.key && !e.repeat) {
            doTripleClick();
        }
        // Chrono (raccourci)
        if (!e.repeat && handleTimerHotkey(e)) return;
        // ZQSD
        if (S.zqsd.active && window.wasdZqsdHandler) window.wasdZqsdHandler(e);
    }, true);
    document.addEventListener('keyup', (e) => {
        if (inUI(e)) return;
        if (S.zqsd.active && window.wasdZqsdHandler) window.wasdZqsdHandler(e);
    }, true);

    /* ====================== VOLUME GLOBAL ====================== */
    function sendVolume(type, vol) {
        window.postMessage({ source: 'GAMING_TOOLS_VOLUME_CHANNEL', type: type, payload: { volume: vol } }, '*');
    }
    window.addEventListener('message', (ev) => {
        if (ev.source !== window || !ev.data || ev.data.source !== 'GAMING_TOOLS_VOLUME_CHANNEL') return;
        const { type, payload } = ev.data;
        if (type === 'PAGE_VOLUME') {
            const v = Math.min(1, Math.max(0, (payload && payload.volume) || 0));
            S.volume = v;
            const sl = $('#gt-volumeSlider'), lb = $('#gt-volumeValue');
            if (sl) sl.value = Math.round(v * 100);
            if (lb) lb.textContent = Math.round(v * 100) + '%';
            save();
        } else if (type === 'PAGE_READY') {
            sendVolume('EXT_INIT_VOLUME', S.volume);
        }
    });

    /* ====================== ADBLOCK ====================== */
    const POPUP_HOST_PATTERNS = [
        'doubleclick', 'googlesyndication', 'adsystem', 'adservice', 'adnxs', 'taboola',
        'outbrain', 'popads', 'propellerads', 'trafficroots', 'clickadu', 'spoutable',
        'onclick', 'interstitial', 'popunder', 'redir', 'redirect', 'trk.', 'track.',
        'adzerk', 'revcontent', 'megapop', 'adblade', 'exoclick', 'juicyads', 'adsterra',
        'popcash', 'admaven', 'hilltopads', 'monetag', 'richads', 'trafficjunky', 'mgid',
        'zeroredirect', 'pubmatic', 'openx', 'criteo', 'smartadserver', 'amazon-adsystem',
        'media.net', 'bidvertiser', 'adcash', 'adcolony', 'unity3d', 'applovin', 'vungle',
        'inmobi', 'mopub', 'ironsrc', 'chartboost', 'startapp', 'fyber', 'tapjoy',
        'adroll', 'perfectaudience', 'retargeter', 'steelhouse', 'chango', 'triggit',
        'ad.', 'ads.', 'adv.', 'banner.', 'click.', 'pop.', 'tracking.', 'pixel.',
        'syndication', 'adsrv', 'adserver', 'adtech', 'advertising', 'sponsor'
    ];
    const POPUP_PATH_PATTERNS = [
        'popup', 'popunder', 'interstitial', 'advert', 'ads', 'trk', 'redirect',
        'click', 'banner', 'promo', 'sponsor', 'aff', 'partner', 'track', 'pixel',
        'conversion', 'campaign', 'landing', 'offer', 'deal', 'cpa', 'cpc', 'cpm'
    ];
    const adSelectors = [
        "[id*='google_ads']", "[class*='google-ad']",
        "[id*='ad-']", "[class*='ad-']",
        "[class*='advertisement']", "iframe[src*='doubleclick']",
        "iframe[src*='googlesyndication']", ".adsbygoogle",
        "[id*='banner']", "[class*='banner']",
        "[id*='sponsor']", "[class*='sponsor']",
        "[class*='AdBox']", "[class*='ad_container']",
        "[class*='popup-ad']",
        "ins.adsbygoogle", "div[data-ad-slot]",
        "div[data-google-query-id]", "[id*='dfp-']",
        "[class*='dfp-']", "div[data-freestar-ad]",
        "div[id^='div-gpt-ad']", "div[class*='pub_']",
        "[id*='advert']", "[class*='advert']",
        "[class*='promo']", "[id*='promo']",
        "[class*='overlay-ad']", "[id*='overlay-ad']",
        "[class*='interstitial']", "[id*='interstitial']",
        "[class*='modal-ad']", "[class*='splash-ad']",
        "[class*='sticky-ad']", "[class*='floating-ad']",
        "[class*='bottom-ad']", "[id*='bottom-ad']",
        "[class*='top-ad']", "[id*='top-ad']",
        "[class*='sidebar-ad']", "[class*='leaderboard']",
        "[class*='skyscraper']", "[class*='rectangle-ad']",
        "[data-ad]", "[data-ads]", "[data-adunit]",
        "[aria-label*='advertisement']", "[aria-label*='sponsored']",
        ".ad-wrapper", ".ad-slot", ".ad-unit", ".ad-block",
        "[class*='native-ad']", "[class*='promoted']",
        "[class*='taboola']", "[class*='outbrain']", "[class*='mgid']",
        "a[href*='click.'], a[href*='track.']",
        "iframe[src*='adserver']", "iframe[src*='adsrv']",
        "iframe[id*='google_ads']", "iframe[name*='google_ads']",
        "div[class*='_ad']", "div[id*='_ad']",
        ".pub_300x250", ".pub_728x90", ".text-ad", ".textAd",
        "#carbonads", ".carbon-wrap", "#ad_top", "#ad_bottom"
    ];
    const OUR_UI_IDS = ['speedrun-timer-overlay', 'fps-monitor-overlay', 'key-display-overlay', 'gt-resolution-indicator'];

    let adObserver = null, adPatchOriginal = null;
    let adAllowed = false;
    let interactTrackerInstalled = false;

    function normalizeUrl(raw) {
        if (!raw) return '';
        try { return new URL(raw, location.href).href; } catch (e) { return String(raw); }
    }
    function shouldBlockUrl(rawUrl) {
        const href = normalizeUrl(rawUrl);
        if (!href) return false;
        try {
            const url = new URL(href);
            if (url.origin === location.origin) return false;
            const host = url.hostname.toLowerCase();
            if (POPUP_HOST_PATTERNS.some(p => host.includes(p))) return true;
            const path = url.pathname.toLowerCase() + url.search.toLowerCase();
            if (POPUP_PATH_PATTERNS.some(p => path.includes(p))) return true;
            return false;
        } catch (e) { return true; }
    }
    function isOurUi(el) {
        if (!el || !el.tagName) return false;
        if (el.id && (el.id.startsWith('gt-') || OUR_UI_IDS.includes(el.id) || el.id.includes('timer') || el.id.includes('fps') || el.id.includes('key'))) return true;
        if (el.closest && (el.closest('#gt-panel') || el.closest('#gt-launcher') || el.closest('#gt-toast'))) return true;
        return false;
    }
    function adBlocked(n) {
        n = n || 1;
        S.adblock.session = (S.adblock.session || 0) + n;
        S.adblock.total = (S.adblock.total || 0) + n;
        save();
        refreshAdblockStats();
    }
    function refreshAdblockStats() {
        const a = $('#gt-adStatSession'), b = $('#gt-adStatTotal');
        if (a) a.textContent = S.adblock.session || 0;
        if (b) b.textContent = S.adblock.total || 0;
    }
    function injectAdblockCss() {
        if (document.getElementById('gt-adblock-style')) return;
        const st = document.createElement('style');
        st.id = 'gt-adblock-style';
        st.textContent = adSelectors.join(',') + ' { display: none !important; visibility: hidden !important; pointer-events: none !important; width: 0 !important; height: 0 !important; position: absolute !important; left: -9999px !important; }';
        document.head.appendChild(st);
    }
    function scanAndRemoveAds(root) {
        if (!adAllowed) return;
        try {
            const nodes = (root || document).querySelectorAll(adSelectors.join(','));
            let n = 0;
            nodes.forEach(node => {
                if (isOurUi(node)) return;
                if (node.tagName === 'CANVAS' || (node.querySelector && node.querySelector('canvas'))) return;
                node.remove(); n++;
            });
            if (n) adBlocked(n);
        } catch (e) { /* ignore */ }
    }
    function patchWindowOpen() {
        if (!adAllowed || adPatchOriginal) return;
        adPatchOriginal = window.open;
        const original = adPatchOriginal;
        const wrapped = function (url) {
            if (!url || url === 'about:blank' || url === '' || shouldBlockUrl(url)) { adBlocked(1); return null; }
            if (!window._userInteracting) { adBlocked(1); return null; }
            return original.apply(this, arguments);
        };
        wrapped.__gtPatched = true;
        window.open = wrapped;
        if (!interactTrackerInstalled) {
            interactTrackerInstalled = true;
            ['click', 'mousedown', 'keydown', 'touchstart'].forEach(evt => {
                document.addEventListener(evt, () => {
                    window._userInteracting = true;
                    setTimeout(() => { window._userInteracting = false; }, 1000);
                }, true);
            });
        }
    }
    function unpatchWindowOpen() {
        if (adPatchOriginal) { window.open = adPatchOriginal; adPatchOriginal = null; }
    }
    function setupClickGuard() {
        document.addEventListener('click', (event) => {
            if (!adAllowed || !event.isTrusted) return;
            const anchor = event.target && event.target.closest ? event.target.closest('a') : null;
            const href = anchor ? anchor.getAttribute('href') : null;
            if (href && shouldBlockUrl(href)) {
                event.preventDefault(); event.stopPropagation();
                adBlocked(1);
            }
        }, true);
    }
    function startAdObserver() {
        if (!adAllowed || adObserver) return;
        adObserver = new MutationObserver((mutations) => {
            if (!adAllowed) return;
            let processed = 0;
            for (const m of mutations) {
                if (processed > 150) break;
                m.addedNodes.forEach((node) => {
                    if (processed > 150 || node.nodeType !== 1) return;
                    const el = node;
                    if (isOurUi(el)) return;
                    if (el.tagName === 'CANVAS' || (el.querySelector && el.querySelector('canvas'))) return;
                    if (el.tagName === 'IFRAME') {
                        const src = el.src || el.getAttribute('src') || '';
                        if (shouldBlockUrl(src) || /ad|banner|pop|promo|sponsor/i.test((el.name || '') + (el.id || '') + src)) {
                            el.remove(); adBlocked(1); processed++; return;
                        }
                    }
                    if (el.tagName === 'SCRIPT') {
                        const src = el.src || '';
                        if (shouldBlockUrl(src)) { el.remove(); adBlocked(1); processed++; return; }
                    }
                    const st = el.style;
                    if (st && st.zIndex && parseInt(st.zIndex) > 999999 && st.position === 'fixed') {
                        el.remove(); adBlocked(1); processed++; return;
                    }
                    if (el.matches && el.matches(adSelectors.join(','))) {
                        el.remove(); adBlocked(1); processed++;
                    }
                });
            }
        });
        adObserver.observe(document.documentElement || document, { childList: true, subtree: true });
    }
    function enableAdblock() {
        adAllowed = true;
        S.adblock.active = true;
        save();
        injectAdblockCss();
        patchWindowOpen();
        scanAndRemoveAds(document);
        startAdObserver();
        toast('Adblock activé');
    }
    function disableAdblock() {
        adAllowed = false;
        S.adblock.active = false;
        save();
        if (adObserver) { adObserver.disconnect(); adObserver = null; }
        unpatchWindowOpen();
        const st = document.getElementById('gt-adblock-style');
        if (st) st.remove();
        toast('Adblock désactivé');
    }
    setupClickGuard();

    /* ====================== ENREGISTREMENT ====================== */
    let mediaRecorder = null, recordedChunks = [], isRecording = false;

    function setRecButton(live) {
        const btn = $('#gt-recBtn'), lbl = $('#gt-recBtnLabel');
        if (!btn || !lbl) return;
        btn.classList.toggle('gt-rec-live', live);
        btn.classList.toggle('gt-rec-idle', !live);
        lbl.textContent = live ? "Arrêter l'enregistrement" : "Lancer l'enregistrement";
    }
    async function startScreenRecording() {
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({
                video: { width: 1920, height: 1080, frameRate: 60 },
                audio: false
            });
            const mimeTypes = ['video/webm;codecs=h264', 'video/webm;codecs=vp8', 'video/webm'];
            const selectedMime = mimeTypes.find(t => MediaRecorder.isTypeSupported(t)) || 'video/webm';
            mediaRecorder = new MediaRecorder(stream, { mimeType: selectedMime, videoBitsPerSecond: 5000000 });
            recordedChunks = [];
            isRecording = true;
            setRecButton(true);
            mediaRecorder.ondataavailable = (ev) => { if (ev.data.size > 0) recordedChunks.push(ev.data); };
            mediaRecorder.onstop = () => {
                isRecording = false;
                setRecButton(false);
                const blob = new Blob(recordedChunks, { type: selectedMime });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                const now = new Date();
                a.style.display = 'none';
                a.href = url;
                a.download = `Run_${now.getHours()}h${String(now.getMinutes()).padStart(2, '0')}_${String(now.getSeconds()).padStart(2, '0')}.webm`;
                document.body.appendChild(a);
                a.click();
                setTimeout(() => {
                    if (a.parentNode) a.parentNode.removeChild(a);
                    URL.revokeObjectURL(url);
                    recordedChunks = [];
                }, 1000);
                stream.getTracks().forEach(t => t.stop());
                toast('Vidéo téléchargée !');
            };
            stream.getVideoTracks()[0].onended = () => {
                if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
            };
            mediaRecorder.start(1000);
            toast('🔴 Enregistrement lancé (1080p · 60 FPS)');
        } catch (err) {
            console.error('Erreur REC:', err);
            isRecording = false;
            setRecButton(false);
            toast('Enregistrement annulé ou indisponible', false);
        }
    }
    function stopScreenRecording() {
        if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    }

    /* ====================== RÉSOLUTION ====================== */
    const RESOLUTION_CONFIGS = {
        '608x1080': { width: 608, height: 1080, indicator: '608×1080 ACTIF' },
        '890x1080': { width: 890, height: 1080, indicator: '890×1080 ACTIF' }
    };
    let resolutionForced = false;

    function forceResizeToWidth(width) {
        document.querySelectorAll('div, section, main, article, header, footer, img').forEach(el => {
            if (isOurUi(el)) return;
            if (el.id === 'speedrun-timer-overlay') return;
            const styles = window.getComputedStyle(el);
            if (['div', 'section', 'main', 'article', 'header', 'footer'].includes(el.tagName.toLowerCase())) {
                if (styles.width === '100%' || el.offsetWidth > width) {
                    el.style.width = '100%';
                    el.style.maxWidth = width + 'px';
                }
            }
            if (el.tagName.toLowerCase() === 'img') {
                el.style.maxWidth = '100%';
                el.style.height = 'auto';
            }
        });
    }

    function applyForcedResolution(mode, enableBlackBars, barsColor) {
        let width, height, indicator;
        if (RESOLUTION_CONFIGS[mode]) {
            const cfg = RESOLUTION_CONFIGS[mode];
            width = cfg.width; height = cfg.height; indicator = cfg.indicator;
        } else if (typeof mode === 'string' && /^\d{2,4}x\d{2,4}$/i.test(mode)) {
            const p = mode.toLowerCase().split('x');
            width = parseInt(p[0], 10); height = parseInt(p[1], 10);
            if (!isFinite(width) || !isFinite(height)) { width = 608; height = 1080; }
            indicator = `${width}×${height} ACTIF`;
        } else {
            const cfg = RESOLUTION_CONFIGS['608x1080'];
            width = cfg.width; height = cfg.height; indicator = cfg.indicator;
            mode = '608x1080';
        }
        S.resolution.active = true;
        S.resolution.mode = mode;
        S.resolution.blackBars = enableBlackBars !== false;
        if (barsColor) S.resolution.barsColor = barsColor;
        save();

        let vp = document.querySelector('meta[name="viewport"]');
        if (!vp) { vp = document.createElement('meta'); vp.name = 'viewport'; document.head.appendChild(vp); }
        vp.content = `width=${width}, user-scalable=no`;

        const body = document.body, doc = document.documentElement;
        if (timerOverlay) {
            document.documentElement.appendChild(timerOverlay);
            timerOverlay.style.position = 'fixed';
            timerOverlay.style.zIndex = '2147483647';
        }
        body.style.cssText = `
            margin: 0 !important; padding: 0 !important;
            width: ${width}px !important; min-width: ${width}px !important; max-width: ${width}px !important;
            height: ${height}px !important; min-height: ${height}px !important;
            overflow: hidden !important; position: fixed !important;
            left: 50% !important; top: 50% !important;
            transform: translate(-50%, -50%) !important; box-sizing: border-box !important;`;
        const bg = enableBlackBars !== false ? (barsColor || '#000000') : 'transparent';
        doc.style.cssText = `
            margin: 0 !important; padding: 0 !important;
            width: 100vw !important; height: 100vh !important;
            overflow: hidden !important; background: ${bg} !important; box-sizing: border-box !important;`;
        doc.style.setProperty('background', bg, 'important');

        document.body.offsetHeight;
        setTimeout(() => { window.dispatchEvent(new Event('resize')); }, 50);
        setTimeout(() => { window.dispatchEvent(new Event('resize')); window.scrollTo(0, 0); }, 150);
        setTimeout(() => { window.dispatchEvent(new Event('resize')); }, 300);
        setTimeout(() => { forceResizeToWidth(width); }, 100);

        const ind = document.createElement('div');
        ind.id = 'gt-resolution-indicator';
        ind.textContent = indicator;
        document.documentElement.appendChild(ind);
        setTimeout(() => { ind.style.opacity = '0'; setTimeout(() => ind.remove(), 600); }, 3000);

        resolutionForced = true;
        toast('Résolution ' + mode + ' appliquée');
    }

    function restoreNormalResolution() {
        document.body.style.cssText = '';
        document.documentElement.style.cssText = '';
        const vp = document.querySelector('meta[name="viewport"]');
        if (vp) vp.content = 'width=device-width, initial-scale=1.0';
        const ind = document.getElementById('gt-resolution-indicator');
        if (ind) ind.remove();
        window.dispatchEvent(new Event('resize'));
        S.resolution.active = false;
        save();
        resolutionForced = false;
        toast('Mode normal restauré');
    }

    /* ====================== SAUVEGARDES DU JEU ====================== */
    function backupData() {
        return new Promise(resolve => {
            const payload = { indexedDB: null, localStorage: null };
            let idb = false, ls = false;
            const check = () => { if (idb && ls) resolve(JSON.stringify(payload)); };
            try {
                if (localStorage.length) {
                    payload.localStorage = {};
                    for (let i = 0; i < localStorage.length; i++) {
                        const k = localStorage.key(i);
                        if (k.includes('SaveData') || k.includes('Unity')) payload.localStorage[k] = localStorage.getItem(k);
                    }
                }
            } catch (e) { /* ignore */ }
            ls = true;
            if (!window.indexedDB) { idb = true; check(); return; }
            const req = indexedDB.open('/idbfs');
            req.onerror = () => { idb = true; check(); };
            req.onsuccess = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('FILE_DATA')) { db.close(); idb = true; check(); return; }
                const tx = db.transaction(['FILE_DATA'], 'readonly');
                const st = tx.objectStore('FILE_DATA');
                st.getAll().onsuccess = (ev) => {
                    const data = ev.target.result;
                    st.getAllKeys().onsuccess = (ev2) => {
                        payload.indexedDB = {};
                        ev2.target.result.forEach((k, i) => {
                            const d = data[i];
                            if (d.contents instanceof Uint8Array) d.contents = Array.from(d.contents);
                            payload.indexedDB[k] = d;
                        });
                        db.close(); idb = true; check();
                    };
                };
            };
        });
    }

    function restoreData(json) {
        try {
            const d = JSON.parse(json);
            if (d.localStorage) for (const k in d.localStorage) localStorage.setItem(k, d.localStorage[k]);
            if (d.indexedDB) {
                const r = indexedDB.open('/idbfs');
                r.onsuccess = (e) => {
                    const db = e.target.result;
                    if (!db.objectStoreNames.contains('FILE_DATA')) { db.close(); return; }
                    const tx = db.transaction(['FILE_DATA'], 'readwrite');
                    const st = tx.objectStore('FILE_DATA');
                    st.clear().onsuccess = () => {
                        for (const k in d.indexedDB) {
                            const rec = d.indexedDB[k];
                            if (rec.contents) rec.contents = new Uint8Array(rec.contents);
                            st.put(rec, k);
                        }
                    };
                };
            }
            return true;
        } catch (e) {
            console.error('Restore error:', e);
            return false;
        }
    }

    async function doBackup() {
        try {
            const json = await backupData();
            const blob = new Blob([json], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `SubwaySurfers_Backup_${new Date().toISOString().slice(0, 10)}.bin`;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
            toast('Backup créé ✓');
        } catch (e) {
            toast('Erreur pendant le backup', false);
        }
    }
    function doRestore() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.bin';
        input.onchange = (e) => {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            const r = new FileReader();
            r.onload = (ev) => {
                const content = ev.target.result;
                try {
                    JSON.parse(content);
                    const ok = restoreData(content);
                    if (ok) {
                        toast('Restauré ! Rechargez la page…');
                        setTimeout(() => location.reload(), 1400);
                    } else toast('Fichier de sauvegarde invalide', false);
                } catch (error) {
                    toast('Fichier de sauvegarde invalide', false);
                }
            };
            r.readAsText(f);
        };
        input.click();
    }
    function doCleanData() {
        if (!confirm('Tout effacer ? La sauvegarde du jeu sera supprimée.')) return;
        const keep = localStorage.getItem(GT_KEY);
        try { localStorage.clear(); } catch (e) { /* ignore */ }
        if (keep) { try { localStorage.setItem(GT_KEY, keep); } catch (e) { /* ignore */ } }
        try { indexedDB.deleteDatabase('/idbfs'); } catch (e) { /* ignore */ }
        toast('Données du jeu effacées — rechargement…');
        setTimeout(() => location.reload(), 900);
    }

    /* ====================== CLASSEMENTS ====================== */
    function parseTimeToMillis(str) {
        if (!str) return NaN;
        const trimmed = String(str).trim().toLowerCase().replace(/,/g, ' ');
        const colon = trimmed.match(/^\s*(\d{1,3})(?::(\d{1,2}))?(?::(\d{1,2}))?\s*$/);
        if (colon) {
            if (colon[3] !== undefined) {
                return ((parseInt(colon[1], 10) * 60 + parseInt(colon[2] || '0', 10)) * 60 + parseInt(colon[3], 10)) * 1000;
            }
            if (colon[2] !== undefined) {
                return (parseInt(colon[1], 10) * 60 + parseInt(colon[2], 10)) * 1000; // mm:ss
            }
            return parseInt(colon[1], 10) * 60 * 1000; // nombre seul → minutes
        }
        const parts = trimmed.split(/\s+/).filter(Boolean);
        if (!parts.length) return NaN;
        let total = 0, matched = false;
        parts.forEach(p => {
            const n = parseInt(p, 10);
            if (isNaN(n)) return;
            if (p.includes('h')) { total += n * 3600 * 1000; matched = true; }
            else if (p.includes('m')) { total += n * 60 * 1000; matched = true; }
            else if (p.includes('s')) { total += n * 1000; matched = true; }
        });
        return matched ? total : NaN;
    }

    function refreshBestRecord() {
        const tEl = $('#gt-bestTime'), sub = $('#gt-bestRankSub'), badge = $('#gt-bestRankBadge');
        if (!tEl) return;
        if (S.bestTime) {
            const { main, dec } = formatTime(S.bestTime);
            tEl.textContent = main + '.' + dec;
            const r = rankOf(S.bestTime);
            if (badge) badge.textContent = '🏅 ' + r.name;
            if (sub) sub.textContent = 'Record local enregistré avec le chrono.';
        } else {
            tEl.textContent = '—';
            if (badge) badge.textContent = '🏅 Unranked';
            if (sub) sub.textContent = 'Terminez un run avec le chrono pour enregistrer un record.';
        }
    }

    /* ====================== SOUND CLOUD ====================== */
    function scPost(method, value) {
        const f = $('#gt-sc-container iframe');
        if (f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ method, value }), '*');
    }
    function launchSoundCloud() {
        const input = $('#gt-soundcloudUrl');
        const url = ((input && input.value) || '').trim() || S.soundcloudUrl || DEFAULT_SC;
        if (!url.includes('soundcloud')) { toast('URL SoundCloud invalide', false); return; }
        S.soundcloudUrl = url;
        save();
        const box = $('#gt-sc-container');
        box.innerHTML = '';
        const iframe = document.createElement('iframe');
        iframe.className = 'gt-sc-frame';
        iframe.allow = 'autoplay';
        iframe.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(url) +
            '&color=%236366f1&auto_play=true&visual=true&show_artwork=true&hide_related=true&show_comments=false&enable_api=true';
        box.appendChild(iframe);
        $('#gt-scControls').style.display = 'flex';
        setTimeout(() => scPost('setVolume', parseInt($('#gt-scVolumeSlider').value, 10)), 800);
        toast('Lecteur lancé ▶');
    }
    function stopSoundCloud() {
        $('#gt-sc-container').innerHTML = '';
        $('#gt-scControls').style.display = 'none';
    }
    const DEFAULT_SC = 'https://soundcloud.com/bdwx/sets/u7j3r9nbxpeu';

    /* ====================== STYLE AVANCÉ ====================== */
    const ADV_IDS = [
        'gt-timer-bg-color', 'gt-timer-text-color', 'gt-timer-radius', 'gt-timer-opacity',
        'gt-timer-font-scale', 'gt-timer-border-width', 'gt-timer-border-color', 'gt-timer-font-family', 'gt-timer-shadow',
        'gt-fps-bg-color', 'gt-fps-text-color', 'gt-fps-radius', 'gt-fps-opacity',
        'gt-fps-font-scale', 'gt-fps-border-width', 'gt-fps-border-color', 'gt-fps-font-family', 'gt-fps-shadow',
        'gt-keys-bg-color', 'gt-keys-text-color', 'gt-keys-active-bg-color', 'gt-keys-active-text-color',
        'gt-keys-active-color', 'gt-keys-border-color', 'gt-keys-radius', 'gt-keys-opacity',
        'gt-keys-size-scale', 'gt-keys-border-width', 'gt-keys-shadow', 'gt-keys-gap'
    ];
    const ADV_DEFAULTS = {
        'gt-timer-bg-color': '#000000', 'gt-timer-text-color': '#ffffff', 'gt-timer-radius': '0', 'gt-timer-opacity': '100',
        'gt-timer-font-scale': '100', 'gt-timer-border-width': '0', 'gt-timer-border-color': '#6366f1',
        'gt-timer-font-family': "'Calibri', 'Segoe UI', sans-serif", 'gt-timer-shadow': '0',
        'gt-fps-bg-color': '#000000', 'gt-fps-text-color': '#ffffff', 'gt-fps-radius': '4', 'gt-fps-opacity': '100',
        'gt-fps-font-scale': '100', 'gt-fps-border-width': '0', 'gt-fps-border-color': '#10b981',
        'gt-fps-font-family': "'Segoe UI', sans-serif", 'gt-fps-shadow': '0',
        'gt-keys-bg-color': '#000000', 'gt-keys-text-color': '#ffffff', 'gt-keys-active-bg-color': '#4bc277',
        'gt-keys-active-text-color': '#ffffff', 'gt-keys-active-color': '#4bc277', 'gt-keys-border-color': '#3d3d3d',
        'gt-keys-radius': '12', 'gt-keys-opacity': '100', 'gt-keys-size-scale': '100', 'gt-keys-border-width': '2',
        'gt-keys-shadow': '6', 'gt-keys-gap': '10'
    };

    function collectAdvancedSettings() {
        const val = (id, def) => {
            const el = document.getElementById(id);
            return el ? el.value : def;
        };
        return {
            timer: {
                bgColor: val('gt-timer-bg-color', '#000000'),
                textColor: val('gt-timer-text-color', '#ffffff'),
                borderRadius: val('gt-timer-radius', '0') + 'px',
                opacity: parseInt(val('gt-timer-opacity', '100'), 10) / 100,
                fontScale: parseInt(val('gt-timer-font-scale', '100'), 10) / 100,
                borderWidth: val('gt-timer-border-width', '0') + 'px',
                borderColor: val('gt-timer-border-color', '#6366f1'),
                fontFamily: val('gt-timer-font-family', ''),
                shadow: val('gt-timer-shadow', '0') + 'px'
            },
            fps: {
                bgColor: val('gt-fps-bg-color', '#000000'),
                textColor: val('gt-fps-text-color', '#ffffff'),
                borderRadius: val('gt-fps-radius', '4') + 'px',
                opacity: parseInt(val('gt-fps-opacity', '100'), 10) / 100,
                fontScale: parseInt(val('gt-fps-font-scale', '100'), 10) / 100,
                borderWidth: val('gt-fps-border-width', '0') + 'px',
                borderColor: val('gt-fps-border-color', '#10b981'),
                fontFamily: val('gt-fps-font-family', ''),
                shadow: val('gt-fps-shadow', '0') + 'px'
            },
            keys: {
                bgColor: val('gt-keys-bg-color', '#000000'),
                textColor: val('gt-keys-text-color', '#ffffff'),
                activeBgColor: val('gt-keys-active-bg-color', '#4bc277'),
                activeTextColor: val('gt-keys-active-text-color', '#ffffff'),
                activeColor: val('gt-keys-active-color', '#4bc277'),
                borderColor: val('gt-keys-border-color', '#3d3d3d'),
                borderRadius: val('gt-keys-radius', '12') + 'px',
                borderWidth: val('gt-keys-border-width', '2') + 'px',
                opacity: parseInt(val('gt-keys-opacity', '100'), 10) / 100,
                gap: val('gt-keys-gap', '10') + 'px',
                shadow: val('gt-keys-shadow', '6') + 'px',
                sizeScale: S.keys.size
            }
        };
    }

    function applyAdvancedStyle(settings) {
        if (!settings) return;
        // TIMER
        if (settings.timer && timerOverlay && timerDisplayEl) {
            const ts = settings.timer;
            timerOverlay.style.backgroundColor = ts.bgColor || '#000000';
            timerOverlay.style.borderRadius = ts.borderRadius || '0px';
            timerOverlay.style.opacity = ts.opacity !== undefined ? ts.opacity : 1;
            timerOverlay.style.borderWidth = ts.borderWidth || '0px';
            timerOverlay.style.borderColor = ts.borderColor || '#6366f1';
            timerOverlay.style.borderStyle = parseInt(ts.borderWidth) > 0 ? 'solid' : 'none';
            timerOverlay.style.boxShadow = parseInt(ts.shadow) > 0 ? `0 0 ${ts.shadow} rgba(0,0,0,0.5)` : 'none';
            timerDisplayEl.style.color = ts.textColor || '#FFFFFF';
            if (ts.fontFamily) timerDisplayEl.style.fontFamily = ts.fontFamily;
            const r = timerOverlay.getBoundingClientRect();
            updateFontSize(r.width || 225, r.height || 50);
        }
        // FPS
        if (settings.fps && fpsOverlay) {
            const fs = settings.fps;
            fpsOverlay.style.backgroundColor = fs.bgColor || '#000000';
            fpsOverlay.style.borderRadius = fs.borderRadius || '4px';
            fpsOverlay.style.opacity = fs.opacity !== undefined ? fs.opacity : 1;
            fpsOverlay.style.borderWidth = fs.borderWidth || '0px';
            fpsOverlay.style.borderColor = fs.borderColor || '#10b981';
            fpsOverlay.style.borderStyle = parseInt(fs.borderWidth) > 0 ? 'solid' : 'none';
            fpsOverlay.style.boxShadow = parseInt(fs.shadow) > 0 ? `0 0 ${fs.shadow} rgba(0,0,0,0.5)` : 'none';
            const valueEl = $('.fps-value', fpsOverlay);
            if (valueEl) {
                valueEl.style.color = fs.textColor || '#FFFFFF';
                if (fs.fontFamily) valueEl.style.fontFamily = fs.fontFamily;
            }
            const r = fpsOverlay.getBoundingClientRect();
            updateFpsFontSize(r.width || 120, r.height || 70);
        }
        // TOUCHES
        if (settings.keys && kpOverlay) {
            const ks = settings.keys;
            kpOverlay.style.setProperty('--key-bg', ks.bgColor || '#000000');
            kpOverlay.style.setProperty('--key-color', ks.textColor || '#ffffff');
            kpOverlay.style.setProperty('--key-border', ks.borderColor || '#3d3d3d');
            kpOverlay.style.setProperty('--key-active-bg', ks.activeBgColor || '#4bc277');
            kpOverlay.style.setProperty('--key-active-border', ks.activeColor || '#4bc277');
            kpOverlay.style.setProperty('--key-radius', ks.borderRadius || '12px');
            kpOverlay.style.setProperty('--key-border-width', ks.borderWidth || '2px');
            kpOverlay.style.setProperty('--key-gap', ks.gap || '10px');
            const shadowPx = parseInt(ks.shadow) || 0;
            if (shadowPx > 0) {
                kpOverlay.style.setProperty('--key-shadow', `0 ${shadowPx}px ${shadowPx * 2}px rgba(0,0,0,0.3)`);
                kpOverlay.style.setProperty('--key-active-shadow', `0 ${shadowPx}px ${shadowPx * 2}px rgba(75,194,119,0.4)`);
            } else {
                kpOverlay.style.setProperty('--key-shadow', 'none');
                kpOverlay.style.setProperty('--key-active-shadow', 'none');
            }
            kpOverlay.style.opacity = ks.opacity !== undefined ? ks.opacity : 1;
            if (ks.fontFamily) kpOverlay.style.setProperty('--key-font', ks.fontFamily);

            let activeStyle = document.getElementById('gt-key-active-style');
            if (!activeStyle) {
                activeStyle = document.createElement('style');
                activeStyle.id = 'gt-key-active-style';
                document.head.appendChild(activeStyle);
            }
            activeStyle.textContent = `
                #key-display-overlay .key.active { background: ${ks.activeBgColor || '#4bc277'} !important; border-color: ${ks.activeColor || '#4bc277'} !important; }
                #key-display-overlay .key.active span { color: ${ks.activeTextColor || '#ffffff'} !important; }`;

            const keyContainer = $('.key-container', kpOverlay);
            if (keyContainer) keyContainer.style.gap = `calc(${ks.gap || '10px'} * ${S.keys.size})`;
            $$('.key', kpOverlay).forEach(key => {
                key.style.background = ks.bgColor || '#000000';
                key.style.borderColor = ks.borderColor || '#3d3d3d';
                key.style.borderRadius = ks.borderRadius || '12px';
                key.style.borderWidth = ks.borderWidth || '2px';
                key.style.borderStyle = 'solid';
                key.style.boxShadow = shadowPx > 0 ? `0 ${shadowPx}px ${shadowPx * 2}px rgba(0,0,0,0.3)` : 'none';
                const span = key.querySelector('span');
                if (span) span.style.color = ks.textColor || '#ffffff';
            });
        }
    }

    function updateAdvLabels() {
        const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        const v = (id, d) => { const el = document.getElementById(id); return el ? el.value : d; };
        set('gt-val-timer-radius', v('gt-timer-radius', '0') + 'px');
        set('gt-val-timer-opacity', v('gt-timer-opacity', '100') + '%');
        set('gt-val-timer-font', v('gt-timer-font-scale', '100') + '%');
        set('gt-val-timer-border', v('gt-timer-border-width', '0') + 'px');
        set('gt-val-timer-shadow', v('gt-timer-shadow', '0') + 'px');
        set('gt-val-fps-radius', v('gt-fps-radius', '4') + 'px');
        set('gt-val-fps-opacity', v('gt-fps-opacity', '100') + '%');
        set('gt-val-fps-font', v('gt-fps-font-scale', '100') + '%');
        set('gt-val-fps-border', v('gt-fps-border-width', '0') + 'px');
        set('gt-val-fps-shadow', v('gt-fps-shadow', '0') + 'px');
        set('gt-val-keys-radius', v('gt-keys-radius', '12') + 'px');
        set('gt-val-keys-opacity', v('gt-keys-opacity', '100') + '%');
        set('gt-val-keys-size', v('gt-keys-size-scale', '100') + '%');
        set('gt-val-keys-border', v('gt-keys-border-width', '2') + 'px');
        set('gt-val-keys-shadow', v('gt-keys-shadow', '6') + 'px');
        set('gt-val-keys-gap', v('gt-keys-gap', '10') + 'px');
    }

    function saveAndApplyAdvanced() {
        S.style = collectAdvancedSettings();
        applyAdvancedStyle(S.style);
        updateAdvLabels();
        save();
    }

    function populateAdvancedInputs(settings) {
        const put = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined && val !== null) el.value = val; };
        const num = (v, def) => v !== undefined && v !== null ? String(Math.round(parseFloat(v) * (String(v).includes('px') || true ? 1 : 1))) : def;
        if (settings && settings.timer) {
            const t = settings.timer;
            put('gt-timer-bg-color', t.bgColor); put('gt-timer-text-color', t.textColor);
            put('gt-timer-radius', parseInt(t.borderRadius) || 0);
            put('gt-timer-opacity', Math.round((t.opacity !== undefined ? t.opacity : 1) * 100));
            put('gt-timer-font-scale', Math.round((t.fontScale || 1) * 100));
            put('gt-timer-border-width', parseInt(t.borderWidth) || 0);
            put('gt-timer-border-color', t.borderColor);
            put('gt-timer-font-family', t.fontFamily);
            put('gt-timer-shadow', parseInt(t.shadow) || 0);
        }
        if (settings && settings.fps) {
            const f = settings.fps;
            put('gt-fps-bg-color', f.bgColor); put('gt-fps-text-color', f.textColor);
            put('gt-fps-radius', parseInt(f.borderRadius) || 0);
            put('gt-fps-opacity', Math.round((f.opacity !== undefined ? f.opacity : 1) * 100));
            put('gt-fps-font-scale', Math.round((f.fontScale || 1) * 100));
            put('gt-fps-border-width', parseInt(f.borderWidth) || 0);
            put('gt-fps-border-color', f.borderColor);
            put('gt-fps-font-family', f.fontFamily);
            put('gt-fps-shadow', parseInt(f.shadow) || 0);
        }
        if (settings && settings.keys) {
            const k = settings.keys;
            put('gt-keys-bg-color', k.bgColor); put('gt-keys-text-color', k.textColor);
            put('gt-keys-active-bg-color', k.activeBgColor);
            put('gt-keys-active-text-color', k.activeTextColor);
            put('gt-keys-active-color', k.activeColor);
            put('gt-keys-border-color', k.borderColor);
            put('gt-keys-radius', parseInt(k.borderRadius) || 0);
            put('gt-keys-opacity', Math.round((k.opacity !== undefined ? k.opacity : 1) * 100));
            put('gt-keys-border-width', parseInt(k.borderWidth) || 0);
            put('gt-keys-gap', parseInt(k.gap) || 0);
            put('gt-keys-shadow', parseInt(k.shadow) || 0);
        }
        updateAdvLabels();
    }

    /* ====================== IMAGES DE FOND ====================== */
    function applyCustomBackground(element, dataUrl) {
        if (!element) return;
        if (element.id === 'key-display-overlay') {
            $$('.key', element).forEach(key => {
                if (dataUrl) {
                    key.style.setProperty('background-image', `url(${dataUrl})`);
                    key.style.setProperty('background-size', '100% 100%');
                    key.style.setProperty('background-color', 'transparent', 'important');
                    key.style.setProperty('border', '1px solid rgba(255,255,255,0.3)');
                } else {
                    key.style.removeProperty('background-image');
                    key.style.removeProperty('background-size');
                    if (S.style && S.style.keys) {
                        key.style.background = S.style.keys.bgColor || '#000000';
                        key.style.borderColor = S.style.keys.borderColor || '#3d3d3d';
                    } else {
                        key.style.removeProperty('background-color');
                        key.style.removeProperty('border');
                    }
                }
            });
            if (dataUrl) element.style.setProperty('background', 'transparent', 'important');
            else element.style.removeProperty('background');
            return;
        }
        if (dataUrl) {
            element.style.setProperty('background-image', `url(${dataUrl})`, 'important');
            element.style.setProperty('background-size', '100% 100%', 'important');
            element.style.setProperty('background-position', 'center', 'important');
            element.style.setProperty('background-repeat', 'no-repeat', 'important');
            element.style.setProperty('background-color', 'rgba(0,0,0,0.7)', 'important');
        } else {
            element.style.removeProperty('background-image');
            element.style.removeProperty('background-size');
            element.style.removeProperty('background-position');
            element.style.removeProperty('background-repeat');
            if (element.id === 'fps-monitor-overlay') element.style.setProperty('background-color', 'rgba(0,0,0,1.0)', 'important');
            else if (element.id === 'speedrun-timer-overlay') element.style.setProperty('background', '#000');
            else element.style.removeProperty('background-color');
            if (element.id === 'speedrun-timer-overlay' && S.style && S.style.timer) applyAdvancedStyle({ timer: S.style.timer });
            if (element.id === 'fps-monitor-overlay' && S.style && S.style.fps) applyAdvancedStyle({ fps: S.style.fps });
        }
    }

    function downscaleImage(file, maxDim, cb) {
        const reader = new FileReader();
        reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
                try {
                    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                    const w = Math.max(1, Math.round(img.width * scale));
                    const h = Math.max(1, Math.round(img.height * scale));
                    const canvas = document.createElement('canvas');
                    canvas.width = w; canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    cb(canvas.toDataURL('image/jpeg', 0.82));
                } catch (e) { cb(ev.target.result); }
            };
            img.onerror = () => cb(ev.target.result);
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    function setPreview(type, data) {
        const map = { timer: 'gt-preview-timer', fps: 'gt-preview-fps', keys: 'gt-preview-keys', keysActive: 'gt-preview-keys' };
        const el = document.getElementById(map[type]);
        if (!el) return;
        if (data) { el.style.backgroundImage = `url(${data})`; el.style.backgroundSize = 'cover'; }
        else { el.style.backgroundImage = 'none'; el.style.backgroundColor = 'transparent'; }
    }

    function bindBackgroundUpload(btnId, inputId, type) {
        const btn = document.getElementById(btnId), input = document.getElementById(inputId);
        if (!btn || !input) return;
        btn.addEventListener('click', () => input.click());
        input.addEventListener('change', (e) => {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            downscaleImage(f, 480, (data) => {
                S.backgrounds[type] = data;
                save();
                if (type === 'timer') applyCustomBackground(timerOverlay, data);
                if (type === 'fps') applyCustomBackground(fpsOverlay, data);
                if (type === 'keys') applyCustomBackground(kpOverlay, data);
                if (type === 'keysActive') { /* appliqué au keyup suivant */ if (kpOverlay) applyCustomBackground(kpOverlay, S.backgrounds.keys); }
                setPreview(type === 'keysActive' ? 'keysActive' : type, data);
                toast('Image appliquée ✓');
            });
            input.value = '';
        });
    }
    function resetBackground(type) {
        S.backgrounds[type] = null;
        save();
        if (type === 'timer') applyCustomBackground(timerOverlay, null);
        if (type === 'fps') applyCustomBackground(fpsOverlay, null);
        if (type === 'keys') { applyCustomBackground(kpOverlay, null); S.backgrounds.keysActive = null; }
        setPreview(type === 'keysActive' ? 'keysActive' : type, null);
        if (type === 'keys') setPreview('keys', null);
        toast('Fond réinitialisé');
    }

    /* ====================== SYNCHRO INTERFACE ====================== */
    function syncSwitches() {
        const t = $('#gt-toggleTimerSwitch'), f = $('#gt-toggleFpsSwitch'), k = $('#gt-toggleKeypressSwitch');
        if (t) t.checked = timerVisible;
        if (f) f.checked = fpsVisible;
        if (k) k.checked = kpVisible;
        const z = $('#gt-zqsdSwitch');
        if (z) z.checked = !!S.zqsd.active;
        const a = $('#gt-adblockSwitch');
        if (a) a.checked = !!S.adblock.active;
        const tri = $('#gt-tripleClickToggle');
        if (tri) tri.checked = !!S.triple.active;
    }
    function syncHotkeyUI() {
        $$('.gt-hotkey-btn', panel).forEach(b => b.classList.toggle('active', b.dataset.key === S.hotkey));
        const custom = $('#gt-customKeyInput');
        if (custom) {
            const isPreset = ['Control', 'Shift', 'Alt', 'Space'].includes(S.hotkey);
            custom.value = isPreset ? '' : S.hotkey;
        }
    }
    function syncLayoutThemeUI() {
        $$('.gt-layout-btn', panel).forEach(b => b.classList.toggle('active', b.dataset.layout === S.keys.layout));
        $$('.gt-theme-btn', panel).forEach(b => b.classList.toggle('active', b.dataset.theme === S.keys.theme));
    }

    /* ====================== INITIALISATION ====================== */
    function moveFixedUiToHtml() {
        const html = document.documentElement;
        ['gt-launcher', 'gt-backdrop', 'gt-panel', 'gt-toast'].forEach(id => {
            const el = document.getElementById(id);
            if (el && el.parentNode !== html) html.appendChild(el);
        });
    }

    function init() {
        moveFixedUiToHtml();

        /* --- Overlays --- */
        createTimerOverlay();
        createFpsOverlay();
        createKeypressOverlay();

        /* --- ZQSD --- */
        if (S.zqsd.active) activateZqsd();

        /* --- Volume --- */
        const vSl = $('#gt-volumeSlider'), vVal = $('#gt-volumeValue');
        if (vSl) {
            vSl.value = Math.round((S.volume || 1) * 100);
            if (vVal) vVal.textContent = Math.round((S.volume || 1) * 100) + '%';
            vSl.addEventListener('input', () => {
                const v = parseInt(vSl.value, 10);
                S.volume = v / 100;
                if (vVal) vVal.textContent = v + '%';
                sendVolume('EXT_SET_VOLUME', v / 100);
                save();
            });
        }
        sendVolume('EXT_INIT_VOLUME', S.volume);

        /* --- Adblock --- */
        S.adblock.session = 0;
        refreshAdblockStats();
        if (S.adblock.active) {
            adAllowed = true;
            injectAdblockCss();
            patchWindowOpen();
            scanAndRemoveAds(document);
            startAdObserver();
        }

        /* --- Résolution mémorisée --- */
        if (S.resolution.active) {
            const mode = S.resolution.mode || '608x1080';
            setTimeout(() => applyForcedResolution(mode, S.resolution.blackBars !== false, S.resolution.barsColor || '#000000'), 700);
        }

        /* --- Raccourci chrono --- */
        syncHotkeyUI();

        /* --- Switches dashboard --- */
        syncSwitches();
        $('#gt-toggleTimerSwitch').addEventListener('change', () => { if (timerVisible !== $('#gt-toggleTimerSwitch').checked) toggleTimerVisibility(); });
        $('#gt-toggleFpsSwitch').addEventListener('change', () => { toggleFpsOverlay(); syncSwitches(); });
        $('#gt-toggleKeypressSwitch').addEventListener('change', () => { toggleKeypress(); syncSwitches(); });

        /* --- Sélecteur de touche du chrono --- */
        $$('.gt-hotkey-btn', panel).forEach(btn => btn.addEventListener('click', () => {
            S.hotkey = btn.dataset.key;
            save();
            syncHotkeyUI();
            toast('Touche du chrono : ' + btn.textContent.trim());
        }));
        const customKey = $('#gt-customKeyInput');
        customKey.addEventListener('keydown', (e) => {
            e.preventDefault();
            let code = e.code;
            if (e.ctrlKey && !e.altKey && !e.metaKey) code = 'Control';
            else if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) code = 'Shift';
            else if (e.altKey) code = 'Alt';
            else if (code === 'Space') code = 'Space';
            S.hotkey = code;
            save();
            syncHotkeyUI();
            toast('Touche du chrono : ' + code);
        });

        /* --- Enregistrement --- */
        setRecButton(isRecording);
        $('#gt-recBtn').addEventListener('click', () => { isRecording ? stopScreenRecording() : startScreenRecording(); });

        /* --- Résolution --- */
        const resSel = $('#gt-resolutionSelect'), customRes = $('#gt-customResInputs');
        resSel.addEventListener('change', () => { customRes.style.display = resSel.value === 'custom' ? 'block' : 'none'; });
        $('#gt-activateResolution').addEventListener('click', () => {
            let mode = resSel.value;
            if (mode === 'custom') {
                const w = parseInt($('#gt-customWidth').value, 10), h = parseInt($('#gt-customHeight').value, 10);
                if (!isFinite(w) || !isFinite(h)) { toast('Entrez une largeur et une hauteur', false); return; }
                mode = w + 'x' + h;
            }
            applyForcedResolution(mode, $('#gt-blackBarsToggle').checked, $('#gt-barsColorPicker').value);
        });
        $('#gt-deactivateResolution').addEventListener('click', () => { if (resolutionForced || S.resolution.active) restoreNormalResolution(); });
        $('#gt-blackBarsToggle').checked = S.resolution.blackBars !== false;
        $('#gt-barsColorPicker').value = S.resolution.barsColor || '#000000';
        if (S.resolution.mode && RESOLUTION_CONFIGS[S.resolution.mode]) resSel.value = S.resolution.mode;

        /* --- Adblock UI --- */
        $('#gt-adblockSwitch').addEventListener('change', (e) => { e.target.checked ? enableAdblock() : disableAdblock(); });
        $('#gt-adResetBtn').addEventListener('click', () => {
            S.adblock.session = 0; S.adblock.total = 0; save(); refreshAdblockStats();
            toast('Stats réinitialisées');
        });

        /* --- Sauvegardes jeu --- */
        /* Découvre le chemin réel de la sauvegarde cloud du jeu
           (/idbfs/<guid>/Save/cloud — le guid dépend de l'environnement,
           il ne faut donc pas le coder en dur). Attend le boot du jeu. */
        function discoverCloudPath(maxWaitMs) {
            maxWaitMs = maxWaitMs || 45000;
            return new Promise((resolve) => {
                const t0 = Date.now();
                let done = false;
                const finish = (v) => { if (!done) { done = true; resolve(v); } };
                const attempt = () => {
                    if (Date.now() - t0 > maxWaitMs) return finish(null);
                    try {
                        const req = indexedDB.open('/idbfs');
                        req.onsuccess = () => {
                            const db = req.result;
                            try {
                                if (!db.objectStoreNames.contains('FILE_DATA')) { db.close(); return retry(); }
                                const tx = db.transaction('FILE_DATA', 'readonly');
                                const cr = tx.objectStore('FILE_DATA').openCursor();
                                let best = null;
                                cr.onsuccess = () => {
                                    const c = cr.result;
                                    if (!c) { db.close(); return best ? finish(best.key) : retry(); }
                                    if (typeof c.key === 'string' && c.key.endsWith('/Save/cloud')) {
                                        const ts = c.value && c.value.timestamp ? new Date(c.value.timestamp).getTime() : 0;
                                        if (!best || ts >= best.ts) best = { key: c.key, ts: ts };
                                    }
                                    c.continue();
                                };
                                cr.onerror = () => { db.close(); retry(); };
                            } catch (e) { try { db.close(); } catch (_) {} retry(); }
                        };
                        req.onerror = () => retry();
                    } catch (e) { retry(); }
                };
                const retry = () => setTimeout(attempt, 700);
                attempt();
            });
        }
        $('#gt-backup').addEventListener('click', doBackup);
        $('#gt-restore').addEventListener('click', doRestore);
        $('#gt-save100').addEventListener('click', () => {
            toast('Déblocage en cours — recherche de la sauvegarde du jeu…');
            discoverCloudPath().then((path) => {
                if (!path) { toast('Sauvegarde du jeu introuvable — lance le jeu puis réessaie', false); return; }
                window.__gtCloudPath = path;
                try {
                    if (typeof window.applySave100 === 'function') window.applySave100();
                    else applySave100();
                } catch (e) {
                    toast('Unlock impossible : ' + (e && e.message ? e.message : e), false);
                }
            });
        });
        $('#gt-cleanData').addEventListener('click', doCleanData);

        /* --- Vitesse du jeu --- */
        const gSp = $('#gt-gameSpeed'), gSpVal = $('#gt-gameSpeedValue');
        if (gSp) {
            const setSpeed = (v, persist) => {
                v = Math.min(10, Math.max(1, parseFloat(v) || 1));
                gSp.value = v;
                if (gSpVal) gSpVal.textContent = (v % 1 === 0 ? v : String(v).replace('.', ',')) + '×';
                if (window.__gtSpeed) window.__gtSpeed.factor = v;
                if (persist) { S.gameSpeed = v; save(); }
            };
            setSpeed(S.gameSpeed || 1, false);
            gSp.addEventListener('input', () => setSpeed(gSp.value, true));
            $$('.gt-presets [data-speed]', panel).forEach(btn =>
                btn.addEventListener('click', () => setSpeed(btn.dataset.speed, true)));
        }

        /* --- Liens villes --- */
        $$('.gt-city-link', panel).forEach(a => a.addEventListener('click', (e) => {
            e.preventDefault();
            const url = a.dataset.url;
            if (url) window.open(url, '_blank', 'noopener');
        }));

        /* --- ZQSD UI --- */
        const zk = S.zqsd.keys || {};
        $('#gt-upKey').value = zk.up || '';
        $('#gt-leftKey').value = zk.left || '';
        $('#gt-downKey').value = zk.down || '';
        $('#gt-rightKey').value = zk.right || '';
        $('#gt-saveZqsdKeys').addEventListener('click', () => {
            S.zqsd.keys = {
                up: ($('#gt-upKey').value || '').trim().toUpperCase(),
                left: ($('#gt-leftKey').value || '').trim().toUpperCase(),
                down: ($('#gt-downKey').value || '').trim().toUpperCase(),
                right: ($('#gt-rightKey').value || '').trim().toUpperCase()
            };
            S.zqsd.active = true;
            save();
            deactivateZqsd();
            activateZqsd();
            syncSwitches();
            toast('ZQSD appliqué ✓');
        });
        $('#gt-deactivateZqsd').addEventListener('click', () => {
            S.zqsd.active = false; save();
            deactivateZqsd();
            syncSwitches();
            toast('ZQSD désactivé');
        });
        $('#gt-zqsdSwitch').addEventListener('change', (e) => {
            S.zqsd.active = e.target.checked; save();
            if (e.target.checked) { activateZqsd(); toast('ZQSD activé'); }
            else { deactivateZqsd(); toast('ZQSD désactivé'); }
        });

        /* --- Triple clic --- */
        const triInput = $('#gt-tripleClickInput');
        const showTriKey = () => { triInput.value = S.triple.key || 'KeyF'; };
        showTriKey();
        triInput.addEventListener('keydown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            S.triple.key = e.code;
            save();
            showTriKey();
            triInput.blur();
            toast('Touche triple-clic : ' + e.code);
        });
        $('#gt-tripleClickToggle').addEventListener('change', (e) => {
            S.triple.active = e.target.checked; save();
            toast(e.target.checked ? 'Triple clic activé — survolez le jeu et appuyez sur ' + S.triple.key : 'Triple clic désactivé');
        });

        /* --- Classements --- */
        const timeInput = $('#gt-timeInput'), rankResult = $('#gt-rankResult');
        timeInput.addEventListener('input', () => {
            const ms = parseTimeToMillis(timeInput.value);
            if (isNaN(ms) || !timeInput.value.trim()) { rankResult.textContent = ''; return; }
            const r = rankOf(ms);
            rankResult.textContent = 'Rang : ' + r.name;
        });
        refreshBestRecord();
        $('#gt-resetRecord').addEventListener('click', () => {
            S.bestTime = null; save(); refreshBestRecord();
            toast('Record réinitialisé');
        });

        /* --- SoundCloud --- */
        $('#gt-soundcloudUrl').value = S.soundcloudUrl || DEFAULT_SC;
        $('#gt-loadSoundcloud').addEventListener('click', launchSoundCloud);
        $('#gt-stopSoundcloud').addEventListener('click', stopSoundCloud);
        const scVol = $('#gt-scVolumeSlider'), scVolVal = $('#gt-scVolumeValue');
        scVol.addEventListener('input', () => {
            scVolVal.textContent = scVol.value + '%';
            scPost('setVolume', parseInt(scVol.value, 10));
        });
        const scPlay = $('#gt-scPlayBtn');
        let scPlaying = true;
        scPlay.addEventListener('click', () => {
            scPost(scPlaying ? 'pause' : 'play');
            scPlaying = !scPlaying;
            scPlay.textContent = scPlaying ? '⏸' : '▶';
        });

        /* --- Style : layouts / thèmes --- */
        $$('.gt-layout-btn', panel).forEach(b => b.addEventListener('click', () => {
            setKeypressLayout(b.dataset.layout);
            syncLayoutThemeUI();
        }));
        $$('.gt-theme-btn', panel).forEach(b => b.addEventListener('click', () => {
            setKeypressTheme(b.dataset.theme);
            syncLayoutThemeUI();
        }));
        syncLayoutThemeUI();

        /* --- Couleurs du timer --- */
        ['running', 'paused', 'stopped'].forEach(state => {
            const el = document.getElementById('gt-color-' + state);
            if (!el) return;
            el.value = (S.timer.colors && S.timer.colors[state]) || '#ffffff';
            el.addEventListener('input', () => {
                S.timer.colors[state] = el.value;
                timerColors = clone(S.timer.colors);
                applyTimerColor();
                save();
            });
        });

        /* --- Images de fond --- */
        bindBackgroundUpload('gt-btn-upload-timer', 'gt-file-timer', 'timer');
        bindBackgroundUpload('gt-btn-upload-fps', 'gt-file-fps', 'fps');
        bindBackgroundUpload('gt-btn-upload-keys', 'gt-file-keys', 'keys');
        bindBackgroundUpload('gt-btn-upload-keys-active', 'gt-file-keys-active', 'keysActive');
        $('#gt-reset-timer').addEventListener('click', () => resetBackground('timer'));
        $('#gt-reset-fps').addEventListener('click', () => resetBackground('fps'));
        $('#gt-reset-keys').addEventListener('click', () => resetBackground('keys'));
        ['timer', 'fps', 'keys', 'keysActive'].forEach(t => { if (S.backgrounds[t]) setPreview(t, S.backgrounds[t]); });
        if (S.backgrounds.timer) applyCustomBackground(timerOverlay, S.backgrounds.timer);
        if (S.backgrounds.fps) applyCustomBackground(fpsOverlay, S.backgrounds.fps);
        if (S.backgrounds.keys) applyCustomBackground(kpOverlay, S.backgrounds.keys);

        /* --- Customisation avancée --- */
        if (S.style) populateAdvancedInputs(S.style);
        else populateAdvancedInputs(null);
        ADV_IDS.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            if (id === 'gt-keys-size-scale') {
                el.addEventListener('input', () => {
                    applyKeypressSize(parseInt(el.value, 10) / 100);
                    saveAndApplyAdvanced();
                });
            } else {
                el.addEventListener('input', saveAndApplyAdvanced);
            }
        });
        if (S.style) applyAdvancedStyle(S.style);

        $('#gt-resetAllCustom').addEventListener('click', () => {
            if (!confirm('Réinitialiser TOUTE la customisation ?')) return;
            S.style = null;
            S.backgrounds = { timer: null, fps: null, keys: null, keysActive: null };
            S.timer.colors = clone(DEFAULTS.timer.colors);
            S.keys.size = 1;
            save();
            // remise à zéro des champs
            Object.keys(ADV_DEFAULTS).forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = ADV_DEFAULTS[id];
            });
            ['timer', 'fps', 'keys', 'keysActive'].forEach(t => setPreview(t, null));
            applyCustomBackground(timerOverlay, null);
            applyCustomBackground(fpsOverlay, null);
            applyCustomBackground(kpOverlay, null);
            // nettoyage des styles inline
            if (timerOverlay) {
                ['background-color', 'border-radius', 'opacity', 'border-width', 'border-color', 'border-style', 'box-shadow'].forEach(p => timerOverlay.style.removeProperty(p));
            }
            if (timerDisplayEl) ['color', 'font-family', 'font-size'].forEach(p => timerDisplayEl.style.removeProperty(p));
            if (fpsOverlay) {
                ['background-color', 'border-radius', 'opacity', 'border-width', 'border-color', 'border-style', 'box-shadow'].forEach(p => fpsOverlay.style.removeProperty(p));
                const v = $('.fps-value', fpsOverlay);
                if (v) ['color', 'font-family', 'font-size'].forEach(p => v.style.removeProperty(p));
            }
            if (kpOverlay) {
                ['--key-bg', '--key-color', '--key-border', '--key-active-bg', '--key-active-border',
                 '--key-radius', '--key-border-width', '--key-gap', '--key-shadow', '--key-active-shadow',
                 '--key-font', 'opacity', 'background'].forEach(p => kpOverlay.style.removeProperty(p));
                $$('.key', kpOverlay).forEach(k => k.removeAttribute('style'));
                const kc = $('.key-container', kpOverlay);
                if (kc) kc.style.removeProperty('gap');
            }
            const act = document.getElementById('gt-key-active-style');
            if (act) act.remove();
            applyThemeToTimer();
            applyKeypressSize(1);
            updateAdvLabels();
            ['running', 'paused', 'stopped'].forEach(state => {
                const el = document.getElementById('gt-color-' + state);
                if (el) el.value = '#ffffff';
            });
            timerColors = clone(DEFAULTS.timer.colors);
            applyTimerColor();
            toast('Customisation réinitialisée ✓');
        });

        /* --- Onglet mémorisé --- */
        const tabId = 'gt-' + (S.tab || 'dashboard');
        if (document.getElementById(tabId)) switchTab(tabId);

        /* --- Premier lancement --- */
        if (!S.seen) {
            S.seen = true;
            save();
            setTimeout(() => toast('🎮 Gaming Tools intégré — Ctrl+Shift+G pour ouvrir le panneau'), 900);
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

})();
