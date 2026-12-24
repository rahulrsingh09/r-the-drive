import React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Vehicle, VehicleImages } from '@panda/types';
import {
  api,
  AuthenticatedVehicleArtwork,
  queryKeys,
  readStoredVehicleImages,
  resolveVehicleArtwork,
  useAuthReady,
  useVehicleArtwork,
} from '@panda/hooks';
import { useDocumentTheme } from '@panda/ui/hooks';

export interface RVehicleOverheadProps {
  vehicle: Pick<Vehicle, 'id' | 'model' | 'images'>;
  fallback: React.ReactNode;
}

/**
 * Renders the owner's actual top-down Rivian overhead PNG (theme-aware) inside Tires,
 * falling back seamlessly to the generic SVG body outline whenever unavailable.
 */
export function RVehicleOverhead({ vehicle, fallback }: RVehicleOverheadProps) {
  const dark = useDocumentTheme();
  const authReady = useAuthReady();
  const [failed, setFailed] = React.useState(false);
  const stored = React.useMemo(() => readStoredVehicleImages<VehicleImages>(vehicle.id), [vehicle.id]);
  const images = useQuery({
    queryKey: queryKeys.vehicle.images(vehicle.id),
    queryFn: () => api.vehicleImages(vehicle.id),
    enabled: authReady,
    initialData: stored ?? undefined,
    initialDataUpdatedAt: 0,
    staleTime: 10 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const sourceList = images.data ?? vehicle.images;
  const artwork = resolveVehicleArtwork(sourceList, vehicle.model, 'overview');
  const overheadUrl = dark ? (artwork.dark ?? artwork.light) : (artwork.light ?? artwork.dark);
  const loaded = useVehicleArtwork(overheadUrl);

  React.useEffect(() => {
    setFailed(false);
  }, [overheadUrl]);

  if (!overheadUrl || failed || loaded.isError || !loaded.src) {
    return <>{fallback}</>;
  }

  return (
    <AuthenticatedVehicleArtwork
      source={overheadUrl}
      fallbackSource={null}
      className="r-car-overhead-img"
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}
