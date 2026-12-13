//! Idle (phantom) drain endpoint built from validated parked sessions instead
//! of raw gaps between anchors.
//!
//! Canonical parked-session boundaries intentionally follow TeslaMate's model:
//! completed trips and completed charge sessions define the lifecycle anchors.
//! Vehicle state periods and raw telemetry act only as overlays and validators
//! so noisy state rows cannot collapse an otherwise valid parked-gap list.

use axum::{
    extract::{Path, Query, State},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{AppState, AuthUser},
};

mod events;
mod evidence;
mod projection;
mod workflow;

const DEFAULT_MIN_DURATION_HOURS: f64 = 6.0;
const DEFAULT_LIMIT: i64 = 100;
const MAX_LIMIT: usize = 500;
const CHART_MIN_DURATION_HOURS: f64 = 0.25;
const ACTIVE_PADDING_HOURS: i64 = 48;
const MAX_SOC_BOUNDARY_GAP_MINUTES: f64 = 45.0;
// Very long parked windows can go days without telemetry near the exact edge,
// so the SoC/range anchor search widens before we fall back to exclusion.
const LONG_SOC_BOUNDARY_GAP_MINUTES: f64 = 12.0 * 60.0;
const VERY_LONG_SOC_BOUNDARY_GAP_MINUTES: f64 = 72.0 * 60.0;
const MAX_ODOMETER_DELTA_MILES: f64 = 2.0;
const LONG_SESSION_HOURS: f64 = 18.0;
const VERY_LONG_SESSION_HOURS: f64 = 48.0;
const LARGE_SOC_LOSS_THRESHOLD_PCT: f64 = 8.0;
const MIN_SLEEP_COVERAGE_PCT: f64 = 0.5;
const SOC_WINDOW_MISMATCH_TOLERANCE_PCT: f64 = 3.0;
const RANGE_EFFICIENCY_DRIFT_TOLERANCE: f64 = 0.35;

pub fn router() -> Router<AppState> {
    super::route_table([
        ("/vehicles/{vehicle_id}/idle-drain", get(idle_drain)),
        (
            "/vehicles/{vehicle_id}/idle-drain/events",
            get(events::idle_drain_events),
        ),
    ])
}

#[derive(Deserialize)]
struct IdleDrainParams {
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
    lifetime: Option<bool>,
    #[serde(default = "default_min_duration_hours")]
    min_duration_hours: f64,
    #[serde(default = "default_limit")]
    limit: i64,
    #[serde(default)]
    include_excluded: bool,
}

fn default_limit() -> i64 {
    DEFAULT_LIMIT
}

fn default_min_duration_hours() -> f64 {
    DEFAULT_MIN_DURATION_HOURS
}

