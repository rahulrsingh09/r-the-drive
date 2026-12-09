//! A bounded handoff never becomes a prerequisite for companion storage.
use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) fn project_and_forward(
    topic: &str,
    payload: &[u8],
    received_at: DateTime<Utc>,
    source_at: DateTime<Utc>,
    vehicle_id: Uuid,
    sender: Option<&mpsc::Sender<(String, TelemetryEvent)>>,
    report: &mut EnvelopeReport,
    capturing: bool,
) -> Result<Option<EnvelopeOutcome>> {
    if !is_canonical_telemetry_topic(topic) {
        return Ok(None);
    }
    report.forward_outcome = ForwardOutcome::NotEvaluated;
    let event = decode_vehicle_telemetry_with_notes(
        topic,
        payload,
        source_at,
        vehicle_id,
        &mut report.notes,
    )
    .map_err(|error| anyhow::anyhow!("typed Parallax decoder rejected topic {topic}: {error}"))?;
    let Some(event) = event else {
        report.forward_outcome = ForwardOutcome::NoCanonicalData;
        return Ok(Some(if report.notes.is_empty() {
            EnvelopeOutcome::Empty
        } else {
            EnvelopeOutcome::Ignored
        }));
    };
    if capturing {
        report.decoded = Some(ingestion_capture::present_fields(&event));
    }
    report.forward_outcome = deliver(topic, event, received_at, sender);
    Ok(Some(EnvelopeOutcome::Decoded))
}

fn is_snapshot_tolerant_topic(topic: &str) -> bool {
    matches!(
        topic,
        "energy.low_voltage.battery_state"
            | "energy.high_voltage.battery_state"
            | "dynamics.brakes.fluid_level"
            | "body.wipers.fluid_level"
            | "security.alarm.state"
            | "security.video_monitoring.state"
            | "body.closures.states"
            | "body.locks.states"
            | "dynamics.tires.state"
            | "comfort.cabin.cabin_temperatures"
            | "comfort.cabin.hvac_settings_status"
            | "comfort.cabin.seat_conditioning_status"
            | "comfort.cabin.cabin_preconditioning_status"
            | "comfort.cabin.defrost_defog_status"
            | "comfort.cabin.pet_mode_status"
            | "comfort.user_modes.state"
            | "dynamics.vehicle.drive_mode"
            | "dynamics.vehicle.range"
            | "charging.session.soc_slider"
            | "ota.deployment.state"
    )
}

fn deliver(
    topic: &str,
    mut event: TelemetryEvent,
    received_at: DateTime<Utc>,
    sender: Option<&mpsc::Sender<(String, TelemetryEvent)>>,
) -> ForwardOutcome {
    if event.ts > received_at + chrono::Duration::seconds(30) {
        return ForwardOutcome::Stale;
    }
    if event.ts < received_at - chrono::Duration::minutes(5) {
        if !is_snapshot_tolerant_topic(topic) {
            return ForwardOutcome::Stale;
        }
        // Snapshot frames from infrequent health/comfort RVMs carry the vehicle's
        // last-changed timestamp; stamp arrival time so current state still updates.
        event.ts = received_at;
    }
    let Some(sender) = sender else {
        return ForwardOutcome::NotAttached;
    };
    let vehicle_id = event.vehicle_id;
    let error = match sender.try_send((topic.to_owned(), event)) {
        Ok(()) => return ForwardOutcome::Enqueued,
        Err(error) => error,
    };
    let (reason, outcome) = match error {
        mpsc::error::TrySendError::Full(_) => ("full", ForwardOutcome::Full),
        mpsc::error::TrySendError::Closed(_) => ("closed", ForwardOutcome::Closed),
    };
    let count = TELEMETRY_FORWARD_DROP_LOG_COUNT.fetch_add(1, Ordering::Relaxed) + 1;
    tracing::debug!(vehicle_id=%vehicle_id, source=%topic, reason, "validated Parallax telemetry could not reach canonical worker");
    if count == 1 || count.is_power_of_two() {
        tracing::warn!(vehicle_id=%vehicle_id, source=%topic, reason, sampled_drop_count=count,
            "validated Parallax telemetry could not reach canonical worker");
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_tolerant_topics_bypass_stale_age_while_motion_topics_stay_strict() {
        let vehicle_id = Uuid::new_v4();
        let received_at = DateTime::parse_from_rfc3339("2026-12-09T03:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let stale_motion_at = received_at - chrono::Duration::seconds(301);
        for topic in [
            "vehicle.power.state",
            "dynamics.vehicle.gnss",
            "dynamics.vehicle.odometer",
            "dynamics.vehicle.gear",
            "charging.session.power",
            "charging.session.time_estimation",
        ] {
            let (tx, mut rx) = mpsc::channel(1);
            let mut event = TelemetryEvent::empty(vehicle_id, stale_motion_at);
            event.power_state = Some(PowerState::Ready);
            assert_eq!(
                deliver(topic, event, received_at, Some(&tx)),
                ForwardOutcome::Stale,
                "{topic} must stay strict on stale source_at"
            );
            assert!(rx.try_recv().is_err());
        }

        let old_snapshot_at = received_at - chrono::Duration::hours(48);
        for topic in [
            "energy.low_voltage.battery_state",
            "dynamics.brakes.fluid_level",
            "body.wipers.fluid_level",
            "security.alarm.state",
            "comfort.cabin.hvac_settings_status",
            "comfort.cabin.seat_conditioning_status",
            "comfort.user_modes.state",
            "charging.session.soc_slider",
        ] {
            let (tx, mut rx) = mpsc::channel(1);
            let mut event = TelemetryEvent::empty(vehicle_id, old_snapshot_at);
            if topic == "charging.session.soc_slider" {
                event.battery_limit = Some(70.0);
                event.battery_limit_ts = Some(old_snapshot_at);
            }
            assert_eq!(
                deliver(topic, event, received_at, Some(&tx)),
                ForwardOutcome::Enqueued,
                "{topic} should accept old snapshot"
            );
            let (sent_topic, sent_event) = rx.try_recv().expect("event enqueued");
            assert_eq!(sent_topic, topic);
            assert_eq!(sent_event.ts, received_at);
            if topic == "charging.session.soc_slider" {
                assert_eq!(sent_event.battery_limit_ts, Some(old_snapshot_at));
            }
        }

        let future_at = received_at + chrono::Duration::seconds(31);
        let (tx, mut rx) = mpsc::channel(1);
        assert_eq!(
            deliver(
                "energy.low_voltage.battery_state",
                TelemetryEvent::empty(vehicle_id, future_at),
                received_at,
                Some(&tx),
            ),
            ForwardOutcome::Stale
        );
        assert!(rx.try_recv().is_err());
    }
}
