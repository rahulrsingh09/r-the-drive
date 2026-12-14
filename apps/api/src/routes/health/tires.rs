use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::vehicles::require_vehicle_read_access,
    errors::AppError,
    middleware::auth::{require_vehicle_access, AppState, AuthUser},
};

const DEFAULT_DAYS: i64 = 14;
const MIN_DAYS: i64 = 1;
const MAX_DAYS: i64 = 30;
const SLOW_LEAK_THRESHOLD_PSI: f64 = -1.5;
const SLOW_LEAK_MIN_DAYS: usize = 3;

#[derive(Deserialize)]
pub(super) struct TireHistoryParams {
    days: Option<i64>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub(super) struct TireHistoryDay {
    pub day: String,
    pub fl: Option<f64>,
    pub fr: Option<f64>,
    pub rl: Option<f64>,
    pub rr: Option<f64>,
}

#[derive(Debug, Serialize, PartialEq)]
pub(super) struct TireTrend {
    pub latest_psi: Option<f64>,
    pub delta_psi: Option<f64>,
    pub observed_days: usize,
    pub slow_leak: bool,
}

#[derive(Debug, Serialize, PartialEq)]
pub(super) struct TireHistorySummary {
    pub fl: TireTrend,
    pub fr: TireTrend,
    pub rl: TireTrend,
    pub rr: TireTrend,
}

#[derive(Debug, Serialize)]
pub(super) struct TireHistoryResponse {
    pub vehicle_id: Uuid,
    pub days: i64,
    pub points: Vec<TireHistoryDay>,
    pub summary: TireHistorySummary,
}

#[derive(sqlx::FromRow)]
struct RawTireHistoryRow {
    day: NaiveDate,
    fl: Option<f64>,
    fr: Option<f64>,
    rl: Option<f64>,
    rr: Option<f64>,
}

pub(super) async fn tire_history(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(vehicle_id): Path<Uuid>,
    Query(params): Query<TireHistoryParams>,
) -> Result<Json<TireHistoryResponse>, AppError> {
    require_vehicle_access(&auth, vehicle_id)?;
    require_vehicle_read_access(&state.pool, &auth, vehicle_id).await?;

    let days = params.days.unwrap_or(DEFAULT_DAYS).clamp(MIN_DAYS, MAX_DAYS);
    let rows = sqlx::query_as::<_, RawTireHistoryRow>(
        r#"WITH tz AS (
             SELECT COALESCE(
               (SELECT value FROM panda.system_config WHERE key = 'app_timezone'),
               'UTC'
             ) AS name
           )
           SELECT
             (t.ts AT TIME ZONE tz.name)::date AS day,
             MIN(t.tire_fl_psi) FILTER (WHERE t.tire_fl_psi > 5 AND t.tire_fl_psi <= 100) AS fl,
             MIN(t.tire_fr_psi) FILTER (WHERE t.tire_fr_psi > 5 AND t.tire_fr_psi <= 100) AS fr,
             MIN(t.tire_rl_psi) FILTER (WHERE t.tire_rl_psi > 5 AND t.tire_rl_psi <= 100) AS rl,
             MIN(t.tire_rr_psi) FILTER (WHERE t.tire_rr_psi > 5 AND t.tire_rr_psi <= 100) AS rr
           FROM timeseries.telemetry t
           CROSS JOIN tz
           WHERE t.vehicle_id = $1
             AND t.ts >= now() - make_interval(days => $2)
             AND (
               t.tire_fl_psi IS NOT NULL OR t.tire_fr_psi IS NOT NULL
               OR t.tire_rl_psi IS NOT NULL OR t.tire_rr_psi IS NOT NULL
             )
           GROUP BY 1
           ORDER BY 1 ASC"#,
    )
    .bind(vehicle_id)
    .bind(days as i32)
    .fetch_all(&state.pool)
    .await?;

    let points: Vec<TireHistoryDay> = rows
        .into_iter()
        .map(|row| TireHistoryDay {
            day: row.day.format("%Y-%m-%d").to_string(),
            fl: row.fl,
            fr: row.fr,
            rl: row.rl,
            rr: row.rr,
        })
        .collect();
    let summary = summarize_tire_series(&points);

    Ok(Json(TireHistoryResponse {
        vehicle_id,
        days,
        points,
        summary,
    }))
}

fn summarize_single<'a>(values: impl Iterator<Item = Option<f64>> + 'a) -> TireTrend {
    let observed: Vec<f64> = values.flatten().filter(|v| v.is_finite()).collect();
    let observed_days = observed.len();
    let latest_psi = observed.last().copied();
    let delta_psi = if observed_days >= 2 {
        let first = observed.first().copied().unwrap_or(0.0);
        let last = observed.last().copied().unwrap_or(0.0);
        Some(((last - first) * 10.0).round() / 10.0)
    } else {
        None
    };
    let slow_leak = observed_days >= SLOW_LEAK_MIN_DAYS
        && delta_psi.is_some_and(|delta| delta <= SLOW_LEAK_THRESHOLD_PSI);
    TireTrend {
        latest_psi,
        delta_psi,
        observed_days,
        slow_leak,
    }
}

pub(super) fn summarize_tire_series(points: &[TireHistoryDay]) -> TireHistorySummary {
    TireHistorySummary {
        fl: summarize_single(points.iter().map(|p| p.fl)),
        fr: summarize_single(points.iter().map(|p| p.fr)),
        rl: summarize_single(points.iter().map(|p| p.rl)),
        rr: summarize_single(points.iter().map(|p| p.rr)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(d: &str, fl: Option<f64>, fr: Option<f64>, rl: Option<f64>, rr: Option<f64>) -> TireHistoryDay {
        TireHistoryDay {
            day: d.into(),
            fl,
            fr,
            rl,
            rr,
        }
    }

    #[test]
    fn detects_slow_leak_after_three_days() {
        let points = vec![
            day("2026-12-01", Some(48.0), Some(48.0), Some(48.2), Some(48.1)),
            day("2026-12-02", Some(48.1), Some(48.0), Some(47.4), Some(48.0)),
            day("2026-12-03", Some(47.9), Some(47.9), Some(46.4), Some(48.1)),
        ];
        let summary = summarize_tire_series(&points);
        assert!(!summary.fl.slow_leak);
        assert_eq!(summary.fl.delta_psi, Some(-0.1));
        assert!(summary.rl.slow_leak);
        assert_eq!(summary.rl.delta_psi, Some(-1.8));
        assert_eq!(summary.rl.latest_psi, Some(46.4));
    }

    #[test]
    fn ignores_single_drop_with_fewer_than_three_days() {
        let points = vec![
            day("2026-12-01", Some(48.0), None, None, None),
            day("2026-12-02", Some(46.0), None, None, None),
        ];
        let summary = summarize_tire_series(&points);
        assert!(!summary.fl.slow_leak);
        assert_eq!(summary.fl.delta_psi, Some(-2.0));
        assert_eq!(summary.fr.observed_days, 0);
        assert_eq!(summary.fr.latest_psi, None);
        assert_eq!(summary.fr.delta_psi, None);
    }
}
