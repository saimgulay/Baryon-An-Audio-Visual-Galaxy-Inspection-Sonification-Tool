# Baryon

**A Galaxy Inspector & Sonification Tool**

Baryon is a single-file, install-free instrument for browsing real SDSS
galaxy fields *and* listening to them. Pan and zoom across a tangent-plane
projection of the sky, hover any galaxy to see its catalogue record, build
a route across a k-NN graph, then let the synth turn that route into
sound. A built-in ridge-regression panel lets you teach the synth to
predict its own settings from catalogue inputs, and export the resulting
model as JSON.

> Open `sky_patch_interactive.html` in any modern browser. That's it.

---

## Highlights

- **Real data.** 6 377 galaxies from SDSS DR8 + the MPA-JHU value-added
  catalogue (an 8° × 8° field), embedded directly in the HTML. Load your
  own CSV / TSV / JSON from the Dataset panel — short keys or the long
  column names of `galaxy_catalog.csv` both work.
- **Reproducible renderer.** Sérsic light profiles → multi-band flux →
  Lupton-asinh colour. Every pixel is computable from the schema.
- **Web Audio synth.** PeriodicWave with 16 harmonics, three peaking
  formant filters, ADSR, a master peak limiter and a sample-peak ceiling
  that guarantees no sample leaves the app above the cap (default
  −12 dBFS).
- **Galaxy timbre = its spectrum.** Each galaxy's 16 harmonics are its
  observed ugriz flux densities F<sub>ν</sub>, sampled at optical
  frequencies rising linearly from the z band (H1) to the u band (H16):
  bluer galaxies sound brighter, redder ones darker.
- **Safety-critical audio controls.** 🚨 PANIC emergency mute as the
  last node before the speakers (keyboard: <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>.</kbd>),
  plus an optional five-band parametric **Frequency EQ** on the master
  bus — off by default, with *Low-cut*, *Presence +*, *Soft* presets
  for hearing-accommodation.
- **Sonification mappings.** Any catalogue input can drive any synth
  output, in independent groups with three modes: **Direct 1:1** (input i
  → output i, the default), **Graph** (an ordered profile of commensurable
  inputs resampled onto several outputs) and **Linear Regression**.
  Inputs are scaled to the active dataset's 1st–99th percentile range
  (log scale for fluxes and radii); pitch-like outputs map
  logarithmically, levels in dB.
- **Linear regression, taught by example.** In *Data → sound mapping*
  a group in Linear Regression mode learns the mapping from examples
  instead of wiring: pick any of the 22 inputs and 31 outputs with the
  group's chips (or the plain quick picks), filter the galaxies you want
  to teach in plain words (distance, brightness, colour, size, shape,
  activity, mass, age — matching galaxies are ringed in the sky and can
  be added twenty at a time), and say how they should sound with named
  choices — pitch, loudness, note shape (click, pluck, bell, swell,
  organ), vowel (A E I O U Ö Ü ı) and tone — or fine-tune any control
  with its slider. The group learns a
  ridge model `(XᵀX + λI)⁻¹ XᵀY` in the outputs' perceptual space and
  explains, for every output, which input moves it, which way and how
  strongly; you can try any galaxy, tour the range, and *Apply &
  activate* as with any other group. The numeric table, λ, metrics and
  JSON import/export (v2; v1 files still load) stay under *Advanced*
  and edit the same examples.
- **Ready-made models.** Nine Linear Regression models ship with the app:
  four physical ones (*Galaxy portrait*, *Mass and structure*, *Stars:
  age and birth*, *Distance and depth*) and five built from the app's
  named sound choices — two vowel models (*Singing galaxies: I – E – A*
  by stellar age, *A – O – U* by distance), two instrument models
  (*Flute to bell* by shape, *Violin to piano* by star formation) and
  *Near and far (characters)*. Each uses all 22 inputs and sets all 31 outputs,
  and was trained — deterministically, with the app's own engine — on
  every bundled galaxy with valid spectroscopy, from physical rules such
  as "the more massive, the lower the pitch" or "velocity dispersion
  widens the resonances as it widens spectral lines". Rules and R²
  (fit and unseen galaxies) are in [`models/README.md`](models/README.md);
  rebuild with `node tools/build_presets.cjs`.
