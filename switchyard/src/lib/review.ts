/** Review language. The records still say "blocker" (blocker.raised / blocker.resolved, task status "blocked"); the app
 * calls them review: an item in review is either one of the four sensitive kinds that come to the founder (payments,
 * personal information, private keys, authority & upgrades) or something an agent handed back to its owner to clear. */
import type { Blocker } from "./types";

/** Task status "blocked", shown as review. */
export const REVIEW_STATUS = "in review";
export const REVIEW_STATUS_TITLE = "In review";

/** The founder-only review kinds (hard lines). Legacy values map onto the new ones. */
export const REVIEW_LABEL: Record<string, string> = {
  payments: "Payments", funds: "Payments",
  personal: "Personal info",
  keys: "Private keys", secrets: "Private keys",
  authority: "Authority & upgrades",
  destructive: "Destructive change", humanAccess: "Human access", outbound: "Outbound message",
};

/** A kind that really goes to the founder: payments, personal, keys, authority (funds and secrets are their older names). */
export const isReviewKind = (k?: string | null) => !!k && ["payments", "funds", "personal", "keys", "secrets", "authority"].includes(k);

/** What comes to the founder, in one line. */
export const REVIEW_SCOPE = "Only payments, personal information, private keys, and authority & upgrades come to you. Everything else the agents clear themselves.";

type Reviewable = Pick<Blocker, "status"> & { hardLine?: string | null; routedTo?: string | null };

/** The chip for one review item: its sensitive kind, else "Returned to owner" once settled, else "Review". */
export function reviewLabel(b: Reviewable): string {
  const k = b.hardLine ? REVIEW_LABEL[b.hardLine] : undefined;
  if (k) return k;
  return b.status === "resolved" ? "Returned to owner" : "Review";
}

/** "1 review item" / "3 review items". */
export const reviewItems = (n: number) => `${n} review item${n === 1 ? "" : "s"}`;
