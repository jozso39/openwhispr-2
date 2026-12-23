import type { Workspace } from "../types/electron";

const PAID_PLANS = new Set(["pro", "business", "enterprise"]);
// A workspace billed per member keeps its plan while Stripe retries a failed payment.
const MEMBERS_ENTITLED = new Set(["active", "trialing", "past_due"]);

/** A paid plan billed per member: everyone who joins is added to the bill. */
export function billsPerMember(
  workspace: Pick<Workspace, "billing_model" | "plan" | "status">
): boolean {
  return (
    workspace.billing_model === "members" &&
    PAID_PLANS.has(workspace.plan) &&
    MEMBERS_ENTITLED.has(workspace.status)
  );
}
