import { z } from "zod";
import { OrderBroadcastTarget, OrderVehicleRequirement, VehicleCondition } from "@prisma/client";
import { isValidPhoneDigits, normalizePhoneDigits } from "../../shared/phone";

/** رقم زبون: أرقام فقط (يُسمح بـ + والمسافات والشرطات)، بدون أحرف. */
const customerPhoneField = z
  .string()
  .trim()
  .min(3, "رقم الهاتف قصير جدًا")
  .superRefine((val, ctx) => {
    // رفض أي أحرف لاتينية أو عربية حتى لا يُلصق نص الرسالة في خانة الرقم
    if (/[A-Za-z\u0621-\u064A\u0671-\u06D3]/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "رقم الزبون يجب أن يحتوي على أرقام فقط بدون أحرف"
      });
      return;
    }
    const digits = normalizePhoneDigits(val);
    if (!isValidPhoneDigits(digits)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "رقم هاتف غير صالح (8–15 رقمًا)"
      });
    }
  });

export const createOrderDto = z
  .object({
    customerName: z.string().min(2).optional(),
    customerPhone: customerPhoneField.optional(),
    pickupAddress: z.string().min(2),
    dropoffAddress: z.string().min(2),
    amount: z.number().positive().optional(),
    /** تسعير آلي بنفس قاعدة بوت تيليغرام */
    distanceFare: z.boolean().optional(),
    notes: z.string().max(2000).optional(),
    vehicleRequirement: z.nativeEnum(OrderVehicleRequirement).default(OrderVehicleRequirement.ANY),
    vehicleCondition: z.nativeEnum(VehicleCondition).default(VehicleCondition.ANY),
    broadcastTarget: z.nativeEnum(OrderBroadcastTarget).default(OrderBroadcastTarget.ALL),
    pickupLat: z.number().finite().optional(),
    pickupLng: z.number().finite().optional(),
    /** إسناد فوري لسائق معيّن — لا يُبث الطلب لغرفة السائقين */
    assignToDriverId: z.string().min(1).optional()
  })
  .superRefine((data, ctx) => {
    if (
      !data.assignToDriverId &&
      data.broadcastTarget === OrderBroadcastTarget.NEAREST_THREE
    ) {
      if (data.pickupLat === undefined || data.pickupLng === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "pickupLat و pickupLng مطلوبان لإرسال الطلب لأقرب 3 سائقين"
        });
      }
    }
    if (!data.distanceFare && !(data.amount != null && data.amount > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "أدخل تكلفة الطلب أو اختر التسعير الآلي"
      });
    }
    const hasName = data.customerName && data.customerName.length >= 2;
    const hasPhone = data.customerPhone && data.customerPhone.length >= 3;
    if (!hasName && !hasPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "أدخل اسم الزبون أو رقم الهاتف على الأقل"
      });
    }
  });

export type CreateOrderDto = z.infer<typeof createOrderDto>;

export const assignOrderDto = z.object({
  driverId: z.string().min(1, "معرّف السائق مطلوب")
});

export type AssignOrderDto = z.infer<typeof assignOrderDto>;

export const updateCompletedOrderAmountDto = z.object({
  amount: z.number().positive()
});

export type UpdateCompletedOrderAmountDto = z.infer<typeof updateCompletedOrderAmountDto>;

export const updateOrderDetailsDto = z
  .object({
    customerName: z.string().trim().min(2).optional(),
    customerPhone: customerPhoneField.optional(),
    pickupAddress: z.string().trim().min(2).optional(),
    dropoffAddress: z.string().trim().min(2).optional(),
    notes: z.string().trim().max(2000).optional()
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "أدخل حقلًا واحدًا على الأقل للتعديل"
  });

export type UpdateOrderDetailsDto = z.infer<typeof updateOrderDetailsDto>;

export const driverAtCustomerDto = z.object({
  lat: z.number().finite().gte(-90).lte(90),
  lng: z.number().finite().gte(-180).lte(180),
  placeName: z.string().trim().min(2).max(180).optional()
});

export const driverTripPointDto = z
  .object({
    lat: z.number().finite().gte(-90).lte(90).optional(),
    lng: z.number().finite().gte(-180).lte(180).optional(),
    accuracy: z.number().finite().positive().optional(),
    speed: z.number().finite().nonnegative().optional(),
    pathMeters: z.number().finite().nonnegative().max(200_000).optional(),
    pathPoints: z
      .array(
        z.object({
          lat: z.number().finite().gte(-90).lte(90),
          lng: z.number().finite().gte(-180).lte(180),
          at: z.number().finite().optional()
        })
      )
      .max(4_000)
      .optional()
  })
  .refine((data) => (data.lat == null) === (data.lng == null), {
    message: "أرسل خط العرض وخط الطول معًا"
  });

export const cancelOrderDto = z.object({
  reason: z.string().trim().min(2, "سبب الإلغاء مطلوب").max(500, "سبب الإلغاء طويل جدًا").optional()
});

export type CancelOrderDto = z.infer<typeof cancelOrderDto>;
