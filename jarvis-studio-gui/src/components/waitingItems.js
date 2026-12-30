import { taskDisplayState } from "../hooks/workflowTasks";

/**
 * Derive honest, actionable "Waiting for you" items purely from existing live
 * approval prompts and durable task/workflow records. Never invents pending
 * actions and never marks an unrecoverable task as resumable.
 */
export function buildWaitingItems({
  phoneApproval = null,
  permissionRequest = null,
  clarifyRequest = null,
  pcPasskeyRequest = null,
  tasks = [],
} = {}) {
  const items = [];

  if (phoneApproval) {
    const title = phoneApproval.action || phoneApproval.goal || "Phone action needs approval";
    items.push({
      id: `phone-approval:${phoneApproval.id || "active"}`,
      kind: "approval",
      badge: phoneApproval.risk || "Approval",
      title,
      detail:
        phoneApproval.reason ||
        phoneApproval.target ||
        "Review and allow or deny before ASTRA continues.",
      actionLabel: "Review",
      resumable: false,
      target: "phone_approval",
    });
  }

  if (permissionRequest) {
    items.push({
      id: `permission:${permissionRequest.id || "active"}`,
      kind: "approval",
      badge: permissionRequest.risk || "Approval",
      title: permissionRequest.action || permissionRequest.description || "Action needs approval",
      detail: permissionRequest.target || "Tap Allow or Deny to proceed.",
      actionLabel: "Review",
      resumable: false,
      target: "permission",
    });
  }

  if (clarifyRequest) {
    items.push({
      id: `clarify:${clarifyRequest.id || "active"}`,
      kind: "question",
      badge: "Question",
      title: "ASTRA needs your input",
      detail: clarifyRequest.question || "Answer to continue the active task.",
      actionLabel: "Answer",
      resumable: false,
      target: "clarify",
    });
  }

  if (pcPasskeyRequest) {
    items.push({
      id: `passkey:${pcPasskeyRequest.id || "active"}`,
      kind: "approval",
      badge: "Passkey",
      title: "PC passkey required",
      detail: pcPasskeyRequest.label || "Confirm on this device to continue the PC task.",
      actionLabel: "Confirm",
      resumable: false,
      target: "passkey",
    });
  }

  for (const task of Array.isArray(tasks) ? tasks : []) {
    const display = taskDisplayState(task);
    if (display !== "needs_you" && display !== "partial") continue;
    const isUnlock = task.status === "waiting_for_unlock";
    const isApproval = task.status === "waiting_for_approval" || Boolean(task.approval);
    const isPartial = display === "partial";
    items.push({
      id: `task:${task.id}`,
      kind: isApproval ? "approval" : isPartial ? "partial" : "interrupted",
      badge: isUnlock
        ? "Unlock needed"
        : isApproval
          ? "Approval"
          : isPartial
            ? "Partial"
            : "Check status",
      title: task.goal || "Saved task",
      detail:
        task.waitingReason ||
        task.recoveryInfo ||
        (isPartial
          ? "Partly finished — review saved results before retrying."
          : "Paused or interrupted. Not auto-resumed — inspect before retrying."),
      actionLabel: "Inspect",
      resumable: false,
      target: "tasks",
      taskId: task.id,
    });
  }

  return items;
}
