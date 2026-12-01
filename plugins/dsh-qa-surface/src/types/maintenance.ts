export interface QaMaintenanceInput {
  readonly startsAt: number;
  readonly endsAt: number;
  readonly reason: string;
}

export interface QaMaintenanceNotice extends QaMaintenanceInput {
  readonly id: string;
}

export interface QaMaintenanceWindow extends QaMaintenanceNotice {
  readonly revision: number;
  readonly cancelledAt: number | null;
}

export const QA_MAINTENANCE_REASON_LIMIT = 4_000;
