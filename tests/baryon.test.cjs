/*
 * Baryon end-to-end checks: runs the real sky_patch_interactive.html in
 * headless Chromium and verifies the sonification logic, routing, dataset
 * loading, keyboard shortcuts and the audio safety ceiling.
 *
 *   cd tests && npm install && npm test
 *
 * Uses the browser installed by Playwright (`npx playwright install chromium`)
 * or the executable in $BARYON_CHROMIUM.
 */
'use strict';
const path = require('path');
const fs = require('fs');
let pw;
try { pw = require('playwright'); } catch (e) { pw = require('playwright-core'); }

const PAGE = 'file://' + path.resolve(__dirname, '..', 'sky_patch_interactive.html');
const CSV  = fs.readFileSync(path.resolve(__dirname, '..', 'galaxy_catalog.csv'), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (info !== undefined ? '  → ' + JSON.stringify(info) : '')); }
}

// Tap every connection into an AudioDestinationNode with an AnalyserNode so
// the test can read the exact samples that leave the app.
const TAP = () => {
  const orig = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = orig.call(this, dest, ...rest);
    if (typeof AudioDestinationNode !== 'undefined' && dest instanceof AudioDestinationNode) {
      const an = this.context.createAnalyser();
      an.fftSize = 32768;
      orig.call(this, an);
      window.__testTap = an;
    }
    return r;
  };
  localStorage.setItem('baryon.tour.seen', '1');
};

