/*
 * Baryon end-to-end checks — runs the real sky_patch_interactive.html in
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

  console.log('11 · Teach the sound — the whole regression model in plain language');
  await page.evaluate(() => { localStorage.removeItem('baryon.teach.v2'); });
  await page.reload(); await page.waitForTimeout(500);
  await page.click('#mlTeach');
  const tStart = await page.evaluate(() => __teachState());
  check('teacher starts in English at step 1 with nothing chosen', tStart.lang === 'en' && tStart.step === 1 && tStart.inputs.length === 0, tStart);
  await page.click('#teachNext');
  check('step 1 asks for a choice in plain words', /Choose at least one property/.test(await page.textContent('#teachErr')));
  const nIn = await page.locator('#teachPanel input[type=checkbox]').count();
  await page.click('#teachPanel input[data-id="redshift"]');
  await page.click('#teachNext');
  const nOut = await page.locator('#teachPanel input[type=checkbox]').count();
  check('every catalogue property (22) and every sound control (31) can be taught', nIn === 22 && nOut === 31, { nIn, nOut });
  await page.click('#teachNext');
  check('step 2 asks for a choice in plain words', /Choose at least one sound control/.test(await page.textContent('#teachErr')));
  await page.click('#teachPanel input[data-id="freq"]');
  await page.click('#teachNext');
  await page.click('#teachNext');
  check('learning says how many examples are still needed', /Add 2 more examples/.test(await page.textContent('#teachErr')), await page.textContent('#teachErr'));
  const setSlider = async (id, v) => page.fill('#teachSlider-' + id, String(+(+v).toFixed(2)));
  // The default view is a galaxy cluster: distances are nearly all alike there.
  const alike = await page.textContent('#teachAlike');
  check('warns when galaxies in view would all sound alike', /nearly the same “Distance”/.test(alike), alike);
  await page.click('#teachShowAll');
  const wide = await page.evaluate(() => ({ n: cat.length, notice: !!document.getElementById('teachAlike') }));
  check('…and one click shows the whole catalogue', wide.n > 5000 && !wide.notice, wide);
  // --- one property, one control: two examples ---
  await setSlider('freq', 0.2); await page.click('#teachAdd');
  await setSlider('freq', 0.9); await page.click('#teachAdd');
  const tOne = await page.evaluate(() => {
    const s = __teachState(); const d = sonifInputDef('redshift');
    return { n: s.examples.length, t: s.examples.map(e => normaliseWithRange(e.in.redshift, INPUT_STATS.redshift)), f: s.examples.map(e => e.out.freq) };
  });
  check('offered galaxies contrast (near, then far) and examples are recorded', tOne.n === 2 && Math.abs(tOne.t[1] - tOne.t[0]) > 0.5 && tOne.f[0] < tOne.f[1], tOne);
  await page.click('#teachNext');
  const learned1 = await page.textContent('#teachPanel .teach__learned');
  check('says the learned rule in plain words', /Distance: from near to far, it moves (strongly|clearly) toward “high”/.test(learned1), learned1);
  // --- change an example, remove an example ---
  await page.click('#teachBack');
  await page.click('#teachPanel .teach__examples li >> nth=0 >> button:has-text("Change")');
  await setSlider('freq', 0.5); await page.click('#teachSaveChange');
  const changed = await page.evaluate(() => __sonifOutputToUnit(__teachState().examples[0].out.freq, 'freq'));
  check('an example can be changed', Math.abs(changed - 0.5) < 0.011, changed);
  await page.click('#teachPanel .teach__examples li >> nth=1 >> button:has-text("Remove")');
  check('an example can be removed', (await page.evaluate(() => __teachState().examples.length)) === 1);
  // --- several properties, several controls ---
  await page.click('#teachStartOver');
  check('Start over can be undone', (await page.locator('#teachUndo').count()) === 1);
  await page.click('#teachUndo');
  check('Undo brings the lesson back', (await page.evaluate(() => __teachState().examples.length)) === 1);
  await page.click('#teachStartOver');
  for (const id of ['redshift', 'gr']) await page.click(`#teachPanel input[data-id="${id}"]`);
  await page.click('#teachPanel details.teach__more summary');
  await page.click('#teachPanel input[data-id="sersic"]');
  await page.click('#teachNext');
  for (const id of ['freq', 'amp']) await page.click(`#teachPanel input[data-id="${id}"]`);
  await page.click('#teachPanel details.teach__more summary');
  await page.click('#teachPanel input[data-id="envR"]');
  await page.click('#teachNext');
  check('needs K+1 examples and says why', /You chose 3 properties, so at least 4 examples are needed/.test(await page.textContent('#teachCount')), await page.textContent('#teachCount'));
  for (let i = 0; i < 6; i++) {
    const v = await page.evaluate(() => { const s = __teachState(); const g = ALL_RECS.find(r => r.sdss_name === s.galaxy);
      return { z: inputUnit(sonifInputDef('redshift'), g), c: inputUnit(sonifInputDef('gr'), g) }; });
    await setSlider('freq', v.z); await setSlider('amp', 1 - v.c); await setSlider('envR', 0.1);
    await page.click('#teachAdd');
  }
  await page.click('#teachNext');
  const multi = await page.evaluate(() => __teachState());
  const Wm = multi.weights;   // rows: bias, redshift, gr, sersic; cols: freq, amp, envR
  check('multi-property model recovers which property drives which control',
    multi.step === 4 && Wm[1][0] > 0.8 && Wm[2][1] < -0.8 && Math.abs(Wm[2][0]) < 0.15 && Math.abs(Wm[1][1]) < 0.15 && Math.abs(Wm[3][0]) < 0.15 && Math.abs(Wm[1][2]) < 0.05, Wm);
  const cards = await page.locator('#teachPanel .teach__learned').allTextContents();
  check('explains every control: who moves it, which way, how strongly',
    cards.length === 3 && /Distance: from near to far, it moves strongly toward “high”/.test(cards[0]) && /Shape: hardly changes it/.test(cards[0]) &&
    /Colour: from blue to red, it moves strongly toward “quiet”/.test(cards[1]) && /about the same setting/.test(cards[2]), cards);
  // --- listen / try / use ---
  await page.click('#teachNext');
  const tryTxt = await page.textContent('#teachTryOuts');
  check('“Try any galaxy” says what the model chooses for it', /Pitch:/.test(tryTxt) && /Loudness:/.test(tryTxt) && /Ringing out:/.test(tryTxt), tryTxt);
  await page.click('#teachUse');
  const use = await page.evaluate(() => {
    const sorted = ALL_RECS.slice().sort((a, b) => a.redshift - b.redshift);
    const near = sorted[Math.floor(sorted.length * 0.1)], far = sorted[Math.floor(sorted.length * 0.9)];
    const S = __sonifState();
    return { first: !!(S.groups[0] && S.groups[0].__teach), active: S.active, using: __teachState().using,
             nearF: __sonifCompute(near).freq, farF: __sonifCompute(far).freq, keys: Object.keys(__sonifCompute(near)).sort() };
  });
  check('“use it” makes clicked galaxies follow the taught model', use.first && use.active && use.using && use.farF > use.nearF * 2 && use.keys.join() === 'amp,envR,freq', use);
  // --- lesson file round trip (same format as Semantics → Linear Regression) ---
  const file = await page.evaluate(() => JSON.parse(JSON.stringify(__lrSerialize(__sonifState().groups[0]))));
  await page.click('#teachUse');
  check('turning it off removes the taught model', await page.evaluate(() => !__sonifState().groups.some(g => g.__teach) && !__teachState().using));
  await page.click('#teachStartOver');
  await page.evaluate((f) => __teachOpenLesson(f), file);
  const reopened = await page.evaluate(() => __teachState());
  check('a saved lesson re-opens with its examples and rule',
    file.version === 2 && reopened.step === 4 && reopened.examples.length === 6 && reopened.inputs.join() === 'redshift,gr,sersic' &&
    Math.abs(reopened.weights[1][0] - Wm[1][0]) < 1e-9 && typeof reopened.examples[0].name === 'string', { reopened: reopened.weights, v: file.version });
  // --- the expert card in Semantics is bound to the same teacher ---
  const bound = await page.evaluate(() => {
    const S = __sonifState(); const g = __sonifNewGroup(); g.mode = 'lr'; S.groups.push(g);
    __teachOpen(g); const a = __teachState();
    return { own: a.own, step: a.step, banner: document.querySelector('#teachPanel .teach__bound').textContent };
  });
  check('a Semantics regression group can be taught with the same steps', bound.own === false && bound.step === 1 && /You are teaching Group \d/.test(bound.banner), bound);
  await page.click('#teachPanel .teach__bound button');
  check('…and the teacher returns to the user’s own lesson', await page.evaluate(() => __teachState().own && __teachState().examples.length === 6));
  const front = await page.evaluate(() => __teachDescribe(__sonifState().groups.find(g => !g.__teach && g.mode === 'lr')).length);
  const desc = await page.evaluate(() => { const S = __sonifState(); return __teachDescribe(S.groups.find(g => g.__teach) || null); });
  check('untrained group has no claims; summary API is safe', front === 0 && Array.isArray(desc));
  // --- Turkish on request, and the lesson survives a reload ---
  await page.click('#teachPanel .teach__lang button[data-lang="tr"]');
  const trTxt = await page.textContent('#teachPanel');
  check('Turkish interface when chosen', /Uzaklık: yakın → uzak gittikçe güçlü biçimde “ince” yönüne kayar/.test(trTxt), trTxt.slice(0, 300));
  await page.reload(); await page.waitForTimeout(500);
  const after = await page.evaluate(() => __teachState());
  check('lesson survives a page reload', after.step === 4 && after.examples.length === 6 && after.lang === 'tr' && after.trained && after.weights[1][0] > 0.8, after);
  await page.evaluate(() => localStorage.removeItem('baryon.teach.v2'));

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
