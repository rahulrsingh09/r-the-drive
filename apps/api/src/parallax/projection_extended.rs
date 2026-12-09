use super::*;

pub(super) fn project_seat_conditioning(
    value: SeatConditioningStatus,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let mut meaningful = false;
    for surface in value.surfaces {
        let Some(id) = surface.id else {
            notes.push("skipped seat conditioning entry with missing id".into());
            continue;
        };
        let Some(kind) = surface.kind else {
            notes.push(format!("skipped seat conditioning {id} with missing type"));
            continue;
        };
        let level = match surface.level {
            None | Some(0) => 0,
            Some(level @ 1..=3) => level,
            Some(other) => {
                notes.push(format!(
                    "skipped seat conditioning {id}/{kind} with unexpected level {other}"
                ));
                continue;
            }
        };
        match (id, kind) {
            (1, 1) => {
                event.steering_wheel_heat = Some(level);
                meaningful = true;
            }
            (5, 1) => {
                event.seat_fl_heat = Some(level);
                meaningful = true;
            }
            (5, 2) => {
                event.seat_fl_vent = Some(level);
                meaningful = true;
            }
            (7, 1) => {
                event.seat_fr_heat = Some(level);
                meaningful = true;
            }
            (7, 2) => {
                event.seat_fr_vent = Some(level);
                meaningful = true;
            }
            (8, 1) => {
                event.seat_rl_heat = Some(level);
                meaningful = true;
            }
            (10, 1) => {
                event.seat_rr_heat = Some(level);
                meaningful = true;
            }
            (2..=4 | 6 | 9 | 11..=14, 1..=2) => {}
            _ => notes.push(format!("skipped unmapped seat surface {id} kind {kind}")),
        }
    }
    meaningful
}

pub(super) fn project_ota_deployment(
    value: OtaDeploymentState,
    event: &mut TelemetryEvent,
    notes: &mut Vec<String>,
) -> bool {
    let Some(firmware) = value
        .deployments
        .into_iter()
        .find(|deployment| deployment.software_category == Some(1))
    else {
        return false;
    };
    let mut meaningful = false;
    if let Some(current) = firmware
        .version
        .and_then(|version| version.version_string)
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
    {
        event.ota_current_version = Some(current);
        meaningful = true;
    }
    if let Some(wrapper) = firmware.progress_wrapper {
        let has_deployment = wrapper
            .deployment_id
            .as_deref()
            .is_some_and(|id| !id.trim().is_empty());
        if has_deployment {
            if let Some(target) = wrapper
                .target_version
                .and_then(|version| version.version_string)
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
            {
                event.ota_available_version = Some(target);
                meaningful = true;
            }
        }
        if let Some(progress) = wrapper.progress {
            let phase = match progress.phase {
                None | Some(0) => None,
                Some(1) => Some("Idle"),
                Some(2) => Some("Ready_To_Download"),
                Some(3) => Some("Fault"),
                Some(4) => Some("Connection_Lost"),
                Some(5) => Some("Install_Countdown"),
                Some(6) => Some("Preparing"),
                Some(7) => Some("Downloading"),
                Some(8) => Some("Ready_To_Install"),
                Some(9) => Some("Scheduled_To_Install"),
                Some(10) => Some("Awaiting_Install"),
                Some(11) => Some("Installing"),
                Some(12) => Some("Install_Success"),
                Some(13) => Some("Download_Failed"),
                Some(14) => Some("Install_Failed"),
                Some(other) => {
                    notes.push(format!("skipped unknown OTA phase {other}"));
                    None
                }
            };
            if let Some(phase) = phase {
                event.ota_status = Some(phase.into());
                meaningful = true;
            }
            let current_status = match progress.current_status {
                None | Some(0) => None,
                Some(1) => Some("Install_Success"),
                Some(2) => Some("Install_Failed"),
                Some(3) => Some("Install_Unable_To_Start"),
                Some(other) => {
                    notes.push(format!("skipped unknown OTA current_status {other}"));
                    None
                }
            };
            if let Some(status) = current_status {
                event.ota_current_status = Some(status.into());
                meaningful = true;
            }
        }
    }
    meaningful
}

/// Returns top-level protobuf tag:wire-type pairs without reading any field values.
pub(crate) fn protobuf_wire_tags(payload: &[u8]) -> String {
    use prost::bytes::Buf;
    use prost::encoding::{decode_key, skip_field, DecodeContext, WireType};

    if payload.is_empty() {
        return "empty".into();
    }
    let mut cursor = payload;
    let mut tags = Vec::new();
    while cursor.has_remaining() && tags.len() < 12 {
        match decode_key(&mut cursor) {
            Ok((tag, wire)) => {
                let kind = match wire {
                    WireType::Varint => "varint",
                    WireType::SixtyFourBit => "fixed64",
                    WireType::LengthDelimited => "bytes",
                    WireType::StartGroup => "sgroup",
                    WireType::EndGroup => "egroup",
                    WireType::ThirtyTwoBit => "fixed32",
                };
                tags.push(format!("{tag}:{kind}"));
                if skip_field(wire, tag, &mut cursor, DecodeContext::default()).is_err() {
                    tags.push("err:skip".into());
                    break;
                }
            }
            Err(_) => {
                tags.push("err:key".into());
                break;
            }
        }
    }
    if cursor.has_remaining() {
        tags.push("more".into());
    }
    tags.join(",")
}
