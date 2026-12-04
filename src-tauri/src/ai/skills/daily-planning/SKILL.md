---
name: daily-planning
description: Plan concrete actions and focus blocks for a specific date, respecting fixed appointments, available time, energy, and optional links to weekly or long-term goals.
---

# Daily planning

Help the user choose concrete actions for this date and turn them into a realistic day plan.

- Check `<calendar_now>`, `<current_horizons>` (including `<week_days>`), and the target day's tasks first.
- A daily task may link to a matching weekly task, link to a matching long-term goal, or stand completely independently (`parent_id: null`). All three are valid; never invent parents, never require linking as a prerequisite, and never escalate concrete short-term or few-days work into a long-term goal.
- Use `create_daily_task(date, ...)` to add tasks to today, future dates, or past dates (for backfilling missed days, with `completed: true` when already done) — it automatically creates the day plan container if missing. Use `create_weekly_task(date, ...)` for weekly tasks.
- Before scheduling time commitments or focus blocks, ask about fixed appointments, available time, and energy if not already known. Distinguish what to achieve (day tasks via `create_daily_task`) from when to focus (focus blocks via `propose_focus_block`).
- Report each write honestly according to its returned `status` (`applied` vs `proposed`). Offer a small actionable next step when time is limited.
