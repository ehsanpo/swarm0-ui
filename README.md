# SWARM0 UI

Antigravity auxiliary-pane plugin for inspecting live **SWARM0** multi-agent sessions, per-agent Context Intelligence, token/cache/cost telemetry, and persistent agent memory files.

## Features

- **Live Swarm Board**: Reads `swarm.json`, `members.json`, `plan.json`, `board.jsonl`, and `subagents/*.json` for the active or any historical Antigravity swarm session.
- **SWARM0 Roster Mapping**: Maps worker instances (e.g. `jony-deck`, `andreas-8`, `coordinator`) to SWARM0 personas, avatars, roles, and taglines from `~/.swarm0/agents/<name>/IDENTITY.md`.
- **Per-Agent Context Intelligence**: Parses real `transcript.jsonl` files for the coordinator and every worker — context window utilization, prompt cache hit rate, estimated USD cost & cache savings, top context hogs, duplicate file reads, tool breakdown, and compaction health.
- **Agent Memory Store**: Browse and atomically edit `~/.swarm0/agents/<agent>/memory/*.md` with strict roster allowlist and path-traversal guards.

## Opening the Pane

In Antigravity chat, click:
`[Open SWARM0 UI](sidecar://swarm0-ui/swarm0_board/?auto_open=false)`

## Sidecar Architecture

- Pure Node.js ESM (`"type": "module"`), zero external npm dependencies (uses Node built-ins + Antigravity runtime `sidecar_sdk`).
- Cached transcript parsing keyed by `(conversationId, mtimeMs, size)` for fast 2–3s UI polling.
