import { OrderVehicleRequirement, Prisma, VehicleCondition, VehicleKind } from "@prisma/client";

const REQUIREMENT_TO_KIND: Partial<Record<OrderVehicleRequirement, VehicleKind>> = {
  [OrderVehicleRequirement.PUBLIC]: VehicleKind.PUBLIC,
  [OrderVehicleRequirement.PRIVATE]: VehicleKind.PRIVATE,
  [OrderVehicleRequirement.VIP]: VehicleKind.VIP
};

export function driverWhereMatchesOrderVehicle(
  requirement: OrderVehicleRequirement
): Prisma.DriverWhereInput {
  if (requirement === OrderVehicleRequirement.ANY) {
    return {};
  }
  const kind = REQUIREMENT_TO_KIND[requirement];
  return kind ? { vehicleKind: kind } : {};
}

export function driverMatchesOrderVehicle(
  requirement: OrderVehicleRequirement,
  driverVehicleKind: VehicleKind | null
): boolean {
  if (requirement === OrderVehicleRequirement.ANY) return true;
  if (driverVehicleKind == null) return false;
  const expected = REQUIREMENT_TO_KIND[requirement];
  return expected != null && driverVehicleKind === expected;
}

/** طلب بلا حالة محددة يصل لكل السائقين مهما كانت سياراتهم جديدة أو قديمة */
export function orderConditionTargetsAll(
  condition?: VehicleCondition | null
): condition is null | undefined | typeof VehicleCondition.ANY {
  return condition == null || condition === VehicleCondition.ANY;
}

export function driverMatchesOrderAudience(
  order: { vehicleRequirement: OrderVehicleRequirement; vehicleCondition?: VehicleCondition | null },
  driver: { vehicleKind: VehicleKind | null; vehicleCondition?: VehicleCondition | null }
): boolean {
  if (!orderConditionTargetsAll(order.vehicleCondition)) {
    const driverCondition = driver.vehicleCondition === VehicleCondition.OLD ? VehicleCondition.OLD : VehicleCondition.NEW;
    if (order.vehicleCondition !== driverCondition) return false;
  }
  return driverMatchesOrderVehicle(order.vehicleRequirement, driver.vehicleKind);
}

export function driverWhereMatchesOrderAudience(order: {
  vehicleRequirement: OrderVehicleRequirement;
  vehicleCondition?: VehicleCondition | null;
}): Prisma.DriverWhereInput {
  const vehicle = driverWhereMatchesOrderVehicle(order.vehicleRequirement);
  if (orderConditionTargetsAll(order.vehicleCondition)) return vehicle;
  return {
    vehicleCondition: order.vehicleCondition,
    ...vehicle
  };
}
