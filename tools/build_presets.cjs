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
  // The physical quantities come from the app itself (window.__galaxyQuantities),
  // so the galaxy card explains a sound with exactly the numbers it was built from.
  const QUANT = window.__galaxyQuantities;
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

  // Every rule that carries a text also carries:
  //   part — the part of the sound it sets, in words
  //   q    — the physical quantity it follows (a key of window.__galaxyQuantities)
  //   kind — 'measured'  the sound carries the measurement itself (the overtones are the spectrum)
  //          'direct'    the measurement, rescaled onto a hearing scale (brightness → loudness)
  //          'enlarged'  a real physical effect, made larger so that it can be heard
  //          'pairing'   a pairing chosen for listening; nature does not fix it
  const meta = (part, q, kind) => ({ part, q, kind });
  const zHiPct = (() => { const v = recs.map(g => g._raw.z).sort((a, b) => a - b); const zh = v[Math.floor(0.99 * (v.length - 1))]; return Math.round(100 * (1 - 1 / (1 + zh))); })();

  const AMP  = ['amp', lin('app', R.ampLow, R.ampHigh),
    'Loudness follows how bright the galaxy looks to us: about 19 dB from the faintest to the brightest galaxies of the catalogue.',
    meta('Loudness', 'app', 'direct')];
  const SED  = () => Array.from({ length: 16 }, (_, k) => ['h' + k, sedUnit(k),
      k === 0 ? 'Overtones 1–16 are the galaxy’s own light as we receive it: overtone 1 is its brightness in the infrared z band, overtone 16 in the ultraviolet u band, the others in between. Blue galaxies therefore sound brighter, red ones darker.' : null,
      k === 0 ? meta('Overtones 1–16 (timbre)', 'gr', 'measured') : null]);
  const SIGW = 'The width of all three tone colours follows the speed of the stars (velocity dispersion). It borrows an image from the spectrum: faster stars widen the galaxy’s spectral lines, and here they widen the resonances.';
  const WIDTHS = (qk, why, m) => [['fmtW1', lin(qk, R.wNarrow, R.wWide), why, m], ['fmtW2', lin(qk, R.wNarrow, R.wWide), null], ['fmtW3', lin(qk, R.wNarrow, R.wWide), null]];
  const SIGW_M = meta('Width of the tone colours', 'sigma', 'pairing');

  // ---------- models built from the app's own named sound choices ----------
  // A "path" walks through several named choices as a physical quantity grows:
  // each control is interpolated, on its hearing scale, between neighbouring
  // choices. The values are read from the app (window.__lrEasy.soundChoices),
  // so a ready-made model and the buttons in the card can never disagree.
  const CHOICES = {};
  for (const P of __lrEasy.soundChoices()) { CHOICES[P.key] = {}; for (const o of P.opts) CHOICES[P.key][o.label] = o.values; }
  const DEF_RES = { fmtF1:500, fmtB1:0, fmtW1:1, fmtF2:1500, fmtB2:0, fmtW2:1, fmtF3:2500, fmtB3:0, fmtW3:1 };   // Sound design defaults
  const withRes = (v) => Object.assign({}, DEF_RES, v);
  function path(qk, anchors, text, m, labels) {
    const ids = Object.keys(anchors[0]).filter(id => anchors.every(a => id in a));
    const n = anchors.length - 1;
    // the control that changes most along the path tells, for any galaxy, where on the path it sits
    let axis = null, span = -1;
    for (const id of ids) {
      const u = anchors.map(a => __sonifOutputToUnit(a[id], id));
      const mono = u.every((v, k) => k === 0 || (v - u[k - 1]) * (u[u.length - 1] - u[0]) > 0);
      const d = Math.abs(u[u.length - 1] - u[0]);
      if (mono && d > span) { span = d; axis = { out: id, units: u.map(v => +v.toFixed(5)) }; }
    }
    if (m) Object.assign(m, { steps: labels, axis });
    return ids.map((id, j) => [id, (g) => {
      const x = U[qk](g) * n, k = Math.min(n - 1, Math.floor(x)), f = x - k;
      const a = __sonifOutputToUnit(anchors[k][id], id), b = __sonifOutputToUnit(anchors[k + 1][id], id);
      return a + f * (b - a);
    }, j === 0 ? text : null, j === 0 ? m : null]);
  }
  const V = CHOICES.vowel, SH = CHOICES.shape, TN = CHOICES.tone, IN = CHOICES.instrument, CH = CHOICES.character, RS = CHOICES.reson;
  const PITCH_MASS = ['freq', lin('mass', R.pitchHigh, R.pitchLow),
    'Pitch follows stellar mass, from 622 Hz for the lightest galaxies to 110 Hz for the heaviest: the heavier, the lower — as a large instrument sounds lower than a small one.',
    meta('Pitch', 'mass', 'pairing')];
  const PITCH_AGE = ['freq', lin('age', R.pitchHigh, R.pitchLow),
    'Pitch follows the age of the stars (D4000), from 622 Hz for the youngest to 110 Hz for the oldest: the older, the lower.',
    meta('Pitch', 'age', 'pairing')];
  const PITCH_Z = ['freq', lin('z', R.pitchHigh, R.pitchLow),
    `Pitch follows distance (redshift), from 622 Hz for the nearest galaxies to 110 Hz for the farthest. The direction is real — the light of a galaxy at redshift z reaches us at 1/(1+z) of its frequency — but the size is not: in this catalogue the real lowering is at most about ${zHiPct} %, here it is enlarged to 2.5 octaves so that it can be heard.`,
    meta('Pitch', 'z', 'enlarged')];

  const MODELS = [
    { id:'portrait', title:'Galaxy portrait',
      summary:'One physical property per part of the sound: stellar mass sets the pitch, brightness the loudness, Hα emission the start of the note, concentration, star speeds and true size the rest of the envelope, colour, age and shape the three tone colours, and the galaxy’s own light the overtones.',
      rules:[
        PITCH_MASS, AMP,
        ['envA',  lin('sf', R.aSlow, R.aFast),   'The start of the note follows Hα emission (mostly newly forming stars): strong emission starts at once (5 ms), none swells in (250 ms).', meta('Start of the note', 'sf', 'pairing')],
        ['envD',  lin('conc', R.dSlow, R.dFast), 'Settling follows concentration: light gathered toward the centre settles quickly (30 ms), loose light slowly (400 ms).', meta('Settling', 'conc', 'pairing')],
        ['envS',  lin('sigma', R.sLow, R.sHigh), 'Strength while held follows the speed of the stars: from 30 % for the slowest to 100 % for the fastest.', meta('Strength while held', 'sigma', 'pairing')],
        ['envR',  lin('rkpc', R.rShort, R.rLong),'Ringing out follows true size (kiloparsecs): from 80 ms for the smallest to 1.2 s for the largest.', meta('Ringing out', 'rkpc', 'pairing')],
        ['fmtF1', lin('ug', R.f1Hi, R.f1Lo),     'Tone colour 1 sits higher (up to 900 Hz) for a bluer u−g colour, lower (300 Hz) for a redder one.', meta('Tone colour 1, position', 'ug', 'pairing')],
        ['fmtB1', lin('sf', R.bNone, R.bFull),   'Tone colour 1 is brought out more (0 to +12 dB) the stronger the Hα emission.', meta('Tone colour 1, strength', 'sf', 'pairing')],
        ['fmtF2', lin('age', R.f2Hi, R.f2Lo),    'Tone colour 2 darkens (2400 → 900 Hz) as the 4000 Å break grows, i.e. as the stars age.', meta('Tone colour 2, position', 'age', 'pairing')],
        ['fmtB2', lin('age', R.bNone, R.bFull),  'Tone colour 2 is brought out more (0 to +12 dB) in galaxies with older stars.', meta('Tone colour 2, strength', 'age', 'pairing')],
        ['fmtF3', lin('sersic', R.f3Lo, R.f3Hi), 'Tone colour 3 sits higher (2400 → 4500 Hz) the more packed the light (Sérsic index).', meta('Tone colour 3, position', 'sersic', 'pairing')],
        ['fmtB3', lin('lum', R.bNone, R.bFull),  'Tone colour 3 is brought out more (0 to +12 dB) the more luminous the galaxy really is.', meta('Tone colour 3, strength', 'lum', 'pairing')],
        ...WIDTHS('sigma', SIGW, SIGW_M), ...SED() ] },
    { id:'body', title:'Mass and structure',
      summary:'How the galaxy is built: stellar mass sets the pitch, brightness the loudness; shape, concentration, star speeds and true size shape the envelope and the three tone colours; the galaxy’s own light gives the overtones.',
      rules:[
        PITCH_MASS, AMP,
        ['envA',  lin('sersic', R.aSlow, R.aFast), 'The start of the note follows shape: a packed, ball-like galaxy starts at once (5 ms), a spread-out disc swells in (250 ms).', meta('Start of the note', 'sersic', 'pairing')],
        ['envD',  lin('conc', R.dSlow, R.dFast),   'Settling follows concentration: the more centrally concentrated, the quicker the settle (400 → 30 ms).', meta('Settling', 'conc', 'pairing')],
        ['envS',  lin('sigma', R.sLow, R.sHigh),   'Strength while held follows the speed of the stars: from 30 % for the slowest to 100 % for the fastest.', meta('Strength while held', 'sigma', 'pairing')],
        ['envR',  lin('rkpc', R.rShort, R.rLong),  'Ringing out follows true size: from 80 ms for the smallest to 1.2 s for the largest.', meta('Ringing out', 'rkpc', 'pairing')],
        ['fmtF1', lin('rkpc', R.f1Hi, R.f1Lo),     'Tone colour 1 sits lower (900 → 300 Hz) the larger the galaxy really is, like a larger resonating body.', meta('Tone colour 1, position', 'rkpc', 'pairing')],
        ['fmtB1', lin('mass', R.bNone, R.bFull),   'Tone colour 1 is brought out more (0 to +12 dB) in heavier galaxies.', meta('Tone colour 1, strength', 'mass', 'pairing')],
        ['fmtF2', lin('lum', R.f2Hi, R.f2Lo),      'Tone colour 2 sits lower (2400 → 900 Hz) the more luminous the galaxy really is.', meta('Tone colour 2, position', 'lum', 'pairing')],
        ['fmtB2', lin('sigma', R.bNone, R.bFull),  'Tone colour 2 is brought out more (0 to +12 dB) the faster its stars move.', meta('Tone colour 2, strength', 'sigma', 'pairing')],
        ['fmtF3', lin('sersic', R.f3Lo, R.f3Hi),   'Tone colour 3 sits higher (2400 → 4500 Hz) the more packed the light.', meta('Tone colour 3, position', 'sersic', 'pairing')],
        ['fmtB3', lin('conc', R.bNone, R.bFull),   'Tone colour 3 is brought out more (0 to +12 dB) in concentrated galaxies.', meta('Tone colour 3, strength', 'conc', 'pairing')],
        ...WIDTHS('sigma', SIGW, SIGW_M), ...SED() ] },
    { id:'life', title:'Stars: age and birth',
      summary:'The life of the stars: the age of the stars sets the pitch and how long the note lasts, Hα emission (newly forming stars) how sharply it starts and settles, colour the tone colours, brightness the loudness; the galaxy’s own light gives the overtones.',
      rules:[
        PITCH_AGE, AMP,
        ['envA',  lin('sf', R.aSlow, R.aFast),   'The start of the note follows Hα emission (mostly newly forming stars): strong emission starts at once (5 ms), none swells in (250 ms).', meta('Start of the note', 'sf', 'pairing')],
        ['envD',  lin('sf', R.dSlow, R.dFast),   'Settling follows Hα emission: the stronger, the quicker the settle (400 → 30 ms).', meta('Settling', 'sf', 'pairing')],
        ['envS',  lin('age', R.sLow, R.sHigh),   'Strength while held follows the age of the stars: from 30 % for the youngest to 100 % for the oldest.', meta('Strength while held', 'age', 'pairing')],
        ['envR',  lin('age', R.rShort, R.rLong), 'Ringing out follows the age of the stars: from 80 ms for the youngest to 1.2 s for the oldest.', meta('Ringing out', 'age', 'pairing')],
        ['fmtF1', lin('ug', R.f1Hi, R.f1Lo),     'Tone colour 1 follows the u−g colour: bluer is higher (900 Hz), redder is lower (300 Hz).', meta('Tone colour 1, position', 'ug', 'pairing')],
        ['fmtB1', lin('sf', R.bNone, R.bFull),   'Tone colour 1 is brought out more (0 to +12 dB) the stronger the Hα emission.', meta('Tone colour 1, strength', 'sf', 'pairing')],
        ['fmtF2', lin('gr', R.f2Hi, R.f2Lo),     'Tone colour 2 follows the g−r colour: bluer is higher (2400 Hz), redder is lower (900 Hz).', meta('Tone colour 2, position', 'gr', 'pairing')],
        ['fmtB2', lin('age', R.bNone, R.bFull),  'Tone colour 2 is brought out more (0 to +12 dB) in galaxies with older stars.', meta('Tone colour 2, strength', 'age', 'pairing')],
        ['fmtF3', lin('ri', R.f3Hi, R.f3Lo),     'Tone colour 3 follows the r−i colour: bluer is higher (4500 Hz), redder is lower (2400 Hz).', meta('Tone colour 3, position', 'ri', 'pairing')],
        ['fmtB3', lin('sf', R.bFull, R.bNone),   'Tone colour 3 is brought out more (0 to +12 dB) in quiet galaxies without Hα emission.', meta('Tone colour 3, strength', 'sf', 'pairing')],
        ...WIDTHS('sigma', SIGW, SIGW_M), ...SED() ] },
    { id:'depth', title:'Distance and depth',
      summary:'How far away the galaxy is: redshift lowers the pitch (a real effect, enlarged so that it can be heard), darkens the three tone colours and lengthens the note; brightness sets the loudness, true brightness how much the tone colours stand out, dust in our own Galaxy their width; the overtones are the galaxy’s light as it reaches us, already redshifted.',
      rules:[
        PITCH_Z, AMP,
        ['envA',  lin('z', R.aFast, R.aSlow),    'The start of the note follows distance: near galaxies start at once (5 ms), far ones swell in (250 ms).', meta('Start of the note', 'z', 'pairing')],
        ['envD',  lin('z', R.dFast, R.dSlow),    'Settling follows distance: the farther, the slower (30 → 400 ms).', meta('Settling', 'z', 'pairing')],
        ['envS',  lin('ang', R.sLow, R.sHigh),   'Strength while held follows size in the sky: from 30 % for galaxies that look small to 100 % for those that look large.', meta('Strength while held', 'ang', 'pairing')],
        ['envR',  lin('z', R.rShort, R.rLong),   'Ringing out follows distance: from 80 ms for near galaxies to 1.2 s for far ones, like an echo.', meta('Ringing out', 'z', 'pairing')],
        ['fmtF1', lin('z', R.f1Hi, R.f1Lo),      'All three tone colours move lower with distance (tone colour 1: 900 → 300 Hz, 2: 2400 → 900 Hz, 3: 4500 → 2400 Hz).', meta('Position of the tone colours', 'z', 'pairing')],
        ['fmtF2', lin('z', R.f2Hi, R.f2Lo),      null],
        ['fmtF3', lin('z', R.f3Hi, R.f3Lo),      null],
        ['fmtB1', lin('lum', R.bNone, R.bFull),  'All three tone colours are brought out more (0 to +12 dB) the more luminous the galaxy really is.', meta('Strength of the tone colours', 'lum', 'pairing')],
        ['fmtB2', lin('lum', R.bNone, R.bFull),  null],
        ['fmtB3', lin('lum', R.bNone, R.bFull),  null],
        ...WIDTHS('ext', 'The width of all three tone colours follows the dust of our own Milky Way in front of the galaxy (not dust in the galaxy itself): more dust, a wider, softer resonance.', meta('Width of the tone colours', 'ext', 'pairing')),
        ...SED() ] },
    // A linear model can only follow a path along which every control moves
    // steadily in one direction. I → E → A and A → O → U are such vowel paths
    // (the full circle I-E-A-O-U is not: the first formant rises and falls
    // again), and two-choice paths are exactly linear.
    { id:'vowels', title:'Singing galaxies: I – E – A',
      summary:'Every galaxy sings a vowel that tells the age of its stars: the youngest say “I”, middle-aged ones “E”, the oldest an open “A”. Stellar mass sets the pitch, brightness the loudness, Hα emission the note shape, colour the tone.',
      rules:[
        ...path('age', [V['I'], V['E'], V['A']],
          'The vowel follows the age of the stars (D4000): young galaxies sing “I”, then “E”, the oldest “A”. (All nine tone-colour controls move along this path.)', meta('Vowel', 'age', 'pairing'), ['“I”', '“E”', '“A”']),
        PITCH_MASS, AMP,
        ...path('sf', [SH['Swell'], SH['Pluck']],
          'The note shape follows Hα emission (mostly newly forming stars): quiet galaxies swell in like a choir, galaxies forming stars are plucked.', meta('Note shape', 'sf', 'pairing'), ['swell', 'pluck']),
        ...path('gr', [TN['Bright'], TN['Mellow']],
          'The tone (the 16 overtones) follows colour: blue galaxies have a bright tone, red ones a mellow one.', meta('Tone (overtones)', 'gr', 'pairing'), ['bright', 'mellow']) ] },
    { id:'vowels-distance', title:'Singing galaxies: A – O – U',
      summary:'Every galaxy sings a vowel that tells how far away it is: near galaxies an open “A”, those farther off “O”, the most distant a dark “U”. Distance also lowers the pitch (a real effect, enlarged); brightness sets the loudness, size in the sky the note shape, colour the tone.',
      rules:[
        ...path('z', [V['A'], V['O'], V['U']],
          'The vowel follows distance (redshift): near galaxies sing “A”, then “O”, the farthest “U”. (All nine tone-colour controls move along this path.)', meta('Vowel', 'z', 'pairing'), ['“A”', '“O”', '“U”']),
        PITCH_Z, AMP,
        ...path('ang', [SH['Staccato'], SH['Swell']],
          'The note shape follows size in the sky: galaxies that look small give a short note, large ones a long swell.', meta('Note shape', 'ang', 'pairing'), ['short (staccato)', 'swell']),
        ...path('gr', [TN['Bright'], TN['Mellow']],
          'The tone (the 16 overtones) follows colour: blue galaxies have a bright tone, red ones a mellow one.', meta('Tone (overtones)', 'gr', 'pairing'), ['bright', 'mellow']) ] },
    { id:'orchestra', title:'Flute to bell (shape)',
      summary:'The shape of a galaxy chooses its instrument: spread-out discs play like a flute, packed balls like a bell, and everything in between is a blend of the two. Stellar mass sets the pitch, brightness the loudness.',
      rules:[
        ...path('sersic', [withRes(IN['Flute']), withRes(IN['Bell'])],
          'The instrument follows shape (Sérsic index): a flute for spread-out discs, a bell for the most packed galaxies, a blend in between. (Note shape, the 16 overtones and the resonances move along this path.)', meta('Instrument', 'sersic', 'pairing'), ['flute', 'bell']),
        PITCH_MASS, AMP ] },
    { id:'strings', title:'Violin to piano (star formation)',
      summary:'How strongly a galaxy forms stars (its Hα emission) chooses its instrument: quiet galaxies are bowed like a violin, star-forming ones struck like a piano. The age of the stars sets the pitch, brightness the loudness.',
      rules:[
        ...path('sf', [withRes(IN['Violin']), withRes(IN['Piano'])],
          'The instrument follows Hα emission (mostly newly forming stars): a violin for quiet galaxies, a piano for those forming stars, a blend in between. (Note shape, the 16 overtones and the resonances move along this path.)', meta('Instrument', 'sf', 'pairing'), ['violin', 'piano']),
        PITCH_AGE, AMP ] },
    { id:'voices', title:'Near and far (characters)',
      summary:'Distance sets the whole character of the sound — pitch, loudness, note shape, overtones and resonance: nearby galaxies are warm and close, the most distant a faint, long, muffled echo. Here loudness follows distance, not brightness.',
      rules:[
        ...path('z', [CH['Warm and close'], CH['Distant echo']],
          'The character follows distance: “warm and close” for near galaxies, “distant echo” for the farthest. Pitch, loudness, note shape and the 16 overtones all move along this path, so here a far galaxy is quieter and lower whatever its brightness.', meta('Character: pitch, loudness, note shape, overtones', 'z', 'pairing'), ['warm and close', 'distant echo']),
        ...path('z', [withRes(RS['None (plain)']), withRes(RS['Muffled'])],
          'The resonance follows distance too: plain for near galaxies, muffled for far ones.', meta('Resonance', 'z', 'pairing'), ['plain', 'muffled']) ] }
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
      // A rule speaks for its own output and the untitled ones after it (a vowel
      // path moves nine controls, the overtone rule sixteen): report the median
      // R² of those that vary, on the training galaxies and on unseen ones.
      rules: M.rules.map((r, i) => [r, i]).filter(([r]) => r[2]).map(([r, i]) => {
        if (!r[3] || !r[3].part || !QUANT[r[3].q] || !['measured', 'direct', 'enlarged', 'pairing'].includes(r[3].kind)) throw new Error(M.id + ': rule for ' + r[0] + ' lacks part / quantity / kind');
        const outs = [r[0]];
        for (let j = i + 1; j < M.rules.length && !M.rules[j][2]; j++) outs.push(M.rules[j][0]);
        const med = (arr) => { const v = arr.filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
        const r2 = med(outs.map(id => met.r2[outIds.indexOf(id)]));
        const r2u = med(outs.map(id => holdR2[outIds.indexOf(id)]));
        const m = r[3];
        return { out: r[0], outs, part: m.part, q: m.q, kind: m.kind, text: r[2], ...(m.steps && m.axis ? { steps: m.steps, axis: m.axis } : {}),
                 r2: r2 === null ? null : round(r2), r2Unseen: r2u === null ? null : round(r2u) };
      }) };
    out.push(file);
  }
  const qNames = {}; for (const k of Object.keys(QUANT)) qNames[k] = QUANT[k].name;
  return { files: out, used: recs.length, total: ALL_RECS.length, qNames };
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
    `**Kind** says how much physics a rule carries: *measured* — the sound is the measurement itself (the overtones are the galaxy's ` +
    `observed light in the five SDSS bands); *direct* — the measurement rescaled onto a hearing scale; *enlarged* — a real physical ` +
    `effect made larger so that it can be heard; *pairing* — a pairing chosen for listening, which nature does not fix ` +
    `(a heavier galaxy is not "lower" in any physical sense).\n\n` +
    `Load them in the app: **Teach** → *A · Ready-made models*, or "Open a saved model" with these files.\n`;
  for (const f of res.files) {
    md += `\n## ${f.preset.title} (\`${f.preset.id}.lr.json\`)\n\n${f.preset.summary}\n\n| Sound | Follows | Kind | Rule | R² (fit) | R² (unseen) |\n|---|---|---|---|---|---|\n`;
    for (const r of f.preset.rules) {
      const i = f.outputIds.indexOf(r.out);
      const ho = r.r2Unseen;
      md += `| ${r.part} | ${res.qNames[r.q]} | ${r.kind} | ${r.text} | ${r.r2 === null ? '—' : r.r2.toFixed(2)}${r.outs.length > 1 ? ` (median of ${r.outs.length})` : ''} | ${ho === null ? '—' : ho.toFixed(2)} |\n`;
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
