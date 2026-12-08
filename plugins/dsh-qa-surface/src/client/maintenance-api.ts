import type { QaMaintenanceAdminApi, QaMaintenanceFeed } from "./types.js";

export interface QaMaintenanceRemote {
  maintenanceNotices: QaMaintenanceFeed;
  adminMaintenanceWindows: QaMaintenanceAdminApi["list"];
  adminMaintenanceSave: QaMaintenanceAdminApi["save"];
  adminMaintenanceCancel: QaMaintenanceAdminApi["cancel"];
}

export function createQaMaintenanceApi(remote: QaMaintenanceRemote): {
  readonly notices: QaMaintenanceFeed;
  readonly admin: QaMaintenanceAdminApi;
} {
  return {
    notices: (token, signal) => remote.maintenanceNotices(token, signal),
    admin: {
      list: (token, signal) => remote.adminMaintenanceWindows(token, signal),
      save: (token, id, revision, input) =>
        remote.adminMaintenanceSave(token, id, revision, input),
      cancel: (token, id, revision) =>
        remote.adminMaintenanceCancel(token, id, revision),
    },
  };
}
