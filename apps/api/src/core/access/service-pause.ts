import type { SellingPause, ServiceAccess } from "@hashinet/types";
import type { BusinessStatus } from "../../generated/prisma/enums.js";

/** A business can't sell while it is read-only or suspended (ADR-0014, 2). */
export const sellingStopped = (access: ServiceAccess) =>
  access === "read_only" || access === "suspended";

/** Whether a business sells: not while closed, read-only or suspended. */
export const businessSells = (b: { access: ServiceAccess; status: BusinessStatus }) =>
  b.status === "active" && !sellingStopped(b.access);

/** Why a business can't sell: its overdue bill, or a hold by HashiNet's team; null while it sells. */
export const pauseOf = (b: { access: ServiceAccess; accessHeld: boolean }): SellingPause | null =>
  sellingStopped(b.access) ? (b.accessHeld ? "held" : "overdue") : null;
