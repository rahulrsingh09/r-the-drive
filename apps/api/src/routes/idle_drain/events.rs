use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{AppState, AuthUser},
    routes::VehicleRequest,
};

const MAX_EVENT_SPAN_HOURS: i64 = 168;
const EPISODE_GAP_SECONDS: i64 = 15 * 60;
const CLOSURE_START_GRACE_SECONDS: i64 = 5 * 60;
const CLOSURE_END_GRACE_SECONDS: i64 = 2 * 60;

#[derive(Deserialize)]
pub(super) struct IdleDrainEventsParams {
    pub(super) from: DateTime<Utc>,
    pub(super) to: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct IdleDrainEvent {
    pub category: String,
    pub started_at: DateTime<Utc>,
    pub ended_at: DateTime<Utc>,
    pub duration_minutes: f64,
    pub sample_count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub soc_start: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub soc_end: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub soc_delta_pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cabin_temp_start_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cabin_temp_end_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outside_temp_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct IdleDrainSocPoint {
    pub ts: DateTime<Utc>,
    pub soc: f64,
}

#[derive(Serialize)]
pub(super) struct IdleDrainEventsResponse {
    vehicle_id: Uuid,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
    events: Vec<IdleDrainEvent>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    soc_points: Vec<IdleDrainSocPoint>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub(super) struct TelemetryEventSampleRow {
    pub(super) ts: DateTime<Utc>,
    pub(super) battery_level: Option<f64>,
    pub(super) outside_temp_c: Option<f64>,
    pub(super) cabin_temp_c: Option<f64>,
    pub(super) hvac_active: Option<bool>,
    pub(super) gear_guard_video_status: Option<String>,
    pub(super) ota_status: Option<String>,
    pub(super) ota_current_status: Option<String>,
    pub(super) closure_frunk_closed: Option<bool>,
    pub(super) closure_liftgate_closed: Option<bool>,
    pub(super) closure_tailgate_closed: Option<bool>,
    pub(super) door_front_left_closed: Option<bool>,
    pub(super) door_front_right_closed: Option<bool>,
    pub(super) door_rear_left_closed: Option<bool>,
    pub(super) door_rear_right_closed: Option<bool>,
    pub(super) door_front_left_locked: Option<bool>,
    pub(super) door_front_right_locked: Option<bool>,
    pub(super) door_rear_left_locked: Option<bool>,
    pub(super) door_rear_right_locked: Option<bool>,
    pub(super) twelve_volt_health: Option<String>,
    pub(super) charger_state: Option<String>,
}

pub(super) async fn idle_drain_events(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(vehicle_id): Path<Uuid>,
    Query(params): Query<IdleDrainEventsParams>,
) -> Result<Json<IdleDrainEventsResponse>, AppError> {
    let request = VehicleRequest::select(&auth, Some(vehicle_id))?
        .read(&state)
        .await?;
    if params.to <= params.from {
        return Err(AppError::Validation(
            "'to' must be after 'from'".to_string(),
        ));
    }
    let max_to = params.from + Duration::hours(MAX_EVENT_SPAN_HOURS);
    let bounded_to = params.to.min(max_to);

    let rows = sqlx::query_as::<_, TelemetryEventSampleRow>(
        r#"SELECT
            t.ts,
            t.battery_level::float8 AS battery_level,
            t.outside_temp_c::float8 AS outside_temp_c,
            t.cabin_temp_c::float8 AS cabin_temp_c,
            t.hvac_active,
            t.gear_guard_video_status,
            t.ota_status,
            t.ota_current_status,
            t.closure_frunk_closed,
            t.closure_liftgate_closed,
            t.closure_tailgate_closed,
            t.door_front_left_closed,
            t.door_front_right_closed,
            t.door_rear_left_closed,
            t.door_rear_right_closed,
            t.door_front_left_locked,
            t.door_front_right_locked,
            t.door_rear_left_locked,
            t.door_rear_right_locked,
            t.twelve_volt_health,
            t.charger_state
        FROM timeseries.telemetry t
        WHERE t.vehicle_id = $1
          AND t.ts >= $2
          AND t.ts <= $3
        ORDER BY t.ts ASC"#,
    )
    .bind(request.id)
    .bind(params.from)
    .bind(bounded_to)
    .fetch_all(&state.pool)
    .await?;

    let events = collapse_idle_drain_events(&rows, params.from, bounded_to);
    let soc_points = collect_soc_points(&rows);
    Ok(Json(IdleDrainEventsResponse {
        vehicle_id: request.id,
        from: params.from,
        to: bounded_to,
        events,
        soc_points,
    }))
}

pub(super) fn collect_soc_points(rows: &[TelemetryEventSampleRow]) -> Vec<IdleDrainSocPoint> {
    let valid: Vec<IdleDrainSocPoint> = rows
        .iter()
        .filter_map(|row| {
            let soc = finite(row.battery_level)?;
            (soc > 0.5 && soc <= 100.0).then_some(IdleDrainSocPoint { ts: row.ts, soc })
        })
        .collect();
    if valid.len() <= 2 {
        return valid;
    }
    let mut out: Vec<IdleDrainSocPoint> = Vec::with_capacity(valid.len().min(96));
    let last_idx = valid.len() - 1;
    for (idx, pt) in valid.iter().enumerate() {
        let must_keep = idx == 0 || idx == last_idx;
        let keep = match out.last() {
            None => true,
            Some(prev) => {
                must_keep
                    || (pt.soc - prev.soc).abs() >= 0.05
                    || (pt.ts - prev.ts).num_seconds() >= 30 * 60
            }
        };
        if keep {
            out.push(pt.clone());
        }
    }
    if out.len() <= 96 {
        return out;
    }
    let step = (out.len() - 1) as f64 / 95.0;
    (0..96)
        .map(|i| out[(i as f64 * step).round() as usize].clone())
        .collect()
}

fn is_inactive_gear_guard(value: Option<&str>) -> bool {
    matches!(
        value.unwrap_or("").trim().to_ascii_lowercase().as_str(),
        "" | "disabled"
            | "off"
            | "idle"
            | "none"
            | "unknown"
            | "unavailable"
            | "not_available"
            | "not_applicable"
    )
}

fn is_inactive_ota(value: Option<&str>) -> bool {
    matches!(
        value.unwrap_or("").trim().to_ascii_lowercase().as_str(),
        "" | "idle"
            | "none"
            | "available"
            | "up_to_date"
            | "unknown"
            | "unavailable"
            | "not_available"
            | "not_applicable"
    )
}

fn is_healthy_twelve_volt(value: Option<&str>) -> bool {
    matches!(
        value.unwrap_or("").trim().to_ascii_lowercase().as_str(),
        "" | "ok"
            | "good"
            | "normal"
            | "healthy"
            | "unknown"
            | "unavailable"
            | "not_available"
            | "not_applicable"
    )
}

fn is_unplugged_charger_state(value: Option<&str>) -> bool {
    matches!(
        value.unwrap_or("").trim().to_ascii_lowercase().as_str(),
        "" | "disconnected"
            | "unplugged"
            | "none"
            | "unknown"
            | "unavailable"
            | "not_available"
            | "not_applicable"
            | "chrgr_sts_not_connected"
    )
}

fn open_closure_names(row: &TelemetryEventSampleRow) -> Option<String> {
    let checks = [
        (row.closure_frunk_closed == Some(false), "Frunk"),
        (row.closure_liftgate_closed == Some(false), "Liftgate"),
        (row.closure_tailgate_closed == Some(false), "Tailgate"),
        (row.door_front_left_closed == Some(false), "Front left door"),
        (
            row.door_front_right_closed == Some(false),
            "Front right door",
        ),
        (row.door_rear_left_closed == Some(false), "Rear left door"),
        (row.door_rear_right_closed == Some(false), "Rear right door"),
    ];
    let names: Vec<&str> = checks
        .into_iter()
        .filter_map(|(is_open, label)| is_open.then_some(label))
        .collect();
    (!names.is_empty()).then(|| names.join(", "))
}

fn doors_unlocked(row: &TelemetryEventSampleRow) -> bool {
    row.door_front_left_locked == Some(false)
        || row.door_front_right_locked == Some(false)
        || row.door_rear_left_locked == Some(false)
        || row.door_rear_right_locked == Some(false)
}

fn clean_status(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(ToOwned::to_owned)
}

fn finite(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite())
}

struct OpenEpisode<'a> {
    category: &'a str,
    started_at: DateTime<Utc>,
    ended_at: DateTime<Utc>,
    sample_count: i64,
    soc_start: Option<f64>,
    soc_end: Option<f64>,
    cabin_temp_start_c: Option<f64>,
    cabin_temp_end_c: Option<f64>,
    outside_temp_sum: f64,
    outside_temp_count: i64,
    detail: Option<String>,
}

impl<'a> OpenEpisode<'a> {
    fn start(category: &'a str, row: &TelemetryEventSampleRow, detail: Option<String>) -> Self {
        let soc = finite(row.battery_level);
        let cabin = finite(row.cabin_temp_c);
        let outside = finite(row.outside_temp_c);
        Self {
            category,
            started_at: row.ts,
            ended_at: row.ts,
            sample_count: 1,
            soc_start: soc,
            soc_end: soc,
            cabin_temp_start_c: cabin,
            cabin_temp_end_c: cabin,
            outside_temp_sum: outside.unwrap_or(0.0),
            outside_temp_count: i64::from(outside.is_some()),
            detail,
        }
    }

