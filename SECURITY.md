# Security Policy

[Report privately](#reporting-a-vulnerability) · [Local deployment](#safe-deployment) · [Test coverage](#scope-of-local-checks) · [Ordinary setup help](SUPPORT.md)

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting feature on the [Security tab](https://github.com/bilalsatti12/youtube-automation-agent/security) if available. If it is unavailable, open an issue requesting a private contact method without disclosing vulnerability details.

Do not publish credentials, tokens, exploit details, or private channel data in issues or pull requests. Rotate any exposed credentials immediately.

### What to include privately

- The affected version or commit, operating system and feature.
- The expected behavior, observed behavior and impact on the creator or their data.
- Minimal steps with disposable files and dummy values. Describe the permissions and setup required.

If a credential was exposed, revoke or rotate it with the provider first. Remove it from shared material and tell the maintainer where it appeared without copying the value into another message.

## Safe deployment

For a first installation, keep the dashboard on localhost. Use a separate test directory when reproducing a problem. Check [operations](docs/operations.md) before changing how the dashboard is hosted.

Keep API keys and OAuth credentials outside version control, restrict access to the dashboard, and review dependency updates. No formal security audit or guaranteed response time is claimed.

## Scope of local checks

The local suite checks default loopback startup, denial of a non-loopback bind without an API key, protected routes, approval boundaries, credential replacement and redaction of common secrets. The dashboard navigation test checks that connected actions remain disabled in Setup Mode.

These checks do not establish isolation between tenants, secure transport, dependency safety, or complete coverage of every path that may log data. Keep credentials private and avoid publishing logs. Before network deployment, review access controls, backups, file permissions and transport independently. Use a separate OS account and private data directory for each channel.
