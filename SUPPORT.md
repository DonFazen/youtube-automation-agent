# Get help with YouTube Automation Agent

[Start the dashboard](README.md#getting-started) · [Troubleshooting](docs/troubleshooting.md) · [Browse known issues](https://github.com/bilalsatti12/youtube-automation-agent/issues) · [Security reports](SECURITY.md)

## Find the first step that fails

| Symptom | Try this first |
| --- | --- |
| The dashboard will not open | Start it with `npm start` and use the URL printed in the terminal. Check [local health](http://127.0.0.1:3456/health) if you use the default port. |
| Generation or publishing is disabled | Check **Production readiness**. [Setup Mode](README.md#getting-started) keeps connected actions disabled until configuration is complete. |
| Captions drift from the voice | Compare the [offline caption example](README.md#try-a-script-without-installing-packages) with your recording. Word counts give estimated timing. |
| A render stops or produces no MP4 | Run `npm run doctor`, then try the [local sample render](README.md#render-a-sample-video-without-an-api-key) to isolate media dependencies. |
| A shot or character reference is blocked | Review the [Manual Flow guide](docs/manual-flow-shot-production.md) or [FlowPilot guide](docs/flowpilot-integration.md). Keep the original job ID while investigating. |

## Ask for help

1. Search [open and closed reports](https://github.com/bilalsatti12/youtube-automation-agent/issues?q=is%3Aissue) using the shortest distinctive part of the error.
2. If you find a match, add the smallest example that reproduces it and your operating system, Node version and project version.
3. Otherwise [report a bug](https://github.com/bilalsatti12/youtube-automation-agent/issues/new?template=bug_report.yml) or [request a feature](https://github.com/bilalsatti12/youtube-automation-agent/issues/new?template=feature_request.yml).

**Before posting**, replace personal paths and channel names with sample values. Never attach credentials, private analytics, browser profiles or your project database. Follow the [security policy](SECURITY.md) for sensitive reports.
