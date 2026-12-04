//! Pure deterministic calendar lookup & date calculation helpers for AI tools.
//!
//! Built directly on `chrono` and [`crate::domain::calendar`] so Coach never
//! has to do mental calendar math for queries like "the 3rd week of last month",
//! "dates of 2026-W48", "10 days ago", or "workdays between two dates".

use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::{json, Value};

use crate::domain::calendar;
use crate::error::{AppError, AppResult};

const MIN_YEAR: i32 = 1900;
const MAX_YEAR: i32 = 2200;
const MAX_MONTH_OFFSET: i32 = 1_200;
const MAX_WEEK_OFFSET: i64 = 5_200;
const MAX_DAY_OFFSET: i64 = 36_500;

fn parse_strict_date(raw: &str, field: &str) -> AppResult<NaiveDate> {
    let trimmed = raw.trim();
    calendar::parse_date(trimmed)
        .filter(|d| trimmed.len() == 10 && calendar::format_date(*d) == trimmed)
        .ok_or_else(|| {
            AppError::validation(
                "invalid_date",
                format!("{field} must be a valid YYYY-MM-DD date"),
            )
        })
}

fn validate_year(year: i32) -> AppResult<()> {
    if !(MIN_YEAR..=MAX_YEAR).contains(&year) {
        return Err(AppError::validation(
            "invalid_date",
            format!("year must be between {MIN_YEAR} and {MAX_YEAR}"),
        ));
    }
    Ok(())
}

fn weekday_full(w: Weekday) -> &'static str {
    match w {
        Weekday::Mon => "Monday",
        Weekday::Tue => "Tuesday",
        Weekday::Wed => "Wednesday",
        Weekday::Thu => "Thursday",
        Weekday::Fri => "Friday",
        Weekday::Sat => "Saturday",
        Weekday::Sun => "Sunday",
    }
}

fn weekday_short(w: Weekday) -> &'static str {
    match w {
        Weekday::Mon => "Mon",
        Weekday::Tue => "Tue",
        Weekday::Wed => "Wed",
        Weekday::Thu => "Thu",
        Weekday::Fri => "Fri",
        Weekday::Sat => "Sat",
        Weekday::Sun => "Sun",
    }
}

fn week_start_name(week_start_day: u32) -> &'static str {
    match week_start_day {
        2 => "Tuesday",
        3 => "Wednesday",
        4 => "Thursday",
        5 => "Friday",
        6 => "Saturday",
        7 => "Sunday",
        _ => "Monday",
    }
}

fn iso_week_label(date: NaiveDate) -> String {
    let iw = date.iso_week();
    format!("{:04}-W{:02}", iw.year(), iw.week())
}

fn relative_word(date: NaiveDate, today: NaiveDate) -> &'static str {
    if date < today {
        "past"
    } else if date == today {
        "today"
    } else {
        "future"
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 30,
    }
}

fn shift_year_month(year: i32, month: u32, month_offset: i32) -> AppResult<(i32, u32)> {
    if !(-MAX_MONTH_OFFSET..=MAX_MONTH_OFFSET).contains(&month_offset) {
        return Err(AppError::validation(
            "invalid_arguments",
            format!("month_offset must be between -{MAX_MONTH_OFFSET} and {MAX_MONTH_OFFSET}"),
        ));
    }
    let total = (year as i64) * 12 + (month as i64 - 1) + (month_offset as i64);
    let next_year = total.div_euclid(12) as i32;
    let next_month = (total.rem_euclid(12) + 1) as u32;
    validate_year(next_year)?;
    Ok((next_year, next_month))
}

fn add_calendar_months(date: NaiveDate, months: i32) -> AppResult<NaiveDate> {
    let (next_year, next_month) = shift_year_month(date.year(), date.month(), months)?;
    let max_day = days_in_month(next_year, next_month);
    let clamped_day = date.day().min(max_day);
    NaiveDate::from_ymd_opt(next_year, next_month, clamped_day)
        .ok_or_else(|| AppError::Internal("clamped date failed construction".into()))
}

fn iso_weeks_in_year(iso_year: i32) -> u32 {
    // Dec 28 is always in the final ISO week of its ISO year (ISO 8601 invariant).
    NaiveDate::from_ymd_opt(iso_year, 12, 28)
        .map(|d| d.iso_week().week())
        .unwrap_or(52)
}

