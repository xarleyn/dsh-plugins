import { QA_MAX_ACTIVE_REQUESTS_MAX } from "../../config-resolvers/session.js";
import { FilterField } from "./shared.js";

const SLOT_COUNTS = Array.from(
  { length: QA_MAX_ACTIVE_REQUESTS_MAX },
  (_, index) => String(index + 1),
);

export function QueueSlotsField(props: {
  readonly label: string;
  readonly inheritLabel: string;
  readonly testId: string;
  readonly fieldTestId?: string;
  readonly describedBy?: string;
  readonly value: number | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: number | undefined) => void;
}) {
  return (
    <FilterField label={props.label} testId={props.fieldTestId ?? props.testId}>
      <select
        data-testid={`${props.testId}-select`}
        aria-describedby={props.describedBy}
        value={props.value === undefined ? "inherit" : String(props.value)}
        disabled={props.disabled}
        onChange={(event) => {
          const value = event.currentTarget.value;
          props.onChange(value === "inherit" ? undefined : Number(value));
        }}
      >
        <option value="inherit">{props.inheritLabel}</option>
        <option value="0">Без ограничения</option>
        {SLOT_COUNTS.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </FilterField>
  );
}
