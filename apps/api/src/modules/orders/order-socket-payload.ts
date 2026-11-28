import type { OrderBroadcastTarget, OrderSource, OrderStatus, OrderVehicleRequirement, Prisma, VehicleCondition } from "@prisma/client";

const toNum = (d: Prisma.Decimal | number) => Number(d);

function resolveCoordinatorName(order: {
  coordinatorName?: string | null;
  coordinator?: { user?: { fullName?: string | null } | null } | null;
}): string {
  return order.coordinatorName?.trim() || order.coordinator?.user?.fullName?.trim() || "—";
}

export function orderToSocketPayload(order: {
  id: string;
  coordinatorId: string;
  coordinatorName?: string | null;
  coordinator?: { user?: { fullName?: string | null } | null } | null;
  driverId: string | null;
  customerName: string;
  customerPhone: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  amount: Prisma.Decimal;
  status: OrderStatus;
  broadcastTarget: OrderBroadcastTarget;
  vehicleRequirement: OrderVehicleRequirement;
  vehicleCondition?: VehicleCondition | null;
  source?: OrderSource;
  distanceFare?: boolean;
  tripDistanceMeters?: number | null;
  driversNotifiedAt?: Date | null;
  notes: string | null;
  createdAt: Date;
  driverName?: string | null;
  driver?: { user?: { fullName?: string | null } | null } | null;
}) {
  const driverName =
    order.driverName?.trim() || order.driver?.user?.fullName?.trim() || null;
  return {
    orderId: order.id,
    coordinatorId: order.coordinatorId,
    coordinatorName: resolveCoordinatorName(order),
    driverId: order.driverId,
    driverName,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    pickupAddress: order.pickupAddress,
    dropoffAddress: order.dropoffAddress,
    pickupLat: order.pickupLat,
    pickupLng: order.pickupLng,
    amount: toNum(order.amount),
    status: order.status,
    broadcastTarget: order.broadcastTarget,
    vehicleRequirement: order.vehicleRequirement,
    vehicleCondition: order.vehicleCondition ?? "ANY",
    source: order.source,
    distanceFare: order.distanceFare === true,
    tripDistanceMeters:
      order.tripDistanceMeters != null && Number.isFinite(order.tripDistanceMeters)
        ? order.tripDistanceMeters
        : null,
    driversNotifiedAt: order.driversNotifiedAt?.toISOString() ?? null,
    notes: order.notes,
    createdAt: order.createdAt.toISOString()
  };
}