/// 1-based ordinal week row of `date` within its calendar month given `week_start_day`.
fn week_of_month(date: NaiveDate, week_start_day: u32) -> u32 {
    let first_of_month =
        NaiveDate::from_ymd_opt(date.year(), date.month(), 1).expect("valid first day of month");
    let first_week_start = calendar::start_of_week(first_of_month, week_start_day);
    let target_week_start = calendar::start_of_week(date, week_start_day);
    let diff_weeks = (target_week_start - first_week_start).num_days() / 7;
    (diff_weeks + 1).max(1) as u32
}

fn distinct_iso_weeks_for_span(start: NaiveDate) -> Vec<String> {
    let mut out = Vec::new();
    for offset in 0..7 {
        let label = iso_week_label(calendar::add_days(start, offset));
        if !out.contains(&label) {
            out.push(label);
        }
    }
    out
}

/// Compute a full calendar month split into week rows (with ISO W-weeks,
/// 1-based `week_of_month`, user `week_start_day` boundaries, and every day).
pub fn month_calendar(
    today: NaiveDate,
    week_start_day: u32,
    year: Option<i32>,
    month: Option<u32>,
    month_offset: Option<i32>,
) -> AppResult<Value> {
    if month_offset.is_some() && (year.is_some() || month.is_some()) {
        return Err(AppError::validation(
            "invalid_arguments",
            "Provide either month_offset OR explicit year/month, not both.",
        ));
    }
    let (target_year, target_month) = match (year, month, month_offset) {
        (Some(y), Some(m), None) => {
            validate_year(y)?;
            if !(1..=12).contains(&m) {
                return Err(AppError::validation(
                    "invalid_date",
                    "month must be between 1 and 12",
                ));
            }
            (y, m)
        }
        (None, Some(m), None) => {
            if !(1..=12).contains(&m) {
                return Err(AppError::validation(
                    "invalid_date",
                    "month must be between 1 and 12",
                ));
            }
            (today.year(), m)
        }
        (Some(_), None, None) => {
            return Err(AppError::validation(
                "invalid_arguments",
                "month (1..=12) is required when year is provided.",
            ));
        }
        (None, None, offset) => shift_year_month(today.year(), today.month(), offset.unwrap_or(0))?,
        _ => unreachable!("checked above"),
    };

    let total_days = days_in_month(target_year, target_month);
    let first_day = NaiveDate::from_ymd_opt(target_year, target_month, 1).expect("valid month");
    let last_day =
        NaiveDate::from_ymd_opt(target_year, target_month, total_days).expect("valid last day");

    let current_week_start = calendar::start_of_week(today, week_start_day);
    let mut week_start = calendar::start_of_week(first_day, week_start_day);
    let mut weeks = Vec::new();
    let mut ordinal = 1u32;

    while week_start <= last_day {
        let week_end = calendar::add_days(week_start, 6);
        let mut days = Vec::with_capacity(7);
        let mut in_month_dates = Vec::new();

        for offset in 0..7 {
            let d = calendar::add_days(week_start, offset);
            let in_month = d.year() == target_year && d.month() == target_month;
            if in_month {
                in_month_dates.push(d);
            }
            days.push(json!({
                "date": calendar::format_date(d),
                "day": d.day(),
                "weekday": weekday_short(d.weekday()),
                "iso_weekday": d.weekday().number_from_monday(),
                "iso_week": iso_week_label(d),
                "in_month": in_month,
                "relative": relative_word(d, today),
            }));
        }

        // ISO week representative: the Thursday of a Mon-start week (index 3), or the
        // midpoint day of the span. Also include `iso_weeks` when a non-Monday
        // week_start_day causes a single row to touch two ISO weeks.
        let iso_anchor = calendar::add_days(week_start, 3);
        let iw = iso_anchor.iso_week();
        let iso_weeks = distinct_iso_weeks_for_span(week_start);
        let in_month_start = in_month_dates
            .first()
            .copied()
            .map(calendar::format_date);
        let in_month_end = in_month_dates.last().copied().map(calendar::format_date);

        let mut week_obj = json!({
            "week_of_month": ordinal,
            "iso_week": format!("{:04}-W{:02}", iw.year(), iw.week()),
            "iso_year": iw.year(),
            "iso_week_number": iw.week(),
            "week_starts_on": calendar::format_date(week_start),
            "week_ends_on": calendar::format_date(week_end),
            "in_month_start": in_month_start,
            "in_month_end": in_month_end,
            "in_month_days": in_month_dates.len(),
            "is_full_week_in_month": in_month_dates.len() == 7,
            "is_current_week": week_start == current_week_start,
            "days": days,
        });
        if iso_weeks.len() > 1 {
            week_obj["iso_weeks"] = json!(iso_weeks);
        }
        weeks.push(week_obj);

        ordinal += 1;
        week_start = calendar::add_days(week_start, 7);
    }

    Ok(json!({
        "today": calendar::format_date(today),
        "today_weekday": weekday_full(today.weekday()),
        "year": target_year,
        "month": target_month,
        "days_in_month": total_days,
        "is_leap_year": is_leap_year(target_year),
        "first_day": calendar::format_date(first_day),
        "first_day_weekday": weekday_full(first_day.weekday()),
        "last_day": calendar::format_date(last_day),
        "last_day_weekday": weekday_full(last_day.weekday()),
        "week_start_day": week_start_name(week_start_day),
        "week_start_day_iso": week_start_day,
        "week_count": weeks.len(),
        "weeks": weeks,
    }))
}