- **Route engine.** Dijkstra over k-nearest-neighbour graphs (24-NN and
  6-NN) in 3-D comoving coordinates (Planck 2018 ΛCDM), greedy
  nearest-step as a baseline. One note per stop, so the rhythm follows
  the 3-D spacing; routes stay attached to their galaxies while you pan
  and zoom.
- **Camera HUD.** Bottom-right translucent overlay; never covers the
  scale-bar, lifts to full opacity on hover.
- **Accessibility.** Layout-safe UI scaling via CSS `zoom` (90 %–120 %),
  AAA contrast on default theme, single-key audio mute (<kbd>M</kbd>),
  `prefers-reduced-motion` honoured.
- **In-app How-to** + the project [wiki](https://github.com/saimgulay/Baryon-An-Audio-Visual-Galaxy-Inspection-Sonification-Tool/wiki).

## Quick start

1. Open `sky_patch_interactive.html`.
2. **Click any galaxy** — it plays at once. A default mapping
   (brightness → pitch) is on, so brighter galaxies sound higher.
   Too loud or too quiet? Top bar → **Sound-check** (cap −12 dBFS).
3. Drag the sky to move, wheel to zoom; hover a galaxy for its record.
4. **Sonification → Route planner**: click a start galaxy, click an end
   galaxy, press **Start** (or <kbd>Space</kbd>). The route is planned
   for you and every stop plays a note.
5. **Sonification → Data → sound mapping**: choose which galaxy values
   change which parts of the sound; changes are heard at once.
6. **Teach by example · Linear Regression** (top bar): load one of the
   four ready-made models with one click, or show a few galaxies and how
   each should sound and let the group learn the rule.

## Repository layout

```
.
├── sky_patch_interactive.html   # the application (single file)
├── galaxy_catalog.csv           # source CSV for provenance
├── download_spectra.py          # helper to mirror MPA-JHU spectra subsets
├── sky_patch_image.png          # static reference render
├── sky_patch_image_labeled.png  # same, with sdss_name labels
├── README.md                    # this file
├── LICENSE                      # Baryon NC + Mandatory-Attribution license
├── CITATION.cff                 # machine-readable citation metadata
├── models/                      # ready-made Linear Regression models (.lr.json) + their rules
├── tools/build_presets.cjs      # deterministic builder of those models
└── tests/                       # end-to-end checks in headless Chromium
    ├── baryon.test.cjs
    └── package.json
```

## Documentation

The full reference lives in the project's
[GitHub Wiki](https://github.com/saimgulay/Baryon-An-Audio-Visual-Galaxy-Inspection-Sonification-Tool/wiki); the in-app **❓ How to** panel
covers every control.

## Reproducibility

Baryon is a **single self-contained HTML file** with no external
runtime dependencies. The same file, opened on any modern browser,
will:

- Render the bundled field identically (the renderer is deterministic:
  no random numbers are used).
- Produce the same audio output for the same route + mapping + osc
  state, sample-for-sample within host floating-point determinism.
- Solve the same ridge regression to the same coefficients (closed-form,
  no random init).

## Tests

`tests/baryon.test.cjs` loads the real `sky_patch_interactive.html` in
headless Chromium and checks, against the embedded catalogue:

- single-input and multi-input mappings vary per galaxy and each Direct
  pair depends only on its own input;
- flux, RA and Dec inputs span their range instead of saturating;
- pitch maps one octave per equal step, levels in dB; a ridge model
  learns an exponential pitch law exactly, round-trips through save/load,
  and version-1 model files still play as trained;
- the galaxy timbre equals its u/z flux-density ratio and is brighter for
  bluer galaxies;
- planned routes stay attached to their galaxies through pans, pause when
  out of view and come back;
- <kbd>Space</kbd> plays/pauses, <kbd>M</kbd> mutes, the status strip
  reads the real AudioContext;
- the samples that reach the audio destination never exceed the cap
  (−6, −12 and −20 dBFS, with full amplitude and +24 dB formant boosts);
- Linear Regression group, taught by example inside *Data → sound
  mapping* (the only sonification path): all 22 inputs and 31 outputs
  available; missing choices and examples asked for in plain words;
  a warning when galaxies in view would all sound alike; contrasting
  galaxies offered; examples changed and removed; a three-input,
  three-output model recovers which input drives which output and
  explains it; try-a-galaxy; *Apply & activate*; the Advanced table
  shows the same examples; model file round trip;
- `galaxy_catalog.csv`, short-key JSON, RA-wraparound and quoted CSV
  files load and really replace the catalogue; files missing required
  columns are rejected with a clear message.

```bash
cd tests && npm install && npx playwright install chromium && npm test
```

## Evaluation — HCI / usability layer

Baryon's user interface is grounded in published HCI frameworks rather
than ad-hoc preference. This evaluation is summarised here; the full
audit lives in the project [wiki](https://github.com/saimgulay/Baryon-An-Audio-Visual-Galaxy-Inspection-Sonification-Tool/wiki).
**No existing feature was removed or hidden** during the usability pass
— every change is additive.

**Frameworks applied.** Nielsen's 10 usability heuristics (1994);
Shneiderman & Plaisant's 8 Golden Rules; Fitts's Law (1954) for
target-size and travel-cost optimisation; the Hick–Hyman Law (1952)
for decision-cost reduction through progressive disclosure;
Miller (1956, 7 ± 2) for grouping the sonification controls into
three cognitively-manageable bundles (Phonetics / Syntax / Semantics);
Norman (2013) signifier–feedback theory for the canvas grab-cursor
and AudioContext-resume toast; Wickens (2008) multiple-resource
theory to justify the orthogonal visual + aural channel split; and
WCAG 2.2 Level AA for access compliance.

**Instantiated mechanisms.** A first-run **onboarding tour** (4 steps,
dismissable, persists in `localStorage`) addresses Nielsen H10 (help);
a persistent **status strip** (audio state · live galaxy count · route
state) addresses H1 (visibility); an **aria-live toast stack**
(`role="status" aria-live="polite" aria-atomic="true"`) addresses H1
and H9 (error recovery); a global **keyboard-shortcut layer** with an
on-demand cheatsheet (`?` or `F1`) addresses H7 (flexibility and
efficiency); `Esc` closes every modal, panel, and overlay (H3,
user control); a gesture-gated **AudioContext resume** complies with
modern browser autoplay policy without breaking Norman's feedback loop.

**Accessibility.** Default-theme text contrast ≥ 14:1 (AAA); accent
buttons ≥ 7:1 (AA). All panels, toasts, the tour, and the cheatsheet
are keyboard-reachable; `:focus-visible` rings meet WCAG 2.2 § 2.4.7.
CSS `zoom` is used for layout-safe UI scaling rather than `font-size`,
preserving projection pixel-accuracy on the canvas. The
`prefers-reduced-motion` media query disables toast slide-in and HUD
opacity-fade.

**Measurement plan (formative, SUS-anchored).** Targets for a between-
subjects study with untrained participants: time-to-first-audible-note
≤ 90 s (median); task-success rate on *"sonify a route between two
galaxies you pick"* ≥ 0.90; mean error rate (toast-observed) ≤ 1.0 per
completed task; System Usability Scale (Brooke, 1996) score ≥ 72
corresponding to *"good"* per the adjective-rating calibration of
Bangor, Kortum & Miller (2008). The toast pipeline, status strip and
tour-completion event together provide the instrumentation needed for
these measurements; telemetry is deliberately **opt-in** and disabled
by default (privacy first).

**Summary.** The usability layer (~300 lines, a single name-scoped
IIFE) contains no private state other modules depend on, so it is
both auditable and reversible. Under a standard Nielsen walk-through
the current build exhibits no category-level gap, and under WCAG 2.2
AA the instrumented UI surface is compliant.

## License

Baryon is open source under the **Baryon Non-Commercial Attribution
License v1.0**, a CC BY-NC 4.0-style license with two binding extras:

- **Attribution is mandatory** for any use, including non-commercial.
- **Commercial use requires prior written permission** from the author.

See [`LICENSE`](LICENSE) for the full text and definitions.

## Citing

If Baryon contributes to your research, teaching or art:

> Gülay, S. (2026). *Baryon: A Galaxy Inspector & Sonification Tool*
> (v1).

A `CITATION.cff` is provided for automatic resolution. The underlying
data and methods (SDSS DR8, MPA-JHU, Sérsic, Lupton-asinh, ridge
regression, Dijkstra, Hogg 1999 cosmological distances) are listed in the in-app
**❓ How to → Citations** section and should be cited alongside the
tool.

## Contact

Saim Gülay — gulaysaim@hotmail.com
