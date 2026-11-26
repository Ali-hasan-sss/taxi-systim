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

export function driverMatchesOrderAudience(
  order: { vehicleRequirement: OrderVehicleRequirement; vehicleCondition?: VehicleCondition | null },
  driver: { vehicleKind: VehicleKind | null; vehicleCondition?: VehicleCondition | null }
): boolean {
  const orderCondition = order.vehicleCondition ?? VehicleCondition.NEW;
  const driverCondition = driver.vehicleCondition ?? VehicleCondition.NEW;
  if (orderCondition !== driverCondition) return false;
  return driverMatchesOrderVehicle(order.vehicleRequirement, driver.vehicleKind);
}

export function driverWhereMatchesOrderAudience(order: {
  vehicleRequirement: OrderVehicleRequirement;
  vehicleCondition?: VehicleCondition | null;
}): Prisma.DriverWhereInput {
  return {
    vehicleCondition: order.vehicleCondition ?? VehicleCondition.NEW,
    ...driverWhereMatchesOrderVehicle(order.vehicleRequirement)
  };
}
