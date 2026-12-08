//! Canonical wire decoding and projection have separate, pure stages.
use super::*;

#[path = "projection_helpers.rs"]
mod projection_helpers;
use projection_helpers::{
    project_closures, project_drive_mode, project_gnss, project_locks, project_odometer,
    project_power, project_preconditioning, project_tires,
};

pub(super) enum CanonicalReading {
    Power(PowerStateMessage),
    Gnss(GnssState),
    Odometer(OdometerState),
    Gear(GearState),
    DriveMode(DriveModeState),
    Closures(ClosureStates),
    Locks(LockStates),
    Tires(TireStates),
    Temperatures(CabinTemperatures),
    Preconditioning(PreconditioningState),
    Defrost(DefrostState),
    LowVoltageBattery(LowVoltageBatteryState),
    HvBattery(HvBatteryState),
    BrakeFluid(BrakeFluidLevel),
    WiperFluid(WiperFluidLevel),
    Alarm(AlarmState),
    VideoMonitoring(VideoMonitoringState),
    PetMode(PetModeStatus),
    UserModes(UserModesState),
}

impl CanonicalReading {
    pub fn decode(topic: &str, payload: &[u8]) -> Result<Option<Self>> {
        Ok(Some(match topic {
            "vehicle.power.state" => Self::Power(PowerStateMessage::decode(payload)?),
            "dynamics.vehicle.gnss" => Self::Gnss(GnssState::decode(payload)?),
            "dynamics.vehicle.odometer" => Self::Odometer(OdometerState::decode(payload)?),
            "dynamics.vehicle.gear" => Self::Gear(GearState::decode(payload)?),
            "dynamics.vehicle.drive_mode" => Self::DriveMode(DriveModeState::decode(payload)?),
            "body.closures.states" => Self::Closures(ClosureStates::decode(payload)?),
            "body.locks.states" => Self::Locks(LockStates::decode(payload)?),
            "dynamics.tires.state" => Self::Tires(TireStates::decode(payload)?),
            "comfort.cabin.cabin_temperatures" => {
                Self::Temperatures(CabinTemperatures::decode(payload)?)
            }
            "comfort.cabin.cabin_preconditioning_status" => {
                Self::Preconditioning(PreconditioningState::decode(payload)?)
            }
            "comfort.cabin.defrost_defog_status" => Self::Defrost(DefrostState::decode(payload)?),
            "energy.low_voltage.battery_state" => {
                Self::LowVoltageBattery(LowVoltageBatteryState::decode(payload)?)
            }
            "energy.high_voltage.battery_state" => Self::HvBattery(HvBatteryState::decode(payload)?),
            "dynamics.brakes.fluid_level" => Self::BrakeFluid(BrakeFluidLevel::decode(payload)?),
            "body.wipers.fluid_level" => Self::WiperFluid(WiperFluidLevel::decode(payload)?),
            "security.alarm.state" => Self::Alarm(AlarmState::decode(payload)?),
            "security.video_monitoring.state" => {
                Self::VideoMonitoring(VideoMonitoringState::decode(payload)?)
            }
            "comfort.cabin.pet_mode_status" => Self::PetMode(PetModeStatus::decode(payload)?),
            "comfort.user_modes.state" => Self::UserModes(UserModesState::decode(payload)?),
            _ => return Ok(None),
        }))
    }