    fn extend(&mut self, row: &TelemetryEventSampleRow, detail: Option<String>) {
        self.ended_at = row.ts;
        self.sample_count += 1;
        if let Some(soc) = finite(row.battery_level) {
            if self.soc_start.is_none() {
                self.soc_start = Some(soc);
            }
            self.soc_end = Some(soc);
        }
        if let Some(cabin) = finite(row.cabin_temp_c) {
            if self.cabin_temp_start_c.is_none() {
                self.cabin_temp_start_c = Some(cabin);
            }
            self.cabin_temp_end_c = Some(cabin);
        }
        if let Some(outside) = finite(row.outside_temp_c) {
            self.outside_temp_sum += outside;
            self.outside_temp_count += 1;
        }
        if self.detail.is_none() {
            self.detail = detail;
        }
    }

    fn finish(self) -> IdleDrainEvent {
        let duration_minutes =
            ((self.ended_at - self.started_at).num_seconds().max(0) as f64) / 60.0;
        let soc_delta_pct = match (self.soc_start, self.soc_end) {
            (Some(start), Some(end)) => Some(start - end),
            _ => None,
        };
        let outside_temp_c = (self.outside_temp_count > 0)
            .then(|| self.outside_temp_sum / (self.outside_temp_count as f64));
        IdleDrainEvent {
            category: self.category.to_string(),
            started_at: self.started_at,
            ended_at: self.ended_at,
            duration_minutes,
            sample_count: self.sample_count,
            soc_start: self.soc_start,
            soc_end: self.soc_end,
            soc_delta_pct,
            cabin_temp_start_c: self.cabin_temp_start_c,
            cabin_temp_end_c: self.cabin_temp_end_c,
            outside_temp_c,
            detail: self.detail,
        }
    }
}

fn collect_category_episodes<'a, F>(
    rows: &[TelemetryEventSampleRow],
    category: &'a str,
    mut predicate: F,
) -> Vec<IdleDrainEvent>
where
    F: FnMut(&TelemetryEventSampleRow) -> (bool, Option<String>),
{
    let mut events = Vec::new();
    let mut current: Option<OpenEpisode<'a>> = None;

    for row in rows {
        let (active, detail) = predicate(row);
        if active {
            match current.as_mut() {
                Some(ep) if (row.ts - ep.ended_at).num_seconds() <= EPISODE_GAP_SECONDS => {
                    ep.extend(row, detail);
                }
                Some(_) => {
                    if let Some(done) = current.take() {
                        events.push(done.finish());
                    }
                    current = Some(OpenEpisode::start(category, row, detail));
                }
                None => {
                    current = Some(OpenEpisode::start(category, row, detail));
                }
            }
        } else if let Some(done) = current.take() {
            events.push(done.finish());
        }
    }

    if let Some(done) = current.take() {
        events.push(done.finish());
    }
    events
}

