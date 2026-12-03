/*
 * Builds the ready-made Linear Regression models of Baryon.
 *
 *   node tools/build_presets.cjs
 *
 * Deterministic: no random numbers. For each model, every valid galaxy
 * of the bundled catalogue becomes one training example:
 *   inputs  = all 22 catalogue inputs of the app (as the app reads them)
 *   outputs = all 31 oscillator parameters, set by PHYSICAL RULES from
 *             quantities measured for that galaxy — including ones the
 *             model cannot see directly (stellar mass, D4000 age index,
 *             Hα emission, velocity dispersion, luminosity, physical
 *             size), so the regression has to learn how photometry,
 *             shape and redshift predict them.
 * Training runs in the app's own engine (window.__lrTrain, ridge,
 * perceptual output space) inside headless Chromium, so a ready-made
 * model is exactly what the app would learn from the same examples.
 *
 * Writes models/<id>.lr.json and embeds the same objects in
 * sky_patch_interactive.html between the LR_PRESETS markers.
 */
'use strict';
const fs = require('fs');
const path = require('path');
let pw; try { pw = require('playwright'); } catch (e) { pw = require('playwright-core'); }
const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'sky_patch_interactive.html');

function buildInPage() {
  // ---------- physical quantities per galaxy ----------
  const ok = (v) => typeof v === 'number' && isFinite(v);
  const q = {};
  const recs = ALL_RECS.filter(g => {
    const e = g._raw;
    // valid spectroscopic measurements only (MPA-JHU flags: lm = −9999, D4000 = 0, σ = 0;
    // SDSS advises 70–420 km/s for σ, we keep the full measurable 10–500 range)
    return ok(e.lm) && e.lm > 6 && ok(e.d4) && e.d4 > 0.5 && ok(e.vd) && e.vd >= 10 && e.vd <= 500 &&
           ok(e.ha) && Math.abs(e.ha) < 1e6 && ok(e.p50) && e.p50 > 0 && ok(e.p90) && e.p90 > 0 &&
           SONIF_INPUTS.every(d => ok(d.get(g)));
  });
  const QUANT = {
    mass:   { name:'stellar mass',           get:g => g._raw.lm },
    age:    { name:'stellar age (D4000)',     get:g => g._raw.d4 },
    sigma:  { name:'velocity dispersion',     get:g => Math.log10(g._raw.vd) },
    // Hα flux relative to the r-band continuum (an equivalent-width-like measure of
    // ongoing star formation); fluxes below 1e-17 erg/s/cm² count as "no emission"
    sf:     { name:'Hα emission (star formation)', get:g => Math.log10(Math.max(g._raw.ha, 1) / mag2nmgy(g._raw.r)) },
    // intrinsic r-band luminosity from the luminosity distance (no k-correction)
    lum:    { name:'intrinsic luminosity',    get:g => -(g._raw.r - 5*Math.log10(comovingDistMpc(g._raw.z)*(1+g._raw.z)) - 25) },
    // physical half-light radius in kpc from the angular-diameter distance
    rkpc:   { name:'physical size',           get:g => Math.log10(g._raw.p50 * comovingDistMpc(g._raw.z)/(1+g._raw.z) * 4.848e-3) },
    conc:   { name:'concentration',           get:g => g._raw.p90 / g._raw.p50 },
    sersic: { name:'Sérsic index (shape)',    get:g => g._n },
    app:    { name:'apparent brightness',     get:g => Math.log10(mag2nmgy(g._raw.r)) },
    ang:    { name:'apparent size',           get:g => Math.log10(g._raw.p50) },
    z:      { name:'redshift (distance)',     get:g => g._raw.z },
    ext:    { name:'foreground dust (A_r)',   get:g => g._raw.ex },
    ug:     { name:'u−g colour',              get:g => g._raw.u - g._raw.g },
    gr:     { name:'g−r colour',              get:g => g._raw.g - g._raw.r },
    ri:     { name:'r−i colour',              get:g => g._raw.r - g._raw.i }
  };
  // robust 1st–99th percentile scaling of each quantity over the training set
  const U = {};
  for (const k of Object.keys(QUANT)) {
    const v = recs.map(QUANT[k].get).sort((a, b) => a - b);
    const lo = v[Math.floor(0.01 * (v.length - 1))], hi = v[Math.floor(0.99 * (v.length - 1))];
    U[k] = (g) => Math.max(0, Math.min(1, (QUANT[k].get(g) - lo) / (hi - lo)));
  }
  // ---------- output ranges used by the rules (as unit positions on each output's hearing scale) ----------
  const hz = (f, lo, hi) => Math.log(f / lo) / Math.log(hi / lo);
  const R = {
    pitchLow: hz(110, 55, 1760), pitchHigh: hz(622, 55, 1760),      // 110 Hz … 622 Hz (2.5 octaves)
    ampLow: 0.45, ampHigh: 0.85,                                    // about −26 dB … −7 dB
    aFast: 0.005 / 2, aSlow: 0.25 / 2,                              // attack 5 ms … 250 ms
    dFast: 0.03 / 2,  dSlow: 0.40 / 2,                              // decay 30 ms … 400 ms
    sLow: 0.30, sHigh: 1.00,                                        // sustain 30 % … 100 %
    rShort: 0.08 / 4, rLong: 1.20 / 4,                              // release 80 ms … 1.2 s
    f1Lo: hz(300, 80, 6000),  f1Hi: hz(900, 80, 6000),
    f2Lo: hz(900, 80, 6000),  f2Hi: hz(2400, 80, 6000),
    f3Lo: hz(2400, 80, 6000), f3Hi: hz(4500, 80, 6000),
    bNone: 0.5, bFull: 0.75,                                        // boost 0 dB … +12 dB
    wNarrow: (0.5 - 0.1) / 3.9, wWide: (2.0 - 0.1) / 3.9            // 0.5 … 2 octaves
  };
  const lin = (qk, a, b) => (g) => a + (b - a) * U[qk](g);
  const sedUnit = (k) => (g) => Math.max(0, 1 + 20 * Math.log10(Math.max(g._harm[k], 1e-6)) / 48);

  const AMP  = ['amp', lin('app', R.ampLow, R.ampHigh), 'Loudness follows apparent brightness: the brighter the galaxy looks, the louder the note.'];
  const SED  = (tilt) => Array.from({ length: 16 }, (_, k) => ['h' + k,
      tilt ? (g) => Math.max(0, sedUnit(k)(g) - 0.25 * U.z(g) * (k / 15)) : sedUnit(k),
      k === 0 ? (tilt ? 'Overtones 1–16 follow the galaxy’s spectrum (z band → u band), with the upper overtones lowered for distant galaxies — as redshift moves light to lower frequencies.'
                      : 'Overtones 1–16 follow the galaxy’s own spectrum: each overtone is the flux at one optical frequency from the z band (overtone 1) to the u band (overtone 16).') : null]);
  const WIDTHS = (qk, why) => [['fmtW1', lin(qk, R.wNarrow, R.wWide), why], ['fmtW2', lin(qk, R.wNarrow, R.wWide), null], ['fmtW3', lin(qk, R.wNarrow, R.wWide), null]];
  const SIGW = 'The width of all three tone colours follows velocity dispersion: fast-moving stars broaden the resonances, exactly as they broaden spectral lines.';

  // ---------- models built from the app's own named sound choices ----------
  // A "path" walks through several named choices as a physical quantity grows:
  // each control is interpolated, on its hearing scale, between neighbouring
  // choices. The values are read from the app (window.__lrEasy.soundChoices),
  // so a ready-made model and the buttons in the card can never disagree.
  const CHOICES = {};
  for (const P of __lrEasy.soundChoices()) { CHOICES[P.key] = {}; for (const o of P.opts) CHOICES[P.key][o.label] = o.values; }
  const DEF_RES = { fmtF1:500, fmtB1:0, fmtW1:1, fmtF2:1500, fmtB2:0, fmtW2:1, fmtF3:2500, fmtB3:0, fmtW3:1 };   // Sound design defaults
  const withRes = (v) => Object.assign({}, DEF_RES, v);
  function path(qk, anchors, text) {
    const ids = Object.keys(anchors[0]).filter(id => anchors.every(a => id in a));
    const n = anchors.length - 1;
    return ids.map((id, j) => [id, (g) => {
      const x = U[qk](g) * n, k = Math.min(n - 1, Math.floor(x)), f = x - k;
      const a = __sonifOutputToUnit(anchors[k][id], id), b = __sonifOutputToUnit(anchors[k + 1][id], id);
      return a + f * (b - a);
    }, j === 0 ? text : null]);
  }
  const V = CHOICES.vowel, SH = CHOICES.shape, TN = CHOICES.tone, IN = CHOICES.instrument, CH = CHOICES.character, RS = CHOICES.reson;

  const MODELS = [
    { id:'portrait', title:'Galaxy portrait',
      summary:'One physical property per part of the sound: mass sets the pitch, brightness the loudness, star formation the attack, structure the envelope, stellar populations the tone colour, and the spectrum the overtones.',
      rules:[
        ['freq',  lin('mass', R.pitchHigh, R.pitchLow), 'Pitch follows stellar mass: the more massive the galaxy, the lower the note — as large instruments sound lower.'],
        AMP,
        ['envA',  lin('sf', R.aSlow, R.aFast),   'The start of the note follows star formation (Hα): actively star-forming galaxies start sharply, quiet ones swell in.'],
        ['envD',  lin('conc', R.dSlow, R.dFast), 'Settling follows concentration: light packed toward the centre gives a quick, plucked settle; diffuse light a slow one.'],
        ['envS',  lin('sigma', R.sLow, R.sHigh), 'Strength while held follows velocity dispersion: the faster the stars move, the fuller the held note.'],
        ['envR',  lin('rkpc', R.rShort, R.rLong),'Ringing out follows physical size in kiloparsecs: larger galaxies ring longer.'],
        ['fmtF1', lin('ug', R.f1Hi, R.f1Lo),     'Tone colour 1 (young stars) sits higher for a bluer u−g colour, lower for a redder one.'],
        ['fmtB1', lin('sf', R.bNone, R.bFull),   'Tone colour 1 is brought out more the stronger the Hα emission.'],
        ['fmtF2', lin('age', R.f2Hi, R.f2Lo),    'Tone colour 2 (old stars) darkens with stellar age (the 4000 Å break).'],
        ['fmtB2', lin('age', R.bNone, R.bFull),  'Tone colour 2 is brought out more in older galaxies.'],
        ['fmtF3', lin('sersic', R.f3Lo, R.f3Hi), 'Tone colour 3 (structure) sits higher the more packed the light profile (Sérsic index).'],
        ['fmtB3', lin('lum', R.bNone, R.bFull),  'Tone colour 3 is brought out more in intrinsically luminous galaxies.'],
        ...WIDTHS('sigma', SIGW), ...SED(false) ] },
    { id:'body', title:'Mass and structure',
      summary:'How the galaxy is built: mass, size, shape, concentration and stellar motions shape every part of the note.',
      rules:[
        ['freq',  lin('mass', R.pitchHigh, R.pitchLow), 'Pitch follows stellar mass: the more massive the galaxy, the lower the note.'],
        AMP,
        ['envA',  lin('sersic', R.aSlow, R.aFast), 'The start of the note follows shape: a packed, ball-like galaxy starts sharply; a spread-out disc swells in.'],
        ['envD',  lin('conc', R.dSlow, R.dFast),   'Settling follows concentration: the more centrally concentrated, the quicker the settle.'],
        ['envS',  lin('sigma', R.sLow, R.sHigh),   'Strength while held follows velocity dispersion: the faster the stars move, the fuller the held note.'],
        ['envR',  lin('rkpc', R.rShort, R.rLong),  'Ringing out follows physical size: larger galaxies ring longer.'],
        ['fmtF1', lin('rkpc', R.f1Hi, R.f1Lo),     'Tone colour 1 sits lower the larger the galaxy — a bigger resonating body.'],
        ['fmtB1', lin('mass', R.bNone, R.bFull),   'Tone colour 1 is brought out more in massive galaxies.'],
        ['fmtF2', lin('lum', R.f2Hi, R.f2Lo),      'Tone colour 2 sits lower the more luminous the galaxy.'],
        ['fmtB2', lin('sigma', R.bNone, R.bFull),  'Tone colour 2 is brought out more the larger the velocity dispersion.'],
        ['fmtF3', lin('sersic', R.f3Lo, R.f3Hi),   'Tone colour 3 sits higher the more packed the light profile.'],
        ['fmtB3', lin('conc', R.bNone, R.bFull),   'Tone colour 3 is brought out more in concentrated galaxies.'],
        ...WIDTHS('sigma', SIGW), ...SED(false) ] },
    { id:'life', title:'Stars: age and birth',
      summary:'The life of the stars: old, red, quiet galaxies sound low, steady and long; young, blue, star-forming ones sound high, sharp and short.',
      rules:[
        ['freq',  lin('age', R.pitchHigh, R.pitchLow), 'Pitch follows stellar age (the 4000 Å break): the older the stars, the lower the note.'],
        AMP,
        ['envA',  lin('sf', R.aSlow, R.aFast),   'The start of the note follows star formation (Hα): star-forming galaxies start sharply.'],
        ['envD',  lin('sf', R.dSlow, R.dFast),   'Settling follows star formation: the more active, the quicker the settle.'],
        ['envS',  lin('age', R.sLow, R.sHigh),   'Strength while held follows age: old populations give a steady, full note; young ones fade.'],
        ['envR',  lin('age', R.rShort, R.rLong), 'Ringing out follows age: the older the stars, the longer the ring.'],
        ['fmtF1', lin('ug', R.f1Hi, R.f1Lo),     'Tone colour 1 follows the u−g colour: bluer is brighter, redder is darker.'],
        ['fmtB1', lin('sf', R.bNone, R.bFull),   'Tone colour 1 is brought out more the stronger the Hα emission.'],
        ['fmtF2', lin('gr', R.f2Hi, R.f2Lo),     'Tone colour 2 follows the g−r colour: bluer is brighter, redder is darker.'],
        ['fmtB2', lin('age', R.bNone, R.bFull),  'Tone colour 2 is brought out more in older galaxies.'],
        ['fmtF3', lin('ri', R.f3Hi, R.f3Lo),     'Tone colour 3 follows the r−i colour: bluer is brighter, redder is darker.'],
        ['fmtB3', lin('sf', R.bFull, R.bNone),   'Tone colour 3 is brought out more in quiet galaxies without Hα emission.'],
        ...WIDTHS('sigma', SIGW), ...SED(false) ] },
    { id:'depth', title:'Distance and depth',
      summary:'How far the light has travelled: distant galaxies sound lower, softer, darker and longer, as redshift lowers the frequency of their light.',
      rules:[
        ['freq',  lin('z', R.pitchHigh, R.pitchLow), 'Pitch follows redshift: the farther the galaxy, the lower the note — its light really is shifted to lower frequencies.'],
        AMP,
        ['envA',  lin('z', R.aFast, R.aSlow),    'The start of the note follows distance: near galaxies start sharply, far ones swell in.'],
        ['envD',  lin('z', R.dFast, R.dSlow),    'Settling follows distance: the farther, the slower.'],
        ['envS',  lin('ang', R.sLow, R.sHigh),   'Strength while held follows apparent size: galaxies that look large in the sky hold a fuller note.'],
        ['envR',  lin('z', R.rShort, R.rLong),   'Ringing out follows distance: far galaxies ring longer, like an echo.'],
        ['fmtF1', lin('z', R.f1Hi, R.f1Lo),      'All three tone colours darken with distance (tone colour 1).'],
        ['fmtF2', lin('z', R.f2Hi, R.f2Lo),      null],
        ['fmtF3', lin('z', R.f3Hi, R.f3Lo),      null],
        ['fmtB1', lin('lum', R.bNone, R.bFull),  'All three tone colours are brought out more in intrinsically luminous galaxies.'],
        ['fmtB2', lin('lum', R.bNone, R.bFull),  null],
        ['fmtB3', lin('lum', R.bNone, R.bFull),  null],
        ...WIDTHS('ext', 'The width of all three tone colours follows foreground dust in our own Galaxy: more dust in the line of sight, a softer, wider resonance.'),
        ...SED(true) ] },
    // A linear model can only follow a path along which every control moves
    // steadily in one direction. I → E → A and A → O → U are such vowel paths
    // (the full circle I-E-A-O-U is not: the first formant rises and falls
    // again), and two-choice paths are exactly linear.
    { id:'vowels', title:'Singing galaxies: I – E – A',
      summary:'Every galaxy sings a vowel that tells the age of its stars: the youngest say “I”, middle-aged ones “E”, the oldest an open “A”.',
      rules:[
        ...path('age', [V['I'], V['E'], V['A']],
          'The vowel follows stellar age (the 4000 Å break): young galaxies sing “I”, then “E”, the oldest “A”. (All nine tone-colour controls move along this path.)'),
        ['freq',  lin('mass', R.pitchHigh, R.pitchLow), 'Pitch follows stellar mass: the more massive the galaxy, the lower the voice.'],
        AMP,
        ...path('sf', [SH['Swell'], SH['Pluck']],
          'The note shape follows star formation (Hα): quiet galaxies swell in like a choir, actively star-forming ones are plucked.'),
        ...path('gr', [TN['Bright'], TN['Mellow']],
          'The tone follows colour: blue galaxies have a bright tone, red ones a mellow one.') ] },
    { id:'vowels-distance', title:'Singing galaxies: A – O – U',
      summary:'Every galaxy sings a vowel that tells how far away it is: near galaxies an open “A”, those farther off “O”, the most distant a dark “U”.',
      rules:[
        ...path('z', [V['A'], V['O'], V['U']],
          'The vowel follows distance (redshift): near galaxies sing “A”, then “O”, the farthest “U”. (All nine tone-colour controls move along this path.)'),
        ['freq',  lin('z', R.pitchHigh, R.pitchLow), 'Pitch follows redshift: the farther the galaxy, the lower the voice.'],
        AMP,
        ...path('ang', [SH['Staccato'], SH['Swell']],
          'The note shape follows apparent size: galaxies that look small give a short note, large ones a long swell.'),
        ...path('gr', [TN['Bright'], TN['Mellow']],
          'The tone follows colour: blue galaxies have a bright tone, red ones a mellow one.') ] },
    { id:'orchestra', title:'Flute to bell (shape)',
      summary:'The shape of a galaxy chooses its instrument: spread-out discs play like a flute, packed balls like a bell, and everything in between is a blend of the two.',
      rules:[
        ...path('sersic', [withRes(IN['Flute']), withRes(IN['Bell'])],
          'The instrument follows shape (Sérsic index): a flute for spread-out discs, a bell for the most packed galaxies, a blend in between. (Note shape, the 16 overtones and the resonances move along this path.)'),
        ['freq',  lin('mass', R.pitchHigh, R.pitchLow), 'Pitch follows stellar mass: the more massive the galaxy, the lower the note.'],
        AMP ] },
    { id:'strings', title:'Violin to piano (star formation)',
      summary:'How actively a galaxy forms stars chooses its instrument: quiet galaxies are bowed like a violin, star-forming ones struck like a piano.',
      rules:[
        ...path('sf', [withRes(IN['Violin']), withRes(IN['Piano'])],
          'The instrument follows star formation (Hα): a violin for quiet galaxies, a piano for active ones, a blend in between. (Note shape, the 16 overtones and the resonances move along this path.)'),
        ['freq',  lin('age', R.pitchHigh, R.pitchLow), 'Pitch follows stellar age: the older the stars, the lower the note.'],
        AMP ] },
    { id:'voices', title:'Near and far (characters)',
      summary:'Distance sets the character of the sound: nearby galaxies are warm and close, the most distant a faint, long echo, with every shade in between.',
      rules:[
        ...path('z', [CH['Warm and close'], CH['Distant echo']],
          'The character follows distance: “warm and close” for near galaxies, “distant echo” for the farthest. (Pitch, loudness, note shape and the 16 overtones move along this path.)'),
        ...path('z', [withRes(RS['None (plain)']), withRes(RS['Muffled'])],
          'The resonance follows distance too: plain for near galaxies, muffled for far ones.') ] }
  ];

  // ---------- representative examples kept in the file (deterministic farthest-point sampling) ----------
  const feat = (g) => ['mass','age','sf','sigma','rkpc','z','app','conc'].map(k => U[k](g));
  const F = recs.map(feat);
  const sample = [];
  let first = 0; for (let i = 1; i < recs.length; i++) if (recs[i]._raw.z < recs[first]._raw.z) first = i;
  sample.push(first);
  const dmin = F.map((f) => f.reduce((s, v, k) => s + (v - F[first][k]) ** 2, 0));
  while (sample.length < 40) {
    let best = 0; for (let i = 1; i < recs.length; i++) if (dmin[i] > dmin[best]) best = i;
    sample.push(best);
    for (let i = 0; i < recs.length; i++) { const d = F[i].reduce((s, v, k) => s + (v - F[best][k]) ** 2, 0); if (d < dmin[i]) dmin[i] = d; }
  }

  const inIds = SONIF_INPUTS.map(d => d.id);
  const outIds = __sonifOutputIds();
  const round = (v) => +v.toPrecision(7);
  const out = [];
  for (const M of MODELS) {
    const ruleOf = {}; for (const r of M.rules) ruleOf[r[0]] = r;
    const missing = outIds.filter(id => !ruleOf[id]);
    if (missing.length) throw new Error(M.id + ': no rule for ' + missing.join(', '));
    const g0 = __sonifNewGroup();
    g0.mode = 'lr'; g0.inputs = inIds.slice(); g0.outputs = outIds.slice();
    g0.lr.name = 'baryon-' + M.id; g0.lr.ridge = 1e-3;
    g0.lr.dataset = recs.map(g => {
      const row = { name: g.sdss_name, in: {}, out: {} };
      for (const d of SONIF_INPUTS) row.in[d.id] = d.get(g);
      for (const id of outIds) row.out[id] = __sonifUnitToOutput(ruleOf[id][1](g), id);
      return row;
    });
    // Honest check of generalisation (deterministic hold-out, not used for the
    // shipped weights): fit on 4 of every 5 galaxies, score on the 5th.
    const full = g0.lr.dataset;
    g0.lr.dataset = full.filter((_, i) => i % 5 !== 0);
    __lrTrain(g0);
    const test = full.filter((_, i) => i % 5 === 0);
    const holdR2 = outIds.map((id) => {
      let mean = 0; for (const r of test) mean += r.out[id]; mean /= test.length;
      let sse = 0, sst = 0;
      for (const r of test) {
        const g = ALL_RECS.find(x => x.sdss_name === r.name);
        const pred = __sonifComputeGroup(g0, g)[id];
        sse += (r.out[id] - pred) ** 2; sst += (r.out[id] - mean) ** 2;
      }
      return sst > 1e-12 ? 1 - sse / sst : null;
    });
    g0.lr.dataset = full;
    const met = __lrTrain(g0);
    const file = __lrSerialize(g0);
    file.savedAt = 'generated';                       // reproducible output: no timestamp
    file.weights = file.weights.map(r => r.map(round));
    file.metrics = { mse: met.mse.map(round), r2: met.r2.map(v => (isFinite(v) ? round(v) : null)), n: met.n };
    file.dataset = sample.map(i => {
      const r = g0.lr.dataset[i], row = { name: r.name, in: {}, out: {} };
      for (const id of inIds) row.in[id] = round(r.in[id]);
      for (const id of outIds) row.out[id] = round(r.out[id]);
      return row;
    });
    file.preset = { id: M.id, title: M.title, summary: M.summary, trainedOn: recs.length,
      holdout: { scheme: 'fit on 4 of every 5 galaxies, scored on the 5th', r2: holdR2.map(v => (v === null ? null : round(v))) },
      catalogue: 'SDSS DR8 · MPA-JHU 8° × 8° (bundled), ' + recs.length + ' of ' + ALL_RECS.length + ' galaxies with valid mass, D4000, velocity dispersion and Hα',
      // The overtone rule speaks for all 16 overtones: report their median R². (Overtone 1 is
      // almost always the strongest, i.e. nearly constant, so its own R² says little; its
      // error is below 0.02 in amplitude.)
      rules: M.rules.filter(r => r[2]).map(r => {
        let r2 = met.r2[outIds.indexOf(r[0])];
        if (r[0] === 'h0') { const hs = outIds.filter(id => /^h\d/.test(id)).map(id => met.r2[outIds.indexOf(id)]).filter(isFinite).sort((a, b) => a - b); r2 = hs[Math.floor(hs.length / 2)]; }
        return { out: r[0], text: r[2], r2: (isFinite(r2) ? round(r2) : null) };
      }) };
    out.push(file);
  }
  return { files: out, used: recs.length, total: ALL_RECS.length };
}

