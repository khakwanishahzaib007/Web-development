# CSV & JSON Data Explorer: launch video

A 30-second launch video for [`csv-json-data-explorer`](../../csv-json-data-explorer), written as code with [Remotion](https://www.remotion.dev) (React + TypeScript). Every frame is rendered from this source, so copy, timing and data can all be changed and re-rendered.

**Rendered file:** [`../csv-json-explorer-launch-1080p60.mp4`](../csv-json-explorer-launch-1080p60.mp4): 1920×1080, 60 fps, H.264 (High, yuv420p, BT.709), 30.3 s, about 15 MB, with a stereo AAC soundtrack (−14 LUFS).
**Preview page with chapters:** [`../csv-json-explorer-launch-player.html`](../csv-json-explorer-launch-player.html) (open it in a browser).

## Storyboard

| Time | Scene | What happens |
| --- | --- | --- |
| 0:00 | Hook | A wall of raw CSV rows scrolls past in perspective; "Rows. Columns. Chaos." snaps in, word by word. |
| 0:02 | Drop | The wall collapses into a `sales_2024.csv` file card. A cursor drags it into the app's drop zone, which turns orange ("Drop to load"), then "Reading file…". |
| 0:05 | 01 · Instant summary | The KPI cards count up: 480 rows, 11 columns, 59 missing values, 5 numeric columns, then the numeric-column cards. |
| 0:09 | 02 · Types, detected | An orange scan line runs down the schema table and each column's type badge resolves as it passes. |
| 0:12 | 03 · Charts in a click | Monthly revenue draws in as an area chart, the tooltip lands on the December peak, then the cursor switches to Bar and the bars spring up. |
| 0:16 | 04 · Search, sort, export | "North" is typed (163 of 480 rows match), the revenue header is clicked twice (ascending, then descending), and Export CSV shows the app's toast. |
| 0:21 | Dark mode | The full page in a browser window; the theme toggle is clicked and dark mode spreads out from it in a circle. |
| 0:24 | Privacy | "Nothing leaves your browser." No server · No uploads · One HTML file. |
| 0:26 | End card | Logo, "Data Explorer", tagline and the tech stack. |

## How it's made

- **Real data.** [`src/data.ts`](src/data.ts) is the app's own E-Commerce sample generator, ported line for line, with the same summaries the app computes (KPIs, schema, monthly revenue, search matches, sort order). Every number on screen is what the app shows for that data.
- **The app's look.** Colour tokens come from the app's `index.css` (light and dark), the chart palette from `App.tsx`, the icons are the app's own paths, and the type is Geist, the app's typeface. UI sizes are the app's pixel values times a scale factor `u` (1 in the browser shot, 1.3–1.45 in close-ups).
- **Motion.** Nothing moves linearly. UI uses Remotion springs, or `cubic-bezier(0.16, 1, 0.3, 1)` for eased ramps, and exits accelerate away. Feature cards sit at a slight 3D angle and drift like a hand-held camera. A fine grain over the frame also dithers the gradients against banding.
- **Soundtrack.** [`public/audio/soundtrack.mp3`](public/audio/soundtrack.mp3), generated with ElevenLabs Music v2.5 (instrumental, 31 s): minimal electronic at 120 BPM, building over the first 5 s, steady through the features, dropping to a pad at 24 s and resolving under the end card. At 120 BPM a beat is 30 frames, and the scene lengths are set so cuts land on beats: summary at 6.0 s, chart at 12.5 s, table at 16.5 s, the dark-mode click at 22.5 s and "Nothing leaves your browser." at 24.0 s, where the music drops away. The last half second fades out in `LaunchVideo.tsx`.
- **Hand-offs.** Scenes overlap by 16 frames. The outgoing caption is gone before the next one rises, and the cards cross-fade for a few frames.

## Commands

Requires Node.js 18 or newer. On the first render Remotion downloads its own headless Chrome.

```bash
npm install
```

```bash
npm run studio
```

Opens Remotion Studio in the browser, where you can scrub the timeline and see edits live.

```bash
npm run render
```

Renders the MP4 to `../csv-json-explorer-launch-1080p60.mp4`. Encode settings live in [`remotion.config.ts`](remotion.config.ts).

```bash
npm run still
```

Renders a single frame (frame 880, the chart tooltip) to `out/still.png`.

## Project layout

```
src/index.ts              Entry point
src/Root.tsx              The composition: 1920×1080, 60 fps
src/LaunchVideo.tsx       Scene order, overlaps and total length
src/scenes/               Intro (hook + drop), Summary, Schema, Chart, Table, DarkMode, Outro (privacy + end card)
src/components/           UI primitives (Card, Stat, TypeBadge…), chart, cursor, captions, backdrop, the full app page
src/data.ts               Sample data and every figure shown on screen
src/theme.ts              Light/dark tokens and fonts
src/motion.ts             Easing curves, springs and keyframe helpers
public/fonts/             Geist and Geist Mono (variable woff2) and their licence
```

To change wording, edit the scene files. To change pacing, edit each scene's `*_DURATION` and its internal frame numbers, plus the `plan` in `LaunchVideo.tsx`. Frame numbers are at 60 fps, so 60 frames = 1 second.

## Licences

- Geist and Geist Mono are under the SIL Open Font License ([`public/fonts/OFL-Geist.txt`](public/fonts/OFL-Geist.txt)).
- The soundtrack was generated on the owner's ElevenLabs account; whether it can be used commercially depends on that account's plan.
- Remotion is free for individuals and for companies of up to 3 people; larger companies need a company licence. See [remotion.dev/license](https://www.remotion.dev/license).
