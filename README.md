![YouTube Automation Agent — open-source video studio](assets/youtube-automation-agent.jpg)

# YouTube Automation Agent — open-source video studio for YouTube and Shorts

[![License MIT](https://img.shields.io/badge/license-MIT-2563eb)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-22.9%2B-166534)](package.json) [![CI](https://github.com/bilalsatti12/youtube-automation-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/bilalsatti12/youtube-automation-agent/actions/workflows/ci.yml)

Turn a script into a **timed storyboard**, edit captions and thumbnails, then render an MP4 locally with FFmpeg. Review the result before scheduling a YouTube upload or cutting a vertical Short.

[![Live Demo](https://img.shields.io/badge/Live_Demo-Storyboard_Editor-d64b12?style=for-the-badge)](https://youtube-automation-agent-lime.vercel.app/#demo)

**[Creator guide](docs/guide.md)** · **[Download ZIP](https://github.com/bilalsatti12/youtube-automation-agent/archive/refs/heads/master.zip)** · [Install the dashboard](#getting-started) · [Screenshots](#explore-the-dashboard) · [API](docs/api.md) · [Get help](SUPPORT.md) · [Contribute](CONTRIBUTING.md)

[![YouTube Automation Agent dashboard with channel overview and production queue](assets/screenshots/phase4-overview.png)](assets/screenshots/phase4-overview.png)

*Local dashboard with sample data. Select the screenshot to inspect it at full size.*

## Start locally

With Node.js 24 and npm installed, extract the source ZIP. On Windows, open **Start Studio.cmd**. On Linux or macOS, run `sh scripts/start-studio.sh`. The launcher installs missing dependencies on first use, runs diagnostics and starts Setup Mode on loopback.

For a local documentation website with search, light and dark themes and copyable commands, run `npm run docs:build` and open `dist/docs/index.html`. No documentation server or external account is required.

| Local and free to run | Optional connected services |
| --- | --- |
| Script revisions, RTL editing, thumbnail designs, media reuse and subtitle drafts | AI script editor assistance, cloud narration and generated video may incur provider charges |
| FFmpeg rendering from your media, shot planning and offline CLI tools | YouTube OAuth, scheduling and analytics require account access and may use API quota |

## Choose your starting point

| Goal | First step | What you need |
| --- | --- | --- |
| See how a script becomes a video | [Follow the eight-second edit](#try-an-eight-second-video-project) | A browser |
| Make captions for your own script | [Create SRT or WebVTT](#try-a-script-without-installing-packages) | Node.js and a UTF-8 text file |
| Check local video rendering | [Render the three-second 1080p sample](#render-a-sample-video-without-an-api-key) | Installed dependencies, Chromium and FFmpeg |
| Produce a full episode | [Review narration, shots and artwork](docs/manual-flow-shot-production.md) | Local dashboard, your recording and approved media |
| Publish or measure a video | [Connect YouTube](#youtube-api-configuration) | A channel, OAuth and the required permissions |

The browser demo covers planning. The self-hosted dashboard stores projects locally. You can try the examples without keys. Check [provider requirements](docs/providers.md) before enabling optional services that may charge fees.

**Already installed?** [Find a workflow](#choose-a-workflow) · [Troubleshoot setup](docs/troubleshooting.md) · [Check CI](https://github.com/bilalsatti12/youtube-automation-agent/actions/workflows/ci.yml) · [Read the FAQ](#frequently-asked-questions)

## Try an eight-second video project

Follow [Mountain Dawn from script to finished video](https://youtube-automation-agent-lime.vercel.app/faceless-youtube-automation/). The example includes a silent MP4, three stills in the edit, a JSON storyboard and separate English captions. You can check each cut without an API key.

| Task | Try it in your browser | What to check |
| --- | --- | --- |
| Plan the scenes | [Storyboard editor](https://youtube-automation-agent-lime.vercel.app/#demo) | Select Mountain Dawn at 150 words per minute. The 20 words take eight seconds. |
| Review the edit | [Printable shot list](https://youtube-automation-agent-lime.vercel.app/storyboard-to-shot-list/) | Open the [sample JSON](https://youtube-automation-agent-lime.vercel.app/mountain-dawn.json). The river starts at 2.8 seconds and the birds appear at 5.2 seconds. |
| Add captions | [Script to SRT or WebVTT](https://youtube-automation-agent-lime.vercel.app/script-to-srt/) | Paste the [three lines](https://youtube-automation-agent-lime.vercel.app/mountain-dawn.txt), one per cue. Check the last cue ends at eight seconds. |
| Plan Shorts | [Shorts cut planner](https://youtube-automation-agent-lime.vercel.app/youtube-shorts/) | Choose Mountain Dawn. The short source gives repeated cuts, so keep just one. |

To compare the browser timing with the offline planner, put the downloaded `mountain-dawn.json` in the project root and run this with Node.js.

```sh
node scripts/import-storyboard.js mountain-dawn.json --text
```

You should see the same three time ranges. For a script read at a different pace, the [import walkthrough](https://youtube-automation-agent-lime.vercel.app/storyboard-import/) explains why the offline estimate can change. Check the final cuts against the recorded voice.

[Install the local studio](https://youtube-automation-agent-lime.vercel.app/install/) to review a storyboard in the dashboard and try a sample render.

[Browse good first issues](https://github.com/bilalsatti12/youtube-automation-agent/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) · [Run offline tests](CONTRIBUTING.md#try-a-change-without-installing-dependencies) · [Accessibility](ACCESSIBILITY.md) · [Release notes](CHANGELOG.md)

**First pull request?** [Find a task with no comments](https://github.com/bilalsatti12/youtube-automation-agent/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+no%3Aassignee+comments%3A0) or [choose by skill](CONTRIBUTING.md#choose-a-task). You can test the command-line tools with Node.js alone, without an API key or a YouTube account.

## Getting Started

**Just exploring?** Run the [shot planner example](examples/README.md) with Node.js alone. For the dashboard, use a current Node.js LTS release and npm. The package declares Node.js 22.9 as its minimum for the dashboard. Node.js 24 matches the CI environment. Git is optional.

To verify a download after installing dependencies and Chromium, run `npm run test:dashboard`. It starts a temporary Setup Mode instance on localhost, checks the navigation and storyboard controls at two widths, then removes its test data. It does not need your channel credentials.

### 1. Get the source

[Download and extract the ZIP](https://github.com/bilalsatti12/youtube-automation-agent/archive/refs/heads/master.zip), then open a terminal in the folder containing `package.json`. If you use Git, run these commands instead.

```bash
git clone https://github.com/bilalsatti12/youtube-automation-agent.git
cd youtube-automation-agent
```

### 2. Install and start

```bash
npm ci
npx playwright install chromium
npm run doctor
npm start
```

Open [the dashboard](http://127.0.0.1:3456) and select **Production readiness**. A fresh install starts in Setup Mode. You can explore the dashboard without API keys. Provider generation, scheduling and publishing stay disabled.

If the browser cannot connect, check the port printed in the terminal and try [the health endpoint](http://127.0.0.1:3456/health). On Linux, missing Chromium libraries may require `npx playwright install --with-deps chromium`. See [Troubleshooting](docs/troubleshooting.md).

### 3. Connect services when ready

Stop the server with Ctrl+C. Run `npm run walkthrough` to set up the services you intend to use. Review [provider options](docs/providers.md) and [YouTube configuration](#youtube-api-configuration) first. Set `STUDIO_SETUP_MODE=false` in your local `.env` only when you want connected features, then restart with `npm start`. The app checks credentials before leaving Setup Mode.

> [!IMPORTANT]
> Keep the dashboard on localhost. Never share your `.env`, OAuth tokens or private analytics. External providers may receive prompts or media and charge for usage. Check the selected channel, media rights and final playback before approving an upload.

## Explore the dashboard

*These screenshots use sample data. Select any image to view it at full size.*

| Write and revise a script | Track videos by status |
| --- | --- |
| [![Creator Tools script editor with paragraph navigation and version history](assets/screenshots/phase4-studio.png)](assets/screenshots/phase4-studio.png) | [![Content pipeline board showing review, scheduled and published videos](assets/screenshots/phase4-pipeline.png)](assets/screenshots/phase4-pipeline.png) |

| Design a thumbnail | Check free and local features |
| --- | --- |
| [![Thumbnail Studio canvas and layer controls](assets/screenshots/phase4-thumbnails.png)](assets/screenshots/phase4-thumbnails.png) | [![Creator Tools guide to offline and account requirements](assets/screenshots/phase4-free.png)](assets/screenshots/phase4-free.png) |

## Choose a workflow

| I want to… | Start here |
| --- | --- |
| Find a topic and write a script | [Plan an episode](docs/features.md#autonomous-channel-operator) and [check the sources](docs/features.md#evidence-desk). |
| Fix a shot or replace narration | [Review individual scenes](docs/features.md#scene-repair-studio-and-narration) before rebuilding the video. |
| Improve YouTube SEO | [Check titles, descriptions and tags](docs/features.md#discoverability-preflight) and review thumbnail options. |
| Repurpose a long video | [Create a vertical Shorts draft](docs/features.md#shorts-repurposing-studio) with captions. |
| Manage a channel | [Schedule uploads](docs/features.md#automation-schedule), [review audience retention](docs/features.md#scene-aware-retention) and [manage comments](docs/features.md#audience-engagement-studio). |

| Plan an episode | Review a production |
| --- | --- |
| [![Channel operator planning screen](assets/screenshots/phase4-operator.png)](assets/screenshots/phase4-operator.png) | [![Content review screen](assets/screenshots/phase4-review.png)](assets/screenshots/phase4-review.png) |

## Try a script without installing packages

Download and extract the ZIP. With Node.js installed, open the extracted project folder in a terminal and run

```sh
node scripts/subtitle-drafts.js examples/train.txt
```

The [sample script](examples/train.txt) produces three subtitle cues over six seconds. The first cue keeps the name together.

```srt
1
00:00:00,000 --> 00:00:02,400
Dr. Shah waited at the station.
```

To try your own UTF-8 script, run `node scripts/subtitle-drafts.js "my script.txt" 135`. The optional number sets words per minute (40–400, default 150). Redirect stdout to a **new** file with `> draft.srt` in a UTF-8 shell. Use a different path from the input. Timing is estimated from words separated by spaces. Review pacing, line breaks and synchronization against your audio. The tool works offline on files up to 128 KiB.

To pipe UTF-8 narration into the command, use `-` for the filename. The same 128 KiB limit applies. In a POSIX shell, try `node scripts/subtitle-drafts.js - --vtt < examples/train.txt`.

### WebVTT and printable shot lists

Run `node scripts/subtitle-drafts.js examples/train.txt --vtt > train.vtt` for a browser caption track. Use a new output path. The [preview example](scripts/packaging/README.md) shows how to attach it to your own video.

Run `node scripts/import-storyboard.js examples/storyboard.json --text` for a readable list of shot numbers, estimated time ranges, visual labels and narration. Omit `--text` for JSON.

For a **spreadsheet shot list**, run the following command in a UTF-8 shell with a new output filename. Open the result as tab-separated text in Excel or LibreOffice.

```sh
node scripts/import-storyboard.js examples/storyboard.json --tsv > shots.tsv
```

The example produces three shots with estimated start and end times in seconds, frame labels and narration. The last shot runs from 5.2 to 7.6 seconds.

To install just these two commands locally, run `npm run pack:offline` from the extracted project. Install the printed archive with `npm install --offline --ignore-scripts --prefix ./local-tools "/path/to/archive.tgz"`. The [two commands](scripts/packaging/README.md) are in `local-tools/node_modules/.bin/`. This is a local archive only.

### Use the offline tools from Node.js

After installation, save this as `local-tools/demo.cjs` and run `node local-tools/demo.cjs`. The package reads no channel credentials and has no runtime dependencies.

```js
const { importPlan, textPlan, draft } = require('youtube-automation-offline-tools');
const sample = require('youtube-automation-offline-tools/examples/storyboard.json');
const result = importPlan(sample);
console.log(textPlan(result));
const narration = result.scenes.map(scene => scene.scriptText).join('\n\n');
console.log(draft(narration, 150, true));
```

`importPlan` takes a version 2 storyboard object and returns scenes and an estimated shot plan. `draft` takes plain text and a pace of 40–400 words per minute. Omit the last argument for SRT or pass `true` for WebVTT. Review timing against recorded audio.

## Record the storyboard demo locally

After [installation](#getting-started), run `npm run demo:storyboard`. Chromium opens the dashboard importer in an isolated page, imports [three sample scenes](examples/storyboard.json) and selects the narration. The command checks scene count and narration, then saves a silent 720p recording under `temp/` and prints its path. It never opens your channel database. Run `npx playwright install chromium --only-shell` if the browser is missing.

This recording shows the import workflow. To create a video from artwork, use the separate example below.

## Render a sample video without an API key

After [installation](#getting-started), run `npm run doctor` to check Node.js, SQLite, FFmpeg and Chromium. Then run `npm run demo:render` to create a three-second, silent 1080p sunrise video from three original illustrations. The command prints the local MP4 path after decoding the output. It uses no stock footage, cloud generation or YouTube account.

For a shareable installation report, run `node scripts/doctor.js --json`. Add `--health` to check a running local dashboard too. The single JSON object contains an overall `ok` flag and a `checks` list with names, results, numeric versions when available and repair hints for failures. It omits raw errors, paths and environment values. A failed check sets exit code 1.

[Read the rendering example](examples/README.md#render-a-local-mp4) · [Inspect the source](examples/render-storyboard.js) · [Report an issue](https://github.com/bilalsatti12/youtube-automation-agent/issues)

## Import a storyboard from the live demo

**Try it offline first.** From the repository root, run the [sample storyboard](examples/storyboard.json) with Node.js. No API key or account is needed.

```sh
node scripts/import-storyboard.js examples/storyboard.json
```

The sample follows the last train out of a station. Compare the estimates in `scenes` with the planner output in `plan.shots`. The three lines produce shots of 2.4, 2.8 and 2.4 seconds at the default pace.

### Use your own script

1. Open the [storyboard editor](https://youtube-automation-agent-lime.vercel.app/#demo), edit a scene and choose **Export JSON**.
2. In the [local dashboard](#getting-started), open **Overview → Import storyboard JSON** and select the file.
3. Search labels or narration to find a scene. Each scene keeps its original number and displays the label and narration in their own reading directions. The timings are estimates.
4. Choose **Copy narration** or **Download narration** before closing the tab. Both include every scene, even during a search. The download saves a UTF-8 file called `narration.txt` on your device. If clipboard access is blocked, use Ctrl+C or Command+C on the selected text.

For a local shot plan, run `node scripts/import-storyboard.js "export.json" > plan.json` with a **new** output filename. The planner recalculates timing from narration and may split a scene into multiple shots. The original visual labels and duration estimates remain in `scenes`.

Both paths accept version 2 exports up to 1 MiB with 1–500 ordered, nonempty shots. The file contains no media. Importing leaves existing productions untouched. Review artwork and narration separately before rendering.

## From narration to storyboard

A single line of narration can need several pictures. The [offline demo](examples/README.md) sends one scene through the actual shot planner. Here's the result, with example camera directions added by hand.

| Narration | Estimated screen time | Suggested shot |
| --- | ---: | --- |
| The lamp goes out. | 1.6 s | Wide shot of the desk going dark |
| A hand reaches for the switch. | 2.4 s | Close-up of the hand |
| The room lights up. | 1.6 s | Return to the wide shot |

For an illustrated or faceless YouTube video, import the recording and artwork, review the cuts against the audio and approve the images before rendering. Text estimates help plan the work. Final timing needs review against the recording.

[Manual Google Flow workflow](docs/manual-flow-shot-production.md) · [Character consistency](docs/mind-decode-us-visual-production.md) · [Optional FlowPilot extension](docs/flowpilot-integration.md)

## YouTube API Configuration

<details>
<summary>Connect a Google account for publishing and analytics</summary>

1. Visit [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new Google Cloud project.
3. Enable YouTube Data API v3.
4. Enable YouTube Analytics API.
5. Configure the OAuth consent screen.
6. Create OAuth 2.0 Desktop Application credentials.
7. Download the credentials JSON file.
8. Save the file as:

```text
config/credentials.json
```

9. Add the channel owner's Google account as a test user if the application is in Testing mode.
10. Complete authorization through the interactive walkthrough.

</details>

## Frequently asked questions

**Does it cost money to try?** The MIT-licensed source, offline demo and local dashboard need no paid subscription. Connected AI services have their own pricing and limits.

**Can I use my own voice and images?** Yes. The manual workflow accepts imported narration and artwork. You generate Google Flow images yourself. FlowPilot is optional.

**Where does the video render?** FFmpeg assembles the video locally. If the optional bundled binary is unavailable, set `FFMPEG_PATH` to your installed executable. Check the [production readiness guide](docs/features.md#production-readiness) before a full run.

**Will this grow my channel automatically?** The tools help you prepare videos and evaluate results. Views, monetization and audience growth depend on the content and its viewers.

## Architecture

```mermaid
flowchart TD
  A[Creator dashboard] --> B[Express API]
  B --> C[Studio services]
  B --> D[Generation jobs]
  C --> E[(SQLite and files)]
  D --> E
  D --> F[Optional providers]
  C --> G[Chromium and FFmpeg]
  G --> H{Creator review}
  H -->|Revise| C
  H -->|Approved| I[Scheduling and YouTube]
```

The standalone [offline tools](scripts/packaging/README.md) also work without a server. For local operations, see [installation and containers](docs/guide.md#installation), [configuration](docs/guide.md#configuration), [backup and restore](docs/guide.md#backup-and-restore) and [troubleshooting](docs/troubleshooting.md).

## Developers and contributors

[Open bugs](https://github.com/bilalsatti12/youtube-automation-agent/issues?q=is%3Aissue+is%3Aopen+label%3Abug) · [Pull requests](https://github.com/bilalsatti12/youtube-automation-agent/pulls) · [Test guide](CONTRIBUTING.md#pick-a-test) · [Community guidelines](CODE_OF_CONDUCT.md) · [Report a vulnerability](SECURITY.md#reporting-a-vulnerability)

The Node.js and Express server connects the dashboard, SQLite storage and specialized agents. Explore the [HTTP API](docs/api.md), [feature guide](docs/features.md), [provider integrations](docs/providers.md) and [changelog](CHANGELOG.md).

- **First contribution** — Try the [offline example](examples/README.md) with a different script. If a cut looks wrong, share a short original sentence and the expected split.
- **Found a bug?** [Report it](https://github.com/bilalsatti12/youtube-automation-agent/issues/new?template=bug_report.yml) with the smallest reproducible example. For sensitive reports follow the [security policy](SECURITY.md).
- **Have an idea?** [Suggest a feature](https://github.com/bilalsatti12/youtube-automation-agent/issues/new?template=feature_request.yml) and describe the creator workflow it would improve.
- **Sending a change?** Read the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). Run `npm run lint` and `npm test` before opening a pull request.

[Get support](SUPPORT.md) · [Development roadmap](docs/roadmap.md) · [Verified output submission guide](examples/README.md#made-with-youtube-automation-agent)

## Project leadership and license

**Project Lead & Lead Developer — [Bilal Khurshid](https://github.com/bilalsatti12)**

Bilal leads this distribution alongside the open-source community. See [authors and project history](AUTHORS.md), [governance](GOVERNANCE.md) and [citation metadata](CITATION.cff).

Project milestones include [character reference review](https://github.com/bilalsatti12/youtube-automation-agent/commit/372c52e9819a3c4afc6358c032414d4655a0d182), [FlowPilot integration](https://github.com/bilalsatti12/youtube-automation-agent/commit/77f1b3affa221f1ea6baa8f877e2ed573ed8bb66) and [narration-driven shot planning](https://github.com/bilalsatti12/youtube-automation-agent/commit/0b51d9465ec7a9f3577851773d1c945a7a559518).

[MIT license and copyright](LICENSE) · [Provider acknowledgments](docs/providers.md#acknowledgments) · [Commit history](https://github.com/bilalsatti12/youtube-automation-agent/commits/master/)
