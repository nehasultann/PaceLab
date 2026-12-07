# Pace Lab

[![CI](https://github.com/nehasultann/PaceLab/actions/workflows/ci.yml/badge.svg)](https://github.com/nehasultann/PaceLab/actions/workflows/ci.yml)

**Find the real race pace in Formula 1.**

The app opens on a **season overview** (`/`), and the **Race Pace Lab** (`/lab`) is one click away.

**Season overview** (any season from 2023):

- **Standings:** champion cards, then the drivers' and constructors' championships with wins, podiums and poles.
- **Records:** most wins, pole positions, podiums, fastest laps and sprint wins.
- **Races:** one card per round with the winner, pole, fastest lap, sprint winner and biggest climber. Each card opens that race in the lab.
- **Next-year calendar:** countdowns to testing and the first race, sprint weekends, and every session in your local time.
- **Regulations:** what the 2026 rules changed, plus the measured effect: pole laps and qualifying top speeds per circuit, 2025 against 2026, with wet sessions excluded.

"Biggest climber" is the driver who gained the most places from qualifying to the finish. It is not F1's Driver of the Day, which is a fan vote and is not published as open data.

The Race Pace Lab has three modes:

- **Head to head:** replay any two laps from a session on the track map and in 3D, with telemetry, a corner-by-corner breakdown of where time was won and lost, a timing tower, tyre strategy, a grid battle of up to six cars, and team radio placed on the lap it was sent (transcribed with Whisper and tagged by type).
- **Regulation ghost:** race the same circuit across two seasons, for example 2025 against 2026, to see what a rule change did on track.
- **Race pace:** predict the race-pace order from practice long runs and qualifying, flag drivers likely to race better or worse than they qualified, give a pre-season outlook for next year, and score every prediction against what actually happened, with a full backtest since 2023.

## Race pace predictor

**Use case:** before a race, who is actually fastest on race pace? Practice timesheets hide it, because teams run different fuel loads and tyres. The predictor gives fantasy players and fans a corrected race-pace order, and scores itself after every race.

**Method** (`backend/ghostcar/pace.py`):
1. Find practice **long runs**: stints with at least 5 representative laps. Out-laps, in-laps, cool-down laps and one-lap qualifying runs are dropped. On sprint weekends the sprint race counts as a long run.
2. Fit one least-squares model per weekend over every long-run lap:
   `lap time + fuel x laps into run = team + driver + compound + session + wear[compound] x tyre age`.
   Team-mates are pooled: each team's pace is fitted from both cars, plus a shrunk per-driver adjustment.
   Fuel burn and tyre wear are inseparable within a run, so the fuel effect is a fixed setting chosen by backtesting. Compound and session offsets are lightly regularised, so weekends where tyre choices are confounded with driver pace stay stable instead of producing wild values (there's a test for this case).
3. Before qualifying, blend long-run pace with the practice timesheet. After qualifying, blend it with qualifying. Both weights are chosen by backtesting. Separately, flag **likely movers**: drivers whose long-run rank is 3+ places from their qualifying rank.

**Evaluation** (`scripts/fetch_weekends.py`, `scripts/backtest.py`): every race from 2023 is scored against the **actual race pace**: each driver's median green-flag lap, excluding lap 1, pit laps and safety-car laps. The scores are Spearman rank correlation, top-three overlap and mean position error, compared with two baselines: qualifying order and fastest practice lap. Settings are chosen on 2023–2024 only and reported on 2025–2026. Wet races are reported separately, since dry practice can't predict them.

**Results** (84 dry races; settings chosen on 2023–2024 only; ρ = rank correlation with actual race pace):

| | Train 2023–24 | Test 2025–26 |
|---|---|---|
| Qualifying order | **0.764** | **0.807** |
| Fastest practice lap (the timesheet) | 0.571 | 0.765 |
| Long runs only | 0.519 | 0.651 |
| Before qualifying: 75% timesheet + 25% long runs | 0.604 | 0.776 |

| Spotting drivers who race 3+ places better or worse than they qualified | Train | Test |
|---|---|---|
| Long-run signal pointed the right way | **59%** (207 signals) | **65%** (218 signals) |
| Fastest-practice-lap signal | 50% | 67% |
| Chance (shuffled ranks, same method) | 48% | 49% |

What this shows:
- **After qualifying, qualifying order is the best predictor of the race-pace order.** No blend with long runs beat it, so the app's order follows qualifying.
- **Before qualifying,** blending the timesheet with long runs beat the timesheet alone in both periods. The gain is small (+0.03 and +0.01), but it is the best available prediction.
- **Long runs reliably flag likely movers:** about 60–65% right against about 48% by chance, in both periods. The practice-lap version only worked in 2025–26.
- **Long runs alone are weaker than the timesheet.** They add information, but don't replace it.
- **The fuel correction didn't help** (zero was chosen): within a run, lap-time trends are dominated by tyre wear. **Pooling team-mates did help** long runs (0.46 → 0.52 on train).
- **2026 is much easier to predict** (qualifying ρ 0.91 vs 0.70 in 2025), which suggests a more spread-out field under the new rules.

Two pitfalls this backtest caught:
- An early version scored "long runs only" at 0.63, beating the timesheet. That turned out to be a bug: drivers without a long run were filled in from qualifying. There is now a regression test.
- The mover signal partly correlates by construction, because both sides are measured relative to the same qualifying position. So it is compared with shuffled ranks, not with zero.

Reproduce with `scripts/fetch_weekends.py` (downloads and caches about 90 weekends; the first run takes about 40 minutes because of OpenF1's rate limit), then `scripts/backtest.py`, `scripts/movers.py` and `scripts/prequali.py`.

The app's **Race pace** mode has three tabs: **Prediction** (predicted order with uncertainty, and after the race the actual result and error), **Long runs** (each driver's fuel-corrected runs against tyre age) and **Backtest** (accuracy by season against the baselines).

## Next-season outlook (2027)

The **Next season** tab in Race pace mode gives the expected team order for the coming season, based on each team's race pace over the last 6 races of the season just finished (`backend/ghostcar/season.py`, `scripts/season_forecast.py`). Pace is the gap to the fastest team as a percentage of lap time, so different circuits are comparable. Renamed teams are matched across seasons (Alfa Romeo, Kick Sauber and Audi; AlphaTauri, RB and Racing Bulls).

Validated by predicting each season's first 6 races from the previous season (ρ = rank correlation of the team order):

| | Last 6 races | Whole season | Fastest team right? |
|---|---|---|---|
| 2023 to 2024 (stable rules) | 0.79 | 0.83 | yes |
| 2024 to 2025 (stable rules) | 0.78 | 0.73 | no |
| 2025 to 2026 (new rules) | 0.54 | 0.64 | no |

With stable rules the order carries over well; across a rule change it doesn't. 2027 keeps the 2026 rules, which is the favourable case. Picking the single fastest team is much harder than the overall order. The two methods are effectively tied (0.788 vs 0.781 on the stable transitions).

The outlook marks teams whose uncertainty overlaps the leader's as too close to call. For 2027 that is Ferrari, Mercedes, Red Bull and McLaren, with a clear gap to the rest. Winter upgrades and driver changes aren't in the data, so it is a starting point rather than a prediction of the championship.

Race-by-race 2027 predictions need practice data, so they appear automatically as each weekend's practice runs. OpenF1 already lists the 2027 calendar.

## Regulation ghost

Most ghost-car tools compare two laps from the same session. Pace Lab can also race **the same circuit across two seasons**, for example a 2025 lap against a 2026 lap, so you can see what the 2026 regulations (new power units, active aero) changed on track.

The coordinate systems match across seasons (Melbourne's 2025 and 2026 start lines are within ~13 m), so the laps line up on the same track. An era analysis then reports:
- **Speed fade on each straight:** where each car peaks, and how much speed it loses while still at full throttle.
- **Lap character:** time at full throttle, braking, top speed, slow- and fast-corner minimum speeds, braking-point shift, RPM and DRS use.
- **Plain-English findings,** worded as observations, with causes hedged.

Example (Melbourne qualifying, Norris 2025 pole lap vs Russell 2026 pole lap): the 2026 lap is 3.42 s slower. On the back straight the 2025 car accelerates all the way to 329 km/h, while the 2026 car peaks at 327 km/h halfway along and then **loses 47 km/h with the throttle still flat**. That is consistent with running out of deployable electrical energy. The 2026 car is also at full throttle 7% less of the lap, and 14 km/h slower through fast corners.

This is the visual companion to the `f1` research project, which measures how ML models trained on 2022–2025 data break under the 2026 rules.

Links are shareable, e.g. `?mode=era&ya=2025&yb=2026&c=10&ss=Qualifying&a=NOR&b=RUS`.

## Layout

In the lab, the two drivers default to the official classification: the race winner against the runner-up, or pole against P2 in qualifying. Quick picks switch to a driver's team-mate.

The lab is split into views (tabs) that share the current selection and playback:

| View | Contents |
|---|---|
| Replay | Track map (dominance or speed map, follow cam), telemetry charts, playback, engine audio |
| Analysis | Corner-by-corner breakdown; the era comparison in Regulation ghost mode |
| Onboard 3D | Cockpit, T-cam, chase, TV and showroom cameras; clip export |
| Timing | Timing tower with best sectors and ultimate laps, lap-time chart, tyre strategy (races and sprints) |
| Grid battle | Up to six fastest laps raced at once with a live leaderboard and a driving-style table |
| Team radio | Clips by lap, transcription and tagging, jump to the moment in the replay |

The active view is part of the URL, so shared links open on the same view.

## Features
- **Opening sequence:** five start lights come on and go out, a car streaks past and the title appears, then it fades into the app. It plays once per browser session, can be skipped with a click or Esc, is skipped with reduced motion, and has a CSS fallback so it never blocks the page. Add `?intro=1` to replay it.
- **Timing tower:** every driver's best lap, gap, best sectors (fastest of the session in purple), ultimate lap and tyre; set car A or B from a row.
- **Grid battle:** races up to six drivers' fastest laps on one map with a live leaderboard (gap to the car in front), plus a driving-style table: top speed, corner speed, full throttle, braking, coasting, gear changes and throttle activity.
- **Tyre strategy:** stints per driver by compound. Stints are split only at real pit stops (stationary time), so safety-car drive-throughs through the pit lane don't count as stops.
- **Speed map:** colours the track by car A's speed as an alternative to the dominance map.
- **Ultimate lap:** each driver's best sector 1, 2 and 3 from any laps, stitched into one continuous lap you can race. Seams are joined at the nearest track position, and the result matches the official sum of best sectors. Example: Verstappen, Melbourne 2025 qualifying, sectors from laps 13, 16 and 7 give 75.391 s, 0.090 s faster than his best actual lap.
- **Export clip:** records the 3D view with a broadcast-style overlay as a 1280×720 MP4 (WebM where MP4 recording isn't supported). It replays the lap from the start and downloads when the lap ends.
- **Weather:** track temperature, air temperature, humidity, wind and rain at the time of each lap, shown on the driver cards.
- **Lap-time chart:** every lap of both drivers on one chart; click a dot to compare that lap. Laps over 107% of the best are greyed out.

- **Ghost replay:** two laps animated on a canvas track map at 0.25× to 4×, with a scrubber and keyboard controls (space, /).
- **Telemetry vs distance:** gap, speed, throttle and brake traces, with cursors that follow the cars. Click a chart to jump there.
- **Mini-sector shading:** the gap chart is shaded by which driver gained time between each pair of corners.
- **Radio decoder:** each clip is placed on a lap, played in the browser, transcribed with `faster-whisper` on CPU, and classified by keyword rules (pit call, strategy, tyres, incident, possible code words).
- **Replay this lap:** jumps from a radio clip to that lap, a few seconds before the message.
- **Where the time went:** automatic corner-by-corner analysis comparing braking points, apex speed, exit speed and average speed. It explains each gain in plain English, for example "T10: NOR gains 0.243 s, +27 km/h at the apex". Click one to watch that corner. The per-corner gains add up exactly to the lap-time difference.
- **Dominance map:** the track is coloured by whichever driver is faster over each ~80 m, based on the slope of the gap.
- **Follow cam:** an eased, zoomed camera that tracks both cars and zooms out when they're far apart.
- **Engine sound:** both engines are synthesised with Web Audio from real RPM (a V6 fires 3 times per revolution) and throttle, with car A panned left and car B right, so you can hear shifts, lift-offs and who gets on the power first.
- **Onboard 3D (three.js):** a real-time 3D section that rides with either car, like a dashcam.
  - **Track:** built from the car's real path, including its measured elevation, with kerbs at the corners, corner boards, barriers and the start gantry.
  - **Cars:** low-poly models in team colours with spinning wheels and real tyre-compound stripes; the rival is a translucent ghost.
  - **Three cameras:** Onboard (T-cam above the airbox, the view dips under braking, the field of view widens with speed, subtle shake at speed), Chase, and TV (trackside cameras that cut and zoom as the car passes).
  - **Dashcam overlay:** REC indicator, lap clock, shift lights, speed, gear, RPM, throttle and brake, the current turn, and the distance to the rival in metres.
  - **Performance:** loaded only in the browser and only rendered while the section is on screen.
  - **Simulator detail:** a procedurally built car (lofted bodywork, multi-element wings, a DRS flap that opens on real DRS data, steering front wheels, glowing brake discs, halo, mirrors). Body pitch and roll are computed from the telemetry's acceleration and cornering. A Cockpit camera shows a steering wheel with a live display. Motion uses Catmull-Rom interpolation and frame-rate-independent damping, and the rival fades out near the camera like a sim ghost. Sky, reflections, shadows, textured asphalt with a rubbered-in racing line, trees and grandstands. Resolution adapts to keep the frame rate up.
  - **Full bodywork:** cockpit opening with headrest pads and the driver's shoulders, sidepod inlets and cooling louvres, a shark fin carrying the race number, floor fences and edge wings, a diffuser with strakes, a four-element front wing sweeping up to shaped endplates, a spoon-shaped swan-neck rear wing with a two-element beam wing, rear crash structure and rain light, wheel covers, wake deflectors over the front wheels, brake ducts, wishbones and pushrods, mirror housings, and a carbon-weave texture.
  - **Helmet:** sculpted shell with chin bar, visor with name strip and tear-off tabs, top intake, rear spoiler, chin vents and a HANS device.
  - **Showroom camera:** slowly orbits the car to show the detail.
  - **Liveries and helmets:** original designs in each team's colours, with car numbers and generated per-driver helmets. These deliberately don't copy the official liveries, helmet artwork or sponsor logos.
- **Drawn cars:** an original top-down car design (wings, sidepods, halo, helmet), painted in the team colour. Each car turns to follow the racing line, shows its real tyre compound on the tyre walls, and lights its brake light when braking. Car B is drawn as a translucent ghost, so overlapping cars stay visible. The same design is used as an SVG icon on the driver cards.
- **Shareable links:** the URL keeps the exact comparison (`?y=2025&s=9693&a=PIA&b=VER&la=43&lb=fastest`), and Share copies it.
- **Ease of use:** swap the cars, playback controls that stay at the bottom while scrolling, labelled pickers, placeholder panels while loading, a mobile layout, and keyboard shortcuts (Space, /, 1–5, F, D, M, S; press ? for the list).
- **Lead-change flash and brake halos:** the map pulses when the lead on the road changes hands and when a car is braking. All animations respect `prefers-reduced-motion`.

## Architecture

```
web/  (Next.js 16, React 19, TypeScript)
  app/page.tsx              pickers, playback clock, readouts
  components/TrackMap.tsx   canvas track + cars
  components/TelemetryCharts.tsx  SVG charts vs lap distance
  components/RadioPanel.tsx clips, decode, jump
  components/Onboard3D.tsx  three.js dashcam view (lib/scene3d.ts builds the world)
        │  /api/*  (proxied by next.config.ts)
        backend/  (FastAPI, Python)
  ghostcar/openf1.py   OpenF1 + MultiViewer client, disk cache, rate limiting
  ghostcar/f1data.py   sessions, laps, telemetry aligned lap traces
  ghostcar/compare.py  pure math: rotation, resampling, time delta, mini-sectors, corner insights
  ghostcar/radio.py    clip lap placement, download, Whisper transcription
  ghostcar/tagger.py   keyword tagging of radio transcripts
```

### Notable decisions

- **Data source:** the official F1 timing archive now requires an F1 account login (FastF1 gets HTTP 401 without one), so the app uses [OpenF1](https://openf1.org) for telemetry, laps and radio. Corner positions and map rotation come from the MultiViewer API. Responses are cached on disk because past sessions never change.
- **Distance from speed:** OpenF1 positions arrive at about 4 Hz, which is too coarse to measure distance from the XY path. Distance is integrated from the speed channel, and car B is scaled to car A's lap length, so the final gap equals the real lap-time difference exactly.
- **Audio decoding:** the MP3 is decoded with PyAV directly, because faster-whisper's own decoder is incompatible with current PyAV releases.
- **Security:** the audio downloader only accepts `https://livetiming.formula1.com` URLs, so the API can't be used to fetch arbitrary URLs (SSRF).

## Run it

Requires Python 3.10+ and Node 20+.

```bash
git clone https://github.com/nehasultann/PaceLab.git
cd PaceLab

# 1. API
cd backend
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest                       # offline unit tests
.venv/bin/uvicorn ghostcar.main:app --port 8000

# 2. Web (second terminal)
cd web
npm install
npm run dev                            # http://localhost:3000
```

The race pace results in `backend/results/` are committed, so the Backtest and Next season tabs work straight away. To regenerate them, see `backend/results/README.md`.

Don't run `next build` while `npm run dev` is running: both write to `web/.next`, and the dev server can end up serving mismatched files. If the page stops loading after that, stop the dev server, delete `web/.next` and start it again.

The first radio decode downloads the Whisper `base.en` model (about 140 MB).

## Data and credits

- Timing, telemetry, weather and team radio come from [OpenF1](https://openf1.org), and circuit corner positions from the MultiViewer API. Responses are cached locally in `backend/cache/`, which is not committed.
- Driver photos come from Wikimedia Commons, and only freely licensed images are used (CC BY, CC BY-SA, CC0 or public domain). Authors and licences are listed under "Photo credits" on the overview page. If no free photo exists, the driver's initials are shown instead.
- Season overviews, photos and the regulation comparison are precomputed by `scripts/build_overview.py` and `scripts/regulations.py` into `backend/results/`.
- Team liveries and helmets in the 3D view are original designs in team colours, not the official artwork, and no logos are used.
- Pace Lab is an unofficial project and is not associated with Formula 1 or any team.

## Limits

- OpenF1 covers 2023 onwards, and only publishes the radio clips that were broadcast (a handful per driver per session).
- Telemetry is about 4 Hz, and OpenF1's lap start times are approximate (usually within 1–4 m, occasionally ~15 m). So the gap trace can be off by up to ~0.15 s within a lap; the lap total is exact.
- OpenF1's free tier allows 30 requests a minute (about 3 session switches or 7 lap changes). The API queues requests below that limit, pauses for the full `Retry-After` when it gets a 429, and caches everything on disk, so a session you've opened before loads instantly. When the limit is hit, the UI shows a countdown and retries.
- Unofficial project, not associated with Formula 1.

## Ideas for next steps

- Deploy (Vercel for `web`, Fly.io or Render for `backend`) and add shareable URLs for a matchup.
- Overlay pit stops and safety-car periods on a race timeline built from the decoded radio.
- Evaluate the radio tagger: label 50 clips by hand and measure its accuracy.
