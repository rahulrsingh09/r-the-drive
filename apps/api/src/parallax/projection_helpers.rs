use super::*;
use crate::models::telemetry::DriveMode;

const FIX_TIME_MAX_LAG_SECONDS: i64 = 10 * 60;
const FIX_TIME_MAX_LEAD_SECONDS: i64 = 30;
const MPS_TO_MPH: f64 = 2.236_936_292;
const MAX_GNSS_SPEED_MPS: f64 = 70.0;

pub(super) fn project_power(
    value: &PowerStateMessage,
    source_at: DateTime<Utc>,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let state = match value.state {
        Some(1) => Some(PowerState::Sleep),
        Some(2) => Some(PowerState::Unknown),
        Some(3) => Some(PowerState::Ready),
        Some(4) => Some(PowerState::Go),
        Some(state @ 5..=7) => {
            notes.push(format!("skipped transitional power state {state}"));
            None
        }
        None | Some(0) => {
            notes.push("skipped unspecified power state".into());
            None
        }
        Some(state) => {
            notes.push(format!("skipped unknown power state {state}"));
            None
        }
    };
    if let Some(state) = state {
        event.power_state = Some(state);
        event.power_state_ts = Some(source_at);
        true
    } else {
        false
    }
}

pub(super) fn project_gnss(
    value: &GnssState,
    source_at: DateTime<Utc>,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let mut meaningful = false;
    let fix_at = match value.fix_time_ms.filter(|ms| *ms > 0) {
        Some(raw) => match gnss_fix_time(raw, source_at).filter(|at| {
            *at <= source_at + chrono::Duration::seconds(FIX_TIME_MAX_LEAD_SECONDS)
                && *at >= source_at - chrono::Duration::seconds(FIX_TIME_MAX_LAG_SECONDS)
        }) {
            Some(at) => at,
            None => {
                notes.push("ignored implausible GNSS fix time".into());
                source_at
            }
        },
        None => source_at,
    };
    match (value.latitude, value.longitude) {
        (Some(latitude), Some(longitude))
            if latitude.is_finite()
                && (-90.0..=90.0).contains(&latitude)
                && longitude.is_finite()
                && (-180.0..=180.0).contains(&longitude) =>
        {
            event.latitude = Some(latitude);
            event.longitude = Some(longitude);
            event.location_ts = Some(fix_at);
            meaningful = true;
            match value.altitude_m {
                Some(altitude)
                    if altitude.is_finite() && (-1_000.0..=20_000.0).contains(&altitude) =>
                {
                    event.altitude_m = Some(altitude);
                }
                Some(_) => notes.push("skipped invalid GNSS altitude".into()),
                None => {}
            }
        }
        (None, None) => {}
        _ => notes.push("skipped invalid or incomplete GNSS position".into()),
    }
    if let Some(speed) = value.speed_mps.map(f64::from) {
        if speed.is_finite() && (0.0..=MAX_GNSS_SPEED_MPS).contains(&speed) {
            event.speed_mph = Some(speed * MPS_TO_MPH);
            event.speed_mph_ts = Some(fix_at);
            meaningful = true;
        } else {
            notes.push("skipped invalid GNSS speed".into());
        }
    }
    if let Some(bearing) = value.bearing_deg.map(f64::from) {
        if bearing.is_finite() && (0.0..=360.0).contains(&bearing) {
            event.heading_deg = Some(bearing % 360.0);
            meaningful = true;
        } else {
            notes.push("skipped invalid GNSS bearing".into());
        }
    }
    meaningful
}

pub(super) fn project_odometer(
    value: &OdometerState,
    source_at: DateTime<Utc>,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    match value.kilometers {
        Some(kilometers) if kilometers <= 2_000_000 => {
            event.odometer_miles = Some(kilometers as f64 * 1000.0 / 1609.344);
            event.odometer_miles_ts = Some(source_at);
            true
        }
        Some(kilometers) => {
            notes.push(format!("skipped invalid odometer {kilometers} km"));
            false
        }
        None => {
            notes.push("skipped odometer frame with no distance".into());
            false
        }
    }
}

pub(super) fn project_drive_mode(
    value: &DriveModeState,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let mode = match value.mode {
        Some(2) => Some(DriveMode::AllPurpose),
        Some(3 | 15) => Some(DriveMode::Snow),
        Some(4) => Some(DriveMode::Rally),
        Some(5) => Some(DriveMode::Drift),
        Some(6 | 8) => Some(DriveMode::Sport),
        Some(9) => Some(DriveMode::Conserve),
        Some(10) => Some(DriveMode::Towing),
        Some(11 | 14) => Some(DriveMode::AllTerrain),
        Some(12) => Some(DriveMode::SoftSand),
        Some(13) => Some(DriveMode::RockCrawl),
        None | Some(0 | 1 | 7) => {
            notes.push("skipped unspecified or transitional drive mode".into());
            None
        }
        Some(other) => {
            notes.push(format!("skipped unknown drive mode {other}"));
            None
        }
    };
    if let Some(mode) = mode {
        event.drive_mode = Some(mode);
        true
    } else {
        false
    }
}

