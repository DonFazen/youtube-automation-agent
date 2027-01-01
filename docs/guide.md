# YouTube Automation Agent

## Getting started

Start with a paragraph you own. Plan the scenes, time the captions and review the first cut before connecting a channel. The browser demo is for planning. The self-hosted dashboard keeps the database and working media on your computer.

### Quick start

From the extracted repository root, use Node.js 24 and run the two offline tools. The first command prints a shot list. The second prints WebVTT captions. Neither installs packages or contacts a provider.

```sh
node scripts/import-storyboard.js examples/storyboard.json --text
node scripts/subtitle-drafts.js examples/train.txt --vtt
```

For a repeatable test, compare the narration with the source. Timing based on reading speed is an estimate. Replace it with reviewed timing before finishing a production.

## Installation

The dashboard requires Node.js 22.9 or newer, npm, SQLite bindings, Chromium and FFmpeg. Use Node.js 24 to match CI. Git is optional for ZIP downloads. Allow disk space for source images, the browser and render intermediates.

### Windows

Extract the entire source ZIP into a writable directory. Install Node.js with npm, then double-click `Start Studio.cmd`. The launcher checks local dependencies and starts Setup Mode on loopback. Keep the terminal open. Use Ctrl+C to stop.

### Linux and macOS

Use a terminal in the project folder. Install Node.js 24 and npm for your platform first. The first run downloads packages and Chromium. On Linux, install missing browser libraries as described under Troubleshooting. Open `http://127.0.0.1:3456` unless the launcher prints another port.

```sh
sh scripts/start-studio.sh
```

For a manual installation on any platform, run the following commands separately. The server initializes its SQLite tables on startup. A new installation stays in Setup Mode.

```sh
npm ci
npx playwright install chromium
npm run doctor
npm start
```

### Containers

The optional Compose profile binds only to localhost and uses a dedicated data volume. Set `STUDIO_CONTAINER_KEY` to your own private, random value in the shell before starting. Use the same key for protected dashboard requests. Do not share logs or Compose output containing configuration. This is a Setup Mode workspace without channel credentials.

```sh
docker compose up --build
```

Stop with `docker compose down`. Keep the volume when upgrading. Never run two studio processes against one database.

## Configuration

Open Settings and confirm the local channel, time zone and workflow before creating content. Use a separate installation and data directory for each channel. Keep the dashboard on loopback.

### Environment variables

Use the repository's `.env.example` as a reference. Put settings in a private `.env`. Restart after editing. This example keeps provider activity disabled.

```ini
STUDIO_SETUP_MODE=true
HOST=127.0.0.1
PORT=3456
MAX_CONCURRENT_JOBS=1
GENERATION_STAGE_MAX_ATTEMPTS=2
GENERATION_RETRY_BASE_MS=1000
```

`API_KEY` protects write requests when configured. Never place its value in documentation, a URL or a screenshot. Set `FFMPEG_PATH` and `FFPROBE_PATH` only when the bundled or system binaries cannot be found. Keep the binary paths local to the installation.

### Provider setup

Stop the server before running the interactive walkthrough. Choose an eligible text provider for AI scripts. Configure narration, images and video separately. Review data handling and pricing before enabling any connected service. A provider key or readiness result does not approve spending.

```sh
npm run walkthrough
```

To use connected features, check the channel and credentials before setting `STUDIO_SETUP_MODE=false` and restarting. Leave paid probes and automatic work off unless specifically authorized. The provider list and key names are in `docs/providers.md`.

## Offline usage

Use the planner, subtitle drafts and local editor without account access. After dependencies are installed, local rendering uses Chromium and FFmpeg. Cloud models, account analytics and YouTube writes require a connection.

```sh
npm run test:offline
npm run pack:offline
```

The package command verifies a dependency-free archive and prints its location. Copy that archive to a machine with Node.js for the CLI tools. It contains neither a full dashboard nor a browser. Keep the printed checksum with the archive.

## Creator Tools

Choose the correct project before editing. Local Workspace is useful for a practice run. Save each change before switching projects and check the status beside the selector. Use Left, Right, Home and End on the tool tabs. Use the skip link to move from navigation to the current workspace.

### Script Editor

Paste UTF-8 text or import a TXT file. Select a language and direction. Use automatic direction for mixed scripts or RTL for Urdu and Arabic. Change WPM for a new narration estimate. Use the paragraph navigator to jump through a long draft. Add a revision note and save a revision.

An autosave is a recovery copy. On reload, compare it with the last revision before restoring. If another tab wins a save, download your text first, reopen the project, compare both versions and merge deliberately. Restoring an older revision creates a draft.

### Thumbnail Studio

Select a canvas preset before arranging layers. Upload an image, position it, add readable text and check the reduced preview. Save the design before exporting PNG or JPEG. Reopen it to verify the image layer. Copy another project's design before editing it. Recover missing source assets before trusting the result.

### Asset Library

Select the file kind before uploading. Search by display name or tag, check duplicate warnings and record rights. Link reusable media to the intended project. Linked files are protected against ordinary deletion. Keep a separate copy of the originals.

### Audio Workspace

Choose a stored narration or preview a local recording. Click the waveform to seek, then verify the matching words by ear. Check the waveform source if decoding is unavailable. A local preview alone does not attach a recording to a final production.

### Subtitle Editor

Import SRT or WebVTT as UTF-8, then check the first and last cue against playback. Split long lines, merge related cues or shift the track. Resolve reversed or zero-length spans. Remove empty lines inside a cue before exporting. Review overlap and reading-speed warnings. Save the document before changing projects.

### Export Center

Select the output type and check the project. Download the completed file and inspect it in a separate viewer. Recreate missing or size-damaged exports from their sources. A matching byte count does not establish that the media is correct.

## Storyboard import