/// Resolve a single week's exact 7-day calendar by ISO week (`iso_week` +
/// optional `iso_year`), relative `week_offset` (`-1` = last week, `0` = this
/// week, `+1` = next week), or any `date` inside that week.
pub fn week_calendar(
    today: NaiveDate,
    week_start_day: u32,
    iso_year: Option<i32>,
    iso_week: Option<u32>,
    week_offset: Option<i64>,
    date: Option<&str>,
) -> AppResult<Value> {
    if iso_year.is_some() && iso_week.is_none() {
        return Err(AppError::validation(
            "invalid_arguments",
            "iso_week (1..=53) is required when iso_year is provided.",
        ));
    }
    let selector_count = [
        iso_week.is_some(),
        week_offset.is_some(),
        date.is_some_and(|d| !d.trim().is_empty()),
    ]
    .into_iter()
    .filter(|b| *b)
    .count();
    if selector_count > 1 {
        return Err(AppError::validation(
            "invalid_arguments",
            "Specify at most one of iso_week, week_offset, or date.",
        ));
    }

    let current_week_start = calendar::start_of_week(today, week_start_day);

    let (week_start, basis, anchor_date) = if let Some(w) = iso_week {
        let y = iso_year.unwrap_or_else(|| today.iso_week().year());
        validate_year(y)?;
        let max_w = iso_weeks_in_year(y);
        if w == 0 || w > max_w {
            return Err(AppError::validation(
                "invalid_iso_week",
                format!("ISO year {y} has weeks 1..={max_w}; W{w:02} does not exist."),
            ));
        }
        let monday = NaiveDate::from_isoywd_opt(y, w, Weekday::Mon).ok_or_else(|| {
            AppError::validation("invalid_iso_week", format!("Invalid ISO week {y}-W{w:02}"))
        })?;
        (monday, "iso_week", monday)
    } else if let Some(raw_date) = date.filter(|d| !d.trim().is_empty()) {
        let parsed = parse_strict_date(raw_date, "date")?;
        validate_year(parsed.year())?;
        let ws = calendar::start_of_week(parsed, week_start_day);
        (ws, "user_week_start_day", parsed)
    } else {
        let offset = week_offset.unwrap_or(0);
        if !(-MAX_WEEK_OFFSET..=MAX_WEEK_OFFSET).contains(&offset) {
            return Err(AppError::validation(
                "invalid_arguments",
                format!("week_offset must be between -{MAX_WEEK_OFFSET} and {MAX_WEEK_OFFSET}"),
            ));
        }
        let ws = calendar::add_days(current_week_start, offset * 7);
        validate_year(ws.year())?;
        (ws, "user_week_start_day", ws)
    };

    let week_end = calendar::add_days(week_start, 6);
    let iso_anchor = calendar::add_days(week_start, 3);
    let iw = iso_anchor.iso_week();
    let iso_weeks = distinct_iso_weeks_for_span(week_start);

    let mut days = Vec::with_capacity(7);
    for offset in 0..7 {
        let d = calendar::add_days(week_start, offset);
        days.push(json!({
            "date": calendar::format_date(d),
            "day": d.day(),
            "month": d.month(),
            "year": d.year(),
            "weekday": weekday_full(d.weekday()),
            "weekday_short": weekday_short(d.weekday()),
            "iso_weekday": d.weekday().number_from_monday(),
            "iso_week": iso_week_label(d),
            "days_from_today": (d - today).num_days(),
            "relative": relative_word(d, today),
        }));
    }

    let mut out = json!({
        "today": calendar::format_date(today),
        "today_weekday": weekday_full(today.weekday()),
        "basis": basis,
        "week_start_day": if basis == "iso_week" { "Monday" } else { week_start_name(week_start_day) },
        "iso_week": format!("{:04}-W{:02}", iw.year(), iw.week()),
        "iso_year": iw.year(),
        "iso_week_number": iw.week(),
        "week_starts_on": calendar::format_date(week_start),
        "week_ends_on": calendar::format_date(week_end),
        "week_of_month": week_of_month(anchor_date, if basis == "iso_week" { 1 } else { week_start_day }),
        "is_current_week": today >= week_start && today <= week_end,
        "days": days,
    });
    if iso_weeks.len() > 1 {
        out["iso_weeks"] = json!(iso_weeks);
    }
    if basis == "iso_week" && week_start_day != calendar::WEEK_START_MONDAY {
        let goal_start = calendar::start_of_week(iso_anchor, week_start_day);
        let goal_end = calendar::add_days(goal_start, 6);
        out["user_week_start_day"] = json!(week_start_name(week_start_day));
        out["goal_week_starts_on"] = json!(calendar::format_date(goal_start));
        out["goal_week_ends_on"] = json!(calendar::format_date(goal_end));
    }
    Ok(out)
}