pub(super) fn collapse_idle_drain_events(
    rows: &[TelemetryEventSampleRow],
    period_start: DateTime<Utc>,
    period_end: DateTime<Utc>,
) -> Vec<IdleDrainEvent> {
    let grace_start = period_start + Duration::seconds(CLOSURE_START_GRACE_SECONDS);
    let grace_end = period_end - Duration::seconds(CLOSURE_END_GRACE_SECONDS);
    let within_closure_grace = |ts: DateTime<Utc>| ts >= grace_start && ts <= grace_end;

    let mut events = Vec::new();
    events.extend(collect_category_episodes(rows, "climate", |row| {
        (row.hvac_active == Some(true), None)
    }));
    events.extend(collect_category_episodes(rows, "gear_guard", |row| {
        let active = !is_inactive_gear_guard(row.gear_guard_video_status.as_deref());
        (
            active,
            active.then(|| clean_status(row.gear_guard_video_status.as_deref())).flatten(),
        )
    }));
    events.extend(collect_category_episodes(rows, "ota", |row| {
        let active = !is_inactive_ota(row.ota_status.as_deref())
            || !is_inactive_ota(row.ota_current_status.as_deref());
        let detail = if !is_inactive_ota(row.ota_current_status.as_deref()) {
            clean_status(row.ota_current_status.as_deref())
        } else {
            clean_status(row.ota_status.as_deref())
        };
        (active, active.then_some(detail).flatten())
    }));
    events.extend(collect_category_episodes(rows, "closure_open", |row| {
        if !within_closure_grace(row.ts) {
            return (false, None);
        }
        let open = open_closure_names(row);
        (open.is_some(), open)
    }));
    events.extend(collect_category_episodes(rows, "doors_unlocked", |row| {
        if !within_closure_grace(row.ts) {
            return (false, None);
        }
        (doors_unlocked(row), Some("Doors unlocked".to_string()))
    }));
    events.extend(collect_category_episodes(rows, "twelve_volt", |row| {
        let active = !is_healthy_twelve_volt(row.twelve_volt_health.as_deref());
        (
            active,
            active.then(|| clean_status(row.twelve_volt_health.as_deref())).flatten(),
        )
    }));
    events.extend(collect_category_episodes(rows, "plugged_in", |row| {
        let active = !is_unplugged_charger_state(row.charger_state.as_deref());
        (
            active,
            active.then(|| clean_status(row.charger_state.as_deref())).flatten(),
        )
    }));

    events.sort_by(|a, b| a.started_at.cmp(&b.started_at).then_with(|| a.category.cmp(&b.category)));
    events
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn sample(ts: DateTime<Utc>) -> TelemetryEventSampleRow {
        TelemetryEventSampleRow {
            ts,
            battery_level: Some(72.0),
            outside_temp_c: Some(8.0),
            cabin_temp_c: Some(18.0),
            hvac_active: Some(false),
            gear_guard_video_status: None,
            ota_status: None,
            ota_current_status: None,
            closure_frunk_closed: Some(true),
            closure_liftgate_closed: Some(true),
            closure_tailgate_closed: Some(true),
            door_front_left_closed: Some(true),
            door_front_right_closed: Some(true),
            door_rear_left_closed: Some(true),
            door_rear_right_closed: Some(true),
            door_front_left_locked: Some(true),
            door_front_right_locked: Some(true),
            door_rear_left_locked: Some(true),
            door_rear_right_locked: Some(true),
            twelve_volt_health: Some("healthy".to_string()),
            charger_state: Some("chrgr_sts_not_connected".to_string()),
        }
    }

    #[test]
    fn climate_episode_tracks_duration_cabin_temp_and_soc_delta() {
        let base = Utc.with_ymd_and_hms(2026, 11, 16, 2, 0, 0).unwrap();
        let mut s1 = sample(base);
        s1.hvac_active = Some(true);
        s1.battery_level = Some(70.0);
        s1.cabin_temp_c = Some(11.0);

        let mut s2 = sample(base + Duration::minutes(12));
        s2.hvac_active = Some(true);
        s2.battery_level = Some(69.2);
        s2.cabin_temp_c = Some(21.5);

        let events = collapse_idle_drain_events(&[s1, s2], base, base + Duration::hours(2));
        assert_eq!(events.len(), 1);
        let ev = &events[0];
        assert_eq!(ev.category, "climate");
        assert_eq!(ev.duration_minutes, 12.0);
        assert_eq!(ev.soc_start, Some(70.0));
        assert_eq!(ev.soc_end, Some(69.2));
        assert!((ev.soc_delta_pct.unwrap() - 0.8).abs() < 1e-6);
        assert_eq!(ev.cabin_temp_start_c, Some(11.0));
        assert_eq!(ev.cabin_temp_end_c, Some(21.5));
    }

    #[test]
    fn active_samples_split_into_separate_episodes_after_15_minute_gap() {
        let base = Utc.with_ymd_and_hms(2026, 11, 16, 2, 0, 0).unwrap();
        let mut s1 = sample(base);
        s1.hvac_active = Some(true);
        let mut s2 = sample(base + Duration::minutes(10));
        s2.hvac_active = Some(true);
        let mut s3 = sample(base + Duration::minutes(35));
        s3.hvac_active = Some(true);

        let events = collapse_idle_drain_events(&[s1, s2, s3], base, base + Duration::hours(2));
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].duration_minutes, 10.0);
        assert_eq!(events[1].started_at, base + Duration::minutes(35));
    }

    #[test]
    fn closure_events_name_open_doors_and_respect_grace_window() {
        let base = Utc.with_ymd_and_hms(2026, 11, 16, 2, 0, 0).unwrap();
        let end = base + Duration::hours(1);

        let mut early = sample(base + Duration::minutes(2));
        early.door_front_left_closed = Some(false);

        let mut middle = sample(base + Duration::minutes(15));
        middle.door_front_left_closed = Some(false);
        middle.closure_liftgate_closed = Some(false);

        let mut late = sample(end - Duration::minutes(1));
        late.door_rear_right_closed = Some(false);

        let events = collapse_idle_drain_events(&[early, middle, late], base, end);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].category, "closure_open");
        assert_eq!(
            events[0].detail.as_deref(),
            Some("Liftgate, Front left door")
        );
    }

    #[test]
    fn empty_telemetry_produces_no_events() {
        let base = Utc.with_ymd_and_hms(2026, 11, 16, 2, 0, 0).unwrap();
        let events = collapse_idle_drain_events(&[], base, base + Duration::hours(1));
        assert!(events.is_empty());
    }

    #[test]
    fn soc_points_skip_zero_boot_glitches_and_keep_transitions() {
        let base = Utc.with_ymd_and_hms(2026, 12, 9, 23, 30, 0).unwrap();
        let mut s1 = sample(base);
        s1.battery_level = Some(53.6);
        let mut glitch = sample(base + Duration::hours(4));
        glitch.battery_level = Some(0.0);
        let mut s2 = sample(base + Duration::hours(4) + Duration::seconds(2));
        s2.battery_level = Some(52.7);
        let pts = collect_soc_points(&[s1, glitch, s2]);
        assert_eq!(pts.len(), 2);
        assert_eq!(pts[0].soc, 53.6);
        assert_eq!(pts[1].soc, 52.7);
    }
}