(async () => {
  const launch = { args: ['--autoplay-policy=no-user-gesture-required'] };
  if (process.env.BARYON_CHROMIUM) launch.executablePath = process.env.BARYON_CHROMIUM;
  const browser = await pw.chromium.launch(launch);
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 4).join(' | ')));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(TAP);
  await page.goto(PAGE);
  await page.waitForTimeout(500);

  console.log('Boot');
  const boot = await page.evaluate(() => ({ all: ALL_RECS.length, cat: cat.length }));
  check('embedded catalogue hydrated (6377 rows)', boot.all === 6377, boot);
  check('default 1° field has galaxies', boot.cat > 100, boot);

  console.log('0 · works out of the box');
  const oob = await page.evaluate(async () => {
    const played = []; const orig = window.__oscPlayNote;
    window.__oscPlayNote = function (g, label, dur, forced) { played.push(label); return orig.apply(this, arguments); };
    const g = cat[40], pt = project(g.ra_deg, g.dec_deg), r = canvas.getBoundingClientRect();
    const ev = (type) => canvas.dispatchEvent(new MouseEvent(type, { clientX: r.left + pt[0], clientY: r.top + pt[1], bubbles: true }));
    ev('mousemove'); ev('click');
    window.__oscPlayNote = orig;
    const S = __sonifState();
    const f = cat.slice(0, 200).map(x => __sonifCompute(x).freq);
    const fm = cat.slice(0, 200).map(x => __sonifCompute(x).fmtF1);
    return { played, active: S.active, groups: S.groups.length, mode: S.groups[0].mode, name: S.groups[0].lr.name, nIn: S.groups[0].inputs.length, nOut: S.groups[0].outputs.length,
             distinct: new Set(f.map(v => Math.round(v))).size, vowels: new Set(fm.map(v => Math.round(v / 50))).size,
             notes: document.getElementById('oscActive').getAttribute('aria-pressed'),
             offBtn: !document.getElementById('sonifOff').hidden, applyHidden: document.getElementById('sonifApply').hidden };
  });
  check('a first click on a galaxy plays it, no set-up', oob.played.length === 1, oob);
  check('out of the box group 1 is the ready-made “Singing galaxies” model, on, and galaxies differ in pitch and vowel',
    oob.active && oob.groups === 1 && oob.mode === 'lr' && /vowels$/.test(oob.name) && oob.nIn === 22 && oob.nOut === 31 && oob.distinct > 50 && oob.vowels > 4 && oob.offBtn && oob.applyHidden, oob);
  check('route notes are on by default', oob.notes === 'true', oob.notes);

  console.log('0b · what each part of the sound tells you, on the main screen');
  const sk = await page.evaluate(() => {
    const K = document.getElementById('soundKey');
    return { visible: !!K && K.offsetParent !== null, head: K.querySelector('.sk__head').textContent, rows: __soundKey.rows(),
             name: K.querySelector('.sk__select').value, sw: K.querySelector('.sk__switch').getAttribute('aria-checked') };
  });
  check('a small key on the sky names the model, has a switch, and lists what each part of the sound follows',
    sk.visible && /What each part of the sound tells you/.test(sk.head) && sk.name === 'vowels' && sk.sw === 'true'
    && sk.rows.length === 5 && sk.rows[0].part === 'Vowel' && sk.rows[0].follows === 'age of its stars' && sk.rows[1].part === 'Pitch', sk);
  await page.click('#soundKey .sk__switch');
  const offState = await page.evaluate(() => [__sonifActive(), document.querySelector('#soundKey .sk__switch').getAttribute('aria-checked')]);
  await page.click('#soundKey .sk__switch');
  check('the switch turns the mapping off and on', offState[0] === false && offState[1] === 'false' && await page.evaluate(() => __sonifActive()), offState);
  const teachCheck = async () => { await page.waitForTimeout(400); const r = await page.evaluate(() => document.getElementById('sonifPanel').classList.contains('open') && __sonifState().groups.length === 1 && __sonifState().groups[0].mode === 'lr'); await page.click('#sonifClose'); await page.waitForTimeout(300); return r; };
  await page.click('#soundKey .sk__teach');
  const viaLink = await teachCheck();
  await page.selectOption('#soundKey .sk__select', '__teach');
  const viaPick = await teachCheck();
  const pickBack = await page.evaluate(() => document.querySelector('#soundKey .sk__select').value);
  check('the key leads into Teach, from its link and from “Teach your own model…” in the dropdown', viaLink && viaPick && pickBack === 'vowels', [viaLink, viaPick, pickBack]);
  await page.selectOption('#soundKey .sk__select', 'strings');
  const picked = await page.evaluate(() => { const S = __sonifState(); return { groups: S.groups.length, preset: S.groups[0].lr.preset && S.groups[0].lr.preset.id, parts: __soundKey.rows().map(r => r.part) }; });
  check('the dropdown loads another ready-made model into the same group', picked.groups === 1 && picked.preset === 'strings' && picked.parts[0] === 'Instrument', picked);
  const undo = page.locator('#hciToastStack .hciToast button:text-is("Undo")');
  const hadUndo = await undo.count();
  await undo.first().click(); await page.waitForTimeout(300);
  const undone = await page.evaluate(() => ({ preset: __sonifState().groups[0].lr.preset.id, sel: document.querySelector('#soundKey .sk__select').value }));
  check('a model chosen from the dropdown can be undone from its message', hadUndo === 1 && undone.preset === 'vowels' && undone.sel === 'vowels', [hadUndo, undone]);
  await page.focus('#soundKey .sk__item >> nth=2 >> button'); await page.keyboard.press('Enter'); await page.waitForTimeout(100);
  const focusKept = await page.evaluate(() => { const a = document.activeElement; return !!a && a.classList.contains('sk__line') && a.getAttribute('aria-expanded') === 'true'; });
  await page.keyboard.press('Enter');
  check('the keyboard stays on a line of the key after opening it', focusKept, focusKept);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.click('#soundKey .sk__item >> nth=1 >> button');
  const more = await page.textContent('#soundKey .sk__more');
  check('a line opens to the full rule', /Pitch follows stellar mass/.test(more) && /Stellar mass:/.test(more), more);
  await page.click('#soundKey .sk__fold');
  const foldedKey = await page.evaluate(() => document.querySelector('#soundKey .sk__body') === null);
  await page.click('#soundKey .sk__fold');
  check('the key folds to one line and opens again', foldedKey && await page.evaluate(() => !!document.querySelector('#soundKey .sk__body')), foldedKey);
  const sw = await page.evaluate(() => { const S = __sonifState(); __lrEasy.loadPreset(S.groups[0], 'strings'); __soundKey.refresh(); const r = __soundKey.rows(); __lrEasy.loadPreset(S.groups[0], 'vowels'); __soundKey.refresh(); return r.map(x => x.part); });
  check('the key follows the model Teach loads', sw[0] === 'Instrument', sw);

  console.log('0c · every slider shows its exact value and takes a typed one');
  const nums = await page.evaluate(() => { const rs = [...document.querySelectorAll('input[type=range]:not([data-out])')];
    return { sliders: rs.length, boxes: rs.filter(r => r.id && document.querySelector(`.num-entry[data-for="${r.id}"]`)).length,
             unit: document.querySelector('.num-entry[data-for="oscFreq"]').nextElementSibling.textContent }; });
  check('each fixed slider has a number box with its unit', nums.sliders > 30 && nums.boxes === nums.sliders && nums.unit === 'Hz', nums);
  const typed = await page.evaluate(() => {
    const set = (id, v) => { const n = document.querySelector(`.num-entry[data-for="${id}"]`); const before = n.value; n.value = v; n.dispatchEvent(new Event('change', { bubbles: true })); return before; };
    const b = [set('oscFreq', '261.6256'), set('fmtF1', '437.25'), set('fmtB1', '3.14159'), set('envA', '0.01234')];
    const o = __oscReadAll();
    const got = { freq: o.freq, f1: o.fmtF1, b1: o.fmtB1, a: o.envA, shown: document.querySelector('.num-entry[data-for="oscFreq"]').value,
                  said: document.getElementById('oscFreq').getAttribute('aria-valuetext') };
    // the slider itself still moves in whole steps from the keyboard
    const r = document.getElementById('oscFreq'); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    got.arrow = __oscReadAll().freq;
    set('oscFreq', b[0]); set('fmtF1', b[1]); set('fmtB1', b[2]); set('envA', b[3]);
    return { got, back: __oscReadAll().freq }; });
  check('a typed value goes to the sound exactly, with no rounding to the slider’s steps',
    typed.got.freq === 261.6256 && typed.got.f1 === 437.25 && typed.got.b1 === 3.14159 && typed.got.a === 0.01234 && typed.got.shown === '261.6256'
    && typed.got.said === '261.6256 Hz' && typed.got.arrow === 263 && typed.back === 220, typed);
  await page.click('#mlLR'); await page.waitForTimeout(400);
  const fine = await page.evaluate(() => { document.querySelector('#sonifPanel [data-role="fine"]').open = true;
    const n = document.querySelector('#sonifPanel .num-entry[data-exact="freq"]'); n.value = '261.6256'; n.dispatchEvent(new Event('change', { bubbles: true }));
    return { shown: n.value, said: document.querySelector('#sonifPanel input[data-out="freq"]').getAttribute('aria-valuetext') }; });
  check('Teach’s fine-tuning shows and takes exact values too', fine.shown === '261.6256' && /261\.6256 Hz$/.test(fine.said), fine);
  await page.click('#sonifClose'); await page.waitForTimeout(300);

  console.log('1 · single-input mapping is no longer constant');
  const f1 = await page.evaluate(() => {
    const out = {};
    for (const mode of ['direct', 'graph']) {
      const g = __sonifNewGroup(); g.mode = mode; g.inputs = ['redshift']; g.outputs = ['fmtF1'];
      g.normalize = true;            // even if someone forces it on, N = 1 must not normalise
      const st = __sonifState(); st.groups = [g]; st.active = true;
      const vals = ALL_RECS.slice(0, 400).map(r => __sonifCompute(r).fmtF1);
      out[mode] = { distinct: new Set(vals.map(v => v.toFixed(3))).size, min: Math.min(...vals), max: Math.max(...vals) };
    }
    out.defaultMode = __sonifNewGroup().mode; out.defaultNorm = __sonifNewGroup().normalize;
    return out;
  });
  check('new groups default to Direct, normalise off', f1.defaultMode === 'direct' && f1.defaultNorm === false, f1);
  check('direct redshift→F1 varies across galaxies', f1.direct.distinct > 100 && f1.direct.max > f1.direct.min * 4, f1.direct);
  check('graph N=1 ignores normalise and varies', f1.graph.distinct > 100, f1.graph);

  console.log('2 · Direct mode pairs are independent');
  const f2 = await page.evaluate(() => {
    const g = __sonifNewGroup(); g.inputs = ['redshift', 'mag_r']; g.outputs = ['freq', 'amp'];
    const st = __sonifState(); st.groups = [g]; st.active = true;
    let maxErr = 0;
    for (const r of ALL_RECS.slice(0, 300)) {
      const o = __sonifCompute(r);
      const ef = __sonifUnitToOutput(inputUnit(sonifInputDef('redshift'), r), 'freq');
      const ea = __sonifUnitToOutput(inputUnit(sonifInputDef('mag_r'), r), 'amp');
      maxErr = Math.max(maxErr, Math.abs(o.freq - ef) / ef, Math.abs(o.amp - ea) / Math.max(ea, 1e-9));
    }
    return { maxErr };
  });
  check('each output depends only on its own input', f2.maxErr < 1e-12, f2);

  console.log('3 · flux inputs use data-driven log ranges');
  const f3 = await page.evaluate(() => {
    const res = {};
    for (const id of ['flux_g', 'flux_r', 'flux_i', 'flux_z']) {
      const d = sonifInputDef(id);
      const t = ALL_RECS.map(r => inputUnit(d, r));
      const sat = t.filter(v => v >= 1).length / t.length;
      const mean = t.reduce((a, b) => a + b, 0) / t.length;
      const sd = Math.sqrt(t.reduce((a, b) => a + (b - mean) ** 2, 0) / t.length);
      res[id] = { sat: +sat.toFixed(3), sd: +sd.toFixed(3) };
    }
    return res;
  });
  check('r/i/z/g flux no longer saturate (≤ 1.5 % at ceiling) and spread', Object.values(f3).every(v => v.sat <= 0.015 && v.sd > 0.1), f3);

  console.log('4 · RA / Dec use the dataset extent');
  const f4 = await page.evaluate(() => {
    const ra = ALL_RECS.map(r => inputUnit(sonifInputDef('ra'), r));
    const dec = ALL_RECS.map(r => inputUnit(sonifInputDef('dec'), r));
    return { raMin: Math.min(...ra), raMax: Math.max(...ra), decMin: Math.min(...dec), decMax: Math.max(...dec) };
  });
  check('RA spans [0,1] across the catalogue', f4.raMin === 0 && f4.raMax === 1, f4);
  check('Dec spans [0,1] across the catalogue', f4.decMin === 0 && f4.decMax === 1, f4);

  console.log('5 · perceptual output scales (and LR in that space)');
  const f5 = await page.evaluate(() => {
    const u = __sonifUnitToOutput;
    return {
      f0: u(0, 'freq'), f02: u(0.2, 'freq'), f1: u(1, 'freq'),
      a0: u(0, 'amp'), a05: u(0.5, 'amp'), a1: u(1, 'amp'),
      F1mid: u(0.5, 'fmtF1'), envA: u(0.5, 'envA')
    };
  });
  check('freq: 55 Hz, one octave per 0.2, 1760 Hz', Math.abs(f5.f0 - 55) < 1e-9 && Math.abs(f5.f02 - 110) < 1e-9 && Math.abs(f5.f1 - 1760) < 1e-9, f5);
  check('amp: silence, −24 dB, 0 dB', f5.a0 === 0 && Math.abs(f5.a05 - Math.pow(10, -24 / 20)) < 1e-12 && f5.a1 === 1, f5);
  check('formant mid-point is the geometric mean', Math.abs(f5.F1mid - Math.sqrt(80 * 6000)) < 1e-9, f5);
  check('times stay linear', Math.abs(f5.envA - 1) < 1e-12, f5);
  const lr = await page.evaluate(() => {
    // Ground truth: frequency rises exactly one octave per 0.25 of normalised redshift.
    const g = __sonifNewGroup(); g.mode = 'lr'; g.inputs = ['redshift']; g.outputs = ['freq'];
    g.lr.ridge = 0;                // exact fit: no shrinkage
    const d = sonifInputDef('redshift');
    for (const r of ALL_RECS.slice(0, 40)) {
      const t = inputUnit(d, r);
      g.lr.dataset.push({ in: { redshift: d.get(r) }, out: { freq: 110 * Math.pow(2, 4 * t) } });
    }
    const m = __lrTrain(g);
    const st = __sonifState(); st.groups = [g]; st.active = true;
    let maxRel = 0;
    for (const r of ALL_RECS.slice(100, 400)) {
      const t = inputUnit(d, r);
      const want = 110 * Math.pow(2, 4 * t);
      maxRel = Math.max(maxRel, Math.abs(__sonifCompute(r).freq - want) / want);
    }
    const ser = JSON.parse(JSON.stringify(__lrSerialize(g)));
    const g2 = __sonifNewGroup(); __lrLoad(g2, ser);
    const same = ALL_RECS.slice(0, 50).every(r => { st.groups = [g2]; const a = __sonifCompute(r).freq; st.groups = [g]; return Math.abs(a - __sonifCompute(r).freq) < 1e-9; });
    // v1 file (native-space, no scales) must still load and run.
    const v1 = { format: 'sdss-sonif-lr', inputIds: ['redshift'], outputIds: ['freq'],
                 inputRanges: { redshift: { lo: 0, hi: 0.3 } }, weights: [[220], [1000]] };
    const g3 = __sonifNewGroup(); __lrLoad(g3, v1); st.groups = [g3];
    const rec = ALL_RECS[0];
    const v1val = __sonifCompute(rec).freq, v1want = Math.min(1760, 220 + 1000 * Math.min(1, rec.redshift / 0.3));
    return { r2: m.r2[0], maxRel, version: ser.version, same, v1ok: Math.abs(v1val - v1want) < 1e-9 };
  });
  check('LR learns an exponential pitch law exactly (log-space training)', lr.r2 > 0.999999 && lr.maxRel < 1e-6, lr);
  check('LR save/load (v2) round-trips', lr.version === 2 && lr.same, lr);
  check('LR v1 model files still load and play as trained', lr.v1ok, lr);

  console.log('6 · galaxy timbre is the observed SED');
  const f6 = await page.evaluate(() => {
    let maxErr = 0;
    const cen = [], col = [];
    for (const r of ALL_RECS) {
      const h = r._harm, fz = Math.pow(10, -0.4 * r.mag_z), fu = Math.pow(10, -0.4 * r.mag_u);
      const fmax = Math.max(...[r.mag_u, r.mag_g, r.mag_r, r.mag_i, r.mag_z].map(m => Math.pow(10, -0.4 * m)));
      // H1 = z band, H16 = u band, relative to the brightest band (all bands are sampled exactly or bracketed)
      maxErr = Math.max(maxErr, Math.abs(h[15] / h[0] - fu / fz));
      let s = 0, w = 0; for (let k = 0; k < 16; k++) { s += (k + 1) * h[k]; w += h[k]; }
      cen.push(s / w); col.push(r.mag_u - r.mag_r);
    }
    const n = cen.length, mc = cen.reduce((a, b) => a + b) / n, mu = col.reduce((a, b) => a + b) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxy += (cen[i] - mc) * (col[i] - mu); sxx += (cen[i] - mc) ** 2; syy += (col[i] - mu) ** 2; }
    return { maxErr, corr: sxy / Math.sqrt(sxx * syy), labels: SED_HARM_BAND };
  });
  check('H16/H1 equals the u/z flux-density ratio', f6.maxErr < 1e-5, f6.maxErr);
  check('bluer galaxies (smaller u−r) sound brighter (centroid ↔ colour r < −0.9)', f6.corr < -0.9, f6.corr);

  console.log('7 · routes survive pan / zoom');
  const f7 = await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // Two galaxies near the field centre, so a 0.1° pan keeps the route in view.
    const byDist = cat.slice().sort((a, b) => Math.hypot(a.ra_deg - RA0, a.dec_deg - DEC0) - Math.hypot(b.ra_deg - RA0, b.dec_deg - DEC0));
    const a = byDist[0], b = byDist[8];
    setRouteEndpoint('start', a); setRouteEndpoint('end', b);
    let planned = null;
    window.addEventListener('baryon:route-planned', e => { planned = e.detail; }, { once: true });
    document.getElementById('btnPlan').click();
    await sleep(300);
    const plan = routeActive;
    const ok = (p) => p.path && p.path.every((i, k) => cat[i] === p.recs[k]);
    const before = ok(plan);
    // pan by 0.1° in RA (route stays in view)
    elRa.value = (+elRa.value + 0.1).toFixed(4); renderFromForm();
    const afterSmall = ok(plan);
    // pan far away (route leaves the field)
    elRa.value = (+elRa.value + 3).toFixed(4); renderFromForm();
    const outOfView = plan.path === null && routeActive === plan;
    // and back
    elRa.value = (+elRa.value - 3.1).toFixed(4); renderFromForm();
    const restored = ok(plan);
    return { planned, before, afterSmall, outOfView, restored, stops: plan.recs.length };
  });
  check('route planned (event reports success)', f7.planned && f7.planned.ok, f7.planned);
  check('route indices follow their galaxies after a small pan', f7.before && f7.afterSmall, f7);
  check('route out of view is kept but disabled', f7.outOfView, f7);
  check('route is restored when back in view', f7.restored, f7);

  console.log('7b · route in three clicks');
  const quick = await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    resetRouteState();
    const byDist = cat.slice().sort((a, b) => Math.hypot(a.ra_deg - RA0, a.dec_deg - DEC0) - Math.hypot(b.ra_deg - RA0, b.dec_deg - DEC0));
    __routeArm('start');
    setRouteEndpoint('start', byDist[0]);
    const armedEnd = routeArm === 'end';
    setRouteEndpoint('end', byDist[7]);            // both ends → plans by itself
    await sleep(300);
    const planned = __routeState().planned;
    resetRouteState();
    routeStart = byDist[0]; routeEnd = byDist[7];
    document.getElementById('btnGo').click();        // Start with nothing planned → plans, then plays
    await sleep(400);
    const st = __routeState();
    stopRoutePlayback();
    return { armedEnd, planned, running: st.running, plannedAfterStart: st.planned };
  });
  check('picking the start arms the end; both ends plan automatically', quick.armedEnd && quick.planned > 0, quick);
  check('Start plans and plays in one press', quick.running && quick.plannedAfterStart > 0, quick);

  console.log('9 · keyboard + audio status');
  await page.click('#c', { position: { x: 5, y: 5 } });
  await page.keyboard.press('Space');
  await page.waitForTimeout(250);
  const sp1 = await page.evaluate(() => __routeState().running);
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  const sp2 = await page.evaluate(() => __routeState().running);
  check('Space starts and pauses the route', sp1 === true && sp2 === false, { sp1, sp2 });
  await page.evaluate(() => __audioEnsure());
  await page.waitForTimeout(1300);
  const lab0 = await page.textContent('#hciAudioLabel');
  await page.keyboard.press('m');
  await page.waitForTimeout(100);
  const m1 = await page.evaluate(() => __audioIsMuted());
  const lab1 = await page.textContent('#hciAudioLabel');
  await page.keyboard.press('m');
  await page.waitForTimeout(100);
  const m2 = await page.evaluate(() => __audioIsMuted());
  check('status strip reads the real AudioContext (live)', lab0 === 'audio: live', lab0);
  check('M mutes and unmutes', m1 === true && m2 === false && lab1 === 'audio: muted', { m1, m2, lab1 });

  console.log('10 · output never exceeds the cap');
  for (const cap of [-12, -20, -6]) {
    const r = await page.evaluate(async (cap) => {
      const sleep = ms => new Promise(res => setTimeout(res, ms));
      __audioSetCapDb(cap);
      // Let earlier notes and the analyser's 0.68 s window clear completely.
      await sleep(1500);
      // Worst case: full amplitude, three +24 dB formant boosts, no sonification map.
      for (const id of ['fmtB1', 'fmtB2', 'fmtB3']) { const e = document.getElementById(id); e.value = 24; e.dispatchEvent(new Event('input')); }
      const amp = document.getElementById('oscAmp'); amp.value = 1; amp.dispatchEvent(new Event('input'));
      __sonifState().active = false;
      const tap = window.__testTap, buf = new Float32Array(tap.fftSize);
      let peak = 0, held = 0;
      for (let i = 0; i < 6; i++) {
        __oscPlayNote(ALL_RECS[i * 50], 'test', 0.6);
        for (let k = 0; k < 4; k++) {
          await sleep(120);
          tap.getFloatTimeDomainData(buf);
          let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v));
          peak = Math.max(peak, p); held = Math.max(held, p);
        }
      }
      return { cap, peak, peakDb: 20 * Math.log10(peak), capLin: Math.pow(10, cap / 20) };
    }, cap);
    check(`cap ${cap} dBFS: no sample above the cap`, r.peak <= r.capLin * (1 + 1e-6), r);
    check(`cap ${cap} dBFS: loud material reaches the cap (limiter, not silence)`, r.peakDb > cap - 3, r);
  }
  const capDefault = await page.evaluate(() => [__audioCapDefaultDb, document.getElementById('sndCap').value]);
  check('default cap is −12 dBFS in code and UI', capDefault[0] === -12 && capDefault[1] === '-12', capDefault);

  console.log('11 · Linear Regression group: teach by example, inside Data → sound mapping');
  await page.reload(); await page.waitForTimeout(500);
  check('there is one sonification path (no separate teacher button or panel)',
    (await page.locator('#mlTeach').count()) === 0 && (await page.locator('#teachPanel').count()) === 0);
  await page.click('#mlSem'); await page.waitForTimeout(200);
  await page.click('#sonifReset');     // start from an empty group (the default one is a ready-made model)
  check('Reset all groups clears the default mapping and switches it off', await page.evaluate(() => !__sonifActive() && __sonifState().groups[0].inputs.length === 0 && document.getElementById('sonifOff').hidden));
  const G1 = '#sonifGroups .sgroup >> nth=0';
  const F = G1 + ' >> .lr-front';
  await page.click(G1 + ' >> .sg-mode button[data-m="lr"]');
  await page.click('#mlLR'); await page.waitForTimeout(250);   // the guided page is Teach; Map is the expert view
  check('with nothing chosen it asks, in plain words, what the model should look at', /First: what should the model look at\?/.test(await page.textContent(F)) && (await page.locator(F + ' >> [data-act="in-all5"]').count()) === 1);
  const chipCounts = await page.evaluate(() => [document.querySelectorAll('#sonifGroups .ic .chip').length, document.querySelectorAll('#sonifGroups .oc .chip').length,
    document.querySelector('#sonifGroups .ic .chip').tagName, document.querySelector('#sonifGroups .ic .chip').title]);
  check('all 22 inputs and 31 outputs stay available, as buttons with plain-language tooltips',
    chipCounts[0] === 22 && chipCounts[1] === 31 && chipCounts[2] === 'BUTTON' && /: /.test(chipCounts[3]), chipCounts);
  // chips are the expert wiring: pressed under Map, then back to the guided page
  const chip = async (box, label) => { await page.click('#mlSem'); await page.waitForTimeout(150);
    await page.click(`${G1} >> .${box} .chip:text-is("${label}")`); await page.click('#mlLR'); await page.waitForTimeout(250); };
  await chip('ic', 'redshift z'); await chip('oc', 'Base frequency');
  const alike = await page.textContent(F + ' >> [data-role="alike"]');
  check('warns when galaxies in view would all sound alike', /nearly the same “Distance”/.test(alike), alike);
  await page.click(F + ' >> [data-act="showall"]');
  check('…and one click shows the whole catalogue', await page.evaluate(() => cat.length > 5000 && !document.querySelector('#sonifGroups [data-role="alike"]')));
  await page.click(F + ' >> [data-act="learn"]');
  check('learning says how many examples are still needed', /Add 2 more examples first/.test(await page.textContent(F + ' >> [data-focus="err"]')));
  const setSlider = async (id, v) => page.fill(`${F} >> input[data-out="${id}"]`, String(+(+v).toFixed(2)));
  const grp0 = () => page.evaluate(() => { const g = __sonifState().groups[0]; return { n: g.lr.dataset.length, rows: g.lr.dataset.map(r => ({ name: r.name, in: r.in, out: r.out })),
    trained: g.lr.trained, W: g.lr.W ? g.lr.W.map(r => Array.from(r)) : null, easy: __lrEasy.state(g), inputs: g.inputs, outputs: g.outputs }; });
  await setSlider('freq', 0.2); await page.click(F + ' >> [data-act="add"]');
  await setSlider('freq', 0.9); await page.click(F + ' >> [data-act="add"]');
  const one = await grp0();
  const tUnits = await page.evaluate(() => __sonifState().groups[0].lr.dataset.map(r => normaliseWithRange(r.in.redshift, INPUT_STATS.redshift)));
  check('examples go into the group’s own dataset; offered galaxies contrast', one.n === 2 && Math.abs(tUnits[1] - tUnits[0]) > 0.5 && one.rows[0].out.freq < one.rows[1].out.freq, { tUnits, rows: one.rows });
  await page.click(F + ' >> [data-act="learn"]');
  const learned1 = await page.textContent(F + ' >> .teach__learned');
  check('says the learned rule in plain words', /Distance: from near to far, it moves (strongly|clearly) toward “high”/.test(learned1), learned1);
  // change / remove
  await page.click(F + ' >> .teach__examples li >> nth=0 >> [data-act="change"]');
  await setSlider('freq', 0.5); await page.click(F + ' >> [data-act="savechange"]');
  const ch = await page.evaluate(() => __sonifOutputToUnit(__sonifState().groups[0].lr.dataset[0].out.freq, 'freq'));
  check('an example can be changed', Math.abs(ch - 0.5) < 0.011, ch);
  check('…and the card says the model must learn again', /learn again to update/.test(await page.textContent(F + ' >> [data-role="learnstate"]')));
  await page.click(F + ' >> .teach__examples li >> nth=1 >> [data-act="remove"]');
  await page.click(F + ' >> .teach__examples li >> nth=0 >> [data-act="remove"]');
  check('examples can be removed', (await grp0()).n === 0);
  // several inputs, several outputs: chosen with the card's own chips
  await chip('ic', 'colour g−r'); await chip('ic', 'Sérsic n');
  await chip('oc', 'Amplitude'); await chip('oc', 'Release');
  check('needs K+1 examples and says why', /You chose 3 inputs, so at least 4 examples are needed/.test(await page.textContent(F + ' >> [data-role="count"]')));
  for (let i = 0; i < 6; i++) {
    const v = await page.evaluate(() => { const st = __lrEasy.state(__sonifState().groups[0]); const g = ALL_RECS.find(r => r.sdss_name === st.galaxy);
      return { z: inputUnit(sonifInputDef('redshift'), g), c: inputUnit(sonifInputDef('gr'), g) }; });
    await setSlider('freq', v.z); await setSlider('amp', 1 - v.c); await setSlider('envR', 0.1);
    await page.click(F + ' >> [data-act="add"]');
  }
  await page.click(F + ' >> [data-act="learn"]');
  const multi = await grp0();
  const Wm = multi.W;   // rows: bias, redshift, gr, sersic; cols: freq, amp, envR
  check('multi-input model recovers which input drives which output',
    multi.trained && multi.easy.upToDate && Wm[1][0] > 0.8 && Wm[2][1] < -0.8 && Math.abs(Wm[2][0]) < 0.15 && Math.abs(Wm[1][1]) < 0.15 && Math.abs(Wm[3][0]) < 0.15 && Math.abs(Wm[1][2]) < 0.05, Wm);
  const cards = await page.locator(F + ' >> .teach__learned').allTextContents();
  check('explains every output: who moves it, which way, how strongly',
    cards.length === 3 && /Distance: from near to far, it moves strongly toward “high”/.test(cards[0]) && /Shape: hardly changes it/.test(cards[0]) &&
    /Colour: from blue to red, it moves strongly toward “quiet”/.test(cards[1]) && /about the same setting/.test(cards[2]), cards);
  const tryTxt = await page.textContent(F + ' >> [data-role="tryouts"]');
  check('“Try any galaxy” says what the model chooses for it', /Pitch:/.test(tryTxt) && /Loudness:/.test(tryTxt) && /Ringing out:/.test(tryTxt), tryTxt);
  check('learning switches the mapping on by itself', /The mapping is on/.test(await page.textContent(F + ' >> [data-role="use"]')));
  await page.click('#sonifOff');
  check('“turn off” switches it off and offers Apply & activate again', await page.evaluate(() => !__sonifActive() && !document.getElementById('sonifApply').hidden));
  await page.click(F + ' >> [data-act="activate"]');
  const use = await page.evaluate(() => {
    const sorted = ALL_RECS.slice().sort((a, b) => a.redshift - b.redshift);
    const near = sorted[Math.floor(sorted.length * 0.1)], far = sorted[Math.floor(sorted.length * 0.9)];
    return { active: __sonifActive(), status: document.getElementById('sonifStatus').textContent,
             nearF: __sonifCompute(near).freq, farF: __sonifCompute(far).freq, keys: Object.keys(__sonifCompute(near)).sort() };
  });
  check('Apply & activate makes clicked galaxies follow the taught model', use.active && /^on · .*lr/.test(use.status) && use.farF > use.nearF * 2 && use.keys.join() === 'amp,envR,freq', use);
  // the Advanced table is the same data
  const adv = await page.evaluate(() => { const d = document.querySelector('#sonifGroups .lr-adv'); d.open = true;
    return { rows: d.querySelectorAll('.lr-ds-body tr').length, metrics: d.querySelector('.lr-metrics').textContent }; });
  check('Advanced shows the same examples as a table, with metrics', adv.rows === 6 && /status: trained/.test(adv.metrics), adv);
  // model file round trip through the engine's own format
  const rt = await page.evaluate(() => {
    const S = __sonifState(); const file = JSON.parse(JSON.stringify(__lrSerialize(S.groups[0])));
    const g2 = __sonifNewGroup(); __lrLoad(g2, file); S.groups.push(g2); __sonifRefresh();
    return { v: file.version, names: g2.lr.dataset.every(r => typeof r.name === 'string'), n: g2.lr.dataset.length };
  });
  await page.waitForTimeout(150);
  const F2 = '#sonifGroups .sgroup >> nth=1 >> .lr-front';
  const cards2 = await page.locator(F2 + ' >> .teach__learned').allTextContents();
  check('a saved model re-opens in another group with its examples and its explanation',
    rt.v === 2 && rt.names && rt.n === 6 && cards2.length === 3 && /Distance: from near to far/.test(cards2[0]), { rt, n: cards2.length });
  await page.evaluate(() => { const S = __sonifState(); S.groups.length = 1; S.active = false; __sonifRefresh(); });

  console.log('12 · ready-made Linear Regression models');
  const presetFiles = ['portrait', 'body', 'life', 'depth', 'vowels', 'vowels-distance', 'orchestra', 'strings', 'voices'].map(id => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'models', id + '.lr.json'), 'utf8')));
  check('nine model files: all 22 inputs, all 31 outputs, trained on every valid galaxy, hold-out recorded',
    presetFiles.every(f => f.version === 2 && f.inputIds.length === 22 && f.outputIds.length === 31 && f.preset.trainedOn > 6000 &&
      f.weights.length === 23 && f.dataset.length >= 23 && Array.isArray(f.preset.holdout.r2) && f.preset.rules.length >= 2),
    presetFiles.map(f => [f.inputIds.length, f.outputIds.length, f.preset.trainedOn, f.dataset.length]));
  const genOk = presetFiles.every(f => { const o = f.outputIds; const r2 = f.metrics.r2, ho = f.preset.holdout.r2;
    return o.every((id, i) => /^h\d/.test(id) || r2[i] === null || ho[i] === null || (r2[i] - ho[i]) < 0.12) && r2[o.indexOf('freq')] > 0.8; });
  check('models generalise: R² on unseen galaxies stays within 0.12 of the fit; pitch rule R² > 0.8', genOk);
  await page.reload(); await page.waitForTimeout(500);
  await page.click('#mlSem'); await page.waitForTimeout(200);
  await page.click('#sonifReset');
  await page.click(G1 + ' >> .sg-mode button[data-m="lr"]');
  await page.click('#mlLR'); await page.waitForTimeout(250);   // the guided page is Teach; Map is the expert view
  const nPresetBtns = await page.locator(G1 + ' >> [data-role="presets"] button[data-act^="preset-"]:not([data-act="preset-undo"])').count();
  check('the Linear Regression group offers the nine ready-made models', nPresetBtns === 9, nPresetBtns);
  await page.click(G1 + ' >> [data-act="preset-portrait"]');
  const pr = await page.evaluate((file) => {
    const S = __sonifState(), g = S.groups[0];
    const valid = ALL_RECS.filter(x => x._raw.lm > 6 && x._raw.d4 > 0.5 && x._raw.vd >= 10 && x._raw.vd <= 500);
    const byMass = valid.slice().sort((a, b) => a._raw.lm - b._raw.lm);
    const lowM = byMass.slice(0, 300), highM = byMass.slice(-300);
    const mean = (arr, k) => arr.reduce((s, x) => s + __sonifCompute(x)[k], 0) / arr.length;
    const sameW = JSON.stringify(g.lr.W.map(r => Array.from(r))) === JSON.stringify(file.weights);
    return { active: S.active, n: [g.inputs.length, g.outputs.length, g.lr.dataset.length], title: g.lr.preset && g.lr.preset.title, sameW,
             fLow: mean(lowM, 'freq'), fHigh: mean(highM, 'freq'), keys: Object.keys(__sonifCompute(valid[0])).length,
             design: !!document.querySelector('#sonifGroups [data-role="design"]'), listed: document.querySelectorAll('#sonifGroups .teach__examples li').length,
             more: (document.querySelector('#sonifGroups [data-role="more"]') || {}).textContent };
  }, presetFiles[0]);
  check('loading one fills the group (22 → 31), switches the mapping on and equals the model file',
    pr.active && pr.n[0] === 22 && pr.n[1] === 31 && pr.title === 'Galaxy portrait' && pr.sameW && pr.keys === 31, pr);
  check('“Galaxy portrait”: massive galaxies really sound lower than low-mass ones', pr.fLow > pr.fHigh * 1.5, [pr.fLow, pr.fHigh]);
  check('the card shows what the model was taught and keeps the list short', pr.design && pr.listed === 20 && /20 more examples/.test(pr.more || ''), pr);
  const meaning = await page.evaluate((files) => {
    const kinds = ['measured', 'direct', 'enlarged', 'pairing'], Q = window.__galaxyQuantities;
    const bad = [];
    for (const f of files) for (const r of f.preset.rules)
      if (!r.part || !Q[r.q] || !kinds.includes(r.kind) || !Array.isArray(r.outs) || !r.outs.length) bad.push(f.preset.id + ':' + r.out);
    // every output a model sets is covered by one of its rules: no part of the sound goes unexplained
    const uncovered = files.map(f => [f.preset.id, f.outputIds.filter(id => !f.preset.rules.some(r => r.outs.includes(id)))]).filter(x => x[1].length);
    const list = document.querySelector('#sonifGroups [data-role="presets"] [data-role="rules"]');
    const items = list ? [...list.querySelectorAll('.teach__rulelist li')].map(li => li.querySelector('.teach__rulehead').textContent) : [];
    const depthPitch = files.find(f => f.preset.id === 'depth').preset.rules.find(r => r.out === 'freq');
    const stringsSum = files.find(f => f.preset.id === 'strings').preset.summary;
    const g = ALL_RECS.find(x => x._raw.lm > 6 && x._raw.d4 > 0.5 && x._raw.vd >= 10 && x._raw.ha > 50);
    const why = window.__soundWhy(g);
    return { bad, uncovered, items, enlarged: depthPitch.kind === 'enlarged' && /at most about \d+ %/.test(depthPitch.text) && /enlarged/.test(depthPitch.text),
             stringsPitch: /age of the stars sets the pitch/.test(stringsSum) && /brightness the loudness/.test(stringsSum),
             why: why ? why.innerText : '' };
  }, presetFiles);
  check('every rule of every model says which part of the sound, which measurement and what kind of link; every one of the 31 controls is covered',
    meaning.bad.length === 0 && meaning.uncovered.length === 0, meaning);
  check('a loaded model lists what each part of the sound tells you', meaning.items.length === 14 && /^Pitch ← stellar mass/.test(meaning.items[0]) && meaning.items.some(t => /^Overtones 1–16/.test(t)), meaning.items);
  check('redshift → pitch is labelled a real effect, enlarged, with its true size; summaries name pitch and loudness too', meaning.enlarged && meaning.stringsPitch, meaning);
  check('the galaxy card says why a galaxy sounds as it does: value, measurement, place in the catalogue',
    /Why it sounds like this/i.test(meaning.why) && /Pitch: \d+ Hz/.test(meaning.why) && /stellar mass: .* billion Suns/.test(meaning.why) && /than \d+ % of the galaxies/.test(meaning.why), meaning.why);
  await page.click(G1 + ' >> [data-act="preset-depth"]');
  const dp = await page.evaluate(() => {
    const sorted = ALL_RECS.slice().sort((a, b) => a.redshift - b.redshift);
    const near = sorted.slice(100, 400), far = sorted.slice(-400, -100);
    const mean = (arr, k) => arr.reduce((s, x) => s + __sonifCompute(x)[k], 0) / arr.length;
    return { fNear: mean(near, 'freq'), fFar: mean(far, 'freq'), rNear: mean(near, 'envR'), rFar: mean(far, 'envR') };
  });
  check('“Distance and depth”: far galaxies sound lower and ring longer', dp.fNear > dp.fFar * 1.5 && dp.rFar > dp.rNear * 2, dp);
  await page.click(G1 + ' >> [data-act="preset-undo"]');
  check('loading a ready-made model can be undone', await page.evaluate(() => __sonifState().groups[0].lr.preset.id === 'portrait'));
  await page.click(G1 + ' >> [data-act="preset-vowels"]');
  const vw = await page.evaluate(() => {
    const valid = ALL_RECS.filter(x => x._raw.d4 > 0.5 && x._raw.lm > 6 && x._raw.vd >= 10 && x._raw.vd <= 500).sort((a, b) => a._raw.d4 - b._raw.d4);
    const young = valid.slice(0, 300), old = valid.slice(-300);
    const mean = (arr, k) => arr.reduce((s, x) => s + __sonifCompute(x)[k], 0) / arr.length;
    return { F1y: mean(young, 'fmtF1'), F1o: mean(old, 'fmtF1'), F2y: mean(young, 'fmtF2'), F2o: mean(old, 'fmtF2'), B: mean(old, 'fmtB1') };
  });
  // “I” = 270 / 2290 Hz, “A” = 730 / 1090 Hz
  check('“Singing galaxies”: the youngest sing close to “I”, the oldest close to “A”',
    vw.F1y < 400 && vw.F2y > 1800 && vw.F1o > 600 && vw.F2o < 1400 && Math.abs(vw.B - 15) < 0.5, vw);
  await page.click(G1 + ' >> [data-act="preset-voices"]');
  const vc = await page.evaluate(() => { const s = ALL_RECS.slice().sort((a, b) => a.redshift - b.redshift); const near = s.slice(100, 400), far = s.slice(-400, -100);
    const mean = (arr, k) => arr.reduce((a, x) => a + __sonifCompute(x)[k], 0) / arr.length;
    return { rNear: mean(near, 'envR'), rFar: mean(far, 'envR'), aNear: mean(near, 'amp'), aFar: mean(far, 'amp') }; });
  check('“Near and far”: near galaxies warm and close, far ones a faint long echo', vc.rFar > vc.rNear * 3 && vc.aNear > vc.aFar * 3, vc);

  console.log('13 · Linear Regression is easy to find');
  await page.reload(); await page.waitForTimeout(500);
  const topBtn = await page.textContent('#mlLR');
  const topTitle = await page.getAttribute('#mlLR', 'title');
  check('a plainly named rail button leads to it', /Teach/.test(topBtn) && /Linear Regression/.test(topTitle), [topBtn, topTitle]);
  await page.click('#mlLR'); await page.waitForTimeout(300);
  const found = await page.evaluate(() => {
    const S = __sonifState(); const i = S.groups.findIndex(g => g.mode === 'lr');
    const cardEl = document.querySelectorAll('#sonifGroups .sgroup')[i];
    const r = cardEl.querySelector('[data-role="presets"]').getBoundingClientRect();
    const pb = document.querySelector('#sonifPanel .panel__body').getBoundingClientRect();
    return { open: document.getElementById('sonifPanel').classList.contains('open'), lrIndex: i, groups: S.groups.length,
             keptDefault: S.groups.length === 1,
             visible: r.top >= pb.top - 4 && r.top < pb.bottom, focusInCard: cardEl.contains(document.activeElement),
             hint: cardEl.querySelector('.sg-modehint').textContent };
  });
  check('it opens the mapping panel with group 1 in Linear Regression mode (no extra group) in view and focused',
    found.open && found.lrIndex === 0 && found.keptDefault && found.visible && found.focusInCard && /works out the rule itself/.test(found.hint), found);
  await page.click('#sonifClose');
  check('the navigation rail has Teach and Map side by side', /Teach/.test(await page.textContent('#mlLR')) && /Map/.test(await page.textContent('#mlSem')));
  await page.click('#mlSem'); await page.waitForTimeout(200);
  const quickBtns = await page.locator('#sonifQuick button').allTextContents();
  check('the mapping panel starts with ready-made models and “Teach by example”', quickBtns.length === 10 && quickBtns[0] === 'Galaxy portrait' && quickBtns.includes('Singing galaxies: I – E – A') && /Teach by example/.test(quickBtns[9]), quickBtns);
  await page.click('#sonifQuick button >> nth=3');   // Distance and depth
  const viaQuick = await page.evaluate(() => { const S = __sonifState(); const g = S.groups.find(x => x.mode === 'lr');
    return { preset: g.lr.preset && g.lr.preset.id, active: S.active, lrGroups: S.groups.filter(x => x.mode === 'lr').length }; });
  check('one click on a ready-made model loads it into that same group and switches it on', viaQuick.preset === 'depth' && viaQuick.active && viaQuick.lrGroups === 1, viaQuick);
  const hints = await page.locator('#sonifGroups .sg-modehint').allTextContents();
  await page.click('#sonifGroups .sgroup >> nth=0 >> .sg-mode button[data-m="direct"]');
  const hints2 = await page.locator('#sonifGroups .sg-modehint').allTextContents();
  check('still one group; its mode line says what the mode does and points to Linear Regression', hints.length === 1 && /works out the rule itself/.test(hints[0]) && hints2.length === 1 && /wire it yourself/.test(hints2[0]), [hints, hints2]);

  console.log('14 · teaching your own model: galaxy filters and named sound choices');
  await page.reload(); await page.waitForTimeout(500);
  await page.click('#mlLR'); await page.waitForTimeout(300);
  const L1 = '#sonifGroups .sgroup >> nth=0';
  const LF = L1 + ' >> .lr-front';
  const tv = await page.evaluate(() => {
    const P = document.getElementById('sonifPanel'), vis = (q) => { const e = P.querySelector(q); return !!e && e.offsetParent !== null; };
    return { teach: P.classList.contains('is-teach'), title: document.getElementById('sonifTitle').textContent.trim(),
             quick: vis('#sonifQuick'), addGroup: vis('#sonifAddGroup'), chipsBox: vis('.sgroup .grid-2'), modes: vis('.sgroup .sg-mode'),
             guide: vis('[data-role="guide"]'), paths: P.querySelectorAll('[data-role="guide"] .teach__path').length,
             steps: [...P.querySelectorAll('[data-role="guide"] .teach__steps li')].map(li => li.textContent),
             current: (P.querySelector('[data-role="guide"] li[aria-current="step"] .teach__steptitle') || {}).textContent || '',
             next: P.querySelector('[data-role="next"]').textContent, mini: vis('.teach__mini'),
             rail: document.getElementById('mlLR').classList.contains('is-active') && !document.getElementById('mlSem').classList.contains('is-active') };
  });
  check('Teach opens as its own page of the same panel: titled “Teach by example”, wiring and other groups out of the way',
    tv.teach && tv.title === 'Teach by example' && !tv.quick && !tv.addGroup && !tv.chipsBox && !tv.modes && tv.rail, tv);
  check('…with a guide on top: two ways in, four steps with their state, and what to do next',
    tv.guide && tv.paths === 2 && tv.steps.length === 4 && /What should it listen to\?22 chosen/.test(tv.steps[0]) && /Learn.*Learned/.test(tv.steps[2]) && /Listen.*On/.test(tv.steps[3])
    && tv.current === '' && /Singing galaxies: I – E – A” is loaded and on/.test(tv.next) && tv.mini, tv);
  await page.click(LF.replace(' >> .lr-front', '') + ' >> [data-role="guide"] [data-act="go-1"]');
  await page.waitForTimeout(1500);   // smooth scroll past the loaded model's rule list
  const went = await page.evaluate(() => { const h = document.querySelector('#sonifGroups [data-step="1"]'), pb = document.querySelector('#sonifPanel .panel__body').getBoundingClientRect(), r = h.getBoundingClientRect();
    return { focused: document.activeElement === h, inView: r.top >= pb.top - 2 && r.top < pb.top + pb.height / 2 }; });
  check('a step in the guide takes you to that step', went.focused && went.inView, went);
  // group 1 still holds an earlier model: start from nothing to teach from scratch
  await page.click(LF + ' >> [data-act="startover"]');
  const empty = await page.evaluate(() => { const g = __sonifState().groups[0], P = document.getElementById('sonifPanel');
    return { inputs: g.inputs.length, outputs: g.outputs.length, rows: g.lr.dataset.length, ask: /First: what should the model look at\?/.test(P.querySelector('.lr-front').textContent),
             later: [...P.querySelectorAll('.lr-front .teach__q.is-later')].map(h => h.textContent), current: P.querySelector('[data-role="guide"] li[aria-current="step"] .teach__steptitle').textContent,
             undo: !!P.querySelector('[data-act="preset-undo"]') }; });
  check('“Start over” empties the model (undoable); the later steps stay visible as what comes next',
    empty.inputs === 0 && empty.outputs === 0 && empty.rows === 0 && empty.ask && empty.later.length === 3 && empty.current === 'What should it listen to?' && empty.undo, empty);
  await page.click(LF + ' >> [data-act="in-redshift"]');
  check('a measurement is chosen with one press and shown as chosen', await page.evaluate(() => __sonifState().groups[0].inputs.join() === 'redshift'
    && document.querySelector('#sonifGroups [data-act="in-redshift"]').getAttribute('aria-pressed') === 'true'));
  await page.click(LF + ' >> [data-act="in-redshift"]');
  check('…and removed with another', await page.evaluate(() => __sonifState().groups[0].inputs.length === 0));
  await page.click(LF + ' >> [data-act="chips"]');
  const full = await page.evaluate(() => { const box = document.querySelector('#sonifGroups .sgroup .grid-2');
    return { shown: box.offsetParent !== null, ic: box.querySelectorAll('.ic .chip').length, oc: box.querySelectorAll('.oc .chip').length }; });
  check('every one of the 22 measurements and 31 sound controls is one press away', full.shown && full.ic === 22 && full.oc === 31, full);
  await page.click(LF + ' >> [data-act="chips"]');
  await page.click(LF + ' >> [data-act="in-all5"]');
  const afterIn = await page.evaluate(() => __sonifState().groups[0].inputs.join());
  check('“All five” picks distance, brightness, colour, size and shape as inputs', afterIn === 'redshift,flux_r,gr,R50,sersic', afterIn);
  await page.click(LF + ' >> [data-act="showall"]').catch(() => {});
  await page.evaluate(() => document.getElementById('camFit').click());
  await page.waitForTimeout(400);
  const facets = await page.locator(LF + ' >> [data-role="filter"] .teach__facet-label').allTextContents();
  check('filters cover appearance and physics in plain words', ['Distance', 'Brightness', 'Colour', 'Size in the sky', 'Shape', 'Activity', 'Mass of its stars', 'Age of its stars'].every(x => facets.includes(x)), facets);
  // kind 1: blue galaxies that are forming stars → vowel A, high, plucked
  await page.click(LF + ' >> [data-act="f-colour-0"]');
  await page.click(LF + ' >> [data-act="f-type-0"]');
  const flt = await page.evaluate(() => {
    const g = __sonifState().groups[0], cur = ALL_RECS.find(r => r.sdss_name === __lrEasy.state(g).galaxy);
    return { count: document.querySelector('#sonifGroups [data-role="filter-count"]').textContent, ringed: (window.__skyHighlight || []).length,
             curBlue: inputUnit(sonifInputDef('gr'), cur) < 1 / 3, curSF: [1, 2].includes(cur._raw.bp),
             allMatch: (window.__skyHighlight || []).every(x => inputUnit(sonifInputDef('gr'), x) < 1 / 3 && [1, 2].includes(x._raw.bp)) };
  });
  check('a filter narrows the offered galaxy and rings the matching ones in the sky', /galaxies in view match \(colour: blue, activity: forming stars\)/.test(flt.count) && flt.ringed > 50 && flt.curBlue && flt.curSF && flt.allMatch, flt);
  const pick = async (key, i) => { await page.click(`${LF} >> [data-act="p-${key}-${i}"]`); await page.waitForTimeout(60); };
  await pick('vowel', 0); await pick('pitch', 4); await pick('shape', 3);      // A · High · Pluck
  const afterChoice = await page.evaluate(() => { const g = __sonifState().groups[0]; return { outs: g.outputs.slice(), fine: document.querySelector('#sonifGroups [data-role="fine"] summary').textContent }; });
  check('choosing “A”, “High”, “Pluck” adds the 9 formant, pitch and 4 envelope outputs by itself', afterChoice.outs.length === 14 && afterChoice.outs.includes('fmtF2') && afterChoice.outs.includes('freq') && afterChoice.outs.includes('envR') && /Fine-tune each control \(14\)/.test(afterChoice.fine), afterChoice);
  await page.click(LF + ' >> [data-act="addbulk"]');
  // kind 2: red galaxies without emission lines → vowel U, low, swell
  await page.click(LF + ' >> [data-act="f-colour-2"]');
  await page.click(LF + ' >> [data-act="f-type-3"]');
  await pick('vowel', 4); await pick('pitch', 2); await pick('shape', 8);      // U · Low · Swell
  await page.click(LF + ' >> [data-act="addbulk"]');
  const two = await page.evaluate(() => { const g = __sonifState().groups[0]; const d = g.lr.dataset;
    return { n: d.length, firstA: Math.round(d[0].out.fmtF1), lastU: Math.round(d[d.length - 1].out.fmtF1), f0: Math.round(d[0].out.freq), f1: Math.round(d[d.length - 1].out.freq), named: d.every(r => !!r.name) }; });
  check('two kinds of galaxy, 20 examples each, carry their own vowel and pitch', two.n === 40 && two.firstA === 730 && two.lastU === 300 && two.f0 === 440 && two.f1 === 110 && two.named, two);
  await page.click(LF + ' >> [data-act="f-clear"]');
  await page.click(LF + ' >> [data-act="learn"]');
  const taught = await page.evaluate(() => {
    const S = __sonifState(), g = S.groups[0];
    const blueSF = ALL_RECS.filter(x => inputUnit(sonifInputDef('gr'), x) < 1 / 3 && [1, 2].includes(x._raw.bp));
    const redQ  = ALL_RECS.filter(x => inputUnit(sonifInputDef('gr'), x) > 2 / 3 && x._raw.bp === -1);
    const mean = (arr, k) => arr.reduce((a, x) => a + __sonifComputeGroup(g, x)[k], 0) / arr.length;
    return { trained: g.lr.trained, active: S.active, nBlue: blueSF.length, nRed: redQ.length,
             fBlue: mean(blueSF, 'freq'), fRed: mean(redQ, 'freq'), F1Blue: mean(blueSF, 'fmtF1'), F1Red: mean(redQ, 'fmtF1'),
             aBlue: mean(blueSF, 'envA'), aRed: mean(redQ, 'envA') };
  });
  check('the taught model generalises to ALL such galaxies: blue star-formers high / “A” / plucked, red quiet ones low / “U” / swelling',
    taught.trained && taught.active && taught.fBlue > taught.fRed * 1.8 && taught.F1Blue > taught.F1Red * 1.5 && taught.aRed > taught.aBlue * 5, taught);
  // the galaxy's own spectrum as tone
  await pick('tone', 11);
  const own = await page.evaluate(() => { const g = __sonifState().groups[0]; return g.outputs.filter(id => /^h\d/.test(id)).length; });
  check('“The galaxy’s own spectrum” adds the 16 overtone outputs', own === 16, own);
  const vow = await page.locator(LF + ' >> [data-act^="p-vowel-"]').allTextContents();
  check('vowels A E I O U (and Ö, Ü, dotless I, and more) are offered by name', ['A', 'E', 'I', 'O', 'U', 'Ö', 'Ü'].every(v => vow.includes(v)) && vow.length >= 13, vow);
  const counts = await page.evaluate(() => { const c = {}; document.querySelectorAll('#sonifGroups .lr-front [data-act^="p-"]').forEach(b => { const k = b.getAttribute('data-act').split('-')[1]; c[k] = (c[k] || 0) + 1; });
    c.kinds = document.querySelectorAll('#sonifGroups .lr-front [data-act^="kind-"]').length; return c; });
  check('a wide range of named choices: instruments, characters, notes, shapes, resonances, tones, kinds of galaxy',
    counts.instrument >= 15 && counts.character >= 8 && counts.pitch >= 7 && counts.note >= 18 && counts.loud >= 5 && counts.shape >= 11 &&
    counts.reson >= 7 && counts.tone >= 12 && counts.kinds >= 13, counts);
  await pick('instrument', 2);   // Violin
  const violin = await page.evaluate(() => { const g = __sonifState().groups[0]; const b = document.querySelector('#sonifGroups [data-act="p-instrument-2"]');
    return { outs: g.outputs.length, pressed: b.getAttribute('aria-pressed'), vowelStill: !!document.querySelector('#sonifGroups [data-act^="p-vowel-"][aria-pressed="true"]') }; });
  check('an instrument sets note shape, tone and resonance together (and un-highlights the vowel it replaced)', violin.outs === 30 && violin.pressed === 'true' && !violin.vowelStill, violin);
  await page.click(LF + ' >> [data-act="kind-1"]');   // Red quiet ellipticals
  const kind = await page.evaluate(() => ({ txt: document.querySelector('#sonifGroups [data-role="filter-count"]').textContent,
    ok: (window.__skyHighlight || []).length > 20 && (window.__skyHighlight || []).every(x => x._raw.bp === -1 && inputUnit(sonifInputDef('gr'), x) > 2 / 3 && inputUnit(sonifInputDef('sersic'), x) > 2 / 3) }));
  check('a ready-made kind of galaxy sets its filters in one press', /colour: red, shape: packed \(ball-like\), activity: no emission lines/.test(kind.txt) && kind.ok, kind);
  await page.click('#mlSem'); await page.waitForTimeout(200);
  const mapView = await page.evaluate(() => { const P = document.getElementById('sonifPanel');
    return { open: P.classList.contains('open'), teach: P.classList.contains('is-teach'), title: document.getElementById('sonifTitle').textContent.trim(),
             chips: P.querySelector('.sgroup .grid-2').offsetParent !== null, modes: P.querySelector('.sgroup .sg-mode').offsetParent !== null }; });
  check('“Map” shows the same group as wiring again, without closing the drawer', mapView.open && !mapView.teach && mapView.title === 'Data → sound mapping' && mapView.chips && mapView.modes, mapView);
  const expert = await page.evaluate(() => { const card = document.querySelector('#sonifPanel .sgroup.is-lr');
    const vis = (q) => { const e = card.querySelector(q); return !!e && e.offsetParent !== null; };
    const grid = card.querySelector('.grid-2').getBoundingClientRect().top - card.getBoundingClientRect().top;
    return { guide: vis('.lr-top'), steps: vis('.lr-front'), chips: vis('.grid-2'), gridTop: Math.round(grid), adv: card.querySelector('.lr-adv').open, ds: vis('.lr-ds-wrap'), link: vis('.sg-guided') }; });
  check('Map is the expert view: inputs, outputs and the model in numbers come first, the guided page is one press away in Teach',
    !expert.guide && !expert.steps && expert.chips && expert.gridTop < 300 && expert.adv && expert.ds && expert.link, expert);
  await page.click('#sonifPanel .sgroup.is-lr .lr-adv > summary'); await page.waitForTimeout(150);
  await page.click('#sonifPanel .sgroup.is-lr .ic .chip >> nth=0'); await page.waitForTimeout(200);   // any redraw
  const advKept = await page.evaluate(() => document.querySelector('#sonifPanel .sgroup.is-lr .lr-adv').open);
  await page.click('#sonifPanel .sgroup.is-lr .ic .chip >> nth=0'); await page.waitForTimeout(150);
  await page.click('#mlLR'); await page.waitForTimeout(300);
  const advTeach = await page.evaluate(() => document.querySelector('#sonifPanel .sgroup.is-lr .lr-adv').open);
  await page.click('#mlSem'); await page.waitForTimeout(300);
  check('the numbers section stays closed once closed under Map, and is closed under Teach until asked for', advKept === false && advTeach === false, [advKept, advTeach]);
  await page.click('#sonifReset');
  const starts = await page.locator('#sonifGroups .quick-picks button').count();
  check('an empty Direct group offers a dozen starting points', starts >= 12, starts);

  console.log('15 · the new shell: rail, one drawer at a time, galaxy card');
  await page.reload(); await page.waitForTimeout(500);
  const ids = ['mlExplore', 'mlData', 'mlLR', 'mlSem', 'mlPhon', 'mlSyn', 'mlSnd', 'mlEq', 'mlA11y', 'mlHelp', 'mlAbout'];
  const opened = [];
  for (const id of ids) {
    await page.click('#' + id); await page.waitForTimeout(120);
    opened.push(await page.evaluate((id) => {
      const drawers = ['explorePanel', 'dataPanel', 'sonifPanel', 'oscPanel', 'routebar', 'soundPanel', 'eqPanel', 'a11yPanel', 'helpPanel', 'legend'];
      const open = drawers.filter(d => document.getElementById(d).classList.contains('open'));
      return { id, open, active: document.getElementById(id).classList.contains('is-active') };
    }, id));
  }
  check('every rail button opens exactly one drawer and lights up', opened.every(o => o.open.length === 1 && o.active), opened);
  await page.click('#aboutClose');
  check('About closes from its own × button', await page.evaluate(() => !document.getElementById('legend').classList.contains('open')));
  await page.click('#mlExplore');
  await page.fill('#inSize', '2'); await page.click('#btnRender'); await page.waitForTimeout(200);
  check('the Sky drawer moves the field', await page.evaluate(() => Math.abs((RA_HI - RA_LO) - 2) < 1e-9 && /2\.000° wide/.test(document.getElementById('regionMeta').textContent)));
  await page.click('#inspectorToggle');
  const folded = await page.evaluate(() => ({ f: document.getElementById('side').classList.contains('is-folded'), e: document.getElementById('inspectorToggle').getAttribute('aria-expanded') }));
  await page.click('#inspectorToggle');
  check('the galaxy card folds and unfolds', folded.f && folded.e === 'false' && await page.evaluate(() => !document.getElementById('side').classList.contains('is-folded')), folded);
  const geom = await page.evaluate(() => { const c = document.getElementById('c').getBoundingClientRect(), r = document.getElementById('rail').getBoundingClientRect();
    return { canvasW: c.width, canvasH: c.height, railW: r.width, vw: innerWidth }; });
  check('the sky fills the window next to the rail', geom.canvasW > geom.vw - geom.railW - 4 && geom.canvasH > 600, geom);

  console.log('8 · dataset loading really switches the catalogue');
  const f8 = await page.evaluate((csv) => {
    const r = window.__loadCatalogueText('galaxy_catalog.csv', csv);
    const res = { rows: r.rows, skipped: r.skipped, all: ALL_RECS.length, catRaw: CAT_RAW.length, cat: cat.length,
                  sameObj: CAT_RAW === EMBEDDED_ROWS, route: routePlans.length };
    // JSON with short keys
    const j = JSON.stringify([{ a: 10, d: 5, z: 0.1, u: 19, g: 18, r: 17, i: 16.6, zz: 16.4 },
                              { a: 10.2, d: 5.1, z: 0.12, u: 19.5, g: 18.2, r: 17.3, i: 17, zz: 16.8 }]);
    const r2 = window.__loadCatalogueText('mini.json', j);
    res.json = { rows: r2.rows, cat: cat.length, ra: +elRa.value };
    // RA wrap-around + quoted CSV with an embedded comma
    const wrapCsv = 'ra_deg,dec_deg,redshift,mag_u,mag_g,mag_r,mag_i,mag_z,note\n' +
      '359.9,0,0.05,19,18,17,16.6,16.4,"a, quoted ""note"""\n' +
      '0.1,0.1,0.06,19,18,17,16.6,16.4,plain\n';
    const r3 = window.__loadCatalogueText('wrap.csv', wrapCsv);
    res.wrap = { rows: r3.rows, half: r3.extent.half, ra0: r3.extent.ra0, cat: cat.length, note: CAT_RAW[0].note };
    let err = null;
    try { window.__loadCatalogueText('bad.csv', 'x,y\n1,2\n'); } catch (e) { err = e.message; }
    res.err = err;
    res.afterErr = ALL_RECS.length;
    return res;
  }, CSV);
  check('repo galaxy_catalog.csv loads (long column names)', f8.rows > 300 && f8.skipped === 0 && f8.all === f8.rows && !f8.sameObj && f8.cat > 0, f8);
  check('loading clears routes of the old dataset', f8.route === 0, f8);
  check('short-key JSON loads and the view moves to it', f8.json.rows === 2 && f8.json.cat === 2 && Math.abs(f8.json.ra - 10.1) < 0.01, f8.json);
  check('RA wrap-around + RFC 4180 quoting', f8.wrap.rows === 2 && f8.wrap.half < 0.2 && f8.wrap.cat === 2 && f8.wrap.note === 'a, quoted "note"', f8.wrap);
  check('missing columns rejected with a clear message, catalogue unchanged', /missing required column/.test(f8.err || '') && f8.afterErr === 2, f8);

  check('no page errors during the whole run', errors.length === 0, errors);
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