pub(super) fn project_closures(
    value: ClosureStates,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let mut meaningful = false;
    for state in value.states {
        let Some(position) = state.position else {
            notes.push("skipped closure entry with no position".into());
            continue;
        };
        if position == CLOSURE_SENTINEL_POSITION {
            continue;
        }
        let Some(status) = state.state.filter(|status| *status != 0) else {
            continue;
        };
        if position == CLOSURE_CHARGE_PORT_POSITION {
            if (1..=5).contains(&status) {
                event.charge_port_open = Some(matches!(status, 1 | 3));
                meaningful = true;
            } else {
                notes.push(format!("skipped charge port with unexpected state {status}"));
            }
            continue;
        }
        let field = closure_field(event, position);
        if field.is_none() && position != CLOSURE_REAR_GLASS_POSITION {
            notes.push(format!(
                "skipped unmapped closure position {position} with state {status}"
            ));
            continue;
        }
        let closed = match status {
            2 => true,
            1 | 3 | 4 | 5 => false,
            other => {
                notes.push(format!(
                    "skipped closure position {position} with unexpected state {other}"
                ));
                continue;
            }
        };
        if let Some(field) = field {
            *field = Some(closed);
            meaningful = true;
        }
        let transition = match status {
            3 => Some(ClosureTransition::Ajar),
            4 => Some(ClosureTransition::Opening),
            5 => Some(ClosureTransition::Closing),
            _ => None,
        };
        if let (Some(transition), Some(name)) = (transition, closure_field_name(position)) {
            event
                .closure_transitions
                .get_or_insert_with(Default::default)
                .insert(name.to_owned(), transition);
        }
    }
    meaningful
}

pub(super) fn project_locks(
    value: LockStates,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> Result<bool> {
    let mut meaningful = false;
    for state in value.states {
        let Some(position) = state.position else {
            notes.push("skipped lock entry with no position".into());
            continue;
        };
        if lock_field_name(position).is_none() {
            notes.push(format!("skipped unmapped lock position {position}"));
            continue;
        }
        let locked = match state.state {
            Some(1) => true,
            Some(2 | 3) => false,
            other => {
                let reason = other.map_or_else(
                    || "missing state".into(),
                    |s| format!("unexpected state {s}"),
                );
                notes.push(format!("skipped lock position {position} with {reason}"));
                continue;
            }
        };
        meaningful |= set_lock(event, position, locked)?;
    }
    Ok(meaningful)
}

pub(super) fn project_tires(
    value: TireStates,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> Result<bool> {
    let mut meaningful = false;
    for state in value.states {
        let Some(position) = state.position.filter(|p| (1..=4).contains(p)) else {
            notes.push(format!("skipped tire with position {:?}", state.position));
            continue;
        };
        match state.validity.unwrap_or(0) {
            0 => {}
            1 => {
                meaningful |= set_tire(event, position, None, None, false)?;
                continue;
            }
            other => {
                notes.push(format!("skipped tire {position} with validity {other}"));
                continue;
            }
        }
        let pressure_bar = state
            .pressure_bar
            .filter(|bar| bar.is_finite() && (0.0..=10.0).contains(bar));
        if pressure_bar.is_none() && state.pressure_bar.is_some() {
            notes.push(format!("skipped tire {position} invalid pressure"));
        }
        let status = match state.status {
            None | Some(0) => None,
            Some(raw) => {
                let label = tire_status_label(raw);
                if label.is_none() {
                    notes.push(format!("skipped tire {position} status {raw}"));
                }
                label
            }
        };
        if pressure_bar.is_none() && status.is_none() {
            continue;
        }
        meaningful |= set_tire(event, position, pressure_bar, status, true)?;
    }
    Ok(meaningful)
}

pub(super) fn project_preconditioning(
    value: &PreconditioningState,
    empty_payload: bool,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let mut meaningful = false;
    let status = match value.status {
        Some(0) => Some("off"),
        Some(1) => Some("initiate"),
        Some(2) => Some("active"),
        Some(3) => Some("active_warning"),
        Some(4) => Some("complete_maintain"),
        Some(5) => Some("timeout_temp_not_achieved"),
        Some(6) => Some("error_soc_low"),
        Some(7) => Some("error_system_fault"),
        Some(8) => Some("unavailable"),
        Some(9) => Some("timeout_complete"),
        None if empty_payload => Some("off"),
        Some(other) => {
            notes.push(format!("skipped unknown preconditioning status {other}"));
            None
        }
        None => {
            notes.push("skipped preconditioning frame with missing status".into());
            None
        }
    };
    if let Some(status) = status {
        event.cabin_precon_status = Some(status.into());
        meaningful = true;
    }
    let kind = match value.kind {
        None | Some(0) => None,
        Some(1) => Some("user_selected"),
        Some(2) => Some("screen_protection"),
        Some(3) => Some("scheduled"),
        Some(4) => Some("auto_cabin_ventilation"),
        Some(other) => {
            notes.push(format!("skipped unknown preconditioning type {other}"));
            None
        }
    };
    if let Some(kind) = kind {
        event.cabin_precon_type = Some(kind.into());
        meaningful = true;
    }
    meaningful
}
