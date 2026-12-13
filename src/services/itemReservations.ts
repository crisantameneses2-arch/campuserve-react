import { isRetiredItem } from "../components/items/retiredItems";
import {
  collection,
  doc,
  getDocs,
  runTransaction,
  Timestamp,
} from "firebase/firestore";

import { db } from "../../firebase";
import {
  quantitiesByInventory,
  readStockLevels,
  reserveStock,
  stockFields,
  stockStatus,
} from "./inventoryStock";

/** One shared stock pool: see ./inventoryStock. */
export type InventoryItem = {
  id: string;
  itemName: string;
  size: string;
  totalStock: number;
  availableStock: number;
  reservedQuantity: number;
  status: string;
};

export type ReservationCartItem = {
  inventoryId: string;
  itemName: string;
  size: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
};

export type ClaimingSchedule = {
  id: string;
  claimDate: string;
  timeSlot: string;
  slotCapacity: number;
  availableSlot: number;
};

export async function getInventory(): Promise<InventoryItem[]> {
  const snapshot = await getDocs(
    collection(db, "inventory")
  );

  return snapshot.docs
    .map((document): InventoryItem => {
      const data = document.data();
      const levels = readStockLevels(data);

      return {
        id: document.id,
        itemName: String(data.itemName ?? ""),
        size: String(data.size ?? ""),
        ...levels,
        status: stockStatus(levels.availableStock),
      };
    })
    // ROTC items are no longer offered.
    .filter((item) => !isRetiredItem(item.itemName));
}

export async function getClaimingSchedules(): Promise<
  ClaimingSchedule[]
> {
  const snapshot = await getDocs(
    collection(db, "claimingSchedules")
  );

  return snapshot.docs.map((document) => ({
    id: document.id,
    ...(document.data() as Omit<
      ClaimingSchedule,
      "id"
    >),
  }));
}

export async function createItemReservation(
  studentId: string,
  schedule: ClaimingSchedule,
  cartItems: ReservationCartItem[]
) {
  if (cartItems.length === 0) {
    throw new Error(
      "Your reservation has no items."
    );
  }

  const reservationRef = doc(
    collection(db, "itemReservations")
  );

  const reservationDetailCollection = collection(
    db,
    "itemReservationDetails"
  );

  const reservationId = `IR-${Date.now()}`;

  const totalAmount = cartItems.reduce(
    (total, item) => total + item.subtotal,
    0
  );

  await runTransaction(db, async (transaction) => {
    // ----------------------------------------
    // READ ALL INVENTORY FIRST
    // ----------------------------------------

    const inventoryReferences = cartItems.map(
      (item) =>
        doc(db, "inventory", item.inventoryId)
    );

    const inventorySnapshots = [];

    for (const inventoryRef of inventoryReferences) {
      const snapshot =
        await transaction.get(inventoryRef);

      if (!snapshot.exists()) {
        throw new Error(
          "One of the selected inventory items no longer exists."
        );
      }

      inventorySnapshots.push(snapshot);
    }

    // ----------------------------------------
    // READ CLAIMING SCHEDULE
    // ----------------------------------------

    const scheduleRef = doc(
      db,
      "claimingSchedules",
      schedule.id
    );

    const scheduleSnapshot =
      await transaction.get(scheduleRef);

    if (!scheduleSnapshot.exists()) {
      throw new Error(
        "The selected claiming schedule no longer exists."
      );
    }

    const currentSchedule =
      scheduleSnapshot.data();

    if (
      Number(currentSchedule.availableSlot ?? currentSchedule.availableSlots ?? 0) <= 0
    ) {
      throw new Error(
        "The selected claiming schedule is already full."
      );
    }

    // ----------------------------------------
    // CHECK THE SHARED STOCK
    // The whole cart is rejected if any item is short.
    // ----------------------------------------

    const quantities = quantitiesByInventory(cartItems);

    for (
      let index = 0;
      index < cartItems.length;
      index++
    ) {
      const cartItem = cartItems[index];

      const { availableStock } = readStockLevels(
        inventorySnapshots[index].data()
      );

      if (
        availableStock <
        (quantities.get(cartItem.inventoryId) || 0)
      ) {
        throw new Error(
          `Not enough stock available for ${cartItem.itemName} (${cartItem.size}). Available: ${availableStock}.`
        );
      }
    }

    // ----------------------------------------
    // CREATE RESERVATION
    // ----------------------------------------

    transaction.set(reservationRef, {
      reservationId,
      studentId,

      requestedDate: schedule.claimDate,
      requestedTime: schedule.timeSlot,

      scheduleId: schedule.id,

      status: "PENDING",
      stockReserved: true,

      totalAmount,

      createdAt: Timestamp.now(),
    });

    // ----------------------------------------
    // CREATE RESERVATION DETAILS
    // ----------------------------------------

    for (const cartItem of cartItems) {
      const detailRef = doc(
        reservationDetailCollection
      );

      transaction.set(detailRef, {
        reservationId,

        inventoryId: cartItem.inventoryId,

        itemName: cartItem.itemName,
        size: cartItem.size,

        quantity: cartItem.quantity,

        unitPrice: cartItem.unitPrice,
        subtotal: cartItem.subtotal,

        createdAt: Timestamp.now(),
      });
    }

    // ----------------------------------------
    // UPDATE INVENTORY
    // availableStock -= qty, reservedQuantity += qty
    // ----------------------------------------

    const updatedIds = new Set<string>();

    for (
      let index = 0;
      index < cartItems.length;
      index++
    ) {
      const cartItem = cartItems[index];

      if (updatedIds.has(cartItem.inventoryId)) continue;
      updatedIds.add(cartItem.inventoryId);

      const levels = reserveStock(
        readStockLevels(inventorySnapshots[index].data()),
        quantities.get(cartItem.inventoryId) || 0,
        `${cartItem.itemName} (${cartItem.size})`
      );

      transaction.update(
        inventoryReferences[index],
        stockFields(levels)
      );
    }

    // ----------------------------------------
    // UPDATE CLAIMING SLOT
    // ----------------------------------------

    const oldAvailableSlots = Number(currentSchedule.availableSlot ?? currentSchedule.availableSlots ?? 0);

    transaction.update(scheduleRef, {
      availableSlot: oldAvailableSlots - 1,
      availableSlots: oldAvailableSlots - 1,
    });
  });

  return reservationId;
}