/// Offset a base date (defaults to today) by calendar months, weeks, and/or days.
pub fn date_offset(
    today: NaiveDate,
    week_start_day: u32,
    base_date: Option<&str>,
    add_days: Option<i64>,
    add_weeks: Option<i64>,
    add_months: Option<i32>,
) -> AppResult<Value> {
    let base = match base_date.filter(|d| !d.trim().is_empty()) {
        Some(raw) => {
            let parsed = parse_strict_date(raw, "base_date")?;
            validate_year(parsed.year())?;
            parsed
        }
        None => today,
    };
    let months = add_months.unwrap_or(0);
    let weeks = add_weeks.unwrap_or(0);
    let days = add_days.unwrap_or(0);
    if !(-MAX_WEEK_OFFSET..=MAX_WEEK_OFFSET).contains(&weeks) {
        return Err(AppError::validation(
            "invalid_arguments",
            format!("add_weeks must be between -{MAX_WEEK_OFFSET} and {MAX_WEEK_OFFSET}"),
        ));
    }
    if !(-MAX_DAY_OFFSET..=MAX_DAY_OFFSET).contains(&days) {
        return Err(AppError::validation(
            "invalid_arguments",
            format!("add_days must be between -{MAX_DAY_OFFSET} and {MAX_DAY_OFFSET}"),
        ));
    }

    let after_months = add_calendar_months(base, months)?;
    let target = calendar::add_days(after_months, weeks * 7 + days);
    validate_year(target.year())?;

    let ws = calendar::start_of_week(target, week_start_day);
    let we = calendar::add_days(ws, 6);
    let iw = target.iso_week();

    Ok(json!({
        "today": calendar::format_date(today),
        "base_date": calendar::format_date(base),
        "base_weekday": weekday_full(base.weekday()),
        "date": calendar::format_date(target),
        "weekday": weekday_full(target.weekday()),
        "weekday_short": weekday_short(target.weekday()),
        "iso_weekday": target.weekday().number_from_monday(),
        "iso_week": format!("{:04}-W{:02}", iw.year(), iw.week()),
        "iso_year": iw.year(),
        "iso_week_number": iw.week(),
        "week_of_month": week_of_month(target, week_start_day),
        "week_starts_on": calendar::format_date(ws),
        "week_ends_on": calendar::format_date(we),
        "days_from_base": (target - base).num_days(),
        "days_from_today": (target - today).num_days(),
        "relative": relative_word(target, today),
    }))
}