(async () => {
  const launch = {};
  if (process.env.BARYON_CHROMIUM) launch.executablePath = process.env.BARYON_CHROMIUM;
  const browser = await pw.chromium.launch(launch);
  const page = await browser.newPage();
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.goto('file://' + HTML);
  await page.waitForTimeout(500);
  const res = await page.evaluate(buildInPage);
  await browser.close();

  fs.mkdirSync(path.join(ROOT, 'models'), { recursive: true });
  for (const f of res.files) fs.writeFileSync(path.join(ROOT, 'models', f.preset.id + '.lr.json'), JSON.stringify(f, null, 1) + '\n');
  let html = fs.readFileSync(HTML, 'utf8');
  const a = html.indexOf('/*LR_PRESETS_BEGIN*/'), b = html.indexOf('/*LR_PRESETS_END*/');
  if (a < 0 || b < 0) throw new Error('LR_PRESETS markers not found');
  html = html.slice(0, a) + '/*LR_PRESETS_BEGIN*/' + JSON.stringify(res.files) + html.slice(b);
  fs.writeFileSync(HTML, html);
  // human-readable record of what each model was taught and how well it learned it
  let md = `# Ready-made Linear Regression models\n\nGenerated by \`node tools/build_presets.cjs\` (deterministic, no random numbers).\n\n` +
    `Each model uses all ${res.files[0].inputIds.length} catalogue inputs and sets all ${res.files[0].outputIds.length} oscillator outputs. ` +
    `It was trained on ${res.used} of the ${res.total} bundled galaxies (those with valid stellar mass, D4000, velocity dispersion and Hα), ` +
    `with the app's own ridge regression (λ = 0.001) in the outputs' perceptual space. Targets come from the physical rules below; ` +
    `several of them use quantities the model cannot see (mass, age, Hα, velocity dispersion, luminosity, physical size), so R² tells how well ` +
    `photometry, shape and redshift predict them. "Unseen" is R² on every 5th galaxy when fitting on the other four fifths.\n\n` +
    `Load them in the app: Sonification → Data → sound mapping → Linear Regression → Ready-made models, or "Open a saved model" with these files.\n`;
  for (const f of res.files) {
    md += `\n## ${f.preset.title} (\`${f.preset.id}.lr.json\`)\n\n${f.preset.summary}\n\n| Rule | R² (fit) | R² (unseen) |\n|---|---|---|\n`;
    for (const r of f.preset.rules) {
      const i = f.outputIds.indexOf(r.out);
      const ho = r.out === 'h0' ? null : f.preset.holdout.r2[i];
      md += `| ${r.text} | ${r.r2 === null ? '—' : r.r2.toFixed(2)}${r.out === 'h0' ? ' (median of 16)' : ''} | ${ho === null ? '—' : ho.toFixed(2)} |\n`;
    }
  }
  fs.writeFileSync(path.join(ROOT, 'models', 'README.md'), md);
  console.log(`trained on ${res.used} of ${res.total} galaxies`);
  const outIds = res.files[0].outputIds;
  for (const f of res.files) {
    const r2 = f.metrics.r2;
    const line = (ids) => ids.map(id => `${id} ${r2[outIds.indexOf(id)] === null ? '—' : r2[outIds.indexOf(id)].toFixed(2)}`).join('  ');
    console.log(`\n${f.preset.title}`);
    console.log('  ' + line(['freq', 'amp', 'envA', 'envD', 'envS', 'envR']));
    console.log('  ' + line(['fmtF1', 'fmtB1', 'fmtW1', 'fmtF2', 'fmtB2', 'fmtW2', 'fmtF3', 'fmtB3', 'fmtW3']));
    const h = outIds.filter(id => /^h\d/.test(id)).map(id => r2[outIds.indexOf(id)]).filter(v => v !== null);
    console.log(`  overtones: R² ${Math.min(...h).toFixed(2)} … ${Math.max(...h).toFixed(2)}`);
    // overtone 1 is nearly constant (its R² is not informative); judge it by its error instead
    const d = f.preset.holdout.r2.map((v, i) => (outIds[i] === 'h0' || v === null || r2[i] === null) ? 0 : r2[i] - v);
    console.log(`  hold-out: largest drop in R² on unseen galaxies = ${Math.max(...d).toFixed(3)} (overtone 1 excluded: rms error ${Math.sqrt(f.metrics.mse[outIds.indexOf('h0')]).toFixed(3)})`);
  }
})().catch(e => { console.error(e); process.exit(1); });
