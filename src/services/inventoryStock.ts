/*
 * One shared stock pool for every inventory item.
 *
 *   totalStock        physical units not yet handed over (claimed)
 *   availableStock    units a new reservation can still take
 *   reservedQuantity  units held by active reservations
 *
 * While nothing is out of step: availableStock + reservedQuantity = totalStock.
 *
 *   reserve   availableStock -= qty, reservedQuantity += qty
 *   release   availableStock += qty, reservedQuantity -= qty   (expired / cancelled)
 *   claim     totalStock -= qty,     reservedQuantity -= qty   (availableStock unchanged)
 *
 * There is no Online / Walk-in split. Older inventory documents still carry
 * availableOnline, availableWalkIn, onlineStock, walkInStock, soldOnline and
 * soldWalkIn; nothing reads them any more. Until a document gets its own
 * availableStock (any reservation, claim or stock edit writes it), its
 * available stock is totalStock - reservedQuantity.
 *
 * Pure functions with no Firebase imports, so the browser and the Vercel
 * cron jobs share the same rules. Call them inside a Firestore transaction.
 */

export type StockLevels = {
  totalStock: number;
  availableStock: number;
  reservedQuantity: number;
};

export type StockStatus = "Available" | "Unavailable";

function wholeCount(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

/** Stock levels from an inventory document's data. */
export function readStockLevels(data: unknown): StockLevels {
  const record = (data ?? {}) as Record<string, unknown>;
  const totalStock = wholeCount(record.totalStock);
  const reservedQuantity = wholeCount(record.reservedQuantity);

  const hasAvailable =
    record.availableStock !== undefined && record.availableStock !== null;

  const availableStock = hasAvailable
    ? wholeCount(record.availableStock)
    : Math.max(0, totalStock - reservedQuantity);

  return { totalStock, availableStock, reservedQuantity };
}

export function stockStatus(availableStock: number): StockStatus {
  return availableStock > 0 ? "Available" : "Unavailable";
}

/** The fields to write back to the inventory document. */
export function stockFields(levels: StockLevels) {
  return {
    totalStock: levels.totalStock,
    availableStock: levels.availableStock,
    reservedQuantity: levels.reservedQuantity,
    status: stockStatus(levels.availableStock),
  };
}

/** Hold stock for a new reservation. Throws if there isn't enough. */
export function reserveStock(
  levels: StockLevels,
  quantity: number,
  label = "This item"
): StockLevels {
  if (quantity <= 0) {
    throw new Error(`Invalid quantity for ${label}.`);
  }

  if (levels.availableStock < quantity) {
    throw new Error(
      `Not enough stock available for ${label}. Available: ${levels.availableStock}.`
    );
  }

  return {
    totalStock: levels.totalStock,
    availableStock: levels.availableStock - quantity,
    reservedQuantity: levels.reservedQuantity + quantity,
  };
}

/** Give held stock back (reservation expired or cancelled). */
export function releaseStock(
  levels: StockLevels,
  quantity: number
): StockLevels {
  const reservedQuantity = Math.max(0, levels.reservedQuantity - quantity);

  return {
    totalStock: levels.totalStock,
    // Never more available than the units nobody holds.
    availableStock: Math.min(
      levels.availableStock + quantity,
      Math.max(0, levels.totalStock - reservedQuantity)
    ),
    reservedQuantity,
  };
}

/** Held stock leaves inventory as a completed sale (reservation claimed). */
export function claimStock(
  levels: StockLevels,
  quantity: number,
  label = "This item"
): StockLevels {
  if (levels.reservedQuantity < quantity || levels.totalStock < quantity) {
    throw new Error(
      `The stock records for ${label} don't match this reservation (total ${levels.totalStock}, reserved ${levels.reservedQuantity}, claiming ${quantity}).`
    );
  }

  const totalStock = levels.totalStock - quantity;
  const reservedQuantity = levels.reservedQuantity - quantity;

  return {
    totalStock,
    availableStock: Math.min(
      levels.availableStock,
      Math.max(0, totalStock - reservedQuantity)
    ),
    reservedQuantity,
  };
}

/** New physical total from a stock edit; units already held stay held. */
export function setTotalStock(
  levels: StockLevels,
  totalStock: number
): StockLevels {
  if (!Number.isInteger(totalStock) || totalStock < 0) {
    throw new Error("Total stock must be a whole number of zero or more.");
  }

  if (totalStock < levels.reservedQuantity) {
    throw new Error(
      `Total stock can't be less than the ${levels.reservedQuantity} unit(s) held by active reservations.`
    );
  }

  return {
    totalStock,
    availableStock: totalStock - levels.reservedQuantity,
    reservedQuantity: levels.reservedQuantity,
  };
}

/** Units per inventory document, from a reservation's item lines. */
export function quantitiesByInventory(
  items: unknown
): Map<string, number> {
  const quantities = new Map<string, number>();

  if (!Array.isArray(items)) {
    return quantities;
  }

  for (const item of items as Record<string, unknown>[]) {
    const inventoryId = String(item?.inventoryId || "");
    const quantity = wholeCount(item?.quantity);

    if (!inventoryId || quantity <= 0) continue;

    quantities.set(inventoryId, (quantities.get(inventoryId) || 0) + quantity);
  }

  return quantities;
}

/* ---------------- reservation status ---------------- */

/** Pending/unpaid reservations expire after this long without payment. */
export const RESERVATION_EXPIRY_MS = 24 * 60 * 60 * 1000;

/** Statuses of a reservation that is still waiting for payment. */
export const AWAITING_PAYMENT_STATUSES = ["pending", "unpaid"];

/** Paid and ready for the General Office to complete ("approved" is the old step). */
export const PAID_STATUSES = ["paid", "approved"];

export function normalizedStatus(status: unknown): string {
  return String(status || "").trim().toLowerCase();
}

/**
 * True when a reservation is unpaid, still holds stock, and was made more
 * than RESERVATION_EXPIRY_MS ago. Paid, claimed, cancelled and expired
 * reservations never expire.
 */
export function shouldExpireReservation(
  reservation: Record<string, unknown>,
  createdAtMs: number,
  nowMs: number
): boolean {
  const status = normalizedStatus(reservation.status);
  const paymentStatus = String(reservation.payment_status || "").toUpperCase();

  return (
    reservation.stockReserved === true &&
    AWAITING_PAYMENT_STATUSES.includes(status) &&
    paymentStatus !== "PAID" &&
    !reservation.payment_confirmed_at &&
    createdAtMs > 0 &&
    nowMs - createdAtMs >= RESERVATION_EXPIRY_MS
  );
}
