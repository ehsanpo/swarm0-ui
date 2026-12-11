---
name: swarm0-ui
description: >-
  Opens the SWARM0 UI auxiliary pane in Antigravity to inspect live swarm
  members, board messages, per-agent context window and cost telemetry, and
  persistent SWARM0 agent memory files.
---

# SWARM0 UI

When the user asks to open the SWARM0 UI, view the live swarm board, inspect per-agent context usage, or edit SWARM0 agent memories in the side pane, reply with the sidecar link below:

[Open SWARM0 UI](sidecar://swarm0-ui/swarm0_board/?auto_open=false)

- Keep `?auto_open=false` unless the user explicitly asks to auto-open the pane immediately.
- The pane automatically attaches to the active Antigravity conversation and allows switching to any recent swarm session.