/// Compute exact calendar span and workday/weekend breakdown between two dates.
pub fn date_diff(today: NaiveDate, start_date: &str, end_date: &str) -> AppResult<Value> {
    let start = parse_strict_date(start_date, "start_date")?;
    let end = parse_strict_date(end_date, "end_date")?;
    validate_year(start.year())?;
    validate_year(end.year())?;

    let signed_days = (end - start).num_days();
    let abs_days = signed_days.abs();
    let inclusive_days = abs_days + 1;

    // O(1) workday/weekend calculation without looping over decades.
    let (lo, hi) = if start <= end {
        (start, end)
    } else {
        (end, start)
    };
    let full_weeks_inclusive = inclusive_days / 7;
    let rem = inclusive_days % 7;
    let mut workdays = full_weeks_inclusive * 5;
    let mut weekend_days = full_weeks_inclusive * 2;
    for offset in 0..rem {
        let d = calendar::add_days(lo, full_weeks_inclusive * 7 + offset);
        if matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
            weekend_days += 1;
        } else {
            workdays += 1;
        }
    }
    debug_assert_eq!(workdays + weekend_days, inclusive_days);
    debug_assert!(lo <= hi);

    let direction = if signed_days > 0 {
        "forward"
    } else if signed_days < 0 {
        "backward"
    } else {
        "same_day"
    };

    Ok(json!({
        "today": calendar::format_date(today),
        "start_date": calendar::format_date(start),
        "start_weekday": weekday_full(start.weekday()),
        "start_iso_week": iso_week_label(start),
        "end_date": calendar::format_date(end),
        "end_weekday": weekday_full(end.weekday()),
        "end_iso_week": iso_week_label(end),
        "direction": direction,
        "signed_days": signed_days,
        "abs_days": abs_days,
        "inclusive_days": inclusive_days,
        "full_weeks": abs_days / 7,
        "remaining_days": abs_days % 7,
        "workdays_mon_to_fri": workdays,
        "weekend_days": weekend_days,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ymd(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn november_2026_last_month_splits_into_exact_w_weeks() {
        // Today is Friday 2026-12-04; month_offset = -1 resolves to November 2026.
        let today = ymd(2026, 12, 4);
        let cal = month_calendar(today, 1, None, None, Some(-1)).unwrap();

        assert_eq!(cal["year"], 2026);
        assert_eq!(cal["month"], 11);
        assert_eq!(cal["days_in_month"], 30);
        assert_eq!(cal["first_day"], "2026-11-01");
        assert_eq!(cal["first_day_weekday"], "Sunday");
        assert_eq!(cal["last_day"], "2026-11-30");
        assert_eq!(cal["last_day_weekday"], "Monday");

        let weeks = cal["weeks"].as_array().unwrap();
        assert_eq!(weeks.len(), 6);
        assert_eq!(weeks[0]["week_of_month"], 1);
        assert_eq!(weeks[0]["iso_week"], "2026-W44");
        assert_eq!(weeks[0]["week_starts_on"], "2026-10-26");
        assert_eq!(weeks[0]["week_ends_on"], "2026-11-01");
        assert_eq!(weeks[0]["in_month_days"], 1);
        assert_eq!(weeks[0]["is_full_week_in_month"], false);

        assert_eq!(weeks[1]["week_of_month"], 2);
        assert_eq!(weeks[1]["iso_week"], "2026-W45");
        assert_eq!(weeks[1]["week_starts_on"], "2026-11-02");
        assert_eq!(weeks[1]["week_ends_on"], "2026-11-08");
        assert_eq!(weeks[1]["is_full_week_in_month"], true);

        assert_eq!(weeks[4]["week_of_month"], 5);
        assert_eq!(weeks[4]["iso_week"], "2026-W48");
        assert_eq!(weeks[4]["week_starts_on"], "2026-11-23");
        assert_eq!(weeks[4]["week_ends_on"], "2026-11-29");

        // Nov 30 starts W49 (current week covering Fri Dec 4).
        assert_eq!(weeks[5]["week_of_month"], 6);
        assert_eq!(weeks[5]["iso_week"], "2026-W49");
        assert_eq!(weeks[5]["week_starts_on"], "2026-11-30");
        assert_eq!(weeks[5]["week_ends_on"], "2026-12-06");
        assert_eq!(weeks[5]["is_current_week"], true);
    }

    #[test]
    fn week_calendar_resolves_iso_week_offset_and_53_week_boundary() {
        let today = ymd(2026, 12, 4);

        // ISO W48 in 2026 is Mon 2026-11-23 .. Sun 2026-11-29.
        let w48 = week_calendar(today, 1, Some(2026), Some(48), None, None).unwrap();
        assert_eq!(w48["iso_week"], "2026-W48");
        assert_eq!(w48["week_starts_on"], "2026-11-23");
        assert_eq!(w48["week_ends_on"], "2026-11-29");
        assert_eq!(w48["days"].as_array().unwrap().len(), 7);
        assert_eq!(w48["days"][2]["date"], "2026-11-25");
        assert_eq!(w48["days"][2]["weekday"], "Wednesday");

        // 2026 has 53 ISO weeks (2026-12-31 is Thursday), while 2025 has only 52.
        let w53_2026 = week_calendar(today, 1, Some(2026), Some(53), None, None).unwrap();
        assert_eq!(w53_2026["iso_week"], "2026-W53");
        assert_eq!(w53_2026["week_starts_on"], "2026-12-28");
        assert_eq!(w53_2026["week_ends_on"], "2027-01-03");
        assert!(week_calendar(today, 1, Some(2025), Some(53), None, None).is_err());

        // Relative week_offset = -1 from Fri 2026-12-04 gives W48.
        let last_week = week_calendar(today, 1, None, None, Some(-1), None).unwrap();
        assert_eq!(last_week["iso_week"], "2026-W48");
        assert_eq!(last_week["week_starts_on"], "2026-11-23");

        // Sunday week_start_day shifts Goal week boundaries cleanly.
        let sun_week = week_calendar(today, 7, None, None, Some(0), None).unwrap();
        assert_eq!(sun_week["week_starts_on"], "2026-11-29");
        assert_eq!(sun_week["week_ends_on"], "2026-12-05");
        assert_eq!(sun_week["iso_weeks"], json!(["2026-W48", "2026-W49"]));
    }

    #[test]
    fn date_offset_clamps_month_end_and_handles_leap_years() {
        let today = ymd(2026, 12, 4);

        let non_leap = date_offset(today, 1, Some("2026-01-31"), None, None, Some(1)).unwrap();
        assert_eq!(non_leap["date"], "2026-02-28");

        let leap = date_offset(today, 1, Some("2028-01-31"), None, None, Some(1)).unwrap();
        assert_eq!(leap["date"], "2028-02-29");

        let three_weeks_ago = date_offset(today, 1, None, None, Some(-3), None).unwrap();
        assert_eq!(three_weeks_ago["date"], "2026-11-13");
        assert_eq!(three_weeks_ago["weekday"], "Friday");
        assert_eq!(three_weeks_ago["iso_week"], "2026-W46");
        assert_eq!(three_weeks_ago["days_from_today"], -21);
    }

    #[test]
    fn date_diff_counts_calendar_and_workdays_accurately() {
        let today = ymd(2026, 12, 4);
        // Mon 2026-11-30 to Fri 2026-12-04: 4 signed days, 5 inclusive days, 5 workdays, 0 weekend.
        let diff = date_diff(today, "2026-11-30", "2026-12-04").unwrap();
        assert_eq!(diff["signed_days"], 4);
        assert_eq!(diff["inclusive_days"], 5);
        assert_eq!(diff["workdays_mon_to_fri"], 5);
        assert_eq!(diff["weekend_days"], 0);
        assert_eq!(diff["direction"], "forward");

        // Mon 2026-11-30 to Sun 2026-12-06: 7 inclusive days = 5 workdays + 2 weekend.
        let full_week = date_diff(today, "2026-11-30", "2026-12-06").unwrap();
        assert_eq!(full_week["inclusive_days"], 7);
        assert_eq!(full_week["workdays_mon_to_fri"], 5);
        assert_eq!(full_week["weekend_days"], 2);
    }
}