Open the storyboard importer, load `examples/storyboard.json` and review scene order, source text and estimated cuts. Search a phrase to find its original scene. JSON from the live planner uses the same versioned interchange format as the offline tool.

```sh
node scripts/import-storyboard.js examples/storyboard.json --tsv
npm run demo:storyboard
```

The recording command needs Playwright and its browser. It records only the sample import and saves the silent demonstration under `temp/`.

## Manual Flow

Open a production in content review. Work from approved narration and the ordered shots. Import the intended audio, review boundaries against playback and inspect every image against the shot prompt. Estimated cuts and missing or rejected art block final rendering.

### Google Flow integration

Use the manual route to copy an approved prompt into Google Flow, generate only with authorization, download the selected image and import it into the matching shot. Check rights and complete the visual review on the exact file. Google Flow is external and may consume credits.

### FlowPilot

The paired browser extension is optional. Pair through the local bridge only. Confirm the job, target and prompt before the separate submission authorization. One job runs at a time. Resolve an uncertain submission before considering another. Never copy session cookies or signed media links into a report.

### Character Master

Keep the original front and its provenance. A canonical lock requires nine imported references and explicit approval for that revision. A production-specific manual identity review binds an approved front and required shot references. It grants no artwork approval. Review all fourteen image checks and rights on each file.

## Video rendering

Verify the installation with original example illustrations. This creates a short silent local MP4 and removes intermediate stills after a successful render.

```sh
npm run demo:render -- --clean-stills
```

For a real project verify source rights, final narration, reviewed timing, every shot and the decoded video. Watch the full output and listen to the mix. Technical checks are separate from creator approval.

### Failed jobs

Read the failed stage and its checkpoint. Fix missing files, disk space or provider configuration first. Resume the earliest stage that needs replacement. An explicit rewind invalidates later work. Check whether a remote provider already accepted the previous request before retrying.

## YouTube OAuth

Use an OAuth desktop client for the channel owner. Enable the YouTube Data and Analytics APIs in the intended Google project, configure consent and add a test user where required. Keep the downloaded client configuration at `config/credentials.json` and complete the walkthrough locally. Review the account and scopes before granting access.

### Scheduling

Check the channel, time zone, privacy, rights, factual review, thumbnail, audio and playback. Approve only the intended production. Confirm a schedule actually appears on the calendar. If an upload has an uncertain result, check the channel inventory before trying again.

### Analytics

Compare similar formats over the same observation window. Treat missing measurements as unknown. Check source and date ranges before acting on a recommendation. Review competitor research only from sources you have approved.

## API reference

The dashboard uses the same origin as the server. Check `setupRequired` on the health response before any integration. These examples are read-only.

```sh
curl http://127.0.0.1:3456/health
curl http://127.0.0.1:3456/api/studio/projects
curl http://127.0.0.1:3456/api/studio/projects/local_workspace/scripts
curl http://127.0.0.1:3456/api/studio/exports
```

To save a script, POST a JSON body with `body` and the last `baseRevision` to the project scripts route. Use the configured `x-api-key` header for writes. An HTTP 409 requires resolving the conflict before retrying. Never replace an unreadable response with a blank document. See `docs/api.md` for the full route list.

## Troubleshooting

Run the installation checks first. With the server already running, include the optional health probe in a second terminal.

```sh
npm run doctor
npm run doctor -- --health
```

If SQLite cannot load, verify Node.js and run `npm ci` in a clean source checkout. On Linux x64, a missing `GLIBC_2.38` means the prebuilt SQLite module needs a newer system library. Run `getconf GNU_LIBC_VERSION` to check your host. Use the included Debian 13 container on older hosts and rebuild any existing image with `docker compose build --pull`. If Chromium libraries are missing on Linux, review `npx playwright install --with-deps chromium` before granting system package permissions. Verify FFmpeg with `ffmpeg -version` if using a system installation.

### Backup and restore

Stop all processes using the workspace. Make a protected local copy of the entire data directory, configuration and environment file. Keep credentials private. Inspect backup status and preserve original media. Restore into a separate directory, start in Setup Mode on another port and compare project counts and sample playback before switching.

```sh
npm run backup:status
```

### Safe upgrades

Check the changelog and back up first. Keep the previous installation. Use a fresh checkout or a clean working tree with `git pull --ff-only origin master`. Reinstall dependencies, run diagnostics and try migrations on a copy before opening valuable data.

## Development guide

Use a clean checkout without personal configuration. Reproduce a bug with a minimal fixture before changing behavior. Add a regression test and include the failing and passing cases in the pull request.

```sh
npm run lint
npm run build
npm run test:offline
npm run test:services
npm run test:studio
npm run test:dashboard
npm test
```

### Architecture

The dashboard is a static HTML, CSS and JavaScript client. Express routes in `index.js` and `utils/creator-studio-api.js` validate requests and call service code. SQLite stores revisions, jobs and links. Media files stay on disk. Agents coordinate provider and review tasks. Chromium prepares visuals and FFmpeg assembles media. Publication is a separately approved operation.

### Documentation builds

Edit `docs/guide.md` and run the command below. Open `dist/docs/index.html` directly. The output contains only the rendered guide and explicitly selected public assets. Publish only that directory if you choose a static host.

```sh
npm run docs:build
```

## Frequently asked questions

### Is an API key required?

No key is required for the offline planner, caption drafts or sample render. Optional cloud providers may charge. Connected publishing requires authorization.

### Can I work in Urdu?

Yes. Use UTF-8, select Urdu and check the RTL direction and font on the target device. Local Windows speech alignment requires a supported installed English recognizer. Review multilingual audio boundaries manually.

### Does a green check approve my video?

No. Check the media, narration, facts, rights and intended channel yourself. The final publication decision belongs to the creator.
