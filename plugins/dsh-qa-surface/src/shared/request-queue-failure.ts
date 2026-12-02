export const QA_QUEUE_UNLOADED = "QA_QUEUE_UNLOADED";
export const QA_QUEUE_UNAVAILABLE = "QA_QUEUE_UNAVAILABLE";

export function isQueueAdmissionFailure(code: unknown): boolean {
  return code === QA_QUEUE_UNLOADED || code === QA_QUEUE_UNAVAILABLE;
}
