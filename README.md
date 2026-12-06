<div align="center">

# Baryon

### Listen to galaxies.

Explore a real patch of sky from the Sloan Digital Sky Survey in your browser,<br>
click any of its 6 377 galaxies, and hear it.

**[▶ Open Baryon in your browser](https://saimgulay.github.io/Baryon-An-Audio-Visual-Galaxy-Inspection-Sonification-Tool/)**
· no install · no account · one HTML file

<br>

<img src="docs/screenshots/baryon-sky.png" alt="Baryon: a field of SDSS galaxies filling the window, with the navigation rail on the left and the galaxy card showing the catalogue record of the galaxy under the pointer" width="100%">

</div>

---

## What it does

Every galaxy in the field is a real spectroscopic measurement (SDSS DR8 with
the MPA-JHU value-added catalogue). Baryon draws them physically — Sérsic light
profiles and Lupton colour — and turns their properties into sound: brightness,
colour, distance, size, shape, mass, the age of their stars, how actively they
form stars.

| | |
|---|---|
| **Click a galaxy, hear it** | Works the moment the page opens. Each galaxy's timbre is its own spectrum: its 16 overtones are its measured flux from the infrared (z) to the ultraviolet (u) band, so bluer galaxies sound brighter. |
| **Always know what you hear** | A *Now hearing* panel on the sky names the active model, switches it on and off, swaps it for another, and lists every part of the sound: what it follows, the two ends of its scale as the model really plays them, and a dot for the galaxy you just heard. Tap a line for the full rule. |
| **Teach the sound** | Linear Regression for people who have never heard of it. Pick the kind of galaxies you want (*blue star-forming discs*, *red quiet ellipticals*, *giants*, …), give them a sound by name (*vowel A*, *violin*, *pluck*, *high*, …), and the app learns the rule, says it in a sentence and plays it across the whole catalogue. |
| **Nine ready-made models** | One click each: *Galaxy portrait*, *Mass and structure*, *Stars: age and birth*, *Distance and depth*, *Singing galaxies* (vowels by age, or by distance), *Flute to bell*, *Violin to piano*, *Near and far*. |
| **Map it yourself** | Wire any of 22 catalogue values to any of 31 sound controls (pitch, loudness, envelope, three formants, sixteen overtones) — directly, as a profile, or by regression. |
| **Routes through space** | Click a start galaxy and an end galaxy; Baryon finds a path through 3-D comoving space and plays every stop, the rhythm following the real distances. |
| **Safe to listen** | A level check, a hard output ceiling (default −12 dBFS), an optional EQ and a *Mute all* button that silences everything instantly. |

<table>
<tr>
<td width="50%"><img src="docs/screenshots/baryon-teach.png" alt="The Teach page: How Teach works, two ways in (a ready-made model or teach your own), the four steps with their state, and what to do next"></td>
<td width="50%"><img src="docs/screenshots/baryon-learned.png" alt="What the model was taught: the vowel follows stellar age, pitch follows stellar mass, each with how closely it is followed"></td>
</tr>
<tr>
<td><b>Teach</b> — a guide on top: use a ready-made model, or teach your own in four steps, each with its state and what to do next.</td>
<td><b>What it learned</b> — every rule in plain words, with how closely the model follows it.</td>
</tr>
<tr>
<td><img src="docs/screenshots/baryon-route.png" alt="A route planned through the field from a start to an end galaxy, playing"></td>
<td align="center"><img src="docs/screenshots/baryon-phone.png" alt="Baryon on a phone: the rail becomes a bottom tab bar" width="46%"></td>
</tr>
<tr>
<td><b>Route</b> — three clicks: start, end, Start.</td>
<td><b>Phone</b> — the same app, with a bottom tab bar.</td>
</tr>
</table>

## Start in thirty seconds

1. **[Open Baryon](https://saimgulay.github.io/Baryon-An-Audio-Visual-Galaxy-Inspection-Sonification-Tool/)**
   — or download this repository and open `sky_patch_interactive.html`.
2. **Click any galaxy.** It sings: young stars say "I", old ones "A", and
   heavier galaxies sing lower (the ready-made *Singing galaxies* model is on from the start).
   Too loud or too quiet? **Level** on the left. **Mute all** is at the top right.
3. **Teach** on the left → press another ready-made model, or teach your own
   by showing a few galaxies and how each should sound.
4. **Route** on the left → click a galaxy, click another, press **Start**.

Everything lives on the rail at the left — **Sky**, **Data** · **Teach**, **Map**,
**Voice**, **Route** · **Level**, **EQ** · **Access**, **Help**, **About** — and
opens in one drawer on the right.

## The idea

Baryon follows the musicolinguistic approach to sonification of Saim Gülay's
MSc thesis, *A Musicolinguistic Approach to Data Sonification in Real-Time
Immersive Systems* (University of Nottingham, 2025,
[doi:10.5281/zenodo.17750142](https://doi.org/10.5281/zenodo.17750142)).
As language has a phonetic form, a syntax and a meaning that together make a
conceptual structure (Bierwisch), a sonification has three layers:

| Layer | What it is | In Baryon |
|---|---|---|
| **Phonetics** | the sound material: pitch, loudness, envelope, formants (vowels), overtones | **Voice** |
| **Semantics** | what each part of the sound stands for | **Map**, and **Teach** (linear regression learns it from examples, as in the thesis) |
| **Syntax** | how sounds are ordered in time | **Route** (rhythm follows real distances) |

In the thesis' pilot study (ten participants, a real-time simulation) the three
layers together were rated more immersive than the phonetic or the syntactic
layer alone, and 8 of 10 participants preferred them; workload and EEG
attention showed no clear differences.

## Inside

- **One self-contained HTML file.** The catalogue (6 377 galaxies, 8° × 8° around
  α 239.75°, δ +27.27°) is embedded; no network access is needed. Load your own
  CSV / TSV / JSON from **Data** (short keys or the long column names of
  `galaxy_catalog.csv`).
- **Renderer.** Gnomonic projection, Sérsic profiles from Petrosian
  concentration, Lupton asinh colour or a CIE 1931 SED colour.
- **Synth.** Web Audio additive synthesis (16 harmonics), ADSR, three formant
  filters, a five-band EQ, a limiter with its make-up gain removed and a
  sample-peak ceiling — no sample leaves the app above the cap.
- **Mapping.** Inputs are scaled to the active catalogue's 1st–99th percentile
  (log scale for fluxes and radii); pitch maps in octaves, levels in decibels.
- **Regression.** Closed-form ridge regression `W = (XᵀX + λI)⁻¹ XᵀY`, learned on
  each control's hearing scale; models save and load as `.lr.json`.
- **Routes.** Dijkstra over 24- and 6-nearest-neighbour graphs and a greedy
  baseline, in ΛCDM comoving coordinates (Planck 2018).

### Ready-made models

All nine use every catalogue input and every sound control and were trained —
deterministically, with the app's own engine — on the 6 174 bundled galaxies
with valid spectroscopy. Their targets come from rules over physical measurements ("the more
massive, the lower the pitch", "the faster the stars move, the wider the
resonances", "young galaxies sing *I*, old ones *A*"). Every rule
and how well the model follows it, on seen and unseen galaxies, is in
[`models/README.md`](models/README.md) — and in the app, next to the loaded
model. Each rule is marked as *the measurement itself* (the overtones are the
galaxy's observed light), *the measurement, rescaled*, *a real effect, enlarged*
(redshift lowers the frequency of light by at most about a fifth here; the
models enlarge it so it can be heard) or *a chosen pairing* (heavier → lower is
a choice for listening, not a law of nature). The galaxy card shows, for any
galaxy, why it sounds as it does. Rebuild them with
`node tools/build_presets.cjs`.

## Repository

```
.
├── index.html                   # GitHub Pages entry → the app
├── sky_patch_interactive.html   # the application (single file)
├── models/                      # ready-made Linear Regression models + their rules
├── tools/build_presets.cjs      # deterministic builder of those models
├── tests/                       # end-to-end checks in headless Chromium
├── docs/screenshots/            # images used here
├── galaxy_catalog.csv           # source CSV for provenance
├── download_spectra.py          # helper to mirror MPA-JHU spectra subsets
├── sky_patch_image*.png         # static reference renders
└── CITATION.cff · LICENSE
```

Documentation: the in-app **Help** drawer covers every control; more in the
[project wiki](https://github.com/saimgulay/Baryon-An-Audio-Visual-Galaxy-Inspection-Sonification-Tool/wiki).

## Tests

`tests/baryon.test.cjs` drives the real page in headless Chromium — about a
hundred checks: the sound of a first click, the mapping and its scales, the
regression and its file format, the nine models and their generalisation to
unseen galaxies, teaching by example through the interface, routes, dataset
loading, keyboard shortcuts, the navigation shell, and that no sample ever
exceeds the output cap.

```bash
cd tests && npm install && npx playwright install chromium && npm test
```

## Data and credits

SDSS DR8 (Aihara et al. 2011, ApJS 193, 29) with MPA-JHU value-added products
(Brinchmann et al. 2004, MNRAS 351, 1151); SDSS model magnitudes, AB system;
Spectro-1D redshifts (Bolton et al. 2012). Projection: Calabretta & Greisen
2002. Colour: Lupton et al. 2004. Light profile: Sérsic 1968, Ciotti & Bertin
1999; concentration → index: Strateva et al. 2001. Cosmological distances:
Hogg 1999. Vowel formants: Peterson & Barney 1952.

## License

**Baryon Non-Commercial Attribution License v1.0** — CC BY-NC 4.0 style, with
two binding extras: attribution is mandatory for any use, and commercial use
requires prior written permission. See [`LICENSE`](LICENSE).

## Citing

> Gülay, S. (2026). *Baryon: A Galaxy Inspector & Sonification Tool* (v1).

Machine-readable metadata is in [`CITATION.cff`](CITATION.cff).

## Contact

Saim Gülay — gulaysaim@hotmail.com
