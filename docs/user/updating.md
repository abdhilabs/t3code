# Updating TriCode

TriCode desktop updates are disabled, including remote updates, recovery-window updates, and Stable/Nightly switching. Install a new build from the [fork repository](https://github.com/abdhilabs/t3code) manually. Upstream T3 Code releases are not TriCode updates. Building a macOS `.app` remains a step to run on a Mac.

Clients and servers must share a compatible orchestration protocol. The server, provider, and mobile instructions below describe the inherited upstream distribution mechanisms; npm, Homebrew, and app-store commands install upstream releases, not fork builds.

## Update everything at once

Click the **Update** button at the bottom of the sidebar (web or desktop) to update outdated providers and supported connected servers. The TriCode desktop app itself is manual-only.

- Hover to preview what will update; click while running to view per-machine progress or retry failures.
- Confirmation dialogs show which machines are skipped (offline or manual-only) and how many active threads will pause/resume.
- Choose **Later** on the desktop restart countdown to restart when ready.

## Switch between Stable and Nightly

Stable/Nightly switching is unavailable in the TriCode desktop app. The following commands apply only to independently installed upstream servers.

- Moving a background service to an older Stable release requires running `t3 update --channel stable --allow-downgrade` on that host.
- A switch is blocked if the machine's database has schema changes the target track doesn't support yet. macOS desktop apps must switch on that Mac.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After an update, crash, or reboot (once TriCode starts again), supported active threads automatically resume—and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret—or archived, snoozed, or settled—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.
- Updating from V1? Read [Threads from older TriCode versions](./thread-migration.md).

## Update a connected server manually

| Situation                   | Action                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| TriCode desktop server      | Install a fork build manually; desktop update actions are disabled.                                   |
| Upstream background service | Click **Update server** in **Settings → Environments**.                                               |
| Installed `t3` CLI          | Run `t3 update <version>` on the host (then `t3 service restart` if you declined the restart prompt). |
| `npx` server                | Stop the server and relaunch with `npx t3@<version>` and your usual flags.                            |
| Package manager (Nix, AUR)  | Update via your package manager.                                                                      |

Each server checks npm/Homebrew/pnpm using its own local registry and proxy settings.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

## Mobile updates

- Update connected environments and providers from **Settings → Environments** on mobile.
- Update the mobile app via the App Store or Google Play (background over-the-air updates apply on next app switch and preserve drafts/queued messages).

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Failed update**: Retry once; confirm you updated the host machine (not just the client) and that only one server owns the T3 home directory.
- **Desktop won't start**: Install a known-working fork build manually, or use **Copy details** for a bug report. The recovery window cannot download updates in TriCode.
