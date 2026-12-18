import type { Region, VenueRecord } from "@hashinet/types";
import { businessSells } from "../../core/access/service-pause.js";
/** A venue as the API shows it, selling or paused by its business and its routers. */
import { iso } from "../../core/records/records.js";
import type { BusinessStatus, ServiceAccess, Venue } from "../../generated/prisma/client.js";
import { sellingOf, type VenueRouter, wifiNameOf } from "../../network/routers/router-journey.js";

export function venueRecord(
  row: Venue,
  routers: VenueRouter[],
  business: { access: ServiceAccess; status: BusinessStatus },
): VenueRecord {
  return {
    id: row.id,
    name: row.name,
    businessId: row.businessId,
    region: row.region as Region,
    area: row.area,
    status: row.status,
    routerCount: routers.length,
    // A business that can't sell sells nowhere, whatever its routers do.
    selling: businessSells(business) ? sellingOf(routers) : { state: "paused" },
    wifiName: wifiNameOf(row.name, routers),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}
