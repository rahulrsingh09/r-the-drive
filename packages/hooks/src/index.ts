export { api, themeClient, setApiBaseUrl, resolveApiBaseUrl } from './api';
export { authClient, vehicleClient, tripClient, chargingClient, telemetryClient, analyticsClient, systemClient } from './api';
export { queryKeys } from './queryKeys';
export { VEHICLE_CONTROLS_ENABLED, OPTIONAL_EXTERNAL_TRAFFIC_ENABLED } from './outboundPolicy';
export type { ChargingSchedule, ChargingScheduleInput, DepartureSchedule, DepartureScheduleInput, DepartureOccurrence, DepartureComfortSettings, LiveSession, BackfillStatus } from './api';
export { consumeExplicitLogoutIntent, recordExplicitLogoutIntent, useAuth } from './useAuth';
export { useAuthReady } from './useAuthState';
export { useResolvedVehicleSelection } from './useResolvedVehicleSelection';
export { useDashboardChartFavorites, useUpdateDashboardChartFavorite } from './useDashboardChartFavorites';
export {
  useChartManager,
  useEffectiveCharts,
  useChartSources,
  useCreateChart,
  useUpdateChart,
  useCloneChart,
  useDeleteChart,
  useResetChart,
  useSetChartEnabled,
  useSetChartPlacements,
  useAdminUpdateChart,
  useAdminSetChartLock,
  useAdminRestoreChart,
} from './useCharts';
export type { ChartRecordInput, ChartUpdateInput, ChartPlacementUpdate, ChartEnabledUpdate } from './useCharts';
export { CHART_SOURCE_ADAPTERS, useChartDatasets } from './chartSources';
export type { ChartRuntimeContext, ChartSourceAdapter, ChartSourceQueryArgs } from './chartSources';
export { useMe } from './useMe';
export {
	useVehicleStatus,
	useLiveStatusStore,
	useCurrentVehicleStatus,
	notifyVehicleCredentialsRefreshed,
	VEHICLE_CREDENTIALS_REFRESHED_EVENT,
} from './useVehicleStatus';
export { useSocHistory, useRangeHistory, usePhantomDrain, usePhantomDrainPeriods, useIdleDrainEvents, useParkedEnergy, useDegradation, useBatteryHealth, useBatteryMileage } from './useBattery';
export { useStateTimeline } from './useStateTimeline';
export {
	useTrips,
	useTripMapRoutes,
	useTrip,
	useTripDetailData,
	useTripTrack,
	useSpeedProfile,
	useElevationProfile,
	useTripPowerProfile,
	useTripDetailSeries,
	useTirePressureTimeline,
	useTripTags,
	useCreateTripTag,
	useUpdateTripTag,
	useDeleteTripTag,
	useUpdateTripTagAssignments,
} from './useTrips';
export { invalidateChargingData, useChargeSessions, useChargeSession, useSavedPlaces, useUpdateChargeSessionLocation, useUpdateChargeSession, useChargingNetworkPreferences, useUpdateChargingNetworkPreference, useChargeCurve, useChargeCurveAnalysis, useChargingSummary, useChargingChartSeries, useChargingSchedule, useUpdateChargingSchedule, useDepartureSchedules, useCreateDepartureSchedule, useUpdateDepartureSchedule, useDeleteDepartureSchedule, useLiveSession } from './useCharging';
export { useEfficiencySummary, useEfficiencyByMode, useEfficiencyTrend, useEfficiencyVsTemp, useEfficiencyByTag } from './useEfficiency';
export type { TripTagFilters } from './useTrips';
export { useSummaryStats } from './useStats';
export { fetchInsights, insightsQueryKey, useInsights } from './useInsights';
export { useTripGaps, useRecoverTripGap } from './useTripGaps';
export { useMetricCatalog, useMetricValue, useMetricSeries, useMetricBatch } from './useMetrics';
export { useVehicles, useDefaultVehicleId } from './useVehicles';
export { useVehicleHealth, useTireHistory } from './useHealth';
export { useTelemetryLanes } from './useTelemetryLanes';
export { BASEMAP_CONFIG_QUERY_KEY, useBasemapConfig } from './useBasemapConfig';
export type { BasemapConfigPayload } from './useBasemapConfig';
export { useUserPreferences, useUpdateMapStyle } from './useUserPreferences';
export { useDocumentTheme } from './useDocumentTheme';
export { AuthenticatedVehicleArtwork, useVehicleArtwork } from './useVehicleArtwork';
export { getVehicleArtworkFallback, normalizeVehicleArtworkModel, resolveVehicleArtwork, resolveVehicleAngleSet } from './vehicleArtworkFallback';
export type { ResolvedVehicleArtwork, VehicleArtworkFallbackModel, VehicleArtworkUsage, VehicleTurnAngle, VehicleAngleImage } from './vehicleArtworkFallback';
export { carDataHealthKeys, fetchChargeGaps, fetchLifetimeTrips, normalizeChargeGaps, useChargeGaps, useChargeHistoryBackfillStatus, useLifetimeTrips, useRecoverMissedCharges } from './useCarDataHealth';
export {
  chargeBackfillQueryKey,
  useChargeBackfillStatus,
  useRevokeOtherAuthSessions,
  useTriggerChargeBackfill,
} from './useRAccount';
export {
  clearStoredArtwork, isImmutableArtwork, readStoredVehicleImages, storeVehicleImages,
} from './ownerArtworkStore';
