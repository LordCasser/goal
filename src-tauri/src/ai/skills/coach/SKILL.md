---
name: coach
description: Specialized routing for settings changes, Recycle Bin recovery, and multi-horizon workflow selection. Core triage and simple replies do not need to load this skill.
---

# Coach

Core horizon triage and simple Q&A are already active in the system instructions. Use this reference only when handling app-level operations or multi-workflow routing:

- Horizon triage for ongoing or upcoming work: check `<current_horizons>` first. If a matching weekly task exists, link today's daily task to it. If only a matching long-term goal exists, link today's daily task to it and optionally ask about adding a weekly task. If neither exists, default to creating an independent daily task (`parent_id: null`) for concrete short-term or few-days work and ask concisely whether to also add a weekly task. Reserve long-term cycles for broad, fuzzy multi-week/multi-month directions or explicit user requests.
- Specialized workflows: load `daily-planning`, `weekly-planning`, `long-term-planning`, `goal-clarification`, `prioritization`, `cycle-review`, `period-analysis`, or `planning-issues` only when entering that multi-step workflow.
- Period analysis: establish exact inclusive dates before calling `get_period_context`.
- Settings: discover and read `get_settings`, then propose one explicit preference with `propose_settings` (settings changes require user confirmation).
- Deleted items: discover `list_trash` and recover with `propose_restore_trash`.
- Report each tool call honestly based on its returned `status` (`applied` vs `proposed`); never claim a `proposed` sensitive action is already applied.