    pub fn project(
        self,
        empty_payload: bool,
        source_at: DateTime<Utc>,
        vehicle_id: Uuid,
        notes: &mut Vec<String>,
    ) -> Result<Option<TelemetryEvent>> {
        let mut event = TelemetryEvent::empty(vehicle_id, source_at);
        let mut meaningful = false;
        match self {
            Self::Power(value) => {
                meaningful |= project_power(&value, source_at, &mut event, notes);
            }
            Self::Gnss(value) => {
                meaningful |= project_gnss(&value, source_at, &mut event, notes);
            }
            Self::Odometer(value) => {
                meaningful |= project_odometer(&value, source_at, &mut event, notes);
            }
            Self::Gear(value) => match value.gear {
                Some(1) => {
                    event.gear_status = Some("park".into());
                    meaningful = true;
                }
                Some(2) => {
                    event.gear_status = Some("reverse".into());
                    meaningful = true;
                }
                Some(3) => {
                    event.gear_status = Some("neutral".into());
                    meaningful = true;
                }
                Some(4) => {
                    event.gear_status = Some("drive".into());
                    meaningful = true;
                }
                None | Some(0) => notes.push("skipped undefined gear".into()),
                Some(other) => notes.push(format!("skipped unknown gear {other}")),
            },
            Self::DriveMode(value) => {
                meaningful |= project_drive_mode(&value, &mut event, notes);
            }
            Self::Closures(value) => {
                meaningful |= project_closures(value, &mut event, notes);
            }
            Self::Locks(value) => {
                meaningful |= project_locks(value, &mut event, notes)?;
            }
            Self::Tires(value) => {
                meaningful |= project_tires(value, &mut event, notes)?;
            }
            Self::Temperatures(value) => {
                for (name, reading, field) in [
                    ("cabin", value.cabin_c, &mut event.cabin_temp_c),
                    ("driver", value.driver_c, &mut event.driver_temp_c),
                    ("outside", value.outside_c, &mut event.outside_temp_c),
                ] {
                    let Some(reading) = reading else { continue };
                    match valid_temperature(f64::from(reading)) {
                        Some(celsius) => {
                            *field = Some(celsius);
                            meaningful = true;
                        }
                        None => notes.push(format!("skipped invalid {name} temperature")),
                    }
                }
            }
            Self::Preconditioning(value) => {
                meaningful |= project_preconditioning(&value, empty_payload, &mut event, notes);
            }
            Self::Defrost(value) => match value.status.unwrap_or(0) {
                0 => notes.push("skipped unspecified defrost status".into()),
                1 | 4 => {
                    event.defrost_active = Some(false);
                    meaningful = true;
                }
                2 | 3 => {
                    event.defrost_active = Some(true);
                    meaningful = true;
                }
                other => notes.push(format!("skipped unknown defrost status {other}")),
            },
            Self::LowVoltageBattery(value) => match value.health {
                Some(1) => {
                    event.twelve_volt_health = Some("normal".into());
                    meaningful = true;
                }
                Some(2) => {
                    event.twelve_volt_health = Some("low".into());
                    meaningful = true;
                }
                None | Some(0) => notes.push("skipped unspecified 12V battery health".into()),
                Some(other) => notes.push(format!("skipped unknown 12V battery health {other}")),
            },
            Self::HvBattery(value) => {
                let detected = value.thermal_event.as_ref().is_some_and(|thermal| {
                    thermal.thermal_event == Some(true) || thermal.propagation == Some(true)
                });
                if detected {
                    event.hv_thermal_event = Some("detected".into());
                    meaningful = true;
                } else if value.charge_state.is_some() || value.thermal_event.is_some() {
                    event.hv_thermal_event = Some("none".into());
                    meaningful = true;
                }
            }
            Self::BrakeFluid(value) => match value.fluid_low {
                Some(1) => {
                    event.brake_fluid_low = Some(false);
                    meaningful = true;
                }
                Some(2) => {
                    event.brake_fluid_low = Some(true);
                    meaningful = true;
                }
                None | Some(0) => notes.push("skipped unspecified brake fluid status".into()),
                Some(other) => notes.push(format!("skipped unknown brake fluid status {other}")),
            },
            Self::WiperFluid(value) => match value.state {
                Some(1) => {
                    event.wiper_fluid_low = Some(false);
                    meaningful = true;
                }
                Some(2 | 3) => {
                    event.wiper_fluid_low = Some(true);
                    meaningful = true;
                }
                None | Some(0) => notes.push("skipped unspecified wiper fluid status".into()),
                Some(other) => notes.push(format!("skipped unknown wiper fluid status {other}")),
            },
            Self::Alarm(value) => match value.sound_alarm {
                Some(1) => {
                    event.alarm_active = Some(false);
                    meaningful = true;
                }
                Some(2) => {
                    event.alarm_active = Some(true);
                    meaningful = true;
                }
                None | Some(0 | 3) => notes.push("skipped unspecified alarm state".into()),
                Some(other) => notes.push(format!("skipped unknown alarm state {other}")),
            },
            Self::VideoMonitoring(value) => match value.status {
                Some(1) => {
                    event.gear_guard_video_status = Some("disabled".into());
                    meaningful = true;
                }
                Some(2) => {
                    event.gear_guard_video_status = Some("enabled".into());
                    meaningful = true;
                }
                Some(3) => {
                    event.gear_guard_video_status = Some("active".into());
                    meaningful = true;
                }
                Some(4) => {
                    event.gear_guard_video_status = Some("faulted".into());
                    meaningful = true;
                }
                None | Some(0) => {
                    notes.push("skipped unspecified Gear Guard video status".into());
                }
                Some(other) => {
                    notes.push(format!("skipped unknown Gear Guard video status {other}"));
                }
            },
            Self::PetMode(value) => {
                if !empty_payload {
                    match value.status {
                        Some(1) => {
                            event.pet_mode_active = Some(true);
                            meaningful = true;
                        }
                        Some(0 | 2 | 3) => {
                            event.pet_mode_active = Some(false);
                            meaningful = true;
                        }
                        Some(other) => notes.push(format!("skipped unknown pet mode status {other}")),
                        None => {}
                    }
                    match value.temperature_status {
                        Some(0) => {
                            event.pet_mode_temp_ok = Some(true);
                            meaningful = true;
                        }
                        Some(1..=3) => {
                            event.pet_mode_temp_ok = Some(false);
                            meaningful = true;
                        }
                        Some(other) => {
                            notes.push(format!("skipped unknown pet mode temp status {other}"));
                        }
                        None => {}
                    }
                }
            }
            Self::UserModes(value) => {
                if let Some(in_service) = value.in_service {
                    event.service_mode = Some(in_service);
                    meaningful = true;
                }
            }
        }
        Ok(meaningful.then_some(event))
    }
}
