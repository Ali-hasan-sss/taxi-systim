"use client";

import { PREPAID_TOPUP_METHOD_OPTIONS, type PrepaidTopupMethod } from "../lib/prepaid-topup-method";

export function TopupPaymentMethodField({
  value,
  onChange,
  name = "topup-payment-method"
}: {
  value: PrepaidTopupMethod | "";
  onChange: (value: PrepaidTopupMethod) => void;
  name?: string;
}) {
  return (
    <fieldset className="topup-payment-method">
      <legend>طريقة الدفع</legend>
      <div className="topup-payment-method__options" role="radiogroup" aria-label="طريقة الدفع">
        {PREPAID_TOPUP_METHOD_OPTIONS.map((option) => (
          <label
            key={option.id}
            className={`topup-payment-method__option${value === option.id ? " topup-payment-method__option--active" : ""}`}
          >
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              required
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
