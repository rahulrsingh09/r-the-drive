//! Canonical wire decoding and projection have separate, pure stages.
use super::*;

#[path = "projection_helpers.rs"]
mod projection_helpers;
#[path = "projection_extended.rs"]
mod projection_extended;
pub(super) use projection_extended::protobuf_wire_tags;
use projection_extended::{project_ota_deployment, project_seat_conditioning};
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
    HvacSettings(HvacSettingsStatus),
    SeatConditioning(SeatConditioningStatus),
    OtaDeployment(OtaDeploymentState),
    SessionPowerReading(SessionPower),
    SessionTimeEstimation(ChargingTimeEstimation),
    SessionSocSlider(SocSlider),
    Range(RangeState),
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
            "comfort.cabin.hvac_settings_status" => {
                Self::HvacSettings(HvacSettingsStatus::decode(payload)?)
            }
            "comfort.cabin.seat_conditioning_status" => {
                Self::SeatConditioning(SeatConditioningStatus::decode(payload)?)
            }
            "ota.deployment.state" => Self::OtaDeployment(OtaDeploymentState::decode(payload)?),
            "charging.session.power" => Self::SessionPowerReading(SessionPower::decode(payload)?),
            "charging.session.time_estimation" => {
                Self::SessionTimeEstimation(ChargingTimeEstimation::decode(payload)?)
            }
            "charging.session.soc_slider" => Self::SessionSocSlider(SocSlider::decode(payload)?),
            "dynamics.vehicle.range" => Self::Range(RangeState::decode(payload)?),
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
                } else if value.camp_mode.is_some() || value.factory_mode.is_some() {
                    event.service_mode = Some(false);
                    meaningful = true;
                }
            }
            Self::HvacSettings(value) => {
                if let Some(target_c) = value.target_temperature_c.map(f64::from) {
                    if target_c.is_finite() && (10.0..=40.0).contains(&target_c) {
                        event.driver_temp_c = Some(target_c);
                        meaningful = true;
                    } else if (target_c - 63.5).abs() > 0.25 {
                        notes.push("skipped out-of-range HVAC target temperature".into());
                    }
                }
            }
            Self::SeatConditioning(value) => {
                meaningful |= project_seat_conditioning(value, &mut event, notes);
            }
            Self::OtaDeployment(value) => {
                meaningful |= project_ota_deployment(value, &mut event, notes);
            }
            Self::SessionPowerReading(value) => {
                if let Some(power_kw) = value.power_kw.map(f64::from) {
                    if power_kw.is_finite() && (0.0..=500.0).contains(&power_kw) {
                        event.power_kw = Some(power_kw);
                        meaningful = true;
                    } else {
                        notes.push("skipped invalid session power".into());
                    }
                }
            }
            Self::SessionTimeEstimation(value) => {
                if matches!(value.validity, None | Some(1)) {
                    if let Some(minutes) = value
                        .remaining_minutes
                        .filter(|minutes| (0..=2_880).contains(minutes))
                    {
                        event.time_to_end_of_charge_min = Some(minutes);
                        event.time_to_end_of_charge_min_ts = Some(source_at);
                        meaningful = true;
                    }
                }
            }
            Self::SessionSocSlider(value) => {
                if let Some(limit) = value.soc_limit.filter(|limit| (1..=100).contains(limit)) {
                    event.battery_limit = Some(f64::from(limit));
                    event.battery_limit_ts = Some(source_at);
                    meaningful = true;
                }
            }
            Self::Range(value) => {
                if let Some(km) = value
                    .distance_to_empty_km
                    .filter(|km| (1..=2_000).contains(km))
                {
                    event.distance_to_empty_mi = Some(f64::from(km) * 1000.0 / 1609.344);
                    event.distance_to_empty_mi_ts = Some(source_at);
                    meaningful = true;
                }
            }
        }
        Ok(meaningful.then_some(event))
    }
}