fn resolve_time_bounds(
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
    lifetime: bool,
    default_days: i64,
) -> (DateTime<Utc>, DateTime<Utc>) {
    super::time_bounds(from, to, lifetime, default_days)
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ValidationStatus {
    Validated,
    Excluded,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ValidationReason {
    OverlapsCharge,
    OverlapsTrip,
    MovementDetected,
    NetGainDetected,
    InsufficientTelemetry,
    SocAnchorUnreliable,
}

#[derive(Debug, Clone, Serialize)]
pub struct PhantomPeriod {
    pub period_start: Option<DateTime<Utc>>,
    pub period_end: Option<DateTime<Utc>>,
    pub duration_hours: Option<f64>,
    pub sleep_share_pct: Option<f64>,
    pub state_coverage_pct: Option<f64>,
    pub soc_start: Option<f64>,
    pub soc_end: Option<f64>,
    pub soc_lost_pct: Option<f64>,
    pub drain_pct_per_hour: Option<f64>,
    pub range_start_mi: Option<f64>,
    pub range_end_mi: Option<f64>,
    pub range_lost_mi: Option<f64>,
    pub range_lost_per_hour_mi: Option<f64>,
    pub energy_drained_kwh: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub true_energy_drained_kwh: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_start_kwh: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_end_kwh: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bms_recal_soc_pct: Option<f64>,
    pub avg_power_w: Option<f64>,
    pub has_reduced_range: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avg_outside_temp_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avg_cabin_temp_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wake_count: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_sleep_streak_minutes: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gear_guard_active: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub climate_active: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ota_active: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open_closure_detected: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doors_unlocked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub twelve_volt_attention: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugged_in: Option<bool>,
    pub validation_status: ValidationStatus,
    pub validation_reason: Option<ValidationReason>,
    pub sample_count: i64,
    pub start_sample_at: Option<DateTime<Utc>>,
    pub end_sample_at: Option<DateTime<Utc>>,
    pub movement_detected: bool,
    pub overlaps_trip: bool,
    pub overlaps_charge: bool,
}

#[derive(Serialize)]
struct IdleDrainResponse {
    vehicle_id: Uuid,
    periods: Vec<PhantomPeriod>,
}

#[derive(Debug, sqlx::FromRow)]
struct PhantomCandidateRow {
    period_start: DateTime<Utc>,
    period_end: DateTime<Utc>,
    duration_hours: f64,
    soc_start: Option<f64>,
    soc_end: Option<f64>,
    start_sample_at: Option<DateTime<Utc>>,
    end_sample_at: Option<DateTime<Utc>>,
    start_sample_gap_minutes: Option<f64>,
    end_sample_gap_minutes: Option<f64>,
    range_start_mi: Option<f64>,
    range_end_mi: Option<f64>,
    start_range_gap_minutes: Option<f64>,
    end_range_gap_minutes: Option<f64>,
    capacity_start_wh: Option<f64>,
    capacity_wh: Option<f64>,
    sample_count: i64,
    battery_sample_count: i64,
    interior_battery_sample_count: i64,
    min_soc_in_window: Option<f64>,
    max_soc_in_window: Option<f64>,
    odometer_delta_mi: Option<f64>,
    drive_sample_count: i64,
    trip_overlap_count: i64,
    charge_overlap_count: i64,
    sleep_seconds: Option<f64>,
    covered_state_seconds: Option<f64>,
    has_reduced_range: Option<bool>,
    avg_outside_temp_c: Option<f64>,
    avg_cabin_temp_c: Option<f64>,
    wake_count: Option<i64>,
    max_sleep_streak_minutes: Option<f64>,
    gear_guard_active: Option<bool>,
    climate_active: Option<bool>,
    ota_active: Option<bool>,
    open_closure_detected: Option<bool>,
    doors_unlocked: Option<bool>,
    twelve_volt_attention: Option<bool>,
    plugged_in: Option<bool>,
}

async fn idle_drain(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(vehicle_id): Path<Uuid>,
    Query(params): Query<IdleDrainParams>,
) -> Result<Json<IdleDrainResponse>, AppError> {
    let request = super::VehicleRequest::select(&auth, Some(vehicle_id))?
        .read(&state)
        .await?;
    let (from, to) =
        resolve_time_bounds(params.from, params.to, params.lifetime.unwrap_or(false), 30);
    let periods = fetch_idle_drain_periods(
        &state.pool,
        request.id,
        from,
        to,
        params.min_duration_hours.max(0.0),
        params.limit.clamp(1, MAX_LIMIT as i64) as usize,
        params.include_excluded,
    )
    .await?;
    Ok(Json(IdleDrainResponse {
        vehicle_id: request.id,
        periods,
    }))
}

pub(crate) async fn fetch_idle_drain_periods(
    pool: &sqlx::PgPool,
    vehicle_id: Uuid,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
    min_duration_hours: f64,
    limit: usize,
    include_excluded: bool,
) -> Result<Vec<PhantomPeriod>, AppError> {
    workflow::ParkedHistory {
        vehicle: vehicle_id,
        from,
        to,
        minimum_hours: min_duration_hours,
        limit,
        include_excluded,
    }
    .execute(pool)
    .await
}

pub(crate) async fn fetch_validated_idle_drain_periods_for_chart(
    pool: &sqlx::PgPool,
    vehicle_id: Uuid,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
) -> Result<Vec<PhantomPeriod>, AppError> {
    workflow::ParkedHistory {
        vehicle: vehicle_id,
        from,
        to,
        minimum_hours: CHART_MIN_DURATION_HOURS,
        limit: MAX_LIMIT,
        include_excluded: false,
    }
    .execute(pool)
    .await
}

fn derive_phantom_period(row: PhantomCandidateRow) -> PhantomPeriod {
    let duration_hours = row.duration_hours.max(0.0);
    let duration_seconds = duration_hours * 3600.0;
    let activity = projection::ParkedActivity::read(&row);
    let soc = projection::SocChange::from_anchors(row.soc_start, row.soc_end);
    let drain_pct_per_hour = projection::per_hour(soc.loss, duration_hours);
    let state = projection::StateCoverage::project(&row, duration_seconds);
    let validation_reason = classify_validation_reason(
        &row,
        duration_hours,
        soc.loss,
        activity.movement_detected,
        soc.gain_detected,
    );
    let validation_status = if validation_reason.is_some() {
        ValidationStatus::Excluded
    } else {
        ValidationStatus::Validated
    };
    let energy = projection::DrainEnergy::project(soc.loss, row.capacity_wh, duration_hours);
    let bms = projection::BmsCapacityAdjustment::project(
        soc.start,
        soc.end,
        soc.loss,
        row.capacity_start_wh,
        row.capacity_wh,
    );
    let range_lost_mi = compute_range_loss(&row, soc.start, soc.end, soc.loss);
    let range_lost_per_hour_mi = projection::per_hour(range_lost_mi, duration_hours);

    PhantomPeriod {
        period_start: Some(row.period_start),
        period_end: Some(row.period_end),
        duration_hours: Some(duration_hours),
        sleep_share_pct: state.sleep_share,
        state_coverage_pct: state.coverage,
        soc_start: soc.start,
        soc_end: soc.end,
        soc_lost_pct: soc.loss,
        drain_pct_per_hour,
        range_start_mi: finite_optional(row.range_start_mi),
        range_end_mi: finite_optional(row.range_end_mi),
        range_lost_mi,
        range_lost_per_hour_mi,
        energy_drained_kwh: energy.kwh,
        true_energy_drained_kwh: bms.true_energy_drained_kwh,
        capacity_start_kwh: bms.capacity_start_kwh,
        capacity_end_kwh: bms.capacity_end_kwh,
        bms_recal_soc_pct: bms.bms_recal_soc_pct,
        avg_power_w: energy.average_watts,
        has_reduced_range: row.has_reduced_range,
        avg_outside_temp_c: finite_optional(row.avg_outside_temp_c),
        avg_cabin_temp_c: finite_optional(row.avg_cabin_temp_c),
        wake_count: row.wake_count,
        max_sleep_streak_minutes: finite_optional(row.max_sleep_streak_minutes),
        gear_guard_active: row.gear_guard_active,
        climate_active: row.climate_active,
        ota_active: row.ota_active,
        open_closure_detected: row.open_closure_detected,
        doors_unlocked: row.doors_unlocked,
        twelve_volt_attention: row.twelve_volt_attention,
        plugged_in: row.plugged_in,
        validation_status,
        validation_reason,
        sample_count: row.sample_count,
        start_sample_at: row.start_sample_at,
        end_sample_at: row.end_sample_at,
        movement_detected: activity.movement_detected,
        overlaps_trip: activity.overlaps_trip,
        overlaps_charge: activity.overlaps_charge,
    }
}

fn classify_validation_reason(
    row: &PhantomCandidateRow,
    duration_hours: f64,
    soc_lost_pct: Option<f64>,
    movement_detected: bool,
    soc_gain_detected: bool,
) -> Option<ValidationReason> {
    if let Some(exclusion) =
        projection::ActivityExclusion::select(row, movement_detected, soc_gain_detected)
    {
        return Some(exclusion.reason());
    }
    let support = projection::SocSupport::new(row, duration_hours, soc_lost_pct);
    if !support.anchors_are_reliable() {
        Some(ValidationReason::SocAnchorUnreliable)
    } else if !support.samples_are_sufficient() {
        Some(ValidationReason::InsufficientTelemetry)
    } else if support.contradicts_window() {
        Some(ValidationReason::SocAnchorUnreliable)
    } else {
        None
    }
}

fn required_battery_samples(duration_hours: f64, soc_lost_pct: Option<f64>) -> i64 {
    if soc_lost_pct.unwrap_or(0.0) >= LARGE_SOC_LOSS_THRESHOLD_PCT
        || duration_hours >= VERY_LONG_SESSION_HOURS
    {
        5
    } else if duration_hours >= LONG_SESSION_HOURS {
        3
    } else {
        2
    }
}

fn requires_interior_soc_support(duration_hours: f64, soc_lost_pct: Option<f64>) -> bool {
    duration_hours >= LONG_SESSION_HOURS
        || soc_lost_pct.unwrap_or(0.0) >= LARGE_SOC_LOSS_THRESHOLD_PCT
}

fn boundary_gaps_are_valid(
    duration_hours: f64,
    start_gap: Option<f64>,
    end_gap: Option<f64>,
) -> bool {
    let max_gap_minutes = max_boundary_gap_minutes(duration_hours);
    match (finite_optional(start_gap), finite_optional(end_gap)) {
        (Some(start), Some(end)) => start <= max_gap_minutes && end <= max_gap_minutes,
        _ => false,
    }
}

fn max_boundary_gap_minutes(duration_hours: f64) -> f64 {
    if duration_hours >= VERY_LONG_SESSION_HOURS {
        VERY_LONG_SOC_BOUNDARY_GAP_MINUTES
    } else if duration_hours >= LONG_SESSION_HOURS {
        LONG_SOC_BOUNDARY_GAP_MINUTES
    } else {
        MAX_SOC_BOUNDARY_GAP_MINUTES
    }
}

fn compute_range_loss(
    row: &PhantomCandidateRow,
    soc_start: Option<f64>,
    soc_end: Option<f64>,
    soc_lost_pct: Option<f64>,
) -> Option<f64> {
    projection::RangeAnchors::select(row, soc_start, soc_end, soc_lost_pct)?
        .project()
        .plausible_miles()
}

fn finite_optional(value: Option<f64>) -> Option<f64> {
    value.filter(|candidate| candidate.is_finite())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use http::{Request, StatusCode};
    use tower::ServiceExt;

    fn candidate_row() -> PhantomCandidateRow {
        PhantomCandidateRow {
            period_start: DateTime::parse_from_rfc3339("2026-05-01T00:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
            period_end: DateTime::parse_from_rfc3339("2026-05-01T12:00:00Z")
                .unwrap()
                .with_timezone(&Utc),
            duration_hours: 12.0,
            soc_start: Some(70.0),
            soc_end: Some(66.0),
            start_sample_at: Some(
                DateTime::parse_from_rfc3339("2026-05-01T00:05:00Z")
                    .unwrap()
                    .with_timezone(&Utc),
            ),
            end_sample_at: Some(
                DateTime::parse_from_rfc3339("2026-05-01T11:56:00Z")
                    .unwrap()
                    .with_timezone(&Utc),
            ),
            start_sample_gap_minutes: Some(5.0),
            end_sample_gap_minutes: Some(4.0),
            range_start_mi: Some(250.0),
            range_end_mi: Some(236.0),
            start_range_gap_minutes: Some(5.0),
            end_range_gap_minutes: Some(4.0),
            capacity_start_wh: None,
            capacity_wh: Some(131000.0),
            sample_count: 8,
            battery_sample_count: 6,
            interior_battery_sample_count: 4,
            min_soc_in_window: Some(66.0),
            max_soc_in_window: Some(70.0),
            odometer_delta_mi: Some(0.0),
            drive_sample_count: 0,
            trip_overlap_count: 0,
            charge_overlap_count: 0,
            sleep_seconds: Some(41000.0),
            covered_state_seconds: Some(43200.0),
            has_reduced_range: Some(false),
            avg_outside_temp_c: Some(14.5),
            avg_cabin_temp_c: Some(16.0),
            wake_count: Some(1),
            max_sleep_streak_minutes: Some(680.0),
            gear_guard_active: Some(false),
            climate_active: Some(false),
            ota_active: Some(false),
            open_closure_detected: Some(false),
            doors_unlocked: Some(false),
            twelve_volt_attention: Some(false),
            plugged_in: Some(false),
        }
    }

    async fn make_app() -> axum::Router {
        use crate::middleware::auth::{AppState, JwtKeys};
        use std::sync::Arc;

        let database_url =
            std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for integration tests");
        let redis_url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());

        let pool = crate::db::pool::create_pool(&database_url)
            .await
            .expect("create_pool");
        let redis = redis::Client::open(redis_url).expect("redis client");

        let keys = crate::keys::generate_keys().expect("generate test keys");
        let jwt_keys =
            Arc::new(JwtKeys::new(&keys.jwt_private_pem, &keys.jwt_public_pem).expect("jwt keys"));

        let config = crate::config::Config {
            database_url: database_url.clone(),
            redis_url: "redis://127.0.0.1/".into(),
            jwt_secret: None,
            jwt_public_key: None,
            age_encryption_key: None,
            port: 3001,
            allowed_origins: vec!["http://localhost:3000".into()],
            s3_endpoint: None,
            s3_access_key: None,
            s3_secret_key: None,
            backup_artifact_dir: std::env::temp_dir()
                .join("panda-route-test-backups")
                .to_string_lossy()
                .into_owned(),
            vehicle_image_cache_dir: std::env::temp_dir()
                .join("panda-route-test-vehicle-images")
                .to_string_lossy()
                .into_owned(),
            backup_driver: "pg_dump".into(),
            backup_poll_interval_seconds: 60,
            restore_agent_url: "http://127.0.0.1:3002".into(),
            restore_agent_key_file: "/backups/.restore-agent-key".into(),
            recovery: crate::config::RecoveryConfig::default(),
            origin_bind: crate::config::OriginBindConfig::default(),
            security: Default::default(),
            rivian_ws_reconnect_initial_seconds: 10,
            rivian_ws_reconnect_max_seconds: 900,
            rivian_raw_event_retention_days: 7,
            rivian_persist_raw_events: true,
            rivian_suppress_duplicate_telemetry: true,
            panda_env: None,
            cookie_insecure: None,
            allow_insecure_lan_http_auth: false,
            rate_limit: crate::config::RateLimitConfig::default(),
        };

        let state = AppState {
            pool,
            redis,
            jwt_keys,
            age_key: "AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ"
                .to_string(),
            config,
            nominatim_cache: std::sync::Arc::new(tokio::sync::RwLock::new(
                std::collections::HashMap::new(),
            )),
            supervisor: crate::ingestion::supervisor::SupervisorHandle::noop(),
            resources: Default::default(),
        };

        crate::routes::build_router(state)
    }

    async fn get_status(app: axum::Router, uri: &str) -> http::StatusCode {
        let req = Request::builder()
            .method("GET")
            .uri(uri)
            .body(Body::empty())
            .unwrap();
        app.oneshot(req).await.unwrap().status()
    }

    #[tokio::test]
    #[ignore = "requires DATABASE_URL"]
    async fn idle_drain_requires_auth() {
        let app = make_app().await;
        assert_eq!(
            get_status(
                app,
                "/v1/vehicles/00000000-0000-0000-0000-000000000000/idle-drain",
            )
            .await,
            StatusCode::UNAUTHORIZED,
        );
    }

    #[test]
    fn min_duration_default_is_six_hours() {
        assert_eq!(super::default_min_duration_hours(), 6.0);
    }

    #[test]
    fn validated_period_exposes_sleep_share_and_energy() {
        let period = derive_phantom_period(candidate_row());
        assert_eq!(period.validation_status, ValidationStatus::Validated);
        assert!(period.sleep_share_pct.unwrap() > 0.9);
        assert_eq!(period.validation_reason, None);
        assert!(period.energy_drained_kwh.unwrap() > 5.0);
    }

    #[test]
    fn charge_overlap_is_excluded() {
        let mut row = candidate_row();
        row.charge_overlap_count = 1;
        let period = derive_phantom_period(row);
        assert_eq!(period.validation_status, ValidationStatus::Excluded);
        assert_eq!(
            period.validation_reason,
            Some(ValidationReason::OverlapsCharge)
        );
    }

    #[test]
    fn noisy_drive_samples_do_not_auto_exclude_period() {
        let mut row = candidate_row();
        row.drive_sample_count = 4;
        let period = derive_phantom_period(row);
        assert_eq!(period.validation_status, ValidationStatus::Validated);
        assert_eq!(period.validation_reason, None);
    }

    #[test]
    fn net_gain_is_excluded() {
        let mut row = candidate_row();
        row.soc_end = Some(72.0);
        let period = derive_phantom_period(row);
        assert_eq!(period.validation_status, ValidationStatus::Excluded);
        assert_eq!(
            period.validation_reason,
            Some(ValidationReason::NetGainDetected)
        );
    }

    #[test]
    fn sparse_large_drop_is_excluded() {
        let mut row = candidate_row();
        row.duration_hours = 36.0;
        row.soc_end = Some(54.0);
        row.sample_count = 2;
        row.battery_sample_count = 2;
        row.interior_battery_sample_count = 0;
        row.min_soc_in_window = Some(69.5);
        row.max_soc_in_window = Some(70.0);
        let period = derive_phantom_period(row);
        assert_eq!(period.validation_status, ValidationStatus::Excluded);
        assert_eq!(
            period.validation_reason,
            Some(ValidationReason::InsufficientTelemetry)
        );
    }

    #[test]
    fn low_state_coverage_hides_sleep_share_without_excluding_period() {
        let mut row = candidate_row();
        row.covered_state_seconds = Some(6000.0);
        row.sleep_seconds = Some(6000.0);
        let period = derive_phantom_period(row);
        assert_eq!(period.validation_status, ValidationStatus::Validated);
        assert_eq!(period.sleep_share_pct, None);
        assert!(period.state_coverage_pct.unwrap() < 0.5);
    }

    #[test]
    fn diagnostic_telemetry_fields_map_cleanly() {
        let mut row = candidate_row();
        row.avg_outside_temp_c = Some(-3.5);
        row.avg_cabin_temp_c = Some(f64::NAN);
        row.wake_count = Some(7);
        row.max_sleep_streak_minutes = Some(95.0);
        row.gear_guard_active = Some(true);
        row.ota_active = Some(true);
        row.doors_unlocked = Some(true);
        let period = derive_phantom_period(row);
        assert_eq!(period.avg_outside_temp_c, Some(-3.5));
        assert_eq!(period.avg_cabin_temp_c, None);
        assert_eq!(period.wake_count, Some(7));
        assert_eq!(period.max_sleep_streak_minutes, Some(95.0));
        assert_eq!(period.gear_guard_active, Some(true));
        assert_eq!(period.ota_active, Some(true));
        assert_eq!(period.doors_unlocked, Some(true));
    }

    #[test]
    fn evidence_sql_guards_walk_away_buffer_and_unknown_enums() {
        let sql = evidence::GAP_EVIDENCE;
        assert!(sql.contains("c.period_start + INTERVAL '5 minutes'"));
        assert!(sql.contains("c.period_end - INTERVAL '2 minutes'"));
        assert!(sql.contains("'chrgr_sts_not_connected'"));
        assert!(sql.contains("'unknown', 'unavailable'"));
    }

    #[test]
    fn bms_capacity_recalibration_separates_true_energy_from_soc_shift() {
        let mut dec9 = candidate_row();
        dec9.soc_start = Some(53.6);
        dec9.soc_end = Some(52.4);
        dec9.capacity_start_wh = Some(88670.0);
        dec9.capacity_wh = Some(89970.0);
        let period = derive_phantom_period(dec9);
        assert!((period.true_energy_drained_kwh.unwrap() - 0.382).abs() < 0.02);
        assert!((period.bms_recal_soc_pct.unwrap() - 0.774).abs() < 0.03);
        assert_eq!(period.capacity_start_kwh, Some(88.67));
        assert_eq!(period.capacity_end_kwh, Some(89.97));

        let mut dec5 = candidate_row();
        dec5.soc_start = Some(70.3);
        dec5.soc_end = Some(66.7);
        dec5.capacity_start_wh = Some(90260.0);
        dec5.capacity_wh = Some(89540.0);
        let long_park = derive_phantom_period(dec5);
        assert!((long_park.true_energy_drained_kwh.unwrap() - 3.73).abs() < 0.02);
        assert_eq!(long_park.bms_recal_soc_pct, Some(0.0));
    }

    #[test]
    fn evidence_sql_uses_index_backed_nearest_neighbor_boundaries() {
        let sql = evidence::GAP_EVIDENCE;
        assert!(!sql.contains("ORDER BY ABS("));
        assert!(sql.matches("ORDER BY t.ts DESC").count() >= 5);
        assert!(sql.matches("ORDER BY t.ts ASC").count() >= 4);
    }
}

#[cfg(test)]
#[path = "__tests__/energy_idle_boundaries.rs"]
mod energy_idle_boundaries;

#[cfg(test)]
#[path = "__tests__/idle_projection_contract.rs"]
mod idle_projection_contract;
