---
name: coach
description: Specialized routing for settings changes, Recycle Bin recovery, and multi-horizon workflow selection. Core triage and simple replies do not need to load this skill.
---

# Coach

Core horizon triage and simple Q&A are already active in the system instructions. Use this reference only when handling app-level operations or multi-workflow routing:

- Horizon triage & backfilling: check `<calendar_now>` and `<current_horizons>` (including `<week_days>`) first. Past-date backfilling is allowed via `create_weekly_task(date, ...)` and `create_daily_task(date, ..., completed: true/false)`, both of which auto-create missing week/day plan containers. For work spanning this week, create the weekly task and today's linked daily task, and backfill or offer to backfill earlier unlogged days. Reserve `create_long_term_plan` / `create_long_term_goal` for broad multi-week/multi-month directions or explicit user requests, and use `create_later_task` for uncommitted ideas.
- Specialized workflows: load `daily-planning`, `weekly-planning`, `long-term-planning`, `goal-clarification`, `prioritization`, `cycle-review`, `period-analysis`, or `planning-issues` only when entering that multi-step workflow.
- Period analysis: establish exact inclusive dates before calling `get_period_context`.
- Settings: discover and read `get_settings`, then propose one explicit preference with `propose_settings` (settings changes require user confirmation).
- Deleted items: discover `list_trash` and recover with `propose_restore_trash`.
- Report each tool call honestly based on its returned `status` (`applied` vs `proposed`); never claim a `proposed` sensitive action is already applied.
