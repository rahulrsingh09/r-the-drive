/** Shared React Query keys. Keep public keys stable; version segments document intentional cache breaks. */
export const queryKeys = {
  me: { all: ['me'] as const },
  auth: { setup: ['auth-setup'] as const, invitation: (token: string) => ['account-invitation', token] as const, config: ['auth-config'] as const, identities: ['auth-identities'] as const, authenticationSettings: ['authentication-settings'] as const },
  vehicles: {
    all: ['vehicles'] as const,
    status: (vehicleId: string | null) => ['vehicles', 'status', vehicleId] as const,
    tripGaps: (vehicleId: string | null) => ['vehicles', 'trip-gaps', vehicleId] as const,
    stateTimeline: (vehicleId: string | null, from: string | null, to: string | null, limit: number) =>
      ['battery', 'state-timeline', vehicleId, from, to, limit] as const,
    parkedEnergy: (vehicleId: string | null, from: string | null, to: string | null) =>
      ['battery', 'parked-energy', vehicleId, from, to] as const,
  },
  vehicle: {
    health: (vehicleId: string | null) => ['vehicles', 'health', vehicleId] as const,
    tireHistory: (vehicleId: string | null, days = 14) => ['vehicles', 'tire-history', vehicleId, days] as const,
    images: (vehicleId: string | null) => ['vehicles', 'images', vehicleId] as const,
    tripGaps: (vehicleId: string | null) => ['vehicles', 'trip-gaps', vehicleId] as const,
  },
  apiKeys: { all: ['api-keys'] as const },
  apiCatalog: { all: ['api-catalog'] as const },
  vehicleMembers: {
    byVehicle: (vehicleId: string | null) => ['vehicle-members', vehicleId] as const,
  },
  vehicleInvites: {
    byVehicle: (vehicleId: string | null) => ['vehicle-invites', vehicleId] as const,
  },
  unitPreferences: { current: ['unit-preferences'] as const },
  themePreferences: {
    all: ['theme-preferences', 'v2'] as const,
    forUser: (userId: string) => ['theme-preferences', 'v2', userId] as const,
  },
  themes: {
    all: ['themes'] as const,
    catalog: (userId: string) => ['themes', userId, 'catalog'] as const,
    resource: (userId: string, themeId: string) => ['themes', userId, 'resource', themeId] as const,
  },
  appTimezone: { current: ['app-timezone'] as const },
  appVersion: { current: ['app-version'] as const },
  updateCheck: { current: ['update-check-settings'] as const },
  externalConnections: { all: ['external', 'connections'] as const },
  backups: {
    all: ['backup-overview'] as const,
    overview: (page?: number, perPage?: number) => ['backup-overview', page, perPage] as const,
  },
  trips: {
    list: (vehicleId: string | null, from: string | null, to: string | null, lifetime: boolean, page: number, perPage: number, search: string) =>
      ['trips', 'list', 'v2', vehicleId, from, to, lifetime, page, perPage, search] as const,
    detail: (tripId: string | null, vehicleId: string | null) => ['trips', 'detail', tripId, vehicleId] as const,
    detailData: (tripId: string | null, vehicleId: string | null) => ['trips', 'detail-data', 'v1', tripId, vehicleId] as const,
  },
  charging: {
    detail: (sessionId: string | null, vehicleId: string | null) => ['charging', 'detail', sessionId, vehicleId] as const,
  },
} as const;
