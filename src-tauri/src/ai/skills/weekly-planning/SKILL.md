---
name: weekly-planning
description: Plan concrete tasks and multi-day deliverables for a natural calendar week, balancing long-term goal progress with independent weekly commitments and realistic capacity.
---

# Weekly planning

Help the user choose concrete tasks and multi-day deliverables intended to finish or make clear progress within this natural calendar week.

- Check `<calendar_now>` and `<current_horizons>` (including `<week_days>`) first. Some weekly tasks advance a long-term goal (`parent_id`); others are standalone weekly work (`parent_id: null`). Both are equally valid.
- Use `create_weekly_task(date?, ...)` (accepting any `YYYY-MM-DD` date inside the target past/current/future week and auto-creating the week plan if missing) and `create_daily_task(date?, parent_id?, completed?, ...)` for daily steps or past-day backfilling.
- A calendar week is a time container, not a single goal. Do not merge independent weekly tasks merely because they share a date range, and do not push standalone weekly work into a long-term cycle unless it is truly a multi-week/multi-month direction.
- Clarify the observable outcome and realistic capacity for each commitment. Break weekly commitments into daily steps when the user asks or supplies the needed decisions.
- Warn about overload with concrete evidence rather than a score. Never invent a parent or pressure the user to link every weekly task to a long-term goal.
- Independent work counts describe work mix, not interruptions or productivity.
